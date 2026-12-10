import test from 'node:test';
import assert from 'node:assert/strict';
import { USDC_CIRCLE_ISSUERS, resolveDeployUsdc, resolveNetwork } from './network.js';

test('testnet por defecto: resuelve URLs y passphrase de testnet', () => {
  const net = resolveNetwork({});
  assert.equal(net.network, 'testnet');
  assert.equal(net.passphrase, 'Test SDF Network ; September 2015');
  assert.equal(net.horizonUrl, 'https://horizon-testnet.stellar.org');
  assert.equal(net.rpcUrl, 'https://soroban-testnet.stellar.org');
  assert.equal(net.explorerBase, 'https://stellar.expert/explorer/testnet');
});

test('testnet explícito con overrides válidos', () => {
  const net = resolveNetwork({
    STELLAR_NETWORK: 'testnet',
    HORIZON_URL: 'https://horizon-testnet.example.com',
    SOROBAN_RPC_URL: 'https://soroban-testnet.example.com'
  });
  assert.equal(net.horizonUrl, 'https://horizon-testnet.example.com');
  assert.equal(net.rpcUrl, 'https://soroban-testnet.example.com');
});

test('STELLAR_NETWORK desconocido lanza error', () => {
  assert.throws(() => resolveNetwork({ STELLAR_NETWORK: 'futurenet' }), /STELLAR_NETWORK inválido/);
  assert.throws(() => resolveNetwork({ STELLAR_NETWORK: 'pubnet' }), /STELLAR_NETWORK inválido/);
});

test('en modo testnet HORIZON_URL sin "testnet" es rechazado', () => {
  assert.throws(
    () => resolveNetwork({ HORIZON_URL: 'https://horizon.stellar.org' }),
    /HORIZON_URL debe contener "testnet"/
  );
});

test('en modo testnet SOROBAN_RPC_URL sin "testnet" es rechazado', () => {
  assert.throws(
    () => resolveNetwork({ SOROBAN_RPC_URL: 'https://soroban-rpc.mainnet.stellar.gateway.fm' }),
    /SOROBAN_RPC_URL debe contener "testnet"/
  );
});

test('mainnet sin CONFIRM_MAINNET es rechazado', () => {
  assert.throws(
    () => resolveNetwork({ STELLAR_NETWORK: 'mainnet' }),
    /CONFIRM_MAINNET=yes-i-know/
  );
});

test('mainnet con CONFIRM_MAINNET distinto de "yes-i-know" es rechazado', () => {
  assert.throws(
    () => resolveNetwork({ STELLAR_NETWORK: 'mainnet', CONFIRM_MAINNET: 'si' }),
    /CONFIRM_MAINNET=yes-i-know/
  );
});

test('mainnet confirmado pero HORIZON_URL de testnet es rechazado', () => {
  assert.throws(
    () => resolveNetwork({
      STELLAR_NETWORK: 'mainnet',
      CONFIRM_MAINNET: 'yes-i-know',
      HORIZON_URL: 'https://horizon-testnet.stellar.org',
      SOROBAN_RPC_URL: 'https://soroban-rpc.example.com'
    }),
    /HORIZON_URL apunta a una red incorrecta/
  );
});

test('mainnet confirmado pero SOROBAN_RPC_URL de futurenet es rechazado', () => {
  assert.throws(
    () => resolveNetwork({
      STELLAR_NETWORK: 'mainnet',
      CONFIRM_MAINNET: 'yes-i-know',
      HORIZON_URL: 'https://horizon.example.com',
      SOROBAN_RPC_URL: 'https://rpc-futurenet.stellar.org'
    }),
    /SOROBAN_RPC_URL apunta a una red incorrecta/
  );
});

test('mainnet confirmado con URLs válidas resuelve passphrase pública', () => {
  const net = resolveNetwork({
    STELLAR_NETWORK: 'mainnet',
    CONFIRM_MAINNET: 'yes-i-know',
    HORIZON_URL: 'https://horizon.stellar.org',
    SOROBAN_RPC_URL: 'https://soroban-rpc.mainnet.stellar.gateway.fm'
  });
  assert.equal(net.network, 'mainnet');
  assert.equal(net.passphrase, 'Public Global Stellar Network ; September 2015');
  assert.equal(net.explorerBase, 'https://stellar.expert/explorer/public');
});

test('mainnet confirmado sin HORIZON_URL explícita es rechazado', () => {
  assert.throws(
    () => resolveNetwork({
      STELLAR_NETWORK: 'mainnet',
      CONFIRM_MAINNET: 'yes-i-know',
      SOROBAN_RPC_URL: 'https://soroban-rpc.example.com'
    }),
    /HORIZON_URL es obligatorio/
  );
});

test('mainnet confirmado sin SOROBAN_RPC_URL explícita es rechazado', () => {
  assert.throws(
    () => resolveNetwork({
      STELLAR_NETWORK: 'mainnet',
      CONFIRM_MAINNET: 'yes-i-know',
      HORIZON_URL: 'https://horizon.example.com'
    }),
    /SOROBAN_RPC_URL es obligatorio/
  );
});

// --- USDC del deploy (B1): mismas reglas que buildConfig + emisor Circle exacto en mainnet.
const MAINNET_DEPLOY_ENV = {
  STELLAR_NETWORK: 'mainnet',
  CONFIRM_MAINNET: 'yes-i-know',
  HORIZON_URL: 'https://horizon.example.com',
  SOROBAN_RPC_URL: 'https://rpc.example.com',
  USDC_MODE: 'circle',
  DEMO_MODE: 'false'
};

test('resolveDeployUsdc: mainnet con USDC_MODE=mock lanza antes de cualquier transacción', () => {
  const env = { ...MAINNET_DEPLOY_ENV, USDC_MODE: 'mock', USDC_ISSUER_MOCK_PUB: 'GMOCK' };
  assert.throws(() => resolveDeployUsdc(env, resolveNetwork(env)), /USDC_MODE debe ser "circle"/);
});

test('resolveDeployUsdc: mainnet + circle con emisor distinto al de Circle lanza', () => {
  const env = { ...MAINNET_DEPLOY_ENV, USDC_CIRCLE_ISSUER: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' };
  assert.throws(() => resolveDeployUsdc(env, resolveNetwork(env)), /emisor de USDC de Circle en mainnet/);
});

test('resolveDeployUsdc: mainnet + circle con el emisor de Circle (explícito o default) es válido', () => {
  const explicit = { ...MAINNET_DEPLOY_ENV, USDC_CIRCLE_ISSUER: USDC_CIRCLE_ISSUERS.mainnet };
  assert.deepEqual(resolveDeployUsdc(explicit, resolveNetwork(explicit)), {
    usdcMode: 'circle',
    usdcIssuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'
  });
  assert.equal(resolveDeployUsdc(MAINNET_DEPLOY_ENV, resolveNetwork(MAINNET_DEPLOY_ENV)).usdcIssuer, USDC_CIRCLE_ISSUERS.mainnet);
});

test('resolveDeployUsdc: testnet + mock usa USDC_ISSUER_MOCK_PUB (sin cambios)', () => {
  const env = { USDC_ISSUER_MOCK_PUB: 'GMOCKISSUER' };
  assert.deepEqual(resolveDeployUsdc(env, resolveNetwork(env)), { usdcMode: 'mock', usdcIssuer: 'GMOCKISSUER' });
  assert.throws(() => resolveDeployUsdc({}, resolveNetwork({})), /Falta USDC_ISSUER_MOCK_PUB/);
});
