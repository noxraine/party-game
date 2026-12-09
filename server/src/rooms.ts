import type { GameState, MatchDuration, Player, PlayerColor, Room } from '@party-game/shared';
import {
  MAX_PLAYERS,
  PLAYER_COLORS,
  PLAYER_NAME_MAX_LENGTH,
  ROOM_CODE_LENGTH,
} from '@party-game/shared';
import {
  dropRoomRng,
  getClock,
  initRoomRng,
  serverRandom,
  setTimerPhaseProvider,
} from './runtime';

// Первые 8 не менять: порядок зашит в старые replay-записи.
const PLAYER_EMOJI = ['🦊', '🐸', '🦉', '🐝', '🦝', '🐢', '🦔', '🐙', '🐼', '🦁'];

function isPlayerColor(value: unknown): value is PlayerColor {
  return typeof value === 'string' && (PLAYER_COLORS as readonly string[]).includes(value);
}

// Детерминированно, без ГПСЧ: желаемый, если свободен, иначе первый свободный
// по порядку PLAYER_COLORS. Занятость — по всем игрокам списка (офлайн держат цвет).
function pickFreeColor(players: readonly Player[], desired?: unknown): PlayerColor {
  const taken = new Set(players.map((p) => p.color));
  if (isPlayerColor(desired) && !taken.has(desired)) return desired;
  // Свободный цвет всегда есть: вход ограничен MAX_PLAYERS = PLAYER_COLORS.length.
  return PLAYER_COLORS.find((c) => !taken.has(c))!;
}

const rooms = new Map<string, Room>();
const roomSeeds = new Map<string, number>();

// Debug-лог таймеров помечает фазой комнаты на момент события.
setTimerPhaseProvider((code) => rooms.get(code)?.game.phase);

let onChange: (room: Room) => void = () => {};
let onClosed: (code: string) => void = () => {};
// Наблюдатель commit вызывается после onChange и переживает повторные
// initRooms: commands.ts вешает на него свип просроченных игроков на входе
// в lobby/intermission (сами переходы происходят в server/games/**).
let onCommitted: (room: Room) => void = () => {};

export function setCommitObserver(fn: (room: Room) => void): void {
  onCommitted = fn;
}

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
  onCommitted(frozen);
  return frozen;
}

function initialGame(): GameState {
  return {
    phase: 'lobby',
    round: 0,
    timerEndsAt: null,
    serverTime: getClock().now(),
    focal: null,
    who: null,
    pd: null,
    fakeArtist: null,
    profit: null,
    auction: null,
    tragedy: null,
  };
}

function generateCode(): string {
  let code: string;
  do {
    code = String(Math.floor(serverRandom() * 10 ** ROOM_CODE_LENGTH)).padStart(ROOM_CODE_LENGTH, '0');
  } while (rooms.has(code));
  return code;
}

export function getRoom(code: string): Room | undefined {
  return rooms.get(code);
}

export function updateRoom(code: string, updater: (room: Room) => Room): Room | undefined {
  const room = rooms.get(code);
  if (!room) return;
  return commit(updater(room));
}

export function getRoomSeed(code: string): number | undefined {
  return roomSeeds.get(code);
}

export function createRoom(
  hostId: string,
  rawDuration?: number,
  opts?: { code?: string; seed?: number },
  countdown?: boolean,
): Room {
  const duration: MatchDuration =
    rawDuration === 10 || rawDuration === 30 ? rawDuration : 20;
  const code = opts?.code ?? generateCode();
  const seed = opts?.seed ?? Math.floor(serverRandom() * 2 ** 32);
  initRoomRng(code, seed);
  roomSeeds.set(code, seed);
  const room: Room = {
    code,
    hostId,
    duration,
    players: [],
    game: initialGame(),
    createdAt: getClock().now(),
    // Поле только когда включён: старые записи replay не меняются.
    ...(countdown === true ? { countdown: true as const } : {}),
  };
  return commit(room);
}

export type JoinResult =
  | { ok: true; room: Room; playerId: string }
  | { ok: false; error: string };

export function joinRoom(
  code: string,
  playerId: string,
  rawName: string,
  // Только replay старых логов (до playerTokens): раньше имя возвращало место.
  // color — желаемый цвет новичка; реконнект по имени сохраняет прежний.
  opts?: { allowNameReconnect?: boolean; color?: string },
): JoinResult {
  const room = rooms.get(code);
  if (!room) return { ok: false, error: 'Комната не найдена' };

  const name = rawName.trim().slice(0, PLAYER_NAME_MAX_LENGTH);
  if (!name) return { ok: false, error: 'Введите имя' };

  const sameName = room.players.find(
    (p) => p.name.toLowerCase() === name.toLowerCase(),
  );
  if (sameName) {
    if (sameName.connected || !opts?.allowNameReconnect) {
      return { ok: false, error: 'Это имя уже занято' };
    }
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
  if (room.game.phase !== 'lobby' && room.game.phase !== 'intermission') {
    return { ok: false, error: 'Игра уже идёт, дождитесь перерыва' };
  }

  const player: Player = {
    id: playerId,
    name,
    emoji: PLAYER_EMOJI[room.players.length % PLAYER_EMOJI.length],
    color: pickFreeColor(room.players, opts?.color),
    score: 0,
    insights: 0,
    artifact: null,
    connected: true,
    joinedAt: getClock().now(),
  };
  commit({ ...room, players: [...room.players, player] });
  return { ok: true, room: rooms.get(code)!, playerId };
}

export function setPlayerColor(
  code: string,
  playerId: string,
  color: string,
): { ok: true } | { ok: false; error: string } {
  const room = rooms.get(code);
  if (!room) return { ok: false, error: 'Комната не найдена' };
  if (room.game.phase !== 'lobby') {
    return { ok: false, error: 'Цвет можно сменить только в лобби' };
  }
  if (!isPlayerColor(color)) return { ok: false, error: 'Неизвестный цвет' };
  if (room.players.some((p) => p.id !== playerId && p.color === color)) {
    return { ok: false, error: 'Этот цвет уже занят' };
  }
  if (!room.players.some((p) => p.id === playerId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  commit({
    ...room,
    players: room.players.map((p) => (p.id === playerId ? { ...p, color } : p)),
  });
  return { ok: true };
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

export function closeRoom(code: string): void {
  if (!rooms.has(code)) return;
  rooms.delete(code);
  roomSeeds.delete(code);
  dropRoomRng(code);
  onClosed(code);
}
