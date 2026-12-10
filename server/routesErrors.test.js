import test from 'node:test';
import assert from 'node:assert/strict';
import { contractErrorFromMessage, describeContractError } from './routesErrors.js';

test('error 11 NoPendingAdmin tiene mensaje en español', () => {
  const parsed = contractErrorFromMessage('HostError: Error(Contract, #11)');
  assert.equal(parsed.code, 11);
  assert.match(parsed.message, /admin pendiente/);
  assert.match(describeContractError(new Error('Error(Contract, #11)')), /\(código 11\)$/);
});
