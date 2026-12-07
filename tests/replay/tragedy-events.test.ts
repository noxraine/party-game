// Регрессия на новый поток финала (t40u): каждая replay-фикстура обязана
// содержать input-события tragedy:declare и tragedy:request и таймерное
// событие стадии reveal (reveal не пропускается досрочно — переход
// reveal → request всегда по таймеру). Проверяется по логу и replay:
// помощник прогоняет лог в свежем процессе и снимает стадию комнаты на
// момент срабатывания каждого таймера (до колбэка).
// Запуск: node orchestration/lib/check.mjs tests/replay/tragedy-events.test.ts
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES_DIR = path.join(ROOT, 'docs/replays');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const HELPER = 'tests/replay/replay-with-events.ts';

interface HelperOut {
  stateHash?: string;
  expected?: string;
  ok?: boolean;
  phase?: string;
  declareInputs?: number;
  requestInputs?: number;
  fires?: { key: string; phase: string | null; stage: string | null }[];
}

const fixtures = fs.existsSync(FIXTURES_DIR)
  ? fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json')).sort()
  : [];

if (fixtures.length === 0) {
  console.log('no fixtures yet');
  process.exit(0);
}

let failed = 0;
for (const fixture of fixtures) {
  const file = path.join(FIXTURES_DIR, fixture);
  const run = spawnSync(TSX, [HELPER, file], { cwd: ROOT, encoding: 'utf8' });
  const line = (run.stdout ?? '').trim().split('\n').pop() ?? '';
  let out: HelperOut = {};
  try {
    out = JSON.parse(line);
  } catch {
    // вывод не JSON — считаем падением
  }
  const problems: string[] = [];
  if (run.status !== 0 || out.ok !== true) {
    problems.push(`replay не сходится (hash ${out.stateHash}, expected ${out.expected})`);
  }
  if ((out.declareInputs ?? 0) === 0) problems.push('нет input-событий tragedy:declare');
  if ((out.requestInputs ?? 0) === 0) problems.push('нет input-событий tragedy:request');
  const revealFire = (out.fires ?? []).some(
    (f) => f.phase === 'act3_tragedy' && f.stage === 'reveal',
  );
  if (!revealFire) problems.push('нет таймерного события стадии reveal (reveal → request)');
  if (problems.length > 0) {
    failed += 1;
    console.error(`FAIL: ${fixture}: ${problems.join('; ')}`);
    console.error((run.stdout ?? '') + (run.stderr ?? ''));
  } else {
    console.log(
      `ok: ${fixture} declare=${out.declareInputs} request=${out.requestInputs} reveal-таймер есть, hash ${out.stateHash}`,
    );
  }
}

if (failed > 0) {
  console.error(`TRAGEDY EVENTS FAILED: ${failed}/${fixtures.length}`);
  process.exit(1);
}
console.log(`TRAGEDY EVENTS PASSED: ${fixtures.length}`);