---
# Машиночитаемая часть контракта задачи (читает run-worker.mjs).
id: short-kebab-id
role: backend-engineer          # backend-engineer | frontend-engineer | qa-engineer | game-theory-analyst | content-writer-ru
                                # креатив: art-director | illustrator | vector-artist | ui-designer | motion-designer | visual-qa
allowed_paths:                  # подмножество белого списка роли; пусто = весь список роли
  - server/src/**
allow_shared: false             # true = можно менять shared/src/** (включает protocol gate)
allow_balance: false            # true = можно менять числа баланса, выплаты, таймеры, правила
allow_integration: false        # только ui-designer/motion-designer: true = открыть client-*/src/(styles|tokens|motion)/** (+ обязательные typecheck, build)
checks:                         # доп. проверки сверх обязательных для роли
  - smoke:fake                  # креатив: art:lint | art:contrast | art:vectorize | tests/visual/<file>.mjs
expect_fail_if_confirmed: []    # для расследований QA: тест, который ДОЛЖЕН падать, если баг подтверждён
# max_turns / max_tool_calls / max_wall_time — опционально, для крупных задач (не больше 2× от роли)
---

## Цель

Одно действие с границами. Не «улучши X», а «сделай Y так, чтобы Z, не меняя W».

## Контекст

- Текущее состояние (что известно, гипотеза, ссылки на PR/issue).
- Файлы, с которых начать: `path/to/file.ts` (функция `foo`).
- Связанные инварианты (приватность, протокол, таймеры).

## Разрешённые пути

Повтор `allowed_paths` словами + что можно только читать.

## Критерии приёмки

- [ ] Проверяемый критерий 1 (какой тест/смоук доказывает).
- [ ] `typecheck`, `build` и обязательные смоуки роли проходят.
- [ ] Инвариант приватности сохранён.

## Out of scope

- Что делать НЕ надо, даже если хочется (рефакторинг, соседние баги — только в `findings`).
