// Переснимает replay-фикстуры, чей stateHash разошёлся после правок механики
// (balance-rules: betrayerCount в PD-state, tie-флаг majority у фокальных).
// Запуск: node orchestration/lib/check.mjs tests/replay/refresh-stale-fixtures.ts
// Идемпотентен: фикстуры, чей replay сходится, не трогает. Сценарий не
// меняется: bot-match-seed<N> переснимается тем же генератором на том же
// SERVER_SEED, bot-match-8bots — тем же бот-матчем (ТВ + 8 ботов, duration 10).
// host-drop/player-drop переснимаются их собственными сценариями
// (tests/host-reconnect, tests/player-reconnect) через SAVE_FIXTURE: сценарий
// и SERVER_SEED не меняются, обновляется только записанный лог.
// Один прогон ограничен бюджетом времени (6 мин): check.mjs убивает проверку
// через 8 мин, а переснятие всех фикстур подряд длится дольше. Если бюджет
// исчерпан — печатает REFRESH PARTIAL и завершается; запусти ещё раз, пока
// не будет "all N fixtures fresh" / REFRESH STALE FIXTURES PASSED.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES_DIR = path.join(ROOT, 'docs/replays');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');

function replayOk(file: string): boolean {
  const run = spawnSync(TSX, ['server/src/replay/cli.ts', file], { cwd: ROOT, encoding: 'utf8' });
  let parsed: { ok?: boolean } = {};
  try {
    parsed = JSON.parse((run.stdout ?? '').trim().split('\n').pop() ?? '');
  } catch {
    // не JSON — считаем расхождением
  }
  return run.status === 0 && parsed.ok === true;
}

function rerecord(fixture: string): void {
  const seedMatch = /^bot-match-seed(\d+)\.json$/.exec(fixture);
  let script: string;
  let env: Record<string, string>;
  if (seedMatch) {
    script = 'tests/bots/record-seeded-match.ts';
    env = { SERVER_SEED: seedMatch[1], FORCE_RECORD: '1' };
  } else if (fixture === 'bot-match-8bots.json') {
    script = 'tests/bots/bot-match.ts';
    env = { SAVE_FIXTURE: path.join('docs', 'replays', 'bot-match-8bots.json') };
  } else if (fixture === 'host-drop.json') {
    script = 'tests/host-reconnect/host-drop.ts';
    env = { SAVE_FIXTURE: path.join('docs', 'replays', 'host-drop.json') };
  } else if (fixture === 'player-drop.json') {
    script = 'tests/player-reconnect/player-drop.ts';
    env = { SAVE_FIXTURE: path.join('docs', 'replays', 'player-drop.json') };
  } else {
    console.error(`FAIL: ${fixture} разошёлся, но сценарий не переснимается этим инструментом`);
    process.exit(1);
  }
  console.log(`re-record: ${fixture} через ${script} (${JSON.stringify(env)})`);
  const run = spawnSync(TSX, [script], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  process.stdout.write(run.stdout ?? '');
  if (run.status !== 0) {
    process.stderr.write(run.stderr ?? '');
    console.error(`FAIL: переснятие ${fixture} не удалось`);
    process.exit(1);
  }
}

const fixtures = fs.existsSync(FIXTURES_DIR)
  ? fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json')).sort()
  : [];
const stale = fixtures.filter((f) => !replayOk(path.join(FIXTURES_DIR, f)));
if (stale.length === 0) {
  console.log(`all ${fixtures.length} fixtures fresh`);
  process.exit(0);
}
const BUDGET_MS = 6 * 60_000;
const startedAt = Date.now();
let done = 0;
for (const fixture of stale) {
  if (done > 0 && Date.now() - startedAt > BUDGET_MS) {
    console.log(
      `REFRESH PARTIAL: бюджет ${BUDGET_MS}ms исчерпан, переснято ${done}/${stale.length}; ` +
        `остались: ${stale.slice(done).join(', ')} — запусти ещё раз`,
    );
    process.exit(0);
  }
  rerecord(fixture);
  if (!replayOk(path.join(FIXTURES_DIR, fixture))) {
    console.error(`FAIL: ${fixture} после переснятия replay всё ещё не сходится`);
    process.exit(1);
  }
  console.log(`ok: ${fixture} переснят, replay сходится`);
  done += 1;
}
console.log('REFRESH STALE FIXTURES PASSED');
process.exit(0);
