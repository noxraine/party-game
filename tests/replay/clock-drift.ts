// Диагностика находки: replay не воспроизводит final.stateHash, потому что
// рекордер фиксирует время события отдельно от чтений getClock().now() внутри
// игровой логики (recordInput в commands.ts и timerFiredHook в runtime.ts).
// В live-процессе два чтения Date.now() могут разойтись на 1мс; в replay все
// чтения возвращают ровно записанное t. Тест ловит расхождение in-process и
// подтверждает несовпадение хеша через CLI. Должен проходить после починки
// атомарности часов (фиксация времени на время dispatch/срабатывания таймера).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatch, type Conn, type Transport } from '../../server/src/commands';
import { getRoom, initRooms } from '../../server/src/rooms';
import * as recorder from '../../server/src/replay/recorder';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gurt-drift-'));
process.env.REPLAY_RECORD_DIR = dir;

initRooms({ onChange: () => {}, onClosed: () => {} });
recorder.initRecorder({ getSeq: () => 0 });

const transport: Transport = { join: () => {}, leave: () => {}, sendFullState: () => {} };
const host: Conn = { id: 'drift-host' };
dispatch(host, 'room:create', { duration: 10 }, transport, {
  forceRoom: { code: 'DRFT', seed: 7 },
});
const p1: Conn = { id: 'drift-p1' };
const p2: Conn = { id: 'drift-p2' };
dispatch(p1, 'room:join', { code: 'DRFT', name: 'P1' }, transport);
dispatch(p2, 'room:join', { code: 'DRFT', name: 'P2' }, transport);
dispatch(host, 'game:start', undefined, transport);

// p2 не отвечает — досрочного раскрытия нет, фаза act1_focal живёт 30с.
// Каждый focal:answer обновляет game.serverTime; сравниваем его с временем,
// записанным рекордером для этого же input-события.
let driftCount = 0;
let first: { eventT: number; serverTime: number } | null = null;
let dispatches = 0;
const startedAt = Date.now();
while (Date.now() - startedAt < 5000 && getRoom('DRFT')?.game.phase === 'act1_focal') {
  dispatch(p1, 'focal:answer', { answer: 'кот' }, transport);
  dispatches += 1;
  const room = getRoom('DRFT');
  const snap = recorder.snapshot('DRFT');
  if (!room || !snap) break;
  const last = snap.events[snap.events.length - 1];
  if (last && last.kind === 'input' && room.game.serverTime !== last.t) {
    driftCount += 1;
    if (!first) first = { eventT: last.t, serverTime: room.game.serverTime };
  }
}
console.log(`dispatches: ${dispatches}, drift events: ${driftCount}`);
if (first) {
  console.log(
    `drift example: input.t=${first.eventT} state.serverTime=${first.serverTime} delta=${first.serverTime - first.eventT}ms`,
  );
}

// Явный уход ведущего закрывает комнату и фиксирует лог (disconnect ведущего
// теперь лишь ставит комнату на паузу и лог не пишет).
dispatch(host, 'room:leave', undefined, transport);
const logPath = path.join(dir, 'DRFT.json');
if (!fs.existsSync(logPath)) {
  console.error('FAIL: рекордер не записал лог');
  process.exit(1);
}
const cli = spawnSync(TSX, ['server/src/replay/cli.ts', logPath], {
  cwd: ROOT,
  encoding: 'utf8',
});
console.log((cli.stdout ?? '').trim());
if (cli.stderr) console.error(cli.stderr.trim());
let replayOk = false;
try {
  replayOk = JSON.parse((cli.stdout ?? '').trim().split('\n').pop() ?? '').ok === true;
} catch {
  replayOk = false;
}

if (driftCount > 0 || !replayOk) {
  console.error(
    'CLOCK DRIFT CONFIRMED: время события в логе расходится с временем, ' +
      'которым игровая логика штампует состояние; replay-хеш не совпадает. ' +
      'Чинить: server/src/runtime.ts (realClock: Date.now() в хуке и в fn), ' +
      'server/src/commands.ts (recordInput до чтений часов в обработчиках).',
  );
  process.exit(1);
}
console.log('no clock drift detected');
