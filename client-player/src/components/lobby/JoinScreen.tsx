import { useState } from 'react';
import { PLAYER_NAME_MAX_LENGTH, ROOM_CODE_LENGTH } from '@party-game/shared';
import { CodeInput } from '../CodeInput';
import { GOLOS_FONT, LOBBY_PANEL, LobbyButton, SkyHeader } from './ui';

// Шаг «Имя»: вход только по кнопке/Enter. Без сокета — логику входа делает App.
export function JoinScreen({
  qrCode,
  error,
  busy,
  onJoin,
}: {
  qrCode: string | null;
  error: string | null;
  busy: boolean;
  onJoin: (code: string, name: string) => void;
}) {
  const [manualCode, setManualCode] = useState(!qrCode);
  const [code, setCode] = useState(() => {
    const raw = qrCode || localStorage.getItem('dvorik:code') || '';
    return raw.padEnd(ROOM_CODE_LENGTH, ' ');
  });
  const [name, setName] = useState(() => localStorage.getItem('dvorik:name') ?? '');

  const codeComplete = /^\d{4}$/.test(code);
  const canJoin = codeComplete && name.trim().length > 0 && !busy;
  const join = () => {
    if (canJoin) onJoin(code, name.trim());
  };

  return (
    <div
      className="flex w-full flex-col items-center gap-5"
      style={{ fontFamily: GOLOS_FONT }}
    >
      <SkyHeader />
      <h1 className="text-center font-display text-2xl font-black text-cream drop-shadow-[3px_3px_0_#000]">
        Как тебя зовут?
      </h1>
      <div className="w-full bg-[#FFF1D6] p-4 text-black" style={LOBBY_PANEL}>
        <label className="mb-1 block text-base font-extrabold uppercase tracking-wider">
          Твоё имя
        </label>
        <input
          className="w-full rounded-lg border-3 border-black bg-white px-4 py-3 text-xl font-bold text-black outline-none placeholder:text-[#6B6B64] focus:border-[#6C4CFF]"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, PLAYER_NAME_MAX_LENGTH))}
          maxLength={PLAYER_NAME_MAX_LENGTH}
          placeholder="Например, Лёша"
          autoComplete="nickname"
          aria-label="Имя игрока"
          onKeyDown={(e) => e.key === 'Enter' && join()}
        />
        {manualCode ? (
          <>
            <label className="mb-2 mt-4 block text-base font-extrabold uppercase tracking-wider">
              Код комнаты
            </label>
            <CodeInput value={code} onChange={setCode} />
            {qrCode && (
              <button
                className="mt-3 w-full text-center text-base font-bold underline"
                onClick={() => {
                  setCode(qrCode.padEnd(ROOM_CODE_LENGTH, ' '));
                  setManualCode(false);
                }}
              >
                Вернуть код из QR
              </button>
            )}
          </>
        ) : (
          <p className="mt-3 text-center text-base font-semibold">
            Комната {code.trim()} уже подставлена из QR
          </p>
        )}
      </div>
      {error && (
        <p
          className="w-full bg-[#FFF1D6] px-4 py-3 text-center text-base font-bold text-black"
          style={LOBBY_PANEL}
        >
          {error}
        </p>
      )}
      <LobbyButton disabled={!canJoin} onClick={join} className="uppercase">
        {busy ? 'Заходим…' : 'Войти'}
      </LobbyButton>
      {!manualCode && (
        <button
          className="text-base font-bold text-cream underline"
          onClick={() => setManualCode(true)}
        >
          Ввести другой код
        </button>
      )}
    </div>
  );
}