// Помощник для tests/replay/tragedy-events.test.ts: воспроизводит ОДИН лог
// в свежем процессе (модули игр хранят состояние в памяти) и печатает JSON:
// хеш replay + сработавшие таймеры с фазой/стадией на момент срабатывания
// (до колбэка) + счётчики input-событий трагедии из самого лога.
// Запуск: node_modules/.bin/tsx tests/replay/replay-with-events.ts <file.json>
import fs from 'node:fs';
import { replayLog } from '../../server/src/replay/replay';
import type { ReplayFile } from '../../server/src/replay/recorder';
import { getRoom } from '../../server/src/rooms';
import { setTimerLogWriter } from '../../server/src/runtime';

const file = process.argv[2];
if (!file) {
  console.error('usage: tsx tests/replay/replay-with-events.ts <file.json>');
  process.exit(2);
}

const log = JSON.parse(fs.readFileSync(file, 'utf8')) as ReplayFile;

interface TimerFire {
  key: string;
  phase: string | null;
  stage: string | null;
}
const fires: TimerFire[] = [];
// logTimer вызывается синхронно ДО колбэка таймера: состояние комнаты здесь —
// до перехода фазы/стадии, который этот таймер выполняет.
setTimerLogWriter((line) => {
  let e: { event?: string; timer?: string; room?: string; phase?: string | null };
  try {
    e = JSON.parse(line);
  } catch {
    return;
  }
  if (e.event !== 'fire' || !e.timer) return;
  const room = e.room ? getRoom(e.room) : undefined;
  fires.push({
    key: e.timer,
    phase: e.phase ?? null,
    stage: room?.game.tragedy?.stage ?? null,
  });
});

let declareInputs = 0;
let requestInputs = 0;
for (const event of log.events) {
  if (event.kind !== 'input') continue;
  if (event.event === 'tragedy:declare') declareInputs += 1;
  if (event.event === 'tragedy:request') requestInputs += 1;
}

try {
  const result = replayLog(log);
  const expected = log.final?.stateHash ?? null;
  console.log(
    JSON.stringify({
      stateHash: result.stateHash,
      expected,
      ok: expected !== null && result.stateHash === expected,
      phase: result.phase,
      declareInputs,
      requestInputs,
      fires,
    }),
  );
  process.exit(0);
} catch (err) {
  console.error(`replay failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}