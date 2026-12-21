#!/usr/bin/env python3
"""The app's icons, from the mark (MARK and MARK_SMALL in packages/ui/src/icons.ts: someone spoke, and it is written).
Writes src-tauri/icons/ (the release: a red field, the mark in white) and icons/dev/ (a dev build: violet), each with
source.png (1024), icon.png (512), 32x32, 128x128, 128x128@2x and icon.icns; tray.png, the mark in one colour for the
menu bar (macOS tints it); and tray-rec.png, the dot beside the time while recording, red and violet.
Needs Pillow: `python3 apps/recorder/scripts/icons.py`."""
from pathlib import Path
from PIL import Image, ImageDraw

ICONS = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"
FIELD = {"": "#D92D20", "dev": "#7C3AED"}
X = 8  # drawn larger, then scaled down: smooth edges

# On a 32 grid: the dot (centre, radius), the bars (x, y, width, height). Under 20 px, another drawing on a 16 grid, on whole pixels.
MARK = ((8.5, 11, 5.5), [(17, 8, 12, 6), (3, 19.5, 20, 6)])
MARK_SMALL = ((4.5, 5.5, 3), [(9, 4, 6, 3), (1.5, 10, 10.5, 3)])


def draw(d, mark, x, y, k, fill):
    (cx, cy, r), bars = mark
    d.ellipse((x + (cx - r) * k, y + (cy - r) * k, x + (cx + r) * k, y + (cy + r) * k), fill=fill)
    for bx, by, w, h in bars:
        d.rounded_rectangle((x + bx * k, y + by * k, x + (bx + w) * k, y + (by + h) * k), radius=h * k / 2, fill=fill)


def canvas(w, h=None):
    im = Image.new("RGBA", (w * X, (h or w) * X), (0, 0, 0, 0))
    return im, ImageDraw.Draw(im)


def app(field):
    im, d = canvas(1024)
    d.rounded_rectangle((64 * X, 64 * X, 960 * X, 960 * X), radius=208 * X, fill=field)
    draw(d, MARK, 208 * X, 220 * X, 19 * X, "#FFFFFF")
    return im.resize((1024, 1024), Image.LANCZOS)


def write(dir, field):
    dir.mkdir(exist_ok=True)
    src = app(field)
    src.save(dir / "source.png")
    for name, px in [("icon.png", 512), ("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256)]:
        src.resize((px, px), Image.LANCZOS).save(dir / name)
    src.save(dir / "icon.icns", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])


write(ICONS, FIELD[""])
write(ICONS / "dev", FIELD["dev"])

# The menu bar shows them 18 points tall, so at 2x a unit of the 16 grid is two whole pixels, with a point around it.
im, d = canvas(36)
draw(d, MARK_SMALL, 2 * X, 3 * X, 2 * X, "#000000")
im.resize((36, 36), Image.LANCZOS).save(ICONS / "tray.png")
for dir, color in [(ICONS, "#FF3B30"), (ICONS / "dev", FIELD["dev"])]:
    im, d = canvas(24, 36)
    d.ellipse((3 * X, 9 * X, 21 * X, 27 * X), fill=color)
    im.resize((24, 36), Image.LANCZOS).save(dir / "tray-rec.png")
