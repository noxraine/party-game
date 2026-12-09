import type { Room } from '@party-game/shared';
import { MIN_PLAYERS } from '@party-game/shared';
import { getRoom } from '../src/rooms';
import { selectRounds, type MiniGameId } from './rotation';
import * as focal from './focal-points';
import * as who from './who-in-room';
import * as pd from './prisoners-dilemma';
import * as fake from './fake-artist';
import * as profit from './profit-sharing';
import * as social from './social';
import { startAuction } from './auction';

const plans = new Map<string, { rounds: MiniGameId[]; index: number }>();

function startGame(code: string, game: MiniGameId): void {
  if (game === 'focal-points') focal.startAct1(code);
  else if (game === 'who-in-room') who.startRound(code);
  else if (game === 'prisoners-dilemma') pd.startRound(code);
  else if (game === 'fake-artist') fake.startRound(code);
  else if (game === 'profit-sharing') profit.startRound(code);
}

export function startMatch(code: string): Room | undefined {
  const room = getRoom(code);
  if (!room) return;
  if (room.game.phase !== 'lobby' && room.game.phase !== 'intermission') return;
  // До selectRounds: неудачная попытка не должна потреблять ГПСЧ комнаты.
  const connectedCount = room.players.filter((p) => p.connected).length;
  if (connectedCount < MIN_PLAYERS) return;
  const rounds = selectRounds(code, room.duration, [], connectedCount);
  plans.set(code, { rounds, index: 0 });
  social.cleanupRoom(code);
  const before = room.game.phase;
  startGame(code, rounds[0]);
  const started = getRoom(code);
  if (!started || started.game.phase === before) {
    plans.delete(code);
    return;
  }
  return started;
}

export function hasPlan(code: string): boolean {
  return plans.has(code);
}

export function advance(code: string): void {
  if (social.startInterstitial(code, proceed)) return;
  proceed(code);
}

function proceed(code: string): void {
  const plan = plans.get(code);
  if (plan) {
    for (;;) {
      plan.index += 1;
      if (plan.index >= plan.rounds.length) break;
      const before = getRoom(code)?.game.phase;
      startGame(code, plan.rounds[plan.index]);
      if (getRoom(code)?.game.phase !== before) {
        social.beginWindow(code);
        return;
      }
    }
  }
  // Дальше аукцион: остаток очереди доигрывается интерстишлами подряд,
  // перед следующей мини-игрой он переносится на её интерстишл.
  if (social.startInterstitial(code, proceed)) return;
  social.clearScenes(code);
  startAuction(code);
}

export function cleanupRoom(code: string): void {
  plans.delete(code);
  social.cleanupRoom(code);
}

focal.setAfterReveal(advance);
who.setAfterReveal(advance);
pd.setAfterReveal(advance);
fake.setAfterReveal(advance);
profit.setAfterReveal(advance);
