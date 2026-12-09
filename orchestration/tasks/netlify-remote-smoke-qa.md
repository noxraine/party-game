---
id: netlify-remote-smoke-qa
role: qa-engineer
allowed_paths:
  - tests/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - smoke
  - tests/deploy/remote-smoke.ts
  - tests/lobby/lobby-ladder.test.ts
  - tests/replay/replay.test.ts
max_wall_time: 30m
max_tool_calls: 80
max_turns: 60
---

## Цель

GRO-19: бот-прогон против **задеплоенного** сервера по URL (Netlify, Socket.IO на том же origin, только websocket).
Существующий `tests/bots/players-2-10-match.ts` гоняет матчи in-process на виртуальных часах и URL не принимает —
нужен отдельный сокетный тест.

## Что сделать

Новый файл `tests/deploy/remote-smoke.ts` (запуск: `node orchestration/lib/check.mjs tests/deploy/remote-smoke.ts`;
под check.mjs поднимается локальный сервер и адрес приходит в `SMOKE_URL`).

- Адрес: `REMOTE_URL` ?? `SMOKE_URL` ?? `http://localhost:3000`. Подключение через `tests/lib/net.ts`
  (`setBaseUrl`, `connect`, `emit`) и `tests/lib/bot.ts` (`Bot`), транспорт websocket как у клиентов.
- Размеры: `REMOTE_NS` (по умолчанию `2,4,6,8,10`). Все размеры идут **параллельно**, каждая — своя комната.
- Для каждого N:
  1. «ТВ»-сокет создаёт комнату `room:create { duration: 10, countdown: true }` (как настоящий ТВ, см. `client-host`),
     проверяет 4-значный код.
  2. N ботов входят по коду (`room:join { code, name }`), проверь, что у всех разные цвета и что первый вошедший — VIP.
  3. Старт: 1 игрок до старта — `game:start` отклоняется (только для N=2 перед входом второго); после входа всех —
     старт от VIP-телефона (как в лобби-лестнице; посмотри `tests/lobby/lobby-ladder.test.ts`, каким событием).
  4. Дождаться отсчёта 3-2-1 и выхода из фазы `lobby` в первую мини-игру (бюджет 30 с активного времени).
  5. Режим `REMOTE_FULL=1`: боты (`autoAct`) играют матч до фазы результатов; бюджет `REMOTE_TIMEOUT_MIN` (по умолчанию 18)
     минут на комнату; без `DESYNC`/`PRIVACY_VIOLATION`. Без `REMOTE_FULL` — только шаги 1–4 и ещё один переход фазы,
     чтобы под check.mjs тест шёл < 2 мин.
  6. В конце закрыть все сокеты.
- Вывод: одна строка на N: `N=<n> room=<code> start=ok phases=<k> result=<smoke-ok|finished|timeout> <время>`;
  итог `REMOTE OK` / ненулевой exit при любой ошибке.
- Никаких изменений серверного кода и существующих тестов (кроме, при необходимости, мелкого экспорта хелпера в `tests/lib/`
  без изменения поведения).

## Проверка

Проверки из шапки зелёные (локальный сервер из check.mjs). Replay-хэши не меняются.
