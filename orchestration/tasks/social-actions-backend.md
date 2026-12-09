---
id: social-actions-backend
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
max_wall_time: 25m
max_tool_calls: 120
max_turns: 70
---

## Цель

Серверная и протокольная часть косметических социальных действий (GRO-20, запрос владельца t70u): между мини-играми игрок
с телефона тратит накопленный банк (`Player.insights`) на одно действие против другого игрока — «принести напиток» (`drink`) или «столкнуть в
бассейн» (`push`). Игровой логики нет, только списание очков и сцена на ТВ после раунда. Всё за флагом
`SOCIAL_ACTIONS_ENABLED` (по умолчанию `true`). Без действий матч идёт ровно как раньше (те же фазы, таймеры, вызовы ГПСЧ,
то же состояние — поле `social` отсутствует), чтобы replay-эталоны не менялись.

## Контекст

- Цены: `docs/balance/2026-12-09-social-actions.md`, блок «Итог для кода» (предварительно, на утверждение владельца):
  `SOCIAL_PRICE_DRINK = 1`, `SOCIAL_PRICE_PUSH = 2`, `SOCIAL_PRICE_CAP_PCT = 0.05`. **Банк — `Player.insights`** (накопленный),
  а не `Player.score` (это дельта последней мини-игры): проверка капа и списание — по `insights` (§0.1 отчёта).
- `shared/src/types.ts` (`GamePhase`, `GameState`, `Player.score`, `*_REVEAL_DURATION_MS`), `shared/src/events.ts`
  (`ClientToServerEvents`, `Ack`), `server/src/commands.ts` (`dispatch`, пример — `who:vote`), `server/src/app.ts`
  (регистрация socket-событий), `server/games/match.ts` (`advance` после итогов каждой мини-игры, `setAfterReveal`),
  `server/src/runtime.ts` (`getClock().setTimer` — детерминированные таймеры; используй только их).
- `game:reset` и `cleanupRoom` — очищай состояние социальных действий там же.

## Что сделать

1. `shared/src/types.ts`:
   - `export const SOCIAL_ACTIONS_ENABLED = true;` с комментарием «GRO-20, флаг; false — механика выключена целиком».
   - `export type SocialActionKind = 'drink' | 'push';`, `export type SocialSceneKind = 'drink' | 'push' | 'mutual_push';`
   - `export interface SocialScene { id: string; kind: SocialSceneKind; actorId: string; targetId: string; }`
     (для `mutual_push`: actorId/targetId — пара, сцена одна на двоих).
   - Цены из отчёта аналитика: `SOCIAL_PRICE_DRINK`, `SOCIAL_PRICE_PUSH`, `SOCIAL_PRICE_CAP_PCT = 0.05` с комментарием
     «предварительно, GRO-20, на утверждение владельца»; функция `socialPrice(kind, insights): number | null` — цена или `null`,
     если действие недоступно (цена > floor(SOCIAL_PRICE_CAP_PCT·insights) или > insights). Одна функция — единственный источник правды для сервера и
     телефона.
   - `SOCIAL_SCENE_MS = 3_000`, `SOCIAL_LEAD_MS = 1_000`, `SOCIAL_MAX_SCENES = 3`.
   - Новая фаза `'social_interstitial'` в `GamePhase`.
   - `GameState.social?: SocialState` (опционально; отсутствует, пока в матче не было ни одного действия):
     `{ round: number; actedIds: string[]; scenes: SocialScene[] | null; queued: number; }` — `actedIds` = кто уже потратил
     действие в текущем окне, `scenes` — только в фазе `social_interstitial` (что играет ТВ), `queued` — сколько ждёт.
     Цели в очереди до показа НЕ раскрывай (кроме `actedIds` и `queued`).
2. `shared/src/events.ts`: `SocialActPayload { kind: SocialActionKind; targetId: string }`, событие
   `'social:act': (payload, ack) => void`.
3. Сервер (`server/games/social.ts` + проводка в commands/app/match):
   - Окно действий: фазы итогов мини-игр `reveal`, `who_reveal`, `pd_reveal`, `fake_artist_results`, `profit_results`.
     Вне окна, при флаге `false`, отключённом игроке/цели, `targetId === playerId`, неизвестной цели, повторе в том же окне,
     `socialPrice === null` — `{ ok: false, error: '<понятный русский текст>' }`, состояние не меняется.
   - Успех: списать цену из `insights` игрока сразу (`score` не трогать) (сервер авторитетен), добавить в очередь, `actedIds` += игрок,
     `{ ok: true }`. Один раз на игрока за окно (окно = одна мини-игра).
   - Взаимный толчок: если в очереди уже есть `push` B→A и приходит `push` A→B (из того же окна), они сливаются в одну
     сцену `mutual_push` (место первой).
   - Интерстишл: в `match.advance` (до старта следующей мини-игры или аукциона), если очередь не пуста — фаза
     `social_interstitial`, `scenes` = первые ≤ `SOCIAL_MAX_SCENES` из очереди, `timerEndsAt` = now + LEAD + scenes·SCENE,
     по таймеру — продолжить обычный `advance`. Остаток очереди переносится на следующий интерстишл; если это последняя
     мини-игра (дальше аукцион), играй интерстишлы подряд, пока очередь не опустеет. `actedIds` сбрасывается в начале
     каждого нового окна. Если очередь пуста — `advance` идёт как раньше, без новой фазы.
   - Отключение/реконнект игрока не ломают сцену (сцену играет ТВ по данным `scenes`).
4. Тестируемость: чистые экспортируемые функции в `server/games/social.ts` без сокетов —
   `validateAct(room, playerId, payload)`, `enqueueAct(...)` (с детекцией взаимного толчка), `takeScenes(queue, max)`,
   плюс `submitAct(code, playerId, payload)` для команд. Перечисли их в findings.
5. Smoke/скрипты: если `server/scripts/smoke*` перебирают фазы — не ломай; боты действия не используют.

## Критерии приёмки

- [ ] `typecheck`, `build`, `smoke`, `smoke:fake`, `smoke:profit` проходят.
- [ ] Без вызовов `social:act` состояние комнаты байт-в-байт как раньше (нет поля `social`, нет новой фазы).
- [ ] Списание, кап 5%, запрет на себя, одно действие за окно, перенос очереди, детекция взаимного толчка реализованы
      (тесты напишет QA; добавь в findings список экспортов, которые удобно тестировать).
- [ ] Цели в очереди не утекают в состояние до показа.

## Out of scope

- Клиенты ТВ/телефона, графика сцен, звук, тесты в `tests/**`.
