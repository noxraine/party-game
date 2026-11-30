import { hashState } from '@party-game/shared';
import {
  dispatch,
  disconnect,
  type CommandEvent,
  type Conn,
  type Transport,
} from '../commands';
import { getRoom, initRooms } from '../rooms';
import { createVirtualClock, setClock } from '../runtime';
import type { ReplayFile } from './recorder';

export interface ReplayResult {
  stateHash: string;
  phase: string;
  eventsApplied: number;
}

// Воспроизведение записанной партии в свежем процессе: виртуальные часы,
// no-op transport, сид и код комнаты из лога. Рекордер в этом процессе не
// инициализируется, поэтому повторная запись не происходит.
export function replayLog(log: ReplayFile): ReplayResult {
  const clock = createVirtualClock(log.startedAt);
  setClock(clock);
  initRooms({ onChange: () => {}, onClosed: () => {} });

  const conns = new Map<string, Conn>();
  const connFor = (id: string): Conn => {
    let conn = conns.get(id);
    if (!conn) {
      conn = { id };
      conns.set(id, conn);
    }
    return conn;
  };
  const transport: Transport = {
    join: () => {},
    leave: () => {},
    sendFullState: () => {},
  };

  let eventsApplied = 0;
  for (const [index, event] of log.events.entries()) {
    clock.advanceTo(event.t);
    if (event.kind === 'input') {
      dispatch(
        connFor(event.conn),
        event.event as CommandEvent,
        event.payload,
        transport,
        event.event === 'room:create'
          ? { forceRoom: { code: log.code, seed: log.seed } }
          : undefined,
      );
    } else if (event.kind === 'timer') {
      if (!clock.fireNext()) {
        throw new Error(
          `расхождение таймеров: событие #${index} (t=${event.t}), очередь таймеров пуста`,
        );
      }
    } else {
      disconnect(connFor(event.conn), transport);
    }
    eventsApplied += 1;
  }

  if (log.final) clock.advanceTo(log.final.t);
  const room = getRoom(log.code);
  if (!room) {
    throw new Error(`комната ${log.code} не восстановлена после replay`);
  }
  return {
    stateHash: hashState(room),
    phase: room.game.phase,
    eventsApplied,
  };
}
