import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Ack, ClientToServerEvents } from '@party-game/shared';
import {
  closeRoom,
  createRoom,
  getRoom,
  joinRoom,
  removePlayer,
  setPlayerConnected,
  updateRoom,
} from './rooms';
import * as recorder from './replay/recorder';
import { getClock, graceTimerKey, withFrozenNow, type TimerHandle } from './runtime';
import * as focal from '../games/focal-points';
import * as who from '../games/who-in-room';
import * as pd from '../games/prisoners-dilemma';
import * as fake from '../games/fake-artist';
import * as profit from '../games/profit-sharing';
import * as auction from '../games/auction';
import * as tragedy from '../games/tragedy-of-commons';
import * as match from '../games/match';

export interface Conn {
  id: string;
  roomCode?: string;
  playerId?: string;
  role?: 'host' | 'player';
}

export interface Transport {
  join(conn: Conn, code: string): void;
  leave(conn: Conn, code: string): void;
  sendFullState(conn: Conn): void;
}

export type CommandEvent = Exclude<keyof ClientToServerEvents, 'time:sync'>;

const parsedGraceMs = Number(process.env.HOST_GRACE_MS);
const HOST_GRACE_MS =
  Number.isFinite(parsedGraceMs) && parsedGraceMs > 0 ? parsedGraceMs : 300_000;

// Секрет возврата ведущего живёт только здесь: не в Room и не в broadcast.
const hostTokens = new Map<string, string>();
const hostSessions = new Map<string, { conn: Conn; transport: Transport }>();
const graceTimers = new Map<string, TimerHandle>();
const hostPausedAt = new Map<string, number>();
const roomGraceMs = new Map<string, number>();

function hostTokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function destroyRoom(code: string): void {
  const grace = graceTimers.get(code);
  if (grace) getClock().clearTimer(grace);
  graceTimers.delete(code);
  focal.cleanupRoom(code);
  who.cleanupRoom(code);
  pd.cleanupRoom(code);
  fake.cleanupRoom(code);
  profit.cleanupRoom(code);
  profit.forgetRoom(code);
  auction.cleanupRoom(code);
  tragedy.cleanupRoom(code);
  match.cleanupRoom(code);
  // Таймеры игр уже сняты cleanup'ами; сбрасываем флаг паузы часов.
  getClock().resumeRoom(code);
  hostTokens.delete(code);
  hostSessions.delete(code);
  hostPausedAt.delete(code);
  roomGraceMs.delete(code);
  closeRoom(code);
}

function leaveCurrentRoom(conn: Conn, transport: Transport): void {
  const { roomCode, playerId, role } = conn;
  if (!roomCode) return;
  transport.leave(conn, roomCode);
  if (role === 'host') {
    recorder.finalize(roomCode);
    destroyRoom(roomCode);
  } else if (playerId) {
    removePlayer(roomCode, playerId);
  }
  conn.roomCode = undefined;
  conn.playerId = undefined;
  conn.role = undefined;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Только проверка типов/формы payload: диапазоны и значения валидируют игры.
function isValidPayload(event: CommandEvent, payload: unknown): boolean {
  switch (event) {
    case 'room:leave':
    case 'room:request_full_state':
    case 'game:start':
    case 'game:next':
    case 'game:reset':
      return true;
    case 'room:create':
      // Рекордер пишет отсутствующий payload как null; replay передаёт его обратно.
      return (
        payload === undefined ||
        payload === null ||
        (isPlainObject(payload) &&
          (payload.duration === undefined || typeof payload.duration === 'number'))
      );
    case 'room:join':
      return (
        isPlainObject(payload) &&
        typeof payload.code === 'string' &&
        (payload.name === undefined || typeof payload.name === 'string')
      );
    case 'room:reclaim_host':
      return (
        isPlainObject(payload) &&
        typeof payload.code === 'string' &&
        typeof payload.token === 'string'
      );
    case 'focal:answer':
      return isPlainObject(payload) && typeof payload.answer === 'string';
    case 'who:vote':
    case 'tragedy:peek':
      return isPlainObject(payload) && typeof payload.targetId === 'string';
    case 'pd:choose':
      return isPlainObject(payload) && typeof payload.choice === 'string';
    case 'fakeartist:draw':
      return isPlainObject(payload) && typeof payload.image === 'string';
    case 'fakeartist:vote':
      return isPlainObject(payload) && Number.isFinite(payload.number);
    case 'auction:bid':
      return isPlainObject(payload) && Number.isFinite(payload.bid);
    case 'tragedy:declare':
    case 'tragedy:request':
      return isPlainObject(payload) && Number.isFinite(payload.share);
    case 'profit:vote':
      return isPlainObject(payload) && typeof payload.accept === 'boolean';
    case 'profit:propose':
      return (
        isPlainObject(payload) &&
        Array.isArray(payload.shares) &&
        payload.shares.every(
          (s) =>
            isPlainObject(s) &&
            typeof s.playerId === 'string' &&
            Number.isFinite(s.amount),
        )
      );
  }
}

export interface ForceRoomOpts {
  code: string;
  seed: number;
  hostToken?: string;
  hostGraceMs?: number;
}

export function dispatch(
  conn: Conn,
  event: CommandEvent,
  payload: any,
  transport: Transport,
  opts?: { forceRoom?: ForceRoomOpts },
): Ack {
  return withFrozenNow(() => {
    if (!isValidPayload(event, payload)) {
      return { ok: false, error: 'Некорректные данные' };
    }
    return dispatchValidated(conn, event, payload, transport, opts);
  });
}

function dispatchValidated(
  conn: Conn,
  event: CommandEvent,
  payload: any,
  transport: Transport,
  opts?: { forceRoom?: ForceRoomOpts },
): Ack {
  recorder.recordInput(conn, event, payload);
  switch (event) {
    case 'room:create': {
      const { duration } = payload ?? {};
      leaveCurrentRoom(conn, transport);
      const room = createRoom(conn.id, duration, opts?.forceRoom);
      const hostToken = opts?.forceRoom?.hostToken ?? randomBytes(16).toString('hex');
      const graceMs = opts?.forceRoom?.hostGraceMs ?? HOST_GRACE_MS;
      hostTokens.set(room.code, hostToken);
      hostSessions.set(room.code, { conn, transport });
      roomGraceMs.set(room.code, graceMs);
      conn.roomCode = room.code;
      conn.role = 'host';
      recorder.roomOpened(room.code, conn, { hostToken, hostGraceMs: graceMs });
      transport.join(conn, room.code);
      return { ok: true, code: room.code, hostToken };
    }
    case 'room:reclaim_host': {
      const { code: rawCode, token } = payload ?? {};
      const code = (rawCode as string).trim();
      const room = getRoom(code);
      const expected = hostTokens.get(code);
      if (!room || !expected || !hostTokenMatches(token, expected)) {
        return { ok: false, error: 'Неверный токен ведущего' };
      }
      if (conn.roomCode && conn.roomCode !== code) {
        leaveCurrentRoom(conn, transport);
      }
      const old = hostSessions.get(code);
      if (old && old.conn !== conn) {
        old.transport.leave(old.conn, code);
        old.conn.roomCode = undefined;
        old.conn.playerId = undefined;
        old.conn.role = undefined;
      }
      const now = getClock().now();
      const pausedAt = hostPausedAt.get(code);
      const grace = graceTimers.get(code);
      if (grace) getClock().clearTimer(grace);
      graceTimers.delete(code);
      getClock().resumeRoom(code);
      hostPausedAt.delete(code);
      const pauseShift = pausedAt === undefined ? 0 : now - pausedAt;
      conn.roomCode = code;
      conn.playerId = undefined;
      conn.role = 'host';
      hostSessions.set(code, { conn, transport });
      updateRoom(code, (r) => ({
        ...r,
        hostId: conn.id,
        hostConnected: true,
        hostGraceEndsAt: null,
        game: {
          ...r.game,
          timerEndsAt:
            r.game.timerEndsAt === null ? null : r.game.timerEndsAt + pauseShift,
          serverTime: now,
        },
      }));
      transport.join(conn, code);
      transport.sendFullState(conn);
      return { ok: true, code };
    }
    case 'room:join': {
      const { code, name } = payload ?? {};
      leaveCurrentRoom(conn, transport);
      const result = joinRoom(code?.trim(), conn.id, name ?? '');
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      conn.roomCode = result.room.code;
      conn.playerId = result.playerId;
      conn.role = 'player';
      transport.join(conn, result.room.code);
      return { ok: true, code: result.room.code, playerId: result.playerId };
    }
    case 'room:leave': {
      leaveCurrentRoom(conn, transport);
      return { ok: true };
    }
    case 'room:request_full_state': {
      const { roomCode } = conn;
      const room = roomCode ? getRoom(roomCode) : undefined;
      if (!roomCode || !room) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      transport.sendFullState(conn);
      return { ok: true };
    }
    case 'game:start': {
      const { roomCode, role } = conn;
      if (!roomCode || role !== 'host') {
        return { ok: false, error: 'Только ведущий может начать игру' };
      }
      const room = getRoom(roomCode);
      if (!room || (room.game.phase !== 'lobby' && room.game.phase !== 'intermission')) {
        return { ok: false, error: 'Сейчас нельзя начать игру' };
      }
      if (!match.startMatch(roomCode)) {
        return { ok: false, error: 'Нужен хотя бы один подключённый игрок' };
      }
      return { ok: true };
    }
    case 'game:next': {
      const { roomCode, role } = conn;
      if (!roomCode || role !== 'host') {
        return { ok: false, error: 'Только ведущий может продолжить' };
      }
      const room = getRoom(roomCode);
      if (!room || (room.game.phase !== 'lobby' && room.game.phase !== 'intermission')) {
        return { ok: false, error: 'Сейчас нельзя начать следующий раунд' };
      }
      if (!match.startMatch(roomCode)) {
        return { ok: false, error: 'Нужен хотя бы один подключённый игрок' };
      }
      return { ok: true };
    }
    case 'game:reset': {
      const { roomCode, role } = conn;
      if (!roomCode || role !== 'host') {
        return { ok: false, error: 'Только ведущий может сбросить игру' };
      }
      focal.resetToLobby(roomCode);
      who.cleanupRoom(roomCode);
      pd.cleanupRoom(roomCode);
      fake.cleanupRoom(roomCode);
      profit.cleanupRoom(roomCode);
      auction.cleanupRoom(roomCode);
      tragedy.cleanupRoom(roomCode);
      match.cleanupRoom(roomCode);
      return { ok: true };
    }
    case 'focal:answer': {
      const { answer } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return focal.submitAnswer(roomCode, playerId, answer ?? '');
    }
    case 'who:vote': {
      const { targetId } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return who.submitVote(roomCode, playerId, targetId);
    }
    case 'pd:choose': {
      const { choice } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return pd.submitChoice(roomCode, playerId, choice);
    }
    case 'fakeartist:draw': {
      const { image } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return fake.submitDrawing(roomCode, playerId, image);
    }
    case 'fakeartist:vote': {
      const { number } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return fake.submitVote(roomCode, playerId, number);
    }
    case 'profit:propose': {
      const { shares } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return profit.submitProposal(roomCode, playerId, shares);
    }
    case 'profit:vote': {
      const { accept } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return profit.submitVote(roomCode, playerId, accept);
    }
    case 'auction:bid': {
      const { bid } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return auction.placeBid(roomCode, playerId, bid);
    }
    case 'tragedy:declare': {
      const { share } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return tragedy.submitDeclaration(roomCode, playerId, share);
    }
    case 'tragedy:request': {
      const { share } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return tragedy.submitRequest(roomCode, playerId, share);
    }
    case 'tragedy:peek': {
      const { targetId } = payload ?? {};
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      const result = tragedy.peekRequest(roomCode, playerId, targetId);
      return result.ok
        ? { ok: true, peekRequest: result.request }
        : { ok: false, error: result.error };
    }
  }
}

export function disconnect(conn: Conn, transport: Transport): void {
  withFrozenNow(() => {
    const { roomCode, playerId, role } = conn;
    if (!roomCode) return;
    if (role === 'host') {
      const room = getRoom(roomCode);
      if (!room) return;
      recorder.recordDisconnect(conn);
      if (room.hostConnected === false) return;
      const now = getClock().now();
      const graceMs = roomGraceMs.get(roomCode) ?? HOST_GRACE_MS;
      getClock().pauseRoom(roomCode);
      hostPausedAt.set(roomCode, now);
      graceTimers.set(
        roomCode,
        getClock().setTimer(
          graceTimerKey(roomCode),
          () => {
            recorder.finalize(roomCode);
            destroyRoom(roomCode);
          },
          graceMs,
        ),
      );
      updateRoom(roomCode, (r) => ({
        ...r,
        hostConnected: false,
        hostGraceEndsAt: now + graceMs,
      }));
    } else {
      recorder.recordDisconnect(conn);
      if (playerId) {
        setPlayerConnected(roomCode, playerId, false);
        focal.maybeEarlyReveal(roomCode);
        fake.maybeEarlyDraw(roomCode);
        profit.maybeEarlyVote(roomCode);
      }
    }
  });
}
