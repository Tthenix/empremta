import fs from 'node:fs';
import dotenv from 'dotenv';
import { resolveNetwork, resolveUsdc } from './network.js';

dotenv.config({ quiet: true });

const REDEEM_MODES = ['classic', 'contract'];

// The deploy script writes data/soroban-<network>.json (data/ is gitignored);
// it is a local fallback for ROUTES_CONTRACT_ID, never a committed secret.
function routesContractIdFromFile(network) {
  try {
    const file = new URL(`../data/soroban-${network}.json`, import.meta.url);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return saved.routesContractId || null;
  } catch {
    return null;
  }
}

export function buildConfig(env = {}) {
  const net = resolveNetwork(env);
  const { usdcMode, demoMode, usdcCircleIssuer } = resolveUsdc(env, net);
  const redeemMode = String(env.REDEEM_MODE || 'classic').toLowerCase();
  if (!REDEEM_MODES.includes(redeemMode)) {
    throw new Error(`REDEEM_MODE inválido: "${env.REDEEM_MODE}". Valores válidos: classic | contract.`);
  }
  const routesContractId = env.ROUTES_CONTRACT_ID || routesContractIdFromFile(net.network);
  if (redeemMode === 'contract' && !routesContractId) {
    throw new Error('REDEEM_MODE=contract exige ROUTES_CONTRACT_ID (en .env o en data/soroban-<red>.json, escrito por scripts/soroban-deploy.js).');
  }
  return {
    network: net.network,
    networkPassphrase: net.passphrase,
    horizonUrl: net.horizonUrl,
    rpcUrl: net.rpcUrl,
    explorerBase: net.explorerBase,
    redeemMode,
    routesContractId,
    routeId: env.ROUTE_ID || 'malvinas-mza',
    usdcMode,
    usdcCircleIssuer,
    issuerSecret: env.ISSUER_SECRET || '',
    issuerPub: env.ISSUER_PUB || '',
    centroSecret: env.CENTRO_SECRET || '',
    centroPub: env.CENTRO_PUB || '',
    treasurySecret: env.TREASURY_SECRET || '',
    treasuryPub: env.TREASURY_PUB || '',
    usdcIssuerMockSecret: env.USDC_ISSUER_MOCK_SECRET || '',
    usdcIssuerMockPub: env.USDC_ISSUER_MOCK_PUB || '',
    qrSecret: env.QR_SECRET || '',
    huellasPorVisita: Number(env.HUELLAS_POR_VISITA || 10),
    costoCanje: Number(env.COSTO_CANJE || 30),
    descuentoPct: Number(env.DESCUENTO_PCT || 10),
    descuentoMaxUsdc: env.DESCUENTO_MAX_USDC || '1',
    arsPerUsdc: env.ARS_PER_USDC || '1400',
    aportePct: env.APORTE_PCT ? Number(env.APORTE_PCT) : null,
    descuentoMaxArs: env.DESCUENTO_MAX_ARS || '2000',
    geoRadiusM: Number(env.GEO_RADIUS_M || 200),
    demoMode,
    demoFundUsdc: env.DEMO_FUND_USDC || '5',
    demoStartHuellas: Number(env.DEMO_START_HUELLAS || 0),
    demoStartUsdc: String(env.DEMO_START_USDC || 'false').toLowerCase() === 'true',
    maxNewWalletsPerIpPerDay: Number(env.MAX_NEW_WALLETS_PER_IP_PER_DAY || 5),
    // Header set by the hosting edge with the real client IP (Railway: X-Real-IP).
    clientIpHeader: env.CLIENT_IP_HEADER ?? (env.NODE_ENV === 'production' ? 'x-real-ip' : ''),
    maxTicketArs: env.MAX_TICKET_ARS || '50000',
    publicBaseUrl: env.PUBLIC_BASE_URL || 'http://localhost:3000',
    homeDomain: env.HOME_DOMAIN || '',
    port: Number(env.PORT || 3000),
    dbPath: env.DB_PATH || './data/app.sqlite',
    // Indexador de eventos del contrato (PRD §5.4): ~30 s entre lecturas; el
    // primer barrido arranca en EVENTS_START_LEDGER si está definido.
    eventsPollMs: Number(env.EVENTS_POLL_MS || 30_000),
    eventsStartLedger: Number.isFinite(Number(env.EVENTS_START_LEDGER)) && env.EVENTS_START_LEDGER !== ''
      ? Number(env.EVENTS_START_LEDGER)
      : null
  };
}

export const config = buildConfig(process.env);
