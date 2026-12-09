// Resolución de red + guard de seguridad para las operaciones Stellar/Soroban
// (PRD-SOROBAN-RUTAS.md §4 y §5.1). Módulo puro, sin dependencias ni I/O:
// recibe un objeto tipo process.env y devuelve la config resuelta o lanza un
// error en español ante combinaciones inseguras.

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

export const CONFIRM_MAINNET_VALUE = 'yes-i-know';

const DEFAULTS = {
  testnet: {
    network: 'testnet',
    passphrase: TESTNET_PASSPHRASE,
    horizonUrl: 'https://horizon-testnet.stellar.org',
    rpcUrl: 'https://soroban-testnet.stellar.org',
    explorerBase: 'https://stellar.expert/explorer/testnet'
  },
  mainnet: {
    network: 'mainnet',
    passphrase: MAINNET_PASSPHRASE,
    // En mainnet no hay URLs por defecto: el operador elige el proveedor con
    // HORIZON_URL y SOROBAN_RPC_URL explícitos (decisión del review del PR 2).
    horizonUrl: null,
    rpcUrl: null,
    explorerBase: 'https://stellar.expert/explorer/public'
  }
};

function assertUrl(label, url, forbidden) {
  if (forbidden.some((word) => url.includes(word))) {
    throw new Error(`${label} apunta a una red incorrecta (${url}). Revisá la configuración antes de seguir.`);
  }
}

export function resolveNetwork(env = {}) {
  const name = String(env.STELLAR_NETWORK || 'testnet').toLowerCase();
  if (!Object.hasOwn(DEFAULTS, name)) {
    throw new Error(`STELLAR_NETWORK inválido: "${env.STELLAR_NETWORK}". Valores válidos: testnet | mainnet.`);
  }
  const base = DEFAULTS[name];
  const resolved = {
    network: name,
    passphrase: base.passphrase,
    horizonUrl: env.HORIZON_URL || base.horizonUrl,
    rpcUrl: env.SOROBAN_RPC_URL || base.rpcUrl,
    explorerBase: base.explorerBase
  };

  if (name === 'mainnet') {
    if (env.CONFIRM_MAINNET !== CONFIRM_MAINNET_VALUE) {
      throw new Error(`Se pidió STELLAR_NETWORK=mainnet pero falta CONFIRM_MAINNET=${CONFIRM_MAINNET_VALUE}. Este guard existe para que ningún script toque la red real por accidente.`);
    }
    if (!resolved.horizonUrl) {
      throw new Error('En mainnet HORIZON_URL es obligatorio: el operador elige el proveedor, no se usa ningún default.');
    }
    if (!resolved.rpcUrl) {
      throw new Error('En mainnet SOROBAN_RPC_URL es obligatorio: el operador elige el proveedor, no se usa ningún default.');
    }
    assertUrl('HORIZON_URL', resolved.horizonUrl, ['testnet', 'futurenet']);
    assertUrl('SOROBAN_RPC_URL', resolved.rpcUrl, ['testnet', 'futurenet']);
    return resolved;
  }

  if (!resolved.horizonUrl.includes('testnet')) {
    throw new Error(`HORIZON_URL debe contener "testnet" cuando STELLAR_NETWORK=testnet. Valor actual: ${resolved.horizonUrl}`);
  }
  if (!resolved.rpcUrl.includes('testnet')) {
    throw new Error(`SOROBAN_RPC_URL debe contener "testnet" cuando STELLAR_NETWORK=testnet. Valor actual: ${resolved.rpcUrl}`);
  }
  return resolved;
}
