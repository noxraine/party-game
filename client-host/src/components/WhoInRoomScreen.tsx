import type { Room } from '@party-game/shared';
import { WHO_REVEAL_DURATION_MS, WHO_VOTE_DURATION_MS } from '@party-game/shared';
import { TimerRing } from './TimerRing';
import { PlayerGrid } from './PlayerGrid';
import { CharacterSprite } from '../motion/CharacterSprite';
import { useVhPx } from '../lib/layout';

export function WhoInRoomScreen({
  room,
  offset,
  mode,
}: {
  room: Room;
  offset: number;
  mode: 'vote' | 'reveal';
}) {
  const chipSprite = useVhPx(40);
  const voterSprite = useVhPx(30);
  const who = room.game.who;
  if (!who) return null;

  if (mode === 'vote') {
    const voterIds = new Set(who.voterIds);
    const progress = who.totalPlayers > 0 ? (who.votesCount / who.totalPlayers) * 100 : 0;
    return (
      <>
        <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
          Раунд {room.game.round} · Кто в этой комнате 👀
        </p>
        <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-[2.5vw] py-[2.5vh] text-center">
          <h1 className="tv-h1 font-display font-black leading-tight text-cream">
            {who.question}
          </h1>
        </div>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={WHO_VOTE_DURATION_MS}
          size={180}
        />
        <div className="w-full max-w-xl text-center">
          <p className="tv-body mb-2 font-semibold text-cream/80">
            🤫 Голосуйте тайно на телефонах · {who.votesCount} из {who.totalPlayers}
          </p>
          <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
            <div
              className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-[0.8vw]">
          {room.players.map((p) => (
            <div key={p.id} className="card flex items-center gap-2 px-[0.8vw] py-[0.6vh]">
              <span className={voterIds.has(p.id) ? undefined : 'pulse-soft'}>
                <CharacterSprite color={p.color} anim="idle" size={chipSprite} />
              </span>
              <span className="tv-body max-w-32 truncate font-display font-bold">{p.name}</span>
              <span className="tv-note font-semibold text-cream/60">
                {voterIds.has(p.id) ? '🤐 проголосовал' : 'думает…'}
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }

  const results = who.results ?? [];
  const penalized = new Set(who.penalizedIds ?? []);
  const bonus = new Set(who.bonusIds ?? []);
  const byId = new Map(room.players.map((p) => [p.id, p]));
  return (
    <>
      <div className="flex items-center gap-8">
        <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Голоса раскрыты! 🗳️
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={WHO_REVEAL_DURATION_MS}
          size={110}
        />
      </div>
      <PlayerGrid
        players={room.players}
        spriteAt1080={96}
        staggerMs={120}
        cardClassName={(p) =>
          penalized.has(p.id)
            ? 'border-red-500 bg-red-950/40'
            : bonus.has(p.id)
              ? 'border-grass-light bg-grass-dark/40'
              : ''
        }
        renderStatus={(p) => {
          const result = results.find((r) => r.targetId === p.id);
          return (
            <>
              <span className="tv-h2 font-display font-black text-sunset">
                {result?.count ?? 0}
              </span>
              <div className="tv-note flex min-h-[1em] flex-wrap items-center justify-center gap-0.5 font-semibold text-cream/60">
                {result && result.voterIds.length > 0
                  ? result.voterIds.map((id) => {
                      const voter = byId.get(id);
                      return voter ? (
                        <CharacterSprite
                          key={id}
                          color={voter.color}
                          anim="idle"
                          size={voterSprite}
                        />
                      ) : (
                        <span key={id}>❓</span>
                      );
                    })
                  : 'без голосов'}
              </div>
              <span className="flex gap-2">
                {penalized.has(p.id) && (
                  <span className="tv-note rounded-xl border-3 border-black bg-red-500 px-2 py-0.5 font-display font-black text-cream">
                    −5 🔥
                  </span>
                )}
                {bonus.has(p.id) && (
                  <span className="tv-note rounded-xl border-3 border-black bg-grass px-2 py-0.5 font-display font-black text-cream">
                    +5 🎯
                  </span>
                )}
              </span>
            </>
          );
        }}
      />
      <p className="tv-body font-semibold text-cream/70">
        Больше всех голосов — штраф −5 ✨ · Угадал большинство — бонус +5 ✨
      </p>
    </>
  );
}
