import { useMemo } from 'react';
import type { Player, Room } from '@party-game/shared';
import { MAX_PLAYERS, MIN_PLAYERS, PLAYER_COLORS } from '@party-game/shared';
import { JoinScreen } from './JoinScreen';
import { ColorPicker } from './ColorPicker';
import { LobbyScreen } from './LobbyScreen';
import { LateScreen } from './LateScreen';

const DEV_NAMES = [
  'Лёша',
  'Аня',
  'Кристофер',
  'Маша',
  'Владислав',
  'Гоша',
  'Александра',
  'Тимур',
  'Света',
  'Полина',
];

function makeDevRoom(n: number): Room {
  const now = Date.now();
  const players: Player[] = Array.from({ length: n }, (_, i) => ({
    id: `dev-${i + 1}`,
    name: DEV_NAMES[i],
    emoji: '',
    color: PLAYER_COLORS[i],
    score: 0,
    insights: 0,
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
    countdown: true,
    game: {
      phase: 'lobby',
      round: 0,
      timerEndsAt: null,
      serverTime: now,
      startsAt: null,
      focal: null,
      who: null,
      pd: null,
      fakeArtist: null,
      profit: null,
      auction: null,
      tragedy: null,
    },
  };
}

// ?dev=join&step=name|color|ingame|late&vip=1&n=<2..10> — лобби без сокета
// (скриншоты 390×844). vip=1: я первый вошедший (VIP), иначе я второй.
export default function LobbyDevPreview() {
  const params = new URLSearchParams(window.location.search);
  const n = Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, Number(params.get('n') ?? 4) || MIN_PLAYERS));
  const step = params.get('step') ?? 'name';
  const iAmVip = params.get('vip') === '1';
  const room = useMemo(() => makeDevRoom(n), [n]);
  const me = room.players[iAmVip ? 0 : 1];

  let screen;
  if (step === 'color') {
    screen = (
      <ColorPicker room={room} me={me} onPick={async () => ({ ok: true })} onDone={() => {}} />
    );
  } else if (step === 'ingame') {
    screen = (
      <LobbyScreen
        room={room}
        me={me}
        offset={0}
        startError={null}
        onStart={() => {}}
        onChangeColor={() => {}}
        onLeave={() => {}}
      />
    );
  } else if (step === 'late') {
    screen = <LateScreen onBack={() => {}} />;
  } else {
    screen = <JoinScreen qrCode="4721" error={null} busy={false} onJoin={() => {}} />;
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-6 px-5 py-8">
      {screen}
    </main>
  );
}