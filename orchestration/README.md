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
| art-director, illustrator, vector-artist, ui-designer, motion-designer, visual-qa | active | `docs/art/**`, `assets/art/**`, `tests/visual/**` (см. «Креативный отдел») | check.mjs (+`art:*`), read-only git |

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

## Чек-лист оркестратора: стиль UI

- Перед написанием frontend-задачи (или любой задачи с `client-*/**`): включить блок «Стиль» из `tasks/TEMPLATE.md`
  со ссылками на библию v3.2 и `docs/art/ui/tokens.md`. Никогда не писать «сохранить текущий стиль / без редизайна»
  для экранов, которые ещё не переведены на библию — вместо этого прямо указать, что их надо привести к библии.
- Перед тем как предлагать PR на мёрж: сравнить скриншоты воркера (ТВ 1920×1080, телефон 390×844) с библией и
  макетами `docs/art/ui/mockups/`. Нашлись токены «Дворика» или градиенты вне неба — PR не предлагается до исправления.
- Проверка кодом: `rg -n "wood|sunset|grass|Manrope" client-host/src client-player/src client-*/tailwind.config.js`
  (показывает остатки старой темы; на момент правила они ещё есть).

## Одна фича — один PR

Воркеры идут последовательно в одной ветке: QA (воспроизведение) → backend → frontend.
Между запусками Grok коммитит результат (обёртка требует чистое дерево и считает дифф от HEAD).

## Креативный отдел

Шесть ролей делают визуальную обёртку игры: жёсткий неообрутализм Gumroad (толстые чёрные обводки, жёсткие тени без размытия,
агрессивный контраст, сплошные цвета, без градиентов). Источник стиля — `docs/art/creative-bible.md`, машинная палитра — `docs/art/palette.json`.
Правила для всех креативных ролей — раздел «Креативный отдел» в `shared-rules.md`. Звук — позже, отдельной ролью.

**Ключевое ограничение: Qwen-воркеры не вызывают API генерации и не видят изображений.** Они пишут текст (брифы, JSON, SVG, HTML/CSS, тесты);
генерацию и просмотр картинок делает оркестратор (Grok) через коннектор fal (MCP). Остальное проверяется локальным кодом (`art:*`).

| Роль | Что делает | Пишет | Проверки |
| --- | --- | --- | --- |
| `art-director` | библия, палитра, стайлгайд, чек-листы приёмки; вопросы владельцу | `docs/art/*.md`, `docs/art/palette.json`, `docs/art/styleguide/**`, `docs/art/reviews/**` | `art:lint`, `art:contrast` |
| `illustrator` | промпт-спеки и пакетные манифесты генерации (JSON), фиксированные префиксы стиля, референсы для единства персонажей | `docs/art/briefs/**`, `docs/art/prompts/**` | `art:lint` |
| `vector-artist` | манифест векторизации, запуск локального vtracer, чистка SVG | `docs/art/vector/**`, `assets/art/svg/**` | `art:vectorize` (+`art:lint`) |
| `ui-designer` | токены, компоненты, раскладка ТВ/телефон, статические макеты; с `allow_integration` — файлы токенов в клиентах | `docs/art/ui/**`; интеграция: `client-*/src/styles/**`, `client-*/src/tokens/**` | `art:contrast`, `art:lint`; интеграция: +`typecheck`, `build` |
| `motion-designer` | спеки и ресурсы движения (штамп, удар, взрыв, шторки), reduced-motion; с `allow_integration` — хуки | `docs/art/motion/**`, `assets/art/motion/**`; интеграция: `client-*/src/motion/**` | `art:lint`; интеграция: +`typecheck`, `build` |
| `visual-qa` | контраст, дальтонизм, вес ассетов, SVG-lint, скриншоты статических макетов headless Chrome из `tests/visual/*.mjs` | `tests/visual/**`, `docs/art/visual-qa/**` | `art:contrast`, `art:lint`, `tests/visual/<file>.mjs` |

Клиентские пути открываются только флагом задачи `allow_integration: true` (после мёржа механики объявлений) и автоматически добавляют обязательные `typecheck` и `build`.
Без флага `allowed_paths` с `client-*` отклоняются (exit 2). Остальные файлы клиентов правит `frontend-engineer`.

### Поток генерации ассетов

1. **Бриф.** `illustrator` пишет `docs/art/briefs/<batch>.json`: элементы (`id`, `kind`, `aspect_ratio`, `count` ≤ 8, `model_hint`, `refs`, `prompt`). Промпт = STYLE_PREFIX + PALETTE_LOCK + сцена + NEGATIVE из `docs/art/prompts.md` дословно. `art:lint` проверяет обязательные фразы (thick outline, hard shadow, ZERO blur, no gradients, no text), запрещённые слова без отрицания и допустимые модели (`recraft-v3`, `flux-kontext`, `ideogram`, `flux-lora`, `birefnet`, `esrgan`); ≤ 12 элементов на пакет.
2. **Генерация (оркестратор, не Qwen).** Grok называет владельцу лимит расходов, затем вызывает fal (MCP) по брифу и сохраняет результат в `assets/art/raw/<batch>/` вместе с `manifest.json`: `file`, `brief`, `item`, `model`, `prompt`, `seed`, `cost_usd`, `created_at`, `status`. `art:lint` проверяет поля и существование файлов.
3. **Приёмка (оркестратор).** Grok смотрит картинки и заполняет `docs/art/reviews/<batch>.md` по чек-листу art-director. Принятые копируются в `assets/art/approved/`, в манифесте `status: accepted`, `approved`, `review`; отклонённые — `rejected` + причина, правка промпта уходит `illustrator`.
4. **Вектор.** `vector-artist` пишет `docs/art/vector/manifest.json` (`src` из `approved`, `dst` в `assets/art/svg`, `preset`: `character|icon|background`) и запускает `art:vectorize`: vtracer (локально, `ART_PYTHON` или `/workspace/gro8/art-venv`), притяжка цветов к палитре, затем `art:lint` SVG (≤ 150 KB, без градиентов/фильтров/текста/opacity, цвета только из палитры, есть чёрный контур).
5. **Проверка.** `visual-qa`: `art:contrast`, тесты `tests/visual/*.mjs`, скриншоты статических макетов; в отчёте разделяет «проверено кодом» и «нужен просмотр глазами оркестратора».
6. **Интеграция** (после мёржа объявлений): `ui-designer` и `motion-designer` с `allow_integration: true`, затем `frontend-engineer` подключает токены и компоненты.

Локальные инструменты: `art:lint`, `art:contrast`, `art:vectorize` — `orchestration/lib/art-check.mjs`; векторизация — `orchestration/lib/art-vectorize.py` (vtracer). Венв создаётся один раз: `python3 -m venv /workspace/gro8/art-venv && /workspace/gro8/art-venv/bin/pip install vtracer`.
Самотесты: `npm run test:orchestration`.
