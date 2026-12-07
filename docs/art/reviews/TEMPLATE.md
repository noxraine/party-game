# Приёмка пакета <batch> (заполняет оркестратор, глядя на картинки)

Чек-лист: `docs/art/styleguide/acceptance-<тип>.md`. Манифест: `assets/art/raw/<batch>/manifest.json`.

| файл | модель / seed | обводка толстая и непрерывная | тень жёсткая, без размытия | нет градиентов/glow | цвета из палитры | нет текста/логотипов | читается в 128 px | вердикт |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| raw/<batch>/x-1.png | recraft-v3 / 123 | да | да | да | да | да | да | accepted |

- Принятые копируются в `assets/art/approved/`; в манифесте `status: accepted`, `approved: <путь>`, `review: docs/art/reviews/<batch>.md`.
- Отклонённые: `status: rejected` + причина (какой пункт чек-листа), правка промпта уходит illustrator.
- Расход пакета: сумма `cost_usd` по манифесту = ___ USD.
