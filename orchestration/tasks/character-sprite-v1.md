---
id: character-sprite-v1
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
---

## Цель

Добавить переиспользуемый компонент `<CharacterSprite color anim />`, который проигрывает flipbook-анимации куба из атласов `client-host/src/motion/sprites/` (их уже сделал motion-designer: `manifest.json`, `index.ts`, `cube-<color>.webp`, `fx-splash.webp`). Плюс маленький dev-превью. **Игровые экраны не перепривязывать.**

## Контекст

- Прочитай `client-host/src/motion/sprites/manifest.json`, `client-host/src/motion/sprites/index.ts`, `docs/art/motion/sprites-v1.md` — там ячейка 256×256, 6 колонок, якорь ног `anchor`, анимации с `fps`/`loop`/`hold`, `push.codeFx` (сдвиг вперёд + сплющивание), зеркалирование через `scaleX(-1)`.
- ТВ: любой браузер, включая слабые Android TV → минимум работы на кадр: один `<div>` с `background-image` атласа и `background-position`, смена кадра через **один общий `requestAnimationFrame`-тикер** на все спрайты (не по таймеру на каждый экземпляр), либо CSS `steps()` — на твой выбор, обоснуй в отчёте. Без canvas, без новых зависимостей.
- Уважать `prefers-reduced-motion`: показывать первый кадр анимации.

## Что сделать

1. `client-host/src/motion/CharacterSprite.tsx`:
   - props: `color: PlayerColorName | hex` (hex из 10 цветов маппится в имя), `anim: CubeAnim`, `size?: number` (px высоты ячейки, по умолчанию 256), `facing?: 'right' | 'left'`, `playing?: boolean`, `onEnd?: () => void` (для не-loop анимаций), `className?`, `style?`.
   - позиционирование по якорю: компонент выставляет `transform-origin` в точке якоря; экспортирует helper `anchorOffset(size)` для раскладки на сцене.
   - `push`: применяет `codeFx` (translateX вперёд с учётом facing + scaleY) на `durationMs`.
   - атлас грузится лениво (только для использованных цветов); `image-rendering` не pixelated (это не пиксель-арт); размер фона = `cols*size` × `rows*size`.
   - `FxSplash` (или `anim="fxSplash"` без цвета) — тем же механизмом из `fx-splash.webp`.
2. Общий тикер `client-host/src/motion/spriteTicker.ts` (подписка/отписка, останавливается, когда подписчиков нет; пауза на `document.hidden`).
3. Dev-превью: при `?dev=sprites` в URL `main.tsx` рендерит `client-host/src/motion/SpritePreview.tsx` вместо `App` (ленивый `import()`, чтобы не попадало в основной чанк). Превью: сетка 10 цветов × выбранная анимация, переключатель анимаций **с клавиатуры/пульта** (стрелки ←/→, Enter — проиграть заново), кнопка зеркалирования (F), фон тёмной ночной сцены `#1E1C42`. Без мыши должно работать полностью.
4. `client-player`: если `client-player/src/motion/sprites/index.ts` существует — маленький `CubeAvatar` (`<img>` idle-кадра 128px по цвету) в `client-player/src/motion/CubeAvatar.tsx`. Не встраивать в экраны.

## Критерии приёмки

- [ ] `npm run typecheck` и `npm run build` зелёные; основной чанк client-host не вырос больше чем на ~3 KB gzip (превью — отдельный чанк; приведи размеры из вывода vite).
- [ ] Без `?dev=sprites` поведение приложения не меняется (App рендерится как раньше).
- [ ] Никаких изменений в `server/**`, `shared/**`, игровых экранах и `App.tsx`.

## Out of scope

- Лобби, социальные действия, перепривязка экранов на спрайты — следующие задачи.
- Новые ассеты, правки манифеста или атласов (если в манифесте ошибка — в `findings`).
