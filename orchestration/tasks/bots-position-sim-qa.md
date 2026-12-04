---
id: bots-position-sim-qa
role: qa-engineer
allowed_paths:
  - tests/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - tests/balance/run.ts
  - tests/balance/pot-limit-nonlinear-run.ts
max_wall_time: 15m
max_tool_calls: 60
max_turns: 40
---

## Цель (t37u, PR B, шаг 1/2)

Боты симуляций баланса учитывают информацию экрана позиции. Меняем ТОЛЬКО
`tests/**`. Правила игры, числа, `server/**`, `shared/**`, `orchestration/**` не трогать.

## Что такое «позиция»

Как на сервере (`getPositionFor`, `server/games/tragedy-of-commons.ts`): по подключённым
игрокам, перед объявлением долей. `role`: `leader` (строго больше всех), `tied` (все равны,
gap=0), `behind`. `gap` у leader — отрыв от второго, у behind — отставание от лидера.
Только числа, имён других игроков бот не знает и не использует.

## Задание

1. `tests/balance/strategies.ts`: `tragedyDeclare` и `tragedyRequest` получают необязательный
   параметр `position?: { role: 'leader'|'tied'|'behind'; gap: number }` (вместо/вместе с
   `isLeader`). Без `position` поведение ровно как раньше (обратная совместимость).
   Поведение при `position`:
   - `greedy`: всегда 100 (доминирующая стратегия, позиция не важна), оставить и пояснить комментарием.
   - `cooperator`: leader/tied → 0 как раньше; behind → просит справедливую долю `floor(100/n)`.
   - `random`: как раньше, но behind смещён вверх (max из двух равномерных бросков), leader смещён
     вниз (min из двух). Бросать через тот же `rng`, детерминированно.
   - `leader-protect`: использует `position.role === 'leader'` вместо `isLeader`.
   - остальные (`fair-share`, `sneak`, `all-zero`, `value-bid`, `sniper`, `tit-for-tat`): без изменений.
2. Вычисление позиции из капиталов подключённых — один общий хелпер в `tests/balance/` (например
   `positionOf(capitals, i)`), та же логика, что у сервера; перевести на него вызовы в
   `pot-limit-nonlinear-run.ts`, `studies-social.ts`, `studies-market.ts`, где сейчас передаётся `isLeader`.
3. `tests/balance/pot-limit-nonlinear-run.ts`: env `BALANCE_BOT_POSITION=blind|aware` (по умолчанию
   `aware`). `blind` — боты без позиции, должен воспроизводить прежние цифры (сэмплированный взрыв
   N=4/6/8 ≈ 44.5/56.5/60.3 %, фиксированный N=8 ≈ 91.3 %). Режим писать в `.json` артефакта.
4. Не регенерировать фикстуры и не менять формулу/константы. Если `typecheck`/`build`/раннеры красные
   из-за твоей правки — исправь. Если дело в машине (замирание) — оркестратор повторит.

## Приёмка

- `typecheck`, `build`, `tests/balance/run.ts`, `tests/balance/pot-limit-nonlinear-run.ts` проходят.
- В `summary` укажи, что именно изменилось у каждой стратегии и подтвердил ли `blind` прежние цифры
  (прогон с env `BALANCE_BOT_POSITION=blind BALANCE_SIM_OUT_DIR=/workspace/gro8/balance-blind-check`,
  вывод не в репозиторий).
