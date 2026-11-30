import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import type {
  ClientToServerEvents,
  Room,
  ServerToClientEvents,
} from '@party-game/shared';
import { hashState } from '@party-game/shared';
import {
  closeRoom,
  createRoom,
  getRoom,
  initRooms,
  joinRoom,
  removePlayer,
  setPlayerConnected,
} from './rooms';
import { getClock } from './runtime';
import * as focal from '../games/focal-points';
import * as who from '../games/who-in-room';
import * as pd from '../games/prisoners-dilemma';
import * as fake from '../games/fake-artist';
import * as profit from '../games/profit-sharing';
import * as auction from '../games/auction';
import * as tragedy from '../games/tragedy-of-commons';
import * as match from '../games/match';

interface SocketData {
  roomCode?: string;
  playerId?: string;
  role?: 'host' | 'player';
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.get('/', (_req, res) => {
  res.json({ name: 'party-game server', status: 'ok', serverTime: Date.now() });
});

const httpServer = http.createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>(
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

function destroyRoom(code: string): void {
  focal.cleanupRoom(code);
  who.cleanupRoom(code);
  pd.cleanupRoom(code);
  fake.cleanupRoom(code);
  profit.cleanupRoom(code);
  profit.forgetRoom(code);
  auction.cleanupRoom(code);
  tragedy.cleanupRoom(code);
  match.cleanupRoom(code);
  closeRoom(code);
}

function leaveCurrentRoom(socket: GameSocket): void {
  const { roomCode, playerId, role } = socket.data;
  if (!roomCode) return;
  socket.leave(roomCode);
  if (role === 'host') {
    destroyRoom(roomCode);
  } else if (playerId) {
    removePlayer(roomCode, playerId);
  }
  socket.data.roomCode = undefined;
  socket.data.playerId = undefined;
  socket.data.role = undefined;
}

io.on('connection', (socket) => {
  socket.on('room:create', ({ duration } = {}, ack) => {
    leaveCurrentRoom(socket);
    const room = createRoom(socket.id, duration);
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

  socket.on('room:request_full_state', (ack) => {
    const { roomCode } = socket.data;
    const room = roomCode ? getRoom(roomCode) : undefined;
    if (!roomCode || !room) {
      ack?.({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    const view = viewFor(withServerTime(room), socket);
    const seq = roomSeq.get(roomCode) ?? 0;
    socket.emit('room:state', view, { seq, hash: hashState(view), full: true });
    ack?.({ ok: true });
  });

  socket.on('game:start', (ack) => {
    const { roomCode, role } = socket.data;
    if (!roomCode || role !== 'host') {
      ack({ ok: false, error: 'Только ведущий может начать игру' });
      return;
    }
    const room = match.startMatch(roomCode);
    if (!room) {
      ack({ ok: false, error: 'Нужен хотя бы один подключённый игрок' });
      return;
    }
    ack({ ok: true });
  });

  socket.on('game:next', (ack) => {
    const { roomCode, role } = socket.data;
    if (!roomCode || role !== 'host') {
      ack({ ok: false, error: 'Только ведущий может продолжить' });
      return;
    }
    const room = match.startMatch(roomCode);
    if (!room) {
      ack({ ok: false, error: 'Сейчас нельзя начать следующий раунд' });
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
    focal.resetToLobby(roomCode);
    who.cleanupRoom(roomCode);
    pd.cleanupRoom(roomCode);
    fake.cleanupRoom(roomCode);
    profit.cleanupRoom(roomCode);
    auction.cleanupRoom(roomCode);
    tragedy.cleanupRoom(roomCode);
    match.cleanupRoom(roomCode);
    ack({ ok: true });
  });

  socket.on('focal:answer', ({ answer }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(focal.submitAnswer(roomCode, playerId, answer ?? ''));
  });

  socket.on('who:vote', ({ targetId }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(who.submitVote(roomCode, playerId, targetId));
  });

  socket.on('pd:choose', ({ choice }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(pd.submitChoice(roomCode, playerId, choice));
  });

  socket.on('fakeartist:draw', ({ image }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(fake.submitDrawing(roomCode, playerId, image));
  });

  socket.on('fakeartist:vote', ({ number }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(fake.submitVote(roomCode, playerId, number));
  });

  socket.on('profit:propose', ({ shares }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(profit.submitProposal(roomCode, playerId, shares));
  });

  socket.on('profit:vote', ({ accept }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(profit.submitVote(roomCode, playerId, accept));
  });

  socket.on('auction:bid', ({ bid }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(auction.placeBid(roomCode, playerId, bid));
  });

  socket.on('tragedy:declare', ({ share }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(tragedy.submitDeclaration(roomCode, playerId, share));
  });

  socket.on('tragedy:request', ({ share }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    ack(tragedy.submitRequest(roomCode, playerId, share));
  });

  socket.on('tragedy:peek', ({ targetId }, ack) => {
    const { roomCode, playerId } = socket.data;
    if (!roomCode || !playerId) {
      ack({ ok: false, error: 'Сначала войдите в комнату' });
      return;
    }
    const result = tragedy.peekRequest(roomCode, playerId, targetId);
    ack(result.ok ? { ok: true, peekRequest: result.request } : { ok: false, error: result.error });
  });

  socket.on('time:sync', (_clientTime, ack) => ack(Date.now()));

  socket.on('disconnect', () => {
    const { roomCode, playerId, role } = socket.data;
    if (!roomCode) return;
    if (role === 'host') {
      destroyRoom(roomCode);
    } else if (playerId) {
      setPlayerConnected(roomCode, playerId, false);
      focal.maybeEarlyReveal(roomCode);
      fake.maybeEarlyDraw(roomCode);
      profit.maybeEarlyVote(roomCode);
    }
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`🎉 Party game server: http://0.0.0.0:${PORT}`);
});
