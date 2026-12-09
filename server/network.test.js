import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveNetwork } from './network.js';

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
