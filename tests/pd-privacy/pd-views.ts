// Приватность дилеммы заключённого по payload room:state: ТВ + 3 игрока,
// P0 предаёт в обоих субраундах. Ни один view (хост и чужой игрок) не содержит
// id предателя и чужой choice; во время pd_intermission/pd_subround2/pd_reveal
// чужие банки и score скрыты (дельта не выдаёт предателя). Проверки идут на
// каждом room:state, включая фазы после раскрытия, где pd-state живёт в ...game.
// Запуск: node orchestration/lib/check.mjs tests/pd-privacy/pd-views.ts
import { SyncTracker, type Room, type StateMeta } from '@party-game/shared';
import { connect, die, emit, wait, waitFor } from '../lib/net';
import { startSeededServer } from '../lib/server';
import { checkPrivacy } from '../lib/privacy';

const N = 3;
const BETRAYER_IDX = 0;
// Полосы k=1 из констант: субраунд 1 +15/−5, субраунд 2 (×1.5) +23/−8.
const AMOUNTS = {
  1: { betray: 15, cooperate: -5 },
  2: { betray: 23, cooperate: -8 },
} as const;

interface Viewer {
  name: string;
  role: 'host' | 'player';
  playerId: string;
  state: Room | null;
}

async function main(): Promise<void> {
  // SERVER_SEED=0: ротация duration=20 детерминирована, вторая игра — PD.
  const server = await startSeededServer(0);
  try {
    const viewers: Viewer[] = [];
    const sockets: Awaited<ReturnType<typeof connect>>[] = [];
    // Банки на старте дилеммы (после фокальных): их viewFor показывает чужим.
    let baseInsights: number[] | null = null;
    const playerIds: string[] = [];

    function inspectPd(v: Viewer, s: Room): void {
      const g = s.game;
      const pd = g.pd;
      if (!pd) return;
      const subs: [typeof pd.first, 1 | 2][] = [[pd.first, 1], [pd.second, 2]];
      for (const [sub, round] of subs) {
        if (!sub) continue;
        if (sub.betrayerCount !== 1) {
          die(`FAIL: ${v.name} видит betrayerCount=${sub.betrayerCount} != 1 (фаза ${g.phase})`);
        }
        if (sub.betrayerIds.length > 0) {
          die(`PRIVACY_VIOLATION: ${v.name} получил id предателей (${sub.betrayerIds.join(',')}) в фазе ${g.phase}`);
        }
        if (v.role === 'host') {
          if (sub.results.length > 0) {
            die(`PRIVACY_VIOLATION: ТВ получил строки результатов PD (${sub.results.length}) в фазе ${g.phase}`);
          }
          continue;
        }
        if (sub.results.length !== 1 || sub.results[0].playerId !== v.playerId) {
          die(`PRIVACY_VIOLATION: ${v.name} получил чужие строки результатов PD в фазе ${g.phase}`);
        }
        const mine = sub.results[0];
        const betray = playerIds.indexOf(v.playerId) === BETRAYER_IDX;
        const expectedChoice = betray ? 'betray' : 'cooperate';
        const expectedAmount = AMOUNTS[round][expectedChoice];
        if (mine.choice !== expectedChoice || mine.amount !== expectedAmount) {
          die(`FAIL: ${v.name} своя строка субраунда ${round}: ${mine.choice}/${mine.amount} != ${expectedChoice}/${expectedAmount}`);
        }
      }
      const hideBanks =
        g.phase === 'pd_intermission' || g.phase === 'pd_subround2' || g.phase === 'pd_reveal';
      if (!hideBanks || !baseInsights) return;
      s.players.forEach((p, i) => {
        if (p.id === v.playerId) {
          const paid =
            (pd.first?.results.find((r) => r.playerId === v.playerId)?.amount ?? 0) +
            (pd.second?.results.find((r) => r.playerId === v.playerId)?.amount ?? 0);
          if (p.insights !== Math.max(0, baseInsights![i] + paid)) {
            die(`FAIL: ${v.name} свой банк ${p.insights} != base+выплаты ${Math.max(0, baseInsights![i] + paid)} (фаза ${g.phase})`);
          }
          return;
        }
        if (p.insights !== baseInsights![i]) {
          die(`PRIVACY_VIOLATION: ${v.name} видит дельту банка игрока ${p.id}: ${p.insights} != ${baseInsights![i]} (фаза ${g.phase})`);
        }
        if (p.score !== 0) {
          die(`PRIVACY_VIOLATION: ${v.name} видит score игрока ${p.id}=${p.score} во время дилеммы (фаза ${g.phase})`);
        }
      });
    }

    function attach(v: Viewer, s: Awaited<ReturnType<typeof connect>>): void {
      const tracker = new SyncTracker();
      s.on('room:state', (state: Room, meta?: StateMeta) => {
        const res = tracker.accept(state, meta);
        if (res.status === 'gap' || res.status === 'hash_mismatch') {
          die(`DESYNC: ${v.name} ${res.status} (seq=${meta?.seq}, фаза ${state.game.phase})`);
        }
        v.state = state;
        checkPrivacy({ name: v.name, role: v.role, playerId: v.playerId }, state);
        inspectPd(v, state);
      });
    }

    const host: Viewer = { name: 'host', role: 'host', playerId: '', state: null };
    const hostSocket = await connect();
    sockets.push(hostSocket);
    attach(host, hostSocket);
    const created = await emit(hostSocket, 'room:create', { duration: 20 });
    if (!created.ok || !created.code) die(`FAIL: room:create: ${created.error}`);
    const code = created.code;
    viewers.push(host);

    for (let i = 0; i < N; i++) {
      const s = await connect();
      sockets.push(s);
      const joined = await emit(s, 'room:join', { code, name: `P${i}` });
      if (!joined.ok || !joined.playerId) die(`FAIL: join P${i}: ${joined.error}`);
      playerIds.push(joined.playerId);
      const v: Viewer = { name: `P${i}`, role: 'player', playerId: joined.playerId, state: null };
      attach(v, s);
      viewers.push(v);
    }
    console.log(`ok: комната ${code}, ТВ + ${N} игрока (P0 — предатель)`);

    const started = await emit(hostSocket, 'game:start');
    if (!started.ok) die(`FAIL: game:start: ${started.error}`);

    // Фокальные: все отвечают одинаково → быстрое раскрытие, банки +10.
    await waitFor(
      () => viewers.every((v) => v.state?.game.phase === 'act1_focal'),
      20_000,
      'фазы act1_focal у всех',
    );
    for (let i = 0; i < N; i++) {
      const ack = await emit(sockets[i + 1], 'focal:answer', { answer: 'кот' });
      if (!ack.ok) die(`FAIL: focal:answer P${i}: ${ack.error}`);
    }
    await waitFor(
      () => host.state?.game.phase === 'pd_subround1',
      60_000,
      'pd_subround1 (вторая игра ротации SERVER_SEED=0)',
    );
    baseInsights = host.state!.players.map((p) => p.insights);
    console.log(`ok: pd_subround1, банки на старте: [${baseInsights.join(',')}]`);

    const sendChoices = async (): Promise<void> => {
      for (let i = 0; i < N; i++) {
        const choice = i === BETRAYER_IDX ? 'betray' : 'cooperate';
        const ack = await emit(sockets[i + 1], 'pd:choose', { choice });
        if (!ack.ok) die(`FAIL: pd:choose P${i}: ${ack.error}`);
      }
    };

    await sendChoices();
    await waitFor(() => host.state?.game.phase === 'pd_intermission', 30_000, 'pd_intermission');
    console.log('ok: pd_intermission — банки чужих скрыты, betrayerCount=1 без имён');

    await waitFor(() => host.state?.game.phase === 'pd_subround2', 60_000, 'pd_subround2 (интермиссия 30с)');
    await sendChoices();
    await waitFor(() => host.state?.game.phase === 'pd_reveal', 30_000, 'pd_reveal');
    console.log('ok: pd_reveal — хост без results, игрок только со своей строкой');

    // После раскрытия pd-state переезжает в следующие фазы (...game):
    // фильтрация обязана сохраниться и там.
    await waitFor(
      () => host.state !== null && host.state.game.phase !== 'pd_reveal',
      30_000,
      'выхода из pd_reveal',
    );
    for (const v of viewers) {
      if (v.state) {
        checkPrivacy({ name: v.name, role: v.role, playerId: v.playerId }, v.state);
        inspectPd(v, v.state);
      }
    }
    console.log(`ok: фаза после дилеммы ${host.state?.game.phase} — фильтрация PD сохраняется`);

    hostSocket.emit('room:leave');
    await wait(300);
    for (const s of sockets) s.disconnect();
    console.log('PD PRIVACY VIEWS PASSED');
  } finally {
    server.stop();
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => die(`FAIL: ${err instanceof Error ? err.stack : err}`));
