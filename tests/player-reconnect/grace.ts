// Grace игрока без возврата: in-process на виртуальных часах (образец —
// tests/host-reconnect/grace.ts). Игрок отключается посреди фокальных точек:
// фазы НЕ на паузе (досрочное раскрытие и смена раунда идут без него),
// после истечения grace токен мёртв, reclaim отклонён, но в активной фазе
// игрок остаётся в списке отключённым; game:reset (lobby) удаляет
// просроченного, имя свободно. Записанный replay-лог совпадает по хешу.
// Запуск: node orchestration/lib/check.mjs tests/player-reconnect/grace.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dispatch, disconnect, type Conn, type Transport } from '../../server/src/commands';
import { getRoom, initRooms } from '../../server/src/rooms';
import { createVirtualClock, playerGraceTimerKey, setClock } from '../../server/src/runtime';
import * as recorder from '../../server/src/replay/recorder';
import { replayLog } from '../../server/src/replay/replay';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`ok: ${msg}`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gurt-player-grace-'));
process.env.REPLAY_RECORD_DIR = dir;

const seqs = new Map<string, number>();
const closedRooms: string[] = [];
initRooms({
  onChange: (r) => seqs.set(r.code, (seqs.get(r.code) ?? 0) + 1),
  onClosed: (code) => closedRooms.push(code),
});
recorder.initRecorder({ getSeq: (code) => seqs.get(code) ?? 0 });

const fullSent: string[] = [];
const transport: Transport = {
  join() {},
  leave() {},
  sendFullState: (conn) => fullSent.push(conn.id),
};
const clock = createVirtualClock(6_000_000);
setClock(clock);

const CODE = '940001';
const HOST_TOKEN = 'ad'.repeat(16);
const TOKEN1 = '11'.repeat(16);
const TOKEN2 = '22'.repeat(16);
const GRACE_MS = 5000;
const joinOpts = (token: string) => ({ forceRoom: { code: CODE, seed: 29, playerToken: token } });

const host: Conn = { id: 'pg-host' };
const created = dispatch(host, 'room:create', { duration: 10 }, transport, {
  forceRoom: { code: CODE, seed: 29, hostToken: HOST_TOKEN, hostGraceMs: 60_000, playerGraceMs: GRACE_MS },
});
assert(created.ok && created.hostToken === HOST_TOKEN, 'комната создана с коротким grace игрока');
const p1: Conn = { id: 'pg-p1' };
const p2: Conn = { id: 'pg-p2' };
dispatch(p1, 'room:join', { code: CODE, name: 'Бот' }, transport, joinOpts(TOKEN1));
dispatch(p2, 'room:join', { code: CODE, name: 'Бот2' }, transport, joinOpts(TOKEN2));
dispatch(host, 'game:start', undefined, transport);
assert(getRoom(CODE)?.game.phase === 'act1_focal', 'фаза act1_focal');

clock.advanceTo(clock.now() + 2000);
dispatch(p1, 'focal:answer', { answer: 'кот' }, transport);
disconnect(p1, transport);
const tDrop = clock.now();
const dropped = getRoom(CODE);
// hostConnected не проставляется до первого обрыва ТВ: проверяем !== false.
assert(dropped !== undefined && dropped.hostConnected !== false, 'комната жива, ведущий не задет');
assert(
  dropped.players.find((p) => p.id === 'pg-p1')?.connected === false,
  'игрок отключён, остался в списке',
);

// Фазы НЕ на паузе: ответ второго запускает досрочное раскрытие (2с),
// и оно срабатывает, пока первый игрок офлайн.
dispatch(p2, 'focal:answer', { answer: 'кот' }, transport);
clock.advanceTo(tDrop + 2500);
assert(clock.fireNext(), 'таймер досрочного раскрытия сработал без отключённого игрока');
assert(getRoom(CODE)?.game.phase === 'reveal', 'фаза сменилась на reveal, пока игрок офлайн');

const wrong = dispatch({ id: 'pg-evil' }, 'room:reclaim_player', { code: CODE, token: '0'.repeat(32) }, transport);
assert(wrong.ok === false, 'неверный токен отклонён');
const grab = dispatch({ id: 'pg-thief' }, 'room:join', { code: CODE, name: 'Бот' }, transport);
assert(grab.ok === false && grab.error === 'Это имя уже занято', 'имя в grace не возвращает место');

// Grace истёк в активной фазе: токен мёртв, игрок ещё в списке отключённым.
clock.advanceTo(tDrop + GRACE_MS + 500);
assert(clock.fireNext(playerGraceTimerKey(CODE, 'pg-p1')), 'player-grace таймер сработал после истечения');
const late = dispatch({ id: 'pg-late' }, 'room:reclaim_player', { code: CODE, token: TOKEN1 }, transport);
assert(late.ok === false, 'reclaim после истечения grace отклонён');
assert(!fullSent.includes('pg-late'), 'отклонённому reclaim полное состояние не отправлено');
const stillListed = getRoom(CODE);
assert(
  stillListed !== undefined &&
    stillListed.players.length === 2 &&
    stillListed.players.find((p) => p.id === 'pg-p1')?.connected === false,
  'в активной фазе просроченный игрок ещё в списке (connected=false)',
);

// Матч идёт дальше без него: reveal заканчивается, начинается аукцион.
clock.advanceTo(tDrop + 14_500);
assert(clock.fireNext(), 'таймер reveal сработал');
assert(getRoom(CODE)?.game.phase === 'auction', 'матч продолжается без просроченного игрока');
assert(
  getRoom(CODE)?.players.some((p) => p.id === 'pg-p1' && p.connected === false),
  'просроченный игрок не удалён в активной фазе',
);

// game:reset → lobby: просроченный удалён, имя свободно.
dispatch(host, 'game:reset', undefined, transport);
const lobby = getRoom(CODE);
assert(
  lobby?.game.phase === 'lobby' &&
    lobby.players.length === 1 &&
    !lobby.players.some((p) => p.id === 'pg-p1'),
  'вход в lobby удалил просроченного игрока',
);
const reuse = dispatch({ id: 'pg-p1-new' }, 'room:join', { code: CODE, name: 'Бот' }, transport);
assert(reuse.ok && reuse.playerId === 'pg-p1-new', 'имя освобождено и занято заново');
dispatch(host, 'room:leave', undefined, transport);
assert(getRoom(CODE) === undefined && closedRooms.includes(CODE), 'уход ведущего закрыл комнату');

// Лог записан при закрытии; replay даёт тот же final.stateHash.
const logPath = path.join(dir, `${CODE}.json`);
assert(fs.existsSync(logPath), 'replay-лог записан при закрытии');
const log = JSON.parse(fs.readFileSync(logPath, 'utf8')) as recorder.ReplayFile;
assert(
  log.playerTokens?.['pg-p1'] === TOKEN1 && log.playerGraceMs === GRACE_MS,
  'заголовок лога: playerTokens и playerGraceMs',
);
assert(
  log.events.some((e) => e.kind === 'disconnect' && e.role === 'player'),
  'отключение игрока записано как disconnect',
);
assert(
  log.events.some((e) => e.kind === 'timer' && e.key === playerGraceTimerKey(CODE, 'pg-p1')),
  'срабатывание player-grace записано с полным ключом',
);

delete process.env.REPLAY_RECORD_DIR;
recorder.initRecorder({ getSeq: () => 0 });
const replay = replayLog(log);
assert(
  replay.stateHash === log.final?.stateHash,
  `replay истечения grace → тот же хеш (${replay.stateHash})`,
);

console.log('PLAYER GRACE PASSED');
process.exit(0);