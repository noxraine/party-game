import type {
  FakeArtistDrawing,
  FakeArtistVoteResult,
  Room,
} from '@party-game/shared';
import {
  FAKE_ARTIST_WORDS,
  FA_CAUGHT_BONUS,
  FA_DRAW_DURATION_MS,
  FA_EARLY_DELAY_MS,
  FA_ESCAPED_BONUS,
  FA_GALLERY_DURATION_MS,
  FA_IMAGE_MAX_LENGTH,
  FA_RESULTS_DURATION_MS,
  FA_VOTE_DURATION_MS,
  MINIGAME_MIN_PLAYERS,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';
import { getClock, roomRandom, type TimerHandle } from '../src/runtime';

interface RoundData {
  word: string;
  fakeId: string;
  drawings: Map<string, string>;
  order: { playerId: string; image: string }[] | null;
  votes: Map<string, number>;
}

const rounds = new Map<string, RoundData>();
const decks = new Map<string, string[]>();
const drawTimers = new Map<string, TimerHandle>();
const galleryTimers = new Map<string, TimerHandle>();
const voteTimers = new Map<string, TimerHandle>();
const resultTimers = new Map<string, TimerHandle>();

let afterReveal: (code: string) => void = () => {};

export function setAfterReveal(handler: (code: string) => void): void {
  afterReveal = handler;
}

function clearTimers(code: string): void {
  for (const timers of [drawTimers, galleryTimers, voteTimers, resultTimers]) {
    const timer = timers.get(code);
    if (timer) getClock().clearTimer(timer);
    timers.delete(code);
  }
}

export function cleanupRoom(code: string): void {
  clearTimers(code);
  rounds.delete(code);
  decks.delete(code);
}

// Секреты раунда живут только в памяти: broadcast подставляет слово
// лишь тем зрителям, кому оно положено, в snapshot его нет.
export function getFakeId(code: string): string | null {
  return rounds.get(code)?.fakeId ?? null;
}

export function getWord(code: string): string | null {
  return rounds.get(code)?.word ?? null;
}

function shuffle<T>(code: string, items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(roomRandom(code) * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function drawWord(code: string): string {
  let deck = decks.get(code);
  if (!deck || deck.length === 0) {
    deck = shuffle(code, FAKE_ARTIST_WORDS);
    decks.set(code, deck);
  }
  return deck.pop()!;
}

export function startRound(code: string): Room | undefined {
  const room = getRoom(code);
  if (!room) return;
  if (
    ![
      'lobby',
      'intermission',
      'reveal',
      'who_reveal',
      'pd_reveal',
      'profit_results',
      'social_interstitial',
    ].includes(room.game.phase)
  ) {
    return;
  }
  const connected = room.players.filter((p) => p.connected);
  if (connected.length < MINIGAME_MIN_PLAYERS['fake-artist']) return;

  clearTimers(code);
  const word = drawWord(code);
  const fakeId = connected[Math.floor(roomRandom(code) * connected.length)].id;
  rounds.set(code, { word, fakeId, drawings: new Map(), order: null, votes: new Map() });
  const now = getClock().now();
  drawTimers.set(code, getClock().setTimer(code, () => endDrawing(code), FA_DRAW_DURATION_MS));

  return updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => ({ ...p, score: 0 })),
    game: {
      phase: 'fake_artist_drawing',
      round: r.game.round + 1,
      timerEndsAt: now + FA_DRAW_DURATION_MS,
      serverTime: now,
      focal: null,
      who: null,
      pd: null,
      profit: null,
      fakeArtist: {
        word: null,
        drawingsCount: 0,
        totalPlayers: connected.length,
        drawerIds: [],
        drawings: null,
        votesCount: 0,
        voterIds: [],
        results: null,
        fakeId: null,
        fakeNumber: null,
        caught: null,
        guesserIds: null,
      },
      auction: null,
      tragedy: null,
    },
  }));
}

export type SubmitResult = { ok: true } | { ok: false; error: string };

export function submitDrawing(
  code: string,
  playerId: string,
  image: string,
): SubmitResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'fake_artist_drawing' || !room.game.fakeArtist) {
    return { ok: false, error: 'Сейчас не время рисовать' };
  }
  if (!room.players.some((p) => p.id === playerId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  if (
    typeof image !== 'string' ||
    !image.startsWith('data:image/png;base64,') ||
    image.length > FA_IMAGE_MAX_LENGTH
  ) {
    return { ok: false, error: 'Некорректный рисунок' };
  }
  const round = rounds.get(code);
  if (!round) return { ok: false, error: 'Раунд не активен' };
  round.drawings.set(playerId, image);

  updateRoom(code, (r) =>
    r.game.fakeArtist
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            fakeArtist: {
              ...r.game.fakeArtist,
              drawingsCount: round.drawings.size,
              drawerIds: [...round.drawings.keys()],
            },
          },
        }
      : r,
  );
  maybeEarlyDraw(code);
  return { ok: true };
}

export function maybeEarlyDraw(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'fake_artist_drawing' || !room.game.fakeArtist) return;
  const round = rounds.get(code);
  if (!round) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => round.drawings.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= FA_EARLY_DELAY_MS
  ) {
    return;
  }
  const timer = drawTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  drawTimers.set(code, getClock().setTimer(code, () => endDrawing(code), FA_EARLY_DELAY_MS));
  const endsAt = getClock().now() + FA_EARLY_DELAY_MS;
  updateRoom(code, (r) => ({
    ...r,
    game: { ...r.game, timerEndsAt: endsAt, serverTime: getClock().now() },
  }));
}

function endDrawing(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'fake_artist_drawing' || !room.game.fakeArtist) return;
  const round = rounds.get(code);
  if (!round) return;
  clearTimers(code);

  round.order = shuffle(
    code,
    [...round.drawings.entries()].map(([playerId, image]) => ({ playerId, image })),
  );
  const drawings: FakeArtistDrawing[] = round.order.map((d, i) => ({
    number: i + 1,
    image: d.image,
    playerId: null,
  }));
  const now = getClock().now();
  galleryTimers.set(code, getClock().setTimer(code, () => startVoting(code), FA_GALLERY_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'fake_artist_gallery',
      timerEndsAt: now + FA_GALLERY_DURATION_MS,
      serverTime: now,
      fakeArtist: r.game.fakeArtist
        ? { ...r.game.fakeArtist, drawings, drawingsCount: drawings.length }
        : null,
    },
  }));
}

function startVoting(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'fake_artist_gallery' || !room.game.fakeArtist) return;
  clearTimers(code);
  const now = getClock().now();
  voteTimers.set(code, getClock().setTimer(code, () => endVoting(code), FA_VOTE_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'fake_artist_voting',
      timerEndsAt: now + FA_VOTE_DURATION_MS,
      serverTime: now,
    },
  }));
}

export function submitVote(
  code: string,
  voterId: string,
  number: number,
): SubmitResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'fake_artist_voting' || !room.game.fakeArtist) {
    return { ok: false, error: 'Сейчас не время голосования' };
  }
  if (!room.players.some((p) => p.id === voterId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  const round = rounds.get(code);
  if (!round || !round.order) return { ok: false, error: 'Раунд не активен' };
  if (!Number.isInteger(number) || number < 1 || number > round.order.length) {
    return { ok: false, error: 'Такого номера рисунка нет' };
  }
  round.votes.set(voterId, number);

  updateRoom(code, (r) =>
    r.game.fakeArtist
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            fakeArtist: {
              ...r.game.fakeArtist,
              votesCount: round.votes.size,
              voterIds: [...round.votes.keys()],
            },
          },
        }
      : r,
  );
  maybeEarlyVote(code);
  return { ok: true };
}

function maybeEarlyVote(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'fake_artist_voting' || !room.game.fakeArtist) return;
  const round = rounds.get(code);
  if (!round) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => round.votes.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= FA_EARLY_DELAY_MS
  ) {
    return;
  }
  const timer = voteTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  voteTimers.set(code, getClock().setTimer(code, () => endVoting(code), FA_EARLY_DELAY_MS));
  const endsAt = getClock().now() + FA_EARLY_DELAY_MS;
  updateRoom(code, (r) => ({
    ...r,
    game: { ...r.game, timerEndsAt: endsAt, serverTime: getClock().now() },
  }));
}

function endVoting(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'fake_artist_voting' || !room.game.fakeArtist) return;
  const round = rounds.get(code);
  if (!round || !round.order) return;
  clearTimers(code);

  const byNumber = new Map<number, string[]>();
  for (const [voterId, number] of round.votes) {
    const list = byNumber.get(number) ?? [];
    list.push(voterId);
    byNumber.set(number, list);
  }
  const results: FakeArtistVoteResult[] = [...byNumber.entries()]
    .map(([number, voterIds]) => ({ number, count: voterIds.length, voterIds }))
    .sort((a, b) => b.count - a.count);

  const fakeIndex = round.order.findIndex((d) => d.playerId === round.fakeId);
  const fakeNumber = fakeIndex >= 0 ? fakeIndex + 1 : null;
  const fakeVotes = fakeNumber !== null ? (byNumber.get(fakeNumber)?.length ?? 0) : 0;
  const otherMax = Math.max(
    0,
    ...results.filter((r) => r.number !== fakeNumber).map((r) => r.count),
  );
  // Пойман только при строгом лидерстве его рисунка; ничья — блеф удался.
  const caught = fakeVotes > 0 && fakeVotes > otherMax;
  const guesserIds = fakeNumber !== null ? (byNumber.get(fakeNumber) ?? []) : [];
  const drawings: FakeArtistDrawing[] = round.order.map((d, i) => ({
    number: i + 1,
    image: d.image,
    playerId: d.playerId,
  }));

  const now = getClock().now();
  resultTimers.set(code, getClock().setTimer(code, () => afterReveal(code), FA_RESULTS_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => {
      const delta =
        p.id === round.fakeId
          ? caught
            ? 0
            : FA_ESCAPED_BONUS
          : caught
            ? FA_CAUGHT_BONUS
            : 0;
      return { ...p, score: delta, insights: Math.max(0, p.insights + delta) };
    }),
    game: {
      ...r.game,
      phase: 'fake_artist_results',
      timerEndsAt: now + FA_RESULTS_DURATION_MS,
      serverTime: now,
      fakeArtist: r.game.fakeArtist
        ? {
            ...r.game.fakeArtist,
            drawings,
            results,
            fakeId: round.fakeId,
            fakeNumber,
            caught,
            guesserIds,
          }
        : null,
    },
  }));
}