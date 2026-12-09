---
id: netlify-server-entry
role: backend-engineer
allowed_paths:
  - server/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
  - tests/lobby/lobby-ladder.test.ts
  - tests/replay/replay.test.ts
max_wall_time: 20m
max_tool_calls: 60
max_turns: 40
---

## Цель

GRO-19: подготовить сервер к Netlify Server (Early Access). Netlify импортирует модуль, у которого default export —
`http.Server` **без вызова `listen()`**, и сам направляет в него запросы и WebSocket-upgrade (Socket.IO). Локальный
dev-режим (`npm run dev:server` → `tsx watch src/index.ts`, порт `PORT`||3000) должен работать как раньше.

## Что сделать

1. Вынеси всё содержимое `server/src/index.ts` (express-приложение, `httpServer`, `io`, обработчики сокетов, `initRooms`,
   проверка `PARTY_GAME_SIM`) в новый модуль `server/src/app.ts`. Он экспортирует `export const httpServer` и
   `export default httpServer` и **не** вызывает `listen()`. Поведение и порядок инициализации не менять.
2. `server/src/index.ts` становится тонкой точкой входа: импортирует `httpServer` из `./app` и вызывает
   `httpServer.listen(PORT, '0.0.0.0', ...)` с тем же логом, что сейчас. Константа `PORT` переезжает сюда.
3. В `app.ts` у `app.get('/')` оставь JSON-ответ как есть. Добавь `app.get('/healthz')` → `{ ok: true }` (для проверки деплоя).
4. Ничего не логировать в `process.stdout.write` напрямую сверх существующего; никаких `setInterval`-пингов «чтобы не засыпал».
5. Импорты внутри `server/src` пиши так же, как уже принято в файле (без расширений `.js`/`.ts`, если сейчас без них).

## Нельзя

- Менять игровую логику, протокол (`shared/`), тесты, package.json, конфиги.
- Добавлять зависимости.

## Проверка

Все проверки из шапки зелёные; recorder/replay-хэши не меняются (это чистый рефакторинг точки входа).
