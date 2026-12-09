# Devin — Soroban T5 correction: the public total misses contract contributions

Working directory `C:\Users\Rufda\orca\empremta`, branch `feat/soroban-transparency` (checked out). Conventional Commits, **no AI attribution**. **NEVER push, never `main`, never mainnet, never edit `.env`.** Other agents work in parallel in other worktrees and also submit testnet txs from ISSUER: on `tx_bad_seq` wait 30 s and retry.

## Problem found in review (verified against testnet Horizon)
`doc/API_CONTRACT.md` now says contract redemptions appear in `onChain` "because the contract's USDC move is a SAC transfer that Horizon reports as a `payment`". **That is false.** Horizon's `/accounts/{centro}/payments` returns contract redemptions as `type: "invoke_host_function"` records, and the USDC movement is inside `asset_balance_changes`:

```json
{ "type": "invoke_host_function", "transaction_hash": "cc228a0a…",
  "asset_balance_changes": [
    { "asset_type": "credit_alphanum12", "asset_code": "HUELLA", "type": "burn", "from": "GACO…", "amount": "30.0000000" },
    { "asset_type": "credit_alphanum4", "asset_code": "USDC", "asset_issuer": "GAFH…RWRU", "type": "transfer",
      "from": "GCTJ…7FSN", "to": "GBHX…JOPL", "amount": "0.3214285" },
    { "asset_type": "credit_alphanum4", "asset_code": "USDC", "asset_issuer": "GAFH…RWRU", "type": "transfer",
      "from": "GCTJ…7FSN", "to": "GDQQ…KJ4T", "amount": "0.1285714" } ] }
```

`server/transparency.js` `isConfiguredUsdcPayment` only keeps `type === 'payment'`, so the headline total on `/transparencia` silently **excludes every contract-mode contribution**.

## Fix (only `server/transparency.js`, a new/existing test file for it, `doc/API_CONTRACT.md`, one line in `doc/producto/DECISIONES.md`)
- Count, as incoming USDC to CENTRO, both: classic `payment` records (as today) **and**, for `invoke_host_function` records, every `asset_balance_changes` item with `type === 'transfer'`, `to === config.centroPub`, and the configured USDC code/issuer. One list item per such change (`txHash`, `amount`, `from`, `createdAt`). Never count the platform-fee transfer (its `to` is not CENTRO) nor HUELLA burns. Sum with BigInt.
- Keep the response shape identical (`onChain.totalRecibido`, `pagos`, `lista`) — it is consumed by the page.
- Fix the API_CONTRACT paragraph: `onChain` = all USDC that reached CENTRO per Horizon (classic payments + contract SAC transfers); the `contract` block is the per-route breakdown of the contract part of that same money; do not add them.
- Unit tests (offline, fake Horizon records incl. the JSON above): classic payment counted; contract transfer to CENTRO counted; fee transfer to platform not counted; HUELLA burn not counted; other asset not counted; mixed page totals correct.

## Verification (paste real outputs)
1. `npm test` green.
2. Live testnet: start the server (contract mode, contract id from `data/soroban-testnet.json`), `GET /api/transparencia` → `onChain.totalRecibido` now equals the classic payments + the contract contributions to CENTRO; show the numbers and that the contract tx `cc228a0a…` appears in `onChain.lista`.
3. One commit: `fix(server): count contract USDC transfers to the centro in on-chain transparency`.
