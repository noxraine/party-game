---
id: n210-limits-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/games/**
  - server/scripts/**
  - shared/src/**
allow_shared: true
allow_balance: true
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
  - server/scripts/test-balance-mechanics.mjs
max_wall_time: 25m
max_tool_calls: 80
max_turns: 50
---

## Цель

Решение владельца t66u/t70u: игра поддерживает **от 2 до 10 игроков**. Этот шаг — только сервер и `shared/src`. Клиенты (`client-*`) и тесты (`tests/**`) не трогать. Числа котла в этом шаге **не меняются** (k=110, τ=0.5 для всех N) — подбор будет позже, здесь только инфраструктура.

Все новые константы — в `shared/src/types.ts`, с комментарием `// предварительно, t70u, на утверждение владельца` (кроме MIN/MAX — у них «решение владельца t66u»).

### 1. Лимиты комнаты

- `MAX_PLAYERS = 10` (было 8) и новая `MIN_PLAYERS = 2`.
- `joinRoom` (server/src/rooms.ts) — кап по `MAX_PLAYERS` (уже есть, проверь).
- `PLAYER_EMOJI` — расширить до 10 разных эмодзи (добавь 2 животных в конец, порядок первых 8 не менять, чтобы replay не сдвинулся).
- Старт матча (`game:start` и `game:next` в server/src/commands.ts, `startMatch` в server/games/match.ts): нужно **не меньше `MIN_PLAYERS` подключённых** игроков. Текст ошибки: `Нужно минимум 2 игрока` (собери из константы). Проверка — до `selectRounds`, чтобы неудачная попытка не потребляла ГПСЧ комнаты.
- Обязательно: `rg` по `tests/**` и `server/scripts/**` — где матч стартует с 1 подключённым игроком. В `server/scripts/**` поправь сам (смоуки должны остаться зелёными). Для `tests/**` — не правь, а перечисли файлы и строки в отчёте (их поправит QA).

### 2. Мини-игры и минимальное число игроков

Сейчас каждый `startRound` возвращает ничего при `connected.length < 2`, а `match.advance` уже пропускает игру, если фаза не сменилась.
- Новая таблица `MINIGAME_MIN_PLAYERS` в shared: `focal-points: 2, prisoners-dilemma: 2, profit-sharing: 2, who-in-room: 3, fake-artist: 3` (при N=2 «кто в комнате» вырождается в ничью 1:1 с нулевым итогом, а «фальшивый художник» — фальшивка всегда уходит с +15, т.к. второй игрок знает, кто фальшивка, и голоса делятся 1:1).
- `startRound` в who-in-room.ts и fake-artist.ts — порог из таблицы (вместо `< 2`). Остальные — тоже из таблицы (значение 2, поведение прежнее).
- `selectRounds` (rotation.ts): добавь необязательный аргумент — число подключённых игроков; в пул попадают только игры с `MINIGAME_MIN_PLAYERS[g] <= n`. При n ≥ 3 пул и порядок вызовов `roomRandom` **ровно прежние** (replay-хеши не должны измениться). `startMatch` передаёт число подключённых.
- Если пул меньше числа раундов — просто меньше раундов (как сейчас при исчерпании пула).

### 3. «Раздел прибыли» при N=2 (флаг)

При двух участниках правило «принято, если за ≥ 1/2» вырождается: голос самого диктатора даёт ровно 1/2, предложение проходит всегда, диктатор забирает всё.
- Флаг `PROFIT_TWO_PLAYER_UNANIMOUS = true` (предварительно, t70u): если участников ровно 2 и флаг включён — предложение принимается только при «за» от обоих (классический «ультиматум»). При N ≥ 3 правило прежнее, байт-в-байт.
- Реализация — в `endVoting` (profit-sharing.ts), одна понятная ветка.

### 4. Таблица параметров котла по N (инфраструктура, числа прежние)

- В shared: `TRAGEDY_POT_PARAMS_BY_N: Readonly<Record<number, { k: number; margin: number }>>` для N=2..10, **все значения сейчас `{ k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN }`** (110 / 0.5). Функция `potParamsForN(n)` в shared: значение из таблицы, при N вне 2..10 — ближайший край (N≤1 → запись N=2, N>10 → N=10).
- В tragedy-of-commons.ts: `adaptiveLimitFromInsights` и `calculatePot` берут k и margin из `potParamsForN(N)`, где N = число записей (подключённые игроки снимка). Приоритет: явный `params` (тесты) > `potParamsOverride` (setPotParamsForSim, только PARTY_GAME_SIM=1) > таблица по N. `P_min = TRAGEDY_POT_MIN` без изменений. Защита setPotParamsForSim остаётся как есть.
- Поведение при текущих значениях таблицы должно совпадать байт-в-байт с прежним (никакие эталоны/replay не меняются).
- Проверь `rg`: больше нигде в server/ лимит котла не считается напрямую от `POT_LIMIT_SQRT_COEFF`/`TRAGEDY_POT_MARGIN`; если считается — переведи на `potParamsForN`. В `server/scripts/test-balance-mechanics.mjs` добавь одну проверку: `potParamsForN(n)` для n=2..10 возвращает 110/0.5, и n=1 → как n=2, n=11 → как n=10.

### Отчёт

- Список изменённых файлов и констант (старое → новое значение).
- Список мест в `tests/**`, где старт с 1 игроком или зашито `8`/`MAX_PLAYERS` (для QA).
- Подтверди, что при n ≥ 3 `selectRounds` вызывает `roomRandom` столько же раз и в том же порядке.
