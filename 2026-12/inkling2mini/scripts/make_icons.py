#!/usr/bin/env python3
"""Generate the Solitaire PWA icons (regular + maskable) with PIL.

Design: a deep-green felt gradient rounded square with a bold white spade,
drawn on a supersampled canvas and downscaled for smooth edges. Maskable
icons use a full-bleed background with the spade inside the safe zone.
"""
from PIL import Image, ImageDraw
import os

OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'icons')
TOP = (13, 92, 63)     # #0d5c3f
BOTTOM = (8, 58, 40)   # #083a28
GOLD = (242, 193, 78)
WHITE = (250, 248, 240)

SS = 4  # supersampling factor

def gradient(size):
    img = Image.new('RGB', (1, size * SS))
    for y in range(size * SS):
        t = y / (size * SS - 1)
        img.putpixel((0, y), tuple(int(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)))
    return img.resize((size * SS, size * SS))

def draw_spade(draw, cx, cy, r, color):
    # two round lobes forming the top of the spade
    draw.ellipse([cx - r * 0.80, cy - r * 0.72, cx + r * 0.02, cy + r * 0.10], fill=color)
    draw.ellipse([cx - r * 0.02, cy - r * 0.72, cx + r * 0.80, cy + r * 0.10], fill=color)
    # center body filling the gap between the lobes
    draw.ellipse([cx - r * 0.42, cy - r * 0.62, cx + r * 0.42, cy + r * 0.22], fill=color)
    # point: triangle down to the stem
    draw.polygon([(cx - r * 0.46, cy + r * 0.22), (cx + r * 0.46, cy + r * 0.22), (cx, cy + r * 1.02)], fill=color)
    # stem: small trapezoid at the bottom of the point
    draw.polygon([(cx - r * 0.13, cy + r * 0.96), (cx + r * 0.13, cy + r * 0.96),
                  (cx + r * 0.28, cy + r * 1.32), (cx - r * 0.28, cy + r * 1.32)], fill=color)

def make_icon(size, maskable=False):
    S = size * SS
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    grad = gradient(size).convert('RGBA')
    if maskable:
        # full-bleed background (OS applies its own mask)
        img.paste(grad, (0, 0))
    else:
        # rounded-rect background with transparent corners
        mask = Image.new('L', (S, S), 0)
        md = ImageDraw.Draw(mask)
        radius = int(S * 0.22)
        md.rounded_rectangle([0, 0, S - 1, S - 1], radius=radius, fill=255)
        img.paste(grad, (0, 0), mask)
    draw = ImageDraw.Draw(img)
    # gold ring accent (maskable: keep inside the safe zone)
    if maskable:
        draw.ellipse([S * 0.17, S * 0.17, S * 0.83, S * 0.83], outline=(*GOLD, 110), width=max(2, S // 128))
    # the spade (centered; maskable keeps it inside the safe zone)
    cx, cy = S // 2, int(S * (0.46 if maskable else 0.44))
    r = int(S * (0.30 if maskable else 0.34))
    draw_spade(draw, cx, cy, r, WHITE)
    img = img.resize((size, size), Image.LANCZOS)
    return img

os.makedirs(OUT, exist_ok=True)
for size in (192, 512):
    make_icon(size, maskable=False).save(os.path.join(OUT, f'icon-{size}.png'))
    make_icon(size, maskable=True).save(os.path.join(OUT, f'maskable-{size}.png'))
print('icons written to', OUT)
