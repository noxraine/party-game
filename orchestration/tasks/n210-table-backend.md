---
id: n210-table-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/games/**
  - server/scripts/**
allow_shared: true
allow_balance: true
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
  - server/scripts/test-balance-mechanics.mjs
max_wall_time: 15m
max_tool_calls: 40
max_turns: 30
---

## Цель

Внести предварительные параметры котла по N из отчёта `docs/balance/2026-12-08-players-2-10.md` §3 (решение оркестратора по ночной автономии t73u; утверждение владельца утром). Только две записи таблицы, больше ничего не менять.

В `shared/src/types.ts`, `TRAGEDY_POT_PARAMS_BY_N`:
- `2: { k: POT_LIMIT_SQRT_COEFF, margin: 0.3 }` — комментарий: `// предварительно, t70u, на утверждение владельца: τ 0.5→0.3 (взрывы 11%→23%), отчёт 2026-12-08-players-2-10 §4.1`.
- `10: { k: 120, margin: 0.4 }` — комментарий: `// предварительно, t70u, на утверждение владельца: было 110/0.5 (cap 52%), отчёт §4.4`.
- N=3..9 — без изменений (ссылки на `POT_LIMIT_SQRT_COEFF`/`TRAGEDY_POT_MARGIN`).
- Над таблицей — комментарий «откат: вернуть записи 2 и 10 к { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN }».

`server/scripts/test-balance-mechanics.mjs`: проверка `potParamsForN` — ожидать 2 → 110/0.3, 3..9 → 110/0.5, 10 → 120/0.4, 1 → как 2, 11 → как 10. Если в `server/scripts/smoke*.mjs` есть ожидания котла/лимита при N=2 или N=10 от прежних чисел — пересчитать через `potParamsForN`.

Проверки: typecheck, build, smoke, smoke:fake, smoke:profit, test-balance-mechanics — зелёные.
