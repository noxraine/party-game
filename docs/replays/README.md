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
  "events": [
    // input — команда клиента: conn id сокета, event, payload, время t
    { "t": 0, "kind": "input", "conn": "abc", "playerId": null, "role": "host",
      "event": "room:create", "payload": { "duration": 10 }, "seq": 0 },
    // timer — срабатывание серверного таймера в момент t
    { "t": 0, "kind": "timer", "seq": 3 },
    // disconnect — отключение игрока (отключение ведущего закрывает комнату
    // и фиксирует final, поэтому в лог не попадает)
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

Лог пишется при закрытии комнаты — когда ведущий отключается (или уходит из
комнаты). Без `REPLAY_RECORD_DIR` рекордер полностью выключен.

Проверки из `orchestration/lib/check.mjs` поднимают свой сервер и сами задают
`REPLAY_RECORD_DIR` (временный каталог), тот же путь передаётся тесту в env.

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

## Как добавить фикстуру

1. Прогони бот-матч с сохранением лога:
   ```bash
   SAVE_FIXTURE=docs/replays/bot-match-10.json \
     node orchestration/lib/check.mjs tests/bots/bot-match.ts
   ```
   (или скопируй любой записанный лог в `docs/replays/<name>.json`).
2. Проверь фикстуру:
   ```bash
   node orchestration/lib/check.mjs tests/replay/replay.test.ts
   ```
   Тест прогоняет CLI по каждому `docs/replays/*.json` и требует совпадения
   хеша. Пока фикстур нет, он печатает `no fixtures yet` и проходит.
