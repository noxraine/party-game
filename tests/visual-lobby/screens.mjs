// Скриншоты экранов лобби-лестницы (GRO-17) headless Chrome, без новых
// зависимостей: статический сервер на node:http поверх dist/ обоих клиентов
// (сборку делает check build). One-shot `google-chrome --headless=new
// --screenshot` в этом окружении виснет даже на about:blank (Chrome 156,
// проверено tests/visual-lobby/probe.mjs), поэтому кадры снимаются через CDP:
// --remote-debugging-port=0 + встроенный WebSocket Node (>=22),
// Page.navigate → loadEventFired → document.fonts.ready → captureScreenshot.
// ТВ 1920×1080: ?dev=lobby (play/room n=2,6,10/countdown n=6), ?dev=grid&n=10
// (1080p и 720p); телефон 390×844: ?dev=join (name/color/ingame vip/ingame/late).
// Вывод: SCREENS_DIR (по умолчанию tests/visual-lobby/out/). Кадр < 20 КБ —
// ошибка (пустой/белый экран). Печатает VISUAL LOBBY SCREENS PASSED.
// Запуск: node orchestration/lib/check.mjs tests/visual-lobby/screens.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.SCREENS_DIR
  ? path.resolve(process.env.SCREENS_DIR)
  : path.join(ROOT, 'tests/visual-lobby/out');
const CHROME = process.env.CHROME_BIN ?? '/usr/bin/google-chrome';
const MIN_BYTES = 20_000;

if (typeof WebSocket !== 'function') {
  console.error('FAIL: нужен Node >= 22 со встроенным WebSocket (CDP-скриншоты)');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function serveDist(dir) {
  if (!fs.existsSync(path.join(dir, 'index.html'))) {
    console.error(`FAIL: нет ${dir}/index.html — сначала node orchestration/lib/check.mjs build`);
    process.exit(1);
  }
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      let file = path.normalize(path.join(dir, urlPath));
      if (!file.startsWith(dir)) {
        res.writeHead(403);
        res.end();
        return;
      }
      // SPA fallback: всё, что не файл, отдаёт index.html (query-роутинг dev-превью).
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(dir, 'index.html');
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

const SHOTS = [
  { name: 'tv-lobby-play', app: 'host', query: '?dev=lobby&step=play', w: 1920, h: 1080 },
  { name: 'tv-lobby-room-n2', app: 'host', query: '?dev=lobby&step=room&n=2', w: 1920, h: 1080 },
  { name: 'tv-lobby-room-n6', app: 'host', query: '?dev=lobby&step=room&n=6', w: 1920, h: 1080 },
  { name: 'tv-lobby-room-n10', app: 'host', query: '?dev=lobby&step=room&n=10', w: 1920, h: 1080 },
  { name: 'tv-lobby-countdown-n6', app: 'host', query: '?dev=lobby&step=countdown&n=6', w: 1920, h: 1080 },
  { name: 'phone-join-name', app: 'player', query: '?dev=join&step=name', w: 390, h: 844 },
  { name: 'phone-color-n6', app: 'player', query: '?dev=join&step=color&n=6', w: 390, h: 844 },
  { name: 'phone-ingame-vip-n6', app: 'player', query: '?dev=join&step=ingame&vip=1&n=6', w: 390, h: 844 },
  { name: 'phone-ingame-n6', app: 'player', query: '?dev=join&step=ingame&n=6', w: 390, h: 844 },
  { name: 'phone-late', app: 'player', query: '?dev=join&step=late', w: 390, h: 844 },
  { name: 'tv-grid-n10-1080', app: 'host', query: '?dev=grid&n=10', w: 1920, h: 1080 },
  { name: 'tv-grid-n10-720', app: 'host', query: '?dev=grid&n=10', w: 1280, h: 720 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!fs.existsSync(CHROME)) {
  console.error(`FAIL: headless Chrome не найден: ${CHROME}`);
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

const hostSrv = await serveDist(path.join(ROOT, 'client-host/dist'));
const playerSrv = await serveDist(path.join(ROOT, 'client-player/dist'));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gurt-chrome-'));
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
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

function cleanup() {
  try { chrome.kill('SIGKILL'); } catch {}
  hostSrv.srv.close();
  playerSrv.srv.close();
  fs.rmSync(profile, { recursive: true, force: true });
}

// Ждём DevToolsActivePort: браузер поднял CDP-эндпоинт.
let portFile = '';
for (let i = 0; i < 60; i++) {
  await sleep(250);
  const f = path.join(profile, 'DevToolsActivePort');
  if (fs.existsSync(f)) {
    portFile = fs.readFileSync(f, 'utf8');
    break;
  }
  if (chrome.exitCode !== null) break;
}
if (!portFile) {
  console.error(`FAIL: Chrome не поднял CDP (exit=${chrome.exitCode})`);
  console.error(chromeLog.split('\n').filter((l) => l && !l.includes('dbus')).slice(-10).join('\n'));
  cleanup();
  process.exit(1);
}
const [dbgPort, wsPath] = portFile.trim().split('\n');
const ws = new WebSocket(`ws://127.0.0.1:${dbgPort}${wsPath}`);
let nextId = 1;
const pending = new Map();
const loadEvents = new Set(); // sessionId, у которых случился Page.loadEventFired
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Page.loadEventFired' && msg.sessionId) {
    loadEvents.add(msg.sessionId);
  }
};
function send(method, params = {}, sessionId, timeoutMs = 25_000) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, (msg) => (msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)));
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }
    }, timeoutMs);
  });
}
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => reject(new Error('CDP WebSocket error'));
});

async function takeShot(shot) {
  const port = shot.app === 'host' ? hostSrv.port : playerSrv.port;
  const url = `http://127.0.0.1:${port}/${shot.query}`;
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  try {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send(
      'Emulation.setDeviceMetricsOverride',
      { width: shot.w, height: shot.h, deviceScaleFactor: 1, mobile: shot.app === 'player' },
      sessionId,
    );
    await send('Page.navigate', { url }, sessionId);
    for (let i = 0; i < 200 && !loadEvents.has(sessionId); i++) await sleep(50);
    if (!loadEvents.has(sessionId)) throw new Error('loadEventFired не дождались за 10s');
    // Шрифты (Google Fonts) и кадр React после динамического импорта превью.
    await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => 1)', awaitPromise: true }, sessionId);
    await sleep(600);
    const rootKids = await send(
      'Runtime.evaluate',
      { expression: 'document.getElementById("root")?.children.length ?? 0', returnByValue: true },
      sessionId,
    );
    if (!rootKids.result?.value) throw new Error('#root пуст — превью не отрендерилось');
    const shotData = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    const file = path.join(OUT, `${shot.name}.png`);
    fs.writeFileSync(file, Buffer.from(shotData.data, 'base64'));
    return { file, size: fs.statSync(file).size, url };
  } finally {
    await send('Target.closeTarget', { targetId }).catch(() => {});
  }
}

let failed = 0;
for (const shot of SHOTS) {
  try {
    const { file, size, url } = await takeShot(shot);
    if (size < MIN_BYTES) {
      failed += 1;
      console.error(`FAIL: ${shot.name} (${shot.w}x${shot.h}) size=${size}B — пустой/белый кадр (<20KB)`);
    } else {
      console.log(`ok: ${path.basename(file)} ${shot.w}x${shot.h} ${size}B ${url}`);
    }
  } catch (e) {
    failed += 1;
    console.error(`FAIL: ${shot.name} (${shot.w}x${shot.h}) ${e.message}`);
  }
}

ws.close();
cleanup();
if (failed > 0) {
  console.error(`VISUAL LOBBY SCREENS FAILED: ${failed}/${SHOTS.length}`);
  process.exit(1);
}
console.log(`VISUAL LOBBY SCREENS PASSED: ${SHOTS.length} кадров в ${OUT}`);
process.exit(0);
