// Бот-игрок для сокет-тестов: стратегии greedy/cooperator/random/chaotic/pot-aware,
// SyncTracker с маркером DESYNC, проверки приватности на каждом room:state.
// Вынесено из tests/bots/bot-match.ts; поведение по умолчанию не изменилось.
import type { Socket } from 'socket.io-client';
import { SyncTracker, type Ack, type Room, type StateMeta } from '@party-game/shared';
import { checkPrivacy } from './privacy';
import { activeNow, connect, die, emit, mulberry32, wait, PNG } from './net';
import { tragedyDeclare, tragedyRequest, type BotPosition } from '../balance/strategies';

export type Strategy = 'greedy' | 'cooperator' | 'random' | 'chaotic' | 'pot-aware';

export class Bot {
  socket!: Socket;
  tracker = new SyncTracker();
  state: Room | null = null;
  playerId = '';
  // Секрет возврата из ack room:join: место возвращается только по нему
  // (room:reclaim_player), имя больше не возвращает место.
  playerToken = '';
  code = '';
  lastKey = '';
  reconnected = false;
  reconnectScheduled = false;
  resyncPending = false;
  // autoAct=false: бот только копит состояние, ответы отправляет вызывающий
  // (нужно, чтобы отправлять ответы/рисунки во время паузы ведущего).
  autoAct = true;
  // Дополнительная инспекция каждого payload (скан токена, guard фазы).
  inspect?: (s: Room, meta?: StateMeta) => void;
  // Позиция с экрана tragedy_position: приходит только этому игроку и только
  // в этой фазе, запоминается для declare/request. Чужих данных не хранит.
  tragedyPosition?: BotPosition;
  // Публичный котёл и своё объявление со стадии reveal (t40u) — для request.
  tragedyPot: number | null = null;
  tragedyDeclaration: number | null = null;
  // Ключ стадии declare, на которой объявление уже отправлено: повтор сервер
  // отклоняет, после переподключения не шлём второй раз.
  declareSentKey = '';
  rng: () => number;

  constructor(
    public name: string,
    public strategy: Strategy,
    seed: number,
  ) {
    this.rng = mulberry32(seed);
  }

  attach(socket: Socket): void {
    this.socket = socket;
    socket.on('room:state', (s: Room, meta?: StateMeta) => this.onState(s, meta));
  }

  onState(s: Room, meta?: StateMeta): void {
    const res = this.tracker.accept(s, meta);
    if (res.status === 'hash_mismatch') {
      die(`DESYNC: ${this.name} hash_mismatch (seq=${meta?.seq}, фаза ${s.game.phase})`);
    }
    if (res.status === 'gap') {
      if (!this.reconnected) {
        die(`DESYNC: ${this.name} gap expected=${res.expected} got=${meta?.seq} (фаза ${s.game.phase})`);
      }
      void emit(this.socket, 'room:request_full_state');
    }
    if (res.status === 'resynced') this.resyncPending = false;
    this.state = s;
    checkPrivacy({ name: this.name, role: 'player', playerId: this.playerId }, s);
    this.inspect?.(s, meta);
    if (s.game.phase === 'tragedy_position') {
      this.tragedyPosition = s.game.tragedy?.position;
      this.tragedyPot = null;
      this.tragedyDeclaration = null;
    }
    if (this.autoAct) this.act(s);
  }

  send(event: string, payload: unknown): void {
    void emit(this.socket, event, payload);
    // chaotic дублирует каждую отправку
    if (this.strategy === 'chaotic') void emit(this.socket, event, payload);
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.rng() * items.length)];
  }

  act(s: Room): void {
    const g = s.game;
    const key = `${g.phase}:${g.round}:${g.tragedy?.stage ?? ''}:${g.pd?.subround ?? ''}`;
    if (key === this.lastKey) return;
    this.lastKey = key;

    const me = s.players.find((p) => p.id === this.playerId);
    const others = s.players.filter((p) => p.id !== this.playerId);
    const greedy = this.strategy === 'greedy';
    // pot-aware вне трагедии ведёт себя как кооператор (саботаж — только в запросе).
    const coop = this.strategy === 'cooperator' || this.strategy === 'pot-aware';
    const randish = this.strategy === 'random' || this.strategy === 'chaotic';

    switch (g.phase) {
      case 'act1_focal': {
        const answer = randish ? this.pick(['кот', 'дом', 'луна', 'река']) : greedy ? 'а' : 'кот';
        this.send('focal:answer', { answer });
        if (this.strategy === 'chaotic') this.scheduleReconnect();
        break;
      }
      case 'who_vote': {
        this.send('who:vote', { targetId: others[0]?.id ?? '' });
        break;
      }
      case 'pd_subround1':
      case 'pd_subround2': {
        const choice = greedy ? 'betray' : coop ? 'cooperate' : this.rng() < 0.5 ? 'betray' : 'cooperate';
        this.send('pd:choose', { choice });
        break;
      }
      case 'fake_artist_drawing': {
        this.send('fakeartist:draw', { image: PNG });
        break;
      }
      case 'fake_artist_voting': {
        const total = g.fakeArtist?.totalPlayers ?? 1;
        const number = randish ? 1 + Math.floor(this.rng() * total) : 1;
        this.send('fakeartist:vote', { number });
        break;
      }
      case 'profit_dictator': {
        if (g.profit?.dictatorId === this.playerId) {
          const pool = g.profit.pool;
          const ids = s.players.map((p) => p.id);
          let shares: { playerId: string; amount: number }[];
          if (greedy) {
            shares = ids.map((id) => ({ playerId: id, amount: id === this.playerId ? pool : 0 }));
          } else if (coop) {
            const base = Math.floor(pool / ids.length);
            let rest = pool - base * ids.length;
            shares = ids.map((id) => ({ playerId: id, amount: base + (rest-- > 0 ? 1 : 0) }));
          } else {
            let rest = pool;
            shares = ids.map((id, i) => {
              const amount = i === ids.length - 1 ? rest : Math.floor(this.rng() * (rest + 1));
              rest -= amount;
              return { playerId: id, amount };
            });
          }
          this.send('profit:propose', { shares });
        }
        break;
      }
      case 'profit_voting': {
        const myShare = g.profit?.proposal?.find((x) => x.playerId === this.playerId)?.amount ?? 0;
        const accept = coop ? true : greedy ? myShare >= 15 : this.rng() < 0.5;
        this.send('profit:vote', { accept });
        break;
      }
      case 'auction': {
        const insights = me?.insights ?? 0;
        const bid = greedy ? insights : coop ? 0 : Math.floor(this.rng() * (insights + 1));
        this.send('auction:bid', { bid });
        break;
      }
      case 'act3_tragedy': {
        // Поведение как в симуляции (tests/balance/strategies.ts): chaotic
        // бросает как random; порядок бросков rng — объявление, потом запрос.
        const bal = this.strategy === 'chaotic' ? 'random' : this.strategy;
        const n = s.players.length;
        const stage = g.tragedy?.stage;
        if (stage === 'declare') {
          // Объявление фиксируется один раз: повторный room:state или
          // переподключение не должны слать второе (сервер его отклонит).
          if (this.declareSentKey !== key) {
            this.declareSentKey = key;
            this.send('tragedy:declare', { share: tragedyDeclare(bal, this.rng, n, this.tragedyPosition) });
          }
        } else if (stage === 'reveal') {
          // Reveal: ничего не шлём, запоминаем публичный котёл и своё объявление.
          this.tragedyPot = g.tragedy?.pot ?? null;
          this.tragedyDeclaration =
            g.tragedy?.declarations.find((d) => d.playerId === this.playerId)?.share ?? null;
        } else if (stage === 'request') {
          const pot = this.tragedyPot ?? g.tragedy?.pot ?? 0;
          const myDeclaration =
            this.tragedyDeclaration ??
            g.tragedy?.declarations.find((d) => d.playerId === this.playerId)?.share ??
            0;
          const share = tragedyRequest(bal, this.rng, n, undefined, this.tragedyPosition, { pot, myDeclaration });
          this.send('tragedy:request', { share });
          if (me?.artifact === 'soul_gaze' && others[0]) {
            this.send('tragedy:peek', { targetId: others[0].id });
          }
        }
        break;
      }
    }
    if (this.strategy === 'chaotic') this.chaos();
  }

  // Мусорные payload'ы, которые сервер обязан отклонить ack ok:false,
  // и команды не в своей фазе.
  chaos(): void {
    const junk: [string, unknown][] = [
      ['auction:bid', { bid: 'много' }],
      ['tragedy:request', { share: {} }],
      ['pd:choose', { choice: 'xyz' }],
      ['focal:answer', { answer: '   ' }],
      ['who:vote', { targetId: 'nobody' }],
      ['profit:vote', { accept: 'yes' }],
      ['fakeartist:draw', { image: 'not-an-image' }],
      ['tragedy:declare', { share: 'сто' }],
    ];
    const a = this.pick(junk);
    const b = this.pick(junk);
    for (const [event, payload] of [a, b]) {
      void emit(this.socket, event, payload).then((ack) => {
        if (ack.ok) console.log(`note: chaotic ${this.name} ${event} неожиданно ok:true`);
      });
    }
  }

  // Один раз за матч: в середине раунда отключиться и переподключиться
  // новым сокетом по секретному токену (room:reclaim_player).
  scheduleReconnect(): void {
    if (this.reconnectScheduled) return;
    this.reconnectScheduled = true;
    setTimeout(() => {
      void (async () => {
        this.socket.disconnect();
        await wait(400);
        this.reconnected = true;
        this.tracker.reset();
        let joined: Ack | null = null;
        for (let attempt = 0; attempt < 5 && !joined?.ok; attempt++) {
          const s = await connect();
          this.attach(s);
          joined = await emit(s, 'room:reclaim_player', { code: this.code, token: this.playerToken });
          if (!joined.ok) {
            s.disconnect();
            await wait(300);
          }
        }
        if (!joined?.ok) {
          die(`FAIL: chaotic ${this.name} не переподключился: ${joined?.error}`);
        }
        this.playerId = joined.playerId ?? this.playerId;
        this.resyncPending = true;
        // 45с активного времени — тестовый запас на паузу машины, не
        // длительность фазы: голый setTimeout после заморозки просрочен и
        // выстрелил бы раньше full-state, дав ложный DESYNC. Реальный сбой
        // восстановления всё равно ловится за 45с.
        void (async () => {
          const start = activeNow();
          while (this.resyncPending && activeNow() - start < 45000) await wait(100);
          if (this.resyncPending) {
            die(`DESYNC: ${this.name} не восстановил состояние за 45с после переподключения`);
          }
        })();
        await emit(this.socket, 'room:request_full_state');
        this.lastKey = '';
        if (this.state) this.act(this.state);
        console.log(`ok: chaotic ${this.name} переподключился (playerId ${this.playerId})`);
      })();
    }, 600);
  }
}
