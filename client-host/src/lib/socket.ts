import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@party-game/shared';

function forwardPort(hostname: string, protocol: string, port: number): string | null {
  const codespaces = hostname.match(/^(.*)-\d+(\.app\.github\.dev)$/);
  if (codespaces) return `${protocol}//${codespaces[1]}-${port}${codespaces[2]}`;
  return null;
}

export function getServerUrl(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  const { protocol, hostname } = window.location;
  return forwardPort(hostname, protocol, 3000) ?? `${protocol}//${hostname}:3000`;
}

export function getPlayerUrl(): string {
  const { protocol, hostname } = window.location;
  return forwardPort(hostname, protocol, 5174) ?? `${protocol}//${hostname}:5174`;
}

export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(
  getServerUrl(),
);
