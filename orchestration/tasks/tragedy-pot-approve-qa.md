---
id: tragedy-pot-approve-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
  - docs/balance/sim/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/balance/run.ts
  - tests/balance/pot-margin-sweep-run.ts
  - tests/tragedy-pot/calculate-pot.ts
  - tests/replay/replay.test.ts
  - tests/replay/tragedy-events.test.ts
max_wall_time: 35m
max_tool_calls: 80
max_turns: 50
---

## Цель

Владелец утвердил (t52u): `TRAGEDY_POT_MARGIN = 0.75` (временное), `TRAGEDY_POT_MIN = 100` (утверждено), k=85 без изменений.
Константы уже внесены в `shared/src/types.ts`. Продакшн не трогать.

1. **Утверждённые временные эталоны** (пул с pot-aware = `pool9` раннера `tests/balance/pot-margin-sweep-run.ts`, кандидат τ=0.75, P_min=100):
   sampled N=4 **52.2%**, N=6 **59.8%**, N=8 **71.9%**; стресс «8 жадных» 100% — только справочно, без проверки.
   Добавь в раннер регрессионную проверку продакшн-кандидата (константы из `@party-game/shared`) против этих эталонов по правилу t39u:
   ok, если эталон попадает в 95% ДИ Вальда фактической доли (n=1000). Несовпадение валит прогон. Дизайн-диапазоны (30–50/40–60/50–70)
   печатать информативно (ДИ пересекается с целью), без падения. В шапке раннера — ссылка на решение t52u.
   Сетку τ/P_min не удалять (нужна для дальнейшей калибровки), но можешь добавить τ 0.80–1.50 шаг 0.05 только если укладывается в лимит проверки; иначе не добавляй.
2. Тесты, где ожидания зависят от запаса, должны браться из констант (большинство уже так). Проверь `tests/tragedy-pot/**`, `tests/balance/**`, `tests/lib/**`.
3. Артефакты `docs/balance/sim/**`, которые перезаписывают раннеры, — обновить детерминированно.
4. **Replay**: запусти `tests/replay/replay.test.ts`. Если какие-то из 6 фикстур `docs/replays/*.json` расходятся из-за смены τ —
   пересними их через `node orchestration/lib/check.mjs tests/replay/refresh-stale-fixtures.ts` (сценарии и SERVER_SEED не менять)
   и приложи в отчёте старый/новый stateHash. DESYNC без связи с τ — эскалация, не переснимать.

Не трогать правило отключившегося игрока и ТВ-замки (отдельные PR).
