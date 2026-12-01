// Общие хелперы сокет-тестов: подключение к SMOKE_URL, emit с ack,
// ожидание условий, детерминированный ГПСЧ и валидный 1x1 PNG.
import { io, type Socket } from 'socket.io-client';
import type { Ack } from '@party-game/shared';

export const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';

let baseUrl = URL;

// Тесты с собственным сервером (tests/lib/server.ts) переопределяют адрес;
// по умолчанию остаётся SMOKE_URL.
export function setBaseUrl(url: string): void {
  baseUrl = url;
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const CONNECT_TIMEOUT_MS = 10_000;
const EMIT_TIMEOUT_MS = 10_000;

export async function connect(): Promise<Socket> {
  // reconnection:false — авто-переподключение socket.io путает тесты
  // явного reclaim (старый сокет не должен сам возвращаться).
  const s = io(baseUrl, { transports: ['websocket'], reconnection: false });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      s.disconnect();
      reject(new Error(`connect timeout ${baseUrl} (${CONNECT_TIMEOUT_MS}ms)`));
    }, CONNECT_TIMEOUT_MS);
    s.on('connect', () => {
      clearTimeout(t);
      resolve();
    });
    s.on('connect_error', (err) => {
      clearTimeout(t);
      reject(err);
    });
  });
  return s;
}

export function emit(s: Socket, event: string, payload?: unknown): Promise<Ack> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`emit timeout: ${event} (${EMIT_TIMEOUT_MS}ms)`)),
      EMIT_TIMEOUT_MS,
    );
    const ack = (res: Ack) => {
      clearTimeout(t);
      resolve(res);
    };
    if (payload === undefined) s.emit(event, ack);
    else s.emit(event, payload, ack);
  });
}

export async function healthOk(): Promise<boolean> {
  try {
    const r = await fetch(baseUrl, { signal: AbortSignal.timeout(3000) });
    const body = (await r.json()) as { status?: string };
    return r.ok && body.status === 'ok';
  } catch {
    return false;
  }
}

export async function waitFor(
  fn: () => boolean,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await wait(100);
  }
  die(`FAIL: не дождались за ${timeoutMs}ms: ${label}`);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
