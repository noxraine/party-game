import { useEffect } from 'react';

// D-pad навигация для ТВ: фокус ходит между [data-nav] по геометрии
// (ближайший элемент в направлении стрелки). Enter/OK — обычное нажатие.
// Back по умолчанию игнорируется (из лобби нечего закрывать).

type Direction = 'up' | 'down' | 'left' | 'right';

const ARROWS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

const BACK_KEYS = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack']);
const BACK_CODES = new Set([4, 10009, 461]);

function navElements(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-nav]')).filter(
    (el) =>
      !(el as HTMLButtonElement).disabled &&
      el.getAttribute('aria-disabled') !== 'true' &&
      el.getClientRects().length > 0,
  );
}

function center(el: HTMLElement): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function findNearest(from: HTMLElement, dir: Direction): HTMLElement | null {
  const a = center(from);
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of navElements()) {
    if (el === from) continue;
    const b = center(el);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const primary =
      dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
    if (primary <= 8) continue;
    const cross = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    const score = primary + cross * 2;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function focusInitial(): void {
  const preferred = document.querySelector<HTMLElement>(
    '[data-nav-autofocus]:not([disabled])',
  );
  const target = preferred ?? navElements()[0] ?? null;
  target?.focus();
}

export interface SpatialNavOptions {
  onBack?: () => void;
  // Смена ключа (экрана) возвращает фокус на [data-nav-autofocus].
  resetKey?: string | number;
}

export function useSpatialNav({ onBack, resetKey }: SpatialNavOptions = {}): void {
  useEffect(() => {
    focusInitial();
  }, [resetKey]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const onNav = active !== null && active.hasAttribute('data-nav');
      const dir = ARROWS[e.key];
      if (dir) {
        const next = onNav ? findNearest(active, dir) : (navElements()[0] ?? null);
        if (next) {
          next.focus();
          e.preventDefault();
        }
        return;
      }
      if (e.key === 'Enter' || e.keyCode === 13) {
        // На сфокусированной кнопке Enter сам даёт click — не дублируем.
        if (onNav) return;
        const first = navElements()[0];
        if (first) {
          first.focus();
          e.preventDefault();
        }
        return;
      }
      // DPAD_CENTER / ENTER на пультах Android TV не всегда дают click.
      if (e.keyCode === 23 || e.keyCode === 66) {
        if (onNav) {
          active.click();
          e.preventDefault();
        }
        return;
      }
      if (BACK_KEYS.has(e.key) || BACK_CODES.has(e.keyCode)) {
        if (onBack) {
          onBack();
          e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onBack]);
}
