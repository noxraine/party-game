---
id: k-tau-hook-backend
role: backend-engineer
allowed_paths:
  - server/games/tragedy-of-commons.ts
allow_shared: false
allow_balance: true
checks:
  - typecheck
  - build
  - smoke
max_wall_time: 15m
max_tool_calls: 40
max_turns: 30
---

## Цель

Решение владельца t54u: нужен офлайн-перебор k×τ. Сейчас k (`POT_LIMIT_SQRT_COEFF`) нельзя менять в симуляции.
Добавь ТОЛЬКО симуляционный крючок, продакшн-поведение и константы не менять.

В `server/games/tragedy-of-commons.ts`:

- `setPotParamsForSim(params: { margin: number; min: number; k?: number } | null)`: необязательное поле `k` — коэффициент при √N вместо `POT_LIMIT_SQRT_COEFF`.
- `adaptiveLimitFromInsights` берёт `k` из override, если он задан, иначе `POT_LIMIT_SQRT_COEFF`. Это влияет и на `calculateAdaptiveLimit`, и на `calculatePot`.
- `calculatePot(snapshot, params?)`: тип `params` расширь необязательным `k` (если передан — используется для лимита).
- Без override (null) и без `k` результат бит-в-бит как сейчас. Никаких новых констант, `shared/**` не трогать, значения k/τ/P_min не менять.
- Комментарий: «только для tests/balance; в продакшн-пути не вызывается».

Проверки: typecheck, build, smoke зелёные.
