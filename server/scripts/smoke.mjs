import { io } from 'socket.io-client';

const URL = 'http://localhost:3000';
const ARTIFACT_IDS = ['shield_chaos', 'double_request', 'soul_gaze', 'raccoon_legacy'];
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

const health = await fetch(URL).then((r) => r.json());
assert(health.status === 'ok' && typeof health.serverTime === 'number', 'HTTP health + serverTime');

const host = await connect();
let hostState = null;
host.on('room:state', (s) => (hostState = s));

const p1 = await connect();
const p2 = await connect();
const p3 = await connect();
let p1State = null;
p1.on('room:state', (s) => (p1State = s));

const insightsOf = (id) => hostState.players.find((p) => p.id === id).insights;
const artifactOf = (state, id) => state.players.find((p) => p.id === id).artifact;

// ===== МАТЧ A: 10 минут → 1 раунд → сразу аукцион =====
const createdA = await emit(host, 'room:create', { duration: 10 });
assert(createdA.ok && /^\d{4}$/.test(createdA.code), `room:create(10) → код ${createdA.code}`);
await wait(100);
assert(hostState.duration === 10, 'длительность 10 сохранена в комнате');

const j1 = await emit(p1, 'room:join', { code: createdA.code, name: 'Лиса' });
const j2 = await emit(p2, 'room:join', { code: createdA.code, name: 'Ёж' });
const j3 = await emit(p3, 'room:join', { code: createdA.code, name: 'Сова' });
assert(j1.ok && j2.ok && j3.ok, 'три игрока вошли');

await emit(host, 'game:start');
await wait(150);
assert(hostState.game.phase === 'act1_focal' && hostState.game.round === 1, 'раунд 1: фокальные точки');
await emit(p1, 'focal:answer', { answer: 'ёлка' });
await emit(p2, 'focal:answer', { answer: 'елка' });
await emit(p3, 'focal:answer', { answer: 'банан' });
await wait(2600);
assert(hostState.game.phase === 'reveal', 'fuzzy ё/е, досрочное раскрытие');
assert(insightsOf(j1.playerId) === 10 && insightsOf(j2.playerId) === 10 && insightsOf(j3.playerId) === 1, 'начисление 10/10/1');

await wait(12500);
assert(hostState.game.phase === 'auction', '10 мин: после 1 раунда СРАЗУ аукцион (без who)');
await emit(p1, 'auction:bid', { bid: 5 });
await emit(p2, 'auction:bid', { bid: 3 });
await emit(p3, 'auction:bid', { bid: 999 });
await wait(20500);
assert(hostState.game.auction.winnerId === j1.playerId, 'аукцион выиграл Лиса');
const p1Artifact = artifactOf(p1State, j1.playerId);
assert(ARTIFACT_IDS.includes(p1Artifact), `артефакт: ${p1Artifact}`);
assert(insightsOf(j1.playerId) === 5 && insightsOf(j2.playerId) === 7 && insightsOf(j3.playerId) === 0, 'ставки сгорели');

await wait(8500);
assert(hostState.game.phase === 'act3_tragedy', 'финал после аукциона');
await emit(p1, 'tragedy:declare', { share: 30 });
await emit(p2, 'tragedy:declare', { share: 30 });
await emit(p3, 'tragedy:declare', { share: 40 });
await wait(2600);
await emit(p1, 'tragedy:request', { share: 10 });
await emit(p2, 'tragedy:request', { share: 10 });
if (p1Artifact === 'soul_gaze') {
  const peek = await emit(p1, 'tragedy:peek', { targetId: j2.playerId });
  assert(peek.ok && peek.peekRequest === 10, 'Взгляд в душу работает');
}
await emit(p3, 'tragedy:request', { share: 10 });
await wait(2600);
assert(hostState.game.phase === 'results', 'RESULTS');
const tA = hostState.game.tragedy;
assert(tA.limit === 103.5 && tA.exploded === false, 'котел стабилен, лимит 103.5');
assert(tA.winnerId === j1.playerId, 'победил капитал Лисы');

// ===== МАТЧ B: 20 минут → фокальные точки → Кто в этой комнате =====
await emit(host, 'game:reset');
await wait(150);
const createdB = await emit(host, 'room:create', { duration: 20 });
assert(createdB.ok, `новая комната ${createdB.code}`);
await wait(100);
assert(hostState.duration === 20, 'длительность 20 сохранена');
const k1 = await emit(p1, 'room:join', { code: createdB.code, name: 'Лиса' });
const k2 = await emit(p2, 'room:join', { code: createdB.code, name: 'Ёж' });
const k3 = await emit(p3, 'room:join', { code: createdB.code, name: 'Сова' });
assert(k1.ok && k2.ok && k3.ok, 'игроки перезашли в комнату 20 мин');

await emit(host, 'game:start');
await wait(150);
assert(hostState.game.phase === 'act1_focal', 'матч B: первый раунд всегда focal-points');
await emit(p1, 'focal:answer', { answer: 'кот' });
await emit(p2, 'focal:answer', { answer: 'кот' });
await emit(p3, 'focal:answer', { answer: 'кот' });
await wait(2600);
assert(insightsOf(k1.playerId) === 10 && insightsOf(k2.playerId) === 10 && insightsOf(k3.playerId) === 10, 'все в большинстве: 10/10/10');

await wait(12500);
assert(hostState.game.phase === 'who_vote', '20 мин: раунд 2 — КТО В ЭТОЙ КОМНАТЕ (ротация)');
assert(hostState.game.round === 2, 'номер раунда 2');
assert(hostState.game.who.question.length > 0, `вопрос: «${hostState.game.who.question}»`);
const voteLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(voteLeft > 18000 && voteLeft <= 20000, `таймер голосования 20с (${voteLeft}ms)`);

const selfVote = await emit(p1, 'who:vote', { targetId: k1.playerId });
assert(!selfVote.ok, 'голос за себя отклоняется');
await emit(p1, 'who:vote', { targetId: k3.playerId });
await emit(p2, 'who:vote', { targetId: k3.playerId });
await wait(100);
assert(hostState.game.who.votesCount === 2 && hostState.game.who.results === null, 'голоса тайные до раскрытия');
await emit(p3, 'who:vote', { targetId: k1.playerId });
await wait(2600);
assert(hostState.game.phase === 'who_reveal', 'досрочное раскрытие голосов');
const whoB = hostState.game.who;
assert(whoB.results[0].targetId === k3.playerId && whoB.results[0].count === 2, 'Сова: 2 голоса');
assert(whoB.penalizedIds.length === 1 && whoB.penalizedIds[0] === k3.playerId, 'штраф получателю максимума');
assert(whoB.bonusIds.includes(k1.playerId) && whoB.bonusIds.includes(k2.playerId), 'бонус угадавшим большинство');
assert(insightsOf(k1.playerId) === 15 && insightsOf(k2.playerId) === 15, 'угадавшие: 10+5=15');
assert(insightsOf(k3.playerId) === 5, 'Сова: 10−5=5');

await emit(host, 'game:reset');
await wait(150);
assert(hostState.game.phase === 'lobby' && hostState.game.who === null, 'сброс очищает who');
assert(insightsOf(k1.playerId) === 15, 'Инсайты сохранены после сброса');

// ===== реконнект и закрытие =====
p3.disconnect();
await wait(250);
assert(hostState.players.find((p) => p.id === k3.playerId).connected === false, 'дисконнект помечает офлайн');
const p3b = await connect();
let closed = false;
p3b.on('room:closed', () => (closed = true));
const rejoin = await emit(p3b, 'room:join', { code: createdB.code, name: 'Сова' });
assert(rejoin.ok && rejoin.playerId === k3.playerId, 'реконнект возвращает слот');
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
