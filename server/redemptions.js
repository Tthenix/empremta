import { config } from './config.js';
import { getMerchant } from './content.js';
import { hasRedemptionRef, recordRedemption } from './db.js';
import { assertCanjeVisits } from './eligibility.js';
import { AppError, invalidInput } from './errors.js';
import { fmtStroops } from './money.js';
import { buildContractRedemption, peekContractBuildMeta, submitContractRedemption } from './routesContract.js';
import { assertVisitorHuellaAccess, buildRedemption, submitRedemption, verifyBuiltTx } from './stellar.js';

function peekRedemptionMeta(signedXdr) {
  try {
    return verifyBuiltTx(signedXdr, 'redeem').entry.meta;
  } catch {
    return null;
  }
}

const redemptionRefLocks = new Set();

function alreadyPaid() {
  return new AppError('ALREADY_PAID', 'Este canje ya fue hecho. Pedile al comercio un canje nuevo.', 409);
}

export async function buildMerchantRedemption(input) {
  const merchant = getMerchant(input?.merchantId);
  if (!merchant || !merchant.pub) throw invalidInput('El comercio no existe');
  if (typeof input?.ref === 'string' && hasRedemptionRef(merchant.id, input.ref)) throw alreadyPaid();
  await assertVisitorHuellaAccess(input.publicKey);
  assertCanjeVisits(input.publicKey);
  if (config.redeemMode === 'contract') {
    return buildContractRedemption({
      publicKey: input.publicKey,
      merchant,
      amountArs: input.amountArs,
      ref: input.ref
    });
  }
  return buildRedemption({
    publicKey: input.publicKey,
    merchant,
    amountArs: input.amountArs,
    ref: input.ref
  });
}

// REDEEM_MODE=contract: recibe { signedAuthEntry }; clásico: { signedXdr }.
export async function submitMerchantRedemption(input) {
  const signedXdr = input?.signedXdr;
  const meta = config.redeemMode === 'contract'
    ? peekContractBuildMeta(input?.signedAuthEntry)
    : peekRedemptionMeta(signedXdr);
  const merchant = meta ? getMerchant(meta.merchantId) : null;
  const lockKey = meta ? `${meta.merchantId}:${meta.ref}` : null;
  if (!merchant) {
    // Pendiente no encontrado (consumido, vencido o entrada/XDR alterado):
    // HASH_MISMATCH, no "el comercio no existe" (review PR 3). La UI muestra
    // este mensaje tal cual.
    throw new AppError('HASH_MISMATCH', 'Este canje venció o ya se usó. Pedile al comercio un canje nuevo.', 400);
  }
  if (lockKey) {
    if (hasRedemptionRef(meta.merchantId, meta.ref) || redemptionRefLocks.has(lockKey)) throw alreadyPaid();
    redemptionRefLocks.add(lockKey);
  }
  try {
    // Re-check revocation at submit: the account may have been suspended after build.
    if (meta?.publicKey) await assertVisitorHuellaAccess(meta.publicKey);
    const result = config.redeemMode === 'contract'
      ? await submitContractRedemption(input?.signedAuthEntry)
      : await submitRedemption(signedXdr, merchant);
    try {
      recordRedemption({
        txHash: result.txHash,
        ref: result.meta.ref,
        pubkey: result.meta.publicKey,
        merchantId: result.meta.merchantId,
        desglose: result.desglose,
        // El contrato devuelve contribution/fee en stroops; se persisten en
        // el mismo formato decimal que aporte_usdc.
        contributionUsdc: result.contribution != null ? fmtStroops(BigInt(result.contribution)) : null,
        feeUsdc: result.fee != null ? fmtStroops(BigInt(result.fee)) : null,
        routeId: result.routeId ?? null
      });
    } catch (err) {
      if (String(err?.code || '').includes('SQLITE_CONSTRAINT')) throw alreadyPaid();
      throw err;
    }
    return { txHash: result.txHash, desglose: result.desglose };
  } finally {
    if (lockKey) redemptionRefLocks.delete(lockKey);
  }
}
