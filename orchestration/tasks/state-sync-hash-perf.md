---
id: state-sync-hash-perf
role: backend-engineer
allowed_paths:
  - server/scripts/**
allow_shared: true
allow_balance: false
checks:
  - server/scripts/smoke-sync.mjs
  - server/scripts/bench-hash.mjs
---

## Цель

Ускорить `hashState` в `shared/src/sync.ts`, не меняя API и формат (16 hex-символов, 64 бита).

## Контекст

Сейчас FNV-1a 64-bit считается через `BigInt` по каждому символу `canonicalJson`. В фазах «Фальшивого
художника» payload содержит data-URL рисунков (десятки–сотни КБ), хеш считается для каждого сокета на
каждый broadcast на сервере и на каждом телефоне — BigInt-цикл по сотням тысяч символов слишком медленный.

## Что сделать

1. В `shared/src/sync.ts` заменить реализацию на быструю без BigInt: два независимых 32-битных лейна
   (например, FNV-1a 32 с разными offset basis, через `Math.imul` и `>>> 0`), результат — конкатенация двух
   8-символьных hex = 16 символов. Обрабатывай UTF-16 code units (`charCodeAt`), как сейчас. Детерминированно в браузере и Node.
2. `server/scripts/bench-hash.mjs` (импорт из `@party-game/shared`): хеш объекта с 8 строками по 100 000 символов
   считается быстрее 40 мс в среднем за 20 прогонов (печатает время); одинаковый вход → одинаковый хеш; изменение
   одного символа → другой хеш; порядок ключей не влияет. Печатает `HASH BENCH PASSED`.
3. `SyncTracker`, `canonicalJson`, `StateMeta`, события — не трогать.

## Критерии приёмки

- [ ] `smoke-sync`, `bench-hash` и все обязательные проверки роли проходят.
- [ ] В `shared/src` изменена только функция `hashState` (и её приватные константы).

## Out of scope

Всё остальное.
