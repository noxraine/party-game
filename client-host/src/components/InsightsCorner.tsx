import type { Player } from '@party-game/shared';
import { CharacterSprite } from '../motion/CharacterSprite';

// Ширина ≤ 160 px: игровые сетки резервируют под угол место через max-w в App.
export function InsightsCorner({ players }: { players: readonly Player[] }) {
  const ranking = [...players].sort((a, b) => b.insights - a.insights);
  return (
    <aside className="card fixed right-4 top-4 z-20 w-40 bg-wood-dark/90 px-2 py-2">
      <p className="mb-1 font-display text-xs font-bold uppercase tracking-widest text-sunset">
        ✨ Инсайты
      </p>
      <ul className="flex flex-col gap-0.5">
        {ranking.map((p) => (
          <li key={p.id} className="flex items-center gap-1">
            <CharacterSprite color={p.color} anim="idle" size={22} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate text-sm font-bold">{p.name}</span>
            <span className="shrink-0 font-display text-sm font-bold tabular-nums text-sunset">
              {p.insights}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
