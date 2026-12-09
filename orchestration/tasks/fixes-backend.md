---
id: fixes-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/games/**
  - server/scripts/**
allow_shared: true
allow_balance: true
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
  - server/scripts/test-balance-mechanics.mjs
max_wall_time: 15m
max_tool_calls: 70
max_turns: 45
---

## Цель

Пакет правок «Трагедии общин» (ночная автономия владельца t73u: всё обратимо — новое поведение за константами в `shared/src/types.ts`, прежние значения записаны комментариями «откат»). Клиенты и тесты не трогать (отдельные задачи). Шесть пунктов:

### 1. Таймер раскрытия (GRO-16a, владелец t56u)

Сейчас при отключении игрока сервер не пересматривает ранний переход: `disconnect()` в `server/src/commands.ts` вызывает `focal.maybeEarlyReveal`, `fake.maybeEarlyDraw`, `profit.maybeEarlyVote`, но не трагедию.

- В `shared/src/types.ts` добавь (рядом с `TRAGEDY_EARLY_DELAY_MS`):
  - `export const TRAGEDY_EARLY_ON_DISCONNECT = true;` — флаг; комментарий «откат: false — отключение не ускоряет таймер».
  - `export const TRAGEDY_DISCONNECT_EARLY_DELAY_MS = 5_000;`
- В `TragedyState` добавь необязательное публичное поле `allSubmittedEarly?: boolean` (без значений игроков): «true, пока идёт 5-секундный отсчёт после того, как отключился последний неподавший».
- В `server/games/tragedy-of-commons.ts` добавь `export function maybeEarlyAdvanceOnDisconnect(code: string): void`. Логика та же, что у `maybeEarlyAdvance` (стадии `declare` и `request`; все подключённые уже подали; подключённых ≥ 1), но:
  - действует только при `TRAGEDY_EARLY_ON_DISCONNECT`;
  - заводит таймер на `TRAGEDY_DISCONNECT_EARLY_DELAY_MS` вместо `TRAGEDY_EARLY_DELAY_MS`;
  - если до конца текущего таймера уже ≤ 5 с — ничего не меняет и поле не выставляет;
  - выставляет `timerEndsAt = now + 5000`, `serverTime`, `allSubmittedEarly: true` в `room.game.tragedy`;
  - поле `allSubmittedEarly` удаляется (ключ удаляется, а не присваивается `undefined`) при переходе в `reveal`, `request`, `results` (`beginRevealStage`, `beginRequestStage`, `resolve`) и при старте нового акта (`startTragedy` не должен его содержать).
  - Таймер хранится в `stageTimers` и очищается так же, как остальные (`clearTimer`/`cleanupRoom`).
- В `server/src/commands.ts`, `disconnect()` (ветка игрока): сразу после `focal.maybeEarlyReveal(...)`, `fake.maybeEarlyDraw(...)`, `profit.maybeEarlyVote(...)` вызови `tragedy.maybeEarlyAdvanceOnDisconnect(roomCode)`. Это путь, который проигрывает replay, детерминизм сохраняется (часы только `getClock()`).
- Обычный ранний переход после подачи последнего (2 с) не менять.

### 2. Енот при всех нулях (GRO-16b)

В `shared/src/types.ts`: `export const RACCOON_RANDOM_VICTIM_ON_ALL_ZERO = true;` — «откат: false — жертва первая в списке (прежнее поведение)».

В `resolve` (`tragedy-of-commons.ts`), блок енота: при взрыве жертва — игрок с максимальным `effectiveRequest` (`sort` стабилен → при всех нулях берётся первый в списке). Если `RACCOON_RANDOM_VICTIM_ON_ALL_ZERO` и `totalRequests === 0` (все запросы 0): жертву выбирать **случайно** из `eligible` (кандидаты R4/R7) через `pickRandom(code, …)` — это сидированный ГПСЧ матча (`roomRandom`), не `Math.random`. Среди кандидатов исключи держателей енота, если после этого кто-то остаётся (иначе жертвы нет и перевода нет). Порядок кандидатов — порядок `finalePlayers`, чтобы replay оставался детерминированным. Во всех остальных ветках (не нули) поведение и расход ГПСЧ без изменений. Расход ГПСЧ ровно один вызов `roomRandom` только в ветке «все нули».

### 3. Енот при N=2 (отключён, ПРЕДВАРИТЕЛЬНО)

В `shared/src/types.ts`: `export const RACCOON_DISABLED_AT_TWO = true;` с комментарием: «предварительно, t73u (ночная автономия), на утверждение владельца: енот не работает при N=2 — при двух игроках он всегда качает единственного соперника и усиливает лидера (отчёт docs/balance/2026-12-08-players-2-10.md §7, В2). откат: false».

В `resolve`: условие блока енота `finalePlayers.length > 1` дополни: `&& !(RACCOON_DISABLED_AT_TWO && finalePlayers.length === 2)`. (N считается по `finalePlayers`.) Артефакт при N=2 раздаётся как прежде, просто перевода нет; `legacyTransfers` пуст. Больше ничего не менять.

### 4. Таблица котла, N=9 (ПРЕДВАРИТЕЛЬНО)

В `shared/src/types.ts`, `TRAGEDY_POT_PARAMS_BY_N`, запись `9`:
`9: { k: POT_LIMIT_SQRT_COEFF, margin: 0.4 }, // предварительно, t73u, на утверждение владельца: альтернатива аналитика k110/τ0.4 (взрывы 64.3%, cap 42.1%); было { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN } (110/0.5: взрывы 59.5%, cap 46.7%, хрупко), отчёт 2026-12-08-players-2-10 §4.3`.
Остальные записи не менять. В комментарий «откат» над таблицей допиши: «и запись 9 к { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN }».

В `server/scripts/test-balance-mechanics.mjs` (проверка `potParamsForN`): ожидать 9 → 110/0.4 (комментарий «предварительно t73u»); 3..8 → 110/0.5; 2 → 110/0.3; 10 → 120/0.4. Любые другие ожидания котла при N=9 в `server/scripts/smoke*.mjs` пересчитать через `potParamsForN`.

### 5. Замки игроков на ТВ (GRO-15) — протокол и сервер

- `TragedyState.lockedPlayerIds?: readonly string[]` — публичное поле (идёт всем: ТВ и телефонам): id игроков, зафиксировавших объявление на стадии `declare`, в порядке `room.players`. **Только id, никаких сумм.** Комментарий о приватности обязателен.
- `startTragedy`: в начальном `tragedy` — `lockedPlayerIds: []`.
- `submitDeclaration`: в том же `updateRoom`, где растёт `declaredCount`, выставляй `lockedPlayerIds` = `room.players.filter(p => roomDeclarations.has(p.id)).map(p => p.id)`.
- `beginRevealStage` (и далее) — поле удаляется из `tragedy` (ключ не остаётся). В `position`/`request`/`results` его нет.
- Проверь `server/src/index.ts` (`viewFor`/`broadcast`): поле должно проходить как есть и для ТВ, и для игроков, без значений объявлений. `shared/src/sync.ts`: если там есть явный список/сравнение полей `TragedyState` для патчей и хеша — дополни новыми полями `lockedPlayerIds`, `allSubmittedEarly`, чтобы синхронизация и хеш состояния их учитывали.

### 6. Границы

Не менять: клиентов, тесты, replay-фикстуры, правила победы, формулу котла, остальные записи таблицы. Минимальный дифф. Все новые константы — только в `shared/src/types.ts` с комментарием-откатом.

Проверки: typecheck, build, smoke, smoke:fake, smoke:profit, test-balance-mechanics — зелёные. Отчёт: список изменений по пунктам 1–5, точные имена констант/полей, старые значения для отката.
