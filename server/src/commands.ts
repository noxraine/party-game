import type { Ack, ClientToServerEvents } from '@party-game/shared';
import {
  closeRoom,
  createRoom,
  getRoom,
  joinRoom,
  removePlayer,
  setPlayerConnected,
} from './rooms';
import * as recorder from './replay/recorder';
import { withFrozenNow } from './runtime';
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

function destroyRoom(code: string): void {
  focal.cleanupRoom(code);
  who.cleanupRoom(code);
  pd.cleanupRoom(code);
  fake.cleanupRoom(code);
  profit.cleanupRoom(code);
  profit.forgetRoom(code);
  auction.cleanupRoom(code);
  tragedy.cleanupRoom(code);
  match.cleanupRoom(code);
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

export function dispatch(
  conn: Conn,
  event: CommandEvent,
  payload: any,
  transport: Transport,
  opts?: { forceRoom?: { code: string; seed: number } },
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
  opts?: { forceRoom?: { code: string; seed: number } },
): Ack {
  recorder.recordInput(conn, event, payload);
  switch (event) {
    case 'room:create': {
      const { duration } = payload ?? {};
      leaveCurrentRoom(conn, transport);
      const room = createRoom(conn.id, duration, opts?.forceRoom);
      conn.roomCode = room.code;
      conn.role = 'host';
      recorder.roomOpened(room.code, conn);
      transport.join(conn, room.code);
      return { ok: true, code: room.code };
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
      const room = match.startMatch(roomCode);
      if (!room) {
        return { ok: false, error: 'Нужен хотя бы один подключённый игрок' };
      }
      return { ok: true };
    }
    case 'game:next': {
      const { roomCode, role } = conn;
      if (!roomCode || role !== 'host') {
        return { ok: false, error: 'Только ведущий может продолжить' };
      }
      const room = match.startMatch(roomCode);
      if (!room) {
        return { ok: false, error: 'Сейчас нельзя начать следующий раунд' };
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
      recorder.finalize(roomCode);
      destroyRoom(roomCode);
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
