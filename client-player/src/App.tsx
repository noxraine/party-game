import { useEffect, useState } from 'react';
import type { Room } from '@party-game/shared';
import {
  ANSWER_MAX_LENGTH,
  PLAYER_NAME_MAX_LENGTH,
  ROOM_CODE_LENGTH,
} from '@party-game/shared';
import { socket } from './lib/socket';
import { haptic } from './lib/haptics';
import { useServerOffset, useRemainingMs } from './lib/time';
import { TactileButton } from './components/TactileButton';

export default function App() {
  const [room, setRoom] = useState<Room | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answeredRound, setAnsweredRound] = useState<number | null>(null);
  const [myAnswer, setMyAnswer] = useState('');
  const offset = useServerOffset();

  useEffect(() => {
    const onState = (next: Room) => setRoom(next);
    const onClosed = () => {
      setRoom(null);
      setPlayerId(null);
      setAnsweredRound(null);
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
    setAnsweredRound(null);
  };

  const submitAnswer = (answer: string) => {
    socket.emit('focal:answer', { answer }, (res) => {
      if (res.ok && room) {
        setMyAnswer(answer);
        setAnsweredRound(room.game.round);
        setError(null);
        haptic([30, 40, 30]);
      } else {
        setError(res.error ?? 'Не удалось отправить ответ');
        haptic([80, 50, 80]);
      }
    });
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
      ) : room.game.phase === 'act1_focal' ? (
        answeredRound === room.game.round ? (
          <WaitingScreen room={room} myAnswer={myAnswer} />
        ) : (
          <AnswerScreen
            room={room}
            error={error}
            offset={offset}
            onSubmit={submitAnswer}
          />
        )
      ) : room.game.phase === 'reveal' ? (
        <RevealScreen room={room} meId={me.id} />
      ) : room.game.phase === 'intermission' ? (
        <IntermissionScreen room={room} me={me} onLeave={leave} />
      ) : (
        <LobbyScreen room={room} me={me} onLeave={leave} />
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
  me,
  onLeave,
}: {
  room: Room;
  me: { name: string; emoji: string; insights: number };
  onLeave: () => void;
}) {
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="text-7xl" aria-hidden>
          {me.emoji}
        </span>
        <h1 className="mt-3 font-display text-3xl font-black text-sunset">{me.name}</h1>
        <p className="mt-2 font-semibold text-grass-light">Ты в игре! Комната {room.code}</p>
        <p className="mt-1 font-display text-lg font-bold text-cream/80">
          ✨ {me.insights} Инсайтов
        </p>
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

function AnswerScreen({
  room,
  error,
  offset,
  onSubmit,
}: {
  room: Room;
  error: string | null;
  offset: number;
  onSubmit: (answer: string) => void;
}) {
  const [answer, setAnswer] = useState('');
  const focal = room.game.focal;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!focal) return null;
  const canSubmit = answer.trim().length > 0;

  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Фокальные точки 🎯
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5 text-center">
        <h1 className="font-display text-xl font-bold leading-snug">{focal.question}</h1>
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 10 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <input
        className="w-full rounded-2xl border-3 border-black bg-wood-dark px-4 py-4 text-center font-body text-2xl font-bold text-cream outline-none placeholder:text-cream/20 focus:border-sunset"
        value={answer}
        onChange={(e) => setAnswer(e.target.value.slice(0, ANSWER_MAX_LENGTH))}
        maxLength={ANSWER_MAX_LENGTH}
        placeholder="Твой ответ…"
        autoComplete="off"
        aria-label="Ответ на вопрос"
        onKeyDown={(e) => e.key === 'Enter' && canSubmit && onSubmit(answer.trim())}
      />
      {error && (
        <p className="w-full rounded-2xl border-3 border-black bg-sunset-dark/40 px-4 py-3 text-center font-semibold">
          {error}
        </p>
      )}
      <TactileButton
        variant="sunset"
        disabled={!canSubmit}
        onClick={() => canSubmit && onSubmit(answer.trim())}
      >
        Ответить 🎯
      </TactileButton>
      <p className="text-center text-sm font-semibold text-cream/50">
        Ответ тайный — постарайся совпасть с большинством 🤫
      </p>
    </>
  );
}

function WaitingScreen({ room, myAnswer }: { room: Room; myAnswer: string }) {
  const focal = room.game.focal;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🤔
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Ответ принят!
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Твой ответ: <span className="text-grass-light">«{myAnswer}»</span>
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Другие игроки ещё думают
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {focal && (
        <p className="font-display text-xl font-bold text-grass-light">
          💬 {focal.answersCount} из {focal.totalPlayers} ответили
        </p>
      )}
      <p className="text-center text-sm font-semibold text-cream/50">
        Раскрытие — одновременно на телевизоре 📺
      </p>
    </>
  );
}

function RevealScreen({ room, meId }: { room: Room; meId: string }) {
  const focal = room.game.focal;
  const me = room.players.find((p) => p.id === meId);
  if (!focal || !focal.groups || !me) return null;
  const myGroup = focal.groups.find((g) => g.playerIds.includes(meId));
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        {myGroup?.majority ? 'Ты в большинстве! 🎯' : 'Раскрытие! 🎴'}
      </h1>
      <div
        className={`card w-full p-6 text-center ${
          myGroup?.majority ? 'bg-grass-dark/50' : ''
        }`}
      >
        <p className="font-semibold text-cream/70">
          {myGroup ? `Твой ответ: «${myGroup.canonical}»` : 'Ты не успел ответить'}
        </p>
        <p className="mt-2 font-display text-6xl font-black text-sunset">
          +{me.score} ✨
        </p>
        <p className="mt-2 font-display text-lg font-bold text-grass-light">
          Всего: {me.insights} Инсайтов
        </p>
      </div>
      <div className="flex w-full flex-col gap-2">
        {focal.groups.map((g, i) => (
          <div
            key={g.canonical + i}
            className={`flex items-center justify-between rounded-2xl border-3 border-black px-4 py-2 font-bold ${
              g.majority ? 'bg-grass-dark/60' : 'bg-wood-light'
            }`}
          >
            <span className="truncate">{g.canonical}</span>
            <span className="ml-3 shrink-0 font-display text-sunset">
              ×{g.count} {g.majority ? '🏆' : ''}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function IntermissionScreen({
  room,
  me,
  onLeave,
}: {
  room: Room;
  me: { id: string; insights: number };
  onLeave: () => void;
}) {
  const ranking = [...room.players].sort((a, b) => b.insights - a.insights);
  const place = ranking.findIndex((p) => p.id === me.id) + 1;
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Перерыв 🌙
      </h1>
      <div className="card w-full p-6 text-center">
        <p className="font-semibold text-cream/70">Твоё место</p>
        <p className="font-display text-7xl font-black text-grass-light">#{place}</p>
        <p className="mt-2 font-display text-xl font-bold">✨ {me.insights} Инсайтов</p>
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
