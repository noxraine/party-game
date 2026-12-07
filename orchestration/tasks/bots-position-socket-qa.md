---
id: bots-position-socket-qa
role: qa-engineer
allowed_paths:
  - tests/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - tests/bots/bot-match.ts
  - tests/tragedy-position/position-views.ts
  - tests/replay/replay.test.ts
max_wall_time: 15m
max_tool_calls: 50
max_turns: 35
---

## Цель (t37u, PR B, шаг 2/2)

Сокет-бот `tests/lib/bot.ts` (greedy/cooperator/random/chaotic) использует позицию из экрана
позиции. Только `tests/**`; сервер, shared, правила и числа не трогать.

## Задание

1. В фазе `tragedy_position` бот читает свою позицию из `g.tragedy?.position`
   (`{ role: 'leader'|'tied'|'behind'; gap }`, приходит только игроку) и запоминает её для
   стадий declare/request. Имён и чужих данных не использует.
2. Поведение в `act3_tragedy` (declare и request), как в симуляции (`tests/balance/strategies.ts`,
   см. `tragedyDeclare` с параметром `position`, добавлен предыдущей задачей):
   - `greedy`: всегда 100.
   - `cooperator`: leader/tied → 0; behind → `floor(100/N)` (N = число игроков в комнате).
   - `random` и `chaotic`: как раньше `floor(rng()*101)`, но behind → max из двух бросков,
     leader → min из двух. Тот же `this.rng`.
   - Если позиция не пришла (нет `position`), старое поведение.
3. Запрещено: менять порядок вызовов `this.rng()` в других фазах, регенерировать replay-фикстуры
   (`docs/replays/**`). Если `tests/replay/replay.test.ts` краснеет из-за твоей правки: остановись,
   откати причину и опиши в отчёте (status blocked).
4. Не добавляй новых ожиданий с жёсткими таймаутами; бот шлёт ход по той же схеме `key`.

## Приёмка

`typecheck`, `build`, `bot-match.ts`, `position-views.ts`, `replay.test.ts` зелёные.
В `summary` — что изменено, и что replay-хеши не менялись.
