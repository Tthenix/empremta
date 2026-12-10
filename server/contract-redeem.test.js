import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Address, Keypair, StrKey, authorizeInvocation, xdr } from '@stellar/stellar-sdk';
import { contractSplit, getContractPlatformBps, simulationErrorToAppError, verifySignedAuthEntry, withTimeout } from './routesContract.js';
import { splitRedemption } from './stellar.js';

const PASSPHRASE = 'Test SDF Network ; September 2015';
const CONTRACT_ID = StrKey.encodeContract(crypto.randomBytes(32));
const HUELLA_SAC = StrKey.encodeContract(crypto.randomBytes(32));
const USDC_SAC = StrKey.encodeContract(crypto.randomBytes(32));
const IDS = { routesContractId: CONTRACT_ID, huellaSacId: HUELLA_SAC, usdcSacId: USDC_SAC };

// --- paidStroops / contractSplit ---

test('ticket ARS 10.000: paid 64_285_714, contribution 3_214_285, fee 1_285_714', () => {
  const split = splitRedemption({ amountArs: '10000', merchantPctCentro: 5 });
  assert.equal(split.paidStroops, 64_285_714n);
  assert.equal(split.aporteStroops, 3_214_285n);
  const { contributionStroops, feeStroops } = contractSplit({
    paidStroops: split.paidStroops,
    contributionBps: 500,
    platformBps: 200
  });
  assert.equal(contributionStroops, 3_214_285n);
  assert.equal(feeStroops, 1_285_714n);
  // La contribution del contrato coincide con el aporte del modo clásico.
  assert.equal(contributionStroops, split.aporteStroops);
});

test('ticket en MAX_TICKET_ARS (50000): paidStroops y split por debajo del tope', () => {
  const split = splitRedemption({ amountArs: '50000', merchantPctCentro: 5 });
  // totalCents = 4_500_000 (10 % descuento tope ARS 2.000 no aplica: 10 % = 5.000 > 2.000 → tope)
  // descuento 10 % = 5000 → tope 2000 → totalCents = 4_800_000
  assert.equal(split.totalCents, 4_800_000n);
  // paid = 4_800_000 * 10^7 * 10^4 / (100 * 14_000_000) = 342_857_142
  assert.equal(split.paidStroops, 342_857_142n);
  const { contributionStroops, feeStroops } = contractSplit({
    paidStroops: split.paidStroops,
    contributionBps: 500,
    platformBps: 200
  });
  // 342_857_142 * 500/10_000 = 17_142_857.1 → floor
  assert.equal(contributionStroops, 17_142_857n);
  assert.equal(feeStroops, 6_857_142n);
});

// --- Mapa de errores del contrato ---

test('errores del contrato 1..10 mapean a AppError en español', () => {
  const cases = {
    4: ['ROUTE_UNAVAILABLE', 502],
    5: ['ROUTE_UNAVAILABLE', 502],
    6: ['INVALID_INPUT', 400],
    7: ['INVALID_INPUT', 400],
    9: ['ALREADY_PAID', 409]
  };
  for (const [code, [expected, status]] of Object.entries(cases)) {
    const err = simulationErrorToAppError(`contract:${CONTRACT_ID}, topics:[error, Error(Contract, #${code})]`, IDS);
    assert.equal(err.code, expected, `código ${code}`);
    assert.equal(err.status, status, `código ${code}`);
  }
  // Códigos admin/no esperados en el canje → CONTRACT_ERROR genérico.
  for (const code of [1, 2, 3, 8, 10]) {
    const err = simulationErrorToAppError(`contract:${CONTRACT_ID}, topics:[error, Error(Contract, #${code})]`, IDS);
    assert.equal(err.code, 'CONTRACT_ERROR', `código ${code}`);
    assert.equal(err.status, 502);
  }
});

test('error desconocido: mensaje genérico sin el diagnóstico crudo del RPC', () => {
  const raw = `HostError: Error(WasmVm, InvalidAction) contract:${CONTRACT_ID} event log: secret-looking diagnostics`;
  const err = simulationErrorToAppError(raw, IDS);
  assert.equal(err.code, 'CONTRACT_ERROR');
  assert.equal(err.status, 502);
  assert.equal(err.message, 'El contrato rechazó el canje. Probá de nuevo en unos minutos.');
  assert.ok(!err.message.includes(CONTRACT_ID));
});

test('error sin contrato atribuido se mapea como del contrato de rutas', () => {
  const err = simulationErrorToAppError('host error: Error(Contract, #9)', IDS);
  assert.equal(err.code, 'ALREADY_PAID');
});

test('fallo del SAC de HUELLA: trustline revocada → ACCOUNT_REVOKED', () => {
  const text = `contract:${HUELLA_SAC}, topics:[error, Error(Contract, #4)], data:["not authorized"]`;
  const err = simulationErrorToAppError(text, IDS);
  assert.equal(err.code, 'ACCOUNT_REVOKED');
  assert.equal(err.status, 403);
});

test('SAC BalanceDeauthorizedError (#11) escalado sin id de contrato: ACCOUNT_REVOKED', () => {
  // Texto real de simulateTransaction con la trustline HUELLA revocada (testnet).
  const text = 'HostError: Error(Contract, #11)';
  const err = simulationErrorToAppError(text, IDS);
  assert.equal(err.code, 'ACCOUNT_REVOKED');
  assert.equal(err.status, 403);
  assert.equal(err.message, 'Esta cuenta fue suspendida por el Centro de Veteranos');
});

test('SAC BalanceError (#10) escalado sin id de contrato: saldo insuficiente neutral', () => {
  // NoSuccessor=10 solo sale de activate_successor (admin), nunca de redeem.
  const err = simulationErrorToAppError('HostError: Error(Contract, #10)', IDS);
  assert.equal(err.code, 'INSUFFICIENT_BALANCE');
  assert.equal(err.status, 400);
  assert.equal(err.message, 'No hay saldo suficiente para completar el canje');
});

test('fallo del SAC de HUELLA: saldo insuficiente → INSUFFICIENT_BALANCE', () => {
  const text = `contract:${HUELLA_SAC}, topics:[error, Error(Contract, #10)], data:["balance is not sufficient"]`;
  const err = simulationErrorToAppError(text, IDS);
  assert.equal(err.code, 'INSUFFICIENT_BALANCE');
});

test('fallo del SAC de USDC: saldo del comercio → MERCHANT_NO_FUNDS', () => {
  const text = `contract:${USDC_SAC}, topics:[error, Error(Contract, #10)], data:["balance is not sufficient"]`;
  const err = simulationErrorToAppError(text, IDS);
  assert.equal(err.code, 'MERCHANT_NO_FUNDS');
});

// --- Verificación de la auth entry firmada ---

function redeemInvocation() {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(CONTRACT_ID).toScAddress(),
        functionName: 'redeem',
        args: []
      })
    ),
    subInvocations: []
  });
}

async function signEntry({ keypair, validUntil = 999_999, invocation = redeemInvocation() }) {
  return authorizeInvocation({
    signer: keypair,
    validUntilLedgerSeq: validUntil,
    invocation,
    networkPassphrase: PASSPHRASE,
    publicKey: keypair.publicKey()
  });
}

function pendingFor(keypair, validUntil) {
  return { visitor: keypair.publicKey(), validUntilLedger: validUntil, expiresAt: Date.now() + 60_000 };
}

test('entrada firmada con la clave del visitante: aceptada', async () => {
  const visitor = Keypair.random();
  const entry = await signEntry({ keypair: visitor });
  assert.doesNotThrow(() => verifySignedAuthEntry(entry, pendingFor(visitor, 999_999)));
});

test('entrada firmada con otra clave: INVALID_SIGNATURE', async () => {
  const visitor = Keypair.random();
  const entry = await signEntry({ keypair: visitor });
  assert.throws(
    () => verifySignedAuthEntry(entry, pendingFor(Keypair.random(), 999_999)),
    (err) => err.code === 'HASH_MISMATCH'
  );
});

test('args alterados tras firmar: la firma ya no verifica', async () => {
  const visitor = Keypair.random();
  const entry = await signEntry({ keypair: visitor });
  // Otra invocación raíz → distinto payload firmado.
  const tampered = new xdr.SorobanAuthorizationEntry({
    credentials: entry.credentials,
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(CONTRACT_ID).toScAddress(),
          functionName: 'redeem',
          args: [xdr.ScVal.scvString('otra-ruta')]
        })
      ),
      subInvocations: []
    })
  });
  assert.throws(
    () => verifySignedAuthEntry(tampered, pendingFor(visitor, 999_999)),
    (err) => err.code === 'INVALID_SIGNATURE'
  );
});

test('vencimiento distinto al construido: HASH_MISMATCH', async () => {
  const visitor = Keypair.random();
  const entry = await signEntry({ keypair: visitor, validUntil: 123_456 });
  assert.throws(
    () => verifySignedAuthEntry(entry, pendingFor(visitor, 999_999)),
    (err) => err.code === 'HASH_MISMATCH'
  );
});

test('pendiente vencido: HASH_MISMATCH', async () => {
  const visitor = Keypair.random();
  const entry = await signEntry({ keypair: visitor });
  const pending = { visitor: visitor.publicKey(), validUntilLedger: 999_999, expiresAt: Date.now() - 1 };
  assert.throws(
    () => verifySignedAuthEntry(entry, pending),
    (err) => err.code === 'HASH_MISMATCH'
  );
});

// --- Timeout de la lectura RPC en /api/config (fix del review PR 3) ---

test('withTimeout: la promesa lenta corta en el plazo', async () => {
  const started = Date.now();
  await assert.rejects(
    () => withTimeout(new Promise((resolve) => setTimeout(resolve, 10_000)), 30),
    /tardó demasiado/
  );
  assert.ok(Date.now() - started < 2000, 'no debería esperar la lectura completa');
});

test('withTimeout: la promesa rápida devuelve su valor', async () => {
  assert.equal(await withTimeout(Promise.resolve(42), 1000), 42);
});

test('getContractPlatformBps: RPC lento devuelve null sin colgar /api/config', async () => {
  const started = Date.now();
  const bps = await getContractPlatformBps({
    enabled: true,
    read: () => new Promise((resolve) => setTimeout(() => resolve({ contractConfig: { platform_bps: 200 } }), 10_000)),
    timeoutMs: 30
  });
  assert.equal(bps, null);
  assert.ok(Date.now() - started < 2000, 'la lectura lenta no debería bloquear');
});

test('getContractPlatformBps: lectura válida devuelve platform_bps', async () => {
  const bps = await getContractPlatformBps({
    enabled: true,
    read: async () => ({ contractConfig: { platform_bps: 200 } })
  });
  assert.equal(bps, 200);
});

test('getContractPlatformBps: lectura que falla devuelve null', async () => {
  const bps = await getContractPlatformBps({
    enabled: true,
    read: async () => { throw new Error('rpc caído'); }
  });
  assert.equal(bps, null);
});

test('getContractPlatformBps: sin contrato configurado devuelve null sin leer', async () => {
  let called = false;
  const bps = await getContractPlatformBps({
    enabled: false,
    read: async () => { called = true; return { contractConfig: { platform_bps: 200 } }; }
  });
  assert.equal(bps, null);
  assert.equal(called, false);
});
