// Раннер подбора TRAGEDY_POT_MARGIN (τ) и TRAGEDY_POT_MIN (P_min) механики
// «котёл с запасом» (t40u). АКТУАЛЬНЫЙ раннер котла; pot-limit-nonlinear-run.ts
// переведён в справочный режим старой механики (сумма vs L0).
// Решение владельца t58u: k=110, τ=0.5, P_min=100 утверждены и внесены в
// константы @party-game/shared. Раннер дополнительно проверяет продакшн-
// кандидат (константы из @party-game/shared) против эталонов t58u по правилу
// t39u: ok, если эталон попадает в 95% ДИ Вальда фактической доли (n=1000);
// несовпадение валит прогон. Эталоны t52u (52.2/59.8/71.9 при k=85, τ=0.75)
// — исторические, не проверяются. Временные эталоны t70u (N=2/3/5/7/9/10,
// предварительно, на утверждение владельца) проверяются по тому же правилу,
// только если N входит в SWEEP_NS; без env поведение и артефакты прежние.
// Запуск: node orchestration/lib/check.mjs tests/balance/pot-margin-sweep-run.ts
//
// Раннер НИЧЕГО не выбирает: только считает метрики по сетке кандидатов.
// Выбор предложит аналитик, утвердит владелец. Продакшн не трогается:
// параметры подменяются исключительно через setPotParamsForSim({margin,min,k})
// и обязательно сбрасываются setPotParamsForSim(null) в finally.
//
// Протокол — как pot-limit-nonlinear-run.ts: движок ./engine (виртуальные
// часы, настоящие server/games), setFlow('match'), 5 opening'ов × 200 сидов
// BASE_SEED…, боты с позицией aware, стратегии из ./strategies с ctx котла
// (один rng на игрока: сначала объявление, потом запрос — как в studies).
// Группы: sampled N=4/6/8 (по 1000, настраивается SWEEP_NS) + fixed N=8
// «8 жадных» (стресс, 1000; только если 8 входит в SWEEP_NS).
// Два пула: pool8 (как nonlinear, для сравнимости) и pool9 (+ 'pot-aware').
// Сетка: τ ∈ {0.10,0.15,…,0.75} (14) × P_min ∈ {0,10,50,100,half=floor(0.5·L0)}.
// 'half' считается в каждом матче по его L0 (после бокса/жилы) через
// calculateAdaptiveLimit и подставляется в setPotParamsForSim per-match.
//
// Сетка настраивается через env (офлайн-калибровка τ, продолжение t52u);
// без env поведение и артефакты не меняются:
//   SWEEP_MARGINS  — τ через запятую (>0, не более 2 знаков после запятой),
//                    например "0.8,0.85,...,1.5"; по умолчанию 0.10…0.75;
//   SWEEP_MINS     — P_min-идентификаторы через запятую (целое ≥0 или 'half'),
//                    по умолчанию "0,10,50,100,half";
//   SWEEP_OUT_NAME — базовое имя артефактов, по умолчанию "pot-margin-sweep"
//                    (например "tau-sweep" → docs/balance/sim/tau-sweep.{csv,json});
//   SWEEP_KS       — k (коэффициент при √N в L0) через запятую (числа > 0),
//                    например "70,75,80,85,90" (двумерный перебор k×τ, t54u);
//                    по умолчанию — только POT_LIMIT_SQRT_COEFF из shared.
//                    Только при заданном SWEEP_KS: кандидат = (k, τ, P_min),
//                    id включает k (напр. k70_m0.50_min100), в CSV появляется
//                    колонка k, в JSON — поле k у кандидатов, grid.ks и списки
//                    n8Fit (explodeRate N=8 в [0.50,0.70] по всему ДИ / по точке
//                    + potAtLimitRate < 0.5 на sampled N=4/6/8). Без SWEEP_KS
//                    поведение и артефакты байт-в-байт прежние.
//   SWEEP_NS       — sampled N через запятую (целые 2..10, t66u/t70u),
//                    например "2,3,4,5,6,7,8,9,10"; по умолчанию 4,6,8.
//                    Группа fixed «8 жадных» — только если 8 входит в список.
//                    Opening'и с MINIGAME_MIN_PLAYERS[game] > N подменяются на
//                    focal-points (те же сиды, n на группу остаётся 1000);
//                    подмены фиксируются в JSON (openingSubstitutions).
//                    При заданном SWEEP_KS и/или SWEEP_NS в JSON добавляется
//                    perNFit[pool][N].ci/.point — кандидаты (k, τ), где
//                    explodeRate в цели N (по всему ДИ / по точке) и
//                    potAtLimitRate < 0.5 на этом N. Без env поведение и
//                    артефакты байт-в-байт прежние.
// Продакшн-кандидат (константы @party-game/shared; k и τ берутся из
// potParamsForN(N) для каждого N) всегда добавляется в сетку, даже если его
// нет в SWEEP_KS/SWEEP_MARGINS/SWEEP_MINS: регрессия t58u (N=4/6/8) работает
// при любой сетке; для остальных N продакшн-кандидат — только информативно.
//
// Каждый кандидат — настоящие матчи: боты реагируют на pot из зафиксированного
// снимка движка. Полный прогон 560k матчей не укладывается в лимит проверки,
// поэтому матч играется один раз до auction_reveal, состояние клонируется для
// кандидатов, и трагедия доигрывается настоящим движком (startTragedy →
// declare → reveal → request → results) с подменёнными параметрами.
// Эквивалентность клонирования полному прогону проверяется на контрольной
// выборке (control ниже); расхождение валит прогон.
//
// Артефакты: docs/balance/sim/pot-margin-sweep.csv (агрегат: строка на
// pool×группа×кандидат) и .json (summary + список кандидатов, где выполнены
// все три sampled-критерия, по каждому пулу). Каталог — env BALANCE_SIM_OUT_DIR.
// Детерминированность: повторный запуск даёт тот же JSON (elapsedMs сохраняется
// при совпадении остального, как в nonlinear).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GOLD_VEIN_INSIGHTS,
  MINIGAME_MIN_PLAYERS,
  POT_LIMIT_SQRT_COEFF,
  potParamsForN,
  TRAGEDY_POT_MARGIN,
  TRAGEDY_POT_MIN,
  type Player,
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
} from './strategies';
import { positionOf } from './position';
import * as auction from '../../server/games/auction';
import * as tragedy from '../../server/games/tragedy-of-commons';

// Симуляционный крючок setPotParamsForSim разрешён только в sim-режиме.
process.env.PARTY_GAME_SIM = '1';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = process.env.BALANCE_SIM_OUT_DIR
  ? path.resolve(process.env.BALANCE_SIM_OUT_DIR)
  : path.join(ROOT, 'docs', 'balance', 'sim');
const OUT_NAME = process.env.SWEEP_OUT_NAME ?? 'pot-margin-sweep';
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(OUT_NAME)) {
  throw new Error(`SWEEP_OUT_NAME: некорректное имя артефактов "${OUT_NAME}" (буквы/цифры/._-, без путей)`);
}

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

type MinId = string; // 'half' или целое ≥0 строкой

interface Candidate {
  margin: number;
  minId: MinId;
  k?: number; // задан только при SWEEP_KS; undefined = константа shared
  // Продакшн-кандидат: k и τ берутся из potParamsForN(N) для каждого N,
  // а не из фиксированных полей (таблица t70u может стать неоднородной).
  prod?: boolean;
  id: string;
}

function makeCandidate(margin: number, minId: MinId, k?: number): Candidate {
  const kEff = KS ? k ?? POT_LIMIT_SQRT_COEFF : undefined;
  const prefix = KS ? `k${kEff}_` : '';
  return { margin, minId, k: kEff, id: `${prefix}m${margin.toFixed(2)}_min${minId}` };
}

function parseMargins(): number[] {
  const raw = process.env.SWEEP_MARGINS;
  const values = raw
    ? raw.split(',').map((s) => {
        const v = Number(s.trim());
        // toFixed(2) в id кандидата: τ с >2 знаками дали бы коллизии id.
        if (!Number.isFinite(v) || v <= 0 || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) {
          throw new Error(`SWEEP_MARGINS: некорректное τ "${s.trim()}" (число > 0, не более 2 знаков после запятой)`);
        }
        return v;
      })
    : Array.from({ length: 14 }, (_, i) => (10 + i * 5) / 100); // 0.10…0.75
  if (values.length === 0) throw new Error('SWEEP_MARGINS: пустой список');
  return [...new Set(values)].sort((a, b) => a - b);
}

function parseMins(): MinId[] {
  const raw = process.env.SWEEP_MINS;
  const values = raw
    ? raw.split(',').map((s) => {
        const id = s.trim();
        if (id !== 'half' && !/^\d+$/.test(id)) {
          throw new Error(`SWEEP_MINS: некорректный P_min "${id}" (целое ≥ 0 или 'half')`);
        }
        return id;
      })
    : ['0', '10', '50', '100', 'half'];
  if (values.length === 0) throw new Error('SWEEP_MINS: пустой список');
  return [...new Set(values)];
}

// t54u: null = SWEEP_KS не задан (поведение и артефакты прежние).
function parseKs(): number[] | null {
  const raw = process.env.SWEEP_KS;
  if (!raw) return null;
  const values = raw.split(',').map((s) => {
    const v = Number(s.trim());
    if (!Number.isFinite(v) || v <= 0) {
      throw new Error(`SWEEP_KS: некорректный k "${s.trim()}" (число > 0)`);
    }
    return v;
  });
  if (values.length === 0) throw new Error('SWEEP_KS: пустой список');
  return [...new Set(values)].sort((a, b) => a - b);
}

// t70u: null-флаг не нужен — SAMPLED_NS всегда список; NS_SET отличает
// «env не задан» (артефакты байт-в-байт прежние) от заданного SWEEP_NS.
function parseNs(): number[] {
  const raw = process.env.SWEEP_NS;
  const values = raw
    ? raw.split(',').map((s) => {
        const v = Number(s.trim());
        if (!Number.isInteger(v) || v < 2 || v > 10) {
          throw new Error(`SWEEP_NS: некорректный N "${s.trim()}" (целое 2..10)`);
        }
        return v;
      })
    : [4, 6, 8];
  if (values.length === 0) throw new Error('SWEEP_NS: пустой список');
  return [...new Set(values)].sort((a, b) => a - b);
}

const MARGINS = parseMargins();
const MIN_IDS = parseMins();
const KS = parseKs();
const NS_SET = Boolean(process.env.SWEEP_NS);
const SAMPLED_NS = parseNs();

const CANDIDATES: Candidate[] = [];
for (const k of KS ?? [undefined]) {
  for (const margin of MARGINS) {
    for (const minId of MIN_IDS) {
      CANDIDATES.push(makeCandidate(margin, minId, k));
    }
  }
}

// Продакшн-кандидат (t58u) всегда в сетке — регрессия эталонов не зависит от
// env. k и τ для него берутся из potParamsForN(N) (таблица t70u, пока k=110,
// τ=0.5 для всех N); id строится от текущих констант shared.
const prodCandidate = makeCandidate(TRAGEDY_POT_MARGIN, String(TRAGEDY_POT_MIN));
prodCandidate.prod = true;
const gridProd = CANDIDATES.find((c) => c.id === prodCandidate.id);
if (!gridProd) {
  CANDIDATES.push(prodCandidate);
  if (!MARGINS.includes(prodCandidate.margin)) MARGINS.push(prodCandidate.margin);
  if (!MIN_IDS.includes(prodCandidate.minId)) MIN_IDS.push(prodCandidate.minId);
} else {
  // Сетка уже содержит продакшн-точку: регрессия считается по ней, параметры
  // для этого кандидата также берутся из potParamsForN(N).
  gridProd.prod = true;
}

const GRID_KS = KS ? [...new Set(CANDIDATES.map((c) => c.k!))].sort((a, b) => a - b) : null;

const FIXED_TYPES: BalanceStrategy[] = Array(8).fill('greedy'); // стресс «8 жадных»
const SEED_COUNT = 200;

// Дизайн-цели sampled: ДИ пересекается с интервалом.
// 4/6/8 утверждены (t39u/t40u); 2/3/5/7/9/10 — ПРЕДВАРИТЕЛЬНЫЕ (t70u,
// линейно +5 п.п. на игрока, сверху не выше 0.75), на утверждение владельца.
const DESIGN_RANGES: Record<number, [number, number]> = {
  2: [0.20, 0.40], // предварительно t70u
  3: [0.25, 0.45], // предварительно t70u
  4: [0.30, 0.50],
  5: [0.35, 0.55], // предварительно t70u
  6: [0.40, 0.60],
  7: [0.45, 0.65], // предварительно t70u
  8: [0.50, 0.70],
  9: [0.55, 0.75], // предварительно t70u
  10: [0.55, 0.75], // предварительно t70u
};

// В JSON идут только цели фактически прогоняемых N (без env — прежние 4/6/8).
const designRangesForJson = Object.fromEntries(SAMPLED_NS.map((n) => [n, DESIGN_RANGES[n]]));

// Opening'и, недоступные при данном N (MINIGAME_MIN_PLAYERS), подменяются на
// focal-points с теми же сидами; фиксируем подмены для JSON.
function resolveOpening(opening: Opening, n: number): Opening {
  return MINIGAME_MIN_PLAYERS[opening] > n ? 'focal-points' : opening;
}
const openingSubstitutions: Record<number, Opening[]> = {};
for (const n of SAMPLED_NS) {
  const subs = OPENINGS.filter((o) => MINIGAME_MIN_PLAYERS[o] > n);
  if (subs.length > 0) openingSubstitutions[n] = subs;
}

// Эффективные k/τ кандидата для группы N: у продакшн-кандидата — из таблицы
// potParamsForN(N), у остальных — поля сетки.
function candidateParamsForN(c: Candidate, n: number): { margin: number; k?: number } {
  if (c.prod) {
    const p = potParamsForN(n);
    return { margin: p.margin, k: KS ? p.k : undefined };
  }
  return { margin: c.margin, k: c.k };
}

function resolveMin(minId: MinId, limit: number): number {
  return minId === 'half' ? Math.floor(0.5 * limit) : Number(minId);
}

// L0 кандидата считается с его k: override выставляется ДО calculateAdaptiveLimit
// (иначе лимит считался бы с k предыдущего кандидата). min для 'half' зависит
// от L0, поэтому params выставляются в два приёма; возвращает L0 кандидата.
function applyCandidateParams(c: Candidate, players: readonly Player[]): number {
  const n = players.filter((p) => p.connected).length;
  const { margin, k } = candidateParamsForN(c, n);
  tragedy.setPotParamsForSim({ margin, min: 0, k });
  const limit = tragedy.calculateAdaptiveLimit(players);
  tragedy.setPotParamsForSim({ margin, min: resolveMin(c.minId, limit), k });
  return limit;
}

function waldCi95(share: number, n: number): [number, number] {
  const half = 1.96 * Math.sqrt((share * (1 - share)) / n);
  return [share - half, share + half];
}

function sampleTypes(pool: BalanceStrategy[], n: number, seed: number, openingIdx: number): BalanceStrategy[] {
  const rng = createRng(seed * 31 + openingIdx * 7 + n * 101);
  return Array.from({ length: n }, () => pool[Math.floor(rng() * pool.length)]);
}

// Один в один playOpening из pot-limit-nonlinear-run.ts / studies-social.ts.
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
  // Индекс победителя в ids (а не сырой id): клон и полный прогон живут в
  // разных комнатах с разными кодами, сравнимы только места.
  winnerIndex: number | null;
  overDeclaredCount: number;
  overDeclaredTotal: number;
  effectives: number[];
}

function readOutcome(code: string, ids: string[]): Outcome {
  const t = room(code).game.tragedy;
  if (!t || t.pot === null || t.limit === null || t.totalRequests === null || t.exploded === null) {
    throw new Error('трагедия не дошла до results');
  }
  return {
    limit: t.limit,
    pot: t.pot,
    declaredSum: t.declaredSum ?? 0,
    totalRequests: t.totalRequests,
    exploded: t.exploded,
    winnerIndex: t.winnerId ? ids.indexOf(t.winnerId) : null,
    overDeclaredCount: t.overDeclaredCount ?? 0,
    overDeclaredTotal: t.overDeclaredTotal ?? 0,
    effectives: (t.requests ?? []).map((q) => q.effective),
  };
}

// Общая концовка: declare (один rng на игрока) → reveal → request с ctx → results.
function finishTragedy(
  code: string,
  ids: string[],
  types: BalanceStrategy[],
  seed: number,
  rngs: (() => number)[],
): Outcome {
  const n = types.length;
  const players = room(code).players;
  const connectedInsights = players.filter((p) => p.connected).map((p) => p.insights);
  const positions = connectedInsights.map((_, i) => positionOf(connectedInsights, i));
  types.forEach((t, i) => {
    const res = tragedy.submitDeclaration(code, ids[i], tragedyDeclare(t, rngs[i], n, positions[i]));
    if (!res.ok) throw new Error(`tragedy:declare: ${res.error}`);
  });
  fireUntil(() => room(code).game.tragedy?.stage === 'request', 'стадии request');
  const tr = room(code).game.tragedy;
  if (!tr || tr.pot === null || tr.pot === undefined) throw new Error('котёл не зафиксирован');
  const pot = tr.pot;
  types.forEach((t, i) => {
    const myDeclaration = tr.declarations.find((d) => d.playerId === ids[i])?.share ?? 0;
    const res = tragedy.submitRequest(code, ids[i], tragedyRequest(t, rngs[i], n, undefined, positions[i], { pot, myDeclaration }));
    if (!res.ok) throw new Error(`tragedy:request: ${res.error}`);
  });
  fireUntil(() => room(code).game.phase === 'results', 'results');
  return readOutcome(code, ids);
}

// --- клонирование: матч играется один раз до auction_reveal ---

interface BaseMatch {
  code: string;
  ids: string[];
  seed: number;
  n: number;
  types: BalanceStrategy[];
  baseRoom: Room;
  rngDraws: number; // число бросков roomRandom до снимка
}

// Восстановление ГПСЧ комнаты: mulberry32 детерминирован от seed, состояние
// после k бросков воспроизводится initRoomRng(seed) + k холостых бросков.
// k находим по пробному броску (первое совпадение значения с seed-потоком).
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
  // Бокс забираем один раз и применяем к снимку вручную (как startTragedy):
  // предмет победителю + «Золотая жила» сразу начисляет инсайты. Дальше
  // startTragedy в каждом кандидате видит бокс уже вскрытым (takeSealedBox пуст).
  const box = auction.takeSealedBox(r.code);
  auction.cleanupRoom(r.code); // снимает ожидающий таймер auction_reveal → startTragedy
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
  return { code: r.code, ids: r.ids, seed, n, types, baseRoom, rngDraws };
}

function replayCandidate(base: BaseMatch, c: Candidate): Outcome {
  const { code, ids, seed, n, types, baseRoom, rngDraws } = base;
  tragedy.cleanupRoom(code);
  updateRoom(code, () => structuredClone(baseRoom));
  initRoomRng(code, seed);
  for (let d = 0; d < rngDraws; d++) roomRandom(code);
  applyCandidateParams(c, baseRoom.players);
  tragedy.startTragedy(code);
  fireUntil(
    () => room(code).game.phase === 'act3_tragedy' && room(code).game.tragedy?.stage === 'declare',
    'стадии declare',
  );
  const rngs = types.map((_, i) => botRng(seed, i));
  return finishTragedy(code, ids, types, seed, rngs);
}

// Полный прогон (для контрольной выборки): бокс вскрывает сам startTragedy.
function playFull(seed: number, n: number, opening: Opening, types: BalanceStrategy[], c: Candidate): Outcome {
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
    applyCandidateParams(c, room(r.code).players);
    const rngs = types.map((_, i) => botRng(seed, i));
    return finishTragedy(r.code, r.ids, types, seed, rngs);
  } finally {
    destroySimRoom(r.code);
  }
}

function outcomesEqual(a: Outcome, b: Outcome): boolean {
  return (
    a.limit === b.limit &&
    a.pot === b.pot &&
    a.declaredSum === b.declaredSum &&
    a.totalRequests === b.totalRequests &&
    a.exploded === b.exploded &&
    a.winnerIndex === b.winnerIndex &&
    a.overDeclaredCount === b.overDeclaredCount &&
    a.overDeclaredTotal === b.overDeclaredTotal &&
    a.effectives.length === b.effectives.length &&
    a.effectives.every((v, i) => v === b.effectives[i])
  );
}

// --- агрегация ---

interface Agg {
  n: number;
  exploded: number;
  zeroSum: number;
  potAtMin: number;
  potAtLimit: number;
  soloExplodable: number;
  pivotal: number;
  overDeclaredSum: number;
  potSum: number;
  totalRequestsSum: number;
  leaderWins: number;
  oldExploded: number;
}
function newAgg(): Agg {
  return {
    n: 0, exploded: 0, zeroSum: 0, potAtMin: 0, potAtLimit: 0, soloExplodable: 0,
    pivotal: 0, overDeclaredSum: 0, potSum: 0, totalRequestsSum: 0, leaderWins: 0, oldExploded: 0,
  };
}

function accumulate(agg: Agg, o: Outcome, minEff: number, leaderIndex: number | null): void {
  agg.n += 1;
  if (o.exploded) agg.exploded += 1;
  if (o.totalRequests === 0) agg.zeroSum += 1;
  if (o.pot === minEff) agg.potAtMin += 1;
  if (o.pot === o.limit) agg.potAtLimit += 1;
  if (o.pot < 100) agg.soloExplodable += 1;
  if (o.exploded) {
    const maxEff = o.effectives.length ? Math.max(...o.effectives) : 0;
    const rem = o.totalRequests - maxEff;
    if (rem > 0 && rem <= o.pot) agg.pivotal += 1;
  }
  agg.overDeclaredSum += o.overDeclaredCount;
  agg.potSum += o.pot;
  agg.totalRequestsSum += o.totalRequests;
  if (leaderIndex !== null && o.winnerIndex === leaderIndex) agg.leaderWins += 1;
  if (o.totalRequests === 0 || o.totalRequests > o.limit) agg.oldExploded += 1;
}

interface CandidateSummary {
  pool: string;
  group: string;
  n: number;
  candidate: string;
  margin: number;
  min: MinId;
  k?: number; // только при SWEEP_KS
  explodeRate: number;
  ci95: [number, number];
  zeroSumRate: number;
  potAtMinRate: number;
  potAtLimitRate: number;
  soloExplodableRate: number;
  pivotalExplosionRate: number;
  overDeclaredMean: number;
  potMean: number;
  totalRequestsMean: number;
  leaderWinRate: number;
  oldExplodeRate: number;
  designRange: [number, number] | null;
  designOk: boolean | null;
}

function summarize(pool: string, group: string, n: number, c: Candidate, agg: Agg): CandidateSummary {
  const explodeRate = agg.exploded / agg.n;
  const groupN = Number(group.split('=')[1]);
  const sampledN = group.startsWith('sampled/') ? groupN : null;
  const designRange = sampledN !== null ? DESIGN_RANGES[sampledN] : null;
  const ci95 = waldCi95(explodeRate, agg.n);
  const designOk = designRange ? ci95[1] >= designRange[0] && ci95[0] <= designRange[1] : null;
  const eff = candidateParamsForN(c, groupN);
  return {
    pool, group, n: agg.n, candidate: c.id, margin: eff.margin, min: c.minId,
    ...(KS ? { k: eff.k } : {}),
    explodeRate, ci95,
    zeroSumRate: agg.zeroSum / agg.n,
    potAtMinRate: agg.potAtMin / agg.n,
    potAtLimitRate: agg.potAtLimit / agg.n,
    soloExplodableRate: agg.soloExplodable / agg.n,
    pivotalExplosionRate: agg.exploded > 0 ? agg.pivotal / agg.exploded : 0,
    overDeclaredMean: agg.overDeclaredSum / agg.n,
    potMean: agg.potSum / agg.n,
    totalRequestsMean: agg.totalRequestsSum / agg.n,
    leaderWinRate: agg.leaderWins / agg.n,
    oldExplodeRate: agg.oldExploded / agg.n,
    designRange, designOk,
  };
}

function groupKey(composition: 'sampled' | 'fixed', n: number): string {
  return `${composition}/N=${n}`;
}

function strictLeaderIndex(base: BaseMatch): number | null {
  const banks = base.baseRoom.players.filter((p) => p.connected).map((p) => p.insights);
  const max = Math.max(...banks);
  const idxs = banks.map((b, i) => (b === max ? i : -1)).filter((i) => i >= 0);
  return idxs.length === 1 ? idxs[0] : null;
}

function main(): void {
  initEngine();
  setFlow('match');
  const seedList = seeds(SEED_COUNT);
  const t0 = Date.now();

  // agg[pool][group][candidateId]
  const agg = new Map<string, Map<string, Map<string, Agg>>>();
  const getAgg = (pool: string, group: string, cid: string): Agg => {
    let byGroup = agg.get(pool);
    if (!byGroup) { byGroup = new Map(); agg.set(pool, byGroup); }
    let byCand = byGroup.get(group);
    if (!byCand) { byCand = new Map(); byGroup.set(group, byCand); }
    let a = byCand.get(cid);
    if (!a) { a = newAgg(); byCand.set(cid, a); }
    return a;
  };

  let controlComparisons = 0;
  let controlMismatches = 0;
  // Контроль клонирования не зависит от сетки: кандидаты строятся напрямую.
  const CONTROL_CANDIDATES: Candidate[] = [
    makeCandidate(0.10, '0'),
    makeCandidate(0.10, '100'),
    makeCandidate(0.30, '100'),
    makeCandidate(0.75, '0'),
    makeCandidate(0.75, 'half'),
    makeCandidate(0.30, 'half'),
  ];
  if (KS) {
    // t54u: клон-эквивалентность проверяется и на кандидате с
    // k≠POT_LIMIT_SQRT_COEFF ('half' пересчитывается от L0 с этим k).
    const altK = KS.find((k) => k !== POT_LIMIT_SQRT_COEFF) ?? 70;
    CONTROL_CANDIDATES.push(makeCandidate(0.30, 'half', altK), makeCandidate(0.75, '100', altK));
  }
  const CONTROL_SEEDS = seedList.slice(0, 5);

  try {
    for (const pool of POOLS) {
      const groups: { composition: 'sampled' | 'fixed'; n: number; types: (seed: number, oi: number) => BalanceStrategy[] }[] = [
        ...SAMPLED_NS.map((n) => ({
          composition: 'sampled' as const, n,
          types: (seed: number, oi: number) => sampleTypes(pool.types, n, seed, oi),
        })),
        // Стресс «8 жадных» — только если 8 входит в SWEEP_NS.
        ...(SAMPLED_NS.includes(8)
          ? [{ composition: 'fixed' as const, n: 8, types: () => [...FIXED_TYPES] }]
          : []),
      ];

      for (const g of groups) {
        const group = groupKey(g.composition, g.n);
        // Контрольная выборка: клон против полного прогона на тех же матчах.
        for (let oi = 0; oi < OPENINGS.length; oi++) {
          const opening = resolveOpening(OPENINGS[oi], g.n);
          for (const seed of CONTROL_SEEDS) {
            const types = g.types(seed, oi);
            const base = playBase(seed, g.n, opening, types);
            try {
              for (const c of CONTROL_CANDIDATES) {
                const cloned = replayCandidate(base, c);
                const full = playFull(seed, g.n, opening, types, c);
                controlComparisons += 1;
                if (!outcomesEqual(cloned, full)) {
                  controlMismatches += 1;
                  if (controlMismatches <= 3) {
                    console.error(
                      `CONTROL MISMATCH: pool=${pool.id} group=${group} seed=${seed} opening=${opening} cand=${c.id}\n` +
                        `  clone=${JSON.stringify(cloned)}\n  full =${JSON.stringify(full)}`,
                    );
                  }
                }
              }
            } finally {
              destroySimRoom(base.code);
            }
          }
        }
        console.log(`[control] ${pool.id} ${group}: ${CONTROL_SEEDS.length * OPENINGS.length * CONTROL_CANDIDATES.length} comparisons done`);

        // Основной прогон: 1000 матчей × кандидаты сетки.
        for (let oi = 0; oi < OPENINGS.length; oi++) {
          const opening = resolveOpening(OPENINGS[oi], g.n);
          for (const seed of seedList) {
            const types = g.types(seed, oi);
            const base = playBase(seed, g.n, opening, types);
            const leaderIndex = strictLeaderIndex(base);
            try {
              for (const c of CANDIDATES) {
                const o = replayCandidate(base, c);
                // o.limit — L0 движка с k этого кандидата (контроль сверяет его
                // с полным прогоном), поэтому minEff считаем от него.
                accumulate(getAgg(pool.id, group, c.id), o, resolveMin(c.minId, o.limit), leaderIndex);
              }
            } finally {
              destroySimRoom(base.code);
            }
          }
        }
        console.log(`[${pool.id}] ${group} done: ${seedList.length * OPENINGS.length} matches × ${CANDIDATES.length} candidates`);
      }
    }
  } finally {
    setFlow('manual');
    tragedy.setPotParamsForSim(null);
  }

  if (controlMismatches > 0) {
    console.error(`CLONE CONTROL FAILED: ${controlMismatches}/${controlComparisons} mismatches — клонирование не эквивалентно полному прогону`);
    process.exit(1);
  }

  // Summary по всем кандидатам.
  const summaries: CandidateSummary[] = [];
  const summaryGroups = [
    ...SAMPLED_NS.map((n) => groupKey('sampled', n)),
    ...(SAMPLED_NS.includes(8) ? [groupKey('fixed', 8)] : []),
  ];
  for (const pool of POOLS) {
    for (const g of summaryGroups) {
      for (const c of CANDIDATES) {
        const a = agg.get(pool.id)?.get(g)?.get(c.id);
        if (!a) throw new Error(`нет агрегата ${pool.id}/${g}/${c.id}`);
        summaries.push(summarize(pool.id, g, a.n, c, a));
      }
    }
  }

  // Кандидаты, где выполнены все три sampled-критерия (по каждому пулу).
  const fitting: Record<string, string[]> = {};
  for (const pool of POOLS) {
    fitting[pool.id] = CANDIDATES.filter((c) =>
      SAMPLED_NS.every((n) => {
        const s = summaries.find((x) => x.pool === pool.id && x.group === groupKey('sampled', n) && x.candidate === c.id);
        return s?.designOk === true;
      }),
    ).map((c) => c.id);
  }

  // t54u (только при SWEEP_KS, чтобы артефакты без env не менялись): кандидаты
  // k×τ, где explodeRate sampled/N=8 в [0.50,0.70] — по всему ДИ Вальда (ci)
  // либо по точечной доле (point) — И potAtLimitRate < 0.5 на всех sampled
  // N=4/6/8. Два отдельных списка на пул.
  const N8_TARGET = DESIGN_RANGES[8];
  const POT_AT_LIMIT_MAX = 0.5;
  const n8Fit: { criteria: string; ci: Record<string, string[]>; point: Record<string, string[]> } | null = KS
    ? {
        criteria:
          `explodeRate sampled/N=8 в [${N8_TARGET[0].toFixed(2)}, ${N8_TARGET[1].toFixed(2)}] ` +
          `(ci — весь 95% ДИ Вальда внутри интервала, point — точечная доля внутри интервала) ` +
          `и potAtLimitRate < ${POT_AT_LIMIT_MAX} на sampled N=4/6/8`,
        ci: {},
        point: {},
      }
    : null;
  if (n8Fit) {
    for (const pool of POOLS) {
      const row = (c: Candidate, n: number) =>
        summaries.find((x) => x.pool === pool.id && x.group === groupKey('sampled', n) && x.candidate === c.id);
      const potOk = (c: Candidate) => SAMPLED_NS.every((n) => {
        const s = row(c, n);
        return s !== undefined && s.potAtLimitRate < POT_AT_LIMIT_MAX;
      });
      n8Fit.ci[pool.id] = CANDIDATES.filter((c) => {
        const s8 = row(c, 8);
        return s8 !== undefined && s8.ci95[0] >= N8_TARGET[0] && s8.ci95[1] <= N8_TARGET[1] && potOk(c);
      }).map((c) => c.id);
      n8Fit.point[pool.id] = CANDIDATES.filter((c) => {
        const s8 = row(c, 8);
        return s8 !== undefined && s8.explodeRate >= N8_TARGET[0] && s8.explodeRate <= N8_TARGET[1] && potOk(c);
      }).map((c) => c.id);
    }
  }

  // t70u (при SWEEP_KS и/или SWEEP_NS): для каждого пула и каждого N —
  // кандидаты (k, τ), где explodeRate в цели N по всему ДИ Вальда (ci) либо
  // по точечной доле (point), и в обоих случаях potAtLimitRate < 0.5 на этом N.
  const perNFit: Record<string, Record<number, { ci: string[]; point: string[] }>> | null =
    KS || NS_SET ? {} : null;
  if (perNFit) {
    for (const pool of POOLS) {
      perNFit[pool.id] = {};
      for (const n of SAMPLED_NS) {
        const target = DESIGN_RANGES[n];
        const row = (c: Candidate) =>
          summaries.find((x) => x.pool === pool.id && x.group === groupKey('sampled', n) && x.candidate === c.id);
        perNFit[pool.id][n] = {
          ci: CANDIDATES.filter((c) => {
            const s = row(c);
            return s !== undefined && s.ci95[0] >= target[0] && s.ci95[1] <= target[1] && s.potAtLimitRate < POT_AT_LIMIT_MAX;
          }).map((c) => c.id),
          point: CANDIDATES.filter((c) => {
            const s = row(c);
            return s !== undefined && s.explodeRate >= target[0] && s.explodeRate <= target[1] && s.potAtLimitRate < POT_AT_LIMIT_MAX;
          }).map((c) => c.id),
        };
      }
    }
  }

  // --- Регрессия утверждённого продакшн-кандидата (t58u) ---
  // Эталоны владельца t58u: pool9 (с pot-aware), sampled n=1000,
  // k=110/τ=0.5/P_min=100. Правило t39u: ok, если эталон попадает в 95% ДИ
  // Вальда фактической доли. Дизайн-диапазоны — информативно (без падения);
  // стресс «8 жадных» и доли упора в L0 — справочно.
  // Исторические эталоны t52u (k=85, τ=0.75): 52.2/59.8/71.9 — не проверяются.
  const T58U_REFS: Record<number, number> = { 4: 0.425, 6: 0.483, 8: 0.619 };
  // Временные эталоны t70u (предварительно, на утверждение владельца) для
  // продакшн-таблицы potParamsForN (N=2: k110/τ0.3, N=10: k120/τ0.4):
  // pool9, n=1000, правило t39u — эталон внутри 95% ДИ Вальда факта.
  // Проверяются только если N входит в SWEEP_NS; без env (N=4/6/8) не
  // участвуют — поведение и артефакты байт-в-байт прежние.
  // N=9: 0.643 — предварительно t73u (k110/τ0.4, по аналитику 64.3% [61.3; 67.3]);
  // откат к t70u (k110/τ0.5): вернуть 9: 0.595.
  const T70U_REFS: Record<number, number> = { 2: 0.231, 3: 0.328, 5: 0.453, 7: 0.547, 9: 0.643, 10: 0.642 };
  // Справочные доли упора в L0 (t58u), без падения.
  const T58U_L0_REFS: Record<number, number> = { 4: 0.42, 6: 0.35, 8: 0.42 };
  // Regression rows — по всем sampled N; эталоны t58u есть только для 4/6/8,
  // для остальных N строка информативная (ref=null, ok=true, не валит прогон).
  const regressionRows = SAMPLED_NS.map((n) => {
    const s = summaries.find(
      (x) => x.pool === 'pool9' && x.group === groupKey('sampled', n) && x.candidate === prodCandidate.id,
    )!;
    const ref = T58U_REFS[n] ?? T70U_REFS[n] ?? null;
    return {
      n,
      ref,
      explodeRate: s.explodeRate,
      ci95: s.ci95,
      designRange: s.designRange,
      designOk: s.designOk,
      potAtLimitRate: s.potAtLimitRate,
      potAtLimitRef: T58U_L0_REFS[n] ?? null,
      ok: ref === null ? true : ref >= s.ci95[0] && ref <= s.ci95[1],
    };
  });
  const regressionOk = regressionRows.every((r) => r.ok);

  // CSV (агрегат).
  const headers = [
    'pool', 'group', 'n', 'candidate', 'margin', 'min', ...(KS ? ['k'] : []),
    'explodeRate', 'ci95lo', 'ci95hi',
    'zeroSumRate', 'potAtMinRate', 'potAtLimitRate', 'soloExplodableRate', 'pivotalExplosionRate',
    'overDeclaredMean', 'potMean', 'totalRequestsMean', 'leaderWinRate', 'oldExplodeRate', 'designOk',
  ];
  const csvLines = [headers.join(',')];
  for (const s of summaries) {
    csvLines.push([
      s.pool, s.group, s.n, s.candidate, s.margin, s.min, ...(KS ? [String(s.k)] : []),
      s.explodeRate.toFixed(6), s.ci95[0].toFixed(6), s.ci95[1].toFixed(6),
      s.zeroSumRate.toFixed(6), s.potAtMinRate.toFixed(6), s.potAtLimitRate.toFixed(6),
      s.soloExplodableRate.toFixed(6), s.pivotalExplosionRate.toFixed(6),
      s.overDeclaredMean.toFixed(6), s.potMean.toFixed(6), s.totalRequestsMean.toFixed(6),
      s.leaderWinRate.toFixed(6), s.oldExplodeRate.toFixed(6),
      s.designOk === null ? 'reference' : String(s.designOk),
    ].join(','));
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, `${OUT_NAME}.csv`), csvLines.join('\n') + '\n');

  const groupCount = SAMPLED_NS.length + (SAMPLED_NS.includes(8) ? 1 : 0);
  const json = {
    study: OUT_NAME,
    note: 'Раннер только считает; выбор предложит аналитик, утвердит владелец. Продакшн не менялся.',
    baseSeed: BASE_SEED,
    seedCount: SEED_COUNT,
    openings: [...OPENINGS],
    ...(Object.keys(openingSubstitutions).length > 0 ? { openingSubstitutions } : {}),
    pools: POOLS.map((p) => ({ id: p.id, types: p.types })),
    grid: { ...(GRID_KS ? { ks: GRID_KS } : {}), ...(NS_SET ? { ns: SAMPLED_NS } : {}), margins: MARGINS, mins: [...MIN_IDS] },
    mode: 'clone-at-auction_reveal',
    control: { comparisons: controlComparisons, mismatches: controlMismatches, ok: controlMismatches === 0 },
    designRanges: designRangesForJson,
    fitting,
    ...(n8Fit ? { n8Fit } : {}),
    ...(perNFit
      ? {
          perNFit,
          perNFitCriteria:
            'для каждого sampled N: explodeRate в DESIGN_RANGES[N] (ci — весь 95% ДИ Вальда внутри интервала, ' +
            `point — точечная доля внутри интервала) и potAtLimitRate < ${POT_AT_LIMIT_MAX} на этом N; ` +
            'цели N=2/3/5/7/9/10 предварительные (t70u)',
        }
      : {}),
    approvedRegression: {
      decision: 't58u',
      margin: TRAGEDY_POT_MARGIN,
      min: TRAGEDY_POT_MIN,
      candidate: prodCandidate.id,
      pool: 'pool9',
      rule: 't39u: эталон в 95% ДИ Вальда фактической доли (n=1000)',
      rows: regressionRows,
      ok: regressionOk,
    },
    candidates: summaries,
    baseMatches: POOLS.length * groupCount * SEED_COUNT * OPENINGS.length,
    candidateMatches: POOLS.length * groupCount * SEED_COUNT * OPENINGS.length * CANDIDATES.length,
    elapsedMs: Date.now() - t0,
  };
  const jsonPath = path.join(OUT_DIR, `${OUT_NAME}.json`);
  try {
    const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (typeof prev.elapsedMs === 'number' && JSON.stringify({ ...prev, elapsedMs: json.elapsedMs }) === JSON.stringify(json)) {
      json.elapsedMs = prev.elapsedMs;
    }
  } catch {
    // нет прежнего артефакта — пишем свежий
  }
  fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2) + '\n');

  // Короткая таблица лучших кандидатов (прошедших все три sampled-критерия).
  console.log(`\nControl: ${controlComparisons} comparisons, ${controlMismatches} mismatches (ok=${controlMismatches === 0})`);
  for (const pool of POOLS) {
    console.log(`\n=== ${pool.id}: кандидаты, прошедшие все три sampled-критерия (${fitting[pool.id].length}) ===`);
    const rows = summaries.filter((s) => s.pool === pool.id && fitting[pool.id].includes(s.candidate) && s.group.startsWith('sampled/'));
    const byCand = new Map<string, CandidateSummary[]>();
    for (const s of rows) {
      const list = byCand.get(s.candidate) ?? [];
      list.push(s);
      byCand.set(s.candidate, list);
    }
    if (byCand.size === 0) {
      console.log('  (нет кандидатов, прошедших все три критерия)');
    }
    for (const [cid, list] of byCand) {
      const parts = list
        .sort((a, b) => Number(a.group.split('=')[1]) - Number(b.group.split('=')[1]))
        .map((s) => `N${s.group.split('=')[1]}=${(s.explodeRate * 100).toFixed(1)}%`);
      console.log(`  ${cid.padEnd(18)} ${parts.join('  ')}`);
    }
  }
  if (n8Fit) {
    for (const pool of POOLS) {
      console.log(
        `\n=== ${pool.id}: t54u (N=8 в [50,70]% + potAtLimitRate<0.5): по ДИ ${n8Fit.ci[pool.id].length}, по точке ${n8Fit.point[pool.id].length} ===`,
      );
      if (n8Fit.ci[pool.id].length > 0) console.log(`  ДИ: ${n8Fit.ci[pool.id].join(', ')}`);
      if (n8Fit.point[pool.id].length > 0) console.log(`  точка: ${n8Fit.point[pool.id].join(', ')}`);
    }
  }
  if (perNFit) {
    for (const pool of POOLS) {
      const parts = SAMPLED_NS.map(
        (n) => `N${n}: ДИ ${perNFit[pool.id][n].ci.length}, точка ${perNFit[pool.id][n].point.length}`,
      );
      console.log(`\n=== ${pool.id}: perNFit (t70u, кандидаты в цели N + potAtLimitRate<0.5) — ${parts.join('; ')} ===`);
    }
  }
  console.log(
    `\n=== Регрессия t58u: продакшн-кандидат ${prodCandidate.id} (pool9, константы shared k=${POT_LIMIT_SQRT_COEFF}, τ=${TRAGEDY_POT_MARGIN}, P_min=${TRAGEDY_POT_MIN}) ===`,
  );
  for (const r of regressionRows) {
    const design = r.designRange
      ? `дизайн ${(r.designRange[0] * 100).toFixed(0)}–${(r.designRange[1] * 100).toFixed(0)}%: ` +
        `ДИ ${r.designOk ? 'пересекается' : 'НЕ пересекается'} с целью (информативно)`
      : '';
    if (r.ref === null) {
      console.log(
        `  N=${r.n}: факт ${(r.explodeRate * 100).toFixed(1)}% ` +
          `ДИ [${(r.ci95[0] * 100).toFixed(1)}, ${(r.ci95[1] * 100).toFixed(1)}] ` +
          `(справочно, эталона t58u для этого N нет); ${design}`,
      );
    } else {
      console.log(
        `  N=${r.n}: факт ${(r.explodeRate * 100).toFixed(1)}% ` +
          `ДИ [${(r.ci95[0] * 100).toFixed(1)}, ${(r.ci95[1] * 100).toFixed(1)}] ` +
          `эталон ${(r.ref * 100).toFixed(1)}%${T58U_REFS[r.n] === undefined ? ' (t70u, временно)' : ''} → ${r.ok ? 'ok' : 'MISMATCH'}; ${design}`,
      );
    }
    console.log(
      `    упор в L0 (справочно, без проверки): факт ${(r.potAtLimitRate * 100).toFixed(1)}%, ` +
        `эталон t58u ${r.potAtLimitRef === null ? '—' : `${(r.potAtLimitRef * 100).toFixed(1)}%`}`,
    );
  }
  if (SAMPLED_NS.includes(8)) {
    const stress = summaries.find(
      (x) => x.pool === 'pool9' && x.group === groupKey('fixed', 8) && x.candidate === prodCandidate.id,
    )!;
    console.log(`  стресс «8 жадных» (справочно, без проверки): ${(stress.explodeRate * 100).toFixed(1)}%`);
  }

  console.log(`\nArtifacts: ${OUT_DIR}/${OUT_NAME}.{csv,json} (${summaries.length} candidate-rows, ${Date.now() - t0}ms)`);
  if (!regressionOk) {
    console.error('POT MARGIN REGRESSION FAILED (t58u): эталоны не попали в 95% ДИ Вальда фактических долей');
    process.exit(1);
  }
  console.log('POT MARGIN SWEEP DONE');
}

try {
  main();
} catch (err) {
  tragedy.setPotParamsForSim(null);
  console.error('POT MARGIN SWEEP FAILED (runner error)');
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
}
