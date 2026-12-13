"""Glasshouse: the two transept wings (barrel-vaulted, apsidal glazed ends, flying buttresses).

Built once in a canonical frame (the wing runs along local +Y from the rotunda centre, local X across)
and rotated into place: right wing = local +Y -> world +X, left wing = local +Y -> world -X."""
from __future__ import annotations

import math
import sys
from pathlib import Path

from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunwater import common as C  # noqa: E402
from sunwater import glasshouse_kit as K  # noqa: E402
from sunwater import glasshouse_nave as N  # noqa: E402
from sunwater import glasshouse_rotunda as R  # noqa: E402

V = Vector
PI = math.pi
pick = K.pick

W_WALL = 11.0
W_HW_G = 11.2
W_HW_R = 11.0
W_SPR = 6.0
W_RISE = 13.0            # glass crown z = 19
W_RISE_R = 12.8
W_V0 = 32.5              # where the wing leaves the drum
W_APSE = 73.0            # apse centre; the apse ends at 84
W_RIBS = [41.0, 49.0, 57.0, 65.0, 73.0]
W_COLLAR = 4.8
W_SEC_Z = 10.4
W_T_SEC = math.asin((W_SEC_Z - W_SPR) / W_RISE_R)
APSE_ANGLES = [math.radians(a) for a in (-60, -30, 0, 30, 60)]


def wing_xf(side):
    """side = +1 right wing, -1 left wing."""
    return Matrix.Translation((0, R.CY, 0)) @ Matrix.Rotation(-side * PI / 2, 4, "Z")


def vx(z, hw=W_HW_G, rise=W_RISE):
    return hw if z <= W_SPR else hw * math.sqrt(max(0.0, 1 - ((z - W_SPR) / rise) ** 2))


def main_rib(v, n):
    return [V((W_HW_R, v, W_COLLAR)), V((W_HW_R, v, 5.5))] + K.arc_xz(W_HW_R, W_SPR, W_RISE_R, v, n) + [V((-W_HW_R, v, 5.5)), V((-W_HW_R, v, W_COLLAR))]


def side_limb(vc, sgn, sx, n, reach=4.0, amax=math.radians(62)):
    pts = []
    for i in range(n + 1):
        a = amax * i / n
        z = W_COLLAR + (W_SEC_Z - W_COLLAR) * math.sin(a) / math.sin(amax)
        v = vc + sgn * reach * (1 - math.cos(a)) / (1 - math.cos(amax))
        pts.append(V((sx * vx(z, W_HW_R, W_RISE_R), v, z)))
    return pts


def apse_dir(a):
    return V((math.sin(a), math.cos(a), 0))


def apse_rib(a, n, r_hub=1.0):
    d = apse_dir(a)
    c = V((0, W_APSE, 0))
    pts = [c + d * W_HW_R + V((0, 0, W_COLLAR)), c + d * W_HW_R + V((0, 0, 5.5))]
    t1 = math.acos(r_hub / W_HW_R)
    for i in range(n + 1):
        t = t1 * i / n
        pts.append(c + d * (W_HW_R * math.cos(t)) + V((0, 0, W_SPR + W_RISE_R * math.sin(t))))
    return pts


def apse_pt(a, t, hw=W_HW_G, rise=W_RISE):
    d = apse_dir(a)
    return V((0, W_APSE, 0)) + d * (hw * math.cos(t)) + V((0, 0, W_SPR + rise * math.sin(t)))


def build_wing_local(lod: int, seed: int) -> K.Part:
    P = K.Part(lod)
    p, b, g = P.p, P.b, P.g
    ch = pick(lod, 0.09, 0.0, 0.0)
    tri = lod == 2
    cellw = pick(lod, 3.0, 8.0, 20.0)
    # --- floor ---------------------------------------------------------------------------------
    if lod < 2:
        t = C.Builder()

        def cell(x, y):
            if 1.7 < x < 2.0:
                return (0.0, "TileTurquoise")
            for vc in W_RIBS:
                if abs(y - vc) < 0.2 and x > 2.0:
                    return (0.0, "TileCream")
            return (0.0, "Paving")

        ys = [R.RI, W_APSE]
        for vc in W_RIBS[:-1]:
            ys += [vc - 0.2, vc + 0.2]
        ys += [W_APSE - 0.2]
        K.terrace(t, [0.0, 1.7, 2.0, W_WALL], ys, cell, max_cell=pick(lod, 3.0, 8.0))
        K.merge(p, t)
        K.merge(p, t, K.mirror_x())
        K.polar_floor(p, "Paving", (0, W_APSE, 0), 0.0, W_WALL, 0, PI, pick(lod, 12, 6), pick(lod, 4, 2), mat_fn=lambda i, j: "TileTurquoise" if j == pick(lod, 3, 1) and i % 2 == 0 else "Paving")
    # --- columns, walls, buttresses --------------------------------------------------------------
    # the runner never enters the wings (nearest view is ~30 m, from the rotunda): 8-sided columns do
    cu = N.column_unit(max(lod, 1), W_HW_R, W_COLLAR)
    bu = N.buttress_unit(lod, h=7.2, depth=2.4, fly=True, fly_to=(-0.95, 10.8), width=1.5)
    for vc in W_RIBS:
        for sx in (-1, 1):
            xf = Matrix.Translation((0, vc, 0))
            if sx < 0:
                xf = K.mirror_x() @ xf
            N.place(P, cu, xf)
            bx = Matrix.Translation((sx * 11.65, vc, 0)) @ (Matrix.Rotation(PI, 4, "Z") if sx < 0 else Matrix.Identity(4))
            N.place(P, bu, bx)
    for a in APSE_ANGLES:
        rz = Matrix.Translation((0, W_APSE, 0)) @ Matrix.Rotation(PI / 2 - a, 4, "Z")
        N.place(P, cu, rz @ Matrix.Translation((0, 0, 0)))
        N.place(P, bu, rz @ Matrix.Translation((11.65, 0, 0)))
    runs = [(W_V0, W_RIBS[0] - 0.8)] + [(W_RIBS[i] + 0.8, W_RIBS[i + 1] - 0.8) for i in range(len(W_RIBS) - 1)]
    for sx in (-1, 1):
        for (ya, yb) in runs:
            x0, x1 = sx * W_WALL, sx * 11.65
            if lod == 2:
                K.gbox(p, "Limestone", (x0, ya, 0), (x1, yb, 2.2), cell=cellw, skip="-z")
                continue
            K.gbox(b, "LimestoneDark", (sx * 10.9, ya, 0), (sx * 11.75, yb, 0.5), cell=cellw, skip="-z-y+y")
            K.gbox(p, "Limestone", (x0, ya, 0.5), (x1, yb, 1.45), cell=cellw, skip="-z+z-y+y")
            K.gbox(p, "TileTurquoise", (sx * 10.97, ya, 1.45), (sx * 11.68, yb, 1.82), cell=cellw, skip="-z+z-y+y")
            K.gbox(b, "LimestoneCarved", (sx * 10.9, ya, 1.82), (sx * 11.75, yb, 2.2), cell=cellw, skip="-y+y")
            step = 2.0 if lod == 0 else 4.0
            yy = ya + step * 0.6
            while yy < yb - 0.3:
                K.gbox(p, "Iron", (sx * (W_HW_G - 0.07), yy - 0.06, 2.2), (sx * (W_HW_G + 0.07), yy + 0.06, W_SPR - 0.2), cell=6, skip="-z+z")
                yy += step
        if lod == 2:
            K.beam(p, "Copper", (sx * 11.6, W_V0, W_SPR - 0.05), (sx * 11.6, W_APSE, W_SPR - 0.05), 0.6, 0.5, side=K.X, cell=40)
        else:
            K.beam(p, "Brass", (sx * W_HW_R, W_V0, W_SPR), (sx * W_HW_R, W_APSE, W_SPR), 0.46, 0.4, side=K.X, cell=cellw, chamfer=ch * 0.7)
            K.beam(p, "Copper", (sx * 11.72, W_V0, W_SPR - 0.08), (sx * 11.72, W_APSE, W_SPR - 0.08), 0.58, 0.38, side=K.X, cell=cellw)
            K.beam(p, "CopperPatina", (sx * 12.04, W_V0, W_SPR - 0.2), (sx * 12.04, W_APSE, W_SPR - 0.2), 0.07, 0.2, side=K.X, cell=cellw)
    # apse base wall and eaves
    sg = pick(lod, 12, 6, 6)
    apc = (0, W_APSE, 0)
    if lod == 2:
        K.ring_box(p, "Limestone", apc, W_WALL, 11.65, 0, 2.2, 0, PI, sg, skip="bot ends")
        K.ring(p, "Copper", (0, W_APSE, W_SPR - 0.05), 11.6, 0.6, 0.5, seg=sg, a0=0, a1=PI)
    else:
        K.ring_box(b, "LimestoneDark", apc, 10.9, 11.75, 0, 0.5, 0, PI, sg, skip="bot ends")
        K.ring_box(p, "Limestone", apc, W_WALL, 11.65, 0.5, 1.45, 0, PI, sg, skip="bot top ends")
        K.cyl_wall(p, "TileTurquoise", apc, 11.68, 1.45, 1.82, 0, PI, sg)
        K.cyl_wall(p, "TileTurquoise", apc, 10.97, 1.45, 1.82, 0, PI, sg, inward=True)
        K.ring_box(b, "LimestoneCarved", apc, 10.9, 11.75, 1.82, 2.2, 0, PI, sg, skip="ends")
        K.ring(p, "Brass", (0, W_APSE, W_SPR), W_HW_R, 0.4, 0.46, seg=sg, a0=0, a1=PI, chamfer=ch * 0.7)
        K.ring(p, "Copper", (0, W_APSE, W_SPR - 0.08), 11.72, 0.38, 0.58, seg=sg, a0=0, a1=PI)
        for i in range(pick(lod, 12, 6)):
            a = PI * (i + 0.5) / pick(lod, 12, 6)
            q = V((math.cos(a) * W_HW_G, W_APSE + math.sin(a) * W_HW_G, 0))
            K.beam(p, "Iron", q + V((0, 0, 2.2)), q + V((0, 0, W_SPR - 0.2)), 0.12, 0.14, side=V((math.cos(a), math.sin(a), 0)), cell=6, caps=False)
    # --- ribs ------------------------------------------------------------------------------------
    nm = pick(lod, 18, 10, 6)
    nl = pick(lod, 6, 3, 2)
    ns = pick(lod, 12, 6, 4)
    for vc in W_RIBS:
        K.sweep(p, "Brass", main_rib(vc, nm), 0.46, 0.75, side=K.Y, chamfer=ch)
        for sgn in (-1, 1):
            if vc == W_RIBS[-1] and sgn > 0:
                continue
            for sx in (-1, 1):
                pts = side_limb(vc, sgn, sx, nl)
                K.sweep(p, "Brass", pts, K.lerp_list(0.46, 0.34, nl), K.lerp_list(0.46, 0.42, nl), normal=lambda q: V((q.x, 0.0, max(0.0, q.z - W_SPR) * 0.9 + 0.01)), tri=tri)
    sec = [W_RIBS[0] - 4.0] + [vc + 4.0 for vc in W_RIBS[:-1]]
    for vm in sec:
        K.sweep(p, "Brass", K.arc_xz(W_HW_R, W_SPR, W_RISE_R, vm, ns, W_T_SEC, PI - W_T_SEC), 0.34, 0.42, side=K.Y, tri=tri)
        if lod == 0:
            for sx in (-1, 1):
                q = V((sx * vx(W_SEC_Z, W_HW_R, W_RISE_R), vm, W_SEC_Z))
                K.lathe_axis(p, "Brass", [(0.0, -0.42), (0.24, -0.32), (0.33, 0.0), (0.24, 0.32), (0.0, 0.42)], q, (0, 0, 1), 8)
    # first half-bay limbs from the drum side
    for sx in (-1, 1):
        pts = side_limb(W_V0 + 0.5, 1, sx, nl, reach=W_RIBS[0] - 4.0 - W_V0 - 0.5)
        K.sweep(p, "Brass", pts, 0.4, 0.42, normal=lambda q: V((q.x, 0.0, max(0.0, q.z - W_SPR) * 0.9 + 0.01)), chamfer=ch * 0.8, tri=tri)
    na = pick(lod, 10, 5, 3)
    for a in APSE_ANGLES:
        K.sweep(p, "Brass", apse_rib(a, na), 0.42, K.lerp_list(0.7, 0.5, na + 2), side=K.Z.cross(apse_dir(a)), chamfer=ch, tri=tri)
    if lod < 2:
        # apse rings
        for tdeg in (38.0, 66.0):
            t = math.radians(tdeg)
            pts = [apse_pt(-PI / 2 + PI * i / sg, t) for i in range(sg + 1)]
            K.sweep(p, "Copper", pts, 0.2, 0.26, side=K.Z, caps=False)
        hub = V((0, W_APSE, W_SPR + W_RISE_R))
        K.lathe_axis(p, "Brass", [(0.0, -0.7), (0.7, -0.55), (1.15, -0.1), (1.15, 0.25), (0.6, 0.5), (0.0, 0.55)], hub, (0, 0, 1), pick(lod, 12, 8))
    # ridge, purlins, glazing bars, cresting
    K.beam(p, "Brass", (0, W_V0, W_SPR + W_RISE_R), (0, W_APSE, W_SPR + W_RISE_R), 0.4, 0.46, side=K.X, cell=cellw, chamfer=ch * 0.7, tri=tri)
    if lod < 2:
        for tdeg in (32.0, 61.0):
            t = math.radians(tdeg)
            for sx in (-1, 1):
                x, z = sx * W_HW_G * math.cos(t), W_SPR + W_RISE * math.sin(t)
                nrm = V((sx * math.cos(t) / W_HW_G, 0, math.sin(t) / W_RISE)).normalized()
                K.beam(p, "Copper", V((x, W_V0, z)) - nrm * 0.05, V((x, W_APSE, z)) - nrm * 0.05, 0.2, 0.28, side=nrm.cross(K.Y), cell=cellw, caps=False)
        step = 2.0 if lod == 0 else 4.0
        y = W_V0 + 0.5
        nb = pick(lod, 12, 8)
        while y < W_APSE - 0.5:
            if not any(abs(y - vc) < 0.5 for vc in W_RIBS + sec):
                K.sweep(p, "Iron", K.arc_xz(W_HW_G, W_SPR, W_RISE, y, nb), 0.1, 0.18, side=K.Y, caps=False)
            y += step
        if lod == 0:
            for a_deg in (-75, -45, -15, 15, 45, 75):
                a = math.radians(a_deg)
                K.sweep(p, "Iron", [apse_pt(a, math.radians(tt)) for tt in (0, 14, 28, 42, 56, 66)], 0.1, 0.18, side=K.Z.cross(apse_dir(a)), caps=False)
        K.beam(p, "Copper", (0, W_V0 + 1, W_SPR + W_RISE + 0.18), (0, W_APSE, W_SPR + W_RISE + 0.18), 0.3, 0.26, side=K.X, cell=cellw * 2)
        y = W_V0 + 2.5
        while y < W_APSE:
            z0 = W_SPR + W_RISE + 0.3
            w, h = 0.2, 0.9
            K.face(p, "Brass", [(0, y - w, z0), (0, y + w, z0), (0, y, z0 + h)], (1, 0, 0))
            K.face(p, "Brass", [(0, y - w, z0), (0, y + w, z0), (0, y, z0 + h)], (-1, 0, 0))
            y += 3.0
    # ridge ventilator turrets and the apse finial: the wings' silhouette accents
    for vv in (49.0, 65.0):
        z0 = W_SPR + W_RISE - 0.1
        sgs = pick(lod, 8, 6, 5)
        p.lathe("Copper", [(1.5, z0), (1.5, z0 + 0.5), (1.2, z0 + 0.7), (1.2, z0 + 1.9), (1.75, z0 + 2.1), (1.4, z0 + 2.7), (0.5, z0 + 3.4), (0.15, z0 + 4.3), (0.0, z0 + 4.5)], sgs, (0, vv, 0))
        if lod < 2:
            p.lathe("Brass", [(0.0, z0 + 4.3), (0.2, z0 + 4.4), (0.26, z0 + 4.65), (0.08, z0 + 4.9), (0.05, z0 + 5.6), (0.0, z0 + 5.7)][1:], 6, (0, vv, 0))
    z0 = W_SPR + W_RISE_R + 0.4
    p.lathe("Copper", [(1.1, z0 - 0.3), (1.2, z0), (0.8, z0 + 0.7), (0.3, z0 + 1.7), (0.1, z0 + 3.6), (0.0, z0 + 3.8)], pick(lod, 8, 6, 5), (0, W_APSE, 0))
    # --- glass -----------------------------------------------------------------------------------
    nga = pick(lod, 6, 4, 3)
    ys = [W_V0] + (W_RIBS if lod < 2 else [57.0, 73.0])
    for sx in (-1, 1):
        for i in range(len(ys) - 1):
            ya, yb = ys[i], ys[i + 1]
            for j in range(nga):
                t0, t1 = (PI / 2) * j / nga, (PI / 2) * (j + 1) / nga
                q = [(sx * W_HW_G * math.cos(t0), ya, W_SPR + W_RISE * math.sin(t0)), (sx * W_HW_G * math.cos(t0), yb, W_SPR + W_RISE * math.sin(t0)), (sx * W_HW_G * math.cos(t1), yb, W_SPR + W_RISE * math.sin(t1)), (sx * W_HW_G * math.cos(t1), ya, W_SPR + W_RISE * math.sin(t1))]
                K.glass_quad(g, q, (sx, 0, 1), ya * 3 + j + sx + seed)
            K.glass_quad(g, [(sx * W_HW_G, ya, 2.2), (sx * W_HW_G, yb, 2.2), (sx * W_HW_G, yb, W_SPR), (sx * W_HW_G, ya, W_SPR)], (sx, 0, 0), ya + sx * 5 + seed)
    edges = [-PI / 2] + APSE_ANGLES + [PI / 2]
    if lod == 2:
        edges = [-PI / 2, -PI / 6, PI / 6, PI / 2]
    for i in range(len(edges) - 1):
        a0, a1 = edges[i], edges[i + 1]
        for j in range(nga):
            t0, t1 = (PI / 2) * j / nga, (PI / 2) * (j + 1) / nga
            q = [apse_pt(a0, t0), apse_pt(a1, t0), apse_pt(a1, t1), apse_pt(a0, t1)]
            if j == nga - 1:
                q = q[:3]
            K.glass_quad(g, q, apse_dir((a0 + a1) / 2) + K.Z * 0.5, i * 7 + j + seed)
        q0, q1 = apse_pt(a0, 0), apse_pt(a1, 0)
        K.glass_quad(g, [(q0.x, q0.y, 2.2), (q1.x, q1.y, 2.2), (q1.x, q1.y, W_SPR), (q0.x, q0.y, W_SPR)], apse_dir((a0 + a1) / 2), i + seed)
    # --- jungle planting -------------------------------------------------------------------------
    wing_garden(P, seed)
    return P


def wing_garden(P: K.Part, seed: int):
    lod = P.lod
    p = P.p
    if lod == 2:
        for i, vc in enumerate([W_V0 + 4] + W_RIBS[:-1]):
            for sx in (-1, 1):
                K.blob(p, "FoliageJade", (sx * 6.5, vc + 4, 3.0 + (i % 2) * 1.5), (3.2, 3.6, 3.4 + (i % 3)), seed + i * 2 + sx, 1, 0.3, 0.9, tint=(0.8, 0.8, 0.8))
        K.blob(p, "FoliageJade", (0, W_APSE + 3, 7.0), (5.0, 5.0, 4.5), seed, 1, 0.3, 0.9, tint=(0.75, 0.75, 0.75))
        return
    starts = [W_V0 + 1.5] + [vc + 1.3 for vc in W_RIBS[:-1]]
    ends = [vc - 1.3 for vc in W_RIBS]
    for i, (ya, yb) in enumerate(zip(starts, ends)):
        for sx in (-1, 1):
            Rn = K.rnd(seed * 3 + i * 17 + (0 if sx > 0 else 7))
            sd = seed * 5 + i * 13 + (0 if sx > 0 else 101)
            N.raised_bed(P, 3.6, 9.7, ya, yb, sx)
            K.frond_palm(p, (sx * Rn.uniform(5.5, 8.5), Rn.uniform(ya + 1.2, yb - 1.2), 0.6), Rn.uniform(6.0, 10.0), sd, 9, 4.0, lod, lean=(Rn.uniform(-0.9, 0.9), Rn.uniform(-0.9, 0.9)))
            if i % 2 == (0 if sx > 0 else 1):
                K.small_tree(p, (sx * Rn.uniform(5.0, 8.0), Rn.uniform(ya + 1.0, yb - 1.0), 0.6), Rn.uniform(5.0, 7.5), 3.2, sd + 1, lod)
            for k in range(2 if lod == 0 else 1):
                K.shrub(p, (sx * Rn.uniform(4.8, 8.6), ya + (yb - ya) * (k + 0.5) / 2 + Rn.uniform(-0.5, 0.5), 0.7 + 0.8), Rn.uniform(1.1, 1.7), sd + 5 + k, lod)
            if lod == 0:
                for k in range(3):
                    K.fern(p, (sx * Rn.uniform(4.0, 9.2), Rn.uniform(ya + 0.5, yb - 0.5), 0.7), Rn.uniform(1.0, 1.6), 6, sd + 20 + k)
    # specimen tree in the apse, on the axis: the eye's target looking into the wing from the rotunda
    cy = W_APSE + 3.2
    K.ring_box(P.b, "LimestoneCarved", (0, cy, 0), 2.6, 3.0, 0.0, 0.7, seg=pick(lod, 16, 8), skip="bot")
    K.annulus(p, "Moss", (0, cy, 0.6), 0.0, 2.6, 0, K.TAU, pick(lod, 16, 8), 1, tint=(0.42, 0.4, 0.36))
    K.small_tree(p, (0, cy, 0.5), 10.5, 4.6, seed + 77, lod)
    if lod == 0:
        Rn = K.rnd(seed + 5)
        for k in range(5):
            K.fern(p, (Rn.uniform(-2, 2), cy + Rn.uniform(-2, 2), 0.6), 1.3, 6, seed + 90 + k)


def build_wing(lod: int, side: int) -> K.Part:
    """side = +1 -> Shell_WingR (x > 0), -1 -> Shell_WingL."""
    local = build_wing_local(lod, 11 if side > 0 else 29)
    P = K.Part(lod)
    R.place_part(P, local, wing_xf(side))
    return P
