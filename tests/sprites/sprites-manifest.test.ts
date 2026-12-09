// Целостность спрайтового манифеста (character-sprite-v1): JSON-структура,
// синхронность копии в assets/art/motion, палитра, наличие файлов, бюджеты
// байтов и размеры канваса из WebP-заголовка (VP8X/VP8L/VP8, без декодирования).
// Запуск: node orchestration/lib/check.mjs tests/sprites/sprites-manifest.test.ts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HOST_SPRITES = path.join(ROOT, 'client-host/src/motion/sprites');
const PLAYER_SPRITES = path.join(ROOT, 'client-player/src/motion/sprites');
const MANIFEST_PATH = path.join(HOST_SPRITES, 'manifest.json');
const MANIFEST_COPY_PATH = path.join(ROOT, 'assets/art/motion/sprites-manifest.json');
const PALETTE_PATH = path.join(ROOT, 'docs/art/palette.json');

// Бюджеты из assets/art/motion/sprites-export-report.json (params.*).
const ATLAS_BUDGET_BYTES = 266240;
const ATLAS_TOTAL_BUDGET_BYTES = 2726297;
const PHONE_BUDGET_BYTES = 12288;
const FX_SPLASH_BUDGET_BYTES = 80 * 1024;

const failures: string[] = [];
let checks = 0;

function check(cond: boolean, label: string): void {
  checks += 1;
  if (cond) {
    console.log(`ok: ${label}`);
  } else {
    failures.push(label);
    console.error(`FAIL: ${label}`);
  }
}

interface WebpInfo {
  w: number;
  h: number;
  kind: string;
}

// Размеры канваса из заголовка WebP. VP8X: 24-bit LE (width-1, height-1)
// после 4 байтов флагов; VP8L: 14+14 бит после сигнатуры 0x2F;
// VP8 (lossy): 14-битные поля после start code 9d 01 2a.
function webpInfo(buf: Buffer): WebpInfo | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (fourcc === 'VP8X' && body + 10 <= buf.length) {
      const w = 1 + (buf[body + 4] | (buf[body + 5] << 8) | (buf[body + 6] << 16));
      const h = 1 + (buf[body + 7] | (buf[body + 8] << 8) | (buf[body + 9] << 16));
      return { w, h, kind: 'VP8X' };
    }
    if (fourcc === 'VP8L' && body + 5 <= buf.length && buf[body] === 0x2f) {
      const b0 = buf[body + 1];
      const b1 = buf[body + 2];
      const b2 = buf[body + 3];
      const b3 = buf[body + 4];
      const w = 1 + (((b1 & 0x3f) << 8) | b0);
      const h = 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      return { w, h, kind: 'VP8L' };
    }
    if (
      fourcc === 'VP8 ' &&
      body + 10 <= buf.length &&
      buf[body + 3] === 0x9d &&
      buf[body + 4] === 0x01 &&
      buf[body + 5] === 0x2a
    ) {
      const w = buf.readUInt16LE(body + 6) & 0x3fff;
      const h = buf.readUInt16LE(body + 8) & 0x3fff;
      return { w, h, kind: 'VP8' };
    }
    off = body + size + (size % 2);
  }
  return null;
}

function readWebp(file: string, label: string): { buf: Buffer; info: WebpInfo | null } | null {
  if (!fs.existsSync(file)) {
    check(false, `${label}: файл существует (${path.relative(ROOT, file)})`);
    return null;
  }
  const buf = fs.readFileSync(file);
  const magicOk =
    buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  check(magicOk, `${label}: заголовок RIFF....WEBP`);
  const info = webpInfo(buf);
  check(info !== null, `${label}: размеры канваса читаются из заголовка`);
  return { buf, info };
}

// --- манифест парсится ---
const manifestRaw = fs.readFileSync(MANIFEST_PATH);
let manifest: any;
try {
  manifest = JSON.parse(manifestRaw.toString('utf8'));
  check(true, 'host-манифест парсится как JSON');
} catch (e) {
  check(false, `host-манифест парсится как JSON: ${e}`);
  console.log(JSON.stringify({ ok: false, checks, failed: failures.length, failures }));
  process.exit(1);
}

// Копия в assets/art/motion — побайтная копия host-манифеста (export_sprites.py
// пишет оба файла одним содержимым). Побайтное равенство строже JSON-равенства
// и ловит любой дрейф форматирования между копиями.
const copyRaw = fs.readFileSync(MANIFEST_COPY_PATH);
check(manifestRaw.equals(copyRaw), 'копия assets/art/motion/sprites-manifest.json побайтно равна host-манифесту');

// --- палитра: ровно 10 цветов, id 1..10 по порядку, имя и hex из palette.json ---
const palette = JSON.parse(fs.readFileSync(PALETTE_PATH, 'utf8'));
const players: Array<{ id: number; name: string; hex: string }> = palette.players;
check(Array.isArray(manifest.colors) && manifest.colors.length === 10, 'ровно 10 цветов в манифесте');
check(players.length === 10, 'ровно 10 игроков в docs/art/palette.json');
for (let i = 0; i < Math.min(manifest.colors.length, players.length); i++) {
  const c = manifest.colors[i];
  const p = players[i];
  check(
    c.id === i + 1 && c.id === p.id && c.name === p.name && String(c.hex).toUpperCase() === p.hex.toUpperCase(),
    `цвет ${i + 1}: id/name/hex совпадают с палитрой (${c.name} ${c.hex} vs ${p.name} ${p.hex})`,
  );
}

// --- сетка и anchor ---
const cellW: number = manifest.cell.w;
const cellH: number = manifest.cell.h;
const cols: number = manifest.cols;
const rows: number = manifest.rows;
const atlasW = cols * cellW;
const atlasH = rows * cellH;
check(atlasW === 1536 && atlasH === 768, `сетка атласа cols*cell.w × rows*cell.h = 1536×768 (факт ${atlasW}×${atlasH})`);
check(manifest.anchor.x > 0 && manifest.anchor.x < 1, `anchor.x ∈ (0,1): ${manifest.anchor.x}`);
check(manifest.anchor.y > 0.9 && manifest.anchor.y < 1, `anchor.y ∈ (0.9,1): ${manifest.anchor.y}`);

// --- атласы: существование, магия, размер канваса, бюджеты ---
let atlasTotal = 0;
let atlasMax = 0;
for (const c of manifest.colors) {
  const label = `атлас ${c.file}`;
  const r = readWebp(path.join(HOST_SPRITES, c.file), label);
  if (!r) continue;
  atlasTotal += r.buf.length;
  atlasMax = Math.max(atlasMax, r.buf.length);
  check(r.buf.length <= ATLAS_BUDGET_BYTES, `${label}: ${r.buf.length} B ≤ ${ATLAS_BUDGET_BYTES} B`);
  check(
    r.info !== null && r.info.w === atlasW && r.info.h === atlasH,
    `${label}: канвас ${r.info?.w}×${r.info?.h} (${r.info?.kind}) = ${atlasW}×${atlasH}`,
  );
}
check(atlasTotal <= ATLAS_TOTAL_BUDGET_BYTES, `сумма атласов ${atlasTotal} B ≤ ${ATLAS_TOTAL_BUDGET_BYTES} B`);

// --- fx: splash и droplets ---
const splash = readWebp(path.join(HOST_SPRITES, manifest.fx.splash.file), `fx ${manifest.fx.splash.file}`);
if (splash) {
  check(splash.buf.length <= FX_SPLASH_BUDGET_BYTES, `fx-splash: ${splash.buf.length} B ≤ ${FX_SPLASH_BUDGET_BYTES} B`);
  const sw = manifest.fx.splash.cols * manifest.fx.splash.cell.w;
  const sh = manifest.fx.splash.rows * manifest.fx.splash.cell.h;
  check(
    splash.info !== null && splash.info.w === sw && splash.info.h === sh,
    `fx-splash: канвас ${splash.info?.w}×${splash.info?.h} = ${sw}×${sh}`,
  );
}
const droplets = readWebp(path.join(HOST_SPRITES, manifest.fx.droplets.file), `fx ${manifest.fx.droplets.file}`);
if (droplets) {
  check(
    droplets.info !== null && droplets.info.w === manifest.fx.droplets.w && droplets.info.h === manifest.fx.droplets.h,
    `fx-droplets: канвас ${droplets.info?.w}×${droplets.info?.h} = ${manifest.fx.droplets.w}×${manifest.fx.droplets.h}`,
  );
}

// --- телефон: idle-кадры 128×128, бюджет ---
const phonePattern: string = manifest.phone.idle.filePattern;
check(typeof manifest.frames[manifest.phone.idle.frame] === 'number', `phone.idle.frame "${manifest.phone.idle.frame}" есть в frames`);
let phoneMax = 0;
for (const c of manifest.colors) {
  const file = phonePattern.replace('{color}', c.name);
  const r = readWebp(path.join(PLAYER_SPRITES, file), `phone ${file}`);
  if (!r) continue;
  phoneMax = Math.max(phoneMax, r.buf.length);
  check(r.buf.length <= PHONE_BUDGET_BYTES, `phone ${file}: ${r.buf.length} B ≤ ${PHONE_BUDGET_BYTES} B`);
  check(
    r.info !== null && r.info.w === manifest.phone.idle.w && r.info.h === manifest.phone.idle.h,
    `phone ${file}: канвас ${r.info?.w}×${r.info?.h} = ${manifest.phone.idle.w}×${manifest.phone.idle.h}`,
  );
}

// --- анимации: обязательный набор, кадры, индексы, fps ---
const REQUIRED_ANIMS = [
  'idle',
  'walk',
  'joy',
  'push',
  'fall',
  'waterChest',
  'climb',
  'glassHold',
  'sip',
  'receiveSurprised',
  'receiveHappy',
  'fxSplash',
];
for (const name of REQUIRED_ANIMS) {
  check(manifest.anims[name] != null, `анимация ${name} присутствует`);
}
const fxByFile = new Map<string, { cols: number; rows: number }>();
for (const fx of Object.values(manifest.fx) as any[]) {
  if (fx.file && fx.cols && fx.rows) fxByFile.set(fx.file, fx);
}
for (const [name, anim] of Object.entries(manifest.anims) as Array<[string, any]>) {
  const frameCount = anim.frames.length;
  check(frameCount > 0, `anim ${name}: непустой список кадров`);
  if (anim.file) {
    // fx-анимация со своим файлом: кадры — числовые индексы в её сетке.
    const grid = fxByFile.get(anim.file);
    check(grid != null, `anim ${name}: файл ${anim.file} описан в fx с сеткой`);
    const cap = grid ? grid.cols * grid.rows : 0;
    for (const f of anim.frames) {
      check(Number.isInteger(f) && f >= 0 && f < cap, `anim ${name}: индекс кадра ${f} < ${cap}`);
    }
    check(fs.existsSync(path.join(HOST_SPRITES, anim.file)), `anim ${name}: файл ${anim.file} существует`);
  } else {
    for (const f of anim.frames) {
      const idx = manifest.frames[f];
      check(typeof idx === 'number', `anim ${name}: кадр "${f}" есть в frames`);
      check(Number.isInteger(idx) && idx >= 0 && idx < cols * rows, `anim ${name}: индекс "${f}"=${idx} < ${cols * rows}`);
    }
  }
  if (frameCount > 1) {
    check(typeof anim.fps === 'number' && anim.fps > 0, `anim ${name}: fps > 0 для ${frameCount} кадров (${anim.fps})`);
  }
}
const codeFx = manifest.anims.push?.codeFx;
check(
  codeFx != null &&
    typeof codeFx.shiftX === 'number' &&
    typeof codeFx.squashY === 'number' &&
    typeof codeFx.durationMs === 'number',
  'push.codeFx содержит shiftX, squashY, durationMs',
);

// --- итог: последняя строка — JSON, exit 1 при провале ---
const ok = failures.length === 0;
console.log(
  JSON.stringify({
    ok,
    checks,
    failed: failures.length,
    failures,
    atlasTotalBytes: atlasTotal,
    atlasMaxBytes: atlasMax,
    phoneMaxBytes: phoneMax,
    fxSplashBytes: splash?.buf.length ?? null,
  }),
);
process.exit(ok ? 0 : 1);
