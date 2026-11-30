// Бенчмарк hashState: 8 строк по 100 000 символов, 20 прогонов, среднее < 40 мс.
// Плюс проверки: формат 16 hex, детерминизм, чувствительность к одному символу,
// независимость от порядка ключей.
import { performance } from 'node:perf_hooks';
import { hashState } from '@party-game/shared';

const assert = (cond, msg) => {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    console.error('HASH BENCH FAILED');
    process.exit(1);
  }
  console.log(`ok: ${msg}`);
};

const big = {};
for (let i = 0; i < 8; i++) {
  big[`drawing${i}`] = String.fromCharCode(97 + i).repeat(100_000);
}

const RUNS = 20;
const times = [];
const hashes = [];
for (let r = 0; r < RUNS; r++) {
  const t0 = performance.now();
  hashes.push(hashState(big));
  const ms = performance.now() - t0;
  times.push(ms);
  console.log(`run ${String(r + 1).padStart(2)}: ${ms.toFixed(2)} ms`);
}
const avg = times.reduce((s, t) => s + t, 0) / RUNS;
console.log(`average: ${avg.toFixed(2)} ms over ${RUNS} runs (8 x 100000 chars)`);

const first = hashes[0];
assert(/^[0-9a-f]{16}$/.test(first), `хеш — 16 hex-символов (${first})`);
assert(hashes.every((h) => h === first), 'одинаковый вход → одинаковый хеш во всех 20 прогонах');
assert(hashState(big) === first, 'повторный вызов детерминирован');

const mutated = { ...big, drawing0: `${big.drawing0.slice(0, 50_000)}Z${big.drawing0.slice(50_001)}` };
assert(hashState(mutated) !== first, 'изменение одного символа → другой хеш');

const reordered = {};
for (const key of Object.keys(big).reverse()) reordered[key] = big[key];
assert(hashState(reordered) === first, 'порядок ключей не влияет на хеш');

assert(avg < 40, `среднее время ${avg.toFixed(2)} мс < 40 мс`);

console.log('HASH BENCH PASSED');
process.exit(0);
