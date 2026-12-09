import type { FocalGroup, Question, Room } from '@party-game/shared';
import {
  ANSWER_MAX_LENGTH,
  FOCAL_ANSWER_DURATION_MS,
  FOCAL_EARLY_REVEAL_DELAY_MS,
  FOCAL_REVEAL_DURATION_MS,
  INSIGHTS_MAJORITY,
  INSIGHTS_PARTICIPATION,
  INSIGHTS_TIE,
  MINIGAME_MIN_PLAYERS,
  QUESTIONS,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';
import { getClock, roomRandom, type TimerHandle } from '../src/runtime';

const answers = new Map<string, Map<string, string>>();
const decks = new Map<string, string[]>();
const answerTimers = new Map<string, TimerHandle>();
const revealTimers = new Map<string, TimerHandle>();

let afterReveal: (code: string) => void = () => {};

export function setAfterReveal(handler: (code: string) => void): void {
  afterReveal = handler;
}

function clearTimers(code: string): void {
  const answer = answerTimers.get(code);
  if (answer) getClock().clearTimer(answer);
  answerTimers.delete(code);
  const reveal = revealTimers.get(code);
  if (reveal) getClock().clearTimer(reveal);
  revealTimers.delete(code);
}

export function cleanupRoom(code: string): void {
  clearTimers(code);
  answers.delete(code);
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
    deck = shuffle(code, QUESTIONS.map((q) => q.id));
    decks.set(code, deck);
  }
  const id = deck.pop()!;
  return QUESTIONS.find((q) => q.id === id)!;
}

export function startAct1(code: string): Room | undefined {
  const room = getRoom(code);
  if (!room) return;
  if (
    ![
      'lobby',
      'intermission',
      'who_reveal',
      'pd_reveal',
      'fake_artist_results',
      'profit_results',
    ].includes(room.game.phase)
  ) {
    return;
  }
  const connected = room.players.filter((p) => p.connected);
  if (connected.length < MINIGAME_MIN_PLAYERS['focal-points']) return;

  clearTimers(code);
  answers.set(code, new Map());
  const question = drawQuestion(code);
  const now = getClock().now();
  answerTimers.set(code, getClock().setTimer(code, () => reveal(code), FOCAL_ANSWER_DURATION_MS));

  return updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => ({ ...p, score: 0 })),
    game: {
      phase: 'act1_focal',
      round: r.game.round + 1,
      timerEndsAt: now + FOCAL_ANSWER_DURATION_MS,
      serverTime: now,
      focal: {
        questionId: question.id,
        question: question.text,
        answersCount: 0,
        totalPlayers: connected.length,
        groups: null,
      },
      auction: null,
      tragedy: null,
      who: null,
      pd: null,
      fakeArtist: null,
      profit: null,
    },
  }));
}

export type AnswerResult = { ok: true } | { ok: false; error: string };

export function submitAnswer(code: string, playerId: string, raw: string): AnswerResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act1_focal' || !room.game.focal) {
    return { ok: false, error: 'Сейчас не время ответов' };
  }
  if (!room.players.some((p) => p.id === playerId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  const answer = raw.trim().replace(/\s+/g, ' ').slice(0, ANSWER_MAX_LENGTH);
  if (!answer) return { ok: false, error: 'Пустой ответ' };

  const roomAnswers = answers.get(code);
  if (!roomAnswers) return { ok: false, error: 'Раунд не активен' };
  roomAnswers.set(playerId, answer);

  updateRoom(code, (r) =>
    r.game.focal
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            focal: { ...r.game.focal, answersCount: roomAnswers.size },
          },
        }
      : r,
  );
  maybeEarlyReveal(code);
  return { ok: true };
}

export function maybeEarlyReveal(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act1_focal' || !room.game.focal) return;
  const roomAnswers = answers.get(code);
  if (!roomAnswers) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => roomAnswers.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= FOCAL_EARLY_REVEAL_DELAY_MS
  ) {
    return;
  }
  const timer = answerTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  answerTimers.set(code, getClock().setTimer(code, () => reveal(code), FOCAL_EARLY_REVEAL_DELAY_MS));
  const endsAt = getClock().now() + FOCAL_EARLY_REVEAL_DELAY_MS;
  updateRoom(code, (r) => ({
    ...r,
    game: { ...r.game, timerEndsAt: endsAt, serverTime: getClock().now() },
  }));
}

function normalize(answer: string): string {
  return answer
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9\s-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function osaDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = 0; i <= a.length; i++) d[i][0] = i;
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

function similar(a: string, b: string): boolean {
  if (a === b) return true;
  const maxLen = Math.max(a.length, b.length);
  const tolerance = maxLen >= 7 ? 2 : maxLen >= 4 ? 1 : 0;
  return tolerance > 0 && osaDistance(a, b) <= tolerance;
}

interface MutableGroup {
  canonical: string;
  norm: string;
  playerIds: string[];
}

function groupAnswers(roomAnswers: Map<string, string>): FocalGroup[] {
  const groups: MutableGroup[] = [];
  for (const [playerId, raw] of roomAnswers) {
    const norm = normalize(raw);
    if (!norm) continue;
    const existing = groups.find((g) => similar(g.norm, norm));
    if (existing) {
      existing.playerIds.push(playerId);
    } else {
      groups.push({ canonical: raw.trim(), norm, playerIds: [playerId] });
    }
  }
  const maxCount = Math.max(0, ...groups.map((g) => g.playerIds.length));
  const leaderCount = groups.filter((g) => g.playerIds.length === maxCount).length;
  return groups
    .map((g) => ({
      canonical: g.canonical,
      playerIds: g.playerIds,
      count: g.playerIds.length,
      majority: maxCount >= 2 && leaderCount === 1 && g.playerIds.length === maxCount,
    }))
    .sort((a, b) => b.count - a.count);
}

function reveal(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act1_focal' || !room.game.focal) return;
  clearTimers(code);

  const groups = groupAnswers(answers.get(code) ?? new Map());
  const maxCount = Math.max(0, ...groups.map((g) => g.count));
  const tie = maxCount >= 2 && groups.filter((g) => g.count === maxCount).length > 1;
  const earned = new Map<string, number>();
  for (const group of groups) {
    const points = group.majority
      ? INSIGHTS_MAJORITY
      : tie && group.count === maxCount
        ? INSIGHTS_TIE
        : INSIGHTS_PARTICIPATION;
    for (const playerId of group.playerIds) earned.set(playerId, points);
  }

  const now = getClock().now();
  revealTimers.set(code, getClock().setTimer(code, () => afterReveal(code), FOCAL_REVEAL_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => {
      const points = earned.get(p.id) ?? 0;
      return { ...p, score: points, insights: p.insights + points };
    }),
    game: {
      ...r.game,
      phase: 'reveal',
      timerEndsAt: now + FOCAL_REVEAL_DURATION_MS,
      serverTime: now,
      focal: r.game.focal ? { ...r.game.focal, groups } : null,
    },
  }));
}

export function resetToLobby(code: string): Room | undefined {
  const room = getRoom(code);
  if (!room) return;
  clearTimers(code);
  answers.delete(code);
  return updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => ({ ...p, score: 0, insights: 0, artifact: null })),
    game: {
      phase: 'lobby',
      round: 0,
      timerEndsAt: null,
      serverTime: getClock().now(),
      focal: null,
      auction: null,
      tragedy: null,
      who: null,
      pd: null,
      fakeArtist: null,
      profit: null,
    },
  }));
}
