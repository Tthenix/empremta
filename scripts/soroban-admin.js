// CLI de administración del contrato empremta-routes (PRD-SOROBAN-RUTAS.md §4).
//
// Uso:
//   node scripts/soroban-admin.js <comando> [args] [--xdr-out]
//
// Comandos:
//   show <route>                                            solo lectura
//   set-beneficiary <route> <G...> [--successor <G...>|--no-successor]
//   activate-successor <route>
//   add-merchant <route> <G...>
//   remove-merchant <route> <G...>
//   update-route <route> --bps <n> --cost <huella> --active <true|false>
//   set-platform <G...> <bps>
//   set-max-paid <usdc>
//   set-admin <G...>
//
// Por defecto firma con ISSUER_SECRET y envía por el RPC de la red resuelta
// (server/network.js: testnet salvo STELLAR_NETWORK=mainnet +
// CONFIRM_MAINNET=yes-i-know). Con --xdr-out arma + simula + ensambla e imprime
// el XDR sin firmar ni enviar, para que lo firme la multifirma de mainnet
// (D3) en una herramienta externa como Stellar Laboratory.
//
// El contract id sale de ROUTES_CONTRACT_ID o de data/soroban-<network>.json
// (lo escribe soroban-deploy.js).

import dotenv from 'dotenv';
import {
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc
} from '@stellar/stellar-sdk';
import { resolveNetwork } from '../server/network.js';
import { describeContractError } from '../server/routesErrors.js';
import {
  SOROBAN_TX_FEE,
  addressScVal,
  createRpcServer,
  i128ScVal,
  noneScVal,
  routeIdScVal,
  routesContractId,
  sendAndPoll,
  simulateRead,
  sorobanSourceKeypair,
  u32ScVal
} from '../server/soroban.js';

dotenv.config({ quiet: true });

const TX_FEE = SOROBAN_TX_FEE;

function usage() {
  console.error(`Uso: node scripts/soroban-admin.js <comando> [args] [--xdr-out]

Comandos:
  show <route>                                             solo lectura (get_route + get_config)
  set-beneficiary <route> <G...> [--successor <G...>|--no-successor]
  activate-successor <route>
  add-merchant <route> <G...>
  remove-merchant <route> <G...>
  update-route <route> --bps <n> --cost <huella> --active <true|false>
  set-platform <G...> <bps>
  set-max-paid <usdc>
  set-admin <G...>`);
  process.exit(1);
}

function parseArgs(argv) {
  const xdrOut = argv.includes('--xdr-out');
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    if (arg === '--xdr-out') continue;
    const name = arg.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[name] = true;
    } else {
      flags[name] = next;
      i += 1;
    }
  }
  return { xdrOut, flags, positional };
}

function assertPub(value, label) {
  if (!StrKey.isValidEd25519PublicKey(value || '')) {
    throw new Error(`${label} no es una clave pública válida (G...): ${value}`);
  }
  return value;
}

function assertBps(value, label, max = 10_000) {
  const bps = Number(value);
  if (!Number.isInteger(bps) || bps < 0 || bps > max) {
    throw new Error(`${label} tiene que ser un entero entre 0 y ${max}: ${value}`);
  }
  return bps;
}

// Decimal (máx. 7 decimales) → stroops BigInt. Nunca floats (PRD §10.7).
function toStroops(value, label) {
  const text = String(value);
  if (!/^\d+(\.\d{1,7})?$/.test(text)) {
    throw new Error(`${label} tiene que ser un número con hasta 7 decimales: ${value}`);
  }
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 10_000_000n + BigInt((fraction + '0000000').slice(0, 7));
}

const sourceKeypair = sorobanSourceKeypair;

async function runInvocation(rpcServer, account, net, contractId, fn, args, xdrOut) {
  const tx = new TransactionBuilder(account, { fee: TX_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args }))
    .setTimeout(120)
    .build();
  const sim = await rpcServer.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`${fn}: la simulación falló — ${describeContractError(sim.error)}`);
  }
  const assembled = rpc.assembleTransaction(tx, sim).build();

  if (xdrOut) {
    console.log('XDR sin firmar (ensamblado con auth y recursos simulados):');
    console.log(assembled.toXDR());
    console.log('\nNo se envió nada. Firmalo con la cuenta administradora (multifirma en');
    console.log('mainnet, p. ej. en Stellar Laboratory) y envialo desde ahí.');
    return null;
  }

  assembled.sign(sourceKeypair());
  const { hash: txHash } = await sendAndPoll(rpcServer, assembled, fn);
  console.log(`${fn}: ok. tx=${txHash}`);
  console.log(`${net.explorerBase}/tx/${txHash}`);
  return txHash;
}

async function main() {
  const { xdrOut, flags, positional } = parseArgs(process.argv.slice(2));
  const [command, ...rest] = positional;
  if (!command) usage();

  const net = resolveNetwork(process.env);
  const rpcServer = createRpcServer(net);
  const contractId = routesContractId(net);
  const sourcePub = process.env.ISSUER_PUB || (process.env.ISSUER_SECRET ? Keypair.fromSecret(process.env.ISSUER_SECRET).publicKey() : null);
  if (!sourcePub) throw new Error('Falta ISSUER_PUB en .env (cuenta fuente para simular/enviar).');
  const sourceAccount = await rpcServer.getAccount(sourcePub);

  switch (command) {
    case 'show': {
      const [id] = rest;
      if (!id) usage();
      const [route, config] = await Promise.all([
        simulateRead(rpcServer, sourcePub, net, contractId, 'get_route', [routeIdScVal(id)]),
        simulateRead(rpcServer, sourcePub, net, contractId, 'get_config', [])
      ]);
      if (!route) {
        console.log(`La ruta "${id}" no existe en ${contractId}.`);
      } else {
        console.log(`Ruta "${id}" en ${contractId}:`);
        console.log(`  beneficiary:      ${route.beneficiary}`);
        console.log(`  successor:        ${route.successor ?? '(ninguno)'}`);
        console.log(`  contribution_bps: ${route.contribution_bps}`);
        console.log(`  huella_cost:      ${route.huella_cost} stroops`);
        console.log(`  active:           ${route.active}`);
      }
      console.log('Config del contrato:');
      console.log(`  admin:        ${config.admin}`);
      console.log(`  usdc:         ${config.usdc}`);
      console.log(`  huella:       ${config.huella}`);
      console.log(`  platform:     ${config.platform}`);
      console.log(`  platform_bps: ${config.platform_bps}`);
      console.log(`  max_paid:     ${config.max_paid} stroops`);
      console.log(`  explorer:     ${net.explorerBase}/contract/${contractId}`);
      return;
    }
    case 'set-beneficiary': {
      const [id, beneficiary] = rest;
      if (!id || !beneficiary) usage();
      if (flags.successor && flags['no-successor']) throw new Error('Elegí --successor o --no-successor, no ambos.');
      let successor = noneScVal();
      if (flags.successor) {
        successor = addressScVal(assertPub(flags.successor, 'El sucesor'));
      } else if (!flags['no-successor']) {
        // Sin flag explícita se conserva el sucesor actual (decisión registrada
        // en doc/producto/DECISIONES.md).
        const route = await simulateRead(rpcServer, sourcePub, net, contractId, 'get_route', [routeIdScVal(id)]);
        if (!route) throw new Error(`La ruta "${id}" no existe.`);
        successor = route.successor ? addressScVal(route.successor) : noneScVal();
        console.log(`Sin --successor/--no-successor: se conserva el sucesor actual (${route.successor ?? 'ninguno'}).`);
      }
      await runInvocation(rpcServer, sourceAccount, net, contractId, 'set_beneficiary', [
        routeIdScVal(id), addressScVal(assertPub(beneficiary, 'El beneficiario')), successor
      ], xdrOut);
      return;
    }
    case 'activate-successor': {
      const [id] = rest;
      if (!id) usage();
      await runInvocation(rpcServer, sourceAccount, net, contractId, 'activate_successor', [routeIdScVal(id)], xdrOut);
      return;
    }
    case 'add-merchant':
    case 'remove-merchant': {
      const [id, merchant] = rest;
      if (!id || !merchant) usage();
      await runInvocation(rpcServer, sourceAccount, net, contractId, command.replace('-', '_'), [
        routeIdScVal(id), addressScVal(assertPub(merchant, 'El comercio'))
      ], xdrOut);
      return;
    }
    case 'update-route': {
      const [id] = rest;
      if (!id || flags.bps === undefined || flags.cost === undefined || flags.active === undefined) usage();
      if (!['true', 'false'].includes(flags.active)) throw new Error('--active tiene que ser true o false');
      await runInvocation(rpcServer, sourceAccount, net, contractId, 'update_route', [
        routeIdScVal(id),
        u32ScVal(assertBps(flags.bps, '--bps')),
        i128ScVal(toStroops(flags.cost, '--cost')),
        nativeToScVal(flags.active === 'true', { type: 'bool' })
      ], xdrOut);
      return;
    }
    case 'set-platform': {
      const [platform, bps] = rest;
      if (!platform || bps === undefined) usage();
      await runInvocation(rpcServer, sourceAccount, net, contractId, 'set_platform', [
        addressScVal(assertPub(platform, 'La cuenta plataforma')),
        u32ScVal(assertBps(bps, 'Los bps', 500))
      ], xdrOut);
      return;
    }
    case 'set-max-paid': {
      const [amount] = rest;
      if (!amount) usage();
      await runInvocation(rpcServer, sourceAccount, net, contractId, 'set_max_paid', [
        i128ScVal(toStroops(amount, 'El tope'))
      ], xdrOut);
      return;
    }
    case 'set-admin': {
      const [newAdmin] = rest;
      if (!newAdmin) usage();
      await runInvocation(rpcServer, sourceAccount, net, contractId, 'set_admin', [
        addressScVal(assertPub(newAdmin, 'El nuevo admin'))
      ], xdrOut);
      return;
    }
    default:
      usage();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
