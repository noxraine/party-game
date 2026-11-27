export function Cauldron({ fill }: { fill: number }) {
  const level = Math.max(0, Math.min(1, fill));
  return (
    <svg viewBox="0 0 220 190" className="w-72 max-w-full" aria-hidden>
      <defs>
        <clipPath id="cauldron-inside">
          <path d="M42,58 Q42,148 110,148 Q178,148 178,58 Z" />
        </clipPath>
        <linearGradient id="brew" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFA868" />
          <stop offset="60%" stopColor="#FF8C42" />
          <stop offset="100%" stopColor="#6B8E23" />
        </linearGradient>
      </defs>
      <ellipse cx="110" cy="172" rx="82" ry="10" fill="#000" opacity="0.35" />
      <path
        d="M30,52 Q30,162 110,162 Q190,162 190,52 Z"
        fill="#1F1209"
        stroke="#000"
        strokeWidth="6"
      />
      <g clipPath="url(#cauldron-inside)">
        <rect
          x="30"
          y="148"
          width="160"
          height="120"
          fill="url(#brew)"
          style={{
            transform: `translateY(${-level * 92}px)`,
            transition: 'transform 0.7s ease',
          }}
        />
        <circle className="bubble" cx="80" cy="140" r="6" fill="#FFF3E0" opacity="0.7" />
        <circle className="bubble" cx="120" cy="145" r="4" fill="#FFF3E0" opacity="0.6" style={{ animationDelay: '0.7s' }} />
        <circle className="bubble" cx="145" cy="138" r="5" fill="#FFF3E0" opacity="0.7" style={{ animationDelay: '1.3s' }} />
      </g>
      <ellipse cx="110" cy="52" rx="80" ry="14" fill="#3E2817" stroke="#000" strokeWidth="6" />
      <rect x="42" y="160" width="14" height="16" rx="4" fill="#000" />
      <rect x="164" y="160" width="14" height="16" rx="4" fill="#000" />
    </svg>
  );
}
