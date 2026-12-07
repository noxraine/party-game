---
id: disconnect-rule-impl-analyst
role: game-theory-analyst
allowed_paths:
  - docs/balance/**
allow_shared: false
allow_balance: false
checks: []
max_wall_time: 20m
max_tool_calls: 40
max_turns: 30
---

## Цель

Правило R1–R7 внедрено (t56u). Отчёт о влиянии по `docs/balance/sim/disconnect-afk.{json,csv}` (раннер `tests/balance/disconnect-afk-run.ts`):
допиши раздел «Шаг 2: результаты симуляции» в `docs/balance/2026-12-07-disconnect-rule.md` (или отдельный файл
`docs/balance/2026-12-07-disconnect-rule-sim.md` со ссылкой из основного).

- Таблица по профилям: доля взрывов с ДИ (N=4/6/8), доля побед выпавшего/AFK (общая и при взрыве) против 1/N, «как было бы» при старом правиле, если есть.
- Подтвердить: профиль `none` держит эталоны t52u 52.2/59.8/71.9 (pool9).
- Вывод: закрыта ли дыра (молчание/выпадение не даёт победу чаще честной доли), нет ли нового перекоса (наказание выпавших).
- Решения для владельца, если есть. Числа не внедрять.
