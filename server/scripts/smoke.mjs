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
const snapshot = (ids) => ids.map(insightsOf);
const artifactOf = (state, id) => state.players.find((p) => p.id === id).artifact;

// ===== МАТЧ A: 10 минут → 1 раунд → сразу аукцион → финал =====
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
assert(hostState.game.phase === 'auction', '10 мин: после 1 раунда СРАЗУ аукцион');
await emit(p1, 'auction:bid', { bid: 5 });
await emit(p2, 'auction:bid', { bid: 3 });
await emit(p3, 'auction:bid', { bid: 999 });
await wait(20500);
assert(hostState.game.auction.winnerId === j1.playerId, 'аукцион выиграл Лиса');
const p1Artifact = artifactOf(p1State, j1.playerId);
assert(ARTIFACT_IDS.includes(p1Artifact), `артефакт: ${p1Artifact}`);

await wait(8500);
assert(hostState.game.phase === 'act3_tragedy', 'финал после аукциона');
await emit(p1, 'tragedy:declare', { share: 30 });
await emit(p2, 'tragedy:declare', { share: 30 });
await emit(p3, 'tragedy:declare', { share: 40 });
await wait(2600);
await emit(p1, 'tragedy:request', { share: 10 });
await emit(p2, 'tragedy:request', { share: 10 });
await emit(p3, 'tragedy:request', { share: 10 });
await wait(2600);
assert(hostState.game.phase === 'results', 'RESULTS');
assert(hostState.game.tragedy.limit === 103.5 && hostState.game.tragedy.exploded === false, 'котел стабилен, лимит 103.5');
assert(hostState.game.tragedy.winnerId === j1.playerId, 'победил капитал Лисы');

// ===== МАТЧ C: 30 минут → 3 раунда: focal + who + pd (случайный порядок) =====
await emit(host, 'game:reset');
await wait(150);
const createdC = await emit(host, 'room:create', { duration: 30 });
assert(createdC.ok, `новая комната ${createdC.code}`);
await wait(100);
assert(hostState.duration === 30, 'длительность 30 сохранена');
const k1 = await emit(p1, 'room:join', { code: createdC.code, name: 'Лиса' });
const k2 = await emit(p2, 'room:join', { code: createdC.code, name: 'Ёж' });
const k3 = await emit(p3, 'room:join', { code: createdC.code, name: 'Сова' });
assert(k1.ok && k2.ok && k3.ok, 'игроки перезашли в комнату 30 мин');
const ids = [k1.playerId, k2.playerId, k3.playerId];

await emit(host, 'game:start');
await wait(150);
assert(hostState.game.phase === 'act1_focal', 'матч C: первый раунд всегда focal-points');
await emit(p1, 'focal:answer', { answer: 'кот' });
await emit(p2, 'focal:answer', { answer: 'кот' });
await emit(p3, 'focal:answer', { answer: 'кот' });
await wait(2600);
assert(snapshot(ids).every((v) => v === 10), 'все в большинстве: 10/10/10');
await wait(12500);
assert(['who_vote', 'pd_subround1'].includes(hostState.game.phase), 'раунд 2: who или pd (ротация)');

async function playWho() {
  assert(hostState.game.phase === 'who_vote', 'Кто в этой комнате: голосование');
  const before = snapshot(ids);
  const selfVote = await emit(p1, 'who:vote', { targetId: k1.playerId });
  assert(!selfVote.ok, 'голос за себя отклоняется');
  await emit(p1, 'who:vote', { targetId: k3.playerId });
  await emit(p2, 'who:vote', { targetId: k3.playerId });
  await emit(p3, 'who:vote', { targetId: k1.playerId });
  await wait(2600);
  assert(hostState.game.phase === 'who_reveal', 'who раскрыт');
  assert(hostState.game.who.penalizedIds[0] === k3.playerId, 'штраф Сове (2 голоса)');
  const after = snapshot(ids);
  assert(after[0] === before[0] + 5 && after[1] === before[1] + 5 && after[2] === before[2] - 5, 'who: +5/+5/−5');
  await wait(12500);
}

async function playPd() {
  assert(hostState.game.phase === 'pd_subround1', 'Дилемма: подраунд 1');
  const left = hostState.game.timerEndsAt - hostState.game.serverTime;
  assert(left > 13000 && left <= 15000, `таймер подраунда 15с (${left}ms)`);
  const before = snapshot(ids);
  const bad = await emit(p1, 'pd:choose', { choice: 'invalid' });
  assert(!bad.ok, 'некорректный выбор отклоняется');
  await emit(p1, 'pd:choose', { choice: 'betray' });
  await emit(p2, 'pd:choose', { choice: 'cooperate' });
  await wait(100);
  assert(hostState.game.pd.first === null, 'выборы тайные до раскрытия');
  await emit(p3, 'pd:choose', { choice: 'cooperate' });
  await wait(2600);
  assert(hostState.game.phase === 'pd_intermission', 'итоги подраунда 1 (5с)');
  const first = hostState.game.pd.first;
  assert(first.betrayerIds.length === 1 && first.betrayerIds[0] === k1.playerId, 'предатель раскрыт: Лиса');
  const amounts1 = ids.map((id) => first.results.find((r) => r.playerId === id).amount);
  assert(amounts1[0] === 15 && amounts1[1] === -5 && amounts1[2] === -5, 'матрица: 1 предатель → +15/−5/−5');
  let after = snapshot(ids);
  assert(after[0] === before[0] + 15 && after[1] === before[1] - 5 && after[2] === before[2] - 5, 'выплаты подраунда 1 начислены');
  const interLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
  assert(interLeft > 3000 && interLeft <= 5000, `пауза между подраундами 5с (${interLeft}ms)`);
  await wait(5500);
  assert(hostState.game.phase === 'pd_subround2', 'подраунд 2 запустился без перерыва');
  assert(hostState.game.pd.subround === 2 && hostState.game.pd.choicesCount === 0, 'выборы обнулены');
  const before2 = snapshot(ids);
  await emit(p1, 'pd:choose', { choice: 'cooperate' });
  await emit(p2, 'pd:choose', { choice: 'cooperate' });
  await emit(p3, 'pd:choose', { choice: 'cooperate' });
  await wait(2600);
  assert(hostState.game.phase === 'pd_reveal', 'финальные выплаты');
  const second = hostState.game.pd.second;
  assert(second.results.every((r) => r.amount === 8), 'все кооперируют ×1.5: +5×1.5=8 (округление)');
  after = snapshot(ids);
  assert(after.every((v, i) => v === before2[i] + 8), 'выплаты подраунда 2 начислены');
  await wait(12500);
}

if (hostState.game.phase === 'who_vote') {
  await playWho();
  assert(hostState.game.phase === 'pd_subround1', 'раунд 3: дилемма после who');
  await playPd();
} else {
  await playPd();
  assert(hostState.game.phase === 'who_vote', 'раунд 3: who после дилеммы');
  await playWho();
}
assert(hostState.game.phase === 'auction', 'после 3 раундов — аукцион');
assert(hostState.game.round === 3, 'сыграно 3 раунда');

await emit(host, 'game:reset');
await wait(150);
assert(hostState.game.phase === 'lobby' && hostState.game.pd === null, 'сброс очищает pd');

// ===== реконнект и закрытие =====
p3.disconnect();
await wait(250);
assert(hostState.players.find((p) => p.id === k3.playerId).connected === false, 'дисконнект помечает офлайн');
const p3b = await connect();
let closed = false;
p3b.on('room:closed', () => (closed = true));
const rejoin = await emit(p3b, 'room:join', { code: createdC.code, name: 'Сова' });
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
