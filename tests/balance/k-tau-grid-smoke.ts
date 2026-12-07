// t54u: короткий прогон раннера pot-margin-sweep-run с сеткой k×τ (SWEEP_KS).
// Обёртка выставляет env и импортирует раннер (шелл воркера не допускает
// env-префиксы перед командой); артефакты пишутся во временный каталог /tmp,
// не в репозиторий. Проверяет: id/колонку k/поле k только при SWEEP_KS,
// продакшн-кандидат k85 в сетке, контроль клонирования с кандидатом k≠85,
// регрессию t52u и списки n8Fit. Без SWEEP_KS раннер проверяется обычным
// прогоном tests/balance/pot-margin-sweep-run.ts (артефакты байт-в-байт).
// Запуск: node orchestration/lib/check.mjs tests/balance/k-tau-grid-smoke.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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
  process.env.SWEEP_KS = '70,85';
  process.env.SWEEP_MARGINS = '0.5,0.75';
  process.env.SWEEP_MINS = '100';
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

  // Сетка: 2 k × 2 τ × 1 P_min; продакшн-кандидат (k85, τ=0.75, min=100) внутри.
  assert.deepEqual(json.grid.ks, [70, 85], 'grid.ks должен отражать SWEEP_KS');
  assert.deepEqual(json.grid.margins, [0.5, 0.75]);
  assert.deepEqual(json.grid.mins, ['100']);
  const expectedIds = ['k70_m0.50_min100', 'k70_m0.75_min100', 'k85_m0.50_min100', 'k85_m0.75_min100'];
  const ids = [...new Set(json.candidates.map((c) => c.candidate))].sort();
  assert.deepEqual(ids, [...expectedIds].sort(), 'id кандидатов должен включать k');
  assert.equal(json.candidates.length, 2 * 4 * expectedIds.length, '2 пула × 4 группы × 4 кандидата');
  for (const row of json.candidates) {
    assert.ok(row.k === 70 || row.k === 85, `поле k у кандидата ${row.candidate}`);
    assert.equal(row.candidate, `k${row.k}_m${row.margin.toFixed(2)}_min${row.min}`);
  }

  // CSV: колонка k появляется только при SWEEP_KS, сразу после min.
  const header = csv[0].split(',');
  assert.equal(header[6], 'k', 'колонка k в CSV после min');
  assert.equal(csv.length, 1 + json.candidates.length);
  for (const line of csv.slice(1)) {
    const cells = line.split(',');
    assert.ok(cells[6] === '70' || cells[6] === '85', `k в строке CSV: ${line}`);
  }

  // Контроль клонирования: 5 сидов × 5 opening'ов × 8 кандидатов × 8 групп;
  // 8 = 6 базовых + 2 с k=70 (клон-эквивалентность обязана проверять k≠85).
  assert.equal(json.control.ok, true);
  assert.equal(json.control.mismatches, 0);
  assert.equal(json.control.comparisons, 5 * 5 * 8 * 8, 'контроль должен включать кандидатов с k≠85');

  // Регрессия t52u работает при сетке с k: продакшн-кандидат найден и зелёный.
  assert.equal(json.approvedRegression.candidate, 'k85_m0.75_min100');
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

  // k реально влияет на лимит/метрики: пары k70/k85 с одинаковыми τ/P_min
  // должны различаться хотя бы одной метрикой в каждой группе.
  for (const pool of ['pool8', 'pool9']) {
    for (const group of [...SAMPLED_GROUPS, 'fixed/N=8']) {
      for (const margin of [0.5, 0.75]) {
        const id = (k: number) => `k${k}_m${margin.toFixed(2)}_min100`;
        const a = json.candidates.find((r) => r.pool === pool && r.group === group && r.candidate === id(70));
        const b = json.candidates.find((r) => r.pool === pool && r.group === group && r.candidate === id(85));
        assert.ok(a && b, `нет пары k70/k85: ${pool}/${group}/m=${margin}`);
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
