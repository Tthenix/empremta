import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Asset, Keypair, Operation, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { config } from '../server/config.js';
import { getMerchant, stops } from '../server/content.js';
import { recordVisitor } from '../server/db.js';
import { decimalToStroopsUnchecked } from '../server/money.js';
import { buildMerchantPayment, fundDemoOnce, submitMerchantPayment } from '../server/payments.js';
import { buildMerchantRedemption, submitMerchantRedemption } from '../server/redemptions.js';
import { contractSplit, simulationErrorToAppError } from '../server/routesContract.js';
import {
  SOROBAN_TX_FEE,
  addressScVal,
  bytesScVal,
  createRpcServer,
  i128ScVal,
  routeIdScVal,
  simulateRead
} from '../server/soroban.js';
import {
  assetBalance,
  buildOnboarding,
  getAccountBalances,
  HUELLA,
  server,
  splitRedemption,
  submitOnboarding,
  USDC
} from '../server/stellar.js';
import { registerVisit, stopCode } from '../server/visits.js';
import { decimalToStroops, inspectRedeemAuthEntry, signRedeemAuthEntry } from '../web/src/lib/authEntry.js';

const EXPLORER_TX = 'https://stellar.expert/explorer/testnet/tx/';
const EXPLORER_ACCOUNT = 'https://stellar.expert/explorer/testnet/account/';
const useHttp = process.argv.includes('--http');
const useContract = process.argv.includes('--contract');
const viaHttp = useHttp || useContract;
const apiPort = Number(process.env.E2E_API_PORT || (useContract ? 3300 : 3100));
const apiBase = process.env.E2E_API_URL || `http://localhost:${apiPort}`;
let serverProcess = null;

function loadTestnetRoutesContractId() {
  if (config.network !== 'testnet') {
    throw new Error(`--contract se niega a correr: config.network es "${config.network}" (se exige testnet)`);
  }
  const deployInfo = JSON.parse(readFileSync(new URL('../data/soroban-testnet.json', import.meta.url), 'utf8'));
  const id = deployInfo.routesContractId || deployInfo.contractId;
  if (!id) throw new Error('data/soroban-testnet.json no tiene routesContractId');
  return id;
}

const contractRoutesId = useContract ? loadTestnetRoutesContractId() : null;

function signXdr(xdr, keypair) {
  const tx = TransactionBuilder.fromXDR(xdr, config.networkPassphrase);
  tx.sign(keypair);
  return tx.toXDR();
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERT: ${message}`);
}

function printTx(label, hash) {
  console.log(`${label}: ${hash}`);
  console.log(`  ${EXPLORER_TX}${hash}`);
}

async function parseResponse(res) {
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `HTTP ${res.status}`);
    err.code = json?.error?.code;
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

async function postJson(path, body) {
  const res = await fetch(`${apiBase}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return parseResponse(res);
}

async function getJson(path) {
  const res = await fetch(`${apiBase}${path}`);
  return parseResponse(res);
}

async function waitForHttpServer() {
  for (let i = 0; i < 50; i += 1) {
    try {
      await getJson('/api/config');
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error('el server HTTP no levantó a tiempo');
}

async function startHttpServerIfNeeded() {
  if (!viaHttp) return;
  const env = { ...process.env, PORT: String(apiPort) };
  if (useContract) {
    env.REDEEM_MODE = 'contract';
    env.ROUTES_CONTRACT_ID = contractRoutesId;
  }
  serverProcess = spawn(process.execPath, ['server/index.js'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stdout.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`));
  serverProcess.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  await waitForHttpServer();
  console.log(`Server HTTP listo en ${apiBase}`);
}

async function stopHttpServer() {
  if (!serverProcess) return;
  serverProcess.kill();
  serverProcess = null;
}

function runRevocar(publicKey, { restore = false } = {}) {
  const args = ['run', 'revocar', '--', publicKey];
  if (restore) args.push('--restore');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  return new Promise((resolve, reject) => {
    const child = spawn(npmCmd, args, {
      env: process.env,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      process.stdout.write(chunk.toString().split('\n').map((line) => line ? `  [revocar] ${line}\n` : '').join(''));
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
      process.stderr.write(chunk.toString().split('\n').map((line) => line ? `  [revocar] ${line}\n` : '').join(''));
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`npm run revocar salió con código ${code}: ${output}`));
        return;
      }
      const txHash = output.match(/(?:tx:\s*|\/tx\/)([a-f0-9]{64})/i)?.[1] || null;
      resolve({ output, txHash });
    });
  });
}

function isSeqConflict(err) {
  const text = `${err?.code || ''} ${err?.message || ''} ${JSON.stringify(err?.body || err?.details || '')}`;
  return /tx_bad_seq|bad_seq|desactualizada/i.test(text);
}

async function withSeqRetry(label, fn) {
  try {
    return await fn();
  } catch (err) {
    if (!isSeqConflict(err)) throw err;
    console.log(`${label}: secuencia de ISSUER en conflicto (otro agente). Espero 30s y reintento.`);
    await new Promise((resolve) => setTimeout(resolve, 30_000));
    return fn();
  }
}

async function apiOnboardBuild(publicKey) {
  if (viaHttp) return postJson('/api/onboard/build', { publicKey });
  return buildOnboarding(publicKey);
}

async function apiOnboardSubmit(signedXdr) {
  if (viaHttp) return postJson('/api/onboard/submit', { signedXdr });
  const result = await submitOnboarding(signedXdr);
  if (result.publicKey) recordVisitor(result.publicKey, result.txHash);
  return { txHash: result.txHash };
}

async function apiVisit(payload) {
  const run = () => (viaHttp ? postJson('/api/visit', payload) : registerVisit(payload));
  if (!useContract) return run();
  return withSeqRetry('visita', run);
}

async function apiDemoFund(publicKey) {
  if (viaHttp) return postJson('/api/demo/fund', { publicKey });
  return fundDemoOnce(publicKey);
}

async function apiPayBuild(payload) {
  if (viaHttp) return postJson('/api/pay/build', payload);
  return buildMerchantPayment(payload);
}

async function apiPaySubmit(signedXdr) {
  if (viaHttp) return postJson('/api/pay/submit', { signedXdr });
  return submitMerchantPayment(signedXdr);
}

async function apiRedeemBuild(payload) {
  if (viaHttp) return postJson('/api/redeem/build', payload);
  return buildMerchantRedemption(payload);
}

async function apiRedeemSubmit(signedXdr) {
  if (viaHttp) return postJson('/api/redeem/submit', { signedXdr });
  return submitMerchantRedemption({ signedXdr });
}

async function apiRedeemSubmitAuth(signedAuthEntry) {
  return withSeqRetry('canje contrato', () => postJson('/api/redeem/submit', { signedAuthEntry }));
}

async function onboardVisitor(visitor) {
  const built = await apiOnboardBuild(visitor.publicKey());
  assert(!built.alreadyOnboarded, 'una cuenta nueva no debería venir onboarded');
  assert(typeof built.xdr === 'string' && built.xdr.length > 100, 'onboard/build no devolvió un XDR');
  const signedXdr = signXdr(built.xdr, visitor);
  const submitted = await apiOnboardSubmit(signedXdr);
  printTx('Onboarding tx', submitted.txHash);
  return submitted.txHash;
}

async function verifyOnboarding(visitor) {
  const balances = await getAccountBalances(visitor.publicKey());
  assert(balances.exists, 'la cuenta del visitante no existe después del onboarding');
  const account = balances.account;
  const huella = assetBalance(account, HUELLA);
  const usdc = assetBalance(account, USDC);
  assert(balances.xlm === '0.0000000', `XLM esperado 0.0000000, recibido ${balances.xlm}`);
  assert(huella, 'falta trustline HUELLA');
  assert(usdc, 'falta trustline USDC');
  assert(huella.is_authorized === true, 'la trustline HUELLA no quedó autorizada');
  assert(
    account.sponsor === config.issuerPub || huella.sponsor === config.issuerPub || usdc.sponsor === config.issuerPub,
    'ninguna entrada muestra sponsor ISSUER'
  );
  console.log(`Onboarding verificado: XLM=${balances.xlm}, HUELLA autorizada=${huella.is_authorized}`);
}

function visitPayload(visitor, stop) {
  const ts = Date.now();
  const rawSignature = visitor.sign(Buffer.from(`visita:${stop.id}:${ts}`, 'utf8'));
  const signature = process.env.E2E_COMMA_SIG === '1'
    ? rawSignature.toString('base64')
    : Buffer.from(rawSignature).toString('base64');
  return {
    publicKey: visitor.publicKey(),
    stopId: stop.id,
    code: stopCode(stop.id),
    lat: stop.lat,
    lng: stop.lng,
    ts,
    signature
  };
}

async function registerThreeVisits(visitor) {
  const hashes = [];
  for (const stop of stops) {
    const result = await apiVisit(visitPayload(visitor, stop));
    hashes.push({ stopId: stop.id, txHash: result.txHash, huellas: result.huellas });
    printTx(`Visita ${stop.id} tx`, result.txHash);
    console.log(`  saldo HUELLA informado: ${result.huellas}`);
  }
  const balances = await getAccountBalances(visitor.publicKey());
  assert(balances.huella === '30.0000000', `saldo HUELLA esperado 30.0000000, recibido ${balances.huella}`);

  let duplicateRejected = false;
  try {
    await apiVisit(visitPayload(visitor, stops[0]));
  } catch (err) {
    duplicateRejected = err?.code === 'ALREADY_VISITED';
  }
  assert(duplicateRejected, 'una visita repetida no fue rechazada con ALREADY_VISITED');
  console.log('Visita repetida rechazada correctamente (ALREADY_VISITED)');
  return hashes;
}

function stroopsOf(balance) {
  return decimalToStroopsUnchecked(balance || '0');
}

async function verifyDemoFundAndPayment(visitor) {
  const funded = await apiDemoFund(visitor.publicKey());
  printTx('Demo fund tx', funded.txHash);
  const afterFund = await getAccountBalances(visitor.publicKey());
  assert(stroopsOf(afterFund.usdc) === stroopsOf(config.demoFundUsdc), `USDC esperado ${config.demoFundUsdc}, recibido ${afterFund.usdc}`);

  const merchant = getMerchant('m1');
  const beforeVisitor = await getAccountBalances(visitor.publicKey());
  const beforeMerchant = await getAccountBalances(merchant.pub);
  const beforeCentro = await getAccountBalances(config.centroPub);
  const ref = crypto.randomBytes(4).toString('hex').toUpperCase();
  const built = await apiPayBuild({
    publicKey: visitor.publicKey(),
    merchantId: 'm1',
    amount: '2.50',
    ref,
    useHuellas: true
  });
  assert(built.desglose.amount === '2.5000000', `amount inesperado ${built.desglose.amount}`);
  assert(built.desglose.discount === '0.2500000', `discount inesperado ${built.desglose.discount}`);
  assert(built.desglose.total === '2.2500000', `total inesperado ${built.desglose.total}`);
  assert(built.desglose.toMerchant === '2.1375000', `toMerchant inesperado ${built.desglose.toMerchant}`);
  assert(built.desglose.toCentro === '0.1125000', `toCentro inesperado ${built.desglose.toCentro}`);
  assert(built.desglose.huellasBurned === 30, `huellasBurned inesperado ${built.desglose.huellasBurned}`);
  console.log('Desglose verificado antes de firmar:', JSON.stringify(built.desglose));

  const signedPayment = signXdr(built.xdr, visitor);
  const payment = await apiPaySubmit(signedPayment);
  printTx('Pago fee-bump tx', payment.txHash);

  const afterVisitor = await getAccountBalances(visitor.publicKey());
  const afterMerchant = await getAccountBalances(merchant.pub);
  const afterCentro = await getAccountBalances(config.centroPub);
  const merchantDiff = stroopsOf(afterMerchant.usdc) - stroopsOf(beforeMerchant.usdc);
  const centroDiff = stroopsOf(afterCentro.usdc) - stroopsOf(beforeCentro.usdc);
  assert(merchantDiff === stroopsOf(built.desglose.toMerchant), `merchant diff ${merchantDiff} != ${built.desglose.toMerchant}`);
  assert(centroDiff === stroopsOf(built.desglose.toCentro), `centro diff ${centroDiff} != ${built.desglose.toCentro}`);
  assert(stroopsOf(afterVisitor.huella) === 0n, `HUELLA esperado 0, recibido ${afterVisitor.huella}`);
  assert(afterVisitor.xlm === '0.0000000', `XLM esperado 0.0000000 después del fee-bump, recibido ${afterVisitor.xlm}`);
  assert(stroopsOf(beforeVisitor.usdc) - stroopsOf(afterVisitor.usdc) === stroopsOf(built.desglose.total), 'el visitante no pagó exactamente el total con descuento');
  console.log(`Pago verificado: merchant +${built.desglose.toMerchant}, centro +${built.desglose.toCentro}, HUELLA=${afterVisitor.huella}, XLM=${afterVisitor.xlm}`);
  return { payment, ref };
}

async function verifyCanjeFlow() {
  const visitor = Keypair.random();
  console.log(`Visitante para canje: ${visitor.publicKey()}`);
  console.log(`Cuenta: ${EXPLORER_ACCOUNT}${visitor.publicKey()}`);
  await onboardVisitor(visitor);
  for (const stop of stops) {
    await apiVisit(visitPayload(visitor, stop));
  }
  const before = await getAccountBalances(visitor.publicKey());
  assert(stroopsOf(before.huella) === stroopsOf('30'), `canje: HUELLA inicial esperado 30, recibido ${before.huella}`);
  assert(stroopsOf(before.usdc) === 0n, `canje: el visitante no debería necesitar USDC, tiene ${before.usdc}`);

  const merchant = getMerchant('m1');
  const beforeMerchant = await getAccountBalances(merchant.pub);
  const beforeCentro = await getAccountBalances(config.centroPub);
  const ref = crypto.randomBytes(4).toString('hex').toUpperCase();
  const built = await apiRedeemBuild({
    publicKey: visitor.publicKey(),
    merchantId: 'm1',
    amountArs: '10000',
    ref
  });
  assert(built.desglose.amountArs === '10000.00', `amountArs inesperado ${built.desglose.amountArs}`);
  assert(built.desglose.discountArs === '1000.00', `discountArs inesperado ${built.desglose.discountArs}`);
  assert(built.desglose.totalArs === '9000.00', `totalArs inesperado ${built.desglose.totalArs}`);
  assert(built.desglose.aporteUsdc === '0.3214285', `aporteUsdc inesperado ${built.desglose.aporteUsdc}`);
  assert(built.desglose.huellasBurned === 30, `huellasBurned canje inesperado ${built.desglose.huellasBurned}`);

  const signed = signXdr(built.xdr, visitor);
  const redemption = await apiRedeemSubmit(signed);
  printTx('Canje fee-bump tx', redemption.txHash);

  const afterVisitor = await getAccountBalances(visitor.publicKey());
  const afterMerchant = await getAccountBalances(merchant.pub);
  const afterCentro = await getAccountBalances(config.centroPub);
  const aporte = stroopsOf(built.desglose.aporteUsdc);
  assert(stroopsOf(afterCentro.usdc) - stroopsOf(beforeCentro.usdc) === aporte, 'el centro no recibió exactamente el aporte calculado');
  assert(stroopsOf(beforeMerchant.usdc) - stroopsOf(afterMerchant.usdc) === aporte, 'el comercio no pagó exactamente el aporte calculado');
  assert(stroopsOf(afterVisitor.huella) === 0n, `HUELLA esperado 0 tras canje, recibido ${afterVisitor.huella}`);
  assert(afterVisitor.xlm === '0.0000000', `XLM esperado 0 tras canje, recibido ${afterVisitor.xlm}`);
  assert(stroopsOf(afterVisitor.usdc) === 0n, `el visitante no debería necesitar USDC tras el canje, tiene ${afterVisitor.usdc}`);

  let duplicateError = null;
  try {
    await apiRedeemBuild({ publicKey: visitor.publicKey(), merchantId: 'm1', amountArs: '10000', ref });
  } catch (err) {
    duplicateError = err;
  }
  assert(duplicateError?.code === 'ALREADY_PAID', `ref duplicada de canje rechazada con código inesperado: ${duplicateError?.code || 'sin error'}`);

  let insufficientError = null;
  try {
    await apiRedeemBuild({
      publicKey: visitor.publicKey(),
      merchantId: 'm1',
      amountArs: '10000',
      ref: crypto.randomBytes(4).toString('hex').toUpperCase()
    });
  } catch (err) {
    insufficientError = err;
  }
  assert(insufficientError?.code === 'INSUFFICIENT_BALANCE', `canje sin 30 Huellas rechazado con código inesperado: ${insufficientError?.code || 'sin error'}`);
  console.log(`Canje verificado: centro +${built.desglose.aporteUsdc}, comercio -${built.desglose.aporteUsdc}, visitante sin USDC ni XLM`);
  return { redemption, ref, desglose: built.desglose };
}

async function verifyTransferredHuellasWithoutVisits() {
  const donor = Keypair.random();
  const recipient = Keypair.random();
  await onboardVisitor(donor);
  for (const stop of stops) {
    await apiVisit(visitPayload(donor, stop));
  }
  await onboardVisitor(recipient);

  const donorAccount = await server.loadAccount(donor.publicKey());
  const inner = new TransactionBuilder(donorAccount, {
    fee: '100',
    networkPassphrase: config.networkPassphrase
  })
    .addOperation(Operation.payment({
      destination: recipient.publicKey(),
      asset: HUELLA,
      amount: '30'
    }))
    .setTimeout(180)
    .build();
  inner.sign(donor);
  const issuer = Keypair.fromSecret(config.issuerSecret);
  const feeBump = TransactionBuilder.buildFeeBumpTransaction(issuer, '1000', inner, config.networkPassphrase);
  feeBump.sign(issuer);
  const transfer = await server.submitTransaction(feeBump);
  printTx('Transferencia HUELLA sin visitas del receptor', transfer.hash);

  const recipientBalances = await getAccountBalances(recipient.publicKey());
  assert(stroopsOf(recipientBalances.huella) === stroopsOf('30'), 'el receptor no recibió 30 HUELLA transferidas');

  for (const attempt of [
    () => apiRedeemBuild({
      publicKey: recipient.publicKey(),
      merchantId: 'm1',
      amountArs: '10000',
      ref: crypto.randomBytes(4).toString('hex').toUpperCase()
    }),
    () => apiPayBuild({
      publicKey: recipient.publicKey(),
      merchantId: 'm1',
      amount: '2.5',
      ref: crypto.randomBytes(4).toString('hex').toUpperCase(),
      useHuellas: true
    })
  ]) {
    let transferError = null;
    try {
      await attempt();
    } catch (err) {
      transferError = err;
    }
    assert(transferError?.code === 'NOT_ENOUGH_VISITS', `HUELLA transferida sin visitas rechazada con código inesperado: ${transferError?.code || 'sin error'}`);
  }
  console.log('Huerfanas transferidas sin visitas rechazadas en canje y pago (NOT_ENOUGH_VISITS)');
}

async function verifyHttpContract(visitor, paymentInfo, canjeInfo) {
  if (!useHttp) return;
  const cfg = await getJson('/api/config');
  assert(cfg.network === 'testnet' && cfg.demoMode === true, 'config HTTP inesperada');
  assert(cfg.usdcAsset?.code === 'USDC' && cfg.huellaAsset?.code === 'HUELLA', 'assets faltantes en config');
  const tomlResponse = await fetch(`${apiBase}/.well-known/stellar.toml`);
  assert(tomlResponse.ok, 'stellar.toml no responde 200');
  assert(tomlResponse.headers.get('access-control-allow-origin') === '*', 'stellar.toml no expone CORS *');
  const stellarToml = await tomlResponse.text();
  assert(stellarToml.includes('code = "HUELLA"'), 'stellar.toml no declara HUELLA');
  assert(stellarToml.includes(`issuer = "${cfg.huellaAsset.issuer}"`), 'stellar.toml no declara el issuer HUELLA correcto');
  assert(stellarToml.includes('status = "test"'), 'stellar.toml no marca HUELLA como asset de test');
  const stopList = await getJson('/api/stops');
  assert(Array.isArray(stopList) && stopList.length === 3, 'GET /api/stops no devolvió 3 paradas');
  assert(!('historia' in stopList[0]) && !('code' in stopList[0]), 'GET /api/stops expone historia o code');
  const stopDetail = await getJson('/api/stops/pc');
  assert(typeof stopDetail.historia === 'string' && stopDetail.historia.length > 0, 'detalle de parada sin historia');
  const merchants = await getJson('/api/merchants');
  assert(Array.isArray(merchants) && merchants[0]?.pub, 'GET /api/merchants sin pub');
  const account = await getJson(`/api/account/${visitor.publicKey()}`);
  assert(account.exists === true && account.onboarded === true, 'account no quedó onboarded');
  assert(account.visits.length === 3, `account devolvió ${account.visits.length} visitas`);
  assert(account.demoFunded === true, 'account no marca demoFunded');
  const merchantPayments = await getJson('/api/merchants/m1/payments');
  assert(merchantPayments.some((payment) => payment.txHash === paymentInfo.payment.txHash && payment.ref === paymentInfo.ref), 'el pago no aparece en la caja del comercio');
  const merchantRedemptions = await getJson('/api/merchants/m1/redemptions');
  assert(merchantRedemptions.some((redemption) => redemption.txHash === canjeInfo.redemption.txHash && redemption.ref === canjeInfo.ref), 'el canje no aparece en la caja del comercio');
  const transparency = await getJson('/api/transparencia');
  assert(transparency.lista.some((payment) => payment.txHash === paymentInfo.payment.txHash), 'el pago no aparece en transparencia');
  assert(transparency.lista.some((redemption) => redemption.txHash === canjeInfo.redemption.txHash && redemption.tipo === 'canje'), 'el canje no aparece en transparencia');
  assert(stroopsOf(transparency.totalCentro) >= stroopsOf('0.1125'), 'totalCentro de transparencia demasiado bajo');
  assert(transparency.onChain?.source === 'horizon', `transparencia on-chain no vino de Horizon: ${transparency.onChain?.source}`);
  assert(
    transparency.onChain.lista.some((payment) => payment.txHash === paymentInfo.payment.txHash),
    'el último pago e2e no aparece en onChain.lista'
  );
  assert(stroopsOf(transparency.onChain.totalRecibido) >= stroopsOf(transparency.totalCentro), 'totalRecibido on-chain menor que el total de la base');
  console.log('Contrato HTTP verificado en config, stops, account, merchants, payments y transparencia on-chain');
}

async function verifyRevocationFlow() {
  const visitor = Keypair.random();
  console.log(`Visitante para revocación: ${visitor.publicKey()}`);
  console.log(`Cuenta: ${EXPLORER_ACCOUNT}${visitor.publicKey()}`);
  await onboardVisitor(visitor);

  const revoked = await runRevocar(visitor.publicKey());
  assert(revoked.txHash, 'el script de revocación no imprimió hash de transacción');
  printTx('Revocación HUELLA tx', revoked.txHash);

  if (useHttp) {
    const transparency = await getJson('/api/transparencia');
    assert(
      transparency.revocaciones?.some((item) => item.pubkey === visitor.publicKey() && item.txHash === revoked.txHash),
      'la cuenta revocada no aparece en la traza pública de transparencia'
    );
    console.log('Traza pública de revocación verificada en /api/transparencia');
  }

  let visitError = null;
  try {
    await apiVisit(visitPayload(visitor, stops[0]));
  } catch (err) {
    visitError = err;
  }
  assert(visitError?.code === 'ACCOUNT_REVOKED', `visita revocada rechazada con código inesperado: ${visitError?.code || 'sin error'}`);
  assert(
    visitError?.message === 'Esta cuenta fue suspendida por el Centro de Veteranos',
    'el error de cuenta suspendida no es el mensaje humano esperado'
  );

  let payError = null;
  try {
    await apiPayBuild({
      publicKey: visitor.publicKey(),
      merchantId: 'm1',
      amount: '1.00',
      ref: crypto.randomBytes(4).toString('hex').toUpperCase(),
      useHuellas: true
    });
  } catch (err) {
    payError = err;
  }
  assert(payError?.code === 'ACCOUNT_REVOKED', `pago con Huellas revocadas rechazado con código inesperado: ${payError?.code || 'sin error'}`);
  console.log('Visita y pago con Huellas rechazados correctamente para cuenta suspendida');

  const restored = await runRevocar(visitor.publicKey(), { restore: true });
  assert(restored.txHash, 'el script de restauración no imprimió hash de transacción');
  printTx('Restauración HUELLA tx', restored.txHash);

  const visit = await apiVisit(visitPayload(visitor, stops[0]));
  printTx('Visita tras restauración tx', visit.txHash);
  assert(stroopsOf(visit.huellas) === stroopsOf('10'), `saldo HUELLA esperado 10 tras restaurar, recibido ${visit.huellas}`);
  console.log('Cuenta restaurada y visita posterior verificada');
}

function sorobanNet() {
  return {
    network: config.network,
    passphrase: config.networkPassphrase,
    rpcUrl: config.rpcUrl,
    explorerBase: config.explorerBase
  };
}

async function readContractEconomics() {
  const net = sorobanNet();
  const rpcSrv = createRpcServer(net);
  const [route, contractConfig] = await Promise.all([
    simulateRead(rpcSrv, config.issuerPub, net, contractRoutesId, 'get_route', [routeIdScVal(config.routeId)]),
    simulateRead(rpcSrv, config.issuerPub, net, contractRoutesId, 'get_config', [])
  ]);
  if (!route) throw new Error(`get_route no devolvió la ruta ${config.routeId}`);
  const contributionBps = BigInt(route.contribution_bps);
  const platformBps = BigInt(contractConfig.platform_bps);
  const huellaCost = BigInt(route.huella_cost);
  console.log(`Contrato ${contractRoutesId}: contribution_bps=${contributionBps} platform_bps=${platformBps} huella_cost=${huellaCost}`);
  assert(String(route.beneficiary) === config.centroPub, `beneficiary del contrato (${route.beneficiary}) no es CENTRO`);
  assert(String(contractConfig.platform) === config.treasuryPub, `platform del contrato (${contractConfig.platform}) no es TREASURY`);
  return { route, contractConfig, contributionBps, platformBps, huellaCost };
}

function signContractRedeemLikeBrowser(visitor, built, merchant, cfg) {
  const passphrase = cfg.networkPassphrase;
  const huellaContractId = new Asset(cfg.huellaAsset.code, cfg.huellaAsset.issuer).contractId(passphrase);
  const summary = inspectRedeemAuthEntry(built.authEntry, {
    publicKey: visitor.publicKey(),
    contractId: cfg.routesContractId,
    routeId: built.desglose?.routeId || cfg.routeId,
    merchantPub: merchant.pub,
    paidStroops: decimalToStroops(built.desglose.paidUsdc),
    huellaContractId,
    huellaCost: BigInt(built.desglose.huellasBurned) * 10_000_000n
  });
  console.log(`Entrada OK: ruta ${summary.routeId}, comercio ${summary.merchant}, paid ${summary.paidStroops} stroops`);
  return signRedeemAuthEntry(built.authEntry, visitor, built.validUntilLedger, passphrase);
}

function balanceDelta(after, before) {
  return stroopsOf(after) - stroopsOf(before);
}

async function snapshotRedeemBalances(visitorPub, merchantPub) {
  const [visitor, merchant, centro, treasury] = await Promise.all([
    getAccountBalances(visitorPub),
    getAccountBalances(merchantPub),
    getAccountBalances(config.centroPub),
    getAccountBalances(config.treasuryPub)
  ]);
  return { visitor, merchant, centro, treasury };
}

function assertRedeemDeltas(before, after, { huellaCost, contributionStroops, feeStroops }) {
  const visitorDelta = balanceDelta(after.visitor.huella, before.visitor.huella);
  const centroDelta = balanceDelta(after.centro.usdc, before.centro.usdc);
  const treasuryDelta = balanceDelta(after.treasury.usdc, before.treasury.usdc);
  const merchantDelta = balanceDelta(after.merchant.usdc, before.merchant.usdc);
  assert(visitorDelta === -huellaCost, `visitante HUELLA delta ${visitorDelta} != -${huellaCost}`);
  assert(centroDelta === contributionStroops, `CENTRO USDC delta ${centroDelta} != ${contributionStroops}`);
  assert(treasuryDelta === feeStroops, `TREASURY USDC delta ${treasuryDelta} != ${feeStroops}`);
  assert(merchantDelta === -(contributionStroops + feeStroops), `comercio USDC delta ${merchantDelta} != -${contributionStroops + feeStroops}`);
}

function assertBalancesUnchanged(before, after) {
  assert(balanceDelta(after.visitor.huella, before.visitor.huella) === 0n, 'la HUELLA del visitante cambió en un canje rechazado');
  assert(balanceDelta(after.merchant.usdc, before.merchant.usdc) === 0n, 'el USDC del comercio cambió en un canje rechazado');
  assert(balanceDelta(after.centro.usdc, before.centro.usdc) === 0n, 'el USDC de CENTRO cambió en un canje rechazado');
  assert(balanceDelta(after.treasury.usdc, before.treasury.usdc) === 0n, 'el USDC de TREASURY cambió en un canje rechazado');
}

async function simulateRawRedeem({ visitorPub, merchant, ref }) {
  const net = sorobanNet();
  const rpcSrv = createRpcServer(net);
  const account = await rpcSrv.getAccount(config.issuerPub);
  const split = splitRedemption({ amountArs: '10000', merchantPctCentro: merchant.pctCentro });
  const tx = new TransactionBuilder(account, { fee: SOROBAN_TX_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.invokeContractFunction({
      contract: contractRoutesId,
      function: 'redeem',
      args: [
        routeIdScVal(config.routeId),
        addressScVal(visitorPub),
        addressScVal(merchant.pub),
        i128ScVal(split.paidStroops),
        bytesScVal(Buffer.from(ref, 'ascii'))
      ]
    }))
    .setTimeout(300)
    .build();
  return rpcSrv.simulateTransaction(tx);
}

async function verifyContractEventIndexed(txHash) {
  let probe;
  try {
    probe = await fetch(`${apiBase}/api/transparencia`);
  } catch {
    console.log('indexador no disponible en esta rama — se omite');
    return;
  }
  if (!probe.ok) {
    console.log('indexador no disponible en esta rama — se omite');
    return;
  }
  let body = await probe.json().catch(() => null);
  if (!body?.contract) {
    // With --http the server runs in contract mode, so the indexed block is mandatory.
    if (useHttp) throw new Error('/api/transparencia no devolvió el bloque contract (indexador)');
    console.log('indexador no disponible en esta rama — se omite');
    return;
  }
  const deadline = Date.now() + 90_000;
  while (Date.now() <= deadline) {
    const list = body?.contract?.redemptions || [];
    if (list.some((item) => item?.txHash === txHash)) {
      console.log(`Canje indexado en /api/transparencia contract.redemptions: ${txHash}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const res = await fetch(`${apiBase}/api/transparencia`);
    body = await res.json().catch(() => null);
  }
  throw new Error(`contract.redemptions no mostró ${txHash} en 90s`);
}

async function verifyContractHttpSurface(visitor) {
  if (!useHttp) return;
  const cfg = await getJson('/api/config');
  assert(cfg.network === 'testnet', `config HTTP network inesperada: ${cfg.network}`);
  assert(cfg.redeemMode === 'contract', `redeemMode HTTP esperado contract, recibido ${cfg.redeemMode}`);
  assert(cfg.routesContractId === contractRoutesId, 'routesContractId HTTP no coincide con data/soroban-testnet.json');
  const account = await getJson(`/api/account/${visitor.publicKey()}`);
  assert(account.exists === true && account.onboarded === true, 'account HTTP no quedó onboarded');
  assert(account.visits.length === 3, `account HTTP devolvió ${account.visits.length} visitas`);
  console.log('Superficie HTTP --contract --http verificada (config, account)');
}

async function runContractE2E() {
  await startHttpServerIfNeeded();
  const cfg = await getJson('/api/config');
  assert(cfg.network === 'testnet', `el server no está en testnet: ${cfg.network}`);
  assert(cfg.redeemMode === 'contract', `redeemMode esperado contract, recibido ${cfg.redeemMode}`);
  assert(cfg.routesContractId === contractRoutesId, 'ROUTES_CONTRACT_ID del server no coincide con data/soroban-testnet.json');
  console.log(`Modo contrato${useHttp ? ' + HTTP' : ''} en ${apiBase} (${contractRoutesId})`);

  const economics = await readContractEconomics();
  const merchant = getMerchant('m1');
  const visitor = Keypair.random();
  console.log(`Visitante de canje por contrato: ${visitor.publicKey()}`);
  console.log(`Cuenta: ${EXPLORER_ACCOUNT}${visitor.publicKey()}`);
  await withSeqRetry('onboarding', () => onboardVisitor(visitor));
  await verifyOnboarding(visitor);
  await registerThreeVisits(visitor);

  const ref = crypto.randomBytes(4).toString('hex').toUpperCase();
  const built = await apiRedeemBuild({
    publicKey: visitor.publicKey(),
    merchantId: merchant.id,
    amountArs: '10000',
    ref
  });
  assert(built.mode === 'contract' && typeof built.authEntry === 'string', 'build de contrato no devolvió authEntry');
  const paidStroops = decimalToStroops(built.desglose.paidUsdc);
  const { contributionStroops, feeStroops } = contractSplit({
    paidStroops,
    contributionBps: economics.contributionBps,
    platformBps: economics.platformBps
  });
  console.log(`Desglose contrato: paid=${paidStroops} contribution=${contributionStroops} fee=${feeStroops} huella_cost=${economics.huellaCost}`);
  const signedAuthEntry = await signContractRedeemLikeBrowser(visitor, built, merchant, cfg);
  const before = await snapshotRedeemBalances(visitor.publicKey(), merchant.pub);
  const submitted = await apiRedeemSubmitAuth(signedAuthEntry);
  printTx('Canje contrato tx', submitted.txHash);
  const after = await snapshotRedeemBalances(visitor.publicKey(), merchant.pub);
  assertRedeemDeltas(before, after, {
    huellaCost: economics.huellaCost,
    contributionStroops,
    feeStroops
  });
  console.log('Saldos del canje por contrato verificados con BigInt');

  let duplicateError = null;
  try {
    await apiRedeemBuild({
      publicKey: visitor.publicKey(),
      merchantId: merchant.id,
      amountArs: '10000',
      ref
    });
  } catch (err) {
    duplicateError = err;
  }
  assert(duplicateError?.code === 'ALREADY_PAID', `ref duplicada esperaba ALREADY_PAID, recibido ${duplicateError?.code || 'sin error'}`);
  console.log('Ref repetida rechazada: ALREADY_PAID');

  let resubmitError = null;
  try {
    await postJson('/api/redeem/submit', { signedAuthEntry });
  } catch (err) {
    resubmitError = err;
  }
  assert(resubmitError?.code === 'HASH_MISMATCH', `re-submit esperaba HASH_MISMATCH, recibido ${resubmitError?.code || 'sin error'}`);
  console.log('Re-submit de la misma entrada rechazado: HASH_MISMATCH');

  await verifyContractEventIndexed(submitted.txHash);
  await verifyContractHttpSurface(visitor);

  const revokedVisitor = Keypair.random();
  console.log(`Visitante para revocación de contrato: ${revokedVisitor.publicKey()}`);
  console.log(`Cuenta: ${EXPLORER_ACCOUNT}${revokedVisitor.publicKey()}`);
  await withSeqRetry('onboarding revocado', () => onboardVisitor(revokedVisitor));
  await registerThreeVisits(revokedVisitor);
  const beforeRevoke = await snapshotRedeemBalances(revokedVisitor.publicKey(), merchant.pub);
  assert(stroopsOf(beforeRevoke.visitor.huella) === economics.huellaCost, `HUELLA previa a revocar esperada ${economics.huellaCost}, recibida ${beforeRevoke.visitor.huella}`);

  const revoked = await withSeqRetry('revocación', () => runRevocar(revokedVisitor.publicKey()));
  assert(revoked.txHash, 'el script de revocación no imprimió hash de transacción');
  printTx('Revocación HUELLA tx', revoked.txHash);

  const beforeRejected = await snapshotRedeemBalances(revokedVisitor.publicKey(), merchant.pub);
  let revokedError = null;
  try {
    await apiRedeemBuild({
      publicKey: revokedVisitor.publicKey(),
      merchantId: merchant.id,
      amountArs: '10000',
      ref: crypto.randomBytes(4).toString('hex').toUpperCase()
    });
  } catch (err) {
    revokedError = err;
  }
  assert(revokedError?.code === 'ACCOUNT_REVOKED', `canje revocado esperaba ACCOUNT_REVOKED, recibido ${revokedError?.code || 'sin error'}`);
  const afterRejected = await snapshotRedeemBalances(revokedVisitor.publicKey(), merchant.pub);
  assertBalancesUnchanged(beforeRejected, afterRejected);
  console.log('Canje por contrato rechazado con ACCOUNT_REVOKED; saldos sin cambios');

  const rawRef = crypto.randomBytes(4).toString('hex').toUpperCase();
  const sim = await simulateRawRedeem({
    visitorPub: revokedVisitor.publicKey(),
    merchant,
    ref: rawRef
  });
  assert(rpc.Api.isSimulationError(sim), 'la simulación directa de un visitante revocado debería fallar');
  const errorText = typeof sim.error === 'string' ? sim.error : JSON.stringify(sim.error);
  console.log('A2 texto de simulación:');
  console.log(errorText);
  const mapped = simulationErrorToAppError(errorText, {
    routesContractId: contractRoutesId,
    huellaSacId: String(economics.contractConfig.huella),
    usdcSacId: String(economics.contractConfig.usdc)
  });
  console.log(`A2 mapeo: ${mapped.code}`);
  assert(mapped.code === 'ACCOUNT_REVOKED', `la simulación directa mapeó a ${mapped.code}, se esperaba ACCOUNT_REVOKED`);
  console.log('Simulación directa del contrato (sin pre-check de Horizon) mapea a ACCOUNT_REVOKED');
  console.log('MERCHANT_NO_FUNDS por simulación directa: se omite (vaciar el USDC del comercio compartido de testnet no es barato ni aislado)');

  const restored = await withSeqRetry('restauración', () => runRevocar(revokedVisitor.publicKey(), { restore: true }));
  assert(restored.txHash, 'el script de restauración no imprimió hash de transacción');
  printTx('Restauración HUELLA tx', restored.txHash);
  console.log(useHttp ? 'CONTRACT E2E HTTP OK' : 'CONTRACT E2E OK');
}

async function main() {
  if (useContract) {
    await runContractE2E();
    return;
  }
  await startHttpServerIfNeeded();
  const visitor = Keypair.random();
  console.log(`Modo: ${useHttp ? 'HTTP' : 'directo'}`);
  console.log(`Visitante de prueba: ${visitor.publicKey()}`);
  console.log(`Cuenta: ${EXPLORER_ACCOUNT}${visitor.publicKey()}`);

  await onboardVisitor(visitor);
  await verifyOnboarding(visitor);
  await registerThreeVisits(visitor);
  const paymentInfo = await verifyDemoFundAndPayment(visitor);
  const canjeInfo = await verifyCanjeFlow();
  await verifyTransferredHuellasWithoutVisits();
  await verifyRevocationFlow();
  await verifyHttpContract(visitor, paymentInfo, canjeInfo);
  console.log(useHttp ? 'M1+M2+M3+M4+F1+F2 HTTP OK' : 'M1+M2+M3+F2 OK');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(stopHttpServer);
