---
id: fixes-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
  - docs/balance/sim/**
  - server/src/replay/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - tests/tragedy-pot/fixes-tragedy.ts
  - tests/tragedy-pot/calculate-pot.ts
  - tests/tragedy-pot/disconnect-rule.ts
  - tests/tragedy-pot/sim-isolation.ts
  - tests/bots/players-2-10-match.ts
  - tests/replay/replay.test.ts
  - tests/replay/tragedy-events.test.ts
  - server/scripts/test-balance-mechanics.mjs
max_wall_time: 40m
max_tool_calls: 90
max_turns: 60
---

## Цель

Ночная автономия владельца (t73u). В ветку уже внесены (продакшн, shared, сервер, клиенты — **не трогать**):

1. **GRO-16a, таймер:** `TRAGEDY_EARLY_ON_DISCONNECT=true`, `TRAGEDY_DISCONNECT_EARLY_DELAY_MS=5000`. Если на стадии `declare` или `request` отключается последний неподавший и все оставшиеся подключённые уже подали, `tragedy.maybeEarlyAdvanceOnDisconnect(code)` (вызывается из `disconnect()` в `server/src/commands.ts`) ставит `timerEndsAt = now+5000`, заводит таймер перехода и выставляет `tragedy.allSubmittedEarly = true`. Если до конца таймера уже ≤ 5 с — ничего не меняется. Ключ `allSubmittedEarly` удаляется при переходе в reveal/request/results.
2. **GRO-16b, енот при всех нулях:** `RACCOON_RANDOM_VICTIM_ON_ALL_ZERO=true`. При взрыве и `totalRequests===0` жертва — случайный кандидат из `eligible` через сидированный ГПСЧ комнаты (`pickRandom(code, …)`), держатели енота исключены (если после исключения кандидатов нет — перевода нет). В остальных ветках поведение прежнее.
3. **Енот при N=2 выключен (предварительно):** `RACCOON_DISABLED_AT_TWO=true` — при `finalePlayers.length===2` перевода енота нет, `legacyTransfers` пуст.
4. **Котёл N=9 (предварительно):** `TRAGEDY_POT_PARAMS_BY_N[9] = { k: POT_LIMIT_SQRT_COEFF, margin: 0.4 }` (было 110/0.5). Остальные N без изменений: 2→110/0.3, 3..8→110/0.5, 10→120/0.4.
5. **GRO-15, замки:** `TragedyState.lockedPlayerIds?: readonly string[]` — публичное поле, только id зафиксировавших объявление на стадии `declare`, в порядке `room.players`, без сумм. Начальное значение `[]` в `startTragedy`; со стадии reveal ключ удалён.

Продакшн, `shared/**`, `server/**`, клиентов не менять. Если тест выявит баг продакшна — не подгоняй тест, остановись и опиши баг точно (файл, строка, ожидание/факт) в отчёте. Твой shell — только `node orchestration/lib/check.mjs <...>` и read-only `git`.

## 1. Новый тест `tests/tragedy-pot/fixes-tragedy.ts`

In-process, виртуальные часы (образец — `tests/tragedy-pot/disconnect-rule.ts`, `tests/host-reconnect/grace.ts`, `tests/bots/players-2-10-match.ts`; для сокетного пути — `tests/tragedy-pot/pot-flow.ts`). Печатай `ok:` по каждой проверке, exit 1 при любой ошибке. Проверки:

**Таймер 5 с (по каждой пунктом):**
- N=3, стадия `declare`: двое подали, третий отключается через `disconnect` (тот же путь, что в проде) → `timerEndsAt === now+5000`, `allSubmittedEarly===true`; после срабатывания таймера стадия `reveal`, ключа `allSubmittedEarly` в `tragedy` нет (`'allSubmittedEarly' in tragedy === false`).
- То же на стадии `request` → после таймера фаза `results`, ключа нет.
- Если отключается игрок, а кто-то из оставшихся ещё не подал — таймер не меняется, флага нет.
- Если до конца таймера ≤ 5 с (подвинь часы до последних 4 с) — `timerEndsAt` не меняется, флага нет.
- Отключился один из тех, кто уже подал, а неподавших нет и обычный ранний 2-секундный таймер уже идёт — `timerEndsAt` не увеличивается (не откладывает переход), не падает.
- Никто не подключён после отключения — без изменений, исключений нет.
- Обычное раннее продвижение после подачи последнего (2 с) работает как раньше и флаг не ставит.

**Енот (все нули):**
- N=4, у игрока енот (`artifact='raccoon_legacy'`; способ выдачи артефакта — как в `disconnect-rule.ts`), все запросы 0 → есть ровно один `legacyTransfers[0]`, `fromId` — не держатель енота; по перебору не менее 12 разных seed набор жертв содержит ≥ 2 разных игроков (то есть не «всегда первый в списке»).
- Детерминизм: один и тот же seed, два прогона → одна и та же жертва.
- Ветвь не-нулей: при ненулевых запросах и взрыве жертва — по-прежнему игрок с максимальным запросом; при спокойном котле — беднейший не-победитель (поведение не изменилось), ГПСЧ в ветке «не нули» не потребляется лишним вызовом (сравни по следующему `roomRandom`/результату с эталонным прогоном без енота-нулей, если это можно сделать без правок прода; иначе проверь косвенно через повторяемость).
- N=2 с енотом (в любой ветке, включая все нули и обычный взрыв): `legacyTransfers` пуст, инсайты не меняются от енота. N=3 с енотом — перевод работает (контроль).

**Таблица котла N=9:**
- `potParamsForN(9)` = 110/0.4; N=3..8 → 110/0.5; N=2 → 110/0.3; N=10 → 120/0.4. В матче N=9 (боты, можно использовать код из `players-2-10-match.ts`) `pot ≤ limit`, `limit = 110·√9 + gap/2`, `pot = clamp(floor(1.4·S), 100, limit)`.

**Замки:**
- Во время `declare` (сокетный путь pot-flow или in-process) после каждой подачи `tragedy.lockedPlayerIds` — id подавших в порядке `room.players`, длина = `declaredCount`; изначально `[]`.
- Приватность: сериализованные состояния ТВ и **всех** телефонов на стадии `declare` не содержат ни одного значения объявления (используй характерные числа вроде 37, 61, 83 и проверь, что в JSON нет `"share":`/этих значений рядом с объявлениями; `declarations` пуст, `pot===null`); поле `lockedPlayerIds` видят и ТВ, и игроки (оно публичное) и оно содержит только строки-id.
- На стадиях reveal, request, results ключа `lockedPlayerIds` нет.
- Игрок, зафиксировавший объявление и потом отключившийся, остаётся в `lockedPlayerIds`.

## 2. Эталоны (N=9)

- `tests/bots/players-2-10-match.ts` (`potParamsChecks`, ~строка 356): N=3..8 → 110/0.5, N=9 → 110/0.4 (комментарий «предварительно, t73u»). Все места теста, где котёл при N=9 считается от старого τ, переведи на `potParamsForN`.
- `tests/tragedy-pot/calculate-pot.ts`, `pot-flow.ts`, `disconnect-rule.ts`, `sim-isolation.ts`, `tests/balance/*`: найди ожидания котла при N=9, зашитые от `TRAGEDY_POT_MARGIN`, и переведи на `potParamsForN(n)`. N≠9 не менять. Пример: «все подали» при N=9 теперь τ=0.4.
- `tests/balance/pot-margin-sweep-run.ts`: временный эталон t70u для N=9 в `T70U_REFS`: старое `9: 0.595` → `9: 0.643` (новый, предварительно t73u; старое значение 0.595 оставь комментарием для отката; по аналитику 64.3% [61.3; 67.3]). Сетку/правило проверки (эталон внутри 95% ДИ Вальда) не менять. Строку `9: [0.55, 0.75]` (~273) не трогать, если это дизайн-диапазон.
- `tests/balance/pot-margin-sweep-reg-t70u.ts`: `SWEEP_NS='2,9,10'`, `SWEEP_MARGINS='0.3,0.4,0.5'`, `SWEEP_KS='110,120'`. Запусти короткий прогон: `node orchestration/lib/check.mjs tests/balance/pot-margin-sweep-reg-t70u.ts` — эталоны N=2, 9, 10 сходятся (артефакты идут в /tmp). Если N=9 не сходится, **не подгоняй число**: остановись и сообщи факт с ДИ (эскалация balance).

## 3. Replay

- Запусти `tests/replay/replay.test.ts` и `tests/replay/tragedy-events.test.ts`. Хеши фикстур `docs/replays/*.json` могут разойтись: (а) таблица N=9 (матчи с 9 игроками, если есть), (б) расход ГПСЧ при всех нулях с енотом, (в) отключение на стадиях declare/request (фикстуры `host-drop`, `player-drop`), (г) новые поля `lockedPlayerIds`/`allSubmittedEarly` в состоянии, если они входят в хеш. Для каждого расхождения установи причину; если она связана с (а)–(г) — пересними через `node orchestration/lib/check.mjs tests/replay/refresh-stale-fixtures.ts` (сценарии и SERVER_SEED не менять) и перечисли в отчёте имя фикстуры и старый/новый stateHash. DESYNC, не объяснимый (а)–(г), — не переснимать, остановись и сообщи.
- После переснятия запусти `replay.test.ts` ещё два раза подряд: хеши должны быть одинаковыми все 3 из 3 запусков.
- Если `docs/replays/README.md` содержит таблицу хешей — обнови её.

## Отчёт

Список изменённых/новых тестов; результат каждой проверки; таблица replay (до/после по фикстурам и причина); результат короткого прогона эталонов N=2/9/10; найденные баги продакшна (если есть).
