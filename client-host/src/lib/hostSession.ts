const STORAGE_KEY = 'dvorik:host';

export interface HostSession {
  code: string;
  token: string;
}

export function loadHostSession(): HostSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HostSession> | null;
    if (typeof parsed?.code === 'string' && typeof parsed?.token === 'string') {
      return { code: parsed.code, token: parsed.token };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveHostSession(session: HostSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearHostSession(): void {
  localStorage.removeItem(STORAGE_KEY);
}
