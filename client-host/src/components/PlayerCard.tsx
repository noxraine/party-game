import type { Player } from '@party-game/shared';
import { CharacterSprite } from '../motion/CharacterSprite';

export function PlayerCard({ player }: { player: Player }) {
  return (
    <div className="card flex items-center gap-4 px-6 py-4">
      <CharacterSprite color={player.color} anim="idle" size={64} className="shrink-0" />
      <div className="min-w-0">
        <p className="truncate font-display text-xl font-bold">{player.name}</p>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span
            className={`inline-block h-3 w-3 rounded-full border-2 border-black ${
              player.connected ? 'bg-grass-light' : 'bg-neutral-500'
            }`}
          />
          {player.connected ? 'в игре' : 'отключился'}
        </p>
      </div>
    </div>
  );
}
