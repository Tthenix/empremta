// Tests del indexador de eventos (PRD §5.4): decodificación de ScVals reales
// construidos con el SDK, agregaciones con BigInt, insert idempotente y
// recuperación de cursor fuera de rango — todo contra db :memory: y RPC falso.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { Address, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  aggregateContractEvents,
  buildContractTransparency,
  decodeContractEvent,
  ensureEventsSchema,
  getEventsCursor,
  indexerEnabled,
  insertContractEvent,
  ledgerRangeError,
  pollEventsOnce,
  resolveStartLedger,
  setEventsCursor
} from './eventIndexer.js';

const CONTRACT_ID = StrKey.encodeContract(crypto.randomBytes(32));
const VISITOR = Keypair0();
const MERCHANT = Keypair0();
const BENEFICIARY = Keypair0();
const SUCCESSOR = Keypair0();

function Keypair0() {
  return StrKey.encodeEd25519PublicKey(crypto.randomBytes(32));
}

const MERCHANTS = [{ id: 'm1', nombre: 'Einstein Coffee Club', pub: MERCHANT }];

let seq = 0;
function eventId(ledger) {
  seq += 1;
  return `${String(ledger).padStart(10, '0')}-${String(seq).padStart(4, '0')}`;
}

// ScVal helpers con la misma codificación que el contrato: topics
// (symbol nombre, string route_id, …) y data map con claves symbol
// (contracts/empremta-routes/README.md §Events + test snapshots).
const symbolTopic = (name) => xdr.ScVal.scvSymbol(name);
const stringScVal = (value) => nativeToScVal(value, { type: 'string' });
const addressScVal = (pub) => new Address(pub).toScVal();
const i128ScVal = (value) => nativeToScVal(BigInt(value), { type: 'i128' });
const u32ScVal = (value) => nativeToScVal(value, { type: 'u32' });
const bytesScVal = (buf) => xdr.ScVal.scvBytes(buf);

function mapScVal(entries) {
  return xdr.ScVal.scvMap(Object.entries(entries).map(([key, val]) => (
    new xdr.ScMapEntry({ key: symbolTopic(key), val })
  )));
}

function makeRpcEvent({ topic, extraTopics = [], data = {}, ledger = 1000, txHash = 'a'.repeat(64), contractId = CONTRACT_ID }) {
  return {
    id: eventId(ledger),
    type: 'contract',
    ledger,
    ledgerClosedAt: '2026-12-09T12:00:00Z',
    transactionIndex: 0,
    operationIndex: 0,
    txHash,
    contractId,
    topic: [symbolTopic(topic), stringScVal('malvinas-mza'), ...extraTopics],
    value: mapScVal(data)
  };
}

function redeemEvent(overrides = {}) {
  return makeRpcEvent({
    topic: 'redeem',
    data: {
      visitor: addressScVal(VISITOR),
      merchant: addressScVal(MERCHANT),
      paid: i128ScVal(64_285_714),
      contribution: i128ScVal(3_214_285),
      fee: i128ScVal(1_285_714),
      beneficiary: addressScVal(BENEFICIARY),
      reference: bytesScVal(Buffer.from('TESTREF1', 'ascii'))
    },
    ...overrides
  });
}

function memoryDb() {
  const db = new Database(':memory:');
  ensureEventsSchema(db);
  return db;
}

// --- Decodificación por tipo de evento ---

test('decodifica redeem: topics, montos como string, reference en base64', () => {
  const decoded = decodeContractEvent(redeemEvent({ ledger: 1234, txHash: 'b'.repeat(64) }));
  assert.equal(decoded.topic, 'redeem');
  assert.equal(decoded.routeId, 'malvinas-mza');
  assert.equal(decoded.ledger, 1234);
  assert.equal(decoded.txHash, 'b'.repeat(64));
  assert.equal(decoded.contractId, CONTRACT_ID);
  assert.equal(decoded.data.visitor, VISITOR);
  assert.equal(decoded.data.merchant, MERCHANT);
  assert.equal(decoded.data.paid, '64285714');
  assert.equal(decoded.data.contribution, '3214285');
  assert.equal(decoded.data.fee, '1285714');
  assert.equal(decoded.data.beneficiary, BENEFICIARY);
  assert.equal(decoded.data.reference, Buffer.from('TESTREF1', 'ascii').toString('base64'));
});

test('decodifica beneficiary_set (sucesor presente) y successor_activated', () => {
  const set = decodeContractEvent(makeRpcEvent({
    topic: 'beneficiary_set',
    data: { beneficiary: addressScVal(BENEFICIARY), successor: addressScVal(SUCCESSOR) }
  }));
  assert.equal(set.topic, 'beneficiary_set');
  assert.equal(set.data.beneficiary, BENEFICIARY);
  assert.equal(set.data.successor, SUCCESSOR);

  const activated = decodeContractEvent(makeRpcEvent({
    topic: 'successor_activated',
    data: { beneficiary: addressScVal(SUCCESSOR) }
  }));
  assert.equal(activated.topic, 'successor_activated');
  assert.equal(activated.data.beneficiary, SUCCESSOR);
});

test('decodifica merchant_added (comercio en topic, mapa vacío)', () => {
  const decoded = decodeContractEvent(makeRpcEvent({
    topic: 'merchant_added',
    extraTopics: [addressScVal(MERCHANT)]
  }));
  assert.equal(decoded.topic, 'merchant_added');
  assert.equal(decoded.routeId, 'malvinas-mza');
  assert.deepEqual(decoded.data, {});
});

test('decodifica platform_set y max_paid_set sin route_id', () => {
  const platform = decodeContractEvent({
    ...makeRpcEvent({ topic: 'platform_set' }),
    topic: [symbolTopic('platform_set')],
    value: mapScVal({ platform: addressScVal(BENEFICIARY), platform_bps: u32ScVal(200) })
  });
  assert.equal(platform.routeId, null);
  assert.equal(platform.data.platform_bps, 200);
  const maxPaid = decodeContractEvent({
    ...makeRpcEvent({ topic: 'max_paid_set' }),
    topic: [symbolTopic('max_paid_set')],
    value: mapScVal({ max_paid: i128ScVal(400_000_000) })
  });
  assert.equal(maxPaid.data.max_paid, '400000000');
});

test('evento sin nombre en topics no se decodifica', () => {
  assert.equal(decodeContractEvent({ topic: [i128ScVal(5)], value: mapScVal({}) }), null);
  assert.equal(decodeContractEvent(null), null);
  assert.equal(decodeContractEvent({ type: 'diagnostic', topic: [symbolTopic('x')] }), null);
});

// --- Insert idempotente ---

test('insertar el mismo evento dos veces deja una sola fila', () => {
  const db = memoryDb();
  const decoded = decodeContractEvent(redeemEvent());
  assert.equal(insertContractEvent(db, decoded), 1);
  assert.equal(insertContractEvent(db, decoded), 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM contract_events').get().n, 1);
  db.close();
});

test('evento sin id del RPC genera id estable por contenido', () => {
  const db = memoryDb();
  const raw = redeemEvent();
  delete raw.id;
  const first = decodeContractEvent(raw);
  const second = decodeContractEvent(raw);
  assert.equal(first.id, second.id);
  assert.equal(insertContractEvent(db, first), 1);
  assert.equal(insertContractEvent(db, second), 0);
  db.close();
});

// --- Agregaciones con BigInt ---

test('agrega contribution/fee por ruta con el ejemplo del PRD (3_214_285 / 1_285_714)', () => {
  // Cada fila como la de la tabla: data serializada a JSON.
  const rows = [
    redeemEvent(),
    redeemEvent({ ledger: 1001, txHash: 'c'.repeat(64) })
  ].map((e) => rowOf(decodeContractEvent(e)));
  const agg = aggregateContractEvents(rows);
  assert.equal(agg.routes.length, 1);
  assert.equal(agg.routes[0].routeId, 'malvinas-mza');
  assert.equal(agg.routes[0].beneficiary, BENEFICIARY);
  assert.equal(agg.routes[0].redemptions, 2);
  // 3_214_285 * 2 = 6_428_570 stroops → 0.6428570 USDC
  assert.equal(agg.routes[0].totalContributionUsdc, '0.6428570');
  // 1_285_714 * 2 = 2_571_428 → 0.2571428 USDC
  assert.equal(agg.platformFeeUsdc, '0.2571428');
  assert.equal(agg.redemptions.length, 2);
  const r = agg.redemptions[0];
  assert.equal(r.merchantName, null); // sin comercios inyectados no resuelve nombre
  assert.equal(r.contributionUsdc, '0.3214285');
  assert.equal(r.feeUsdc, '0.1285714');
  assert.equal(r.paidUsdc, '6.4285714');
  assert.ok(r.visitor.includes('…'), 'visitor va acortado');
});

test('resuelve el nombre del comercio y suma historia de beneficiario', () => {
  const rows = [
    decodeContractEvent(makeRpcEvent({
      topic: 'beneficiary_set',
      ledger: 900,
      data: { beneficiary: addressScVal(BENEFICIARY), successor: addressScVal(SUCCESSOR) }
    })),
    decodeContractEvent(makeRpcEvent({
      topic: 'successor_activated',
      ledger: 950,
      data: { beneficiary: addressScVal(SUCCESSOR) }
    })),
    decodeContractEvent(redeemEvent({ ledger: 1000 }))
  ].map(rowOf);
  const agg = aggregateContractEvents(rows, { merchants: MERCHANTS });
  assert.equal(agg.beneficiaryChanges.length, 2);
  // más nuevo primero
  assert.equal(agg.beneficiaryChanges[0].type, 'successor_activated');
  assert.equal(agg.beneficiaryChanges[0].beneficiary, SUCCESSOR);
  assert.equal(agg.beneficiaryChanges[1].type, 'beneficiary_set');
  assert.equal(agg.beneficiaryChanges[1].successor, SUCCESSOR);
  // El beneficiario vigente de la ruta es el del último evento, aunque el
  // canje haya quedado registrado con el beneficiario anterior.
  assert.equal(agg.routes[0].beneficiary, SUCCESSOR);
  assert.equal(agg.redemptions[0].merchantName, 'Einstein Coffee Club');
});

test('sin eventos devuelve bloque vacío', () => {
  const agg = aggregateContractEvents([], { merchants: MERCHANTS });
  assert.deepEqual(agg.routes, []);
  assert.equal(agg.platformFeeUsdc, '0.0000000');
  assert.deepEqual(agg.redemptions, []);
  assert.deepEqual(agg.beneficiaryChanges, []);
});

// --- Poller con RPC falso ---

function fakeRpc({ pages = [], oldestLedger = null, latestLedger = 5000 } = {}) {
  const calls = [];
  return {
    calls,
    async getEvents(request) {
      calls.push(request);
      for (const page of pages) {
        const match = (page.startLedger !== undefined && page.startLedger === request.startLedger)
          || (page.cursor !== undefined && page.cursor === request.cursor);
        if (match) {
          const result = typeof page.response === 'function' ? page.response(request) : page.response;
          if (result instanceof Error) throw result;
          return {
            events: result.events || [],
            latestLedger: result.latestLedger ?? latestLedger,
            oldestLedger: result.oldestLedger ?? oldestLedger ?? 900,
            cursor: result.cursor ?? null
          };
        }
      }
      throw new Error(`getEvents sin página: ${JSON.stringify(request)}`);
    },
    async getLatestLedger() {
      return { sequence: latestLedger };
    }
  };
}

function rowOf(decoded) {
  return { ...decoded, data: JSON.stringify(decoded.data) };
}

test('pollEventsOnce indexa desde resolveStartLedger y guarda cursor', async () => {
  const db = memoryDb();
  const ev = redeemEvent({ ledger: 950 });
  const rpc = fakeRpc({
    pages: [
      { startLedger: 1, response: { events: [], oldestLedger: 950 } },
      { startLedger: 950, response: { events: [ev], cursor: 'CURSOR-1' } }
    ]
  });
  const result = await pollEventsOnce({ rpcServer: rpc, db, contractId: CONTRACT_ID, limit: 200 });
  assert.equal(result.processed, 1);
  assert.equal(result.latestLedger, 5000);
  assert.deepEqual(getEventsCursor(db), { cursor: 'CURSOR-1', ledger: 5000 });
  db.close();
});

test('pollEventsOnce pagina hasta quedar al día y la siguiente pasada sigue por cursor', async () => {
  const db = memoryDb();
  setEventsCursor(db, { cursor: 'C0', ledger: 1000 });
  const rpc = fakeRpc({
    pages: [
      { cursor: 'C0', response: { events: [redeemEvent({ ledger: 1001 })], cursor: 'C1' } },
      { cursor: 'C1', response: { events: [redeemEvent({ ledger: 1002, txHash: 'd'.repeat(64) })], cursor: 'C2' } },
      { cursor: 'C2', response: { events: [], cursor: 'C2' } }
    ]
  });
  // limit=1 obliga a paginar: cada página llena dispara el siguiente request por cursor.
  const result = await pollEventsOnce({ rpcServer: rpc, db, contractId: CONTRACT_ID, limit: 1 });
  assert.equal(result.processed, 2);
  assert.deepEqual(getEventsCursor(db), { cursor: 'C2', ledger: 5000 });
  assert.equal(db.prepare('SELECT count(*) AS n FROM contract_events').get().n, 2);
  db.close();
});

test('página vacía a mitad de rango sigue paginando hasta el ledger más reciente', async () => {
  // El RPC acota los ledgers escaneados por llamada: una página sin matches
  // con cursor < latestLedger todavía no está "al día" (bug real: se
  // almacenaba un cursor intermedio y no se indexaba nada).
  const midCursor = `${String(4000n << 32n).padStart(19, '0')}-4294967295`;
  const endCursor = `${String(5000n << 32n).padStart(19, '0')}-4294967295`;
  const db = memoryDb();
  setEventsCursor(db, { cursor: 'C0', ledger: 3000 });
  const rpc = fakeRpc({
    latestLedger: 5000,
    pages: [
      { cursor: 'C0', response: { events: [], cursor: midCursor, latestLedger: 5000 } },
      { cursor: midCursor, response: { events: [redeemEvent({ ledger: 4500 })], cursor: endCursor, latestLedger: 5000 } }
    ]
  });
  const result = await pollEventsOnce({ rpcServer: rpc, db, contractId: CONTRACT_ID, limit: 200 });
  assert.equal(result.processed, 1);
  assert.deepEqual(getEventsCursor(db), { cursor: endCursor, ledger: 5000 });
  db.close();
});

test('cursor fuera de la ventana de retención reinicia desde el ledger más viejo', async () => {
  const db = memoryDb();
  setEventsCursor(db, { cursor: 'OLD', ledger: 100 });
  const ev = redeemEvent({ ledger: 3000 });
  const warnings = [];
  const rpc = fakeRpc({
    pages: [
      {
        cursor: 'OLD',
        response: new Error('startLedger must be within the ledger range: 3,000-9,999')
      },
      { startLedger: 3000, response: { events: [ev], cursor: 'NEW' } }
    ]
  });
  const result = await pollEventsOnce({
    rpcServer: rpc,
    db,
    contractId: CONTRACT_ID,
    limit: 200,
    warn: (msg) => warnings.push(msg)
  });
  assert.equal(result.restarted, true);
  assert.equal(result.processed, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /retención/);
  // El cursor viejo se descartó y quedó el nuevo.
  assert.deepEqual(getEventsCursor(db), { cursor: 'NEW', ledger: 5000 });
  assert.equal(db.prepare('SELECT count(*) AS n FROM contract_events').get().n, 1);
  db.close();
});

test('error de RPC no relacionado con el rango se propaga (retry con backoff)', async () => {
  const db = memoryDb();
  const rpc = fakeRpc({
    pages: [{ startLedger: 1, response: new Error('startLedger must be within the ledger range: 800-900') },
            { startLedger: 800, response: new Error('connection reset') }]
  });
  await assert.rejects(
    pollEventsOnce({ rpcServer: rpc, db, contractId: CONTRACT_ID, warn: () => {} }),
    /connection reset/
  );
  db.close();
});

test('resolveStartLedger usa EVENTS_START_LEDGER implícito vía override', async () => {
  const rpc = fakeRpc({ pages: [] });
  assert.equal(await resolveStartLedger(rpc, CONTRACT_ID, 7777), 7777);
});

test('ledgerRangeError parsea rangos con coma y detecta no-rango', () => {
  assert.deepEqual(
    ledgerRangeError(new Error('startLedger must be within the ledger range: 2,999,001-3,000,000')),
    { oldest: 2999001, latest: 3000000 }
  );
  assert.equal(ledgerRangeError(new Error('connection reset')), null);
});

// --- Bloque contract del endpoint ---

test('buildContractTransparency arma el bloque con source db-fallback sin indexador corriendo', () => {
  const db = memoryDb();
  insertContractEvent(db, decodeContractEvent(redeemEvent()));
  const block = buildContractTransparency(db, { merchants: MERCHANTS, contractId: CONTRACT_ID });
  assert.equal(block.contractId, CONTRACT_ID);
  assert.match(block.contractUrl, /\/contract\//);
  assert.equal(block.source, 'db-fallback');
  assert.equal(block.lastIndexedLedger, 1000);
  assert.equal(block.routes[0].totalContributionUsdc, '0.3214285');
  assert.equal(block.platformFeeUsdc, '0.1285714');
  assert.equal(block.redemptions[0].merchantName, 'Einstein Coffee Club');
  db.close();
});

test('buildContractTransparency devuelve null sin contractId', () => {
  const db = memoryDb();
  assert.equal(buildContractTransparency(db, { contractId: null }), null);
  db.close();
});

test('indexerEnabled: contrato o contract id configurado', () => {
  assert.equal(indexerEnabled({ redeemMode: 'contract', routesContractId: null }), true);
  assert.equal(indexerEnabled({ redeemMode: 'classic', routesContractId: 'C123' }), true);
  assert.equal(indexerEnabled({ redeemMode: 'classic', routesContractId: null }), false);
});
