---
id: tragedy-pot-sweep-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/balance/sim/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/balance/pot-margin-sweep-run.ts
  - tests/balance/balance-aware-check-run.ts
  - tests/balance/pot-limit-blind-check-run.ts
max_wall_time: 35m
max_tool_calls: 100
max_turns: 60
---

## Цель

Раннер симуляций для подбора `TRAGEDY_POT_MARGIN` (τ) и `TRAGEDY_POT_MIN` (P_min) механики «котёл с запасом» (t40u).
Раннер **ничего не выбирает** — только считает; выбор предложит аналитик, утвердит владелец.
Продакшн не трогать. Параметры подменять только через `setPotParamsForSim({ margin, min })`
(`server/games/tragedy-of-commons.ts`) и обязательно сбрасывать `setPotParamsForSim(null)` в конце/finally.

## Раннер `tests/balance/pot-margin-sweep-run.ts`

Протокол — как `tests/balance/pot-limit-nonlinear-run.ts` (движок `./engine`, виртуальные часы, `setFlow('match')`,
5 opening'ов × 200 сидов `BASE_SEED…`, боты с позицией aware, стратегии из `./strategies` с новым ctx котла):

- Группы: `sampled` N=4, N=6, N=8 (по 1000 матчей) + `fixed` N=8 «8 жадных» (стресс-тест, 1000 матчей).
- Два пула сэмплирования стратегий:
  - `pool8` — тот же пул, что в pot-limit-nonlinear-run (для сравнимости);
  - `pool9` — тот же + `'pot-aware'`.
- Сетка: τ ∈ {0.10, 0.15, …, 0.75} (14 значений) × P_min ∈ {`0`, `10`, `50`, `100`, `half` = floor(0.5·L0) — считать в матче по его L0}.
  Если `half` не выражается через `setPotParamsForSim` — пересчитай min в каждом матче перед стартом трагедии (L0 известен по банкам подключённых после бокса/жилы).
- Каждый кандидат — настоящие матчи (боты реагируют на pot, пересчёт по CSV недопустим).
  Если весь прогон медленнее ~10 мин, разрешено играть матч до `auction_reveal` один раз и клонировать состояние
  для кандидатов, только если результат совпадает с полным прогоном на контрольной выборке (проверь и напиши в отчёте).

Метрики на (pool, группа, τ, P_min):
- `explodeRate`, 95% ДИ Вальда, n;
- `zeroSumRate` (взрыв из-за суммы 0);
- `potAtMinRate`, `potAtLimitRate` (pot упёрся в P_min / в L0);
- `soloExplodableRate` — доля матчей, где `pot < 100` (один игрок с запросом 100 взрывает котёл, даже если остальные 0);
- `pivotalExplosionRate` — доля взорвавшихся, где без максимального эффективного запроса взрыва не было бы;
- `overDeclaredMean` (среднее `overDeclaredCount`), `potMean`, `totalRequestsMean`;
- `leaderWinRate` (победил строгий лидер позиции).
- Справочно: доля взрывов старой механики (сравнение суммы с L0) на тех же матчах.

Флаги пригодности (в JSON), ДИ-критерий как в решении t39u (ДИ пересекается с целевым интервалом):
`N=4 30–50%`, `N=6 40–60%`, `N=8 50–70%` (основная цель), стресс-тест `fixed` — только справочно.

## Артефакты

`docs/balance/sim/pot-margin-sweep.csv` (строка на матч×кандидат допустимо, если объём разумный; иначе агрегат)
и `docs/balance/sim/pot-margin-sweep.json` (summary по всем кандидатам + список кандидатов, где выполнены все три sampled-критерия, по каждому пулу).
Раннер печатает в конце короткую таблицу лучших кандидатов и `POT MARGIN SWEEP DONE`. Детерминированность: повторный запуск даёт тот же JSON.

## Устаревшие раннеры (найдено предыдущим воркером)

`tests/balance/pot-limit-nonlinear-run.ts` (и импортирующие его `balance-aware-check-run.ts`, `pot-limit-blind-check-run.ts`)
сравнивают сумму запросов с L0 и держат эталоны старой механики t39u (47.0/60.4/65.0, 95.6) — под t40u они упадут.
Не подгоняй эталоны. Переведи их в справочный режим: пересчёт sanity — против `pot` движка; эталоны t39u печатать как
«справочно, старая механика (сумма vs L0)», без падения; явная пометка в шапке файла, что актуальный раннер — `pot-margin-sweep-run.ts`.
Добавь `tests/balance/balance-aware-check-run.ts` в проверки этой задачи и убедись, что он зелёный.
