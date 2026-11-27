import { useEffect, useState } from 'react';
import type { Room } from '@party-game/shared';
import { socket, getPlayerUrl } from './lib/socket';
import { useServerOffset, useRemainingMs } from './lib/time';
import { PlayerCard } from './components/PlayerCard';

export default function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [error, setError] = useState<string | null>(null);
  const offset = useServerOffset();

  useEffect(() => {
    const onState = (next: Room) => {
      setRoom(next);
      setError(null);
    };
    const onClosed = () => setRoom(null);
    const onError = (message: string) => setError(message);
    socket.on('room:state', onState);
    socket.on('room:closed', onClosed);
    socket.on('room:error', onError);
    return () => {
      socket.off('room:state', onState);
      socket.off('room:closed', onClosed);
      socket.off('room:error', onError);
    };
  }, []);

  const createRoom = () =>
    socket.emit('room:create', (res) => {
      if (!res.ok) setError(res.error ?? 'Не удалось создать комнату');
    });

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col items-center justify-center gap-10 px-8 py-12">
      {error && (
        <p className="card border-sunset bg-sunset-dark/30 px-6 py-3 font-semibold">
          {error}
        </p>
      )}
      {!room ? (
        <Home onCreate={createRoom} />
      ) : room.game.phase === 'lobby' ? (
        <Lobby room={room} />
      ) : room.game.phase === 'playing' ? (
        <Playing room={room} offset={offset} />
      ) : (
        <Finished room={room} />
      )}
    </main>
  );
}

function Home({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center gap-8 text-center">
      <span className="text-8xl" aria-hidden>
        🏡
      </span>
      <h1 className="font-display text-7xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Дворик
      </h1>
      <p className="max-w-xl text-2xl font-semibold text-cream/80">
        Уютная party game для большой компании. Экран — на ТВ, телефоны — в руки
        игрокам.
      </p>
      <button className="btn-sunset px-12 py-5 text-3xl" onClick={onCreate}>
        Создать комнату
      </button>
    </div>
  );
}

function Lobby({ room }: { room: Room }) {
  const connected = room.players.filter((p) => p.connected).length;
  return (
    <>
      <h1 className="font-display text-4xl font-bold text-cream/90">
        Заходите во дворик!
      </h1>
      <div className="card bg-gradient-to-b from-wood-light to-wood px-16 py-10 text-center">
        <p className="mb-2 text-xl font-semibold uppercase tracking-widest text-cream/60">
          Код комнаты
        </p>
        <p className="font-display text-9xl font-black tracking-[0.15em] text-sunset drop-shadow-[5px_5px_0_#000]">
          {room.code}
        </p>
        <p className="mt-4 text-lg font-semibold text-grass-light">
          Открой на телефоне{' '}
          <span className="text-cream underline">{getPlayerUrl()}</span> и введи
          код
        </p>
      </div>
      <section className="w-full">
        <h2 className="mb-4 text-center font-display text-2xl font-bold">
          Игроки{' '}
          <span className="text-grass-light">
            {connected}/{room.players.length}
          </span>
        </h2>
        {room.players.length === 0 ? (
          <p className="text-center text-xl text-cream/60">
            Пока пусто… ждём первого гостя 🌙
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-5 lg:grid-cols-4">
            {room.players.map((p) => (
              <PlayerCard key={p.id} player={p} />
            ))}
          </div>
        )}
      </section>
      <button
        className="btn-grass px-12 py-5 text-2xl"
        disabled={connected === 0}
        onClick={() => socket.emit('game:start', () => {})}
      >
        Начать игру ▶
      </button>
    </>
  );
}

function Playing({ room, offset }: { room: Room; offset: number }) {
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  return (
    <>
      <h1 className="font-display text-4xl font-bold">
        Раунд {room.game.round} 🔥
      </h1>
      <div
        className={`card px-20 py-12 text-center ${
          seconds <= 10 ? 'bg-sunset-dark/40' : ''
        }`}
      >
        <p className="font-display text-[10rem] font-black leading-none text-sunset drop-shadow-[6px_6px_0_#000]">
          {seconds}
        </p>
        <p className="mt-2 text-xl font-semibold uppercase tracking-widest text-cream/60">
          секунд осталось
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-4">
        {room.players.map((p) => (
          <div key={p.id} className="card flex items-center gap-3 px-5 py-3">
            <span className="text-3xl" aria-hidden>
              {p.emoji}
            </span>
            <span className="font-display text-lg font-bold">{p.name}</span>
            <span className="rounded-xl border-3 border-black bg-grass px-3 py-1 font-display font-bold">
              {p.score}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function Finished({ room }: { room: Room }) {
  const ranking = [...room.players].sort((a, b) => b.score - a.score);
  return (
    <>
      <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Раунд окончен! 🎉
      </h1>
      <div className="flex w-full max-w-2xl flex-col gap-4">
        {ranking.map((p, i) => (
          <div key={p.id} className="card flex items-center gap-4 px-6 py-4">
            <span className="w-12 text-center font-display text-2xl font-black text-grass-light">
              {i === 0 ? '🏆' : i + 1}
            </span>
            <span className="text-4xl" aria-hidden>
              {p.emoji}
            </span>
            <span className="flex-1 truncate font-display text-xl font-bold">
              {p.name}
            </span>
            <span className="font-display text-2xl font-black text-sunset">
              {p.score}
            </span>
          </div>
        ))}
      </div>
      <button
        className="btn-sunset px-12 py-5 text-2xl"
        onClick={() => socket.emit('game:reset', () => {})}
      >
        Ещё разок 🔄
      </button>
    </>
  );
}
