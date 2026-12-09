import { GOLOS_FONT, LOBBY_PANEL, LobbyButton, SkyHeader } from './ui';

// Опоздавший: сервер не пустил в идущую игру («Игра уже идёт…»).
export function LateScreen({ onBack }: { onBack: () => void }) {
  return (
    <div
      className="flex w-full flex-col items-center gap-5"
      style={{ fontFamily: GOLOS_FONT }}
    >
      <SkyHeader />
      <div className="w-full bg-[#FFF1D6] p-5 text-center text-black" style={LOBBY_PANEL}>
        <h1 className="font-display text-2xl font-black">Игра уже идёт</h1>
        <p className="mt-2 text-lg font-semibold">Зайдёшь в перерыве между раундами</p>
      </div>
      <LobbyButton disabled tone="cream" className="uppercase">
        Жду перерыва
      </LobbyButton>
      <button className="text-base font-bold text-cream underline" onClick={onBack}>
        ← Назад
      </button>
    </div>
  );
}