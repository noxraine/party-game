// Проверка возврата ведущего: отключение ТВ не закрывает комнату, таймеры на
// паузе, reclaim по секретному токену, grace закрывает комнату без ведущего.
// Часть 1 — через сокеты на SMOKE_URL; часть 2 — in-process на виртуальных
// часах (короткий grace + детерминизм replay для disconnect/reclaim/grace).
// Запуск: node orchestration/lib/check.mjs server/scripts/check-host-reconnect.mjs
import fs from 'node:fs';
import path from 'node:path';
import { io } from 'socket.io-client';
import { dispatch, disconnect } from '../src/commands.ts';
import { getRoom, initRooms } from '../src/rooms.ts';
import { createVirtualClock, setClock } from '../src/runtime.ts';
import * as recorder from '../src/replay/recorder.ts';
import { replayLog } from '../src/replay/replay.ts';

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
const DIR = process.env.REPLAY_RECORD_DIR;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};
const connect = async () => {
  const s = io(URL, { transports: ['websocket'] });
  await new Promise((r) => s.on('connect', r));
  return s;
};
const emit = (s, event, ...args) => new Promise((r) => s.emit(event, ...args, r));

assert(DIR, 'REPLAY_RECORD_DIR задан в окружении');

// ===== часть 1: живые сокеты =====
const seenStates = [];
const watch = (s) => {
  s.on('room:state', (state, meta) => seenStates.push({ state, meta }));
};

const host = await connect();
watch(host);
let hostState = null;
host.on('room:state', (s) => (hostState = s));
const created = await emit(host, 'room:create', { duration: 10 });
assert(created.ok, `комната ${created.code} создана`);
assert(
  typeof created.hostToken === 'string' && /^[0-9a-f]{32}$/.test(created.hostToken),
  'ack room:create содержит hostToken (32 hex)',
);
const token = created.hostToken;

const p1 = await connect();
watch(p1);
let p1State = null;
let p1LastSeq = null;
let p1SeqMonotonic = true;
p1.on('room:state', (s, meta) => {
  if (p1LastSeq !== null && meta.seq !== p1LastSeq + 1) p1SeqMonotonic = false;
  p1LastSeq = meta.seq;
  p1State = s;
});
const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
assert(j1.ok, 'игрок вошёл');
const p2 = await connect();
const j2 = await emit(p2, 'room:join', { code: created.code, name: 'Ёж' });
assert(j2.ok, 'второй игрок вошёл (MIN_PLAYERS=2)');

await emit(host, 'game:start');
await wait(150);
assert(p1State.game.phase === 'act1_focal', 'раунд 1: фокальные точки');

host.disconnect();
await wait(300);
assert(p1State.hostConnected === false, 'hostConnected=false у игрока после отключения ТВ');
assert(
  typeof p1State.hostGraceEndsAt === 'number' && p1State.hostGraceEndsAt > Date.now(),
  'hostGraceEndsAt в будущем (комната ждёт ведущего)',
);

// Ответ во время паузы создаёт таймер досрочного раскрытия — он сразу на паузе.
const answer = await emit(p1, 'focal:answer', { answer: 'ёлка' });
assert(answer.ok, 'комната жива: игрок может отвечать без ведущего');
// Отвечают оба: таймер досрочного раскрытия создаётся и сразу встаёт на паузу.
assert((await emit(p2, 'focal:answer', { answer: 'ёлка' })).ok, 'второй игрок ответил без ведущего');
await wait(100);
const endsAtPaused = p1State.game.timerEndsAt;
assert(p1State.game.phase === 'act1_focal', 'досрочное раскрытие ещё не сработало');
await wait(2400);
assert(
  p1State.game.phase === 'act1_focal' && p1State.game.timerEndsAt === endsAtPaused,
  'таймер фазы НЕ истёк во время паузы (остаток заморожен)',
);

const stray = await connect();
watch(stray);
const wrongToken = await emit(stray, 'room:reclaim_host', { code: created.code, token: '0'.repeat(32) });
assert(wrongToken.ok === false, 'неверный токен отклонён');
const noToken = await emit(p1, 'room:reclaim_host', { code: created.code, token: '' });
assert(noToken.ok === false, 'игрок без токена не стал ведущим');
const wrongRoom = await emit(stray, 'room:reclaim_host', { code: `${created.code}0`, token });
assert(wrongRoom.ok === false, 'верный токен + несуществующая комната отклонены');
assert(p1State.hostConnected === false, 'отказы не изменили состояние комнаты');

const host2 = await connect();
const host2States = [];
host2.on('room:state', (state, meta) => {
  seenStates.push({ state, meta });
  host2States.push({ state, meta });
});
const reclaim = await emit(host2, 'room:reclaim_host', { code: created.code, token });
assert(reclaim.ok, 'верный токен восстановил ведущего');
await wait(200);
assert(host2States.some(({ meta }) => meta.full), 'новый ТВ получил полное состояние (full=true)');
const last = host2States[host2States.length - 1];
assert(
  last.state.hostConnected === true && last.state.hostGraceEndsAt === null,
  'hostConnected=true, grace снят',
);
assert(last.state.hostId === host2.id, 'hostId обновлён на новый сокет');
assert(last.state.game.phase === 'act1_focal', 'фаза сохранена при возврате');
const endsAtAfter = last.state.game.timerEndsAt;
assert(endsAtAfter > Date.now() + 1000, 'timerEndsAt сдвинут в будущее после возврата');
assert(endsAtAfter - endsAtPaused >= 2000, 'сдвиг не меньше длительности паузы');
assert(
  host2States.every(({ meta }, i) => i === 0 || meta.seq >= host2States[i - 1].meta.seq),
  'seq у нового ТВ монотонен',
);
assert(p1SeqMonotonic, 'seq у игрока монотонен через паузу и возврат');

await wait(2500);
assert(p1State.game.phase === 'reveal', 'возобновлённый таймер сработал после возврата');

assert(
  seenStates.every(({ state, meta }) => !JSON.stringify(state).includes(token) && !JSON.stringify(meta).includes(token)),
  'ни одно room:state не содержит hostToken',
);

let closed = false;
p1.on('room:closed', () => (closed = true));
host2.emit('room:leave');
await wait(400);
assert(closed, 'явный уход ведущего закрыл комнату');

const liveLog = JSON.parse(fs.readFileSync(path.join(DIR, `${created.code}.json`), 'utf8'));
assert(liveLog.hostToken === token, 'токен записан в заголовок лога');
assert(
  liveLog.events.some((e) => e.kind === 'disconnect' && e.role === 'host'),
  'отключение ведущего записано как disconnect',
);
assert(
  liveLog.events.some((e) => e.kind === 'input' && e.event === 'room:reclaim_host'),
  'reclaim записан как input room:reclaim_host',
);
stray.disconnect();
p1.disconnect();
p2.disconnect();
host2.disconnect();

// ===== часть 2: in-process, виртуальные часы =====
const seqs = new Map();
const closedRooms = [];
const initHarness = () =>
  initRooms({
    onChange: (r) => seqs.set(r.code, (seqs.get(r.code) ?? 0) + 1),
    onClosed: (code) => closedRooms.push(code),
  });
initHarness();
recorder.initRecorder({ getSeq: (code) => seqs.get(code) ?? 0 });
const noop = { join() {}, leave() {}, sendFullState() {} };

// (а) сброс ведущего посреди фазы + reclaim + конец матча + room:leave.
const clockA = createVirtualClock(1_000_000);
setClock(clockA);
const hostA = { id: 'hostA' };
const createA = dispatch(hostA, 'room:create', { duration: 10 }, noop, {
  forceRoom: { code: '910001', seed: 7, hostToken: 'ab'.repeat(16), hostGraceMs: 60_000 },
});
assert(createA.ok && createA.hostToken === 'ab'.repeat(16), 'in-process: комната создана с заданным токеном');
dispatch({ id: 'playerA' }, 'room:join', { code: '910001', name: 'Бот' }, noop);
dispatch({ id: 'playerA2' }, 'room:join', { code: '910001', name: 'Бот2' }, noop);
dispatch(hostA, 'game:start', undefined, noop);
assert(getRoom('910001').game.phase === 'act1_focal', 'in-process: фаза act1_focal');
clockA.advanceTo(clockA.now() + 5000);
disconnect(hostA, noop);
assert(getRoom('910001').hostConnected === false, 'in-process: ведущий отключён, комната жива');
clockA.advanceTo(clockA.now() + 10_000);
const backA = { id: 'hostA-back' };
const recA = dispatch(backA, 'room:reclaim_host', { code: '910001', token: 'ab'.repeat(16) }, noop);
assert(recA.ok, 'in-process: reclaim принят');
let fired = 0;
while (clockA.fireNext()) {
  fired += 1;
  assert(fired < 100, 'in-process: таймеры не зациклились');
}
assert(getRoom('910001').game.phase === 'results', 'in-process: матч доигран после возврата');
dispatch(backA, 'room:leave', undefined, noop);
assert(!getRoom('910001'), 'in-process: room:leave закрыл комнату');

// (б) сброс без возврата → закрытие по короткому grace.
const clockB = createVirtualClock(2_000_000);
setClock(clockB);
const hostB = { id: 'hostB' };
dispatch(hostB, 'room:create', { duration: 10 }, noop, {
  forceRoom: { code: '910002', seed: 9, hostToken: 'cd'.repeat(16), hostGraceMs: 5000 },
});
dispatch({ id: 'playerB' }, 'room:join', { code: '910002', name: 'Бот' }, noop);
dispatch({ id: 'playerB2' }, 'room:join', { code: '910002', name: 'Бот2' }, noop);
dispatch(hostB, 'game:start', undefined, noop);
clockB.advanceTo(clockB.now() + 3000);
disconnect(hostB, noop);
const phaseBeforeGrace = getRoom('910002').game.phase;
clockB.advanceTo(clockB.now() + 30_000); // дальше due таймера фазы — он на паузе
assert(clockB.fireNext(), 'grace-таймер сработал');
assert(phaseBeforeGrace === 'act1_focal', 'фаза не сменилась во время паузы');
assert(!getRoom('910002') && closedRooms.includes('910002'), 'grace закрыл комнату без ведущего');

// Replay обоих логов даёт тот же final.stateHash.
const logA = JSON.parse(fs.readFileSync(path.join(DIR, '910001.json'), 'utf8'));
const logB = JSON.parse(fs.readFileSync(path.join(DIR, '910002.json'), 'utf8'));
assert(logA.hostToken === 'ab'.repeat(16) && logA.hostGraceMs === 60_000, 'заголовок лога: токен и grace');
assert(
  logB.events.some((e) => e.kind === 'timer' && e.key === 'grace:910002'),
  'срабатывание grace записано с ключом таймера',
);
delete process.env.REPLAY_RECORD_DIR;
recorder.initRecorder({ getSeq: () => 0 });
const replayA = replayLog(logA);
assert(
  replayA.stateHash === logA.final.stateHash,
  `replay: disconnect+reclaim+конец матча → тот же хеш (${replayA.stateHash})`,
);
const replayB = replayLog(logB);
assert(
  replayB.stateHash === logB.final.stateHash,
  `replay: закрытие по grace → тот же хеш (${replayB.stateHash})`,
);

console.log('HOST RECONNECT CHECK PASSED');
process.exit(0);
