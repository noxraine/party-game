#!/usr/bin/env node
// run-worker.mjs — запуск одного Qwen-воркера по контракту с детерминированными проверками.
//
//   node orchestration/run-worker.mjs <role> <task.md> [--dry-run] [--skip-checks]
//
// Шаги: контракт (.qwen/agents/<role>.md) + политика (orchestration/roles.json) + задача
// → qwen headless с нативными лимитами (tools allowlist, Edit(path) allow-правила,
// PreToolUse-хук, max turns / wall time / tool calls, --json-schema) → валидация отчёта
// → git-диф против белого списка, protocol gate, запрещённые пути, баланс, секреты
// → typecheck / build / smoke → классификация сбоя → retry / итерация / эскалация.
//
// Exit codes (см. orchestration/README.md):
//   0  done, все проверки прошли           10 done, но сработал protocol gate (нужно ревью Grok)
//   20 воркер вернул blocked               30 correctable-сбои не устранены за maxIterations
//   40 transient-сбои исчерпали ретраи     50 critical — стоп, карточка в orchestration/escalations/
//   2  ошибка использования/конфига         3  предусловие (грязное дерево, ветка main, роль неактивна)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validate } from './lib/validate.mjs';
import { matchesAny } from './lib/paths.mjs';
import { runChecks } from './lib/check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORCH = path.join(ROOT, 'orchestration');
const EXIT = { done: 0, protocol: 10, blocked: 20, correctable: 30, transient: 40, critical: 50, usage: 2, precondition: 3 };
const QWEN = process.env.QWEN_BIN || 'qwen';

// ---------- утилиты ----------
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
const now = () => new Date().toISOString();
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tail = (s, n = 4000) => (s.length > n ? '…' + s.slice(-n) : s);

// Мини-YAML для фронтматтера: scalar, [a, b], и списки "- x".
export function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  let listKey = null;
  for (const raw of m[1].split('\n')) {
    const line = raw.replace(/\s+#.*$/, '');
    if (!line.trim()) continue;
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) { meta[listKey].push(scalar(item[1])); continue; }
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    const [, k, v] = kv;
    if (v === '') { meta[k] = []; listKey = k; continue; }
    listKey = null;
    if (v.startsWith('[') && v.endsWith(']')) meta[k] = v.slice(1, -1).split(',').map((x) => scalar(x.trim())).filter((x) => x !== '');
    else meta[k] = scalar(v);
  }
  return { meta, body: m[2] };
}
function scalar(v) {
  const s = v.trim().replace(/^["'](.*)["']$/, '$1');
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return Number(s);
  return s;
}

function changedFiles(base) {
  const tracked = git('diff', '--name-only', base).split('\n').filter(Boolean);
  const untracked = git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean);
  return [...new Set([...tracked, ...untracked])].sort();
}

function revertFiles(base, files) {
  for (const f of files) {
    let existsInBase = true;
    try { git('cat-file', '-e', `${base}:${f}`); } catch { existsInBase = false; }
    if (existsInBase) git('checkout', base, '--', f);
    else fs.rmSync(path.join(ROOT, f), { force: true });
  }
}

// ---------- запуск qwen ----------
function runQwen({ args, env, timeoutMs, runDir, n }) {
  // stdout/stderr пишем прямо в файлы, а не в pipe: на 0.29.1 при выходе qwen большой
  // JSON-вывод в pipe обрезался (~146 KB из сотен), и отчёт терялся.
  const outPath = path.join(runDir, `qwen-${n}.json`);
  const errPath = path.join(runDir, `qwen-${n}.stderr`);
  const outFd = fs.openSync(outPath, 'w');
  const errFd = fs.openSync(errPath, 'w');
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(QWEN, args, { cwd: ROOT, env, stdio: ['ignore', outFd, errFd] });
    let killed = false;
    const t = setTimeout(() => { killed = true; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 5000); }, timeoutMs);
    const done = (code, signal) => {
      clearTimeout(t);
      fs.closeSync(outFd);
      fs.closeSync(errFd);
      const out = fs.readFileSync(outPath, 'utf8');
      const err = fs.readFileSync(errPath, 'utf8');
      resolve({ code: code ?? (signal ? 128 : 1), signal, killed, out, err, ms: Date.now() - started });
    };
    child.on('close', done);
    child.on('error', (e) => { fs.appendFileSync(errPath, String(e)); });
  });
}

function parseQwenOutput(out) {
  try {
    const arr = JSON.parse(out);
    const result = Array.isArray(arr) ? [...arr].reverse().find((x) => x?.type === 'result') : null;
    return { result, events: arr };
  } catch {
    return { result: null, events: null };
  }
}

const TRANSIENT_RE = /(\b429\b|rate.?limit|quota|\b50[0-9]\b|\b529\b|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|fetch failed|network|timed? ?out|overloaded|capacity|server_error)/i;

// Классификация исхода запуска qwen (до проверок репо).
function classifyQwen(r, parsed) {
  const res = parsed.result;
  const text = `${r.err}\n${res?.result ?? ''}\n${res?.error ?? ''}`;
  if (r.killed) return { cls: 'transient', reason: 'wrapper watchdog killed qwen (wall-clock timeout)' };
  if (r.code === 0 && res && !res.is_error && res.structured_result) return { cls: 'ok' };
  if (r.code === 0 && !res) return { cls: 'transient', reason: 'qwen exited 0 but stdout has no parsable result event (truncated output?)' };
  if (r.code === 55) {
    if (/wall/i.test(text)) return { cls: 'transient', reason: 'native --max-wall-time exceeded' };
    return { cls: 'correctable', reason: 'native --max-tool-calls budget exceeded: work in fewer, more targeted tool calls' };
  }
  if (r.code === 53) return { cls: 'correctable', reason: 'native --max-session-turns reached before structured_output: be focused, finish with structured_output' };
  if (r.code === 130 || r.signal) return { cls: 'transient', reason: `qwen interrupted (${r.signal ?? r.code})` };
  if (TRANSIENT_RE.test(text)) return { cls: 'transient', reason: `qwen/API error: ${tail(text.trim(), 400)}` };
  if (r.code === 1 && /structured_output|plain text/i.test(text)) return { cls: 'correctable', reason: 'model ended with plain text instead of calling structured_output' };
  return { cls: 'transient', reason: `unknown qwen failure exit=${r.code}: ${tail(text.trim(), 400)}` };
}

// ---------- детерминированные проверки репо ----------
function repoChecks({ base, files, policy, task, role, report }) {
  const g = policy.global;
  const critical = [];
  const correctable = [];
  const warnings = [];
  const writeGlobs = effectiveWrite(policy, task, role);
  const toRevert = [];

  for (const f of files) {
    if (matchesAny(f, g.secretPaths) && !matchesAny(f, g.secretPathExceptions)) critical.push({ category: 'secrets', reason: `secret-like file created/changed: ${f}` });
    else if (matchesAny(f, g.guardrailPaths)) critical.push({ category: 'scope', reason: `worker changed pipeline guardrail file: ${f}` });
    else if (matchesAny(f, g.balancePaths) && !task.allow_balance) critical.push({ category: 'balance', reason: `balance file changed without allow_balance: ${f}` });
    else if (!matchesAny(f, writeGlobs)) {
      toRevert.push(f);
      correctable.push(`file outside write whitelist was changed and has been REVERTED by the orchestrator: ${f}. Allowed: ${writeGlobs.join(', ')}. If the task cannot be done without it, return status "blocked".`);
    }
  }

  // Секреты в содержимом диффа.
  const diff = git('diff', base, '-U0');
  const untrackedNew = git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean);
  let added = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n');
  for (const f of untrackedNew) {
    try { added += '\n' + fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch {}
  }
  if (new RegExp(g.secretContentRe).test(added)) critical.push({ category: 'secrets', reason: 'diff contains a secret-like token (pattern match)' });

  // Константы баланса в server/games/**: изменение/удаление UPPER_CASE-константы без разрешения — critical.
  const balFiles = files.filter((f) => matchesAny(f, g.balanceConstantPaths));
  if (balFiles.length) {
    const re = new RegExp(g.balanceConstantRe);
    const lines = (() => { try { return git('diff', base, '-U0', '--', ...balFiles).split('\n'); } catch { return []; } })();
    const name = (l) => l.match(/const\s+([A-Z][A-Z0-9_]*)/)?.[1];
    const minus = new Map(), plus = new Map();
    for (const l of lines) if (re.test(l)) (l[0] === '-' ? minus : plus).set(name(l), l.slice(1).trim());
    for (const [k, v] of minus) {
      if (!plus.has(k)) { if (!task.allow_balance) critical.push({ category: 'balance', reason: `balance/rule constant removed without allow_balance: ${k}` }); }
      else if (plus.get(k) !== v && !task.allow_balance) critical.push({ category: 'balance', reason: `balance/rule constant changed without allow_balance: ${v}  →  ${plus.get(k)}` });
    }
    for (const k of plus.keys()) if (!minus.has(k)) warnings.push(`new UPPER_CASE constant added in server/games: ${k} (review: is it a rule/balance number?)`);
  }

  // Protocol gate.
  const protocolFiles = files.filter((f) => matchesAny(f, g.protocolPaths));
  const protocolGate = protocolFiles.length > 0 && task.allow_shared === true;

  // Сверка отчёта с фактом.
  if (report) {
    const claimed = new Set(report.files_changed.map((f) => path.relative(ROOT, path.resolve(ROOT, f)).split(path.sep).join('/')));
    const actual = files.filter((f) => !toRevert.includes(f));
    const missing = actual.filter((f) => !claimed.has(f));
    const phantom = [...claimed].filter((f) => !actual.includes(f) && !toRevert.includes(f));
    if (missing.length) correctable.push(`report.files_changed is missing files that actually changed: ${missing.join(', ')}`);
    if (phantom.length) correctable.push(`report.files_changed lists files that did not change: ${phantom.join(', ')}`);
    if (report.protocol_changed !== protocolFiles.length > 0) correctable.push(`report.protocol_changed=${report.protocol_changed}, but shared/src changes = ${protocolFiles.length > 0}`);
    if (report.role !== role) correctable.push(`report.role must be "${role}"`);
  }
  return { critical, correctable, warnings, toRevert, protocolGate, protocolFiles };
}

function effectiveWrite(policy, task, role) {
  const roleWrite = policy.roles[role].write;
  let w = Array.isArray(task.allowed_paths) && task.allowed_paths.length ? task.allowed_paths : roleWrite;
  if (task.allow_shared === true) w = [...w, ...policy.global.protocolPaths];
  return w;
}

function writeEscalation({ role, taskFile, runDir, base, files, items, report }) {
  const dir = path.join(ORCH, 'escalations');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${stamp()}-${role}.json`);
  const card = {
    created_at: now(),
    role,
    task: path.relative(ROOT, taskFile),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    base,
    category: items[0]?.category ?? 'other',
    reasons: items.map((i) => `${i.category}: ${i.reason}`),
    worker_escalation: report?.escalation ?? null,
    files_changed: files,
    run_dir: path.relative(ROOT, runDir),
    state: 'working tree left as-is for inspection; nothing committed',
    decision_needed: report?.escalation?.decision_needed ?? 'Решить: откатить изменения, дать разрешение (allow_balance / allow_shared) или переформулировать задачу.',
  };
  fs.writeFileSync(file, JSON.stringify(card, null, 2));
  return path.relative(ROOT, file);
}

// ---------- main ----------
async function main() {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const [role, taskArg] = argv.filter((a) => !a.startsWith('--'));
  if (!role || !taskArg) {
    console.error('usage: node orchestration/run-worker.mjs <role> <task.md> [--dry-run] [--skip-checks]');
    return EXIT.usage;
  }
  const policy = JSON.parse(fs.readFileSync(path.join(ORCH, 'roles.json'), 'utf8'));
  const rp = policy.roles[role];
  if (!rp) { console.error(`unknown role ${role}`); return EXIT.usage; }
  if (!rp.active) { console.error(`role ${role} is inactive (orchestration/roles.json)`); return EXIT.precondition; }
  const contractPath = path.join(ROOT, '.qwen/agents', `${role}.md`);
  const contract = parseFrontmatter(fs.readFileSync(contractPath, 'utf8'));
  const taskFile = path.resolve(taskArg);
  const taskDoc = parseFrontmatter(fs.readFileSync(taskFile, 'utf8'));
  const task = taskDoc.meta;
  if (task.role && task.role !== role) { console.error(`task is for role ${task.role}, not ${role}`); return EXIT.usage; }
  if (Array.isArray(task.allowed_paths)) {
    const bad = task.allowed_paths.filter((p) => !rp.write.some((w) => p === w || matchesAny(p.replace(/\*+.*$/, 'x'), [w])));
    if (bad.length) { console.error(`task allowed_paths outside role whitelist: ${bad.join(', ')}`); return EXIT.usage; }
  }

  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch === 'main' || branch === 'master') { console.error('refusing to run on main'); return EXIT.precondition; }
  if (git('status', '--porcelain') && !flags.has('--dry-run')) { console.error('working tree is dirty; commit or stash first'); return EXIT.precondition; }
  const base = git('rev-parse', 'HEAD');

  const taskId = task.id || path.basename(taskFile, '.md');
  const runDir = path.join(ORCH, 'runs', `${stamp()}-${role}-${taskId}`);
  fs.mkdirSync(runDir, { recursive: true });
  const log = (...a) => {
    const line = `[${now()}] ${a.join(' ')}`;
    console.error(line);
    fs.appendFileSync(path.join(runDir, 'run.log'), line + '\n');
  };

  // Хук и его зависимости копируются вне репо, чтобы воркер не мог их подменить во время запуска.
  const guardDir = path.join(runDir, 'guard');
  fs.mkdirSync(guardDir, { recursive: true });
  for (const f of ['shell-guard.mjs', 'paths.mjs']) fs.copyFileSync(path.join(ORCH, 'lib', f), path.join(guardDir, f));
  const writeGlobs = effectiveWrite(policy, task, role);
  const settingsPath = path.join(runDir, 'system-settings.json');
  fs.writeFileSync(settingsPath, JSON.stringify({
    // Авто-память Qwen выключена: она подтягивала заметки из прошлых интерактивных сессий
    // (например, «смоуки не запускай»), что противоречит контракту. Память — только в репо.
    memory: { enableManagedAutoMemory: false, enableManagedAutoDream: false, enableAutoSkill: false },
    hooks: {
      PreToolUse: [{
        matcher: 'run_shell_command|write_file|edit|notebook_edit',
        hooks: [{
          type: 'command',
          name: 'worker-guard',
          command: `node "${path.join(guardDir, 'shell-guard.mjs')}"`,
          timeout: 10,
          env: {
            WORKER_WRITE_GLOBS: JSON.stringify(writeGlobs),
            WORKER_SHELL_ALLOWED: rp.shell ? '1' : '0',
            WORKER_REPO_ROOT: ROOT,
            WORKER_GUARD_LOG: path.join(runDir, 'guard.jsonl'),
          },
        }],
      }],
    },
  }, null, 2));

  const tools = (contract.meta.tools ?? []).filter((t) => rp.shell || t !== 'run_shell_command');
  const allowRules = writeGlobs.map((gl) => `Edit(/${gl})`);
  if (rp.shell) allowRules.push('Bash(node orchestration/lib/check.mjs *)', 'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(git show*)');
  // Задача может поднять бюджет для крупной работы, но не больше чем вдвое от роли.
  const cap = (v, base, k = 2) => (v == null ? base : Math.min(Number(v), base * k));
  const maxTurns = cap(task.max_turns, Number(contract.meta.maxTurns) || 30);
  rp.maxToolCalls = cap(task.max_tool_calls, rp.maxToolCalls);
  if (task.max_wall_time) rp.maxWallTime = `${Math.min(parseDuration(task.max_wall_time), parseDuration(rp.maxWallTime) * 2) / 1000}s`;
  const checks = [...new Set([...(rp.checks ?? []), ...(Array.isArray(task.checks) ? task.checks : [])])];

  const sharedRules = fs.readFileSync(path.join(ORCH, 'shared-rules.md'), 'utf8');
  const runtimeBlock = (iter) => [
    '## Рантайм-блок этого запуска (выставлен оркестратором)',
    `- Роль: ${role}`,
    `- Белый список записи: ${writeGlobs.join(', ')}`,
    `- allow_shared: ${task.allow_shared === true}; allow_balance: ${task.allow_balance === true}`,
    `- Обязательные проверки, которые прогонит оркестратор после тебя: ${checks.join(', ') || 'нет'}`,
    `- Лимиты: ${maxTurns} turns, ${rp.maxWallTime} wall-time, ${rp.maxToolCalls} tool calls. Итерация ${iter} из ${policy.global.maxIterations}.`,
    `- Схема отчёта: orchestration/report.schema.json (вызов structured_output).`,
  ].join('\n');

  const schema = JSON.parse(fs.readFileSync(path.join(ORCH, 'report.schema.json'), 'utf8'));
  const summary = { role, task: path.relative(ROOT, taskFile), branch, base, started_at: now(), iterations: [], outcome: null };
  const finish = (outcome, code, extra = {}) => {
    Object.assign(summary, { outcome, exit_code: code, finished_at: now(), ...extra });
    fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify({ outcome, exit_code: code, run_dir: path.relative(ROOT, runDir), ...extra }, null, 2));
    return code;
  };

  let feedback = [];
  let prevCompaction = null;
  let transientLeft = policy.global.maxTransientRetries;
  let iter = 1;
  while (iter <= policy.global.maxIterations) {
    const changedNow = changedFiles(base);
    const prompt = [
      `# Задача (${path.relative(ROOT, taskFile)})`,
      taskDoc.body.trim(),
      prevCompaction ? `\n## Резюме предыдущей итерации (compaction)\n${JSON.stringify(prevCompaction, null, 2)}` : '',
      changedNow.length ? `\n## Текущие незакоммиченные изменения в дереве\n${git('diff', '--stat', base)}\nНовые файлы: ${git('ls-files', '--others', '--exclude-standard') || 'нет'}` : '',
      feedback.length ? `\n## Обратная связь валидатора (исправь именно это)\n${feedback.map((f) => `- ${f}`).join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
    const system = `${sharedRules}\n\n# Контракт роли\n${contract.body.trim()}\n\n${runtimeBlock(iter)}`;
    fs.writeFileSync(path.join(runDir, `prompt-${iter}.md`), `<!-- system (appended) -->\n${system}\n\n<!-- user -->\n${prompt}`);

    const args = [
      prompt,
      '--approval-mode', 'default',
      '--core-tools', ...tools,
      '--exclude-tools', ...policy.global.excludeTools,
      '--allowed-tools', ...allowRules,
      '--max-session-turns', String(maxTurns),
      '--max-wall-time', rp.maxWallTime,
      '--max-tool-calls', String(rp.maxToolCalls),
      '--max-subagent-depth', '1',
      '--json-schema', `@${path.join(ORCH, 'report.schema.json')}`,
      '--output-format', 'json',
      '--chat-recording', 'false',
      '--append-system-prompt', system,
    ];
    if (flags.has('--dry-run')) {
      fs.writeFileSync(path.join(runDir, 'qwen-args.json'), JSON.stringify(args.slice(1), null, 2));
      return finish('dry_run', 0, { args: args.slice(1).filter((a) => a !== system) });
    }
    const wallMs = parseDuration(rp.maxWallTime) + 120_000;
    log(`iteration ${iter}: qwen start (role=${role})`);
    const r = await runQwen({ args, env: { ...process.env, QWEN_CODE_SYSTEM_SETTINGS_PATH: settingsPath }, timeoutMs: wallMs, runDir, n: iter });
    const parsed = parseQwenOutput(r.out);
    const res = parsed.result;
    const it = { n: iter, qwen_ms: r.ms, qwen_exit: r.code, turns: res?.num_turns ?? null, usage: res?.usage ?? null, permission_denials: res?.permission_denials ?? [], tools_used: res?.stats?.tools?.byName ? Object.keys(res.stats.tools.byName) : [] };
    summary.iterations.push(it);
    const cq = classifyQwen(r, parsed);
    it.qwen_class = cq.cls;
    log(`iteration ${iter}: qwen exit=${r.code} ${Math.round(r.ms / 1000)}s class=${cq.cls}${cq.reason ? ' — ' + cq.reason : ''}`);

    // Инструменты вне allowlist роли (пост-фактум, по нативной статистике) — critical.
    const extraTools = it.tools_used.filter((t) => t !== 'structured_output' && !tools.includes(t));
    if (extraTools.length) {
      const items = [{ category: 'scope', reason: `worker used tools outside role allowlist: ${extraTools.join(', ')}` }];
      const card = writeEscalation({ role, taskFile, runDir, base, files: changedFiles(base), items, report: null });
      return finish('critical', EXIT.critical, { escalation: card, reasons: items });
    }

    if (cq.cls === 'transient') {
      if (transientLeft <= 0) return finish('transient_exhausted', EXIT.transient, { reason: cq.reason });
      const backoff = policy.global.transientBackoffSec[policy.global.maxTransientRetries - transientLeft] ?? 60;
      transientLeft--;
      it.result = `transient: ${cq.reason}; retry in ${backoff}s`;
      log(it.result);
      await sleep(backoff * 1000);
      continue; // транзиентный повтор не тратит итерацию правок
    }

    let report = null;
    feedback = [];
    if (cq.cls === 'correctable') feedback.push(cq.reason);
    else {
      report = res.structured_result;
      fs.writeFileSync(path.join(runDir, `report-${iter}.json`), JSON.stringify(report, null, 2));
      const errs = validate(schema, report);
      if (errs.length) { feedback.push(`report does not match orchestration/report.schema.json: ${errs.join('; ')}`); report = null; }
      else prevCompaction = report.compaction;
    }
    if (it.permission_denials.length) {
      const d = it.permission_denials.map((x) => `${x.tool_name}(${x.tool_input?.file_path ?? x.tool_input?.command ?? ''})`).join(', ');
      it.denials_note = d; // отказ политики — не ошибка воркера; в фидбек идёт только вместе с другими проблемами
    }

    const files = changedFiles(base);
    const rc = repoChecks({ base, files, policy, task, role, report });
    it.files = files;
    it.warnings = rc.warnings;
    const workerEsc = report && report.status === 'escalate';
    if (rc.critical.length || workerEsc) {
      const items = [...rc.critical];
      if (workerEsc) items.push({ category: report.escalation?.category ?? 'other', reason: `worker escalated: ${report.escalation?.reason ?? report.summary}` });
      const card = writeEscalation({ role, taskFile, runDir, base, files, items, report });
      log(`CRITICAL → escalation ${card}`);
      return finish('critical', EXIT.critical, { escalation: card, reasons: items, report });
    }
    if (rc.toRevert.length) { revertFiles(base, rc.toRevert); log(`reverted out-of-whitelist files: ${rc.toRevert.join(', ')}`); }
    feedback.push(...rc.correctable);

    if (report && report.status === 'blocked' && !rc.correctable.length) {
      return finish('blocked', EXIT.blocked, { report });
    }

    // Проверки сборки/тестов (только если нет ошибок отчёта — экономим минуты).
    if (report && !feedback.length && !flags.has('--skip-checks')) {
      log(`iteration ${iter}: checks ${checks.join(', ')}`);
      const t0 = Date.now();
      const results = await runChecks(checks, { quiet: true });
      it.checks_ms = Date.now() - t0;
      it.checks = results.map((x) => ({ name: x.name, ok: x.ok, ms: x.ms, ...(x.flaky ? { flaky: true } : {}) }));
      fs.writeFileSync(path.join(runDir, `checks-${iter}.log`), results.map((x) => `=== ${x.name} ${x.ok ? 'PASS' : 'FAIL'} ${x.ms}ms\n${x.out}`).join('\n\n'));
      const critRe = new RegExp(policy.global.criticalOutputRe, 'm');
      const crit = results.filter((x) => critRe.test(x.out));
      if (crit.length) {
        const items = crit.map((x) => ({ category: /DESYNC/.test(x.out.match(critRe)[0]) ? 'desync' : 'privacy', reason: `${x.name}: ${x.out.split('\n').find((l) => critRe.test(l))}` }));
        const card = writeEscalation({ role, taskFile, runDir, base, files, items, report });
        log(`CRITICAL marker in checks → escalation ${card}`);
        return finish('critical', EXIT.critical, { escalation: card, reasons: items, report });
      }
      // Расследование: QA подтверждает баг падающим тестом из task.expect_fail_if_confirmed.
      const expectFail = Array.isArray(task.expect_fail_if_confirmed) ? task.expect_fail_if_confirmed : [];
      for (const x of results) {
        const isRepro = expectFail.includes(x.name);
        if (isRepro && report.verdict === 'confirmed') {
          if (x.ok) feedback.push(`verdict is "confirmed" but reproduction test ${x.name} PASSES on current code — the test does not reproduce the bug, or the verdict is wrong`);
          else it.repro_confirmed = true;
        } else if (!x.ok) feedback.push(`check ${x.name} FAILED:\n${tail(x.out, 2500)}`);
      }
      if (expectFail.length && !['confirmed', 'not_reproduced'].includes(report.verdict)) feedback.push('investigation task: report.verdict must be "confirmed" or "not_reproduced"');
      log(`iteration ${iter}: checks ${it.checks.map((c) => `${c.name}=${c.ok ? (c.flaky ? 'pass(flaky)' : 'pass') : 'FAIL'}`).join(' ')} (${Math.round(it.checks_ms / 1000)}s)`);
    }

    if (!feedback.length && report) {
      if (report.status === 'blocked') return finish('blocked', EXIT.blocked, { report });
      if (rc.protocolGate) return finish('done_protocol_gate', EXIT.protocol, { report, protocol_files: rc.protocolFiles, note: 'shared/src changed: typecheck/build across all workspaces passed; Grok must review the protocol diff before commit' });
      return finish('done', EXIT.done, { report, files_changed: files, warnings: rc.warnings });
    }
    if (it.denials_note) feedback.push(`these tool calls were denied by policy, do not retry them: ${it.denials_note}`);
    it.feedback = feedback;
    log(`iteration ${iter}: correctable → ${feedback.length} issue(s): ${feedback.map((f) => f.split('\n')[0]).join(' | ')}`);
    iter++;
  }
  return finish('correctable_exhausted', EXIT.correctable, { last_feedback: feedback });
}

function parseDuration(s) {
  const m = String(s).match(/^(\d+(?:\.\d+)?)(s|m|h)?$/);
  if (!m) return 15 * 60_000;
  return Number(m[1]) * ({ s: 1000, m: 60_000, h: 3_600_000 }[m[2] ?? 's']);
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(EXIT.usage); });
