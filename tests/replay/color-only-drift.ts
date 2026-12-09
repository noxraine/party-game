// Диагностика расхождения replay-фикстур после добавления Player.color (GRO-17):
// для каждой фикстуры replay на текущем коде, затем хеш состояния с вырезанным
// color у игроков. Если фикстура свежая — ok сразу; если хеш без color совпадает
// с эталоном в логе — расхождение ТОЛЬКО из-за поля color (сценарий/сиды те же),
// фикстуру можно переснять через refresh-stale-fixtures.ts. Любое другое
// расхождение — FAIL (это уже не легальное изменение хеша).
// Если рабочая фикстура отличается от HEAD (уже переснята), дополнительно
// проверяется HEAD-версия: её drift тоже обязан быть color-only — это
// доказательство легальности перезаписи эталона.
// Запуск: node orchestration/lib/check.mjs tests/replay/color-only-drift.ts
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashState } from '@party-game/shared';
import { replayLog } from '../../server/src/replay/replay';
import { getRoom } from '../../server/src/rooms';
import type { ReplayFile } from '../../server/src/replay/recorder';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES_DIR = path.join(ROOT, 'docs/replays');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const SELF = fileURLToPath(import.meta.url);

// Режим воркера: отдельный процесс на фикстуру — replayLog выставляет
// глобальные часы и initRooms, в одном процессе фикстуры мешали бы друг другу.
const fixtureArg = process.argv[2];
if (fixtureArg) {
  const raw = fixtureArg === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(fixtureArg, 'utf8');
  const log = JSON.parse(raw) as ReplayFile;
  const result = replayLog(log);
  const room = getRoom(log.code);
  if (!room) {
    console.log(JSON.stringify({ error: `комната ${log.code} закрыта к концу replay` }));
    process.exit(1);
  }
  const stripped = {
    ...room,
    players: room.players.map((p) => {
      const { color, ...rest } = p;
      void color;
      return rest;
    }),
  };
  console.log(
    JSON.stringify({
      replay: result.stateHash,
      withoutColor: hashState(stripped),
      expected: log.final?.stateHash ?? null,
    }),
  );
  process.exit(0);
}

const fixtures = fs.existsSync(FIXTURES_DIR)
  ? fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json')).sort()
  : [];
if (fixtures.length === 0) {
  console.log('no fixtures yet');
  process.exit(0);
}

interface WorkerOut {
  replay?: string;
  withoutColor?: string;
  expected?: string | null;
  error?: string;
}
function runWorker(file: string, input?: string): { ok: boolean; parsed: WorkerOut; out: string } {
  const run = spawnSync(TSX, [SELF, input === undefined ? file : '-'], {
    cwd: ROOT,
    encoding: 'utf8',
    ...(input === undefined ? {} : { input }),
  });
  const line = (run.stdout ?? '').trim().split('\n').pop() ?? '';
  let parsed: WorkerOut = {};
  try {
    parsed = JSON.parse(line);
  } catch {
    // не JSON — падение воркера
  }
  return {
    ok: run.status === 0 && Boolean(parsed.replay),
    parsed,
    out: (run.stdout ?? '') + (run.stderr ?? ''),
  };
}

// verdict: 'fresh' | 'color-only' | 'fail'
function classify(label: string, r: { ok: boolean; parsed: WorkerOut; out: string }): string {
  if (!r.ok) {
    console.error(`FAIL: ${label} — воркер упал`);
    console.error(r.out);
    return 'fail';
  }
  const { replay, withoutColor, expected } = r.parsed;
  if (replay === expected) {
    console.log(`ok: ${label} свежая, replay hash ${replay}`);
    return 'fresh';
  }
  if (withoutColor === expected) {
    console.log(
      `ok: ${label} расхождение ТОЛЬКО из-за color: expected=${expected}, ` +
        `replay=${replay}, hash без color=${withoutColor} (совпал с эталоном)`,
    );
    return 'color-only';
  }
  console.error(
    `FAIL: ${label} расхождение НЕ только из-за color: expected=${expected}, ` +
      `replay=${replay}, без color=${withoutColor}`,
  );
  return 'fail';
}

let failed = 0;
let colorOnly = 0;
for (const fixture of fixtures) {
  const file = path.join(FIXTURES_DIR, fixture);
  const verdict = classify(fixture, runWorker(file));
  if (verdict === 'fail') failed += 1;
  if (verdict === 'color-only') colorOnly += 1;

  // Фикстура уже переснята (рабочая копия ≠ HEAD)? Докажи, что drift
  // HEAD-версии на текущем коде — тоже только color.
  const head = spawnSync('git', ['show', `HEAD:docs/replays/${fixture}`], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (head.status !== 0) continue; // новая фикстура, в HEAD её нет
  const current = fs.readFileSync(file, 'utf8');
  if (head.stdout === current) continue;
  const headVerdict = classify(`${fixture} (HEAD-версия)`, runWorker(file, head.stdout));
  if (headVerdict === 'fail') failed += 1;
  if (headVerdict === 'color-only') colorOnly += 1;
}

if (failed > 0) {
  console.error(`COLOR-ONLY DRIFT CHECK FAILED: ${failed}/${fixtures.length}`);
  process.exit(1);
}
console.log(
  `COLOR-ONLY DRIFT CHECK PASSED: ${fixtures.length} фикстур, из них color-only drift: ${colorOnly}`,
);