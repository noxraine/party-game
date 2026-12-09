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
  // «Котёл с запасом» (t40u): до фиксации (стадия reveal) значения объявлений
  // скрыты от всех зрителей — declarations пуст, pot ещё null. Своё значение
  // приходит только самому игроку в myDeclaration, хосту не приходит никогда.
  if (
    g.tragedy &&
    (g.phase === 'tragedy_position' ||
      (g.phase === 'act3_tragedy' &&
        (g.tragedy.stage === 'position' || g.tragedy.stage === 'declare')))
  ) {
    if (g.tragedy.declarations.length > 0) {
      die(`PRIVACY_VIOLATION: ${viewer.name} видит значения объявлений до reveal (фаза ${g.phase}, стадия ${g.tragedy.stage})`);
    }
    if (g.tragedy.pot !== null && g.tragedy.pot !== undefined) {
      die(`PRIVACY_VIOLATION: ${viewer.name} видит зафиксированный котёл до reveal (фаза ${g.phase}, стадия ${g.tragedy.stage})`);
    }
  }
  if (viewer.role === 'host' && g.tragedy?.myDeclaration !== undefined) {
    die(`PRIVACY_VIOLATION: ТВ получил myDeclaration (фаза ${g.phase})`);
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
  // PD: имена предателей не раскрываются никому и никогда (включая фазы
  // после раскрытия, где pd-state живёт в ...game). Хост не видит строк
  // результатов вовсе, игрок — только свою строку.
  if (g.pd) {
    for (const sub of [g.pd.first, g.pd.second]) {
      if (!sub) continue;
      if (sub.betrayerIds.length > 0) {
        die(`PRIVACY_VIOLATION: ${viewer.name} видит id предателей дилеммы (фаза ${g.phase})`);
      }
      for (const res of sub.results) {
        if (viewer.role === 'host') {
          die(`PRIVACY_VIOLATION: ТВ видит строку результатов дилеммы ${res.playerId} (фаза ${g.phase})`);
        }
        if (res.playerId !== viewer.playerId) {
          die(`PRIVACY_VIOLATION: ${viewer.name} видит чужой выбор дилеммы ${res.playerId}=${res.choice} (фаза ${g.phase})`);
        }
      }
    }
    // Пока дилемма не завершена, чужие score не выдают предателей: viewFor
    // показывает score 0 и банки до начала мини-игры.
    if (g.phase === 'pd_intermission' || g.phase === 'pd_subround2' || g.phase === 'pd_reveal') {
      for (const p of s.players) {
        if (p.id !== viewer.playerId && p.score !== 0) {
          die(`PRIVACY_VIOLATION: ${viewer.name} видит score другого игрока ${p.id}=${p.score} во время дилеммы (фаза ${g.phase})`);
        }
      }
    }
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
