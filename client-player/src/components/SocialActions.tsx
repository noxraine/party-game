import { useState } from 'react';
import type { Ack, Player, Room, SocialActionKind } from '@party-game/shared';
import {
  SOCIAL_ACTIONS_ENABLED,
  SOCIAL_PRICE_CAP_PCT,
  SOCIAL_PRICE_DRINK,
  SOCIAL_PRICE_PUSH,
  socialPrice,
} from '@party-game/shared';
import { CubeAvatar } from '../motion/CubeAvatar';
import { haptic } from '../lib/haptics';
import { sfxConfirm, sfxError, sfxTap } from '../lib/sfx';
import { useRemainingMs } from '../lib/countdown';
import { GOLOS_FONT, LOBBY_PANEL, LobbyButton } from './lobby/ui';

const ACTION_META: Record<
  SocialActionKind,
  { emoji: string; title: string; confirm: string; base: number; hex: string }
> = {
  drink: {
    emoji: '🍹',
    title: 'Принести напиток',
    confirm: 'угостить',
    base: SOCIAL_PRICE_DRINK,
    hex: '#FF90E8',
  },
  push: {
    emoji: '💦',
    title: 'Столкнуть в бассейн',
    confirm: 'столкнуть',
    base: SOCIAL_PRICE_PUSH,
    hex: '#23A094',
  },
};

function points(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} очко`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} очка`;
  return `${n} очков`;
}

// Панель социальных действий (GRO-20) под экраном итогов. Окно короткое,
// поэтому путь до отправки — ровно 3 тапа: цель → действие → подтверждение.
// initialTargetId/initialKind — только для dev-превью (?dev=social&step=…).
export function SocialActions({
  room,
  me,
  offset,
  onAct,
  initialTargetId,
  initialKind,
}: {
  room: Room;
  me: Player;
  offset: number;
  onAct: (kind: SocialActionKind, targetId: string) => Promise<Ack>;
  initialTargetId?: string;
  initialKind?: SocialActionKind;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [targetId, setTargetId] = useState<string | null>(initialTargetId ?? null);
  const [kind, setKind] = useState<SocialActionKind | null>(initialKind ?? null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localDone, setLocalDone] = useState(false);
  const remaining = useRemainingMs(room.game.timerEndsAt, offset);

  if (!SOCIAL_ACTIONS_ENABLED) return null;

  const acted = localDone || (room.game.social?.actedIds.includes(me.id) ?? false);
  const targets = room.players.filter((p) => p.connected && p.id !== me.id);
  const target = targets.find((p) => p.id === targetId) ?? null;
  const seconds = Math.ceil(remaining / 1000);

  if (acted) {
    return (
      <div
        className="w-full p-4 text-center"
        style={{ ...LOBBY_PANEL, background: '#3DDC84', fontFamily: GOLOS_FONT }}
      >
        <p className="font-display text-xl font-black text-black">Готово! ✅</p>
        <p className="mt-1 text-base font-semibold text-black">
          Смотри на ТВ после раунда 📺
        </p>
      </div>
    );
  }

  if (dismissed) {
    return (
      <LobbyButton
        tone="cream"
        onClick={() => {
          haptic(15);
          sfxTap();
          setDismissed(false);
        }}
      >
        🍹 Угостить / 💦 Столкнуть
      </LobbyButton>
    );
  }

  const dismiss = () => {
    sfxTap();
    setDismissed(true);
    setTargetId(null);
    setKind(null);
    setError(null);
  };

  const confirm = async () => {
    if (sending || !target || !kind) return;
    setSending(true);
    setError(null);
    const res = await onAct(kind, target.id);
    setSending(false);
    if (res.ok) {
      setLocalDone(true);
      haptic([30, 40, 30]);
      sfxConfirm();
    } else {
      setError(res.error ?? 'Не получилось');
      haptic([80, 50, 80]);
      sfxError();
    }
  };

  const confirmPrice = kind ? socialPrice(kind, me.insights) : null;

  return (
    <div
      className="flex w-full flex-col gap-3 p-4"
      style={{ ...LOBBY_PANEL, background: '#FFF1D6', fontFamily: GOLOS_FONT }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-lg font-black text-black">Бассейн 🏖️</p>
        {room.game.timerEndsAt !== null && (
          <span
            className="bg-white px-2 py-0.5 font-display text-base font-black tabular-nums text-black"
            style={{ border: '3px solid #000', borderRadius: 8 }}
          >
            {seconds} с
          </span>
        )}
      </div>
      <p className="text-base font-bold text-black">Твой банк: {me.insights} 💡</p>

      {!target ? (
        <>
          <p className="text-base font-semibold text-black">Кому?</p>
          {targets.length === 0 ? (
            <p className="text-base font-semibold text-black">
              Нет подключённых игроков для действия
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {targets.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    haptic(15);
                    sfxTap();
                    setTargetId(p.id);
                    setError(null);
                  }}
                  className="flex flex-col items-center gap-1 rounded-xl border-3 border-black bg-white px-1 py-2 shadow-[2px_2px_0_0_#000] transition-transform duration-100 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
                >
                  <CubeAvatar color={p.color} size={44} />
                  <span className="w-full truncate text-center text-sm font-bold text-black">
                    {p.name}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : !kind ? (
        <>
          <p className="flex items-center gap-2 text-base font-semibold text-black">
            Кому: <CubeAvatar color={target.color} size={24} />
            <span className="truncate font-bold">{target.name}</span>
          </p>
          {(['drink', 'push'] as const).map((k) => {
            const meta = ACTION_META[k];
            const price = socialPrice(k, me.insights);
            const need = Math.ceil(meta.base / SOCIAL_PRICE_CAP_PCT);
            return (
              <button
                key={k}
                disabled={price === null}
                onClick={() => {
                  haptic(15);
                  sfxTap();
                  setKind(k);
                  setError(null);
                }}
                className="w-full rounded-xl border-3 border-black p-3 text-left shadow-[4px_4px_0_0_#000] transition-transform duration-100 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:pointer-events-none"
                style={{ background: price === null ? '#B8B8B0' : meta.hex }}
              >
                <span className="flex items-center justify-between gap-2 font-display text-lg font-black text-black">
                  <span>
                    {meta.title} {meta.emoji}
                  </span>
                  {price !== null && (
                    <span className="shrink-0 tabular-nums">{points(price)}</span>
                  )}
                </span>
                {price === null && (
                  <span className="mt-1 block text-sm font-bold text-black">
                    Не хватает очков · нужно ≥ {need}
                  </span>
                )}
              </button>
            );
          })}
          <button
            onClick={() => {
              sfxTap();
              setTargetId(null);
              setError(null);
            }}
            className="self-start py-1 text-base font-semibold text-black underline"
          >
            ← Другая цель
          </button>
        </>
      ) : (
        <>
          <p className="text-center font-display text-xl font-black text-black">Точно?</p>
          <p className="text-center text-base font-semibold text-black">
            {ACTION_META[kind].title} {ACTION_META[kind].emoji} → {target.name}.
            {confirmPrice !== null && ` Спишем ${points(confirmPrice)}.`}
          </p>
          <LobbyButton onClick={confirm} disabled={sending || confirmPrice === null}>
            {sending ? 'Отправляем…' : `Да, ${ACTION_META[kind].confirm}!`}
          </LobbyButton>
          <button
            onClick={() => {
              sfxTap();
              setKind(null);
              setError(null);
            }}
            className="self-start py-1 text-base font-semibold text-black underline"
          >
            ← Назад
          </button>
        </>
      )}

      {error && (
        <p
          className="w-full bg-white px-3 py-2 text-center text-base font-bold text-[#DC341E]"
          style={{ border: '3px solid #000', borderRadius: 8 }}
        >
          {error}
        </p>
      )}
      <button
        onClick={dismiss}
        className="self-center py-1 text-base font-semibold text-black underline"
      >
        Не сейчас
      </button>
    </div>
  );
}

// Фаза social_interstitial: сцены показывает только ТВ, телефон — заглушка.
export function SocialInterstitialScreen() {
  return (
    <div className="card w-full p-6 text-center">
      <span className="floaty inline-block text-6xl" aria-hidden>
        📺
      </span>
      <h1 className="mt-3 font-display text-2xl font-black text-sunset">Смотри на ТВ!</h1>
      <p className="mt-2 font-semibold text-cream/80">
        Сцены у бассейна уже на большом экране 🍹💦
      </p>
    </div>
  );
}
