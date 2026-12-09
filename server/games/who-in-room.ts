import type { Question, Room, WhoResult } from '@party-game/shared';
import {
  MINIGAME_MIN_PLAYERS,
  WHO_BONUS,
  WHO_EARLY_DELAY_MS,
  WHO_PENALTY,
  WHO_QUESTIONS,
  WHO_REVEAL_DURATION_MS,
  WHO_VOTE_DURATION_MS,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';
import { getClock, roomRandom, type TimerHandle } from '../src/runtime';

const votes = new Map<string, Map<string, string>>();
const decks = new Map<string, string[]>();
const voteTimers = new Map<string, TimerHandle>();
const revealTimers = new Map<string, TimerHandle>();

let afterReveal: (code: string) => void = () => {};

export function setAfterReveal(handler: (code: string) => void): void {
  afterReveal = handler;
}

function clearTimers(code: string): void {
  const vote = voteTimers.get(code);
  if (vote) getClock().clearTimer(vote);
  voteTimers.delete(code);
  const reveal = revealTimers.get(code);
  if (reveal) getClock().clearTimer(reveal);
  revealTimers.delete(code);
}

export function cleanupRoom(code: string): void {
  clearTimers(code);
  votes.delete(code);
  decks.delete(code);
}

function shuffle<T>(code: string, items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(roomRandom(code) * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function drawQuestion(code: string): Question {
  let deck = decks.get(code);
  if (!deck || deck.length === 0) {
    deck = shuffle(code, WHO_QUESTIONS.map((q) => q.id));
    decks.set(code, deck);
  }
  const id = deck.pop()!;
  return WHO_QUESTIONS.find((q) => q.id === id)!;
}

export function startRound(code: string): Room | undefined {
  const room = getRoom(code);
  if (!room) return;
  if (
    ![
      'lobby',
      'intermission',
      'reveal',
      'pd_reveal',
      'fake_artist_results',
      'profit_results',
      'social_interstitial',
    ].includes(room.game.phase)
  ) {
    return;
  }
  const connected = room.players.filter((p) => p.connected);
  if (connected.length < MINIGAME_MIN_PLAYERS['who-in-room']) return;

  clearTimers(code);
  votes.set(code, new Map());
  const question = drawQuestion(code);
  const now = getClock().now();
  voteTimers.set(code, getClock().setTimer(code, () => reveal(code), WHO_VOTE_DURATION_MS));

  return updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => ({ ...p, score: 0 })),
    game: {
      phase: 'who_vote',
      round: r.game.round + 1,
      timerEndsAt: now + WHO_VOTE_DURATION_MS,
      serverTime: now,
      focal: null,
      who: {
        questionId: question.id,
        question: question.text,
        votesCount: 0,
        totalPlayers: connected.length,
        voterIds: [],
        results: null,
        penalizedIds: null,
        bonusIds: null,
      },
      pd: null,
      fakeArtist: null,
      profit: null,
      auction: null,
      tragedy: null,
    },
  }));
}

export type VoteResult = { ok: true } | { ok: false; error: string };

export function submitVote(code: string, voterId: string, targetId: string): VoteResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'who_vote' || !room.game.who) {
    return { ok: false, error: 'Сейчас не время голосования' };
  }
  if (!room.players.some((p) => p.id === voterId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  if (targetId === voterId) {
    return { ok: false, error: 'Голосовать за себя нельзя' };
  }
  if (!room.players.some((p) => p.id === targetId)) {
    return { ok: false, error: 'Такого игрока нет в комнате' };
  }

  const roomVotes = votes.get(code);
  if (!roomVotes) return { ok: false, error: 'Раунд не активен' };
  roomVotes.set(voterId, targetId);

  updateRoom(code, (r) =>
    r.game.who
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            who: {
              ...r.game.who,
              votesCount: roomVotes.size,
              voterIds: [...roomVotes.keys()],
            },
          },
        }
      : r,
  );
  maybeEarlyReveal(code);
  return { ok: true };
}

export function maybeEarlyReveal(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'who_vote' || !room.game.who) return;
  const roomVotes = votes.get(code);
  if (!roomVotes) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => roomVotes.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= WHO_EARLY_DELAY_MS
  ) {
    return;
  }
  const timer = voteTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  voteTimers.set(code, getClock().setTimer(code, () => reveal(code), WHO_EARLY_DELAY_MS));
  const endsAt = getClock().now() + WHO_EARLY_DELAY_MS;
  updateRoom(code, (r) => ({
    ...r,
    game: { ...r.game, timerEndsAt: endsAt, serverTime: getClock().now() },
  }));
}

function reveal(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'who_vote' || !room.game.who) return;
  clearTimers(code);

  const roomVotes = votes.get(code) ?? new Map<string, string>();
  const byTarget = new Map<string, string[]>();
  for (const [voterId, targetId] of roomVotes) {
    const list = byTarget.get(targetId) ?? [];
    list.push(voterId);
    byTarget.set(targetId, list);
  }
  const results: WhoResult[] = [...byTarget.entries()]
    .map(([targetId, voterIds]) => ({ targetId, count: voterIds.length, voterIds }))
    .sort((a, b) => b.count - a.count);

  const maxCount = Math.max(0, ...results.map((r) => r.count));
  const topTargets = results.filter((r) => r.count === maxCount && maxCount > 0);
  const penalizedIds = topTargets.map((r) => r.targetId);
  const bonusIds = topTargets.flatMap((r) => r.voterIds);

  const now = getClock().now();
  revealTimers.set(code, getClock().setTimer(code, () => afterReveal(code), WHO_REVEAL_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => {
      let delta = 0;
      if (penalizedIds.includes(p.id)) delta -= WHO_PENALTY;
      if (bonusIds.includes(p.id)) delta += WHO_BONUS;
      return {
        ...p,
        score: delta,
        insights: Math.max(0, p.insights + delta),
      };
    }),
    game: {
      ...r.game,
      phase: 'who_reveal',
      timerEndsAt: now + WHO_REVEAL_DURATION_MS,
      serverTime: now,
      who: r.game.who
        ? { ...r.game.who, results, penalizedIds, bonusIds }
        : null,
    },
  }));
}
