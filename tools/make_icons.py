"""Generate the home screen PNGs from the three-stripe logo in index.html.

Run `uv run python tools/make_icons.py` and commit the PNGs with the site.
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BACKGROUND = "#222629"
STRIPES = ("#ed873d", "#53ae99", "#b6dfcf")


def draw(size, view):
    # The logo spans 34 by 20 units. Leave room for the circular mask on manifest icons.
    scale = 8
    side = size * scale
    image = Image.new("RGB", (side, side), BACKGROUND)
    canvas = ImageDraw.Draw(image)
    for i, color in enumerate(STRIPES):
        points = [(0, 20), (9, 0), (16, 0), (7, 20)]
        canvas.polygon([
            (side * (0.5 + (x + 9 * i - 17) / view), side * (0.5 + (y - 10) / view))
            for x, y in points
        ], fill=color)
    image.resize((size, size), Image.Resampling.LANCZOS).save(ROOT / f"icon-{size}.png")


if __name__ == "__main__":
    draw(180, 46)
    for size in (192, 512):
        draw(size, 50)
