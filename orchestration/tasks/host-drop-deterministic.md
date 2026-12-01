---
id: host-drop-deterministic
role: qa-engineer
allowed_paths:
  - tests/**
allow_shared: false
allow_balance: false
checks:
  - tests/host-reconnect/host-drop.ts
  - tests/host-reconnect/grace.ts
max_wall_time: 20m
max_tool_calls: 80
max_turns: 50
---

## Цель

`tests/host-reconnect/host-drop.ts` флейкает (~3%): «Фальшивый художник» (ФХ) не всегда выпадает в ротации,
тест перебирает до 12 комнат. Сделать тест детерминированным: ФХ гарантированно второй мини-игрой,
обрыв ТВ — ровно во время `fake_artist_drawing`. Только тестовый код, продакшн не трогать.

## Контекст (проверено оркестратором)

- Сид комнаты берётся из `serverRandom()` (`server/src/runtime.ts`), который сидируется env `SERVER_SEED` при старте
  процесса; код комнаты и сид — первые вызовы `serverRandom` (`server/src/rooms.ts` `generateCode`, `createRoom`).
- Ротация (`server/games/rotation.ts` `selectRounds`) — первый вызов `roomRandom` комнаты, в `match.startMatch`.
- Проверено: на свежем процессе с `SERVER_SEED=6` первая созданная комната = `5257`, ротация длительности 20 =
  `focal-points, fake-artist`. (`SERVER_SEED=7` → `0117`, тоже ФХ — запасной.)
- Сервер, который поднимает `orchestration/lib/check.mjs` (`SMOKE_URL`), общий и без `SERVER_SEED`.

## Что сделать

1. `host-drop.ts` поднимает СОБСТВЕННЫЙ сервер: `node_modules/.bin/tsx server/src/index.ts` с env
   `PORT=<свободный порт>`, `SERVER_SEED=6`, `REPLAY_RECORD_DIR=<свой mkdtemp>`; ждёт готовности (порт/health `/`),
   в конце (и при любом падении — `process.on('exit')`/try-finally) убивает процесс. `SMOKE_URL` игнорирует.
   Вынеси запуск в хелпер `tests/lib/server.ts`.
2. Убрать перебор комнат (`MAX_ATTEMPTS`): ровно одна комната, это первый `room:create` на этом сервере.
   Сразу после старта матча проверить по состоянию, что ротация привела в ФХ; если нет —
   `FAIL: seed не дал ФХ` (без повторов). Печатай `seed 6 → комната <code>`.
3. Сброс ТВ в фокальных точках и в `fake_artist_drawing` + все прежние проверки (приватность, токен, паузы, сдвиг
   `timerEndsAt`, `DESYNC`, replay `REPLAY OK`, `SAVE_FIXTURE`) — без изменений смысла.
4. Тайминги: убери хрупкие допуски, если видишь (ожидания фаз по событию с таймаутом, а не по `sleep`).
5. Обнови комментарий в шапке теста и `docs/replays/README.md` не трогай.

## Критерии приёмки

`host-drop.ts` печатает `HOST DROP PASSED` и `REPLAY OK <hash>`; нигде нет перебора комнат. Оркестратор прогонит тест 20 раз подряд — нужно 20/20.

## Output

Только `structured_output` по схеме, `role: "qa-engineer"`, `verdict: "n/a"`.
