// Явный «Выйти» должен стереть токен сессии и черновик кода/имени.
// Иначе JoinScreen при следующем монтировании сам зайдёт в ту же комнату
// новым игроком. Запуск:
//   node orchestration/lib/check.mjs tests/player-reconnect/leave-clears-session.ts
import {
  savePlayerSession,
  loadPlayerSession,
  clearSavedJoin,
} from '../../client-player/src/lib/playerSession.ts';

const store = new Map<string, string>();
const localStorageMock = {
  getItem(key: string): string | null {
    return store.has(key) ? store.get(key)! : null;
  },
  setItem(key: string, value: string): void {
    store.set(key, value);
  },
  removeItem(key: string): void {
    store.delete(key);
  },
  clear(): void {
    store.clear();
  },
  get length(): number {
    return store.size;
  },
  key(i: number): string | null {
    return [...store.keys()][i] ?? null;
  },
};
(globalThis as unknown as { localStorage: typeof localStorageMock }).localStorage =
  localStorageMock;

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`ok: ${msg}`);
}

savePlayerSession({
  code: '5257',
  token: 'a'.repeat(32),
  name: 'Лиса',
  playerId: 'p1',
});
localStorageMock.setItem('dvorik:code', '5257');
localStorageMock.setItem('dvorik:name', 'Лиса');
assert(loadPlayerSession()?.code === '5257', 'до выхода сессия на месте');
assert(localStorageMock.getItem('dvorik:code') === '5257', 'до выхода код комнаты сохранён');
assert(localStorageMock.getItem('dvorik:name') === 'Лиса', 'до выхода имя сохранено');

clearSavedJoin();

assert(loadPlayerSession() === null, 'после выхода токен сессии стёрт');
assert(localStorageMock.getItem('dvorik:code') === null, 'после выхода код комнаты стёрт');
assert(localStorageMock.getItem('dvorik:name') === null, 'после выхода имя стёрто');
assert(localStorageMock.getItem('dvorik:playerSession') === null, 'ключ сессии тоже удалён');

console.log('LEAVE CLEARS SESSION PASSED');
