import { io } from 'socket.io-client';

// Расследование: «ТВ-галерея в "Фальшивом художнике" может быть пустой».
// Гипотеза: broadcast() обнуляет players[].artifact для ТВ, и если рисунки
// передаются через это поле — галерея пуста. Тест проверяет фактические
// payload'ы room:state на ТВ-сокете (1 ТВ + 3 телефона).

const URL = process.env.SMOKE_URL ?? 'http://localhost:3000';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
// Детектор замирания машины: простой событийного цикла >3с — пауза VM.
// activeNow() вычитает паузы, чтобы бюджет ожидания мерил активное время
// шага: заморозка (в прогоне 2026-12-02 — до ~320с) не съедала запас,
// а вечный стопор по-прежнему ловился за тот же бюджет.
let lastTick = Date.now();
let frozenMs = 0;
setInterval(() => {
  const now = Date.now();
  if (now - lastTick > 3000) frozenMs += now - lastTick;
  lastTick = now;
}, 250).unref();
const activeNow = () => Date.now() - frozenMs;
async function waitFor(fn, timeoutMs, label) {
  const start = activeNow();
  while (activeNow() - start < timeoutMs) {
    if (fn()) return;
    await wait(100);
  }
  throw new Error(`FAIL: не дождались за ${timeoutMs}ms: ${label}`);
}

// Три разных валидных 1x1 PNG — по картинке узнаём, какой рисунок чей,
// хотя авторство в галерее анонимно.
const PNGS = [
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
];
const NAMES = ['Аня', 'Боря', 'Вера'];
// Фокальный ответ заведомо не из словаря fake-artist, чтобы скан слова
// по всем payload'ам не дал ложного срабатывания на reveal фокальных точек.
const FOCAL_ANSWER = 'синхрофазотрон';

const GALLERY_PHASES = new Set([
  'fake_artist_gallery',
  'fake_artist_voting',
  'fake_artist_results',
]);

const host = await connect();
const hostStates = []; // ВСЕ room:state, полученные ТВ за партию
host.on('room:state', (s) => hostStates.push(s));
const hostState = () => hostStates[hostStates.length - 1] ?? null;
const sockets = [await connect(), await connect(), await connect()];
const states = [null, null, null];
sockets.forEach((s, i) => s.on('room:state', (st) => (states[i] = st)));

function* strings(value) {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) {
    for (const v of value) yield* strings(v);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) yield* strings(v);
  }
}

function privacyViolation(msg) {
  console.log(`PRIVACY_VIOLATION: ${msg}`);
  throw new Error(`FAIL: PRIVACY_VIOLATION: ${msg}`);
}

// Скан всех накопленных ТВ-payload'ов: секретного слова нет ни в одной
// фазе (включая результаты), рисунков нет до фазы галереи.
function scanHostPrivacy(roundWord) {
  for (const s of hostStates) {
    const phase = s.game.phase;
    const fa = s.game.fakeArtist;
    if (fa && fa.word !== null) {
      privacyViolation(`ТВ получил fakeArtist.word="${fa.word}" в фазе ${phase}`);
    }
    if (fa && !GALLERY_PHASES.has(phase) && fa.drawings !== null) {
      privacyViolation(`ТВ получил drawings до галереи (фаза ${phase})`);
    }
    for (const str of strings(s)) {
      if (roundWord !== null && str === roundWord) {
        privacyViolation(`секретное слово "${roundWord}" найдено в payload ТВ (фаза ${phase})`);
      }
      if (!GALLERY_PHASES.has(phase) && PNGS.includes(str)) {
        privacyViolation(`рисунок игрока найден в payload ТВ до галереи (фаза ${phase})`);
      }
    }
  }
}

// Ротация случайна: до 10 попыток, как в smoke-fake-artist.mjs.
let ids = null;
let fakeIdx = null;
let roundWord = null;
for (let attempt = 0; attempt < 10; attempt++) {
  const created = await emit(host, 'room:create', { duration: 30 });
  assert(created.ok, `комната ${created.code} (попытка ${attempt + 1})`);
  ids = [];
  for (let i = 0; i < 3; i++) {
    const j = await emit(sockets[i], 'room:join', { code: created.code, name: NAMES[i] });
    assert(j.ok, `${NAMES[i]} вошёл`);
    ids.push(j.playerId);
  }
  await emit(host, 'game:start');
  // Тестовый запас на паузу машины (~15–30с), не длительность фазы.
  await waitFor(() => hostState()?.game.phase === 'act1_focal', 45000, 'фаза act1_focal');
  for (const s of sockets) await emit(s, 'focal:answer', { answer: FOCAL_ANSWER });
  // early reveal 2с + reveal 12с. Тестовый запас на паузу машины (~15–30с
  // опоздания сторожа на каждый таймер), не длительность фазы: при паузе
  // 6.8с бюджет 2+12+6=20с срывался (прогон 2026-12-02, комната 9217).
  await waitFor(
    () => !['act1_focal', 'reveal'].includes(hostState()?.game.phase),
    90000,
    'конец reveal фокальных точек',
  );
  if (hostState().game.phase === 'fake_artist_drawing') break;
  await emit(host, 'game:reset');
  await wait(150);
  if (attempt === 9) throw new Error('FAIL: fake-artist не выпал в ротации за 10 попыток');
}

assert(hostState().game.phase === 'fake_artist_drawing', 'фаза рисования на ТВ');
const words = states.map((s) => s.game.fakeArtist.word);
assert(words.filter((w) => w === null).length === 1, 'слово скрыто ровно от одного игрока');
fakeIdx = words.findIndex((w) => w === null);
roundWord = words.find((w) => w !== null);
scanHostPrivacy(roundWord);
console.log('ok: приватность ТВ соблюдена во всех payload до рисования включительно');

for (let i = 0; i < 3; i++) {
  const r = await emit(sockets[i], 'fakeartist:draw', { image: PNGS[i] });
  assert(r.ok, `рисунок игрока ${i + 1} принят`);
}
// Все нарисовали → early delay 2с. Тестовый запас на паузу машины (~15–30с
// опоздания сторожа), не длительность фазы.
await waitFor(
  () => hostState()?.game.phase === 'fake_artist_gallery',
  60000,
  'фаза галереи на ТВ',
);

// Ключевая проверка бага: что ТВ реально получил в фазе галереи.
const fa = hostState().game.fakeArtist;
assert(fa !== null, 'ТВ получил fakeArtist в галерее');
const gallery = fa.drawings;
assert(Array.isArray(gallery), 'ТВ получил массив drawings (не null) в галерее');
assert(gallery.length === 3, `на ТВ ровно 3 рисунка (получено ${gallery.length})`);
assert(
  gallery.every((d) => typeof d.image === 'string' && d.image.length > 0),
  'у каждого рисунка на ТВ непустой image',
);
assert(
  JSON.stringify([...gallery.map((d) => d.image)].sort()) === JSON.stringify([...PNGS].sort()),
  'рисунки на ТВ совпадают с отправленными игроками',
);
assert(
  JSON.stringify(gallery.map((d) => d.number).sort()) === JSON.stringify([1, 2, 3]),
  'номера рисунков 1..3',
);
assert(gallery.every((d) => d.playerId === null), 'авторство в галерее анонимно (playerId=null)');
const galleryJson = JSON.stringify(gallery);
assert(
  ids.every((id) => !galleryJson.includes(id)) && NAMES.every((n) => !galleryJson.includes(n)),
  'в объектах рисунков нет id/имён авторов',
);
// Факт для отчёта: players[].artifact на ТВ — это ArtifactId|null, не рисунки.
console.log(
  `info: players[].artifact на ТВ в галерее = ${JSON.stringify(hostState().players.map((p) => p.artifact))}`,
);
scanHostPrivacy(roundWord);
console.log('ok: приватность ТВ соблюдена вплоть до галереи');

// Голосуем и доводим до результатов: слово не должно утечь на ТВ даже там.
// Галерея длится 15с, голоса принимаются только в fake_artist_voting.
// 60с — тестовый запас на паузу машины (~15–30с), не длительность фазы.
await waitFor(
  () => hostState()?.game.phase === 'fake_artist_voting',
  60000,
  'фаза голосования на ТВ',
);
assert(hostState().game.fakeArtist.drawings.length === 3, 'на голосовании ТВ всё ещё видит 3 рисунка');
for (const s of sockets) await emit(s, 'fakeartist:vote', { number: 1 });
// Тестовый запас на паузу машины (~15–30с опоздания сторожа), не длительность фазы.
await waitFor(
  () => hostState()?.game.phase === 'fake_artist_results',
  60000,
  'фаза результатов на ТВ',
);
const res = hostState().game.fakeArtist;
assert(res.word === null, 'ТВ не видит слово в результатах');
assert(res.drawings.every((d) => d.playerId !== null), 'в результатах авторство раскрыто');
assert(res.drawings.length === 3, 'в результатах на ТВ те же 3 рисунка');
scanHostPrivacy(roundWord);
console.log(`ok: приватность ТВ соблюдена во всех ${hostStates.length} payload за партию (включая результаты)`);

host.disconnect();
sockets.forEach((s) => s.disconnect());
console.log('\nTV GALLERY TEST PASSED');
process.exit(0);
