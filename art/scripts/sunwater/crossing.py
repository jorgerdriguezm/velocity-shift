"""Sunwater Crossing: the aqueduct, the lift wheel and everything water touches.  -> public/models/crossing.glb

    blender --background --factory-startup --python-exit-code 1 --python art/scripts/sunwater/crossing.py
    ... crossing.py -- --only AqBayHero,AqPier      build a subset (no export)
    ... crossing.py -- --shots                      also render the review stills into shots/sunwater/art/crossing/

"A huge botanical machine lifts water out of a gorge." One design language for every piece:
branching ribs (structure forks like limbs), glazed turquoise tile, burnished copper with verdigris
where it is wet, pale limestone, jade foliage, coral accents.

Module frame (all aqueduct modules): the aqueduct axis runs along Blender +X, the module is centred on
the origin, z = 0 is the runner's deck (the datum). Shared elevations: springing +2.0, channel floor
+12.2, water +13.0, parapet top +14.0. See the notes passed to write_manifest() for every interface
number the game places by.
"""
from __future__ import annotations

import math
import sys
from math import atan2, cos, hypot, pi, radians, sin, sqrt, tan
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from sunwater.common import *  # noqa: F401,F403
    from sunwater import textures_stone
else:
    from .common import *  # noqa: F401,F403
    from . import textures_stone

SHOTS = ROOT / "shots" / "sunwater" / "art" / "crossing"

# ------------------------------------------------------------------------------------------------
# Shared elevations (metres above the deck datum) and the cross-section every bay end presents.

SPRING = 2.0  # arch springing = pier top
CH_FLOOR = 12.2
WATER = 13.0
PARAPET = 14.0
HY = 2.30  # half depth of the walls (piers are 4.6 deep)
CH_HALF = 1.5  # channel inner half width
ZB = 10.9  # underside of the beam that carries the channel (top of the open spandrels)
Z_CORN0, Z_CORN1 = 11.35, 11.88  # cornice
Z_TILE0, Z_TILE1 = 12.40, 13.56  # tile frieze (scuppers are punched through it)
Z_COPE = 13.66
PIPE_X = 1.25  # downpipe offset from the joint; -Y face: on the +X end of a bay, +Y face: -X end

STONE = {"Limestone", "LimestoneCarved", "LimestoneDark", "Rock", "Paving"}
L_STONE = hex_rgb("E9DCC0")


# ------------------------------------------------------------------------------------------------
# Small geometry helpers on top of common.Builder. Everything orients its own faces, so the
# generators below never have to think about winding.


def bez2(p0, p1, p2, n):
    p0, p1, p2 = Vector(p0), Vector(p1), Vector(p2)
    return [((1 - t) ** 2) * p0 + 2 * (1 - t) * t * p1 + t * t * p2 for t in (i / n for i in range(n + 1))]


def bez3(p0, p1, p2, p3, n):
    p0, p1, p2, p3 = Vector(p0), Vector(p1), Vector(p2), Vector(p3)
    out = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        out.append(u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3)
    return out


def _newell(pts):
    n = Vector((0, 0, 0))
    for i in range(len(pts)):
        a, c = pts[i], pts[(i + 1) % len(pts)]
        n += Vector(((a.y - c.y) * (a.z + c.z), (a.z - c.z) * (a.x + c.x), (a.x - c.x) * (a.y + c.y)))
    return n


def loft(b, mat, rings, closed=True, cap0=False, cap1=False, skip=(), tint=None):
    """Skin a list of rings (same point count). Faces point away from the ring interior whatever
    the order the rings were given in. `skip` = side indices (in the given order) to leave out."""
    rings = [[Vector(p) for p in r] for r in rings]
    n = len(rings[0])
    c0 = sum(rings[0], Vector()) / n
    c1 = sum(rings[1], Vector()) / n
    flip = _newell(rings[0]).dot(c1 - c0) < 0
    verts = [tuple(p) for r in rings for p in r]
    faces = []
    sides = n if closed else n - 1
    for i in range(len(rings) - 1):
        for j in range(sides):
            if j in skip:
                continue
            j2 = (j + 1) % n
            f = (i * n + j, i * n + j2, (i + 1) * n + j2, (i + 1) * n + j)
            faces.append(tuple(reversed(f)) if flip else f)
    if cap0:
        f = tuple(range(n))
        faces.append(f if flip else tuple(reversed(f)))
    if cap1:
        base = (len(rings) - 1) * n
        f = tuple(range(base, base + n))
        faces.append(tuple(reversed(f)) if flip else f)
    b.add(mat, verts, faces, tint=tint)


def grid(b, mat, rows, toward, tint=None):
    """A sheet of quads from a grid of points; `toward` is roughly the way its middle should face."""
    m, n = len(rows), len(rows[0])
    tot = Vector((0, 0, 0))
    for i in range(m - 1):
        for j in range(n - 1):
            a, c, d, e = Vector(rows[i][j]), Vector(rows[i][j + 1]), Vector(rows[i + 1][j]), Vector(rows[i + 1][j + 1])
            tot += (c - a).cross(d - a) + (d - e).cross(c - e)
    flip = tot.dot(Vector(toward)) < 0
    verts = [tuple(p) for r in rows for p in r]
    faces = []
    for i in range(m - 1):
        for j in range(n - 1):
            f = (i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j)
            faces.append(tuple(reversed(f)) if flip else f)
    b.add(mat, verts, faces, tint=tint)


def quad(b, mat, p0, p1, p2, p3, toward, nu=1, nv=1, tint=None):
    """Bilinear quad p0-p1 (u) / p0-p3 (v), optionally pre-divided so vertex colour can vary on it."""
    p0, p1, p2, p3 = Vector(p0), Vector(p1), Vector(p2), Vector(p3)
    rows = []
    for j in range(nv + 1):
        t = j / nv
        a, c = p0.lerp(p3, t), p1.lerp(p2, t)
        rows.append([a.lerp(c, i / nu) for i in range(nu + 1)])
    grid(b, mat, rows, toward, tint)


def xprism(b, mat, yz, x0, x1, caps=True, skip=(), tint=None):
    loft(b, mat, [[(x0, y, z) for y, z in yz], [(x1, y, z) for y, z in yz]], cap0=caps, cap1=caps, skip=skip, tint=tint)


def yprism(b, mat, xz, y0, y1, caps=True, skip=(), tint=None):
    loft(b, mat, [[(x, y0, z) for x, z in xz], [(x, y1, z) for x, z in xz]], cap0=caps, cap1=caps, skip=skip, tint=tint)


def zprism(b, mat, xy, z0, z1, caps=True, skip=(), tint=None, taper=1.0, centre=(0, 0)):
    top = [(centre[0] + (x - centre[0]) * taper, centre[1] + (y - centre[1]) * taper) for x, y in xy]
    loft(b, mat, [[(x, y, z0) for x, y in xy], [(x, y, z1) for x, y in top]], cap0=caps, cap1=caps, skip=skip, tint=tint)


def limb(b, mat, pts, r0, r1, sides=6, flare=0.0, caps=True):
    """A tapering round limb along a polyline; `flare` swells the root like a branch collar."""
    n = len(pts)
    radii = []
    for i in range(n):
        t = i / (n - 1)
        r = lerp(r0, r1, t)
        if flare:
            r *= 1 + flare * max(0.0, 1 - t * (n - 1) / 1.2) ** 2
        radii.append(r)
    b.tube(mat, [tuple(p) for p in pts], radii, sides=sides, caps=caps)


def collar(b, mat, p, direction, r, h=0.16, sides=8):
    d = Vector(direction).normalized()
    p = Vector(p)
    b.tube(mat, [tuple(p - d * h / 2), tuple(p + d * h / 2)], r, sides=sides)


def revolve(b, mat, profile, seg, xf, flip=False, a0=0.0, a1=2 * pi, tint=None):
    """Revolve [(radius, height)] about the local Z axis of `xf`. The outside is on the RIGHT of the
    profile as drawn with radius to the right and height up: a vase drawn bottom-to-top, or a disc
    face drawn rim-to-centre, comes out facing the viewer. `flip` reverses that."""
    closed = abs((a1 - a0) - 2 * pi) < 1e-6
    n = len(profile)
    rows = []
    for j in range(seg + 1):
        a = a0 + (a1 - a0) * j / seg
        rows.append([xf @ Vector((r * cos(a), r * sin(a), h)) for r, h in profile])
    if closed:
        rows[-1] = rows[0]
    # Decide the winding on one honest facet: the profile segment with the largest swept area.
    k = max(range(n - 1), key=lambda i: hypot(profile[i + 1][0] - profile[i][0], profile[i + 1][1] - profile[i][1]) * (profile[i][0] + profile[i + 1][0]))
    (ra, ha), (rb, hb) = profile[k], profile[k + 1]
    s = -1.0 if flip else 1.0
    am = a0 + (a1 - a0) * 0.5 / seg
    want = xf.to_3x3() @ Vector((s * (hb - ha) * cos(am), s * (hb - ha) * sin(am), s * -(rb - ra)))
    p00, p01, p10, p11 = rows[0][k], rows[0][k + 1], rows[1][k], rows[1][k + 1]
    got = (p01 - p00).cross(p10 - p00) + (p10 - p11).cross(p01 - p11)
    rev = got.dot(want) < 0
    verts = [tuple(q) for r in rows for q in r]
    faces = []
    for i in range(seg):
        for j in range(n - 1):
            f = (i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j)
            faces.append(tuple(reversed(f)) if rev else f)
    b.add(mat, verts, faces, tint=tint)


def add_facing(b, mat, pts, faces, xf, want=(0, 0, 1), tint=None):
    """Raw faces given in a local frame; each is wound to face `want` (local), then transformed."""
    w = Vector(want)
    out = []
    for f in faces:
        n = _newell([Vector(pts[i]) for i in f])
        out.append(tuple(f) if n.dot(w) >= 0 else tuple(reversed(f)))
    b.add(mat, pts, out, xf, tint=tint)


def face_y(sy, x=0.0, z=0.0, y=0.0):
    """Frame for things designed 'in elevation': local X = along the wall, local Z = out of the wall
    (so revolve()'s axis is the wall normal), local Y = up... mapped to the world for the face whose
    outward normal is sy*Y, centred at (x, y, z)."""
    # local (lx, ly, lz) -> world (sx*lx, sy*lz, ly): keep it right-handed for both faces.
    m = Matrix(((-sy, 0, 0, x), (0, 0, sy, y), (0, 1, 0, z), (0, 0, 0, 1)))
    return m


class Arch:
    """A basket-handle (superellipse) arch in the XZ plane. n = 2 is an ellipse; larger n fills the
    haunches. `at(theta, d)` returns the point offset d outward along the normal."""

    def __init__(self, a, rise, n=2.0, zs=SPRING):
        self.a, self.rise, self.n, self.zs = a, rise, n, zs
        self._tab = None

    def at(self, th, d=0.0):
        c, s = cos(th), sin(th)
        e = 2.0 / self.n
        sg = 1.0 if c >= 0 else -1.0
        ux, uz = sg * abs(c) ** e, abs(s) ** e
        gx = sg * (abs(ux) ** (self.n - 1)) / self.a
        gz = (abs(uz) ** (self.n - 1)) / self.rise
        ln = hypot(gx, gz) or 1.0
        return (self.a * ux + d * gx / ln, self.zs + self.rise * uz + d * gz / ln)

    def theta_at_x(self, x, d=0.0):
        """theta in [0, pi/2] (right half) whose offset point has this |x|."""
        lo, hi = 0.0, pi / 2
        for _ in range(40):
            mid = (lo + hi) / 2
            if self.at(mid, d)[0] > abs(x):
                lo = mid
            else:
                hi = mid
        th = (lo + hi) / 2
        return th if x >= 0 else pi - th

    def z_at_x(self, x, d=0.0):
        return self.at(self.theta_at_x(x, d), d)[1]

    def theta_at_z(self, z, d=0.0):
        lo, hi = 0.0, pi / 2
        for _ in range(40):
            mid = (lo + hi) / 2
            if self.at(mid, d)[1] < z:
                lo = mid
            else:
                hi = mid
        return (lo + hi) / 2

    def _table(self):
        if self._tab is None:
            n = 400
            pts = [self.at(pi * i / n) for i in range(n + 1)]
            acc = [0.0]
            for i in range(n):
                acc.append(acc[-1] + hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]))
            self._tab = acc
        return self._tab

    @property
    def length(self):
        return self._table()[-1]

    def theta_at_s(self, s):
        """Arc length along the intrados, measured from the +X springing."""
        tab = self._table()
        n = len(tab) - 1
        s = min(max(s, 0.0), tab[-1])
        lo, hi = 0, n
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if tab[mid] <= s:
                lo = mid
            else:
                hi = mid
        f = (s - tab[lo]) / max(1e-9, tab[hi] - tab[lo])
        return pi * (lo + f) / n

    def sp(self, s, y, d=0.0):
        """Soffit parameter space (arc length, depth, offset) -> world point."""
        x, z = self.at(self.theta_at_s(s), d)
        return (x, y, z)


def arch_band(b, mat, arch, d0, d1, y0, y1, thetas, skip=(), caps=True, tint=None):
    rings = []
    for th in thetas:
        (xa, za), (xb, zb) = arch.at(th, d0), arch.at(th, d1)
        rings.append([(xa, y0, za), (xa, y1, za), (xb, y1, zb), (xb, y0, zb)])
    loft(b, mat, rings, cap0=caps, cap1=caps, skip=skip, tint=tint)


def soffit_rib(b, mat, arch, path, w_top, w_bot, d_top, d_bot=0.0):
    """A rib on the underside of the vault following a path in (arc length, y) space."""
    rings = []
    n = len(path)
    for i in range(n):
        s0, y0 = path[max(0, i - 1)]
        s1, y1 = path[min(n - 1, i + 1)]
        ds, dy = s1 - s0, y1 - y0
        ln = hypot(ds, dy) or 1.0
        ps, py = -dy / ln, ds / ln
        s, y = path[i]
        rings.append([arch.sp(s + ps * o, y + py * o, d) for o, d in ((-w_top / 2, d_top), (-w_bot / 2, d_bot), (w_bot / 2, d_bot), (w_top / 2, d_top))])
    loft(b, mat, rings, closed=False)


# ------------------------------------------------------------------------------------------------
# Kit: one node is assembled from four builders that are finished differently.


class Kit:
    def __init__(self, bevel=0.04):
        self.hard = Builder()  # masonry, crisp
        self.bev = Builder()  # masonry whose arrises catch the light: bevelled
        self.round = Builder()  # limbs, pipes, domes: smooth shaded
        self.sheet = Builder()  # water, fabric, cards: explicit UVs, never welded or bevelled
        self.bevel = bevel

    def finish(self, name, bevel=True):
        objs = []
        if self.hard.f:
            objs.append(self.hard.build(name + "_h", smooth_angle=30))
        if self.bev.f:
            objs.append(self.bev.build(name + "_b", smooth_angle=30, bevel=self.bevel if bevel else 0.0))
        if self.round.f:
            objs.append(self.round.build(name + "_r", smooth_angle=62))
        if self.sheet.f:
            objs.append(self.sheet.build(name + "_s", smooth_angle=62, merge=0.0))
        o = join(objs, name)
        return o


def dice(obj, step=0.9, materials=STONE, axes=(0, 2), min_area=1.4, zmin=-1e9, extra=()):
    """Cut big flat masonry faces on a regular lattice so vertex colour (damp streaks, moss, bleach)
    and the baked occlusion have somewhere to live. Only faces of `materials` larger than `min_area`
    are cut; small detail is left alone."""
    me = obj.data
    names = [s.material.name if s.material else "" for s in obj.material_slots]
    idx = {i for i, n in enumerate(names) if n in materials}
    bm = bmesh.new()
    bm.from_mesh(me)
    lay = bm.faces.layers.int.new("dice")
    any_ = False
    for f in bm.faces:
        if f.material_index in idx and f.calc_area() > min_area and f.calc_center_median().z > zmin:
            f[lay] = 1
            any_ = True
    if any_:
        for ax in axes:
            cand = [f for f in bm.faces if f[lay]]
            lo = min(v.co[ax] for f in cand for v in f.verts)
            hi = max(v.co[ax] for f in cand for v in f.verts)
            no = Vector((0, 0, 0))
            no[ax] = 1.0
            k = math.floor(lo / step) + 1
            while k * step < hi - 1e-4:
                c = k * step
                faces = [f for f in bm.faces if f[lay] and min(v.co[ax] for v in f.verts) < c - 0.08 and max(v.co[ax] for v in f.verts) > c + 0.08]
                if faces:
                    geom = set(faces)
                    for f in faces:
                        geom.update(f.edges)
                        geom.update(f.verts)
                    co = Vector((0, 0, 0))
                    co[ax] = c
                    bmesh.ops.bisect_plane(bm, geom=list(geom), dist=1e-5, plane_co=co, plane_no=no)
                k += 1
    # extra planes (axis, coordinate, lo, hi on the other axis...): where a streak has to be drawn
    # sharper than the lattice allows; these also cut tile and smaller faces.
    tile = {i for i, n in enumerate(names) if n in ("TileTurquoise", "TileDeep")}
    for ax, c in extra:
        faces = [f for f in bm.faces if (f.material_index in idx or f.material_index in tile) and f.calc_area() > 0.12 and min(v.co[ax] for v in f.verts) < c - 0.05 and max(v.co[ax] for v in f.verts) > c + 0.05]
        if faces:
            geom = set(faces)
            for f in faces:
                geom.update(f.edges)
                geom.update(f.verts)
            no = Vector((0, 0, 0))
            no[ax] = 1.0
            co = Vector((0, 0, 0))
            co[ax] = c
            bmesh.ops.bisect_plane(bm, geom=list(geom), dist=1e-5, plane_co=co, plane_no=no)
    bm.faces.layers.int.remove(lay)
    bm.to_mesh(me)
    bm.free()
    me.update()


def clamp_col(obj, lo=0.0, hi=1.0):
    import numpy as np

    col = obj.data.color_attributes.get("Col")
    if col is None:
        return
    a = np.empty(len(col.data) * 4, dtype=np.float32)
    col.data.foreach_get("color", a)
    a = a.reshape(-1, 4)
    a[:, :3] = np.clip(a[:, :3], lo, hi)
    a[:, 3] = 1.0
    col.data.foreach_set("color", a.ravel())


def swap_material(obj, src, dst, test):
    """Re-assign faces of material `src` to `dst` where test(world_centre, world_normal) is true
    (verdigris where copper is wet, moss on wet ledges)."""
    me = obj.data
    names = [s.material.name if s.material else "" for s in obj.material_slots]
    if src not in names:
        return 0
    if dst not in names:
        me.materials.append(mat(dst))
        names.append(dst)
    si, di = names.index(src), names.index(dst)
    mw = obj.matrix_world
    n = 0
    for p in me.polygons:
        if p.material_index == si and test(mw @ p.center, p.normal):
            p.material_index = di
            n += 1
    return n


# ------------------------------------------------------------------------------------------------
# Colour: age and wetness. Everything multiplies the palette colour, so 1.0 = clean sunlit stone and
# the neutral wall sits a little under that; nothing here is high-frequency.

WET = (0.60, 0.63, 0.62)
RUNOFF = (0.66, 0.84, 0.74)  # green copper run-off on stone
MOSS_ON_STONE = (0.30, 0.42, 0.17)
GRIME = (0.72, 0.70, 0.66)


def streak_mask(co, x0, ztop, length, w0=0.22, w1=0.75, axis=0, seed=3):
    dz = ztop - co.z
    if dz < -0.05 or dz > length:
        return 0.0
    t = clamp01(dz / length)
    w = lerp(w0, w1, t)
    wob = (noise3(co.z * 0.31, x0 * 1.7, 0.3, seed) - 0.5) * 0.9 * t
    d = abs(co[axis] - x0 - wob)
    edge = 0.75 + 0.5 * noise3(co.z * 0.9, co[axis] * 1.3, x0, seed + 1)
    return clamp01((1 - d / w) * 1.6) * (1 - t) ** 0.6 * edge


def mulc(c, tint, k):
    return (c[0] * lerp(1, tint[0], k), c[1] * lerp(1, tint[1], k), c[2] * lerp(1, tint[2], k))


def masonry_paint(seed, streaks=(), runoff=(), wet_above=None, ledge_moss_z=None, base=0.90, foot=None, grime_under=()):
    """streaks / runoff: [(axis_coord, sy, ztop, length, w0, w1)] on faces whose normal.y has sign sy
    (sy = 0: any face). `foot` = (z0, z1): damp rising from z0, gone by z1. `grime_under` = [(z, depth)]
    soot/damp under horizontal cornices. `ledge_moss_z`: up-facing stone above this height grows moss."""

    def fn(co, n, m):
        if m not in STONE:
            if m in ("TileTurquoise", "TileDeep", "TileCream"):
                k = 0.93 + 0.07 * noise3(co.x * 0.23, co.y * 0.23, co.z * 0.23, seed + 9)
                c = (k, k, k)
                for (x0, sy, zt, ln, w0, w1) in streaks:
                    if sy == 0 or n.y * sy > 0.3:
                        c = mulc(c, (0.62, 0.70, 0.68), streak_mask(co, x0, zt, ln, w0, w1, seed=seed))
                return c
            return (1, 1, 1)
        big = fbm(co.x * 0.085, co.y * 0.085, co.z * 0.06, 3, seed)
        hue = fbm(co.x * 0.05 + 7.0, co.y * 0.05, co.z * 0.045, 2, seed + 13)
        k = base + 0.085 * big
        if m == "LimestoneCarved":
            k += 0.035
        # some lifts of stone are warmer (iron in the bed), some greyer (lichen): never a flat sheet
        c = (k * (1.0 + 0.035 * hue), k * 0.985, k * (0.955 - 0.06 * hue))
        # sun-bleach on what faces the sky, warm dust in what faces down
        if n.z > 0.5:
            c = (c[0] + 0.05, c[1] + 0.05, c[2] + 0.045)
        elif n.z < -0.5:
            c = mulc(c, (0.93, 0.90, 0.86), 0.6)
        for (z, depth) in grime_under:
            if co.z < z:
                g = (1 - smoothstep(0.0, depth, z - co.z)) * (0.55 + 0.6 * noise3(co.x * 0.4, co.y * 0.4, 0.0, seed + 4))
                c = mulc(c, GRIME, clamp01(g))
        if foot is not None:
            g = 1 - smoothstep(foot[0], foot[1], co.z + 1.2 * big)
            c = mulc(c, (0.70, 0.71, 0.66), g)
            c = mulc(c, MOSS_ON_STONE, clamp01(g * (0.25 + 0.8 * max(0.0, n.z)) * clamp01(0.4 + 1.5 * fbm(co.x * 0.3, co.y * 0.3, co.z * 0.2, 2, seed + 2))))
        for (x0, sy, zt, ln, w0, w1) in streaks:
            if sy == 0 or n.y * sy > 0.3 or (abs(n.y) <= 0.3 and co.y * sy > 2.2):
                c = mulc(c, WET, 0.85 * streak_mask(co, x0, zt, ln, w0, w1, seed=seed))
        for (x0, sy, zt, ln, w0, w1) in runoff:
            if sy == 0 or n.y * sy > 0.3 or (abs(n.y) <= 0.3 and co.y * sy > 2.2):
                c = mulc(c, RUNOFF, 0.9 * streak_mask(co, x0, zt, ln, w0, w1, seed=seed + 5))
        if ledge_moss_z is not None and n.z > 0.55 and co.z > ledge_moss_z:
            g = clamp01(0.25 + 1.6 * fbm(co.x * 0.22, co.y * 0.5, co.z * 0.3, 2, seed + 6))
            c = mulc(c, MOSS_ON_STONE, 0.75 * g)
        return c

    return fn


def finish_node(obj, paint_fn=None, dice_step=None, dice_zmin=-1e9, dice_axes=(0, 2), extra=()):
    if dice_step:
        dice(obj, dice_step, zmin=dice_zmin, axes=dice_axes, extra=extra)
    box_uv(obj)
    if paint_fn is not None:
        paint(obj, paint_fn)
    return obj


def ao(objs, occluders=None, fine=True, broad=True, ground_z=None):
    """Two occlusion passes: a tight one for reveals, coffers and contact, a wide one for the big
    shapes (under a vault, inside a spandrel)."""
    occ = (occluders or []) + [o for o in objs if o not in (occluders or [])]
    if fine:
        bake_ao(objs, occ, samples=20, distance=2.2, strength=0.70, floor=0.32, seed=7, ground_z=ground_z)
    if broad:
        bake_ao(objs, occ, samples=14, distance=11.0, strength=0.42, floor=0.5, seed=11, ground_z=ground_z)
    for o in objs:
        clamp_col(o)


# === MODULES ===

# ------------------------------------------------------------------------------------------------
# The inlaid sun: the one motif every hero piece carries.


def rosette(k, xf, R, lod=0, base="LimestoneCarved", depth=1.0, rays=12):
    """Sun rosette with real relief. Local frame of `xf`: X/Y lie in the wall, +Z points out of it.
    A moulded ring, a sunk field of deep and turquoise tile, raised brass rays with a ridge, a coral
    boss in a brass collar."""
    d = depth
    f = 0.10 * d
    seg = (36, 18, 8, 8)[lod]
    if lod >= 2:
        revolve(k.hard, base, [(R, 0.0), (R, 0.22 * d), (0.80 * R, 0.22 * d)], seg, xf)
        revolve(k.hard, "TileTurquoise", [(0.80 * R, 0.14 * d), (0.30 * R, 0.14 * d)], seg, xf)
        revolve(k.hard, "Brass", [(0.30 * R, 0.2 * d), (0.0, 0.2 * d)], seg, xf)
        return
    revolve(k.hard, base, [(R, 0.0), (R, 0.26 * d), (0.955 * R, 0.34 * d), (0.87 * R, 0.34 * d), (0.80 * R, 0.21 * d), (0.80 * R, f)], seg, xf)
    revolve(k.hard, "TileDeep", [(0.80 * R, f), (0.63 * R, f)], seg, xf)
    revolve(k.hard, "TileTurquoise", [(0.63 * R, f), (0.20 * R, f)], seg, xf)
    if lod == 0:
        revolve(k.round, "Brass", [(0.655 * R, f), (0.63 * R, f + 0.055 * d), (0.605 * R, f)], seg, xf)
    for i in range(rays):
        a = 2 * pi * i / rays + pi / 2
        long_ = i % 2 == 0
        r0, rm, r1 = 0.24 * R, 0.43 * R, (0.79 if long_ else 0.58) * R
        w = (0.10 if long_ else 0.075) * R
        h = (0.13 if long_ else 0.09) * d
        ca, sa = cos(a), sin(a)

        def pt(r, t, z):
            return (r * ca - t * sa, r * sa + t * ca, z)

        pts = [pt(r0, 0, f + 0.01), pt(rm, w, f + 0.01), pt(r1, 0, f + 0.01), pt(rm, -w, f + 0.01), pt(rm, 0, f + h)]
        add_facing(k.hard, "Brass", pts, [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)], xf)
        if lod == 0 and not long_:
            # cream lozenge set in the deep ring, on the axis of each short ray
            rc, s1, s2 = 0.715 * R, 0.07 * R, 0.05 * R
            add_facing(k.hard, "TileCream", [pt(rc - s1, 0, f + 0.012), pt(rc, s2, f + 0.012), pt(rc + s1, 0, f + 0.012), pt(rc, -s2, f + 0.012)], [(0, 1, 2, 3)], xf)
    s2 = max(8, seg // 2)
    revolve(k.round, "Brass", [(0.275 * R, f), (0.255 * R, f + 0.10 * d), (0.19 * R, f + 0.13 * d)], s2, xf)
    revolve(k.round, "Blossom", [(0.19 * R, f + 0.13 * d), (0.15 * R, f + 0.205 * d), (0.08 * R, f + 0.25 * d), (0.0, f + 0.265 * d)], s2, xf)


def finial(k, base, height, lod=0, sun=True, scale=1.0):
    """Branching brass finial: a stem that forks into three limbs, the middle one carrying a small sun."""
    bx, by, bz = base
    sides = 6 if lod == 0 else 4
    h = height
    q = scale
    revolve(k.round, "Copper", [(0.20 * q, 0.0), (0.22 * q, 0.05 * h), (0.10 * q, 0.14 * h), (0.07 * q, 0.2 * h)], sides + 2, Matrix.Translation((bx, by, bz)))
    limb(k.round, "Brass", [(bx, by, bz + 0.12 * h), (bx, by, bz + 0.48 * h)], 0.065 * q, 0.055 * q, sides)
    fork = Vector((bx, by, bz + 0.46 * h))
    limb(k.round, "Brass", [fork, fork + Vector((0, 0, 0.40 * h))], 0.05 * q, 0.035 * q, sides)
    for sx in (-1, 1):
        tip = fork + Vector((sx * 0.30 * h, 0, 0.30 * h))
        limb(k.round, "Brass", bez2(fork, fork + Vector((sx * 0.28 * h, 0, 0.04 * h)), tip, 4 if lod == 0 else 2), 0.048 * q, 0.028 * q, sides)
        if lod == 0:
            revolve(k.round, "Brass", [(0.0, -0.05 * q), (0.055 * q, 0.0), (0.0, 0.07 * q)], 6, Matrix.Translation(tuple(tip)), flip=True)
    if lod == 0:
        collar(k.round, "Copper", fork, (0, 0, 1), 0.085 * q, 0.09 * q, sides + 2)
    if sun:
        rs = 0.17 * q
        c = fork + Vector((0, 0, 0.40 * h + rs * 0.8))
        for sy in (-1, 1):
            revolve(k.hard, "Brass", [(rs, 0.0), (rs, 0.025), (0.0, 0.05 * q)], 10 if lod == 0 else 6, face_y(sy, c.x, c.z, c.y))
        if lod == 0:
            for i in range(8):
                a = 2 * pi * i / 8
                p0 = c + Vector((cos(a) * rs, 0, sin(a) * rs))
                p1 = c + Vector((cos(a) * rs * 1.8, 0, sin(a) * rs * 1.8))
                limb(k.round, "Brass", [p0, p1], 0.028 * q, 0.008, 4, caps=False)


# ------------------------------------------------------------------------------------------------
# Channel top: cornice on corbels, copper gutter, tile band, bead, parapet with scuppers, coping.


def tile_frieze(k, x0, x1, sy, lod, holes=(), y=2.33, z0=None, z1=None, phase=0.0):
    """The glazed frieze under the coping: deep borders, a turquoise field, and (LOD0) a cream zigzag
    with deep triangles under it: the leaf-vein chevron again. `holes` = [(xa, xb, za, zb)]."""
    z0 = Z_TILE0 if z0 is None else z0
    z1 = Z_TILE1 if z1 is None else z1
    out = (0, sy, 0)
    b0, b1 = z0 + 0.12, z1 - 0.10
    yy = sy * y
    nxt = max(1, round((x1 - x0) / 1.2))
    quad(k.hard, "TileDeep", (x0, yy, z0), (x1, yy, z0), (x1, yy, b0), (x0, yy, b0), out, nu=nxt)
    quad(k.hard, "TileDeep", (x0, yy, b1), (x1, yy, b1), (x1, yy, z1), (x0, yy, z1), out, nu=nxt)
    edges = [x0]
    hs = sorted(h for h in holes if x0 + 0.05 < h[0] and h[1] < x1 - 0.05)
    for h in hs:
        edges += [h[0], h[1]]
    edges.append(x1)
    for i in range(len(edges) - 1):
        xa, xb = edges[i], edges[i + 1]
        if i % 2 == 0:
            quad(k.hard, "TileTurquoise", (xa, yy, b0), (xb, yy, b0), (xb, yy, b1), (xa, yy, b1), out, nu=max(1, round((xb - xa) / 1.2)))
        else:
            h = hs[i // 2]
            quad(k.hard, "TileTurquoise", (xa, yy, b0), (xb, yy, b0), (xb, yy, h[2]), (xa, yy, h[2]), out)
            quad(k.hard, "TileTurquoise", (xa, yy, h[3]), (xb, yy, h[3]), (xb, yy, b1), (xa, yy, b1), out)
    if lod == 0:
        yl = sy * (y + 0.013)
        p = 1.1
        n = max(1, round((x1 - x0) / p))
        p = (x1 - x0) / n
        zl, zh, t = b0 + 0.13, b1 - 0.13, 0.055
        for i in range(n):
            xa, xm, xb = x0 + i * p, x0 + (i + 0.5) * p, x0 + (i + 1) * p
            if any(h[0] - 0.12 < xm < h[1] + 0.12 for h in hs):
                continue
            add_facing(k.hard, "TileCream", [(xa, yl, zl - t), (xm, yl, zh - t), (xb, yl, zl - t), (xb, yl, zl + t), (xm, yl, zh + t), (xa, yl, zl + t)], [(0, 1, 4, 5), (1, 2, 3, 4)], None, want=out)
            add_facing(k.hard, "TileDeep", [(xa + 0.24, yl, zl - t), (xb - 0.24, yl, zl - t), (xm, yl, zh - t - 0.33)], [(0, 1, 2)], None, want=out)
            add_facing(k.hard, "Brass", [(xm - 0.06, yl, zh + 0.19), (xm, yl, zh + 0.12), (xm + 0.06, yl, zh + 0.19), (xm, yl, zh + 0.26)], [(0, 1, 2, 3)], None, want=out)


def top_run(k, x0, x1, lod, scup=((), ()), attic=(False, False)):
    """Channel top between x0 and x1, both faces: cornice on corbels, copper gutter, stone dado, the
    tile frieze with copper-framed scuppers, coping. `attic` = (at x0, at x1): a 1.5 m attic block
    (the pilaster carried up through the frieze) under half of a hipped copper cap: two bays butted
    together make a whole cap over each pier."""
    AW = 1.5
    for sy, xs in ((-1, scup[0]), (1, scup[1])):

        def Y(v):
            return sy * v

        out = (0, sy, 0)
        fx0 = x0 + (AW if attic[0] else 0.0)
        fx1 = x1 - (AW if attic[1] else 0.0)
        if lod >= 2:
            xprism(k.hard, "LimestoneCarved", [(Y(HY), Z_CORN0), (Y(2.62), Z_CORN1 - 0.12), (Y(2.62), Z_CORN1), (Y(HY), Z_CORN1)], x0, x1, skip=(3,))
            quad(k.hard, "Limestone", (x0, Y(HY), Z_CORN1), (x1, Y(HY), Z_CORN1), (x1, Y(HY), Z_TILE0), (x0, Y(HY), Z_TILE0), out)
            quad(k.hard, "TileTurquoise", (fx0, Y(2.33), Z_TILE0), (fx1, Y(2.33), Z_TILE0), (fx1, Y(2.33), Z_TILE1), (fx0, Y(2.33), Z_TILE1), out)
            quad(k.hard, "LimestoneCarved", (x0, Y(2.45), Z_TILE1), (x1, Y(2.45), Z_TILE1), (x1, Y(2.45), PARAPET), (x0, Y(2.45), PARAPET), out)
            continue
        # cornice
        if lod == 0:
            prof = [(2.30, Z_CORN0), (2.37, Z_CORN0), (2.37, 11.56), (2.44, 11.60), (2.50, 11.70), (2.62, 11.76), (2.62, Z_CORN1), (2.30, Z_CORN1)]
        else:
            prof = [(2.30, Z_CORN0), (2.37, Z_CORN0), (2.37, 11.56), (2.62, 11.76), (2.62, Z_CORN1), (2.30, Z_CORN1)]
        xprism(k.hard, "LimestoneCarved", [(Y(y), z) for y, z in prof], x0, x1, skip=(len(prof) - 1,))
        if lod == 0:
            n = max(2, round((x1 - x0) / 0.74))
            pitch = (x1 - x0) / n
            cp = [(2.30, 11.00), (2.37, 11.00), (2.42, 11.15), (2.55, 11.25), (2.55, 11.35), (2.30, 11.35)]
            for i in range(n):
                xc = x0 + (i + 0.5) * pitch
                xprism(k.hard, "LimestoneCarved", [(Y(y), z) for y, z in cp], xc - 0.13, xc + 0.13, skip=(4, 5))
        # copper gutter: a half-round hung on the cornice shelf
        yc, zc, r = 2.52, 12.07, 0.18
        gs = 6 if lod == 0 else 3
        nx = max(1, round((x1 - x0) / 1.15))
        rows = []
        for i in range(nx + 1):
            x = lerp(x0, x1, i / nx)
            rows.append([(x, Y(yc + r * cos(a)), zc + r * sin(a)) for a in (pi + pi * j / gs for j in range(gs + 1))])
        grid(k.round, "Copper", rows, (0, sy, -1))
        for xe, sgn in ((x0, -1), (x1, 1)):
            pts = [(xe, Y(yc + r * cos(a)), zc + r * sin(a)) for a in (pi + pi * j / gs for j in range(gs + 1))]
            add_facing(k.hard, "Copper", pts, [tuple(range(gs + 1))], None, want=(sgn, 0, 0))
        quad(k.hard, "Copper", (x0, Y(yc + r), zc), (x1, Y(yc + r), zc), (x1, Y(yc + r - 0.05), zc), (x0, Y(yc + r - 0.05), zc), (0, 0, 1), nu=nx)
        # dado behind the gutter
        quad(k.hard, "Limestone", (x0, Y(HY), Z_CORN1), (x1, Y(HY), Z_CORN1), (x1, Y(HY), Z_TILE0), (x0, Y(HY), Z_TILE0), out, nu=max(1, round((x1 - x0) / 1.2)))
        # frieze with scupper holes
        zh0, zh1, hw = 12.94, 13.30, 0.27
        xs = sorted(x for x in xs if fx0 + 0.6 < x < fx1 - 0.6)
        tile_frieze(k, fx0, fx1, sy, lod, holes=[(x - hw, x + hw, zh0, zh1) for x in xs])
        for xc in xs:
            yi = Y(HY - 0.42)
            yo = Y(2.33)
            quad(k.hard, "LimestoneDark", (xc - hw, yi, zh0), (xc + hw, yi, zh0), (xc + hw, yi, zh1), (xc - hw, yi, zh1), out, tint=(0.30, 0.31, 0.30))
            quad(k.hard, "Copper", (xc - hw, yo, zh0), (xc - hw, yi, zh0), (xc - hw, yi, zh1), (xc - hw, yo, zh1), (1, 0, 0), tint=(0.6, 0.6, 0.6))
            quad(k.hard, "Copper", (xc + hw, yo, zh0), (xc + hw, yi, zh0), (xc + hw, yi, zh1), (xc + hw, yo, zh1), (-1, 0, 0), tint=(0.6, 0.6, 0.6))
            quad(k.hard, "Copper", (xc - hw, yo, zh1), (xc + hw, yo, zh1), (xc + hw, yi, zh1), (xc - hw, yi, zh1), (0, 0, -1), tint=(0.5, 0.5, 0.5))
            # copper frame and spout tongue
            yprism(k.hard, "Copper", [(xc - hw - 0.04, zh0 - 0.08), (xc + hw + 0.04, zh0 - 0.08), (xc + hw + 0.04, zh0), (xc - hw - 0.04, zh0)], Y(HY - 0.42), Y(2.66))
            if lod == 0:
                for s in (-1, 1):
                    yprism(k.hard, "Copper", [(xc + s * (hw + 0.07), zh0 - 0.08), (xc + s * hw, zh0 - 0.08), (xc + s * hw, zh1 + 0.07), (xc + s * (hw + 0.07), zh1 + 0.07)], Y(2.33), Y(2.40))
                yprism(k.hard, "Copper", [(xc - hw - 0.07, zh1), (xc + hw + 0.07, zh1), (xc + hw + 0.07, zh1 + 0.07), (xc - hw - 0.07, zh1 + 0.07)], Y(2.33), Y(2.42))
            # water lip: out of the channel, over the tongue, down the tiles into the gutter
            path = [(Y(HY - 0.42), zh0 + 0.035, 0.22), (Y(2.62), zh0 + 0.035, 0.22), (Y(2.71), zh0 - 0.04, 0.20), (Y(2.70), 12.70, 0.17), (Y(2.62), 12.38, 0.13), (Y(2.54), 12.10, 0.10)]
            if lod == 1:
                path = [path[0], path[1], path[3], path[5]]
            left = [(xc - sy * w, y, z) for y, z, w in path]
            right = [(xc + sy * w, y, z) for y, z, w in path]
            k.sheet.strip("Water", left, right)
        # fillet and coping
        xprism(k.hard, "LimestoneCarved", [(Y(HY), Z_TILE1), (Y(2.40), Z_TILE1), (Y(2.40), Z_COPE), (Y(HY), Z_COPE)], fx0, fx1, skip=(3,), caps=False)
        cb = k.bev if lod == 0 else k.hard
        xprism(cb, "LimestoneCarved", [(Y(1.44), Z_COPE), (Y(2.54), Z_COPE), (Y(2.54), PARAPET), (Y(1.44), PARAPET)], fx0, fx1)
        # channel lining above the waterline
        quad(k.hard, "TileTurquoise", (x0, Y(CH_HALF), WATER - 0.05), (x1, Y(CH_HALF), WATER - 0.05), (x1, Y(CH_HALF), Z_COPE), (x0, Y(CH_HALF), Z_COPE), (0, -sy, 0))
    # attic blocks with half caps
    for flag, xe, sx in ((attic[0], x0, 1), (attic[1], x1, -1)):
        if not flag:
            continue
        xi = xe + sx * AW
        xa, xb = sorted((xe, xi))
        ZA = 14.5
        if lod >= 2:
            for sy in (-1, 1):
                quad(k.hard, "Limestone", (xa, sy * 2.42, Z_TILE0), (xb, sy * 2.42, Z_TILE0), (xb, sy * 2.42, ZA), (xa, sy * 2.42, ZA), (0, sy, 0))
            quad(k.hard, "Limestone", (xi, -2.42, PARAPET), (xi, 2.42, PARAPET), (xi, 2.42, ZA), (xi, -2.42, ZA), (sx, 0, 0))
        else:
            cb = k.bev if lod == 0 else k.hard
            zprism(cb, "Limestone", [(xa, -2.42), (xb, -2.42), (xb, 2.42), (xa, 2.42)], Z_TILE0, ZA - 0.2)
            # sunk tile lozenge on each face of the attic, cut by the joint so two bays complete it
            for sy in (-1, 1):
                yl = sy * 2.435
                zm = 13.15
                pts = [(xe, yl, zm - 0.62), (xe + sx * 0.5, yl, zm), (xe, yl, zm + 0.62)]
                add_facing(k.hard, "TileDeep", pts, [(0, 1, 2)], None, want=(0, sy, 0))
                pts = [(xe, sy * 2.445, zm - 0.36), (xe + sx * 0.29, sy * 2.445, zm), (xe, sy * 2.445, zm + 0.36)]
                add_facing(k.hard, "TileTurquoise", pts, [(0, 1, 2)], None, want=(0, sy, 0))
            xprism(cb, "LimestoneCarved", [(-2.56, ZA - 0.2), (2.56, ZA - 0.2), (2.56, ZA), (-2.56, ZA)], min(xe, xi + sx * 0.1), max(xe, xi + sx * 0.1))
        # half of a hipped copper cap: the ridge runs across the aqueduct, the hip falls to the bay
        zt = ZA + 1.25
        e = 2.62
        xo = xi + sx * 0.14
        A, B, C, D = (xo, -e, ZA), (xe, -e, ZA), (xe, e, ZA), (xo, e, ZA)
        P1, P2 = (xe, -0.9, zt), (xe, 0.9, zt)
        cap = k.hard
        add_facing(cap, "Copper", [B, C, P2, P1], [(0, 1, 2, 3)], None, want=(-sx, 0, 0))
        add_facing(cap, "Copper", [A, B, C, D], [(0, 1, 2, 3)], None, want=(0, 0, -1), tint=(0.6, 0.6, 0.6))
        add_facing(cap, "Copper", [A, B, P1], [(0, 1, 2)], None, want=(0, -1, 1))
        add_facing(cap, "Copper", [C, D, P2], [(0, 1, 2)], None, want=(0, 1, 1))
        if lod == 0:
            Am, Dm = (xo, -0.9, ZA), (xo, 0.9, ZA)
            add_facing(cap, "Copper", [A, Am, P1], [(0, 1, 2)], None, want=(sx, 0, 1))
            add_facing(cap, "Copper", [Am, Dm, P2, P1], [(0, 1, 2, 3)], None, want=(sx, 0, 1))
            add_facing(cap, "Copper", [Dm, D, P2], [(0, 1, 2)], None, want=(sx, 0, 1))
            # standing seams on the hip
            for yy in (-1.75, -0.9, 0.0, 0.9, 1.75):
                top = (xe, max(-0.9, min(0.9, yy)), zt + 0.02) if abs(yy) <= 0.9 else (xe - 0.0, yy / abs(yy) * 0.9, zt + 0.02)
                foot = (xo, yy, ZA + 0.03)
                if abs(yy) > 0.9:
                    # on the triangular hip faces the seam runs up to where it meets the hip line
                    t = (e - abs(yy)) / (e - 0.9)
                    top = (lerp(xo, xe, t), yy, lerp(ZA, zt, t) + 0.02)
                limb(k.round, "Copper", [foot, top], 0.035, 0.03, 4, caps=False)
        else:
            add_facing(cap, "Copper", [D, A, P1, P2], [(0, 1, 2, 3)], None, want=(sx, 0, 1))


def water_run(k, x0, x1, half=CH_HALF, z=WATER, step=3.0, v0=0.0):
    n = max(1, round((x1 - x0) / step))
    xs = [lerp(x0, x1, i / n) for i in range(n + 1)]
    k.sheet.strip("Water", [(x, half, z) for x in xs], [(x, -half, z) for x in xs], v0=v0)


def downpipe(k, x, sy, z_top, z_bot, lod, y_wall=HY, hopper=True):
    """Copper rainwater pipe from the gutter, swan-necked under the cornice, clipped to the wall."""
    sides = 8 if lod == 0 else 5
    yw = sy * (y_wall + 0.16)
    path = []
    if hopper:
        path += [(x, sy * 2.50, 11.95), (x, sy * 2.76, 11.78), (x, sy * 2.76, 11.25), (x, sy * 2.60, 10.86), (x, yw, 10.55)]
    else:
        path += [(x, yw, z_top)]
    path += [(x, yw, z_bot)]
    k.round.tube("Copper", path, 0.095, sides=sides)
    if hopper:
        zprism(k.hard, "Copper", [(x - 0.2, sy * 2.60), (x + 0.2, sy * 2.60), (x + 0.2, sy * 2.92), (x - 0.2, sy * 2.92)], 11.52, 11.86, taper=1.0)
        zprism(k.hard, "Copper", [(x - 0.2, sy * 2.60), (x + 0.2, sy * 2.60), (x + 0.2, sy * 2.92), (x - 0.2, sy * 2.92)], 11.30, 11.52, taper=1.0 / 0.55, centre=(x, sy * 2.76))
    if lod == 0:
        z = (10.2 if hopper else z_top - 0.5)
        while z > z_bot + 0.6:
            collar(k.round, "Brass", (x, yw, z), (0, 0, 1), 0.125, 0.10, sides)
            yprism(k.hard, "Brass", [(x - 0.035, z - 0.04), (x + 0.035, z - 0.04), (x + 0.035, z + 0.04), (x - 0.035, z + 0.04)], sy * y_wall, yw, caps=False)
            z -= 2.3


# ------------------------------------------------------------------------------------------------
# Aqueduct bays


def spandrel_trees(k, arch, TR, XP, XC, nt, lod, q=0.80):
    """Branching ribs in the open spandrels: each tree roots on the arch and forks into limbs that
    meet their neighbours under the beam, so the voids between them read as a row of leaning,
    diminishing pointed arches."""
    sides = (8, 5, 3, 3)[lod]
    segs = (6, 3, 1, 1)[lod]
    W = XP - XC
    wts = [q**i for i in range(nt)]
    cells = [W * w / sum(wts) for w in wts]
    for sx in (-1, 1):
        for sy in (-1, 1):
            y = sy * (HY - 0.29)
            xo = XP
            for i, c in enumerate(cells):
                xi = xo - c
                xm = (xo + xi) / 2
                xr = xm + 0.16 * c
                zr = arch.z_at_x(xr, TR) - 0.08
                h = ZB - zr
                r = max(0.17, min(0.29, 0.15 + 0.034 * h))
                top = ZB + 0.06

                def P(x, z):
                    return Vector((sx * x, y, z))

                fz = zr + (0.50 if h > 1.7 else 0.42) * h
                fork = P(lerp(xr, xm, 0.55), fz)
                root = P(xr, zr)
                limb(k.round, "LimestoneCarved", bez2(root, P(xr, lerp(zr, fz, 0.55)), fork, max(1, segs // 2)), r * 1.08, r * 0.92, sides, flare=0.55 if lod < 2 else 0.0)
                tips = [(xo - 0.03, top), (xi + 0.03, top)]
                for j, (xt, zt) in enumerate(tips):
                    ctrl = P(lerp(fork.x * sx, xt, 0.30), lerp(fz, zt, 0.78))
                    limb(k.round, "LimestoneCarved", bez2(fork, ctrl, P(xt, zt), segs), r * 0.80, r * 0.60, sides)
                if h > 1.7 and lod < 3:
                    limb(k.round, "LimestoneCarved", [fork, P(xm, top)], r * 0.74, r * 0.56, sides)
                if lod == 0:
                    collar(k.round, "Brass", fork - Vector((0, 0, r * 0.9)), (0, 0, 1), r * 1.12, 0.12, sides)
                xo = xi


def make_bay(name, L, crown, nexp, hero=False, lod=0, seed=1, scup=((), ()), trees=2):
    """One arcade bay. lod: 0, 1, 2, or 3 (= shadow proxy)."""
    a = L / 2 - 1.8
    arch = Arch(a, crown - SPRING, nexp)
    k = Kit(bevel=0.035)
    seg = ((48, 22, 10, 8) if hero else (34, 16, 8, 6))[lod]
    TR = 0.80 if hero else 0.68
    XP = L / 2 - 1.5
    RY0 = 1.75
    H = L / 2
    ths = [pi * i / seg for i in range(seg + 1)]
    fine = lod <= 1

    # --- arch: face rings (archivolts) and the vault
    for sy in (-1, 1):
        if fine:
            arch_band(k.hard, "LimestoneCarved", arch, 0.0, 0.29, sy * RY0, sy * 2.37, ths, caps=False)
            rows = [[(arch.at(th, d)[0], sy * 2.325, arch.at(th, d)[1]) for d in (0.29, 0.57)] for th in ths]
            grid(k.hard, "TileTurquoise", rows, (0, sy, 0))
            arch_band(k.hard, "LimestoneCarved", arch, 0.57, TR, sy * HY, sy * 2.41, ths, caps=False)
            if lod == 0 and hero:
                rows = [[(arch.at(th, d)[0], sy * 2.331, arch.at(th, d)[1]) for d in (0.385, 0.435)] for th in ths]
                grid(k.hard, "Brass", rows, (0, sy, 0))
        else:
            rows = [[(arch.at(th, d)[0], sy * (HY + 0.03), arch.at(th, d)[1]) for d in (0.0, TR)] for th in ths]
            grid(k.hard, "LimestoneCarved", rows, (0, sy, 0))
    d_back = 0.27 if fine else 0.0
    yb = RY0 if fine else HY + 0.03
    grid(k.hard, "LimestoneCarved", [[(arch.at(th, d_back)[0], y, arch.at(th, d_back)[1]) for y in (-yb, yb)] for th in ths], (0, 0, -1))
    grid(k.hard, "Limestone", [[(arch.at(th, TR)[0], y, arch.at(th, TR)[1]) for y in (-HY, HY)] for th in ths], (0, 0, 1))

    # --- soffit: a leaf laid along the vault. A spine rib, veins sweeping to the crown, tile between.
    S = arch.length
    if lod == 0:
        ns = 40 if hero else 26
        soffit_rib(k.hard, "LimestoneCarved", arch, [(S * i / ns, 0.0) for i in range(ns + 1)], 0.40, 0.24, d_back)
        pitch = 1.85 if hero else 2.1
        sweep = 1.55 if hero else 1.2
        nv = int((S / 2 - 1.3) / pitch)
        for side in (0, 1):
            for i in range(nv + 1):
                s0 = 0.9 + i * pitch
                for sy in (-1, 1):
                    path = [(s0 + sweep * t, sy * (RY0 * t)) for t in (0.0, 0.55, 1.14)]
                    if side:
                        path = [(S - s, y) for s, y in path]
                    soffit_rib(k.hard, "LimestoneCarved", arch, path, 0.30, 0.18, d_back)
                    if hero and i < nv:
                        # tile panel between this vein and the next
                        m = 0.30
                        y0, y1 = 0.36, RY0 - 0.2
                        sl = sweep / RY0
                        rows = []
                        for yy in (y0, (y0 + y1) / 2, y1):
                            ra = (s0 + m + yy * sl, sy * yy)
                            rb = (s0 + pitch - m + yy * sl, sy * yy)
                            if side:
                                ra, rb = (S - ra[0], ra[1]), (S - rb[0], rb[1])
                            rows.append([arch.sp(lerp(ra[0], rb[0], t), ra[1], d_back - 0.02) for t in (0, 0.5, 1)])
                        grid(k.hard, "TileDeep" if i % 2 else "TileTurquoise", rows, (0, 0, -1))
        if hero:
            rosette(k, Matrix.Translation((0, 0, crown + d_back)) @ Matrix.Rotation(pi, 4, "X"), 0.78, lod=1, base="Brass", depth=0.74, rays=8)
    elif lod == 1:
        soffit_rib(k.hard, "LimestoneCarved", arch, [(S * i / 12, 0.0) for i in range(13)], 0.40, 0.24, d_back)
        if hero:
            for sy in (-1, 1):
                rows = [[arch.sp(S * i / 12, sy * yy, d_back - 0.02) for yy in (0.4, RY0 - 0.15)] for i in range(1, 12)]
                grid(k.hard, "TileTurquoise", rows, (0, 0, -1))

    # --- walls: pilasters over the piers, the crown block, the beam; the spandrels between are open
    thp = arch.theta_at_x(XP, TR)
    zp = arch.at(thp, TR)[1]
    thc = arch.theta_at_z(ZB - 0.9, TR)
    XC = max(arch.at(thc, TR)[0], 0.7)
    thc = arch.theta_at_x(XC, TR)
    zc = arch.at(thc, TR)[1]
    n1 = max(2, seg // 8)
    n2 = max(2, seg // 6)
    for sy in (-1, 1):
        out = (0, sy, 0)
        y = sy * HY
        for sx in (-1, 1):
            rows = []
            for i in range(n1 + 1):
                ex, ez = arch.at(thp * i / n1, TR)
                rows.append([(sx * ex, y, ez), (sx * H, y, ez)])
            grid(k.hard, "Limestone", rows, out)
            quad(k.hard, "Limestone", (sx * XP, y, zp), (sx * H, y, zp), (sx * H, y, ZB), (sx * XP, y, ZB), out)
            rows = []
            for i in range(n2 + 1):
                ex, ez = arch.at(lerp(thc, pi / 2, i / n2), TR)
                rows.append([(sx * ex, y, min(ez, ZB)), (sx * ex, y, ZB)])
            grid(k.hard, "Limestone", rows, out)
        quad(k.hard, "Limestone", (-H, y, ZB), (H, y, ZB), (H, y, Z_CORN0), (-H, y, Z_CORN0), out)
    for sx in (-1, 1):
        quad(k.hard, "Limestone", (sx * XP, -HY, zp), (sx * XP, HY, zp), (sx * XP, HY, ZB), (sx * XP, -HY, ZB), (-sx, 0, 0))
        quad(k.hard, "Limestone", (sx * XC, -HY, zc), (sx * XC, HY, zc), (sx * XC, HY, ZB), (sx * XC, -HY, ZB), (sx, 0, 0))
        quad(k.hard, "Limestone", (sx * XC, -HY, ZB), (sx * XP, -HY, ZB), (sx * XP, HY, ZB), (sx * XC, HY, ZB), (0, 0, -1))
        quad(k.hard, "Limestone", (sx * H, -HY, SPRING), (sx * H, HY, SPRING), (sx * H, HY, Z_CORN0), (sx * H, -HY, Z_CORN0), (sx, 0, 0))
        quad(k.hard, "LimestoneDark", (sx * a, -HY, SPRING), (sx * H, -HY, SPRING), (sx * H, HY, SPRING), (sx * a, HY, SPRING), (0, 0, -1))
        if fine:
            # carved necking under the cornice on each pilaster
            for sy in (-1, 1):
                x0, x1 = sorted((sx * XP, sx * H))
                xprism(k.hard, "LimestoneCarved", [(sy * HY, ZB - 0.52), (sy * (HY + 0.07), ZB - 0.47), (sy * (HY + 0.07), ZB - 0.08), (sy * HY, ZB - 0.03)], x0, x1, skip=(3,), caps=False)

    spandrel_trees(k, arch, TR, XP, XC, trees, lod)

    # --- the channel on top
    GX = 2.02 if hero else 0.0
    runs = [(-H, -GX), (GX, H)] if hero else [(-H, H)]
    if lod == 3:
        xprism(k.hard, "Limestone", [(-2.5, Z_CORN0), (2.5, Z_CORN0), (2.5, PARAPET), (-2.5, PARAPET)], -H, H)
        for sx in (-1, 1):
            x0, x1 = sorted((sx * H, sx * (H - 1.5)))
            loft(k.hard, "Limestone", [[(x0, -2.6, PARAPET), (x1, -2.6, PARAPET), (x1, 2.6, PARAPET), (x0, 2.6, PARAPET)], [(sx * H, -0.9, 15.75), (sx * H - sx * 0.01, -0.9, 15.75), (sx * H - sx * 0.01, 0.9, 15.75), (sx * H, 0.9, 15.75)]])
    else:
        for x0, x1 in runs:
            top_run(k, x0, x1, lod, scup, attic=(x0 == -H, x1 == H))
        if lod <= 1:
            water_run(k, -H, H)
            for sy, x in ((-1, H - PIPE_X), (1, -H + PIPE_X)):
                downpipe(k, x, sy, 12.0, 4.0, lod)
        else:
            quad(k.hard, "Limestone", (-H, -HY, PARAPET), (H, -HY, PARAPET), (H, HY, PARAPET), (-H, HY, PARAPET), (0, 0, 1))

    # --- hero: the sun medallion on both faces, hooded by the parapet, with a branching finial
    if hero:
        zc_m, R = 12.32, 1.86
        for sy in (-1, 1):
            if lod == 3:
                continue
            rosette(k, face_y(sy, 0.0, zc_m, sy * HY), R, lod=min(lod, 2))
        if lod < 3:
            hood = [(R * cos(a), R * sin(a)) for a in (radians(16 + 148 * i / 14) for i in range(15))]
            outer = [((R + 0.48) * cos(a), (R + 0.48) * sin(a) + 0.06) for a in (radians(12 + 156 * i / 14) for i in range(15))]
            prof = [(x, zc_m + z) for x, z in outer] + [(x, zc_m + z) for x, z in reversed(hood)]
            yprism(k.bev if lod == 0 else k.hard, "LimestoneCarved", prof, -2.56, 2.56)
            # shoulders: the coping sweeps up to the hood
            for sx in (-1, 1):
                sh = [(sx * 3.6, PARAPET), (sx * 2.9, PARAPET + 0.10), (sx * 2.25, PARAPET + 0.42), (sx * 1.95, PARAPET + 0.75), (sx * 1.7, PARAPET + 0.2), (sx * 1.7, PARAPET - 0.3), (sx * 3.6, PARAPET - 0.3)]
                yprism(k.bev if lod == 0 else k.hard, "LimestoneCarved", sh, -2.54, 2.54)
            zprism(k.hard, "Limestone", [(-1.75, -HY), (1.75, -HY), (1.75, HY), (-1.75, HY)], 13.6, 14.12)
            quad(k.hard, "Limestone", (-GX, -HY, Z_CORN0), (GX, -HY, Z_CORN0), (GX, -HY, PARAPET), (-GX, -HY, PARAPET), (0, -1, 0))
            quad(k.hard, "Limestone", (-GX, HY, Z_CORN0), (GX, HY, Z_CORN0), (GX, HY, PARAPET), (-GX, HY, PARAPET), (0, 1, 0))
        if lod <= 1:
            finial(k, (0.0, 0.0, zc_m + R + 0.50), 3.3, lod, scale=2.1)
    elif fine:
        # side bays: a carved keystone with a small brass sun stud
        for sy in (-1, 1):
            zk = crown
            xprism(k.bev if lod == 0 else k.hard, "LimestoneCarved", [(sy * 2.30, zk - 0.02), (sy * 2.50, zk - 0.02), (sy * 2.46, zk + TR + 0.16), (sy * 2.30, zk + TR + 0.16)], -0.34, 0.34)
            revolve(k.hard, "Brass", [(0.19, 0.0), (0.19, 0.04), (0.0, 0.10)], 10 if lod == 0 else 6, face_y(sy, 0.0, zk + TR * 0.55, sy * 2.48))

    obj = k.finish(name)
    return obj, arch


def bay_paint(seed, L, scup, hero):
    st = [(x, -1, 12.94, 9.0, 0.5, 1.1) for x in scup[0]] + [(x, 1, 12.94, 9.0, 0.5, 1.1) for x in scup[1]]
    ro = [(L / 2 - PIPE_X, -1, 10.6, 6.6, 0.14, 0.45), (-L / 2 + PIPE_X, 1, 10.6, 6.6, 0.14, 0.45)]
    ro += [(sx * (L / 2 - 0.3), sy, 14.4, 5.5, 0.5, 1.3) for sx in (-1, 1) for sy in (-1, 1)]
    return masonry_paint(seed, streaks=st, runoff=ro, ledge_moss_z=11.3, grime_under=[(Z_CORN0, 1.5)], foot=(1.4, 4.2))


def bay_patina(obj, scup, L, seed):
    """Verdigris where the copper is wet: gutter under each scupper, the scupper frames, pipe joints
    and the foot of the downpipe, the weather side of the caps."""

    def test(c, n):
        near = min([abs(c.x - x) for x in scup[0 if c.y < 0 else 1]] or [99])
        if c.z > 14.4:
            return False
        if 11.8 < c.z < 13.5:
            return near < 0.8 + 0.5 * noise3(c.x * 0.4, c.y, 0, seed) or noise3(c.x * 0.33, c.z * 2.0, c.y, seed + 3) > 0.74
        return c.z < 5.6 or noise3(c.x, c.y, c.z * 0.9, seed) > 0.72

    swap_material(obj, "Copper", "CopperPatina", test)


BAYS = {
    "AqBayHero": dict(L=24.0, crown=10.5, nexp=2.3, hero=True, trees=3, scup=((-8.4, -4.3, 5.6), (-5.9, 3.9, 8.7)), seed=11),
    "AqBay18": dict(L=18.0, crown=10.0, nexp=2.1, hero=False, trees=2, scup=((-3.1, 4.6), (-5.2, 2.4)), seed=23),
    "AqBay14": dict(L=14.0, crown=9.5, nexp=2.0, hero=False, trees=2, scup=((1.9,), (-2.6,)), seed=37),
}


def build_bay(name):
    cfg = BAYS[name]
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1"), (2, "LOD2"), (3, "SHADOW")):
        obj, _ = make_bay(f"{name}_{suf}", cfg["L"], cfg["crown"], cfg["nexp"], cfg["hero"], lod, cfg["seed"], cfg["scup"], cfg["trees"])
        if lod == 3:
            single_material(obj, "Limestone")
            box_uv(obj)
        else:
            ex = []
            if lod <= 1:
                for x in list(cfg["scup"][0]) + list(cfg["scup"][1]) + [cfg["L"] / 2 - PIPE_X, -cfg["L"] / 2 + PIPE_X]:
                    ex += [(0, x - 0.34), (0, x), (0, x + 0.34)] if lod == 0 else [(0, x)]
            finish_node(obj, bay_paint(cfg["seed"], cfg["L"], cfg["scup"], cfg["hero"]), dice_step=(0.9, 1.6 if cfg["hero"] else 2.6, None)[lod], extra=ex)
            if lod <= 1:
                bay_patina(obj, cfg["scup"], cfg["L"], cfg["seed"])
        out[suf] = obj
    return out


def single_material(obj, name):
    me = obj.data
    me.materials.clear()
    me.materials.append(mat(name))
    for p in me.polygons:
        p.material_index = 0


# ------------------------------------------------------------------------------------------------
# Pier: centred on a bay joint. Top at the springing (+2), impost up to +4, battered shaft to -100.

PIER_COURSES = (-3.2, -12.5, -26.0, -46.0, -72.0)


def pier_half(z):
    """Half sizes (x, y) of the shaft at height z: continuous batter plus a set-off under each course."""
    step = 0.14 * sum(1 for c in PIER_COURSES if z < c - 1e-6)
    return 1.80 + 0.022 * (SPRING - z) + step, 2.40 + 0.026 * (SPRING - z) + step


def frustum(b, mat, h0, z0, h1, z1, caps=(False, False), skip=(), tint=None):
    (x0, y0), (x1, y1) = h0, h1
    loft(b, mat, [[(-x0, -y0, z0), (x0, -y0, z0), (x0, y0, z0), (-x0, y0, z0)], [(-x1, -y1, z1), (x1, -y1, z1), (x1, y1, z1), (-x1, y1, z1)]], cap0=caps[0], cap1=caps[1], skip=skip, tint=tint)


def grow(h, d):
    return (h[0] + d, h[1] + d)


def banner(k, sy, lod, x0=0.0, width=1.5, z_top=0.2, length=8.0, y_rod=3.0, seed=0):
    """Coral banner on a brass rod held off the wall by forked brackets, with an appliqued sun."""
    nx, nz = ((4, 14), (2, 6), (1, 2), (1, 1))[lod]
    hw = width / 2

    def yb(x, z):
        t = clamp01((z_top - z) / length)
        return sy * (y_rod + (0.10 * sin(z * 0.95 + 1.2 * x + seed) + 0.05 * sin(z * 2.3 + seed * 2.0)) * t + 0.05 * t)

    def zend(x):
        return z_top - length - 1.0 * abs(x - x0) / hw

    rows = []
    for j in range(nz + 1):
        row = []
        for i in range(nx + 1):
            x = x0 - hw + width * i / nx
            z = lerp(z_top, zend(x), j / nz)
            row.append((x, yb(x, z), z))
        rows.append(row)
    grid(k.sheet, "CoralFabric", rows, (0, sy, 0))
    if lod >= 2:
        return
    sides = 6 if lod == 0 else 4
    k.round.tube("Brass", [(x0 - hw - 0.22, sy * y_rod, z_top + 0.02), (x0 + hw + 0.22, sy * y_rod, z_top + 0.02)], 0.05, sides=sides)
    for sx in (-1, 1):
        xe = x0 + sx * (hw + 0.22)
        if lod == 0:
            revolve(k.round, "Brass", [(0.0, -0.11), (0.10, 0.0), (0.0, 0.11)], 6, Matrix.Translation((xe, sy * y_rod, z_top + 0.02)) @ Matrix.Rotation(pi / 2, 4, "Y"), flip=True)
        # forked bracket: one limb from the wall splits to hold the rod and to curl under it
        xw = x0 + sx * (hw + 0.05)
        root = Vector((xw, sy * (y_rod - 0.62), z_top - 0.75))
        fork = Vector((xw, sy * (y_rod - 0.30), z_top - 0.42))
        limb(k.round, "Brass", [root, fork], 0.05, 0.042, sides)
        limb(k.round, "Brass", bez2(fork, fork + Vector((0, sy * 0.26, 0.10)), Vector((xw, sy * y_rod, z_top + 0.02)), 3), 0.04, 0.03, sides)
        limb(k.round, "Brass", bez2(fork, fork + Vector((0, sy * 0.30, -0.05)), fork + Vector((0, sy * 0.36, -0.34)), 3), 0.036, 0.016, sides)
    # sun applique
    cz = z_top - 2.5
    rr = 0.40
    off = 0.02

    def sp(x, z):
        return (x, yb(x, z) + sy * off, z)

    n = 10 if lod == 0 else 6
    ring = [sp(x0 + rr * 0.55 * cos(2 * pi * i / n), cz + rr * 0.55 * sin(2 * pi * i / n)) for i in range(n)]
    add_facing(k.sheet, "Brass", ring + [sp(x0, cz)], [(i, (i + 1) % n, n) for i in range(n)], None, want=(0, sy, 0))
    for i in range(8):
        a = 2 * pi * i / 8 + pi / 8
        ln = rr * (1.25 if i % 2 == 0 else 0.95)
        pts = [sp(x0 + rr * 0.66 * cos(a - 0.16), cz + rr * 0.66 * sin(a - 0.16)), sp(x0 + rr * 0.66 * cos(a + 0.16), cz + rr * 0.66 * sin(a + 0.16)), sp(x0 + ln * cos(a), cz + ln * sin(a))]
        add_facing(k.sheet, "Brass", pts, [(0, 1, 2)], None, want=(0, sy, 0))


def tile_band_box(k, hfn, z0, z1, lod, proud=0.03):
    """A tile band wrapped round a battered rectangular shaft between z0 and z1."""
    b0, b1 = z0 + 0.13, z1 - 0.13
    for (za, zb, m) in ((z0, b0, "TileDeep"), (b0, b1, "TileTurquoise"), (b1, z1, "TileDeep")):
        frustum(k.hard, m, grow(hfn(za), proud), za, grow(hfn(zb), proud), zb)
    if lod == 0:
        zm = (b0 + b1) / 2
        hx, hy = grow(hfn(zm), proud + 0.006)
        for sy in (-1, 1):
            for xc in (-1.2, -0.4, 0.4, 1.2):
                add_facing(k.hard, "TileCream", [(xc - 0.2, sy * hy, zm), (xc, sy * hy, zm - 0.24), (xc + 0.2, sy * hy, zm), (xc, sy * hy, zm + 0.24)], [(0, 1, 2, 3)], None, want=(0, sy, 0))
        for sx in (-1, 1):
            for yc in (-1.6, -0.8, 0.0, 0.8, 1.6):
                add_facing(k.hard, "TileCream", [(sx * hx, yc - 0.2, zm), (sx * hx, yc, zm - 0.24), (sx * hx, yc + 0.2, zm), (sx * hx, yc, zm + 0.24)], [(0, 1, 2, 3)], None, want=(sx, 0, 0))


def make_pier(name, lod):
    k = Kit(bevel=0.05)
    hf = pier_half
    fine = lod <= 1
    if lod >= 2:
        # shape only
        cuts = [2.0, -26.0, -100.0] if lod == 3 else [2.0, 0.5, -3.2, -26.0, -100.0]
        for za, zb in zip(cuts, cuts[1:]):
            frustum(k.hard, "Limestone", hf(zb + 1e-3), zb, hf(za), za)
        frustum(k.hard, "LimestoneCarved", (2.02, 2.58), 2.0, (2.02, 2.58), 2.85, caps=(True, True))
        if lod == 2:
            frustum(k.hard, "TileTurquoise", grow(hf(0.55), 0.03), 0.55, grow(hf(1.45), 0.03), 1.45)
            for sy in (-1, 1):
                banner(k, sy, 2, seed=sy)
        return k.finish(name)

    # --- shaft, in lifts between string courses
    tops = [0.40] + list(PIER_COURSES)
    bots = list(PIER_COURSES) + [-100.0]
    for i, (zt, zb) in enumerate(zip(tops, bots)):
        near = zt > -30
        b = k.bev if (near and lod == 0) else k.hard
        ztop = zt if i == 0 else zt - 0.46
        zs = [zb, zb + 1.6, ztop - 1.6, ztop] if ztop - zb > 6 else [zb, ztop]
        for za, zc_ in zip(zs, zs[1:]):
            frustum(b, "Limestone", hf(za + 1e-3), za, hf(zc_ - 1e-3), zc_)
        if i > 0:
            # string course: a carved band with a weathered top, set on the wider lift below
            lo = grow(hf(zt - 1e-3), 0.13)
            up = grow(hf(zt + 1e-3), 0.015)
            if near and lod == 0:
                frustum(k.bev, "LimestoneCarved", lo, zt - 0.46, lo, zt - 0.13)
                frustum(k.hard, "LimestoneCarved", lo, zt - 0.13, up, zt + 0.05)
            else:
                frustum(k.hard, "LimestoneCarved", lo, zt - 0.46, lo, zt - 0.13, caps=(True, False))
                frustum(k.hard, "LimestoneCarved", lo, zt - 0.13, up, zt + 0.05)
    # --- neck: astragal, tile band at the runner's eye level, astragal, necking
    frustum(k.hard, "LimestoneCarved", grow(hf(0.40), 0.11), 0.40, grow(hf(0.55), 0.11), 0.55, caps=(True, True))
    tile_band_box(k, hf, 0.55, 1.45, lod)
    frustum(k.hard, "LimestoneCarved", grow(hf(1.45), 0.11), 1.45, grow(hf(1.6), 0.11), 1.60, caps=(True, True))
    frustum(k.hard, "LimestoneCarved", grow(hf(1.6), 0.02), 1.60, grow(hf(2.0), 0.02), 2.0)
    # --- impost: echinus, abacus, and the springer block the two arches die into
    frustum(k.hard, "LimestoneCarved", (1.82, 2.42), 2.0, (1.92, 2.50), 2.25)
    frustum(k.hard, "LimestoneCarved", (1.92, 2.50), 2.25, (2.02, 2.58), 2.45)
    frustum(k.bev if lod == 0 else k.hard, "LimestoneCarved", (2.02, 2.58), 2.45, (2.02, 2.58), 2.85, caps=(True, True))
    # the bud in the crotch where the trunk forks into two arches: a carved leaf with a tile heart
    leaf = [(-0.62, 2.85), (0.62, 2.85), (0.82, 3.3), (0.80, 3.85), (0.62, 4.45), (0.32, 5.05), (0.0, 5.55), (-0.32, 5.05), (-0.62, 4.45), (-0.80, 3.85), (-0.82, 3.3)]

    def scaled(f, cz=3.95):
        return [(x * f, cz + (z - cz) * f) for x, z in leaf]

    for sy in (-1, 1):
        yprism(k.bev if lod == 0 else k.hard, "LimestoneCarved", leaf, sy * 2.28, sy * 2.52)
        add_facing(k.hard, "TileDeep", [(x, sy * 2.535, z) for x, z in scaled(0.80)], [tuple(range(len(leaf)))], None, want=(0, sy, 0))
        add_facing(k.hard, "TileTurquoise", [(x, sy * 2.55, z) for x, z in scaled(0.60)], [tuple(range(len(leaf)))], None, want=(0, sy, 0))
        yo = sy * 2.555
        pts = [(0.0, yo, 3.12), (0.075, yo, 3.95), (0.0, yo, 4.85), (-0.075, yo, 3.95), (0.0, sy * 2.62, 3.95)]
        add_facing(k.hard, "Brass", pts, [(0, 1, 4), (1, 2, 4), (2, 3, 4), (3, 0, 4)], None, want=(0, sy, 0))
        if lod == 0:
            for sx in (-1, 1):
                for (z0, dz) in ((3.45, 0.42), (3.95, 0.36), (4.4, 0.26)):
                    pts = [(sx * 0.03, yo, z0), (sx * (0.03 + dz), yo, z0 + dz * 0.9), (sx * (0.03 + dz * 0.8), yo, z0 + dz * 1.05), (sx * 0.03, yo, z0 + 0.09)]
                    add_facing(k.hard, "Brass", pts, [(0, 1, 2, 3)], None, want=(0, sy, 0))
        banner(k, sy, lod, seed=float(sy))
    # --- copper downpipe continuing the bay's: -Y face at x = -PIPE_X, +Y face at x = +PIPE_X
    sides = 8 if lod == 0 else 5
    z_out = -13.0
    for sy, x in ((-1, -PIPE_X), (1, PIPE_X)):
        y_top, y_bot = 2.76, hf(z_out)[1] + 0.17

        def yp(z):
            return sy * lerp(y_top, y_bot, (2.4 - z) / (2.4 - z_out))

        path = [(x, sy * 2.46, 4.0), (x, sy * 2.58, 3.78), (x, sy * 2.76, 3.5), (x, sy * 2.76, 2.4)]
        path += [(x, yp(z), z) for z in (0.0, -4.0, -8.0, z_out)]
        path += [(x, yp(z_out) + sy * 0.12, z_out - 0.32), (x, yp(z_out) + sy * 0.42, z_out - 0.5)]
        k.round.tube("Copper", path, 0.095, sides=sides)
        if lod == 0:
            for z in (1.9, -1.2, -5.0, -9.0, -12.4):
                collar(k.round, "Brass", (x, yp(z), z), (0, 0, 1), 0.125, 0.10, sides)
                yprism(k.hard, "Brass", [(x - 0.035, z - 0.04), (x + 0.035, z - 0.04), (x + 0.035, z + 0.04), (x - 0.035, z + 0.04)], sy * hf(z)[1], yp(z), caps=False)
    return k.finish(name)


def pier_paint(seed=5):
    z_out = -13.4
    ro = [(-PIPE_X, -1, z_out, 17.0, 0.22, 1.0), (PIPE_X, 1, z_out, 17.0, 0.22, 1.0)]
    base = masonry_paint(seed, streaks=[(-PIPE_X, -1, z_out, 9.0, 0.15, 0.6), (PIPE_X, 1, z_out, 9.0, 0.15, 0.6)], runoff=ro, ledge_moss_z=-200.0, grime_under=[(2.45, 0.9)], foot=(-62.0, -7.0))

    def fn(co, n, m):
        if m == "CoralFabric":
            t = clamp01((0.2 - co.z) / 9.0)
            fold = 0.90 + 0.10 * sin(co.z * 0.95 + 1.2 * co.x + (1.0 if co.y > 0 else -1.0))
            k = fold * lerp(1.0, 0.80, t)
            return (k, k * lerp(1.0, 0.94, t), k * lerp(1.0, 0.90, t))
        return base(co, n, m)

    return fn


def build_pier():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1"), (2, "LOD2"), (3, "SHADOW")):
        obj = make_pier(f"AqPier_{suf}", lod)
        if lod == 3:
            single_material(obj, "Limestone")
            box_uv(obj)
        else:
            finish_node(obj, pier_paint(), dice_step=(1.0, 3.4, None)[lod], dice_zmin=-30.0, dice_axes=(0, 1, 2) if lod == 0 else (2,))
            if lod <= 1:
                swap_material(obj, "Copper", "CopperPatina", lambda c, n: c.z < -3.0 - 5.0 * noise3(c.x, c.y, c.z * 0.2, 4) or (2.3 < c.z < 3.0))
        out[suf] = obj
    return out


# ------------------------------------------------------------------------------------------------
# Stamping: design one sector / one unit in a scratch Kit, then copy it round an axis.


def _stamp_builder(dst, src, xf):
    for fi, face in enumerate(src.f):
        pts = [src.v[i] for i in face]
        dst.add(src.fm[fi], pts, [tuple(range(len(pts)))], xf, uvs=[src.uv[fi]] if fi in src.uv else None, tint=src.col.get(fi))


def stamp(dst, src, xf):
    for name in ("hard", "bev", "round", "sheet"):
        _stamp_builder(getattr(dst, name), getattr(src, name), xf)


def octagon(ap, z, n=8, rot=0.0):
    r = ap / cos(pi / n)
    return [(r * cos(rot + pi / n + 2 * pi * i / n), r * sin(rot + pi / n + 2 * pi * i / n), z) for i in range(n)]


def oct_frustum(b, mat, ap0, z0, ap1, z1, caps=(False, False), tint=None):
    loft(b, mat, [octagon(ap0, z0), octagon(ap1, z1)], cap0=caps[0], cap1=caps[1], tint=tint)


# ------------------------------------------------------------------------------------------------
# Distribution tower: octagonal, an open belvedere at channel level, copper cupola.

TOWER_AP = 4.0


def tower_ap(z):
    if z >= 11.0:
        return TOWER_AP
    step = 0.14 * sum(1 for c in PIER_COURSES if z < c - 1e-6)
    return TOWER_AP + 0.02 * (11.0 - z) + step


def make_tower(name, lod):
    """lod 0, 1, or 3 (shadow)."""
    k = Kit(bevel=0.05)
    T8 = tan(pi / 8)
    ap = TOWER_AP
    hw = ap * T8
    Z_SILL, Z_SPR, Z_APEX, Z_WALL = 13.25, 14.15, 15.05, 15.5
    Z_FR1, Z_CT = 16.1, 16.5
    HOLE = 1.05
    TH = 0.7
    # --- shaft
    tops = [11.0] + list(PIER_COURSES)
    bots = list(PIER_COURSES) + [-100.0]
    if lod == 3:
        oct_frustum(k.hard, "Limestone", tower_ap(-100), -100.0, tower_ap(-26.01), -26.0)
        oct_frustum(k.hard, "Limestone", tower_ap(-25.99), -26.0, ap, 11.0)
    else:
        for i, (zt, zb) in enumerate(zip(tops, bots)):
            near = zt > -30
            ztop = zt if i == 0 else zt - 0.46
            zs = [zb, zb + 1.6, ztop - 1.6, ztop] if ztop - zb > 6 else [zb, ztop]
            for za, zc_ in zip(zs, zs[1:]):
                oct_frustum(k.bev if (near and lod == 0) else k.hard, "Limestone", tower_ap(za + 1e-3), za, tower_ap(zc_ - 1e-3), zc_)
            if i > 0:
                lo, up = tower_ap(zt - 1e-3) + 0.13, tower_ap(zt + 1e-3) + 0.015
                oct_frustum(k.hard, "LimestoneCarved", lo, zt - 0.46, lo, zt - 0.13, caps=(True, False))
                oct_frustum(k.hard, "LimestoneCarved", lo, zt - 0.13, up, zt + 0.05)
        # tile band level with the piers'
        b0, b1 = 0.55, 1.45
        oct_frustum(k.hard, "LimestoneCarved", tower_ap(b0) + 0.11, b0 - 0.15, tower_ap(b0) + 0.11, b0, caps=(True, True))
        oct_frustum(k.hard, "TileDeep", tower_ap(b0) + 0.03, b0, tower_ap(b0) + 0.03, b0 + 0.13)
        oct_frustum(k.hard, "TileTurquoise", tower_ap(b0) + 0.03, b0 + 0.13, tower_ap(b1) + 0.03, b1 - 0.13)
        oct_frustum(k.hard, "TileDeep", tower_ap(b1) + 0.03, b1 - 0.13, tower_ap(b1) + 0.03, b1)
        oct_frustum(k.hard, "LimestoneCarved", tower_ap(b1) + 0.11, b1, tower_ap(b1) + 0.11, b1 + 0.15, caps=(True, True))

    # --- one sector of the upper stage (face normal +Y), stamped eight times
    s = Kit()
    out = (0, 1, 0)

    def arch_v(u):
        return Z_SPR + (Z_APEX - Z_SPR) * (1 - (abs(u) / HOLE) ** 1.7)

    na = (8, 4, 0, 2)[lod]
    us = [-HOLE + 2 * HOLE * i / na for i in range(na + 1)]
    for sx in (-1, 1):
        x0, x1 = sorted((sx * HOLE, sx * hw))
        quad(s.hard, "Limestone", (x0, ap, 11.0), (x1, ap, 11.0), (x1, ap, Z_WALL), (x0, ap, Z_WALL), out, nv=4)
    quad(s.hard, "Limestone", (-HOLE, ap, 11.0), (HOLE, ap, 11.0), (HOLE, ap, 12.40), (-HOLE, ap, 12.40), out, nu=2)
    grid(s.hard, "Limestone", [[(u, ap, arch_v(u)), (u, ap, Z_WALL)] for u in us], out)
    if lod == 3:
        quad(s.hard, "Limestone", (-HOLE, ap, 12.40), (HOLE, ap, 12.40), (HOLE, ap, Z_SILL), (-HOLE, ap, Z_SILL), out)
        quad(s.hard, "Limestone", (-hw, ap, Z_WALL), (hw, ap, Z_WALL), (hw, ap, Z_CT), (-hw, ap, Z_CT), out)
    else:
        # reveals, sill, inner faces
        yi = ap - TH
        for sx in (-1, 1):
            quad(s.hard, "LimestoneCarved", (sx * HOLE, ap, Z_SILL), (sx * HOLE, yi, Z_SILL), (sx * HOLE, yi, Z_SPR), (sx * HOLE, ap, Z_SPR), (-sx, 0, 0))
            xi0, xi1 = sorted((sx * HOLE, sx * yi * T8))
            quad(s.hard, "LimestoneDark", (xi0, yi, WATER - 0.1), (xi1, yi, WATER - 0.1), (xi1, yi, Z_WALL), (xi0, yi, Z_WALL), (0, -1, 0), tint=(0.55, 0.55, 0.55))
        grid(s.hard, "LimestoneCarved", [[(u, ap, arch_v(u)), (u, yi, arch_v(u))] for u in us], (0, 0, -1))
        grid(s.hard, "LimestoneDark", [[(u, yi, arch_v(u)), (u, yi, Z_WALL)] for u in us], (0, -1, 0), tint=(0.55, 0.55, 0.55))
        xprism(s.bev if lod == 0 else s.hard, "LimestoneCarved", [(yi - 0.05, Z_SILL - 0.16), (ap + 0.14, Z_SILL - 0.16), (ap + 0.14, Z_SILL), (yi - 0.05, Z_SILL)], -HOLE, HOLE, caps=False)
        quad(s.hard, "TileTurquoise", (-HOLE, yi, WATER - 0.1), (HOLE, yi, WATER - 0.1), (HOLE, yi, Z_SILL), (-HOLE, yi, Z_SILL), (0, -1, 0))
        # frieze level with the bays', a second one under the cornice
        tile_frieze(s, -HOLE, HOLE, 1, lod, y=ap + 0.03, z0=12.40, z1=Z_SILL - 0.16)
        tile_frieze(s, -hw - 0.02, hw + 0.02, 1, 1 if lod else 0, y=ap + 0.03, z0=Z_WALL, z1=Z_FR1)
        # cornice
        prof = [(ap, Z_FR1), (ap + 0.08, Z_FR1), (ap + 0.08, Z_FR1 + 0.16), (ap + 0.34, Z_FR1 + 0.30), (ap + 0.34, Z_CT), (ap, Z_CT)]
        hwc = (ap + 0.36) * T8
        loft(s.hard, "LimestoneCarved", [[(-(y * T8), y, z) for y, z in prof], [((y * T8), y, z) for y, z in prof]], skip=(5,))
        if lod == 0:
            for i in range(4):
                xc = -hw + (i + 0.5) * 2 * hw / 4
                xprism(s.hard, "LimestoneCarved", [(ap, Z_FR1 - 0.34), (ap + 0.07, Z_FR1 - 0.34), (ap + 0.13, Z_FR1 - 0.18), (ap + 0.26, Z_FR1 - 0.08), (ap + 0.26, Z_FR1), (ap, Z_FR1)], xc - 0.13, xc + 0.13, skip=(4, 5))
        # branching corner rib: half of the fork that arches over this face, from each corner
        sides = 8 if lod == 0 else 5
        for sx in (-1, 1):
            root = Vector((sx * (hw - 0.02), ap + 0.10, 10.4))
            tip = Vector((sx * 0.05, ap + 0.12, Z_APEX + 0.36))
            limb(s.round, "LimestoneCarved", bez3(root, root + Vector((0, 0, 2.6)), Vector((sx * (HOLE + 0.32), ap + 0.12, Z_SPR + 0.25)), tip, 7 if lod == 0 else 4), 0.20, 0.12, sides)
        revolve(s.round, "Brass", [(0.0, 0.26), (0.17, 0.16), (0.2, 0.0)], 8 if lod == 0 else 6, Matrix.Translation((0, ap + 0.06, Z_APEX + 0.40)) @ Matrix.Rotation(-pi / 2, 4, "X"), flip=True)
    if lod != 3:
        e_ = 0.03
        for (za, zb_, m_) in ((9.25, 9.4, "TileDeep"), (9.4, 10.15, "TileTurquoise"), (10.15, 10.3, "TileDeep")):
            fa, fb = tower_ap(za) + e_, tower_ap(zb_) + e_
            quad(s.hard, m_, (-fa * T8, fa, za), (fa * T8, fa, za), (fb * T8, fb, zb_), (-fb * T8, fb, zb_), out)
        if lod == 0:
            for i in range(3):
                xc = (i - 1) * 1.0
                yy = tower_ap(9.78) + e_ + 0.012
                add_facing(s.hard, "TileCream", [(xc - 0.26, yy, 9.78), (xc, yy, 9.52), (xc + 0.26, yy, 9.78), (xc, yy, 10.04)], [(0, 1, 2, 3)], None, want=out)
        # slit window in a lancet moulding, on alternate faces (stamped below on all: two heights)
        fz = lambda z: tower_ap(z) + 0.012
        add_facing(s.hard, "LimestoneDark", [(-0.16, fz(5.0), 5.0), (0.16, fz(5.0), 5.0), (0.16, fz(7.3), 7.3), (0, fz(7.55), 7.55), (-0.16, fz(7.3), 7.3)], [(0, 1, 2, 3, 4)], None, want=out, tint=(0.3, 0.3, 0.32))
        if lod == 0:
            for sx in (-1, 1):
                pts = [(sx * 0.52, fz(z) + 0.02, z) for z in (4.4, 6.9)] + [(sx * 0.36, fz(7.75) + 0.02, 7.75), (0.0, fz(8.45) + 0.02, 8.45)]
                limb(s.round, "LimestoneCarved", pts, 0.10, 0.085, 6, caps=False)
            xprism(s.hard, "LimestoneCarved", [(fz(4.4) - 0.02, 4.22), (fz(4.4) + 0.16, 4.22), (fz(4.4) + 0.16, 4.4), (fz(4.4) - 0.02, 4.4)], -0.68, 0.68)
    for i in range(8):
        stamp(k, s, Matrix.Rotation(pi / 4 * i - pi / 2, 4, "Z"))

    # --- corner ribs down the shaft (the trunks the forks grow from), brass collars at the fork
    if lod != 3:
        sides = 8 if lod == 0 else 4
        for i in range(8):
            a = pi / 8 + pi / 4 * i
            pts = []
            for z in (10.7, 6.0, 1.0, -4.0, -12.0, -20.0, -29.0):
                r = (tower_ap(z) + (0.10 if z > -3 else 0.0)) / cos(pi / 8) + 0.02
                pts.append((r * cos(a), r * sin(a), z))
            limb(k.round, "LimestoneCarved", pts, 0.24, 0.34, sides)
            if lod == 0:
                collar(k.round, "Brass", pts[0], (0, 0, 1), 0.30, 0.16, sides)
        # interior: ceiling and pool
        k.hard.add("LimestoneDark", octagon(ap - TH, Z_WALL), [tuple(reversed(range(8)))], tint=(0.45, 0.45, 0.45))
        k.sheet.add("Water", octagon(ap - TH, WATER), [tuple(range(8))], uvs=[[(p[0], p[1]) for p in octagon(ap - TH, WATER)]])
    # --- cupola: an eight-sided ogee in copper with brass hips, and the branching finial
    zc = Z_CT
    prof = [(4.92, 0.0), (4.86, 0.10), (4.25, 0.42), (3.45, 1.0), (2.55, 1.62), (1.6, 2.12), (0.85, 2.42), (0.5, 2.62), (0.42, 2.8), (0.0, 2.8)]
    if lod == 3:
        prof = [(4.92, 0.0), (3.45, 1.0), (1.6, 2.12), (0.0, 2.8)]
    xfc = Matrix.Translation((0, 0, zc)) @ Matrix.Rotation(pi / 8, 4, "Z")
    revolve(k.hard, "Copper", prof, 8, xfc)
    revolve(k.hard, "Copper", [(4.3, -0.02), (4.92, 0.0)], 8, xfc)
    if lod != 3:
        if lod == 0:
            for i in range(8):
                a = pi / 8 + pi / 4 * i
                limb(k.round, "Brass", [(r * cos(a), r * sin(a), zc + h + 0.03) for r, h in prof[:-1]], 0.085, 0.05, 6)
        finial(k, (0, 0, zc + 2.78), 2.5, lod, scale=1.9)
    return k.finish(name)


def tower_paint(seed=41):
    base = masonry_paint(seed, ledge_moss_z=-200.0, grime_under=[(16.1, 1.2), (12.4, 1.0)], foot=(-62.0, -7.0),
                         streaks=[], runoff=[(4.2 * cos(a), 0, 16.5, 9.0, 0.5, 1.6) for a in ()])

    def fn(co, n, m):
        c = base(co, n, m)
        if m in STONE and co.z > 3.0:
            # green copper run-off from the cupola eaves, strongest on the weather (-X, -Y) side
            ang = atan2(co.y, co.x)
            w = clamp01(0.55 + 0.45 * cos(ang - radians(215)))
            g = w * clamp01((co.z - 9.0) / 7.5) * (0.45 + 0.9 * noise3(ang * 2.2, co.z * 0.25, 0.0, seed))
            c = mulc(c, RUNOFF, clamp01(g) * 0.8)
        return c

    return fn


def build_tower():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1"), (3, "SHADOW")):
        obj = make_tower(f"AqTower_{suf}", lod)
        if lod == 3:
            single_material(obj, "Limestone")
            box_uv(obj)
        else:
            finish_node(obj, tower_paint(), dice_step=(1.35, 4.5)[lod], dice_zmin=-30.0, dice_axes=(0, 1, 2) if lod == 0 else (2,))
            swap_material(obj, "Copper", "CopperPatina", lambda c, n: c.z < 17.0 + 1.6 * noise3(c.x * 0.5, c.y * 0.5, c.z * 0.5, 9) and noise3(c.x * 0.8, c.y * 0.8, c.z, 12) > 0.35)
        out[suf] = obj
    return out


# ------------------------------------------------------------------------------------------------
# Lift wheel (the rotating part). Origin = axle centre, axis = Y, the disc lies in the XZ plane.
# Built for the turn the game gives it (a positive angle about game +Z, which is Blender -Y):
# the +X side rises, the top travels toward -X. The buckets' mouths lead.

WHEEL_RIM = 15.0  # outer radius of the rim
WHEEL_TIP = 16.5  # bucket tips
WHEEL_N = 24  # buckets
ROT_Y = Matrix.Rotation(-pi / 2, 4, "X")  # revolve() axis (local Z) -> world +Y


def PW(r, a, y=0.0):
    return Vector((r * cos(a), y, r * sin(a)))


def ring_y(b, mat, r0, r1, y0, y1, seg, tint=None, skip=()):
    """Rectangular-section ring about the Y axis."""
    rings = []
    for i in range(seg + 1):
        a = 2 * pi * i / seg
        rings.append([PW(r0, a, y0), PW(r0, a, y1), PW(r1, a, y1), PW(r1, a, y0)])
    rings[-1] = rings[0]
    loft(b, mat, rings, skip=skip, tint=tint)


def bucket(k, a0, lod):
    """One copper scoop riding outside the rim at station angle a0, mouth toward the direction of
    travel; verdigris inside, a rolled brass lip, a pouring spout on each side."""
    e = Vector((cos(a0), 0, sin(a0)))
    m = Vector((-sin(a0), 0, cos(a0)))  # direction of travel

    def W(s, r, y):
        return e * r + m * s + Vector((0, y, 0))

    R = WHEEL_RIM
    if lod == 0:
        prof = [(-1.34, R + 1.46), (-1.50, R + 0.90), (-1.40, R + 0.36), (-1.10, R + 0.03), (1.02, R + 0.03), (1.32, R + 0.30), (1.46, R + 0.74)]
    else:
        prof = [(-1.34, R + 1.46), (-1.46, R + 0.5), (-1.10, R + 0.03), (1.02, R + 0.03), (1.46, R + 0.74)]
    hw = 1.2
    cx = sum(p[0] for p in prof) / len(prof)
    cr = sum(p[1] for p in prof) / len(prof)
    t = 0.07
    inner = [(s + (cx - s) * t / max(0.3, hypot(cx - s, cr - r)) * 1.0, r + (cr - r) * t / max(0.3, hypot(cx - s, cr - r))) for s, r in prof]
    inner[0] = (inner[0][0], prof[0][1])
    inner[-1] = (inner[-1][0], prof[-1][1])
    if lod == 3:
        loft(k.hard, "Copper", [[W(s, r, -hw) for s, r in prof], [W(s, r, hw) for s, r in prof]], cap0=True, cap1=True)
        return
    # outer shell
    grid(k.hard, "Copper", [[W(s, r, -hw), W(s, r, hw)] for s, r in prof], -e)
    for sy in (-1, 1):
        add_facing(k.hard, "Copper", [W(s, r, sy * hw) for s, r in prof], [tuple(range(len(prof)))], None, want=(0, sy, 0))
    # inner shell (wet: verdigris)
    hi = hw - t
    grid(k.hard, "CopperPatina", [[W(s, r, -hi), W(s, r, hi)] for s, r in inner], e, tint=(0.72, 0.78, 0.76))
    for sy in (-1, 1):
        add_facing(k.hard, "CopperPatina", [W(s, r, sy * hi) for s, r in inner], [tuple(range(len(inner)))], None, want=(0, -sy, 0), tint=(0.72, 0.78, 0.76))
    # lip all round the mouth
    lip = "Brass"
    for sy in (-1, 1):
        quad(k.hard, lip, W(*prof[0], sy * hw), W(*prof[-1], sy * hw), W(*inner[-1], sy * hi), W(*inner[0], sy * hi), e + m * 0.4)
    for idx in (0, -1):
        quad(k.hard, lip, W(*prof[idx], -hw), W(*prof[idx], hw), W(*inner[idx], hi), W(*inner[idx], -hi), e + m * 0.4)
    if lod == 0:
        # strap round the belly and two hangers down to the rim
        ys = 0.11
        grid(k.hard, "Brass", [[W(s * 1.012 - 0.0, r + (0.02 if r > R + 0.2 else -0.02), -ys), W(s * 1.012, r + (0.02 if r > R + 0.2 else -0.02), ys)] for s, r in [(p[0] + (0.025 if p[0] > 0 else -0.025), p[1]) for p in prof]], -e)
    # side spouts: where the water leaves at the top of the turn
    for sy in (-1, 1):
        p1, p2 = prof[-1], (lerp(prof[-1][0], prof[0][0], 0.38), lerp(prof[-1][1], prof[0][1], 0.38))
        a_, b_ = W(p1[0], p1[1], sy * hw), W(p2[0], p2[1], sy * hw)
        c_, d_ = W(p2[0] - 0.05, p2[1] - 0.30, sy * (hw + 0.52)), W(p1[0] + 0.02, p1[1] - 0.22, sy * (hw + 0.52))
        quad(k.hard, "CopperPatina", a_, b_, c_, d_, e, tint=(0.8, 0.85, 0.83))
        off = -e * 0.03
        quad(k.hard, "Copper", a_ + off, b_ + off, c_ + off, d_ + off, -e)


def wheel_sector(lod):
    """One sixth of the wheel: a trunk spoke that forks twice (1 -> 2 -> 4), four bucket stations."""
    s = Kit()
    sides = (8, 4, 0, 4)[lod]
    segs = (6, 3, 0, 2)[lod]
    planes = (0.0,) if lod == 3 else (-1.07, 1.07)
    R_HUB, R_F1, R_F2, R_IN = 1.45, 5.0, 9.2, 12.95
    thick = 1.0 if lod != 3 else 1.12  # shadow bars a touch fatter so they resolve in the shadow map
    for y in planes:
        limb(s.round, "Iron", [PW(R_HUB, 0, y), PW(R_F1 * 0.55, 0, y), PW(R_F1, 0, y)], 0.38 * thick, 0.31 * thick, sides, flare=0.35 if lod < 2 else 0.0)
        for d1 in (-1, 1):
            a1 = d1 * radians(15)
            mid = bez3(PW(R_F1, 0, y), PW(R_F1 + 1.9, 0, y), PW(R_F2 - 1.9, a1, y), PW(R_F2, a1, y), segs)
            limb(s.round, "Iron", mid, 0.285 * thick, 0.225 * thick, sides)
            for d2 in (-1, 1):
                a2 = a1 + d2 * radians(7.5)
                tw = bez3(PW(R_F2, a1, y), PW(R_F2 + 1.5, a1, y), PW(R_IN - 1.5, a2, y), PW(R_IN + 0.1, a2, y), segs)
                limb(s.round, "Iron", tw, 0.21 * thick, 0.185 if lod == 3 else 0.16, sides)
            if lod == 0:
                collar(s.round, "Brass", PW(R_F2 - 0.15, a1, y), PW(1, a1, 0), 0.27, 0.2, sides)
        if lod == 0:
            collar(s.round, "Brass", PW(R_F1 - 0.2, 0, y), PW(1, 0, 0), 0.36, 0.26, sides)
    if lod != 3:
        # cross ties between the two spoke planes at the forks
        ts = 6 if lod == 0 else 4
        s.round.tube("Iron", [tuple(PW(R_F1, 0, -1.07)), tuple(PW(R_F1, 0, 1.07))], 0.13, sides=ts, caps=False)
        for d1 in (-1, 1):
            s.round.tube("Iron", [tuple(PW(R_F2, d1 * radians(15), -1.07)), tuple(PW(R_F2, d1 * radians(15), 1.07))], 0.11, sides=ts, caps=False)
    for j in range(4):
        a0 = radians(-22.5 + 15 * j)
        bucket(s, a0, lod)
        if lod == 3:
            continue
        e = Vector((cos(a0), 0, sin(a0)))
        m = Vector((sin(a0), 0, -cos(a0)))
        for sy in (-1, 1):
            # turquoise-tile shoe clasping the outer rim, radial strut between the two rims
            ya, yb = sorted((sy * 0.88, sy * 1.27))
            rings = [[e * r + m * sgn * 0.62 + Vector((0, yy, 0)) for (r, yy) in ((14.33, ya), (14.33, yb), (15.07, yb), (15.07, ya))] for sgn in (-1, 1)]
            loft(s.hard, "TileTurquoise", rings, cap0=True, cap1=True)
            if lod == 0:
                yf = sy * 1.283
                c = e * 14.70 + Vector((0, yf, 0))
                add_facing(s.hard, "TileCream", [c - m * 0.3, c - e * 0.2, c + m * 0.3, c + e * 0.2], [(0, 1, 2, 3)], None, want=(0, sy, 0))
            rings = [[e * r + m * ms + Vector((0, yy, 0)) for (ms, yy) in ((-0.16, sy * 0.95), (0.16, sy * 0.95), (0.16, sy * 1.19), (-0.16, sy * 1.19))] for r in (13.1, 14.5)]
            loft(s.hard, "Iron", rings)
    return s


def make_wheel(name, lod):
    """lod 0, 1, or 3 (shadow)."""
    k = Kit()
    sec = wheel_sector(lod)
    for i in range(6):
        stamp(k, sec, Matrix.Rotation(pi / 3 * i, 4, "Y"))
    seg = (72, 36, 0, 36)[lod]
    if lod == 3:
        ring_y(k.hard, "Iron", 14.4, 15.0, -1.2, 1.2, seg)
        ring_y(k.hard, "Iron", 12.7, 13.2, -1.2, 1.2, seg)
        revolve(k.hard, "Iron", [(1.7, -1.4), (1.7, 1.4)], 12, ROT_Y)
        k.round.tube("Iron", [(0, -3.7, 0), (0, 3.7, 0)], 0.45, sides=6)
        return k.finish(name)
    for sy in (-1, 1):
        ya, yb = sorted((sy * 0.92, sy * 1.22))
        ring_y(k.hard, "Iron", 14.45, 15.0, ya, yb, seg)
        ring_y(k.hard, "Iron", 12.75, 13.2, ya, yb, seg)
        # brass inlay on the outer face of both rims, and a light tie ring through the second forks
        yo = sy * 1.228
        for r0, r1 in ((14.64, 14.82), (12.9, 13.05)):
            grid(k.hard, "Brass", [[PW(r0, 2 * pi * i / seg, yo), PW(r1, 2 * pi * i / seg, yo)] for i in range(seg + 1)], (0, sy, 0))
        ya, yb = sorted((sy * 0.99, sy * 1.15))
        ring_y(k.hard, "Brass", 9.10, 9.30, ya, yb, seg)
    # hub: a brass drum with flanges, the sun on both faces, the axle through the bearings
    hs = 24 if lod == 0 else 12
    prof = [(0.62, -1.78), (1.02, -1.72), (1.08, -1.42), (1.72, -1.34), (1.80, -1.16), (1.80, -0.92), (1.30, -0.74), (1.22, 0.0), (1.30, 0.74), (1.80, 0.92), (1.80, 1.16), (1.72, 1.34), (1.08, 1.42), (1.02, 1.72), (0.62, 1.78)]
    revolve(k.hard, "Brass", prof, hs, ROT_Y)
    for sy in (-1, 1):
        rosette(k, face_y(sy, 0.0, 0.0, sy * 1.36), 1.62, lod=lod, base="Brass", depth=0.9)
    k.round.tube("Iron", [(0, -3.78, 0), (0, 3.78, 0)], 0.42, sides=12 if lod == 0 else 8)
    for sy in (-1, 1):
        revolve(k.hard, "Brass", [(0.5, 0.0), (0.5, 0.12), (0.3, 0.22), (0.0, 0.24)], hs // 2, Matrix.Translation((0, sy * 3.78, 0)) @ (ROT_Y if sy > 0 else Matrix.Rotation(pi / 2, 4, "X")))
    return k.finish(name)


def metal_paint(seed):
    def fn(co, n, m):
        if m in ("Copper", "CopperPatina"):
            k = 0.84 + 0.16 * noise3(co.x * 0.55, co.y * 0.55, co.z * 0.55, seed)
            return (k, k, k)
        if m in ("Brass", "Iron"):
            k = 0.88 + 0.12 * noise3(co.x * 0.4, co.y * 0.4, co.z * 0.4, seed + 2)
            return (k, k, k)
        if m.startswith("Tile"):
            k = 0.92 + 0.08 * noise3(co.x * 0.3, co.y * 0.3, co.z * 0.3, seed + 4)
            return (k, k, k)
        return (1, 1, 1)

    return fn


def build_wheel():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1"), (3, "SHADOW")):
        obj = make_wheel(f"LiftWheel_{suf}", lod)
        if lod == 3:
            single_material(obj, "Iron")
            box_uv(obj)
        else:
            box_uv(obj)
            paint(obj, metal_paint(51))
            # patches of verdigris on the outside of the buckets, different on every one
            swap_material(obj, "Copper", "CopperPatina", lambda c, n: hypot(c.x, c.z) > 15.0 and noise3(c.x * 0.45, c.y * 0.9, c.z * 0.45, 77) > 0.63)
        out[suf] = obj
    return out


# ------------------------------------------------------------------------------------------------
# Falling water. Every sheet: UV.u runs 0..1 across, UV.v = metres fallen. Two-sided material.


def fall_sheet(b, length, width=2.4, seed=0, origin=(0, 0, 0), strands=4, break_at=None, fan=0.012, launch=0.0, drift=0.5, rows=None, material="WaterFall", v0=0.0, end_spread=0.3):
    """A free-falling sheet in the XZ plane, falling toward -Z from `origin` (top centre), bellying
    toward +Y. It starts as one sheet `width` wide, fans slightly, and tears into `strands` ribbons
    below `break_at` metres; each ribbon thins to a point at its own length. `launch` (m/s) throws the
    top off a lip as a parabola."""
    ox, oy, oz = origin
    R = rows or int(max(6, min(34, length / 2.6 + 5)))
    brk = break_at if break_at is not None else max(2.5, 0.30 * length)
    # strand layout: uneven widths, uneven lengths
    ws = [0.75 + 0.5 * noise3(i * 3.1, seed * 1.7, 0.5, 91) for i in range(strands)]
    tot = sum(ws)
    edges = [0.0]
    for w in ws:
        edges.append(edges[-1] + w / tot)
    for s in range(strands):
        u0, u1 = edges[s], edges[s + 1]
        uc = (u0 + u1) / 2
        ln = length * (1.0 - end_spread * noise3(s * 2.3, seed * 0.9, 1.5, 92)) if strands > 1 else length
        if s == (seed % strands):
            ln = length
        ph = 6.28 * noise3(s * 1.3, seed, 0.0, 93)
        rowsv = []
        for i in range(R + 1):
            t = i / R
            d = ln * (t ** 1.25)  # denser rows near the lip where it curves
            wd = width * (1 + fan * d)
            # ribbons pull apart below the break and thin to nothing at their end
            open_ = smoothstep(brk * 0.8, brk * 1.8, d) if strands > 1 else 0.0
            thin = 1.0 - smoothstep(0.55 * ln, ln, d) if (strands > 1 or end_spread > 0) else 1.0
            half = (u1 - u0) / 2 * lerp(1.0, 0.62, open_) * max(0.0, thin) ** 0.8
            sway = (0.10 * sin(d * 0.21 + ph) + 0.05 * sin(d * 0.53 + ph * 2)) * min(1.0, d / 6.0) * (1.0 / max(width, 0.5))
            yy = drift * (1 - math.exp(-d / 5.0)) + 0.012 * d + (launch * sqrt(2 * d / 9.81) if launch else 0.0)
            ybel = 0.10 * sin(pi * (uc - 0.0)) + 0.14 * noise3(s * 1.9, d * 0.12, seed, 94) * min(1.0, d / 4.0)
            row = []
            for q in (-1, 0, 1):
                u = uc + q * half + sway
                x = (u - 0.5) * wd
                y = yy + ybel + (0.07 if q == 0 else 0.0) * min(1.0, d / 2.0)
                row.append(((ox + x, oy + y, oz - d), (clamp01(u), v0 + d)))
            rowsv.append(row)
        verts = [p for row in rowsv for p, _ in row]
        faces, uvs = [], []
        for i in range(R):
            for j in range(2):
                a, c, e, f = i * 3 + j, i * 3 + j + 1, (i + 1) * 3 + j + 1, (i + 1) * 3 + j
                faces.append((a, c, e, f))
                uvs.append([rowsv[i][j][1], rowsv[i][j + 1][1], rowsv[i + 1][j + 1][1], rowsv[i + 1][j][1]])
        b.add(material, verts, faces, uvs=uvs)


def ribbon(b, pts, w0, w1, across=(1, 0, 0), material="WaterFall", v0=0.0, cross=False):
    """A thin dribble along a polyline (top first); `cross` adds a second ribbon at right angles so it
    is never seen edge-on."""
    ax = Vector(across).normalized()
    n = len(pts)
    for turn in ((0, 1) if cross else (0,)):
        a = ax if turn == 0 else Vector((0, 0, 1)).cross(ax).normalized()
        left = [Vector(p) - a * lerp(w0, w1, i / (n - 1)) / 2 for i, p in enumerate(pts)]
        right = [Vector(p) + a * lerp(w0, w1, i / (n - 1)) / 2 for i, p in enumerate(pts)]
        b.strip(material, left, right, v0=v0)


def build_falls():
    out = {}
    for ln, seed, strands in ((20, 3, 3), (45, 7, 4), (90, 12, 4)):
        k = Kit()
        fall_sheet(k.sheet, ln, 2.4, seed=seed, strands=strands)
        # a thinner veil behind gives the sheet body when it is seen at an angle
        fall_sheet(k.sheet, ln * 0.82, 1.7, seed=seed + 20, origin=(0.12, -0.16, 0), strands=max(2, strands - 1), drift=0.3)
        o = k.finish(f"AqFall{ln}_LOD0")
        paint(o, lambda co, n, m: (1, 1, 1))
        out[f"AqFall{ln}_LOD0"] = o
    return out


# ------------------------------------------------------------------------------------------------
# Spillway: mounts on a bay face. Origin on the wall plane (bay-local y = +/-2.30) at the water level,
# +Y outward.


def make_spillway(name, lod):
    k = Kit(bevel=0.04)
    BW, D = 1.75, 0.62  # half width and projection of the surround
    z0, z1 = -1.72, 1.05
    AW, ASP, AH = 1.2, 0.12, 0.62  # culvert mouth half width, springing above water, rise
    na = 8 if lod == 0 else 4

    def arch(u):
        return ASP + AH * sqrt(max(0.0, 1 - (u / AW) ** 2))

    us = [-AW + 2 * AW * i / na for i in range(na + 1)]
    # surround block with the arched mouth cut in its front face
    front = D
    zl = -0.28  # chute floor
    for sx in (-1, 1):
        x0, x1 = sorted((sx * AW, sx * BW))
        quad(k.hard, "LimestoneCarved", (x0, front, z0), (x1, front, z0), (x1, front, z1), (x0, front, z1), (0, 1, 0), nv=3)
        quad(k.hard, "LimestoneCarved", (sx * BW, 0, z0), (sx * BW, front, z0), (sx * BW, front, z1), (sx * BW, 0, z1), (sx, 0, 0), nv=3)
        # jambs of the mouth
        quad(k.hard, "Copper", (sx * AW, front, zl), (sx * AW, -0.25, zl), (sx * AW, -0.25, ASP), (sx * AW, front, ASP), (-sx, 0, 0), tint=(0.7, 0.7, 0.7))
    quad(k.hard, "LimestoneCarved", (-AW, front, z0), (AW, front, z0), (AW, front, zl - 0.12), (-AW, front, zl - 0.12), (0, 1, 0))
    grid(k.hard, "LimestoneCarved", [[(u, front, arch(u)), (u, front, z1)] for u in us], (0, 1, 0))
    grid(k.hard, "Copper", [[(u, front, arch(u)), (u, -0.25, arch(u))] for u in us], (0, 0, -1), tint=(0.6, 0.6, 0.6))
    grid(k.hard, "LimestoneDark", [[(u, -0.25, zl), (u, -0.25, arch(u))] for u in us], (0, 1, 0), tint=(0.22, 0.24, 0.24))
    quad(k.hard, "LimestoneCarved", (-BW, 0, z1), (BW, 0, z1), (BW, front, z1), (-BW, front, z1), (0, 0, 1))
    quad(k.hard, "LimestoneCarved", (-BW, 0, z0), (BW, 0, z0), (BW, front, z0), (-BW, front, z0), (0, 0, -1))
    # tile archivolt and keystone
    if lod == 0:
        yt = front + 0.014
        rows = [[(u * 1.0, yt, arch(u) + 0.03), (u * 1.17, yt, ASP + (arch(u) - ASP) * 1.25 + 0.14)] for u in us]
        grid(k.hard, "TileTurquoise", rows, (0, 1, 0))
        rows = [[(u * 1.17, yt, ASP + (arch(u) - ASP) * 1.25 + 0.14), (u * 1.23, yt, ASP + (arch(u) - ASP) * 1.33 + 0.20)] for u in us]
        grid(k.hard, "TileDeep", rows, (0, 1, 0))
        for sx in (-1, 1):
            quad(k.hard, "TileDeep", (sx * (AW + 0.02), yt, z0 + 0.25), (sx * (BW - 0.16), yt, z0 + 0.25), (sx * (BW - 0.16), yt, ASP - 0.1), (sx * (AW + 0.02), yt, ASP - 0.1), (0, 1, 0))
            quad(k.hard, "TileTurquoise", (sx * (AW + 0.12), front + 0.024, z0 + 0.37), (sx * (BW - 0.27), front + 0.024, z0 + 0.37), (sx * (BW - 0.27), front + 0.024, ASP - 0.22), (sx * (AW + 0.12), front + 0.024, ASP - 0.22), (0, 1, 0))
        add_facing(k.hard, "TileCream", [(-0.16, front + 0.03, ASP + AH + 0.07), (0, front + 0.03, ASP + AH - 0.1), (0.16, front + 0.03, ASP + AH + 0.07), (0, front + 0.03, ASP + AH + 0.26)], [(0, 1, 2, 3)], None, want=(0, 1, 0))
    else:
        quad(k.hard, "TileTurquoise", (-BW + 0.16, front + 0.02, ASP + AH + 0.05), (BW - 0.16, front + 0.02, ASP + AH + 0.05), (BW - 0.16, front + 0.02, z1 - 0.12), (-BW + 0.16, front + 0.02, z1 - 0.12), (0, 1, 0))
    # coping over the surround
    xprism(k.bev if lod == 0 else k.hard, "LimestoneCarved", [(-0.05, z1), (front + 0.1, z1), (front + 0.1, z1 + 0.2), (-0.05, z1 + 0.2)], -BW - 0.08, BW + 0.08)
    # the carved lip: a shell-shaped chute thrown out from the wall, copper lined
    LIP = 1.22
    n = 5 if lod == 0 else 3
    outer, inner_ = [], []
    for i in range(n + 1):
        t = i / n
        y = lerp(front, LIP, t)
        hw_o = lerp(AW + 0.30, 1.40, t)
        hw_i = lerp(AW, 1.20, t)
        zz = zl - 0.03 * t
        outer.append([(-hw_o, y, zz + 0.42), (-hw_o, y, zz - 0.30 + 0.16 * t), (-hw_o * 0.55, y, zz - 0.52 + 0.30 * t), (hw_o * 0.55, y, zz - 0.52 + 0.30 * t), (hw_o, y, zz - 0.30 + 0.16 * t), (hw_o, y, zz + 0.42)])
        inner_.append([(-hw_i, y, zz + 0.42), (-hw_i, y, zz), (hw_i, y, zz), (hw_i, y, zz + 0.42)])
    loft(k.hard, "LimestoneCarved", outer, closed=False)
    loft(k.hard, "Copper", [list(reversed(r)) for r in inner_], closed=False)
    # rim between stone and copper, and the nose
    for side in (0, -1):
        grid(k.hard, "LimestoneCarved", [[o[side], i_[side]] for o, i_ in zip(outer, inner_)], (0, 0, 1))
    nose = outer[-1] + list(reversed(inner_[-1]))
    add_facing(k.hard, "LimestoneCarved", nose, [(0, 1, 8, 9), (1, 2, 3, 4, 7, 8), (4, 5, 6, 7)], None, want=(0, 1, 0))
    # forked brackets under the lip, rooted on the beam face
    sides = 6 if lod == 0 else 4
    for sx in (-1, 1):
        root = Vector((sx * 0.95, 0.12, z0 - 0.28))
        fork = Vector((sx * 0.95, 0.52, z0 + 0.42))
        limb(k.round, "LimestoneCarved", [root, fork], 0.15, 0.12, sides, flare=0.4)
        limb(k.round, "LimestoneCarved", bez2(fork, fork + Vector((0, 0.4, 0.35)), Vector((sx * 0.72, 1.05, zl - 0.36)), 3), 0.11, 0.07, sides)
        limb(k.round, "LimestoneCarved", bez2(fork, fork + Vector((sx * 0.2, 0.15, 0.4)), Vector((sx * 1.3, 0.82, zl - 0.25)), 3), 0.10, 0.07, sides)
        if lod == 0:
            collar(k.round, "Brass", fork - Vector((0, 0.07, 0.12)), fork - root, 0.15, 0.1, sides)
    # water: out of the mouth, along the chute, over the nose and down 3 m
    k.sheet.strip("Water", [(1.16, -0.25, 0.0), (1.16, front, -0.02), (1.18, LIP - 0.1, -0.08)], [(-1.16, -0.25, 0.0), (-1.16, front, -0.02), (-1.18, LIP - 0.1, -0.08)])
    fall_sheet(k.sheet, 3.0, 2.4, seed=5, origin=(0, LIP - 0.1, -0.08), strands=1, launch=0.36, drift=0.0, fan=0.0, rows=7 if lod == 0 else 4, v0=0.0, end_spread=0.0)
    out = Kit(bevel=0.04)
    stamp(out, k, Matrix.Translation((0, HY - FACE_NOMINAL, 0)))
    return out.finish(name)


FACE_NOMINAL = 2.6  # the game mounts wall pieces on this plane; the wall itself is at HY
SPILL_FALL_AT = (0.0, 1.1, -2.6)  # the sheet passes through this point (origin-local): an AqFall goes here


def build_spillway():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1")):
        o = make_spillway(f"AqSpillway_{suf}", lod)
        st = [(0.0, 0, -0.4, 5.0, 1.3, 1.6)]
        finish_node(o, masonry_paint(61, streaks=st, ledge_moss_z=-5.0, base=0.92))
        swap_material(o, "Copper", "CopperPatina", lambda c, n: c.y > 0.5 + 0.3 * noise3(c.x * 1.3, c.z, 0, 3) or (c.z < -0.2 and noise3(c.x * 1.1, c.y * 1.1, 0, 8) > 0.45))
        out[suf] = o
    return out


# ------------------------------------------------------------------------------------------------
# Lift flume: carries the water from the frame's turning basin across to the arcade channel.
# Origin = centre of the water surface where the stream leaves the basin; runs along +Y for 7.5 m.

FLUME_W = 1.6  # inner width, same as the frame's basin outlet
FLUME_START = 1.1  # the first 1.1 m from the origin is the frame's own basin; the masonry starts here
FLUME_LEN = 7.5


def flume_section(k, y0, y1, lod, lined=True):
    """U-shaped limestone trough along +Y, copper lined. Floor -0.8, water 0, wall top +1.0."""
    hi, ho = FLUME_W / 2, FLUME_W / 2 + 0.30
    zf, zt, zu = -0.8, 1.0, -1.15
    n = max(1, round((y1 - y0) / 1.3))
    for sx in (-1, 1):
        prof = [(sx * hi, zt), (sx * ho, zt), (sx * ho, zu + 0.25), (sx * (ho - 0.25), zu), (0.0, zu)]
        rows = [[(x, lerp(y0, y1, i / n), z) for x, z in prof] for i in range(n + 1)]
        grid(k.bev if lod == 0 else k.hard, "LimestoneCarved", rows, (sx, 0, 0.2))
        if lined:
            rows = [[(sx * hi, lerp(y0, y1, i / n), z) for z in (zt, -0.1)] for i in range(n + 1)]
            grid(k.hard, "Copper", rows, (-sx, 0, 0))
        # tile inlay strip along the outer face
        if lod <= 1:
            yt = sx * (ho + 0.012)
            quad(k.hard, "TileTurquoise", (yt, y0 + 0.15, 0.18), (yt, y1 - 0.15, 0.18), (yt, y1 - 0.15, 0.62), (yt, y0 + 0.15, 0.62), (sx, 0, 0), nu=n)
    # end faces (the open U seen end-on)
    for ye, sgn in ((y0, -1), (y1, 1)):
        for sx in (-1, 1):
            pts = [(sx * hi, ye, zt), (sx * ho, ye, zt), (sx * ho, ye, zu + 0.25), (sx * (ho - 0.25), ye, zu), (0.0, ye, zu), (0.0, ye, zf), (sx * hi, ye, zf)]
            add_facing(k.hard, "LimestoneCarved", pts, [tuple(range(len(pts)))], None, want=(0, sgn, 0))


def make_flume(name, lod):
    k = Kit(bevel=0.035)
    y0, y1 = FLUME_START, FLUME_LEN
    flume_section(k, y0, y1, lod)
    k.sheet.strip("Water", [(-FLUME_W / 2, y, 0.0) for y in (0.8, 3.0, 5.2, y1)], [(FLUME_W / 2, y, 0.0) for y in (0.8, 3.0, 5.2, y1)], v0=0.8)
    # one forked bracket under it, rooted at the far (arcade) end and reaching back along the flume
    sides = 8 if lod == 0 else 5
    segs = 5 if lod == 0 else 3
    root = Vector((0.0, 5.15, -5.6))
    fork = Vector((0.0, 4.35, -3.3))
    limb(k.round, "LimestoneCarved", bez2(root, Vector((0, 4.95, -4.4)), fork, 3), 0.30, 0.24, sides, flare=0.5)
    limb(k.round, "LimestoneCarved", bez2(fork, fork + Vector((0, -0.2, 1.3)), Vector((0, 3.75, -1.12)), segs), 0.20, 0.15, sides)
    limb(k.round, "LimestoneCarved", bez2(fork, fork + Vector((0, -1.2, 0.9)), Vector((0, 1.95, -1.12)), segs), 0.21, 0.14, sides)
    for sx in (-1, 1):
        limb(k.round, "LimestoneCarved", bez2(fork + Vector((0, -0.6, 0.62)), fork + Vector((sx * 0.5, -1.0, 1.3)), Vector((sx * 0.72, 2.85, -1.05)), segs), 0.12, 0.09, max(4, sides - 2))
    if lod == 0:
        collar(k.round, "Brass", fork - Vector((0, -0.08, 0.25)), fork - root, 0.27, 0.16, sides)
        for yy in (1.95, 3.75):
            xprism(k.hard, "Brass", [(yy - 0.2, -1.18), (yy + 0.2, -1.18), (yy + 0.2, -1.10), (yy - 0.2, -1.10)], -0.85, 0.85)
    return k.finish(name)


def build_flume():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1")):
        o = make_flume(f"LiftFlume_{suf}", lod)
        finish_node(o, masonry_paint(71, streaks=[(0.0, 0, -1.0, 4.0, 0.9, 1.2)], ledge_moss_z=0.5, base=0.92), dice_step=None)
        swap_material(o, "Copper", "CopperPatina", lambda c, n: noise3(c.x, c.y * 0.6, c.z * 2.0, 5) > 0.5 or c.z < 0.3)
        out[suf] = o
    return out


# ------------------------------------------------------------------------------------------------
# Lift wheel frame (static). Same local frame as the wheel: origin at the axle, axle along Y.
# Two forked trestles carry the bearings at y = +/-3.2; iron boughs carry twin copper launders past
# the wheel's crown, which join beyond the rim into one stone basin whose centre is FRAME_END.

FR_Y = 3.2
FRAME_END = (14.0, 0.0, 14.5)  # centre of the turning basin's water surface = LiftFlume origin
L_ZF, L_ZT, L_T = 13.7, 14.9, 0.09  # launder floor, rim, sheet thickness
L_X0, L_XJ = -7.5, 12.2  # launders start / join the basin
POOL_Z = -14.1  # pool surface in frame-local z, as the game places LiftPool (axle - 15 + 0.9)


def _lsm(x):
    return smoothstep(9.9, L_XJ, x)


def launder_yo(x):
    return lerp(3.1, 0.8, _lsm(x))


def launder_yi(x):
    return lerp(2.0, 0.1, _lsm(x))


def leg_ring(z, sy, sx, grow_=0.0):
    """Section of one stone leg of a trestle. Above the pool the two legs lean together into a waist
    (a pointed opening between them); below it they run down, battered, to the founding."""
    if z >= POOL_Z:
        t = clamp01((z - POOL_Z) / (-9.0 - POOL_Z))
        xc = 1.05 + 3.35 * (1 - t) ** 1.7
        hw = lerp(1.0, 0.92, t)
        d = 0.0
    else:
        d = POOL_Z - z
        step = 0.14 * sum(1 for c in (-17.2, -30.0, -46.0) if z < c - 1e-6)
        xc = 4.4 + 0.02 * d
        hw = 1.0 + 0.016 * d + step
    dd = -9.0 - z
    yi = 2.45 - 0.004 * dd - grow_
    yo = 3.95 + 0.022 * dd + (0.14 * sum(1 for c in (-17.2, -30.0, -46.0) if z < c - 1e-6)) + grow_
    hw += grow_
    ya, yb = sorted((sy * yi, sy * yo))
    xa, xb = sorted((sx * (xc - hw), sx * (xc + hw)))
    return [(xa, ya, z), (xb, ya, z), (xb, yb, z), (xa, yb, z)]


def make_frame(name, lod):
    """lod 0, 1, or 3 (shadow)."""
    k = Kit(bevel=0.05)
    sides = (8, 5, 0, 4)[lod]
    segs = (6, 3, 0, 2)[lod]
    fat = 1.0 if lod != 3 else 1.15
    iron = k.round
    STEM = "Copper"  # the boughs that carry the launders: copper against the wheel's dark iron

    def P(x, z, sy, y=FR_Y):
        return Vector((x, sy * y, z))

    for sy in (-1, 1):
        # --- two stone legs, founded at -60, leaning into a waist under the bearing
        for sx in (-1, 1):
            zs = [-60.0, -46.0, -30.0, -17.2, POOL_Z, -12.4, -10.6, -9.0] if lod != 3 else [-60.0, POOL_Z, -12.4, -9.0]
            if lod == 1:
                zs = [-60.0, -30.0, -17.2, POOL_Z, -12.4, -9.0]
            for za, zc in zip(zs, zs[1:]):
                near = zc > -20
                loft(k.bev if (lod == 0 and near) else k.hard, "Limestone", [leg_ring(za + 1e-3, sy, sx), leg_ring(zc - 1e-3, sy, sx)])
                if lod != 3 and za in (-46.0, -30.0, -17.2):
                    loft(k.hard, "LimestoneCarved", [leg_ring(za - 0.4, sy, sx, -0.02), leg_ring(za - 0.12, sy, sx, -0.02), leg_ring(za + 0.05, sy, sx, 0.0)], cap0=True)
        ya, yb = sorted((sy * 2.30, sy * 4.10))
        wb = k.bev if lod == 0 else k.hard
        # waist block with a carved necking, the two fork limbs grow out of it
        yprism(wb, "LimestoneCarved", [(-2.12, -9.0), (2.12, -9.0), (2.12, -8.72), (1.86, -8.5), (1.86, -7.85), (-1.86, -7.85), (-1.86, -8.5), (-2.12, -8.72)], ya, yb)
        if lod == 0:
            # a turquoise lozenge with a brass stud on the outer face of the waist
            yf = sy * 4.115
            add_facing(k.hard, "TileTurquoise", [(-0.62, yf, -8.42), (0, yf, -8.86), (0.62, yf, -8.42), (0, yf, -7.98)], [(0, 1, 2, 3)], None, want=(0, sy, 0))
            revolve(k.hard, "Brass", [(0.0, 0.1), (0.13, 0.06), (0.16, 0.0)], 8, Matrix.Translation((0, yf, -8.42)) @ (ROT_Y if sy > 0 else Matrix.Rotation(pi / 2, 4, "X")), flip=True)
        tips = {}
        for sx in (-1, 1):
            tips[sx] = P(sx * 3.5, -2.9, sy)
            pts = bez2(P(sx * 0.9, -8.0, sy), P(sx * 1.7, -5.6, sy), tips[sx], 4 if lod == 0 else 2)
            limb(iron, "LimestoneCarved", pts, 0.78, 0.50, sides, flare=0.25 if lod < 2 else 0.0)
            if lod == 0:
                collar(iron, "Brass", tips[sx] - Vector((sx * 0.14, 0, 0.2)), (sx * 0.55, 0, 0.83), 0.56, 0.24, sides)
            # strut to the bearing
            limb(iron, "Iron", [tips[sx] - Vector((sx * 0.25, 0, 0.3)), P(sx * 0.8, -0.5, sy)], 0.25 * fat, 0.20 * fat, sides)
            # main copper stem up to the launder, with one fork
            top_out = P(sx * 6.4, L_ZF - 0.22, sy, 2.95)
            stem = bez3(tips[sx], P(sx * 4.6, 1.0, sy), P(sx * 6.9, 7.0, sy), top_out, segs + 1)
            limb(iron, STEM, stem, 0.33 * fat, 0.20 * fat, sides)
            fk = stem[len(stem) // 2]
            top_in = P(sx * 2.2, L_ZF - 0.22, sy, 2.95)
            limb(iron, STEM, bez3(fk, fk + Vector((sx * 0.3, 0, 2.2)), top_in + Vector((sx * 1.6, 0, -3.2)), top_in, segs), 0.24 * fat, 0.18 * fat, sides)
            if lod == 0:
                collar(iron, "Brass", fk, stem[len(stem) // 2 + 1] - stem[len(stem) // 2 - 1], 0.33, 0.22, sides)
            # cradle straps under the launder
            if lod != 3:
                for xx in (sx * 6.4, sx * 2.2):
                    ya, yb = sorted((sy * 1.84, sy * 3.3))
                    xprism(k.hard, "Brass" if lod == 0 else "Iron", [(ya, L_ZF - 0.24), (yb, L_ZF - 0.24), (yb, L_ZF - 0.09), (ya, L_ZF - 0.09)], xx - 0.12, xx + 0.12)
        # king post and bearing
        limb(iron, "Iron", [P(0, -7.9, sy), P(0, -0.8, sy)], 0.27 * fat, 0.22 * fat, sides)
        xfb = Matrix.Translation((0, sy * FR_Y, 0)) @ ROT_Y
        if lod == 3:
            revolve(k.hard, "Brass", [(0.9, -0.5), (0.9, 0.5)], 6, xfb)
        else:
            revolve(k.hard, "Brass", [(0.46, -0.56), (0.62, -0.56), (0.70, -0.46), (0.98, -0.42), (0.98, 0.42), (0.70, 0.46), (0.62, 0.56), (0.46, 0.56)], 16 if lod == 0 else 8, xfb)
            ya, yb = sorted((sy * (FR_Y - 0.5), sy * (FR_Y + 0.5)))
            yprism(k.bev if lod == 0 else k.hard, "Iron", [(-1.15, -1.12), (1.15, -1.12), (0.95, -0.72), (-0.95, -0.72)], ya, yb)
        # long bough reaching out to carry the basin (beyond the wheel's rim it swings inward)
        b0 = tips[1]
        bough = bez3(b0, P(7.6, -1.6, sy), P(11.6, 5.5, sy), P(11.9, 11.4, sy, 2.4), segs + 2) + [P(12.9, 13.28, sy, 0.72)]
        limb(iron, STEM, bough, 0.33 * fat, 0.20 * fat, sides)
        fk = bough[len(bough) // 2]
        tip2 = P(9.6, L_ZF - 0.22, sy, 2.7)
        limb(iron, STEM, bez2(fk, fk + Vector((-0.6, 0, 3.6)), tip2, segs), 0.22 * fat, 0.18 * fat, sides)
        if lod == 0:
            collar(iron, "Brass", fk, bough[len(bough) // 2 + 1] - bough[len(bough) // 2 - 1], 0.29, 0.2, sides)
        if lod != 3:
            ya, yb = sorted((sy * 1.84, sy * 3.3))
            xprism(k.hard, "Brass" if lod == 0 else "Iron", [(ya, L_ZF - 0.24), (yb, L_ZF - 0.24), (yb, L_ZF - 0.09), (ya, L_ZF - 0.09)], 9.48, 9.72)

        # --- launder
        xs = [L_X0, -3.5, 0.5, 4.5, 8.0, 9.9, 10.5, 11.1, 11.7, L_XJ] if lod == 0 else [L_X0, 0.5, 9.9, 11.0, L_XJ]
        if lod == 3:
            xs = [L_X0, 9.9, L_XJ]
        rings = []
        for x in xs:
            yo, yi = launder_yo(x), launder_yi(x)
            t = L_T
            if lod == 3:
                rings.append([(x, sy * (yo + t), L_ZT), (x, sy * (yo + t), L_ZF - t), (x, sy * (yi - t), L_ZF - t), (x, sy * (yi - t), L_ZT)])
            else:
                rings.append([(x, sy * (yo + t), L_ZT), (x, sy * (yo + t), L_ZF - t), (x, sy * (yi - t), L_ZF - t), (x, sy * (yi - t), L_ZT), (x, sy * yi, L_ZT), (x, sy * yi, L_ZF), (x, sy * yo, L_ZF), (x, sy * yo, L_ZT)])
        loft(k.hard, "Copper", rings, cap0=True, cap1=(lod == 3))
        if lod != 3:
            # end wall at the closed (west) end, rolled brass rim along the outer edge
            x = L_X0
            add_facing(k.hard, "Copper", [(x + L_T, sy * 2.0, L_ZF), (x + L_T, sy * 3.1, L_ZF), (x + L_T, sy * 3.1, L_ZT), (x + L_T, sy * 2.0, L_ZT)], [(0, 1, 2, 3)], None, want=(1, 0, 0))
            add_facing(k.hard, "Copper", [(x, sy * 2.0, L_ZT), (x + L_T, sy * 2.0, L_ZT), (x + L_T, sy * 3.1, L_ZT), (x, sy * 3.1, L_ZT)], [(0, 1, 2, 3)], None, want=(0, 0, 1))
            if lod == 0:
                iron.tube("Brass", [(x, sy * (launder_yo(x) + L_T), L_ZT) for x in xs], 0.06, sides=5)
            # water in the launder
            wx = [L_X0 + L_T] + xs[1:]
            k.sheet.strip("Water", [(x, sy * max(launder_yo(x), launder_yi(x)) if sy > 0 else sy * min(launder_yo(x), launder_yi(x)), FRAME_END[2]) for x in wx],
                          [(x, sy * min(launder_yo(x), launder_yi(x)) if sy > 0 else sy * max(launder_yo(x), launder_yi(x)), FRAME_END[2]) for x in wx], v0=0.0)
            # the buckets tip sideways into the launder: a low curtain under the spouts at the crown
            cx = [-4.8, -2.5, 0.0, 2.5]
            top = lambda x: sqrt(15.5 ** 2 - x * x)
            for xa, xb in zip(cx, cx[1:]):
                k.sheet.strip("WaterFall", [(xa, sy * 1.74, top(xa)), (xa, sy * 2.12, lerp(top(xa), 14.5, 0.55)), (xa, sy * 2.3, 14.5)],
                              [(xb, sy * 1.74, top(xb)), (xb, sy * 2.12, lerp(top(xb), 14.5, 0.55)), (xb, sy * 2.3, 14.5)])

    # --- turning basin: limestone, copper lined, open toward +Y (where the flume leaves)
    ex, ey, ez = FRAME_END
    hi, t = FLUME_W / 2, 0.30
    zf, zt, zu = ez - 0.8, ez + 1.0, ez - 1.15
    x0, x1 = L_XJ, ex + hi + t
    bb = k.bev if lod == 0 else k.hard
    bb.box("LimestoneCarved", ((x0 + x1) / 2, 0, (zu + zf) / 2), (x1 - x0, 2 * (hi + t), zf - zu))
    bb.box("LimestoneCarved", ((x0 + x1) / 2, -(hi + t / 2), (zf + zt) / 2), (x1 - x0, t, zt - zf))
    bb.box("LimestoneCarved", (x1 - t / 2, t / 2, (zf + zt) / 2), (t, 2 * hi + t, zt - zf))
    bb.box("LimestoneCarved", ((x0 + ex - hi) / 2, hi + t / 2, (zf + zt) / 2), (ex - hi - x0, t, zt - zf))
    if lod != 3:
        e = 0.012
        quad(k.hard, "Copper", (x0, -hi + e, zf), (x1 - t, -hi + e, zf), (x1 - t, -hi + e, zt - 0.02), (x0, -hi + e, zt - 0.02), (0, 1, 0))
        quad(k.hard, "Copper", (x1 - t - e, -hi, zf), (x1 - t - e, hi, zf), (x1 - t - e, hi, zt - 0.02), (x1 - t - e, -hi, zt - 0.02), (-1, 0, 0))
        quad(k.hard, "Copper", (x0, hi - e, zf), (ex - hi, hi - e, zf), (ex - hi, hi - e, zt - 0.02), (x0, hi - e, zt - 0.02), (0, -1, 0))
        # tile inlay on the two long outer faces, as on the flume
        quad(k.hard, "TileTurquoise", (x0 + 0.15, -(hi + t + e), ez + 0.18), (x1 - 0.15, -(hi + t + e), ez + 0.18), (x1 - 0.15, -(hi + t + e), ez + 0.62), (x0 + 0.15, -(hi + t + e), ez + 0.62), (0, -1, 0))
        quad(k.hard, "TileTurquoise", (x1 + e, -hi - t + 0.15, ez + 0.18), (x1 + e, hi + t - 0.15, ez + 0.18), (x1 + e, hi + t - 0.15, ez + 0.62), (x1 + e, -hi - t + 0.15, ez + 0.62), (1, 0, 0))
        k.sheet.strip("Water", [(x0, hi, ez), (x1 - t, hi, ez)], [(x0, -hi, ez), (x1 - t, -hi, ez)], v0=L_XJ - L_X0)
        # overflow lip on the east wall and the long veil it throws clear of the wheel
        lipx = x1 + 0.55
        add_facing(k.hard, "CopperPatina", [(x1 - t, -0.5, ez - 0.03), (x1 - t, 0.5, ez - 0.03), (lipx, 0.42, ez - 0.1), (lipx, -0.42, ez - 0.1)], [(0, 1, 2, 3)], None, want=(0, 0, 1))
        add_facing(k.hard, "Copper", [(x1, -0.52, ez - 0.2), (x1, 0.52, ez - 0.2), (lipx, 0.44, ez - 0.14), (lipx, -0.44, ez - 0.14)], [(0, 1, 2, 3)], None, want=(0, 0, -1))
        for sy in (-1, 1):
            add_facing(k.hard, "Copper", [(x1, sy * 0.52, ez - 0.2), (lipx, sy * 0.44, ez - 0.14), (lipx, sy * 0.44, ez + 0.1), (x1, sy * 0.52, ez + 0.22)], [(0, 1, 2, 3)], None, want=(0, sy, 0))
        tmp = Builder()
        fall_sheet(tmp, ez - POOL_Z, 0.85, seed=9, strands=3 if lod == 0 else 2, launch=1.15, drift=0.3, fan=0.03, rows=(16 if lod == 0 else 8))
        _stamp_builder(k.sheet, tmp, Matrix.Translation((lipx, 0, ez - 0.1)) @ Matrix.Rotation(-pi / 2, 4, "Z"))
        # dribbles from the rising buckets on the west side, staggered, down to the pool
        for (x, y, z0, w) in ((15.98, -0.7, -4.4, 0.42), (14.4, 0.3, -8.3, 0.5), (11.8, -0.45, -11.7, 0.36)):
            n = 5 if lod == 0 else 3
            pts = [(x, y, lerp(z0, POOL_Z, i / n)) for i in range(n + 1)]
            ribbon(k.sheet, pts, w * 0.55, w, across=(0, 1, 0), cross=(lod == 0))
    return k.finish(name)


def frame_paint(seed=81):
    base = masonry_paint(seed, ledge_moss_z=-20.0, foot=(POOL_Z - 2.0, -10.5), base=0.90,
                         streaks=[(FRAME_END[0] + 1.0, 0, 13.3, 3.0, 1.0, 1.4)])
    met = metal_paint(seed)

    def fn(co, n, m):
        if m in STONE or m.startswith("Tile"):
            return base(co, n, m)
        c = met(co, n, m)
        if m == "Iron" and co.z < -2.0:
            # spray from the pool: the lower ironwork is darker and greener
            c = mulc(c, (0.78, 0.86, 0.80), clamp01((-2.0 - co.z) / 6.0) * 0.6)
        return c

    return fn


def frame_patina(obj):
    def inside(c, n):
        if not (L_ZF - 0.02 < c.z < L_ZT - 0.02):
            return False
        if c.x > L_XJ:
            return c.z < FRAME_END[2] + 0.25
        yo, yi = launder_yo(c.x), launder_yi(c.x)
        mid = (yo + yi) / 2
        ay = abs(c.y)
        if n.z > 0.5:
            return True
        return abs(n.y) > 0.4 and (n.y * (1 if c.y > 0 else -1)) * (mid - ay) > 0 and yi - 0.02 < ay < yo + 0.02

    swap_material(obj, "Copper", "CopperPatina", inside)
    # the boughs: verdigris where the spray reaches and in patches higher up
    swap_material(obj, "Copper", "CopperPatina", lambda c, n: c.z < L_ZF - 0.3 and (c.z < 0.5 + 2.5 * noise3(c.x * 0.3, c.y, 0.0, 5) or noise3(c.x * 0.5, c.y * 0.5, c.z * 0.5, 23) > 0.66))
    # drips of verdigris down the outside of the launders
    swap_material(obj, "Copper", "CopperPatina", lambda c, n: c.z < L_ZF + 0.5 and noise3(c.x * 0.35, c.y * 0.4, 0.0, 17) > 0.52)


def build_frame():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1"), (3, "SHADOW")):
        obj = make_frame(f"LiftWheelFrame_{suf}", lod)
        if lod == 3:
            single_material(obj, "Iron")
            box_uv(obj)
        else:
            finish_node(obj, frame_paint(), dice_step=(1.3, 2.6)[lod], dice_zmin=-34.0, dice_axes=(0, 1, 2))
            frame_patina(obj)
        out[suf] = obj
    return out


# ------------------------------------------------------------------------------------------------
# Lift pool: the basin the wheel dips into. Origin = centre of the water surface.

POOL_HX, POOL_HY, POOL_CUT = 20.0, 8.0, 3.2
POOL_LIPS = ((-11.5, -1), (2.5, -1), (-4.5, 1), (10.5, 1))  # copper overflow lips (x, side)


def pool_ring(inset, z):
    hx, hy, c = POOL_HX - inset, POOL_HY - inset, POOL_CUT - inset * 0.41
    return [(-hx + c, -hy, z), (hx - c, -hy, z), (hx, -hy + c, z), (hx, hy - c, z), (hx - c, hy, z), (-hx + c, hy, z), (-hx, hy - c, z), (-hx, -hy + c, z)]


def ring_wall(b, mat, rings, sign=1, up=0.0, tint=None):
    """Faces between successive closed rings (each a list of corners in the same order), wound to face
    outward (sign 1) or inward (-1) from the Z axis; `up` biases the test for near-horizontal bands."""
    n = len(rings[0])
    for j in range(n):
        j2 = (j + 1) % n
        mx = (rings[0][j][0] + rings[0][j2][0]) / 2
        my = (rings[0][j][1] + rings[0][j2][1]) / 2
        grid(b, mat, [[r[j], r[j2]] for r in rings], (sign * mx, sign * my, up * 100.0), tint=tint)


def make_pool(name, lod):
    k = Kit(bevel=0.05)
    RIM, TH = 0.55, 0.95
    FLOOR = -3.0
    bb = k.bev if lod == 0 else k.hard
    # outer wall: coping, tile frieze, string course, battered skirt (open underneath: it sits on rock)
    prof = [(-0.10, RIM), (-0.10, RIM - 0.28), (0.0, RIM - 0.36), (0.0, -1.55), (-0.16, -1.62), (-0.16, -1.95), (0.0, -2.05), (-0.5, -7.0)]
    ring_wall(k.hard, "Limestone", [pool_ring(i, z) for i, z in prof], 1)
    # coping top and inner face
    ring_wall(bb, "LimestoneCarved", [pool_ring(-0.10, RIM), pool_ring(TH + 0.08, RIM)], 1, up=1.0)
    ring_wall(bb, "LimestoneCarved", [pool_ring(TH + 0.08, RIM), pool_ring(TH, RIM - 0.12), pool_ring(TH, -0.6)], -1)
    ring_wall(k.hard, "TileTurquoise", [pool_ring(TH, -0.6), pool_ring(TH, FLOOR)], -1)
    # tile band on the outer face (proud of it) and tile floor under the water
    e = 0.02
    for (z0, z1, m) in ((-1.42, -1.25, "TileDeep"), (-1.25, -0.25, "TileTurquoise"), (-0.25, -0.08, "TileDeep")):
        ring_wall(k.hard, m, [pool_ring(-e, z0), pool_ring(-e, z1)], 1)
    if lod == 0:
        # cream lozenges along the long sides
        for sy in (-1, 1):
            for i in range(11):
                x = -15.0 + 3.0 * i
                y = sy * (POOL_HY + 0.035)
                add_facing(k.hard, "TileCream", [(x - 0.42, y, -0.75), (x, y, -1.12), (x + 0.42, y, -0.75), (x, y, -0.38)], [(0, 1, 2, 3)], None, want=(0, sy, 0))
    fl = pool_ring(TH, FLOOR)
    k.hard.add("TileDeep", fl, [tuple(range(8))])
    if lod == 0:
        # a sun inlaid in the floor, seen through the water from the deck above
        for i in range(12):
            a = 2 * pi * i / 12
            r1 = 6.2 if i % 2 == 0 else 4.6
            sq = lambda a_, r: (r * cos(a_) * 1.5, r * sin(a_) * 0.85, FLOOR + 0.01)
            add_facing(k.hard, "TileCream", [sq(a - 0.11, 2.4), sq(a + 0.11, 2.4), sq(a, r1)], [(0, 1, 2)], None, want=(0, 0, 1))
        ring = [(2.4 * cos(2 * pi * i / 16) * 1.5, 2.4 * sin(2 * pi * i / 16) * 0.85, FLOOR + 0.012) for i in range(16)]
        ring2 = [(1.9 * cos(2 * pi * i / 16) * 1.5, 1.9 * sin(2 * pi * i / 16) * 0.85, FLOOR + 0.012) for i in range(16)]
        grid(k.hard, "TileTurquoise", [[a, b] for a, b in zip(ring + ring[:1], ring2 + ring2[:1])], (0, 0, 1))
    # water (UV.v along +X in metres)
    wr = pool_ring(TH - 0.02, 0.0)
    nx = 8 if lod == 0 else 2
    xs = [-POOL_HX + TH + (2 * POOL_HX - 2 * TH) * i / nx for i in range(nx + 1)]

    def half_y(x):
        return min(POOL_HY - TH, (POOL_HX - TH) - abs(x) + (POOL_HY - TH) - (POOL_CUT - TH * 0.41))

    k.sheet.strip("Water", [(x, half_y(x), 0.0) for x in xs], [(x, -half_y(x), 0.0) for x in xs], v0=0.0)
    # copper overflow lips through the rim, a thread of water from each
    for (x, sy) in POOL_LIPS:
        y0, y1 = sy * (POOL_HY - TH - 0.05), sy * (POOL_HY + 0.75)
        w = 0.55
        add_facing(k.hard, "CopperPatina", [(x - w, y0, 0.0), (x + w, y0, 0.0), (x + w * 0.8, y1, -0.1), (x - w * 0.8, y1, -0.1)], [(0, 1, 2, 3)], None, want=(0, 0, 1))
        add_facing(k.hard, "Copper", [(x - w, sy * POOL_HY, -0.12), (x + w, sy * POOL_HY, -0.12), (x + w * 0.8, y1, -0.16), (x - w * 0.8, y1, -0.16)], [(0, 1, 2, 3)], None, want=(0, 0, -1))
        for sx in (-1, 1):
            add_facing(k.hard, "Copper", [(x + sx * w, y0, 0.0), (x + sx * w * 0.8, y1, -0.1), (x + sx * w * 0.8, y1, 0.16), (x + sx * w, y0, 0.3)], [(0, 1, 2, 3)], None, want=(sx, 0, 0))
            add_facing(k.hard, "CopperPatina", [(x + sx * (w - 0.02), y0, 0.0), (x + sx * (w * 0.8 - 0.02), y1, -0.1), (x + sx * (w * 0.8 - 0.02), y1, 0.16), (x + sx * (w - 0.02), y0, 0.3)], [(0, 1, 2, 3)], None, want=(-sx, 0, 0))
            # the notch cheeks in the coping
            bb.box("LimestoneCarved", (x + sx * (w + 0.14), sy * (POOL_HY - TH / 2 + 0.02), RIM + 0.06), (0.28, TH + 0.3, 0.3))
        k.sheet.strip("Water", [(x - w + 0.03, y0, 0.0), (x - w * 0.8 + 0.03, y1, -0.08)], [(x + w - 0.03, y0, 0.0), (x + w * 0.8 - 0.03, y1, -0.08)]) if sy < 0 else k.sheet.strip("Water", [(x + w - 0.03, y0, 0.0), (x + w * 0.8 - 0.03, y1, -0.08)], [(x - w + 0.03, y0, 0.0), (x - w * 0.8 + 0.03, y1, -0.08)])
        tmp = Builder()
        fall_sheet(tmp, 6.6, 0.9, seed=int(x * 3) % 11, strands=2 if lod == 0 else 1, launch=0.5, drift=0.15, rows=6 if lod == 0 else 3, end_spread=0.25)
        _stamp_builder(k.sheet, tmp, Matrix.Translation((x, y1, -0.09)) @ Matrix.Rotation(0.0 if sy > 0 else pi, 4, "Z"))
    # cascade step at the east end: a weir in the rim, a lower apron basin, and its fall
    WX, WW = POOL_HX, 3.3
    ax1 = WX + 3.4
    zs = -2.3
    apr = [(WX - 0.2, -WW - 0.9), (ax1 - 1.2, -WW - 0.9), (ax1, -WW + 0.4), (ax1, WW - 0.4), (ax1 - 1.2, WW + 0.9), (WX - 0.2, WW + 0.9)]
    zprism(bb, "LimestoneCarved", apr, zs - 0.75, zs + 0.38, caps=True)
    apr_in = [(WX + 0.0, -WW - 0.45), (ax1 - 1.35, -WW - 0.45), (ax1 - 0.42, -WW + 0.55), (ax1 - 0.42, WW - 0.55), (ax1 - 1.35, WW + 0.45), (WX + 0.0, WW + 0.45)]
    k.hard.add("TileDeep", [(x, y, zs + 0.392) for x, y in apr_in], [tuple(range(6))])
    # brackets (forked) under the apron
    sides = 6 if lod == 0 else 4
    for sy in (-1, 1):
        root = Vector((WX - 0.2, sy * 2.2, -6.2))
        fork = Vector((WX + 0.75, sy * 2.2, -4.5))
        limb(k.round, "LimestoneCarved", [root, fork], 0.34, 0.26, sides, flare=0.4)
        limb(k.round, "LimestoneCarved", bez2(fork, fork + Vector((0.7, 0, 0.9)), Vector((ax1 - 0.7, sy * 1.6, zs - 0.72)), 3), 0.22, 0.15, sides)
        limb(k.round, "LimestoneCarved", bez2(fork, fork + Vector((0.2, sy * 0.5, 0.9)), Vector((WX + 1.0, sy * 3.6, zs - 0.72)), 3), 0.2, 0.14, sides)
        if lod == 0:
            collar(k.round, "Brass", fork - Vector((0.1, 0, 0.18)), fork - root, 0.31, 0.18, sides)
    # weir: copper sill let into the rim, water sheeting over it
    add_facing(k.hard, "Copper", [(WX - TH - 0.06, -WW, 0.0), (WX - TH - 0.06, WW, 0.0), (WX + 0.22, WW, -0.06), (WX + 0.22, -WW, -0.06)], [(0, 1, 2, 3)], None, want=(0, 0, 1))
    add_facing(k.hard, "Copper", [(WX + 0.22, -WW, -0.06), (WX + 0.22, WW, -0.06), (WX + 0.22, WW, -0.3), (WX + 0.22, -WW, -0.3)], [(0, 1, 2, 3)], None, want=(1, 0, 0))
    for sy in (-1, 1):
        bb.box("LimestoneCarved", (WX - TH / 2 + 0.05, sy * (WW + 0.22), RIM + 0.1), (TH + 0.5, 0.44, 0.42))
    k.sheet.strip("Water", [(WX - TH - 0.06, WW - 0.04, 0.012), (WX + 0.2, WW - 0.04, -0.045)], [(WX - TH - 0.06, -WW + 0.04, 0.012), (WX + 0.2, -WW + 0.04, -0.045)], v0=2 * POOL_HX - TH)
    tmp = Builder()
    fall_sheet(tmp, 2.25, 2 * WW - 0.1, seed=4, strands=1, launch=0.55, drift=0.0, fan=0.0, rows=4, end_spread=0.0)
    _stamp_builder(k.sheet, tmp, Matrix.Translation((WX + 0.22, 0, -0.05)) @ Matrix.Rotation(-pi / 2, 4, "Z"))
    k.sheet.strip("Water", [(WX + 0.02, WW + 0.42, zs + 0.3), (ax1 - 0.44, WW - 0.5, zs + 0.3)], [(WX + 0.02, -WW - 0.42, zs + 0.3), (ax1 - 0.44, -WW + 0.5, zs + 0.3)])
    add_facing(k.hard, "Copper", [(ax1 - 0.44, -1.7, zs + 0.3), (ax1 - 0.44, 1.7, zs + 0.3), (ax1 + 0.3, 1.5, zs + 0.22), (ax1 + 0.3, -1.5, zs + 0.22)], [(0, 1, 2, 3)], None, want=(0, 0, 1))
    add_facing(k.hard, "Copper", [(ax1 - 0.02, -1.72, zs + 0.2), (ax1 - 0.02, 1.72, zs + 0.2), (ax1 + 0.3, 1.52, zs + 0.18), (ax1 + 0.3, -1.52, zs + 0.18)], [(0, 1, 2, 3)], None, want=(0, 0, -1))
    tmp = Builder()
    fall_sheet(tmp, 7.0, 2.9, seed=6, strands=3 if lod == 0 else 2, launch=0.6, drift=0.2, rows=8 if lod == 0 else 4)
    _stamp_builder(k.sheet, tmp, Matrix.Translation((ax1 + 0.3, 0, zs + 0.22)) @ Matrix.Rotation(-pi / 2, 4, "Z"))
    return k.finish(name)


def build_pool():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1")):
        o = make_pool(f"LiftPool_{suf}", lod)
        st = [(x, sy, -0.1, 6.5, 1.0, 1.5) for x, sy in POOL_LIPS]
        finish_node(o, masonry_paint(91, streaks=st, ledge_moss_z=-1.0, base=0.90, foot=(-9.0, -3.0), grime_under=[(-1.95, 1.4)]),
                    dice_step=(2.2, None)[lod], dice_zmin=-8.0, dice_axes=(0, 2), extra=[(0, x + d) for x, _ in POOL_LIPS for d in (-0.7, 0.7)])
        swap_material(o, "Copper", "CopperPatina", lambda c, n: noise3(c.x * 0.6, c.y * 0.6, c.z, 3) > 0.42)
        out[suf] = o
    return out


# ------------------------------------------------------------------------------------------------
# Leaks: wall-mounted. Origin on the face plane, +Y outward, z = 0 at the top of the leak.

ATLAS = {"cluster": (0.0, 0.5, 0.5, 1.0), "new": (0.5, 0.5, 1.0, 1.0), "vine": (0.0, 0.0, 0.5, 0.5), "spray": (0.5, 0.0, 1.0, 0.5)}


def stain(b, mat, path, widths, y=0.016, seed=0, tint=None, yoff=lambda z: 0.0):
    """A ragged patch lying on the wall along `path` [(x, z)] (top first) with half-widths `widths`."""
    n = len(path)
    L, Rr = [], []
    for i, ((x, z), w) in enumerate(zip(path, widths)):
        jl = 0.25 * w * noise3(i * 1.7, seed, 0.3, 31)
        jr = 0.25 * w * noise3(i * 1.3, seed, 4.1, 32)
        L.append((x - w - jl, y + yoff(z), z))
        Rr.append((x + w + jr, y + yoff(z), z))
    grid(b, mat, [[l, ((l[0] + r[0]) / 2, l[1], l[2]), r] for l, r in zip(L, Rr)], (0, 1, 0), tint=tint)


def foliage_clump(b, centre, size, seed, mat="FoliageJade", seg=7, rings=4):
    """A lumpy half-buried mass of leaf (the opaque body the cards sit on)."""
    cx, cy, cz = centre
    sx, sy, sz = size
    rows = []
    for i in range(rings + 1):
        ph = pi * i / rings
        row = []
        for j in range(seg + 1):
            th = 2 * pi * (j % seg) / seg
            d = Vector((sin(ph) * cos(th), sin(ph) * sin(th), cos(ph)))
            r = 1.0 + 0.38 * noise3(d.x * 1.7 + seed, d.y * 1.7, d.z * 1.7, 41)
            row.append((cx + d.x * sx * r, max(cy - 0.1, cy + d.y * sy * r), cz + d.z * sz * r))
        rows.append(row)
    # a closed lump: decide the winding on the quad that faces most squarely out of the wall
    verts = [p for row in rows for p in row]
    w = seg + 1
    faces = [(i * w + j, i * w + j + 1, (i + 1) * w + j + 1, (i + 1) * w + j) for i in range(rings) for j in range(seg)]
    best, flip = -1.0, False
    for f in faces:
        nn = _newell([Vector(verts[i]) for i in f])
        if nn.length > 1e-9 and abs(nn.normalized().y) > best:
            c = sum((Vector(verts[i]) for i in f), Vector()) / 4
            if (c.y - cy) > 0.05:
                best, flip = abs(nn.normalized().y), nn.y < 0
    if flip:
        faces = [tuple(reversed(f)) for f in faces]
    b.add(mat, verts, faces)


def make_leak(name, variant):
    k = Kit()
    rnd = __import__("random").Random(101 + variant)
    if variant == 0:
        W, H = 4.0, 9.0
        src = (0.5, -0.45)
        path = [(0.5, -0.45), (0.42, -1.6), (0.15, -3.0), (-0.1, -4.6), (-0.35, -6.4), (-0.3, -8.2), (-0.38, -9.0)]
        wid = [0.16, 0.42, 0.62, 0.8, 0.95, 0.7, 0.3]
        clumps = [((0.9, 0.1, -0.5), (0.85, 0.5, 0.55), "FoliageJade"), ((-0.55, 0.1, -2.7), (0.7, 0.42, 0.5), "FoliageJade"), ((0.75, 0.08, -4.9), (0.55, 0.35, 0.42), "FoliageLight")]
    else:
        W, H = 6.0, 14.0
        src = (-1.2, -0.6)
        path = [(-1.2, -0.6), (-1.05, -2.2), (-0.6, -4.2), (-0.1, -6.2), (0.3, -7.9), (0.5, -9.2), (0.85, -10.8), (0.7, -12.8), (0.8, -14.0)]
        wid = [0.2, 0.55, 0.85, 1.15, 1.3, 1.35, 1.2, 0.8, 0.35]
        clumps = [((-1.9, 0.12, -0.9), (1.1, 0.6, 0.7), "FoliageJade"), ((-0.2, 0.1, -0.2), (0.6, 0.4, 0.45), "FoliageLight"), ((1.3, 0.12, -4.4), (0.95, 0.55, 0.65), "FoliageJade"),
                  ((-1.6, 0.1, -7.3), (0.8, 0.45, 0.55), "FoliageJade"), ((1.9, 0.08, -9.6), (0.6, 0.36, 0.45), "FoliageLight"), ((2.3, 0.1, -1.6), (0.5, 0.32, 0.4), "FoliageJade")]
    # B is made to hang from the beam (z = 10.9) down over a pier: from 8.6 m down its stain, water
    # and leaf stand out to the pier face (0.12 m proud of the wall, battering 0.026 per metre)
    yoff = (lambda z: 0.0) if variant == 0 else (lambda z: 0.0 if z > -8.6 else 0.13 + 0.026 * (-z - 8.9))
    clumps = [((c[0], c[1] + yoff(c[2]), c[2]), sz_, m_) for (c, sz_, m_) in clumps]
    # the cause: a sprung copper joint, a short broken spout
    sx_, sz_ = src
    revolve(k.round, "CopperPatina", [(0.13, 0.0), (0.13, 0.38), (0.17, 0.40), (0.17, 0.5), (0.11, 0.5)], 8, Matrix.Translation((sx_, 0.0, sz_)) @ ROT_Y)
    revolve(k.round, "Copper", [(0.34, 0.0), (0.34, 0.035), (0.2, 0.06)], 8, Matrix.Translation((sx_, 0.0, sz_)) @ ROT_Y)
    # damp: a broad moss patch, a narrower verdigris run inside it
    # damp growth in overlapping ragged patches rather than one band
    fine_path, fine_w = [], []
    for i in range(len(path) - 1):
        for t in (0.0, 0.34, 0.67):
            fine_path.append((lerp(path[i][0], path[i + 1][0], t), lerp(path[i][1], path[i + 1][1], t)))
            fine_w.append(lerp(wid[i], wid[i + 1], t))
    fine_path.append(path[-1])
    fine_w.append(wid[-1])
    n = len(fine_path)
    step = 5
    for pi_, i0 in enumerate(range(0, n - 3, step - 1)):
        seg_p = fine_path[i0 : i0 + step + 2]
        seg_w = fine_w[i0 : i0 + step + 2]
        m_ = len(seg_p)
        side = 0.22 * (1 if pi_ % 2 else -1) * (0.6 + 0.8 * rnd.random())
        pp = [(x + side * sin(pi * j / (m_ - 1)), z) for j, (x, z) in enumerate(seg_p)]
        ww = [max(0.05, w * (0.42 + 0.3 * rnd.random()) * sin(pi * (j + 0.35) / (m_ - 0.3)) ** 0.7) for j, w in enumerate(seg_w)]
        dk = 0.40 + 0.16 * rnd.random()
        stain(k.hard, "Moss", pp, ww, y=0.014 + 0.004 * (pi_ % 3), seed=variant * 7 + pi_, tint=(dk, dk * 1.06, dk * 0.95), yoff=yoff)
    stain(k.hard, "CopperPatina", [(x + 0.05, z) for x, z in fine_path[: n * 2 // 3]], [max(0.04, w * 0.2 * sin(pi * (j + 0.4) / (n * 2 // 3))) for j, w in enumerate(fine_w[: n * 2 // 3])], y=0.03, seed=variant + 5, tint=(0.55, 0.64, 0.6), yoff=yoff)
    # the dribble: out of the spout, down the wall, off the bottom
    pts = [(sx_, 0.5, sz_ + 0.02), (sx_, 0.56, sz_ - 0.25), (sx_ - 0.02, 0.2, sz_ - 0.9)] + [(x + 0.04, 0.045 + yoff(z), z) for x, z in path[2:]]
    pts += [(pts[-1][0], 0.3, pts[-1][2] - 1.6)]
    ribbon(k.sheet, pts, 0.10, 0.22 if variant == 0 else 0.3, across=(1, 0, 0))
    # leaf: opaque clumps, then cards
    for ci, (c, s, m) in enumerate(clumps):
        foliage_clump(k.round, c, s, seed=variant * 10 + ci, mat=m, seg=8, rings=4)
        # cards radiating from the clump
        n = 5 if s[0] > 0.7 else 3
        for j in range(n):
            a = 2 * pi * (j + 0.3 * rnd.random()) / n
            off = Vector((cos(a) * s[0] * 0.95, s[1] * (0.5 + 0.3 * rnd.random()), sin(a) * s[2] * 0.85))
            nrm = Vector((cos(a) * 0.55, 1.0, sin(a) * 0.35))
            kind = "new" if (m == "FoliageLight" or j % 3 == 2) else "cluster"
            sz = (1.15 + 0.5 * rnd.random()) * (0.75 + 0.5 * s[0])
            k.sheet.card("LeafCard", tuple(Vector(c) + off), (sz, sz), normal=tuple(nrm), roll=rnd.uniform(-0.5, 0.5), uv_rect=ATLAS[kind])
        # hanging vines under it (stem at the top of the card)
        for j in range(2 if s[0] > 0.7 else 1):
            ln = (1.6 + 1.5 * rnd.random()) * (1.0 if variant == 0 else 1.25)
            x = c[0] + (j - 0.5) * s[0] * 0.9 + 0.2 * rnd.uniform(-1, 1)
            k.sheet.card("LeafCard", (x, c[1] + 0.06 + 0.2 * rnd.random(), c[2] - s[2] * 0.5 - ln / 2), (ln * 0.5, ln), normal=(0.25 * rnd.uniform(-1, 1), 1, 0.0), uv_rect=ATLAS["vine"])
        # one spray of fern / blossom standing out from the wall
        if ci % 2 == 0:
            k.sheet.card("LeafCard", (c[0] - 0.3, c[1] + 0.45, c[2] + s[2] * 0.6), (1.5, 1.5), normal=(0.2, 0.35, 1.0), roll=rnd.uniform(0, 3.1), uv_rect=ATLAS["spray"])
            k.sheet.card("LeafCard", (c[0] + 0.25, c[1] + 0.4, c[2] + 0.1), (1.3, 1.3), normal=(1.0, 0.5, 0.1), roll=0.0, uv_rect=ATLAS["spray"])
    out = Kit()
    stamp(out, k, Matrix.Translation((0, HY - FACE_NOMINAL, 0)))
    return out.finish(name, bevel=False)


def build_leaks():
    out = {}
    for i, nm in enumerate(("AqLeak_A_LOD0", "AqLeak_B_LOD0")):
        o = make_leak(nm, i)
        box_uv(o)

        def fn(co, n, m, i=i):
            if m in ("FoliageJade", "FoliageLight"):
                kk = 0.78 + 0.3 * clamp01(0.5 + 0.5 * n.z) * (0.8 + 0.4 * noise3(co.x, co.y, co.z, 7 + i))
                return (kk, kk, kk)
            if m == "Moss":
                kk = 0.8 + 0.35 * noise3(co.x * 0.8, 0.0, co.z * 0.5, 9 + i)
                return (kk, kk, kk * 0.95)
            return (1, 1, 1)

        paint(o, fn)
        out[nm] = o
    return out


# ------------------------------------------------------------------------------------------------
# Rock feet: what the piers stand on. Origin at the top centre; open underneath.

ROCKS = {
    "RockFoot_A": dict(seed=3, rx=6.6, ry=7.8, height=36.0, spread=0.17, lean=(0.03, -0.02), dip=(0.07, -0.03)),
    "RockFoot_B": dict(seed=17, rx=8.6, ry=7.2, height=44.0, spread=0.13, lean=(-0.04, 0.03), dip=(-0.05, 0.06)),
    "RockFoot_C": dict(seed=29, rx=6.2, ry=6.9, height=31.0, spread=0.20, lean=(0.02, 0.04), dip=(0.03, 0.08)),
}


def make_rock(name, cfg, lod):
    """Stacked masses of rock, each with its own angular plan (so the joints between them are ledges
    and overhangs), each split into a few thin beds; the whole dips."""
    b = Builder()
    rnd = __import__("random").Random(cfg["seed"])
    seed = cfg["seed"]
    N = 40 if lod == 0 else 14
    H = cfg["height"]
    # masses and their beds (the same masses at every level of detail)
    masses = []
    z = 0.0
    while z > -H + 1.0:
        th = rnd.choice((3.0, 4.2, 5.5, 7.5, 9.5))
        zb = max(-H, z - th)
        if zb + H < 2.0:
            zb = -H
        K = rnd.choice((5, 6, 7))
        rot = rnd.uniform(0, 2 * pi)
        corners = []
        for kk in range(K):
            top_mass = len(masses) == 0
            rho = rnd.uniform(0.96, 1.12) if top_mass else rnd.uniform(0.84, 1.24) * (1.0 + 0.007 * -z)
            corners.append((rot + 2 * pi * (kk + rnd.uniform(-0.28, 0.28)) / K, rho))
        nb = max(1, int(round((z - zb) / rnd.choice((1.5, 2.2, 3.0)))))
        cuts = sorted([z - (z - zb) * (i + rnd.uniform(-0.25, 0.25)) / nb for i in range(1, nb)], reverse=True)
        beds = [z] + cuts + [zb]
        offs = [rnd.uniform(-0.035, 0.035) for _ in range(nb)]
        masses.append(dict(corners=corners, beds=beds, offs=offs, batter=rnd.uniform(-0.05, 0.09)))
        z = zb
    strata = []  # (z top, z bottom, mass index, bed offset)
    for mi, m in enumerate(masses):
        if lod == 0:
            for i in range(len(m["beds"]) - 1):
                strata.append((m["beds"][i], m["beds"][i + 1], mi, m["offs"][i]))
        else:
            strata.append((m["beds"][0], m["beds"][-1], mi, 0.0))
    zs = [st[0] for st in strata] + [strata[-1][1]]

    def chord(th, corners):
        K = len(corners)
        best = None
        for kk in range(K):
            a0, r0 = corners[kk]
            a1, r1 = corners[(kk + 1) % K]
            if kk == K - 1:
                a1 += 2 * pi
            t = (th - a0) % (2 * pi)
            span = (a1 - a0) % (2 * pi)
            if t <= span + 1e-9:
                ax, ay = r0 * cos(a0), r0 * sin(a0)
                ex, ey = r1 * cos(a1) - ax, r1 * sin(a1) - ay
                dx, dy = cos(th), sin(th)
                den = dx * ey - dy * ex
                if abs(den) > 1e-9:
                    best = (ax * ey - ay * ex) / den
                break
        return best if best and best > 0 else 1.0

    def pt(th, st, z, k=1.0):
        zt, zb, mi, off = st
        m = masses[mi]
        d = -z
        base = 1.0 + cfg["spread"] * (d / 10.0) ** 0.85
        fine = 0.03 * noise3(th * 5.0, z * 0.25, 1.0, seed + 2)
        r = base * chord(th, m["corners"]) * (1.0 + off + fine + m["batter"] * (zt - z) / max(1.0, zt - zb) * 0.6) * k
        return (cfg["rx"] * r * cos(th) + cfg["lean"][0] * d, cfg["ry"] * r * sin(th) + cfg["lean"][1] * d, z)

    ths = [2 * pi * j / N for j in range(N)]
    prev_bot = None
    for li, st in enumerate(strata):
        zt, zb = st[0], st[1]
        top = [pt(th, st, zt) for th in ths]
        if li == 0:
            # an uneven standing: two sectors of the rim sit lower than the middle
            for j, th in enumerate(ths):
                s_ = noise3(th * 1.2, seed, 2.0, 8)
                drop = 0.0 if s_ < 0.5 else (0.7 if s_ < 0.68 else 1.5)
                top[j] = (top[j][0], top[j][1], top[j][2] - drop)
        bot = [pt(th, st, zb) for th in ths]
        if lod == 0 and zt - zb > 2.6:
            zm = (zt + zb) / 2
            mid = [pt(th, st, zm, 1.0 + 0.025 * noise3(th * 2.0, li, 5.0, seed + 3)) for th in ths]
            loft(b, "Rock", [top, mid, bot])
        else:
            loft(b, "Rock", [top, bot])
        if prev_bot is None:
            inner = [(x * 0.5, y * 0.5, 0.0) for (x, y, z_) in top]
            loft(b, "Rock", [inner, top])
            b.add("Rock", inner, [tuple(range(N))])
        else:
            for j in range(N):
                j2 = (j + 1) % N
                a0, a1, c0, c1 = prev_bot[j], prev_bot[j2], top[j], top[j2]
                wide = (hypot(c0[0], c0[1]) + hypot(c1[0], c1[1]) - hypot(a0[0], a0[1]) - hypot(a1[0], a1[1])) / 2
                if abs(wide) < 1e-4:
                    continue
                m_ = "Moss" if (wide > 0.45 and noise3(ths[j] * 1.5, li * 2.0, 0.0, seed + 6) > 0.34) else "Rock"
                add_facing(b, m_, [a0, a1, c1, c0], [(0, 1, 2, 3)], None, want=(0, 0, 1 if wide > 0 else -1))
        prev_bot = bot
    o = b.build(name, smooth_angle=20.0, merge=0.0005)
    # the beds dip: shear the whole mass, fading out at the standing so the top stays level
    dx, dy = cfg["dip"]
    for v in o.data.vertices:
        v.co.z += (dx * v.co.x + dy * v.co.y) * smoothstep(0.5, 7.0, -v.co.z)
    return o, zs


def rock_paint(seed, zs):
    def fn(co, n, m):
        if m == "Moss":
            kk = 0.78 + 0.3 * noise3(co.x * 0.3, co.y * 0.3, co.z * 0.3, seed)
            return (kk, kk, kk)
        li = sum(1 for z in zs if co.z < z)
        bed = 0.80 + 0.2 * noise3(li * 5.3, 0.0, 0.0, seed + 1)
        big = fbm(co.x * 0.06, co.y * 0.06, co.z * 0.05, 3, seed + 2)
        kk = bed * (0.9 + 0.18 * big)
        c = (kk, kk * 0.985, kk * 0.955)
        if n.z > 0.5:
            c = (min(1, c[0] + 0.07), min(1, c[1] + 0.07), min(1, c[2] + 0.06))
        elif n.z < -0.3:
            c = mulc(c, (0.72, 0.70, 0.68), 0.8)
        # seep lines running down from some ledges, and it all darkens toward the gorge
        seep = clamp01((noise3(co.x * 0.22, co.y * 0.22, 0.0, seed + 4) - 0.58) * 6.0)
        c = mulc(c, WET, 0.55 * seep)
        c = mulc(c, (0.80, 0.82, 0.86), clamp01((-co.z - 8.0) / 34.0) * 0.7)
        return c

    return fn


def build_rocks():
    out = {}
    for nm, cfg in ROCKS.items():
        for lod in (0, 1):
            o, zs = make_rock(f"{nm}_LOD{lod}", cfg, lod)
            box_uv(o)
            paint(o, rock_paint(cfg["seed"], zs))
            out[f"{nm}_LOD{lod}"] = o
    return out


# ------------------------------------------------------------------------------------------------
# End closure (an extra, not in the brief): where a run of bays stops at a free pier or meets a tower,
# the bay's plain joint would show the open channel. This block stands on the outer half of that pier
# and completes the copper cap. Origin on the joint, at the deck datum; it extends toward -X.

END_LEN = 1.8


def make_end(name, lod):
    k = Kit(bevel=0.035)
    x0 = -END_LEN
    bb = k.bev if lod == 0 else k.hard
    # the pilaster carried round the end, solid across the channel
    zprism(k.hard, "Limestone", [(x0, -HY), (0.0, -HY), (0.0, HY), (x0, HY)], 2.85, Z_CORN0, caps=False)
    quad(k.hard, "Limestone", (x0, -HY, Z_CORN0), (x0, HY, Z_CORN0), (x0, HY, PARAPET), (x0, -HY, PARAPET), (-1, 0, 0), nu=2, nv=2)
    quad(k.hard, "LimestoneCarved", (x0, -1.5, PARAPET), (0.0, -1.5, PARAPET), (0.0, 1.5, PARAPET), (x0, 1.5, PARAPET), (0, 0, 1))
    top_run(k, x0, 0.0, lod, attic=(False, True))
    # the string mouldings return across the end face
    prof = [(x0, Z_CORN0), (x0 - 0.07, Z_CORN0), (x0 - 0.07, 11.56), (x0 - 0.32, 11.76), (x0 - 0.32, Z_CORN1), (x0, Z_CORN1)]
    yprism(k.hard, "LimestoneCarved", prof, -2.62, 2.62, skip=(5,))
    yprism(bb, "LimestoneCarved", [(x0 - 0.24, Z_COPE), (x0 + 0.02, Z_COPE), (x0 + 0.02, PARAPET), (x0 - 0.24, PARAPET)], -2.54, 2.54)
    e = 0.03
    for (za, zb, m, hy) in ((Z_TILE0, Z_TILE0 + 0.14, "TileDeep", 2.3), (Z_TILE0 + 0.14, Z_TILE1 - 0.14, "TileTurquoise", 2.3), (Z_TILE1 - 0.14, Z_TILE1, "TileDeep", 2.3)):
        quad(k.hard, m, (x0 - e, -hy, za), (x0 - e, hy, za), (x0 - e, hy, zb), (x0 - e, -hy, zb), (-1, 0, 0))
    # a blind lancet with the sun in its head
    if lod <= 1:
        na = 6 if lod == 0 else 3
        hw, zs, za = 1.15, 7.6, 9.9
        pts = [(x0 - e, -hw, 3.6), (x0 - e, hw, 3.6)] + [(x0 - e, hw * cos(pi / 2 * i / na), zs + (za - zs) * sin(pi / 2 * i / na) ** 0.8) for i in range(na + 1)]
        pts += [(x0 - e, -hw * cos(pi / 2 * i / na), zs + (za - zs) * sin(pi / 2 * i / na) ** 0.8) for i in range(na - 1, -1, -1)]
        add_facing(k.hard, "TileDeep", pts, [tuple(range(len(pts)))], None, want=(-1, 0, 0))
        inner = [(p[0] - 0.012, p[1] * 0.8, 3.85 + (p[2] - 3.6) * 0.93) for p in pts]
        add_facing(k.hard, "TileTurquoise", inner, [tuple(range(len(inner)))], None, want=(-1, 0, 0))
        for sy in (-1, 1):
            side = [(x0 - 0.05, sy * (hw + 0.1), z) for z in (3.45, zs)] + [(x0 - 0.05, sy * (hw + 0.1) * cos(pi / 2 * i / na), zs + (za + 0.12 - zs) * sin(pi / 2 * i / na) ** 0.8) for i in range(1, na + 1)]
            limb(k.round, "LimestoneCarved", side, 0.13, 0.11, 6 if lod == 0 else 4, caps=False)
        yprism(bb, "LimestoneCarved", [(x0 - 0.22, 3.3), (x0 + 0.02, 3.3), (x0 + 0.02, 3.52), (x0 - 0.16, 3.52)], -1.45, 1.45)
        rosette(k, Matrix.Translation((x0 - 0.03, 0, 7.55)) @ Matrix.Rotation(-pi / 2, 4, "Z") @ face_y(-1, 0.0, 0.0, 0.0), 0.86, lod=max(1, lod), base="LimestoneCarved", depth=0.7, rays=8)
    return k.finish(name)


def build_end():
    out = {}
    for lod, suf in ((0, "LOD0"), (1, "LOD1")):
        o = make_end(f"AqEnd_{suf}", lod)
        finish_node(o, masonry_paint(57, grime_under=[(Z_CORN0, 1.6)], base=0.90, streaks=[(-0.4, 0, 11.3, 6.0, 0.5, 0.9)]), dice_step=(1.2, None)[lod], dice_axes=(1, 2))
        swap_material(o, "Copper", "CopperPatina", lambda c, n: c.z < 12.4 and noise3(c.x, c.y * 0.5, c.z, 6) > 0.45)
        out[suf] = o
    return out


# === END ===

# ------------------------------------------------------------------------------------------------
# Preview staging (for the artist to look at the work; nothing here ships)

SCRATCH = Path("/private/tmp/claude-501/s/495407340290/scratchpad/crossing")


def setup_light(sun_strength=6.5):
    """Warm low sun from ahead-left over a graded sky, with shadows: good enough to judge form."""
    sc = bpy.context.scene
    setup_preview(sun_strength=sun_strength)
    w = sc.world
    nt = w.node_tree
    bg = next(n for n in nt.nodes if n.type == "BACKGROUND")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    mp = nt.nodes.new("ShaderNodeMapRange")
    mp.inputs[1].default_value = -1.0
    mp.inputs[2].default_value = 1.0
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs[2], mp.inputs[0])
    nt.links.new(mp.outputs[0], ramp.inputs[0])
    cr = ramp.color_ramp
    cr.elements[0].position = 0.0
    cr.elements[0].color = (0.30, 0.27, 0.22, 1)
    cr.elements[1].position = 1.0
    cr.elements[1].color = (0.16, 0.36, 0.72, 1)
    for pos, colr in ((0.47, (0.42, 0.40, 0.34, 1)), (0.505, (0.80, 0.82, 0.80, 1)), (0.60, (0.42, 0.62, 0.86, 1))):
        e = cr.elements.new(pos)
        e.color = colr
    nt.links.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 0.85
    sun = bpy.data.objects["PreviewSun"].data
    sun.angle = radians(1.5)
    ee = sc.eevee
    for attr, val in (("use_shadows", True), ("use_raytracing", True), ("taa_render_samples", 32), ("shadow_ray_count", 2), ("shadow_step_count", 8)):
        try:
            setattr(ee, attr, val)
        except Exception:
            pass
    try:
        ee.ray_tracing_options.trace_max_roughness = 0.5
    except Exception:
        pass
    sc.view_settings.look = "AgX - Medium High Contrast" if False else sc.view_settings.look


def _stage_collection():
    c = bpy.data.collections.get("Stage")
    if c is None:
        c = bpy.data.collections.new("Stage")
        bpy.context.scene.collection.children.link(c)
    return c


def clear_stage():
    c = _stage_collection()
    for o in list(c.objects):
        bpy.data.objects.remove(o, do_unlink=True)


def place(obj, loc=(0, 0, 0), rot_z=0.0, xf=None):
    c = bpy.data.objects.new(obj.name + "_i", obj.data)
    c.matrix_world = xf if xf is not None else Matrix.Translation(loc) @ Matrix.Rotation(rot_z, 4, "Z")
    _stage_collection().objects.link(c)
    return c


def stage_box(name, material, centre, size, rot_z=0.0, tint=(1, 1, 1)):
    b = Builder()
    b.box(material, (0, 0, 0), size)
    o = b.build(name, smooth_angle=None, merge=0)
    paint(o, lambda co, n, m: tint)
    bpy.context.scene.collection.objects.unlink(o)
    _stage_collection().objects.link(o)
    o.matrix_world = Matrix.Translation(centre) @ Matrix.Rotation(rot_z, 4, "Z")
    return o


def hide_nodes(nodes, hidden=True):
    for o in nodes.values():
        o.hide_render = hidden


def render_backfaces(path, cam_pos, look_at, fov=60.0, size=(1280, 720)):
    """Debug still: front faces grey, back faces magenta (inverted normals / missing faces)."""
    sc = bpy.context.scene
    m = bpy.data.materials.get("__bf")
    if m is None:
        m = bpy.data.materials.new("__bf")
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        mix = nt.nodes.new("ShaderNodeMixShader")
        d = nt.nodes.new("ShaderNodeBsdfDiffuse")
        d.inputs[0].default_value = (0.6, 0.6, 0.6, 1)
        e = nt.nodes.new("ShaderNodeEmission")
        e.inputs[0].default_value = (1, 0, 1, 1)
        e.inputs[1].default_value = 3.0
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(geo.outputs["Backfacing"], mix.inputs[0])
        nt.links.new(d.outputs[0], mix.inputs[1])
        nt.links.new(e.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs[0])
        m.use_backface_culling = False
    two_sided = {"LeafCard", "Water", "WaterFall", "CoralFabric", "Glass"}
    saved = {}
    for me in bpy.data.meshes:
        saved[me.name] = list(me.materials)
        for i, mm in enumerate(me.materials):
            if mm is not None and mm.name not in two_sided:
                me.materials[i] = m
    render(path, cam_pos, look_at, fov, size)
    for me in bpy.data.meshes:
        for i, mm in enumerate(saved[me.name]):
            me.materials[i] = mm


def hfov(deg, size=(1280, 720)):
    """common.render takes a vertical FOV; the game's camera is specified horizontally."""
    return math.degrees(2 * math.atan(math.tan(radians(deg) / 2) * size[1] / size[0]))


def wire_leafcards():
    """Preview only, and only after the export (so nothing is embedded in the GLB): the leaf atlas."""
    m = bpy.data.materials.get("LeafCard")
    path = ROOT / "public" / "textures" / "leafcards.png"
    if m is None or not path.exists() or m.node_tree.nodes.get("Atlas"):
        return
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.name = "Atlas"
    tex.image = bpy.data.images.load(str(path))
    mul = next(n for n in nt.nodes if n.type == "MIX_RGB")
    nt.links.new(tex.outputs["Color"], mul.inputs[1])
    gt = nt.nodes.new("ShaderNodeMath")
    gt.operation = "GREATER_THAN"
    gt.inputs[1].default_value = 0.5
    nt.links.new(tex.outputs["Alpha"], gt.inputs[0])
    nt.links.new(gt.outputs[0], bsdf.inputs["Alpha"])
    try:
        m.surface_render_method = "DITHERED"
    except Exception:
        pass


# The crossing as the game lays it out (src/world/World.ts), in the hero bay's own axes: terminal pier,
# hero bay, 18, 14, corner tower, then the second leg north; the wheel stands 7 m in front (-Y) with
# its axle 25.7 m west of the hero bay's centre. The route crosses at 6.8 degrees to the bay's Y axis.
SKEW = radians(6.8)
RUN_DIR = Vector((sin(SKEW), cos(SKEW), 0.0))  # the runner's direction of travel
WHEEL_AT = Vector((-25.7, -7.0, -1.5))


def assemble(nodes, lod="LOD0", spin=0.35, deck=True, extras=True):
    def N(base, want=None):
        for suf in (want or lod, "LOD1", "LOD0"):
            o = nodes.get(f"{base}_{suf}")
            if o is not None:
                return o
        return None

    def put(base, loc, rot=0.0, scale=1.0, xf=None, want=None):
        o = N(base, want)
        if o is None:
            return None
        c = place(o, loc, rot, xf)
        if scale != 1.0:
            c.matrix_world = c.matrix_world @ Matrix.Scale(scale, 4)
        return c

    clear_stage()
    put("AqBayHero", (0, 0, 0))
    put("AqBay18", (21, 0, 0))
    put("AqBay14", (37, 0, 0))
    for i, x in enumerate((-12, 12, 30, 44)):
        put("AqPier", (x, 0, 0))
    put("AqTower", (49.2, 0, 0))
    put("AqEnd", (-12, 0, 0))
    put("AqEnd", (44, 0, 0), pi)
    put("AqEnd", (49.2, 5.2, 0), pi / 2)
    # second leg, north from the tower
    put("AqPier", (49.2, 5.2, 0), pi / 2)
    put("AqBay18", (49.2, 14.2, 0), pi / 2)
    put("AqPier", (49.2, 23.2, 0), pi / 2)
    put("AqBay14", (49.2, 30.2, 0), pi / 2)
    put("AqPier", (49.2, 37.2, 0), pi / 2)
    put("AqBay18", (49.2, 46.2, 0), pi / 2)
    put("AqPier", (49.2, 55.2, 0), pi / 2)
    if extras:
        # spillway on the second leg's west face (toward the route) and on the first leg's far face
        put("AqSpillway", (49.2 - FACE_NOMINAL, 30.2, WATER), pi / 2)
        put("AqFall45", (49.2 - FACE_NOMINAL - 1.1, 30.2, WATER - 2.6), pi / 2, want="LOD0")
        put("AqSpillway", (37, FACE_NOMINAL, WATER), 0.0)
        put("AqFall90", (37, FACE_NOMINAL + 1.1, WATER - 2.6), 0.0, want="LOD0")
        # leaks on pier lines, hung from the beam underside
        put("AqLeak_A", (12.3, -FACE_NOMINAL, ZB), pi, want="LOD0")
        put("AqLeak_B", (30.4, -FACE_NOMINAL, ZB), pi, want="LOD0")
        put("AqLeak_B", (49.2 - FACE_NOMINAL, 22.9, ZB), pi / 2, want="LOD0")
    # rock feet
    put("RockFoot_A", (12, 0, -27), 0.0, 1.0)
    put("RockFoot_C", (30, 0, -31), 2.1, 1.15)
    put("RockFoot_A", (44, 0, -29), 4.2, 1.0)
    put("RockFoot_B", (49.2, 0, -30), 1.1, 1.5)
    put("RockFoot_C", (-12, 0, -26), 1.0, 1.15)
    put("RockFoot_B", (49.2, 23.2, -32), 3.0, 1.0)
    put("RockFoot_A", (49.2, 50.0, -30), 5.0, 1.2)
    # the lift
    w = WHEEL_AT
    put("LiftWheelFrame", tuple(w))
    put("LiftWheel", None, xf=Matrix.Translation(w) @ Matrix.Rotation(-spin, 4, "Y"))
    put("LiftPool", (w.x - 6, w.y, w.z - 15 + 0.9))
    put("LiftFlume", (w.x + 14, w.y, WATER))
    # what the game supplies around it: the butte the wheel stands on, the deck, the gorge floor
    stage_box("butte", "Rock", (w.x - 6, w.y - 2, -60), (56, 40, 76.0), tint=(0.78, 0.78, 0.78))
    if deck:
        stage_box("deck", "Paving", (0, 0, -0.5), (7, 520, 1.0), rot_z=-SKEW)
    stage_box("ground", "Rock", (0, 0, -101), (1800, 1800, 2.0), tint=(0.55, 0.6, 0.55))


def run_eye(dist, height=3.0, side=0.0):
    """Chase camera `dist` metres before the crossing; looks down the deck."""
    right = Vector((RUN_DIR.y, -RUN_DIR.x, 0))
    eye = -RUN_DIR * dist + right * side + Vector((0, 0, height))
    return eye, eye + RUN_DIR * 30 + Vector((0, 0, 1.5 if dist > 30 else 6.0))


def final_shots(nodes):
    """The review set in shots/sunwater/art/crossing/."""
    SHOTS.mkdir(parents=True, exist_ok=True)
    setup_light()
    wire_leafcards()
    hide_nodes(nodes)
    assemble(nodes, "LOD0")
    for dist in (150, 60, 15):
        eye, at = run_eye(dist)
        render(SHOTS / f"run_{dist:03d}m.png", eye, at, hfov(90), (1280, 720))
        render(SHOTS / f"silhouette_{dist:03d}m.png", eye, at, hfov(90, (480, 270)), (480, 270), silhouette=True)
    eye, at = run_eye(100)
    render(SHOTS / "run_100m.png", eye, at, hfov(90), (1280, 720))
    eye, at = run_eye(30)
    render(SHOTS / "run_030m.png", eye, at, hfov(90), (1280, 720))
    render(SHOTS / "soffit_up.png", (0.6, -1.5, 1.7), (0.0, 0.6, 10.5), 78, (1280, 720))
    render(SHOTS / "soffit_passing.png", tuple(-RUN_DIR * 6 + Vector((0, 0, 3))), (0.5, 2.0, 9.5), 70, (1280, 720))
    render(SHOTS / "side_approach_face.png", (8, -150, 10), (8, 0, 0), 30, (1600, 720))
    render(SHOTS / "side_sunlit_face.png", (8, 150, 10), (8, 0, 0), 30, (1600, 720))
    render(SHOTS / "receding_right.png", tuple(RUN_DIR * 30 + Vector((0, 0, 3))), (49.2, 36, 6), hfov(90), (1280, 720))
    render(SHOTS / "wheel_from_approach.png", tuple(-RUN_DIR * 45 + Vector((0, 0, 3))), tuple(WHEEL_AT + Vector((4, 0, 2))), 50, (1280, 720))
    render(SHOTS / "wheel_from_behind.png", (-4, 30, 4), tuple(WHEEL_AT + Vector((4, 0, 2))), 55, (1280, 720))
    render(SHOTS / "wheel_trough_flume.png", (-2, -22, 19), (-13, -5, 12.5), 50, (1280, 720))
    render(SHOTS / "pier_beside_deck.png", (6.0, -8.5, 2.6), (12, 0, 2.6), 60, (1280, 720))
    render(SHOTS / "tower.png", (20, -32, 8), (49.2, 0, 9), 40, (1280, 720))
    render(SHOTS / "west_end.png", (-30, 16, 9), (-12, 0, 8), 45, (1280, 720))
    render(SHOTS / "gorge_from_below.png", (-60, -95, -55), (10, 0, -10), 55, (1280, 720))
    render(SHOTS / "spillway_leak.png", (36, 22, 9), (47, 27, 8), 60, (1280, 720))
    render_backfaces(SHOTS / "check_backfaces_approach.png", (-30, -70, 12), (5, 0, 4), 55, (1280, 720))
    render_backfaces(SHOTS / "check_backfaces_under.png", (2, -9, 1.5), (0, 3, 10), 80, (1280, 720))
    # every level of detail side by side
    for lod in ("LOD1", "LOD2", "SHADOW"):
        assemble(nodes, lod, extras=(lod == "LOD1"))
        eye, at = run_eye(60 if lod == "LOD1" else 150)
        render(SHOTS / f"assembled_{lod}.png", eye, at, hfov(90), (1280, 720))
    fams = [("AqBayHero", 30, 9), ("AqBay18", 24, 9), ("AqBay14", 20, 9), ("AqPier", 9, 9), ("AqTower", 12, 14), ("LiftWheel", 36, 0), ("LiftWheelFrame", 36, 4), ("LiftPool", 50, -2),
            ("AqSpillway", 5, -0.5), ("LiftFlume", 5, 3.5), ("AqEnd", 7, 9), ("RockFoot_A", 26, -18), ("RockFoot_B", 30, -22), ("RockFoot_C", 26, -15)]
    for base, gap, zc in fams:
        clear_stage()
        sufs = [x for x in ("LOD0", "LOD1", "LOD2", "SHADOW") if f"{base}_{x}" in nodes]
        for i, suf in enumerate(sufs):
            place(nodes[f"{base}_{suf}"], (i * gap, 0, 0))
        span = gap * (len(sufs) - 1)
        dist = max(span * 0.5 + gap * 0.55, gap * 1.2)
        render(SHOTS / f"lods_{base}.png", (span / 2 - dist * 0.2, -dist, zc + dist * 0.16), (span / 2, 0, zc), 42, (1600, 600))
    clear_stage()
    for i, nm in enumerate(("AqFall20_LOD0", "AqFall45_LOD0", "AqFall90_LOD0")):
        if nm in nodes:
            place(nodes[nm], (i * 9.0, 0, 0))
    stage_box("back", "LimestoneDark", (9, 2.5, -45), (60, 1, 100), tint=(0.5, 0.5, 0.5))
    render(SHOTS / "falls_20_45_90.png", (9, -95, -40), (9, 0, -44), 52, (900, 1200))
    clear_stage()
    for i, nm in enumerate(("AqLeak_A_LOD0", "AqLeak_B_LOD0")):
        if nm in nodes:
            place(nodes[nm], (i * 7.0, -FACE_NOMINAL + HY, 0), pi)
    stage_box("back", "Limestone", (3.5, 0.5, -7), (22, 1, 18), tint=(0.9, 0.9, 0.88))
    render(SHOTS / "leaks_A_B.png", (4.5, -17, -5), (3.5, 0, -7), 52, (1100, 1100))
    clear_stage()
    hide_nodes(nodes, False)


def dev_shots(nodes, names):
    """Quick single-module stills into the scratch folder while a piece is being worked on."""
    setup_light()
    hide_nodes(nodes)
    for nm in names:
        o = nodes.get(nm)
        if o is None:
            continue
        clear_stage()
        place(o)
        lo, hi = bounds([o])
        hi.z = max(hi.z, lo.z + 1)
        lo.z = max(lo.z, hi.z - 45)
        c = (lo + hi) / 2
        r = max((hi - lo).length / 2, 2.0)
        wall = nm.startswith(("AqLeak", "AqSpillway"))
        for tag, d in (("a", Vector((-0.45, 1.0 if wall else -1.0, 0.12))), ("b", Vector((-1.0, 0.35, 0.25))), ("c", Vector((0.25, 0.5 if wall else -0.5, -0.55)))):
            d = d.normalized()
            render(SCRATCH / f"dev_{nm}_{tag}.png", c + d * r * 2.1, c, 50, (1280, 720))
        render_backfaces(SCRATCH / f"dev_{nm}_bf.png", c + Vector((-0.45, -1.0, -0.2)).normalized() * r * 2.1, c, 50, (960, 540))
    if "lift" in names and "LiftWheelFrame_LOD0" in nodes:
        clear_stage()
        for nm in ("LiftWheelFrame_LOD0", "LiftWheel_LOD0", "LiftFlume_LOD0"):
            if nm in nodes:
                place(nodes[nm], FRAME_END if nm.startswith("LiftFlume") else (0, 0, 0))
        stage_box("pool", "Water", (0, 0, POOL_Z - 0.5), (40, 16, 1.0))
        stage_box("ground", "Rock", (0, 0, -62), (900, 900, 2.0), tint=(0.7, 0.7, 0.7))
        render(SCRATCH / "dev_lift_front.png", (2, -70, 2), (2, 0, -1), 42, (1280, 720))
        render(SCRATCH / "dev_lift_34.png", (-34, -44, 10), (2, 0, 0), 42, (1280, 720))
        render(SCRATCH / "dev_lift_back.png", (30, 46, 22), (3, 0, 4), 42, (1280, 720))
        render(SCRATCH / "dev_lift_top.png", (22, -14, 22), (8, 0, 13), 50, (1280, 720))
        render(SCRATCH / "dev_lift_bearing.png", (7, -13, 1.5), (0, -3, -1.5), 50, (1280, 720))
        render_backfaces(SCRATCH / "dev_lift_bf.png", (-30, -40, 14), (2, 0, 2), 42, (960, 540))
        render_backfaces(SCRATCH / "dev_lift_bf2.png", (20, -12, 20), (8, 0, 13), 50, (960, 540))
        render_backfaces(SCRATCH / "dev_lift_bf3.png", (-19, -7, 4), (-15, 0, 0), 50, (1280, 720))
        render(SCRATCH / "dev_lift_bucket.png", (-19, -7, 4), (-15, 0, 0), 50, (1280, 720))
    if "arcade3" in names and "AqBayHero_LOD0" in nodes:
        clear_stage()
        place(nodes["AqBayHero_LOD0"])
        for x in (-12, 12):
            if "AqPier_LOD0" in nodes:
                place(nodes["AqPier_LOD0"], (x, 0, 0))
        if "AqBay18_LOD0" in nodes:
            place(nodes["AqBay18_LOD0"], (21, 0, 0))
        if "AqBay14_LOD0" in nodes:
            place(nodes["AqBay14_LOD0"], (-19, 0, 0))
        stage_box("deck", "Paving", (0, 0, -0.5), (7, 400, 1.0), rot_z=radians(30))
        stage_box("ground", "Rock", (0, 0, -42), (900, 900, 2.0), tint=(0.7, 0.7, 0.7))
        d30 = Vector((sin(radians(30)), -cos(radians(30)), 0))  # the runner comes up the deck from here
        for dist in (60, 25, 8):
            eye = d30 * dist + Vector((0, 0, 3.0))
            render(SCRATCH / f"dev_arcade3_run{dist}.png", eye, eye - d30 * 10 + Vector((0, 0, 0.6 if dist > 20 else 3.0)), hfov(90), (1280, 720))
        render(SCRATCH / "dev_arcade3_side.png", (-6, -46, 6), (0, 0, 7), 50, (1280, 720))
        render(SCRATCH / "dev_arcade3_lit.png", (-40, 34, 5), (0, 0, 7), 42, (1280, 720))
        render(SCRATCH / "dev_arcade3_pier.png", (5.5, -9, 3.0), (12, 0, 2.2), 55, (1280, 720))
        render_backfaces(SCRATCH / "dev_arcade3_bf.png", (-6, -40, 1), (0, 0, 7), 50, (960, 540))
    clear_stage()
    hide_nodes(nodes, False)


# ------------------------------------------------------------------------------------------------
# Orchestration

GROUPS = [
    ("AqPier", lambda: build_pier()),
    ("AqBayHero", lambda: build_bay("AqBayHero")),
    ("AqBay18", lambda: build_bay("AqBay18")),
    ("AqBay14", lambda: build_bay("AqBay14")),
    ("AqTower", lambda: build_tower()),
    ("LiftWheel", lambda: build_wheel()),
    ("AqFall", lambda: build_falls()),
    ("AqSpillway", lambda: build_spillway()),
    ("LiftFlume", lambda: build_flume()),
    ("LiftWheelFrame", lambda: build_frame()),
    ("LiftPool", lambda: build_pool()),
    ("AqLeak", lambda: build_leaks()),
    ("RockFoot", lambda: build_rocks()),
    ("AqEnd", lambda: build_end()),
]


def build(only=None, export=True, shots=False, dev=None):
    reset_scene()
    t0 = __import__("time").time()
    if export:
        textures_stone.build()
    nodes = {}
    for gname, fn in GROUPS:
        if only and gname not in only:
            continue
        for suf, obj in fn().items():
            key = suf if suf.startswith(gname) else f"{gname}_{suf}"
            assert obj.name == key, (obj.name, key)
            nodes[key] = obj
            print(f"[crossing] {key}: {tri_count(obj)} tris")
    bake_all(nodes)
    print(f"[crossing] built {len(nodes)} nodes in {__import__('time').time() - t0:.0f}s")
    if export and not only:
        save_blend("crossing")
        path = export_glb("crossing", list(nodes.values()))
        write_manifest("crossing", path, "art/scripts/sunwater/crossing.py", notes=NOTES)
    if dev:
        wire_leafcards()
        dev_shots(nodes, dev)
    if shots:
        final_shots(nodes)
    return nodes


def keep_water_bright(obj):
    """Occlusion belongs on the masonry: falling water stays untouched, still water only a little."""
    me = obj.data
    col = me.color_attributes.get("Col")
    if col is None:
        return
    for p in me.polygons:
        nm = me.materials[p.material_index].name
        if nm in ("WaterFall", "LeafCard"):
            for li in p.loop_indices:
                col.data[li].color = (1, 1, 1, 1)
        elif nm == "Water":
            for li in p.loop_indices:
                c = col.data[li].color
                col.data[li].color = (max(c[0], 0.8), max(c[1], 0.8), max(c[2], 0.8), 1)


def _ghost(obj, loc):
    g = bpy.data.objects.new(obj.name + "_ghost", obj.data)
    bpy.context.scene.collection.objects.link(g)
    g.matrix_world = Matrix.Translation(loc)
    return g


def ao_inset(obj, pull=0.45, most=1.3):
    """Occlusion for a coarse mesh whose big faces have corners only where mouldings cover them (the
    tower's LOD1 shaft: every corner sits behind a rib, so a per-vertex bake turns whole faces dark).
    Each corner is sampled a little way in toward its own face centre instead."""
    tmp = obj.copy()
    tmp.data = obj.data.copy()
    bpy.context.scene.collection.objects.link(tmp)
    bm = bmesh.new()
    bm.from_mesh(tmp.data)
    bmesh.ops.split_edges(bm, edges=bm.edges[:])
    for f in bm.faces:
        c = f.calc_center_median()
        for v in f.verts:
            d = c - v.co
            if d.length > 1e-6:
                v.co += d.normalized() * min(most, d.length * pull)
    bm.to_mesh(tmp.data)
    bm.free()
    bpy.context.view_layer.update()
    ao([tmp], [obj])
    src = tmp.data.color_attributes.get("Col")
    dst = obj.data.color_attributes.get("Col")
    assert len(src.data) == len(dst.data), (len(src.data), len(dst.data))
    for i in range(len(dst.data)):
        dst.data[i].color = src.data[i].color
    me = tmp.data
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.meshes.remove(me)


def bake_all(nodes):
    """Occlusion for every LOD0 / LOD1, with the neighbours a module is always built against."""
    ghosts = []

    def gh(name, loc):
        o = nodes.get(name)
        if o is None:
            return []
        g = _ghost(o, loc)
        ghosts.append(g)
        return [g]

    bpy.context.view_layer.update()
    for name, o in nodes.items():
        if not (name.endswith("LOD0") or name.endswith("LOD1")):
            continue
        if name.startswith(("AqFall", "AqLeak")):
            continue
        occ = []
        base = name.rsplit("_", 1)[0]
        if base in BAYS:
            h = BAYS[base]["L"] / 2
            occ = gh("AqPier_LOD1", (-h, 0, 0)) + gh("AqPier_LOD1", (h, 0, 0))
        elif base == "AqPier":
            occ = gh("AqBay18_LOD1", (9, 0, 0)) + gh("AqBay14_LOD1", (-7, 0, 0))
        bpy.context.view_layer.update()
        if name == "AqTower_LOD1":
            ao_inset(o)
        else:
            ao([o], occ)
        keep_water_bright(o)
    for g in ghosts:
        bpy.data.objects.remove(g, do_unlink=True)


NOTES = (
    "Crossing kit. Blender axes below (x, y, z); in the GLB that is (x, z, -y). "
    "Bays: axis +X, centred, z 0 = deck datum; springing +2.0, channel floor +12.2, water +13.0, parapet +14.0, "
    "attic caps to +15.75, hero finial tip about +18.4. Wall plane y = +/-2.30; cornice, gutter and coping project to 2.54-2.70. "
    "Hero soffit crown +10.5 (clear span 20.4 m), Bay18 crown +10.0, Bay14 crown +9.5. "
    "AqSpillway and AqLeak_A/B are built to be mounted with their origin 2.6 m from the bay centre line (the masonry is 0.30 m behind the origin); "
    "AqSpillway origin at water level, its sheet passes through origin + (0, 1.1, -2.6): put an AqFall there. "
    "AqLeak origin = top of the leak; hang it from the beam underside (z = 10.9) on a pier line. "
    "AqFall*: origin top centre, sheet in the XZ plane bellying toward +Y, UV.v = metres fallen. "
    "LiftWheel: origin at the axle, axle along Blender Y (glTF Z), rim radius 15.0, bucket tips 16.5, 24 buckets; "
    "built for a positive rotation about glTF +Z (the +X side rises). "
    "LiftWheelFrame: same origin; bearings at y = +/-3.2; launders at water level z = +14.5 join into a turning basin whose water centre is (14.0, 0, 14.5), inner width 1.6, open toward +Y; "
    "pool surface assumed at z = -14.1. LiftFlume: origin = that basin centre, runs +Y for 7.5 m, inner width 1.6, water at z 0. "
    "LiftPool: origin at the centre of the water surface, basin 40 x 16 m, floor 3 m down, cascade step at +X. "
    "AqEnd (extra): closes a run of bays at a free pier or against a tower; origin on the joint, extends 1.8 m toward -X. "
    "RockFoot: origin top centre, open underneath."
)


def _cli():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    only = dev = None
    shots = False
    i = 0
    while i < len(argv):
        if argv[i] == "--only":
            only = argv[i + 1].split(",")
            i += 1
        elif argv[i] == "--dev":
            dev = argv[i + 1].split(",")
            i += 1
        elif argv[i] == "--shots":
            shots = True
        i += 1
    build(only=only, export=not only, shots=shots, dev=dev)


if __name__ == "__main__":
    _cli()
