export type ArtifactId =
  | 'shield_chaos'
  | 'double_request'
  | 'soul_gaze'
  | 'raccoon_legacy';

export interface Artifact {
  readonly id: ArtifactId;
  readonly name: string;
  readonly emoji: string;
  readonly description: string;
}

export interface Player {
  readonly id: string;
  readonly name: string;
  readonly emoji: string;
  readonly score: number;
  readonly insights: number;
  readonly artifact: ArtifactId | null;
  readonly connected: boolean;
  readonly joinedAt: number;
}

// Автомат матча: lobby → act1_focal → reveal → auction → auction_reveal
// → intermission; следующий запланированный акт — act3_tragedy (финал).
export type GamePhase =
  | 'lobby'
  | 'act1_focal'
  | 'reveal'
  | 'auction'
  | 'auction_reveal'
  | 'intermission';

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

export interface AuctionState {
  readonly bidsCount: number;
  readonly totalPlayers: number;
  readonly bidderIds: readonly string[];
  readonly winnerId: string | null;
  readonly burnedTotal: number | null;
}

export interface GameState {
  readonly phase: GamePhase;
  readonly round: number;
  readonly timerEndsAt: number | null;
  readonly serverTime: number;
  readonly focal: FocalState | null;
  readonly auction: AuctionState | null;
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

export const AUCTION_DURATION_MS = 20_000;
export const AUCTION_REVEAL_DURATION_MS = 8_000;
