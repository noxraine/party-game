import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import type { MatchDuration, Player, Room } from '@party-game/shared';
import { MAX_PLAYERS, MIN_PLAYERS, PLAYER_COLORS, getVipId } from '@party-game/shared';
import { CharacterSprite } from '../motion/CharacterSprite';
import type { PlayerColorName } from '../motion/sprites';
import { getPlayerAddressLabel, getPlayerUrl } from '../lib/urls';
import { sfxCountdownTick } from '../lib/sfx';

// Размеры проектируются под 1080p и масштабируются через vh (720p без прокрутки).
function vh(pxAt1080: number): string {
  return `${(pxAt1080 / 10.8).toFixed(3)}vh`;
}

const PANEL: CSSProperties = {
  border: '4px solid #000',
  borderRadius: 12,
  boxShadow: '8px 8px 0 0 #000',
};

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
const PLAYER_META: Record<PlayerColorName, { hex: string; shape: Shape }> = {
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

function ShapeIcon({ shape, size }: { shape: Shape; size: string }) {
  const common = {
    fill: 'currentColor',
    stroke: '#000',
    strokeWidth: 6,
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

// Небо заката (единственный разрешённый градиент) + светлый деккинг + луна A.
function LobbyBackdrop() {
  const craters: Array<{ left: string; top: string; size: string }> = [
    { left: '18%', top: '22%', size: '18%' },
    { left: '52%', top: '14%', size: '12%' },
    { left: '70%', top: '34%', size: '15%' },
    { left: '30%', top: '48%', size: '13%' },
    { left: '58%', top: '56%', size: '17%' },
    { left: '14%', top: '64%', size: '11%' },
    { left: '42%', top: '74%', size: '12%' },
    { left: '74%', top: '66%', size: '10%' },
    { left: '62%', top: '30%', size: '9%' },
  ];
  return (
    <div className="absolute inset-0" aria-hidden>
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(to bottom, #4B2A8A 0%, #D6336C 35%, #FF7A00 68%, #FFC900 100%)',
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0"
        style={{ height: '48%', background: '#F0D3A0', borderTop: '6px solid #000' }}
      />
      <div
        className="absolute overflow-hidden rounded-full"
        style={{
          top: '7vh',
          right: '7vw',
          width: vh(150),
          height: vh(150),
          background: '#F4F4F0',
          border: '6px solid #000',
          boxShadow: '10px 10px 0 0 #000',
        }}
      >
        {craters.map((c, i) => (
          <span
            key={i}
            className="absolute rounded-full"
            style={{ left: c.left, top: c.top, width: c.size, height: c.size, background: '#E6BE2A' }}
          />
        ))}
      </div>
    </div>
  );
}

function useWindowHeight(): number {
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return h;
}

// Новые игроки: id, появившиеся после первого рендера; бейдж живёт ~2 с.
function useNewPlayers(players: readonly Player[]): ReadonlySet<string> {
  const known = useRef<Set<string> | null>(null);
  const timeouts = useRef<number[]>([]);
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const ids = players.map((p) => p.id);
    if (known.current === null) {
      known.current = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !known.current!.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => known.current!.add(id));
    setNewIds((prev) => new Set([...prev, ...fresh]));
    timeouts.current.push(
      window.setTimeout(() => {
        setNewIds((prev) => {
          const next = new Set(prev);
          fresh.forEach((id) => next.delete(id));
          return next;
        });
      }, 2000),
    );
  }, [players]);
  useEffect(() => () => timeouts.current.forEach(clearTimeout), []);
  return newIds;
}

function PlayerSlot({
  player,
  isNew,
  isVip,
  spriteSize,
}: {
  player: Player;
  isNew: boolean;
  isVip: boolean;
  spriteSize: number;
}) {
  const meta = PLAYER_META[player.color];
  const colorIndex = PLAYER_COLORS.indexOf(player.color) + 1;
  // joy — hold-кадр без onEnd: возвращаемся в idle по таймеру.
  const [anim, setAnim] = useState<'idle' | 'joy'>('idle');
  useEffect(() => {
    if (!isNew) return;
    setAnim('joy');
    const t = window.setTimeout(() => setAnim('idle'), 900);
    return () => clearTimeout(t);
  }, [isNew]);
  return (
    <div
      className={`relative flex min-h-0 flex-col items-center justify-between ${isNew ? 'slot-pop' : ''}`}
      style={{
        ...PANEL,
        background: meta.hex,
        padding: `${vh(8)} 0.4vw`,
        opacity: player.connected ? 1 : 0.5,
      }}
    >
      <div className="flex w-full items-center justify-between px-[0.3vw]">
        <span
          className="flex items-center justify-center rounded-full bg-white font-display font-black tabular-nums"
          style={{ width: vh(44), height: vh(44), border: '3px solid #000', fontSize: vh(28) }}
        >
          {colorIndex}
        </span>
        <span
          className="flex items-center justify-center bg-white"
          style={{ width: vh(44), height: vh(44), border: '3px solid #000', borderRadius: 8, color: meta.hex }}
        >
          <ShapeIcon shape={meta.shape} size={vh(32)} />
        </span>
      </div>
      <CharacterSprite color={player.color} anim={anim} size={spriteSize} />
      <div
        className="max-w-[95%] truncate bg-white px-[0.5vw] font-extrabold"
        style={{ border: '3px solid #000', borderRadius: 8, fontSize: vh(40), lineHeight: 1.2 }}
      >
        {player.name}
      </div>
      {isNew && (
        <span
          className="absolute left-1/2 top-[24%] -translate-x-1/2 rotate-[-4deg] whitespace-nowrap bg-[#FF90E8] px-[0.5vw] font-extrabold"
          style={{ border: '3px solid #000', borderRadius: 8, fontSize: vh(26), boxShadow: '4px 4px 0 0 #000' }}
        >
          НОВЫЙ!
        </span>
      )}
      {isVip && (
        <span
          className="absolute left-1/2 top-[48%] -translate-x-1/2 rotate-[2deg] whitespace-nowrap bg-[#FFC900] px-[0.5vw] font-extrabold"
          style={{ border: '3px solid #000', borderRadius: 8, fontSize: vh(22), boxShadow: '4px 4px 0 0 #000' }}
        >
          👑 VIP: старт с телефона
        </span>
      )}
      {!player.connected && (
        <span
          className="absolute left-1/2 top-[48%] -translate-x-1/2 whitespace-nowrap bg-white px-[0.5vw] font-extrabold"
          style={{ border: '3px solid #000', borderRadius: 8, fontSize: vh(24) }}
        >
          офлайн
        </span>
      )}
    </div>
  );
}

function EmptySlot() {
  return (
    <div
      className="flex min-h-0 items-center justify-center"
      style={{
        border: '4px dashed #000',
        borderRadius: 12,
        background: '#FFF1D6',
        color: '#242423',
        fontSize: vh(32),
        fontWeight: 600,
      }}
    >
      ждём…
    </div>
  );
}

export function PlayScreen({
  duration,
  onSelectDuration,
  onPlay,
  creating,
  connected,
}: {
  duration: MatchDuration;
  onSelectDuration: (duration: MatchDuration) => void;
  onPlay: () => void;
  creating: boolean;
  connected: boolean;
}) {
  const options: MatchDuration[] = [10, 20, 30];
  return (
    <div className="font-golos relative flex h-screen w-screen flex-col items-center justify-center gap-[3.6vh] overflow-hidden px-[5vw] py-[5vh] text-black">
      <LobbyBackdrop />
      <div
        className="relative rotate-[-2deg] bg-[#FFC900] px-[2.4vw] font-display font-black"
        style={{ ...PANEL, fontSize: vh(120), lineHeight: 1.15, boxShadow: '10px 10px 0 0 #000' }}
      >
        ГУРТ
      </div>
      <p
        className="relative bg-[#FFF1D6] px-[1.6vw] py-[0.8vh] font-semibold"
        style={{ ...PANEL, fontSize: vh(34) }}
      >
        Party game для большой компании: экран — на ТВ, телефоны — в руки игрокам
      </p>
      <div className="relative flex gap-[2vw]">
        {options.map((option) => {
          const selected = duration === option;
          return (
            <button
              key={option}
              data-nav
              aria-pressed={selected}
              onClick={() => onSelectDuration(option)}
              className={`flex flex-col items-center rounded-xl border-4 border-black px-[2vw] py-[1.4vh] shadow-[8px_8px_0_0_#000] transition-transform duration-100 active:translate-x-[8px] active:translate-y-[8px] active:shadow-none ${
                selected ? 'bg-[#FFC900]' : 'bg-[#FFF1D6]'
              }`}
              style={{ minWidth: vh(240) }}
            >
              <span className="font-display font-black tabular-nums" style={{ fontSize: vh(88), lineHeight: 1.1 }}>
                {option}
              </span>
              <span className="font-extrabold" style={{ fontSize: vh(32) }}>
                мин
              </span>
              <span className={`font-semibold ${selected ? '' : 'invisible'}`} style={{ fontSize: vh(24) }}>
                ✓ выбрано
              </span>
            </button>
          );
        })}
      </div>
      <button
        data-nav
        data-nav-autofocus
        onClick={onPlay}
        disabled={creating}
        className="relative rounded-xl border-4 border-black bg-[#FF90E8] px-[4vw] font-display font-bold shadow-[8px_8px_0_0_#000] transition-transform duration-100 active:translate-x-[8px] active:translate-y-[8px] active:shadow-none disabled:opacity-60"
        style={{ minHeight: vh(110), fontSize: vh(56) }}
      >
        {creating ? 'Создаём комнату…' : 'Играть ▶'}
      </button>
      <p
        className="relative bg-[#FFF1D6] px-[1vw] py-[0.4vh] font-semibold"
        style={{ border: '3px solid #000', borderRadius: 8, fontSize: vh(22) }}
      >
        {connected ? '🟢 Сервер подключён' : '🟡 Подключение к серверу…'}
      </p>
    </div>
  );
}

export function LobbyScreen({ room, onStart }: { room: Room; onStart: () => void }) {
  const connected = room.players.filter((p) => p.connected).length;
  const vipId = getVipId(room);
  const countingDown = room.game.startsAt != null;
  const canStart = connected >= MIN_PLAYERS && !countingDown;
  const newIds = useNewPlayers(room.players);
  const windowHeight = useWindowHeight();
  const spriteSize = Math.max(48, Math.round(windowHeight * 0.085));
  const slots: Array<Player | null> = Array.from(
    { length: MAX_PLAYERS },
    (_, i) => room.players[i] ?? null,
  );
  return (
    <div className="font-golos relative flex h-screen w-screen flex-col overflow-hidden px-[5vw] py-[5vh] text-black">
      <LobbyBackdrop />
      <header className="relative flex items-center gap-[2vw]">
        <h1
          className="font-display font-black"
          style={{ fontSize: vh(72), lineHeight: 1.1, color: '#FFF3DA', textShadow: '6px 6px 0 #000' }}
        >
          Заходи с телефона
        </h1>
        <p className="bg-[#FFF1D6] px-[1.4vw] py-[0.8vh] font-semibold" style={{ ...PANEL, fontSize: vh(32) }}>
          Наведи камеру на QR — или введи код
        </p>
      </header>
      <div className="relative mt-[1.8vh] flex items-stretch gap-[1.6vw]">
        <div className="flex items-center justify-center bg-white" style={{ ...PANEL, padding: vh(12) }}>
          <div style={{ width: 'min(360px, 34vh)', height: 'min(360px, 34vh)' }}>
            <QRCodeCanvas
              value={getPlayerUrl(room.code)}
              size={360}
              bgColor="#FFFFFF"
              fgColor="#000000"
              level="Q"
              style={{ width: '100%', height: '100%' }}
            />
          </div>
        </div>
        <div
          className="flex flex-col items-center justify-center bg-[#FFC900] px-[1.8vw]"
          style={PANEL}
        >
          <p className="font-extrabold uppercase" style={{ fontSize: vh(32), letterSpacing: '0.08em' }}>
            Код комнаты
          </p>
          <p className="font-display font-black tabular-nums" style={{ fontSize: vh(116), lineHeight: 1.1 }}>
            {room.code}
          </p>
          <p className="max-w-full break-all text-center font-semibold" style={{ fontSize: vh(24) }}>
            Открой {getPlayerAddressLabel()} и введи код
          </p>
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-[1.4vh]">
          <div className="bg-[#FFF1D6] px-[1.2vw] py-[0.8vh]" style={{ ...PANEL, fontSize: vh(36) }}>
            В комнате:{' '}
            <b className="font-display font-bold tabular-nums" style={{ fontSize: vh(44) }}>
              {connected} из {MAX_PLAYERS}
            </b>
          </div>
          <button
            data-nav
            data-nav-autofocus
            onClick={onStart}
            disabled={!canStart}
            className={`w-full rounded-xl border-4 border-black font-display font-bold transition-transform duration-100 active:translate-x-[8px] active:translate-y-[8px] active:shadow-none ${
              canStart
                ? 'bg-[#FF90E8] text-black shadow-[8px_8px_0_0_#000]'
                : 'bg-[#FFF1D6] text-[#242423]'
            }`}
            style={{ minHeight: vh(104), fontSize: vh(42) }}
          >
            {countingDown ? 'Стартуем…' : canStart ? 'Начать ▶' : 'Нужно минимум 2 игрока'}
          </button>
          <p
            className="bg-[#FFF1D6] px-[1vw] py-[0.5vh] font-semibold"
            style={{ border: '3px solid #000', borderRadius: 8, fontSize: vh(26) }}
          >
            Первый игрок может начать с телефона
          </p>
        </div>
      </div>
      <div className="relative mt-[1.8vh] grid min-h-0 flex-1 grid-cols-5 grid-rows-2 gap-[1.2vw]">
        {slots.map((p, i) =>
          p ? (
            <PlayerSlot
              key={p.id}
              player={p}
              isNew={newIds.has(p.id)}
              isVip={p.id === vipId}
              spriteSize={spriteSize}
            />
          ) : (
            <EmptySlot key={`empty-${i}`} />
          ),
        )}
      </div>
    </div>
  );
}

export function CountdownOverlay({ startsAt, offset }: { startsAt: number; offset: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, []);
  const remaining = startsAt - (now + offset);
  const digit = Math.min(3, Math.max(1, Math.ceil(remaining / 1000)));
  const lastDigit = useRef<number | null>(null);
  useEffect(() => {
    if (lastDigit.current === digit) return;
    lastDigit.current = digit;
    sfxCountdownTick();
  }, [digit]);
  return (
    <div
      className="font-golos fixed inset-0 z-50 flex flex-col items-center justify-center gap-[2vh]"
      style={{ background: '#1E1C42' }}
    >
      <p className="font-semibold" style={{ fontSize: vh(48), color: '#FFF3DA' }}>
        Игра начинается…
      </p>
      <div
        key={digit}
        className="countdown-pop font-display font-black tabular-nums"
        style={{ fontSize: '40vh', lineHeight: 1, color: '#FFC900', textShadow: '12px 12px 0 #000' }}
      >
        {digit}
      </div>
    </div>
  );
}
