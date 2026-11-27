import type { Player } from '@party-game/shared';

export function InsightsCorner({ players }: { players: readonly Player[] }) {
  const ranking = [...players].sort((a, b) => b.insights - a.insights);
  return (
    <aside className="card fixed right-6 top-6 z-20 min-w-44 bg-wood-dark/90 px-4 py-3">
      <p className="mb-2 font-display text-xs font-bold uppercase tracking-widest text-sunset">
        ✨ Инсайты
      </p>
      <ul className="flex flex-col gap-1">
        {ranking.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-lg font-bold">
            <span aria-hidden>{p.emoji}</span>
            <span className="max-w-28 truncate text-sm">{p.name}</span>
            <span className="ml-auto font-display text-sunset">{p.insights}</span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
