// Decodifica, valida y firma la SorobanAuthorizationEntry del canje por
// contrato (REDEEM_MODE=contract, PRD-SOROBAN-RUTAS §6). Módulo puro: no toca
// localStorage ni la clave del navegador — el llamador pasa el keypair.
// Regla de seguridad: el visitante nunca firma una autorización distinta de
// lo que muestra la pantalla; cualquier diferencia tira error en español.

import { Address, authorizeEntry, inspectAuthEntry, scValToNative, xdr } from '@stellar/stellar-sdk'

const ERR_ILEGIBLE = 'No se pudo leer la autorización del canje. Pedile al comercio un canje nuevo.'
const ERR_OTRA_CUENTA = 'Esta autorización es para otra cuenta. Pedile al comercio un canje nuevo.'
const ERR_DISTINTA = 'La autorización no coincide con el canje que ves en pantalla. No la firmes: pedile al comercio un canje nuevo.'

function mismatch() {
  throw new Error(ERR_DISTINTA)
}

/**
 * "6.4285714" → 64285714n. Stroops (7 decimales) con BigInt, sin floats
 * (PRD §10.7). Tira si el formato no es un decimal válido.
 */
export function decimalToStroops(amount) {
  const text = String(amount).trim()
  if (!/^\d+(\.\d{1,7})?$/.test(text)) throw new Error(ERR_DISTINTA)
  const [whole, fraction = ''] = text.split('.')
  return BigInt(whole) * 10_000_000n + BigInt((fraction + '0000000').slice(0, 7))
}

/**
 * Decodifica la entrada XDR (base64) y se niega a firmarla — tira un error
 * en español — salvo que:
 * - las credenciales sean de dirección para `publicKey`;
 * - la invocación raíz sea la llamada `redeem` del contrato `contractId`;
 * - los args sean (routeId string, visitor == publicKey, merchant, paid i128,
 *   reference bytes de 8);
 * - y, cuando vienen dados, `merchantPub`/`paidStroops` coincidan con lo que
 *   muestra la pantalla.
 * Devuelve el resumen decodificado { routeId, visitor, merchant, paidStroops,
 * reference, contractId }.
 */
export function inspectRedeemAuthEntry(entryXdr, { publicKey, contractId, routeId, merchantPub, paidStroops } = {}) {
  let entry
  try {
    entry = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, 'base64')
  } catch {
    throw new Error(ERR_ILEGIBLE)
  }

  const info = inspectAuthEntry(entry)
  if (info.credentialType === 'sourceAccount' || !info.address) throw new Error(ERR_ILEGIBLE)
  if (info.address !== publicKey) throw new Error(ERR_OTRA_CUENTA)

  const fn = entry.rootInvocation?.function
  if (fn?.type !== 'sorobanAuthorizedFunctionTypeContractFn') mismatch()
  const call = fn.contractFn
  if (Address.fromScAddress(call.contractAddress).toString() !== contractId) mismatch()
  if (String(call.functionName) !== 'redeem') mismatch()

  let args
  try {
    args = (call.args || []).map((arg) => scValToNative(arg))
  } catch {
    mismatch()
  }
  const [routeArg, visitorArg, merchantArg, paidArg, referenceArg] = args
  if (args.length !== 5) mismatch()
  if (routeArg !== routeId) mismatch()
  if (visitorArg !== publicKey) mismatch()
  if (typeof merchantArg !== 'string' || (merchantPub != null && merchantArg !== merchantPub)) mismatch()
  if (paidStroops != null ? paidArg !== BigInt(paidStroops) : typeof paidArg !== 'bigint') mismatch()
  if (!(referenceArg instanceof Uint8Array) || referenceArg.length !== 8) mismatch()

  return {
    contractId,
    functionName: 'redeem',
    routeId: routeArg,
    visitor: visitorArg,
    merchant: merchantArg,
    paidStroops: paidArg,
    reference: referenceArg,
  }
}

/**
 * Firma la entrada con `authorizeEntry` del SDK y devuelve el XDR en base64.
 * No valida: el llamador debe pasar antes por inspectRedeemAuthEntry.
 */
export async function signRedeemAuthEntry(entryXdr, keypair, validUntilLedger, networkPassphrase) {
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, 'base64')
  const signed = await authorizeEntry(entry, keypair, validUntilLedger, networkPassphrase)
  return signed.toXDR('base64')
}
