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
  const firstBetrayers = pd.first ? (pd.first.betrayerCount ?? pd.first.betrayerIds.length) : 0;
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
      {pd.subround === 2 && pd.first && (
        <p className="text-center font-semibold text-cream/80">
          В подраунде 1 предали: {firstBetrayers} — ставки выше, месть или прощение?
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

export function PdIntermissionResult({
  room,
  meId,
  offset,
}: {
  room: Room;
  meId: string;
  offset: number;
}) {
  const pd = room.game.pd;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!pd || !pd.first) return null;
  const mine = pd.first.results.find((r) => r.playerId === meId);
  const betrayers = pd.first.betrayerCount ?? pd.first.betrayerIds.length;
  return (
    <>
      <h1 className="text-center font-display text-3xl font-black text-sunset drop-shadow-[3px_3px_0_#000]">
        Обсуждение 🗣️
      </h1>
      <p
        className={`text-center font-display text-3xl font-black ${
          seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
        }`}
      >
        {seconds} ⏳
      </p>
      <div className="card w-full p-5 text-center">
        <p className="font-semibold text-cream/70">Твой итог подраунда 1</p>
        {mine && (
          <p className="mt-1 font-semibold text-cream/85">
            Ты выбрал: {mine.choice === 'betray' ? 'Предать 🔪' : 'Кооперировать 🤝'}
          </p>
        )}
        <p
          className={`font-display text-5xl font-black ${
            (mine?.amount ?? 0) >= 0 ? 'text-grass-light' : 'text-red-400'
          }`}
        >
          {mine && mine.amount >= 0 ? `+${mine.amount}` : mine?.amount} ✨
        </p>
      </div>
      <p className="text-center font-display text-xl font-bold text-cream/85">
        Предали: {betrayers} из {pd.totalPlayers}
      </p>
      <p className="text-center text-sm font-semibold text-cream/60">
        Обсудите вслух — имён предателей на табло нет. Подраунд 2 скоро, ставки выше 🔥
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
  const betrayers1 = pd.first.betrayerCount ?? pd.first.betrayerIds.length;
  const betrayers2 = pd.second.betrayerCount ?? pd.second.betrayerIds.length;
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
        <p className="mt-2 text-sm font-semibold text-cream/60">
          Предали: подраунд 1 — {betrayers1}, подраунд 2 — {betrayers2}
        </p>
      </div>
      <p className="text-center text-sm font-semibold text-cream/60">
        Дальше — следующий раунд или аукцион на телевизоре 📺
      </p>
    </>
  );
}
