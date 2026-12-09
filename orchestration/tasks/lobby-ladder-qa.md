---
id: lobby-ladder-qa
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
max_wall_time: 35m
max_tool_calls: 120
max_turns: 80
---

## Цель

Проверить ветку `feat/lobby-ladder` (GRO-17): новый протокол лобби (цвет игрока, VIP-старт, отсчёт 3-2-1, длительность матча)
+ новые экраны ТВ/телефона. Добавить тесты, прогнать весь набор, привести replay-эталоны в порядок, снять скриншоты.
Продакшн-код (`server/src/**` кроме `replay/`, `server/games/**`, `shared/**`, клиенты) — **не трогать**. Нашёл баг — не подгоняй тест,
опиши точно (файл, строка, ожидание/факт) и верни `blocked`.

## Контекст

- Изменения ветки: `git log --oneline origin/main..HEAD` и `git diff origin/main --stat`. Протокол: `shared/src/types.ts`
  (`PLAYER_COLORS`, `Player.color`, `getVipId`, `LOBBY_COUNTDOWN_MS`, `GameState.startsAt?`), `shared/src/events.ts`
  (`CreatePayload.countdown?`, `JoinPayload.color?`, `player:color`).
- Новое поле `Player.color` **законно** меняет `stateHash` во всех фикстурах `docs/replays/*.json`: сценарии и сиды те же, меняется
  только хеш/лог. Если `tests/replay/replay.test.ts` расходится — сначала убедись, что расхождение только из-за `color`
  (например, сравни прогон с `color`, вырезанным из состояния, или покажи, что первое расхождение — на первом `room:join`), затем
  перезапиши эталоны штатным `node orchestration/lib/check.mjs tests/replay/refresh-stale-fixtures.ts` (если скрипт не знает
  про новое поле — поправь его в `tests/replay/**`). В отчёте: какие фикстуры переписаны и почему.
- Replay-раннер (`server/src/replay/**`) должен понимать событие `player:color` и `room:create.countdown` — если нет, допиши
  (это твой белый список), не меняя формат старых логов.
- Боты: `tests/lib/bot.ts`, `tests/bots/players-2-10-match.ts`. Скрипты стартуют без `countdown` → мгновенный старт как раньше.

## Что сделать

1. `tests/lobby/lobby-ladder.test.ts` (через сокеты, `SMOKE_URL` в env, как `server/scripts/smoke*.mjs`; печатает `LOBBY LADDER PASSED`):
   - **VIP-старт**: первый вошедший может `game:start`, второй — нет (ошибка); VIP вышел/отключился → VIP переходит ко второму и тот стартует;
   - **MIN 2**: при 1 подключённом `game:start` отклонён и ведущим, и VIP; при 2 — ок;
   - **MAX 10**: 10 входят, 11-й получает «Комната заполнена»;
   - **цвета**: 10 игроков → 10 разных цветов из `PLAYER_COLORS`; `player:color` на занятый → ошибка; на свободный (после выхода
     одного) → ок; `room:join { color }` с занятым цветом → назначен свободный; одновременные `player:color` двух игроков на один
     цвет → ровно один успех; смена цвета вне `lobby` → ошибка;
   - **длительность**: `room:create { duration: 10|20|30 }` → `room.duration` совпадает; без поля → значение по умолчанию сервера;
     число раундов растёт с длительностью (как в `selectRounds`);
   - **отсчёт**: `room:create { countdown: true }` → после `game:start` фаза `lobby`, `startsAt ≈ now+3000`; затем `act1_focal`;
     если до конца отсчёта остался 1 подключённый — старт отменён (`startsAt` null, фаза `lobby`).
2. Полный набор из `checks` зелёный; `tests/replay/replay.test.ts` — запусти 3 раза подряд, хеши стабильны 3/3 (выпиши их в отчёт).
3. **Скриншоты** (headless Chrome `/usr/bin/google-chrome`, без новых зависимостей): `tests/visual-lobby/screens.mjs` — собирает
   клиенты (`npm run build -w client-host -w client-player` уже сделан check'ом build), поднимает `vite preview` для обоих
   (или статический сервер на node:http по `dist/`), и снимает `google-chrome --headless=new --screenshot=<file> --window-size=W,H
   --virtual-time-budget=4000 <url>`:
   - ТВ 1920×1080: `?dev=lobby&step=play`, `?dev=lobby&step=room&n=2`, `n=6`, `n=10`, `?dev=lobby&step=countdown&n=6`;
   - телефон 390×844: `?dev=join&step=name`, `step=color&n=6`, `step=ingame&vip=1&n=6`, `step=ingame&n=6`, `step=late`;
   - ТВ `?dev=grid&n=10` 1920×1080 и 1280×720.
   Каталог вывода — из env `SCREENS_DIR` (по умолчанию `tests/visual-lobby/out/`, добавь его в `tests/visual-lobby/.gitignore`).
   Запусти скрипт сам; если запись вне репо запрещена — пиши в каталог по умолчанию. В отчёте — список путей и размер файлов
   (пустой/белый кадр < 20 КБ — это ошибка, разберись).

## Критерии приёмки

- [ ] Все проверки зелёные, replay 3/3, причина изменения хешей объяснена.
- [ ] Новые тесты покрывают VIP-старт, MIN 2 / MAX 10, уникальность цвета, длительность, отсчёт.
- [ ] Скриншоты сняты.

## Out of scope

- Продакшн-код, баланс, `orchestration/**`.
