import { useEffect, useState } from 'react';
import type { Room } from '@party-game/shared';
import {
  FOCAL_ANSWER_DURATION_MS,
  FOCAL_REVEAL_DURATION_MS,
} from '@party-game/shared';
import { socket, getPlayerUrl } from './lib/socket';
import { useServerOffset } from './lib/time';
import { PlayerCard } from './components/PlayerCard';
import { Garland } from './components/Garland';
import { TimerRing } from './components/TimerRing';
import { InsightsCorner } from './components/InsightsCorner';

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

  const inMatch = room !== null && room.game.phase !== 'lobby';

  return (
    <main
      className={`relative mx-auto flex min-h-screen max-w-6xl flex-col items-center justify-center gap-10 px-8 py-16 ${
        inMatch ? 'sunset-bg' : ''
      }`}
    >
      {inMatch && <Garland />}
      {room && room.players.length > 0 && <InsightsCorner players={room.players} />}
      {error && (
        <p className="card border-sunset bg-sunset-dark/30 px-6 py-3 font-semibold">
          {error}
        </p>
      )}
      {!room ? (
        <Home onCreate={createRoom} />
      ) : room.game.phase === 'lobby' ? (
        <Lobby room={room} />
      ) : room.game.phase === 'act1_focal' ? (
        <FocalQuestion room={room} offset={offset} />
      ) : room.game.phase === 'reveal' ? (
        <FocalReveal room={room} offset={offset} />
      ) : (
        <Intermission room={room} />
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
        Начать Акт 1: Фокальные точки ▶
      </button>
    </>
  );
}

function FocalQuestion({ room, offset }: { room: Room; offset: number }) {
  const focal = room.game.focal;
  if (!focal) return null;
  const progress =
    focal.totalPlayers > 0 ? (focal.answersCount / focal.totalPlayers) * 100 : 0;
  return (
    <>
      <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Фокальные точки 🎯
      </p>
      <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-12 py-10 text-center">
        <h1 className="font-display text-5xl font-black leading-tight text-cream">
          {focal.question}
        </h1>
      </div>
      <TimerRing
        endsAt={room.game.timerEndsAt}
        offset={offset}
        durationMs={FOCAL_ANSWER_DURATION_MS}
        size={240}
      />
      <div className="w-full max-w-xl text-center">
        <p className="mb-2 text-xl font-semibold text-cream/80">
          🤫 Отвечайте тайно на телефонах · {focal.answersCount} из{' '}
          {focal.totalPlayers} ответили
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

function FocalReveal({ room, offset }: { room: Room; offset: number }) {
  const focal = room.game.focal;
  if (!focal || !focal.groups) return null;
  const byId = new Map(room.players.map((p) => [p.id, p]));
  return (
    <>
      <div className="flex items-center gap-8">
        <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Раскрываем ответы! 🎴
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={FOCAL_REVEAL_DURATION_MS}
          size={110}
        />
      </div>
      <div className="grid w-full grid-cols-1 gap-6 md:grid-cols-2">
        {focal.groups.map((group, i) => (
          <div
            key={group.canonical + i}
            className={`card rise flex flex-col gap-3 px-8 py-6 ${
              group.majority ? 'border-grass-light bg-grass-dark/40' : ''
            }`}
            style={{ animationDelay: `${i * 130}ms` }}
          >
            <div className="flex items-center justify-between gap-4">
              <p className="font-display text-3xl font-black text-cream">
                {group.canonical}
              </p>
              <span
                className={`shrink-0 rounded-xl border-3 border-black px-4 py-1 font-display text-xl font-black ${
                  group.majority ? 'bg-grass text-cream' : 'bg-wood-dark text-cream/80'
                }`}
              >
                {group.majority ? '+10 ✨' : '+1 ✨'}
              </span>
            </div>
            <p className="text-lg font-semibold text-cream/70">
              ×{group.count}{' '}
              {group.playerIds
                .map((id) => {
                  const p = byId.get(id);
                  return p ? `${p.emoji} ${p.name}` : '❓';
                })
                .join(' · ')}
            </p>
          </div>
        ))}
      </div>
      <p className="text-xl font-semibold text-cream/70">
        Совпал с большинством — получил 10 Инсайтов ✨
      </p>
    </>
  );
}

function Intermission({ room }: { room: Room }) {
  const ranking = [...room.players].sort((a, b) => b.insights - a.insights);
  return (
    <>
      <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Перерыв 🌙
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
            {p.score > 0 && (
              <span className="text-sm font-bold text-grass-light">+{p.score}</span>
            )}
            <span className="font-display text-2xl font-black text-sunset">
              {p.insights} ✨
            </span>
          </div>
        ))}
      </div>
      <div className="flex gap-6">
        <button
          className="btn-grass px-10 py-5 text-2xl"
          onClick={() => socket.emit('game:next', () => {})}
        >
          Следующий раунд ▶
        </button>
        <button
          className="btn-sunset px-10 py-5 text-2xl"
          onClick={() => socket.emit('game:reset', () => {})}
        >
          В лобби 🏡
        </button>
      </div>
    </>
  );
}
