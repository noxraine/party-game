---
id: social-phone
role: frontend-engineer
allowed_paths:
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 20m
max_tool_calls: 90
max_turns: 60
---

## Цель

Экран социальных действий на телефоне (GRO-20): после мини-игры игрок выбирает цель, одно из двух действий с ценой и
подтверждает. Деньги списывает сервер.

## Контекст

- Протокол на ветке (`git log -5 -p -- shared/src`): `social:act { kind: 'drink'|'push', targetId }` с ack,
  `socialPrice(kind, insights)` (цена или `null` = не хватает денег), `SOCIAL_ACTIONS_ENABLED`, `GameState.social?.actedIds`,
  окно действий — фазы `reveal`, `who_reveal`, `pd_reveal`, `fake_artist_results`, `profit_results`;
  фаза `social_interstitial` — сцены на ТВ.
- `client-player/src/App.tsx` (рендер по фазам ~строка 400), `components/TactileButton.tsx`, `lib/sfx.ts`
  (`sfxTap`, `sfxConfirm`, `sfxError`), `lib/haptics.ts`. Аватары — иконка куба цвета игрока (как в лобби, `components/lobby`).
- Стиль neo-brutalism: чёрная обводка, жёсткая тень, плоские цвета; см. существующие экраны лобби телефона.

## Что сделать

1. `client-player/src/components/SocialActions.tsx`, показывается в окне действий под существующим экраном итогов
   (или кнопкой «🍹 Угостить / 💦 Столкнуть» раскрывается поверх итогов — не прячь итоги совсем):
   - шаг 1: выбор цели — сетка других подключённых игроков (куб цвета + имя), себя нет;
   - шаг 2: две большие карточки «Принести напиток 🍹 — N очков» и «Столкнуть в бассейн 💦 — M очков», цена из
     `socialPrice(kind, me.insights)`; если `null` — карточка неактивна с текстом «Не хватает очков (нужно ≥ 20× цены)»
     или аналогично понятно; показывай текущий банк (`insights`);
   - шаг 3: подтверждение «Точно? Спишем N очков» → `social:act`; ack ok → «Готово! Смотри на ТВ после раунда» +
     `sfxConfirm`; ack error → текст ошибки + `sfxError`;
   - если игрок уже в `actedIds` — сразу экран «Готово! Смотри на ТВ».
   - Кнопка «Не сейчас» скрывает панель; окно короткое (12 с), поэтому интерфейс должен позволять уложиться в 3 тапа.
2. Фаза `social_interstitial`: экран «Смотри на ТВ 📺» (без деталей сцены).
3. Флаг `SOCIAL_ACTIONS_ENABLED === false` → ничего не показывается.
4. Dev-превью `?dev=social` в `client-player/src/main.tsx` (если есть аналог dev-превью; иначе — параметр в App):
   фейковое состояние с 6 игроками, `&step=target|action|confirm|done|poor` — для скриншотов без сервера.

## Критерии приёмки

- [ ] `typecheck`, `build` проходят.
- [ ] Нельзя выбрать себя; недоступное по цене действие неактивно; повторное действие в том же окне недоступно.
- [ ] Остальные экраны не меняются.

## Out of scope

- Сервер, shared, ТВ, музыка.
