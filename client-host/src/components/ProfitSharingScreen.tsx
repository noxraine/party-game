import { useEffect } from 'react';
import type { Room } from '@party-game/shared';
import {
  PROFIT_DICTATE_DURATION_MS,
  PROFIT_POOL,
  PROFIT_PROPOSAL_DURATION_MS,
  PROFIT_RESULTS_DURATION_MS,
  PROFIT_VOTE_DURATION_MS,
} from '@party-game/shared';
import { TimerRing } from './TimerRing';
import { CharacterSprite } from '../motion/CharacterSprite';
import { useVhPx, vh } from '../lib/layout';
import { playBetray, playCooperate } from '../lib/sounds';

function DistributionChart({
  room,
  variant,
}: {
  room: Room;
  variant: 'neutral' | 'accepted' | 'rejected';
}) {
  const n = room.game.profit?.proposal?.length ?? 0;
  const sprite = useVhPx(n > 8 ? 64 : n > 6 ? 80 : 96);
  const profit = room.game.profit;
  if (!profit?.proposal) return null;
  const barClass =
    variant === 'accepted'
      ? 'bg-gradient-to-t from-grass-dark to-grass-light'
      : variant === 'rejected'
        ? 'bg-gradient-to-t from-red-800 to-red-400'
        : 'bg-gradient-to-t from-sunset-dark to-sunset-light';
  return (
    <div
      className={`card w-full px-[1.5vw] py-[1.5vh] ${
        variant === 'accepted' ? 'coop-glow' : variant === 'rejected' ? 'betray-flash' : ''
      }`}
    >
      <div className="flex items-end justify-center gap-[0.8vw]">
        {profit.proposal.map((share, i) => {
          const p = room.players.find((pl) => pl.id === share.playerId);
          if (!p) return null;
          return (
            <div
              key={share.playerId}
              className="flex min-w-0 flex-1 flex-col items-center gap-[0.5vh]"
            >
              <span className="tv-h2 font-display font-black text-sunset">
                {variant === 'accepted' ? `+${share.amount}` : share.amount} ✨
              </span>
              <div className="flex w-full items-end" style={{ height: vh(160) }}>
                <div
                  className={`rise w-full rounded-t-2xl border-3 border-black ${barClass}`}
                  style={{
                    height: `${Math.max(2, (share.amount / PROFIT_POOL) * 100)}%`,
                    animationDelay: `${i * 130}ms`,
                  }}
                />
              </div>
              <CharacterSprite color={p.color} anim="idle" size={sprite} />
              <span
                className="max-w-full truncate font-display font-bold"
                style={{ fontSize: `clamp(14px, ${vh(18)}, 20px)` }}
              >
                {p.name}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ProfitSharingScreen({ room, offset }: { room: Room; offset: number }) {
  const chipSprite = useVhPx(40);
  const dictatorSprite = useVhPx(90);
  const profit = room.game.profit;
  const accepted = profit?.accepted ?? null;

  useEffect(() => {
    if (room.game.phase !== 'profit_results' || accepted === null) return;
    if (accepted) playCooperate();
    else playBetray();
  }, [room.game.phase, accepted]);

  if (!profit) return null;
  const phase = room.game.phase;

  if (phase === 'profit_dictator') {
    return (
      <>
        <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
          Раунд {room.game.round} · Дележ прибыли 💰
        </p>
        <div className="card max-w-4xl bg-gradient-to-b from-wood-light to-wood px-[2.5vw] py-[2vh] text-center">
          <span className="pulse-soft text-6xl" aria-hidden>
            👑
          </span>
          <h1 className="tv-h2 mt-2 font-display font-black text-cream">
            Диктатор распределяет {PROFIT_POOL} Инсайтов…
          </h1>
          <p className="tv-body mt-2 font-semibold text-cream/70">
            Один из игроков делит пул между всеми. Кто именно — секрет 🎩
          </p>
        </div>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={PROFIT_DICTATE_DURATION_MS}
          size={170}
        />
        <div className="flex flex-wrap justify-center gap-[0.8vw]">
          {room.players.map((p) => (
            <div key={p.id} className="card flex items-center gap-2 px-[0.8vw] py-[0.6vh]">
              <span className="pulse-soft">
                <CharacterSprite color={p.color} anim="idle" size={chipSprite} />
              </span>
              <span className="tv-body max-w-32 truncate font-display font-bold">{p.name}</span>
              <span className="tv-note font-semibold text-cream/60">
                {p.connected ? 'ждёт…' : 'отключился'}
              </span>
            </div>
          ))}
        </div>
      </>
    );
  }

  if (phase === 'profit_proposal') {
    return (
      <>
        <div className="flex items-center gap-8">
          <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Предложение диктатора 📜
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={PROFIT_PROPOSAL_DURATION_MS}
            size={110}
          />
        </div>
        <DistributionChart room={room} variant="neutral" />
        <p className="tv-body font-semibold text-cream/70">
          Диктатор анонимен 🎩 · Сейчас все будут голосовать за или против
        </p>
      </>
    );
  }

  if (phase === 'profit_voting') {
    const progress = profit.totalPlayers > 0 ? (profit.votesCount / profit.totalPlayers) * 100 : 0;
    return (
      <>
        <div className="flex items-center gap-8">
          <h1 className="tv-h1 font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
            Принять или отклонить? 🗳️
          </h1>
          <TimerRing
            endsAt={room.game.timerEndsAt}
            offset={offset}
            durationMs={PROFIT_VOTE_DURATION_MS}
            size={110}
          />
        </div>
        <DistributionChart room={room} variant="neutral" />
        <div className="w-full max-w-xl text-center">
          <p className="tv-body mb-2 font-semibold text-cream/80">
            📱 Голосуйте тайно на телефонах · {profit.votesCount} из {profit.totalPlayers}
          </p>
          <div className="h-4 overflow-hidden rounded-full border-3 border-black bg-wood-dark">
            <div
              className="h-full bg-gradient-to-r from-grass to-grass-light transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
        <p className="tv-body font-semibold text-cream/70">
          Отклонят — все {PROFIT_POOL} Инсайтов сгорят 🔥
        </p>
      </>
    );
  }

  const dictator = room.players.find((p) => p.id === profit.dictatorId) ?? null;
  return (
    <>
      <div className="flex items-center gap-8">
        <h1
          className={`tv-h1 font-display font-black drop-shadow-[4px_4px_0_#000] ${
            accepted ? 'text-grass-light' : 'text-red-400'
          }`}
        >
          {accepted
            ? 'Предложение принято! ✅'
            : profit.proposal
              ? 'Предложение отклонено! 🔥'
              : 'Диктатор не успел… 🔥'}
        </h1>
        <TimerRing
          endsAt={room.game.timerEndsAt}
          offset={offset}
          durationMs={PROFIT_RESULTS_DURATION_MS}
          size={110}
        />
      </div>
      {profit.proposal ? (
        <DistributionChart room={room} variant={accepted ? 'accepted' : 'rejected'} />
      ) : (
        <div className="card betray-flash bg-red-950/40 px-[2.5vw] py-[2vh] text-center">
          <span className="pulse-soft text-7xl" aria-hidden>
            🔥
          </span>
          <p className="tv-h2 mt-2 font-display font-black text-red-400">
            Все {PROFIT_POOL} Инсайтов сгорели!
          </p>
        </div>
      )}
      {!accepted && profit.proposal && (
        <p className="tv-h2 font-display font-black text-red-400">
          🔥 Все {PROFIT_POOL} Инсайтов сгорели — никто ничего не получил
        </p>
      )}
      {dictator && (
        <div className="card rise spotlight flex items-center gap-[1vw] px-[1.5vw] py-[0.8vh] text-center">
          <CharacterSprite color={dictator.color} anim="idle" size={dictatorSprite} />
          <div className="min-w-0">
            <p className="tv-h2 truncate font-display font-black text-sunset">{dictator.name}</p>
            <p className="tv-note font-semibold text-cream/80">был диктатором 👑</p>
          </div>
        </div>
      )}
      <p className="tv-h2 font-display font-bold text-cream/80">
        ✅ За: {profit.acceptCount ?? 0} · 🔥 Против: {profit.rejectCount ?? 0}
      </p>
    </>
  );
}