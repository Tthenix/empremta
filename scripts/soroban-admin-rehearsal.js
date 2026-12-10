// Testnet-only rehearsal of the mainnet admin handoff (MAINNET-RUNBOOK §4–§5).
//
// Deploys a throwaway empremta-routes contract (its own ROUTES_DEPLOY_TAG),
// creates a 2-of-2 multisig account, and runs the real CLI end to end:
//   1. propose-admin <multisig>            signed locally by ISSUER
//   2. accept-admin --xdr-out              signed by both multisig signers
//   3. update-route ruta-2 ... --xdr-out   admin op signed by the multisig
//   4. local admin op without --xdr-out    must be refused
//   5. propose-admin <ISSUER> --xdr-out + accept-admin (local) hands it back
//
// It restores data/soroban-testnet.json afterwards, so the live testnet
// contract configuration is untouched. Never runs on mainnet.
//
// Usage: node scripts/soroban-admin-rehearsal.js

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder
} from '@stellar/stellar-sdk';
import { resolveNetwork } from '../server/network.js';
import { createRpcServer, sendAndPoll, simulateRead } from '../server/soroban.js';

dotenv.config({ quiet: true });

const DATA_FILE = path.join('data', 'soroban-testnet.json');
const ADMIN_SCRIPT = path.join('scripts', 'soroban-admin.js');
const DEPLOY_SCRIPT = path.join('scripts', 'soroban-deploy.js');

function runNode(script, args, env) {
  const result = spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8'
  });
  return { code: result.status, out: `${result.stdout || ''}${result.stderr || ''}` };
}

function mustRun(script, args, env, label) {
  const { code, out } = runNode(script, args, env);
  if (code !== 0) throw new Error(`${label} falló (exit ${code}):\n${out}`);
  return out;
}

function extractXdr(out) {
  const lines = out.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith('XDR sin firmar'));
  const xdrLine = at >= 0 ? lines[at + 1]?.trim() : '';
  if (!xdrLine) throw new Error(`No se encontró el XDR en la salida:\n${out}`);
  return xdrLine;
}

async function signAndSubmit(rpcServer, net, xdrText, signers, label) {
  const tx = TransactionBuilder.fromXDR(xdrText, net.passphrase);
  for (const signer of signers) tx.sign(signer);
  const { hash } = await sendAndPoll(rpcServer, tx, label);
  console.log(`  ${label}: ok · ${net.explorerBase}/tx/${hash}`);
  return hash;
}

async function createMultisig(net) {
  const horizon = new Horizon.Server(net.horizonUrl);
  const account = Keypair.random();
  const signerA = Keypair.random();
  const signerB = Keypair.random();
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(account.publicKey())}`);
  if (!res.ok) throw new Error(`Friendbot falló: HTTP ${res.status}`);
  const loaded = await horizon.loadAccount(account.publicKey());
  const tx = new TransactionBuilder(loaded, { fee: '1000', networkPassphrase: net.passphrase })
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: signerA.publicKey(), weight: 1 } }))
    .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: signerB.publicKey(), weight: 1 } }))
    .addOperation(Operation.setOptions({ masterWeight: 0, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }))
    .setTimeout(120)
    .build();
  tx.sign(account);
  await horizon.submitTransaction(tx);
  return { pub: account.publicKey(), signers: [signerA, signerB] };
}

async function main() {
  const net = resolveNetwork(process.env);
  if (net.network !== 'testnet') throw new Error('El ensayo solo corre en testnet.');
  const issuerPub = Keypair.fromSecret(process.env.ISSUER_SECRET).publicKey();
  const rpcServer = createRpcServer(net);
  const backup = fs.existsSync(DATA_FILE) ? fs.readFileSync(DATA_FILE) : null;
  const tag = `rehearsal-${Date.now()}`;

  try {
    console.log(`1/6 Deploy descartable (ROUTES_DEPLOY_TAG=${tag})…`);
    const deployOut = mustRun(DEPLOY_SCRIPT, [], { ROUTES_DEPLOY_TAG: tag }, 'deploy');
    const contractId = deployOut.match(/ROUTES_CONTRACT_ID=(C[A-Z0-9]{55})/)?.[1];
    if (!contractId) throw new Error(`El deploy no imprimió ROUTES_CONTRACT_ID:\n${deployOut}`);
    console.log(`  contrato ${contractId}`);
    const env = { ROUTES_CONTRACT_ID: contractId };

    console.log('2/6 Multifirma 2-de-2 (master weight 0)…');
    const multisig = await createMultisig(net);
    console.log(`  multifirma ${multisig.pub}`);

    console.log('3/6 propose-admin (local, ISSUER) + accept-admin --xdr-out (multifirma)…');
    mustRun(ADMIN_SCRIPT, ['propose-admin', multisig.pub], env, 'propose-admin');
    const acceptXdr = extractXdr(mustRun(ADMIN_SCRIPT, ['accept-admin', '--xdr-out'], env, 'accept-admin --xdr-out'));
    await signAndSubmit(rpcServer, net, acceptXdr, multisig.signers, 'accept_admin');
    const config = await simulateRead(rpcServer, issuerPub, net, contractId, 'get_config', []);
    if (config.admin !== multisig.pub) throw new Error(`El admin no cambió: ${config.admin}`);
    console.log('  admin on-chain = multifirma');

    console.log('4/6 Operación admin firmada por la multifirma…');
    const updateXdr = extractXdr(mustRun(ADMIN_SCRIPT,
      ['update-route', 'ruta-2', '--bps', '0', '--cost', '30', '--active', 'false', '--xdr-out'], env, 'update-route --xdr-out'));
    await signAndSubmit(rpcServer, net, updateXdr, multisig.signers, 'update_route');
    const route = await simulateRead(rpcServer, issuerPub, net, contractId, 'get_route', [
      (await import('../server/soroban.js')).routeIdScVal('ruta-2')
    ]);
    if (route.active !== false) throw new Error('update_route no se aplicó');
    console.log('  ruta-2 desactivada por la multifirma');

    console.log('5/6 Sin --xdr-out, ISSUER ya no puede administrar…');
    const refused = runNode(ADMIN_SCRIPT, ['update-route', 'ruta-2', '--bps', '0', '--cost', '30', '--active', 'true'], env);
    if (refused.code === 0) throw new Error('El CLI firmó localmente sin ser admin');
    console.log('  rechazado como corresponde');

    console.log('6/6 Devolver la administración a ISSUER (ida y vuelta)…');
    const backXdr = extractXdr(mustRun(ADMIN_SCRIPT, ['propose-admin', issuerPub, '--xdr-out'], env, 'propose-admin --xdr-out'));
    await signAndSubmit(rpcServer, net, backXdr, multisig.signers, 'propose_admin');
    mustRun(ADMIN_SCRIPT, ['accept-admin'], env, 'accept-admin');
    const final = await simulateRead(rpcServer, issuerPub, net, contractId, 'get_config', []);
    if (final.admin !== issuerPub) throw new Error(`El admin no volvió a ISSUER: ${final.admin}`);
    console.log('\nENSAYO OK: el traspaso a multifirma y las operaciones --xdr-out funcionan.');
  } finally {
    if (backup) fs.writeFileSync(DATA_FILE, backup);
    else if (fs.existsSync(DATA_FILE)) fs.rmSync(DATA_FILE);
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
