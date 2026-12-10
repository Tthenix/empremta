# Devin — Soroban T5: contract event indexer + `/transparencia` (PRD-SOROBAN-RUTAS.md, PR 5)

Work unattended; decide, log non-obvious decisions in `doc/producto/DECISIONES.md`, keep going.

Branch: `feat/soroban-transparency` (already created from `feat/soroban-frontend` and checked out). Conventional Commits, **no AI attribution / Co-Authored-By lines**. **NEVER push. NEVER touch `main`. NEVER run anything against mainnet. NEVER edit `.env`.**

## Read first
`PRD-SOROBAN-RUTAS.md` §5.4, §6 (Transparency), §10 (rule 6!) · `odd/tasks/soroban-routes.md` (S7 + Log) · `contracts/empremta-routes/README.md` (event topics and data layout — the source of truth for decoding) and `src/events.rs` · `server/transparency.js`, `server/app.js` (transparency endpoint, caching, `db-fallback`), `server/db.js`, `server/soroban.js` (PR 3 helpers — reuse the rpc server factory) · `web/src/pages/Transparency.jsx`, `web/src/lib/api.js`, `web/src/lib/mockApi.js` · `doc/API_CONTRACT.md` (transparency section).

## Backend
1. `server/eventIndexer.js`: poller every ~30 s (configurable `EVENTS_POLL_MS`; disabled when `REDEEM_MODE=classic` **and** no `ROUTES_CONTRACT_ID`, and never started under `node --test`). Calls `rpc.Server.getEvents` filtered by the routes contract id, from the last stored cursor/ledger; on first run start from `EVENTS_START_LEDGER` or from the oldest ledger the RPC still retains (RPC keeps only a few days — document this). Paginates until caught up. Idempotent: unique key on the event id (`id` from RPC, or `ledger + txHash + index`), `INSERT OR IGNORE`. Persists in a **new** SQLite table `contract_events (id TEXT PRIMARY KEY, ledger INTEGER, ledger_closed_at TEXT, tx_hash TEXT, contract_id TEXT, topic TEXT, route_id TEXT, data TEXT /* JSON */, created_at INTEGER)` plus a cursor table/row. Additive only — do not alter existing tables. Decode ScVals with `scValToNative`; store amounts as **strings** (i128 → BigInt → string), never JS numbers.
   Resilience: RPC errors → log and retry next tick with backoff; cursor too old (`startLedger` out of range) → restart from the oldest retained ledger and log a warning that some events may be missing (they still exist on-chain).
2. Aggregations (pure functions, unit-tested): total contribution per `route_id` + beneficiary, total platform fee, count of redemptions, last N `redeem` events (visitor shortened, merchant name resolved from `content/merchants.json` when the pub matches, amounts, tx link to `config.explorerBase`), and the history of `beneficiary_set` / `successor_activated` events. All sums with BigInt.
3. Transparency endpoint (the existing one — extend, don't break): in contract mode add a `contract` block: `{ contractId, contractUrl, routes: [...], platformFeeUsdc, redemptions: [...], beneficiaryChanges: [...], source: 'contract-events' | 'db-fallback', lastIndexedLedger }`. If the RPC is unreachable the endpoint still answers from the indexed table with `source: 'db-fallback'`. Keep the HUELLA revocations from Horizon exactly as today, and keep the existing fields so classic mode and current UI keep working. Update `doc/API_CONTRACT.md` in the same commit.
   Note: USDC contributions through the contract are SAC transfers, which Horizon also reports as payments to CENTRO in most cases — make sure the existing `onChain` total does not double count with the new contract block (document what each number means in the API contract).

## Frontend (`web/src/pages/Transparency.jsx`, `api.js`, `mockApi.js`)
- When the `contract` block exists: show contribution per route, platform fee, redemption history from events, beneficiary changes, and the contract with a link "Ver el contrato en la cadena". Each redemption: date, comercio, aporte, comisión, "Ver en la cadena". Reuse existing components/styles/tokens; do not restyle the page. Rioplatense Spanish, no crypto jargon ("Ver en la cadena", never "tx hash"). Show the data source honestly as today ("datos guardados" when `db-fallback`).
- **Rule 6:** never say a veterans' center endorses the project; the beneficiary account is labelled "(cuenta de demostración)" exactly as today.
- Mock data for both shapes in `mockApi.js`.

## Tests
`node --test`: decoding of each event type from real ScVal fixtures built with the SDK (`redeem`, `beneficiary_set`, `successor_activated`, `merchant_added`), aggregation with BigInt (including the 3_214_285 / 1_285_714 example), idempotent insert (same event twice → one row; use an in-memory SQLite db), cursor-too-old recovery logic with a fake RPC. Add them to the root `npm test`.

## Verification (paste real outputs)
1. `npm test`, `npm --prefix web run lint`, `npm --prefix web run build` green.
2. Testnet: server in contract mode; do one redemption with the smoke driver; within ~1 min the indexer stores the `redeem` event; `GET` the transparency endpoint shows it with the right amounts and link. Restart the server → no duplicate rows (show `SELECT count(*)`). Stop network access to the RPC (e.g. point `SOROBAN_RPC_URL` to an unreachable host) → endpoint returns `source: 'db-fallback'` with the indexed data.
3. Classic mode: transparency endpoint unchanged (diff the JSON keys before/after with `REDEEM_MODE=classic`).

## Done when
Commits on `feat/soroban-transparency`. Final message: files, outputs, a sample of the endpoint JSON, deviations with reasons.
