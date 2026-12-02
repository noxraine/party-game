---
id: balance-pot-limit-nonlinear-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/balance/sim/**
allow_shared: false
allow_balance: false
checks:
  - tests/balance/pot-limit-nonlinear-run.ts
  - tests/balance/run.ts
max_wall_time: 30m
max_tool_calls: 80
max_turns: 50
---

## Цель

Разблокировать симуляции нелинейного лимита котла. Раннер аналитика лежит в
`docs/balance/sim/pot-limit-nonlinear-run.mts`, но `check.mjs` / shell-guard
не исполняют файлы из `docs/`. Плюс прямой запуск `npx tsx` этого файла падает:
`auction:bid: Аукцион сейчас не идёт` (вероятно, из-за запуска из `docs/` или
расхождения с `studyMatchFlow`).

Перенеси рабочий раннер в `tests/balance/pot-limit-nonlinear-run.ts`, почини
запуск, прогони, запиши артефакты. **Продакшн-формулу и константы не меняй.**
Отчёт `docs/balance/2026-12-01-pot-limit-nonlinear.md` не трогай — его допишет аналитик.

## Протокол (уже описан в mts и задаче аналитика)

- Настоящий движок (`engine.ts`, виртуальные часы, слой B как `studyMatchFlow`).
- 5 opening'ов × 200 сидов = 1000 матчей на каждое N ∈ {4, 6, 8}.
- Составы: сэмплирование с возвращением из пула 8 типов
  (`greedy, cooperator, random, value-bid, sniper, fair-share, sneak, all-zero`).
- Калибровка: N=8 с **фиксированным** составом как в `studyMatchFlow`.
  Доля взрывов по текущей формуле `30N + gap/2` должна быть ≈ **91.3%**
  (±2 п.п.). Если нет — не записывай «успех», опиши расхождение.
- Пересчёт взрыва для кандидатов без патча игры:
  `totalRequests === 0 || totalRequests > L(N, gap)`,
  gap в начале финала по подключённым, после вскрытия бокса / золотой жилы.
- Кандидаты из раннера аналитика (не меняй набор, если нет явной ошибки в формуле):
  - `current`: `30N + gap/2`
  - `sqrt85`: `85·√N + gap/2`
  - `sqrt100`: `100·√N + gap/2`
  - `pow15_12`: `12·N^1.5 + gap/2`
  - `quad45`: `4.5·N² + gap/2`
- Импортируй хелперы так же, как `studies-social.ts` (`playOpening` можно взять
  оттуда или скопировать один в один). Не изобретай другой протокол.

## Артефакты

`docs/balance/sim/pot-limit-nonlinear.csv` и `.json` (как в mts: summary по
`sampled/N=*` и `fixed/N=8`, доли каждой формулы, калибровка, число матчей).
Не перезаписывай `match-flow.json` / `pot-limit.json`.

## Не делать

- Не менять `shared/**`, `server/games/**`, константы, `calculateAdaptiveLimit`.
- Не править markdown-отчёт аналитика.
- Не внедрять выбранную формулу в игру.
