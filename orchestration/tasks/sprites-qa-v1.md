---
id: sprites-qa-v1
role: qa-engineer
allowed_paths:
  - tests/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
  - tests/sprites/sprites-manifest.test.ts
  - tests/tragedy-pot/fixes-tragedy.ts
  - tests/tragedy-pot/calculate-pot.ts
  - tests/tragedy-pot/disconnect-rule.ts
  - tests/tragedy-pot/sim-isolation.ts
  - tests/bots/players-2-10-match.ts
  - tests/replay/replay.test.ts
  - tests/replay/tragedy-events.test.ts
  - server/scripts/test-balance-mechanics.mjs
max_wall_time: 30m
max_tool_calls: 80
---

## Цель

Проверить ветку `feat/art-bible-v3` после добавления спрайтового пайплайна и компонента `<CharacterSprite>`: typecheck, build, существующий набор тестов, **replay-хэши не изменились**. Плюс один новый тест на целостность манифеста спрайтов. Продакшн-код, ассеты, `shared/**`, `server/**`, клиентов — **не трогать**. Если найдёшь баг — не подгоняй тест, опиши точно (файл, строка, ожидание/факт).

## Контекст

- Изменения ветки относительно main — только клиентские/арт: `client-host/src/motion/**`, `client-player/src/motion/**`, `client-host/src/main.tsx` (dev-превью по `?dev=sprites`), `assets/art/**`, `docs/art/**`. Сервер и `shared/` не менялись → эталоны `docs/replays/*.json` должны совпасть **без** перезаписи фикстур. Не запускай `refresh-stale-fixtures`.
- Манифест: `client-host/src/motion/sprites/manifest.json` (копия — `assets/art/motion/sprites-manifest.json`), атласы `client-host/src/motion/sprites/cube-<color>.webp` ×10, `fx-splash.webp`, `fx-droplets.webp`; телефон: `client-player/src/motion/sprites/cube-<color>-idle.webp` ×10. Отчёт экспорта: `assets/art/motion/sprites-export-report.json`.

## Что сделать

1. Новый тест `tests/sprites/sprites-manifest.test.ts` (node + tsx, без новых зависимостей, без декодирования картинок — только fs и заголовок файла):
   - манифест парсится; копия в `assets/art/motion/` побайтно равна host-манифесту (или по JSON-равенству — выбери и обоснуй);
   - ровно 10 цветов, hex совпадают с `docs/art/palette.json` `players[]` (по имени и порядку id 1..10);
   - каждый файл из манифеста существует, начинается с `RIFF....WEBP`, размер ≤ бюджетов (атлас ≤ 266240 B, сумма атласов ≤ 2726297 B, phone-idle ≤ 12288 B, fx-splash ≤ 80 KB);
   - размеры атласа из VP8X/VP8L/VP8-заголовка = `cols*cell.w × rows*cell.h` (1536×768) — если парсить заголовок сложно, проверь хотя бы VP8X canvas size (24-bit LE ширина-1/высота-1 по смещениям 24..29);
   - все кадры всех `anims` есть в `frames`, индексы < cols*rows, `fps > 0` для многокадровых; есть анимации `idle, walk, joy, push, fall, waterChest, climb, glassHold, sip, receiveSurprised, receiveHappy, fxSplash`; `push.codeFx` содержит `shiftX`, `squashY`, `durationMs`;
   - `anchor.x`∈(0,1), `anchor.y`∈(0.9,1).
   - вывод: последняя строка JSON `{ "ok": true, ... }`, exit 1 при провале (как остальные тесты).
2. Прогнать весь список `checks` (через `node orchestration/lib/check.mjs ...`). `tests/replay/replay.test.ts` прогнать **3 раза** подряд и записать хэши — все должны совпасть с эталонами.
3. Отчёт: таблица проверок PASS/FAIL, хэши replay, размеры чанков build client-host (основной vs превью, если vite их печатает).

## Out of scope

- Изменение продакшна, фикстур, манифеста, ассетов.
