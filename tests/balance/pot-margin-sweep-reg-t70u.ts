// Короткий прогон временных эталонов t70u/t73u (n2910): продакшн-таблица
// potParamsForN против эталонов N=2/9/10 (pool9, n=1000, правило t39u).
// Обёртка только выставляет env и импортирует раннер — сетку и правило
// проверки не меняет. Артефакты — в /tmp, не в docs/balance.
// Запуск: node orchestration/lib/check.mjs tests/balance/pot-margin-sweep-reg-t70u.ts
process.env.SWEEP_NS = '2,9,10';
process.env.SWEEP_KS = '110,120';
process.env.SWEEP_MARGINS = '0.3,0.4,0.5';
process.env.SWEEP_MINS = '100';
process.env.BALANCE_SIM_OUT_DIR = '/tmp/n210-reg';
process.env.SWEEP_OUT_NAME = 'reg';
// tests компилируются как CJS: top-level await недоступен, раннер исполняет
// main() синхронно при импорте и сам делает process.exit(1) при провале.
import('./pot-margin-sweep-run').catch((err) => {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
});
