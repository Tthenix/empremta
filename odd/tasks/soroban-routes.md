# Feature: Soroban routes contract (empremta-routes)

Objective: replace the classic redemption with an own Soroban contract (routes, HUELLA burn, USDC split beneficiary/platform, public events), testnet first, mainnet-ready (human deploys).
Branches: one per PR, `feat/soroban-<topic>` chained (PR1 base `main`). Delivery: auto-chain per PRD §8. Runners: `cargo test` (contract), `node --test` (JS), `npm run e2e` (testnet, manual).

## Specs

The authoritative spec is `PRD-SOROBAN-RUTAS.md` (repo root). Each S# points to its PRD section; quotes are verbatim.

- S1 — PRD §3 contract `empremta-routes`: types §3.2, functions §3.3, `redeem` §3.4, errors §3.5, storage/TTL §3.6. "Montos en `i128` con 7 decimales (stroops), igual que Stellar. Todos los redondeos **hacia abajo**."
- S2 — PRD §3.7 tests: every checkbox listed there, incl. "`paid = 64_285_714` stroops ... → `contribution = 3_214_285` ... `fee = 1_285_714`".
- S3 — PRD §4 deploy/admin scripts with network guard "`STELLAR_NETWORK=mainnet` **y** `CONFIRM_MAINNET=yes-i-know`". "Devin **no ejecuta nada en mainnet**".
- S4 — PRD §5.1 config multi-network.
- S5 — PRD §5.2/§5.3 backend contract redemption behind `REDEEM_MODE=classic|contract` (default `classic`) + API_CONTRACT update in the same commit.
- S6 — PRD §6 frontend `signAuthEntry` + Redeem; "**La UX no cambia** para el visitante."
- S7 — PRD §5.4 + §6 transparency from indexed contract events (`contract_events` table, cursor, `db-fallback`).
- S8 — PRD §7 e2e `--contract`; "**Nunca correr e2e contra producción ni contra mainnet.**"
- S9 — PRD §9 docs.
- S10 — PRD §10 non-negotiable rules (apply to every task).

## Tasks

| ID | S# | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S1, S2, S9 (contract README) | Devin CLI (L3) | done — reviewed (cargo test 18/18, clippy clean, re-run by Claude) | 6a6c712 |
| T2 | S3 | Devin CLI (L3) | in progress — brief `PROMPT-SOROBAN-T2.md`, branch `feat/soroban-scripts` | — |
| T3 | S4, S5 | Devin CLI (L3) | pending | — |
| T4 | S6 | Devin CLI (L3) | pending | — |
| T5 | S7 | Devin CLI (L3) | pending | — |
| T6 | S8, S9 | Devin CLI (L3) | pending | — |

## Log

- L1 (2026-12-09, user): "@PRD-SOROBAN-RUTAS.md Bien aca tenes a lo que apunta ahora el proyecto, salir del testnet, y hacernos hombres, revisa toda la doc que hay, y ponete a trabajar"
- L2: Env had no Rust toolchain; installed rustup (host x86_64-pc-windows-gnu, no MSVC on machine) + target wasm32v1-none. soroban-sdk latest stable = 30.0.0 (2026-11-24); stellar-cli latest = v30.0.1.
- L3 (2026-12-09, user): "Para segui despues trabajando, pero usa Devin IA, para programar, no te gastes en programar, solo guialo y evalua que lo que hizo esta bien. Vos por lo demas mandale parejo"
  → Route: every task is written by Devin CLI (`devin -p --prompt-file <brief> --permission-mode dangerous`), brief archived in `doc/prompts-archivo/Devin/`. Claude writes briefs, reviews diffs, re-runs checks, and requests corrections.
- L4 T1 review: accepted. Deviation: route ids are `String` (Soroban `Symbol` charset `[a-zA-Z0-9_]` rejects `malvinas-mza`); backend must send ScVal string. Error codes fixed 1..10. Wasm build needs `STELLAR_CLI_VERSION` env (SDK v30 build check) unless stellar-cli is on PATH. Tests map to every §3.7 checkbox (names: redeem_zero_contribution_route, redeem_zero_platform_bps, set_admin_transfers_administration, etc.).
