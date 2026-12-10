// Indexador de eventos del contrato empremta-routes (PRD-SOROBAN-RUTAS §5.4).
// El RPC público solo retiene eventos por unos días, así que un poller lee
// `getEvents` del contrato cada EVENTS_POLL_MS (default ~30 s) y los persiste
// en SQLite (tabla contract_events + cursor) para que /api/transparencia pueda
// responder aunque el RPC deje de servir esos ledgers. La decodificación de
// ScVals y las agregaciones son funciones puras testeadas en
// server/eventIndexer.test.js.

import crypto from 'node:crypto';
import { scValToNative } from '@stellar/stellar-sdk';
import { config } from './config.js';
import { fmtStroops } from './money.js';
import { createRpcServer } from './soroban.js';

const NET = {
  network: config.network,
  passphrase: config.networkPassphrase,
  rpcUrl: config.rpcUrl,
  explorerBase: config.explorerBase
};

export const EVENTS_POLL_MS = config.eventsPollMs;
export const EVENTS_START_LEDGER = config.eventsStartLedger;

const PAGE_LIMIT = 200;
const MAX_PAGES_PER_TICK = 100;
const BACKOFF_MAX_MS = 5 * 60_000;
// Máximo de canjes / cambios de beneficiario que devuelve el bloque contract.
export const MAX_LISTED_EVENTS = 25;

// Esquema aditivo (PRD §5.4): dos tablas nuevas, nada existente se altera.
// `data` guarda el mapa ScVal ya decodificado a JSON con montos como string.
export const EVENTS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS contract_events (
  id TEXT PRIMARY KEY,
  ledger INTEGER,
  ledger_closed_at TEXT,
  tx_hash TEXT,
  contract_id TEXT,
  topic TEXT,
  route_id TEXT,
  data TEXT,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS contract_events_ledger ON contract_events(ledger);
CREATE TABLE IF NOT EXISTS contract_events_cursor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cursor TEXT,
  ledger INTEGER,
  updated_at INTEGER
);
`;

const status = {
  running: false,
  lastOkAt: null,
  lastErrorAt: null,
  lastError: null,
  lastIndexedLedger: null
};

// ---------------------------------------------------------------------------
// Persistencia (db inyectada: la compartida en producción, :memory: en tests)
// ---------------------------------------------------------------------------

export function ensureEventsSchema(db) {
  db.exec(EVENTS_SCHEMA_SQL);
}

export function insertContractEvent(db, event) {
  return db.prepare(`INSERT OR IGNORE INTO contract_events (
      id, ledger, ledger_closed_at, tx_hash, contract_id, topic, route_id, data, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    event.id,
    event.ledger,
    event.ledgerClosedAt,
    event.txHash,
    event.contractId,
    event.topic,
    event.routeId,
    JSON.stringify(event.data || {}),
    Date.now()
  ).changes;
}

export function listContractEvents(db) {
  return db.prepare(`SELECT id, ledger, ledger_closed_at AS ledgerClosedAt, tx_hash AS txHash,
      contract_id AS contractId, topic, route_id AS routeId, data, created_at AS createdAt
    FROM contract_events ORDER BY ledger ASC, rowid ASC`).all();
}

export function lastIndexedLedger(db) {
  return db.prepare('SELECT MAX(ledger) AS ledger FROM contract_events').get()?.ledger ?? null;
}

export function getEventsCursor(db) {
  return db.prepare('SELECT cursor, ledger FROM contract_events_cursor WHERE id = 1').get() || null;
}

export function setEventsCursor(db, { cursor, ledger }) {
  db.prepare(`INSERT INTO contract_events_cursor (id, cursor, ledger, updated_at)
    VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET cursor = excluded.cursor, ledger = excluded.ledger,
      updated_at = excluded.updated_at`)
    .run(cursor ?? null, ledger ?? null, Date.now());
}

export function resetEventsCursor(db) {
  db.prepare('DELETE FROM contract_events_cursor WHERE id = 1').run();
}

// ---------------------------------------------------------------------------
// Decodificación ScVal → fila
// ---------------------------------------------------------------------------

// scValToNative devuelve BigInt para i128/u128 y Uint8Array para bytes; para el
// JSON estable los montos quedan como string y los bytes como base64.
function normalizeValue(value) {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return Buffer.from(value).toString('base64');
  }
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalizeValue(item)])
    );
  }
  return value ?? null;
}

function contractIdString(contractId) {
  if (!contractId) return null;
  if (typeof contractId === 'string') return contractId;
  if (typeof contractId.contractId === 'function') return contractId.contractId();
  return String(contractId);
}

// Id estable cuando el RPC no trae `id`: ledger + txHash + hash del contenido
// del evento (determinístico, así la inserción sigue siendo idempotente).
function fallbackEventId(rpcEvent) {
  const topics = (rpcEvent.topic || [])
    .map((topic) => topic?.toXDR?.('base64') || String(topic))
    .join(',');
  const digest = crypto.createHash('sha256')
    .update(String(rpcEvent.ledger ?? ''))
    .update('|').update(String(rpcEvent.txHash ?? ''))
    .update('|').update(topics)
    .update('|').update(rpcEvent.value?.toXDR?.('base64') || '')
    .digest('hex').slice(0, 24);
  return `${rpcEvent.ledger ?? 0}:${rpcEvent.txHash ?? 'unknown'}:${digest}`;
}

// EventResponse del RPC → fila de contract_events (o null si no es decodable).
// Topics según contracts/empremta-routes/README.md: [nombre, route_id, ...];
// la data es un mapa ScVal con los campos del evento.
export function decodeContractEvent(rpcEvent) {
  if (!rpcEvent || (rpcEvent.type && rpcEvent.type !== 'contract')) return null;
  let topics;
  try {
    topics = (rpcEvent.topic || []).map((topic) => scValToNative(topic));
  } catch {
    return null;
  }
  const name = topics[0];
  if (typeof name !== 'string') return null;
  let data = {};
  try {
    data = rpcEvent.value ? normalizeValue(scValToNative(rpcEvent.value)) : {};
  } catch {
    data = {};
  }
  return {
    id: rpcEvent.id || fallbackEventId(rpcEvent),
    ledger: rpcEvent.ledger ?? null,
    ledgerClosedAt: rpcEvent.ledgerClosedAt || null,
    txHash: rpcEvent.txHash || null,
    contractId: contractIdString(rpcEvent.contractId),
    topic: name,
    routeId: typeof topics[1] === 'string' ? topics[1] : null,
    data
  };
}

// ---------------------------------------------------------------------------
// Poller
// ---------------------------------------------------------------------------

export function indexerEnabled({ redeemMode = config.redeemMode, routesContractId = config.routesContractId } = {}) {
  return redeemMode === 'contract' || Boolean(routesContractId);
}

const contractFilters = (contractId) => [{ type: 'contract', contractIds: [contractId] }];

// Errores de ventana de retención del RPC ("startLedger must be within the
// ledger range: 123-456" y variantes de cursor viejo). Devuelve el rango
// parseado o { oldest: null } si el mensaje no trae números.
export function ledgerRangeError(err) {
  const text = String(err?.message || err || '');
  if (!/ledger range|startledger|invalid cursor|cursor.*out of range/i.test(text)) return null;
  const match = text.match(/(\d[\d,]*)\s*[-–]\s*(\d[\d,]*)/);
  return {
    oldest: match ? Number(match[1].replace(/,/g, '')) : null,
    latest: match ? Number(match[2].replace(/,/g, '')) : null
  };
}

// Ledger desde el que arrancar cuando no hay cursor guardado:
// EVENTS_START_LEDGER si está definido; si no, el más viejo que el RPC aún
// retiene (se descubre con una consulta sonda — la respuesta o el error de
// rango informan oldestLedger). Último recurso: el ledger más reciente.
export async function resolveStartLedger(rpcServer, contractId, startLedgerOverride = null) {
  if (Number.isFinite(startLedgerOverride)) return startLedgerOverride;
  if (Number.isFinite(EVENTS_START_LEDGER)) return EVENTS_START_LEDGER;
  try {
    const probe = await rpcServer.getEvents({
      filters: contractFilters(contractId),
      startLedger: 1,
      limit: 1
    });
    if (Number.isFinite(probe?.oldestLedger)) return probe.oldestLedger;
  } catch (err) {
    const range = ledgerRangeError(err);
    if (range?.oldest) return range.oldest;
    throw err;
  }
  const latest = await rpcServer.getLatestLedger();
  return latest.sequence;
}

// El cursor del RPC es un token "<ledgerSeq<<32 | índice>-<sufijo>": su ledger
// codificado indica hasta dónde llegó el barrido. Una página puede traer 0
// eventos que coincidan y aun así estar a mitad de rango (el RPC acota los
// ledgers escaneados por llamada), así que "página vacía" ≠ "al día".
function cursorLedger(cursor) {
  const head = String(cursor || '').split('-')[0];
  if (!/^\d+$/.test(head)) return null;
  try {
    return Number(BigInt(head) >> 32n);
  } catch {
    return null;
  }
}

// Drena todas las páginas desde el request inicial y guarda el cursor.
async function drainEvents(rpcServer, db, request) {
  let processed = 0;
  let latestLedger = null;
  let lastCursor = request.cursor ?? null;
  for (let pages = 0; pages < MAX_PAGES_PER_TICK; pages += 1) {
    const response = await rpcServer.getEvents(request);
    const events = response?.events || [];
    for (const raw of events) {
      const decoded = decodeContractEvent(raw);
      if (decoded) {
        insertContractEvent(db, decoded);
        processed += 1;
      }
    }
    if (Number.isFinite(response?.latestLedger)) latestLedger = response.latestLedger;
    if (response?.cursor) lastCursor = response.cursor;
    if (!response?.cursor) break;
    const scanned = cursorLedger(response.cursor);
    const caughtUp = events.length < request.limit && (scanned == null || scanned >= latestLedger);
    if (caughtUp) break;
    request = { filters: request.filters, cursor: response.cursor, limit: request.limit };
  }
  setEventsCursor(db, { cursor: lastCursor, ledger: latestLedger });
  return { processed, latestLedger };
}

// Una pasada de indexación. Con cursor guardado continúa por cursor; sin
// cursor arranca en resolveStartLedger. Si el ledger/cursor quedó fuera de la
// ventana de retención del RPC, reinicia desde el ledger más viejo retenido
// (los eventos anteriores siguen on-chain aunque el RPC ya no los devuelva).
export async function pollEventsOnce({
  rpcServer,
  db,
  contractId,
  limit = PAGE_LIMIT,
  startLedger = null,
  warn = (msg) => console.warn(msg)
}) {
  const filters = contractFilters(contractId);
  const stored = getEventsCursor(db);
  const request = stored?.cursor
    ? { filters, cursor: stored.cursor, limit }
    : { filters, startLedger: await resolveStartLedger(rpcServer, contractId, startLedger), limit };
  try {
    return await drainEvents(rpcServer, db, request);
  } catch (err) {
    const range = ledgerRangeError(err);
    if (!range) throw err;
    warn('[event-indexer] el cursor guardado quedó fuera de la ventana de retención del RPC; ' +
      'se reinicia desde el ledger más viejo disponible (los eventos anteriores siguen en la cadena)');
    resetEventsCursor(db);
    const oldest = range.oldest ?? await resolveStartLedger(rpcServer, contractId);
    const result = await drainEvents(rpcServer, db, { filters, startLedger: oldest, limit });
    return { ...result, restarted: true };
  }
}

export function indexerStatus() {
  return { ...status };
}

// "Sano" = corriendo y con una lectura exitosa reciente (o todavía sin
// intentos). Si el último intento falló o el último éxito es viejo, el
// endpoint responde con source 'db-fallback'.
export function indexerHealthy(now = Date.now(), pollMs = EVENTS_POLL_MS) {
  if (!status.running) return false;
  if (!status.lastOkAt) return status.lastErrorAt == null;
  if (status.lastErrorAt && status.lastErrorAt > status.lastOkAt) return false;
  return now - status.lastOkAt <= Math.max(pollMs * 3, 90_000);
}

// Arranca el poller. Nunca corre bajo `node --test` ni sin contrato
// configurado (REDEEM_MODE=classic y sin ROUTES_CONTRACT_ID). Devuelve un
// handle { stop } o null si no aplica.
export function startEventIndexer({
  rpcServer = createRpcServer(NET),
  db,
  contractId = config.routesContractId,
  pollMs = EVENTS_POLL_MS
} = {}) {
  if (process.env.NODE_TEST_CONTEXT != null) return null;
  if (!db || !contractId || !indexerEnabled()) return null;
  ensureEventsSchema(db);
  status.running = true;
  let stopped = false;
  let timer = null;
  let consecutiveErrors = 0;

  const tick = async () => {
    try {
      const result = await pollEventsOnce({ rpcServer, db, contractId });
      consecutiveErrors = 0;
      status.lastOkAt = Date.now();
      if (result.latestLedger != null) status.lastIndexedLedger = result.latestLedger;
    } catch (err) {
      consecutiveErrors += 1;
      status.lastErrorAt = Date.now();
      status.lastError = err?.message || String(err);
      console.warn('[event-indexer]', status.lastError);
    }
    if (!stopped) {
      const delay = consecutiveErrors === 0
        ? pollMs
        : Math.min(pollMs * 2 ** consecutiveErrors, BACKOFF_MAX_MS);
      timer = setTimeout(tick, delay);
      timer.unref?.();
    }
  };

  void tick();
  return {
    stop() {
      stopped = true;
      status.running = false;
      if (timer) clearTimeout(timer);
    }
  };
}

// ---------------------------------------------------------------------------
// Agregaciones (puras — entran filas de contract_events, sale el bloque
// `contract` del endpoint de transparencia; todos los montos con BigInt).
// ---------------------------------------------------------------------------

function shortAddress(pub) {
  if (!pub || pub.length < 18) return pub || null;
  return `${pub.slice(0, 10)}…${pub.slice(-8)}`;
}

function routeAccumulator(routes, routeId) {
  const key = routeId || '';
  if (!routes.has(key)) {
    routes.set(key, { routeId, contributionStroops: 0n, beneficiary: null, redemptions: 0 });
  }
  return routes.get(key);
}

function parseRowData(row) {
  try {
    return JSON.parse(row.data || '{}');
  } catch {
    return {};
  }
}

export function aggregateContractEvents(rows, { merchants = [] } = {}) {
  const merchantNames = new Map(
    (merchants || []).filter((m) => m?.pub && m?.nombre).map((m) => [m.pub, m.nombre])
  );
  const routes = new Map();
  let platformFeeStroops = 0n;
  const redemptions = [];
  const beneficiaryChanges = [];

  for (const row of [...rows].sort((a, b) => a.ledger - b.ledger)) {
    const data = parseRowData(row);
    const createdAt = Date.parse(row.ledgerClosedAt || '') || null;
    if (row.topic === 'redeem') {
      const contribution = BigInt(data.contribution ?? 0);
      const fee = BigInt(data.fee ?? 0);
      platformFeeStroops += fee;
      const route = routeAccumulator(routes, row.routeId);
      route.contributionStroops += contribution;
      // El beneficiary del evento redeem es el que cobró en ese canje (dato
      // histórico): el vigente lo marcan beneficiary_set/successor_activated,
      // así que el redeem solo completa el hueco si no hay otro dato.
      route.beneficiary = route.beneficiary || data.beneficiary || null;
      route.redemptions += 1;
      redemptions.push({
        txHash: row.txHash,
        ledger: row.ledger,
        createdAt,
        routeId: row.routeId,
        visitor: shortAddress(data.visitor),
        merchant: data.merchant || null,
        merchantName: merchantNames.get(data.merchant) || null,
        paidUsdc: fmtStroops(BigInt(data.paid ?? 0)),
        contributionUsdc: fmtStroops(contribution),
        feeUsdc: fmtStroops(fee),
        beneficiary: data.beneficiary || null
      });
    } else if (row.topic === 'beneficiary_set' || row.topic === 'successor_activated') {
      const route = routeAccumulator(routes, row.routeId);
      if (data.beneficiary) route.beneficiary = data.beneficiary;
      beneficiaryChanges.push({
        type: row.topic,
        routeId: row.routeId,
        beneficiary: data.beneficiary || null,
        successor: data.successor ?? null,
        txHash: row.txHash,
        ledger: row.ledger,
        createdAt
      });
    }
  }

  redemptions.reverse();
  beneficiaryChanges.reverse();
  return {
    routes: [...routes.values()].map((route) => ({
      routeId: route.routeId,
      beneficiary: route.beneficiary,
      totalContributionUsdc: fmtStroops(route.contributionStroops),
      redemptions: route.redemptions
    })),
    platformFeeUsdc: fmtStroops(platformFeeStroops),
    redemptions,
    beneficiaryChanges
  };
}

// Bloque `contract` de /api/transparencia (aditivo; null si no hay contrato).
// source: 'contract-events' con el indexador sano, 'db-fallback' cuando el RPC
// no responde — la data igualmente sale de la tabla indexada.
export function buildContractTransparency(db, {
  merchants = [],
  contractId = config.routesContractId,
  explorerBase = config.explorerBase,
  now = Date.now(),
  pollMs = EVENTS_POLL_MS,
  maxListed = MAX_LISTED_EVENTS
} = {}) {
  if (!contractId) return null;
  ensureEventsSchema(db);
  const agg = aggregateContractEvents(listContractEvents(db), { merchants });
  return {
    contractId,
    contractUrl: `${explorerBase}/contract/${contractId}`,
    routes: agg.routes,
    platformFeeUsdc: agg.platformFeeUsdc,
    redemptions: agg.redemptions.slice(0, maxListed),
    beneficiaryChanges: agg.beneficiaryChanges.slice(0, maxListed),
    source: indexerHealthy(now, pollMs) ? 'contract-events' : 'db-fallback',
    lastIndexedLedger: status.lastIndexedLedger ?? lastIndexedLedger(db)
  };
}
