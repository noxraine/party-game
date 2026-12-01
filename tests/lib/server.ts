// Собственный сервер для детерминированных тестов: свободный порт, заданный
// SERVER_SEED и свой каталог replay-записей. SMOKE_URL обёртки игнорируется —
// адрес переопределяется через setBaseUrl. Процесс убивается при любом выходе
// теста (process.on('exit')) и явным stop().
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setBaseUrl, wait } from './net';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

export interface TestServer {
  url: string;
  replayDir: string;
  stop(): void;
  // Накопленный stdout/stderr сервера: диагностика падений/зависаний.
  log(): string;
}

// extraEnv — дополнительные переменные сервера (например PLAYER_GRACE_MS);
// существующие вызовы с одним сидом не меняются.
export async function startSeededServer(
  seed: number,
  extraEnv?: Record<string, string>,
): Promise<TestServer> {
  const port = await freePort();
  const replayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gurt-seeded-'));
  const child = spawn(TSX, ['server/src/index.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      SERVER_SEED: String(seed),
      REPLAY_RECORD_DIR: replayDir,
      ...extraEnv,
    },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const stop = (): void => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {}
  };
  process.on('exit', stop);
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    await wait(500);
    if (child.exitCode !== null) break;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (r.ok) {
        setBaseUrl(url);
        return { url, replayDir, stop, log: () => log };
      }
    } catch {}
  }
  stop();
  throw new Error(`server failed to start on ${url}:\n${log.slice(-3000)}`);
}
