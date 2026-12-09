// Раннер исследования мини-игр при N=2..10 (t66u/t70u). Запуск:
//   node orchestration/lib/check.mjs tests/balance/players-n-study-run.ts
// Самодостаточен (как run.ts): движок ./engine (виртуальные часы, настоящие
// server/games), детерминирован. Пишет docs/balance/sim/players-n-study.{csv,json}
// (каталог — env BALANCE_SIM_OUT_DIR). Пороги — только информативные (kind
// 'design'): раннер падает лишь при поломке (исключение/недостижение фазы).
//
// Для каждого N=2..10, по 200 сидов на игру; пул стратегий — pool9 как в
// pot-margin-sweep-run (sampled по сиду). Игры с MINIGAME_MIN_PLAYERS > N
// пропускаются (who-in-room и fake-artist при N=2). Метрики:
//   focal-points       — доля раундов с большинством, с ничьей лидеров, средний выигрыш;
//   who-in-room (N≥3)  — доля ничьих, средний итог игрока, доля «все получили 0»;
//   fake-artist (N≥3)  — доля «поймали», средний итог фальшивки и честного;
//   prisoners-dilemma  — распределение числа предателей (оба субраунда), средний итог, сумма;
//   profit-sharing     — доля принятых предложений, средняя доля диктатора
//                        (N=2 — с текущим флагом PROFIT_TWO_PLAYER_UNANIMOUS);
//   auction            — доля ничьих у победной ставки, средняя ставка победителя;
//   match              — полный матч (match.startMatch, duration 20/30 → focal +
//                        1–2 случайные доступные игры) → аукцион → трагедия при
//                        текущих числах shared: доля побед лидера после мини-игр,
//                        доля побед каждого места против честной 1/N, доля взрывов.
// Продакшн не трогается: никаких setPotParamsForSim, числа — из @party-game/shared.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MINIGAME_MIN_PLAYERS, PROFIT_TWO_PLAYER_UNANIMOUS, type GamePhase } from '@party-game/shared';
import {
  BASE_SEED,
  PNG,
  advanceToPhase,
  botRng,
  destroySimRoom,
  fireUntil,
  initEngine,
  makeRoom,
  playAuction,
  playFake,
  playFocal,
  playPd,
  playProfitRound,
  playWho,
  room,
  seeds,
  setFlow,
  type SimRoom,
} from './engine';
import { createRng } from '../../server/src/runtime';
import {
  auctionBid,
  dictatorProposal,
  dictatorVote,
  focalAnswer,
  pdChoice,
  tragedyDeclare,
  tragedyRequest,
  type BalanceStrategy,
} from './strategies';
import { positionOf } from './position';
import * as focal from '../../server/games/focal-points';
import * as who from '../../server/games/who-in-room';
import * as pd from '../../server/games/prisoners-dilemma';
import * as fake from '../../server/games/fake-artist';
import * as profit from '../../server/games/profit-sharing';
import * as auction from '../../server/games/auction';
import * as tragedy from '../../server/games/tragedy-of-commons';
import * as match from '../../server/games/match';
import { addThreshold, mean, share, studyVerdict, writeStudy, type Row, type StudyResult, type Threshold } from './report';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = process.env.BALANCE_SIM_OUT_DIR
  ? path.resolve(process.env.BALANCE_SIM_OUT_DIR)
  : path.join(ROOT, 'docs', 'balance', 'sim');

const NS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
const SEED_COUNT = 200;
// Пул как pool9 в pot-margin-sweep-run (sampled, один rng на игрока).
const POOL: BalanceStrategy[] = [
  'greedy', 'cooperator', 'random', 'value-bid', 'sniper', 'fair-share', 'sneak', 'all-zero', 'pot-aware',
];

function sampleTypes(n: number, seed: number, salt: number): BalanceStrategy[] {
  const rng = createRng(seed * 31 + salt * 7 + n * 101);
  return Array.from({ length: n }, () => POOL[Math.floor(rng() * POOL.length)]);
}

function ok(res: { ok: boolean; error?: string }, what: string): void {
  if (!res.ok) throw new Error(`${what}: ${res.error}`);
}

// --- focal-points ---

function focalByN(n: number, seedList: number[], rows: Row[]): Record<string, unknown> {
  let majority = 0;
  let tie = 0;
  const deltas: number[] = [];
  for (const seed of seedList) {
    const types = sampleTypes(n, seed, 0);
    const r = makeRoom(seed, n);
    try {
      const before = room(r.code).players.map((p) => p.insights);
      const state = playFocal(r, types.map((t, i) => focalAnswer(t, botRng(seed, i))));
      const groups = state.game.focal?.groups ?? [];
      const maxCount = Math.max(0, ...groups.map((g) => g.count));
      const hasMajority = groups.some((g) => g.majority);
      const hasTie = maxCount >= 2 && groups.filter((g) => g.count === maxCount).length > 1;
      if (hasMajority) majority += 1;
      if (hasTie) tie += 1;
      const ds = state.players.map((p, i) => p.insights - before[i]);
      deltas.push(...ds);
      rows.push({
        study: 'players-n-study', game: 'focal-points', n, seed,
        groups: groups.length, maxCount, majority: hasMajority, tie: hasTie, meanDelta: mean(ds),
      });
    } finally {
      destroySimRoom(r.code);
    }
  }
  return {
    runs: seedList.length,
    majorityRate: majority / seedList.length,
    tieRate: tie / seedList.length,
    meanInsightsDelta: mean(deltas),
  };
}

// --- who-in-room (N≥3) ---

function whoByN(n: number, seedList: number[], rows: Row[]): Record<string, unknown> {
  let ties = 0;
  let allZero = 0;
  const deltas: number[] = [];
  for (const seed of seedList) {
    const r = makeRoom(seed, n);
    try {
      const before = room(r.code).players.map((p) => p.insights);
      // Случайный голос за другого (не цикл): цикл при любом N даёт ничью 1:1:…
      // и не показывает распределение исходов.
      const targets = r.ids.map((id, i) => {
        const others = r.ids.filter((x) => x !== id);
        return others[Math.floor(botRng(seed, i)() * others.length)];
      });
      const state = playWho(r, targets);
      const penalized = state.game.who?.penalizedIds ?? [];
      const ds = state.players.map((p, i) => p.insights - before[i]);
      if (penalized.length > 1) ties += 1;
      if (ds.every((d) => d === 0)) allZero += 1;
      deltas.push(...ds);
      rows.push({
        study: 'players-n-study', game: 'who-in-room', n, seed,
        penalizedCount: penalized.length, tie: penalized.length > 1,
        allZero: ds.every((d) => d === 0), meanDelta: mean(ds),
      });
    } finally {
      destroySimRoom(r.code);
    }
  }
  return {
    runs: seedList.length,
    tieRate: ties / seedList.length,
    meanInsightsDelta: mean(deltas),
    allZeroRate: allZero / seedList.length,
  };
}

// --- fake-artist (N≥3) ---

function fakeByN(n: number, seedList: number[], rows: Row[]): Record<string, unknown> {
  const caughtFlags: boolean[] = [];
  const fakeDeltas: number[] = [];
  const honestDeltas: number[] = [];
  for (const seed of seedList) {
    const types = sampleTypes(n, seed, 2);
    const r = makeRoom(seed, n);
    try {
      const before = room(r.code).players.map((p) => p.insights);
      // Голоса как в playOpening раннера котла: не-random голосуют за место 1.
      const state = playFake(r, types.map((t, i) => (t === 'random' ? 1 + Math.floor(botRng(seed, i)() * n) : 1)));
      const fa = state.game.fakeArtist;
      const fakeIdx = fa?.fakeId ? r.ids.indexOf(fa.fakeId) : -1;
      if (fakeIdx < 0) throw new Error(`fake-artist: fakeId не найден (seed=${seed} n=${n})`);
      const caught = fa?.caught === true;
      caughtFlags.push(caught);
      state.players.forEach((p, i) => {
        const d = p.insights - before[i];
        if (i === fakeIdx) fakeDeltas.push(d);
        else honestDeltas.push(d);
      });
      rows.push({
        study: 'players-n-study', game: 'fake-artist', n, seed,
        fakeIdx, caught, fakeDelta: state.players[fakeIdx].insights - before[fakeIdx],
      });
    } finally {
      destroySimRoom(r.code);
    }
  }
  return {
    runs: seedList.length,
    caughtRate: share(caughtFlags),
    meanFakeDelta: mean(fakeDeltas),
    meanHonestDelta: mean(honestDeltas),
  };
}

// --- prisoners-dilemma ---

function pdByN(n: number, seedList: number[], rows: Row[]): Record<string, unknown> {
  const betrayers1: Record<number, number> = {};
  const betrayers2: Record<number, number> = {};
  const deltas: number[] = [];
  const sums: number[] = [];
  for (const seed of seedList) {
    const types = sampleTypes(n, seed, 3);
    const r = makeRoom(seed, n);
    try {
      const before = room(r.code).players.map((p) => p.insights);
      const state = playPd(
        r,
        types.map((t, i) => pdChoice(t, botRng(seed, i), 1, 0)),
        (fr) => types.map((t, i) => pdChoice(t, botRng(seed, i), 2, fr.betrayerIds.length)),
      );
      const b1 = state.game.pd?.first?.betrayerIds.length ?? 0;
      const b2 = state.game.pd?.second?.betrayerIds.length ?? 0;
      betrayers1[b1] = (betrayers1[b1] ?? 0) + 1;
      betrayers2[b2] = (betrayers2[b2] ?? 0) + 1;
      const ds = state.players.map((p, i) => p.insights - before[i]);
      deltas.push(...ds);
      const total = ds.reduce((s, d) => s + d, 0);
      sums.push(total);
      rows.push({
        study: 'players-n-study', game: 'prisoners-dilemma', n, seed,
        betrayers1: b1, betrayers2: b2, meanDelta: mean(ds), totalDelta: total,
      });
    } finally {
      destroySimRoom(r.code);
    }
  }
  return {
    runs: seedList.length,
    betrayerDistribution1: betrayers1,
    betrayerDistribution2: betrayers2,
    meanInsightsDelta: mean(deltas),
    meanTotalDelta: mean(sums),
  };
}

// --- profit-sharing ---

function profitByN(n: number, seedList: number[], rows: Row[]): Record<string, unknown> {
  const acceptedFlags: boolean[] = [];
  const dictatorShares: number[] = [];
  for (const seed of seedList) {
    const types = sampleTypes(n, seed, 4);
    const r = makeRoom(seed, n);
    try {
      const outcome = playProfitRound(
        r,
        (dictatorId, ids) => {
          const idx = r.ids.indexOf(dictatorId);
          return dictatorProposal(types[idx] ?? 'cooperator', botRng(seed, Math.max(0, idx)), ids, dictatorId);
        },
        (voterId, myShare) => {
          const idx = r.ids.indexOf(voterId);
          return dictatorVote(types[idx] ?? 'cooperator', botRng(seed, Math.max(0, idx)), myShare);
        },
      );
      const selfShare = outcome.room.game.profit?.proposal?.find((s) => s.playerId === outcome.dictatorId)?.amount ?? 0;
      acceptedFlags.push(outcome.accepted);
      dictatorShares.push(selfShare);
      rows.push({
        study: 'players-n-study', game: 'profit-sharing', n, seed,
        dictatorIdx: r.ids.indexOf(outcome.dictatorId), accepted: outcome.accepted, dictatorShare: selfShare,
      });
    } finally {
      destroySimRoom(r.code);
    }
  }
  return {
    runs: seedList.length,
    acceptRate: share(acceptedFlags),
    meanDictatorShare: mean(dictatorShares),
    ...(n === 2 ? { twoPlayerUnanimous: PROFIT_TWO_PLAYER_UNANIMOUS } : {}),
  };
}

// --- auction ---

function auctionByN(n: number, seedList: number[], rows: Row[]): Record<string, unknown> {
  let wins = 0;
  let tieWins = 0;
  const winnerBids: number[] = [];
  for (const seed of seedList) {
    const types = sampleTypes(n, seed, 5);
    const r = makeRoom(seed, n, { entryPhase: 'reveal', seats: Array.from({ length: n }, () => ({ insights: 20 })) });
    try {
      const bids = types.map((t, i) => auctionBid(t, botRng(seed, i), 20));
      const state = playAuction(r, bids);
      const winnerId = state.game.auction?.winnerId ?? null;
      const maxBid = Math.max(0, ...bids);
      const tieAtMax = maxBid > 0 && bids.filter((b) => b === maxBid).length > 1;
      if (winnerId !== null) {
        wins += 1;
        if (tieAtMax) tieWins += 1;
        winnerBids.push(bids[r.ids.indexOf(winnerId)]);
      }
      rows.push({
        study: 'players-n-study', game: 'auction', n, seed,
        maxBid, tieAtMax, winnerIdx: winnerId ? r.ids.indexOf(winnerId) : null,
        winnerBid: winnerId ? bids[r.ids.indexOf(winnerId)] : null,
      });
    } finally {
      destroySimRoom(r.code);
    }
  }
  return {
    runs: seedList.length,
    runsWithWinner: wins,
    tieAtWinningBidRate: wins > 0 ? tieWins / wins : 0,
    meanWinnerBid: mean(winnerBids),
  };
}

// --- полный матч: focal + 1–2 случайные доступные игры → аукцион → трагедия ---

// Доигрывает текущую мини-игру матча (игра уже стартовала планом match.advance):
// ходы ботов, затем reveal-фаза и переход к следующей игре/аукциону.
function driveMatchMini(r: SimRoom, types: BalanceStrategy[], seed: number): void {
  const n = types.length;
  const phase = room(r.code).game.phase;
  const leave = (revealPhase: GamePhase): void => {
    advanceToPhase(r.code, revealPhase);
    fireUntil(() => room(r.code).game.phase !== revealPhase, 'следующей игры или аукциона');
  };
  if (phase === 'act1_focal') {
    r.ids.forEach((id, i) => ok(focal.submitAnswer(r.code, id, focalAnswer(types[i], botRng(seed, i))), 'focal:answer'));
    leave('reveal');
  } else if (phase === 'who_vote') {
    r.ids.forEach((id, i) => {
      const others = r.ids.filter((x) => x !== id);
      ok(who.submitVote(r.code, id, others[Math.floor(botRng(seed, i)() * others.length)]), 'who:vote');
    });
    leave('who_reveal');
  } else if (phase === 'fake_artist_drawing') {
    r.ids.forEach((id) => ok(fake.submitDrawing(r.code, id, PNG), 'fakeartist:draw'));
    advanceToPhase(r.code, 'fake_artist_voting');
    r.ids.forEach((id, i) =>
      ok(fake.submitVote(r.code, id, types[i] === 'random' ? 1 + Math.floor(botRng(seed, i)() * n) : 1), 'fakeartist:vote'));
    leave('fake_artist_results');
  } else if (phase === 'pd_subround1') {
    r.ids.forEach((id, i) => ok(pd.submitChoice(r.code, id, pdChoice(types[i], botRng(seed, i), 1, 0)), 'pd:choose1'));
    advanceToPhase(r.code, 'pd_intermission');
    advanceToPhase(r.code, 'pd_subround2');
    const first = room(r.code).game.pd?.first;
    if (!first) throw new Error('pd.first отсутствует после субраунда 1');
    r.ids.forEach((id, i) =>
      ok(pd.submitChoice(r.code, id, pdChoice(types[i], botRng(seed, i), 2, first.betrayerIds.length)), 'pd:choose2'));
    leave('pd_reveal');
  } else if (phase === 'profit_dictator') {
    const dictatorId = profit.getDictatorId(r.code);
    if (!dictatorId) throw new Error('диктатор не выбран');
    const participants = room(r.code).players.filter((p) => p.connected).map((p) => p.id);
    const idx = r.ids.indexOf(dictatorId);
    ok(profit.submitProposal(
      r.code, dictatorId,
      dictatorProposal(types[idx] ?? 'cooperator', botRng(seed, Math.max(0, idx)), participants, dictatorId),
    ), 'profit:propose');
    advanceToPhase(r.code, 'profit_voting');
    const proposal = room(r.code).game.profit?.proposal ?? [];
    for (const p of room(r.code).players.filter((x) => x.connected)) {
      const vi = r.ids.indexOf(p.id);
      const myShare = proposal.find((s) => s.playerId === p.id)?.amount ?? 0;
      ok(profit.submitVote(r.code, p.id, dictatorVote(types[vi] ?? 'cooperator', botRng(seed, Math.max(0, vi)), myShare)), 'profit:vote');
    }
    leave('profit_results');
  } else {
    throw new Error(`match: неожиданная фаза мини-игры "${phase}"`);
  }
}

function matchByN(n: number, seedList: number[], rows: Row[]): Record<string, unknown> {
  let leaderRuns = 0;
  let leaderWins = 0;
  let exploded = 0;
  const roleWins: Record<'leader' | 'tied' | 'behind', number> = { leader: 0, tied: 0, behind: 0 };
  const roleCounts: Record<'leader' | 'tied' | 'behind', number> = { leader: 0, tied: 0, behind: 0 };
  const reached: number[] = [];
  setFlow('match');
  try {
    for (const seed of seedList) {
      const types = sampleTypes(n, seed, 6);
      // duration 20 → focal + 1 случайная доступная игра, 30 → focal + 2.
      const duration = seed % 2 === 0 ? 20 : 30;
      const r = makeRoom(seed, n, { duration });
      try {
        if (!match.startMatch(r.code)) throw new Error(`match:startMatch не стартовал (seed=${seed} n=${n})`);
        for (let guard = 0; guard < 8; guard++) {
          if (room(r.code).game.phase === 'auction') break;
          driveMatchMini(r, types, seed);
        }
        if (room(r.code).game.phase !== 'auction') throw new Error(`match: не дошли до аукциона (seed=${seed} n=${n})`);
        const afterMini = room(r.code).players;
        const banks = afterMini.map((p) => p.insights);
        const maxBank = Math.max(...banks);
        const leaderIdxs = banks.map((b, i) => (b === maxBank ? i : -1)).filter((i) => i >= 0);
        const leaderIdx = leaderIdxs.length === 1 ? leaderIdxs[0] : null;
        const bids = types.map((t, i) => auctionBid(t, botRng(seed, i), afterMini[i].insights));
        r.ids.forEach((id, i) => ok(auction.placeBid(r.code, id, bids[i]), 'auction:bid'));
        fireUntil(() => room(r.code).game.phase === 'act3_tragedy', 'трагедии после аукциона');
        // Позиция — по банкам после бокса/жилы (как getPositionFor на сервере).
        const capitals = room(r.code).players.filter((p) => p.connected).map((p) => p.insights);
        const positions = capitals.map((_, i) => positionOf(capitals, i));
        const rngs = types.map((_, i) => botRng(seed, i));
        types.forEach((t, i) =>
          ok(tragedy.submitDeclaration(r.code, r.ids[i], tragedyDeclare(t, rngs[i], n, positions[i])), 'tragedy:declare'));
        fireUntil(() => room(r.code).game.tragedy?.stage === 'request', 'стадии request');
        const tr = room(r.code).game.tragedy;
        if (!tr || tr.pot === null || tr.pot === undefined) throw new Error('котёл не зафиксирован');
        const pot = tr.pot;
        types.forEach((t, i) => {
          const myDeclaration = tr.declarations.find((d) => d.playerId === r.ids[i])?.share ?? 0;
          ok(tragedy.submitRequest(r.code, r.ids[i], tragedyRequest(t, rngs[i], n, undefined, positions[i], { pot, myDeclaration })), 'tragedy:request');
        });
        fireUntil(() => room(r.code).game.phase === 'results', 'results');
        const state = room(r.code);
        reached.push(seed);
        const winnerId = state.game.tragedy?.winnerId ?? null;
        const winnerIdx = winnerId ? r.ids.indexOf(winnerId) : null;
        const wasExploded = state.game.tragedy?.exploded === true;
        if (wasExploded) exploded += 1;
        if (leaderIdx !== null) {
          leaderRuns += 1;
          if (winnerIdx === leaderIdx) leaderWins += 1;
        }
        positions.forEach((pos, i) => {
          roleCounts[pos.role] += 1;
          if (winnerIdx === i) roleWins[pos.role] += 1;
          rows.push({
            study: 'players-n-study', game: 'match', n, seed, player: i, strategy: types[i],
            duration, role: pos.role, leaderAfterMini: leaderIdx === i,
            won: winnerIdx === i, exploded: wasExploded, finalInsights: state.players[i].insights,
          });
        });
      } finally {
        destroySimRoom(r.code);
      }
    }
  } finally {
    setFlow('manual');
  }
  const winRateByRole: Record<string, number | null> = {};
  for (const role of ['leader', 'tied', 'behind'] as const) {
    winRateByRole[role] = roleCounts[role] > 0 ? roleWins[role] / roleCounts[role] : null;
  }
  return {
    runs: reached.length,
    leaderRuns,
    leaderWinRate: leaderRuns > 0 ? leaderWins / leaderRuns : null,
    explodeRate: reached.length > 0 ? exploded / reached.length : 0,
    winRateByRole,
    roleCounts,
    fairWinRate: 1 / n,
  };
}

function main(): void {
  initEngine();
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const seedList = seeds(SEED_COUNT);
  const t0 = Date.now();
  const perN: Record<number, Record<string, unknown>> = {};
  const skipped: Record<number, string[]> = {};

  setFlow('manual');
  for (const n of NS) {
    const tn = Date.now();
    const games: Record<string, unknown> = {};
    games['focal-points'] = focalByN(n, seedList, rows);
    games['prisoners-dilemma'] = pdByN(n, seedList, rows);
    games['profit-sharing'] = profitByN(n, seedList, rows);
    games['auction'] = auctionByN(n, seedList, rows);
    const skip: string[] = [];
    if (MINIGAME_MIN_PLAYERS['who-in-room'] <= n) games['who-in-room'] = whoByN(n, seedList, rows);
    else skip.push('who-in-room');
    if (MINIGAME_MIN_PLAYERS['fake-artist'] <= n) games['fake-artist'] = fakeByN(n, seedList, rows);
    else skip.push('fake-artist');
    if (skip.length > 0) skipped[n] = skip;
    games['match'] = matchByN(n, seedList, rows);
    perN[n] = games;
    console.log(`[players-n-study] N=${n} done (${Date.now() - tn}ms)${skip.length > 0 ? ` skipped=[${skip.join(', ')}]` : ''}`);
  }

  // Пороги только информативные: подбор коэффициентов — за аналитиком/владельцем.
  addThreshold(thresholds, 'metrics-informative', 'design', true,
    'метрики по N=2..10 справочные (t66u/t70u); раннер ничего не выбирает и не меняет продакшн');
  addThreshold(thresholds, 'n2-minigames-skipped', 'design', true,
    `при N=2 пропущены игры с MINIGAME_MIN_PLAYERS>2: ${Object.entries(skipped).map(([n, g]) => `N=${n}: ${g.join('+')}`).join('; ') || 'нет'}`);
  addThreshold(thresholds, 'n2-profit-unanimous', 'design', true,
    `раздел прибыли при N=2 считается с текущим флагом PROFIT_TWO_PLAYER_UNANIMOUS=${PROFIT_TWO_PLAYER_UNANIMOUS} (предварительно t70u)`);

  const result: StudyResult = {
    study: 'players-n-study',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED,
      seedCount: SEED_COUNT,
      ns: NS,
      pool: POOL,
      minigameMinPlayers: MINIGAME_MIN_PLAYERS,
      profitTwoPlayerUnanimous: PROFIT_TWO_PLAYER_UNANIMOUS,
      skipped,
      perN,
      note: 'Раннер только считает; выбор предложит аналитик, утвердит владелец. Продакшн не менялся.',
    },
  };
  writeStudy(result, OUT_DIR);
  console.log(`artifacts: ${OUT_DIR}/players-n-study.{csv,json} (rows=${rows.length}, verdict=${studyVerdict(thresholds)}, ${Date.now() - t0}ms)`);
  console.log('PLAYERS N STUDY DONE');
}

try {
  main();
} catch (err) {
  console.error('PLAYERS N STUDY FAILED (runner error)');
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
}
