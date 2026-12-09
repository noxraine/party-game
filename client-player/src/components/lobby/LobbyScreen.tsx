import type { Player, Room } from '@party-game/shared';
import { MAX_PLAYERS, MIN_PLAYERS, getVipId } from '@party-game/shared';
import { CubeAvatar } from '../../motion/CubeAvatar';
import { GOLOS_FONT, LOBBY_PANEL, LobbyButton, PLAYER_META, PlayerPlate, useNow } from './ui';

// «Ты в игре!»: карточка цвета, VIP-старт, отсчёт 3-2-1. Без сокета — колбэки из App.
export function LobbyScreen({
  room,
  me,
  offset,
  startError,
  onStart,
  onChangeColor,
  onLeave,
}: {
  room: Room;
  me: Player;
  offset: number;
  startError: string | null;
  onStart: () => void;
  onChangeColor: () => void;
  onLeave: () => void;
}) {
  const connected = room.players.filter((p) => p.connected).length;
  const vipId = getVipId(room);
  const vip = room.players.find((p) => p.id === vipId) ?? null;
  const iAmVip = vipId === me.id;
  const startsAt = room.game.startsAt ?? null;
  const now = useNow(startsAt !== null);
  const digit =
    startsAt !== null
      ? Math.min(3, Math.max(1, Math.ceil((startsAt - (now + offset)) / 1000)))
      : null;
  const canStart = connected >= MIN_PLAYERS;

  return (
    <div
      className="flex w-full flex-col items-center gap-4"
      style={{ fontFamily: GOLOS_FONT }}
    >
      <h1 className="text-center font-display text-3xl font-black text-[#FFC900] drop-shadow-[3px_3px_0_#000]">
        Ты в игре!
      </h1>
      <div
        className="flex w-full flex-col items-center gap-3 p-5"
        style={{ ...LOBBY_PANEL, background: PLAYER_META[me.color].hex }}
      >
        <CubeAvatar color={me.color} size={128} />
        <PlayerPlate player={me} />
      </div>
      <p className="text-center text-lg font-bold text-cream">
        Смотри на ТВ. Телефон не гаси.
      </p>
      <p
        className="w-full bg-[#FFF1D6] px-4 py-2 text-center text-base font-semibold text-black"
        style={LOBBY_PANEL}
      >
        В комнате:{' '}
        <b className="font-display text-lg font-bold tabular-nums">
          {connected} из {MAX_PLAYERS}
        </b>
      </p>
      {digit !== null ? (
        <div
          className="flex w-full items-center justify-center gap-3 bg-[#FFC900] px-4 py-3 text-black"
          style={LOBBY_PANEL}
        >
          <span className="text-lg font-extrabold">Старт через</span>
          <span className="font-display text-6xl font-black tabular-nums leading-none">
            {digit}
          </span>
        </div>
      ) : iAmVip ? (
        <>
          <LobbyButton disabled={!canStart} onClick={onStart}>
            {canStart ? 'Начать игру ▶' : 'Ждём ещё игроков — нужно минимум 2'}
          </LobbyButton>
          {startError && (
            <p
              className="w-full bg-[#FFF1D6] px-3 py-2 text-center text-base font-bold text-black"
              style={LOBBY_PANEL}
            >
              {startError}
            </p>
          )}
        </>
      ) : (
        <p
          className="w-full bg-[#FFF1D6] px-4 py-3 text-center text-lg font-bold text-black"
          style={LOBBY_PANEL}
        >
          Начнёт {vip?.name ?? 'первый игрок'}
        </p>
      )}
      <div className="flex w-full items-center justify-between">
        <button
          className="text-base font-bold text-cream underline disabled:opacity-60"
          disabled={startsAt !== null}
          onClick={onChangeColor}
        >
          Сменить цвет
        </button>
        <button className="text-sm font-semibold text-cream underline" onClick={onLeave}>
          Выйти
        </button>
      </div>
    </div>
  );
}