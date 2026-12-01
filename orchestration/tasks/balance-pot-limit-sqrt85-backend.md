---
id: balance-pot-limit-sqrt85-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/games/**
  - server/scripts/**
# shared/src/** открывается флагом allow_shared, его нельзя включать в allowed_paths.
allow_shared: true
allow_balance: true
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
max_wall_time: 30m
max_tool_calls: 120
max_turns: 70
---

## Цель

Владелец утвердил (t27u) формулу лимита котла:

**`L = 85·√N + gap/2`**

Внеси её в продакшн. N и gap — только по **подключённым** игрокам (как сейчас).
Формулу игрокам не показывать: UI не трогай (клиенты не в белом списке).
Число лимита и факт взрыва по-прежнему только в results.

Тесты в `tests/**`, реплеи и `docs/balance/sim/**` не трогай — их обновит QA.

## Константы (`shared/src/types.ts`)

- Добавь `POT_LIMIT_SQRT_COEFF = 85`.
- `POT_LIMIT_GAP_FACTOR` оставь **0.5**.
- `POT_LIMIT_PER_PLAYER` больше не используется. Поставь **0** с комментарием «выведено, t27u: лимит = 85·√N + gap/2» (не оставляй 30).
- `POT_LIMIT_BASE` оставь 0.
- Комментарий у блока лимита: «утверждено владельцем (t27u)», не t24u.

## `calculateAdaptiveLimit` (`server/games/tragedy-of-commons.ts`)

```
connected = players с connected === true
если connected.length === 0 → 0
gap = max(insights) − min(insights) среди connected
L = POT_LIMIT_SQRT_COEFF * Math.sqrt(connected.length) + gap * POT_LIMIT_GAP_FACTOR
```

Не округляй лимит (оставь как есть тип number / float). Не добавляй `Math.max(0, …)`, если оба слагаемых и так неотрицательны; для пустого/нулевого N уже возвращай 0.
Не меняй правило «сумма запросов 0 → взрыв», `total == L` не взрыв, капитал = insights, бокс, PD и остальное.

## Смоуки (`server/scripts/**` только)

Обнови ожидания под новую формулу. Сравнивай с **тем же выражением**, что в коде, без ручного округления, например:

- N=3, gap G: `85 * Math.sqrt(3) + G / 2` (не `90 + G/2`).
- N=2, gap 2 (два подключённых + отключённый с банком 100): `85 * Math.sqrt(2) + 1`.
- В `smoke.mjs` матч A: банки после аукциона 5/7/0 или 13/7/0 при золотой жиле; N=3, gap = max−min этих банков; `limit === 85 * Math.sqrt(3) + gap / 2`. Сумма запросов 10+10+10=30 по-прежнему меньше нового лимита (~147+), котёл стабилен.

`test-balance-mechanics.mjs`: константы, цикл n×gap, отключённый, кейсы после вскрытия бокса (банки 14/11/12 → N=3 gap=3; и N=2) — все на `85*sqrt(N)+gap/2`.

## Не делать

- Не менять `tests/**`, `docs/**`, клиенты.
- Не показывать формулу на ТВ/телефоне.
- Не менять числа PD, ничьей, дележа, пул бокса.
