---
id: netlify-client-urls
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 20m
max_tool_calls: 60
max_turns: 40
---

## Цель

GRO-19: публичный тестовый деплой на Netlify, один сайт и один origin:
- ТВ (`client-host`) — в корне сайта `/`;
- телефон (`client-player`) — по пути `/p/` (собирается `vite build --base=/p/`, поэтому `import.meta.env.BASE_URL === '/p/'`);
- Socket.IO-сервер — на том же origin (`/socket.io/`).

Сейчас адреса считаются от `window.location.hostname` с портами 3000/5174 — на проде QR ведёт на `https://<сайт>:5174`.
Локальный dev (Vite на 5173/5174, сервер на 3000, Codespaces-проброс портов) должен работать **как раньше**, когда env не заданы.

## Что сделать

1. `client-host/src/lib/urls.ts`, `getServerUrl()`:
   - `VITE_SERVER_URL` не задан → как сейчас (проброс порта 3000);
   - `VITE_SERVER_URL === 'same-origin'` → `window.location.origin`;
   - иначе → значение как есть (как сейчас).
2. `client-host/src/lib/urls.ts`, `getPlayerUrl(roomCode?)`: новый env `VITE_PLAYER_URL`.
   - Не задан → как сейчас (проброс порта 5174).
   - Задан (абсолютный URL или путь вроде `/p/`) → `new URL(VITE_PLAYER_URL, window.location.origin)`; результат без
     завершающего `/` в подписи не нужен — оставь `https://сайт/p/`. С кодом: тот же адрес + `?room=<code>`
     (используй `URL.searchParams.set`, чтобы не получить `//?room`).
   - Подпись «Открой {адрес} и введи код» в `LobbyScreens.tsx` пусть показывает адрес без протокола `https://`
     (короче на ТВ), а QR — полный URL с `?room=`. Если хелпер для подписи уже есть — переиспользуй.
3. `client-player/src/lib/socket.ts`, `getServerUrl()`: та же логика `same-origin`, что в п.1.
4. `client-player/src/main.tsx`: service worker (`public/sw.js` кэширует корень `/`) регистрировать **только если**
   `import.meta.env.BASE_URL === '/'`. При базе `/p/` не регистрировать (иначе он закэширует ТВ-страницу).
5. Проверь `client-player/src/**` на абсолютные пути к статике (`'/...png'`, `'/...svg'`, `fetch('/...')`): при базе `/p/`
   они должны строиться от `import.meta.env.BASE_URL`. В `client-host` ничего не трогай кроме `urls.ts` и подписи.
6. Объяви типы новых env в `vite-env.d.ts` соответствующего клиента, если такой файл есть в `src/` (`ImportMetaEnv`).

## Нельзя

- Трогать `vite.config.ts`, `public/`, package.json, сервер, `shared/`.
- Менять поведение без env.

## Проверка

`typecheck` и `build` зелёные. В отчёте перечисли, какие env и как влияют.
