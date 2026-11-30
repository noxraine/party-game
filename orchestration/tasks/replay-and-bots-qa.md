---
id: replay-and-bots-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - server/src/replay/**
  - docs/replays/**
allow_shared: false
allow_balance: false
checks:
  - tests/replay/replay.test.ts
  - tests/bots/bot-match.ts
expect_fail_if_confirmed:
  - tests/bots/bot-match.ts
max_wall_time: 30m
max_tool_calls: 120
max_turns: 80
---

## Цель

1) Replay-раннер, который воспроизводит записанную партию в одном процессе без сокетов и проверяет
`final.stateHash`. 2) Интеграционный прогон: ТВ + 8 ботов с разными стратегиями, полный матч,
без падений, зависаний, `PRIVACY_VIOLATION` и `DESYNC`, затем replay этой же записи совпадает.

## Контекст

- `server/src/runtime.ts`: `setClock`, `createVirtualClock(startMs)` (`advanceTo`, `fireNext`, `pendingCount`), ГПСЧ комнаты.
- `server/src/commands.ts`: `dispatch(conn, event, payload, transport, { forceRoom })`, `disconnect(conn, transport)`.
- `server/src/rooms.ts`: `initRooms({ onChange, onClosed })`, `getRoom`.
- `server/src/replay/recorder.ts`: формат лога (`version`, `code`, `seed`, `duration`, `startedAt`, `events[]`, `final`).
  Сервер, поднятый оркестратором для проверок, пишет логи в `process.env.REPLAY_RECORD_DIR` (`${code}.json`)
  при закрытии комнаты (отключение ведущего).
- `@party-game/shared`: `hashState`, `SyncTracker`, события. Проверки запускаются через tsx — можно импортировать TS.
- Длительности фаз и числа баланса НЕ меняем; лимиты ставок/долей бери из кода игр (`server/games/*.ts`).

## Что сделать

1. `server/src/replay/replay.ts`: `replayLog(log): { stateHash: string; phase: string; eventsApplied: number }`:
   - в свежем процессе: `setClock(createVirtualClock(log.startedAt))`, `initRooms` с no-op колбэками, no-op `Transport`;
   - события по порядку: `input` → `advanceTo(t)`, `dispatch(conn, event, payload, transport, room:create ? { forceRoom: { code, seed } } : undefined)`
     (Conn восстанавливай по `conn`-id, его роль/комнату ведёт сам `dispatch`); `timer` → `advanceTo(t)` и `fireNext()`
     (если очередь пуста — ошибка «расхождение таймеров»); `disconnect` → `advanceTo(t)`, `disconnect(conn)`;
   - в конце `advanceTo(final.t)` и `hashState(getRoom(code))`.
   - CLI `server/src/replay/cli.ts <file.json>` — печатает JSON `{ stateHash, expected, ok }`, exit 1 при несовпадении.
     Каждый replay — отдельный процесс (`tsx server/src/replay/cli.ts`), т.к. модули игр хранят состояние в памяти.
2. `tests/replay/replay.test.ts`: для каждого `docs/replays/*.json` запускает CLI и проверяет совпадение хеша.
   Если фикстур нет — тест печатает `no fixtures yet` и проходит (фикстуру добавит оркестратор после первого прогона ботов).
3. `tests/bots/bot-match.ts` (через сокеты, `SMOKE_URL`): ТВ + 8 ботов, `room:create` с самой короткой длительностью,
   полный матч до `results`, затем ведущий отключается (рекордер пишет лог). Стратегии (по 2 бота каждой):
   - `greedy` — максимальная ставка на аукционе, всегда предаёт в дилемме, максимальный запрос в «трагедии общин»,
     будучи диктатором забирает всё себе, голосует/отвечает минимально корректно;
   - `cooperator` — минимальные/честные ходы, всегда сотрудничает;
   - `random` — случайные допустимые ходы (свой сидированный ГПСЧ, сид печатается);
   - `chaotic` — в середине раунда отключается и переподключается (новый сокет + `room:join` тем же именем),
     дублирует отправки, шлёт команды не в своей фазе и с мусорными payload'ами.
   Боты реагируют на `room:state` по фазе. Каждый сокет ведёт `SyncTracker` (resync через `room:request_full_state`
   при `gap`/`hash_mismatch`; после переподключения — `reset()`).
   Проверки (нарушение → печать маркера и exit 1):
   - матч дошёл до `results` за ≤ 6 минут, сервер не упал (health ок в конце);
   - `PRIVACY_VIOLATION:` — если ТВ получил слово фальшивого художника, ставку/запрос/голос до раскрытия
     (ориентируйся на фильтрацию в `viewFor` и на правила приватности в QWEN.md), или игрок получил чужой секрет;
   - `DESYNC:` — если у сокета, который НЕ переподключался, трекер дал `gap`/`hash_mismatch` (у chaotic после
     переподключения ожидаем `resynced`, это не рассинхрон); если после resync состояние не восстановилось за 3 с;
   - ack с `ok:false` на мусорные команды chaotic — норма; исключение/обрыв соединения сервера — баг.
   - После закрытия: лог `${REPLAY_RECORD_DIR}/${code}.json` существует; запусти CLI replay на нём → хеш совпал;
     путь к логу и итог напечатай (`BOT MATCH PASSED`, `REPLAY OK <hash>`).
   - Если задан `process.env.SAVE_FIXTURE` (путь), скопируй лог туда.
4. `docs/replays/README.md`: формат лога, как записать партию (`REPLAY_RECORD_DIR`), как воспроизвести (CLI), как
   добавить фикстуру.

## Критерии приёмки

- [ ] `typecheck`, `build`, `tests/replay/replay.test.ts`, `tests/bots/bot-match.ts` проходят.
- [ ] Если боты ломают игру (падение, зависание фазы, утечка, рассинхрон, replay не совпал) — это находка:
      опиши в `findings` с evidence (вывод теста, фаза, стратегия, шаги); тест в таком случае должен падать,
      `status: "done"` с `verdict: "confirmed"` и описанием, что чинить и где (сам продакшн-код не чини).

## Out of scope

- Правки `server/games/**`, `server/src/*.ts` вне `server/src/replay/**`, клиентов, `shared/**`, баланса.
