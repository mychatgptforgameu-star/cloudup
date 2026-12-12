"""Draw the CloudUp app icon (from the web icon.svg vector) as one opaque 1024x1024 PNG.

Usage: python -I ios/tools/make_icon.py <output.png>
Pillow + standard library only; deterministic.
"""
import os
import sys

from PIL import Image, ImageDraw

SIZE = 1024
MASK = SIZE * 4          # draw the mask at 4096 and downsample for clean edges
UNIT = 108.0             # the path's own coordinate space (192 / 1.7778)

START = (30, 136, 229)   # #1E88E5, gradient offset 0
END = (38, 198, 218)     # #26C6DA, gradient offset 1


def background():
    """Full-bleed diagonal gradient, pixel-exact in RGB."""
    im = Image.new("RGB", (SIZE, SIZE))
    px = im.load()
    span = 2.0 * (SIZE - 1)
    for y in range(SIZE):
        for x in range(SIZE):
            t = (x + y) / span
            px[x, y] = (
                round(START[0] + (END[0] - START[0]) * t),
                round(START[1] + (END[1] - START[1]) * t),
                round(START[2] + (END[2] - START[2]) * t),
            )
    return im


def cubic(p0, p1, p2, p3, steps=48):
    """Flatten one cubic Bezier (the end point included)."""
    pts = []
    for k in range(1, steps + 1):
        t = k / steps
        u = 1.0 - t
        pts.append((
            u * u * u * p0[0] + 3 * t * u * u * p1[0] + 3 * t * t * u * p2[0] + t * t * t * p3[0],
            u * u * u * p0[1] + 3 * t * u * u * p1[1] + 3 * t * t * u * p2[1] + t * t * t * p3[1],
        ))
    return pts


def scaled(points):
    return [(x * MASK / UNIT, y * MASK / UNIT) for x, y in points]


def mask():
    """White cloud silhouette with the upward arrow cut out (even-odd as a 0 fill)."""
    outer = [(54.0, 38.0)]
    segments = [
        ((46.0, 38.0), (40.0, 42.0), (38.0, 49.0)),
        ((29.0, 50.0), (23.0, 57.0), (23.0, 65.0)),
        ((23.0, 72.0), (29.0, 78.0), (36.0, 78.0)),
        None,  # straight line to (72, 78)
        ((79.0, 78.0), (85.0, 72.0), (85.0, 65.0)),
        ((85.0, 57.0), (79.0, 50.0), (70.0, 49.0)),
        ((68.0, 42.0), (62.0, 38.0), (54.0, 38.0)),
    ]
    for seg in segments:
        if seg is None:
            outer.append((72.0, 78.0))
            continue
        outer.extend(cubic(outer[-1], seg[0], seg[1], seg[2]))
    hole = [(54.0, 44.0), (63.0, 56.0), (58.0, 56.0), (58.0, 70.0),
            (50.0, 70.0), (50.0, 56.0), (45.0, 56.0)]

    m = Image.new("L", (MASK, MASK), 0)
    draw = ImageDraw.Draw(m)
    draw.polygon(scaled(outer), fill=255)
    draw.polygon(scaled(hole), fill=0)
    return m.resize((SIZE, SIZE), Image.LANCZOS)


def main():
    out = sys.argv[1]
    parent = os.path.dirname(out)
    if parent:
        os.makedirs(parent, exist_ok=True)
    white = Image.new("RGB", (SIZE, SIZE), (255, 255, 255))
    img = Image.composite(white, background(), mask())
    img.convert("RGB").save(out, "PNG")
    print("ICON size=%dx%d mode=%s" % (SIZE, SIZE, img.mode))


if __name__ == "__main__":
    main()
