import { io } from 'socket.io-client';

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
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

const host = await connect();
let hostState = null;
host.on('room:state', (s) => (hostState = s));
const sockets = [await connect(), await connect(), await connect()];
const states = [null, null, null];
sockets.forEach((s, i) => s.on('room:state', (st) => (states[i] = st)));
const names = ['Лиса', 'Ёж', 'Сова'];

// Одна комната на весь тест: game:reset обнуляет банки и указатель диктатора,
// после сброса первый диктатор выбирается заново.
const created = await emit(host, 'room:create', { duration: 30 });
assert(created.ok, `комната ${created.code}`);
const ids = [];
for (let i = 0; i < 3; i++) {
  const j = await emit(sockets[i], 'room:join', { code: created.code, name: names[i] });
  assert(j.ok, `${names[i]} вошёл`);
  ids.push(j.playerId);
}
const insightsOf = (id) => hostState.players.find((p) => p.id === id).insights;

// Играем матчи в той же комнате, пока в ротации не выпадет profit-sharing.
async function waitForProfitRound() {
  for (let attempt = 0; attempt < 12; attempt++) {
    await emit(host, 'game:start');
    await wait(150);
    assert(hostState.game.phase === 'act1_focal', 'раунд 1: фокальные точки');
    for (const s of sockets) await emit(s, 'focal:answer', { answer: 'кот' });
    await wait(2600);
    await wait(12500);
    if (hostState.game.phase === 'profit_dictator') return;
    await emit(host, 'game:reset');
    await wait(150);
  }
  throw new Error('FAIL: profit-sharing не выпал в ротации за 12 попыток');
}

function findDictator() {
  const dictIdx = states.findIndex((s, i) => s.game.profit.dictatorId === ids[i]);
  assert(dictIdx >= 0, 'диктатор видит свою роль на телефоне');
  assert(
    states.filter((s, i) => s.game.profit.dictatorId === ids[i]).length === 1,
    'ровно один диктатор',
  );
  assert(hostState.game.profit.dictatorId === null, 'ТВ не знает, кто диктатор');
  return dictIdx;
}

// ===== Сценарий 1: справедливое предложение принято =====
await waitForProfitRound();
const left = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(left > 28000 && left <= 30000, `таймер диктатора 30с (${left}ms)`);
const dictIdx = findDictator();
const firstDictatorId = ids[dictIdx];
const dictSocket = sockets[dictIdx];
const otherSocket = sockets[(dictIdx + 1) % 3];
let before = ids.map(insightsOf);

const incomplete = await emit(dictSocket, 'profit:propose', {
  shares: ids.slice(0, 2).map((id) => ({ playerId: id, amount: 15 })),
});
assert(!incomplete.ok, 'неполное предложение отклоняется');
const notDictator = await emit(otherSocket, 'profit:propose', {
  shares: ids.map((id) => ({ playerId: id, amount: 10 })),
});
assert(!notDictator.ok, 'не-диктатор не может отправить предложение');
const badTotal = await emit(dictSocket, 'profit:propose', {
  shares: ids.map((id, i) => ({ playerId: id, amount: i === 0 ? 29 : 0 })),
});
assert(!badTotal.ok, 'сумма не 30 отклоняется');
const fractional = await emit(dictSocket, 'profit:propose', {
  shares: ids.map((id, i) => ({ playerId: id, amount: i === 0 ? 10.5 : 9.75 })),
});
assert(!fractional.ok, 'дробные доли отклоняются');
const negative = await emit(dictSocket, 'profit:propose', {
  shares: ids.map((id, i) => ({ playerId: id, amount: i === 0 ? 40 : -5 })),
});
assert(!negative.ok, 'отрицательные доли отклоняются');

const equalShares = ids.map((id) => ({ playerId: id, amount: 10 }));
const okProposal = await emit(dictSocket, 'profit:propose', { shares: equalShares });
assert(okProposal.ok, 'справедливое предложение 10/10/10 принято сервером');
await wait(200);
assert(hostState.game.phase === 'profit_proposal', 'фаза предложения');
assert(hostState.game.profit.dictatorId === null, 'предложение анонимно на ТВ');
assert(
  hostState.game.profit.proposal.every((s) => s.amount === 10),
  'распределение видно всем',
);
await wait(8500);
assert(hostState.game.phase === 'profit_voting', 'фаза голосования');
const voteLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(voteLeft > 18000 && voteLeft <= 20000, `таймер голосования 20с (${voteLeft}ms)`);
const badVote = await emit(sockets[0], 'profit:vote', { accept: 'yes' });
assert(!badVote.ok, 'некорректный голос отклоняется');
for (const s of sockets) await emit(s, 'profit:vote', { accept: true });
await wait(2600);
assert(hostState.game.phase === 'profit_results', 'результаты дележа');
let profit = hostState.game.profit;
assert(profit.accepted === true, 'предложение принято');
assert(profit.acceptCount === 3 && profit.rejectCount === 0, 'голоса 3:0');
assert(profit.dictatorId === firstDictatorId, 'диктатор раскрыт верно');
let after = ids.map(insightsOf);
assert(after.every((v, i) => v === before[i] + 10), 'выплаты по 10 каждому');
await wait(12500);
assert(
  ['who_vote', 'pd_subround1', 'fake_artist_drawing', 'auction'].includes(hostState.game.phase),
  'после profit-sharing матч продолжается',
);
await emit(host, 'game:reset');
await wait(150);
assert(hostState.game.profit === null, 'сброс очищает profit');
assert(
  hostState.players.every((p) => p.insights === 0 && p.score === 0 && p.artifact === null),
  'сброс обнуляет insights, score и артефакты',
);

// ===== Сценарий 2: после сброса диктатор выбирается заново + все отклоняют, пул сгорает =====
await waitForProfitRound();
const dictIdx2 = findDictator();
const dictSocket2 = sockets[dictIdx2];
before = ids.map(insightsOf);
assert(
  before.every((v) => v === 10),
  'банк нового матча = только фокальный раунд (10), прошлый матч не наследуется',
);
const greedy = ids.map((id) => ({
  playerId: id,
  amount: id === ids[dictIdx2] ? 30 : 0,
}));
const okGreedy = await emit(dictSocket2, 'profit:propose', { shares: greedy });
assert(okGreedy.ok, 'жадное предложение 30/0/0 валидно по сумме');
await wait(200);
assert(hostState.game.phase === 'profit_proposal', 'жадное предложение показано анонимно');
assert(hostState.game.profit.dictatorId === null, 'ТВ по-прежнему не знает диктатора');
await wait(8500);
assert(hostState.game.phase === 'profit_voting', 'голосование по жадному предложению');
for (const s of sockets) await emit(s, 'profit:vote', { accept: false });
await wait(2600);
assert(hostState.game.phase === 'profit_results', 'результаты отклонения');
profit = hostState.game.profit;
assert(profit.accepted === false, 'предложение отклонено');
assert(profit.acceptCount === 0 && profit.rejectCount === 3, 'голоса 0:3');
assert(profit.dictatorId === ids[dictIdx2], 'диктатор раскрыт верно');
after = ids.map(insightsOf);
assert(after.every((v, i) => v === before[i]), 'все Инсайты сгорели — никто ничего не получил');
await wait(12500);

await emit(host, 'game:reset');
await wait(150);
host.disconnect();
sockets.forEach((s) => s.disconnect());
console.log('\nPROFIT SHARING SMOKE PASSED ✅');
process.exit(0);