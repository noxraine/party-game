---
id: tragedy-position-harness
role: qa-engineer
allowed_paths:
  - tests/balance/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/balance/run.ts
  - tests/balance/pot-limit-nonlinear-run.ts
max_wall_time: 20m
max_tool_calls: 80
max_turns: 40
---

## Цель

Харнес баланса сломан новой фазой `tragedy_position`: `playTragedy` и прямой
`startTragedy` → `submitDeclaration` получают «Сейчас не время объявлений»,
потому что сразу после вскрытия бокса фаза ещё `tragedy_position`, не declare.

Это **не** обновление стратегий ботов и не финальный прогон PR B. Только
чтобы существующие тесты снова проходили, переждать 10с позиции (через
`fireUntil` / виртуальные часы, как остальные стадии).

## Что сделать

1. В `tests/balance/engine.ts` в `playTragedy` после `startTragedy` дождаться
   `phase === 'act3_tragedy'` и `tragedy.stage === 'declare'`, и только потом
   слать объявления. Дальше как сейчас (request, results).
2. Все прямые вызовы `startTragedy` + `submitDeclaration` в `tests/balance/**`
   (как минимум `studies-market.ts`) — тоже ждать declare. Предпочтительно
   общий хелпер в `engine.ts`, чтобы не копировать ожидание.
3. Пути, которые уже делают `fireUntil(() => phase === 'act3_tragedy')`
   (`studies-social.ts`, `pot-limit-nonlinear-run.ts`), должны сами дождаться
   конца позиции — проверь, что они зелёные, не ломай.

## Не делать

- Не менять `tests/balance/strategies.ts` и логику ботов.
- Не менять `shared/**`, `server/**`, клиенты, `tests/tragedy-position/**`.
- Не подгонять числа баланса. Если `docs/balance/sim/**` изменится только
  `elapsedMs` — не коммить эти файлы (верни, если перезаписал). Если сами
  доли/исходы изменились без смены стратегий — escalate, не правь пороги.

Прогони `tests/balance/run.ts` и `tests/balance/pot-limit-nonlinear-run.ts`.
