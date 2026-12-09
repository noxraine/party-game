// Grace-закрытие комнаты без ведущего: in-process на виртуальных часах
// (как server/src/replay/replay.ts). Ведущий отключается и не возвращается:
// до истечения grace комната жива и таймеры фаз не срабатывают, после —
// комната закрыта, reclaim отклонён, записанный replay-лог совпадает по хешу.
// Запуск: node orchestration/lib/check.mjs tests/host-reconnect/grace.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dispatch, disconnect, type Conn, type Transport } from '../../server/src/commands';
import { getRoom, initRooms } from '../../server/src/rooms';
import { createVirtualClock, graceTimerKey, setClock } from '../../server/src/runtime';
import * as recorder from '../../server/src/replay/recorder';
import { replayLog } from '../../server/src/replay/replay';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`ok: ${msg}`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gurt-grace-'));
process.env.REPLAY_RECORD_DIR = dir;

const seqs = new Map<string, number>();
const closedRooms: string[] = [];
initRooms({
  onChange: (r) => seqs.set(r.code, (seqs.get(r.code) ?? 0) + 1),
  onClosed: (code) => closedRooms.push(code),
});
recorder.initRecorder({ getSeq: (code) => seqs.get(code) ?? 0 });

const transport: Transport = { join() {}, leave() {}, sendFullState() {} };
const clock = createVirtualClock(5_000_000);
setClock(clock);

const CODE = '920001';
const TOKEN = 'ef'.repeat(16);
const GRACE_MS = 8000;

const host: Conn = { id: 'grace-host' };
const created = dispatch(host, 'room:create', { duration: 10 }, transport, {
  forceRoom: { code: CODE, seed: 42, hostToken: TOKEN, hostGraceMs: GRACE_MS },
});
assert(created.ok && created.hostToken === TOKEN, 'комната создана с заданным токеном и grace');
const player: Conn = { id: 'grace-p1' };
dispatch(player, 'room:join', { code: CODE, name: 'Бот' }, transport);
// MIN_PLAYERS=2 (t66u): с одним игроком старт отклонён, ГПСЧ не потреблён.
const solo = dispatch(host, 'game:start', undefined, transport);
assert(solo.ok === false && solo.error === 'Нужно минимум 2 игрока', 'старт с 1 игроком отклонён');
const player2: Conn = { id: 'grace-p2' };
dispatch(player2, 'room:join', { code: CODE, name: 'Бот2' }, transport);
const started = dispatch(host, 'game:start', undefined, transport);
assert(started.ok, 'старт с 2 игроками принят');
assert(getRoom(CODE)?.game.phase === 'act1_focal', 'фаза act1_focal');

clock.advanceTo(clock.now() + 3000);
disconnect(host, transport);
const tDisconnect = clock.now();
const paused = getRoom(CODE);
assert(paused !== undefined && paused.hostConnected === false, 'ведущий отключён, комната жива');
assert(paused?.hostGraceEndsAt === tDisconnect + GRACE_MS, 'hostGraceEndsAt = момент отключения + grace');

// Ответы обоих во время паузы создают таймер досрочного раскрытия — он сразу на паузе.
const answer = dispatch(player, 'focal:answer', { answer: 'кот' }, transport);
assert(answer.ok, 'игрок может отвечать во время паузы');
const answer2 = dispatch(player2, 'focal:answer', { answer: 'кот' }, transport);
assert(answer2.ok, 'второй игрок может отвечать во время паузы');

// До истечения grace: комната жива, в очереди только grace-таймер,
// таймеры фазы (ответ 30с и досрочное раскрытие 2с) на паузе.
clock.advanceTo(tDisconnect + GRACE_MS - 1000);
assert(getRoom(CODE) !== undefined, 'до истечения grace комната жива');
assert(getRoom(CODE)?.game.phase === 'act1_focal', 'фаза не сменилась до истечения grace');
assert(clock.pendingCount() === 1, 'в очереди только grace-таймер (таймеры фаз на паузе)');

// Перематываем далеко за due таймера фазы и за due grace.
clock.advanceTo(tDisconnect + GRACE_MS + 30_000);
assert(getRoom(CODE)?.game.phase === 'act1_focal', 'таймер фазы НЕ сработал во время паузы');
assert(clock.fireNext(graceTimerKey(CODE)), 'grace-таймер сработал после истечения');
assert(getRoom(CODE) === undefined && closedRooms.includes(CODE), 'grace закрыл комнату без ведущего');
assert(clock.pendingCount() === 0, 'после закрытия таймеров не осталось');

const late = dispatch({ id: 'late-host' }, 'room:reclaim_host', { code: CODE, token: TOKEN }, transport);
assert(late.ok === false, 'reclaim после закрытия отклонён');

// Лог записан при grace-закрытии; replay даёт тот же final.stateHash.
const logPath = path.join(dir, `${CODE}.json`);
assert(fs.existsSync(logPath), 'replay-лог записан при grace-закрытии');
const log = JSON.parse(fs.readFileSync(logPath, 'utf8')) as recorder.ReplayFile;
assert(log.hostToken === TOKEN && log.hostGraceMs === GRACE_MS, 'заголовок лога: токен и grace');
assert(log.events.some((e) => e.kind === 'disconnect' && e.role === 'host'), 'отключение ведущего записано как disconnect');
assert(
  log.events.some((e) => e.kind === 'timer' && e.key === graceTimerKey(CODE)),
  'срабатывание grace записано с ключом таймера',
);

delete process.env.REPLAY_RECORD_DIR;
recorder.initRecorder({ getSeq: () => 0 });
const replay = replayLog(log);
assert(
  replay.stateHash === log.final?.stateHash,
  `replay закрытия по grace → тот же хеш (${replay.stateHash})`,
);

console.log('GRACE PASSED');
process.exit(0);
