---
id: k-tau-runner-qa
role: qa-engineer
allowed_paths:
  - tests/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/balance/pot-margin-sweep-run.ts
max_wall_time: 20m
max_tool_calls: 50
max_turns: 35
---

## Цель

Решение владельца t54u: двумерный офлайн-перебор k×τ. Крючок уже есть: `tragedy.setPotParamsForSim({ margin, min, k })` (необязательное `k` заменяет `POT_LIMIT_SQRT_COEFF`).
Сделай сетку раннера `tests/balance/pot-margin-sweep-run.ts` настраиваемой по k. Продакшн, константы и сервер не трогать. Сам большой прогон не запускай.

- Новый env `SWEEP_KS` — список k через запятую (числа > 0), например `70,75,80,85,90`. По умолчанию — только `POT_LIMIT_SQRT_COEFF` (85) из `@party-game/shared`; без env поведение и артефакты `docs/balance/sim/pot-margin-sweep.*` байт-в-байт прежние (колонку k в CSV и поле k в JSON добавлять только если `SWEEP_KS` задан).
- Кандидат = (k, τ, P_min). id при заданном `SWEEP_KS` включает k, напр. `k70_m0.50_min100`.
- Для каждого кандидата передавай `k` в `setPotParamsForSim`; лимит L0 для `half`/контроля/`Outcome.limit` считай с учётом k этого кандидата (override уже выставлен перед вызовом `calculateAdaptiveLimit`, либо считай по `k·√N + gap/2`). Базовый матч до auction_reveal от k не зависит — клонирование сохраняй. Следи, чтобы override сбрасывался `setPotParamsForSim(null)`.
- Продакшн-кандидат (k=85, τ=0.75, P_min=100) всегда добавляется в сетку, регрессия t52u (52.2/59.8/71.9) работает при любой сетке; клон-эквивалентность (control) должна проверять и кандидата с k≠85.
- Метрики в CSV/JSON уже есть: `explodeRate`, ДИ, `potAtLimitRate`. Добавь в JSON, для каждого пула, список кандидатов k×τ, где одновременно: explodeRate N=8 в [0.50, 0.70] по всему ДИ либо по точке (оба варианта отдельными списками) и potAtLimitRate < 0.5 на sampled N=4/6/8.
- Шапку файла дополни описанием `SWEEP_KS`.

Проверка: обычный прогон (без env) зелёный и не меняет `docs/balance/sim/pot-margin-sweep.*`; короткий прогон с `SWEEP_KS=70,85 SWEEP_MARGINS=0.5,0.75 SWEEP_MINS=100 SWEEP_OUT_NAME=k-tau-smoke BALANCE_SIM_OUT_DIR=/tmp/k-tau-smoke` отработал (артефакты в /tmp, не в репозиторий).
