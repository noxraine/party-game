---
id: host-reconnect-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/scripts/**
allow_shared: true
allow_balance: false
checks:
  - server/scripts/smoke-sync.mjs
  - server/scripts/check-determinism.mjs
  - server/scripts/check-recorder.mjs
  - server/scripts/check-host-reconnect.mjs
  - tests/replay/replay.test.ts
max_wall_time: 30m
max_tool_calls: 150
max_turns: 80
---

## Цель

Отключение ТВ (ведущего) больше НЕ закрывает комнату. Комната ждёт ведущего, таймеры фаз на паузе,
ведущий возвращается по секретному токену и получает полное состояние. Через grace-таймаут
(по умолчанию 5 мин) без ведущего комната закрывается. Баланс, длительности и правила игр не меняются,
`server/games/**` не трогаем.

## Контекст

- `server/src/commands.ts` — `dispatch`/`disconnect`, сейчас `disconnect` ведущего → `recorder.finalize` + `destroyRoom`.
- `server/src/runtime.ts` — `Clock.setTimer(roomCode, fn, ms)`; ВСЕ таймеры игр создаются с ключом = код комнаты
  (`grep -rn "setTimer(" server/games`) → паузу можно сделать на уровне часов, не трогая игры.
  `realClock` и `createVirtualClock` должны вести себя одинаково (replay).
- `server/src/replay/recorder.ts`, `server/src/replay/replay.ts` (replay, `forceRoom`).
- `server/src/index.ts` — Socket.io-адаптер, `onClosed` шлёт `room:closed`.
- `shared/src/events.ts`, `shared/src/types.ts` — протокол. В этой задаче разрешено ТОЛЬКО добавлять (опциональные поля,
  новое событие). Ничего не переименовывать и не удалять — старые клиенты должны работать.
- `Room.hostId` (id сокета) уже уходит клиентам — токен НЕ должен быть с ним связан и НЕ должен попадать в состояние.

## Что сделать

1. Протокол (additive):
   - `Ack.hostToken?: string` — только в ack `room:create`, только сокету-создателю.
   - событие `'room:reclaim_host': (payload: { code: string; token: string }, ack: (res: Ack) => void) => void`.
   - `Room.hostConnected?: boolean` и `Room.hostGraceEndsAt?: number | null` (когда закроется комната без ведущего).
2. Токен: `crypto.randomBytes(16).toString('hex')` при `room:create`, хранится в серверной Map (не в `Room`),
   сравнение `crypto.timingSafeEqual`. Reclaim с неверным/чужим токеном или несуществующей комнатой → `{ ok:false }`,
   состояние не меняется. Игрок (role player) с неверным токеном не может стать ведущим. Нет токена — нет ведущего.
3. Отключение ведущего (`disconnect` с role host): НЕ закрывать комнату; `hostConnected=false`,
   `hostGraceEndsAt = now + HOST_GRACE_MS` (env `HOST_GRACE_MS`, по умолчанию 300000); пауза ВСЕХ таймеров комнаты
   (запомнить остаток, снять с часов); таймеры, созданные во время паузы (досрочное раскрытие), сразу ставятся на паузу;
   запустить grace-таймер (он сам не паузится). Игроки могут продолжать отправлять ответы.
   Явный `room:leave` ведущего и `room:create` поверх старой комнаты по-прежнему закрывают комнату сразу (+ finalize).
4. Reclaim: восстановить conn как host (`hostId` = новый conn id, transport.join), снять grace-таймер, возобновить таймеры
   с остатком, сдвинуть `game.timerEndsAt` на длительность паузы (если был), `hostConnected=true`, `hostGraceEndsAt=null`,
   отправить состояние (broadcast + полное состояние новому сокету через существующий seq/hash механизм).
   Если старый сокет ведущего ещё подключён — отвязать его от комнаты.
5. Grace истёк → `recorder.finalize` и `destroyRoom` (как раньше при отключении), игроки получают `room:closed`.
6. Рекордер/replay: отключение ведущего пишется как `disconnect`, reclaim — как `input` (`room:reclaim_host`).
   Replay должен давать тот же `final.stateHash` для: (а) сброс ведущего посреди фазы + reclaim + конец матча + `room:leave`;
   (б) сброс без возврата → закрытие по grace. Токен в replay: запиши его в заголовок лога (`hostToken`) и передай через
   `forceRoom` (токен мёртвой комнаты не секрет). Срабатывание grace-таймера не должно ломать порядок `fireNext`
   для таймеров игры (сделай fireNext/хук однозначными, например по ключу таймера). Старые фикстуры `docs/replays/*.json`
   (version 1) должны проигрываться как раньше.
7. `server/scripts/check-recorder.mjs`: теперь лог пишется при `room:leave` ведущего (и при grace), а не при disconnect —
   поправь скрипт, сохранив смысл проверки. Остальные smoke-скрипты только при необходимости.
8. Новый `server/scripts/check-host-reconnect.mjs` (in-process через `tsx`-импорт TS или через сокеты на `SMOKE_URL`) —
   печатает `HOST RECONNECT CHECK PASSED`, проверяет: комната жива после отключения ТВ; `hostConnected=false` у игроков;
   таймер фазы не истекает во время паузы и `timerEndsAt` сдвинут после возврата; неверный токен и игрок без токена
   получают отказ; верный токен восстанавливает ведущего и полное состояние (seq монотонен); `room:create` ack
   содержит `hostToken`, а ни одно `room:state` не содержит токен; grace (короткий, через виртуальные часы in-process)
   закрывает комнату.

## Критерии приёмки

Все проверки зелёные. `tests/bots/bot-match.ts` и `tests/replay/clock-drift.ts` в этой задаче НЕ запускаются —
они завершают партию отключением ведущего и будут адаптированы QA следующей задачей (не трогай `tests/**`).

## Failure behavior

- Нужно менять `server/games/**` → `status: "blocked"` с объяснением.
- Нужна ломающая правка протокола → `status: "escalate"`, `category: "protocol"`.
- Влияние на баланс/длительности → `status: "escalate"`, `category: "balance"`.

## Output

Только `structured_output` по схеме, `role: "backend-engineer"`; в `summary` перечисли изменения протокола.
