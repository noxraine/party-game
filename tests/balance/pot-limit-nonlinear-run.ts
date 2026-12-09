// СПРАВОЧНЫЙ РЕЖИМ (t40u). Актуальный раннер котла — pot-margin-sweep-run.ts
// (подбор TRAGEDY_POT_MARGIN / TRAGEDY_POT_MIN, «котёл с запасом»). Этот файл
// оставлен для сравнения со старой механикой t39u: взрыв здесь считается как
// сумма запросов vs L0 (а не vs pot движка). Эталоны t39u печатаются справочно
// и НЕ валят прогон; sanity-пересчёт сверяется с pot движка (t40u).
//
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
// N=8 с фиксированным составом match-flow — калибровка (исторически при
// k=85: 91.3%, L(8)≈240.4 почти совпадает с 240 у старой линейной 30N).
// 'current' — продакшн-формула k·√N + gap/2 (k=POT_LIMIT_SQRT_COEFF из
// @party-game/shared, t58u: k=110); старая линейная 30N+gap/2 сохранена
// кандидатом linear30 для сравнения. Взрыв пересчитывается для кандидатных
// формул БЕЗ правки продакшн-кода.
// Артефакты: docs/balance/sim/pot-limit-nonlinear.csv / .json
// (каталог можно переопределить env BALANCE_SIM_OUT_DIR, как в run.ts).
//
// t37u: env BALANCE_BOT_POSITION=blind|aware (по умолчанию aware). aware —
// боты учитывают экран позиции (positionOf по банкам подключённых); blind —
// прежнее поведение (isLeader по капиталу). Эталон blind при k=110/τ=0.5
// (t58u): sampled N=4/6/8 ≈ 40.4/50.3/58.1%, fixed N=8 ≈ 17.9%; сверка
// справочная (допуск ±0.02), прогон не валит (reference mode, t40u).
// Режим пишется в .json артефакта.
//
// t39u, вариант (а)+(в): эталоны aware/blind пересчитаны при k=110/τ=0.5
// (t58u) детерминированным прогоном этого раннера; исторические эталоны
// t39u при k=85/τ=0.75: aware 47.0/60.4/65.0%, fixed 95.6%; blind
// 44.5/56.5/60.3%, fixed 91.3%. fixed — стресс-тест фиксированного состава,
// справочный эталон, НЕ дизайн-цель: диапазон 50–70% к нему не применяется.
// Критерий ok в aware — 95% ДИ Вальда (n = матчи группы): регрессия ok, если
// эталон попадает в ДИ фактической доли; дизайн-диапазон sampled (N=4 30–50%,
// N=6 40–60%, N=8 50–70%) ok, если ДИ пересекается с целевым интервалом.
// С t40u эталоны справочные (reference mode), прогон не валят; жёсткая
// проверка — sanity против pot движка.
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
import { POT_LIMIT_GAP_FACTOR, POT_LIMIT_SQRT_COEFF } from '@party-game/shared';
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
  {
    id: 'current',
    label: `${POT_LIMIT_SQRT_COEFF}·√N + gap/2 (production, t58u)`,
    fn: (n, g) => POT_LIMIT_SQRT_COEFF * Math.sqrt(n) + g * POT_LIMIT_GAP_FACTOR,
  },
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
  pot: number;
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

// 95% ДИ Вальда для доли: p̂ ± 1.96·√(p̂(1−p̂)/n). При n=0 или битой доле
// даёт NaN-границы — все сравнения ложны, критерий ok не проходит.
function waldCi95(share: number, n: number): [number, number] {
  const half = 1.96 * Math.sqrt((share * (1 - share)) / n);
  return [share - half, share + half];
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
    const pot = state.game.tragedy?.pot ?? 0;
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
      gap, totalRequests, pot, explodedCurrent, limits, explodedByCandidate,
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

  // Sanity (t40u): флаг движка обязан совпадать с пересчётом против pot движка
  // (totalRequests === 0 || totalRequests > pot; total уже с учётом double_request).
  // Кандидатные формулы ниже (сумма vs L0) — справочная старая механика, не sanity.
  const recomputeMismatches = records.filter(
    (r) => r.explodedCurrent !== (r.totalRequests === 0 || r.totalRequests > r.pot),
  );
  for (const r of recomputeMismatches.slice(0, 3)) {
    console.error(
      `RECOMPUTE MISMATCH: seed=${r.seed} n=${r.n} opening=${r.opening} ` +
        `engine=${r.explodedCurrent} recomputeVsPot=${r.totalRequests === 0 || r.totalRequests > r.pot} pot=${r.pot} total=${r.totalRequests}`,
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

  // Эталоны по режимам, пересчитаны при k=110/τ=0.5 (t58u) детерминированным
  // прогоном. Исторические (k=85/τ=0.75, t39u): blind 44.5/56.5/60.3%,
  // fixed 91.3%; aware 47.0/60.4/65.0%, fixed 95.6%. fixed — стресс-тест
  // фиксированного состава, справочный эталон, не дизайн-цель (50–70% к
  // fixed не применяется). Критерий aware — 95% ДИ Вальда, см. waldCi95;
  // при детерминированных сидах фактическая доля совпадает с эталоном.
  const SAMPLED_EXPECTED: Record<string, number> = POSITION_AWARE
    ? { 'sampled/N=4': 0.428, 'sampled/N=6': 0.526, 'sampled/N=8': 0.615 }
    : { 'sampled/N=4': 0.404, 'sampled/N=6': 0.503, 'sampled/N=8': 0.581 };
  const SAMPLED_DESIGN_RANGES: Record<string, [number, number]> = {
    'sampled/N=4': [0.30, 0.50],
    'sampled/N=6': [0.40, 0.60],
    'sampled/N=8': [0.50, 0.70],
  };
  const FIXED_EXPECTED = POSITION_AWARE ? 0.355 : 0.179;

  const fixedGroup = summary['fixed/N=8'];
  const fixedShare = fixedGroup?.currentShare ?? -1;
  const fixedCi95 = waldCi95(fixedShare, fixedGroup?.matches ?? 0);
  const calibrationOk = POSITION_AWARE
    ? FIXED_EXPECTED >= fixedCi95[0] && FIXED_EXPECTED <= fixedCi95[1]
    : Math.abs(fixedShare - FIXED_EXPECTED) < 0.02;

  const sampledChecks = Object.entries(SAMPLED_EXPECTED).map(([key, expected]) => {
    const group = summary[key];
    const actual = group?.currentShare ?? -1;
    if (!POSITION_AWARE) {
      return { key, expected, share: actual, ok: Math.abs(actual - expected) < 0.02 };
    }
    const ci95 = waldCi95(actual, group?.matches ?? 0);
    const [designLo, designHi] = SAMPLED_DESIGN_RANGES[key];
    // Регрессия: эталон внутри ДИ фактической доли (расхождение не значимо на 5%).
    const regressionOk = expected >= ci95[0] && expected <= ci95[1];
    // Дизайн-диапазон: ДИ пересекается с целевым интервалом; fail только если
    // весь ДИ вне цели.
    const designOk = ci95[1] >= designLo && ci95[0] <= designHi;
    return {
      key, expected, share: actual, ci95, regressionOk,
      designRange: [designLo, designHi] as [number, number], designOk,
      ok: regressionOk && designOk,
    };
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
    referenceMode: true,
    referenceNote: 'Справочно, старая механика (сумма vs L0). Актуальный раннер — pot-margin-sweep-run.ts. Эталоны пересчитаны при k=110/τ=0.5 (t58u), не enforced; sanity — против pot движка (t40u).',
    botPosition: BOT_POSITION,
    blindReferenceEnforced: false,
    awareBaselinesEnforced: false,
    baselinesDecision: 't58u: эталоны пересчитаны при k=110/τ=0.5 (исторические t39u при k=85/τ=0.75 в комментарии); справочно, без падения; актуальный подбор — pot-margin-sweep-run.ts',
    baseSeed: BASE_SEED,
    seeds: seedList,
    openings: [...OPENINGS],
    pool: POOL,
    candidates: CANDIDATES.map((c) => ({ id: c.id, label: c.label })),
    calibration: POSITION_AWARE
      ? {
          fixedN8CurrentShare: fixedShare,
          expected: FIXED_EXPECTED,
          matches: fixedGroup?.matches ?? 0,
          ci95: fixedCi95,
          ok: calibrationOk,
          note: 'Стресс-тест фиксированного состава N=8 — справочный эталон, не дизайн-цель; диапазон 50–70% не применяется (t39u).',
        }
      : { fixedN8CurrentShare: fixedShare, expected: FIXED_EXPECTED, ok: calibrationOk },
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

  console.log(`\nBot position mode: ${BOT_POSITION} (СПРАВОЧНЫЙ режим, старая механика сумма vs L0; актуальный раннер — pot-margin-sweep-run.ts)`);
  console.log(`\nСправочно fixed N=8: ${(fixedShare * 100).toFixed(1)}% (эталон t58u ~${(FIXED_EXPECTED * 100).toFixed(1)}%, в ДИ=${calibrationOk})`);
  for (const c of sampledChecks) {
    const ci = 'ci95' in c ? `, CI95 [${(c.ci95[0] * 100).toFixed(1)}; ${(c.ci95[1] * 100).toFixed(1)}]` : '';
    console.log(`Справочно sampled ${c.key}: ${(c.share * 100).toFixed(1)}% (эталон t58u ~${(c.expected * 100).toFixed(1)}%${ci}, ok=${c.ok})`);
  }
  for (const [key, ss] of Object.entries(summary)) {
    console.log(`\n${key} (${ss.matches} matches, gap mean=${ss.gapMean.toFixed(1)}, total mean=${ss.totalMean.toFixed(1)}):`);
    for (const c of CANDIDATES) {
      const bc = ss.byCandidate[c.id];
      console.log(`  ${c.id.padEnd(12)} ${(bc.share * 100).toFixed(1)}% (${bc.exploded}/${ss.matches})`);
    }
  }
  console.log(`\nArtifacts: ${OUT_DIR}/pot-limit-nonlinear.{csv,json} (${records.length} matches, ${Date.now() - t0}ms)`);
  // Sanity против pot движка (t40u) — единственная жёсткая проверка.
  if (recomputeMismatches.length > 0) {
    console.error(`CURRENT RECOMPUTE MISMATCH (vs pot) in ${recomputeMismatches.length}/${records.length} matches`);
    process.exit(1);
  }
  // Эталоны t58u (пересчитаны при k=110/τ=0.5) — справочно, старая механика
  // (сумма vs L0), без падения.
  console.log(
    `Справочно, старая механика (сумма vs L0), эталоны t58u: fixed N=8 ${(fixedShare * 100).toFixed(1)}% ` +
      `(эталон ~${(FIXED_EXPECTED * 100).toFixed(1)}%, в ДИ=${calibrationOk}); sampled ok=${sampledOk}. ` +
      'Актуальный подбор котла — pot-margin-sweep-run.ts.',
  );
  console.log('POT-LIMIT NONLINEAR RUN PASSED (reference mode)');
}

try {
  main();
} catch (err) {
  console.error('POT-LIMIT NONLINEAR RUN FAILED (runner error)');
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
}
