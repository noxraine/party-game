import type { ProfitShare, Room } from '@party-game/shared';
import {
  MINIGAME_MIN_PLAYERS,
  PROFIT_ACCEPT_DENOMINATOR,
  PROFIT_ACCEPT_NUMERATOR,
  PROFIT_DICTATE_DURATION_MS,
  PROFIT_EARLY_DELAY_MS,
  PROFIT_POOL,
  PROFIT_PROPOSAL_DURATION_MS,
  PROFIT_RESULTS_DURATION_MS,
  PROFIT_TWO_PLAYER_UNANIMOUS,
  PROFIT_VOTE_DURATION_MS,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';
import { getClock, roomRandom, type TimerHandle } from '../src/runtime';

interface RoundData {
  dictatorId: string;
  participantIds: string[];
  proposal: Map<string, number> | null;
  votes: Map<string, boolean>;
}

const rounds = new Map<string, RoundData>();
// Указатель ротации диктатора живёт в рамках матча: game:reset и закрытие
// комнаты вызывают forgetRoom, после чего первый диктатор выбирается заново.
const nextDictators = new Map<string, string>();
const dictateTimers = new Map<string, TimerHandle>();
const proposalTimers = new Map<string, TimerHandle>();
const voteTimers = new Map<string, TimerHandle>();
const resultTimers = new Map<string, TimerHandle>();

let afterReveal: (code: string) => void = () => {};

export function setAfterReveal(handler: (code: string) => void): void {
  afterReveal = handler;
}

function clearTimers(code: string): void {
  for (const timers of [dictateTimers, proposalTimers, voteTimers, resultTimers]) {
    const timer = timers.get(code);
    if (timer) getClock().clearTimer(timer);
    timers.delete(code);
  }
}

export function cleanupRoom(code: string): void {
  clearTimers(code);
  rounds.delete(code);
}

export function forgetRoom(code: string): void {
  nextDictators.delete(code);
}

// Секрет раунда: диктатор известен только серверу до раскрытия; в broadcast
// он подставляется лишь самому диктатору в фазе распределения.
export function getDictatorId(code: string): string | null {
  return rounds.get(code)?.dictatorId ?? null;
}

function pickDictator(code: string, room: Room, connected: readonly { id: string }[]): string {
  const next = nextDictators.get(code);
  if (next) {
    if (connected.some((p) => p.id === next)) return next;
    // Указатель есть, но игрок отключён/удалён: идём по кругу от него
    // (включительно) до первого подключённого, без случайного перевыбора.
    const start = Math.max(0, room.players.findIndex((p) => p.id === next));
    for (let i = 0; i < room.players.length; i++) {
      const candidate = room.players[(start + i) % room.players.length];
      if (candidate.connected) return candidate.id;
    }
  }
  return connected[Math.floor(roomRandom(code) * connected.length)].id;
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
      'fake_artist_results',
      'social_interstitial',
    ].includes(room.game.phase)
  ) {
    return;
  }
  const connected = room.players.filter((p) => p.connected);
  if (connected.length < MINIGAME_MIN_PLAYERS['profit-sharing']) return;

  clearTimers(code);
  const dictatorId = pickDictator(code, room, connected);
  const dictatorIndex = room.players.findIndex((p) => p.id === dictatorId);
  nextDictators.set(
    code,
    room.players[(dictatorIndex + 1) % room.players.length].id,
  );
  rounds.set(code, {
    dictatorId,
    participantIds: connected.map((p) => p.id),
    proposal: null,
    votes: new Map(),
  });
  const now = getClock().now();
  dictateTimers.set(code, getClock().setTimer(code, () => endDictation(code), PROFIT_DICTATE_DURATION_MS));

  return updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => ({ ...p, score: 0 })),
    game: {
      phase: 'profit_dictator',
      round: r.game.round + 1,
      timerEndsAt: now + PROFIT_DICTATE_DURATION_MS,
      serverTime: now,
      focal: null,
      who: null,
      pd: null,
      fakeArtist: null,
      profit: {
        pool: PROFIT_POOL,
        totalPlayers: connected.length,
        dictatorId: null,
        proposal: null,
        votesCount: 0,
        voterIds: [],
        acceptCount: null,
        rejectCount: null,
        accepted: null,
      },
      auction: null,
      tragedy: null,
    },
  }));
}

export type SubmitResult = { ok: true } | { ok: false; error: string };

export function submitProposal(
  code: string,
  playerId: string,
  shares: readonly ProfitShare[],
): SubmitResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'profit_dictator' || !room.game.profit) {
    return { ok: false, error: 'Сейчас не время распределения' };
  }
  const round = rounds.get(code);
  if (!round) return { ok: false, error: 'Раунд не активен' };
  if (playerId !== round.dictatorId) {
    return { ok: false, error: 'Предложение может отправить только диктатор' };
  }
  if (!Array.isArray(shares)) {
    return { ok: false, error: 'Некорректное предложение' };
  }
  const byId = new Map<string, number>();
  for (const share of shares) {
    if (
      !share ||
      typeof share.playerId !== 'string' ||
      !Number.isInteger(share.amount) ||
      share.amount < 0 ||
      byId.has(share.playerId)
    ) {
      return { ok: false, error: 'Доли должны быть целыми неотрицательными, без повторов' };
    }
    byId.set(share.playerId, share.amount);
  }
  const playerIds = round.participantIds;
  if (byId.size !== playerIds.length || !playerIds.every((id) => byId.has(id))) {
    return { ok: false, error: 'Учти всех подключённых участников ровно один раз' };
  }
  const total = [...byId.values()].reduce((sum, amount) => sum + amount, 0);
  if (total !== PROFIT_POOL) {
    return { ok: false, error: `Сумма долей должна равняться ${PROFIT_POOL}` };
  }
  round.proposal = byId;

  const proposal: ProfitShare[] = playerIds.map((id) => ({
    playerId: id,
    amount: byId.get(id)!,
  }));
  clearTimers(code);
  const now = getClock().now();
  proposalTimers.set(code, getClock().setTimer(code, () => startVoting(code), PROFIT_PROPOSAL_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'profit_proposal',
      timerEndsAt: now + PROFIT_PROPOSAL_DURATION_MS,
      serverTime: now,
      profit: r.game.profit ? { ...r.game.profit, proposal } : null,
    },
  }));
  return { ok: true };
}

function endDictation(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'profit_dictator' || !room.game.profit) return;
  const round = rounds.get(code);
  if (!round || round.proposal) return;
  // Диктатор не успел — предложение не состоялось, пул сгорает.
  finishRound(code, false);
}

function startVoting(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'profit_proposal' || !room.game.profit) return;
  clearTimers(code);
  const now = getClock().now();
  voteTimers.set(code, getClock().setTimer(code, () => endVoting(code), PROFIT_VOTE_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'profit_voting',
      timerEndsAt: now + PROFIT_VOTE_DURATION_MS,
      serverTime: now,
    },
  }));
}

export function submitVote(code: string, voterId: string, accept: boolean): SubmitResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'profit_voting' || !room.game.profit) {
    return { ok: false, error: 'Сейчас не время голосования' };
  }
  if (typeof accept !== 'boolean') {
    return { ok: false, error: 'Некорректный голос' };
  }
  const round = rounds.get(code);
  if (!round || !round.proposal) return { ok: false, error: 'Раунд не активен' };
  if (!round.participantIds.includes(voterId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  round.votes.set(voterId, accept);

  updateRoom(code, (r) =>
    r.game.profit
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            profit: {
              ...r.game.profit,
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

export function maybeEarlyVote(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'profit_voting' || !room.game.profit) return;
  const round = rounds.get(code);
  if (!round) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => round.votes.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= PROFIT_EARLY_DELAY_MS
  ) {
    return;
  }
  const timer = voteTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  voteTimers.set(code, getClock().setTimer(code, () => endVoting(code), PROFIT_EARLY_DELAY_MS));
  const endsAt = getClock().now() + PROFIT_EARLY_DELAY_MS;
  updateRoom(code, (r) => ({
    ...r,
    game: { ...r.game, timerEndsAt: endsAt, serverTime: getClock().now() },
  }));
}

function endVoting(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'profit_voting' || !room.game.profit) return;
  const round = rounds.get(code);
  if (!round || !round.proposal) return;
  // Принято, если «за» не меньше порога PROFIT_ACCEPT_*; молчание — не «за».
  const acceptCount = [...round.votes.values()].filter(Boolean).length;
  let accepted: boolean;
  if (PROFIT_TWO_PLAYER_UNANIMOUS && round.participantIds.length === 2) {
    // t70u (предварительно): при 2 участниках порог ≥1/2 вырождается —
    // нужно «за» от обоих («ультиматум»).
    accepted = acceptCount === round.participantIds.length;
  } else {
    accepted =
      acceptCount * PROFIT_ACCEPT_DENOMINATOR >=
      round.participantIds.length * PROFIT_ACCEPT_NUMERATOR;
  }
  finishRound(code, accepted);
}

function finishRound(code: string, accepted: boolean): void {
  const room = getRoom(code);
  if (!room || !room.game.profit) return;
  const round = rounds.get(code);
  if (!round) return;
  clearTimers(code);

  const acceptCount = [...round.votes.values()].filter(Boolean).length;
  const rejectCount = [...round.votes.values()].filter((v) => !v).length;
  const now = getClock().now();
  resultTimers.set(code, getClock().setTimer(code, () => afterReveal(code), PROFIT_RESULTS_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => {
      const delta = accepted ? (round.proposal?.get(p.id) ?? 0) : 0;
      return { ...p, score: delta, insights: Math.max(0, p.insights + delta) };
    }),
    game: {
      ...r.game,
      phase: 'profit_results',
      timerEndsAt: now + PROFIT_RESULTS_DURATION_MS,
      serverTime: now,
      profit: r.game.profit
        ? {
            ...r.game.profit,
            dictatorId: round.dictatorId,
            acceptCount,
            rejectCount,
            accepted,
          }
        : null,
    },
  }));
}