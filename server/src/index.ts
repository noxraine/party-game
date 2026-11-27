import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import type {
  ClientToServerEvents,
  Room,
  ServerToClientEvents,
} from '@party-game/shared';
import {
  closeRoom,
  createRoom,
  getRoom,
  initRooms,
  joinRoom,
  removePlayer,
  resetGame,
  setPlayerConnected,
  startGame,
} from './rooms';

interface SocketData {
  roomCode?: string;
  playerId?: string;
  role?: 'host' | 'player';
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.use(cors());
app.get('/', (_req, res) => {
  res.json({ name: 'party-game server', status: 'ok', serverTime: Date.now() });
});

const httpServer = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>(
  httpServer,
  { cors: { origin: true } },
);

function broadcast(room: Room): void {
  io.to(room.code).emit('room:state', {
    ...room,
    game: { ...room.game, serverTime: Date.now() },
  });
}

initRooms({
  onChange: broadcast,
  onClosed: (code) => {
    io.to(code).emit('room:closed');
    io.in(code).socketsLeave(code);
  },
});

function leaveCurrentRoom(socket: GameSocket): void {
  const { roomCode, playerId, role } = socket.data;
  if (!roomCode) return;
  socket.leave(roomCode);
  if (role === 'host') {
    closeRoom(roomCode);
  } else if (playerId) {
    removePlayer(roomCode, playerId);
  }
  socket.data.roomCode = undefined;
  socket.data.playerId = undefined;
  socket.data.role = undefined;
}

io.on('connection', (socket) => {
  socket.on('room:create', (ack) => {
    leaveCurrentRoom(socket);
    const room = createRoom(socket.id);
    socket.data.roomCode = room.code;
    socket.data.role = 'host';
    socket.join(room.code);
    ack({ ok: true, code: room.code });
    broadcast(room);
  });

  socket.on('room:join', ({ code, name }, ack) => {
    leaveCurrentRoom(socket);
    const result = joinRoom(code?.trim(), socket.id, name ?? '');
    if (!result.ok) {
      ack({ ok: false, error: result.error });
      return;
    }
    socket.data.roomCode = result.room.code;
    socket.data.playerId = result.playerId;
    socket.data.role = 'player';
    socket.join(result.room.code);
    ack({ ok: true, code: result.room.code, playerId: result.playerId });
    broadcast(result.room);
  });

  socket.on('room:leave', () => leaveCurrentRoom(socket));

  socket.on('game:start', (ack) => {
    const { roomCode, role } = socket.data;
    if (!roomCode || role !== 'host') {
      ack({ ok: false, error: 'Только ведущий может начать игру' });
      return;
    }
    const room = startGame(roomCode);
    if (!room) {
      ack({ ok: false, error: 'Нужен хотя бы один игрок в лобби' });
      return;
    }
    ack({ ok: true });
  });

  socket.on('game:reset', (ack) => {
    const { roomCode, role } = socket.data;
    if (!roomCode || role !== 'host') {
      ack({ ok: false, error: 'Только ведущий может сбросить игру' });
      return;
    }
    resetGame(roomCode);
    ack({ ok: true });
  });

  socket.on('time:sync', (_clientTime, ack) => ack(Date.now()));

  socket.on('disconnect', () => {
    const { roomCode, playerId, role } = socket.data;
    if (!roomCode) return;
    if (role === 'host') {
      closeRoom(roomCode);
    } else if (playerId) {
      setPlayerConnected(roomCode, playerId, false);
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`🎉 Party game server: http://localhost:${PORT}`);
});
