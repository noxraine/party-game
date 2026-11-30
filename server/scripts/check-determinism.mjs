// Самопроверка детерминизма runtime (без сокетов): ГПСЧ с одним сидом даёт
// одну последовательность, виртуальные часы запускают таймеры в порядке due.
// Запуск: node orchestration/lib/check.mjs server/scripts/check-determinism.mjs
import assert from 'node:assert/strict';
import {
  createRng,
  createVirtualClock,
  dropRoomRng,
  initRoomRng,
  realClock,
  roomRandom,
  setTimerFiredHook,
} from '../src/runtime.ts';
import { closeRoom, createRoom, getRoomSeed } from '../src/rooms.ts';

// 1. ГПСЧ: один сид — одна последовательность, значения в [0, 1).
const seqA = Array.from({ length: 1000 }, createRng(42));
const seqB = Array.from({ length: 1000 }, createRng(42));
assert.deepEqual(seqA, seqB, 'same seed must give same sequence');
for (const x of seqA) assert.ok(x >= 0 && x < 1, 'rng value out of [0,1)');
const seqC = Array.from({ length: 1000 }, createRng(43));
assert.notDeepEqual(seqA, seqC, 'different seeds must differ');

// 2. Реестр ГПСЧ комнат: одинаковый сид — одинаковая последовательность,
// неинициализированная комната бросает ошибку, drop очищает.
initRoomRng('RNG_A', 7);
initRoomRng('RNG_B', 7);
const roomSeqA = Array.from({ length: 100 }, () => roomRandom('RNG_A'));
const roomSeqB = Array.from({ length: 100 }, () => roomRandom('RNG_B'));
assert.deepEqual(roomSeqA, roomSeqB, 'room rng must be seed-deterministic');
assert.throws(() => roomRandom('RNG_MISSING'), /not initialized/);
dropRoomRng('RNG_A');
dropRoomRng('RNG_B');
assert.throws(() => roomRandom('RNG_A'), /not initialized/);

// 3. Виртуальные часы: порядок due, при равенстве — порядок создания;
// advanceTo не запускает таймеры; clearTimer снимает таймер.
const vc = createVirtualClock(1000);
const fired = [];
vc.setTimer('V', () => fired.push('late'), 300); // due 1300
vc.setTimer('V', () => fired.push('first'), 100); // due 1100, создан раньше
vc.setTimer('V', () => fired.push('second'), 100); // due 1100, создан позже
const cancelled = vc.setTimer('V', () => fired.push('cancelled'), 50);
vc.clearTimer(cancelled);
vc.clearTimer(undefined);
vc.clearTimer(null);
assert.equal(vc.pendingCount(), 3);
vc.advanceTo(1200);
assert.equal(vc.now(), 1200);
assert.deepEqual(fired, [], 'advanceTo must not fire timers');
assert.equal(vc.fireNext(), true);
assert.equal(vc.now(), 1200, 'fireNext must not move time backwards');
assert.equal(vc.fireNext(), true);
assert.equal(vc.fireNext(), true);
assert.equal(vc.now(), 1300, 'fireNext must set time to due');
assert.deepEqual(fired, ['first', 'second', 'late']);
assert.equal(vc.pendingCount(), 0);
assert.equal(vc.fireNext(), false);

// Таймер, созданный из колбэка, попадает в очередь с due от текущего времени.
const vc2 = createVirtualClock(0);
const order2 = [];
vc2.setTimer('V2', () => {
  order2.push('outer');
  vc2.setTimer('V2', () => order2.push('inner'), 10);
}, 5);
vc2.fireNext();
vc2.fireNext();
assert.deepEqual(order2, ['outer', 'inner']);
assert.equal(vc2.now(), 15);

// 4. Реальные часы: хук onTimerFired вызывается ПЕРЕД колбэком; clearTimer работает.
const events = [];
setTimerFiredHook((roomCode, t) => events.push(['hook', roomCode, typeof t]));
const handle = realClock.setTimer('HOOK', () => events.push(['fn']), 5);
assert.ok(handle);
const cancelledReal = realClock.setTimer('HOOK', () => events.push(['must-not-fire']), 5);
realClock.clearTimer(cancelledReal);
realClock.clearTimer(undefined);
await new Promise((r) => setTimeout(r, 50));
setTimerFiredHook(undefined);
assert.equal(events.length, 2, 'cancelled real timer must not fire');
assert.equal(events[0][0], 'hook');
assert.equal(events[0][1], 'HOOK');
assert.equal(events[0][2], 'number');
assert.equal(events[1][0], 'fn');

// 5. createRoom с opts: сид сохраняется, ГПСЧ комнаты детерминирован,
// closeRoom убирает ГПСЧ.
const room1 = createRoom('host-1', 20, { code: '900001', seed: 123 });
const room2 = createRoom('host-2', 20, { code: '900002', seed: 123 });
assert.equal(getRoomSeed('900001'), 123);
assert.equal(getRoomSeed('900002'), 123);
const s1 = Array.from({ length: 50 }, () => roomRandom(room1.code));
const s2 = Array.from({ length: 50 }, () => roomRandom(room2.code));
assert.deepEqual(s1, s2, 'rooms with same seed must match');
closeRoom('900001');
closeRoom('900002');
assert.equal(getRoomSeed('900001'), undefined);
assert.throws(() => roomRandom('900001'), /not initialized/);

// Комната без opts получает код и сид из serverRandom.
const auto = createRoom('host-3');
assert.match(auto.code, /^\d+$/);
assert.equal(typeof getRoomSeed(auto.code), 'number');
assert.ok(roomRandom(auto.code) >= 0);
closeRoom(auto.code);

console.log('DETERMINISM CHECK PASSED');
