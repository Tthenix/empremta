# Scripts operativos y CLI (`scripts/`)

Herramientas de línea de comandos para configurar, probar, operar y verificar Empremta en **Stellar Testnet** y sus códigos QR impresos.

> Detalle técnico de cada operación Stellar: [ARQUITECTURA-STELLAR.md](../doc/stellar/ARQUITECTURA-STELLAR.md).

| Script | Comando npm | Qué hace |
|---|---|---|
| [`setup-testnet.js`](setup-testnet.js) | `npm run setup` | Genera/actualiza `.env`, crea y fondea las 6 cuentas con Friendbot, activa `AUTH_REQUIRED \| AUTH_REVOCABLE` en `ISSUER`, abre trustlines `USDC` y fondea `TREASURY`/`MERCHANT_*` en modo `mock`. |
| [`e2e-testnet.js`](e2e-testnet.js) | `npm run e2e` / `npm run e2e -- --http` | Ejecuta el flujo completo contra Testnet real (onboarding patrocinado, 3 visitas, fondeo demo, pago atómico, canje, revocación/restauración, transparencia on-chain y SEP-1). |
| [`revocar-huellas.js`](revocar-huellas.js) | `npm run revocar -- <G...pub> [--restore]` | Suspende o restaura la trustline `HUELLA` de una cuenta mediante `setTrustLineFlags` firmado por `ISSUER`. |
| [`set-home-domain.js`](set-home-domain.js) | `npm run home-domain -- --domain <host>` | Configura `home_domain` (máx. 32 bytes) en `ISSUER` para vincular `/.well-known/stellar.toml` (SEP-1). |
| [`generate-qr.js`](generate-qr.js) | `npm run qr` | Genera en `dist/qr/` los PNG y PDFs de carteles A4 con firma HMAC usando las fuentes y logos en `doc/brand/` y `doc/empremta-marca/`. |
| [`verify-qr.js`](verify-qr.js) | `node scripts/verify-qr.js` | Decodifica los PNG generados en `dist/qr/` con `jsQR` y verifica que coincidan exactamente con las URLs y códigos HMAC esperados. |
