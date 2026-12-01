// Стратегии ботов для симуляций баланса. Поведение greedy/cooperator/random
// повторяет tests/lib/bot.ts; новые (tit-for-tat, fair-share, sneak, all-zero,
// leader-protect, value-bid, sniper) живут только здесь и не трогают Bot.
import { GOLD_VEIN_INSIGHTS, PROFIT_POOL, type PdChoice } from '@party-game/shared';

export type BalanceStrategy =
  | 'greedy'
  | 'cooperator'
  | 'random'
  | 'tit-for-tat'
  | 'fair-share'
  | 'sneak'
  | 'all-zero'
  | 'leader-protect'
  | 'value-bid'
  | 'sniper';

const RANDOM_WORDS = ['кот', 'дом', 'луна', 'река'];

export function focalAnswer(s: BalanceStrategy, rng: () => number): string {
  if (s === 'greedy') return 'а';
  if (s === 'random') return RANDOM_WORDS[Math.floor(rng() * RANDOM_WORDS.length)];
  return 'кот';
}

export function pdChoice(
  s: BalanceStrategy,
  rng: () => number,
  subround: 1 | 2,
  firstBetrayerCount: number,
): PdChoice {
  if (s === 'greedy') return 'betray';
  if (s === 'random') return rng() < 0.5 ? 'betray' : 'cooperate';
  if (s === 'tit-for-tat') return subround === 2 && firstBetrayerCount > 0 ? 'betray' : 'cooperate';
  return 'cooperate';
}

export function auctionBid(s: BalanceStrategy, rng: () => number, insights: number): number {
  if (s === 'greedy') return insights;
  if (s === 'random') return Math.floor(rng() * (insights + 1));
  // Эвристика симуляции, не правило игры: бокс запечатан, бот оценивает его
  // по гарантированной выгоде «Золотой жилы» (+8 инсайтов).
  if (s === 'value-bid') return Math.min(insights, GOLD_VEIN_INSIGHTS);
  if (s === 'sniper') return insights >= 1 ? 1 : 0;
  return 0;
}

export function tragedyDeclare(s: BalanceStrategy, rng: () => number, n: number): number {
  if (s === 'greedy') return 100;
  if (s === 'cooperator' || s === 'all-zero') return 0;
  if (s === 'random') return Math.floor(rng() * 101);
  return Math.floor(100 / n);
}

export function tragedyRequest(
  s: BalanceStrategy,
  rng: () => number,
  n: number,
  isLeader: boolean,
): number {
  if (s === 'greedy' || s === 'sneak') return 100;
  if (s === 'cooperator' || s === 'all-zero') return 0;
  if (s === 'random') return Math.floor(rng() * 101);
  if (s === 'leader-protect') return isLeader ? 0 : 100;
  return Math.floor(100 / n);
}

export function dictatorProposal(
  s: BalanceStrategy,
  rng: () => number,
  ids: string[],
  myId: string,
): { playerId: string; amount: number }[] {
  if (s === 'greedy') {
    return ids.map((id) => ({ playerId: id, amount: id === myId ? PROFIT_POOL : 0 }));
  }
  if (s === 'cooperator') {
    const base = Math.floor(PROFIT_POOL / ids.length);
    let rest = PROFIT_POOL - base * ids.length;
    return ids.map((id) => ({ playerId: id, amount: base + (rest-- > 0 ? 1 : 0) }));
  }
  let rest = PROFIT_POOL;
  return ids.map((id, i) => {
    const amount = i === ids.length - 1 ? rest : Math.floor(rng() * (rest + 1));
    rest -= amount;
    return { playerId: id, amount };
  });
}

export function dictatorVote(s: BalanceStrategy, rng: () => number, myShare: number): boolean {
  if (s === 'cooperator') return true;
  if (s === 'greedy') return myShare >= 15;
  return rng() < 0.5;
}
