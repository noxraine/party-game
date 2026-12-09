import { useEffect, useState } from 'react';
import { useVhPx } from '../lib/layout';

interface Props {
  endsAt: number | null;
  offset: number;
  durationMs: number;
  // px на 1080p; на 720p кольцо масштабируется по высоте экрана.
  size?: number;
}

export function TimerRing({ endsAt, offset, durationMs, size: sizeAt1080 = 220 }: Props) {
  const size = useVhPx(sizeAt1080);
  const [remaining, setRemaining] = useState(() =>
    endsAt !== null ? Math.max(0, endsAt - (Date.now() + offset)) : 0,
  );

  useEffect(() => {
    if (endsAt === null) {
      setRemaining(0);
      return;
    }
    let raf = 0;
    const tick = () => {
      setRemaining(Math.max(0, endsAt - (Date.now() + offset)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [endsAt, offset]);

  const strokeWidth = 14;
  const radius = (size - strokeWidth) / 2 - 6;
  const circumference = 2 * Math.PI * radius;
  const fraction = durationMs > 0 ? Math.min(1, remaining / durationMs) : 0;
  const seconds = Math.ceil(remaining / 1000);
  const urgent = seconds <= 10;

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#000"
          strokeWidth={strokeWidth + 6}
          opacity="0.5"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#1F1209"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={urgent ? '#E06F24' : '#FF8C42'}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - fraction)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className={`font-display font-black leading-none drop-shadow-[3px_3px_0_#000] ${
            urgent ? 'text-sunset-dark' : 'text-sunset'
          }`}
          style={{ fontSize: size * 0.32 }}
        >
          {seconds}
        </span>
        <span className="mt-1 text-xs font-bold uppercase tracking-widest text-cream/60">
          сек
        </span>
      </div>
    </div>
  );
}
