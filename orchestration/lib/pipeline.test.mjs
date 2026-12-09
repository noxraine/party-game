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

// ---------- Креативный отдел ----------
{
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const art = await import('./art-check.mjs');
  const { matchesAny } = await import('./paths.mjs');
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'orchestration/roles.json'), 'utf8'));
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'orchestration/report.schema.json'), 'utf8'));
  const ART_ROLES = ['art-director', 'illustrator', 'vector-artist', 'ui-designer', 'motion-designer', 'visual-qa'];

  for (const r of ART_ROLES) {
    const rp = policy.roles[r];
    assert(rp && rp.active && Array.isArray(rp.write) && rp.write.length > 0, `creative role ${r}: present, active, has write whitelist`);
    assert(fs.existsSync(path.join(ROOT, '.qwen/agents', `${r}.md`)), `creative role ${r}: contract .qwen/agents/${r}.md exists`);
    assert(schema.properties.role.enum.includes(r), `creative role ${r}: allowed in report.schema.json`);
    const allWrite = [...rp.write, ...(rp.integrationWrite ?? [])];
    const forbidden = ['server/src/x.ts', 'server/games/x.ts', 'shared/src/types.ts', 'orchestration/run-worker.mjs', '.qwen/agents/x.md', 'package.json', 'client-host/src/App.tsx', 'client-player/src/App.tsx', 'client-host/src/index.css'];
    assert(!forbidden.some((f) => matchesAny(f, allWrite)), `creative role ${r}: cannot write game code, protocol, infra or client components`);
    assert(!rp.write.some((g) => g.startsWith('client-')), `creative role ${r}: client paths are only in integrationWrite (opt-in)`);
    for (const g of rp.integrationWrite ?? []) assert(/^client-(host|player)\/src\/(styles|tokens|motion)\/\*\*$/.test(g), `creative role ${r}: integrationWrite ${g} limited to styles|tokens|motion`);
  }

  // shell-guard: art-проверки разрешены, произвольный shell — нет
  const guard = (cmd) => {
    const r = spawnSync('node', [path.join(ROOT, 'orchestration/lib/shell-guard.mjs')], {
      input: JSON.stringify({ tool_name: 'run_shell_command', tool_input: { command: cmd }, cwd: ROOT }),
      env: { ...process.env, WORKER_SHELL_ALLOWED: '1', WORKER_REPO_ROOT: ROOT, WORKER_WRITE_GLOBS: '[]' }, encoding: 'utf8',
    });
    return JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
  };
  eq(guard('node orchestration/lib/check.mjs art:lint art:contrast'), 'allow', 'shell-guard allows art:lint art:contrast');
  eq(guard('node orchestration/lib/check.mjs art:vectorize'), 'allow', 'shell-guard allows art:vectorize');
  eq(guard('node orchestration/lib/check.mjs art:evil'), 'deny', 'shell-guard denies unknown art check');
  eq(guard('python3 orchestration/lib/art-vectorize.py a b c d'), 'deny', 'shell-guard denies direct python');
  eq(guard('node orchestration/lib/check.mjs art:lint; rm -rf x'), 'deny', 'shell-guard denies chained commands');

  // контраст / дальтонизм
  assert(Math.abs(art.contrastRatio('#000000', '#FFFFFF') - 21) < 1e-6, 'contrast black/white = 21');
  assert(art.contrastRatio('#FFFFFF', '#23A094') < 4.5, 'white on teal is unreadable (3.2) — bible rule');
  const pal = art.loadPalette(ROOT);
  const cr = art.checkContrast(pal);
  eq(cr.errors, [], 'palette.json passes art:contrast (text pairs, unique shapes, color-blind with shape fallback)');
  const bad = JSON.parse(JSON.stringify(pal));
  bad.players[4].shape = bad.players[1].shape;
  assert(art.checkContrast(bad).errors.length > 0, 'duplicate player shapes are rejected');
  const bad2 = JSON.parse(JSON.stringify(pal));
  bad2.textPairs.push({ fg: '#FFFFFF', bg: '#FFC900', min: 4.5, use: 'x' });
  assert(art.checkContrast(bad2).errors.length > 0, 'unreadable text pair is rejected');

  // темы (время суток)
  const themed = JSON.parse(JSON.stringify(pal));
  themed.themes = { night: { surface: '#1B1A3A', panel: '#FFF3DA', text: '#FFF3DA', outline: '#000000', rim: null, shadow: '#000000',
    sky: { stops: [{ at: 0, color: '#0F0E2A' }, { at: 60, color: '#201F55' }, { at: 100, color: '#6B3FA0' }] },
    textPairs: [{ fg: '#FFF3DA', bg: '#1B1A3A', min: 7, use: 'text' }],
    uiPairs: [{ a: '#000000', b: '#FFF3DA', min: 3, use: 'outline-vs-fill (card)' }, { a: '#FFF3DA', b: '#1B1A3A', min: 3, use: 'fill-vs-surface (card on night)' }] } };
  eq(art.checkContrast(themed).errors, [], 'good night theme (gradient sky, black outline) passes');
  const t2 = JSON.parse(JSON.stringify(themed)); t2.themes.night.sky.stops[1].at = 0;
  assert(art.checkContrast(t2).errors.some((x) => x.includes('sky.stops')), 'sky stops must be increasing');
  const t3 = JSON.parse(JSON.stringify(themed)); t3.themes.night.panel = '#2B2A5C'; t3.themes.night.uiPairs[1] = { a: '#2B2A5C', b: '#1B1A3A', min: 3, use: 'fill-vs-surface (card on night)' };
  assert(art.checkContrast(t3).errors.some((x) => x.includes('ui contrast')), 'dark card on dark surface fails the 3:1 rule');
  const t4 = JSON.parse(JSON.stringify(themed)); t4.themes.night.rim = '#FFF3DA';
  assert(art.checkContrast(t4).errors.some((x) => x.includes('rim is rejected')), 'cream rim is rejected');
  const t5 = JSON.parse(JSON.stringify(themed)); t5.themes.night.uiPairs = t5.themes.night.uiPairs.slice(0, 1);
  assert(art.checkContrast(t5).errors.some((x) => x.includes('fill-vs-surface')), 'missing fill-vs-surface pair fails');

  // брифы
  const goodPrompt = 'Hard neo-brutalist flat vector illustration: thick black outline on everything, hard black shadow offset down-right with ZERO blur, solid colors, no gradients. A teal pot full of coins. No text, no logos.';
  const brief = (over = {}) => ({ batch: 'b-01', items: [{ id: 'pot-1', kind: 'pot', aspect_ratio: '1:1', count: 2, model_hint: 'recraft-v3', prompt: goodPrompt, ...over }] });
  eq(art.lintBrief(brief(), 't'), [], 'good brief passes lint');
  assert(art.lintBrief(brief({ prompt: goodPrompt + ' Add a soft glow.' }), 't').some((x) => x.includes('glow')), 'brief with un-negated "glow" fails');
  const skyPrompt = goodPrompt.replace('no gradients', 'no gradients except the sky; the sky is a smooth gradient from purple to orange');
  eq(art.lintBrief(brief({ prompt: skyPrompt, kind: 'background', sky_gradient: true }), 't'), [], 'sky gradient brief passes');
  assert(art.lintBrief(brief({ prompt: skyPrompt, kind: 'background' }), 't').some((x) => x.includes('gradient')), 'sky gradient without the flag fails');
  assert(art.lintBrief(brief({ prompt: skyPrompt, kind: 'avatar', sky_gradient: true }), 't').some((x) => x.includes('sky_gradient')), 'sky_gradient only for background/scene');
  assert(art.lintBrief(brief({ prompt: goodPrompt.replace('no gradients', 'no gradients except the sky; the pot has a smooth gradient'), kind: 'background', sky_gradient: true }), 't').some((x) => x.includes('gradient')), 'non-sky gradient mention fails even with the flag');
  assert(art.lintBrief(brief({ model_hint: 'dalle' }), 't').some((x) => x.includes('model_hint')), 'brief with unknown model fails');
  assert(art.lintBrief(brief({ prompt: goodPrompt + ' In the Gumroad logo style.' }), 't').some((x) => x.includes('Gumroad')), 'brief requesting Gumroad logo fails');
  assert(art.lintBrief(brief({ refs: ['../secret.png'] }), 't').length > 0, 'brief refs outside assets/art fail');


  // UI mockups: gradient only for the sky, no blur/rim/opacity
  eq(art.lintUiCss('.sky{\n  background: linear-gradient(to bottom, #000, #fff);\n}\n.btn{ box-shadow: 4px 4px 0 0 #000; opacity:1; }', 'm.css'), [], 'sky gradient + hard shadow pass');
  assert(art.lintUiCss('.card{\n background: linear-gradient(#000,#fff);\n}', 'm.css').length > 0, 'UI gradient outside sky fails');
  assert(art.lintUiCss('.btn{ box-shadow: 4px 4px 8px #000; }', 'm.css').length > 0, 'blurred shadow fails');
  assert(art.lintUiCss('.x{ opacity: .5; }', 'm.css').length > 0, 'opacity<1 fails');
  assert(art.lintUiCss('.x{ border:3px solid var(--rim); }', 'm.css').length > 0, 'rim fails');
  eq(art.lintUiCss('/* rim отвергнут */', 'm.css'), [], 'rim rejected note passes');

  // SVG
  const goodSvg = '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10z" fill="#FFC900" stroke="#000000"/><path d="M1 1h2v2z" fill="#000000"/></svg>';
  eq(art.lintSvg(goodSvg, 'a.svg', pal), [], 'flat palette SVG passes');
  assert(art.lintSvg(goodSvg.replace('<path', '<linearGradient/><path'), 'a.svg', pal).length > 0, 'SVG gradient fails');
  assert(art.lintSvg(goodSvg.replace('<path', '<linearGradient id="body"><stop stop-color="#FFC900"/></linearGradient><path'), 'a.svg', pal).length > 0, 'non-sky gradient fails');
  eq(art.lintSvg(goodSvg.replace('<path', '<linearGradient id="sky-main"><stop stop-color="#FFC900"/><stop stop-color="#000000"/></linearGradient><path'), 'a.svg', pal), [], 'sky gradient (id sky-*) passes');
  assert(art.lintSvg(goodSvg.replace('<path', '<linearGradient id="sky-main"/><path fill="url(#body)"/><path'), 'a.svg', pal).some((x) => x.includes('url(#body)')), 'fill url to non-sky gradient fails');
  assert(art.lintSvg(goodSvg.replace('#FFC900', '#123456'), 'a.svg', pal).length > 0, 'SVG color outside palette fails');
  assert(art.lintSvg(goodSvg.replace('fill="#FFC900"', 'fill="#FFC900" opacity="0.5"'), 'a.svg', pal).length > 0, 'SVG opacity < 1 fails');

  // манифест генерации
  const mf = { entries: [{ file: 'x.png', brief: 'b-01', item: 'pot-1', model: 'recraft-v3', prompt: 'p', seed: null, cost_usd: 0.04, created_at: '2026-12-07', status: 'accepted' }] };
  assert(art.lintManifest(mf, 'assets/art/raw/b-01/manifest.json', ROOT).length > 0, 'manifest: accepted without approved/review fails; missing file fails');
  assert(art.lintManifest({ entries: [{ ...mf.entries[0], cost_usd: 'free' }] }, 'assets/art/raw/b-01/manifest.json', ROOT).some((x) => x.includes('cost_usd')), 'manifest: cost_usd must be a number');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
