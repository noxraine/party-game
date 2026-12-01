// Генератор replay-фикстур с детерминированными SERVER_SEED: ТВ + 8 ботов
// (2 greedy, 2 cooperator, 2 random, 2 chaotic), матч duration=20 до results,
// room:leave → replay CLI ok:true → фикстура в docs/replays/.
// Запуск: node orchestration/lib/check.mjs tests/bots/record-seeded-match.ts
//
// По умолчанию берутся сиды 4, 0, 1 (вторые игры who-in-room /
// prisoners-dilemma / profit-sharing). Уже сохранённая фикстура НЕ
// перезаписывается: вместо записи она проверяется replay CLI (быстрый
// регрессионный прогон). Переснять — FORCE_RECORD=1 или удалить файл.
// Env: SERVER_SEED — один сид вместо списка; MATCH_DURATION — длительность
// (по умолчанию 20; для нестандартной длительности нужен SAVE_FIXTURE);
// SAVE_FIXTURE — путь сохранения (только вместе с SERVER_SEED).
// Каждый матч поднимает СОБСТВЕННЫЙ сервер (startSeededServer, SMOKE_URL
// обёртки игнорируется); матчи идут строго последовательно.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOM_CODE_LENGTH, SyncTracker, type MatchDuration, type Room, type StateMeta } from '@party-game/shared';
import { createRng, dropRoomRng, initRoomRng } from '../../server/src/runtime';
import { selectRounds, type MiniGameId } from '../../server/games/rotation';
import { connect, die, emit, healthOk, wait, waitFor } from '../lib/net';
import { startSeededServer } from '../lib/server';
import { checkPrivacy } from '../lib/privacy';
import { Bot, type Strategy } from '../lib/bot';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const FIXTURES_DIR = path.join(ROOT, 'docs/replays');
const MATCH_DEADLINE_MS = 4 * 60_000;
const RANDOM_SEED = 20261130;

const SPECS: [string, Strategy][] = [
  ['Greedy1', 'greedy'],
  ['Greedy2', 'greedy'],
  ['Coop1', 'cooperator'],
  ['Coop2', 'cooperator'],
  ['Rand1', 'random'],
  ['Rand2', 'random'],
  ['Chaos1', 'chaotic'],
  ['Chaos2', 'chaotic'],
];

// Проверено тем же ГПСЧ (createRng: сначала код, затем сид комнаты).
const EXPECTED: Record<number, { code: string; second: MiniGameId }> = {
  4: { code: '9236', second: 'who-in-room' },
  0: { code: '2664', second: 'prisoners-dilemma' },
  1: { code: '6270', second: 'profit-sharing' },
};

const SECOND_GAME_PHASE: Record<MiniGameId, string> = {
  'focal-points': 'act1_focal',
  'who-in-room': 'who_vote',
  'fake-artist': 'fake_artist_drawing',
  'prisoners-dilemma': 'pd_subround1',
  'profit-sharing': 'profit_dictator',
};

function assert(cond: boolean, msg: string): void {
  if (!cond) die(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
}

function replayOk(file: string): string {
  const replay = spawnSync(TSX, ['server/src/replay/cli.ts', file], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  let out: { stateHash?: string; expected?: string; ok?: boolean } = {};
  try {
    out = JSON.parse((replay.stdout ?? '').trim().split('\n').pop() ?? '');
  } catch {
    // не JSON — падение ниже
  }
  if (replay.status !== 0 || out.ok !== true) {
    console.error((replay.stdout ?? '') + (replay.stderr ?? ''));
    die(`FAIL: REPLAY MISMATCH для ${file}`);
  }
  return out.stateHash ?? '';
}

async function recordSeed(seed: number, duration: MatchDuration, fixturePath: string): Promise<void> {
  // Тот же порядок вызовов serverRandom, что на свежем сервере: код, затем сид.
  const seedRng = createRng(seed);
  const expectedCode = String(Math.floor(seedRng() * 10 ** ROOM_CODE_LENGTH)).padStart(
    ROOM_CODE_LENGTH,
    '0',
  );
  const roomSeed = Math.floor(seedRng() * 2 ** 32);
  const known = EXPECTED[seed];
  if (known && duration === 20) {
    assert(known.code === expectedCode, `предсказанный код для SERVER_SEED=${seed} совпал с таблицей (${expectedCode})`);
  }

  const server = await startSeededServer(seed);
  try {
    const host = await connect();
    const tracker = new SyncTracker();
    let hostState: Room | null = null;
    const phasesSeen = new Set<string>();
    let matchOver = false;
    host.on('room:state', (s: Room, meta?: StateMeta) => {
      const res = tracker.accept(s, meta);
      if (res.status === 'gap' || res.status === 'hash_mismatch') {
        die(`DESYNC: host ${res.status} (seq=${meta?.seq}, фаза ${s.game.phase})`);
      }
      hostState = s;
      phasesSeen.add(s.game.phase);
      checkPrivacy({ name: 'host', role: 'host', playerId: '' }, s);
    });
    host.on('disconnect', () => {
      if (!matchOver) die('FAIL: соединение ТВ с сервером оборвалось во время матча (сервер упал?)');
    });

    const created = await emit(host, 'room:create', { duration });
    if (!created.ok || !created.code || !created.hostToken) die(`FAIL: room:create: ${created.error}`);
    const code = created.code;
    const token = created.hostToken;
    assert(code === expectedCode, `SERVER_SEED=${seed} → комната ${code} (duration ${duration})`);

    // Ротация детерминирована: продакшн-selectRounds на предсказанном сиде комнаты.
    initRoomRng(code, roomSeed);
    const rounds = selectRounds(code, duration);
    dropRoomRng(code);
    if (known && duration === 20) {
      assert(rounds[1] === known.second, `вторая игра ${rounds[1]}, как предсказано для SERVER_SEED=${seed}`);
    }
    console.log(`ok: ротация предсказана: ${rounds.join(' → ')}`);

    const bots: Bot[] = [];
    for (const [i, [name, strategy]] of SPECS.entries()) {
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
      die(`FAIL: матч не дошёл до results за 4 минуты (фаза ${hostState?.game.phase})`);
    }
    console.log(`ok: results за ${Math.round((Date.now() - matchStart) / 1000)}с`);
    if (!(await healthOk())) die('FAIL: health сервера не ok после матча');

    // Фазы копятся в обработчике: короткие фазы (profit_dictator) не пропускаются.
    for (const round of rounds) {
      assert(phasesSeen.has(SECOND_GAME_PHASE[round]), `фаза ${SECOND_GAME_PHASE[round]} (${round}) реально сыграна`);
    }

    matchOver = true;
    // Явный уход ведущего закрывает комнату и пишет replay-лог; ack нет — ждём файл.
    host.emit('room:leave');
    const logPath = path.join(server.replayDir, `${code}.json`);
    await waitFor(() => fs.existsSync(logPath), 5000, 'replay-лог после room:leave ведущего');
    host.disconnect();
    for (const b of bots) b.socket.disconnect();

    const log = JSON.parse(fs.readFileSync(logPath, 'utf8')) as {
      version: number;
      code: string;
      seed: number;
      duration: number;
      hostToken?: string;
      events: { kind: string; payload?: unknown }[];
      final: { phase: string };
    };
    assert(log.version === 1 && log.code === code, `лог комнаты ${code}, формат v1`);
    assert(log.seed === roomSeed, `сид комнаты в логе совпал с предсказанием (${roomSeed})`);
    assert(log.duration === duration && log.final.phase === 'results', `duration ${duration}, final.phase results`);
    assert(
      log.events.every((e) => e.kind === 'input' || e.kind === 'timer' || e.kind === 'disconnect'),
      'лог содержит только input/timer/disconnect (payload room:state не пишутся)',
    );
    assert(typeof log.hostToken === 'string' && log.hostToken === token, 'hostToken только в заголовке лога');
    assert(
      log.events.every((e) => !JSON.stringify(e.payload ?? null).includes(token)),
      'hostToken не встречается в событиях лога (reclaim в этом сценарии нет)',
    );

    const hash = replayOk(logPath);
    console.log(`REPLAY OK ${hash}`);
    fs.copyFileSync(logPath, fixturePath);
    console.log(`fixture saved: ${path.relative(ROOT, fixturePath)}`);
  } finally {
    server.stop();
  }
}

async function main(): Promise<void> {
  const duration = Number(process.env.MATCH_DURATION ?? 20) as MatchDuration;
  if (duration !== 10 && duration !== 20 && duration !== 30) {
    die(`FAIL: MATCH_DURATION должен быть 10|20|30, получено ${process.env.MATCH_DURATION}`);
  }
  const seeds = process.env.SERVER_SEED !== undefined ? [Number(process.env.SERVER_SEED)] : [4, 0, 1];
  if (seeds.some((s) => !Number.isInteger(s) || s < 0)) die(`FAIL: неверный SERVER_SEED: ${process.env.SERVER_SEED}`);
  if (process.env.SAVE_FIXTURE && seeds.length !== 1) die('FAIL: SAVE_FIXTURE требует единственный SERVER_SEED');
  if (duration !== 20 && !process.env.SAVE_FIXTURE) {
    die('FAIL: нестандартная MATCH_DURATION требует SAVE_FIXTURE (чтобы не перезаписать фикстуры duration=20)');
  }
  const force = process.env.FORCE_RECORD === '1';

  for (const seed of seeds) {
    const fixturePath = process.env.SAVE_FIXTURE
      ? path.resolve(ROOT, process.env.SAVE_FIXTURE)
      : path.join(FIXTURES_DIR, `bot-match-seed${seed}.json`);
    if (fs.existsSync(fixturePath) && !force) {
      const hash = replayOk(fixturePath);
      console.log(`ok: фикстура для SERVER_SEED=${seed} уже есть, replay сходится (${hash}); пропускаю запись`);
      continue;
    }
    await recordSeed(seed, duration, fixturePath);
  }
  console.log('SEEDED MATCH FIXTURES PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));