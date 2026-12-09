import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import type {
  Ack,
  ClientToServerEvents,
  PdSubroundResult,
  Room,
  ServerToClientEvents,
} from '@party-game/shared';
import { hashState } from '@party-game/shared';
import { getRoom, initRooms } from './rooms';
import { getClock } from './runtime';
import { disconnect, dispatch, type Conn, type Transport } from './commands';
import * as recorder from './replay/recorder';
import * as fake from '../games/fake-artist';
import * as pd from '../games/prisoners-dilemma';
import * as profit from '../games/profit-sharing';
import * as tragedy from '../games/tragedy-of-commons';

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, Conn>;

// Симуляционный крючок setPotParamsForSim — только для tests/balance:
// продакшн-сервер не должен стартовать с PARTY_GAME_SIM.
if (process.env.NODE_ENV === 'production' && process.env.PARTY_GAME_SIM !== undefined) {
  throw new Error(
    'PARTY_GAME_SIM задан при NODE_ENV=production: симуляция разрешена только в tests/balance',
  );
}

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.get('/', (_req, res) => {
  res.json({ name: 'party-game server', status: 'ok', serverTime: Date.now() });
});
app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

export const httpServer = http.createServer(app);
export default httpServer;

const io = new Server<ClientToServerEvents, ServerToClientEvents, never, Conn>(
  httpServer,
  { cors: { origin: true, credentials: true } },
);

const roomSeq = new Map<string, number>();

// Имена предателей не раскрываются никому и никогда: хост видит только
// betrayerCount, игрок — только свою строку результата и betrayerCount.
function pdSubroundView(
  sub: PdSubroundResult | null,
  viewerId: string | undefined,
): PdSubroundResult | null {
  if (!sub) return null;
  return {
    ...sub,
    betrayerIds: [],
    results:
      viewerId === undefined
        ? []
        : sub.results.filter((r) => r.playerId === viewerId),
  };
}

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
  // Пока дилемма не завершена, чужие банки и score не должны выдавать
  // предателей: показываем инсайты до начала мини-игры и score 0.
  const hidePdBanks =
    room.game.phase === 'pd_intermission' ||
    room.game.phase === 'pd_subround2' ||
    room.game.phase === 'pd_reveal';
  const pdBase = hidePdBanks ? pd.getBaseInsights(room.code) : undefined;
  const pdPaid = (playerId: string): number =>
    (room.game.pd?.first?.results.find((r) => r.playerId === playerId)?.amount ?? 0) +
    (room.game.pd?.second?.results.find((r) => r.playerId === playerId)?.amount ?? 0);
  // «Пульс котла»: живая сумма поданных запросов — только держателю,
  // только в фазе запроса. Хост и остальные поле не получают.
  const seePulse =
    viewerId !== undefined &&
    room.game.phase === 'act3_tragedy' &&
    room.game.tragedy?.stage === 'request' &&
    room.players.find((p) => p.id === viewerId)?.artifact === 'pot_pulse';
  // Экран позиции: банки и score не должны выдавать места. Хост (viewerId
  // undefined) не видит инсайты никого, игрок — только свои.
  const hidePositionBanks = room.game.phase === 'tragedy_position';
  const position =
    viewerId === undefined ? undefined : tragedy.getPositionFor(room.code, viewerId);
  // Своё зафиксированное объявление на стадии declare — только самому игроку.
  // Чужие значения до reveal не приходят никому (в общем состоянии их нет).
  const myDeclaration =
    viewerId !== undefined &&
    room.game.phase === 'act3_tragedy' &&
    room.game.tragedy?.stage === 'declare'
      ? tragedy.getMyDeclaration(room.code, viewerId)
      : undefined;
  return {
    ...room,
    players: room.players.map((p) => {
      if (p.id === viewerId) return p;
      const other = { ...p, artifact: null };
      if (hidePositionBanks) return { ...other, score: 0, insights: 0 };
      if (!hidePdBanks) return other;
      return {
        ...other,
        score: 0,
        insights: pdBase?.get(p.id) ?? Math.max(0, p.insights - pdPaid(p.id)),
      };
    }),
    game: {
      ...room.game,
      fakeArtist: room.game.fakeArtist
        ? { ...room.game.fakeArtist, word: seeWord ? fakeWord : null }
        : null,
      pd: room.game.pd
        ? {
            ...room.game.pd,
            first: pdSubroundView(room.game.pd.first, viewerId),
            second: pdSubroundView(room.game.pd.second, viewerId),
          }
        : null,
      profit:
        room.game.profit &&
        room.game.phase === 'profit_dictator' &&
        viewerId === dictatorId
          ? { ...room.game.profit, dictatorId: viewerId }
          : room.game.profit,
      tragedy:
        room.game.tragedy && (seePulse || position || myDeclaration !== undefined)
          ? {
              ...room.game.tragedy,
              ...(seePulse ? { requestSum: tragedy.getRequestSum(room.code) } : {}),
              ...(position ? { position } : {}),
              ...(myDeclaration !== undefined ? { myDeclaration } : {}),
            }
          : room.game.tragedy,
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
  socket.on('player:color', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'player:color', payload, transport)));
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
  socket.on('social:act', (payload, ack) =>
    handleCommand(ack, () => dispatch(conn, 'social:act', payload, transport)));

  socket.on('time:sync', (_clientTime, ack) => ack(Date.now()));

  socket.on('disconnect', () => {
    try {
      disconnect(conn, transport);
    } catch (err) {
      console.error('socket disconnect failed:', err);
    }
  });
});
