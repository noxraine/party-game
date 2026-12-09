---
id: tragedy-pot-tests-qa
role: qa-engineer
allowed_paths:
  - tests/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - tests/tragedy-pot/calculate-pot.ts
  - tests/tragedy-pot/pot-flow.ts
  - tests/tragedy-position/position-views.ts
max_wall_time: 35m
max_tool_calls: 120
max_turns: 70
---

## Цель

Тесты механики «котёл с запасом» (t40u). Продакшн уже реализован (`server/games/tragedy-of-commons.ts`:
`calculatePot`, стадия `reveal`, фиксация объявлений; `shared/src/types.ts`). Боты обновлены (`tests/lib/bot.ts`,
`tests/balance/strategies.ts`). Продакшн и протокол не трогать — только `tests/**`.
Если тест выявил расхождение с описанием ниже — **не подгоняй тест**, опиши в эскалации (это баг сервера).

Формула: `L0 = 85·√N + gap/2` по снимку подключённых при фиксации; `S = Σ` эффективных объявлений
(`double_request` ×2; подключён, но не подал → `floor(L0/N)`, `defaulted`, не ×2; отключён до фиксации — вне снимка);
`pot = min(L0, max(TRAGEDY_POT_MIN, floor((1+TRAGEDY_POT_MARGIN)·S)))`. В тестах бери константы из `@party-game/shared`,
не хардкодь 0.3/100 (они временные).

## 1. Unit: `tests/tragedy-pot/calculate-pot.ts` (in-process, без сокетов)

Покрыть `calculatePot` и путь через `startTragedy/submitDeclaration/submitRequest` с виртуальными часами
(как `tests/balance/engine.ts`):
- все объявили 0 → `pot = min(L0, TRAGEDY_POT_MIN)`; все запросили 0 → взрыв без победителя;
- все 100 → `pot = L0` (котёл упирается в лимит);
- промежуточная сумма → `floor((1+m)·S)`;
- `TRAGEDY_POT_MIN > L0` (через `setPotParamsForSim`) → pot = L0; после теста вернуть `setPotParamsForSim(null)`;
- `double_request` ×2 в S; сырое `share` в публичных `declarations`;
- не подал, но подключён → дефолт `floor(L0/N)`, `defaulted: true`;
- отключился до фиксации → не в снимке, N и gap без него;
- отключился после фиксации → pot не меняется, его запрос 0;
- повторное объявление → `{ ok: false }`, значение не изменилось;
- сумма = pot → без взрыва (строгое `>`); pot+1 → взрыв;
- победитель: без взрыва — макс. капитал; при взрыве — мин. effectiveRequest; щит хаоса;
- `overDeclaredCount/Total` на results;
- N=4 и N=8; дробный L0 (85·√N нецелое) — сравнение корректно.

## 2. Privacy

В `tests/lib/privacy.ts` (`checkPrivacy`) добавить инвариант: в фазе `act3_tragedy` на стадии `declare`
(и раньше) `tragedy.declarations` пуст для любого зрителя (ТВ и телефоны), `pot` ещё null. Существующие проверки не ослаблять.

## 3. Socket e2e: `tests/tragedy-pot/pot-flow.ts`

По образцу `tests/tragedy-position/position-views.ts` (настоящий сервер, сокеты, ТВ + 4 игрока, `tests/lib/net.ts`, `activeNow()`):
- на declare ТВ и все телефоны получают `declaredCount` и не получают значений;
- повторный `tragedy:declare` → ack с ошибкой;
- досрочный переход, когда все зафиксировали;
- `reveal` ~12 с: все видят все объявления и `pot`, равный формуле;
- `request` → results: сравнение с pot, агрегат превышений;
- один игрок отключается после фиксации (и сценарий: один не подаёт объявление → defaulted).
Тайм-ауты тестов — как в существующих (только тестовые, игровые фазы не трогать).

## 4. Адаптация существующих

`tests/tragedy-position/position-views.ts` и прочие тесты, ожидающие старый поток declare → request без reveal или живые значения объявлений, —
обнови под новый поток. Каждое изменённое ожидание перечисли в отчёте с причиной. Replay-фикстуры `docs/replays/**` не трогать.
