---
id: sfx-zzfx
role: frontend-engineer
allowed_paths:
  - client-host/src/**
  - client-player/src/**
allow_shared: false
allow_balance: false
checks:
  - typecheck
  - build
max_wall_time: 25m
max_tool_calls: 110
max_turns: 70
---

## Цель

Синтезированные в коде звуковые эффекты в стиле ZzFX (без аудиофайлов, без новых npm-зависимостей) для ТВ и телефона
(GRO-20, обязательная часть). Мягкий летний характер, не аркадный «пиу-пиу», громкость умеренная.

## Контекст

- ТВ: `client-host/src/lib/sounds.ts` (общий `AudioContext`, `ensureAudio`, `playCooperate`, `playBetray`),
  `client-host/src/lib/tension.ts` (`isMuted/setMuted`, ключ `dvorik:muted`), `client-host/src/lib/audioUnlock.ts`
  (`onPlayPressed()` — разблокировка в жесте «Играть», `installAudioUnlock()` — pointerdown/keydown).
  Кнопка mute уже есть в `client-host/src/App.tsx` (~строка 140).
- Телефон: `client-player/src/lib/sounds.ts`, `client-player/src/App.tsx`, `client-player/src/components/TactileButton.tsx`.
- Фазы: `shared/src/types.ts` `GamePhase`, `GameState.startsAt` (отсчёт 3-2-1 в лобби), `Room.players` (вход игрока = рост массива).

## Что сделать

1. Новый модуль `client-host/src/lib/sfx.ts`: маленький ZzFX-подобный синтезатор на WebAudio (осциллятор/шум + огибающая
   attack/sustain/release + slide частоты + опц. lowpass), один общий `AudioContext` (переиспользуй `ensureAudio` из
   `sounds.ts`: экспортируй геттер контекста, не создавай второй). Пресеты-функции:
   `sfxButton` (мягкий клик/тик для навигации пультом и нажатий), `sfxJoinPop` (пузырьковый «поп» при входе игрока),
   `sfxCountdownTick` (3, 2, 1) и `sfxCountdownGo` (старт), `sfxPotExplode` (глухой «бум» с шумом, без перегруза),
   `sfxSplash` (всплеск: фильтрованный шум с падающим фильтром + пара капель), `sfxSip` (короткий «глоток»/буль),
   `sfxRoundEnd` (тёплый аккорд-арпеджио 3 ноты), `sfxPush` (короткий «вжух»), `sfxCheers` (дзынь бокалов).
   Все уважают `isMuted()` из `tension.ts` и молчат, если контекст не `running`. Мастер-гейн общий, громкость ≤ 0.25.
   Пресеты `sfxSplash/sfxSip/sfxPush/sfxCheers` экспортируй — их будут вызывать сцены социальных действий.
2. Подключи на ТВ: вход нового игрока в лобби → `sfxJoinPop`; тики отсчёта 3-2-1 (по `startsAt`) → `sfxCountdownTick`,
   переход в игру → `sfxCountdownGo`; взрыв котла (там, где уже рисуется `Explosion`/`pot_explode`) → `sfxPotExplode`;
   смена фазы на любую фазу итогов мини-игры (`reveal`, `who_reveal`, `pd_reveal`, `fake_artist_results`,
   `profit_results`, `auction_reveal`) и `results` → `sfxRoundEnd` (один раз на вход в фазу); нажатия/фокус-переходы
   кнопок ТВ (Enter/стрелки по фокусируемым кнопкам) → `sfxButton` (не чаще раза в 80 мс).
   Звук на ТВ возможен только после `onPlayPressed()`/первого жеста — существующая логика разблокировки не ломается.
3. Mute на ТВ: существующая кнопка должна быть достижима с пульта (фокусируемая, в цепочке `spatialNav`, видимый фокус-ринг
   в стиле neo-brutalism) на экранах лобби и в игре; клавиша `M` тоже переключает mute. Состояние mute общее для sfx и
   tension (тот же `dvorik:muted`).
4. Телефон: `client-player/src/lib/sfx.ts` с тем же мини-синтезатором и только короткими UI-звуками: `sfxTap` (нажатие
   кнопок `TactileButton`/отправка ответа), `sfxConfirm` (успешная отправка/подтверждение), `sfxError` (мягкий «бу» на ошибку
   ack). AudioContext создаётся/резюмится в первом касании (pointerdown), до этого — тишина. Никаких длинных звуков и музыки
   на телефоне. Существующие `playCooperate/playBetray` оставить.
5. Флаг `SFX_ENABLED = true` (экспорт в каждом `sfx.ts`); при `false` все пресеты — no-op.

## Критерии приёмки

- [ ] `npm run typecheck`, `npm run build` проходят; новых зависимостей и аудиофайлов нет.
- [ ] Логика игры и протокол не тронуты (только client-*/src).
- [ ] Mute достижим с пульта и клавишей M; при mute ни один пресет не звучит.
- [ ] На телефоне до первого касания звук не создаётся.

## Out of scope

- Музыка (отдельная задача), сцены социальных действий, изменения сервера/shared.
