---
id: social-actions-qa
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
  - tests/sprites/sprites-manifest.test.ts
  - tests/tragedy-pot/fixes-tragedy.ts
  - tests/tragedy-pot/calculate-pot.ts
  - tests/tragedy-pot/disconnect-rule.ts
  - tests/tragedy-pot/sim-isolation.ts
  - server/scripts/test-balance-mechanics.mjs
max_wall_time: 30m
max_tool_calls: 120
max_turns: 80
---

## Цель

Проверить ветку `feat/social-actions-sfx` (GRO-20): SFX (клиенты), социальные действия (`social:act`, фаза
`social_interstitial`, `GameState.social?`), ТВ-сцены и экран телефона. Добавить тесты, прогнать весь набор, replay 3/3.
Продакшн-код (`server/src/**` кроме `replay/`, `server/games/**`, `shared/**`, клиенты) — **не трогать**. Нашёл баг — не
подгоняй тест: опиши точно (файл, строка, ожидание/факт) и верни `blocked`.

## Контекст

- `git log --oneline origin/main..HEAD`, `git diff origin/main --stat`. Протокол: `shared/src/types.ts`
  (`SOCIAL_ACTIONS_ENABLED`, `socialPrice`, `SOCIAL_PRICE_*`, `SOCIAL_SCENE_MS`, `SOCIAL_MAX_SCENES`, `SocialScene`,
  `SocialState`), `shared/src/events.ts` (`social:act`). Сервер: `server/games/social.ts`, `server/games/match.ts`.
- Боты (`tests/lib/bot.ts`) действия НЕ используют. Без действий состояние и фазы должны быть как раньше → replay-эталоны
  `docs/replays/*.json` должны совпасть без перезаписи. Если не совпадают — это баг бэкенда (новое поле/фаза/вызов ГПСЧ
  без действий): найди первое расхождение и верни `blocked`, эталоны НЕ перезаписывай.
- Пример сокет-теста: `tests/lobby/lobby-ladder.test.ts` (`SMOKE_URL`, хелперы `tests/lib/*`).

## Что сделать

1. `tests/social/social-actions.test.ts` (сокеты, печатает `SOCIAL ACTIONS PASSED`). Довести матч ботами до фазы итогов
   первой мини-игры (после 1-й мини-игры банк ≤ 10, а drink стоит 1 при банке ≥ 20 — поэтому основную логику проверяй юнит-тестами
   чистых функций `server/games/social.ts` на подготовленной комнате, а сокетный тест — для ошибок окна/себя/капа и одного
   успешного пути, если удаётся набрать банк; детерминированные часы — как в других тестах). Проверить:
   - **списание**: успешный `social:act` уменьшает `insights` ровно на `socialPrice(kind, insightsДо)` (`score` не меняется), сервер авторитетен;
   - **кап 5%**: цена ≤ floor(0.05·insights); игрок с банком < 20·цены получает ошибку, счёт не меняется; `socialPrice`
     возвращает `null` в этих случаях (юнит-проверка функции на сетке банков 0..1000);
   - **не на себя**: `targetId === playerId` → ошибка; неизвестная/отключённая цель → ошибка;
   - **одно за раунд**: второе действие в том же окне → ошибка; в следующем окне (после следующей мини-игры) снова можно;
   - **вне окна**: в фазах ввода (`act1_focal` и т.п.) и в `social_interstitial` → ошибка;
   - **интерстишл**: после окна с действиями — фаза `social_interstitial`, `scenes.length ≤ 3`, длительность
     `SOCIAL_LEAD_MS + n·SOCIAL_SCENE_MS`; затем следующая мини-игра/аукцион; без действий фазы нет;
   - **перенос очереди**: 5 действий в одном окне → 3 сцены сейчас, 2 — в следующем интерстишле (или подряд, если это
     последняя мини-игра, как описано в backend-задаче);
   - **взаимный толчок**: A push B и B push A в одном окне → одна сцена `mutual_push` с этой парой; A push B и B drink A →
     две обычные сцены;
   - **приватность**: до интерстишла цели в состоянии не видны (только `actedIds`, `queued`);
   - **флаг**: если удобно — проверь, что при `SOCIAL_ACTIONS_ENABLED` поле `social` отсутствует в матче без действий.
2. Весь набор из `checks` зелёный; `tests/replay/replay.test.ts` — 3 раза подряд, хеши стабильны 3/3 и совпадают с
   эталонами без перезаписи (выпиши хеши в отчёт).

## Критерии приёмки

- [ ] Все проверки зелёные, replay 3/3 без перезаписи эталонов.
- [ ] Новые тесты покрывают списание, кап, запрет на себя, одно действие за раунд, перенос очереди, взаимный толчок.

## Out of scope

- Продакшн-код, скриншоты (их снимает оркестратор).
