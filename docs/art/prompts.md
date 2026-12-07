# ГУРТ — промпты для картинок (English, hard neo-brutalism)

> Правило: каждый промпт = STYLE_PREFIX + (опц.) PALETTE_LOCK + сцена + NEGATIVE.
> Префикс не менять — это держит единый стиль. Для тёмных тем (dusk/night) — STYLE_PREFIX_DARK из раздела «Уроки стиль-теста v3».
> Старая мягкая версия: docs/art/creative-bible-v1-soft.md (не использовать).

## STYLE_PREFIX (всегда в начале)
```
Hard neo-brutalist flat vector poster illustration: every character, object and UI shape has a thick consistent jet-black outline, plus a hard jet-black drop shadow offset down-right with ZERO blur (sticker / rubber-stamp look). Solid bright flat color fills only, no gradients, no soft shading, no airbrush, no 3D. Simple geometric construction with character (slightly chunky proportions, big simple facial features). Aggressive contrast. Off-white paper background #F4F4F0.
```

## PALETTE_LOCK (когда нужна точная палитра)
```
Palette only, solid fills: paper #F4F4F0, ink black #000000, hot pink #FF90E8, sunflower yellow #FFC900, teal #23A094, tomato red #DC341E, lime #F1F333, periwinkle #90A8ED, white #FFFFFF.
```

## NEGATIVE (в конце)
```
No gradients, no soft or blurry shadows, no thin hairline outlines, no missing outlines, no photorealism, no 3D bevel or extrusion, no watercolor, no airbrush, no glow, no text, no letters, no logos, no watermark, no Gumroad logo, no letter-G coin, no wooden or brown tavern palette.
```

## Шаблоны сцен

### Аватар (1 игрок) — подставить {COLOR}, {SHAPE}, {ACCESSORY}, {MOOD}
`{STYLE_PREFIX} {PALETTE_LOCK} Waist-up avatar of a party-game character built from simple geometric shapes, body and head filled solid {COLOR}, head silhouette based on {SHAPE}, wearing {ACCESSORY}, mood {MOOD}. Thick black outline around every part (head, body, hands, accessory). Hard black shadow offset down-right, no blur. Centered, square, plenty of paper background. {NEGATIVE}`
- Набор (8): круг/розовый/очки; квадрат/жёлтый/кепка; капля/бирюза/наушники; ромб/томат/бант; шестиугольник/лайм/шарф; овал/перивинкль/шапка; полукруг/оранж (tomato-adjacent, use #FF8A2A только если нужно; иначе розовый/жёлтый не дублировать)/бабочка; звезда/томат тёмный или второй акцент/усы.

### Котёл — норма
`{STYLE_PREFIX} {PALETTE_LOCK} A big chunky cooking pot (the "common pot") filled solid teal #23A094, thick black outline, hard black offset shadow. The pot is full of flat yellow coins and lime star-shaped Insight tokens, each coin and star also thick-outlined with a tiny hard shadow. A few coins float around. Centered on paper background, hopeful tension, poster-like. {NEGATIVE}`

### Котёл — взрыв
`{STYLE_PREFIX} {PALETTE_LOCK} The same chunky teal pot bursting: lid flying off, still thick-outlined. Yellow coins and lime stars explode outward. A big tomato-red #DC341E and yellow flat burst / starburst shape behind the pot, itself thick-outlined with a hard black shadow. Small smoke puffs as outlined flat gray circles. Dramatic, funny, aggressive contrast, centered on paper. {NEGATIVE}`

### Лобби на ТВ
`{STYLE_PREFIX} {PALETTE_LOCK} Wide 16:9 neo-brutalist living-room party: a large thick-outlined flat TV on the wall showing an abstract lobby (a square QR-like black-and-white block and empty colorful avatar circles, no readable text). 6 chunky outlined characters of different solid colors sit on a thick-outlined sofa and floor, holding thick-outlined phones, laughing. Furniture is simple geometric blocks with thick black outlines and hard offset shadows. Paper background, poster composition. {NEGATIVE}`

### Экран позиции (лидер / отстающие)
`{STYLE_PREFIX} {PALETTE_LOCK} Wide 16:9 poster composition: thick-outlined rectangular podium blocks in solid pink, yellow, teal, red, lime, periwinkle, each with a hard black offset shadow. One character in sunflower yellow stands on the tallest block wearing a small crown, thick outline, hard shadow. Several other outlined characters in different solid colors stand on lower blocks looking up with envy or determination. Clear hierarchy, lots of paper space at the top. {NEGATIVE}`

### Иконки (набор, 1:1, сетка 3×3)
`{STYLE_PREFIX} {PALETTE_LOCK} A 3x3 grid of chunky icons on paper: coin, star Insight token, pot, explosion burst, crown, handshake, lock, megaphone, clock. Each icon is a simple geometric shape, solid fill, thick black outline, hard black offset shadow, equal size. {NEGATIVE}`

### Фоны фаз (16:9, без персонажей)
`{STYLE_PREFIX} {PALETTE_LOCK} Abstract background for the "{PHASE}" phase: large overlapping flat geometric blocks in {COLOR_A} and {COLOR_B} on paper #F4F4F0, each block thick-outlined with a hard black offset shadow, lots of empty space in the center for UI. {NEGATIVE}`
- PHASE: lobby, focal points, auction, prisoner's dilemma, tragedy of the commons, results.

## Заметки
- Если модель «смягчает» стиль (нет обводки, мягкая тень, градиент) — перегенерировать с усиленным «THICK BLACK OUTLINE, HARD SHADOW NO BLUR» и, если есть, удачной картинкой как reference.
- Текст в картинках не генерируем: кириллица только в коде.
- После генерации: при необходимости вырезать фон, сжать; обводку не обрезать.

## Уроки стиль-теста v3

Источник: `docs/art/reviews/style-test-v3.md` (14 изображений, $0.88; Recraft vector — 8/8 отклонено, Flux Kontext от эталонов — 6/6 принято с условиями).

- **Recraft: лимит промпта 1000 символов.** Полные STYLE_PREFIX + PALETTE_LOCK + NEGATIVE не влезают — нужны краткие шаблоны по 500–650 символов; палитру указывать 3–5 хексами, не всей простынёй.
- **Recraft `vector_illustration` не использовать для персонажей и сцен.** Причины по приёмке: стиль уходит в ретро-плакат — тонкие тёмно-синие/коричневые обводки вместо толстой чёрной, нет жёсткой тени и кремового rim; хексы из промпта игнорируются (приглушённые цвета, бирюзовая «ночь», небо без ступеней, архитектура вместо вечеринки, ломтики томата вместо котла); в 6 из 8 SVG — `<linearGradient>`. Допустимо только для иконок/вектора позже. Помните: `vector_illustration` стоит 2× ($0.08 против $0.04).
- **Рабочая схема для персонажей/котла/взрыва на тёмном: правка утверждённых эталонов Flux Kontext.** Референсы — публичные URL эталонов из репозитория (`assets/art/trial-v2/*`), без загрузки файлов. Стиль эталона (обводка, rim, тень, плоские заливки) сохраняется отлично.
- **Хексы не держит ни одна модель.** Цветовая привязка к палитре темы — обязательная постобработка (vector-artist, `colorSnap`, `palette.json.svg.colorSnapMaxDistance`). В брифе хексы указываем как намерение, финальный цвет гарантирует colorSnap.
- **Фоны-сцены:** либо Kontext-правка эталонной сцены (`trial-v2/lobby-tv-scene.jpg` → двор у бассейна), либо ступени неба собираются в коде/SVG из `themes.*.bands` (библия, раздел 12), а картинкой заказываем только передний план (персонажи, объекты). Волнистые края полос и облака вместо ступеней — причина, по которой небо надёжнее в коде.
- **Луна в night разрешена** (решение задачи art-review-style-test-v3): плоский диск `#FFC900` с чёрной обводкой, без ореола и blur (библия, разделы 8, 12, 14).

### STYLE_PREFIX_DARK (тёмные темы dusk/night; заменяет бумажный фон светлого префикса)

Прежний STYLE_PREFIX заканчивается «Off-white paper background #F4F4F0» — на тёмном это конфликтует с фоном сцены (замечание illustrator, стиль-тест v3). Тёмный вариант, формулировки — из принятых Kontext-промптов раунда 2:

```
Hard neo-brutalist flat vector poster illustration: every character, object and UI shape has a thick consistent jet-black outline, plus a hard jet-black drop shadow offset down-right with ZERO blur (sticker / rubber-stamp look). Solid bright flat color fills only, no gradients, no soft shading, no airbrush, no 3D. Simple geometric construction with character (slightly chunky proportions, big simple facial features). Aggressive contrast. Solid flat dark navy background #1B1A3A filling the whole image edge to edge. Add a solid flat cream #FFF3DA border ring just outside the thick black outline of every figure, like a sticker cut line. No blur.
```

- Для взрыва: фон заменить на `pure flat black #000000 edge to edge`, тень героя — `solid tomato red #DC341E` (инверсия, библия раздел 5).
- Для dusk фон — `#2A2160` вместо `#1B1A3A`; rim тот же `#FFF3DA`.
- NEGATIVE и PALETTE_LOCK — без изменений; в PALETTE_LOCK для тёмного добавлять surface/panel/rim темы вместо бумаги.

### Шаблон правки эталона Flux Kontext (принятые формулировки раунда 2)

`Keep the character exactly the same: thick black outline, flat {COLOR} body, same pose and face. Replace the off-white background with a solid flat dark navy #1B1A3A filling the whole image edge to edge. Add a solid flat cream #FFF3DA border ring just outside the thick black outline, like a sticker cut line. Keep the hard black offset shadow with no blur. Flat solid colors only, no gradients, no glow, no text.`

- Для сцены: `Redraw this scene in the exact same flat thick-black-outline sticker style with hard black offset shadows, plus a solid flat cream #FFF3DA outer rim around each character, but as {SCENE} … Keep the top third as plain sky bands. No gradients, no glow, no text.`
- Reference — публичный URL принятого эталона; seed фиксировать в манифесте.
