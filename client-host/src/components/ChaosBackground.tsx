import { useMemo } from 'react';
import type { CSSProperties } from 'react';

function PizzaSlice() {
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full">
      <path d="M12,24 L88,24 L50,94 Z" fill="#FFA868" stroke="#000" strokeWidth="5" strokeLinejoin="round" />
      <path d="M8,24 Q50,4 92,24 L86,32 Q50,16 14,32 Z" fill="#E06F24" stroke="#000" strokeWidth="5" strokeLinejoin="round" />
      <circle cx="42" cy="44" r="7" fill="#E06F24" stroke="#000" strokeWidth="3" />
      <circle cx="60" cy="58" r="6" fill="#E06F24" stroke="#000" strokeWidth="3" />
      <circle cx="48" cy="72" r="5" fill="#E06F24" stroke="#000" strokeWidth="3" />
    </svg>
  );
}

function Unicorn() {
  return (
    <svg viewBox="0 0 220 170" className="h-full w-full">
      <polygon points="172,8 158,42 186,42" fill="#FF8C42" stroke="#000" strokeWidth="5" strokeLinejoin="round" />
      <circle cx="172" cy="62" r="30" fill="#FFF3E0" stroke="#000" strokeWidth="6" />
      <circle cx="182" cy="58" r="4" fill="#000" />
      <path d="M150,40 Q140,58 150,78" fill="none" stroke="#6B8E23" strokeWidth="9" strokeLinecap="round" />
      <ellipse cx="100" cy="105" rx="72" ry="44" fill="#FFF3E0" stroke="#000" strokeWidth="6" />
      <path d="M30,96 Q10,86 16,66" fill="none" stroke="#FF8C42" strokeWidth="9" strokeLinecap="round" />
      <rect x="48" y="140" width="16" height="24" rx="7" fill="#FFF3E0" stroke="#000" strokeWidth="5" />
      <rect x="86" y="144" width="16" height="22" rx="7" fill="#FFF3E0" stroke="#000" strokeWidth="5" />
      <rect x="124" y="144" width="16" height="22" rx="7" fill="#FFF3E0" stroke="#000" strokeWidth="5" />
      <path d="M40,105 Q100,124 160,105" fill="none" stroke="#000" strokeWidth="3" strokeDasharray="7 6" opacity="0.5" />
    </svg>
  );
}

function SmokeMachine() {
  return (
    <svg viewBox="0 0 170 130" className="h-full w-full">
      <circle className="smoke-puff" cx="138" cy="48" r="12" fill="#FFF3E0" opacity="0.5" />
      <circle className="smoke-puff" cx="152" cy="34" r="9" fill="#FFF3E0" opacity="0.45" style={{ animationDelay: '1s' }} />
      <circle className="smoke-puff" cx="130" cy="22" r="14" fill="#FFF3E0" opacity="0.4" style={{ animationDelay: '2s' }} />
      <rect x="122" y="58" width="26" height="18" rx="5" fill="#3E2817" stroke="#000" strokeWidth="5" />
      <rect x="18" y="74" width="130" height="42" rx="9" fill="#1F1209" stroke="#000" strokeWidth="6" />
      <circle cx="42" cy="95" r="7" fill="#6B8E23" stroke="#000" strokeWidth="3" />
      <rect x="62" y="88" width="44" height="12" rx="6" fill="#3E2817" stroke="#000" strokeWidth="3" />
    </svg>
  );
}

export function ChaosBackground() {
  const pizzas = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => ({
        left: 4 + ((i * 37 + 13) % 88),
        top: 8 + ((i * 53 + 29) % 78),
        size: 56 + ((i * 29) % 52),
        rot: ((i * 47) % 360) - 180,
        delay: (i % 5) * 0.9,
        duration: 5.5 + (i % 4),
      })),
    [],
  );

  return (
    <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden>
      {pizzas.map((p, i) => (
        <div
          key={i}
          className="chaos-float absolute opacity-80"
          style={
            {
              left: `${p.left}%`,
              top: `${p.top}%`,
              width: p.size,
              height: p.size,
              '--rot': `${p.rot}deg`,
              animationDelay: `${p.delay}s`,
              animationDuration: `${p.duration}s`,
            } as CSSProperties
          }
        >
          <PizzaSlice />
        </div>
      ))}
      <div
        className="chaos-float absolute right-[6%] top-[12%] w-64 opacity-90"
        style={{ '--rot': '-6deg', animationDuration: '7s' } as CSSProperties}
      >
        <Unicorn />
      </div>
      <div
        className="chaos-float absolute left-[10%] top-[58%] w-40 opacity-80"
        style={{ '--rot': '8deg', animationDelay: '1.4s', animationDuration: '8s' } as CSSProperties}
      >
        <Unicorn />
      </div>
      <div
        className="chaos-float absolute bottom-[4%] right-[16%] w-48 opacity-90"
        style={{ '--rot': '0deg', animationDelay: '0.6s', animationDuration: '6.5s' } as CSSProperties}
      >
        <SmokeMachine />
      </div>
    </div>
  );
}
