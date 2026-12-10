# PRD — Contrato Soroban de rutas (Empremta · Instaward)

**Para:** Devin (y Augustus, que decide).
**Repo:** `github.com/Tthenix/empremta` · rama base `main`.
**Objetivo de esta etapa:** reemplazar el canje "clásico" por un **contrato Soroban propio** que registra rutas, quema HUELLA y reparte el aporte en USDC del comercio entre el beneficiario de la ruta y la plataforma, con eventos públicos. Primero en **testnet**, y que quede **listo para desplegar en mainnet** (el deploy a mainnet lo hace un humano).

---

## 0. Contexto en 60 segundos (leer antes de tocar nada)

Empremta es una ruta de memoria de Malvinas en Mendoza. El visitante escanea QR en 3 memoriales, gana `10 HUELLA` por visita (asset clásico de Stellar) y, al completar la ruta, canjea `30 HUELLA` en un comercio adherido (Einstein Coffee Club) por un descuento del 10 % (tope ARS 2.000). En ese canje el comercio aporta **5 % de lo que paga el visitante** (después del descuento) en USDC al Centro de Veteranos.

Ejemplo: ticket ARS 10.000 → paga ARS 9.000 → aporte ARS 450 ≈ `0.3214285 USDC` (con `ARS_PER_USDC=1400`). El descuento lo ahorra el visitante y no va a nadie.

Hoy todo eso funciona en **testnet con operaciones clásicas, sin Soroban** (ver `doc/stellar/ARQUITECTURA-STELLAR.md`). El canje es una sola transacción con 2 operaciones `payment` (`server/stellar.js` → `buildRedemption` / `submitRedemption`), firmada por visitante + comercio y con fee-bump del `ISSUER`.

BAF (Instaward × SDF) nos pide que el sprint **construya algo propio on-chain en Stellar**. Este PRD define eso.

**Leer primero, en este orden:**
1. `doc/stellar/ARQUITECTURA-STELLAR.md` — cuentas, assets, flujos y controles actuales.
2. `doc/API_CONTRACT.md` — contrato HTTP frontend ↔ backend (está "congelado": si cambia una forma, se actualiza en el mismo commit).
3. `server/stellar.js` (sobre todo `splitRedemption`, `buildRedemption`, `submitRedemption`, `rememberTx`, `verifyBuiltTx`).
4. `server/redemptions.js`, `server/eligibility.js`, `server/transparency.js`, `server/config.js`.
5. `web/src/lib/wallet.js`, `web/src/pages/Redeem.jsx`, `web/src/pages/Transparency.jsx`.
6. `doc/producto/SPEC.md` y `doc/producto/DECISIONES.md` (la SPEC de la hackathon prohíbe Soroban y mainnet; **esta etapa cambia esa decisión** y hay que registrarlo, ver §9).

---

## 1. Qué cambia y qué no

### Cambia
- Nuevo contrato Soroban `empremta-routes` (Rust) con rutas, beneficiario, sucesor, % de aporte, comisión de plataforma y canje.
- El canje (`/api/redeem/*`) pasa a invocar el contrato, detrás de un flag `REDEEM_MODE=classic|contract` (default `classic` hasta que esté probado).
- El visitante deja de firmar la transacción entera y pasa a firmar **solo su entrada de autorización** de Soroban (sigue sin XLM, sigue sin ver nada cripto).
- `/transparencia` muestra los canjes a partir de los **eventos del contrato** (indexados en SQLite).
- `server/config.js` aprende a operar en mainnet **solo con doble confirmación explícita**.

### No cambia
- Onboarding patrocinado, emisión de HUELLA por visita, QR con HMAC, elegibilidad por visitas (sigue off-chain en el backend).
- El asset HUELLA sigue siendo clásico (`AUTH_REQUIRED | AUTH_REVOCABLE`); el contrato lo usa a través de su **Stellar Asset Contract (SAC)**. La revocación con `setTrustLineFlags` sigue funcionando: un visitante revocado no puede quemar.
- La conversión ARS → USDC se sigue calculando en el backend (no hay oráculo on-chain). El contrato recibe el monto pagado **ya en USDC**.
- Pollar **queda fuera** de esta etapa.

---

## 2. Decisiones que tiene que tomar Augustus (con default recomendado)

Devin: **usá los defaults** salvo que el issue diga otra cosa. Todos son parámetros, no hardcodear.

| # | Decisión | Default recomendado |
|---|---|---|
| D1 | Comisión de plataforma (`platform_bps`) | `200` (2 % de lo que paga el visitante). Tope duro en el contrato: `500`. |
| D2 | Aporte de la ruta Malvinas (`contribution_bps`) | `500` (5 %). Tope duro: `2000`. Una ruta puede tener `0` (sin aporte). |
| D3 | Admin del contrato | **Testnet:** la cuenta `ISSUER`. **Mainnet:** una cuenta multifirma 2 de 3 de los socios (la crean ellos, no Devin). |
| D4 | Cuenta "plataforma" que cobra el 2 % | Testnet: `TREASURY`. Mainnet: la multifirma de los socios. |
| D5 | Tope por canje (`max_paid`) | `40 USDC` (~ARS 56.000, en línea con `MAX_TICKET_ARS=50000`). |
| D6 | Quién paga fees | Igual que hoy: el `ISSUER` es la cuenta fuente de la transacción Soroban (paga fee y recursos). El visitante sigue con 0 XLM. |
| D7 | Rutas iniciales | `malvinas-mza` (beneficiario = `CENTRO`, sucesor = placeholder que se define después, 500 bps, 30 HUELLA) y `ruta-2` (beneficiario = `TREASURY` como placeholder, 0 bps, 30 HUELLA). |
| D8 | Comercios | Siguen custodiados por el backend en el piloto (como hoy). El backend firma la autorización del comercio. |

---

## 3. El contrato `empremta-routes`

### 3.1 Ubicación y stack
- Carpeta nueva: `contracts/empremta-routes/` (workspace Cargo propio, sin mezclar con Node).
- Rust + `soroban-sdk` (**última versión estable**; verificar en developers.stellar.org) + `stellar-cli` para build, deploy e invocación.
- Montos en `i128` con 7 decimales (stroops), igual que Stellar. Todos los redondeos **hacia abajo**.

### 3.2 Tipos

```rust
#[contracttype]
pub struct Route {
    pub beneficiary: Address,       // quien recibe el aporte (p. ej. Centro de Veteranos)
    pub successor: Option<Address>, // a quién pasa el aporte si el beneficiario deja de existir
    pub contribution_bps: u32,      // 0..=2000  (500 = 5 %)
    pub huella_cost: i128,          // HUELLA a quemar por canje, en stroops (30 HUELLA = 300_000_000)
    pub active: bool,
}

#[contracttype]
pub enum DataKey {
    Admin,            // instance
    Usdc,             // instance: Address del SAC de USDC
    Huella,           // instance: Address del SAC de HUELLA
    Platform,         // instance: Address que cobra la comisión
    PlatformBps,      // instance: u32, 0..=500
    MaxPaid,          // instance: i128
    Route(Symbol),            // persistent
    Merchant(Symbol, Address),// persistent: comercio habilitado en una ruta
    Ref(Address, BytesN<8>),  // temporary: ref de canje ya usada por ese comercio
}
```

### 3.3 Funciones

| Función | Quién autoriza | Qué hace |
|---|---|---|
| `__constructor(admin, usdc, huella, platform, platform_bps, max_paid)` | — | Guarda la config. Valida topes. |
| `create_route(id: Symbol, beneficiary, successor: Option<Address>, contribution_bps, huella_cost)` | admin | Crea la ruta (error si ya existe). Evento `route_created`. |
| `update_route(id, contribution_bps, huella_cost, active)` | admin | Cambia parámetros. Evento `route_updated`. |
| `set_beneficiary(id, beneficiary, successor: Option<Address>)` | admin | Cambia beneficiario y sucesor. Evento `beneficiary_set`. |
| `activate_successor(id)` | admin | `beneficiary := successor`, `successor := None`. Error si no hay sucesor. Evento `successor_activated`. |
| `add_merchant(id, merchant)` / `remove_merchant(id, merchant)` | admin | Habilita o deshabilita un comercio en una ruta. Eventos `merchant_added` / `merchant_removed`. |
| `set_platform(platform, platform_bps)` | admin | Cambia cuenta y comisión (tope 500). Evento `platform_set`. |
| `set_max_paid(max_paid)` | admin | Cambia el tope por canje. |
| `set_admin(new_admin)` | admin | Transfiere la administración (para pasar a la multifirma). Evento `admin_set`. |
| `redeem(id, visitor, merchant, paid, reference: BytesN<8>)` | `visitor.require_auth()` + `merchant.require_auth()` | Ver §3.4. Devuelve `(contribution, fee)`. |
| `get_route(id)`, `get_config()`, `is_merchant(id, merchant)` | — | Lectura. |
| `upgrade(wasm_hash)` | admin | Actualiza el código del contrato (necesario para corregir sin redeploy). |

### 3.4 `redeem` paso a paso
1. Cargar la ruta; error `RouteNotFound` / `RouteInactive`.
2. Error `MerchantNotAllowed` si el comercio no está habilitado en esa ruta.
3. Error `InvalidAmount` si `paid <= 0` o `paid > max_paid`.
4. Error `DuplicateRef` si `Ref(merchant, reference)` ya existe; si no, guardarlo en storage **temporary** con TTL de ~30 días.
5. `visitor.require_auth()` y `merchant.require_auth()`.
6. `contribution = paid * contribution_bps / 10_000`; `fee = paid * platform_bps / 10_000` (redondeo hacia abajo).
7. `huella_client.burn(&visitor, &route.huella_cost)`: quema vía SAC (si la trustline está revocada, falla y todo se revierte).
8. Si `contribution > 0`: `usdc_client.transfer(&merchant, &route.beneficiary, &contribution)`.
9. Si `fee > 0`: `usdc_client.transfer(&merchant, &platform, &fee)`.
10. Evento `redeem` con topics `("redeem", id)` y data `{visitor, merchant, paid, contribution, fee, beneficiary, reference}`.
11. Devolver `(contribution, fee)`.

Todo es atómico: si algo falla, no se quema nada ni se transfiere nada.

### 3.5 Errores (`#[contracterror]`)
`AlreadyInitialized`, `NotAuthorized`, `RouteExists`, `RouteNotFound`, `RouteInactive`, `MerchantNotAllowed`, `InvalidAmount`, `InvalidBps`, `DuplicateRef`, `NoSuccessor`.

### 3.6 Storage y TTL (no olvidar)
- Config en instance; rutas y comercios en persistent; refs en temporary.
- **Extender TTL** de instance y de la ruta en cada `redeem` y en cada función admin (`extend_ttl`), para que nada se archive durante el piloto.
- Documentar en el README del contrato cómo restaurar una entrada archivada si pasa.

### 3.7 Tests (obligatorios, `cargo test`)
Usar `Env::default()`, `mock_all_auths()` donde corresponda y SACs de prueba (`register_stellar_asset_contract_v2`).

- [ ] Constructor guarda la config; rechaza `platform_bps > 500`.
- [ ] `create_route` solo admin; rechaza `contribution_bps > 2000`; rechaza id repetido.
- [ ] `redeem` feliz: quema exactamente `huella_cost`; beneficiario recibe 5 %; plataforma recibe 2 %; el comercio pierde exactamente `contribution + fee`.
- [ ] Caso del ejemplo: `paid = 64_285_714` stroops (6.4285714 USDC ≈ ARS 9.000) → `contribution = 3_214_285` (0.3214285 USDC, igual que la tx de testnet actual), `fee = 1_285_714` (redondeo hacia abajo verificado).
- [ ] Ruta con `contribution_bps = 0`: no transfiere al beneficiario, sí quema y cobra la comisión.
- [ ] `platform_bps = 0`: no transfiere a la plataforma.
- [ ] Rechazos: comercio no habilitado, ruta inactiva, `paid = 0`, `paid > max_paid`, ref duplicada, visitante sin HUELLA suficiente, comercio sin USDC suficiente (todo revierte, saldos intactos).
- [ ] Sin la firma del visitante falla; sin la firma del comercio falla (tests con auths explícitas, no `mock_all_auths`).
- [ ] `set_beneficiary` + `activate_successor`: el siguiente canje paga al sucesor; sin sucesor → `NoSuccessor`.
- [ ] Eventos: `redeem` emite los topics y la data esperados.
- [ ] `set_admin`: el admin viejo deja de poder administrar.

---

## 4. Scripts de deploy (Node, en `scripts/`)

- `scripts/soroban-deploy.js`:
  1. Desplegar (o reutilizar) el SAC de HUELLA y el de USDC (`stellar contract asset deploy` o su equivalente en el SDK). Para USDC de Circle el SAC normalmente ya existe: obtener su id con `Asset.contractId(networkPassphrase)`.
  2. Subir el WASM y desplegar `empremta-routes` con el constructor (defaults del §2).
  3. Crear las rutas iniciales y habilitar `MERCHANT_1` (y `MERCHANT_2` si existe) en `malvinas-mza`.
  4. Escribir el `ROUTES_CONTRACT_ID` en la salida (no en el repo). Idempotente: si ya existe, no duplica.
- `scripts/soroban-admin.js`: CLI para `set_beneficiary`, `activate_successor`, `add_merchant`, `update_route`, `set_admin`.
- **Guard de red:** los dos scripts se niegan a correr en mainnet salvo `STELLAR_NETWORK=mainnet` **y** `CONFIRM_MAINNET=yes-i-know`. Devin **no ejecuta nada en mainnet**; solo deja los scripts listos y probados en testnet.

---

## 5. Integración backend (`server/`)

### 5.1 Config (`server/config.js`)
Variables nuevas: `REDEEM_MODE` (`classic` | `contract`, default `classic`), `SOROBAN_RPC_URL` (default RPC público de testnet), `ROUTES_CONTRACT_ID`, `ROUTE_ID` (default `malvinas-mza`), `STELLAR_NETWORK` (`testnet` | `mainnet`, default `testnet`), `CONFIRM_MAINNET`.
- Hoy el server exige que `HORIZON_URL` contenga `testnet`. Mantener ese comportamiento por defecto; mainnet **solo** con `STELLAR_NETWORK=mainnet` + `CONFIRM_MAINNET=yes-i-know`, y en ese caso `USDC_MODE` tiene que ser `circle`, `DEMO_MODE` tiene que ser `false` y `/api/demo/fund` queda deshabilitado.
- Reemplazar todos los `Networks.TESTNET` hardcodeados por `config.networkPassphrase`.
- Actualizar `.env.example` (nunca `.env`).

### 5.2 Canje con contrato (`server/stellar.js` + `server/redemptions.js`)
Con `REDEEM_MODE=contract`:
- `buildRedemption` sigue validando lo mismo que hoy (onboarding, revocación, HUELLA suficiente, tope ARS, saldo del comercio) y sigue calculando `split` con BigInt. Nuevo: `paid` = lo que paga el visitante, en stroops de USDC (`totalCents` convertido con `ARS_PER_USDC`, redondeo hacia abajo). El aporte y la comisión los calcula el contrato; el backend calcula los mismos números para mostrar el desglose y **verifica que coinciden con la simulación**.
- Construir una transacción `invokeHostFunction` → `redeem(ROUTE_ID, visitor, merchant, paid, ref)` con **fuente = `ISSUER`**, simularla con `rpc.Server.simulateTransaction`, y extraer las entradas de autorización.
- Firmar en el backend la entrada del **comercio** (`authorizeEntry` con `merchantKeypair`).
- Devolver al navegador la entrada del **visitante** para que la firme (ver §6), más el desglose. Guardar en `pendingTxs` lo necesario para reconstruir y verificar (mismo patrón `rememberTx` / `verifyBuiltTx`, `kind: 'redeem-contract'`, TTL 5 min).
- `submitRedemption`: recibir la entrada firmada por el visitante, verificar que corresponde a lo que el backend armó (misma invocación, mismos argumentos), ensamblar (`rpc.assembleTransaction`), firmar con `ISSUER`, enviar por RPC y esperar confirmación (`getTransaction` con polling). Mantener la recuperación ante errores ambiguos (buscar el hash antes de reintentar).
- Persistir igual que hoy (`recordRedemption`), agregando `contribution`, `fee` y `routeId`.
- Mapear errores del contrato a `AppError` en español (`DuplicateRef` → `ALREADY_PAID`, `MerchantNotAllowed` → `INVALID_INPUT`, etc.).
- Con `REDEEM_MODE=classic` todo funciona exactamente como hoy (no romper el e2e actual).

### 5.3 API
Actualizar `doc/API_CONTRACT.md` en el mismo commit:
- `POST /api/redeem/build` → en modo contrato devuelve `{ mode: "contract", authEntry: "<base64 xdr>", validUntilLedger, desglose }` (en modo clásico, igual que hoy: `{ xdr, desglose }`).
- `POST /api/redeem/submit` → acepta `{ signedAuthEntry }` en modo contrato (o `{ signedXdr }` en clásico).
- `desglose` suma `feeUsdc` y `routeId`.
- `GET /api/config` suma `redeemMode`, `routesContractId`, `routeId`, `platformBps`.

### 5.4 Transparencia (`server/transparency.js`)
- El RPC público guarda eventos por **pocos días**, así que hay que **indexar**: un poller cada ~30 s que lee `getEvents` del contrato desde el último ledger guardado y persiste en una tabla SQLite `contract_events` (ledger, txHash, topic, data JSON). Guardar el cursor.
- `/api/transparency` (o el endpoint actual) devuelve, en modo contrato: total aportado por ruta y beneficiario, total de comisión, últimos canjes con link al explorer, cambios de beneficiario/sucesor, y el `ROUTES_CONTRACT_ID` con link al explorer del contrato.
- Mantener las revocaciones de HUELLA leídas de Horizon como hoy.
- Si el RPC no responde, devolver lo indexado con `source: 'db-fallback'`, igual que hoy.

---

## 6. Integración frontend (`web/`)

- `web/src/lib/wallet.js`: nueva función `signAuthEntry(authEntryXdr, validUntilLedger)` usando `authorizeEntry` de `@stellar/stellar-sdk` con el keypair local y `config.networkPassphrase`. La secreta sigue sin salir del navegador.
- `web/src/pages/Redeem.jsx`: si la respuesta de build trae `mode: "contract"`, firmar la entrada y mandar `signedAuthEntry`; si no, flujo actual. **La UX no cambia** para el visitante.
- `web/src/pages/Transparency.jsx`: mostrar aporte por ruta, comisión de plataforma, historial de canjes desde los eventos, y el contrato con link al explorer. Textos en español rioplatense, sin jerga cripto innecesaria ("Ver en la cadena" en lugar de "tx hash").
- Actualizar `web/src/lib/mockApi.js` con las formas nuevas.
- **Opcional, si sobra tiempo:** revisar el bug conocido del escáner dentro de la app en `/canjear` (`web/src/lib/qr.js`).

---

## 7. E2E y verificación

- Extender `scripts/e2e-testnet.js` con un modo `--contract`: onboarding → 3 visitas → canje vía contrato → verificar saldos (HUELLA quemada, beneficiario +5 %, plataforma +2 %, comercio −7 %) → evento indexado → revocación → canje rechazado.
- **Nunca correr e2e contra producción ni contra mainnet.**
- CI: agregar `cargo test` del contrato al pipeline si hay uno; si no, documentar el comando en el README.

---

## 8. Plan de entregas (PRs chicos, en este orden)

| PR | Contenido | Listo cuando |
|---|---|---|
| 1 | `contracts/empremta-routes/` con contrato + tests | `cargo test` pasa con todos los casos del §3.7 |
| 2 | `scripts/soroban-deploy.js` + `scripts/soroban-admin.js` | Contrato desplegado en testnet, rutas creadas, `ROUTES_CONTRACT_ID` informado en el PR (no commiteado) |
| 3 | Backend: config multi-red + `REDEEM_MODE=contract` + API_CONTRACT actualizado | Canje vía contrato funciona en testnet por HTTP; modo clásico intacto |
| 4 | Frontend: firma de auth entry + Redeem | Canje desde el celular en testnet, misma UX |
| 5 | Indexador de eventos + `/transparencia` | La página muestra canjes y aportes desde eventos, con fallback |
| 6 | E2E `--contract` + docs (§9) | E2E pasa en testnet; docs actualizados |

Cada PR: rama `feat/soroban-<tema>`, descripción con qué se probó y cómo, links a transacciones de testnet como evidencia.

---

## 9. Documentación a actualizar

- `doc/producto/DECISIONES.md`: nueva entrada "Etapa Instaward: se incorpora contrato Soroban de rutas y deploy en mainnet; la prohibición de la SPEC de la hackathon aplicaba a esa etapa".
- `doc/stellar/ARQUITECTURA-STELLAR.md`: sección nueva del contrato (funciones, eventos, flujo de canje con auth entries, indexador). Marcar el flujo clásico como "modo heredado".
- `contracts/empremta-routes/README.md`: build, test, deploy, admin, TTL/restauración.
- `README.md`: una línea sobre el contrato y cómo correr los tests.

---

## 10. Reglas que no se negocian

1. **Nunca** commitear `.env`, secretas ni ids de mainnet con claves. Solo `.env.example`.
2. **Nunca** ejecutar nada en mainnet. Los scripts quedan listos; el deploy lo hace un socio a mano.
3. **Nunca** mandar la secreta del visitante al servidor.
4. No romper el modo clásico ni el e2e actual.
5. No inventar contenido histórico, testimonios ni citas. No tocar textos de `content/` salvo que el issue lo pida.
6. No decir en la UI que un centro de veteranos respalda el proyecto; la cuenta beneficiaria es "de demostración" hasta que haya un acuerdo firmado.
7. Montos siempre con `BigInt` en JS e `i128` en Rust. Cero floats.

---

## 11. Fuera de alcance

Pollar · verificación de visitas on-chain · oráculo ARS/USDC · multi-idioma · panel de administración web · que el comercio opere su propia wallet (sigue custodiado en el piloto) · auditoría externa.

---

## 12. Definición de "terminado" para esta etapa

- [ ] Contrato con tests verdes.
- [ ] Desplegado en testnet, con al menos un canje real vía contrato y su link en el explorer.
- [ ] App en `REDEEM_MODE=contract` funcionando de punta a punta desde el celular.
- [ ] `/transparencia` leyendo eventos.
- [ ] Scripts de mainnet listos con doble confirmación, **sin ejecutar**.
- [ ] Docs actualizados.
