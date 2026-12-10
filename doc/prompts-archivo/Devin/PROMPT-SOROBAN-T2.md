# Devin — Soroban T2: deploy + admin scripts, deployed on testnet (PRD-SOROBAN-RUTAS.md, PR 2)

Work unattended; decide, log non-obvious decisions in `doc/producto/DECISIONES.md`, keep going.

Branch: create `feat/soroban-scripts` from the current `feat/soroban-contract` (PR 1, contract already committed there). Conventional Commits, **no AI attribution / Co-Authored-By lines**. **NEVER push. NEVER touch, merge into or reset `main`.** **NEVER run anything against mainnet.**

## Read first
`PRD-SOROBAN-RUTAS.md` §2 (defaults D1–D8), §4, §10 · `contracts/empremta-routes/README.md` and `src/` (function names, args, errors, events) · `server/config.js` · `server/stellar.js` (how HUELLA/USDC assets and keypairs are defined) · `scripts/setup-testnet.js` and `scripts/revocar-huellas.js` (existing script style: `.env` via dotenv, testnet guard, Spanish console output) · `odd/tasks/soroban-routes.md` (S3).

## Facts from PR 1 you must respect
- Route ids are Soroban **`String`** (not `Symbol`): build args with `nativeToScVal('malvinas-mza', { type: 'string' })`. `reference` is `BytesN<8>`, amounts are `i128` (`nativeToScVal(BigInt, { type: 'i128' })`), bps `u32`, `successor` is `Option<Address>` (ScVal void for None).
- Contract errors are fixed codes 1..10 (see `src/lib.rs` `Error`).
- The wasm build may need `STELLAR_CLI_VERSION=30.0.1` in the environment (SDK v30 build-script check); `stellar` is at `~/.local/bin` — put it on `PATH` too.

## Scope (only these paths)
- `server/network.js` (new) — pure, dependency-light module, reused later by `server/config.js` (PR 3) and by both scripts now:
  - `resolveNetwork(env)` → `{ network: 'testnet'|'mainnet', passphrase, horizonUrl, rpcUrl, explorerBase }`. Defaults testnet (`https://horizon-testnet.stellar.org`, `https://soroban-testnet.stellar.org`, `Networks.TESTNET`). Env: `STELLAR_NETWORK`, `HORIZON_URL`, `SOROBAN_RPC_URL`, `CONFIRM_MAINNET`.
  - Guard: `network === 'mainnet'` is allowed **only** when `CONFIRM_MAINNET === 'yes-i-know'`; otherwise throw a Spanish error. In testnet mode keep today's rule: `HORIZON_URL` must contain `testnet` (and `SOROBAN_RPC_URL` too). In mainnet mode reject URLs containing `testnet`/`futurenet`. Unknown `STELLAR_NETWORK` → throw.
  - `server/network.test.js` with `node --test` covering every branch above (no network access).
- `scripts/soroban-deploy.js` (new) — `@stellar/stellar-sdk` 17.4 (`rpc.Server`, `Operation.createStellarAssetContract`, `Operation.uploadContractWasm`, `Operation.createCustomContract` with `constructorArgs`, `rpc.assembleTransaction` / `server.prepareTransaction`, polling `getTransaction`). No dependency on `stellar` CLI at runtime. Steps exactly as PRD §4:
  1. HUELLA SAC and USDC SAC: compute id with `asset.contractId(passphrase)`; deploy only if the instance does not exist (check with `getContractData`/`getLedgerEntries`). USDC = Circle issuer in `USDC_MODE=circle`, mock issuer in `mock` (same rule as `server/stellar.js`).
  2. Upload `contracts/empremta-routes/target/wasm32v1-none/release/empremta_routes.wasm` (fail with a clear message telling how to build it if missing) and deploy with a **deterministic salt** (e.g. sha256 of `empremta-routes:<ROUTES_DEPLOY_TAG|v1>`) so a re-run finds the same contract id and skips. Constructor args from env with PRD §2 defaults: `admin = ROUTES_ADMIN_PUB || ISSUER_PUB`, `platform = ROUTES_PLATFORM_PUB || TREASURY_PUB`, `platform_bps = 200`, `max_paid = 40 USDC` (`400_000_000` stroops). Amounts as BigInt/i128 — never floats.
  3. Routes (D7): `malvinas-mza` (beneficiary `CENTRO_PUB`, successor `None`, `500` bps, `30` HUELLA = `300_000_000`) and `ruta-2` (beneficiary `TREASURY_PUB`, `0` bps, `30` HUELLA). Skip a route if `get_route` already returns it. Enable `MERCHANT_1_PUB` (and `MERCHANT_2_PUB` if set) on `malvinas-mza`, skipping when `is_merchant` is already true.
  4. Print `ROUTES_CONTRACT_ID=<C...>` plus the SAC ids and explorer links. Also write them to `data/soroban-<network>.json` (`data/` is gitignored). Never write to `.env` or anything tracked.
  - The source/fee account and signer is `ISSUER_SECRET` (D6). In mainnet, if the admin is a different account (multisig), the deploy script must stop after step 2 and tell the operator to run the admin steps with `soroban-admin.js --xdr-out` (below).
- `scripts/soroban-admin.js` (new) — CLI: `set-beneficiary <route> <G...> [--successor <G...>|--no-successor]`, `activate-successor <route>`, `add-merchant <route> <G...>`, `remove-merchant <route> <G...>`, `update-route <route> --bps <n> --cost <huella> --active <true|false>`, `set-platform <G...> <bps>`, `set-max-paid <usdc>`, `set-admin <G...>`, `show <route>` (read-only: prints `get_route`, `get_config`). Contract id from `ROUTES_CONTRACT_ID` or `data/soroban-<network>.json`. Default: sign with `ISSUER_SECRET` and submit. `--xdr-out`: build + simulate + assemble and print the unsigned XDR for an external multisig signer (Stellar Lab) without submitting — needed because the mainnet admin is a 2-of-3 multisig (D3). Map contract error codes to readable Spanish messages (reuse one map, export it from a small module so PR 3 can reuse it, e.g. `server/routesErrors.js`).
- `package.json`: scripts `contract:test` (`cargo test --manifest-path contracts/empremta-routes/Cargo.toml`), `contract:build` (`cargo build --manifest-path ... --target wasm32v1-none --release`), `soroban:deploy`, `soroban:admin`, `test:network` (or a generic `test` running `node --test` on the new test file and existing `web/src/lib/*.test.js` if trivial).
- `.env.example`: add the new variables (`STELLAR_NETWORK`, `CONFIRM_MAINNET`, `SOROBAN_RPC_URL`, `ROUTES_CONTRACT_ID`, `ROUTES_ADMIN_PUB`, `ROUTES_PLATFORM_PUB`, `ROUTES_DEPLOY_TAG`) with comments. If `.env.example` does not exist, create it from the variable names in `scripts/setup-testnet.js` with empty secrets. **Never edit `.env`.**
- `scripts/README.md`: document both scripts, the guard and `--xdr-out`.

## Environment
- Rust: prepend `export PATH="$HOME/.cargo/bin:$PATH"`. Build the wasm with `npm run contract:build`.
- `stellar` CLI v30.0.1 is installed at `~/.local/bin/stellar.exe` — you may use it **only** for inspection/debugging (e.g. `stellar contract info`), not inside the scripts.
- `.env` contains funded **testnet** keys (`ISSUER`, `CENTRO`, `TREASURY`, `MERCHANT_1/2`, `USDC_MODE`). Don't print secrets.

## Verification (must run, paste real output lines in the final message)
1. `node --test server/network.test.js` green.
2. `npm run contract:build` then `node scripts/soroban-deploy.js` on **testnet** → contract deployed, routes created, MERCHANT_1 enabled. Then run it a **second time** and show it skips everything (idempotency).
3. `node scripts/soroban-admin.js show malvinas-mza` prints the route; `add-merchant`/`remove-merchant` round trip on `ruta-2` with MERCHANT_2 (or MERCHANT_1) works; `--xdr-out` prints a XDR and does not submit.
4. Guard: `STELLAR_NETWORK=mainnet node scripts/soroban-deploy.js` refuses (no confirm); with `CONFIRM_MAINNET=yes-i-know` but `HORIZON_URL` pointing to testnet it refuses too. **Do not go further than that against mainnet.**
5. Existing checks still pass: `node --test web/src/lib/qr.test.js web/src/lib/route.test.js`.

## Done when
Commits on `feat/soroban-scripts`. Final message: files changed, the `ROUTES_CONTRACT_ID` and stellar.expert links of the deploy/route-creation transactions (testnet evidence for the PR description), outputs of the checks, deviations from the PRD with reasons.
