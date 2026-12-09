import { useEffect, useState } from 'react';
import type { Ack, Player, PlayerColor, Room } from '@party-game/shared';
import { PLAYER_COLORS } from '@party-game/shared';
import { CubeAvatar } from '../../motion/CubeAvatar';
import { haptic } from '../../lib/haptics';
import {
  GOLOS_FONT,
  LOBBY_PANEL,
  LobbyButton,
  PLAYER_META,
  PlayerPlate,
  ShapeIcon,
  colorNumber,
} from './ui';

// Шаг «Цвет»: сервер уже назначил свободный цвет — шаг можно пропустить.
// Занятые другими цвета некликабельны; при ошибке ack — откат и сообщение.
export function ColorPicker({
  room,
  me,
  onPick,
  onDone,
}: {
  room: Room;
  me: Player;
  onPick: (color: PlayerColor) => Promise<Ack>;
  onDone: () => void;
}) {
  const [pending, setPending] = useState<PlayerColor | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = pending ?? me.color;

  useEffect(() => {
    if (pending && me.color === pending) setPending(null);
  }, [pending, me.color]);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 2500);
    return () => window.clearTimeout(t);
  }, [error]);

  const takenBy = new Map<PlayerColor, string>();
  for (const p of room.players) {
    if (p.id !== me.id) takenBy.set(p.color, p.name);
  }

  const pick = async (color: PlayerColor) => {
    if (pending || color === me.color || takenBy.has(color)) return;
    setPending(color);
    setError(null);
    haptic(15);
    const res = await onPick(color);
    if (!res.ok) {
      setPending(null);
      setError(res.error ?? 'Не удалось сменить цвет');
      haptic([60, 40, 60]);
    }
  };

  return (
    <div
      className="flex w-full flex-col items-center gap-4"
      style={{ fontFamily: GOLOS_FONT }}
    >
      <h1 className="text-center font-display text-2xl font-black text-cream drop-shadow-[3px_3px_0_#000]">
        Выбери цвет
      </h1>
      <div
        className="flex w-full flex-col items-center gap-2 p-4"
        style={{ ...LOBBY_PANEL, background: PLAYER_META[selected].hex }}
      >
        <CubeAvatar color={selected} size={112} />
        <PlayerPlate player={{ ...me, color: selected }} />
      </div>
      <div
        className="grid w-full grid-cols-5 gap-2"
        role="radiogroup"
        aria-label="Цвет игрока"
      >
        {PLAYER_COLORS.map((color) => {
          const meta = PLAYER_META[color];
          const taker = takenBy.get(color);
          const isSelected = selected === color;
          return (
            <button
              key={color}
              role="radio"
              aria-checked={isSelected}
              aria-label={
                taker ? `Цвет ${colorNumber(color)} занят: ${taker}` : `Цвет ${colorNumber(color)}`
              }
              disabled={!!taker || !!pending}
              onClick={() => pick(color)}
              className="relative flex aspect-square flex-col items-center justify-center rounded-xl border-3 border-black disabled:cursor-not-allowed"
              style={{
                background: taker ? '#B8B8B0' : meta.hex,
                boxShadow: isSelected
                  ? '0 0 0 3px #FFFFFF, 4px 4px 0 0 #000'
                  : '2px 2px 0 0 #000',
              }}
            >
              <span
                className="absolute left-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white font-display text-xs font-black tabular-nums text-black"
                style={{ border: '2px solid #000' }}
              >
                {colorNumber(color)}
              </span>
              <span style={{ color: taker ? '#8A8A82' : '#FFFFFF' }}>
                <ShapeIcon shape={meta.shape} size={30} />
              </span>
              {isSelected && (
                <span
                  className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#FFC900] text-sm font-black text-black"
                  style={{ border: '2px solid #000' }}
                  aria-hidden
                >
                  ✓
                </span>
              )}
              {taker && (
                <span
                  className="pointer-events-none absolute inset-x-1 top-1/2 h-[3px] rotate-[-24deg] bg-black"
                  aria-hidden
                />
              )}
            </button>
          );
        })}
      </div>
      {error ? (
        <p
          className="w-full bg-[#FFF1D6] px-3 py-2 text-center text-base font-bold text-black"
          style={LOBBY_PANEL}
        >
          {error}
        </p>
      ) : (
        <p className="text-center text-base font-semibold text-cream">
          Цвет уже назначен — можно сразу нажать «Готово»
        </p>
      )}
      <LobbyButton onClick={onDone}>Готово ✓</LobbyButton>
    </div>
  );
}