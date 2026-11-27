import { io } from 'socket.io-client';

const URL = 'http://localhost:3000';
const ARTIFACT_IDS = ['shield_chaos', 'double_request', 'soul_gaze', 'raccoon_legacy'];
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
let p1State = null;
let p2State = null;
p1.on('room:state', (s) => (p1State = s));
p2.on('room:state', (s) => (p2State = s));

const badJoin = await emit(p1, 'room:join', { code: '9999', name: 'X' });
assert(!badJoin.ok, 'несуществующий код отклоняется');

const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
const j2 = await emit(p2, 'room:join', { code: created.code, name: 'Ёж' });
const j3 = await emit(p3, 'room:join', { code: created.code, name: 'Сова' });
assert(j1.ok && j2.ok && j3.ok, 'три игрока вошли');
await wait(150);
assert(hostState.players.length === 3, 'ТВ видит троих игроков');
assert(hostState.players.every((p) => p.insights === 0 && p.artifact === null), 'insights=0, artifact=null на старте');

const dup = await emit(await connect(), 'room:join', { code: created.code, name: 'лиса' });
assert(!dup.ok, 'занятое имя отклоняется');

const started = await emit(host, 'game:start');
assert(started.ok, 'game:start запускает Акт 1');
await wait(150);
assert(hostState.game.phase === 'act1_focal', 'фаза act1_focal');
assert(hostState.game.focal.question.length > 0, 'показан вопрос');
const remaining = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(remaining > 27000 && remaining <= 30000, `таймер 30с (${remaining}ms)`);

await emit(p1, 'focal:answer', { answer: 'ёлка' });
await emit(p2, 'focal:answer', { answer: 'елка' });
await wait(100);
assert(hostState.game.focal.answersCount === 2, 'счётчик ответов = 2');
assert(hostState.game.focal.groups === null, 'ответы тайные до раскрытия');
await emit(p3, 'focal:answer', { answer: 'банан' });
await wait(2600);
assert(hostState.game.phase === 'reveal', 'досрочное раскрытие (все ответили)');
assert(hostState.game.focal.groups.length === 2, 'fuzzy: ё/е и регистр схлопнулись');
const insightsOf = (id) => hostState.players.find((p) => p.id === id).insights;
assert(insightsOf(j1.playerId) === 10 && insightsOf(j2.playerId) === 10, 'большинство +10');
assert(insightsOf(j3.playerId) === 1, 'остальные +1');

await wait(12500);
assert(hostState.game.phase === 'auction', 'после Акта 1 аукцион запустился АВТОМАТИЧЕСКИ');
const auctionLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(auctionLeft > 18000 && auctionLeft <= 20000, `таймер аукциона 20с (${auctionLeft}ms)`);
assert(hostState.game.auction.totalPlayers === 3, 'аукцион: 3 участника');

const b1 = await emit(p1, 'auction:bid', { bid: 5 });
const b2 = await emit(p2, 'auction:bid', { bid: 3 });
assert(b1.ok && b2.ok, 'ставки приняты');
const b3 = await emit(p3, 'auction:bid', { bid: 999 });
assert(b3.ok, 'ставка выше баланса принята (клампится)');
await wait(150);
assert(hostState.game.auction.bidsCount === 3, 'счётчик ставок = 3');
assert(hostState.game.auction.bidderIds.length === 3, 'видно КТО ставил');
assert(hostState.game.auction.burnedTotal === null && hostState.game.auction.winnerId === null, 'размеры ставок и победитель НЕ раскрываются во время аукциона');
assert(!JSON.stringify(hostState.game.auction).match(/"bid"/), 'суммы ставок не утекают в состоянии');

await wait(20500);
assert(hostState.game.phase === 'auction_reveal', 'аукцион раскрыт через 20с');
assert(hostState.game.auction.winnerId === j1.playerId, 'победил Лиса (ставка 5 > 3 > 1)');
assert(hostState.game.auction.burnedTotal === 9, 'сгорело 5+3+1=9 Инсайтов (all-pay)');
assert(insightsOf(j1.playerId) === 5 && insightsOf(j2.playerId) === 7 && insightsOf(j3.playerId) === 0, 'ставки сгорели у ВСЕХ, включая победителя');

assert(hostState.players.every((p) => p.artifact === null), 'ТВ НЕ видит тип артефакта');
assert(p2State.players.find((p) => p.id === j1.playerId).artifact === null, 'соперники НЕ видят артефакт победителя');
const winnerArtifact = p1State.players.find((p) => p.id === j1.playerId).artifact;
assert(ARTIFACT_IDS.includes(winnerArtifact), `владелец видит свой артефакт (${winnerArtifact})`);

await wait(8500);
assert(hostState.game.phase === 'intermission', 'auction_reveal → intermission через 8с');

const reset = await emit(host, 'game:reset');
assert(reset.ok, 'game:reset');
await wait(150);
assert(hostState.game.phase === 'lobby' && hostState.game.round === 0, 'сброс в лобби');
assert(insightsOf(j1.playerId) === 5, 'Инсайты после сгорания сохранены');
assert(p1State.players.find((p) => p.id === j1.playerId).artifact === winnerArtifact, 'артефакт переживает сброс в лобби');

p3.disconnect();
await wait(250);
assert(hostState.players.find((p) => p.id === j3.playerId).connected === false, 'дисконнект помечает офлайн');
const p3b = await connect();
let closed = false;
p3b.on('room:closed', () => (closed = true));
const rejoin = await emit(p3b, 'room:join', { code: created.code, name: 'Сова' });
assert(rejoin.ok && rejoin.playerId === j3.playerId, 'реконнект возвращает слот');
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
