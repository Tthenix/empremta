# Scripts operativos y CLI (`scripts/`)

Herramientas de línea de comandos para configurar, probar, operar y verificar Empremta en **Stellar Testnet** y sus códigos QR impresos.

> Detalle técnico de cada operación Stellar: [ARQUITECTURA-STELLAR.md](../doc/stellar/ARQUITECTURA-STELLAR.md).

| Script | Comando npm | Qué hace |
|---|---|---|
| [`setup-testnet.js`](setup-testnet.js) | `npm run setup` | Genera/actualiza `.env`, crea y fondea las 6 cuentas con Friendbot, activa `AUTH_REQUIRED \| AUTH_REVOCABLE` en `ISSUER`, abre trustlines `USDC` y fondea `TREASURY`/`MERCHANT_*` en modo `mock`. |
| [`e2e-testnet.js`](e2e-testnet.js) | `npm run e2e` / `npm run e2e -- --http` | Ejecuta el flujo completo contra Testnet real (onboarding patrocinado, 3 visitas, fondeo demo, pago atómico, canje, revocación/restauración, transparencia on-chain y SEP-1). |
| [`revocar-huellas.js`](revocar-huellas.js) | `npm run revocar -- <G...pub> [--restore]` | Suspende o restaura la trustline `HUELLA` de una cuenta mediante `setTrustLineFlags` firmado por `ISSUER`. Usa el guard de red (`resolveNetwork`): en mainnet exige `STELLAR_NETWORK=mainnet` + `CONFIRM_MAINNET=yes-i-know` y enlaza al explorer de la red. |
| [`set-home-domain.js`](set-home-domain.js) | `npm run home-domain -- --domain <host>` | Configura `home_domain` (máx. 32 bytes) en `ISSUER` para vincular `/.well-known/stellar.toml` (SEP-1). Mismo guard de red que `revocar`. |
| [`generate-qr.js`](generate-qr.js) | `npm run qr` | Genera en `dist/qr/` los PNG y PDFs de carteles A4 con firma HMAC usando las fuentes y logos en `doc/brand/` y `doc/empremta-marca/`. |
| [`verify-qr.js`](verify-qr.js) | `node scripts/verify-qr.js` | Decodifica los PNG generados en `dist/qr/` con `jsQR` y verifica que coincidan exactamente con las URLs y códigos HMAC esperados. |
| [`soroban-deploy.js`](soroban-deploy.js) | `npm run soroban:deploy` | Despliega en Soroban los SAC de HUELLA/USDC y el contrato `empremta-routes` con sal determinística, crea las rutas iniciales y habilita los comercios. Idempotente; escribe `data/soroban-<network>.json` (no versionado). El USDC del constructor (inmutable) se valida antes de cualquier transacción con las mismas reglas que `buildConfig`; en mainnet exige `USDC_MODE=circle`, `DEMO_MODE=false` y el emisor de Circle `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`. Imprime solo el host del RPC. |
| [`soroban-admin.js`](soroban-admin.js) | `npm run soroban:admin -- <cmd> [args]` | Administra el contrato: `show` (incluye admin pendiente), `set-beneficiary`, `activate-successor`, `add-merchant`, `remove-merchant`, `update-route`, `set-platform`, `set-max-paid`, `propose-admin <G...>`, `accept-admin`. Lee el admin on-chain antes de cada operación. Sin `--xdr-out` firma con `ISSUER_SECRET` y se niega si el firmante requerido no es `ISSUER`; con `--xdr-out [--source <G...>]` arma la tx con el admin on-chain (o el admin pendiente para `accept-admin`) como cuenta fuente e imprime el XDR sin firmar, la cuenta fuente y la secuencia. |
| [`redeem-contract-smoke.js`](redeem-contract-smoke.js) | `node scripts/redeem-contract-smoke.js` | Smoke HTTP del canje por contrato en **testnet**: levanta el server con `REDEEM_MODE=contract`, hace onboarding + 3 visitas + canje firmado con el mismo código del navegador y verifica los deltas on-chain, el re-submit y la ref repetida. |
| `e2e-testnet.js --contract` *(en construcción por otro agente)* | `npm run e2e:contract` | E2E del canje por contrato contra **testnet** (onboarding, 3 visitas, canje `redeem`, saldos, evento indexado, revocación y canje rechazado). **Nunca correr contra mainnet ni producción.** |

## Guard de red (`server/network.js`)

Ambos scripts Soroban resuelven la red con `resolveNetwork` antes de tocar nada:

- `STELLAR_NETWORK=testnet` (default): `HORIZON_URL` y `SOROBAN_RPC_URL` **deben** contener `testnet`.
- `STELLAR_NETWORK=mainnet`: exige además `CONFIRM_MAINNET=yes-i-know` y rechaza cualquier URL que contenga `testnet` o `futurenet`. Devin no ejecuta nada en mainnet; el deploy real lo hace un socio a mano (PRD §10.2).
- Si el admin **on-chain** del contrato (`get_config().admin`) no es la cuenta fuente (`ISSUER`), `soroban-deploy.js` frena después de desplegar el contrato (en cualquier red) y los pasos de administración se preparan con `soroban-admin.js <cmd> --xdr-out`.
- `--xdr-out` arma + simula + ensambla la transacción **con el firmante on-chain como cuenta fuente** (el admin; para `accept-admin`, el admin pendiente), así el `require_auth` del contrato se resuelve con credenciales de cuenta fuente y la multifirma lo satisface firmando el sobre en Stellar Laboratory. Imprime la cuenta fuente y la secuencia; la tx vale 1 h. `--source <G...>` pisa la cuenta fuente (solo con `--xdr-out`).
- La transferencia de administración es en dos pasos: `propose-admin <G...>` (firma el admin actual) y `accept-admin` (firma el admin pendiente; error 11 `NoPendingAdmin` si no hay propuesta).
