---
id: n210-margin-frontend
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 10m
max_tool_calls: 25
max_turns: 20
---

## Цель

Запас котла τ теперь зависит от числа игроков: `potParamsForN(n).margin` из `@party-game/shared` (N=2 → 0.3, N=3..9 → 0.5, N=10 → 0.4; предварительно, t70u). Клиенты показывают запас из константы `TRAGEDY_POT_MARGIN` (всегда 50%) — при N=2 и N=10 это неправда. Исправь только эти 3 места, вёрстку не трогай:

- `client-host/src/App.tsx` ~612 (`TragedyDeclare`, `marginPercent`) и ~669 (`TragedyReveal`, `withMargin`): брать `potParamsForN(tragedy.totalPlayers).margin`.
- `client-player/src/App.tsx` ~1052 (текст «Котёл = сумма объявлений + запас N%»): то же, `potParamsForN(tragedy.totalPlayers).margin` (возьми `tragedy` из состояния комнаты так же, как рядом уже берутся поля трагедии).
- Убери неиспользуемый импорт `TRAGEDY_POT_MARGIN`, если он больше не нужен.

Проверки: typecheck, build.
