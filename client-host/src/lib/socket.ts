import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@party-game/shared';

// Codespaces-хосты содержат порт в имени: <name>-5173.app.github.dev
// и <name>-5173.preview.app.github.dev — меняем сегмент порта у любого варианта.
function forwardPort(hostname: string, protocol: string, port: number): string | null {
  const forwarded = hostname.replace(/-\d+(?=\.)/, `-${port}`);
  if (forwarded !== hostname) return `${protocol}//${forwarded}`;
  return null;
}

export function getServerUrl(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  const { protocol, hostname } = window.location;
  return forwardPort(hostname, protocol, 3000) ?? `${protocol}//${hostname}:3000`;
}

export function getPlayerUrl(roomCode?: string): string {
  const { protocol, hostname } = window.location;
  const base = forwardPort(hostname, protocol, 5174) ?? `${protocol}//${hostname}:5174`;
  return roomCode ? `${base}?room=${roomCode}` : base;
}

const serverUrl = getServerUrl();
console.log('[dvorik] подключение к серверу:', serverUrl);

// websocket-only: polling-рукопожатие в Codespaces ловит 302-редирект
// авторизации приватного порта и падает с CORS-ошибкой.
export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(serverUrl, {
  transports: ['websocket'],
  reconnection: true,
  reconnectionAttempts: 5,
});
