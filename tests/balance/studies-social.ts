// Исследования социального механизма: dictator-rotation (повторные
// profit.startRound в одной комнате) и match-flow — слой B: настоящая
// связка мини-игра (все пять, включая PD и дележ прибыли) → аукцион → трагедия
// через match.advance.
import * as auction from '../../server/games/auction';
import * as tragedy from '../../server/games/tragedy-of-commons';
import {
  BASE_SEED,
  addPlayer,
  applySeats,
  botRng,
  destroySimRoom,
  fireUntil,
  gameReset,
  makeRoom,
  playFake,
  playFocal,
  playPd,
  playProfitRound,
  playWho,
  room,
  seeds,
  setConnected,
  setFlow,
} from './engine';
import { createRng } from '../../server/src/runtime';
import {
  auctionBid,
  dictatorProposal,
  dictatorVote,
  focalAnswer,
  pdChoice,
  tragedyDeclare,
  tragedyRequest,
  type BalanceStrategy,
} from './strategies';
import { positionOf } from './position';
import { addThreshold, share, type Row, type StudyResult, type Threshold } from './report';

// --- dictator-rotation ---

export function studyDictatorRotation(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const cycleViolations: string[] = [];
  const boundaryViolations: string[] = [];
  const disconnectExamples: string[] = [];
  let disconnectBroken = 0;
  let disconnectRuns = 0;
  const acceptByType: Record<string, boolean[]> = { greedy: [], cooperator: [] };

  function playRound(
    r: { code: string; ids: string[] },
    seed: number,
    types: BalanceStrategy[],
    variant: string,
    round: number,
    n: number,
  ): string {
    const outcome = playProfitRound(
      r,
      // ids здесь — только подключённые участники (participantIds); тип и rng
      // берём по индексу в полном списке r.ids.
      (dictatorId, ids) =>
        dictatorProposal(types[r.ids.indexOf(dictatorId)] ?? 'greedy', botRng(seed, r.ids.indexOf(dictatorId)), ids, dictatorId),
      (voterId, myShare) =>
        dictatorVote(types[r.ids.indexOf(voterId)] ?? 'greedy', botRng(seed, r.ids.indexOf(voterId)), myShare),
    );
    const dictatorIdx = r.ids.indexOf(outcome.dictatorId);
    const dictatorType = types[dictatorIdx] ?? 'greedy';
    acceptByType[dictatorType]?.push(outcome.accepted);
    const selfShare = outcome.room.game.profit?.proposal?.find((s) => s.playerId === outcome.dictatorId)?.amount ?? 0;
    rows.push({
      study: 'dictator-rotation', seed, n, variant, round,
      dictator: dictatorIdx, dictatorType, accepted: outcome.accepted, selfShare,
    });
    return outcome.dictatorId;
  }

  function checkCycle(sequence: string[], ids: string[], label: string, sink: string[]): void {
    const n = ids.length;
    for (let start = 0; start + n <= sequence.length; start++) {
      const window = sequence.slice(start, start + n);
      if (new Set(window).size !== n) {
        sink.push(`${label}: окно с раунда ${start}: [${window.map((id) => ids.indexOf(id)).join(',')}]`);
        return;
      }
    }
  }

  // A: все подключены, 2N раундов внутри одного матча, типы чередуются.
  // Указатель ротации живёт в рамках матча: между раундами только смена
  // фазы на intermission, без game:reset (он сбрасывает указатель).
  for (const n of [4, 8]) {
    for (const seed of seeds(50)) {
      const r = makeRoom(seed, n);
      const types: BalanceStrategy[] = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 'greedy' : 'cooperator'));
      try {
        const sequence: string[] = [];
        for (let round = 0; round < 2 * n; round++) {
          if (round > 0) applySeats(r.code, [], 'intermission');
          sequence.push(playRound(r, seed, types, 'all-connected', round, n));
        }
        checkCycle(sequence, r.ids, `A seed=${seed} n=${n}`, cycleViolations);
        for (let t = 1; t < sequence.length; t++) {
          const prevIdx = r.ids.indexOf(sequence[t - 1]);
          const expectedNext = r.ids[(prevIdx + 1) % n];
          if (sequence[t] !== expectedNext) {
            boundaryViolations.push(`A seed=${seed} n=${n} раунд ${t}: ${r.ids.indexOf(sequence[t])} != сосед ${r.ids.indexOf(expectedNext)}`);
          }
        }
      } finally {
        destroySimRoom(r.code);
      }
    }
  }

  // B: после первого раунда p1 отключается на оставшиеся 2N-1 раундов.
  // Отключённый пропускается по кругу без случайного перевыбора: цикл
  // продолжается по подключённым.
  for (const n of [4, 8]) {
    for (const seed of seeds(50)) {
      const r = makeRoom(seed, n);
      const types: BalanceStrategy[] = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 'greedy' : 'cooperator'));
      try {
        const sequence: string[] = [];
        sequence.push(playRound(r, seed, types, 'disconnect', 0, n));
        setConnected(r.code, r.ids[1], false);
        for (let round = 1; round < 2 * n; round++) {
          applySeats(r.code, [], 'intermission');
          sequence.push(playRound(r, seed, types, 'disconnect', round, n));
        }
        disconnectRuns++;
        const local: string[] = [];
        const connectedIds = r.ids.filter((id) => id !== r.ids[1]);
        checkCycle(sequence, connectedIds, `B seed=${seed} n=${n}`, local);
        for (let t = 1; t < sequence.length; t++) {
          const prevIdx = r.ids.indexOf(sequence[t - 1]);
          let expectedNext = '';
          for (let k = 1; k <= n; k++) {
            const candidate = r.ids[(prevIdx + k) % n];
            if (candidate !== r.ids[1]) {
              expectedNext = candidate;
              break;
            }
          }
          if (sequence[t] !== expectedNext) {
            local.push(`B seed=${seed} n=${n} раунд ${t}: ${r.ids.indexOf(sequence[t])} != следующий подключённый ${r.ids.indexOf(expectedNext)}`);
          }
        }
        if (local.length > 0) {
          disconnectBroken++;
          if (disconnectExamples.length < 3) disconnectExamples.push(local[0]);
        }
      } finally {
        destroySimRoom(r.code);
      }
    }
  }

  // C: после первого раунда в конец players добавляется новый игрок
  // (вход возможен в intermission). Он вступает в ротацию по индексу массива.
  const lateJoinSequences: string[] = [];
  const lateJoinViolations: string[] = [];
  for (const seed of seeds(20)) {
    const n = 4;
    const r = makeRoom(seed, n);
    const types: BalanceStrategy[] = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 'greedy' : 'cooperator'));
    try {
      const sequence: string[] = [];
      sequence.push(playRound(r, seed, types, 'late-join', 0, n));
      applySeats(r.code, [], 'intermission');
      const newId = addPlayer(r.code, 'Late');
      r.ids.push(newId);
      types.push('greedy');
      for (let round = 1; round < 2 * n; round++) {
        if (round > 1) applySeats(r.code, [], 'intermission');
        sequence.push(playRound(r, seed, types, 'late-join', round, r.ids.length));
      }
      if (!sequence.slice(1).includes(newId)) {
        lateJoinViolations.push(`C seed=${seed}: новый игрок не стал диктатором за ${2 * n - 1} раундов`);
      }
      lateJoinSequences.push(sequence.map((id) => r.ids.indexOf(id)).join(','));
    } finally {
      destroySimRoom(r.code);
    }
  }

  // D: N раундов внутри матча — сосед по кругу; game:reset сбрасывает
  // указатель (profit.forgetRoom), и первый диктатор нового матча выбирается
  // заново случайно — предсказуемо по сиду комнаты (createRng).
  let rotationOk = true;
  let resetRerollOk = true;
  const resetExamples: string[] = [];
  for (const seed of seeds(20)) {
    const n = 4;
    const r = makeRoom(seed, n);
    const types: BalanceStrategy[] = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 'greedy' : 'cooperator'));
    try {
      const rng = createRng(seed);
      const firstRandom = r.ids[Math.floor(rng() * n)];
      const afterResetRandom = r.ids[Math.floor(rng() * n)];
      let prev = '';
      for (let round = 0; round < 2 * n; round++) {
        if (round === n) {
          gameReset(r.code);
          prev = '';
        } else if (round > 0) {
          applySeats(r.code, [], 'intermission');
        }
        const dictator = playRound(r, seed, types, 'reset', round, n);
        if (round === 0 && dictator !== firstRandom) {
          resetRerollOk = false;
          resetExamples.push(`D seed=${seed}: первый диктатор ${r.ids.indexOf(dictator)} != случайный ${r.ids.indexOf(firstRandom)}`);
        }
        if (round === n && dictator !== afterResetRandom) {
          resetRerollOk = false;
          resetExamples.push(`D seed=${seed}: после reset диктатор ${r.ids.indexOf(dictator)} != свежий случайный ${r.ids.indexOf(afterResetRandom)}`);
        }
        if (prev) {
          const expected = r.ids[(r.ids.indexOf(prev) + 1) % n];
          if (dictator !== expected) rotationOk = false;
        }
        prev = dictator;
      }
    } finally {
      destroySimRoom(r.code);
    }
  }

  addThreshold(thresholds, 'cycle-all-connected', 'code', cycleViolations.length === 0,
    cycleViolations.length === 0 ? 'в любых N подряд раундах каждый игрок — диктатор ровно один раз' : cycleViolations.slice(0, 3).join('; '));
  addThreshold(thresholds, 'rotation-neighbor-within-match', 'code', rotationOk && boundaryViolations.length === 0,
    rotationOk && boundaryViolations.length === 0
      ? 'внутри матча следующий диктатор — сосед по кругу (первый — случайный по сиду)'
      : boundaryViolations.slice(0, 3).join('; '));
  addThreshold(thresholds, 'reset-rerolls-dictator', 'code', resetRerollOk,
    resetRerollOk
      ? 'game:reset сбрасывает указатель: первый диктатор нового матча — свежий случайный выбор по сиду'
      : resetExamples.slice(0, 3).join('; '));
  addThreshold(thresholds, 'disconnect-skips-without-reroll', 'code', disconnectBroken === 0,
    disconnectBroken === 0
      ? `отключённый пропускается по кругу без random: цикл по подключённым цел во всех ${disconnectRuns} прогонах`
      : `цикл по подключённым сломан в ${disconnectBroken}/${disconnectRuns} прогонах; пример: ${disconnectExamples[0] ?? '—'}`);
  addThreshold(thresholds, 'late-join-enters-rotation', 'code', lateJoinViolations.length === 0,
    lateJoinViolations.length === 0
      ? `новый игрок вступает в ротацию по индексу массива (пример: ${lateJoinSequences[0] ?? '—'}); предложение — только подключённые участники`
      : lateJoinViolations.slice(0, 3).join('; '));

  return {
    study: 'dictator-rotation',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED,
      seeds: { cycle: seeds(50), disconnect: seeds(50), lateJoin: seeds(20), reset: seeds(20) },
      acceptRateByDictatorType: {
        greedy: share(acceptByType.greedy),
        cooperator: share(acceptByType.cooperator),
      },
      disconnectBrokenShare: disconnectRuns === 0 ? 0 : disconnectBroken / disconnectRuns,
      lateJoinSequences: lateJoinSequences.slice(0, 5),
    },
  };
}

// --- match-flow (слой B) ---

const MATCH_OPENINGS = [
  'focal-points',
  'who-in-room',
  'fake-artist',
  'prisoners-dilemma',
  'profit-sharing',
] as const;
type MatchOpening = (typeof MATCH_OPENINGS)[number];

function playOpening(r: ReturnType<typeof makeRoom>, opening: MatchOpening, types: BalanceStrategy[], seed: number): void {
  const n = types.length;
  if (opening === 'focal-points') {
    playFocal(r, types.map((t, i) => focalAnswer(t, botRng(seed, i))));
  } else if (opening === 'who-in-room') {
    const targets = r.ids.map((_, i) => r.ids[(i + 1) % n]);
    playWho(r, targets);
  } else if (opening === 'fake-artist') {
    const votes = types.map((t, i) => (t === 'random' ? 1 + Math.floor(botRng(seed, i)() * n) : 1));
    playFake(r, votes);
  } else if (opening === 'prisoners-dilemma') {
    const first = types.map((t, i) => pdChoice(t, botRng(seed, i), 1, 0));
    playPd(r, first, (firstResult) => {
      const betrayers = firstResult.betrayerIds.length;
      return types.map((t, i) => pdChoice(t, botRng(seed, i), 2, betrayers));
    });
  } else {
    playProfitRound(
      r,
      (dictatorId, ids) => {
        const idx = r.ids.indexOf(dictatorId);
        return dictatorProposal(types[idx] ?? 'cooperator', botRng(seed, Math.max(0, idx)), ids, dictatorId);
      },
      (voterId, myShare) => {
        const idx = r.ids.indexOf(voterId);
        return dictatorVote(types[idx] ?? 'cooperator', botRng(seed, Math.max(0, idx)), myShare);
      },
    );
  }
}

export function studyMatchFlow(): StudyResult {
  const rows: Row[] = [];
  const thresholds: Threshold[] = [];
  const seedList = seeds(200);
  const types: BalanceStrategy[] = ['greedy', 'cooperator', 'random', 'value-bid', 'sniper', 'fair-share', 'sneak', 'all-zero'];
  const n = types.length;
  const reachedByOpening: Record<MatchOpening, number> = {
    'focal-points': 0,
    'who-in-room': 0,
    'fake-artist': 0,
    'prisoners-dilemma': 0,
    'profit-sharing': 0,
  };
  let insightsNonNegative = true;
  const explodeFlags: boolean[] = [];

  setFlow('match');
  try {
    for (const opening of MATCH_OPENINGS) {
      for (const seed of seedList) {
        const r = makeRoom(seed, n);
        try {
          // Мини-игра → (match.advance, плана ротации нет) → аукцион → трагедия → results.
          playOpening(r, opening, types, seed);
          fireUntil(() => room(r.code).game.phase === 'auction', `аукциона после ${opening}`);
          const afterMini = room(r.code).players;
          const bids = types.map((t, i) => auctionBid(t, botRng(seed, i), afterMini[i].insights));
          r.ids.forEach((id, i) => {
            const res = auction.placeBid(r.code, id, bids[i]);
            if (!res.ok) throw new Error(`auction:bid: ${res.error}`);
          });
          fireUntil(() => room(r.code).game.phase === 'act3_tragedy', 'трагедии после аукциона');
          const beforeTragedy = room(r.code).players;
          // Капитал в финале = insights (t24u); позиция — по подключённым,
          // как getPositionFor на сервере (в match-flow все подключены).
          const capitals = beforeTragedy.filter((p) => p.connected).map((p) => p.insights);
          // Один rng на игрока: сначала бросок объявления, потом запроса;
          // запрос видит публичный котёл и своё объявление из снимка (t40u).
          const rngs = types.map((_, i) => botRng(seed, i));
          const positions = capitals.map((_, i) => positionOf(capitals, i));
          types.forEach((t, i) => {
            const res = tragedy.submitDeclaration(r.code, r.ids[i], tragedyDeclare(t, rngs[i], n, positions[i]));
            if (!res.ok) throw new Error(`tragedy:declare: ${res.error}`);
          });
          fireUntil(() => room(r.code).game.tragedy?.stage === 'request', 'стадии request');
          const tr = room(r.code).game.tragedy;
          if (!tr || tr.pot === null || tr.pot === undefined) {
            throw new Error('котёл не зафиксирован к стадии request');
          }
          const pot = tr.pot;
          types.forEach((t, i) => {
            const myDeclaration = tr.declarations.find((d) => d.playerId === r.ids[i])?.share ?? 0;
            const res = tragedy.submitRequest(r.code, r.ids[i], tragedyRequest(t, rngs[i], n, undefined, positions[i], { pot, myDeclaration }));
            if (!res.ok) throw new Error(`tragedy:request: ${res.error}`);
          });
          fireUntil(() => room(r.code).game.phase === 'results', 'results');
          const state = room(r.code);
          reachedByOpening[opening]++;
          explodeFlags.push(state.game.tragedy?.exploded === true);
          const winnerId = state.game.tragedy?.winnerId ?? null;
          state.players.forEach((p, i) => {
            if (p.insights < 0) insightsNonNegative = false;
            rows.push({
              study: 'match-flow', seed, n, player: i, strategy: types[i],
              opening, bid: bids[i], finalInsights: p.insights, artifact: p.artifact,
              tragedyWinner: p.id === winnerId, exploded: state.game.tragedy?.exploded === true,
            });
          });
        } finally {
          destroySimRoom(r.code);
        }
      }
    }
  } finally {
    setFlow('manual');
  }

  const reachedTotal = MATCH_OPENINGS.reduce((sum, o) => sum + reachedByOpening[o], 0);
  const expected = seedList.length * MATCH_OPENINGS.length;
  addThreshold(thresholds, 'match-reaches-results', 'code', reachedTotal === expected && insightsNonNegative,
    `${reachedTotal}/${expected} матчей дошли до results (по ${seedList.length} сидов на каждую из пяти мини-игр, включая PD и дележ прибыли), insights ≥ 0; ` +
    MATCH_OPENINGS.map((o) => `${o}:${reachedByOpening[o]}`).join(', '));

  return {
    study: 'match-flow',
    rows,
    thresholds,
    meta: {
      baseSeed: BASE_SEED, seeds: seedList, n, strategies: types, openings: [...MATCH_OPENINGS],
      reachedByOpening, layer: 'B', explodeFrequency: share(explodeFlags),
    },
  };
}
