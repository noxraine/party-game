// Исследования механизма: double-scaling, pd-n-player, focal-normalization,
// tie-rules. Все выплаты считает код server/games; фикстуры здесь —
// ручная разметка документированных правил, расхождение = fail раннера.
import {
  INSIGHTS_MAJORITY,
  INSIGHTS_PARTICIPATION,
  INSIGHTS_TIE,
  PD_K0_ALL_COOPERATE,
  PD_KALL_BETRAY,
  PD_SECOND_MULTIPLIER,
  WHO_BONUS,
  WHO_PENALTY,
  FA_CAUGHT_BONUS,
  FA_ESCAPED_BONUS,
  type PdChoice,
} from '@party-game/shared';
import { calculatePayouts } from '../../server/games/prisoners-dilemma';
import {
  BASE_SEED,
  applySeats,
  botRng,
  destroySimRoom,
  gameReset,
  makeRoom,
  playAuction,
  playFake,
  playFocal,
  playPd,
  playProfitRound,
  playTragedy,
  playWho,
  room,
  seeds,
  type SimRoom,
} from './engine';
import {
  dictatorProposal,
  dictatorVote,
  focalAnswer,
  pdChoice,
  type BalanceStrategy,
} from './strategies';
import {
  addThreshold,
  chi2TwoWay,
  CHI2_DF1_A005,
  mean,
  share,
  type Row,
  type StudyResult,
  type Threshold,
} from './report';

// --- double-scaling ---

export function studyDoubleScaling(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const seedList = seeds(20);
  const mismatches: string[] = [];
  const n = 4;

  function measure(
    seed: number,
    game: string,
    entryPhase: 'reveal' | 'auction_reveal' | undefined,
    bank: number,
    play: (r: SimRoom) => number[],
    extraSeat?: (i: number) => { artifact?: 'raccoon_legacy' },
  ): void {
    const seats = Array.from({ length: n }, (_, i) => ({ insights: bank, ...extraSeat?.(i) }));
    const r = makeRoom(seed, n, { seats, entryPhase });
    try {
      const before = room(r.code).players.map((p) => p.insights);
      const expected = play(r);
      const after = room(r.code).players;
      after.forEach((p, i) => {
        const delta = p.insights - before[i];
        if (delta !== expected[i]) {
          mismatches.push(`${game} seed=${seed} p${i}: delta=${delta} expected=${expected[i]}`);
        }
        rows.push({
          study: 'double-scaling', seed, game, player: i,
          before: before[i], after: p.insights, delta, expected: expected[i], score: p.score,
        });
      });
    } finally {
      destroySimRoom(r.code);
    }
  }

  const pdFixture: Record<string, [number, number]> = {
    // base субраунда 1 → выплата субраунда 2 (×PD_SECOND_MULTIPLIER=2), из констант:
    // все сотрудничают k=0: +5/+10; все предают k=N: −6/−12.
    coop: [PD_K0_ALL_COOPERATE, PD_K0_ALL_COOPERATE * PD_SECOND_MULTIPLIER],
    betray: [PD_KALL_BETRAY, PD_KALL_BETRAY * PD_SECOND_MULTIPLIER],
  };
  let pdMultiplierOk = true;

  for (const seed of seedList) {
    measure(seed, 'focal', undefined, 50, (r) => {
      const state = playFocal(r, r.ids.map(() => 'кот'));
      if (state.game.focal?.groups?.length !== 1) mismatches.push(`focal seed=${seed}: групп != 1`);
      return r.ids.map(() => INSIGHTS_MAJORITY);
    });

    measure(seed, 'who', undefined, 50, (r) => {
      const targets = r.ids.map((_, i) => (i === 0 ? r.ids[1] : r.ids[0]));
      const state = playWho(r, targets);
      const penalized = state.game.who?.penalizedIds ?? [];
      const bonus = state.game.who?.bonusIds ?? [];
      return r.ids.map((id) => (bonus.includes(id) ? WHO_BONUS : 0) - (penalized.includes(id) ? WHO_PENALTY : 0));
    });

    for (const mode of ['coop', 'betray'] as const) {
      measure(seed, `pd-all-${mode}`, undefined, 50, (r) => {
        const choice: PdChoice = mode === 'coop' ? 'cooperate' : 'betray';
        const state = playPd(r, r.ids.map(() => choice), () => r.ids.map(() => choice));
        const first = state.game.pd?.first?.results ?? [];
        const second = state.game.pd?.second?.results ?? [];
        const [a1, a2] = pdFixture[mode];
        for (const res of first) if (res.amount !== a1) pdMultiplierOk = false;
        for (const res of second) if (res.amount !== a2) pdMultiplierOk = false;
        return r.ids.map((id) => {
          const s1 = first.find((x) => x.playerId === id)?.amount ?? 0;
          const s2 = second.find((x) => x.playerId === id)?.amount ?? 0;
          const p = room(r.code).players.find((x) => x.id === id);
          if (p && p.score !== s2) mismatches.push(`pd seed=${seed}: score=${p.score} != amount2=${s2}`);
          return s1 + s2;
        });
      });
    }

    measure(seed, 'fake-artist', undefined, 50, (r) => {
      const state = playFake(r, r.ids.map(() => 1));
      const fa = state.game.fakeArtist;
      return r.ids.map((id) =>
        id === fa?.fakeId
          ? (fa?.caught ? 0 : FA_ESCAPED_BONUS)
          : (fa?.caught ? FA_CAUGHT_BONUS : 0),
      );
    });

    measure(seed, 'profit', undefined, 50, (r) => {
      const types: BalanceStrategy[] = ['greedy', 'cooperator', 'greedy', 'cooperator'];
      const outcome = playProfitRound(
        r,
        (dictatorId, ids) =>
          dictatorProposal(types[ids.indexOf(dictatorId)], botRng(seed, ids.indexOf(dictatorId)), ids, dictatorId),
        (voterId, myShare) => dictatorVote(types[r.ids.indexOf(voterId)], botRng(seed, r.ids.indexOf(voterId)), myShare),
      );
      const proposal = outcome.room.game.profit?.proposal ?? [];
      return r.ids.map((id) =>
        outcome.accepted ? (proposal.find((s) => s.playerId === id)?.amount ?? 0) : 0,
      );
    });

    measure(seed, 'auction', 'reveal', 20, (r) => {
      const bids = [5, 10, 0, 20];
      playAuction(r, bids);
      return bids.map((b) => -b);
    });

    measure(seed, 'tragedy', 'auction_reveal', 50, (r) => {
      const requests = [10, 20, 0, 30];
      const state = playTragedy(r, requests, requests);
      if (state.game.tragedy?.exploded) mismatches.push(`tragedy seed=${seed}: неожиданный взрыв`);
      const transfers = state.game.tragedy?.legacyTransfers ?? [];
      return r.ids.map((id) =>
        transfers.reduce((sum, t) => sum + (t.toId === id ? t.amount : 0) - (t.fromId === id ? t.amount : 0), 0),
      );
    }, (i) => (seed % 2 === 1 && i === 3 ? { artifact: 'raccoon_legacy' } : {}));
  }

  // game:reset обнуляет банки и артефакты (focal.resetToLobby в commands.ts):
  // после сброса второй раунд платит с нуля, а не поверх старого банка.
  const resetMismatches: string[] = [];
  for (const seed of seedList) {
    const r = makeRoom(seed, n, { seats: Array.from({ length: n }, () => ({ insights: 50 })) });
    try {
      playFocal(r, r.ids.map(() => 'кот'));
      applySeats(r.code, [{ artifact: 'shield_chaos' }]);
      const bankAfterFirst = room(r.code).players[0].insights;
      gameReset(r.code);
      const afterReset = room(r.code).players;
      afterReset.forEach((p, i) => {
        if (p.insights !== 0 || p.score !== 0 || p.artifact !== null) {
          resetMismatches.push(`reset seed=${seed} p${i}: insights=${p.insights} score=${p.score} artifact=${p.artifact}`);
        }
      });
      playFocal(r, r.ids.map(() => 'кот'));
      const bankAfterSecond = room(r.code).players[0].insights;
      if (bankAfterSecond !== INSIGHTS_MAJORITY) {
        resetMismatches.push(`reset seed=${seed}: банк после второго раунда ${bankAfterSecond} != ${INSIGHTS_MAJORITY}`);
      }
      rows.push({
        study: 'double-scaling', seed, game: 'reset', player: 0,
        before: afterReset[0].insights, after: bankAfterSecond,
        delta: bankAfterSecond - afterReset[0].insights, expected: INSIGHTS_MAJORITY,
        score: afterReset[0].score, bankBeforeReset: bankAfterFirst,
      });
    } finally {
      destroySimRoom(r.code);
    }
  }

  addThreshold(thresholds, 'single-credit', 'code', mismatches.length === 0,
    mismatches.length === 0 ? 'каждое разрешение начисляет выплату ровно один раз' : mismatches.slice(0, 5).join('; '));
  addThreshold(thresholds, 'pd-multiplier-second-only', 'code', pdMultiplierOk,
    `субраунд 1: ${PD_K0_ALL_COOPERATE}/${PD_KALL_BETRAY}, субраунд 2 (×${PD_SECOND_MULTIPLIER}): ${PD_K0_ALL_COOPERATE * PD_SECOND_MULTIPLIER}/${PD_KALL_BETRAY * PD_SECOND_MULTIPLIER}; score = amount2`);
  addThreshold(thresholds, 'reset-zeroes-bank-and-artifacts', 'code', resetMismatches.length === 0,
    resetMismatches.length === 0
      ? 'game:reset обнулил insights/score/артефакты во всех 20 прогонах, второй раунд платит с нуля'
      : resetMismatches.slice(0, 5).join('; '));

  return {
    study: 'double-scaling',
    rows,
    thresholds,
    meta: { baseSeed: BASE_SEED, seeds: seedList, runs: seedList.length * 8 + seedList.length, players: n },
  };
}

// --- pd-n-player ---

export function studyPdNPlayer(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  // Ручная фикстура утверждённых полос t24u (calculatePayouts):
  // k=0: +5; k=1: +15/−5; k=2: +8/−3; 3≤k≤N−1: −4/−2 (плоская); k=N: −6.
  const baseMatrix = (n: number, k: number, betray: boolean): number => {
    if (k === 0) return 5;
    if (k === n) return -6;
    if (k === 1) return betray ? 15 : -5;
    if (k === 2) return betray ? 8 : -3;
    return betray ? -4 : -2;
  };
  // ×2, посчитано вручную.
  const scaledFixture = new Map<number, number>([
    [5, 10], [15, 30], [-5, -10], [8, 16], [-3, -6], [-4, -8], [-2, -4], [-6, -12],
  ]);

  const tableMismatches: string[] = [];
  for (let n = 2; n <= 8; n++) {
    for (let k = 0; k <= n; k++) {
      for (const multiplier of [1, PD_SECOND_MULTIPLIER]) {
        const ids = Array.from({ length: n }, (_, i) => `p${i}`);
        const picks = new Map<string, PdChoice>(ids.slice(0, k).map((id) => [id, 'betray']));
        const results = calculatePayouts(ids, picks, multiplier);
        let welfare = 0;
        for (const res of results) {
          const base = baseMatrix(n, k, res.choice === 'betray');
          const expected = multiplier === 1 ? base : scaledFixture.get(base);
          welfare += res.amount;
          if (res.amount !== expected) {
            tableMismatches.push(`n=${n} k=${k} m=${multiplier} ${res.choice}: ${res.amount} != ${expected}`);
          }
        }
        rows.push({
          study: 'pd-n-player', n, k, multiplier,
          payoff_betray: k > 0 ? results[0].amount : null,
          payoff_coop: k < n ? results[n - 1].amount : null,
          welfare,
        });
      }
    }
  }
  addThreshold(thresholds, 'matrix-matches-code', 'code', tableMismatches.length === 0,
    tableMismatches.length === 0 ? `таблица (N=2..8, k=0..N, ×1/×${PD_SECOND_MULTIPLIER}) совпала с calculatePayouts` : tableMismatches.slice(0, 5).join('; '));

  // Утверждённые числа t24u: массовое предательство наказывается (k=N: −6),
  // односторонний переход к сотрудничеству выгоден — all-betray больше не
  // равновесие. Это принятое решение, фиксируем как code-факт с цифрами.
  let deviationOk = true;
  const deviationDetail: string[] = [];
  for (let n = 2; n <= 8; n++) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const allBetray = new Map<string, PdChoice>(ids.map((id) => [id, 'betray']));
    const stay = calculatePayouts(ids, allBetray, 1)[0].amount;
    const devPicks = new Map(allBetray);
    devPicks.set(ids[0], 'cooperate');
    const deviate = calculatePayouts(ids, devPicks, 1)[0].amount;
    if (deviate <= stay) deviationOk = false;
    deviationDetail.push(`n=${n}: stay=${stay} deviate=${deviate}`);
  }
  addThreshold(thresholds, 'all-betray-punished-deviation-profitable', 'code', deviationOk,
    `одностороннее сотрудничество против all-betray выгодно при всех N=2..8 (−6 → −5/−3/−2): ${deviationDetail.join('; ')}`);

  // Плоская полоса 3≤k≤N−1 (−4/−2) и отдельная полоса k=2 (+8/−3) — код.
  let flatBandOk = true;
  for (const n of [4, 5, 6, 7, 8]) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    for (let k = 2; k <= n - 1; k++) {
      const picks = new Map<string, PdChoice>(ids.slice(0, k).map((id) => [id, 'betray']));
      const results = calculatePayouts(ids, picks, 1);
      const betrayAmount = results[0].amount;
      const coopAmount = results[n - 1].amount;
      const expectedBetray = k === 2 ? 8 : -4;
      const expectedCoop = k === 2 ? -3 : -2;
      if (betrayAmount !== expectedBetray || coopAmount !== expectedCoop) flatBandOk = false;
    }
  }
  addThreshold(thresholds, 'flat-band-k3-n1', 'code', flatBandOk,
    'k=2 платит +8/−3, плоская полоса 3≤k≤N−1 платит −4/−2 при всех N=4..8 (утверждено t24u)');

  // Боты: 200 сидов × N × профиль, два субраунда через настоящий модуль.
  const seedList = seeds(200);
  const profiles: { id: string; types: (n: number) => BalanceStrategy[] }[] = [
    { id: 'all-coop', types: (n) => Array(n).fill('cooperator') },
    { id: 'all-greedy', types: (n) => Array(n).fill('greedy') },
    { id: 'one-greedy', types: (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 'greedy' : 'cooperator')) },
    { id: 'two-greedy', types: (n) => Array.from({ length: n }, (_, i) => (i < 2 ? 'greedy' : 'cooperator')) },
    { id: 'random', types: (n) => Array(n).fill('random') },
    { id: 'tit-for-tat', types: (n) => Array(n).fill('tit-for-tat') },
  ];
  const deltaByStrategy = new Map<string, number[]>();
  const outcomes: string[] = [];
  let silentOk = true;
  for (const n of [2, 4, 8]) {
    for (const profile of profiles) {
      const types = profile.types(n);
      for (const seed of seedList) {
        const r = makeRoom(seed, n, { seats: Array.from({ length: n }, () => ({ insights: 50 })) });
        try {
          const before = room(r.code).players.map((p) => p.insights);
          const state = playPd(
            r,
            types.map((t, i) => pdChoice(t, botRng(seed, i), 1, 0)),
            (first) => types.map((t, i) => pdChoice(t, botRng(seed, i), 2, first.betrayerIds.length)),
          );
          const first = state.game.pd?.first;
          const second = state.game.pd?.second;
          const classify = (betrayers: number): string =>
            betrayers === 0 ? 'all-coop' : betrayers === n ? 'all-betray' : 'mixed';
          const o1 = classify(first?.betrayerIds.length ?? 0);
          const o2 = classify(second?.betrayerIds.length ?? 0);
          outcomes.push(o1, o2);
          let totalDelta = 0;
          state.players.forEach((p, i) => {
            const delta = p.insights - before[i];
            totalDelta += delta;
            const list = deltaByStrategy.get(types[i]) ?? [];
            list.push(delta);
            deltaByStrategy.set(types[i], list);
          });
          rows.push({
            study: 'pd-n-player', n, k: null, multiplier: null,
            seed, profile: profile.id,
            betrayers1: first?.betrayerIds.length ?? 0, betrayers2: second?.betrayerIds.length ?? 0,
            outcome1: o1, outcome2: o2, totalDelta,
          });
        } finally {
          destroySimRoom(r.code);
        }
      }
    }
  }

  // Дефолт «не выбрал = сотрудничает» через API (никто не отправляет выбор).
  {
    const r = makeRoom(BASE_SEED, 4, { seats: Array(4).fill({ insights: 50 }) });
    try {
      const state = playPd(r, [null, null, null, null], () => [null, null, null, null]);
      const first = state.game.pd?.first?.results ?? [];
      const second = state.game.pd?.second?.results ?? [];
      silentOk = first.every((x) => x.choice === 'cooperate' && x.amount === PD_K0_ALL_COOPERATE)
        && second.every((x) => x.choice === 'cooperate' && x.amount === PD_K0_ALL_COOPERATE * PD_SECOND_MULTIPLIER);
    } finally {
      destroySimRoom(r.code);
    }
  }
  addThreshold(thresholds, 'silent-default-cooperate', 'code', silentOk,
    `невыбравшие считаются кооператорами: +${PD_K0_ALL_COOPERATE} / +${PD_K0_ALL_COOPERATE * PD_SECOND_MULTIPLIER}`);

  const avgDeltaByStrategy: Record<string, number> = {};
  for (const [s, list] of deltaByStrategy) avgDeltaByStrategy[s] = mean(list);

  return {
    study: 'pd-n-player',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED, seeds: seedList, ns: [2, 4, 8],
      profiles: profiles.map((p) => p.id),
      botRuns: seedList.length * 3 * profiles.length,
      avgInsightsDeltaByStrategy: avgDeltaByStrategy,
      outcomeShares: {
        allCoop: share(outcomes.map((o) => o === 'all-coop')),
        allBetray: share(outcomes.map((o) => o === 'all-betray')),
        mixed: share(outcomes.map((o) => o === 'mixed')),
      },
    },
  };
}

// --- focal-normalization ---

const MERGE_PAIRS: [string, string][] = [
  ['Кот', 'кот'], ['кот', 'кот.'], ['  кот  ', 'кот'], ['ёж', 'еж'],
  ['москва', 'масква'], ['ёлка', 'елка'], ['кот  кот', 'кот кот'], ['река,', 'река'],
  ['ЛУНА', 'луна'], ['ежик', 'ёжик'], ['кот', 'коты'], ['кока-кола', 'кокакола'],
  ['кока-кола', 'кока кола'], ['москва', 'москво'], ['солнце', 'сонце'],
  ['абвгдеж', 'абвгдежз'], ['зима!', 'зима'], ['река', 'речка'],
];
const NON_MERGE_PAIRS: [string, string][] = [
  ['кот', 'кит'], ['дом', 'луна'], ['окно', 'окнище'], ['москва', 'столица'],
  ['кот', 'кошка'], ['солнце', 'месяц'], ['дом', 'домик'], ['а', 'б'],
  ['лес', 'лис'], ['гора', 'города'], ['абвг', 'абвгде'], ['да', 'нет'],
  ['стол', 'окно'], ['зима', 'лето'], ['ночь', 'день'],
];

export function studyFocalNormalization(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const pairMismatches: string[] = [];

  for (const [list, expectedMerge] of [[MERGE_PAIRS, true], [NON_MERGE_PAIRS, false]] as const) {
    for (const [a, b] of list) {
      const r = makeRoom(BASE_SEED, 2);
      try {
        const state = playFocal(r, [a, b]);
        const groups = state.game.focal?.groups ?? [];
        const merged = groups.some((g) => g.playerIds.length === 2);
        if (merged !== expectedMerge) pairMismatches.push(`«${a}»/«${b}»: merge=${merged}, ожидали ${expectedMerge}`);
        rows.push({
          study: 'focal-normalization', kind: 'pair', a, b,
          expectedMerge, actualMerge: merged, groups: groups.length,
        });
      } finally {
        destroySimRoom(r.code);
      }
    }
  }
  addThreshold(thresholds, 'fixture-pairs', 'code', pairMismatches.length === 0,
    pairMismatches.length === 0
      ? `${MERGE_PAIRS.length + NON_MERGE_PAIRS.length} пар совпали с документированными правилами normalize/OSA`
      : pairMismatches.slice(0, 5).join('; '));

  // Цепочка A~B~C, A!~C: разбиение зависит от порядка поступления.
  const chain = ['абвг', 'абвгд', 'абвгде'];
  const permutations = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const partitions = new Set<string>();
  for (const perm of permutations) {
    const r = makeRoom(BASE_SEED, 3);
    try {
      const state = playFocal(r, perm.map((i) => chain[i]));
      const groups = state.game.focal?.groups ?? [];
      const signature = groups
        .map((g) => g.playerIds.map((id) => r.ids.indexOf(id)).sort().join('+'))
        .sort()
        .join('|');
      partitions.add(signature);
      rows.push({ study: 'focal-normalization', kind: 'order', a: perm.map((i) => chain[i]).join(' → '), b: null, expectedMerge: null, actualMerge: null, groups: groups.length, partition: signature });
    } finally {
      destroySimRoom(r.code);
    }
  }
  addThreshold(thresholds, 'order-dependence', 'design', partitions.size <= 1,
    `цепочка абвг~абвгд~абвгде даёт ${partitions.size} различных разбиения на 6 перестановках: сортировать ли ответы перед кластеризацией?`);
  addThreshold(thresholds, 'no-stemming-synonyms', 'design', false,
    'синонимы (москва/столица) не объединяются, стемминга нет; «кока-кола»/«кокакола» при этом сливаются (OSA 1 ≤ допуска 2) — канонизировать ли синонимы?');

  // Живые боты: 20 сидов × N=4/8, профиль 2 greedy + 2 cooperator + остальные random.
  const seedList = seeds(20);
  const majorityFlags: boolean[] = [];
  for (const n of [4, 8]) {
    for (const seed of seedList) {
      const types: BalanceStrategy[] = Array.from({ length: n }, (_, i) =>
        i < 2 ? 'greedy' : i < 4 ? 'cooperator' : 'random',
      );
      const r = makeRoom(seed, n);
      try {
        const state = playFocal(r, types.map((t, i) => focalAnswer(t, botRng(seed, i))));
        const groups = state.game.focal?.groups ?? [];
        const hasMajority = groups.some((g) => g.majority);
        majorityFlags.push(hasMajority);
        rows.push({
          study: 'focal-normalization', kind: 'bots', seed, n,
          groups: groups.length, maxCount: Math.max(0, ...groups.map((g) => g.count)),
          majority: hasMajority,
        });
      } finally {
        destroySimRoom(r.code);
      }
    }
  }

  return {
    study: 'focal-normalization',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED, seeds: seedList,
      pairs: { merge: MERGE_PAIRS.length, nonMerge: NON_MERGE_PAIRS.length },
      chainPartitions: partitions.size,
      botMajorityFrequency: share(majorityFlags),
    },
  };
}

// --- tie-rules ---

const TIE_WORDS = ['дом', 'луна', 'река', 'гора', 'море', 'поле', 'небо', 'зима'];

export function studyTieRules(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const partitions: [number, number[]][] = [
    [4, [4]], [4, [3, 1]], [4, [2, 2]], [4, [2, 1, 1]], [4, [1, 1, 1, 1]],
    [6, [3, 3]], [6, [3, 2, 1]], [6, [2, 2, 2]], [6, [5, 1]],
    [8, [4, 4]], [8, [3, 3, 2]], [8, [2, 2, 2, 2]],
  ];
  const mismatches: string[] = [];
  let tie22Vector: number[] | null = null;
  let unanimity40Vector: number[] | null = null;
  for (const [n, parts] of partitions) {
    const r = makeRoom(BASE_SEED, n);
    try {
      const answers: string[] = [];
      const expected: number[] = [];
      const max = Math.max(...parts);
      // Ничья лидеров (несколько групп максимального размера) платит
      // INSIGHTS_TIE=1, единственный лидер — INSIGHTS_MAJORITY=10 (t24u).
      const tie = max >= 2 && parts.filter((s) => s === max).length > 1;
      parts.forEach((size, gi) => {
        for (let j = 0; j < size; j++) {
          answers.push(TIE_WORDS[gi]);
          expected.push(
            max >= 2 && size === max
              ? (tie ? INSIGHTS_TIE : INSIGHTS_MAJORITY)
              : INSIGHTS_PARTICIPATION,
          );
        }
      });
      const state = playFocal(r, answers);
      const actual = state.players.map((p) => p.score);
      if (actual.join(',') !== expected.join(',')) {
        mismatches.push(`n=${n} [${parts}]: ${actual} != ${expected}`);
      }
      if (n === 4 && parts.join(',') === '2,2') tie22Vector = actual;
      if (n === 4 && parts.join(',') === '4') unanimity40Vector = actual;
      rows.push({
        study: 'tie-rules', kind: 'focal', n, partition: parts.join('-'),
        expected: expected.join(','), actual: actual.join(','),
      });
    } finally {
      destroySimRoom(r.code);
    }
  }
  addThreshold(thresholds, 'focal-partitions', 'code', mismatches.length === 0,
    mismatches.length === 0 ? 'векторы выплат совпали: единственный лидер — majority, ничья лидеров — INSIGHTS_TIE' : mismatches.join('; '));
  const tie22Ok = tie22Vector !== null && tie22Vector.every((x) => x === INSIGHTS_TIE);
  const unanimity40Ok = unanimity40Vector !== null && unanimity40Vector.every((x) => x === INSIGHTS_MAJORITY);
  addThreshold(thresholds, 'tie-pays-insights-tie-unanimity-majority', 'code', tie22Ok && unanimity40Ok,
    `2–2 платит INSIGHTS_TIE=${INSIGHTS_TIE} (${tie22Vector?.join(',') ?? '—'}), 4–0 платит INSIGHTS_MAJORITY=${INSIGHTS_MAJORITY} (${unanimity40Vector?.join(',') ?? '—'}) — утверждено t24u`);

  const seedList = seeds(200);
  // Ничья аукциона: двое ставят одинаковый максимум.
  let a0 = 0, a1 = 0, auctionTieOk = true;
  for (const seed of seedList) {
    const r = makeRoom(seed, 4, { entryPhase: 'reveal', seats: Array(4).fill({ insights: 20 }) });
    try {
      const state = playAuction(r, [10, 10, 5, 0]);
      const winner = state.game.auction?.winnerId;
      if (winner === r.ids[0]) a0++;
      else if (winner === r.ids[1]) a1++;
      else auctionTieOk = false;
    } finally {
      destroySimRoom(r.code);
    }
  }
  const auctionChi2 = chi2TwoWay(a0, a1);
  addThreshold(thresholds, 'auction-tie-max-only', 'code', auctionTieOk, 'побеждает только один из двух максимальных бидов');
  thresholds.push({
    id: 'auction-tie-uniform', kind: 'code',
    status: auctionChi2 <= CHI2_DF1_A005 ? 'pass' : 'escalate',
    detail: `p0=${a0} p1=${a1}, chi2=${auctionChi2.toFixed(3)} (крит 3.841, df=1, α=0.05)${auctionChi2 > CHI2_DF1_A005 ? ' — отклонение ГПСЧ на фиксированных сидах, задокументировано' : ''}`,
  });

  // Ничья капитала в трагедии: котёл не взорван, двое с равным капиталом.
  // Запросы ненулевые: сумма 0 теперь взрывает котёл по правилу.
  let t0 = 0, t1 = 0, tragedyTieOk = true;
  for (const seed of seedList) {
    const r = makeRoom(seed, 4, {
      entryPhase: 'auction_reveal',
      seats: [{ insights: 20 }, { insights: 20 }, { insights: 10 }, { insights: 10 }],
    });
    try {
      const state = playTragedy(r, [0, 0, 0, 0], [1, 1, 1, 1]);
      const winner = state.game.tragedy?.winnerId;
      if (state.game.tragedy?.exploded) tragedyTieOk = false;
      if (winner === r.ids[0]) t0++;
      else if (winner === r.ids[1]) t1++;
      else tragedyTieOk = false;
    } finally {
      destroySimRoom(r.code);
    }
  }
  const tragedyChi2 = chi2TwoWay(t0, t1);
  addThreshold(thresholds, 'tragedy-tie-max-capital-only', 'code', tragedyTieOk, 'без взрыва побеждает только один из двух равных максимальных капиталов');
  thresholds.push({
    id: 'tragedy-tie-uniform', kind: 'code',
    status: tragedyChi2 <= CHI2_DF1_A005 ? 'pass' : 'escalate',
    detail: `p0=${t0} p1=${t1}, chi2=${tragedyChi2.toFixed(3)} (крит 3.841)${tragedyChi2 > CHI2_DF1_A005 ? ' — отклонение ГПСЧ на фиксированных сидах, задокументировано' : ''}`,
  });

  rows.push({ study: 'tie-rules', kind: 'auction-tie', n: 4, p0wins: a0, p1wins: a1, chi2: auctionChi2 });
  rows.push({ study: 'tie-rules', kind: 'tragedy-tie', n: 4, p0wins: t0, p1wins: t1, chi2: tragedyChi2 });

  return {
    study: 'tie-rules',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED, seeds: seedList,
      auctionTie: { p0: a0, p1: a1, chi2: auctionChi2 },
      tragedyTie: { p0: t0, p1: t1, chi2: tragedyChi2 },
    },
  };
}
