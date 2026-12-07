---
id: disconnect-rule-sim-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/balance/sim/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/balance/disconnect-afk-run.ts
  - tests/balance/pot-margin-sweep-run.ts
max_wall_time: 30m
max_tool_calls: 80
max_turns: 50
---

## Цель

Симуляция влияния правила R1–R7 (t56u, `docs/balance/2026-12-07-disconnect-rule.md` §8, D6) — только измерение, числа не менять.

Раннер `tests/balance/disconnect-afk-run.ts` по протоколу `pot-margin-sweep-run.ts` (движок `./engine`, продакшн-константы τ=0.75,
P_min=100, k=85, pool9 и pool8, sampled N=4/6/8 по 1000 матчей, те же сиды):

- Профили: `none` (никто не выпадает — должен совпасть с эталонами t52u 52.2/59.8/71.9 для pool9, ±ДИ — иначе падение);
  `afk1` (один случайный, детерминированно по сиду, не подаёт запрос); `drop-after-lock` (один отключается после фиксации объявлений, до запроса);
  `drop-before-lock` (один отключается до фиксации); `afk-strategic` (отстающий по позиции не подаёт запрос — проверка, что
  молчание больше не даёт победу «самым скромным»).
- Метрики: доля взрывов с 95% ДИ Вальда, доля побед выпавшего/AFK игрока (и при взрыве отдельно), сравнение с ожидаемой «честной» долей (1/N),
  leaderWinRate, potMean.
- Для сравнения: по возможности тот же профиль под старым поведением (неподавший = 0) — посчитать «как было бы» пересчётом победителя
  по тем же запросам (без правки продакшна); если невозможно чисто — пропустить и написать почему.
- Артефакты `docs/balance/sim/disconnect-afk.{csv,json}`, итоговая таблица в stdout, `DISCONNECT AFK RUN DONE`. Детерминирован.
