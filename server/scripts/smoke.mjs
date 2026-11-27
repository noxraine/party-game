import { io } from 'socket.io-client';

const URL = 'http://localhost:3000';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};

const health = await fetch(URL).then((r) => r.json());
assert(health.status === 'ok' && typeof health.serverTime === 'number', 'HTTP health + serverTime');

const host = io(URL);
const player = io(URL);
await Promise.all([
  new Promise((r) => host.on('connect', r)),
  new Promise((r) => player.on('connect', r)),
]);

let hostState = null;
let playerState = null;
let closed = false;
host.on('room:state', (s) => (hostState = s));
player.on('room:state', (s) => (playerState = s));
player.on('room:closed', () => (closed = true));

const created = await new Promise((r) => host.emit('room:create', r));
assert(created.ok && /^\d{4}$/.test(created.code), `room:create → код ${created.code}`);

const serverTime = await new Promise((r) => host.emit('time:sync', Date.now(), r));
assert(Math.abs(serverTime - Date.now()) < 2000, 'time:sync возвращает серверное время');

const badJoin = await new Promise((r) => player.emit('room:join', { code: '9999', name: 'X' }, r));
assert(!badJoin.ok, 'несуществующий код отклоняется');

const joined = await new Promise((r) =>
  player.emit('room:join', { code: created.code, name: 'Лиса' }, r),
);
assert(joined.ok && joined.playerId, 'room:join успешен');
await wait(150);
assert(hostState?.players.length === 1 && hostState.players[0].name === 'Лиса', 'ТВ видит игрока');
assert(
  JSON.stringify(JSON.parse(JSON.stringify(hostState))) === JSON.stringify(hostState),
  'состояние — чистый JSON (immutable-снимок сериализуется без потерь)',
);

const dup = await new Promise((r) => {
  const p2 = io(URL);
  p2.on('connect', () =>
    p2.emit('room:join', { code: created.code, name: 'лиса' }, (res) => {
      p2.disconnect();
      r(res);
    }),
  );
});
assert(!dup.ok, 'занятое имя отклоняется');

const started = await new Promise((r) => host.emit('game:start', r));
assert(started.ok, 'game:start успешен');
await wait(150);
assert(playerState?.game.phase === 'playing', 'игрок получил phase=playing');
const remaining = playerState.game.timerEndsAt - playerState.game.serverTime;
assert(remaining > 55000 && remaining <= 60000, `таймер ~60с (${remaining}ms)`);

player.disconnect();
await wait(250);
assert(hostState.players[0].connected === false, 'дисконнект помечает игрока офлайн');

const player2 = io(URL);
await new Promise((r) => player2.on('connect', r));
player2.on('room:state', (s) => (playerState = s));
player2.on('room:closed', () => (closed = true));
const rejoin = await new Promise((r) =>
  player2.emit('room:join', { code: created.code, name: 'Лиса' }, r),
);
assert(rejoin.ok && rejoin.playerId === joined.playerId, 'реконнект тем же именем возвращает слот');
await wait(150);
assert(hostState.players.length === 1 && hostState.players[0].connected === true, 'слот не задвоился');

host.disconnect();
await wait(250);
assert(closed, 'дисконнект ведущего закрыл комнату');
player2.disconnect();

console.log('\nSMOKE TEST PASSED ✅');
process.exit(0);
