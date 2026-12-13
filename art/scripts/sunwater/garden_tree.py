"""The monumental tree of the Sunwater garden: skeleton, bark mesh, leaf-card canopy, shadow caster.

Garden frame: origin on the path centre line at the runner's start, +Y down-track, +X right, z = 0 deck.
The trunk stands LEFT of the path at (-13, 26). The sun is ahead-left, so a point at height z throws its
shadow to (x + 0.839 z, y - 0.935 z): the PATH is shaded by whatever sits in the slanted slab
|x + 0.839 z| < 3.3, i.e. by the crown on the left, not by the foliage directly overhead. The clump list
below is designed in that 'shadow space' first (S_* clumps), then the limbs are drawn to carry it.
"""
from __future__ import annotations

import math
import random

import bpy
from mathutils import Vector

from . import common as C
from . import textures_leaf as TL

SUN = C.SUN_TO.copy()
SX, SY = -SUN.x / SUN.z, -SUN.y / SUN.z  # ground offset per metre of height: (+0.839, -0.935)

BASE = Vector((-13.0, 26.0, 0.0))
PLAY_X, PLAY_Z = 3.6, 8.5


def ground(p):
    return (p[0] + SX * p[2], p[1] + SY * p[2])


# ------------------------------------------------------------------------------------------------
# DESIGN: main limbs by explicit control points (hand-tuned gesture)

LIMBS = [
    # name, parent, control points
    # R: the great right stem. Leaves the fork low, leans out over the wall and arches across the path at
    #    Y ~ 38, about 13.5 m up: a sprawling, live-oak gesture rather than an upright one.
    ("R", None, [(-12.5, 26.3, 3.0), (-11.5, 26.9, 5.4), (-9.9, 27.9, 7.8), (-7.8, 29.9, 10.2), (-5.2, 32.8, 12.2), (-2.0, 36.2, 13.4), (1.9, 39.4, 13.8), (6.0, 42.6, 13.4), (10.0, 46.0, 12.6), (13.4, 49.6, 11.8)]),
    # L: the leader. Counter-leans back-left out of the fork, then swings up over the trunk toward the light.
    ("L", None, [(-12.8, 26.0, 3.0), (-13.5, 25.5, 6.2), (-13.7, 25.2, 9.6), (-13.0, 25.8, 14.2), (-11.9, 27.6, 19.0), (-10.8, 29.4, 23.6), (-9.9, 30.4, 27.2), (-9.2, 30.8, 29.6)]),
    # R2: sweeps back toward the player and over the path at Y ~ 20 (the first arch you run under).
    ("R2", "R", [(-8.4, 29.3, 9.6), (-6.2, 26.2, 11.6), (-3.0, 22.6, 12.6), (0.9, 19.2, 12.9), (4.9, 15.0, 12.6), (8.6, 10.2, 12.0), (11.2, 5.4, 11.4), (12.8, 0.8, 11.2)]),
    # R2b: a spur off R2 running back along the right-hand side to the start.
    ("R2b", "R2", [(4.9, 15.0, 12.6), (6.4, 9.4, 13.0), (6.6, 3.0, 13.3), (5.6, -3.6, 13.4), (4.4, -9.6, 13.0)]),
    # L1: the long forward limb above the wall, bare through the big sky opening, crossing at Y ~ 66.
    ("L1", "R", [(-9.3, 28.6, 8.4), (-8.0, 32.4, 11.0), (-6.9, 37.6, 13.0), (-6.5, 45.0, 14.0), (-6.4, 53.0, 14.5), (-4.8, 60.2, 14.4), (-1.4, 65.2, 14.0), (3.4, 68.4, 13.4), (8.4, 70.4, 12.8), (12.4, 70.2, 12.2)]),
    # L3: left-forward, carries the far-left canopy and (through side branches) the S_C / S_D shade.
    ("L3", "L", [(-13.6, 25.4, 7.4), (-15.6, 29.8, 11.6), (-18.8, 35.6, 15.4), (-21.8, 42.6, 18.2), (-24.4, 50.6, 19.6), (-26.0, 58.6, 20.2), (-25.6, 66.0, 20.0)]),
    # L2: left-back.
    ("L2", "L", [(-13.7, 25.3, 8.4), (-16.6, 22.4, 12.4), (-21.0, 18.4, 15.4), (-25.4, 13.4, 17.0), (-29.4, 8.0, 17.8), (-32.2, 2.6, 17.6)]),
    # L4: back toward the start, kept low-left so its own shadow falls beside the path, not along it.
    ("L4", "L", [(-13.6, 25.3, 9.0), (-15.0, 20.8, 11.2), (-16.3, 15.0, 12.7), (-16.8, 8.2, 13.5), (-16.2, 1.2, 13.9), (-14.8, -5.6, 14.1), (-13.0, -11.6, 13.8)]),
]

# Leaf clumps: (name, x, y, z, rx, ry, rz, vis, sunlit)
#   vis    1.0 = seen closely from the path (full card / twig detail) ... 0.45 = far or never seen closely
#   sunlit 1 = an outer, sun-facing clump: gets new-growth cards and a FoliageLight lobe
# Sky openings over the path (|x| < 3.6): Y 6..14, Y 26..33 and the big one Y 46..61.
CLUMPS = [
    # --- the four masses that shade the path (designed in shadow space; see module docstring)
    ("S_A", -14.3, 7.4, 17.0, 6.2, 5.2, 2.9, 0.8, 1),
    ("S_B", -19.6, 30.0, 23.6, 5.6, 4.3, 3.0, 0.6, 1),
    ("S_C", -14.4, 48.4, 17.0, 6.6, 4.5, 2.8, 0.9, 1),
    ("S_D", -14.8, 61.4, 17.6, 5.6, 2.9, 2.1, 0.8, 1),
    # --- crown over the trunk (shadow falls right of the path)
    ("C_top", -9.0, 30.6, 30.2, 6.4, 6.6, 3.8, 0.5, 1),
    ("C_e", -4.6, 24.4, 25.6, 5.4, 5.2, 3.0, 0.7, 0),
    ("C_ne", -4.2, 36.6, 25.0, 5.4, 5.6, 3.0, 0.7, 1),
    ("C_n", -11.4, 38.2, 27.0, 4.8, 5.0, 2.8, 0.5, 1),
    ("C_s", -12.4, 22.0, 27.6, 4.8, 5.0, 2.8, 0.5, 0),
    # --- middle tier beside the path, under the crown
    ("M_a", -5.4, 20.4, 20.4, 4.6, 4.4, 2.6, 0.9, 0),
    ("M_b", -5.0, 41.8, 20.2, 4.6, 4.4, 2.6, 0.9, 1),
    # --- R2: first arch (Y 14..26 over the path)
    ("R2_a", -2.4, 24.4, 14.4, 4.6, 4.0, 2.7, 1.0, 0),
    ("R2_b", 2.4, 19.4, 13.9, 5.2, 4.7, 2.9, 1.0, 0),
    ("R2_c", 8.8, 13.4, 13.6, 4.9, 5.0, 2.8, 1.0, 0),
    ("R2_d", 12.6, 6.4, 12.8, 4.5, 4.8, 2.5, 0.8, 0),
    ("R2_e", 13.8, -1.0, 12.4, 3.8, 3.8, 2.1, 0.7, 0),
    ("U_a", 0.4, 18.0, 19.4, 5.2, 4.6, 2.8, 0.9, 0),
    ("U_b", 9.0, 9.6, 18.2, 4.8, 4.8, 2.6, 0.7, 0),
    # --- R2b: right-hand side back to the start (Y -14..6)
    ("R2b_a", 6.6, 0.6, 14.8, 4.8, 5.0, 2.7, 0.9, 0),
    ("R2b_b", 4.8, -9.0, 14.8, 5.0, 4.8, 2.7, 0.7, 0),
    ("U_g", 6.0, -3.0, 19.4, 4.6, 5.0, 2.5, 0.5, 0),
    # --- R: second arch (Y 33..46 over the path)
    ("R_a", -1.8, 37.8, 15.4, 4.8, 4.3, 2.7, 1.0, 0),
    ("R_b", 3.4, 40.4, 15.3, 5.6, 5.0, 3.0, 1.0, 1),
    ("R_d", 9.6, 45.0, 14.4, 5.0, 4.8, 2.7, 1.0, 1),
    ("R_e", 13.9, 50.2, 13.2, 4.0, 4.0, 2.2, 0.8, 1),
    ("U_c", 1.6, 39.6, 20.8, 5.4, 5.0, 2.9, 0.9, 1),
    ("U_d", 8.6, 39.6, 18.8, 4.6, 4.6, 2.5, 0.8, 1),
    # --- L1: long forward limb, bare through the opening, then the far arch (Y 61..74)
    ("L1_a", -6.0, 43.0, 16.2, 3.4, 3.4, 2.0, 0.9, 0),
    ("L1_b", -3.6, 65.6, 15.2, 4.4, 4.2, 2.6, 1.0, 1),
    ("L1_c", 2.0, 68.0, 14.8, 5.0, 4.4, 2.8, 1.0, 1),
    ("L1_d", 7.8, 70.4, 13.9, 4.6, 4.0, 2.5, 1.0, 1),
    ("L1_e", 12.6, 69.4, 13.0, 3.8, 3.6, 2.1, 0.8, 1),
    ("U_e", 3.0, 67.2, 19.4, 4.8, 4.2, 2.6, 0.9, 1),
    # --- L3: far-left forward canopy
    ("L3_a", -27.4, 40.6, 20.4, 5.4, 5.4, 2.8, 0.5, 0),
    ("L3_b", -27.6, 51.0, 21.6, 5.4, 5.2, 2.8, 0.5, 1),
    ("L3_c", -29.6, 60.6, 20.6, 4.8, 5.0, 2.6, 0.45, 1),
    ("L3_d", -24.6, 68.6, 20.2, 4.4, 4.4, 2.4, 0.5, 1),
    ("L3_e", -31.4, 32.0, 18.4, 3.6, 4.4, 2.2, 0.45, 0),
    # --- L2: far-left back canopy
    ("L2_a", -25.6, 14.4, 18.8, 4.8, 5.0, 2.6, 0.55, 0),
    ("L2_b", -30.6, 6.6, 19.4, 4.2, 5.4, 2.7, 0.45, 0),
    ("L2_c", -27.6, 23.0, 21.0, 4.6, 4.8, 2.5, 0.5, 0),
    ("L2_d", -33.0, 0.0, 18.0, 3.2, 4.0, 2.1, 0.45, 0),
    # --- L4: back-left to the start
    ("L4_a", -12.6, -4.4, 16.6, 5.0, 4.8, 2.6, 0.6, 0),
    ("L4_b", -11.0, -11.6, 15.4, 4.2, 3.6, 2.1, 0.5, 0),
    ("L4_c", -19.4, 1.8, 15.6, 3.6, 4.2, 2.1, 0.5, 0),
]

# Hanging strands over / beside the path: (x, y, top z, length). Bottoms stay above the play volume.
STRANDS = [
    (0.6, 19.4, 12.2, 3.4), (-1.8, 21.6, 12.0, 3.0), (3.4, 16.6, 12.0, 2.8), (5.6, 14.0, 11.9, 3.6), (7.4, 11.8, 11.6, 4.4),
    (1.2, 38.8, 13.0, 4.0), (-0.8, 37.0, 12.8, 3.4), (4.2, 41.2, 12.8, 4.2), (6.8, 43.4, 12.4, 4.6), (9.4, 45.4, 12.0, 3.6),
    (-1.2, 65.4, 13.2, 4.2), (2.4, 67.8, 12.8, 3.8), (5.6, 69.4, 12.4, 4.4),
    (-6.8, 40.0, 12.6, 5.4), (-6.5, 48.0, 13.4, 6.6), (-6.4, 55.0, 13.8, 4.8), (-7.4, 34.6, 11.4, 4.6),
]

# Buttress roots: (azimuth deg from +X, fin amplitude, length m, curl, fork)
ROOTS = [
    (-42, 0.66, 12.5, 0.10, 1),
    (4, 0.78, 4.4, 0.0, 0),
    (48, 0.62, 14.5, -0.05, 1),
    (100, 0.70, 9.0, 0.5, 1),
    (152, 0.74, 10.0, -0.45, 0),
    (204, 0.60, 8.5, 0.55, 1),
    (262, 0.72, 10.5, -0.5, 1),
]


# ------------------------------------------------------------------------------------------------
# curves


def catmull(ctrl, step=0.35):
    P = [Vector(p) for p in ctrl]
    P = [P[0] + (P[0] - P[1])] + P + [P[-1] + (P[-1] - P[-2])]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        n = max(2, int((p2 - p1).length / step))
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-2].copy())
    return out


def bezier(p0, p1, p2, p3, n):
    out = []
    for k in range(n + 1):
        t = k / n
        a = (1 - t) ** 3
        b = 3 * (1 - t) ** 2 * t
        c = 3 * (1 - t) * t * t
        d = t**3
        out.append(p0 * a + p1 * b + p2 * c + p3 * d)
    return out


def cumlen(pts):
    cum = [0.0]
    for i in range(1, len(pts)):
        cum.append(cum[-1] + (pts[i] - pts[i - 1]).length)
    return cum


class Branch:
    def __init__(self, name, pts, level, parent=None, parent_i=0):
        self.name = name
        self.pts = pts
        self.cum = cumlen(pts)
        self.level = level  # 0 stems/limbs, 1 limb spur, 2 secondary (limb -> clump), 3 tertiary, 4 twig
        self.parent = parent
        self.parent_i = parent_i
        self.children = []
        self.tip_load = 0.0
        self.W = None
        self.r = None
        self.clump = None
        self.vis = 1.0
        if parent is not None:
            parent.children.append(self)

    @property
    def length(self):
        return self.cum[-1]

    def tangent(self, i):
        a = self.pts[max(0, i - 1)]
        b = self.pts[min(len(self.pts) - 1, i + 1)]
        return (b - a).normalized()

    def index_at(self, s):
        for i, c in enumerate(self.cum):
            if c >= s:
                return i
        return len(self.cum) - 1


class Clump:
    def __init__(self, name, x, y, z, rx, ry, rz, vis, sunlit, seed):
        self.name = name
        self.c = Vector((x, y, z))
        self.r = Vector((rx, ry, rz))
        self.vis = vis
        self.sunlit = sunlit
        self.seed = seed
        self.entry = None
        self.tips = []  # (position, direction) of twig tips
        rnd = random.Random(seed)
        # the main mass plus two or three smaller lobes on its rim: an uneven, cauliflower outline
        self.lobes = [(self.c.copy(), self.r.copy())]
        n = 2 + (1 if rnd.random() < 0.6 else 0)
        a0 = rnd.uniform(0, math.tau)
        for k in range(n):
            a = a0 + k * math.tau / n + rnd.uniform(-0.5, 0.5)
            f = rnd.uniform(0.46, 0.62)
            off = Vector((math.cos(a) * rx * 0.74, math.sin(a) * ry * 0.74, rnd.uniform(-0.30, 0.55) * rz))
            self.lobes.append((self.c + off, Vector((rx * f, ry * f, rz * f * 1.15))))

    def q(self, p):
        """Normalised radius of p in the clump: < 1 inside the nearest lobe."""
        best = 1e9
        for c, r in self.lobes:
            d = p - c
            best = min(best, math.sqrt((d.x / r.x) ** 2 + (d.y / r.y) ** 2 + (d.z / r.z) ** 2))
        return best


# ------------------------------------------------------------------------------------------------
# skeleton


class Tree:
    def __init__(self, seed=20):
        self.rnd = random.Random(seed)
        self.branches: list[Branch] = []
        self.by_name: dict[str, Branch] = {}
        self.clumps = [Clump(*row, seed=100 + i * 7) for i, row in enumerate(CLUMPS)]
        self._limbs()
        self._feed_clumps()
        self._radii()

    def add(self, br):
        self.branches.append(br)
        self.by_name[br.name] = br
        return br

    def _limbs(self):
        for name, parent, ctrl in LIMBS:
            pts = catmull(ctrl, 0.35)
            par = self.by_name.get(parent) if parent else None
            pi = 0
            if par is not None:
                # snap the start to the parent's centre line
                pi = min(range(len(par.pts)), key=lambda i: (par.pts[i] - pts[0]).length_squared)
                shift = par.pts[pi] - pts[0]
                n = len(pts)
                pts = [p + shift * max(0.0, 1 - i / (n * 0.25)) for i, p in enumerate(pts)]
            br = self.add(Branch(name, pts, 0 if name in ("R", "L") else 1, par, pi))
            br.tip_load = 5.0

    def _attach_point(self, target, max_level=1):
        """Best place on the limbs to grow a branch toward `target`: close, and leaving at a natural
        angle (a branch does not leave its parent backwards)."""
        best = None
        for br in self.branches:
            if br.level > max_level:
                continue
            n = len(br.pts)
            for i in range(0, n, 2):
                p = br.pts[i]
                if br.name in ("R", "L") and p.z < 7.0:
                    continue
                d = target - p
                dist = d.length
                if dist < 1e-3:
                    continue
                cosang = d.normalized().dot(br.tangent(i))
                score = dist * (1.0 + 1.6 * max(0.0, 0.35 - cosang)) + (2.5 if d.z < -1.0 else 0.0)
                if best is None or score < best[0]:
                    best = (score, br, i)
        return best[1], best[2]

    def _wander(self, pts, amp, seed):
        """Low-frequency sideways drift so no two branches are ruler-straight or parallel."""
        n = len(pts)
        out = []
        for i, p in enumerate(pts):
            f = i / max(1, n - 1)
            w = math.sin(math.pi * f) * amp
            out.append(p + Vector((C.fbm(p.x * 0.21, p.y * 0.21, p.z * 0.21, 2, seed), C.fbm(p.y * 0.21, p.z * 0.21, p.x * 0.21, 2, seed + 5), C.fbm(p.z * 0.21, p.x * 0.21, p.y * 0.21, 2, seed + 9))) * w)
        return out

    def _feed_clumps(self):
        rnd = self.rnd
        up = Vector((0, 0, 1))
        for ci, cl in enumerate(self.clumps):
            core = cl.c - Vector((0, 0, cl.r.z * 0.25))
            par, pi = self._attach_point(core)
            p0 = par.pts[pi]
            d = core - p0
            dist = d.length
            t0 = (par.tangent(pi) * 0.55 + d.normalized() * 0.45).normalized()
            t1 = (d.normalized() + up * 0.55).normalized()  # phototropism: arrive climbing
            n = max(6, int(dist / 0.5))
            pts = bezier(p0, p0 + t0 * dist * 0.42, core - t1 * dist * 0.36, core, n)
            pts = self._wander(pts, dist * 0.05, cl.seed)
            sec = self.add(Branch(f"s_{cl.name}", pts, 2, par, pi))
            sec.clump = cl
            sec.vis = cl.vis
            cl.entry = pts[max(0, len(pts) - 1 - max(2, n // 4))]
            arrive = (pts[-1] - pts[-3]).normalized()
            # tertiaries: spread directions around the clump, away from where the branch comes in
            want = max(3, round(3 + 4.2 * cl.vis))
            dirs = []
            k = 0
            ga = math.pi * (3 - math.sqrt(5))
            ph0 = rnd.uniform(0, math.tau)
            N = want * 3
            while len(dirs) < want and k < N:
                zz = 1 - (k + 0.5) / N * 1.5  # +1 .. -0.5 : mostly the upper hemisphere and the rim
                rr = math.sqrt(max(0.0, 1 - zz * zz))
                a = ph0 + k * ga
                dvec = Vector((rr * math.cos(a), rr * math.sin(a), zz * 0.8 - 0.1)).normalized()
                k += 1
                if dvec.dot(-arrive) > 0.55:
                    continue
                if all(dvec.dot(o) < 0.80 for o in dirs):
                    dirs.append(dvec)
            weight = cl.r.x * cl.r.y
            twigs = []
            for ti, dvec in enumerate(dirs):
                tgt = cl.c + Vector((dvec.x * cl.r.x, dvec.y * cl.r.y, dvec.z * cl.r.z)) * rnd.uniform(0.52, 0.66)
                f = 0.5 + 0.47 * C.clamp01((dvec.dot(arrive) + 1) / 2 + rnd.uniform(-0.12, 0.12))
                ai = min(len(sec.pts) - 1, max(1, int(f * (len(sec.pts) - 1))))
                a = sec.pts[ai]
                dd = tgt - a
                L = dd.length
                if L < 0.6:
                    continue
                ta = (sec.tangent(ai) * 0.6 + dd.normalized() * 0.4).normalized()
                tb = (dd.normalized() * 0.7 + dvec * 0.4 + up * 0.25).normalized()
                tp = bezier(a, a + ta * L * 0.38, tgt - tb * L * 0.34, tgt, max(4, int(L / 0.45)))
                tp = self._wander(tp, L * 0.07, cl.seed + ti * 3)
                ter = self.add(Branch(f"t_{cl.name}_{ti}", tp, 3, sec, ai))
                ter.vis = cl.vis
                ter.clump = cl
                # twigs: fork off the tertiary at irregular stations, golden-angle around its axis
                axis = (tp[-1] - tp[-3]).normalized()
                ref = axis.cross(up)
                if ref.length < 0.1:
                    ref = axis.cross(Vector((1, 0, 0)))
                ref.normalize()
                bin_ = axis.cross(ref)
                ntw = 3 if cl.vis >= 0.75 else 2
                for wi in range(ntw):
                    ang = ti * 1.7 + wi * 2.4 + rnd.uniform(-0.4, 0.4)
                    spread = rnd.uniform(0.55, 0.95) if wi else 0.12
                    dirw = (axis * math.cos(spread) + (ref * math.cos(ang) + bin_ * math.sin(ang)) * math.sin(spread)).normalized()
                    si = len(tp) - 1 if wi == 0 else int((0.45 + 0.2 * wi + rnd.uniform(-0.08, 0.08)) * (len(tp) - 1))
                    a2 = tp[si]
                    # reach the outer shell along dirw
                    rel = a2 - cl.c
                    reach = 0.6
                    for _ in range(12):
                        pp = rel + dirw * (reach + 0.35)
                        if math.sqrt((pp.x / cl.r.x) ** 2 + (pp.y / cl.r.y) ** 2 + (pp.z / cl.r.z) ** 2) > 0.94:
                            break
                        reach += 0.35
                    reach = min(reach, 3.4)
                    end = a2 + dirw * reach + up * reach * 0.10
                    t_in = tp[min(len(tp) - 1, si + 1)] - tp[max(0, si - 1)]
                    t_in.normalize()
                    wp = bezier(a2, a2 + (t_in * 0.5 + dirw * 0.5).normalized() * reach * 0.4, end - dirw * reach * 0.3, end, 3)
                    tw = self.add(Branch(f"w_{cl.name}_{ti}_{wi}", wp, 4, ter, si))
                    tw.vis = cl.vis
                    tw.clump = cl
                    twigs.append(tw)
                    cl.tips.append((end.copy(), (wp[-1] - wp[-2]).normalized()))
            for tw in twigs:
                tw.tip_load = weight / max(1, len(twigs))

    def _radii(self):
        # pipe model: every branch's cross-section area is proportional to the leaf load it carries, so
        # at each fork the parent's area equals the sum of its children's.
        for br in reversed(self.branches):
            n = len(br.pts)
            L = max(br.length, 1e-6)
            W = [br.tip_load * (1 - br.cum[i] / L) ** 2 for i in range(n)]
            for ch in br.children:
                w0 = ch.W[0]
                for i in range(0, ch.parent_i + 1):
                    W[i] += w0
            br.W = W
        total = self.by_name["R"].W[0] + self.by_name["L"].W[0]
        self.k = 2.12 / math.sqrt(total)
        for br in self.branches:
            r = [max(0.032, self.k * math.sqrt(w)) for w in br.W]
            if br.level <= 2:
                # children leave in steps: turn the steps into a taper, never thickening toward the tip
                n = len(r)
                win = max(1, int(1.6 / 0.35))
                sm = []
                for i in range(n):
                    a, b = max(0, i - win), min(n, i + win + 1)
                    sm.append(sum(r[a:b]) / (b - a))
                for i in range(1, n):
                    sm[i] = min(sm[i], sm[i - 1])
                r = sm
            br.r = r

    def report(self):
        lv = {}
        for br in self.branches:
            lv[br.level] = lv.get(br.level, 0) + 1
        R, L = self.by_name["R"], self.by_name["L"]
        print(f"[tree] branches by level {lv}; stem radii R {R.r[0]:.2f} L {L.r[0]:.2f}; tips {sum(len(c.tips) for c in self.clumps)}")
        for name in ("R", "R2", "L1"):
            br = self.by_name[name]
            cross = [(p, r) for p, r in zip(br.pts, br.r) if abs(p.x) < PLAY_X]
            if cross:
                lo = min(p.z - r for p, r in cross)
                print(f"[tree] limb {name} crosses the path at Y {cross[0][0].y:.1f}..{cross[-1][0].y:.1f}, underside {lo:.1f} m, radius {cross[0][1]:.2f}")


# ------------------------------------------------------------------------------------------------
# bark mesh


def _rings(br, max_seg, bend_deg):
    """Choose ring stations along a branch: closer where it bends, sparser on straight runs."""
    idx = [0]
    acc = 0.0
    last = 0
    for i in range(1, len(br.pts) - 1):
        acc += math.degrees(br.tangent(i).angle(br.tangent(i - 1), 0.0))
        seg = br.cum[i] - br.cum[last]
        lim = min(max_seg, 0.7 + 2.6 * br.r[i])
        if seg >= lim or (acc >= bend_deg and seg > 0.35):
            idx.append(i)
            last = i
            acc = 0.0
    if len(br.pts) - 1 not in idx:
        if len(idx) > 1 and br.cum[-1] - br.cum[idx[-1]] < 0.25:
            idx[-1] = len(br.pts) - 1
        else:
            idx.append(len(br.pts) - 1)
    return idx


def emit_tube(b: C.Builder, pts, radii, sides, flute=0.0, n_flute=4, seed=0, mat="Bark", cap=True, squash=None, fixed_up=False, reps=None, ridge=0.0):
    """A tapering limb with bark UVs: u = metres around (a whole number of 1.5 m repeats), v = metres along.
    `squash` = per-ring (side scale, up scale) for flattened roots."""
    n = len(pts)
    frames = []
    prev = None
    for i in range(n):
        t = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
        if fixed_up or prev is None:
            ref = Vector((0, 0, 1)) if abs(t.z) < 0.92 else Vector((1, 0, 0))
            u = t.cross(ref).normalized()
        else:
            u = (prev - t * prev.dot(t)).normalized()
        prev = u
        frames.append((u, u.cross(t).normalized() * -1.0))
    rmean = sum(radii) / n
    if reps is None:
        reps = max(1, round(2 * math.pi * rmean / 1.5))
    verts = []
    for i in range(n):
        u, v = frames[i]
        su, sv = squash[i] if squash else (1.0, 1.0)
        for k in range(sides):
            a = math.tau * k / sides
            rr = radii[i]
            if flute > 0:
                s = i * 0.35
                rr *= 1 + flute * (0.6 * math.sin(n_flute * a + seed + s * 0.22) + 0.4 * math.sin((n_flute + 1) * a - seed * 1.7 - s * 0.13))
            rg = ridge[i] if isinstance(ridge, (list, tuple)) else ridge
            if rg:
                su_k = su * (1 - rg * max(0.0, -math.sin(a)))  # v points down here: narrow the top
            else:
                su_k = su
            verts.append(tuple(pts[i] + u * (math.cos(a) * rr * su_k) + v * (math.sin(a) * rr * sv)))
    faces, uvs = [], []
    dist = 0.0
    for i in range(n - 1):
        seg = (pts[i + 1] - pts[i]).length
        for k in range(sides):
            k2 = (k + 1) % sides
            faces.append((i * sides + k, i * sides + k2, (i + 1) * sides + k2, (i + 1) * sides + k))
            u0, u1 = k / sides * reps * 1.5, (k + 1) / sides * reps * 1.5
            uvs.append([(u0, dist), (u1, dist), (u1, dist + seg), (u0, dist + seg)])
        dist += seg
    if cap:
        base = len(verts)
        verts.append(tuple(pts[-1] + (pts[-1] - pts[-2]).normalized() * radii[-1] * 1.2))
        for k in range(sides):
            k2 = (k + 1) % sides
            faces.append(((n - 1) * sides + k, (n - 1) * sides + k2, base))
            uvs.append([(0.0, dist), (0.1, dist), (0.05, dist + 0.1)])
    b.add(mat, verts, faces, uvs=uvs)


def _collar(br):
    """Radii with a flare where the branch leaves its parent's surface."""
    if br.parent is None:
        return list(br.r)
    rp = br.parent.r[br.parent_i]
    out = []
    for i, r in enumerate(br.r):
        s = br.cum[i]
        out.append(r * (1 + 0.38 * math.exp(-max(0.0, s - rp * 0.9) / max(0.3, 1.4 * br.r[0]))))
    return out


TRUNK_Z = [-0.5, 0.0, 0.2, 0.45, 0.8, 1.25, 1.8, 2.5, 3.3, 4.1, 4.9, 5.7, 6.5, 7.2, 7.9, 8.6, 9.3]
TRUNK_Z_LOD1 = [-0.5, 0.0, 0.45, 1.25, 2.5, 4.1, 5.7, 7.2, 8.6, 9.3]
FIN_TOP = 5.6  # buttress fins die out this high up the trunk


def _trunk_centre(z):
    f = C.clamp01(z / 6.0)
    return Vector((BASE.x + 0.75 * f * f, BASE.y + 0.3 * f, z))


def _trunk_r(z):
    # full below the fork, handing over to the two stems between 3.4 and 6.8 m
    r = 2.30 - 0.16 * C.smoothstep(0.0, 3.0, z)
    return r * (1 - C.smoothstep(3.4, 6.8, z))


def _fin_gain(z):
    return max(0.0, 1 - z / FIN_TOP) ** 1.6


def emit_trunk(b: C.Builder, tree: Tree, lod: int):
    """The buttressed bole and the fork as ONE skin: each ring is the outline of the union of the bole and
    the horizontal sections of the two stems (sphere sweeps), so the stems grow out of it instead of
    being stuck on. Fins flare out of the lower bole into the roots."""
    R, L = tree.by_name["R"], tree.by_name["L"]
    zs = TRUNK_Z if lod == 0 else TRUNK_Z_LOD1
    fins = [(math.radians(az), amp) for az, amp, *_ in ROOTS]
    n_base = 28 if lod == 0 else 14
    thetas = [math.tau * k / n_base for k in range(n_base)]
    for az, _ in fins:
        offs = (-0.30, -0.13, 0.0, 0.13, 0.30) if lod == 0 else (-0.2, 0.0, 0.2)
        thetas += [(az + o) % math.tau for o in offs]
    thetas = sorted(thetas)
    th = [thetas[0]]
    for t in thetas[1:]:
        if t - th[-1] > 0.05:
            th.append(t)
    thetas = th
    m = len(thetas)
    rings = []
    for z in zs:
        zz = max(z, 0.0)
        circ = []
        rt = _trunk_r(zz)
        ct = _trunk_centre(zz)
        if rt > 0.05:
            circ.append((ct.x, ct.y, rt))
        sink = C.lerp(1.05, 0.90, C.smoothstep(6.2, 9.3, zz))  # the skin sinks into the stems at its top
        for st in (R, L):
            for p, r in zip(st.pts[::2], st.r[::2]):
                dz = abs(p.z - z)
                if dz < r:
                    circ.append((p.x, p.y, math.sqrt(r * r - dz * dz) * sink))
        wsum = sum(c[2] ** 2 for c in circ)
        ox = sum(c[0] * c[2] ** 2 for c in circ) / wsum
        oy = sum(c[1] * c[2] ** 2 for c in circ) / wsum
        ring = []
        for t in thetas:
            ux, uy = math.cos(t), math.sin(t)
            best = 0.0
            for cx, cy, r in circ:
                dx, dy = cx - ox, cy - oy
                ud = ux * dx + uy * dy
                disc = r * r - (dx * dx + dy * dy) + ud * ud
                if disc >= 0:
                    hit_t = ud + math.sqrt(disc)
                    if hit_t > best:
                        best = hit_t
            rho = max(0.25, best)
            g = _fin_gain(zz)
            cord = 0.13 * C.smoothstep(1.0, 3.2, zz) * (1 - C.smoothstep(7.2, 9.2, zz))
            fin = 0.0
            ridge_ = 0.0
            for az, amp in fins:
                d = (t - (az + 0.055 * zz) + math.pi) % math.tau - math.pi  # the cords twist as they climb
                e = math.exp(-((d / 0.25) ** 2))
                fin += amp * 1.12 * e
                ridge_ += e
            # between the fins the bole is drawn in a little, so the buttresses read as separate planks
            hollow = -0.10 * g * (1 - min(1.0, fin / 0.3))
            flare = 0.08 * (1 - C.smoothstep(0.0, 0.7, zz))
            flute = (0.035 * math.sin(11 * t + zz * 0.33) + 0.03 * math.sin(5 * t - zz * 0.21 + 1.3)) * C.smoothstep(1.2, 3.5, zz)
            rho *= 1 + fin * g + cord * (ridge_ - 0.35) + hollow + flare + flute
            ring.append((ox + ux * rho, oy + uy * rho, z))
        rings.append(ring)
    # relax each ring once around the circle: no single-vertex spikes where two sections meet
    for ring in rings:
        src = list(ring)
        for k in range(m):
            a_, b_, c_ = src[k - 1], src[k], src[(k + 1) % m]
            ring[k] = ((a_[0] + 2 * b_[0] + c_[0]) / 4, (a_[1] + 2 * b_[1] + c_[1]) / 4, b_[2])
    verts = [p for ring in rings for p in ring]
    faces, uvs = [], []
    reps = round(2 * math.pi * 2.6 / 1.5)
    for j in range(len(zs) - 1):
        for k in range(m):
            k2 = (k + 1) % m
            faces.append((j * m + k, j * m + k2, (j + 1) * m + k2, (j + 1) * m + k))
            u0 = thetas[k] / math.tau * reps * 1.5
            u1 = (thetas[k2] if k2 else math.tau) / math.tau * reps * 1.5
            uvs.append([(u0, zs[j]), (u1, zs[j]), (u1, zs[j + 1]), (u0, zs[j + 1])])
    b.add("Bark", verts, faces, uvs=uvs)


def root_paths(tree: Tree):
    """Buttress roots: each continues a fin, runs out along the ground in slow S-curves and forks.
    Returns [(points, [(half width, half height)])]. Roots never cross the wall line / the paving."""
    out = []
    rnd = random.Random(77)

    def section(dist, f, scale):
        # tall plank where it leaves the fin, relaxing to a low round root, tapering in the last third
        taper = 1 - C.smoothstep(0.5, 1.0, f) * 0.5
        plank = math.exp(-max(0.0, dist - 2.6) / 1.4)
        hh = (0.17 + 1.28 * plank) * taper * (0.4 + 0.6 * scale)
        hw = (0.34 + 0.28 * plank) * taper * scale
        return max(hw, 0.05), max(hh, 0.05)

    def run(p0, heading, total, curl, seed, scale=1.0, reach_path=False):
        pts, sq = [], []
        p = Vector((p0[0], p0[1], 0.0))
        s, step = 0.0, 0.5
        while s <= total + 1e-6:
            f = s / total
            dist = math.hypot(p.x - BASE.x, p.y - BASE.y)
            hw, hh = section(dist, f, scale)
            # the root dives while it still has body: a rounded back going under, not a spike on the lawn
            pts.append(Vector((p.x, p.y, hh * 0.38 - 0.04 - C.smoothstep(0.55, 1.0, f) * (hh * 1.45 + 0.16))))
            sq.append((hw, hh))
            # slow S-curve + wander
            lam = 5.2 + 1.1 * (seed % 3)
            snake = 0.78 * math.sin(s * math.tau / lam + seed * 1.7) * C.smoothstep(1.2, 3.6, s)
            heading += (curl * math.cos(f * math.pi * 1.7) * 3.4 / total + 0.6 * C.fbm(p.x * 0.27, p.y * 0.27, seed * 3.1, 2, 31 + seed) / max(2.0, total * 0.22) + snake) * step
            limit = -8.0 if 21.5 < p.y < 38.5 else -6.1
            nx = p.x + math.cos(heading) * step * 2
            if nx > limit:
                # turn along the wall / rill line, leaning a little away from it; the snaking carries on
                along = (math.pi / 2 + 0.28) if math.sin(heading) >= 0 else -(math.pi / 2 + 0.28)
                heading += (along - heading) * 0.5
            elif reach_path and not (21.0 < p.y < 39.0) and p.x < limit - 0.8:
                heading += (0.0 - heading) * 0.14  # past the wall's end: reach for the path edge
            p = Vector((p.x + math.cos(heading) * step, p.y + math.sin(heading) * step, 0))
            s += step
        return pts, sq

    for ri, (az_deg, amp, length, curl, fork) in enumerate(ROOTS):
        az = math.radians(az_deg)
        start = (BASE.x + math.cos(az) * 1.3, BASE.y + math.sin(az) * 1.3)
        pts, sq = run(start, az, length, curl, ri, reach_path=az_deg in (-42, 48))
        out.append((pts, sq))
        if fork:
            fi = int(len(pts) * rnd.uniform(0.40, 0.55))
            a_here = math.atan2(pts[fi + 1].y - pts[fi].y, pts[fi + 1].x - pts[fi].x)
            side = 1 if (ri % 2 == 0) else -1
            sc = sq[fi][0] / 0.36 * 0.8
            p2, s2 = run((pts[fi].x, pts[fi].y), a_here + side * rnd.uniform(0.45, 0.75), length * rnd.uniform(0.24, 0.34), -curl * 0.7 + side * 0.25, ri + 11, scale=min(1.0, sc))
            for i in range(len(p2)):
                g = math.exp(-i / 2.5)
                s2[i] = (s2[i][0] * (1 - g) + sq[fi][0] * 0.85 * g, s2[i][1] * (1 - g) + sq[fi][1] * 0.9 * g)
                p2[i].z = p2[i].z * (1 - g) + pts[fi].z * g
            out.append((p2, s2))
    return out


def build_trunk(tree: Tree, lod: int, name: str) -> bpy.types.Object:
    b = C.Builder()
    emit_trunk(b, tree, lod)
    for br in tree.branches:
        if lod == 1 and (br.level == 4 or (br.level == 3 and br.vis < 0.95)):
            continue
        if lod == 0 and br.level == 4 and br.vis < 0.85:
            continue
        r0 = br.r[0]
        if lod == 0:
            sides = 14 if r0 >= 1.1 else 12 if r0 >= 0.6 else 8 if r0 >= 0.33 else 6 if r0 >= 0.2 else 4 if r0 >= 0.1 else 3
            max_seg, bend = (3.2, 13.0) if br.level <= 1 else (2.8, 28.0) if br.level == 2 else (2.4, 40.0) if br.level == 3 else (9.0, 90.0)
            if br.level == 3 and br.vis < 0.75:
                sides, max_seg, bend = 3, 4.0, 60.0
        else:
            sides = 8 if r0 >= 1.1 else 6 if r0 >= 0.6 else 5 if r0 >= 0.33 else 4 if r0 >= 0.2 else 3
            max_seg, bend = (6.5, 30.0) if br.level <= 1 else (7.0, 60.0) if br.level == 2 else (9.0, 90.0)
        idx = _rings(br, max_seg, bend)
        rr = _collar(br)
        pts = [br.pts[i] for i in idx]
        radii = [rr[i] for i in idx]
        fl = 0.10 * C.smoothstep(0.3, 0.9, r0) if sides >= 9 else 0.0
        emit_tube(b, pts, radii, sides, flute=fl, n_flute=max(3, sides // 4), seed=sum(map(ord, br.name)) % 7)
    for ri, (pts, sq) in enumerate(root_paths(tree)):
        step = 1 if lod == 0 else 3
        ids = list(range(0, len(pts), step))
        if ids[-1] != len(pts) - 1:
            ids.append(len(pts) - 1)
        # thin the stations on the straight outer part
        if lod == 0:
            ids = [i for k, i in enumerate(ids) if i < 6 or k % 2 == 0 or i == len(pts) - 1]
        p = [pts[i] for i in ids]
        squash = [(sq[i][0], sq[i][1]) for i in ids]
        ridge = [0.06 + 0.5 * C.clamp01((sq[i][1] - 0.3) / 0.9) for i in ids]  # a plank's sharp back near the bole, round further out
        emit_tube(b, p, [1.0] * len(p), 8 if lod == 0 else 5, mat="Bark", squash=squash, fixed_up=True, reps=1, ridge=ridge)
    obj = b.build(name, smooth_angle=62.0, merge=0.0)
    return obj


def _dbg_levels(tree):
    pass


BARK_LIN = C.hex_rgb(C.PALETTE["Bark"][0])
MOSS_LIN = C.hex_rgb(C.PALETTE["Moss"][0])


def _moss_amount(co, n):
    """0..1: moss on up-facing bark low down, on the tops of the big limbs, and thick on the roots."""
    up = C.smoothstep(0.25, 0.85, n.z)
    low = 1 - C.smoothstep(1.0, 9.0, co.z)
    limb = C.smoothstep(9.0, 12.0, co.z) * (1 - C.smoothstep(19.0, 26.0, co.z)) * 0.75
    patch = C.smoothstep(-0.05, 0.32, C.fbm(co.x * 0.24, co.y * 0.24, co.z * 0.2, 2, 5))
    shade_side = C.smoothstep(-0.2, 0.7, n.x * 0.52 - n.y * 0.58)  # the side turned away from the sun
    a = up * (low * 0.85 + limb) * (0.12 + 0.88 * patch)
    a += (1 - C.smoothstep(0.3, 3.5, co.z)) * shade_side * patch * 0.55
    return C.clamp01(a)


def finish_bark(obj: bpy.types.Object, moss_faces: bool = True) -> None:
    """Moss as a real material on the faces where it is thick, painted bark elsewhere."""
    me = obj.data
    if moss_faces:
        me.materials.append(C.mat("Moss"))
        mi = len(me.materials) - 1
        mw = obj.matrix_world
        for p in me.polygons:
            if all(_moss_amount(mw @ me.vertices[v].co, p.normal) > 0.46 for v in p.vertices):
                p.material_index = mi

    def fn(co, n, m):
        a = _moss_amount(co, n)
        tone = 0.92 + 0.08 * C.fbm(co.x * 0.09, co.y * 0.09, co.z * 0.05, 2, 3)
        under = 1 - 0.22 * C.smoothstep(0.1, 0.9, -n.z)  # darker under limbs
        young = C.smoothstep(22.0, 31.0, co.z) * 0.08  # greyer, paler wood high in the light
        damp = 1 - 0.10 * (1 - C.smoothstep(0.0, 1.6, co.z))
        k = tone * under * damp
        bark = (BARK_LIN[0] * k * (1 + young), BARK_LIN[1] * k * (1 + young * 1.6), BARK_LIN[2] * k * (1 + young * 2.2))
        g = C.smoothstep(0.30, 0.80, a)
        mk = 0.50 + 0.26 * C.smoothstep(0.4, 1.0, a)
        mossc = tuple(mc * mk * 0.85 + bc * 0.15 for mc, bc in zip(MOSS_LIN, BARK_LIN))
        tgt = C.mix(bark, mossc, g)
        base = MOSS_LIN if m == "Moss" else BARK_LIN
        return tuple(min(1.0, t / bb) for t, bb in zip(tgt, base))

    C.paint(obj, fn)


# ------------------------------------------------------------------------------------------------
# canopy

DEEP = (0.17, 0.27, 0.27)  # deep in the crown: dark and a little blue
MID = (0.58, 0.68, 0.46)
RIM = (1.00, 0.96, 0.58)  # the sunlit rim: warm yellow-green
UNDER = (0.30, 0.42, 0.34)  # the shaded underside of a mass


class Canopy:
    """Accumulates cards / volumes with per-corner colour and normal, then builds one object."""

    def __init__(self):
        self.b = C.Builder()
        self.cols = []  # per face: list of per-corner colours
        self.nors = []  # per face: list of per-corner normals

    def face(self, mat, verts, uvs, cols, nors):
        self.b.add(mat, [tuple(v) for v in verts], [tuple(range(len(verts)))], uvs=[uvs] if uvs else None)
        self.cols.append(cols)
        self.nors.append(nors)

    def mesh(self, mat, verts, faces, cols, nors):
        for f in faces:
            self.b.add(mat, [tuple(verts[i]) for i in f], [tuple(range(len(f)))])
            self.cols.append([cols[i] for i in f])
            self.nors.append([nors[i] for i in f])

    def build(self, name):
        obj = self.b.build(name, smooth_angle=None, merge=0.0)
        me = obj.data
        assert len(me.polygons) == len(self.cols), "canopy faces were dropped by validate()"
        col = me.color_attributes["Col"]
        flat_n = []
        for p, cs, ns in zip(me.polygons, self.cols, self.nors):
            for li, c, n in zip(p.loop_indices, cs, ns):
                col.data[li].color = (min(1.0, c[0]), min(1.0, c[1]), min(1.0, c[2]), 1.0)
                flat_n.append(tuple(n))
        for p in me.polygons:
            p.use_smooth = True
        me.normals_split_custom_set(flat_n)
        me.update()
        return obj


def _leaf_colour(tree_top, cl: Clump, p: Vector, inner: float = 0.0):
    """Vertex colour for a leaf at p. Value is GROUPED, not sprinkled: each mass goes from a dark,
    slightly blue heart and underside to a warm yellow-green rim on its sun-facing shoulder; whole
    masses differ a little from each other so neighbours separate."""
    d = p - cl.c
    q = math.sqrt((d.x / cl.r.x) ** 2 + (d.y / cl.r.y) ** 2 + (d.z / cl.r.z) ** 2)
    depth = C.smoothstep(0.40, 1.0, q) * (1 - inner)
    rad = Vector((d.x / cl.r.x, d.y / cl.r.y, d.z / cl.r.z))
    if rad.length > 1e-6:
        rad.normalize()
    sun = rad.dot(SUN)
    c = C.mix(DEEP, MID, depth)
    under = C.smoothstep(-0.05, 0.75, -rad.z)
    c = C.mix(c, UNDER, under * 0.7)
    lit = C.smoothstep(-0.05, 0.65, sun) * C.smoothstep(0.62, 1.02, q) * (0.5 + 0.5 * cl.sunlit) * (1 - inner)
    c = C.mix(c, RIM, lit)
    group = 0.86 + 0.28 * ((cl.seed * 37 % 100) / 100.0)  # per-mass value step
    n = group * (0.94 + 0.10 * C.fbm(p.x * 0.11, p.y * 0.11, p.z * 0.11, 2, 9))
    return (min(1.0, c[0] * n), min(1.0, c[1] * n), min(1.0, c[2] * n))


def _soft_normal(cl: Clump, p: Vector, card_n: Vector):
    d = p - cl.c
    rad = Vector((d.x / (cl.r.x**2), d.y / (cl.r.y**2), d.z / (cl.r.z**2) * 0.6))
    if rad.length < 1e-6:
        rad = Vector((0, 0, 1))
    rad.normalize()
    n = rad * 0.62 + Vector((0, 0, 1)) * 0.22 + card_n * 0.16
    return n.normalized()


def add_card(cv: Canopy, cl: Clump, base: Vector, vdir: Vector, ndir: Vector, w: float, h: float, cell, rnd, mode: str, inner: float = 0.0, simple: bool = False, guard: bool = True, colour=None):
    """One leaf-cluster card. Its bottom-centre sits on the twig at `base` and it grows along `vdir`.
    mode 'cup' folds it into a shallow V along the twig, 'arch' lets the tip droop."""
    v = vdir.normalized()
    u = v.cross(ndir)
    if u.length < 1e-4:
        u = v.cross(Vector((0, 0, 1)))
    u.normalize()
    n = u.cross(v).normalized()
    u0, v0, u1, v1 = cell
    if rnd.random() < 0.5:
        u0, u1 = u1, u0  # mirror half of them so the painting does not repeat
    grid = []
    if simple:
        cols_, rows_ = (-1, 1), (0, 1)
    elif mode == "cup":
        cols_, rows_ = (-1, 0, 1), (0, 1)
    else:
        cols_, rows_ = (-1, 1), (0, 0.55, 1)
    cup = w * rnd.uniform(0.10, 0.20)
    droop = h * rnd.uniform(0.14, 0.30)
    for r_ in rows_:
        row = []
        for c_ in cols_:
            p = base + v * (h * r_) + u * (w * 0.5 * c_)
            if not simple:
                if mode == "cup":
                    p = p + n * (cup * abs(c_))
                else:
                    p = p - n * (droop * r_ * r_) + Vector((0, 0, -droop * 0.5 * r_ * r_))
            uv = (u0 + (u1 - u0) * (c_ + 1) / 2, v0 + (v1 - v0) * r_)
            row.append((p, uv))
        grid.append(row)
    low = min((p.z for row in grid for p, _ in row if abs(p.x) < PLAY_X + 0.3), default=99.0)
    if guard and low < PLAY_Z + 0.2:
        lift = Vector((0, 0, PLAY_Z + 0.2 - low))
        grid = [[(p + lift, uv) for p, uv in row] for row in grid]
    for j in range(len(rows_) - 1):
        for i in range(len(cols_) - 1):
            quad = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]]
            ps = [q_[0] for q_ in quad]
            cv.face("LeafCard", ps, [q_[1] for q_ in quad], [(colour(p) if colour else _leaf_colour(None, cl, p, inner)) for p in ps], [_soft_normal(cl, p, n) for p in ps])


def _clamp_play(p: Vector, margin: float = 0.0):
    """Push a point out of the play volume (|x| < 3.6, z < 8.5)."""
    if abs(p.x) < PLAY_X + margin and p.z < PLAY_Z + margin:
        p = p.copy()
        p.z = PLAY_Z + margin
    return p


def _blob(cv: Canopy, cl: Clump, c: Vector, r: Vector, mat: str, seg: int, rings: int, tint, seed: int, flat_bottom: float = 0.55):
    verts, cols, nors, faces = [], [], [], []
    for j in range(rings + 1):
        ph = math.pi * j / rings
        for k in range(seg):
            a = math.tau * k / seg
            d = Vector((math.sin(ph) * math.cos(a), math.sin(ph) * math.sin(a), math.cos(ph)))
            s = 1 + 0.22 * C.fbm(d.x * 1.7 + seed, d.y * 1.7, d.z * 1.7, 2, seed)
            zz = d.z * (1.0 if d.z > 0 else flat_bottom)
            p = c + Vector((d.x * r.x * s, d.y * r.y * s, zz * r.z * s))
            verts.append(p)
            base = _leaf_colour(None, cl, p, inner=0.35)
            cols.append((base[0] * tint[0], base[1] * tint[1], base[2] * tint[2]))
            nors.append(Vector((d.x / r.x, d.y / r.y, d.z / r.z + 0.25)).normalized())
    for j in range(rings):
        for k in range(seg):
            k2 = (k + 1) % seg
            if j == 0:
                faces.append((j * seg + k, (j + 1) * seg + k, (j + 1) * seg + k2))
            elif j == rings - 1:
                faces.append((j * seg + k, (j + 1) * seg + k, j * seg + k2))
            else:
                faces.append((j * seg + k, (j + 1) * seg + k, (j + 1) * seg + k2, j * seg + k2))
    cv.mesh(mat, verts, faces, cols, nors)


def build_canopy(tree: Tree, lod: int, name: str, card_budget: int) -> bpy.types.Object:
    cv = Canopy()
    rnd = random.Random(404 + lod)
    total_w = sum(cl.r.x * cl.r.y * (0.35 + cl.vis) for cl in tree.clumps)
    up = Vector((0, 0, 1))
    stats = {"cards": 0}
    for cl in tree.clumps:
        share = cl.r.x * cl.r.y * (0.35 + cl.vis) / total_w
        n_cards = max(18 if lod == 0 else 8, int(card_budget * share))
        # ---- inner volumes: stop see-through
        seg, rings = (8, 4) if lod == 0 else (6, 3)
        fill = 0.62 if lod == 0 else 0.74
        _blob(cv, cl, cl.c + Vector((0, 0, cl.r.z * 0.06)), cl.r * fill, "FoliageJade", seg, rings, (1.0, 1.0, 1.0), cl.seed)
        if lod == 0 and cl.vis >= 0.8:
            for lc, lr in cl.lobes[1:]:
                _blob(cv, cl, lc, lr * 0.58, "FoliageJade", 5, 3, (1.0, 1.0, 1.0), cl.seed + 3)
        if cl.sunlit:
            # sunlit new growth: a lobe on the sun-facing shoulder
            off = Vector((SUN.x * cl.r.x * 0.42, SUN.y * cl.r.y * 0.42, cl.r.z * 0.34))
            _blob(cv, cl, cl.c + off, Vector((cl.r.x * 0.46, cl.r.y * 0.46, cl.r.z * 0.5)), "FoliageLight", 6 if lod == 0 else 5, 3, (1.5, 1.35, 1.2), cl.seed + 9)
        # ---- cards on the twigs: grown along them
        entry = cl.entry or cl.c
        made = 0
        tips = cl.tips
        per_tip = 2 if lod == 0 else 1
        for (tip, tdir) in tips:
            for k in range(per_tip):
                if made >= n_cards * 0.45:
                    break
                rad = (tip - cl.c)
                radn = Vector((rad.x / cl.r.x**2, rad.y / cl.r.y**2, rad.z / cl.r.z**2)).normalized()
                jit = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.6, 0.6)))
                vdir = (tdir * 0.7 + radn * 0.35 + jit * 0.35).normalized()
                nd = (radn + jit * 0.5 + up * 0.2).normalized()
                size = rnd.uniform(2.3, 3.8) * (1.0 if lod == 0 else 1.35)
                base = tip - vdir * size * rnd.uniform(0.22, 0.42)
                lit = cl.sunlit and radn.dot(SUN) > 0.15
                cell = TL.UV_NEW if (lit and rnd.random() < 0.7) else TL.UV_JADE
                add_card(cv, cl, _clamp_play(base, 0.6), vdir, nd, size * rnd.uniform(0.85, 1.1), size, cell, rnd, "cup" if rnd.random() < 0.5 else "arch", simple=(lod == 1))
                made += 1
        # ---- shell cards: shingled over every lobe, sprays radiating from where the branch enters
        lobes = cl.lobes
        areas = [lr.x * lr.y for _, lr in lobes]
        asum = sum(areas)
        remaining = max(0, n_cards - made)
        ga = math.pi * (3 - math.sqrt(5))
        for (lc, lr), ar in zip(lobes, areas):
            cnt = max(3, int(remaining * ar / asum))
            ph0 = rnd.uniform(0, math.tau)
            placed = 0
            k = 0
            while placed < cnt and k < cnt * 4:
                zz = 1 - 2 * ((k + 0.5) / (cnt * 1.6) % 1.0)
                k += 1
                # the crown's tops are never seen: thin them. The underside and rim are the show.
                if zz > 0.45 and rnd.random() < 0.55:
                    continue
                rr = math.sqrt(max(0.0, 1 - zz * zz))
                a = ph0 + k * ga
                d = Vector((rr * math.cos(a), rr * math.sin(a), zz))
                inner = 1.0 if (rnd.random() < 0.14) else 0.0
                shell = rnd.uniform(0.50, 0.66) if inner else rnd.uniform(0.84, 1.04)
                p = lc + Vector((d.x * lr.x, d.y * lr.y, d.z * lr.z * (1.0 if d.z > 0 else 0.8))) * shell
                # skip cards buried inside a neighbouring lobe
                if not inner and any((lc2 - lc).length > 1e-3 and math.sqrt(((p.x - lc2.x) / lr2.x) ** 2 + ((p.y - lc2.y) / lr2.y) ** 2 + ((p.z - lc2.z) / lr2.z) ** 2) < 0.72 for lc2, lr2 in lobes):
                    continue
                radn = Vector((d.x / lr.x, d.y / lr.y, d.z / lr.z)).normalized()
                jit = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1)))
                nd = (radn + jit * 0.42).normalized()
                flow = (p - entry)
                flow = flow - nd * flow.dot(nd)
                if flow.length < 0.2:
                    flow = jit - nd * jit.dot(nd)
                vdir = (flow.normalized() + Vector((0, 0, -0.30)) + jit * 0.45).normalized()
                size = rnd.uniform(1.7, 3.0) + 1.1 * C.smoothstep(0.1, -0.6, d.z)  # bigger sprays on the lower rim
                if lod == 1:
                    size *= 1.45
                size = min(size, 4.0 if lod == 0 else 4.8)
                lit = cl.sunlit and radn.dot(SUN) > 0.2 and not inner
                cell = TL.UV_NEW if (lit and rnd.random() < 0.75) else TL.UV_JADE
                base = _clamp_play(p - vdir * size * 0.45, 0.7)
                big = size > 2.6 and lod == 0
                add_card(cv, cl, base, vdir, nd, size * rnd.uniform(0.82, 1.08), size, cell, rnd, "arch" if d.z < 0.1 else "cup", inner=inner * 0.8, simple=not big)
                placed += 1
                made += 1
        stats["cards"] += made
    # ---- hanging strands under the limbs over the path
    srnd = random.Random(8)
    vine_cl = Clump("vine", 0, 30, 14, 30, 60, 6, 1, 0, 1)
    for (x, y, ztop, length) in STRANDS if lod == 0 else STRANDS[::2]:
        zb = ztop - length
        if abs(x) < PLAY_X + 0.9:
            zb = max(zb, PLAY_Z + 0.25)
        length = ztop - zb
        w = min(2.6, length * srnd.uniform(0.50, 0.62))
        ang = srnd.uniform(0, math.pi)
        for k in range(2):
            a = ang + k * math.pi / 2 + srnd.uniform(-0.25, 0.25)
            ux, uy = math.cos(a) * w * 0.5, math.sin(a) * w * 0.5
            sway = Vector((srnd.uniform(-0.25, 0.25), srnd.uniform(-0.25, 0.25), 0))
            ps = [Vector((x - ux, y - uy, zb)) + sway, Vector((x + ux, y + uy, zb)) + sway, Vector((x + ux, y + uy, ztop)), Vector((x - ux, y - uy, ztop))]
            u0, v0, u1, v1 = TL.UV_VINE
            cols = [(0.66, 0.74, 0.46), (0.66, 0.74, 0.46), (0.36, 0.46, 0.32), (0.36, 0.46, 0.32)]
            nn = Vector((-uy, ux, 0)).normalized()
            nors = [(nn * 0.5 + Vector((0, 0, 0.6))).normalized()] * 4
            cv.face("LeafCard", ps, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], cols, nors)
    obj = cv.build(name)
    print(f"[tree] {name}: {stats['cards']} leaf cards, {C.tri_count(obj)} tris")
    return obj


# ------------------------------------------------------------------------------------------------
# shadow caster


def build_shadow(tree: Tree, name: str) -> bpy.types.Object:
    """Cheap caster with the SAME openings as the canopy: one lobed lens per clump + the main limbs.
    The lens outline is the plan outline of the clump's lobes (notched, not a convex hull) with a ragged
    edge, so the shade on the paving has a leafy, uneven border instead of straight polygon sides."""
    b = C.Builder()
    for cl in tree.clumps:
        # clumps whose shadow can reach the path get the finer outline
        sx_ = cl.c.x + SX * cl.c.z
        on_path = abs(sx_) < 3.3 + cl.r.x * 1.6 + 1.0
        seg = 14 if on_path else 6
        rnd = random.Random(cl.seed + 400)
        ph = [rnd.uniform(0, math.tau) for _ in range(3)]
        ring = []
        for k in range(seg):
            a = math.tau * k / seg
            ux, uy = math.cos(a), math.sin(a)
            ext = 0.2
            for lc, lr in cl.lobes:
                # where the ray from the clump centre leaves this lobe's plan ellipse
                dx, dy = (lc.x - cl.c.x) / lr.x, (lc.y - cl.c.y) / lr.y
                ex, ey = ux / lr.x, uy / lr.y
                qa = ex * ex + ey * ey
                qb = -2 * (ex * dx + ey * dy)
                qc = dx * dx + dy * dy - 1
                disc = qb * qb - 4 * qa * qc
                if disc >= 0:
                    ext = max(ext, (-qb + math.sqrt(disc)) / (2 * qa))
            rag = 1 + (0.07 * math.sin(5 * a + ph[0]) + 0.05 * math.sin(8 * a + ph[1]) + (0.05 if k % 2 else -0.05)) * (1.0 if on_path else 0.5)
            ext *= 0.95 * rag
            ring.append((cl.c.x + ux * ext, cl.c.y + uy * ext, cl.c.z - cl.r.z * 0.1))
        top = (cl.c.x, cl.c.y, cl.c.z + cl.r.z * 0.8)
        bot = (cl.c.x, cl.c.y, cl.c.z - cl.r.z * 0.7)
        verts = ring + [top, bot]
        faces = []
        for k in range(seg):
            k2 = (k + 1) % seg
            faces.append((k, k2, seg))
            faces.append((k2, k, seg + 1))
        b.add("FoliageJade", verts, faces)
    for br in tree.branches:
        if br.level > 2 or (br.level == 2 and br.r[0] < 0.27):
            continue
        sides = 4 if br.level < 2 else 3
        idx = _rings(br, 9.0 if br.level < 2 else 30.0, 55.0 if br.level < 2 else 120.0)
        emit_tube(b, [br.pts[i] for i in idx], [br.r[i] for i in idx], sides, cap=False)
    # trunk: a tapering 7-gon up to the fork
    prof = [(2.9, -0.3), (2.6, 1.2), (2.4, 4.0), (2.3, 6.5)]
    ring_pts = []
    for r, z in prof:
        c = _trunk_centre(max(0.0, z))
        ring_pts.append([(c.x + math.cos(math.tau * k / 7) * r, c.y + math.sin(math.tau * k / 7) * r, z) for k in range(7)])
    verts = [p for ring in ring_pts for p in ring]
    faces = [(j * 7 + k, j * 7 + (k + 1) % 7, (j + 1) * 7 + (k + 1) % 7, (j + 1) * 7 + k) for j in range(len(prof) - 1) for k in range(7)]
    b.add("Bark", verts, faces)
    obj = b.build(name, smooth_angle=None, merge=0.0)
    return obj


# ------------------------------------------------------------------------------------------------
# diagnostics


def shadow_map(objs, path, x_range=(-40.0, 30.0), y_range=(-30.0, 100.0), scale=8):
    """Project the casters along the sun onto z = 0 and write a top-down map (numpy rasteriser).
    Returns a list of (y0, y1) sun pools on the path's centre lanes."""
    import numpy as np

    W = int((y_range[1] - y_range[0]) * scale)
    H = int((x_range[1] - x_range[0]) * scale)
    shade = np.zeros((H, W), np.float32)
    for o in objs:
        me = o.data
        mw = o.matrix_world
        gv = []
        for v in me.vertices:
            p = mw @ v.co
            gx, gy = ground(p)
            gv.append(((gy - y_range[0]) * scale, (x_range[1] - gx) * scale))  # image x = track Y, image y = -X
        for poly in me.polygons:
            ids = list(poly.vertices)
            for k in range(1, len(ids) - 1):
                (ax, ay), (bx, by), (cx, cy) = gv[ids[0]], gv[ids[k]], gv[ids[k + 1]]
                x0, x1 = int(max(0, math.floor(min(ax, bx, cx)))), int(min(W - 1, math.ceil(max(ax, bx, cx))))
                y0, y1 = int(max(0, math.floor(min(ay, by, cy)))), int(min(H - 1, math.ceil(max(ay, by, cy))))
                if x1 < x0 or y1 < y0:
                    continue
                ys, xs = np.mgrid[y0 : y1 + 1, x0 : x1 + 1]
                xs = xs + 0.5
                ys = ys + 0.5
                d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
                if abs(d) < 1e-9:
                    continue
                w0 = ((bx - xs) * (cy - ys) - (by - ys) * (cx - xs)) / d
                w1 = ((cx - xs) * (ay - ys) - (cy - ys) * (ax - xs)) / d
                w2 = 1 - w0 - w1
                inside = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
                shade[y0 : y1 + 1, x0 : x1 + 1][inside] = 1.0
    # picture: lawn, deck, shade
    img = np.zeros((H, W, 3), np.float32)
    xs_m = x_range[1] - (np.arange(H) + 0.5) / scale
    ys_m = y_range[0] + (np.arange(W) + 0.5) / scale
    deck = (np.abs(xs_m) <= 3.3)[:, None] & ((ys_m >= -30) & (ys_m <= 100))[None, :]
    img[...] = np.array([0.50, 0.62, 0.36], np.float32)
    img[deck] = np.array([0.90, 0.84, 0.70], np.float32)
    img *= (1 - 0.62 * shade)[..., None]
    # markers: start (Y 0), every 10 m tick, hurdle at Y 60, gate at Y 92
    def col(y, c, x0=-3.3, x1=3.3):
        xi = int((y - y_range[0]) * scale)
        r0, r1 = int((x_range[1] - x1) * scale), int((x_range[1] - x0) * scale)
        img[r0:r1, max(0, xi - 1) : xi + 1] = c

    for y in range(-20, 100, 10):
        col(y, (0.35, 0.35, 0.35), 3.3, 4.6)
    col(0, (0.1, 0.4, 0.9), -3.3, 3.3)
    col(60, (0.95, 0.2, 0.15), -1.3, 1.3)
    col(92, (0.9, 0.6, 0.1), -5.2, 5.2)
    TL.write_png(path, (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8))
    # pools along the centre three lanes
    r0, r1 = int((x_range[1] - 2.2) * scale), int((x_range[1] + 2.2) * scale)
    lit = 1 - shade[r0:r1].mean(axis=0)
    pools = []
    start = None
    for i, v in enumerate(lit):
        y = y_range[0] + i / scale
        if v > 0.6 and start is None:
            start = y
        if (v <= 0.6 or i == len(lit) - 1) and start is not None:
            if y - start >= 1.5:
                pools.append((round(start, 1), round(y, 1)))
            start = None
    return pools
