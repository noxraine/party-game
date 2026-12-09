import { useMemo } from 'react';
import type { Player, Room, SocialActionKind } from '@party-game/shared';
import { PLAYER_COLORS } from '@party-game/shared';
import { SocialActions } from './SocialActions';

const DEV_NAMES = ['Лёша', 'Аня', 'Кристофер', 'Маша', 'Владислав', 'Гоша'];

function makeDevRoom(insights: number, acted: boolean): Room {
  const now = Date.now();
  const players: Player[] = Array.from({ length: 6 }, (_, i) => ({
    id: `dev-${i + 1}`,
    name: DEV_NAMES[i],
    emoji: '',
    color: PLAYER_COLORS[i],
    score: 0,
    insights,
    artifact: null,
    connected: true,
    joinedAt: now + i,
  }));
  return {
    code: '4721',
    hostId: 'dev-host',
    duration: 20,
    players,
    createdAt: now,
    game: {
      phase: 'reveal',
      round: 2,
      timerEndsAt: now + 12_000,
      serverTime: now,
      focal: null,
      who: null,
      pd: null,
      fakeArtist: null,
      profit: null,
      auction: null,
      tragedy: null,
      social: {
        round: 2,
        actedIds: acted ? ['dev-1'] : [],
        scenes: null,
        queued: 0,
      },
    },
  };
}

// ?dev=social&step=target|action|confirm|done|poor — панель социальных
// действий без сокета (скриншоты 390×844). poor: банк 10 — оба действия недоступны.
export default function SocialDevPreview() {
  const step = new URLSearchParams(window.location.search).get('step') ?? 'target';
  const poor = step === 'poor';
  const room = useMemo(() => makeDevRoom(poor ? 10 : 60, step === 'done'), [poor, step]);
  const me = room.players[0];
  const initialTargetId = step === 'action' || step === 'confirm' ? 'dev-2' : undefined;
  const initialKind: SocialActionKind | undefined = step === 'confirm' ? 'push' : undefined;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-6 px-5 py-8">
      <SocialActions
        room={room}
        me={me}
        offset={0}
        onAct={async () => ({ ok: true })}
        initialTargetId={initialTargetId}
        initialKind={initialKind}
      />
    </main>
  );
}
