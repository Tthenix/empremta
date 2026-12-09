# Devin — Soroban T4 correction: validate the whole authorization tree before signing

Branch: `feat/soroban-frontend` (checked out). Conventional Commits, **no AI attribution**. **NEVER push. NEVER touch `main`. Never mainnet. Never edit `.env`.**

## Problem found in review
`web/src/lib/authEntry.js` `inspectRedeemAuthEntry` validates only the **root** invocation. The visitor's signature also authorizes every entry in `rootInvocation.subInvocations`. The routes contract is upgradeable by its admin, so a malicious or compromised backend/contract could add e.g. `usdc.transfer(visitor, attacker, X)` as a sub-invocation and the browser would sign it. The rule is: the visitor never signs something different from what the screen shows.

## Fix (only `web/src/lib/authEntry.js`, `web/src/lib/authEntry.test.js`, `web/src/lib/wallet.js`/`api.js` only if you need to pass new expected values, `doc/producto/DECISIONES.md` one line)
- Require the visitor entry's tree to be **exactly**: root `redeem` (as today) with **exactly one** sub-invocation, which is a contract call to the **HUELLA SAC** (`huellaContractId`), function `burn`, args `(visitor == publicKey, amount i128)`, with **no** nested sub-invocations. When an expected `huellaCost` (stroops) is provided, amount must equal it; otherwise amount must be `> 0` and ≤ `100 HUELLA` (1_000_000_000 stroops) as a sanity cap. Any other shape → refuse with the existing `ERR_DISTINTA`.
- Compute `huellaContractId` in the browser from `/api/config` `huellaAsset` (`new Asset(code, issuer).contractId(networkPassphrase)`), never from the build response. Pass `huellaCost` from `desglose.huellasBurned` (HUELLA units → stroops with BigInt; no floats).
- Also fix the merchant check: if the merchant can't be resolved from `/api/merchants`, **refuse** (fail closed) instead of skipping the merchant comparison.
- Tests: valid tree → ok; extra sub-invocation (USDC transfer) → throws; burn on another contract → throws; burn for another address → throws; burn amount ≠ expected → throws; nested sub-invocation under burn → throws; missing burn → throws; unknown merchant → throws. Build the entries with the SDK, offline.

## Verification (paste real outputs)
1. `npm test` green; `npm --prefix web run lint` no new warnings; `npm --prefix web run build` OK.
2. Testnet: `node scripts/redeem-contract-smoke.js` (signs through `authEntry.js`) still succeeds — paste tx link. This proves the real simulation tree matches the strict check.
3. One commit: `fix(web): validate the full auth tree before signing a redemption`.
