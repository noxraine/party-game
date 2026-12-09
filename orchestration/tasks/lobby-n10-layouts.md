---
id: lobby-n10-layouts
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 25m
max_tool_calls: 110
max_turns: 70
---

## Цель

Игровые экраны ТВ и телефона рассчитаны на ≤ 8 игроков. Сделать раскладки, которые без прокрутки и наложений вмещают 2–10
игроков на ТВ 1920×1080 и 1280×720 (с полями ~5 % под overscan) и на телефоне 390×844. Игровая логика не меняется.

## Контекст

- Протокол: у игрока теперь есть `color` (`PlayerColor`, 10 цветов); на ТВ есть `<CharacterSprite>` (`client-host/src/motion`),
  на телефоне `<CubeAvatar>` (`client-player/src/motion`). Лобби уже переделано предыдущими задачами — его не трогай
  (`client-host/src/screens/LobbyScreens.tsx`, `ColorPicker.tsx` на телефоне).
- Места с допущением ≤ 8 / 4 колонки:
  - `client-host/src/App.tsx`: аукцион (~`grid-cols-2 md:grid-cols-4`), трагедия — declare / reveal (две сетки по 4 колонки),
    итоги `Results` (высота списка ~строка 774+ и ниже, ранжирование 10 строк должно влезать);
  - `client-host/src/components/WhoInRoomScreen.tsx:81` (`grid-cols-2 lg:grid-cols-4`);
  - `client-host/src/components/FakeArtistGallery.tsx:21` (`ceil(√N)` колонок → при 10 рисунках 3 ряда не влезают):
    колонки N≤4 → N (мин. 2), 5–6 → 3, 7–8 → 4, 9–10 → 5, высота рисунков ограничена доступной высотой;
  - `client-player/src/components/FakeArtistVote.tsx:59` — если ещё не под 10, сделать под 10;
  - прочие `grid-cols-4`/фиксированные высоты в `PrisonersDilemmaScreen.tsx`, `ProfitSharingScreen.tsx`, `InsightsCorner.tsx` — проверь.
- Правило сетки ТВ: колонки = N≤4 → N, 5–6 → 3, 7–8 → 4, 9–10 → 5 (две строки максимум); карточки уменьшаются по размеру шрифта
  (clamp), имена обрезаются многоточием. Вынеси функцию `gridColsFor(n)` в `client-host/src/lib/layout.ts` и используй везде.
- Эмодзи-аватарки игроков (`p.emoji`) на ТВ замени (телефон уже сделан задачей lobby-ladder-player — проверь, не дублируй) на `<CharacterSprite color={p.color} anim="idle" size≈96–140>` там, где
  карточки игроков (аукцион, трагедия, кто в комнате, итоги); на телефоне — маленький `<CubeAvatar>`. Не трогай эмодзи артефактов.
- Стиль — neo-brutalism (чёрная обводка, жёсткая тень), как в `docs/art/ui/tokens.md`; tailwind-конфиг не трогать.

## Что сделать

1. `gridColsFor(n)` + применить во всех сетках игроков на ТВ.
2. Галерея фальшивого художника: колонки по правилу выше, рисунки вписаны по высоте.
3. Итоги: 10 строк рейтинга влезают в 1080p и 720p.
4. Телефон: голосовалки/списки игроков под 10 без горизонтальной прокрутки.
5. Добавь `?dev=grid&n=<2..10>` на ТВ: рендер одной сетки игроков (как в аукционе) с фиктивными
   игроками, для визуальной проверки.

## Критерии приёмки

- [ ] typecheck/build зелёные; логика и тексты игр не меняются (кроме аватарок).
- [ ] Ни одной сетки игроков на ТВ с жёсткими 4 колонками.

## Out of scope

- Лобби, сервер, `shared/`, социальные действия/SFX.
