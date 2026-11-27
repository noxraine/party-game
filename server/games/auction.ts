import { randomInt } from 'node:crypto';
import type { ArtifactId, Room } from '@party-game/shared';
import {
  ARTIFACTS,
  AUCTION_DURATION_MS,
  AUCTION_REVEAL_DURATION_MS,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';

const bids = new Map<string, Map<string, number>>();
const bidTimers = new Map<string, NodeJS.Timeout>();
const revealTimers = new Map<string, NodeJS.Timeout>();

function clearTimers(code: string): void {
  const bid = bidTimers.get(code);
  if (bid) clearTimeout(bid);
  bidTimers.delete(code);
  const reveal = revealTimers.get(code);
  if (reveal) clearTimeout(reveal);
  revealTimers.delete(code);
}

export function cleanupRoom(code: string): void {
  clearTimers(code);
  bids.delete(code);
}

export function startAuction(code: string): Room | undefined {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'reveal') return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0) {
    return updateRoom(code, (r) => ({
      ...r,
      game: {
        ...r.game,
        phase: 'intermission',
        timerEndsAt: null,
        serverTime: Date.now(),
      },
    }));
  }

  clearTimers(code);
  bids.set(code, new Map());
  const now = Date.now();
  bidTimers.set(code, setTimeout(() => resolveAuction(code), AUCTION_DURATION_MS));

  return updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'auction',
      timerEndsAt: now + AUCTION_DURATION_MS,
      serverTime: now,
      auction: {
        bidsCount: 0,
        totalPlayers: connected.length,
        bidderIds: [],
        winnerId: null,
        burnedTotal: null,
      },
    },
  }));
}

export type BidResult = { ok: true } | { ok: false; error: string };

export function placeBid(code: string, playerId: string, rawBid: number): BidResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'auction' || !room.game.auction) {
    return { ok: false, error: 'Аукцион сейчас не идёт' };
  }
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Игрок не в комнате' };
  if (!Number.isFinite(rawBid)) return { ok: false, error: 'Некорректная ставка' };

  const bid = Math.max(0, Math.min(Math.floor(rawBid), player.insights));
  const roomBids = bids.get(code);
  if (!roomBids) return { ok: false, error: 'Аукцион не активен' };
  roomBids.set(playerId, bid);

  updateRoom(code, (r) =>
    r.game.auction
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: Date.now(),
            auction: {
              ...r.game.auction,
              bidsCount: roomBids.size,
              bidderIds: [...roomBids.keys()],
            },
          },
        }
      : r,
  );
  return { ok: true };
}

function resolveAuction(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'auction' || !room.game.auction) return;
  clearTimers(code);

  const roomBids = bids.get(code) ?? new Map<string, number>();
  const maxBid = Math.max(0, ...roomBids.values());
  const topBidders = [...roomBids.entries()]
    .filter(([, bid]) => bid === maxBid)
    .map(([playerId]) => playerId);
  const winnerId =
    maxBid > 0 && topBidders.length > 0
      ? topBidders[randomInt(topBidders.length)]
      : null;
  const artifact: ArtifactId | null = winnerId
    ? ARTIFACTS[randomInt(ARTIFACTS.length)].id
    : null;
  const burnedTotal = [...roomBids.values()].reduce((sum, bid) => sum + bid, 0);

  const now = Date.now();
  revealTimers.set(
    code,
    setTimeout(() => toIntermission(code), AUCTION_REVEAL_DURATION_MS),
  );
  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => {
      const bid = roomBids.get(p.id) ?? 0;
      return {
        ...p,
        insights: p.insights - bid,
        artifact: p.id === winnerId && artifact ? artifact : p.artifact,
      };
    }),
    game: {
      ...r.game,
      phase: 'auction_reveal',
      timerEndsAt: now + AUCTION_REVEAL_DURATION_MS,
      serverTime: now,
      auction: r.game.auction
        ? { ...r.game.auction, winnerId, burnedTotal }
        : null,
    },
  }));
}

function toIntermission(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'auction_reveal') return;
  clearTimers(code);
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'intermission',
      timerEndsAt: null,
      serverTime: Date.now(),
    },
  }));
}
