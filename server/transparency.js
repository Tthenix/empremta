import { config } from './config.js';
import { horizonReadWithRetry } from './horizon-utils.js';
import { decimalToStroopsUnchecked, fmtStroops } from './money.js';
import { assetBalance, HUELLA, server, USDC } from './stellar.js';

const CACHE_MS = 20_000;
const MAX_PAGES = 50;
let centroCache = null;
let revocationsCache = null;

function isConfiguredUsdc(fields) {
  return (fields.asset_type === 'credit_alphanum4' || fields.asset_type === 'credit_alphanum12') &&
    fields.asset_code === USDC.code &&
    fields.asset_issuer === USDC.issuer;
}

function isConfiguredUsdcPayment(record) {
  return record.type === 'payment' &&
    record.to === config.centroPub &&
    isConfiguredUsdc(record);
}

// Las invocaciones Soroban llegan a Horizon como `invoke_host_function` y el
// movimiento de USDC queda dentro de `asset_balance_changes`: el aporte al
// centro es el `transfer` cuyo `to` es CENTRO (la fee va a la plataforma y el
// burn de HUELLA no es USDC).
function centroContractTransfers(record) {
  if (record.type !== 'invoke_host_function' || !Array.isArray(record.asset_balance_changes)) {
    return [];
  }
  return record.asset_balance_changes.filter((change) => (
    change.type === 'transfer' &&
    change.to === config.centroPub &&
    isConfiguredUsdc(change)
  ));
}

// Un item de lista por pago clásico o por cada transferencia USDC al centro
// dentro de una invocación del contrato.
export function centroIncomingItems(record) {
  const createdAt = Date.parse(record.created_at);
  if (isConfiguredUsdcPayment(record)) {
    return [{
      txHash: record.transaction_hash,
      amount: record.amount,
      from: record.from,
      createdAt
    }];
  }
  return centroContractTransfers(record).map((change) => ({
    txHash: record.transaction_hash,
    amount: change.amount,
    from: change.from,
    createdAt
  }));
}

async function collectHorizonRecords(firstPage, keep, label) {
  const records = [];
  let page = firstPage;
  for (let pages = 1; ; pages += 1) {
    records.push(...page.records.filter(keep));
    if (page.records.length === 0) break;
    if (pages >= MAX_PAGES) {
      throw new Error(`${label} supera ${MAX_PAGES * 200} operaciones en Horizon`);
    }
    page = await horizonReadWithRetry(() => page.next());
  }
  return records;
}

async function incomingCentroPayments() {
  const firstPage = await horizonReadWithRetry(() => server.payments()
    .forAccount(config.centroPub)
    .order('desc')
    .limit(200)
    .call());
  return collectHorizonRecords(
    firstPage,
    (record) => centroIncomingItems(record).length > 0,
    'La cuenta del centro'
  );
}

function dbFallback(reason) {
  return { source: 'db-fallback', reason };
}

export async function getCentroOnChain() {
  const now = Date.now();
  if (centroCache && now - centroCache.fetchedAt < CACHE_MS) {
    return centroCache.value;
  }

  try {
    const [account, records] = await Promise.all([
      horizonReadWithRetry(() => server.accounts().accountId(config.centroPub).call()),
      incomingCentroPayments()
    ]);
    const lista = records.flatMap(centroIncomingItems);
    const total = lista.reduce(
      (sum, item) => sum + decimalToStroopsUnchecked(item.amount),
      0n
    );
    const value = {
      source: 'horizon',
      balanceUsdc: assetBalance(account, USDC)?.balance || '0',
      totalRecibido: fmtStroops(total),
      pagos: lista.length,
      lista,
      fetchedAt: now
    };
    centroCache = { fetchedAt: now, value };
    return value;
  } catch (err) {
    console.warn('Transparencia on-chain: usando fallback de base de datos:', err?.message || err);
    const value = dbFallback('No se pudo leer la red Stellar en este momento');
    centroCache = { fetchedAt: now, value };
    return value;
  }
}

function isHuellaFlagOperation(record) {
  return record.type === 'set_trust_line_flags' &&
    record.source_account === config.issuerPub &&
    record.asset_code === HUELLA.code &&
    record.asset_issuer === HUELLA.issuer &&
    Boolean(record.trustor);
}

function hasAuthorizedFlag(values) {
  return Array.isArray(values) && values.some((value) => value === 1 || value === 'authorized');
}

function isRevocationOperation(record) {
  return hasAuthorizedFlag(record.clear_flags) || hasAuthorizedFlag(record.clear_flags_s);
}

async function huellaFlagOperations() {
  const firstPage = await horizonReadWithRetry(() => server.operations()
    .forAccount(config.issuerPub)
    .order('desc')
    .limit(200)
    .call());
  return collectHorizonRecords(firstPage, isHuellaFlagOperation, 'Las operaciones del emisor');
}

function latestFlagOperationByTrustor(operations) {
  const latest = new Map();
  for (const operation of operations) {
    if (!latest.has(operation.trustor)) latest.set(operation.trustor, operation);
  }
  return [...latest.values()];
}

export async function getHuellaRevocations() {
  const now = Date.now();
  if (revocationsCache && now - revocationsCache.fetchedAt < CACHE_MS) {
    return revocationsCache.value;
  }

  try {
    const operations = await huellaFlagOperations();
    const value = latestFlagOperationByTrustor(operations)
      .filter(isRevocationOperation)
      .map((operation) => ({
        pubkey: operation.trustor,
        txHash: operation.transaction_hash,
        createdAt: Date.parse(operation.created_at)
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
    revocationsCache = { fetchedAt: now, value };
    return value;
  } catch (err) {
    console.warn('Revocaciones on-chain: no se pudieron leer desde Horizon:', err?.message || err);
    const value = [];
    revocationsCache = { fetchedAt: now, value };
    return value;
  }
}
