import { useEffect, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Player, PlayerColor } from '@party-game/shared';
import { PLAYER_COLORS } from '@party-game/shared';
import type { PlayerColorName } from '../../motion/sprites';

// Телефонный neo-brutalism: обводка 3 px, жёсткая тень 4 px, радиус 8–12 px,
// плоские цвета. Градиент — только небо заката в шапке (palette.json themes.sunset.sky).
export const GOLOS_FONT = "'Golos Text', 'Manrope', system-ui, sans-serif";

export const LOBBY_PANEL = {
  border: '3px solid #000',
  borderRadius: 12,
  boxShadow: '4px 4px 0 0 #000',
} as const;

type Shape =
  | 'circle'
  | 'square'
  | 'drop'
  | 'diamond'
  | 'hexagon'
  | 'oval'
  | 'semicircle'
  | 'star'
  | 'triangle'
  | 'cross';

// docs/art/palette.json players[]: hex + уникальная форма, порядок = PLAYER_COLORS.
export const PLAYER_META: Record<PlayerColorName, { hex: string; shape: Shape }> = {
  pink: { hex: '#FF90E8', shape: 'circle' },
  yellow: { hex: '#FFC900', shape: 'square' },
  teal: { hex: '#23A094', shape: 'drop' },
  tomato: { hex: '#DC341E', shape: 'diamond' },
  lime: { hex: '#F1F333', shape: 'hexagon' },
  periwinkle: { hex: '#90A8ED', shape: 'oval' },
  orange: { hex: '#FF7A00', shape: 'semicircle' },
  violet: { hex: '#6C4CFF', shape: 'star' },
  green: { hex: '#3DDC84', shape: 'triangle' },
  snow: { hex: '#F4F4F0', shape: 'cross' },
};

export function colorNumber(color: PlayerColor): number {
  return PLAYER_COLORS.indexOf(color) + 1;
}

export function ShapeIcon({
  shape,
  size,
  fill = 'currentColor',
}: {
  shape: Shape;
  size: number;
  fill?: string;
}) {
  const common = {
    fill,
    stroke: '#000',
    strokeWidth: 8,
    strokeLinejoin: 'round' as const,
  };
  return (
    <svg viewBox="0 0 120 120" style={{ width: size, height: size }} aria-hidden>
      {shape === 'circle' && <circle {...common} cx="60" cy="60" r="40" />}
      {shape === 'square' && <rect {...common} x="26" y="26" width="68" height="68" rx="8" />}
      {shape === 'drop' && (
        <path {...common} d="M60 20 C60 20 94 60 94 80 A34 34 0 0 1 26 80 C26 60 60 20 60 20 Z" />
      )}
      {shape === 'diamond' && <polygon {...common} points="60,18 102,60 60,102 18,60" />}
      {shape === 'hexagon' && <polygon {...common} points="60,18 96,39 96,81 60,102 24,81 24,39" />}
      {shape === 'oval' && <ellipse {...common} cx="60" cy="60" rx="42" ry="30" />}
      {shape === 'semicircle' && <path {...common} d="M20 86 A40 40 0 0 1 100 86 Z" />}
      {shape === 'star' && (
        <polygon
          {...common}
          points="60,18 71.8,45.8 101.8,48.4 79,68.2 85.9,97.6 60,82 34.1,97.6 41,68.2 18.2,48.4 48.2,45.8"
        />
      )}
      {shape === 'triangle' && <polygon {...common} points="60,20 100,96 20,96" />}
      {shape === 'cross' && (
        <path {...common} d="M44 20 H76 V44 H100 V76 H76 V100 H44 V76 H20 V44 H44 Z" />
      )}
    </svg>
  );
}

// Шапка с небом заката (единственный разрешённый градиент) и жёлтой плашкой ГУРТ.
export function SkyHeader() {
  return (
    <div
      className="flex w-full items-center justify-center overflow-hidden"
      style={{
        ...LOBBY_PANEL,
        height: 88,
        background:
          'linear-gradient(to bottom, #4B2A8A 0%, #D6336C 35%, #FF7A00 68%, #FFC900 100%)',
      }}
      aria-hidden
    >
      <span
        className="rotate-[-2deg] bg-[#FFC900] px-4 font-display text-3xl font-black text-black"
        style={{ border: '3px solid #000', borderRadius: 8, boxShadow: '4px 4px 0 0 #000' }}
      >
        ГУРТ
      </span>
    </div>
  );
}

// Плашка игрока: значок формы + номер + имя, белая с чёрной обводкой.
export function PlayerPlate({ player, compact }: { player: Player; compact?: boolean }) {
  const meta = PLAYER_META[player.color];
  return (
    <span
      className={`inline-flex max-w-full items-center gap-2 bg-white font-display font-bold text-black ${
        compact ? 'px-2 py-1 text-base' : 'px-3 py-1.5 text-lg'
      }`}
      style={{ border: '3px solid #000', borderRadius: 8 }}
    >
      <span style={{ color: meta.hex }} className="shrink-0">
        <ShapeIcon shape={meta.shape} size={compact ? 20 : 24} />
      </span>
      <span className="tabular-nums">{colorNumber(player.color)}</span>
      <span aria-hidden>·</span>
      <span className="truncate">{player.name}</span>
    </span>
  );
}

type LobbyButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'pink' | 'cream';
  children: ReactNode;
};

export function LobbyButton({ tone = 'pink', children, ...rest }: LobbyButtonProps) {
  return (
    <button
      {...rest}
      className={`w-full rounded-xl border-3 border-black px-5 py-4 font-display text-xl font-bold text-black shadow-chunky transition-transform duration-100 active:translate-x-1 active:translate-y-1 active:shadow-none disabled:pointer-events-none disabled:opacity-60 ${
        tone === 'pink' ? 'bg-[#FF90E8]' : 'bg-[#FFF1D6]'
      } ${rest.className ?? ''}`}
    >
      {children}
    </button>
  );
}

// Локальный тикер без сокета (dev-превью рендерит лобби без подключения).
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}