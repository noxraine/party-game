#!/usr/bin/env python3
"""Детерминированный экспорт flipbook-атласов куба-персонажа (задача sprites-export-v1).

usage: python3 assets/art/motion/tools/export_sprites.py

Читает assets/art/raw/anim-v1/sprites/*.png и fx/*.png (ничего там не меняет),
перекрашивает тело в 10 цветов игроков модулем raw/anim-v1/tools/recolor.py
(маска и базовый цвет — по каждому кадру отдельно) и собирает:
  client-host/src/motion/sprites/cube-<color>.webp   6x3 ячейки 256x256 (17 кадров)
  client-host/src/motion/sprites/fx-splash.webp      4 ячейки 256x256 в ряд
  client-host/src/motion/sprites/fx-droplets.webp    256x128
  client-player/src/motion/sprites/cube-<color>-idle.webp  128x128 (idle-1)
  client-host/src/motion/sprites/manifest.json (+ копия assets/art/motion/sprites-manifest.json)
  assets/art/motion/sprites-export-report.json

Повторный запуск даёт те же байты: кодирование WebP детерминировано, отчёт без
timestamps, файлы перезаписываются только при отличии байтов (отчёт фиксирует
identical_to_previous для каждого файла).
"""
import importlib.util
import io
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # не трогаем __pycache__ внутри assets/art/raw/**

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[4]
RAW = ROOT / 'assets/art/raw/anim-v1'
HOST_OUT = ROOT / 'client-host/src/motion/sprites'
PLAYER_OUT = ROOT / 'client-player/src/motion/sprites'
REPORT = ROOT / 'assets/art/motion/sprites-export-report.json'
MANIFEST_COPY = ROOT / 'assets/art/motion/sprites-manifest.json'

CROP = (32, 32, 736, 736)  # 704x704 из 768x768, базовая линия ног y=720
CELL = 256
COLS = 6
ROWS = 3
ANCHOR = {'x': 0.5, 'y': round((720 - 32) / 704, 4)}  # 0.9773
QUALITY = 82
FALLBACK_QUALITY = 76
ALPHA_QUALITY = 90
METHOD = 6
ATLAS_BUDGET = 260 * 1024
ATLAS_TOTAL_BUDGET = int(2.6 * 1024 * 1024)
PHONE_BUDGET = 12 * 1024

# Фиксированный порядок кадров = индекс ячейки в атласе (строка-major, 6 колонок).
FRAMES = [
    'idle-1', 'idle-2',
    'walk-1', 'walk-2', 'walk-3', 'walk-4',
    'joy', 'push',
    'fall-1', 'fall-2',
    'water-chest',
    'climb-1', 'climb-2',
    'glass-hold', 'sip',
    'receive-surprised', 'receive-happy',
]

ANIMS = {
    'idle': {'frames': ['idle-1', 'idle-2'], 'fps': 2, 'loop': True},
    'walk': {'frames': ['walk-1', 'walk-2', 'walk-3', 'walk-4'], 'fps': 8, 'loop': True},
    'joy': {'frames': ['joy'], 'fps': 0, 'loop': False, 'hold': True},
    'push': {'frames': ['push'], 'fps': 0, 'loop': False, 'hold': True,
             'codeFx': {'shiftX': 0.12, 'squashY': 0.92, 'durationMs': 220}},
    'fall': {'frames': ['fall-1', 'fall-2'], 'fps': 6, 'loop': False},
    'waterChest': {'frames': ['water-chest'], 'fps': 0, 'loop': False, 'hold': True},
    'climb': {'frames': ['climb-1', 'climb-2'], 'fps': 4, 'loop': True},
    'glassHold': {'frames': ['glass-hold'], 'fps': 0, 'loop': False, 'hold': True},
    'sip': {'frames': ['sip'], 'fps': 0, 'loop': False, 'hold': True},
    'receiveSurprised': {'frames': ['receive-surprised'], 'fps': 0, 'loop': False, 'hold': True},
    'receiveHappy': {'frames': ['receive-happy'], 'fps': 0, 'loop': False, 'hold': True},
    'fxSplash': {'file': 'fx-splash.webp', 'frames': [0, 1, 2, 3], 'fps': 12, 'loop': False},
}


def load_recolor():
    spec = importlib.util.spec_from_file_location('anim_v1_recolor', RAW / 'tools/recolor.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def encode_webp(im, quality):
    buf = io.BytesIO()
    im.save(buf, format='WEBP', quality=quality, method=METHOD, alpha_quality=ALPHA_QUALITY)
    return buf.getvalue()


def write_if_changed(path, data):
    """Пишет только при отличии байтов; возвращает описание для отчёта."""
    prev = path.read_bytes() if path.exists() else None
    identical = None if prev is None else prev == data
    if prev != data:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return {'path': str(path.relative_to(ROOT)), 'bytes': len(data),
            'identical_to_previous': identical}


def cell_from(rgba):
    return Image.fromarray(rgba).crop(CROP).resize((CELL, CELL), Image.Resampling.LANCZOS)


def main():
    rc = load_recolor()
    players = list(rc.PLAYERS)
    assert len(players) == 10, 'ожидалось 10 цветов игроков'
    errors = []
    files = []
    recolor_checks = {}

    # --- кадры: маска и базовый цвет считаются ПО КАЖДОМУ КАДРУ отдельно ---
    cells = {name: [] for name, _ in players}  # color -> [PIL cell]
    idle_full = {}  # color -> recolored full-res idle-1 (для телефона)
    for frame in FRAMES:
        src = RAW / 'sprites' / f'{frame}.png'
        rgba = np.asarray(Image.open(src).convert('RGBA'))
        if rgba.shape != (768, 768, 4):
            errors.append(f'{frame}: ожидался 768x768 RGBA, получен {rgba.shape}')
            continue
        mask = rc.body_mask(rgba)
        base = rc.base_color(rgba, mask)
        dark = (rgba[..., :3].max(2) < 70) & (rgba[..., 3] > 0)
        checks = {}
        for name, hx in players:
            out = rc.recolor(rgba, mask, base, hx)
            checks[name] = {
                'alpha_identical': bool((out[..., 3] == rgba[..., 3]).all()),
                'pixels_outside_mask_identical': bool((out[~mask] == rgba[~mask]).all()),
                'outline_and_eyes_identical': bool((out[dark] == rgba[dark]).all()),
            }
            if not all(checks[name].values()):
                errors.append(f'{frame}/{name}: перекраска изменила альфу/пиксели вне маски')
            cells[name].append(cell_from(out))
            if frame == 'idle-1':
                idle_full[name] = out
        recolor_checks[frame] = {'base_rgb': [int(x) for x in base],
                                 'mask_px': int(mask.sum()), 'variants': checks}

    # --- атласы по цветам (6x3, последняя ячейка прозрачная) ---
    atlas_total = 0
    for name, _ in players:
        atlas = Image.new('RGBA', (COLS * CELL, ROWS * CELL), (0, 0, 0, 0))
        for i, cell in enumerate(cells[name]):
            atlas.paste(cell, ((i % COLS) * CELL, (i // COLS) * CELL))
        quality = QUALITY
        data = encode_webp(atlas, quality)
        if len(data) > ATLAS_BUDGET:
            quality = FALLBACK_QUALITY
            data = encode_webp(atlas, quality)
        if len(data) > ATLAS_BUDGET:
            errors.append(f'cube-{name}.webp: {len(data)} B > бюджета {ATLAS_BUDGET} B даже при q{FALLBACK_QUALITY}')
        if atlas.size != (1536, 768):
            errors.append(f'cube-{name}.webp: неверный размер атласа {atlas.size}')
        atlas_total += len(data)
        files.append({**write_if_changed(HOST_OUT / f'cube-{name}.webp', data),
                      'kind': 'cube-atlas', 'w': atlas.size[0], 'h': atlas.size[1],
                      'quality': quality, 'budget_bytes': ATLAS_BUDGET})
    if atlas_total > ATLAS_TOTAL_BUDGET:
        errors.append(f'суммарный бюджет атласов превышен: {atlas_total} B > {ATLAS_TOTAL_BUDGET} B')

    # --- FX без перекраски ---
    splash = Image.new('RGBA', (4 * CELL, CELL), (0, 0, 0, 0))
    for i in range(4):
        im = Image.open(RAW / 'fx' / f'splash-{i + 1}.png').convert('RGBA')
        if im.size != (512, 512):
            errors.append(f'splash-{i + 1}: ожидался 512x512, получен {im.size}')
        splash.paste(im.resize((CELL, CELL), Image.Resampling.LANCZOS), (i * CELL, 0))
    data = encode_webp(splash, QUALITY)
    files.append({**write_if_changed(HOST_OUT / 'fx-splash.webp', data),
                  'kind': 'fx', 'w': splash.size[0], 'h': splash.size[1], 'quality': QUALITY})

    droplets = Image.open(RAW / 'fx/droplets-sheet.png').convert('RGBA')
    if droplets.size != (512, 256):
        errors.append(f'droplets-sheet: ожидался 512x256, получен {droplets.size}')
    droplets = droplets.resize((256, 128), Image.Resampling.LANCZOS)
    data = encode_webp(droplets, QUALITY)
    files.append({**write_if_changed(HOST_OUT / 'fx-droplets.webp', data),
                  'kind': 'fx', 'w': 256, 'h': 128, 'quality': QUALITY})

    # --- телефонный набор: idle-1, 128x128, тот же кроп ---
    for name, _ in players:
        im = Image.fromarray(idle_full[name]).crop(CROP).resize((128, 128), Image.Resampling.LANCZOS)
        quality = QUALITY
        data = encode_webp(im, quality)
        if len(data) > PHONE_BUDGET:
            quality = FALLBACK_QUALITY
            data = encode_webp(im, quality)
        if len(data) > PHONE_BUDGET:
            errors.append(f'cube-{name}-idle.webp: {len(data)} B > бюджета {PHONE_BUDGET} B')
        files.append({**write_if_changed(PLAYER_OUT / f'cube-{name}-idle.webp', data),
                      'kind': 'phone-idle', 'w': 128, 'h': 128,
                      'quality': quality, 'budget_bytes': PHONE_BUDGET})

    # --- манифест ---
    manifest = {
        'version': 1,
        'source': 'assets/art/raw/anim-v1 (кадры статуса raw, приёмка оркестратором)',
        'cell': {'w': CELL, 'h': CELL},
        'cols': COLS,
        'rows': ROWS,
        'anchor': ANCHOR,
        'facing': {'source': 'right', 'mirror': 'scaleX(-1)'},
        'colors': [{'id': i + 1, 'name': name, 'hex': hx, 'file': f'cube-{name}.webp'}
                   for i, (name, hx) in enumerate(players)],
        'frames': {frame: i for i, frame in enumerate(FRAMES)},
        'anims': ANIMS,
        'fx': {
            'splash': {'file': 'fx-splash.webp', 'cell': {'w': CELL, 'h': CELL}, 'cols': 4, 'rows': 1},
            'droplets': {'file': 'fx-droplets.webp', 'w': 256, 'h': 128},
        },
        'phone': {'idle': {'filePattern': 'cube-{color}-idle.webp', 'frame': 'idle-1', 'w': 128, 'h': 128}},
    }
    manifest_bytes = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode('utf-8')
    files.append(write_if_changed(HOST_OUT / 'manifest.json', manifest_bytes))
    files.append(write_if_changed(MANIFEST_COPY, manifest_bytes))

    # --- самопроверки структуры ---
    if len(FRAMES) != 17 or len(set(FRAMES)) != 17:
        errors.append('ожидалось 17 уникальных кадров')
    cube_anims = [k for k in ANIMS if k != 'fxSplash']
    if len(cube_anims) != 11:
        errors.append(f'ожидалось 11 анимаций куба + fxSplash, получено {len(cube_anims)}')
    for key, anim in ANIMS.items():
        if key == 'fxSplash':
            continue
        for f in anim['frames']:
            if f not in FRAMES:
                errors.append(f'anims.{key}: неизвестный кадр {f}')
    if ANCHOR != {'x': 0.5, 'y': 0.9773}:
        errors.append(f'якорь ног отличается от 0.5/0.9773: {ANCHOR}')

    report = {
        'script': 'assets/art/motion/tools/export_sprites.py',
        'params': {'crop': list(CROP), 'cell': CELL, 'cols': COLS, 'rows': ROWS,
                   'quality': QUALITY, 'fallback_quality': FALLBACK_QUALITY,
                   'alpha_quality': ALPHA_QUALITY, 'method': METHOD,
                   'atlas_budget_bytes': ATLAS_BUDGET,
                   'atlas_total_budget_bytes': ATLAS_TOTAL_BUDGET,
                   'phone_budget_bytes': PHONE_BUDGET},
        'anchor': ANCHOR,
        'frame_order': FRAMES,
        'files': files,
        'atlas_total_bytes': atlas_total,
        'recolor_checks': recolor_checks,
        'errors': errors,
        'ok': not errors,
    }
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    for e in errors:
        print('FAIL:', e)
    print(f'export_sprites: {len(files)} файлов, атласы суммарно {atlas_total} B, '
          f'{"OK" if not errors else "FAIL"}; отчёт: {REPORT.relative_to(ROOT)}')
    return 1 if errors else 0


if __name__ == '__main__':
    sys.exit(main())
