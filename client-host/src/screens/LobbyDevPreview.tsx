import { useEffect, useMemo, useState } from 'react';
import type { MatchDuration, Player, Room } from '@party-game/shared';
import { LOBBY_COUNTDOWN_MS, MAX_PLAYERS, PLAYER_COLORS } from '@party-game/shared';
import { useSpatialNav } from '../lib/spatialNav';
import { CountdownOverlay, LobbyScreen, PlayScreen } from './LobbyScreens';

const DEV_NAMES = [
  'Аня',
  'Кристофер',
  'Маша',
  'Владислав',
  'Гоша',
  'Александра',
  'Тимур',
  'Света',
  'Аркадий',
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
    connected: !(n >= 6 && i === 5),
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

// ?dev=lobby&n=<0..10>&step=play|room|countdown — настоящие компоненты без сокета.
export default function LobbyDevPreview() {
  const params = new URLSearchParams(window.location.search);
  const n = Math.min(MAX_PLAYERS, Math.max(0, Number(params.get('n') ?? 6) || 0));
  const step = params.get('step') ?? 'room';
  const room = useMemo(() => makeDevRoom(n), [n]);
  const [duration, setDuration] = useState<MatchDuration>(20);
  const [startsAt, setStartsAt] = useState(() => Date.now() + LOBBY_COUNTDOWN_MS);
  useSpatialNav({ resetKey: step });
  useEffect(() => {
    if (step !== 'countdown') return;
    const id = window.setInterval(
      () => setStartsAt(Date.now() + LOBBY_COUNTDOWN_MS),
      LOBBY_COUNTDOWN_MS + 1000,
    );
    return () => clearInterval(id);
  }, [step]);
  if (step === 'play') {
    return (
      <PlayScreen
        duration={duration}
        onSelectDuration={setDuration}
        onPlay={() => {}}
        creating={false}
        connected
      />
    );
  }
  return (
    <>
      <LobbyScreen room={room} onStart={() => {}} />
      {step === 'countdown' && <CountdownOverlay startsAt={startsAt} offset={0} />}
    </>
  );
}
