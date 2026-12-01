---
id: balance-harness-qa
role: qa-engineer
allowed_paths:
  - tests/balance/**
  - tests/lib/**
  - docs/balance/sim/**
allow_shared: false
allow_balance: false
checks:
  - tests/balance/run.ts
max_wall_time: 20m
max_tool_calls: 80
max_turns: 50
---

## Цель

Сделать раннер симуляций баланса `tests/balance/run.ts`, который гоняется командой
`node orchestration/lib/check.mjs tests/balance/run.ts`, использует настоящие правила
из `server/games/*.ts` и пишет CSV/JSON в `docs/balance/sim/`. Продакшн-код игр не менять.

## Контекст

Полный план, ссылки `файл:строка` и список недостающих стратегий —
`docs/balance/harness-plan.md`. Кратко:

- Сейчас есть только `tests/bots/bot-match.ts` (один матч, `duration: 10` → только
  фокальные точки, затем аукцион и трагедия; PD и дележ прибыли не играются).
- Стратегии `greedy` / `cooperator` / `random` / `chaotic` — в `tests/lib/bot.ts`.
- Чистые функции уже экспортированы: `calculatePayouts`, `calculateAdaptiveLimit`,
  `determineWinner`. Остальное — через публичный API модулей и виртуальные часы
  (как replay), без копирования формул в тест.
- Ротация всегда начинает с `focal-points` (`rotation.ts:34`). Для PD и диктатора
  вызывай `startRound` нужного модуля напрямую, не через `match.startMatch`.

## Что сделать

1. `tests/balance/run.ts` — самодостаточный вход (без CLI-аргументов и без обязательного env).
   Прогоняет исследования: `double-scaling`, `pd-n-player`, `focal-normalization`,
   `tie-rules`, `auction`, `pot-limit`, `tragedy-collusion`, `dictator-rotation`.
   Число сидов, профили и пороги — как в соответствующих `orchestration/tasks/balance-*.md`.
2. Слой A (обязателен): in-process, виртуальные часы, без живых сокетов. Слой B
   (матч мини-игра → аукцион → трагедия) — если укладывается в ~2 минуты на исследование
   с виртуальными часами; иначе заготовка + `blocked` в отчёте по слою B.
3. Новые стратегии (`tit-for-tat`, `fair-share`, `sneak`, `all-zero`, `leader-protect`,
   `value-bid`, `sniper`) держи в `tests/balance/**`, не ломая `tests/bots/bot-match.ts`.
   `tests/lib/bot.ts` трогай только если можно расширить без изменения текущего поведения.
4. Пиши (перезаписывай) `docs/balance/sim/<study>.csv` и `<study>.json`, в stdout —
   краткая сводка и `BALANCE RUN PASSED`. Игровые (дизайн-)пороги в JSON помечай
   `fail-design` / `escalate`, но не вали процесс: exit 1 только при поломке раннера
   или расхождении расчёта с кодом (формула в `server/games` не совпала с фикстурой).
5. Базовый сид `20261201`, прогон `i` → `20261201 + i`. Список сидов — в JSON.

## Критерии приёмки

- [ ] `node orchestration/lib/check.mjs tests/balance/run.ts` завершается 0 на текущем коде,
      если сам раннер исправен; файлы `docs/balance/sim/*.csv` и `*.json` появляются.
- [ ] В таблицах PD есть все пары (N=2..8, k предателей); лимит котла совпадает с
      `100 + gap/2` на фикстурах; аукцион с нулевыми ставками даёт `winnerId: null`.
- [ ] `typecheck` и `build` проходят. `tests/bots/bot-match.ts` не сломан (если менял `tests/lib`).
- [ ] Продакшн `server/games/**` и `shared/**` не изменены.

## Out of scope

- Правки выплат, таймеров, ротации в продакшне, клиентов, отчёты аналитика.
- Если без тестовой ручки `BALANCE_PLAN` нельзя собрать слой B — не добавляй её сам:
  опиши в `findings`, что нужно от backend-engineer.
