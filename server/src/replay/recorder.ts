import fs from 'node:fs';
import path from 'node:path';
import type { GameState, MatchDuration } from '@party-game/shared';
import { hashState } from '@party-game/shared';
import {
  GRACE_TIMER_PREFIX,
  PLAYER_GRACE_TIMER_PREFIX,
  getClock,
  setTimerFiredHook,
} from '../runtime';
import { getRoom, getRoomSeed } from '../rooms';
import type { Conn } from '../commands';

// Replay-лог партии: один файл на комнату в REPLAY_RECORD_DIR. Без переменной
// окружения рекордер полностью выключен и ничего не пишет.

type ReplayEvent =
  | {
      t: number;
      kind: 'input';
      conn: string;
      playerId: string | null;
      role: 'host' | 'player' | null;
      event: string;
      payload: unknown;
      seq: number;
    }
  // key присутствует только у grace-таймера: replay срабатывает по ключу,
  // чтобы ожидание ведущего не путалось с таймерами игр.
  | { t: number; kind: 'timer'; seq: number; key?: string }
  | {
      t: number;
      kind: 'disconnect';
      conn: string;
      playerId: string | null;
      role: 'host' | 'player' | null;
      seq: number;
    };

export interface ReplayFile {
  version: 1;
  code: string;
  seed: number;
  duration: MatchDuration;
  startedAt: number;
  // Токен мёртвой комнаты не секрет: нужен replay для room:reclaim_host.
  hostToken?: string;
  hostGraceMs?: number;
  // Токены игроков мёртвой комнаты — тоже для replay (room:reclaim_player).
  playerTokens?: { [connId: string]: string };
  playerGraceMs?: number;
  events: ReplayEvent[];
  final?: { t: number; seq: number; stateHash: string; phase: GameState['phase'] };
}

type RoomLog = Omit<ReplayFile, 'final'>;

let recordDir: string | undefined;
let getSeq: (code: string) => number = () => 0;
const logs = new Map<string, RoomLog>();
// room:create записывается до того, как известен код комнаты: событие
// откладывается и становится первым в логе после roomOpened.
const pendingInputs = new Map<string, ReplayEvent>();

export function initRecorder(deps: { getSeq: (code: string) => number }): void {
  getSeq = deps.getSeq;
  recordDir = process.env.REPLAY_RECORD_DIR || undefined;
  if (!recordDir) return;
  setTimerFiredHook((key) => {
    const isPlayerGrace = key.startsWith(PLAYER_GRACE_TIMER_PREFIX);
    const isGrace = key.startsWith(GRACE_TIMER_PREFIX);
    // player-grace:${code}:${playerId} / grace:${code} / просто ${code}.
    const code = isPlayerGrace
      ? key.slice(PLAYER_GRACE_TIMER_PREFIX.length).split(':')[0]
      : isGrace
        ? key.slice(GRACE_TIMER_PREFIX.length)
        : key;
    const log = logs.get(code);
    if (!log) return;
    const event: Extract<ReplayEvent, { kind: 'timer' }> = {
      t: getClock().now(),
      kind: 'timer',
      seq: getSeq(code),
    };
    if (isGrace || isPlayerGrace) event.key = key;
    log.events.push(event);
  });
}

function inputEvent(
  conn: Conn,
  event: string,
  payload: unknown,
  t: number,
  seq: number,
): ReplayEvent {
  return {
    t,
    kind: 'input',
    conn: conn.id,
    playerId: conn.playerId ?? null,
    role: conn.role ?? null,
    event,
    payload: payload === undefined ? null : structuredClone(payload),
    seq,
  };
}

export function recordInput(conn: Conn, event: string, payload: unknown): void {
  if (!recordDir) return;
  const t = getClock().now();
  if (event === 'room:create') {
    pendingInputs.set(conn.id, inputEvent(conn, event, payload, t, 0));
    return;
  }
  let code: string | undefined;
  if (
    event === 'room:join' ||
    event === 'room:reclaim_host' ||
    event === 'room:reclaim_player'
  ) {
    const raw = (payload as { code?: unknown } | null | undefined)?.code;
    const candidate = typeof raw === 'string' ? raw.trim() : '';
    code = candidate && getRoom(candidate) ? candidate : undefined;
  } else {
    code = conn.roomCode;
  }
  if (!code) return;
  const log = logs.get(code);
  if (!log) return;
  // Закрывающие события ведущего (уход/пересоздание комнаты) не попадают
  // в лог закрываемой комнаты: final фиксируется до их обработки.
  if (
    code === conn.roomCode &&
    conn.role === 'host' &&
    (event === 'room:leave' || event === 'room:join')
  ) {
    return;
  }
  log.events.push(inputEvent(conn, event, payload, t, getSeq(code)));
}

export function roomOpened(
  code: string,
  conn: Conn,
  extras?: { hostToken?: string; hostGraceMs?: number; playerGraceMs?: number },
): void {
  if (!recordDir) return;
  const room = getRoom(code);
  const seed = getRoomSeed(code);
  if (!room || seed === undefined) return;
  const first = pendingInputs.get(conn.id);
  pendingInputs.delete(conn.id);
  // room:create записан до обработки, когда роль ещё не назначена;
  // создатель комнаты по определению становится ведущим.
  if (first && first.kind === 'input') {
    first.role = conn.role ?? null;
    first.playerId = conn.playerId ?? null;
  }
  logs.set(code, {
    version: 1,
    code,
    seed,
    duration: room.duration,
    startedAt: first ? first.t : getClock().now(),
    ...(extras?.hostToken !== undefined ? { hostToken: extras.hostToken } : {}),
    ...(extras?.hostGraceMs !== undefined ? { hostGraceMs: extras.hostGraceMs } : {}),
    ...(extras?.playerGraceMs !== undefined ? { playerGraceMs: extras.playerGraceMs } : {}),
    events: first ? [first] : [],
  });
}

// Токен известен только после успешного room:join — дописывается в заголовок.
export function recordPlayerToken(code: string, connId: string, token: string): void {
  if (!recordDir) return;
  const log = logs.get(code);
  if (!log) return;
  (log.playerTokens ??= {})[connId] = token;
}

export function recordDisconnect(conn: Conn): void {
  if (!recordDir || !conn.roomCode) return;
  const log = logs.get(conn.roomCode);
  if (!log) return;
  log.events.push({
    t: getClock().now(),
    kind: 'disconnect',
    conn: conn.id,
    playerId: conn.playerId ?? null,
    role: conn.role ?? null,
    seq: getSeq(conn.roomCode),
  });
}

export function snapshot(code: string): ReplayFile | undefined {
  const log = logs.get(code);
  const room = getRoom(code);
  if (!log || !room) return undefined;
  return {
    ...log,
    events: [...log.events],
    final: {
      t: getClock().now(),
      seq: getSeq(code),
      stateHash: hashState(room),
      phase: room.game.phase,
    },
  };
}

export function finalize(code: string): void {
  if (!recordDir) return;
  const log = logs.get(code);
  if (!log) return;
  const snap = snapshot(code);
  logs.delete(code);
  if (!snap) return;
  try {
    fs.mkdirSync(recordDir, { recursive: true });
    fs.writeFileSync(
      path.join(recordDir, `${code}.json`),
      JSON.stringify(snap, null, 2),
    );
  } catch (err) {
    console.error(`replay record failed for room ${code}:`, err);
  }
}
