---
id: determinism-runtime
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/games/**
  - server/scripts/**
allow_shared: false
allow_balance: false
checks:
  - server/scripts/smoke-sync.mjs
  - server/scripts/check-determinism.mjs
max_wall_time: 25m
max_tool_calls: 140
max_turns: 70
---

## Цель

Сделать сервер детерминируемым для будущего replay, НЕ меняя поведение игры: все случайные выборы
идут через сидируемый ГПСЧ комнаты, всё время и все таймеры — через инжектируемые часы.
Это чистый рефакторинг: числа, длительности, правила, порядок фаз не меняются.

## Контекст

- Случайность сейчас: `Math.random()` в `server/games/{focal-points,who-in-room,rotation,fake-artist,profit-sharing}.ts`
  (тасовки, выбор фальшивого художника, диктатора, ротации), `randomInt` в `server/src/rooms.ts` (код комнаты).
  Проверь `grep -rn "Math.random\|randomInt\|randomUUID" server` — ничего не должно остаться в игровой логике.
- Время сейчас: `Date.now()`, `setTimeout`/`clearTimeout` (и `setInterval`, если есть) по всему `server/games/**`, `server/src/rooms.ts`, `server/src/index.ts`.

## Что сделать

1. `server/src/runtime.ts`:
   - Часы: `interface Clock { now(): number; setTimer(roomCode: string, fn: () => void, ms: number): TimerHandle; clearTimer(h: TimerHandle | undefined | null): void }`.
     `realClock` — `Date.now` + `setTimeout`. `setClock(c)` / `getClock()` — для подмены в replay.
     Хук `onTimerFired?: (roomCode: string, t: number) => void` — вызывается реальными часами ПЕРЕД
     колбэком таймера (нужен рекордеру; по умолчанию пусто). Экспортируй `setTimerFiredHook(fn)`.
   - `createVirtualClock(startMs)`: `now()`, `setTimer` (кладёт в очередь с `due = now + ms`, порядок — due, затем порядок создания),
     `clearTimer`, `advanceTo(t)` (двигает время БЕЗ запуска таймеров), `fireNext(): boolean` (выставляет время = due
     ближайшего, если оно больше текущего, удаляет из очереди, вызывает колбэк), `pendingCount()`.
   - ГПСЧ: `mulberry32`-подобный `createRng(seed: number): () => number`. Реестр по комнате:
     `initRoomRng(code, seed)`, `roomRandom(code): number` (в [0,1)), `dropRoomRng(code)`.
     Если ГПСЧ комнаты не инициализирован — бросай ошибку (чтобы не было тихого `Math.random`).
   - Генератор кодов комнат и сидов: `serverRandom()` — отдельный ГПСЧ процесса, сид из `process.env.SERVER_SEED`
     или из `crypto.randomInt` один раз при старте.
2. `server/src/rooms.ts`: `createRoom(hostId, duration, opts?: { code?: string; seed?: number })` — если `opts` не заданы,
   код и `seed` берутся из `serverRandom()`; сид сохраняется (экспортируй `getRoomSeed(code)`) и инициализирует
   ГПСЧ комнаты. При закрытии — `dropRoomRng`.
3. Все игры и `rooms.ts`/`index.ts`: `Math.random()` → `roomRandom(code)`; `Date.now()` → `getClock().now()`;
   таймеры → `getClock().setTimer(code, …)` / `clearTimer`. HTTP-health и `time:sync` могут остаться на `Date.now()`.
   Каждый существующий таймер по-прежнему очищается в `cleanupRoom`.
4. Самопроверка (оставь как скрипт): `server/scripts/check-determinism.mjs` (импортирует TS напрямую, без сокетов):
   - ГПСЧ с одним сидом даёт одну последовательность; virtual clock запускает таймеры в порядке due.
   - Печатает `DETERMINISM CHECK PASSED`.

## Разрешённые пути

`server/src/**`, `server/games/**`, `server/scripts/**`.

## Критерии приёмки

- [ ] Ни одного `Math.random`/`randomInt` в `server/games/**` и `server/src/rooms.ts`; `Date.now`/`setTimeout` в игровой логике только через часы.
- [ ] `typecheck`, `build`, все смоуки (`smoke`, `smoke:fake`, `smoke:profit`, `smoke-sync`, `bench-hash`) проходят — поведение не изменилось.
- [ ] Ни одна UPPER_CASE-константа баланса/таймеров не изменена.

## Out of scope

- Диспетчер команд, рекордер, replay-раннер (следующие задачи).
