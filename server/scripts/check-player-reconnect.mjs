// Проверка возврата игрока: отключение телефона НЕ ставит фазы на паузу,
// reclaim по секретному токену возвращает тот же playerId/счёт/приватное
// состояние, grace инвалидирует токен, просроченные удаляются только в
// lobby/intermission, явный уход сжигает токен сразу.
// Часть 1 — живые сокеты на SMOKE_URL; часть 2 — in-process на виртуальных
// часах (короткий grace + детерминизм replay для drop+reclaim и drop+grace).
// Запуск: node orchestration/lib/check.mjs server/scripts/check-player-reconnect.mjs
import fs from 'node:fs';
import path from 'node:path';
import { io } from 'socket.io-client';
import { dispatch, disconnect } from '../src/commands.ts';
import { getRoom, initRooms } from '../src/rooms.ts';
import { createVirtualClock, playerGraceTimerKey, setClock } from '../src/runtime.ts';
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
const watch = (s) => s.on('room:state', (state, meta) => seenStates.push({ state, meta }));

const host = await connect();
watch(host);
let hostState = null;
host.on('room:state', (s) => (hostState = s));
const created = await emit(host, 'room:create', { duration: 10 });
assert(created.ok, `комната ${created.code} создана`);

const p1 = await connect();
// socket.id обнуляется при disconnect — запоминаем для сверки с логом.
const p1ConnId = p1.id;
watch(p1);
const p2 = await connect();
watch(p2);
let p2State = null;
p2.on('room:state', (s) => (p2State = s));
const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
const j2 = await emit(p2, 'room:join', { code: created.code, name: 'Ёж' });
assert(j1.ok && j2.ok, 'два игрока вошли');
assert(
  typeof j1.playerToken === 'string' && /^[0-9a-f]{32}$/.test(j1.playerToken),
  'ack room:join содержит playerToken (32 hex)',
);
assert(j2.playerToken && j2.playerToken !== j1.playerToken, 'токены игроков уникальны');
const token1 = j1.playerToken;

await emit(host, 'game:start');
await wait(150);
assert(hostState.game.phase === 'act1_focal', 'раунд 1: фокальные точки');
const a1 = await emit(p1, 'focal:answer', { answer: 'кот' });
assert(a1.ok, 'Лиса ответила до отключения');
await wait(100);
const endsAtBefore = hostState.game.timerEndsAt;

p1.disconnect();
await wait(300);
assert(
  hostState.players.find((p) => p.id === j1.playerId).connected === false,
  'ТВ видит Лису отключённой',
);
assert(
  p2State.players.find((p) => p.id === j1.playerId).connected === false,
  'другой игрок видит Лису отключённой',
);
assert(hostState.game.phase === 'act1_focal', 'фаза жива после отключения игрока');
assert(
  hostState.game.timerEndsAt === endsAtBefore,
  'таймер фазы НЕ сдвинут и НЕ на паузе (в отличие от отключения ТВ)',
);

const stray = await connect();
watch(stray);
const wrong = await emit(stray, 'room:reclaim_player', { code: created.code, token: '0'.repeat(32) });
assert(wrong.ok === false, 'неверный токен игрока отклонён');
const hostTokenAsPlayer = await emit(stray, 'room:reclaim_player', { code: created.code, token: created.hostToken });
assert(hostTokenAsPlayer.ok === false, 'токен ведущего не даёт место игрока');
const wrongRoom = await emit(stray, 'room:reclaim_player', { code: `${created.code}0`, token: token1 });
assert(wrongRoom.ok === false, 'верный токен + несуществующая комната отклонены');
const nameGrab = await emit(stray, 'room:join', { code: created.code, name: 'Лиса' });
assert(
  nameGrab.ok === false && nameGrab.error === 'Это имя уже занято',
  'room:join с именем отключённого игрока больше не крадёт место',
);
assert(
  hostState.players.length === 2 &&
    hostState.players.find((p) => p.id === j1.playerId).connected === false,
  'отказы не изменили состав комнаты',
);

// Таймеры продолжают идти без игрока: ответ второго запускает досрочное
// раскрытие (2с), и оно срабатывает, пока Лиса офлайн.
await emit(p2, 'focal:answer', { answer: 'елка' });
await wait(2400);
assert(hostState.game.phase === 'reveal', 'досрочное раскрытие сработало без подключённой Лисы');

const scoreBefore = hostState.players.find((p) => p.id === j1.playerId).score;
const p1b = await connect();
const p1bStates = [];
p1b.on('room:state', (state, meta) => {
  seenStates.push({ state, meta });
  p1bStates.push({ state, meta });
});
const reclaim = await emit(p1b, 'room:reclaim_player', { code: created.code, token: token1 });
assert(reclaim.ok && reclaim.playerId === j1.playerId, 'верный токен вернул тот же playerId');
await wait(200);
assert(p1bStates.some(({ meta }) => meta.full), 'новый сокет получил полное состояние (full=true)');
const last = p1bStates[p1bStates.length - 1].state;
assert(last.players.find((p) => p.id === j1.playerId).connected === true, 'Лиса снова подключена');
assert(
  last.players.find((p) => p.id === j1.playerId).score === scoreBefore,
  'счёт сохранён при возврате',
);
assert(last.players.length === 2, 'слот не задвоился');
assert(
  seenStates.every(
    ({ state, meta }) =>
      !JSON.stringify(state).includes(token1) &&
      !JSON.stringify(meta).includes(token1) &&
      !JSON.stringify(state).includes(j2.playerToken),
  ),
  'ни одно room:state не содержит playerToken',
);

p1b.emit('room:leave');
await wait(300);
assert(hostState.players.length === 1, 'явный room:leave удаляет сразу, без grace');
const dead = await emit(stray, 'room:reclaim_player', { code: created.code, token: token1 });
assert(dead.ok === false, 'после явного ухода токен мёртв');

host.emit('room:leave');
await wait(400);
const liveLog = JSON.parse(fs.readFileSync(path.join(DIR, `${created.code}.json`), 'utf8'));
assert(liveLog.playerTokens?.[p1ConnId] === token1, 'playerTokens записаны в заголовок лога');
assert(typeof liveLog.playerGraceMs === 'number' && liveLog.playerGraceMs > 0, 'playerGraceMs записан');
assert(
  liveLog.events.some((e) => e.kind === 'disconnect' && e.role === 'player'),
  'отключение игрока записано как disconnect',
);
assert(
  liveLog.events.some((e) => e.kind === 'input' && e.event === 'room:reclaim_player'),
  'reclaim записан как input room:reclaim_player',
);
stray.disconnect();
p2.disconnect();
p1b.disconnect();

// ===== часть 2: in-process, виртуальные часы =====
const seqs = new Map();
const closedRooms = [];
initRooms({
  onChange: (r) => seqs.set(r.code, (seqs.get(r.code) ?? 0) + 1),
  onClosed: (code) => closedRooms.push(code),
});
recorder.initRecorder({ getSeq: (code) => seqs.get(code) ?? 0 });
const fullSent = [];
const noop = { join() {}, leave() {}, sendFullState: (conn) => fullSent.push(conn.id) };
const joinOpts = (code, seed, token) => ({ forceRoom: { code, seed, playerToken: token } });

// (а) drop посреди фазы + reclaim: приватный ответ сохранён, матч доигран.
const clockA = createVirtualClock(3_000_000);
setClock(clockA);
const hostA = { id: 'hostA' };
dispatch(hostA, 'room:create', { duration: 10 }, noop, {
  forceRoom: { code: '930001', seed: 11, hostToken: 'aa'.repeat(16), hostGraceMs: 60_000, playerGraceMs: 5000 },
});
const pA = { id: 'pA' };
const pA2 = { id: 'pA2' };
dispatch(pA, 'room:join', { code: '930001', name: 'Бот' }, noop, joinOpts('930001', 11, '11'.repeat(16)));
dispatch(pA2, 'room:join', { code: '930001', name: 'Бот2' }, noop, joinOpts('930001', 11, '22'.repeat(16)));
dispatch(hostA, 'game:start', undefined, noop);
assert(getRoom('930001').game.phase === 'act1_focal', 'in-process: фаза act1_focal');
dispatch(pA, 'focal:answer', { answer: 'кот' }, noop);
clockA.advanceTo(clockA.now() + 2000);
disconnect(pA, noop);
assert(
  getRoom('930001').players.find((p) => p.id === 'pA').connected === false,
  'in-process: игрок отключён, комната жива',
);
const wrongA = dispatch({ id: 'evilA' }, 'room:reclaim_player', { code: '930001', token: '0'.repeat(32) }, noop);
assert(wrongA.ok === false, 'in-process: неверный токен отклонён');
const grabA = dispatch({ id: 'thiefA' }, 'room:join', { code: '930001', name: 'Бот' }, noop);
assert(grabA.ok === false && grabA.error === 'Это имя уже занято', 'in-process: имя не возвращает место');
clockA.advanceTo(clockA.now() + 1000); // grace 5000 ещё не истёк
const backA = { id: 'pA-back' };
const recA = dispatch(backA, 'room:reclaim_player', { code: '930001', token: '11'.repeat(16) }, noop);
assert(recA.ok && recA.playerId === 'pA', 'in-process: reclaim вернул тот же playerId');
assert(fullSent.includes('pA-back'), 'in-process: reclaim отправил полное состояние');
assert(
  getRoom('930001').players.find((p) => p.id === 'pA').score === 0,
  'in-process: счёт сохранён',
);
// Приватное состояние (ответ Лисы) привязано к playerId и пережило возврат:
// ответ второго игрока запускает досрочное раскрытие 2с (раньше таймера фазы).
dispatch(pA2, 'focal:answer', { answer: 'кот' }, noop);
assert(clockA.fireNext(), 'in-process: таймер сработал');
assert(
  getRoom('930001').game.phase === 'reveal',
  'in-process: ответ отключённого игрока сохранён (досрочное раскрытие 2/2)',
);
let fired = 0;
while (clockA.fireNext()) {
  fired += 1;
  assert(fired < 100, 'in-process: таймеры не зациклились');
}
assert(getRoom('930001').game.phase === 'results', 'in-process: матч доигран после возврата');
assert(getRoom('930001').players.length === 2, 'in-process: оба игрока на месте');
dispatch(hostA, 'room:leave', undefined, noop);
assert(!getRoom('930001'), 'in-process: уход ведущего закрыл комнату');

// (б) grace истёк в активной фазе: токен мёртв, игрок ещё в списке;
// явный уход второго — сразу; game:reset → lobby удаляет просроченного, имя свободно.
const clockB = createVirtualClock(4_000_000);
setClock(clockB);
const hostB = { id: 'hostB' };
dispatch(hostB, 'room:create', { duration: 10 }, noop, {
  forceRoom: { code: '930002', seed: 13, hostToken: 'bb'.repeat(16), hostGraceMs: 60_000, playerGraceMs: 4000 },
});
const pB = { id: 'pB' };
dispatch(pB, 'room:join', { code: '930002', name: 'Бот' }, noop, joinOpts('930002', 13, '33'.repeat(16)));
const pB2 = { id: 'pB2' };
dispatch(pB2, 'room:join', { code: '930002', name: 'Бот2' }, noop, joinOpts('930002', 13, '44'.repeat(16)));
dispatch(hostB, 'game:start', undefined, noop);
disconnect(pB, noop);
clockB.advanceTo(clockB.now() + 5000);
assert(
  clockB.fireNext(playerGraceTimerKey('930002', 'pB')),
  'in-process: player-grace таймер сработал',
);
const expiredRec = dispatch({ id: 'lateB' }, 'room:reclaim_player', { code: '930002', token: '33'.repeat(16) }, noop);
assert(expiredRec.ok === false, 'in-process: reclaim после истечения grace отклонён');
assert(
  getRoom('930002').game.phase === 'act1_focal' &&
    getRoom('930002').players.length === 2 &&
    getRoom('930002').players.find((p) => p.id === 'pB').connected === false,
  'in-process: в активной фазе просроченный игрок ещё в списке (connected=false)',
);
dispatch(pB2, 'room:leave', undefined, noop);
assert(getRoom('930002').players.length === 1, 'in-process: явный уход удаляет сразу');
const burned = dispatch({ id: 'lateB2' }, 'room:reclaim_player', { code: '930002', token: '44'.repeat(16) }, noop);
assert(burned.ok === false, 'in-process: токен ушедшего игрока мёртв');
dispatch(hostB, 'game:reset', undefined, noop);
assert(
  getRoom('930002').game.phase === 'lobby' && getRoom('930002').players.length === 0,
  'in-process: вход в lobby удалил просроченного игрока',
);
const reuse = dispatch({ id: 'pB-new' }, 'room:join', { code: '930002', name: 'Бот' }, noop);
assert(reuse.ok && reuse.playerId === 'pB-new', 'in-process: имя освобождено и занято заново');
dispatch(hostB, 'room:leave', undefined, noop);

// (в) grace истёк уже в lobby: игрок удаляется сразу, без смены фазы.
const clockC = createVirtualClock(5_000_000);
setClock(clockC);
const hostC = { id: 'hostC' };
dispatch(hostC, 'room:create', { duration: 10 }, noop, {
  forceRoom: { code: '930003', seed: 17, hostToken: 'cc'.repeat(16), hostGraceMs: 60_000, playerGraceMs: 3000 },
});
const pC = { id: 'pC' };
dispatch(pC, 'room:join', { code: '930003', name: 'Сова' }, noop, joinOpts('930003', 17, '55'.repeat(16)));
disconnect(pC, noop);
clockC.advanceTo(clockC.now() + 4000);
assert(clockC.fireNext(playerGraceTimerKey('930003', 'pC')), 'in-process: grace сработал в lobby');
assert(getRoom('930003').players.length === 0, 'in-process: в lobby просроченный удалён сразу');
dispatch(hostC, 'room:leave', undefined, noop);

// Replay всех трёх логов даёт тот же final.stateHash.
const logA = JSON.parse(fs.readFileSync(path.join(DIR, '930001.json'), 'utf8'));
const logB = JSON.parse(fs.readFileSync(path.join(DIR, '930002.json'), 'utf8'));
const logC = JSON.parse(fs.readFileSync(path.join(DIR, '930003.json'), 'utf8'));
assert(logA.playerTokens?.pA === '11'.repeat(16) && logA.playerGraceMs === 5000, 'заголовок лога: playerTokens и playerGraceMs');
assert(
  logB.events.some((e) => e.kind === 'timer' && e.key === playerGraceTimerKey('930002', 'pB')),
  'срабатывание player-grace записано с полным ключом',
);
delete process.env.REPLAY_RECORD_DIR;
recorder.initRecorder({ getSeq: () => 0 });
for (const [label, log] of [['drop+reclaim', logA], ['drop+grace+sweep', logB], ['grace в lobby', logC]]) {
  const replay = replayLog(log);
  assert(
    replay.stateHash === log.final.stateHash,
    `replay ${label} → тот же хеш (${replay.stateHash})`,
  );
}

console.log('PLAYER RECONNECT CHECK PASSED');
process.exit(0);