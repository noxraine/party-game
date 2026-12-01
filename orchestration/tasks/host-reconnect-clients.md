---
id: host-reconnect-clients
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
max_wall_time: 20m
max_tool_calls: 100
max_turns: 60
---

## Цель

Клиенты поддерживают переподключение ТВ: ТВ восстанавливает роль ведущего по токену, телефоны показывают
«Ждём ТВ…», пока ведущего нет. Протокол уже готов (backend), `shared/**` не трогаем.

## Контекст (протокол, уже на сервере)

- ack `room:create` теперь содержит `hostToken?: string` (только у создателя).
- `room:reclaim_host`, payload `{ code, token }`, ack `{ ok, code? , error? }`. При успехе сервер сам шлёт полное состояние.
- `Room.hostConnected?: boolean` (undefined у старого сервера — трактуй как true), `Room.hostGraceEndsAt?: number | null`.
- Пока ведущего нет, таймеры фаз на сервере на паузе; после возврата `timerEndsAt` сдвигается.
- `client-host/src/lib/sync.ts` (`useRoomSync`): при reconnect сбрасывает трекер и просит полное состояние;
  `client-player/src/lib/sync.ts` — переподключение игрока через `dvorik:code`/`dvorik:name`.
- Время сервера: `client-*/src/lib/time.ts`.

## Что сделать

1. client-host:
   - после успешного `room:create` сохранить `{ code, token }` в `localStorage['dvorik:host']`;
   - при каждом (пере)подключении сокета и при загрузке страницы, если сохранена сессия, сначала
     `room:reclaim_host`; при `ok` — сброс трекера и полное состояние (не создавать новую комнату);
     при отказе — удалить `dvorik:host` и показать обычный стартовый экран;
   - `room:request_full_state` после reconnect отправлять только после успешного reclaim (до него сокет — не ведущий);
   - при `room:closed` и явном выходе/сбросе — удалить `dvorik:host`;
   - токен никогда не выводить на экран, в URL, в QR и в логи консоли (сейчас в консоль пишется весь ack `room:create`
     — убери из лога `hostToken`).
2. client-player:
   - если `room.hostConnected === false` — поверх текущего экрана оверлей «Ждём ТВ…» с обратным отсчётом до
     `hostGraceEndsAt` (по серверному времени), таймер фазы на это время скрыть/заморозить;
     ввод (ответы, рисунок) не блокировать — сервер их принимает;
   - при `room:closed` поведение прежнее.
3. Типы, сборка и существующее поведение без изменений, когда `hostConnected` не `false`.

## Критерии приёмки

typecheck и build зелёные; в отчёте перечисли изменённые компоненты и как проверял.

## Output

Только `structured_output` по схеме, `role: "frontend-engineer"`.
