import { io } from 'socket.io-client';

const URL = 'http://localhost:3000';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};
const connect = async () => {
  const s = io(URL);
  await new Promise((r) => s.on('connect', r));
  return s;
};
const emit = (s, event, ...args) => new Promise((r) => s.emit(event, ...args, r));

const health = await fetch(URL).then((r) => r.json());
assert(health.status === 'ok' && typeof health.serverTime === 'number', 'HTTP health + serverTime');

const host = await connect();
let hostState = null;
host.on('room:state', (s) => (hostState = s));

const created = await emit(host, 'room:create');
assert(created.ok && /^\d{4}$/.test(created.code), `room:create → код ${created.code}`);

const serverTime = await new Promise((r) => host.emit('time:sync', Date.now(), r));
assert(Math.abs(serverTime - Date.now()) < 2000, 'time:sync возвращает серверное время');

const p1 = await connect();
const p2 = await connect();
const p3 = await connect();
const badJoin = await emit(p1, 'room:join', { code: '9999', name: 'X' });
assert(!badJoin.ok, 'несуществующий код отклоняется');

const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
const j2 = await emit(p2, 'room:join', { code: created.code, name: 'Ёж' });
const j3 = await emit(p3, 'room:join', { code: created.code, name: 'Сова' });
assert(j1.ok && j2.ok && j3.ok, 'три игрока вошли');
await wait(150);
assert(hostState.players.length === 3, 'ТВ видит троих игроков');
assert(hostState.players.every((p) => p.insights === 0), 'insights стартуют с нуля');

const dup = await emit(await connect(), 'room:join', { code: created.code, name: 'лиса' });
assert(!dup.ok, 'занятое имя отклоняется');

const started = await emit(host, 'game:start');
assert(started.ok, 'game:start запускает Акт 1');
await wait(150);
assert(hostState.game.phase === 'act1_focal', 'фаза act1_focal');
const q1 = hostState.game.focal.question;
assert(q1.length > 0, `вопрос показан: «${q1}»`);
const remaining = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(remaining > 27000 && remaining <= 30000, `таймер 30с (${remaining}ms)`);

const a1 = await emit(p1, 'focal:answer', { answer: 'Яблоко' });
const a2 = await emit(p2, 'focal:answer', { answer: 'яблоко ' });
assert(a1.ok && a2.ok, 'ответы приняты');
await wait(100);
assert(hostState.game.focal.answersCount === 2, 'счётчик ответов = 2');
assert(hostState.game.focal.groups === null, 'ответы НЕ раскрываются до таймера (тайное голосование)');
assert(!JSON.stringify(hostState).includes('Яблоко'), 'тексты ответов не утекают в состоянии');

const a3 = await emit(p3, 'focal:answer', { answer: 'банан' });
assert(a3.ok, 'третий ответ принят');
await wait(2600);
assert(hostState.game.phase === 'reveal', 'все ответили → досрочное раскрытие (2с)');

const groups = hostState.game.focal.groups;
assert(groups.length === 2, 'fuzzy: «Яблоко» и «яблоко » — одна группа');
const majority = groups.find((g) => g.majority);
assert(majority.count === 2 && majority.playerIds.includes(j1.playerId) && majority.playerIds.includes(j2.playerId), 'большинство определено верно');
await wait(100);
const insightsOf = (id) => hostState.players.find((p) => p.id === id).insights;
assert(insightsOf(j1.playerId) === 10 && insightsOf(j2.playerId) === 10, 'большинство получило +10 Инсайтов');
assert(insightsOf(j3.playerId) === 1, 'остальные получили +1 Инсайт');

await wait(12500);
assert(hostState.game.phase === 'intermission' && hostState.game.timerEndsAt === null, 'reveal → intermission через 12с');

const next = await emit(host, 'game:next');
assert(next.ok, 'game:next из перерыва');
await wait(150);
assert(hostState.game.phase === 'act1_focal' && hostState.game.round === 2, 'раунд 2 начался');
assert(hostState.game.focal.question !== q1, 'вопрос не повторяется');

await emit(p1, 'focal:answer', { answer: 'ёлка' });
await emit(p2, 'focal:answer', { answer: 'елка' });
await emit(p3, 'focal:answer', { answer: 'ЁЛКА!' });
await wait(2600);
assert(hostState.game.phase === 'reveal', 'раунд 2 раскрыт');
assert(hostState.game.focal.groups.length === 1, 'fuzzy: ё/е, регистр и пунктуация схлопнулись в одну группу');
assert(insightsOf(j1.playerId) === 20 && insightsOf(j3.playerId) === 11, 'Инсайты копятся между раундами');

const reset = await emit(host, 'game:reset');
assert(reset.ok, 'game:reset');
await wait(150);
assert(hostState.game.phase === 'lobby' && hostState.game.round === 0, 'сброс в лобби');
assert(insightsOf(j1.playerId) === 20, 'мета-валюта сохраняется после сброса');

p3.disconnect();
await wait(250);
assert(hostState.players.find((p) => p.id === j3.playerId).connected === false, 'дисконнект помечает игрока офлайн');
const p3b = await connect();
let closed = false;
p3b.on('room:closed', () => (closed = true));
const rejoin = await emit(p3b, 'room:join', { code: created.code, name: 'Сова' });
assert(rejoin.ok && rejoin.playerId === j3.playerId, 'реконнект тем же именем возвращает слот');
await wait(150);
assert(hostState.players.length === 3, 'слот не задвоился');

host.disconnect();
await wait(250);
assert(closed, 'дисконнект ведущего закрыл комнату');
p1.disconnect();
p2.disconnect();
p3b.disconnect();

console.log('\nSMOKE TEST PASSED ✅');
process.exit(0);
