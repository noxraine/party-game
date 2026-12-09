// Интеграционный прогон: ТВ + 8 ботов (greedy/cooperator/random/chaotic по 2),
// полный матч duration=10 до results, затем replay записанной партии.
// Запуск: node orchestration/lib/check.mjs tests/bots/bot-match.ts
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SyncTracker, type Room, type StateMeta } from '@party-game/shared';
import { connect, die, emit, healthOk, wait, waitFor } from '../lib/net';
import { checkPrivacy } from '../lib/privacy';
import { Bot, type Strategy } from '../lib/bot';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const MATCH_DEADLINE_MS = 6 * 60_000;

async function main(): Promise<void> {
  // --- основной матч ---

  let matchOver = false;
  const host = await connect();
  const hostTracker = new SyncTracker();
  let hostState: Room | null = null;
  host.on('room:state', (s: Room, meta?: StateMeta) => {
    const res = hostTracker.accept(s, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: host ${res.status} (seq=${meta?.seq}, фаза ${s.game.phase})`);
    }
    hostState = s;
    checkPrivacy({ name: 'host', role: 'host', playerId: '' }, s);
  });
  host.on('disconnect', () => {
    if (!matchOver) die('FAIL: соединение ТВ с сервером оборвалось во время матча (сервер упал?)');
  });

  const created = await emit(host, 'room:create', { duration: 10 });
  if (!created.ok || !created.code) die(`FAIL: room:create: ${created.error}`);
  const code = created.code;
  console.log(`ok: комната ${code} (duration 10)`);

  const RANDOM_SEED = 20261130;
  console.log(`random seed: ${RANDOM_SEED}`);
  const specs: [string, Strategy][] = [
    ['Greedy1', 'greedy'],
    ['Greedy2', 'greedy'],
    ['Coop1', 'cooperator'],
    ['Coop2', 'cooperator'],
    ['Rand1', 'random'],
    ['Rand2', 'random'],
    ['Chaos1', 'chaotic'],
    ['Chaos2', 'chaotic'],
  ];
  const bots: Bot[] = [];
  for (const [i, [name, strategy]] of specs.entries()) {
    const bot = new Bot(name, strategy, RANDOM_SEED + i * 7919);
    const s = await connect();
    bot.attach(s);
    const joined = await emit(s, 'room:join', { code, name });
    if (!joined.ok || !joined.playerId) die(`FAIL: join ${name}: ${joined.error}`);
    bot.playerId = joined.playerId;
    bot.playerToken = joined.playerToken ?? '';
    bot.code = code;
    bots.push(bot);
  }
  console.log('ok: 8 ботов вошли (2 greedy, 2 cooperator, 2 random, 2 chaotic)');

  const started = await emit(host, 'game:start');
  if (!started.ok) die(`FAIL: game:start: ${started.error}`);

  const matchStart = Date.now();
  const deadline = matchStart + MATCH_DEADLINE_MS;
  while (Date.now() < deadline) {
    if (hostState && hostState.game.phase === 'results') break;
    await wait(200);
  }
  if (!hostState || hostState.game.phase !== 'results') {
    die(`FAIL: матч не дошёл до results за 6 минут (фаза ${hostState?.game.phase})`);
  }
  console.log(`ok: results за ${Math.round((Date.now() - matchStart) / 1000)}с`);
  if (!(await healthOk())) die('FAIL: health сервера не ok после матча');

  matchOver = true;
  // Явный уход ведущего закрывает комнату и пишет replay-лог (отключение ТВ
  // теперь лишь ставит комнату на паузу). У room:leave нет ack — ждём файл.
  host.emit('room:leave');
  const recordDir = process.env.REPLAY_RECORD_DIR;
  if (!recordDir) die('FAIL: REPLAY_RECORD_DIR не задан (запусти через orchestration/lib/check.mjs)');
  const logPath = path.join(recordDir, `${code}.json`);
  await waitFor(() => fs.existsSync(logPath), 5000, 'replay-лог после room:leave ведущего');
  host.disconnect();
  console.log(`log: ${logPath}`);

  const failures: string[] = [];

  const replay = spawnSync(TSX, ['server/src/replay/cli.ts', logPath], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  let replayOut: { stateHash?: string; expected?: string; ok?: boolean } = {};
  try {
    replayOut = JSON.parse((replay.stdout ?? '').trim().split('\n').pop() ?? '');
  } catch {
    // не JSON — падение ниже
  }
  if (replay.status !== 0 || replayOut.ok !== true) {
    console.error((replay.stdout ?? '') + (replay.stderr ?? ''));
    failures.push(`FAIL: REPLAY MISMATCH для ${logPath}`);
  } else {
    console.log(`REPLAY OK ${replayOut.stateHash}`);
    if (process.env.SAVE_FIXTURE) {
      fs.copyFileSync(logPath, process.env.SAVE_FIXTURE);
      console.log(`fixture saved: ${process.env.SAVE_FIXTURE}`);
    }
    console.log('BOT MATCH PASSED');
  }

  // --- проба устойчивости к мусорным payload'ам неверного типа ---
  // Отдельная комната после основного матча, чтобы проба не портила запись.
  // Ожидание: ack ok:false; падение сервера = баг валидации входа.

  const probeHost = await connect();
  const probeRoom = await emit(probeHost, 'room:create', { duration: 10 });
  if (!probeRoom.ok || !probeRoom.code) die(`FAIL: probe room:create: ${probeRoom.error}`);
  const probePlayer = await connect();
  const probeJoin = await emit(probePlayer, 'room:join', { code: probeRoom.code, name: 'Probe' });
  if (!probeJoin.ok) die(`FAIL: probe join: ${probeJoin.error}`);
  // MIN_PLAYERS=2 (t66u): проба должна идти в активном матче, а не в лобби.
  const probeSolo = await emit(probeHost, 'game:start');
  if (probeSolo.ok || probeSolo.error !== 'Нужно минимум 2 игрока') {
    die(`FAIL: старт пробы с 1 игроком: ${JSON.stringify(probeSolo)}`);
  }
  const probePlayer2 = await connect();
  const probeJoin2 = await emit(probePlayer2, 'room:join', { code: probeRoom.code, name: 'Probe2' });
  if (!probeJoin2.ok) die(`FAIL: probe join 2: ${probeJoin2.error}`);
  const probeStart = await emit(probeHost, 'game:start');
  if (!probeStart.ok) die(`FAIL: probe game:start: ${probeStart.error}`);
  await wait(300);

  let probeSocketDead = false;
  probePlayer.on('disconnect', () => {
    probeSocketDead = true;
  });

  const probes: [string, unknown][] = [
    ['focal:answer', { answer: 42 }],
    ['focal:answer', { answer: {} }],
    ['auction:bid', { bid: [] }],
    ['tragedy:declare', { share: [] }],
  ];
  for (const [event, payload] of probes) {
    const ack = await Promise.race([
      emit(probePlayer, event, payload),
      wait(3000).then(() => null),
    ]);
    if (ack === null || probeSocketDead || !(await healthOk())) {
      failures.push(
        `FAIL: SERVER CRASH на мусорном payload ${event} ${JSON.stringify(payload)} ` +
          `(ack=${ack === null ? 'timeout' : JSON.stringify(ack)}, socketDead=${probeSocketDead}). ` +
          'Сервер должен отклонять такие payload через ack ok:false, а не падать.',
      );
      break;
    }
    if (ack.ok) {
      failures.push(`FAIL: мусорный payload ${event} ${JSON.stringify(payload)} принят (ok:true)`);
      continue;
    }
    console.log(`ok: probe ${event} ${JSON.stringify(payload)} отклонён: ${ack.error}`);
  }
  probeHost.emit('room:leave');
  await wait(200);
  probeHost.disconnect();
  probePlayer.disconnect();
  probePlayer2.disconnect();

  if (failures.length > 0) {
    for (const f of failures) console.error(f);
    process.exit(1);
  }
  console.log('GARBAGE PROBES PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));
