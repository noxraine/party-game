// Позиция бота по банкам подключённых игроков (t37u). Логика один в один с
// серверной getPositionFor (server/games/tragedy-of-commons.ts): лидер —
// строго больше всех (gap до второго), tied — все равны (gap 0), behind —
// отставание от лидера. capitals — банки подключённых в порядке мест.
import type { BotPosition } from './strategies';

export function positionOf(capitals: number[], i: number): BotPosition {
  const max = Math.max(...capitals);
  const mine = capitals[i];
  if (mine < max) return { role: 'behind', gap: max - mine };
  const lower = capitals.filter((v) => v < max);
  if (lower.length === 0) return { role: 'tied', gap: 0 };
  return { role: 'leader', gap: max - Math.max(...lower) };
}
