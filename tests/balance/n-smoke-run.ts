// Короткий проверочный прогон раннера котла на N=2,3,9,10 (t70u).
// Запуск: node orchestration/lib/check.mjs tests/balance/n-smoke-run.ts
// Артефакты — во временный каталог (в репозиторий не пишутся). Раннер читает
// env при импорте, поэтому переменные выставляются до динамического import.
import os from 'node:os';
import path from 'node:path';

process.env.SWEEP_NS = '2,3,9,10';
process.env.SWEEP_KS = '110';
process.env.SWEEP_MARGINS = '0.5';
process.env.SWEEP_MINS = '100';
process.env.SWEEP_OUT_NAME = 'n-smoke';
process.env.BALANCE_SIM_OUT_DIR = path.join(os.tmpdir(), 'n-smoke');

(async () => {
  await import('./pot-margin-sweep-run');
})().catch((err) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
