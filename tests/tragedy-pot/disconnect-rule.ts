// Unit правила отключившегося/AFK игрока R1–R7 (t56u, решение владельца,
// docs/balance/2026-12-07-disconnect-rule.md). In-process, виртуальные часы
// (tests/balance/engine), без сокетов — как calculate-pot.ts. Кандидатство
// победы (R3/R4) проверяется чистой determineWinner, остальное — через
// настоящий resolve (startTragedy/submitDeclaration/submitRequest). Формулы
// собираются из констант @party-game/shared (не хардкодим).
// Запуск: node orchestration/lib/check.mjs tests/tragedy-pot/disconnect-rule.ts
import {
  POT_LIMIT_GAP_FACTOR,
  RACCOON_SHARE_PERCENT,
  TRAGEDY_POT_MIN,
  potParamsForN,
  type ArtifactId,
} from '@party-game/shared';
import {
  determineWinner,
  peekRequest,
  startTragedy,
  submitDeclaration,
  submitRequest,
  type FinalePlayer,
} from '../../server/games/tragedy-of-commons';
import {
  BASE_SEED,
  destroySimRoom,
  fireUntil,
  initEngine,
  makeRoom,
  room,
  setConnected,
  waitTragedyDeclare,
  type SimRoom,
} from '../balance/engine';

const failures: string[] = [];

function check(cond: boolean, label: string): void {
  if (cond) {
    console.log(`ok: ${label}`);
  } else {
    failures.push(label);
    console.error(`FAIL: ${label}`);
  }
}

// k и margin — из таблицы potParamsForN(N) (t70u); для N=4/5 этих кейсов
// совпадают с константами t58u.
function limitOf(insights: readonly number[]): number {
  if (insights.length === 0) return 0;
  const gap = Math.max(...insights) - Math.min(...insights);
  return potParamsForN(insights.length).k * Math.sqrt(insights.length) + gap * POT_LIMIT_GAP_FACTOR;
}

function potOf(insights: readonly number[], effectiveSum: number): number {
  return Math.min(
    limitOf(insights),
    Math.max(TRAGEDY_POT_MIN, Math.floor((1 + potParamsForN(insights.length).margin) * effectiveSum)),
  );
}

// Раскладывает total по n игрокам (каждый ≤ 100 при total ≤ 100·n).
function splitShares(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => base + (i < total - base * n ? 1 : 0));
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
    seats: insights.map((v, i) => ({ insights: v, artifact: artifacts[i] ?? null })),
  });
  startTragedy(r.code);
  waitTragedyDeclare(r.code);
  return r;
}

function req(code: string, id: string) {
  return room(code).game.tragedy!.requests!.find((q) => q.playerId === id)!;
}

// Crafting FinalePlayer для чистой determineWinner (id произвольные).
function fp(
  id: string,
  capital: number,
  effective: number,
  opts: { artifact?: ArtifactId | null; defaulted?: boolean; excluded?: boolean } = {},
): FinalePlayer {
  return {
    id,
    artifact: opts.artifact ?? null,
    insights: capital,
    capital,
    request: effective,
    effectiveRequest: effective,
    ...(opts.defaulted ? { defaulted: true } : {}),
    ...(opts.excluded ? { excluded: true } : {}),
  };
}

const flat4 = [10, 10, 10, 10];

// ===== R1: явный запрос приоритетен, переживает отключение =====

function r1(): void {
  const r = declareRoom(4, flat4);
  try {
    [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    waitRequest(r.code);
    ok(submitRequest(r.code, r.ids[0], 25), 'request p0');
    setConnected(r.code, r.ids[0], false); // отключился ПОСЛЕ подачи
    [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
    waitResults(r.code);
    const q0 = req(r.code, r.ids[0]);
    check(
      q0.request === 25 && q0.effective === 25 && q0.defaulted !== true,
      'R1: поданный запрос 25 учтён как есть после отключения, без defaulted',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

// ===== R2: дефолт не подавшего, попавшего в снимок =====

function r2(): void {
  // R2a: объявил 30, отключился до запроса → request = effective = 30.
  {
    const r = declareRoom(4, flat4);
    try {
      [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      setConnected(r.code, r.ids[0], false);
      [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const q0 = req(r.code, r.ids[0]);
      check(
        q0.request === 30 && q0.effective === 30 && q0.defaulted === true,
        'R2a: объявил 30, не подал → request=effective=30, defaulted',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
  // R2b: не объявлял (дефолт fairShare), отключился → request = fairShare.
  {
    const r = declareRoom(4, flat4);
    try {
      [10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i + 1], v), 'declare'));
      waitRequest(r.code);
      const fair = Math.floor(limitOf(flat4) / 4);
      setConnected(r.code, r.ids[0], false);
      [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const q0 = req(r.code, r.ids[0]);
      check(
        q0.request === fair && q0.effective === fair && q0.defaulted === true,
        `R2b: дефолтное объявление → request=effective=fairShare ${fair}, defaulted`,
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
  // R2c: double_request, объявил 30, отключился → effective ×2 = 60.
  {
    const r = declareRoom(4, flat4, ['double_request']);
    try {
      [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      setConnected(r.code, r.ids[0], false);
      [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const q0 = req(r.code, r.ids[0]);
      check(
        q0.request === 30 && q0.effective === 60 && q0.defaulted === true,
        'R2c: double_request ×2 за поданное объявление → request 30, effective 60',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
  // R2d: double_request, НЕ объявлял → дефолт не удваивается.
  {
    const r = declareRoom(4, flat4, ['double_request']);
    try {
      [10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i + 1], v), 'declare'));
      waitRequest(r.code);
      const fair = Math.floor(limitOf(flat4) / 4);
      setConnected(r.code, r.ids[0], false);
      [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const q0 = req(r.code, r.ids[0]);
      check(
        q0.request === fair && q0.effective === fair && q0.defaulted === true,
        `R2d: double_request дефолт НЕ удваивается → effective ${fair} (не ${fair * 2})`,
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
}

// ===== R2/D2: AFK (подключён, не подал) — то же, что отключённый =====

function afk(): void {
  const r = declareRoom(4, flat4);
  try {
    [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    waitRequest(r.code);
    // p0 остаётся подключённым, но не подаёт запрос (AFK).
    [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
    waitResults(r.code);
    const me = room(r.code).players.find((p) => p.id === r.ids[0])!;
    check(me.connected === true, 'AFK: p0 остался подключённым');
    const q0 = req(r.code, r.ids[0]);
    check(
      q0.request === 30 && q0.effective === 30 && q0.defaulted === true,
      'R2/D2: AFK подключённый не подал → request=объявление 30, defaulted (как отключённый)',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

// ===== R3: вне снимка и без запроса → 0, вне кандидатов победы и енота =====

function r3(): void {
  // Чистая determineWinner: excluded не побеждает ни в одной ветке.
  const r = makeRoom(BASE_SEED, 2);
  try {
    // Взрыв: excluded с минимальным effective 0 не побеждает.
    const explode = [
      fp('out', 10, 0, { excluded: true }),
      fp('a', 10, 5),
      fp('b', 10, 20),
    ];
    check(
      determineWinner(r.code, explode, 25, 20) === 'a',
      'R3: взрыв — excluded (eff 0) вне кандидатов, победа у мин. среди остальных',
    );
    // Капитал: excluded с максимальным капиталом не побеждает.
    const capital = [
      fp('out', 100, 0, { excluded: true }),
      fp('a', 10, 5),
      fp('b', 20, 5),
    ];
    check(
      determineWinner(r.code, capital, 10, 20) === 'b',
      'R3: без взрыва — excluded (макс. капитал) вне кандидатов',
    );
    // Щит хаоса у excluded не спасает.
    const shield = [
      fp('out', 10, 0, { excluded: true, artifact: 'shield_chaos' }),
      fp('a', 10, 5),
      fp('b', 10, 20),
    ];
    check(
      determineWinner(r.code, shield, 25, 20) === 'a',
      'R3: щит хаоса у excluded не даёт победу (вне суженного пула)',
    );
    // Все excluded → победителя нет.
    check(
      determineWinner(r.code, [fp('out', 10, 0, { excluded: true })], 0, 20) === null,
      'R3: все excluded → winnerId null',
    );
  } finally {
    destroySimRoom(r.code);
  }

  // Интеграция через resolve: отключился до фиксации → 0/0, не defaulted, не побеждает.
  {
    const r = declareRoom(4, flat4);
    try {
      setConnected(r.code, r.ids[0], false); // до reveal → вне снимка
      [0, 0, 0].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i + 1], v), 'declare'));
      waitRequest(r.code);
      const snap = room(r.code).game.tragedy!;
      check(
        !snap.declarations.some((d) => d.playerId === r.ids[0]),
        'R3: отключённый до фиксации не в снимке объявлений',
      );
      // Сумма троих > pot → взрыв; excluded p0 (eff 0) не должен победить.
      const pot = snap.pot!;
      const each = Math.floor(pot / 3) + 1;
      [each, each, each].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      const q0 = t.requests!.find((q) => q.playerId === r.ids[0])!;
      check(
        q0.request === 0 && q0.effective === 0 && q0.defaulted !== true,
        'R3: вне снимка без запроса → request=effective=0, без defaulted (не R2)',
      );
      check(
        t.exploded === true && t.winnerId !== r.ids[0] && r.ids.slice(1).includes(t.winnerId!),
        'R3: при взрыве excluded не побеждает (победитель среди подавших)',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
}

// ===== R4: отключённый с дефолтом может победить по капиталу; тай-брейк =====

function r4(): void {
  // Чистая determineWinner: defaulted (не excluded) побеждает по капиталу.
  const r = makeRoom(BASE_SEED, 2);
  try {
    const players = [
      fp('drop', 50, 30, { defaulted: true }),
      fp('a', 10, 5),
    ];
    check(
      determineWinner(r.code, players, 35, 100) === 'drop',
      'R4: отключённый с дефолтом побеждает по макс. капиталу без взрыва',
    );
  } finally {
    destroySimRoom(r.code);
  }

  // Тай-брейк детерминирован при том же сиде (два помещения, один seed).
  const winners: string[] = [];
  for (let k = 0; k < 2; k++) {
    const rr = makeRoom(BASE_SEED, 2);
    try {
      const players = [fp('a', 10, 5), fp('b', 10, 5)];
      winners.push(determineWinner(rr.code, players, 10, 20)!);
    } finally {
      destroySimRoom(rr.code);
    }
  }
  check(
    winners[0] === winners[1] && winners[0] !== null,
    `R4: тай-брейк при том же сиде детерминирован (${winners[0]} === ${winners[1]})`,
  );

  // Интеграция: отключённый с дефолтом и макс. капиталом побеждает без взрыва.
  {
    const r = declareRoom(4, [50, 10, 10, 10]);
    try {
      [40, 0, 0, 0].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      setConnected(r.code, r.ids[0], false); // дефолт 40, капитал 50 (макс.)
      [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.exploded === false && t.winnerId === r.ids[0],
        'R4: отключённый с дефолтом и макс. капиталом побеждает без взрыва (интеграция)',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
}

// ===== R5: сумма включает дефолты; overDeclared для дефолта = 0 =====

function r5(): void {
  const r = declareRoom(4, flat4);
  try {
    [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    waitRequest(r.code);
    setConnected(r.code, r.ids[0], false); // дефолт 30
    // p1 превышает объявление (50 > 10 → +40); p2/p3 по 10.
    [50, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
    waitResults(r.code);
    const t = room(r.code).game.tragedy!;
    // totalRequests = 30 (дефолт p0) + 50 + 10 + 10 = 100.
    check(t.totalRequests === 100, `R5: сумма включает дефолт отключённого (100 = 30+50+10+10)`);
    check(
      t.overDeclaredCount === 1 && t.overDeclaredTotal === 40,
      'R5: overDeclared для дефолта = 0 (дефолт равен своей доле), превышение только p1 (+40)',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

// ===== R6: до раскрытия дефолт не виден =====

function r6(): void {
  const r = declareRoom(4, flat4, [null, 'soul_gaze']);
  try {
    [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    waitRequest(r.code);
    setConnected(r.code, r.ids[0], false); // не подал, отключён
    ok(submitRequest(r.code, r.ids[1], 10), 'request p1');
    const t = room(r.code).game.tragedy!;
    check(t.requestsCount === 1, 'R6: requestsCount считает только явные подачи (1, не 2)');
    check(t.requests === null, 'R6: сырые запросы не раскрыты до results (requests=null)');
    const peek = peekRequest(r.code, r.ids[1], r.ids[0]);
    check(
      peek.ok && peek.request === null,
      'R6: «Взгляд в душу» по не подавшему (отключённому) → null, дефолт не материализован',
    );
    [10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 2], v), 'request'));
    waitResults(r.code);
    const q0 = req(r.code, r.ids[0]);
    check(q0.defaulted === true, 'R6: дефолт появляется только в results');
  } finally {
    destroySimRoom(r.code);
  }
}

// ===== R7: енот берёт жертву только среди кандидатов =====

function r7(): void {
  // Excluded (вне снимка, без запроса) с мин. капиталом НЕ жертва енота.
  {
    const r = declareRoom(4, [1, 10, 20, 30], [null, null, null, 'raccoon_legacy']);
    try {
      setConnected(r.code, r.ids[0], false); // до reveal → вне снимка, капитал 1 (мин.)
      [0, 0, 0].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i + 1], v), 'declare'));
      waitRequest(r.code);
      [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(t.exploded === false, 'R7: без взрыва (сумма 30 ≤ pot)');
      const transfers = t.legacyTransfers!;
      check(
        transfers.length === 1 && transfers[0].fromId === r.ids[1] && transfers[0].toId === r.ids[3],
        'R7: жертва енота — беднейший среди кандидатов (p1), НЕ excluded p0',
      );
      check(
        !transfers.some((tr) => tr.fromId === r.ids[0]),
        'R7: excluded p0 не платит еноту',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
  // Отключённый с высоким дефолтом (в снимке) МОЖЕТ быть виновником взрыва.
  {
    const r = declareRoom(4, flat4, [null, null, null, 'raccoon_legacy']);
    try {
      [100, 0, 0, 0].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      setConnected(r.code, r.ids[0], false); // дефолт 100 (макс. effective)
      [30, 30, 30].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(t.exploded === true, 'R7: взрыв (100+90 > pot)');
      const transfers = t.legacyTransfers!;
      const expected = Math.floor((10 * RACCOON_SHARE_PERCENT) / 100);
      check(
        transfers.length === 1 && transfers[0].fromId === r.ids[0] && transfers[0].amount === expected,
        `R7: отключённый с дефолтом 100 — виновник взрыва, платит еноту ${expected}`,
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
}

// ===== reconnect в grace и подача запроса → R1 =====

function reconnect(): void {
  const r = declareRoom(4, flat4);
  try {
    [30, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    waitRequest(r.code);
    setConnected(r.code, r.ids[0], false);
    setConnected(r.code, r.ids[0], true); // reconnect в grace
    ok(submitRequest(r.code, r.ids[0], 25), 'request после reconnect');
    [10, 10, 10].forEach((v, i) => ok(submitRequest(r.code, r.ids[i + 1], v), 'request'));
    waitResults(r.code);
    const q0 = req(r.code, r.ids[0]);
    check(
      q0.request === 25 && q0.effective === 25 && q0.defaulted !== true,
      'reconnect: вернулся и подал 25 → явный запрос вытесняет дефолт (R1)',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

// ===== все отключились / остался один =====

function edge(): void {
  // Все отключились (в снимке): все дефолты → totalRequests = S, без взрыва.
  {
    const r = declareRoom(4, flat4);
    try {
      [10, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      const s = room(r.code).game.tragedy!.declaredSum!;
      r.ids.forEach((id) => setConnected(r.code, id, false));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.totalRequests === s && t.exploded === false,
        `все отключились: totalRequests = S = ${s} ≤ pot → без взрыва`,
      );
      check(
        t.requests!.every((q) => q.defaulted === true) && t.winnerId !== null,
        'все отключились: все запросы defaulted, победитель по капиталу есть',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
  // Остался один подключённый: дефолты остальных учтены, активный может взорвать.
  {
    const r = declareRoom(4, flat4);
    try {
      [10, 10, 10, 10].forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      const pot = room(r.code).game.tragedy!.pot!;
      [1, 2, 3].forEach((i) => setConnected(r.code, r.ids[i], false)); // дефолты по 10
      const active = pot - 30 + 1; // сумма дефолтов 30; активный добирает до взрыва
      ok(submitRequest(r.code, r.ids[0], active), 'request активного');
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.totalRequests === pot + 1 && t.exploded === true,
        `остался один: дефолты остальных (30) + запрос активного = pot+1 → взрыв`,
      );
      const q0 = req(r.code, r.ids[0]);
      check(
        q0.request === active && q0.defaulted !== true,
        'остался один: запрос активного явный, без defaulted',
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
}

function main(): void {
  initEngine();
  r1();
  r2();
  afk();
  r3();
  r4();
  r5();
  r6();
  r7();
  reconnect();
  edge();
  if (failures.length > 0) {
    console.error(`DISCONNECT RULE FAILED: ${failures.length} проверок`);
    process.exit(1);
  }
  console.log('DISCONNECT RULE PASSED');
}

main();
