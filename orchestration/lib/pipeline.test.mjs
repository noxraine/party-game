#!/usr/bin/env node
// Самотест пайплайна воркеров: коды выхода, flaky-pass, hard-fail, protocol gate.
// Запуск: node orchestration/lib/pipeline.test.mjs
import { runChecks, formatCheckLog } from './check.mjs';
import {
  EXIT,
  SUCCESS_EXITS,
  isSuccessExit,
  evaluateChecks,
  decideFinish,
} from './outcome.mjs';

const CRIT_RE = '^(\\[[^\\]]+\\] )?(DESYNC|PRIVACY_VIOLATION):';
let failed = 0;
let passed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`ok: ${msg}`);
  } else {
    failed++;
    console.error(`FAIL: ${msg}`);
  }
}

function eq(actual, expected, msg) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  assert(ok, ok ? msg : `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

function fakeResolve(name) {
  return { server: !name.startsWith('serial:'), cmd: [name] };
}

function scriptedRunOne(script) {
  const attempts = Object.create(null);
  return async (name) => {
    const n = (attempts[name] = (attempts[name] ?? 0) + 1);
    const step = script[name]?.[n - 1] ?? script[name]?.at(-1);
    if (!step) throw new Error(`no script for ${name} attempt ${n}`);
    return { name, ms: n, ok: step.ok, out: step.out };
  };
}

// ---------- EXIT constants (must match README) ----------
eq(EXIT, {
  done: 0,
  protocol: 10,
  blocked: 20,
  correctable: 30,
  transient: 40,
  critical: 50,
  usage: 2,
  precondition: 3,
}, 'EXIT map is stable');
assert(isSuccessExit(0) && isSuccessExit(10), '0 and 10 are success exits');
assert(!SUCCESS_EXITS.some((c) => [20, 30, 40, 50, 2, 3].includes(c)), 'non-success codes are not in SUCCESS_EXITS');
assert(!isSuccessExit(30) && !isSuccessExit(50) && !isSuccessExit(1), '30/50/1 are not success');

// ---------- runChecks: isolated retry ----------
const passResults = await runChecks(['serial:typecheck', 'smoke'], {
  resolve: fakeResolve,
  runOne: scriptedRunOne({
    'serial:typecheck': [{ ok: true, out: 'types ok' }],
    smoke: [{ ok: true, out: 'smoke ok' }],
  }),
});
assert(passResults.every((r) => r.ok && !r.flaky), 'runChecks clean pass: all ok, none flaky');

const flakyResults = await runChecks(['serial:typecheck', 'smoke'], {
  resolve: fakeResolve,
  runOne: scriptedRunOne({
    'serial:typecheck': [{ ok: true, out: 'types ok' }],
    smoke: [
      { ok: false, out: 'DESYNC: first flake under load\nFAIL' },
      { ok: true, out: 'smoke ok on retry' },
    ],
  }),
});
const smoke = flakyResults.find((r) => r.name === 'smoke');
assert(smoke.ok && smoke.flaky, 'runChecks flaky-pass: ok=true, flaky=true');
eq(smoke.out, 'smoke ok on retry', 'flaky-pass out is the successful retry, not the first failure');
eq(smoke.firstOut, 'DESYNC: first flake under load\nFAIL', 'flaky-pass firstOut keeps the first attempt');
assert(!formatCheckLog(smoke).includes('=== smoke PASS\n') && formatCheckLog(smoke).includes('PASS (flaky)'), 'log header marks flaky pass');
assert(formatCheckLog(smoke).includes('retry (passed)'), 'log includes retry section');

const hardResults = await runChecks(['smoke'], {
  resolve: fakeResolve,
  runOne: scriptedRunOne({
    smoke: [
      { ok: false, out: 'first fail' },
      { ok: false, out: 'second fail' },
    ],
  }),
});
assert(hardResults.length === 1 && !hardResults[0].ok && !hardResults[0].flaky, 'runChecks hard-fail: ok=false, not flaky');
eq(hardResults[0].out, 'second fail', 'hard-fail out is the last attempt');
eq(hardResults[0].firstOut, 'first fail', 'hard-fail firstOut is the first attempt');

const noRetryResults = await runChecks(['smoke'], {
  resolve: fakeResolve,
  noRetry: true,
  runOne: scriptedRunOne({
    smoke: [
      { ok: false, out: 'first fail' },
      { ok: true, out: 'would pass' },
    ],
  }),
});
assert(!noRetryResults[0].ok && noRetryResults[0].firstOut == null, 'CHECK_NO_RETRY / noRetry skips isolated retry');

const serialFailResults = await runChecks(['serial:typecheck'], {
  resolve: fakeResolve,
  runOne: scriptedRunOne({
    'serial:typecheck': [
      { ok: false, out: 'type error' },
      { ok: true, out: 'would pass' },
    ],
  }),
});
assert(!serialFailResults[0].ok && serialFailResults[0].firstOut == null, 'serial checks are not retried (typecheck/build)');

// ---------- evaluateChecks + decideFinish: the four required cases ----------

// 1) pass
{
  const ev = evaluateChecks(passResults, { criticalOutputRe: CRIT_RE });
  assert(!ev.feedback.length && !ev.critical.length && !ev.flaky.length, 'pass: no feedback, no critical, no flaky');
  const d = decideFinish({ report: { status: 'done' }, feedback: ev.feedback, files: ['server/src/a.ts'] });
  eq([d.continue, d.outcome, d.exit_code], [false, 'done', EXIT.done], 'pass → exit 0 done');
  assert(isSuccessExit(d.exit_code), 'pass is a success exit');
}

// 2) flaky-pass: must NOT be classified as failed/correctable
{
  const ev = evaluateChecks(flakyResults, { criticalOutputRe: CRIT_RE });
  assert(!ev.feedback.length, 'flaky-pass: no correctable feedback (worker must not retry)');
  assert(!ev.critical.length, 'flaky-pass: DESYNC in first attempt only is not critical');
  eq(ev.flaky, ['smoke'], 'flaky-pass: flaky_checks lists the check');
  assert(ev.warnings.some((w) => w.includes('DESYNC')), 'flaky-pass: warning about first-attempt critical marker');
  const d = decideFinish({
    report: { status: 'done' },
    feedback: ev.feedback,
    warnings: ev.warnings,
    flaky: ev.flaky,
    files: ['server/src/a.ts'],
  });
  eq([d.continue, d.outcome, d.exit_code], [false, 'done', EXIT.done], 'flaky-pass → exit 0 done, not 30');
  eq(d.extra.flaky_checks, ['smoke'], 'flaky-pass is recorded on the successful summary');
  assert(isSuccessExit(d.exit_code), 'flaky-pass is a success exit');
}

// 3) hard-fail: must still fail (correctable feedback → worker iteration)
{
  const ev = evaluateChecks(hardResults, { criticalOutputRe: CRIT_RE });
  assert(ev.feedback.length === 1 && ev.feedback[0].startsWith('check smoke FAILED:'), 'hard-fail: correctable feedback');
  assert(!ev.critical.length && !ev.flaky.length, 'hard-fail without markers: not critical, not flaky');
  const d = decideFinish({ report: { status: 'done' }, feedback: ev.feedback });
  assert(d.continue === true, 'hard-fail → continue (correctable iteration), not success');
  assert(d.outcome == null && d.exit_code == null, 'hard-fail does not emit a success/protocol exit');
}

// 4) protocol gate: exit 10, success, no worker retry — also with flaky-pass
{
  const ev = evaluateChecks(flakyResults, { criticalOutputRe: CRIT_RE });
  const d = decideFinish({
    report: { status: 'done' },
    feedback: ev.feedback,
    protocolGate: true,
    protocolFiles: ['shared/src/protocol.ts'],
    files: ['shared/src/protocol.ts', 'server/src/a.ts'],
    warnings: ev.warnings,
    flaky: ev.flaky,
  });
  eq([d.continue, d.outcome, d.exit_code], [false, 'done_protocol_gate', EXIT.protocol], 'protocol gate → exit 10');
  assert(isSuccessExit(d.exit_code), 'exit 10 is success, not a reason to retry the worker');
  eq(d.extra.protocol_files, ['shared/src/protocol.ts'], 'protocol files are on the summary');
  eq(d.extra.flaky_checks, ['smoke'], 'protocol gate + flaky-pass still records flaky_checks');
}

// protocol gate is not applied when checks failed
{
  const ev = evaluateChecks(hardResults, { criticalOutputRe: CRIT_RE });
  const d = decideFinish({
    report: { status: 'done' },
    feedback: ev.feedback,
    protocolGate: true,
    protocolFiles: ['shared/src/protocol.ts'],
  });
  assert(d.continue === true && d.exit_code == null, 'hard-fail wins over protocol gate: no exit 10 until checks pass');
}

// ---------- critical markers (decisive output only) ----------
{
  const desyncFail = await runChecks(['smoke'], {
    resolve: fakeResolve,
    runOne: scriptedRunOne({
      smoke: [
        { ok: false, out: 'DESYNC: hash mismatch' },
        { ok: false, out: 'DESYNC: hash mismatch again' },
      ],
    }),
  });
  const ev = evaluateChecks(desyncFail, { criticalOutputRe: CRIT_RE });
  assert(ev.critical.length === 1 && ev.critical[0].category === 'desync', 'hard-fail with DESYNC → critical');
  assert(!ev.feedback.length, 'critical short-circuits correctable feedback');
}

{
  const privacyRetry = await runChecks(['smoke'], {
    resolve: fakeResolve,
    runOne: scriptedRunOne({
      smoke: [
        { ok: false, out: 'plain fail' },
        { ok: false, out: 'PRIVACY_VIOLATION: leaked word' },
      ],
    }),
  });
  const ev = evaluateChecks(privacyRetry, { criticalOutputRe: CRIT_RE });
  assert(ev.critical.length === 1 && ev.critical[0].category === 'privacy', 'hard-fail with PRIVACY on retry → critical');
}

// ---------- blocked / investigation (regression of existing rules) ----------
{
  const d = decideFinish({ report: { status: 'blocked', summary: 'needs frontend' }, feedback: [] });
  eq([d.continue, d.outcome, d.exit_code], [false, 'blocked', EXIT.blocked], 'blocked → exit 20');
  assert(!isSuccessExit(d.exit_code), 'blocked is not a success exit');
}

{
  const ev = evaluateChecks(
    [{ name: 'tests/bug.ts', ok: true, ms: 1, out: 'pass' }],
    { expectFail: ['tests/bug.ts'], verdict: 'confirmed', criticalOutputRe: CRIT_RE },
  );
  assert(ev.feedback.some((f) => f.includes('PASSES')), 'confirmed + passing repro test is correctable');
}

{
  const ev = evaluateChecks(
    [{ name: 'tests/bug.ts', ok: false, ms: 1, out: 'reproduced' }],
    { expectFail: ['tests/bug.ts'], verdict: 'confirmed', criticalOutputRe: CRIT_RE },
  );
  assert(ev.repro_confirmed && !ev.feedback.length, 'confirmed + failing repro test is accepted');
}

{
  const ev = evaluateChecks(passResults, {
    expectFail: ['tests/bug.ts'],
    verdict: 'maybe',
    criticalOutputRe: CRIT_RE,
  });
  assert(ev.feedback.some((f) => f.includes('verdict must be')), 'investigation without a valid verdict is correctable');
}

{
  const d = decideFinish({ report: null, feedback: [] });
  assert(d.continue === true, 'missing report → continue (correctable)');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
