---
id: social-cap-10-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
  - server/src/replay/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
  - tests/social/social-actions.test.ts
  - tests/lobby/lobby-ladder.test.ts
  - tests/bots/players-2-10-match.ts
  - tests/replay/replay.test.ts
  - tests/replay/tragedy-events.test.ts
  - tests/tragedy-pot/fixes-tragedy.ts
  - tests/tragedy-pot/calculate-pot.ts
  - tests/tragedy-pot/disconnect-rule.ts
max_wall_time: 20m
max_tool_calls: 60
max_turns: 40
---

## Цель

Кап цены социального действия поднят с 5% до 10% (`SOCIAL_PRICE_CAP_PCT = 0.10` в `shared/src/types.ts`). Обновить
`tests/social/social-actions.test.ts` под новый кап и прогнать набор. Продакшн-код не трогать; баг — описать и `blocked`.

## Что сделать

1. В `tests/social/social-actions.test.ts` границы: при капе 10% drink=1 доступен с банка 10 (9 — нет), push=2 — с банка 20
   (19 — нет). Проверь все проверки на жёстко вписанные 19/20/39/40 и сокетные ожидания (ошибка капа). Если тесты считают
   границы из константы — убедись, что они по-прежнему верны, и добавь явные проверки границ 9/10 и 19/20.
2. Добавь проверку «после 1-й мини-игры (focal, банк 10) drink доступен, push недоступен»: `socialPrice('drink', 10)` = 1,
   `socialPrice('push', 10)` = null.
3. Весь набор зелёный; replay 3 раза подряд, хеши стабильны 3/3 и совпадают с эталонами без перезаписи.

## Критерии приёмки

- [ ] Все проверки зелёные, replay 3/3 без перезаписи.
