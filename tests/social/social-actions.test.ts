// Социальные действия GRO-20 (QA): юнит-проверки чистых функций
// server/games/social.ts на подготовленных комнатах (виртуальные часы,
// tests/balance/engine) + сокетный прогон с ботами (ошибки окна/себя/капа,
// приватность проекции, один успешный путь при банке ≥ 10, кап 10%).
// Печатает SOCIAL ACTIONS PASSED.
// Запуск: node orchestration/lib/check.mjs tests/social/social-actions.test.ts
import type {
  GamePhase,
  Room,
  SocialActPayload,
  StateMeta,
} from '@party-game/shared';
import {
  INSIGHTS_MAJORITY,
  PD_K0_ALL_COOPERATE,
  PD_SECOND_MULTIPLIER,
  PROFIT_POOL,
  SOCIAL_ACTIONS_ENABLED,
  SOCIAL_LEAD_MS,
  SOCIAL_MAX_SCENES,
  SOCIAL_PRICE_CAP_PCT,
  SOCIAL_PRICE_DRINK,
  SOCIAL_PRICE_PUSH,
  SOCIAL_SCENE_MS,
  SyncTracker,
  socialPrice,
} from '@party-game/shared';
import {
  beginWindow,
  enqueueAct,
  startInterstitial,
  submitAct,
  takeScenes,
  validateAct,
  type QueuedAct,
} from '../../server/games/social';
import * as match from '../../server/games/match';
import * as focal from '../../server/games/focal-points';
import * as pd from '../../server/games/prisoners-dilemma';
import * as profit from '../../server/games/profit-sharing';
import { selectRounds } from '../../server/games/rotation';
import { dropRoomRng, initRoomRng } from '../../server/src/runtime';
import {
  BASE_SEED,
  applySeats,
  destroySimRoom,
  fireUntil,
  initEngine,
  makeRoom,
  room,
  setConnected,
  setFlow,
} from '../balance/engine';
import { activeNow, connect, die, emit, wait, waitFor } from '../lib/net';
import { checkPrivacy } from '../lib/privacy';
import { Bot } from '../lib/bot';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`ok: ${label}`);
  else {
    failures += 1;
    console.error(`FAIL: ${label}`);
  }
}
function ok(res: { ok: boolean; error?: string }, what: string): void {
  if (!res.ok) die(`FAIL: ${what}: ${res.error}`);
}

const WINDOW_PHASES: readonly GamePhase[] = [
  'reveal',
  'who_reveal',
  'pd_reveal',
  'fake_artist_results',
  'profit_results',
];

const insightsOf = (code: string, id: string): number =>
  room(code).players.find((p) => p.id === id)!.insights;
const scoreOf = (code: string, id: string): number =>
  room(code).players.find((p) => p.id === id)!.score;
const act = (code: string, playerId: string, kind: string, targetId: string) =>
  submitAct(code, playerId, { kind, targetId } as unknown as SocialActPayload);

// Публичная проекция до интерстишла: только round/actedIds/scenes(null)/queued,
// никаких целей. Возвращает текст нарушения или null.
function projectionLeak(s: Room): string | null {
  const soc = s.game.social;
  if (!soc) return null;
  const keys = Object.keys(soc).sort().join(',');
  if (keys !== 'actedIds,queued,round,scenes') {
    return `лишние поля в game.social: ${keys}`;
  }
  if (s.game.phase !== 'social_interstitial') {
    if (soc.scenes !== null) return `scenes не null вне интерстишла (фаза ${s.game.phase})`;
    if (JSON.stringify(soc).includes('targetId')) return 'targetId в проекции до показа';
  }
  return null;
}

// ===== 1. Чистые функции =====

function pureSection(): void {
  // Сетка банков 0..1000: цена или null по капу floor(10%·банк), цена ≤ кап.
  let gridBad = 0;
  let capBad = 0;
  for (let bank = 0; bank <= 1000; bank++) {
    const cap = Math.floor(SOCIAL_PRICE_CAP_PCT * bank);
    for (const kind of ['drink', 'push'] as const) {
      const base = kind === 'drink' ? SOCIAL_PRICE_DRINK : SOCIAL_PRICE_PUSH;
      const expected = base <= cap && base <= bank ? base : null;
      const got = socialPrice(kind, bank);
      if (got !== expected) gridBad += 1;
      if (got !== null && got > cap) capBad += 1;
    }
  }
  check(gridBad === 0, `socialPrice: сетка банков 0..1000 × drink/push совпадает с формулой капа (${gridBad} расхождений)`);
  check(capBad === 0, `socialPrice: цена ≤ floor(${SOCIAL_PRICE_CAP_PCT}·insights) на всей сетке (${capBad} нарушений)`);
  check(socialPrice('drink', 9) === null && socialPrice('drink', 10) === SOCIAL_PRICE_DRINK, 'drink: граница банка 9/10 (кап 10%)');
  check(socialPrice('push', 19) === null && socialPrice('push', 20) === SOCIAL_PRICE_PUSH, 'push: граница банка 19/20 (кап 10%)');
  check(socialPrice('drink', 0) === null, 'drink: банк 0 → null');
  check(
    socialPrice('drink', 10) === 1 && socialPrice('push', 10) === null,
    'после 1-й мини-игры (focal, банк 10): drink доступен, push недоступен',
  );

  // enqueueAct: взаимный толчок сливается на месте первой, id первой сохраняется.
  const drink: QueuedAct = { round: 2, scene: { id: 's0', kind: 'drink', actorId: 'C', targetId: 'D' } };
  const pushBA: QueuedAct = { round: 2, scene: { id: 's1', kind: 'push', actorId: 'B', targetId: 'A' } };
  const pushAB: QueuedAct = { round: 2, scene: { id: 's2', kind: 'push', actorId: 'A', targetId: 'B' } };
  const merged = enqueueAct([drink, pushBA], pushAB);
  check(merged.length === 2, 'enqueueAct: push B→A + push A→B → одна сцена (очередь 2, не 3)');
  check(merged[0].scene.id === 's0', 'enqueueAct: место первой сцены сохраняется');
  check(
    merged[1].scene.kind === 'mutual_push' && merged[1].scene.id === 's1' &&
      merged[1].scene.actorId === 'B' && merged[1].scene.targetId === 'A',
    'enqueueAct: mutual_push на месте первого push с его id и парой',
  );
  check(enqueueAct([pushBA], { ...pushAB, round: 3 }).length === 2, 'enqueueAct: push из другого окна не сливается');
  check(
    enqueueAct([{ round: 2, scene: { id: 'd1', kind: 'drink', actorId: 'B', targetId: 'A' } }], pushAB).length === 2,
    'enqueueAct: drink B→A + push A→B → две обычные сцены',
  );

  const five: QueuedAct[] = Array.from({ length: 5 }, (_, i) => ({
    round: 1,
    scene: { id: `q${i}`, kind: 'drink', actorId: `a${i}`, targetId: `t${i}` },
  }));
  const taken = takeScenes(five, SOCIAL_MAX_SCENES);
  check(
    taken.scenes.length === SOCIAL_MAX_SCENES && taken.rest.length === 2 &&
      taken.scenes[0].id === 'q0' && taken.rest[0].scene.id === 'q3',
    'takeScenes: 5 → 3 сейчас + 2 в остатке, порядок сохраняется',
  );
  check(takeScenes(five, 0).scenes.length === 0 && takeScenes(five, 0).rest.length === 5, 'takeScenes: max 0 → всё в остатке');
}

// ===== 2. Подготовленные комнаты (виртуальные часы, без сокетов) =====

function preparedRoomSection(): void {
  // Комната A: валидация, списание, приватность проекции, одно за окно.
  const a = makeRoom(BASE_SEED, 5, {
    entryPhase: 'reveal',
    seats: Array.from({ length: 5 }, () => ({ insights: 100 })),
  });
  const [p0, p1, p2, , p4] = a.ids;

  check(act(a.code, p0, 'hug', p1).ok === false, 'подготовка: неизвестное действие → ошибка');
  check(act(a.code, p0, 'drink', p0).error === 'Нельзя выбрать себя', 'подготовка: на себя → ошибка');
  check(act(a.code, p0, 'drink', 'nobody').error === 'Такого игрока нет в комнате', 'подготовка: неизвестная цель → ошибка');
  setConnected(a.code, p4, false);
  check(act(a.code, p0, 'drink', p4).error === 'Цель не подключена', 'подготовка: отключённая цель → ошибка');
  setConnected(a.code, p4, true);
  setConnected(a.code, p0, false);
  check(act(a.code, p0, 'drink', p1).error === 'Игрок не подключён', 'подготовка: отключённый актер → ошибка');
  setConnected(a.code, p0, true);

  for (const phase of ['act1_focal', 'social_interstitial'] as const) {
    applySeats(a.code, [], phase);
    const res = act(a.code, p0, 'drink', p1);
    check(
      !res.ok && res.error === 'Действия доступны только на итогах раунда',
      `подготовка: вне окна (${phase}) → ошибка`,
    );
    check(room(a.code).game.social === undefined, `подготовка: отказ в ${phase} не создаёт social`);
  }
  applySeats(a.code, [], 'reveal');

  const va = validateAct(room(a.code), p2, { kind: 'push', targetId: p0 });
  check(va.ok === true && va.price === SOCIAL_PRICE_PUSH, 'validateAct: push при банке 100 → цена 2');

  const scoreBefore = scoreOf(a.code, p0);
  const drinkPrice = socialPrice('drink', 100);
  ok(act(a.code, p0, 'drink', p1), 'подготовка: drink p0→p1');
  check(
    insightsOf(a.code, p0) === 100 - drinkPrice!,
    `списание: insights 100 → ${insightsOf(a.code, p0)} ровно на socialPrice('drink', 100)`,
  );
  check(scoreOf(a.code, p0) === scoreBefore, 'списание: score не меняется');
  check(insightsOf(a.code, p1) === 100, 'списание: банк цели не меняется');

  const soc = room(a.code).game.social!;
  check(soc.round === 0 && soc.queued === 1 && soc.scenes === null, 'проекция: round/queued/scenes после действия');
  check(soc.actedIds.length === 1 && soc.actedIds[0] === p0, 'проекция: actedIds = [актер]');
  check(projectionLeak(room(a.code)) === null, 'приватность: до интерстишла целей в состоянии нет');

  const again = act(a.code, p0, 'drink', p2);
  check(!again.ok && again.error === 'В этом раунде действие уже использовано', 'одно за окно: второе действие → ошибка');
  check(insightsOf(a.code, p0) === 99, 'одно за окно: отказ не списывает');

  applySeats(a.code, [{}, {}, {}, {}, { insights: 9 }]);
  const poor = act(a.code, p4, 'drink', p0);
  check(!poor.ok && poor.error === 'Не хватает инсайтов для этого действия', 'кап: банк 9 → ошибка');
  check(insightsOf(a.code, p4) === 9 && scoreOf(a.code, p4) === 0, 'кап: отказ не меняет insights/score');
  check(room(a.code).game.social!.actedIds.length === 1, 'кап: отказ не добавляет в actedIds');

  ok(act(a.code, p1, 'push', p2), 'подготовка: push p1→p2');
  check(insightsOf(a.code, p1) === 100 - SOCIAL_PRICE_PUSH, `списание: push ровно на ${SOCIAL_PRICE_PUSH}`);
  ok(act(a.code, p2, 'push', p1), 'подготовка: ответный push p2→p1');
  check(room(a.code).game.social!.queued === 2, 'взаимный толчок: drink + mutual_push = 2 в очереди (не 3)');

  beginWindow(a.code);
  check(
    room(a.code).game.social!.actedIds.length === 0 && room(a.code).game.social!.queued === 2,
    'beginWindow: actedIds сброшен, очередь жива',
  );
  ok(act(a.code, p0, 'drink', p1), 'новое окно: действие снова доступно');
  check(insightsOf(a.code, p0) === 98, 'новое окно: списание прошло');
  destroySimRoom(a.code);

  // Комната B: 5 действий → 3 сцены сейчас + 2 в следующем интерстишле.
  const b = makeRoom(BASE_SEED + 1, 5, {
    entryPhase: 'reveal',
    seats: Array.from({ length: 5 }, () => ({ insights: 100 })),
  });
  for (let i = 0; i < 5; i++) {
    ok(act(b.code, b.ids[i], 'drink', b.ids[(i + 1) % 5]), `очередь: действие ${i + 1}/5`);
  }
  check(room(b.code).game.social!.queued === 5, 'очередь: 5 действий в одном окне');
  check(projectionLeak(room(b.code)) === null, 'приватность: очередь из 5 целей не раскрыта');

  let doneCalls = 0;
  const done = (): void => {
    doneCalls += 1;
  };
  check(startInterstitial(b.code, done) === true, 'интерстишл: старт при непустой очереди');
  const inter = room(b.code);
  check(inter.game.phase === 'social_interstitial', 'интерстишл: фаза social_interstitial');
  check(inter.game.social!.scenes!.length === SOCIAL_MAX_SCENES, `интерстишл: scenes.length = ${SOCIAL_MAX_SCENES}`);
  check(inter.game.social!.queued === 2, 'перенос: 2 сцены остались в очереди');
  check(
    inter.game.social!.scenes!.every((s, i) => s.kind === 'drink' && s.actorId === b.ids[i]),
    'интерстишл: первые 3 сцены в порядке очереди',
  );
  check(
    inter.game.timerEndsAt! - inter.game.serverTime === SOCIAL_LEAD_MS + SOCIAL_MAX_SCENES * SOCIAL_SCENE_MS,
    `интерстишл: длительность LEAD + ${SOCIAL_MAX_SCENES}·SCENE`,
  );
  check(!act(b.code, b.ids[0], 'drink', b.ids[1]).ok, 'интерстишл: действия в фазе interstitial запрещены');
  fireUntil(() => doneCalls === 1, 'таймера интерстишла');

  check(startInterstitial(b.code, done) === true, 'перенос: остаток играет следующим интерстишлом');
  const inter2 = room(b.code);
  check(
    inter2.game.social!.scenes!.length === 2 && inter2.game.social!.queued === 0,
    'перенос: 2 отложенные сцены, очередь пуста',
  );
  check(
    inter2.game.social!.scenes!.every((s, i) => s.actorId === b.ids[3 + i]),
    'перенос: играют именно отложенные сцены 4 и 5',
  );
  check(
    inter2.game.timerEndsAt! - inter2.game.serverTime === SOCIAL_LEAD_MS + 2 * SOCIAL_SCENE_MS,
    'перенос: длительность LEAD + 2·SCENE',
  );
  fireUntil(() => doneCalls === 2, 'второго таймера интерстишла');
  check(startInterstitial(b.code, done) === false, 'интерстишл: пустая очередь → false');
  destroySimRoom(b.code);

  // Комната C: push + drink не сливаются; push + push → mutual_push.
  const c = makeRoom(BASE_SEED + 2, 2, {
    entryPhase: 'reveal',
    seats: [{ insights: 100 }, { insights: 100 }],
  });
  const [pa, pb] = c.ids;
  ok(act(c.code, pa, 'push', pb), 'пара: push A→B');
  ok(act(c.code, pb, 'drink', pa), 'пара: drink B→A');
  check(room(c.code).game.social!.queued === 2, 'пара: push + drink → две сцены');
  let cDone = 0;
  startInterstitial(c.code, () => {
    cDone += 1;
  });
  const cScenes = room(c.code).game.social!.scenes!;
  check(
    cScenes.length === 2 && cScenes[0].kind === 'push' && cScenes[1].kind === 'drink',
    'пара: сцены push и drink отдельно (не mutual)',
  );
  fireUntil(() => cDone === 1, 'таймера пары');
  // Таймер интерстишла звал recorder, не advance: фазу окна возвращаем сами.
  applySeats(c.code, [], 'reveal');
  beginWindow(c.code);
  ok(act(c.code, pa, 'push', pb), 'пара: push A→B в новом окне');
  ok(act(c.code, pb, 'push', pa), 'пара: push B→A в том же окне');
  check(room(c.code).game.social!.queued === 1, 'взаимный толчок: очередь 1 (слились)');
  startInterstitial(c.code, () => {
    cDone += 1;
  });
  const mutual = room(c.code).game.social!.scenes!;
  check(
    mutual.length === 1 && mutual[0].kind === 'mutual_push' &&
      ((mutual[0].actorId === pa && mutual[0].targetId === pb) ||
        (mutual[0].actorId === pb && mutual[0].targetId === pa)),
    'взаимный толчок: одна сцена mutual_push с этой парой',
  );
  fireUntil(() => cDone === 2, 'таймера mutual');
  destroySimRoom(c.code);

  // Комната D: границы капа 10% на настоящих submitAct (drink 9/10, push 19/20).
  const d = makeRoom(BASE_SEED + 3, 3, {
    entryPhase: 'reveal',
    seats: [{ insights: 10 }, { insights: 19 }, { insights: 20 }],
  });
  const [d0, d1, d2] = d.ids;
  ok(act(d.code, d0, 'drink', d1), 'кап 10%: drink с банка 10 доступен');
  check(insightsOf(d.code, d0) === 10 - SOCIAL_PRICE_DRINK, 'кап 10%: drink списал 1 (банк 10 → 9)');
  const push19 = act(d.code, d1, 'push', d0);
  check(!push19.ok && push19.error === 'Не хватает инсайтов для этого действия', 'кап 10%: push с банка 19 → ошибка');
  check(insightsOf(d.code, d1) === 19, 'кап 10%: отказ push не меняет банк');
  ok(act(d.code, d2, 'push', d0), 'кап 10%: push с банка 20 доступен');
  check(insightsOf(d.code, d2) === 20 - SOCIAL_PRICE_PUSH, 'кап 10%: push списал 2 (банк 20 → 18)');
  destroySimRoom(d.code);
}

// ===== 3. Полный матч на виртуальных часах (ротация focal → pd → profit) =====

function matchSection(): void {
  setFlow('match');
  // Сид ищем на отдельном ГПСЧ: selectRounds потребляет вызовы, реальный
  // матч должен получить ту же последовательность со свежим сидом.
  let seed: number | null = null;
  for (let s = 1; s <= 500 && seed === null; s++) {
    initRoomRng('SOCSEED', s);
    const rounds = selectRounds('SOCSEED', 30, [], 6);
    dropRoomRng('SOCSEED');
    if (rounds[1] === 'prisoners-dilemma' && rounds[2] === 'profit-sharing') seed = s;
  }
  if (seed === null) die('FAIL: не найден сид ротации focal/pd/profit за 500 попыток');
  const r = makeRoom(seed, 6, { duration: 30 });
  const [p0, p1] = r.ids;

  const started = match.startMatch(r.code);
  check(started !== undefined && room(r.code).game.phase === 'act1_focal', 'матч: старт → act1_focal');
  check(room(r.code).game.social === undefined, 'флаг: без действий поля social нет');
  check(!act(r.code, p0, 'drink', p1).ok, 'матч: вне окна (act1_focal) → ошибка');

  for (const id of r.ids) ok(focal.submitAnswer(r.code, id, 'кот'), 'матч: focal answer');
  fireUntil(() => room(r.code).game.phase === 'reveal', 'матч: reveal');
  check(insightsOf(r.code, p0) === INSIGHTS_MAJORITY, `матч: банк после focal = ${INSIGHTS_MAJORITY}`);
  const capFail = act(r.code, p0, 'push', p1);
  check(!capFail.ok && capFail.error === 'Не хватает инсайтов для этого действия', 'матч: кап push при банке 10 → ошибка');
  check(room(r.code).game.social === undefined, 'матч: отказ не создаёт social');

  fireUntil(() => room(r.code).game.phase === 'pd_subround1', 'матч: pd_subround1');
  check(room(r.code).game.social === undefined, 'матч: без действий интерстишла нет (focal → pd)');

  for (const id of r.ids) ok(pd.submitChoice(r.code, id, 'cooperate'), 'матч: pd cooperate 1');
  fireUntil(() => room(r.code).game.phase === 'pd_intermission', 'матч: pd_intermission');
  fireUntil(() => room(r.code).game.phase === 'pd_subround2', 'матч: pd_subround2');
  for (const id of r.ids) ok(pd.submitChoice(r.code, id, 'cooperate'), 'матч: pd cooperate 2');
  fireUntil(() => room(r.code).game.phase === 'pd_reveal', 'матч: pd_reveal');
  const bankAfterPd = INSIGHTS_MAJORITY + PD_K0_ALL_COOPERATE * (1 + PD_SECOND_MULTIPLIER);
  check(insightsOf(r.code, p0) === bankAfterPd, `матч: банк после pd = ${bankAfterPd}`);

  const scoreBefore = scoreOf(r.code, p0);
  ok(act(r.code, p0, 'drink', p1), 'матч: drink в pd_reveal');
  check(insightsOf(r.code, p0) === bankAfterPd - SOCIAL_PRICE_DRINK, 'матч: списание на цену drink');
  check(scoreOf(r.code, p0) === scoreBefore, 'матч: score не меняется');
  check(!act(r.code, p0, 'drink', p1).ok, 'матч: второе действие в том же окне → ошибка');
  check(projectionLeak(room(r.code)) === null, 'матч: цель не раскрыта до интерстишла');

  fireUntil(() => room(r.code).game.phase === 'social_interstitial', 'матч: интерстишл после окна');
  const inter = room(r.code);
  check(
    inter.game.social!.scenes!.length === 1 && inter.game.social!.scenes![0].actorId === p0 &&
      inter.game.social!.scenes![0].targetId === p1,
    'матч: в интерстишле одна сцена drink p0→p1',
  );
  check(
    inter.game.timerEndsAt! - inter.game.serverTime === SOCIAL_LEAD_MS + SOCIAL_SCENE_MS,
    'матч: длительность LEAD + 1·SCENE',
  );
  check(!act(r.code, p0, 'drink', p1).ok, 'матч: в social_interstitial действия запрещены');

  fireUntil(() => room(r.code).game.phase === 'profit_dictator', 'матч: profit_dictator');
  const carried = room(r.code).game.social!;
  check(carried.actedIds.length === 0 && carried.queued === 0 && carried.scenes === null, 'матч: новое окно — actedIds сброшен');
  check(!act(r.code, p0, 'drink', p1).ok, 'матч: в фазе ввода profit_dictator действия запрещены');

  const dictatorId = profit.getDictatorId(r.code);
  if (!dictatorId) die('FAIL: матч: диктатор не выбран');
  const base = Math.floor(PROFIT_POOL / r.ids.length);
  let rest = PROFIT_POOL - base * r.ids.length;
  const shares = r.ids.map((id) => ({ playerId: id, amount: base + (rest-- > 0 ? 1 : 0) }));
  ok(profit.submitProposal(r.code, dictatorId, shares), 'матч: profit propose');
  fireUntil(() => room(r.code).game.phase === 'profit_voting', 'матч: profit_voting');
  for (const id of r.ids) ok(profit.submitVote(r.code, id, true), 'матч: profit vote');
  fireUntil(() => room(r.code).game.phase === 'profit_results', 'матч: profit_results');

  const bankBeforeSecond = insightsOf(r.code, p0);
  ok(act(r.code, p0, 'drink', p1), 'матч: в следующем окне (profit_results) действие снова доступно');
  check(
    insightsOf(r.code, p0) === bankBeforeSecond - SOCIAL_PRICE_DRINK,
    'матч: второе списание прошло ровно на цену drink',
  );

  fireUntil(() => room(r.code).game.phase === 'social_interstitial', 'матч: финальный интерстишл');
  check(room(r.code).game.social!.scenes!.length === 1, 'матч: финальный интерстишл — 1 сцена');
  fireUntil(() => room(r.code).game.phase === 'auction', 'матч: аукцион после очереди');
  check(room(r.code).game.social!.scenes === null, 'матч: scenes убраны после интерстишла (аукцион)');
  check(room(r.code).game.social!.queued === 0, 'матч: очередь пуста перед аукционом');
  destroySimRoom(r.code);
  setFlow('manual');
}

// ===== 4. Сокеты: боты доводят матч до итогов, ошибки и успешный путь =====

async function socketSection(): Promise<void> {
  const host = await connect();
  const hostTracker = new SyncTracker();
  let hostState: Room | null = null;
  const phaseHistory: GamePhase[] = [];
  host.on('room:state', (s: Room, meta?: StateMeta) => {
    const res = hostTracker.accept(s, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: host ${res.status} (seq=${meta?.seq}, фаза ${s.game.phase})`);
    }
    if (phaseHistory[phaseHistory.length - 1] !== s.game.phase) phaseHistory.push(s.game.phase);
    hostState = s;
    checkPrivacy({ name: 'host', role: 'host', playerId: '' }, s);
    const leak = projectionLeak(s);
    if (leak) die(`PRIVACY_VIOLATION: ТВ видит цели соцдействий до показа — ${leak}`);
  });
  const hs = (): Room => hostState ?? die('FAIL: host не получил room:state');

  const created = await emit(host, 'room:create', { duration: 30 });
  ok(created, 'сокеты: room:create');
  const code = created.code!;

  const bots: Bot[] = [];
  for (let i = 0; i < 3; i++) {
    const bot = new Bot(`Соц${i + 1}`, 'cooperator', 20261209 + i * 7919);
    const s = await connect();
    bot.attach(s);
    const joined = await emit(s, 'room:join', { code, name: bot.name });
    ok(joined, `сокеты: join ${bot.name}`);
    bot.playerId = joined.playerId!;
    bot.playerToken = joined.playerToken ?? '';
    bot.code = code;
    bot.inspect = (s) => {
      const leak = projectionLeak(s);
      if (leak) die(`PRIVACY_VIOLATION: ${bot.name} видит цели соцдействий до показа — ${leak}`);
    };
    bots.push(bot);
  }
  console.log('ok: сокеты: 3 бота-кооператора вошли');

  ok(await emit(host, 'game:start'), 'сокеты: game:start');
  await waitFor(() => hs().game.phase === 'act1_focal', 10_000, 'сокеты: act1_focal');

  // Вне окна (фаза ввода): ошибка, состояние не меняется.
  const outOfWindow = await emit(bots[0].socket, 'social:act', { kind: 'drink', targetId: bots[1].playerId });
  check(
    !outOfWindow.ok && outOfWindow.error === 'Действия доступны только на итогах раунда',
    'сокеты: social:act в act1_focal → ошибка окна',
  );
  check(hs().game.social === undefined, 'сокеты: без успешных действий поля social нет');

  // Боты сами отвечают в focal; ждём итоги первой мини-игры.
  await waitFor(() => hs().game.phase === 'reveal', 25_000, 'сокеты: reveal первой мини-игры');
  const me = hs().players.find((p) => p.id === bots[0].playerId)!;
  check(me.insights <= 10, `сокеты: банк после 1-й мини-игры ≤ 10 (${me.insights})`);

  const self = await emit(bots[0].socket, 'social:act', { kind: 'drink', targetId: bots[0].playerId });
  check(!self.ok && self.error === 'Нельзя выбрать себя', 'сокеты: на себя → ошибка');
  const unknown = await emit(bots[0].socket, 'social:act', { kind: 'drink', targetId: 'nobody' });
  check(!unknown.ok && unknown.error === 'Такого игрока нет в комнате', 'сокеты: неизвестная цель → ошибка');
  const badKind = await emit(bots[0].socket, 'social:act', { kind: 'hug', targetId: bots[1].playerId });
  check(!badKind.ok && badKind.error === 'Неизвестное действие', 'сокеты: неизвестное действие → ошибка');
  const bankBefore = me.insights;
  const scoreBefore = me.score;
  const cap = await emit(bots[0].socket, 'social:act', { kind: 'push', targetId: bots[1].playerId });
  check(!cap.ok && cap.error === 'Не хватает инсайтов для этого действия', 'сокеты: кап push при банке ≤ 10 → ошибка');
  await wait(200);
  const meAfter = hs().players.find((p) => p.id === bots[0].playerId)!;
  check(
    meAfter.insights === bankBefore && meAfter.score === scoreBefore,
    'сокеты: отказы не меняют insights/score (сервер авторитетен)',
  );
  check(hs().game.social === undefined, 'сокеты: отказы не создают social');

  // Успешный путь: ищем окно, где у бота банк ≥ 10 (drink стоит 1, кап 10%).
  // Боты продолжают играть сами; если банк не набрался до аукциона —
  // успешный путь пропускается (основная логика покрыта юнит-секциями).
  let success = false;
  const deadline = activeNow() + 240_000;
  while (!success && activeNow() < deadline) {
    const s = hs();
    if (s.game.phase === 'auction' || s.game.phase === 'results') break;
    if (WINDOW_PHASES.includes(s.game.phase)) {
      const actor = s.players.find((p) => p.connected && p.insights >= 10);
      const target = actor && s.players.find((p) => p.connected && p.id !== actor.id);
      if (actor && target) {
        const actorBot = bots.find((b) => b.playerId === actor.id)!;
        const before = actor.insights;
        const actorScore = actor.score;
        const price = socialPrice('drink', before)!;
        const res = await emit(actorBot.socket, 'social:act', { kind: 'drink', targetId: target.id });
        ok(res, `сокеты: успешный drink при банке ${before}`);
        await waitFor(
          () => hs().players.find((p) => p.id === actor.id)!.insights === before - price,
          5000,
          'сокеты: списание в состоянии',
        );
        const after = hs().players.find((p) => p.id === actor.id)!;
        check(after.insights === before - price, `сокеты: списание ровно на ${price} (банк ${before} → ${after.insights})`);
        check(after.score === actorScore, 'сокеты: score не меняется при списании');
        const soc = hs().game.social!;
        check(
          soc.actedIds.includes(actor.id) && soc.scenes === null && soc.queued >= 1,
          'сокеты: проекция — actedIds/queued, сцены скрыты',
        );
        check(projectionLeak(hs()) === null, 'сокеты: цель не видна ТВ до интерстишла');
        const repeat = await emit(actorBot.socket, 'social:act', { kind: 'drink', targetId: target.id });
        check(
          !repeat.ok && repeat.error === 'В этом раунде действие уже использовано',
          'сокеты: второе действие в том же окне → ошибка',
        );
        await waitFor(() => hs().game.phase === 'social_interstitial', 30_000, 'сокеты: social_interstitial');
        const inter = hs();
        const scenes = inter.game.social!.scenes!;
        check(
          scenes.length >= 1 && scenes.length <= SOCIAL_MAX_SCENES,
          `сокеты: scenes.length ${scenes.length} ≤ ${SOCIAL_MAX_SCENES}`,
        );
        check(
          scenes[0].kind === 'drink' && scenes[0].actorId === actor.id && scenes[0].targetId === target.id,
          'сокеты: первая сцена — наш drink (очередь была пуста)',
        );
        check(
          inter.game.timerEndsAt! - inter.game.serverTime === SOCIAL_LEAD_MS + scenes.length * SOCIAL_SCENE_MS,
          'сокеты: длительность LEAD + n·SCENE',
        );
        const inInter = await emit(actorBot.socket, 'social:act', { kind: 'drink', targetId: target.id });
        check(!inInter.ok, 'сокеты: social:act в social_interstitial → ошибка');
        await waitFor(() => hs().game.phase !== 'social_interstitial', 30_000, 'сокеты: матч продолжается после интерстишла');
        success = true;
        console.log(`ok: сокеты: успешный путь проверен в фазе ${s.game.phase} (банк ${before})`);
        break;
      }
    }
    await wait(200);
  }
  if (!success) {
    check(
      !phaseHistory.includes('social_interstitial'),
      'сокеты: без успешных действий фазы social_interstitial не было',
    );
    console.log('note: сокеты: банк ≥ 10 не набрался до аукциона — успешный путь пропущен (покрыт юнит-секциями)');
  } else {
    check(phaseHistory.includes('social_interstitial'), 'сокеты: интерстишл зафиксирован в истории фаз');
  }

  ok(await emit(host, 'game:reset'), 'сокеты: game:reset');
  await wait(200);
  check(hs().game.phase === 'lobby' && hs().game.social === undefined, 'сокеты: reset убирает social');
  host.emit('room:leave');
  await wait(200);
  host.disconnect();
  for (const b of bots) b.socket.disconnect();
}

async function main(): Promise<void> {
  check(SOCIAL_ACTIONS_ENABLED === true, 'флаг SOCIAL_ACTIONS_ENABLED включён');
  initEngine();
  setFlow('manual');
  pureSection();
  preparedRoomSection();
  matchSection();
  await socketSection();
  if (failures > 0) {
    console.error(`SOCIAL ACTIONS FAILED: ${failures} проверок`);
    process.exit(1);
  }
  console.log('SOCIAL ACTIONS PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));