# ГУРТ — промпты для картинок (English, hard neo-brutalism)

> Правило: каждый промпт = STYLE_PREFIX + (опц.) PALETTE_LOCK + сцена + NEGATIVE.
> Префикс не менять — это держит единый стиль. Для тёмных тем (dusk/night) — STYLE_PREFIX_DARK из раздела «Уроки стиль-теста v3».
> v3.1 (решения владельца t53u): кремовый ободок (rim) ОТВЕРГНУТ — только чёрный контур, никаких cream/white outer border.
> Градиент разрешён ТОЛЬКО для неба: в сценах с небом — фраза «The sky is a smooth gradient (only the sky), no gradients except the sky»
> и остановки темы из `palette.json.themes.*.sky.stops`; в JSON-брифе ставится `"sky_gradient": true` (только kind `background|scene`, проверяется `art:lint`).
> Старая мягкая версия: docs/art/creative-bible-v1-soft.md (не использовать); v3 с rim — docs/art/creative-bible-v3-rim.md (архив, не использовать).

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
No gradients, no soft or blurry shadows, no thin hairline outlines, no missing outlines, no cream or white outer border, no rim, no photorealism, no 3D bevel or extrusion, no watercolor, no airbrush, no glow, no text, no letters, no logos, no watermark, no Gumroad logo, no letter-G coin, no wooden or brown tavern palette.
```
- Для сцен с небом (`sky_gradient: true`) первое слово заменяется на «No gradients except the sky» — градиент допустим только у неба (t53u).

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

### Сцены с небом (sunset / dusk / night; kind `background|scene`, `"sky_gradient": true`)
`{STYLE_PREFIX без финального «no gradients»} {PALETTE_LOCK} Backyard pool party at {STAGE}. The sky is a smooth vertical gradient (only the sky), top to bottom: {STOP_0} at the top, {STOP_MID} in the middle, {STOP_100} at the horizon; no gradients except the sky — every character, object, pool, sun, moon, lantern and garland is a solid flat color with a thick black outline and a hard black offset shadow, zero blur. {NEGATIVE с «No gradients except the sky»}`
- Остановки тем (`palette.json.themes.*.sky.stops`):
  - sunset: `#4B2A8A` (0%) → `#D6336C` (35%) → `#FF7A00` (68%) → `#FFC900` (100%, свет у горизонта, низкое солнце).
  - dusk: `#1E1650` (0%) → `#5B2F8F` (40%) → `#C2417D` (75%) → `#FF7A59` (100%).
  - night: `#0A0920` (0%) → `#17163F` (55%) → `#3A2F7E` (100%, светлее у горизонта, где бассейн и огни).
- В JSON-брифе: `"sky_gradient": true` только у kind `background|scene`; промпт обязан содержать «no gradients except the sky» (`art:lint`).
- Небо надёжнее собирать в коде из `sky.stops` (градиент в SVG — только id `sky…`); картинкой заказываем передний план, небо в промпте — как намерение для композиции.
- Персонажи на тёмном в такой сцене — на ярких плоских стикера-плитах (см. STYLE_PREFIX_DARK), rim нет.

## Заметки
- Если модель «смягчает» стиль (нет обводки, мягкая тень, градиент) — перегенерировать с усиленным «THICK BLACK OUTLINE, HARD SHADOW NO BLUR» и, если есть, удачной картинкой как reference.
- Текст в картинках не генерируем: кириллица только в коде.
- После генерации: при необходимости вырезать фон, сжать; обводку не обрезать.

## Уроки стиль-теста v3

Источник: `docs/art/reviews/style-test-v3.md` (14 изображений, $0.88; Recraft vector — 8/8 отклонено, Flux Kontext от эталонов — 6/6 принято с условиями).
Внимание: исторические выводы раунда 2 упоминают кремовый rim — он ОТВЕРГНУТ владельцем (t53u, v3.1); актуальные шаблоны ниже уже без rim.

- **Recraft: лимит промпта 1000 символов.** Полные STYLE_PREFIX + PALETTE_LOCK + NEGATIVE не влезают — нужны краткие шаблоны по 500–650 символов; палитру указывать 3–5 хексами, не всей простынёй.
- **Recraft `vector_illustration` не использовать для персонажей и сцен.** Причины по приёмке: стиль уходит в ретро-плакат — тонкие тёмно-синие/коричневые обводки вместо толстой чёрной, нет жёсткой тени (кремовый rim тоже отсутствовал, но с v3.1 он и не нужен — отвергнут t53u); хексы из промпта игнорируются (приглушённые цвета, бирюзовая «ночь», небо без ступеней, архитектура вместо вечеринки, ломтики томата вместо котла); в 6 из 8 SVG — `<linearGradient>` (с v3.1 градиент допустим только у неба, id `sky…`). Допустимо только для иконок/вектора позже. Помните: `vector_illustration` стоит 2× ($0.08 против $0.04).
- **Рабочая схема для персонажей/котла/взрыва на тёмном: правка утверждённых эталонов Flux Kontext.** Референсы — публичные URL эталонов из репозитория (`assets/art/trial-v2/*`), без загрузки файлов. Стиль эталона (обводка, тень, плоские заливки) сохраняется отлично; принятые эталоны раунда 2 с кремовым rim правкой приводятся к v3.1 — rim убрать, добавить яркую плиту-стикер.
- **Хексы не держит ни одна модель.** Цветовая привязка к палитре темы — обязательная постобработка (vector-artist, `colorSnap`, `palette.json.svg.colorSnapMaxDistance`). В брифе хексы указываем как намерение, финальный цвет гарантирует colorSnap.
- **Фоны-сцены:** либо Kontext-правка эталонной сцены (`trial-v2/lobby-tv-scene.jpg` → двор у бассейна), либо небо собирается в коде/SVG из `themes.*.sky.stops` (градиент, id `sky…`; запасной плоский вариант — `bands`), а картинкой заказываем только передний план (персонажи, объекты). Волнистые края полос и облака вместо ровного неба — причина, по которой небо надёжнее в коде.
- **Луна в night разрешена** (решение задачи art-review-style-test-v3): плоский диск `#FFC900` с чёрной обводкой, без ореола и blur (библия, разделы 8, 12, 14).

### STYLE_PREFIX_DARK (тёмные темы dusk/night; заменяет бумажный фон светлого префикса; v3.1 — без rim)

Прежний STYLE_PREFIX заканчивается «Off-white paper background #F4F4F0» — на тёмном это конфликтует с фоном сцены. Тёмный вариант v3.1: только чёрный контур (rim отвергнут, t53u), фигура стоит на яркой плоской плите-стикере или ярком объекте сцены — силуэт отделяет контраст заливки к фону ≥ 3:1 (библия, раздел 5):

```
Hard neo-brutalist flat vector poster illustration: every character, object and UI shape has a thick consistent jet-black outline only, no cream or white outer border, plus a hard jet-black drop shadow offset down-right with ZERO blur (sticker / rubber-stamp look). Solid bright flat color fills only, no gradients, no soft shading, no airbrush, no 3D. Simple geometric construction with character (slightly chunky proportions, big simple facial features). Aggressive contrast. Solid flat dark navy background #1E1C42 filling the whole image edge to edge. Each figure stands on a bright flat sticker tile (a solid lime #F1F333 or cream #FFF3DA blob with its own thick black outline and hard black shadow), so the bright fill separates the silhouette from the dark background. No blur.
```

- Для взрыва: фон заменить на `pure flat black #000000 edge to edge`, тень героя — `solid tomato red #DC341E` (инверсия, библия раздел 5, D).
- Для dusk фон — `#221A4E` вместо `#1E1C42`; плита та же (лайм/крем), rim нет.
- Для ключевых героев («ГУРТ», котёл) на тёмном допустима цветная сплошная тень: `solid yellow #FFC900 hard shadow` вместо чёрной (библия, раздел 5, D); контур остаётся чёрным.
- NEGATIVE и PALETTE_LOCK — без изменений; в PALETTE_LOCK для тёмного добавлять surface/panel темы вместо бумаги (rim не добавлять).
- Сцены с небом вместо сплошного тёмного фона — шаблон «Сцены с небом» выше (`sky_gradient: true`).

### Шаблон правки эталона Flux Kontext (адаптация раунда 2 под v3.1: без rim)

`Keep the character exactly the same: thick black outline, flat {COLOR} body, same pose and face. Replace the off-white background with a solid flat dark navy #1E1C42 filling the whole image edge to edge. Remove any cream or white outer border: thick black outline only, no rim. Place the character on a bright flat sticker tile (solid lime #F1F333 or cream #FFF3DA blob with its own thick black outline and hard black shadow). Keep the hard black offset shadow with no blur. Flat solid colors only, no gradients, no glow, no text.`

- Если эталон уже с кремовым rim (принятые картинки раунда 2) — правка обязана убрать rim: `Remove the cream border ring around the figure, keep only the thick black outline`.
- Для сцены: `Redraw this scene in the exact same flat thick-black-outline sticker style with hard black offset shadows, no cream or white outer border around characters, each character on a bright flat sticker tile, but as {SCENE} … The sky is a smooth gradient (only the sky): {SKY_STOPS}; no gradients except the sky. No glow, no text.`
- Reference — публичный URL принятого эталона; seed фиксировать в манифесте.

## Уроки стиль-теста v3c (t55u: серия сцен, песок, квадратные головы)

Источник: `docs/art/reviews/style-test-v3c.md` (18 изображений, $0.72; 9 принято / 9 отклонено). Решения владельца t55u — библия, разделы 15–16.

- **Kontext держит композицию, если ref = мастер.** Мастер серии — `assets/art/approved/style-test-v3b/bg-pool-night-grad.png`
  (копия владельца — `assets/art/approved/master/owner-liked-night-pool.png`). Правка от мастера сохраняет пять человечков, гирлянду, пальму,
  бассейн и контур; сцену заката/сумерек заказываем как смену неба и реквизита от мастера, не с нуля. Для многораундовых правок ref — принятый
  результат предыдущего раунда (публичный fal CDN URL).
- **Небо — мягкий градиент со множеством оттенков, не 3–4 полосы** (t55u, только небо). В промпте перечислять 6–8 промежуточных оттенков и
  явно писать «an even smooth blend of many hues, not 3-4 flat bands»; перечисление 3–4 стопов даёт коралловую заливку без фиолетового верха (r1 заката отклонён).
- **Песок темнеет.** Модель уводит светлый песок в тёмную охру — писать «light pale summer sand #F6E2B3 (flat, light and sunny, not dark ochre)»;
  пески тем: закат `#F6E2B3`, сумерки `#D9B77A`, ночь `#C9A66B` (`themes.*.accents.sand`). Финальный hex — colorSnap, не промпт.
- **Смена формы головы: ref = уже квадратноголовый результат + перекраска.** Прямое «change the head shape» от круглоголового референса
  провалилось 5/5 (головы оставались круглыми, коробкой становилась кепка); перекраска от квадратноголового эталона — 3/3 принято.
  Эталон формы — `assets/art/approved/style-test-v3c/avatar-sq-teal-yellow.png`; прототип семейства — `assets/art/trial-v2/lobby-tv-scene.jpg`.
- **Hex Kontext не держит** (подтверждено снова): небо, песок, фон — привязка к палитре только постобработкой colorSnap или CSS.
- **Звёзды и второе солнце.** Для заката просить «no moon and no stars»; лишние звёзды/второй диск убирать при сборке (условия ревью v3c).

### Шаблон правки сцены серии (ref = мастер или принятый результат предыдущего раунда)

> Исторический шаблон v3c: песок (`{SAND_HEX}`) с t57u заменён деккингом — актуальный шаблон в блоке «Уроки стиль-теста v3d/v3e» ниже;
> ключ `accents.sand` удалён из палитры, hex'ы песка оставлены только как история.

`Keep this scene exactly the same in the same flat neo-brutalist sticker style: same five characters, garland, palm, pool, thick black outlines and hard black shadows with ZERO blur. Change only the sky and the ground. The sky (only the sky is a gradient) becomes a smooth {STAGE} blend of many shades from {TOP_HEX} at the top through {MID_HEXES} to {HORIZON_HEX} at the horizon, an even smooth blend of many hues, not 3-4 flat bands. The ground around the pool becomes light pale summer sand {SAND_HEX} (flat, light and sunny, not dark ochre) with a thick black outline along the pool edge. Keep the pool bright flat turquoise with 2-3 flat white highlight dashes; striped lounge chairs, a striped beach umbrella, a pink #FF90E8 swim ring with white stripes and palms on the sand, each flat with a thick black outline and a hard black offset shadow. No gradients except the sky. No cream or white outer border, black outline only. No stars, no moon (для заката — плюс low flat yellow sun disc). No text.`

- `{SAND_HEX}`: закат `#F6E2B3`, сумерки `#D9B77A`, ночь `#C9A66B`; для ночи вместо солнца — плоский жёлтый диск-луна, звёзды допустимы.
- Верхняя треть кадра — спокойное небо под UI-панели (композиция мастера).

### Шаблон квадратноголового аватара (исторический v3c: голова с плитой отвергнута t60u; актуальный эталон — чистый куб, блок v3f ниже)

`Keep this avatar exactly the same: same pose, same square box-shaped head with flat top and flat sides, same face and accessory, same thick black outline and hard black offset shadow, same dark indigo #1E1C42 background. Only recolor: the body, head and hands become flat {COLOR}, and the circle plate behind becomes {PLATE_COLOR}. Flat solid colors only. No cream or white outer border. No text.`

- Не просить «change the head shape» от круглоголового ref — не работает (урок выше); плита — круг, не скруглённый квадрат.

## Уроки стиль-теста v3d/v3e (t57u): деккинг, солнце, луна с кратерами, живые позы

Источник: `docs/art/reviews/style-test-v3d.md` (28 изображений, $1.12; v3d 7 принято / 8 отклонено, v3e 10 принято / 3 отклонено).
Решения владельца t57u — библия, разделы 15–17. Два мастера серии: ночь — `assets/art/approved/master/owner-liked-night-pool.png`,
закат — `assets/art/approved/master/owner-liked-sunset.png` (квадратные головы, многооттеночный градиент неба).

### Что работает

- **Раунд 2 целевой правкой от результата раунда 1.** Общий промпт не двигает солнце к горизонту и не рисует кратеры;
  работает только точечная правка: ref — fal CDN URL результата раунда 1, промпт меняет ровно один дефект и явно фиксирует остальное:
  `Change ONLY the sun: ... Keep everything else exactly the same — same five characters, garland, palm, pool, decking, moon, outlines and shadows.`
- **Деккинг.** Рабочая формулировка: `light wooden decking around the pool: flat pale honey-colored planks {DECK_HEX}, thin black seam lines
  between the planks, a thick black outline along the pool edge; flat solid color, not sand, not dark ochre`.
  Hex'ы: закат `#F0D3A0`, сумерки `#E3C08A`, ночь `#D9AE72` (`themes.*.accents.decking`); финальный цвет — colorSnap, не промпт.
- **Низкое солнце (закат).** `A big flat yellow sun disc #FFC900 with a thick black outline, low on the horizon, half-hidden behind the bushes.
  No stars, no moon.` Частичное перекрытие солнца гирляндой допустимо (принято в v3d).
- **Кратеры луны (ночь) — формулировка v3d ОТВЕРГНУТА (t61u/t73u).** «Add 3 flat dark-yellow ochre #E0A800 craters … each with its own thick black outline»
  дала контурные охровые кратеры; владелец отверг и чёрный контур у кратеров, и саму форму «круги с обводкой».
  Актуальное правило — плоские пятна без обводки, как блики на воде (блок v3f ниже). Из урока v3d остаётся только механика:
  целевая правка с фиксацией позиции и размера луны («keep the moon exactly in the same place and the same size»).
- **Смена конструкции тела — ref = уже квадратноголовый семейный результат.** Капсула и куб удались только от
  `assets/art/approved/style-test-v3d/char-fam-square.png`; от аватарного ref (`avatar-sq-teal-yellow.png`) конструкция съезжала обратно в квадрат (2/2).
- **Мимика от семейного ref — с первого раунда (6/6).** Рабочая формулировка:
  `Keep this exact character: same square head, same thick black outlines, same flat colors, same cream #FFF1D6 background.
  Change only the face and body language to show {EMOTION}: eyebrows, eyes and mouth all change shape, not just the mouth.
  Flexible hose-like arms and legs, squash and stretch, leaning pose with character. No gradients, no blur, no text.`
  Эмоции: joy, anger, sly, shock, sad, triumph. Крупный план с обрезкой тела рамкой — норма.
- **Живые позы.** Работают описания через действие и вес тела: `leaning on one leg, tapping the other foot` (idle);
  `stretched-out mid-air jump, squash and stretch, hard black shadow below` (jump);
  `hunched over the phone held in BOTH hands, tongue sticking out` (tap — раунд 2 с переформулировкой).

### Что не работает

- **Общий промпт для солнца/кратеров:** солнце остаётся вверху справа (как луна мастера), кратеры не появляются — нужна целевая правка (выше).
- **Целевая правка без фиксации соседей:** пропадают человечки (sunset-r2b), луна перерисовывается крупнее и уезжает на гирлянду (night-r2a) —
  всегда перечислять, что нельзя трогать, и фиксировать позицию/размер луны.
- **Спирали в глазах и точный угол наклона** Kontext не держит ни в одном раунде; «flying back from the blast» выходит весёлым прыжком.
  Позу «оглушён/отброшен взрывом» дорабатывать отдельным раундом или ручным/векторным редравом (`pose-knocked.png` принят с оговоркой:
  глаза-спирали не получились, лишний блоб-конечность).
- **Hex не держится** (снова): деккинг «подобный» hex, кратеры коричневатее `#E0A800` — привязка только colorSnap
  (`themes.*.accents.decking`, `themes.night.accents.crater`) или CSS из палитры.

### Шаблон сцены с деккингом (ref = мастер t57u или принятый результат предыдущего раунда)

`Keep this scene exactly the same in the same flat neo-brutalist sticker style: same five square-headed characters, garland, palm, pool, thick black outlines and hard black shadows with ZERO blur. The sky (only the sky is a gradient) stays a smooth {STAGE} blend of many hues, an even smooth blend, not 3-4 flat bands. Replace the sand with light wooden decking: flat pale planks {DECK_HEX} with thin black seam lines between the planks and a thick black outline along the pool edge. Keep striped lounge chairs, a beach umbrella, a pink #FF90E8 swim ring and palms on the decking, each flat with a thick black outline and a hard black offset shadow. {SUN_OR_MOON} No gradients except the sky. No cream or white outer border, black outline only. No text.`

- `{DECK_HEX}`: закат `#F0D3A0`, сумерки `#E3C08A`, ночь `#D9AE72`.
- `{SUN_OR_MOON}` закат: `A big flat yellow sun disc #FFC900 low on the horizon, half-hidden behind the bushes. No stars, no moon.`
- `{SUN_OR_MOON}` ночь (актуально, финал t73u): `The flat yellow moon disc #FFC900 stays top right, same place and size, with 9 flat irregular organic spots #E6BE2A like the pool water highlights — flat irregular spots, no outline, no gradient inside; only the outer moon disc keeps its thick black outline. Keep the stars. No sun.`
  Прежняя строка «3 flat dark-yellow ochre #E0A800 craters, each with a thick black outline» отвергнута (t61u/t73u) — не использовать.
- Для целевой правки раунда 2 менять только один дефект и добавлять `Keep everything else exactly the same` с перечислением (уроки выше).

## Уроки стиль-теста v3f (t60u + t61u + финал t73u/t74u): голова-куб, крестики, кратеры-пятна

Источник: `docs/art/reviews/style-test-v3f.md` (13 Kontext × $0.04 = $0.52 из лимита $0.80 + локальные перерисовки $0).
Решения владельца — библия, блок t60u–t74u, разделы 8–9, 13, 15–17. Приоритет над формулировками v3c/v3d выше.

### Что работает

- **Смена формы головы — только от ref, где куб уже чистый.** Рабочая схема (как и раньше с перекраской): взять чистую голову-куб
  (`assets/art/raw/style-test-v3f/char-cube-r1-C-yellow.png`, пусть и без тела) и достроить тело вокруг неё — 2/3 принято.
  Эталон головы — `assets/art/approved/style-test-v3f/char-cube-yellow.png`; ключевая фраза: `clean solid cube head, no plate or lid on top`.
- **Крестики в глазах работают, спирали — нет.** `eyes two bold black X, mouth big O` дали читаемую позу «отброшен взрывом» с первого раунда;
  спирали Kontext не нарисовал снова (2/2 rejected, подтверждение v3e). Идею со спиралями не заказывать.
- **Поза «отброшен взрывом» принята как есть (t61u)** — `pose-knocked-cube.png`; точный наклон модель не держит («tilted back ~45 degrees»
  читается почти как прыжок), владелец принял слабый наклон и малое число обломков — не перегенерировать ради них.
- **Кратеры луны — как блики на воде в том же кадре (финал t73u, вариант A):** 9 неровных органических плоских пятен `#E6BE2A`
  (`themes.night.accents.crater`), слегка другого оттенка, чем луна; `flat irregular spots, no outline, no gradient`;
  чёрная обводка — только у внешнего диска луны. Утверждённая сцена — `assets/art/approved/style-test-v3f/bg-pool-night-deck-moon-a.png`.
- **Локальная перерисовка области — $0 и без риска для сцены:** меняются только пиксели внутри диска луны, остальное побитово идентично
  (варианты A/B/C t61u). Утверждён A (9 пятен `#E6BE2A`); B (`#DAB224`, 12) и C (`#CEA620`, 15) отклонены t73u.

### Что не работает

- **Убрать плиту формулировкой от ref с плитой — не работает (6/6 rejected).** «Three-quarter view», «straight from the front, top face NOT visible»,
  «toy dice without dots» от `char-fam-square.png` — плита/крышка сверху осталась во всех трёх формулировках для обоих цветов.
  Форма головы меняется только от ref, где нужная форма уже есть (урок v3c/v3d, подтверждён).
- **Перекраска не меняет форму:** локальный recolor t60u сохранил чёрные контуры кратеров побитово — и именно контуры владелец отверг (t61u).
  Контурные круги → органические пятна требует перерисовки области, не перекраски.
- **Аксессуар без фиксации позиции съезжает:** «blue headphones» без «on the sides of the cube» дал наушники на торсе (r2-a rejected).
- **Hex не держится** (снова): бирюзовый куб светлее `#23A094` — финальный цвет только colorSnap к палитре.

### Шаблон тела вокруг чистой головы-куба (ref = чистый куб, напр. `char-cube-r1-C-yellow.png` / `char-cube-yellow.png`)

`Edit the reference image: keep this exact clean solid cube head, no plate or lid on top; zoom out and draw a small cartoon body: short flat torso, thin bendy rubber-hose arms and legs, blue headphones on the sides of the cube; chibi proportions, giant cube head about half of the figure. Thick black outline, hard black offset shadow zero blur, flat solid colors, no gradients, no soft shading. No text.`

- Перекраска в другие цвета игроков — от принятого куб-результата, только цвет; тень граней = цвет игрока × 0.82 (`palette.json.character`, эталон жёлтого `#CE9534`);
  наушники `#2F5577`/`#5A86A8` не перекрашиваются.

### Шаблон позы «отброшен взрывом» на кубе (ref = `char-cube-yellow.png`; принят t61u)

`Edit the reference image: keep the same yellow character with the same clean cube head; flying backward diagonally after an explosion, arms thrown wide, one leg bent one kicked up, mouth wide open shout, eyes two bold black X, flat orange explosion cloud with black outline, flat debris and black stars, speed lines; exactly two arms and two legs. Flat solid colors, no gradients, no soft shading. No text.`

- Не просить спирали в глазах (не рисует) и точный угол наклона (не держит); крестики + рот-О — рабочая мимика оглушения.

### Шаблон кратеров луны (финал t73u; для сцены или целевой правки диска)

`The flat yellow moon disc #FFC900 stays in the same place and the same size (top right), thick black outline on the outer disc only. Inside the disc: 9 flat irregular organic spots #E6BE2A, slightly different shade than the moon, like the pool water highlights in the same scene — flat irregular spots, no outline, no gradient inside. Keep the stars and everything else exactly the same.`

- Отвергнутые формулировки (не использовать): «2–4 craters #E0A800 with black outline» (t57u/t60u), «12 spots #DAB224» (t61u, рекомендация B отменена t73u).
- Надёжнее всего — локальная перерисовка внутри диска (python/numpy, $0): стереть старые кратеры базовым жёлтым, нарисовать пятна с антиалиасингом,
  сохранить внешнюю обводку и все пиксели вне диска (манифест v3f, moon-a).
