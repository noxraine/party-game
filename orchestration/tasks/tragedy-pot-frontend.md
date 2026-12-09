---
id: tragedy-pot-frontend
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 30m
max_tool_calls: 120
max_turns: 70
---

## Цель

Клиенты под новую механику финала «котёл с запасом» (t40u). Сервер и протокол уже готовы
(см. `shared/src/types.ts`: стадия `'reveal'`, поля `declaredCount`, `pot`, `declaredSum`, `limit`,
`TragedyDeclaration.defaulted`, `overDeclaredCount`, `overDeclaredTotal`, константа `TRAGEDY_POT_REVEAL_DURATION_MS`,
`TRAGEDY_POT_MARGIN`). `shared/**`, `server/**`, `tests/**` не трогать.

Игроки должны понять механику за 5–10 секунд. Минимум текста, крупные числа.

## ТВ (client-host)

1. **declare** (20 с): значения объявлений НЕ показывать. Карточки игроков: «думает…» / «🔒 зафиксировал».
   Крупно: «Зафиксировали N из M» (`declaredCount` / `totalPlayers`).
   Подзаголовок одной фразой: «Котёл = сумма объявлений + запас 30%» (процент из `TRAGEDY_POT_MARGIN`, не хардкодить).
2. **reveal** (12 с, `TRAGEDY_POT_REVEAL_DURATION_MS`): одновременно все карточки с объявлениями (`share`;
   у `defaulted` — пометка «не успел, честная доля»), крупно размер котла `pot`.
   Если `pot` упёрся в `limit` — подпись «максимум котла»; если в нижний предел — «минимум котла» (сравни pot с limit
   и с `floor((1+margin)·declaredSum)`). Таймер.
3. **request**: как сейчас, плюс показать размер котла.
4. **results**: как сейчас (объявлено vs запрошено по игрокам уже есть), плюс сравнение суммы с `pot` (не с limit) и строка-агрегат
   «N запросили больше объявленного (+X)» из `overDeclaredCount`/`overDeclaredTotal` (при 0 — «все сдержали слово»).

## Телефон (client-player)

1. **declare**: ползунок 0–100 + одна кнопка «Зафиксировать». После нажатия — экран «🔒 Ты объявил X, ждём остальных (N из M)».
   Изменить нельзя (сервер отклоняет повтор — покажи ошибку, если придёт).
2. **reveal**: «Котёл: P» крупно и своё объявление; без ввода.
3. **request**: ползунок запроса как сейчас; над ним «Котёл: P · честная доля ≈ floor(P/M)».
4. **results**: как сейчас.

## Не делать

- Не показывать значения объявлений до стадии `reveal` (сервер их и не шлёт — не пытайся восстанавливать).
- Не менять сокет-события и протокол.
