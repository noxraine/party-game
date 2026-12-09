---
id: sprites-export-v1
role: motion-designer
allowed_paths:
  - assets/art/motion/**
  - docs/art/motion/**
  - client-host/src/motion/**
  - client-player/src/motion/**
allow_shared: false
allow_balance: false
allow_integration: true
checks:
  - art:lint
---

## Цель

Собрать **оптимизированные flipbook-атласы** персонажа-куба из `assets/art/raw/anim-v1/` с **запечёнными перекрасками во все 10 цветов игроков** и финальный манифест (кадры, fps, якоря), чтобы ТВ-клиент мог импортировать их через Vite. Только скрипт + сгенерированные файлы + манифест + спека. Компонент и экраны — НЕ в этой задаче.

## Контекст

- Исходники (только читать, не менять): `assets/art/raw/anim-v1/sprites/*.png` — 768×768 RGBA, прозрачный фон, базовая линия ног **y=720**. Объединённый bbox всех кадров: x 49..719, y 34..720.
- FX (только читать): `assets/art/raw/anim-v1/fx/splash-1..4.png` (512×512), `fx/droplets-sheet.png` (512×256).
- Перекраска (только читать, импортировать как модуль): `assets/art/raw/anim-v1/tools/recolor.py` — функции `body_mask`, `base_color`, `recolor`, список `PLAYERS` (10 цветов). Перекрашивается только тело/голова (жёлтое семейство); обводка, глаза, наушники, вода, стакан не меняются. Маску и базовый цвет считать **по каждому кадру отдельно**.
- Python 3 + Pillow 13 (WebP поддерживается) + numpy есть на машине. Сеть не нужна, fal не нужен.
- 10 цветов (порядок = id 1..10): pink #FF90E8, yellow #FFC900, teal #23A094, tomato #DC341E, lime #F1F333, periwinkle #90A8ED, orange #FF7A00, violet #6C4CFF, green #3DDC84, snow #F4F4F0.

## Что сделать

1. Скрипт `assets/art/motion/tools/export_sprites.py` (детерминированный, повторный запуск даёт те же файлы):
   - общий кроп каждого кадра `(32, 32, 736, 736)` → 704×704, ресайз LANCZOS до **256×256** (ячейка атласа). Якорь ног в ячейке: x=0.5, y=(720−32)/704 ≈ **0.9773** — записать в манифест.
   - один атлас на цвет: `client-host/src/motion/sprites/cube-<color>.webp`, сетка 6 колонок × 3 ряда (17 кадров), WebP lossy `quality=82, method=6, alpha_quality=90`. Бюджет: **≤ 260 KB на атлас**, ≤ 2.6 MB на все 10 (если не влезает — снизить quality до 76, но не размер ячейки; записать итог).
   - FX-атлас `client-host/src/motion/sprites/fx-splash.webp`: splash-1..4 в ряд, ячейка 256×256 (ресайз из 512), + `fx-droplets.webp` (256×128). Без перекраски.
   - телефонный набор: `client-player/src/motion/sprites/cube-<color>-idle.webp` — кадр `idle-1`, 128×128, тот же кроп (для выбора цвета на телефоне). Бюджет ≤ 12 KB каждый.
   - после экспорта скрипт сам проверяет: размеры, бюджеты, что альфа перекраски совпадает с исходником (как отчёт `recolor.py`), и пишет `assets/art/motion/sprites-export-report.json` (размеры файлов, quality, проверки).
2. Манифест `client-host/src/motion/sprites/manifest.json` (+ копия `assets/art/motion/sprites-manifest.json`):
   - `cell: {w:256,h:256}`, `cols: 6`, `anchor: {x:0.5, y:0.9773}`, `colors: [{id,name,hex,file}]` ×10;
   - `frames`: имя → индекс ячейки (порядок фиксированный, задокументировать);
   - `anims` (имя → кадры, fps, loop):
     - `idle`: [idle-1, idle-2], fps 2, loop
     - `walk`: [walk-1..walk-4], fps 8, loop
     - `joy`: [joy], hold
     - `push`: [push], hold, + `codeFx: {shiftX: 0.12, squashY: 0.92, durationMs: 220}` (кадр толчка слабый — компенсируем в коде сдвигом вперёд на 12% ширины и сплющиванием)
     - `fall`: [fall-1, fall-2], fps 6, no loop
     - `waterChest`: [water-chest], hold
     - `climb`: [climb-1, climb-2], fps 4, loop
     - `glassHold`: [glass-hold], hold; `sip`: [sip], hold
     - `receiveSurprised`: [receive-surprised], hold; `receiveHappy`: [receive-happy], hold
     - `fxSplash`: 4 кадра fx-splash, fps 12, no loop (отдельный файл, без цвета)
   - `facing`: исходные кадры смотрят вправо, зеркалить через `scaleX(-1)`.
3. Типизированный доступ `client-host/src/motion/sprites/index.ts`: импортирует манифест и все атласы через `new URL('./cube-<color>.webp', import.meta.url).href` (или `import url from './x.webp'`), экспортирует `SPRITE_MANIFEST`, `atlasUrl(color)`, типы `PlayerColorName`, `CubeAnim`. Без React, без изменения других файлов. То же минимально для `client-player/src/motion/sprites/index.ts` (`idleUrl(color)`). Если для импорта `.webp` в TS нужен `vite-env.d.ts` — проверь, есть ли `/// <reference types="vite/client" />` в `src`; если нет, положи объявление модуля внутри `src/motion/` (например `src/motion/assets.d.ts`).
4. Спека `docs/art/motion/sprites-v1.md`: как пересобрать (`python3 assets/art/motion/tools/export_sprites.py`), таблица анимаций, бюджеты, якорь, правило зеркалирования, компенсация push, что кадры пока статуса raw (приёмку делает оркестратор).

## Критерии приёмки

- [ ] 10 атласов + 2 FX + 10 телефонных idle существуют и в бюджетах (отчёт JSON).
- [ ] Повторный запуск скрипта не меняет байты (детерминизм).
- [ ] `manifest.json` валиден, содержит все 11 анимаций + fxSplash, якорь и цвета.
- [ ] `typecheck` и `build` зелёные.
- [ ] Исходники `assets/art/raw/**` не изменены.

## Out of scope

- Компонент `<CharacterSprite>`, экраны, лобби, App.tsx/main.tsx — не трогать.
- Генерация новых картинок, fal, изменение raw-манифестов.
