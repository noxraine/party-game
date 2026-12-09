import type { StateMeta } from './sync';
import type {
  MatchDuration,
  PdChoice,
  PlayerColor,
  ProfitShare,
  Room,
  SocialActionKind,
} from './types';

export interface Ack {
  ok: boolean;
  error?: string;
  code?: string;
  playerId?: string;
  peekRequest?: number | null;
  // Только в ack room:create и только сокету-создателю: секрет возврата ведущего.
  hostToken?: string;
  // Только в ack room:join и только сокету-владельцу: секрет возврата игрока.
  playerToken?: string;
}

export interface JoinPayload {
  code: string;
  name: string;
  // Желаемый цвет; если занят/невалиден — назначается свободный, ошибки нет.
  color?: PlayerColor;
}

export interface ColorPayload {
  color: PlayerColor;
}

export interface AnswerPayload {
  answer: string;
}

export interface BidPayload {
  bid: number;
}

export interface SharePayload {
  share: number;
}

export interface PeekPayload {
  targetId: string;
}

export interface CreatePayload {
  duration?: MatchDuration;
  // Отсчёт 3-2-1 перед стартом; без поля — старый мгновенный старт.
  countdown?: boolean;
}

export interface ReclaimHostPayload {
  code: string;
  token: string;
}

export interface ReclaimPlayerPayload {
  code: string;
  token: string;
}

export interface VotePayload {
  targetId: string;
}

export interface PdChoicePayload {
  choice: PdChoice;
}

export interface DrawingPayload {
  image: string;
}

export interface FakeArtistVotePayload {
  number: number;
}

export interface ProfitProposalPayload {
  shares: ProfitShare[];
}

export interface ProfitVotePayload {
  accept: boolean;
}

export interface SocialActPayload {
  kind: SocialActionKind;
  targetId: string;
}

export interface ClientToServerEvents {
  'room:create': (payload: CreatePayload, ack: (res: Ack) => void) => void;
  'room:join': (payload: JoinPayload, ack: (res: Ack) => void) => void;
  'room:reclaim_host': (payload: ReclaimHostPayload, ack: (res: Ack) => void) => void;
  'room:reclaim_player': (payload: ReclaimPlayerPayload, ack: (res: Ack) => void) => void;
  'player:color': (payload: ColorPayload, ack: (res: Ack) => void) => void;
  'room:leave': () => void;
  'room:request_full_state': (ack?: (res: Ack) => void) => void;
  'game:start': (ack: (res: Ack) => void) => void;
  'game:next': (ack: (res: Ack) => void) => void;
  'game:reset': (ack: (res: Ack) => void) => void;
  'focal:answer': (payload: AnswerPayload, ack: (res: Ack) => void) => void;
  'who:vote': (payload: VotePayload, ack: (res: Ack) => void) => void;
  'pd:choose': (payload: PdChoicePayload, ack: (res: Ack) => void) => void;
  'fakeartist:draw': (payload: DrawingPayload, ack: (res: Ack) => void) => void;
  'fakeartist:vote': (payload: FakeArtistVotePayload, ack: (res: Ack) => void) => void;
  'profit:propose': (payload: ProfitProposalPayload, ack: (res: Ack) => void) => void;
  'profit:vote': (payload: ProfitVotePayload, ack: (res: Ack) => void) => void;
  'social:act': (payload: SocialActPayload, ack: (res: Ack) => void) => void;
  'auction:bid': (payload: BidPayload, ack: (res: Ack) => void) => void;
  'tragedy:declare': (payload: SharePayload, ack: (res: Ack) => void) => void;
  'tragedy:request': (payload: SharePayload, ack: (res: Ack) => void) => void;
  'tragedy:peek': (payload: PeekPayload, ack: (res: Ack) => void) => void;
  'time:sync': (clientTime: number, ack: (serverTime: number) => void) => void;
}

export interface ServerToClientEvents {
  'room:state': (room: Room, meta?: StateMeta) => void;
  'room:error': (message: string) => void;
  'room:closed': () => void;
}
