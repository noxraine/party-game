import { useEffect, useState } from 'react';

// Оверлей поверх текущего экрана, пока ТВ-ведущий отключён.
// pointer-events-none: ответы и рисование сервер продолжает принимать.
// Собственный тик (не useRemainingMs): отсчёт грейса не должен замораживаться.
export function HostAwayOverlay({
  graceEndsAt,
  offset,
}: {
  graceEndsAt: number | null;
  offset: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, []);
  const seconds =
    graceEndsAt === null ? null : Math.max(0, Math.ceil((graceEndsAt - (now + offset)) / 1000));
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-4 pt-3"
      role="status"
      aria-live="polite"
    >
      <div className="card flex items-center gap-3 border-sunset bg-wood-dark/95 px-5 py-3">
        <span className="text-3xl" aria-hidden>
          📺
        </span>
        <div className="text-left">
          <p className="font-display text-xl font-black text-sunset">Ждём ТВ…</p>
          <p className="text-sm font-semibold text-cream/70">
            {seconds !== null
              ? `Телевизор вернётся через ${seconds} с — играй, ответы принимаются`
              : 'Телевизор вернётся — играй, ответы принимаются'}
          </p>
        </div>
      </div>
    </div>
  );
}
