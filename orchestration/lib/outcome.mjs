// Классификация исхода проверок и коды выхода обёртки run-worker.mjs.
// Источник правды для семантики: этот модуль + таблица в orchestration/README.md.
//
// Успех (воркер не уходит на повтор правок):
//   0  done            — все проверки прошли (включая flaky-pass)
//  10  protocol gate   — done, но менялся shared/src/**; нужно ревью Grok
//
// Не успех:
//  20  blocked         — воркер вернул status: blocked
//  30  correctable     — исправимые ошибки не устранены за maxIterations
//  40  transient       — исчерпаны ретраи транзиентных сбоев
//  50  critical        — эскалация, дерево не трогается
//   2  usage           — ошибка аргументов/конфига
//   3  precondition    — грязное дерево, ветка main, неактивная роль

export const EXIT = {
  done: 0,
  protocol: 10,
  blocked: 20,
  correctable: 30,
  transient: 40,
  critical: 50,
  usage: 2,
  precondition: 3,
};

export const SUCCESS_EXITS = [EXIT.done, EXIT.protocol];

export function isSuccessExit(code) {
  return SUCCESS_EXITS.includes(code);
}

const tail = (s, n = 4000) => (s.length > n ? '…' + s.slice(-n) : s);

function markerLines(text, critRe) {
  if (!text || !critRe) return [];
  return text.split('\n').filter((l) => critRe.test(l));
}

// Какие куски вывода смотреть на DESYNC / PRIVACY_VIOLATION:
//   flaky-pass (ok + flaky) — только успешный повтор (firstOut игнорируется для critical);
//   hard-fail               — любая неудачная попытка;
//   чистый pass             — единственная попытка.
function criticalSources(x) {
  if (x.ok && x.flaky) return [x.out];
  if (!x.ok) return [x.out, x.firstOut].filter(Boolean);
  return [x.out];
}

/**
 * Разобрать результаты runChecks (уже с изолированным повтором).
 * Flaky-pass (упал, затем прошёл повтор) — это успех: без correctable-фидбека.
 * Hard-fail — фидбек, из-за которого воркер уйдёт на итерацию правок.
 */
export function evaluateChecks(results, { expectFail = [], verdict, criticalOutputRe } = {}) {
  const critRe = criticalOutputRe ? new RegExp(criticalOutputRe, 'm') : null;
  const feedback = [];
  const critical = [];
  const warnings = [];
  const flaky = [];
  const checks = results.map((x) => ({
    name: x.name,
    ok: x.ok,
    ms: x.ms,
    ...(x.flaky ? { flaky: true } : {}),
  }));

  for (const x of results) {
    if (x.ok && x.flaky) flaky.push(x.name);
    if (!critRe) continue;
    const hits = criticalSources(x).flatMap((t) => markerLines(t, critRe));
    if (hits.length) {
      const line = hits[0];
      critical.push({
        category: /DESYNC/.test(line) ? 'desync' : 'privacy',
        reason: `${x.name}: ${line}`,
      });
    } else if (x.ok && x.flaky) {
      const firstHits = markerLines(x.firstOut, critRe);
      if (firstHits.length) {
        warnings.push(
          `flaky check ${x.name}: first attempt contained critical marker (${firstHits[0]}), retry passed without it`,
        );
      }
    }
  }

  if (critical.length) {
    return { feedback, critical, warnings, flaky, checks, repro_confirmed: false };
  }

  let repro_confirmed = false;
  for (const x of results) {
    const isRepro = expectFail.includes(x.name);
    if (isRepro && verdict === 'confirmed') {
      if (x.ok) {
        feedback.push(
          `verdict is "confirmed" but reproduction test ${x.name} PASSES on current code — the test does not reproduce the bug, or the verdict is wrong`,
        );
      } else {
        repro_confirmed = true;
      }
    } else if (!x.ok) {
      feedback.push(`check ${x.name} FAILED:\n${tail(x.out ?? '', 2500)}`);
    }
  }
  if (expectFail.length && !['confirmed', 'not_reproduced'].includes(verdict)) {
    feedback.push('investigation task: report.verdict must be "confirmed" or "not_reproduced"');
  }

  return { feedback, critical, warnings, flaky, checks, repro_confirmed };
}

const PROTOCOL_NOTE =
  'shared/src changed: typecheck/build across all workspaces passed; Grok must review the protocol diff before commit';

/**
 * Решить, заканчивать ли запуск и с каким кодом.
 * 0 и 10 — успех (включая наличие flaky-pass). Непустой feedback → continue (итерация правок).
 */
export function decideFinish({
  report,
  feedback = [],
  protocolGate = false,
  protocolFiles = [],
  files = [],
  warnings = [],
  flaky = [],
} = {}) {
  if (!report || feedback.length) {
    return { continue: true, feedback };
  }
  if (report.status === 'blocked') {
    return { continue: false, outcome: 'blocked', exit_code: EXIT.blocked, extra: { report } };
  }
  const extra = {
    report,
    files_changed: files,
    warnings,
    ...(flaky.length ? { flaky_checks: flaky } : {}),
  };
  if (protocolGate) {
    return {
      continue: false,
      outcome: 'done_protocol_gate',
      exit_code: EXIT.protocol,
      extra: { ...extra, protocol_files: protocolFiles, note: PROTOCOL_NOTE },
    };
  }
  return { continue: false, outcome: 'done', exit_code: EXIT.done, extra };
}
