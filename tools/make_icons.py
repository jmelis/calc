# /// script
# requires-python = ">=3.12"
# dependencies = ["resvg-py==0.5.0"]
# ///
"""
The PNGs a home-screen app needs, from icon.svg (the favicon, and the drawing's only source).

iOS won't take an SVG for apple-touch-icon and rounds the corners itself, so these are full
squares. Android may crop to a circle: the maskable one has the drawing moved and shrunk into
the part it always shows, a circle 80% as wide as the icon. Run it when icon.svg changes; the
PNGs are committed (the site has no build step):

    uv run tools/make_icons.py
"""
from pathlib import Path

import resvg_py

ROOT = Path(__file__).resolve().parent.parent
SVG = (ROOT / "icon.svg").read_text()
SQUARE = SVG.replace(' rx="114"', "")
# the smallest circle around the drawing: its centre, and its radius
X, Y, RADIUS = 268, 234, 219
SCALE = 0.37 * 512 / RADIUS  # 0.4 would touch the circle
MASKABLE = SQUARE.replace(
    '<g id="art">', f'<g transform="translate(256 256) scale({SCALE:.3f}) translate({-X} {-Y})">',
)
# apple-touch-icon, then the manifest's
ICONS = {
    "icon-180.png": (SQUARE, 180),
    "icon-192.png": (SQUARE, 192),
    "icon-512.png": (SQUARE, 512),
    "icon-maskable-512.png": (MASKABLE, 512),
}

if __name__ == "__main__":
    assert SQUARE != SVG and MASKABLE != SQUARE, "icon.svg's corners or its #art have changed"
    for name, (svg, size) in ICONS.items():
        (ROOT / name).write_bytes(bytes(resvg_py.svg_to_bytes(svg_string=svg, width=size, height=size)))
        print(name)
