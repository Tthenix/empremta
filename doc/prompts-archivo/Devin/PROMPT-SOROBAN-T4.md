# Devin — Soroban T4: frontend signs the Soroban auth entry (PRD-SOROBAN-RUTAS.md, PR 4)

Work unattended; decide, log non-obvious decisions in `doc/producto/DECISIONES.md`, keep going.

Branch: `feat/soroban-frontend` (already created from `feat/soroban-backend` and checked out). Conventional Commits, **no AI attribution / Co-Authored-By lines**. **NEVER push. NEVER touch `main`. NEVER run anything against mainnet. NEVER edit `.env`.**

## Read first
`PRD-SOROBAN-RUTAS.md` §6, §10 · `odd/tasks/soroban-routes.md` (S6 + Log) · `doc/API_CONTRACT.md` (updated in PR 3: `mode: "contract"`, `authEntry`, `validUntilLedger`, `signedAuthEntry`, `/api/config` new fields incl. `networkPassphrase`) · `web/src/lib/wallet.js`, `web/src/lib/api.js` (sole backend boundary, SDK is loaded dynamically there — keep it that way), `web/src/lib/mockApi.js`, `web/src/pages/Redeem.jsx` · the PR 3 smoke driver (`scripts/redeem-contract-smoke.js` or similar) to see exactly how the entry is signed server-side-compatible.

## Scope (only these paths)
- `web/src/lib/authEntry.js` (new, pure, no `localStorage`): 
  - `inspectRedeemAuthEntry(entryXdr, { publicKey, contractId, routeId, merchantPub?, paidStroops? })` → decodes the `SorobanAuthorizationEntry` and **refuses to sign** (throws a Spanish error) unless: credentials are address credentials for `publicKey`; root invocation is a contract call to `contractId`, function `redeem`; args are `(routeId string, visitor == publicKey, merchant, paid i128, reference bytes8)`; and when provided, `merchant`/`paid` match what the screen shows. The visitor must never sign something different from what the screen displays. Returns the decoded summary.
  - `signRedeemAuthEntry(entryXdr, keypair, validUntilLedger, networkPassphrase)` → `authorizeEntry(...)` from `@stellar/stellar-sdk`, returns base64 XDR.
  - `web/src/lib/authEntry.test.js` (`node --test`, offline): build a real entry with the SDK, sign → signature verifies; wrong address / other contract / other function / visitor arg ≠ publicKey / paid mismatch → throws.
- `web/src/lib/wallet.js`: add `signAuthEntry(authEntryXdr, validUntilLedger, networkPassphrase, expected)` using the local keypair + `authEntry.js`. Stop hardcoding `Networks.TESTNET` in `signXdr`: take the passphrase as a parameter (from `/api/config` `networkPassphrase`, fallback testnet only if the field is absent). The secret never leaves the browser.
- `web/src/lib/api.js`: `confirmRedeem(built)` — if `built.mode === 'contract'` → `signAuthEntry` with the config passphrase and the expected values from `built.desglose` (merchant, `paidUsdc` → stroops with BigInt, no floats) → `POST /api/redeem/submit { signedAuthEntry }`; else today's classic flow. Same for `confirmPay`/onboarding: pass the passphrase instead of `Networks.TESTNET`.
- `web/src/pages/Redeem.jsx`: accept both shapes (`built.xdr` **or** `built.authEntry`). **The visitor UX does not change**: same texts, same steps, same button. Only addition allowed: show "Comisión de la plataforma" line in the breakdown when `desglose.feeUsdc` is present and > 0, in the same style as the existing lines (rioplatense Spanish, no crypto jargon).
- `web/src/lib/mockApi.js`: support both modes (e.g. `VITE_MOCK_REDEEM_MODE=contract` returns a contract-shaped build); default stays classic so the existing mock UX is identical.
- Root `package.json` `test` script must include `web/src/lib/authEntry.test.js`.

## Two small backend fixes from the PR 3 review (also in this PR)
- `server/redemptions.js` `submitMerchantRedemption`: when the pending build is not found (consumed, expired or tampered entry/XDR), it currently answers `INVALID_INPUT "El comercio no existe"`. Answer `HASH_MISMATCH` instead (both modes) — the UI must show "Este canje venció o ya se usó. Pedile al comercio un canje nuevo." for it. Add a unit test.
- `/api/config` awaits a contract read (`getContractPlatformBps`). Make sure the RPC call has a short timeout (≤ 3 s, e.g. `Promise.race`) so the config endpoint never hangs when the RPC is slow; on timeout return `platformBps: null`. Unit test with a fake slow function.

## Verification (must run; paste real outputs)
1. `npm test` (root) green; `npm --prefix web run lint` clean; `npm --prefix web run build` succeeds (report bundle size of the chunk that contains the SDK before/after — it must stay lazily loaded, not in the entry chunk).
2. End-to-end on **testnet** through the real browser code path: start the server with `REDEEM_MODE=contract` (contract id from `data/soroban-testnet.json`) serving the built `web/dist`, then drive a full redemption from a fresh wallet. Use the in-repo smoke driver but make it sign with **`web/src/lib/authEntry.js`** (import it) so the exact frontend code is exercised. If you can drive a headless browser available on this machine (check for Playwright/Chrome first; do not install heavy deps without need), do the click-through too and attach a screenshot path. Report tx hash + stellar.expert link.
3. Classic mode: with `REDEEM_MODE=classic`, `npm run e2e` still passes (or same result as on the base branch).
4. Mock mode: `VITE_API_MOCK=true npm --prefix web run build` succeeds.

## Done when
Commits on `feat/soroban-frontend`. Final message: files, outputs, testnet link, anything a human must check on a real phone (list it — the human will do the phone test).
