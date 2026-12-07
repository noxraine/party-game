# Приёмка пакета <batch> (заполняет оркестратор, глядя на картинки)

Чек-лист: `docs/art/styleguide/acceptance-<тип>.md`. Манифест: `assets/art/raw/<batch>/manifest.json`.

| файл | модель / seed | тема | обводка толстая и непрерывная (на тёмном + кремовый rim) | тень жёсткая, без размытия | нет градиентов/glow | цвета из палитры темы | нет текста/логотипов | читается в 128 px | вердикт |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| raw/<batch>/x-1.png | recraft-v3 / 123 | sunset / dusk / night / day | да | да | да | да | да | да | accepted |

- Тема — из `docs/art/palette.json` → `themes` (библия v3, разделы 3–5): на тёмных темах проверяй кремовый rim/обводку по чек-листу (`acceptance-avatar-dark.md`, `acceptance-scene-night.md`).

- Принятые копируются в `assets/art/approved/`; в манифесте `status: accepted`, `approved: <путь>`, `review: docs/art/reviews/<batch>.md`.
- Отклонённые: `status: rejected` + причина (какой пункт чек-листа), правка промпта уходит illustrator.
- Расход пакета: сумма `cost_usd` по манифесту = ___ USD.
