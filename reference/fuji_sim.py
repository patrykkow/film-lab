"""Fujifilm-style film simulations for JPEG photos.

Each look (Classic Negative, Classic Chrome, Nostalgic Negative) is baked into a
3D LUT -- per-channel film curve, hue-dependent shifts in OKLCh, split toning --
applied with Pillow, then finished with fine luminance-weighted grain like the
cameras' "Grain Effect: Weak / Small". The LUTs are also exported as 33-point
.cube files (sRGB in / sRGB out) for Photoshop, Lightroom or Resolve.

Pure Python + Pillow, no numpy needed. The script copies itself into the output
folder so every version keeps the exact settings that produced it.

Usage: python fuji_sim.py <out_dir> <photo> [<photo> ...]
"""
import math
import shutil
import sys
import time
from bisect import bisect_right
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageStat

# Hue keys are OKLCh angles: red ~29, orange/skin ~55-65, yellow ~110, green ~142,
# cyan ~195, sky blue ~235-250, blue ~264, magenta ~328. Each value is
# (hue shift in degrees, chroma multiplier, lightness delta), interpolated
# smoothly between keys. Tints are OKLab (a, b) offsets: -a green / +a magenta,
# -b blue / +b yellow.
LOOKS = {
    "classic-neg": dict(
        title="Classic Negative",
        curve=[(0, 0.012), (0.08, 0.055), (0.25, 0.21), (0.5, 0.505), (0.75, 0.8), (0.92, 0.945), (1, 0.985)],
        sat=0.86, sat_shadow=1.0, sat_highlight=0.85,
        shadow_tint=(-0.008, -0.009),    # cyan-teal shadows
        highlight_tint=(-0.002, 0.009),  # faintly yellow highlights
        hues={
            20: (-4, 1.0, 0.0),
            35: (-6, 1.05, -0.01),       # reds lean crimson
            60: (-3, 0.92, 0.0),
            85: (-2, 0.88, 0.0),
            110: (0, 0.85, 0.0),
            142: (12, 0.7, -0.02),       # greens toward teal, muted
            195: (-4, 0.88, 0.0),
            240: (-22, 0.8, 0.01),       # skies toward cyan
            265: (-15, 0.8, 0.0),
            300: (0, 0.8, 0.0),
            330: (-3, 0.85, 0.0),
        },
        grain=3.2,
    ),
    "classic-chrome": dict(
        title="Classic Chrome",
        curve=[(0, 0.0), (0.1, 0.055), (0.3, 0.24), (0.5, 0.48), (0.75, 0.77), (0.9, 0.905), (1, 0.975)],
        sat=0.74, sat_shadow=0.85, sat_highlight=0.8,
        shadow_tint=(-0.002, -0.007),    # cool, slightly blue shadows
        highlight_tint=(0.003, 0.005),
        hues={
            30: (3, 0.82, -0.015),       # reds toward muted brick
            60: (0, 0.9, 0.0),
            105: (-6, 0.72, 0.0),        # yellows toward mustard
            142: (-8, 0.6, -0.01),       # greens toward olive
            195: (0, 0.85, 0.0),
            240: (-5, 1.0, -0.06),       # deep, darker skies (Color Chrome FX Blue)
            265: (-4, 0.95, -0.05),
            300: (0, 0.75, 0.0),
            330: (0, 0.75, 0.0),
        },
        grain=2.8,
    ),
    "nostalgic-neg": dict(
        title="Nostalgic Negative",
        curve=[(0, 0.02), (0.25, 0.235), (0.5, 0.505), (0.75, 0.765), (0.92, 0.915), (1, 0.965)],
        sat=0.94, sat_shadow=1.1, sat_highlight=0.88,
        shadow_tint=(0.004, 0.002),
        highlight_tint=(0.005, 0.022),   # amber highlights
        hues={
            30: (3, 1.05, 0.0),
            60: (0, 1.0, 0.0),
            100: (-5, 0.95, 0.0),
            142: (-10, 0.75, 0.0),
            200: (0, 0.9, 0.0),
            240: (-10, 0.85, 0.01),
            300: (0, 0.85, 0.0),
        },
        grain=2.8,
    ),
}

SKIN_PROTECT = 0.65   # how much of the shadow tint skin tones (hue ~45-75) are spared

LUT_SIZE = 65   # applied to the photos; every other node gives the 33-point .cube
CUBE_STEP = 2


# ---------------------------------------------------------------- colour math

def to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def to_srgb(c):
    if c <= 0.0:
        return 0.0
    if c >= 1.0:
        return 1.0
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def linear_to_oklab(r, g, b):
    l = max(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.0) ** (1 / 3)
    m = max(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0) ** (1 / 3)
    s = max(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b, 0.0) ** (1 / 3)
    return (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)


def oklab_to_linear(L, a, b):
    l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
    return (4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
            -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
            -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)


def smoothstep(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def monotone_curve(points, n=1024):
    """Monotone cubic (PCHIP) through the points, sampled into an n-step table."""
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    h = [xs[i + 1] - xs[i] for i in range(len(xs) - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(len(h))]
    m = [d[0]] + [0.0] * (len(xs) - 2) + [d[-1]]
    for k in range(1, len(xs) - 1):
        if d[k - 1] * d[k] > 0:
            w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    table = []
    for i in range(n + 1):
        x = i / n
        k = min(bisect_right(xs, x) - 1, len(h) - 1)
        t = (x - xs[k]) / h[k]
        t2, t3 = t * t, t * t * t
        table.append((2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h[k] * m[k]
                     + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h[k] * m[k + 1])

    def curve(x):
        x = min(1.0, max(0.0, x)) * n
        i = min(int(x), n - 1)
        return table[i] + (table[i + 1] - table[i]) * (x - i)
    return curve


def hue_response(bands):
    """Smoothly interpolate (shift, chroma, lightness) around the hue circle."""
    keys = sorted(bands)

    def lookup(h):
        i = bisect_right(keys, h)
        k0 = keys[i - 1] if i > 0 else keys[-1]
        k1 = keys[i] if i < len(keys) else keys[0]
        h0 = k0 if i > 0 else k0 - 360
        h1 = k1 if i < len(keys) else k1 + 360
        t = (h - h0) / (h1 - h0)
        t = t * t * (3 - 2 * t)
        return tuple(a + (b - a) * t for a, b in zip(bands[k0], bands[k1]))
    return lookup


def make_look(p):
    curve = monotone_curve(p["curve"])
    hues = hue_response(p["hues"])
    sa, sb = p["shadow_tint"]
    ha, hb = p["highlight_tint"]

    def transform(r, g, b):
        # film curve per channel: adds contrast and lets highlights desaturate
        r, g, b = curve(r), curve(g), curve(b)
        L, A, B = linear_to_oklab(to_linear(r), to_linear(g), to_linear(b))
        C = math.hypot(A, B)
        h = math.degrees(math.atan2(B, A)) % 360
        shift, chroma, dl = hues(h)
        ws = smoothstep(0.0, 0.25, L) * smoothstep(0.75, 0.3, L)
        wh = smoothstep(0.6, 0.95, L)
        skin = smoothstep(0.02, 0.05, C) * smoothstep(30, 10, abs(h - 60))
        tint = ws * (1 - SKIN_PROTECT * skin)
        chroma *= p["sat"] * (1 + (p["sat_shadow"] - 1) * ws + (p["sat_highlight"] - 1) * wh)
        L += dl * smoothstep(0.02, 0.1, C)
        h = math.radians(h + shift)
        C *= chroma
        A = C * math.cos(h) + sa * tint + ha * wh
        B = C * math.sin(h) + sb * tint + hb * wh
        r, g, b = oklab_to_linear(L, A, B)
        return to_srgb(r), to_srgb(g), to_srgb(b)
    return transform


# ---------------------------------------------------------------- image steps

def add_grain(img, strength, clump=1.3):
    """Monochrome grain, strongest in the midtones; strength = std in 8-bit levels."""
    w, h = img.size
    noise = Image.effect_noise((round(w / clump), round(h / clump)), 50).resize((w, h), Image.BICUBIC)
    k = strength / ImageStat.Stat(noise).stddev[0]
    noise = noise.point(lambda v: round(128 + (v - 128) * k))
    mask = img.convert("L").point(lambda v: round(255 * (0.35 + 0.65 * math.sin(math.pi * v / 255) ** 0.75)))
    grain = Image.composite(noise, Image.new("L", (w, h), 128), mask)
    return Image.merge("RGB", [ImageChops.add(ch, grain, 1.0, -128) for ch in img.split()])


def write_cube(path, title, lut):
    n = LUT_SIZE
    lines = [f'TITLE "{title} (Fujifilm-style)"', f"LUT_3D_SIZE {(n - 1) // CUBE_STEP + 1}",
             "DOMAIN_MIN 0.0 0.0 0.0", "DOMAIN_MAX 1.0 1.0 1.0"]
    for b in range(0, n, CUBE_STEP):
        for g in range(0, n, CUBE_STEP):
            for r in range(0, n, CUBE_STEP):
                i = ((b * n + g) * n + r) * 3
                lines.append("{:.6f} {:.6f} {:.6f}".format(*lut.table[i:i + 3]))
    path.write_text("\n".join(lines) + "\n")


def compare_sheet(path, panels, panel_w=600):
    gap, label_h = 16, 52
    w, h = panels[0][1].size
    ph = round(h * panel_w / w)
    sheet = Image.new("RGB", (len(panels) * (panel_w + gap) + gap, ph + 2 * gap + label_h), (244, 242, 237))
    try:
        font = ImageFont.truetype("arial.ttf", 26)
    except OSError:
        font = ImageFont.load_default()
    draw = ImageDraw.Draw(sheet)
    for i, (title, im) in enumerate(panels):
        x = gap + i * (panel_w + gap)
        sheet.paste(im.resize((panel_w, ph), Image.LANCZOS), (x, gap))
        draw.text((x + panel_w / 2, gap + ph + label_h / 2), title, fill=(34, 34, 34), font=font, anchor="mm")
    sheet.save(path, quality=90)


def main():
    out = Path(sys.argv[1])
    photos = [Path(p) for p in sys.argv[2:]]
    (out / "luts").mkdir(parents=True, exist_ok=True)
    shutil.copy2(__file__, out / Path(__file__).name)

    sources = {p: Image.open(p) for p in photos}
    panels = {p: [("Original", im.convert("RGB"))] for p, im in sources.items()}
    for key, look in LOOKS.items():
        t0 = time.time()
        lut = ImageFilter.Color3DLUT.generate(LUT_SIZE, make_look(look))
        write_cube(out / "luts" / f"{key}.cube", look["title"], lut)
        for p, src in sources.items():
            graded = add_grain(src.convert("RGB").filter(lut), look["grain"])
            graded.save(out / f"{p.stem}_{key}.jpg", quality=95, subsampling=0,
                        icc_profile=src.info.get("icc_profile"))
            panels[p].append((look["title"], graded))
        print(f"{look['title']}: {time.time() - t0:.1f}s")
    for p, ps in panels.items():
        compare_sheet(out / f"compare_{p.stem}.jpg", ps)


if __name__ == "__main__":
    main()
