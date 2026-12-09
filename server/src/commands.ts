import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Ack, ClientToServerEvents } from '@party-game/shared';
import { LOBBY_COUNTDOWN_MS, MIN_PLAYERS, getVipId } from '@party-game/shared';
import {
  closeRoom,
  createRoom,
  getRoom,
  joinRoom,
  removePlayer,
  setCommitObserver,
  setPlayerColor,
  setPlayerConnected,
  updateRoom,
} from './rooms';
import * as recorder from './replay/recorder';
import {
  getClock,
  graceTimerKey,
  playerGraceTimerKey,
  withFrozenNow,
  type TimerHandle,
} from './runtime';
import * as focal from '../games/focal-points';
import * as who from '../games/who-in-room';
import * as pd from '../games/prisoners-dilemma';
import * as fake from '../games/fake-artist';
import * as profit from '../games/profit-sharing';
import * as auction from '../games/auction';
import * as tragedy from '../games/tragedy-of-commons';
import * as match from '../games/match';
import * as social from '../games/social';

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

const parsedPlayerGraceMs = Number(process.env.PLAYER_GRACE_MS);
const PLAYER_GRACE_MS =
  Number.isFinite(parsedPlayerGraceMs) && parsedPlayerGraceMs > 0
    ? parsedPlayerGraceMs
    : 300_000;

// Секрет возврата ведущего живёт только здесь: не в Room и не в broadcast.
const hostTokens = new Map<string, string>();
const hostSessions = new Map<string, { conn: Conn; transport: Transport }>();
const graceTimers = new Map<string, TimerHandle>();
const hostPausedAt = new Map<string, number>();
const roomGraceMs = new Map<string, number>();

// Секреты возврата игроков — тоже только здесь, ключ `${code}:${playerId}`.
const playerTokens = new Map<string, string>();
const playerSessions = new Map<string, { conn: Conn; transport: Transport }>();
const playerGraceTimers = new Map<string, TimerHandle>();
const playerGraceMsByRoom = new Map<string, number>();
// Grace истёк, но фаза активна: игрок остаётся в списке до lobby/intermission.
const expiredPlayers = new Map<string, Set<string>>();
// Отсчёт 3-2-1 перед стартом (room.countdown): ключ — код комнаты, чтобы
// пауза/resume таймеров комнаты и replay работали как с таймерами игр.
const lobbyCountdownTimers = new Map<string, TimerHandle>();

function playerSessionKey(code: string, playerId: string): string {
  return `${code}:${playerId}`;
}

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function forgetPlayerSession(code: string, playerId: string): void {
  const key = playerSessionKey(code, playerId);
  const timer = playerGraceTimers.get(key);
  if (timer) getClock().clearTimer(timer);
  playerGraceTimers.delete(key);
  playerTokens.delete(key);
  playerSessions.delete(key);
  expiredPlayers.get(code)?.delete(playerId);
}

// Удаляет просроченных игроков только в lobby/intermission: посреди активной
// фазы нельзя ломать totalPlayers и роли раунда. Один updateRoom на свип;
// повторный вход через commit-наблюдателя видит пустой expired-набор.
function sweepExpiredPlayers(code: string): void {
  const expired = expiredPlayers.get(code);
  if (!expired || expired.size === 0) return;
  const room = getRoom(code);
  if (!room) {
    expiredPlayers.delete(code);
    return;
  }
  if (room.game.phase !== 'lobby' && room.game.phase !== 'intermission') return;
  const ids = [...expired].filter((id) => room.players.some((p) => p.id === id));
  expiredPlayers.delete(code);
  for (const id of ids) forgetPlayerSession(code, id);
  if (ids.length === 0) return;
  updateRoom(code, (r) => ({
    ...r,
    players: r.players.filter((p) => !ids.includes(p.id)),
  }));
}

// Переходы в lobby/intermission происходят внутри server/games/** (таймеры),
// поэтому свип подписан на каждый commit, а не на отдельные обработчики.
setCommitObserver((room) => {
  if (room.game.phase === 'lobby' || room.game.phase === 'intermission') {
    sweepExpiredPlayers(room.code);
  }
});

function cancelLobbyCountdown(code: string): void {
  const timer = lobbyCountdownTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  lobbyCountdownTimers.delete(code);
}

function fireLobbyCountdown(code: string): void {
  lobbyCountdownTimers.delete(code);
  const room = getRoom(code);
  if (!room || room.game.phase !== 'lobby' || room.game.startsAt == null) return;
  const connectedCount = room.players.filter((p) => p.connected).length;
  if (connectedCount < MIN_PLAYERS) {
    updateRoom(code, (r) => ({ ...r, game: { ...r.game, startsAt: null } }));
    return;
  }
  // Ключ startsAt убираем до старта: состояние после старта совпадает
  // с комнатой без отсчёта (кроме поля color у игроков).
  updateRoom(code, (r) => {
    const { startsAt, ...game } = r.game;
    return { ...r, game };
  });
  match.startMatch(code);
}

function destroyRoom(code: string): void {
  const grace = graceTimers.get(code);
  if (grace) getClock().clearTimer(grace);
  graceTimers.delete(code);
  cancelLobbyCountdown(code);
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
  const prefix = `${code}:`;
  for (const [key, timer] of playerGraceTimers) {
    if (!key.startsWith(prefix)) continue;
    getClock().clearTimer(timer);
    playerGraceTimers.delete(key);
  }
  for (const key of playerTokens.keys()) {
    if (key.startsWith(prefix)) playerTokens.delete(key);
  }
  for (const key of playerSessions.keys()) {
    if (key.startsWith(prefix)) playerSessions.delete(key);
  }
  playerGraceMsByRoom.delete(code);
  expiredPlayers.delete(code);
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
    // Явный уход удаляет сразу и сжигает токен, без ожидания grace.
    forgetPlayerSession(roomCode, playerId);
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
          (payload.duration === undefined || typeof payload.duration === 'number') &&
          (payload.countdown === undefined || typeof payload.countdown === 'boolean'))
      );
    case 'room:join':
      return (
        isPlainObject(payload) &&
        typeof payload.code === 'string' &&
        (payload.name === undefined || typeof payload.name === 'string') &&
        (payload.color === undefined || typeof payload.color === 'string')
      );
    case 'player:color':
      return isPlainObject(payload) && typeof payload.color === 'string';
    case 'room:reclaim_host':
    case 'room:reclaim_player':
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
    case 'social:act':
      return (
        isPlainObject(payload) &&
        typeof payload.kind === 'string' &&
        typeof payload.targetId === 'string'
      );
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
  playerToken?: string;
  playerGraceMs?: number;
}

export interface DispatchOpts {
  forceRoom?: ForceRoomOpts;
  // Только replay логов, записанных до появления токенов игроков.
  legacyNameReconnect?: boolean;
}

export function dispatch(
  conn: Conn,
  event: CommandEvent,
  payload: any,
  transport: Transport,
  opts?: DispatchOpts,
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
  opts?: DispatchOpts,
): Ack {
  recorder.recordInput(conn, event, payload);
  switch (event) {
    case 'room:create': {
      const { duration, countdown } = payload ?? {};
      leaveCurrentRoom(conn, transport);
      const room = createRoom(conn.id, duration, opts?.forceRoom, countdown);
      const hostToken = opts?.forceRoom?.hostToken ?? randomBytes(16).toString('hex');
      const graceMs = opts?.forceRoom?.hostGraceMs ?? HOST_GRACE_MS;
      const playerGraceMs = opts?.forceRoom?.playerGraceMs ?? PLAYER_GRACE_MS;
      hostTokens.set(room.code, hostToken);
      hostSessions.set(room.code, { conn, transport });
      roomGraceMs.set(room.code, graceMs);
      playerGraceMsByRoom.set(room.code, playerGraceMs);
      conn.roomCode = room.code;
      conn.role = 'host';
      recorder.roomOpened(room.code, conn, { hostToken, hostGraceMs: graceMs, playerGraceMs });
      transport.join(conn, room.code);
      return { ok: true, code: room.code, hostToken };
    }
    case 'room:reclaim_host': {
      const { code: rawCode, token } = payload ?? {};
      const code = (rawCode as string).trim();
      const room = getRoom(code);
      const expected = hostTokens.get(code);
      if (!room || !expected || !tokenMatches(token, expected)) {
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
          // Таймер отсчёта живёт под ключом комнаты и паузился вместе с ней.
          ...(typeof r.game.startsAt === 'number'
            ? { startsAt: r.game.startsAt + pauseShift }
            : {}),
          serverTime: now,
        },
      }));
      transport.join(conn, code);
      transport.sendFullState(conn);
      return { ok: true, code };
    }
    case 'room:reclaim_player': {
      const { code: rawCode, token } = payload ?? {};
      const code = (rawCode as string).trim();
      const room = getRoom(code);
      const matched = room?.players.find((p) => {
        const expected = playerTokens.get(playerSessionKey(code, p.id));
        return expected !== undefined && tokenMatches(token, expected);
      });
      if (!room || !matched) {
        return { ok: false, error: 'Неверный токен игрока' };
      }
      if (conn.roomCode && conn.roomCode !== code) {
        leaveCurrentRoom(conn, transport);
      }
      const key = playerSessionKey(code, matched.id);
      const old = playerSessions.get(key);
      if (old && old.conn !== conn) {
        old.transport.leave(old.conn, code);
        old.conn.roomCode = undefined;
        old.conn.playerId = undefined;
        old.conn.role = undefined;
      }
      const grace = playerGraceTimers.get(key);
      if (grace) getClock().clearTimer(grace);
      playerGraceTimers.delete(key);
      conn.roomCode = code;
      conn.playerId = matched.id;
      conn.role = 'player';
      playerSessions.set(key, { conn, transport });
      setPlayerConnected(code, matched.id, true);
      transport.join(conn, code);
      transport.sendFullState(conn);
      return { ok: true, code, playerId: matched.id };
    }
    case 'room:join': {
      const { code, name, color } = payload ?? {};
      leaveCurrentRoom(conn, transport);
      const result = joinRoom(code?.trim(), conn.id, name ?? '', {
        allowNameReconnect: opts?.legacyNameReconnect === true,
        color,
      });
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      const playerToken = opts?.forceRoom?.playerToken ?? randomBytes(16).toString('hex');
      const key = playerSessionKey(result.room.code, result.playerId);
      playerTokens.set(key, playerToken);
      playerSessions.set(key, { conn, transport });
      recorder.recordPlayerToken(result.room.code, conn.id, playerToken);
      conn.roomCode = result.room.code;
      conn.playerId = result.playerId;
      conn.role = 'player';
      transport.join(conn, result.room.code);
      return {
        ok: true,
        code: result.room.code,
        playerId: result.playerId,
        playerToken,
      };
    }
    case 'player:color': {
      const { color } = payload ?? {};
      const { roomCode, playerId, role } = conn;
      if (!roomCode || role !== 'player' || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return setPlayerColor(roomCode, playerId, color);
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
      const { roomCode, role, playerId } = conn;
      if (!roomCode || (role !== 'host' && role !== 'player')) {
        return { ok: false, error: 'Начать может только ведущий или первый игрок' };
      }
      const room = getRoom(roomCode);
      if (!room || (room.game.phase !== 'lobby' && room.game.phase !== 'intermission')) {
        return { ok: false, error: 'Сейчас нельзя начать игру' };
      }
      if (role === 'player' && playerId !== getVipId(room)) {
        return { ok: false, error: 'Начать может только ведущий или первый игрок' };
      }
      if (room.game.phase === 'lobby' && room.countdown === true) {
        // Повторный старт во время отсчёта — ok без второго таймера.
        if (lobbyCountdownTimers.has(roomCode)) return { ok: true };
        const connectedCount = room.players.filter((p) => p.connected).length;
        if (connectedCount < MIN_PLAYERS) {
          return { ok: false, error: `Нужно минимум ${MIN_PLAYERS} игрока` };
        }
        const now = getClock().now();
        lobbyCountdownTimers.set(
          roomCode,
          getClock().setTimer(roomCode, () => fireLobbyCountdown(roomCode), LOBBY_COUNTDOWN_MS),
        );
        updateRoom(roomCode, (r) => ({
          ...r,
          game: { ...r.game, startsAt: now + LOBBY_COUNTDOWN_MS, serverTime: now },
        }));
        return { ok: true };
      }
      if (!match.startMatch(roomCode)) {
        return { ok: false, error: `Нужно минимум ${MIN_PLAYERS} игрока` };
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
        return { ok: false, error: `Нужно минимум ${MIN_PLAYERS} игрока` };
      }
      return { ok: true };
    }
    case 'game:reset': {
      const { roomCode, role } = conn;
      if (!roomCode || role !== 'host') {
        return { ok: false, error: 'Только ведущий может сбросить игру' };
      }
      cancelLobbyCountdown(roomCode);
      focal.resetToLobby(roomCode);
      who.cleanupRoom(roomCode);
      pd.cleanupRoom(roomCode);
      fake.cleanupRoom(roomCode);
      profit.cleanupRoom(roomCode);
      profit.forgetRoom(roomCode);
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
    case 'social:act': {
      const { roomCode, playerId } = conn;
      if (!roomCode || !playerId) {
        return { ok: false, error: 'Сначала войдите в комнату' };
      }
      return social.submitAct(roomCode, playerId, payload);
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
      if (!playerId) return;
      const room = getRoom(roomCode);
      const player = room?.players.find((p) => p.id === playerId);
      if (!player || !player.connected) return;
      setPlayerConnected(roomCode, playerId, false);
      focal.maybeEarlyReveal(roomCode);
      fake.maybeEarlyDraw(roomCode);
      profit.maybeEarlyVote(roomCode);
      tragedy.maybeEarlyAdvanceOnDisconnect(roomCode);
      const graceMs = playerGraceMsByRoom.get(roomCode) ?? PLAYER_GRACE_MS;
      // Старые replay-логи записаны без grace игрока: 0 — таймер не заводим.
      if (graceMs <= 0) return;
      const key = playerSessionKey(roomCode, playerId);
      playerGraceTimers.set(
        key,
        getClock().setTimer(
          playerGraceTimerKey(roomCode, playerId),
          () => {
            playerGraceTimers.delete(key);
            playerTokens.delete(key);
            playerSessions.delete(key);
            const expired = expiredPlayers.get(roomCode) ?? new Set<string>();
            expired.add(playerId);
            expiredPlayers.set(roomCode, expired);
            sweepExpiredPlayers(roomCode);
          },
          graceMs,
        ),
      );
    }
  });
}
