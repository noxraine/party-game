const STORAGE_KEY = 'dvorik:playerSession';

export interface PlayerSession {
  code: string;
  token: string;
  name: string;
  playerId: string;
}

export function loadPlayerSession(): PlayerSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerSession> | null;
    if (
      typeof parsed?.code === 'string' &&
      typeof parsed?.token === 'string' &&
      typeof parsed?.name === 'string' &&
      typeof parsed?.playerId === 'string'
    ) {
      return {
        code: parsed.code,
        token: parsed.token,
        name: parsed.name,
        playerId: parsed.playerId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function savePlayerSession(session: PlayerSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearPlayerSession(): void {
  localStorage.removeItem(STORAGE_KEY);
}
