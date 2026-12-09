// Матчи 2–10 игроков (t66u/t70u): in-process dispatch на виртуальных часах
// (как tests/host-reconnect/grace.ts), без сокетов — быстро и детерминированно.
// Для каждого N=2..10 полный матч duration=20 ботами до results (для N=2 и
// N=10 ещё duration=30): без зависаний, котёл/лимит по potParamsForN(N)
// (limit = k·√N + gap/2, pot ≤ limit), инсайты ≥ 0, приватность. Плюс:
// старт с 1 отклонён без потребления ГПСЧ, 11-й «Комната заполнена», эмодзи
// 10 игроков разные, ротация N=2 без who-in-room/fake-artist, selectRounds
// с connectedCount ≥ 3 не меняет ротацию, раздел прибыли N=2 (ультиматум)
// и N=3 (порог ≥1/2), таблица potParamsForN.
// Запуск: node orchestration/lib/check.mjs tests/bots/players-2-10-match.ts
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  POT_LIMIT_GAP_FACTOR,
  PROFIT_POOL,
  TRAGEDY_POT_MIN,
  potParamsForN,
  type MatchDuration,
  type Room,
} from '@party-game/shared';
import { dispatch, type Conn, type Transport } from '../../server/src/commands';
import { getRoom, initRooms } from '../../server/src/rooms';
import {
  createRng,
  createVirtualClock,
  initRoomRng,
  roomRandom,
  setClock,
  type VirtualClock,
} from '../../server/src/runtime';
import { selectRounds } from '../../server/games/rotation';
import * as profit from '../../server/games/profit-sharing';
import { checkPrivacy } from '../lib/privacy';
import { die } from '../lib/net';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let clock: VirtualClock;
const transport: Transport = { join() {}, leave() {}, sendFullState() {} };
const failures: string[] = [];
// Фазы каждого commit текущей комнаты (для проверки ротации N=2).
let phasesSeen: Set<string> = new Set();

function check(cond: boolean, label: string): void {
  if (cond) {
    console.log(`ok: ${label}`);
  } else {
    failures.push(label);
    console.error(`FAIL: ${label}`);
  }
}

function ok(res: { ok: boolean; error?: string }, what: string): void {
  if (!res.ok) die(`FAIL: ${what}: ${res.error}`);
}

// Инварианты на каждом commit. checkPrivacy из tests/lib/privacy применим к
// raw-состоянию, пока в нём нет легитимных серверных секретов, которые
// фильтрует viewFor (чужие артефакты после вскрытия бокса, results PD с
// betrayerIds): payload-фильтрация покрыта сокетными тестами (pd-views,
// pot-flow, player-drop). Инварианты хранения трагедии и слова ФХ проверяем
// всегда — они не зависят от viewFor.
function inspectCommit(s: Room): void {
  phasesSeen.add(s.game.phase);
  for (const p of s.players) {
    if (p.insights < 0) die(`FAIL: инсайты ${p.id} = ${p.insights} < 0 (фаза ${s.game.phase})`);
  }
  const g = s.game;
  if (g.fakeArtist && g.fakeArtist.word !== null) {
    die(`PRIVACY_VIOLATION: слово ФХ в общем состоянии комнаты (фаза ${g.phase})`);
  }
  if (g.tragedy && g.phase !== 'results' && g.tragedy.requests !== null) {
    die(`PRIVACY_VIOLATION: тайные запросы трагедии в состоянии до results (фаза ${g.phase})`);
  }
  if (
    g.tragedy &&
    (g.phase === 'tragedy_position' ||
      (g.phase === 'act3_tragedy' &&
        (g.tragedy.stage === 'position' || g.tragedy.stage === 'declare')))
  ) {
    if (g.tragedy.declarations.length > 0 || g.tragedy.pot !== null) {
      die(`PRIVACY_VIOLATION: объявления/котёл в состоянии до reveal (фаза ${g.phase}, стадия ${g.tragedy.stage})`);
    }
  }
  const rawHasSecrets =
    s.players.some((p) => p.artifact !== null) || Boolean(g.pd?.first || g.pd?.second);
  if (!rawHasSecrets) {
    checkPrivacy({ name: 'raw-host', role: 'host', playerId: '' }, s);
    for (const p of s.players) {
      checkPrivacy({ name: `raw-${p.id}`, role: 'player', playerId: p.id }, s);
    }
  }
}

function makeRoomWithPlayers(
  code: string,
  seed: number,
  n: number,
  duration: MatchDuration,
): { host: Conn; players: Conn[] } {
  const host: Conn = { id: `${code}-host` };
  const created = dispatch(host, 'room:create', { duration }, transport, {
    forceRoom: { code, seed },
  });
  ok(created, `room:create ${code}`);
  const players: Conn[] = [];
  for (let i = 0; i < n; i++) {
    const conn: Conn = { id: `${code}-p${i}` };
    ok(dispatch(conn, 'room:join', { code, name: `P${i}` }, transport), `join P${i} в ${code}`);
    players.push(conn);
  }
  return { host, players };
}

function closeRoom(host: Conn): void {
  dispatch(host, 'room:leave', undefined, transport);
}

// Детерминированные боты: ходят один раз на вход в фазу/стадию.
function act(r: Room, players: Conn[]): void {
  const code = r.code;
  const n = players.length;
  const stage = r.game.tragedy?.stage;
  switch (r.game.phase) {
    case 'act1_focal':
      players.forEach((p) => ok(dispatch(p, 'focal:answer', { answer: 'кот' }, transport), 'focal:answer'));
      break;
    case 'who_vote':
      players.forEach((p, i) =>
        ok(dispatch(p, 'who:vote', { targetId: players[(i + 1) % n].id }, transport), 'who:vote'));
      break;
    case 'pd_subround1':
    case 'pd_subround2':
      players.forEach((p) => ok(dispatch(p, 'pd:choose', { choice: 'cooperate' }, transport), 'pd:choose'));
      break;
    case 'fake_artist_drawing':
      players.forEach((p) => ok(dispatch(p, 'fakeartist:draw', { image: PNG }, transport), 'fakeartist:draw'));
      break;
    case 'fake_artist_voting':
      players.forEach((p, i) =>
        ok(dispatch(p, 'fakeartist:vote', { number: (i % n) + 1 }, transport), 'fakeartist:vote'));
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
      ok(dispatch(dictator, 'profit:propose', { shares }, transport), 'profit:propose');
      break;
    }
    case 'profit_voting':
      players.forEach((p) => ok(dispatch(p, 'profit:vote', { accept: true }, transport), 'profit:vote'));
      break;
    case 'auction':
      players.forEach((p, i) => ok(dispatch(p, 'auction:bid', { bid: i % 4 }, transport), 'auction:bid'));
      break;
    case 'act3_tragedy':
      if (stage === 'declare') {
        // Сумма объявлений подбирается так, чтобы pot = floor((1+margin)·S)
        // был строго между MIN и L0: только так проверка различает margin
        // 0.3 (N=2) / 0.4 (N=9/10) / 0.5 — клампы скрыли бы разницу.
        const banks = r.players.filter((p) => p.connected).map((p) => p.insights);
        const gap = Math.max(...banks) - Math.min(...banks);
        const params = potParamsForN(n);
        const limit = params.k * Math.sqrt(n) + gap * POT_LIMIT_GAP_FACTOR;
        const targetS = Math.ceil((TRAGEDY_POT_MIN + limit) / 2 / (1 + params.margin));
        // Держатель double_request объявляет 0 (удвоение не ломает сумму).
        const payers = players.filter(
          (p) => r.players.find((x) => x.id === p.id)?.artifact !== 'double_request',
        );
        const base = Math.floor(targetS / payers.length);
        players.forEach((p) => {
          const idx = payers.indexOf(p);
          const share = idx < 0 ? 0 : base + (idx < targetS - base * payers.length ? 1 : 0);
          ok(dispatch(p, 'tragedy:declare', { share }, transport), 'tragedy:declare');
        });
      } else if (stage === 'request') {
        players.forEach((p, i) =>
          ok(dispatch(p, 'tragedy:request', { share: 10 + i }, transport), 'tragedy:request'));
      }
      break;
    default:
      break;
  }
}

function runMatch(n: number, duration: MatchDuration, seed: number): void {
  const code = `M${n}D${duration}`;
  const label = `N=${n} duration=${duration}`;
  phasesSeen = new Set();
  const { host, players } = makeRoomWithPlayers(code, seed, n, duration);
  ok(dispatch(host, 'game:start', undefined, transport), `game:start ${label}`);

  const acted = new Set<string>();
  let revealBanks: number[] | null = null;
  let steps = 0;
  for (;;) {
    const r = getRoom(code);
    if (!r) die(`FAIL: ${label} — комната исчезла до results`);
    if (r.game.phase === 'results') break;
    if (++steps > 200) die(`FAIL: ${label} — зависание: ${steps} таймеров, фаза ${r.game.phase}`);
    const key = `${r.game.round}|${r.game.phase}|${r.game.tragedy?.stage ?? ''}`;
    if (!acted.has(key)) {
      acted.add(key);
      act(r, players);
    }
    if (r.game.phase === 'act3_tragedy' && r.game.tragedy?.stage === 'reveal' && revealBanks === null) {
      revealBanks = r.players.filter((p) => p.connected).map((p) => p.insights);
    }
    if (!clock.fireNext()) die(`FAIL: ${label} — очередь таймеров пуста в фазе ${r.game.phase}`);
  }

  const final = getRoom(code)!;
  const t = final.game.tragedy;
  if (!t || t.pot === null || t.limit === null || t.declaredSum === null) {
    die(`FAIL: ${label} — трагедия не посчитана в results`);
  }
  if (!revealBanks || revealBanks.length !== n) die(`FAIL: ${label} — банки снимка не собраны`);
  const params = potParamsForN(n);
  const gap = Math.max(...revealBanks) - Math.min(...revealBanks);
  const expectedLimit = params.k * Math.sqrt(n) + gap * POT_LIMIT_GAP_FACTOR;
  check(t.limit === expectedLimit, `${label}: limit = ${params.k}·√${n} + gap/2 = ${expectedLimit} (факт ${t.limit})`);
  check(t.pot <= t.limit, `${label}: pot ${t.pot} ≤ limit ${t.limit}`);
  const expectedPot = Math.min(
    expectedLimit,
    Math.max(TRAGEDY_POT_MIN, Math.floor((1 + params.margin) * t.declaredSum)),
  );
  check(t.pot === expectedPot, `${label}: pot по margin=${params.margin} от S=${t.declaredSum} = ${expectedPot} (факт ${t.pot})`);
  // Без клампов: проверка margin реально различает 0.3/0.4/0.5.
  check(
    t.pot > TRAGEDY_POT_MIN && t.pot < t.limit,
    `${label}: pot ${t.pot} строго между MIN=${TRAGEDY_POT_MIN} и L0 (margin проверен без клампов)`,
  );
  check(final.players.every((p) => p.insights >= 0), `${label}: инсайты ≥ 0 в results`);
  if (n === 2) {
    const forbidden = [...phasesSeen].filter((ph) => ph.startsWith('who_') || ph.startsWith('fake_artist_'));
    check(forbidden.length === 0, `${label}: ротация без who-in-room/fake-artist (фазы: ${[...phasesSeen].join(',')})`);
  }
  console.log(
    `N=${n} duration=${duration}: results за ${steps} таймеров, limit=${t.limit}, pot=${t.pot}, ` +
      `S=${t.declaredSum}, exploded=${t.exploded} — OK`,
  );
  closeRoom(host);
}

// ===== отдельные проверки =====

function soloStartRejected(): void {
  const code = 'SOLO';
  const seed = 987654321;
  const { host, players } = makeRoomWithPlayers(code, seed, 1, 20);
  const ack = dispatch(host, 'game:start', undefined, transport);
  check(
    ack.ok === false && ack.error === `Нужно минимум ${MIN_PLAYERS} игрока`,
    `1 подключённый: старт отклонён («${ack.error}»)`,
  );
  check(getRoom(code)?.game.phase === 'lobby', '1 подключённый: фаза осталась lobby');
  // ГПСЧ комнаты не потреблён: первый бросок совпадает с первым броском
  // createRng(seed) (join/create с forceRoom его не трогают).
  const expectedFirst = createRng(seed)();
  check(roomRandom(code) === expectedFirst, '1 подключённый: ГПСЧ комнаты не потреблён');
  void players;
  closeRoom(host);
}

function eleventhRejected(): void {
  const code = 'FULL';
  const { host, players } = makeRoomWithPlayers(code, 555, MAX_PLAYERS, 20);
  const room = getRoom(code)!;
  check(room.players.length === MAX_PLAYERS, `10 игроков вошли (MAX_PLAYERS=${MAX_PLAYERS})`);
  check(
    new Set(room.players.map((p) => p.emoji)).size === MAX_PLAYERS,
    'эмодзи у 10 игроков разные',
  );
  const late: Conn = { id: 'FULL-p10' };
  const ack = dispatch(late, 'room:join', { code, name: 'P10' }, transport);
  check(ack.ok === false && ack.error === 'Комната заполнена', `11-й отклонён («${ack.error}»)`);
  check(getRoom(code)?.players.length === MAX_PLAYERS, 'состав не изменился после отказа 11-му');
  void players;
  closeRoom(host);
}

function rotationChecks(): void {
  const code = 'ROT';
  const seeds = [1, 2, 3, 42, 20261208];
  for (const seed of seeds) {
    for (const duration of [10, 20, 30] as MatchDuration[]) {
      initRoomRng(code, seed);
      const rounds2 = selectRounds(code, duration, [], 2);
      check(
        !rounds2.includes('who-in-room') && !rounds2.includes('fake-artist'),
        `selectRounds N=2 seed=${seed} d=${duration}: ${rounds2.join(',')} без who/fa`,
      );
      for (let n = 3; n <= 10; n++) {
        initRoomRng(code, seed);
        const withCount = selectRounds(code, duration, [], n);
        initRoomRng(code, seed);
        const without = selectRounds(code, duration);
        check(
          withCount.join(',') === without.join(','),
          `selectRounds N=${n} seed=${seed} d=${duration}: connectedCount не меняет ротацию`,
        );
      }
    }
  }
}

// Раздел прибыли из lobby: startRound допускает lobby, движок тот же.
function profitScenario(
  label: string,
  n: number,
  votes: (boolean | null)[],
  expectedAccepted: boolean,
): void {
  const code = `PR${n}${votes.map((v) => (v === null ? 's' : v ? 'y' : 'n')).join('')}`;
  const { host, players } = makeRoomWithPlayers(code, 777, n, 20);
  profit.startRound(code);
  const dictatorId = profit.getDictatorId(code);
  if (!dictatorId) die(`FAIL: ${label} — диктатор не выбран`);
  const dictator = players.find((p) => p.id === dictatorId)!;
  const base = Math.floor(PROFIT_POOL / n);
  const shares = players.map((p, i) => ({
    playerId: p.id,
    amount: base + (i < PROFIT_POOL - base * n ? 1 : 0),
  }));
  ok(dispatch(dictator, 'profit:propose', { shares }, transport), `${label}: propose`);
  if (!clock.fireNext()) die(`FAIL: ${label} — нет таймера proposal`);
  if (getRoom(code)?.game.phase !== 'profit_voting') die(`FAIL: ${label} — не дошли до profit_voting`);
  players.forEach((p, i) => {
    if (votes[i] !== null) {
      ok(dispatch(p, 'profit:vote', { accept: votes[i] }, transport), `${label}: vote P${i}`);
    }
  });
  // Либо досрочное завершение (все проголосовали, 2с), либо полный таймер 20с.
  if (!clock.fireNext()) die(`FAIL: ${label} — нет таймера голосования`);
  const g = getRoom(code)?.game;
  if (g?.phase !== 'profit_results') die(`FAIL: ${label} — не дошли до profit_results (${g?.phase})`);
  check(
    g.profit?.accepted === expectedAccepted,
    `${label}: accepted=${g.profit?.accepted} (ожидалось ${expectedAccepted})`,
  );
  closeRoom(host);
}

function potParamsChecks(): void {
  check(MIN_PLAYERS === 2 && MAX_PLAYERS === 10, 'MIN_PLAYERS=2, MAX_PLAYERS=10');
  const p2 = potParamsForN(2);
  check(p2.k === 110 && p2.margin === 0.3, `potParamsForN(2) = 110/0.3 (факт ${p2.k}/${p2.margin})`);
  for (let n = 3; n <= 8; n++) {
    const p = potParamsForN(n);
    check(p.k === 110 && p.margin === 0.5, `potParamsForN(${n}) = 110/0.5 (факт ${p.k}/${p.margin})`);
  }
  // N=9: 110/0.4 — предварительно, t73u (было 110/0.5).
  const p9 = potParamsForN(9);
  check(p9.k === 110 && p9.margin === 0.4, `potParamsForN(9) = 110/0.4 (факт ${p9.k}/${p9.margin})`);
  const p10 = potParamsForN(10);
  check(p10.k === 120 && p10.margin === 0.4, `potParamsForN(10) = 120/0.4 (факт ${p10.k}/${p10.margin})`);
  check(
    potParamsForN(1).k === p2.k && potParamsForN(1).margin === p2.margin,
    'potParamsForN(1) = как N=2',
  );
  check(
    potParamsForN(11).k === p10.k && potParamsForN(11).margin === p10.margin,
    'potParamsForN(11) = как N=10',
  );
}

function main(): void {
  clock = createVirtualClock(10_000_000);
  setClock(clock);
  initRooms({ onChange: inspectCommit, onClosed: () => {} });

  potParamsChecks();
  soloStartRejected();
  eleventhRejected();
  rotationChecks();

  // Раздел прибыли: N=2 — ультиматум (оба «за»), N=3 — прежний порог ≥1/2.
  profitScenario('прибыль N=2, одно «за» + молчание', 2, [true, null], false);
  profitScenario('прибыль N=2, одно «за» + одно «против»', 2, [true, false], false);
  profitScenario('прибыль N=2, два «за»', 2, [true, true], true);
  profitScenario('прибыль N=3, два «за» из 3', 3, [true, true, false], true);
  profitScenario('прибыль N=3, одно «за» из 3', 3, [true, false, false], false);

  // Полные матчи: каждый N=2..10 duration=20; N=2 и N=10 ещё duration=30.
  for (let n = 2; n <= 10; n++) {
    runMatch(n, 20, 20261208 + n);
    if (n === 2 || n === 10) runMatch(n, 30, 20261208 + n * 31);
  }

  if (failures.length > 0) {
    console.error(`PLAYERS 2-10 MATCH FAILED: ${failures.length} проверок`);
    process.exit(1);
  }
  console.log('PLAYERS 2-10 MATCH PASSED');
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
}
