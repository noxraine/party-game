# Приёмка пакета style-test-v3 (визуальная оценка — оркестратор; оформлено арт-директором)

Чек-листы: `docs/art/styleguide/acceptance-avatar-dark.md`, `acceptance-scene-sunset.md`, `acceptance-scene-night.md`.
Манифест: `assets/art/raw/style-test-v3/manifest.json` (14 записей). Брифы: `docs/art/briefs/style-test-v3.json`.
Арт-директор картинки не видел: вердикты и наблюдения ниже — визуальная оценка оркестратора из задачи
`orchestration/tasks/art-review-style-test-v3.md`; единственный код-факт, проверенный напрямую, — наличие
`<linearGradient>` в SVG (grep по `assets/art/raw/style-test-v3/recraft-vector/*.svg`).

- Раунд 1: Recraft V3, `style=vector_illustration`, 8 изображений, $0.08 каждое (векторный стиль стоит 2×).
- Раунд 2: Flux Kontext, правка утверждённых эталонов `assets/art/trial-v2/*` (публичные URL из репозитория), 6 изображений, $0.04 каждое.
- Тема — из `docs/art/palette.json` → `themes` (библия v3, разделы 3–5).

## Таблица по 14 записям

| файл | модель / seed | стоимость | тема | вердикт | замечания (пункты чек-листов) |
| --- | --- | --- | --- | --- | --- |
| raw/style-test-v3/recraft-vector/bg-pool-sunset-1.svg | recraft-v3 vector_illustration / — | $0.08 | sunset | rejected | Итоги раунда 1 (ниже): тонкая цветная обводка вместо толстой чёрной, нет жёсткой тени; приглушённые цвета не из палитры (scene-sunset 5, 6, 8). Небо не 4 ступенями (scene-sunset 1, 2). `<linearGradient>` в этом файле нет. |
| raw/style-test-v3/recraft-vector/bg-pool-sunset-2.svg | recraft-v3 vector_illustration / — | $0.08 | sunset | rejected | То же + `<linearGradient>` в SVG (scene-sunset 7; запрещённый тег `palette.json.svg.forbiddenTags`). |
| raw/style-test-v3/recraft-vector/bg-pool-night-1.svg | recraft-v3 vector_illustration / — | $0.08 | night | rejected | Итоги раунда 1: тонкая цветная обводка, нет тени и кремового rim (scene-night 5, 6); фон «ночи» бирюзовый, цвета не из палитры (scene-night 8); небо не 3 полосами (scene-night 1). `<linearGradient>` ×3 в SVG (scene-night 7). |
| raw/style-test-v3/recraft-vector/bg-pool-night-2.svg | recraft-v3 vector_illustration / — | $0.08 | night | rejected | Итоги раунда 1: тонкая цветная обводка, нет тени и rim, цвета не из палитры, небо не ступенями (scene-night 1, 5, 6, 8). `<linearGradient>` в этом файле нет. |
| raw/style-test-v3/recraft-vector/avatar-pink-circle-night-1.svg | recraft-v3 vector_illustration / — | $0.08 | night | rejected | Итоги раунда 1: тонкая тёмно-синяя/коричневая обводка вместо чёрной, нет жёсткой тени, нет кремового rim (avatar-dark 2, 3, 5); цвета приглушённые, не из палитры (avatar-dark 8). `<linearGradient>` в SVG (avatar-dark 7). |
| raw/style-test-v3/recraft-vector/avatar-teal-drop-night-1.svg | recraft-v3 vector_illustration / — | $0.08 | night | rejected | То же (avatar-dark 2, 3, 5, 8) + `<linearGradient>` ×2 в SVG (avatar-dark 7). |
| raw/style-test-v3/recraft-vector/pot-normal-night-1.svg | recraft-v3 vector_illustration / — | $0.08 | night | rejected | Итоги раунда 1 (avatar-dark 2, 3, 5, 7, 8 по аналогии для героя); в одном из изображений котла вместо котла — ломтики томата (оркестратор, без уточнения файла). `<linearGradient>` ×2 в SVG. |
| raw/style-test-v3/recraft-vector/pot-explosion-night-1.svg | recraft-v3 vector_illustration / — | $0.08 | night | rejected | Итоги раунда 1: стиль ретро-плакат, тонкая цветная обводка, нет жёсткой тени и rim; цвета не из палитры. `<linearGradient>` в SVG (запрет градиентов). |
| raw/style-test-v3/kontext/avatar-pink-circle-night.png | flux-pro/kontext / 3878721703 | $0.04 | night | accepted (условно) | Чёрная обводка + кремовый rim, жёсткая тень, плоская заливка; читается на тёмном (avatar-dark 2, 3, 5, 10 — да). Фон `#011434` вместо `#1B1A3A` — слишком синий и тёмный: цветокоррекция colorSnap при векторизации (avatar-dark 8, 11). Персонаж — кепка и очки эталона, а не бокал из брифа: это правка эталона, осознанно. |
| raw/style-test-v3/kontext/avatar-teal-drop-night.png | flux-pro/kontext / 3315164742 | $0.04 | night | accepted | Тот же rim и жёсткая тень; палитра чистая (avatar-dark 2, 3, 5, 8 — да). Наушники и розовые щёки — вне брифа, но из эталона: принято как правка эталона. |
| raw/style-test-v3/kontext/pot-normal-night.png | flux-pro/kontext / 974223993 | $0.04 | night | accepted (условно) | Rim и монеты/звёзды хороши; корпус котла с лёгким тональным переходом (почти градиент) — на векторизации выровнять до плоского цвета (avatar-dark 7 применительно к герою). |
| raw/style-test-v3/kontext/pot-explosion-night.png | flux-pro/kontext / 2344590296 | $0.04 | night | accepted (условно) | Лучший результат раунда: чёрный холст, кремовый rim вокруг всех элементов, красно-жёлтый взрыв, жёсткие тени. Серые облака дыма вне палитры — убрать или перекрасить (avatar-dark 8 по аналогии; colorSnap). |
| raw/style-test-v3/kontext/bg-pool-sunset.png | flux-pro/kontext / 4192088103 | $0.04 | sunset | accepted (условно) | Небо ступенями (фиолет, малина, оранж + жёлтое солнце) читается как полосы, но края волнистые, не прямые (scene-sunset 1). Земля зелёная — вне палитры (scene-sunset 8). Бассейн светлее и «глянцевее» плоской плашки (scene-sunset 3). Персонажи без rim — на закате он не нужен. Верхняя треть свободна — годится под UI (scene-sunset 10 — да). Условия: colorSnap + ступени неба собрать в коде. |
| raw/style-test-v3/kontext/bg-pool-night.png | flux-pro/kontext / 422283469 | $0.04 | night | accepted (условно) | Настроение верное: тёмная ночь, гирлянда жёлтая/розовая/оранжевая, луна плоским диском, бассейн бирюзовый. Небо — не 3 строгих полосы, а облака и звёзды (scene-night 1); фон ближе к чёрному `#04050A`, чем к `#0F0E2A` (scene-night 8); у персонажей нет кремового rim (scene-night 5); шезлонги и растения приглушены. Условия: colorSnap, rim достроить при векторизации, ступени неба — в коде. |

## Итоги раунда 1 — Recraft vector_illustration: 8 из 8 отклонено

Наблюдения оркестратора (по раунду в целом):
- Стиль уходит в ретро-плакат/модернистскую иллюстрацию: тонкие обводки тёмно-синего/коричневого цвета, нет толстого чёрного контура, нет жёсткой тени, нет кремового rim.
- Цвета приглушённые и не из палитры — хексы из промпта проигнорированы: фон «ночи» получился бирюзовым; небо заката не в виде 4 ступеней; персонаж/здание-архитектура вместо вечеринки; в одном изображении вместо котла — ломтики томата.
- Код-факт (grep SVG): `<linearGradient>` в 6 из 8 файлов — `bg-pool-sunset-2`, `bg-pool-night-1`, `avatar-pink-circle-night-1`, `avatar-teal-drop-night-1`, `pot-normal-night-1`, `pot-explosion-night-1`; чистые — `bg-pool-sunset-1`, `bg-pool-night-2`. Нарушение «без градиентов» (библия, раздел 13; `palette.json.svg.forbiddenTags`).

**Вывод:** Recraft `vector_illustration` не держит наш жёсткий неообрутализм. Использовать только для иконок/вектора позже, не для сцен и персонажей. Уроки и тёмный STYLE_PREFIX — `docs/art/prompts.md`, раздел «Уроки стиль-теста v3».

## Итоги раунда 2 — Flux Kontext от утверждённых эталонов: 6 из 6 принято (с условиями)

- Стиль эталонов сохраняется отлично: обводка, rim, жёсткая тень, плоские заливки.
- Палитру (хексы) модель не держит: обязательна цветовая привязка к палитре темы на постобработке (vector-artist, `colorSnap`, `palette.json.svg.colorSnapMaxDistance`).
- Фон-ступени лучше собирать в коде/SVG под UI (библия, раздел 12: «Полосы неба рисуются кодом из `themes.*.bands`»), а картинкой оставлять персонажей и объекты.
- «Условно» = принят как raw при обязательной постобработке: colorSnap к палитре темы, выравнивание тональных переходов до плоского цвета, удаление/перекраска серого дыма, достройка rim у фигур ночи. Финальная приёмка — по чек-листам после векторизации.

## Деньги

- Расход пакета: сумма `cost_usd` по манифесту = **$0.88** из потолка **$1.50** (раунд 1: 8 × $0.08 = $0.64; раунд 2: 6 × $0.04 = $0.24).
- Принято: 6 (все Kontext, с условиями постобработки). Отклонено: 8 (все Recraft vector).

## Дальнейшие шаги (оркестратор / vector-artist)

1. Принятые Kontext-изображения скопировать в `assets/art/approved/`, в манифесте проставить `status: accepted`, `approved: <путь>`, `review: docs/art/reviews/style-test-v3.md` (делает оркестратор).
2. Векторизация с `colorSnap` к палитре темы; условия по каждому файлу — в таблице выше.
3. Ступени неба (`sunset` 4 полосы, `night` 3 полосы) — собирать кодом из `themes.*.bands`; из картинок брать передний план.
4. Луна: плоский жёлтый диск `#FFC900` с чёрной обводкой разрешён в ночной теме (решение задачи art-review-style-test-v3; библия, разделы 8, 12, 14).
