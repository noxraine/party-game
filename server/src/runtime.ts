import { randomInt } from 'node:crypto';

// Инжектируемые часы и сидируемый ГПСЧ: вся игровая логика берёт время
// через getClock() и случайность через roomRandom(code), чтобы replay
// мог подменить виртуальные часы и воспроизвести ту же последовательность.

interface RealTimerHandle {
  readonly kind: 'real';
  readonly timeout: NodeJS.Timeout;
}

interface VirtualTimerHandle {
  readonly kind: 'virtual';
  readonly due: number;
  readonly order: number;
  readonly roomCode: string;
  readonly fn: () => void;
}

export type TimerHandle = RealTimerHandle | VirtualTimerHandle;

export interface Clock {
  now(): number;
  setTimer(roomCode: string, fn: () => void, ms: number): TimerHandle;
  clearTimer(h: TimerHandle | undefined | null): void;
}

let timerFiredHook: (roomCode: string, t: number) => void = () => {};

export function setTimerFiredHook(
  fn?: (roomCode: string, t: number) => void,
): void {
  timerFiredHook = fn ?? (() => {});
}

let frozenNow: number | null = null;

export const realClock: Clock = {
  now: () => frozenNow ?? Date.now(),
  setTimer(roomCode, fn, ms) {
    const timeout = setTimeout(() => {
      withFrozenNow(() => {
        timerFiredHook(roomCode, realClock.now());
        fn();
      });
    }, ms);
    return { kind: 'real', timeout };
  },
  clearTimer(h) {
    if (h && h.kind === 'real') clearTimeout(h.timeout);
  },
};

let clock: Clock = realClock;

export function setClock(c: Clock): void {
  clock = c;
}

export function getClock(): Clock {
  return clock;
}

// Рекордер и игровая логика в рамках одного dispatch/срабатывания таймера
// должны видеть одно и то же время: иначе в replay все чтения равны
// записанному t, а в live Date.now() сдвигается — хеш состояния расходится.
// Вложенные вызовы используют значение внешнего; виртуальные часы детерминированы.
export function withFrozenNow<T>(fn: () => T): T {
  if (clock !== realClock || frozenNow !== null) return fn();
  frozenNow = Date.now();
  try {
    return fn();
  } finally {
    frozenNow = null;
  }
}

export interface VirtualClock extends Clock {
  advanceTo(t: number): void;
  fireNext(): boolean;
  pendingCount(): number;
}

export function createVirtualClock(startMs: number): VirtualClock {
  let current = startMs;
  let created = 0;
  const queue: VirtualTimerHandle[] = [];
  return {
    now: () => current,
    setTimer(roomCode, fn, ms) {
      const handle: VirtualTimerHandle = {
        kind: 'virtual',
        due: current + ms,
        order: created++,
        roomCode,
        fn,
      };
      queue.push(handle);
      return handle;
    },
    clearTimer(h) {
      if (!h || h.kind !== 'virtual') return;
      const index = queue.indexOf(h);
      if (index >= 0) queue.splice(index, 1);
    },
    advanceTo(t) {
      if (t > current) current = t;
    },
    fireNext() {
      let best = -1;
      for (let i = 0; i < queue.length; i++) {
        if (
          best < 0 ||
          queue[i].due < queue[best].due ||
          (queue[i].due === queue[best].due && queue[i].order < queue[best].order)
        ) {
          best = i;
        }
      }
      if (best < 0) return false;
      const [handle] = queue.splice(best, 1);
      if (handle.due > current) current = handle.due;
      handle.fn();
      return true;
    },
    pendingCount: () => queue.length,
  };
}

// mulberry32: быстрый детерминированный ГПСЧ, значения в [0, 1).
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const roomRngs = new Map<string, () => number>();

export function initRoomRng(code: string, seed: number): void {
  roomRngs.set(code, createRng(seed));
}

export function roomRandom(code: string): number {
  const rng = roomRngs.get(code);
  if (!rng) throw new Error(`Room RNG not initialized: ${code}`);
  return rng();
}

export function dropRoomRng(code: string): void {
  roomRngs.delete(code);
}

// Отдельный ГПСЧ процесса для кодов комнат и сидов: сид из SERVER_SEED
// или один раз из crypto.randomInt при старте.
const rawSeed = process.env.SERVER_SEED;
const parsedSeed = rawSeed === undefined || rawSeed === '' ? NaN : Number(rawSeed);
const serverSeed = Number.isFinite(parsedSeed) ? parsedSeed : randomInt(0, 2 ** 31);
const serverRng = createRng(serverSeed);

export function serverRandom(): number {
  return serverRng();
}
