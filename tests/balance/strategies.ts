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
  | 'pot-aware'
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

// Экран позиции (t37u): только числа, как getPositionFor на сервере —
// role по банкам подключённых, gap у leader до второго, у behind до лидера.
export interface BotPosition {
  role: 'leader' | 'tied' | 'behind';
  gap: number;
}

// random без позиции — один бросок (как раньше); behind — max из двух
// (смещение вверх), leader — min из двух (вниз). Тот же rng, детерминированно.
function randomShare(rng: () => number, position?: BotPosition): number {
  const first = Math.floor(rng() * 101);
  if (!position || position.role === 'tied') return first;
  const second = Math.floor(rng() * 101);
  return position.role === 'behind' ? Math.max(first, second) : Math.min(first, second);
}

// Публичный контекст стадии request (t40u): котёл из снимка declare → reveal
// и своё зафиксированное объявление (сырая доля; не подавшим — подставленная
// справедливая доля из снимка).
export interface TragedyCtx {
  pot: number;
  myDeclaration: number;
}

export function tragedyDeclare(
  s: BalanceStrategy,
  rng: () => number,
  n: number,
  position?: BotPosition,
): number {
  // greedy: 100 — открытый жадный, не лжёт, позиция не важна.
  if (s === 'greedy') return 100;
  if (s === 'all-zero') return 0;
  if (s === 'random') return randomShare(rng, position);
  // Остальные (cooperator, sneak, fair-share, pot-aware, ...) объявляют fair:
  // с t40u объявление формирует котёл, занижать его кооператору невыгодно.
  return Math.floor(100 / n);
}

// Порядок бросков rng фиксирован: сначала объявление (tragedyDeclare), потом
// запрос — вызывающий использует один rng на игрока ради replay.
export function tragedyRequest(
  s: BalanceStrategy,
  rng: () => number,
  n: number,
  isLeader?: boolean,
  position?: BotPosition,
  ctx?: TragedyCtx,
): number {
  // greedy/sneak: 100 — доминирующая стратегия, позиция не важна.
  if (s === 'greedy' || s === 'sneak') return 100;
  if (s === 'all-zero') return 0;
  const fair = Math.floor(100 / n);
  if (s === 'cooperator') {
    // Без ctx — прежнее поведение; с ctx лидеру нужен невзрыв (0),
    // остальным — не больше объявленного и своей доли котла.
    if (!ctx) return position?.role === 'behind' ? fair : 0;
    if (position?.role === 'leader') return 0;
    return Math.min(ctx.myDeclaration, Math.floor(ctx.pot / n));
  }
  if (s === 'pot-aware') {
    // Без ctx котёл неизвестен — запрашиваем fair.
    if (!ctx) return fair;
    const potShare = Math.floor(ctx.pot / n);
    const role = position?.role ?? 'tied';
    if (role !== 'behind') return Math.min(ctx.myDeclaration, potShare);
    // behind: котёл можно взорвать одним запросом — спойлерим, иначе доля.
    return ctx.pot < 100 ? 100 : potShare;
  }
  if (s === 'random') {
    // С ctx: с вероятностью 0.7 запрос = объявление, иначе новый бросок.
    if (ctx && rng() < 0.7) return ctx.myDeclaration;
    return randomShare(rng, position);
  }
  // position приоритетнее isLeader: tied — не лидер, защита только при строгом отрыве.
  if (s === 'leader-protect') {
    const leader = position ? position.role === 'leader' : isLeader === true;
    return leader ? 0 : 100;
  }
  return fair;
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
