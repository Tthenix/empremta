# Devin — Soroban T3: backend multi-network config + `REDEEM_MODE=contract` (PRD-SOROBAN-RUTAS.md, PR 3)

Work unattended; decide, log non-obvious decisions in `doc/producto/DECISIONES.md`, keep going.

Branch: `feat/soroban-backend` (already created from `feat/soroban-scripts` and checked out). Conventional Commits, **no AI attribution / Co-Authored-By lines**. **NEVER push. NEVER touch `main`. NEVER run anything against mainnet. NEVER edit `.env`** (only `.env.example`).

## Read first
`PRD-SOROBAN-RUTAS.md` §1, §2, §5.1–§5.3, §10 · `odd/tasks/soroban-routes.md` (S4, S5, Log L4) · `doc/API_CONTRACT.md` · `server/config.js`, `server/stellar.js`, `server/redemptions.js`, `server/db.js`, `server/errors.js`, `server/app.js`, `server/horizon-utils.js`, `server/money.js` · from PR 2: `server/network.js`, `server/routesErrors.js` (or whatever the error-map module is called), `scripts/soroban-deploy.js` (how it builds ScVals, simulates and polls RPC — **reuse, don't re-implement**; if a helper you need lives only in the script, move it to `server/soroban.js` and make the script import it) · `contracts/empremta-routes/src/lib.rs` (args, error codes 1..10) and `README.md` (events).

Facts from PR 1/2: route ids are ScVal **string**; `reference` is `BytesN<8>`; amounts `i128`; error codes fixed 1..10. The testnet contract id is in `data/soroban-testnet.json` (written by the deploy script) — the server reads `ROUTES_CONTRACT_ID` from env and may fall back to that file.

## Review notes from PR 2 (apply them in this PR)
- `server/network.js` defaults the **mainnet** Soroban RPC to a third-party provider. Change it: in mainnet, `SOROBAN_RPC_URL` (and `HORIZON_URL`) must be set explicitly — throw a Spanish error if missing. The operator chooses the provider; we don't pick one silently. Update its tests.
- The submit/simulate/poll helpers are duplicated between `scripts/soroban-deploy.js` and `scripts/soroban-admin.js`. Move them to `server/soroban.js` (rpc server factory, `simulateRead` with a fresh account per call — keep that `tx_bad_seq` fix —, `sendAndPoll`, ScVal builders) and make both scripts and the backend import them. Re-run `node scripts/soroban-admin.js show malvinas-mza` afterwards to prove the scripts still work.
- `npm install` here: use `npm install --ignore-scripts` if needed. `better-sqlite3` 13 ships prebuilt `prebuilds/win32-x64.node` and loads fine without the native build, so the server runs.

## Part A — config multi-network (PRD §5.1)
- `server/config.js` uses `resolveNetwork(process.env)` from `server/network.js`. New fields: `network`, `networkPassphrase`, `rpcUrl`, `explorerBase`, `redeemMode` (`classic`|`contract`, default `classic`, anything else throws), `routesContractId`, `routeId` (default `malvinas-mza`).
- Default behavior unchanged: testnet, `HORIZON_URL` must contain `testnet`.
- Mainnet only with `STELLAR_NETWORK=mainnet` + `CONFIRM_MAINNET=yes-i-know`, and then **enforce** `USDC_MODE=circle`, `DEMO_MODE=false` (throw otherwise), the Circle **mainnet** USDC issuer (`GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`) as default of `USDC_CIRCLE_ISSUER` (testnet keeps `GBBD47IF…LFLA5`), and `/api/demo/fund` responds `403`/`404` with a Spanish message. `redeemMode=contract` requires `routesContractId` (throw at startup if missing).
- Replace **every** `Networks.TESTNET` in `server/` and `scripts/` with `config.networkPassphrase` (scripts: via `resolveNetwork`). `GET /api/config` `network` field must come from config, not the literal `'testnet'`. `server/stellarToml.js` must publish the right passphrase. grep must show zero `Networks.TESTNET` left in `server/` (tests excluded).
- `.env.example`: `REDEEM_MODE`, `ROUTE_ID` (others came in PR 2).

## Part B — redemption through the contract (PRD §5.2)
With `REDEEM_MODE=contract`, `/api/redeem/build` and `/api/redeem/submit` go through the contract; with `classic` the code path is **byte-for-byte today's behavior**.

Build (`buildContractRedemption` in `server/stellar.js` or a new `server/routesContract.js` — your call, keep `stellar.js` from growing a lot):
1. Same validations as today, in the same order and with the same `AppError` codes: onboarding, revocation, HUELLA ≥ route `huella_cost`, eligibility (`assertCanjeVisits`), ticket cap, duplicate `ref` (`ALREADY_PAID`).
2. Read the route (`get_route`) and config (`get_config`) by simulation (cache ~60 s). Fail with a clear error if the route is missing/inactive.
3. `paid` = what the visitor pays, in USDC stroops: `totalCents * 10^7 * 10^4 / (100 * rateScaled)` floored (reuse `splitRedemption`'s pieces; add a `paidStroops` field). Local `contribution = paid * contribution_bps / 10000`, `fee = paid * platform_bps / 10000` (BigInt). Merchant USDC balance must cover `contribution + fee` (`MERCHANT_NO_FUNDS`).
   Sanity: ticket ARS 10.000 → paid `64_285_714`, contribution `3_214_285` (same as the classic `aporteStroops`), fee `1_285_714`. Put this in a unit test.
4. `reference` = the 8 ASCII bytes of `ref`.
5. Build `invokeHostFunction` → `redeem(routeId, visitor, merchant, paid, reference)` with **source = ISSUER** (D6), simulate with `rpc.Server.simulateTransaction`. Map simulation errors with the contract error map → `AppError` in Spanish (`DuplicateRef`→`ALREADY_PAID` 409, `MerchantNotAllowed`→`INVALID_INPUT`, `RouteInactive`/`RouteNotFound`→ a clear code, `InvalidAmount`→`INVALID_INPUT`; SAC failures for revoked trustline → `ACCOUNT_REVOKED`, insufficient balance → `INSUFFICIENT_BALANCE` / `MERCHANT_NO_FUNDS`).
6. Verify the simulated return value `(contribution, fee)` equals the local numbers; mismatch → `500` with a clear internal error (never send).
7. From the simulation auth entries: sign the **merchant** entry server-side with `authorizeEntry(entry, merchantKeypair, validUntilLedger, passphrase)`; `validUntilLedger = latestLedger + 60` (~5 min). Return the **visitor** entry (unsigned, base64 XDR) to the browser.
8. Remember the pending build (same idea as `rememberTx`/`verifyBuiltTx`, `kind: 'redeem-contract'`, TTL 5 min), keyed by a hash of the visitor entry's nonce + root invocation, storing everything needed to rebuild: args, merchant-signed entry, desglose, meta.
9. Response: `{ mode: "contract", authEntry, validUntilLedger, desglose }`, `desglose` adds `feeUsdc`, `routeId` (and `paidUsdc`). Classic response unchanged (`{ xdr, desglose }`; in classic mode also add `routeId`/`feeUsdc` only if trivial — not required).

Submit (`{ signedAuthEntry }`):
1. Parse it; find the pending build; reject (`HASH_MISMATCH`) if nonce/root invocation/address differ from what was built, or if it's expired. Verify the ed25519 signature locally against the visitor public key before going to the network.
2. Same ref lock + revocation re-check as today (`submitMerchantRedemption`).
3. Rebuild the tx with both signed entries, **re-simulate** (signature verification changes resources), `rpc.assembleTransaction`, sign with ISSUER, `sendTransaction`, poll `getTransaction` until SUCCESS/FAILED (timeout ~30 s). Ambiguous errors (timeout, 5xx, network) → look up the hash with `getTransaction` before failing, same spirit as `submitTransactionWithRecovery`.
4. Persist with `recordRedemption`, adding `contribution`, `fee`, `routeId`: **additive** nullable columns on `redemptions` added with a guarded `ALTER TABLE ... ADD COLUMN` (check `PRAGMA table_info` first). Do not alter or delete existing columns/rows. Classic rows keep working.
5. Response like classic: `{ txHash, desglose }`.

## Part C — API (PRD §5.3)
Update `doc/API_CONTRACT.md` **in the same commit** as the code: build/submit shapes per mode, new `desglose` fields, `GET /api/config` adds `redeemMode`, `routesContractId`, `routeId`, `platformBps` (read from the contract, cached), and `networkPassphrase` (the frontend needs it in PR 4). All additive. Update `web/src/lib/mockApi.js` only for `/api/config` new fields if the frontend build depends on it (otherwise leave web for PR 4).

## Tests (node --test, no network) — add `npm test` covering all `*.test.js`
- `paidStroops` / split for the 10.000 ARS example and a ticket at `MAX_TICKET_ARS`.
- Config: classic default; `REDEEM_MODE=contract` without contract id throws; mainnet without confirm throws; mainnet with confirm but `DEMO_MODE=true` or `USDC_MODE=mock` throws; mainnet default USDC issuer is the Circle mainnet one. (Write config so it can be tested — e.g. export a `buildConfig(env)` and keep `config = buildConfig(process.env)`.)
- Contract error mapping (every code 1..10 and the SAC cases).
- Signed auth entry verification: build a real `SorobanAuthorizationEntry` offline with the SDK, sign it with `authorizeEntry` and a random keypair → accepted; tampered args / other key / other nonce / expired → rejected.

## Verification on testnet (must run; paste real outputs)
1. `npm test` green; `npm run contract:test` still green.
2. Classic mode intact: start the server with the default env and run the existing `npm run e2e` (it creates throwaway wallets on testnet) — must pass as before. If it was already failing on `main` for an environmental reason, prove it by running it on `main` too and report.
3. Contract mode by HTTP: start the server with `REDEEM_MODE=contract` and `ROUTES_CONTRACT_ID` from `data/soroban-testnet.json`; write a small throwaway driver in `$TEMP` (not committed, or commit it as `scripts/redeem-contract-smoke.js` if you think it's reusable for PR 6) that: onboards a fresh wallet, does 3 visits, calls `/api/redeem/build`, signs `authEntry` with `authorizeEntry` + the wallet keypair (exactly what the browser will do), calls `/api/redeem/submit`. Show the tx hash + stellar.expert link and the balance deltas (visitor −30 HUELLA, CENTRO +contribution, TREASURY +fee, merchant −(contribution+fee)). Then call submit again with the same entry → rejected; build again with the same `ref` → `ALREADY_PAID`.
4. `grep -rn "Networks.TESTNET" server scripts` → nothing outside tests.

## Done when
Commits on `feat/soroban-backend` (API_CONTRACT in the same commit as the API change). Final message: files, outputs of every check, testnet links, deviations with reasons.
