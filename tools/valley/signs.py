"""The lettering on the valley's public landmarks, drawn to match photos of it.

Every sign is painted at its own size in metres, and all are packed into one picture.
Where a photo shows a sign but not what it says, the text is left as grey lines.
"""
import math
from io import BytesIO

import numpy as np
from PIL import Image, ImageDraw, ImageFont

import common as c
import pack

FONTS = "https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/"  # all under the SIL Open Font License
FEDERO, JOST, ARCHIVO, STENCIL, BODONI, BRUSH, GOTHIC, BESLEY, YOUNG, OVERPASS = (
    "federo/Federo-Regular.ttf", "jost/Jost%5Bwght%5D.ttf", "archivoblack/ArchivoBlack-Regular.ttf", "allertastencil/AllertaStencil-Regular.ttf",
    "bodonimoda/BodoniModa%5Bopsz,wght%5D.ttf", "caveatbrush/CaveatBrush-Regular.ttf", "metamorphous/Metamorphous-Regular.ttf",
    "besley/Besley%5Bwght%5D.ttf", "youngserif/YoungSerif-Regular.ttf", "overpass/Overpass%5Bwght%5D.ttf")
FINE = 4  # drawn this many times over size, then shrunk
SHEET, GAP = (2048, 1536), 8
NAVY, SCARLET = (34, 48, 120), (176, 30, 36)  # of a snowman's scarf


def font(name, size, axes=None):
    f = ImageFont.truetype(BytesIO(c.fetch(FONTS + name, suffix=".ttf")), size)
    if axes:
        f.set_variation_by_axes(axes)
    return f


class Sign:
    """A board some metres across and high, with its colour and what is cut away kept apart
    so that no fringe of another colour shows along a cut edge."""

    def __init__(self, width, height, scale, ground, cut=False):
        self.size = (width, height)
        self.k = scale * FINE
        self.px = (round(width * scale), round(height * scale))
        big = (self.px[0] * FINE, self.px[1] * FINE)
        self.paint = Image.new("RGB", big, ground)
        self.mask = Image.new("L", big, 0 if cut else 255)
        self.on, self.cut = ImageDraw.Draw(self.paint), ImageDraw.Draw(self.mask)

    def at(self, points):
        return [(x * self.k, y * self.k) for x, y in points]

    def shape(self, points, colour, line=None, width=0.0):
        self.on.polygon(self.at(points), fill=colour)
        if line:
            self.on.line(self.at([*points, points[0], points[1]]), fill=line, width=round(width * self.k), joint="curve")

    def disc(self, x, y, rx, ry, colour, draw=None):
        (draw or self.on).ellipse(self.at([(x - rx, y - ry), (x + rx, y + ry)]), fill=colour)

    def text(self, words, x, y, high, name, colour, *, wide=None, axes=None, bold=0.0, track=0.0, turn=0.0, cut=False):
        """Words with capitals so many metres high, centred on x and y, squeezed or stretched to a width if one is given."""
        f = font(name, 200, axes)
        top, bottom = f.getbbox("H")[1::2]
        size = 200 * high * self.k / (bottom - top)
        f = font(name, max(8, round(size)), axes)
        stroke = round(bold * high * self.k)
        gap = track * high * self.k
        spans = [f.getlength(w) + gap for w in words]
        layer = Image.new("L", (round(sum(spans)) + 4 * stroke + round(size), round(size * 1.6)), 0)
        d, at = ImageDraw.Draw(layer), 2 * stroke + size / 2
        for w, s in zip(words, spans):
            d.text((at, size * 1.15), w, font=f, fill=255, anchor="ls", stroke_width=stroke)
            at += s
        box = layer.getbbox()
        layer = layer.crop((box[0], round(size * 1.15 - high * self.k - stroke), box[2], round(size * 1.15 + stroke + 0.3 * high * self.k)))
        if wide:
            layer = layer.resize((round(wide * self.k), layer.height), Image.LANCZOS)
        middle = high * self.k / 2 + stroke
        if turn:
            pad = Image.new("L", (layer.width, 2 * max(round(middle), layer.height - round(middle))), 0)
            pad.paste(layer, (0, pad.height // 2 - round(middle)))
            layer = pad.rotate(turn, expand=True, resample=Image.BICUBIC)
            middle = layer.height / 2
        where = (round(x * self.k - layer.width / 2), round(y * self.k - middle))
        self.paint.paste(Image.new("RGB", layer.size, colour), where, layer)
        if cut:
            self.mask.paste(255, where, layer)

    def picture(self):
        out = self.paint.resize(self.px, Image.LANCZOS).convert("RGBA")
        out.putalpha(self.mask.resize(self.px, Image.LANCZOS))
        return out


def worn(sign, seed, depth=0.10):
    """Paint fades and streaks where rain runs down it."""
    rng = np.random.default_rng(seed)
    w, h = sign.paint.size
    coarse = Image.fromarray((rng.random((max(2, h // (60 * FINE)), max(4, w // (9 * FINE)))) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    k = 1 - depth * np.asarray(coarse, np.float32)[..., None] / 255
    sign.paint = Image.fromarray((np.asarray(sign.paint, np.float32) * k).astype(np.uint8))
    sign.on = ImageDraw.Draw(sign.paint)
    return sign


def star(s, x, y, r, colour):
    s.shape([(x + (r if k % 2 == 0 else 0.3 * r) * math.sin(k * math.pi / 4), y - (r if k % 2 == 0 else 0.3 * r) * math.cos(k * math.pi / 4)) for k in range(8)], colour)


def pub():
    """The board along the roof, with a peak over each end of the name."""
    w, h, foot = 7.2, 2.1, 1.38
    cream, dark, green = (214, 199, 168), (24, 44, 40), (52, 122, 100)
    s = Sign(w, h, 160, cream, cut=True)
    y = h - foot

    def peak(x):
        return [(x - 0.47, y), (x - 0.47, y - 0.24), (x, 0.03), (x + 0.47, y - 0.24), (x + 0.47, y)]

    outline = [(0, y), *peak(1.3), *peak(5.45), (w, y), (w, h), (0, h)]
    s.cut.polygon(s.at(outline), fill=255)
    worn(s, 1)
    s.on.line(s.at([*outline, outline[0], outline[1]]), fill=green, width=round(0.09 * s.k), joint="curve")
    s.text(["Est."], 1.3, y - 0.16, 0.2, GOTHIC, green, bold=0.03)
    s.text(["1864."], 5.45, y - 0.16, 0.2, GOTHIC, green, bold=0.03)
    s.text(["K.N. GRUMMISCH"], 3.3, y + 0.21, 0.155, FEDERO, green, bold=0.035, track=0.08)
    for dx, colour in ((0.035, green), (0, dark)):
        for word, x, wide in (("MOUNTAIN", 1.66, 2.42), ("VIEW", 4.09, 1.3), ("HOTEL", 6.06, 1.55)):
            s.text([*word], x + dx, y + 0.64 + dx, 0.45, FEDERO, colour, wide=wide, bold=0.07, track=0.05)
    for x in (3.05, 3.25, 4.92, 5.12):
        star(s, x, y + 0.64, 0.095, dark)
    s.text(["BEST ALES  WINES & SPIRITS  STOCKED"], 3.72, y + 1.1, 0.19, FEDERO, green, wide=5.9, bold=0.03, track=0.06)
    return s


def slab():
    """WANDI PUB, burnt into a slab of timber with its edges left rough."""
    w, h = 2.5, 0.72
    s = Sign(w, h, 200, (150, 143, 130), cut=True)
    rng = np.random.default_rng(4)
    grain = rng.random((round(h * 60), 3))
    rows = np.repeat(np.repeat(np.asarray(Image.fromarray((grain[:, :1] * 255).astype(np.uint8)).resize((1, s.paint.height), Image.BICUBIC), np.float32), s.paint.width, 1)[..., None], 3, 2) / 255
    s.paint = Image.fromarray((np.asarray(s.paint, np.float32) * (0.78 + 0.34 * rows)).clip(0, 255).astype(np.uint8))
    s.on = ImageDraw.Draw(s.paint)
    edge = [(0.02, 0.08), (0.5, 0.05), (1.0, 0.02), (1.55, 0.05), (2.05, 0.11), (2.48, 0.06), (2.44, 0.3), (2.33, 0.52), (2.3, 0.7), (2.0, 0.6), (1.5, 0.56), (1.0, 0.6), (0.5, 0.62), (0.08, 0.56), (0.05, 0.3)]
    s.cut.polygon(s.at(edge), fill=255)
    strokes = {  # each letter on a square, x and y down
        "W": [(0, 0, 0.25, 1), (0.25, 1, 0.5, 0.35), (0.5, 0.35, 0.72, 1), (0.72, 1, 1, 0)], "A": [(0, 1, 0.45, 0), (0.45, 0, 0.85, 1), (0.18, 0.66, 0.7, 0.66)],
        "N": [(0, 1, 0.05, 0), (0.05, 0, 0.7, 1), (0.7, 1, 0.72, 0)], "D": [(0.05, 0, 0.05, 1), (0.05, 0, 0.5, 0.15), (0.5, 0.15, 0.68, 0.5), (0.68, 0.5, 0.5, 0.85), (0.5, 0.85, 0.05, 1)],
        "I": [(0.1, 0, 0.1, 1)], "P": [(0.05, 0, 0.05, 1), (0.05, 0, 0.55, 0.12), (0.55, 0.12, 0.55, 0.42), (0.55, 0.42, 0.05, 0.55)],
        "U": [(0, 0, 0.05, 0.75), (0.05, 0.75, 0.32, 1), (0.32, 1, 0.6, 0.78), (0.6, 0.78, 0.66, 0)],
        "B": [(0.05, 0, 0.05, 1), (0.05, 0, 0.5, 0.1), (0.5, 0.1, 0.48, 0.4), (0.48, 0.4, 0.08, 0.48), (0.08, 0.48, 0.6, 0.62), (0.6, 0.62, 0.56, 0.92), (0.56, 0.92, 0.05, 1)],
    }
    x = 0.27
    for letter in "WANDI PUB":
        if letter == " ":
            x += 0.16
            continue
        high = 0.31 if letter != "P" else 0.29
        for x0, y0, x1, y1 in strokes[letter]:
            s.on.line(s.at([(x + x0 * 0.25, 0.17 + y0 * high), (x + x1 * 0.25, 0.17 + y1 * high)]), fill=(34, 38, 46), width=round(0.034 * s.k), joint="curve")
            for px, py in ((x0, y0), (x1, y1)):
                s.disc(x + px * 0.25, 0.17 + py * high, 0.017, 0.017, (34, 38, 46))
        x += 0.25 * max(v for st in strokes[letter] for v in st[::2]) + 0.075
    return s


def saw(lines):
    """A round saw blade painted black, with chalky writing."""
    s = Sign(0.52, 0.52, 230, (26, 28, 28), cut=True)
    s.cut.polygon(s.at([(0.26 + r * math.cos(a), 0.26 + r * math.sin(a)) for k in range(72) for r, a in [(0.255 if k % 2 else 0.235, k * math.pi / 36)]]), fill=255)
    for i, (words, high) in enumerate(lines):
        s.text([words], 0.26, 0.15 + 0.11 * i, high, BRUSH, (206, 226, 214), turn=4)
    return s


def chalkboard(seed):
    s = Sign(0.8, 1.15, 150, (70, 52, 38))
    s.on.rectangle(s.at([(0.05, 0.05), (0.75, 1.1)]), fill=(30, 33, 32))
    rng = np.random.default_rng(seed)
    greyed(s, 0.12, 0.68, 0.16, 1.02, 0.075, [(208, 206, 196), (222, 176, 92), (208, 206, 196), (170, 200, 190)], rng, 0.026)
    return s


def greyed(s, x0, x1, y0, y1, step, colours, rng, thick):
    """Lines where there is writing that no photo shows well enough to read."""
    y, k = y0, 0
    while y < y1:
        x = x0
        end = x0 + (x1 - x0) * rng.uniform(0.55, 1)
        while x < end:
            word = rng.uniform(0.05, 0.14) * (x1 - x0) / 0.6
            s.on.line(s.at([(x, y), (min(x1, x + word), y)]), fill=colours[k % len(colours)], width=max(2, round(thick * s.k)))
            x += word + 0.03 * (x1 - x0) / 0.6
        y += step
        k += 1


def poster(seed, ground, ink):
    s = Sign(0.42, 0.6, 150, ground)
    rng = np.random.default_rng(seed)
    s.on.rectangle(s.at([(0.05, 0.12), (0.37, 0.34)]), fill=ink)
    greyed(s, 0.05, 0.37, 0.06, 0.08, 0.05, [ink], rng, 0.03)
    greyed(s, 0.05, 0.37, 0.4, 0.56, 0.045, [(60, 60, 58)], rng, 0.016)
    return s


def panel():
    """A sign about the place, of the kind that stands at a lookout or a mine."""
    s = Sign(1.2, 0.8, 130, (222, 214, 192))
    rng = np.random.default_rng(12)
    s.on.rectangle(s.at([(0, 0), (1.2, 0.13)]), fill=(66, 78, 56))
    greyed(s, 0.06, 0.6, 0.066, 0.07, 0.1, [(228, 222, 204)], rng, 0.045)
    s.on.rectangle(s.at([(0.06, 0.2), (0.56, 0.52)]), fill=(146, 128, 100))
    s.shape([(0.06, 0.52), (0.06, 0.4), (0.2, 0.3), (0.33, 0.39), (0.45, 0.27), (0.56, 0.36), (0.56, 0.52)], (92, 84, 68))
    greyed(s, 0.64, 1.14, 0.22, 0.74, 0.052, [(72, 70, 62)], rng, 0.016)
    greyed(s, 0.06, 0.56, 0.6, 0.74, 0.052, [(72, 70, 62)], rng, 0.016)
    return s


def shop():
    s = Sign(2.7, 0.95, 160, (232, 232, 228))
    s.text(["Nightingales"], 1.35, 0.3, 0.3, JOST, (44, 48, 58), wide=2.1, axes=[420])
    s.text(["ALPINE PRODUCE"], 1.35, 0.68, 0.27, JOST, (44, 48, 58), wide=2.45, axes=[420])
    return worn(s, 2, 0.05)


def snowman(s, x, y, k, scarf, lying=False):
    """The snowman of Nightingale Bros, his middle at x and y on an oval 2 k high, or on his back with his head to the left."""
    white, coal = (236, 238, 236), (26, 26, 30)
    at = (lambda u, v: (x + v * k, y - u * k)) if lying else (lambda u, v: (x + u * k, y + v * k))
    path = lambda points: s.at([at(*q) for q in points])
    ball = lambda u, v, rx, ry, colour: s.disc(*at(u, v), *((ry * k, rx * k) if lying else (rx * k, ry * k)), colour)
    for side in (-0.17, 0.17):
        ball(side, 0.69, 0.165, 0.07, white)
    body = [(0.16, -0.34), (0.27, -0.28), (0.36, -0.15), (0.41, 0), (0.42, 0.12), (0.40, 0.25), (0.34, 0.4), (0.28, 0.55), (0.24, 0.68)]
    s.on.polygon(path([*body, *[(-u, v) for u, v in reversed(body)]]), fill=white)
    for side in (-1, 1):
        s.on.line(path([(side * u, v) for u, v in ((0.33, -0.08), (0.36, 0.06), (0.28, 0.19), (0.1, 0.22))]), fill=(70, 72, 80), width=round(0.018 * k * s.k), joint="curve")
    ball(0, -0.52, 0.255, 0.16, white)
    ball(0, -0.3, 0.24, 0.08, scarf)
    ball(0.17, -0.12, 0.085, 0.15, scarf)
    s.on.polygon(path([(-0.25, -0.66), (-0.22, -0.88), (-0.1, -0.92), (0.1, -0.92), (0.22, -0.88), (0.25, -0.66)]), fill=coal)
    ball(0, -0.66, 0.31, 0.045, coal)
    s.on.line(path([(0.12 * math.cos(a), -0.49 + 0.09 * math.sin(a)) for a in np.linspace(0.3, math.pi - 0.3, 9)]), fill=coal, width=round(0.022 * k * s.k), joint="curve")
    for u, v in ((-0.075, -0.555), (0.075, -0.555), (0, -0.14), (0, 0.1), (0, 0.26)):
        ball(u, v, 0.024, 0.024, coal)


def plaque(ground, scarf, w=0.65, board=False):
    """An oval board with the snowman on it, in front of a black one with corners or on its own."""
    h = 1.09
    s = Sign(w, h, 150, (24, 24, 28), cut=True)
    if board:
        s.cut.rectangle(s.at([(0.02, 0.03), (w - 0.02, h - 0.055)]), fill=255)
    for draw, colour in ((s.cut, 255), (s.on, ground)):
        s.disc(w / 2, h / 2, w / 2, h / 2, colour, draw)
    snowman(s, w / 2, h / 2, h / 2, scarf)
    return s


def apple(colour):
    s = Sign(1.07, 1.07, 110, (226, 230, 234), cut=True)
    m = 1.07 / 2
    s.disc(m, m, m, m, 255, s.cut)
    edge = [(a, 0.41 * (1 - 0.13 * math.exp(-((min(a, 2 * math.pi - a) / 0.3) ** 2)))) for a in np.linspace(0, 2 * math.pi, 72, endpoint=False)]
    s.shape([(m + r * math.sin(a), m + 0.02 - 0.98 * r * math.cos(a)) for a, r in edge], colour)
    for i in range(1, 10):  # shining where the sun catches it
        s.disc(m - 0.08, m - 0.07, 0.3 * (1 - i / 10), 0.27 * (1 - i / 10), tuple(round(v + (255 - v) * 0.028 * i) for v in colour))
    s.on.line(s.at([(m, 0.2), (m + 0.005, 0.12), (m + 0.035, 0.05)]), fill=(38, 34, 32), width=round(0.014 * s.k))
    return s


TILES = {"A": ("111", "101", "111", "101", "101"), "L": ("100", "100", "100", "100", "111"), "P": ("111", "101", "111", "100", "100"), "I": ("1", "1", "1", "1", "1"),
         "N": ("111", "101", "101", "101", "101"), "E": ("111", "100", "111", "100", "111"), "S": ("111", "100", "111", "001", "111")}


def tiled():
    """ALPINE APPLES in red tiles across the end of the packing shed, either side of the snowman."""
    w, h = 21.0, 1.6
    s = Sign(w, h, 50, (176, 30, 38), cut=True)
    side, tall = 0.42, h / 5
    x = 0.0
    for letter in "ALPINE APPLES":
        if letter == " ":
            x += 2.4
            continue
        rows = TILES[letter]
        for j, row in enumerate(rows):
            for i, on in enumerate(row):
                if on == "1":
                    a, b = x + i * side, j * tall
                    s.cut.rectangle(s.at([(a + 0.02, b + 0.02), (a + side - 0.02, b + tall - 0.02)]), fill=255)
        x += len(rows[0]) * side + 0.36
    s.size = (x - 0.36, h)
    s.px = (round((x - 0.36) * 50), s.px[1])
    s.paint, s.mask = (p.crop((0, 0, s.px[0] * FINE, s.px[1] * FINE)) for p in (s.paint, s.mask))
    return worn(s, 3, 0.25)


def feather(ground, words=None, high=0.13, first=0.14, last=0.95):
    """A tall flag whose pole bends over along its top, with its words one letter above the next, or the shop's own."""
    w, h, ink = 0.64, 2.15, (240, 238, 234)
    s = Sign(w, h, 130, ground, cut=True)
    s.cut.polygon(s.at([(w, 0), (w, h), (0, h), *[(w * (1 - math.cos(a)), 0.29 * h * (1 - math.sin(a))) for a in np.linspace(0, math.pi / 2, 16)]]), fill=255)
    if words:
        spaces = [words[:i].count(" ") for i in range(len(words))]
        rows = [i - 0.65 * n for i, n in enumerate(spaces)]
        for letter, row in zip(words, rows):
            if letter != " ":
                s.text([letter], w / 2, h * (first + (last - first) * row / rows[-1]), high, ARCHIVO, ink)
        return s
    s.disc(0.54 * w, 0.21 * h, 0.2, 0.29, (34, 74, 156))
    snowman(s, 0.54 * w, 0.21 * h, 0.19, (196, 34, 32), lying=True)
    for line, x, y, wide in (("ALPINE PRODUCE", 0.35, 0.665, 1.26), ("STORE OPEN", 0.69, 0.69, 0.9)):
        s.text([line], x * w, y * h, 0.105, ARCHIVO, ink, turn=90, wide=wide)
    return s


def welcome():
    s = Sign(3.4, 1.7, 150, (142, 200, 228))
    s.disc(0.55, 1.0, 0.3, 0.38, (206, 42, 34))
    s.disc(0.87, 1.0, 0.3, 0.38, (206, 42, 34))
    s.disc(0.44, 0.86, 0.07, 0.12, (232, 120, 104))
    s.shape([(0.68, 0.68), (0.74, 0.68), (0.8, 0.44), (0.73, 0.42)], (74, 50, 32))
    s.disc(0.95, 0.5, 0.18, 0.08, (62, 138, 60))
    for words, y, high, wide in (("WELCOME TO", 0.3, 0.17, 1.3), ("NIGHTINGALE BROS", 0.6, 0.24, 1.95), ("ALPINE PRODUCE", 0.9, 0.17, 1.5), ("OPEN 10AM TO 5PM", 1.32, 0.13, 1.3)):
        s.text([words], 2.28, y, high, ARCHIVO, (38, 44, 52), wide=wide)
    return s


def entry():
    s = Sign(1.75, 0.44, 140, (236, 238, 238))
    s.text(["ENTRY"], 0.66, 0.22, 0.24, ARCHIVO, (24, 62, 176), wide=0.95)
    s.shape([(1.24, 0.18), (1.42, 0.18), (1.42, 0.1), (1.6, 0.22), (1.42, 0.34), (1.42, 0.26), (1.24, 0.26)], (24, 62, 176))
    return s


def stencil():
    s = Sign(1.16, 0.7, 150, (44, 36, 30), cut=True)
    for words, y, wide in (("NIGHTINGALE", 0.14, 1.02), ("BROS.", 0.35, 0.48), ("WANDILIGONG", 0.56, 1.02)):
        s.text([words], 0.58, y, 0.125, STENCIL, (44, 36, 30), wide=wide, bold=0.05, cut=True)
    return s


def acres():
    s = Sign(0.8, 0.8, 256, (34, 34, 36), cut=True)
    s.disc(0.4, 0.4, 0.4, 0.4, 255, s.cut)
    s.disc(0.4, 0.4, 0.375, 0.375, (238, 240, 242))
    s.disc(0.4, 0.4, 0.335, 0.335, (36, 66, 150))
    s.disc(0.4, 0.4, 0.322, 0.322, (238, 240, 242))
    s.text(["5"], 0.5, 0.27, 0.2, BODONI, (36, 66, 150), axes=[28, 700], bold=0.01)
    s.text(["ACRES"], 0.42, 0.47, 0.085, BODONI, (36, 66, 150), axes=[28, 700], wide=0.38)
    s.text(["WANDI // BAR // KITCHEN"], 0.42, 0.56, 0.02, JOST, (36, 66, 150), axes=[500], wide=0.38)
    return s


def dining():
    s = Sign(0.36, 0.36, 300, (238, 240, 242), cut=True)
    s.disc(0.18, 0.18, 0.18, 0.18, 255, s.cut)
    s.disc(0.18, 0.18, 0.167, 0.167, (38, 50, 104))
    s.disc(0.18, 0.18, 0.158, 0.158, (238, 240, 242))
    s.text(["THE DINING ROOM"], 0.18, 0.153, 0.03, JOST, (52, 58, 84), axes=[400], wide=0.27)
    s.shape([(0.12, 0.257), (0.215, 0.257), (0.215, 0.249), (0.24, 0.262), (0.215, 0.275), (0.215, 0.267), (0.12, 0.267)], (34, 50, 130))
    return s


def parking():
    s = Sign(0.86, 0.2, 200, (238, 240, 242))
    s.text(["PARKING"], 0.52, 0.1, 0.095, JOST, (36, 66, 150), axes=[600], wide=0.52)
    s.shape([(0.04, 0.1), (0.1, 0.055), (0.1, 0.085), (0.21, 0.085), (0.21, 0.115), (0.1, 0.115), (0.1, 0.145)], (36, 66, 150))
    return s


def plate(words, wide):
    s = Sign(wide, 0.16, 220, (226, 224, 214))
    s.text([words], wide / 2, 0.08, 0.085, JOST, (44, 54, 82), axes=[600], wide=wide - 0.12)
    return s


def school():
    s = Sign(3.0, 0.62, 150, (224, 226, 222))
    s.on.rectangle(s.at([(0.02, 0.02), (2.98, 0.6)]), outline=(190, 196, 196), width=round(0.03 * s.k))
    s.text(["WANDILIGONG"], 1.5, 0.2, 0.17, JOST, (42, 44, 48), axes=[760], wide=1.95, track=0.14)
    s.text(["SCHOOL No 275"], 1.5, 0.43, 0.17, JOST, (42, 44, 48), axes=[760], wide=1.95, track=0.14)
    return worn(s, 5, 0.06)


def hall():
    w, h, e = 1.5, 0.78, 0.09
    s = Sign(w, h, 150, (232, 226, 212), cut=True)
    s.cut.polygon(s.at([(e, 0), (w - e, 0), (w - e, e), (w, e), (w, h - e), (w - e, h - e), (w - e, h), (e, h), (e, h - e), (0, h - e), (0, e), (e, e)]), fill=255)
    s.text(["M.U. HALL"], 0.75, 0.26, 0.17, FEDERO, (74, 62, 54), bold=0.03, wide=1.1)
    s.text(["1879"], 0.75, 0.55, 0.16, FEDERO, (74, 62, 54), bold=0.03, wide=0.55)
    return s


def library():
    s = Sign(1.3, 0.38, 190, (40, 38, 34), cut=True)
    s.text(["1878."], 0.65, 0.09, 0.115, JOST, (40, 38, 34), axes=[640], wide=0.4, track=0.06, cut=True)
    s.text(["PUBLIC-LIBRARY."], 0.65, 0.285, 0.1, JOST, (40, 38, 34), axes=[640], wide=1.02, track=0.05, cut=True)
    return s


def park():
    s = Sign(2.3, 0.5, 150, (84, 58, 38))
    s.text(["ALPINE PARK"], 1.15, 0.25, 0.25, JOST, (228, 214, 178), axes=[620], wide=1.95, track=0.08)
    return worn(s, 9, 0.2)


def walk(lines):
    """A white board for walkers, lettered from its left edge: [(words, how far down, capitals, width), ...]."""
    w, h = 1.2, 0.36
    s = Sign(w, h, 230, (232, 236, 238))
    s.on.rounded_rectangle(s.at([(0.008, 0.008), (w - 0.008, h - 0.008)]), radius=round(0.02 * s.k), outline=(120, 138, 150), width=round(0.005 * s.k))
    for words, y, high, wide in lines:
        s.text([words], 0.1 + wide / 2, y, high, BESLEY, (66, 104, 126), wide=wide, axes=[700])
    return s


def routed(words, wide):
    """White letters cut into a green plank."""
    s = Sign(1.3, 0.17, 170, (62, 78, 66))
    s.text([words], 0.2 + wide / 2, 0.085, 0.075, OVERPASS, (214, 220, 210), wide=wide, axes=[800])
    return worn(s, len(words), 0.25)


def blade(words, ground, ink, wide):
    """An arm of a street sign."""
    s = Sign(0.84, 0.19, 200, ground)
    s.on.rounded_rectangle(s.at([(0.008, 0.008), (0.832, 0.182)]), radius=round(0.015 * s.k), outline=ink, width=round(0.007 * s.k))
    s.text([words], 0.42, 0.095, 0.085, OVERPASS, ink, wide=wide, axes=[700])
    return s


def diggings():
    """The painted map of the Diggings, set out as in a photo of it, with its small red names left as lines."""
    w, h = 2.1, 1.5
    s = Sign(w, h, 210, (104, 190, 130), cut=True)
    s.cut.rounded_rectangle(s.at([(0, 0), (w, h)]), radius=round(0.12 * s.k), fill=255)
    at = lambda points: [(x * w / 15, y * h / 10.7) for x, y in points]  # noqa: E731
    line = lambda points, colour, wide: s.on.line(s.at(at(points)), fill=colour, width=round(wide * s.k), joint="curve")  # noqa: E731
    creek = [(15, 6.95), (12.8, 7.15), (11.8, 7.6), (9.8, 8.0), (8.4, 8.3), (6.6, 7.95), (6.0, 8.1), (5.2, 8.6), (4.5, 8.65), (3.7, 8.2), (3.3, 7.4), (2.6, 6.9), (2.2, 6.2), (1.95, 5.2), (1.9, 4.3), (1.6, 4.05), (0.2, 4.25)]
    growlers = [(11.5, 0.5), (10.9, 1.1), (10.5, 2.0), (10.4, 3.2), (10.0, 4.6), (9.4, 5.1), (8.7, 5.0), (7.4, 4.6), (6.6, 4.3), (5.8, 5.1), (4.6, 5.6), (3.9, 6.0), (3.6, 7.0), (3.3, 7.4)]
    rng = np.random.default_rng(21)
    for course in (creek, growlers):
        for (x0, y0), (x1, y1) in zip(course, course[1:]):
            for t in rng.random(round(34 * math.hypot(x1 - x0, y1 - y0))):
                x, y = x0 + (x1 - x0) * t + rng.normal(0, 0.45), y0 + (y1 - y0) * t + rng.normal(0, 0.42)
                k = rng.uniform(0.05, 0.13)
                s.disc(x * w / 15, y * h / 10.7, k * w / 15, 0.8 * k * h / 10.7, [(38, 104, 70), (52, 120, 72), (30, 88, 74), (120, 140, 60)][rng.choice(4, p=[0.4, 0.3, 0.2, 0.1])])
    for x, y in rng.uniform((0.4, 5), (14.6, 10.4), (70, 2)):
        s.disc(x * w / 15, y * h / 10.7, 0.016, 0.013, (52, 122, 82))
    line(creek, (54, 128, 190), 0.032)
    line(growlers, (54, 128, 190), 0.022)
    sand = (232, 196, 116)
    line([(0.4, 4.5), (1.5, 4.6), (1.75, 5.6), (2.0, 6.5), (2.7, 7.4), (2.85, 8.1)], sand, 0.018)
    line([(2.3, 9.2), (2.85, 8.3), (3.4, 8.6), (4.6, 9.3), (5.8, 9.65), (7.2, 9.5), (8.4, 8.8)], sand, 0.03)
    line([(7.2, 0.7), (7.8, 3.3), (8.3, 4.4), (8.55, 5.2), (8.3, 5.5), (8.1, 6.3), (8.3, 6.9), (8.0, 7.7), (8.4, 8.3), (8.6, 9.0), (8.85, 10.6)], sand, 0.016)
    line([(3.3, 7.2), (3.7, 5.9), (4.8, 5.3), (5.0, 4.2), (5.4, 3.7), (6.6, 3.8), (7.3, 4.0), (8.3, 4.9)], sand, 0.016)
    line([(4.5, 5.7), (5.4, 5.8), (6.5, 4.9), (8.0, 5.2)], sand, 0.016)
    line([(8.8, 5.4), (9.7, 5.4), (10.4, 4.6), (10.6, 3.2), (10.75, 1.9), (11.8, 1.8), (12.6, 3.0), (13.2, 3.4), (13.4, 4.2), (14.3, 5.2), (13.6, 5.7), (12.7, 5.4), (12.2, 6.8), (10.4, 7.2), (9.5, 7.8), (8.8, 7.6), (8.3, 8.0)], sand, 0.016)
    for colour, wide in (((26, 44, 58), 0.036), ((52, 122, 158), 0.026)):
        line([(3.5, 0.95), (6.0, 0.62), (9.2, 0.36), (10.8, 0.16), (13.2, 0.6), (14.2, 0.95), (15, 1.6)], colour, wide)
        line([(9.4, 0.4), (10.3, 0.95), (11.6, 1.25), (13.0, 0.7)], colour, wide)
        line([(0, 3.4), (0.7, 6.0), (1.1, 7.6), (1.9, 9.1), (2.8, 10.1), (3.5, 10.7)], colour, wide)
        line([(0, 8.0), (1.05, 7.55)], colour, wide)
        line([(12.7, 10.7), (15, 8.6)], colour, wide)
    for x, y, n in ((8.0, 6.0, 5), (6.0, 6.9, 7), (3.0, 8.45, 7), (4.8, 8.3, 6), (8.0, 7.7, 6), (10.9, 3.8, 3), (13.0, 2.3, 4), (6.7, 3.3, 3), (5.6, 3.1, 7), (0.55, 3.7, 4), (10.8, 0.9, 5)):
        s.on.line(s.at(at([(x - 0.08 * n, y), (x + 0.08 * n, y)])), fill=(176, 58, 40), width=round(0.013 * s.k))
    ink = (20, 38, 66)
    s.text(["The"], 2.4 * w / 15, 0.75 * h / 10.7, 0.145, YOUNG, ink, wide=0.27, bold=0.02)
    s.text(["Diggings"], 3.0 * w / 15, 2.05 * h / 10.7, 0.145, YOUNG, ink, wide=0.71, bold=0.02)
    s.text(["NOT NECESSARILY"], 10.9 * w / 15, 9.15 * h / 10.7, 0.026, JOST, ink, axes=[600])
    s.text(["TO SCALE."], 10.8 * w / 15, 9.5 * h / 10.7, 0.026, JOST, ink, axes=[600])
    s.disc(3.45 * w / 15, 8.62 * h / 10.7, 0.032, 0.02, (238, 206, 50))
    return s


def noughts():
    s = Sign(0.7, 0.62, 110, (222, 176, 34))
    for i in range(3):
        for j, kind in enumerate(("OX", "XO", "OO")[i % 3] + "X"):
            x, y = 0.12 + 0.23 * i, 0.1 + 0.21 * j
            if kind == "O":
                s.disc(x, y, 0.07, 0.07, (30, 28, 24))
                s.disc(x, y, 0.04, 0.04, (222, 176, 34))
            else:
                for a, b in ((-1, 1), (1, -1)):
                    s.on.line(s.at([(x - 0.06, y + 0.06 * a), (x + 0.06, y + 0.06 * b)]), fill=(30, 28, 24), width=round(0.03 * s.k))
        if i:
            s.on.line(s.at([(0.23 * i + 0.005, 0), (0.23 * i + 0.005, 0.62)]), fill=(60, 48, 24), width=round(0.02 * s.k))
    return s


def battery():
    """The board on the State Battery's fence, with a drawing of its stamps. The telephone number
    and the history under the drawing are too small in the photo to read."""
    w, h = 1.85, 0.95
    paper, wine, ink, line = (240, 218, 126), (104, 26, 46), (44, 36, 54), (202, 172, 92)
    s = Sign(w, h, 220, paper)
    s.text(["BRIGHT STATE BATTERY"], 0.645, 0.13, 0.043, BESLEY, (74, 62, 92), wide=0.69, axes=[600])
    for words, y, wide in (("HISTORIC GOLD ORE", 0.25, 1.13), ("CRUSHING MACHINE", 0.375, 1.11), ("AND MUSEUM", 0.5, 0.74)):
        for d, colour in ((0.007, (226, 158, 142)), (0, wine)):
            s.text([words], 0.645 + d, y + d, 0.074, BESLEY, colour, wide=wide, axes=[760])
    for x, tip in ((0.22, 0.08), (1.07, 1.21)):
        s.shape([(x, 0.49), (x, 0.51), (tip, 0.501), (tip, 0.499)], wine)
    s.on.rounded_rectangle(s.at([(0.07, 0.62), (1.22, 0.91)]), radius=round(0.05 * s.k), outline=line, width=round(0.006 * s.k))
    s.text(["FOR SITE GROUP TOURS CONTACT"], 0.645, 0.7, 0.04, BESLEY, wine, wide=0.93, axes=[600])
    s.text(["BRIGHT VISITOR INFORMATION CENTRE"], 0.645, 0.775, 0.04, BESLEY, wine, wide=1.08, axes=[600])
    rng = np.random.default_rng(31)
    greyed(s, 0.4, 0.89, 0.85, 0.86, 0.05, [wine], rng, 0.024)
    s.on.rounded_rectangle(s.at([(1.27, 0.09), (1.77, 0.91)]), radius=round(0.05 * s.k), outline=line, width=round(0.006 * s.k))
    at = lambda points: [(1.27 + (x - 970) * 0.00149, 0.125 + (y - 270) * 0.00142) for x, y in points]  # noqa: E731
    for points, wide in (([(1082, 295), (1062, 570)], 10), ([(1206, 285), (1192, 575)], 14), ([(1082, 303), (1206, 303)], 7), ([(1072, 430), (1200, 430)], 9), ([(1065, 487), (1195, 487)], 24),
                         ([(1066, 545), (1150, 545), (1165, 500)], 7), ([(1012, 605), (1040, 565), (1150, 572), (1100, 610), (1012, 605)], 6), ([(1120, 632), (1222, 566)], 11), ([(1192, 480), (1210, 575)], 9), ([(1065, 387), (1210, 360)], 6),
                         *(([(x, 272), (x - 3, 480)], 6) for x in (1108, 1124, 1140, 1156, 1172)), *(([(x - 8, 372 - i * 3), (x + 6, 352 - i * 3)], 9) for i, x in enumerate((1108, 1124, 1140, 1156, 1172)))):
        s.on.line(s.at(at(points)), fill=ink, width=round(wide * 0.00145 * s.k), joint="curve")
    for x in (1082, 1122):
        s.shape(at([(x, 512), (x + 28, 512), (x + 28, 530), (x, 530)]), ink)
    (x, y), = at([(1232, 357)])
    s.disc(x, y, 0.042, 0.045, ink)
    s.disc(x, y, 0.034, 0.037, paper)
    for a in np.linspace(0, math.pi, 4, endpoint=False):
        s.on.line(s.at([(x - 0.036 * math.cos(a), y - 0.039 * math.sin(a)), (x + 0.036 * math.cos(a), y + 0.039 * math.sin(a))]), fill=ink, width=round(0.012 * s.k))
    greyed(s, 1.31, 1.73, 0.715, 0.87, 0.036, [(96, 74, 66)], rng, 0.013)
    return worn(s, 14, 0.08)


def opening():
    """When the battery is open, on its gate."""
    w, h = 0.72, 0.7
    s = Sign(w, h, 230, (232, 214, 150))
    for word, y, r, step, high in (("BATTERY", 0.66, 0.53, 0.165, 0.1), ("OPEN", 0.83, 0.61, 0.155, 0.095)):
        for bold, colour in ((0.3, (26, 24, 20)), (0.0, (150, 134, 78))):
            for i, letter in enumerate(word):
                a = (i - (len(word) - 1) / 2) * step
                s.text([letter], 0.36 + r * math.sin(a), y - r * math.cos(a), high, ARCHIVO, colour, bold=bold, turn=-math.degrees(a))
    for words, y, high, wide, colour in (("SECOND AND LAST SATURDAY", 0.315, 0.027, 0.52, (196, 104, 40)), ("IN THE MONTH", 0.375, 0.046, 0.52, (30, 28, 26)), ("2 PM - 4 PM", 0.445, 0.046, 0.42, (30, 28, 26)), ("CLOSED JUNE,", 0.515, 0.037, 0.4, (30, 28, 26)), ("JULY AND AUGUST", 0.575, 0.037, 0.48, (30, 28, 26))):
        s.text([words], 0.36, y, high, JOST, colour, wide=wide, axes=[700])
    return worn(s, 15, 0.12)


def mystic():
    """The bike park's name beside its mark, a fox's face with a mountain in it."""
    w, h = 2.35, 1.28
    black, white = (15, 15, 17), (240, 242, 242)
    s = Sign(w, h, 150, black)
    at = lambda points: [(0.14 + (x - 143) * 0.00455, 0.22 + (y - 212) * 0.0044) for x, y in points]  # noqa: E731
    s.shape(at([(143, 212), (215, 272), (287, 212), (292, 357), (228, 405), (150, 357)]), white)
    s.shape(at([(154, 238), (156, 328), (206, 284)]), black)
    s.shape(at([(163, 344), (270, 254), (277, 250), (279, 262), (222, 312), (240, 318), (194, 356), (201, 361), (187, 364)]), black)
    s.shape(at([(196, 367), (228, 389), (281, 349), (280, 340), (228, 380), (204, 361)]), black)
    s.text([*"MYSTIC"], 1.6, 0.68, 0.29, JOST, white, wide=1.24, axes=[600], track=0.12)
    s.shape([(0.98 + 0.045, 0.535), (0.98 + 0.045, 0.825), (0.98 + 0.075, 0.825), (0.98 + 0.075, 0.535)], white)
    return s


def beam():
    """The same name as it is cut into the great M."""
    s = Sign(1.5, 0.24, 130, (20, 17, 16), cut=True)
    s.text([*"MYSTIC"], 0.75, 0.12, 0.2, JOST, (20, 17, 16), wide=1.42, axes=[600], track=0.45, cut=True)
    return s


def ride(kind):
    """The panels beside it: what to know, the map of the trails, and the way in. Their small print is left as lines."""
    black, white, green, red = (20, 21, 23), (226, 228, 228), (36, 104, 56), (186, 62, 66)
    rng = np.random.default_rng({"rules": 41, "map": 42, "pass": 43}[kind])
    if kind == "rules":
        s = Sign(1.0, 1.1, 190, black)
        s.text(["WELCOME TO MYSTIC"], 0.27, 0.06, 0.035, JOST, white, wide=0.44, axes=[700])
        greyed(s, 0.05, 0.49, 0.13, 0.82, 0.032, [(170, 172, 172)], rng, 0.011)
        for i in range(4):
            s.disc(0.1 + 0.112 * i, 0.97, 0.042, 0.042, white)
            s.disc(0.1 + 0.112 * i, 0.97, 0.022, 0.022, black)
        s.on.rectangle(s.at([(0.55, 0.08), (0.96, 0.36)]), fill=(120, 74, 40))
        for x in (0.6, 0.71, 0.84):
            s.shape([(x, 0.08), (x + 0.05, 0.08), (x + 0.03, 0.36), (x - 0.01, 0.36)], (206, 178, 140))
        greyed(s, 0.57, 0.94, 0.42, 0.5, 0.036, [(190, 192, 192)], rng, 0.012)
        for y0, y1, colour in ((0.53, 0.74, green), (0.78, 1.05, red)):
            s.on.rectangle(s.at([(0.55, y0), (0.96, y1)]), fill=colour)
            greyed(s, 0.58, 0.93, y0 + 0.04, y1 - 0.02, 0.036, [white], rng, 0.012)
    elif kind == "map":
        s = Sign(1.0, 1.1, 190, (24, 27, 30))
        for k in range(26):
            a, x, y = rng.uniform(0, 2 * math.pi), rng.uniform(0.12, 0.88), rng.uniform(0.12, 1.0)
            run = [(x, y)]
            for _ in range(26):
                a += rng.normal(0, 0.55)
                x, y = min(0.95, max(0.05, x + 0.024 * math.cos(a))), min(1.05, max(0.06, y + 0.03 * math.sin(a)))
                run.append((x, y))
            s.on.line(s.at(run), fill=[(206, 210, 212), (150, 156, 160), (92, 132, 196), (96, 168, 104)][min(3, int(rng.exponential(0.9)))], width=round(0.008 * s.k), joint="curve")
        s.on.rectangle(s.at([(0, 0), (0.14, 0.09)]), fill=(200, 44, 40))
        greyed(s, 0.06, 0.4, 0.95, 1.05, 0.034, [white], rng, 0.011)
    else:
        s = Sign(1.35, 0.85, 190, black)
        s.on.rectangle(s.at([(0, 0.08), (1.02, 0.6)]), fill=(74, 30, 26))
        s.shape([(0, 0.6), (0, 0.44), (0.3, 0.3), (0.62, 0.42), (1.02, 0.25), (1.02, 0.6)], (34, 24, 24))
        s.on.rectangle(s.at([(0, 0), (1.02, 0.08)]), fill=(46, 82, 160))
        greyed(s, 0.05, 0.98, 0.04, 0.05, 0.04, [white], rng, 0.022)
        s.on.rectangle(s.at([(0.09, 0.17), (0.34, 0.56)]), fill=white)
        greyed(s, 0.12, 0.31, 0.21, 0.54, 0.05, [(60, 62, 64)], rng, 0.014)
        s.text(["MYSTIC"], 0.78, 0.2, 0.085, JOST, white, wide=0.42, axes=[600])
        s.on.rectangle(s.at([(0, 0.6), (1.02, 0.63)]), fill=white)
        greyed(s, 0.05, 0.55, 0.68, 0.81, 0.036, [(170, 172, 172)], rng, 0.012)
        s.on.rectangle(s.at([(1.02, 0), (1.35, 0.85)]), fill=green)
        s.on.rectangle(s.at([(0.62, 0.63), (1.03, 0.85)]), fill=green)
        greyed(s, 1.06, 1.31, 0.07, 0.8, 0.036, [white], rng, 0.012)
        greyed(s, 0.66, 1.0, 0.69, 0.82, 0.04, [white], rng, 0.014)
    return s


def turning():
    s = Sign(0.42, 0.5, 230, (236, 236, 238))
    s.on.rounded_rectangle(s.at([(0.01, 0.01), (0.41, 0.49)]), radius=round(0.025 * s.k), outline=(60, 60, 66), width=round(0.004 * s.k))
    s.text(["P"], 0.212, 0.135, 0.09, ARCHIVO, (28, 28, 30))
    s.on.ellipse(s.at([(0.115, 0.04), (0.305, 0.23)]), outline=(186, 30, 34), width=round(0.018 * s.k))
    s.on.line(s.at([(0.146, 0.071), (0.274, 0.199)]), fill=(186, 30, 34), width=round(0.018 * s.k))
    for words, y, high, wide in (("NO", 0.28, 0.04, 0.09), ("PARKING", 0.345, 0.045, 0.31), ("TURNING AREA", 0.41, 0.024, 0.29), ("ONLY", 0.448, 0.024, 0.1)):
        s.text([words], 0.21, y, high, ARCHIVO if y < 0.4 else JOST, (38, 36, 40) if y < 0.4 else (150, 40, 44), wide=wide, **({} if y < 0.4 else {"axes": [600]}))
    return s


def signs():
    return {
        "pub": pub(), "slab": slab(), "wandi": saw([("Welcome", 0.075), ("to the", 0.055), ("Wandi", 0.085)]), "place": saw([("It's the", 0.06), ("Place", 0.085), ("to be", 0.06)]),
        "chalk1": chalkboard(7), "chalk2": chalkboard(8), "poster1": poster(1, (226, 220, 200), (150, 52, 40)), "poster2": poster(2, (208, 222, 226), (40, 84, 130)), "poster3": poster(3, (236, 214, 120), (50, 60, 44)),
        "panel": panel(), "shop": shop(), "snow-red": plaque((186, 24, 40), NAVY, board=True), "snow-blue": plaque((50, 122, 196), SCARLET, board=True), "snow-yellow": plaque((206, 164, 40), NAVY, board=True), "snow-green": plaque((24, 112, 72), SCARLET),
        "snow-pink": plaque((196, 38, 76), (26, 92, 58)), "snow-sky": plaque((112, 164, 208), SCARLET, w=0.82), "apple-green": apple((92, 162, 158)), "apple-red": apple((178, 46, 60)), "tiled": tiled(),
        "flag-green": feather((70, 128, 38), "FRESH PRODUCE"), "flag-blue": feather((24, 100, 190), "ALPINE CIDER"), "flag-red": feather((176, 14, 26), "APPLES", 0.24, 0.13, 0.9), "flag-black": feather((20, 21, 28)),
        "welcome": welcome(), "entry": entry(), "stencil": stencil(), "acres": acres(), "entrance": plate("ENTRANCE", 0.74), "dining": dining(), "parking": parking(), "school": school(), "hall": hall(), "library": library(), "park": park(), "noughts": noughts(),
        "walk-name": walk([("DIGGINGS WALK", 0.135, 0.098, 1.0), ("MEDIUM DIFFICULTY", 0.265, 0.048, 0.7)]),
        "walk-more": walk([("FULL CIRCUIT - 2.5 HOURS", 0.085, 0.048, 0.84), ("SHORTER SECTIONS POSSIBLE", 0.18, 0.048, 0.97), ("STURDY FOOTWEAR REQUIRED", 0.275, 0.048, 0.99)]),
        "bush": routed("BUSH TRACK TO P.O.", 0.98), "swing": routed("VIA SWING BRIDGE", 0.86), "to-diggings": blade("THE DIGGINGS", (222, 210, 176), (72, 46, 34), 0.62), "to-bridge": blade("CHINESE BRIDGE", (32, 78, 170), (236, 238, 240), 0.7),
        "diggings": diggings(), "battery": battery(), "opening": opening(),
        "mystic": mystic(), "beam": beam(), "rules": ride("rules"), "map": ride("map"), "pass": ride("pass"), "turning": turning(),
    }


def step():
    drawn = signs()
    sheet = Image.new("RGBA", SHEET, (0, 0, 0, 0))
    at, x, y, row = {}, GAP, GAP, 0
    for name, s in sorted(drawn.items(), key=lambda kv: (-kv[1].px[1], kv[0])):
        w, h = s.px
        if x + w + GAP > SHEET[0]:
            x, y, row = GAP, y + row + 2 * GAP, 0
        assert y + h + GAP <= SHEET[1], "the signs no longer fit on one sheet"
        im = np.asarray(s.picture())
        # Edges carry on into the gap, or a sign would pick up its neighbours from far away.
        sheet.paste(Image.fromarray(np.pad(im, ((GAP, GAP), (GAP, GAP), (0, 0)), mode="edge")), (x - GAP, y - GAP))
        at[name] = [x, y, w, h, *(round(v, 3) for v in s.size)]
        x, row = x + w + 2 * GAP, max(row, h)
    buf = BytesIO()
    sheet.save(buf, "WEBP", lossless=True, exact=True, quality=100, method=6)
    pack.write("signs.webp", buf.getvalue())
    return {"signs": {"file": "signs.webp", "size": list(SHEET), "at": at}}
