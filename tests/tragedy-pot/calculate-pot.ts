// Unit «котёл с запасом» (t40u): чистая calculatePot и путь через
// startTragedy/submitDeclaration/submitRequest на виртуальных часах
// (tests/balance/engine), без сокетов. Формулы в ожиданиях собираются из
// констант @party-game/shared (MARGIN/MIN временные — не хардкодим).
// Запуск: node orchestration/lib/check.mjs tests/tragedy-pot/calculate-pot.ts
import {
  POT_LIMIT_GAP_FACTOR,
  POT_LIMIT_SQRT_COEFF,
  TRAGEDY_POT_MARGIN,
  TRAGEDY_POT_MIN,
  potParamsForN,
  type ArtifactId,
} from '@party-game/shared';
import {
  calculatePot,
  getMyDeclaration,
  setPotParamsForSim,
  startTragedy,
  submitDeclaration,
  submitRequest,
  type PotEntry,
} from '../../server/games/tragedy-of-commons';
import {
  BASE_SEED,
  destroySimRoom,
  fireUntil,
  initEngine,
  makeRoom,
  playTragedy,
  room,
  setConnected,
  waitTragedyDeclare,
  type SimRoom,
} from '../balance/engine';

// Симуляционный крючок setPotParamsForSim разрешён только в sim-режиме.
process.env.PARTY_GAME_SIM = '1';

const failures: string[] = [];

function check(cond: boolean, label: string): void {
  if (cond) {
    console.log(`ok: ${label}`);
  } else {
    failures.push(label);
    console.error(`FAIL: ${label}`);
  }
}

// k и margin — из таблицы potParamsForN(N) (t70u/t73u): N=3..8 совпадают с
// константами t58u, N=2/9/10 отличаются.
function limitOf(insights: readonly number[]): number {
  if (insights.length === 0) return 0;
  const gap = Math.max(...insights) - Math.min(...insights);
  return potParamsForN(insights.length).k * Math.sqrt(insights.length) + gap * POT_LIMIT_GAP_FACTOR;
}

function potOf(
  insights: readonly number[],
  effectiveSum: number,
  params?: { margin: number; min: number },
): number {
  const { margin, min } = params ?? { margin: potParamsForN(insights.length).margin, min: TRAGEDY_POT_MIN };
  return Math.min(limitOf(insights), Math.max(min, Math.floor((1 + margin) * effectiveSum)));
}

function entry(
  playerId: string,
  insights: number,
  declaration: number | null,
  hasDoubleRequest = false,
): PotEntry {
  return { playerId, insights, declaration, hasDoubleRequest };
}

// Раскладывает total по n игрокам (каждый ≤ 100 при total ≤ 100·n).
function splitShares(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => base + (i < total - base * n ? 1 : 0));
}

// Промежуточная сумма S: pot = floor((1+τ)·S) строго между MIN и L0 (без
// клампов). Подбирается из констант, чтобы кейс не ломался при смене τ.
function intermediateSum(insights: readonly number[]): number {
  const limit = limitOf(insights);
  for (let s = 1; s <= 400; s++) {
    const p = Math.floor((1 + TRAGEDY_POT_MARGIN) * s);
    if (p > TRAGEDY_POT_MIN && p < limit) return s;
  }
  throw new Error('нет промежуточной S между MIN и L0 (проверь константы/shared)');
}

function ok(res: { ok: boolean; error?: string }, what: string): void {
  if (!res.ok) throw new Error(`${what}: ${res.error}`);
}

function waitRequest(code: string): void {
  fireUntil(() => room(code).game.tragedy?.stage === 'request', 'стадии request');
}

function waitResults(code: string): void {
  fireUntil(() => room(code).game.phase === 'results', 'фазы results');
}

// Комната с заданными банками/артефактами, доведённая до стадии declare.
function declareRoom(
  n: number,
  insights: number[],
  artifacts: (ArtifactId | null)[] = [],
): SimRoom {
  const r = makeRoom(BASE_SEED, n, {
    entryPhase: 'auction_reveal',
    seats: insights.map((v, i) => ({
      insights: v,
      artifact: artifacts[i] ?? null,
    })),
  });
  startTragedy(r.code);
  waitTragedyDeclare(r.code);
  return r;
}

// ===== 1. Чистая calculatePot =====

function pureCases(): void {
  const flat4 = [10, 10, 10, 10];
  const ids4 = ['p0', 'p1', 'p2', 'p3'];

  // Все объявили 0 → pot = min(L0, MIN).
  {
    const snap = calculatePot(ids4.map((id, i) => entry(id, flat4[i], 0)));
    check(snap.limit === limitOf(flat4), `pure: L0 = ${POT_LIMIT_SQRT_COEFF}·√4 по банкам`);
    check(snap.sum === 0, 'pure: все 0 → S = 0');
    check(
      snap.pot === Math.min(limitOf(flat4), TRAGEDY_POT_MIN),
      `pure: все 0 → pot = min(L0, MIN) = ${snap.pot}`,
    );
  }
  // Все 100 → котёл упирается в лимит (N=4 целый, N=8 дробный).
  for (const n of [4, 8]) {
    const insights = Array(n).fill(10) as number[];
    const snap = calculatePot(insights.map((v, i) => entry(`p${i}`, v, 100)));
    check(snap.limit === limitOf(insights), `pure N=${n}: L0 из констант`);
    check(snap.pot === snap.limit, `pure N=${n}: все 100 → pot = L0 (${snap.pot})`);
  }
  // Промежуточная сумма → floor((1+margin)·S), без упора в MIN/L0.
  {
    const s = intermediateSum(flat4);
    const shares = splitShares(s, 4);
    const snap = calculatePot(ids4.map((id, i) => entry(id, flat4[i], shares[i])));
    check(snap.sum === s, `pure: S = ${s}`);
    check(
      snap.pot === Math.floor((1 + TRAGEDY_POT_MARGIN) * s) &&
        snap.pot > TRAGEDY_POT_MIN &&
        snap.pot < snap.limit,
      `pure: промежуточная сумма → floor((1+m)·S) = ${snap.pot}`,
    );
  }
  // MIN > L0 через params → pot = L0 (кламп сверху главнее).
  {
    const params = { margin: TRAGEDY_POT_MARGIN, min: 1000 };
    const snap = calculatePot(ids4.map((id, i) => entry(id, flat4[i], 0)), params);
    check(snap.pot === snap.limit, `pure: MIN > L0 → pot = L0 (${snap.pot})`);
  }
  // double_request ×2 в S, сырое share в публичных declarations.
  {
    const snap = calculatePot([
      entry('p0', 10, 30, true),
      entry('p1', 10, 10),
      entry('p2', 10, 10),
      entry('p3', 10, 10),
    ]);
    check(snap.sum === 90, `pure: double_request 30 → S = 60+30 = ${snap.sum}`);
    check(
      snap.declarations[0].share === 30 && snap.declarations[0].defaulted !== true,
      'pure: в declarations сырое share 30 (без ×2)',
    );
    check(snap.pot === potOf(flat4, 90), `pure: pot от удвоенной суммы = ${snap.pot}`);
  }
  // Не подал → справедливая доля floor(L0/N), defaulted, не ×2.
  {
    const fair = Math.floor(limitOf(flat4) / 4);
    const snap = calculatePot([
      entry('p0', 10, null, true),
      entry('p1', 10, 10),
      entry('p2', 10, 10),
      entry('p3', 10, 10),
    ]);
    check(
      snap.declarations[0].share === fair && snap.declarations[0].defaulted === true,
      `pure: defaulted → floor(L0/N) = ${fair}, флаг true`,
    );
    check(snap.sum === fair + 30, `pure: дефолт не удваивается даже с double_request (S=${snap.sum})`);
  }
  // Дробный L0 (N=8): pot = L0 нецелый, сравнение на границе целых сумм.
  {
    const insights = Array(8).fill(10) as number[];
    const snap = calculatePot(insights.map((v, i) => entry(`p${i}`, v, 100)));
    check(
      !Number.isInteger(snap.limit) && snap.pot === snap.limit,
      `pure N=8: дробный L0 = ${snap.limit}, pot не округляется`,
    );
    check(
      Math.floor(snap.limit) <= snap.pot && Math.floor(snap.limit) + 1 > snap.pot,
      'pure N=8: floor(L0) ≤ pot < floor(L0)+1 — граница взрыва корректна',
    );
  }
}

// ===== 2. Поток через настоящие submitDeclaration/submitRequest =====

function flowCases(): void {
  const flat4 = [10, 10, 10, 10];

  // Все объявили 0, все запросили 0 → взрыв без победителя.
  {
    const r = makeRoom(BASE_SEED, 4, {
      entryPhase: 'auction_reveal',
      seats: flat4.map((v) => ({ insights: v })),
    });
    try {
      const state = playTragedy(r, [0, 0, 0, 0], [0, 0, 0, 0]);
      const t = state.game.tragedy!;
      check(t.pot === Math.min(limitOf(flat4), TRAGEDY_POT_MIN), 'flow: все 0 → pot = min(L0, MIN)');
      check(
        t.exploded === true && t.winnerId === null && t.totalRequests === 0,
        'flow: все запросили 0 → взрыв без победителя',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Все 100 → pot = L0; граница sum == pot / pot+1 при целом L0 (N=4).
  {
    const r = makeRoom(BASE_SEED, 4, {
      entryPhase: 'auction_reveal',
      seats: flat4.map((v) => ({ insights: v })),
    });
    try {
      const state = playTragedy(r, [100, 100, 100, 100], splitShares(limitOf(flat4), 4));
      const t = state.game.tragedy!;
      check(t.pot === limitOf(flat4), `flow N=4: все 100 → pot = L0 = ${t.pot}`);
      check(t.exploded === false && t.totalRequests === t.pot, 'flow N=4: sum == pot → без взрыва (строгое >)');
    } finally {
      destroySimRoom(r.code);
    }
  }
  {
    const r = makeRoom(BASE_SEED, 4, {
      entryPhase: 'auction_reveal',
      seats: flat4.map((v) => ({ insights: v })),
    });
    try {
      const state = playTragedy(r, [100, 100, 100, 100], splitShares(limitOf(flat4) + 1, 4));
      const t = state.game.tragedy!;
      check(t.exploded === true && t.totalRequests === (t.pot ?? 0) + 1, 'flow N=4: pot+1 → взрыв');
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Дробный L0 (N=8): floor(L0) ≤ pot < floor(L0)+1 (границы из констант).
  {
    const flat8 = Array(8).fill(10) as number[];
    const floor8 = Math.floor(limitOf(flat8));
    for (const c of [
      { requests: splitShares(floor8, 8), exploded: false, label: `${floor8} ≤ дробный pot` },
      { requests: splitShares(floor8 + 1, 8), exploded: true, label: `${floor8 + 1} > дробный pot` },
    ]) {
      const r = makeRoom(BASE_SEED, 8, {
        entryPhase: 'auction_reveal',
        seats: flat8.map((v) => ({ insights: v })),
      });
      try {
        const state = playTragedy(r, Array(8).fill(100), c.requests);
        const t = state.game.tragedy!;
        check(t.pot === limitOf(flat8), `flow N=8: pot = дробный L0 (${t.pot})`);
        check(t.exploded === c.exploded, `flow N=8: ${c.label} → exploded=${c.exploded}`);
      } finally {
        destroySimRoom(r.code);
      }
    }
  }

  // Промежуточная сумма: pot = floor((1+m)·S) < L0; граница вокруг pot.
  {
    const s = intermediateSum(flat4);
    const shares = splitShares(s, 4);
    const expected = potOf(flat4, s);
    for (const delta of [0, 1]) {
      const r = makeRoom(BASE_SEED, 4, {
        entryPhase: 'auction_reveal',
        seats: flat4.map((v) => ({ insights: v })),
      });
      try {
        // Сумма запросов expected+delta раскладывается по 4 игрокам (≤100).
        const total = expected + delta;
        const base = Math.floor(total / 4);
        const requests = [0, 1, 2, 3].map((i) => base + (i < total - base * 4 ? 1 : 0));
        const state = playTragedy(r, shares, requests);
        const t = state.game.tragedy!;
        check(t.pot === expected, `flow: промежуточный S=${s} → pot = ${expected}`);
        check(t.declaredSum === s, `flow: declaredSum = S = ${s}`);
        check(
          t.exploded === (delta === 1),
          `flow: sum = pot${delta ? '+1' : ''} → exploded=${delta === 1}`,
        );
      } finally {
        destroySimRoom(r.code);
      }
    }
  }

  // MIN > L0 через setPotParamsForSim: pot = L0; после сброса — снова MIN.
  {
    setPotParamsForSim({ margin: TRAGEDY_POT_MARGIN, min: 1000 });
    try {
      const r = makeRoom(BASE_SEED, 4, {
        entryPhase: 'auction_reveal',
        seats: flat4.map((v) => ({ insights: v })),
      });
      try {
        const state = playTragedy(r, [0, 0, 0, 0], [10, 10, 10, 10]);
        check(
          state.game.tragedy!.pot === limitOf(flat4),
          'flow: setPotParamsForSim(min > L0) → pot = L0',
        );
      } finally {
        destroySimRoom(r.code);
      }
    } finally {
      setPotParamsForSim(null);
    }
    const r = makeRoom(BASE_SEED, 4, {
      entryPhase: 'auction_reveal',
      seats: flat4.map((v) => ({ insights: v })),
    });
    try {
      const state = playTragedy(r, [0, 0, 0, 0], [10, 10, 10, 10]);
      check(
        state.game.tragedy!.pot === Math.min(limitOf(flat4), TRAGEDY_POT_MIN),
        'flow: после setPotParamsForSim(null) снова константы shared',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // double_request: ×2 в S и в effectiveRequest, сырое share в declarations.
  {
    const r = declareRoom(4, flat4, ['double_request']);
    try {
      [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      const reveal = room(r.code).game.tragedy!;
      check(reveal.declaredSum === 90, `flow: double_request 30 → declaredSum = ${reveal.declaredSum}`);
      check(
        reveal.declarations.find((d) => d.playerId === r.ids[0])?.share === 30,
        'flow: публичное declaration — сырое 30, без ×2',
      );
      check(reveal.pot === potOf(flat4, 90), `flow: pot от удвоенной суммы = ${reveal.pot}`);
      // Сумма effective == pot: держатель ×2 даёт raw floor(pot/4) → effective
      // ×2, остаток раскладывается по троим (раскладка из pot, не хардкод).
      const pot = reveal.pot!;
      const holderRaw = Math.floor(pot / 4);
      const raws = [holderRaw, ...splitShares(pot - 2 * holderRaw, 3)];
      raws.forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      const mine = t.requests!.find((q) => q.playerId === r.ids[0])!;
      check(
        mine.request === holderRaw && mine.effective === holderRaw * 2,
        `flow: запрос держателя ×2: raw ${holderRaw}, effective ${holderRaw * 2}`,
      );
      check(
        t.totalRequests === (t.pot ?? 0) && t.exploded === false,
        'flow: сумма effective == pot → без взрыва',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Не подал, но подключён → дефолт floor(L0/N) с флагом defaulted.
  // Заодно overDeclaredCount/Total: сырые запросы против сырых объявлений
  // (для defaulted — против подставленной справедливой доли).
  {
    const r = declareRoom(4, flat4);
    try {
      [10, 20, 30].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      const reveal = room(r.code).game.tragedy!;
      const fair = Math.floor(limitOf(flat4) / 4);
      const d3 = reveal.declarations.find((d) => d.playerId === r.ids[3])!;
      check(d3.share === fair && d3.defaulted === true, `flow: не подал → share ${fair}, defaulted=true`);
      const s = 10 + 20 + 30 + fair;
      check(reveal.declaredSum === s && reveal.pot === potOf(flat4, s), 'flow: дефолт входит в S и котёл');
      // Превышения: p0 +35, p1 +24, p2 +14; defaulted p3: fair+5 > fair → +5.
      [45, 44, 44, fair + 5].forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.overDeclaredCount === 4 && t.overDeclaredTotal === 35 + 24 + 14 + 5,
        `flow: overDeclaredCount/Total = 4/${35 + 24 + 14 + 5} (включая defaulted)`,
      );
      check(t.exploded === true, 'flow: сумма запросов > pot → взрыв');
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Отключился до фиксации → вне снимка: N и gap без него.
  {
    const r = declareRoom(5, [15, 10, 10, 10, 1000]);
    try {
      [100, 100, 100, 100].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      setConnected(r.code, r.ids[4], false);
      waitRequest(r.code);
      const reveal = room(r.code).game.tragedy!;
      const expectedLimit = limitOf([15, 10, 10, 10]);
      check(reveal.limit === expectedLimit, `flow: отключён до фиксации → L0 без него = ${expectedLimit}`);
      check(
        reveal.declarations.length === 4 && !reveal.declarations.some((d) => d.playerId === r.ids[4]),
        'flow: отключённый до фиксации не в снимке объявлений',
      );
      check(reveal.pot === expectedLimit, 'flow: все 100 → pot = усечённый L0');
      const safeTotal = Math.floor(expectedLimit);
      splitShares(safeTotal, 4).forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.totalRequests === safeTotal && t.exploded === false,
        `flow: ${safeTotal} ≤ дробный L0 ${expectedLimit} → без взрыва`,
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Отключился после фиксации → pot не меняется; R2 (t56u): запрос = его
  // объявление (defaulted), дефолт входит в сумму запросов.
  {
    const r = declareRoom(4, flat4);
    try {
      const shares = [10, 20, 30, 40];
      shares.forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      const fixedPot = room(r.code).game.tragedy!.pot!;
      setConnected(r.code, r.ids[3], false);
      // Сумма effective == pot: дефолт отключённого (40) + раскладка остатка
      // по троим подключённым (из pot, не хардкод).
      splitShares(fixedPot - shares[3], 3).forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(t.pot === fixedPot, `flow: отключение после фиксации не меняет pot (${fixedPot})`);
      const d3 = t.requests!.find((q) => q.playerId === r.ids[3])!;
      check(
        d3.request === shares[3] && d3.effective === shares[3] && d3.defaulted === true,
        `flow: R2 запрос отключённого = объявление ${shares[3]}, defaulted=true`,
      );
      check(
        t.totalRequests === fixedPot && t.exploded === false,
        'flow: сумма с дефолтом отключённого == pot → без взрыва',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Повторное объявление → ok:false, значение не изменилось.
  {
    const r = declareRoom(4, flat4);
    try {
      ok(submitDeclaration(r.code, r.ids[0], 30), 'первое объявление');
      const again = submitDeclaration(r.code, r.ids[0], 50);
      check(again.ok === false, 'flow: повторное объявление → ok:false');
      check(getMyDeclaration(r.code, r.ids[0]) === 30, 'flow: значение после повторной попытки не изменилось');
      [10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i + 1], v), 'declare'));
      waitRequest(r.code);
      const reveal = room(r.code).game.tragedy!;
      check(
        reveal.declarations.find((d) => d.playerId === r.ids[0])?.share === 30,
        'flow: в снимок ушло первое объявление 30',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Победитель без взрыва — максимальный капитал (уникальный).
  {
    const r = makeRoom(BASE_SEED, 4, {
      entryPhase: 'auction_reveal',
      seats: [15, 10, 10, 10].map((v) => ({ insights: v })),
    });
    try {
      const state = playTragedy(r, [0, 0, 0, 0], [50, 50, 0, 0]);
      const t = state.game.tragedy!;
      check(
        t.exploded === false && t.winnerId === r.ids[0],
        'flow: без взрыва победитель — макс. капитал',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Победитель при взрыве — мин. effectiveRequest (не сырой request).
  {
    const r = declareRoom(4, flat4, ['double_request']);
    try {
      [0, 0, 0, 0].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      // raw: 15/20/25/30; effective: 30/20/25/30 → минимум у p1 (20).
      [15, 20, 25, 30].forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.exploded === true && t.winnerId === r.ids[1],
        'flow: при взрыве победитель — мин. effectiveRequest (double ×2 учтён)',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }

  // Щит хаоса: при взрыве победитель только среди держателей щита.
  {
    const r = declareRoom(4, flat4, [null, null, 'shield_chaos']);
    try {
      [0, 0, 0, 0].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      // Минимальный запрос у p3 (30), но щит у p2 (40) → победитель p2.
      [51, 50, 40, 30].forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.exploded === true && t.winnerId === r.ids[2],
        'flow: щит хаоса спасает держателя при взрыве (не мин. запрос)',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
}

function main(): void {
  initEngine();
  pureCases();
  flowCases();
  if (failures.length > 0) {
    console.error(`CALCULATE POT FAILED: ${failures.length} проверок`);
    process.exit(1);
  }
  console.log('CALCULATE POT PASSED');
}

main();