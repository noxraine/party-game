// Раннер исследования нелинейного лимита котла (balance-pot-limit-nonlinear).
// Запуск: node orchestration/lib/check.mjs tests/balance/pot-limit-nonlinear-run.ts
//
// Живёт в tests/, а не в docs/: check.mjs исполняет только tests/**, и вход
// .mts под tsx грузился как ESM, дублируя CJS-модули server/src/rooms —
// auction.placeBid видел пустой стор («Аукцион сейчас не идёт»). Здесь
// импорты как в studies-social.ts, единый CJS-граф модулей.
//
// Играет настоящие матчи движком ./engine (виртуальные часы, server/games),
// 5 opening'ов × 200 сидов на каждое N ∈ {4,6,8}. Стратегии сэмплируются из
// пула 8 типов с возвращением (протокол един для всех N). Дополнительно
// N=8 с фиксированным составом match-flow — калибровка (91.3%: L(8)≈240.4
// у 85·√N почти совпадает с 240 у старой линейной 30N).
// 'current' — продакшн-формула 85·√N + gap/2 (t27u); старая линейная 30N+gap/2
// сохранена кандидатом linear30 для сравнения. Взрыв пересчитывается для
// кандидатных формул БЕЗ правки продакшн-кода.
// Артефакты: docs/balance/sim/pot-limit-nonlinear.csv / .json
// (каталог можно переопределить env BALANCE_SIM_OUT_DIR, как в run.ts).
//
// t37u: env BALANCE_BOT_POSITION=blind|aware (по умолчанию aware). aware —
// боты учитывают экран позиции (positionOf по банкам подключённых); blind —
// прежнее поведение (isLeader по капиталу), обязано воспроизводить прежние
// доли взрыва (sampled N=4/6/8 ≈ 44.5/56.5/60.3%, fixed N=8 ≈ 91.3%).
// Сверка с этими эталонами валит прогон только в blind: в aware доли
// отличаются by design. Режим пишется в .json артефакта.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  setFlow,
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
import * as auction from '../../server/games/auction';
import * as tragedy from '../../server/games/tragedy-of-commons';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = process.env.BALANCE_SIM_OUT_DIR
  ? path.resolve(process.env.BALANCE_SIM_OUT_DIR)
  : path.join(ROOT, 'docs', 'balance', 'sim');

const BOT_POSITION = process.env.BALANCE_BOT_POSITION ?? 'aware';
if (BOT_POSITION !== 'blind' && BOT_POSITION !== 'aware') {
  console.error(`BALANCE_BOT_POSITION: ожидалось blind|aware, получено "${BOT_POSITION}"`);
  process.exit(1);
}
const POSITION_AWARE = BOT_POSITION === 'aware';

const POOL: BalanceStrategy[] = [
  'greedy', 'cooperator', 'random', 'value-bid', 'sniper', 'fair-share', 'sneak', 'all-zero',
];
const FIXED_TYPES: BalanceStrategy[] = [...POOL]; // match-flow composition, N=8

const OPENINGS = ['focal-points', 'who-in-room', 'fake-artist', 'prisoners-dilemma', 'profit-sharing'] as const;
type Opening = (typeof OPENINGS)[number];

// --- кандидатные формулы (gap-коэффициент 1/2 сохранён) ---
interface Candidate {
  id: string;
  label: string;
  fn: (n: number, gap: number) => number;
}
const CANDIDATES: Candidate[] = [
  { id: 'current', label: '85·√N + gap/2 (production, t27u)', fn: (n, g) => 85 * Math.sqrt(n) + g / 2 },
  { id: 'linear30', label: '30N + gap/2 (old linear baseline)', fn: (n, g) => 30 * n + g / 2 },
  { id: 'sqrt100', label: '100·√N + gap/2 (sublinear)', fn: (n, g) => 100 * Math.sqrt(n) + g / 2 },
  { id: 'pow15_12', label: '12·N^1.5 + gap/2 (superlinear)', fn: (n, g) => 12 * Math.pow(n, 1.5) + g / 2 },
  { id: 'quad45', label: '4.5·N² + gap/2 (superlinear)', fn: (n, g) => 4.5 * n * n + g / 2 },
];

interface MatchRecord {
  seed: number;
  n: number;
  opening: Opening;
  composition: string; // 'sampled' | 'fixed'
  strategies: string;
  gap: number;
  totalRequests: number;
  explodedCurrent: boolean;
  limits: Record<string, number>;
  explodedByCandidate: Record<string, boolean>;
}

interface GroupSummary {
  matches: number;
  currentExploded: number;
  currentShare: number;
  gapMean: number;
  gapMin: number;
  gapMax: number;
  totalMean: number;
  totalMin: number;
  totalMax: number;
  byCandidate: Record<string, { exploded: number; share: number }>;
}

function sampleTypes(n: number, seed: number, openingIdx: number): BalanceStrategy[] {
  // Детерминированный сэмплинг с возвращением: отдельный rng на матч.
  const rng = createRng(seed * 31 + openingIdx * 7 + n * 101);
  return Array.from({ length: n }, () => POOL[Math.floor(rng() * POOL.length)]);
}

// Один в один playOpening из studies-social.ts (studyMatchFlow).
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

function playMatch(seed: number, n: number, opening: Opening, types: BalanceStrategy[], composition: string): MatchRecord {
  const r = makeRoom(seed, n);
  try {
    playOpening(r, opening, types, seed);
    fireUntil(() => room(r.code).game.phase === 'auction', `auction after ${opening}`);
    const afterMini = room(r.code).players;
    const bids = types.map((t, i) => auctionBid(t, botRng(seed, i), afterMini[i].insights));
    r.ids.forEach((id, i) => {
      const res = auction.placeBid(r.code, id, bids[i]);
      if (!res.ok) throw new Error(`auction:bid: ${res.error}`);
    });
    fireUntil(() => room(r.code).game.phase === 'act3_tragedy', 'tragedy after auction');
    // gap в начале финала: после вскрытия бокса / золотой жилы (startTragedy уже отработал).
    // gap — по подключённым (как calculateAdaptiveLimit); капитал — по всем, как studyMatchFlow.
    const allPlayers = room(r.code).players;
    const connectedInsights = allPlayers.filter((p) => p.connected).map((p) => p.insights);
    const gap = connectedInsights.length ? Math.max(...connectedInsights) - Math.min(...connectedInsights) : 0;
    const capitals = allPlayers.map((p) => p.insights);
    const maxCapital = Math.max(...capitals);
    // Позиция — по банкам подключённых, как getPositionFor на сервере.
    // В матчах раннера все игроки подключены, индексы совпадают с местами.
    const positions = connectedInsights.map((_, i) => positionOf(connectedInsights, i));
    types.forEach((t, i) => {
      const res = tragedy.submitDeclaration(
        r.code, r.ids[i],
        tragedyDeclare(t, botRng(seed, i), n, POSITION_AWARE ? positions[i] : undefined),
      );
      if (!res.ok) throw new Error(`tragedy:declare: ${res.error}`);
    });
    fireUntil(() => room(r.code).game.tragedy?.stage === 'request', 'request stage');
    types.forEach((t, i) => {
      const res = tragedy.submitRequest(
        r.code, r.ids[i],
        tragedyRequest(t, botRng(seed, i), n, capitals[i] === maxCapital, POSITION_AWARE ? positions[i] : undefined),
      );
      if (!res.ok) throw new Error(`tragedy:request: ${res.error}`);
    });
    fireUntil(() => room(r.code).game.phase === 'results', 'results');
    const state = room(r.code);
    const totalRequests = state.game.tragedy?.totalRequests ?? 0;
    const explodedCurrent = state.game.tragedy?.exploded === true;
    const limits: Record<string, number> = {};
    const explodedByCandidate: Record<string, boolean> = {};
    for (const c of CANDIDATES) {
      const L = c.fn(n, gap);
      limits[c.id] = L;
      explodedByCandidate[c.id] = totalRequests === 0 || totalRequests > L;
    }
    return {
      seed, n, opening, composition, strategies: types.join(','),
      gap, totalRequests, explodedCurrent, limits, explodedByCandidate,
    };
  } finally {
    destroySimRoom(r.code);
  }
}

function main(): void {
  initEngine();
  setFlow('match');
  const seedList = seeds(200);
  const records: MatchRecord[] = [];
  const t0 = Date.now();

  try {
    // Протокол A: сэмплированные составы, N=4,6,8.
    for (const n of [4, 6, 8]) {
      for (let oi = 0; oi < OPENINGS.length; oi++) {
        for (const seed of seedList) {
          const types = sampleTypes(n, seed, oi);
          records.push(playMatch(seed, n, OPENINGS[oi], types, 'sampled'));
        }
      }
      console.log(`[sampled] N=${n} done: ${seedList.length * OPENINGS.length} matches`);
    }
    // Протокол B: фиксированный состав match-flow, N=8 (калибровка).
    for (let oi = 0; oi < OPENINGS.length; oi++) {
      for (const seed of seedList) {
        records.push(playMatch(seed, 8, OPENINGS[oi], FIXED_TYPES, 'fixed'));
      }
    }
    console.log(`[fixed] N=8 done: ${seedList.length * OPENINGS.length} matches`);
  } finally {
    setFlow('manual');
  }

  // Sanity: пересчёт 'current' обязан совпадать с флагом движка в каждом матче
  // (та же формула, тот же gap, totalRequests уже с учётом double_request).
  const recomputeMismatches = records.filter((r) => r.explodedCurrent !== r.explodedByCandidate.current);
  for (const r of recomputeMismatches.slice(0, 3)) {
    console.error(
      `RECOMPUTE MISMATCH: seed=${r.seed} n=${r.n} opening=${r.opening} ` +
        `engine=${r.explodedCurrent} recompute=${r.explodedByCandidate.current} gap=${r.gap} total=${r.totalRequests}`,
    );
  }

  // Агрегация.
  const groups = new Map<string, MatchRecord[]>();
  for (const rec of records) {
    const key = `${rec.composition}/N=${rec.n}`;
    const list = groups.get(key) ?? [];
    list.push(rec);
    groups.set(key, list);
  }
  const summary: Record<string, GroupSummary> = {};
  for (const [key, list] of groups) {
    const total = list.length;
    const byCandidate: Record<string, { exploded: number; share: number }> = {};
    for (const c of CANDIDATES) {
      const exploded = list.filter((r) => r.explodedByCandidate[c.id]).length;
      byCandidate[c.id] = { exploded, share: exploded / total };
    }
    const currentExploded = list.filter((r) => r.explodedCurrent).length;
    const gaps = list.map((r) => r.gap);
    const totals = list.map((r) => r.totalRequests);
    summary[key] = {
      matches: total,
      currentExploded,
      currentShare: currentExploded / total,
      gapMean: gaps.reduce((a, b) => a + b, 0) / total,
      gapMin: Math.min(...gaps),
      gapMax: Math.max(...gaps),
      totalMean: totals.reduce((a, b) => a + b, 0) / total,
      totalMin: Math.min(...totals),
      totalMax: Math.max(...totals),
      byCandidate,
    };
  }

  // Калибровка: fixed N=8 current share ≈ 0.913 (L(8)≈240.4, как у линейной 240).
  // Эталоны ниже — blind-режим; в aware они справочные и прогон не валят.
  const fixedShare = summary['fixed/N=8']?.currentShare ?? -1;
  const calibrationOk = Math.abs(fixedShare - 0.913) < 0.02;

  // Ориентиры sampled current из исследования нелинейного лимита (доли бывшего
  // кандидата sqrt85, ставшего продакшн-формулой): N=4/6/8 ≈ 44.5/56.5/60.3%.
  // Сиды детерминированы, допуск — только на округление долей.
  const SAMPLED_EXPECTED: Record<string, number> = {
    'sampled/N=4': 0.445,
    'sampled/N=6': 0.565,
    'sampled/N=8': 0.603,
  };
  const sampledChecks = Object.entries(SAMPLED_EXPECTED).map(([key, expected]) => {
    const actual = summary[key]?.currentShare ?? -1;
    return { key, expected, share: actual, ok: Math.abs(actual - expected) < 0.02 };
  });
  const sampledOk = sampledChecks.every((c) => c.ok);

  // CSV.
  const headers = ['seed', 'n', 'opening', 'composition', 'strategies', 'gap', 'totalRequests', 'explodedCurrent',
    ...CANDIDATES.map((c) => `limit_${c.id}`), ...CANDIDATES.map((c) => `exploded_${c.id}`)];
  const csvLines = [headers.join(',')];
  for (const rec of records) {
    const row = [
      rec.seed, rec.n, rec.opening, rec.composition, `"${rec.strategies}"`, rec.gap, rec.totalRequests, rec.explodedCurrent,
      ...CANDIDATES.map((c) => rec.limits[c.id]),
      ...CANDIDATES.map((c) => rec.explodedByCandidate[c.id]),
    ];
    csvLines.push(row.join(','));
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'pot-limit-nonlinear.csv'), csvLines.join('\n') + '\n');

  const json = {
    study: 'pot-limit-nonlinear',
    botPosition: BOT_POSITION,
    blindReferenceEnforced: !POSITION_AWARE,
    baseSeed: BASE_SEED,
    seeds: seedList,
    openings: [...OPENINGS],
    pool: POOL,
    candidates: CANDIDATES.map((c) => ({ id: c.id, label: c.label })),
    calibration: { fixedN8CurrentShare: fixedShare, expected: 0.913, ok: calibrationOk },
    sampledCurrentChecks: sampledChecks,
    currentRecomputeMismatches: recomputeMismatches.length,
    summary,
    matches: records.length,
    elapsedMs: Date.now() - t0,
  };
  // elapsedMs — wall-clock шум, не результат исследования. Если всё остальное
  // совпадает с уже записанным артефактом, сохраняем прежний elapsedMs, чтобы
  // повторный прогон не перезаписывал docs/balance/sim (elapsedMs-only дифф).
  const jsonPath = path.join(OUT_DIR, 'pot-limit-nonlinear.json');
  try {
    const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (
      typeof prev.elapsedMs === 'number' &&
      JSON.stringify({ ...prev, elapsedMs: json.elapsedMs }) === JSON.stringify(json)
    ) {
      json.elapsedMs = prev.elapsedMs;
    }
  } catch {
    // нет прежнего артефакта или он битый — пишем свежий
  }
  fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2) + '\n');

  console.log(`\nBot position mode: ${BOT_POSITION}`);
  if (POSITION_AWARE) {
    console.log('Сверка с blind-эталоном ниже — справочная: в aware доли отличаются by design.');
  }
  console.log(`\nCalibration fixed N=8: ${(fixedShare * 100).toFixed(1)}% (expected ~91.3%, ok=${calibrationOk})`);
  for (const c of sampledChecks) {
    console.log(`Sampled ${c.key} current: ${(c.share * 100).toFixed(1)}% (expected ~${(c.expected * 100).toFixed(1)}%, ok=${c.ok})`);
  }
  for (const [key, ss] of Object.entries(summary)) {
    console.log(`\n${key} (${ss.matches} matches, gap mean=${ss.gapMean.toFixed(1)}, total mean=${ss.totalMean.toFixed(1)}):`);
    for (const c of CANDIDATES) {
      const bc = ss.byCandidate[c.id];
      console.log(`  ${c.id.padEnd(12)} ${(bc.share * 100).toFixed(1)}% (${bc.exploded}/${ss.matches})`);
    }
  }
  console.log(`\nArtifacts: ${OUT_DIR}/pot-limit-nonlinear.{csv,json} (${records.length} matches, ${Date.now() - t0}ms)`);
  if (recomputeMismatches.length > 0) {
    console.error(`CURRENT RECOMPUTE MISMATCH in ${recomputeMismatches.length}/${records.length} matches`);
    process.exit(1);
  }
  if (!calibrationOk && !POSITION_AWARE) {
    console.error('CALIBRATION MISMATCH — investigate before trusting candidate results');
    process.exit(1);
  }
  if (!sampledOk && !POSITION_AWARE) {
    console.error('SAMPLED CURRENT SHARE MISMATCH — детерминированные доли разошлись с исследованием');
    process.exit(1);
  }
  console.log('POT-LIMIT NONLINEAR RUN PASSED');
}

try {
  main();
} catch (err) {
  console.error('POT-LIMIT NONLINEAR RUN FAILED (runner error)');
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
}
