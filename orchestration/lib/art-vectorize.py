#!/usr/bin/env python3
"""Локальная векторизация одобренной растровой картинки в плоский SVG (vtracer).
Вызывается из art-check.mjs (mode vectorize); воркеры сами python не запускают.
usage: art-vectorize.py <src> <dst> <preset> <palette.json>
После трассировки: цвета заливок притягиваются к ближайшему цвету палитры
(если дальше colorSnapMaxDistance — остаются как есть, lint их отклонит), opacity убирается.
"""
import json, re, sys

PRESETS = {
    "character": dict(filter_speckle=6, color_precision=5, layer_difference=28, corner_threshold=60, length_threshold=4.0, splice_threshold=45),
    "icon": dict(filter_speckle=4, color_precision=4, layer_difference=24, corner_threshold=70, length_threshold=3.5, splice_threshold=45),
    "background": dict(filter_speckle=10, color_precision=4, layer_difference=32, corner_threshold=60, length_threshold=5.0, splice_threshold=45),
}


def hex_rgb(h):
    h = h.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def main():
    src, dst, preset, pal_path = sys.argv[1:5]
    try:
        import vtracer
    except ImportError:
        print("TOOLING_MISSING: python module vtracer (create venv: python3 -m venv /workspace/gro8/art-venv && /workspace/gro8/art-venv/bin/pip install vtracer)", file=sys.stderr)
        return 3
    p = PRESETS.get(preset)
    if not p:
        print(f"unknown preset {preset}", file=sys.stderr)
        return 2
    # vtracer >= 0.7: Config(...).convert_file(); старый API (convert_image_to_svg_py) — запасной
    if hasattr(vtracer, "Config"):
        vtracer.Config(clustering="color-cluster", hierarchical="stacked", mode="spline", path_precision=2, **p).convert_file(src, dst)
    else:
        vtracer.convert_image_to_svg_py(src, dst, colormode="color", hierarchical="stacked", mode="spline", path_precision=2, **p)
    pal = json.load(open(pal_path, encoding="utf-8"))
    allowed = {pal["paper"], pal["surface"], pal["ink"], pal["ink2"]}
    allowed |= set(pal["semantic"].values())
    allowed |= {x["hex"] for x in pal["players"]}
    allowed |= set(pal["svg"].get("extraAllowedColors", []))
    for t in (pal.get("themes") or {}).values():
        for k in ("surface", "panel", "text", "textMuted", "outline", "rim", "shadow"):
            if t.get(k):
                allowed.add(t[k])
        allowed |= set(t.get("bands", []))
        allowed |= set((t.get("accents") or {}).values())
    allowed = sorted({a.upper() for a in allowed})
    rgb = {a: hex_rgb(a) for a in allowed}
    maxd = pal["svg"].get("colorSnapMaxDistance", 90)
    svg = open(dst, encoding="utf-8").read()

    def snap(m):
        c = m.group(2).upper()
        r = hex_rgb(c)
        best = min(allowed, key=lambda a: sum((r[i] - rgb[a][i]) ** 2 for i in range(3)))
        d = sum((r[i] - rgb[best][i]) ** 2 for i in range(3)) ** 0.5
        return f'{m.group(1)}"{best if d <= maxd else c}"'

    svg = re.sub(r'(fill=)"(#[0-9a-fA-F]{6})"', snap, svg)
    svg = re.sub(r'\s(?:fill-)?opacity="[^"]*"', "", svg)
    open(dst, "w", encoding="utf-8").write(svg)
    print(f"OK {dst} {len(svg)//1024}KB preset={preset}")
    return 0


sys.exit(main())
