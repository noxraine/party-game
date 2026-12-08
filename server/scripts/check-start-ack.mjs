// Самопроверка честного ack game:start / game:next (без сокетов): dispatch
// с no-op транспортом и forceRoom. Неудачный старт не создаёт план и не сдвигает ГПСЧ.
// Запуск: node orchestration/lib/check.mjs server/scripts/check-start-ack.mjs
import assert from 'node:assert/strict';
import { dispatch } from '../src/commands.ts';
import { closeRoom, createRoom, getRoom, initRooms } from '../src/rooms.ts';
import { roomRandom } from '../src/runtime.ts';
import { hasPlan } from '../games/match.ts';

initRooms({ onChange: () => {}, onClosed: () => {} });
const transport = { join: () => {}, leave: () => {}, sendFullState: () => {} };
const SEED = 42;

const host = { id: 'ack-host' };
const created = dispatch(host, 'room:create', { duration: 20 }, transport, {
  forceRoom: { code: '910001', seed: SEED },
});
assert.equal(created.ok, true);
assert.equal(created.code, '910001');

// (а) Старт без игроков: ok:false, фаза lobby, план не создан.
const a = dispatch(host, 'game:start', undefined, transport);
assert.equal(a.ok, false);
assert.equal(a.error, 'Нужно минимум 2 игрока');
assert.equal(getRoom('910001').game.phase, 'lobby');
assert.equal(hasPlan('910001'), false, 'failed start must not create a plan');

// game:next без игроков даёт ту же ошибку про игроков.
const aNext = dispatch(host, 'game:next', undefined, transport);
assert.equal(aNext.ok, false);
assert.equal(aNext.error, 'Нужно минимум 2 игрока');
assert.equal(getRoom('910001').game.phase, 'lobby');

// Неудачный старт не потребляет ГПСЧ комнаты: последовательность после
// неудачи совпадает с нетронутым ГПСЧ того же сида.
const hostB = { id: 'ack-host-b' };
dispatch(hostB, 'room:create', { duration: 20 }, transport, {
  forceRoom: { code: '910002', seed: SEED },
});
assert.equal(dispatch(hostB, 'game:start', undefined, transport).ok, false);
createRoom('ack-ref', 20, { code: '910003', seed: SEED });
const seqAfterFail = Array.from({ length: 20 }, () => roomRandom('910002'));
const seqFresh = Array.from({ length: 20 }, () => roomRandom('910003'));
assert.deepEqual(seqAfterFail, seqFresh, 'failed start must not consume room rng');

// (б) После входа двух игроков (MIN_PLAYERS=2) тот же сид/комната стартует:
// ok:true, фаза сменилась, вопрос совпадает с контрольной комнатой того же сида.
const player = { id: 'ack-player' };
const joined = dispatch(player, 'room:join', { code: '910001', name: 'Игрок' }, transport);
assert.equal(joined.ok, true);
const player2 = { id: 'ack-player-2' };
assert.equal(dispatch(player2, 'room:join', { code: '910001', name: 'Игрок 2' }, transport).ok, true);
const b = dispatch(host, 'game:start', undefined, transport);
assert.equal(b.ok, true, 'start after join must succeed');
assert.equal(getRoom('910001').game.phase, 'act1_focal');
assert.equal(hasPlan('910001'), true);

const hostCtrl = { id: 'ack-host-ctrl' };
dispatch(hostCtrl, 'room:create', { duration: 20 }, transport, {
  forceRoom: { code: '910004', seed: SEED },
});
const ctrlPlayer = { id: 'ack-ctrl-player' };
dispatch(ctrlPlayer, 'room:join', { code: '910004', name: 'Игрок' }, transport);
dispatch({ id: 'ack-ctrl-player-2' }, 'room:join', { code: '910004', name: 'Игрок 2' }, transport);
assert.equal(dispatch(hostCtrl, 'game:start', undefined, transport).ok, true);
assert.equal(
  getRoom('910001').game.focal.questionId,
  getRoom('910004').game.focal.questionId,
  'failed attempt must not shift the seed of the room',
);

// (в) Повторный game:start в активной фазе: ok:false, фаза не меняется.
const phaseBefore = getRoom('910001').game.phase;
const c = dispatch(host, 'game:start', undefined, transport);
assert.equal(c.ok, false);
assert.equal(c.error, 'Сейчас нельзя начать игру');
assert.equal(getRoom('910001').game.phase, phaseBefore);

// (г) game:next в активной фазе: ok:false, фаза не меняется.
const d = dispatch(host, 'game:next', undefined, transport);
assert.equal(d.ok, false);
assert.equal(d.error, 'Сейчас нельзя начать следующий раунд');
assert.equal(getRoom('910001').game.phase, phaseBefore);

// (д) Не ведущий: ok:false для обоих событий.
const e1 = dispatch(player, 'game:start', undefined, transport);
assert.equal(e1.ok, false);
assert.equal(e1.error, 'Только ведущий может начать игру');
const e2 = dispatch(player, 'game:next', undefined, transport);
assert.equal(e2.ok, false);
assert.equal(e2.error, 'Только ведущий может продолжить');
const stranger = { id: 'ack-nobody' };
assert.equal(dispatch(stranger, 'game:start', undefined, transport).ok, false);
assert.equal(dispatch(stranger, 'game:next', undefined, transport).ok, false);

// Чистка: уход ведущих уничтожает комнаты и снимает таймеры игр.
dispatch(player, 'room:leave', undefined, transport);
dispatch(ctrlPlayer, 'room:leave', undefined, transport);
dispatch(host, 'room:leave', undefined, transport);
dispatch(hostB, 'room:leave', undefined, transport);
dispatch(hostCtrl, 'room:leave', undefined, transport);
closeRoom('910003');

console.log('START ACK CHECK PASSED');