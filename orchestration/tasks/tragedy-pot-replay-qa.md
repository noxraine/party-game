---
id: tragedy-pot-replay-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/replay/replay.test.ts
  - tests/replay/clock-drift.ts
max_wall_time: 30m
max_tool_calls: 60
max_turns: 40
---

## Цель

Механика финала изменилась (t40u: стадия `reveal`, котёл из объявлений, фиксация объявлений, новые поля состояния, новые стратегии ботов).
Владелец поручил переснять 6 replay-фикстур `docs/replays/*.json` с новыми хэшами.

1. Запусти `node orchestration/lib/check.mjs tests/replay/refresh-stale-fixtures.ts`. Сценарии и `SERVER_SEED` не менять.
   Если скрипт не умеет новый поток — поправь только `tests/**`-часть, не сервер.
2. Убедись, что все 6 фикстур воспроизводятся (`tests/replay/replay.test.ts` зелёный) и что в логах трагедии
   есть input-события `tragedy:declare` и `tragedy:request` и таймерное событие стадии `reveal`.
3. В отчёте: старый и новый `stateHash` каждой из 6 фикстур.

Продакшн не трогать. Если replay расходится (DESYNC) — остановись и эскалируй, не переснимай поверх.
