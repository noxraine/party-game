// Раннер симуляций баланса. Запуск:
//   node orchestration/lib/check.mjs tests/balance/run.ts
// Самодостаточен: без CLI-аргументов и обязательного env. In-process,
// виртуальные часы, настоящие правила server/games. Пишет (перезаписывает)
// docs/balance/sim/<study>.csv и <study>.json.
// Каталог можно переопределить опциональным env BALANCE_SIM_OUT_DIR.
// Exit 1 — только поломка раннера или расхождение расчёта с кодом
// (порог kind='code' со статусом fail). Дизайн-пороги помечаются
// escalate/fail-design в JSON и процесс не валят.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initEngine, setFlow } from './engine';
import { studyVerdict, writeStudy, type StudyResult } from './report';
import {
  studyDoubleScaling,
  studyFocalNormalization,
  studyPdNPlayer,
  studyTieRules,
} from './studies-mechanism';
import { studyAuction, studyPotLimit, studyTragedyCollusion } from './studies-market';
import { studyDictatorRotation, studyMatchFlow } from './studies-social';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = process.env.BALANCE_SIM_OUT_DIR
  ? path.resolve(process.env.BALANCE_SIM_OUT_DIR)
  : path.join(ROOT, 'docs', 'balance', 'sim');

function main(): void {
  initEngine();
  const studies: (() => StudyResult)[] = [
    studyDoubleScaling,
    studyPdNPlayer,
    studyFocalNormalization,
    studyTieRules,
    studyAuction,
    studyPotLimit,
    studyTragedyCollusion,
    studyDictatorRotation,
    studyMatchFlow,
  ];
  const codeFailures: string[] = [];
  const started = Date.now();
  for (const study of studies) {
    setFlow('manual');
    const t0 = Date.now();
    const result = study();
    writeStudy(result, OUT_DIR);
    const verdict = studyVerdict(result.thresholds);
    const escalations = result.thresholds.filter((t) => t.status === 'escalate').map((t) => t.id);
    for (const t of result.thresholds) {
      if (t.kind === 'code' && t.status === 'fail') {
        codeFailures.push(`${result.study}/${t.id}: ${t.detail}`);
      }
    }
    console.log(
      `[${result.study}] rows=${result.rows.length} verdict=${verdict} ` +
        `escalate=[${escalations.join(', ')}] ${Date.now() - t0}ms`,
    );
    for (const t of result.thresholds) {
      if (t.status !== 'pass') console.log(`  ${t.status.toUpperCase()} ${t.kind}/${t.id}: ${t.detail}`);
    }
  }
  console.log(`artifacts: ${OUT_DIR} (${studies.length} studies, ${Date.now() - started}ms)`);
  if (codeFailures.length > 0) {
    console.error('BALANCE RUN FAILED');
    for (const f of codeFailures) console.error(`  CODE FAIL ${f}`);
    process.exit(1);
  }
  console.log('BALANCE RUN PASSED');
}

try {
  main();
} catch (err) {
  console.error('BALANCE RUN FAILED (runner error)');
  console.error(err instanceof Error ? err.stack : err);
  process.exit(1);
}
