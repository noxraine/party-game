---
id: state-sync-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/scripts/**
allow_shared: true
allow_balance: false
checks:
  - server/scripts/smoke-sync.mjs
max_wall_time: 25m
max_tool_calls: 120
---

## Цель

Добавить целостность синхронизации состояния: каждое `room:state`, отправленное сокету, несёт
номер версии комнаты `seq` и хеш ровно того отфильтрованного представления, которое получил этот
сокет. Клиент по ним обнаруживает пропуск/перестановку/порчу и запрашивает полное состояние.
Эта задача — сервер + общий модуль + смоук. Клиенты (React) сделает frontend-engineer следующей
задачей, поэтому общий модуль должен быть пригоден и для браузера, и для Node.

## Контекст

- `server/src/index.ts`, функция `broadcast(room)`: per-socket фильтрация (`hideWord`, `artifact`, `profit`).
- `shared/src/events.ts`: `ServerToClientEvents['room:state']: (room: Room) => void`, `ClientToServerEvents`.
- `shared/src/index.ts` реэкспортирует модули shared; пакет потребляется как TS-исходник (Vite и tsx).
- Смоуки — `server/scripts/*.mjs`, запускаются через tsx, поэтому могут импортировать `@party-game/shared`.

## Что сделать (контракт протокола — делай ровно так)

1. Новый модуль `shared/src/sync.ts` (без зависимостей, без Node-API, работает в браузере):
   - `canonicalJson(value: unknown): string` — детерминированный JSON: ключи объектов отсортированы,
     `undefined`-поля пропускаются как в `JSON.stringify`, массивы по порядку.
   - `hashState(value: unknown): string` — FNV-1a 64-bit (через BigInt) от `canonicalJson`, 16 hex-символов.
   - `interface StateMeta { seq: number; hash: string; full: boolean }`.
   - `class SyncTracker` (чистая логика, без socket.io): `accept(state, meta)` возвращает
     `{ status: 'ok' | 'resynced' | 'gap' | 'stale' | 'hash_mismatch' | 'no_meta'; expected?: number }`:
     - `meta` нет → `no_meta` (старый сервер; состояние применять как раньше);
     - пересчитанный `hashState(state) !== meta.hash` → `hash_mismatch` (не применять, нужен resync);
     - `meta.full === true` и `meta.seq >= lastSeq` → `resynced` (принять, `lastSeq = meta.seq`, сбросить ожидание);
     - первое состояние (lastSeq не задан) → `ok`;
     - `meta.seq === lastSeq + 1` → `ok`;
     - `meta.seq > lastSeq + 1` → `gap` (не применять, ждать resync); `meta.seq <= lastSeq` → `stale`.
     - Пока ждём resync, неполные состояния не принимаются (снова `gap`), чтобы не скакать.
     - `reset()` — для переподключения. Поле/геттер `lastSeq`.
   - Экспорт из `shared/src/index.ts`.
2. `shared/src/events.ts` (обратно совместимо — только добавления):
   - `'room:state': (room: Room, meta?: StateMeta) => void` (второй аргумент опционален: старые клиенты его игнорируют);
   - новое клиентское событие `'room:request_full_state': (ack?: (res: Ack) => void) => void`.
3. Сервер:
   - Счётчик `seq` на комнату (монотонный, стартует с 1 при первом broadcast, удаляется при закрытии комнаты).
     Один вызов `broadcast(room)` = один инкремент; все сокеты получают один и тот же `seq`.
   - Хеш считается от объекта, который реально уходит этому сокету (после фильтрации), и уходит
     вторым аргументом: `socket.emit('room:state', view, { seq, hash: hashState(view), full: false })`.
   - Обработчик `room:request_full_state`: если сокет в комнате — отправить ТОЛЬКО ему текущее
     отфильтрованное представление с текущим `seq` (без инкремента) и `full: true`; ack `{ ok: true }`.
     Иначе ack `{ ok: false, error }`. Фильтрация — той же функцией, что и broadcast (вынеси
     построение view в функцию `viewFor(room, socket)`; приватность не должна разойтись).
   - Переподключение игрока (`room:join` с тем же именем) уже вызывает broadcast — этого достаточно.
4. Смоук `server/scripts/smoke-sync.mjs` (1 ТВ + 3 игрока, `SMOKE_URL`), импортирует `SyncTracker`/`hashState`
   из `@party-game/shared`:
   - во время короткой партии все `room:state` у каждого сокета имеют `meta`, `seq` строго растёт на 1,
     хеш совпадает с `hashState(view)`; ТВ и игроки получают одинаковые `seq` для одного broadcast;
   - принудительный пропуск: один из игроков-трекеров намеренно не передаёт одно сообщение в `accept`
     → следующий даёт `gap` → тест шлёт `room:request_full_state` → ответ `full: true`, трекер `resynced`,
     дальше снова `ok`;
   - испорченный хеш (подменить поле в копии состояния) → `hash_mismatch`;
   - переподключение игрока (disconnect + новый сокет + `room:join` тем же именем) → трекер `reset()`,
     `room:request_full_state` → `resynced`, дальше `ok`;
   - приватность не ухудшилась: ТВ не получает `fakeArtist.word` (если фаза выпала — не обязательно ждать её).
   - Ожидаемые в тесте ситуации логируй как `expected-gap:` / `expected-mismatch:`. Префикс `DESYNC:` печатай
     только при НЕожиданном расхождении (это критический маркер для оркестратора).
   - Печатает `SYNC SMOKE PASSED`, укладывается в 2 минуты.

## Разрешённые пути

`server/src/**`, `server/scripts/**`, `shared/src/**` (разрешено этой задачей; protocol gate).

## Критерии приёмки

- [ ] `typecheck`, `build`, все смоуки и `server/scripts/smoke-sync.mjs` проходят.
- [ ] Изменения протокола только аддитивные; `Room` и существующие события не меняются.
- [ ] Фильтрация view для broadcast и для full-state — одна функция.

## Out of scope

- Клиенты `client-host`, `client-player` (следующая задача).
- Числа баланса, таймеры, правила. Replay/детерминизм — отдельная задача.
