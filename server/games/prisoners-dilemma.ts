import type { PdChoice, PdPlayerResult, PdSubroundResult, Room } from '@party-game/shared';
import {
  MINIGAME_MIN_PLAYERS,
  PD_CHOICE_DURATION_MS,
  PD_EARLY_DELAY_MS,
  PD_INTERMISSION_DURATION_MS,
  PD_K0_ALL_COOPERATE,
  PD_K1_BETRAYER,
  PD_K1_COOPERATOR,
  PD_K2_BETRAYER,
  PD_K2_COOPERATOR,
  PD_KALL_BETRAY,
  PD_KMANY_BETRAYER,
  PD_KMANY_COOPERATOR,
  PD_REVEAL_DURATION_MS,
  PD_SECOND_MULTIPLIER,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';
import { getClock, type TimerHandle } from '../src/runtime';

const choices = new Map<string, Map<string, PdChoice>>();
// Банки до начала дилеммы: viewFor показывает их чужим зрителям, чтобы
// инсайты и score на табло не выдавали предателей до конца мини-игры.
const baseInsights = new Map<string, Map<string, number>>();
const choiceTimers = new Map<string, TimerHandle>();
const intermissionTimers = new Map<string, TimerHandle>();
const revealTimers = new Map<string, TimerHandle>();

let afterReveal: (code: string) => void = () => {};

export function setAfterReveal(handler: (code: string) => void): void {
  afterReveal = handler;
}

function clearTimers(code: string): void {
  for (const timers of [choiceTimers, intermissionTimers, revealTimers]) {
    const timer = timers.get(code);
    if (timer) getClock().clearTimer(timer);
    timers.delete(code);
  }
}

export function cleanupRoom(code: string): void {
  clearTimers(code);
  choices.delete(code);
  baseInsights.delete(code);
}

export function getBaseInsights(code: string): ReadonlyMap<string, number> | undefined {
  return baseInsights.get(code);
}

// Полосы по числу предателей k: k=0; k=1; k=2; 3≤k≤N−1; k=N.
// Не выбравшие считаются кооператорами.
export function calculatePayouts(
  playerIds: readonly string[],
  picks: ReadonlyMap<string, PdChoice>,
  multiplier: number,
): PdPlayerResult[] {
  const choiceOf = (id: string): PdChoice => picks.get(id) ?? 'cooperate';
  const k = playerIds.filter((id) => choiceOf(id) === 'betray').length;
  return playerIds.map((id) => {
    const choice = choiceOf(id);
    const betray = choice === 'betray';
    let base: number;
    if (k === 0) base = PD_K0_ALL_COOPERATE;
    else if (k === playerIds.length) base = PD_KALL_BETRAY;
    else if (k === 1) base = betray ? PD_K1_BETRAYER : PD_K1_COOPERATOR;
    else if (k === 2) base = betray ? PD_K2_BETRAYER : PD_K2_COOPERATOR;
    else base = betray ? PD_KMANY_BETRAYER : PD_KMANY_COOPERATOR;
    // Симметричное округление: Math.round(-7.5) = -7, для штрафов нужно -8.
    const scaled = base * multiplier;
    const amount = Math.sign(scaled) * Math.round(Math.abs(scaled));
    return { playerId: id, choice, amount };
  });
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
      'fake_artist_results',
      'profit_results',
      'social_interstitial',
    ].includes(room.game.phase)
  ) {
    return;
  }
  const connected = room.players.filter((p) => p.connected);
  if (connected.length < MINIGAME_MIN_PLAYERS['prisoners-dilemma']) return;

  clearTimers(code);
  choices.set(code, new Map());
  baseInsights.set(code, new Map(room.players.map((p) => [p.id, p.insights])));
  const now = getClock().now();
  choiceTimers.set(code, getClock().setTimer(code, () => resolveSubround(code), PD_CHOICE_DURATION_MS));

  return updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => ({ ...p, score: 0 })),
    game: {
      phase: 'pd_subround1',
      round: r.game.round + 1,
      timerEndsAt: now + PD_CHOICE_DURATION_MS,
      serverTime: now,
      focal: null,
      who: null,
      fakeArtist: null,
      profit: null,
      pd: {
        subround: 1,
        choicesCount: 0,
        totalPlayers: connected.length,
        chooserIds: [],
        first: null,
        second: null,
      },
      auction: null,
      tragedy: null,
    },
  }));
}

export type ChoiceResult = { ok: true } | { ok: false; error: string };

export function submitChoice(code: string, playerId: string, choice: PdChoice): ChoiceResult {
  const room = getRoom(code);
  if (
    !room ||
    (room.game.phase !== 'pd_subround1' && room.game.phase !== 'pd_subround2') ||
    !room.game.pd
  ) {
    return { ok: false, error: 'Сейчас не время выбора' };
  }
  if (choice !== 'cooperate' && choice !== 'betray') {
    return { ok: false, error: 'Некорректный выбор' };
  }
  if (!room.players.some((p) => p.id === playerId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  const roomChoices = choices.get(code);
  if (!roomChoices) return { ok: false, error: 'Раунд не активен' };
  roomChoices.set(playerId, choice);

  updateRoom(code, (r) =>
    r.game.pd
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            pd: {
              ...r.game.pd,
              choicesCount: roomChoices.size,
              chooserIds: [...roomChoices.keys()],
            },
          },
        }
      : r,
  );
  maybeEarlyResolve(code);
  return { ok: true };
}

function maybeEarlyResolve(code: string): void {
  const room = getRoom(code);
  if (!room || !room.game.pd) return;
  if (room.game.phase !== 'pd_subround1' && room.game.phase !== 'pd_subround2') return;
  const roomChoices = choices.get(code);
  if (!roomChoices) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => roomChoices.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= PD_EARLY_DELAY_MS
  ) {
    return;
  }
  const timer = choiceTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  choiceTimers.set(code, getClock().setTimer(code, () => resolveSubround(code), PD_EARLY_DELAY_MS));
  const endsAt = getClock().now() + PD_EARLY_DELAY_MS;
  updateRoom(code, (r) => ({
    ...r,
    game: { ...r.game, timerEndsAt: endsAt, serverTime: getClock().now() },
  }));
}

function resolveSubround(code: string): void {
  const room = getRoom(code);
  if (!room || !room.game.pd) return;
  const isFirst = room.game.phase === 'pd_subround1';
  const isSecond = room.game.phase === 'pd_subround2';
  if (!isFirst && !isSecond) return;
  clearTimers(code);

  const playerIds = room.players.map((p) => p.id);
  const multiplier = isSecond ? PD_SECOND_MULTIPLIER : 1;
  const results = calculatePayouts(playerIds, choices.get(code) ?? new Map(), multiplier);
  const betrayerIds = results.filter((r) => r.choice === 'betray').map((r) => r.playerId);
  const subroundResult: PdSubroundResult = {
    results,
    betrayerIds,
    betrayerCount: betrayerIds.length,
  };
  const amountOf = new Map(results.map((r) => [r.playerId, r.amount]));
  const now = getClock().now();

  if (isFirst) {
    intermissionTimers.set(
      code,
      getClock().setTimer(code, () => startSubround2(code), PD_INTERMISSION_DURATION_MS),
    );
  } else {
    revealTimers.set(code, getClock().setTimer(code, () => afterReveal(code), PD_REVEAL_DURATION_MS));
  }

  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => {
      const amount = amountOf.get(p.id) ?? 0;
      return { ...p, score: amount, insights: Math.max(0, p.insights + amount) };
    }),
    game: {
      ...r.game,
      phase: isFirst ? 'pd_intermission' : 'pd_reveal',
      timerEndsAt:
        now + (isFirst ? PD_INTERMISSION_DURATION_MS : PD_REVEAL_DURATION_MS),
      serverTime: now,
      pd: r.game.pd
        ? isFirst
          ? { ...r.game.pd, first: subroundResult }
          : { ...r.game.pd, second: subroundResult }
        : null,
    },
  }));
}

function startSubround2(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'pd_intermission' || !room.game.pd) return;
  clearTimers(code);
  choices.set(code, new Map());
  const now = getClock().now();
  choiceTimers.set(code, getClock().setTimer(code, () => resolveSubround(code), PD_CHOICE_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'pd_subround2',
      timerEndsAt: now + PD_CHOICE_DURATION_MS,
      serverTime: now,
      pd: r.game.pd
        ? { ...r.game.pd, subround: 2, choicesCount: 0, chooserIds: [] }
        : null,
    },
  }));
}
