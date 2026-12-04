// Проверка catch-up просроченных таймеров (стопор фаз после паузы машины):
// - due в прошлом на незапаузенной комнате → срабатывание на тике watchdog,
//   запоздалый setTimeout не дублирует колбэк;
// - pause с уже просроченным таймером (remaining === 0) → watchdog не двигает
//   фазу, после resume срабатывание сразу, а не через HOST_GRACE_MS;
// - виртуальные часы watchdog не трогает (advanceTo/fireNext как раньше);
// - overdue в fire считается по свежему стенному времени, даже если между
//   началом тика и fire была пауза или держится старый frozenNow.
// Запуск: node orchestration/lib/check.mjs server/scripts/test-timer-catchup.mjs
import assert from 'node:assert/strict';
import {
  catchUpOverdueRealTimers,
  createVirtualClock,
  realClock,
  setClock,
  setTimerLogWriter,
  withFrozenNow,
} from '../src/runtime.ts';
import { createRoom, getRoom, updateRoom } from '../src/rooms.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Блокируем event loop, чтобы due прошёл, а setTimeout ещё не выполнился:
// так тик watchdog виден отдельно от обычного срабатывания.
function blockUntil(t) {
  while (Date.now() < t) {}
}

const records = [];
setTimerLogWriter((line) => records.push(JSON.parse(line)));

try {
  setClock(realClock);

  // 1. Просроченный таймер на незапаузенной комнате: тик watchdog срабатывает
  // сразу, запоздалый setTimeout не дублирует срабатывание.
  createRoom('host-catchup', 10, { code: 'CATCH1', seed: 3 });
  updateRoom('CATCH1', (r) => ({ ...r, game: { ...r.game, phase: 'reveal' } }));
  let fires1 = 0;
  realClock.setTimer('CATCH1', () => {
    fires1++;
    updateRoom('CATCH1', (r) => ({ ...r, game: { ...r.game, phase: 'lobby' } }));
  }, 20);
  blockUntil(Date.now() + 80);
  assert.equal(fires1, 0, 'event loop заблокирован, setTimeout ещё не сработал');
  assert.equal(getRoom('CATCH1').game.phase, 'reveal');
  catchUpOverdueRealTimers();
  assert.equal(fires1, 1, 'просроченный таймер срабатывает на тике watchdog');
  assert.equal(getRoom('CATCH1').game.phase, 'lobby', 'фаза двинулась сразу');
  const watchdogFire = records.find(
    (r) => r.event === 'fire' && r.timer === 'CATCH1' && r.via === 'watchdog',
  );
  assert.ok(watchdogFire, 'fire залогирован с via=watchdog');
  assert.ok(watchdogFire.overdue > 0, 'overdue в записи fire');
  assert.equal(watchdogFire.phase, 'reveal', 'фаза на момент срабатывания');
  await sleep(60);
  assert.equal(fires1, 1, 'запоздалый setTimeout не дублирует колбэк');
  assert.equal(
    records.filter((r) => r.event === 'fire' && r.timer === 'CATCH1').length,
    1,
    'ровно одна запись fire',
  );

  // 2. Pause с уже просроченным таймером: remaining === 0, watchdog не двигает
  // фазу на паузе; после resume — срабатывание сразу (не через HOST_GRACE_MS).
  createRoom('host-catchup', 10, { code: 'CATCH2', seed: 4 });
  updateRoom('CATCH2', (r) => ({ ...r, game: { ...r.game, phase: 'tragedy_position' } }));
  let fires2 = 0;
  realClock.setTimer('CATCH2', () => {
    fires2++;
    updateRoom('CATCH2', (r) => ({ ...r, game: { ...r.game, phase: 'reveal' } }));
  }, 20);
  blockUntil(Date.now() + 80);
  realClock.pauseRoom('CATCH2');
  const pauseRec = records.find(
    (r) => r.event === 'pause' && r.timer === 'CATCH2' && typeof r.id === 'number',
  );
  assert.ok(pauseRec, 'pause таймера залогирован');
  assert.equal(pauseRec.remaining, 0, 'просроченный таймер на паузе с remaining=0');
  assert.ok(pauseRec.due < Date.now(), 'due остался в прошлом');
  catchUpOverdueRealTimers();
  assert.equal(fires2, 0, 'watchdog не срабатывает на паузе');
  await sleep(40);
  catchUpOverdueRealTimers();
  assert.equal(fires2, 0, 'пока комната на паузе, таймер не срабатывает');
  assert.equal(getRoom('CATCH2').game.phase, 'tragedy_position', 'фаза не двинулась на паузе');
  realClock.resumeRoom('CATCH2');
  await sleep(40);
  assert.equal(fires2, 1, 'после resume просроченный таймер срабатывает сразу');
  assert.equal(getRoom('CATCH2').game.phase, 'reveal');

  // 3. Будущие таймеры watchdog не трогает.
  let fires3 = 0;
  const future = realClock.setTimer('CATCH3', () => { fires3++; }, 60_000);
  catchUpOverdueRealTimers();
  assert.equal(fires3, 0, 'таймер с due в будущем не срабатывает');
  realClock.clearTimer(future);

  // 4. Порядок срабатывания нескольких просроченных таймеров — по due.
  const order = [];
  realClock.setTimer('CATCH4', () => order.push('late'), 40);
  realClock.setTimer('CATCH4', () => order.push('early'), 10);
  blockUntil(Date.now() + 90);
  catchUpOverdueRealTimers();
  assert.deepEqual(order, ['early', 'late'], 'просроченные срабатывают в порядке due');
  await sleep(60);
  assert.deepEqual(order, ['early', 'late'], 'без дублей от setTimeout');

  // 5. Виртуальные часы не затрагиваются: advanceTo не срабатывает сам,
  // watchdog их не двигает, fireNext работает как раньше.
  const vc = createVirtualClock(1000);
  let vFires = 0;
  vc.setTimer('CATCHV', () => { vFires++; }, 10);
  vc.advanceTo(5000);
  catchUpOverdueRealTimers();
  assert.equal(vFires, 0, 'watchdog не трогает виртуальные часы');
  assert.equal(vc.pendingCount(), 1);
  assert.equal(vc.fireNext(), true);
  assert.equal(vFires, 1);
  assert.equal(vc.pendingCount(), 0);

  // 6. Пауза между ранней выборкой времени в начале тика и fire (колбэк
  // первого таймера блокирует event loop, как пауза машины): overdue второго
  // таймера должен быть близок к стенному now - due из той же записи fire.
  let fires6 = 0;
  realClock.setTimer('CATCH6', () => { fires6++; blockUntil(Date.now() + 150); }, 10);
  realClock.setTimer('CATCH6', () => { fires6++; }, 30);
  blockUntil(Date.now() + 80);
  catchUpOverdueRealTimers();
  assert.equal(fires6, 2, 'оба просроченных таймера сработали на тике watchdog');
  const fireRecs6 = records.filter(
    (r) => r.event === 'fire' && r.timer === 'CATCH6' && r.via === 'watchdog',
  );
  assert.equal(fireRecs6.length, 2, 'ровно две записи fire');
  const lateFire = fireRecs6[1];
  const wallLag = lateFire.now - lateFire.due;
  assert.ok(wallLag >= 150, 'стенное опоздание включает паузу в колбэке');
  assert.ok(
    Math.abs(wallLag - lateFire.overdue) < 50,
    `overdue (${lateFire.overdue}) близок к стенному лагу (${wallLag}), а не к ранней выборке`,
  );
  await sleep(60);
  assert.equal(fires6, 2, 'запоздалые setTimeout не дублируют колбэки');

  // 7. Старый frozenNow держится во время catch-up (заморозка live-dispatch
  // до паузы): сторож всё равно видит просрочку по стене и пишет стенной overdue.
  let fires7 = 0;
  realClock.setTimer('CATCH7', () => { fires7++; }, 60);
  withFrozenNow(() => {
    blockUntil(Date.now() + 140);
    catchUpOverdueRealTimers();
  });
  assert.equal(fires7, 1, 'таймер просрочен по стене, несмотря на старый frozenNow');
  const fire7 = records.find(
    (r) => r.event === 'fire' && r.timer === 'CATCH7' && r.via === 'watchdog',
  );
  assert.ok(fire7, 'fire залогирован с via=watchdog');
  assert.ok(fire7.overdue >= 60, 'overdue не меньше стенной просрочки');
  assert.ok(
    Math.abs((fire7.now - fire7.due) - fire7.overdue) < 50,
    'overdue близок к стенному now - due из записи fire',
  );
  await sleep(80);
  assert.equal(fires7, 1, 'запоздалый setTimeout не дублирует колбэк');
} finally {
  setTimerLogWriter(undefined);
  setClock(realClock);
  realClock.resumeRoom('CATCH1');
  realClock.resumeRoom('CATCH2');
}

console.log('TIMER CATCHUP TEST PASSED');