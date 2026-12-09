import { useMemo } from 'react';
import type { Player } from '@party-game/shared';
import { MAX_PLAYERS, PLAYER_COLORS } from '@party-game/shared';
import { PlayerGrid } from '../components/PlayerGrid';
import { InsightsCorner } from '../components/InsightsCorner';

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

function makeDevPlayers(n: number): Player[] {
  const now = Date.now();
  return Array.from({ length: n }, (_, i) => ({
    id: `dev-${i + 1}`,
    name: DEV_NAMES[i],
    emoji: '',
    color: PLAYER_COLORS[i],
    score: 0,
    insights: (n - i) * 7,
    artifact: null,
    connected: !(n >= 6 && i === 5),
    joinedAt: now + i,
  }));
}

// ?dev=grid&n=<2..10> — сетка игроков как в аукционе, без сокета.
export default function GridDevPreview() {
  const params = new URLSearchParams(window.location.search);
  const n = Math.min(MAX_PLAYERS, Math.max(2, Number(params.get('n') ?? 10) || 10));
  const players = useMemo(() => makeDevPlayers(n), [n]);
  const bidderIds = new Set(players.filter((_, i) => i % 2 === 0).map((p) => p.id));
  return (
    <main className="sunset-bg relative z-0 mx-auto flex min-h-screen w-full max-w-[min(1400px,calc(100vw_-_360px))] flex-col items-center justify-center gap-[1.8vh] px-[1vw] py-[3vh]">
      <InsightsCorner players={players} />
      <p className="tv-label font-display font-bold uppercase tracking-widest text-grass-light">
        dev=grid · n={n} · Акт 2 · Аукцион всех платящих 💰
      </p>
      <h1 className="tv-h2 max-w-4xl text-center font-display font-black text-sunset drop-shadow-[4px_4px_0_#000]">
        Кто рискнет всем ради тайного преимущества?
      </h1>
      <PlayerGrid
        players={players}
        pulse={(p) => p.connected && !bidderIds.has(p.id)}
        renderStatus={(p) =>
          !p.connected ? (
            <span className="tv-note font-semibold text-cream/40">отключился</span>
          ) : bidderIds.has(p.id) ? (
            <span className="tv-note font-bold text-grass-light">🤐 ставка сделана</span>
          ) : (
            <span className="tv-note font-semibold text-sunset-light">
              думает<span className="dot">.</span>
              <span className="dot">.</span>
              <span className="dot">.</span>
            </span>
          )
        }
      />
      <p className="tv-body font-semibold text-cream/70">
        🔥 Ставки сгорают при любом исходе · Победитель получает запечатанный бокс 📦
      </p>
    </main>
  );
}
