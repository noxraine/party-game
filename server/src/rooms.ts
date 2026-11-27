import { randomInt } from 'node:crypto';
import type { GameState, Player, Room } from '@party-game/shared';
import {
  MAX_PLAYERS,
  PLAYER_NAME_MAX_LENGTH,
  ROOM_CODE_LENGTH,
  ROUND_DURATION_MS,
} from '@party-game/shared';

const PLAYER_EMOJI = ['🦊', '🐸', '🦉', '🐝', '🦝', '🐢', '🦔', '🐙'];

const rooms = new Map<string, Room>();
const roundTimers = new Map<string, NodeJS.Timeout>();

let onChange: (room: Room) => void = () => {};
let onClosed: (code: string) => void = () => {};

export function initRooms(handlers: {
  onChange: (room: Room) => void;
  onClosed: (code: string) => void;
}): void {
  onChange = handlers.onChange;
  onClosed = handlers.onClosed;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function commit(room: Room): Room {
  const frozen = deepFreeze({ ...room });
  rooms.set(room.code, frozen);
  onChange(frozen);
  return frozen;
}

function initialGame(): GameState {
  return { phase: 'lobby', round: 0, timerEndsAt: null, serverTime: Date.now() };
}

function generateCode(): string {
  let code: string;
  do {
    code = String(randomInt(0, 10 ** ROOM_CODE_LENGTH)).padStart(ROOM_CODE_LENGTH, '0');
  } while (rooms.has(code));
  return code;
}

export function getRoom(code: string): Room | undefined {
  return rooms.get(code);
}

export function createRoom(hostId: string): Room {
  const room: Room = {
    code: generateCode(),
    hostId,
    players: [],
    game: initialGame(),
    createdAt: Date.now(),
  };
  return commit(room);
}

export type JoinResult =
  | { ok: true; room: Room; playerId: string }
  | { ok: false; error: string };

export function joinRoom(code: string, playerId: string, rawName: string): JoinResult {
  const room = rooms.get(code);
  if (!room) return { ok: false, error: 'Комната не найдена' };

  const name = rawName.trim().slice(0, PLAYER_NAME_MAX_LENGTH);
  if (!name) return { ok: false, error: 'Введите имя' };

  const sameName = room.players.find(
    (p) => p.name.toLowerCase() === name.toLowerCase(),
  );
  if (sameName) {
    if (sameName.connected) return { ok: false, error: 'Это имя уже занято' };
    const reconnected: Player = { ...sameName, connected: true };
    commit({
      ...room,
      players: room.players.map((p) => (p.id === sameName.id ? reconnected : p)),
    });
    return { ok: true, room: rooms.get(code)!, playerId: sameName.id };
  }

  if (room.players.length >= MAX_PLAYERS) {
    return { ok: false, error: 'Комната заполнена' };
  }
  if (room.game.phase !== 'lobby') {
    return { ok: false, error: 'Игра уже идёт, дождитесь лобби' };
  }

  const player: Player = {
    id: playerId,
    name,
    emoji: PLAYER_EMOJI[room.players.length % PLAYER_EMOJI.length],
    score: 0,
    connected: true,
    joinedAt: Date.now(),
  };
  commit({ ...room, players: [...room.players, player] });
  return { ok: true, room: rooms.get(code)!, playerId };
}

export function setPlayerConnected(code: string, playerId: string, connected: boolean): void {
  const room = rooms.get(code);
  if (!room) return;
  if (!room.players.some((p) => p.id === playerId)) return;
  commit({
    ...room,
    players: room.players.map((p) => (p.id === playerId ? { ...p, connected } : p)),
  });
}

export function removePlayer(code: string, playerId: string): void {
  const room = rooms.get(code);
  if (!room) return;
  commit({ ...room, players: room.players.filter((p) => p.id !== playerId) });
}

export function startGame(code: string): Room | undefined {
  const room = rooms.get(code);
  if (!room || room.game.phase !== 'lobby' || room.players.length === 0) return;
  const now = Date.now();
  clearRoundTimer(code);
  roundTimers.set(
    code,
    setTimeout(() => finishRound(code), ROUND_DURATION_MS),
  );
  return commit({
    ...room,
    game: {
      phase: 'playing',
      round: room.game.round + 1,
      timerEndsAt: now + ROUND_DURATION_MS,
      serverTime: now,
    },
  });
}

function finishRound(code: string): void {
  clearRoundTimer(code);
  const room = rooms.get(code);
  if (!room || room.game.phase !== 'playing') return;
  commit({
    ...room,
    game: { ...room.game, phase: 'finished', timerEndsAt: null, serverTime: Date.now() },
  });
}

export function resetGame(code: string): Room | undefined {
  const room = rooms.get(code);
  if (!room) return;
  clearRoundTimer(code);
  return commit({
    ...room,
    players: room.players.map((p) => ({ ...p, score: 0 })),
    game: initialGame(),
  });
}

export function closeRoom(code: string): void {
  if (!rooms.has(code)) return;
  clearRoundTimer(code);
  rooms.delete(code);
  onClosed(code);
}

function clearRoundTimer(code: string): void {
  const timer = roundTimers.get(code);
  if (timer) clearTimeout(timer);
  roundTimers.delete(code);
}
