// Canje a través del contrato empremta-routes (REDEEM_MODE=contract, PRD §5.2).
// El backend arma y simula redeem(routeId, visitor, merchant, paid, reference)
// con ISSUER como fuente (D6), firma la entrada de autorización del comercio
// custodiado (D8) y devuelve la del visitante para que la firme el navegador.
// El envío ensambla ambas entradas firmadas, re-simula y espera confirmación.

import crypto from 'node:crypto';
import {
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  buildAuthorizationEntryPreimage,
  hash as stellarHash,
  inspectAuthEntry,
  rpc,
  scValToNative,
  xdr
} from '@stellar/stellar-sdk';
import { config } from './config.js';
import { AppError, invalidInput } from './errors.js';
import { decimalToStroopsUnchecked, fmtStroops } from './money.js';
import { ROUTE_CONTRACT_ERRORS, contractErrorFromMessage } from './routesErrors.js';
import {
  SOROBAN_TX_FEE,
  addressScVal,
  bytesScVal,
  createRpcServer,
  i128ScVal,
  routeIdScVal,
  sendAndPoll,
  simulateRead,
  sorobanSourceKeypair
} from './soroban.js';
import {
  getAccountBalances,
  makeRedemptionDesglose,
  merchantKeypair,
  splitRedemption
} from './stellar.js';

const NET = {
  network: config.network,
  passphrase: config.networkPassphrase,
  rpcUrl: config.rpcUrl,
  explorerBase: config.explorerBase
};

const PENDING_TTL_MS = 5 * 60 * 1000;
const READ_CACHE_MS = 60 * 1000;
const VALID_UNTIL_LEDGERS = 60; // ~5 min a ~5 s por ledger

const pendingBuilds = new Map();
let cachedRoute = null;
let cachedContractConfig = null;

function assertPublicKey(publicKey) {
  if (!StrKey.isValidEd25519PublicKey(publicKey)) throw invalidInput('La clave pública no es válida');
}

function hashMismatch(message = 'La autorización no coincide con un canje construido por este servidor') {
  return new AppError('HASH_MISMATCH', message, 400);
}

function alreadyPaid() {
  return new AppError('ALREADY_PAID', 'Este canje ya fue hecho. Pedile al comercio un canje nuevo.', 409);
}

function routeUnavailable(reason) {
  return new AppError('ROUTE_UNAVAILABLE', `La ruta de canje no está disponible (${reason})`, 502);
}

// Lecturas del contrato por simulación con caché de ~60 s (PRD §5.2 paso 2).
async function getRouteAndContractConfig(force = false) {
  const now = Date.now();
  if (!force && cachedRoute?.expiresAt > now && cachedContractConfig?.expiresAt > now) {
    return { route: cachedRoute.value, contractConfig: cachedContractConfig.value };
  }
  const rpcSrv = createRpcServer(NET);
  const [route, contractConfig] = await Promise.all([
    simulateRead(rpcSrv, config.issuerPub, NET, config.routesContractId, 'get_route', [routeIdScVal(config.routeId)]),
    simulateRead(rpcSrv, config.issuerPub, NET, config.routesContractId, 'get_config', [])
  ]);
  cachedRoute = { value: route, expiresAt: now + READ_CACHE_MS };
  cachedContractConfig = { value: contractConfig, expiresAt: now + READ_CACHE_MS };
  return { route, contractConfig };
}

// Timeout acotado para la lectura RPC: /api/config no puede quedar colgado
// si el RPC responde lento (review PR 3).
export const CONFIG_READ_TIMEOUT_MS = 3000;

export function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('La lectura del contrato tardó demasiado')), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

// Solo para /api/config: platform_bps leído del contrato (cache); null si no
// se puede leer o si el RPC supera timeoutMs, para no colgar el endpoint de
// configuración. `enabled`/`read`/`timeoutMs` se inyectan en tests.
export async function getContractPlatformBps({
  read = getRouteAndContractConfig,
  timeoutMs = CONFIG_READ_TIMEOUT_MS,
  enabled = config.redeemMode === 'contract' && Boolean(config.routesContractId)
} = {}) {
  if (!enabled) return null;
  try {
    const { contractConfig } = await withTimeout(read(), timeoutMs);
    return contractConfig?.platform_bps ?? null;
  } catch {
    return null;
  }
}

// Mapa de errores de simulación/envío del contrato a AppError en español.
// ids: { routesContractId, huellaSacId, usdcSacId } para atribuir el error al
// contrato que lo emitió en los diagnostic events del RPC.
export function simulationErrorToAppError(text, ids = {}) {
  const message = String(text || '');
  const attributed = [];
  for (const line of message.split('\n')) {
    const codeMatch = line.match(/Error\(Contract, #(\d+)\)/);
    if (!codeMatch) continue;
    const contractId = line.match(/contract:([A-Z0-9]{56})/)?.[1] || null;
    attributed.push({ code: Number(codeMatch[1]), contractId });
  }

  // Un error emitido por nuestro contrato, o sin contrato atribuido, se mapea
  // con la tabla del contrato de rutas, salvo dos códigos del SAC que a veces
  // escalan sin id: 10 (BalanceError; nuestro NoSuccessor=10 solo sale de
  // activate_successor, nunca de redeem) y 11 (BalanceDeauthorizedError).
  const unattributed = attributed.find((e) => e.contractId === null);
  const sacOnlyCodes = [10, 11];
  const own = attributed.find((e) => e.contractId === ids.routesContractId)
    || (sacOnlyCodes.includes(unattributed?.code) ? null : unattributed);
  if (own) return contractCodeToAppError(own.code);

  // Fallos del SAC de HUELLA (burn) o de USDC: trustline revocada o saldo.
  const sacError = attributed.find((e) => e.contractId === ids.huellaSacId || e.contractId === ids.usdcSacId);
  if (sacError) {
    const deauthorized = sacError.code === 11 || /authoriz/i.test(message);
    if (sacError.contractId === ids.usdcSacId) {
      return deauthorized
        ? new AppError('ACCOUNT_REVOKED', 'La cuenta del comercio no está autorizada para USDC', 403)
        : new AppError('MERCHANT_NO_FUNDS', 'El comercio no tiene saldo para el aporte', 400);
    }
    return deauthorized
      ? new AppError('ACCOUNT_REVOKED', 'Esta cuenta fue suspendida por el Centro de Veteranos', 403)
      : new AppError('INSUFFICIENT_BALANCE', 'No tenés Huellas suficientes para canjear', 400);
  }

  if (unattributed?.code === 11) {
    return new AppError('ACCOUNT_REVOKED', 'Esta cuenta fue suspendida por el Centro de Veteranos', 403);
  }
  // Sin id no se sabe si faltó HUELLA del visitante o USDC del comercio.
  if (unattributed?.code === 10) {
    return new AppError('INSUFFICIENT_BALANCE', 'No hay saldo suficiente para completar el canje', 400);
  }

  // Sin atribución por id: heurística por texto del error del host.
  if (/deauthoriz|not authorized|trustline/i.test(message)) {
    return new AppError('ACCOUNT_REVOKED', 'Esta cuenta fue suspendida por el Centro de Veteranos', 403);
  }
  if (/insufficient|balance/i.test(message)) {
    return new AppError('MERCHANT_NO_FUNDS', 'El comercio no tiene saldo para el aporte', 400);
  }
  // El diagnóstico crudo del RPC (ids de contrato, event log) queda solo en el log del servidor.
  console.error('[routesContract] unmapped contract error:', message);
  return new AppError('CONTRACT_ERROR', 'El contrato rechazó el canje. Probá de nuevo en unos minutos.', 502);
}

function contractCodeToAppError(code) {
  switch (code) {
    case 4:
      return routeUnavailable('la ruta no existe');
    case 5:
      return routeUnavailable('la ruta está inactiva');
    case 6:
      return invalidInput('El comercio no está habilitado en la ruta de canje');
    case 7:
      return invalidInput('El monto no es válido para el contrato');
    case 9:
      return alreadyPaid();
    default:
      return new AppError(
        'CONTRACT_ERROR',
        `Error del contrato de rutas (código ${code}): ${ROUTE_CONTRACT_ERRORS[code] || 'error desconocido'}`,
        502
      );
  }
}

function prunePending() {
  const now = Date.now();
  for (const [key, pending] of pendingBuilds) {
    if (pending.expiresAt <= now) pendingBuilds.delete(key);
  }
}

// Clave del pendiente: hash del nonce + la invocación raíz de la entrada del
// visitante (PRD §5.2: misma idea que rememberTx/verifyBuiltTx).
function pendingKey(entry) {
  const info = inspectAuthEntry(entry);
  if (!info || info.nonce === null || info.nonce === undefined) return null;
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigInt64BE(BigInt(info.nonce));
  return crypto.createHash('sha256')
    .update(nonceBuf)
    .update(Buffer.from(entry.rootInvocation.toXdr()))
    .digest('hex');
}

function entryAddress(entry) {
  try {
    return inspectAuthEntry(entry)?.address || null;
  } catch {
    return null;
  }
}

function redeemArgs(routeId, visitor, merchantPub, paidStroops, ref) {
  return [
    routeIdScVal(routeId),
    addressScVal(visitor),
    addressScVal(merchantPub),
    i128ScVal(paidStroops),
    bytesScVal(Buffer.from(ref, 'ascii'))
  ];
}

// Parte local del reparto: contribution y fee que debe devolver el contrato
// (redondeo hacia abajo, BigInt — PRD §10.7).
export function contractSplit({ paidStroops, contributionBps, platformBps }) {
  const paid = BigInt(paidStroops);
  return {
    contributionStroops: paid * BigInt(contributionBps) / 10_000n,
    feeStroops: paid * BigInt(platformBps) / 10_000n
  };
}

export async function buildContractRedemption({ publicKey, merchant, amountArs, ref }) {
  assertPublicKey(publicKey);
  if (!merchant?.pub) throw invalidInput('El comercio no es válido');
  if (!/^[A-Za-z0-9]{8}$/.test(ref || '')) throw invalidInput('La referencia tiene que tener 8 caracteres alfanuméricos');

  const { route, contractConfig } = await getRouteAndContractConfig();
  if (!route) throw routeUnavailable('la ruta no existe');
  if (!route.active) throw routeUnavailable('la ruta está inactiva');

  const balances = await getAccountBalances(publicKey);
  if (!balances.exists) throw new AppError('NOT_ONBOARDED', 'Primero tenés que crear tu cuenta de la ruta', 400);
  const huellaCost = BigInt(route.huella_cost);
  if (decimalToStroopsUnchecked(balances.huella || '0') < huellaCost) {
    throw new AppError('INSUFFICIENT_BALANCE', 'No tenés Huellas suficientes para canjear', 400);
  }

  // Mismas validaciones y en el mismo orden que el modo clásico: tope de
  // ticket y saldo del comercio sobre contribution + fee.
  const split = splitRedemption({ amountArs, merchantPctCentro: merchant.pctCentro });
  const { contributionStroops, feeStroops } = contractSplit({
    paidStroops: split.paidStroops,
    contributionBps: route.contribution_bps,
    platformBps: contractConfig.platform_bps
  });
  const merchantBalances = await getAccountBalances(merchant.pub);
  if (!merchantBalances.exists || decimalToStroopsUnchecked(merchantBalances.usdc || '0') < contributionStroops + feeStroops) {
    throw new AppError('MERCHANT_NO_FUNDS', 'El comercio no tiene saldo para el aporte', 400);
  }

  const desglose = {
    ...makeRedemptionDesglose({ split, merchant }),
    paidUsdc: fmtStroops(split.paidStroops),
    feeUsdc: fmtStroops(feeStroops),
    routeId: config.routeId
  };

  const rpcSrv = createRpcServer(NET);
  const contractId = config.routesContractId;
  const sacIds = {
    routesContractId: contractId,
    huellaSacId: contractConfig.huella,
    usdcSacId: contractConfig.usdc
  };

  // Transacción fuente ISSUER (D6): simulación para obtener auth entries y el
  // retval (contribution, fee) que se verifica contra el cálculo local.
  const account = await rpcSrv.getAccount(config.issuerPub);
  const tx = new TransactionBuilder(account, { fee: SOROBAN_TX_FEE, networkPassphrase: NET.passphrase })
    .addOperation(Operation.invokeContractFunction({
      contract: contractId,
      function: 'redeem',
      args: redeemArgs(config.routeId, publicKey, merchant.pub, split.paidStroops, ref)
    }))
    .setTimeout(300)
    .build();

  let sim;
  try {
    sim = await rpcSrv.simulateTransaction(tx);
  } catch (err) {
    throw new AppError('HORIZON_UNAVAILABLE', 'No se pudo contactar la red Soroban, probá de nuevo en un momento', 503, err?.message);
  }
  if (rpc.Api.isSimulationError(sim)) {
    throw simulationErrorToAppError(sim.error, sacIds);
  }

  // El retval (contribution, fee) tiene que coincidir con el cálculo local;
  // una diferencia es un error interno y nunca se envía (PRD §5.2 paso 6).
  const retval = sim.result?.retval ? scValToNative(sim.result.retval) : null;
  const simulated = Array.isArray(retval) ? retval.map((v) => BigInt(v)) : null;
  if (!simulated || simulated.length !== 2 || simulated[0] !== contributionStroops || simulated[1] !== feeStroops) {
    throw new AppError(
      'CONTRACT_ERROR',
      'La simulación del contrato devolvió un reparto distinto del calculado; el canje no se construyó',
      500,
      { expected: [contributionStroops.toString(), feeStroops.toString()], got: retval }
    );
  }

  const auth = sim.result?.auth || [];
  const visitorEntry = auth.find((entry) => entryAddress(entry) === publicKey);
  const merchantEntry = auth.find((entry) => entryAddress(entry) === merchant.pub);
  if (!visitorEntry || !merchantEntry) {
    throw new AppError('CONTRACT_ERROR', 'La simulación no devolvió las autorizaciones esperadas del canje', 500);
  }

  // El backend firma la entrada del comercio custodiado (D8); la del visitante
  // viaja sin firmar al navegador.
  const validUntilLedger = sim.latestLedger + VALID_UNTIL_LEDGERS;
  const signedMerchantEntry = await authorizeEntry(
    merchantEntry,
    merchantKeypair(merchant),
    validUntilLedger,
    NET.passphrase
  );

  const key = pendingKey(visitorEntry);
  if (!key) {
    throw new AppError('CONTRACT_ERROR', 'La autorización del visitante no tiene nonce usable', 500);
  }
  prunePending();
  pendingBuilds.set(key, {
    kind: 'redeem-contract',
    contractId,
    routeId: config.routeId,
    visitor: publicKey,
    merchant: merchant.pub,
    paidStroops: split.paidStroops.toString(),
    ref,
    validUntilLedger,
    merchantSignedEntry: signedMerchantEntry.toXDR('base64'),
    contribution: contributionStroops.toString(),
    fee: feeStroops.toString(),
    desglose,
    meta: { publicKey, merchantId: merchant.id, ref, desglose },
    expiresAt: Date.now() + PENDING_TTL_MS
  });

  return {
    mode: 'contract',
    authEntry: visitorEntry.toXDR('base64'),
    validUntilLedger,
    desglose
  };
}

// Metadatos del pendiente para el ref-lock del submit (mismo patrón que
// peekRedemptionMeta del modo clásico). Devuelve null si no hay match.
export function peekContractBuildMeta(signedAuthEntry) {
  try {
    const entry = parseAuthEntry(signedAuthEntry);
    const key = pendingKey(entry);
    if (!key) return null;
    prunePending();
    const pending = pendingBuilds.get(key);
    return pending && pending.expiresAt > Date.now() ? pending.meta : null;
  } catch {
    return null;
  }
}

function parseAuthEntry(signedAuthEntry) {
  if (typeof signedAuthEntry !== 'string' || signedAuthEntry.length < 32) {
    throw invalidInput('La autorización firmada no es válida');
  }
  try {
    return xdr.SorobanAuthorizationEntry.fromXDR(signedAuthEntry, 'base64');
  } catch {
    throw invalidInput('La autorización firmada no se pudo leer');
  }
}

// Verificación local de la firma ed25519 de la entrada del visitante antes de
// tocar la red (PRD §5.2 paso 1 del submit).
export function verifySignedAuthEntry(entry, pending) {
  const info = inspectAuthEntry(entry);
  if (!info || info.address !== pending.visitor) {
    throw hashMismatch('La autorización no corresponde al visitante del canje');
  }
  if (Number(info.signatureExpirationLedger) !== pending.validUntilLedger) {
    throw hashMismatch('La autorización tiene un vencimiento distinto al construido');
  }
  if (pending.expiresAt <= Date.now()) {
    throw hashMismatch('La autorización venció; pedí un canje nuevo');
  }
  const signer = (info.signers || []).find((s) => s.address === pending.visitor);
  const pairs = signer?.signatures || [];
  const preimage = buildAuthorizationEntryPreimage(entry, Number(info.signatureExpirationLedger), NET.passphrase);
  const payload = stellarHash(preimage.toXdr());
  const ok = pairs.some((pair) => {
    try {
      return pair.publicKey === pending.visitor
        && Keypair.fromPublicKey(pair.publicKey).verify(payload, pair.signature);
    } catch {
      return false;
    }
  });
  if (!ok) {
    throw new AppError('INVALID_SIGNATURE', 'La firma de la autorización no es válida', 400);
  }
  return info;
}

export async function submitContractRedemption(signedAuthEntry) {
  const entry = parseAuthEntry(signedAuthEntry);
  const key = pendingKey(entry);
  if (!key) throw hashMismatch();
  prunePending();
  const pending = pendingBuilds.get(key);
  if (!pending || pending.kind !== 'redeem-contract') throw hashMismatch();
  const info = verifySignedAuthEntry(entry, pending);

  const rpcSrv = createRpcServer(NET);
  const latest = await rpcSrv.getLatestLedger().catch(() => null);
  if (latest && Number(info.signatureExpirationLedger) <= latest.sequence) {
    throw hashMismatch('La autorización venció; pedí un canje nuevo');
  }

  const sacIds = { routesContractId: pending.contractId };
  try {
    const { contractConfig } = await getRouteAndContractConfig();
    if (contractConfig) {
      sacIds.huellaSacId = contractConfig.huella;
      sacIds.usdcSacId = contractConfig.usdc;
    }
  } catch { /* el mapeo por keywords queda como fallback */ }

  // Re-ensamble con ambas entradas firmadas: la re-simulación verifica firmas
  // y recalcula recursos; assembleTransaction conserva las entradas provistas.
  const merchantEntry = xdr.SorobanAuthorizationEntry.fromXDR(pending.merchantSignedEntry, 'base64');
  const account = await rpcSrv.getAccount(config.issuerPub);
  const tx = new TransactionBuilder(account, { fee: SOROBAN_TX_FEE, networkPassphrase: NET.passphrase })
    .addOperation(Operation.invokeContractFunction({
      contract: pending.contractId,
      function: 'redeem',
      args: redeemArgs(pending.routeId, pending.visitor, pending.merchant, pending.paidStroops, pending.ref),
      auth: [entry, merchantEntry]
    }))
    .setTimeout(300)
    .build();

  let sim;
  try {
    sim = await rpcSrv.simulateTransaction(tx);
  } catch (err) {
    throw new AppError('HORIZON_UNAVAILABLE', 'No se pudo contactar la red Soroban, probá de nuevo en un momento', 503, err?.message);
  }
  if (rpc.Api.isSimulationError(sim)) {
    throw simulationErrorToAppError(sim.error, sacIds);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(sorobanSourceKeypair());

  let result;
  try {
    result = await sendAndPoll(rpcSrv, assembled, 'redeem');
  } catch (err) {
    // Errores ambiguos (timeout, red, 5xx): buscar el hash antes de fallar,
    // mismo criterio que submitTransactionWithRecovery del modo clásico.
    const recovered = await lookupSorobanTransaction(rpcSrv, err?.txHash || assembled.hash().toString('hex'));
    if (recovered) {
      result = recovered;
    } else {
      throw simulationErrorToAppError(err?.message || String(err), sacIds);
    }
  }

  pendingBuilds.delete(key);
  return {
    txHash: result.hash,
    desglose: pending.desglose,
    meta: pending.meta,
    contribution: pending.contribution,
    fee: pending.fee,
    routeId: pending.routeId
  };
}

async function lookupSorobanTransaction(rpcSrv, txHash) {
  try {
    const found = await rpcSrv.getTransaction(txHash);
    return found?.status === 'SUCCESS' ? { hash: txHash, response: found } : null;
  } catch {
    return null;
  }
}
