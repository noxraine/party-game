import { useEffect, useState } from 'react';
import { socket } from './socket';

export function useServerOffset(): number {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const sync = () =>
      socket.emit('time:sync', Date.now(), (serverTime) =>
        setOffset(serverTime - Date.now()),
      );
    sync();
    socket.on('connect', sync);
    const id = setInterval(sync, 15_000);
    return () => {
      socket.off('connect', sync);
      clearInterval(id);
    };
  }, []);
  return offset;
}

export function useRemainingMs(timerEndsAt: number | null, offset: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, []);
  if (timerEndsAt === null) return 0;
  return Math.max(0, timerEndsAt - (now + offset));
}
