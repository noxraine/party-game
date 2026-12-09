import { createContext, useContext, useEffect, useState } from 'react';

// Пока ТВ-ведущий отключён, сервер ставит таймеры фаз на паузу:
// замораживаем и клиентский отсчёт, чтобы он не «съедал» время паузы.
export const HostAwayContext = createContext(false);

export function useRemainingMs(timerEndsAt: number | null, offset: number): number {
  const hostAway = useContext(HostAwayContext);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (hostAway) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, [hostAway]);
  if (timerEndsAt === null) return 0;
  return Math.max(0, timerEndsAt - (now + offset));
}
