import { io } from 'socket.io-client';
import {
  PLAYER_COLORS,
  POT_LIMIT_SQRT_COEFF,
  TRAGEDY_POT_MARGIN,
  TRAGEDY_POT_MIN,
} from '@party-game/shared';

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
const ARTIFACT_IDS = ['shield_chaos', 'soul_gaze', 'raccoon_legacy', 'gold_vein', 'pot_pulse'];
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
let p2State = null;
p2.on('room:state', (s) => (p2State = s));
let p3State = null;
p3.on('room:state', (s) => (p3State = s));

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
assert(
  [hostState, p1State, p2State, p3State].every((s) => s.players.every((p) => p.artifact === null)),
  'бокс запечатан: в auction_reveal артефактов нет ни в одном view',
);

await wait(8500);
assert(hostState.game.phase === 'tragedy_position', 'экран позиции после аукциона');
assert(hostState.game.tragedy.stage === 'position', 'стадия position');
const posLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(posLeft > 8000 && posLeft <= 10000, `таймер позиции 10с (${posLeft}ms)`);
assert(hostState.game.tragedy.position === undefined, 'ТВ не получает position');
assert(
  hostState.players.every((p) => p.insights === 0 && p.score === 0),
  'ТВ не видит банки и score в фазе позиции',
);
const boxArtifact = artifactOf(p1State, j1.playerId);
assert(ARTIFACT_IDS.includes(boxArtifact), `бокс вскрыт перед экраном позиции: ${boxArtifact}`);
// Банки после аукциона: 5/7/0; «Золотая жила» добавляет +8 один раз (до позиции).
const banksAtPosition = boxArtifact === 'gold_vein' ? [13, 7, 0] : [5, 7, 0];
const idsA = [j1.playerId, j2.playerId, j3.playerId];
const maxBank = Math.max(...banksAtPosition);
const secondBank = Math.max(...banksAtPosition.filter((v) => v < maxBank));
const positions = [p1State, p2State, p3State].map((s) => s.game.tragedy.position);
banksAtPosition.forEach((bank, i) => {
  const expected =
    bank === maxBank ? { role: 'leader', gap: maxBank - secondBank } : { role: 'behind', gap: maxBank - bank };
  assert(
    positions[i] && positions[i].role === expected.role && positions[i].gap === expected.gap,
    `позиция игрока ${i + 1}: ${expected.role}, gap ${expected.gap}`,
  );
});
assert(
  [p1State, p2State, p3State].every((s, i) =>
    s.players.every((p) => (p.id === idsA[i] ? p.insights === banksAtPosition[i] : p.insights === 0 && p.score === 0)),
  ),
  'в фазе позиции игрок видит только свой банк',
);
const earlyDeclare = await emit(p1, 'tragedy:declare', { share: 30 });
assert(!earlyDeclare.ok, 'объявление доли в фазе позиции отклоняется');

await wait(10500);
assert(hostState.game.phase === 'act3_tragedy', 'финал после экрана позиции');
assert(hostState.game.tragedy.stage === 'declare', 'стадия declare после позиции');
assert(p1State.game.tragedy.position === undefined, 'position не приходит после выхода из фазы позиции');
assert(hostState.players.every((p) => p.artifact === null), 'ТВ не видит предмет и после вскрытия');
const banksAtFinale = snapshot(idsA);
assert(
  banksAtFinale.every((v, i) => v === banksAtPosition[i]),
  'после перехода в declare ТВ снова видит банки (после жилы)',
);
assert(
  banksAtFinale[0] === (boxArtifact === 'gold_vein' ? 13 : 5) &&
    banksAtFinale[1] === 7 && banksAtFinale[2] === 0,
  'банк победителя аукциона: 5 (+8 только с золотой жилой)',
);
await emit(p1, 'tragedy:declare', { share: 30 });
const dupDeclare = await emit(p1, 'tragedy:declare', { share: 55 });
assert(!dupDeclare.ok, 'повторное объявление отклоняется (одна кнопка)');
await emit(p2, 'tragedy:declare', { share: 30 });
assert(hostState.game.tragedy.declaredCount === 2, 'declaredCount: зафиксировали 2 из 3');
assert(
  [hostState, p1State, p2State, p3State].every((s) => s.game.tragedy.declarations.length === 0),
  'до reveal значения объявлений скрыты от ТВ и телефонов',
);
assert(p1State.game.tragedy.myDeclaration === 30, 'игрок видит своё зафиксированное объявление');
assert(p3State.game.tragedy.myDeclaration === undefined, 'не подавший не получает myDeclaration');
assert(hostState.game.tragedy.myDeclaration === undefined, 'ТВ не получает myDeclaration');
await emit(p3, 'tragedy:declare', { share: 40 });
await wait(2600);
assert(
  hostState.game.phase === 'act3_tragedy' && hostState.game.tragedy.stage === 'reveal',
  'стадия reveal после declare (досрочно, все зафиксировали)',
);
const gap = Math.max(...banksAtFinale) - Math.min(...banksAtFinale);
const limitA = POT_LIMIT_SQRT_COEFF * Math.sqrt(3) + gap / 2;
const expectedPotA = Math.min(limitA, Math.max(TRAGEDY_POT_MIN, Math.floor((1 + TRAGEDY_POT_MARGIN) * 100)));
const reveal = hostState.game.tragedy;
assert(reveal.declaredSum === 100, 'declaredSum = 30+30+40 = 100');
assert(reveal.limit === limitA, `limit = L0 = ${POT_LIMIT_SQRT_COEFF}·√3 + gap/2 = ${limitA}`);
assert(reveal.pot === expectedPotA, `pot = clamp(floor((1+MARGIN)·100), MIN, L0) = ${expectedPotA}`);
assert(
  reveal.declarations.length === 3 &&
    reveal.declarations.every((d, i) => d.playerId === idsA[i] && d.share === [30, 30, 40][i] && !d.defaulted),
  'на reveal все объявления раскрыты сырыми значениями',
);
const revealLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
assert(revealLeft > 10000 && revealLeft <= 12000, `таймер reveal 12с (${revealLeft}ms)`);
assert(
  [p1State, p2State, p3State].every((s) => s.game.tragedy.pot === expectedPotA && s.game.tragedy.declaredSum === 100),
  'телефоны видят котёл и сумму объявлений',
);
const earlyRequest = await emit(p1, 'tragedy:request', { share: 10 });
assert(!earlyRequest.ok, 'запрос на стадии reveal отклоняется');
await wait(12500);
assert(hostState.game.tragedy.stage === 'request', 'стадия request после reveal (без досрочного пропуска)');
assert(hostState.game.tragedy.pot === expectedPotA, 'котёл остаётся в состоянии на стадии request');
await emit(p1, 'tragedy:request', { share: 10 });
await emit(p2, 'tragedy:request', { share: 10 });
await emit(p3, 'tragedy:request', { share: 10 });
await wait(2600);
assert(hostState.game.phase === 'results', 'RESULTS');
assert(
  hostState.game.tragedy.limit === limitA && hostState.game.tragedy.exploded === false,
  `котел стабилен (сумма 30 ≤ pot ${expectedPotA}), лимит ${POT_LIMIT_SQRT_COEFF}·√N + gap/2 = ${limitA}`,
);
assert(hostState.game.tragedy.pot === expectedPotA, 'pot сохранён в results');
assert(
  hostState.game.tragedy.overDeclaredCount === 0 && hostState.game.tragedy.overDeclaredTotal === 0,
  'запросы 10/10/10 не превышают объявлений: агрегат 0/0',
);
assert(
  hostState.game.tragedy.winnerId === (boxArtifact === 'gold_vein' ? j1.playerId : j2.playerId),
  'капитал = insights: побеждает максимальный банк, артефакт не добавляет 15',
);

// ===== МАТЧ C: 30 минут → 3 раунда: focal + две из {who, pd, fake} (случайный порядок) =====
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
assert(
  ['who_vote', 'pd_subround1', 'fake_artist_drawing', 'profit_dictator'].includes(
    hostState.game.phase,
  ),
  'раунд 2: who, pd, fake-artist или profit-sharing (ротация)',
);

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
  const phones = () => [p1State, p2State, p3State];
  const ownInsights = () => phones().map((s, i) => s.players.find((p) => p.id === ids[i]).insights);
  const bad = await emit(p1, 'pd:choose', { choice: 'invalid' });
  assert(!bad.ok, 'некорректный выбор отклоняется');
  await emit(p1, 'pd:choose', { choice: 'betray' });
  await emit(p2, 'pd:choose', { choice: 'cooperate' });
  await wait(100);
  assert(hostState.game.pd.first === null, 'выборы тайные до раскрытия');
  await emit(p3, 'pd:choose', { choice: 'cooperate' });
  await wait(2600);
  assert(hostState.game.phase === 'pd_intermission', 'итоги подраунда 1');
  const first = hostState.game.pd.first;
  assert(first.betrayerCount === 1, 'ТВ видит число предателей: 1');
  assert(first.betrayerIds.length === 0, 'ТВ не видит id предателей');
  assert(first.results.length === 0, 'ТВ не видит выборы и суммы игроков');
  const own1 = phones().map((s, i) => s.game.pd.first.results.find((r) => r.playerId === ids[i]));
  assert(own1.every(Boolean), 'каждый игрок видит свой результат раунда 1');
  assert(phones().every((s) => s.game.pd.first.results.length === 1), 'игрок видит только свою строку');
  assert(phones().every((s) => s.game.pd.first.betrayerIds.length === 0), 'телефоны не видят id предателей');
  assert(phones().every((s) => s.game.pd.first.betrayerCount === 1), 'телефоны видят число предателей');
  assert(own1[0].amount === 15 && own1[1].amount === -5 && own1[2].amount === -5, 'матрица: 1 предатель → +15/−5/−5');
  assert(own1[0].choice === 'betray' && own1[1].choice === 'cooperate' && own1[2].choice === 'cooperate', 'игрок видит только свой выбор');
  let banks = ownInsights();
  assert(banks[0] === before[0] + 15 && banks[1] === before[1] - 5 && banks[2] === before[2] - 5, 'выплаты подраунда 1 начислены (по телефонам)');
  assert(snapshot(ids).every((v, i) => v === before[i]), 'ТВ во время PD видит банки без выплат дилеммы');
  assert(hostState.players.every((p) => p.score === 0), 'score на ТВ обнулён во время PD');
  assert(
    p2State.players.find((p) => p.id === ids[0]).insights === before[0] &&
      p2State.players.find((p) => p.id === ids[0]).score === 0,
    'чужой банк на телефоне скрыт без выплат дилеммы',
  );
  const interLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
  assert(interLeft > 28000 && interLeft <= 30000, `публичное обсуждение 30с (${interLeft}ms)`);
  await wait(30500);
  assert(hostState.game.phase === 'pd_subround2', 'подраунд 2 после обсуждения');
  assert(hostState.game.pd.subround === 2 && hostState.game.pd.choicesCount === 0, 'выборы обнулены');
  assert(hostState.game.pd.first.betrayerCount === 1 && hostState.game.pd.first.results.length === 0, 'итоги раунда 1 на ТВ: только число предателей');
  const before2 = ownInsights();
  await emit(p1, 'pd:choose', { choice: 'cooperate' });
  await emit(p2, 'pd:choose', { choice: 'cooperate' });
  await emit(p3, 'pd:choose', { choice: 'cooperate' });
  await wait(2600);
  assert(hostState.game.phase === 'pd_reveal', 'финальные выплаты');
  const second = hostState.game.pd.second;
  assert(second.betrayerCount === 0 && second.betrayerIds.length === 0 && second.results.length === 0, 'ТВ: предателей 0, имён и выборов нет');
  const own2 = phones().map((s, i) => s.game.pd.second.results.find((r) => r.playerId === ids[i]));
  assert(own2.every((r) => r && r.amount === 10), 'все кооперируют ×2: +5×2=10');
  assert(phones().every((s) => s.game.pd.second.results.length === 1), 'в раунде 2 игрок видит только свою строку');
  banks = ownInsights();
  assert(banks.every((v, i) => v === before2[i] + 10), 'выплаты подраунда 2 начислены (по телефонам)');
  assert(snapshot(ids).every((v, i) => v === before[i]), 'ТВ в pd_reveal по-прежнему не видит PD-дельты');
  await wait(12500);
  const after = snapshot(ids);
  assert(
    after[0] === before[0] + 25 && after[1] === before[1] + 5 && after[2] === before[2] + 5,
    'после выхода из pd_reveal ТВ видит актуальные банки',
  );
}

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function playFake() {
  assert(hostState.game.phase === 'fake_artist_drawing', 'Фальшивый художник: рисование');
  const left = hostState.game.timerEndsAt - hostState.game.serverTime;
  assert(left > 43000 && left <= 45000, `таймер рисования 45с (${left}ms)`);
  const words = [p1State, p2State, p3State].map((s) => s.game.fakeArtist.word);
  assert(words.filter((w) => w === null).length === 1, 'слово скрыто ровно от одного игрока');
  const fakeIdx = words.findIndex((w) => w === null);
  const visibleWord = words.find((w) => w !== null);
  assert(
    words.filter((w) => w !== null).every((w) => w === visibleWord),
    'остальные игроки видят одно и то же слово',
  );
  const before = snapshot(ids);
  const bad = await emit(p1, 'fakeartist:draw', { image: 'not-an-image' });
  assert(!bad.ok, 'некорректный рисунок отклоняется');
  for (const p of [p1, p2, p3]) await emit(p, 'fakeartist:draw', { image: PNG });
  await wait(2600);
  assert(hostState.game.phase === 'fake_artist_gallery', 'галерея после рисования (досрочно)');
  const gallery = hostState.game.fakeArtist.drawings;
  assert(gallery.length === 3, 'три рисунка в галерее');
  assert(gallery.every((d) => d.playerId === null), 'рисунки анонимны до раскрытия');
  assert(new Set(gallery.map((d) => d.number)).size === 3, 'номера рисунков уникальны');
  const galleryLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
  assert(galleryLeft > 13000 && galleryLeft <= 15000, `таймер галереи 15с (${galleryLeft}ms)`);
  await wait(15500);
  assert(hostState.game.phase === 'fake_artist_voting', 'голосование после галереи');
  const badVote = await emit(p1, 'fakeartist:vote', { number: 99 });
  assert(!badVote.ok, 'голос за несуществующий номер отклоняется');
  for (const p of [p1, p2, p3]) await emit(p, 'fakeartist:vote', { number: 1 });
  await wait(2600);
  assert(hostState.game.phase === 'fake_artist_results', 'результаты fake-artist');
  const fa = hostState.game.fakeArtist;
  assert(fa.fakeId === ids[fakeIdx], 'фальшивый художник — тот, кто не видел слово');
  assert(fa.drawings.every((d) => d.playerId !== null), 'авторство рисунков раскрыто');
  assert(fa.word === null, 'ТВ не видит слово даже в результатах');
  assert(
    [p1State, p2State, p3State].every((s) => s.game.fakeArtist.word === visibleWord),
    'в результатах слово раскрыто всем игрокам на телефонах',
  );
  const fakeVotes = fa.results.find((r) => r.number === fa.fakeNumber)?.count ?? 0;
  const otherMax = Math.max(
    0,
    ...fa.results.filter((r) => r.number !== fa.fakeNumber).map((r) => r.count),
  );
  assert(
    fa.caught === (fakeVotes > 0 && fakeVotes > otherMax),
    `caught=${fa.caught}: строгое лидерство рисунка фальшивого (голосов ${fakeVotes})`,
  );
  assert(fa.guesserIds.length === fakeVotes, 'guesserIds = проголосовавшие за его рисунок');
  const after = snapshot(ids);
  ids.forEach((id, i) => {
    const expected = id === fa.fakeId ? (fa.caught ? 0 : 15) : fa.caught ? 5 : 0;
    assert(
      after[i] === before[i] + expected,
      `выплата ${id === fa.fakeId ? 'фальшивому' : `игроку ${i + 1}`}: +${expected}`,
    );
  });
  await wait(12500);
}

async function playProfit() {
  assert(hostState.game.phase === 'profit_dictator', 'Дележ прибыли: распределение');
  const left = hostState.game.timerEndsAt - hostState.game.serverTime;
  assert(left > 28000 && left <= 30000, `таймер диктатора 30с (${left}ms)`);
  const playerStates = [p1State, p2State, p3State];
  const dictIdx = playerStates.findIndex((s, i) => s.game.profit.dictatorId === ids[i]);
  assert(dictIdx >= 0, 'диктатор видит свою роль на телефоне');
  assert(
    playerStates.filter((s, i) => s.game.profit.dictatorId === ids[i]).length === 1,
    'ровно один диктатор',
  );
  assert(hostState.game.profit.dictatorId === null, 'ТВ не знает, кто диктатор');
  const dictSocket = [p1, p2, p3][dictIdx];
  const otherSocket = [p1, p2, p3][(dictIdx + 1) % 3];
  const before = snapshot(ids);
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
  await emit(dictSocket, 'profit:propose', {
    shares: ids.map((id) => ({ playerId: id, amount: 10 })),
  });
  await wait(200);
  assert(hostState.game.phase === 'profit_proposal', 'предложение показано');
  assert(hostState.game.profit.dictatorId === null, 'предложение анонимно');
  assert(hostState.game.profit.proposal.length === 3, 'три доли в предложении');
  await wait(8500);
  assert(hostState.game.phase === 'profit_voting', 'голосование после предложения');
  const badVote = await emit(p1, 'profit:vote', { accept: 'yes' });
  assert(!badVote.ok, 'некорректный голос отклоняется');
  for (const p of [p1, p2, p3]) await emit(p, 'profit:vote', { accept: true });
  await wait(2600);
  assert(hostState.game.phase === 'profit_results', 'результаты дележа');
  const profit = hostState.game.profit;
  assert(profit.accepted === true && profit.acceptCount === 3, 'принято единогласно');
  assert(profit.dictatorId === ids[dictIdx], 'диктатор раскрыт');
  const after = snapshot(ids);
  assert(after.every((v, i) => v === before[i] + 10), 'выплаты по 10 каждому');
  await wait(12500);
}

async function playRotationRound() {
  const phase = hostState.game.phase;
  if (phase === 'who_vote') await playWho();
  else if (phase === 'pd_subround1') await playPd();
  else if (phase === 'fake_artist_drawing') await playFake();
  else if (phase === 'profit_dictator') await playProfit();
  else throw new Error(`FAIL: неожиданный раунд ротации: ${phase}`);
}

await playRotationRound();
assert(
  ['who_vote', 'pd_subround1', 'fake_artist_drawing', 'profit_dictator'].includes(
    hostState.game.phase,
  ),
  'раунд 3: следующая игра ротации',
);
await playRotationRound();
assert(hostState.game.phase === 'auction', 'после 3 раундов — аукцион');
assert(hostState.game.round === 3, 'сыграно 3 раунда');

await emit(host, 'game:reset');
await wait(150);
assert(
  hostState.game.phase === 'lobby' &&
    hostState.game.pd === null &&
    hostState.game.fakeArtist === null &&
    hostState.game.profit === null,
  'сброс очищает pd, fakeArtist и profit',
);

// ===== реконнект и закрытие =====
p3.disconnect();
await wait(250);
assert(hostState.players.find((p) => p.id === k3.playerId).connected === false, 'дисконнект помечает офлайн');
const p3b = await connect();
let closed = false;
p3b.on('room:closed', () => (closed = true));
const rejoin = await emit(p3b, 'room:reclaim_player', { code: createdC.code, token: k3.playerToken });
assert(rejoin.ok && rejoin.playerId === k3.playerId, 'реконнект по токену возвращает слот');
await wait(150);
assert(hostState.players.length === 3, 'слот не задвоился');

host.disconnect();
await wait(250);
assert(!closed, 'дисконнект ведущего НЕ закрыл комнату (ожидание возврата)');
const hostBack = await connect();
const reclaim = await emit(hostBack, 'room:reclaim_host', {
  code: createdC.code,
  token: createdC.hostToken,
});
assert(reclaim.ok, 'ведущий вернулся по токену');
hostBack.emit('room:leave');
await wait(250);
assert(closed, 'явный уход ведущего закрыл комнату');
hostBack.disconnect();

// ===== ЛОББИ-ЛЕСТНИЦА: цвета, VIP-старт, отсчёт 3-2-1 =====
const lh = await connect();
let lhState = null;
lh.on('room:state', (s) => (lhState = s));
const colorOf = (id) => lhState.players.find((p) => p.id === id)?.color;

// Комната без отсчёта: цвета и VIP-старт.
const createdL = await emit(lh, 'room:create', {});
assert(createdL.ok, `лобби-комната ${createdL.code}`);
const l1 = await emit(p1, 'room:join', { code: createdL.code, name: 'Лиса', color: 'teal' });
const l2 = await emit(p2, 'room:join', { code: createdL.code, name: 'Ёж' });
const l3 = await emit(p3b, 'room:join', { code: createdL.code, name: 'Сова', color: 'teal' });
assert(l1.ok && l2.ok && l3.ok, 'три игрока вошли в лобби');
await wait(150);
assert(colorOf(l1.playerId) === 'teal', 'желаемый свободный цвет выдан (teal)');
assert(colorOf(l2.playerId) === 'pink', 'без запроса — первый свободный по порядку (pink)');
assert(colorOf(l3.playerId) === 'yellow', 'занятый желаемый заменён первым свободным (yellow)');
assert(new Set(lhState.players.map((p) => p.color)).size === 3, 'цвета уникальны');
assert(lhState.countdown === undefined, 'без countdown поле отсутствует');

const busyColor = await emit(p2, 'player:color', { color: 'teal' });
assert(!busyColor.ok && busyColor.error === 'Этот цвет уже занят', 'player:color на занятый цвет → ошибка');
const freeColor = await emit(p2, 'player:color', { color: 'tomato' });
assert(freeColor.ok, 'player:color на свободный цвет → ok');
await wait(150);
assert(colorOf(l2.playerId) === 'tomato', 'смена цвета видна в состоянии');
const unknownColor = await emit(p2, 'player:color', { color: 'banana' });
assert(!unknownColor.ok && unknownColor.error === 'Неизвестный цвет', 'неизвестный цвет → ошибка');
const hostColor = await emit(lh, 'player:color', { color: 'lime' });
assert(!hostColor.ok, 'ведущий не может менять цвет игрока');

const notVip = await emit(p2, 'game:start');
assert(!notVip.ok && notVip.error === 'Начать может только ведущий или первый игрок', 'не-VIP не может стартовать');
const vipStart = await emit(p1, 'game:start');
assert(vipStart.ok, 'VIP (первый вошедший) стартует с телефона');
await wait(150);
assert(lhState.game.phase === 'act1_focal', 'без countdown старт мгновенный');
assert(lhState.game.startsAt === undefined, 'без countdown startsAt не появляется');
const colorInGame = await emit(p2, 'player:color', { color: 'lime' });
assert(!colorInGame.ok && colorInGame.error === 'Цвет можно сменить только в лобби', 'цвет вне лобби не меняется');

await emit(lh, 'game:reset');
await wait(150);
p1.emit('room:leave');
await wait(150);
const notVip2 = await emit(p3b, 'game:start');
assert(!notVip2.ok, 'после ухода VIP третий игрок не может стартовать');
const vip2 = await emit(p2, 'game:start');
assert(vip2.ok, 'VIP перешёл ко второму игроку');
await wait(150);
assert(lhState.game.phase === 'act1_focal', 'новый VIP стартовал матч');
await emit(lh, 'game:reset');
await wait(150);
p3b.emit('room:leave');
await wait(150);
const solo = await emit(p2, 'game:start');
assert(!solo.ok && solo.error === 'Нужно минимум 2 игрока', 'при 1 подключённом старт отклонён');

// Комната с отсчётом: lobby + startsAt, вход во время отсчёта, старт по таймеру.
const createdD = await emit(lh, 'room:create', { countdown: true });
assert(createdD.ok, `комната с отсчётом ${createdD.code}`);
await wait(150);
assert(lhState.countdown === true, 'countdown сохранён в комнате');
const d1 = await emit(p1, 'room:join', { code: createdD.code, name: 'Лиса' });
const d2 = await emit(p2, 'room:join', { code: createdD.code, name: 'Ёж' });
assert(d1.ok && d2.ok, 'игроки вошли в комнату с отсчётом');
await wait(150);
const startD = await emit(p1, 'game:start');
assert(startD.ok, 'VIP запустил отсчёт');
await wait(150);
assert(lhState.game.phase === 'lobby' && typeof lhState.game.startsAt === 'number', 'отсчёт: фаза lobby и startsAt');
const cdLeft = lhState.game.startsAt - lhState.game.serverTime;
assert(cdLeft > 2000 && cdLeft <= 3000, `отсчёт 3с (${cdLeft}ms)`);
const againD = await emit(p1, 'game:start');
assert(againD.ok, 'повторный game:start во время отсчёта — ok');
const p4 = await connect();
const d4 = await emit(p4, 'room:join', { code: createdD.code, name: 'Ворон' });
assert(d4.ok, 'вход во время отсчёта разрешён');
await wait(3200);
assert(lhState.game.phase === 'act1_focal', 'после отсчёта матч стартовал');
assert(lhState.game.startsAt === undefined, 'после старта startsAt убран');

// Отмена отсчёта: остался 1 подключённый.
await emit(lh, 'game:reset');
await wait(150);
p4.emit('room:leave');
await wait(150);
const startC = await emit(p1, 'game:start');
assert(startC.ok, 'отсчёт запущен при 2 подключённых');
await wait(150);
assert(typeof lhState.game.startsAt === 'number', 'startsAt выставлен');
p2.emit('room:leave');
await wait(3400);
assert(lhState.game.phase === 'lobby' && lhState.game.startsAt === null, 'отсчёт отменён: остался 1 игрок');

// Полная комната: 10 цветов по порядку, 11-й не входит.
const createdF = await emit(lh, 'room:create', {});
const fullSockets = [p1, p2, p3b, p4];
for (let i = 0; i < 6; i++) fullSockets.push(await connect());
for (let i = 0; i < fullSockets.length; i++) {
  const j = await emit(fullSockets[i], 'room:join', { code: createdF.code, name: `Игрок${i + 1}` });
  assert(j.ok, `игрок ${i + 1} вошёл в полную комнату`);
}
await wait(200);
assert(
  lhState.players.length === 10 &&
    lhState.players.every((p, i) => p.color === PLAYER_COLORS[i]),
  '10 игроков: цвета по порядку PLAYER_COLORS, без повторов',
);
const p11 = await connect();
const j11 = await emit(p11, 'room:join', { code: createdF.code, name: 'Одиннадцатый' });
assert(!j11.ok && j11.error === 'Комната заполнена', '11-й игрок отклонён');
p11.disconnect();
for (const s of fullSockets.slice(4)) s.disconnect();
lh.emit('room:leave');
await wait(250);
lh.disconnect();

p1.disconnect();
p2.disconnect();
p3b.disconnect();
p4.disconnect();

console.log('\nSMOKE TEST PASSED ✅');
process.exit(0);
