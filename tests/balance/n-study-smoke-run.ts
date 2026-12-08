// Короткий прогон исследования мини-игр N=2..10 с артефактами во временном
// каталоге (в репозиторий не пишутся; боевые артефакты генерирует оркестратор).
// Запуск: node orchestration/lib/check.mjs tests/balance/n-study-smoke-run.ts
import os from 'node:os';
import path from 'node:path';

process.env.BALANCE_SIM_OUT_DIR = path.join(os.tmpdir(), 'n-study');

(async () => {
  await import('./players-n-study-run');
})().catch((err) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
