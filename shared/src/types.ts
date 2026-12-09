export type ArtifactId =
  | 'shield_chaos'
  // Совместимость со старыми записями: из пула аукциона выведен (t24u).
  | 'double_request'
  | 'soul_gaze'
  | 'raccoon_legacy'
  | 'gold_vein'
  | 'pot_pulse';

export interface Artifact {
  readonly id: ArtifactId;
  readonly name: string;
  readonly emoji: string;
  readonly description: string;
}

// Палитра игроков (GRO-17): порядок = id 1..10, совпадает с docs/art/palette.json
// players[] и PlayerColorName клиентов. Не менять порядок.
export const PLAYER_COLORS = [
  'pink',
  'yellow',
  'teal',
  'tomato',
  'lime',
  'periwinkle',
  'orange',
  'violet',
  'green',
  'snow',
] as const;
export type PlayerColor = (typeof PLAYER_COLORS)[number];

export interface Player {
  readonly id: string;
  readonly name: string;
  readonly emoji: string;
  readonly color: PlayerColor;
  readonly score: number;
  readonly insights: number;
  readonly artifact: ArtifactId | null;
  readonly connected: boolean;
  readonly joinedAt: number;
}

// Автомат матча: lobby → раунды ротации (act1_focal → reveal,
// who_vote → who_reveal, …) → auction → auction_reveal
// → tragedy_position → act3_tragedy (declare → reveal → request) → results.
export type GamePhase =
  | 'lobby'
  | 'act1_focal'
  | 'reveal'
  | 'who_vote'
  | 'who_reveal'
  | 'pd_subround1'
  | 'pd_intermission'
  | 'pd_subround2'
  | 'pd_reveal'
  | 'fake_artist_drawing'
  | 'fake_artist_gallery'
  | 'fake_artist_voting'
  | 'fake_artist_results'
  | 'profit_dictator'
  | 'profit_proposal'
  | 'profit_voting'
  | 'profit_results'
  // GRO-20: сцены социальных действий между мини-играми (только при непустой очереди).
  | 'social_interstitial'
  | 'auction'
  | 'auction_reveal'
  | 'intermission'
  | 'tragedy_position'
  | 'act3_tragedy'
  | 'results';

export type MatchDuration = 10 | 20 | 30;

export interface FocalGroup {
  readonly canonical: string;
  readonly playerIds: readonly string[];
  readonly count: number;
  readonly majority: boolean;
}

export interface FocalState {
  readonly questionId: string;
  readonly question: string;
  readonly answersCount: number;
  readonly totalPlayers: number;
  readonly groups: readonly FocalGroup[] | null;
}

export interface AuctionState {
  readonly bidsCount: number;
  readonly totalPlayers: number;
  readonly bidderIds: readonly string[];
  readonly winnerId: string | null;
  readonly burnedTotal: number | null;
}

export type TragedyStage = 'position' | 'declare' | 'reveal' | 'request';

export interface TragedyDeclaration {
  readonly playerId: string;
  // Сырая доля 0–100 (без ×2 за double_request). defaulted — игрок не подал
  // объявление, подставлена справедливая доля floor(L0 / N).
  readonly share: number;
  readonly defaulted?: boolean;
}

export interface TragedyRequest {
  readonly playerId: string;
  readonly request: number;
  readonly effective: number;
  // Запрос подставлен в resolve (правило R2): игрок не подал запрос, взято его
  // объявление из снимка или справедливая доля floor(L0/N). Только в results.
  readonly defaulted?: boolean;
}

export interface LegacyTransfer {
  readonly fromId: string;
  readonly toId: string;
  readonly amount: number;
}

export interface TragedyState {
  readonly stage: TragedyStage;
  readonly totalPlayers: number;
  readonly declarations: readonly TragedyDeclaration[];
  readonly requestsCount: number;
  readonly limit: number | null;
  readonly totalRequests: number | null;
  readonly exploded: boolean | null;
  readonly winnerId: string | null;
  readonly requests: readonly TragedyRequest[] | null;
  readonly legacyTransfers: readonly LegacyTransfer[] | null;
  // Живая сумма поданных запросов: только держателю «Пульса котла» в viewFor,
  // в общем состоянии и остальным зрителям не приходит.
  readonly requestSum?: number;
  // Позиция игрока перед объявлением долей: только в viewFor самого игрока
  // (подключённого), в общем состоянии комнаты и хосту не приходит.
  // gap — неотрицательное целое.
  readonly position?: { role: 'leader' | 'tied' | 'behind'; gap: number };
  // «Котёл с запасом» (t40u). На стадии declare значения объявлений скрыты:
  // declarations пуст, виден только счётчик зафиксировавших (из totalPlayers).
  readonly declaredCount?: number;
  // Приватность: только id зафиксировавших объявление на стадии declare,
  // в порядке room.players. Никаких сумм — значения объявлений до reveal
  // не покидают сервер. Публичное поле: идёт всем (ТВ и телефонам).
  // Со стадии reveal ключ удаляется.
  readonly lockedPlayerIds?: readonly string[];
  // true, пока идёт 5-секундный отсчёт после того, как отключился последний
  // неподавший (стадии declare/request). Публичное поле, без значений игроков.
  // При переходе в reveal/request/results ключ удаляется.
  readonly allSubmittedEarly?: boolean;
  // Со стадии reveal — публично: котёл = clamp(floor((1+MARGIN)·S), MIN, L0),
  // declaredSum = S по снимку подключённых на момент declare → reveal.
  readonly pot?: number | null;
  readonly declaredSum?: number | null;
  // Агрегат в results без имён: сколько игроков из снимка запросили больше
  // объявленного (сравнение сырых значений) и сумма превышений.
  readonly overDeclaredCount?: number | null;
  readonly overDeclaredTotal?: number | null;
  // Своё зафиксированное объявление: только в viewFor самого игрока на
  // стадии declare, хосту и другим не приходит.
  readonly myDeclaration?: number;
}

export interface WhoResult {
  readonly targetId: string;
  readonly count: number;
  readonly voterIds: readonly string[];
}

export interface WhoState {
  readonly questionId: string;
  readonly question: string;
  readonly votesCount: number;
  readonly totalPlayers: number;
  readonly voterIds: readonly string[];
  readonly results: readonly WhoResult[] | null;
  readonly penalizedIds: readonly string[] | null;
  readonly bonusIds: readonly string[] | null;
}

export type PdChoice = 'cooperate' | 'betray';

export interface PdPlayerResult {
  readonly playerId: string;
  readonly choice: PdChoice;
  readonly amount: number;
}

export interface PdSubroundResult {
  readonly results: readonly PdPlayerResult[];
  readonly betrayerIds: readonly string[];
  readonly betrayerCount: number;
}

export interface PdState {
  readonly subround: 1 | 2;
  readonly choicesCount: number;
  readonly totalPlayers: number;
  readonly chooserIds: readonly string[];
  readonly first: PdSubroundResult | null;
  readonly second: PdSubroundResult | null;
}

export interface FakeArtistDrawing {
  readonly number: number;
  readonly image: string;
  readonly playerId: string | null;
}

export interface FakeArtistVoteResult {
  readonly number: number;
  readonly count: number;
  readonly voterIds: readonly string[];
}

export interface FakeArtistState {
  readonly word: string | null;
  readonly drawingsCount: number;
  readonly totalPlayers: number;
  readonly drawerIds: readonly string[];
  readonly drawings: readonly FakeArtistDrawing[] | null;
  readonly votesCount: number;
  readonly voterIds: readonly string[];
  readonly results: readonly FakeArtistVoteResult[] | null;
  readonly fakeId: string | null;
  readonly fakeNumber: number | null;
  readonly caught: boolean | null;
  readonly guesserIds: readonly string[] | null;
}

export interface ProfitShare {
  readonly playerId: string;
  readonly amount: number;
}

export interface ProfitState {
  readonly pool: number;
  readonly totalPlayers: number;
  readonly dictatorId: string | null;
  readonly proposal: readonly ProfitShare[] | null;
  readonly votesCount: number;
  readonly voterIds: readonly string[];
  readonly acceptCount: number | null;
  readonly rejectCount: number | null;
  readonly accepted: boolean | null;
}

export interface GameState {
  readonly phase: GamePhase;
  readonly round: number;
  readonly timerEndsAt: number | null;
  readonly serverTime: number;
  // Конец отсчёта 3-2-1 перед стартом (серверные мс), только в lobby.
  // Отсутствие поля = отсчёта нет (совместимость со старыми записями replay).
  readonly startsAt?: number | null;
  readonly focal: FocalState | null;
  readonly who: WhoState | null;
  readonly pd: PdState | null;
  readonly fakeArtist: FakeArtistState | null;
  readonly profit: ProfitState | null;
  readonly auction: AuctionState | null;
  readonly tragedy: TragedyState | null;
  // GRO-20: отсутствует, пока в матче не было ни одного социального действия
  // (совместимость со старыми записями replay).
  readonly social?: SocialState;
}

export interface Room {
  readonly code: string;
  readonly hostId: string;
  readonly duration: MatchDuration;
  readonly players: readonly Player[];
  readonly game: GameState;
  readonly createdAt: number;
  // Отсутствие поля = ведущий на месте (совместимость со старыми записями replay).
  readonly hostConnected?: boolean;
  readonly hostGraceEndsAt?: number | null;
  // Отсчёт 3-2-1 перед стартом включён. Поле отсутствует, если не передан
  // (совместимость со старыми записями replay).
  readonly countdown?: true;
}

// VIP — подключённый игрок с минимальным joinedAt (при равенстве — порядок
// в массиве). Единственный источник правды о VIP для сервера и клиентов.
export function getVipId(room: Pick<Room, 'players'>): string | null {
  let vip: Player | null = null;
  for (const p of room.players) {
    if (!p.connected) continue;
    if (vip === null || p.joinedAt < vip.joinedAt) vip = p;
  }
  return vip === null ? null : vip.id;
}

export interface Question {
  readonly id: string;
  readonly text: string;
}

export type HostLineTrigger =
  | 'start_game'
  | 'auction_start'
  | 'pot_explode'
  | 'game_over';

export interface HostLine {
  readonly trigger: HostLineTrigger;
  readonly text: string;
}

export const ROOM_CODE_LENGTH = 4;
// решение владельца t66u: игра поддерживает от 2 до 10 игроков
export const MIN_PLAYERS = 2;
// решение владельца t66u (было 8)
export const MAX_PLAYERS = 10;
export const PLAYER_NAME_MAX_LENGTH = 16;
export const ANSWER_MAX_LENGTH = 40;

// Минимум подключённых для старта мини-игры: при N=2 «кто в комнате»
// вырождается в ничью 1:1, а фальшивый художник всегда уходит с +15
// (второй знает, кто фальшивка).
// предварительно, t70u, на утверждение владельца
export const MINIGAME_MIN_PLAYERS: Readonly<
  Record<'focal-points' | 'who-in-room' | 'fake-artist' | 'prisoners-dilemma' | 'profit-sharing', number>
> = {
  'focal-points': 2,
  'prisoners-dilemma': 2,
  'profit-sharing': 2,
  'who-in-room': 3,
  'fake-artist': 3,
};

// Отсчёт 3-2-1 перед стартом матча из лобби (GRO-17, вариант A).
export const LOBBY_COUNTDOWN_MS = 3_000;

export const FOCAL_ANSWER_DURATION_MS = 30_000;
export const FOCAL_REVEAL_DURATION_MS = 12_000;
export const FOCAL_EARLY_REVEAL_DELAY_MS = 2_000;
export const INSIGHTS_MAJORITY = 10;
export const INSIGHTS_PARTICIPATION = 1;
// утверждено владельцем (t24u)
export const INSIGHTS_TIE = 1;

export const AUCTION_DURATION_MS = 20_000;
export const AUCTION_REVEAL_DURATION_MS = 8_000;

export const TRAGEDY_POSITION_DURATION_MS = 10_000;
export const TRAGEDY_DECLARE_DURATION_MS = 20_000;
export const TRAGEDY_REQUEST_DURATION_MS = 20_000;
export const TRAGEDY_EARLY_DELAY_MS = 2_000;
// t73u (ночная автономия): отключение последнего неподавшего ускоряет таймер
// стадий declare/request. откат: false — отключение не ускоряет таймер.
export const TRAGEDY_EARLY_ON_DISCONNECT = true;
export const TRAGEDY_DISCONNECT_EARLY_DELAY_MS = 5_000;
// выведено, капитал = insights (t24u); 0 ради совместимости импортов
export const ARTIFACT_CAPITAL_VALUE = 0;
export const RACCOON_SHARE_PERCENT = 20;
// t73u (ночная автономия): при взрыве и всех нулевых запросах жертва енота —
// случайный кандидат (сидированный ГПСЧ). откат: false — жертва первая в списке (прежнее поведение).
export const RACCOON_RANDOM_VICTIM_ON_ALL_ZERO = true;
// предварительно, t73u (ночная автономия), на утверждение владельца: енот не
// работает при N=2 — при двух игроках он всегда качает единственного соперника
// и усиливает лидера (отчёт docs/balance/2026-12-08-players-2-10.md §7, В2). откат: false.
export const RACCOON_DISABLED_AT_TWO = true;
export const GOLD_VEIN_INSIGHTS = 8;
// Лимит котла: SQRT_COEFF * √N + gap * GAP_FACTOR (gap = max−min инсайтов
// среди подключённых). утверждено владельцем (t27u)
export const POT_LIMIT_BASE = 0;
// выведено, t27u: лимит = k·√N + gap/2 (k = POT_LIMIT_SQRT_COEFF)
export const POT_LIMIT_PER_PLAYER = 0;
// утверждено владельцем t58u (было 85, t27u); лимит = 110·√N + gap/2
export const POT_LIMIT_SQRT_COEFF = 110;
export const POT_LIMIT_GAP_FACTOR = 0.5;
// «Котёл с запасом» (t40u): pot = clamp(floor((1+MARGIN)·S), MIN, L0),
// S — сумма эффективных объявлений по снимку.
// утверждено владельцем t58u (было 0.75 временно, t52u).
export const TRAGEDY_POT_MARGIN = 0.5;
// утверждено владельцем t52u: защита от взрыва при нулевых объявлениях;
// один игрок (запрос ≤ 100) не может взорвать котёл.
export const TRAGEDY_POT_MIN = 100;
export const TRAGEDY_POT_REVEAL_DURATION_MS = 12_000;

// Таблица параметров котла по числу подключённых N (инфраструктура t70u).
// N=3..8: k=110, margin=0.5 (t58u).
// откат: вернуть записи 2 и 10 к { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN }
// и запись 9 к { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN }
export const TRAGEDY_POT_PARAMS_BY_N: Readonly<Record<number, { k: number; margin: number }>> = {
  2: { k: POT_LIMIT_SQRT_COEFF, margin: 0.3 }, // предварительно, t70u, на утверждение владельца: τ 0.5→0.3 (взрывы 11%→23%), отчёт 2026-12-08-players-2-10 §4.1
  3: { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN },
  4: { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN },
  5: { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN },
  6: { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN },
  7: { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN },
  8: { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN },
  9: { k: POT_LIMIT_SQRT_COEFF, margin: 0.4 }, // предварительно, t73u, на утверждение владельца: альтернатива аналитика k110/τ0.4 (взрывы 64.3%, cap 42.1%); было { k: POT_LIMIT_SQRT_COEFF, margin: TRAGEDY_POT_MARGIN } (110/0.5: взрывы 59.5%, cap 46.7%, хрупко), отчёт 2026-12-08-players-2-10 §4.3
  10: { k: 120, margin: 0.4 }, // предварительно, t70u, на утверждение владельца: было 110/0.5 (cap 52%), отчёт §4.4
};

// N вне 2..10 прижимается к ближайшему краю: N≤1 → запись N=2, N>10 → N=10.
export function potParamsForN(n: number): { k: number; margin: number } {
  const clamped = Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, n));
  return TRAGEDY_POT_PARAMS_BY_N[clamped];
}

export const WHO_VOTE_DURATION_MS = 20_000;
export const WHO_REVEAL_DURATION_MS = 12_000;
export const WHO_EARLY_DELAY_MS = 2_000;
export const WHO_PENALTY = 5;
export const WHO_BONUS = 5;

export const PD_CHOICE_DURATION_MS = 15_000;
// Публичное обсуждение между подраундами (утверждённая длительность фазы).
export const PD_INTERMISSION_DURATION_MS = 30_000;
export const PD_REVEAL_DURATION_MS = 12_000;
export const PD_EARLY_DELAY_MS = 2_000;
export const PD_SECOND_MULTIPLIER = 2;
// Полосы выплат по числу предателей k: k=0; k=1; k=2; 3≤k≤N−1 (плоская); k=N.
// утверждено владельцем (t24u)
export const PD_K0_ALL_COOPERATE = 5;
export const PD_K1_BETRAYER = 15;
export const PD_K1_COOPERATOR = -5;
export const PD_K2_BETRAYER = 8;
export const PD_K2_COOPERATOR = -3;
export const PD_KMANY_BETRAYER = -4;
export const PD_KMANY_COOPERATOR = -2;
export const PD_KALL_BETRAY = -6;

export const PROFIT_POOL = 30;
// Порог принятия: acceptCount * DENOMINATOR >= participants * NUMERATOR.
// утверждено владельцем (t24u)
export const PROFIT_ACCEPT_NUMERATOR = 1;
export const PROFIT_ACCEPT_DENOMINATOR = 2;
// При ровно 2 участниках порог ≥1/2 вырождается (голос диктатора = 1/2):
// предложение принимается только при «за» от обоих («ультиматум»).
// предварительно, t70u, на утверждение владельца
export const PROFIT_TWO_PLAYER_UNANIMOUS = true;
export const PROFIT_DICTATE_DURATION_MS = 30_000;
export const PROFIT_PROPOSAL_DURATION_MS = 8_000;
export const PROFIT_VOTE_DURATION_MS = 20_000;
export const PROFIT_RESULTS_DURATION_MS = 12_000;
export const PROFIT_EARLY_DELAY_MS = 2_000;

export const FA_DRAW_DURATION_MS = 45_000;
export const FA_GALLERY_DURATION_MS = 15_000;
export const FA_VOTE_DURATION_MS = 20_000;
export const FA_RESULTS_DURATION_MS = 12_000;
export const FA_EARLY_DELAY_MS = 2_000;
export const FA_CAUGHT_BONUS = 5;
export const FA_ESCAPED_BONUS = 15;
export const FA_IMAGE_MAX_LENGTH = 200_000;

// Косметические социальные действия (GRO-20, запрос владельца t70u).
// GRO-20, флаг; false — механика выключена целиком.
export const SOCIAL_ACTIONS_ENABLED = true;

export type SocialActionKind = 'drink' | 'push';
export type SocialSceneKind = 'drink' | 'push' | 'mutual_push';

export interface SocialScene {
  readonly id: string;
  readonly kind: SocialSceneKind;
  readonly actorId: string;
  readonly targetId: string;
}

// Публичная проекция очереди: цели в очереди до показа не раскрываются,
// наружу идут только actedIds, queued и scenes в фазе social_interstitial.
export interface SocialState {
  readonly round: number;
  readonly actedIds: readonly string[];
  readonly scenes: readonly SocialScene[] | null;
  readonly queued: number;
}

// предварительно, GRO-20, на утверждение владельца
// (docs/balance/2026-12-09-social-actions.md, «Итог для кода»).
export const SOCIAL_PRICE_DRINK = 1;
export const SOCIAL_PRICE_PUSH = 2;
// предварительно, GRO-20, на утверждение владельца (кап 10%); значение для отката: 0.05
export const SOCIAL_PRICE_CAP_PCT = 0.10;

// Единственный источник правды о цене для сервера и телефона. Банк —
// накопленный Player.insights (не score). null — действие недоступно:
// цена больше floor(SOCIAL_PRICE_CAP_PCT · insights) или больше insights.
export function socialPrice(kind: SocialActionKind, insights: number): number | null {
  const price = kind === 'drink' ? SOCIAL_PRICE_DRINK : SOCIAL_PRICE_PUSH;
  if (price > Math.floor(SOCIAL_PRICE_CAP_PCT * insights) || price > insights) return null;
  return price;
}

export const SOCIAL_SCENE_MS = 3_000;
export const SOCIAL_LEAD_MS = 1_000;
export const SOCIAL_MAX_SCENES = 3;
