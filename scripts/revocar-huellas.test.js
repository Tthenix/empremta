import test from 'node:test';
import assert from 'node:assert/strict';
import { revocarNetwork } from './revocar-huellas.js';

test('revocar en mainnet sin CONFIRM_MAINNET lanza', () => {
  assert.throws(() => revocarNetwork({ STELLAR_NETWORK: 'mainnet' }), /CONFIRM_MAINNET=yes-i-know/);
});

test('revocar en testnet conserva el explorer de testnet', () => {
  assert.equal(revocarNetwork({}).explorerTx, 'https://stellar.expert/explorer/testnet/tx/');
});

test('revocar en mainnet confirmado usa el explorer público', () => {
  const net = revocarNetwork({
    STELLAR_NETWORK: 'mainnet',
    CONFIRM_MAINNET: 'yes-i-know',
    HORIZON_URL: 'https://horizon.example.com',
    SOROBAN_RPC_URL: 'https://rpc.example.com'
  });
  assert.equal(net.network, 'mainnet');
  assert.equal(net.explorerTx, 'https://stellar.expert/explorer/public/tx/');
});
