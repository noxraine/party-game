import type { Room } from '@party-game/shared';
import { haptic } from '../lib/haptics';
import { useRemainingMs } from '../lib/time';
import { CubeAvatar } from '../motion/CubeAvatar';

export function FakeArtistGalleryWait({ room }: { room: Room }) {
  const fa = room.game.fakeArtist;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🖼️
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Галерея на телевизоре!
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Смотри рисунки и запоминай номера — скоро голосование 🗳️
        </p>
      </div>
      {fa?.drawings && (
        <p className="font-display text-xl font-bold text-grass-light">
          🎨 {fa.drawings.length} рисунк(а) в галерее
        </p>
      )}
    </>
  );
}

export function FakeArtistVote({
  room,
  offset,
  onVote,
}: {
  room: Room;
  offset: number;
  onVote: (number: number) => void;
}) {
  const fa = room.game.fakeArtist;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!fa || !fa.drawings) return null;
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Фальшивый художник 🎨
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-4 text-center">
        <h1 className="font-display text-lg font-bold leading-snug">
          Какой рисунок нарисовал Фальшивый художник? 🎭
        </h1>
        <p
          className={`mt-2 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      {/* До 10 рисунков: ceil(N/2) колонок в 2 ряда, кнопки не меньше 56 px. */}
      <div
        className="grid w-full gap-2"
        style={{
          gridTemplateColumns: `repeat(${Math.max(2, Math.ceil(fa.drawings.length / 2))}, minmax(0, 1fr))`,
        }}
      >
        {fa.drawings.map((d) => (
          <button
            key={d.number}
            className="card bg-white p-1.5 transition-transform duration-100 active:translate-x-0.5 active:translate-y-0.5 active:shadow-chunky-sm"
            style={{ minHeight: 56 }}
            onClick={() => {
              haptic(30);
              onVote(d.number);
            }}
            aria-label={`Голосовать за рисунок ${d.number}`}
          >
            <img
              src={d.image}
              alt={`Рисунок ${d.number}`}
              className="w-full rounded-lg border-3 border-black bg-white"
            />
            <span className="mt-1.5 block rounded-lg border-3 border-black bg-gradient-to-b from-sunset-light to-sunset px-1 py-0.5 font-display text-xl font-black text-wood-dark">
              {d.number}
            </span>
          </button>
        ))}
      </div>
      <p className="text-center text-sm font-semibold text-cream/50">
        Голос тайный — выбери номер рисунка 🤫
      </p>
    </>
  );
}

export function FakeArtistVoteWaiting({ room, myNumber }: { room: Room; myNumber: number }) {
  const fa = room.game.fakeArtist;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🗳️
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">Голос принят!</h1>
        <p className="mt-2 font-semibold text-cream/80">
          Твой выбор: <span className="text-grass-light">рисунок №{myNumber}</span>
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Ждём остальных
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {fa && (
        <p className="font-display text-xl font-bold text-grass-light">
          🗳️ {fa.votesCount} из {fa.totalPlayers} проголосовали
        </p>
      )}
    </>
  );
}

export function FakeArtistResult({ room, meId }: { room: Room; meId: string }) {
  const fa = room.game.fakeArtist;
  const me = room.players.find((p) => p.id === meId);
  if (!fa || fa.caught === null || !me) return null;
  const fake = room.players.find((p) => p.id === fa.fakeId) ?? null;
  const iAmFake = meId === fa.fakeId;
  const iGuessed = (fa.guesserIds ?? []).includes(meId);
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        {iAmFake
          ? fa.caught
            ? 'Тебя раскрыли! 🎭'
            : 'Ты ускользнул! 🎭'
          : fa.caught
            ? 'Фальшивый художник пойман! 🎯'
            : 'Он ускользнул… 🌫️'}
      </h1>
      <div
        className={`card w-full p-6 text-center ${
          iAmFake && !fa.caught ? 'bg-grass-dark/50' : iGuessed ? 'bg-grass-dark/50' : ''
        }`}
      >
        {fake && (
          <p className="font-semibold text-cream/80">
            Фальшивый художник:{' '}
            <CubeAvatar color={fake.color} size={28} className="inline-block align-middle" />{' '}
            <span className="font-display font-bold text-sunset-light">{fake.name}</span>
          </p>
        )}
        <p className="mt-1 font-semibold text-cream/70">
          Слово: <span className="text-grass-light">«{fa.word}»</span>
          {fa.fakeNumber !== null && ` · его рисунок №${fa.fakeNumber}`}
        </p>
        <p className="mt-2 font-display text-5xl font-black text-sunset">
          {me.score > 0 ? `+${me.score}` : me.score} ✨
        </p>
        <p className="mt-2 font-semibold text-cream/80">
          {iAmFake
            ? fa.caught
              ? 'Блеф не удался — без Инсайтов'
              : 'Идеальный блеф! +15 Инсайтов'
            : iGuessed
              ? 'Ты угадал его рисунок 🎯'
              : fa.caught
                ? 'Фальшивого художника вычислили — бонус всем остальным'
                : 'В этот раз без Инсайтов'}
        </p>
        <p className="mt-2 font-display text-lg font-bold text-grass-light">
          Всего: {me.insights} Инсайтов
        </p>
      </div>
    </>
  );
}