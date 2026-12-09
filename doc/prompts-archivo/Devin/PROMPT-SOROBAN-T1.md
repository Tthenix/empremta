# Devin — Soroban T1: `empremta-routes` contract + tests (PRD-SOROBAN-RUTAS.md, PR 1)

Work unattended; decide, log non-obvious decisions in `doc/producto/DECISIONES.md`, keep going.

Branch: `feat/soroban-contract` (already checked out, based on `main`). Conventional Commits, **no AI attribution / Co-Authored-By lines**. **NEVER push. NEVER touch, merge into or reset `main`.** A reviewer checks this branch before anything moves on.

## Scope of THIS task (only PR 1 of the PRD)
Read `PRD-SOROBAN-RUTAS.md` §0–§3 and §10 completely. Implement **only §3**: the Soroban contract and its tests, plus `contracts/empremta-routes/README.md` (build, test, deploy outline, admin, TTL/restoration — PRD §3.6 and §9). Do **not** touch `server/`, `web/`, `scripts/` or other docs in this task.

Deliverables (only these paths):
- `contracts/empremta-routes/Cargo.toml` (already exists: own `[workspace]`, `soroban-sdk = "30.0.0"`, release profile. Keep it; adjust only if the build needs it.)
- `contracts/empremta-routes/src/lib.rs` (currently a placeholder `#![no_std]` — replace it) and any extra modules under `src/` (e.g. `events.rs`, `storage.rs`, `test.rs`).
- `contracts/empremta-routes/README.md`
- `contracts/empremta-routes/.gitignore` (`target/`) — `Cargo.lock` **is** committed.
- One entry in `doc/producto/DECISIONES.md` only if you take a non-obvious decision.

## Environment (Windows, already set up — do not reinstall)
- Rust is at `~/.cargo/bin` (prepend to `PATH` in every shell: `export PATH="$HOME/.cargo/bin:$PATH"`). Host toolchain `x86_64-pc-windows-gnu` (there is NO MSVC on this machine), target `wasm32v1-none` installed.
- `soroban-sdk` 30.0.0 sources are already in `~/.cargo/registry/src/*/soroban-sdk-30.0.0/` and `soroban-sdk-macros-30.0.0/`. **Your memory of the SDK is probably older than v30. Before writing code, grep those sources** for: `contractevent` (events — `env.events().publish` may be deprecated), `register` / constructor args, `register_stellar_asset_contract_v2`, `StellarAssetClient`, `token::TokenClient` (`burn`, `transfer`), `extend_ttl`, `update_current_contract_wasm`, `mock_auths` / `MockAuth` / `MockAuthInvoke`, and testutils for events (`env.events().all()`). Use what v30 actually exposes, without deprecation warnings.
- Commands that must pass, from `contracts/empremta-routes/`:
  - `cargo test` (all green, no warnings)
  - `cargo build --target wasm32v1-none --release` (produces `target/wasm32v1-none/release/empremta_routes.wasm`)
  - `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` (install components with `rustup component add rustfmt clippy` if missing).
- `stellar-cli` is NOT installed and is not needed for this task.

## Contract requirements (PRD §3 is the source of truth — follow it literally)
- Types `Route`, `DataKey` exactly as §3.2 (field names, storage class per key). Add a `Config` struct only as the return type of `get_config` (the instance storage keeps the separate keys of §3.2).
- All functions of §3.3 with those exact names and arguments; admin functions call `admin.require_auth()`. `redeem` follows §3.4 **step by step in that order**, returns `(contribution, fee)`.
- Errors §3.5 as a `#[contracterror]` enum with stable explicit discriminants in the listed order starting at 1 (`AlreadyInitialized = 1`, `NotAuthorized = 2`, `RouteExists = 3`, `RouteNotFound = 4`, `RouteInactive = 5`, `MerchantNotAllowed = 6`, `InvalidAmount = 7`, `InvalidBps = 8`, `DuplicateRef = 9`, `NoSuccessor = 10`). The backend will map these numbers, so they must not change.
- Validation: `platform_bps <= 500`, `contribution_bps <= 2000` (else `InvalidBps`); `huella_cost > 0`, `max_paid > 0` (else `InvalidAmount`). Constructor validates too.
- Amounts `i128`, 7 decimals, all rounding down (integer division of non-negative values). No floats anywhere.
- Events (§3.3/§3.4): one event per admin mutation (`route_created`, `route_updated`, `beneficiary_set`, `successor_activated`, `merchant_added`, `merchant_removed`, `platform_set`, `admin_set`; `set_max_paid` may emit `max_paid_set`). `redeem` event: topics `("redeem", route_id)` and data `{visitor, merchant, paid, contribution, fee, beneficiary, reference}` as a map. Document every event's topics and data layout in the README — the backend indexer (later PR) will decode them.
- Storage/TTL §3.6: config in instance, routes/merchants persistent, refs temporary with TTL ≈ 30 days (`518_400` ledgers at 5 s). Extend instance TTL and the touched route (and merchant entry in `redeem`) on every `redeem` and every admin function. Put the TTL numbers as named constants with a comment on the ledger math. README explains how to restore an archived entry (`stellar contract restore ...`).
- `upgrade(wasm_hash: BytesN<32>)` admin-only.
- Code comments and identifiers in English.

## Tests (PRD §3.7 — every checkbox is mandatory, one or more tests each)
Use `Env::default()`, `env.register(...)` with constructor args, SACs via `register_stellar_asset_contract_v2`. Use `mock_all_auths()` where fine, **but** the two signature tests ("without visitor signature fails", "without merchant signature fails") must use explicit `mock_auths` with correct sub-invocations for the party that does sign, so the failure is caused only by the missing party. Also assert `env.auths()` after a happy `redeem` shows visitor and merchant authorizing `redeem` (with `burn` / `transfer` as sub-invocations).
Rejection tests must assert the exact error (`try_redeem` → `Err(Ok(Error::X))`) where it is a contract error, and **assert balances unchanged** (HUELLA of visitor, USDC of merchant/beneficiary/platform) after every rejected call. Insufficient HUELLA / insufficient USDC come from the SAC, so just assert failure + balances.
The example case is literal: `paid = 64_285_714` → `contribution = 3_214_285`, `fee = 1_285_714`.
Revoked trustline: also add a test where the visitor's HUELLA is deauthorized via `StellarAssetClient::set_authorized(&visitor, &false)` and `redeem` fails with balances intact (PRD §1 "un visitante revocado no puede quemar").

## Done when
- The four commands above pass; paste their real final output lines in your final message.
- Commit(s) on `feat/soroban-contract`, e.g. `feat(contracts): add empremta-routes soroban contract` and `test(contracts): ...` — or one commit if simpler. Also commit `PRD-SOROBAN-RUTAS.md`, `odd/tasks/soroban-routes.md` and this brief (`doc/prompts-archivo/Devin/PROMPT-SOROBAN-T1.md`) unchanged, in a separate `docs:` commit.
- Final message: list of files, list of tests mapped to each §3.7 checkbox, and any deviation from the PRD with its reason.
