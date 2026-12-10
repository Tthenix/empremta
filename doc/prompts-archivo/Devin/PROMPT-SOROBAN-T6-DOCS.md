# Devin — Soroban T6-docs: documentation + mainnet runbook (PRD-SOROBAN-RUTAS.md, PR 6, docs half)

Work unattended; keep going. You run **in parallel** with other agents, in your own worktree.

- Working directory: `C:\Users\Rufda\orca\empremta-wt-docs` (git worktree). Branch `feat/soroban-docs` (checked out). Do not `cd` into `C:\Users\Rufda\orca\empremta` or any other worktree.
- Conventional Commits, **no AI attribution / Co-Authored-By lines**. **NEVER push. NEVER touch `main` or other branches. NEVER run anything against mainnet or production. NEVER edit `.env`.**

## Allowed edit surfaces (only these)
- `doc/stellar/ARQUITECTURA-STELLAR.md`
- `doc/stellar/MAINNET-RUNBOOK.md` (new)
- `doc/README.md`
- `contracts/empremta-routes/README.md`
- `README.md` (only the lines described below)
- `scripts/README.md`

Do **not** edit `doc/producto/DECISIONES.md`, `doc/API_CONTRACT.md`, `odd/`, code, or `package.json` — other agents own them; put the DECISIONES text you would add in your final message instead and the integrator will append it.

## Read first
`PRD-SOROBAN-RUTAS.md` §7, §9, §10, §12 · `odd/tasks/soroban-routes.md` (whole Log — every review finding and the testnet evidence) · `doc/prompts-archivo/Devin/PROMPT-SOROBAN-T5.md` (the event indexer + transparency being built **right now** by another agent; document it from that brief, its table `contract_events`, poll interval, `db-fallback`, and mark that section with `<!-- TODO(T5): verificar contra server/eventIndexer.js -->` so the integrator checks it) · code: `contracts/empremta-routes/src/*.rs`, `server/network.js`, `server/config.js`, `server/soroban.js`, `server/routesContract.js`, `web/src/lib/authEntry.js`, `scripts/soroban-deploy.js`, `scripts/soroban-admin.js` · docs: `doc/stellar/ARQUITECTURA-STELLAR.md`, `doc/producto/SPEC.md`, `README.md`, `doc/API_CONTRACT.md`.

## Content
- `doc/stellar/ARQUITECTURA-STELLAR.md` (Spanish, same style): new section "Contrato Soroban de rutas (`empremta-routes`)": functions, errors 1..10, events (topics/data), storage/TTL; redemption flow with auth entries as a mermaid sequence diagram (build → backend signs merchant entry → browser inspects the **full** auth tree [root `redeem` + exactly one HUELLA SAC `burn`] and signs → backend verifies nonce/root/expiration/ed25519 + re-simulates + ISSUER signs → RPC → indexer); multi-network config and the mainnet double guard; the indexer. Mark the classic flow (§5.4) as "modo heredado (`REDEEM_MODE=classic`)". Update §2 "Restricción de red" (now: testnet by default, mainnet only with `STELLAR_NETWORK=mainnet` + `CONFIRM_MAINNET=yes-i-know`, explicit URLs, `USDC_MODE=circle`, `DEMO_MODE=false`). Update the §3 file map with the new files. Add to §7 the testnet evidence from the task Log: contract `CCIRZLM2OXYKFWWBZGQ5IQWJPAEIGOUSVJKO3EWYLGPCFJ5IBBAZ6KQH`, deploy tx `a01a598e45ee106debdfbf1b17c5889349a62fd4d877451d7a650162067bc719`, contract redemption tx `d1387d6db1db37c8b13a7e51f87514db1a006ba2e4d4bd4bd13b935bb5279257` (stellar.expert testnet links).
- `doc/stellar/MAINNET-RUNBOOK.md` (new, Spanish, for the human partner who deploys): prerequisites (2-of-3 multisig created by the partners; Circle USDC trustlines on CENTRO, platform and merchants; ISSUER funded with XLM for fees and rent; explicit `HORIZON_URL`/`SOROBAN_RPC_URL` chosen by the operator), exact env vars, `npm run contract:test` + `npm run contract:build`, `STELLAR_NETWORK=mainnet CONFIRM_MAINNET=yes-i-know npm run soroban:deploy`, then `set-admin` to the multisig, later admin ops with `--xdr-out` + Stellar Lab signing, TTL/rent monitoring and `stellar contract restore`, rollback to `REDEEM_MODE=classic`, and a post-deploy verification checklist (one small real redemption, explorer links, transparency page). State clearly at the top: "Este documento no se ejecutó; el deploy lo hace un socio a mano".
- `contracts/empremta-routes/README.md`: verify it covers build, test, deploy, admin, TTL/restore (PRD §9); link to the scripts and the runbook.
- `README.md`: one line about the contract and how to run its tests (`npm run contract:test`, `npm test`); update the "Estado de red" note. **Do not change business numbers or content text.** If something there is now inconsistent with the 2 % platform fee, list it in your final message instead.
- `scripts/README.md`: add `e2e:contract` (being built by another agent: `npm run e2e:contract`, testnet only) next to the soroban scripts.
- `doc/README.md`: index the new docs.

## Verification
1. Every relative Markdown link in the files you touched resolves to an existing file — write a tiny throwaway Node check in `%TEMP%` (not committed) and paste its output.
2. Mermaid blocks are syntactically sane (balanced, `sequenceDiagram` header).
3. `git diff --stat` shows only the allowed files.

## Done when
One or two commits on `feat/soroban-docs` (`docs: ...`). Final message: files, check outputs, the DECISIONES text to append, the README/business inconsistencies list.
