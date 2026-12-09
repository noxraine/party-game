// Прогон обязательных раннеров баланса (run.ts + pot-limit-nonlinear-run.ts,
// режим ботов aware по умолчанию) с артефактами вне репозитория: фикстуры
// docs/balance/sim не регенерируются. pot-limit-nonlinear-run.ts с t40u —
// справочный режим (старая механика сумма vs L0, эталоны пересчитаны при
// k=110/τ=0.5, t58u, без падения; исторические t39u при k=85/τ=0.75 — в
// комментарии раннера); актуальный подбор котла — pot-margin-sweep-run.ts. Запуск:
//   node orchestration/lib/check.mjs tests/balance/balance-aware-check-run.ts
// Shell-guard не пропускает env-префиксы, поэтому env выставляется здесь до
// импорта раннеров (каталог можно переопределить env BALANCE_SIM_OUT_DIR).
process.env.BALANCE_BOT_POSITION = 'aware';
process.env.BALANCE_SIM_OUT_DIR ??= '/workspace/gro8/balance-aware-check';
import('./run')
  .then(() => import('./pot-limit-nonlinear-run'))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
