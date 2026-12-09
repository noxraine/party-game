import { useEffect, useState } from 'react';
import { socket } from './socket';

// Отсчёт без импорта socket — чтобы dev-превью (?dev=…) не открывали соединение.
export { HostAwayContext, useRemainingMs } from './countdown';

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
