// GRO-19: бот-прогон против задеплоенного сервера по URL (Netlify, Socket.IO
// на том же origin, только websocket). Размеры REMOTE_NS (по умолчанию
// 2,4,6,8,10) идут параллельно, каждый — своя комната: ТВ создаёт комнату
// { duration: 10, countdown: true }, боты входят (цвета уникальны, первый —
// VIP), старт с VIP-телефона, отсчёт 3-2-1 → первая мини-игра.
// REMOTE_FULL=1 — полный матч до results (бюджет REMOTE_TIMEOUT_MIN, по
// умолчанию 18 минут на комнату; под check.mjs подними CHECK_TIMEOUT_MS).
// Без REMOTE_FULL — смоук: ещё один переход фазы, весь тест < 2 минут.
// Адрес: REMOTE_URL ?? SMOKE_URL ?? http://localhost:3000.
// Запуск: node orchestration/lib/check.mjs tests/deploy/remote-smoke.ts
import type { Socket } from 'socket.io-client';
import {
  LOBBY_COUNTDOWN_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  ROOM_CODE_LENGTH,
  SyncTracker,
  getVipId,
  type Room,
  type StateMeta,
} from '@party-game/shared';
import { activeNow, connect, die, emit, setBaseUrl, wait } from '../lib/net';
import { checkPrivacy } from '../lib/privacy';
import { Bot, type Strategy } from '../lib/bot';

const REMOTE_URL = process.env.REMOTE_URL ?? process.env.SMOKE_URL ?? 'http://localhost:3000';
const FULL = process.env.REMOTE_FULL === '1';
const TIMEOUT_MIN = Number(process.env.REMOTE_TIMEOUT_MIN) || 18;
const NS = (process.env.REMOTE_NS ?? '2,4,6,8,10')
  .split(',')
  .map((s) => Number(s.trim()));

// Бюджеты — активное время (паузы машины вычтены, см. tests/lib/net.ts).
const STATE_BUDGET_MS = 15_000;
// Отсчёт 3с + запас на сеть/паузу машины; не длительность фазы.
const COUNTDOWN_BUDGET_MS = 30_000;
// Focal: ранний переход через 2с после всех ответов, полный таймер 30с —
// 45с покрывает худший случай с запасом.
const NEXT_PHASE_BUDGET_MS = 45_000;

const STRATEGIES: Strategy[] = ['greedy', 'cooperator', 'random'];
const SEED_BASE = 20261209;

setBaseUrl(REMOTE_URL);

// Ожидание на активном времени без die: таймаут комнаты — строка
// result=timeout и ненулевой exit, а не обрыв остальных параллельных комнат.
async function waitActive(fn: () => boolean, ms: number): Promise<boolean> {
  const start = activeNow();
  while (activeNow() - start < ms) {
    if (fn()) return true;
    await wait(100);
  }
  return fn();
}

interface HostView {
  socket: Socket;
  state: Room | null;
  // Число переходов фазы, увиденных на ТВ (lobby → act1_focal = 1).
  phases: number;
  lastPhase: string | null;
  closed: boolean;
}

async function makeHost(n: number): Promise<HostView> {
  const socket = await connect();
  const host: HostView = { socket, state: null, phases: 0, lastPhase: null, closed: false };
  const tracker = new SyncTracker();
  socket.on('room:state', (s: Room, meta?: StateMeta) => {
    const res = tracker.accept(s, meta);
    if (res.status === 'gap' || res.status === 'hash_mismatch') {
      die(`DESYNC: host N=${n} ${res.status} (seq=${meta?.seq}, фаза ${s.game.phase})`);
    }
    if (host.lastPhase !== null && s.game.phase !== host.lastPhase) host.phases += 1;
    host.lastPhase = s.game.phase;
    host.state = s;
    checkPrivacy({ name: `host N=${n}`, role: 'host', playerId: '' }, s);
  });
  socket.on('disconnect', () => {
    if (!host.closed) die(`FAIL: N=${n} соединение ТВ оборвалось (сервер упал?)`);
  });
  return host;
}

interface SizeResult {
  n: number;
  ok: boolean;
}

async function runSize(n: number): Promise<SizeResult> {
  const t0 = activeNow();
  const bots: Bot[] = [];
  let host: HostView | null = null;
  let code = '----';
  let result = 'timeout';
  let ok = false;
  try {
    host = await makeHost(n);
    const created = await emit(host.socket, 'room:create', { duration: 10, countdown: true });
    if (!created.ok || !created.code) die(`FAIL: N=${n} room:create: ${created.error}`);
    code = created.code;
    if (!new RegExp(`^\\d{${ROOM_CODE_LENGTH}}$`).test(code)) {
      die(`FAIL: N=${n} код комнаты не ${ROOM_CODE_LENGTH}-значный: ${code}`);
    }

    const h = host;
    const joinBot = async (i: number): Promise<void> => {
      const bot = new Bot(`R${n}P${i + 1}`, STRATEGIES[i % STRATEGIES.length], SEED_BASE + n * 1000 + i * 7919);
      const s = await connect();
      bot.attach(s);
      const joined = await emit(s, 'room:join', { code, name: bot.name });
      if (!joined.ok || !joined.playerId) die(`FAIL: N=${n} join ${bot.name}: ${joined.error}`);
      bot.playerId = joined.playerId;
      bot.playerToken = joined.playerToken ?? '';
      bot.code = code;
      bots.push(bot);
    };

    await joinBot(0);
    if (n === MIN_PLAYERS) {
      if (!(await waitActive(() => h.state?.players.length === 1, STATE_BUDGET_MS))) {
        die(`FAIL: N=${n} ТВ не увидел первого игрока`);
      }
      const solo = await emit(bots[0].socket, 'game:start');
      if (solo.ok || solo.error !== `Нужно минимум ${MIN_PLAYERS} игрока`) {
        die(`FAIL: N=${n} старт с 1 игроком: ${JSON.stringify(solo)}`);
      }
    }
    for (let i = 1; i < n; i++) await joinBot(i);

    if (!(await waitActive(() => h.state?.players.length === n, STATE_BUDGET_MS))) {
      die(`FAIL: N=${n} ТВ не увидел ${n} игроков`);
    }
    const players = h.state!.players;
    if (new Set(players.map((p) => p.color)).size !== n) {
      die(`FAIL: N=${n} цвета не уникальны: ${players.map((p) => p.color).join(',')}`);
    }
    if (getVipId(h.state!) !== bots[0].playerId) {
      die(`FAIL: N=${n} VIP не первый вошедший`);
    }

    const start = await emit(bots[0].socket, 'game:start');
    if (!start.ok) die(`FAIL: N=${n} game:start от VIP: ${start.error}`);

    if (!(await waitActive(
      () => h.state?.game.phase === 'lobby' && typeof h.state.game.startsAt === 'number',
      STATE_BUDGET_MS,
    ))) {
      die(`FAIL: N=${n} отсчёт не выставил startsAt (фаза ${h.state?.game.phase})`);
    }
    const g = h.state!.game;
    const left = (g.startsAt ?? 0) - g.serverTime;
    if (!(left > 0 && left <= LOBBY_COUNTDOWN_MS)) {
      die(`FAIL: N=${n} startsAt вне отсчёта: осталось ${left}ms`);
    }
    if (!(await waitActive(() => h.state?.game.phase !== 'lobby', COUNTDOWN_BUDGET_MS))) {
      die(`FAIL: N=${n} не вышли из lobby за ${COUNTDOWN_BUDGET_MS}ms активного времени`);
    }
    if (h.state!.game.phase !== 'act1_focal') {
      die(`FAIL: N=${n} первая мини-игра не focal: ${h.state!.game.phase}`);
    }

    if (FULL) {
      ok = await waitActive(() => h.state?.game.phase === 'results', TIMEOUT_MIN * 60_000);
      result = ok ? 'finished' : 'timeout';
      if (!ok) console.error(`FAIL: N=${n} матч не дошёл до results за ${TIMEOUT_MIN} мин (фаза ${h.state?.game.phase})`);
    } else {
      // Ещё один переход фазы: act1_focal → reveal (боты уже ответили).
      ok = await waitActive(() => h.phases >= 2, NEXT_PHASE_BUDGET_MS);
      result = ok ? 'smoke-ok' : 'timeout';
      if (!ok) console.error(`FAIL: N=${n} нет второго перехода фазы (фаза ${h.state?.game.phase})`);
    }
  } catch (err) {
    console.error(`FAIL: N=${n} ${err instanceof Error ? err.message : err}`);
    ok = false;
    result = 'timeout';
  } finally {
    if (host) {
      host.closed = true;
      host.socket.emit('room:leave');
      await wait(200);
      host.socket.disconnect();
    }
    for (const b of bots) b.socket.disconnect();
  }
  const secs = ((activeNow() - t0) / 1000).toFixed(1);
  console.log(`N=${n} room=${code} start=ok phases=${host?.phases ?? 0} result=${result} ${secs}s`);
  return { n, ok };
}

async function main(): Promise<void> {
  if (NS.length === 0 || NS.some((n) => !Number.isInteger(n) || n < MIN_PLAYERS || n > MAX_PLAYERS)) {
    die(`FAIL: REMOTE_NS должен быть списком целых ${MIN_PLAYERS}..${MAX_PLAYERS}: ${process.env.REMOTE_NS}`);
  }
  console.log(`remote: ${REMOTE_URL} ns=${NS.join(',')} full=${FULL ? '1' : '0'} timeout=${TIMEOUT_MIN}min`);
  console.log(`random seed base: ${SEED_BASE}`);
  const results = await Promise.all(NS.map(runSize));
  const bad = results.filter((r) => !r.ok);
  if (bad.length > 0) {
    console.error(`REMOTE FAILED: ${bad.map((r) => `N=${r.n}`).join(', ')}`);
    process.exit(1);
  }
  console.log('REMOTE OK');
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));
