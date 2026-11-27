import type { PdChoice, Room } from '@party-game/shared';
import { useRemainingMs } from '../lib/time';

export function PdChoiceScreen({
  room,
  offset,
  onChoose,
}: {
  room: Room;
  offset: number;
  onChoose: (choice: PdChoice) => void;
}) {
  const pd = room.game.pd;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!pd) return null;
  const betrayers = pd.first?.betrayerIds ?? [];
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Дилемма заключённого 🤝🔪
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-5 text-center">
        <h1 className="font-display text-xl font-bold leading-snug">
          Подраунд {pd.subround} из 2
          {pd.subround === 2 && <span className="text-red-400"> · выплаты ×1.5 🔥</span>}
        </h1>
        <p
          className={`mt-3 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      {pd.subround === 2 && betrayers.length > 0 && (
        <p className="text-center font-semibold text-cream/80">
          В подраунде 1 предали:{' '}
          {betrayers
            .map((id) => room.players.find((p) => p.id === id))
            .filter(Boolean)
            .map((p) => `${p!.emoji} ${p!.name}`)
            .join(', ')}
        </p>
      )}
      <button
        className="btn-grass w-full px-6 py-8 text-2xl"
        onClick={() => onChoose('cooperate')}
      >
        🤝 Кооперировать
      </button>
      <button
        className="btn-red w-full px-6 py-8 text-2xl"
        onClick={() => onChoose('betray')}
      >
        🔪 Предать
      </button>
      <p className="text-center text-sm font-semibold text-cream/50">
        Все кооперируют: +5 · Один предал: +15/−5 · Все предали: −3
      </p>
    </>
  );
}

export function PdWaiting({ room, choice }: { room: Room; choice: PdChoice }) {
  const pd = room.game.pd;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          {choice === 'betray' ? '🔪' : '🤝'}
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">Выбор принят!</h1>
        <p className="mt-2 font-semibold text-cream/80">
          Ты выбрал: {choice === 'betray' ? 'Предать 🔪' : 'Кооперировать 🤝'}
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Ждём остальных
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {pd && (
        <p className="font-display text-xl font-bold text-grass-light">
          🤐 {pd.choicesCount} из {pd.totalPlayers} выбрали
        </p>
      )}
    </>
  );
}

export function PdIntermissionResult({ room, meId }: { room: Room; meId: string }) {
  const pd = room.game.pd;
  if (!pd || !pd.first) return null;
  const mine = pd.first.results.find((r) => r.playerId === meId);
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Кто предал? 👀
      </h1>
      <div className="card w-full p-5 text-center">
        <p className="font-semibold text-cream/70">Твой итог подраунда 1</p>
        <p
          className={`font-display text-5xl font-black ${
            (mine?.amount ?? 0) >= 0 ? 'text-grass-light' : 'text-red-400'
          }`}
        >
          {mine && mine.amount >= 0 ? `+${mine.amount}` : mine?.amount} ✨
        </p>
      </div>
      <div className="flex w-full flex-col gap-2">
        {pd.first.results.map((r) => {
          const p = room.players.find((pl) => pl.id === r.playerId);
          if (!p) return null;
          return (
            <div
              key={r.playerId}
              className={`flex items-center justify-between rounded-2xl border-3 border-black px-4 py-2 font-bold ${
                r.choice === 'betray' ? 'bg-red-950/50' : 'bg-grass-dark/40'
              }`}
            >
              <span className="truncate">
                {p.emoji} {p.name}
              </span>
              <span className="ml-3 shrink-0 text-xl">{r.choice === 'betray' ? '🔪' : '🤝'}</span>
            </div>
          );
        })}
      </div>
      <p className="text-center text-sm font-semibold text-cream/60">
        Подраунд 2 через 5 секунд — месть или прощение? Выплаты ×1.5 🔥
      </p>
    </>
  );
}

export function PdFinalResult({ room, meId }: { room: Room; meId: string }) {
  const pd = room.game.pd;
  const me = room.players.find((p) => p.id === meId);
  if (!pd || !pd.first || !pd.second || !me) return null;
  const r1 = pd.first.results.find((r) => r.playerId === meId);
  const r2 = pd.second.results.find((r) => r.playerId === meId);
  const total = (r1?.amount ?? 0) + (r2?.amount ?? 0);
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Финальные выплаты 💰
      </h1>
      <div className="card w-full p-6 text-center">
        <p className="font-semibold text-cream/70">
          Подраунд 1: {r1?.choice === 'betray' ? '🔪' : '🤝'}{' '}
          {r1 && r1.amount >= 0 ? `+${r1.amount}` : r1?.amount} · Подраунд 2:{" "}
          {r2?.choice === 'betray' ? '🔪' : '🤝'} {r2 && r2.amount >= 0 ? `+${r2.amount}` : r2?.amount}
        </p>
        <p
          className={`mt-2 font-display text-6xl font-black ${
            total >= 0 ? 'text-grass-light' : 'text-red-400'
          }`}
        >
          {total >= 0 ? `+${total}` : total} ✨
        </p>
        <p className="mt-2 font-display text-lg font-bold text-cream/85">
          Всего: {me.insights} Инсайтов
        </p>
      </div>
      <p className="text-center text-sm font-semibold text-cream/60">
        Дальше — следующий раунд или аукцион на телевизоре 📺
      </p>
    </>
  );
}
