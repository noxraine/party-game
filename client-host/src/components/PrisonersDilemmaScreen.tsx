import { useEffect } from 'react';
import type { PdSubroundResult, Room } from '@party-game/shared';
import {
  PD_CHOICE_DURATION_MS,
  PD_INTERMISSION_DURATION_MS,
  PD_REVEAL_DURATION_MS,
} from '@party-game/shared';
import { TimerRing } from './TimerRing';
import { isMuted } from '../lib/tension';
import { playBetray, playCooperate } from '../lib/sounds';

function Avatar({ emoji, betrayed }: { emoji: string; betrayed: boolean }) {
  return (
    <span
      className={`inline-flex h-14 w-14 items-center justify-center rounded-full text-4xl ${
        betrayed ? 'betray-flash' : 'coop-glow'
      }`}
      aria-hidden
    >
      {emoji}
    </span>
  );
}

function ResultTable({
  room,
  result,
  title,
}: {
  room: Room;
  result: PdSubroundResult;
  title: string;
}) {
  const byId = new Map(room.players.map((p) => [p.id, p]));
  return (
    <div className="card w-full max-w-3xl overflow-x-auto">
      <p className="border-b-3 border-black bg-wood-dark px-6 py-3 font-display text-xl font-bold">
        {title}
      </p>
      <table className="w-full text-left">
        <tbody>
          {result.results.map((r) => {
            const p = byId.get(r.playerId);
            if (!p) return null;
            return (
              <tr key={r.playerId} className="border-b-3 border-black/40 last:border-b-0">
                <td className="px-6 py-3">
                  <Avatar emoji={p.emoji} betrayed={r.choice === 'betray'} />
                </td>
                <td className="px-4 py-3 font-display text-lg font-bold">{p.name}</td>
                <td className="px-4 py-3 text-2xl" aria-label={r.choice}>
                  {r.choice === 'betray' ? '🔪' : '🤝'}
                </td>
                <td
                  className={`px-6 py-3 text-right font-display text-2xl font-black ${
                    r.amount >= 0 ? 'text-grass-light' : 'text-red-400'
                  }`}
                >
                  {r.amount >= 0 ? `+${r.amount}` : r.amount} ✨
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PrisonersDilemmaScreen({ room, offset }: { room: Room; offset: number }) {
  const pd = room.game.pd;
  const phase = room.game.phase;

  useEffect(() => {
    if (isMuted() || !pd) return;
    const result = phase === 'pd_intermission' ? pd.first : phase === 'pd_reveal' ? pd.second : null;
    if (!result) return;
    if (result.betrayerIds.length > 0) playBetray();
    else playCooperate();
  }, [phase]);

  if (!pd) return null;
  const byId = new Map(room.players.map((p) => [p.id, p]));

  if (phase === 'pd_subround1' || phase === 'pd_subround2') {
    const chooserIds = new Set(pd.chooserIds);
    const progress = pd.totalPlayers > 0 ? (pd.choicesCount / pd.totalPlayers) * 100 : 0;
    return (
      <>
        <p className="font-display text-xl font-bold uppercase tracking-widest text-grass-light">
          Раунд {room.game.round} · Дилемма заключённого 🤝🔪
        </p>
        <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Подраунд {pd.subround} из 2
          {pd.subround === 2 && <span className="ml-4 text-red-400">выплаты ×1.5 🔥</span>}
        </h1>
        {pd.subround === 2 && pd.first && pd.first.betrayerIds.length > 0 && (
          <p className="text-xl font-semibold text-cream/80">
            В подраунде 1 предали:{' '}
            {pd.first.betrayerIds.map((id) => byId.get(id)?.emoji ?? '❓').join(' ')} — месть или
            прощение?
          </p>
        )}
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={PD_CHOICE_DURATION_MS}
          size={210}
        />
        <div className="w-full max-w-xl text-center">
          <p className="mb-2 text-xl font-semibold text-cream/80">
            🤫 Выбирают тайно · {pd.choicesCount} из {pd.totalPlayers}
          </p>
          <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
            <div
              className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-4">
          {room.players.map((p) => (
            <div key={p.id} className="card flex items-center gap-3 px-5 py-3">
              <span className={`text-3xl ${chooserIds.has(p.id) ? '' : 'pulse-soft'}`} aria-hidden>
                {p.emoji}
              </span>
              <span className="font-display text-lg font-bold">{p.name}</span>
              <span className="text-sm font-semibold text-cream/60">
                {chooserIds.has(p.id) ? '🤐 выбрал' : 'думает…'}
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }

  if (phase === 'pd_intermission' && pd.first) {
    return (
      <>
        <div className="flex items-center gap-8">
          <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Кто предал? 👀
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={PD_INTERMISSION_DURATION_MS}
            size={100}
          />
        </div>
        <ResultTable room={room} result={pd.first} title="Итоги подраунда 1" />
        <p className="text-xl font-semibold text-cream/70">
          Через 5 секунд — подраунд 2 с выплатами ×1.5. Месть или прощение? 🔥
        </p>
      </>
    );
  }

  if (phase === 'pd_reveal' && pd.first && pd.second) {
    const first = pd.first;
    const second = pd.second;
    return (
      <>
        <div className="flex items-center gap-8">
          <h1 className="font-display text-5xl font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Финальные выплаты 💰
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={PD_REVEAL_DURATION_MS}
            size={100}
          />
        </div>
        <div className="card w-full max-w-3xl overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b-3 border-black bg-wood-dark font-display text-sm uppercase tracking-wider text-cream/70">
                <th className="px-6 py-3">Игрок</th>
                <th className="px-4 py-3 text-center">Подраунд 1</th>
                <th className="px-4 py-3 text-center">Подраунд 2 (×1.5)</th>
                <th className="px-6 py-3 text-right">Итог</th>
              </tr>
            </thead>
            <tbody>
              {room.players.map((p) => {
                const r1 = first.results.find((r) => r.playerId === p.id);
                const r2 = second.results.find((r) => r.playerId === p.id);
                const total = (r1?.amount ?? 0) + (r2?.amount ?? 0);
                return (
                  <tr key={p.id} className="border-b-3 border-black/40 last:border-b-0">
                    <td className="px-6 py-3">
                      <span className="flex items-center gap-3">
                        <Avatar emoji={p.emoji} betrayed={r2?.choice === 'betray'} />
                        <span className="font-display text-lg font-bold">{p.name}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-display text-xl font-bold">
                      {r1?.choice === 'betray' ? '🔪' : '🤝'}{' '}
                      <span className={r1 && r1.amount >= 0 ? 'text-grass-light' : 'text-red-400'}>
                        {r1 && r1.amount >= 0 ? `+${r1.amount}` : r1?.amount}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-display text-xl font-bold">
                      {r2?.choice === 'betray' ? '🔪' : '🤝'}{' '}
                      <span className={r2 && r2.amount >= 0 ? 'text-grass-light' : 'text-red-400'}>
                        {r2 && r2.amount >= 0 ? `+${r2.amount}` : r2?.amount}
                      </span>
                    </td>
                    <td
                      className={`px-6 py-3 text-right font-display text-2xl font-black ${
                        total >= 0 ? 'text-grass-light' : 'text-red-400'
                      }`}
                    >
                      {total >= 0 ? `+${total}` : total} ✨
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  return null;
}
