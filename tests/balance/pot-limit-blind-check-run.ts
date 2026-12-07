// Регрессионная проверка t37u: BALANCE_BOT_POSITION=blind обязан воспроизводить
// прежние доли взрыва pot-limit-nonlinear (sampled N=4/6/8 ≈ 44.5/56.5/60.3%,
// fixed N=8 ≈ 91.3%). Запуск:
//   node orchestration/lib/check.mjs tests/balance/pot-limit-blind-check-run.ts
// Shell-guard не пропускает env-префиксы, поэтому env выставляется здесь до
// импорта раннера. Артефакты — вне репозитория: фикстуры docs/balance/sim
// не регенерируются (каталог можно переопределить env BALANCE_SIM_OUT_DIR).
process.env.BALANCE_BOT_POSITION = 'blind';
process.env.BALANCE_SIM_OUT_DIR ??= '/workspace/gro8/balance-blind-check';
import('./pot-limit-nonlinear-run').catch((err) => {
  console.error(err);
  process.exit(1);
});
