import { randomInt } from 'node:crypto';

// Инжектируемые часы и сидируемый ГПСЧ: вся игровая логика берёт время
// через getClock() и случайность через roomRandom(code), чтобы replay
// мог подменить виртуальные часы и воспроизвести ту же последовательность.

interface RealTimerHandle {
  readonly kind: 'real';
  readonly key: string;
  readonly fn: () => void;
  timeout: NodeJS.Timeout | null;
  due: number;
  remaining: number;
}

interface VirtualTimerHandle {
  readonly kind: 'virtual';
  readonly order: number;
  readonly roomCode: string;
  readonly fn: () => void;
  due: number;
  remaining: number;
}

export type TimerHandle = RealTimerHandle | VirtualTimerHandle;

export interface Clock {
  now(): number;
  setTimer(roomCode: string, fn: () => void, ms: number): TimerHandle;
  clearTimer(h: TimerHandle | undefined | null): void;
  // Пауза всех таймеров ключа (остаток запоминается); новые таймеры ключа
  // во время паузы сразу ставятся на паузу. resume возобновляет с остатком.
  pauseRoom(roomCode: string): void;
  resumeRoom(roomCode: string): void;
}

// Grace-таймер ожидания ведущего живёт под отдельным ключом, чтобы пауза
// таймеров комнаты его не затрагивала.
export const GRACE_TIMER_PREFIX = 'grace:';

export function graceTimerKey(roomCode: string): string {
  return GRACE_TIMER_PREFIX + roomCode;
}

// Grace-таймер игрока живёт под своим ключом: пауза таймеров комнаты
// (отключение ТВ) не должна замораживать ожидание игрока и наоборот.
export const PLAYER_GRACE_TIMER_PREFIX = 'player-grace:';

export function playerGraceTimerKey(roomCode: string, playerId: string): string {
  return `${PLAYER_GRACE_TIMER_PREFIX}${roomCode}:${playerId}`;
}

let timerFiredHook: (key: string, t: number) => void = () => {};

export function setTimerFiredHook(
  fn?: (key: string, t: number) => void,
): void {
  timerFiredHook = fn ?? (() => {});
}

let frozenNow: number | null = null;

const realTimers = new Map<string, Set<RealTimerHandle>>();
const realPausedRooms = new Set<string>();

function debugTimers(): boolean {
  return process.env.DEBUG_TIMERS === '1';
}

function scheduleRealTimer(h: RealTimerHandle, ms: number): void {
  h.due = realClock.now() + ms;
  if (debugTimers()) {
    console.log(`timer set key=${h.key} ms=${ms} due=${h.due} now=${realClock.now()}`);
  }
  h.timeout = setTimeout(() => {
    if (debugTimers()) {
      console.log(`timer fire key=${h.key} due=${h.due} now=${Date.now()}`);
    }
    withFrozenNow(() => {
      realTimers.get(h.key)?.delete(h);
      timerFiredHook(h.key, realClock.now());
      // Исключение в колбэке не должно ронять процесс и мешать другим таймерам.
      try {
        h.fn();
      } catch (err) {
        console.error(`timer callback failed (room ${h.key}):`, err);
      }
    });
  }, ms);
}

export const realClock: Clock = {
  now: () => frozenNow ?? Date.now(),
  setTimer(roomCode, fn, ms) {
    const h: RealTimerHandle = {
      kind: 'real',
      key: roomCode,
      fn,
      timeout: null,
      due: 0,
      remaining: ms,
    };
    let set = realTimers.get(roomCode);
    if (!set) {
      set = new Set();
      realTimers.set(roomCode, set);
    }
    set.add(h);
    if (!realPausedRooms.has(roomCode)) scheduleRealTimer(h, ms);
    return h;
  },
  clearTimer(h) {
    if (!h || h.kind !== 'real') return;
    if (debugTimers()) {
      console.log(`timer clear key=${h.key} due=${h.due} now=${realClock.now()}`);
    }
    if (h.timeout) {
      clearTimeout(h.timeout);
      h.timeout = null;
    }
    realTimers.get(h.key)?.delete(h);
  },
  pauseRoom(roomCode) {
    if (realPausedRooms.has(roomCode)) return;
    if (debugTimers()) {
      console.log(`timer pause room=${roomCode} now=${realClock.now()}`);
    }
    realPausedRooms.add(roomCode);
    const now = realClock.now();
    for (const h of realTimers.get(roomCode) ?? []) {
      if (!h.timeout) continue;
      clearTimeout(h.timeout);
      h.timeout = null;
      h.remaining = Math.max(0, h.due - now);
    }
  },
  resumeRoom(roomCode) {
    if (!realPausedRooms.has(roomCode)) return;
    if (debugTimers()) {
      console.log(`timer resume room=${roomCode} now=${realClock.now()}`);
    }
    realPausedRooms.delete(roomCode);
    for (const h of realTimers.get(roomCode) ?? []) {
      if (!h.timeout) scheduleRealTimer(h, h.remaining);
    }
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
  // key задан → сработать должен ближайший таймер именно этого ключа
  // (replay воспроизводит записанный порядок срабатываний по ключам).
  fireNext(key?: string): boolean;
  pendingCount(): number;
}

export function createVirtualClock(startMs: number): VirtualClock {
  let current = startMs;
  let created = 0;
  const queue: VirtualTimerHandle[] = [];
  const pausedRooms = new Set<string>();
  const pausedTimers = new Map<string, VirtualTimerHandle[]>();
  return {
    now: () => current,
    setTimer(roomCode, fn, ms) {
      const handle: VirtualTimerHandle = {
        kind: 'virtual',
        due: current + ms,
        order: created++,
        roomCode,
        fn,
        remaining: ms,
      };
      if (pausedRooms.has(roomCode)) {
        const list = pausedTimers.get(roomCode) ?? [];
        list.push(handle);
        pausedTimers.set(roomCode, list);
      } else {
        queue.push(handle);
      }
      return handle;
    },
    clearTimer(h) {
      if (!h || h.kind !== 'virtual') return;
      const index = queue.indexOf(h);
      if (index >= 0) {
        queue.splice(index, 1);
        return;
      }
      const list = pausedTimers.get(h.roomCode);
      if (list) {
        const i = list.indexOf(h);
        if (i >= 0) list.splice(i, 1);
      }
    },
    pauseRoom(roomCode) {
      if (pausedRooms.has(roomCode)) return;
      pausedRooms.add(roomCode);
      const list = pausedTimers.get(roomCode) ?? [];
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].roomCode !== roomCode) continue;
        const [h] = queue.splice(i, 1);
        h.remaining = Math.max(0, h.due - current);
        list.unshift(h);
      }
      pausedTimers.set(roomCode, list);
    },
    resumeRoom(roomCode) {
      if (!pausedRooms.has(roomCode)) return;
      pausedRooms.delete(roomCode);
      const list = pausedTimers.get(roomCode) ?? [];
      pausedTimers.delete(roomCode);
      for (const h of list) {
        h.due = current + h.remaining;
        queue.push(h);
      }
    },
    advanceTo(t) {
      if (t > current) current = t;
    },
    fireNext(key?: string) {
      let best = -1;
      for (let i = 0; i < queue.length; i++) {
        if (key !== undefined && queue[i].roomCode !== key) continue;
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
      // Как и realClock: хук до колбэка, чтобы in-process запись на
      // виртуальных часах фиксировала срабатывания так же, как live.
      timerFiredHook(handle.roomCode, current);
      // Как и realClock: падение колбэка не роняет процесс/replay.
      try {
        handle.fn();
      } catch (err) {
        console.error(`timer callback failed (room ${handle.roomCode}):`, err);
      }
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
