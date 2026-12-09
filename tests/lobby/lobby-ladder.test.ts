// Лобби-лестница (GRO-17) через сокеты: VIP-старт и передача VIP, MIN 2 / MAX 10,
// цвета (уникальность, занятый/свободный, гонка player:color, вне лобби),
// длительность 10/20/30 и число раундов, отсчёт 3-2-1 (startsAt, отмена),
// replay комнаты с countdown и player:color. Печатает LOBBY LADDER PASSED.
// Запуск: node orchestration/lib/check.mjs tests/lobby/lobby-ladder.test.ts
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Socket } from 'socket.io-client';
import type { Room } from '@party-game/shared';
import {
  LOBBY_COUNTDOWN_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  getVipId,
} from '@party-game/shared';
import { connect, die, emit, wait, waitFor } from '../lib/net';
import { roundsForDuration, selectRounds } from '../../server/games/rotation';
import { dropRoomRng, initRoomRng } from '../../server/src/runtime';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`ok: ${label}`);
  else {
    failures += 1;
    console.error(`FAIL: ${label}`);
  }
}
function ok(res: { ok: boolean; error?: string }, what: string): void {
  if (!res.ok) die(`FAIL: ${what}: ${res.error}`);
}

interface Host {
  socket: Socket;
  state: Room | null;
}
async function makeHost(): Promise<Host> {
  const socket = await connect();
  const host: Host = { socket, state: null };
  socket.on('room:state', (s: Room) => (host.state = s));
  return host;
}
const room = (h: Host): Room => h.state ?? die('FAIL: host не получил room:state');

async function joinN(code: string, n: number, prefix: string): Promise<{ sockets: Socket[]; ids: string[] }> {
  const sockets: Socket[] = [];
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const s = await connect();
    const j = await emit(s, 'room:join', { code, name: `${prefix}${i + 1}` });
    ok(j, `join ${prefix}${i + 1}`);
    sockets.push(s);
    ids.push(j.playerId!);
  }
  return { sockets, ids };
}

function closeAll(host: Host, sockets: Socket[]): void {
  host.socket.emit('room:leave');
  host.socket.disconnect();
  for (const s of sockets) s.disconnect();
}

// ===== VIP-старт и передача VIP =====
async function vipSection(): Promise<void> {
  const host = await makeHost();
  const created = await emit(host.socket, 'room:create', {});
  ok(created, 'VIP: room:create');
  const { sockets, ids } = await joinN(created.code!, 3, 'Вип');
  await wait(150);
  check(getVipId(room(host)) === ids[0], 'VIP — первый вошедший (getVipId по состоянию ТВ)');

  const notVip = await emit(sockets[1], 'game:start');
  check(
    !notVip.ok && notVip.error === 'Начать может только ведущий или первый игрок',
    'второй игрок не может стартовать',
  );
  const vipStart = await emit(sockets[0], 'game:start');
  check(vipStart.ok, 'VIP стартует с телефона');
  await waitFor(() => room(host).game.phase === 'act1_focal', 5000, 'VIP-старт → act1_focal');

  const colorInGame = await emit(sockets[1], 'player:color', { color: 'lime' });
  check(
    !colorInGame.ok && colorInGame.error === 'Цвет можно сменить только в лобби',
    'смена цвета вне лобби → ошибка',
  );

  ok(await emit(host.socket, 'game:reset'), 'VIP: reset');
  await wait(150);
  sockets[0].emit('room:leave');
  await wait(150);
  check(getVipId(room(host)) === ids[1], 'VIP вышел → VIP у второго');
  const third = await emit(sockets[2], 'game:start');
  check(!third.ok, 'третий не может стартовать после ухода VIP');
  const second = await emit(sockets[1], 'game:start');
  check(second.ok, 'новый VIP (второй) стартует');
  await waitFor(() => room(host).game.phase === 'act1_focal', 5000, 'старт нового VIP');

  // Отключение VIP (не выход): первый возвращается в комнату, затем второй
  // отключается — VIP должен перейти к третьему, и тот стартует (2 подключённых).
  ok(await emit(host.socket, 'game:reset'), 'VIP: reset 2');
  await wait(150);
  const back = await emit(sockets[0], 'room:join', { code: created.code!, name: 'Вип1' });
  ok(back, 'первый вернулся в комнату (последний по joinedAt)');
  sockets[1].disconnect();
  await waitFor(
    () => room(host).players.find((p) => p.id === ids[1])?.connected === false,
    5000,
    'отключение второго отмечено',
  );
  check(getVipId(room(host)) === ids[2], 'VIP отключился → VIP у третьего (минимальный joinedAt среди подключённых)');
  const thirdStart = await emit(sockets[2], 'game:start');
  check(thirdStart.ok, 'третий (новый VIP) стартует после отключения прежнего VIP');
  await waitFor(() => room(host).game.phase === 'act1_focal', 5000, 'старт после передачи VIP по отключению');
  closeAll(host, sockets);
}

// ===== MIN 2 =====
async function minSection(): Promise<void> {
  const host = await makeHost();
  const created = await emit(host.socket, 'room:create', {});
  ok(created, 'MIN: room:create');
  const { sockets } = await joinN(created.code!, 1, 'Соло');
  await wait(150);
  const hostStart = await emit(host.socket, 'game:start');
  check(
    !hostStart.ok && hostStart.error === `Нужно минимум ${MIN_PLAYERS} игрока`,
    '1 подключённый: старт ведущим отклонён',
  );
  const vipStart = await emit(sockets[0], 'game:start');
  check(
    !vipStart.ok && vipStart.error === `Нужно минимум ${MIN_PLAYERS} игрока`,
    '1 подключённый: старт VIP отклонён',
  );
  check(room(host).game.phase === 'lobby', 'после отказов фаза осталась lobby');
  const second = await connect();
  ok(await emit(second, 'room:join', { code: created.code!, name: 'Соло2' }), 'MIN: второй вошёл');
  const hostStart2 = await emit(host.socket, 'game:start');
  check(hostStart2.ok, '2 подключённых: старт ведущим ок');
  await waitFor(() => room(host).game.phase === 'act1_focal', 5000, 'MIN 2 → act1_focal');
  closeAll(host, [...sockets, second]);

  // Отсчёт тоже не запускается при 1 подключённом.
  const host2 = await makeHost();
  const created2 = await emit(host2.socket, 'room:create', { countdown: true });
  ok(created2, 'MIN countdown: room:create');
  const solo = await joinN(created2.code!, 1, 'Один');
  const cdStart = await emit(solo.sockets[0], 'game:start');
  check(
    !cdStart.ok && cdStart.error === `Нужно минимум ${MIN_PLAYERS} игрока`,
    'countdown при 1 подключённом: старт отклонён',
  );
  check(room(host2).game.startsAt == null, 'countdown при 1 подключённом: startsAt не выставлен');
  closeAll(host2, solo.sockets);
}

// ===== MAX 10, цвета =====
async function colorsSection(): Promise<void> {
  const host = await makeHost();
  const created = await emit(host.socket, 'room:create', {});
  ok(created, 'MAX: room:create');
  const { sockets, ids } = await joinN(created.code!, MAX_PLAYERS, 'Игрок');
  await wait(200);
  const players = room(host).players;
  check(players.length === MAX_PLAYERS, `10 игроков вошли (MAX_PLAYERS=${MAX_PLAYERS})`);
  check(
    players.every((p, i) => p.color === PLAYER_COLORS[i]),
    '10 игроков → 10 разных цветов по порядку PLAYER_COLORS',
  );
  check(new Set(players.map((p) => p.color)).size === MAX_PLAYERS, 'цвета уникальны');

  const late = await connect();
  const j11 = await emit(late, 'room:join', { code: created.code!, name: 'Одиннадцатый' });
  check(!j11.ok && j11.error === 'Комната заполнена', '11-й получает «Комната заполнена»');

  const busy = await emit(sockets[1], 'player:color', { color: PLAYER_COLORS[0] });
  check(!busy.ok && busy.error === 'Этот цвет уже занят', 'player:color на занятый → ошибка');
  const unknown = await emit(sockets[1], 'player:color', { color: 'banana' });
  check(!unknown.ok && unknown.error === 'Неизвестный цвет', 'неизвестный цвет → ошибка');
  const hostColor = await emit(host.socket, 'player:color', { color: 'lime' });
  check(!hostColor.ok, 'ведущий не может player:color');

  // Выход освобождает цвет: последний (snow) уходит, первый берёт snow.
  sockets[MAX_PLAYERS - 1].emit('room:leave');
  await wait(150);
  const freed = await emit(sockets[0], 'player:color', { color: PLAYER_COLORS[MAX_PLAYERS - 1] });
  check(freed.ok, 'player:color на освободившийся цвет → ok');
  await wait(150);
  check(
    room(host).players.find((p) => p.id === ids[0])?.color === PLAYER_COLORS[MAX_PLAYERS - 1],
    'смена цвета видна в состоянии',
  );
  const jLate = await emit(late, 'room:join', { code: created.code!, name: 'Одиннадцатый' });
  check(jLate.ok, 'после выхода 11-й входит в освободившийся слот');
  await wait(150);
  check(
    room(host).players.find((p) => p.id === jLate.playerId)?.color === PLAYER_COLORS[0],
    'вошедший получил освободившийся цвет (pink)',
  );
  closeAll(host, [...sockets, late]);

  // Желаемый цвет при входе: свободный выдаётся, занятый заменяется свободным.
  const host2 = await makeHost();
  const created2 = await emit(host2.socket, 'room:create', {});
  ok(created2, 'join-color: room:create');
  const a = await connect();
  const b = await connect();
  const c = await connect();
  const ja = await emit(a, 'room:join', { code: created2.code!, name: 'А', color: 'teal' });
  const jb = await emit(b, 'room:join', { code: created2.code!, name: 'Б' });
  const jc = await emit(c, 'room:join', { code: created2.code!, name: 'В', color: 'teal' });
  ok(ja, 'join A');
  ok(jb, 'join Б');
  ok(jc, 'join В');
  await wait(150);
  const colorOf = (id?: string) => room(host2).players.find((p) => p.id === id)?.color;
  check(colorOf(ja.playerId) === 'teal', 'room:join: желаемый свободный цвет выдан');
  check(colorOf(jb.playerId) === 'pink', 'room:join без цвета → первый свободный (pink)');
  check(colorOf(jc.playerId) === 'yellow', 'room:join с занятым цветом → назначен свободный (yellow)');

  // Гонка: двое одновременно просят один свободный цвет — ровно один успех.
  const [ra, rb] = await Promise.all([
    emit(a, 'player:color', { color: 'tomato' }),
    emit(b, 'player:color', { color: 'tomato' }),
  ]);
  check(ra.ok !== rb.ok, `одновременный player:color на один цвет: ровно один успех (${ra.ok}/${rb.ok})`);
  await wait(150);
  check(
    room(host2).players.filter((p) => p.color === 'tomato').length === 1,
    'после гонки цвет tomato ровно у одного',
  );
  closeAll(host2, [a, b, c]);
}

// ===== Длительность и число раундов =====
async function durationSection(): Promise<void> {
  const host = await makeHost();
  for (const d of [10, 20, 30] as const) {
    const created = await emit(host.socket, 'room:create', { duration: d });
    ok(created, `duration ${d}: room:create`);
    await wait(120);
    check(room(host).duration === d, `room:create { duration: ${d} } → room.duration ${d}`);
  }
  const def = await emit(host.socket, 'room:create', {});
  ok(def, 'duration default: room:create');
  await wait(120);
  check(room(host).duration === 20, 'без duration → значение по умолчанию 20');
  const bad = await emit(host.socket, 'room:create', { duration: 15 });
  ok(bad, 'duration 15: room:create');
  await wait(120);
  check(room(host).duration === 20, 'невалидная duration 15 → default 20');
  host.socket.emit('room:leave');
  host.socket.disconnect();

  // Число раундов растёт с длительностью (детерминированный selectRounds).
  check(
    roundsForDuration(10) < roundsForDuration(20) && roundsForDuration(20) < roundsForDuration(30),
    `roundsForDuration: 10→${roundsForDuration(10)}, 20→${roundsForDuration(20)}, 30→${roundsForDuration(30)} (растёт)`,
  );
  for (const d of [10, 20, 30] as const) {
    initRoomRng('LADDER', 42);
    const rounds = selectRounds('LADDER', d, [], MAX_PLAYERS);
    dropRoomRng('LADDER');
    check(
      rounds.length === roundsForDuration(d) && rounds[0] === 'focal-points',
      `selectRounds duration=${d}: ${rounds.join(' → ')} (${rounds.length} раунд(а), первый focal)`,
    );
  }
}

// ===== Отсчёт 3-2-1 + replay комнаты с countdown/player:color =====
async function countdownSection(): Promise<void> {
  const host = await makeHost();
  const created = await emit(host.socket, 'room:create', { countdown: true });
  ok(created, 'countdown: room:create');
  await wait(120);
  check(room(host).countdown === true, 'countdown сохранён в комнате');
  const { sockets, ids } = await joinN(created.code!, 2, 'Отсчёт');
  await wait(120);
  ok(await emit(sockets[0], 'player:color', { color: 'teal' }), 'countdown: player:color до старта');

  const start = await emit(sockets[0], 'game:start');
  check(start.ok, 'VIP запустил отсчёт');
  await wait(150);
  const g = room(host).game;
  check(g.phase === 'lobby' && typeof g.startsAt === 'number', 'отсчёт: фаза lobby, startsAt выставлен');
  const left = (g.startsAt ?? 0) - g.serverTime;
  check(left > 2000 && left <= LOBBY_COUNTDOWN_MS, `startsAt ≈ now+${LOBBY_COUNTDOWN_MS} (осталось ${left}ms)`);
  const wallLeft = (g.startsAt ?? 0) - Date.now();
  check(wallLeft > 1000 && wallLeft <= LOBBY_COUNTDOWN_MS + 1000, `startsAt сверен с настенными часами (${wallLeft}ms)`);

  const again = await emit(sockets[0], 'game:start');
  check(again.ok, 'повторный game:start во время отсчёта — ok');
  await wait(120);
  check(room(host).game.startsAt === g.startsAt, 'повторный старт не сдвинул startsAt (без второго таймера)');

  const late = await connect();
  const jLate = await emit(late, 'room:join', { code: created.code!, name: 'Опоздавший' });
  check(jLate.ok, 'вход во время отсчёта разрешён');

  await waitFor(() => room(host).game.phase === 'act1_focal', 10_000, 'после отсчёта → act1_focal');
  check(room(host).game.startsAt === undefined, 'после старта startsAt убран');
  check(
    room(host).players.find((p) => p.id === ids[0])?.color === 'teal',
    'цвет, выбранный до старта, сохранён в матче',
  );

  // Отмена: до конца отсчёта остался 1 подключённый.
  ok(await emit(host.socket, 'game:reset'), 'countdown: reset');
  await wait(150);
  late.emit('room:leave');
  await wait(150);
  const start2 = await emit(sockets[0], 'game:start');
  check(start2.ok, 'отсчёт запущен при 2 подключённых');
  await wait(150);
  check(typeof room(host).game.startsAt === 'number', 'startsAt выставлен перед отменой');
  sockets[1].emit('room:leave');
  await wait(LOBBY_COUNTDOWN_MS + 600);
  check(
    room(host).game.phase === 'lobby' && room(host).game.startsAt === null,
    'отсчёт отменён: остался 1 подключённый (startsAt null, фаза lobby)',
  );

  // Replay этой комнаты: лог с countdown и player:color должен воспроизводиться.
  const code = created.code!;
  host.socket.emit('room:leave');
  await wait(300);
  const recordDir = process.env.REPLAY_RECORD_DIR;
  if (recordDir) {
    const logPath = path.join(recordDir, `${code}.json`);
    await waitFor(() => fs.existsSync(logPath), 5000, 'replay-лог комнаты с countdown');
    const run = spawnSync(TSX, ['server/src/replay/cli.ts', logPath], { cwd: ROOT, encoding: 'utf8' });
    let parsed: { ok?: boolean; stateHash?: string; expected?: string } = {};
    try {
      parsed = JSON.parse((run.stdout ?? '').trim().split('\n').pop() ?? '');
    } catch {
      // не JSON — падение ниже
    }
    check(
      run.status === 0 && parsed.ok === true,
      `replay комнаты с countdown+player:color сходится (hash ${parsed.stateHash})`,
    );
    if (run.status !== 0) console.error((run.stdout ?? '') + (run.stderr ?? ''));
  } else {
    console.log('note: REPLAY_RECORD_DIR не задан — replay-проверка комнаты пропущена');
  }
  host.socket.disconnect();
  for (const s of sockets) s.disconnect();
  late.disconnect();
}

async function main(): Promise<void> {
  await vipSection();
  await minSection();
  await colorsSection();
  await durationSection();
  await countdownSection();
  if (failures > 0) {
    console.error(`LOBBY LADDER FAILED: ${failures} проверок`);
    process.exit(1);
  }
  console.log('LOBBY LADDER PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));