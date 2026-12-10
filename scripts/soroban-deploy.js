// Deploy idempotente del contrato empremta-routes (PRD-SOROBAN-RUTAS.md §4).
//
// Pasos:
//   1. Despliega (o reutiliza) los SAC de HUELLA y USDC.
//   2. Sube el wasm y despliega el contrato con sal determinística, así una
//      re-ejecución encuentra el mismo contract id y no duplica nada.
//   3. Crea las rutas iniciales (D7) y habilita los comercios del piloto.
//   4. Imprime ROUTES_CONTRACT_ID + ids de los SAC y escribe
//      data/soroban-<network>.json (data/ está en .gitignore).
//
// El guard de red vive en server/network.js: mainnet solo con
// STELLAR_NETWORK=mainnet + CONFIRM_MAINNET=yes-i-know. El USDC del constructor
// (inmutable) sale de resolveDeployUsdc: mismas reglas que buildConfig y, en
// mainnet, exactamente el emisor de Circle; se valida antes de cualquier
// transacción. El paso 3 corre solo si el admin on-chain (get_config) es la
// cuenta fuente; si no, frena y los pasos de administración se preparan con
// soroban-admin.js --xdr-out para la multifirma.
//
// Uso: npm run soroban:deploy

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  Address,
  Asset,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  rpc,
  xdr
} from '@stellar/stellar-sdk';
import { resolveDeployUsdc, resolveNetwork } from '../server/network.js';
import { describeContractError } from '../server/routesErrors.js';
import {
  SOROBAN_TX_FEE,
  addressScVal,
  createRpcServer,
  i128ScVal,
  noneScVal,
  routeIdScVal,
  sendAndPoll,
  simulateRead,
  sorobanSourceKeypair,
  u32ScVal
} from '../server/soroban.js';

dotenv.config({ quiet: true });

const WASM_PATH = path.join('contracts', 'empremta-routes', 'target', 'wasm32v1-none', 'release', 'empremta_routes.wasm');
const TX_FEE = SOROBAN_TX_FEE;

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Falta ${name} en .env`);
  return value;
}

const sourceKeypair = sorobanSourceKeypair;

// Contract id determinístico a partir de (cuenta desplegadora, salt, red).
function contractIdFor(deployerPub, salt, passphrase) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(passphrase, 'utf8')),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new Address(deployerPub).toScAddress(),
          salt
        })
      )
    })
  );
  return StrKey.encodeContract(hash(preimage.toXdr()));
}

async function contractInstanceExists(rpcServer, contractId) {
  try {
    await rpcServer.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.persistent);
    return true;
  } catch (err) {
    if (err?.code === 404) return false;
    throw err;
  }
}

async function submitAndWait(rpcServer, tx, label, explorerBase) {
  let prepared;
  try {
    prepared = await rpcServer.prepareTransaction(tx);
  } catch (err) {
    throw new Error(`${label}: la simulación falló — ${describeContractError(err)}`);
  }
  prepared.sign(sourceKeypair());
  const { hash: txHash, response } = await sendAndPoll(rpcServer, prepared, label);
  console.log(`${label}: ok. tx=${txHash}`);
  console.log(`  ${explorerBase}/tx/${txHash}`);
  return { hash: txHash, response };
}

async function invoke(rpcServer, account, net, contractId, fn, args, label) {
  const tx = new TransactionBuilder(account, { fee: TX_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args }))
    .setTimeout(120)
    .build();
  return submitAndWait(rpcServer, tx, label, net.explorerBase);
}

async function ensureSac(rpcServer, account, net, asset, label) {
  const contractId = asset.contractId(net.passphrase);
  if (await contractInstanceExists(rpcServer, contractId)) {
    console.log(`SAC de ${asset.code}: ya existe, se reutiliza.`);
    return { contractId, txHash: null };
  }
  const tx = new TransactionBuilder(account, { fee: TX_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.createStellarAssetContract({ asset }))
    .setTimeout(120)
    .build();
  const { hash: txHash } = await submitAndWait(rpcServer, tx, `SAC de ${asset.code} (${label})`, net.explorerBase);
  return { contractId, txHash };
}

// Solo el host: los proveedores de RPC suelen embeber la API key en la URL.
function rpcHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return '(URL inválida)';
  }
}

async function main() {
  const net = resolveNetwork(process.env);
  // Validado antes de cualquier llamada de red: el SAC de USDC queda fijo en el
  // constructor del contrato.
  const { usdcMode, usdcIssuer } = resolveDeployUsdc(process.env, net);
  const keypair = sourceKeypair();
  const rpcServer = createRpcServer(net);
  console.log(`Red: ${net.network} · RPC ${rpcHost(net.rpcUrl)}`);
  console.log(`Cuenta fuente (fees y firma): ${keypair.publicKey()}`);
  console.log(`USDC: ${usdcMode} · emisor ${usdcIssuer}`);
  const issuerAccount = await rpcServer.getAccount(keypair.publicKey());

  // 1. SACs de HUELLA y USDC (misma regla de emisor que server/stellar.js).
  const huella = new Asset('HUELLA', keypair.publicKey());
  const usdc = new Asset('USDC', usdcIssuer);

  const huellaSac = await ensureSac(rpcServer, issuerAccount, net, huella, `emisor ${huella.issuer}`);
  const usdcSac = await ensureSac(rpcServer, issuerAccount, net, usdc, `${usdcMode}:${usdc.issuer}`);
  console.log(`HUELLA_SAC_ID=${huellaSac.contractId}`);
  console.log(`USDC_SAC_ID=${usdcSac.contractId}`);

  // 2. Subir el wasm y desplegar con sal determinística.
  if (!fs.existsSync(WASM_PATH)) {
    throw new Error(`No existe ${WASM_PATH}. Compilá el contrato con: npm run contract:build (necesita Rust + target wasm32v1-none; ver contracts/empremta-routes/README.md).`);
  }
  const wasm = fs.readFileSync(WASM_PATH);
  const deployTag = process.env.ROUTES_DEPLOY_TAG || 'v1';
  const salt = crypto.createHash('sha256').update(`empremta-routes:${deployTag}`).digest();
  const routesContractId = contractIdFor(keypair.publicKey(), salt, net.passphrase);

  let deployTxHash = null;
  let uploadTxHash = null;
  if (await contractInstanceExists(rpcServer, routesContractId)) {
    console.log(`Contrato empremta-routes (tag ${deployTag}): ya existe en ${routesContractId}, se reutiliza.`);
  } else {
    const uploadTx = new TransactionBuilder(issuerAccount, { fee: TX_FEE, networkPassphrase: net.passphrase })
      .addOperation(Operation.uploadContractWasm({ wasm }))
      .setTimeout(120)
      .build();
    const upload = await submitAndWait(rpcServer, uploadTx, 'Upload del wasm', net.explorerBase);
    uploadTxHash = upload.hash;
    const wasmHash = upload.response.returnValue?.bytes?.value;
    if (!wasmHash || wasmHash.length !== 32) {
      throw new Error('El upload del wasm no devolvió un hash válido; reintentá el deploy.');
    }
    const deployTx = new TransactionBuilder(issuerAccount, { fee: TX_FEE, networkPassphrase: net.passphrase })
      .addOperation(Operation.createCustomContract({
        address: new Address(keypair.publicKey()),
        wasmHash,
        salt,
        constructorArgs: [
          addressScVal(process.env.ROUTES_ADMIN_PUB || keypair.publicKey()),
          addressScVal(usdcSac.contractId),
          addressScVal(huellaSac.contractId),
          addressScVal(process.env.ROUTES_PLATFORM_PUB || requiredEnv('TREASURY_PUB')),
          u32ScVal(200),
          i128ScVal(400_000_000n)
        ]
      }))
      .setTimeout(120)
      .build();
    deployTxHash = (await submitAndWait(rpcServer, deployTx, 'Deploy de empremta-routes', net.explorerBase)).hash;
  }
  console.log(`ROUTES_CONTRACT_ID=${routesContractId}`);

  // El paso 3 se decide con el admin on-chain, no con el .env: si el contrato ya
  // pasó a la multifirma (o se desplegó así), ISSUER no puede firmar.
  const onChainConfig = await simulateRead(rpcServer, keypair.publicKey(), net, routesContractId, 'get_config', []);
  const admin = onChainConfig?.admin;
  if (!admin) throw new Error('get_config no devolvió el admin del contrato; revisá el contract id.');
  console.log(`Admin on-chain: ${admin}`);
  if (admin !== keypair.publicKey()) {
    console.log('\nEl admin del contrato es otra cuenta (multifirma). El deploy ya está hecho;');
    console.log('los pasos de administración se preparan para firma externa con:');
    console.log('  node scripts/soroban-admin.js <comando> --xdr-out');
    console.log('y se firman con la multifirma (p. ej. en Stellar Laboratory).');
    writeDeploymentFile(net, { routesContractId, huellaSac, usdcSac, admin, deployTxHash, uploadTxHash });
    return;
  }

  // 3. Rutas iniciales (D7) y comercios habilitados.
  const routeTxs = {};
  const routes = [
    { id: 'malvinas-mza', beneficiary: requiredEnv('CENTRO_PUB'), successor: null, bps: 500, cost: 300_000_000n },
    { id: 'ruta-2', beneficiary: requiredEnv('TREASURY_PUB'), successor: null, bps: 0, cost: 300_000_000n }
  ];
  for (const route of routes) {
    const existing = await simulateRead(rpcServer, keypair.publicKey(), net, routesContractId, 'get_route', [
      routeIdScVal(route.id)
    ]);
    if (existing) {
      console.log(`Ruta "${route.id}": ya existe, se omite.`);
      continue;
    }
    const result = await invoke(rpcServer, issuerAccount, net, routesContractId, 'create_route', [
      routeIdScVal(route.id),
      addressScVal(route.beneficiary),
      route.successor ? addressScVal(route.successor) : noneScVal(),
      u32ScVal(route.bps),
      i128ScVal(route.cost)
    ], `create_route ${route.id}`);
    routeTxs[route.id] = result.hash;
  }

  const merchants = [process.env.MERCHANT_1_PUB, process.env.MERCHANT_2_PUB].filter(Boolean);
  for (const merchant of merchants) {
    const already = await simulateRead(rpcServer, keypair.publicKey(), net, routesContractId, 'is_merchant', [
      routeIdScVal('malvinas-mza'),
      addressScVal(merchant)
    ]);
    if (already === true) {
      console.log(`Comercio ${merchant} ya habilitado en malvinas-mza.`);
      continue;
    }
    const result = await invoke(rpcServer, issuerAccount, net, routesContractId, 'add_merchant', [
      routeIdScVal('malvinas-mza'),
      addressScVal(merchant)
    ], `add_merchant ${merchant}`);
    routeTxs[`merchant:${merchant}`] = result.hash;
  }

  // 4. Resumen + archivo local (data/ está en .gitignore; nunca se escribe .env).
  writeDeploymentFile(net, { routesContractId, huellaSac, usdcSac, admin, deployTxHash, uploadTxHash, routeTxs });
  console.log('\nDeploy completo.');
  console.log(`ROUTES_CONTRACT_ID=${routesContractId}`);
  console.log(`Contrato: ${net.explorerBase}/contract/${routesContractId}`);
}

function writeDeploymentFile(net, data) {
  fs.mkdirSync('data', { recursive: true });
  const file = path.join('data', `soroban-${net.network}.json`);
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, `${JSON.stringify({ ...previous, ...data, network: net.network }, null, 2)}\n`);
  console.log(`Guardado en ${file} (no versionado).`);
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
