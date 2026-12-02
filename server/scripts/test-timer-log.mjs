// Проверка постоянного debug-логирования таймеров (t30u): start/fire/error
// с timestamp, комнатой и фазой пишутся в TIMER_LOG_PATH и через writer-хук;
// pause/resume/clear видны; без DEBUG_TIMERS/TIMER_LOG_PATH/REPLAY_RECORD_DIR
// и без хука production-stdout не засоряется и файлы не создаются.
// Запуск: node orchestration/lib/check.mjs server/scripts/test-timer-log.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createVirtualClock,
  realClock,
  setClock,
  setTimerLogWriter,
} from '../src/runtime.ts';
import { createRoom, updateRoom } from '../src/rooms.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gurt-timer-log-'));
const logPath = path.join(dir, 'timers.log');

const savedEnv = {
  DEBUG_TIMERS: process.env.DEBUG_TIMERS,
  TIMER_LOG_PATH: process.env.TIMER_LOG_PATH,
  REPLAY_RECORD_DIR: process.env.REPLAY_RECORD_DIR,
};

function readRecords() {
  if (!fs.existsSync(logPath)) return [];
  return fs
    .readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l));
}

const originalLog = console.log;
const originalError = console.error;

try {
  // Комната с активной фазой: провайдер фазы регистрируется в rooms.ts.
  const vc = createVirtualClock(1_000_000);
  setClock(vc);
  createRoom('host-timer-log', 10, { code: 'TLOG1', seed: 7 });
  updateRoom('TLOG1', (r) => ({ ...r, game: { ...r.game, phase: 'auction' } }));

  process.env.TIMER_LOG_PATH = logPath;
  delete process.env.DEBUG_TIMERS;

  // 1. Виртуальные часы: start и fire с timestamp, комнатой и фазой.
  let fired = false;
  vc.setTimer('TLOG1', () => { fired = true; }, 5000);
  assert.equal(vc.fireNext(), true);
  assert.ok(fired, 'таймер должен сработать');
  let records = readRecords();
  const start = records.find((r) => r.event === 'start' && r.timer === 'TLOG1');
  const fire = records.find((r) => r.event === 'fire' && r.timer === 'TLOG1');
  assert.ok(start, 'должна быть запись start');
  assert.ok(fire, 'должна быть запись fire');
  for (const rec of [start, fire]) {
    assert.equal(typeof rec.t, 'number', 'timestamp обязателен');
    assert.ok(rec.t > 0);
    assert.equal(rec.room, 'TLOG1', 'id комнаты обязателен');
    assert.equal(rec.phase, 'auction', 'фаза комнаты на момент события');
    assert.equal(typeof rec.id, 'number', 'идентификатор таймера обязателен');
    assert.equal(rec.clock, 'virtual');
  }
  assert.equal(start.ms, 5000, 'ms при старте');
  assert.equal(start.due, 1_005_000, 'due при старте');
  assert.equal(fire.due, 1_005_000);
  assert.equal(start.id, fire.id, 'start и fire одного таймера связаны id');
  // Sink REPLAY_RECORD_DIR (check.mjs задаёт его серверным проверкам).
  if (process.env.REPLAY_RECORD_DIR) {
    const replayLog = path.join(process.env.REPLAY_RECORD_DIR, 'timer-debug.log');
    assert.ok(fs.existsSync(replayLog), 'REPLAY_RECORD_DIR/timer-debug.log создаётся');
    assert.ok(fs.readFileSync(replayLog, 'utf8').includes('"event":"start"'));
  }

  // 2. Падение колбэка: запись error с текстом ошибки, процесс жив.
  vc.setTimer('TLOG1', () => { throw new Error('boom-timer-log'); }, 1000);
  assert.equal(vc.fireNext(), true, 'fireNext не должен пробрасывать ошибку');
  records = readRecords();
  const errRec = records.find((r) => r.event === 'error');
  assert.ok(errRec, 'должна быть запись error');
  assert.equal(errRec.room, 'TLOG1');
  assert.equal(errRec.phase, 'auction');
  assert.ok(String(errRec.error).includes('boom-timer-log'), 'текст ошибки в записи');

  // 3. clear, pause, resume видны в логе.
  const cleared = vc.setTimer('TLOG1', () => {}, 9000);
  vc.clearTimer(cleared);
  const paused = vc.setTimer('TLOG1', () => {}, 4000);
  vc.pauseRoom('TLOG1');
  vc.resumeRoom('TLOG1');
  assert.equal(vc.fireNext(), true);
  records = readRecords();
  for (const event of ['clear', 'pause', 'resume']) {
    assert.ok(records.some((r) => r.event === event), `должна быть запись ${event}`);
  }
  assert.ok(
    records.some((r) => r.event === 'pause' && r.id === paused.id && typeof r.remaining === 'number'),
    'pause таймера несёт остаток',
  );

  // 4. Программный writer-хук (in-process симуляции баланса).
  const collected = [];
  setTimerLogWriter((line) => collected.push(JSON.parse(line)));
  vc.setTimer('TLOG1', () => {}, 100);
  vc.fireNext();
  assert.ok(collected.some((r) => r.event === 'start' && r.room === 'TLOG1'));
  assert.ok(collected.some((r) => r.event === 'fire' && r.room === 'TLOG1'));
  setTimerLogWriter(undefined);

  // 5. Реальные часы тоже пишут start/fire в файл.
  setClock(realClock);
  let realFired = false;
  realClock.setTimer('TLOG1', () => { realFired = true; }, 10);
  await sleep(80);
  assert.ok(realFired, 'реальный таймер должен сработать');
  records = readRecords();
  const realStart = records.find((r) => r.clock === 'real' && r.event === 'start');
  const realFire = records.find((r) => r.clock === 'real' && r.event === 'fire');
  assert.ok(realStart && realFire, 'реальные часы пишут start/fire');
  assert.equal(realStart.room, 'TLOG1');
  assert.equal(realStart.phase, 'auction');
  assert.equal(realStart.id, realFire.id);
  assert.ok(realFire.now >= realFire.due - 5, 'fire не раньше due');

  // 6. Production-тишина: без env и хука ни stdout, ни файлов.
  const replayLogPath = process.env.REPLAY_RECORD_DIR
    ? path.join(process.env.REPLAY_RECORD_DIR, 'timer-debug.log')
    : null;
  const replayLogSizeBefore = replayLogPath && fs.existsSync(replayLogPath)
    ? fs.statSync(replayLogPath).size
    : 0;
  delete process.env.TIMER_LOG_PATH;
  delete process.env.REPLAY_RECORD_DIR;
  delete process.env.DEBUG_TIMERS;
  const stdoutCalls = [];
  console.log = (...args) => stdoutCalls.push(args);
  const before = readRecords().length;
  try {
    const vc2 = createVirtualClock(500);
    vc2.setTimer('TLOG1', () => {}, 10);
    vc2.fireNext();
    vc2.pauseRoom('TLOG1');
    vc2.resumeRoom('TLOG1');
    realClock.setTimer('TLOG1', () => {}, 5);
    await sleep(60);
  } finally {
    console.log = originalLog;
  }
  assert.equal(stdoutCalls.length, 0, 'production stdout не засоряется');
  assert.equal(readRecords().length, before, 'без TIMER_LOG_PATH файл не растёт');
  if (replayLogPath) {
    assert.equal(
      fs.existsSync(replayLogPath) ? fs.statSync(replayLogPath).size : 0,
      replayLogSizeBefore,
      'без REPLAY_RECORD_DIR лог в каталоге replay не растёт',
    );
  }

  // 7. DEBUG_TIMERS=1 пишет в stderr, не в stdout.
  process.env.DEBUG_TIMERS = '1';
  const stderrLines = [];
  console.error = (...args) => stderrLines.push(args);
  const stdoutDuringDebug = [];
  console.log = (...args) => stdoutDuringDebug.push(args);
  try {
    const vc3 = createVirtualClock(100);
    vc3.setTimer('TLOG1', () => {}, 10);
    vc3.fireNext();
  } finally {
    console.error = originalError;
    console.log = originalLog;
  }
  assert.ok(stderrLines.length >= 2, 'DEBUG_TIMERS пишет start/fire в stderr');
  assert.equal(stdoutDuringDebug.length, 0, 'DEBUG_TIMERS не пишет в stdout');
  const debugRec = JSON.parse(String(stderrLines[0][0]));
  assert.equal(debugRec.event, 'start');
  assert.equal(debugRec.room, 'TLOG1');
} finally {
  console.log = originalLog;
  console.error = originalError;
  setTimerLogWriter(undefined);
  setClock(realClock);
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('TIMER LOG TEST PASSED');