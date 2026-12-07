---
id: k110-backend
role: backend-engineer
allowed_paths:
  - shared/src/types.ts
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
max_wall_time: 25m
max_tool_calls: 80
max_turns: 50
---

## Цель

Владелец утвердил (t58u): **k = 110, τ = 0.5**, P_min = 100 без изменений. Внести числа в продакшн и изолировать симуляционный крючок от продакшна.
Числа выбраны по отчёту `docs/balance/2026-12-07-k-tau-sweep.md`. Больше ничего не менять (правило отключившегося игрока — отдельный PR).

### 1. Константы (`shared/src/types.ts`)

- `POT_LIMIT_SQRT_COEFF = 110`. Комментарий: «утверждено владельцем t58u (было 85, t27u); лимит = 110·√N + gap/2». Поправь соседние комментарии с «85·√N».
- `TRAGEDY_POT_MARGIN = 0.5`. Комментарий: «утверждено владельцем t58u (было 0.75 временно, t52u)».
- `TRAGEDY_POT_MIN = 100` — без изменений.
- Константы захардкожены в боевом коде; никаких env/конфигов для них.

### 2. Изоляция симуляционного параметра (требование владельца)

Сейчас `setPotParamsForSim({margin, min, k?})` в `server/games/tragedy-of-commons.ts` — экспортируемый крючок, который читают `adaptiveLimitFromInsights` и `calculatePot`. Он не должен быть способен повлиять на продакшн.

- `setPotParamsForSim(params)` при ненулевом `params` должен **бросать ошибку**, если `process.env.NODE_ENV === 'production'` или `process.env.PARTY_GAME_SIM !== '1'` (проверка в момент вызова). Вызов с `null` (сброс) разрешён всегда.
- Из продакшн-путей крючок не вызывается: `server/src/**`, `server/games/**` (кроме самого определения), `shared/**`, `client-*` не должны на него ссылаться. Проверь `rg`.
- `calculatePot(snapshot, params?)` — необязательный `params` (margin/min/k) оставь как чистую функцию для тестов, но рантайм вызывает её без `params` (проверь), и в комментарии пометь «только для tests/balance».
- Продакшн-запуск сервера (`server/src/index.*` или точка входа) не должен выставлять `PARTY_GAME_SIM`. Если при старте в `NODE_ENV=production` переменная `PARTY_GAME_SIM` задана — сервер должен упасть с понятной ошибкой (одна проверка при старте).
- Комментарий у крючка: «только для tests/balance; в продакшн-пути не вызывается, защищён PARTY_GAME_SIM=1».
- Тесты `tests/**` ты не пишешь (это задача QA). Они выставят `process.env.PARTY_GAME_SIM = '1'` сами.

### 3. Смоуки и `server/scripts/**`

- Везде, где захардкожены 85 (`server/scripts/smoke.mjs`, `server/scripts/test-balance-mechanics.mjs` и др.) и 0.75, заменить на константы `POT_LIMIT_SQRT_COEFF` / `TRAGEDY_POT_MARGIN` из `@party-game/shared` (или пересчитать ожидание от них). В `test-balance-mechanics.mjs` проверка констант должна ожидать утверждённые 110 и 0.5 (одна явная проверка значений, остальное — от констант).
- Если `test-balance-mechanics.mjs` вызывает `setPotParamsForSim`, выставь в начале файла `process.env.PARTY_GAME_SIM = '1'` и сбрасывай `null` в конце.
- Ожидания «MIN > L0 при n=1: котёл = L0 = 85» — от константы.

Проверки: typecheck, build, smoke, smoke:fake, smoke:profit, `server/scripts/test-balance-mechanics.mjs` — зелёные.
В отчёте перечисли файлы и строки, где был захардкожен 85 / 0.75, и подтверди результат `rg setPotParamsForSim` по продакшн-путям.
