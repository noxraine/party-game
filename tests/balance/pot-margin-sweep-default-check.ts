// n210: без env (SWEEP_*) раннер pot-margin-sweep должен давать прежние
// артефакты байт-в-байт. Обёртка снимает байты docs/balance/sim/
// pot-margin-sweep.{csv,json} до прогона и сравнивает после (раннер сам
// сохраняет elapsedMs, если остальное содержимое JSON совпало).
// Запуск: node orchestration/lib/check.mjs tests/balance/pot-margin-sweep-default-check.ts
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(process.cwd(), 'docs', 'balance', 'sim');
const csvPath = path.join(dir, 'pot-margin-sweep.csv');
const jsonPath = path.join(dir, 'pot-margin-sweep.json');
if (!fs.existsSync(csvPath) || !fs.existsSync(jsonPath)) {
  console.error('FAIL: нет прежних артефактов pot-margin-sweep.{csv,json} для сравнения');
  process.exit(1);
}
const beforeCsv = fs.readFileSync(csvPath);
const beforeJson = fs.readFileSync(jsonPath);
// tests компилируются как CJS: top-level await недоступен. Раннер исполняет
// main() синхронно при импорте и сам делает process.exit(1) при провале.
import('./pot-margin-sweep-run')
  .then(() => {
    if (!beforeCsv.equals(fs.readFileSync(csvPath))) {
      console.error('FAIL: pot-margin-sweep.csv изменился без env (должен быть байт-в-байт)');
      process.exit(1);
    }
    if (!beforeJson.equals(fs.readFileSync(jsonPath))) {
      console.error('FAIL: pot-margin-sweep.json изменился без env (должен быть байт-в-байт)');
      process.exit(1);
    }
    console.log('DEFAULT SWEEP ARTIFACTS BYTE-IDENTICAL (csv + json)');
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.stack : err);
    process.exit(1);
  });
