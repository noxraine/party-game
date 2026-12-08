// In-process движок симуляций баланса: виртуальные часы (как replay),
// настоящие модули server/games, без сокетов и без копирования формул.
// Продакшн-код не меняется: стартовые банки/артефакты/фаза входа задаются
// через публичный updateRoom как тестовая расстановка (setup), дальше
// всё считают сами игровые модули.
import type { ArtifactId, GamePhase, PdChoice, PdSubroundResult, Room } from '@party-game/shared';
import {
  closeRoom,
  createRoom,
  getRoom,
  initRooms,
  joinRoom,
  setPlayerConnected,
  updateRoom,
} from '../../server/src/rooms';
import { createRng, createVirtualClock, setClock, type VirtualClock } from '../../server/src/runtime';
import * as focal from '../../server/games/focal-points';
import * as who from '../../server/games/who-in-room';
import * as pd from '../../server/games/prisoners-dilemma';
import * as fake from '../../server/games/fake-artist';
import * as profit from '../../server/games/profit-sharing';
import * as auction from '../../server/games/auction';
import * as tragedy from '../../server/games/tragedy-of-commons';
import * as match from '../../server/games/match';

export const BASE_SEED = 20261201;
export const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let clock: VirtualClock;
let roomCounter = 0;

export function initEngine(): void {
  clock = createVirtualClock(1_000_000);
  setClock(clock);
  initRooms({ onChange: () => {}, onClosed: () => {} });
}

// 'manual': afterReveal — no-op, раннер сам управляет фазами (слой A).
// 'match': afterReveal = match.advance — настоящая связка мини-игра →
// аукцион → трагедия без плана ротации (слой B).
export function setFlow(mode: 'manual' | 'match'): void {
  const handler = mode === 'match' ? match.advance : () => {};
  focal.setAfterReveal(handler);
  who.setAfterReveal(handler);
  pd.setAfterReveal(handler);
  fake.setAfterReveal(handler);
  profit.setAfterReveal(handler);
}

export interface SeatSpec {
  insights?: number;
  artifact?: ArtifactId | null;
  connected?: boolean;
}

export interface SimRoom {
  code: string;
  seed: number;
  ids: string[];
}

export function makeRoom(
  seed: number,
  n: number,
  opts?: { entryPhase?: GamePhase; seats?: SeatSpec[]; duration?: 10 | 20 | 30 },
): SimRoom {
  const code = `SIM${(roomCounter++).toString(36).toUpperCase()}`;
  createRoom('sim-host', opts?.duration ?? 10, { code, seed });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = `${code}p${i}`;
    const joined = joinRoom(code, id, `P${i}`);
    if (!joined.ok) throw new Error(`join failed: ${joined.error}`);
    ids.push(id);
  }
  if (opts?.seats || opts?.entryPhase) applySeats(code, opts.seats ?? [], opts.entryPhase);
  return { code, seed, ids };
}

export function applySeats(code: string, seats: SeatSpec[], entryPhase?: GamePhase): void {
  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p, i) => {
      const s = seats[i];
      if (!s) return p;
      return {
        ...p,
        insights: s.insights !== undefined ? s.insights : p.insights,
        artifact: s.artifact !== undefined ? s.artifact : p.artifact,
        connected: s.connected !== undefined ? s.connected : p.connected,
      };
    }),
    game: entryPhase ? { ...r.game, phase: entryPhase } : r.game,
  }));
}

export function room(code: string): Room {
  const r = getRoom(code);
  if (!r) throw new Error(`room ${code} missing`);
  return r;
}

export function setConnected(code: string, playerId: string, connected: boolean): void {
  setPlayerConnected(code, playerId, connected);
}

export function addPlayer(code: string, name: string): string {
  const id = `${code}x${room(code).players.length}`;
  const joined = joinRoom(code, id, name);
  if (!joined.ok) throw new Error(`late join failed: ${joined.error}`);
  return id;
}

export function fireNext(): void {
  if (!clock.fireNext()) throw new Error('timer queue empty (runner bug)');
}

export function fireUntil(pred: () => boolean, what: string, maxSteps = 40): void {
  for (let i = 0; i < maxSteps; i++) {
    if (pred()) return;
    fireNext();
  }
  if (!pred()) throw new Error(`не дождались ${what} за ${maxSteps} таймеров`);
}

export function advanceToPhase(code: string, phase: GamePhase): void {
  fireUntil(() => room(code).game.phase === phase, `фазы ${phase}`);
}

// Трагедия начинается с экрана позиции (tragedy_position, 10с): объявления
// принимаются только в act3_tragedy/declare, поэтому ждём конец позиции.
export function waitTragedyDeclare(code: string): void {
  fireUntil(
    () => room(code).game.phase === 'act3_tragedy' && room(code).game.tragedy?.stage === 'declare',
    'стадии declare трагедии',
  );
}

function ok(res: { ok: boolean; error?: string }, what: string): void {
  if (!res.ok) throw new Error(`${what}: ${res.error}`);
}

// --- драйверы раундов: ходы функциями модулей, время — fireNext ---

export function playFocal(r: SimRoom, answers: (string | null)[]): Room {
  focal.startAct1(r.code);
  r.ids.forEach((id, i) => {
    if (answers[i] !== null) ok(focal.submitAnswer(r.code, id, answers[i]!), 'focal:answer');
  });
  advanceToPhase(r.code, 'reveal');
  return room(r.code);
}

export function playWho(r: SimRoom, targets: string[]): Room {
  who.startRound(r.code);
  r.ids.forEach((id, i) => ok(who.submitVote(r.code, id, targets[i]), 'who:vote'));
  advanceToPhase(r.code, 'who_reveal');
  return room(r.code);
}

export function playPd(
  r: SimRoom,
  first: (PdChoice | null)[],
  second: (firstResult: PdSubroundResult) => (PdChoice | null)[],
): Room {
  pd.startRound(r.code);
  r.ids.forEach((id, i) => {
    if (first[i] !== null) ok(pd.submitChoice(r.code, id, first[i]!), 'pd:choose1');
  });
  advanceToPhase(r.code, 'pd_intermission');
  advanceToPhase(r.code, 'pd_subround2');
  const firstResult = room(r.code).game.pd?.first;
  if (!firstResult) throw new Error('pd.first отсутствует после субраунда 1');
  const picks2 = second(firstResult);
  r.ids.forEach((id, i) => {
    if (picks2[i] !== null) ok(pd.submitChoice(r.code, id, picks2[i]!), 'pd:choose2');
  });
  advanceToPhase(r.code, 'pd_reveal');
  return room(r.code);
}

export function playFake(r: SimRoom, votes: number[]): Room {
  fake.startRound(r.code);
  r.ids.forEach((id) => ok(fake.submitDrawing(r.code, id, PNG), 'fakeartist:draw'));
  advanceToPhase(r.code, 'fake_artist_voting');
  r.ids.forEach((id, i) => ok(fake.submitVote(r.code, id, votes[i]), 'fakeartist:vote'));
  advanceToPhase(r.code, 'fake_artist_results');
  return room(r.code);
}

export function playAuction(r: SimRoom, bids: (number | null)[]): Room {
  auction.startAuction(r.code);
  r.ids.forEach((id, i) => {
    if (bids[i] !== null) ok(auction.placeBid(r.code, id, bids[i]!), 'auction:bid');
  });
  advanceToPhase(r.code, 'auction_reveal');
  return room(r.code);
}

// Запросы: готовый массив (как раньше) либо функция от публичного контекста
// стадии request (t40u): pot из зафиксированного снимка и своё объявление
// (сырая доля из снимка; не подавшим — подставленная справедливая доля).
export type TragedyRequestFn = (i: number, ctx: { pot: number; myDeclaration: number }) => number | null;

export function playTragedy(
  r: SimRoom,
  declarations: (number | null)[],
  requests: (number | null)[] | TragedyRequestFn,
): Room {
  tragedy.startTragedy(r.code);
  waitTragedyDeclare(r.code);
  r.ids.forEach((id, i) => {
    if (declarations[i] !== null) ok(tragedy.submitDeclaration(r.code, id, declarations[i]!), 'tragedy:declare');
  });
  // declare → reveal (12 с, котёл фиксируется) → request: reveal проходит таймером.
  fireUntil(() => room(r.code).game.tragedy?.stage === 'request', 'стадии request');
  if (typeof requests === 'function') {
    const t = room(r.code).game.tragedy;
    if (!t || t.pot === null || t.pot === undefined) {
      throw new Error('котёл не зафиксирован к стадии request');
    }
    const pot = t.pot;
    r.ids.forEach((id, i) => {
      const myDeclaration = t.declarations.find((d) => d.playerId === id)?.share ?? 0;
      const value = requests(i, { pot, myDeclaration });
      if (value !== null) ok(tragedy.submitRequest(r.code, id, value), 'tragedy:request');
    });
  } else {
    r.ids.forEach((id, i) => {
      if (requests[i] !== null) ok(tragedy.submitRequest(r.code, id, requests[i]!), 'tragedy:request');
    });
  }
  advanceToPhase(r.code, 'results');
  return room(r.code);
}

export interface ProfitRoundOutcome {
  room: Room;
  dictatorId: string;
  accepted: boolean;
}

export function playProfitRound(
  r: SimRoom,
  propose: (dictatorId: string, ids: string[]) => { playerId: string; amount: number }[],
  vote: (voterId: string, myShare: number) => boolean,
): ProfitRoundOutcome {
  profit.startRound(r.code);
  const dictatorId = profit.getDictatorId(r.code);
  if (!dictatorId) throw new Error('диктатор не выбран');
  // Предложение собирается только по подключённым участникам (participantIds).
  const participants = room(r.code).players.filter((p) => p.connected).map((p) => p.id);
  ok(profit.submitProposal(r.code, dictatorId, propose(dictatorId, participants)), 'profit:propose');
  advanceToPhase(r.code, 'profit_voting');
  const proposal = room(r.code).game.profit?.proposal ?? [];
  const connected = room(r.code).players.filter((p) => p.connected);
  for (const p of connected) {
    const myShare = proposal.find((s) => s.playerId === p.id)?.amount ?? 0;
    ok(profit.submitVote(r.code, p.id, vote(p.id, myShare)), 'profit:vote');
  }
  advanceToPhase(r.code, 'profit_results');
  const state = room(r.code);
  return { room: state, dictatorId, accepted: state.game.profit?.accepted === true };
}

// Точная копия последовательности game:reset из commands.ts: банки и
// артефакты обнуляются (focal.resetToLobby), указатель диктатора сбрасывается
// (profit.forgetRoom) — следующий диктатор выбирается заново случайно.
export function gameReset(code: string): void {
  focal.resetToLobby(code);
  who.cleanupRoom(code);
  pd.cleanupRoom(code);
  fake.cleanupRoom(code);
  profit.cleanupRoom(code);
  profit.forgetRoom(code);
  auction.cleanupRoom(code);
  tragedy.cleanupRoom(code);
  match.cleanupRoom(code);
}

export function destroySimRoom(code: string): void {
  gameReset(code);
  closeRoom(code);
}

export function botRng(seed: number, playerIndex: number): () => number {
  return createRng(seed + playerIndex * 7919);
}

export function seeds(count: number): number[] {
  return Array.from({ length: count }, (_, i) => BASE_SEED + i);
}
