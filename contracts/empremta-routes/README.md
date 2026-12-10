# empremta-routes

Soroban contract for the Empremta memory routes (PRD `PRD-SOROBAN-RUTAS.md` §3).
A `redeem` call burns the visitor's HUELLA through its Stellar Asset Contract
and splits the merchant's `paid` amount (USDC stroops, 7 decimals) between the
route `beneficiary` (route `contribution_bps`) and the `platform` account
(`platform_bps`). Everything is integer math, rounding down; no floats.

## Layout

- `src/lib.rs` — contract: `Route`/`DataKey`/`Config`/`Error` and all entry
  points.
- `src/events.rs` — `#[contractevent]` types; see "Events" below.
- `src/test.rs` — the §3.7 test suite (18 tests).

Route ids are `String` (not `Symbol`): Soroban `Symbol` only allows
`[a-zA-Z0-9_]` and the route ids (`malvinas-mza`, `ruta-2`) contain `-`.

## Build and test

```sh
cargo test                                   # all tests (host target)
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo build --target wasm32v1-none --release # produces target/wasm32v1-none/release/empremta_routes.wasm
```

The soroban-sdk build script requires `stellar-cli` ≥ v30 when the target is
wasm. If `stellar-cli` is installed, prefer `stellar contract build` (it also
runs the spec "shaking" step). To build with plain cargo instead, export the
CLI version so the check passes:

```sh
STELLAR_CLI_VERSION=30.0.1 cargo build --target wasm32v1-none --release
```

## Deploy outline (testnet)

Requires `stellar-cli` v30+ and a funded admin account. A human deploys;
nothing in this repo runs against mainnet.

```sh
# 1. Build
stellar contract build

# 2. Deploy HUELLA and USDC asset contracts if they do not exist yet
stellar contract asset deploy --asset HUELLA:<issuer> --source <admin> --network testnet
# For Circle USDC the SAC already exists; get its id with
# `stellar contract id asset --asset USDC:<circle-issuer> --network testnet`.

# 3. Deploy this contract with the constructor args (PRD §2 defaults)
stellar contract deploy \
  --wasm target/wasm32v1-none/release/empremta_routes.wasm \
  --source <admin> --network testnet -- \
  --admin <ISSUER> --usdc <USDC_SAC> --huella <HUELLA_SAC> \
  --platform <TREASURY> --platform_bps 200 --max_paid 400000000

# 4. Create the initial routes and enable merchants
stellar contract invoke --id <CONTRACT_ID> --source <admin> --network testnet -- \
  create_route --id malvinas-mza --beneficiary <CENTRO> \
  --successor null --contribution_bps 500 --huella_cost 300000000
stellar contract invoke --id <CONTRACT_ID> --source <admin> --network testnet -- \
  add_merchant --id malvinas-mza --merchant <MERCHANT_1>
```

The repo also ships a Node deploy/admin path that wraps all of this:
`scripts/soroban-deploy.js` (`npm run soroban:deploy`, idempotent — SACs, wasm
upload, deterministic deploy, initial routes, merchant enablement) and
`scripts/soroban-admin.js` (`npm run soroban:admin -- <cmd>`), documented in
[../../scripts/README.md](../../scripts/README.md).

## Admin operations

All functions listed below except `redeem` and the reads require the stored
`admin`'s authorization. Day-to-day operation goes through
[`../../scripts/soroban-admin.js`](../../scripts/soroban-admin.js):

```sh
npm run soroban:admin -- show malvinas-mza              # read-only: route + config
npm run soroban:admin -- set-beneficiary malvinas-mza <G...> [--successor <G...>|--no-successor]
npm run soroban:admin -- activate-successor malvinas-mza
npm run soroban:admin -- add-merchant malvinas-mza <G...>
npm run soroban:admin -- remove-merchant malvinas-mza <G...>
npm run soroban:admin -- update-route malvinas-mza --bps 500 --cost 30 --active true
npm run soroban:admin -- set-platform <G...> 200
npm run soroban:admin -- set-max-paid 40
npm run soroban:admin -- propose-admin <G...>      # step 1 (current admin signs)
npm run soroban:admin -- accept-admin --xdr-out    # step 2 (pending admin signs)
```

The CLI signs with `ISSUER_SECRET` (testnet admin) and resolves the network via
`server/network.js` — mainnet additionally requires `CONFIRM_MAINNET=yes-i-know`.
With `--xdr-out` it builds, simulates and assembles the transaction and prints
the XDR **unsigned**, for the partners' mainnet multisig to sign externally
(e.g. Stellar Laboratory). The full mainnet procedure — multisig handover,
trustlines, verification and rollback — is in
[../../doc/stellar/MAINNET-RUNBOOK.md](../../doc/stellar/MAINNET-RUNBOOK.md).

## Functions

Constructor: `__constructor(admin, usdc, huella, platform, platform_bps,
max_paid)` — validates `platform_bps <= 500` and `max_paid > 0`.

Admin (all call `admin.require_auth()`, except `accept_admin`, which requires
the pending admin's auth):

| Function | Notes |
|---|---|
| `create_route(id, beneficiary, successor, contribution_bps, huella_cost)` | `contribution_bps <= 2000`, `huella_cost > 0`; fails with `RouteExists` on a repeated id |
| `update_route(id, contribution_bps, huella_cost, active)` | same validation |
| `set_beneficiary(id, beneficiary, successor)` | |
| `activate_successor(id)` | `beneficiary := successor`, `successor := None`; `NoSuccessor` if unset |
| `add_merchant(id, merchant)` / `remove_merchant(id, merchant)` | requires the route to exist (`RouteNotFound`) |
| `set_platform(platform, platform_bps)` | `platform_bps <= 500` |
| `set_max_paid(max_paid)` | `max_paid > 0` |
| `propose_admin(new_admin)` | step 1 of the admin transfer (e.g. to the partners' multisig): stores `new_admin` as pending; proposing again overwrites it. The admin does not change yet |
| `accept_admin()` | step 2: requires the **pending** admin's auth; makes it the admin and clears the proposal. `NoPendingAdmin` if nothing was proposed |
| `upgrade(wasm_hash)` | replaces the contract code after a new wasm is uploaded |

`redeem(id, visitor, merchant, paid, reference)` — requires auth from **both**
`visitor` and `merchant`; returns `(contribution, fee)`; see PRD §3.4 for the
step order.

Reads: `get_route(id) -> Option<Route>`, `get_config() -> Config`,
`is_merchant(id, merchant) -> bool`, `get_pending_admin() -> Option<Address>`.

The admin transfer is two-step so that a typo or an address nobody can sign
for never locks the contract (including `upgrade`): until the proposed address
signs `accept_admin`, the current admin stays in charge and can re-propose.

### Errors (stable discriminants, mapped by the backend)

1 `AlreadyInitialized` · 2 `NotAuthorized` · 3 `RouteExists` ·
4 `RouteNotFound` · 5 `RouteInactive` · 6 `MerchantNotAllowed` ·
7 `InvalidAmount` · 8 `InvalidBps` · 9 `DuplicateRef` · 10 `NoSuccessor` ·
11 `NoPendingAdmin`

## Events

Every event is emitted with `contractevent`: the first topic is the event name
(symbol), followed by the fields marked `#[topic]`; the rest go into the data
**map** keyed by field name (symbol). `Option` fields whose value is `None`
are omitted from the map.

| Event | Topics | Data map |
|---|---|---|
| `route_created` | `("route_created", route_id: String)` | `{beneficiary: Address, successor: Option<Address>, contribution_bps: u32, huella_cost: i128}` |
| `route_updated` | `("route_updated", route_id)` | `{contribution_bps, huella_cost, active: bool}` |
| `beneficiary_set` | `("beneficiary_set", route_id)` | `{beneficiary, successor}` |
| `successor_activated` | `("successor_activated", route_id)` | `{beneficiary}` — the new beneficiary |
| `merchant_added` | `("merchant_added", route_id, merchant: Address)` | `{}` (empty map) |
| `merchant_removed` | `("merchant_removed", route_id, merchant)` | `{}` |
| `platform_set` | `("platform_set")` | `{platform: Address, platform_bps: u32}` |
| `max_paid_set` | `("max_paid_set")` | `{max_paid: i128}` |
| `admin_proposed` | `("admin_proposed")` | `{admin: Address}` — the proposed (pending) admin |
| `admin_set` | `("admin_set")` | `{admin: Address}` — the new admin, emitted by `accept_admin` |
| `redeem` | `("redeem", route_id)` | `{visitor, merchant, paid, contribution, fee, beneficiary, reference: BytesN<8>}` |

The transparency indexer only needs the `redeem` events for totals plus the
`beneficiary_set` / `successor_activated` events for beneficiary history.

## Storage and TTL

| Key | Storage | Contents |
|---|---|---|
| `Admin`, `Usdc`, `Huella`, `Platform`, `PlatformBps`, `MaxPaid` | instance | contract config |
| `PendingAdmin` | instance | address proposed by `propose_admin`, removed by `accept_admin` |
| `Route(String)` | persistent | `Route` struct |
| `Merchant(String, Address)` | persistent | `true` while the merchant is enabled |
| `Ref(Address, BytesN<8>)` | temporary | used (merchant, reference) pair |

`ENTRY_TTL_LEDGERS = 518_400` ≈ 30 days at ~5 s/ledger (30·24·60·60/5). Every
`redeem` extends the instance, the touched route and the touched merchant
entry to that TTL; every admin function extends the instance (and the route it
writes). Refs get `REF_TTL_LEDGERS = 518_400` when written — a reference can be
reused by the same merchant only after it expires (~30 days).

### Restoring an archived entry

If an entry is not touched for ~30 days it can be archived (persistent) or
evicted (temporary). To bring an archived route or merchant back:

```sh
# Inspect what the contract would read, then restore the archived entry:
stellar contract restore --id <CONTRACT_ID> \
  --key '{"vec":[{"symbol":"Route"},{"string":"malvinas-mza"}]}' \
  --source <admin> --network testnet
```

The instance (and its wasm) is restored with:

```sh
stellar contract restore --id <CONTRACT_ID> --source <admin> --network testnet
```

(Use `--durability persistent` for persistent entries; temporary entries
cannot be restored — a ref simply becomes usable again after eviction.)
