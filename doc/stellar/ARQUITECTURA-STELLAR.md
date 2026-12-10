# Arquitectura Stellar en Empremta

Documentación técnica de cómo Empremta integra **Stellar** usando **operaciones clásicas** (`@stellar/stellar-sdk` v17) y —en modo contrato— el contrato Soroban propio [`empremta-routes`](../../contracts/empremta-routes/), sin exponer llaves ni conceptos cripto al visitante.

> Auditoría de cumplimiento contra las skills oficiales del SDF: [STELLAR-AUDIT.md](STELLAR-AUDIT.md).  
> Contrato HTTP entre frontend y backend: [API_CONTRACT.md](../API_CONTRACT.md).  
> Despliegue manual del contrato a mainnet: [MAINNET-RUNBOOK.md](MAINNET-RUNBOOK.md).

---

## 1. Por qué Stellar (y qué no resuelve una base de datos)

1. **Liquidación atómica entre partes independientes:** en un canje (`/canjear`) o pago dividido (`/pagar`), la quema de `30 HUELLA` y el envío de `USDC` al Centro de Veteranos ocurren en una **única transacción atómica** en Stellar. Si una operación falla, no se ejecuta ninguna.
2. **Control regulado de `HUELLA`:** la cuenta `ISSUER` opera con `AUTH_REQUIRED` y `AUTH_REVOCABLE`. Solo el emisor autoriza qué cuentas pueden recibir o usar `HUELLA` y puede suspender/restaurar una trustline públicamente ante fraude (`setTrustLineFlags`).
3. **UX sin fricción ni XLM del visitante:** la creación de cuenta y trustlines usa **Sponsored Reserves** (`beginSponsoringFutureReserves` / `endSponsoringFutureReserves`), y el envío de transacciones usa **Fee-Bump** patrocinado por `ISSUER`. El visitante arranca con `0 XLM` y nunca compra gas.
4. **Transparencia auditable sin confiar en el backend:** `/transparencia` consulta directamente **Horizon** (pagos `USDC` entrantes a `CENTRO` y operaciones `set_trust_line_flags` de `ISSUER`), con respaldo explícito de base de datos solo si Horizon no responde.
5. **Metadata estándar SEP-1:** el servidor publica `/.well-known/stellar.toml` describiendo la red, las cuentas y el asset `HUELLA` como token de demostración sin valor monetario.

---

## 2. Restricción de red (testnet por defecto, mainnet con doble confirmación)

La red se resuelve en un único lugar: [`server/network.js`](../../server/network.js) (`resolveNetwork`), que consumen `server/config.js` y los dos scripts Soroban.

- **`STELLAR_NETWORK=testnet` (default):** `HORIZON_URL` y `SOROBAN_RPC_URL` deben contener `"testnet"`. Defaults públicos de la SDF: `https://horizon-testnet.stellar.org` y `https://soroban-testnet.stellar.org`.
- **`STELLAR_NETWORK=mainnet`:** exige además `CONFIRM_MAINNET=yes-i-know` y `HORIZON_URL` + `SOROBAN_RPC_URL` **explícitas** del proveedor elegido por el operador (sin default de terceros), y rechaza cualquier URL que contenga `testnet` o `futurenet`. En mainnet [`server/config.js`](../../server/config.js) además exige `USDC_MODE=circle` y `DEMO_MODE=false`, y `/api/demo/fund` deja de existir (404).
- Todas las transacciones (clásicas y Soroban) se construyen con `config.networkPassphrase` derivado de la red resuelta; ya no hay `Networks.TESTNET` hardcodeado en `server/` ni en `scripts/`.
- [`scripts/setup-testnet.js`](../../scripts/setup-testnet.js), [`scripts/revocar-huellas.js`](../../scripts/revocar-huellas.js) y [`scripts/set-home-domain.js`](../../scripts/set-home-domain.js) siguen exigiendo que `HORIZON_URL` contenga `testnet` antes de firmar: son herramientas de testnet.

---

## 3. Mapa de archivos vinculados a Stellar

| Archivo | Rol en la integración Stellar |
|---|---|
| [`server/stellar.js`](../../server/stellar.js) | Núcleo Stellar: instancia `Horizon.Server`, define `HUELLA` y `USDC`, construye/verifica XDR (`pendingTxs`), onboarding patrocinado, minting de visitas, split de pagos/canjes, fee-bump y recuperación tras errores ambiguos. |
| [`server/config.js`](../../server/config.js) | Configuración de red, claves de cuentas, `USDC_MODE`, parámetros de canje (`ARS_PER_USDC`, `COSTO_CANJE`, `DESCUENTO_PCT`, `DESCUENTO_MAX_ARS`, `MAX_TICKET_ARS`). |
| [`server/horizon-utils.js`](../../server/horizon-utils.js) | Timeout global de lectura en Horizon (`10_000 ms`), reintentos exponenciales en lecturas (`429`, `5xx`, red) y detección de errores ambiguos de envío (`isAmbiguousSubmissionError`). |
| [`server/money.js`](../../server/money.js) | Aritmética entera exacta en `BigInt` (stroops a 7 decimales y montos ARS escalados a 2 decimales). Sin punto flotante. |
| [`server/errors.js`](../../server/errors.js) | Traducción de `extras.result_codes` de Horizon (`op_underfunded`, `op_not_authorized`, `tx_insufficient_fee`, `tx_bad_seq`, etc.) a errores de dominio en español. |
| [`server/visits.js`](../../server/visits.js) | Valida firma Ed25519 del visitante (`visita:<stopId>:<ts>`), código HMAC-SHA256 del QR, vigencia (5 min) y acuña `HUELLA` (`mintVisit`). |
| [`server/redemptions.js`](../../server/redemptions.js) | Orquesta el flujo principal de canje con aporte del comercio (elegibilidad, revocación on-chain, build/submit y persistencia). |
| [`server/payments.js`](../../server/payments.js) | Orquesta el flujo técnico anterior `/pagar` (USDC con split) y `/api/demo/fund` (fondeo demo desde `TREASURY`). |
| [`server/eligibility.js`](../../server/eligibility.js) | Exige visitas en paradas distintas (`Math.ceil(costoCanje / huellasPorVisita)`) antes de habilitar el canje. |
| [`server/transparency.js`](../../server/transparency.js) | Lectura paginada directa en Horizon (`limit(200)`, tope `50` páginas, caché `20 s`) de ingresos USDC de `CENTRO` y revocaciones de `ISSUER`. |
| [`server/stellarToml.js`](../../server/stellarToml.js) | Genera `/.well-known/stellar.toml` conforme a SEP-1 servido por [`server/app.js`](../../server/app.js) con CORS `*`. |
| [`web/src/lib/wallet.js`](../../web/src/lib/wallet.js) | Genera y persiste el `Keypair` Ed25519 en `localStorage` (`rmm_secret`), firma mensajes de visita y firma XDRs y auth entries con `config.networkPassphrase` (la que devuelve `/api/config`). La clave secreta nunca viaja al servidor. |
| [`scripts/setup-testnet.js`](../../scripts/setup-testnet.js) | Setup idempotente: crea cuentas, fondea con Friendbot, activa flags del `ISSUER`, abre trustlines de `USDC` y fondea `TREASURY`/`MERCHANT_*` en modo `mock`. |
| [`scripts/revocar-huellas.js`](../../scripts/revocar-huellas.js) | CLI de suspensión y restauración de cuentas (`setTrustLineFlags`) por parte de `ISSUER`. |
| [`scripts/set-home-domain.js`](../../scripts/set-home-domain.js) | CLI para fijar `home_domain` (máx. 32 bytes) en `ISSUER` mediante `Operation.setOptions`. |
| [`scripts/e2e-testnet.js`](../../scripts/e2e-testnet.js) | Prueba integral contra Testnet real (modo directo y modo `--http`): onboarding, 3 visitas, fondeo, pago atómico, revocación/restauración, transparencia y SEP-1. |
| [`contracts/empremta-routes/`](../../contracts/empremta-routes/) | Contrato Soroban de rutas (Rust + `soroban-sdk` 30): `src/lib.rs` (entradas y tipos), `src/events.rs` (eventos), `src/test.rs` (suite del PRD §3.7). |
| [`server/network.js`](../../server/network.js) | Resolución única de red (`resolveNetwork`): passphrase, Horizon, RPC Soroban y explorer; doble guard de mainnet (`CONFIRM_MAINNET`). |
| [`server/soroban.js`](../../server/soroban.js) | Helpers Soroban compartidos: factory de `rpc.Server`, cuenta fuente `ISSUER`, `simulateRead` con cuenta fresca por llamada, `sendAndPoll` y builders ScVal. |
| [`server/routesContract.js`](../../server/routesContract.js) | Canje `REDEEM_MODE=contract`: simula `redeem` con fuente `ISSUER`, firma la auth entry del comercio custodiado, verifica la firmada por el visitante (nonce/raíz/vencimiento/ed25519), re-simula, ensambla y envía. |
| [`server/routesErrors.js`](../../server/routesErrors.js) | Tabla estable de errores del contrato (`1..10`) a mensajes en español y extracción de `Error(Contract, #N)` de los diagnostic events del RPC. |
| `server/eventIndexer.js` | Indexador de eventos del contrato → tabla `contract_events` (en integración por otro agente, PRD §5.4; ver §7.7). |
| [`web/src/lib/authEntry.js`](../../web/src/lib/authEntry.js) | Decodifica y valida el árbol completo de la `SorobanAuthorizationEntry` del canje antes de firmarla con `authorizeEntry` (módulo puro, sin localStorage). |
| [`scripts/soroban-deploy.js`](../../scripts/soroban-deploy.js) | Deploy idempotente: SACs de HUELLA/USDC, upload del wasm, deploy con sal determinística, rutas iniciales y comercios habilitados; escribe `data/soroban-<red>.json`. |
| [`scripts/soroban-admin.js`](../../scripts/soroban-admin.js) | CLI de administración del contrato; con `--xdr-out` imprime el XDR ensamblado sin firmar para la multifirma de mainnet. |
| [`scripts/redeem-contract-smoke.js`](../../scripts/redeem-contract-smoke.js) | Smoke HTTP del canje por contrato en testnet: onboarding + 3 visitas + canje firmado con el mismo código del navegador, verificando deltas on-chain. |

---

## 4. Cuentas y assets

### Cuentas participantes

| Rol | Variable `.env` | Custodia de la secreta | Función en Stellar |
|---|---|---|---|
| **Emisor / Sponsor** | `ISSUER_SECRET` / `ISSUER_PUB` | Backend (`.env`) | Emite `HUELLA`, tiene flags `AUTH_REQUIRED \| AUTH_REVOCABLE`, patrocina reservas de visitantes nuevos, paga el `fee-bump` y ejecuta `setTrustLineFlags`. |
| **Centro de Veteranos** | `CENTRO_SECRET` / `CENTRO_PUB` | Cuenta receptora demo | Recibe los aportes en `USDC` desde comercios o visitantes. Consultada por Horizon en `/transparencia`. |
| **Comercios adheridos** | `MERCHANT_1_SECRET` / `MERCHANT_1_PUB` (y `MERCHANT_2`) | Backend (custodial para aportes de canje) | Co-firman la transferencia de aporte `USDC` hacia `CENTRO` cuando el visitante canjea sus `HUELLA`. |
| **Tesorería demo** | `TREASURY_SECRET` / `TREASURY_PUB` | Backend | Envía `DEMO_FUND_USDC` (`5` USDC) en el flujo técnico `/api/demo/fund` y fondea comercios en setup `mock`. |
| **Emisor USDC mock** | `USDC_ISSUER_MOCK_SECRET` / `PUB` | Backend (solo `USDC_MODE=mock`) | Emite USDC de prueba para desarrollo local sin depender del faucet de Circle. |
| **Visitante** | `localStorage['rmm_secret']` | **Solo navegador del usuario** | Se crea con `0 XLM` (reservas patrocinadas por `ISSUER`). Recibe y quema `HUELLA`, y firma XDRs en [`web/src/lib/wallet.js`](../../web/src/lib/wallet.js). |

### Assets configurados

- **`HUELLA`**: `Asset('HUELLA', config.issuerPub)`. Asset clásico alfanumérico (`credit_alphanum12`). `10` unidades por visita, `30` requeridas para un canje.
- **`USDC`**: `Asset('USDC', issuer)`.
  - En `USDC_MODE=circle` (producción testnet): issuer oficial de Circle en testnet `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`.
  - En `USDC_MODE=mock`: issuer local `USDC_ISSUER_MOCK_PUB`.

---

## 5. Catálogo de transacciones y operaciones

### 5.1 Setup inicial (`scripts/setup-testnet.js`)
1. Fondea con Friendbot las cuentas faltantes (`ISSUER`, `CENTRO`, `TREASURY`, `MERCHANT_1`, `MERCHANT_2`, `USDC_ISSUER_MOCK`).
2. Configura flags en `ISSUER` con `Operation.setOptions({ setFlags: AuthRequiredFlag | AuthRevocableFlag })`.
3. Abre trustlines de `USDC` en `CENTRO`, `TREASURY`, `MERCHANT_1` y `MERCHANT_2`.
4. Si `USDC_MODE=mock`, emite `10000` USDC a `TREASURY` y transfiere `100` USDC a cada comercio.

### 5.2 Onboarding patrocinado (`/api/onboard/build` → `/api/onboard/submit`)
Construido en `buildOnboarding(publicKey)` ([`server/stellar.js`](../../server/stellar.js#L148-L181)) como **una única transacción atómica** con `fee: '1000'`, `timeout: 300 s`, fuente `ISSUER`:
1. `Operation.beginSponsoringFutureReserves({ sponsoredId: publicKey })`
2. `Operation.createAccount({ destination: publicKey, startingBalance: '0' })`
3. `Operation.changeTrust({ asset: HUELLA, source: publicKey })`
4. `Operation.changeTrust({ asset: USDC, source: publicKey })`
5. `Operation.setTrustLineFlags({ trustor: publicKey, asset: HUELLA, flags: { authorized: true } })`
6. `Operation.endSponsoringFutureReserves({ source: publicKey })`

El navegador firma primero el XDR con la clave del visitante (`signXdr`), luego el backend verifica el hash contra `pendingTxs` (`verifyBuiltTx(signedXdr, 'onboard')`), co-firma con `ISSUER` y envía a Horizon. La cuenta queda activa con **0 XLM** y reservas cubiertas por `ISSUER`.

### 5.3 Registro de visita y emisión de `HUELLA` (`POST /api/visit`)
1. [`server/visits.js`](../../server/visits.js) valida firma Ed25519 del mensaje `visita:${stopId}:${ts}`, ventana temporal (`5` min), código HMAC-SHA256 del QR y geolocalización (omitida en `DEMO_MODE=true` o si `coordsVerificadas` es `false`).
2. `mintVisit(publicKey, stopId)` verifica que la cuenta exista y no esté revocada (`assertHuellaAccess`), y envía desde `ISSUER`:
   - `Operation.payment({ destination: publicKey, asset: HUELLA, amount: String(config.huellasPorVisita) })`
   - `Memo.text("visita:${stopId}")`

### 5.4 Canje atómico con aporte del comercio (flujo principal: `/comercio/:id` + `/canjear`) — modo heredado (`REDEEM_MODE=classic`)
> Modo heredado: corre con `REDEEM_MODE=classic` (default) y queda como rollback. Con `REDEEM_MODE=contract` el canje se ejecuta por el contrato Soroban `empremta-routes` (ver §7).

El visitante paga el consumo en pesos en el local; en Stellar ocurre la **quema de 30 Huellas** junto con el **aporte en USDC del comercio al Centro de Veteranos**, en una sola transacción:

```mermaid
sequenceDiagram
    participant C as Comercio (/comercio/:id)
    participant V as Visitante (Navegador + wallet.js)
    participant B as Backend (redemptions.js + stellar.js)
    participant H as Stellar Horizon (Testnet)

    C->>V: Genera QR /canjear?m=m1&monto=10000&ref=AB12CD34
    V->>B: POST /api/redeem/build { publicKey, merchantId, amountArs, ref }
    B->>B: Valida elegibilidad, revocación, tope MAX_TICKET_ARS y calcula aporte BigInt
    B-->>V: Devuelve { xdr, desglose } y guarda hash(xdr) en pendingTxs (5 min)
    V->>V: Muestra desglose y firma XDR con clave local Ed25519 (signXdr)
    V->>B: POST /api/redeem/submit { signedXdr }
    B->>B: verifyBuiltTx(signedXdr, 'redeem') + co-firma MERCHANT_1
    B->>B: Envuelve en buildFeeBumpTransaction(ISSUER, '1000', tx) y firma ISSUER
    B->>H: submitTransactionWithRecovery(feeBump)
    H-->>B: txHash confirmado (ambas operaciones atómicas)
    B-->>V: { txHash, desglose } (también visible en /comercio/:id y /transparencia)
```

Detalles clave en `splitRedemption` y `buildRedemption` ([`server/stellar.js`](../../server/stellar.js#L421-L528)):
- **Cálculo exacto:** descuento `10 %` con tope `DESCUENTO_MAX_ARS` (`2000`), ticket máximo `MAX_TICKET_ARS` (`50000`), aporte del comercio `(totalCents * aportePct / 100) / ARS_PER_USDC` truncado hacia abajo a `7` decimales (`stroops`).
- **Transacción interna** (`source: publicKey`, `fee: '100'`, `Memo.text("canje:${ref}")`):
  1. `Operation.payment({ destination: config.issuerPub, asset: HUELLA, amount: String(config.costoCanje) })` *(quema/devolución al emisor)*
  2. `Operation.payment({ destination: config.centroPub, asset: USDC, amount: fmtStroops(split.aporteStroops), source: merchant.pub })` *(aporte del comercio al centro)*
- **Firmas:** visitante (navegador) + comercio (`merchantKeypair`) en la tx interna, más `ISSUER` como `feeSource` del `FeeBumpTransaction` (`fee: '1000'`).

### 5.5 Flujo técnico de pago USDC con split (`/pagar`)
Implementado en `buildPayment` / `submitPayment` ([`server/stellar.js`](../../server/stellar.js#L316-L382)) y [`server/payments.js`](../../server/payments.js). Mantiene el invariante entero `toCentroStroops + toMerchantStroops === totalStroops` y envía hasta 3 operaciones (`USDC` al comercio, `USDC` a `CENTRO`, devolución de `30 HUELLA` a `ISSUER`) con `Memo.text("pago:${ref}")` envueltas en fee-bump.

### 5.6 Revocación y restauración de `HUELLA` (`scripts/revocar-huellas.js`)
Ejecuta `Operation.setTrustLineFlags({ trustor: pubkey, asset: HUELLA, flags: { authorized: restore } })` firmado por `ISSUER`.
- Con `authorized: false`, Horizon rechaza transferencias con `op_not_authorized`, la API verifica `trustline.is_authorized === false` antes de emitir o canjear y responde `403 ACCOUNT_REVOKED`.
- `/transparencia` reconstruye la lista vigente leyendo el último `set_trust_line_flags` por cuenta desde Horizon.

### 5.7 Transparencia on-chain (`server/transparency.js`)
- `getCentroOnChain()`: consulta la cuenta `CENTRO` y pagina `server.payments().forAccount(config.centroPub).order('desc').limit(200)` filtrando pagos del `USDC` configurado. Usa `page.next()` hasta un tope de `50` páginas y caché de `20 s`.
- `getHuellaRevocations()`: pagina `server.operations().forAccount(config.issuerPub)` buscando `set_trust_line_flags` sobre `HUELLA` y conserva el estado más reciente por `trustor`.
- Ante caída de Horizon, devuelve `{ source: 'db-fallback', reason }` para que la UI muestre explícitamente el origen de los datos.

### 5.8 Metadata SEP-1 (`server/stellarToml.js` + `scripts/set-home-domain.js`)
`GET /.well-known/stellar.toml` publica `NETWORK_PASSPHRASE`, `ACCOUNTS`, `[DOCUMENTATION]` y `[[CURRENCIES]]` para `HUELLA` (`status = "test"`, `display_decimals = 0`, `is_unlimited = true`, `is_asset_anchored = false`). `npm run home-domain` vincula `ISSUER` a un hostname DNS público (≤ 32 bytes).

---

## 6. Controles de seguridad y resiliencia

1. **El servidor solo firma XDR construidos por él:** cada `build*` guarda `tx.hash().toString('hex')` en `pendingTxs` con su `kind` (`'onboard' | 'payment' | 'redeem'`) y TTL de `5` min. `verifyBuiltTx` rechaza con `HASH_MISMATCH` cualquier XDR alterado o vencido.
2. **Recuperación ante errores ambiguos de red:** si `submitTransaction` falla con `tx_bad_seq`, timeout, `429` o `5xx` (`isAmbiguousSubmissionError`), `lookupIncludedTransaction(hash)` consulta Horizon antes de fallar para evitar reenvíos duplicados o falsos negativos.
3. **Resiliencia en lecturas Horizon:** timeout de `10 s` (`Config.setTimeout`) y hasta `2` reintentos con backoff exponencial (`250 ms`, `500 ms`) solo para errores transitorios (`429`, `>=500`, red).
4. **Cero floats en montos:** todas las divisiones y topes se calculan con `BigInt` en [`server/money.js`](../../server/money.js).
5. **Protección contra drenaje e IP:** tope `MAX_TICKET_ARS`, bloqueo de `ref` duplicados en memoria y SQLite (`ALREADY_PAID`), y rate limit / tope diario de wallets nuevas por IP (`MAX_NEW_WALLETS_PER_IP_PER_DAY`) usando `X-Real-IP` en producción.

---

## 7. Contrato Soroban de rutas (`empremta-routes`)

Etapa Instaward ([`PRD-SOROBAN-RUTAS.md`](../../PRD-SOROBAN-RUTAS.md)): además del canje clásico del §5.4, el canje puede ejecutarse por un **contrato Soroban propio** detrás del flag `REDEEM_MODE=classic|contract` (default `classic`). El contrato registra rutas de memoria — beneficiario, sucesor, % de aporte y costo en HUELLA —, quema `HUELLA` a través de su **Stellar Asset Contract (SAC)** y reparte el `paid` del comercio entre el beneficiario de la ruta y la cuenta plataforma. Toda la aritmética es `i128` a 7 decimales con redondeo hacia abajo, y `redeem` es atómico: si algo falla, no se quema ni se transfiere nada.

Código: [`contracts/empremta-routes/`](../../contracts/empremta-routes/) (`src/lib.rs`, `src/events.rs`, `src/test.rs`). Build, tests, deploy y TTL: [contracts/empremta-routes/README.md](../../contracts/empremta-routes/README.md). Despliegue manual a mainnet: [MAINNET-RUNBOOK.md](MAINNET-RUNBOOK.md).

### 7.1 Funciones

| Función | Autoriza | Qué hace |
|---|---|---|
| `__constructor(admin, usdc, huella, platform, platform_bps, max_paid)` | — | Guarda la configuración; valida `platform_bps ≤ 500` y `max_paid > 0`. |
| `create_route(id, beneficiary, successor, contribution_bps, huella_cost)` | admin | Crea la ruta (`RouteExists` si el id ya existe; `contribution_bps ≤ 2000`, `huella_cost > 0`). Evento `route_created`. |
| `update_route(id, contribution_bps, huella_cost, active)` | admin | Cambia parámetros de la ruta. Evento `route_updated`. |
| `set_beneficiary(id, beneficiary, successor)` | admin | Cambia beneficiario y sucesor. Evento `beneficiary_set`. |
| `activate_successor(id)` | admin | `beneficiary := successor`, `successor := None`; `NoSuccessor` si no hay. Evento `successor_activated`. |
| `add_merchant(id, merchant)` / `remove_merchant(id, merchant)` | admin | Habilita/deshabilita un comercio en la ruta (`RouteNotFound` si la ruta no existe). Eventos `merchant_added` / `merchant_removed`. |
| `set_platform(platform, platform_bps)` | admin | Cambia la cuenta y la comisión de plataforma (`platform_bps ≤ 500`). Evento `platform_set`. |
| `set_max_paid(max_paid)` | admin | Cambia el tope por canje (`max_paid > 0`). Evento `max_paid_set`. |
| `propose_admin(new_admin)` / `accept_admin()` | admin / admin pendiente | Traspaso de administración en dos pasos (p. ej. a la multifirma de los socios): `propose_admin` deja la dirección como pendiente (evento `admin_proposed`) y solo `accept_admin`, firmado por esa dirección, la vuelve admin (evento `admin_set`). Sin propuesta: error 11 `NoPendingAdmin`. |
| `upgrade(wasm_hash)` | admin | Reemplaza el código del contrato tras subir un wasm nuevo. |
| `redeem(id, visitor, merchant, paid, reference)` | `visitor` + `merchant` | Canje atómico: quema `huella_cost` HUELLA del visitante vía SAC y reparte `paid` (USDC stroops) entre beneficiario y plataforma. Devuelve `(contribution, fee)`. Evento `redeem`. |
| `get_route(id)`, `get_config()`, `is_merchant(id, merchant)` | — | Lecturas por simulación. `get_route` devuelve `Option<Route>`. |

Los ids de ruta son `String` (no `Symbol`): el charset de `Symbol` no admite `-` y los ids reales son `malvinas-mza`, `ruta-2`. `reference` es `BytesN<8>` (la `ref` alfanumérica del QR del comercio).

### 7.2 Errores (discriminantes estables `1..10`)

Los discriminantes son estables: el backend los mapea a `AppError` en español ([`server/routesContract.js`](../../server/routesContract.js) + [`server/routesErrors.js`](../../server/routesErrors.js)) y nunca se renumeran.

| # | Error | Dispara cuando |
|---|---|---|
| 1 | `AlreadyInitialized` | el constructor corre dos veces |
| 2 | `NotAuthorized` | falta la firma del admin |
| 3 | `RouteExists` | `create_route` con id repetido |
| 4 | `RouteNotFound` | la ruta no existe |
| 5 | `RouteInactive` | la ruta está desactivada |
| 6 | `MerchantNotAllowed` | el comercio no está habilitado en esa ruta |
| 7 | `InvalidAmount` | `paid ≤ 0`, `paid > max_paid` o `huella_cost`/`max_paid` inválidos |
| 8 | `InvalidBps` | `platform_bps > 500` o `contribution_bps > 2000` |
| 9 | `DuplicateRef` | el par (comercio, referencia) ya fue usado |
| 10 | `NoSuccessor` | `activate_successor` sin sucesor definido |

### 7.3 Eventos (topics / data)

Cada evento se emite con `#[contractevent]`: el primer topic es el nombre (símbolo), siguen los campos marcados `#[topic]` y el resto va al mapa `data` por nombre de campo. Son la fuente de `/transparencia` (§7.7).

| Evento | Topics | Data |
|---|---|---|
| `route_created` | `("route_created", route_id)` | `{beneficiary, successor, contribution_bps, huella_cost}` |
| `route_updated` | `("route_updated", route_id)` | `{contribution_bps, huella_cost, active}` |
| `beneficiary_set` | `("beneficiary_set", route_id)` | `{beneficiary, successor}` |
| `successor_activated` | `("successor_activated", route_id)` | `{beneficiary}` (el nuevo beneficiario) |
| `merchant_added` / `merchant_removed` | `(nombre, route_id, merchant)` | `{}` (el comercio viaja como topic para filtrar sin decodificar) |
| `platform_set` | `("platform_set")` | `{platform, platform_bps}` |
| `max_paid_set` | `("max_paid_set")` | `{max_paid}` |
| `admin_set` | `("admin_set")` | `{admin}` (el nuevo admin) |
| `redeem` | `("redeem", route_id)` | `{visitor, merchant, paid, contribution, fee, beneficiary, reference}` |

### 7.4 Storage y TTL

| Clave `DataKey` | Storage | Contenido |
|---|---|---|
| `Admin`, `Usdc`, `Huella`, `Platform`, `PlatformBps`, `MaxPaid` | instance | configuración del contrato |
| `Route(String)` | persistent | struct `Route` por id de ruta |
| `Merchant(String, Address)` | persistent | `true` mientras el comercio está habilitado en la ruta |
| `Ref(Address, BytesN<8>)` | temporary | par (comercio, referencia) ya usado (dedup de canjes) |

`ENTRY_TTL_LEDGERS = REF_TTL_LEDGERS = 518_400` ≈ 30 días a ~5 s por ledger. Cada `redeem` extiende el TTL de la instancia, de la ruta tocada y del comercio tocado; cada función admin extiende la instancia y la ruta que escribe — nada se archiva durante el piloto. Si una entrada persistente se archiva, se recupera con `stellar contract restore` (procedimiento en [contracts/empremta-routes/README.md](../../contracts/empremta-routes/README.md#restoring-an-archived-entry)); las `Ref` temporales no se restauran (la referencia vuelve a ser usable tras el TTL).

### 7.5 Canje con entradas de autorización (`REDEEM_MODE=contract`)

Mismo endpoint y misma UX que el modo clásico; lo que cambia es lo que firma cada parte: el visitante ya no firma la transacción entera sino **solo su `SorobanAuthorizationEntry`**, y la transacción `invokeHostFunction` tiene fuente `ISSUER` (paga fee y recursos; el visitante sigue con `0 XLM`).

```mermaid
sequenceDiagram
    participant C as Comercio (/comercio/:id)
    participant V as Visitante (Navegador + authEntry.js)
    participant B as Backend (redemptions.js + routesContract.js)
    participant R as RPC Soroban
    participant X as Contrato empremta-routes (+ SAC HUELLA/USDC)
    participant I as Indexador (contract_events)

    C->>V: Genera QR /canjear?m=m1&monto=10000&ref=AB12CD34
    V->>B: POST /api/redeem/build { publicKey, merchantId, amountArs, ref }
    B->>B: Validaciones idénticas al clásico (elegibilidad, revocación, topes) + paid/aporte/fee en BigInt
    B->>R: simulateTransaction: redeem(routeId, visitor, merchant, paid, ref), fuente ISSUER
    R-->>B: auth entries + retval (contribution, fee) — verificado contra el cálculo local
    B->>B: Firma la entrada del comercio custodiado (authorizeEntry, validUntil ~60 ledgers)
    B-->>V: { mode:"contract", authEntry (visitante, sin firmar), validUntilLedger, desglose }
    V->>V: Inspecciona el árbol COMPLETO: root redeem(...) + exactamente 1 sub-invocación burn del SAC HUELLA
    V->>V: Firma la entrada con authorizeEntry + clave local Ed25519
    V->>B: POST /api/redeem/submit { signedAuthEntry }
    B->>B: Verifica nonce+raíz (pendiente 5 min), vencimiento exacto y firma ed25519
    B->>R: Re-simula con ambas entradas firmadas, assembleTransaction, firma ISSUER, sendTransaction
    R->>X: redeem(): burn 30 HUELLA + transfer USDC (beneficiario + plataforma)
    X-->>R: txHash confirmado (atómico: todo o nada)
    B-->>V: { txHash, desglose } (persistido con contribution/fee/routeId)
    I->>R: getEvents(contractId) cada ~30 s → persiste el evento "redeem"
    R-->>I: → /transparencia (totales por ruta, comisión, historial)
```

Detalles clave en [`server/routesContract.js`](../../server/routesContract.js):
- **El pendiente es la entrada del visitante, no un XDR:** `pendingBuilds` guarda `sha256(nonce ‖ rootInvocation)` con `kind: 'redeem-contract'` y TTL de `5` min; el submit rechaza (`HASH_MISMATCH`) cualquier entrada que no coincida con un build propio, con vencimiento distinto o vencida.
- **La firma del visitante cubre todo el árbol de autorización** (y el contrato es actualizable por su admin): [`web/src/lib/authEntry.js`](../../web/src/lib/authEntry.js) se niega a firmar salvo que la raíz sea `redeem` del contrato esperado con los args exactos de la pantalla y **exactamente una** sub-invocación `burn(visitor, huella_cost)` del SAC de HUELLA — cuyo id se deriva en el navegador desde `huellaAsset` + passphrase de `/api/config`. Un comercio no resuelto o cualquier otra forma de árbol rechaza la firma (fail closed).
- **Verificación local antes de tocar la red:** el submit comprueba la firma ed25519 contra `buildAuthorizationEntryPreimage` y luego **re-simula** con ambas entradas firmadas antes de ensamblar y enviar; el retval de la simulación de build ya fue comparado contra el `contractSplit` local.
- **Errores del contrato → español:** `Error(Contract, #N)` se atribuye por contract id en los diagnostic events del RPC y se mapea a `ROUTE_UNAVAILABLE` (4/5), `INVALID_INPUT` (6/7), `ALREADY_PAID` (9) o `CONTRACT_ERROR`; errores de los SAC (trustline revocada, saldo insuficiente) se traducen a `ACCOUNT_REVOKED`, `INSUFFICIENT_BALANCE` o `MERCHANT_NO_FUNDS`.
- **Recuperación ante errores ambiguos:** si el envío falla con timeout/red, se consulta `getTransaction(hash)` antes de reintentar, igual que `submitTransactionWithRecovery` del modo clásico.

### 7.6 Configuración multi-red y doble guard de mainnet

Cubierto en §2. En síntesis para el contrato: `server/config.js` suma `REDEEM_MODE` (default `classic`), `ROUTES_CONTRACT_ID` (o `data/soroban-<red>.json`, escrito por el deploy y no versionado), `ROUTE_ID` (default `malvinas-mza`) y `SOROBAN_RPC_URL`. `REDEEM_MODE=contract` exige `ROUTES_CONTRACT_ID` o el server no arranca. En mainnet se suman las condiciones del §2 (`CONFIRM_MAINNET=yes-i-know`, URLs explícitas, `USDC_MODE=circle`, `DEMO_MODE=false`).

Además, [`scripts/soroban-deploy.js`](../../scripts/soroban-deploy.js) tiene un guard propio: en mainnet, si `ROUTES_ADMIN_PUB` no es `ISSUER` (la multifirma 2-de-3 de los socios), el script frena después de desplegar y las operaciones de administración se preparan con `scripts/soroban-admin.js <cmd> --xdr-out`, que arma + simula + ensambla la transacción e imprime el XDR sin firmar ni enviar, para firmarla con la multifirma en una herramienta externa (p. ej. Stellar Laboratory). El paso a paso completo está en [MAINNET-RUNBOOK.md](MAINNET-RUNBOOK.md).

### 7.7 Indexador de eventos y transparencia por contrato

Implementado en [`server/eventIndexer.js`](../../server/eventIndexer.js) (tests en `server/eventIndexer.test.js`).

- El RPC público retiene eventos por **pocos días**, así que los eventos del contrato se **indexan**: un poller cada ~30 s (`EVENTS_POLL_MS`) llama `getEvents` filtrando por `ROUTES_CONTRACT_ID`, desde el último cursor guardado (primera corrida: `EVENTS_START_LEDGER` o el ledger más antiguo que el RPC retiene). Se desactiva en modo clásico sin `ROUTES_CONTRACT_ID` y nunca corre bajo `node --test`.
- Persiste en SQLite en una tabla nueva `contract_events (id TEXT PRIMARY KEY, ledger, ledger_closed_at, tx_hash, contract_id, topic, route_id, data JSON, created_at)` más el cursor en `contract_events_cursor`; inserción idempotente (`INSERT OR IGNORE` por id de evento). Los montos se guardan como strings (i128 → BigInt → string), nunca números JS.
- Si el cursor quedó más viejo que la retención del RPC, el indexador reinicia desde el ledger más antiguo disponible y loguea que pueden faltar eventos (siguen existiendo on-chain); ante errores de RPC reintenta con backoff.
- `/api/transparencia` en modo contrato suma un bloque `contract` con: `contractId` + link al explorer, aporte total por ruta y beneficiario, comisión de plataforma total, últimos canjes (desde eventos `redeem`, con link al explorer) e historial de `beneficiary_set` / `successor_activated`. Si el RPC no responde, devuelve lo indexado con `source: 'db-fallback'`, como hace hoy el bloque `onChain` con Horizon.
- `getEvents` escanea un rango acotado de ledgers por llamada: una página puede volver **vacía con el cursor a mitad de rango**. El indexador sigue paginando hasta que el ledger del cursor alcanza `latestLedger`.
- El total `onChain` (Horizon) cuenta los pagos clásicos a `CENTRO` **y** las transferencias USDC del contrato, que Horizon reporta como registros `invoke_host_function` con la transferencia dentro de `asset_balance_changes`. El bloque `contract` es el desglose por ruta de esa misma plata: no se suman.
- Las revocaciones de `HUELLA` se siguen leyendo de Horizon como en §5.6.

---

## 8. Evidencia verificable en Stellar Testnet

- **Cuenta receptora del Centro de Veteranos (demo):**  
  <https://stellar.expert/explorer/testnet/account/GBHXS34PWIOSNBPYMZMFR7JFGY2WYE4634QLPB4PUHCIQSQF2HSGJOPL>
- **Cuenta del comercio adherido (Einstein Coffee Club):**  
  <https://stellar.expert/explorer/testnet/account/GCTJPXLNTY5JCO4JV6PN22YOZJOWXQ2ZD7FWCHDXSEBADWSY2EHQ7FSN>
- **Transacción atómica de canje verificada (quema `30 HUELLA` + aporte `0.3214285 USDC` + fee-bump):**  
  <https://stellar.expert/explorer/testnet/tx/ff4c2f631185f021f997a892918288daa85da90e609ece2293e415c0dfb743e2>
- **Transacción atómica de pago dividido `/pagar` (flujo técnico anterior):**  
  <https://stellar.expert/explorer/testnet/tx/d2c5b5f8ab4fff642c707d4f9c1775063b0f290c673955dc8bf98606a9e08de3>
- **Contrato Soroban `empremta-routes` desplegado en testnet:**  
  <https://stellar.expert/explorer/testnet/contract/CCIRZLM2OXYKFWWBZGQ5IQWJPAEIGOUSVJKO3EWYLGPCFJ5IBBAZ6KQH>
- **Transacción de deploy del contrato (sal determinística `empremta-routes:v1`):**  
  <https://stellar.expert/explorer/testnet/tx/a01a598e45ee106debdfbf1b17c5889349a62fd4d877451d7a650162067bc719>
- **Canje real por contrato, firmado con auth entry del visitante (visitante −30 HUELLA · CENTRO +0,3214285 USDC · plataforma +0,1285714 USDC · comercio −0,45 USDC):**  
  <https://stellar.expert/explorer/testnet/tx/d1387d6db1db37c8b13a7e51f87514db1a006ba2e4d4bd4bd13b935bb5279257>
