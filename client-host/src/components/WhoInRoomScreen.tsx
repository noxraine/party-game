import type { Room } from '@party-game/shared';
import { WHO_REVEAL_DURATION_MS, WHO_VOTE_DURATION_MS } from '@party-game/shared';
import { TimerRing } from './TimerRing';

export function WhoInRoomScreen({
  room,
  offset,
  mode,
}: {
  room: Room;
  offset: number;
  mode: 'vote' | 'reveal';
}) {
  const who = room.game.who;
  if (!who) return null;

  if (mode === 'vote') {
    const voterIds = new Set(who.voterIds);
    const progress = who.totalPlayers > 0 ? (who.votesCount / who.totalPlayers) * 100 : 0;
    return (
      <>
        <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
          Раунд {room.game.round} · Кто в этой комнате 👀
        </p>
        <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-12 py-10 text-center">
          <h1 className="font-display text-5xl font-black leading-tight text-cream">
            {who.question}
          </h1>
        </div>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={WHO_VOTE_DURATION_MS}
          size={220}
        />
        <div className="w-full max-w-xl text-center">
          <p className="mb-2 text-xl font-semibold text-cream/80">
            🤫 Голосуйте тайно на телефонах · {who.votesCount} из {who.totalPlayers}
          </p>
          <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
            <div
              className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-4">
          {room.players.map((p) => (
            <div key={p.id} className="card flex items-center gap-3 px-5 py-3">
              <span className={`text-3xl ${voterIds.has(p.id) ? '' : 'pulse-soft'}`} aria-hidden>
                {p.emoji}
              </span>
              <span className="font-display text-lg font-bold">{p.name}</span>
              <span className="text-sm font-semibold text-cream/60">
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
        <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Голоса раскрыты! 🗳️
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={WHO_REVEAL_DURATION_MS}
          size={110}
        />
      </div>
      <div className="grid w-full grid-cols-2 gap-6 lg:grid-cols-4">
        {room.players.map((p, i) => {
          const result = results.find((r) => r.targetId === p.id);
          const isPenalized = penalized.has(p.id);
          const isBonus = bonus.has(p.id);
          return (
            <div
              key={p.id}
              className={`card rise flex flex-col items-center gap-2 px-4 py-6 text-center ${
                isPenalized
                  ? 'border-red-500 bg-red-950/40'
                  : isBonus
                    ? 'border-grass-light bg-grass-dark/40'
                    : ''
              }`}
              style={{ animationDelay: `${i * 120}ms` }}
            >
              <span className="text-6xl" aria-hidden>
                {p.emoji}
              </span>
              <span className="max-w-full truncate font-display text-xl font-bold">
                {p.name}
              </span>
              <span className="font-display text-4xl font-black text-sunset">
                {result?.count ?? 0}
              </span>
              <span className="text-sm font-semibold text-cream/60">
                {result && result.voterIds.length > 0
                  ? result.voterIds.map((id) => byId.get(id)?.emoji ?? '❓').join(' ')
                  : 'без голосов'}
              </span>
              <span className="flex gap-2">
                {isPenalized && (
                  <span className="rounded-xl border-3 border-black bg-red-500 px-3 py-1 font-display text-sm font-black text-cream">
                    −5 🔥
                  </span>
                )}
                {isBonus && (
                  <span className="rounded-xl border-3 border-black bg-grass px-3 py-1 font-display text-sm font-black text-cream">
                    +5 🎯
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-xl font-semibold text-cream/70">
        Больше всех голосов — штраф −5 ✨ · Угадал большинство — бонус +5 ✨
      </p>
    </>
  );
}
