import type { Room } from '@party-game/shared';
import {
  FA_DRAW_DURATION_MS,
  FA_GALLERY_DURATION_MS,
  FA_RESULTS_DURATION_MS,
  FA_VOTE_DURATION_MS,
} from '@party-game/shared';
import { TimerRing } from './TimerRing';
import { CharacterSprite } from '../motion/CharacterSprite';
import { gridColsFor, useVhPx, vh } from '../lib/layout';

function DrawingGrid({
  room,
  staggerMs,
  reveal,
}: {
  room: Room;
  staggerMs: number;
  reveal: boolean;
}) {
  const authorSprite = useVhPx(28);
  const fa = room.game.fakeArtist;
  if (!fa || !fa.drawings) return null;
  const n = fa.drawings.length;
  const cols = gridColsFor(n);
  // Высота рисунка ограничена доступной высотой экрана: максимум два ряда.
  const imgAt1080 = reveal ? (n > 8 ? 170 : 220) : n > 8 ? 230 : n > 6 ? 270 : 320;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const voteCount = new Map((fa.results ?? []).map((r) => [r.number, r.count]));
  return (
    <div
      className="grid w-full gap-[1vh]"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {fa.drawings.map((d, i) => {
        const isFake = reveal && d.playerId === fa.fakeId;
        const author = d.playerId ? byId.get(d.playerId) : null;
        return (
          <div
            key={d.number}
            className={`rise card min-w-0 bg-white p-[0.4vw] ${
              isFake ? 'betray-flash border-red-500' : ''
            }`}
            style={{ animationDelay: `${i * staggerMs}ms` }}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="tv-body rounded-xl border-3 border-black bg-gradient-to-b from-sunset-light to-sunset px-2 py-0.5 font-display font-black text-wood-dark">
                №{d.number}
              </span>
              {isFake && (
                <span className="tv-note rounded-xl border-3 border-black bg-red-500 px-2 py-0.5 font-display font-black text-cream">
                  🎭 Фальшивый!
                </span>
              )}
              {reveal && !isFake && fa.caught && (
                <span className="tv-note rounded-xl border-3 border-black bg-grass px-2 py-0.5 font-display font-black text-cream">
                  +5 ✨
                </span>
              )}
            </div>
            <img
              src={d.image}
              alt={`Рисунок №${d.number}`}
              className="mt-1 w-full rounded-xl border-3 border-black bg-white object-contain"
              style={{ height: vh(imgAt1080) }}
            />
            {reveal && (
              <div className="tv-note mt-1 flex items-center justify-center gap-1 text-center font-display font-bold text-wood-dark">
                {author ? (
                  <>
                    <CharacterSprite color={author.color} anim="idle" size={authorSprite} />
                    <span className="max-w-24 truncate">{author.name}</span>
                  </>
                ) : (
                  '❓ не нарисовал'
                )}
                <span className="shrink-0 text-wood-dark/60">
                  🗳️ {voteCount.get(d.number) ?? 0}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function FakeArtistScreen({ room, offset }: { room: Room; offset: number }) {
  const chipSprite = useVhPx(40);
  const fakeSprite = useVhPx(90);
  const guesserSprite = useVhPx(28);
  const fa = room.game.fakeArtist;
  if (!fa) return null;
  const phase = room.game.phase;

  if (phase === 'fake_artist_drawing') {
    const drawerIds = new Set(fa.drawerIds);
    const progress = fa.totalPlayers > 0 ? (fa.drawingsCount / fa.totalPlayers) * 100 : 0;
    return (
      <>
        <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
          Раунд {room.game.round} · Фальшивый художник 🎨
        </p>
        <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-[2.5vw] py-[2vh] text-center">
          <h1 className="tv-h2 font-display font-black text-cream">
            Фальшивый художник
          </h1>
          <p className="tv-body mt-2 font-semibold text-cream/70">
            Слово раунда — только на телефонах художников 📱
          </p>
          <p className="tv-body mt-1 font-semibold text-cream/70">
            Один игрок его не видит и блефует 🎭
          </p>
        </div>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={FA_DRAW_DURATION_MS}
          size={180}
        />
        <div className="w-full max-w-xl text-center">
          <p className="tv-body mb-2 font-semibold text-cream/80">
            🖌️ Игроки рисуют на телефонах · {fa.drawingsCount} из {fa.totalPlayers} готово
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
              <span
                className={drawerIds.has(p.id) || !p.connected ? undefined : 'pulse-soft'}
              >
                <CharacterSprite color={p.color} anim="idle" size={chipSprite} />
              </span>
              <span className="tv-body max-w-32 truncate font-display font-bold">{p.name}</span>
              <span className="tv-note font-semibold text-cream/60">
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
          <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Галерея рисунков 🖼️
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={FA_GALLERY_DURATION_MS}
            size={100}
          />
        </div>
        <DrawingGrid room={room} staggerMs={500} reveal={false} />
        <p className="tv-body font-semibold text-cream/70">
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
          <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Кто Фальшивый художник? 🎭
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={FA_VOTE_DURATION_MS}
            size={100}
          />
        </div>
        <DrawingGrid room={room} staggerMs={120} reveal={false} />
        <div className="w-full max-w-xl text-center">
          <p className="tv-body mb-2 font-semibold text-cream/80">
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
          className={`tv-h1 font-display font-black drop-shadow-[4px_4px_0_#000] ${
            fa.caught ? 'text-grass-light' : 'text-sunset-dark'
          }`}
        >
          {fa.caught ? 'Фальшивый художник пойман! 🎯' : 'Он ускользнул! 🎭'}
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={FA_RESULTS_DURATION_MS}
          size={90}
        />
      </div>
      <DrawingGrid room={room} staggerMs={120} reveal />
      {fake && (
        <div className="card rise spotlight flex items-center gap-[1vw] px-[1.5vw] py-[0.8vh] text-center">
          <CharacterSprite color={fake.color} anim="idle" size={fakeSprite} />
          <div className="min-w-0">
            <p className="tv-h2 truncate font-display font-black text-sunset">{fake.name}</p>
            <p className="tv-note font-semibold text-cream/80">
              не знал слово раунда{' '}
              {fa.fakeNumber !== null && `· рисовал №${fa.fakeNumber}`}
            </p>
            <p className="tv-body font-display font-black text-grass-light">
              {fa.caught ? '+0 ✨ · остальные +5 ✨' : '+15 ✨ за идеальный блеф'}
            </p>
          </div>
        </div>
      )}
      {guessers.size > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {[...guessers].map((id) => {
            const p = room.players.find((pl) => pl.id === id);
            if (!p) return null;
            return (
              <div
                key={id}
                className="coop-glow tv-note inline-flex items-center gap-1 rounded-2xl border-3 border-black bg-grass-dark/60 px-2 py-0.5 font-display font-bold"
              >
                <CharacterSprite color={p.color} anim="idle" size={guesserSprite} />
                <span className="max-w-28 truncate">{p.name}</span> 🎯 угадал
              </div>
            );
          })}
        </div>
      )}
      <p className="tv-body font-semibold text-cream/70">
        {fa.caught
          ? 'Его рисунок набрал больше всех голосов — все остальные получают +5 ✨'
          : 'Его рисунок не вычислили — фальшивый художник получает +15 ✨'}
      </p>
    </>
  );
}