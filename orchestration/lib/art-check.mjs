#!/usr/bin/env node
// Локальные детерминированные проверки креативного отдела (без сети, без API генерации).
//   node orchestration/lib/art-check.mjs lint        — брифы, манифесты генерации, SVG
//   node orchestration/lib/art-check.mjs contrast    — контраст текста + дальтонизм (docs/art/palette.json)
//   node orchestration/lib/art-check.mjs vectorize   — docs/art/vector/manifest.json → vtracer → assets/art/svg
// Воркеры вызывают через `node orchestration/lib/check.mjs art:lint|art:contrast|art:vectorize`.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ART_ENUM = { kind: ['avatar', 'pot', 'icon', 'background', 'scene', 'prop', 'logo', 'effect'], aspect: ['1:1', '4:3', '3:4', '16:9', '9:16'] };
const MODELS = ['recraft-v3', 'flux-kontext', 'ideogram', 'flux-lora', 'birefnet', 'esrgan'];
const NEG = /(\bno\b|\bnot\b|\bzero\b|\bwithout\b|\bnever\b|\bavoid\b)[^.;\n]{0,40}$/i;

export const loadPalette = (root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, 'docs/art/palette.json'), 'utf8'));

// ---------- цвет ----------
const hexRgb = (h) => {
  h = h.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const unlin = (c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
export function luminance(hex) { const [r, g, b] = hexRgb(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
export function contrastRatio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
// Machado et al. 2009, severity 1.0, линейный RGB
const CB = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};
export function simulate(hex, mode) {
  const v = hexRgb(hex).map(lin);
  const M = CB[mode];
  return M.map((row) => Math.min(255, Math.max(0, unlin(Math.min(1, Math.max(0, row[0] * v[0] + row[1] * v[1] + row[2] * v[2]))))));
}
function lab([r, g, b]) {
  const [R, G, B] = [r, g, b].map(lin);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
export const deltaE = (a, b) => { const [p, q] = [lab(a), lab(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

export function themeColors(pal) {
  const out = [];
  for (const t of Object.values(pal.themes ?? {})) {
    for (const k of ['surface', 'panel', 'text', 'textMuted', 'outline', 'rim', 'shadow']) if (t[k]) out.push(t[k]);
    out.push(...(t.bands ?? []), ...(t.sky?.stops ?? []).map((x) => x.color), ...Object.values(t.accents ?? {}));
  }
  return out;
}

export function checkContrast(pal) {
  const errors = [], warnings = [], info = [];
  for (const p of pal.textPairs) {
    const r = contrastRatio(p.fg, p.bg);
    info.push(`${p.fg} on ${p.bg}: ${r.toFixed(1)}:1 (min ${p.min}${p.large ? ', large only' : ''}) — ${p.use}`);
    if (r + 1e-9 < p.min) errors.push(`contrast ${p.fg} on ${p.bg} = ${r.toFixed(2)} < ${p.min} (${p.use})`);
  }
  for (const p of pal.forbiddenTextPairs ?? []) {
    const r = contrastRatio(p.fg, p.bg);
    if (r >= 4.5) errors.push(`forbiddenTextPairs entry is actually readable (${r.toFixed(2)}): ${p.fg} on ${p.bg}; remove it from forbidden list`);
  }
  // Темы (время суток): palette.themes.{sunset,dusk,night,day}. Каждая тема со своими парами текста и UI-контрастами.
  const themeIds = Object.keys(pal.themes ?? {});
  for (const id of themeIds) {
    const t = pal.themes[id];
    const hexRe = /^#[0-9A-Fa-f]{6}$/;
    for (const k of ['surface', 'panel', 'text', 'outline', 'shadow']) if (!hexRe.test(t[k] ?? '')) errors.push(`theme ${id}: ${k} must be #RRGGBB`);
    if (t.rim != null && !hexRe.test(t.rim)) errors.push(`theme ${id}: rim must be #RRGGBB or null`);
    // v3.1: градиент разрешён ТОЛЬКО для неба (sky.stops); всё остальное — плоские цвета. Чёрная обводка без кремового rim.
    if (t.rim != null) errors.push(`theme ${id}: rim is rejected by the owner (black outline only); remove it`);
    const hasSky = t.sky && Array.isArray(t.sky.stops);
    if (hasSky) {
      const st = t.sky.stops;
      if (st.length < 3 || st.length > 8 || !st.every((x) => hexRe.test(x.color ?? '') && typeof x.at === 'number' && x.at >= 0 && x.at <= 100)) errors.push(`theme ${id}: sky.stops must be 3..8 {at:0..100,color:#RRGGBB}`);
      else {
        for (let i = 1; i < st.length; i++) if (st[i].at <= st[i - 1].at) errors.push(`theme ${id}: sky.stops must have strictly increasing "at"`);
        if (st[0].at !== 0 || st[st.length - 1].at !== 100) errors.push(`theme ${id}: sky.stops must start at 0 and end at 100`);
      }
    }
    if (!hasSky && (!Array.isArray(t.bands) || t.bands.length < 3 || t.bands.length > 6 || !t.bands.every((b) => hexRe.test(b)))) errors.push(`theme ${id}: need sky.stops (gradient, sky only) or bands (3..6 solid steps)`);
    else if (!hasSky) for (let i = 1; i < t.bands.length; i++) if (t.bands[i].toUpperCase() === t.bands[i - 1].toUpperCase()) errors.push(`theme ${id}: adjacent bands ${i - 1}/${i} are identical`);
    if (!Array.isArray(t.textPairs) || !t.textPairs.length) errors.push(`theme ${id}: textPairs required`);
    for (const p of t.textPairs ?? []) {
      const r = contrastRatio(p.fg, p.bg);
      info.push(`[${id}] ${p.fg} on ${p.bg}: ${r.toFixed(1)}:1 (min ${p.min}${p.large ? ', large only' : ''}) — ${p.use}`);
      if (r + 1e-9 < p.min) errors.push(`theme ${id}: contrast ${p.fg} on ${p.bg} = ${r.toFixed(2)} < ${p.min} (${p.use})`);
      if (p.min < 4.5) errors.push(`theme ${id}: text pair min must be >= 4.5 (${p.fg} on ${p.bg})`);
    }
    for (const p of t.uiPairs ?? []) {
      const r = contrastRatio(p.a, p.b);
      info.push(`[${id}] ui ${p.a} vs ${p.b}: ${r.toFixed(1)}:1 (min ${p.min}) — ${p.use}`);
      if (r + 1e-9 < p.min) errors.push(`theme ${id}: ui contrast ${p.a} vs ${p.b} = ${r.toFixed(2)} < ${p.min} (${p.use})`);
    }
    for (const need of ['outline-vs-fill', 'fill-vs-surface']) {
      const hit = (t.uiPairs ?? []).filter((p) => (p.use ?? '').includes(need));
      if (!hit.length) errors.push(`theme ${id}: uiPairs must include a "${need}" pair (black outline on bright fills; bright fills against the dark surface)`);
      else if (hit.some((p) => p.min < 3)) errors.push(`theme ${id}: "${need}" pair min must be >= 3`);
    }
    for (const pl of pal.players) {
      const r = contrastRatio(pl.hex, t.surface);
      if (r < 3) warnings.push(`theme ${id}: player ${pl.name} ${pl.hex} vs surface ${t.surface} = ${r.toFixed(1)}:1 < 3 (needs rim/outline)`);
    }
  }
  const shapes = pal.players.map((p) => p.shape);
  if (new Set(shapes).size !== shapes.length) errors.push('player shapes are not unique');
  if (pal.players.length !== 8) errors.push(`expected 8 player colors, got ${pal.players.length}`);
  const cb = pal.colorblind;
  for (const mode of ['normal', ...cb.modes]) {
    for (let i = 0; i < pal.players.length; i++) for (let j = i + 1; j < pal.players.length; j++) {
      const a = pal.players[i], b = pal.players[j];
      const ca = mode === 'normal' ? hexRgb(a.hex) : simulate(a.hex, mode), cb2 = mode === 'normal' ? hexRgb(b.hex) : simulate(b.hex, mode);
      const d = deltaE(ca, cb2);
      if (d < cb.minDeltaE) {
        const msg = `${mode}: ${a.name}/${b.name} ΔE=${d.toFixed(1)} < ${cb.minDeltaE}`;
        if (cb.requireUniqueShape && a.shape !== b.shape) warnings.push(`${msg} (ok: разные формы ${a.shape}/${b.shape})`);
        else errors.push(`${msg} and same shape`);
      }
    }
  }
  return { errors, warnings, info };
}

// ---------- брифы ----------
const REQUIRED_PHRASES = [[/thick[^.]{0,40}outline|outline[^.]{0,40}thick/i, 'thick black outline'], [/hard[^.]{0,60}shadow/i, 'hard shadow'], [/(zero|no)\s+blur/i, '"no blur" / "ZERO blur"'], [/no gradient/i, '"no gradients"'], [/no text/i, '"no text"']];
const BAD_WORDS = [/gradient/gi, /soft shadow/gi, /blurry/gi, /\bglow/gi, /watercolo/gi, /airbrush/gi, /photoreal/gi, /\b3d\b/gi, /bokeh/gi, /\bblur\b/gi];
export function lintBrief(brief, file = 'brief') {
  const errors = [];
  const e = (m) => errors.push(`${file}: ${m}`);
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(brief.batch ?? '')) e('batch must be kebab-case');
  if (!Array.isArray(brief.items) || !brief.items.length) return [...errors, `${file}: items[] required`];
  if (brief.items.length > 12) e('more than 12 items per batch (budget)');
  const ids = new Set();
  for (const [i, it] of brief.items.entries()) {
    const at = `items[${i}]`;
    if (!/^[a-z0-9][a-z0-9-]{1,50}$/.test(it.id ?? '')) e(`${at}.id must be kebab-case`);
    if (ids.has(it.id)) e(`${at}.id duplicate`);
    ids.add(it.id);
    if (!ART_ENUM.kind.includes(it.kind)) e(`${at}.kind must be one of ${ART_ENUM.kind.join('|')}`);
    if (!ART_ENUM.aspect.includes(it.aspect_ratio)) e(`${at}.aspect_ratio must be one of ${ART_ENUM.aspect.join('|')}`);
    if (!Number.isInteger(it.count) || it.count < 1 || it.count > 8) e(`${at}.count must be 1..8`);
    if (!MODELS.includes(it.model_hint)) e(`${at}.model_hint must be one of ${MODELS.join('|')}`);
    if (typeof it.prompt !== 'string' || it.prompt.length < 80) { e(`${at}.prompt too short`); continue; }
    const sky = it.sky_gradient === true;
    if (sky && !['background', 'scene'].includes(it.kind)) e(`${at}.sky_gradient is allowed only for kind background|scene`);
    if (sky && !/no gradients?\s+(except|outside|apart from|other than)[^.]{0,24}sky/i.test(it.prompt)) e(`${at}.prompt must say "no gradients except the sky" when sky_gradient is true`);
    for (const [re, label] of REQUIRED_PHRASES) if (!(sky && label === '"no gradients"') && !re.test(it.prompt)) e(`${at}.prompt must contain ${label}`);
    for (const re of BAD_WORDS) {
      for (const m of it.prompt.matchAll(re)) {
        if (sky && /gradient/i.test(m[0])) {
          const a = Math.max(it.prompt.lastIndexOf('.', m.index), it.prompt.lastIndexOf(';', m.index)) + 1;
          const bs = [it.prompt.indexOf('.', m.index), it.prompt.indexOf(';', m.index)].filter((x) => x >= 0);
          if (/sky/i.test(it.prompt.slice(a, bs.length ? Math.min(...bs) : undefined))) continue; // та же фраза упоминает небо
        }
        if (!NEG.test(it.prompt.slice(Math.max(0, m.index - 45), m.index))) e(`${at}.prompt mentions "${m[0]}" without negation (style bible: no gradients/soft shadows/glow/3D)`);
      }
    }
    if (/gumroad/i.test(it.prompt) && !/no gumroad/i.test(it.prompt)) e(`${at}.prompt names Gumroad (style reference only; do not request its logo/assets)`);
    for (const r of it.refs ?? []) if (!/^assets\/art\/(approved|trial-v2)\/[\w./-]+$/.test(r) || r.includes('..')) e(`${at}.refs "${r}" must be under assets/art/approved|trial-v2`);
  }
  return errors;
}

// ---------- манифест генерации (пишет оркестратор) ----------
export function lintManifest(m, file, root = ROOT) {
  const errors = [];
  const e = (x) => errors.push(`${file}: ${x}`);
  if (!Array.isArray(m.entries)) return [`${file}: entries[] required`];
  for (const [i, en] of m.entries.entries()) {
    const at = `entries[${i}]`;
    for (const k of ['file', 'brief', 'item', 'model', 'prompt', 'created_at', 'status']) if (!en[k]) e(`${at}.${k} required`);
    if (typeof en.cost_usd !== 'number' || en.cost_usd < 0) e(`${at}.cost_usd must be a number >= 0`);
    if (!('seed' in en)) e(`${at}.seed required (null if the model gives none)`);
    if (!['raw', 'accepted', 'rejected'].includes(en.status)) e(`${at}.status must be raw|accepted|rejected`);
    if (en.file && !fs.existsSync(path.join(path.dirname(path.join(root, file)), en.file))) e(`${at}.file not found: ${en.file}`);
    if (en.status === 'accepted') {
      if (!en.approved || !fs.existsSync(path.join(root, en.approved))) e(`${at} accepted but approved path missing: ${en.approved}`);
      if (!en.review || !fs.existsSync(path.join(root, en.review))) e(`${at} accepted but review record missing: ${en.review}`);
    }
  }
  return errors;
}

// ---------- SVG ----------
export function lintSvg(svg, file, pal) {
  const errors = [];
  const e = (x) => errors.push(`${file}: ${x}`);
  if (Buffer.byteLength(svg) > pal.svg.maxFileKB * 1024) e(`larger than ${pal.svg.maxFileKB}KB`);
  for (const t of pal.svg.forbiddenTags) if (!/Gradient$/.test(t) && new RegExp(`<${t}[\\s>/]`, 'i').test(svg)) e(`forbidden tag <${t}> (flat solid colors only)`);
  // градиенты — только для неба: id должен начинаться с "sky", заливки url(#...) только на такие id
  for (const m of svg.matchAll(/<(?:linear|radial)Gradient\b([^>]*)>/gi)) { const id = /\bid="([^"]*)"/.exec(m[1])?.[1] ?? ''; if (!/^sky[\w-]*$/i.test(id)) e(`gradient "${id}" is not a sky gradient (gradients are allowed only with id starting "sky")`); }
  for (const m of svg.matchAll(/url\(#([^)]+)\)/g)) if (!/^sky[\w-]*$/i.test(m[1])) e(`url(#${m[1]}) reference is not a sky gradient`);
  if (/\sstyle="[^"]*(blur|drop-shadow|gradient)/i.test(svg) || /\sfilter=/i.test(svg)) e('filter/blur/shadow style is forbidden');
  if (/\s(?:fill-|stroke-)?opacity="(?!1")/i.test(svg)) e('opacity < 1 is forbidden (solid colors only)');
  const allowed = new Set([pal.paper, pal.surface, pal.ink, pal.ink2, ...Object.values(pal.semantic), ...pal.players.map((p) => p.hex), ...pal.svg.extraAllowedColors, ...themeColors(pal)].map((c) => c.toUpperCase()));
  const bad = new Set();
  for (const m of svg.matchAll(/(?:fill|stroke|stop-color)="(#[0-9a-fA-F]{3,6})"/g)) {
    let c = m[1].toUpperCase();
    if (c.length === 4) c = '#' + [...c.slice(1)].map((x) => x + x).join('');
    if (!allowed.has(c)) bad.add(c);
  }
  if (bad.size) e(`colors outside palette: ${[...bad].slice(0, 8).join(', ')}`);
  if (!/#000000|#000"|"black"/i.test(svg)) e('no ink-black (#000000) shapes: outline is mandatory');
  return errors;
}

// ---------- UI mockups (html/css) ----------
// Градиент — только небо (селектор или переменная с "sky"); без blur/filter/размытых теней/opacity<1; rim отвергнут (t53u).
export function lintUiCss(text, file) {
  const errs = [];
  const e = (m) => errs.push(`${file}: ${m}`);
  let sel = '';
  text.split('\n').forEach((line, i) => {
    const at = `line ${i + 1}`;
    if (/[{]/.test(line)) sel = line.split('{')[0];
    if (/(linear|radial|conic)-gradient\s*\(/i.test(line) && !(/sky/i.test(sel) || /--sky/i.test(line) || /\.sky|sky-/i.test(line))) e(`${at}: gradient outside the sky (only .sky / --sky-gradient may use gradients)`);
    if (/\bblur\s*\(|\bfilter\s*:|backdrop-filter/i.test(line)) e(`${at}: blur/filter is forbidden`);
    const sh = /box-shadow\s*:\s*(?:inset\s+)?(-?[\d.]+)(?:px|rem)?\s+(-?[\d.]+)(?:px|rem)?\s+([\d.]+)(?:px|rem)\b/i.exec(line);
    if (sh && parseFloat(sh[3]) !== 0) e(`${at}: box-shadow with blur radius ${sh[3]} is forbidden (hard offset only)`);
    if (/\bopacity\s*:\s*(0?\.\d+|0)\s*[;}]/i.test(line)) e(`${at}: opacity < 1 is forbidden`);
    if (/\brim\b/i.test(line) && !/отверг/i.test(line)) e(`${at}: "rim" is rejected by the owner (t53u): black outline only`);
  });
  return errs;
}

function walk(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, ext, out); else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');

function runLint() {
  const pal = loadPalette();
  const errors = [];
  let n = 0;
  for (const f of walk(path.join(ROOT, 'docs/art/briefs'), '.json')) { n++; try { errors.push(...lintBrief(JSON.parse(fs.readFileSync(f, 'utf8')), rel(f))); } catch (x) { errors.push(`${rel(f)}: ${x.message}`); } }
  for (const f of walk(path.join(ROOT, 'assets/art/raw'), 'manifest.json')) { n++; try { errors.push(...lintManifest(JSON.parse(fs.readFileSync(f, 'utf8')), rel(f))); } catch (x) { errors.push(`${rel(f)}: ${x.message}`); } }
  for (const f of walk(path.join(ROOT, 'assets/art/svg'), '.svg')) { n++; errors.push(...lintSvg(fs.readFileSync(f, 'utf8'), rel(f), pal)); }
  for (const ext of ['.html', '.css']) for (const f of walk(path.join(ROOT, 'docs/art/ui/mockups'), ext)) { n++; errors.push(...lintUiCss(fs.readFileSync(f, 'utf8'), rel(f))); }
  console.log(`art:lint scanned ${n} files`);
  return errors;
}

function runContrast() {
  const r = checkContrast(loadPalette());
  for (const l of r.info) console.log('  ' + l);
  for (const w of r.warnings) console.log('WARN ' + w);
  return r.errors;
}

const SAFE_SRC = /^assets\/art\/approved\/[\w./-]+\.(png|jpg|jpeg)$/;
const SAFE_DST = /^assets\/art\/svg\/[\w./-]+\.svg$/;
function runVectorize() {
  const mf = path.join(ROOT, 'docs/art/vector/manifest.json');
  if (!fs.existsSync(mf)) { console.log('art:vectorize: docs/art/vector/manifest.json absent — nothing to do'); return []; }
  const errors = [];
  const { entries = [] } = JSON.parse(fs.readFileSync(mf, 'utf8'));
  const py = process.env.ART_PYTHON || (fs.existsSync('/workspace/gro8/art-venv/bin/python') ? '/workspace/gro8/art-venv/bin/python' : 'python3');
  for (const en of entries) {
    if (!SAFE_SRC.test(en.src ?? '') || en.src.includes('..') || !SAFE_DST.test(en.dst ?? '') || en.dst.includes('..')) { errors.push(`bad paths in manifest entry: ${JSON.stringify(en)}`); continue; }
    if (!['character', 'icon', 'background'].includes(en.preset)) { errors.push(`bad preset for ${en.src}`); continue; }
    if (!fs.existsSync(path.join(ROOT, en.src))) { errors.push(`source not found (not approved yet?): ${en.src}`); continue; }
    fs.mkdirSync(path.dirname(path.join(ROOT, en.dst)), { recursive: true });
    const r = spawnSync(py, [path.join(ROOT, 'orchestration/lib/art-vectorize.py'), path.join(ROOT, en.src), path.join(ROOT, en.dst), en.preset, path.join(ROOT, 'docs/art/palette.json')], { encoding: 'utf8', timeout: 120_000 });
    console.log((r.stdout || '').trim() || (r.stderr || '').trim());
    if (r.status !== 0) errors.push(`vectorize failed (${r.status}) for ${en.src}: ${(r.stderr || '').trim().slice(0, 300)}`);
  }
  return errors.concat(runLint());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  const fn = { lint: runLint, contrast: runContrast, vectorize: runVectorize }[mode];
  if (!fn) { console.error('usage: art-check.mjs <lint|contrast|vectorize>'); process.exit(2); }
  const errors = fn();
  for (const x of errors) console.log(`ART_FAIL: ${x}`);
  console.log(errors.length ? `art:${mode} FAIL (${errors.length})` : `art:${mode} PASS`);
  process.exit(errors.length ? 1 : 0);
}
