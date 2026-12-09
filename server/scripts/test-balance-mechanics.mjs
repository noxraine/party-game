// In-process проверки механики balance-rules (виртуальные часы, без сокетов):
// ничья фокальных, сброс банков/указателя диктатора, ротация диктатора по кругу,
// предложение только среди подключённых, взрыв котла при сумме запросов 0,
// полосы PD из констант, запечатанный бокс аукциона. Числа утверждены владельцем (t24u).
// «Котёл с запасом» (t40u): declare → reveal → request,
// pot = clamp(floor((1+TRAGEDY_POT_MARGIN)·S), TRAGEDY_POT_MIN, L0).
import {
  ARTIFACTS,
  GOLD_VEIN_INSIGHTS,
  INSIGHTS_TIE,
  PD_INTERMISSION_DURATION_MS,
  PD_SECOND_MULTIPLIER,
  POT_LIMIT_BASE,
  POT_LIMIT_GAP_FACTOR,
  POT_LIMIT_PER_PLAYER,
  POT_LIMIT_SQRT_COEFF,
  potParamsForN,
  PROFIT_POOL,
  RACCOON_SHARE_PERCENT,
  TRAGEDY_DECLARE_DURATION_MS,
  TRAGEDY_POSITION_DURATION_MS,
  TRAGEDY_POT_MARGIN,
  TRAGEDY_POT_MIN,
  TRAGEDY_POT_REVEAL_DURATION_MS,
} from '@party-game/shared';
import { getRoom, initRooms, setPlayerConnected, updateRoom } from '../src/rooms';
import { createRng, createVirtualClock, setClock } from '../src/runtime';
import { dispatch } from '../src/commands';
import * as focal from '../games/focal-points';
import * as pd from '../games/prisoners-dilemma';
import * as profit from '../games/profit-sharing';
import * as auction from '../games/auction';
import * as tragedy from '../games/tragedy-of-commons';

// Симуляционный крючок setPotParamsForSim разрешён только в sim-режиме.
process.env.PARTY_GAME_SIM = '1';

const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};

const expectedPot = (sum, limit, margin = TRAGEDY_POT_MARGIN) =>
  Math.min(limit, Math.max(TRAGEDY_POT_MIN, Math.floor((1 + margin) * sum)));
// Снимки N=2 считают котёл по записи таблицы potParamsForN(2), не по TRAGEDY_POT_MARGIN.
const MARGIN_N2 = potParamsForN(2).margin;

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

// ===== Константы: утверждённые значения (t24u) =====
assert(INSIGHTS_TIE === 1, 'INSIGHTS_TIE = 1');
assert(
  POT_LIMIT_BASE === 0 && POT_LIMIT_PER_PLAYER === 0 && POT_LIMIT_SQRT_COEFF === 110 && POT_LIMIT_GAP_FACTOR === 0.5,
  'константы лимита котла = 0/0/110/0.5 (t58u: 110·√N + gap/2)',
);
assert(PROFIT_POOL === 30 && PD_SECOND_MULTIPLIER === 2, 'PROFIT_POOL = 30, PD_SECOND_MULTIPLIER = 2');
assert(PD_INTERMISSION_DURATION_MS === 30_000, 'интермиссия PD = 30с');
assert(GOLD_VEIN_INSIGHTS === 8, 'GOLD_VEIN_INSIGHTS = 8');
assert(
  ARTIFACTS.length === 5 && !ARTIFACTS.some((a) => a.id === 'double_request'),
  'пул бокса: ровно 5 предметов, double_request выведен',
);

// ===== Таблица параметров котла по N (t70u, предварительно, на утверждение владельца) =====
for (let n = 2; n <= 10; n++) {
  const p = potParamsForN(n);
  const k = n === 10 ? 120 : 110;
  const margin = n === 2 ? 0.3 : n === 9 || n === 10 ? 0.4 : 0.5; // N=9 — предварительно t73u
  assert(p.k === k && p.margin === margin, `potParamsForN(${n}) = ${k}/${margin}`);
}
assert(
  JSON.stringify(potParamsForN(1)) === JSON.stringify(potParamsForN(2)) &&
    JSON.stringify(potParamsForN(11)) === JSON.stringify(potParamsForN(10)),
  'potParamsForN: N≤1 → запись N=2, N>10 → запись N=10',
);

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
  profit.submitVote(r.code, d1, true);
  fire(r.code); // early vote → results
  const profitState = getRoom(r.code).game.profit;
  assert(profitState.accepted === true && profitState.acceptCount === 2, '2 «за» из 2 участников — принято (N=2: ультиматум, t70u)');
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

// ===== N=2: ультиматум (t70u, предварительно) — 1 «за» из 2 отклоняется =====
{
  const r = makeRoom(121, 2);
  profit.startRound(r.code);
  const dict = profit.getDictatorId(r.code);
  const other = r.ids.find((id) => id !== dict);
  const ok = profit.submitProposal(r.code, dict, [
    { playerId: dict, amount: 20 },
    { playerId: other, amount: 10 },
  ]);
  assert(ok.ok, 'N=2: предложение диктатора зафиксировано');
  fire(r.code); // proposal → voting
  profit.submitVote(r.code, dict, true);
  profit.submitVote(r.code, other, false);
  fire(r.code); // early vote → results
  const profitState = getRoom(r.code).game.profit;
  assert(profitState.accepted === false && profitState.acceptCount === 1, 'N=2: 1 «за» из 2 — отклонено (ультиматум t70u)');
  assert(insightsOf(r.code, dict) === 0 && insightsOf(r.code, other) === 0, 'N=2: отклонено — выплат нет');
}

// ===== Трагедия: явные запросы 0 → взрыв, победителя нет =====
{
  const r = makeRoom(105, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({ ...p, insights: 10 + i * 5 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  fire(r.code); // declare → reveal (молчание)
  fire(r.code); // reveal → request
  // Молчание больше не даёт 0 (R2): для суммы 0 все подают явный 0.
  r.conns.forEach((c) => tragedy.submitRequest(r.code, c.playerId, 0));
  fire(r.code); // request → resolve (все явные запросы 0)
  const t = getRoom(r.code).game.tragedy;
  assert(getRoom(r.code).game.phase === 'results', 'трагедия раскрыта');
  assert(t.totalRequests === 0 && t.exploded === true && t.winnerId === null, 'явные запросы 0 → взрыв, winnerId null');
  const l0Silence = POT_LIMIT_SQRT_COEFF * Math.sqrt(3) + 10 / 2;
  const fairSilence = Math.floor(l0Silence / 3);
  assert(t.limit === l0Silence, `лимит: ${POT_LIMIT_SQRT_COEFF}·√3 + gap/2`);
  // Молчание: всем подставлена справедливая доля floor(L0/3), S = 3·доля,
  // floor((1+MARGIN)·S) > L0 → котёл = L0.
  assert(
    t.declarations.length === 3 && t.declarations.every((d) => d.defaulted === true && d.share === fairSilence),
    `молчание → defaulted: справедливая доля ${fairSilence} каждому`,
  );
  assert(t.declaredSum === fairSilence * 3 && t.pot === t.limit, 'верхний clamp: pot = L0');
  assert(t.overDeclaredCount === 0 && t.overDeclaredTotal === 0, 'запросы 0 не превышают дефолтов');
}
{
  const r = makeRoom(106, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p) => ({ ...p, insights: 10 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 30));
  fire(r.code); // declare → reveal (досрочно, все зафиксировали)
  fire(r.code); // reveal → request
  r.conns.forEach((c) => tragedy.submitRequest(r.code, c.playerId, 10));
  fire(r.code);
  const t = getRoom(r.code).game.tragedy;
  assert(t.totalRequests === 30 && t.exploded === false && t.winnerId !== null, '0 < сумма ≤ котла — без взрыва, победитель есть');
  assert(t.declaredSum === 90 && t.pot === expectedPot(90, t.limit), 'S=90 → pot = clamp(floor((1+MARGIN)·90), MIN, L0)');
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
      const expected = POT_LIMIT_SQRT_COEFF * Math.sqrt(n) + gap * POT_LIMIT_GAP_FACTOR;
      assert(
        tragedy.calculateAdaptiveLimit(fake(insights)) === expected,
        `лимит n=${n} gap=${gap}: формула из констант = k·√n + gap·GAP_FACTOR`,
      );
    }
  }
  const offline = { ...fake([100])[0], id: 'off', connected: false };
  assert(
    tragedy.calculateAdaptiveLimit([...fake([10, 12]), offline]) === POT_LIMIT_SQRT_COEFF * Math.sqrt(2) + 2 * POT_LIMIT_GAP_FACTOR,
    'отключённый не входит ни в N, ни в gap: k·√2 + 2/2',
  );
  assert(tragedy.calculateAdaptiveLimit([offline]) === 0, 'нет подключённых → лимит 0');
  assert(tragedy.determineWinner('X', [], 0, 100) === null, 'determineWinner: пустой список → null');
}

// ===== calculatePot: чистая формула котла с запасом (t40u) =====
{
  assert(
    TRAGEDY_POT_MARGIN === 0.5 && TRAGEDY_POT_MIN === 100 && TRAGEDY_POT_REVEAL_DURATION_MS === 12_000,
    'константы котла: margin 0.5 (t58u), min 100, reveal 12с',
  );
  const entry = (i, declaration, opts = {}) => ({
    playerId: `p${i}`,
    insights: opts.insights ?? 10,
    hasDoubleRequest: opts.double ?? false,
    declaration,
  });
  const l0n2 = POT_LIMIT_SQRT_COEFF * Math.sqrt(2);
  const fair2 = Math.floor(l0n2 / 2); // 77

  const small = tragedy.calculatePot([entry(0, 0), entry(1, 0)]);
  assert(
    small.limit === l0n2 && small.sum === 0 && small.pot === TRAGEDY_POT_MIN,
    'нижний clamp: S=0 → pot = MIN при L0 > MIN',
  );
  const big = tragedy.calculatePot([entry(0, 100), entry(1, 100)]);
  assert(big.sum === 200 && big.pot === big.limit, 'верхний clamp: floor((1+MARGIN)·200) > L0 → pot = L0');
  const solo = tragedy.calculatePot([entry(0, 0)]);
  assert(
    solo.limit === POT_LIMIT_SQRT_COEFF && solo.pot === Math.min(TRAGEDY_POT_MIN, POT_LIMIT_SQRT_COEFF),
    'n=1, S=0: котёл = min(MIN, L0) из констант',
  );
  const empty = tragedy.calculatePot([]);
  assert(empty.limit === 0 && empty.pot === 0 && empty.sum === 0, 'пустой снимок → всё 0');

  const def = tragedy.calculatePot([entry(0, 30), entry(1, null)]);
  assert(
    def.declarations[1].share === fair2 && def.declarations[1].defaulted === true && def.declarations[0].defaulted === undefined,
    'не подавший → справедливая доля floor(L0/N), defaulted: true',
  );
  assert(def.sum === 30 + fair2 && def.pot === expectedPot(def.sum, def.limit, MARGIN_N2), `S = 30+${fair2} → pot = clamp(floor((1+MARGIN)·S), MIN, L0)`);

  const dbl = tragedy.calculatePot([entry(0, 30, { double: true }), entry(1, 30)]);
  assert(
    dbl.sum === 90 && dbl.declarations[0].share === 30,
    'double_request: объявление ×2 в сумме, в списке сырое 30',
  );
  const dblDef = tragedy.calculatePot([entry(0, null, { double: true }), entry(1, 30)]);
  assert(dblDef.sum === fair2 + 30, 'double_request: дефолт не удваивается');

  const custom = tragedy.calculatePot([entry(0, 30), entry(1, 30)], { margin: 0.5, min: 50 });
  assert(custom.sum === 60 && custom.pot === 90, 'params: floor(1.5·60) = 90, min 50 не мешает');
  const customMin = tragedy.calculatePot([entry(0, 0), entry(1, 0)], { margin: 0.5, min: 50 });
  assert(customMin.pot === 50, 'params: S=0 → pot = min 50');
}

// ===== PD: полосы из констант, молчание = сотрудничество, множитель ×2 =====
{
  const ids = ['a', 'b', 'c', 'd'];
  const picks = (k) => new Map(ids.slice(0, k).map((id) => [id, 'betray']));
  const amounts = (k, mult = 1) =>
    pd.calculatePayouts(ids, picks(k), mult).map((r) => r.amount);
  assert(JSON.stringify(amounts(0)) === JSON.stringify([5, 5, 5, 5]), 'k=0: все +5');
  assert(JSON.stringify(amounts(1)) === JSON.stringify([15, -5, -5, -5]), 'k=1: +15/−5');
  assert(JSON.stringify(amounts(2)) === JSON.stringify([8, 8, -3, -3]), 'k=2: +8/−3');
  assert(JSON.stringify(amounts(3)) === JSON.stringify([-4, -4, -4, -2]), '3≤k≤N−1 плоская: −4/−2');
  assert(JSON.stringify(amounts(4)) === JSON.stringify([-6, -6, -6, -6]), 'k=N: все −6');
  assert(JSON.stringify(amounts(0, 2)) === JSON.stringify([10, 10, 10, 10]), '×2: 5→10');
  assert(JSON.stringify(amounts(1, 2)) === JSON.stringify([30, -10, -10, -10]), '×2: 15→30, −5→−10');
  assert(JSON.stringify(amounts(4, 2)) === JSON.stringify([-12, -12, -12, -12]), '×2: −6→−12');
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

// ===== Аукционный бокс: запечатан до финала, вскрытие + золотая жила =====
{
  // Сид фиксирует предмет: rng#1 — tie-break победителя, rng#2 — выбор из пула.
  const goldIdx = ARTIFACTS.findIndex((a) => a.id === 'gold_vein');
  let seed = 1;
  for (;;) {
    const rng = createRng(seed);
    rng();
    if (Math.floor(rng() * ARTIFACTS.length) === goldIdx) break;
    seed++;
  }
  const r = makeRoom(seed, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({ ...p, insights: 10 + i })),
    game: { ...room.game, phase: 'reveal' },
  }));
  auction.startAuction(r.code);
  auction.placeBid(r.code, r.ids[0], 4);
  fire(r.code); // auction → auction_reveal
  const revealed = getRoom(r.code);
  assert(
    revealed.game.phase === 'auction_reveal' && revealed.game.auction.winnerId === r.ids[0],
    'бокс достался победителю аукциона',
  );
  assert(revealed.players.every((p) => p.artifact === null), 'до финала артефакт не записан игроку');
  assert(!JSON.stringify(revealed).includes('gold_vein'), 'выбранный предмет не в публичном состоянии');
  assert(insightsOf(r.code, r.ids[0]) === 6, 'ставка сгорела у победителя');
  fire(r.code); // auction_reveal → startTragedy (вскрытие бокса)
  assert(getRoom(r.code).game.phase === 'tragedy_position', 'после вскрытия бокса — экран позиции');
  assert(
    players(r.code).find((p) => p.id === r.ids[0]).artifact === 'gold_vein',
    'бокс вскрыт в начале финала: золотая жила',
  );
  assert(
    insightsOf(r.code, r.ids[0]) === 6 + GOLD_VEIN_INSIGHTS,
    'золотая жила: +8 в банк один раз, до расчёта лимита',
  );
  fire(r.code); // position → declare
  fire(r.code); // declare → reveal (молчание)
  fire(r.code); // reveal → request
  fire(r.code); // request → resolve (дефолты R2)
  const t = getRoom(r.code).game.tragedy;
  assert(t.limit === POT_LIMIT_SQRT_COEFF * Math.sqrt(3) + 3 / 2, `лимит после вскрытия: банки 14/11/12 → ${POT_LIMIT_SQRT_COEFF}·√3 + 3/2`);
}

// ===== Капитал = insights: артефакт не добавляет 15 =====
{
  const r = makeRoom(108, 2);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({
      ...p,
      insights: i === 0 ? 5 : 7,
      artifact: i === 0 ? 'shield_chaos' : null,
    })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 50));
  fire(r.code); // declare → reveal
  fire(r.code); // reveal → request
  r.conns.forEach((c) => tragedy.submitRequest(r.code, c.playerId, 10));
  fire(r.code);
  const t = getRoom(r.code).game.tragedy;
  assert(t.limit === POT_LIMIT_SQRT_COEFF * Math.sqrt(2) + 2 / 2, `лимит ${POT_LIMIT_SQRT_COEFF}·√2 + gap/2`);
  assert(t.pot === expectedPot(100, t.limit, MARGIN_N2), 'S=100 → pot = clamp(floor((1+MARGIN)·100), MIN, L0)');
  assert(t.exploded === false && t.winnerId === r.ids[1], 'побеждает банк 7, а не 5+15 за артефакт');
}

// ===== Пульс котла: агрегат только из поданных запросов =====
{
  const r = makeRoom(109, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p) => ({ ...p, insights: 10 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  fire(r.code); // declare → reveal (молчание)
  fire(r.code); // reveal → request
  assert(tragedy.getRequestSum(r.code) === 0, 'до запросов сумма 0');
  tragedy.submitRequest(r.code, r.ids[0], 7);
  assert(tragedy.getRequestSum(r.code) === 7, 'сумма = поданные запросы');
  tragedy.submitRequest(r.code, r.ids[1], 5);
  assert(tragedy.getRequestSum(r.code) === 12, 'агрегат растёт с каждым запросом');
  assert(
    getRoom(r.code).game.tragedy.requestSum === undefined,
    'в общем состоянии поля нет: только в view держателя',
  );
  fire(r.code); // request → resolve
}

// ===== Экран позиции: 10с, только подключённые, position не в общем состоянии =====
{
  const r = makeRoom(110, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({ ...p, insights: [10, 10, 4][i] })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  const g = getRoom(r.code).game;
  assert(g.phase === 'tragedy_position' && g.tragedy.stage === 'position', 'startTragedy → tragedy_position/position');
  assert(g.timerEndsAt - clock.now() === TRAGEDY_POSITION_DURATION_MS, 'таймер позиции 10с');
  assert(g.tragedy.limit === null && g.tragedy.declarations.length === 0, 'поля финала пусты на старте позиции');
  assert(g.tragedy.position === undefined, 'position не хранится в общем состоянии комнаты');
  const pos0 = tragedy.getPositionFor(r.code, r.ids[0]);
  const pos1 = tragedy.getPositionFor(r.code, r.ids[1]);
  const pos2 = tragedy.getPositionFor(r.code, r.ids[2]);
  assert(
    pos0.role === 'leader' && pos0.gap === 6 && pos1.role === 'leader' && pos1.gap === 6,
    'два лидера с одним max: gap до следующего отличного банка (10−4)',
  );
  assert(pos2.role === 'behind' && pos2.gap === 6, 'отставание до лидера: 10−4');
  assert(tragedy.getPositionFor(r.code, 'нет-такого') === undefined, 'несуществующий игрок без позиции');
  assert(!tragedy.submitDeclaration(r.code, r.ids[0], 30).ok, 'объявление доли в фазе позиции отклоняется');

  // Отключённый не входит в расчёт и не получает позицию; равные банки → tied.
  setPlayerConnected(r.code, r.ids[2], false);
  assert(tragedy.getPositionFor(r.code, r.ids[2]) === undefined, 'отключённый не получает position');
  const tied = tragedy.getPositionFor(r.code, r.ids[0]);
  assert(tied.role === 'tied' && tied.gap === 0, 'все подключённые с равным банком → tied, gap 0');

  fire(r.code); // position → declare
  const after = getRoom(r.code).game;
  assert(after.phase === 'act3_tragedy' && after.tragedy.stage === 'declare', 'после 10с → act3_tragedy/declare');
  assert(after.timerEndsAt - clock.now() === TRAGEDY_DECLARE_DURATION_MS, 'таймер declare как раньше');
  assert(tragedy.getPositionFor(r.code, r.ids[0]) === undefined, 'вне фазы позиции position не рассчитывается');
  assert(tragedy.submitDeclaration(r.code, r.ids[0], 30).ok, 'в declare объявление принимается');

  // Одна кнопка: повторное объявление отклоняется, значения скрыты до reveal.
  const dup = tragedy.submitDeclaration(r.code, r.ids[0], 55);
  assert(!dup.ok && dup.error === 'Объявление уже зафиксировано', 'повторное объявление отклоняется');
  const declared = getRoom(r.code).game.tragedy;
  assert(declared.declaredCount === 1 && declared.declarations.length === 0, 'до reveal только счётчик, значений нет');
  assert(tragedy.getMyDeclaration(r.code, r.ids[0]) === 30, 'своё объявление доступно для view игрока');

  fire(r.code); // declare → reveal
  const rev = getRoom(r.code).game;
  assert(rev.tragedy.stage === 'reveal', 'стадия reveal после declare');
  assert(rev.timerEndsAt - clock.now() === TRAGEDY_POT_REVEAL_DURATION_MS, 'таймер reveal 12с');
  // ids[2] отключён до фиксации → снимок N=2, банки 10/10, gap 0.
  const l0 = POT_LIMIT_SQRT_COEFF * Math.sqrt(2);
  assert(rev.tragedy.limit === l0 && rev.tragedy.declarations.length === 2, 'отключённый до фиксации не в снимке: N=2');
  const fair = Math.floor(l0 / 2); // 77
  assert(
    rev.tragedy.declarations[0].playerId === r.ids[0] && rev.tragedy.declarations[0].share === 30 && !rev.tragedy.declarations[0].defaulted,
    'подавший: сырая доля 30',
  );
  assert(
    rev.tragedy.declarations[1].playerId === r.ids[1] && rev.tragedy.declarations[1].share === fair && rev.tragedy.declarations[1].defaulted === true,
    `молчание → справедливая доля ${fair}, defaulted`,
  );
  assert(rev.tragedy.declaredSum === 30 + fair && rev.tragedy.pot === expectedPot(30 + fair, l0, MARGIN_N2), `S=30+${fair} → pot = clamp(floor((1+MARGIN)·S), MIN, L0)`);
  assert(!tragedy.submitRequest(r.code, r.ids[0], 10).ok, 'запрос на стадии reveal отклоняется');
  fire(r.code); // reveal → request
  assert(getRoom(r.code).game.tragedy.pot === expectedPot(30 + fair, l0, MARGIN_N2), 'котёл остаётся в состоянии на стадии request');
}

// ===== Граница котла: сумма = pot безопасна, pot+1 → взрыв, агрегат превышений =====
{
  const r = makeRoom(111, 2);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p) => ({ ...p, insights: 10 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 30));
  fire(r.code); // declare → reveal
  const pot = expectedPot(60, POT_LIMIT_SQRT_COEFF * Math.sqrt(2), MARGIN_N2);
  assert(getRoom(r.code).game.tragedy.pot === pot, 'S=60 → pot = clamp(floor((1+MARGIN)·60), MIN, L0)');
  fire(r.code); // reveal → request
  const half = Math.floor(pot / 2);
  tragedy.submitRequest(r.code, r.ids[0], pot - half);
  tragedy.submitRequest(r.code, r.ids[1], half);
  fire(r.code); // request → resolve
  const t = getRoom(r.code).game.tragedy;
  assert(t.totalRequests === pot && t.exploded === false && t.winnerId !== null, 'сумма = pot — равенство безопасно');
  assert(t.overDeclaredCount === 2 && t.overDeclaredTotal === pot - 60, 'превышения: сумма запросов − S, оба игрока');
}
{
  const r = makeRoom(112, 2);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({
      ...p,
      insights: 10,
      artifact: i === 1 ? 'shield_chaos' : null,
    })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 30));
  fire(r.code); // declare → reveal
  const pot = expectedPot(60, POT_LIMIT_SQRT_COEFF * Math.sqrt(2), MARGIN_N2);
  fire(r.code); // reveal → request
  const half = Math.floor((pot + 1) / 2);
  tragedy.submitRequest(r.code, r.ids[0], half);
  tragedy.submitRequest(r.code, r.ids[1], pot + 1 - half);
  fire(r.code); // request → resolve
  const t = getRoom(r.code).game.tragedy;
  assert(t.totalRequests === pot + 1 && t.exploded === true, 'сумма pot+1 > pot → взрыв');
  assert(t.winnerId === r.ids[1], 'щит хаоса приоритетнее минимального запроса');
  assert(t.overDeclaredCount === 2 && t.overDeclaredTotal === pot + 1 - 60, 'превышения: сумма запросов − S');
}

// ===== double_request в снимке: объявление ×2 в S, запрос ×2 в сумме, сырые значения в раскрытии =====
{
  const r = makeRoom(113, 2);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({
      ...p,
      insights: 10,
      artifact: i === 0 ? 'double_request' : null,
    })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 30));
  fire(r.code); // declare → reveal
  const rev = getRoom(r.code).game.tragedy;
  assert(rev.declaredSum === 90 && rev.pot === expectedPot(90, rev.limit, MARGIN_N2), 'объявление держателя ×2: S = 60+30 = 90 → pot = clamp(floor((1+MARGIN)·90), MIN, L0)');
  assert(rev.declarations[0].share === 30, 'в раскрытии сырое 30, не 60 (артефакт не палится)');
  fire(r.code); // reveal → request
  tragedy.submitRequest(r.code, r.ids[0], 10);
  tragedy.submitRequest(r.code, r.ids[1], 10);
  fire(r.code); // request → resolve
  const t = getRoom(r.code).game.tragedy;
  assert(t.totalRequests === 30 && t.exploded === false, 'запрос держателя ×2: 20+10 = 30 ≤ pot');
  assert(t.overDeclaredCount === 0 && t.overDeclaredTotal === 0, 'сравнение сырых: 10 ≤ 30 у обоих');
}

// ===== setPotParamsForSim: переопределение margin/min и сброс к константам =====
{
  const playToReveal = (seed) => {
    const r = makeRoom(seed, 2);
    updateRoom(r.code, (room) => ({
      ...room,
      players: room.players.map((p) => ({ ...p, insights: 10 })),
      game: { ...room.game, phase: 'auction_reveal' },
    }));
    tragedy.startTragedy(r.code);
    fire(r.code); // position → declare
    r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 30));
    fire(r.code); // declare → reveal
    return getRoom(r.code).game.tragedy;
  };
  // margin 1 ≠ продакшн-константа, чтобы override был отличим от неё.
  tragedy.setPotParamsForSim({ margin: 1, min: 50 });
  assert(playToReveal(114).pot === 120, 'sim-params: S=60 → floor(2·60) = 120');
  tragedy.setPotParamsForSim(null);
  assert(playToReveal(115).pot === expectedPot(60, POT_LIMIT_SQRT_COEFF * Math.sqrt(2), MARGIN_N2), 'после null снова константы: pot = clamp(floor((1+MARGIN)·60), MIN, L0)');
}

// ===== Отключение после фиксации: котёл не пересчитывается, запрос отключённого = его объявление (R2) =====
{
  const r = makeRoom(116, 2);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p) => ({ ...p, insights: 10 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  r.conns.forEach((c) => tragedy.submitDeclaration(r.code, c.playerId, 30));
  fire(r.code); // declare → reveal
  const pot = expectedPot(60, POT_LIMIT_SQRT_COEFF * Math.sqrt(2), MARGIN_N2);
  assert(getRoom(r.code).game.tragedy.pot === pot, 'котёл зафиксирован по константам');
  setPlayerConnected(r.code, r.ids[1], false);
  fire(r.code); // reveal → request
  assert(getRoom(r.code).game.tragedy.pot === pot, 'отключение после фиксации не пересчитывает котёл');
  tragedy.submitRequest(r.code, r.ids[0], 60);
  fire(r.code); // request → resolve
  const t = getRoom(r.code).game.tragedy;
  assert(t.pot === pot && t.exploded === false, 'сумма 90 ≤ pot, котёл прежний');
  assert(t.totalRequests === 90, 'R5: сумма включает дефолт отключённого: 60+30 = 90');
  const dropped = t.requests.find((q) => q.playerId === r.ids[1]);
  assert(
    dropped.request === 30 && dropped.effective === 30 && dropped.defaulted === true,
    'R2: запрос отключённого = его объявление 30, defaulted',
  );
  assert(t.requests.find((q) => q.playerId === r.ids[0]).defaulted === undefined, 'явный запрос без defaulted');
  assert(t.winnerId === r.ids[0] || t.winnerId === r.ids[1], 'D4: отключённый — полноправный кандидат (равные банки)');
}

// ===== R2/D2: молчание (AFK) → запрос = справедливая доля, сумма = S, без взрыва =====
{
  const r = makeRoom(117, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({ ...p, insights: 10 + i * 5 })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  fire(r.code); // declare → reveal (молчание, дефолтные объявления = справедливая доля)
  fire(r.code); // reveal → request
  assert(getRoom(r.code).game.tragedy.requestsCount === 0, 'R6: requestsCount считает только явные подачи');
  fire(r.code); // request → resolve (никто не подал)
  const t = getRoom(r.code).game.tragedy;
  // Банки 10/15/20: L0 = k·√3 + gap/2, доля floor(L0/3) (при k=110 — 65, не 50 эпохи k=85).
  const fair = Math.floor((POT_LIMIT_SQRT_COEFF * Math.sqrt(3) + 10 / 2) / 3);
  assert(t.totalRequests === fair * 3 && t.exploded === false, `R2/R5: дефолты ${fair}×3 = S = ${fair * 3} ≤ pot = L0, без взрыва`);
  assert(
    t.requests.every((q) => q.request === fair && q.effective === fair && q.defaulted === true),
    `R2: неподавшим подставлена справедливая доля ${fair}, defaulted`,
  );
  assert(t.winnerId === r.ids[2], 'победитель — макс. капитал (банк 20), молчание не даёт бесплатный 0');
  assert(t.overDeclaredCount === 0 && t.overDeclaredTotal === 0, 'R5: дефолт не превышает свою долю');
}

// ===== R3: вне снимка без запроса → 0/0, вне кандидатов победы (капитал и щит) =====
{
  // Без взрыва: у отключённого до фиксации макс. капитал, но он вне снимка.
  const r = makeRoom(118, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({ ...p, insights: [10, 10, 100][i] })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  setPlayerConnected(r.code, r.ids[2], false);
  tragedy.submitDeclaration(r.code, r.ids[0], 30);
  tragedy.submitDeclaration(r.code, r.ids[1], 30);
  fire(r.code); // declare → reveal (снимок N=2)
  fire(r.code); // reveal → request
  tragedy.submitRequest(r.code, r.ids[0], 10);
  tragedy.submitRequest(r.code, r.ids[1], 10);
  fire(r.code); // request → resolve
  const t = getRoom(r.code).game.tragedy;
  assert(t.exploded === false && (t.winnerId === r.ids[0] || t.winnerId === r.ids[1]), 'R3: вне-снимочный богач не побеждает по капиталу');
  const out = t.requests.find((q) => q.playerId === r.ids[2]);
  assert(out.request === 0 && out.effective === 0 && out.defaulted === undefined, 'R3: вне снимка без запроса → 0/0 в раскрытии');
}
{
  // Взрыв: щит хаоса у вне-снимочного не сужает пул — он исключён (R3).
  const r = makeRoom(119, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({
      ...p,
      insights: 10,
      artifact: i === 2 ? 'shield_chaos' : null,
    })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  setPlayerConnected(r.code, r.ids[2], false);
  tragedy.submitDeclaration(r.code, r.ids[0], 30);
  tragedy.submitDeclaration(r.code, r.ids[1], 30);
  fire(r.code); // declare → reveal (снимок N=2)
  fire(r.code); // reveal → request
  tragedy.submitRequest(r.code, r.ids[0], 60);
  tragedy.submitRequest(r.code, r.ids[1], 60);
  fire(r.code); // request → resolve (сумма 120 > pot → взрыв)
  const t = getRoom(r.code).game.tragedy;
  assert(t.exploded === true && (t.winnerId === r.ids[0] || t.winnerId === r.ids[1]), 'R3: щит вне снимка не даёт победу при взрыве');
}

// ===== R7: енот берёт жертву только среди кандидатов, вне-снимочный защищён =====
{
  const r = makeRoom(120, 3);
  updateRoom(r.code, (room) => ({
    ...room,
    players: room.players.map((p, i) => ({
      ...p,
      insights: [50, 100, 20][i],
      artifact: i === 1 ? 'raccoon_legacy' : null,
    })),
    game: { ...room.game, phase: 'auction_reveal' },
  }));
  tragedy.startTragedy(r.code);
  fire(r.code); // position → declare
  setPlayerConnected(r.code, r.ids[2], false);
  tragedy.submitDeclaration(r.code, r.ids[0], 30);
  tragedy.submitDeclaration(r.code, r.ids[1], 30);
  fire(r.code); // declare → reveal (снимок N=2, банки 50/100)
  fire(r.code); // reveal → request
  tragedy.submitRequest(r.code, r.ids[0], 10);
  tragedy.submitRequest(r.code, r.ids[1], 10);
  fire(r.code); // request → resolve (без взрыва, победитель — банк 100)
  const t = getRoom(r.code).game.tragedy;
  assert(t.winnerId === r.ids[1], 'победитель — макс. капитал среди кандидатов');
  // Беднейший среди кандидатов — p0 (50); вне-снимочный p2 (20) не жертва.
  assert(
    t.legacyTransfers.length === 1 && t.legacyTransfers[0].fromId === r.ids[0] && t.legacyTransfers[0].toId === r.ids[1],
    'R7: жертва енота — беднейший кандидат, не вне-снимочный',
  );
  assert(
    t.legacyTransfers[0].amount === Math.floor((50 * RACCOON_SHARE_PERCENT) / 100),
    'доля енота = 20% капитала жертвы',
  );
}

tragedy.setPotParamsForSim(null);
console.log('\nBALANCE MECHANICS TEST PASSED ✅');
process.exit(0);