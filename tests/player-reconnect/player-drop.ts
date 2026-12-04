// Переподключение игрока через сокеты: ТВ + 6 ботов, матч duration=20.
// Детерминированный прогон: СОБСТВЕННЫЙ сервер с SERVER_SEED=6
// (tests/lib/server.ts, SMOKE_URL обёртки игнорируется), PLAYER_GRACE_MS
// задан явно (120с — дольше матча, истечение grace покрыто in-process
// тестом tests/player-reconnect/grace.ts). Ротация предсказывается тем же
// кодом (createRng + selectRounds): вторая игра — fake-artist.
// Сценарии: обрыв посреди фокальных точек (фаза НЕ на паузе, досрочное
// раскрытие срабатывает без игрока), возврат по токену (тот же playerId,
// счёт/инсайты, полное состояние), два обрыва на рисовании ФХ (не-фейк
// сохраняет слово, фейк по-прежнему его не видит), неверный токен и
// room:join с тем же именем отклонены, токены не утекают в room:state,
// матч до results, room:leave → replay CLI ok:true → фикстура.
// Запуск: node orchestration/lib/check.mjs tests/player-reconnect/player-drop.ts
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Socket } from 'socket.io-client';
import { ROOM_CODE_LENGTH, SyncTracker, type Room, type StateMeta } from '@party-game/shared';
import { createRng, dropRoomRng, initRoomRng } from '../../server/src/runtime';
import { selectRounds } from '../../server/games/rotation';
import { activeNow, connect, die, emit, healthOk, wait, waitFor } from '../lib/net';
import { startSeededServer } from '../lib/server';
import { checkPrivacy } from '../lib/privacy';
import { Bot, type Strategy } from '../lib/bot';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const SERVER_SEED = 6;
const PLAYER_GRACE_MS = 120_000;
const RANDOM_SEED = 20261130;

function assert(cond: boolean, msg: string): void {
  if (!cond) die(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
}

// Скан каждого room:state на утечку любого токена + накопление для финала.
const allTokens: string[] = [];
const allPayloads: { who: string; state: Room; meta?: StateMeta }[] = [];
function scanToken(who: string, s: Room, meta?: StateMeta): void {
  const text = JSON.stringify(s) + JSON.stringify(meta ?? null);
  for (const t of allTokens) {
    if (text.includes(t)) {
      die(`PRIVACY_VIOLATION: токен утекл в room:state получателю ${who} (фаза ${s.game.phase})`);
    }
  }
  allPayloads.push({ who, state: s, meta });
}

interface HostLink {
  socket: Socket;
  tracker: SyncTracker;
  state: Room | null;
}

function attachHost(socket: Socket): HostLink {
  const link: HostLink = { socket, tracker: new SyncTracker(), state: null };
  socket.on('room:state', (s: Room, meta?: StateMeta) => {
    const res = link.tracker.accept(s, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: host ${res.status} (seq=${meta?.seq}, фаза ${s.game.phase})`);
    }
    if (link.state?.game.phase !== s.game.phase) {
      console.log(`ТВ phase ${link.state?.game.phase ?? '∅'} → ${s.game.phase} (seq=${meta?.seq})`);
    }
    link.state = s;
    scanToken('host', s, meta);
    checkPrivacy({ name: 'host', role: 'host', playerId: '' }, s);
  });
  return link;
}

const SPECS: [string, Strategy][] = [
  ['Greedy1', 'greedy'],
  ['Greedy2', 'greedy'],
  ['Coop1', 'cooperator'],
  ['Coop2', 'cooperator'],
  ['Rand1', 'random'],
  ['Chaos1', 'chaotic'],
];

async function main(): Promise<void> {
  const t0 = Date.now();
  // При редиректе в файл stdout буферизуется, и 20/20-лог врёт про момент падения.
  const stamp = (args: unknown[]) =>
    `t+${Date.now() - t0}ms ` + args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
  console.log = (...args: unknown[]) => {
    fs.writeSync(process.stdout.fd, stamp(args) + '\n');
  };
  const origErr = console.error;
  console.error = (...args: unknown[]) => {
    const msg = stamp(args);
    fs.writeSync(process.stderr.fd, msg + '\n');
    origErr.call(console, msg);
  };
  const server = await startSeededServer(SERVER_SEED, {
    PLAYER_GRACE_MS: String(PLAYER_GRACE_MS),
    DEBUG_TIMERS: '1',
  });
  console.log('сервер поднят');
  const recordDir = server.replayDir;
  // Диагностика зависаний: при любом падении теста печатаем лог сервера
  // (ошибки таймеров, закрытия комнат), иначе причина не видна.
  process.on('exit', (code) => {
    if (code !== 0) console.error(`--- seeded server log (tail) ---\n${server.log().slice(-12000)}`);
  });

  try {
    // Тот же порядок вызовов serverRandom, что на свежем сервере: код, затем сид.
    const seedRng = createRng(SERVER_SEED);
    const expectedCode = String(Math.floor(seedRng() * 10 ** ROOM_CODE_LENGTH)).padStart(
      ROOM_CODE_LENGTH,
      '0',
    );
    const roomSeed = Math.floor(seedRng() * 2 ** 32);

    const stray = await connect(); // сокет для неверных reclaim — вне комнаты

    const hostSocket = await connect();
    let matchOver = false;
    hostSocket.on('disconnect', () => {
      if (!matchOver) die('FAIL: сокет ТВ оборвался во время матча (сервер упал или ping timeout)');
    });
    const host = attachHost(hostSocket);
    const created = await emit(hostSocket, 'room:create', { duration: 20 });
    if (!created.ok || !created.code || !created.hostToken) {
      die(`FAIL: room:create: ${created.error}`);
    }
    const code = created.code;
    const hostToken = created.hostToken;
    allTokens.push(hostToken);
    console.log(`seed ${SERVER_SEED} → комната ${code} (сид ${roomSeed})`);
    assert(code === expectedCode, `код комнаты совпал с предсказанием по SERVER_SEED=${SERVER_SEED}`);

    // Счётчик полных состояний на бота: возврат по токену обязан прислать full.
    const fullCount = new Map<string, number>();
    const bots: Bot[] = [];
    for (const [i, [name, strategy]] of SPECS.entries()) {
      const bot = new Bot(name, strategy, RANDOM_SEED + i * 7919);
      bot.autoAct = false; // ответы включаем вручную вокруг обрывов
      bot.inspect = (s, meta) => {
        scanToken(bot.name, s, meta);
        if (meta?.full) fullCount.set(bot.name, (fullCount.get(bot.name) ?? 0) + 1);
      };
      const s = await connect();
      bot.attach(s);
      const joined = await emit(s, 'room:join', { code, name });
      if (!joined.ok || !joined.playerId || !joined.playerToken) {
        die(`FAIL: join ${name}: ${joined.error}`);
      }
      bot.playerId = joined.playerId;
      bot.playerToken = joined.playerToken;
      bot.code = code;
      allTokens.push(joined.playerToken);
      bots.push(bot);
    }
    assert(new Set(allTokens).size === 7, 'hostToken и 6 playerToken уникальны');

    const started = await emit(hostSocket, 'game:start');
    if (!started.ok) die(`FAIL: game:start: ${started.error}`);
    await waitFor(
      () => host.state?.game.phase === 'act1_focal' && bots.every((b) => b.state?.game.phase === 'act1_focal'),
      // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
      45000,
      'фаза act1_focal у ТВ и всех ботов',
    );

    // Ротация детерминирована: продакшн-selectRounds на предсказанном сиде комнаты.
    initRoomRng(code, roomSeed);
    const rounds = selectRounds(code, 20);
    dropRoomRng(code);
    if (rounds[1] !== 'fake-artist') die(`FAIL: seed не дал ФХ (ротация: ${rounds.join(', ')})`);
    console.log(`ok: ротация предсказана: ${rounds.join(' → ')}`);

    const seesDisconnected = (id: string): boolean =>
      host.state?.players.find((p) => p.id === id)?.connected === false &&
      bots
        .filter((b) => b.playerId !== id)
        .every((b) => b.state?.players.find((p) => p.id === id)?.connected === false);

    // Возврат по токену: новый сокет, тот же playerId, полное состояние.
    const reclaimBot = async (bot: Bot, label: string): Promise<void> => {
      const before = fullCount.get(bot.name) ?? 0;
      bot.reconnected = true;
      bot.tracker.reset();
      const s = await connect();
      bot.attach(s);
      const ack = await emit(s, 'room:reclaim_player', { code, token: bot.playerToken });
      assert(ack.ok && ack.playerId === bot.playerId, `${label}: reclaim вернул тот же playerId (${bot.name})`);
      await waitFor(
        () => (fullCount.get(bot.name) ?? 0) > before,
        // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
        45000,
        `${label}: полное состояние на новом сокете ${bot.name}`,
      );
      const me = bot.state?.players.find((p) => p.id === bot.playerId);
      assert(me?.connected === true, `${label}: ${bot.name} снова connected=true`);
      assert(bot.state?.players.length === 6, `${label}: слот не задвоился`);
    };

    // --- обрыв №1: посреди фокальных точек, до ответов ---
    const victim = bots[0];
    const meBefore = host.state?.players.find((p) => p.id === victim.playerId);
    const scoreBefore = meBefore?.score;
    const insightsBefore = meBefore?.insights;
    const endsAtBefore = host.state?.game.timerEndsAt;
    victim.socket.disconnect();
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => seesDisconnected(victim.playerId), 45000, 'connected=false у ТВ и остальных игроков');
    assert(host.state?.hostConnected !== false, 'отключение игрока не трогает ведущего');
    assert(
      host.state?.game.timerEndsAt === endsAtBefore,
      'таймер фазы НЕ сдвинут и НЕ на паузе после отключения игрока',
    );

    // Неверные возвраты и кража имени, пока место в grace.
    const wrong = await emit(stray, 'room:reclaim_player', { code, token: '0'.repeat(32) });
    assert(wrong.ok === false, 'reclaim с неверным токеном отклонён');
    const hostAsPlayer = await emit(stray, 'room:reclaim_player', { code, token: hostToken });
    assert(hostAsPlayer.ok === false, 'токен ведущего не даёт место игрока');
    const wrongRoom = await emit(stray, 'room:reclaim_player', { code: `${code}0`, token: victim.playerToken });
    assert(wrongRoom.ok === false, 'верный токен + несуществующая комната отклонены');
    const nameGrab = await emit(stray, 'room:join', { code, name: victim.name });
    assert(nameGrab.ok === false && nameGrab.error === 'Это имя уже занято', 'room:join с именем отключённого игрока не крадёт место');
    assert(
      host.state?.players.length === 6 &&
        host.state.players.some((p) => p.id === victim.playerId && p.connected === false),
      'отказы не изменили состав комнаты',
    );

    // Остальные отвечают: досрочное раскрытие срабатывает, пока игрок офлайн.
    for (const b of bots.slice(1)) {
      b.autoAct = true;
      if (b.state) b.act(b.state);
    }
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => host.state?.game.focal?.answersCount === 5, 45000, '5 ответов остальных игроков');
    // Досрочное раскрытие — таймер 2с: запас на опоздание сторожа после
    // паузы машины (~15–30с), не длительность фазы.
    await waitFor(() => host.state?.game.phase === 'reveal', 60000, 'досрочное раскрытие без отключённого игрока');
    assert(
      host.state.players.find((p) => p.id === victim.playerId)?.connected === false,
      'фаза сменилась на reveal, пока игрок офлайн (фазы не на паузе)',
    );

    await reclaimBot(victim, 'обрыв №1');
    const meAfter = victim.state?.players.find((p) => p.id === victim.playerId);
    assert(meAfter?.score === scoreBefore && meAfter?.insights === insightsBefore, 'счёт и инсайты сохранены при возврате');
    // Broadcast о возврате может прийти на ТВ позже full-state игрока
    // (разные сокеты): ждём, а не утверждаем мгновенно. 45с — тестовый
    // запас на паузу машины, не длительность фазы.
    await waitFor(
      () => host.state?.players.find((p) => p.id === victim.playerId)?.connected === true,
      45000,
      'ТВ снова видит игрока подключённым',
    );
    console.log('ok: ТВ снова видит игрока подключённым');

    // Боты молчат до рисования ФХ, чтобы обрывы пришлись на середину рисования.
    for (const b of bots) b.autoAct = false;
    const snap = () => {
      const r = host.state;
      const connected = r?.players.filter((p) => p.connected).length;
      return (
        `phase=${r?.game.phase} timerEndsAt=${r?.game.timerEndsAt} ` +
        `serverTime=${r?.game.serverTime} now=${Date.now()} ` +
        `hostConnected=${r?.hostConnected} players=${connected}/${r?.players.length}`
      );
    };
    console.log(`ждём раунд 2: ${snap()}`);
    const waitStart = activeNow();
    let leftReveal = false;
    let overdueSince: number | null = null;
    // 120с активного времени — тестовый запас на паузу машины (паузы
    // вычитаются), не длительность фазы (early reveal 2с + reveal 12с).
    while (activeNow() - waitStart < 120_000) {
      if (host.state?.hostConnected === false) {
        die(`FAIL: ТВ отключён во время ожидания раунда 2 (${snap()})`);
      }
      const ph = host.state?.game.phase;
      if (ph !== undefined && ph !== 'act1_focal' && ph !== 'reveal') {
        leftReveal = true;
        break;
      }
      const ends = host.state?.game.timerEndsAt;
      // Стопор: overdue > 45с должен держаться 10с активного времени.
      // После паузы машины сторож догоняет на ближайшем тике (~1с), и
      // единичный всплеск overdue сразу после разморозки — не стопор.
      if (ends != null && Date.now() - ends > 45_000) {
        if (overdueSince === null) overdueSince = activeNow();
        if (activeNow() - overdueSince > 10_000) {
          console.error(`--- seeded server log (tail) ---\n${server.log().slice(-12000)}`);
          die(`FAIL: фаза зависла, timerEndsAt прошёл более 45с (${snap()})`);
        }
      } else {
        overdueSince = null;
      }
      if ((activeNow() - waitStart) % 5000 < 150) {
        console.log(`ещё в фокальных/reveal: ${snap()}`);
      }
      await wait(100);
    }
    if (!leftReveal) {
      console.error(`--- seeded server log (tail) ---\n${server.log().slice(-4000)}`);
      die(`FAIL: не дождались за 120000ms: раунд 2 после фокальных точек (${snap()})`);
    }
    if (host.state?.game.phase !== 'fake_artist_drawing') {
      die(`FAIL: seed не дал ФХ (раунд 2: ${host.state?.game.phase}; ${snap()})`);
    }
    await waitFor(
      () => bots.every((b) => b.state?.game.phase === 'fake_artist_drawing'),
      // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
      45000,
      'фаза рисования у всех ботов',
    );
    console.log('ok: раунд 2 — fake_artist_drawing, как предсказано');

    const words = bots.map((b) => b.state?.game.fakeArtist?.word);
    assert(words.filter((w) => w === null).length === 1, 'слово скрыто ровно от одного игрока (фальшивого)');
    const visibleWord = words.find((w) => w !== null);
    assert(words.filter((w) => w !== null).every((w) => w === visibleWord), 'остальные видят одно и то же слово');
    assert(host.state?.game.fakeArtist?.word === null, 'ТВ не видит слово во время рисования');
    const nonFake = bots.find((b) => b.state?.game.fakeArtist?.word !== null)!;
    const fake = bots.find((b) => b.state?.game.fakeArtist?.word === null)!;

    // --- обрыв №2: не-фейк на рисовании — слово сохраняется ---
    const endsAtDraw = host.state?.game.timerEndsAt;
    nonFake.socket.disconnect();
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => seesDisconnected(nonFake.playerId), 45000, 'не-фейк отключён на рисовании');
    assert(host.state?.game.timerEndsAt === endsAtDraw, 'таймер рисования не сдвинут отключением игрока');
    await reclaimBot(nonFake, 'обрыв №2');
    assert(
      nonFake.state?.game.fakeArtist?.word === visibleWord,
      'не-фейк после возврата видит то же слово (роль сохранена)',
    );

    // --- обрыв №3: фальшивый художник — слово по-прежнему скрыто ---
    fake.socket.disconnect();
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => seesDisconnected(fake.playerId), 45000, 'фальшивый художник отключён на рисовании');
    await reclaimBot(fake, 'обрыв №3');
    assert(fake.state?.game.fakeArtist?.word === null, 'фейк после возврата НЕ видит слово');
    assert(
      bots.filter((b) => b !== fake).every((b) => b.state?.game.fakeArtist?.word === visibleWord),
      'остальные по-прежнему видят слово',
    );
    assert(host.state?.game.fakeArtist?.word === null, 'ТВ по-прежнему не видит слово');

    // Матч доигрывается ботами до results.
    for (const b of bots) {
      b.autoAct = true;
      b.lastKey = '';
      if (b.state) b.act(b.state);
    }
    const snapMatch = () => {
      const r = host.state;
      const connected = r?.players.filter((p) => p.connected).length;
      const overdue =
        r?.game.timerEndsAt != null ? Date.now() - r.game.timerEndsAt : null;
      return (
        `phase=${r?.game.phase} timerEndsAt=${r?.game.timerEndsAt} ` +
        `overdueMs=${overdue} serverTime=${r?.game.serverTime} now=${Date.now()} ` +
        `hostConnected=${r?.hostConnected} hostSocket=${hostSocket.connected} ` +
        `players=${connected}/${r?.players.length}`
      );
    };
    console.log(`ждём results: ${snapMatch()}`);
    const resultsStart = activeNow();
    let reachedResults = false;
    let overdueSinceMatch: number | null = null;
    // 300с активного времени — тестовый запас на паузу машины (матч ~90с,
    // паузы вычитаются), не длительность фазы; вечный стопор ловится ниже.
    while (activeNow() - resultsStart < 300_000) {
      if (!hostSocket.connected || host.state?.hostConnected === false) {
        die(`FAIL: ТВ отключён во время ожидания results (${snapMatch()})`);
      }
      if (host.state?.game.phase === 'results') {
        reachedResults = true;
        break;
      }
      const ends = host.state?.game.timerEndsAt;
      // Стопор: overdue > 45с должен держаться 10с активного времени
      // (после разморозки сторож догоняет за ~1с — всплеск не стопор).
      if (ends != null && Date.now() - ends > 45_000) {
        if (overdueSinceMatch === null) overdueSinceMatch = activeNow();
        if (activeNow() - overdueSinceMatch > 10_000) {
          console.error(`--- seeded server log (tail) ---\n${server.log().slice(-12000)}`);
          die(`FAIL: фаза зависла, timerEndsAt прошёл более 45с (${snapMatch()})`);
        }
      } else {
        overdueSinceMatch = null;
      }
      if ((activeNow() - resultsStart) % 5000 < 150) {
        console.log(`ещё не results: ${snapMatch()}`);
      }
      await wait(100);
    }
    if (!reachedResults) {
      console.error(`--- seeded server log (tail) ---\n${server.log().slice(-12000)}`);
      die(`FAIL: не дождались за 300000ms: results (${snapMatch()})`);
    }
    matchOver = true;
    console.log('ok: матч дошёл до results после трёх обрывов игрока');
    assert(
      host.state.players.length === 6 &&
        [victim, nonFake, fake].every(
          (b) => host.state?.players.some((p) => p.id === b.playerId && p.connected === true),
        ),
      'вернувшиеся игроки в списке results подключёнными',
    );
    if (!(await healthOk())) die('FAIL: health сервера не ok после матча');

    // Финальный скан: ни один room:state ни у кого не содержит ни один токен.
    for (const { who, state, meta } of allPayloads) {
      const text = JSON.stringify(state) + JSON.stringify(meta ?? null);
      for (const t of allTokens) {
        if (text.includes(t)) {
          die(`PRIVACY_VIOLATION: токен найден в накопленном payload ${who} (фаза ${state.game.phase})`);
        }
      }
    }
    console.log(`ok: токены не утекли ни в один из ${allPayloads.length} payload room:state`);

    // --- room:leave → replay-лог → CLI ---
    let closedSeen = false;
    bots[1].socket.on('room:closed', () => {
      closedSeen = true;
    });
    hostSocket.emit('room:leave');
    const logPath = path.join(recordDir, `${code}.json`);
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => closedSeen && fs.existsSync(logPath), 45000, 'room:closed и replay-лог после room:leave');
    console.log('ok: явный уход ведущего закрыл комнату и записал лог');

    const log = JSON.parse(fs.readFileSync(logPath, 'utf8')) as {
      hostToken?: string;
      playerTokens?: Record<string, string>;
      playerGraceMs?: number;
      events: { kind: string; role?: string; event?: string }[];
    };
    assert(log.hostToken === hostToken, 'hostToken записан в заголовок лога');
    assert(log.playerGraceMs === PLAYER_GRACE_MS, 'playerGraceMs записан в заголовок лога');
    const loggedTokens = Object.values(log.playerTokens ?? {});
    assert(
      bots.every((b) => loggedTokens.includes(b.playerToken)),
      'все playerToken записаны в заголовок лога',
    );
    assert(
      log.events.filter((e) => e.kind === 'disconnect' && e.role === 'player').length >= 3,
      'отключения игроков записаны в лог',
    );
    assert(
      log.events.some((e) => e.kind === 'input' && e.event === 'room:reclaim_player'),
      'reclaim игрока записан как input',
    );

    const replay = spawnSync(TSX, ['server/src/replay/cli.ts', logPath], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, REPLAY_RECORD_DIR: recordDir },
    });
    let replayOut: { stateHash?: string; expected?: string; ok?: boolean } = {};
    try {
      replayOut = JSON.parse((replay.stdout ?? '').trim().split('\n').pop() ?? '');
    } catch {
      // не JSON — падение ниже
    }
    if (replay.status !== 0 || replayOut.ok !== true) {
      console.error((replay.stdout ?? '') + (replay.stderr ?? ''));
      die(`FAIL: REPLAY MISMATCH для ${logPath}`);
    }
    console.log(`REPLAY OK ${replayOut.stateHash}`);

    // Фикстура сохраняется только после ok:true; существующая не перезаписывается.
    const fixturePath = process.env.SAVE_FIXTURE
      ? path.resolve(ROOT, process.env.SAVE_FIXTURE)
      : path.join(ROOT, 'docs/replays/player-drop.json');
    if (process.env.SAVE_FIXTURE || !fs.existsSync(fixturePath)) {
      fs.copyFileSync(logPath, fixturePath);
      console.log(`fixture saved: ${path.relative(ROOT, fixturePath)}`);
    } else {
      console.log(`fixture exists: ${path.relative(ROOT, fixturePath)} (не перезаписываю)`);
    }

    stray.disconnect();
    hostSocket.disconnect();
    for (const b of bots) b.socket.disconnect();
    console.log('PLAYER DROP PASSED');
  } finally {
    server.stop();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));