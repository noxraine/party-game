// Проверка replay-рекордера через сокеты: ТВ + 2 игрока, старт матча, пара
// ответов, явный уход ведущего (room:leave) → файл ${REPLAY_RECORD_DIR}/${code}.json.
// Отключение ТВ больше не закрывает комнату (grace), поэтому лог пишется при уходе.
// Запуск: node orchestration/lib/check.mjs server/scripts/check-recorder.mjs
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

assert(DIR, 'REPLAY_RECORD_DIR задан в окружении');

const host = await connect();
const p1 = await connect();
const p2 = await connect();
let hostState = null;
host.on('room:state', (s) => (hostState = s));

const created = await emit(host, 'room:create', { duration: 10 });
assert(created.ok && /^\d{4}$/.test(created.code), `комната ${created.code} создана`);
const j1 = await emit(p1, 'room:join', { code: created.code, name: 'Лиса' });
const j2 = await emit(p2, 'room:join', { code: created.code, name: 'Ёж' });
assert(j1.ok && j2.ok, 'два игрока вошли');

await emit(host, 'game:start');
await wait(150);
assert(hostState.game.phase === 'act1_focal', 'раунд 1: фокальные точки');
await emit(p1, 'focal:answer', { answer: 'ёлка' });
await emit(p2, 'focal:answer', { answer: 'елка' });
await wait(2600);
assert(hostState.game.phase === 'reveal', 'досрочное раскрытие');

host.emit('room:leave');
await wait(400);

const file = path.join(DIR, `${created.code}.json`);
assert(fs.existsSync(file), `файл записи ${file} появился`);
const log = JSON.parse(fs.readFileSync(file, 'utf8'));

assert(log.version === 1, 'version 1');
assert(log.code === created.code, 'code совпадает');
assert(typeof log.seed === 'number', 'seed записан');
assert(log.duration === 10, 'duration 10');
assert(typeof log.startedAt === 'number', 'startedAt записан');
assert(/^[0-9a-f]{32}$/.test(log.hostToken ?? ''), 'hostToken записан в заголовок');
assert(typeof log.hostGraceMs === 'number' && log.hostGraceMs > 0, 'hostGraceMs записан');
assert(Array.isArray(log.events) && log.events.length > 0, 'events непустой');

const first = log.events[0];
assert(first.kind === 'input' && first.event === 'room:create', 'первое событие — room:create');
assert(first.role === 'host' && first.playerId === null, 'room:create от ведущего');
assert(first.seq === 0, 'seq room:create = 0');
assert(first.payload && first.payload.duration === 10, 'payload как пришёл');
assert(first.t === log.startedAt, 'startedAt = время room:create');

const joins = log.events.filter((e) => e.kind === 'input' && e.event === 'room:join');
assert(joins.length === 2, 'оба room:join записаны');
assert(joins.every((e) => e.payload.code === created.code), 'room:join относится к комнате из payload.code');

const answers = log.events.filter((e) => e.kind === 'input' && e.event === 'focal:answer');
assert(answers.length === 2, 'оба ответа записаны');
assert(
  answers.every((e) => e.role === 'player' && typeof e.playerId === 'string' && typeof e.conn === 'string'),
  'ответы привязаны к игрокам',
);
assert(
  answers.some((e) => e.payload.answer === 'ёлка') && answers.some((e) => e.payload.answer === 'елка'),
  'payload ответов сохранён',
);

assert(log.events.some((e) => e.kind === 'timer'), 'есть timer-события');
assert(
  !log.events.some((e) => e.kind === 'disconnect' && e.role === 'host'),
  'закрывающий уход ведущего не попал в events (disconnect не было)',
);
assert(
  !log.events.some((e) => e.kind === 'input' && e.event === 'room:leave'),
  'room:leave ведущего не записывается',
);
assert(
  !log.events.some((e) => e.kind === 'input' && e.event === 'time:sync'),
  'time:sync не записывается',
);

for (let i = 1; i < log.events.length; i++) {
  assert(log.events[i].seq >= log.events[i - 1].seq, `seq не убывает на событии ${i}`);
  assert(log.events[i].t >= log.events[i - 1].t, `t не убывает на событии ${i}`);
}

assert(log.final, 'final записан');
assert(/^[0-9a-f]{16}$/.test(log.final.stateHash), `final.stateHash — 16 hex (${log.final.stateHash})`);
assert(log.final.phase === 'reveal', 'final.phase = reveal (до обработки закрытия)');
assert(typeof log.final.seq === 'number' && typeof log.final.t === 'number', 'final.seq и final.t записаны');
assert(log.final.seq >= log.events[log.events.length - 1].seq, 'final.seq не меньше последнего события');

p1.disconnect();
p2.disconnect();

console.log('RECORDER CHECK PASSED');
process.exit(0);
