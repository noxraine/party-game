---
id: fixes-frontend
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 15m
max_tool_calls: 60
max_turns: 40
---

## Цель

Минимальный ТВ-UI под новый протокол «Трагедии общин». `shared/**`, `server/**`, `tests/**` не трогать. Стили минимальные, визуальная доработка — позже (не вводить новых дизайн-решений, использовать существующие классы).

Протокол уже в `shared/src/types.ts` (`TragedyState`):
- `lockedPlayerIds?: readonly string[]` — id игроков, зафиксировавших объявление (стадия `declare`); только id, без значений.
- `allSubmittedEarly?: boolean` — идёт 5-секундный отсчёт, потому что все оставшиеся подключённые уже подали (последний неподавший отключился).

## ТВ (client-host/src/App.tsx)

1. `TragedyDeclare`: в карточке каждого игрока (список `room.players.map`) показывать иконку замка `🔒` (с `aria-label="зафиксировал"`), если `tragedy.lockedPlayerIds?.includes(p.id)`; для остальных — ничего не показывать (место под иконку резервируется, чтобы карточка не прыгала). Общая строка «🔒 Зафиксировали N из M» остаётся, как есть. Список замков брать только из `lockedPlayerIds`, а не выводить из других полей.
2. `TragedyDeclare` и `TragedyRequest`: если `tragedy.allSubmittedEarly` — под таймером показать заметный текст ровно: «Все подали, раскрываем через 5 секунд». Без отсчёта цифрами (кольцо таймера уже показывает `timerEndsAt`).
3. Телефон (client-player) не менять.

Никаких хардкодов чисел котла, никаких новых зависимостей. Проверки: typecheck, build.
