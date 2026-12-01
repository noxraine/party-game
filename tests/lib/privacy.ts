// Инвариант приватности по payload room:state (фильтрация server/src/index.ts viewFor).
import type { Room } from '@party-game/shared';
import { die } from './net';

export interface Viewer {
  name: string;
  role: 'host' | 'player';
  playerId: string;
}

export function checkPrivacy(viewer: Viewer, s: Room): void {
  const g = s.game;
  const fa = g.fakeArtist;
  if (viewer.role === 'host' && fa && fa.word !== null) {
    die(`PRIVACY_VIOLATION: ТВ получил слово фальшивого художника (фаза ${g.phase})`);
  }
  if (g.tragedy && g.phase !== 'results' && g.tragedy.requests !== null) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит тайные запросы трагедии до раскрытия (фаза ${g.phase})`);
  }
  if (g.who && g.phase === 'who_vote' && g.who.results !== null) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит голоса who до раскрытия`);
  }
  if (g.pd && g.phase === 'pd_subround1' && (g.pd.first !== null || g.pd.second !== null)) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит выборы дилеммы до раскрытия`);
  }
  if (g.pd && g.phase === 'pd_subround2' && g.pd.second !== null) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит выборы второго сабраунда до раскрытия`);
  }
  // Голоса до раскрытия. После fake_artist_results раскрытые results законно
  // живут в payload следующих фаз (auction/tragedy сохраняют ...game) — это
  // уже публичные данные, не утечка.
  if (
    fa &&
    (g.phase === 'fake_artist_drawing' ||
      g.phase === 'fake_artist_gallery' ||
      g.phase === 'fake_artist_voting') &&
    fa.results !== null
  ) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит голоса fake-artist до раскрытия`);
  }
  if (
    g.profit &&
    g.phase === 'profit_dictator' &&
    g.profit.dictatorId !== null &&
    g.profit.dictatorId !== viewer.playerId
  ) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит диктатора до раскрытия`);
  }
  for (const p of s.players) {
    if (p.artifact !== null && p.id !== viewer.playerId) {
      die(`PRIVACY_VIOLATION: ${viewer.name} видит чужой артефакт (игрок ${p.id})`);
    }
  }
}
