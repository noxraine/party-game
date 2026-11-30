---
id: bot-findings-fix
role: backend-engineer
allowed_paths:
  - server/src/**
allow_shared: false
allow_balance: false
checks:
  - server/scripts/smoke-sync.mjs
  - server/scripts/check-determinism.mjs
  - server/scripts/check-recorder.mjs
  - tests/replay/clock-drift.ts
  - tests/replay/replay.test.ts
  - tests/bots/bot-match.ts
max_wall_time: 25m
max_tool_calls: 120
max_turns: 70
---

## Цель

Починить два бага, найденных бот-прогоном (QA, `tests/bots/bot-match.ts`, `tests/replay/clock-drift.ts`).
Баланс, длительности фаз и игровые правила не меняются. Код игр (`server/games/**`) не трогаем.

## Баг 1 (critical): сервер падает на мусорном payload

`focal:answer {answer: 42}` → `TypeError: raw.trim is not a function` (server/games/focal-points.ts:118),
необработанное исключение убивает процесс. Аналогичный риск у любых не-строк/не-чисел.

Сделать в `server/src/commands.ts` (до вызова игровой функции, внутри `dispatch`):
- проверка типов payload для каждой команды; при несоответствии вернуть
  `{ ok: false, error: 'Некорректные данные' }` без изменения состояния:
  - строки: `room:join` code/name (name может отсутствовать → ''), `focal:answer` answer, `who:vote` targetId,
    `fakeartist:draw` image, `tragedy:peek` targetId;
  - `pd:choose` choice — строка (значение проверяет игра);
  - конечные числа (`Number.isFinite`): `auction:bid` bid, `tragedy:declare`/`tragedy:request` share,
    `fakeartist:vote` number;
  - `profit:vote` accept — boolean; `profit:propose` shares — посмотри тип `ProfitProposalPayload`
    в shared/src и проверь форму (массив/объект конечных чисел);
  - `room:create` duration — undefined или число; payload не-объект (null, число, строка) → для команд с payload ошибка.
  Диапазоны/значения не проверяй сам — это делает игра (не дублируй и не меняй лимиты).
- `server/src/index.ts`: обёртка над каждым socket-обработчиком — `try/catch`, при исключении
  `console.error` и `ack?.({ ok: false, error: 'Внутренняя ошибка сервера' })`; процесс не должен падать.

## Баг 2 (major): replay-хеш не совпадает — неатомарное время

Рекордер берёт `t` одним вызовом `getClock().now()`, игровая логика в том же dispatch — другими (real clock,
Date.now() может сдвинуться на 1+ мс). В replay все чтения равны записанному `t` → другой `serverTime` → другой хеш.
Аналогично `realClock.setTimer`: `timerFiredHook(roomCode, Date.now())` и чтения внутри `fn()` расходятся.

Сделать в `server/src/runtime.ts`:
- `withFrozenNow<T>(fn: () => T): T` — на время `fn` `realClock.now()` возвращает одно значение,
  зафиксированное при входе (вложенные вызовы используют внешнее значение). Для виртуальных часов — просто `fn()`.
- `realClock.setTimer`: срабатывание выполняется внутри `withFrozenNow` (и хук, и `fn` видят одно время).
- `commands.ts`: тело `dispatch` (включая `recordInput`) и `disconnect` (включая `recordDisconnect`/`finalize`)
  выполняются внутри `withFrozenNow`.
- Проверь, нет ли других мест, где рекордер (`final.t`, `startedAt`) и состояние читают время раздельно.

## Критерии приёмки

- `tests/replay/clock-drift.ts` печатает `no clock drift detected` и проходит.
- `tests/bots/bot-match.ts` проходит: `BOT MATCH PASSED`, `REPLAY OK <hash>`, `GARBAGE PROBES PASSED`.
- Все прежние проверки зелёные; поведение игры (кроме отказа на мусорный payload) не меняется.
- Тесты в `tests/**` не меняешь (вне белого списка). Если тест ошибочен — опиши в findings.

## Failure behavior

- Если для фикса нужно менять `server/games/**` или `shared/**` — не меняй, `status: "blocked"`, опиши почему.
- Если починка требует менять баланс/длительности — `status: "escalate"`, `category: "balance"`.

## Output

Только `structured_output` по схеме, `role: "backend-engineer"`.
