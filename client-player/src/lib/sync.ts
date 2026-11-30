import { useCallback, useEffect, useRef, useState } from 'react';
import { SyncTracker, type Room, type StateMeta } from '@party-game/shared';
import { socket } from './socket';

const CLIENT = 'player';
const FULL_STATE_MIN_INTERVAL_MS = 1_000;

function warnDesync(status: string, expected: number, got: number | undefined): void {
  if (import.meta.env.DEV || localStorage.getItem('dvorik:debug-sync') === '1') {
    console.warn(`DESYNC: ${CLIENT} ${status} expected=${expected} got=${got}`);
  }
}

export function useRoomSync(onRoom: (room: Room) => void): () => void {
  const [tracker] = useState(() => new SyncTracker());
  const onRoomRef = useRef(onRoom);
  onRoomRef.current = onRoom;
  const hadRoomRef = useRef(false);
  const disconnectedRef = useRef(false);
  const lastRequestRef = useRef(0);

  const reset = useCallback(() => {
    tracker.reset();
    hadRoomRef.current = false;
  }, [tracker]);

  useEffect(() => {
    const requestFullState = () => {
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
    const onClosed = () => reset();
    const onDisconnect = () => {
      disconnectedRef.current = true;
    };
    const onConnect = () => {
      if (!disconnectedRef.current) return;
      disconnectedRef.current = false;
      tracker.reset();
      lastRequestRef.current = 0;
      if (!hadRoomRef.current) return;
      const code = localStorage.getItem('dvorik:code');
      const name = localStorage.getItem('dvorik:name');
      if (!code || !name) return;
      socket.emit('room:join', { code, name }, (res) => {
        if (res.ok) socket.emit('room:request_full_state');
      });
    };
    socket.on('room:state', onState);
    socket.on('room:closed', onClosed);
    socket.on('disconnect', onDisconnect);
    socket.on('connect', onConnect);
    return () => {
      socket.off('room:state', onState);
      socket.off('room:closed', onClosed);
      socket.off('disconnect', onDisconnect);
      socket.off('connect', onConnect);
    };
  }, [tracker, reset]);

  return reset;
}
