// Click-through real del canje por contrato en Chrome headless (CDP puro,
// sin dependencias — Node >= 22 trae WebSocket). Levanta el server con
// REDEEM_MODE=contract sirviendo web/dist, precarga una wallet descartable en
// localStorage del navegador, la onboardea + registra las 3 visitas por HTTP,
// abre /canjear y hace click en "Canjear mis Huellas": el canje lo firma el
// código real del frontend (web/src/lib/authEntry.js dentro de wallet.js).
// Uso: node scripts/redeem-browser-smoke.js [--shot <ruta.png>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { config } from '../server/config.js';
import { stops } from '../server/content.js';
import { stopCode } from '../server/visits.js';
import { readFileSync } from 'node:fs';

const apiPort = Number(process.env.SMOKE_API_PORT || 3300);
const apiBase = `http://localhost:${apiPort}`;
const shotPath = process.argv.includes('--shot')
  ? process.argv[process.argv.indexOf('--shot') + 1]
  : path.join('data', 'redeem-browser-smoke.png');
const deployInfo = JSON.parse(readFileSync(`data/soroban-${config.network}.json`, 'utf8'));
const contractId = deployInfo.routesContractId || deployInfo.contractId;

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERT: ${message}`);
}

async function parseResponse(res) {
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || `HTTP ${res.status}`);
    err.code = json?.error?.code;
    err.status = res.status;
    throw err;
  }
  return json;
}

const postJson = (p, body) => fetch(`${apiBase}${p}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body)
}).then(parseResponse);
const getJson = (p) => fetch(`${apiBase}${p}`).then(parseResponse);

function signXdr(xdrStr, keypair) {
  const tx = TransactionBuilder.fromXDR(xdrStr, config.networkPassphrase);
  tx.sign(keypair);
  return tx.toXDR();
}

function chromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('No se encontró Chrome/Edge; definí CHROME_PATH');
  return found;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Cliente CDP mínimo sobre el WebSocket nativo de Node 22 (flatten sessions).
class Cdp {
  static async connect(debugPort) {
    for (let i = 0; i < 40; i += 1) {
      try {
        const targets = await fetch(`http://localhost:${debugPort}/json/list`).then((r) => r.json());
        const page = targets.find((t) => t.type === 'page');
        if (page) return new Cdp(page.webSocketDebuggerUrl);
      } catch { /* chrome todavía no levantó */ }
      await sleep(250);
    }
    throw new Error('Chrome no expuso CDP a tiempo');
  }

  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else resolve(msg.result);
      }
    };
  }

  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(`eval falló: ${JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails.text)}`);
    }
    return result.result?.value;
  }

  async waitFor(expression, timeoutMs = 120_000, label = expression) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await this.evaluate(expression)) return;
      await sleep(500);
    }
    throw new Error(`timeout esperando ${label}`);
  }
}

async function main() {
  console.log(`Contrato: ${contractId} | API ${apiBase}`);
  const serverProcess = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(apiPort), REDEEM_MODE: 'contract', ROUTES_CONTRACT_ID: contractId },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  const debugPort = 9223;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'empremta-chrome-'));
  const chrome = spawn(chromeBinary(), [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--window-size=420,900', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.on('data', (chunk) => process.stderr.write(`[chrome] ${chunk}`));
  try {
    for (let i = 0; i < 60; i += 1) {
      try { await getJson('/api/config'); break; } catch { await sleep(250); }
    }
    const cfg = await getJson('/api/config');
    assert(cfg.redeemMode === 'contract', `redeemMode ${cfg.redeemMode}`);
    console.log(`Server OK (platformBps=${cfg.platformBps})`);

    const cdp = await Cdp.connect(debugPort);
    await cdp.send('Page.enable');

    // Wallet fresco dentro del navegador real: precargamos la secreta en
    // localStorage para que web/src/lib/wallet.js la levante.
    const visitor = Keypair.random();
    console.log(`Visitante (en el navegador): ${visitor.publicKey()}`);
    await cdp.send('Page.navigate', { url: apiBase });
    await cdp.waitFor("document.readyState === 'complete'", 15_000, 'home load');
    await cdp.evaluate(`localStorage.setItem('rmm_secret', '${visitor.secret()}')`);

    // Onboarding + 3 visitas por HTTP (mismo payload que arma api.js).
    const onboard = await postJson('/api/onboard/build', { publicKey: visitor.publicKey() });
    await postJson('/api/onboard/submit', { signedXdr: signXdr(onboard.xdr, visitor) });
    for (const stop of stops) {
      const ts = Date.now();
      await postJson('/api/visit', {
        publicKey: visitor.publicKey(),
        stopId: stop.id,
        code: stopCode(stop.id),
        lat: stop.lat,
        lng: stop.lng,
        ts,
        signature: Buffer.from(visitor.sign(Buffer.from(`visita:${stop.id}:${ts}`, 'utf8'))).toString('base64')
      });
    }
    console.log('Onboarding + 3 visitas registradas');

    const ref = crypto.randomBytes(4).toString('hex').toUpperCase();
    const url = `${apiBase}/canjear?m=m1&monto=10000&ref=${ref}`;
    await cdp.send('Page.navigate', { url });
    // El botón aparece cuando el desglose está listo (build OK).
    await cdp.waitFor("[...document.querySelectorAll('button')].some((b) => !b.disabled && b.textContent.includes('Canjear mis Huellas'))", 60_000, 'botón Canjear habilitado');
    console.log('Desglose visible; la pantalla muestra:', await cdp.evaluate("[...document.querySelectorAll('.breakdown li')].map((li) => li.innerText).join(' | ')"));
    await cdp.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Canjear mis Huellas')).click()");
    await cdp.waitFor("document.body.innerText.includes('Canje hecho')", 150_000, 'pantalla "Canje hecho"');
    const success = await cdp.evaluate("document.querySelector('.success-panel')?.innerText || ''");
    console.log(`Pantalla final: ${success.split('\n').join(' | ')}`);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(shotPath), { recursive: true });
    fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
    console.log(`Screenshot: ${path.resolve(shotPath)}`);
    console.log('BROWSER SMOKE OK');
  } finally {
    chrome.kill();
    serverProcess.kill();
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch { /* el perfil descartable puede quedar locked por Chrome en Windows */ }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
