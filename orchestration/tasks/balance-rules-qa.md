---
id: balance-rules-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
  - docs/balance/sim/**
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
  - server/scripts/smoke-sync.mjs
  - server/scripts/check-determinism.mjs
  - server/scripts/check-recorder.mjs
  - tests/replay/replay.test.ts
  - tests/bots/bot-match.ts
  - tests/balance/run.ts
max_wall_time: 30m
max_tool_calls: 150
max_turns: 80
---

## Цель

Подогнать тесты, фикстуры реплеев и пороги прогонщика баланса под уже внесённую
механику на `feat/balance-rules`. Игровой код, клиенты и `shared/**` не менять.
Аукцион и финальные числа баланса не менять.

## Что уже изменилось в коде (не ломай это)

- `game:reset` обнуляет insights, artifact и вызывает `profit.forgetRoom`.
- Диктатор: следующий подключённый по кругу, без random; предложение только `participantIds`.
- Трагедия: `totalRequests === 0` → exploded, winnerId null.
- Лимит котла численно прежний: `POT_LIMIT_BASE + PER_PLAYER*N + gap*GAP_FACTOR`
  при константах 100 / 0 / 0.5, то есть `100 + gap/2`. Пустой список → **0**
  (раньше фикстура ждала 100).
- Фокальные: ветка ничьей есть, но `INSIGHTS_TIE = 10`, поэтому 2–2 численно как раньше.
- PD: интермиссия 30с; выплаты из констант с прежними значениями; во всех `room:state`
  только `betrayerCount`, `betrayerIds=[]`, хост без `results`, игрок — только своя строка;
  во время `pd_intermission`/`pd_subround2`/`pd_reveal` хост и чужие не видят дельты банков.
- Смоуки в `server/scripts` уже обновлены. Есть `server/scripts/test-balance-mechanics.mjs`.

## Что обновить

- `tests/balance/engine.ts`: `gameReset` должен повторять `commands.ts`, включая `profit.forgetRoom`.
- `studies-mechanism.ts`: исследование сброса — банк и артефакты теперь обнуляются
  (это больше не design-вопрос «сохраняет банк»). Ничья 2–2 по-прежнему платит 10,
  пока константа 10 — не требуй выплату 1.
- `studies-market.ts`: формула из констант; пустой список = 0; границы взрыва
  пересчитай только если численно изменились (не должны, кроме нулевой суммы запросов).
  Профиль all-zero: теперь `exploded === true` и `winnerId === null` — это code-ожидание, не design «лидер побеждает».
- `tests/lib/privacy.ts` и/или смоук-подобные тесты: ни один view (хост и другой игрок)
  не содержит id предателя и чужой `choice === 'betray'` после раскрытия PD.
- `docs/replays/*.json` и `tests/replay`: перезапиши фикстуру, только если stateHash
  разъехался из-за `betrayerCount` / view. Не меняй смысл сценария. Старые логи без PD
  оставь, если проходят.
- Подключи или не ломай `server/scripts/test-balance-mechanics.mjs` (его править нельзя —
  вне белого списка; если нужно включить в npm-скрипт — только `tests/**` / docs).

Если code-порог падает из-за бага в правилах, а не из-за устаревшего ожидания —
`status: blocked`, код игр не чинить.

## Критерии

- [ ] `typecheck`, `build`, перечисленные проверки зелёные, включая `tests/balance/run.ts`.
- [ ] Приватность PD покрыта тестом.
- [ ] Пороги отражают текущую механику и текущие (черновые) числа, не предложения аналитика.
