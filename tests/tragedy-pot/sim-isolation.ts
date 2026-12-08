// t58u: изоляция симуляционного крючка setPotParamsForSim и утверждённые
// константы котла (k=110, τ=0.5, P_min=100). Проверяет:
// 1) без PARTY_GAME_SIM не-null override бросает, calculatePot считает по
//    константам @party-game/shared;
// 2) в production override запрещён даже с PARTY_GAME_SIM=1 (null разрешён);
// 3) с PARTY_GAME_SIM=1 вне production override работает и сбрасывается null;
// 4) константы равны утверждённым t58u;
// 5) статически: продакшн-исходники не используют крючок и не передают
//    второй аргумент в calculatePot (кроме определения);
// 6) продакшн-путь реальным матчем движка (без override): limit и pot по
//    константам.
// Запуск: node orchestration/lib/check.mjs tests/tragedy-pot/sim-isolation.ts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  POT_LIMIT_GAP_FACTOR,
  POT_LIMIT_SQRT_COEFF,
  TRAGEDY_POT_MARGIN,
  TRAGEDY_POT_MIN,
} from '@party-game/shared';
import {
  calculatePot,
  setPotParamsForSim,
  type PotEntry,
} from '../../server/games/tragedy-of-commons';
import { BASE_SEED, destroySimRoom, initEngine, makeRoom, playTragedy } from '../balance/engine';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const failures: string[] = [];

function check(cond: boolean, label: string): void {
  if (cond) {
    console.log(`ok: ${label}`);
  } else {
    failures.push(label);
    console.error(`FAIL: ${label}`);
  }
}

function throws(fn: () => void, label: string): void {
  try {
    fn();
    check(false, `${label} (ожидался throw, вызов прошёл)`);
  } catch {
    check(true, label);
  }
}

function notThrows(fn: () => void, label: string): void {
  try {
    fn();
    check(true, label);
  } catch (err) {
    check(false, `${label} (неожиданный throw: ${err instanceof Error ? err.message : err})`);
  }
}

function limitOf(insights: readonly number[]): number {
  const gap = Math.max(...insights) - Math.min(...insights);
  return POT_LIMIT_SQRT_COEFF * Math.sqrt(insights.length) + gap * POT_LIMIT_GAP_FACTOR;
}

function potOf(insights: readonly number[], sum: number): number {
  return Math.min(limitOf(insights), Math.max(TRAGEDY_POT_MIN, Math.floor((1 + TRAGEDY_POT_MARGIN) * sum)));
}

const SNAPSHOT: PotEntry[] = [50, 40, 30, 20].map((v, i) => ({
  playerId: `p${i}`,
  insights: 10,
  declaration: v,
  hasDoubleRequest: false,
}));
const SNAPSHOT_SUM = 140;

// ===== 5. Статическая проверка продакшн-исходников =====

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listSources(p));
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

// Комментарии вырезаются: упоминание крючка в пояснительном комментарии
// (например, guard в server/src/index.ts) — не использование.
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

// Есть ли у вызова calculatePot(...) второй аргумент (запятая на верхнем
// уровне скобок вызова).
function hasSecondArg(code: string, callStart: number): boolean {
  let depth = 0;
  for (let i = callStart; i < code.length; i++) {
    const ch = code[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return false;
    } else if (ch === ',' && depth === 1) return true;
  }
  return false;
}

function staticScan(): void {
  const dirs = ['server/src', 'server/games', 'shared/src', 'client-host/src', 'client-player/src'];
  const definitionFile = path.join(ROOT, 'server/games/tragedy-of-commons.ts');
  const hookLeaks: string[] = [];
  const secondArgLeaks: string[] = [];
  let files = 0;
  for (const dir of dirs) {
    for (const file of listSources(path.join(ROOT, dir))) {
      files += 1;
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      if (code.includes('setPotParamsForSim') && file !== definitionFile) {
        hookLeaks.push(path.relative(ROOT, file));
      }
      const re = /calculatePot\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(code)) !== null) {
        const isDefinition = file === definitionFile && /function\s+$/.test(code.slice(0, m.index));
        if (isDefinition) continue;
        if (hasSecondArg(code, m.index + m[0].length - 1)) {
          secondArgLeaks.push(path.relative(ROOT, file));
        }
      }
    }
  }
  check(files > 0, `static: просканировано ${files} продакшн-файлов`);
  check(
    hookLeaks.length === 0,
    hookLeaks.length === 0
      ? 'static: setPotParamsForSim встречается только в определении server/games/tragedy-of-commons.ts'
      : `static: крючок используется вне определения: ${hookLeaks.join(', ')}`,
  );
  check(
    secondArgLeaks.length === 0,
    secondArgLeaks.length === 0
      ? 'static: продакшн не передаёт второй аргумент в calculatePot (кроме определения)'
      : `static: второй аргумент calculatePot в продакшне: ${secondArgLeaks.join(', ')}`,
  );
}

// ===== 6. Продакшн-путь реальным матчем (без override) =====

function productionMatch(): void {
  initEngine();
  const insights = [15, 10, 10, 10];
  const r = makeRoom(BASE_SEED, 4, {
    entryPhase: 'auction_reveal',
    seats: insights.map((v) => ({ insights: v })),
  });
  try {
    const declarations = [50, 40, 30, 20];
    const expectedLimit = limitOf(insights);
    const expectedPot = potOf(insights, SNAPSHOT_SUM);
    const safeTotal = Math.floor(expectedPot);
    const base = Math.floor(safeTotal / 4);
    const requests = Array.from({ length: 4 }, (_, i) => base + (i < safeTotal - base * 4 ? 1 : 0));
    const state = playTragedy(r, declarations, requests);
    const t = state.game.tragedy!;
    check(
      t.limit === expectedLimit,
      `match: limit = ${POT_LIMIT_SQRT_COEFF}·√4 + gap/2 = ${expectedLimit} (факт ${t.limit})`,
    );
    check(
      t.pot === expectedPot,
      `match: pot по TRAGEDY_POT_MARGIN=${TRAGEDY_POT_MARGIN}: ${expectedPot} (факт ${t.pot})`,
    );
    check(
      t.totalRequests === safeTotal && t.exploded === false,
      `match: сумма ${safeTotal} == pot → без взрыва`,
    );
  } finally {
    destroySimRoom(r.code);
  }
}

function main(): void {
  const savedSim = process.env.PARTY_GAME_SIM;
  const savedNodeEnv = process.env.NODE_ENV;
  try {
    // 1. Без PARTY_GAME_SIM: не-null бросает, расчёт по константам.
    delete process.env.PARTY_GAME_SIM;
    process.env.NODE_ENV = 'test';
    throws(
      () => setPotParamsForSim({ margin: 2, min: 0, k: 1 }),
      'без PARTY_GAME_SIM: setPotParamsForSim(не-null) бросает',
    );
    {
      const snap = calculatePot(SNAPSHOT);
      check(
        snap.limit === limitOf([10, 10, 10, 10]) && snap.pot === potOf([10, 10, 10, 10], SNAPSHOT_SUM),
        `без PARTY_GAME_SIM: calculatePot по константам (limit=${snap.limit}, pot=${snap.pot})`,
      );
    }

    // 2. production + PARTY_GAME_SIM=1: не-null бросает, null разрешён.
    process.env.NODE_ENV = 'production';
    process.env.PARTY_GAME_SIM = '1';
    throws(
      () => setPotParamsForSim({ margin: 2, min: 0, k: 1 }),
      'production + PARTY_GAME_SIM=1: setPotParamsForSim(не-null) бросает',
    );
    notThrows(() => setPotParamsForSim(null), 'production: setPotParamsForSim(null) разрешён');

    // 3. Вне production с PARTY_GAME_SIM=1: override работает, null сбрасывает.
    process.env.NODE_ENV = 'test';
    notThrows(
      () => setPotParamsForSim({ margin: 2, min: 0, k: 1 }),
      'PARTY_GAME_SIM=1 вне production: override принимается',
    );
    try {
      const snap = calculatePot(SNAPSHOT);
      const expectedLimit = 1 * Math.sqrt(4); // k=1, gap=0
      const expectedPot = Math.min(expectedLimit, Math.max(0, Math.floor((1 + 2) * SNAPSHOT_SUM)));
      check(
        snap.limit === expectedLimit && snap.pot === expectedPot,
        `override k=1/margin=2/min=0 применён (limit=${snap.limit}, pot=${snap.pot})`,
      );
    } finally {
      setPotParamsForSim(null);
    }
    {
      const snap = calculatePot(SNAPSHOT);
      check(
        snap.limit === limitOf([10, 10, 10, 10]) && snap.pot === potOf([10, 10, 10, 10], SNAPSHOT_SUM),
        `после null расчёт снова по константам (limit=${snap.limit}, pot=${snap.pot})`,
      );
    }

    // 4. Утверждённые константы t58u.
    check(POT_LIMIT_SQRT_COEFF === 110, `POT_LIMIT_SQRT_COEFF === 110 (факт ${POT_LIMIT_SQRT_COEFF})`);
    check(TRAGEDY_POT_MARGIN === 0.5, `TRAGEDY_POT_MARGIN === 0.5 (факт ${TRAGEDY_POT_MARGIN})`);
    check(TRAGEDY_POT_MIN === 100, `TRAGEDY_POT_MIN === 100 (факт ${TRAGEDY_POT_MIN})`);

    // 5. Статическая проверка исходников.
    staticScan();

    // 6. Реальный матч без override и без PARTY_GAME_SIM.
    delete process.env.PARTY_GAME_SIM;
    productionMatch();
  } finally {
    setPotParamsForSim(null);
    if (savedSim === undefined) delete process.env.PARTY_GAME_SIM;
    else process.env.PARTY_GAME_SIM = savedSim;
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
  }

  if (failures.length > 0) {
    console.error(`SIM ISOLATION FAILED: ${failures.length} проверок`);
    process.exit(1);
  }
  console.log('SIM ISOLATION PASSED');
}

main();
