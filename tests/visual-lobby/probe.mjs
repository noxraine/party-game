// Временная диагностика headless Chrome: one-shot --screenshot виснет даже на
// about:blank. Проверяем, жив ли браузер через CDP (remote-debugging-port +
// встроенный WebSocket Node 24): Target.createTarget → Page.loadEventFired →
// Page.captureScreenshot. Если CDP отвечает — скриншоты можно снимать так.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
fs.mkdirSync(OUT, { recursive: true });
const CHROME = '/usr/bin/google-chrome';

function serveDist(dir) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      let file = path.normalize(path.join(dir, urlPath));
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
      const ext = path.extname(file);
      const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
      res.writeHead(200, { 'content-type': mime[ext] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const hostSrv = await serveDist(path.join(ROOT, 'client-host/dist'));
const profile = fs.mkdtempSync('/tmp/gurt-cdp-');
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
let chromeLog = '';
chrome.stdout.on('data', (d) => (chromeLog += d));
chrome.stderr.on('data', (d) => (chromeLog += d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let portFile = '';
for (let i = 0; i < 60; i++) {
  await sleep(500);
  const f = path.join(profile, 'DevToolsActivePort');
  if (fs.existsSync(f)) {
    portFile = fs.readFileSync(f, 'utf8');
    break;
  }
  if (chrome.exitCode !== null) break;
}
console.log(`DevToolsActivePort: ${JSON.stringify(portFile)} exit=${chrome.exitCode} after poll`);
if (!portFile) {
  console.log('chrome log tail:', chromeLog.split('\n').filter((l) => l && !l.includes('dbus')).slice(-8).join('\n'));
  chrome.kill('SIGKILL');
  hostSrv.srv.close();
  process.exit(1);
}
const [port, wsPath] = portFile.trim().split('\n');
const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
let nextId = 1;
const pending = new Map();
const events = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method) {
    events.push(msg);
  }
};
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, (msg) => (msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)));
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }
    }, 20_000);
  });
await new Promise((r, j) => {
  ws.onopen = r;
  ws.onerror = j;
});
console.log('CDP connected');
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
const url = `http://127.0.0.1:${hostSrv.port}/?dev=lobby&step=play`;
const t = Date.now();
await send('Page.navigate', { url }, sessionId);
for (let i = 0; i < 100; i++) {
  await sleep(100);
  if (events.some((e) => e.method === 'Page.loadEventFired')) break;
}
console.log(`loadEventFired=${events.some((e) => e.method === 'Page.loadEventFired')} ms=${Date.now() - t}`);
await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => 1)', awaitPromise: true }, sessionId);
await sleep(500);
const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
const file = path.join(OUT, 'p-cdp-lobby-play.png');
fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
console.log(`CDP screenshot: ${fs.statSync(file).size}B ${file}`);
const title = await send('Runtime.evaluate', { expression: 'document.title + " | root children: " + document.getElementById("root").children.length', returnByValue: true }, sessionId);
console.log(`page: ${title.result?.value}`);
ws.close();
chrome.kill('SIGKILL');
hostSrv.srv.close();
fs.rmSync(profile, { recursive: true, force: true });
process.exit(0);
