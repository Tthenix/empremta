import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig } from './config.js';

const MAINNET_ENV = {
  STELLAR_NETWORK: 'mainnet',
  CONFIRM_MAINNET: 'yes-i-know',
  HORIZON_URL: 'https://horizon.example.com',
  SOROBAN_RPC_URL: 'https://soroban-rpc.example.com',
  USDC_MODE: 'circle',
  DEMO_MODE: 'false'
};

test('default: testnet clásico con passphrase y URLs de testnet', () => {
  const config = buildConfig({});
  assert.equal(config.network, 'testnet');
  assert.equal(config.networkPassphrase, 'Test SDF Network ; September 2015');
  assert.equal(config.redeemMode, 'classic');
  assert.equal(config.routeId, 'malvinas-mza');
  assert.equal(config.usdcCircleIssuer, 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
  assert.equal(config.demoMode, true);
});

test('REDEEM_MODE inválido lanza error', () => {
  assert.throws(() => buildConfig({ REDEEM_MODE: 'soroban' }), /REDEEM_MODE inválido/);
});

test('REDEEM_MODE=contract sin ROUTES_CONTRACT_ID lanza al arrancar', () => {
  // Sin .env ni archivo data/soroban-testnet.json accesible para este env el
  // fallback de archivo no aplica: el env de test no lo provee.
  assert.throws(() => buildConfig({ REDEEM_MODE: 'contract', ROUTES_CONTRACT_ID: '', STELLAR_NETWORK: 'mainnet', CONFIRM_MAINNET: 'yes-i-know', HORIZON_URL: 'https://h.example.com', SOROBAN_RPC_URL: 'https://r.example.com', USDC_MODE: 'circle', DEMO_MODE: 'false' }), /REDEEM_MODE=contract exige ROUTES_CONTRACT_ID/);
});

test('REDEEM_MODE=contract con ROUTES_CONTRACT_ID resuelve', () => {
  const config = buildConfig({ REDEEM_MODE: 'contract', ROUTES_CONTRACT_ID: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHK3M' });
  assert.equal(config.redeemMode, 'contract');
  assert.equal(config.routesContractId, 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHK3M');
});

test('mainnet sin CONFIRM_MAINNET lanza', () => {
  assert.throws(() => buildConfig({ STELLAR_NETWORK: 'mainnet' }), /CONFIRM_MAINNET=yes-i-know/);
});

test('mainnet con DEMO_MODE=true lanza', () => {
  assert.throws(() => buildConfig({ ...MAINNET_ENV, DEMO_MODE: 'true' }), /DEMO_MODE debe ser "false"/);
});

test('mainnet con USDC_MODE=mock lanza', () => {
  assert.throws(() => buildConfig({ ...MAINNET_ENV, USDC_MODE: 'mock' }), /USDC_MODE debe ser "circle"/);
});

test('mainnet: issuer USDC por defecto es el de Circle mainnet', () => {
  const config = buildConfig(MAINNET_ENV);
  assert.equal(config.usdcCircleIssuer, 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN');
  assert.equal(config.networkPassphrase, 'Public Global Stellar Network ; September 2015');
});
