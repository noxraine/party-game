---
id: disconnect-rule-rebase-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
  - docs/balance/sim/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/tragedy-pot/calculate-pot.ts
  - tests/tragedy-pot/disconnect-rule.ts
  - tests/tragedy-pot/sim-isolation.ts
  - tests/balance/disconnect-afk-run.ts
  - tests/replay/replay.test.ts
max_wall_time: 35m
max_tool_calls: 90
max_turns: 55
---

## Цель

Ветка с правилом R1–R7 (t56u) перебазирована на main с k=110, τ=0.5 (PR 24, 26). Продакшн, `server/**`, `shared/**` не трогай.
Shell: только `node orchestration/lib/check.mjs <...>` и `git status|diff|log|show`.

1. `tests/balance/disconnect-afk-run.ts`: эталоны регрессии профиля `none` заменить с t52u (52.2/59.8/71.9, τ=0.75, k=85) на
   t58u: взрывы 42.5/48.3/61.9 % (N=4/6/8, pool9; в раннере `pot-margin-sweep-run.ts` см. `T58U_REFS`), эталон в 95% ДИ Вальда.
   Обнови шапку, сообщения, `decision` в JSON, имена констант. Продакшн-константы берутся из `@party-game/shared`; `setPotParamsForSim`
   не использовать (если нужно — только по правилам `sim-isolation`, `PARTY_GAME_SIM=1`).
2. Перегенерируй `docs/balance/sim/disconnect-afk.{csv,json}` (раннер запускается через check.mjs). В отчёте — таблица по профилям
   (none, afk1, drop-after-lock, drop-before-lock, afk-strategic) × N=4/6/8: доля взрывов с ДИ, доля побед выпавшего/AFK против честной 1/N.
3. Остальные тесты ветки (`calculate-pot.ts`, `pot-flow.ts`, `disconnect-rule.ts`) могут содержать хардкод старых k=85/τ=0.75 — замени на
   константы из shared / вычисляемые от них значения, если проверки падают или упоминают старые числа. Каждое изменение — в отчёт.
4. Replay: `tests/replay/replay.test.ts` и `node_modules/.bin/tsx server/src/replay/cli.ts docs/replays/<f>.json` — хэши должны совпасть;
   если расходятся из-за правила R1–R7 — пересними (`tests/replay/refresh-stale-fixtures.ts`), старые/новые хэши в отчёте. Иначе не трогай.
