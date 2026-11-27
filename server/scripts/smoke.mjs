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

const p1 = await connect();
const p2 = await connect();
const p3 = await connect();
let p1State = null;
let p2State = null;
let p3State = null;
p1.on('room:state', (s) => (p1State = s));
p2.on('room:state', (s) => (p2State = s));
p3.on('room:state', (s) => (p3State = s));

const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
const j2 = await emit(p2, 'room:join', { code: created.code, name: 'Ёж' });
const j3 = await emit(p3, 'room:join', { code: created.code, name: 'Сова' });
assert(j1.ok && j2.ok && j3.ok, 'три игрока вошли');
await wait(150);
const insightsOf = (id) => hostState.players.find((p) => p.id === id).insights;
const artifactOf = (state, id) => state.players.find((p) => p.id === id).artifact;

// ===== МАТЧ 1: стабильный котёл =====
await emit(host, 'game:start');
await wait(150);
assert(hostState.game.phase === 'act1_focal', 'Акт 1 начался');
await emit(p1, 'focal:answer', { answer: 'ёлка' });
await emit(p2, 'focal:answer', { answer: 'елка' });
await emit(p3, 'focal:answer', { answer: 'банан' });
await wait(2600);
assert(hostState.game.phase === 'reveal', 'Акт 1 раскрыт (fuzzy ё/е)');
assert(insightsOf(j1.playerId) === 10 && insightsOf(j2.playerId) === 10 && insightsOf(j3.playerId) === 1, 'начисление 10/10/1');

await wait(12500);
assert(hostState.game.phase === 'auction', 'аукцион автозапустился');
await emit(p1, 'auction:bid', { bid: 5 });
await emit(p2, 'auction:bid', { bid: 3 });
await emit(p3, 'auction:bid', { bid: 999 });
await wait(20500);
assert(hostState.game.phase === 'auction_reveal', 'аукцион раскрыт');
assert(hostState.game.auction.winnerId === j1.playerId, 'аукцион выиграл Лиса');
assert(insightsOf(j1.playerId) === 5 && insightsOf(j2.playerId) === 7 && insightsOf(j3.playerId) === 0, 'ставки сгорели (5/7/0)');
const p1Artifact = artifactOf(p1State, j1.playerId);
assert(ARTIFACT_IDS.includes(p1Artifact), `артефакт Лисы: ${p1Artifact}`);
assert(hostState.players.every((p) => p.artifact === null), 'ТВ не видит артефакты');

await wait(8500);
assert(hostState.game.phase === 'act3_tragedy', 'финал автозапустился после аукциона');
assert(hostState.game.tragedy.stage === 'declare', 'стадия публичных объявлений');
const declareLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(declareLeft > 18000 && declareLeft <= 20000, `таймер объявлений 20с (${declareLeft}ms)`);

await emit(p1, 'tragedy:declare', { share: 30 });
await emit(p2, 'tragedy:declare', { share: 30 });
await emit(p3, 'tragedy:declare', { share: 40 });
await wait(2600);
assert(hostState.game.tragedy.stage === 'request', 'все объявили → тайные запросы');
assert(hostState.game.tragedy.declarations.length === 3, 'объявления публичны (3)');
assert(hostState.game.tragedy.requests === null, 'тайные запросы НЕ в состоянии');

await emit(p1, 'tragedy:request', { share: 10 });
await emit(p2, 'tragedy:request', { share: 10 });
if (p1Artifact === 'soul_gaze') {
  const peek = await emit(p1, 'tragedy:peek', { targetId: j2.playerId });
  assert(peek.ok && peek.peekRequest === 10, 'Взгляд в душу: виден запрос Ёжа (10%)');
  const peek2 = await emit(p1, 'tragedy:peek', { targetId: j3.playerId });
  assert(!peek2.ok, 'Взгляд одноразовый');
} else {
  const noPeek = await emit(p1, 'tragedy:peek', { targetId: j2.playerId });
  assert(!noPeek.ok, 'без артефакта Взгляд недоступен');
}
await emit(p3, 'tragedy:request', { share: 10 });
await wait(2600);
assert(hostState.game.phase === 'results', 'финал раскрыт → RESULTS');
const t1 = hostState.game.tragedy;
assert(t1.limit === 103.5, `адаптивный лимит 100+(7-0)/2=103.5 (получено ${t1.limit})`);
const expectedTotal1 = 30 + (p1Artifact === 'double_request' ? 10 : 0);
assert(t1.totalRequests === expectedTotal1, `сумма запросов ${expectedTotal1} (Двойной запрос учтён)`);
assert(t1.exploded === false, 'котел стабилен');
assert(t1.winnerId === j1.playerId, 'победил Лиса: капитал 5+15=20 > 7 > 0');
assert(t1.requests.length === 3, 'запросы раскрыты в результатах');

// ===== МАТЧ 2: взрыв котла =====
await emit(host, 'game:reset');
await wait(150);
assert(hostState.game.phase === 'lobby', 'новый матч из лобби');
await emit(host, 'game:start');
await wait(150);
await emit(p1, 'focal:answer', { answer: 'кот' });
await emit(p2, 'focal:answer', { answer: 'кот' });
await emit(p3, 'focal:answer', { answer: 'кот' });
await wait(2600);
assert(insightsOf(j1.playerId) === 15 && insightsOf(j2.playerId) === 17 && insightsOf(j3.playerId) === 10, 'раунд 2: все в большинстве (+10)');
await wait(12500);
assert(hostState.game.phase === 'auction', 'аукцион матча 2');
await emit(p1, 'auction:bid', { bid: 0 });
await emit(p2, 'auction:bid', { bid: 0 });
await emit(p3, 'auction:bid', { bid: 10 });
await wait(20500);
assert(hostState.game.auction.winnerId === j3.playerId, 'аукцион выиграл Сова (ставка 10)');
const p3Artifact = artifactOf(p3State, j3.playerId);
assert(ARTIFACT_IDS.includes(p3Artifact), `артефакт Совы: ${p3Artifact}`);
assert(insightsOf(j1.playerId) === 15 && insightsOf(j2.playerId) === 17 && insightsOf(j3.playerId) === 0, 'ставки матча 2 сгорели');

await wait(8500);
assert(hostState.game.phase === 'act3_tragedy', 'финал матча 2');
await emit(p1, 'tragedy:declare', { share: 50 });
await emit(p2, 'tragedy:declare', { share: 50 });
await emit(p3, 'tragedy:declare', { share: 50 });
await wait(2600);
await emit(p1, 'tragedy:request', { share: 60 });
await emit(p2, 'tragedy:request', { share: 60 });
await emit(p3, 'tragedy:request', { share: 0 });
await wait(2600);
assert(hostState.game.phase === 'results', 'финал матча 2 раскрыт');
const t2 = hostState.game.tragedy;
const eff1 = p1Artifact === 'double_request' ? 120 : 60;
assert(t2.limit === 108.5, `лимит матча 2: 100+(17-0)/2=108.5 (получено ${t2.limit})`);
assert(t2.totalRequests === eff1 + 60, `сумма ${eff1 + 60} > лимита`);
assert(t2.exploded === true, 'КОТЕЛ ВЗОРВАЛСЯ 💥');

const shields = [
  ...(p1Artifact === 'shield_chaos' ? [{ id: j1.playerId, eff: eff1 }] : []),
  ...(p3Artifact === 'shield_chaos' ? [{ id: j3.playerId, eff: 0 }] : []),
];
const expectedWinner2 =
  shields.length > 0
    ? shields.sort((a, b) => a.eff - b.eff)[0].id
    : j3.playerId;
assert(t2.winnerId === expectedWinner2, 'при взрыве победил минимальный запрос (Щит хаоса учтён)');

if (p3Artifact === 'raccoon_legacy') {
  assert(insightsOf(j1.playerId) === 9 && insightsOf(j3.playerId) === 6, 'Наследие енота: +6 (20% капитала 30) от Лисы к Сове');
  assert(t2.legacyTransfers.length === 1 && t2.legacyTransfers[0].amount === 6, 'трансфер зафиксирован');
} else {
  assert(insightsOf(j1.playerId) === 15 && insightsOf(j3.playerId) === 0, 'без енота капиталы не перераспределены');
}

// ===== сброс, реконнект, закрытие =====
await emit(host, 'game:reset');
await wait(150);
assert(hostState.game.phase === 'lobby' && hostState.game.tragedy === null, 'сброс очищает финал');
assert(artifactOf(p1State, j1.playerId) === p1Artifact, 'артефакт переживает сброс');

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
