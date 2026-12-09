import { useState } from 'react';
import type { ProfitShare, Room } from '@party-game/shared';
import { PROFIT_POOL } from '@party-game/shared';
import { haptic } from '../lib/haptics';
import { useRemainingMs } from '../lib/time';
import { TactileButton } from './TactileButton';
import { CubeAvatar } from '../motion/CubeAvatar';

export function DictatorDistribution({
  room,
  offset,
  onSubmit,
}: {
  room: Room;
  offset: number;
  onSubmit: (shares: ProfitShare[]) => void;
}) {
  const profit = room.game.profit;
  const [amounts, setAmounts] = useState<Record<string, number>>(() =>
    Object.fromEntries(room.players.map((p) => [p.id, 0])),
  );
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!profit) return null;

  const total = Object.values(amounts).reduce((sum, value) => sum + value, 0);
  const left = PROFIT_POOL - total;
  const valid =
    left === 0 &&
    room.players.every((p) => Number.isInteger(amounts[p.id]) && amounts[p.id] >= 0);

  const setAmount = (playerId: string, raw: string) => {
    const value = Math.max(0, Math.min(PROFIT_POOL, Math.floor(Number(raw) || 0)));
    setAmounts((prev) => ({ ...prev, [playerId]: value }));
    haptic(8);
  };

  const submit = () => {
    if (!valid) return;
    onSubmit(room.players.map((p) => ({ playerId: p.id, amount: amounts[p.id] })));
  };

  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Дележ прибыли 💰
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-4 text-center">
        <h1 className="font-display text-xl font-black text-sunset">
          Ты Диктатор! Распредели {PROFIT_POOL} Инсайтов 👑
        </h1>
        <p
          className={`mt-2 font-display text-4xl font-black ${
            seconds <= 10 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
        <p
          className={`mt-1 font-display text-lg font-bold ${
            left === 0 ? 'text-grass-light' : 'text-sunset-light'
          }`}
        >
          Осталось распределить: {left} ✨
        </p>
      </div>
      <div className="flex w-full flex-col gap-2">
        {room.players.map((p) => (
          <div
            key={p.id}
            className="card flex items-center gap-3 px-4 py-3"
          >
            <CubeAvatar color={p.color} size={36} className="shrink-0" />
            <span className="flex-1 truncate font-display text-lg font-bold">
              {p.name}
              {p.id === room.game.profit?.dictatorId && ' (ты)'}
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={PROFIT_POOL}
              value={amounts[p.id] ?? 0}
              onChange={(e) => setAmount(p.id, e.target.value)}
              className="w-20 rounded-xl border-3 border-black bg-wood-dark px-3 py-2 text-center font-display text-xl font-bold text-cream outline-none focus:border-grass-light"
              aria-label={`Доля игрока ${p.name}`}
            />
          </div>
        ))}
      </div>
      <TactileButton variant="grass" disabled={!valid} onClick={submit}>
        Отправить предложение 📜
      </TactileButton>
      <p className="text-center text-sm font-semibold text-cream/50">
        Все голосуют тайно. Жадное предложение могут отклонить — и всё сгорит 🔥
      </p>
    </>
  );
}

export function DictatorWaiting({ room }: { room: Room }) {
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          👑
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Предложение отправлено!
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Ждём голосования… Игроки не знают, что это ты 🤫
        </p>
      </div>
      {room.game.profit && (
        <p className="font-display text-xl font-bold text-grass-light">
          🗳️ {room.game.profit.votesCount} из {room.game.profit.totalPlayers} проголосовали
        </p>
      )}
    </>
  );
}

export function ProfitDictatorWait({ room, offset }: { room: Room; offset: number }) {
  const profit = room.game.profit;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🎩
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Диктатор распределяет Инсайты…
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Кто-то из игроков делит {profit?.pool ?? PROFIT_POOL} ✨ между всеми.
          Предложение появится на телевизоре 📺
        </p>
        <p className="mt-2 font-display text-3xl font-black text-sunset">{seconds} ⏳</p>
      </div>
      <p className="text-center text-sm font-semibold text-cream/50">
        Диктатор анонимен — потом будешь голосовать за или против 🗳️
      </p>
    </>
  );
}