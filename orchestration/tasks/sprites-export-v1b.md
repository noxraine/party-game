---
id: sprites-export-v1b
role: motion-designer
allowed_paths:
  - assets/art/motion/**
  - docs/art/motion/**
  - client-host/src/motion/**
  - client-player/src/motion/**
allow_shared: false
allow_balance: false
allow_integration: true
checks:
  - art:lint
---

## Цель

Починить `assets/art/motion/tools/export_sprites.py` из задачи `sprites-export-v1`, чтобы оркестратор мог его запустить. Больше ничего не менять.

## Контекст

- Тебе (воркеру) `python3` запускать нельзя (shell-guard) — скрипт запускает оркестратор и присылает вывод. Поэтому прочитай весь скрипт внимательно и исправь все ошибки, которые видны статически.
- Известная ошибка (запуск оркестратора, 01:50 UTC+1):
  ```
  File "assets/art/motion/tools/export_sprites.py", line 138, in main
      cells[name].append(cell_from(out))
  AttributeError: 'dict' object has no attribute 'append'
  ```
  Причина: строка ~117 `cells = {name: {} for name, _ in players}` — должен быть список `[]`.
- Окружение исправлено: `typecheck` на HEAD теперь зелёный (рассинхрон `@party-game/shared` был из-за симлинка `node_modules` на другой worktree; оркестратор переустановил зависимости).
- Проверь также: что `cell_from`, `encode_webp`, `write_if_changed`, сборка FX/phone/манифеста согласованы по типам (PIL Image vs numpy array), что `Image.fromarray(..., 'RGBA')` получает `uint8`, и что порядок кадров совпадает с `frames` в манифесте.

## Критерии приёмки

- [ ] Ошибка `cells` исправлена; другие статически видимые ошибки исправлены (перечисли в отчёте).
- [ ] `index.ts` (host/player) ссылаются ровно на те имена файлов, которые пишет скрипт.
- [ ] `typecheck`, `build`, `art:lint` — запусти через `node orchestration/lib/check.mjs`. Если `typecheck`/`build` падают только из-за ещё не сгенерированных `.webp`, напиши это в отчёте (оркестратор сгенерирует и перепроверит).

## Out of scope

- Компонент, экраны, новые ассеты, raw-исходники.
