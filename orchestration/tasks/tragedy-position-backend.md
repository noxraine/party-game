---
id: tragedy-position-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/games/**
  - server/scripts/**
allow_shared: true
allow_balance: true
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
max_wall_time: 30m
max_tool_calls: 150
max_turns: 80
---

## Цель

Добавить 10-секундный экран позиции перед фазой объявления долей в «Трагедии общин».
Только сервер и протокол. Клиенты, `tests/**` и симуляции — следующие воркеры.
Числа баланса (лимит 85·√N, PD, ничья, бокс) не менять.

## Протокол (только аддитивно)

В `shared/src/types.ts`:

- Новый `GamePhase`: **`tragedy_position`** — после `auction_reveal`, до `act3_tragedy`.
- `TragedyStage` расширить значением `'position'`.
- Константа `TRAGEDY_POSITION_DURATION_MS = 10_000`.
- В `TragedyState` опционально:
  ```
  position?: { role: 'leader' | 'tied' | 'behind'; gap: number }
  ```
  Это поле **никогда не хранить в общем состоянии комнаты**. Только `viewFor` добавляет
  его игроку. Хосту не добавлять. `gap` — неотрицательное целое (инсайты целые).

Комментарий автомата матча обновить: `auction_reveal → tragedy_position → act3_tragedy (declare → request) → results`.

## Правила расчёта (только подключённые игроки)

Считать **после** вскрытия бокса и начисления «Золотой жилы» (инсайты уже финальные).

- Пул: `connected = players.filter(p => p.connected)`. Если пусто — как сейчас, intermission, без экрана.
- `max = max(insights)` среди connected, `second =` максимальное insights строго меньше `max`, либо `max`, если все равны.
- Игрок с `insights === max`:
  - если все connected с одинаковым банком → `role: 'tied'`, `gap: 0`;
  - иначе `role: 'leader'`, `gap: max - second` (отрыв до второго места; при нескольких лидерах с одним max это отрыв до следующего отличного банка).
- Игрок с `insights < max`: `role: 'behind'`, `gap: max - insights` (отставание до лидера).
- Отключённые не входят в max/second и не получают position (их view без поля, либо как behind от текущего max, если они ещё в списке — предпочти **не слать position отключённому**, не включать его банк в расчёт).

Никаких имён, id других игроков, списков банков или рангов в payload.

## Сервер

Сейчас `startTragedy` сразу ставит `act3_tragedy` / `declare` и таймер на request.

Новый поток, сохраняя вскрытие бокса и жилу в том же месте (в начале, до расчёта позиции):

1. Из `auction_reveal` → фаза `tragedy_position`, `tragedy.stage = 'position'`, таймер 10с.
   В `Room.game.tragedy` **нет** `position`. Остальные поля как при старте финала (`limit: null`, пустые declarations и т.д.).
2. По истечении 10с (или если нужно — без досрочного пропуска по кнопке, не выдумывай early-advance, если его нет в задаче) → `act3_tragedy` / `declare`, таймер как сейчас `TRAGEDY_DECLARE_DURATION_MS`, дальше без изменения.
3. `submitDeclaration` по-прежнему только в `act3_tragedy` + `declare`.
4. `viewFor`:
   - хост в `tragedy_position`: без `tragedy.position`, без чужих рангов; **скрывай insights всех игроков** (например `insights` чужих и своих на ТВ заменить так, чтобы по списку нельзя было восстановить места — проще обнулить/скрыть всем на ТВ `insights` в этой фазе, score если палит место — тоже не светить инсайты). Артефакты чужих и так скрыты.
   - игрок: только своё `tragedy.position`; **чужие `insights` скрыть** (оставить свои). Имена в списке игроков как обычно (это не «имена при отрыве»), но без банков нельзя понять, кто лидер.
   - После перехода в declare обычная видимость инсайтов возвращается (как сейчас в финале), если иное уже не было принято. Не расширяй скрытие на declare/request без нужды.
5. `cleanupRoom` / таймеры: новый таймер позиции очищать вместе с остальными.

## Смоуки (`server/scripts/**`)

`smoke.mjs` и `test-balance-mechanics.mjs` сейчас ждут `act3_tragedy` сразу после раскрытия аукциона. Обнови:

- после `auction_reveal` сначала `tragedy_position` (~10с), ТВ без `position` и без банков;
- затем `act3_tragedy` / declare — дальше как сейчас (лимит 85·√N + gap/2, бокс, капитал).
- Не ломай проверки лимита: gap по-прежнему после жилы.

## Не делать

- Не менять клиенты и `tests/**`.
- Не менять формулу лимита, PD, аукцион, дележ.
- Не класть `position` в общее состояние и не логировать его в хост-view.
