import type { MatchDuration } from '@party-game/shared';
import { MINIGAME_MIN_PLAYERS } from '@party-game/shared';
import { roomRandom } from '../src/runtime';

export const MINI_GAMES = [
  'focal-points',
  'who-in-room',
  'fake-artist',
  'prisoners-dilemma',
  'profit-sharing',
] as const;

export type MiniGameId = (typeof MINI_GAMES)[number];

// Игры с реализованным серверным модулем; ротация выбирает только из них,
// пока остальные не готовы.
const IMPLEMENTED: readonly MiniGameId[] = [
  'focal-points',
  'who-in-room',
  'fake-artist',
  'prisoners-dilemma',
  'profit-sharing',
];

export function roundsForDuration(duration: MatchDuration): number {
  return duration === 10 ? 1 : duration === 20 ? 2 : 3;
}

// connectedCount не передан (предсказание ротации в тестах) — пул полный,
// как раньше. При n ≥ 3 пул и порядок вызовов roomRandom не меняются.
export function selectRounds(
  code: string,
  duration: MatchDuration,
  usedGames: readonly MiniGameId[] = [],
  connectedCount?: number,
): MiniGameId[] {
  const count = roundsForDuration(duration);
  const rounds: MiniGameId[] = ['focal-points'];
  const pool = IMPLEMENTED.filter(
    (game) =>
      game !== 'focal-points' &&
      !usedGames.includes(game) &&
      (connectedCount === undefined || MINIGAME_MIN_PLAYERS[game] <= connectedCount),
  );
  while (rounds.length < count && pool.length > 0) {
    const index = Math.floor(roomRandom(code) * pool.length);
    rounds.push(pool.splice(index, 1)[0]);
  }
  return rounds;
}
