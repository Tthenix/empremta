// Tests offline del bloque onChain de /api/transparencia. Verificado contra
// testnet: los aportes en modo contrato NO llegan a /payments como `payment`
// sino como `invoke_host_function` con el movimiento de USDC dentro de
// `asset_balance_changes`. Se cuentan pagos clásicos y esas transferencias al
// CENTRO; la fee a la plataforma y los burns de HUELLA nunca.
import test from 'node:test';
import assert from 'node:assert/strict';
import { config } from './config.js';
import { decimalToStroopsUnchecked, fmtStroops } from './money.js';
import { USDC } from './stellar.js';
import { centroIncomingItems } from './transparency.js';

const CENTRO = config.centroPub;
const MERCHANT = 'GCTJPXLNTY5JCO4JV6PN22YOZJOWXQ2ZD7FWCHDXSEBADWSY2EHQ7FSN';
const PLATFORM = 'GDQQNWF6DYENBK3SWE4BFTCNIMXQXDL4LKDB33X55Q2F2VGJRNIXKJ4T';
const VISITOR = 'GACOXQCB5X5R6LZJQWXG7FS7M2PJXJFGHGPNSYQD4QLZGYW4XSFBCRJA';
const OTHER_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

function classicPayment(amount = '0.1125000', overrides = {}) {
  return {
    type: 'payment',
    transaction_hash: 'a'.repeat(64),
    created_at: '2026-12-08T12:00:00Z',
    from: VISITOR,
    to: CENTRO,
    asset_type: 'credit_alphanum4',
    asset_code: USDC.code,
    asset_issuer: USDC.issuer,
    amount,
    ...overrides
  };
}

// Registro real de testnet (tx cc228a0a…): un canje en modo contrato.
const CONTRACT_REDEEM = {
  type: 'invoke_host_function',
  transaction_hash: 'cc228a0a' + '0'.repeat(56),
  created_at: '2026-12-09T10:00:00Z',
  asset_balance_changes: [
    { asset_type: 'credit_alphanum12', asset_code: 'HUELLA', type: 'burn', from: VISITOR, amount: '30.0000000' },
    { asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer, type: 'transfer', from: MERCHANT, to: CENTRO, amount: '0.3214285' },
    { asset_type: 'credit_alphanum4', asset_code: USDC.code, asset_issuer: USDC.issuer, type: 'transfer', from: MERCHANT, to: PLATFORM, amount: '0.1285714' }
  ]
};

test('pago clásico en USDC al centro produce un item', () => {
  const items = centroIncomingItems(classicPayment('0.1125000'));
  assert.equal(items.length, 1);
  assert.equal(items[0].txHash, 'a'.repeat(64));
  assert.equal(items[0].amount, '0.1125000');
  assert.equal(items[0].from, VISITOR);
  assert.equal(items[0].createdAt, Date.parse('2026-12-08T12:00:00Z'));
});

test('pago clásico a otra cuenta o en otro asset no cuenta', () => {
  assert.equal(centroIncomingItems(classicPayment('1', { to: MERCHANT })).length, 0);
  assert.equal(centroIncomingItems(classicPayment('1', { asset_issuer: OTHER_ISSUER })).length, 0);
  assert.equal(centroIncomingItems(classicPayment('1', { asset_code: 'HUELLA' })).length, 0);
});

test('transferencia del contrato al centro se cuenta (invoke_host_function)', () => {
  const items = centroIncomingItems(CONTRACT_REDEEM);
  assert.equal(items.length, 1);
  assert.equal(items[0].txHash, CONTRACT_REDEEM.transaction_hash);
  assert.equal(items[0].amount, '0.3214285');
  assert.equal(items[0].from, MERCHANT);
  assert.equal(items[0].createdAt, Date.parse('2026-12-09T10:00:00Z'));
});

test('la fee a la plataforma y el burn de HUELLA no se cuentan', () => {
  const record = {
    ...CONTRACT_REDEEM,
    asset_balance_changes: CONTRACT_REDEEM.asset_balance_changes.filter(
      (change) => change.to !== CENTRO
    )
  };
  assert.equal(centroIncomingItems(record).length, 0);
});

test('otro asset transferido al centro dentro de la invocación no cuenta', () => {
  const record = {
    type: 'invoke_host_function',
    transaction_hash: 'b'.repeat(64),
    created_at: '2026-12-09T11:00:00Z',
    asset_balance_changes: [
      { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: OTHER_ISSUER, type: 'transfer', from: MERCHANT, to: CENTRO, amount: '5.0000000' },
      { asset_type: 'credit_alphanum12', asset_code: 'HUELLA', type: 'transfer', from: MERCHANT, to: CENTRO, amount: '30.0000000' }
    ]
  };
  assert.equal(centroIncomingItems(record).length, 0);
});

test('invocación sin asset_balance_changes no produce items', () => {
  assert.equal(centroIncomingItems({
    type: 'invoke_host_function',
    transaction_hash: 'c'.repeat(64),
    created_at: '2026-12-09T12:00:00Z'
  }).length, 0);
});

test('página mixta: total = pagos clásicos + aportes del contrato al centro', () => {
  const secondContractRedeem = {
    ...CONTRACT_REDEEM,
    transaction_hash: 'd'.repeat(64)
  };
  const records = [classicPayment('1.0000000'), CONTRACT_REDEEM, secondContractRedeem];
  const lista = records.flatMap(centroIncomingItems);
  assert.equal(lista.length, 3); // 1 pago clásico + 1 transferencia al centro por canje
  const total = lista.reduce((sum, item) => sum + decimalToStroopsUnchecked(item.amount), 0n);
  assert.equal(fmtStroops(total), '1.6428570'); // 1 + 0.3214285 + 0.3214285
});
