"""Renders build/icon.png (1024×1024) from the app logo: the sidebar's bar-chart glyph on the
accent colour. electron-builder derives the Windows .ico and Linux sizes from it.
Run: python3 scripts/make-icon.py"""
from pathlib import Path
from PIL import Image, ImageDraw

SIZE, SS = 1024, 4  # supersample for smooth edges
ACCENT, INK = (0x3D, 0x5A, 0xFE, 255), (255, 255, 255, 255)
# Glyph from Sidebar.tsx (24-unit viewBox): vertical strokes x, from y1 up to y2, width 2.4, round caps.
STROKES = [(5, 19, 12), (10, 19, 8), (15, 19, 14), (20, 19, 5)]

S = SIZE * SS
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
pad = 72 * SS
d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=210 * SS, fill=ACCENT)

glyph = 680 * SS  # 24 units → this many pixels, centred
unit = glyph / 24
ox = oy = (S - glyph) / 2
w = 3.0 * unit  # a bit bolder than the 2.4 UI stroke so it reads at 16–32 px
for x, y1, y2 in STROKES:
    cx = ox + x * unit
    top, bottom = oy + y2 * unit, oy + y1 * unit
    d.rounded_rectangle([cx - w / 2, top - w / 2, cx + w / 2, bottom + w / 2], radius=w / 2, fill=INK)

out = Path(__file__).resolve().parent.parent / 'build' / 'icon.png'
img.resize((SIZE, SIZE), Image.LANCZOS).save(out)
print(f'wrote {out}')
