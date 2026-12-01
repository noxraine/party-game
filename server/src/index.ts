import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import type {
  Ack,
  ClientToServerEvents,
  Room,
  ServerToClientEvents,
} from '@party-game/shared';
import { hashState } from '@party-game/shared';
import { getRoom, initRooms } from './rooms';
import { getClock } from './runtime';
import { disconnect, dispatch, type Conn, type Transport } from './commands';
import * as recorder from './replay/recorder';
import * as fake from '../games/fake-artist';
import * as profit from '../games/profit-sharing';

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, Conn>;

const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.get('/', (_req, res) => {
  res.json({ name: 'party-game server', status: 'ok', serverTime: Date.now() });
});

const httpServer = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, never, Conn>(
  httpServer,
  { cors: { origin: true, credentials: true } },
);

const roomSeq = new Map<string, number>();

function viewFor(room: Room, socket: GameSocket): Room {
  const viewerId = socket.data.playerId;
  const fakeId = fake.getFakeId(room.code);
  const fakeWord = fake.getWord(room.code);
  const dictatorId = profit.getDictatorId(room.code);
  // Слово получает только телефон игрока: не host, не фальшивый
  // художник до раскрытия результатов.
  const seeWord =
    viewerId !== undefined &&
    (room.game.phase === 'fake_artist_results' || viewerId !== fakeId);
  return {
    ...room,
    players: room.players.map((p) =>
      p.id === viewerId ? p : { ...p, artifact: null },
    ),
    game: {
      ...room.game,
      fakeArtist: room.game.fakeArtist
        ? { ...room.game.fakeArtist, word: seeWord ? fakeWord : null }
        : null,
      profit:
        room.game.profit &&
        room.game.phase === 'profit_dictator' &&
        viewerId === dictatorId
          ? { ...room.game.profit, dictatorId: viewerId }
          : room.game.profit,
    },
  };
}

function withServerTime(room: Room): Room {
  return { ...room, game: { ...room.game, serverTime: getClock().now() } };
}

function broadcast(room: Room): void {
  const members = io.sockets.adapter.rooms.get(room.code);
  if (!members) return;
  const timed = withServerTime(room);
  const seq = (roomSeq.get(room.code) ?? 0) + 1;
  roomSeq.set(room.code, seq);
  for (const socketId of members) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    const view = viewFor(timed, socket);
    socket.emit('room:state', view, { seq, hash: hashState(view), full: false });
  }
}

initRooms({
  onChange: broadcast,
  onClosed: (code) => {
    roomSeq.delete(code);
    io.to(code).emit('room:closed');
    io.in(code).socketsLeave(code);
  },
});

recorder.initRecorder({ getSeq: (code) => roomSeq.get(code) ?? 0 });

function transportFor(socket: GameSocket): Transport {
  return {
    join(_conn, code) {
      socket.join(code);
      // Broadcast из commit происходит до входа сокета в комнату, поэтому
      // вошедший сокет должен получить состояние отдельной рассылкой.
      const room = getRoom(code);
      if (room) broadcast(room);
    },
    leave(_conn, code) {
      socket.leave(code);
    },
    sendFullState(conn) {
      const { roomCode } = conn;
      const room = roomCode ? getRoom(roomCode) : undefined;
      if (!roomCode || !room) return;
      const view = viewFor(withServerTime(room), socket);
      const seq = roomSeq.get(roomCode) ?? 0;
      socket.emit('room:state', view, { seq, hash: hashState(view), full: true });
    },
  };
}

// Исключение в обработчике не должно убивать процесс: логируем и отвечаем ack.
function handleCommand(
  ack: ((res: Ack) => void) | undefined,
  fn: () => Ack,
): void {
  try {
    // fn() вызывается всегда, даже без ack (room:leave): ack?.(fn()) не стал бы
    // вычислять аргумент при undefined ack.
    const res = fn();
    ack?.(res);
  } catch (err) {
    console.error('socket command failed:', err);
    ack?.({ ok: false, error: 'Внутренняя ошибка сервера' });
  }
}

io.on('connection', (socket) => {
  socket.data.id = socket.id;
  const conn = socket.data;
  const transport = transportFor(socket);

  socket.on('room:create', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'room:create', payload, transport)));
  socket.on('room:join', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'room:join', payload, transport)));
  socket.on('room:reclaim_host', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'room:reclaim_host', payload, transport)));
  socket.on('room:reclaim_player', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'room:reclaim_player', payload, transport)));
  socket.on('room:leave', () => {
    handleCommand(undefined, () => dispatch(conn, 'room:leave', undefined, transport));
  });
  socket.on('room:request_full_state', (ack) =>
    handleCommand(ack, () => dispatch(conn, 'room:request_full_state', undefined, transport)));
  socket.on('game:start', (ack) =>
    handleCommand(ack, () => dispatch(conn, 'game:start', undefined, transport)));
  socket.on('game:next', (ack) =>
    handleCommand(ack, () => dispatch(conn, 'game:next', undefined, transport)));
  socket.on('game:reset', (ack) =>
    handleCommand(ack, () => dispatch(conn, 'game:reset', undefined, transport)));
  socket.on('focal:answer', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'focal:answer', payload, transport)));
  socket.on('who:vote', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'who:vote', payload, transport)));
  socket.on('pd:choose', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'pd:choose', payload, transport)));
  socket.on('fakeartist:draw', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'fakeartist:draw', payload, transport)));
  socket.on('fakeartist:vote', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'fakeartist:vote', payload, transport)));
  socket.on('profit:propose', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'profit:propose', payload, transport)));
  socket.on('profit:vote', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'profit:vote', payload, transport)));
  socket.on('auction:bid', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'auction:bid', payload, transport)));
  socket.on('tragedy:declare', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'tragedy:declare', payload, transport)));
  socket.on('tragedy:request', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'tragedy:request', payload, transport)));
  socket.on('tragedy:peek', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'tragedy:peek', payload, transport)));

  socket.on('time:sync', (_clientTime, ack) => ack(Date.now()));

  socket.on('disconnect', () => {
    try {
      disconnect(conn, transport);
    } catch (err) {
      console.error('socket disconnect failed:', err);
    }
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`🎉 Party game server: http://0.0.0.0:${PORT}`);
});
