// Helpers Soroban compartidos por scripts/ y por el backend (PRD-SOROBAN-RUTAS.md
// §4 y §5.2). La mecánica de simular/enviar/esperar y los builders de ScVal
// vivían duplicados en scripts/soroban-deploy.js y scripts/soroban-admin.js;
// quedan en un solo lugar (decisión del review del PR 2).

import fs from 'node:fs';
import path from 'node:path';
import {
  Address,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr
} from '@stellar/stellar-sdk';
import { describeContractError } from './routesErrors.js';

export const SOROBAN_TX_FEE = '100000';
export const SOROBAN_POLL_ATTEMPTS = 30;
export const SOROBAN_POLL_MS = 2000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createRpcServer(net) {
  return new rpc.Server(net.rpcUrl);
}

// La cuenta fuente firma las invocaciones (D6: ISSUER paga fees y recursos).
export function sorobanSourceKeypair(env = process.env) {
  const secret = env.ISSUER_SECRET;
  if (!secret) throw new Error('Falta ISSUER_SECRET en .env');
  const keypair = Keypair.fromSecret(secret);
  if (env.ISSUER_PUB && keypair.publicKey() !== env.ISSUER_PUB) {
    throw new Error('ISSUER_SECRET no corresponde con ISSUER_PUB; revisá .env antes de firmar');
  }
  return keypair;
}

// Contract id: ROUTES_CONTRACT_ID en .env o el archivo que escribe
// scripts/soroban-deploy.js en data/ (no versionado).
export function routesContractId(net, env = process.env) {
  const fromEnv = env.ROUTES_CONTRACT_ID;
  if (fromEnv) return fromEnv;
  const file = path.join('data', `soroban-${net.network}.json`);
  if (fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved.routesContractId) return saved.routesContractId;
  }
  throw new Error(`Falta ROUTES_CONTRACT_ID: definila en .env o corré primero scripts/soroban-deploy.js (no se encontró ${file}).`);
}

// Builders de ScVal. Los ids de ruta son String del contrato (no Symbol: el
// charset de Symbol no acepta '-'), y reference es BytesN<8> (PRD §3.4).
export const routeIdScVal = (id) => nativeToScVal(id, { type: 'string' });
export const noneScVal = () => xdr.ScVal.scvVoid();
export const addressScVal = (pub) => new Address(pub).toScVal();
export const u32ScVal = (value) => nativeToScVal(value, { type: 'u32' });
export const i128ScVal = (value) => nativeToScVal(BigInt(value), { type: 'i128' });
export const bytesScVal = (buf) => xdr.ScVal.scvBytes(buf);

// Lectura por simulación (sin enviar transacción): devuelve el retval nativo.
// Usa una cuenta fresca por llamada: TransactionBuilder.build() incrementa la
// secuencia del Account en memoria y quemaría una secuencia real (tx_bad_seq).
export async function simulateRead(rpcSrv, sourcePub, net, contractId, fn, args) {
  const account = await rpcSrv.getAccount(sourcePub);
  const tx = new TransactionBuilder(account, { fee: SOROBAN_TX_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args }))
    .setTimeout(60)
    .build();
  const sim = await rpcSrv.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`${fn}: la simulación falló — ${describeContractError(sim.error)}`);
  }
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

// Envía una transacción ya firmada al RPC y espera SUCCESS o FAILED.
// Devuelve { hash, response }; lanza Error con el detalle mapeado del contrato
// ante rechazo, falla o timeout (~POLL_ATTEMPTS * POLL_MS).
export async function sendAndPoll(rpcSrv, signedTx, label) {
  const send = await rpcSrv.sendTransaction(signedTx);
  if (send.status === 'ERROR') {
    throw new Error(`${label}: la transacción fue rechazada — ${describeContractError(send.errorResultXdr?.toXDR?.('base64') || send.status)}`);
  }
  for (let i = 0; i < SOROBAN_POLL_ATTEMPTS; i += 1) {
    const result = await rpcSrv.getTransaction(send.hash);
    if (result.status === 'SUCCESS') {
      return { hash: send.hash, response: result };
    }
    if (result.status === 'FAILED') {
      const detail = describeContractError(result.resultXdr?.toXDR?.('base64') || result.status);
      const err = new Error(`${label}: la transacción falló — ${detail}`);
      err.txHash = send.hash;
      throw err;
    }
    await sleep(SOROBAN_POLL_MS);
  }
  const err = new Error(`${label}: timeout esperando la transacción ${send.hash}`);
  err.txHash = send.hash;
  throw err;
}
