"""Root walls, the rill + railing module and the exit gate of the Sunwater garden.

Every node is built around its own pivot at the world origin (see the per-builder docstrings); the
preview places instances in the garden. Stone is bevelled as one welded solid per piece, so only real
arrises are chamfered and no block joints are modelled on `Limestone` faces (the game draws courses).
"""
from __future__ import annotations

import math
import random

import bpy
from mathutils import Euler, Matrix, Vector

from . import common as C
from .garden_tree import catmull

BARK_LIN = C.hex_rgb(C.PALETTE["Bark"][0])
MOSS_LIN = C.hex_rgb(C.PALETTE["Moss"][0])


# ------------------------------------------------------------------------------------------------
# helpers


def rbox(b: C.Builder, mat: str, centre, size, euler=(0, 0, 0), taper: float = 1.0) -> None:
    """A box with a free rotation (fallen blocks, tilted slabs)."""
    m = Matrix.Translation(Vector(centre)) @ Euler(euler, "XYZ").to_matrix().to_4x4()
    b.box(mat, (0, 0, 0), size, xf=m, taper=taper)


def emit_root(b: C.Builder, knots, sides: int = 8, press: float = 0.38, step: float = 0.22, seg: float = 0.5, mat: str = "Bark", wob: float = 0.07) -> None:
    """A root that PRESSES on what it crosses. knots = [(contact point, half width, half thickness,
    surface normal)]: the section is a flattened D whose flat side lies on the surface, so a root is
    wide and thin on the stone it grips and rounder where it runs free."""
    P = catmull([k[0] for k in knots], step)
    idx = []
    last = 0
    for k in knots:
        i = min(range(last, len(P)), key=lambda j: (P[j] - Vector(k[0])).length_squared)
        idx.append(i)
        last = i
    attrs = []
    for i in range(len(P)):
        j = 0
        while j < len(idx) - 2 and i > idx[j + 1]:
            j += 1
        a, c = idx[j], idx[j + 1]
        f = 0.0 if c == a else C.clamp01((i - a) / (c - a))
        f = f * f * (3 - 2 * f)
        hw = C.lerp(knots[j][1], knots[j + 1][1], f)
        ht = C.lerp(knots[j][2], knots[j + 1][2], f)
        n = (Vector(knots[j][3]).normalized().lerp(Vector(knots[j + 1][3]).normalized(), f)).normalized()
        attrs.append((hw, ht, n))
    # no wide flat straps: keep the section stout, and let the root wander a little off its line
    attrs = [(min(hw, 0.42), max(ht, min(hw, 0.42) * 0.5), n) for hw, ht, n in attrs]
    phase = (P[0].x * 3.1 + P[0].y * 1.7 + P[0].z * 2.3) % math.tau
    run = 0.0
    total = sum((P[i] - P[i - 1]).length for i in range(1, len(P)))
    base_pts = [p.copy() for p in P]
    for i in range(1, len(P) - 1):
        run += (base_pts[i] - base_pts[i - 1]).length
        t_ = (base_pts[i + 1] - base_pts[i - 1]).normalized()
        w_ = attrs[i][2].cross(t_)
        if w_.length > 1e-4:
            env = math.sin(math.pi * run / total) ** 0.6
            P[i] = base_pts[i] + w_.normalized() * (wob * env * math.sin(run * 1.9 + phase))
    # ring stations
    cum = [0.0]
    for i in range(1, len(P)):
        cum.append(cum[-1] + (P[i] - P[i - 1]).length)
    ring_i = [0]
    acc = 0.0
    for i in range(1, len(P) - 1):
        t0 = (P[i] - P[i - 1]).normalized()
        t1 = (P[i + 1] - P[i]).normalized()
        acc += math.degrees(t0.angle(t1, 0.0))
        if cum[i] - cum[ring_i[-1]] >= seg or (acc > 16 and cum[i] - cum[ring_i[-1]] > 0.12):
            ring_i.append(i)
            acc = 0.0
    ring_i.append(len(P) - 1)
    verts, faces, uvs = [], [], []
    n_r = len(ring_i)
    for ri, i in enumerate(ring_i):
        t = (P[min(len(P) - 1, i + 1)] - P[max(0, i - 1)]).normalized()
        hw, ht, n = attrs[i]
        n = (n - t * n.dot(t))
        if n.length < 1e-4:
            n = Vector((0, 0, 1)) - t * t.z
        n.normalize()
        w = n.cross(t).normalized()
        c = P[i] + n * (ht * press)
        n_in = 2 if sides >= 7 else 1  # verts on the pressed (hidden) side
        n_out = sides - n_in
        for k in range(sides):
            if k < n_out:
                a = math.pi * k / (n_out - 1)
            else:
                a = math.pi + math.pi * (k - n_out + 1) / (n_in + 1)
            sa = math.sin(a)
            verts.append(tuple(c + w * (math.cos(a) * hw) + n * (sa * ht if sa >= 0 else sa * ht * press)))
    dist = 0.0
    for ri in range(n_r - 1):
        segl = cum[ring_i[ri + 1]] - cum[ring_i[ri]]
        for k in range(sides):
            k2 = (k + 1) % sides
            faces.append((ri * sides + k, ri * sides + k2, (ri + 1) * sides + k2, (ri + 1) * sides + k))
            u0, u1 = k / sides * 1.5, (k + 1) / sides * 1.5
            uvs.append([(u0, dist), (u1, dist), (u1, dist + segl), (u0, dist + segl)])
        dist += segl
    base = len(verts)
    tip_dir = (P[-1] - P[-2]).normalized()
    verts.append(tuple(P[-1] + tip_dir * attrs[-1][0] * 1.2))
    for k in range(sides):
        faces.append(((n_r - 1) * sides + k, (n_r - 1) * sides + (k + 1) % sides, base))
        uvs.append([(0, dist), (0.1, dist), (0.05, dist + 0.1)])
    b.add(mat, verts, faces, uvs=uvs)


def _root_moss(co, n):
    return C.smoothstep(0.45, 0.9, n.z) * C.smoothstep(0.0, 0.32, C.fbm(co.x * 0.55, co.y * 0.55, co.z * 0.55, 2, 12)) * C.smoothstep(0.25, 0.9, co.z)


def moss_root_faces(roots: bpy.types.Object) -> None:
    """Thick moss on the backs of the roots is the `Moss` material (bark cannot be tinted green)."""
    me = roots.data
    me.materials.append(C.mat("Moss"))
    mi = len(me.materials) - 1
    for p in me.polygons:
        if all(_root_moss(me.vertices[v].co, p.normal) > 0.5 for v in p.vertices):
            p.material_index = mi


def paint_roots(obj: bpy.types.Object) -> None:
    """Bark darker where it is wet and pressed into the stone; mossy backs."""

    def fn(co, n, m):
        tone = 0.9 + 0.1 * C.fbm(co.x * 0.4, co.y * 0.4, co.z * 0.4, 2, 4)
        if m == "Moss" and n.z > 0.3 and co.z > 0.3 and abs(n.x) < 0.9:
            k = (0.55 + 0.2 * _root_moss(co, n)) * tone
            return (k, k, k * 0.9)
        if m != "Bark":
            return (1, 1, 1)
        k = tone * (1 - 0.16 * C.smoothstep(0.1, 0.9, -n.z)) * (0.86 + 0.14 * C.smoothstep(0.0, 1.2, co.z))
        return (k, k, k)

    C.paint(obj, fn, {"Bark"})


def paint_tiles(obj: bpy.types.Object, seed: int = 0) -> None:
    """Glazed tile: broad, slow shifts of tone only (kiln variation), a touch dull at the feet."""

    def fn(co, n, m):
        if not m.startswith("Tile"):
            return (1, 1, 1)
        k = 0.90 + 0.10 * C.fbm(co.x * 0.7 + seed, co.y * 0.7, co.z * 0.7, 2, 21)
        return (k, k, k)

    C.paint(obj, fn)


def stepped_wall(b: C.Builder, mat: str, profile_yz, x0: float, x1: float) -> None:
    """Extrude a wall elevation (list of (y, z), clockwise seen from +X... i.e. counter-clockwise in
    (-y, z)) from x0 to x1 as ONE solid: broken, stepped ends without modelled joints."""
    prof = [(-y, z) for (y, z) in profile_yz]
    b.prism(mat, prof, (x0, 0, 0), (x1, 0, 0))


def bank(b: C.Builder, mat: str, x_wall: float, x_far: float, y0: float, y1: float, top_fn, nx: int = 5, ny: int = 14, seed: int = 0, tint=None) -> None:
    """The retained ground behind a wall: highest against the wall, easing down to the lawn."""
    verts = []
    for j in range(ny + 1):
        y = C.lerp(y0, y1, j / ny)
        for i in range(nx + 1):
            f = i / nx
            x = C.lerp(x_wall, x_far, f)
            ease = (1 - f) ** 1.6
            edge = C.smoothstep(0.0, 0.12, j / ny) * C.smoothstep(0.0, 0.12, 1 - j / ny)
            z = top_fn(y) * ease * (0.25 + 0.75 * edge) + 0.14 * C.fbm(x * 0.5, y * 0.5, seed, 2, seed) * (1 - f)
            if i == nx:
                z = -0.05
            verts.append((x, y, max(-0.05, z)))
    faces = []
    flip = x_far < x_wall
    for j in range(ny):
        for i in range(nx):
            a, c = j * (nx + 1) + i, (j + 1) * (nx + 1) + i
            q = (a, a + 1, c + 1, c)
            faces.append(tuple(reversed(q)) if flip else q)
    b.add(mat, verts, faces, tint=tint)


# ------------------------------------------------------------------------------------------------
# RootWall_A : left of the path. Pivot = path-side foot centre. Face at x = 0 looks +X (at the path),
# the wall body runs back to x = -1.0, the retained bank to x = -5.4. 14.4 m along Y.

A_PROFILE = [
    (-7.0, 4.3), (-3.7, 4.3), (-3.7, 3.72), (-3.25, 3.72), (-3.25, 3.45), (-2.35, 3.45), (-2.35, 2.62), (-1.9, 2.62), (-1.9, 2.25),
    (-1.0, 2.25), (-1.0, 1.55), (-0.65, 1.55), (-0.65, 1.2), (0.1, 1.2), (0.1, 0.62),
    (1.55, 0.62), (1.55, 0.95), (2.0, 0.95), (2.0, 1.75), (2.75, 1.75), (2.75, 2.1), (3.05, 2.1), (3.05, 2.9),
    (3.75, 2.9), (3.75, 3.5), (7.0, 3.5), (7.0, 0.45), (-7.0, 0.45),
]


def _a_top(y):
    """Height of wall A's masonry at y (for the bank and the roots)."""
    best = 0.5
    for i in range(len(A_PROFILE) - 3):
        (ya, za), (yb, zb) = A_PROFILE[i], A_PROFILE[i + 1]
        if ya <= y <= yb and abs(za - zb) < 1e-6:
            best = za
    return best


A_BLOCKS = [
    # fallen blocks in and in front of the breach: (centre, size, euler)
    ((0.42, 1.25, 0.27), (0.86, 0.56, 0.5), (0.0, 0.05, 0.38)),
    ((0.62, 0.20, 0.22), (0.62, 0.5, 0.42), (0.12, 0.0, -0.3)),
    ((0.30, 2.05, 0.60), (0.7, 0.5, 0.46), (0.2, -0.32, 0.15)),
    ((0.86, 1.95, 0.20), (0.56, 0.46, 0.4), (0.0, 0.1, 0.9)),
    ((0.50, -0.75, 0.18), (0.72, 0.46, 0.36), (0.06, 0.04, 0.2)),
    ((-0.42, 0.95, 0.90), (0.82, 0.6, 0.5), (0.22, 0.12, -0.2)),
    ((-0.55, 0.38, 0.86), (0.6, 0.5, 0.44), (-0.15, 0.2, 0.5)),
    ((0.30, 0.75, 0.74), (0.6, 0.48, 0.4), (0.3, 0.15, 1.1)),
    ((0.95, 0.95, 0.16), (0.5, 0.4, 0.32), (0.0, 0.0, -0.5)),
    ((0.72, 3.05, 0.2), (0.6, 0.44, 0.4), (0.0, -0.08, 0.2)),
    ((0.55, -1.7, 0.16), (0.5, 0.42, 0.32), (0.05, 0.0, 0.7)),
]
A_LOOSE = [
    # stones still on the steps but slipped: about to go
    ((-0.42, -3.48, 3.94), (0.94, 0.40, 0.44), (0.03, -0.05, 0.10)),
    ((-0.40, -2.12, 2.82), (0.9, 0.40, 0.40), (-0.04, 0.06, -0.14)),
    ((-0.46, 3.42, 3.12), (0.92, 0.56, 0.44), (0.05, 0.03, 0.12)),
    ((-0.38, 2.38, 1.96), (0.88, 0.5, 0.42), (0.0, -0.07, -0.08)),
]


def _root_set(b, main, fingers, sides, seg):
    emit_root(b, main, sides=sides, seg=seg)
    for f in fingers:
        emit_root(b, f, sides=max(5, sides - 2), seg=seg)


def _wall_a_roots(b: C.Builder, lod: int):
    up, fx = (0, 0, 1), (1, 0, 0)
    sides, seg = (8, 0.5) if lod == 0 else (5, 1.1)
    # ROOT 1: over the tall south section, three fingers down the face
    main = [((-4.8, -6.2, 0.35), 0.44, 0.36, up), ((-3.3, -6.0, 2.35), 0.44, 0.36, up), ((-2.1, -5.9, 3.6), 0.42, 0.34, up), ((-1.3, -5.75, 4.5), 0.40, 0.30, up),
            ((-0.85, -5.55, 5.02), 0.40, 0.2, up), ((-0.3, -5.25, 5.10), 0.42, 0.2, up), ((0.2, -5.0, 4.84), 0.40, 0.21, (0.7, 0, 0.7)), ((0.17, -4.9, 4.35), 0.38, 0.23, fx),
            ((0.03, -4.88, 3.8), 0.40, 0.25, fx), ((0.03, -4.7, 2.8), 0.38, 0.25, fx), ((0.04, -4.45, 1.85), 0.34, 0.24, fx), ((0.04, -4.3, 1.0), 0.32, 0.23, fx),
            ((0.18, -4.2, 0.5), 0.30, 0.22, (0.7, 0, 0.7)), ((0.46, -4.05, 0.04), 0.28, 0.2, up), ((0.9, -3.8, 0.0), 0.2, 0.15, up), ((1.05, -3.4, -0.2), 0.1, 0.08, up)]
    f1a = [((0.03, -4.82, 3.35), 0.26, 0.2, fx), ((0.12, -5.2, 2.92), 0.23, 0.17, fx), ((0.12, -5.7, 2.2), 0.22, 0.16, fx), ((0.12, -6.1, 1.5), 0.21, 0.16, fx), ((0.05, -6.4, 0.9), 0.2, 0.15, fx),
           ((0.16, -6.55, 0.5), 0.2, 0.15, (0.7, 0, 0.7)), ((0.42, -6.7, 0.04), 0.19, 0.14, up), ((0.8, -7.0, -0.2), 0.1, 0.08, up)]
    f1b = [((0.03, -4.72, 2.95), 0.28, 0.2, fx), ((0.02, -4.1, 2.5), 0.25, 0.18, fx), ((0.02, -3.3, 1.9), 0.24, 0.17, fx), ((0.02, -2.7, 1.3), 0.23, 0.17, fx),
           ((0.1, -2.3, 0.7), 0.23, 0.17, (0.8, 0, 0.6)), ((0.4, -2.0, 0.04), 0.22, 0.16, up), ((0.85, -1.9, 0.0), 0.16, 0.12, up), ((1.05, -1.5, -0.2), 0.1, 0.08, up)]
    f1c = [((0.03, -4.85, 4.05), 0.36, 0.20, fx), ((0.03, -4.25, 4.0), 0.24, 0.17, fx), ((0.03, -3.8, 3.86), 0.23, 0.16, (0.7, 0.3, 0.6)), ((-0.3, -3.45, 3.76), 0.22, 0.15, up),
           ((-0.42, -2.8, 3.48), 0.2, 0.14, up), ((-0.5, -2.1, 2.66), 0.19, 0.13, up), ((-0.5, -1.45, 2.28), 0.17, 0.12, up), ((-0.6, -0.82, 1.58), 0.13, 0.1, up), ((-1.1, -0.5, 1.0), 0.08, 0.07, up)]
    # ROOT 2: the big one, down the north edge of the breach and through the fallen stones like fingers
    main2 = [((-5.1, 4.9, 0.3), 0.50, 0.40, up), ((-3.5, 4.3, 1.7), 0.52, 0.40, up), ((-2.1, 3.85, 2.6), 0.52, 0.38, up), ((-1.0, 3.6, 3.02), 0.54, 0.32, up),
             ((-0.35, 3.45, 3.03), 0.60, 0.24, up), ((0.12, 3.3, 2.85), 0.58, 0.24, (0.7, 0, 0.7)), ((0.05, 3.0, 2.1), 0.50, 0.28, fx), ((0.22, 2.55, 1.4), 0.46, 0.30, (0.6, -0.2, 0.7))]
    f2a = [((0.20, 2.6, 1.5), 0.36, 0.24, (0.5, 0, 0.8)), ((0.36, 2.05, 0.90), 0.27, 0.19, up), ((0.42, 1.3, 0.56), 0.26, 0.15, up), ((0.52, 0.72, 0.60), 0.24, 0.16, up),
           ((0.66, 0.18, 0.46), 0.22, 0.14, up), ((0.74, -0.45, 0.12), 0.2, 0.15, up), ((0.6, -0.78, 0.38), 0.17, 0.12, up), ((0.82, -1.25, 0.02), 0.15, 0.11, up), ((0.95, -1.75, -0.2), 0.09, 0.07, up)]
    f2b = [((0.22, 2.55, 1.45), 0.34, 0.22, (0.6, 0, 0.8)), ((0.55, 2.5, 0.78), 0.25, 0.18, (0.6, 0, 0.8)), ((0.86, 2.45, 0.34), 0.22, 0.15, up), ((1.12, 2.62, 0.02), 0.18, 0.13, up), ((1.25, 3.0, -0.2), 0.1, 0.08, up)]
    f2c = [((0.10, 2.9, 1.9), 0.34, 0.22, fx), ((0.03, 3.45, 1.35), 0.26, 0.18, fx), ((0.04, 4.1, 0.85), 0.24, 0.17, fx), ((0.14, 4.7, 0.5), 0.24, 0.17, (0.7, 0, 0.7)),
           ((0.42, 5.3, 0.03), 0.22, 0.16, up), ((0.74, 6.1, 0.0), 0.17, 0.12, up), ((0.82, 6.75, -0.2), 0.1, 0.08, up)]
    f2d = [((0.18, 2.5, 1.5), 0.32, 0.22, up), ((-0.22, 1.95, 1.05), 0.25, 0.17, up), ((-0.42, 1.2, 1.16), 0.24, 0.13, up), ((-0.5, 0.55, 1.10), 0.2, 0.13, up),
           ((-0.58, 0.0, 1.23), 0.18, 0.12, up), ((-1.12, -0.4, 1.05), 0.12, 0.1, up), ((-1.4, -0.8, 0.4), 0.08, 0.07, up)]
    if lod == 0:
        _root_set(b, main, [f1a, f1b, f1c], sides, seg)
        _root_set(b, main2, [f2a, f2b, f2c, f2d], sides, seg)
    else:
        _root_set(b, main, [f1a, f1b], sides, seg)
        _root_set(b, main2, [f2a, f2c], sides, seg)


def build_root_wall_a(lod: int, name: str) -> bpy.types.Object:
    rnd = random.Random(31)
    s = C.Builder()
    # masonry: one stepped solid + plinth + piers
    stepped_wall(s, "Limestone", A_PROFILE, -1.0, 0.0)
    s.box("LimestoneDark", (-0.48, 0, 0.225), (1.26, 14.3, 0.45))
    s.box("LimestoneDark", (0.21, 0, 0.11), (0.3, 14.5, 0.22))  # a low kerb step at the foot
    for (y, h) in ((-7.0, 5.05), (7.0, 4.25)):
        s.box("LimestoneCarved", (-0.48, y, h / 2), (1.32, 0.78, h))
        s.box("LimestoneCarved", (-0.48, y, h + 0.11), (1.5, 0.96, 0.22))
        s.box("LimestoneCarved", (-0.48, y, h + 0.42), (1.0, 0.6, 0.4), taper=0.3)
    # tile coping band on the two standing sections
    for (y0, y1, top) in ((-6.62, -3.7, 4.3), (3.75, 6.62, 3.5)):
        yc, ln = (y0 + y1) / 2, y1 - y0
        s.box("TileDeep", (-0.5, yc, top + 0.04), (1.08, ln, 0.08))
        s.box("TileTurquoise", (-0.5, yc, top + 0.25), (1.04, ln, 0.34))
        s.box("TileDeep", (-0.5, yc, top + 0.45), (1.08, ln, 0.06))
        s.box("LimestoneCarved", (-0.5, yc, top + 0.59), (1.24, ln + 0.06, 0.22))
        if lod == 0:
            n = max(2, int(ln / 0.9))
            for k in range(n):
                yy = y0 + (k + 0.5) * ln / n
                rbox(s, "TileCream", (0.012, yy, top + 0.25), (0.03, 0.2, 0.2), (math.pi / 4, 0, 0))
    # a tile panel on the tall section (a root finger crosses its corner)
    s.box("LimestoneCarved", (0.02, -5.6, 2.2), (0.08, 1.86, 1.66))
    s.box("TileDeep", (0.05, -5.6, 2.2), (0.06, 1.6, 1.4))
    s.box("TileTurquoise", (0.07, -5.6, 2.2), (0.05, 1.36, 1.16))
    if lod == 0:
        rbox(s, "TileCream", (0.09, -5.6, 2.2), (0.04, 0.5, 0.5), (math.pi / 4, 0, 0))
        for dy, dz in ((-0.5, 0.42), (0.5, 0.42), (-0.5, -0.42), (0.5, -0.42)):
            rbox(s, "TileDeep", (0.09, -5.6 + dy, 2.2 + dz), (0.035, 0.16, 0.16), (math.pi / 4, 0, 0))
    # fallen and slipping stones
    blocks = A_BLOCKS if lod == 0 else A_BLOCKS[:6]
    for i, (c, sz, e) in enumerate(blocks):
        rbox(s, "LimestoneCarved" if i % 4 == 3 else "Limestone", c, sz, e)
    for (c, sz, e) in (A_LOOSE if lod == 0 else A_LOOSE[:2]):
        rbox(s, "Limestone", c, sz, e)
    if lod == 0:
        # a length of fallen coping with its tile still on
        rbox(s, "LimestoneCarved", (0.78, -0.2, 0.5), (0.5, 0.95, 0.2), (0.5, 0.2, 0.5))
        rbox(s, "TileTurquoise", (0.84, -0.27, 0.34), (0.42, 0.86, 0.14), (0.5, 0.2, 0.5))
    stone = s.build(name + "_stone", bevel=0.045 if lod == 0 else 0.0, smooth_angle=30.0)
    # retained bank and the spill through the breach
    g = C.Builder()
    bank(g, "Moss", -1.0, -5.4, -7.5, 7.5, lambda y: max(0.6, _a_top(max(-7, min(7, y))) - 0.35), nx=5 if lod == 0 else 3, ny=16 if lod == 0 else 8, seed=3)
    verts, faces = [], []
    nx, ny = (5, 7) if lod == 0 else (3, 4)
    for j in range(ny + 1):
        y = C.lerp(-1.6, 3.2, j / ny)
        for i in range(nx + 1):
            f = i / nx
            x = C.lerp(-1.05, 1.15, f)
            side = math.sin(math.pi * j / ny) ** 0.7
            z = (1.25 * (1 - f) ** 1.4 + 0.02) * side + 0.07 * C.fbm(x * 1.3, y * 1.3, 2.0, 2, 8)
            verts.append((x, y, max(-0.04, z if 0 < j < ny and i < nx else -0.04)))
    for j in range(ny):
        for i in range(nx):
            a, c = j * (nx + 1) + i, (j + 1) * (nx + 1) + i
            faces.append((a, a + 1, c + 1, c))
    g.add("Rock", verts, faces)
    ground = g.build(name + "_bank", smooth_angle=70.0)
    r = C.Builder()
    _wall_a_roots(r, lod)
    roots = r.build(name + "_roots", smooth_angle=80.0, merge=0.0)
    moss_root_faces(roots)
    obj = C.join([stone, ground, roots], name)
    return obj


# ------------------------------------------------------------------------------------------------
# RootWall_B : for the right of the path. Pivot = path-side foot centre. It is MODELLED with its face
# looking -X and then mirrored, so the exported node has the same convention as RootWall_A (face at
# x = 0 looking +X, body and bank on -X): the game stands it on the right with a half turn.
# 10 m along Y. Lower; a root has come up under the paving at its foot.

B_PROFILE = [
    (-5.0, 2.5), (2.6, 2.5), (2.6, 2.0), (3.2, 2.0), (3.2, 1.5), (3.7, 1.5), (3.7, 1.0), (4.4, 1.0), (4.4, 0.45), (-5.0, 0.45),
]


def build_root_wall_b(lod: int, name: str) -> bpy.types.Object:
    s = C.Builder()
    stepped_wall(s, "Limestone", B_PROFILE, 0.0, 0.9)
    s.box("LimestoneDark", (0.42, 0, 0.225), (1.14, 10.3, 0.45))
    # a bench-high offset course the whole length: the wall steps forward at its foot
    s.box("LimestoneCarved", (-0.14, -1.2, 0.62), (0.3, 7.4, 0.34))
    s.box("LimestoneCarved", (0.42, -5.0, 1.6), (1.2, 0.74, 3.2))
    s.box("LimestoneCarved", (0.42, -5.0, 3.31), (1.38, 0.92, 0.22))
    s.box("LimestoneCarved", (0.42, -5.0, 3.62), (0.9, 0.56, 0.4), taper=0.3)
    y0, y1, top = -4.63, 2.6, 2.5
    yc, ln = (y0 + y1) / 2, y1 - y0
    s.box("TileDeep", (0.45, yc, top + 0.04), (0.98, ln, 0.08))
    s.box("TileTurquoise", (0.45, yc, top + 0.21), (0.94, ln, 0.26))
    s.box("LimestoneCarved", (0.45, yc, top + 0.45), (1.14, ln + 0.06, 0.22))
    if lod == 0:
        n = int(ln / 0.8)
        for k in range(n):
            rbox(s, "TileCream", (-0.03, y0 + (k + 0.5) * ln / n, top + 0.21), (0.03, 0.15, 0.15), (math.pi / 4, 0, 0))
    # three round-headed tile niches in the face
    for yy in ((-3.4, -1.9) if lod == 0 else (-3.4,)):
        s.box("LimestoneCarved", (-0.02, yy, 1.5), (0.08, 0.96, 1.16))
        s.box("TileDeep", (-0.05, yy, 1.5), (0.06, 0.76, 0.96))
        s.box("TileTurquoise", (-0.07, yy, 1.5), (0.05, 0.56, 0.76))
    # fallen stones at the broken north end
    for (c, sz, e) in (((-0.45, 3.9, 0.2), (0.7, 0.5, 0.4), (0, 0.05, 0.5)), ((-0.25, 4.75, 0.24), (0.84, 0.5, 0.46), (0.1, 0, -0.25)), ((0.4, 4.2, 1.2), (0.86, 0.5, 0.44), (0.16, -0.1, 0.2)), ((-0.9, 4.5, 0.15), (0.46, 0.4, 0.3), (0, 0, 1.0)))[: 4 if lod == 0 else 2]:
        rbox(s, "Limestone", c, sz, e)
    # paving at the foot, heaved by the root: slabs tilt away from the hump along y = 0.4 .. 1.0
    slabs = [((-0.72, -0.62, 0.20), (1.16, 0.96, 0.12), (-0.30, 0.05, 0.03)), ((-0.74, 1.62, 0.21), (1.16, 0.98, 0.12), (0.32, -0.04, -0.04)),
             ((-0.78, -1.72, 0.07), (1.16, 1.02, 0.12), (-0.05, 0.02, 0.0)), ((-0.76, 2.74, 0.07), (1.16, 1.04, 0.12), (0.06, 0.0, 0.02)),
             ((-1.0, 0.5, 0.30), (0.5, 0.6, 0.12), (0.1, -0.5, 0.3)), ((-0.36, 0.52, 0.16), (0.44, 0.42, 0.12), (-0.5, 0.25, -0.4))]
    for (c, sz, e) in (slabs if lod == 0 else slabs[:4]):
        rbox(s, "Paving", c, sz, e)
    stone = s.build(name + "_stone", bevel=0.04 if lod == 0 else 0.0, smooth_angle=30.0)
    g = C.Builder()
    bank(g, "Moss", 0.9, 4.2, -5.5, 5.3, lambda y: 2.2 if y < 2.6 else max(0.5, 2.2 - (y - 2.6) * 1.0), nx=4 if lod == 0 else 3, ny=12 if lod == 0 else 6, seed=6)
    ground = g.build(name + "_bank", smooth_angle=70.0)
    r = C.Builder()
    up, fx = (0, 0, 1), (-1, 0, 0)
    sides, seg = (8, 0.5) if lod == 0 else (5, 1.1)
    c45 = (-0.7, 0, 0.7)
    # ROOT M: over the coping by the broken end, down the face, off the bench course and under the paving
    main = [((2.6, 3.4, 0.2), 0.34, 0.28, up), ((1.7, 2.9, 1.75), 0.38, 0.30, up), ((1.0, 2.55, 2.92), 0.40, 0.28, up), ((0.45, 2.42, 3.16), 0.44, 0.22, up),
            ((-0.19, 2.2, 2.98), 0.44, 0.21, c45), ((-0.16, 1.95, 2.5), 0.42, 0.23, fx), ((-0.04, 1.6, 1.9), 0.42, 0.25, fx), ((-0.05, 1.2, 1.2), 0.42, 0.27, fx),
            ((-0.33, 0.95, 0.84), 0.42, 0.28, c45), ((-0.62, 0.75, 0.42), 0.42, 0.32, up), ((-1.05, 0.5, 0.10), 0.38, 0.32, up), ((-1.5, 0.15, -0.3), 0.26, 0.22, up)]
    m1 = [((-0.05, 1.5, 1.75), 0.32, 0.22, fx), ((-0.04, 2.0, 1.3), 0.26, 0.18, fx), ((-0.05, 2.55, 0.85), 0.24, 0.17, fx), ((-0.2, 2.95, 0.3), 0.22, 0.16, c45),
          ((-0.6, 3.3, 0.03), 0.19, 0.14, up), ((-1.0, 3.9, -0.2), 0.1, 0.08, up)]
    m2 = [((-0.5, 0.78, 0.5), 0.3, 0.24, up), ((-0.6, 1.35, 0.3), 0.22, 0.17, up), ((-0.85, 2.1, 0.16), 0.19, 0.14, up), ((-1.0, 2.95, 0.14), 0.15, 0.11, up), ((-1.25, 3.6, -0.2), 0.09, 0.07, up)]
    # ROOT N: smaller, over the coping above a tile niche and splitting round it like two fingers
    main_n = [((2.0, -0.9, 0.3), 0.26, 0.22, up), ((1.5, -1.1, 1.8), 0.30, 0.24, up), ((1.0, -1.3, 2.9), 0.32, 0.22, up), ((0.42, -1.55, 3.16), 0.36, 0.18, up),
              ((-0.19, -1.8, 2.98), 0.36, 0.18, c45), ((-0.16, -1.9, 2.62), 0.36, 0.2, fx), ((-0.04, -1.9, 2.32), 0.36, 0.2, fx)]
    n1 = [((-0.04, -1.9, 2.42), 0.28, 0.18, fx), ((-0.04, -2.34, 2.16), 0.22, 0.16, fx), ((-0.04, -2.63, 1.6), 0.21, 0.16, fx), ((-0.04, -2.66, 1.05), 0.2, 0.16, fx),
          ((-0.33, -2.7, 0.84), 0.2, 0.15, c45), ((-0.55, -2.85, 0.3), 0.2, 0.15, c45), ((-0.95, -3.1, 0.02), 0.16, 0.12, up), ((-1.25, -3.5, -0.2), 0.08, 0.07, up)]
    n2 = [((-0.04, -1.9, 2.42), 0.28, 0.18, fx), ((-0.04, -1.5, 2.18), 0.22, 0.16, fx), ((-0.04, -1.18, 1.6), 0.21, 0.16, fx), ((-0.04, -1.12, 1.05), 0.2, 0.16, fx),
          ((-0.33, -1.02, 0.84), 0.2, 0.15, c45), ((-0.6, -0.85, 0.3), 0.2, 0.15, c45), ((-1.0, -0.95, 0.02), 0.16, 0.12, up), ((-1.3, -1.3, -0.2), 0.08, 0.07, up)]
    _root_set(r, main, [m1, m2] if lod == 0 else [m2], sides, seg)
    _root_set(r, main_n, [n1, n2], sides, seg)
    roots = r.build(name + "_roots", smooth_angle=80.0, merge=0.0)
    moss_root_faces(roots)
    obj = C.join([stone, ground, roots], name)
    me = obj.data
    for v in me.vertices:
        v.co.x = -v.co.x
    me.flip_normals()
    me.update()
    return obj


def finish_wall(obj: bpy.types.Object, height: float, seed: int) -> None:
    C.paint(obj, C.weathering(0.0, height, seed=seed, damp=0.30, moss=0.42, bleach=0.08))
    paint_roots(obj)
    paint_tiles(obj, seed)

    def bank_fn(co, n, m):
        if m == "Moss":
            k = 0.62 + 0.30 * C.fbm(co.x * 0.25, co.y * 0.25, 0, 2, seed + 4)
            return (k * 0.9, k, k * 0.8)
        if m == "Rock":
            k = 0.55 + 0.2 * C.fbm(co.x * 0.6, co.y * 0.6, co.z, 2, seed + 7)
            return (k, k * 0.86, k * 0.70)  # damp earth
        return (1, 1, 1)

    C.paint(obj, bank_fn, {"Moss", "Rock"})


# ------------------------------------------------------------------------------------------------
# RillRail : an 8 m module along +Y. Pivot at its start, on the ground, on the trough's centre line.
# The trough spans x = -0.45 .. +0.45; the railing stands on the +X side (the path side when the module
# is placed LEFT of the path at x = -4.6; mirror in X for the right-hand run).


def build_rill(lod: int, name: str) -> bpy.types.Object:
    s = C.Builder()
    L = 8.0
    if lod == 0:
        # trough: U section as one prism (no end caps: modules chain)
        u_prof = [(-0.45, 0.0), (0.45, 0.0), (0.45, 0.5), (0.31, 0.5), (0.31, 0.27), (-0.31, 0.27), (-0.31, 0.5), (-0.45, 0.5)]
        s.prism("Limestone", [(-x, z) for x, z in reversed(u_prof)], (0, 0, 0), (0, L, 0), cap=True)
        for x in (-0.38, 0.38):
            s.box("LimestoneCarved", (x, L / 2, 0.525), (0.2, L, 0.05))
        # tile inlay on the path-side face, between little carved pilasters every 2 m
        for k in range(5):
            y = k * 2.0
            if 0 < k < 4:
                s.box("LimestoneCarved", (0.46, y, 0.25), (0.05, 0.2, 0.5))
        t = C.Builder()
        for k in range(4):
            y = k * 2.0 + 1.0
            t.box("TileDeep", (0.455, y, 0.27), (0.03, 1.72, 0.28))
            t.box("TileTurquoise", (0.465, y, 0.27), (0.03, 1.60, 0.19))
            for d in (-0.5, 0.0, 0.5):
                rbox(t, "TileCream", (0.478, y + d, 0.27), (0.02, 0.1, 0.1), (math.pi / 4, 0, 0))
        tiles = t.build(name + "_tiles", smooth_angle=30.0)
        stone = C.join([s.build(name + "_stonework", bevel=0.012, smooth_angle=30.0), tiles], name + "_stone")
    else:
        s.box("Limestone", (0, L / 2, 0.275), (0.9, L, 0.55))
        s.box("TileTurquoise", (0.455, L / 2, 0.27), (0.02, L - 0.4, 0.19))
        stone = s.build(name + "_stone", smooth_angle=30.0)
    m = C.Builder()
    zw = 0.45 if lod == 0 else 0.56
    hw = 0.31 if lod == 0 else 0.30
    n = 4 if lod == 0 else 1
    m.strip("Water", [(-hw, L * i / n, zw) for i in range(n + 1)], [(hw, L * i / n, zw) for i in range(n + 1)])
    # --- railing
    xr = 0.66
    sides = 4 if lod == 0 else 3
    posts = (0.0, 4.0)
    for y in posts:
        if lod == 0:
            m.box("Iron", (xr, y, 0.53), (0.06, 0.06, 1.06))
            m.box("Iron", (xr, y, 0.03), (0.14, 0.14, 0.06))
            m.lathe("Brass", [(0.0, 1.06), (0.05, 1.08), (0.055, 1.12), (0.03, 1.16), (0.0, 1.19)], segments=6, centre=(xr, y, 0))
        else:
            m.box("Iron", (xr, y, 0.53), (0.06, 0.06, 1.06))
    m.tube("Brass", [(xr, 0, 1.05), (xr, L, 1.05)], 0.028, sides=6 if lod == 0 else 3, caps=False)
    m.tube("Iron", [(xr, 0, 0.14), (xr, L, 0.14)], 0.016, sides=4 if lod == 0 else 3, caps=False)
    # branching balusters: a stem that forks into two or three ribs under the brass rail
    count = 16
    for k in range(count):
        y = (k + 0.5) * L / count
        if any(abs(y - p) < 0.12 for p in posts):
            continue
        three = k % 3 == 1
        zf = 0.52 if three else 0.60
        spread = 0.19 if three else 0.16
        m.tube("Iron", [(xr, y, 0.14), (xr, y, zf)], 0.013, sides=sides, caps=False)
        arms = (-1, 0, 1) if three else (-1, 1)
        for a in arms:
            if lod == 0:
                pts = [(xr, y, zf - 0.02), (xr, y + a * spread * 0.55, zf + 0.16), (xr, y + a * spread * 0.95, zf + 0.34), (xr, y + a * spread, 1.04)]
            else:
                pts = [(xr, y, zf - 0.02), (xr, y + a * spread, 1.04)]
            m.tube("Iron", pts, [0.013, 0.012, 0.011, 0.011][: len(pts)], sides=3, caps=False)
        if lod == 0:
            m.lathe("Brass", [(0.0, zf - 0.035), (0.028, zf - 0.01), (0.028, zf + 0.01), (0.0, zf + 0.035)], segments=5, centre=(xr, y, 0))
    metal = m.build(name + "_metal", smooth_angle=50.0)
    return C.join([stone, metal], name)


def finish_rill(obj: bpy.types.Object) -> None:
    def fn(co, n, m):
        if m in ("Limestone", "LimestoneCarved"):
            # damp and mossy where the water splashes and at the foot; bleached on the cap
            wet = (1 - C.smoothstep(0.0, 0.3, co.z)) * 0.26 + C.smoothstep(0.3, 0.02, abs(co.x)) * 0.25
            k = 1 - wet + 0.05 * C.fbm(co.x, co.y * 0.3, co.z, 2, 2)
            g = C.smoothstep(0.1, 0.5, C.fbm(co.x * 0.8, co.y * 0.35, co.z * 0.8, 2, 14)) * (1 - C.smoothstep(0.05, 0.45, co.z)) * 0.45
            c = (k, k * 0.995, k * 0.98)
            return C.mix(c, (0.56, 0.68, 0.40), g)
        if m.startswith("Tile"):
            k = 0.92 + 0.08 * C.fbm(co.y * 0.8, co.z * 2, 0, 2, 5)
            return (k, k, k)
        return (1, 1, 1)

    C.paint(obj, fn)


# ------------------------------------------------------------------------------------------------
# ExitGate : two pylons at x = +-5.2 on the node's Y = 0 line (the lead places the node at Y 92).
# Opening 9.1 m clear at every height below the ribs; ribs over the play lanes stay above 10.4 m.


def _rib(b: C.Builder, pts, r0: float, r1: float, sides: int, step: float = 0.5):
    P = catmull(pts, step)
    n = len(P)
    radii = [C.lerp(r0, r1, (i / (n - 1)) ** 0.8) for i in range(n)]
    # thin the stations
    keep = [0]
    acc = 0.0
    for i in range(1, n - 1):
        acc += math.degrees((P[i] - P[i - 1]).angle(P[i + 1] - P[i], 0.0))
        if acc > (14 if sides > 4 else 24):
            keep.append(i)
            acc = 0.0
    keep.append(n - 1)
    b.tube("Brass", [tuple(P[i]) for i in keep], [radii[i] for i in keep], sides=sides, caps=True)
    return P


def _bud(b: C.Builder, p, d, size: float):
    """A brass leaf-bud finial at a rib tip."""
    d = Vector(d).normalized()
    ref = Vector((0, 1, 0)) if abs(d.y) < 0.9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized()
    v = d.cross(u)
    p = Vector(p)
    pts = [p - d * size * 0.2, p + u * size * 0.34 + d * size * 0.45, p + v * size * 0.16 + d * size * 0.45, p - u * size * 0.34 + d * size * 0.45, p - v * size * 0.16 + d * size * 0.45, p + d * size * 1.25]
    faces = [(0, 2, 1), (0, 3, 2), (0, 4, 3), (0, 1, 4), (5, 1, 2), (5, 2, 3), (5, 3, 4), (5, 4, 1)]
    b.add("Brass", [tuple(q) for q in pts], faces)


def gate_ribs(sx: int):
    """Rib control points for one pylon (sx = -1 left, +1 right). Each entry: (points, r0, r1, level)."""
    X = 5.2 * sx
    inn = -sx  # direction toward the centre line
    ribs = []
    # the great rib: springs off the capital and sweeps to the crown, stopping just short of its twin
    ribs.append(([(X, 0, 8.7), (X + inn * 0.5, 0, 9.9), (X + inn * 1.7, 0.1, 10.9), (X + inn * 3.2, 0.05, 11.55), (X + inn * 4.5, -0.1, 11.8), (X + inn * 4.9, -0.2, 11.6)], 0.17, 0.05, 0))
    # two flanking ribs, forward and back
    for sy in (-1, 1):
        ribs.append(([(X, 0.3 * sy, 8.7), (X + inn * 0.3, 0.9 * sy, 9.8), (X + inn * 1.2, 1.7 * sy, 10.7), (X + inn * 2.6, 2.2 * sy, 11.2), (X + inn * 3.7, 2.1 * sy, 11.0)], 0.13, 0.04, 0))
        # forks off the great rib, curling up and out to the side
        ribs.append(([(X + inn * 1.7, 0.1, 10.9), (X + inn * 2.2, 0.7 * sy, 11.7), (X + inn * 2.9, 1.2 * sy, 12.3), (X + inn * 3.6, 1.25 * sy, 12.5)], 0.085, 0.03, 1))
        # forks off the flanking ribs
        ribs.append(([(X + inn * 1.2, 1.7 * sy, 10.7), (X + inn * 1.1, 2.5 * sy, 11.4), (X + inn * 1.5, 3.1 * sy, 11.8)], 0.07, 0.028, 1))
        ribs.append(([(X + inn * 0.3, 0.9 * sy, 9.8), (X - inn * 0.4, 1.5 * sy, 10.4), (X - inn * 0.7, 2.0 * sy, 11.2), (X - inn * 0.5, 2.2 * sy, 11.7)], 0.07, 0.028, 1))
    # an outward rib, and a twig off the great rib near the crown
    ribs.append(([(X, 0, 8.7), (X - inn * 0.7, -0.1, 9.7), (X - inn * 1.6, 0.0, 10.4), (X - inn * 2.2, 0.2, 10.5)], 0.11, 0.035, 0))
    ribs.append(([(X - inn * 0.7, -0.1, 9.7), (X - inn * 1.0, -0.8, 10.6), (X - inn * 1.5, -1.2, 11.0)], 0.06, 0.026, 1))
    ribs.append(([(X + inn * 3.2, 0.05, 11.55), (X + inn * 3.7, -0.5, 12.2), (X + inn * 4.3, -0.7, 12.5)], 0.06, 0.026, 1))
    ribs.append(([(X + inn * 0.5, 0, 9.9), (X + inn * 0.9, -0.5, 10.9), (X + inn * 1.0, -0.8, 11.8), (X + inn * 0.7, -0.9, 12.4)], 0.075, 0.028, 1))
    return ribs


def build_exit_gate(lod: int, name: str) -> bpy.types.Object:
    s = C.Builder()
    m = C.Builder()
    f = C.Builder()
    for sx in (-1, 1):
        X = 5.2 * sx
        out = sx
        # --- pylon: plinth, tapering shaft, tile bands, capital
        s.box("LimestoneDark", (X, 0, 0.4), (1.4, 2.3, 0.8))
        s.box("LimestoneCarved", (X, 0, 0.9), (1.36, 2.16, 0.2))
        s.box("Limestone", (X, 0, 4.3), (1.26, 1.96, 6.6), taper=0.86)
        s.box("LimestoneCarved", (X, 0, 7.72), (1.3, 1.9, 0.24))
        s.box("LimestoneCarved", (X, 0, 8.13), (1.1, 1.7, 0.58), taper=1.18)  # flared capital
        s.box("LimestoneCarved", (X, 0, 8.52), (1.38, 2.02, 0.2))
        s.box("LimestoneCarved", (X, 0, 8.8), (0.9, 1.2, 0.36), taper=0.6)
        for (z, h, mat, grow) in ((1.55, 0.12, "TileDeep", 0.03), (1.86, 0.5, "TileTurquoise", 0.02), (2.17, 0.12, "TileDeep", 0.03), (6.2, 0.1, "TileDeep", 0.03), (6.6, 0.7, "TileTurquoise", 0.02), (7.0, 0.1, "TileDeep", 0.03)):
            k = 1.0 - 0.14 * (z - 1.0) / 6.6  # follow the shaft's taper
            s.box(mat, (X, 0, z), (1.26 * k + grow * 2, 1.96 * k + grow * 2, h))
        if lod == 0:
            for z, k in ((1.86, 0.98), (6.6, 0.882)):
                for sy in (-1, 1):
                    for dx in (-0.3, 0.0, 0.3):
                        rbox(s, "TileCream", (X + dx, sy * (0.98 * k + 0.03), z), (0.16, 0.03, 0.16), (0, math.pi / 4, 0))
                for dy in (-0.5, 0.0, 0.5):
                    for side in (-1, 1):
                        rbox(s, "TileCream", (X + side * (0.63 * k + 0.03), dy, z), (0.03, 0.16, 0.16), (math.pi / 4, 0, 0))
        # --- branching brass ribs
        for (pts, r0, r1, level) in gate_ribs(sx):
            if lod == 1 and level == 1 and pts[0][2] > 10.5:
                continue
            P = _rib(m, pts, r0 * 1.6, r1 * 1.8, (6 if level == 0 else 5) if lod == 0 else (4 if level == 0 else 3), 0.5)
            if lod == 0:
                _bud(m, P[-1], P[-1] - P[-3], 0.56 if level == 0 else 0.42)
        m.lathe("Brass", [(0.0, 8.62), (0.52, 8.64), (0.56, 8.72), (0.4, 8.86), (0.26, 9.0), (0.0, 9.02)], segments=8 if lod == 0 else 5, centre=(X, 0, 0))
        # --- banners: a long one on the outer face, and a swallow-tailed one swung out on a brass arm
        xo = X + out * (0.66)
        rows = 6 if lod == 0 else 2
        left, right = [], []
        for i in range(rows + 1):
            z = 7.2 - 4.6 * i / rows
            bulge = 0.10 + 0.07 * math.sin(i * 1.3)
            left.append((xo + out * bulge, -0.55, z))
            right.append((xo + out * bulge, 0.55, z))
        f.strip("CoralFabric", right if sx > 0 else left, left if sx > 0 else right)
        m.tube("Brass", [(xo + out * 0.12, -0.72, 7.26), (xo + out * 0.12, 0.72, 7.26)], 0.04, sides=5 if lod == 0 else 3)
        ang = math.radians(28)
        ax, ay = out * math.cos(ang), -math.sin(ang)
        a0 = Vector((X + out * 0.6, -0.7, 7.7))
        a1 = a0 + Vector((ax, ay, 0)) * 2.3
        m.tube("Brass", [tuple(a0 - Vector((ax, ay, 0)) * 0.1), tuple(a1)], [0.05, 0.035], sides=5 if lod == 0 else 3)
        m.tube("Brass", [tuple(a0 + Vector((0, 0, -0.9))), tuple(a0 + Vector((ax, ay, 0)) * 1.0 + Vector((0, 0, -0.02)))], 0.03, sides=4 if lod == 0 else 3)
        if lod == 0:
            _bud(m, a1, (ax, ay, 0), 0.26)
        cols = 3 if lod == 0 else 1
        rows = 7 if lod == 0 else 2
        gridp = []
        for j in range(rows + 1):
            row = []
            for i in range(cols + 1):
                u = i / cols
                p = a0 + Vector((ax, ay, 0)) * (0.5 + 1.65 * u)
                drop = 5.0 * j / rows
                # swallow tail: the middle of the hem is cut up
                if j == rows:
                    drop -= 0.9 * (1 - abs(2 * u - 1))
                wave = 0.10 * math.sin(j * 1.1 + u * 2.0) * (j / rows)
                row.append((p.x - ay * wave, p.y + ax * wave, 7.66 - drop))
            gridp.append(row)
        for i in range(cols):
            f.strip("CoralFabric", [gridp[j][i] for j in range(rows + 1)], [gridp[j][i + 1] for j in range(rows + 1)])
        # --- lanterns on brass brackets, front and back, under a brass sun roundel
        for sy in (-1, 1):
            m.tube("Brass", [(X, sy * 0.86, 5.78), (X, sy * 0.93, 5.78)], 0.33, sides=10 if lod == 0 else 6)
            m.tube("Brass", [(X, sy * 0.92, 5.78), (X, sy * 0.97, 5.78)], 0.17, sides=8 if lod == 0 else 5)
            yb = sy * 0.98
            p0 = (X, yb - sy * 0.1, 4.9)
            p1 = (X, yb + sy * 0.62, 5.05)
            m.tube("Brass", [p0, (X, yb + sy * 0.3, 5.12), p1], [0.04, 0.035, 0.03], sides=4 if lod == 0 else 3)
            m.tube("Brass", [p1, (p1[0], p1[1], 4.62)], 0.012, sides=3, caps=False)
            cx, cy = p1[0], p1[1]
            L = lambda prof: [(r * 1.5, 4.62 + (z - 4.62) * 1.5) for r, z in prof]  # noqa: E731
            sg = 6 if lod == 0 else 4
            m.lathe("Brass", L([(0.2, 4.5), (0.2, 4.52), (0.16, 4.56), (0.0, 4.66)]), segments=sg, centre=(cx, cy, 0))
            m.lathe("Glow", L([(0.13, 4.12), (0.17, 4.3), (0.15, 4.5)]), segments=sg, centre=(cx, cy, 0))
            m.lathe("Brass", L([(0.0, 3.92), (0.05, 4.0), (0.17, 4.08), (0.15, 4.12)]), segments=sg, centre=(cx, cy, 0))
            if lod == 0:
                for k in range(6):
                    a = math.tau * k / 6
                    m.tube("Brass", [(cx + math.cos(a) * 0.285, cy + math.sin(a) * 0.285, 4.47), (cx + math.cos(a) * 0.25, cy + math.sin(a) * 0.25, 3.87)], 0.014, sides=3, caps=False)
    stone = s.build(name + "_stone", bevel=0.05 if lod == 0 else 0.0, smooth_angle=30.0)
    metal = m.build(name + "_metal", smooth_angle=55.0)
    cloth = f.build(name + "_cloth", smooth_angle=80.0)
    return C.join([stone, metal, cloth], name)


def build_exit_gate_shadow(name: str) -> bpy.types.Object:
    b = C.Builder()
    for sx in (-1, 1):
        X = 5.2 * sx
        b.box("Limestone", (X, 0, 4.4), (1.3, 2.0, 8.8), taper=0.86)
        for (pts, r0, r1, level) in gate_ribs(sx):
            if level == 0:
                P = catmull(pts, 1.2)
                b.tube("Brass", [tuple(p) for p in P[:: max(1, len(P) // 5)]] + [tuple(P[-1])], r0 * 1.3, sides=3, caps=False)
        b.box("CoralFabric", (X + sx * 1.7, -1.3, 5.2), (1.6, 0.05, 4.8), rot_z=-sx * math.radians(28))
    return b.build(name, smooth_angle=None)


def finish_gate(obj: bpy.types.Object) -> None:
    C.paint(obj, C.weathering(0.0, 9.0, seed=5, damp=0.24, moss=0.22, bleach=0.10))
    paint_tiles(obj, 3)

    def fn(co, n, m):
        if m == "CoralFabric":
            # sun-faded toward the hem, deeper in the folds near the rod
            k = 0.84 + 0.16 * C.smoothstep(7.4, 3.0, co.z)
            return (k, k * (0.92 + 0.08 * C.smoothstep(7.0, 3.0, co.z)), k * 0.94)
        if m == "Brass":
            k = 0.86 + 0.14 * C.smoothstep(8.5, 12.0, co.z)
            return (k, k, k * 0.96)
        return (1, 1, 1)

    C.paint(obj, fn, {"CoralFabric", "Brass"})
