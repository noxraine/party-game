import { useEffect, useState } from 'react';

// Единое правило колонок ТВ-сеток игроков: максимум два ряда при 2–10 игроках.
export function gridColsFor(n: number): number {
  if (n <= 4) return Math.max(2, n);
  if (n <= 6) return 3;
  if (n <= 8) return 4;
  return 5;
}

// Размеры проектируются под 1080p и масштабируются через vh (720p без прокрутки).
export function vh(pxAt1080: number): string {
  return `${(pxAt1080 / 10.8).toFixed(3)}vh`;
}

export function useWindowHeight(): number {
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return h;
}

// Пиксельный размер (спрайты, TimerRing), спроектированный под 1080p.
export function useVhPx(pxAt1080: number): number {
  const h = useWindowHeight();
  return Math.max(1, Math.round((pxAt1080 * h) / 1080));
}
