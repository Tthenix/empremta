// node --test web/src/lib/authEntry.test.js — offline.
// Construye entradas reales con el SDK (misma forma que produce el backend en
// REDEEM_MODE=contract) y verifica inspección + firma local.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  Address,
  Keypair,
  StrKey,
  authorizeEntry,
  buildAuthorizationEntryPreimage,
  hash,
  inspectAuthEntry,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk'
import { decimalToStroops, inspectRedeemAuthEntry, signRedeemAuthEntry } from './authEntry.js'

const PASSPHRASE = 'Test SDF Network ; September 2015'
const visitor = Keypair.random()
const merchant = Keypair.random().publicKey()
const contractId = StrKey.encodeContract(crypto.randomBytes(32))
const huellaContractId = StrKey.encodeContract(crypto.randomBytes(32))
const ROUTE_ID = 'malvinas-mza'
const PAID = 64_285_714n
const BURN = 300_000_000n // 30 HUELLA en stroops
const REF = 'AB12CD34'
const VALID_UNTIL = 999_999

function redeemArgs({ routeId = ROUTE_ID, visitorArg = visitor.publicKey(), merchantArg = merchant, paidArg = PAID, ref = REF } = {}) {
  return [
    nativeToScVal(routeId, { type: 'string' }),
    new Address(visitorArg).toScVal(),
    new Address(merchantArg).toScVal(),
    nativeToScVal(paidArg, { type: 'i128' }),
    xdr.ScVal.scvBytes(new Uint8Array(Buffer.from(ref, 'ascii'))),
  ]
}

function contractCall({ contract, functionName, args, subs = [] }) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(),
        functionName,
        args,
      }),
    ),
    subInvocations: subs,
  })
}

function burnArgs({ from = visitor.publicKey(), amount = BURN } = {}) {
  return [new Address(from).toScVal(), nativeToScVal(amount, { type: 'i128' })]
}

// La sub-invocación que el contrato produce: burn(visitor, costo) en el SAC
// de HUELLA, sin nada colgando por debajo.
function burnInvocation({ contract = huellaContractId, functionName = 'burn', args = burnArgs(), subs = [] } = {}) {
  return contractCall({ contract, functionName, args, subs })
}

// Entrada sin firmar, igual que la que devuelve /api/redeem/build.
function buildEntry({ addressPub = visitor.publicKey(), contract = contractId, functionName = 'redeem', args = redeemArgs(), subs = [burnInvocation()], nonce = 1_234n } = {}) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(addressPub).toScAddress(),
        nonce: xdr.Int64(nonce),
        signatureExpirationLedger: VALID_UNTIL,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(contract).toScAddress(),
          functionName,
          args,
        }),
      ),
      subInvocations: subs,
    }),
  }).toXDR('base64')
}

const expected = {
  publicKey: visitor.publicKey(),
  contractId,
  routeId: ROUTE_ID,
  merchantPub: merchant,
  paidStroops: PAID,
  huellaContractId,
  huellaCost: BURN,
}

test('entrada válida: la inspección devuelve el resumen decodificado', () => {
  const summary = inspectRedeemAuthEntry(buildEntry(), expected)
  assert.equal(summary.routeId, ROUTE_ID)
  assert.equal(summary.visitor, visitor.publicKey())
  assert.equal(summary.merchant, merchant)
  assert.equal(summary.paidStroops, PAID)
  assert.equal(summary.contractId, contractId)
  assert.equal(summary.functionName, 'redeem')
  assert.equal(Buffer.from(summary.reference).toString('ascii'), REF)
})

test('firmar la entrada: la firma verifica contra el preimage', async () => {
  const entryXdr = buildEntry()
  inspectRedeemAuthEntry(entryXdr, expected)
  const signedB64 = await signRedeemAuthEntry(entryXdr, visitor, VALID_UNTIL, PASSPHRASE)
  const signed = xdr.SorobanAuthorizationEntry.fromXDR(signedB64, 'base64')
  const info = inspectAuthEntry(signed)
  assert.equal(info.signed, true)
  const payload = hash(buildAuthorizationEntryPreimage(signed, VALID_UNTIL, PASSPHRASE).toXdr())
  const pair = info.signers.find((s) => s.address === visitor.publicKey()).signatures[0]
  assert.equal(pair.publicKey, visitor.publicKey())
  assert.equal(Keypair.fromPublicKey(pair.publicKey).verify(payload, pair.signature), true)
  // authorizeEntry también firma directo (camino del smoke del PR 3).
  const again = await authorizeEntry(
    xdr.SorobanAuthorizationEntry.fromXDR(entryXdr, 'base64'),
    visitor,
    VALID_UNTIL,
    PASSPHRASE,
  )
  assert.equal(inspectAuthEntry(again).signed, true)
})

test('credenciales de otra cuenta: se niega a firmar', () => {
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ addressPub: Keypair.random().publicKey() }), expected),
    /otra cuenta/,
  )
})

test('otro contrato: se niega a firmar', () => {
  const other = StrKey.encodeContract(crypto.randomBytes(32))
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ contract: other }), expected),
    /no coincide/,
  )
})

test('otra función: se niega a firmar', () => {
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ functionName: 'donate' }), expected),
    /no coincide/,
  )
})

test('visitor arg distinto del publicKey: se niega a firmar', () => {
  const args = redeemArgs({ visitorArg: Keypair.random().publicKey() })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ args }), expected),
    /no coincide/,
  )
})

test('paid distinto del que muestra la pantalla: se niega a firmar', () => {
  const args = redeemArgs({ paidArg: PAID + 1n })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ args }), expected),
    /no coincide/,
  )
})

test('merchant distinto del que muestra la pantalla: se niega a firmar', () => {
  const args = redeemArgs({ merchantArg: Keypair.random().publicKey() })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ args }), expected),
    /no coincide/,
  )
})

test('otra ruta: se niega a firmar', () => {
  const args = redeemArgs({ routeId: 'ruta-2' })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ args }), expected),
    /no coincide/,
  )
})

test('sub-invocación extra (ej. transfer de USDC): se niega a firmar', () => {
  const usdcTransfer = contractCall({
    contract: StrKey.encodeContract(crypto.randomBytes(32)),
    functionName: 'transfer',
    args: [
      new Address(visitor.publicKey()).toScVal(),
      new Address(Keypair.random().publicKey()).toScVal(),
      nativeToScVal(1n, { type: 'i128' }),
    ],
  })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ subs: [burnInvocation(), usdcTransfer] }), expected),
    /no coincide/,
  )
})

test('burn en otro contrato: se niega a firmar', () => {
  const other = StrKey.encodeContract(crypto.randomBytes(32))
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ subs: [burnInvocation({ contract: other })] }), expected),
    /no coincide/,
  )
})

test('burn para otra cuenta: se niega a firmar', () => {
  const args = burnArgs({ from: Keypair.random().publicKey() })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ subs: [burnInvocation({ args })] }), expected),
    /no coincide/,
  )
})

test('burn por un monto distinto del esperado: se niega a firmar', () => {
  const args = burnArgs({ amount: BURN + 1n })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ subs: [burnInvocation({ args })] }), expected),
    /no coincide/,
  )
})

test('burn con sub-invocación anidada: se niega a firmar', () => {
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ subs: [burnInvocation({ subs: [burnInvocation()] })] }), expected),
    /no coincide/,
  )
})

test('sin el burn de HUELLA: se niega a firmar', () => {
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ subs: [] }), expected),
    /no coincide/,
  )
})

test('burn sin costo esperado: acepta ≤ 100 HUELLA, rechaza más', () => {
  const sinCosto = { ...expected, huellaCost: undefined }
  const summary = inspectRedeemAuthEntry(buildEntry(), sinCosto)
  assert.equal(summary.paidStroops, PAID)
  const args = burnArgs({ amount: 1_000_000_001n })
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry({ subs: [burnInvocation({ args })] }), sinCosto),
    /no coincide/,
  )
})

test('comercio que no se pudo resolver: se niega a firmar', () => {
  assert.throws(
    () => inspectRedeemAuthEntry(buildEntry(), { ...expected, merchantPub: undefined }),
    /no coincide/,
  )
})

test('XDR ilegible: se niega a firmar', () => {
  assert.throws(
    () => inspectRedeemAuthEntry('AAAAbasura', expected),
    /No se pudo leer/,
  )
})

test('decimalToStroops: BigInt exacto, sin floats', () => {
  assert.equal(decimalToStroops('6.4285714'), 64_285_714n)
  assert.equal(decimalToStroops('0.3214285'), 3_214_285n)
  assert.equal(decimalToStroops('5'), 50_000_000n)
  assert.throws(() => decimalToStroops('6.42857145'), /no coincide/)
})
