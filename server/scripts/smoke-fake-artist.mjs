import { io } from 'socket.io-client';

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Смоуки могут идти параллельно с другими проверками: серверный таймер
// и broadcast иногда запаздывают, поэтому ждём условие, а не фиксированный срок.
const waitFor = async (cond, timeoutMs) => {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() >= deadline) return false;
    await wait(100);
  }
  return true;
};
const assert = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
};
const connect = async () => {
  const s = io(URL, { transports: ['websocket'] });
  await new Promise((r) => s.on('connect', r));
  return s;
};
const emit = (s, event, ...args) => new Promise((r) => s.emit(event, ...args, r));

// Три разных валидных 1x1 PNG: по картинке в галерее тест узнаёт номер
// рисунка фальшивого художника, хотя авторство до раскрытия анонимно.
const PNGS = [
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
];

const host = await connect();
let hostState = null;
host.on('room:state', (s) => (hostState = s));
const sockets = [await connect(), await connect(), await connect()];
const states = [null, null, null];
sockets.forEach((s, i) => s.on('room:state', (st) => (states[i] = st)));
const names = ['Лиса', 'Ёж', 'Сова'];

// Играем матчи, пока в ротации не выпадет fake-artist; затем прогоняем
// сценарий с заданным исходом голосования.
async function playFakeScenario(mode) {
  // Ротация случайна: fake-artist выпадает в раунде 2 с вероятностью ~1/2.
  // 24 попытки → шанс промаха ~2^-24; запас по таймаутам — на параллельную
  // нагрузку соседних проверок (сервер и broadcast запаздывают).
  for (let attempt = 0; attempt < 24; attempt++) {
    const created = await emit(host, 'room:create', { duration: 30 });
    assert(created.ok, `комната ${created.code} (попытка ${attempt + 1})`);
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const j = await emit(sockets[i], 'room:join', { code: created.code, name: names[i] });
      assert(j.ok, `${names[i]} вошёл`);
      ids.push(j.playerId);
    }
    await emit(host, 'game:start');
    assert(
      await waitFor(() => hostState.game.phase === 'act1_focal', 15000),
      'раунд 1: фокальные точки',
    );
    for (const s of sockets) await emit(s, 'focal:answer', { answer: 'кот' });
    // Раунд 1 — всегда фокальные точки, раунд 2 — любая другая игра:
    // ждём выход из act1_focal/reveal (early 2с + reveal 12с). Не дождались
    // под нагрузкой — сброс и новая попытка, как и при другой игре в ротации.
    const rotated = await waitFor(
      () => hostState.game.phase !== 'act1_focal' && hostState.game.phase !== 'reveal',
      45000,
    );
    if (!rotated || hostState.game.phase !== 'fake_artist_drawing') {
      await emit(host, 'game:reset');
      await wait(150);
      continue;
    }

    assert(hostState.game.phase === 'fake_artist_drawing', 'Фальшивый художник выпал в ротации');
    assert(hostState.game.fakeArtist.word === null, 'ТВ не видит слово во время рисования');
    const left = hostState.game.timerEndsAt - hostState.game.serverTime;
    assert(left > 43000 && left <= 45000, `таймер рисования 45с (${left}ms)`);
    const words = states.map((s) => s.game.fakeArtist.word);
    assert(words.filter((w) => w === null).length === 1, 'слово скрыто ровно от одного игрока');
    const fakeIdx = words.findIndex((w) => w === null);
    const visibleWord = words.find((w) => w !== null);
    assert(
      words.filter((w) => w !== null).every((w) => w === visibleWord),
      'остальные видят одно и то же слово',
    );
    const insightsOf = (id) => hostState.players.find((p) => p.id === id).insights;
    const before = ids.map(insightsOf);

    const bad = await emit(sockets[0], 'fakeartist:draw', { image: 'not-an-image' });
    assert(!bad.ok, 'некорректный рисунок отклоняется');
    for (let i = 0; i < 3; i++) {
      const d = await emit(sockets[i], 'fakeartist:draw', { image: PNGS[i] });
      assert(d.ok, `рисунок игрока ${i + 1} принят`);
    }
    // Досрочный переход: early-таймер 2с; 10с — всё ещё сильно раньше 45с.
    assert(
      await waitFor(() => hostState.game.phase === 'fake_artist_gallery', 10000),
      'галерея после рисования (досрочно)',
    );
    assert(hostState.game.fakeArtist.word === null, 'ТВ не видит слово в галерее');
    const galleryWords = states.map((s) => s.game.fakeArtist.word);
    assert(galleryWords.filter((w) => w === null).length === 1, 'в галерее слово скрыто только от фальшивого');
    assert(
      galleryWords.filter((w) => w !== null).every((w) => w === visibleWord),
      'в галерее художники видят то же слово',
    );
    const gallery = hostState.game.fakeArtist.drawings;
    assert(gallery.length === 3, 'три рисунка в галерее');
    assert(gallery.every((d) => d.playerId === null), 'рисунки анонимны до раскрытия');
    const fakeDrawing = gallery.find((d) => d.image === PNGS[fakeIdx]);
    assert(fakeDrawing, 'рисунок фальшивого художника найден по картинке');
    const fakeNumber = fakeDrawing.number;
    const galleryLeft = hostState.game.timerEndsAt - hostState.game.serverTime;
    assert(galleryLeft > 13000 && galleryLeft <= 15000, `таймер галереи 15с (${galleryLeft}ms)`);
    assert(
      await waitFor(() => hostState.game.phase === 'fake_artist_voting', 30000),
      'голосование после галереи',
    );
    assert(hostState.game.fakeArtist.word === null, 'ТВ не видит слово на голосовании');
    const votingWords = states.map((s) => s.game.fakeArtist.word);
    assert(votingWords.filter((w) => w === null).length === 1, 'на голосовании слово скрыто только от фальшивого');
    assert(
      votingWords.filter((w) => w !== null).every((w) => w === visibleWord),
      'на голосовании художники видят то же слово',
    );

    const badVote = await emit(sockets[0], 'fakeartist:vote', { number: 99 });
    assert(!badVote.ok, 'голос за несуществующий номер отклоняется');
    const target = mode === 'caught' ? fakeNumber : (fakeNumber % 3) + 1;
    for (const s of sockets) await emit(s, 'fakeartist:vote', { number: target });
    assert(
      await waitFor(() => hostState.game.phase === 'fake_artist_results', 10000),
      'результаты fake-artist',
    );
    const fa = hostState.game.fakeArtist;
    assert(fa.fakeId === ids[fakeIdx], 'фальшивый художник — тот, кто не видел слово');
    assert(fa.fakeNumber === fakeNumber, 'номер рисунка фальшивого раскрыт верно');
    assert(fa.drawings.every((d) => d.playerId !== null), 'авторство рисунков раскрыто');
    assert(fa.word === null, 'ТВ не видит слово даже в результатах');
    assert(
      states.every((s) => s.game.fakeArtist.word === visibleWord),
      'в результатах слово раскрыто всем игрокам на телефонах',
    );
    assert(fa.caught === (mode === 'caught'), `исход: ${mode === 'caught' ? 'пойман' : 'ускользнул'}`);
    if (mode === 'caught') {
      assert(fa.guesserIds.length === 3, 'все угадали его рисунок');
    } else {
      assert(fa.guesserIds.length === 0, 'никто не голосовал за его рисунок');
    }
    const after = ids.map(insightsOf);
    ids.forEach((id, i) => {
      const expected =
        id === fa.fakeId ? (mode === 'caught' ? 0 : 15) : mode === 'caught' ? 5 : 0;
      assert(after[i] === before[i] + expected, `выплата игроку ${i + 1}: +${expected}`);
    });
    assert(
      await waitFor(
        () => ['who_vote', 'pd_subround1', 'profit_dictator', 'auction'].includes(hostState.game.phase),
        45000,
      ),
      'после fake-artist матч продолжается',
    );
    await emit(host, 'game:reset');
    assert(
      await waitFor(() => hostState.game.fakeArtist === null, 15000),
      'сброс очищает fakeArtist',
    );
    return;
  }
  throw new Error(`FAIL: fake-artist не выпал в ротации за 24 попытки (${mode})`);
}

await playFakeScenario('caught');
await playFakeScenario('escaped');

host.disconnect();
sockets.forEach((s) => s.disconnect());
console.log('\nFAKE ARTIST SMOKE PASSED ✅');
process.exit(0);