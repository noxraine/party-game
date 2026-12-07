---
id: disconnect-rule-qa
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
  - tests/tragedy-pot/pot-flow.ts
  - tests/tragedy-pot/disconnect-rule.ts
  - tests/replay/replay.test.ts
  - tests/balance/run.ts
max_wall_time: 35m
max_tool_calls: 120
max_turns: 70
---

## Цель

Сервер уже реализует правило R1–R7 (решение владельца t56u, `docs/balance/2026-12-07-disconnect-rule.md`; код —
`server/games/tragedy-of-commons.ts`, `resolve`/`determineWinner`/енот; поле `TragedyRequest.defaulted?`). Продакшн не трогать.
Если тест показывает расхождение с документом — не подгоняй, эскалируй.

1. `tests/tragedy-pot/pot-flow.ts`: сценарий, где отключённый неподавший побеждал при взрыве с 0 (ожидание около :446–454),
   переписать под R2: его запрос в results = его объявление (или честная доля, если объявление дефолтное), `defaulted: true`,
   победа — только по общим правилам.
2. Новый `tests/tragedy-pot/disconnect-rule.ts` (in-process, виртуальные часы, как `calculate-pot.ts`) — по тесту на каждое правило:
   - R1: подал запрос → отключился → запрос учитывается как есть;
   - R2: в снимке, не подал → request = объявление; дефолтное объявление → floor(L0/N); `double_request` ×2 только за поданное объявление;
   - R2/D2: AFK (подключён, не подал) — то же, что отключённый;
   - R3: вне снимка и без запроса → 0, не может победить (ни при взрыве, ни по капиталу, ни со щитом), не жертва енота;
   - R4: отключённый с дефолтом может победить по капиталу без взрыва; тай-брейк детерминирован при том же сиде;
   - R5: сумма включает дефолты, `overDeclared` для дефолта = 0;
   - R6: до раскрытия дефолт не виден (`requestsCount` только явные, `peekRequest` → null, состояние комнаты без дефолтов до results);
   - R7: енот берёт жертву только среди кандидатов;
   - reconnect в grace и подача запроса → R1;
   - все отключились / остался один.
3. Существующие тесты, закрепляющие старое поведение «неподавший = 0», обнови; каждое изменённое ожидание — в отчёте с причиной.
4. Replay: `tests/replay/replay.test.ts`. Если фикстуры `docs/replays/*.json` расходятся **из-за этого правила** — пересними
   (`node orchestration/lib/check.mjs tests/replay/refresh-stale-fixtures.ts`, сценарии/SERVER_SEED не менять), старые/новые хэши в отчёте.
   DESYNC по другой причине — эскалация.
5. Не трогать: досрочный таймер и енот при всех нулях (отдельная задача).
