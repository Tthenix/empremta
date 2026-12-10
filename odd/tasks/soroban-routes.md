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
| T2 | S3 | Devin CLI (L3) | done — reviewed; testnet contract `CCIRZLM2OXYKFWWBZGQ5IQWJPAEIGOUSVJKO3EWYLGPCFJ5IBBAZ6KQH` verified on-chain by Claude | 787eaca, 906dc7e |
| T3 | S4, S5 | Devin CLI (L3) | done — reviewed (Risk items 2,3: Claude read routesContract.js fully; npm test 41/41 re-run) | 6917b66, bfbaea8 |
| T4 | S6 | Devin CLI (L3) | done — reviewed after 1 correction (full auth-tree check); npm test 69/69 re-run | f9f8656, 8302bac, 45de6c0, 509ccb9, 4c3026a, cc15677 |
| T5 | S7 | Devin CLI (L3) | done — reviewed after 1 correction (onChain total missed contract transfers); npm test 96/96 re-run | 401cf9e, 7c516b0, 62f3c94, 9f65dd3 |
| T7 | S5, S9, S10 | inline (Devin refused: untrusted workspace) | done — npm test 98/98 (also in a clean worktree without .env), cargo 18/18, wasm build, web lint/build | 4a06b22, b74cc00, + README fee status |
| T6 | S8, S9 | parallel: T6-docs Devin #2 + T6-e2e Cursor/Grok, integrated by Claude | done — full suite green on feat/soroban-integration | ac1703b, f21dcea, e6dfe16, 2b6a241, 0920201 |

## Log

- L1 (2026-12-09, user): "@PRD-SOROBAN-RUTAS.md Bien aca tenes a lo que apunta ahora el proyecto, salir del testnet, y hacernos hombres, revisa toda la doc que hay, y ponete a trabajar"
- L2: Env had no Rust toolchain; installed rustup (host x86_64-pc-windows-gnu, no MSVC on machine) + target wasm32v1-none. soroban-sdk latest stable = 30.0.0 (2026-11-24); stellar-cli latest = v30.0.1.
- L3 (2026-12-09, user): "Para segui despues trabajando, pero usa Devin IA, para programar, no te gastes en programar, solo guialo y evalua que lo que hizo esta bien. Vos por lo demas mandale parejo"
  → Route: every task is written by Devin CLI (`devin -p --prompt-file <brief> --permission-mode dangerous`), brief archived in `doc/prompts-archivo/Devin/`. Claude writes briefs, reviews diffs, re-runs checks, and requests corrections.
- L4 T1 review: accepted. Deviation: route ids are `String` (Soroban `Symbol` charset `[a-zA-Z0-9_]` rejects `malvinas-mza`); backend must send ScVal string. Error codes fixed 1..10. Wasm build needs `STELLAR_CLI_VERSION` env (SDK v30 build check) unless stellar-cli is on PATH. Tests map to every §3.7 checkbox (names: redeem_zero_contribution_route, redeem_zero_platform_bps, set_admin_transfers_administration, etc.).
- L5 T2 review: accepted. Testnet deploy evidence: deploy tx a01a598e45ee106debdfbf1b17c5889349a62fd4d877451d7a650162067bc719; HUELLA SAC CBXL6GVCEFXLAEM3US73GDZ3OICBPOFY6K6S6DYNRDOBXTKWCWVGWS2N; USDC mock SAC CD5WWLQW3NFE6SEOJEAXXC2UEWQEKL3ZMLX362BHAPAUWOZB5JXIYD5R. Gotcha: `TransactionBuilder.build()` bumps the in-memory Account sequence, so read-only simulations need a fresh account. Follow-ups pushed to T3: explicit mainnet RPC (no third-party default), extract shared helpers to `server/soroban.js`. better-sqlite3 13 loads from bundled prebuilds even when its install script fails.
- L6 T3 review: accepted. Testnet contract redemption tx c60ca0ee3a2274a54a386fa89b75261d1ad3e1e45f47201161c5bd0ffe573c9b (visitor −30 HUELLA, CENTRO +0.3214285, TREASURY +0.1285714, merchant −0.45). Classic e2e passes. Security review: pending key = sha256(nonce‖rootInvocation), local ed25519 check, exact expiration match, merchant entry never leaves server, re-simulation with signed auth, retval compared to local split. Advisories: A1 consumed entry → "El comercio no existe" (fix in T4); A2 SAC error escalated through our contract may map to generic CONTRACT_ERROR (pre-checks mitigate; revisit in T6 e2e revocation case); A3 /api/config awaits RPC without timeout (fix in T4); A4 ambiguous submit not visible → no DB row (T5 indexer covers transparency).
- L7 T4: contract smoke passes signing through `web/src/lib/authEntry.js` (testnet tx 98317bd10d07f6d8ac503f92c378dad34ea61ba0505e1cc23443596eab3b5223; visitor -30 HUELLA, CENTRO +0.3214285, TREASURY +0.1285714, merchant -0.45); headless-Chrome click-through OK (screenshot data/redeem-browser-smoke.png); classic e2e OK; PR-3 review fixes shipped (HASH_MISMATCH on consumed entry, /api/config RPC timeout 3 s).

- L8 T4 review: UX unchanged (screenshot checked), passphrase from /api/config, SDK still lazy. Blocker: authEntry.js validated only the root invocation; visitor signature also covers subInvocations and the contract is upgradeable → require exactly one HUELLA SAC burn(visitor, cost) sub-invocation; also fail closed when merchant pub cannot be resolved. Correction sent to Devin.
- L9 T4 correction accepted: visitor entry must be exactly redeem + one HUELLA SAC burn(visitor, huellaCost); huella SAC id derived in browser from /api/config huellaAsset; merchant unresolved → refuse. Testnet tx d1387d6db1db37c8b13a7e51f87514db1a006ba2e4d4bd4bd13b935bb5279257.
- L10 T5: contract event indexer shipped (`server/eventIndexer.js`, 919-line unit incl. tests — over the 400-line slice budget, kept together so tests ride with code). npm test 88/88, web lint+build green. Testnet verified: smoke redeem cc228a0a5ee77778018241d60d8735fbcbefbed6b04631bacf28e625736dbedf indexed at ledger 6165922; endpoint serves source contract-events (lastIndexedLedger 6165947), restart leaves 13 deduped rows, unreachable RPC → db-fallback, classic mode omits the contract key. Bug found in verification: getEvents pages are range-limited — an empty page can sit mid-range; drain must continue until the cursor's encoded ledger reaches latestLedger.
- L10 (2026-12-09, user): "dale, segui con T5 y T6, si podes hacer que varias terminales de devin, se ejecuten a la vez estaria mejor, para ir mas rapido. tambien tengo cursor, asi que si queres dejarle un .md con instrucciones para q grok 4.7 lo vaya haciendo mandale. literal esta al full, y demas tiene modelos de claude. dejame el prompt listo, con el directorio y todo marcando donde va a estar"
  → T6 split into disjoint units in separate worktrees (based on 87d0036): T6-docs (Devin) and T6-e2e (Cursor/Grok, brief doc/prompts-archivo/Cursor/PROMPT-SOROBAN-T6-E2E.md). Integrator adds package.json e2e:contract script, DECISIONES entry, and the indexer step of the e2e after merging.
- L11 T5 review: Horizon reports contract redemptions as invoke_host_function with USDC transfers inside asset_balance_changes, not as payment; onChain total excluded them. Fixed (9f65dd3): onChain.totalRecibido 10.6874985 = CENTRO balance (8.4374990 classic + 2.2499995 contract). Indexer bug found by Devin: getEvents pages can be empty mid-range; paginate until cursor ledger >= latestLedger.
- L12 T6-docs accepted (ac1703b) + Claude review fixes to the runbook (f21dcea: ISSUER auth flags, manual mainnet accounts, server-side MERCHANT secrets, keep QR_SECRET, EVENTS_START_LEDGER). Integration branch `feat/soroban-integration` = feat/soroban-transparency + merge of feat/soroban-docs; TODO(T5) doc section reconciled with server/eventIndexer.js; DECISIONES Instaward entry added (0920201). Pending: merge feat/soroban-e2e (Cursor/Grok), add `e2e:contract` npm script, wire indexer check in e2e, full run.
- L13 T6-e2e accepted (Grok): A2 real text "HostError: Error(Contract, #11)" (SAC BalanceDeauthorizedError) now → ACCOUNT_REVOKED. Integrator fix: e2e indexer hook used /api/transparency (brief typo by Claude) → /api/transparencia, block mandatory under --http; `npm run e2e:contract` = `--contract --http`. Full run on feat/soroban-integration: npm test 97/97, cargo test 18/18, web lint+build OK, e2e classic M1+M2+M3+F2 OK, e2e:contract CONTRACT E2E HTTP OK (redeem tx 446020acbfb5fa817cc41522b02c5a3ab1bee1f51389fe6d200a5efa835357ab indexed). Advisory left: unattributed SAC #10 (balance) collides with own NoSuccessor=10 → generic CONTRACT_ERROR (pre-checks cover it). Pending humans (PRD §12): phone test in REDEEM_MODE=contract, mainnet deploy per doc/stellar/MAINNET-RUNBOOK.md, README business table once contract mode is live.
- L14 (2026-12-09, user): "amigo soluciona todo y si queres agregar mas cosas mejor, o mejora cosas que veas utiles, recorda q cuando terminemos esta sesion me tenes q decir textual que hiciste"
  → Devin CLI refused ("Refusing to run in an untrusted workspace"); trust setting left untouched, T7 done inline. Unattributed SAC #10 now → INSUFFICIENT_BALANCE 400 (NoSuccessor=10 only comes from activate_successor). CI added (.github/workflows/ci.yml): unit tests need ISSUER/CENTRO/TREASURY/USDC_ISSUER_MOCK _PUB because server/stellar.js builds the HUELLA Asset at import — random throwaway public keys in CI env, proven 98/98 in a clean worktree without .env. README fee row: implemented in contract mode (testnet), classic still without fee. Still for humans: phone test, mainnet deploy, push/PRs.
