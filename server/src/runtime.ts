import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Инжектируемые часы и сидируемый ГПСЧ: вся игровая логика берёт время
// через getClock() и случайность через roomRandom(code), чтобы replay
// мог подменить виртуальные часы и воспроизвести ту же последовательность.

interface RealTimerHandle {
  readonly kind: 'real';
  readonly id: number;
  readonly key: string;
  readonly fn: () => void;
  timeout: NodeJS.Timeout | null;
  due: number;
  remaining: number;
}

interface VirtualTimerHandle {
  readonly kind: 'virtual';
  readonly id: number;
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

// Постоянное debug-логирование таймеров (t30u). По умолчанию полностью
// выключено (production stdout/stderr чистые). Включение любым способом:
// DEBUG_TIMERS=1 (JSON-строки в stderr), TIMER_LOG_PATH=<file> (дописывание),
// REPLAY_RECORD_DIR=<dir> (ещё и <dir>/timer-debug.log), setTimerLogWriter(fn)
// (программный хук для in-process симуляций). Логирование не меняет поведение
// таймеров и не роняет процесс.
export type TimerLogEvent = 'start' | 'fire' | 'clear' | 'pause' | 'resume' | 'error';

let timerLogWriter: ((line: string) => void) | null = null;

export function setTimerLogWriter(fn?: (line: string) => void): void {
  timerLogWriter = fn ?? null;
}

// Фазу комнаты runtime сам не знает (rooms.ts зависит от runtime, не наоборот):
// rooms.ts регистрирует lookup при загрузке.
let phaseProvider: (roomCode: string) => string | undefined = () => undefined;

export function setTimerPhaseProvider(
  fn?: (roomCode: string) => string | undefined,
): void {
  phaseProvider = fn ?? (() => undefined);
}

let timerIdSeq = 0;

function roomCodeFromKey(key: string): string {
  if (key.startsWith(GRACE_TIMER_PREFIX)) return key.slice(GRACE_TIMER_PREFIX.length);
  if (key.startsWith(PLAYER_GRACE_TIMER_PREFIX)) {
    return key.slice(PLAYER_GRACE_TIMER_PREFIX.length).split(':')[0];
  }
  return key;
}

function logTimer(
  clockKind: 'real' | 'virtual',
  event: TimerLogEvent,
  key: string,
  id: number | null,
  extra?: Record<string, unknown>,
): void {
  try {
    const toStderr = process.env.DEBUG_TIMERS === '1';
    const logPath = process.env.TIMER_LOG_PATH;
    const replayDir = process.env.REPLAY_RECORD_DIR;
    if (!toStderr && !logPath && !replayDir && !timerLogWriter) return;
    const room = roomCodeFromKey(key);
    const line = JSON.stringify({
      t: Date.now(),
      clock: clockKind,
      room,
      phase: phaseProvider(room) ?? null,
      timer: key,
      id,
      event,
      ...extra,
    });
    if (toStderr) console.error(line);
    // Синхронная запись: тестовые серверы убиваются SIGKILL, буфер потока
    // потерял бы последние события перед зависанием.
    if (logPath) fs.appendFileSync(logPath, line + '\n');
    if (replayDir) fs.appendFileSync(path.join(replayDir, 'timer-debug.log'), line + '\n');
    timerLogWriter?.(line);
  } catch {
    // Сбой логирования не должен влиять на таймеры.
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? (err.stack ?? err.message) : String(err);
}

// Единый путь срабатывания реального таймера (setTimeout и watchdog).
// Guard по членству в очереди делает срабатывание идемпотентным: если
// watchdog уже снял таймер, запоздалый setTimeout не дублирует колбэк.
// Guard по паузе закрывает гонку, когда callback уже dequeued, а pauseRoom
// прошёл до его выполнения: таймер остаётся в очереди с остатком и
// сработает после resumeRoom.
function runRealTimer(h: RealTimerHandle, extra?: Record<string, unknown>): void {
  if (realPausedRooms.has(h.key)) return;
  const set = realTimers.get(h.key);
  if (!set?.has(h)) return;
  set.delete(h);
  if (h.timeout) {
    clearTimeout(h.timeout);
    h.timeout = null;
  }
  logTimer('real', 'fire', h.key, h.id, { due: h.due, now: Date.now(), ...extra });
  withFrozenNow(() => {
    timerFiredHook(h.key, realClock.now());
    // Исключение в колбэке не должно ронять процесс и мешать другим таймерам.
    try {
      h.fn();
    } catch (err) {
      logTimer('real', 'error', h.key, h.id, { error: errorText(err) });
      console.error(`timer callback failed (room ${h.key}):`, err);
    }
  });
}

function scheduleRealTimer(h: RealTimerHandle, ms: number): void {
  h.due = realClock.now() + ms;
  h.timeout = setTimeout(() => runRealTimer(h), ms);
}

export const realClock: Clock = {
  now: () => frozenNow ?? Date.now(),
  setTimer(roomCode, fn, ms) {
    const h: RealTimerHandle = {
      kind: 'real',
      id: timerIdSeq++,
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
    const paused = realPausedRooms.has(roomCode);
    logTimer('real', 'start', roomCode, h.id, {
      ms,
      due: realClock.now() + ms,
      paused,
    });
    if (!paused) scheduleRealTimer(h, ms);
    return h;
  },
  clearTimer(h) {
    if (!h || h.kind !== 'real') return;
    logTimer('real', 'clear', h.key, h.id, { due: h.due });
    if (h.timeout) {
      clearTimeout(h.timeout);
      h.timeout = null;
    }
    realTimers.get(h.key)?.delete(h);
  },
  pauseRoom(roomCode) {
    if (realPausedRooms.has(roomCode)) return;
    realPausedRooms.add(roomCode);
    const now = realClock.now();
    const set = realTimers.get(roomCode);
    logTimer('real', 'pause', roomCode, null, { timers: set?.size ?? 0 });
    for (const h of set ?? []) {
      if (!h.timeout) continue;
      clearTimeout(h.timeout);
      h.timeout = null;
      h.remaining = Math.max(0, h.due - now);
      logTimer('real', 'pause', h.key, h.id, { remaining: h.remaining, due: h.due });
    }
  },
  resumeRoom(roomCode) {
    if (!realPausedRooms.has(roomCode)) return;
    realPausedRooms.delete(roomCode);
    const set = realTimers.get(roomCode);
    logTimer('real', 'resume', roomCode, null, { timers: set?.size ?? 0 });
    for (const h of set ?? []) {
      if (!h.timeout) {
        // remaining === 0 (таймер был просрочен ещё до паузы) сработает
        // на ближайшем тике event loop, а не через HOST_GRACE_MS.
        scheduleRealTimer(h, h.remaining);
        logTimer('real', 'resume', h.key, h.id, { ms: h.remaining, due: h.due });
      }
    }
  },
};

// Catch-up просроченных реальных таймеров: после паузы машины/VM или
// задержки event loop setTimeout опаздывает на минуты. Если due уже прошёл,
// а ключ не на паузе хоста, срабатываем сразу, не дожидаясь запоздалого
// setTimeout. Комнаты на паузе (отключение ТВ) не трогаем; виртуальные
// часы живут своей очередью (advanceTo/fireNext) и здесь не участвуют.
export function catchUpOverdueRealTimers(): void {
  // Только свежее стенное время: realClock.now() может вернуть frozenNow
  // (заморозка live-dispatch), а выборка начала тика устаревает после паузы
  // машины/длинного колбэка — лог fire пишет Date.now(), и overdue расходился
  // бы со стенным лагом. Заморозка колбэка (withFrozenNow в runRealTimer)
  // остаётся: она нужна для совпадения хешей live и replay.
  const overdue: RealTimerHandle[] = [];
  for (const [key, set] of realTimers) {
    if (realPausedRooms.has(key)) continue;
    const now = Date.now();
    for (const h of set) {
      if (h.due <= now) overdue.push(h);
    }
  }
  overdue.sort((a, b) => a.due - b.due || a.id - b.id);
  for (const h of overdue) {
    // Колбэк предыдущего таймера мог поставить комнату на паузу или снять
    // этот таймер — runRealTimer перепроверяет членство в очереди.
    if (realPausedRooms.has(h.key)) continue;
    runRealTimer(h, { via: 'watchdog', overdue: Date.now() - h.due });
  }
}

const WATCHDOG_INTERVAL_MS = 1000;
// unref: watchdog не держит процесс живым (скрипты проверок завершаются сами).
setInterval(catchUpOverdueRealTimers, WATCHDOG_INTERVAL_MS).unref();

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
        id: timerIdSeq++,
        due: current + ms,
        order: created++,
        roomCode,
        fn,
        remaining: ms,
      };
      const paused = pausedRooms.has(roomCode);
      logTimer('virtual', 'start', roomCode, handle.id, {
        ms,
        due: handle.due,
        paused,
      });
      if (paused) {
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
      logTimer('virtual', 'clear', h.roomCode, h.id, { due: h.due });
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
        logTimer('virtual', 'pause', h.roomCode, h.id, { remaining: h.remaining, due: h.due });
      }
      pausedTimers.set(roomCode, list);
      logTimer('virtual', 'pause', roomCode, null, { timers: list.length });
    },
    resumeRoom(roomCode) {
      if (!pausedRooms.has(roomCode)) return;
      pausedRooms.delete(roomCode);
      const list = pausedTimers.get(roomCode) ?? [];
      pausedTimers.delete(roomCode);
      logTimer('virtual', 'resume', roomCode, null, { timers: list.length });
      for (const h of list) {
        h.due = current + h.remaining;
        queue.push(h);
        logTimer('virtual', 'resume', h.roomCode, h.id, { ms: h.remaining, due: h.due });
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
      logTimer('virtual', 'fire', handle.roomCode, handle.id, { due: handle.due, now: current });
      // Как и realClock: хук до колбэка, чтобы in-process запись на
      // виртуальных часах фиксировала срабатывания так же, как live.
      timerFiredHook(handle.roomCode, current);
      // Как и realClock: падение колбэка не роняет процесс/replay.
      try {
        handle.fn();
      } catch (err) {
        logTimer('virtual', 'error', handle.roomCode, handle.id, { error: errorText(err) });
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
