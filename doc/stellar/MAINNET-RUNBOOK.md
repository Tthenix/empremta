# Runbook de despliegue a mainnet — contrato `empremta-routes`

> **Este documento no se ejecutó; el deploy lo hace un socio a mano.** Ningún paso fue corrido contra mainnet por el equipo técnico. Los scripts tienen doble guard (ver §2) y la administración final queda en una multifirma de los socios, no en una clave del backend.

Pasos para desplegar el contrato Soroban de rutas ([`contracts/empremta-routes/`](../../contracts/empremta-routes/)) en **Stellar mainnet** y dejar la app operando con `REDEEM_MODE=contract`. Contexto técnico completo: [ARQUITECTURA-STELLAR.md](ARQUITECTURA-STELLAR.md) §2 y §7.

## 0. Prerequisitos (antes de tocar la terminal)

- [ ] **Multifirma 2-de-3 de los socios creada** por los propios socios (cuenta `G...` con 3 firmantes, threshold 2). Anotar su clave pública: será `ROUTES_ADMIN_PUB` y `ROUTES_PLATFORM_PUB`. Nadie del equipo técnico crea ni custodia esta cuenta.
- [ ] **Trustlines de USDC de Circle (mainnet)** abiertas en `CENTRO` (beneficiario), en la cuenta plataforma (la multifirma) y en cada comercio (`MERCHANT_1_PUB`, `MERCHANT_2_PUB` si existe). El issuer de USDC de Circle en mainnet es `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`.
- [ ] **`ISSUER` fondeada con XLM** para fees de red y renta de storage Soroban (upload del wasm, instancia del contrato, entradas persistentes de rutas y comercios). Unos pocos XLM alcanzan para el deploy; monitorear el saldo después (ver §6).
- [ ] **Proveedores elegidos por el operador:** `HORIZON_URL` y `SOROBAN_RPC_URL` explícitas de mainnet. No hay default: ninguna puede contener `testnet` ni `futurenet` (el guard las rechaza).
- [ ] **`ISSUER` con flags `AUTH_REQUIRED | AUTH_REVOCABLE`** (`setOptions`) **antes** de que exista cualquier trustline de HUELLA. En testnet lo hace `scripts/setup-testnet.js`; en mainnet no hay script: se hace a mano una sola vez. Sin `AUTH_REVOCABLE` la suspensión de cuentas (`npm run revocar`) no funciona.
- [ ] **Cuentas de mainnet creadas y fondeadas a mano** (no hay Friendbot): `ISSUER`, `CENTRO`, `TREASURY` y cada comercio, con XLM para su reserva base y sus trustlines.
- [ ] **Cada comercio con saldo USDC real** suficiente para contribution + fee por canje esperado.
- [ ] **Toolchain del operador:** Rust + `cargo` con el target `wasm32v1-none`, `stellar-cli` ≥ v30 (o `STELLAR_CLI_VERSION` exportada para compilar con cargo) y Node ≥ 22.12.

## 1. Variables de entorno exactas

Partir de `.env.example` y completar en un `.env` local del operador (nunca commiteado):

| Variable | Valor en mainnet |
|---|---|
| `STELLAR_NETWORK` | `mainnet` |
| `CONFIRM_MAINNET` | `yes-i-know` (exacto; sin esto todo se niega a correr) |
| `HORIZON_URL` | URL explícita del proveedor elegido (sin `testnet`/`futurenet`) |
| `SOROBAN_RPC_URL` | URL explícita del proveedor elegido (sin `testnet`/`futurenet`) |
| `USDC_MODE` | `circle` (obligatorio en mainnet) |
| `USDC_CIRCLE_ISSUER` | Vacío o exactamente `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`. El deploy se niega con cualquier otro valor: el SAC de USDC queda grabado en el constructor y no se puede cambiar |
| `DEMO_MODE` | `false` (obligatorio en mainnet; el servidor y el deploy se niegan si no) |
| `ISSUER_SECRET` / `ISSUER_PUB` | Cuenta fuente: firma el deploy y el envío de cada canje (paga fees y renta) |
| `CENTRO_PUB` | Beneficiario de la ruta `malvinas-mza` |
| `TREASURY_PUB` | Cuenta tesorería (default de plataforma si no se define `ROUTES_PLATFORM_PUB`) |
| `MERCHANT_1_PUB` / `MERCHANT_2_PUB` | Comercios a habilitar en `malvinas-mza` |
| `ROUTES_ADMIN_PUB` | **Vacío** (admin inicial = `ISSUER`). La multifirma se incorpora en §4 con el traspaso en dos pasos, que prueba que puede firmar antes de que el cambio tenga efecto. No poner la multifirma acá: el constructor no verifica que esa cuenta pueda firmar |
| `ROUTES_PLATFORM_PUB` | La multifirma de los socios (cobra el 2 % de cada canje) |
| `ROUTES_DEPLOY_TAG` | `v1` (o el tag acordado; la sal determinística es `sha256("empremta-routes:<tag>")`) |
| `ROUTES_CONTRACT_ID` | Vacío hasta el deploy; luego el id que imprime el script (o `data/soroban-mainnet.json`) |
| `ROUTE_ID` | `malvinas-mza` |
| `REDEEM_MODE` | `classic` hasta verificar el deploy; `contract` para operar |
| `MERCHANT_1_SECRET` / `MERCHANT_2_SECRET` | Necesarias en el **servidor**: en el piloto el backend custodia al comercio y firma su autorización en cada canje (decisión D8 del PRD). Tratarlas como secretos de producción |
| `QR_SECRET`, `PUBLIC_BASE_URL`, `DB_PATH` | Igual que en producción hoy. **No cambiar `QR_SECRET`**: el código de cada cartel QR impreso es un HMAC con esa clave; si se rota, hay que reimprimir todos los carteles |
| `EVENTS_START_LEDGER` | Ledger del deploy del contrato, para que el indexador de transparencia arranque desde ahí. Tiene que estar dentro de la retención de eventos del proveedor RPC (en general ~7 días): arrancar el servidor en `REDEEM_MODE=contract` dentro de esa ventana |

## 2. Build y tests del contrato

```bash
npm run contract:test    # suite completa del contrato (cargo test)
npm run contract:build   # genera contracts/empremta-routes/target/wasm32v1-none/release/empremta_routes.wasm
```

Sin `stellar-cli` en PATH, el build del wasm necesita `STELLAR_CLI_VERSION` exportada (ver [contracts/empremta-routes/README.md](../../contracts/empremta-routes/README.md)).

### 2.1 Ensayo en testnet (obligatorio antes de mainnet)

Con el `.env` de **testnet**:

```bash
npm run soroban:rehearsal
```

Despliega un contrato descartable y crea una multifirma 2-de-2 de prueba. Después corre con el CLI real los pasos de §4 y §5: `propose-admin`, `accept-admin --xdr-out` firmado por la multifirma, una operación admin firmada por la multifirma, el rechazo de una operación firmada solo por `ISSUER` y la devolución del admin. Al final restaura `data/soroban-testnet.json`. Tiene que terminar con `ENSAYO OK`.

## 3. Deploy

```bash
STELLAR_NETWORK=mainnet CONFIRM_MAINNET=yes-i-know \
  ROUTES_PLATFORM_PUB=<G_multifirma> \
  npm run soroban:deploy
```

El script ([`scripts/soroban-deploy.js`](../../scripts/soroban-deploy.js)) es idempotente y hace, en orden:

1. Crea o reutiliza los **SAC de HUELLA y USDC** (el de USDC de Circle ya existe; el id se deriva del asset + passphrase).
2. Sube el wasm y despliega `empremta-routes` con **sal determinística** (`sha256("empremta-routes:<ROUTES_DEPLOY_TAG>")` sobre la cuenta deployer + passphrase): una re-ejecución encuentra el mismo contract id y no duplica nada.
3. Crea las rutas iniciales `malvinas-mza` (beneficiario `CENTRO`, 500 bps, 30 HUELLA) y `ruta-2` (beneficiario `TREASURY`, 0 bps) y habilita `MERCHANT_1`/`MERCHANT_2` en `malvinas-mza`.
4. Imprime `ROUTES_CONTRACT_ID` y escribe `data/soroban-mainnet.json` (`data/` no se versiona).

> El paso 3 corre solo si el admin **on-chain** (`get_config().admin`) es `ISSUER`. Si no, el script frena después del deploy y las rutas/comercios se crean con `--xdr-out` (§5). Esto cubre también una re-ejecución del deploy después de §4.
>
> El log imprime solo el host del RPC, no la URL completa, porque muchos proveedores ponen la API key en la URL.

Anotar y verificar el `ROUTES_CONTRACT_ID` y los hashes impresos en el explorer (`https://stellar.expert/explorer/public`).

## 4. Pasar la administración a la multifirma

Con las rutas creadas (paso 3 completado con admin = `ISSUER`), el traspaso tiene **dos pasos**. El cambio solo tiene efecto cuando la multifirma firma: una dirección mal tipeada o que no puede firmar nunca deja el contrato bloqueado.

```bash
# 4.1 ISSUER propone a la multifirma (se firma y envía localmente)
STELLAR_NETWORK=mainnet CONFIRM_MAINNET=yes-i-know \
  npm run soroban:admin -- propose-admin <G_multifirma>

# 4.2 La multifirma acepta: imprime el XDR con la multifirma como cuenta fuente
STELLAR_NETWORK=mainnet CONFIRM_MAINNET=yes-i-know \
  npm run soroban:admin -- accept-admin --xdr-out
```

El XDR de 4.2 se firma con 2 de 3 firmantes en Stellar Laboratory y se envía desde ahí (ver §5). La multifirma paga ese fee, así que necesita XLM.

Verificar con `npm run soroban:admin -- show malvinas-mza` que `admin` es la multifirma y que el admin pendiente es `(ninguno)`. Si `accept-admin` dice que no hay propuesta (error 11 `NoPendingAdmin`), repetir 4.1. Hasta que 4.2 se confirme, `ISSUER` sigue siendo admin y una nueva propuesta reemplaza a la anterior.

**A partir de aquí `ISSUER` ya no administra el contrato**: solo queda como cuenta fuente que paga fees de cada `redeem`. El CLI sin `--xdr-out` se niega a firmar operaciones admin.

## 5. Operaciones de administración posteriores (multifirma)

Después de §4, toda operación admin se prepara con `--xdr-out` y se firma externamente:

```bash
STELLAR_NETWORK=mainnet CONFIRM_MAINNET=yes-i-know \
  npm run soroban:admin -- <comando> [args] --xdr-out
```

Esto arma la transacción **con el admin on-chain (la multifirma) como cuenta fuente**, la simula, la ensambla con auth y recursos e **imprime el XDR sin firmar ni enviar**, junto con la cuenta fuente y el número de secuencia usados. Como la multifirma es la fuente, sus firmas sobre la transacción satisfacen el `require_auth` del contrato. La firman 2 de 3 firmantes en Stellar Laboratory (u otra herramienta de multifirma) y la envían desde ahí.

- El XDR vale **1 hora**. Si vence, o si otra transacción de la multifirma usó esa secuencia, hay que generarlo de nuevo.
- `--source <G...>` cambia la cuenta fuente (solo con `--xdr-out`).

Comandos disponibles: `set-beneficiary`, `activate-successor`, `add-merchant`, `remove-merchant`, `update-route`, `set-platform`, `set-max-paid`, `propose-admin`, `accept-admin`, `show` (solo lectura, no necesita firma; incluye el admin pendiente). Referencia: [scripts/README.md](../../scripts/README.md).

## 6. Monitoreo de TTL y renta

- Las entradas de configuración (instance), rutas y comercios (persistent) tienen TTL objetivo de ~30 días (`518_400` ledgers) y **cada `redeem` y cada operación admin los extiende** — con actividad normal nada se archiva.
- Las `Ref` de dedup son temporary (~30 días): expiran solas y una referencia vuelve a ser usable por el mismo comercio; no se restauran.
- Monitorear periódicamente: `npm run soroban:admin -- show malvinas-mza` (lee estado por simulación) y la página del contrato en el explorer.
- Si una ruta o comercio quedó archivado por inactividad: `stellar contract restore --id <CONTRACT_ID> --key <clave> --source <cuenta> --network mainnet`; la instancia completa se restaura sin `--key`. Procedimiento exacto en [contracts/empremta-routes/README.md](../../contracts/empremta-routes/README.md).
- Vigilar el saldo XLM de `ISSUER`: cada canje consume fee + recursos Soroban.

## 7. Rollback a modo clásico

Si algo falla, la vuelta es una variable de entorno:

```bash
REDEEM_MODE=classic   # + reiniciar el servidor
```

El canje vuelve al flujo clásico de dos operaciones `payment` (ARQUITECTURA-STELLAR.md §5.4) sin tocar el contrato ni la base. El contrato queda desplegado y sus datos intactos para reintentar con `REDEEM_MODE=contract`.

## 8. Checklist post-deploy

- [ ] El contrato aparece en el explorer de mainnet y `get_config` devuelve admin = multifirma, `platform` = multifirma, `platform_bps = 200`, `max_paid = 400000000` (40 USDC).
- [ ] `malvinas-mza` existe y `is_merchant` devuelve `true` para cada comercio.
- [ ] El servidor corre con `REDEEM_MODE=contract`, `ROUTES_CONTRACT_ID` y `ROUTE_ID` definidos, y `/api/config` reporta `redeemMode: "contract"` y `platformBps: 200`.
- [ ] **Un canje real chico** de punta a punta desde el celular: en el explorer se ve una sola transacción Soroban con `burn` de HUELLA + dos `transfer` de USDC (beneficiario + plataforma) y el evento `redeem`.
- [ ] `/transparencia` muestra el canje desde los eventos indexados (bloque `contract`, `source: 'contract-events'`).
- [ ] La revocación de HUELLA sigue funcionando vía `setTrustLineFlags` clásico: `STELLAR_NETWORK=mainnet CONFIRM_MAINNET=yes-i-know npm run revocar -- <G...>` (y `--restore`) (una trustline revocada hace fallar el `burn` y revierte el canje completo).
- [ ] `data/soroban-mainnet.json` quedó en la máquina del operador y ningún secreto se commiteó.
