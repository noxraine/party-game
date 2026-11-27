export interface Player {
  readonly id: string;
  readonly name: string;
  readonly emoji: string;
  readonly score: number;
  readonly connected: boolean;
  readonly joinedAt: number;
}

export type GamePhase = 'lobby' | 'playing' | 'finished';

export interface GameState {
  readonly phase: GamePhase;
  readonly round: number;
  readonly timerEndsAt: number | null;
  readonly serverTime: number;
}

export interface Room {
  readonly code: string;
  readonly hostId: string;
  readonly players: readonly Player[];
  readonly game: GameState;
  readonly createdAt: number;
}

export const ROOM_CODE_LENGTH = 4;
export const MAX_PLAYERS = 8;
export const ROUND_DURATION_MS = 60_000;
export const PLAYER_NAME_MAX_LENGTH = 16;
