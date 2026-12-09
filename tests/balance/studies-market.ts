// Исследования рынка: auction (запечатанный бокс), pot-limit, tragedy-collusion.
// Лимит/победитель/сгорание считает код server/games; фикстуры — ручные.
import {
  ARTIFACTS,
  GOLD_VEIN_INSIGHTS,
  POT_LIMIT_GAP_FACTOR,
  POT_LIMIT_SQRT_COEFF,
  TRAGEDY_POT_MARGIN,
  TRAGEDY_POT_MIN,
  type Player,
} from '@party-game/shared';
import {
  calculateAdaptiveLimit,
  startTragedy,
  submitDeclaration,
  submitRequest,
} from '../../server/games/tragedy-of-commons';
import {
  BASE_SEED,
  advanceToPhase,
  botRng,
  destroySimRoom,
  fireUntil,
  makeRoom,
  playAuction,
  playTragedy,
  room,
  seeds,
  waitTragedyDeclare,
} from './engine';
import { auctionBid, tragedyDeclare, tragedyRequest, type BalanceStrategy } from './strategies';
import { positionOf } from './position';
import { addThreshold, mean, share, type Row, type StudyResult, type Threshold } from './report';

// Капитал в финале = insights (t24u), артефакты капитала не добавляют.
function capital(p: Player): number {
  return p.insights;
}

const BOX_POOL = ARTIFACTS.map((a) => a.id);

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
  const sealedViolations: string[] = [];
  const boxViolations: string[] = [];
  const goldVeinViolations: string[] = [];
  const shieldViolations: string[] = [];
  let zeroProfileOk = true;
  const afterByStrategy = new Map<string, number[]>();
  const winsByStrategy = new Map<string, boolean[]>();
  const artifactCounts = new Map<string, number>();
  let burnedSum = 0;
  let goldVeinWins = 0;
  let shieldExplosionWins = 0;
  let boxRuns = 0;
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
            let boxArtifact: string | null = null;
            if (winnerId !== null) {
              const wi = r.ids.indexOf(winnerId);
              if (bids[wi] !== maxBid) violations.push(`seed=${seed}: победил не максимальный бид`);
              // Запечатанный бокс: до startTragedy предмета нет ни у кого.
              if (state.players.some((p) => p.artifact !== null)) {
                sealedViolations.push(`seed=${seed}: предмет виден до вскрытия бокса`);
              }
              boxRuns++;
              startTragedy(r.code);
              const opened = room(r.code);
              boxArtifact = opened.players[wi].artifact;
              if (!boxArtifact || !BOX_POOL.includes(boxArtifact)) {
                boxViolations.push(`seed=${seed}: бокс вне пула: ${boxArtifact}`);
              } else {
                artifactCounts.set(boxArtifact, (artifactCounts.get(boxArtifact) ?? 0) + 1);
              }
              if (opened.players.some((p, i) => i !== wi && p.artifact !== null)) {
                boxViolations.push(`seed=${seed}: предмет не у победителя аукциона`);
              }
              // Влияние на капитал: только gold_vein меняет банк (+8 в начале финала).
              const expectedCapital = insights[wi] - bids[wi] + (boxArtifact === 'gold_vein' ? GOLD_VEIN_INSIGHTS : 0);
              if (opened.players[wi].insights !== expectedCapital) {
                goldVeinViolations.push(`seed=${seed} ${boxArtifact}: капитал ${opened.players[wi].insights} != ${expectedCapital}`);
              }
              if (boxArtifact === 'gold_vein') goldVeinWins++;
              // Взрыв: все запросы 100, сумма заведомо выше лимита (≤ k·√N + gap/2).
              waitTragedyDeclare(r.code);
              r.ids.forEach((id) => {
                const res = submitDeclaration(r.code, id, 100);
                if (!res.ok) throw new Error(`tragedy:declare: ${res.error}`);
              });
              fireUntil(() => room(r.code).game.tragedy?.stage === 'request', 'стадии request');
              r.ids.forEach((id) => {
                const res = submitRequest(r.code, id, 100);
                if (!res.ok) throw new Error(`tragedy:request: ${res.error}`);
              });
              advanceToPhase(r.code, 'results');
              const fin = room(r.code);
              if (fin.game.tragedy?.exploded !== true) {
                shieldViolations.push(`seed=${seed}: запросы 100×${n} не взорвали котёл`);
              }
              if (boxArtifact === 'shield_chaos') {
                if (fin.game.tragedy?.winnerId !== winnerId) {
                  shieldViolations.push(`seed=${seed}: при взрыве победил не держатель щита`);
                } else {
                  shieldExplosionWins++;
                }
              }
            }
            state.players.forEach((p, i) => {
              if (bids[i] > insights[i]) violations.push(`seed=${seed}: ставка выше банка`);
              if (p.insights !== insights[i] - bids[i]) violations.push(`seed=${seed} p${i}: списание != ставке`);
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
                winner: p.id === winnerId, artifact: p.id === winnerId ? boxArtifact : null,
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
    violations.length === 0
      ? 'all-pay (утверждено): burn=sum(bids), max-bid-wins, ставка ≤ банка, списание=ставке; компенсация — запечатанный бокс'
      : violations.slice(0, 5).join('; '));
  addThreshold(thresholds, 'box-sealed-until-tragedy', 'code', sealedViolations.length === 0,
    sealedViolations.length === 0
      ? `на auction_reveal предмет запечатан: artifact=null у всех во всех ${boxRuns} прогонах с победителем`
      : sealedViolations.slice(0, 5).join('; '));
  const allFiveObserved = BOX_POOL.every((id) => (artifactCounts.get(id) ?? 0) > 0);
  addThreshold(thresholds, 'box-pool-five-items', 'code', boxViolations.length === 0 && allFiveObserved,
    boxViolations.length === 0 && allFiveObserved
      ? `бокс только из пула ${BOX_POOL.join('|')} (double_request вне пула), предмет ровно у победителя; наблюдались все 5: ${BOX_POOL.map((id) => `${id}=${artifactCounts.get(id) ?? 0}`).join(', ')}`
      : boxViolations.slice(0, 5).join('; ') || 'не все 5 предметов пула наблюдались');
  addThreshold(thresholds, 'gold-vein-plus-eight-at-finale', 'code', goldVeinViolations.length === 0,
    goldVeinViolations.length === 0
      ? `gold_vein даёт +${GOLD_VEIN_INSIGHTS} к капиталу в начале финала (${goldVeinWins} случаев), остальные предметы банк не меняют`
      : goldVeinViolations.slice(0, 5).join('; '));
  addThreshold(thresholds, 'shield-wins-explosion', 'code', shieldViolations.length === 0,
    shieldViolations.length === 0
      ? `запросы 100×N взрывают котёл; единственный держатель щита из бокса побеждает при взрыве (${shieldExplosionWins} случаев)`
      : shieldViolations.slice(0, 5).join('; '));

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
      boxRuns,
      artifactDistribution: Object.fromEntries(artifactCounts),
      goldVeinWins,
      shieldExplosionWins,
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
      : POT_LIMIT_SQRT_COEFF * Math.sqrt(insights.length) + gap * POT_LIMIT_GAP_FACTOR;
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
  // Отключённый с экстремальным банком не двигает ни N, ни gap.
  {
    const players = fakePlayers([10, 10, 10, 10, 1000]).map((p, i) =>
      i === 4 ? { ...p, connected: false } : p,
    );
    const expected = POT_LIMIT_SQRT_COEFF * Math.sqrt(4);
    const actual = calculateAdaptiveLimit(players);
    if (actual !== expected) {
      formulaMismatches.push(`отключённый с банком 1000: ${actual} != ${expected}`);
    }
    rows.push({ study: 'pot-limit', kind: 'formula', n: 4, gap: 0, min: 10, limit: actual, expected, label: 'disconnected-1000' });
  }
  addThreshold(thresholds, 'formula-from-constants', 'code', formulaMismatches.length === 0,
    formulaMismatches.length === 0
      ? `лимит = SQRT_COEFF*√N + gap*GAP_FACTOR (${POT_LIMIT_SQRT_COEFF}/${POT_LIMIT_GAP_FACTOR} → ${POT_LIMIT_SQRT_COEFF}·√N + gap/2) по подключённым, пустой список → 0, не зависит от сдвига банков; отключённый с банком 1000 не двигает N и gap`
      : formulaMismatches.slice(0, 5).join('; '));

  // Границы взрыва через настоящий resolve: с t40u исход сравнивается с
  // котлом pot = clamp(floor((1+MARGIN)·S), MIN, L0), а не с L0. В прежних
  // кейсах объявления = запросам и S насыщает котёл до L0 — границы те же;
  // новые кейсы держат pot < L0 (маленькие объявления) и ловят сравнение с pot.
  let boundaryOk = true;
  function expectedPot(insights: number[], declarations: number[]): number {
    const gap = Math.max(...insights) - Math.min(...insights);
    const limit = POT_LIMIT_SQRT_COEFF * Math.sqrt(insights.length) + gap * POT_LIMIT_GAP_FACTOR;
    const sum = declarations.reduce((s, v) => s + v, 0);
    return Math.min(limit, Math.max(TRAGEDY_POT_MIN, Math.floor((1 + TRAGEDY_POT_MARGIN) * sum)));
  }
  // Границы собираются из констант shared (k/τ/MIN), не хардкодятся:
  // floor(L0) не взрывает, floor(L0)+1 взрывает; раскладка по игрокам ≤ 100.
  const limitOf = (insights: number[]): number => {
    const gap = Math.max(...insights) - Math.min(...insights);
    return POT_LIMIT_SQRT_COEFF * Math.sqrt(insights.length) + gap * POT_LIMIT_GAP_FACTOR;
  };
  const splitShares = (total: number, n: number): number[] => {
    const base = Math.floor(total / n);
    return Array.from({ length: n }, (_, i) => base + (i < total - base * n ? 1 : 0));
  };
  const flat8 = Array(8).fill(10) as number[];
  const flat4 = Array(4).fill(10) as number[];
  const gap5 = [15, 10, 10, 10];
  const l8 = limitOf(flat8);
  const l4 = limitOf(flat4);
  const l4gap5 = limitOf(gap5);
  const minSplit = splitShares(TRAGEDY_POT_MIN, 4);
  const minPlusOne = splitShares(TRAGEDY_POT_MIN + 1, 4);
  const boundaryCases: { n: number; insights: number[]; declarations?: number[]; requests: number[]; exploded: boolean; label: string }[] = [
    { n: 8, insights: flat8, requests: splitShares(Math.floor(l8), 8), exploded: false, label: `total ${Math.floor(l8)} ≤ pot=L0 ${POT_LIMIT_SQRT_COEFF}√8≈${l8.toFixed(3)} (S насыщает котёл)` },
    { n: 8, insights: flat8, requests: splitShares(Math.floor(l8) + 1, 8), exploded: true, label: `total ${Math.floor(l8) + 1} > pot=L0 ${POT_LIMIT_SQRT_COEFF}√8≈${l8.toFixed(3)}` },
    { n: 4, insights: flat4, requests: splitShares(l4, 4), exploded: false, label: `total ${l4} == pot=L0 ${POT_LIMIT_SQRT_COEFF}√4=${l4}` },
    { n: 4, insights: flat4, requests: splitShares(l4 + 1, 4), exploded: true, label: `total ${l4 + 1} > pot=L0 ${l4}` },
    { n: 4, insights: gap5, requests: splitShares(Math.floor(l4gap5), 4), exploded: false, label: `gap5 total ${Math.floor(l4gap5)} ≤ pot=L0 ${l4gap5}` },
    { n: 4, insights: gap5, requests: splitShares(Math.floor(l4gap5) + 1, 4), exploded: true, label: `gap5 total ${Math.floor(l4gap5) + 1} > pot=L0 ${l4gap5}` },
    { n: 4, insights: flat4, requests: Array(4).fill(0), exploded: true, label: 'нулевая сумма запросов (pot=MIN)' },
    { n: 4, insights: flat4, declarations: Array(4).fill(10), requests: minSplit, exploded: false, label: `S=40 → pot=MIN=${TRAGEDY_POT_MIN} < L0 ${l4}: total ${TRAGEDY_POT_MIN} == pot не взрывает` },
    { n: 4, insights: flat4, declarations: Array(4).fill(10), requests: minPlusOne, exploded: true, label: `pot=${TRAGEDY_POT_MIN} < L0: total ${TRAGEDY_POT_MIN + 1} > pot взрывает, хотя total < L0` },
    { n: 4, insights: flat4, declarations: Array(4).fill(0), requests: minSplit, exploded: false, label: `объявления 0 → pot=MIN=${TRAGEDY_POT_MIN}: total ${TRAGEDY_POT_MIN} == pot не взрывает` },
    { n: 4, insights: flat4, declarations: Array(4).fill(0), requests: minPlusOne, exploded: true, label: `объявления 0 → pot=${TRAGEDY_POT_MIN}: total ${TRAGEDY_POT_MIN + 1} > pot взрывает` },
  ];
  for (const c of boundaryCases) {
    const r = makeRoom(BASE_SEED, c.n, { entryPhase: 'auction_reveal', seats: c.insights.map((v) => ({ insights: v })) });
    try {
      const declarations = c.declarations ?? c.requests;
      const state = playTragedy(r, declarations, c.requests);
      const exploded = state.game.tragedy?.exploded;
      if (exploded !== c.exploded) boundaryOk = false;
      // Котёл из снимка обязан совпасть с формулой из констант.
      if (state.game.tragedy?.pot !== expectedPot(c.insights, declarations)) boundaryOk = false;
      // Сумма запросов 0 → взрыв без победителя (не мин. effectiveRequest).
      if (c.requests.every((x) => x === 0) && state.game.tragedy?.winnerId !== null) boundaryOk = false;
      rows.push({ study: 'pot-limit', kind: 'boundary', label: c.label, n: c.n, limit: state.game.tragedy?.limit ?? null, pot: state.game.tragedy?.pot ?? null, total: state.game.tragedy?.totalRequests ?? null, exploded: exploded === true });
    } finally {
      destroySimRoom(r.code);
    }
  }
  // Живой отключённый: экстремальный банк не двигает лимит через настоящий resolve.
  let disconnectedLiveOk = true;
  const expectedDisconnectedLimit = POT_LIMIT_SQRT_COEFF * Math.sqrt(4);
  for (const c of [
    { requests: [...splitShares(l4, 4), 0], exploded: false, label: `disconnected: total ${l4} == pot=L0` },
    { requests: [...splitShares(l4 + 1, 4), 0], exploded: true, label: `disconnected: total ${l4 + 1} > pot=L0` },
  ]) {
    const r = makeRoom(BASE_SEED, 5, {
      entryPhase: 'auction_reveal',
      seats: [
        { insights: 10 }, { insights: 10 }, { insights: 10 }, { insights: 10 },
        { insights: 1000, connected: false },
      ],
    });
    try {
      const state = playTragedy(r, c.requests, c.requests);
      if (state.game.tragedy?.exploded !== c.exploded) disconnectedLiveOk = false;
      if (state.game.tragedy?.limit !== expectedDisconnectedLimit) disconnectedLiveOk = false;
      // Снимок — только подключённые: объявления отключённого в S не входят.
      if (state.game.tragedy?.pot !== expectedPot([10, 10, 10, 10], c.requests.slice(0, 4))) disconnectedLiveOk = false;
      rows.push({ study: 'pot-limit', kind: 'boundary', label: c.label, n: 5, limit: state.game.tragedy?.limit ?? null, pot: state.game.tragedy?.pot ?? null, total: state.game.tragedy?.totalRequests ?? null, exploded: state.game.tragedy?.exploded === true });
    } finally {
      destroySimRoom(r.code);
    }
  }
  addThreshold(thresholds, 'explode-boundaries', 'code', boundaryOk && disconnectedLiveOk,
    `исход сравнивается с pot: floor(L0) не взрывает, floor(L0)+1 взрывает (N=8 дробный L0≈${l8.toFixed(3)}, N=4 L0=${l4}), нечётный gap (${l4gap5}) обработан, сумма 0 → взрыв и winnerId null; малые объявления держат pot=MIN<L0 (total ${TRAGEDY_POT_MIN + 1} взрывает при L0 ${l4}); отключённый с банком 1000 не двигает ни лимит, ни котёл (${l4})`);

  // Боты: 200 сидов × N × профиль × gap.
  const seedList = seeds(200);
  const profiles: { id: string; types: (n: number) => BalanceStrategy[]; artifact?: 'double_request' }[] = [
    { id: 'fair', types: (n) => Array(n).fill('fair-share') },
    { id: 'greedy', types: (n) => Array(n).fill('greedy') },
    { id: 'fair-sneak', types: (n) => Array.from({ length: n }, (_, i) => (i < 2 ? 'sneak' : 'fair-share')) },
    { id: 'pot-aware', types: (n) => Array(n).fill('pot-aware') },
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
          const insights = Array.from({ length: n }, (_, i) => (i === 0 ? 10 + gap : 10));
          const seats = insights.map((v, i) => ({
            insights: v,
            ...(profile.artifact && i === 0 ? { artifact: profile.artifact } : {}),
          }));
          const r = makeRoom(seed, n, { entryPhase: 'auction_reveal', seats });
          try {
            runs++;
            // Один rng на игрока: сначала бросок объявления, потом запроса.
            const rngs = types.map((_, i) => botRng(seed, i));
            const positions = insights.map((_, i) => positionOf(insights, i));
            const declarations = types.map((t, i) => tragedyDeclare(t, rngs[i], n, positions[i]));
            const state = playTragedy(r, declarations, (i, ctx) =>
              tragedyRequest(types[i], rngs[i], n, undefined, positions[i], ctx));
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
              limit: tragedy?.limit ?? null, pot: tragedy?.pot ?? null, total: tragedy?.totalRequests ?? null,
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
    'double_request удваивает вклад в totalRequests (предмет вне пула бокса, эффект сохранён в коде)');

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
    { id: 'pot-aware', types: (n) => Array(n).fill('pot-aware') },
    { id: 'two-pot-aware', types: (n) => Array.from({ length: n }, (_, i) => (i < 2 ? 'pot-aware' : 'fair-share')) },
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
      // Один rng на игрока: сначала бросок объявления, потом запроса;
      // запрос видит публичный котёл и своё объявление из снимка.
      const rngs = types.map((_, i) => botRng(seed, i));
      const positions = capitals.map((_, i) => positionOf(capitals, i));
      const declarations = types.map((t, i) => tragedyDeclare(t, rngs[i], n, positions[i]));
      const state = playTragedy(r, declarations, (i, ctx) =>
        tragedyRequest(types[i], rngs[i], n, undefined, positions[i], ctx));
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
        // Сырой запрос из раскрытия (запрос теперь считается от котла).
        types.forEach((_, i) => declReqPairs.push([declarations[i], revealed.find((x) => x.playerId === r.ids[i])?.request ?? 0]));
      }
      rows.push({
        study: 'tragedy-collusion', seed, n, profile: profileId, start, artifact,
        limit: tragedy?.limit ?? null, pot: tragedy?.pot ?? null, total: tragedy?.totalRequests ?? null, exploded,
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

  // t40u: объявления больше не cheap talk — они формируют котёл. При
  // одинаковых запросах (4×40=160) и сиде объявления 0 → pot=MIN (взрыв),
  // объявления 100 → pot=L0 (невзрыв); limit (L0) от объявлений не зависит.
  let declarationsFormPotOk = true;
  {
    const insights = [30, 10, 10, 10];
    const gap = Math.max(...insights) - Math.min(...insights);
    const expectedLimit = POT_LIMIT_SQRT_COEFF * Math.sqrt(4) + gap * POT_LIMIT_GAP_FACTOR;
    const requests = [40, 40, 40, 40];
    const seen: { pot: number | null; exploded: boolean }[] = [];
    for (const decl of [0, 100]) {
      const r = makeRoom(BASE_SEED, 4, { entryPhase: 'auction_reveal', seats: insights.map((v) => ({ insights: v })) });
      try {
        const state = playTragedy(r, [decl, decl, decl, decl], requests);
        const t = state.game.tragedy;
        const sum = decl * 4;
        const expectedPot = Math.min(expectedLimit, Math.max(TRAGEDY_POT_MIN, Math.floor((1 + TRAGEDY_POT_MARGIN) * sum)));
        if (t?.pot !== expectedPot || t?.limit !== expectedLimit) declarationsFormPotOk = false;
        seen.push({ pot: t?.pot ?? null, exploded: t?.exploded === true });
        rows.push({
          study: 'tragedy-collusion', kind: 'declarations-form-pot', declaration: decl,
          limit: t?.limit ?? null, pot: t?.pot ?? null, total: t?.totalRequests ?? null,
          exploded: t?.exploded === true,
        });
      } finally {
        destroySimRoom(r.code);
      }
    }
    if (seen[0].pot === seen[1].pot || seen[0].exploded === seen[1].exploded) declarationsFormPotOk = false;
  }

  addThreshold(thresholds, 'all-zero-explodes-no-winner', 'code', allZeroOk,
    'all-zero: сумма запросов 0 → взрыв и winnerId null во всех прогонах, включая строгого лидера капитала');
  addThreshold(thresholds, 'greedy-always-explodes-n4plus', 'code', greedyAlwaysExplodes,
    'все greedy при N≥4: взрыв 100%');
  addThreshold(thresholds, 'winner-rule-consistent', 'code', violations.length === 0,
    violations.length === 0 ? 'без взрыва — макс. капитал; при взрыве — мин. effectiveRequest (среди щитов, если есть); сумма 0 — победителя нет' : violations.slice(0, 5).join('; '));
  addThreshold(thresholds, 'double-request-doubles', 'code', doubleOk, 'double_request удваивает effective');
  addThreshold(thresholds, 'declarations-form-pot', 'code', declarationsFormPotOk,
    `t40u: объявления формируют котёл — при одинаковых запросах (4×40=160) объявления 0 vs 100 меняют pot (MIN=${TRAGEDY_POT_MIN} vs L0=${POT_LIMIT_SQRT_COEFF * Math.sqrt(4) + 20 * POT_LIMIT_GAP_FACTOR}) и exploded (взрыв vs невзрыв), limit (L0) не меняется`);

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
