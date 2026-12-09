import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@party-game/shared';
import { getServerUrl } from './urls';

export { getServerUrl, getPlayerUrl } from './urls';

const serverUrl = getServerUrl();
console.log('[dvorik] подключение к серверу:', serverUrl);

// websocket-only: polling-рукопожатие в Codespaces ловит 302-редирект
// авторизации приватного порта и падает с CORS-ошибкой.
export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(serverUrl, {
  transports: ['websocket'],
  reconnection: true,
  reconnectionAttempts: 5,
});
