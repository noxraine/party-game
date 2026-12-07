#!/usr/bin/env node
// Детерминированные проверки для пайплайна воркеров.
// Использование: node orchestration/lib/check.mjs <check> [<check> ...]
//   typecheck | build | smoke | smoke:fake | smoke:profit | art:lint | art:contrast | art:vectorize | tests/<path>.(mjs|ts) | server/scripts/<name>.mjs
// Скрипты и тесты запускаются через tsx, поэтому могут импортировать TS из shared/ и server/.
// Проверки, которым нужен сервер (smoke*, tests/*), поднимают СВОЙ сервер на
// свободном порту и передают его адрес через SMOKE_URL — поэтому они идут
// параллельно и не конфликтуют с dev-сервером на :3000.
// Это единственная shell-команда (кроме read-only git), которую воркеру
// разрешено запускать (см. orchestration/lib/shell-guard.mjs).
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHECK_TIMEOUT_MS = Number(process.env.CHECK_TIMEOUT_MS) || 8 * 60_000;
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const NAMED = {
  typecheck: { cmd: ['npm', 'run', 'typecheck'], server: false },
  build: { cmd: ['npm', 'run', 'build'], server: false },
  smoke: { cmd: [TSX, 'server/scripts/smoke.mjs'], server: true },
  'smoke:fake': { cmd: [TSX, 'server/scripts/smoke-fake-artist.mjs'], server: true },
  'smoke:profit': { cmd: [TSX, 'server/scripts/smoke-profit-sharing.mjs'], server: true },
  // Креативный отдел: локальные проверки без сети и без API генерации (orchestration/lib/art-check.mjs)
  'art:lint': { cmd: ['node', 'orchestration/lib/art-check.mjs', 'lint'], server: false },
  'art:contrast': { cmd: ['node', 'orchestration/lib/art-check.mjs', 'contrast'], server: false },
  'art:vectorize': { cmd: ['node', 'orchestration/lib/art-check.mjs', 'vectorize'], server: false },
};
const FILE_RE = /^(tests\/[A-Za-z0-9_\-/]+(\.[A-Za-z0-9_\-]+)*\.(mjs|ts)|server\/scripts\/[A-Za-z0-9_\-]+\.mjs)$/;

export function resolveCheck(name) {
  if (NAMED[name]) return NAMED[name];
  if (FILE_RE.test(name) && !name.includes('..')) {
    if (!fs.existsSync(path.join(ROOT, name))) return { missing: true };
    return { cmd: [TSX, name], server: true };
  }
  return null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function run(cmd, env, timeoutMs, onData) {
  return new Promise((resolve) => {
    const child = spawn(cmd[0], cmd.slice(1), { cwd: ROOT, env, detached: true });
    let out = '';
    const add = (d) => {
      out += d;
      onData?.(d);
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const t = setTimeout(() => {
      add(`\n[check] TIMEOUT after ${timeoutMs}ms\n`);
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(t);
      resolve({ code: code ?? 1, out });
    });
  });
}

async function startServer() {
  const port = await freePort();
  // Каталог для записей replay этого прогона: сервер пишет туда (если поддерживает
  // REPLAY_RECORD_DIR), тест читает тот же путь из env.
  const replayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gurt-replay-'));
  const child = spawn(TSX, ['server/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), REPLAY_RECORD_DIR: replayDir },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (child.exitCode !== null) break;
    try {
      const r = await fetch(url);
      if (r.ok) return { url, replayDir, stop: () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, log: () => log };
    } catch {}
  }
  try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  throw new Error(`server failed to start on ${url}:\n${log.slice(-3000)}`);
}

export async function runCheck(name, { quiet = false } = {}) {
  const spec = resolveCheck(name);
  const started = Date.now();
  if (!spec) return { name, ok: false, ms: 0, out: `unknown check "${name}"` };
  if (spec.missing) return { name, ok: false, ms: 0, out: `test file not found: ${name}` };
  let server = null;
  try {
    const env = { ...process.env, FORCE_COLOR: '0' };
    if (spec.server) {
      server = await startServer();
      env.SMOKE_URL = server.url;
      env.REPLAY_RECORD_DIR = server.replayDir;
    }
    const prefix = (d) => { if (!quiet) process.stdout.write(String(d).replace(/^(?=.)/gm, `[${name}] `)); };
    const r = await run(spec.cmd, env, CHECK_TIMEOUT_MS, prefix);
    let out = r.out;
    if (r.code !== 0 && server) out += `\n--- server log (tail) ---\n${server.log().slice(-2000)}`;
    return { name, ok: r.code === 0, ms: Date.now() - started, out };
  } catch (e) {
    return { name, ok: false, ms: Date.now() - started, out: String(e?.message ?? e) };
  } finally {
    server?.stop();
  }
}

// Сначала typecheck/build (последовательно), потом серверные проверки.
// CHECK_CONCURRENCY=N ограничивает число одновременных серверных проверок
// (1 = строго последовательно; по умолчанию — все сразу).
// Упавшая серверная проверка один раз перезапускается отдельно (без нагрузки
// соседей): PASS со второй попытки помечается как flaky, а не как падение.
// У flaky-pass поле `out` — вывод успешного повтора, `firstOut` — первой попытки.
// opts.runOne / opts.resolve — подмена для самотеста (не используется в проде).
export async function runChecks(names, opts = {}) {
  const runOne = opts.runOne ?? runCheck;
  const resolve = opts.resolve ?? resolveCheck;
  const results = [];
  const serial = names.filter((n) => !resolve(n)?.server);
  const withServer = names.filter((n) => resolve(n)?.server);
  for (const n of serial) results.push(await runOne(n, opts));
  const limit = Math.max(1, Number(process.env.CHECK_CONCURRENCY) || withServer.length || 1);
  const out = new Array(withServer.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, withServer.length) }, async () => {
    while (next < withServer.length) {
      const i = next++;
      out[i] = await runOne(withServer[i], opts);
    }
  }));
  const noRetry = Boolean(opts.noRetry ?? process.env.CHECK_NO_RETRY);
  for (let i = 0; i < out.length; i++) {
    if (out[i].ok || noRetry) continue;
    const first = out[i];
    const retry = await runOne(withServer[i], opts);
    if (retry.ok) {
      out[i] = { ...retry, flaky: true, firstOut: first.out, firstMs: first.ms };
    } else {
      out[i] = { ...retry, firstOut: first.out, firstMs: first.ms };
    }
  }
  results.push(...out);
  return results;
}

export function formatCheckLog(x) {
  const mark = x.ok ? (x.flaky ? 'PASS (flaky)' : 'PASS') : 'FAIL';
  let body = `=== ${x.name} ${mark} ${x.ms}ms\n`;
  if (x.firstOut != null) {
    const retryLabel = x.ok && x.flaky ? 'retry (passed)' : 'retry';
    body += `--- first attempt (${x.firstMs ?? '?'}ms) ---\n${x.firstOut}\n--- ${retryLabel} ---\n${x.out ?? ''}`;
  } else {
    body += x.out ?? '';
  }
  return body;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const names = process.argv.slice(2);
  if (names.length === 0) {
    console.error('usage: node orchestration/lib/check.mjs <typecheck|build|smoke|smoke:fake|smoke:profit|art:lint|art:contrast|art:vectorize|tests/<file>.(mjs|ts)|server/scripts/<file>.mjs> ...');
    process.exit(2);
  }
  const results = await runChecks(names);
  for (const r of results) console.log(`CHECK ${r.name} ${r.ok ? 'PASS' : 'FAIL'}${r.flaky ? ' (flaky)' : ''} ${r.ms}ms`);
  for (const r of results.filter((x) => !x.ok)) console.log(`\n--- ${r.name} FAILED (tail) ---\n${(r.out ?? '').slice(-3000)}`);
  // 0 = все проверки прошли (включая flaky-pass); 1 = есть hard-fail. См. README, Exit codes.
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
