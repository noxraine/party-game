// URL-хелперы отдельно от socket.ts: dev-превью (?dev=lobby) рендерит
// экраны без создания socket.io-подключения.

// Codespaces-хосты содержат порт в имени: <name>-5173.app.github.dev
// и <name>-5173.preview.app.github.dev — меняем сегмент порта у любого варианта.
function forwardPort(hostname: string, protocol: string, port: number): string | null {
  const forwarded = hostname.replace(/-\d+(?=\.)/, `-${port}`);
  if (forwarded !== hostname) return `${protocol}//${forwarded}`;
  return null;
}

export function getServerUrl(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env === 'same-origin') return window.location.origin;
  if (env) return env;
  const { protocol, hostname } = window.location;
  return forwardPort(hostname, protocol, 3000) ?? `${protocol}//${hostname}:3000`;
}

export function getPlayerUrl(roomCode?: string): string {
  const env = import.meta.env.VITE_PLAYER_URL as string | undefined;
  if (env) {
    const url = new URL(env, window.location.origin);
    if (roomCode) url.searchParams.set('room', roomCode);
    return url.toString();
  }
  const { protocol, hostname } = window.location;
  const base = forwardPort(hostname, protocol, 5174) ?? `${protocol}//${hostname}:5174`;
  return roomCode ? `${base}?room=${roomCode}` : base;
}

// Подпись на ТВ короче без протокола; QR при этом кодирует полный URL.
export function getPlayerAddressLabel(): string {
  return getPlayerUrl().replace(/^https?:\/\//, '');
}
