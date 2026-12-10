import test from 'node:test';
import assert from 'node:assert/strict';
import { pickAdminSource } from './soroban-admin.js';

const LOCAL = 'GLOCALISSUER';
const MULTISIG = 'GMULTISIG';
const OTHER = 'GOTHERSOURCE';

test('sin --xdr-out y admin on-chain == ISSUER local: firma local', () => {
  assert.deepEqual(
    pickAdminSource({ onChainAdmin: LOCAL, localPub: LOCAL, xdrOut: false }),
    { sourcePub: LOCAL, mode: 'local' }
  );
});

test('sin --xdr-out y admin on-chain != ISSUER local: rechaza con mensaje claro', () => {
  assert.throws(
    () => pickAdminSource({ onChainAdmin: MULTISIG, localPub: LOCAL, xdrOut: false }),
    /no es la cuenta local.*--xdr-out/s
  );
});

test('--xdr-out: la cuenta fuente es el admin on-chain', () => {
  assert.deepEqual(
    pickAdminSource({ onChainAdmin: MULTISIG, localPub: LOCAL, xdrOut: true }),
    { sourcePub: MULTISIG, mode: 'xdr' }
  );
});

test('--xdr-out --source <G...> pisa la cuenta fuente', () => {
  assert.deepEqual(
    pickAdminSource({ onChainAdmin: MULTISIG, localPub: LOCAL, xdrOut: true, sourceFlag: OTHER }),
    { sourcePub: OTHER, mode: 'xdr' }
  );
});

test('--source sin --xdr-out es rechazado', () => {
  assert.throws(
    () => pickAdminSource({ onChainAdmin: LOCAL, localPub: LOCAL, xdrOut: false, sourceFlag: OTHER }),
    /--source solo aplica con --xdr-out/
  );
});
