---
id: tv-gallery-qa
role: qa-engineer
allowed_paths:
  - tests/fake-artist/**
allow_shared: false
allow_balance: false
checks:
  - tests/fake-artist/tv-gallery.mjs
expect_fail_if_confirmed:
  - tests/fake-artist/tv-gallery.mjs
---

## Цель

Подтвердить или опровергнуть баг: «ТВ-галерея в "Фальшивом художнике" может быть пустой».
Гипотеза: в `broadcast()` (`server/src/index.ts`) поле `players[].artifact` обнуляется для всех,
кроме `socket.data.playerId`, а у ТВ-сокета (host) `playerId` нет — если рисунки галереи
передаются через это поле, ТВ их не получит. Нужен факт из теста, а не вывод по чтению кода.

## Контекст

- `server/src/index.ts` — `broadcast()`: per-socket фильтрация `room:state`.
- `server/games/fake-artist.ts` — `endDrawing()` формирует галерею.
- `shared/src/types.ts` — что такое `Player.artifact` и где лежат рисунки.
- `client-host/src/components/FakeArtistGallery.tsx` — что ТВ рендерит в фазе галереи.
- Образец сценария до фазы `fake_artist_drawing` — `server/scripts/smoke-fake-artist.mjs`
  (ротация случайна: до 10 попыток с `game:reset`). Адрес: `process.env.SMOKE_URL ?? 'http://localhost:3000'`.

## Что сделать

Создай `tests/fake-artist/tv-gallery.mjs` (1 ТВ + 3 игрока), который:
1. Доводит партию до `fake_artist_drawing`, все 3 игрока отправляют разные рисунки.
2. В фазе `fake_artist_gallery` проверяет на ТВ-сокете: рисунков ровно 3, у каждого непустой
   `image`, рисунки совпадают с отправленными, авторство анонимно (нет `playerId`/имени автора).
3. Инвариант приватности на ТВ во ВСЕХ полученных `room:state` за партию: секретного слова нет
   ни в одной фазе (включая результаты); рисунков нет до фазы галереи. При нарушении печатай
   строку `PRIVACY_VIOLATION: <что>` и завершайся с ошибкой.
4. Печатает итог `TV GALLERY TEST PASSED` или падает с понятным `FAIL: ...`.

Запусти тест: `node orchestration/lib/check.mjs tests/fake-artist/tv-gallery.mjs`.

## Разрешённые пути

Только `tests/fake-artist/**`. Всё остальное — чтение.

## Критерии приёмки

- [ ] Вердикт `confirmed` (тест падает на текущем коде) или `not_reproduced` (тест проходит) подтверждён выводом теста.
- [ ] В `findings` — где на самом деле передаются рисунки галереи и что значит `Player.artifact`.
- [ ] Тест сам поднимает соединения, не зависит от порта 3000 и укладывается в 4 минуты.

## Out of scope

- Не чинить баг (это сделает backend-engineer отдельной задачей).
- Не менять серверный, клиентский и общий код. Другие найденные проблемы — только в `findings`.
