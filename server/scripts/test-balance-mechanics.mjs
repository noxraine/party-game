// In-process проверки механики balance-rules (виртуальные часы, без сокетов):
// ничья фокальных, сброс банков/указателя диктатора, ротация диктатора по кругу,
// предложение только среди подключённых, взрыв котла при сумме запросов 0,
// полосы PD из констант. Числа — текущие черновые значения, не финальный баланс.
import {
  INSIGHTS_TIE,
  PD_INTERMISSION_DURATION_MS,
  PD_SECOND_MULTIPLIER,
  POT_LIMIT_BASE,
  POT_LIMIT_GAP_FACTOR,
  POT_LIMIT_PER_PLAYER,
  PROFIT_POOL,
} from '@party-game/shared';
import { getRoom, initRooms, setPlayerConnected, updateRoom } from '../src/rooms';
import { createRng, createVirtualClock, setClock } from '../src/runtime';
import { dispatch } from '../src/commands';
import * as focal from '../games/focal-points';
import * as pd from '../games/prisoners-dilemma';
import * as profit from '../games/profit-sharing';
import * as tragedy from '../games/tragedy-of-commons';

const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};

const clock = createVirtualClock(1_000_000);
setClock(clock);
initRooms({ onChange: () => {}, onClosed: () => {} });
// Ручное управление фазами: после раскрытия ничего не запускаем автоматически.
focal.setAfterReveal(() => {});
pd.setAfterReveal(() => {});
profit.setAfterReveal(() => {});

const transport = { join() {}, leave() {}, sendFullState() {} };
let roomSeq = 0;

function makeRoom(seed, n) {
  const code = `T${(roomSeq++).toString(36).toUpperCase()}${seed}`;
  const host = { id: `${code}-host` };
  const created = dispatch(host, 'room:create', { duration: 10 }, transport, {
    forceRoom: { code, seed },
  });
  assert(created.ok, `комната ${code} создана`);
  const ids = [];
  const conns = [];
  for (let i = 0; i < n; i++) {
    const conn = { id: `${code}-p${i}` };
    const joined = dispatch(conn, 'room:join', { code, name: `P${i}` }, transport);
    if (!joined.ok) throw new Error(`join: ${joined.error}`);
    ids.push(joined.playerId);
    conns.push(conn);
  }
  return { code, host, ids, conns };
}

const fire = (code) => {
  if (!clock.fireNext(code)) throw new Error(`FAIL: нет таймера комнаты ${code}`);
};
const players = (code) => getRoom(code).players;
const insightsOf = (code, id) => players(code).find((p) => p.id === id).insights;
const setPhase = (code, phase) =>
  updateRoom(code, (r) => ({ ...r, game: { ...r.game, phase } }));

// ===== Константы: текущие черновые значения на месте =====
assert(INSIGHTS_TIE === 10, 'INSIGHTS_TIE = 10 (черновик)');
assert(POT_LIMIT_BASE === 100 && POT_LIMIT_PER_PLAYER === 0 && POT_LIMIT_GAP_FACTOR === 0.5, 'константы лимита котла = 100/0/0.5');
assert(PROFIT_POOL === 30 && PD_SECOND_MULTIPLIER === 1.5, 'PROFIT_POOL = 30, PD_SECOND_MULTIPLIER = 1.5');
assert(PD_INTERMISSION_DURATION_MS === 30_000, 'интермиссия PD = 30с');

// ===== Фокальные: ничья 2–2 структурно отделена, платит как большинство =====
{
  const r = makeRoom(101, 4);
  dispatch(r.host, 'game:start', undefined, transport);
  assert(getRoom(r.code).game.phase === 'act1_focal', 'фокальные стартовали');
  ['кот', 'кот', 'банан', 'банан'].forEach((answer, i) =>
    dispatch(r.conns[i], 'focal:answer', { answer }, transport));
  fire(r.code);
  const game = getRoom(r.code).game;
  assert(game.phase === 'reveal', 'раскрытие фокальных');
  assert(game.focal.groups.every((g) => !g.majority), 'ничья 2–2: большинства нет ни у одной группы');
  assert(players(r.code).every((p) => p.insights === INSIGHTS_TIE), 'ничья 2–2 платит INSIGHTS_TIE всем лидерам');
}
{
  const r = makeRoom(102, 3);
  dispatch(r.host, 'game:start', undefined, transport);
  ['кот', 'кот', 'банан'].forEach((answer, i) =>
    dispatch(r.conns[i], 'focal:answer', { answer }, transport));
  fire(r.code);
  const game = getRoom(r.code).game;
  const majority = game.focal.groups.filter((g) => g.majority);
  assert(majority.length === 1 && majority[0].count === 2, 'единственный лидер — большинство');
  assert(
    insightsOf(r.code, r.ids[0]) === 10 && insightsOf(r.code, r.ids[1]) === 10 && insightsOf(r.code, r.ids[2]) === 1,
    'большинство 10/10/1 не изменилось',
  );
}

// ===== game:reset обнуляет банки, артефакты и указатель диктатора =====
{
  const r = makeRoom(103, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p) => ({ ...p, insights: 25, artifact: 'shield_chaos' })),
  }));
  dispatch(r.host, 'game:reset', undefined, transport);
  assert(
    players(r.code).every((p) => p.insights === 0 && p.score === 0 && p.artifact === null),
    'game:reset обнулил insights, score и артефакты',
  );
  assert(getRoom(r.code).game.phase === 'lobby', 'game:reset вернул в lobby');
}

// ===== Диктатор: ротация по кругу, отключённый пропускается без random =====
{
  const r = makeRoom(104, 3);
  profit.startRound(r.code);
  const d1 = profit.getDictatorId(r.code);
  const i1 = r.ids.indexOf(d1);
  const nextId = r.ids[(i1 + 1) % 3];
  const afterNextId = r.ids[(i1 + 2) % 3];

  // Указатель задан, но следующий игрок отключён → ход по кругу к afterNext.
  setPhase(r.code, 'intermission');
  setPlayerConnected(r.code, nextId, false);
  profit.startRound(r.code);
  assert(profit.getDictatorId(r.code) === afterNextId, 'отключённый следующий диктатор пропущен по кругу (без random)');

  // Предложение только среди подключённых.
  const allThree = r.ids.map((id) => ({ playerId: id, amount: 10 }));
  const bad = profit.submitProposal(r.code, afterNextId, allThree);
  assert(!bad.ok, 'предложение с отключённым игроком отклоняется');
  const participants = [afterNextId, d1];
  const ok = profit.submitProposal(r.code, afterNextId, [
    { playerId: afterNextId, amount: 20 },
    { playerId: d1, amount: 10 },
  ]);
  assert(ok.ok, 'предложение среди подключённых принято');
  assert(getRoom(r.code).game.profit.proposal.length === 2, 'в предложении только подключённые');
  fire(r.code); // proposal → voting
  assert(getRoom(r.code).game.phase === 'profit_voting', 'голосование началось');
  const beforeDisconnected = insightsOf(r.code, nextId);
  profit.submitVote(r.code, afterNextId, true);
  profit.submitVote(r.code, d1, false);
  fire(r.code); // early vote → results
  const profitState = getRoom(r.code).game.profit;
  assert(profitState.accepted === true && profitState.acceptCount === 1, '1 «за» из 2 участников — принято (порог 1/2)');
  assert(insightsOf(r.code, afterNextId) === 20 && insightsOf(r.code, d1) === 10, 'выплаты только подключённым участникам');
  assert(insightsOf(r.code, nextId) === beforeDisconnected, 'отключённому ничего не начислено');
  assert(participants.every((id) => players(r.code).find((p) => p.id === id).connected), 'участники подключены');

  // Указатель = (индекс выбранного диктатора + 1) % N: за afterNext по кругу — d1.
  setPlayerConnected(r.code, nextId, true);
  setPhase(r.code, 'intermission');
  profit.startRound(r.code);
  assert(profit.getDictatorId(r.code) === d1, 'ротация внутри матча продолжается по указателю');
}

// ===== После game:reset указатель сброшен: первый диктатор — случайный заново =====
{
  // Сид подбираем так, чтобы случайный перевыбор отличался от указателя ротации.
  let seed = 1;
  let firstIdx = 0;
  let secondIdx = 0;
  for (;;) {
    const rng = createRng(seed);
    firstIdx = Math.floor(rng() * 3);
    secondIdx = Math.floor(rng() * 3);
    if (secondIdx !== (firstIdx + 1) % 3) break;
    seed++;
  }
  const r = makeRoom(seed, 3);
  profit.startRound(r.code);
  assert(profit.getDictatorId(r.code) === r.ids[firstIdx], 'первый диктатор — случайный (сид известен)');
  dispatch(r.host, 'game:reset', undefined, transport);
  profit.startRound(r.code);
  assert(
    profit.getDictatorId(r.code) === r.ids[secondIdx],
    'после сброса диктатор выбирается заново случайно, а не по указателю',
  );
}

// ===== Трагедия: сумма запросов 0 → взрыв, победителя нет =====
{
  const r = makeRoom(105, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({ ...p, insights: 10 + i * 5 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // declare → request (молчание)
  fire(r.code); // request → resolve (все запросы 0)
  const t = getRoom(r.code).game.tragedy;
  assert(getRoom(r.code).game.phase === 'results', 'трагедия раскрыта');
  assert(t.totalRequests === 0 && t.exploded === true && t.winnerId === null, 'сумма запросов 0 → взрыв, winnerId null');
  assert(t.limit === 100 + 10 / 2, 'лимит численно прежний: 100 + gap/2');
}
{
  const r = makeRoom(106, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p) => ({ ...p, insights: 10 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 30));
  fire(r.code);
  r.conns.forEach((c) => tragedy.submitRequest(r.code, c.playerId, 10));
  fire(r.code);
  const t = getRoom(r.code).game.tragedy;
  assert(t.totalRequests === 30 && t.exploded === false && t.winnerId !== null, '0 < сумма ≤ лимита — без взрыва, победитель есть');
}
{
  const fake = (insights) => insights.map((v, i) => ({
    id: `p${i}`, name: `P${i}`, emoji: '🦊', score: 0, insights: v,
    artifact: null, connected: true, joinedAt: 0,
  }));
  assert(tragedy.calculateAdaptiveLimit([]) === 0, 'пустой список → лимит 0');
  for (const n of [2, 4, 8]) {
    for (const gap of [0, 5, 7]) {
      const insights = Array.from({ length: n }, (_, i) => (i === 0 ? 10 + gap : 10));
      const expected = POT_LIMIT_BASE + POT_LIMIT_PER_PLAYER * n + gap * POT_LIMIT_GAP_FACTOR;
      assert(
        tragedy.calculateAdaptiveLimit(fake(insights)) === expected && expected === 100 + gap / 2,
        `лимит n=${n} gap=${gap}: формула из констант = 100 + gap/2`,
      );
    }
  }
  assert(tragedy.determineWinner('X', [], 0, 100) === null, 'determineWinner: пустой список → null');
}

// ===== PD: полосы из констант, молчание = сотрудничество, округление ×1.5 =====
{
  const ids = ['a', 'b', 'c', 'd'];
  const picks = (k) => new Map(ids.slice(0, k).map((id) => [id, 'betray']));
  const amounts = (k, mult = 1) =>
    pd.calculatePayouts(ids, picks(k), mult).map((r) => r.amount);
  assert(JSON.stringify(amounts(0)) === JSON.stringify([5, 5, 5, 5]), 'k=0: все +5');
  assert(JSON.stringify(amounts(1)) === JSON.stringify([15, -5, -5, -5]), 'k=1: +15/−5');
  assert(JSON.stringify(amounts(2)) === JSON.stringify([8, 8, -8, -8]), 'k=2: +8/−8');
  assert(JSON.stringify(amounts(3)) === JSON.stringify([8, 8, 8, -8]), '3≤k≤N−1: +8/−8');
  assert(JSON.stringify(amounts(4)) === JSON.stringify([-3, -3, -3, -3]), 'k=N: все −3');
  assert(JSON.stringify(amounts(0, 1.5)) === JSON.stringify([8, 8, 8, 8]), '×1.5: 5→8');
  assert(JSON.stringify(amounts(1, 1.5)) === JSON.stringify([23, -8, -8, -8]), '×1.5: 15→23, −5→−8 (симметричное округление)');
  assert(JSON.stringify(amounts(4, 1.5)) === JSON.stringify([-5, -5, -5, -5]), '×1.5: −3→−5');
  assert(
    pd.calculatePayouts(ids, new Map(), 1).every((r) => r.choice === 'cooperate' && r.amount === 5),
    'молчание = сотрудничество',
  );
}

// ===== PD: интермиссия 30с, betrayerCount в серверном состоянии =====
{
  const r = makeRoom(107, 3);
  pd.startRound(r.code);
  pd.submitChoice(r.code, r.ids[0], 'betray');
  pd.submitChoice(r.code, r.ids[1], 'cooperate');
  pd.submitChoice(r.code, r.ids[2], 'cooperate');
  fire(r.code);
  const game = getRoom(r.code).game;
  assert(game.phase === 'pd_intermission', 'PD: интермиссия после раунда 1');
  assert(game.timerEndsAt - clock.now() === PD_INTERMISSION_DURATION_MS, 'таймер интермиссии 30с');
  assert(game.pd.first.betrayerCount === 1, 'betrayerCount = 1 в состоянии раунда');
  fire(r.code);
  assert(getRoom(r.code).game.phase === 'pd_subround2', 'PD: раунд 2 после обсуждения');
}

console.log('\nBALANCE MECHANICS TEST PASSED ✅');
process.exit(0);