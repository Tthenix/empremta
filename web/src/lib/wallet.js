import { Keypair, TransactionBuilder, Networks } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { inspectRedeemAuthEntry, signRedeemAuthEntry } from './authEntry.js'

const STORAGE_KEY = 'rmm_secret'

let memorySecret = null
let storageWarned = false

function warnStorageOnce() {
  if (storageWarned) return
  storageWarned = true
  console.warn(
    'No se pudo usar localStorage (modo privado?). La clave queda solo en memoria de esta sesión.',
  )
}

export function getOrCreateKeypair() {
  let secret = null
  try {
    secret = localStorage.getItem(STORAGE_KEY)
  } catch {
    warnStorageOnce()
    secret = memorySecret
  }

  if (!secret) {
    const kp = Keypair.random()
    secret = kp.secret()
    try {
      localStorage.setItem(STORAGE_KEY, secret)
    } catch {
      warnStorageOnce()
      memorySecret = secret
    }
    return kp
  }

  memorySecret = secret
  return Keypair.fromSecret(secret)
}

export function getPublicKey() {
  return getOrCreateKeypair().publicKey()
}

export function getSecretForBackup() {
  try {
    return localStorage.getItem(STORAGE_KEY) || memorySecret
  } catch {
    return memorySecret
  }
}

/** Reemplaza la clave de este navegador por una respaldada. Tira error si no es una clave válida. */
export function importSecret(input) {
  const secret = String(input || '').replace(/\s+/g, '').toUpperCase()
  const kp = Keypair.fromSecret(secret)
  try {
    localStorage.setItem(STORAGE_KEY, secret)
  } catch {
    warnStorageOnce()
  }
  memorySecret = secret
  return kp.publicKey()
}

/** Sign visit message: visita:${stopId}:${ts} → base64 */
export function signVisit(stopId, ts) {
  const kp = getOrCreateKeypair()
  const msg = Buffer.from(`visita:${stopId}:${ts}`, 'utf8')
  return Buffer.from(kp.sign(msg)).toString('base64')
}

export function signXdr(xdr, networkPassphrase = Networks.TESTNET) {
  const kp = getOrCreateKeypair()
  const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase || Networks.TESTNET)
  tx.sign(kp)
  return tx.toXDR()
}

/**
 * Firma la SorobanAuthorizationEntry del canje por contrato (PRD §6).
 * Antes de firmar verifica contra `expected` ({ contractId, routeId,
 * merchantPub?, paidStroops? }) que la entrada es exactamente lo que muestra
 * la pantalla; si no coincide, tira y no firma. La secreta no sale del
 * navegador.
 */
export async function signAuthEntry(authEntryXdr, validUntilLedger, networkPassphrase, expected = {}) {
  const kp = getOrCreateKeypair()
  inspectRedeemAuthEntry(authEntryXdr, { publicKey: kp.publicKey(), ...expected })
  return signRedeemAuthEntry(authEntryXdr, kp, validUntilLedger, networkPassphrase || Networks.TESTNET)
}

export { Networks }
