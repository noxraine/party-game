// Самопроверка устойчивости таймеров (без сокетов): исключение в колбэке
// не роняет процесс, соседние таймеры срабатывают, now() не остаётся замороженным.
// Запуск: node orchestration/lib/check.mjs server/scripts/check-timer-safety.mjs
import assert from 'node:assert/strict';
import {
  createVirtualClock,
  realClock,
  setTimerFiredHook,
  withFrozenNow,
} from '../src/runtime.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Перехватываем console.error, чтобы проверить факт логирования с ключом комнаты.
const originalError = console.error;
const logged = [];
console.error = (...args) => logged.push(args);

try {
  // 1. realClock: бросающий таймер не мешает таймеру другой комнаты.
  const hookKeys = [];
  setTimerFiredHook((key) => hookKeys.push(key));
  const fired = [];
  realClock.setTimer('BOOM_REAL', () => {
    fired.push('boom');
    throw new Error('boom real callback');
  }, 5);
  realClock.setTimer('OK_REAL', () => fired.push('ok'), 15);
  await sleep(80);
  assert.deepEqual(fired, ['boom', 'ok'], 'neighbour timer must fire after a throwing one');
  assert.ok(hookKeys.includes('BOOM_REAL'), 'timerFiredHook must run for throwing timer');
  assert.ok(hookKeys.includes('OK_REAL'));
  assert.ok(
    logged.some((args) => String(args[0]).includes('BOOM_REAL') && args[1] instanceof Error),
    'failure must be logged via console.error with room key and error',
  );

  // Очередь ключа не сломана: новый таймер того же ключа срабатывает.
  realClock.setTimer('BOOM_REAL', () => fired.push('again'), 5);
  await sleep(40);
  assert.ok(fired.includes('again'), 'same-key timer must work after a throw');

  // now() не заморожен после броска (withFrozenNow снял заморозку в finally).
  const t1 = realClock.now();
  await sleep(10);
  const t2 = realClock.now();
  assert.ok(t2 > t1, 'now() must keep advancing after a throwing callback');

  // Прямой бросок из withFrozenNow пробрасывается, но заморозку снимает.
  assert.throws(() => withFrozenNow(() => { throw new Error('direct'); }), /direct/);
  const t3 = realClock.now();
  await sleep(10);
  assert.ok(realClock.now() > t3, 'now() must advance after withFrozenNow throw');
  setTimerFiredHook(undefined);

  // 2. createVirtualClock: то же поведение, fireNext не бросает наружу.
  const vc = createVirtualClock(1000);
  const vHookKeys = [];
  setTimerFiredHook((key) => vHookKeys.push(key));
  const vFired = [];
  vc.setTimer('BOOM_V', () => {
    vFired.push('boom');
    throw new Error('boom virtual callback');
  }, 10);
  vc.setTimer('OK_V', () => vFired.push('ok'), 20);
  assert.equal(vc.fireNext(), true, 'fireNext must not rethrow callback error');
  assert.equal(vc.fireNext(), true, 'neighbour virtual timer must fire');
  assert.deepEqual(vFired, ['boom', 'ok']);
  assert.deepEqual(vHookKeys, ['BOOM_V', 'OK_V'], 'hook must run for both virtual timers');
  assert.equal(vc.now(), 1020);
  assert.equal(vc.pendingCount(), 0);
  assert.ok(
    logged.some((args) => String(args[0]).includes('BOOM_V') && args[1] instanceof Error),
    'virtual failure must be logged with room key',
  );
  setTimerFiredHook(undefined);
} finally {
  console.error = originalError;
  setTimerFiredHook(undefined);
}

console.log('TIMER SAFETY CHECK PASSED');