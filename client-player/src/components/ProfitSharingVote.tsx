import type { Room } from '@party-game/shared';
import { haptic } from '../lib/haptics';
import { useRemainingMs } from '../lib/time';
import { TactileButton } from './TactileButton';
import { CubeAvatar } from '../motion/CubeAvatar';

function ProposalList({ room }: { room: Room }) {
  const profit = room.game.profit;
  if (!profit?.proposal) return null;
  return (
    <div className="flex w-full flex-col gap-2">
      {profit.proposal.map((share) => {
        const p = room.players.find((pl) => pl.id === share.playerId);
        if (!p) return null;
        return (
          <div
            key={share.playerId}
            className="flex items-center justify-between rounded-2xl border-3 border-black bg-wood-light px-4 py-2 font-bold"
          >
            <span className="flex min-w-0 items-center gap-2">
              <CubeAvatar color={p.color} size={28} className="shrink-0" />
              <span className="truncate">{p.name}</span>
            </span>
            <span className="ml-3 shrink-0 font-display text-xl text-sunset">
              {share.amount} ✨
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ProfitProposalWait({ room }: { room: Room }) {
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          📜
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">
          Предложение на телевизоре!
        </h1>
        <p className="mt-2 font-semibold text-cream/80">
          Изучи распределение — скоро тайное голосование 🗳️
        </p>
      </div>
      <ProposalList room={room} />
    </>
  );
}

export function ProfitSharingVote({
  room,
  offset,
  onVote,
}: {
  room: Room;
  offset: number;
  onVote: (accept: boolean) => void;
}) {
  const profit = room.game.profit;
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);
  const seconds = Math.ceil(remaining / 1000);
  if (!profit?.proposal) return null;
  return (
    <>
      <p className="font-display text-sm font-bold uppercase tracking-widest text-grass-light">
        Раунд {room.game.round} · Дележ прибыли 💰
      </p>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-4 text-center">
        <h1 className="font-display text-lg font-bold leading-snug">
          Принимаешь предложение диктатора? 🎩
        </h1>
        <p
          className={`mt-2 font-display text-4xl font-black ${
            seconds <= 5 ? 'text-sunset-dark' : 'text-sunset'
          }`}
        >
          {seconds} ⏳
        </p>
      </div>
      <ProposalList room={room} />
      <div className="flex w-full gap-3">
        <TactileButton variant="grass" className="flex-1" onClick={() => onVote(true)}>
          Принять ✅
        </TactileButton>
        <button
          className="btn flex-1 bg-gradient-to-b from-red-400 to-red-600 px-6 py-4 text-xl text-cream"
          onClick={() => {
            haptic(30);
            onVote(false);
          }}
        >
          Отклонить 🔥
        </button>
      </div>
      <p className="text-center text-sm font-semibold text-cream/50">
        Голос тайный. Отклонят — все {profit.pool} Инсайтов сгорят 🔥
      </p>
    </>
  );
}

export function ProfitVoteWaiting({ room, myVote }: { room: Room; myVote: boolean }) {
  const profit = room.game.profit;
  return (
    <>
      <div className="card w-full bg-gradient-to-b from-wood-light to-wood p-6 text-center">
        <span className="floaty inline-block text-6xl" aria-hidden>
          🗳️
        </span>
        <h1 className="mt-3 font-display text-2xl font-black text-sunset">Голос принят!</h1>
        <p className="mt-2 font-semibold text-cream/80">
          Твой выбор:{' '}
          <span className={myVote ? 'text-grass-light' : 'text-red-400'}>
            {myVote ? 'Принять ✅' : 'Отклонить 🔥'}
          </span>
        </p>
      </div>
      <p className="text-center text-lg font-semibold text-cream/80">
        Ждём остальных
        <span className="dot">.</span>
        <span className="dot">.</span>
        <span className="dot">.</span>
      </p>
      {profit && (
        <p className="font-display text-xl font-bold text-grass-light">
          🗳️ {profit.votesCount} из {profit.totalPlayers} проголосовали
        </p>
      )}
    </>
  );
}

export function ProfitResult({ room, meId }: { room: Room; meId: string }) {
  const profit = room.game.profit;
  const me = room.players.find((p) => p.id === meId);
  if (!profit || profit.accepted === null || !me) return null;
  const dictator = room.players.find((p) => p.id === profit.dictatorId) ?? null;
  const iAmDictator = meId === profit.dictatorId;
  return (
    <>
      <h1
        className={`text-center font-display text-3xl font-black drop-shadow-[3px_3px_0_#000] ${
          profit.accepted ? 'text-grass-light' : 'text-red-400'
        }`}
      >
        {profit.accepted ? 'Предложение принято! ✅' : 'Всё сгорело! 🔥'}
      </h1>
      <div
        className={`card w-full p-6 text-center ${
          profit.accepted ? 'bg-grass-dark/50' : 'bg-red-950/40'
        }`}
      >
        {dictator && (
          <p className="font-semibold text-cream/80">
            Диктатор:{' '}
            <CubeAvatar color={dictator.color} size={28} className="inline-block align-middle" />{' '}
            <span className="font-display font-bold text-sunset-light">{dictator.name}</span>
            {iAmDictator && ' (ты)'}
          </p>
        )}
        <p className="mt-2 font-display text-5xl font-black text-sunset">
          {me.score > 0 ? `+${me.score}` : me.score} ✨
        </p>
        <p className="mt-2 font-semibold text-cream/80">
          {profit.accepted
            ? 'Инсайты распределены по предложению'
            : profit.proposal
              ? 'Большинство против — никто ничего не получил'
              : 'Диктатор не успел распределить — пул сгорел'}
        </p>
        <p className="mt-2 font-display text-lg font-bold text-grass-light">
          Всего: {me.insights} Инсайтов
        </p>
      </div>
      {profit.proposal && <ProposalList room={room} />}
      <p className="text-center font-display text-lg font-bold text-cream/70">
        ✅ {profit.acceptCount ?? 0} · 🔥 {profit.rejectCount ?? 0}
      </p>
    </>
  );
}