# Arquitectura Stellar en Empremta

Documentación técnica de cómo Empremta integra **Stellar Testnet** usando **operaciones clásicas** (`@stellar/stellar-sdk` v17), sin contratos Soroban y sin exponer llaves ni conceptos cripto al visitante.

> Auditoría de cumplimiento contra las skills oficiales del SDF: [STELLAR-AUDIT.md](STELLAR-AUDIT.md).  
> Contrato HTTP entre frontend y backend: [API_CONTRACT.md](../API_CONTRACT.md).

---

## 1. Por qué Stellar (y qué no resuelve una base de datos)

1. **Liquidación atómica entre partes independientes:** en un canje (`/canjear`) o pago dividido (`/pagar`), la quema de `30 HUELLA` y el envío de `USDC` al Centro de Veteranos ocurren en una **única transacción atómica** en Stellar. Si una operación falla, no se ejecuta ninguna.
2. **Control regulado de `HUELLA`:** la cuenta `ISSUER` opera con `AUTH_REQUIRED` y `AUTH_REVOCABLE`. Solo el emisor autoriza qué cuentas pueden recibir o usar `HUELLA` y puede suspender/restaurar una trustline públicamente ante fraude (`setTrustLineFlags`).
3. **UX sin fricción ni XLM del visitante:** la creación de cuenta y trustlines usa **Sponsored Reserves** (`beginSponsoringFutureReserves` / `endSponsoringFutureReserves`), y el envío de transacciones usa **Fee-Bump** patrocinado por `ISSUER`. El visitante arranca con `0 XLM` y nunca compra gas.
4. **Transparencia auditable sin confiar en el backend:** `/transparencia` consulta directamente **Horizon** (pagos `USDC` entrantes a `CENTRO` y operaciones `set_trust_line_flags` de `ISSUER`), con respaldo explícito de base de datos solo si Horizon no responde.
5. **Metadata estándar SEP-1:** el servidor publica `/.well-known/stellar.toml` describiendo la red, las cuentas y el asset `HUELLA` como token de demostración sin valor monetario.

---

## 2. Restricción de red (solo Testnet)

Tanto el servidor como los scripts CLI se niegan a operar fuera de Testnet:

- [`server/config.js`](../../server/config.js): exige que `HORIZON_URL` contenga `"testnet"` y que `USDC_MODE` sea `"mock"` o `"circle"`.
- Todas las transacciones se construyen y parsean explícitamente con `Networks.TESTNET`.
- [`scripts/setup-testnet.js`](../../scripts/setup-testnet.js), [`scripts/revocar-huellas.js`](../../scripts/revocar-huellas.js) y [`scripts/set-home-domain.js`](../../scripts/set-home-domain.js) validan que `HORIZON_URL` apunte a Testnet antes de firmar.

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
| [`web/src/lib/wallet.js`](../../web/src/lib/wallet.js) | Genera y persiste el `Keypair` Ed25519 en `localStorage` (`rmm_secret`), firma mensajes de visita y firma XDRs con `Networks.TESTNET`. La clave secreta nunca viaja al servidor. |
| [`scripts/setup-testnet.js`](../../scripts/setup-testnet.js) | Setup idempotente: crea cuentas, fondea con Friendbot, activa flags del `ISSUER`, abre trustlines de `USDC` y fondea `TREASURY`/`MERCHANT_*` en modo `mock`. |
| [`scripts/revocar-huellas.js`](../../scripts/revocar-huellas.js) | CLI de suspensión y restauración de cuentas (`setTrustLineFlags`) por parte de `ISSUER`. |
| [`scripts/set-home-domain.js`](../../scripts/set-home-domain.js) | CLI para fijar `home_domain` (máx. 32 bytes) en `ISSUER` mediante `Operation.setOptions`. |
| [`scripts/e2e-testnet.js`](../../scripts/e2e-testnet.js) | Prueba integral contra Testnet real (modo directo y modo `--http`): onboarding, 3 visitas, fondeo, pago atómico, revocación/restauración, transparencia y SEP-1. |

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

### 5.4 Canje atómico con aporte del comercio (flujo principal: `/comercio/:id` + `/canjear`)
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

## 7. Evidencia verificable en Stellar Testnet

- **Cuenta receptora del Centro de Veteranos (demo):**  
  <https://stellar.expert/explorer/testnet/account/GBHXS34PWIOSNBPYMZMFR7JFGY2WYE4634QLPB4PUHCIQSQF2HSGJOPL>
- **Cuenta del comercio adherido (Einstein Coffee Club):**  
  <https://stellar.expert/explorer/testnet/account/GCTJPXLNTY5JCO4JV6PN22YOZJOWXQ2ZD7FWCHDXSEBADWSY2EHQ7FSN>
- **Transacción atómica de canje verificada (quema `30 HUELLA` + aporte `0.3214285 USDC` + fee-bump):**  
  <https://stellar.expert/explorer/testnet/tx/ff4c2f631185f021f997a892918288daa85da90e609ece2293e415c0dfb743e2>
- **Transacción atómica de pago dividido `/pagar` (flujo técnico anterior):**  
  <https://stellar.expert/explorer/testnet/tx/d2c5b5f8ab4fff642c707d4f9c1775063b0f290c673955dc8bf98606a9e08de3>
