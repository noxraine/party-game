export interface Player {
  readonly id: string;
  readonly name: string;
  readonly emoji: string;
  readonly score: number;
  readonly insights: number;
  readonly connected: boolean;
  readonly joinedAt: number;
}

export type GamePhase = 'lobby' | 'act1_focal' | 'reveal' | 'intermission';

export interface FocalGroup {
  readonly canonical: string;
  readonly playerIds: readonly string[];
  readonly count: number;
  readonly majority: boolean;
}

export interface FocalState {
  readonly questionId: string;
  readonly question: string;
  readonly answersCount: number;
  readonly totalPlayers: number;
  readonly groups: readonly FocalGroup[] | null;
}

export interface GameState {
  readonly phase: GamePhase;
  readonly round: number;
  readonly timerEndsAt: number | null;
  readonly serverTime: number;
  readonly focal: FocalState | null;
}

export interface Room {
  readonly code: string;
  readonly hostId: string;
  readonly players: readonly Player[];
  readonly game: GameState;
  readonly createdAt: number;
}

export interface Question {
  readonly id: string;
  readonly text: string;
}

export const ROOM_CODE_LENGTH = 4;
export const MAX_PLAYERS = 8;
export const PLAYER_NAME_MAX_LENGTH = 16;
export const ANSWER_MAX_LENGTH = 40;

export const FOCAL_ANSWER_DURATION_MS = 30_000;
export const FOCAL_REVEAL_DURATION_MS = 12_000;
export const FOCAL_EARLY_REVEAL_DELAY_MS = 2_000;
export const INSIGHTS_MAJORITY = 10;
export const INSIGHTS_PARTICIPATION = 1;
