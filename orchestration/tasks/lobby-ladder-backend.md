---
id: lobby-ladder-backend
role: backend-engineer
allowed_paths:
  - server/src/**
  - server/games/**
  - server/scripts/**
  - shared/src/**
allow_shared: true
allow_balance: false
checks:
  - typecheck
  - build
  - smoke
  - smoke:fake
  - smoke:profit
max_wall_time: 25m
max_tool_calls: 120
max_turns: 70
---

## Цель

Серверная и протокольная часть лобби «лестница» (GRO-17, вариант A, утверждён владельцем): цвет игрока (10 цветов, уникальный),
VIP-игрок (первый вошедший) может стартовать матч с телефона, опциональный отсчёт 3-2-1 перед стартом. Всё обратно совместимо:
старые скрипты/боты/replay без новых полей ведут себя как раньше (кроме нового поля `color` у игрока).

## Контекст

- `shared/src/types.ts`: `Player`, `Room`, `GameState`, `MIN_PLAYERS=2`, `MAX_PLAYERS=10`, `MatchDuration = 10|20|30`.
- `shared/src/events.ts`: `CreatePayload { duration? }`, `JoinPayload`, `ClientToServerEvents`.
- `server/src/rooms.ts` (`createRoom`, `addPlayer` — сейчас раздаёт `emoji` из `PLAYER_EMOJI`), `server/src/commands.ts`
  (`dispatch`, валидатор payload `isValidPayload`/аналог около строки 180, `game:start` около строки 414), `server/src/index.ts`
  (тонкий адаптер сокетов), `server/games/match.ts` (`startMatch`).
- Длительность матча уже есть: `room:create { duration }` → `room.duration` → `selectRounds`. Не трогать.
- Палитра игроков (порядок важен, это id 1..10): pink, yellow, teal, tomato, lime, periwinkle, orange, violet, green, snow
  (`docs/art/palette.json` `players[]`, клиенты: `client-*/src/motion/sprites/index.ts` `PlayerColorName`).

## Что сделать

1. `shared/src/types.ts`:
   - `export const PLAYER_COLORS = ['pink','yellow','teal','tomato','lime','periwinkle','orange','violet','green','snow'] as const;`
     `export type PlayerColor = (typeof PLAYER_COLORS)[number];`
   - `Player` получает `readonly color: PlayerColor`. Поле `emoji` оставить (совместимость с replay/старым UI), его просто перестанут показывать.
   - `export function getVipId(room: Pick<Room,'players'>): string | null` — id подключённого игрока с минимальным `joinedAt`
     (при равенстве — порядок в массиве), `null`, если подключённых нет. Это единственный источник правды о VIP для сервера и клиентов.
   - `GameState` получает опциональное `readonly startsAt?: number | null` — момент конца отсчёта 3-2-1 (серверные мс), пока фаза `lobby`.
2. `shared/src/events.ts`:
   - `CreatePayload` получает `countdown?: boolean` (ТВ передаёт `true`; без поля — старый мгновенный старт).
   - `JoinPayload` получает `color?: PlayerColor` (желаемый цвет; если занят/невалиден — назначается свободный, ошибки нет).
   - Новое событие `'player:color': (payload: ColorPayload, ack) => void`, `ColorPayload { color: PlayerColor }`.
3. `server/src/rooms.ts`:
   - при входе назначать цвет: желаемый, если свободен, иначе первый свободный по порядку `PLAYER_COLORS` (детерминированно, без ГПСЧ);
   - реконнект по имени/токену сохраняет цвет; удалённый игрок освобождает цвет;
   - `setPlayerColor(code, playerId, color)`: только в `lobby`, цвет из списка, не занят другим игроком → ok, иначе ошибка
     `'Этот цвет уже занят'` / `'Неизвестный цвет'` / `'Цвет можно сменить только в лобби'`.
   - `Room` хранит флаг отсчёта только если он включён (например `readonly countdown?: true`; поле отсутствует, если не передано —
     чтобы старые записи не менялись сверх нового `color`).
4. `server/src/commands.ts` + `server/src/index.ts`:
   - валидатор: `room:create.countdown` — boolean|undefined; `room:join.color` — string|undefined; `player:color` — `{color:string}`;
   - `player:color`: только роль `player` в своей комнате → `setPlayerColor`;
   - `game:start`: разрешён ведущему (как сейчас) ИЛИ игроку, если `conn.playerId === getVipId(room)`; иначе
     `'Начать может только ведущий или первый игрок'`. Проверка `MIN_PLAYERS` (подключённых ≥ 2) — как сейчас;
     `MAX_PLAYERS` уже ограничивает вход — оставить и убедиться, что 11-й получает `'Комната заполнена'`.
   - если `room.countdown` и фаза `lobby`: `game:start` не стартует сразу, а ставит `game.startsAt = now + LOBBY_COUNTDOWN_MS`
     (`export const LOBBY_COUNTDOWN_MS = 3000` в shared) и таймер комнаты (через существующие room-таймеры runtime, чтобы replay их видел);
     по таймеру: если подключённых ≥ 2 → `startMatch`, иначе `startsAt = null` (отмена). Повторный `game:start` во время отсчёта — `{ok:true}` без
     второго таймера. Во время отсчёта новые входы ещё разрешены. Из `intermission` старт — как сейчас, без отсчёта.
   - без `countdown` поведение `game:start` не меняется (smoke ждёт `act1_focal` сразу после ack).
5. `server/scripts/smoke.mjs` (или новый `server/scripts/smoke-lobby.mjs`, подключи его в smoke, если он отдельный, не трогая orchestration):
   проверь: цвета уникальны и выдаются по порядку; `player:color` на занятый цвет → ошибка; на свободный → ок; VIP (первый) может
   `game:start`, второй игрок — нет; при 1 подключённом старт отклонён; с `countdown:true` после старта фаза `lobby` и есть `startsAt`,
   через ~3 с — `act1_focal`; уход VIP → VIP переходит ко второму.

## Критерии приёмки

- [ ] typecheck/build/smoke/smoke:fake/smoke:profit зелёные.
- [ ] Без `countdown`/`color` старые сценарии ведут себя как прежде; изменение hash состояния — только из-за нового поля `color`.
- [ ] Цвет не может совпасть у двух игроков ни при каком порядке событий; назначение цвета детерминировано.
- [ ] В отчёте: перечисли изменения протокола (`protocol_changed: true`).

## Out of scope

- Клиенты, тесты в `tests/**`, replay-фикстуры (это следующие задачи), баланс, `orchestration/**`.
