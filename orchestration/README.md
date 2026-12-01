# Пайплайн Qwen-воркеров «ГУРТ»

Grok — оркестратор: пишет задачу, запускает воркера, читает итог и результат проверок,
коммитит и открывает PR. Qwen Code — воркеры: читают код, правят файлы своей роли, отдают
JSON-отчёт. Каждая задача — чистая сессия Qwen (без `--continue`), память — только в репо.

```
node orchestration/run-worker.mjs <role> orchestration/tasks/<task>.md [--dry-run] [--skip-checks]
```

## Файлы

| Файл | Что это |
| --- | --- |
| `.qwen/agents/<role>.md` | Контракт роли в нативном формате субагента Qwen Code: фронтматтер (`tools`, `approvalMode`, `maxTurns`) + Identity / Context / Task template / Constraints / Allowed paths / Tools / Limits / Acceptance / Failure behavior / Output |
| `orchestration/shared-rules.md` | Общие жёсткие правила для всех ролей (белый список, протокол, баланс, секреты, приватность, shell) |
| `orchestration/roles.json` | Политика обёртки: белые списки записи, бюджеты, обязательные проверки, запрещённые пути, regex для баланса/секретов |
| `orchestration/report.schema.json` | Схема финального отчёта воркера |
| `orchestration/tasks/TEMPLATE.md` | Шаблон контракта задачи |
| `orchestration/lib/check.mjs` | typecheck / build / smoke / tests — серверные проверки поднимают свой сервер на свободном порту; упавшая серверная проверка один раз перезапускается отдельно и при успехе помечается как flaky |
| `orchestration/lib/outcome.mjs` | Коды выхода обёртки и решение «успех / повтор / эскалация». Flaky-pass — успех, не correctable. |
| `orchestration/lib/pipeline.test.mjs` | Самотест: pass, flaky-pass, hard-fail, protocol gate (`npm run test:orchestration`) |
| `orchestration/lib/shell-guard.mjs` | PreToolUse-хук: точный allowlist shell и путей записи |
| `orchestration/runs/` | Логи запусков (gitignored): промпты, сырой вывод qwen, guard.jsonl, checks, summary.json |
| `orchestration/escalations/` | Карточки эскалаций (gitignored), JSON |

## Роли

| Роль | Статус | Пишет | Shell |
| --- | --- | --- | --- |
| backend-engineer | active | `server/src/**`, `server/games/**`, `server/scripts/**` | check.mjs, read-only git |
| frontend-engineer | active | `client-host/src/**`, `client-player/src/**` | check.mjs, read-only git |
| qa-engineer | active | `tests/**`, `server/scripts/smoke*`, `server/src/replay/**`, `docs/replays/**` | check.mjs, read-only git |
| game-theory-analyst | active | `docs/balance/**` (отчёты; код игр не трогает) | check.mjs (`tests/balance/run.ts`), read-only git |
| content-writer-ru | inactive | `shared/content/**` | нет |

`shared/src/**` (протокол) — ни одной роли по умолчанию; открывается флагом задачи `allow_shared: true`
и всегда включает protocol gate. Отдельного Protocol Designer нет — см. ADR 0001.

## Что ограничено нативно, а что обёрткой (Qwen Code 0.29.1)

| Ограничение | Нативно в Qwen Code | Обёртка run-worker.mjs |
| --- | --- | --- |
| Allowlist инструментов | `--core-tools` (fail-closed; помечен deprecated) + `--exclude-tools` | После запуска сверяет `stats.tools.byName` с allowlist роли → critical при расхождении (страховка на случай удаления `--core-tools`) |
| Белый список путей записи | `--approval-mode default` + `--allowed-tools "Edit(/path/**)"`: правки вне правил в headless отклоняются | PreToolUse-хук (2-й слой) + `git diff --name-only` после запуска: файл вне списка откатывается, итерация правок |
| Shell allowlist | Правила `Bash(...)` — **матчатся по префиксу**; проверено: `npm run tc $(touch x)` проходит правило `Bash(npm run tc)`, `echo hi > file` проходит `Bash(echo *)`; read-only команды (`ls`, `cat`) разрешаются без правил | PreToolUse-хук (`hooks` — нативный механизм, подключается через per-run `QWEN_CODE_SYSTEM_SETTINGS_PATH`): точный regex-allowlist, запрет `; & \| > $() ` и кавычек |
| Лимит шагов | `--max-session-turns` (из `maxTurns` контракта), exit 53 | 53 → correctable |
| Таймаут | `--max-wall-time`, exit 55 | Сторожевой kill через wall-time + 2 мин → transient |
| Лимит вызовов инструментов | `--max-tool-calls`, exit 55 | 55 без «wall» → correctable |
| Память между сессиями | Авто-память Qwen (`~/.qwen/projects/*/memory`) включена по умолчанию и подмешивается в контекст | Per-run settings: `memory.enableManagedAutoMemory=false` (проверено: заметки больше не попадают в контекст); память — только `QWEN.md` и документы в репо |
| Субагенты | `--max-subagent-depth 1` + `agent`/`task` в exclude | — |
| JSON-отчёт | `--json-schema @orchestration/report.schema.json` (Ajv, сессия заканчивается на первом валидном `structured_output`) + `--output-format json` | Повторная независимая валидация (`lib/validate.mjs`), сверка `files_changed` и `protocol_changed` с фактическим диффом |
| Protocol gate | — | Любое изменение `shared/src/**`: без `allow_shared` — откат; с ним — typecheck/build всех workspaces и exit 10 (ревью Grok) |
| Баланс | — | Файлы `balancePaths` и изменение/удаление `UPPER_CASE`-констант в `server/games/**` без `allow_balance` → critical (эвристика; новая константа — warning) |
| Секреты | — | Пути (`.env*`, `*.pem`, `*.key`, …) и regex токенов в добавленных строках → critical |
| Guardrails | Edit-правила не покрывают эти пути | Изменение `orchestration/**`, `.qwen/**`, `QWEN.md` → critical |
| Рассинхрон / утечка | — | Строки `DESYNC:` / `PRIVACY_VIOLATION:` в выводе проверок → critical |
| Классификация сбоев, ретраи, итерации | Есть `QWEN_CODE_UNATTENDED_RETRY` (не используем, ретраи считаем сами) | См. ниже |

## Классы сбоев

| Класс | Примеры | Действие |
| --- | --- | --- |
| transient | 429/5xx/сеть, wall-time, сторожевой kill | повтор с паузой 20s → 60s, максимум 2; не тратит итерацию |
| correctable | отчёт не по схеме, файл вне списка (откатывается), расхождение отчёта и диффа, упавший typecheck/build/smoke, лимит turns/tool calls | новая чистая сессия + текст ошибок + compaction прошлой итерации; всего ≤ 3 итерации |
| critical | секреты, guardrails, баланс без разрешения, `DESYNC:`/`PRIVACY_VIOLATION:`, чужие инструменты, `status: escalate` | стоп, карточка `orchestration/escalations/*.json`, дерево не трогается |

`status: blocked` от воркера (задача требует другого слоя) — exit 20, Grok ставит задачу другой роли.

## Exit codes

Источник правды — `orchestration/lib/outcome.mjs` (`EXIT`, `isSuccessExit`).
0 и 10 — **успех**: воркер не уходит на повтор правок, оркестратор не классифицирует запуск как failed/correctable.
20–50, 2 и 3 — не успех.

| Код | Исход | Успех? |
| --- | --- | --- |
| 0 | `done` — все проверки прошли, включая flaky-pass (проверка упала, затем прошла на изолированном повторе). Flaky-проверки пишутся в `summary.flaky_checks` / `checks[].flaky`, но код выхода не меняют. | да |
| 10 | `done_protocol_gate` — как 0, но менялся `shared/src/**`. Нужно ревью протокола Grok перед коммитом. Это не ошибка и не повод запускать воркера снова. | да |
| 20 | воркер вернул `blocked` (задача требует другого слоя) | нет |
| 30 | correctable не устранены за 3 итерации (в том числе устойчиво упавшие проверки) | нет |
| 40 | transient-ретраи исчерпаны | нет |
| 50 | critical — карточка эскалации | нет |
| 2 / 3 | ошибка использования / предусловие (грязное дерево, `main`, неактивная роль) | нет |

`orchestration/lib/check.mjs` сам по себе: 0 — все проверки прошли (включая flaky-pass), 1 — есть hard-fail, 2 — ошибка использования. Обёртка не пробрасывает код 1 наружу: hard-fail даёт correctable-фидбек и при исчерпании итераций — exit 30.

Flaky-pass: в `out` попадает только успешный повтор. Маркер `DESYNC:` / `PRIVACY_VIOLATION:` в *первой* упавшей попытке не эскалирует запуск (exit 50) и не делает его correctable; пишется warning. Тот же маркер на неудачном повторе или на устойчивом падении — по-прежнему critical.

## Расследования (QA)

В задаче `expect_fail_if_confirmed: [tests/<file>.mjs]`. Если воркер пишет `verdict: confirmed`,
этот тест обязан падать на текущем коде (иначе — correctable «тест не воспроизводит баг»).
Если `not_reproduced` — тест обязан проходить и остаётся регрессионным.

## Одна фича — один PR

Воркеры идут последовательно в одной ветке: QA (воспроизведение) → backend → frontend.
Между запусками Grok коммитит результат (обёртка требует чистое дерево и считает дифф от HEAD).
