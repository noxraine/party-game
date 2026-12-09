---
id: tragedy-pot-backend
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
max_wall_time: 35m
max_tool_calls: 150
max_turns: 80
---

## Цель

Владелец утвердил (t40u) механику «котёл с запасом» для финала «Трагедии общин».
Объявления перестают быть cheap talk: из них считается размер котла.
Только сервер, протокол (`shared/src/types.ts`) и смоуки. Клиенты и `tests/**` — следующие воркеры.

**Правило исхода НЕ меняется:** сумма эффективных запросов ≤ котла → побеждает максимальный капитал;
сумма > котла или сумма = 0 → взрыв, побеждает минимальный эффективный запрос (щит хаоса приоритетнее).
Меняется только то, с чем сравнивается сумма: было `calculateAdaptiveLimit`, стало `pot`.
k=85, `POT_LIMIT_GAP_FACTOR`, PD, аукцион, фокальные — не трогать.

## Формула котла

```
L0  = calculateAdaptiveLimit(snapshot)           // 85·√N + gap/2, как сейчас, по снимку
S   = Σ effectiveDeclaration по снимку
pot = clamp(floor((1 + TRAGEDY_POT_MARGIN) · S), TRAGEDY_POT_MIN, L0)
```

- clamp: `Math.min(L0, Math.max(TRAGEDY_POT_MIN, floor(...)))`. Если `TRAGEDY_POT_MIN > L0` — котёл = L0.
- Новые константы в `shared/src/types.ts` (рядом с `POT_LIMIT_*`), с комментарием:
  - `TRAGEDY_POT_MARGIN = 0.3` — стартовое значение, утверждено владельцем как старт; финал подберёт аналитик.
  - `TRAGEDY_POT_MIN = 100` — **ВРЕМЕННОЕ** значение, не утверждено, предложит аналитик по симуляциям. Так и написать в комментарии.
  - `TRAGEDY_POT_REVEAL_DURATION_MS = 12_000`.
- Чистая экспортируемая функция в `server/games/tragedy-of-commons.ts`:
  `calculatePot(snapshot: readonly PotEntry[], gap?: ..., params?: { margin: number; min: number }): { limit: number; pot: number; sum: number }`
  (точная сигнатура на твоё усмотрение, но она должна быть чистой и без часов/случайности).
- Для симуляций баланса: экспортируй `setPotParamsForSim(params: { margin: number; min: number } | null)` —
  переопределяет margin/min в модуле (null = константы). Только для `tests/balance`, в продакшн-пути не вызывается.
  Комментарий об этом обязателен.

## Снимок и объявления

- Снимок фиксируется в момент перехода declare → reveal: игроки, `connected === true` в этот момент.
  N и gap для L0 считаются по снимку.
- `effectiveDeclaration`: подключённый подал объявление → `share` (0–100, `clampShare` как сейчас);
  у держателя `double_request` — `share × 2` (запрос у него тоже ×2).
- Подключён, но не подал → `floor(L0 / N)` (справедливая доля), помечать `defaulted: true`.
  (Для `double_request` дефолт не удваивать.)
- Отключился до фиксации → не входит в снимок, не влияет на S, N и gap.
- Отключился после фиксации → котёл не пересчитывается; его запрос = 0, как сейчас.

## Фиксация объявления (одна кнопка)

- `submitDeclaration`: второй вызов того же игрока → `{ ok: false, error: 'Объявление уже зафиксировано' }`. Перезаписи нет.
- Значения объявлений **скрыты до раскрытия**: в общем состоянии комнаты на стадии declare
  `tragedy.declarations` остаётся `[]`; добавь `declaredCount: number` («зафиксировали N из M», M = `totalPlayers`).
  Значения держать в приватной карте модуля (как запросы).
- Досрочный переход, когда зафиксировали все подключённые, — как сейчас (`maybeEarlyAdvance`, 2 с).

## Стадии (фаза `act3_tragedy`)

`TragedyStage` расширить значением `'reveal'`. Поток:

1. `tragedy_position` 10 с — без изменений.
2. `declare` 20 с — скрыто, `declaredCount`.
3. `reveal` 12 с (`TRAGEDY_POT_REVEAL_DURATION_MS`, без досрочного пропуска): в общее состояние пишутся
   `declarations` (все из снимка, `{ playerId, share, defaulted? }`, share — сырое, не ×2, чтобы не палить артефакт),
   `limit` (L0), `pot`, `declaredSum` (S). Видно ТВ и всем телефонам.
4. `request` 20 с — как сейчас; `pot` остаётся в состоянии (телефон его показывает).
5. `resolve`: сравнение `totalRequests > pot` (строгое, равенство безопасно), `totalRequests === 0` → взрыв без победителя, как сейчас.
   `determineWinner` получает `pot` вместо limit. Енот, щит, двойной запрос — без изменений.
   В `results` добавить агрегат без имён: `overDeclaredCount` (сколько игроков из снимка запросили больше объявленного,
   сравнение сырых значений; для `defaulted` — с дефолтом) и `overDeclaredTotal` (сумма превышений).

Поля в `TragedyState` добавлять аддитивно и опционально/nullable (`pot: number | null`, `declaredSum: number | null`,
`declaredCount: number`, `overDeclaredCount: number | null`, `overDeclaredTotal: number | null`; `TragedyDeclaration.defaulted?: boolean`).
Обнови комментарий автомата матча в types.ts.

## Приватность (viewFor)

- До стадии `reveal` никому (ТВ и телефонам) не уходят значения чужих объявлений. Своё объявление игрок может
  получать (например `myDeclaration` только в его view) — на твоё усмотрение, но хосту и другим нельзя.
- `requestSum` («Пульс котла»), `position`, скрытие банков — как сейчас.

## Детерминизм / replay

- Котёл — чистая функция снимка: без `Date.now`, `Math.random`, порядок суммирования по `room.players`.
- Объявления и запросы уже проходят как input-события `tragedy:declare/request` — ничего нового в рекордер не нужно,
  но проверь, что новый таймер стадии `reveal` ставится через `getClock().setTimer` (как остальные).
- `cleanupRoom` чистит все новые карты/снимки.

## Смоуки (`server/scripts/**`)

Обнови ожидания `smoke.mjs` и `test-balance-mechanics.mjs` под новый поток (declare → reveal 12 с → request) и
под сравнение с `pot`. Проверь в смоуке: повторное объявление отклонено; до reveal ТВ не видит значения;
pot = clamp(floor(1.3·S), 100, L0) на конкретных числах.

## Не делать

- Не менять клиенты и `tests/**`.
- Не менять k, gap-фактор, PD, аукцион, дележ, фокальные, правило победителя.
- Не делать индивидуального потолка объявлений (гипотеза H1 отклонена владельцем).
