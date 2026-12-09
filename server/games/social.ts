import type {
  GamePhase,
  Room,
  SocialActPayload,
  SocialScene,
} from '@party-game/shared';
import {
  SOCIAL_ACTIONS_ENABLED,
  SOCIAL_LEAD_MS,
  SOCIAL_MAX_SCENES,
  SOCIAL_SCENE_MS,
  socialPrice,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';
import { getClock, type TimerHandle } from '../src/runtime';

// Запись очереди с номером окна: очередь переносит остаток прошлых раундов,
// а взаимный толчок сливает только push-ы одного окна.
export interface QueuedAct {
  readonly scene: SocialScene;
  readonly round: number;
}

interface SocialRoomState {
  queue: QueuedAct[];
  actedIds: string[];
  sceneSeq: number;
  timer: TimerHandle | null;
}

// Авторитетная очередь живёт только здесь: цели до показа не попадают
// в GameState и broadcast. GameState.social — публичная проекция.
const states = new Map<string, SocialRoomState>();

const WINDOW_PHASES: readonly GamePhase[] = [
  'reveal',
  'who_reveal',
  'pd_reveal',
  'fake_artist_results',
  'profit_results',
];

export type ActValidation = { ok: true; price: number } | { ok: false; error: string };

export function validateAct(
  room: Room,
  playerId: string,
  payload: SocialActPayload,
): ActValidation {
  if (!SOCIAL_ACTIONS_ENABLED) {
    return { ok: false, error: 'Социальные действия выключены' };
  }
  if (!WINDOW_PHASES.includes(room.game.phase)) {
    return { ok: false, error: 'Действия доступны только на итогах раунда' };
  }
  const kind = payload?.kind;
  if (kind !== 'drink' && kind !== 'push') {
    return { ok: false, error: 'Неизвестное действие' };
  }
  const actor = room.players.find((p) => p.id === playerId);
  if (!actor) return { ok: false, error: 'Игрок не в комнате' };
  if (!actor.connected) return { ok: false, error: 'Игрок не подключён' };
  if (payload.targetId === playerId) {
    return { ok: false, error: 'Нельзя выбрать себя' };
  }
  const target = room.players.find((p) => p.id === payload.targetId);
  if (!target) return { ok: false, error: 'Такого игрока нет в комнате' };
  if (!target.connected) return { ok: false, error: 'Цель не подключена' };
  if (states.get(room.code)?.actedIds.includes(playerId)) {
    return { ok: false, error: 'В этом раунде действие уже использовано' };
  }
  const price = socialPrice(kind, actor.insights);
  if (price === null) {
    return { ok: false, error: 'Не хватает инсайтов для этого действия' };
  }
  return { ok: true, price };
}

// Взаимный толчок: push B→A уже в очереди того же окна + новый push A→B
// сливаются в одну сцену mutual_push на месте первой (id первой сохраняется).
export function enqueueAct(queue: readonly QueuedAct[], act: QueuedAct): QueuedAct[] {
  if (act.scene.kind === 'push') {
    const index = queue.findIndex(
      (q) =>
        q.round === act.round &&
        q.scene.kind === 'push' &&
        q.scene.actorId === act.scene.targetId &&
        q.scene.targetId === act.scene.actorId,
    );
    if (index >= 0) {
      const first = queue[index];
      const merged: QueuedAct = {
        round: first.round,
        scene: { ...first.scene, kind: 'mutual_push' },
      };
      return queue.map((q, i) => (i === index ? merged : q));
    }
  }
  return [...queue, act];
}

export function takeScenes(
  queue: readonly QueuedAct[],
  max: number,
): { scenes: SocialScene[]; rest: QueuedAct[] } {
  const count = Math.max(0, Math.min(max, queue.length));
  return {
    scenes: queue.slice(0, count).map((q) => q.scene),
    rest: queue.slice(count),
  };
}

export function submitAct(
  code: string,
  playerId: string,
  payload: SocialActPayload,
): { ok: true } | { ok: false; error: string } {
  const room = getRoom(code);
  if (!room) return { ok: false, error: 'Комната не найдена' };
  const check = validateAct(room, playerId, payload);
  if (!check.ok) return check;

  const existing = states.get(code);
  const state: SocialRoomState = existing ?? {
    queue: [],
    actedIds: [],
    sceneSeq: 0,
    timer: null,
  };
  if (!existing) states.set(code, state);

  // Детерминированный id без ГПСЧ комнаты: replay не должен расходиться.
  const scene: SocialScene = {
    id: `${code}-${state.sceneSeq}`,
    kind: payload.kind,
    actorId: playerId,
    targetId: payload.targetId,
  };
  state.sceneSeq += 1;
  state.queue = enqueueAct(state.queue, { scene, round: room.game.round });
  state.actedIds = [...state.actedIds, playerId];
  const price = check.price;

  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) =>
      p.id === playerId ? { ...p, insights: p.insights - price } : p,
    ),
    game: {
      ...r.game,
      serverTime: getClock().now(),
      social: {
        round: r.game.round,
        actedIds: [...state.actedIds],
        scenes: null,
        queued: state.queue.length,
      },
    },
  }));
  return { ok: true };
}

// Интерстишл между мини-играми: первые ≤ SOCIAL_MAX_SCENES сцен из очереди,
// по таймеру — done (обычный advance). Остаток остаётся в очереди.
export function startInterstitial(code: string, done: (code: string) => void): boolean {
  const room = getRoom(code);
  const state = states.get(code);
  if (!room || !state || state.queue.length === 0) return false;
  const { scenes, rest } = takeScenes(state.queue, SOCIAL_MAX_SCENES);
  state.queue = rest;
  if (state.timer) getClock().clearTimer(state.timer);
  const now = getClock().now();
  const duration = SOCIAL_LEAD_MS + scenes.length * SOCIAL_SCENE_MS;
  state.timer = getClock().setTimer(
    code,
    () => {
      state.timer = null;
      done(code);
    },
    duration,
  );
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'social_interstitial',
      timerEndsAt: now + duration,
      serverTime: now,
      social: {
        round: r.game.round,
        actedIds: [...state.actedIds],
        scenes,
        queued: rest.length,
      },
    },
  }));
  return true;
}

// Новое окно (старт следующей мини-игры): actedIds сбрасывается, проекция
// возвращается в game (мини-игры пересобирают game с нуля). Без действий
// в матче state нет — ни одного лишнего commit.
export function beginWindow(code: string): void {
  const state = states.get(code);
  if (!state) return;
  state.actedIds = [];
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      social: {
        round: r.game.round,
        actedIds: [],
        scenes: null,
        queued: state.queue.length,
      },
    },
  }));
}

// Перед аукционом/перерывом: scenes только в фазе social_interstitial.
export function clearScenes(code: string): void {
  const state = states.get(code);
  const room = getRoom(code);
  if (!state || !room?.game.social?.scenes) return;
  updateRoom(code, (r) =>
    r.game.social
      ? { ...r, game: { ...r.game, social: { ...r.game.social, scenes: null } } }
      : r,
  );
}

export function cleanupRoom(code: string): void {
  const state = states.get(code);
  if (state?.timer) getClock().clearTimer(state.timer);
  states.delete(code);
}