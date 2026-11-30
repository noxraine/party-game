import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES_DIR = path.join(ROOT, 'docs/replays');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');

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
  const run = spawnSync(TSX, ['server/src/replay/cli.ts', file], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const line = (run.stdout ?? '').trim().split('\n').pop() ?? '';
  let parsed: { stateHash?: string; expected?: string; ok?: boolean } = {};
  try {
    parsed = JSON.parse(line);
  } catch {
    // вывод не JSON — считаем падением
  }
  if (run.status === 0 && parsed.ok === true && parsed.stateHash === parsed.expected) {
    console.log(`ok: ${fixture} replay hash ${parsed.stateHash}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${fixture} replay не совпал`);
    console.error((run.stdout ?? '') + (run.stderr ?? ''));
  }
}

if (failed > 0) {
  console.error(`REPLAY FIXTURES FAILED: ${failed}/${fixtures.length}`);
  process.exit(1);
}
console.log(`REPLAY FIXTURES PASSED: ${fixtures.length}`);
