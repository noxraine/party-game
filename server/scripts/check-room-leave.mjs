// Регрессия: room:leave не имеет ack, но обработчик обязан выполняться
// (handleCommand не должен пропускать fn() при undefined ack).
// Запуск: node orchestration/lib/check.mjs server/scripts/check-room-leave.mjs
import fs from 'node:fs';
import path from 'node:path';
import { io } from 'socket.io-client';

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
const DIR = process.env.REPLAY_RECORD_DIR;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};
const connect = async () => {
  const s = io(URL, { transports: ['websocket'] });
  await new Promise((r) => s.on('connect', r));
  return s;
};
const emit = (s, event, ...args) => new Promise((r) => s.emit(event, ...args, r));

const host = await connect();
const created = await emit(host, 'room:create', { duration: 10 });
assert(created.ok, `комната ${created.code} создана`);
const p1 = await connect();
let closed = false;
p1.on('room:closed', () => (closed = true));
const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
assert(j1.ok, 'игрок вошёл');

host.emit('room:leave');
await wait(400);
assert(closed, 'room:leave без ack закрыл комнату (игрок получил room:closed)');
const after = await emit(host, 'room:request_full_state');
assert(after.ok === false, 'ведущий больше не в комнате');
if (DIR) {
  assert(
    fs.existsSync(path.join(DIR, `${created.code}.json`)),
    'replay-лог записан при room:leave',
  );
}
host.disconnect();
p1.disconnect();
console.log('ROOM LEAVE CHECK PASSED');
process.exit(0);
