import { io } from 'socket.io-client';
import { SyncTracker, hashState } from '@party-game/shared';

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};
const desync = (msg) => {
  console.error(`DESYNC: ${msg}`);
  console.error('SYNC SMOKE FAILED');
  process.exit(1);
};
const connect = async () => {
  const s = io(URL, { transports: ['websocket'] });
  await new Promise((r) => s.on('connect', r));
  return s;
};
const emit = (s, event, ...args) => new Promise((r) => s.emit(event, ...args, r));

const clients = [];

function attach(socket, label, { host = false } = {}) {
  const c = {
    label,
    socket,
    host,
    tracker: new SyncTracker(),
    lastSeq: null,
    lastState: null,
    dropNext: false,
    expectGap: false,
    corruptNext: false,
    expectFull: false,
  };
  c.onState = (state, meta) => {
    if (c.host && state.game.fakeArtist && state.game.fakeArtist.word !== null) {
      return desync(`${label}: ТВ получил fakeArtist.word`);
    }
    if (
      c.host &&
      state.game.phase === 'tragedy_position' &&
      (state.game.tragedy?.position !== undefined ||
        state.players.some((p) => p.insights !== 0 || p.score !== 0))
    ) {
      return desync(`${label}: ТВ получил position или банки в фазе позиции`);
    }
    if (!meta) return desync(`${label}: room:state без meta`);
    if (hashState(state) !== meta.hash) {
      return desync(`${label}: meta.hash != hashState(view) на seq ${meta.seq}`);
    }
    if (c.dropNext) {
      c.dropNext = false;
      c.expectGap = true;
      console.log(`expected-gap: ${label} намеренно пропустил seq ${meta.seq}`);
      return;
    }
    if (c.corruptNext) {
      c.corruptNext = false;
      const corrupted = { ...state, duration: state.duration === 10 ? 20 : 10 };
      const bad = c.tracker.accept(corrupted, meta);
      if (bad.status !== 'hash_mismatch') {
        return desync(`${label}: испорченная копия принята (${bad.status})`);
      }
      console.log(`expected-mismatch: ${label} отклонил испорченную копию на seq ${meta.seq}`);
    }
    const res = c.tracker.accept(state, meta);
    if (res.status === 'gap' && c.expectGap) {
      c.expectGap = false;
      console.log(`expected-gap: ${label} обнаружил пропуск на seq ${meta.seq}, ждёт ${res.expected}`);
      return;
    }
    if (c.expectFull) {
      c.expectFull = false;
      if (!meta.full) return desync(`${label}: ожидался full=true, получен full=false`);
      if (res.status !== 'resynced') {
        return desync(`${label}: ожидался resynced, получен ${res.status}`);
      }
      c.lastSeq = meta.seq;
      c.lastState = state;
      console.log(`ok: ${label} resynced на seq ${meta.seq}`);
      return;
    }
    if (res.status === 'resynced') {
      // reclaim_player шлёт full-состояние сразу за broadcast, без запроса.
      c.lastSeq = meta.seq;
      c.lastState = state;
      return;
    }
    if (res.status !== 'ok') {
      return desync(`${label}: неожиданный ${res.status} на seq ${meta.seq} (last ${c.lastSeq})`);
    }
    if (c.lastSeq !== null && meta.seq !== c.lastSeq + 1) {
      return desync(`${label}: скачок seq ${c.lastSeq} -> ${meta.seq}`);
    }
    c.lastSeq = meta.seq;
    c.lastState = state;
  };
  socket.on('room:state', c.onState);
  clients.push(c);
  return c;
}

async function requestFull(c) {
  c.expectFull = true;
  const ack = await emit(c.socket, 'room:request_full_state');
  assert(ack && ack.ok, `${c.label}: room:request_full_state ack ok`);
  assert(!c.expectFull, `${c.label}: полное состояние получено`);
}

function assertSameSeq(msg) {
  const seqs = clients.map((c) => c.lastSeq);
  if (seqs.some((s) => s === null || s !== seqs[0])) {
    return desync(`${msg}: seq разошлись: ${clients.map((c) => `${c.label}=${c.lastSeq}`).join(', ')}`);
  }
  console.log(`ok: ${msg} (seq=${seqs[0]})`);
}

const health = await fetch(URL).then((r) => r.json());
assert(health.status === 'ok', 'HTTP health');

const stray = await connect();
const strayAck = await emit(stray, 'room:request_full_state');
assert(strayAck && strayAck.ok === false && strayAck.error, 'request_full_state вне комнаты отклоняется');
stray.disconnect();

const host = await connect();
const cHost = attach(host, 'ТВ', { host: true });
const p1 = await connect();
const c1 = attach(p1, 'Лиса');
const p2 = await connect();
const c2 = attach(p2, 'Ёж');
const p3 = await connect();
const c3 = attach(p3, 'Сова');

const created = await emit(host, 'room:create', { duration: 10 });
assert(created.ok, `комната ${created.code} создана`);
const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
const j2 = await emit(p2, 'room:join', { code: created.code, name: 'Ёж' });
const j3 = await emit(p3, 'room:join', { code: created.code, name: 'Сова' });
assert(j1.ok && j2.ok && j3.ok, 'три игрока вошли');
await wait(200);
assertSameSeq('после входа ТВ и игроки на одном seq');

await emit(host, 'game:start');
await wait(150);
assert(cHost.lastState.game.phase === 'act1_focal', 'раунд 1: фокальные точки');

// ===== намеренный пропуск → gap → resync =====
c2.dropNext = true;
await emit(p1, 'focal:answer', { answer: 'ёлка' });
await wait(100);
await emit(p2, 'focal:answer', { answer: 'елка' });
await wait(100);
assert(
  c2.tracker.lastSeq === c1.tracker.lastSeq - 2,
  'Ёж отстаёт на 2 после пропуска и gap (не принял ни одно из двух)',
);
await requestFull(c2);
assert(c2.tracker.lastSeq === c1.tracker.lastSeq, 'после resync Ёж догнал остальных');

// ===== испорченный хеш → hash_mismatch, реальное состояние применяется =====
c3.corruptNext = true;
await emit(p3, 'focal:answer', { answer: 'банан' });
await wait(100);
assert(c3.tracker.lastSeq === c1.tracker.lastSeq, 'Сова применил реальное состояние после mismatch');

await wait(2600);
assert(cHost.lastState.game.phase === 'reveal', 'досрочное раскрытие фокальных точек');
await wait(12500);
assert(cHost.lastState.game.phase === 'auction', '10 мин: после 1 раунда сразу аукцион');
assertSameSeq('после раскрытия все сокеты на одном seq');

// ===== переподключение игрока → reset → resync → ok =====
c1.socket.disconnect();
await wait(250);
assert(
  cHost.lastState.players.find((p) => p.id === j1.playerId).connected === false,
  'дисконнект помечает Лису офлайн',
);
c1.tracker.reset();
c1.lastSeq = null;
const p1b = await connect();
c1.socket = p1b;
p1b.on('room:state', c1.onState);
const rejoin = await emit(p1b, 'room:reclaim_player', { code: created.code, token: j1.playerToken });
assert(rejoin.ok && rejoin.playerId === j1.playerId, 'реконнект по токену возвращает слот Лисы');
await wait(150);
await requestFull(c1);

await emit(p1b, 'auction:bid', { bid: 5 });
await emit(p2, 'auction:bid', { bid: 3 });
await emit(p3, 'auction:bid', { bid: 999 });
await wait(20500);
assert(cHost.lastState.game.auction.winnerId === j1.playerId, 'аукцион выиграл Лиса');
assertSameSeq('после аукциона все сокеты на одном seq (после resync снова ok)');

await wait(8500);
assert(cHost.lastState.game.phase === 'tragedy_position', 'экран позиции после аукциона');
assert(cHost.lastState.game.tragedy.position === undefined, 'ТВ не получает position');
assert(
  [c1, c2, c3].every((c) => c.lastState.game.tragedy.position !== undefined),
  'каждый игрок получил свою позицию',
);
await wait(10500);
assert(cHost.lastState.game.phase === 'act3_tragedy', 'финал после экрана позиции');
await emit(p1b, 'tragedy:declare', { share: 30 });
await emit(p2, 'tragedy:declare', { share: 30 });
await emit(p3, 'tragedy:declare', { share: 40 });
await wait(2600);
assert(cHost.lastState.game.tragedy.stage === 'reveal', 'стадия reveal после declare');
await wait(12500);
assert(cHost.lastState.game.tragedy.stage === 'request', 'стадия request после reveal');
await emit(p1b, 'tragedy:request', { share: 10 });
await emit(p2, 'tragedy:request', { share: 10 });
await emit(p3, 'tragedy:request', { share: 10 });
await wait(2600);
assert(cHost.lastState.game.phase === 'results', 'RESULTS');
assertSameSeq('в конце матча все сокеты на одном seq');
console.log('ok: ТВ ни разу не получил fakeArtist.word (проверка в каждом room:state)');

host.disconnect();
p1b.disconnect();
p2.disconnect();
p3.disconnect();

console.log('\nSYNC SMOKE PASSED');
process.exit(0);
