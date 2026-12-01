# Double-scaling: не начисляется ли награда в `insights` дважды

Дата: 2026-12-01. Задача: `orchestration/tasks/balance-double-scaling.md`.
Роль: game-theory-analyst. Код игр и числа баланса не менялись.

## Вердикт по порогам задачи

| Порог | Вердикт | Evidence |
| --- | --- | --- |
| Каждое разрешение добавляет выплату в `insights` ровно один раз | **pass** | `single-credit` (kind=code): 0 расхождений на 640 замерах (160 прогонов × 4 игрока), `docs/balance/sim/double-scaling.csv` |
| Два субраунда PD суммируются; ×1.5 применяется только ко второму | **pass** | `pd-multiplier-second-only` (kind=code): субраунд 1 = 5/−3, субраунд 2 = 8/−5; `delta = amount1 + amount2`, `score = amount2` во всех 40 прогонах PD |
| Смена `score` сама по себе `insights` не меняет | **pass** | Обнуление `score` на старте каждой мини-игры не трогает `insights` (см. список мутаций ниже); в симуляции `before` всегда равен стартовому банку |
| `game:reset` сохраняет `insights` и артефакты | **escalate** (дизайн-вопрос, не баг начисления) | `reset-preserves-bank` (kind=design): банк и артефакт пережили сброс в **20/20** прогонов; вопрос владельцу — так и задумано для вечера в одной комнате? |

Итог: баг удвоения **не воспроизведён**. Единственный открытый вопрос — перенос банка
между матчами после `game:reset` (эскалация владельцу, категория balance).

## Методика

- Раннер: `node orchestration/lib/check.mjs tests/balance/run.ts` (in-process, виртуальные
  часы, настоящие правила `server/games/*.ts`; профиль `studyDoubleScaling`,
  `tests/balance/studies-mechanism.ts:47–198`). Прогон от 2026-12-01, exit 0, `BALANCE RUN PASSED`.
- Сиды: `20261201 + i`, i = 0..19 (20 сидов). N = 4 игрока.
- Прогоны: 20 сидов × 8 скриптовых сценариев (focal, who, pd-all-coop, pd-all-betray,
  fake-artist, profit, auction, tragedy) + 20 прогонов «сыграть → reset → проверить банк»
  = 180 прогонов, 660 строк таблицы.
- Метрика: `delta_insights = insights_after − insights_before` на каждое разрешение фазы
  сравнивается с выплатой, посчитанной независимо по документированным правилам
  (константы `shared/src/types.ts:242–279`). Расхождение = fail раннера.
- Таблицы: `docs/balance/sim/double-scaling.csv`, `docs/balance/sim/double-scaling.json`.
- `gameReset` в движке (`tests/balance/engine.ts:238–247`) — точная копия последовательности
  `game:reset` из `server/src/commands.ts:441–455` (без `forgetRoom`), т.е. проверяется
  реальный путь сброса.

## Код: полный список мутаций `insights` (grep по `server/**/*.ts`)

| Файл:строка | Что делает |
| --- | --- |
| `server/games/focal-points.ts:245` | `score: points`, `insights: p.insights + points` (очки ≥ 0, `Math.max` не нужен) |
| `server/games/who-in-room.ts:205–206` | `score: delta`, `insights: Math.max(0, p.insights + delta)` |
| `server/games/prisoners-dilemma.ts:205` | `score: amount`, `insights: Math.max(0, p.insights + amount)` — вызывается один раз на субраунд |
| `server/games/fake-artist.ts:365` | `score: delta`, `insights: Math.max(0, p.insights + delta)` |
| `server/games/profit-sharing.ts:299` | `score: delta`, `insights: Math.max(0, p.insights + delta)` |
| `server/games/auction.ts:144` | `insights: p.insights − bid`; ставка зажата в `[0, insights]` (`auction.ts:90`), `score` не трогает |
| `server/games/tragedy-of-commons.ts:316` | `insights + insightDelta` — только переводы «Наследия енота» (`299–300`); взрыв котла `insights` не меняет |
| `server/src/rooms.ts:153` | `insights: 0` при создании игрока |

Других путей записи `insights` нет. Ни один из них не читает `p.score` — скрытого
«прибавить score к банку» (гипотеза 1) в коде не существует. Обнуление `score` на старте
мини-игры (`focal-points.ts:85`, `who-in-room.ts:84`, `prisoners-dilemma.ts:85`,
`fake-artist.ts:110`, `profit-sharing.ts:100`) и в `resetToLobby` (`focal-points.ts:264`)
касается только `score`.

Множитель PD: `prisoners-dilemma.ts:183–184` — `multiplier = isSecond ? PD_SECOND_MULTIPLIER : 1`
(1.5, `shared/src/types.ts:264`) передаётся в `calculatePayouts` только для текущего
субраунда; результат первого субраунда хранится в `pd.first` и повторно не пересчитывается
(гипотеза 2 не подтверждается). Округление симметричное: `Math.sign(x) * Math.round(|x|)`
(`prisoners-dilemma.ts:53–54`), поэтому −3 × 1.5 = −5 (а не −4).

## Таблица до/после (сид 20261201, банк 50; остальные 19 сидов дают идентичные строки для скриптовых ходов)

| Игра | Игрок | before | after | delta | expected | score | Комментарий |
| --- | --- | --- | --- | --- | --- | --- | --- |
| focal (все «кот») | p0–p3 | 50 | 60 | +10 | +10 | 10 | `INSIGHTS_MAJORITY` = 10, один раз |
| who (все голосуют за p0) | p0 | 50 | 45 | −5 | −5 | −5 | `WHO_PENALTY` = 5 |
| who | p1–p3 | 50 | 55 | +5 | +5 | 5 | `WHO_BONUS` = 5 |
| pd-all-coop | p0–p3 | 50 | 63 | +13 | +13 | **8** | 5 + round(5×1.5)=8; score = amount2 |
| pd-all-betray | p0–p3 | 50 | 42 | −8 | −8 | **−5** | −3 + (−round(3×1.5))=−5; score = amount2 |
| fake-artist (все голосуют за p1) | p2 (fake, не пойман) | 50 | 65 | +15 | +15 | 15 | `FA_ESCAPED_BONUS` = 15 |
| fake-artist | p0, p1, p3 | 50 | 50 | 0 | 0 | 0 | не пойман → бонуса ловцов нет |
| profit (2 greedy + 2 cooperator) | p0, p1 | 50 | 58 | +8 | +8 | 8 | предложение принято, доли 8/8/7/7 |
| profit | p2, p3 | 50 | 57 | +7 | +7 | 7 | сумма долей = 30, без удвоения |
| auction (ставки 5/10/0/20, банк 20) | p0 | 20 | 15 | −5 | −5 | 0 | списана только ставка |
| auction | p1 | 20 | 10 | −10 | −10 | 0 | |
| auction | p2 | 20 | 20 | 0 | 0 | 0 | |
| auction | p3 | 20 | 0 | −20 | −20 | 0 | ставка зажата банком (`auction.ts:90`) |
| tragedy (запросы 10/20/0/30, p3 с «Наследием енота», нечётный сид) | p0 | 50 | 40 | −10 | −10 | 0 | перевод енота: −10 донору |
| tragedy | p1, p2 | 50 | 50 | 0 | 0 | 0 | |
| tragedy | p3 | 50 | 60 | +10 | +10 | 0 | +10 держателю артефакта; взрыва нет |

Источник: `docs/balance/sim/double-scaling.csv` (строки 2–33 — сид 20261201; всего 640
строк-замеров + 20 строк reset). Для чётных сидов артефакта нет — переводы нулевые,
что также совпало с ожидаемым.

Ключевые наблюдения:

1. **PD не удваивает.** `delta = +13` (all-coop) и `−8` (all-betray) — ровно сумма двух
   субраундов; `score` равен только выплате второго субраунда (8 / −5). Если бы ×1.5
   применялся к сумме, delta был бы 15 / −9; если бы выплата начислялась дважды — 26 / −16.
   Ни одного такого случая в 40 прогонах PD.
2. **`score` — не вторая награда.** Во всех строках `score` равен дельте последнего
   разрешения (или 0 там, где игра `score` не пишет: auction, tragedy), а `insights`
   меняется ровно на ожидаемую выплату. Обнуление `score` при старте следующей игры
   банк не трогает (в reset-прогонах `score` после сброса = 0, банк = 60).
3. **Аукцион и трагедия не начисляют наград вообще** — только списание ставок и
   zero-sum переводы «Наследия енота» (сумма дельт по столу = 0).

## game:reset — перенос банка между матчами (escalate)

Прогон «focal (+10) → выдать артефакт `shield_chaos` → `game:reset` → focal (+10)»,
20 сидов, игрок p0 (`double-scaling.csv:642–661`):

| seed | банк после 1-й игры (= после reset) | банк после 2-й игры | delta 2-й игры | score после reset | артефакт после reset |
| --- | --- | --- | --- | --- | --- |
| 20261201 | 60 | 70 | +10 | 0 | `shield_chaos` сохранён |
| 20261202..20261220 | 60 | 70 | +10 | 0 | `shield_chaos` сохранён |

- `resetToLobby` (`focal-points.ts:257–280`) обнуляет только `score` (`264`);
  `insights` и `artifact` не трогает. `game:reset` (`commands.ts:441–455`) вызывает
  `resetToLobby` + `cleanupRoom` всех игр — ни один cleanup банк не сбрасывает.
- Указатель диктатора переживает сброс **намеренно**: комментарий
  `profit-sharing.ts:21–23` («Ротация диктатора переживает game:reset в той же комнате;
  сбрасывается только при закрытии комнаты»), сброс — `forgetRoom` (`48–50`).
- Начисление во втором матче корректно (+10, не +60 и не ×2): это **не баг удвоения**,
  а накопительный банк вечера. Но у этого есть балансные последствия: лидер первого
  матча входит во второй с форой, которая усиливает и без того пролидерские механики
  (капитал в трагедии = `insights + 15` за артефакт, `tragedy-of-commons.ts:269`;
  лимит котла растёт с разрывом). Сохранение артефактов через reset дополнительно
  закрепляет фору.

**Вопрос владельцу (escalation, category=balance):** банк и артефакты должны переживать
`game:reset` (формат «вечер в одной комнате» с накоплением) или каждый матч стартует
с чистого банка? Код сейчас реализует первый вариант, причём для ротации диктатора это
явно задокументировано как намеренное. Если задуман второй — нужен сброс `insights`/
`artifact` в `resetToLobby` (правка кода вне полномочий аналитика). Числа не предлагаю:
решение о формате вечера — за владельцем.

## UI (только чтение, out of scope задачи)

Подозрения «клиент суммирует score + insights» не подтвердилось: пульт показывает
`+{me.score}` как отдельный бейдж раунда (`client-player/src/App.tsx:721`,
`WhoInRoomVote.tsx:110` и др.), ТВ — `+{p.score}` рядом с банком
(`client-host/src/App.tsx:767`). Единственная сумма — `capital = me.insights + 15`
за артефакт (`client-player/src/App.tsx:1159`) — зеркалит серверный расчёт капитала
трагедии и удвоением не является.

## Артефакты

- `docs/balance/sim/double-scaling.csv` — 660 строк (640 замеров + 20 reset).
- `docs/balance/sim/double-scaling.json` — пороги, сиды, вердикт `escalate`
  (из-за дизайн-порога `reset-preserves-bank`; code-пороги pass).
- Команда прогона: `node orchestration/lib/check.mjs tests/balance/run.ts` — exit 0.
