// ?dev=social — цикл трёх сцен (drink, push, mutual_push) на фейковой комнате.
// &scene=drink|push|mutual&t=<мс> — заморозка сцены на моменте t для скриншотов.
import { useMemo } from 'react';
import type { Player, SocialScene } from '@party-game/shared';
import { PLAYER_COLORS } from '@party-game/shared';
import PoolScene from './PoolScene';

const DEV_NAMES = ['Аня', 'Борис', 'Вера', 'Гоша', 'Дина', 'Егор'];

function makePlayers(): Player[] {
  const now = Date.now();
  return DEV_NAMES.map((name, i) => ({
    id: `dev-${i + 1}`,
    name,
    emoji: '',
    color: PLAYER_COLORS[i],
    score: 0,
    insights: 10,
    artifact: null,
    connected: true,
    joinedAt: now + i,
  }));
}

const CYCLE_SCENES: SocialScene[] = [
  { id: 'dev-drink', kind: 'drink', actorId: 'dev-1', targetId: 'dev-3' },
  { id: 'dev-push', kind: 'push', actorId: 'dev-4', targetId: 'dev-5' },
  { id: 'dev-mutual', kind: 'mutual_push', actorId: 'dev-2', targetId: 'dev-6' },
];

export default function SocialDevPreview() {
  const params = new URLSearchParams(window.location.search);
  const sceneParam = params.get('scene');
  const freezeMs = sceneParam !== null ? Number(params.get('t') ?? 1500) || 0 : null;
  const players = useMemo(makePlayers, []);
  const scenes = useMemo<SocialScene[]>(() => {
    if (sceneParam === 'drink') return [CYCLE_SCENES[0]];
    if (sceneParam === 'push') return [CYCLE_SCENES[1]];
    if (sceneParam === 'mutual') return [CYCLE_SCENES[2]];
    return CYCLE_SCENES;
  }, [sceneParam]);
  const phaseStartAt = useMemo(() => Date.now(), []);
  return (
    <PoolScene
      players={players}
      scenes={scenes}
      phaseStartAt={phaseStartAt}
      offset={0}
      loop={freezeMs === null}
      freezeMs={freezeMs}
    />
  );
}
