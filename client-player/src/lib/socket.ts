import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@party-game/shared';

export function getServerUrl(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  const { protocol, hostname } = window.location;
  const codespaces = hostname.match(/^(.*)-\d+(\.app\.github\.dev)$/);
  if (codespaces) return `${protocol}//${codespaces[1]}-3000${codespaces[2]}`;
  return `${protocol}//${hostname}:3000`;
}

export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(
  getServerUrl(),
);
