import type {
  LegacyTransfer,
  Player,
  Room,
  TragedyDeclaration,
  TragedyRequest,
  TragedyState,
} from '@party-game/shared';
import {
  GOLD_VEIN_INSIGHTS,
  POT_LIMIT_GAP_FACTOR,
  potParamsForN,
  RACCOON_DISABLED_AT_TWO,
  RACCOON_RANDOM_VICTIM_ON_ALL_ZERO,
  RACCOON_SHARE_PERCENT,
  TRAGEDY_DECLARE_DURATION_MS,
  TRAGEDY_DISCONNECT_EARLY_DELAY_MS,
  TRAGEDY_EARLY_DELAY_MS,
  TRAGEDY_EARLY_ON_DISCONNECT,
  TRAGEDY_POSITION_DURATION_MS,
  TRAGEDY_POT_MIN,
  TRAGEDY_POT_REVEAL_DURATION_MS,
  TRAGEDY_REQUEST_DURATION_MS,
} from '@party-game/shared';
import { getRoom, updateRoom } from '../src/rooms';
import { getClock, roomRandom, type TimerHandle } from '../src/runtime';
import { takeSealedBox } from './auction';

export interface FinalePlayer {
  readonly id: string;
  readonly artifact: Player['artifact'];
  readonly insights: number;
  readonly capital: number;
  readonly request: number;
  readonly effectiveRequest: number;
  // R2: запрос не подан, в resolve подставлено объявление снимка (или доля).
  readonly defaulted?: boolean;
  // R3: вне снимка и без явного запроса — не кандидат победы и не жертва енота.
  readonly excluded?: boolean;
}

// Участник снимка declare → reveal: только подключённые в момент фиксации,
// в порядке room.players. declaration — сырая доля (null = не подал).
export interface PotEntry {
  readonly playerId: string;
  readonly insights: number;
  readonly hasDoubleRequest: boolean;
  readonly declaration: number | null;
}

export interface PotCalculation {
  readonly limit: number;
  readonly pot: number;
  readonly sum: number;
  readonly declarations: readonly TragedyDeclaration[];
}

const declarations = new Map<string, Map<string, number>>();
const requests = new Map<string, Map<string, number>>();
const potSnapshots = new Map<string, PotCalculation>();
const peekUsed = new Set<string>();
const stageTimers = new Map<string, TimerHandle>();

let potParamsOverride: { margin: number; min: number; k?: number } | null = null;

// Только для tests/balance; в продакшн-пути не вызывается, защищён PARTY_GAME_SIM=1.
// Переопределяет margin/min котла и коэффициент k при √N для симуляций
// (null = сброс к константам из shared, разрешён всегда).
export function setPotParamsForSim(
  params: { margin: number; min: number; k?: number } | null,
): void {
  if (
    params !== null &&
    (process.env.NODE_ENV === 'production' || process.env.PARTY_GAME_SIM !== '1')
  ) {
    throw new Error(
      'setPotParamsForSim: только для tests/balance (нужен PARTY_GAME_SIM=1, в production запрещён)',
    );
  }
  potParamsOverride = params;
}

function clearTimer(code: string): void {
  const timer = stageTimers.get(code);
  if (timer) getClock().clearTimer(timer);
  stageTimers.delete(code);
}

export function cleanupRoom(code: string): void {
  clearTimer(code);
  declarations.delete(code);
  requests.delete(code);
  potSnapshots.delete(code);
  peekUsed.delete(code);
}

function adaptiveLimitFromInsights(insights: readonly number[], k?: number): number {
  if (insights.length === 0) return 0;
  const gap = Math.max(...insights) - Math.min(...insights);
  const coeff = k ?? potParamsOverride?.k ?? potParamsForN(insights.length).k;
  return (
    coeff * Math.sqrt(insights.length) +
    gap * POT_LIMIT_GAP_FACTOR
  );
}

export function calculateAdaptiveLimit(players: readonly Player[]): number {
  return adaptiveLimitFromInsights(
    players.filter((p) => p.connected).map((p) => p.insights),
  );
}

// Чистая функция снимка (без часов и случайности): L0 = k(N)·√N + gap/2
// (k и margin — из potParamsForN(N), N = число записей снимка),
// S = Σ эффективных объявлений (не подавшим — справедливая доля floor(L0/N),
// double_request удваивает поданное объявление, но не дефолт),
// pot = clamp(floor((1+margin)·S), min, L0). Порядок суммирования — порядок
// entries (room.players). Если min > L0 — котёл = L0.
// Необязательный params — только для tests/balance; рантайм вызывает без params.
// potParamsOverride может быть выставлен лишь через setPotParamsForSim под
// PARTY_GAME_SIM=1 (в production недоступен).
export function calculatePot(
  snapshot: readonly PotEntry[],
  params?: { margin: number; min: number; k?: number },
): PotCalculation {
  const { margin, min } =
    params ?? potParamsOverride ?? { margin: potParamsForN(snapshot.length).margin, min: TRAGEDY_POT_MIN };
  const limit = adaptiveLimitFromInsights(snapshot.map((e) => e.insights), params?.k);
  const fairShare = snapshot.length > 0 ? Math.floor(limit / snapshot.length) : 0;
  const listed: TragedyDeclaration[] = [];
  let sum = 0;
  for (const entry of snapshot) {
    const defaulted = entry.declaration === null;
    const share = entry.declaration ?? fairShare;
    sum += defaulted ? share : entry.hasDoubleRequest ? share * 2 : share;
    listed.push(
      defaulted
        ? { playerId: entry.playerId, share, defaulted: true }
        : { playerId: entry.playerId, share },
    );
  }
  const pot = Math.min(limit, Math.max(min, Math.floor((1 + margin) * sum)));
  return { limit, pot, sum, declarations: listed };
}

function pickRandom<T>(code: string, items: readonly T[]): T {
  return items[Math.floor(roomRandom(code) * items.length)];
}

export function determineWinner(
  code: string,
  players: readonly FinalePlayer[],
  totalRequests: number,
  pot: number,
): string | null {
  // R4: кандидаты — подавшие запрос ∪ участники снимка; вне-снимочные нули
  // R3 (excluded) не участвуют ни в одной ветке, включая щит.
  const eligible = players.filter((p) => !p.excluded);
  if (eligible.length === 0) return null;
  // Все промолчали (сумма запросов 0) — котёл взрывается, победителя нет.
  if (totalRequests === 0) return null;
  if (totalRequests <= pot) {
    const maxCapital = Math.max(...eligible.map((p) => p.capital));
    return pickRandom(code, eligible.filter((p) => p.capital === maxCapital)).id;
  }
  const shielded = eligible.filter((p) => p.artifact === 'shield_chaos');
  const candidates = shielded.length > 0 ? shielded : eligible;
  const minRequest = Math.min(...candidates.map((p) => p.effectiveRequest));
  return pickRandom(code, candidates.filter((p) => p.effectiveRequest === minRequest)).id;
}

export function startTragedy(code: string): Room | undefined {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'auction_reveal') return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0) {
    return updateRoom(code, (r) => ({
      ...r,
      game: {
        ...r.game,
        phase: 'intermission',
        timerEndsAt: null,
        serverTime: getClock().now(),
      },
    }));
  }

  clearTimer(code);
  declarations.set(code, new Map());
  requests.set(code, new Map());
  potSnapshots.delete(code);
  peekUsed.delete(code);
  // Вскрытие бокса: предмет достаётся победителю аукциона, «Золотая жила»
  // сразу и перманентно начисляет инсайты — до расчёта капитала и лимита.
  const box = takeSealedBox(code);
  const now = getClock().now();
  stageTimers.set(code, getClock().setTimer(code, () => beginDeclareStage(code), TRAGEDY_POSITION_DURATION_MS));

  return updateRoom(code, (r) => ({
    ...r,
    players: box
      ? r.players.map((p) =>
          p.id === box.winnerId
            ? {
                ...p,
                artifact: box.artifact,
                insights:
                  p.insights +
                  (box.artifact === 'gold_vein' ? GOLD_VEIN_INSIGHTS : 0),
              }
            : p,
        )
      : r.players,
    game: {
      ...r.game,
      phase: 'tragedy_position',
      timerEndsAt: now + TRAGEDY_POSITION_DURATION_MS,
      serverTime: now,
      tragedy: {
        stage: 'position',
        totalPlayers: connected.length,
        declarations: [],
        declaredCount: 0,
        lockedPlayerIds: [],
        requestsCount: 0,
        limit: null,
        pot: null,
        declaredSum: null,
        totalRequests: null,
        exploded: null,
        winnerId: null,
        requests: null,
        legacyTransfers: null,
        overDeclaredCount: null,
        overDeclaredTotal: null,
      },
    },
  }));
}

export type TragedyPosition = NonNullable<TragedyState['position']>;

// Позиция считается по текущим банкам подключённых (после вскрытия бокса и
// «Золотой жилы» инсайты в этой фазе не меняются). Только для viewFor игрока:
// в общее состояние комнаты результат не записывается.
export function getPositionFor(code: string, playerId: string): TragedyPosition | undefined {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'tragedy_position') return undefined;
  const viewer = room.players.find((p) => p.id === playerId);
  if (!viewer || !viewer.connected) return undefined;
  const banks = room.players.filter((p) => p.connected).map((p) => p.insights);
  const max = Math.max(...banks);
  if (viewer.insights < max) return { role: 'behind', gap: max - viewer.insights };
  const lower = banks.filter((v) => v < max);
  if (lower.length === 0) return { role: 'tied', gap: 0 };
  return { role: 'leader', gap: max - Math.max(...lower) };
}

function beginDeclareStage(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'tragedy_position' || room.game.tragedy?.stage !== 'position') {
    return;
  }
  clearTimer(code);
  const now = getClock().now();
  stageTimers.set(code, getClock().setTimer(code, () => beginRevealStage(code), TRAGEDY_DECLARE_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      phase: 'act3_tragedy',
      timerEndsAt: now + TRAGEDY_DECLARE_DURATION_MS,
      serverTime: now,
      tragedy: r.game.tragedy ? { ...r.game.tragedy, stage: 'declare' } : null,
    },
  }));
}

export type ShareResult = { ok: true } | { ok: false; error: string };

function clampShare(raw: number): number | null {
  if (!Number.isFinite(raw)) return null;
  return Math.max(0, Math.min(100, Math.floor(raw)));
}

export function submitDeclaration(code: string, playerId: string, raw: number): ShareResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act3_tragedy' || room.game.tragedy?.stage !== 'declare') {
    return { ok: false, error: 'Сейчас не время объявлений' };
  }
  if (!room.players.some((p) => p.id === playerId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  const roomDeclarations = declarations.get(code);
  if (!roomDeclarations) return { ok: false, error: 'Акт не активен' };
  // Одна кнопка: объявление фиксируется один раз, перезаписи нет.
  if (roomDeclarations.has(playerId)) {
    return { ok: false, error: 'Объявление уже зафиксировано' };
  }
  const share = clampShare(raw);
  if (share === null) return { ok: false, error: 'Некорректная доля' };
  roomDeclarations.set(playerId, share);

  // Значения скрыты до reveal: в общее состояние идёт только счётчик.
  updateRoom(code, (r) =>
    r.game.tragedy
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            tragedy: {
              ...r.game.tragedy,
              declaredCount: roomDeclarations.size,
              // Только id зафиксировавших, без сумм: значения скрыты до reveal.
              lockedPlayerIds: r.players.filter((p) => roomDeclarations.has(p.id)).map((p) => p.id),
            },
          },
        }
      : r,
  );
  maybeEarlyAdvance(code);
  return { ok: true };
}

// Своё зафиксированное объявление для viewFor игрока (стадия declare).
export function getMyDeclaration(code: string, playerId: string): number | undefined {
  return declarations.get(code)?.get(playerId);
}

// Ключи стадии declare (замки и ранний отсчёт по отключению) удаляются
// из состояния при переходе в reveal и далее — ключ не остаётся со значением undefined.
function stripDeclareFields(tragedy: TragedyState): TragedyState {
  const { lockedPlayerIds, allSubmittedEarly, ...rest } = tragedy;
  void lockedPlayerIds;
  void allSubmittedEarly;
  return rest;
}

// Фиксация снимка declare → reveal: только подключённые в этот момент,
// в порядке room.players. Котёл дальше не пересчитывается.
function beginRevealStage(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act3_tragedy' || room.game.tragedy?.stage !== 'declare') {
    return;
  }
  clearTimer(code);
  const roomDeclarations = declarations.get(code) ?? new Map<string, number>();
  const entries: PotEntry[] = room.players
    .filter((p) => p.connected)
    .map((p) => ({
      playerId: p.id,
      insights: p.insights,
      hasDoubleRequest: p.artifact === 'double_request',
      declaration: roomDeclarations.get(p.id) ?? null,
    }));
  const snapshot = calculatePot(entries);
  potSnapshots.set(code, snapshot);
  const now = getClock().now();
  stageTimers.set(code, getClock().setTimer(code, () => beginRequestStage(code), TRAGEDY_POT_REVEAL_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      timerEndsAt: now + TRAGEDY_POT_REVEAL_DURATION_MS,
      serverTime: now,
      tragedy: r.game.tragedy
        ? {
            ...stripDeclareFields(r.game.tragedy),
            stage: 'reveal',
            declarations: snapshot.declarations,
            limit: snapshot.limit,
            pot: snapshot.pot,
            declaredSum: snapshot.sum,
          }
        : null,
    },
  }));
}

function beginRequestStage(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act3_tragedy' || room.game.tragedy?.stage !== 'reveal') {
    return;
  }
  clearTimer(code);
  const now = getClock().now();
  stageTimers.set(code, getClock().setTimer(code, () => resolve(code), TRAGEDY_REQUEST_DURATION_MS));
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      timerEndsAt: now + TRAGEDY_REQUEST_DURATION_MS,
      serverTime: now,
      tragedy: r.game.tragedy ? { ...stripDeclareFields(r.game.tragedy), stage: 'request' } : null,
    },
  }));
}

export function submitRequest(code: string, playerId: string, raw: number): ShareResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act3_tragedy' || room.game.tragedy?.stage !== 'request') {
    return { ok: false, error: 'Сейчас не время тайных запросов' };
  }
  if (!room.players.some((p) => p.id === playerId)) {
    return { ok: false, error: 'Игрок не в комнате' };
  }
  const request = clampShare(raw);
  if (request === null) return { ok: false, error: 'Некорректный запрос' };

  const roomRequests = requests.get(code);
  if (!roomRequests) return { ok: false, error: 'Акт не активен' };
  roomRequests.set(playerId, request);

  updateRoom(code, (r) =>
    r.game.tragedy
      ? {
          ...r,
          game: {
            ...r.game,
            serverTime: getClock().now(),
            tragedy: { ...r.game.tragedy, requestsCount: roomRequests.size },
          },
        }
      : r,
  );
  maybeEarlyAdvance(code);
  return { ok: true };
}

function maybeEarlyAdvance(code: string): void {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act3_tragedy' || !room.game.tragedy) return;
  const stage = room.game.tragedy.stage;
  // reveal не пропускается досрочно.
  if (stage !== 'declare' && stage !== 'request') return;
  const submitted = stage === 'declare' ? declarations.get(code) : requests.get(code);
  if (!submitted) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => submitted.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= TRAGEDY_EARLY_DELAY_MS
  ) {
    return;
  }
  clearTimer(code);
  const advance = stage === 'declare' ? beginRevealStage : resolve;
  stageTimers.set(code, getClock().setTimer(code, () => advance(code), TRAGEDY_EARLY_DELAY_MS));
  const endsAt = getClock().now() + TRAGEDY_EARLY_DELAY_MS;
  updateRoom(code, (r) => ({
    ...r,
    game: { ...r.game, timerEndsAt: endsAt, serverTime: getClock().now() },
  }));
}

// Отключение последнего неподавшего (GRO-16a): тот же ранний переход, что
// maybeEarlyAdvance, но с отсчётом TRAGEDY_DISCONNECT_EARLY_DELAY_MS и публичным
// allSubmittedEarly. Если до конца таймера уже ≤ 5 с — ничего не меняем.
export function maybeEarlyAdvanceOnDisconnect(code: string): void {
  if (!TRAGEDY_EARLY_ON_DISCONNECT) return;
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act3_tragedy' || !room.game.tragedy) return;
  const stage = room.game.tragedy.stage;
  if (stage !== 'declare' && stage !== 'request') return;
  const submitted = stage === 'declare' ? declarations.get(code) : requests.get(code);
  if (!submitted) return;
  const connected = room.players.filter((p) => p.connected);
  if (connected.length === 0 || !connected.every((p) => submitted.has(p.id))) return;
  if (
    room.game.timerEndsAt !== null &&
    room.game.timerEndsAt - getClock().now() <= TRAGEDY_DISCONNECT_EARLY_DELAY_MS
  ) {
    return;
  }
  clearTimer(code);
  const advance = stage === 'declare' ? beginRevealStage : resolve;
  stageTimers.set(
    code,
    getClock().setTimer(code, () => advance(code), TRAGEDY_DISCONNECT_EARLY_DELAY_MS),
  );
  const now = getClock().now();
  updateRoom(code, (r) => ({
    ...r,
    game: {
      ...r.game,
      timerEndsAt: now + TRAGEDY_DISCONNECT_EARLY_DELAY_MS,
      serverTime: now,
      tragedy: r.game.tragedy ? { ...r.game.tragedy, allSubmittedEarly: true } : null,
    },
  }));
}

// Агрегат для «Пульса котла»: сумма уже поданных запросов, без значений
// отдельных игроков. viewFor отдаёт его только держателю.
export function getRequestSum(code: string): number {
  const roomRequests = requests.get(code);
  if (!roomRequests) return 0;
  let sum = 0;
  for (const value of roomRequests.values()) sum += value;
  return sum;
}

export type PeekResult =
  | { ok: true; request: number | null }
  | { ok: false; error: string };

export function peekRequest(code: string, playerId: string, targetId: string): PeekResult {
  const room = getRoom(code);
  if (!room || room.game.phase !== 'act3_tragedy' || room.game.tragedy?.stage !== 'request') {
    return { ok: false, error: 'Взгляд доступен только во время тайных запросов' };
  }
  const viewer = room.players.find((p) => p.id === playerId);
  if (!viewer || viewer.artifact !== 'soul_gaze') {
    return { ok: false, error: 'Нужен артефакт «Взгляд в душу»' };
  }
  if (peekUsed.has(code)) return { ok: false, error: 'Взгляд уже использован' };
  if (targetId === playerId || !room.players.some((p) => p.id === targetId)) {
    return { ok: false, error: 'Выбери соперника' };
  }
  peekUsed.add(code);
  return { ok: true, request: requests.get(code)?.get(targetId) ?? null };
}

function resolve(code: string): void {
  const room = getRoom(code);
  const snapshot = potSnapshots.get(code);
  if (
    !room ||
    room.game.phase !== 'act3_tragedy' ||
    room.game.tragedy?.stage !== 'request' ||
    !snapshot
  ) {
    return;
  }
  clearTimer(code);

  const roomRequests = requests.get(code) ?? new Map<string, number>();
  const snapshotById = new Map(snapshot.declarations.map((d) => [d.playerId, d]));
  // Дефолты вычисляются только здесь (R6): в карты requests/declarations при
  // отключении ничего не пишется. R1: явный запрос приоритетнее дефолта.
  // R2: неподавшему в снимке — его объявление (дефолтное — справедливая доля),
  // effective = его слагаемое в S: ×2 только за поданное объявление.
  // R3: вне снимка и без запроса — 0/0 и excluded (вне победы и енота).
  const finalePlayers: FinalePlayer[] = room.players.map((p) => {
    const base = {
      id: p.id,
      artifact: p.artifact,
      insights: p.insights,
      capital: p.insights,
    };
    const explicit = roomRequests.get(p.id);
    if (explicit !== undefined) {
      return {
        ...base,
        request: explicit,
        effectiveRequest: p.artifact === 'double_request' ? explicit * 2 : explicit,
      };
    }
    const entry = snapshotById.get(p.id);
    if (!entry) return { ...base, request: 0, effectiveRequest: 0, excluded: true };
    const effectiveRequest =
      !entry.defaulted && p.artifact === 'double_request' ? entry.share * 2 : entry.share;
    return { ...base, request: entry.share, effectiveRequest, defaulted: true };
  });

  // Сравнение с котлом из снимка (строгое >: равенство безопасно), лимит L0
  // и котёл после фиксации не пересчитываются.
  const { limit, pot } = snapshot;
  const totalRequests = finalePlayers.reduce((sum, p) => sum + p.effectiveRequest, 0);
  const exploded = totalRequests === 0 || totalRequests > pot;
  const winnerId = determineWinner(code, finalePlayers, totalRequests, pot);

  // Агрегат без имён: сырые запросы против сырых объявлений снимка
  // (для defaulted — против подставленной справедливой доли). Дефолтный
  // запрос R2 равен своей доле, поэтому его вклад всегда 0 (R5).
  const requestById = new Map(finalePlayers.map((p) => [p.id, p.request]));
  let overDeclaredCount = 0;
  let overDeclaredTotal = 0;
  for (const declaration of snapshot.declarations) {
    const request = requestById.get(declaration.playerId) ?? 0;
    if (request > declaration.share) {
      overDeclaredCount += 1;
      overDeclaredTotal += request - declaration.share;
    }
  }

  const transfers: LegacyTransfer[] = [];
  const insightDelta = new Map<string, number>();
  const raccoonHolders = finalePlayers.filter((p) => p.artifact === 'raccoon_legacy');
  if (
    raccoonHolders.length > 0 &&
    finalePlayers.length > 1 &&
    !(RACCOON_DISABLED_AT_TWO && finalePlayers.length === 2)
  ) {
    // R7: жертва — только среди кандидатов R4, вне-снимочные нули защищены.
    const eligible = finalePlayers.filter((p) => !p.excluded);
    let loser: FinalePlayer | undefined;
    if (exploded && RACCOON_RANDOM_VICTIM_ON_ALL_ZERO && totalRequests === 0) {
      // Все нули: случайная жертва (сидированный ГПСЧ, порядок finalePlayers),
      // держатели енота исключены; если кандидатов нет — жертвы и перевода нет.
      const holderIds = new Set(raccoonHolders.map((p) => p.id));
      const candidates = eligible.filter((p) => !holderIds.has(p.id));
      if (candidates.length > 0) loser = pickRandom(code, candidates);
    } else {
      loser = exploded
        ? [...eligible].sort((a, b) => b.effectiveRequest - a.effectiveRequest)[0]
        : [...eligible]
            .filter((p) => p.id !== winnerId)
            .sort((a, b) => a.capital - b.capital)[0];
    }
    if (loser) {
      let available = loser.insights;
      for (const holder of raccoonHolders) {
        if (holder.id === loser.id) continue;
        const amount = Math.min(
          Math.floor((loser.capital * RACCOON_SHARE_PERCENT) / 100),
          available,
        );
        if (amount <= 0) continue;
        available -= amount;
        insightDelta.set(holder.id, (insightDelta.get(holder.id) ?? 0) + amount);
        insightDelta.set(loser.id, (insightDelta.get(loser.id) ?? 0) - amount);
        transfers.push({ fromId: loser.id, toId: holder.id, amount });
      }
    }
  }

  const revealedRequests: TragedyRequest[] = finalePlayers.map((p) => ({
    playerId: p.id,
    request: p.request,
    effective: p.effectiveRequest,
    ...(p.defaulted ? { defaulted: true } : {}),
  }));

  updateRoom(code, (r) => ({
    ...r,
    players: r.players.map((p) => ({
      ...p,
      insights: p.insights + (insightDelta.get(p.id) ?? 0),
    })),
    game: {
      ...r.game,
      phase: 'results',
      timerEndsAt: null,
      serverTime: getClock().now(),
      tragedy: r.game.tragedy
        ? {
            ...stripDeclareFields(r.game.tragedy),
            limit,
            pot,
            totalRequests,
            exploded,
            winnerId,
            requests: revealedRequests,
            legacyTransfers: transfers,
            overDeclaredCount,
            overDeclaredTotal,
          }
        : null,
    },
  }));
}
