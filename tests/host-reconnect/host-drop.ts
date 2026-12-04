// Переподключение ТВ через сокеты: ТВ + 6 ботов (смешанные стратегии), матч
// duration=20. Детерминированный прогон: тест поднимает СОБСТВЕНный сервер с
// SERVER_SEED=6 (tests/lib/server.ts, SMOKE_URL обёртки игнорируется), ровно
// одна комната — первый room:create. Ротация предсказывается тем же кодом
// (createRng + selectRounds): второй мини-игрой гарантированно fake-artist.
// ТВ отключается посреди фокальных точек (~5с) и возвращается по токену;
// второй раз — во время рисования «Фальшивого художника». Проверки:
// hostConnected/hostGraceEndsAt у телефонов, пауза фазы и таймера, сдвиг
// timerEndsAt после возврата, ответы во время паузы, отказы неверного токена,
// полное состояние нового ТВ без DESYNC, приватность (включая hostToken в
// payload), матч до results, room:leave → replay CLI ok:true.
// Запуск: node orchestration/lib/check.mjs tests/host-reconnect/host-drop.ts
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Socket } from 'socket.io-client';
import { ROOM_CODE_LENGTH, SyncTracker, type Room, type StateMeta } from '@party-game/shared';
import { createRng, dropRoomRng, initRoomRng } from '../../server/src/runtime';
import { selectRounds } from '../../server/games/rotation';
import { connect, die, emit, healthOk, wait, waitFor } from '../lib/net';
import { startSeededServer } from '../lib/server';
import { checkPrivacy } from '../lib/privacy';
import { Bot, type Strategy } from '../lib/bot';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const SERVER_SEED = 6;
const PAUSE_MS = 5000;
// Клиентский замер паузы чуть длиннее серверного (сеть/ack) — допуск на сдвиг.
const SHIFT_TOLERANCE_MS = 600;
const RANDOM_SEED = 20261130;

function assert(cond: boolean, msg: string): void {
  if (!cond) die(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
}

// Скан каждого room:state на утечку hostToken + накопление для финального скана.
const allTokens: string[] = [];
const allPayloads: { who: string; state: Room; meta?: StateMeta }[] = [];
function scanToken(who: string, s: Room, meta?: StateMeta): void {
  const text = JSON.stringify(s) + JSON.stringify(meta ?? null);
  for (const t of allTokens) {
    if (text.includes(t)) {
      die(`PRIVACY_VIOLATION: hostToken утекл в room:state получателю ${who} (фаза ${s.game.phase})`);
    }
  }
  allPayloads.push({ who, state: s, meta });
}

// Пока ТВ отсутствует, фаза у телефонов не должна меняться (таймеры на паузе).
let pausePhase: string | null = null;

interface HostLink {
  socket: Socket;
  tracker: SyncTracker;
  state: Room | null;
  states: { state: Room; meta?: StateMeta }[];
}

function attachHost(socket: Socket): HostLink {
  const link: HostLink = { socket, tracker: new SyncTracker(), state: null, states: [] };
  socket.on('room:state', (s: Room, meta?: StateMeta) => {
    const res = link.tracker.accept(s, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: host ${res.status} (seq=${meta?.seq}, фаза ${s.game.phase})`);
    }
    link.state = s;
    link.states.push({ state: s, meta });
    scanToken('host', s, meta);
    checkPrivacy({ name: 'host', role: 'host', playerId: '' }, s);
  });
  return link;
}

function hostGone(b: Bot): boolean {
  return (
    b.state?.hostConnected === false &&
    typeof b.state?.hostGraceEndsAt === 'number' &&
    b.state.hostGraceEndsAt > Date.now()
  );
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
  const server = await startSeededServer(SERVER_SEED);
  const recordDir = server.replayDir;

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
    const link = attachHost(hostSocket);
    const created = await emit(hostSocket, 'room:create', { duration: 20 });
    if (!created.ok || !created.code || !created.hostToken) {
      die(`FAIL: room:create: ${created.error}`);
    }
    const code = created.code;
    const token = created.hostToken;
    allTokens.push(token);
    console.log(`seed ${SERVER_SEED} → комната ${code}`);
    assert(code === expectedCode, `код комнаты совпал с предсказанием по SERVER_SEED=${SERVER_SEED}`);

    const bots: Bot[] = [];
    for (const [i, [name, strategy]] of SPECS.entries()) {
      const bot = new Bot(name, strategy, RANDOM_SEED + i * 7919);
      bot.autoAct = false; // ответы отправим вручную во время паузы
      bot.inspect = (s, meta) => {
        scanToken(bot.name, s, meta);
        if (pausePhase && s.game.phase !== pausePhase) {
          die(`FAIL: фаза сменилась во время отсутствия ТВ (${bot.name}: ${s.game.phase}, ожидали ${pausePhase})`);
        }
      };
      const s = await connect();
      bot.attach(s);
      const joined = await emit(s, 'room:join', { code, name });
      if (!joined.ok || !joined.playerId) die(`FAIL: join ${name}: ${joined.error}`);
      bot.playerId = joined.playerId;
      bot.playerToken = joined.playerToken ?? '';
      bot.code = code;
      bots.push(bot);
    }

    const started = await emit(hostSocket, 'game:start');
    if (!started.ok) die(`FAIL: game:start: ${started.error}`);
    await waitFor(
      () => link.state?.game.phase === 'act1_focal' && bots.every((b) => b.state?.game.phase === 'act1_focal'),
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

    // --- сброс №1: посреди фокальных точек ---
    pausePhase = 'act1_focal';
    const pauseStart = Date.now();
    hostSocket.disconnect();
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => bots.every(hostGone), 45000, 'hostConnected=false и hostGraceEndsAt у телефонов');
    console.log('ok: телефоны видят hostConnected=false и hostGraceEndsAt в будущем');

    // Боты отвечают во время паузы: комната жива.
    for (const b of bots) {
      b.autoAct = true;
      if (b.state) b.act(b.state);
    }
    const aliveAck = await emit(bots[0].socket, 'focal:answer', { answer: 'кот' });
    assert(aliveAck.ok, 'комната принимает ответы без ведущего');
    await waitFor(
      () => bots.every((b) => b.state?.game.focal?.answersCount === 6),
      // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
      45000,
      'все 6 ответов во время паузы',
    );
    // chaotic переподключается в паузу; ждём события resync, затем фиксируем таймер.
    await waitFor(
      () => bots.every((b) => !b.reconnectScheduled || (b.reconnected && !b.resyncPending)),
      // 60с — тестовый запас на паузу машины (~15–30с): цепочка клиентских
      // таймеров бота (600мс + 400мс + connect + resync) тоже замирает.
      // Не длительность фазы.
      60000,
      'chaotic переподключился и восстановил состояние во время паузы',
    );
    const endsAtPaused = bots[0].state?.game.timerEndsAt;
    assert(typeof endsAtPaused === 'number', 'timerEndsAt зафиксирован во время паузы');

    const wrongToken = await emit(stray, 'room:reclaim_host', { code, token: '0'.repeat(32) });
    assert(wrongToken.ok === false, 'reclaim с неверным токеном отклонён');
    const playerGrab = await emit(bots[1].socket, 'room:reclaim_host', { code, token: '0'.repeat(32) });
    assert(playerGrab.ok === false, 'игрок не смог стать ведущим');
    const wrongRoom = await emit(stray, 'room:reclaim_host', { code: `${code}0`, token });
    assert(wrongRoom.ok === false, 'верный токен + несуществующая комната отклонены');

    const left1 = PAUSE_MS - (Date.now() - pauseStart);
    if (left1 > 0) await wait(left1);
    for (const b of bots) {
      assert(b.state?.game.phase === 'act1_focal', `фаза не сменилась за время отсутствия (${b.name})`);
      assert(b.state?.game.timerEndsAt === endsAtPaused, `timerEndsAt заморожен (${b.name})`);
    }

    const host2Socket = await connect();
    const host2 = attachHost(host2Socket);
    const reclaim = await emit(host2Socket, 'room:reclaim_host', { code, token });
    assert(reclaim.ok, 'верный токен восстановил ведущего');
    const pauseMs = Date.now() - pauseStart;
    pausePhase = null;
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => host2.states.some((x) => x.meta?.full), 45000, 'полное состояние на новом ТВ');
    const back = host2.state;
    assert(back?.hostConnected === true && back?.hostGraceEndsAt === null, 'hostConnected=true, grace снят');
    assert(back?.hostId === host2Socket.id, 'hostId обновлён на новый сокет');
    assert(back?.game.phase === 'act1_focal', 'фаза сохранена при возврате');
    const shift = (back?.game.timerEndsAt ?? 0) - (endsAtPaused ?? 0);
    assert(shift >= pauseMs - SHIFT_TOLERANCE_MS, `timerEndsAt сдвинут на ${shift}ms ≥ паузы ${pauseMs}ms (с допуском)`);
    assert(host2.states.every(({ meta }, i) => i === 0 || (meta?.seq ?? 0) >= (host2.states[i - 1].meta?.seq ?? 0)), 'seq нового ТВ монотонен');

    // Боты молчат до конца reveal, чтобы успеть сбросить ТВ на рисовании ФХ.
    for (const b of bots) b.autoAct = false;
    // Запас с учётом загрузки CPU и паузы машины (~15–30с опоздания сторожа
    // на каждый таймер): досрочное раскрытие (2с) + reveal (12с) могут
    // растянуться. Это тестовый запас, не длительность фазы.
    await waitFor(() => {
      const ph = host2.state?.game.phase;
      return ph !== undefined && ph !== 'act1_focal' && ph !== 'reveal';
    }, 120000, 'раунд 2 после фокальных точек');
    if (host2.state?.game.phase !== 'fake_artist_drawing') {
      die(`FAIL: seed не дал ФХ (раунд 2: ${host2.state?.game.phase})`);
    }
    const host = host2;
    console.log('ok: раунд 2 — fake_artist_drawing, как предсказано');

    // --- сброс №2: во время рисования «Фальшивого художника» ---
    await waitFor(
      () => bots.every((b) => b.state?.game.phase === 'fake_artist_drawing'),
      // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
      45000,
      'фаза рисования у всех ботов',
    );
    const words = bots.map((b) => b.state?.game.fakeArtist?.word);
    assert(words.filter((w) => w === null).length === 1, 'слово скрыто ровно от одного игрока (фальшивого)');
    const visibleWord = words.find((w) => w !== null);
    assert(words.filter((w) => w !== null).every((w) => w === visibleWord), 'остальные видят одно и то же слово');
    assert(host.state?.game.fakeArtist?.word === null, 'ТВ не видит слово во время рисования');

    pausePhase = 'fake_artist_drawing';
    const pause2Start = Date.now();
    host.socket.disconnect();
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => bots.every(hostGone), 45000, 'hostConnected=false и grace во время рисования');

    for (const b of bots) {
      b.autoAct = true;
      if (b.state) b.act(b.state);
    }
    const drawAck = await emit(bots[0].socket, 'fakeartist:draw', {
      image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    });
    assert(drawAck.ok, 'комната принимает рисунки без ведущего');
    await waitFor(
      () => bots.every((b) => b.state?.game.fakeArtist?.drawingsCount === 6),
      // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
      45000,
      'все 6 рисунков во время паузы',
    );
    const endsAtPaused2 = bots[0].state?.game.timerEndsAt;
    assert(typeof endsAtPaused2 === 'number', 'timerEndsAt рисования зафиксирован во время паузы');
    const left2 = PAUSE_MS - (Date.now() - pause2Start);
    if (left2 > 0) await wait(left2);
    for (const b of bots) {
      assert(b.state?.game.phase === 'fake_artist_drawing', `фаза рисования не сменилась за время отсутствия (${b.name})`);
      assert(b.state?.game.timerEndsAt === endsAtPaused2, `timerEndsAt рисования заморожен (${b.name})`);
    }

    const host3Socket = await connect();
    const host3 = attachHost(host3Socket);
    const reclaim2 = await emit(host3Socket, 'room:reclaim_host', { code, token });
    assert(reclaim2.ok, 'ведущий вернулся во время рисования');
    const pause2Ms = Date.now() - pause2Start;
    pausePhase = null;
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => host3.states.some((x) => x.meta?.full), 45000, 'полное состояние на вернувшемся ТВ');
    const back2 = host3.state;
    assert(back2?.hostConnected === true && back2?.hostGraceEndsAt === null, 'hostConnected=true после второго возврата');
    assert(back2?.hostId === host3Socket.id, 'hostId снова обновлён');
    assert(back2?.game.phase === 'fake_artist_drawing', 'фаза рисования сохранена при возврате');
    const shift2 = (back2?.game.timerEndsAt ?? 0) - (endsAtPaused2 ?? 0);
    assert(shift2 >= pause2Ms - SHIFT_TOLERANCE_MS, `timerEndsAt сдвинут на ${shift2}ms ≥ паузы ${pause2Ms}ms (с допуском)`);

    // Матч доигрывается ботами до results. 300с — тестовый запас на паузу
    // машины (матч ~90с; 180с не хватило при заморозке в прогоне 2026-12-02),
    // не длительность фазы.
    await waitFor(() => host3.state?.game.phase === 'results', 300000, 'results');
    console.log('ok: матч дошёл до results после двух сбросов ТВ');
    if (!(await healthOk())) die('FAIL: health сервера не ok после матча');

    // Финальный скан: ни один room:state ни у кого не содержит токен.
    for (const { who, state, meta } of allPayloads) {
      const text = JSON.stringify(state) + JSON.stringify(meta ?? null);
      if (text.includes(token)) {
        die(`PRIVACY_VIOLATION: hostToken найден в накопленном payload ${who} (фаза ${state.game.phase})`);
      }
    }
    console.log(`ok: hostToken не утекл ни в один из ${allPayloads.length} payload room:state`);

    // --- room:leave → replay-лог → CLI ---
    let closedSeen = false;
    bots[0].socket.on('room:closed', () => {
      closedSeen = true;
    });
    host3.socket.emit('room:leave');
    const logPath = path.join(recordDir, `${code}.json`);
    // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
    await waitFor(() => closedSeen && fs.existsSync(logPath), 45000, 'room:closed и replay-лог после room:leave');
    console.log('ok: явный уход ведущего закрыл комнату и записал лог');

    const log = JSON.parse(fs.readFileSync(logPath, 'utf8')) as {
      hostToken?: string;
      events: { kind: string; role?: string; event?: string }[];
    };
    assert(log.hostToken === token, 'токен записан в заголовок лога');
    assert(log.events.some((e) => e.kind === 'disconnect' && e.role === 'host'), 'отключения ведущего записаны в лог');
    assert(log.events.some((e) => e.kind === 'input' && e.event === 'room:reclaim_host'), 'reclaim записан как input');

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
    if (process.env.SAVE_FIXTURE) {
      fs.copyFileSync(logPath, process.env.SAVE_FIXTURE);
      console.log(`fixture saved: ${process.env.SAVE_FIXTURE}`);
    }

    stray.disconnect();
    host3Socket.disconnect();
    for (const b of bots) b.socket.disconnect();
    console.log('HOST DROP PASSED');
  } finally {
    server.stop();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));
