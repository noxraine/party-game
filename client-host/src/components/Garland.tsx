const BULBS: Array<[number, number]> = [
  [90, 46],
  [180, 60],
  [270, 69],
  [360, 71],
  [450, 66],
  [540, 56],
  [690, 29],
  [780, 18],
  [870, 12],
  [960, 11],
  [1050, 14],
  [1140, 22],
];

const COLORS = ['#FF8C42', '#87A83E', '#FFF3E0', '#FFA868'];

export function Garland() {
  return (
    <svg
      viewBox="0 0 1200 110"
      className="pointer-events-none absolute inset-x-0 top-0 h-24 w-full"
      preserveAspectRatio="none"
      aria-hidden
    >
      <path
        d="M0,25 Q300,105 600,45 Q900,-15 1200,30"
        fill="none"
        stroke="#000"
        strokeWidth="4"
      />
      {BULBS.map(([x, y], i) => (
        <g key={i} className="bulb" style={{ animationDelay: `${(i % 5) * 0.5}s` }}>
          <line x1={x} y1={y} x2={x} y2={y + 14} stroke="#000" strokeWidth="3" />
          <circle cx={x} cy={y + 24} r="14" fill={COLORS[i % COLORS.length]} opacity="0.25" />
          <circle
            cx={x}
            cy={y + 24}
            r="9"
            fill={COLORS[i % COLORS.length]}
            stroke="#000"
            strokeWidth="3"
          />
        </g>
      ))}
    </svg>
  );
}
