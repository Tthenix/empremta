# Cursor (Grok 4.7) — Soroban T6-e2e: `e2e --contract` + error-mapping fix (PRD-SOROBAN-RUTAS.md, PR 6, e2e half)

You run **in parallel** with other agents, each in its own git worktree. Work autonomously until done; decide sensibly and keep going.

## Where you work
- Open this folder in Cursor: **`C:\Users\Rufda\orca\empremta-wt-e2e`** (a git worktree).
- Branch: **`feat/soroban-e2e`** (already checked out). Stay on it.
- Do **not** touch `C:\Users\Rufda\orca\empremta` or `C:\Users\Rufda\orca\empremta-wt-docs` (other agents are working there).
- Dependencies are installed (`npm ci --ignore-scripts`; `better-sqlite3` loads from its bundled prebuild — that is fine). `.env` (testnet keys) and `data/soroban-testnet.json` (deployed contract id) are already in place.
- Shell is Windows; Git Bash is available. Rust is at `%USERPROFILE%\.cargo\bin`, stellar-cli at `%USERPROFILE%\.local\bin` (only if you need them).

## Hard rules
- Conventional Commits, **no AI attribution / no Co-Authored-By lines**. **Never push.** Never touch `main` or other branches.
- **Testnet only.** Never run anything against mainnet or production (`empremta-production.up.railway.app`). Never edit `.env`.
- Amounts with `BigInt` only, never floats (PRD §10.7).
- Other agents also submit transactions from the same testnet `ISSUER` account right now. If you get `tx_bad_seq` / sequence errors, it is them: wait ~30 s and re-run; do not "fix" it in code.

## Allowed edit surfaces (only these)
- `scripts/e2e-testnet.js`
- `server/routesContract.js` (only the error-mapping function `simulationErrorToAppError`, if step 4 below shows it is wrong)
- `server/contract-redeem.test.js` (tests for that mapping)
- `scripts/redeem-contract-smoke.js` (only if you extract shared helpers from it into the e2e — prefer importing)

Do **not** edit `package.json`, docs, `odd/`, `web/`, or other server files — other agents own them. In your final message, give the exact `package.json` script line to add (`"e2e:contract": "..."`) and the integrator will add it.

## Read first
`PRD-SOROBAN-RUTAS.md` §7 and §10 · `odd/tasks/soroban-routes.md` (Log: review findings A1–A4 and testnet evidence) · `scripts/e2e-testnet.js` (existing classic e2e: helpers `onboardVisitor`, `registerThreeVisits`, `verifyRevocationFlow`, `--http` mode) · `scripts/redeem-contract-smoke.js` (working contract-mode driver; it signs with `web/src/lib/authEntry.js`) · `server/routesContract.js`, `server/soroban.js`, `server/routesErrors.js` · `contracts/empremta-routes/src/lib.rs` (functions, errors 1..10).

## Task
Add a `--contract` mode to `scripts/e2e-testnet.js` (combinable with `--http`). Reuse the existing helpers and the smoke driver's code — **one** e2e script, no copy-paste of a second one. Refuse to run if `config.network !== 'testnet'`. In `--contract` mode the e2e starts/uses the server with `REDEEM_MODE=contract` and `ROUTES_CONTRACT_ID` from `data/soroban-testnet.json`.

1. Onboarding → 3 visits → redemption through the contract. The visitor signs with `web/src/lib/authEntry.js` (`inspectRedeemAuthEntry` + `signRedeemAuthEntry`) passing the same expected values the browser passes (see `confirmRedeem` in `web/src/lib/api.js`: contract id, route id, merchant pub, paid stroops, HUELLA SAC id derived from `/api/config` `huellaAsset`, huella cost).
2. Balance checks with BigInt: visitor HUELLA −`huella_cost`; beneficiary (CENTRO) +contribution; platform (TREASURY) +fee; merchant −(contribution + fee). Read `contribution_bps`, `platform_bps`, `huella_cost` from the contract (`get_route`, `get_config` via `server/soroban.js` `simulateRead`) — do not hardcode 500/200.
3. Duplicate `ref` → `ALREADY_PAID`; re-submitting the same signed entry → `HASH_MISMATCH`.
4. Revocation:
   a. Second visitor with 30 HUELLA (reuse the revocation machinery), revoke → contract-mode redemption is rejected with `ACCOUNT_REVOKED`, balances unchanged; restore afterwards.
   b. **Contract-level mapping (review advisory A2):** while that visitor is revoked, simulate the contract `redeem` directly (build the invokeHostFunction tx like `buildContractRedemption` does, bypassing the backend Horizon pre-check) and pass the simulation error text to `simulationErrorToAppError`. Assert it maps to `ACCOUNT_REVOKED`. If it maps to anything else (e.g. a generic `CONTRACT_ERROR` because the SAC error escalates through our contract), fix the mapping in `server/routesContract.js` and add a unit test in `server/contract-redeem.test.js` using the **real error text you observed** as fixture. Same exercise for a merchant without enough USDC if you can set it up cheaply (otherwise skip and say so).
5. Leave a clearly marked hook for the event-indexer check: a function `verifyContractEventIndexed(txHash)` that polls the transparency endpoint (≤ 90 s) for the `contract.redemptions` entry with that tx hash, **called only if** the server exposes `GET /api/transparency` with a `contract` block (feature-detect; the indexer is being built in parallel and is not on your branch). On your branch it should log "indexador no disponible en esta rama — se omite" and continue.

`npm run e2e` (classic, no flags) must keep passing **unchanged**.

## Verification (run them; paste real output lines in your final message)
1. `npm test` green (all `*.test.js`).
2. `node scripts/e2e-testnet.js` (classic) passes.
3. `node scripts/e2e-testnet.js --contract` passes on testnet — paste the stellar.expert tx links (redemption, revocation, restore).
4. `node scripts/e2e-testnet.js --contract --http` passes.

## Done when
Commit(s) on `feat/soroban-e2e` (e.g. `test(scripts): add --contract mode to the testnet e2e`, `fix(server): map revoked-trustline SAC errors from the contract`). Final message (paste it back to the human): files changed, check outputs, testnet links, the `package.json` line to add, the observed A2 error text and whether the mapping needed a fix.
