---
id: state-sync-clients
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks: []
max_wall_time: 20m
---

## Цель

Подключить проверку целостности состояния в оба клиента: ТВ (`client-host`) и телефон (`client-player`).
Сервер уже присылает `room:state` вторым аргументом `meta: StateMeta { seq, hash, full }` и принимает
`room:request_full_state`. Логика — в `SyncTracker` из `@party-game/shared` (`shared/src/sync.ts`, только чтение).

## Контекст

- `client-host/src/App.tsx` и `client-player/src/App.tsx`: `socket.on('room:state', onState)` → `setRoom(next)`.
- `client-*/src/lib/socket.ts`: общий сокет, `reconnection: true`.
- Телефон: при обрыве сокета сервер теряет привязку игрока; повторный `room:join` с тем же `code` и `name`
  (они лежат в `localStorage` `dvorik:code` / `dvorik:name` и в состоянии компонента) возвращает игрока.
  Сейчас автоматического повторного входа после переподключения нет.
- ТВ: при обрыве ТВ-сокета сервер закрывает комнату (так задумано, не меняем) — на ТВ нужен только трекер.

## Что сделать

1. Общий хук в каждом клиенте, например `src/lib/sync.ts` → `useRoomSync(onRoom)` (код в двух клиентах
   может быть одинаковым — общего пакета для React у нас нет, `shared/src` трогать нельзя):
   - один `SyncTracker` на сокет; `room:state` (room, meta) → `tracker.accept(room, meta)`:
     - `ok` / `resynced` / `no_meta` → применить состояние;
     - `gap` / `stale` / `hash_mismatch` → НЕ применять; для `gap` и `hash_mismatch` отправить
       `room:request_full_state` (не чаще одного запроса в 1 с, пока ждём ответ); `stale` — просто игнорировать;
     - при `gap`/`hash_mismatch` писать в консоль `console.warn('DESYNC: <client> <status> expected=<n> got=<seq>')`
       только в dev (`import.meta.env.DEV`) или если `localStorage['dvorik:debug-sync'] === '1'`.
   - На `connect` после предыдущего `disconnect` (переподключение): `tracker.reset()`; на телефоне — если игрок
     был в комнате, повторить `room:join` с тем же code/name, затем `room:request_full_state`; на ТВ —
     `room:request_full_state`, если комната была.
   - `room:closed` / выход → `tracker.reset()`.
2. Заменить текущие подписки `room:state` в обоих `App.tsx` на хук, не меняя остальную логику UI.

## Критерии приёмки

- [ ] `typecheck` и `build` проходят.
- [ ] Поведение с сервером без `meta` (`no_meta`) — как раньше.
- [ ] Никаких изменений в `server/**` и `shared/**`; новых зависимостей нет.

## Out of scope

- Визуальные индикаторы рассинхрона, изменения сервера и протокола.
