---
id: illustrator-style-test-v3b
role: illustrator
allowed_paths:
  - docs/art/briefs/**
  - docs/art/prompts/**
allow_shared: false
allow_balance: false
checks:
  - art:lint
---

## Цель

Написать бриф регенерации `docs/art/briefs/style-test-v3b.json` (batch `style-test-v3b`) по решениям владельца t53u и библии v3.1 (`docs/art/creative-bible.md`, `docs/art/prompts.md` — раздел уроков v3 и обновления v3.1, палитра `docs/art/palette.json` → `themes`):
- **градиент только в небе** (`"sky_gradient": true` только у элементов kind `background`; в тексте промпта обязательно «no gradients except the sky»);
- **никакого кремового/белого внешнего ободка (rim)**, только толстый чёрный контур;
- читаемость на тёмном — по правилу B библии: персонаж/котёл стоят на яркой плоской **плите-стикере** (круг или блоб яркого цвета палитры с чёрным контуром и жёсткой тенью) на тёмной сплошной поверхности `#1E1C42` (индиго-фиолетовый, не чёрный и не синий).

## Элементы (всего 7 картинок, count 1 у каждого; `model_hint: flux-kontext`)

Метод — правка утверждённых эталонов Flux Kontext (оркестратор подаёт `refs` по публичным URL). Промпты — инструкции правки на английском по образцу принятых в `docs/art/reviews/style-test-v3.md`, каждый содержит: thick black outline, hard black shadow, ZERO blur, no text; сцены неба — также «no gradients except the sky».

1. `bg-pool-sunset-grad` — kind `background`, 16:9, `sky_gradient: true`, ref `assets/art/approved/style-test-v3/bg-pool-sunset.png`. Правка: небо превращается в плавный градиент заката сверху вниз `#4B2A8A` → `#D6336C` → `#FF7A00` → `#FFC900` у горизонта (только небо); низкое плоское жёлтое солнце; всё остальное (персонажи, бассейн, шезлонги, гирлянда, пальмы) остаётся плоским с толстым чёрным контуром; земля — не зелёная, а плоский тёплый крем/тёмная силуэтная; без текста.
2. `bg-pool-dusk-grad` — kind `background`, 16:9, `sky_gradient: true`, тот же ref (sunset). Правка: сумерки: небо-градиент `#1E1650` → `#5B2F8F` → `#C2417D` → `#FF7A59`, гирлянда горит (плоские жёлтые круги), остальное плоское; солнце ушло.
3. `bg-pool-night-grad` — kind `background`, 16:9, `sky_gradient: true`, ref `assets/art/approved/style-test-v3/bg-pool-night.png`. Правка: небо-градиент `#0A0920` → `#17163F` → `#3A2F7E` у горизонта, плоские мелкие звёзды-крестики и плоская луна-диск `#FFC900` с чёрным контуром; бассейн плоский бирюзовый `#14B8B8`; персонажи с толстым чёрным контуром и яркими заливками, без белой/кремовой окантовки.
4. `avatar-pink-plate-night` — kind `avatar`, 1:1, ref `assets/art/trial-v2/avatar-1-pink.jpg`. Правка: фон — сплошной тёмный индиго `#1E1C42` на весь кадр; персонаж стоит на большой плоской лаймовой `#F1F333` плите-круге с толстым чёрным контуром и жёсткой чёрной тенью; никакой белой/кремовой окантовки вокруг персонажа.
5. `avatar-teal-plate-night` — kind `avatar`, 1:1, ref `assets/art/trial-v2/avatar-2-teal.jpg`. То же, плита-блоб кремовая `#FFF3DA` с чёрным контуром.
6. `pot-normal-plate-night` — kind `pot`, 1:1, ref `assets/art/trial-v2/pot-normal.jpg`. Фон тёмный индиго `#1E1C42`; котёл на плоской жёлтой `#FFC900` плите-круге; без окантовки; корпус котла строго плоский (без тонального перехода).
7. `pot-explosion-night-norim` — kind `effect`, 1:1, ref `assets/art/trial-v2/pot-explosion.jpg`. Фон чистый чёрный `#000000`; элементы взрыва без кремовой окантовки; дым — убрать или сделать плоским лаймовым/розовым из палитры; тень котла сплошная томатная `#DC341E`.

## Разрешённые пути

Только `docs/art/briefs/**` и `docs/art/prompts/**`; остальное — чтение.

## Критерии приёмки

- [ ] `art:lint` проходит; сумма `count` = 7; `sky_gradient: true` только у трёх элементов kind `background`; в остальных промптах слово gradient только с отрицанием.
- [ ] В промптах нет просьб о кремовом/белом ободке (допустимы только отрицания «no cream or white outer border»).
- [ ] `refs` только из `assets/art/approved/**` или `assets/art/trial-v2/**`.

## Out of scope

Генерация, изменение библии/палитры, код.
