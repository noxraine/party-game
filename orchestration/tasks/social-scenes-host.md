---
id: social-scenes-host
role: frontend-engineer
allowed_paths:
  - client-host/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 30m
max_tool_calls: 140
max_turns: 80
---

## Цель

ТВ-сцены косметических социальных действий (GRO-20): в фазе `social_interstitial` ТВ показывает сцену у бассейна, где кубы
игроков приносят друг другу напиток или сталкивают в бассейн. Графика должна выглядеть качественно — это шоу-момент,
все смотрят на ТВ. Плюс dev-превью для скриншотов.

## Контекст

- Протокол уже на ветке (прочитай `git log -3 -p -- shared/src`): фаза `social_interstitial`, `GameState.social?.scenes:
  SocialScene[] | null` (`kind: 'drink' | 'push' | 'mutual_push'`, `actorId`, `targetId`), `SOCIAL_SCENE_MS = 3000`,
  `SOCIAL_LEAD_MS = 1000`, `SOCIAL_MAX_SCENES = 3`, `SOCIAL_ACTIONS_ENABLED`, `timerEndsAt`, `Player.color`.
- Спрайты: `client-host/src/motion/CharacterSprite.tsx` (`<CharacterSprite color anim size facing playing onEnd />`,
  `anchorOffset(size)` — ноги в точке якоря), анимации из `client-host/src/motion/sprites/manifest.json`: `idle`, `walk`,
  `joy`, `push` (поза слабая — обязательно усили кодом: `push.codeFx` сдвиг вперёд `shiftX` + сплющивание `squashY` +
  короткий рывок всего тела, шлейф «вжух»), `fall`, `waterChest` (по грудь в воде), `climb`, `glassHold`, `sip`,
  `receiveSurprised`, `receiveHappy`, `fxSplash` (через `anim="fxSplash"`) и лист капель `fx-droplets.webp`
  (`SPRITE_MANIFEST.fx.droplets`). Кадры смотрят вправо, влево — `facing="left"`.
- Звук: `client-host/src/lib/sfx.ts` — `sfxPush`, `sfxSplash`, `sfxSip`, `sfxCheers` (уважают mute).
- Стиль: `docs/art/creative-bible.md`, `docs/art/ui/tokens.md`, `docs/art/palette.json`: жёсткий neo-brutalism Gumroad —
  чёрная обводка 3–4 px, жёсткая чёрная тень со смещением без размытия, плоские цвета; небо — закат, переходящий в ночь,
  луна A (9 плоских кратеров `#E6BE2A`, без контура); светлый деревянный деккинг у бассейна. Tailwind-конфиг вне белого
  списка — arbitrary values или inline-стили. Пример dev-превью: `?dev=sprites` в `client-host/src/main.tsx`.

## Что сделать

1. `client-host/src/motion/PoolScene.tsx`: сцена 16:9 на весь экран — небо-градиент (закат → ночь) с луной A, дальний забор/
   кусты плоскими силуэтами, светлый деревянный деккинг (доски с чёрными швами и жёсткой тенью), бассейн — плоская
   бирюзовая полоса с чёрной обводкой, бортиком из плитки и 2–3 бликами-волнами (лёгкая CSS-анимация). Без бассейна в текущей
   сцене ТВ — эта полоса и есть бассейн. Должна хорошо читаться на ТВ с 3 м.
2. Фиксированные слоты: у каждого игрока постоянное место на деке (по индексу в `room.players`, до 10 мест, ряд у края
   бассейна, равномерно, имя в белой плашке с обводкой под кубом). Все игроки стоят в `idle` на своих местах.
3. Хореография каждой сцены ≈3 с (подгони под `SOCIAL_SCENE_MS`), сцены идут подряд (≤3 за интерстишл), по завершении все
   на местах:
   - `drink`: актёр `walk` к цели с бокалом (кадр `glassHold` на подходе), цель `receiveHappy`, `sfxCheers`, цель `sip`
     (`sfxSip`), актёр `joy`, затем актёр `walk` обратно на своё место.
   - `push`: актёр `walk` к цели, рывок `push` с codeFx + «вжух» (`sfxPush`), цель `receiveSurprised` → `fall` в бассейн
     (дуга, поворот), `fxSplash` + разлёт капель (`sfxSplash`), цель `waterChest` в воде, затем `climb` на дек и возврат на
     место; актёр `joy` и возврат.
   - `mutual_push`: особая общая сцена — оба идут навстречу, одновременно толкают друг друга, оба падают в бассейн, двойной
     всплеск, оба `waterChest` рядом, затем вылезают. Подпись «Взаимный толчок!».
   - Подпись сцены сверху крупно в стиле плашки: «<Имя> приносит напиток <Имя>» / «<Имя> толкает <Имя> в бассейн!».
   - Обязательно: персонажи уходят и возвращаются (walk → act → return), ноги по якорю на линии дека, разворот `facing` по
     направлению движения, глубина (кто в воде — нижняя часть скрыта поверхностью воды/бортиком).
   - `prefers-reduced-motion`: без дуг/тряски, только смена поз.
4. Проводка в `client-host/src/App.tsx`: фаза `social_interstitial` → `PoolScene` со сценами из `room.game.social.scenes`
   (старт сцены i в `serverStart + SOCIAL_LEAD_MS + i·SOCIAL_SCENE_MS` по синхронизированному времени, `lib/time.ts`).
   Если `SOCIAL_ACTIONS_ENABLED === false` — фаза не отображается особо (fallback-экран «Перерыв»).
   В фазах итогов мини-игр (`reveal`, `who_reveal`, `pd_reveal`, `fake_artist_results`, `profit_results`) — маленькая
   плашка внизу «Телефон: угости или столкни в бассейн 🍹/💦» и счётчик «Действий в очереди: N» (из `social.queued`).
5. Dev-превью `?dev=social` в `main.tsx`: фейковая комната из 6 игроков разных цветов и циклом трёх сцен (drink, push,
   mutual_push) по кругу; параметр `&scene=drink|push|mutual&t=<мс>` замораживает сцену в момент `t` (для скриншотов).
   Управление пультом не нужно.

## Критерии приёмки

- [ ] `typecheck`, `build` проходят; новых зависимостей нет; ассеты — только существующие атласы.
- [ ] `?dev=social&scene=push&t=1400` показывает момент падения/всплеска, `scene=drink&t=1500` — вручение бокала,
      `scene=mutual&t=1500` — двойной всплеск.
- [ ] Все экраны не меняют поведение, если поля `social` нет.

## Out of scope

- Сервер, shared, телефон, музыка.
