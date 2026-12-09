---
id: social-cap-10-backend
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
max_wall_time: 10m
max_tool_calls: 30
max_turns: 20
---

## Цель

Ночное решение (исключение, на утверждение владельца утром): поднять кап цены социального действия с 5% до 10% банка,
чтобы напиток был доступен большинству игроков уже после 1-й мини-игры.

## Что сделать

1. `shared/src/types.ts`: `export const SOCIAL_PRICE_CAP_PCT = 0.10;`. Над ней комментарий:
   `// предварительно, GRO-20, на утверждение владельца (кап 10%); значение для отката: 0.05`.
   Цены `SOCIAL_PRICE_DRINK = 1`, `SOCIAL_PRICE_PUSH = 2` не менять. Логику `socialPrice` не менять.
2. Если в `server/**` есть жёстко вписанные пороги 19/20/39/40 для соцдействий — заменить на вычисление из константы;
   если нет — ничего.

## Критерии приёмки

- [ ] `typecheck`, `build`, `smoke`, `smoke:fake`, `smoke:profit` проходят.
- [ ] В diff только константа и комментарий (плюс server, если нужно).

## Out of scope

- Тесты, документы баланса (отдельные задачи), клиенты.
