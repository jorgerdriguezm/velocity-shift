"""Glasshouse set pieces: portico column, cradle tree, gallery wheel + frame, petal ring + petals, pipes.

Every function returns Builders in the piece's OWN local frame (see each docstring for the origin)."""
from __future__ import annotations

import math
import sys
from pathlib import Path

from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunwater import common as C  # noqa: E402
from sunwater import glasshouse_kit as K  # noqa: E402

V = Vector
PI = math.pi
TAU = 2 * PI
pick = K.pick


# ====================================================================================================
# Portico column: origin at base centre. Shaft to z = 14, limbs to z ~ 25, canopy ~ 12 m across.

COL_LIMBS = [  # azimuth deg, reach (m), tip height, leaf length
    (8, 4.3, 23.6, 5.2),
    (63, 3.2, 25.0, 4.4),
    (121, 4.6, 22.6, 5.4),
    (176, 3.5, 24.4, 4.6),
    (238, 4.4, 23.2, 5.0),
    (297, 3.4, 24.8, 4.7),
]
COL_SHAFT_R0, COL_SHAFT_R1 = 1.32, 1.1
COL_SHAFT_Z0, COL_SHAFT_Z1 = 3.35, 13.3


def _shaft_r(z):
    f = (z - COL_SHAFT_Z0) / (COL_SHAFT_Z1 - COL_SHAFT_Z0)
    return COL_SHAFT_R0 + (COL_SHAFT_R1 - COL_SHAFT_R0) * f - 0.035 * math.sin(PI * f) * -1.0


def leaf(p: C.Builder, g: C.Builder | None, base, direction, up, length, width, lod, seed=0, cup=0.18, glass=True):
    """A brass-framed glass leaf: midrib, rim, branching veins, glass panes between."""
    d = V(direction).normalized()
    upv = (V(up) - d * V(up).dot(d)).normalized()
    side = d.cross(upv)
    base = V(base)
    n = pick(lod, 6, 3, 3)

    def pt(f, u):
        w = width * 0.5 * (math.sin(PI * f ** 0.78) ** 0.9) * u
        lift = cup * length * (f * f) * 0.6 + abs(u) * cup * width * 0.5 * math.sin(PI * f)
        droop = -0.1 * length * f ** 3
        return base + d * (length * f) + side * w + upv * (lift + droop)

    fs = [i / n for i in range(n + 1)]
    mid = [pt(f, 0) for f in fs]
    left = [pt(f, 1) for f in fs]
    right = [pt(f, -1) for f in fs]
    if lod == 2:
        K.face(p, "Brass", [mid[0], left[n // 2], mid[-1]], upv)
        K.face(p, "Brass", [mid[0], right[n // 2], mid[-1]], upv)
        return
    K.sweep(p, "Brass", mid, K.lerp_list(0.2, 0.07, n), K.lerp_list(0.24, 0.08, n), side=side, chamfer=pick(lod, 0.04, 0))
    for rim in (left, right):
        K.sweep(p, "Brass", rim, 0.09, 0.12, side=side, caps=False)
    if lod == 0:
        for k in (2, 4):
            for rim in (left, right):
                a = mid[k - 1]
                e = rim[min(n, k + 1)]
                K.sweep(p, "Brass", [a, a.lerp(e, 0.5) + upv * 0.03, e], 0.06, 0.08, side=side, caps=False)
    if glass and g is not None:
        for rim, sgn in ((left, 1), (right, -1)):
            for i in range(n):
                q = [mid[i], rim[i], rim[i + 1], mid[i + 1]]
                if i == 0:
                    q = [mid[0], rim[1], mid[1]]
                elif i == n - 1:
                    q = [mid[i], rim[i], mid[i + 1]]
                K.glass_quad(g, q, upv, seed * 31 + i * 3 + sgn)


def portico_column(lod: int):
    """Returns (plain, bevelled, glass) builders. lod 3 = shadow proxy."""
    p, b, g = C.Builder(), C.Builder(), C.Builder()
    shadow = lod == 3
    if shadow:
        p.lathe("Limestone", [(1.8, 0.0), (1.55, 3.3), (1.3, 3.4), (1.1, 13.3), (1.5, 14.3)], 8, (0, 0, 0))
    seg = pick(lod, 24, 12, 10)
    if not shadow:
        # --- base: plinth drum, torus mouldings, tiled dado, cornice --------------------------------
        if lod == 0:
            b.lathe("LimestoneDark", [(1.8, 0.0), (1.8, 0.46), (1.72, 0.54)], 12, (0, 0, 0))
            base = [(1.72, 0.54), (1.72, 0.6), (1.78, 0.68), (1.8, 0.8), (1.76, 0.92), (1.66, 0.98), (1.58, 1.0), (1.55, 1.06), (1.58, 1.14), (1.66, 1.2), (1.66, 1.3), (1.56, 1.36), (1.5, 1.44)]
            p.lathe("LimestoneCarved", base, seg, (0, 0, 0))
            p.lathe("LimestoneCarved", [(1.5, 1.44), (1.5, 2.9), (1.58, 2.98), (1.66, 3.02), (1.7, 3.12), (1.66, 3.22), (1.52, 3.28), (1.4, 3.3), (1.36, 3.36)], seg, (0, 0, 0))
            for i in range(8):
                a0 = TAU * i / 8 + math.radians(6.5)
                a1 = TAU * (i + 1) / 8 - math.radians(6.5)
                K.cyl_wall(p, "TileTurquoise", (0, 0, 0), 1.53, 1.66, 2.72, a0, a1, 3)
                K.cyl_wall(p, "TileDeep", (0, 0, 0), 1.545, 1.56, 1.66, a0, a1, 3)
                K.cyl_wall(p, "TileDeep", (0, 0, 0), 1.545, 2.72, 2.82, a0, a1, 3)
                am = (a0 + a1) / 2
                c0 = V((1.56 * math.cos(am), 1.56 * math.sin(am), 2.19))
                tv = V((-math.sin(am), math.cos(am), 0))
                K.face(p, "TileCream", [c0 - tv * 0.24, c0 + V((0, 0, 0.36)), c0 + tv * 0.24, c0 - V((0, 0, 0.36))], V((math.cos(am), math.sin(am), 0)))
                # carved pilaster strip between panels
                ap = TAU * i / 8
                K.ring_box(b, "LimestoneCarved", (0, 0, 0), 1.48, 1.6, 1.5, 2.86, ap - math.radians(5), ap + math.radians(5), 1, skip="bot in")
        else:
            p.lathe("LimestoneDark", [(1.8, 0.0), (1.8, 0.5), (1.72, 0.56)], seg, (0, 0, 0))
            p.lathe("LimestoneCarved", [(1.72, 0.56), (1.78, 0.8), (1.56, 1.05), (1.66, 1.25), (1.5, 1.44), (1.5, 2.9), (1.7, 3.1), (1.38, 3.34)], seg, (0, 0, 0))
            p.lathe("TileTurquoise", [(1.5, 1.66), (1.53, 1.66), (1.53, 2.72), (1.5, 2.72)], seg, (0, 0, 0))
        # --- fluted shaft -------------------------------------------------------------------------
        zs = [COL_SHAFT_Z0, COL_SHAFT_Z0 + 0.35, COL_SHAFT_Z0 + 0.9, 5.4, 7.6, 9.8, 11.6, COL_SHAFT_Z1 - 0.8, COL_SHAFT_Z1 - 0.3, COL_SHAFT_Z1]
        if lod == 0:
            nf = 16
            per = 4
            cols = nf * per
            verts = []
            for z in zs:
                f = (z - COL_SHAFT_Z0) / (COL_SHAFT_Z1 - COL_SHAFT_Z0)
                depth = 0.13 * K.C.smoothstep(0.0, 0.09, f) * (1 - K.C.smoothstep(0.93, 1.0, f))
                r0 = _shaft_r(z)
                for i in range(cols):
                    a = TAU * i / cols
                    ph = (i % per) / per
                    cut = depth * (math.sin(PI * ph) ** 1.2 if ph > 0 else 0.0)
                    verts.append(((r0 - cut) * math.cos(a), (r0 - cut) * math.sin(a), z))
            faces = []
            for j in range(len(zs) - 1):
                for i in range(cols):
                    i2 = (i + 1) % cols
                    faces.append((j * cols + i, j * cols + i2, (j + 1) * cols + i2, (j + 1) * cols + i))
            p.add("LimestoneCarved", verts, faces)
        else:
            p.lathe("LimestoneCarved", [(_shaft_r(z), z) for z in (COL_SHAFT_Z0, 6.0, 9.8, COL_SHAFT_Z1)], pick(lod, 16, 16, 10), (0, 0, 0))
        # tile bands clasping the shaft, brass beads
        for (z0, h, deco) in ((5.9, 0.72, True), (10.1, 0.5, False)):
            r = _shaft_r(z0) + 0.045
            p.lathe("TileTurquoise", [(r - 0.1, z0), (r, z0), (r, z0 + h), (r - 0.1, z0 + h)], seg, (0, 0, 0))
            if lod < 2:
                for zz in (z0 - 0.1, z0 + h):
                    p.lathe("Brass", [(r - 0.1, zz), (r + 0.05, zz + 0.05), (r - 0.1, zz + 0.1)], seg, (0, 0, 0))
            if lod == 0 and deco:
                for i in range(12):
                    a = TAU * (i + 0.5) / 12
                    c0 = V(((r + 0.012) * math.cos(a), (r + 0.012) * math.sin(a), z0 + h / 2))
                    tv = V((-math.sin(a), math.cos(a), 0))
                    K.face(p, "TileCream", [c0 - tv * 0.17, c0 + V((0, 0, 0.26)), c0 + tv * 0.17, c0 - V((0, 0, 0.26))], V((math.cos(a), math.sin(a), 0)))
        # --- capital: necking, bell, brass calyx the limbs grow out of -----------------------------
        r1 = COL_SHAFT_R1
        p.lathe("LimestoneCarved", [(r1, 13.3), (r1 + 0.1, 13.36), (r1 + 0.1, 13.5), (r1, 13.56), (r1 + 0.03, 13.7), (r1 + 0.32, 14.1), (r1 + 0.42, 14.2), (r1 + 0.42, 14.36), (0.0, 14.36)] if lod == 0 else [(r1, 13.3), (r1 + 0.1, 13.5), (r1, 13.6), (r1 + 0.42, 14.2), (r1 + 0.42, 14.36), (0.0, 14.36)], seg, (0, 0, 0))
        p.lathe("Brass", [(1.2, 14.3), (1.5, 14.36), (1.56, 14.6), (1.36, 14.95), (1.0, 15.2), (0.0, 15.3)], pick(lod, 16, 10, 8), (0, 0, 0))
        if lod == 0:
            for i in range(12):
                a = TAU * i / 12
                c0 = V((1.5 * math.cos(a), 1.5 * math.sin(a), 14.5))
                tip = V((1.78 * math.cos(a), 1.78 * math.sin(a), 15.15))
                tv = V((-math.sin(a), math.cos(a), 0)) * 0.22
                K.face(p, "Brass", [c0 - tv, c0 + tv, tip], V((math.cos(a), math.sin(a), 0.4)))
                K.face(p, "Brass", [c0 - tv, c0 + tv, tip], V((-math.cos(a), -math.sin(a), -0.4)))
    # --- the fork: irregular limbs, each splitting into twigs that carry the leaves -------------------
    R = K.rnd(41)
    for i, (az, reach, ztip, ll) in enumerate(COL_LIMBS):
        a = math.radians(az)
        out = V((math.cos(a), math.sin(a), 0))
        tang = V((-math.sin(a), math.cos(a), 0))
        s0 = out * 0.55 + V((0, 0, 14.7))
        tip = out * reach + V((0, 0, ztip))
        n = pick(lod, 9, 4, 3) if not shadow else 3
        bend = tang * R.uniform(-0.9, 0.9)
        pts = K.bezier(s0, s0 + V((0, 0, (ztip - 14.7) * 0.55)) + out * 0.25, tip - out * reach * 0.55 - V((0, 0, (ztip - 14.7) * 0.12)) + bend, tip, n)
        w0 = 0.78 - 0.06 * (i % 3)
        K.sweep(p, "Brass", pts, K.lerp_list(w0, 0.3, n), K.lerp_list(w0, 0.32, n), side=tang, chamfer=pick(lod, 0.12, 0.0, 0.0) if not shadow else 0.0, tri=shadow or lod == 2)
        # main leaf continues the limb; a smaller twig leaf forks off about 60 % up
        up = (V((0, 0, 1)) + out * 0.25).normalized()
        ll *= 0.84
        d_leaf = (out + V((0, 0, 0.5 + 0.14 * (i % 2)))).normalized()
        if shadow:
            K.sweep(p, "Brass", [tip, tip + d_leaf * ll], 0.3, 0.1, side=tang, tri=True)
            continue
        leaf(p, g, tip, d_leaf, up, ll, ll * 0.5, lod, seed=i)
        fork = pts[int(n * 0.62)]
        sgn = 1 if i % 2 == 0 else -1
        d2 = (out * 0.75 + tang * sgn * 0.8 + V((0, 0, 0.5))).normalized()
        t_tip = fork + d2 * (reach * 0.55) + V((0, 0, 0.9))
        nt = pick(lod, 5, 3, 2)
        tw = K.bezier(fork, fork + V((0, 0, 0.9)) + d2 * 0.3, t_tip - d2 * 0.8, t_tip, nt)
        K.sweep(p, "Brass", tw, K.lerp_list(0.36, 0.2, nt), K.lerp_list(0.36, 0.2, nt), side=d2.cross(K.Z), tri=lod == 2)
        leaf(p, g, t_tip, (d2 + V((0, 0, 0.1))).normalized(), up, ll * 0.72, ll * 0.4, lod, seed=i + 10)
        if lod == 0:
            K.lathe_axis(p, "Brass", [(0.0, -0.34), (0.2, -0.26), (0.3, 0.0), (0.2, 0.26), (0.0, 0.34)], fork, (0, 0, 1), 8)
    if not shadow and lod < 2:
        # a crown leaf rising from the centre
        leaf(p, g, V((0, 0, 15.2)), V((0.12, 0.2, 1)).normalized(), V((1, 0.3, 0)), 5.4, 2.2, lod, seed=77, cup=0.05)
    return p, b, g


# ====================================================================================================
# Cradle tree: origin at the rotunda centre on the floor.

CR_RIM_R, CR_RIM_Z = 6.2, 13.4
CR_FOOT_R, CR_FOOT_Z = 2.4, 9.35
CR_TOP_R, CR_TOP_Z = 3.0, 44.0
POOL_Z = -0.45


def _bowl(f):
    """Basket profile: f 0 (foot ring) .. 1 (rim) -> (r, z)."""
    r = CR_FOOT_R + (CR_RIM_R - CR_FOOT_R) * (1 - (1 - f) ** 1.9)
    z = CR_FOOT_Z + (CR_RIM_Z - CR_FOOT_Z) * (f ** 1.5)
    return r, z


def _pol(r, a, z):
    return V((r * math.cos(a), r * math.sin(a), z))


def tree_skeleton(seed=5):
    """Deterministic limb paths: [(points, r0, r1, level)] and canopy cluster centres [(point, radius)]."""
    R = K.rnd(seed)
    limbs = []
    clusters = []
    base = V((0.3, -0.2, 13.0))
    crotch = V((-0.6, 0.5, 22.2))
    trunk = K.bezier(base, base + V((0.9, 0.6, 3.2)), crotch + V((0.9, -0.8, -3.4)), crotch, 8)
    limbs.append((trunk, 2.1, 1.45, 0))
    main = [(20, 10.5, 30.5), (88, 9.0, 34.0), (150, 11.0, 29.5), (215, 9.5, 33.0), (282, 10.8, 31.0), (330, 5.0, 36.0)]
    for i, (az, reach, zt) in enumerate(main):
        a = math.radians(az + R.uniform(-8, 8))
        out = V((math.cos(a), math.sin(a), 0))
        tip = V((crotch.x, crotch.y, 0)) + out * reach + V((0, 0, zt))
        c1 = crotch + out * (reach * 0.2) + V((0, 0, (zt - crotch.z) * 0.6))
        c2 = tip - out * (reach * 0.5) + V((0, 0, R.uniform(-1.5, 1.0)))
        pts = K.bezier(crotch + out * 0.5, c1, c2, tip, 7)
        limbs.append((pts, 1.0 - 0.05 * i, 0.34, 1))
        clusters.append((tip + V((0, 0, 0.8)), R.uniform(4.2, 5.2)))
        # secondaries
        for k in range(2):
            f = 0.45 + 0.25 * k
            s = pts[int(7 * f)]
            a2 = a + (1 if k == 0 else -1) * R.uniform(0.6, 1.1)
            o2 = V((math.cos(a2), math.sin(a2), 0))
            t2 = s + o2 * R.uniform(3.6, 5.2) + V((0, 0, R.uniform(1.5, 4.0)))
            limbs.append((K.bezier(s, s + V((0, 0, 1.4)) + o2 * 0.8, t2 - o2 * 1.4, t2, 4), 0.42, 0.14, 2))
            clusters.append((t2 + V((0, 0, 0.5)), R.uniform(3.0, 4.0)))
    # two low sweeping limbs that reach out under the canopy (the silhouette seen through the nave arch)
    for (az, reach, zt) in ((250, 9.5, 21.5), (70, 8.5, 22.5)):
        a = math.radians(az)
        out = V((math.cos(a), math.sin(a), 0))
        s = trunk[5]
        tip = V((s.x, s.y, 0)) + out * reach + V((0, 0, zt))
        limbs.append((K.bezier(s, s + out * 2.5 + V((0, 0, 0.5)), tip - out * 3.0 - V((0, 0, 1.6)), tip, 6), 0.62, 0.2, 1))
        clusters.append((tip + V((0, 0, 0.4)), 3.4))
    clusters.append((crotch + V((0.5, 0, 11.5)), 5.0))
    return limbs, clusters


def cradle_tree(lod: int):
    """Returns (plain, bevelled, water) builders. lod 3 = shadow proxy."""
    p, b, w = C.Builder(), C.Builder(), C.Builder()
    shadow = lod == 3
    ch = pick(lod, 0.06, 0.0, 0.0) if not shadow else 0.0
    tri = shadow or lod == 2
    # --- suspension: top ring, shackles, eight rods ----------------------------------------------------
    seg = pick(lod, 32, 16, 8) if not shadow else 8
    K.ring(p, "Brass", (0, 0, CR_TOP_Z), CR_TOP_R, 0.3, 0.36, seg=seg, chamfer=ch, tri=tri)
    rods = [math.radians(22.5 + 45 * i) for i in range(8)]
    for a in rods:
        top = _pol(CR_TOP_R, a, CR_TOP_Z)
        bot = _pol(CR_RIM_R, a, CR_RIM_Z + 0.2)
        n = pick(lod, 6, 3, 1) if not shadow else 1
        pts = [top.lerp(bot, i / n) for i in range(n + 1)]
        K.sweep(p, "Brass", pts, 0.2, 0.2, side=V((-math.sin(a), math.cos(a), 0)), chamfer=ch, tri=tri, caps=False)
        if shadow or lod == 2:
            continue
        K.beam(p, "Brass", top + V((0, 0, 0.1)), top + V((0, 0, 1.25)), 0.14, 0.14, cell=5, caps=False)
        if lod == 0:
            # turnbuckle and leaf finial where the rod grips the rim
            mid = top.lerp(bot, 0.42)
            ax = (bot - top).normalized()
            K.lathe_axis(p, "Brass", [(0.0, -0.7), (0.16, -0.55), (0.24, -0.2), (0.24, 0.2), (0.16, 0.55), (0.0, 0.7)], mid, ax, 8)
            K.lathe_axis(p, "TileTurquoise", [(0.245, -0.16), (0.27, -0.1), (0.27, 0.1), (0.245, 0.16)], mid, ax, 8)
            out = V((math.cos(a), math.sin(a), 0))
            leaf(p, None, bot + V((0, 0, 0.1)), (out * 0.55 + K.Z).normalized(), out, 1.7, 0.8, 1, glass=False)
    # --- basket: rim, belly and foot rings, eight branching ribs ---------------------------------------
    K.ring(p, "Brass", (0, 0, CR_RIM_Z), CR_RIM_R, 0.42, 0.5, seg=seg, chamfer=ch * 1.5, tri=tri)
    K.ring(p, "Brass", (0, 0, CR_FOOT_Z), CR_FOOT_R, 0.3, 0.3, seg=max(8, seg // 2), chamfer=ch, tri=tri)
    if not shadow and lod < 2:
        rb, zb = _bowl(0.55)
        K.ring(p, "Brass", (0, 0, zb), rb + 0.05, 0.14, 0.18, seg=seg)
        K.ring(p, "TileTurquoise", (0, 0, CR_RIM_Z - 0.02), CR_RIM_R + 0.2, 0.06, 0.3, seg=seg)
    nrib = pick(lod, 6, 3, 2) if not shadow else 2
    f_fork = 0.5
    for i in range(8):
        a = TAU * i / 8
        stem = [_pol(*_bowl(f_fork * k / nrib)[:1], a, _bowl(f_fork * k / nrib)[1]) for k in range(nrib + 1)]
        nrm = lambda q: V((q.x, q.y, -2.0 * (1 - (q.z - CR_FOOT_Z) / (CR_RIM_Z - CR_FOOT_Z)) * math.hypot(q.x, q.y) - 0.01))
        K.sweep(p, "Brass", stem, K.lerp_list(0.44, 0.38, nrib), K.lerp_list(0.36, 0.32, nrib), normal=nrm, chamfer=ch, tri=tri, caps=False)
        for sgn in (-1, 1):
            br = []
            for k in range(nrib + 1):
                f = f_fork + (1 - f_fork) * k / nrib
                r, z = _bowl(f)
                br.append(_pol(r, a + sgn * (TAU / 16) * ((k / nrib) ** 1.3), z))
            K.sweep(p, "Brass", br, K.lerp_list(0.36, 0.28, nrib), K.lerp_list(0.32, 0.26, nrib), normal=nrm, chamfer=ch, tri=tri, caps=False)
        if lod == 0:
            r, z = _bowl(f_fork)
            q = _pol(r, a, z)
            nq = nrm(q).normalized()
            K.lathe_axis(p, "Brass", [(0.0, -0.1), (0.36, -0.1), (0.4, 0.0), (0.36, 0.12), (0.22, 0.2)], q, nq, 10)
            K.lathe_axis(p, "TileTurquoise", [(0.22, 0.2), (0.12, 0.28), (0.0, 0.3)], q, nq, 10)
    if not shadow:
        # pendant boss under the basket (stays above z = 8.6)
        p.lathe("Brass", [(0.0, 8.62), (0.2, 8.7), (0.5, 9.0), (0.95, 9.2), (CR_FOOT_R, 9.3), (CR_FOOT_R, 9.4), (0.0, 9.46)][0:], pick(lod, 12, 8, 6), (0, 0, 0))
        if lod < 2:
            p.lathe("TileTurquoise", [(0.52, 8.98), (0.75, 9.1), (0.92, 9.17)], pick(lod, 12, 8), (0, 0, 0))
    # --- root ball ---------------------------------------------------------------------------------------
    sub = pick(lod, 3, 2, 1) if not shadow else 1
    K.blob(p, "Moss", (0, 0, 11.9), (5.35, 5.35, 2.5), 3, sub, 0.16, 1.3, tint=(0.62, 0.62, 0.55), zmin=9.5)
    limbs, clusters = tree_skeleton()
    R = K.rnd(9)
    if not shadow:
        # surface roots gripping the ball, then hanging through the lattice as aerial roots
        nroot = pick(lod, 22, 10, 5)
        drips = []
        for i in range(nroot):
            a = TAU * (i + 0.37) / nroot + R.uniform(-0.12, 0.12)
            out = V((math.cos(a), math.sin(a), 0))
            s = V((0.2, -0.1, 13.6)) + out * 1.5
            edge = out * R.uniform(4.6, 5.3) + V((0, 0, R.uniform(11.2, 12.4)))
            low = out * R.uniform(4.4, 5.6) + V((0, 0, R.uniform(8.6, 9.4)))
            # keep everything above 8.5 and let the long ones hang outside |x| < 4
            if abs(low.x) < 4.2:
                low.z = max(low.z, 9.0)
            pts = K.bezier(s, s + out * 2.2 + V((0, 0, 0.8)), edge + V((0, 0, 1.6)), edge, pick(lod, 5, 3, 2)) + [edge.lerp(low, 0.5) + out * 0.25, low]
            K.limb(p, "Bark", pts, R.uniform(0.34, 0.5), 0.05, sides=pick(lod, 6, 4, 3), seed=20 + i, wobble=0.12, caps=False, tint=(0.8, 0.78, 0.74))
            if abs(low.x) >= 4.3 and low.z < 9.2 and math.hypot(low.x, low.y) < 8.2:
                drips.append(low)
        # drips from the root tips into the pool
        for q in drips[: pick(lod, 5, 3, 2)]:
            for (dx, dy) in ((0.045, 0.0), (0.0, 0.045)):
                L = [(q.x - dx, q.y - dy, q.z - 0.05), (q.x - dx, q.y - dy, 4.0), (q.x - dx, q.y - dy, POOL_Z)]
                Rr = [(q.x + dx, q.y + dy, q.z - 0.05), (q.x + dx, q.y + dy, 4.0), (q.x + dx, q.y + dy, POOL_Z)]
                w.strip("WaterFall", L, Rr)
    # --- trunk and limbs ---------------------------------------------------------------------------------
    for (pts, r0, r1, level) in limbs:
        if shadow and level == 2:
            continue
        if lod == 2 and level == 2:
            continue
        sides = (pick(lod, 12, 8, 5), pick(lod, 8, 6, 4), pick(lod, 6, 4, 3))[level] if not shadow else 3
        step = 1 if lod == 0 else 2
        q = pts[::step] if (len(pts) - 1) % step == 0 else pts[::step] + [pts[-1]]
        K.limb(p, "Bark", q, r0, r1, sides=sides, seed=60 + level, wobble=0.22 if level < 2 else 0.1, power=0.8, caps=False)
    if not shadow and lod < 2:
        # buttress flares where the trunk sits on the ball
        for i in range(pick(lod, 7, 4)):
            a = TAU * i / pick(lod, 7, 4) + 0.3
            out = V((math.cos(a), math.sin(a), 0))
            K.limb(p, "Bark", [V((0.3, -0.2, 16.6)) + out * 1.5, V((0.3, -0.2, 14.6)) + out * 2.3, V((0.3, -0.2, 13.5)) + out * 3.4], 0.5, 0.3, sides=pick(lod, 6, 4), seed=80 + i, wobble=0.1, caps=False)
    # --- canopy: every bough ends in a big soft mass with a paler cap; smaller pads crowd round it and
    # leaf cards break every outline; vines hang from the undersides ---------------------------------------
    for i, (c, r) in enumerate(clusters):
        if shadow:
            if i % 3 != 2:
                K.blob(p, "FoliageJade", c, (r * 1.1, r * 1.1, r * 0.6), 100 + i, 1, 0.2, 0.9)
            continue
        k = 0.66 + 0.3 * C.noise3(c.x * 0.2, c.y * 0.2, c.z * 0.2, 4)
        K.blob(p, "FoliageJade", c, (r, r, r * 0.56), 100 + i, pick(lod, 2, 2, 1), 0.2, 0.8, tint=(k, k, k * 0.95))
        if lod == 2:
            continue
        K.blob(p, "FoliageLight", c + V((-0.6, 0.7, r * 0.3)), (r * 0.62, r * 0.62, r * 0.3), 200 + i, pick(lod, 2, 1), 0.2, 0.9, tint=(0.85, 0.9, 0.8))
        K.cards_on_blob(p, c, (r * 1.02, r * 1.02, r * 0.6), int(r * r * pick(lod, 3.0, 0.9)), pick(lod, 2.3, 3.4), 300 + i)
        Rc = K.rnd(700 + i)
        for j in range(pick(lod, 4, 2)):
            a = TAU * j / pick(lod, 4, 2) + Rc.uniform(-0.5, 0.5)
            rr = r * Rc.uniform(0.36, 0.5)
            q = c + V((math.cos(a) * r * 0.95, math.sin(a) * r * 0.95, Rc.uniform(-0.45, 0.25) * r))
            K.canopy_pad(p, q, rr, 720 + i * 9 + j, lod, "FoliageLight" if j % 2 else "FoliageJade", cards=pick(lod, 8, 3), tint=Rc.uniform(0.7, 0.95), thick=0.45)
        for j in range(pick(lod, 8, 3)):
            a = R.uniform(0, TAU)
            rr = R.uniform(0.3, 1.0) * r
            top = c + V((math.cos(a) * rr, math.sin(a) * rr, -r * 0.3))
            ln = R.uniform(2.5, 7.0)
            K.vine(p, top, min(ln, top.z - 14.6), R.uniform(1.0, 1.7), 400 + i * 7 + j, tint=(0.8, 0.88, 0.8))
    if not shadow and lod < 2:
        # ferns and hanging vines round the basket rim
        n = pick(lod, 18, 8)
        for i in range(n):
            a = TAU * i / n + R.uniform(-0.1, 0.1)
            q = _pol(R.uniform(4.2, 5.4), a, 13.5)
            K.fern(p, q, R.uniform(1.4, 2.2), pick(lod, 6, 4), 500 + i)
            if i % 2 == 0:
                top = _pol(CR_RIM_R + 0.15, a + 0.1, 13.3)
                ln = R.uniform(2.6, 4.6)
                K.vine(p, top, min(ln, top.z - 8.6), R.uniform(0.9, 1.5), 550 + i, facing=a, tint=(0.8, 0.9, 0.8))
    return p, b, w


# ====================================================================================================
# Gallery wheel (rotating part): origin at the hub, axis along Y, radius 7.

WH_R = 7.0
WH_HALF = 1.15      # rims at y = +-1.15


def _xz(r, a, y):
    return V((r * math.cos(a), y, r * math.sin(a)))


def gallery_wheel(lod: int):
    p, b = C.Builder(), C.Builder()
    shadow = lod == 3
    seg = pick(lod, 48, 24, 16) if not shadow else 16
    ch = pick(lod, 0.05, 0.0, 0.0) if not shadow else 0.0
    nb = 16
    # rims
    for sy in (-1, 1):
        y = sy * WH_HALF
        K.sweep(p, "Copper", [_xz(6.45, TAU * i / seg, y) for i in range(seg)], 0.18, 0.75, side=K.Y, closed=True, chamfer=ch, tri=shadow)
        if not shadow and lod < 2:
            K.sweep(p, "Brass", [_xz(4.25, TAU * i / seg, y) for i in range(seg)], 0.12, 0.2, side=K.Y, closed=True)
            K.sweep(p, "Brass", [_xz(6.86, TAU * i / seg, y * 1.02) for i in range(seg)], 0.22, 0.1, side=K.Y, closed=True)
    # sole (drum) and buckets
    if not shadow:
        for i in range(seg):
            a0, a1 = TAU * i / seg, TAU * (i + 1) / seg
            q = [_xz(5.85, a0, -WH_HALF), _xz(5.85, a1, -WH_HALF), _xz(5.85, a1, WH_HALF), _xz(5.85, a0, WH_HALF)]
            mid = _xz(1, (a0 + a1) / 2, 0)
            K.face(p, "Copper", q, -mid)
            K.face(p, "CopperPatina", q, mid)
    for i in range(nb):
        a = TAU * i / nb
        # scoop: from the sole, leaning back, out to the rim edge
        prof = [(5.85, 0.0), (6.3, 0.05), (6.72, 0.14), (7.0, 0.27)] if (lod == 0 and not shadow) else [(5.85, 0.0), (6.45, 0.08), (7.0, 0.27)]
        if shadow:
            prof = [(5.85, 0.0), (7.0, 0.27)]
        for k in range(len(prof) - 1):
            (r0, d0), (r1, d1) = prof[k], prof[k + 1]
            q = [_xz(r0, a + d0, -WH_HALF), _xz(r1, a + d1, -WH_HALF), _xz(r1, a + d1, WH_HALF), _xz(r0, a + d0, WH_HALF)]
            tn = V((-math.sin(a), 0, math.cos(a)))
            K.face(p, "CopperPatina", q, -tn)
            K.face(p, "Copper", q, tn)
        if lod == 0 and not shadow:
            # rolled lip
            K.beam(p, "Copper", _xz(7.0, a + 0.27, -WH_HALF - 0.05), _xz(7.0, a + 0.27, WH_HALF + 0.05), 0.09, 0.09, cell=9, side=K.X)
    # branching spokes
    ns = pick(lod, 5, 2, 2) if not shadow else 1
    for sy in (-1, 1):
        y = sy * (WH_HALF - 0.02)
        yh = sy * 0.85
        for i in range(8):
            a = TAU * i / 8 + TAU / 32
            hub = _xz(0.85, a, yh)
            fork = _xz(3.7, a, y)
            K.sweep(p, "Brass", [hub.lerp(fork, k / ns) for k in range(ns + 1)], K.lerp_list(0.34, 0.26, ns), K.lerp_list(0.3, 0.24, ns), side=K.Y, chamfer=ch, tri=shadow or lod == 2)
            for sgn in (-1, 1):
                tip = _xz(6.15, a + sgn * TAU / 32 * 1.0, y)
                c1 = _xz(4.8, a + sgn * TAU / 32 * 0.2, y)
                pts = K.bezier(fork, c1, _xz(5.6, a + sgn * TAU / 32 * 0.9, y), tip, ns) if not shadow else [fork, tip]
                K.sweep(p, "Brass", pts, K.lerp_list(0.24, 0.18, len(pts) - 1), K.lerp_list(0.22, 0.18, len(pts) - 1), side=K.Y, chamfer=ch * 0.7, tri=shadow or lod == 2)
            if lod == 0 and not shadow:
                K.lathe_axis(p, "Brass", [(0.0, -0.2), (0.24, -0.16), (0.3, 0.0), (0.24, 0.16), (0.0, 0.2)], fork, (0, 1, 0), 8)
                K.lathe_axis(p, "TileTurquoise", [(0.2, 0.17), (0.1, 0.23), (0.0, 0.24)] if sy > 0 else [(0.0, -0.24), (0.1, -0.23), (0.2, -0.17)], fork, (0, 1, 0), 8)
    if not shadow and lod < 2:
        # cross ties between the two faces at the forks
        for i in range(8):
            a = TAU * i / 8 + TAU / 32
            p.tube("Brass", [_xz(3.7, a, -WH_HALF), _xz(3.7, a, WH_HALF)], 0.07, sides=6)
    # hub and axle
    hs = pick(lod, 20, 12, 8) if not shadow else 6
    hub_prof = [(0.34, -2.15), (0.34, -1.5), (0.6, -1.45), (0.6, -1.3), (1.05, -1.2), (1.15, -1.05), (1.15, -0.8), (0.95, -0.7), (0.95, 0.7), (1.15, 0.8), (1.15, 1.05), (1.05, 1.2), (0.6, 1.3), (0.6, 1.45), (0.34, 1.5), (0.34, 2.15), (0.0, 2.15)]
    if lod >= 1:
        hub_prof = [(0.34, -2.15), (0.34, -1.45), (1.15, -1.1), (1.15, 1.1), (0.34, 1.45), (0.34, 2.15), (0.0, 2.15)]
    K.lathe_axis(p, "Brass", [(0.0, -2.15)] + hub_prof, (0, 0, 0), (0, 1, 0), hs)
    if shadow:
        return p, b
    # sun motif on both faces (the -Y face meets the runner)
    for sy in (-1, 1):
        c = (0, sy * 1.2, 0)
        ax = (0, sy, 0)
        K.lathe_axis(p, "Brass", [(1.62, 0.0), (1.62, 0.1), (1.42, 0.2), (1.15, 0.2), (1.02, 0.1)], c, ax, hs)
        if lod < 2:
            K.lathe_axis(p, "TileTurquoise", [(1.02, 0.1), (0.72, 0.18), (0.6, 0.1)], c, ax, hs)
            K.lathe_axis(p, "Brass", [(0.6, 0.1), (0.5, 0.3), (0.25, 0.42), (0.0, 0.46)], c, ax, hs)
        nr = pick(lod, 16, 8, 8)
        for i in range(nr):
            a = TAU * i / nr
            long = i % 2 == 0
            r1 = 2.55 if long else 2.05
            c0 = _xz(1.55, a, sy * 1.26)
            tip = _xz(r1, a, sy * 1.2)
            sd = V((-math.sin(a), 0, math.cos(a))) * (0.2 if long else 0.14)
            ridge = _xz(1.6, a, sy * 1.42)
            if lod == 0:
                K.face(p, "Brass", [c0 - sd, tip, ridge], V(ax) - sd)
                K.face(p, "Brass", [c0 + sd, tip, ridge], V(ax) + sd)
            else:
                K.face(p, "Brass", [c0 - sd, c0 + sd, tip], ax)
    return p, b


# ----------------------------------------------------------------------------------------------------
# Wheel frame (static), same local frame as the wheel: hub at the origin, floor at z = -7.6.

FLOOR = -7.6


def wheel_frame(lod: int):
    """Returns (plain, bevelled, water)."""
    p, b, w = C.Builder(), C.Builder(), C.Builder()
    ch = pick(lod, 0.07, 0.0, 0.0)
    n = pick(lod, 8, 4, 3)
    # --- forked trestles either side of the wheel --------------------------------------------------
    for sy in (-1, 1):
        y = sy * 2.0
        for sx in (-1, 1):
            foot = V((sx * 3.5, y, FLOOR))
            K.gbox(b, "LimestoneDark", (foot.x - 0.75, y - 0.6, FLOOR), (foot.x + 0.75, y + 0.6, FLOOR + 0.5), cell=3, skip="-z")
            K.gbox(b, "LimestoneCarved", (foot.x - 0.6, y - 0.48, FLOOR + 0.5), (foot.x + 0.6, y + 0.48, FLOOR + 1.3), cell=3, skip="-z")
            s = foot + V((0, 0, 1.3))
            top = V((sx * 0.42, y, -0.2))
            pts = K.bezier(s, s + V((0, 0, 2.6)), top + V((sx * 1.7, 0, -2.2)), top, n)
            K.sweep(p, "Brass", pts, K.lerp_list(0.5, 0.36, n), K.lerp_list(0.5, 0.4, n), side=K.Y, chamfer=ch, tri=lod == 2)
            # inner branch bracing down to the tie
            br = K.bezier(pts[int(n * 0.45)], pts[int(n * 0.45)] + V((-sx * 0.8, 0, -0.4)), V((sx * 0.9, y, FLOOR + 3.9)), V((0, y, FLOOR + 3.6)), max(2, n // 2))
            if lod < 2:
                K.sweep(p, "Brass", br, 0.24, 0.26, side=K.Y, chamfer=ch * 0.6)
        # bearing block and cap
        K.gbox(b, "Brass", (-0.62, y - 0.3, -0.52), (0.62, y + 0.3, 0.1), cell=3)
        K.lathe_axis(p, "Brass", [(0.0, -0.34), (0.52, -0.34), (0.56, -0.2), (0.56, 0.2), (0.52, 0.34), (0.0, 0.34)], (0, y, 0), (0, 1, 0), pick(lod, 12, 8, 6))
        if lod < 2:
            K.lathe_axis(p, "TileTurquoise", [(0.4, 0.34), (0.3, 0.4), (0.0, 0.42)] if sy > 0 else [(0.0, -0.42), (0.3, -0.4), (0.4, -0.34)], (0, y, 0), (0, 1, 0), pick(lod, 12, 8))
            # low tie between the feet
            K.beam(p, "Brass", (-3.0, y, FLOOR + 1.5), (3.0, y, FLOOR + 1.5), 0.2, 0.2, cell=3, chamfer=ch * 0.5)
    if lod < 2:
        for sx in (-1, 1):
            K.beam(p, "Brass", (sx * 3.5, -2.0, FLOOR + 1.1), (sx * 3.5, 2.0, FLOOR + 1.1), 0.18, 0.18, cell=3)
    # --- copper trough feeding the wheel from -Y -------------------------------------------------------
    tx = -3.3
    tz = 6.7           # trough floor (local) ; the wheel rim passes at z = 6.17 below it
    y0, y1 = -14.0, -0.2
    cell = pick(lod, 3.0, 7.0, 14.0)
    K.gbox(p, "Copper", (tx - 0.5, y0, tz - 0.08), (tx + 0.5, y1, tz), cell=cell)
    for sx in (-1, 1):
        K.gbox(p, "Copper", (tx + sx * 0.5 - 0.05, y0, tz), (tx + sx * 0.5 + 0.05, y1, tz + 0.5), cell=cell, skip="-z")
    K.gbox(p, "Copper", (tx - 0.5, y0 - 0.08, tz - 0.08), (tx + 0.5, y0, tz + 0.5), cell=cell)
    if lod < 2:
        K.gbox(p, "CopperPatina", (tx - 0.45, y0, tz), (tx + 0.45, y1, tz + 0.03), cell=cell, skip="-z-x+x")
        for sx in (-1, 1):
            K.gbox(p, "CopperPatina", (tx + sx * 0.57 - 0.03, y0, tz - 0.3), (tx + sx * 0.57 + 0.03, y1, tz - 0.08), cell=cell)
    # spout lip turning the water onto the buckets
    lip = [(tx - 0.45, y1, tz), (tx + 0.45, y1, tz), (tx + 0.38, y1 + 0.55, tz - 0.22), (tx - 0.38, y1 + 0.55, tz - 0.22)]
    K.face(p, "Copper", lip, (0, 0, -1))
    K.face(p, "CopperPatina", lip, (0, 0, 1))
    m = 6
    w.strip("Water", [(tx - 0.42, y0 + (y1 - y0) * i / m, tz + 0.3) for i in range(m + 1)], [(tx + 0.42, y0 + (y1 - y0) * i / m, tz + 0.3) for i in range(m + 1)])
    w.strip("WaterFall", [(tx - 0.36, y1, tz + 0.28), (tx - 0.34, y1 + 0.55, tz - 0.1), (tx - 0.32, y1 + 0.95, tz - 0.75)], [(tx + 0.36, y1, tz + 0.28), (tx + 0.34, y1 + 0.55, tz - 0.1), (tx + 0.32, y1 + 0.95, tz - 0.75)])
    # forked posts under the trough, and the header tank with its riser pipe
    for (yy, tall) in ((-4.6, True), (-10.6, True)):
        foot = V((tx, yy, FLOOR))
        K.gbox(b, "LimestoneCarved", (tx - 0.5, yy - 0.5, FLOOR), (tx + 0.5, yy + 0.5, FLOOR + 0.9), cell=3, skip="-z")
        split = V((tx, yy, tz - 3.4))
        K.sweep(p, "Brass", [foot + V((0, 0, 0.9)), foot + V((0, 0, 5.0)), split], [0.42, 0.36, 0.32], [0.42, 0.36, 0.32], side=K.Y, chamfer=ch)
        for sgn in (-1, 1):
            e = V((tx, yy + sgn * 1.7, tz - 0.12))
            pts = K.bezier(split, split + V((0, 0, 1.5)), e + V((0, -sgn * 0.9, -1.2)), e, pick(lod, 5, 3, 2))
            K.sweep(p, "Brass", pts, K.lerp_list(0.3, 0.2, len(pts) - 1), K.lerp_list(0.3, 0.2, len(pts) - 1), side=K.X, chamfer=ch * 0.7, tri=lod == 2)
        if lod == 0:
            K.lathe_axis(p, "Brass", [(0.0, -0.3), (0.26, -0.22), (0.34, 0.0), (0.26, 0.22), (0.0, 0.3)], split, (0, 0, 1), 8)
    hs = pick(lod, 12, 8, 6)
    p.lathe("Copper", [(0.0, tz - 0.9), (0.6, tz - 0.8), (0.95, tz - 0.3), (1.0, tz + 0.55), (0.9, tz + 0.7), (0.0, tz + 0.7)], hs, (tx, y0 - 0.9, 0))
    if lod < 2:
        p.lathe("CopperPatina", [(0.97, tz - 0.32), (1.04, tz - 0.25), (1.04, tz - 0.05), (0.99, tz - 0.05)], hs, (tx, y0 - 0.9, 0))
        p.lathe("Brass", [(1.0, tz + 0.5), (1.08, tz + 0.55), (1.08, tz + 0.68), (0.9, tz + 0.72)], hs, (tx, y0 - 0.9, 0))
    # riser: the brass pipe the relic pulse arrives through (matches PipeRun's 0.28 m bore)
    p.tube("Brass", [(tx, y0 - 0.9, FLOOR), (tx, y0 - 0.9, tz - 0.85)], 0.14, sides=pick(lod, 10, 6, 5))
    if lod < 2:
        for zz in (FLOOR + 0.02, FLOOR + 4.2, FLOOR + 8.4, tz - 1.2):
            p.lathe("Brass", [(0.14, zz), (0.21, zz), (0.21, zz + 0.12), (0.14, zz + 0.12)], pick(lod, 10, 6), (tx, y0 - 0.9, 0))
        st = V((tx, y0 - 0.9, 0))
        K.gbox(b, "LimestoneCarved", (tx - 0.45, y0 - 1.35, FLOOR), (tx + 0.45, y0 - 0.45, FLOOR + 0.35), cell=3, skip="-z")
        # glow inlay up the riser, facing the path (-x)
        w.add("Glow", [(tx - 0.145, y0 - 0.94, FLOOR + 0.4), (tx - 0.145, y0 - 0.86, FLOOR + 0.4), (tx - 0.145, y0 - 0.86, tz - 1.25), (tx - 0.145, y0 - 0.94, tz - 1.25)], [(3, 2, 1, 0)], None, [[(0, tz - 1.25 - FLOOR - 0.4), (1, tz - 1.25 - FLOOR - 0.4), (1, 0.0), (0, 0.0)]])
    # --- tail race: basin under the wheel, channel across the paving into the rill --------------------
    bz0, bz1 = FLOOR, FLOOR + 0.46
    K.gbox(b, "LimestoneCarved", (-2.2, -1.75, bz0), (2.2, -1.45, bz1), cell=3, skip="-z")
    K.gbox(b, "LimestoneCarved", (-2.2, 1.45, bz0), (2.2, 1.75, bz1), cell=3, skip="-z")
    K.gbox(b, "LimestoneCarved", (1.9, -1.45, bz0), (2.2, 1.45, bz1), cell=3, skip="-z")
    K.gbox(b, "LimestoneCarved", (-2.2, -1.45, bz0), (-1.9, -0.5, bz1), cell=3, skip="-z")
    K.gbox(b, "LimestoneCarved", (-2.2, 0.5, bz0), (-1.9, 1.45, bz1), cell=3, skip="-z")
    K.grid(p, "TileDeep", (-1.9, -1.45, bz0 + 0.06), (3.8, 0, 0), (0, 2.9, 0), 2, 2, (0, 0, 1))
    w.strip("Water", [(1.9, -1.45, bz0 + 0.3), (-1.9, -1.45, bz0 + 0.3)], [(1.9, 1.45, bz0 + 0.3), (-1.9, 1.45, bz0 + 0.3)])
    x_end = -6.72
    for sy in (-1, 1):
        K.gbox(b, "LimestoneCarved", (x_end, sy * 0.5 - (0.2 if sy < 0 else 0), bz0), (-1.9, sy * 0.5 + (0.2 if sy > 0 else 0), bz1 - 0.06), cell=3, skip="-z")
    K.grid(p, "TileDeep", (x_end, -0.5, bz0 + 0.06), (-1.9 - x_end, 0, 0), (0, 1.0, 0), 3, 1, (0, 0, 1))
    K.gbox(p, "CopperPatina", (x_end - 0.3, -0.5, bz0 + 0.02), (x_end, 0.5, bz0 + 0.08), cell=3)
    w.strip("Water", [(-1.9, -0.5, bz0 + 0.26), (-4.3, -0.5, bz0 + 0.26), (x_end - 0.25, -0.5, bz0 + 0.24)], [(-1.9, 0.5, bz0 + 0.26), (-4.3, 0.5, bz0 + 0.26), (x_end - 0.25, 0.5, bz0 + 0.24)])
    w.strip("WaterFall", [(x_end - 0.25, -0.45, bz0 + 0.24), (x_end - 0.5, -0.45, bz0 - 0.1)], [(x_end - 0.25, 0.45, bz0 + 0.24), (x_end - 0.5, 0.45, bz0 - 0.1)])
    return p, b, w


# ====================================================================================================
# Petal ring + petals. Ring: horizontal, radius 5, origin at its centre.

PETAL_R = 5.0
PETAL_DROP = 3.5
PETAL_N = 8
PETAL_AZ0 = math.radians(22.5)     # petals sit between the bracket axes (+-X)
BRACKET_X = 7.5


def petal_ring(lod: int):
    p, b = C.Builder(), C.Builder()
    seg = pick(lod, 40, 24, 16)
    ch = pick(lod, 0.06, 0.0, 0.0)
    K.ring(p, "Brass", (0, 0, 0), PETAL_R + 0.12, 0.34, 0.44, seg=seg, chamfer=ch)
    if lod == 0:
        K.ring(p, "TileTurquoise", (0, 0, 0.0), PETAL_R + 0.3, 0.04, 0.2, seg=seg)
        K.ring(p, "Brass", (0, 0, 0.3), PETAL_R + 0.12, 0.2, 0.12, seg=seg)
    for k in range(PETAL_N):
        a = PETAL_AZ0 + TAU * k / PETAL_N
        hinge = V((PETAL_R * math.cos(a), PETAL_R * math.sin(a), 0))
        tang = V((-math.sin(a), math.cos(a), 0))
        # hinge lugs on the ring either side of the petal knuckle
        for s in (-1, 1):
            c = hinge + tang * s * 1.18
            K.lathe_axis(p, "Brass", [(0.0, -0.14), (0.2, -0.14), (0.2, 0.14), (0.0, 0.14)], c, tang, pick(lod, 8, 6))
        if lod == 0:
            # small leaf finial standing on the ring between petals
            am = a + TAU / PETAL_N / 2
            q = V(((PETAL_R + 0.12) * math.cos(am), (PETAL_R + 0.12) * math.sin(am), 0.3))
            out = V((math.cos(am), math.sin(am), 0))
            leaf(p, None, q, (K.Z + out * 0.35).normalized(), out, 1.25, 0.6, 1, glass=False)
    # two forked brackets reaching the portico columns at x = +-7.5
    n = pick(lod, 6, 3)
    for sx in (-1, 1):
        root = V((sx * (PETAL_R + 0.25), 0, 0))
        fork = V((sx * 5.95, 0, 0.1))
        K.sweep(p, "Brass", [root, root.lerp(fork, 0.5) + V((0, 0, 0.12)), fork], 0.46, 0.5, side=K.Y, chamfer=ch)
        for sy in (-1, 1):
            tip = V((sx * BRACKET_X, sy * 1.5, 0.0))
            pts = K.bezier(fork, fork + V((sx * 0.3, sy * 0.9, 0.1)), tip - V((sx * 1.1, -sy * 0.15, 0)), tip, n)
            K.sweep(p, "Brass", pts, K.lerp_list(0.4, 0.28, n), K.lerp_list(0.44, 0.3, n), side=K.Z, chamfer=ch)
            # lower brace: from under the ring out to the prong (forks again)
            lo = V((sx * (PETAL_R + 0.2), sy * 0.5, -0.3))
            pts2 = K.bezier(lo, lo + V((sx * 0.5, sy * 0.3, -1.3)), tip - V((sx * 0.9, 0, 1.4)), tip - V((0, 0, 0.25)), n)
            K.sweep(p, "Brass", pts2, K.lerp_list(0.26, 0.2, n), K.lerp_list(0.26, 0.2, n), side=K.Y, chamfer=ch * 0.6)
            if lod == 0:
                K.lathe_axis(p, "Brass", [(0.0, -0.36), (0.22, -0.28), (0.3, 0.0), (0.22, 0.28), (0.0, 0.36)], tip, (0, 0, 1), 8)
        if lod == 0:
            K.lathe_axis(p, "Brass", [(0.0, -0.3), (0.3, -0.24), (0.4, 0.0), (0.3, 0.24), (0.0, 0.3)], fork, (0, 1, 0), 8)
            K.lathe_axis(p, "TileTurquoise", [(0.26, 0.26), (0.12, 0.34), (0.0, 0.35)], fork, (0, 0, 1), 8)
    return p, b


def _petal_prof(s):
    """Closed-pose profile: s 0 (hinge) .. 1 (tip) -> (distance from the bud axis, z)."""
    a = s * PI / 2
    rho = PETAL_R * math.cos(a) ** 0.92
    z = -PETAL_DROP * math.sin(a) ** 1.12
    return rho, z


def petal():
    """One petal in its own frame: origin on the hinge, +X = hinge axis (tangent), +Y toward the bud
    axis, +Z up; modelled CLOSED (hanging inward-down, tip at (0, 5, -3.5))."""
    p = C.Builder()
    ns, nu = 10, 4
    half = math.radians(22.5) * 0.965

    def width_f(s):
        # narrow knuckle at the hinge, full sector by 22 % of the length
        return (0.52 + 0.48 * C.smoothstep(0.0, 0.2, s)) * (1.0 - 0.3 * C.smoothstep(0.42, 0.95, s))

    def pt(s, u, off=0.0):
        rho, z = _petal_prof(s)
        phi = half * u * width_f(s)
        q = V((rho * math.sin(phi), PETAL_R - rho * math.cos(phi), z))
        if off:
            # offset along the outward normal of the bowl
            r2, z2 = _petal_prof(min(1.0, s + 0.02))
            r1, z1 = _petal_prof(max(0.0, s - 0.02))
            t = V((-(r2 - r1), 0, z2 - z1))
            nrm2 = V((t.z, 0, -t.x)).normalized()   # in the (toward-axis, z) plane, pointing outward/down
            nrm = V((nrm2.x * -math.sin(phi) * -1.0, -nrm2.x * math.cos(phi) * -1.0, nrm2.z))
            nrm = V((-math.sin(phi) * -nrm2.x, math.cos(phi) * nrm2.x * -1.0, nrm2.z))
            q = q + nrm.normalized() * off
        return q

    th = 0.035
    for side_off, flip in ((th, 1), (-th, -1)):
        for i in range(ns):
            for j in range(nu):
                s0, s1 = i / ns, (i + 1) / ns
                u0, u1 = -1 + 2 * j / nu, -1 + 2 * (j + 1) / nu
                q = [pt(s0, u0, side_off), pt(s0, u1, side_off), pt(s1, u1, side_off), pt(s1, u0, side_off)]
                if i == ns - 1:
                    q = [q[0], q[1], pt(1.0, 0, side_off)]
                c = (q[0] + q[1] + q[2]) / 3
                # outward = away from the bud axis and down
                rho, z = _petal_prof((s0 + s1) / 2)
                out = V((c.x, c.y - PETAL_R, 0)).normalized() * 0.6 + V((0, 0, -0.8))
                enamel = (1 <= i <= 2 and 1 <= j <= 2) or (i == 3 and False)
                K.face(p, "TileTurquoise" if enamel else "Brass", q, out * flip)
    # edge band closing the two skins
    for u in (-1, 1):
        for i in range(ns):
            s0, s1 = i / ns, (i + 1) / ns
            q = [pt(s0, u, th), pt(s1, u, th), pt(s1, u, -th), pt(s0, u, -th)]
            K.face(p, "Brass", q, V((u, 0, 0)))
    q = [pt(0, -1, th), pt(0, 1, th), pt(0, 1, -th), pt(0, -1, -th)]
    K.face(p, "Brass", q, V((0, -1, 0.3)))
    # raised midrib and branching veins (stand proud on both faces)
    mid = [pt(i / ns, 0) for i in range(ns + 1)]
    nrm_fn = lambda q: V((q.x, q.y - PETAL_R, -4.0 * (1 - abs(q.z) / PETAL_DROP) - 0.3))
    K.sweep(p, "Brass", mid, K.lerp_list(0.2, 0.05, ns), K.lerp_list(0.26, 0.1, ns), normal=nrm_fn, chamfer=0.04)
    for (s0, s1) in ((0.2, 0.42), (0.38, 0.6), (0.56, 0.76)):
        for u in (-1, 1):
            pts = [pt(s0, 0), pt((s0 + s1) / 2, u * 0.5), pt(s1, u * 0.94)]
            K.sweep(p, "Brass", pts, 0.08, 0.16, normal=nrm_fn, caps=False)
            # each vein forks once
            pts2 = [pt((s0 + s1) / 2, u * 0.5), pt(s1 - 0.06, u * 0.28)]
            K.sweep(p, "Brass", pts2, 0.06, 0.14, normal=nrm_fn, caps=False)
    # hinge knuckle
    K.lathe_axis(p, "Brass", [(0.0, -1.02), (0.17, -1.02), (0.17, 1.02), (0.0, 1.02)], (0, 0, 0), (1, 0, 0), 8)
    return p


def petal_matrix(k):
    a = PETAL_AZ0 + TAU * k / PETAL_N
    return Matrix.Translation((PETAL_R * math.cos(a), PETAL_R * math.sin(a), 0)) @ Matrix.Rotation(a + PI / 2, 4, "Z")


# ====================================================================================================
# Pipes and the pulse source.

PIPE_R = 0.14
PIPE_Z = 0.44


def _pipe_ring(c, t, r, sides):
    """Ring of `sides` points about centre c, perpendicular to horizontal tangent t, with one FACET up."""
    t = V(t).normalized()
    s = t.cross(K.Z).normalized()      # horizontal across
    out = []
    for k in range(sides):
        a = PI / 2 - PI / sides + TAU * k / sides     # facet k = sides-1 .. 0 straddles straight up
        out.append(V(c) + s * (-math.cos(a) * r) + K.Z * (math.sin(a) * r))
    return out


def _pipe(p: C.Builder, path, tangents, sides, v0=0.0, glow=True):
    rings = [_pipe_ring(c, t, PIPE_R, sides) for c, t in zip(path, tangents)]
    dist = v0
    for i in range(len(path) - 1):
        seg = (V(path[i + 1]) - V(path[i])).length
        for k in range(sides):
            k2 = (k + 1) % sides
            q = [rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]]
            top = k == sides - 1
            if top and glow:
                # top facet = the glow inlay; U across, V along the pipe in metres
                p.add("Glow", [tuple(x) for x in q], [(0, 1, 2, 3)], None, [[(1, dist), (0, dist), (0, dist + seg), (1, dist + seg)]])
            else:
                c = (q[0] + q[1] + q[2] + q[3]) / 4 - (V(path[i]) + V(path[i + 1])) / 2
                K.face(p, "Brass", q, c)
        dist += seg
    return dist


def _saddle(b: C.Builder, c, t, lod):
    t = V(t).normalized()
    ang = math.atan2(t.y, t.x) - PI / 2
    m = Matrix.Translation((c[0], c[1], 0)) @ Matrix.Rotation(ang, 4, "Z")
    if lod == 0:
        # carved block with a cradle notch: profile across the pipe, extruded along it
        prof = [(-0.36, 0.0), (0.36, 0.0), (0.36, 0.2), (0.24, 0.36), (0.13, 0.36), (0.09, 0.31), (-0.09, 0.31), (-0.13, 0.36), (-0.24, 0.36), (-0.36, 0.2)]
        b.prism("LimestoneCarved", prof, (0, -0.2, 0), (0, 0.2, 0), xf=m)
    else:
        b.box("LimestoneCarved", (0, 0, 0.16), (0.6, 0.36, 0.32), xf=m)


def pipe_run(lod: int):
    """8 m of pipe along +Y from the origin (on the ground), saddles every 2 m, glow strip on top."""
    p, b = C.Builder(), C.Builder()
    sides = pick(lod, 12, 6)
    n = pick(lod, 4, 1)
    path = [(0, 8.0 * i / n, PIPE_Z) for i in range(n + 1)]
    if lod == 0:
        _pipe(p, path, [(0, 1, 0)] * len(path), sides)
        for yy in (0.0, 4.0, 8.0):
            y0, y1 = (yy, yy + 0.09) if yy == 0 else ((yy - 0.09, yy) if yy == 8.0 else (yy - 0.07, yy + 0.07))
            K.lathe_axis(p, "Brass", [(PIPE_R - 0.01, y0), (PIPE_R + 0.055, y0), (PIPE_R + 0.055, y1), (PIPE_R - 0.01, y1)], (0, 0, PIPE_Z), (0, 1, 0), 12)
    else:
        _pipe(p, path, [(0, 1, 0)] * len(path), sides, glow=False)
        p.strip("Glow", [(-0.04, 0, PIPE_Z + PIPE_R + 0.004), (-0.04, 8.0, PIPE_Z + PIPE_R + 0.004)], [(0.04, 0, PIPE_Z + PIPE_R + 0.004), (0.04, 8.0, PIPE_Z + PIPE_R + 0.004)])
    for yy in (1.0, 3.0, 5.0, 7.0):
        _saddle(p, (0, yy), (0, 1, 0), lod)
    return p, b


ELBOW_R = 0.8
ELBOW_STRAIGHT = 0.4


def pipe_elbow():
    """90 degree bend on the ground: in at the origin heading +Y, out at (1.2, 1.2) heading +X."""
    p, b = C.Builder(), C.Builder()
    path, tans = [(0, 0, PIPE_Z)], [(0, 1, 0)]
    n = 6
    cx, cy = ELBOW_R, ELBOW_STRAIGHT
    for i in range(n + 1):
        a = PI - (PI / 2) * i / n
        path.append((cx + ELBOW_R * math.cos(a), cy + ELBOW_R * math.sin(a), PIPE_Z))
        tans.append((math.sin(a), -math.cos(a), 0))
    path.append((ELBOW_R + ELBOW_STRAIGHT, ELBOW_STRAIGHT + ELBOW_R, PIPE_Z))
    tans.append((1, 0, 0))
    _pipe(p, path, tans, 12)
    K.lathe_axis(p, "Brass", [(PIPE_R - 0.01, 0.0), (PIPE_R + 0.055, 0.0), (PIPE_R + 0.055, 0.09), (PIPE_R - 0.01, 0.09)], (0, 0, PIPE_Z), (0, 1, 0), 12)
    K.lathe_axis(p, "Brass", [(PIPE_R - 0.01, -0.09), (PIPE_R + 0.055, -0.09), (PIPE_R + 0.055, 0.0), (PIPE_R - 0.01, 0.0)], (ELBOW_R + ELBOW_STRAIGHT, ELBOW_STRAIGHT + ELBOW_R, PIPE_Z), (1, 0, 0), 12)
    mid = PI * 0.75
    _saddle(b, (cx + ELBOW_R * math.cos(mid), cy + ELBOW_R * math.sin(mid)), (math.sin(mid), -math.cos(mid), 0), 0)
    return p, b


def pulse_source():
    """Brass sun-dial disc inlaid flat in paving: radius 1.6, top <= 0.03 above ground, Glow rays whose
    UV.v runs outward from the centre in metres."""
    p = C.Builder()
    seg = 48
    # stepped brass field: outer ring, enamel ring, inner field
    p.lathe("Brass", [(1.6, 0.0), (1.6, 0.022), (1.38, 0.03), (1.36, 0.02)], seg, (0, 0, 0))
    p.lathe("TileTurquoise", [(1.36, 0.02), (1.18, 0.02)], seg, (0, 0, 0))
    p.lathe("Brass", [(1.18, 0.02), (1.16, 0.03), (1.1, 0.03), (1.08, 0.016), (0.42, 0.016), (0.4, 0.03), (0.34, 0.03), (0.32, 0.02)], seg, (0, 0, 0))
    # glow heart
    verts = [(0.0, 0.0, 0.024)] + [(0.32 * math.cos(TAU * i / 16), 0.32 * math.sin(TAU * i / 16), 0.02) for i in range(16)]
    for i in range(16):
        i2 = (i + 1) % 16
        p.add("Glow", [verts[0], verts[1 + i], verts[1 + i2]], [(0, 1, 2)], None, [[(0.5, 0.0), (0.0, 0.32), (1.0, 0.32)]])
    # twelve rays: long glow wedges alternating with short brass darts; hour ticks on the enamel
    for i in range(12):
        a = TAU * i / 12
        d = V((math.cos(a), math.sin(a), 0))
        s = V((-math.sin(a), math.cos(a), 0))
        r0, r1 = 0.46, (1.06 if i % 2 == 0 else 0.86)
        hw = 0.085 if i % 2 == 0 else 0.06
        q = [d * r0 - s * hw + K.Z * 0.03, d * r0 + s * hw + K.Z * 0.03, d * r1 + K.Z * 0.03]
        p.add("Glow", [tuple(x) for x in q], [(0, 1, 2)], None, [[(0.0, r0), (1.0, r0), (0.5, r1)]])
        # bevel skirt so the ray reads as inlaid relief
        for (a0, a1) in ((q[0], q[2]), (q[2], q[1])):
            lo0, lo1 = V((a0.x, a0.y, 0.016)), V((a1.x, a1.y, 0.016))
            mid = (a0 + a1) / 2 - d * ((r0 + r1) / 2)
            K.face(p, "Brass", [a0, a1, lo1 + mid.normalized() * 0.012, lo0 + mid.normalized() * 0.012], mid + K.Z)
        t0 = d * 1.2 + K.Z * 0.03
        K.face(p, "Brass", [t0 - s * 0.03, t0 + s * 0.03, d * 1.34 + s * 0.03 + K.Z * 0.03, d * 1.34 - s * 0.03 + K.Z * 0.03], K.Z)
    return p
