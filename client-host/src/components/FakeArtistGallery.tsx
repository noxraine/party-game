import type { Room } from '@party-game/shared';
import {
  FA_DRAW_DURATION_MS,
  FA_GALLERY_DURATION_MS,
  FA_RESULTS_DURATION_MS,
  FA_VOTE_DURATION_MS,
} from '@party-game/shared';
import { TimerRing } from './TimerRing';

function DrawingGrid({
  room,
  staggerMs,
  reveal,
}: {
  room: Room;
  staggerMs: number;
  reveal: boolean;
}) {
  const fa = room.game.fakeArtist;
  if (!fa || !fa.drawings) return null;
  const cols = Math.max(2, Math.ceil(Math.sqrt(fa.drawings.length)));
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const voteCount = new Map((fa.results ?? []).map((r) => [r.number, r.count]));
  return (
    <div
      className="grid w-full max-w-4xl gap-6"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {fa.drawings.map((d, i) => {
        const isFake = reveal && d.playerId === fa.fakeId;
        const author = d.playerId ? byId.get(d.playerId) : null;
        return (
          <div
            key={d.number}
            className={`rise card bg-white p-3 ${
              isFake ? 'betray-flash border-red-500' : ''
            }`}
            style={{ animationDelay: `${i * staggerMs}ms` }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-xl border-3 border-black bg-gradient-to-b from-sunset-light to-sunset px-3 py-1 font-display text-xl font-black text-wood-dark">
                №{d.number}
              </span>
              {isFake && (
                <span className="rounded-xl border-3 border-black bg-red-500 px-3 py-1 font-display text-sm font-black text-cream">
                  🎭 Фальшивый!
                </span>
              )}
              {reveal && !isFake && fa.caught && (
                <span className="rounded-xl border-3 border-black bg-grass px-3 py-1 font-display text-sm font-black text-cream">
                  +5 ✨
                </span>
              )}
            </div>
            <img
              src={d.image}
              alt={`Рисунок №${d.number}`}
              className="mt-2 w-full rounded-xl border-3 border-black bg-white"
            />
            {reveal && (
              <p className="mt-2 text-center font-display text-lg font-bold text-wood-dark">
                {author ? `${author.emoji} ${author.name}` : '❓ не нарисовал'}
                <span className="ml-2 text-wood-dark/60">
                  🗳️ {voteCount.get(d.number) ?? 0}
                </span>
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function FakeArtistScreen({ room, offset }: { room: Room; offset: number }) {
  const fa = room.game.fakeArtist;
  if (!fa) return null;
  const phase = room.game.phase;

  if (phase === 'fake_artist_drawing') {
    const drawerIds = new Set(fa.drawerIds);
    const progress = fa.totalPlayers > 0 ? (fa.drawingsCount / fa.totalPlayers) * 100 : 0;
    return (
      <>
        <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
          Раунд {room.game.round} · Фальшивый художник 🎨
        </p>
        <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-12 py-8 text-center">
          <h1 className="font-display text-4xl font-black text-cream">
            Фальшивый художник
          </h1>
          <p className="mt-3 text-lg font-semibold uppercase tracking-widest text-cream/60">
            Слово раунда
          </p>
          <p className="font-display text-6xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            {fa.word}
          </p>
          <p className="mt-3 text-lg font-semibold text-cream/70">
            Один игрок его не видит и блефует 🎭
          </p>
        </div>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={FA_DRAW_DURATION_MS}
          size={200}
        />
        <div className="w-full max-w-xl text-center">
          <p className="mb-2 text-xl font-semibold text-cream/80">
            🖌️ Игроки рисуют на телефонах · {fa.drawingsCount} из {fa.totalPlayers} готово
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
              <span
                className={`text-3xl ${drawerIds.has(p.id) || !p.connected ? '' : 'pulse-soft'}`}
                aria-hidden
              >
                {p.emoji}
              </span>
              <span className="font-display text-lg font-bold">{p.name}</span>
              <span className="text-sm font-semibold text-cream/60">
                {!p.connected
                  ? 'отключился'
                  : drawerIds.has(p.id)
                    ? '🖼️ нарисовал'
                    : 'рисует…'}
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }

  if (phase === 'fake_artist_gallery') {
    return (
      <>
        <div className="flex items-center gap-8">
          <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Галерея рисунков 🖼️
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={FA_GALLERY_DURATION_MS}
            size={110}
          />
        </div>
        <DrawingGrid room={room} staggerMs={500} reveal={false} />
        <p className="text-xl font-semibold text-cream/70">
          Все рисунки анонимны. Запоминайте номера — скоро голосование! 🗳️
        </p>
      </>
    );
  }

  if (phase === 'fake_artist_voting') {
    const progress = fa.totalPlayers > 0 ? (fa.votesCount / fa.totalPlayers) * 100 : 0;
    return (
      <>
        <div className="flex items-center gap-8">
          <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Кто Фальшивый художник? 🎭
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={FA_VOTE_DURATION_MS}
            size={110}
          />
        </div>
        <DrawingGrid room={room} staggerMs={120} reveal={false} />
        <div className="w-full max-w-xl text-center">
          <p className="mb-2 text-xl font-semibold text-cream/80">
            📱 Выберите номер рисунка на телефоне · {fa.votesCount} из {fa.totalPlayers}
          </p>
          <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
            <div
              className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      </>
    );
  }

  const fake = room.players.find((p) => p.id === fa.fakeId) ?? null;
  const guessers = new Set(fa.guesserIds ?? []);
  return (
    <>
      <div className="flex items-center gap-8">
        <h1
          className={`font-display text-5xl font-black drop-shadow-[4px_4px_0_#000] ${
            fa.caught ? 'text-grass-light' : 'text-sunset-dark'
          }`}
        >
          {fa.caught ? 'Фальшивый художник пойман! 🎯' : 'Он ускользнул! 🎭'}
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={FA_RESULTS_DURATION_MS}
          size={110}
        />
      </div>
      <DrawingGrid room={room} staggerMs={120} reveal />
      {fake && (
        <div className="card rise spotlight flex items-center gap-6 px-10 py-6 text-center">
          <span className="text-7xl" aria-hidden>
            {fake.emoji}
          </span>
          <div>
            <p className="font-display text-3xl font-black text-sunset">{fake.name}</p>
            <p className="text-lg font-semibold text-cream/80">
              не видел слово «{fa.word}»{' '}
              {fa.fakeNumber !== null && `· рисовал №${fa.fakeNumber}`}
            </p>
            <p className="font-display text-2xl font-black text-grass-light">
              {fa.caught ? '+0 ✨ · остальные +5 ✨' : '+15 ✨ за идеальный блеф'}
            </p>
          </div>
        </div>
      )}
      {guessers.size > 0 && (
        <div className="flex flex-wrap justify-center gap-3">
          {[...guessers].map((id) => {
            const p = room.players.find((pl) => pl.id === id);
            if (!p) return null;
            return (
              <span
                key={id}
                className="coop-glow rounded-2xl border-3 border-black bg-grass-dark/60 px-4 py-2 font-display text-lg font-bold"
              >
                {p.emoji} {p.name} 🎯 угадал
              </span>
            );
          })}
        </div>
      )}
      <p className="text-xl font-semibold text-cream/70">
        {fa.caught
          ? 'Его рисунок набрал больше всех голосов — все остальные получают +5 ✨'
          : 'Его рисунок не вычислили — фальшивый художник получает +15 ✨'}
      </p>
    </>
  );
}