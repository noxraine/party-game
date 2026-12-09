// Проверка байт-стабильности раннера котла без SWEEP_NS/SWEEP_KS (t70u).
// Запуск: node orchestration/lib/check.mjs tests/balance/pot-prod-byte-check-run.ts
// Полный прогон сетки слишком долгий для короткой проверки, поэтому здесь
// прогоняется только продакшн-кандидат на прежних sampled N=4/6/8 (сетка
// SWEEP_MARGINS=0.5 SWEEP_MINS=100 совпадает с продакшн-точкой), и его строки
// сверяются с эталонным docs/balance/sim/pot-margin-sweep.json. Матчи и сиды
// те же, что в полном прогоне, поэтому строки продакшн-кандидата обязаны
// совпасть байт-в-байт. Расхождение = регрессия раннера, exit 1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TMP = path.join(os.tmpdir(), 'pot-prod-byte-check');

delete process.env.SWEEP_NS;
delete process.env.SWEEP_KS;
process.env.SWEEP_MARGINS = '0.5';
process.env.SWEEP_MINS = '100';
process.env.SWEEP_OUT_NAME = 'pot-prod-byte-check';
process.env.BALANCE_SIM_OUT_DIR = TMP;

(async () => {
  await import('./pot-margin-sweep-run');

  const fresh = JSON.parse(fs.readFileSync(path.join(TMP, 'pot-prod-byte-check.json'), 'utf8'));
  const ref = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'balance', 'sim', 'pot-margin-sweep.json'), 'utf8'));

  const mismatches: string[] = [];
  if (JSON.stringify(fresh.designRanges) !== JSON.stringify(ref.designRanges)) {
    mismatches.push(`designRanges: ${JSON.stringify(fresh.designRanges)} != ${JSON.stringify(ref.designRanges)}`);
  }
  const refRows = new Map<string, unknown>(
    ref.candidates.map((r: { pool: string; group: string; candidate: string }) => [`${r.pool}|${r.group}|${r.candidate}`, r]),
  );
  for (const row of fresh.candidates) {
    const key = `${row.pool}|${row.group}|${row.candidate}`;
    const refRow = refRows.get(key);
    if (refRow === undefined) {
      mismatches.push(`нет эталонной строки ${key}`);
    } else if (JSON.stringify(row) !== JSON.stringify(refRow)) {
      mismatches.push(`строка ${key} изменилась:\n  fresh=${JSON.stringify(row)}\n  ref  =${JSON.stringify(refRow)}`);
    }
  }
  if (mismatches.length > 0) {
    console.error('POT PROD BYTE CHECK FAILED: продакшн-кандидат без env изменился относительно эталона');
    for (const m of mismatches.slice(0, 5)) console.error(`  ${m}`);
    process.exit(1);
  }
  console.log(`POT PROD BYTE CHECK PASSED: ${fresh.candidates.length} строк продакшн-кандидата совпали с эталоном`);
})().catch((err) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
