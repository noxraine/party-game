# ГУРТ — промпты для картинок (English, hard neo-brutalism)

> Правило: каждый промпт = STYLE_PREFIX + (опц.) PALETTE_LOCK + сцена + NEGATIVE.
> Префикс не менять — это держит единый стиль.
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
