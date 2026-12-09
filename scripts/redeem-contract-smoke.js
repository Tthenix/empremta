// Smoke HTTP del canje por contrato (REDEEM_MODE=contract, PRD-SOROBAN-RUTAS §5).
// Levanta el server en otro puerto con el modo contrato, hace onboarding +
// 3 visitas + canje con un wallet descartable y verifica los deltas on-chain:
// visitante −costo HUELLA, beneficiary +contribution, platform +fee,
// comercio −(contribution+fee). Después prueba re-submit y ref repetida.
// Uso: node scripts/redeem-contract-smoke.js
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
// El canje lo firma exactamente el mismo código que corre en el navegador
// (PRD §6): inspección contra el desglose + authorizeEntry del SDK.
import { decimalToStroops, inspectRedeemAuthEntry, signRedeemAuthEntry } from '../web/src/lib/authEntry.js';
import { config } from '../server/config.js';
import { stops } from '../server/content.js';
import { assetBalance, getAccountBalances, HUELLA, USDC } from '../server/stellar.js';
import { stopCode } from '../server/visits.js';
import { readFileSync } from 'node:fs';

const apiPort = Number(process.env.SMOKE_API_PORT || 3200);
const apiBase = `http://localhost:${apiPort}`;
const deployInfo = JSON.parse(readFileSync(`data/soroban-${config.network}.json`, 'utf8'));
const contractId = deployInfo.routesContractId || deployInfo.contractId;
const EXPLORER_TX = `${config.explorerBase}/tx/`;

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERT: ${message}`);
}

async function parseResponse(res) {
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `HTTP ${res.status}`);
    err.code = json?.error?.code;
    err.status = res.status;
    throw err;
  }
  return json;
}

const postJson = (path, body) => fetch(`${apiBase}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body)
}).then(parseResponse);
const getJson = (path) => fetch(`${apiBase}${path}`).then(parseResponse);

function signXdr(xdrStr, keypair) {
  const tx = TransactionBuilder.fromXDR(xdrStr, config.networkPassphrase);
  tx.sign(keypair);
  return tx.toXDR();
}

async function usdc(pub) {
  const balances = await getAccountBalances(pub);
  return balances.usdc || '0.0000000';
}

async function huella(pub) {
  const balances = await getAccountBalances(pub);
  return balances.huella || '0.0000000';
}

async function main() {
  console.log(`Contrato: ${contractId} (desde data/soroban-${config.network}.json)`);
  const serverProcess = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(apiPort), REDEEM_MODE: 'contract', ROUTES_CONTRACT_ID: contractId },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stdout.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`));
  serverProcess.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  try {
    for (let i = 0; i < 60; i += 1) {
      try { await getJson('/api/config'); break; } catch { await new Promise((r) => setTimeout(r, 250)); }
    }
    const cfg = await getJson('/api/config');
    assert(cfg.redeemMode === 'contract', `redeemMode esperado contract, recibido ${cfg.redeemMode}`);
    assert(cfg.routesContractId === contractId, 'routesContractId no coincide con el deploy');
    console.log(`Server en ${apiBase} (redeemMode=contract, platformBps=${cfg.platformBps})`);

    // Onboarding + 3 visitas de un wallet descartable, todo por HTTP.
    const visitor = Keypair.random();
    console.log(`Visitante: ${visitor.publicKey()}`);
    const onboard = await postJson('/api/onboard/build', { publicKey: visitor.publicKey() });
    await postJson('/api/onboard/submit', { signedXdr: signXdr(onboard.xdr, visitor) });
    for (const stop of stops) {
      const ts = Date.now();
      await postJson('/api/visit', {
        publicKey: visitor.publicKey(),
        stopId: stop.id,
        code: stopCode(stop.id),
        lat: stop.lat,
        lng: stop.lng,
        ts,
        signature: Buffer.from(visitor.sign(Buffer.from(`visita:${stop.id}:${ts}`, 'utf8'))).toString('base64')
      });
    }
    console.log('3 visitas registradas');

    const merchant = (await getJson('/api/merchants'))[0];
    // Balances previos: visitante, comercio, CENTRO (beneficiary) y TREASURY (platform).
    const before = {
      visitorHuella: await huella(visitor.publicKey()),
      merchantUsdc: await usdc(merchant.pub),
      centroUsdc: await usdc(config.centroPub),
      treasuryUsdc: await usdc(config.treasuryPub)
    };
    assert(before.visitorHuella === '30.0000000', `HUELLA previo esperado 30, recibido ${before.visitorHuella}`);

    const ref = crypto.randomBytes(4).toString('hex').toUpperCase();
    const built = await postJson('/api/redeem/build', {
      publicKey: visitor.publicKey(), merchantId: merchant.id, amountArs: '10000', ref
    });
    assert(built.mode === 'contract' && typeof built.authEntry === 'string', 'build no devolvió authEntry');
    console.log(`Desglose: ${JSON.stringify(built.desglose)}`);

    // Lo que hace el navegador: inspeccionar la entrada contra lo que ve en
    // pantalla (ruta, comercio, paid) y firmarla con su clave local.
    const summary = inspectRedeemAuthEntry(built.authEntry, {
      publicKey: visitor.publicKey(),
      contractId,
      routeId: built.desglose.routeId,
      merchantPub: merchant.pub,
      paidStroops: decimalToStroops(built.desglose.paidUsdc),
      huellaContractId: HUELLA.contractId(cfg.networkPassphrase),
      huellaCost: BigInt(built.desglose.huellasBurned) * 10_000_000n
    });
    console.log(`Entrada OK: ruta ${summary.routeId}, comercio ${summary.merchant}, paid ${summary.paidStroops} stroops`);
    const signedAuthEntry = await signRedeemAuthEntry(built.authEntry, visitor, built.validUntilLedger, cfg.networkPassphrase);
    const submitted = await postJson('/api/redeem/submit', { signedAuthEntry });
    console.log(`Canje contrato tx: ${submitted.txHash}`);
    console.log(`  ${EXPLORER_TX}${submitted.txHash}`);

    const after = {
      visitorHuella: await huella(visitor.publicKey()),
      merchantUsdc: await usdc(merchant.pub),
      centroUsdc: await usdc(config.centroPub),
      treasuryUsdc: await usdc(config.treasuryPub)
    };
    console.log(`Deltas: visitante HUELLA ${before.visitorHuella} → ${after.visitorHuella}`);
    console.log(`        comercio USDC ${before.merchantUsdc} → ${after.merchantUsdc}`);
    console.log(`        centro   USDC ${before.centroUsdc} → ${after.centroUsdc}`);
    console.log(`        treasury USDC ${before.treasuryUsdc} → ${after.treasuryUsdc}`);
    // El comercio paga contribution + fee (paid es la base de cálculo off-chain).
    const { aporteUsdc, feeUsdc } = built.desglose;
    const merchantDelta = Number(after.merchantUsdc) - Number(before.merchantUsdc);
    const centroDelta = Number(after.centroUsdc) - Number(before.centroUsdc);
    const treasuryDelta = Number(after.treasuryUsdc) - Number(before.treasuryUsdc);
    assert(Math.abs(merchantDelta + Number(aporteUsdc) + Number(feeUsdc)) < 1e-7,
      `comercio debería perder ${Number(aporteUsdc) + Number(feeUsdc)} USDC, delta ${merchantDelta}`);
    assert(Math.abs(centroDelta - Number(aporteUsdc)) < 1e-7,
      `CENTRO debería ganar ${aporteUsdc} USDC (contribution), delta ${centroDelta}`);
    assert(Math.abs(treasuryDelta - Number(feeUsdc)) < 1e-7,
      `TREASURY debería ganar ${feeUsdc} USDC (fee), delta ${treasuryDelta}`);
    assert(Number(after.visitorHuella) === 0, `visitante debería quedar en 0 HUELLA, tiene ${after.visitorHuella}`);

    // Re-submit de la misma entrada → rechazado (el pendiente ya se consumió).
    let resubError = null;
    try {
      await postJson('/api/redeem/submit', { signedAuthEntry });
    } catch (err) { resubError = err; }
    assert(resubError, 're-submit de la misma entrada debería fallar');
    console.log(`Re-submit rechazado: ${resubError.code} (${resubError.message})`);

    // Misma ref → ALREADY_PAID ya en build (lock local) o en submit (on-chain).
    let refError = null;
    try {
      await postJson('/api/redeem/build', {
        publicKey: visitor.publicKey(), merchantId: merchant.id, amountArs: '5000', ref
      });
    } catch (err) { refError = err; }
    assert(refError?.code === 'ALREADY_PAID', `ref repetida esperaba ALREADY_PAID, recibido ${refError?.code || 'éxito'}`);
    console.log('Ref repetida rechazada: ALREADY_PAID');
    console.log('SMOKE CONTRACT OK');
  } finally {
    serverProcess.kill();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
