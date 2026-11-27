import { useEffect, useState } from 'react';
import type { Room } from '@party-game/shared';
import { PLAYER_NAME_MAX_LENGTH, ROOM_CODE_LENGTH } from '@party-game/shared';
import { socket } from './lib/socket';
import { haptic } from './lib/haptics';
import { useServerOffset, useRemainingMs } from './lib/time';
import { TactileButton } from './components/TactileButton';

export default function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const offset = useServerOffset();

  useEffect(() => {
    const onState = (next: Room) => setRoom(next);
    const onClosed = () => {
      setRoom(null);
      setPlayerId(null);
      setError('Ведущий закрыл комнату 🌙');
      haptic([60, 40, 60]);
    };
    socket.on('room:state', onState);
    socket.on('room:closed', onClosed);
    return () => {
      socket.off('room:state', onState);
      socket.off('room:closed', onClosed);
    };
  }, []);

  const me = room?.players.find((p) => p.id === playerId) ?? null;

  const leave = () => {
    socket.emit('room:leave');
    setRoom(null);
    setPlayerId(null);
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-6 px-5 py-8">
      {!room || !me ? (
        <JoinScreen
          error={error}
          onJoined={(id) => {
            setPlayerId(id);
            setError(null);
            haptic([30, 40, 30]);
          }}
          onError={setError}
        />
      ) : room.game.phase === 'playing' ? (
        <PlayingScreen room={room} offset={offset} score={me.score} emoji={me.emoji} />
      ) : room.game.phase === 'finished' ? (
        <FinishedScreen room={room} meId={me.id} onLeave={leave} />
      ) : (
        <LobbyScreen room={room} name={me.name} emoji={me.emoji} onLeave={leave} />
      )}
    </main>
  );
}

function JoinScreen({
  error,
  onJoined,
  onError,
}: {
  error: string | null;
  onJoined: (playerId: string) => void;
  onError: (message: string | null) => void;
}) {
  const [code, setCode] = useState(() => localStorage.getItem('dvorik:code') ?? '');
  const [name, setName] = useState(() => localStorage.getItem('dvorik:name') ?? '');
  const [busy, setBusy] = useState(false);

  const canJoin = code.length === ROOM_CODE_LENGTH && name.trim().length > 0 && !busy;

  const join = () => {
    if (!canJoin) return;
    setBusy(true);
    onError(null);
    socket.emit('room:join', { code, name }, (res) => {
      setBusy(false);
      if (res.ok && res.playerId) {
        localStorage.setItem('dvorik:code', code);
        localStorage.setItem('dvorik:name', name.trim());
        onJoined(res.playerId);
      } else {
        onError(res.error ?? 'Не удалось войти');
        haptic([80, 50, 80]);
      }
    });
  };

  return (
    <>
      <h1 className="text-center font-display text-4xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Дворик 🏡
      </h1>
      <p className="text-center font-semibold text-cream/70">
        Введи код с экрана телевизора и своё имя
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5">
        <label className="mb-1 block text-sm font-bold uppercase tracking-wider text-cream/60">
          Код комнаты
        </label>
        <input
          className="w-full rounded-2xl border-3 border-black bg-wood-dark px-4 py-3 text-center font-display text-4xl font-black tracking-[0.4em] text-sunset outline-none placeholder:text-cream/20 focus:border-sunset"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, ROOM_CODE_LENGTH))}
          inputMode="numeric"
          autoComplete="off"
          placeholder="0000"
          aria-label="Код комнаты"
        />
        <label className="mb-1 mt-4 block text-sm font-bold uppercase tracking-wider text-cream/60">
          Твоё имя
        </label>
        <input
          className="w-full rounded-2xl border-3 border-black bg-wood-dark px-4 py-3 font-body text-xl font-bold text-cream outline-none placeholder:text-cream/20 focus:border-grass-light"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, PLAYER_NAME_MAX_LENGTH))}
          maxLength={PLAYER_NAME_MAX_LENGTH}
          placeholder="Например, Лиса"
          autoComplete="nickname"
          aria-label="Имя игрока"
          onKeyDown={(e) => e.key === 'Enter' && join()}
        />
      </div>
      {error && (
        <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
          {error}
        </p>
      )}
      <TactileButton variant="grass" disabled={!canJoin} onClick={join}>
        {busy ? 'Заходим…' : 'Войти во дворик 🌿'}
      </TactileButton>
    </>
  );
}

function LobbyScreen({
  room,
  name,
  emoji,
  onLeave,
}: {
  room: Room;
  name: string;
  emoji: string;
  onLeave: () => void;
}) {
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="text-7xl" aria-hidden>
          {emoji}
        </span>
        <h1 className="mt-3 font-display text-3xl font-black text-sunset">{name}</h1>
        <p className="mt-2 font-semibold text-grass-light">Ты в игре! Комната {room.code}</p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/70">
        Ждём, пока ведущий начнёт игру… Смотри на телевизор 📺
      </p>
      <p className="font-display text-xl font-bold">
        👥 {room.players.filter((p) => p.connected).length} во дворике
      </p>
      <TactileButton variant="sunset" onClick={onLeave}>
        Выйти
      </TactileButton>
    </>
  );
}

function PlayingScreen({
  room,
  offset,
  score,
  emoji,
}: {
  room: Room;
  offset: number;
  score: number;
  emoji: string;
}) {
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  return (
    <>
      <h1 className="font-display text-2xl font-bold">Раунд {room.game.round} 🔥</h1>
      <div className="card w-full p-8 text-center">
        <p
          className={`font-display text-8xl font-black drop-shadow-[4px_4px_0_#000] ${
            seconds <= 10 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds}
        </p>
        <p className="mt-1 text-sm font-bold uppercase tracking-widest text-cream/60">
          секунд осталось
        </p>
      </div>
      <div className="card flex w-full items-center justify-between px-6 py-4">
        <span className="text-4xl" aria-hidden>
          {emoji}
        </span>
        <span className="font-display text-lg font-bold">Твои очки</span>
        <span className="rounded-xl border-3 border-black bg-grass px-4 py-1 font-display text-2xl font-black">
          {score}
        </span>
      </div>
    </>
  );
}

function FinishedScreen({
  room,
  meId,
  onLeave,
}: {
  room: Room;
  meId: string;
  onLeave: () => void;
}) {
  const ranking = [...room.players].sort((a, b) => b.score - a.score);
  const place = ranking.findIndex((p) => p.id === meId) + 1;
  const me = ranking[place - 1];
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        {place === 1 ? 'Победа! 🏆' : 'Раунд окончен! 🎉'}
      </h1>
      <div className="card w-full p-6 text-center">
        <p className="font-semibold text-cream/70">Твоё место</p>
        <p className="font-display text-7xl font-black text-grass-light">#{place}</p>
        <p className="mt-2 font-display text-xl font-bold">
          {me?.emoji} {me?.name} — {me?.score} очков
        </p>
      </div>
      <p className="text-center font-semibold text-cream/70">
        Ждём следующий раунд на телевизоре 📺
      </p>
      <TactileButton variant="sunset" onClick={onLeave}>
        Выйти
      </TactileButton>
    </>
  );
}
