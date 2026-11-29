# Backend (`server/`)

API Express + SQLite + SDK clásico de Stellar (`@stellar/stellar-sdk`) para Stellar Testnet.

> Documentación detallada de la capa blockchain: [ARQUITECTURA-STELLAR.md](../doc/stellar/ARQUITECTURA-STELLAR.md).  
> Contrato HTTP completo: [API_CONTRACT.md](../doc/API_CONTRACT.md).

## Módulos

### Núcleo Stellar
| Archivo | Responsabilidad |
|---|---|
| [`stellar.js`](stellar.js) | Instancia Horizon, definición de `HUELLA` y `USDC`, guard `pendingTxs`, onboarding patrocinado, minting de visitas, splits enteros, construcción/firma de canjes y pagos con `FeeBumpTransaction`, y recuperación tras errores ambiguos. |
| [`transparency.js`](transparency.js) | Lectura paginada directa en Horizon de pagos `USDC` recibidos por el Centro y operaciones `set_trust_line_flags` de revocación, con caché de `20 s` y fallback explícito. |
| [`stellarToml.js`](stellarToml.js) | Generación de `/.well-known/stellar.toml` conforme a SEP-1. |
| [`horizon-utils.js`](horizon-utils.js) | Timeout global de `10 s`, reintentos exponenciales en lecturas y clasificación de errores ambiguos de envío. |

### Flujos de negocio y endpoints
| Archivo | Responsabilidad |
|---|---|
| [`index.js`](index.js) | Punto de entrada HTTP (`app.listen`). |
| [`app.js`](app.js) | Rutas Express (`/api/*`, `/.well-known/stellar.toml`), rate limit por IP, límite diario de wallets nuevas y servido estático de `web/dist`. |
| [`visits.js`](visits.js) | Validación de firma Ed25519 del visitante, código HMAC-SHA256 del QR, vigencia y registro de visitas (`mintVisit`). |
| [`redemptions.js`](redemptions.js) | Flujo principal de canje con aporte del comercio (elegibilidad, revocación on-chain, firma dual y registro en SQLite). |
| [`payments.js`](payments.js) | Flujo técnico `/pagar` (split directo en USDC) y fondeo demo único (`fundDemoOnce`). |
| [`eligibility.js`](eligibility.js) | Regla de paradas mínimas distintas requeridas para canjear. |

### Configuración, datos y utilidades
| Archivo | Responsabilidad |
|---|---|
| [`config.js`](config.js) | Carga `.env`, impone `testnet` obligatorio y valida `USDC_MODE`. |
| [`content.js`](content.js) | Carga `content/stops.json` y `content/merchants.json` exponiendo listados y detalles seguros. |
| [`db.js`](db.js) | Persistencia SQLite (`visitors`, `visits`, `payments`, `redemptions`, `demo_funds`). |
| [`money.js`](money.js) | Operaciones aritméticas exactas con `BigInt` para stroops y pesos escalados. |
| [`errors.js`](errors.js) | `AppError` y mapeo de códigos Horizon (`result_codes`) a mensajes humanos en español. |
