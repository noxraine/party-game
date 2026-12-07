#!/usr/bin/env node
// PreToolUse-хук Qwen Code (нативный механизм hooks), подключается
// run-worker.mjs через per-run system settings (QWEN_CODE_SYSTEM_SETTINGS_PATH).
//
// Зачем: нативные правила permissions для Bash матчатся по префиксу, и
// проверено на 0.29.1, что `npm run tc $(touch x)` проходит правило
// "Bash(npm run tc)" — подстановка команды выполняется. Поэтому shell
// режется здесь по точному белому списку, а запись в файлы — по белому
// списку путей роли (второй слой поверх нативного Edit(/path/**)).
//
// Вход: JSON события на stdin. Выход: hookSpecificOutput.permissionDecision.
import fs from 'node:fs';
import path from 'node:path';
import { matchesAny } from './paths.mjs';

const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
const tool = input.tool_name ?? '';
const ti = input.tool_input ?? {};
const root = process.env.WORKER_REPO_ROOT || input.cwd || process.cwd();
const writeGlobs = JSON.parse(process.env.WORKER_WRITE_GLOBS || '[]');
const shellOk = process.env.WORKER_SHELL_ALLOWED === '1';
const logFile = process.env.WORKER_GUARD_LOG;

function decide(decision, reason) {
  if (logFile) {
    try {
      fs.appendFileSync(logFile, JSON.stringify({ t: new Date().toISOString(), tool, decision, reason, input: ti }) + '\n');
    } catch {}
  }
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason },
  }));
  process.exit(0);
}

const SHELL_ALLOW = [
  /^node orchestration\/lib\/check\.mjs( (typecheck|build|smoke|smoke:fake|smoke:profit|art:(lint|contrast|vectorize)|tests\/[A-Za-z0-9_\-/]+(\.[A-Za-z0-9_\-]+)*\.(mjs|ts)|server\/scripts\/[A-Za-z0-9_\-]+\.mjs))+$/,
  /^git (status|diff|log|show)( [A-Za-z0-9_\-./:=@^~]+)*$/,
];

if (tool === 'run_shell_command') {
  const cmd = String(ti.command ?? '').trim();
  if (!shellOk) decide('deny', 'shell is not allowed for this role');
  if (/[;&|<>`$\\\n\r(){}*?!#'"]/.test(cmd) || cmd.includes('..')) {
    decide('deny', `shell metacharacters are not allowed: "${cmd}". Allowed: "node orchestration/lib/check.mjs <check...>" and read-only "git status|diff|log|show".`);
  }
  if (!SHELL_ALLOW.some((re) => re.test(cmd))) {
    decide('deny', `command not in worker shell allowlist: "${cmd}". Allowed: "node orchestration/lib/check.mjs <typecheck|build|smoke|smoke:fake|smoke:profit|art:lint|art:contrast|art:vectorize|tests/<file>.(mjs|ts)|server/scripts/<file>.mjs>" and "git status|diff|log|show".`);
  }
  decide('allow', 'allowlisted command');
}

if (['write_file', 'edit', 'notebook_edit', 'replace'].includes(tool)) {
  const p = ti.file_path ?? ti.path ?? ti.absolute_path ?? '';
  const rel = path.relative(root, path.resolve(root, String(p))).split(path.sep).join('/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) decide('deny', `path outside repo: ${p}`);
  if (!matchesAny(rel, writeGlobs)) {
    decide('deny', `path "${rel}" is outside this run's write whitelist: ${writeGlobs.join(', ')}`);
  }
  decide('allow', 'path in whitelist');
}

decide('allow', 'not guarded');
