"""Painted leaf-card atlas and the tileable bark normal map (numpy only; no Blender API needed).

    public/textures/leafcards.png   1024 x 1024 RGBA, straight alpha, leaf colour bled into the margin
    public/textures/bark_n.png      512 x 512 tangent-space normal map (OpenGL: +Y = up), tileable

Atlas layout (FIXED: other generators map cards onto these cells; UV origin bottom-left)

    +---------------------------+---------------------------+
    | JADE  u 0..0.5  v 0.5..1  | NEW   u 0.5..1  v 0.5..1  |   twig enters at the BOTTOM centre of the
    | jade cluster, forking twig| lighter new-growth cluster|   cell, the cluster fans upward
    +---------------------------+---------------------------+
    | VINE  u 0..0.5  v 0..0.5  | FERN  u 0.5..1  v 0..0.5  |   VINE: stems enter at the TOP edge and hang
    | hanging strands           | fern frond + coral spray  |   FERN: stems rise from the BOTTOM edge
    +---------------------------+---------------------------+

Inside a cell (sub-rectangles that are safe to use on their own):
    VINE   main strand centred on u = 0.25 (cell-u 0.36..0.64) runs the full height; shorter side
           strands at cell-u 0.20 and 0.80.
    FERN   cell-u 0..0.62 is fern fronds only; the coral blossom spray stands in cell-u 0.62..1.

Albedo is multiplied by the mesh's `Col` in game, so the painting is kept mid-bright: three or four
clean jade values per cell, each leaf one shape with a midrib and one light-to-dark gradient.
"""
from __future__ import annotations

import math
import random
import struct
import zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
TEXTURES = ROOT / "public" / "textures"

SS = 2  # supersampling
CELL = 512 * SS  # working pixels per atlas cell

UV_JADE = (0.0, 0.5, 0.5, 1.0)
UV_NEW = (0.5, 0.5, 1.0, 1.0)
UV_VINE = (0.0, 0.0, 0.5, 0.5)
UV_FERN = (0.5, 0.0, 1.0, 0.5)
UV_VINE_MAIN = (0.18, 0.0, 0.32, 0.5)  # the centre strand alone
UV_FERN_ONLY = (0.5, 0.0, 0.81, 0.5)  # fronds without the blossom spray
UV_BLOSSOM_ONLY = (0.81, 0.0, 1.0, 0.5)


def _rgb(h: str):
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


# tone ladders: back (shaded) -> front (lit). Each entry = (base colour, tip colour, midrib colour)
JADE = [
    (_rgb("356F55"), _rgb("44855F"), _rgb("5E9C73")),
    (_rgb("42845D"), _rgb("5C9E6B"), _rgb("7DB683")),
    (_rgb("569A66"), _rgb("7AB878"), _rgb("A2D194")),
    (_rgb("6CAE70"), _rgb("9ACD86"), _rgb("C2E3A4")),
]
NEW = [
    (_rgb("6C9A4B"), _rgb("86B255"), _rgb("A9CC73")),
    (_rgb("82AE50"), _rgb("A4C85F"), _rgb("C6DE86")),
    (_rgb("9AC258"), _rgb("BEDA6E"), _rgb("DDEB9A")),
    (_rgb("B2D265"), _rgb("D6E684"), _rgb("EEF3B4")),
]
VINE = [
    (_rgb("357562"), _rgb("438A6C"), _rgb("62A385")),
    (_rgb("418A6B"), _rgb("5BA57C"), _rgb("82BF98")),
    (_rgb("55A078"), _rgb("79BC8C"), _rgb("A4D6A8")),
    (_rgb("6AB384"), _rgb("97CF9C"), _rgb("C0E5B6")),
]
FERN = [
    (_rgb("3B7A4E"), _rgb("4D9058"), _rgb("6FA970")),
    (_rgb("4A8E55"), _rgb("66A862"), _rgb("8DC282")),
    (_rgb("5FA45C"), _rgb("84C070"), _rgb("AEDA92")),
]
CORAL = [
    (_rgb("D9604E"), _rgb("F0826A"), _rgb("FBB79C")),
    (_rgb("E66E58"), _rgb("F79478"), _rgb("FFCDB0")),
]
TWIG = (_rgb("6A5A3E"), _rgb("8C7A52"))
TWIG_GREEN = (_rgb("5C7A4A"), _rgb("86A562"))
POLLEN = _rgb("F6D889")


class Canvas:
    """Straight-alpha RGBA float canvas with an 'over' brush. y runs DOWN (image rows)."""

    def __init__(self, n: int) -> None:
        self.n = n
        self.rgb = np.zeros((n, n, 3), np.float32)
        self.a = np.zeros((n, n), np.float32)

    def over(self, x0: int, y0: int, col: np.ndarray, alpha: np.ndarray) -> None:
        h, w = alpha.shape
        d_rgb = self.rgb[y0 : y0 + h, x0 : x0 + w]
        d_a = self.a[y0 : y0 + h, x0 : x0 + w]
        out_a = alpha + d_a * (1 - alpha)
        safe = np.maximum(out_a, 1e-6)[..., None]
        d_rgb[...] = (col * alpha[..., None] + d_rgb * (d_a * (1 - alpha))[..., None]) / safe
        d_a[...] = out_a

    def shade(self, x0: int, y0: int, k: np.ndarray) -> None:
        """Multiply what is already painted (a soft contact shadow under the next leaf)."""
        h, w = k.shape
        self.rgb[y0 : y0 + h, x0 : x0 + w] *= k[..., None]

    def window(self, cx0, cy0, cx1, cy1, pad):
        x0 = max(0, int(math.floor(min(cx0, cx1) - pad)))
        y0 = max(0, int(math.floor(min(cy0, cy1) - pad)))
        x1 = min(self.n, int(math.ceil(max(cx0, cx1) + pad)))
        y1 = min(self.n, int(math.ceil(max(cy0, cy1) + pad)))
        if x1 <= x0 or y1 <= y0:
            return None
        ys, xs = np.mgrid[y0:y1, x0:x1].astype(np.float32)
        return x0, y0, xs + 0.5, ys + 0.5


def _sstep(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


LIGHT = np.array([-0.55, -0.83], np.float32)  # light comes from the upper-left of the image


def leaf(cv: Canvas, p, ang: float, length: float, width: float, tones, bend: float = 0.0, shape=(0.55, 0.95), shadow: float = 0.2, rib: float = 1.0) -> None:
    """One clean leaf: a pointed blade with a midrib and one light-to-dark gradient.
    p = petiole end (px), ang = direction (radians, 0 = +x, y down), width = full width."""
    c_base, c_tip, c_rib = tones
    dx, dy = math.cos(ang), math.sin(ang)
    px, py = -dy, dx
    tip = (p[0] + dx * length, p[1] + dy * length)
    win = cv.window(p[0], p[1], tip[0], tip[1], width * 0.75 + abs(bend) + 10)
    if win is None:
        return
    x0, y0, xs, ys = win
    rx, ry = xs - p[0], ys - p[1]
    t = (rx * dx + ry * dy) / length
    s = rx * px + ry * py - bend * 4 * t * (1 - t)
    a_, b_ = shape
    tm = a_ / (a_ + b_)
    norm = (tm**a_) * ((1 - tm) ** b_)
    tc = np.clip(t, 0, 1)
    half = (width * 0.5) * (tc**a_) * ((1 - tc) ** b_) / norm
    d = np.abs(s) - half
    edge = 1.3 * SS
    alpha = np.clip(0.5 - d / edge, 0, 1) * (t > -0.01) * (t < 1.01)
    if not alpha.any():
        return
    # contact shadow on what lies beneath (offset away from the light)
    if shadow > 0:
        off = 5.0 * SS
        rx2, ry2 = rx + LIGHT[0] * off, ry + LIGHT[1] * off
        t2 = (rx2 * dx + ry2 * dy) / length
        s2 = rx2 * px + ry2 * py - bend * 4 * t2 * (1 - t2)
        t2c = np.clip(t2, 0, 1)
        half2 = (width * 0.5) * (t2c**a_) * ((1 - t2c) ** b_) / norm
        sh = np.clip(0.5 - (np.abs(s2) - half2) / (6.0 * SS), 0, 1) * (t2 > 0) * (t2 < 1)
        cv.shade(x0, y0, 1 - shadow * sh)
    # the blade: base -> tip gradient, the half that faces the light is a step lighter
    g = _sstep(0.05, 0.95, tc)[..., None]
    col = c_base * (1 - g) + c_tip * g
    side = float(px * LIGHT[0] + py * LIGHT[1])  # >0: +s half faces the light
    sgn = np.sign(side) if abs(side) > 0.05 else 0.0
    lit = _sstep(-0.12, 0.12, s * sgn / np.maximum(half, 1.0))[..., None]
    col = col * (0.93 + 0.13 * lit)
    # soft roll-off toward the shaded edge, a thin brighter rim on the lit edge
    rel = np.clip(np.abs(s) / np.maximum(half, 1.0), 0, 1)
    col = col * (1 - 0.10 * (_sstep(0.55, 1.0, rel) * (1 - lit[..., 0]))[..., None])
    # midrib: a clean tapering line
    if rib > 0:
        rw = (1.1 + 1.5 * (1 - tc)) * SS * 0.5 * rib * max(0.7, min(1.4, width / (90 * SS / 2)))
        m = np.clip(1.0 - (np.abs(s) - rw) / (0.9 * SS), 0, 1) * (1 - _sstep(0.82, 0.97, tc)) * 0.75
        col = col * (1 - m[..., None]) + c_rib * m[..., None]
    cv.over(x0, y0, col, alpha.astype(np.float32))


def stroke(cv: Canvas, pts, w0: float, w1: float, tones, shadow: float = 0.0) -> None:
    """A tapering twig along a polyline (round joints)."""
    c_dark, c_light = tones
    n = len(pts)
    for i in range(n - 1):
        a, b = pts[i], pts[i + 1]
        wa = w0 + (w1 - w0) * i / (n - 1)
        wb = w0 + (w1 - w0) * (i + 1) / (n - 1)
        win = cv.window(a[0], a[1], b[0], b[1], max(wa, wb) + 4)
        if win is None:
            continue
        x0, y0, xs, ys = win
        vx, vy = b[0] - a[0], b[1] - a[1]
        L2 = max(vx * vx + vy * vy, 1e-6)
        t = np.clip(((xs - a[0]) * vx + (ys - a[1]) * vy) / L2, 0, 1)
        qx, qy = a[0] + vx * t, a[1] + vy * t
        ex, ey = xs - qx, ys - qy
        d = np.sqrt(ex * ex + ey * ey)
        r = (wa + (wb - wa) * t) * 0.5
        alpha = np.clip(0.5 - (d - r) / (1.2 * SS), 0, 1)
        if not alpha.any():
            continue
        k = np.clip(0.5 + 0.5 * (ex * LIGHT[0] + ey * LIGHT[1]) / np.maximum(r, 0.5), 0, 1)[..., None]
        col = c_dark * (1 - k) + c_light * k
        cv.over(x0, y0, col, alpha.astype(np.float32))


def _curve(p, ang, length, curl, steps):
    """Polyline from p heading `ang`, turning by `curl` radians in total."""
    pts = [tuple(p)]
    x, y = p
    for i in range(steps):
        a = ang + curl * (i + 0.5) / steps
        x += math.cos(a) * length / steps
        y += math.sin(a) * length / steps
        pts.append((x, y))
    return pts, ang + curl


def _inside(p, x0, y0, m):
    return x0 + m <= p[0] <= x0 + CELL - m and y0 + m <= p[1] <= y0 + CELL - m


# ---------------------------------------------------------------------------------------------
# cell painters. (ox, oy) = top-left of the cell in working pixels.


def _cluster(cv: Canvas, ox: int, oy: int, tones, seed: int, leaf_len: float, leaf_w: float, twig_tones) -> None:
    """A leaf cluster on a forking twig. Twig enters at the bottom centre and fans upward."""
    r = random.Random(seed)
    u = CELL / 1024.0
    twigs = []  # (pts, w0, w1)
    leaves = []  # (depth, p, ang, len, w, bend)
    margin = 22 * u

    def add_leaf(p, ang, scale, depth):
        L = leaf_len * scale * r.uniform(0.88, 1.12) * u
        W = leaf_w * scale * r.uniform(0.9, 1.1) * u
        # keep the tip inside the cell: shorten, then give up
        for _ in range(5):
            tip = (p[0] + math.cos(ang) * L, p[1] + math.sin(ang) * L)
            side = (p[0] + math.cos(ang) * L * 0.4 - math.sin(ang) * W * 0.5, p[1] + math.sin(ang) * L * 0.4 + math.cos(ang) * W * 0.5)
            side2 = (p[0] + math.cos(ang) * L * 0.4 + math.sin(ang) * W * 0.5, p[1] + math.sin(ang) * L * 0.4 - math.cos(ang) * W * 0.5)
            if _inside(tip, ox, oy, margin) and _inside(side, ox, oy, margin * 0.6) and _inside(side2, ox, oy, margin * 0.6):
                leaves.append((depth, p, ang, L, W, r.uniform(-0.12, 0.12) * L))
                return True
            L *= 0.86
            W *= 0.9
        return False

    def grow(p, ang, length, width, level, side0):
        steps = max(3, int(length / (70 * u)))
        pts, end_ang = _curve(p, ang, length, r.uniform(-0.35, 0.35), steps)
        twigs.append((pts, width, max(2.5 * u, width * 0.45)))
        side = side0
        for i in range(1, len(pts)):
            q = pts[i]
            a_here = math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0])
            f = i / (len(pts) - 1)
            if i == len(pts) - 1:
                break
            # a side twig forks off (plausible branching: never from the first node)
            if level < 2 and i >= 1 and r.random() < (0.62 if level == 0 else 0.4):
                fa = a_here + side * r.uniform(0.55, 0.85)
                grow(q, fa, length * r.uniform(0.5, 0.68) * (1 - 0.25 * f), width * 0.62, level + 1, -side)
            else:
                la = a_here + side * r.uniform(0.75, 1.15)
                pet, _ = _curve(q, la, 16 * u, 0, 1)
                twigs.append((pet, 3.2 * u, 2.4 * u))
                add_leaf(pet[-1], la + r.uniform(-0.1, 0.1), 0.78 + 0.25 * f, r.random() * 0.6 + level * 0.12)
            side = -side
        # terminal trio
        q = pts[-1]
        add_leaf(q, end_ang + r.uniform(-0.08, 0.08), 1.0, 0.75 + r.random() * 0.25)
        for s in (-1, 1):
            add_leaf(q, end_ang + s * r.uniform(0.55, 0.8), 0.82, 0.45 + r.random() * 0.3)

    base = (ox + CELL * 0.5, oy + CELL - 6 * u)
    grow(base, -math.pi / 2 + r.uniform(-0.06, 0.06), CELL * 0.60, 15 * u, 0, r.choice((-1, 1)))
    # two low side shoots so the bottom corners are not empty
    grow((base[0], base[1] - CELL * 0.07), -math.pi / 2 - 1.08, CELL * 0.40, 9 * u, 1, 1)
    grow((base[0], base[1] - CELL * 0.10), -math.pi / 2 + 1.10, CELL * 0.40, 9 * u, 1, -1)
    grow((base[0], base[1] - CELL * 0.22), -math.pi / 2 - 0.62, CELL * 0.30, 7 * u, 2, -1)
    grow((base[0], base[1] - CELL * 0.25), -math.pi / 2 + 0.60, CELL * 0.30, 7 * u, 2, 1)
    # fill pass: wherever the fan is still thin, hang one more leaf from the nearest twig node
    for tw in twigs:
        stroke(cv, tw[0], tw[1], tw[2], twig_tones)
    leaves.sort(key=lambda l: l[0])
    n_t = len(tones)
    for depth, p, ang, L, W, bend in leaves:
        ti = min(n_t - 1, int(depth * n_t))
        leaf(cv, p, ang, L, W, tones[ti], bend=bend, shadow=0.24)


def paint_jade(cv, ox, oy):
    _cluster(cv, ox, oy, JADE, seed=11, leaf_len=215, leaf_w=98, twig_tones=TWIG)


def paint_new(cv, ox, oy):
    _cluster(cv, ox, oy, NEW, seed=29, leaf_len=200, leaf_w=84, twig_tones=TWIG_GREEN)


def paint_vine(cv, ox, oy):
    """Hanging strands: stems enter at the TOP edge, leaves alternate down, shrinking to the tip."""
    r = random.Random(5)
    u = CELL / 1024.0

    def strand(cx, length, sway, scale, seed_side):
        steps = max(5, int(length / (58 * u * scale)))
        pts = [(cx, oy - 4 * u)]
        for i in range(1, steps + 1):
            f = i / steps
            x = cx + math.sin(f * math.pi * 1.6 + sway) * 26 * u * scale * (0.3 + f)
            pts.append((x, oy + f * length))
        stroke(cv, pts, 6.5 * u * scale, 2.2 * u, TWIG_GREEN)
        side = seed_side
        items = []
        for i in range(1, len(pts)):
            f = i / (len(pts) - 1)
            q = pts[i]
            a_here = math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0])
            la = a_here - side * r.uniform(0.75, 1.1)
            L = (150 - 62 * f) * u * scale * r.uniform(0.9, 1.1)
            W = L * r.uniform(0.60, 0.70)
            pet, _ = _curve(q, la, 12 * u, 0, 1)
            stroke(cv, pet, 2.6 * u, 2.0 * u, TWIG_GREEN)
            items.append((r.random(), pet[-1], la + side * 0.35, L, W))
            side = -side
        # the tip: a pair of small young leaves
        q = pts[-1]
        items.append((0.9, q, math.pi / 2 + 0.25, 62 * u * scale, 36 * u * scale))
        items.append((0.95, q, math.pi / 2 - 0.4, 50 * u * scale, 30 * u * scale))
        items.sort(key=lambda t: t[0])
        for depth, p, ang, L, W in items:
            ti = min(len(VINE) - 1, int(depth * len(VINE)))
            leaf(cv, p, ang, L, W, VINE[ti], bend=0.0, shape=(0.42, 0.85), shadow=0.22)

    # back strands first (darker, shorter), then the three the layout promises
    strand(ox + CELL * 0.35, CELL * 0.44, 3.1, 0.74, -1)
    strand(ox + CELL * 0.66, CELL * 0.72, 0.9, 0.80, 1)
    strand(ox + CELL * 0.07, CELL * 0.38, 1.7, 0.66, 1)
    strand(ox + CELL * 0.93, CELL * 0.34, 0.2, 0.66, -1)
    strand(ox + CELL * 0.20, CELL * 0.66, 0.4, 0.96, 1)
    strand(ox + CELL * 0.80, CELL * 0.52, 2.2, 0.92, -1)
    strand(ox + CELL * 0.50, CELL * 0.92, 1.2, 1.18, 1)


def paint_fern(cv, ox, oy):
    """Fern fronds (cell-u 0..0.62) and a coral blossom spray (cell-u 0.62..1), stems at the BOTTOM."""
    r = random.Random(17)
    u = CELL / 1024.0

    def frond(base, ang, length, curl, tone_i, width):
        steps = 22
        pts, _ = _curve(base, ang, length, curl, steps)
        stroke(cv, pts, 6 * u, 2 * u, TWIG_GREEN)
        for i in range(2, len(pts) - 1):
            f = i / (len(pts) - 1)
            a_here = math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0])
            L = width * (math.sin(math.pi * (0.12 + 0.88 * f) ** 0.8) ** 0.8) * u
            if L < 14 * u:
                continue
            for s in (-1, 1):
                la = a_here + s * (1.15 - 0.3 * f)
                if not _inside((pts[i][0] + math.cos(la) * L, pts[i][1] + math.sin(la) * L), ox, oy, 14 * u):
                    L2 = L * 0.7
                else:
                    L2 = L
                ti = min(len(FERN) - 1, max(0, tone_i + (1 if (s * math.sin(la) < 0) else 0)))
                leaf(cv, pts[i], la, L2, L2 * 0.30, FERN[ti], bend=s * L2 * 0.06, shape=(0.35, 0.8), shadow=0.16, rib=0.6)
        leaf(cv, pts[-2], math.atan2(pts[-1][1] - pts[-2][1], pts[-1][0] - pts[-2][0]), 46 * u, 15 * u, FERN[min(2, tone_i + 1)], shape=(0.4, 0.8), shadow=0.1, rib=0.5)

    bx = ox + CELL * 0.31
    by = oy + CELL - 6 * u
    frond((bx, by), -math.pi / 2 - 0.62, CELL * 0.50, -0.75, 0, 150)   # back left, arching over
    frond((bx, by), -math.pi / 2 + 0.50, CELL * 0.50, 0.60, 0, 140)    # back right
    frond((bx, by), -math.pi / 2 - 0.16, CELL * 0.86, -0.30, 1, 180)   # the tall centre frond
    frond((bx, by), -math.pi / 2 + 0.20, CELL * 0.62, 0.42, 1, 150)

    # blossom spray: one stem, forking, leaves below, five coral flowers
    sx = ox + CELL * 0.81
    stem, end_a = _curve((sx, by), -math.pi / 2 + 0.04, CELL * 0.50, -0.10, 6)
    stroke(cv, stem, 7 * u, 3.2 * u, TWIG_GREEN)
    forks = []
    for i, (fa, fl) in enumerate(((-0.55, 0.30), (0.55, 0.26), (-0.22, 0.40), (0.30, 0.36), (0.02, 0.22))):
        src = stem[3 + (i % 3)] if i < 4 else stem[-1]
        pts, _ = _curve(src, end_a + fa, CELL * fl, fa * 0.5, 4)
        stroke(cv, pts, 4 * u, 2.4 * u, TWIG_GREEN)
        forks.append(pts[-1])
    for i, (q, la, sc) in enumerate(((stem[1], -math.pi / 2 - 1.0, 1.0), (stem[2], -math.pi / 2 + 1.05, 0.95), (stem[3], -math.pi / 2 - 0.85, 0.85), (stem[4], -math.pi / 2 + 0.9, 0.8))):
        leaf(cv, q, la, 150 * u * sc, 62 * u * sc, FERN[1 + (i % 2)], bend=8 * u, shadow=0.2)

    def flower(c, radius, tone, rot):
        for k in range(5):
            a = rot + k * 2 * math.pi / 5
            leaf(cv, (c[0] + math.cos(a) * radius * 0.10, c[1] + math.sin(a) * radius * 0.10), a, radius, radius * 0.78, tone, shape=(0.75, 0.42), shadow=0.14, rib=0.0)
        win = cv.window(c[0], c[1], c[0], c[1], radius * 0.3)
        if win:
            x0, y0, xs, ys = win
            d = np.sqrt((xs - c[0]) ** 2 + (ys - c[1]) ** 2)
            al = np.clip(0.5 - (d - radius * 0.17) / (1.2 * SS), 0, 1).astype(np.float32)
            cv.over(x0, y0, np.broadcast_to(POLLEN, al.shape + (3,)).copy(), al)

    for i, c in enumerate(forks):
        if not _inside(c, ox, oy, 60 * u):
            c = (min(max(c[0], ox + 62 * u), ox + CELL - 62 * u), min(max(c[1], oy + 62 * u), oy + CELL - 62 * u))
        flower(c, (56 - 5 * (i % 3)) * u, CORAL[i % 2], r.uniform(0, 1.2))


# ---------------------------------------------------------------------------------------------
# assembly


def _downsample(rgb, a, k):
    n = a.shape[0] // k
    pm = (rgb * a[..., None]).reshape(n, k, n, k, 3).mean(axis=(1, 3))
    al = a.reshape(n, k, n, k).mean(axis=(1, 3))
    out = pm / np.maximum(al, 1e-6)[..., None]
    return out, al


def _bleed(rgb, a, passes=40):
    """Dilate the leaf colour into the transparent margin so mip-maps never fringe."""
    known = a > 0.004
    rgb = rgb * known[..., None]
    if not known.any():
        return rgb
    mean = (rgb * a[..., None]).sum(axis=(0, 1)) / max(a.sum(), 1e-6)
    for _ in range(passes):
        acc = np.zeros_like(rgb)
        cnt = np.zeros(a.shape, np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                sk = np.zeros_like(known)
                sr = np.zeros_like(rgb)
                ys0, ys1 = max(0, dy), known.shape[0] + min(0, dy)
                xs0, xs1 = max(0, dx), known.shape[1] + min(0, dx)
                sk[ys0:ys1, xs0:xs1] = known[ys0 - dy : ys1 - dy, xs0 - dx : xs1 - dx]
                sr[ys0:ys1, xs0:xs1] = rgb[ys0 - dy : ys1 - dy, xs0 - dx : xs1 - dx]
                acc += sr * sk[..., None]
                cnt += sk
        grow = (~known) & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow][..., None]
        known = known | grow
    rgb[~known] = mean
    return rgb


def write_png(path: Path, rgba8: np.ndarray) -> None:
    h, w, c = rgba8.shape
    ctype = {3: 2, 4: 6}[c]
    raw = b"".join(b"\x00" + rgba8[y].tobytes() for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, ctype, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def build_leafcards(preview_dir: Path | None = None) -> Path:
    cv = Canvas(CELL * 2)
    paint_jade(cv, 0, 0)
    paint_new(cv, CELL, 0)
    paint_vine(cv, 0, CELL)
    paint_fern(cv, CELL, CELL)
    # hard guarantee: nothing touches a cell border (mip bleed between cells)
    m = np.ones((CELL,), np.float32)
    k = 6 * SS
    ramp = np.clip(np.arange(CELL) / k, 0, 1) * np.clip((CELL - 1 - np.arange(CELL)) / k, 0, 1)
    edge_x = np.tile(ramp, 2)
    cv.a *= edge_x[None, :]
    # top edge of the VINE cell and bottom edges of the others carry stems: fade those rows less harshly
    edge_y = np.tile(np.clip(np.arange(CELL) / (2 * SS), 0, 1) * np.clip((CELL - 1 - np.arange(CELL)) / (2 * SS), 0, 1), 2)
    cv.a *= edge_y[:, None]
    rgb, a = _downsample(cv.rgb, cv.a, SS)
    half = rgb.shape[0] // 2
    for cy in (0, half):
        for cx in (0, half):
            rgb[cy : cy + half, cx : cx + half] = _bleed(rgb[cy : cy + half, cx : cx + half].copy(), a[cy : cy + half, cx : cx + half])
    out = np.concatenate([np.clip(rgb, 0, 1), np.clip(a, 0, 1)[..., None]], axis=2)
    rgba8 = (out * 255 + 0.5).astype(np.uint8)
    path = TEXTURES / "leafcards.png"
    write_png(path, rgba8)
    cov = [float((a[cy : cy + half, cx : cx + half] > 0.5).mean()) for cy in (0, half) for cx in (0, half)]
    print(f"[textures_leaf] leafcards.png {rgba8.shape[1]}x{rgba8.shape[0]}  coverage jade {cov[0]:.2f} new {cov[1]:.2f} vine {cov[2]:.2f} fern {cov[3]:.2f}")
    if preview_dir is not None:
        preview_dir.mkdir(parents=True, exist_ok=True)
        n = rgba8.shape[0]
        ys, xs = np.mgrid[0:n, 0:n]
        chk = (((xs // 32) + (ys // 32)) % 2).astype(np.float32)[..., None]
        # left half of each checker pair dark, right half pale: fringes show on either
        bg = np.where(chk > 0, np.array([0.16, 0.20, 0.24], np.float32), np.array([0.80, 0.86, 0.92], np.float32))
        comp = out[..., :3] * out[..., 3:4] + bg * (1 - out[..., 3:4])
        write_png(preview_dir / "atlas.png", (np.clip(comp, 0, 1) * 255 + 0.5).astype(np.uint8))
        write_png(preview_dir / "atlas_rgb_bleed.png", (np.clip(out[..., :3], 0, 1) * 255 + 0.5).astype(np.uint8))
        al = np.repeat(out[..., 3:4], 3, axis=2)
        write_png(preview_dir / "atlas_alpha.png", (al * 255 + 0.5).astype(np.uint8))
    return path


# ---------------------------------------------------------------------------------------------
# bark normal map


def bark_height(n: int = 512, seed: int = 3) -> np.ndarray:
    """Tileable height field: long vertical ridges that fork and rejoin around lens-shaped furrows.
    The ridges are the borders of a strongly stretched, wrapped Voronoi diagram."""
    r = random.Random(seed)
    gx, gy = 7, 3  # cells across / up one 1.5 m repeat
    pts = []
    for j in range(gy):
        for i in range(gx):
            pts.append(((i + 0.5 + r.uniform(-0.38, 0.38) + (0.5 if j % 2 else 0.0)) / gx % 1.0, (j + 0.5 + r.uniform(-0.42, 0.42)) / gy))
    ys, xs = np.mgrid[0:n, 0:n].astype(np.float32)
    x = (xs + 0.5) / n
    y = (ys + 0.5) / n
    # a slow tileable sideways wander so the ridges are not ruler-straight
    x = x + 0.018 * np.sin(2 * math.pi * (y * 2 + 0.3)) + 0.010 * np.sin(2 * math.pi * (y * 3 + x + 0.7))
    d1 = np.full((n, n), 1e9, np.float32)
    d2 = np.full((n, n), 1e9, np.float32)
    aniso = 5.2  # vertical stretch of the cells
    for (px, py) in pts:
        dx = np.abs(x - px) % 1.0
        dx = np.minimum(dx, 1.0 - dx) * gx
        dy = np.abs(y - py)
        dy = np.minimum(dy, 1.0 - dy) * gy / aniso * 3.0
        d = np.sqrt(dx * dx + dy * dy)
        closer = d < d1
        d2 = np.where(closer, d1, np.minimum(d2, d))
        d1 = np.where(closer, d, d1)
    border = d2 - d1  # 0 on the ridge crest, grows into the furrow
    # flat-topped corky ridges along the cell borders, V-shaped lens furrows between them: the ridges
    # fork where three cells meet and rejoin round the next lens
    ridge = 1 - _sstep(0.10, 0.58, border)
    # ridges swell and thin along their length (tileable), so some forks read stronger than others
    swell = 0.80 + 0.20 * np.sin(2 * math.pi * (y * 2 + 0.25 * np.sin(2 * math.pi * x * 3))) * np.cos(2 * math.pi * (x * 2 + 0.1))
    floor = 0.10 * _sstep(0.0, 1.0, np.clip(d1 / 0.8, 0, 1))  # the lens floor bellies up a little in its middle
    h = ridge * swell + floor * (1 - ridge)
    # a shallow split along the crest of the broad ridges (old bark cracks along its back)
    h = h - 0.10 * np.exp(-((border / 0.035) ** 2)) * swell
    return h.astype(np.float32)


def build_bark_normal(preview_dir: Path | None = None) -> Path:
    n = 512
    h = bark_height(n)
    # soften once (wrapping) so the normals have no single-pixel steps
    for _ in range(2):
        h = (h + np.roll(h, 1, 0) + np.roll(h, -1, 0) + np.roll(h, 1, 1) + np.roll(h, -1, 1)) / 5.0
    # scale so the steepest flanks (99th percentile of slope) lean about 37 degrees: nz ~ 0.80
    g = np.sqrt(((np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5) ** 2 + ((np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5) ** 2)
    strength = 0.75 / float(np.percentile(g, 99))
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy_img = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    nx = -dx
    ny = dy_img  # image rows run down; OpenGL normal maps have +Y up
    nz = np.ones_like(h)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    rgb = np.stack([nx / ln, ny / ln, nz / ln], axis=2) * 0.5 + 0.5
    path = TEXTURES / "bark_n.png"
    write_png(path, (np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8))
    print(f"[textures_leaf] bark_n.png {n}x{n}  min nz {float((nz / ln).min()):.2f}")
    if preview_dir is not None:
        # 2 x 2 tiling, lit from the upper left, to judge the ridges and the seam
        lit = np.clip((nx / ln) * -0.5 + (ny / ln) * 0.5 + (nz / ln) * 0.72, 0, 1)
        lit = np.tile(lit, (2, 2))
        g = (np.repeat(lit[..., None], 3, axis=2) * np.array([0.72, 0.56, 0.42], np.float32) * 1.25)
        write_png(preview_dir / "bark_n_lit_2x2.png", (np.clip(g, 0, 1) * 255 + 0.5).astype(np.uint8))
    return path


def build(preview_dir: Path | None = None) -> None:
    build_leafcards(preview_dir)
    build_bark_normal(preview_dir)


if __name__ == "__main__":
    build(ROOT / "shots" / "sunwater" / "art" / "garden")
