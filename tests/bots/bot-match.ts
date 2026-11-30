// Интеграционный прогон: ТВ + 8 ботов (greedy/cooperator/random/chaotic по 2),
// полный матч duration=10 до results, затем replay записанной партии.
// Запуск: node orchestration/lib/check.mjs tests/bots/bot-match.ts
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io, type Socket } from 'socket.io-client';
import { SyncTracker, type Ack, type Room, type StateMeta } from '@party-game/shared';

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const MATCH_DEADLINE_MS = 6 * 60_000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function connect(): Promise<Socket> {
  const s = io(URL, { transports: ['websocket'] });
  await new Promise<void>((resolve, reject) => {
    s.on('connect', () => resolve());
    s.on('connect_error', reject);
  });
  return s;
}

function emit(s: Socket, event: string, payload?: unknown): Promise<Ack> {
  return new Promise((resolve) => {
    const ack = (res: Ack) => resolve(res);
    if (payload === undefined) s.emit(event, ack);
    else s.emit(event, payload, ack);
  });
}

async function healthOk(): Promise<boolean> {
  try {
    const r = await fetch(URL, { signal: AbortSignal.timeout(3000) });
    const body = (await r.json()) as { status?: string };
    return r.ok && body.status === 'ok';
  } catch {
    return false;
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type Strategy = 'greedy' | 'cooperator' | 'random' | 'chaotic';

interface Viewer {
  name: string;
  role: 'host' | 'player';
  playerId: string;
}

// Инвариант приватности по payload room:state (фильтрация server/src/index.ts viewFor).
function checkPrivacy(viewer: Viewer, s: Room): void {
  const g = s.game;
  const fa = g.fakeArtist;
  if (viewer.role === 'host' && fa && fa.word !== null) {
    die(`PRIVACY_VIOLATION: ТВ получил слово фальшивого художника (фаза ${g.phase})`);
  }
  if (g.tragedy && g.phase !== 'results' && g.tragedy.requests !== null) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит тайные запросы трагедии до раскрытия (фаза ${g.phase})`);
  }
  if (g.who && g.phase === 'who_vote' && g.who.results !== null) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит голоса who до раскрытия`);
  }
  if (g.pd && g.phase === 'pd_subround1' && (g.pd.first !== null || g.pd.second !== null)) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит выборы дилеммы до раскрытия`);
  }
  if (g.pd && g.phase === 'pd_subround2' && g.pd.second !== null) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит выборы второго сабраунда до раскрытия`);
  }
  if (fa && g.phase !== 'fake_artist_results' && fa.results !== null) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит голоса fake-artist до раскрытия`);
  }
  if (
    g.profit &&
    g.phase === 'profit_dictator' &&
    g.profit.dictatorId !== null &&
    g.profit.dictatorId !== viewer.playerId
  ) {
    die(`PRIVACY_VIOLATION: ${viewer.name} видит диктатора до раскрытия`);
  }
  for (const p of s.players) {
    if (p.artifact !== null && p.id !== viewer.playerId) {
      die(`PRIVACY_VIOLATION: ${viewer.name} видит чужой артефакт (игрок ${p.id})`);
    }
  }
}

class Bot {
  socket!: Socket;
  tracker = new SyncTracker();
  state: Room | null = null;
  playerId = '';
  code = '';
  lastKey = '';
  reconnected = false;
  reconnectScheduled = false;
  resyncPending = false;
  rng: () => number;

  constructor(
    public name: string,
    public strategy: Strategy,
    seed: number,
  ) {
    this.rng = mulberry32(seed);
  }

  attach(socket: Socket): void {
    this.socket = socket;
    socket.on('room:state', (s: Room, meta?: StateMeta) => this.onState(s, meta));
  }

  onState(s: Room, meta?: StateMeta): void {
    const res = this.tracker.accept(s, meta);
    if (res.status === 'hash_mismatch') {
      die(`DESYNC: ${this.name} hash_mismatch (seq=${meta?.seq}, фаза ${s.game.phase})`);
    }
    if (res.status === 'gap') {
      if (!this.reconnected) {
        die(`DESYNC: ${this.name} gap expected=${res.expected} got=${meta?.seq} (фаза ${s.game.phase})`);
      }
      void emit(this.socket, 'room:request_full_state');
    }
    if (res.status === 'resynced') this.resyncPending = false;
    this.state = s;
    checkPrivacy({ name: this.name, role: 'player', playerId: this.playerId }, s);
    this.act(s);
  }

  send(event: string, payload: unknown): void {
    void emit(this.socket, event, payload);
    // chaotic дублирует каждую отправку
    if (this.strategy === 'chaotic') void emit(this.socket, event, payload);
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.rng() * items.length)];
  }

  act(s: Room): void {
    const g = s.game;
    const key = `${g.phase}:${g.round}:${g.tragedy?.stage ?? ''}:${g.pd?.subround ?? ''}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const me = s.players.find((p) => p.id === this.playerId);
    const others = s.players.filter((p) => p.id !== this.playerId);
    const greedy = this.strategy === 'greedy';
    const coop = this.strategy === 'cooperator';
    const randish = this.strategy === 'random' || this.strategy === 'chaotic';

    switch (g.phase) {
      case 'act1_focal': {
        const answer = randish ? this.pick(['кот', 'дом', 'луна', 'река']) : greedy ? 'а' : 'кот';
        this.send('focal:answer', { answer });
        if (this.strategy === 'chaotic') this.scheduleReconnect();
        break;
      }
      case 'who_vote': {
        this.send('who:vote', { targetId: others[0]?.id ?? '' });
        break;
      }
      case 'pd_subround1':
      case 'pd_subround2': {
        const choice = greedy ? 'betray' : coop ? 'cooperate' : this.rng() < 0.5 ? 'betray' : 'cooperate';
        this.send('pd:choose', { choice });
        break;
      }
      case 'fake_artist_drawing': {
        this.send('fakeartist:draw', { image: PNG });
        break;
      }
      case 'fake_artist_voting': {
        const total = g.fakeArtist?.totalPlayers ?? 1;
        const number = randish ? 1 + Math.floor(this.rng() * total) : 1;
        this.send('fakeartist:vote', { number });
        break;
      }
      case 'profit_dictator': {
        if (g.profit?.dictatorId === this.playerId) {
          const pool = g.profit.pool;
          const ids = s.players.map((p) => p.id);
          let shares: { playerId: string; amount: number }[];
          if (greedy) {
            shares = ids.map((id) => ({ playerId: id, amount: id === this.playerId ? pool : 0 }));
          } else if (coop) {
            const base = Math.floor(pool / ids.length);
            let rest = pool - base * ids.length;
            shares = ids.map((id) => ({ playerId: id, amount: base + (rest-- > 0 ? 1 : 0) }));
          } else {
            let rest = pool;
            shares = ids.map((id, i) => {
              const amount = i === ids.length - 1 ? rest : Math.floor(this.rng() * (rest + 1));
              rest -= amount;
              return { playerId: id, amount };
            });
          }
          this.send('profit:propose', { shares });
        }
        break;
      }
      case 'profit_voting': {
        const myShare = g.profit?.proposal?.find((x) => x.playerId === this.playerId)?.amount ?? 0;
        const accept = coop ? true : greedy ? myShare >= 15 : this.rng() < 0.5;
        this.send('profit:vote', { accept });
        break;
      }
      case 'auction': {
        const insights = me?.insights ?? 0;
        const bid = greedy ? insights : coop ? 0 : Math.floor(this.rng() * (insights + 1));
        this.send('auction:bid', { bid });
        break;
      }
      case 'act3_tragedy': {
        const share = greedy ? 100 : coop ? 0 : Math.floor(this.rng() * 101);
        if (g.tragedy?.stage === 'declare') {
          this.send('tragedy:declare', { share });
        } else {
          this.send('tragedy:request', { share });
          if (me?.artifact === 'soul_gaze' && others[0]) {
            this.send('tragedy:peek', { targetId: others[0].id });
          }
        }
        break;
      }
    }
    if (this.strategy === 'chaotic') this.chaos();
  }

  // Мусорные payload'ы, которые сервер обязан отклонить ack ok:false,
  // и команды не в своей фазе.
  chaos(): void {
    const junk: [string, unknown][] = [
      ['auction:bid', { bid: 'много' }],
      ['tragedy:request', { share: {} }],
      ['pd:choose', { choice: 'xyz' }],
      ['focal:answer', { answer: '   ' }],
      ['who:vote', { targetId: 'nobody' }],
      ['profit:vote', { accept: 'yes' }],
      ['fakeartist:draw', { image: 'not-an-image' }],
      ['tragedy:declare', { share: 'сто' }],
    ];
    const a = this.pick(junk);
    const b = this.pick(junk);
    for (const [event, payload] of [a, b]) {
      void emit(this.socket, event, payload).then((ack) => {
        if (ack.ok) console.log(`note: chaotic ${this.name} ${event} неожиданно ok:true`);
      });
    }
  }

  // Один раз за матч: в середине раунда отключиться и переподключиться
  // новым сокетом с тем же именем.
  scheduleReconnect(): void {
    if (this.reconnectScheduled) return;
    this.reconnectScheduled = true;
    setTimeout(() => {
      void (async () => {
        this.socket.disconnect();
        await wait(400);
        this.reconnected = true;
        this.tracker.reset();
        let joined: Ack | null = null;
        for (let attempt = 0; attempt < 5 && !joined?.ok; attempt++) {
          const s = await connect();
          this.attach(s);
          joined = await emit(s, 'room:join', { code: this.code, name: this.name });
          if (!joined.ok) {
            s.disconnect();
            await wait(300);
          }
        }
        if (!joined?.ok) {
          die(`FAIL: chaotic ${this.name} не переподключился: ${joined?.error}`);
        }
        this.playerId = joined.playerId ?? this.playerId;
        this.resyncPending = true;
        setTimeout(() => {
          if (this.resyncPending) {
            die(`DESYNC: ${this.name} не восстановил состояние за 3с после переподключения`);
          }
        }, 3000);
        await emit(this.socket, 'room:request_full_state');
        this.lastKey = '';
        if (this.state) this.act(this.state);
        console.log(`ok: chaotic ${this.name} переподключился (playerId ${this.playerId})`);
      })();
    }, 600);
  }
}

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
  host.disconnect();
  await wait(600);

  // --- replay записанной партии ---

  const recordDir = process.env.REPLAY_RECORD_DIR;
  if (!recordDir) die('FAIL: REPLAY_RECORD_DIR не задан (запусти через orchestration/lib/check.mjs)');
  const logPath = path.join(recordDir, `${code}.json`);
  if (!fs.existsSync(logPath)) die(`FAIL: лог партии не записан: ${logPath}`);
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
  await emit(probeHost, 'game:start');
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
  probeHost.disconnect();
  probePlayer.disconnect();

  if (failures.length > 0) {
    for (const f of failures) console.error(f);
    process.exit(1);
  }
  console.log('GARBAGE PROBES PASSED');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));
