// Tests de submitMerchantRedemption (fix del review PR 3): cuando el build
// pendiente no existe — consumido, vencido o entrada/XDR alterado — el submit
// responde HASH_MISMATCH "Este canje venció o ya se usó. ..." en ambos modos,
// no INVALID_INPUT "El comercio no existe".
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Address, Keypair, StrKey, authorizeInvocation, xdr } from '@stellar/stellar-sdk';
import { submitMerchantRedemption } from './redemptions.js';
import { peekContractBuildMeta } from './routesContract.js';

const HASH_MESSAGE = 'Este canje venció o ya se usó. Pedile al comercio un canje nuevo.';

function assertHashMismatch(err) {
  assert.equal(err.code, 'HASH_MISMATCH');
  assert.equal(err.message, HASH_MESSAGE);
  assert.equal(err.status, 400);
  return true;
}

test('submit clásico con XDR basura: HASH_MISMATCH', async () => {
  await assert.rejects(() => submitMerchantRedemption({ signedXdr: 'AAAAbasura' }), assertHashMismatch);
});

test('submit clásico sin cuerpo: HASH_MISMATCH', async () => {
  await assert.rejects(() => submitMerchantRedemption({}), assertHashMismatch);
  await assert.rejects(() => submitMerchantRedemption(null), assertHashMismatch);
});

// Una entrada de autorización bien formada pero que no corresponde a ningún
// build pendiente tampoco encuentra meta: el submit cae en el mismo
// HASH_MISMATCH por la rama compartida (modo contrato).
test('entrada de autorización sin pendiente no encuentra meta', async () => {
  const kp = Keypair.random();
  const contractId = StrKey.encodeContract(crypto.randomBytes(32));
  const invocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contractId).toScAddress(),
        functionName: 'redeem',
        args: []
      })
    ),
    subInvocations: []
  });
  const entry = await authorizeInvocation({
    signer: kp,
    validUntilLedgerSeq: 999_999,
    invocation,
    networkPassphrase: 'Test SDF Network ; September 2015',
    publicKey: kp.publicKey()
  });
  assert.equal(peekContractBuildMeta(entry.toXDR('base64')), null);
  assert.equal(peekContractBuildMeta('AAAAbasura'), null);
});
