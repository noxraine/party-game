---
id: replay-recorder
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/scripts/**
allow_shared: false
allow_balance: false
checks:
  - server/scripts/smoke-sync.mjs
  - server/scripts/check-determinism.mjs
  - server/scripts/check-recorder.mjs
max_wall_time: 25m
max_tool_calls: 140
max_turns: 70
---

## Цель

Отделить игровые команды от транспорта (Socket.io) и записывать партию как replay-лог, чтобы
следующей задачей QA мог воспроизвести её в одном процессе без сокетов. Поведение игры не меняется.

## Контекст

- Сервер уже детерминируем: `server/src/runtime.ts` — `getClock()/setClock()`, `createVirtualClock`,
  `setTimerFiredHook`, `initRoomRng/roomRandom`, `serverRandom`; `createRoom(hostId, duration, opts?: {code, seed})`,
  `getRoomSeed(code)` в `server/src/rooms.ts`. Прочитай их перед началом.
- Все обработчики событий сейчас живут внутри `io.on('connection')` в `server/src/index.ts`.
- `hashState` — из `@party-game/shared`.

## Что сделать

1. `server/src/commands.ts` — транспортно-независимый слой:
   - `interface Conn { id: string; roomCode?: string; playerId?: string; role?: 'host' | 'player' }`;
   - `interface Transport { join(conn, code): void; leave(conn, code): void; sendFullState(conn): void }`;
   - `dispatch(conn, event, payload, transport, opts?: { forceRoom?: { code: string; seed: number } }): Ack`
     для КАЖДОГО события из `ClientToServerEvents`, кроме `time:sync` (у `room:leave` ack не нужен — верни `{ ok: true }`);
     `opts.forceRoom` передаётся в `createRoom` при `room:create` (для replay).
   - `disconnect(conn, transport)` — текущая логика обработчика `disconnect`.
   - Логика обработчиков переносится 1:1 (те же проверки, те же ошибки, те же вызовы игр).
2. `server/src/index.ts` становится тонким адаптером: на каждое событие сокета — `dispatch(...)` и `ack(result)`;
   `Conn` хранится в `socket.data`; `Transport` реализован через `socket.join/leave` и отправку `viewFor` с `full: true`.
   `broadcast`, `viewFor`, `seq`, хеш — как сейчас.
3. `server/src/replay/recorder.ts` — включается, только если задан `process.env.REPLAY_RECORD_DIR`:
   - Формат файла (один файл на комнату, `${REPLAY_RECORD_DIR}/${code}.json`):
     ```json
     { "version": 1, "code": "ABCD", "seed": 123, "duration": 10, "startedAt": 1764500000000,
       "events": [
         { "t": 1764500000000, "kind": "input", "conn": "sockId", "playerId": null, "role": "host",
           "event": "room:create", "payload": { "duration": 10 }, "seq": 0 },
         { "t": 1764500012000, "kind": "timer", "seq": 17 },
         { "t": 1764500030000, "kind": "disconnect", "conn": "sockId2", "playerId": "sockId2", "role": "player", "seq": 40 }
       ],
       "final": { "t": 1764500200000, "seq": 120, "stateHash": "…", "phase": "results" } }
     ```
     `t` — `getClock().now()` в момент события; `seq` — текущий seq комнаты (до обработки события); `payload` — как пришёл.
   - Пишутся: каждый входящий `dispatch` (до выполнения), каждое срабатывание таймера комнаты (через `setTimerFiredHook`,
     до колбэка), каждый `disconnect` участника комнаты. `room:create` открывает лог после того, как стал известен код
     (событие кладётся первым). `room:join` относится к комнате из `payload.code`, если она существует.
   - `final` фиксируется и файл пишется в момент закрытия комнаты, ДО обработки закрывающего события
     (отключение/уход ведущего): `stateHash = hashState(getRoom(code))` — полное, нефильтрованное состояние комнаты;
     само закрывающее событие в `events` НЕ попадает. Экспортируй `recorder.snapshot(code)` (тот же объект без записи файла) для тестов.
   - Обработка лога не должна ломать игру: ошибки записи — в `console.error`, не исключение.
4. `server/scripts/check-recorder.mjs` (через сокеты, `SMOKE_URL` и `REPLAY_RECORD_DIR` уже в env): ТВ + 2 игрока,
   старт матча, пара ответов, ведущий отключается → в `REPLAY_RECORD_DIR` появился `${code}.json` по формату выше,
   первое событие `room:create`, есть `timer`-события, `final.stateHash` — 16 hex. Печатает `RECORDER CHECK PASSED`.

## Критерии приёмки

- [ ] Все обязательные проверки роли + задачи проходят, поведение и протокол не изменились.
- [ ] Ни одна игровая проверка/ошибка не потерялась при переносе в `commands.ts`.
- [ ] Без `REPLAY_RECORD_DIR` рекордер ничего не пишет.

## Out of scope

- Replay-раннер, боты, фикстуры (задача QA). `shared/**`, клиенты, баланс.
