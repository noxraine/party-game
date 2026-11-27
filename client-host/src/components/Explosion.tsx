import type { CSSProperties } from 'react';

const COLORS = ['#FF8C42', '#FFA868', '#E06F24', '#FFF3E0', '#6B8E23'];

const SHARDS = Array.from({ length: 28 }, (_, i) => {
  const angle = (i / 28) * Math.PI * 2;
  const distance = 110 + ((i * 53) % 140);
  return {
    dx: Math.cos(angle) * distance,
    dy: Math.sin(angle) * distance,
    r: 4 + ((i * 7) % 9),
    color: COLORS[i % COLORS.length],
    delay: (i % 7) * 0.12,
  };
});

export function Explosion() {
  return (
    <svg
      viewBox="0 0 400 400"
      className="pointer-events-none absolute left-1/2 top-1/2 h-[36rem] w-[36rem] -translate-x-1/2 -translate-y-1/2"
      aria-hidden
    >
      <circle className="flash" cx="200" cy="200" r="90" fill="#FFA868" />
      {SHARDS.map((s, i) => (
        <circle
          key={i}
          className="shard"
          cx="200"
          cy="200"
          r={s.r}
          fill={s.color}
          stroke="#000"
          strokeWidth="2"
          style={
            {
              '--dx': `${s.dx}px`,
              '--dy': `${s.dy}px`,
              animationDelay: `${s.delay}s`,
            } as CSSProperties
          }
        />
      ))}
    </svg>
  );
}
