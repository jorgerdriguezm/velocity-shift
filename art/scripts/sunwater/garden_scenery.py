"""Skyline rock towers and the dressing kit (vines, ferns, flower bed, shrubs) of the Sunwater garden."""
from __future__ import annotations

import math
import random

import bpy
from mathutils import Vector

from . import common as C
from . import garden_tree as GT
from . import textures_leaf as TL

# ------------------------------------------------------------------------------------------------
# karst towers: silhouette first. Undercut foot, stepped strata, shoulders, a flat-ish wooded top.

TOWERS = {
    # name: list of pillars (height, radius, offset xy, lean xy as a fraction of height, profile [(f, r)], seed)
    "RockTower_A": [  # 70 m, the leaning one
        (70.0, 11.0, (0.0, 0.0), (0.21, -0.07), [(0, 0.82), (0.05, 0.60), (0.12, 0.90), (0.28, 1.0), (0.46, 0.76), (0.60, 0.90), (0.78, 0.74), (0.92, 0.64), (1.0, 0.50)], 3),
    ],
    "RockTower_B": [  # 110 m, a pillar with a shoulder spire fused to it
        (110.0, 12.5, (0.0, 0.0), (-0.05, 0.03), [(0, 0.80), (0.04, 0.60), (0.10, 0.94), (0.22, 1.0), (0.40, 0.80), (0.55, 0.90), (0.72, 0.64), (0.86, 0.70), (0.95, 0.56), (1.0, 0.42)], 11),
        (62.0, 7.6, (12.5, -3.5), (0.10, 0.02), [(0, 0.86), (0.06, 0.66), (0.16, 0.96), (0.36, 1.0), (0.58, 0.78), (0.8, 0.82), (0.94, 0.6), (1.0, 0.44)], 12),
    ],
    "RockTower_C": [  # 150 m, the grand one: waisted stem, overhanging head
        (150.0, 12.6, (0.0, 0.0), (0.035, 0.05), [(0, 0.80), (0.03, 0.60), (0.08, 0.92), (0.20, 1.0), (0.36, 0.84), (0.50, 0.74), (0.62, 0.78), (0.74, 0.94), (0.86, 0.98), (0.94, 0.84), (1.0, 0.62)], 23),
        (54.0, 6.0, (-11.0, 5.0), (-0.06, -0.03), [(0, 0.9), (0.08, 0.7), (0.2, 1.0), (0.5, 0.86), (0.8, 0.7), (1.0, 0.45)], 24),
    ],
}


def _prof(profile, f):
    for (f0, r0), (f1, r1) in zip(profile, profile[1:]):
        if f0 <= f <= f1:
            t = (f - f0) / (f1 - f0)
            t = t * t * (3 - 2 * t)
            return r0 + (r1 - r0) * t
    return profile[-1][1]


def _pillar(b: C.Builder, spec, n_theta: int, coarse: bool, ledges: list):
    """One karst pillar: tall cliff bands between a few real ledges and overhangs, with gullies running
    up it so the plan is a cluster of columns rather than a drum. LOD1 keeps the same beds (so the
    silhouette does not pop) and only thins the ring."""
    H, R, off, lean, profile, seed = spec
    rnd = random.Random(seed)
    zs = [0.0]
    while zs[-1] < H * 0.985:
        zs.append(min(H, zs[-1] + rnd.choice((0.04, 0.06, 0.09, 0.13, 0.17)) * H))
    if len(zs) > 2 and H - zs[-2] < 0.03 * H:
        del zs[-2]
    zs[-1] = H
    ph = [rnd.uniform(0, math.tau) for _ in range(4)]
    amp = [rnd.uniform(0.10, 0.18), rnd.uniform(0.07, 0.13), rnd.uniform(0.03, 0.07)]
    gull = [(rnd.uniform(0, math.tau), rnd.uniform(0.14, 0.26), rnd.uniform(0.20, 0.36), rnd.uniform(-0.6, 0.6)) for _ in range(rnd.choice((3, 4, 4)))]

    def outline(th, f):
        o = 1 + amp[0] * math.cos(2 * th + ph[0] + f * 1.4) + amp[1] * math.cos(3 * th + ph[1] - f * 2.2) + amp[2] * math.cos(5 * th + ph[2] + f * 3.0)
        for (a_, d_, w_, tw) in gull:
            dd = (th - a_ - tw * f + math.pi) % math.tau - math.pi
            o -= d_ * math.exp(-((dd / w_) ** 2))
        return o

    def centre(z):
        f = z / H
        return (off[0] + lean[0] * H * f**1.35, off[1] + lean[1] * H * f**1.35)

    n_s = len(zs) - 1
    mult, shift = [], []
    m_, sh = 1.0, (0.0, 0.0)
    for i in range(n_s):
        u = rnd.random()
        jx, jy = rnd.uniform(-0.04, 0.04) * R, rnd.uniform(-0.04, 0.04) * R
        if i > 0 and u < 0.44:
            m_ = max(0.80, m_ - rnd.uniform(0.08, 0.16))  # a ledge: the cliff above stands back
            sh = (jx, jy)
        elif i > 0 and u < 0.66:
            m_ = min(1.12, m_ + rnd.uniform(0.06, 0.12))  # an overhang
            sh = (jx, jy)
        mult.append(m_)
        shift.append(sh)
    rings = []
    rnd_bed = random.Random(seed + 1000)
    for i in range(n_s):
        z0, z1 = zs[i], zs[i + 1]
        tone = 0.82 + 0.18 * rnd.random() + 0.08 * (z0 / H)
        # bedding inside a cliff band: shallow in-and-out courses with their own tone (LOD0 only)
        n_sub = 1 if coarse else max(1, round((z1 - z0) / (0.042 * H)))

        def ring_at(zz, extra):
            f = zz / H
            c = centre(zz)
            r = R * _prof(profile, f) * mult[i] * (1 + extra)
            return [(c[0] + shift[i][0] + math.cos(math.tau * k / n_theta) * r * outline(math.tau * k / n_theta, f),
                     c[1] + shift[i][1] + math.sin(math.tau * k / n_theta) * r * outline(math.tau * k / n_theta, f), zz) for k in range(n_theta)]

        def bed(j):
            return 0.0 if j in (0, n_sub) else (0.022 if j % 2 else -0.012)

        for j in range(n_sub):
            za, zb = z0 + (z1 - z0) * j / n_sub, z0 + (z1 - z0) * (j + 1) / n_sub
            t2 = tone * (1.0 if n_sub == 1 else 0.93 + 0.12 * rnd_bed.random())
            rings.append((ring_at(za, bed(j)), ring_at(zb, bed(j + 1)), (t2, t2 * 0.985, t2 * 0.95), i))
        if i > 0 and mult[i] < mult[i - 1] - 0.03 and 0.08 < z0 / H < 0.97:
            f = z0 / H
            r_up = R * _prof(profile, f) * mult[i]
            r_lo = R * _prof(profile, f) * mult[i - 1]
            ledges.append((z0, (centre(z0)[0] + shift[i][0], centre(z0)[1] + shift[i][1]), r_up, r_lo, outline, f, seed + i))
    faces = [(k, (k + 1) % n_theta, n_theta + (k + 1) % n_theta, n_theta + k) for k in range(n_theta)]
    for q, (r0, r1, tint, i) in enumerate(rings):
        b.add("Rock", [tuple(p) for p in r0 + r1], faces, tint=tint)
        if q + 1 < len(rings) and rings[q + 1][3] != i and (mult[i + 1] != mult[i]):
            nxt = rings[q + 1][0]
            lighter = mult[i + 1] < mult[i]  # a ledge top catches the light; the soffit of an overhang does not
            b.add("Rock", [tuple(p) for p in r1 + nxt], faces, tint=tuple(t * (1.08 if lighter else 0.8) for t in tint))
    top = rings[-1][1]
    c = centre(H)
    verts = [tuple(p) for p in top] + [(c[0] + shift[-1][0], c[1] + shift[-1][1], H + R * 0.06)]
    b.add("Rock", verts, [(k, (k + 1) % n_theta, n_theta) for k in range(n_theta)], tint=(1.0, 0.98, 0.92))
    ledges.append((H, (c[0] + shift[-1][0], c[1] + shift[-1][1]), 0.0, R * profile[-1][1] * mult[-1] * 0.9, outline, 1.0, seed + 99))


def _tuft(b: C.Builder, p, r, h, seg, mat="FoliageJade", tint=(0.8, 0.9, 0.8), seed=0):
    verts = [(p[0], p[1], p[2] + h)]
    rows = 2 if seg > 4 else 1
    for j in range(1, rows + 1):
        a_ = j / rows
        for k in range(seg):
            a = math.tau * (k + 0.5 * j) / seg
            rr = r * math.sin(a_ * math.pi / 2) * (0.85 + 0.3 * C.noise3(k * 1.7, j, seed))
            verts.append((p[0] + math.cos(a) * rr, p[1] + math.sin(a) * rr, p[2] + h * math.cos(a_ * math.pi / 2) - (0.25 * h if j == rows else 0)))
    faces = [(0, 1 + k, 1 + (k + 1) % seg) for k in range(seg)]
    if rows == 2:
        faces += [(1 + k, 1 + seg + k, 1 + seg + (k + 1) % seg, 1 + (k + 1) % seg) for k in range(seg)]
    b.add(mat, verts, faces, tint=tint)


def build_rock_tower(name: str, lod: int) -> bpy.types.Object:
    b = C.Builder()
    ledges: list = []
    n_theta = 22 if lod == 0 else 10
    specs = TOWERS[name]
    for spec in specs:
        _pillar(b, spec, n_theta if spec is specs[0] else max(7, int(n_theta * 0.7)), coarse=(lod == 1), ledges=ledges)
    rnd = random.Random(len(name) * 13 + 5)
    cards = []
    # woods on the tops, tufts and clinging trees on the ledges
    for (z, c, r_in, r_out, outline, f, seed) in ledges:
        top = r_in == 0.0
        pick = rnd.choice((1, 2, 2, 3))
        n = (5 if lod == 0 else 3) if top else (pick if lod == 0 else min(pick, 1))
        for k in range(n):
            th = rnd.uniform(0, math.tau)
            if top:
                rr = r_out * rnd.uniform(0.0, 0.7) * outline(th, f)
                size = rnd.uniform(4.0, 6.5)
            else:
                rr = (r_in * 1.0 + (r_out - r_in) * 0.7) * outline(th, f)
                size = rnd.uniform(3.2, 5.2)
            p = (c[0] + math.cos(th) * rr, c[1] + math.sin(th) * rr, z - size * 0.16)
            g = 0.8 + 0.2 * rnd.random()
            _tuft(b, p, size, size * rnd.uniform(0.42, 0.7), 6 if lod == 0 else 4, tint=(g * 0.9, g, g * 0.82), seed=seed + k)
            if (top and k < 3) or (not top and rnd.random() < 0.5):
                h = rnd.uniform(9.0, 14.0)
                lean_v = Vector((math.cos(th), math.sin(th), 0)) * (0.0 if top else rnd.uniform(0.18, 0.4))
                cards.append((Vector(p), h, lean_v, rnd.uniform(0, math.pi)))
    rock = b.build(name + "_rock", smooth_angle=42.0, merge=0.01)
    # trees as crossed leaf cards on thin trunks
    cv = GT.Canopy()
    for (p, h, lean_v, a0) in cards:
        topp = p + Vector((0, 0, h)) + lean_v * h
        for k in range(2):
            a = a0 + k * math.pi / 2
            w = h * 0.46
            u = Vector((math.cos(a), math.sin(a), 0)) * w
            ps = [p + lean_v * h * 0.25 - u + Vector((0, 0, h * 0.25)), p + lean_v * h * 0.25 + u + Vector((0, 0, h * 0.25)), topp + u, topp - u]
            u0, v0, u1, v1 = TL.UV_JADE
            cols = [(0.36, 0.5, 0.36), (0.36, 0.5, 0.36), (0.62, 0.74, 0.46), (0.62, 0.74, 0.46)]
            cv.face("LeafCard", ps, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], cols, [Vector((0, 0, 1))] * 4)
        base = p + Vector((0, 0, -0.5))
        mid = p + lean_v * h * 0.3 + Vector((0, 0, h * 0.4))
        for k in range(3):
            a, a2 = math.tau * k / 3, math.tau * (k + 1) / 3
            r0 = 0.22
            q = [base + Vector((math.cos(a), math.sin(a), 0)) * r0, base + Vector((math.cos(a2), math.sin(a2), 0)) * r0, mid]
            nn = Vector((math.cos((a + a2) / 2), math.sin((a + a2) / 2), 0.1)).normalized()
            cv.face("Bark", q, None, [(0.8, 0.8, 0.8)] * 3, [nn] * 3)
    objs = [rock]
    if cards:
        objs.append(cv.build(name + "_trees"))
    return C.join(objs, name)


def finish_rock(obj: bpy.types.Object, height: float) -> None:
    def fn(co, n, m):
        if m != "Rock":
            return (1, 1, 1)
        f = co.z / height
        k = 0.84 + 0.16 * f  # paler, sun-bleached toward the top; darker in the haze below
        k *= 1 - 0.34 * C.smoothstep(0.15, 0.85, -n.z)  # undersides of overhangs
        ang = math.atan2(co.y, co.x)
        streak = C.smoothstep(0.15, 0.6, C.fbm(ang * 3.0, co.z * 0.012, 1.0, 2, 4))  # tall water stains
        k *= 1 - 0.16 * streak
        c = (k, k * 0.99, k * 0.96)
        green = C.smoothstep(0.45, 0.9, n.z) * 0.6
        return C.mix(c, (0.55, 0.68, 0.42), green)

    C.paint(obj, fn, {"Rock"})


# ------------------------------------------------------------------------------------------------
# dressing kit


def _vine_card(cv: GT.Canopy, x, y, ztop, w, h, yaw, cell, rnd, bow=0.18, tone=1.0):
    """A hanging card: stems at the top (V = top of the cell), bowed out from the wall."""
    u0, v0, u1, v1 = cell
    if rnd.random() < 0.5:
        u0, u1 = u1, u0
    ux, uy = math.cos(yaw) * w * 0.5, math.sin(yaw) * w * 0.5
    nrm = Vector((-math.sin(yaw), math.cos(yaw), 0.35)).normalized()
    rows = [(0.0, 0.0), (0.5, bow), (1.0, bow * 0.35)]
    pts = []
    for (f, out) in rows:
        z = ztop - h * f
        for sgn in (-1, 1):
            pts.append((Vector((x + sgn * ux - math.sin(yaw) * out, y + sgn * uy + math.cos(yaw) * out, z)), (u0 if sgn < 0 else u1, v1 - (v1 - v0) * f)))
    for j in range(2):
        a, b_, c, d = pts[j * 2], pts[j * 2 + 1], pts[j * 2 + 3], pts[j * 2 + 2]
        quad = [d, c, b_, a]
        cols = []
        for (p, _) in quad:
            f = (ztop - p.z) / h
            g = (0.50 + 0.36 * f) * tone
            cols.append((g * 0.92, g, g * 0.72))
        cv.face("LeafCard", [q[0] for q in quad], [q[1] for q in quad], cols, [nrm] * 4)


def build_hanging_vine(name: str, width: float, drop: float, seed: int) -> bpy.types.Object:
    """A curtain of vine cards. Pivot at the top centre; hangs toward -Z; the wall is the XZ plane and
    +Y points out of it (cards stand 5..50 cm proud)."""
    rnd = random.Random(seed)
    cv = GT.Canopy()
    n_str = max(4, round(width / 0.42))
    for k in range(n_str):
        x = (k + 0.5) / n_str * width - width / 2 + rnd.uniform(-0.12, 0.12)
        edge = abs(x) / (width / 2)
        reach = drop * (1.0 - 0.5 * edge**1.5 * rnd.uniform(0.4, 1.0)) * rnd.uniform(0.6, 1.0)
        if k % 3 == 1:
            reach = drop * rnd.uniform(0.92, 1.0)  # some strands go the whole way
        z = 0.15 + rnd.uniform(-0.1, 0.1)
        y = 0.10 + 0.13 * (k % 3) + rnd.uniform(-0.03, 0.03)
        depth = 0
        while -z < reach - 0.5:
            h = min(rnd.uniform(2.2, 3.1), reach + z + 0.25)
            if h < 0.9:
                break
            narrow = rnd.random() < 0.2
            w = rnd.uniform(1.0, 1.4) * (0.36 if narrow else 1.0)
            tone = (0.80 + 0.26 * rnd.random()) * (0.86 + 0.14 * min(1.0, depth / 2))
            _vine_card(cv, x + rnd.uniform(-0.14, 0.14), y, z, w, h, rnd.uniform(-0.35, 0.35), TL.UV_VINE_MAIN if narrow else TL.UV_VINE, rnd, bow=rnd.uniform(0.06, 0.22), tone=tone)
            z -= h * rnd.uniform(0.58, 0.8)
            y = max(0.05, y - 0.03)
            depth += 1
    # the mass spilling over the top of the wall
    cl = GT.Clump("vine", 0, 0.2, 0.2, width * 0.6, 0.6, 0.5, 1, 1, seed)
    for k in range(max(4, round(width * 2.2))):
        x = (k + 0.5) / max(4, round(width * 2.2)) * width - width / 2
        base = Vector((x + rnd.uniform(-0.15, 0.15), 0.05, rnd.uniform(-0.1, 0.15)))
        vdir = Vector((rnd.uniform(-0.5, 0.5), rnd.uniform(0.2, 0.8), rnd.uniform(0.3, 0.9))).normalized()
        GT.add_card(cv, cl, base, vdir, Vector((0, 1, 0.5)), rnd.uniform(0.9, 1.3), rnd.uniform(0.9, 1.3), TL.UV_JADE, rnd, "arch", simple=False, guard=False)
    return cv.build(name)


def build_fern(name: str, seed: int, fronds: int, length: float, upright: float) -> bpy.types.Object:
    """Ground fern, a fountain of fronds ~0.9 m tall and ~2 m across. Pivot at the crown on the ground."""
    rnd = random.Random(seed)
    cv = GT.Canopy()
    u0, v0, u1, v1 = TL.UV_FERN_ONLY
    ga = math.pi * (3 - math.sqrt(5))
    for k in range(fronds):
        a = k * ga + rnd.uniform(-0.25, 0.25)
        f = k / max(1, fronds - 1)
        L = length * (0.72 + 0.4 * f) * rnd.uniform(0.9, 1.1)
        shade = 0.82 + 0.18 * rnd.random()
        rise = upright * (1.0 - 0.55 * f) * rnd.uniform(0.85, 1.15)  # inner fronds stand, outer ones lie out
        w = L * rnd.uniform(0.62, 0.78)
        d = Vector((math.cos(a), math.sin(a), 0))
        side = Vector((-math.sin(a), math.cos(a), 0))
        # an arc that starts climbing at `rise` and bends over until the tip points below the horizon
        droop = rnd.uniform(0.25, 0.5)
        stations = [(Vector((0, 0, 0.03)), 0.0)]
        pos = Vector((0, 0, 0.03))
        for i in range(3):
            tm = (i + 0.5) / 3
            ang = rise * (1 - 1.5 * tm**3) - (droop if i == 2 else 0.0)  # stands, then arches over late: a fountain
            pos = pos + (d * math.cos(ang) + Vector((0, 0, math.sin(ang)))) * (L / 3)
            pos.z = max(0.04, pos.z)
            stations.append((pos.copy(), (i + 1) / 3))
        for i in range(3):
            (c0, t0), (c1, t1) = stations[i], stations[i + 1]
            hw0 = hw1 = w * 0.5
            ps = [c0 - side * hw0, c0 + side * hw0, c1 + side * hw1, c1 - side * hw1]
            uv = [(u0, v0 + (v1 - v0) * t0), (u1, v0 + (v1 - v0) * t0), (u1, v0 + (v1 - v0) * t1), (u0, v0 + (v1 - v0) * t1)]
            cols = []
            for p, t in ((ps[0], t0), (ps[1], t0), (ps[2], t1), (ps[3], t1)):
                g = (0.60 + 0.40 * t) * shade
                cols.append((g * 0.9, g, g * 0.68))
            nn = (Vector((0, 0, 1)) * 0.75 + d * 0.3).normalized()
            cv.face("LeafCard", ps, uv, cols, [nn] * 4)
    return cv.build(name)


def build_shrub(name: str, height: float, seed: int) -> bpy.types.Object:
    """Rounded card shrub. Pivot at the base centre."""
    rnd = random.Random(seed)
    cv = GT.Canopy()
    r = height * 0.56
    cl = GT.Clump(name, 0, 0, height * 0.52, r, r * 0.94, height * 0.5, 1, 1, seed)
    GT._blob(cv, cl, cl.c - Vector((0, 0, height * 0.04)), Vector((cl.r.x * 0.68, cl.r.y * 0.68, cl.r.z * 0.74)), "FoliageJade", 8, 4, (1.25, 1.25, 1.2), seed, flat_bottom=1.0)
    off = Vector((GT.SUN.x * r * 0.35, GT.SUN.y * r * 0.35, cl.r.z * 0.38))
    GT._blob(cv, cl, cl.c + off, Vector((r * 0.44, r * 0.44, cl.r.z * 0.44)), "FoliageLight", 6, 3, (1.5, 1.35, 1.2), seed + 2)
    n = int(26 + height * 22)
    ga = math.pi * (3 - math.sqrt(5))
    lobes = cl.lobes
    for k in range(n):
        lc, lr = lobes[k % len(lobes)]
        zz = 1 - 1.55 * ((k + 0.5) / n)
        rr = math.sqrt(max(0.0, 1 - zz * zz))
        a = k * ga
        d = Vector((rr * math.cos(a), rr * math.sin(a), zz))
        p = lc + Vector((d.x * lr.x, d.y * lr.y, d.z * lr.z)) * rnd.uniform(0.82, 1.0)
        p.z = max(0.12, p.z)
        jit = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-1, 1)))
        nd = (d + jit * 0.4).normalized()
        flow = (p - Vector((0, 0, height * 0.25)))
        flow = (flow - nd * flow.dot(nd)).normalized() + jit * 0.35 + Vector((0, 0, 0.15))
        size = height * rnd.uniform(0.40, 0.56)
        lit = d.dot(GT.SUN) > 0.25
        cell = TL.UV_NEW if (lit and rnd.random() < 0.6) else TL.UV_JADE
        GT.add_card(cv, cl, p - flow.normalized() * size * 0.42, flow, nd, size * rnd.uniform(0.85, 1.1), size, cell, rnd, "cup", simple=(k % 3 != 0), guard=False)
    return cv.build(name)


def build_flower_bed(name: str, seed: int) -> bpy.types.Object:
    """A 3 x 1.2 m bed (long axis X) of jade leaves with coral blossom. Pivot at the centre on the ground."""
    rnd = random.Random(seed)
    cv = GT.Canopy()
    cl = GT.Clump(name, 0, 0, 0.30, 1.55, 0.66, 0.42, 1, 1, seed)
    GT._blob(cv, cl, Vector((0, 0, 0.12)), Vector((1.42, 0.54, 0.34)), "FoliageJade", 10, 3, (1.3, 1.3, 1.25), seed, flat_bottom=0.3)
    flowers = []
    rows = (-0.42, -0.14, 0.14, 0.42)
    for ri, y in enumerate(rows):
        n = 7 if ri % 2 == 0 else 6
        for k in range(n):
            x = (k + 0.5) / n * 2.8 - 1.4 + rnd.uniform(-0.1, 0.1)
            base = Vector((x, y + rnd.uniform(-0.06, 0.06), 0.03))
            yaw = rnd.uniform(-0.9, 0.9)
            lean = Vector((math.sin(yaw) * 0.25, (0.28 if y > 0 else -0.28) + rnd.uniform(-0.15, 0.15), 1.0)).normalized()
            nd = Vector((math.sin(yaw), -math.cos(yaw) if y <= 0 else math.cos(yaw), 0.25))
            kind = rnd.random()
            if kind < 0.42:
                cell, w, h = TL.UV_BLOSSOM_ONLY, 0.52, rnd.uniform(0.80, 1.0)
            elif kind < 0.72:
                cell, w, h = TL.UV_JADE, rnd.uniform(0.7, 0.9), rnd.uniform(0.62, 0.8)
            else:
                cell, w, h = TL.UV_FERN_ONLY, rnd.uniform(0.8, 1.0), rnd.uniform(0.66, 0.82)
            tone = 0.86 + 0.24 * rnd.random()
            warm = cell is TL.UV_BLOSSOM_ONLY

            def colour(p, tone=tone, warm=warm):
                g = (0.55 + 0.45 * C.clamp01(p.z / 0.8)) * tone
                return (min(1.0, g * (1.0 if warm else 0.86)), min(1.0, g), min(1.0, g * (0.9 if warm else 0.64)))

            GT.add_card(cv, cl, base, lean, nd, w, h, cell, rnd, "cup", simple=True, guard=False, colour=colour)
            if cell is TL.UV_JADE and rnd.random() < 0.75:
                flowers.append(base + lean * h * rnd.uniform(0.72, 0.95) + Vector((rnd.uniform(-0.15, 0.15), rnd.uniform(-0.08, 0.08), 0)))
    # coral blossom as small five-petal cups (real geometry, `Blossom` material)
    for p in flowers:
        r = rnd.uniform(0.07, 0.11)
        tilt = Vector((rnd.uniform(-0.4, 0.4), rnd.uniform(-0.4, 0.4), 1)).normalized()
        ref = tilt.cross(Vector((1, 0, 0))).normalized()
        bi = tilt.cross(ref)
        a0 = rnd.uniform(0, 1)
        g = 0.85 + 0.15 * rnd.random()
        for k in range(5):
            a = a0 + math.tau * k / 5
            a1 = a + math.tau / 5 * 0.82
            q = [p, p + (ref * math.cos(a) + bi * math.sin(a)) * r + tilt * r * 0.35, p + (ref * math.cos(a1) + bi * math.sin(a1)) * r + tilt * r * 0.35]
            cv.face("Blossom", q, None, [(g * 0.8, g * 0.62, g * 0.5), (g, g, g), (g, g, g)], [tilt] * 3)
    return cv.build(name)
