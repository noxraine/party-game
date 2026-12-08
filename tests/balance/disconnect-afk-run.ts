// Раннер влияния правила отключившегося/AFK игрока R1–R7 (t56u,
// docs/balance/2026-12-07-disconnect-rule.md §8, D6) на баланс «Трагедии общин».
// ТОЛЬКО измерение: продакшн и числа баланса не меняются (allow_balance: false).
// Запуск: node orchestration/lib/check.mjs tests/balance/disconnect-afk-run.ts
//
// Протокол — pot-margin-sweep-run.ts: движок ./engine (виртуальные часы,
// настоящие server/games), setFlow('match'), 5 opening'ов × 200 сидов BASE_SEED…,
// боты с позицией aware, стратегии из ./strategies с ctx котла (один rng на
// игрока: сначала объявление, потом запрос). Продакшн-константы из
// @party-game/shared (τ=0.5, P_min=100, k=110) — без setPotParamsForSim.
// Группы: sampled N=4/6/8 по 1000 матчей, пулы pool8/pool9 (те же сиды и
// составы, что в sweep, ради сравнимости).
//
// Профили (один выпавший на матч, детерминированно по сиду):
//   none             — никто не выпадает; регрессия к эталонам t58u
//                      42.5/48.3/61.9 % (pool9) по правилу t39u (эталон в 95% ДИ);
//   afk1             — случайный игрок объявляет, но не подаёт запрос (подключён);
//   drop-after-lock  — случайный отключается после фиксации снимка (стадия request),
//                      запрос не подаёт (R2: дефолт = объявление);
//   drop-before-lock — случайный объявляет и отключается ДО фиксации снимка
//                      (вне снимка, R3: 0/0, вне кандидатов победы/енота);
//   afk-strategic    — отстающий по позиции (behind) не подаёт запрос; если все
//                      равны (behind нет) — матч идёт без выпавшего.
// afk1/drop-after-lock/drop-before-lock используют одного и того же victim
// (сравнимость профилей); afk-strategic выбирает среди behind тем же rng.
//
// «Как было бы» (старое поведение, неподавший = 0) пересчитывается раннером по
// тем же запросам БЕЗ правки продакшна. Старый resolve (git 199a3f0) отличался
// только finalePlayers (request ?? 0 для всех) и determineWinner (кандидаты —
// все, без excluded); первый бросок roomRandom в resolve — выбор победителя.
// Поэтому старый победитель воспроизводится точно: ГПСЧ комнаты восстанавливается
// к числу бросков до resolve (probe + findRngDraws, как в sweep), один бросок —
// pickRandom по старому набору кандидатов. Взрыв/сумма пересчитываются чисто.
//
// Клон: матч играется один раз до auction_reveal (playBase, как в sweep), каждый
// профиль доигрывает трагедию из клона комнаты с восстановленным ГПСЧ. Контроль:
// число бросков до resolve должно равняться base.rngDraws (между auction_reveal
// и resolve бросков roomRandom нет) — расхождение валит прогон.
//
// Артефакты: docs/balance/sim/disconnect-afk.{csv,json} (каталог — env
// BALANCE_SIM_OUT_DIR). Детерминирован: повторный запуск даёт тот же JSON
// (elapsedMs сохраняется при совпадении остального, как в sweep).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GOLD_VEIN_INSIGHTS,
  POT_LIMIT_SQRT_COEFF,
  TRAGEDY_POT_MARGIN,
  TRAGEDY_POT_MIN,
  type Room,
} from '@party-game/shared';
import {
  BASE_SEED,
  botRng,
  destroySimRoom,
  fireUntil,
  initEngine,
  makeRoom,
  playFake,
  playFocal,
  playPd,
  playProfitRound,
  playWho,
  room,
  seeds,
  setConnected,
  setFlow,
} from './engine';
import { createRng, initRoomRng, roomRandom } from '../../server/src/runtime';
import { updateRoom } from '../../server/src/rooms';
import {
  auctionBid,
  dictatorProposal,
  dictatorVote,
  focalAnswer,
  pdChoice,
  tragedyDeclare,
  tragedyRequest,
  type BalanceStrategy,
  type BotPosition,
} from './strategies';
import { positionOf } from './position';
import * as auction from '../../server/games/auction';
import * as tragedy from '../../server/games/tragedy-of-commons';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = process.env.BALANCE_SIM_OUT_DIR
  ? path.resolve(process.env.BALANCE_SIM_OUT_DIR)
  : path.join(ROOT, 'docs', 'balance', 'sim');

const POOL8: BalanceStrategy[] = [
  'greedy', 'cooperator', 'random', 'value-bid', 'sniper', 'fair-share', 'sneak', 'all-zero',
];
const POOL9: BalanceStrategy[] = [...POOL8, 'pot-aware'];
const POOLS: { id: string; types: BalanceStrategy[] }[] = [
  { id: 'pool8', types: POOL8 },
  { id: 'pool9', types: POOL9 },
];

const OPENINGS = ['focal-points', 'who-in-room', 'fake-artist', 'prisoners-dilemma', 'profit-sharing'] as const;
type Opening = (typeof OPENINGS)[number];

const PROFILES = ['none', 'afk1', 'drop-after-lock', 'drop-before-lock', 'afk-strategic'] as const;
type Profile = (typeof PROFILES)[number];

const SAMPLED_NS = [4, 6, 8] as const;
const SEED_COUNT = 200;

// Эталоны владельца t58u (pool9, продакшн-константы k=110/τ=0.5), правило t39u.
// Те же значения, что T58U_REFS в pot-margin-sweep-run.ts.
const T58U_REFS: Record<number, number> = { 4: 0.425, 6: 0.483, 8: 0.619 };

function waldCi95(share: number, n: number): [number, number] {
  const half = 1.96 * Math.sqrt((share * (1 - share)) / n);
  return [share - half, share + half];
}

function sampleTypes(pool: BalanceStrategy[], n: number, seed: number, openingIdx: number): BalanceStrategy[] {
  const rng = createRng(seed * 31 + openingIdx * 7 + n * 101);
  return Array.from({ length: n }, () => pool[Math.floor(rng() * pool.length)]);
}

// Один в один playOpening из pot-margin-sweep-run.ts.
function playOpening(r: ReturnType<typeof makeRoom>, opening: Opening, types: BalanceStrategy[], seed: number): void {
  const n = types.length;
  if (opening === 'focal-points') {
    playFocal(r, types.map((t, i) => focalAnswer(t, botRng(seed, i))));
  } else if (opening === 'who-in-room') {
    playWho(r, r.ids.map((_, i) => r.ids[(i + 1) % n]));
  } else if (opening === 'fake-artist') {
    playFake(r, types.map((t, i) => (t === 'random' ? 1 + Math.floor(botRng(seed, i)() * n) : 1)));
  } else if (opening === 'prisoners-dilemma') {
    const first = types.map((t, i) => pdChoice(t, botRng(seed, i), 1, 0));
    playPd(r, first, (fr) => {
      const b = fr.betrayerIds.length;
      return types.map((t, i) => pdChoice(t, botRng(seed, i), 2, b));
    });
  } else {
    playProfitRound(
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
  }
}

interface Outcome {
  limit: number;
  pot: number;
  declaredSum: number;
  totalRequests: number;
  exploded: boolean;
  winnerIndex: number | null;
  overDeclaredCount: number;
  overDeclaredTotal: number;
  effectives: number[];
  requests: { request: number; effective: number; defaulted: boolean }[];
  draws: number; // бросков roomRandom до resolve (для точного пересчёта старого победителя)
}

function readOutcome(code: string, ids: string[], draws: number): Outcome {
  const t = room(code).game.tragedy;
  if (!t || t.pot === null || t.limit === null || t.totalRequests === null || t.exploded === null) {
    throw new Error('трагедия не дошла до results');
  }
  const reqs = t.requests ?? [];
  return {
    limit: t.limit,
    pot: t.pot,
    declaredSum: t.declaredSum ?? 0,
    totalRequests: t.totalRequests,
    exploded: t.exploded,
    winnerIndex: t.winnerId ? ids.indexOf(t.winnerId) : null,
    overDeclaredCount: t.overDeclaredCount ?? 0,
    overDeclaredTotal: t.overDeclaredTotal ?? 0,
    effectives: reqs.map((q) => q.effective),
    requests: reqs.map((q) => ({ request: q.request, effective: q.effective, defaulted: q.defaulted === true })),
    draws,
  };
}

// --- клонирование: матч играется один раз до auction_reveal (как в sweep) ---

interface BaseMatch {
  code: string;
  ids: string[];
  seed: number;
  n: number;
  types: BalanceStrategy[];
  baseRoom: Room;
  rngDraws: number;
  limit: number;
}

function findRngDraws(seed: number, probe: number): number {
  const rng = createRng(seed);
  for (let j = 1; j <= 4096; j++) {
    if (rng() === probe) return j - 1;
  }
  throw new Error('rng probe not found within 4096 draws (runner bug)');
}

function playBase(seed: number, n: number, opening: Opening, types: BalanceStrategy[]): BaseMatch {
  const r = makeRoom(seed, n);
  playOpening(r, opening, types, seed);
  fireUntil(() => room(r.code).game.phase === 'auction', `auction after ${opening}`);
  const afterMini = room(r.code).players;
  const bids = types.map((t, i) => auctionBid(t, botRng(seed, i), afterMini[i].insights));
  r.ids.forEach((id, i) => {
    const res = auction.placeBid(r.code, id, bids[i]);
    if (!res.ok) throw new Error(`auction:bid: ${res.error}`);
  });
  fireUntil(() => room(r.code).game.phase === 'auction_reveal', 'auction_reveal');
  const box = auction.takeSealedBox(r.code);
  auction.cleanupRoom(r.code);
  if (box) {
    updateRoom(r.code, (cur) => ({
      ...cur,
      players: cur.players.map((p) =>
        p.id === box.winnerId
          ? {
              ...p,
              artifact: box.artifact,
              insights: p.insights + (box.artifact === 'gold_vein' ? GOLD_VEIN_INSIGHTS : 0),
            }
          : p,
      ),
    }));
  }
  const baseRoom = room(r.code);
  const probe = roomRandom(r.code);
  const rngDraws = findRngDraws(seed, probe);
  const limit = tragedy.calculateAdaptiveLimit(baseRoom.players);
  return { code: r.code, ids: r.ids, seed, n, types, baseRoom, rngDraws, limit };
}

function strictLeaderIndex(base: BaseMatch): number | null {
  const banks = base.baseRoom.players.filter((p) => p.connected).map((p) => p.insights);
  const max = Math.max(...banks);
  const idxs = banks.map((b, i) => (b === max ? i : -1)).filter((i) => i >= 0);
  return idxs.length === 1 ? idxs[0] : null;
}

// Детерминированный выбор выпавшего по сиду. random — общий для afk1/drop-*;
// strategic — среди отстающих (behind) по банкам после бокса/жилы.
function victimsFor(base: BaseMatch, openingIdx: number): { random: number; strategic: number | null } {
  const rng = createRng(base.seed * 131 + openingIdx * 17 + base.n * 1009 + 424243);
  const random = Math.floor(rng() * base.n);
  const banks = base.baseRoom.players.map((p) => p.insights);
  const behind = banks.map((_, i) => (positionOf(banks, i).role === 'behind' ? i : -1)).filter((i) => i >= 0);
  const strategic = behind.length > 0 ? behind[Math.floor(rng() * behind.length)] : null;
  return { random, strategic };
}

let ruleFailures = 0;
const ruleMessages: string[] = [];
function ruleFail(msg: string): void {
  ruleFailures += 1;
  if (ruleMessages.length < 5) ruleMessages.push(msg);
}

function replayProfile(base: BaseMatch, profile: Profile, victim: number | null): Outcome {
  const { code, ids, seed, n, types, baseRoom, rngDraws } = base;
  tragedy.cleanupRoom(code);
  updateRoom(code, () => structuredClone(baseRoom));
  initRoomRng(code, seed);
  for (let d = 0; d < rngDraws; d++) roomRandom(code);
  tragedy.startTragedy(code);
  fireUntil(
    () => room(code).game.phase === 'act3_tragedy' && room(code).game.tragedy?.stage === 'declare',
    'стадии declare',
  );

  // Позиции — по подключённым на момент declare (для всех профилей здесь все
  // подключены: drop-before-lock отключается ПОСЛЕ объявления). Совпадает с
  // finishTragedy sweep для none → регрессия эталонов воспроизводима.
  const players = room(code).players;
  const connectedIdx = players.map((p, i) => (p.connected ? i : -1)).filter((i) => i >= 0);
  const banks = connectedIdx.map((i) => players[i].insights);
  const positions: (BotPosition | undefined)[] = new Array(n);
  connectedIdx.forEach((pi, k) => {
    positions[pi] = positionOf(banks, k);
  });

  const rngs = types.map((_, i) => botRng(seed, i));
  types.forEach((t, i) => {
    const res = tragedy.submitDeclaration(code, ids[i], tragedyDeclare(t, rngs[i], n, positions[i]));
    if (!res.ok) throw new Error(`tragedy:declare: ${res.error}`);
  });

  // drop-before-lock: объявление подано, но снимок фиксируется без него (вне снимка).
  if (profile === 'drop-before-lock' && victim !== null) setConnected(code, ids[victim], false);

  fireUntil(() => room(code).game.tragedy?.stage === 'request', 'стадии request');

  // drop-after-lock: снимок уже зафиксирован с ним, отключается до запроса.
  if (profile === 'drop-after-lock' && victim !== null) setConnected(code, ids[victim], false);

  const tr = room(code).game.tragedy;
  if (!tr || tr.pot === null || tr.pot === undefined) throw new Error('котёл не зафиксирован');
  const pot = tr.pot;
  types.forEach((t, i) => {
    if (victim !== null && i === victim) return; // выпавший/AFK не подаёт запрос
    const myDeclaration = tr.declarations.find((d) => d.playerId === ids[i])?.share ?? 0;
    const res = tragedy.submitRequest(code, ids[i], tragedyRequest(t, rngs[i], n, undefined, positions[i], { pot, myDeclaration }));
    if (!res.ok) throw new Error(`tragedy:request: ${res.error}`);
  });

  // Точное число бросков до resolve: probe + восстановление (как клон в sweep).
  const probe = roomRandom(code);
  const draws = findRngDraws(seed, probe);
  initRoomRng(code, seed);
  for (let d = 0; d < draws; d++) roomRandom(code);
  fireUntil(() => room(code).game.phase === 'results', 'results');
  const o = readOutcome(code, ids, draws);

  // Инварианты R2/R3 на фактическом payload (регрессия правила внутри симуляции).
  if (victim !== null) {
    const vr = o.requests[victim];
    if (!vr) throw new Error('victim отсутствует в раскрытии запросов');
    if (profile === 'drop-before-lock') {
      if (vr.request !== 0 || vr.effective !== 0 || vr.defaulted || o.winnerIndex === victim) {
        ruleFail(
          `R3: ${profile} seed=${seed} n=${n} victim=${victim} req=${vr.request} eff=${vr.effective} ` +
            `defaulted=${vr.defaulted} winner=${o.winnerIndex}`,
        );
      }
    } else {
      const share = room(code).game.tragedy?.declarations.find((d) => d.playerId === ids[victim])?.share;
      if (!vr.defaulted || share === undefined || vr.request !== share) {
        ruleFail(
          `R2: ${profile} seed=${seed} n=${n} victim=${victim} req=${vr.request} share=${share} defaulted=${vr.defaulted}`,
        );
      }
    }
  }
  return o;
}

// Старое поведение (неподавший = 0, кандидаты — все) по тем же запросам.
// Точный тай-брейк: первый бросок resolve восстанавливается из draws.
function oldBehavior(
  base: BaseMatch,
  o: Outcome,
  victim: number | null,
): { exploded: boolean; winnerIndex: number | null; totalRequests: number } {
  if (victim === null) {
    return { exploded: o.exploded, winnerIndex: o.winnerIndex, totalRequests: o.totalRequests };
  }
  const players = base.baseRoom.players;
  const effectives = players.map((_, i) => (i === victim ? 0 : o.effectives[i]));
  const totalRequests = effectives.reduce((s, v) => s + v, 0);
  const exploded = totalRequests === 0 || totalRequests > o.pot;
  let winnerIndex: number | null = null;
  if (totalRequests > 0) {
    const all = players.map((_, i) => i);
    let candidates: number[];
    if (totalRequests <= o.pot) {
      const maxCapital = Math.max(...players.map((p) => p.insights));
      candidates = all.filter((i) => players[i].insights === maxCapital);
    } else {
      const shielded = all.filter((i) => players[i].artifact === 'shield_chaos');
      const pool = shielded.length > 0 ? shielded : all;
      const minEff = Math.min(...pool.map((i) => effectives[i]));
      candidates = pool.filter((i) => effectives[i] === minEff);
    }
    initRoomRng(base.code, base.seed);
    for (let d = 0; d < o.draws; d++) roomRandom(base.code);
    winnerIndex = candidates[Math.floor(roomRandom(base.code) * candidates.length)];
  }
  return { exploded, winnerIndex, totalRequests };
}

// --- агрегация ---

interface Agg {
  n: number;
  exploded: number;
  potSum: number;
  totalRequestsSum: number;
  leaderWins: number;
  victimMatches: number;
  victimWins: number;
  victimExploded: number;
  victimWinsOnExplosion: number;
  oldExploded: number;
  oldLeaderWins: number;
  oldVictimWins: number;
  oldVictimExploded: number;
  oldVictimWinsOnExplosion: number;
}
function newAgg(): Agg {
  return {
    n: 0, exploded: 0, potSum: 0, totalRequestsSum: 0, leaderWins: 0,
    victimMatches: 0, victimWins: 0, victimExploded: 0, victimWinsOnExplosion: 0,
    oldExploded: 0, oldLeaderWins: 0, oldVictimWins: 0, oldVictimExploded: 0, oldVictimWinsOnExplosion: 0,
  };
}

function accumulate(
  agg: Agg,
  o: Outcome,
  old: { exploded: boolean; winnerIndex: number | null },
  victim: number | null,
  leaderIndex: number | null,
): void {
  agg.n += 1;
  if (o.exploded) agg.exploded += 1;
  agg.potSum += o.pot;
  agg.totalRequestsSum += o.totalRequests;
  if (leaderIndex !== null && o.winnerIndex === leaderIndex) agg.leaderWins += 1;
  if (old.exploded) agg.oldExploded += 1;
  if (leaderIndex !== null && old.winnerIndex === leaderIndex) agg.oldLeaderWins += 1;
  if (victim !== null) {
    agg.victimMatches += 1;
    if (o.winnerIndex === victim) agg.victimWins += 1;
    if (o.exploded) {
      agg.victimExploded += 1;
      if (o.winnerIndex === victim) agg.victimWinsOnExplosion += 1;
    }
    if (old.winnerIndex === victim) agg.oldVictimWins += 1;
    if (old.exploded) {
      agg.oldVictimExploded += 1;
      if (old.winnerIndex === victim) agg.oldVictimWinsOnExplosion += 1;
    }
  }
}

interface Row {
  pool: string;
  group: string;
  profile: Profile;
  n: number;
  explodeRate: number;
  ci95: [number, number];
  potMean: number;
  totalRequestsMean: number;
  leaderWinRate: number;
  victimMatches: number;
  victimWinRate: number;
  victimWinOnExplosionRate: number;
  fairShare: number;
  victimWinVsFair: number;
  victimWinOnExplosionVsFair: number;
  oldExplodeRate: number;
  oldVictimWinRate: number;
  oldVictimWinOnExplosionRate: number;
  oldLeaderWinRate: number;
  explodeDelta: number;
  victimWinOnExplosionDelta: number;
}

function summarize(pool: string, group: string, profile: Profile, n: number, agg: Agg): Row {
  const explodeRate = agg.exploded / agg.n;
  const victimWinRate = agg.victimMatches > 0 ? agg.victimWins / agg.victimMatches : 0;
  const victimWinOnExplosionRate = agg.victimExploded > 0 ? agg.victimWinsOnExplosion / agg.victimExploded : 0;
  const oldExplodeRate = agg.oldExploded / agg.n;
  const oldVictimWinRate = agg.victimMatches > 0 ? agg.oldVictimWins / agg.victimMatches : 0;
  const oldVictimWinOnExplosionRate = agg.oldVictimExploded > 0 ? agg.oldVictimWinsOnExplosion / agg.oldVictimExploded : 0;
  const fairShare = 1 / n;
  return {
    pool, group, profile, n: agg.n,
    explodeRate,
    ci95: waldCi95(explodeRate, agg.n),
    potMean: agg.potSum / agg.n,
    totalRequestsMean: agg.totalRequestsSum / agg.n,
    leaderWinRate: agg.leaderWins / agg.n,
    victimMatches: agg.victimMatches,
    victimWinRate,
    victimWinOnExplosionRate,
    fairShare,
    victimWinVsFair: victimWinRate - fairShare,
    victimWinOnExplosionVsFair: victimWinOnExplosionRate - fairShare,
    oldExplodeRate,
    oldVictimWinRate,
    oldVictimWinOnExplosionRate,
    oldLeaderWinRate: agg.oldLeaderWins / agg.n,
    explodeDelta: explodeRate - oldExplodeRate,
    victimWinOnExplosionDelta: victimWinOnExplosionRate - oldVictimWinOnExplosionRate,
  };
}

function groupKey(n: number): string {
  return `sampled/N=${n}`;
}

function main(): void {
  initEngine();
  setFlow('match');
  const seedList = seeds(SEED_COUNT);
  const t0 = Date.now();

  const agg = new Map<string, Map<string, Map<string, Agg>>>();
  const getAgg = (pool: string, group: string, profile: string): Agg => {
    let byGroup = agg.get(pool);
    if (!byGroup) { byGroup = new Map(); agg.set(pool, byGroup); }
    let byProfile = byGroup.get(group);
    if (!byProfile) { byProfile = new Map(); byGroup.set(group, byProfile); }
    let a = byProfile.get(profile);
    if (!a) { a = newAgg(); byProfile.set(profile, a); }
    return a;
  };

  let drawChecks = 0;
  let drawMismatches = 0;

  try {
    for (const pool of POOLS) {
      for (const n of SAMPLED_NS) {
        const group = groupKey(n);
        for (let oi = 0; oi < OPENINGS.length; oi++) {
          for (const seed of seedList) {
            const types = sampleTypes(pool.types, n, seed, oi);
            const base = playBase(seed, n, OPENINGS[oi], types);
            const leaderIndex = strictLeaderIndex(base);
            const victims = victimsFor(base, oi);
            try {
              for (const profile of PROFILES) {
                const victim =
                  profile === 'none' ? null : profile === 'afk-strategic' ? victims.strategic : victims.random;
                const o = replayProfile(base, profile, victim);
                drawChecks += 1;
                if (o.draws !== base.rngDraws) {
                  drawMismatches += 1;
                  if (drawMismatches <= 3) {
                    console.error(
                      `DRAW CONTROL MISMATCH: pool=${pool.id} group=${group} profile=${profile} seed=${seed} ` +
                        `opening=${OPENINGS[oi]} draws=${o.draws} rngDraws=${base.rngDraws}`,
                    );
                  }
                }
                const old = oldBehavior(base, o, victim);
                accumulate(getAgg(pool.id, group, profile), o, old, victim, leaderIndex);
              }
            } finally {
              destroySimRoom(base.code);
            }
          }
        }
        console.log(`[${pool.id}] ${group} done: ${seedList.length * OPENINGS.length} matches × ${PROFILES.length} profiles`);
      }
    }
  } finally {
    setFlow('manual');
  }

  if (drawMismatches > 0) {
    console.error(`DRAW CONTROL FAILED: ${drawMismatches}/${drawChecks} — между auction_reveal и resolve появились броски RNG`);
    process.exit(1);
  }
  if (ruleFailures > 0) {
    console.error(`RULE INVARIANT FAILED: ${ruleFailures} нарушений R2/R3 в payload`);
    for (const m of ruleMessages) console.error(`  ${m}`);
    process.exit(1);
  }

  const rows: Row[] = [];
  for (const pool of POOLS) {
    for (const n of SAMPLED_NS) {
      for (const profile of PROFILES) {
        const a = agg.get(pool.id)?.get(groupKey(n))?.get(profile);
        if (!a) throw new Error(`нет агрегата ${pool.id}/${groupKey(n)}/${profile}`);
        rows.push(summarize(pool.id, groupKey(n), profile, n, a));
      }
    }
  }

  // Регрессия none к эталонам t58u (pool9): эталон в 95% ДИ Вальда (n=1000).
  const regressionRows = SAMPLED_NS.map((n) => {
    const s = rows.find((x) => x.pool === 'pool9' && x.group === groupKey(n) && x.profile === 'none')!;
    const ref = T58U_REFS[n];
    return { n, ref, explodeRate: s.explodeRate, ci95: s.ci95, ok: ref >= s.ci95[0] && ref <= s.ci95[1] };
  });
  const regressionOk = regressionRows.every((r) => r.ok);

  // CSV.
  const headers = [
    'pool', 'group', 'profile', 'n', 'explodeRate', 'ci95lo', 'ci95hi', 'potMean', 'totalRequestsMean',
    'leaderWinRate', 'victimMatches', 'victimWinRate', 'victimWinOnExplosionRate', 'fairShare',
    'victimWinVsFair', 'victimWinOnExplosionVsFair', 'oldExplodeRate', 'oldVictimWinRate',
    'oldVictimWinOnExplosionRate', 'oldLeaderWinRate', 'explodeDelta', 'victimWinOnExplosionDelta',
  ];
  const csvLines = [headers.join(',')];
  for (const s of rows) {
    csvLines.push([
      s.pool, s.group, s.profile, s.n,
      s.explodeRate.toFixed(6), s.ci95[0].toFixed(6), s.ci95[1].toFixed(6),
      s.potMean.toFixed(6), s.totalRequestsMean.toFixed(6), s.leaderWinRate.toFixed(6),
      s.victimMatches, s.victimWinRate.toFixed(6), s.victimWinOnExplosionRate.toFixed(6), s.fairShare.toFixed(6),
      s.victimWinVsFair.toFixed(6), s.victimWinOnExplosionVsFair.toFixed(6),
      s.oldExplodeRate.toFixed(6), s.oldVictimWinRate.toFixed(6), s.oldVictimWinOnExplosionRate.toFixed(6),
      s.oldLeaderWinRate.toFixed(6), s.explodeDelta.toFixed(6), s.victimWinOnExplosionDelta.toFixed(6),
    ].join(','));
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'disconnect-afk.csv'), csvLines.join('\n') + '\n');

  const json = {
    study: 'disconnect-afk',
    note: 'Только измерение влияния R1–R7 (t56u). Продакшн и числа баланса не менялись.',
    baseSeed: BASE_SEED,
    seedCount: SEED_COUNT,
    openings: [...OPENINGS],
    pools: POOLS.map((p) => ({ id: p.id, types: p.types })),
    profiles: [...PROFILES],
    profileNotes: {
      none: 'никто не выпадает; регрессия эталонов t58u',
      afk1: 'случайный (по сиду) подключён, объявляет, не подаёт запрос',
      'drop-after-lock': 'случайный отключается после фиксации снимка, до запроса (R2)',
      'drop-before-lock': 'случайный объявляет и отключается до фиксации снимка, вне снимка (R3)',
      'afk-strategic': 'отстающий по позиции (behind) не подаёт запрос; при всех равных выпавшего нет',
    },
    params: { margin: TRAGEDY_POT_MARGIN, min: TRAGEDY_POT_MIN, sqrtCoeff: POT_LIMIT_SQRT_COEFF },
    mode: 'clone-at-auction_reveal',
    oldBehavior: 'пересчёт неподавший=0 по тем же запросам; тай-брейк восстановлением ГПСЧ до resolve (git 199a3f0)',
    control: { drawChecks, drawMismatches, ok: drawMismatches === 0, ruleFailures },
    approvedRegression: {
      decision: 't58u',
      pool: 'pool9',
      profile: 'none',
      rule: 't39u: эталон в 95% ДИ Вальда фактической доли (n=1000)',
      rows: regressionRows,
      ok: regressionOk,
    },
    rows,
    baseMatches: POOLS.length * SAMPLED_NS.length * SEED_COUNT * OPENINGS.length,
    profileMatches: POOLS.length * SAMPLED_NS.length * SEED_COUNT * OPENINGS.length * PROFILES.length,
    elapsedMs: Date.now() - t0,
  };
  const jsonPath = path.join(OUT_DIR, 'disconnect-afk.json');
  try {
    const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (typeof prev.elapsedMs === 'number' && JSON.stringify({ ...prev, elapsedMs: json.elapsedMs }) === JSON.stringify(json)) {
      json.elapsedMs = prev.elapsedMs;
    }
  } catch {
    // нет прежнего артефакта — пишем свежий
  }
  fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2) + '\n');

  // Итоговая таблица.
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  for (const pool of POOLS) {
    for (const n of SAMPLED_NS) {
      console.log(`\n=== ${pool.id} sampled/N=${n} (честная доля 1/N = ${pct(1 / n)}) ===`);
      console.log(
        'profile            explode% [95% ДИ]      potMean  leaderWin%  victimWin%  victimWinExpl%  oldExplode%  oldVictimWinExpl%',
      );
      for (const profile of PROFILES) {
        const s = rows.find((x) => x.pool === pool.id && x.group === groupKey(n) && x.profile === profile)!;
        console.log(
          `${profile.padEnd(18)} ` +
            `${pct(s.explodeRate).padStart(6)} [${pct(s.ci95[0])}, ${pct(s.ci95[1])}]`.padEnd(22) +
            `${s.potMean.toFixed(1).padStart(8)}  ${pct(s.leaderWinRate).padStart(9)}  ` +
            `${pct(s.victimWinRate).padStart(9)}  ${pct(s.victimWinOnExplosionRate).padStart(13)}  ` +
            `${pct(s.oldExplodeRate).padStart(10)}  ${pct(s.oldVictimWinOnExplosionRate).padStart(16)}`,
        );
      }
    }
  }

  console.log('\n=== Регрессия t58u: профиль none (pool9, продакшн-константы k=' + POT_LIMIT_SQRT_COEFF + ', τ=' + TRAGEDY_POT_MARGIN + ', P_min=' + TRAGEDY_POT_MIN + ') ===');
  for (const r of regressionRows) {
    console.log(
      `  N=${r.n}: факт ${pct(r.explodeRate)} ДИ [${pct(r.ci95[0])}, ${pct(r.ci95[1])}] эталон ${pct(r.ref)} → ${r.ok ? 'ok' : 'MISMATCH'}`,
    );
  }
  console.log(`\nControl: ${drawChecks} draw-checks, ${drawMismatches} mismatches; ruleFailures=${ruleFailures}`);
  console.log(`Artifacts: ${OUT_DIR}/disconnect-afk.{csv,json} (${rows.length} rows, ${Date.now() - t0}ms)`);
  if (!regressionOk) {
    console.error('DISCONNECT AFK REGRESSION FAILED (t58u): профиль none не попал в эталоны 42.5/48.3/61.9 (pool9)');
    process.exit(1);
  }
  console.log('DISCONNECT AFK RUN DONE');
}

try {
  main();
} catch (err) {
  console.error('DISCONNECT AFK RUN FAILED (runner error)');
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
}
