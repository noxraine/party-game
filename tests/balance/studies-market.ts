// Исследования рынка: auction, pot-limit, tragedy-collusion.
// Лимит/победитель/сгорание считает код server/games; фикстуры — ручные.
import {
  ARTIFACT_CAPITAL_VALUE,
  POT_LIMIT_BASE,
  POT_LIMIT_GAP_FACTOR,
  POT_LIMIT_PER_PLAYER,
  type Player,
} from '@party-game/shared';
import { calculateAdaptiveLimit } from '../../server/games/tragedy-of-commons';
import {
  BASE_SEED,
  botRng,
  destroySimRoom,
  makeRoom,
  playAuction,
  playTragedy,
  room,
  seeds,
} from './engine';
import { auctionBid, tragedyDeclare, tragedyRequest, type BalanceStrategy } from './strategies';
import { addThreshold, mean, share, type Row, type StudyResult, type Threshold } from './report';

function capital(p: Player): number {
  return p.insights + (p.artifact ? ARTIFACT_CAPITAL_VALUE : 0);
}

// --- auction ---

export function studyAuction(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const seedList = seeds(200);
  const profiles: { id: string; types: (n: number) => BalanceStrategy[] }[] = [
    { id: 'all-greedy', types: (n) => Array(n).fill('greedy') },
    { id: 'one-greedy', types: (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 'greedy' : 'cooperator')) },
    { id: 'all-zero', types: (n) => Array(n).fill('cooperator') },
    { id: 'mixed', types: (n) => Array.from({ length: n }, (_, i) => (['greedy', 'value-bid', 'sniper', 'random'] as const)[i % 4]) },
    { id: 'all-value', types: (n) => Array(n).fill('value-bid') },
  ];
  const bankSetups = ['flat20', 'uneven'] as const;
  const violations: string[] = [];
  let zeroProfileOk = true;
  const afterByStrategy = new Map<string, number[]>();
  const winsByStrategy = new Map<string, boolean[]>();
  const artifactCounts = new Map<string, number>();
  let burnedSum = 0;
  let overpayWins = 0;
  let winsWithBankOver15 = 0;
  let runs = 0;

  for (const n of [4, 8]) {
    for (const profile of profiles) {
      for (const banks of bankSetups) {
        const types = profile.types(n);
        for (const seed of seedList) {
          const insights = Array.from({ length: n }, (_, i) => (banks === 'flat20' ? 20 : i === 0 ? 40 : 10));
          const r = makeRoom(seed, n, { entryPhase: 'reveal', seats: insights.map((v) => ({ insights: v })) });
          try {
            runs++;
            const bids = types.map((t, i) => auctionBid(t, botRng(seed, i), insights[i]));
            const state = playAuction(r, bids);
            const auction = state.game.auction;
            const maxBid = Math.max(0, ...bids);
            const winnerId = auction?.winnerId ?? null;
            const burned = auction?.burnedTotal ?? 0;
            burnedSum += burned;
            if (burned !== bids.reduce((s, b) => s + b, 0)) violations.push(`seed=${seed}: burnedTotal != sum(bids)`);
            if (maxBid === 0 && winnerId !== null) violations.push(`seed=${seed}: нулевые ставки, но есть победитель`);
            if (winnerId !== null) {
              const wi = r.ids.indexOf(winnerId);
              if (bids[wi] !== maxBid) violations.push(`seed=${seed}: победил не максимальный бид`);
              const artifact = state.players[wi].artifact;
              if (!artifact) violations.push(`seed=${seed}: победитель без артефакта`);
              else artifactCounts.set(artifact, (artifactCounts.get(artifact) ?? 0) + 1);
              if (insights[wi] > 15) {
                winsWithBankOver15++;
                if (bids[wi] > ARTIFACT_CAPITAL_VALUE) overpayWins++;
              }
            }
            state.players.forEach((p, i) => {
              if (bids[i] > insights[i]) violations.push(`seed=${seed}: ставка выше банка`);
              if (p.insights !== insights[i] - bids[i]) violations.push(`seed=${seed} p${i}: списание != ставке`);
              if (p.id !== winnerId && p.artifact !== null) violations.push(`seed=${seed} p${i}: артефакт не у победителя`);
              if (profile.id === 'all-zero' && (winnerId !== null || p.insights !== insights[i])) zeroProfileOk = false;
              const afterList = afterByStrategy.get(types[i]) ?? [];
              afterList.push(p.insights);
              afterByStrategy.set(types[i], afterList);
              const winList = winsByStrategy.get(types[i]) ?? [];
              winList.push(p.id === winnerId);
              winsByStrategy.set(types[i], winList);
              rows.push({
                study: 'auction', seed, n, profile: profile.id, banks, player: i,
                strategy: types[i], bid: bids[i], before: insights[i], after: p.insights,
                winner: p.id === winnerId, artifact: p.artifact,
              });
            });
          } finally {
            destroySimRoom(r.code);
          }
        }
      }
    }
  }

  addThreshold(thresholds, 'zero-bids-no-winner', 'code', zeroProfileOk,
    'все ставки 0 → winnerId null, insights не меняются');
  addThreshold(thresholds, 'auction-invariants', 'code', violations.length === 0,
    violations.length === 0 ? 'max-bid-wins, burn=sum(bids), ставка ≤ банка, артефакт ровно один' : violations.slice(0, 5).join('; '));
  addThreshold(thresholds, 'all-pay-overpay', 'design', false,
    `сгорают все ставки; победитель ставил >${ARTIFACT_CAPITAL_VALUE} при банке >${ARTIFACT_CAPITAL_VALUE} в ${overpayWins}/${winsWithBankOver15} случаев — нужен ли потолок ставки около 15 и стоит ли оставлять all-pay?`);

  const avgAfter: Record<string, number> = {};
  const winRate: Record<string, number> = {};
  for (const [s, list] of afterByStrategy) avgAfter[s] = mean(list);
  for (const [s, list] of winsByStrategy) winRate[s] = share(list);

  return {
    study: 'auction',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED, seeds: seedList, ns: [4, 8],
      profiles: profiles.map((p) => p.id), bankSetups, runs,
      avgInsightsAfterByStrategy: avgAfter,
      winRateByStrategy: winRate,
      meanBurn: burnedSum / runs,
      artifactDistribution: Object.fromEntries(artifactCounts),
      overpayShare: winsWithBankOver15 === 0 ? 0 : overpayWins / winsWithBankOver15,
    },
  };
}

// --- pot-limit ---

function fakePlayers(insights: number[]): Player[] {
  return insights.map((v, i) => ({
    id: `p${i}`, name: `P${i}`, emoji: '🦊', score: 0, insights: v,
    artifact: null, connected: true, joinedAt: 0,
  }));
}

export function studyPotLimit(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const formulaMismatches: string[] = [];

  function expectLimit(insights: number[], label: string): number {
    const gap = insights.length === 0 ? 0 : Math.max(...insights) - Math.min(...insights);
    // Формула из констант; пустой список игроков → лимит 0.
    const expected = insights.length === 0
      ? 0
      : POT_LIMIT_BASE + POT_LIMIT_PER_PLAYER * insights.length + gap * POT_LIMIT_GAP_FACTOR;
    const actual = calculateAdaptiveLimit(fakePlayers(insights));
    if (actual !== expected) formulaMismatches.push(`${label}: ${actual} != ${expected}`);
    rows.push({ study: 'pot-limit', kind: 'formula', n: insights.length, gap, min: insights.length ? Math.min(...insights) : null, limit: actual, expected });
    return actual;
  }

  for (let n = 2; n <= 8; n++) {
    for (const gap of [0, 10, 20, 40, 80, 5, 15]) {
      const insights = Array.from({ length: n }, (_, i) => (i === 0 ? 10 + gap : 10));
      const limit = expectLimit(insights, `n=${n} gap=${gap}`);
      const shifted = expectLimit(insights.map((v) => v + 100), `n=${n} gap=${gap} shift+100`);
      if (shifted !== limit) formulaMismatches.push(`сдвиг банков изменил лимит при n=${n} gap=${gap}`);
    }
  }
  expectLimit([0, 0, 0, 0], 'все 0');
  expectLimit([0, 100], 'один 0 и один 100');
  expectLimit([], 'пустой список');
  addThreshold(thresholds, 'formula-from-constants', 'code', formulaMismatches.length === 0,
    formulaMismatches.length === 0
      ? `лимит = BASE + PER_PLAYER*N + gap*GAP_FACTOR (${POT_LIMIT_BASE}/${POT_LIMIT_PER_PLAYER}/${POT_LIMIT_GAP_FACTOR} → 100 + gap/2), пустой список → 0, не зависит от сдвига банков`
      : formulaMismatches.slice(0, 5).join('; '));

  // Границы взрыва через настоящий resolve.
  let boundaryOk = true;
  const boundaryCases: { n: number; insights: number[]; requests: number[]; exploded: boolean; label: string }[] = [
    { n: 8, insights: Array(8).fill(10), requests: Array(8).fill(12), exploded: false, label: '8×12 gap0' },
    { n: 8, insights: Array(8).fill(10), requests: Array(8).fill(13), exploded: true, label: '8×13 gap0' },
    { n: 4, insights: Array(4).fill(10), requests: Array(4).fill(25), exploded: false, label: 'total==limit' },
    { n: 2, insights: [10, 15], requests: [100, 2], exploded: false, label: 'gap5 total 102 ≤ 102.5' },
    { n: 2, insights: [10, 15], requests: [100, 3], exploded: true, label: 'gap5 total 103 > 102.5' },
    { n: 4, insights: Array(4).fill(10), requests: Array(4).fill(0), exploded: true, label: 'нулевая сумма запросов' },
  ];
  for (const c of boundaryCases) {
    const r = makeRoom(BASE_SEED, c.n, { entryPhase: 'auction_reveal', seats: c.insights.map((v) => ({ insights: v })) });
    try {
      const state = playTragedy(r, c.requests, c.requests);
      const exploded = state.game.tragedy?.exploded;
      if (exploded !== c.exploded) boundaryOk = false;
      // Сумма запросов 0 → взрыв без победителя (не мин. effectiveRequest).
      if (c.requests.every((x) => x === 0) && state.game.tragedy?.winnerId !== null) boundaryOk = false;
      rows.push({ study: 'pot-limit', kind: 'boundary', label: c.label, n: c.n, limit: state.game.tragedy?.limit ?? null, total: state.game.tragedy?.totalRequests ?? null, exploded: exploded === true });
    } finally {
      destroySimRoom(r.code);
    }
  }
  addThreshold(thresholds, 'explode-boundaries', 'code', boundaryOk,
    '8×12 не взрывает, 8×13 взрывает, total==limit не взрыв, нечётный gap (102.5) обработан, сумма 0 → взрыв и winnerId null');

  // Боты: 200 сидов × N × профиль × gap.
  const seedList = seeds(200);
  const profiles: { id: string; types: (n: number) => BalanceStrategy[]; artifact?: 'double_request' }[] = [
    { id: 'fair', types: (n) => Array(n).fill('fair-share') },
    { id: 'greedy', types: (n) => Array(n).fill('greedy') },
    { id: 'fair-sneak', types: (n) => Array.from({ length: n }, (_, i) => (i < 2 ? 'sneak' : 'fair-share')) },
    { id: 'double-request', types: (n) => Array(n).fill('fair-share'), artifact: 'double_request' },
  ];
  const explodeFlags = new Map<string, boolean[]>();
  let doubleEffectiveOk = true;
  let runs = 0;
  for (const n of [4, 8]) {
    for (const profile of profiles) {
      for (const gap of profile.id === 'double-request' ? [0] : [0, 20, 40]) {
        const types = profile.types(n);
        for (const seed of seedList) {
          const seats = Array.from({ length: n }, (_, i) => ({
            insights: i === 0 ? 10 + gap : 10,
            ...(profile.artifact && i === 0 ? { artifact: profile.artifact } : {}),
          }));
          const r = makeRoom(seed, n, { entryPhase: 'auction_reveal', seats });
          try {
            runs++;
            const declarations = types.map((t, i) => tragedyDeclare(t, botRng(seed, i), n));
            const requests = types.map((t, i) => tragedyRequest(t, botRng(seed, i), n, false));
            const state = playTragedy(r, declarations, requests);
            const tragedy = state.game.tragedy;
            const flags = explodeFlags.get(`${profile.id}/gap${gap}`) ?? [];
            flags.push(tragedy?.exploded === true);
            explodeFlags.set(`${profile.id}/gap${gap}`, flags);
            if (profile.artifact === 'double_request') {
              const req0 = tragedy?.requests?.find((x) => x.playerId === r.ids[0]);
              if (!req0 || req0.effective !== req0.request * 2) doubleEffectiveOk = false;
            }
            rows.push({
              study: 'pot-limit', kind: 'bots', seed, n, profile: profile.id, gap,
              limit: tragedy?.limit ?? null, total: tragedy?.totalRequests ?? null,
              exploded: tragedy?.exploded === true,
            });
          } finally {
            destroySimRoom(r.code);
          }
        }
      }
    }
  }
  addThreshold(thresholds, 'double-request-effective', 'code', doubleEffectiveOk,
    'double_request удваивает вклад в totalRequests');
  addThreshold(thresholds, 'limit-not-scaled-by-n', 'design', false,
    'лимит не растёт с N (8 игрокам теснее, чем 3) и растёт с неравенством: делать ли базу c*N, должен ли разрыв сужать котёл?');

  const explodeFreq: Record<string, number> = {};
  for (const [key, flags] of explodeFlags) explodeFreq[key] = share(flags);

  return {
    study: 'pot-limit',
    rows,
    thresholds,
    meta: { baseSeed: BASE_SEED, seeds: seedList, ns: [4, 8], gaps: [0, 20, 40], botRuns: runs, explodeFrequency: explodeFreq },
  };
}

// --- tragedy-collusion ---

export function studyTragedyCollusion(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const seedList = seeds(200);
  const profiles: { id: string; types: (n: number) => BalanceStrategy[] }[] = [
    { id: 'all-zero', types: (n) => Array(n).fill('all-zero') },
    { id: 'fair', types: (n) => Array(n).fill('fair-share') },
    { id: 'greedy', types: (n) => Array(n).fill('greedy') },
    { id: 'sneak', types: (n) => Array(n).fill('sneak') },
    { id: 'two-sneak', types: (n) => Array.from({ length: n }, (_, i) => (i < 2 ? 'sneak' : 'fair-share')) },
    { id: 'two-greedy-two-sneak', types: (n) => Array.from({ length: n }, (_, i) => (i < 2 ? 'greedy' : i < 4 ? 'sneak' : 'fair-share')) },
    { id: 'leader-protect', types: (n) => Array(n).fill('leader-protect') },
    { id: 'zero-plus-sneak', types: (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 'sneak' : 'all-zero')) },
  ];
  const starts = ['equal', 'leader20'] as const;
  const explodeByProfile = new Map<string, boolean[]>();
  const leaderWins: boolean[] = [];
  const minReqWins: boolean[] = [];
  const violations: string[] = [];
  let allZeroOk = true;
  let greedyAlwaysExplodes = true;
  let doubleOk = true;
  const transferAmounts: number[] = [];
  const declReqPairs: [number, number][] = [];
  let runs = 0;

  function runCase(
    seed: number,
    n: number,
    profileId: string,
    types: BalanceStrategy[],
    start: string,
    artifact: 'shield_chaos' | 'double_request' | 'raccoon_legacy' | null,
  ): void {
    const seats = Array.from({ length: n }, (_, i) => ({
      insights: start === 'leader20' && i === 0 ? 30 : 10,
      ...(artifact && i === 1 ? { artifact } : {}),
    }));
    const r = makeRoom(seed, n, { entryPhase: 'auction_reveal', seats });
    try {
      runs++;
      const before = room(r.code).players;
      const capitals = before.map(capital);
      const maxCapital = Math.max(...capitals);
      const declarations = types.map((t, i) => tragedyDeclare(t, botRng(seed, i), n));
      const requests = types.map((t, i) => tragedyRequest(t, botRng(seed, i), n, capitals[i] === maxCapital));
      const state = playTragedy(r, declarations, requests);
      const tragedy = state.game.tragedy;
      const exploded = tragedy?.exploded === true;
      const winnerId = tragedy?.winnerId ?? null;
      const revealed = tragedy?.requests ?? [];
      const strictLeader = capitals.filter((c) => c === maxCapital).length === 1;
      const leaderIdx = capitals.indexOf(maxCapital);

      const flags = explodeByProfile.get(profileId) ?? [];
      flags.push(exploded);
      explodeByProfile.set(profileId, flags);

      // Инварианты победителя по коду.
      const totalRequests = tragedy?.totalRequests ?? 0;
      if (!exploded) {
        // Капитал до переводов енота: переводы меняют insights уже после выбора победителя.
        const winnerIdx = winnerId ? r.ids.indexOf(winnerId) : -1;
        if (winnerIdx < 0 || capitals[winnerIdx] !== maxCapital) violations.push(`seed=${seed} ${profileId}: без взрыва победил не макс. капитал`);
        if (strictLeader) leaderWins.push(winnerId === r.ids[leaderIdx]);
      } else if (totalRequests === 0) {
        // Все промолчали: котёл взрывается, победителя нет (даже со щитом).
        if (winnerId !== null) violations.push(`seed=${seed} ${profileId}: сумма запросов 0, но winnerId не null`);
      } else {
        const shielded = state.players.filter((p) => p.artifact === 'shield_chaos');
        const candidates = shielded.length > 0 ? shielded : state.players;
        const effOf = (id: string): number => revealed.find((x) => x.playerId === id)?.effective ?? 0;
        const minEff = Math.min(...candidates.map((p) => effOf(p.id)));
        const winnerInCandidates = candidates.some((p) => p.id === winnerId);
        if (!winnerInCandidates || effOf(winnerId ?? '') !== minEff) {
          violations.push(`seed=${seed} ${profileId}: при взрыве победил не мин. effectiveRequest среди кандидатов`);
        }
        minReqWins.push(winnerInCandidates && effOf(winnerId ?? '') === minEff);
      }

      if (profileId === 'all-zero' && !artifact) {
        if (!exploded || winnerId !== null) allZeroOk = false;
      }
      if (profileId === 'greedy' && !artifact && !exploded) greedyAlwaysExplodes = false;
      if (artifact === 'double_request') {
        const req = revealed.find((x) => x.playerId === r.ids[1]);
        if (!req || req.effective !== req.request * 2) doubleOk = false;
      }
      const transfers = tragedy?.legacyTransfers ?? [];
      for (const t of transfers) transferAmounts.push(t.amount);
      if (profileId === 'sneak' || profileId === 'two-sneak') {
        types.forEach((_, i) => declReqPairs.push([declarations[i], requests[i]]));
      }
      rows.push({
        study: 'tragedy-collusion', seed, n, profile: profileId, start, artifact,
        limit: tragedy?.limit ?? null, total: tragedy?.totalRequests ?? null, exploded,
        winner: winnerId ? r.ids.indexOf(winnerId) : null,
        strictLeader, leaderWon: !exploded && strictLeader ? winnerId === r.ids[leaderIdx] : null,
        transfers: transfers.reduce((s, t) => s + t.amount, 0),
      });
    } finally {
      destroySimRoom(r.code);
    }
  }

  for (const n of [4, 6, 8]) {
    for (const profile of profiles) {
      for (const start of starts) {
        for (const seed of seedList) runCase(seed, n, profile.id, profile.types(n), start, null);
      }
    }
  }
  // Артефактные подпрогоны: N=6, артефакт у p1.
  for (const artifact of ['shield_chaos', 'double_request', 'raccoon_legacy'] as const) {
    for (const profileId of ['all-zero', 'greedy', 'sneak']) {
      const profile = profiles.find((p) => p.id === profileId)!;
      for (const seed of seedList) runCase(seed, 6, `${profileId}-${artifact}`, profile.types(6), 'equal', artifact);
    }
  }

  // Cheap talk: объявления не влияют на исход при тех же запросах и сиде.
  let cheapTalkOk = true;
  {
    const outcomes: string[] = [];
    for (const decl of [0, 100]) {
      const r = makeRoom(BASE_SEED, 4, { entryPhase: 'auction_reveal', seats: [{ insights: 30 }, { insights: 10 }, { insights: 10 }, { insights: 10 }] });
      try {
        const state = playTragedy(r, [decl, decl, decl, decl], [0, 0, 0, 0]);
        // Индекс победителя, а не id: коды комнат (и id игроков) разные.
        const winnerIdx = state.game.tragedy?.winnerId ? r.ids.indexOf(state.game.tragedy.winnerId) : -1;
        outcomes.push(`${winnerIdx}|${state.game.tragedy?.exploded}|${state.game.tragedy?.limit}`);
      } finally {
        destroySimRoom(r.code);
      }
    }
    cheapTalkOk = outcomes[0] === outcomes[1];
  }

  addThreshold(thresholds, 'all-zero-explodes-no-winner', 'code', allZeroOk,
    'all-zero: сумма запросов 0 → взрыв и winnerId null во всех прогонах, включая строгого лидера капитала');
  addThreshold(thresholds, 'greedy-always-explodes-n4plus', 'code', greedyAlwaysExplodes,
    'все greedy при N≥4: взрыв 100%');
  addThreshold(thresholds, 'winner-rule-consistent', 'code', violations.length === 0,
    violations.length === 0 ? 'без взрыва — макс. капитал; при взрыве — мин. effectiveRequest (среди щитов, если есть); сумма 0 — победителя нет' : violations.slice(0, 5).join('; '));
  addThreshold(thresholds, 'double-request-doubles', 'code', doubleOk, 'double_request удваивает effective');
  addThreshold(thresholds, 'declarations-cheap-talk', 'code', cheapTalkOk,
    'объявления 0 vs 100 при одинаковых запросах и сиде дают идентичный исход');

  const explodeFreq: Record<string, number> = {};
  for (const [key, flags] of explodeByProfile) explodeFreq[key] = share(flags);
  // Корреляция объявление/запрос у sneak-профилей (Пирсон).
  let corr = 0;
  if (declReqPairs.length > 1) {
    const xs = declReqPairs.map((p) => p[0]);
    const ys = declReqPairs.map((p) => p[1]);
    const mx = mean(xs), my = mean(ys);
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < xs.length; i++) {
      num += (xs[i] - mx) * (ys[i] - my);
      dx += (xs[i] - mx) ** 2;
      dy += (ys[i] - my) ** 2;
    }
    corr = dx === 0 || dy === 0 ? 0 : num / Math.sqrt(dx * dy);
  }

  return {
    study: 'tragedy-collusion',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED, seeds: seedList, ns: [4, 6, 8],
      profiles: profiles.map((p) => p.id), starts, runs,
      explodeFrequency: explodeFreq,
      leaderWinShareNoExplode: share(leaderWins),
      minRequestWinShareExploded: share(minReqWins),
      raccoonTransferMean: mean(transferAmounts),
      sneakDeclareRequestCorrelation: corr,
    },
  };
}
