// t54u/t58u: короткий прогон раннера pot-margin-sweep-run с сеткой k×τ
// (SWEEP_KS). Обёртка выставляет env и импортирует раннер (шелл воркера не
// допускает env-префиксы перед командой); артефакты пишутся во временный
// каталог /tmp, не в репозиторий. Проверяет: id/колонку k/поле k только при
// SWEEP_KS, продакшн-кандидат (константы shared) в сетке, контроль клонирования
// с кандидатом k≠POT_LIMIT_SQRT_COEFF, регрессию t58u и списки n8Fit. Без
// SWEEP_KS раннер проверяется обычным прогоном pot-margin-sweep-run.ts.
// Запуск: node orchestration/lib/check.mjs tests/balance/k-tau-grid-smoke.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { POT_LIMIT_SQRT_COEFF, TRAGEDY_POT_MARGIN, TRAGEDY_POT_MIN } from '@party-game/shared';

interface Row {
  pool: string;
  group: string;
  candidate: string;
  margin: number;
  min: string;
  k?: number;
  explodeRate: number;
  ci95: [number, number];
  potAtLimitRate: number;
  potMean: number;
}

async function main(): Promise<void> {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'k-tau-smoke-'));
  // Альтернативный k (≠ продакшн) для проверки влияния k и клон-эквивалентности.
  const ALT_K = 70;
  const PROD_K = POT_LIMIT_SQRT_COEFF;
  const PROD_MARGIN = TRAGEDY_POT_MARGIN;
  const OTHER_MARGIN = 0.75;
  const ks = [ALT_K, PROD_K].sort((a, b) => a - b);
  const margins = [...new Set([PROD_MARGIN, OTHER_MARGIN])].sort((a, b) => a - b);
  process.env.SWEEP_KS = ks.join(',');
  process.env.SWEEP_MARGINS = margins.join(',');
  process.env.SWEEP_MINS = String(TRAGEDY_POT_MIN);
  process.env.SWEEP_OUT_NAME = 'k-tau-smoke';
  process.env.BALANCE_SIM_OUT_DIR = outDir;

  // Раннер исполняет main() синхронно при импорте; при провале регрессии или
  // контроля он сам завершает процесс с кодом 1.
  await import('./pot-margin-sweep-run');

  const json = JSON.parse(fs.readFileSync(path.join(outDir, 'k-tau-smoke.json'), 'utf8')) as {
    grid: { ks?: number[]; margins: number[]; mins: string[] };
    control: { comparisons: number; mismatches: number; ok: boolean };
    approvedRegression: { candidate: string; ok: boolean };
    n8Fit?: { criteria: string; ci: Record<string, string[]>; point: Record<string, string[]> };
    candidates: Row[];
  };
  const csv = fs.readFileSync(path.join(outDir, 'k-tau-smoke.csv'), 'utf8').trim().split('\n');

  const prodId = `k${PROD_K}_m${PROD_MARGIN.toFixed(2)}_min${TRAGEDY_POT_MIN}`;
  const idOf = (k: number, margin: number) => `k${k}_m${margin.toFixed(2)}_min${TRAGEDY_POT_MIN}`;

  // Сетка: 2 k × 2 τ × 1 P_min; продакшн-кандидат (константы shared) внутри.
  assert.deepEqual(json.grid.ks, ks, 'grid.ks должен отражать SWEEP_KS');
  assert.deepEqual(json.grid.margins, margins);
  assert.deepEqual(json.grid.mins, [String(TRAGEDY_POT_MIN)]);
  const expectedIds = ks.flatMap((k) => margins.map((m) => idOf(k, m)));
  const ids = [...new Set(json.candidates.map((c) => c.candidate))].sort();
  assert.deepEqual(ids, [...expectedIds].sort(), 'id кандидатов должен включать k');
  assert.ok(ids.includes(prodId), `продакшн-кандидат ${prodId} должен быть в сетке`);
  assert.equal(json.candidates.length, 2 * 4 * expectedIds.length, '2 пула × 4 группы × кандидаты');
  for (const row of json.candidates) {
    assert.ok(ks.includes(row.k!), `поле k у кандидата ${row.candidate}`);
    assert.equal(row.candidate, `k${row.k}_m${row.margin.toFixed(2)}_min${row.min}`);
  }

  // CSV: колонка k появляется только при SWEEP_KS, сразу после min.
  const header = csv[0].split(',');
  assert.equal(header[6], 'k', 'колонка k в CSV после min');
  assert.equal(csv.length, 1 + json.candidates.length);
  for (const line of csv.slice(1)) {
    const cells = line.split(',');
    assert.ok(ks.includes(Number(cells[6])), `k в строке CSV: ${line}`);
  }

  // Контроль клонирования: 5 сидов × 5 opening'ов × 8 кандидатов × 8 групп;
  // 8 = 6 базовых + 2 с k=ALT_K (клон-эквивалентность обязана проверять k≠PROD_K).
  assert.equal(json.control.ok, true);
  assert.equal(json.control.mismatches, 0);
  assert.equal(json.control.comparisons, 5 * 5 * 8 * 8, 'контроль должен включать кандидатов с k≠PROD_K');

  // Регрессия t58u работает при сетке с k: продакшн-кандидат найден и зелёный.
  assert.equal(json.approvedRegression.candidate, prodId);
  assert.equal(json.approvedRegression.ok, true);

  // n8Fit: два списка на пул; ci ⊆ point (ДИ внутри интервала ⇒ точка внутри);
  // у всех перечисленных кандидатов potAtLimitRate < 0.5 на sampled N=4/6/8.
  assert.ok(json.n8Fit, 'n8Fit должен быть в JSON при SWEEP_KS');
  const SAMPLED_GROUPS = ['sampled/N=4', 'sampled/N=6', 'sampled/N=8'];
  for (const pool of ['pool8', 'pool9']) {
    const ci = json.n8Fit.ci[pool];
    const point = json.n8Fit.point[pool];
    assert.ok(Array.isArray(ci) && Array.isArray(point), `списки n8Fit для ${pool}`);
    for (const id of ci) assert.ok(point.includes(id), `ci ⊆ point: ${pool} ${id}`);
    for (const id of point) {
      const rows = json.candidates.filter((r) => r.pool === pool && r.candidate === id);
      for (const g of SAMPLED_GROUPS) {
        const s = rows.find((r) => r.group === g);
        assert.ok(s, `нет строки ${pool}/${g}/${id}`);
        assert.ok(s.potAtLimitRate < 0.5, `potAtLimitRate >= 0.5 у ${pool}/${g}/${id}`);
      }
      const s8 = rows.find((r) => r.group === 'sampled/N=8')!;
      assert.ok(s8.explodeRate >= 0.5 && s8.explodeRate <= 0.7, `точка N=8 вне [0.5,0.7]: ${pool}/${id}`);
      if (ci.includes(id)) {
        assert.ok(s8.ci95[0] >= 0.5 && s8.ci95[1] <= 0.7, `ДИ N=8 вне [0.5,0.7]: ${pool}/${id}`);
      }
    }
  }

  // k реально влияет на лимит/метрики: пары ALT_K/PROD_K с одинаковыми τ/P_min
  // должны различаться хотя бы одной метрикой в каждой группе.
  for (const pool of ['pool8', 'pool9']) {
    for (const group of [...SAMPLED_GROUPS, 'fixed/N=8']) {
      for (const margin of margins) {
        const a = json.candidates.find((r) => r.pool === pool && r.group === group && r.candidate === idOf(ALT_K, margin));
        const b = json.candidates.find((r) => r.pool === pool && r.group === group && r.candidate === idOf(PROD_K, margin));
        assert.ok(a && b, `нет пары k${ALT_K}/k${PROD_K}: ${pool}/${group}/m=${margin}`);
        assert.ok(
          a.explodeRate !== b.explodeRate || a.potMean !== b.potMean || a.potAtLimitRate !== b.potAtLimitRate,
          `k не повлиял на метрики: ${pool}/${group}/m=${margin}`,
        );
      }
    }
  }

  console.log(`K-TAU GRID SMOKE DONE: ${ids.length} candidates, control ${json.control.comparisons} comparisons, artifacts in ${outDir}`);
}

main().catch((err) => {
  console.error('K-TAU GRID SMOKE FAILED');
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
