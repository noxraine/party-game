import type { Player, Room } from '@party-game/shared';
import { haptic } from '../lib/haptics';
import { useRemainingMs } from '../lib/time';
import { CubeAvatar } from '../motion/CubeAvatar';

export function WhoInRoomVote({
  room,
  meId,
  offset,
  onVote,
}: {
  room: Room;
  meId: string;
  offset: number;
  onVote: (target: Player) => void;
}) {
  const who = room.game.who;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!who) return null;
  const others = room.players.filter((p) => p.id !== meId && p.connected);
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Кто в этой комнате 👀
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5 text-center">
        <h1 className="font-display text-xl font-bold leading-snug">{who.question}</h1>
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <div className="flex w-full flex-col gap-3">
        {others.map((p) => (
          <button
            key={p.id}
            className="card flex items-center gap-4 px-5 py-4 text-left transition-transform duration-100 active:translate-x-0.5 active:translate-y-0.5 active:shadow-chunky-sm"
            onClick={() => {
              haptic(30);
              onVote(p);
            }}
          >
            <CubeAvatar color={p.color} size={40} className="shrink-0" />
            <span className="flex-1 truncate font-display text-xl font-bold">{p.name}</span>
            <span className="text-2xl" aria-hidden>
              👈
            </span>
          </button>
        ))}
      </div>
      <p className="text-center text-sm font-semibold text-cream/50">
        Голос тайный — выбери одного 🤫
      </p>
    </>
  );
}

export function WhoWaiting({ room, targetName }: { room: Room; targetName: string }) {
  const who = room.game.who;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🗳️
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">Голос принят!</h1>
        <p className="mt-2 font-semibold text-cream/80">
          Твой голос: <span className="text-grass-light">{targetName}</span>
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Ждём остальных
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {who && (
        <p className="font-display text-xl font-bold text-grass-light">
          👀 {who.votesCount} из {who.totalPlayers} проголосовали
        </p>
      )}
    </>
  );
}

export function WhoInRoomResult({ room, meId }: { room: Room; meId: string }) {
  const who = room.game.who;
  const me = room.players.find((p) => p.id === meId);
  if (!who || !who.results || !me) return null;
  const penalized = (who.penalizedIds ?? []).includes(meId);
  const bonus = (who.bonusIds ?? []).includes(meId);
  const votesForMe = who.results.find((r) => r.targetId === meId)?.count ?? 0;
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Голоса раскрыты! 🗳️
      </h1>
      <div
        className={`card w-full p-6 text-center ${
          penalized ? 'bg-red-950/40' : bonus ? 'bg-grass-dark/50' : ''
        }`}
      >
        <p className="font-semibold text-cream/70">За тебя проголосовали: {votesForMe}</p>
        <p className="mt-2 font-display text-5xl font-black text-sunset">
          {me.score > 0 ? `+${me.score}` : me.score} ✨
        </p>
        <p className="mt-2 font-semibold text-cream/80">
          {penalized && 'Больше всех голосов — штраф 🔥 '}
          {bonus && 'Ты угадал большинство 🎯'}
          {!penalized && !bonus && 'В этот раз без бонусов и штрафов'}
        </p>
        <p className="mt-2 font-display text-lg font-bold text-grass-light">
          Всего: {me.insights} Инсайтов
        </p>
      </div>
      <div className="flex w-full flex-col gap-2">
        {who.results.map((r) => {
          const p = room.players.find((pl) => pl.id === r.targetId);
          if (!p) return null;
          return (
            <div
              key={r.targetId}
              className="flex items-center justify-between rounded-2xl border-3 border-black bg-wood-light px-4 py-2 font-bold"
            >
              <span className="flex min-w-0 items-center gap-2">
                <CubeAvatar color={p.color} size={28} className="shrink-0" />
                <span className="truncate">{p.name}</span>
              </span>
              <span className="ml-3 shrink-0 font-display text-sunset">×{r.count}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}
