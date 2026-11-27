import type { CSSProperties } from 'react';

const BURSTS = [
  { x: 150, y: 110, color: '#FF8C42', delay: 0 },
  { x: 650, y: 80, color: '#87A83E', delay: 0.8 },
  { x: 420, y: 160, color: '#FFF3E0', delay: 1.6 },
];

const RAYS = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2;
  return { dx: Math.cos(angle) * 70, dy: Math.sin(angle) * 70 };
});

export function Fireworks() {
  return (
    <svg
      viewBox="0 0 800 260"
      className="pointer-events-none absolute inset-x-0 top-8 h-64 w-full"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
    >
      {BURSTS.map((burst, bi) => (
        <g key={bi}>
          {RAYS.map((ray, ri) => (
            <circle
              key={ri}
              className="spark"
              cx={burst.x}
              cy={burst.y}
              r="5"
              fill={burst.color}
              stroke="#000"
              strokeWidth="1.5"
              style={
                {
                  '--dx': `${ray.dx}px`,
                  '--dy': `${ray.dy}px`,
                  animationDelay: `${burst.delay + (ri % 3) * 0.05}s`,
                } as CSSProperties
              }
            />
          ))}
        </g>
      ))}
    </svg>
  );
}
