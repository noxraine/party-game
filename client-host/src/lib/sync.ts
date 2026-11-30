import { useCallback, useEffect, useRef, useState } from 'react';
import { SyncTracker, type Room, type StateMeta } from '@party-game/shared';
import { socket } from './socket';
import { clearHostSession, loadHostSession } from './hostSession';

const CLIENT = 'host';
const FULL_STATE_MIN_INTERVAL_MS = 1_000;

function warnDesync(status: string, expected: number, got: number | undefined): void {
  if (import.meta.env.DEV || localStorage.getItem('dvorik:debug-sync') === '1') {
    console.warn(`DESYNC: ${CLIENT} ${status} expected=${expected} got=${got}`);
  }
}

export function useRoomSync(
  onRoom: (room: Room) => void,
  onReclaimFailed?: () => void,
): () => void {
  const [tracker] = useState(() => new SyncTracker());
  const onRoomRef = useRef(onRoom);
  onRoomRef.current = onRoom;
  const onReclaimFailedRef = useRef(onReclaimFailed);
  onReclaimFailedRef.current = onReclaimFailed;
  const hadRoomRef = useRef(false);
  const disconnectedRef = useRef(false);
  const reclaimPendingRef = useRef(false);
  const lastRequestRef = useRef(0);

  const reset = useCallback(() => {
    tracker.reset();
    hadRoomRef.current = false;
  }, [tracker]);

  useEffect(() => {
    const requestFullState = () => {
      // Пока reclaim не завершён, сокет ещё не ведущий — сервер не ответит.
      if (reclaimPendingRef.current) return;
      const now = Date.now();
      if (now - lastRequestRef.current < FULL_STATE_MIN_INTERVAL_MS) return;
      lastRequestRef.current = now;
      socket.emit('room:request_full_state');
    };
    const onState = (room: Room, meta?: StateMeta) => {
      const result = tracker.accept(room, meta);
      if (
        result.status === 'ok' ||
        result.status === 'resynced' ||
        result.status === 'no_meta'
      ) {
        hadRoomRef.current = true;
        onRoomRef.current(room);
        return;
      }
      if (result.status === 'stale') return;
      const expected =
        result.expected ?? (tracker.lastSeq === null ? 0 : tracker.lastSeq + 1);
      warnDesync(result.status, expected, meta?.seq);
      requestFullState();
    };
    const attemptReclaim = () => {
      const session = loadHostSession();
      if (!session || reclaimPendingRef.current) return;
      reclaimPendingRef.current = true;
      tracker.reset();
      lastRequestRef.current = 0;
      socket.emit('room:reclaim_host', session, (res) => {
        // Ack устаревшей попытки (сессия уже удалена/заменена) игнорируем.
        if (loadHostSession()?.token !== session.token) return;
        reclaimPendingRef.current = false;
        if (res.ok) {
          // Полное состояние сервер уже прислал сам (до ack).
          hadRoomRef.current = true;
          return;
        }
        clearHostSession();
        reset();
        onReclaimFailedRef.current?.();
      });
    };
    const onClosed = () => {
      clearHostSession();
      reset();
    };
    const onDisconnect = () => {
      disconnectedRef.current = true;
      reclaimPendingRef.current = false;
    };
    const onConnect = () => {
      const reconnect = disconnectedRef.current;
      disconnectedRef.current = false;
      if (loadHostSession()) {
        attemptReclaim();
        return;
      }
      if (!reconnect) return;
      tracker.reset();
      lastRequestRef.current = 0;
      if (hadRoomRef.current) socket.emit('room:request_full_state');
    };
    socket.on('room:state', onState);
    socket.on('room:closed', onClosed);
    socket.on('disconnect', onDisconnect);
    socket.on('connect', onConnect);
    // Загрузка страницы с сохранённой сессией: сокет мог подключиться до эффекта.
    if (socket.connected) attemptReclaim();
    return () => {
      socket.off('room:state', onState);
      socket.off('room:closed', onClosed);
      socket.off('disconnect', onDisconnect);
      socket.off('connect', onConnect);
    };
  }, [tracker, reset]);

  return reset;
}
