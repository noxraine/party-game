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

// Детектор замирания машины: простой событийного цикла >3с между тиками —
// это пауза VM/машины, а не работа теста. activeNow() вычитает такие паузы,
// чтобы бюджеты ожиданий мерили активное время шага: заморозка не съедает
// запас, а вечный стопор по-прежнему ловится за тот же бюджет.
const FREEZE_GAP_MS = 3000;
let lastTick = Date.now();
let frozenMs = 0;

function accountFreeze(): void {
  const now = Date.now();
  if (now - lastTick > FREEZE_GAP_MS) frozenMs += now - lastTick;
  lastTick = now;
}

setInterval(accountFreeze, 250).unref();

export function activeNow(): number {
  // Вычет паузы машины в момент проверки: после пробуждения цикл waitFor/
  // withDeadline может сработать раньше интервала 250 мс и счесть бюджет
  // исчерпанным, хотя активного времени почти не прошло.
  accountFreeze();
  return Date.now() - frozenMs;
}

// Тестовый запас на паузу машины (~15–30с опоздания сторожа), не длительность
// фазы. Дедлайны ниже считаются по activeNow: просроченный после заморозки
// setTimeout не должен валить тест раньше, чем придёт ack.
const CONNECT_TIMEOUT_MS = 45_000;
const EMIT_TIMEOUT_MS = 45_000;

// Дедлайн на активном времени вместо голого setTimeout: после паузы машины
// голый таймер срабатывает мгновенно и обгоняет ack/событие.
function withDeadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    p.then(
      (v) => {
        if (!settled) {
          settled = true;
          resolve(v);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      },
    );
    void (async () => {
      const start = activeNow();
      while (!settled) {
        await wait(100);
        if (settled) return;
        if (activeNow() - start > ms) {
          settled = true;
          reject(new Error(`${label} (${ms}ms)`));
          return;
        }
      }
    })();
  });
}

export async function connect(): Promise<Socket> {
  // reconnection:false — авто-переподключение socket.io путает тесты
  // явного reclaim (старый сокет не должен сам возвращаться).
  const s = io(baseUrl, { transports: ['websocket'], reconnection: false });
  try {
    await withDeadline(
      new Promise<void>((resolve, reject) => {
        s.on('connect', () => resolve());
        s.on('connect_error', (err) => reject(err));
      }),
      CONNECT_TIMEOUT_MS,
      `connect timeout ${baseUrl}`,
    );
  } catch (err) {
    s.disconnect();
    throw err;
  }
  return s;
}

export function emit(s: Socket, event: string, payload?: unknown): Promise<Ack> {
  const acked = new Promise<Ack>((resolve) => {
    const ack = (res: Ack) => resolve(res);
    if (payload === undefined) s.emit(event, ack);
    else s.emit(event, payload, ack);
  });
  return withDeadline(acked, EMIT_TIMEOUT_MS, `emit timeout: ${event}`);
}

export async function healthOk(): Promise<boolean> {
  try {
    // Тестовый запас на паузу машины, не длительность фазы.
    const r = await fetch(baseUrl, { signal: AbortSignal.timeout(15_000) });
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
  // Бюджет — активное время (паузы машины вычтены детектором выше).
  const start = activeNow();
  while (activeNow() - start < timeoutMs) {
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
