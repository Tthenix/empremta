# Devin — Soroban hardening: SAC #10 collision + CI

Working directory `C:\Users\Rufda\orca\empremta`, branch `feat/soroban-integration` (checked out). Conventional Commits, **no AI attribution**. **NEVER push, never `main`, never mainnet, never edit `.env`, never touch testnet in this task (no network calls needed).**

Read `odd/tasks/soroban-routes.md` (Specs S1–S10 and Log L6/L13) before editing.

## Unit 1 — unattributed `Error(Contract, #10)` (one commit)

Problem: `server/routesContract.js` `simulationErrorToAppError` treats any error **without** a contract id and code 1..10 as ours. But our code 10 (`NoSuccessor`) is only returned by the admin function `activate_successor` (`contracts/empremta-routes/src/lib.rs:219`), never by `redeem`. Code 10 from the SAC is `BalanceError` ("balance is not sufficient"); when it escalates without an id it currently becomes a generic `CONTRACT_ERROR` 502.

Fix (only `server/routesContract.js`, `server/contract-redeem.test.js`, and the error table in `doc/API_CONTRACT.md` if it lists the mapping):
- An unattributed `#10` is NOT ours (same treatment as the existing `#11` exclusion). Map it to `AppError('INSUFFICIENT_BALANCE', 'No hay saldo suficiente para completar el canje', 400)` — neutral wording, because without the id we cannot tell whether it was the visitor's HUELLA or the merchant's USDC.
- Attributed `#10` from our routes contract id keeps mapping through `contractCodeToAppError` (generic `CONTRACT_ERROR`), attributed SAC `#10` keeps today's behavior.
- Tests (RED first, then GREEN): unattributed `'HostError: Error(Contract, #10)'` → `INSUFFICIENT_BALANCE` 400 with that message; `contract:<ROUTES id> … Error(Contract, #10)` → `CONTRACT_ERROR`; existing tests still pass. The current loop at `contract-redeem.test.js:64` asserts unattributed `#10` → `CONTRACT_ERROR`; change that loop to attribute those codes to `CONTRACT_ID` (format `contract:${CONTRACT_ID}, topics:[error, Error(Contract, #N)]`) so it still proves admin codes 1,2,3,8,10 from our contract are generic.
- Commit: `fix(server): map unattributed SAC balance error #10 in contract redemptions`

## Unit 2 — CI workflow (one commit)

Add `.github/workflows/ci.yml` (no secrets, no network calls to Stellar, no e2e):
- Trigger: `push` and `pull_request`.
- Job `node` (ubuntu-latest): `actions/checkout@v4`, `actions/setup-node@v4` with `node-version: 22` and npm cache for both lockfiles (`package-lock.json`, `web/package-lock.json`), then `npm ci`, `npm --prefix web ci`, `npm test`, `npm --prefix web run lint`, `npm --prefix web run build`.
- Job `contract` (ubuntu-latest): checkout, `dtolnay/rust-toolchain@stable` with `targets: wasm32v1-none`, cache `~/.cargo` and `contracts/empremta-routes/target` keyed on `contracts/empremta-routes/Cargo.lock` (use `Swatinem/rust-cache@v2` with `workspaces: contracts/empremta-routes`), then `npm run contract:test` and `npm run contract:build` with env `STELLAR_CLI_VERSION: 30.0.1` (the SDK v30 build check needs it when stellar-cli is not installed — see L4).
- Verify `npm test` does not need `.env` or network (if any test file does, report it instead of hiding it).
- Add one line to `README.md` near the testing/dev commands section stating CI runs unit tests, web lint/build and contract tests on every push/PR (e2e stays manual against testnet).
- Commit: `ci: run unit, web and contract checks on push and pull requests`

## Verification (paste real outputs, tail only)
1. `npm test` → all green (count).
2. `npm run contract:test` → 18 passed.
3. `npm --prefix web run lint` and `npm --prefix web run build` → OK.
4. YAML parses: `node -e "require('fs').readFileSync('.github/workflows/ci.yml','utf8')"` plus a visual check that indentation is valid (no tabs).
5. `git log --oneline -3` and `git status --short` (only `.atl/` may remain untracked).

Report which files changed per commit and any deviation.
