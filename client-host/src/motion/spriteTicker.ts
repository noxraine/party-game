// Один общий requestAnimationFrame-тикер на все flipbook-спрайты.
// Время «виртуальное»: интервалы document.hidden не учитываются (пауза без скачка кадров).
type TickFn = (timeMs: number) => void;

const subscribers = new Set<TickFn>();
let rafId: number | null = null;
let lastReal: number | null = null;
let virtualNow = 0;

function loop(realNow: number) {
  rafId = requestAnimationFrame(loop);
  if (lastReal !== null) virtualNow += realNow - lastReal;
  lastReal = realNow;
  for (const fn of subscribers) fn(virtualNow);
}

function start() {
  if (rafId !== null || subscribers.size === 0 || document.hidden) return;
  lastReal = null;
  rafId = requestAnimationFrame(loop);
}

function stop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  lastReal = null;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else start();
  });
}

export function subscribeSpriteTick(fn: TickFn): () => void {
  subscribers.add(fn);
  start();
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0) stop();
  };
}
