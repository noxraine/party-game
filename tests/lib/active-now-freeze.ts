// Регрессия на гонку пробуждения в tests/lib/net.ts: activeNow() обязан
// вычитать паузу машины синхронно, при самом чтении, а не ждать тика
// setInterval(250). Подменяем Date.now фейковыми часами и «замораживаем»
// машину на 284с между двумя синхронными чтениями — интервал за это время
// физически не может сработать. На старом коде (вычет только в интервале)
// второй reading включает всю паузу и тест падает.
import assert from 'node:assert/strict';
import { activeNow } from './net';

const realNow = Date.now;
let fake = realNow();
Date.now = () => fake;

try {
  // Синхронизируем lastTick детектора с фейковыми часами.
  const base = activeNow();

  // Обычное активное время (< FREEZE_GAP_MS) считается как есть.
  fake += 1000;
  assert.equal(activeNow() - base, 1000, 'активное время до паузы должно течь');

  // Пауза машины 284с: сразу после пробуждения, до любого тика интервала,
  // activeNow() не должен включать зазор в активное время.
  const beforePause = activeNow();
  fake += 284_000;
  const afterPause = activeNow();
  assert.equal(
    afterPause - beforePause,
    0,
    `пауза машины не вычтена синхронно: activeNow скакнул на ${afterPause - beforePause}ms`,
  );

  // После вычета паузы активное время снова течёт: настоящий стопор
  // по-прежнему съедает бюджет (шаги < FREEZE_GAP_MS не считаются паузой).
  const t0 = activeNow();
  for (let i = 0; i < 5; i++) {
    fake += 1000;
    activeNow();
  }
  assert.equal(activeNow() - t0, 5000, 'активное время после паузы должно течь');
} finally {
  Date.now = realNow;
}

console.log('activeNow вычитает паузу машины синхронно: OK');
