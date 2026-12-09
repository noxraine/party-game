// QA ночной автономии t73u: регрессия на правки ветки feat/tragedy-fixes.
// 1) GRO-16a: таймер 5 с при отключении последнего неподавшего (declare/request),
//    флаг allSubmittedEarly и его удаление при переходе; отключение идёт через
//    настоящий commands.disconnect (тот же путь, что в проде).
// 2) GRO-16b: енот при всех нулях — случайная жертва сидированным ГПСЧ,
//    держатели исключены; детерминизм; ветки не-нулей не изменились и не
//    потребляют лишний ГПСЧ; енот выключен при N=2 (предварительно).
// 3) Котёл N=9: таблица potParamsForN (110/0.4, предварительно t73u) и
//    матч N=9 ботами (in-process dispatch, как players-2-10-match).
// 4) GRO-15: замки lockedPlayerIds (порядок room.players, только id, удаление
//    со стадии reveal, переживают отключение) + приватность сериализованных
//    payload room:state на сокетном пути (ТВ + все телефоны).
// In-process части — на виртуальных часах tests/balance/engine; сокетная —
// на собственном сервере tests/lib/server.
// Запуск: node orchestration/lib/check.mjs tests/tragedy-pot/fixes-tragedy.ts
import {
  POT_LIMIT_GAP_FACTOR,
  PROFIT_POOL,
  RACCOON_SHARE_PERCENT,
  SyncTracker,
  TRAGEDY_DISCONNECT_EARLY_DELAY_MS,
  TRAGEDY_EARLY_DELAY_MS,
  TRAGEDY_POT_MIN,
  potParamsForN,
  type ArtifactId,
  type MatchDuration,
  type Room,
  type StateMeta,
} from '@party-game/shared';
import {
  disconnect,
  dispatch,
  type Conn,
  type Transport,
} from '../../server/src/commands';
import { getRoom } from '../../server/src/rooms';
import { getClock, roomRandom, type VirtualClock } from '../../server/src/runtime';
import * as profit from '../../server/games/profit-sharing';
import {
  startTragedy,
  submitDeclaration,
  submitRequest,
} from '../../server/games/tragedy-of-commons';
import {
  BASE_SEED,
  PNG,
  destroySimRoom,
  fireUntil,
  initEngine,
  makeRoom,
  room,
  waitTragedyDeclare,
  type SimRoom,
} from '../balance/engine';
import { connect, die, emit, wait, waitFor } from '../lib/net';
import { startSeededServer } from '../lib/server';
import { checkPrivacy } from '../lib/privacy';

const failures: string[] = [];

function check(cond: boolean, label: string): void {
  if (cond) {
    console.log(`ok: ${label}`);
  } else {
    failures.push(label);
    console.error(`FAIL: ${label}`);
  }
}

function ok(res: { ok: boolean; error?: string }, what: string): void {
  if (!res.ok) throw new Error(`${what}: ${res.error}`);
}

const noopTransport: Transport = { join() {}, leave() {}, sendFullState() {} };

// Продакшн-путь отключения: commands.disconnect (setPlayerConnected +
// maybeEarlyAdvanceOnDisconnect + grace), не голый setConnected движка.
function prodDisconnect(code: string, playerId: string): void {
  const conn: Conn = { id: `${playerId}-sock`, roomCode: code, playerId, role: 'player' };
  disconnect(conn, noopTransport);
}

function vclock(): VirtualClock {
  return getClock() as VirtualClock;
}

function waitRequest(code: string): void {
  fireUntil(() => room(code).game.tragedy?.stage === 'request', 'стадии request');
}

function waitResults(code: string): void {
  fireUntil(() => room(code).game.phase === 'results', 'фазы results');
}

function declareRoom(
  n: number,
  insights: number[],
  artifacts: (ArtifactId | null)[] = [],
  seed = BASE_SEED,
): SimRoom {
  const r = makeRoom(seed, n, {
    entryPhase: 'auction_reveal',
    seats: insights.map((v, i) => ({ insights: v, artifact: artifacts[i] ?? null })),
  });
  startTragedy(r.code);
  waitTragedyDeclare(r.code);
  return r;
}

const flat3 = [10, 10, 10];
const flat4 = [10, 10, 10, 10];

// ===== 1. Таймер 5 с при отключении (GRO-16a) =====

function timerDeclareDrop(): void {
  const r = declareRoom(3, flat3);
  try {
    ok(submitDeclaration(r.code, r.ids[0], 10), 'declare p0');
    ok(submitDeclaration(r.code, r.ids[1], 10), 'declare p1');
    const before = room(r.code).game.timerEndsAt!;
    prodDisconnect(r.code, r.ids[2]); // последний неподавший отключился
    const now = getClock().now();
    const t = room(r.code).game.tragedy!;
    check(
      room(r.code).game.timerEndsAt === now + TRAGEDY_DISCONNECT_EARLY_DELAY_MS,
      `таймер declare: timerEndsAt = now+${TRAGEDY_DISCONNECT_EARLY_DELAY_MS} после отключения последнего неподавшего`,
    );
    check(t.allSubmittedEarly === true, 'таймер declare: allSubmittedEarly === true');
    check(before !== room(r.code).game.timerEndsAt, 'таймер declare: таймер реально сократился');
    fireUntil(() => room(r.code).game.tragedy?.stage === 'reveal', 'стадии reveal');
    const rev = room(r.code).game.tragedy!;
    check(
      getClock().now() === now + TRAGEDY_DISCONNECT_EARLY_DELAY_MS,
      'таймер declare: reveal ровно через 5 с после отключения',
    );
    check(
      !('allSubmittedEarly' in rev),
      "таймер declare: ключа allSubmittedEarly нет в tragedy на reveal ('in' === false)",
    );
  } finally {
    destroySimRoom(r.code);
  }
}

function timerRequestDrop(): void {
  const r = declareRoom(3, flat3);
  try {
    flat3.forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    waitRequest(r.code);
    ok(submitRequest(r.code, r.ids[0], 10), 'request p0');
    ok(submitRequest(r.code, r.ids[1], 10), 'request p1');
    prodDisconnect(r.code, r.ids[2]);
    const now = getClock().now();
    const t = room(r.code).game.tragedy!;
    check(
      room(r.code).game.timerEndsAt === now + TRAGEDY_DISCONNECT_EARLY_DELAY_MS,
      `таймер request: timerEndsAt = now+${TRAGEDY_DISCONNECT_EARLY_DELAY_MS} после отключения последнего неподавшего`,
    );
    check(t.allSubmittedEarly === true, 'таймер request: allSubmittedEarly === true');
    waitResults(r.code);
    const res = room(r.code).game.tragedy!;
    check(
      !('allSubmittedEarly' in res),
      "таймер request: ключа allSubmittedEarly нет в tragedy в results ('in' === false)",
    );
  } finally {
    destroySimRoom(r.code);
  }
}

function timerOthersNotSubmitted(): void {
  const r = declareRoom(3, flat3);
  try {
    ok(submitDeclaration(r.code, r.ids[0], 10), 'declare p0');
    const before = room(r.code).game.timerEndsAt;
    prodDisconnect(r.code, r.ids[1]); // p2 подключён и ещё не подал
    const t = room(r.code).game.tragedy!;
    check(
      room(r.code).game.timerEndsAt === before && !('allSubmittedEarly' in t),
      'таймер: отключение при оставшемся неподавшем — таймер не меняется, флага нет',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

function timerLastFourSeconds(): void {
  const r = declareRoom(3, flat3);
  try {
    ok(submitDeclaration(r.code, r.ids[0], 10), 'declare p0');
    ok(submitDeclaration(r.code, r.ids[1], 10), 'declare p1');
    const endsAt = room(r.code).game.timerEndsAt!;
    // Подвигаем виртуальные часы в последние 4 с таймера declare (без срабатывания).
    vclock().advanceTo(endsAt - 4000);
    prodDisconnect(r.code, r.ids[2]);
    const t = room(r.code).game.tragedy!;
    check(
      room(r.code).game.timerEndsAt === endsAt && !('allSubmittedEarly' in t),
      'таймер: до конца ≤ 5 с (осталось 4 с) — timerEndsAt не меняется, флага нет',
    );
    fireUntil(() => room(r.code).game.tragedy?.stage === 'reveal', 'стадии reveal');
    check(
      getClock().now() === endsAt,
      'таймер: переход по исходному таймеру (не отложен и не ускорен)',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

function timerAlreadyEarly(): void {
  const r = declareRoom(3, flat3);
  try {
    flat3.forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    // Все подали → обычный ранний таймер 2 с уже идёт.
    const earlyEndsAt = room(r.code).game.timerEndsAt!;
    check(
      earlyEndsAt === getClock().now() + TRAGEDY_EARLY_DELAY_MS,
      'таймер: обычный ранний переход 2 с после подачи последнего',
    );
    prodDisconnect(r.code, r.ids[0]); // отключился один из уже подавших
    const t = room(r.code).game.tragedy!;
    check(
      room(r.code).game.timerEndsAt === earlyEndsAt,
      'таймер: отключение подавшего при идущем раннем 2-с таймере не увеличивает timerEndsAt',
    );
    check(!('allSubmittedEarly' in t), 'таймер: флаг allSubmittedEarly не поставлен');
    fireUntil(() => room(r.code).game.tragedy?.stage === 'reveal', 'стадии reveal');
    check(
      getClock().now() === earlyEndsAt,
      'таймер: переход не отложен (reveal ровно по раннему таймеру)',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

function timerNobodyConnected(): void {
  const r = declareRoom(3, flat3);
  try {
    const before = room(r.code).game.timerEndsAt;
    let threw = false;
    try {
      r.ids.forEach((id) => prodDisconnect(r.code, id));
    } catch {
      threw = true;
    }
    const t = room(r.code).game.tragedy!;
    check(!threw, 'таймер: все отключились — без исключений');
    check(
      room(r.code).game.timerEndsAt === before && !('allSubmittedEarly' in t),
      'таймер: никто не подключён — timerEndsAt не меняется, флага нет',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

function timerNormalEarlyNoFlag(): void {
  const r = declareRoom(3, flat3);
  try {
    flat3.forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
    const now = getClock().now();
    const t = room(r.code).game.tragedy!;
    check(
      room(r.code).game.timerEndsAt === now + TRAGEDY_EARLY_DELAY_MS && !('allSubmittedEarly' in t),
      `таймер: обычное раннее продвижение 2 с работает как раньше и флаг не ставит`,
    );
    fireUntil(() => room(r.code).game.tragedy?.stage === 'reveal', 'стадии reveal');
    check(
      getClock().now() === now + TRAGEDY_EARLY_DELAY_MS,
      'таймер: reveal через 2 с после подачи последнего (без отключений)',
    );
  } finally {
    destroySimRoom(r.code);
  }
}

// ===== 2. Енот (GRO-16b + выключение при N=2) =====

// Полный прогон трагедии с заданными объявлениями/запросами; возвращает комнату.
function runTragedy(
  seed: number,
  insights: number[],
  artifacts: (ArtifactId | null)[],
  declarations: number[],
  requests: number[],
): SimRoom {
  const r = declareRoom(insights.length, insights, artifacts, seed);
  declarations.forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
  waitRequest(r.code);
  requests.forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
  waitResults(r.code);
  return r;
}

function raccoonAllZero(): void {
  // N=4, енот у p3, все запросы 0 → ровно один перевод, жертва не держатель.
  const r = runTragedy(BASE_SEED, flat4, [null, null, null, 'raccoon_legacy'], [0, 0, 0, 0], [0, 0, 0, 0]);
  try {
    const t = room(r.code).game.tragedy!;
    check(t.exploded === true && t.totalRequests === 0, 'енот нули: взрыв при сумме 0');
    const transfers = t.legacyTransfers!;
    check(transfers.length === 1, 'енот нули: ровно один legacyTransfers[0]');
    check(
      transfers[0].fromId !== r.ids[3] && r.ids.slice(0, 3).includes(transfers[0].fromId),
      'енот нули: fromId — не держатель енота',
    );
    check(
      transfers[0].toId === r.ids[3] &&
        transfers[0].amount === Math.floor((10 * RACCOON_SHARE_PERCENT) / 100),
      `енот нули: перевод держателю ${Math.floor((10 * RACCOON_SHARE_PERCENT) / 100)}`,
    );
  } finally {
    destroySimRoom(r.code);
  }

  // Перебор ≥ 12 seed: жертвы не «всегда первый в списке» (≥ 2 разных).
  // Жертва — индекс игрока (полный id включает уникальный код комнаты).
  const victims = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const rr = runTragedy(BASE_SEED + i, flat4, [null, null, null, 'raccoon_legacy'], [0, 0, 0, 0], [0, 0, 0, 0]);
    try {
      victims.add(rr.ids.indexOf(room(rr.code).game.tragedy!.legacyTransfers![0].fromId));
    } finally {
      destroySimRoom(rr.code);
    }
  }
  check(victims.size >= 2, `енот нули: 12 seed дают ≥ 2 разных жертв (факт ${victims.size})`);

  // Детерминизм: один seed, два прогона → одна жертва (один индекс).
  const same: number[] = [];
  for (let k = 0; k < 2; k++) {
    const rr = runTragedy(BASE_SEED, flat4, [null, null, null, 'raccoon_legacy'], [0, 0, 0, 0], [0, 0, 0, 0]);
    try {
      same.push(rr.ids.indexOf(room(rr.code).game.tragedy!.legacyTransfers![0].fromId));
    } finally {
      destroySimRoom(rr.code);
    }
  }
  check(same[0] === same[1], `енот нули: один seed → одна жертва (p${same[0]} === p${same[1]})`);
}

// Следующий бросок ГПСЧ комнаты после results (для сравнения расхода).
function nextRandom(code: string): number {
  return roomRandom(code);
}

function raccoonNonZeroBranches(): void {
  // Взрыв при ненулевых запросах: жертва по-прежнему макс. запрос.
  // Эталон без енота на том же сиде: следующий roomRandom совпадает —
  // ветка «не нули» не потребляет ГПСЧ лишним вызовом.
  const declarations = [0, 0, 0, 0];
  const requests = [60, 40, 30, 0]; // сумма 130 > pot=100 → взрыв, макс. у p0
  const withRaccoon = runTragedy(BASE_SEED, flat4, [null, null, null, 'raccoon_legacy'], declarations, requests);
  const noRaccoon = runTragedy(BASE_SEED, flat4, [null, null, null, null], declarations, requests);
  try {
    const t = room(withRaccoon.code).game.tragedy!;
    check(t.exploded === true, 'енот не-нули: взрыв при ненулевых запросах');
    const transfers = t.legacyTransfers!;
    check(
      transfers.length === 1 && transfers[0].fromId === withRaccoon.ids[0] && transfers[0].toId === withRaccoon.ids[3],
      'енот не-нули (взрыв): жертва — игрок с максимальным запросом (прежнее поведение)',
    );
    check(
      nextRandom(withRaccoon.code) === nextRandom(noRaccoon.code),
      'енот не-нули (взрыв): ГПСЧ не потреблён лишним вызовом (следующий бросок как в эталоне без енота)',
    );
  } finally {
    destroySimRoom(withRaccoon.code);
    destroySimRoom(noRaccoon.code);
  }

  // Спокойный котёл: жертва — беднейший не-победитель (прежнее поведение).
  const banks = [30, 10, 20, 40]; // победитель p3 (макс. капитал), беднейший p1
  const calmDecl = [10, 10, 10, 10];
  const calmReq = [10, 10, 10, 10]; // сумма 40 ≤ pot=100
  const calmRaccoon = runTragedy(BASE_SEED, banks, [null, null, null, 'raccoon_legacy'], calmDecl, calmReq);
  const calmNo = runTragedy(BASE_SEED, banks, [null, null, null, null], calmDecl, calmReq);
  try {
    const t = room(calmRaccoon.code).game.tragedy!;
    check(t.exploded === false && t.winnerId === calmRaccoon.ids[3], 'енот не-нули (спокойно): без взрыва, победитель макс. капитал');
    const transfers = t.legacyTransfers!;
    check(
      transfers.length === 1 && transfers[0].fromId === calmRaccoon.ids[1] && transfers[0].toId === calmRaccoon.ids[3],
      'енот не-нули (спокойно): жертва — беднейший не-победитель (прежнее поведение)',
    );
    check(
      nextRandom(calmRaccoon.code) === nextRandom(calmNo.code),
      'енот не-нули (спокойно): ГПСЧ не потреблён лишним вызовом (следующий бросок как в эталоне без енота)',
    );
  } finally {
    destroySimRoom(calmRaccoon.code);
    destroySimRoom(calmNo.code);
  }
}

function raccoonDisabledAtTwo(): void {
  const cases: { label: string; declarations: number[]; requests: number[] }[] = [
    { label: 'все нули', declarations: [0, 0], requests: [0, 0] },
    { label: 'обычный взрыв', declarations: [100, 0], requests: [100, 40] },
    { label: 'спокойный котёл', declarations: [10, 10], requests: [10, 10] },
  ];
  for (const c of cases) {
    const r = declareRoom(2, [10, 10], [null, 'raccoon_legacy']);
    try {
      c.declarations.forEach((v, i) => ok(submitDeclaration(r.code, r.ids[i], v), 'declare'));
      waitRequest(r.code);
      const banksBefore = room(r.code).players.map((p) => p.insights);
      c.requests.forEach((v, i) => ok(submitRequest(r.code, r.ids[i], v), 'request'));
      waitResults(r.code);
      const t = room(r.code).game.tragedy!;
      check(
        t.legacyTransfers !== null && t.legacyTransfers.length === 0,
        `енот N=2 (${c.label}): legacyTransfers пуст`,
      );
      const banksAfter = room(r.code).players.map((p) => p.insights);
      check(
        banksAfter.every((v, i) => v === banksBefore[i]),
        `енот N=2 (${c.label}): инсайты не меняются от енота`,
      );
    } finally {
      destroySimRoom(r.code);
    }
  }
  // Контроль: N=3 с енотом перевод работает (все нули).
  const r3 = runTragedy(BASE_SEED, flat3, [null, null, 'raccoon_legacy'], [0, 0, 0], [0, 0, 0]);
  try {
    const transfers = room(r3.code).game.tragedy!.legacyTransfers!;
    check(
      transfers.length === 1 && transfers[0].fromId !== r3.ids[2] && transfers[0].toId === r3.ids[2],
      'енот N=3 (контроль): перевод работает, жертва не держатель',
    );
  } finally {
    destroySimRoom(r3.code);
  }
}

// ===== 3. Таблица котла N=9 (предварительно, t73u) =====

function potTableChecks(): void {
  const p9 = potParamsForN(9);
  check(p9.k === 110 && p9.margin === 0.4, `potParamsForN(9) = 110/0.4 (факт ${p9.k}/${p9.margin})`);
  for (let n = 3; n <= 8; n++) {
    const p = potParamsForN(n);
    check(p.k === 110 && p.margin === 0.5, `potParamsForN(${n}) = 110/0.5 (факт ${p.k}/${p.margin})`);
  }
  const p2 = potParamsForN(2);
  check(p2.k === 110 && p2.margin === 0.3, `potParamsForN(2) = 110/0.3 (факт ${p2.k}/${p2.margin})`);
  const p10 = potParamsForN(10);
  check(p10.k === 120 && p10.margin === 0.4, `potParamsForN(10) = 120/0.4 (факт ${p10.k}/${p10.margin})`);
}

// Матч N=9 ботами: in-process dispatch на виртуальных часах (код из
// tests/bots/players-2-10-match.ts). Боты детерминированы, ходят раз на фазу.
function botAct(r: Room, players: Conn[]): void {
  const code = r.code;
  const n = players.length;
  const stage = r.game.tragedy?.stage;
  switch (r.game.phase) {
    case 'act1_focal':
      players.forEach((p) => ok(dispatch(p, 'focal:answer', { answer: 'кот' }, noopTransport), 'focal:answer'));
      break;
    case 'who_vote':
      players.forEach((p, i) =>
        ok(dispatch(p, 'who:vote', { targetId: players[(i + 1) % n].id }, noopTransport), 'who:vote'));
      break;
    case 'pd_subround1':
    case 'pd_subround2':
      players.forEach((p) => ok(dispatch(p, 'pd:choose', { choice: 'cooperate' }, noopTransport), 'pd:choose'));
      break;
    case 'fake_artist_drawing':
      players.forEach((p) => ok(dispatch(p, 'fakeartist:draw', { image: PNG }, noopTransport), 'fakeartist:draw'));
      break;
    case 'fake_artist_voting':
      players.forEach((p, i) =>
        ok(dispatch(p, 'fakeartist:vote', { number: (i % n) + 1 }, noopTransport), 'fakeartist:vote'));
      break;
    case 'profit_dictator': {
      const dictatorId = profit.getDictatorId(code);
      if (!dictatorId) die('FAIL: диктатор не выбран');
      const dictator = players.find((p) => p.id === dictatorId)!;
      const base = Math.floor(PROFIT_POOL / n);
      const shares = players.map((p, i) => ({
        playerId: p.id,
        amount: base + (i < PROFIT_POOL - base * n ? 1 : 0),
      }));
      ok(dispatch(dictator, 'profit:propose', { shares }, noopTransport), 'profit:propose');
      break;
    }
    case 'profit_voting':
      players.forEach((p) => ok(dispatch(p, 'profit:vote', { accept: true }, noopTransport), 'profit:vote'));
      break;
    case 'auction':
      players.forEach((p, i) => ok(dispatch(p, 'auction:bid', { bid: i % 4 }, noopTransport), 'auction:bid'));
      break;
    case 'act3_tragedy':
      if (stage === 'declare') {
        // S так, чтобы pot = floor((1+margin)·S) был строго между MIN и L0:
        // только так проверка различает margin 0.4 (N=9) от прежнего 0.5.
        const banks = r.players.filter((p) => p.connected).map((p) => p.insights);
        const gap = Math.max(...banks) - Math.min(...banks);
        const params = potParamsForN(n);
        const limit = params.k * Math.sqrt(n) + gap * POT_LIMIT_GAP_FACTOR;
        const targetS = Math.ceil((TRAGEDY_POT_MIN + limit) / 2 / (1 + params.margin));
        const payers = players.filter(
          (p) => r.players.find((x) => x.id === p.id)?.artifact !== 'double_request',
        );
        const base = Math.floor(targetS / payers.length);
        players.forEach((p) => {
          const idx = payers.indexOf(p);
          const share = idx < 0 ? 0 : base + (idx < targetS - base * payers.length ? 1 : 0);
          ok(dispatch(p, 'tragedy:declare', { share }, noopTransport), 'tragedy:declare');
        });
      } else if (stage === 'request') {
        players.forEach((p, i) =>
          ok(dispatch(p, 'tragedy:request', { share: 10 + i }, noopTransport), 'tragedy:request'));
      }
      break;
    default:
      break;
  }
}

function matchN9(): void {
  const n = 9;
  const duration: MatchDuration = 20;
  const code = 'FIXN9';
  const host: Conn = { id: `${code}-host` };
  ok(
    dispatch(host, 'room:create', { duration }, noopTransport, { forceRoom: { code, seed: 20261208 + n } }),
    'N=9: room:create',
  );
  const players: Conn[] = [];
  for (let i = 0; i < n; i++) {
    const conn: Conn = { id: `${code}-p${i}` };
    ok(dispatch(conn, 'room:join', { code, name: `P${i}` }, noopTransport), `N=9: join P${i}`);
    players.push(conn);
  }
  ok(dispatch(host, 'game:start', undefined, noopTransport), 'N=9: game:start');
  const acted = new Set<string>();
  let revealBanks: number[] | null = null;
  let steps = 0;
  for (;;) {
    const r = getRoom(code);
    if (!r) die('FAIL: N=9 — комната исчезла до results');
    if (r.game.phase === 'results') break;
    if (++steps > 200) die(`FAIL: N=9 — зависание: ${steps} таймеров, фаза ${r.game.phase}`);
    const key = `${r.game.round}|${r.game.phase}|${r.game.tragedy?.stage ?? ''}`;
    if (!acted.has(key)) {
      acted.add(key);
      botAct(r, players);
    }
    if (r.game.phase === 'act3_tragedy' && r.game.tragedy?.stage === 'reveal' && revealBanks === null) {
      revealBanks = r.players.filter((p) => p.connected).map((p) => p.insights);
    }
    if (!vclock().fireNext()) die(`FAIL: N=9 — очередь таймеров пуста в фазе ${r.game.phase}`);
  }
  const t = getRoom(code)!.game.tragedy!;
  if (!revealBanks || revealBanks.length !== n) die('FAIL: N=9 — банки снимка не собраны');
  const gap = Math.max(...revealBanks) - Math.min(...revealBanks);
  const expectedLimit = 110 * Math.sqrt(9) + gap * POT_LIMIT_GAP_FACTOR;
  check(t.limit === expectedLimit, `N=9 матч: limit = 110·√9 + gap/2 = ${expectedLimit} (факт ${t.limit})`);
  check(t.pot !== null && t.pot <= t.limit!, `N=9 матч: pot ${t.pot} ≤ limit ${t.limit}`);
  const expectedPot = Math.min(
    expectedLimit,
    Math.max(TRAGEDY_POT_MIN, Math.floor((1 + 0.4) * t.declaredSum!)),
  );
  check(
    t.pot === expectedPot,
    `N=9 матч: pot = clamp(floor(1.4·S), 100, limit) = ${expectedPot} от S=${t.declaredSum} (факт ${t.pot})`,
  );
  check(
    t.pot! > TRAGEDY_POT_MIN && t.pot! < t.limit!,
    `N=9 матч: pot строго между MIN и L0 — margin 0.4 проверен без клампов`,
  );
  dispatch(host, 'room:leave', undefined, noopTransport);
}

// ===== 4. Замки lockedPlayerIds (GRO-15), in-process =====

function locksInProcess(): void {
  const r = declareRoom(4, flat4);
  try {
    const t0 = room(r.code).game.tragedy!;
    check(
      Array.isArray(t0.lockedPlayerIds) && t0.lockedPlayerIds.length === 0,
      'замки: изначально lockedPlayerIds = []',
    );
    // Подаём в не-последовательном порядке: p2, p0, p3.
    const order = [2, 0, 3];
    const submitted = new Set<string>();
    for (const idx of order) {
      ok(submitDeclaration(r.code, r.ids[idx], 10 + idx), 'declare');
      submitted.add(r.ids[idx]);
      const t = room(r.code).game.tragedy!;
      const expected = room(r.code).players.filter((p) => submitted.has(p.id)).map((p) => p.id);
      check(
        JSON.stringify(t.lockedPlayerIds) === JSON.stringify(expected),
        `замки: после подачи p${idx} lockedPlayerIds в порядке room.players (${expected.join(',')})`,
      );
      check(
        t.lockedPlayerIds!.length === t.declaredCount,
        `замки: длина lockedPlayerIds = declaredCount (${t.declaredCount})`,
      );
    }
    // Зафиксировавшийся p0 отключается: p1 ещё не подал → раннего перехода нет.
    prodDisconnect(r.code, r.ids[0]);
    const tDrop = room(r.code).game.tragedy!;
    check(
      tDrop.lockedPlayerIds!.includes(r.ids[0]),
      'замки: отключившийся после фиксации остаётся в lockedPlayerIds',
    );
    ok(submitDeclaration(r.code, r.ids[1], 10), 'declare p1');
    fireUntil(() => room(r.code).game.tragedy?.stage === 'reveal', 'стадии reveal');
    check(
      !('lockedPlayerIds' in room(r.code).game.tragedy!),
      "замки: со стадии reveal ключа lockedPlayerIds нет ('in' === false)",
    );
    waitRequest(r.code);
    check(
      !('lockedPlayerIds' in room(r.code).game.tragedy!),
      "замки: на стадии request ключа lockedPlayerIds нет ('in' === false)",
    );
    r.ids.forEach((id) => ok(submitRequest(r.code, id, 10), 'request'));
    waitResults(r.code);
    check(
      !('lockedPlayerIds' in room(r.code).game.tragedy!),
      "замки: в results ключа lockedPlayerIds нет ('in' === false)",
    );
  } finally {
    destroySimRoom(r.code);
  }
}

// ===== 4b. Замки и приватность: сокетный путь (ТВ + все телефоны) =====

const NAMES = ['Анна', 'Борис', 'Виктор', 'Дарья'] as const;
const SHARES = [37, 61, 83] as const; // характерные числа для поиска утечки
const LAST_SHARE = 29;

interface Viewer {
  name: string;
  role: 'host' | 'player';
  playerId: string;
  state: Room | null;
  raw: string;
}

function attachViewer(v: Viewer, s: Awaited<ReturnType<typeof connect>>): void {
  const tracker = new SyncTracker();
  s.on('room:state', (state: Room, meta?: StateMeta) => {
    const res = tracker.accept(state, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: ${v.name} ${res.status} (seq=${meta?.seq}, фаза ${state.game.phase})`);
    }
    v.state = state;
    v.raw = JSON.stringify(state);
    checkPrivacy({ name: v.name, role: v.role, playerId: v.playerId }, state);
  });
}

function stageOf(s: Room | null): string {
  if (!s) return '';
  if (s.game.phase === 'results') return 'results';
  if (s.game.phase === 'act3_tragedy') return s.game.tragedy?.stage ?? '';
  return '';
}

// Проверка одногоdeclare-payload: замки публичны и корректны, значений нет.
function checkDeclarePayload(v: Viewer, expectedLocked: string[], submittedShares: Map<string, number>): void {
  const t = v.state!.game.tragedy!;
  if (t.declarations.length !== 0 || t.pot !== null) {
    die(`PRIVACY_VIOLATION: ${v.name} на declare видит declarations/pot (${t.declarations.length}/${t.pot})`);
  }
  const locked = t.lockedPlayerIds;
  if (!Array.isArray(locked)) die(`FAIL: ${v.name} на declare нет lockedPlayerIds`);
  if (JSON.stringify(locked) !== JSON.stringify(expectedLocked)) {
    die(`FAIL: ${v.name} lockedPlayerIds ${JSON.stringify(locked)} != ${JSON.stringify(expectedLocked)}`);
  }
  if (locked.some((id) => typeof id !== 'string')) {
    die(`FAIL: ${v.name} lockedPlayerIds содержит не строки-id`);
  }
  if (v.role === 'host') {
    if (t.myDeclaration !== undefined) {
      die(`PRIVACY_VIOLATION: ТВ получил myDeclaration на declare`);
    }
  } else {
    const expected = submittedShares.get(v.playerId);
    if (t.myDeclaration !== expected) {
      die(`PRIVACY_VIOLATION: ${v.name} myDeclaration=${t.myDeclaration} != ${expected} на declare`);
    }
  }
  // Числовой поиск по tragedy без легитимных myDeclaration/lockedPlayerIds
  // (id — случайные строки, могут содержать цифры; сами id проверяем выше).
  const { myDeclaration, lockedPlayerIds, ...rest } = t;
  void myDeclaration;
  void lockedPlayerIds;
  const sanitized = JSON.stringify(rest);
  if (/\b(37|61|83)\b/.test(sanitized)) {
    die(`PRIVACY_VIOLATION: ${v.name} на declare получил значение объявления в tragedy: ${sanitized}`);
  }
  if (v.raw.includes('"share":')) {
    die(`PRIVACY_VIOLATION: ${v.name} на declare получил поле share в payload`);
  }
}

async function locksSocket(): Promise<void> {
  const server = await startSeededServer(0);
  const sockets: Awaited<ReturnType<typeof connect>>[] = [];
  try {
    const host: Viewer = { name: 'ТВ', role: 'host', playerId: '', state: null, raw: '' };
    const hostSocket = await connect();
    sockets.push(hostSocket);
    attachViewer(host, hostSocket);
    const created = await emit(hostSocket, 'room:create', { duration: 10 });
    if (!created.ok || !created.code) die(`FAIL: room:create: ${created.error}`);
    const code = created.code;
    const players: Viewer[] = [];
    const playerIds: string[] = [];
    for (let i = 0; i < NAMES.length; i++) {
      const s = await connect();
      sockets.push(s);
      const joined = await emit(s, 'room:join', { code, name: NAMES[i] });
      if (!joined.ok || !joined.playerId) die(`FAIL: join ${NAMES[i]}: ${joined.error}`);
      playerIds.push(joined.playerId);
      const v: Viewer = { name: NAMES[i], role: 'player', playerId: joined.playerId, state: null, raw: '' };
      attachViewer(v, s);
      players.push(v);
    }
    const viewers = [host, ...players];
    const started = await emit(hostSocket, 'game:start');
    if (!started.ok) die(`FAIL: game:start: ${started.error}`);
    await waitFor(() => viewers.every((v) => v.state?.game.phase === 'act1_focal'), 45_000, 'act1_focal у всех');
    for (let i = 0; i < NAMES.length; i++) {
      const ack = await emit(sockets[i + 1], 'focal:answer', { answer: 'кот' });
      if (!ack.ok) die(`FAIL: focal:answer ${NAMES[i]}: ${ack.error}`);
    }
    await waitFor(() => host.state?.game.phase === 'auction', 90_000, 'auction');
    for (let i = 0; i < NAMES.length; i++) {
      const ack = await emit(sockets[i + 1], 'auction:bid', { bid: 0 });
      if (!ack.ok) die(`FAIL: auction:bid ${NAMES[i]}: ${ack.error}`);
    }
    await waitFor(() => viewers.every((v) => v.state?.game.phase === 'tragedy_position'), 120_000, 'tragedy_position у всех');
    await waitFor(() => viewers.every((v) => stageOf(v.state) === 'declare'), 60_000, 'declare у всех');

    // Изначально замки пусты у всех.
    for (const v of viewers) {
      const locked = v.state!.game.tragedy!.lockedPlayerIds;
      if (!Array.isArray(locked) || locked.length !== 0) {
        die(`FAIL: ${v.name} изначально lockedPlayerIds не [] (${JSON.stringify(locked)})`);
      }
    }
    console.log('ok: замки socket — изначально lockedPlayerIds = [] у ТВ и всех телефонов');

    // Трое фиксируют характерные значения; четвёртый держит полный таймер.
    const submittedShares = new Map<string, number>();
    for (let k = 0; k < SHARES.length; k++) {
      const ack = await emit(sockets[k + 1], 'tragedy:declare', { share: SHARES[k] });
      if (!ack.ok) die(`FAIL: tragedy:declare ${NAMES[k]}: ${ack.error}`);
      submittedShares.set(playerIds[k], SHARES[k]);
      await waitFor(
        () => viewers.every((v) => v.state?.game.tragedy?.declaredCount === k + 1),
        15_000,
        `declaredCount=${k + 1} у всех`,
      );
      const expectedLocked = playerIds.filter((id) => submittedShares.has(id));
      for (const v of viewers) checkDeclarePayload(v, expectedLocked, submittedShares);
      console.log(`ok: замки socket — после подачи ${k + 1}: lockedPlayerIds верны у всех, значений объявлений нет ни у кого`);
    }

    // Последний фиксирует → досрочный reveal; ключ удалён у всех.
    const ack = await emit(sockets[4], 'tragedy:declare', { share: LAST_SHARE });
    if (!ack.ok) die(`FAIL: tragedy:declare ${NAMES[3]}: ${ack.error}`);
    await waitFor(() => viewers.every((v) => stageOf(v.state) === 'reveal'), 45_000, 'reveal у всех');
    for (const v of viewers) {
      const t = v.state!.game.tragedy!;
      if ('lockedPlayerIds' in t) die(`FAIL: ${v.name} на reveal остался ключ lockedPlayerIds`);
      if ('allSubmittedEarly' in t) die(`FAIL: ${v.name} на reveal остался ключ allSubmittedEarly`);
      const shares = [...SHARES, LAST_SHARE];
      for (let i = 0; i < shares.length; i++) {
        const d = t.declarations.find((x) => x.playerId === playerIds[i]);
        if (!d || d.share !== shares[i]) die(`FAIL: ${v.name} на reveal объявление ${NAMES[i]} != ${shares[i]}`);
      }
    }
    console.log('ok: замки socket — на reveal ключа lockedPlayerIds нет, объявления раскрыты');

    await waitFor(() => viewers.every((v) => stageOf(v.state) === 'request'), 60_000, 'request у всех');
    for (const v of viewers) {
      if ('lockedPlayerIds' in v.state!.game.tragedy!) die(`FAIL: ${v.name} на request остался ключ lockedPlayerIds`);
    }
    console.log('ok: замки socket — на request ключа lockedPlayerIds нет');

    for (let i = 0; i < NAMES.length; i++) {
      const req = await emit(sockets[i + 1], 'tragedy:request', { share: 10 });
      if (!req.ok) die(`FAIL: tragedy:request ${NAMES[i]}: ${req.error}`);
    }
    await waitFor(() => viewers.every((v) => stageOf(v.state) === 'results'), 45_000, 'results у всех');
    for (const v of viewers) {
      const t = v.state!.game.tragedy!;
      if ('lockedPlayerIds' in t) die(`FAIL: ${v.name} в results остался ключ lockedPlayerIds`);
      if ('allSubmittedEarly' in t) die(`FAIL: ${v.name} в results остался ключ allSubmittedEarly`);
    }
    console.log('ok: замки socket — в results ключей lockedPlayerIds/allSubmittedEarly нет');
    hostSocket.emit('room:leave');
    await wait(200);
  } catch (err) {
    console.error(`server log tail:\n${server.log().slice(-2000)}`);
    throw err;
  } finally {
    for (const s of sockets) s.disconnect();
    server.stop();
  }
}

async function main(): Promise<void> {
  initEngine();
  timerDeclareDrop();
  timerRequestDrop();
  timerOthersNotSubmitted();
  timerLastFourSeconds();
  timerAlreadyEarly();
  timerNobodyConnected();
  timerNormalEarlyNoFlag();
  raccoonAllZero();
  raccoonNonZeroBranches();
  raccoonDisabledAtTwo();
  potTableChecks();
  matchN9();
  locksInProcess();
  await locksSocket();
  if (failures.length > 0) {
    console.error(`FIXES TRAGEDY FAILED: ${failures.length} проверок`);
    process.exit(1);
  }
  console.log('FIXES TRAGEDY PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));
