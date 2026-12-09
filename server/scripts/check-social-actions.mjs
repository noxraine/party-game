// Самопроверка социальных действий GRO-20 (без сокетов): dispatch с no-op
// транспортом, виртуальные часы. Проверяет окно действий, кап 5% от insights,
// списание, одно действие за окно, очередь без утечки целей, интерстишл,
// перенос остатка, сброс. Чистые функции — отдельными assert'ами.
// Запуск: node orchestration/lib/check.mjs server/scripts/check-social-actions.mjs
import assert from 'node:assert/strict';
import {
  SOCIAL_LEAD_MS,
  SOCIAL_MAX_SCENES,
  SOCIAL_SCENE_MS,
  socialPrice,
} from '@party-game/shared';
import { dispatch } from '../src/commands.ts';
import {
  closeRoom,
  createRoom,
  getRoom,
  initRooms,
  setPlayerConnected,
} from '../src/rooms.ts';
import { createVirtualClock, setClock } from '../src/runtime.ts';
import { selectRounds } from '../games/rotation.ts';
import { enqueueAct, takeScenes } from '../games/social.ts';
import * as profit from '../games/profit-sharing.ts';

initRooms({ onChange: () => {}, onClosed: () => {} });
const transport = { join: () => {}, leave: () => {}, sendFullState: () => {} };
const clock = createVirtualClock(1_000_000);
setClock(clock);

// --- Чистые функции ---------------------------------------------------------

assert.equal(socialPrice('drink', 19), null, 'drink: банк 19 ниже кап-порога 20');
assert.equal(socialPrice('drink', 20), 1);
assert.equal(socialPrice('push', 39), null, 'push: банк 39 ниже кап-порога 40');
assert.equal(socialPrice('push', 40), 2);
assert.equal(socialPrice('drink', 0), null);

const pushBA = { round: 2, scene: { id: 's1', kind: 'push', actorId: 'B', targetId: 'A' } };
const drink = { round: 2, scene: { id: 's0', kind: 'drink', actorId: 'C', targetId: 'D' } };
const pushAB = { round: 2, scene: { id: 's2', kind: 'push', actorId: 'A', targetId: 'B' } };
const merged = enqueueAct([drink, pushBA], pushAB);
assert.equal(merged.length, 2, 'взаимный толчок сливается в одну сцену');
assert.equal(merged[0].scene.id, 's0', 'место первой сцены сохраняется');
assert.equal(merged[1].scene.kind, 'mutual_push');
assert.equal(merged[1].scene.id, 's1', 'id первой сцены сохраняется');
assert.equal(merged[1].scene.actorId, 'B');
assert.equal(merged[1].scene.targetId, 'A');
const otherWindow = enqueueAct([pushBA], { ...pushAB, round: 3 });
assert.equal(otherWindow.length, 2, 'push из другого окна не сливается');
const drinkNoMerge = enqueueAct(
  [{ round: 2, scene: { id: 'd1', kind: 'drink', actorId: 'B', targetId: 'A' } }],
  pushAB,
);
assert.equal(drinkNoMerge.length, 2, 'drink не сливается с push');

const five = Array.from({ length: 5 }, (_, i) => ({
  round: 1,
  scene: { id: `q${i}`, kind: 'drink', actorId: `a${i}`, targetId: `t${i}` },
}));
const taken = takeScenes(five, SOCIAL_MAX_SCENES);
assert.equal(taken.scenes.length, 3);
assert.equal(taken.rest.length, 2);
assert.equal(taken.scenes[0].id, 'q0');
assert.equal(taken.rest[0].scene.id, 'q3');
assert.equal(takeScenes(five, 0).scenes.length, 0);

// --- Живой матч -------------------------------------------------------------

// Сид, при котором ротация = focal → prisoners-dilemma → profit-sharing.
let seed = null;
for (let s = 1; s <= 500 && seed === null; s++) {
  const scratch = `93${String(s).padStart(4, '0')}`;
  createRoom('soc-scratch', 30, { code: scratch, seed: s });
  const rounds = selectRounds(scratch, 30, [], 4);
  if (rounds[1] === 'prisoners-dilemma' && rounds[2] === 'profit-sharing') seed = s;
  closeRoom(scratch);
}
assert.notEqual(seed, null, 'сид для ротации focal/pd/profit найден');

const CODE = '920001';
const host = { id: 'soc-host' };
assert.equal(
  dispatch(host, 'room:create', { duration: 30 }, transport, {
    forceRoom: { code: CODE, seed },
  }).ok,
  true,
);
const players = [1, 2, 3, 4].map((i) => ({ id: `soc-p${i}` }));
for (const [i, conn] of players.entries()) {
  assert.equal(
    dispatch(conn, 'room:join', { code: CODE, name: `Игрок ${i + 1}` }, transport).ok,
    true,
  );
}
const [p1, p2, p3, p4] = players;
const act = (conn, kind, targetId) => dispatch(conn, 'social:act', { kind, targetId }, transport);
const fire = () => assert.equal(clock.fireNext(CODE), true, 'есть таймер комнаты');
const insights = (id) => getRoom(CODE).players.find((p) => p.id === id).insights;

assert.equal(dispatch(host, 'game:start', undefined, transport).ok, true);
assert.equal(getRoom(CODE).game.phase, 'act1_focal');
assert.equal(getRoom(CODE).game.social, undefined, 'без действий поля social нет');

// Вне окна итогов действие отклоняется, состояние не меняется.
assert.equal(act(p1, 'drink', p2.id).ok, false);
assert.equal(getRoom(CODE).game.social, undefined);

// Раунд 1: все в большинстве → +10. Кап 5%: floor(0.05·10)=0 → drink недоступен.
for (const conn of players) {
  assert.equal(dispatch(conn, 'focal:answer', { answer: 'кот' }, transport).ok, true);
}
fire();
assert.equal(getRoom(CODE).game.phase, 'reveal');
assert.equal(insights(p1.id), 10);
const capFail = act(p1, 'drink', p2.id);
assert.equal(capFail.ok, false);
assert.equal(capFail.error, 'Не хватает инсайтов для этого действия');
assert.equal(getRoom(CODE).game.social, undefined, 'отказ не создаёт social');
fire();
assert.equal(getRoom(CODE).game.phase, 'pd_subround1');
assert.equal(getRoom(CODE).game.social, undefined, 'без действий интерстишла нет');

// Раунд 2: все кооперируют оба подраунда → +5 и +10 → банк 25.
for (const conn of players) {
  assert.equal(dispatch(conn, 'pd:choose', { choice: 'cooperate' }, transport).ok, true);
}
fire();
assert.equal(getRoom(CODE).game.phase, 'pd_intermission');
fire();
assert.equal(getRoom(CODE).game.phase, 'pd_subround2');
for (const conn of players) {
  assert.equal(dispatch(conn, 'pd:choose', { choice: 'cooperate' }, transport).ok, true);
}
fire();
assert.equal(getRoom(CODE).game.phase, 'pd_reveal');
assert.equal(insights(p1.id), 25);

// Окно итогов: валидация и списание.
assert.equal(act(p1, 'hug', p2.id).ok, false, 'неизвестное действие');
assert.equal(act(p1, 'drink', p1.id).ok, false, 'запрет на себя');
assert.equal(act(p1, 'drink', 'nobody').ok, false, 'неизвестная цель');
assert.equal(act(p2, 'push', p1.id).ok, false, 'push при банке 25 недоступен (кап)');
setPlayerConnected(CODE, p4.id, false);
assert.equal(act(p3, 'drink', p4.id).ok, false, 'отключённая цель');
setPlayerConnected(CODE, p4.id, true);

const scoreBefore = getRoom(CODE).players.find((p) => p.id === p1.id).score;
assert.equal(act(p1, 'drink', p2.id).ok, true);
assert.equal(insights(p1.id), 24, 'списание из insights');
assert.equal(
  getRoom(CODE).players.find((p) => p.id === p1.id).score,
  scoreBefore,
  'score не трогается',
);
assert.equal(act(p1, 'drink', p3.id).ok, false, 'одно действие за окно');
assert.equal(act(p2, 'drink', p1.id).ok, true);
assert.equal(act(p3, 'drink', p4.id).ok, true);
assert.equal(act(p4, 'drink', p3.id).ok, true);

const social = getRoom(CODE).game.social;
assert.equal(social.round, 2);
assert.deepEqual(social.actedIds, [p1.id, p2.id, p3.id, p4.id]);
assert.equal(social.queued, 4);
assert.equal(social.scenes, null, 'цели в очереди не раскрываются до показа');
assert.equal(JSON.stringify(social).includes('targetId'), false);

// Интерстишл: первые 3 сцены, остаток 1 переносится.
fire();
assert.equal(getRoom(CODE).game.phase, 'social_interstitial');
const inter = getRoom(CODE).game.social;
assert.equal(inter.scenes.length, SOCIAL_MAX_SCENES);
assert.equal(inter.queued, 1);
assert.equal(inter.scenes.every((s) => s.kind === 'drink'), true);
assert.equal(
  getRoom(CODE).game.timerEndsAt - clock.now(),
  SOCIAL_LEAD_MS + SOCIAL_MAX_SCENES * SOCIAL_SCENE_MS,
);
assert.equal(act(p1, 'drink', p2.id).ok, false, 'вне окна итогов действий нет');
fire();

// Раунд 3 (profit): новое окно, actedIds сброшен, остаток очереди жив.
assert.equal(getRoom(CODE).game.phase, 'profit_dictator');
const carried = getRoom(CODE).game.social;
assert.deepEqual(carried.actedIds, []);
assert.equal(carried.queued, 1);
assert.equal(carried.scenes, null);
assert.equal(carried.round, 3);

const dictatorId = profit.getDictatorId(CODE);
const dictatorConn = players.find((p) => p.id === dictatorId);
const shares = players.map((p) => ({
  playerId: p.id,
  amount: p.id === dictatorId ? 12 : 6,
}));
assert.equal(
  dispatch(dictatorConn, 'profit:propose', { shares }, transport).ok,
  true,
);
fire();
assert.equal(getRoom(CODE).game.phase, 'profit_voting');
for (const conn of players) {
  assert.equal(dispatch(conn, 'profit:vote', { accept: true }, transport).ok, true);
}
fire();
assert.equal(getRoom(CODE).game.phase, 'profit_results');

// Остаток прошлого окна + новое действие → 2 сцены в финальном интерстишле.
assert.equal(act(p1, 'drink', p2.id).ok, true, 'в новом окне действие снова доступно');
assert.equal(getRoom(CODE).game.social.queued, 2);
fire();
assert.equal(getRoom(CODE).game.phase, 'social_interstitial');
const last = getRoom(CODE).game.social;
assert.equal(last.scenes.length, 2);
assert.equal(last.queued, 0);
assert.equal(last.scenes[0].actorId, p4.id, 'остаток прошлого окна играет первым');
assert.equal(last.scenes[1].actorId, p1.id);
assert.equal(
  getRoom(CODE).game.timerEndsAt - clock.now(),
  SOCIAL_LEAD_MS + 2 * SOCIAL_SCENE_MS,
);
fire();

// Очередь пуста → аукцион, scenes убраны (только в фазе интерстишла).
assert.equal(getRoom(CODE).game.phase, 'auction');
assert.equal(getRoom(CODE).game.social.scenes, null);
assert.equal(getRoom(CODE).game.social.queued, 0);

// Сброс убирает social и обнуляет банки.
assert.equal(dispatch(host, 'game:reset', undefined, transport).ok, true);
assert.equal(getRoom(CODE).game.phase, 'lobby');
assert.equal(getRoom(CODE).game.social, undefined);
assert.equal(insights(p1.id), 0);

// Чистка: уход ведущего уничтожает комнату и снимает таймеры.
dispatch(host, 'room:leave', undefined, transport);
assert.equal(clock.pendingCount(), 0, 'таймеров не осталось');

console.log('SOCIAL ACTIONS CHECK PASSED');