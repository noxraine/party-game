// Socket e2e «котёл с запасом» (t40u): настоящий сервер, ТВ + 4 телефона.
// Сценарий A: declare (счётчик без значений, повторное объявление отклонено,
// досрочный переход) → reveal ~12с (все видят объявления и pot по формуле) →
// request → results (сумма = floor(pot) ≤ pot, без взрыва, победитель — макс. капитал).
// Сценарий B: один не подаёт объявление (defaulted), полный таймер declare;
// после фиксации он отключается → pot не меняется; R2 (t56u): его запрос в
// results = честная доля (defaulted:true), взрыв, победа — по общим правилам
// (мин. выраженный effectiveRequest у подключённого, не «бесплатный 0»).
// Ожидания формул собираются из констант @party-game/shared (не хардкодим).
// Запуск: node orchestration/lib/check.mjs tests/tragedy-pot/pot-flow.ts
import {
  POT_LIMIT_GAP_FACTOR,
  SyncTracker,
  TRAGEDY_DECLARE_DURATION_MS,
  TRAGEDY_POT_MIN,
  potParamsForN,
  TRAGEDY_POT_REVEAL_DURATION_MS,
  TRAGEDY_REQUEST_DURATION_MS,
  type Room,
  type StateMeta,
  type TragedyDeclaration,
} from '@party-game/shared';
import { activeNow, connect, die, emit, wait, waitFor } from '../lib/net';
import { startSeededServer } from '../lib/server';
import { checkPrivacy } from '../lib/privacy';

const NAMES = ['Анна', 'Борис', 'Виктор', 'Дарья'] as const;
const N = NAMES.length;
const FOCAL_ANSWER = 'кот';

interface Viewer {
  name: string;
  role: 'host' | 'player';
  playerId: string;
  state: Room | null;
  // Первое появление стадии (activeNow) и timerEndsAt - serverTime на
  // переходном пакете: declare/reveal/request/results.
  stageAt: Record<string, number | null>;
  stageMs: Record<string, number | null>;
}

function makeViewer(name: string, role: 'host' | 'player', playerId = ''): Viewer {
  return {
    name,
    role,
    playerId,
    state: null,
    stageAt: { declare: null, reveal: null, request: null, results: null },
    stageMs: { declare: null, reveal: null, request: null, results: null },
  };
}

function stageKey(s: Room): string {
  if (s.game.phase === 'results') return 'results';
  if (s.game.phase === 'act3_tragedy') return s.game.tragedy?.stage ?? '';
  // Пустой ключ для прочих фаз: фокальная фаза тоже называется 'reveal' и
  // не должна попадать в тайминги стадии reveal трагедии.
  return '';
}

function attach(v: Viewer, s: Awaited<ReturnType<typeof connect>>): void {
  const tracker = new SyncTracker();
  s.on('room:state', (state: Room, meta?: StateMeta) => {
    const res = tracker.accept(state, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: ${v.name} ${res.status} (seq=${meta?.seq}, фаза ${state.game.phase})`);
    }
    const key = stageKey(state);
    if (key in v.stageAt && v.stageAt[key] === null) {
      v.stageAt[key] = activeNow();
      v.stageMs[key] =
        state.game.timerEndsAt === null ? null : state.game.timerEndsAt - state.game.serverTime;
    }
    v.state = state;
    checkPrivacy({ name: v.name, role: v.role, playerId: v.playerId }, state);
  });
}

function waitStage(viewers: Viewer[], stage: string, timeoutMs: number, label: string): Promise<void> {
  return waitFor(
    () => viewers.every((v) => v.state !== null && stageKey(v.state) === stage),
    timeoutMs,
    label,
  );
}

// k и margin — из таблицы potParamsForN(N) (t70u); для N=4 этого теста
// совпадают с константами t58u.
function limitOf(insights: readonly number[]): number {
  const gap = Math.max(...insights) - Math.min(...insights);
  return potParamsForN(insights.length).k * Math.sqrt(insights.length) + gap * POT_LIMIT_GAP_FACTOR;
}

function potOf(insights: readonly number[], effectiveSum: number): number {
  return Math.min(
    limitOf(insights),
    Math.max(TRAGEDY_POT_MIN, Math.floor((1 + potParamsForN(insights.length).margin) * effectiveSum)),
  );
}

// Раскладывает total по индексам indices (каждый ≤ 100 проверяется вызывающим).
function splitTotal(total: number, indices: number[], n: number): number[] {
  const out = Array(n).fill(0) as number[];
  const base = Math.floor(total / indices.length);
  let rem = total - base * indices.length;
  for (const i of indices) {
    out[i] = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
  }
  return out;
}

function overAggregate(
  declarations: readonly TragedyDeclaration[],
  rawRequests: ReadonlyMap<string, number>,
): { count: number; total: number } {
  let count = 0;
  let total = 0;
  for (const d of declarations) {
    const q = rawRequests.get(d.playerId) ?? 0;
    if (q > d.share) {
      count += 1;
      total += q - d.share;
    }
  }
  return { count, total };
}

interface Setup {
  sockets: Awaited<ReturnType<typeof connect>>[];
  hostSocket: Awaited<ReturnType<typeof connect>>;
  host: Viewer;
  players: Viewer[];
  viewers: Viewer[];
  playerIds: string[];
  code: string;
}

// Общий пролог: комната, фокальные очки, аукцион, позиция → declare.
async function setupToDeclare(label: string, bids: readonly number[]): Promise<Setup> {
  const sockets: Awaited<ReturnType<typeof connect>>[] = [];
  const playerIds: string[] = [];
  const host = makeViewer(`${label}/ТВ`, 'host');
  const players: Viewer[] = [];
  const hostSocket = await connect();
  sockets.push(hostSocket);
  attach(host, hostSocket);
  const created = await emit(hostSocket, 'room:create', { duration: 10 });
  if (!created.ok || !created.code) die(`FAIL: room:create ${label}: ${created.error}`);
  const code = created.code;
  for (let i = 0; i < N; i++) {
    const s = await connect();
    sockets.push(s);
    const joined = await emit(s, 'room:join', { code, name: NAMES[i] });
    if (!joined.ok || !joined.playerId) die(`FAIL: join ${NAMES[i]}: ${joined.error}`);
    playerIds.push(joined.playerId);
    const v = makeViewer(`${label}/${NAMES[i]}`, 'player', joined.playerId);
    attach(v, s);
    players.push(v);
  }
  const viewers = [host, ...players];
  const started = await emit(hostSocket, 'game:start');
  if (!started.ok) die(`FAIL: game:start ${label}: ${started.error}`);
  await waitFor(
    () => viewers.every((v) => v.state?.game.phase === 'act1_focal'),
    45_000,
    `${label}: act1_focal у всех`,
  );
  for (let i = 0; i < N; i++) {
    const ack = await emit(sockets[i + 1], 'focal:answer', { answer: FOCAL_ANSWER });
    if (!ack.ok) die(`FAIL: focal:answer ${NAMES[i]}: ${ack.error}`);
  }
  await waitFor(
    () => host.state?.game.phase === 'auction',
    90_000,
    `${label}: auction (reveal 12с после досрочного раскрытия)`,
  );
  for (let i = 0; i < N; i++) {
    const ack = await emit(sockets[i + 1], 'auction:bid', { bid: bids[i] });
    if (!ack.ok) die(`FAIL: auction:bid ${NAMES[i]}: ${ack.error}`);
  }
  await waitFor(
    () => viewers.every((v) => v.state?.game.phase === 'tragedy_position'),
    120_000,
    `${label}: tragedy_position у всех`,
  );
  await waitStage(viewers, 'declare', 60_000, `${label}: declare у всех (позиция 10с)`);
  for (const v of viewers) {
    if (v.stageMs.declare !== TRAGEDY_DECLARE_DURATION_MS) {
      die(`FAIL: ${v.name} таймер declare ${v.stageMs.declare}ms != ${TRAGEDY_DECLARE_DURATION_MS}ms на переходном пакете`);
    }
  }
  console.log(`ok: ${label} — declare у всех, таймер ${TRAGEDY_DECLARE_DURATION_MS}ms на переходном пакете`);
  return { sockets, hostSocket, host, players, viewers, playerIds, code };
}

// Банки и артефакты из СОБСТВЕННЫХ view игроков (чужие банки/артефакты скрыты).
function ownBanksAndArtifacts(players: Viewer[]): { banks: number[]; artifacts: (string | null)[] } {
  const banks: number[] = [];
  const artifacts: (string | null)[] = [];
  for (const v of players) {
    const me = v.state!.players.find((p) => p.id === v.playerId)!;
    banks.push(me.insights);
    artifacts.push(me.artifact);
  }
  return { banks, artifacts };
}

function checkRevealPublic(setup: Setup, shares: (number | null)[]): {
  pot: number;
  limit: number;
  banks: number[];
  artifacts: (string | null)[];
} {
  const { viewers, players, playerIds } = setup;
  const { banks, artifacts } = ownBanksAndArtifacts(players);
  const expectedLimit = limitOf(banks);
  const connectedCount = banks.length;
  const fair = Math.floor(expectedLimit / connectedCount);
  let expectedSum = 0;
  for (let i = 0; i < N; i++) {
    const raw = shares[i];
    if (raw === null) {
      expectedSum += fair;
    } else {
      expectedSum += artifacts[i] === 'double_request' ? raw * 2 : raw;
    }
  }
  const expectedPot = potOf(banks, expectedSum);
  for (const v of viewers) {
    const t = v.state!.game.tragedy!;
    if (t.stage !== 'reveal') die(`FAIL: ${v.name} стадия ${t.stage} != reveal`);
    if (t.declarations.length !== N) {
      die(`FAIL: ${v.name} на reveal ${t.declarations.length} объявлений != ${N}`);
    }
    for (let i = 0; i < N; i++) {
      const d = t.declarations.find((x) => x.playerId === playerIds[i]);
      if (!d) die(`FAIL: ${v.name} на reveal нет объявления ${NAMES[i]}`);
      const expectedShare = shares[i] ?? fair;
      if (d.share !== expectedShare) {
        die(`FAIL: ${v.name} share ${NAMES[i]} = ${d.share} != ${expectedShare}`);
      }
      if (shares[i] === null && d.defaulted !== true) {
        die(`FAIL: ${v.name} ${NAMES[i]} не подавал, но defaulted != true`);
      }
      if (shares[i] !== null && d.defaulted === true) {
        die(`FAIL: ${v.name} ${NAMES[i]} подавал, но defaulted = true`);
      }
    }
    if (t.limit !== expectedLimit) {
      die(`FAIL: ${v.name} limit ${t.limit} != ${expectedLimit} (банки [${banks.join(',')}])`);
    }
    if (t.declaredSum !== expectedSum) {
      die(`FAIL: ${v.name} declaredSum ${t.declaredSum} != ${expectedSum}`);
    }
    if (t.pot !== expectedPot) {
      die(`FAIL: ${v.name} pot ${t.pot} != ${expectedPot} (формула из констант shared)`);
    }
  }
  console.log(
    `ok: reveal — все видят все объявления, банки [${banks.join(',')}], L0=${expectedLimit}, S=${expectedSum}, pot=${expectedPot}`,
  );
  return { pot: expectedPot, limit: expectedLimit, banks, artifacts };
}

// ===== Сценарий A: фиксация всех, досрочный declare, сумма == pot =====

async function scenarioSafe(): Promise<void> {
  const label = 'safe';
  const shares = [20, 30, 40, 50];
  const setup = await setupToDeclare(label, [0, 1, 2, 3]);
  const { sockets, hostSocket, host, players, viewers, playerIds } = setup;
  try {
    // declare: после каждой фиксации — только счётчик, значений нет ни у кого.
    for (let k = 0; k < N; k++) {
      const ack = await emit(sockets[k + 1], 'tragedy:declare', { share: shares[k] });
      if (!ack.ok) die(`FAIL: tragedy:declare ${NAMES[k]}: ${ack.error}`);
      await waitFor(
        () => viewers.every((v) => v.state?.game.tragedy?.declaredCount === k + 1),
        15_000,
        `${label}: declaredCount=${k + 1} у всех`,
      );
      for (const v of viewers) {
        const t = v.state!.game.tragedy!;
        // checkPrivacy в attach уже проверил declarations=[] и pot=null;
        // здесь — что своё значение видно только самому подавшему.
        if (v.role === 'player') {
          const idx = playerIds.indexOf(v.playerId);
          const expected = idx <= k ? shares[idx] : undefined;
          if (t.myDeclaration !== expected) {
            die(`PRIVACY_VIOLATION: ${v.name} myDeclaration=${t.myDeclaration} != ${expected} на declare`);
          }
        }
      }
    }
    console.log(`ok: ${label} — declaredCount растёт у всех, значения скрыты (declarations=[], pot=null)`);

    // Повторное объявление отклонено, значение не изменилось.
    const again = await emit(sockets[1], 'tragedy:declare', { share: 99 });
    if (again.ok) die(`FAIL: ${label} повторное объявление принято (ожидался ack ok:false)`);
    console.log(`ok: ${label} — повторный tragedy:declare отклонён: ${again.error}`);

    // Все зафиксировали → досрочный переход в reveal (не полные 20с).
    const lastDeclareAt = activeNow();
    await waitStage(viewers, 'reveal', 45_000, `${label}: reveal после досрочной фиксации`);
    for (const v of viewers) {
      const elapsed = v.stageAt.reveal! - lastDeclareAt;
      if (elapsed >= TRAGEDY_DECLARE_DURATION_MS) {
        die(`FAIL: ${v.name} reveal через ${elapsed}ms — досрочный переход не сработал (полные 20с)`);
      }
      if (v.stageMs.reveal !== TRAGEDY_POT_REVEAL_DURATION_MS) {
        die(`FAIL: ${v.name} таймер reveal ${v.stageMs.reveal}ms != ${TRAGEDY_POT_REVEAL_DURATION_MS}ms`);
      }
    }
    console.log(`ok: ${label} — досрочный переход в reveal, таймер ${TRAGEDY_POT_REVEAL_DURATION_MS}ms у всех`);

    const { pot, banks } = checkRevealPublic(setup, shares);

    // reveal не пропускается досрочно: request только после ~12с.
    await waitStage(viewers, 'request', 60_000, `${label}: request после reveal`);
    for (const v of viewers) {
      const elapsed = v.stageAt.request! - v.stageAt.reveal!;
      if (elapsed < TRAGEDY_POT_REVEAL_DURATION_MS - 500) {
        die(`FAIL: ${v.name} request через ${elapsed}ms < ${TRAGEDY_POT_REVEAL_DURATION_MS - 500}ms — reveal пропущен досрочно`);
      }
      if (v.stageMs.request !== TRAGEDY_REQUEST_DURATION_MS) {
        die(`FAIL: ${v.name} таймер request ${v.stageMs.request}ms != ${TRAGEDY_REQUEST_DURATION_MS}ms`);
      }
    }
    console.log(`ok: ${label} — reveal длился ~${TRAGEDY_POT_REVEAL_DURATION_MS / 1000}с, request у всех`);

    // Запросы: сумма effective = floor(pot) — максимум, безопасный при
    // строгом «>» (при дробном pot = L0 целые запросы не дают ровно pot).
    // Держатель double_request получает 0, чтобы удвоение не сломало сумму.
    const safeTotal = Math.floor(pot);
    const { artifacts } = ownBanksAndArtifacts(players);
    const doubleIdx = artifacts.indexOf('double_request');
    const indices = [0, 1, 2, 3].filter((i) => i !== doubleIdx);
    const requests = splitTotal(safeTotal, indices, N);
    if (requests.some((q) => q > 100)) die(`FAIL: ${label} раскладка запросов > 100 (тестовый баг)`);
    for (let i = 0; i < N; i++) {
      const ack = await emit(sockets[i + 1], 'tragedy:request', { share: requests[i] });
      if (!ack.ok) die(`FAIL: tragedy:request ${NAMES[i]}: ${ack.error}`);
    }
    await waitStage(viewers, 'results', 45_000, `${label}: results после досрочного запроса`);

    const maxBank = Math.max(...banks);
    if (banks.filter((b) => b === maxBank).length !== 1) {
      die(`FAIL: ${label} банки [${banks.join(',')}] — ожидался уникальный лидер для проверки победителя`);
    }
    const winnerExpected = playerIds[banks.indexOf(maxBank)];
    const rawMap = new Map(playerIds.map((id, i) => [id, requests[i]]));
    const over = overAggregate(host.state!.game.tragedy!.declarations, rawMap);
    for (const v of viewers) {
      const t = v.state!.game.tragedy!;
      if (t.pot !== pot || t.limit !== limitOf(banks)) {
        die(`FAIL: ${v.name} results pot/limit ${t.pot}/${t.limit} != зафиксированные ${pot}/${limitOf(banks)}`);
      }
      if (t.totalRequests !== safeTotal || t.exploded !== false) {
        die(`FAIL: ${v.name} totalRequests=${t.totalRequests} exploded=${t.exploded} (ожидалось ${safeTotal}/false)`);
      }
      if (t.winnerId !== winnerExpected) {
        die(`FAIL: ${v.name} winnerId ${t.winnerId} != ${winnerExpected} (макс. капитал без взрыва)`);
      }
      for (let i = 0; i < N; i++) {
        const q = t.requests!.find((x) => x.playerId === playerIds[i])!;
        const effective = artifacts[i] === 'double_request' ? requests[i] * 2 : requests[i];
        if (q.request !== requests[i] || q.effective !== effective) {
          die(`FAIL: ${v.name} запрос ${NAMES[i]} ${q.request}/${q.effective} != ${requests[i]}/${effective}`);
        }
      }
      if (t.overDeclaredCount !== over.count || t.overDeclaredTotal !== over.total) {
        die(`FAIL: ${v.name} overDeclared ${t.overDeclaredCount}/${t.overDeclaredTotal} != ${over.count}/${over.total}`);
      }
    }
    console.log(`ok: ${label} — results: сумма ${safeTotal} ≤ pot ${pot} без взрыва, победитель — макс. капитал, overDeclared ${over.count}/${over.total}`);
    hostSocket.emit('room:leave');
    await wait(200);
    console.log(`${label} PASSED`);
  } finally {
    for (const s of sockets) s.disconnect();
  }
}

// ===== Сценарий B: defaulted + отключение после фиксации, взрыв =====

async function scenarioDefaultAndDrop(): Promise<void> {
  const label = 'default-drop';
  const shares: (number | null)[] = [10, 20, 30, null];
  // Все ставки 0 → бокса нет, банки равны, артефактов нет.
  const setup = await setupToDeclare(label, [0, 0, 0, 0]);
  const { sockets, hostSocket, host, players, viewers, playerIds } = setup;
  try {
    for (let i = 0; i < N - 1; i++) {
      const ack = await emit(sockets[i + 1], 'tragedy:declare', { share: shares[i] });
      if (!ack.ok) die(`FAIL: tragedy:declare ${NAMES[i]}: ${ack.error}`);
    }
    await waitFor(
      () => viewers.every((v) => v.state?.game.tragedy?.declaredCount === N - 1),
      15_000,
      `${label}: declaredCount=${N - 1} у всех`,
    );
    // Не все зафиксировали → досрочного перехода нет, полные 20с declare.
    await waitStage(viewers, 'reveal', 60_000, `${label}: reveal по полному таймеру declare`);
    for (const v of viewers) {
      const elapsed = v.stageAt.reveal! - v.stageAt.declare!;
      if (elapsed < TRAGEDY_DECLARE_DURATION_MS - 500) {
        die(`FAIL: ${v.name} reveal через ${elapsed}ms — досрочный переход без фиксации всех`);
      }
    }
    console.log(`ok: ${label} — без фиксации всех declare длился полные ${TRAGEDY_DECLARE_DURATION_MS / 1000}с`);

    const { pot, limit } = checkRevealPublic(setup, shares);
    const fair = Math.floor(limit / N);
    console.log(`ok: ${label} — defaulted ${NAMES[3]}: share=${fair}, pot=${pot} зафиксирован`);

    // Отключение ПОСЛЕ фиксации: котёл больше не пересчитывается.
    sockets[4].disconnect();
    await waitFor(
      () => host.state?.players.find((p) => p.id === playerIds[3])?.connected === false,
      15_000,
      `${label}: сервер отметил ${NAMES[3]} отключённым`,
    );
    await waitStage(viewers.filter((v) => v !== players[3]), 'request', 60_000, `${label}: request после reveal`);
    if (host.state!.game.tragedy!.pot !== pot) {
      die(`FAIL: pot изменился после отключения: ${host.state!.game.tragedy!.pot} != ${pot}`);
    }
    console.log(`ok: ${label} — отключение после фиксации не изменило pot (${pot})`);

    // R2 (t56u): отключённый не подаёт запрос → в resolve его request = честная
    // доля fair (defaulted), effective = fair. Запросы подключённых добираем так,
    // чтобы сумма effective = floor(pot)+1 → взрыв. Анна (p0) явно запросит 0
    // (легальная скромность) → мин. выраженный effectiveRequest у неё, не у
    // отключённого: победа только по общим правилам, «бесплатный 0» исчез.
    const explodeTotal = Math.floor(pot) + 1;
    const connectedTotal = explodeTotal - fair;
    if (connectedTotal < 0) die(`FAIL: ${label} fair ${fair} > explodeTotal ${explodeTotal} (тестовый баг)`);
    const rest = splitTotal(connectedTotal, [1, 2], N);
    const requests = [0, rest[1], rest[2], 0]; // p3 не подаёт (отключён, дефолт fair)
    if (requests.some((q) => q > 100)) die(`FAIL: ${label} раскладка запросов > 100 (тестовый баг)`);
    for (let i = 0; i < N - 1; i++) {
      const ack = await emit(sockets[i + 1], 'tragedy:request', { share: requests[i] });
      if (!ack.ok) die(`FAIL: tragedy:request ${NAMES[i]}: ${ack.error}`);
    }
    const alive = viewers.filter((v) => v !== players[3]);
    await waitStage(alive, 'results', 45_000, `${label}: results после досрочного запроса`);

    // Сырые запросы для overDeclared: у отключённого request = fair (R2).
    const rawMap = new Map(playerIds.map((id, i) => [id, i === N - 1 ? fair : requests[i]]));
    const over = overAggregate(host.state!.game.tragedy!.declarations, rawMap);
    for (const v of alive) {
      const t = v.state!.game.tragedy!;
      if (t.pot !== pot) die(`FAIL: ${v.name} pot в results ${t.pot} != зафиксированный ${pot}`);
      if (t.totalRequests !== explodeTotal || t.exploded !== true) {
        die(`FAIL: ${v.name} totalRequests=${t.totalRequests} exploded=${t.exploded} (ожидалось ${explodeTotal}/true)`);
      }
      const dropped = t.requests!.find((x) => x.playerId === playerIds[3])!;
      if (dropped.request !== fair || dropped.effective !== fair || dropped.defaulted !== true) {
        die(`FAIL: ${v.name} запрос отключённого ${dropped.request}/${dropped.effective}/defaulted=${dropped.defaulted} != ${fair}/${fair}/true (R2)`);
      }
      // Победа по общим правилам: мин. effectiveRequest среди кандидатов.
      // Явный 0 Анны (0) < дефолт отключённого (fair) → победитель Анна, не он.
      if (t.winnerId !== playerIds[0]) {
        die(`FAIL: ${v.name} winnerId ${t.winnerId} != ${playerIds[0]} (мин. выраженный effectiveRequest 0 у Анны, R2/R4)`);
      }
      if (t.overDeclaredCount !== over.count || t.overDeclaredTotal !== over.total) {
        die(`FAIL: ${v.name} overDeclared ${t.overDeclaredCount}/${t.overDeclaredTotal} != ${over.count}/${over.total}`);
      }
    }
    console.log(`ok: ${label} — results: pot не изменился, запрос отключённого = доля ${fair} (defaulted), взрыв при ${explodeTotal} > pot, победитель ${NAMES[0]} (явный 0), overDeclared ${over.count}/${over.total}`);
    hostSocket.emit('room:leave');
    await wait(200);
    console.log(`${label} PASSED`);
  } finally {
    for (const s of sockets) s.disconnect();
  }
}

async function main(): Promise<void> {
  // Сценарии последовательно, каждый на своём сервере (как position-views).
  const scenarios = [scenarioSafe, scenarioDefaultAndDrop];
  for (const scenario of scenarios) {
    const server = await startSeededServer(0);
    try {
      await scenario();
    } catch (err) {
      console.error(`server log tail:\n${server.log().slice(-2000)}`);
      throw err;
    } finally {
      server.stop();
    }
  }
  console.log('TRAGEDY POT FLOW PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));