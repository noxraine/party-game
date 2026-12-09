import { useEffect } from 'react';
import type { PdSubroundResult, Room } from '@party-game/shared';
import {
  PD_CHOICE_DURATION_MS,
  PD_INTERMISSION_DURATION_MS,
  PD_REVEAL_DURATION_MS,
} from '@party-game/shared';
import { TimerRing } from './TimerRing';
import { CharacterSprite } from '../motion/CharacterSprite';
import { useVhPx } from '../lib/layout';
import { isMuted } from '../lib/tension';
import { playBetray, playCooperate } from '../lib/sounds';

function betrayerCount(sub: PdSubroundResult): number {
  return sub.betrayerCount ?? sub.betrayerIds.length;
}

export function PrisonersDilemmaScreen({ room, offset }: { room: Room; offset: number }) {
  const chipSprite = useVhPx(40);
  const pd = room.game.pd;
  const phase = room.game.phase;

  useEffect(() => {
    if (isMuted() || !pd) return;
    const result = phase === 'pd_intermission' ? pd.first : phase === 'pd_reveal' ? pd.second : null;
    if (!result) return;
    if (betrayerCount(result) > 0) playBetray();
    else playCooperate();
  }, [phase]);

  if (!pd) return null;

  if (phase === 'pd_subround1' || phase === 'pd_subround2') {
    const chooserIds = new Set(pd.chooserIds);
    const progress = pd.totalPlayers > 0 ? (pd.choicesCount / pd.totalPlayers) * 100 : 0;
    return (
      <>
        <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
          Раунд {room.game.round} · Дилемма заключённого 🤝🔪
        </p>
        <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
          Подраунд {pd.subround} из 2
          {pd.subround === 2 && <span className="ml-4 text-red-400">выплаты ×1.5 🔥</span>}
        </h1>
        {pd.subround === 2 && pd.first && (
          <p className="tv-body font-semibold text-cream/80">
            В подраунде 1 предали: {betrayerCount(pd.first)} — ставки выше, месть или прощение?
          </p>
        )}
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={PD_CHOICE_DURATION_MS}
          size={180}
        />
        <div className="w-full max-w-xl text-center">
          <p className="tv-body mb-2 font-semibold text-cream/80">
            🤫 Выбирают тайно · {pd.choicesCount} из {pd.totalPlayers}
          </p>
          <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
            <div
              className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-[0.8vw]">
          {room.players.map((p) => (
            <div key={p.id} className="card flex items-center gap-2 px-[0.8vw] py-[0.6vh]">
              <span className={chooserIds.has(p.id) ? undefined : 'pulse-soft'}>
                <CharacterSprite color={p.color} anim="idle" size={chipSprite} />
              </span>
              <span className="tv-body max-w-32 truncate font-display font-bold">{p.name}</span>
              <span className="tv-note font-semibold text-cream/60">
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
          <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Обсуждение 🗣️
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={PD_INTERMISSION_DURATION_MS}
            size={100}
          />
        </div>
        <div className="card w-full max-w-3xl p-[2vh] text-center">
          <p className="tv-body font-display font-bold text-cream/70">Итог подраунда 1</p>
          <p className="tv-title mt-2 font-display font-black text-sunset">
            Предали: {betrayerCount(pd.first)} из {pd.totalPlayers}
          </p>
        </div>
        <p className="tv-body max-w-2xl text-center font-semibold text-cream/80">
          Обсудите вслух, не называя имён на табло — их нет. Каждый знает только свой выбор.
        </p>
        <p className="tv-body font-semibold text-cream/70">
          Дальше — подраунд 2, ставки выше. Месть или прощение? 🔥
        </p>
      </>
    );
  }

  if (phase === 'pd_reveal' && pd.first && pd.second) {
    return (
      <>
        <div className="flex items-center gap-8">
          <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Дилемма: итоги 💰
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={PD_REVEAL_DURATION_MS}
            size={100}
          />
        </div>
        <div className="card w-full max-w-3xl p-[2vh] text-center">
          <p className="tv-h2 font-display font-bold">
            Предали в подраунде 1: <span className="text-sunset">{betrayerCount(pd.first)}</span>
          </p>
          <p className="tv-h2 mt-3 font-display font-bold">
            Предали в подраунде 2 (×1.5):{' '}
            <span className="text-sunset">{betrayerCount(pd.second)}</span>
          </p>
        </div>
        <p className="tv-body font-semibold text-cream/70">
          Свои выплаты каждый смотрит на телефоне 📱
        </p>
      </>
    );
  }

  return null;
}
