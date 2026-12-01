---
id: balance-pot-limit-sqrt85-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
  - docs/balance/sim/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - tests/balance/run.ts
  - tests/balance/pot-limit-nonlinear-run.ts
max_wall_time: 30m
max_tool_calls: 120
max_turns: 70
---

## Цель

Подогнать тесты, пороги прогонщика и симуляции под **уже внесённую** формулу лимита котла (t27u):

`L = 85·√N + gap/2`

N и gap — только подключённые. Пустой список / нет подключённых → 0.
Продакшн (`shared/**`, `server/games/**`, клиенты) **не менять**.

## Что сделать

1. **`tests/balance/studies-market.ts`** (и любые другие тесты, ждущие `30·N + gap/2` или `POT_LIMIT_BASE + PER_PLAYER*N`):
   - Ожидаемый лимит: `POT_LIMIT_SQRT_COEFF * Math.sqrt(N) + gap * POT_LIMIT_GAP_FACTOR`.
   - `POT_LIMIT_PER_PLAYER` теперь 0 и в формуле не участвует.
   - Кейс отключённого с банком 1000: N и gap только по подключённым, считай через √N.
   - Границы взрыва: больше не `8×30 == 240`. При gap 0 и N=8 лимит = `85*√8 ≈ 240.416`.
     Equality `total == L` не взрыв; обнови фикстуры так, чтобы они проверяли новую границу, а не старую 240.
   - Комментарии/сообщения порогов: не «30N + gap/2».

2. **`tests/balance/pot-limit-nonlinear-run.ts`**:
   - «Текущая» продакшн-формула теперь `85·√N + gap/2` (id можно оставить `current` или переименовать ясно).
   - Старую линейную `30N+gap/2` оставь как кандидата для сравнения (`linear30`).
   - Калибровка: `explodedCurrent` движка должен совпадать с пересчётом `85·√N+gap/2`.
     Для **sampled** N=4/6/8 доли current/sqrt85 должны быть около **44.5 / 56.5 / 60.3%** (как в исследовании).
     Для **fixed N=8** (состав match-flow) доля при новой формуле всё ещё около **91.3%** (L(8)≈240.4, как у линейной).
   - Не правь порог калибровки так, чтобы ждать 91.3% у *sampled* current.

3. **Реплеи**, если устарели из-за другого лимита/победителя: `tests/replay/refresh-stale-fixtures.ts` и `docs/replays/**`.

4. Прогони `tests/balance/run.ts` и `tests/balance/pot-limit-nonlinear-run.ts`, запиши обновлённые
   `docs/balance/sim/*.csv|json` (включая `pot-limit-nonlinear.*` и `match-flow.*` / `pot-limit.*`).
   Не переписывай markdown-отчёты в `docs/balance/*.md` (вне белого списка).

## Не делать

- Не менять константы и `calculateAdaptiveLimit`.
- Не внедрять другие формулы.
- Не начинать экран позиции и не трогать стратегии ботов под позицию.
