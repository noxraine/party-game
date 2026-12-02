// Экран позиции перед «Трагедией общин»: три обязательных блока проверок.
// 1. Приватность: на КАЖДОМ входящем пакете сокета (onAny + room:state) в фазе
//    tragedy_position хост не получает position/банки/ранги, игрок — только
//    своё position; сценарии «уникальный лидер + отстающие» и «ничья всех».
// 2. Тайминг: timerEndsAt - serverTime ровно TRAGEDY_POSITION_DURATION_MS на
//    переходном пакете (сервер морозит now в рамках таймера), авто-переход в
//    act3_tragedy/declare без game:next и действий клиентов, не раньше срока.
// 3. Анонимность: мотивационные тексты клиента (продублированы из JSX
//    TragedyPositionScreen и сверены с исходником) без имён и шаблонов;
//    в живых payload поддерево tragedy не содержит имён и id игроков.
// Запуск: node orchestration/lib/check.mjs tests/tragedy-position/position-views.ts
import fs from 'node:fs';
import {
  SyncTracker,
  TRAGEDY_POSITION_DURATION_MS,
  type Room,
  type StateMeta,
} from '@party-game/shared';
import { connect, die, emit, wait, waitFor } from '../lib/net';
import { startSeededServer } from '../lib/server';
import { checkPrivacy } from '../lib/privacy';

const NAMES = ['Анна', 'Борис', 'Виктор', 'Дарья'] as const;
const N = NAMES.length;
// Ставки аукциона сгорают у всех. Сценарий A: банки 10/9/8/7 (+8 победителю
// Дарье, если бокс — «Золотая жила»): уникальный лидер гарантирован при любом
// артефакте. Сценарий B: все ставки 0 → бокса нет, банки равны → ничья всех.
const BIDS_LEADER = [0, 1, 2, 3];
const BIDS_TIED = [0, 0, 0, 0];
const FOCAL_ANSWER = 'кот';
const FOCAL_MAJORITY_POINTS = 10;
const GOLD_VEIN_POINTS = 8;

interface Viewer {
  name: string;
  role: 'host' | 'player';
  playerId: string;
  state: Room | null;
  // Последний пакет фазы позиции: после авто-перехода в declare position
  // больше не приходит, роли/gap сверяются по этому снапшоту.
  positionState: Room | null;
  lastPhase: string;
  // Локальное время получения первого пакета tragedy_position / declare.
  positionAt: number | null;
  declareAt: number | null;
  // timerEndsAt - serverTime на первом пакете фазы позиции.
  transitionMs: number | null;
}

function makeViewer(name: string, role: 'host' | 'player', playerId = ''): Viewer {
  return {
    name,
    role,
    playerId,
    state: null,
    positionState: null,
    lastPhase: 'lobby',
    positionAt: null,
    declareAt: null,
    transitionMs: null,
  };
}

// Обход всех ключей объекта: считаем position/gap и ловим ранги/списки мест.
function scanKeys(
  value: unknown,
  counts: { position: number; gap: number },
  onForbidden: (key: string) => void,
): void {
  if (Array.isArray(value)) {
    for (const item of value) scanKeys(item, counts, onForbidden);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'position') counts.position += 1;
    if (key === 'gap') counts.gap += 1;
    if (/leaderid|rank|standing|positions|leaderboard/i.test(key)) onForbidden(key);
    scanKeys(child, counts, onForbidden);
  }
}

function containsName(text: string): string | null {
  for (const name of NAMES) if (text.includes(name)) return name;
  return null;
}

function inspectPosition(v: Viewer, s: Room, playerIds: readonly string[]): void {
  if (s.game.phase !== 'tragedy_position') return;
  const tr = s.game.tragedy;
  if (!tr) die(`FAIL: ${v.name} получил tragedy_position без tragedy`);
  if (tr.stage !== 'position') {
    die(`FAIL: ${v.name} в tragedy_position stage=${tr.stage} != position`);
  }
  const trText = JSON.stringify(tr);
  const nameInTragedy = containsName(trText);
  if (nameInTragedy !== null) {
    die(`PRIVACY_VIOLATION: ${v.name} получил имя ${nameInTragedy} внутри tragedy в фазе позиции`);
  }
  for (const pid of playerIds) {
    if (pid && trText.includes(pid)) {
      die(`PRIVACY_VIOLATION: ${v.name} получил id игрока ${pid} внутри tragedy в фазе позиции`);
    }
  }
  const counts = { position: 0, gap: 0 };
  scanKeys(s, counts, (key) =>
    die(`PRIVACY_VIOLATION: ${v.name} получил поле рангов/списка мест «${key}» в фазе позиции`),
  );
  if (v.role === 'host') {
    if (tr.position !== undefined) {
      die(`PRIVACY_VIOLATION: ТВ получил tragedy.position в фазе позиции`);
    }
    if (counts.position !== 0 || counts.gap !== 0) {
      die(`PRIVACY_VIOLATION: ТВ получил position/gap поля (${counts.position}/${counts.gap}) в фазе позиции`);
    }
    for (const p of s.players) {
      if (p.insights !== 0 || p.score !== 0) {
        die(`PRIVACY_VIOLATION: ТВ видит банк/score ${p.name}: ${p.insights}/${p.score} в фазе позиции`);
      }
    }
    return;
  }
  const mine = tr.position;
  if (!mine) die(`FAIL: ${v.name} не получил своё position в фазе позиции`);
  if (counts.position !== 1 || counts.gap !== 1) {
    die(`PRIVACY_VIOLATION: ${v.name} получил ${counts.position} position / ${counts.gap} gap полей (ожидалось 1/1 — только своё)`);
  }
  if (!Number.isInteger(mine.gap) || mine.gap < 0) {
    die(`FAIL: ${v.name} gap=${mine.gap} не целое неотрицательное`);
  }
  if (mine.role === 'tied' && mine.gap !== 0) {
    die(`FAIL: ${v.name} tied с gap=${mine.gap} != 0`);
  }
  for (const p of s.players) {
    if (p.id === v.playerId) continue;
    if (p.insights !== 0 || p.score !== 0) {
      die(`PRIVACY_VIOLATION: ${v.name} видит банк/score другого игрока ${p.name}: ${p.insights}/${p.score} в фазе позиции`);
    }
  }
}

function attach(
  v: Viewer,
  s: Awaited<ReturnType<typeof connect>>,
  playerIds: readonly string[],
): void {
  const tracker = new SyncTracker();
  // Перехват ВСЕХ входящих событий, не только room:state: любой другой пакет
  // в фазе позиции не должен нести position/gap/ранги/имена.
  s.onAny((event: string, ...args: unknown[]) => {
    if (event === 'room:state') return; // инспекция ниже, по полному payload
    if (v.lastPhase !== 'tragedy_position') return;
    const text = JSON.stringify(args);
    const counts = { position: 0, gap: 0 };
    scanKeys(args, counts, (key) =>
      die(`PRIVACY_VIOLATION: ${v.name} получил поле «${key}» в событии ${event} в фазе позиции`),
    );
    if (counts.position !== 0 || counts.gap !== 0) {
      die(`PRIVACY_VIOLATION: ${v.name} получил position/gap в событии ${event} в фазе позиции`);
    }
    const name = containsName(text);
    if (name !== null) {
      die(`PRIVACY_VIOLATION: ${v.name} получил имя ${name} в событии ${event} в фазе позиции`);
    }
  });
  s.on('room:state', (state: Room, meta?: StateMeta) => {
    const res = tracker.accept(state, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: ${v.name} ${res.status} (seq=${meta?.seq}, фаза ${state.game.phase})`);
    }
    const phase = state.game.phase;
    if (phase === 'tragedy_position') {
      v.positionState = state;
      if (v.positionAt === null) {
        v.positionAt = Date.now();
        v.transitionMs =
          state.game.timerEndsAt === null ? null : state.game.timerEndsAt - state.game.serverTime;
      }
    }
    if (phase === 'act3_tragedy' && v.declareAt === null) {
      v.declareAt = Date.now();
      if (v.positionAt === null) {
        die(`FAIL: ${v.name} получил declare, минуя tragedy_position`);
      }
      if (Date.now() - v.positionAt < TRAGEDY_POSITION_DURATION_MS - 200) {
        die(`FAIL: ${v.name} declare раньше срока: через ${Date.now() - v.positionAt}ms < 10000ms`);
      }
    }
    v.lastPhase = phase;
    v.state = state;
    checkPrivacy({ name: v.name, role: v.role, playerId: v.playerId }, state);
    inspectPosition(v, state, playerIds);
  });
}

interface Scenario {
  label: string;
  bids: readonly number[];
  expectTied: boolean;
}

// Детектор замирания машины: максимальный промежуток между тиками interval.
// Если событийный цикл теста простаивал >2с, опоздание авто-перехода объясняется
// паузой машины (сторож сервера догоняет по стенным часам), а не таймером.
function trackEventLoopGap(): () => number {
  let last = Date.now();
  let maxGap = 0;
  const t = setInterval(() => {
    const now = Date.now();
    if (now - last > maxGap) maxGap = now - last;
    last = now;
  }, 200);
  return () => {
    clearInterval(t);
    return maxGap;
  };
}

async function runScenario(scenario: Scenario): Promise<void> {
  const sockets: Awaited<ReturnType<typeof connect>>[] = [];
  const playerIds: string[] = [];
  const host = makeViewer(`${scenario.label}/ТВ`, 'host');
  const players: Viewer[] = [];
  try {
    const hostSocket = await connect();
    sockets.push(hostSocket);
    attach(host, hostSocket, playerIds);
    const created = await emit(hostSocket, 'room:create', { duration: 10 });
    if (!created.ok || !created.code) die(`FAIL: room:create ${scenario.label}: ${created.error}`);
    const code = created.code;

    for (let i = 0; i < N; i++) {
      const s = await connect();
      sockets.push(s);
      const joined = await emit(s, 'room:join', { code, name: NAMES[i] });
      if (!joined.ok || !joined.playerId) die(`FAIL: join ${NAMES[i]}: ${joined.error}`);
      playerIds.push(joined.playerId);
      const v = makeViewer(`${scenario.label}/${NAMES[i]}`, 'player', joined.playerId);
      attach(v, s, playerIds);
      players.push(v);
    }
    const viewers = [host, ...players];
    console.log(`ok: ${scenario.label} — комната ${code}, ТВ + ${NAMES.join(', ')}`);

    const started = await emit(hostSocket, 'game:start');
    if (!started.ok) die(`FAIL: game:start ${scenario.label}: ${started.error}`);
    await waitFor(
      () => viewers.every((v) => v.state?.game.phase === 'act1_focal'),
      // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
      45_000,
      `${scenario.label}: act1_focal у всех`,
    );
    // duration=10 → один раунд (всегда focal) → аукцион → финал.
    for (let i = 0; i < N; i++) {
      const ack = await emit(sockets[i + 1], 'focal:answer', { answer: FOCAL_ANSWER });
      if (!ack.ok) die(`FAIL: focal:answer ${NAMES[i]}: ${ack.error}`);
    }
    await waitFor(
      () => host.state?.game.phase === 'auction',
      // Тестовый запас на паузу машины (~15–30с на каждый из двух таймеров:
      // early reveal 2с и reveal 12с), не длительность фазы.
      90_000,
      `${scenario.label}: auction (reveal 12с после досрочного раскрытия)`,
    );
    for (let i = 0; i < N; i++) {
      const ack = await emit(sockets[i + 1], 'auction:bid', { bid: scenario.bids[i] });
      if (!ack.ok) die(`FAIL: auction:bid ${NAMES[i]}: ${ack.error}`);
    }
    // Запас на нагрузку CPU и паузу машины (~15–30с на таймер): таймеры
    // сервера могут тикать позже. Это тестовый запас, не длительность фазы.
    await waitFor(
      () => viewers.every((v) => v.state?.game.phase === 'tragedy_position'),
      120_000,
      `${scenario.label}: tragedy_position у всех (аукцион 20с + вскрытие 8с)`,
    );
    console.log(`ok: ${scenario.label} — tragedy_position у всех, инспекция каждого пакета включена`);

    // ===== Блок 2: тайминг =====
    if (TRAGEDY_POSITION_DURATION_MS !== 10_000) {
      die(`FAIL: TRAGEDY_POSITION_DURATION_MS=${TRAGEDY_POSITION_DURATION_MS} != 10000`);
    }
    // Сразу после входа в фазу: переходный пакет обязан быть обработан
    // (positionAt записан) и нести таймер (transitionMs не null).
    for (const v of viewers) {
      if (v.positionAt === null) {
        die(`FAIL: ${v.name} в tragedy_position, но positionAt не записан — переходный пакет не обработан`);
      }
      if (v.transitionMs === null) {
        die(`FAIL: ${v.name} в tragedy_position без timerEndsAt (transitionMs=null) на переходном пакете`);
      }
      if (v.transitionMs !== TRAGEDY_POSITION_DURATION_MS) {
        die(`FAIL: ${v.name} таймер позиции ${v.transitionMs}ms != ровно ${TRAGEDY_POSITION_DURATION_MS}ms (timerEndsAt - serverTime на переходном пакете)`);
      }
    }
    console.log(`ok: ${scenario.label} — timerEndsAt - serverTime ровно 10000ms на переходном пакете у всех`);
    // До истечения срока фаза обязана оставаться tragedy_position. Ждём
    // прицельно до 8.6с от первого пакета позиции, без polling-таймаута
    // (waitFor с жёстким лимитом мог сорваться планировщиком под нагрузкой).
    // Если планировщик проскочил окно, ранний declare уже пойман guard'ом
    // в обработчике room:state — промежуточную проверку пропускаем.
    const stopGapTrack = trackEventLoopGap();
    const remainMs = host.positionAt! + 8_600 - Date.now();
    if (remainMs > 0) await wait(remainMs);
    if (Date.now() - host.positionAt! < TRAGEDY_POSITION_DURATION_MS - 200) {
      for (const v of viewers) {
        if (v.lastPhase !== 'tragedy_position' || v.declareAt !== null) {
          die(`FAIL: ${v.name} фаза ${v.lastPhase} до истечения 10с (declareAt=${v.declareAt})`);
        }
      }
      console.log(`ok: ${scenario.label} — на ~8.6с фаза всё ещё tragedy_position, declare не наступил`);
    } else {
      console.log(`ok: ${scenario.label} — окно 8.6с проскочено планировщиком, ранний declare контролирует guard обработчика`);
    }
    // Никто не шлёт game:next и не действует — переход только по таймеру.
    await waitFor(
      () => viewers.every((v) => v.state?.game.phase === 'act3_tragedy' && v.state.game.tragedy?.stage === 'declare'),
      // Тестовый запас на паузу машины (~15–30с опоздания сторожа), не
      // длительность фазы (сама фаза — 10с, из них ~8.6с уже выждано выше).
      60_000,
      `${scenario.label}: авто-переход в act3_tragedy/declare`,
    );
    const maxGap = stopGapTrack();
    for (const v of viewers) {
      const elapsed = (v.declareAt ?? 0) - (v.positionAt ?? 0);
      // Ранний переход недопустим всегда; опоздание сверх ±200мс допустимо
      // только при зафиксированной паузе машины (maxGap > 2с). Точность
      // серверного таймера при этом проверена выше: transitionMs === 10000.
      if (elapsed < TRAGEDY_POSITION_DURATION_MS - 200) {
        die(`FAIL: ${v.name} авто-переход раньше срока: ${elapsed}ms < 9800ms`);
      }
      if (elapsed > TRAGEDY_POSITION_DURATION_MS + 200) {
        if (maxGap <= 2000) {
          die(`FAIL: ${v.name} авто-переход через ${elapsed}ms, ожидалось 10000±200ms (паузы машины не было, maxGap=${maxGap}ms)`);
        }
        console.log(`note: ${v.name} авто-переход через ${elapsed}ms — опоздание сторожа после паузы машины (maxGap=${maxGap}ms)`);
      }
    }
    console.log(`ok: ${scenario.label} — авто-переход в declare без game:next за 10000±200ms по часам теста (или позже только при паузе машины)`);

    // ===== Блок 1: корректность ролей и gap по банкам из собственных view =====
    const banks = players.map((v) => {
      const me = v.positionState!.players.find((p) => p.id === v.playerId)!;
      const expected =
        FOCAL_MAJORITY_POINTS -
        scenario.bids[players.indexOf(v)] +
        (me.artifact === 'gold_vein' ? GOLD_VEIN_POINTS : 0);
      if (me.insights !== expected) {
        die(`FAIL: ${v.name} свой банк ${me.insights} != ожидаемый ${expected} (фокальные − ставка + жила)`);
      }
      return me.insights;
    });
    const max = Math.max(...banks);
    const second = Math.max(...banks.filter((b) => b < max), -1);
    const leaders = banks.filter((b) => b === max).length;
    if (scenario.expectTied) {
      if (leaders !== N) die(`FAIL: ${scenario.label} банки [${banks.join(',')}] — ожидалась ничья всех`);
    } else if (leaders !== 1) {
      die(`FAIL: ${scenario.label} банки [${banks.join(',')}] — ожидался уникальный лидер`);
    }
    players.forEach((v, i) => {
      const pos = v.positionState!.game.tragedy!.position!;
      const expectedRole = scenario.expectTied ? 'tied' : banks[i] === max ? 'leader' : 'behind';
      const expectedGap = scenario.expectTied ? 0 : banks[i] === max ? max - second : max - banks[i];
      if (pos.role !== expectedRole || pos.gap !== expectedGap) {
        die(`FAIL: ${v.name} position ${pos.role}/${pos.gap} != ${expectedRole}/${expectedGap} (банки [${banks.join(',')}])`);
      }
    });
    console.log(
      `ok: ${scenario.label} — банки [${banks.join(',')}], роли и gap верны у всех (${scenario.expectTied ? 'ничья всех, gap=0' : `лидер gap=${max - second}, отстающие до лидера`})`,
    );
    // Хост после стабилизации: ни position, ни банков.
    inspectPosition(host, host.positionState!, playerIds);

    hostSocket.emit('room:leave');
    await wait(200);
    console.log(`${scenario.label} PASSED`);
  } finally {
    for (const s of sockets) s.disconnect();
  }
}

// ===== Блок 3: анонимность мотивационных текстов =====
// Строки продублированы из client-player/src/App.tsx (TragedyPositionScreen,
// JSX, не экспортируется) и ниже сверяются с исходником посимвольно.
type Position = { role: 'leader' | 'tied' | 'behind'; gap: number };

function headline(position: Position | undefined): string {
  return !position
    ? 'Финал начинается'
    : position.role === 'tied'
      ? 'Вы делите первое место'
      : position.role === 'leader'
        ? `Ты впереди на ${position.gap} Инсайтов`
        : `Ты отстаёшь на ${position.gap}`;
}

function motivation(position: Position | undefined): string | null {
  return !position
    ? null
    : position.role === 'tied'
      ? 'Один неосторожный запрос всё решит.'
      : position.role === 'leader'
        ? position.gap <= 5
          ? 'Отрыв хрупкий — котёл легко взорвать.'
          : position.gap <= 15
            ? 'Не жадничай: финал ещё можно отдать.'
            : 'Финал в твоих руках. Скромный запрос сохранит отрыв.'
        : position.gap <= 5
          ? 'Ещё можно догнать.'
          : position.gap <= 15
            ? 'Рискни или держись — котёл хрупкий.'
            : 'Без риска лидера не достать, но жадность взорвёт котёл.';
}

function checkAnonymity(): void {
  const variants: (Position | undefined)[] = [undefined, { role: 'tied', gap: 0 }];
  for (const gap of [1, 5, 6, 15, 16, 25]) {
    variants.push({ role: 'leader', gap }, { role: 'behind', gap });
  }
  for (const pos of variants) {
    const label = pos ? `${pos.role}/${pos.gap}` : 'fallback';
    for (const text of [headline(pos), motivation(pos)]) {
      if (text === null) continue;
      const name = containsName(text);
      if (name !== null) die(`FAIL: текст ${label} содержит имя ${name}: «${text}»`);
      if (/\{name\}|playerName|\$\{|undefined|NaN/.test(text)) {
        die(`FAIL: текст ${label} содержит шаблон/подстановку: «${text}»`);
      }
    }
    if (pos && pos.role !== 'tied') {
      const expected =
        pos.role === 'leader' ? `Ты впереди на ${pos.gap} Инсайтов` : `Ты отстаёшь на ${pos.gap}`;
      if (headline(pos) !== expected) {
        die(`FAIL: headline ${label} подставляет не только число: «${headline(pos)}»`);
      }
    }
  }
  // Сверка дубликата с исходником клиента: фиксированные строки обязаны
  // присутствовать в TragedyPositionScreen дословно.
  const source = fs.readFileSync(
    new URL('../../client-player/src/App.tsx', import.meta.url),
    'utf8',
  );
  const fixed = [
    'Финал начинается',
    'Вы делите первое место',
    'Один неосторожный запрос всё решит.',
    'Отрыв хрупкий — котёл легко взорвать.',
    'Не жадничай: финал ещё можно отдать.',
    'Финал в твоих руках. Скромный запрос сохранит отрыв.',
    'Ещё можно догнать.',
    'Рискни или держись — котёл хрупкий.',
    'Без риска лидера не достать, но жадность взорвёт котёл.',
    'Ты впереди на ${position.gap} Инсайтов',
    'Ты отстаёшь на ${position.gap}',
  ];
  for (const text of fixed) {
    if (!source.includes(text)) {
      die(`FAIL: строка «${text}» не найдена в client-player/src/App.tsx — тест разошёлся с клиентом`);
    }
  }
  console.log(`ok: анонимность — ${variants.length} вариантов текстов без имён и шаблонов, сверены с клиентом`);
}

async function main(): Promise<void> {
  checkAnonymity();
  // Сценарии строго последовательно, каждый на своём сервере: параллельные
  // матчи делили цикл/таймеры и срывали wall-clock допуск ±200мс и ожидания.
  const scenarios: Scenario[] = [
    { label: 'лидер', bids: BIDS_LEADER, expectTied: false },
    { label: 'ничья', bids: BIDS_TIED, expectTied: true },
  ];
  for (const scenario of scenarios) {
    const server = await startSeededServer(0);
    try {
      await runScenario(scenario);
    } finally {
      server.stop();
    }
  }
  console.log('TRAGEDY POSITION VIEWS PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));
