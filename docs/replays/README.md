# Replay-логи партий

Сервер умеет записывать партии и воспроизводить их детерминированно, без сокетов,
в одном процессе с виртуальными часами. Это используется для регрессионных тестов
и разбора рассинхронов (`stateHash`).

## Формат лога

Один файл на комнату: `${REPLAY_RECORD_DIR}/${code}.json`. Структура
(`server/src/replay/recorder.ts`, тип `ReplayFile`):

```jsonc
{
  "version": 1,
  "code": "1234",          // код комнаты
  "seed": 123456789,        // сид ГПСЧ комнаты (вся случайность игры)
  "duration": 10,           // длительность матча (10 | 20 | 30)
  "startedAt": 1730000000000, // время первого события (ms epoch)
  "hostToken": "…",         // токен возврата ведущего (опционально); токен
                            // мёртвой комнаты не секрет — нужен replay для reclaim
  "hostGraceMs": 300000,    // grace ожидания ведущего (опционально)
  "events": [
    // input — команда клиента: conn id сокета, event, payload, время t
    { "t": 0, "kind": "input", "conn": "abc", "playerId": null, "role": "host",
      "event": "room:create", "payload": { "duration": 10 }, "seq": 0 },
    // input room:reclaim_host — возврат ведущего по токену (payload содержит
    // code и token; в room:state токен никогда не рассылается)
    { "t": 0, "kind": "input", "conn": "ghi", "playerId": null, "role": null,
      "event": "room:reclaim_host", "payload": { "code": "1234", "token": "…" }, "seq": 9 },
    // timer — срабатывание серверного таймера в момент t; key есть только
    // у grace-таймера ожидания ведущего (replay срабатывает по ключу)
    { "t": 0, "kind": "timer", "seq": 3 },
    { "t": 0, "kind": "timer", "seq": 12, "key": "grace:1234" },
    // disconnect — отключение сокета. Отключение ведущего НЕ закрывает
    // комнату: таймеры фаз ставятся на паузу, запускается grace-таймер
    { "t": 0, "kind": "disconnect", "conn": "abc", "playerId": null,
      "role": "host", "seq": 5 },
    { "t": 0, "kind": "disconnect", "conn": "def", "playerId": "def",
      "role": "player", "seq": 7 }
  ],
  "final": {
    "t": 0,                 // время фиксации итога
    "seq": 42,              // последний seq рассылки room:state
    "stateHash": "…",       // hashState(room) — FNV-1a 64 от канонического JSON
    "phase": "results"
  }
}
```

События идут строго в порядке фактической обработки сервером. `seq` — счётчик
рассылок `room:state` на момент события (для диагностики рассинхрона).

## Как записать партию

Запусти сервер с переменной окружения `REPLAY_RECORD_DIR`:

```bash
REPLAY_RECORD_DIR=/tmp/replays npm run dev:server
```

Лог пишется при закрытии комнаты — когда ведущий явно уходит (`room:leave`,
комната закрывается сразу) или когда истекает grace после отключения ТВ.
Без `REPLAY_RECORD_DIR` рекордер полностью выключен.

Проверки из `orchestration/lib/check.mjs` поднимают свой сервер и сами задают
`REPLAY_RECORD_DIR` (временный каталог), тот же путь передаётся тесту в env.

## Отключение ведущего и возврат

Отключение ТВ больше не закрывает комнату (`server/src/commands.ts`):

- в лог попадает `disconnect` с `role: "host"`; комната получает
  `hostConnected=false` и `hostGraceEndsAt`, таймеры фаз ставятся на паузу;
- возврат ведущего — команда `room:reclaim_host {code, token}` (токен выдаётся
  в ack `room:create` и хранится в заголовке лога). В логе это `input`
  `room:reclaim_host`; после возврата `timerEndsAt` сдвигается на длительность
  паузы. В payload `room:state` токен не попадает никогда;
- если ведущий не вернулся за `HOST_GRACE_MS` (по умолчанию 5 мин),
  срабатывает grace-таймер: в логе `timer` с `key: "grace:<code>"`, комната
  закрывается и фиксируется `final`. Replay воспроизводит grace по ключу,
  чтобы ожидание ведущего не путалось с таймерами игр.

Явный `room:leave` ведущего закрывает комнату сразу (событие ухода в лог
закрываемой комнаты не попадает — `final` фиксируется до него).

## Отключение игрока и возврат

Отключение телефона НЕ ставит фазы на паузу (`server/src/commands.ts`):

- в лог попадает `disconnect` с `role: "player"`; игрок помечается
  `connected=false`, таймеры фаз продолжают идти, досрочные раскрытия
  считаются только по подключённым игрокам;
- возврат — команда `room:reclaim_player {code, token}` (токен выдаётся
  в ack `room:join`, в заголовке лога — `playerTokens` по conn-id).
  В логе это `input` `room:reclaim_player`; возвращаются тот же playerId,
  счёт/инсайты и приватное состояние. В payload `room:state` токены
  не попадают никогда;
- `room:join` с именем отключённого игрока место больше не возвращает
  (только replay старых логов без `playerGraceMs` идёт в legacy-режиме);
- если игрок не вернулся за `PLAYER_GRACE_MS` (по умолчанию 5 мин),
  срабатывает grace-таймер с ключом `player-grace:<code>:<playerId>`:
  токен умирает; в активной фазе игрок остаётся в списке отключённым,
  а на входе в lobby/intermission просроченные удаляются (имя свободно).
  Явный `room:leave` игрока сжигает токен сразу.

## Как воспроизвести

Каждый replay — отдельный процесс (модули игр хранят состояние в памяти):

```bash
node_modules/.bin/tsx server/src/replay/cli.ts /tmp/replays/1234.json
```

CLI печатает одной строкой JSON `{ "stateHash": "…", "expected": "…", "ok": true }`
и завершается с кодом 1 при несовпадении хеша (или ошибке воспроизведения,
например «расхождение таймеров»).

Раннер (`server/src/replay/replay.ts`, `replayLog(log)`) подменяет часы
виртуальными (`createVirtualClock(log.startedAt)`), восстанавливает соединения
по `conn`-id и прогоняет события через `dispatch`/`disconnect` с no-op
transport; `room:create` форсирует код и сид из лога. В конце сравнивается
`hashState` восстановленной комнаты с `final.stateHash`.

## Фикстуры

Все матчи — 8 ботов со смешанными стратегиями (2 greedy, 2 cooperator,
2 random, 2 chaotic; `RANDOM_SEED = 20261130`), кроме host-drop и
player-drop (6 ботов).
`SERVER_SEED` фиксирован у записей на собственном сервере
(`tests/lib/server.ts` `startSeededServer`): первая комната такого сервера
даёт предсказуемые code/seed/ротацию.

| Файл | duration | SERVER_SEED | Код / сид комнаты | Игры | Сценарий |
| --- | --- | --- | --- | --- | --- |
| `bot-match-8bots.json` | 10 | — (сервер обёртки) | `6012` / `1505085493` | focal-points | полный матч до results + переподключения chaotic |
| `host-drop.json` | 20 | 6 | `5257` / `10065456` | focal-points → fake-artist | два обрыва ТВ (фокальные точки, рисование ФХ) и reclaim по токену |
| `bot-match-seed4.json` | 20 | 4 | `9236` / `1430421160` | focal-points → who-in-room | полный матч до results + переподключения chaotic |
| `bot-match-seed0.json` | 20 | 0 | `2664` / `1416247` | focal-points → prisoners-dilemma | полный матч до results + переподключения chaotic |
| `bot-match-seed1.json` | 20 | 1 | `6270` / `11749833` | focal-points → profit-sharing | полный матч до results + переподключения chaotic |
| `player-drop.json` | 20 | 6 | `5257` / `10065456` | focal-points → fake-artist | три обрыва игрока (фокальные точки, рисование ФХ: не-фейк и фейк) и reclaim по токену, `PLAYER_GRACE_MS=120000` |

Финал каждого матча — акт «Трагедия общин» (`act3_tragedy`, стадии
`declare` → `reveal` → `request`): в логах есть input-события
`tragedy:declare` и `tragedy:request`, а переходы стадий — таймерные
события (стадия `reveal` не пропускается досрочно). Регрессия на эти
события — `tests/replay/tragedy-events.test.ts`.

## Как добавить фикстуру

1. Прогони бот-матч с сохранением лога:
   ```bash
   SAVE_FIXTURE=docs/replays/bot-match-10.json \
     node orchestration/lib/check.mjs tests/bots/bot-match.ts
   ```
   (или скопируй любой записанный лог в `docs/replays/<name>.json`).
   Для детерминированных матчей duration=20 на собственном сервере есть
   генератор `tests/bots/record-seeded-match.ts`:
   ```bash
   node orchestration/lib/check.mjs tests/bots/record-seeded-match.ts
   ```
   По умолчанию он идёт по сидам 4, 0, 1; уже сохранённые фикстуры не
   перезаписывает, а проверяет replay CLI. Переснять — `FORCE_RECORD=1`
   (или удалить файл); один сид — `SERVER_SEED=<n>` (+ `SAVE_FIXTURE=<path>`,
   `MATCH_DURATION=<10|20|30>`). Генератор сам поднимает сервер через
   `startSeededServer`, проверяет предсказание кода/сида/ротации, приватность
   payload'ов и сходимость replay до сохранения.
   Сокетный тест `tests/player-reconnect/player-drop.ts` сохраняет свою
   фикстуру `player-drop.json` сам (только после replay `ok:true` и только
   если файла ещё нет; существующую не перезаписывает). Истечение grace
   игрока покрыто in-process тестом `tests/player-reconnect/grace.ts`
   (виртуальные часы, короткий grace, сходимость replay по хешу).
2. Проверь фикстуру:
   ```bash
   node orchestration/lib/check.mjs tests/replay/replay.test.ts
   ```
   Тест прогоняет CLI по каждому `docs/replays/*.json` и требует совпадения
   хеша. Пока фикстур нет, он печатает `no fixtures yet` и проходит.
3. Если `stateHash` разошёлся из-за правки механики (новое поле в
   `room:state`, например `betrayerCount`), пересними бот-матчи инструментом:
   ```bash
   node orchestration/lib/check.mjs tests/replay/refresh-stale-fixtures.ts
   ```
   Он идемпотентен: переснимает только фикстуры, чей replay не сходится
   (`bot-match-seed<N>` — тем же генератором на том же SERVER_SEED,
   `bot-match-8bots` — тем же бот-матчем, `host-drop`/`player-drop` — их
   собственными сценариями через `SAVE_FIXTURE`, сценарий и SERVER_SEED
   не меняются). Расхождение host-drop/player-drop без правки механики —
   баг, а не устаревшая фикстура: сначала разберись с причиной.
