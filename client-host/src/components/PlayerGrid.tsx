import type { ReactNode } from 'react';
import type { Player } from '@party-game/shared';
import { gridColsFor, useVhPx, vh } from '../lib/layout';
import { CharacterSprite } from '../motion/CharacterSprite';

interface Props {
  players: readonly Player[];
  // Размер спрайта в px на 1080p; по умолчанию уменьшается с числом игроков.
  spriteAt1080?: number;
  staggerMs?: number;
  pulse?: (p: Player) => boolean;
  cardClassName?: (p: Player) => string;
  renderStatus?: (p: Player) => ReactNode;
}

// Сетка карточек игроков на ТВ: колонки по gridColsFor, не больше двух рядов.
export function PlayerGrid({
  players,
  spriteAt1080,
  staggerMs = 0,
  pulse,
  cardClassName,
  renderStatus,
}: Props) {
  const n = players.length;
  const sprite = useVhPx(spriteAt1080 ?? (n > 8 ? 96 : n > 4 ? 112 : 140));
  return (
    <div
      className="grid w-full gap-[1vh]"
      style={{ gridTemplateColumns: `repeat(${gridColsFor(n)}, minmax(0, 1fr))` }}
    >
      {players.map((p, i) => (
        <div
          key={p.id}
          className={`card flex min-w-0 flex-col items-center gap-[0.5vh] px-[0.5vw] py-[1vh] text-center ${
            staggerMs > 0 ? 'rise' : ''
          } ${cardClassName?.(p) ?? ''}`}
          style={staggerMs > 0 ? { animationDelay: `${i * staggerMs}ms` } : undefined}
        >
          <span className={pulse?.(p) ? 'pulse-soft' : undefined}>
            <CharacterSprite color={p.color} anim="idle" size={sprite} />
          </span>
          <span
            className="max-w-full truncate font-display font-bold"
            style={{ fontSize: `clamp(14px, ${vh(20)}, 22px)` }}
          >
            {p.name}
          </span>
          {renderStatus?.(p)}
        </div>
      ))}
    </div>
  );
}
