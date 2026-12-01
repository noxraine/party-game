---
id: host-reconnect-qa
role: qa-engineer
allowed_paths:
  - tests/**
  - docs/replays/**
allow_shared: false
allow_balance: false
checks:
  - tests/replay/replay.test.ts
  - tests/replay/clock-drift.ts
  - tests/bots/bot-match.ts
  - tests/host-reconnect/host-drop.ts
  - tests/host-reconnect/grace.ts
expect_fail_if_confirmed:
  - tests/host-reconnect/host-drop.ts
  - tests/host-reconnect/grace.ts
max_wall_time: 30m
max_tool_calls: 120
max_turns: 80
---

## Цель

Покрыть тестами переподключение ТВ и адаптировать старые тесты к новому поведению
(отключение ведущего больше не закрывает комнату). Продакшн-код не меняешь.

## Контекст (уже реализовано)

- Отключение ведущего: комната жива, `room.hostConnected=false`, `room.hostGraceEndsAt`, таймеры фаз на паузе,
  через `HOST_GRACE_MS` (по умолчанию 5 мин) комната закрывается (`room:closed`).
- ack `room:create` содержит `hostToken`; `room:reclaim_host {code, token}` восстанавливает ведущего,
  сервер шлёт полное состояние; после возврата `game.timerEndsAt` сдвинут на длительность паузы.
- Явный `room:leave` ведущего закрывает комнату сразу и пишет replay-лог (`REPLAY_RECORD_DIR/${code}.json`);
  при grace-закрытии лог тоже пишется.
- Replay: `server/src/replay/cli.ts <file>`; формат и детали — `server/src/replay/recorder.ts`, `docs/replays/README.md`,
  `server/scripts/check-host-reconnect.mjs` (пример проверок backend).
- `tests/bots/bot-match.ts` (боты, SyncTracker, проверки приватности) — переиспользуй хелперы, можно вынести в
  `tests/lib/` модуль.

## Что сделать

1. `tests/bots/bot-match.ts` и `tests/replay/clock-drift.ts`: завершать партию `room:leave` ведущего
   (вместо/перед disconnect), чтобы лог писался как раньше. Смысл проверок не менять.
2. `tests/host-reconnect/host-drop.ts` (сокеты, `SMOKE_URL`): ТВ + 6 ботов (смешанные стратегии), короткий матч.
   - ТВ отключается посреди фазы фокальных точек на ~5 с и возвращается по токену; и второй раз — во время
     рисования «Фальшивого художника» (если ФХ не выпал в ротации — новая комната, до N попыток, как в
     `server/scripts/smoke-fake-artist.mjs`; печатай, сколько попыток).
   - Проверки: игроки получают `hostConnected=false` и `hostGraceEndsAt`; фаза не сменилась за время отсутствия;
     `timerEndsAt` после возврата сдвинут ≥ длительности паузы (с допуском); боты во время паузы могут отправлять
     ответы/рисунки; reclaim с неверным токеном и попытка игрока стать ведущим отклоняются; новый сокет ТВ получает
     полное состояние, его SyncTracker без `DESYNC`; ни одно `room:state` ни у кого не содержит токен
     (`PRIVACY_VIOLATION`), прочие проверки приватности как в bot-match (слово ФХ на ТВ и т.д.);
     матч доходит до `results`; затем `room:leave` → replay CLI этого лога `ok:true`.
   - Печатай `HOST DROP PASSED` и `REPLAY OK <hash>`; `SAVE_FIXTURE=<path>` копирует лог.
3. `tests/host-reconnect/grace.ts` (in-process, виртуальные часы, как `server/src/replay/replay.ts`): ведущий
   отключается и не возвращается → после grace комната закрыта; до истечения — жива и таймеры фаз не срабатывают;
   reclaim после закрытия отклоняется; replay записанного лога совпадает по хешу. Печатай `GRACE PASSED`.
4. `docs/replays/README.md` — коротко о новых событиях (`room:reclaim_host`, disconnect ведущего).

## Failure behavior

- Тест падает из-за самого теста — исправь тест.
- Нашёл баг продакшна — `verdict: "confirmed"`, findings с доказательствами, продакшн не трогай.
- Утечка токена/секрета — `PRIVACY_VIOLATION:` в выводе, `status: "escalate"`, `category: "privacy"`.

## Output

Только `structured_output` по схеме, `role: "qa-engineer"`, с `verdict`.
