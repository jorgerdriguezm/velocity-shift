"""Glasshouse: the cistern court (rear arch, basin, rim walls with spouts, colonnade arms, exit terrace)."""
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

Y_ARCH = 186.0
B_Y0, B_Y1 = 196.0, 236.0     # basin
B_HW = 22.0
B_FLOOR = -1.7
WATER_Z = -0.9
RIM_W = 1.2
SIDE_RIM_Z = 1.5              # the side rim walls carry a copper channel and the spouts
END_RIM_Z = 0.45
Y_END = 262.0
SPOUTS = [201.0, 208.6, 216.4, 224.2, 231.4]
ARM_S = [i / 8 for i in range(9)]


def arm_pt(s):
    """Centre line of the right colonnade arm, s in 0..1 (opens outward toward daylight)."""
    return V((27.5 + 15.0 * s ** 1.7, 192.0 + 62.0 * s, 0.0))


def arm_x(y):
    s = min(1.0, max(0.0, (y - 192.0) / 62.0))
    return 27.5 + 15.0 * s ** 1.7


def arm_tan(s):
    a, c2 = arm_pt(max(0.0, s - 0.01)), arm_pt(min(1.0, s + 0.01))
    return (c2 - a).normalized()


def court_floor(P: K.Part):
    lod = P.lod
    if lod == 2:
        t = C.Builder()
        K.grid(t, "Paving", (3.6, 190, 0), (26, 0, 0), (0, 72, 0), 1, 1, (0, 0, 1))
        K.gbox(t, "LimestoneCarved", (B_HW, B_Y0, WATER_Z), (B_HW + RIM_W, B_Y1, SIDE_RIM_Z), cell=50, skip="-z")
        K.merge(P.p, t)
        K.merge(P.p, t, K.mirror_x())
        return
    t = C.Builder()
    hw_portal = R.PORTAL_NAVE[0]

    def cell(x, y):
        r = math.hypot(x, y - R.CY)
        in_portal = x < hw_portal and y < 190.0
        if not in_portal and r < 33.6:
            return None
        if x > 30.0 and y < 168.4:
            return None
        if y < Y_ARCH:
            return None if x < hw_portal else ((0.0, "Paving") if r > 33.6 else None)
        # basin
        if x < B_HW and B_Y0 < y < B_Y1:
            return (B_FLOOR, "TileDeep")
        ch = N.RILL[0] < x < N.RILL[1] and y < B_Y0
        if ch:
            return (N.RILL_Z, "TileDeep")
        if 4.4 < x < 5.8 and y < B_Y0:
            return (0.12 if y < B_Y0 - RIM_W else END_RIM_Z, "LimestoneCarved")
        if B_HW < x < B_HW + RIM_W and B_Y0 - RIM_W < y < B_Y1 + RIM_W:
            return (SIDE_RIM_Z, "LimestoneCarved")
        if x < B_HW and (B_Y0 - RIM_W < y < B_Y0 or B_Y1 < y < B_Y1 + RIM_W):
            return (END_RIM_Z, "LimestoneCarved")
        # outside the colonnade there is no floor (the stylobate covers the stepped edge)
        if y > 190.0 and x > arm_x(y) + 0.3:
            return None
        if y <= 190.0 and x > 40.0:
            return None
        if y > 258.0 and x > 30.0:
            return None
        # tile border round the basin and a band across the exit terrace
        if B_HW + RIM_W < x < B_HW + RIM_W + 0.4 and B_Y0 - RIM_W - 0.4 < y < B_Y1 + RIM_W + 0.4:
            return (0.0, "TileTurquoise")
        if x < B_HW + RIM_W + 0.4 and (B_Y0 - RIM_W - 0.4 < y < B_Y0 - RIM_W or B_Y1 + RIM_W < y < B_Y1 + RIM_W + 0.4):
            return (0.0, "TileTurquoise")
        if 247.6 < y < 248.0 and x < 30.0:
            return (0.0, "TileCream")
        return (0.0, "Paving")

    xs = [N.DECK, 4.4, 4.6, 5.6, 5.8, hw_portal, B_HW, B_HW + RIM_W, B_HW + RIM_W + 0.4]
    xa = 24.0
    stepx = pick(lod, 1.0, 2.0)
    while xa <= 44.01:
        xs.append(xa)
        xa += stepx
    ys = [170.0, Y_ARCH, 190.0, B_Y0 - RIM_W - 0.4, B_Y0 - RIM_W, B_Y0, B_Y1, B_Y1 + RIM_W, B_Y1 + RIM_W + 0.4, 247.6, 248.0, 258.0, Y_END]
    K.terrace(t, xs, ys, cell, riser="Limestone", max_cell=pick(lod, 3.0, 6.0), skirt_x0=0.0)
    K.merge(P.p, t)
    K.merge(P.p, t, K.mirror_x())
    p = P.p
    # under the runner's lanes: basin floor and the end walls below z = -1
    K.grid(p, "TileDeep", (-N.DECK, B_Y0, B_FLOOR), (2 * N.DECK, 0, 0), (0, B_Y1 - B_Y0, 0), 2, pick(lod, 12, 6), (0, 0, 1))
    for (yy, tw) in ((B_Y0, (0, 1, 0)), (B_Y1, (0, -1, 0))):
        K.face(p, "Limestone", [(-N.DECK, yy, B_FLOOR), (N.DECK, yy, B_FLOOR), (N.DECK, yy, -1.0), (-N.DECK, yy, -1.0)], tw)
    for sx in (-1, 1):
        # edge skirts beside the runner's strip (court and terrace)
        for (ya, yb) in ((Y_ARCH, B_Y0 - RIM_W), (B_Y1 + RIM_W, Y_END)):
            K.grid(p, "Limestone", (sx * N.DECK, ya, -0.5), (0, yb - ya, 0), (0, 0, 0.5), max(1, round((yb - ya) / 4)), 1, (-sx, 0, 0))
        for (ya, yb) in ((B_Y0 - RIM_W, B_Y0), (B_Y1, B_Y1 + RIM_W)):
            K.face(p, "LimestoneCarved", [(sx * N.DECK, ya, -1.0), (sx * N.DECK, yb, -1.0), (sx * N.DECK, yb, END_RIM_Z), (sx * N.DECK, ya, END_RIM_Z)], (-sx, 0, 0))
        # glazed tile band at the waterline, all round the basin
        zb0, zb1 = -1.2, -0.55
        K.grid(p, "TileTurquoise", (sx * (B_HW - 0.02), B_Y0, zb0), (0, B_Y1 - B_Y0, 0), (0, 0, zb1 - zb0), pick(lod, 12, 4), 1, (-sx, 0, 0))
        for (yy, tw, off) in ((B_Y0, (0, 1, 0), 0.02), (B_Y1, (0, -1, 0), -0.02)):
            K.grid(p, "TileTurquoise", (sx * N.DECK, yy + off, zb0), (sx * (B_HW - N.DECK), 0, 0), (0, 0, zb1 - zb0), pick(lod, 6, 2), 1, tw)
        # tile panels on the terrace face of the side rim wall
        if lod == 0:
            K.grid(p, "TileTurquoise", (sx * (B_HW + RIM_W + 0.02), B_Y0 - 0.6, 0.55), (0, B_Y1 - B_Y0 + 1.2, 0), (0, 0, 0.5), 12, 1, (sx, 0, 0))
            K.grid(p, "TileDeep", (sx * (B_HW + RIM_W + 0.03), B_Y0 - 0.6, 1.05), (0, B_Y1 - B_Y0 + 1.2, 0), (0, 0, 0.1), 12, 1, (sx, 0, 0))
            K.grid(p, "TileTurquoise", (sx * (B_HW - 0.02), B_Y0, 0.4), (0, B_Y1 - B_Y0, 0), (0, 0, 0.45), 12, 1, (-sx, 0, 0))


def spouts_and_water(P: K.Part):
    lod = P.lod
    p, b, w = P.p, P.b, P.w
    if lod == 2:
        w.strip("Water", [(-B_HW, B_Y0, WATER_Z), (-B_HW, B_Y1, WATER_Z)], [(B_HW, B_Y0, WATER_Z), (B_HW, B_Y1, WATER_Z)])
        return
    # water surface: one ribbon, V along +Y in metres
    n = 10
    w.strip("Water", [(-B_HW, B_Y0 + (B_Y1 - B_Y0) * i / n, WATER_Z) for i in range(n + 1)], [(B_HW, B_Y0 + (B_Y1 - B_Y0) * i / n, WATER_Z) for i in range(n + 1)])
    for sx in (-1, 1):
        # copper channel along the top of the side rim, fed from the building, with its own water
        x0, x1 = sx * (B_HW + 0.22), sx * (B_HW + RIM_W - 0.22)
        ya, yb = B_Y0 - 0.9, B_Y1 + 0.6
        cell = pick(lod, 4.0, 10.0)
        for (xa, xb, top) in ((x0, x0 + sx * 0.1, True), (x1 - sx * 0.1, x1, True)):
            K.gbox(p, "Copper", (xa, ya, SIDE_RIM_Z), (xb, yb, SIDE_RIM_Z + 0.34), cell=cell, skip="-z")
        K.gbox(p, "CopperPatina", (x0 + sx * 0.1, ya, SIDE_RIM_Z), (x1 - sx * 0.1, yb, SIDE_RIM_Z + 0.08), cell=cell, skip="-z-x+x")
        for yy in (ya, yb):
            K.gbox(p, "Copper", (x0, yy - 0.1, SIDE_RIM_Z), (x1, yy, SIDE_RIM_Z + 0.34), cell=cell, skip="-z")
        m = 8
        L = [(min(x0, x1) + 0.1, ya + (yb - ya) * i / m, SIDE_RIM_Z + 0.24) for i in range(m + 1)]
        Rr = [(max(x0, x1) - 0.1, ya + (yb - ya) * i / m, SIDE_RIM_Z + 0.24) for i in range(m + 1)]
        w.strip("Water", L, Rr)
        # spouts through the wall, each a copper throat with a brass sun mask and a falling sheet
        for i, yy in enumerate(SPOUTS):
            xi = sx * B_HW
            mouth = V((xi - sx * 0.95, yy, 1.02))
            path = [V((xi + sx * 0.15, yy, 1.22)), V((xi - sx * 0.35, yy, 1.24)), V((xi - sx * 0.75, yy, 1.16)), mouth]
            K.limb(p, "Copper", path, 0.2, 0.15, sides=pick(lod, 8, 5), caps=True)
            K.lathe_axis(p, "CopperPatina", [(0.14, -0.06), (0.2, -0.06), (0.21, 0.04), (0.14, 0.04)], mouth, (-sx, 0, -0.4), pick(lod, 8, 5))
            if lod == 0:
                c = (xi - sx * 0.02, yy, 1.22)
                K.lathe_axis(p, "Brass", [(0.62, 0.0), (0.62, 0.07), (0.46, 0.14), (0.3, 0.14), (0.22, 0.2)], c, (-sx, 0, 0), 14)
                for k in range(8):
                    a = K.TAU * k / 8 + 0.39
                    c0 = V((c[0] - sx * 0.05, yy + math.cos(a) * 0.58, 1.22 + math.sin(a) * 0.58))
                    tip = V((c[0] - sx * 0.04, yy + math.cos(a) * 0.95, 1.22 + math.sin(a) * 0.95))
                    sd = V((0, -math.sin(a), math.cos(a))) * 0.1
                    K.face(p, "Brass", [c0 - sd, c0 + sd, tip], (-sx, 0, 0))
            # the fall: a ribbon, UV.v down the fall
            nf = pick(lod, 6, 3)
            wl, wr = [], []
            for k in range(nf + 1):
                f = k / nf
                x = mouth.x - sx * (0.1 + 0.85 * f)
                z = mouth.z - 0.03 - (mouth.z - 0.03 - WATER_Z + 0.03) * f * f
                hwid = 0.15 + 0.12 * f
                wl.append((x, yy - hwid, z))
                wr.append((x, yy + hwid, z))
            w.strip("WaterFall", wl, wr, double=False)
    # the two rills pour through notches in the head rim
    for sx in (-1, 1):
        xa, xb = sx * N.RILL[0], sx * N.RILL[1]
        lo, hi = min(xa, xb), max(xa, xb)
        wl = [(lo + 0.05, B_Y0 - 0.02, N.RILL_Z + 0.12), (lo + 0.05, B_Y0 + 0.22, N.RILL_Z + 0.02), (lo + 0.05, B_Y0 + 0.36, WATER_Z - 0.02)]
        wr = [(hi - 0.05, B_Y0 - 0.02, N.RILL_Z + 0.12), (hi - 0.05, B_Y0 + 0.22, N.RILL_Z + 0.02), (hi - 0.05, B_Y0 + 0.36, WATER_Z - 0.02)]
        w.strip("WaterFall", wl, wr)
        K.gbox(b, "CopperPatina", (lo - 0.05, B_Y0 - 0.25, N.RILL_Z - 0.06), (hi + 0.05, B_Y0 + 0.14, N.RILL_Z), cell=3)


def arcade_column(lod, h=5.2):
    """Small branching column for the colonnade, at the origin; limbs are added by the caller."""
    p, b = C.Builder(), C.Builder()
    if lod == 2:
        K.gbox(p, "LimestoneCarved", (-0.4, -0.4, 0), (0.4, 0.4, h), cell=9, skip="-z+z")
        return p, b
    seg = pick(lod, 12, 8)
    K.gbox(b, "LimestoneCarved", (-0.72, -0.72, 0.4), (0.72, 0.72, 0.85), cell=3, skip="-z")
    if lod == 0:
        prof = [(0.6, 0.85), (0.6, 0.97), (0.5, 1.05), (0.55, 1.13), (0.44, 1.25), (0.42, 1.4), (0.36, h - 0.5), (0.42, h - 0.44), (0.42, h - 0.36), (0.37, h - 0.3), (0.42, h - 0.15), (0.56, h), (0.0, h + 0.05)]
    else:
        prof = [(0.58, 0.85), (0.58, 1.0), (0.43, 1.25), (0.36, h - 0.45), (0.56, h), (0.0, h + 0.05)]
    p.lathe("LimestoneCarved", prof, seg, (0, 0, 0))
    p.lathe("TileTurquoise", [(0.4, 2.3), (0.45, 2.3), (0.45, 2.62), (0.4, 2.62)], seg, (0, 0, 0))
    p.lathe("Brass", [(0.35, h - 0.42), (0.46, h - 0.42), (0.48, h - 0.35), (0.46, h - 0.28), (0.35, h - 0.28)], seg, (0, 0, 0))
    return p, b


def colonnade(P: K.Part, sx: int):
    """One arm. Built for the right side and mirrored for the left."""
    lod = P.lod
    T = K.Part(lod)
    p, b = T.p, T.b
    H = 5.2
    ENT = 7.5
    cu = arcade_column(lod, H)
    ns = pick(lod, 32, 16, 8)
    line = [arm_pt(i / ns) for i in range(ns + 1)]
    # stylobate
    K.sweep(b if lod == 0 else p, "LimestoneDark", [q + V((0, 0, 0.2)) for q in line], 0.4, 2.3, side=K.Z)
    if lod < 2:
        K.sweep(p, "TileTurquoise", [q + V((0, 0, 0.2)) for q in line], 0.16, 2.34, side=K.Z, caps=False)
    # entablature: carved beam, tile frieze, copper capping
    K.sweep(b if lod == 0 else p, "LimestoneCarved", [q + V((0, 0, ENT + 0.35)) for q in line], 0.7, 1.15, side=K.Z)
    if lod < 2:
        K.sweep(p, "TileTurquoise", [q + V((0, 0, ENT + 0.35)) for q in line], 0.3, 1.2, side=K.Z, caps=False)
        K.sweep(b if lod == 0 else p, "LimestoneCarved", [q + V((0, 0, ENT + 0.82)) for q in line], 0.24, 1.5, side=K.Z)
    K.sweep(p, "Copper", [q + V((0, 0, ENT + 1.0)) for q in line], 0.12, 1.6, side=K.Z)
    cols = [arm_pt(s) for s in ARM_S]
    for i, c in enumerate(cols):
        tn = arm_tan(ARM_S[i])
        ang = math.atan2(tn.y, tn.x)
        xf = Matrix.Translation(c) @ Matrix.Rotation(ang, 4, "Z")
        K.merge(p, cu[0], xf)
        K.merge(b, cu[1], xf)
        inward = V((-tn.y, tn.x, 0))
        if inward.x > 0:
            inward = -inward
        top = c + V((0, 0, H - 0.1))
        nl = pick(lod, 5, 3, 2)
        ch = pick(lod, 0.05, 0, 0)
        # arcade limbs to the neighbours' mid-span (pointed arches under the beam)
        for sgn in (-1, 1):
            j = i + sgn
            if j < 0 or j >= len(cols):
                continue
            mid = arm_pt((ARM_S[i] + ARM_S[j]) / 2) + V((0, 0, ENT - 0.05))
            pts = K.bezier(top, top + V((0, 0, 1.2)), mid - (mid - top).normalized() * 1.2 - V((0, 0, 0.5)), mid, nl)
            K.sweep(p, "Brass", pts, K.lerp_list(0.3, 0.22, nl), K.lerp_list(0.3, 0.24, nl), side=inward, chamfer=ch, tri=lod == 2)
        if lod == 2:
            continue
        # pergola rib reaching toward the water, with a short outward counter-limb
        tip = c + inward * 3.6 + V((0, 0, ENT + 1.0))
        pts = K.bezier(top, top + V((0, 0, 1.6)) + inward * 0.3, tip - inward * 1.4 + V((0, 0, 0.2)), tip, nl + 1)
        K.sweep(p, "Brass", pts, K.lerp_list(0.3, 0.16, nl + 1), K.lerp_list(0.34, 0.18, nl + 1), side=tn, chamfer=ch)
        out_tip = c - inward * 1.5 + V((0, 0, ENT + 1.35))
        K.sweep(p, "Brass", K.bezier(top, top + V((0, 0, 1.4)), out_tip + inward * 0.6 - V((0, 0, 0.3)), out_tip, nl), K.lerp_list(0.26, 0.14, nl), K.lerp_list(0.28, 0.16, nl), side=tn, chamfer=ch)
        if lod == 0:
            K.lathe_axis(p, "Brass", [(0.0, -0.3), (0.14, -0.2), (0.2, 0.0), (0.14, 0.2), (0.0, 0.3)], tip, (0, 0, 1), 6)
    if lod < 2:
        # coral awnings stretched between pergola ribs in alternate bays; vines elsewhere
        for i in range(len(cols) - 1):
            ca, cb = cols[i], cols[i + 1]
            ta, tb = arm_tan(ARM_S[i]), arm_tan(ARM_S[i + 1])
            ia, ib = V((-ta.y, ta.x, 0)), V((-tb.y, tb.x, 0))
            ia = -ia if ia.x > 0 else ia
            ib = -ib if ib.x > 0 else ib
            if i % 2 == 0:
                nu, nv = pick(lod, 4, 2), pick(lod, 3, 2)
                for u in range(nu):
                    for v2 in range(nv):
                        def pt(uu, vv):
                            base = ca.lerp(cb, uu)
                            inn = ia.lerp(ib, uu)
                            sag = 0.35 * math.sin(PI * uu)
                            return base + inn * (0.5 + 3.0 * vv) + V((0, 0, ENT + 0.95 + 0.05 * vv - sag))
                        K.face(p, "CoralFabric", [pt(u / nu, v2 / nv), pt((u + 1) / nu, v2 / nv), pt((u + 1) / nu, (v2 + 1) / nv), pt(u / nu, (v2 + 1) / nv)], (0, 0, 1))
            elif lod == 0:
                Rn = K.rnd(900 + i)
                for k in range(4):
                    f = Rn.uniform(0.15, 0.85)
                    q = ca.lerp(cb, f) + ia * Rn.uniform(-0.5, 0.5) + V((0, 0, ENT + 0.1))
                    K.vine(p, q, Rn.uniform(1.6, 3.0), Rn.uniform(0.8, 1.2), 950 + i * 5 + k, tint=(0.85, 0.9, 0.85))
    # end pylon at the tip of the arm
    e = arm_pt(1.0) + arm_tan(1.0) * 2.2
    K.gbox(b if lod < 2 else p, "LimestoneDark", (e.x - 1.3, e.y - 1.3, 0), (e.x + 1.3, e.y + 1.3, 0.9), cell=4, skip="-z")
    K.gbox(b if lod < 2 else p, "Limestone", (e.x - 1.1, e.y - 1.1, 0.9), (e.x + 1.1, e.y + 1.1, 8.6), cell=4, skip="-z")
    if lod < 2:
        K.gbox(p, "TileTurquoise", (e.x - 1.13, e.y - 1.13, 6.6), (e.x + 1.13, e.y + 1.13, 7.3), cell=4, skip="-z+z")
        K.gbox(b, "LimestoneCarved", (e.x - 1.3, e.y - 1.3, 8.6), (e.x + 1.3, e.y + 1.3, 9.0), cell=4)
    p.lathe("Copper", [(1.15, 9.0), (1.2, 9.15), (0.95, 9.8), (0.45, 10.6), (0.16, 11.6), (0.0, 11.9)], pick(lod, 8, 6, 5), (e.x, e.y, 0))
    R.place_part(P, T, None if sx > 0 else K.mirror_x())


def head_planters(P: K.Part):
    """Curved beds hugging the drum either side of the rear arch (they also hide the floor's edge)."""
    lod = P.lod
    p, b = P.p, P.b
    for sx in (-1, 1):
        a0 = math.radians(51) if sx > 0 else math.radians(180 - 64.5)
        a1 = math.radians(64.5) if sx > 0 else math.radians(180 - 51)
        sg = pick(lod, 8, 4, 2)
        K.ring_box(p, "Limestone", R.CEN, R.RO + 0.1, 35.4, 0.0, 0.8, a0, a1, sg, skip="bot top in")
        if lod < 2:
            K.ring_box(b, "LimestoneCarved", R.CEN, R.RO + 0.1, 35.5, 0.8, 0.97, a0 - 0.004, a1 + 0.004, sg, skip="in")
            K.cyl_wall(p, "TileTurquoise", R.CEN, 35.43, 0.3, 0.58, a0 + 0.01, a1 - 0.01, sg)
        K.annulus(p, "Moss", (0, R.CY, 0.985), R.RO + 0.3, 35.2, a0, a1, sg, 1, tint=(0.42, 0.4, 0.36))
        Rn = K.rnd(1200 + sx)
        for i in range(3):
            a = a0 + (a1 - a0) * (i + 0.5) / 3
            q = R.polar(34.2, a, 1.0)
            if lod == 2:
                K.blob(p, "FoliageJade", q + V((0, 0, 1.2)), 1.8, i, 1)
                continue
            if i == 1:
                K.frond_palm(p, q, Rn.uniform(5.0, 6.5), 1210 + i + sx, 10, 3.4, lod, lean=(0.5 * sx, 0.8))
            else:
                K.shrub(p, q + V((0, 0, 0.9)), Rn.uniform(1.2, 1.6), 1220 + i + sx * 3, lod)
            if lod == 0:
                K.fern(p, R.polar(34.4, a + 0.03, 1.0), 1.3, 6, 1230 + i + sx)


def terrace_dressing(P: K.Part):
    lod = P.lod
    if lod == 2:
        return
    for sx in (-1, 1):
        N.urn(P, (sx * 8.5, 241.5, 0), 1.2, 1.5, 1300 + sx, "tree")
        N.urn(P, (sx * 17.0, 252.0, 0), 1.0, 1.3, 1310 + sx, "palm")
        N.urn(P, (sx * 26.0, 192.4, 0), 1.0, 1.3, 1320 + sx, "shrub")
        if lod == 0:
            N.bench(P, (sx * 25.8, 216.0, 0), (-sx, 0))
            N.bench(P, (sx * 25.8, 226.0, 0), (-sx, 0))


def fountain_tree(P: K.Part, sx: int, y: float = 214.0):
    """A brass water-tree standing in the basin: tiled plinth, forked trunk, copper leaf-dishes that
    spill thin sheets back into the cistern. Outside the runner's strip (x = +-12)."""
    lod = P.lod
    p, b, w = P.p, P.b, P.w
    cx = sx * 12.0
    seg = pick(lod, 16, 8, 6)
    p.lathe("LimestoneCarved", [(2.3, B_FLOOR), (2.3, -0.6), (2.1, -0.45), (2.1, 0.15), (2.25, 0.25), (2.25, 0.42), (1.2, 0.55), (0.0, 0.55)], seg, (cx, y, 0))
    if lod == 2:
        K.sweep(p, "Brass", [V((cx, y, 0.5)), V((cx, y, 5.4))], 0.7, 0.7, side=K.X, tri=True)
        K.blob(p, "Copper", (cx, y, 7.4), (3.6, 3.6, 1.0), 3, 1, 0.1, 1.0)
        return
    p.lathe("TileTurquoise", [(2.13, -0.4), (2.13, 0.1)], seg, (cx, y, 0))
    p.lathe("Brass", [(0.95, 0.5), (1.0, 0.75), (0.62, 1.0), (0.5, 1.4), (0.46, 3.6), (0.6, 3.85), (0.0, 3.9)], pick(lod, 10, 6), (cx, y, 0))
    R = K.rnd(88 + sx)
    arms = [(20, 3.9, 6.4), (95, 3.2, 7.6), (160, 4.2, 5.9), (235, 3.4, 7.9), (300, 4.0, 6.8)]
    n = pick(lod, 6, 3)
    ch = pick(lod, 0.05, 0.0)
    for i, (az, reach, zt) in enumerate(arms):
        a = math.radians(az + (0 if sx > 0 else 180))
        out = V((math.cos(a), math.sin(a), 0))
        s0 = V((cx, y, 3.6)) + out * 0.2
        tip = V((cx, y, 0)) + out * reach + V((0, 0, zt))
        pts = K.bezier(s0, s0 + V((0, 0, (zt - 3.6) * 0.7)) + out * 0.2, tip - out * reach * 0.6 + V((0, 0, 0.3)), tip, n)
        K.sweep(p, "Brass", pts, K.lerp_list(0.42, 0.2, n), K.lerp_list(0.42, 0.22, n), side=K.Z.cross(out), chamfer=ch)
        # leaf-dish: shallow copper bowl, patina inside
        r = 1.15 + 0.2 * (i % 2)
        c = tip + out * (r * 0.7) - V((0, 0, 0.1))
        ds = pick(lod, 10, 6)
        K.lathe_axis(p, "Copper", [(0.0, -0.3), (r * 0.6, -0.22), (r, 0.0), (r * 1.04, 0.04)], c, (0, 0, 1), ds)
        K.lathe_axis(p, "CopperPatina", [(r * 1.04, 0.04), (r * 0.94, 0.03), (r * 0.55, -0.16), (0.0, -0.22)], c, (0, 0, 1), ds)
        # the spill: one sheet off the outer lip
        lip = c + out * r
        t = K.Z.cross(out)
        nf = pick(lod, 4, 2)
        wl, wr = [], []
        for k in range(nf + 1):
            f = k / nf
            q = lip + out * (0.05 + 0.5 * f) + V((0, 0, -(lip.z - WATER_Z) * f * f))
            hw2 = 0.3 - 0.1 * f
            wl.append(tuple(q - t * hw2))
            wr.append(tuple(q + t * hw2))
        w.strip("WaterFall", wl, wr)
    if lod == 0:
        K.lathe_axis(p, "Brass", [(0.0, -0.4), (0.3, -0.3), (0.42, 0.0), (0.3, 0.3), (0.1, 0.5), (0.06, 1.3), (0.0, 1.4)], (cx, y, 4.0), (0, 0, 1), 8)


def build_cistern(lod: int) -> K.Part:
    P = K.Part(lod)
    hw, spr, rise = R.PORTAL_NAVE
    R.place_part(P, R.portal_unit(lod, hw, spr, rise), R.PORTAL_XF["cistern"])
    court_floor(P)
    spouts_and_water(P)
    for sx in (-1, 1):
        colonnade(P, sx)
        fountain_tree(P, sx)
    head_planters(P)
    terrace_dressing(P)
    return P
