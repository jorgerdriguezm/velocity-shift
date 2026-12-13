"""Glasshouse: the receiving gate (Y 0..12) and the gallery / nave (Y 12..126)."""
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
pick = K.pick

# ---- shared plan numbers (building frame) -------------------------------------------------------
DECK = 3.6                 # |x| < DECK is the runner's: nothing of ours there
N_WALL = 12.0              # interior wall face
N_HW_G = 12.25             # glass surface half-width at the springing
N_HW_R = 12.05             # rib centre-line half-width
N_SPR = 7.0
N_RISE = 14.0              # glass crown z = 21
N_RISE_R = 13.8
NAVE_Y0, NAVE_Y1 = 3.2, 123.5
BAYS = [12.0 + 12.0 * i for i in range(10)]   # main ribs
SEC_Z = 12.6               # where the side limbs meet and the secondary rib starts
T_SEC = math.asin((SEC_Z - N_SPR) / N_RISE_R)
COLLAR_Z = 5.7
RILL = (4.6, 5.6)          # channel |x| range in the gallery
RILL_Z = -0.35
GATE_RILL_X = 11.0         # water-arch centre
GA_HW, GA_SPR, GA_RISE = 7.15, 9.5, 7.5      # great arch (clear 14.3 x 17.0)
GATE_HALF = 9.5            # central block half-width
GATE_END = 14.8
ROSE_Z = 22.0
ROSE_R = 3.3
# wheel bay (right side): a transverse dormer houses the outer half of the wheel
WHEEL = (12.5, 104.0, 7.6)
DORM_Y, DORM_HW, DORM_SPR, DORM_RISE = 102.0, 4.9, 9.0, 8.0
DORM_WALL = 0.6
DORM_X1 = 20.8


def gable_top(x):
    ax = abs(x)
    return 20.0 + 6.5 * math.sqrt(max(0.0, 1 - (ax / GATE_HALF) ** 2)) if ax < GATE_HALF else 20.0


def vault_x(z, hw=N_HW_G, rise=N_RISE):
    return hw if z <= N_SPR else hw * math.sqrt(max(0.0, 1 - ((z - N_SPR) / rise) ** 2))


def dorm_h(y):
    s = (y - DORM_Y) / DORM_HW
    return DORM_SPR + DORM_RISE * math.sqrt(1 - s * s) if abs(s) < 1 else None


def dorm_tcut(y, rise=N_RISE):
    h = dorm_h(y)
    return 0.0 if h is None else math.asin(min(1.0, (h - N_SPR) / rise))


# ---- rib paths (shared by the shell and its shadow proxy) -----------------------------------------


def main_rib_pts(y, n):
    pts = [V((N_HW_R, y, COLLAR_Z)), V((N_HW_R, y, 6.4))]
    pts += K.arc_xz(N_HW_R, N_SPR, N_RISE_R, y, n)
    pts += [V((-N_HW_R, y, 6.4)), V((-N_HW_R, y, COLLAR_Z))]
    return pts


def side_limb_pts(yc, sgn, sx, n, reach=6.0, amax=math.radians(62)):
    pts = []
    for i in range(n + 1):
        a = amax * i / n
        z = COLLAR_Z + (SEC_Z - COLLAR_Z) * math.sin(a) / math.sin(amax)
        y = yc + sgn * reach * (1 - math.cos(a)) / (1 - math.cos(amax))
        pts.append(V((sx * vault_x(z, N_HW_R, N_RISE_R), y, z)))
    return pts


def sec_rib_pts(y, n, t_right=None, t_left=None):
    t0 = T_SEC if t_right is None else t_right
    t1 = PI - (T_SEC if t_left is None else t_left)
    return K.arc_xz(N_HW_R, N_SPR, N_RISE_R, y, n, t0, t1)


def groin_pts(y_from, n):
    """Groin rib on the right side from the column at y_from (96 or 108) up to the dormer apex."""
    sgn = 1 if y_from < DORM_Y else -1
    pts = [V((N_HW_R, y_from, COLLAR_Z)), V((N_HW_R, y_from + sgn * 0.25, 7.6))]
    ya = DORM_Y - sgn * (DORM_HW - 0.12)
    for i in range(n + 1):
        f = i / n
        f = 1 - (1 - f) ** 1.5
        y = ya + (DORM_Y - ya) * f
        h = dorm_h(y)
        pts.append(V((vault_x(h, N_HW_R, N_RISE_R), y, h)))
    return pts


def in_wheel_bay(y):
    return 96.0 < y < 108.0


# ---- templates ------------------------------------------------------------------------------------


def column_unit(lod, x=N_HW_R, collar=COLLAR_Z):
    """Engaged branching column foot (right side, at y = 0): pedestal, shaft, collar. Limbs are added by
    the caller with the real paths. `collar` is the height the limbs grow from."""
    p, b = C.Builder(), C.Builder()
    dz = collar - 5.7

    def up(prof):
        return [(r, z + (dz if z > 3.0 else 0.0)) for (r, z) in prof]

    if lod == 2:
        K.gbox(p, "LimestoneCarved", (x - 0.6, -0.6, 0), (x + 0.6, 0.6, collar), cell=8)
        return p, b
    K.gbox(b, "LimestoneDark", (x - 0.9, -0.9, 0), (x + 0.9, 0.9, 0.45), cell=4, skip="-z")
    K.gbox(b, "Limestone", (x - 0.8, -0.8, 0.45), (x + 0.8, 0.8, 1.9), cell=4, skip="-z+z")
    K.gbox(b, "LimestoneCarved", (x - 0.88, -0.88, 1.9), (x + 0.88, 0.88, 2.2), cell=4)
    if lod == 0:
        K.face(p, "TileTurquoise", [(x - 0.83, -0.5, 0.75), (x - 0.83, 0.5, 0.75), (x - 0.83, 0.5, 1.6), (x - 0.83, -0.5, 1.6)], (-1, 0, 0))
        K.face(p, "TileCream", [(x - 0.85, 0, 0.9), (x - 0.85, 0.27, 1.175), (x - 0.85, 0, 1.45), (x - 0.85, -0.27, 1.175)], (-1, 0, 0))
        prof = [(0.0, 2.2), (0.72, 2.2), (0.72, 2.34), (0.62, 2.42), (0.67, 2.5), (0.67, 2.58), (0.54, 2.68), (0.52, 2.8), (0.47, 5.2), (0.53, 5.26), (0.53, 5.34), (0.48, 5.4), (0.52, 5.5), (0.68, 5.74), (0.72, 5.8), (0.72, 5.92), (0.0, 5.92)]
        p.lathe("LimestoneCarved", up(prof), 14, (x, 0, 0))
        zb = 3.2 + dz * 0.5
        p.lathe("TileTurquoise", [(0.49, zb), (0.55, zb), (0.55, zb + 0.32), (0.49, zb + 0.32)], 14, (x, 0, 0))
        p.lathe("TileDeep", [(0.49, zb + 0.32), (0.565, zb + 0.32), (0.565, zb + 0.4), (0.49, zb + 0.4)], 14, (x, 0, 0))
        p.lathe("Brass", up([(0.46, 5.36), (0.6, 5.36), (0.63, 5.45), (0.6, 5.54), (0.46, 5.54)]), 14, (x, 0, 0))
    else:
        prof = [(0.0, 2.2), (0.7, 2.2), (0.7, 2.4), (0.53, 2.65), (0.47, 5.25), (0.7, 5.8), (0.7, 5.92), (0.0, 5.92)]
        p.lathe("LimestoneCarved", up(prof), 8, (x, 0, 0))
        zb = 3.2 + dz * 0.5
        p.lathe("TileTurquoise", [(0.49, zb), (0.55, zb), (0.55, zb + 0.35), (0.49, zb + 0.35)], 8, (x, 0, 0))
    return p, b


def buttress_unit(lod, h=8.0, depth=2.6, fly=True, fly_to=(-0.75, 11.9), width=1.6):
    """Exterior buttress, local frame: wall face at x = 0, outward = +x, centred on y = 0.
    Stepped limestone pier, copper cap, brass finial and a flying brass limb back onto the vault."""
    p, b = C.Builder(), C.Builder()
    hw = width / 2
    z1 = h * 0.55
    d2 = depth * 0.66
    if lod == 2:
        K.gbox(p, "Limestone", (0, -hw, 0), (depth, hw, z1), cell=20, skip="-z")
        K.gbox(p, "Limestone", (0, -hw * 0.85, z1), (d2, hw * 0.85, h), cell=20, skip="-z")
        if fly:
            K.sweep(p, "Brass", K.bezier((d2 * 0.5, 0, h - 0.2), (d2 * 0.5, 0, h + 2.0), (fly_to[0] + 1.0, 0, fly_to[1] - 0.5), (fly_to[0], 0, fly_to[1]), 3), 0.4, 0.5, side=K.Y, tri=True)
        return p, b
    K.gbox(b, "LimestoneDark", (0, -hw - 0.2, 0), (depth + 0.25, hw + 0.2, 0.6), cell=4, skip="-z")
    K.gbox(b, "Limestone", (0, -hw, 0.6), (depth, hw, z1), cell=3, skip="-z")
    # weathering slope (set-off)
    b.prism("LimestoneCarved", [(d2 - 0.02, z1), (depth + 0.06, z1), (d2 - 0.02, z1 + 0.7)], (0, -hw - 0.05, 0), (0, hw + 0.05, 0))
    K.gbox(b, "Limestone", (0, -hw * 0.85, z1), (d2, hw * 0.85, h), cell=3, skip="-z")
    # pitched copper cap
    b.prism("Copper", [(-0.05, h), (d2 + 0.12, h), (d2 * 0.5, h + 0.75)], (0, -hw * 0.85 - 0.1, 0), (0, hw * 0.85 + 0.1, 0))
    if lod == 0:
        K.face(p, "TileTurquoise", [(depth + 0.02, -hw + 0.12, 1.7), (depth + 0.02, hw - 0.12, 1.7), (depth + 0.02, hw - 0.12, 2.15), (depth + 0.02, -hw + 0.12, 2.15)], (1, 0, 0))
        K.face(p, "TileDeep", [(depth + 0.02, -hw + 0.12, 2.15), (depth + 0.02, hw - 0.12, 2.15), (depth + 0.02, hw - 0.12, 2.25), (depth + 0.02, -hw + 0.12, 2.25)], (1, 0, 0))
        p.lathe("Brass", [(0.0, h + 0.6), (0.2, h + 0.7), (0.26, h + 0.95), (0.1, h + 1.2), (0.05, h + 2.0), (0.0, h + 2.1)], 6, (d2 * 0.5, 0, 0))
    if fly:
        n = pick(lod, 6, 3)
        pts = K.bezier((d2 * 0.5, 0, h + 0.3), (d2 * 0.5, 0, h + 2.4), (fly_to[0] + 1.1, 0, fly_to[1] - 0.6), (fly_to[0], 0, fly_to[1]), n)
        K.sweep(p, "Brass", pts, K.lerp_list(0.42, 0.34, n), K.lerp_list(0.5, 0.4, n), side=K.Y, chamfer=pick(lod, 0.08, 0.0))
    return p, b


def place(P: K.Part, unit, xf):
    K.merge(P.p, unit[0], xf)
    K.merge(P.b, unit[1], xf)


# ---- floors ---------------------------------------------------------------------------------------

_CHAN = [  # rill channel rectangles (x0, x1, y0, y1) on the right side
    (GATE_RILL_X - 0.5, GATE_RILL_X + 0.5, -4.0, 11.4),
    (RILL[0], GATE_RILL_X + 0.5, 10.4, 11.4),
    (RILL[0], RILL[1], 10.4, 126.0),
]


def _in_rects(x, y, rects, grow=0.0):
    return any(r[0] - grow < x < r[1] + grow and r[2] - grow < y < r[3] + grow for r in rects)


def nave_floor(P: K.Part):
    lod = P.lod
    if lod == 2:
        return
    t = C.Builder()

    def cell(x, y):
        # solid masonry of the gate wall
        if 0.0 < y < 3.2 and not (x < GA_HW or GATE_HALF < x < 12.5):
            return None
        if y > 3.2 and x > N_WALL:
            return None
        if y > 0.0 and x > 12.5:
            return None
        if _in_rects(x, y, _CHAN):
            return (RILL_Z, "TileDeep")
        if _in_rects(x, y, _CHAN, 0.2) and y > -4.0 and y < 126.0:
            return (0.12, "LimestoneCarved")
        if y > 11.6 and 5.8 < x < 6.15:
            return (0.0, "TileTurquoise")
        if y > 11.6 and x > 6.15:
            # tile threshold under every main rib
            for yc in BAYS:
                if abs(y - yc) < 0.2:
                    return (0.0, "TileCream")
        return (0.0, "Paving")

    xs = [DECK, 4.4, 4.6, 5.6, 5.8, 6.15, GA_HW, GATE_HALF, 10.3, 10.5, 11.5, 11.7, N_WALL, 12.5, GATE_END]
    ys = [-4.0, 0.0, 3.2, 10.2, 10.4, 11.4, 11.6, 126.0]
    for yc in BAYS:
        ys += [yc - 0.2, yc + 0.2]
    K.terrace(t, xs, ys, cell, max_cell=pick(lod, 3.0, 6.5), skirt_x0=0.5)
    K.merge(P.p, t)
    K.merge(P.p, t, K.mirror_x())


# ---- gate -----------------------------------------------------------------------------------------


def rosette(P: K.Part, c=(0.0, -0.02, ROSE_Z)):
    """Sun rosette: carved frame, turquoise petals, brass rays, coral centre. Relief toward -Y."""
    lod = P.lod
    p = P.p
    ax = (0, -1, 0)
    cx, cy, cz = c

    def at(r, a, h):
        return (cx + r * math.cos(a), cy - h, cz + r * math.sin(a))

    seg = pick(lod, 32, 16, 12)
    if lod == 2:
        K.lathe_axis(p, "LimestoneCarved", [(0, 0.2), (ROSE_R + 0.1, 0.2), (ROSE_R + 0.1, 0.0)][::-1], c, ax, seg)
        K.lathe_axis(p, "TileTurquoise", [(2.7, 0.25), (0.9, 0.25)], c, ax, seg)
        K.lathe_axis(p, "Blossom", [(0.9, 0.3), (0, 0.5)], c, ax, 8)
        return
    K.lathe_axis(p, "LimestoneCarved", [(2.85, 0.0), (ROSE_R + 0.15, 0.0), (ROSE_R + 0.15, 0.34), (ROSE_R - 0.08, 0.46), (2.95, 0.36), (2.85, 0.1)], c, ax, seg)
    K.lathe_axis(p, "TileDeep", [(2.86, 0.08), (0.0, 0.08)], c, ax, seg)
    K.lathe_axis(p, "TileCream", [(1.05, 0.08), (1.05, 0.2), (0.8, 0.24), (0.74, 0.1)], c, ax, pick(lod, 20, 12))
    K.lathe_axis(p, "Blossom", [(0.74, 0.1), (0.74, 0.22), (0.5, 0.42), (0.2, 0.52), (0.0, 0.54)], c, ax, pick(lod, 16, 8))
    K.lathe_axis(p, "Brass", [(0.2, 0.5), (0.2, 0.62), (0.0, 0.7)], c, ax, 8)
    n = 16
    for i in range(n):
        a = K.TAU * i / n
        da = K.TAU / n
        # turquoise petal: raised lozenge with a ridge
        A, T = at(1.12, a, 0.1), at(2.78, a, 0.1)
        L, R = at(2.05, a + 0.125, 0.1), at(2.05, a - 0.125, 0.1)
        M = at(1.95, a, 0.3)
        mat = "TileTurquoise"
        if lod == 0:
            for tri in ((A, L, M), (L, T, M), (T, R, M), (R, A, M)):
                K.face(p, mat, tri, ax)
        else:
            K.face(p, mat, (A, L, T, R), ax)
        # brass ray between petals; every other one breaks through the stone frame
        am = a + da / 2
        long = i % 2 == 0
        r1 = ROSE_R + 1.0 if long else 2.8
        h0 = 0.5 if long else 0.2
        B0, B1 = at(1.25, am + 0.05, 0.1), at(1.25, am - 0.05, 0.1)
        Tp = at(r1, am, 0.36 if long else 0.12)
        Mid = at(1.6, am, h0)
        for tri in ((B0, Tp, Mid), (Tp, B1, Mid), (B1, B0, Mid)):
            K.face(p, "Brass", tri, ax)
        if long and lod == 0:
            Wl, Wr = at(2.9, am + 0.035, 0.36), at(2.9, am - 0.035, 0.36)
            K.face(p, "Brass", (Wl, Tp, at(2.9, am, 0.56)), ax)
            K.face(p, "Brass", (Tp, Wr, at(2.9, am, 0.56)), ax)


def door_leaf(lod):
    """Open bronze leaf, right side: hinged at the jamb, lying along +Y in the narthex."""
    p, b = C.Builder(), C.Builder()
    x0, x1 = GA_HW + 0.03, GA_HW + 0.25
    y0 = 3.32
    n = pick(lod, 8, 4, 2)
    W = 6.9

    def H(u):
        xa = GA_HW - u
        return GA_SPR + GA_RISE * math.sqrt(max(0.0, 1 - (xa / GA_HW) ** 2))

    us = [W * i / n for i in range(n + 1)]
    us[0] = 0.02
    for i in range(n):
        ua, ub = us[i], us[i + 1]
        ha, hb = H(ua), H(ub)
        nz = pick(lod, 4, 2, 1)
        for k in range(nz):
            f0, f1 = k / nz, (k + 1) / nz
            za0, za1 = 0.15 + (ha - 0.15) * f0, 0.15 + (ha - 0.15) * f1
            zb0, zb1 = 0.15 + (hb - 0.15) * f0, 0.15 + (hb - 0.15) * f1
            for xx, tw in ((x0, (-1, 0, 0)), (x1, (1, 0, 0))):
                K.face(p, "Iron", [(xx, y0 + ua, za0), (xx, y0 + ub, zb0), (xx, y0 + ub, zb1), (xx, y0 + ua, za1)], tw)
        K.face(p, "Brass", [(x0 - 0.02, y0 + ua, ha), (x1 + 0.02, y0 + ua, ha), (x1 + 0.02, y0 + ub, hb), (x0 - 0.02, y0 + ub, hb)], (0, 0, 1))
        K.face(p, "Iron", [(x0, y0 + ua, 0.15), (x1, y0 + ua, 0.15), (x1, y0 + ub, 0.15), (x0, y0 + ub, 0.15)], (0, 0, -1))
    K.face(p, "Brass", [(x0, y0 + W, 0.15), (x1, y0 + W, 0.15), (x1, y0 + W, H(W)), (x0, y0 + W, H(W))], (0, 1, 0))
    K.face(p, "Iron", [(x0, y0, 0.15), (x1, y0, 0.15), (x1, y0, H(0.02)), (x0, y0, H(0.02))], (0, -1, 0))
    if lod == 2:
        return p, b
    # brass rails
    for z in ((3.4, 6.5, 9.6, 12.7) if lod == 0 else (3.4, 9.6)):
        ue = W
        K.gbox(b, "Brass", (x0 - 0.07, y0 + 0.05, z - 0.13), (x1 + 0.07, y0 + ue - 0.02, z + 0.13), cell=4)
    if lod == 0:
        # coffers
        for k in range(7):
            ua, ub = k * W / 7 + 0.16, (k + 1) * W / 7 - 0.16
            for (za, zb) in ((0.55, 3.1), (3.7, 6.2), (6.8, 9.3), (9.9, 12.4), (13.0, 15.5)):
                top = min(H(ua), H(ub)) - 0.5
                if za + 0.8 > top:
                    continue
                zb = min(zb, top)
                for xx, sx in ((x0, -1), (x1, 1)):
                    xo = xx + sx * 0.06
                    q = [(xo, y0 + ua + 0.1, za + 0.1), (xo, y0 + ub - 0.1, za + 0.1), (xo, y0 + ub - 0.1, zb - 0.1), (xo, y0 + ua + 0.1, zb - 0.1)]
                    o = [(xx, y0 + ua, za), (xx, y0 + ub, za), (xx, y0 + ub, zb), (xx, y0 + ua, zb)]
                    K.face(p, "Iron", q, (sx, 0, 0), None, (0.8, 0.82, 0.8))
                    for e in range(4):
                        mid = (V(q[e]) + V(q[(e + 1) % 4])) / 2 - (V(q[0]) + V(q[2])) / 2
                        K.face(p, "Iron", [o[e], o[(e + 1) % 4], q[(e + 1) % 4], q[e]], mid + V((sx * 2, 0, 0)), None, (0.9, 0.9, 0.9))
        # sun medallions on the path side
        for (u, z, r) in ((3.45, 5.0, 1.15), (3.45, 11.2, 0.8)):
            K.lathe_axis(p, "Brass", [(0.0, 0.05), (r, 0.05), (r, 0.12), (r * 0.8, 0.2), (r * 0.45, 0.2), (r * 0.3, 0.34), (0.0, 0.4)][1:], (x0, y0 + u, z), (-1, 0, 0), 16)
            for i in range(8):
                a = K.TAU * i / 8
                c0 = V((x0 - 0.1, y0 + u + math.cos(a) * r * 0.95, z + math.sin(a) * r * 0.95))
                tip = V((x0 - 0.08, y0 + u + math.cos(a) * r * 1.55, z + math.sin(a) * r * 1.55))
                sd = V((0, -math.sin(a), math.cos(a))) * 0.14
                K.face(p, "Brass", [c0 - sd, c0 + sd, tip], (-1, 0, 0))
    return p, b


def gate(P: K.Part):
    lod = P.lod
    p, b = P.p, P.b
    seg = pick(lod, 28, 14, 10)
    # --- masonry -------------------------------------------------------------------------------
    K.arch_wall(p, "Limestone", 0, 0.0, 3.2, GA_HW, GA_SPR, GA_RISE, gable_top, -GATE_HALF, GATE_HALF, 0, seg, soffit_mat="LimestoneCarved", faces="fbste", flank_n=pick(lod, 4, 2, 2))
    for sx in (-1, 1):
        K.arch_wall(p, "Limestone", sx * GATE_RILL_X, 0.0, 3.2, 1.5, 3.6, 1.7, 11.0, min(sx * GATE_HALF, sx * GATE_END), max(sx * GATE_HALF, sx * GATE_END), 0, pick(lod, 12, 6, 4), soffit_mat="LimestoneCarved", faces="fbste")
    # gable coping: carved stone with a copper capping
    xs = [GATE_HALF * math.cos(PI * i / seg) for i in range(seg + 1)]
    cop = [V((x, 1.6, gable_top(x) + 0.2)) for x in xs]
    K.sweep(b if lod < 2 else p, "LimestoneCarved", cop, 3.8, 0.44, side=K.Y)
    K.sweep(p, "Copper", [q + V((0, 0, 0.3)) for q in cop], 4.0, 0.14, side=K.Y)
    # narthex side walls up to the springing
    for sx in (-1, 1):
        K.gbox(p, "Limestone", (sx * N_WALL, 3.2, 0), (sx * 12.7, 11.1, N_SPR), cell=pick(lod, 3, 8, 12), skip="-z")
    if lod == 2:
        K.gbox(p, "TileTurquoise", (-GATE_END, -0.06, 9.7), (GATE_END, 0.0, 10.5), cell=40, skip="+y")
        for sx in (-1, 1):
            K.gbox(p, "CoralFabric", (sx * 9.3, -3.4, 6.0), (sx * 12.7, 0, 6.3), cell=20)
            K.gbox(p, "LimestoneCarved", (sx * 13.1, 0.3, 11), (sx * 14.7, 2.9, 14.0), cell=20)
            p.lathe("Copper", [(1.25, 14.0), (0.9, 14.8), (0.3, 15.8), (0.0, 16.6)], 6, (sx * 13.9, 1.6, 0))
        K.arch_band(p, "LimestoneCarved", (0, -0.2, GA_SPR), GA_HW, GA_RISE, 0.4, 1.0, 10)
        rosette(P)
        for u in door_leaf(2)[:1]:
            K.merge(p, u)
            K.merge(p, u, K.mirror_x())
        p.lathe("Brass", [(0.0, 26.9), (0.5, 27.0), (0.2, 27.8), (0.9, 28.3), (0.2, 28.9), (0.0, 29.6)], 6, (0, 1.6, 0))
        return

    # --- dressing, built for the right half and mirrored --------------------------------------
    hp, hb = C.Builder(), C.Builder()
    # plinth course and imposts
    for (xa, xb) in ((GA_HW, GATE_HALF), (12.5, GATE_END)):
        K.gbox(hb, "LimestoneDark", (xa, -0.2, 0), (xb + (0.2 if xb == GATE_END else 0), 0.0, 1.15), cell=3, skip="-z+y")
    K.gbox(hb, "LimestoneCarved", (GA_HW - 0.12, -0.28, 9.2), (GATE_HALF + 0.05, 3.3, 9.62), cell=3)
    K.gbox(hp, "TileTurquoise", (GA_HW, -0.05, 8.45), (GATE_HALF, 0.0, 9.2), cell=3, skip="+y-z+z")
    K.gbox(hp, "TileDeep", (GA_HW, -0.07, 8.3), (GATE_HALF, 0.0, 8.45), cell=3, skip="+y")
    # side block: tile frieze, cornice, end turret
    K.gbox(hp, "TileTurquoise", (GATE_HALF, -0.05, 9.6), (GATE_END, 0.0, 10.45), cell=3, skip="+y-z+z")
    K.gbox(hp, "TileDeep", (GATE_HALF, -0.07, 9.45), (GATE_END, 0.0, 9.6), cell=3, skip="+y")
    if lod == 0:
        for i in range(5):
            xc = GATE_HALF + 0.55 + i * 1.05
            K.face(hp, "TileCream", [(xc, -0.075, 9.72), (xc + 0.3, -0.075, 10.02), (xc, -0.075, 10.32), (xc - 0.3, -0.075, 10.02)], (0, -1, 0))
    K.gbox(hb, "LimestoneCarved", (GATE_HALF, -0.32, 10.55), (GATE_END + 0.3, 3.5, 11.0), cell=3)
    K.gbox(hb, "Limestone", (13.0, 0.35, 11.0), (14.7, 2.85, 13.5), cell=3, skip="-z")
    K.gbox(hb, "LimestoneCarved", (12.9, 0.25, 13.5), (14.8, 2.95, 13.8), cell=3)
    hp.lathe("Copper", [(1.2, 13.8), (1.28, 13.95), (1.1, 14.5), (0.6, 15.1), (0.28, 15.9), (0.1, 16.6), (0.0, 16.8)], pick(lod, 10, 6), (13.85, 1.6, 0))
    hp.lathe("Brass", [(0.0, 16.6), (0.16, 16.7), (0.26, 16.95), (0.16, 17.2), (0.05, 17.9), (0.0, 18.0)], 6, (13.85, 1.6, 0))
    # shoulder finial
    hp.lathe("Brass", [(0.0, 20.5), (0.34, 20.6), (0.44, 21.0), (0.2, 21.4), (0.3, 21.8), (0.08, 22.9), (0.0, 23.1)], pick(lod, 8, 5), (GATE_HALF - 0.6, 1.6, 0))
    # great-arch dressing below the springing: tile panel on the jamb
    K.face(hp, "TileTurquoise", [(GA_HW - 0.025, 0.9, 1.3), (GA_HW - 0.025, 2.3, 1.3), (GA_HW - 0.025, 2.3, 9.2), (GA_HW - 0.025, 0.9, 9.2)], (-1, 0, 0))
    # engaged half-column on the pier front
    cx = 8.32
    if lod == 0:
        prof = [(0.98, 1.15), (0.98, 1.4), (0.86, 1.5), (0.9, 1.62), (0.78, 1.75), (0.7, 8.2), (0.78, 8.3), (0.78, 8.42), (0.72, 8.5), (0.95, 9.0), (1.0, 9.2)]
        hp.lathe("LimestoneCarved", prof, 10, (cx, 0.0, 0), Matrix.Translation((cx, 0, 0)) @ Matrix.Rotation(PI, 4, "Z") @ Matrix.Translation((-cx, 0, 0)), arc=PI)
        hp.lathe("TileTurquoise", [(0.74, 4.2), (0.8, 4.2), (0.8, 4.7), (0.74, 4.7)], 10, (cx, 0.0, 0), Matrix.Translation((cx, 0, 0)) @ Matrix.Rotation(PI, 4, "Z") @ Matrix.Translation((-cx, 0, 0)), arc=PI)
    else:
        K.gbox(hp, "LimestoneCarved", (cx - 0.7, -0.6, 1.15), (cx + 0.7, 0, 9.2), cell=5, skip="+y")
    # brass tree limbs over the facade (relief)
    yl = -0.3
    n1 = pick(lod, 14, 7)
    ch = pick(lod, 0.08, 0.0)
    L1 = [V((8.85 * math.cos(t), yl, GA_SPR + 9.15 * math.sin(t))) for t in K.lerp_list(math.radians(13), math.radians(85.5), n1)]
    L1 = [V((cx, yl, 9.7))] + L1
    K.sweep(hp, "Brass", L1, K.lerp_list(0.5, 0.3, n1 + 1), K.lerp_list(0.42, 0.3, n1 + 1), side=K.Y, chamfer=ch)
    L2 = [V((cx + 0.35, yl, 9.7)), V((8.95, yl, 14.5)), V((8.9, yl, 19.3))] + [V((8.8 * math.cos(t), yl, 20.0 + 5.9 * math.sin(t))) for t in K.lerp_list(math.radians(8), math.radians(86), n1)]
    K.sweep(hp, "Brass", L2, K.lerp_list(0.46, 0.26, len(L2) - 1), K.lerp_list(0.4, 0.26, len(L2) - 1), side=K.Y, chamfer=ch)
    for (t0, a1) in ((math.radians(40), math.radians(200)), (math.radians(62), math.radians(232))):
        s = V((8.85 * math.cos(t0), yl, GA_SPR + 9.15 * math.sin(t0)))
        e = V(((ROSE_R + 0.2) * math.cos(a1) * -1, yl, ROSE_Z + (ROSE_R + 0.2) * math.sin(a1)))
        tw = K.bezier(s, s + V((0.3, 0, 1.6)), e + V((1.2, 0, -0.6)), e, pick(lod, 5, 3))
        K.sweep(hp, "Brass", tw, K.lerp_list(0.3, 0.2, len(tw) - 1), K.lerp_list(0.28, 0.2, len(tw) - 1), side=K.Y, chamfer=ch * 0.6)
    # coral banner on the pier
    K.beam(hp, "Brass", (7.45, -0.55, 17.75), (9.2, -0.55, 17.75), 0.12, 0.12, cell=5)
    nb = pick(lod, 6, 3)
    for i in range(nb):
        za, zb = 17.7 - (17.7 - 11.4) * i / nb, 17.7 - (17.7 - 11.4) * (i + 1) / nb
        ya, yb = -0.5 - 0.1 * math.sin(i * 1.3), -0.5 - 0.1 * math.sin((i + 1) * 1.3)
        K.face(hp, "CoralFabric", [(7.6, ya, za), (9.05, ya, za), (9.05, yb, zb), (7.6, yb, zb)], (0, -1, 0))
    yb = -0.5 - 0.1 * math.sin(nb * 1.3)
    K.face(hp, "CoralFabric", [(7.6, yb, 11.4), (8.325, yb, 11.4), (7.6, yb, 10.3)], (0, -1, 0))
    K.face(hp, "CoralFabric", [(8.325, yb, 11.4), (9.05, yb, 11.4), (9.05, yb, 10.3)], (0, -1, 0))
    # coral awning over the water arch
    ax0, ax1 = 9.25, 12.75
    nu, nv = pick(lod, 6, 3), pick(lod, 4, 2)
    grid_pts = {}
    for j in range(nv + 1):
        for i in range(nu + 1):
            u, v = i / nu, j / nv
            z = 7.7 - 1.7 * v - 0.28 * math.sin(PI * u) * math.sin(PI * v) - 0.07 * math.sin(u * PI * nu)
            grid_pts[(i, j)] = (ax0 + (ax1 - ax0) * u, -0.02 - 3.6 * v, z)
    for j in range(nv):
        for i in range(nu):
            K.face(hp, "CoralFabric", [grid_pts[(i, j)], grid_pts[(i + 1, j)], grid_pts[(i + 1, j + 1)], grid_pts[(i, j + 1)]], (0, -0.3, 1))
    for i in range(nu):  # scalloped valance
        a, c2 = grid_pts[(i, nv)], grid_pts[(i + 1, nv)]
        K.face(hp, "CoralFabric", [a, c2, ((a[0] + c2[0]) / 2, a[1] - 0.05, a[2] - 0.6)], (0, -1, 0))
    for xx in (ax0 + 0.1, ax1 - 0.1):
        hp.tube("Brass", [(xx, -3.75, 0), (xx, -3.68, 3.0), (xx, -3.62, 6.05)], 0.07, sides=6)
        hp.lathe("Brass", [(0.0, 0.0), (0.22, 0.0), (0.22, 0.12), (0.09, 0.3), (0.0, 0.3)][1:], 8, (xx, -3.75, 0))
    hp.tube("Brass", [(ax0 - 0.1, -3.62, 6.0), (ax1 + 0.1, -3.62, 6.0)], 0.06, sides=6)
    K.merge(p, hp)
    K.merge(p, hp, K.mirror_x())
    K.merge(b, hb)
    K.merge(b, hb, K.mirror_x())

    # --- great arch orders (on the axis) ---------------------------------------------------------
    K.arch_band(b, "LimestoneCarved", (0, -0.2, GA_SPR), GA_HW, GA_RISE, 0.4, 1.0, seg)
    K.arch_band(p, "TileTurquoise", (0, -0.06, GA_SPR), GA_HW + 1.0, GA_RISE + 1.0, 0.12, 0.42, seg)
    K.arch_band(p, "TileTurquoise", (0, 1.6, GA_SPR), GA_HW - 0.03, GA_RISE - 0.03, 1.4, 0.03, seg)
    K.arch_band(p, "TileDeep", (0, 0.78, GA_SPR), GA_HW - 0.045, GA_RISE - 0.045, 0.16, 0.045, seg)
    K.arch_band(p, "TileDeep", (0, 2.42, GA_SPR), GA_HW - 0.045, GA_RISE - 0.045, 0.16, 0.045, seg)
    K.arch_band(b, "LimestoneCarved", (0, 3.3, GA_SPR), GA_HW, GA_RISE, 0.2, 0.7, seg)
    # keystone sun boss
    K.lathe_axis(p, "Brass", [(0.95, 0.0), (0.95, 0.14), (0.7, 0.3), (0.3, 0.42), (0.0, 0.46)], (0, -0.4, GA_SPR + GA_RISE + 0.75), (0, -1, 0), pick(lod, 14, 8))
    rosette(P)
    # apex sun finial
    p.lathe("Brass", [(0.0, 26.9), (0.36, 26.95), (0.5, 27.15), (0.22, 27.4), (0.16, 27.9), (0.0, 27.9)][1:], 8, (0, 1.6, 0))
    K.lathe_axis(p, "Brass", [(0.0, -0.1), (0.75, -0.1), (0.95, -0.04), (0.95, 0.04), (0.75, 0.1), (0.0, 0.1)], (0, 1.6, 28.75), (0, -1, 0), pick(lod, 14, 8))
    for i in range(12):
        a = K.TAU * i / 12
        r1 = 1.75 if i % 2 == 0 else 1.35
        c0 = V((math.cos(a) * 0.9, 1.6, 28.75 + math.sin(a) * 0.9))
        tip = V((math.cos(a) * r1, 1.6, 28.75 + math.sin(a) * r1))
        sd = V((-math.sin(a), 0, math.cos(a))) * 0.16
        for yo in (-0.06, 0.06):
            K.face(p, "Brass", [c0 - sd + V((0, yo, 0)), c0 + sd + V((0, yo, 0)), tip], (0, yo, 0))
    # bronze doors
    dp, db = door_leaf(lod)
    for xf in (None, K.mirror_x()):
        K.merge(p, dp, xf)
        K.merge(b, db, xf)


# ---- gallery --------------------------------------------------------------------------------------


def nave_walls(P: K.Part):
    """Base walls with tile bands, glass-wall mullions, eaves beam, gutter, buttresses."""
    lod = P.lod
    p, b = P.p, P.b
    cu = column_unit(lod)
    bu = buttress_unit(lod)
    for yc in BAYS:
        for sx in (-1, 1):
            xf = Matrix.Translation((0, yc, 0))
            if sx < 0:
                xf = K.mirror_x() @ xf
            place(P, cu, xf)
            if sx > 0 and yc in (96.0, 108.0):
                continue  # the wheelhouse walls take the place of these buttresses
            bx = Matrix.Translation((sx * 12.7, yc, 0)) @ (Matrix.Rotation(PI, 4, "Z") if sx < 0 else Matrix.Identity(4))
            place(P, bu, bx)
    # wall runs between column pedestals
    runs = []
    ys = [11.1] + BAYS + [NAVE_Y1]
    for i in range(len(ys) - 1):
        a = ys[i] + (0.8 if i > 0 else 0.0)
        c2 = ys[i + 1] - (0.8 if i < len(ys) - 2 else 0.0)
        if c2 - a > 0.5:
            runs.append((a, c2))
    cellw = pick(lod, 3.0, 6.0, 12.0)
    for sx in (-1, 1):
        for (ya, yb) in runs:
            if sx > 0 and in_wheel_bay((ya + yb) / 2):
                continue
            x0, x1 = sx * N_WALL, sx * 12.7
            if lod == 2:
                K.gbox(p, "Limestone", (x0, ya, 0), (x1, yb, 2.2), cell=cellw, skip="-z")
                continue
            K.gbox(b, "LimestoneDark", (sx * 11.9, ya, 0), (sx * 12.8, yb, 0.5), cell=cellw, skip="-z-y+y")
            K.gbox(p, "Limestone", (x0, ya, 0.5), (x1, yb, 1.45), cell=cellw, skip="-z+z-y+y")
            K.gbox(p, "TileDeep", (sx * 11.975, ya, 1.38), (sx * 12.725, yb, 1.45), cell=cellw, skip="-y+y")
            K.gbox(p, "TileTurquoise", (sx * 11.97, ya, 1.45), (sx * 12.73, yb, 1.82), cell=cellw, skip="-z+z-y+y")
            K.gbox(b, "LimestoneCarved", (sx * 11.9, ya, 1.82), (sx * 12.8, yb, 2.2), cell=cellw, skip="-y+y")
            if lod == 0:
                # cream diamonds in the tile band, inside face
                n = int((yb - ya) / 2.0)
                for k in range(n):
                    yy = ya + (yb - ya) * (k + 0.5) / n
                    xi = sx * 11.962
                    K.face(p, "TileCream", [(xi, yy - 0.16, 1.635), (xi, yy, 1.78), (xi, yy + 0.16, 1.635), (xi, yy, 1.49)], (-sx, 0, 0))
            # mullions and transom of the glass wall
            step = 2.0 if lod == 0 else 4.0
            n = round((yb - ya + 1.6) / step)
            for k in range(1, n):
                yy = (ya - 0.8) + step * k
                if ya + 0.3 < yy < yb - 0.3:
                    K.gbox(p, "Iron", (sx * (N_HW_G - 0.07), yy - 0.06, 2.2), (sx * (N_HW_G + 0.07), yy + 0.06, N_SPR - 0.2), cell=6, skip="-z+z")
            if lod == 0:
                K.beam(p, "Iron", (sx * N_HW_G, ya, 4.7), (sx * N_HW_G, yb, 4.7), 0.1, 0.14, side=K.X, cell=4, caps=False)
    # eaves beam (inside) and copper gutter (outside), continuous
    for sx in (-1, 1):
        spans = [(NAVE_Y0, NAVE_Y1)] if sx < 0 else [(NAVE_Y0, DORM_Y - DORM_HW - DORM_WALL), (DORM_Y + DORM_HW + DORM_WALL, NAVE_Y1)]
        for (ya, yb) in spans:
            if lod == 2:
                K.beam(p, "Copper", (sx * 12.7, ya, 6.95), (sx * 12.7, yb, 6.95), 0.6, 0.5, side=K.X, cell=40)
                continue
            K.beam(p, "Brass", (sx * 12.05, ya, N_SPR), (sx * 12.05, yb, N_SPR), 0.5, 0.42, side=K.X, cell=cellw, chamfer=pick(lod, 0.07, 0))
            K.beam(p, "Copper", (sx * 12.78, ya, 6.92), (sx * 12.78, yb, 6.92), 0.62, 0.4, side=K.X, cell=cellw, chamfer=pick(lod, 0.06, 0))
            K.beam(p, "CopperPatina", (sx * 13.12, ya, 6.78), (sx * 13.12, yb, 6.78), 0.07, 0.2, side=K.X, cell=cellw)
    # downpipes at the buttresses (verdigris)
    if lod < 2:
        for yc in BAYS[::2]:
            for sx in (-1, 1):
                if sx > 0 and yc in (96.0, 108.0):
                    continue
                p.tube("CopperPatina", [(sx * 12.95, yc + 1.05, 6.8), (sx * 12.95, yc + 1.05, 0.5), (sx * 13.3, yc + 1.05, 0.25)], 0.11, sides=pick(lod, 6, 4))


def nave_structure(P: K.Part):
    """Main ribs, branching limbs, secondary ribs, ridge, purlins, glazing bars."""
    lod = P.lod
    p = P.p
    nm = pick(lod, 22, 12, 8)
    ch = pick(lod, 0.1, 0.0, 0.0)
    tri = lod == 2
    for yc in BAYS:
        pts = main_rib_pts(yc, nm)
        K.sweep(p, "Brass", pts, 0.5, 0.8, side=K.Y, chamfer=ch, tri=False)
        if lod == 0:
            # crown boss
            K.lathe_axis(p, "Brass", [(0.0, -0.52), (0.3, -0.42), (0.42, 0.0), (0.3, 0.42), (0.0, 0.52)], (0, yc, N_SPR + N_RISE_R - 0.05), (0, 0, 1), 8)
    # rib against the gate wall
    K.sweep(p, "Brass", K.arc_xz(N_HW_R, N_SPR, N_RISE_R, NAVE_Y0 + 0.25, nm), 0.4, 0.7, side=K.Y, chamfer=ch, tri=tri)
    # side limbs and secondary ribs
    nl = pick(lod, 8, 4, 3)
    ns = pick(lod, 16, 8, 6)
    for yc in BAYS:
        for sgn in (-1, 1):
            if yc == 12.0 and sgn < 0:
                continue
            if yc == 120.0 and sgn > 0:
                continue
            for sx in (-1, 1):
                if sx > 0 and ((yc == 96.0 and sgn > 0) or (yc == 108.0 and sgn < 0)):
                    g = groin_pts(yc, pick(lod, 9, 5, 4))
                    K.sweep(p, "Brass", g, K.lerp_list(0.5, 0.42, len(g) - 1), K.lerp_list(0.6, 0.5, len(g) - 1), normal=lambda q: V((q.x * 0.6, 0.0, max(0.2, q.z - N_SPR))), chamfer=ch, tri=tri)
                    continue
                pts = side_limb_pts(yc, sgn, sx, nl)
                K.sweep(p, "Brass", pts, K.lerp_list(0.5, 0.36, nl), K.lerp_list(0.5, 0.45, nl), normal=lambda q: V((q.x, 0.0, max(0.0, q.z - N_SPR) * 0.9 + 0.01)), chamfer=ch * 0.8, tri=tri)
    for yc in BAYS[:-1]:
        ym = yc + 6.0
        tr = None
        if abs(ym - DORM_Y) < 0.1:
            tr = math.asin((DORM_SPR + DORM_RISE - N_SPR) / N_RISE_R)
        K.sweep(p, "Brass", sec_rib_pts(ym, ns, t_right=tr), 0.36, 0.45, side=K.Y, chamfer=ch * 0.6, tri=tri)
        if lod == 0:
            for sx in (-1, 1):
                if sx > 0 and tr is not None:
                    q = V((vault_x(DORM_SPR + DORM_RISE, N_HW_R, N_RISE_R), ym, DORM_SPR + DORM_RISE))
                else:
                    q = V((sx * vault_x(SEC_Z, N_HW_R, N_RISE_R), ym, SEC_Z))
                K.lathe_axis(p, "Brass", [(0.0, -0.46), (0.26, -0.36), (0.36, 0.0), (0.26, 0.36), (0.0, 0.46)], q, (0, 0, 1), 8)
                # pendant drop under the junction
                K.lathe_axis(p, "Brass", [(0.0, -1.25), (0.1, -1.05), (0.16, -0.85), (0.07, -0.6), (0.07, -0.4)], q, (0, 0, 1), 6)
    # ridge and purlins
    cell = pick(lod, 3.0, 6.0, 30.0)
    K.beam(p, "Brass", (0, NAVE_Y0, N_SPR + N_RISE_R - 0.02), (0, NAVE_Y1, N_SPR + N_RISE_R - 0.02), 0.44, 0.5, side=K.X, cell=cell, chamfer=ch * 0.7, tri=tri)
    if lod < 2:
        for tdeg in (30.0, 60.0):
            t = math.radians(tdeg)
            for sx in (-1, 1):
                x, z = sx * N_HW_G * math.cos(t), N_SPR + N_RISE * math.sin(t)
                nrm = V((sx * math.cos(t) / N_HW_G, 0, math.sin(t) / N_RISE)).normalized()
                spans = [(NAVE_Y0, NAVE_Y1)]
                if sx > 0 and tdeg < 45:
                    spans = [(NAVE_Y0, 96.0), (108.0, NAVE_Y1)]
                for (ya, yb) in spans:
                    K.beam(p, "Copper", V((x, ya, z)) - nrm * 0.05, V((x, yb, z)) - nrm * 0.05, 0.22, 0.3, side=nrm.cross(K.Y), cell=cell, caps=False)
    # glazing bars
    if lod < 2:
        step = 2.0 if lod == 0 else 6.0
        nb = pick(lod, 16, 10)
        y = NAVE_Y0 + (0.8 if lod == 0 else 2.8)
        while y < NAVE_Y1 - 0.5:
            on_rib = any(abs(y - yc) < 0.5 for yc in BAYS) or any(abs(y - yc - 6.0) < 0.5 for yc in BAYS[:-1])
            if not on_rib:
                t0 = dorm_tcut(y) + (0.04 if dorm_h(y) else 0.0)
                K.sweep(p, "Iron", K.arc_xz(N_HW_G, N_SPR, N_RISE, y, nb, t0, PI), 0.1, 0.2, side=K.Y, caps=False)
            y += step
    # ridge cresting outside
    if lod < 2:
        K.beam(p, "Copper", (0, NAVE_Y0, N_SPR + N_RISE + 0.18), (0, NAVE_Y1, N_SPR + N_RISE + 0.18), 0.3, 0.26, side=K.X, cell=cell * 2)
        y = NAVE_Y0 + 1.5
        while y < NAVE_Y1 - 1:
            big = abs((y - 12.0) % 12.0) < 0.1 or abs((y - 12.0) % 12.0 - 12.0) < 0.1
            h = 1.7 if big else 0.8
            w = 0.28 if big else 0.18
            z0 = N_SPR + N_RISE + 0.3
            for (a, c2) in (((-w, 0), (w, 0)), ((0, -w), (0, w))) if lod == 0 else (((0, -w), (0, w)),):
                K.face(p, "Brass", [(a[0], y + a[1], z0), (c2[0], y + c2[1], z0), (0, y, z0 + h)], (a[1] - c2[1], c2[0] - a[0], 0))
                K.face(p, "Brass", [(a[0], y + a[1], z0), (c2[0], y + c2[1], z0), (0, y, z0 + h)], (c2[1] - a[1], a[0] - c2[0], 0))
            y += 3.0
    else:
        K.beam(p, "Copper", (0, NAVE_Y0, N_SPR + N_RISE + 0.3), (0, NAVE_Y1, N_SPR + N_RISE + 0.3), 0.35, 0.6, side=K.X, cell=40, tri=True)


def nave_glass(P: K.Part):
    lod = P.lod
    g = P.g
    na = pick(lod, 8, 5, 4)            # arc steps per half
    ystep = pick(lod, 6.0, 12.0, 24.0)
    ys = [NAVE_Y0]
    while ys[-1] < NAVE_Y1 - 1e-6:
        nxt = min(NAVE_Y1, (math.floor(ys[-1] / ystep + 1e-6) + 1) * ystep)
        ys.append(nxt)
    for sx in (-1, 1):
        for i in range(len(ys) - 1):
            ya, yb = ys[i], ys[i + 1]
            ym = (ya + yb) / 2
            wheel = sx > 0 and dorm_h(ym) is not None or (sx > 0 and in_wheel_bay(ym))
            if wheel:
                # fine columns in Y, cut along the groin
                sub = pick(lod, 6, 4, 2)
                for k in range(sub):
                    y0, y1 = ya + (yb - ya) * k / sub, ya + (yb - ya) * (k + 1) / sub
                    t0a, t0b = dorm_tcut(y0), dorm_tcut(y1)
                    for j in range(na):
                        ta0, ta1 = t0a + (PI / 2 - t0a) * j / na, t0a + (PI / 2 - t0a) * (j + 1) / na
                        tb0, tb1 = t0b + (PI / 2 - t0b) * j / na, t0b + (PI / 2 - t0b) * (j + 1) / na
                        q = [(N_HW_G * math.cos(ta0), y0, N_SPR + N_RISE * math.sin(ta0)), (N_HW_G * math.cos(tb0), y1, N_SPR + N_RISE * math.sin(tb0)), (N_HW_G * math.cos(tb1), y1, N_SPR + N_RISE * math.sin(tb1)), (N_HW_G * math.cos(ta1), y0, N_SPR + N_RISE * math.sin(ta1))]
                        K.glass_quad(g, q, (1, 0, 1), ya * 3 + j + k * 17)
                continue
            for j in range(na):
                t0, t1 = (PI / 2) * j / na, (PI / 2) * (j + 1) / na
                q = [(sx * N_HW_G * math.cos(t0), ya, N_SPR + N_RISE * math.sin(t0)), (sx * N_HW_G * math.cos(t0), yb, N_SPR + N_RISE * math.sin(t0)), (sx * N_HW_G * math.cos(t1), yb, N_SPR + N_RISE * math.sin(t1)), (sx * N_HW_G * math.cos(t1), ya, N_SPR + N_RISE * math.sin(t1))]
                K.glass_quad(g, q, (sx, 0, 1), ya * 3 + j + sx)
            if ya >= 11.0:
                K.glass_quad(g, [(sx * N_HW_G, ya, 2.2), (sx * N_HW_G, yb, 2.2), (sx * N_HW_G, yb, N_SPR), (sx * N_HW_G, ya, N_SPR)], (sx, 0, 0), ya + sx * 5)
    # lunette between the gate's back face and the vault: closed by the gate wall itself.


def wheelhouse(P: K.Part):
    """Transverse copper-roofed dormer on the right side housing the outer half of the wheel."""
    lod = P.lod
    p, b, g = P.p, P.b, P.g
    ya, yb = DORM_Y - DORM_HW, DORM_Y + DORM_HW
    cell = pick(lod, 3.0, 6.0, 20.0)
    # side walls and end wall (outside the nave wall line)
    for (y0, y1) in ((ya - DORM_WALL, ya), (yb, yb + DORM_WALL)):
        K.gbox(p, "Limestone", (N_WALL, y0, 0), (DORM_X1, y1, DORM_SPR), cell=cell, skip="-z")
    seg = pick(lod, 14, 8, 6)
    # end wall with a round sun window
    oc = (DORM_X1 - 0.35, DORM_Y, 10.2)
    orad = 2.5
    xe0, xe1 = DORM_X1 - 0.7, DORM_X1
    for xx, tw in ((xe0, (-1, 0, 0)), (xe1, (1, 0, 0))):
        # ring of quads from the oculus to the outline (floor line + arch)
        n = pick(lod, 24, 12, 8)
        outline = []
        for i in range(n):
            a = K.TAU * i / n
            ca, sa = math.cos(a), math.sin(a)
            # ray from the oculus centre to the wall outline: clamp to the rectangle / arch
            best = 50.0
            if abs(ca) > 1e-6:
                tt = ((yb + DORM_WALL if ca > 0 else ya - DORM_WALL) - oc[1]) / ca
                if tt > 0:
                    best = min(best, tt)
            if sa < -1e-6:
                best = min(best, (0.0 - oc[2]) / sa)
            # arch top
            lo, hi = 0.0, best
            for _ in range(22):
                mid = (lo + hi) / 2
                yy, zz = oc[1] + ca * mid, oc[2] + sa * mid
                s = (yy - DORM_Y) / (DORM_HW + DORM_WALL)
                top = DORM_SPR + (DORM_RISE + 0.5) * math.sqrt(max(0.0, 1 - s * s)) if abs(s) < 1 else DORM_SPR
                if zz > top:
                    hi = mid
                else:
                    lo = mid
            outline.append((xx, oc[1] + ca * lo, oc[2] + sa * lo))
        inner = [(xx, oc[1] + math.cos(K.TAU * i / n) * orad, oc[2] + math.sin(K.TAU * i / n) * orad) for i in range(n)]
        for i in range(n):
            i2 = (i + 1) % n
            mid_o = [tuple((V(inner[k]) + V(outline[k])) / 2) for k in (i, i2)]
            K.face(p, "Limestone", [inner[i], inner[i2], mid_o[1], mid_o[0]], tw)
            K.face(p, "Limestone", [mid_o[0], mid_o[1], outline[i2], outline[i]], tw)
        if xx == xe0:
            for i in range(n):
                i2 = (i + 1) % n
                o1 = [(xe1, q[1], q[2]) for q in (inner[i], inner[i2])]
                cc = V((0, oc[1] - (inner[i][1] + inner[i2][1]) / 2, oc[2] - (inner[i][2] + inner[i2][2]) / 2))
                K.face(p, "LimestoneCarved", [inner[i], inner[i2], o1[1], o1[0]], cc)
    if lod < 2:
        K.lathe_axis(p, "Brass", [(orad - 0.16, -0.16), (orad + 0.14, -0.16), (orad + 0.14, 0.16), (orad - 0.16, 0.16)], oc, (1, 0, 0), pick(lod, 24, 12))
        for i in range(pick(lod, 12, 6)):
            a = K.TAU * i / pick(lod, 12, 6)
            K.beam(p, "Brass", (oc[0], oc[1] + math.cos(a) * 0.5, oc[2] + math.sin(a) * 0.5), (oc[0], oc[1] + math.cos(a) * orad, oc[2] + math.sin(a) * orad), 0.1, 0.14, side=K.X, cell=9, caps=False)
        K.lathe_axis(p, "Brass", [(0.0, -0.2), (0.5, -0.14), (0.62, 0.0), (0.5, 0.14), (0.0, 0.2)], oc, (1, 0, 0), 10)
    n = 8
    for i in range(n):
        a0, a1 = K.TAU * i / n, K.TAU * (i + 1) / n
        K.glass_quad(g, [oc, (oc[0], oc[1] + math.cos(a0) * orad, oc[2] + math.sin(a0) * orad), (oc[0], oc[1] + math.cos(a1) * orad, oc[2] + math.sin(a1) * orad)], (1, 0, 0), i)
    # barrel roof: copper outside, carved stone soffit inside, cut where it meets the main vault
    for j in range(seg):
        ta, tb = PI * j / seg, PI * (j + 1) / seg
        for (hw, rise, mat, inward) in ((DORM_HW + DORM_WALL, DORM_RISE + 0.5, "Copper", False), (DORM_HW, DORM_RISE, "LimestoneCarved", True)):
            ya_, za = DORM_Y + hw * math.cos(ta), DORM_SPR + rise * math.sin(ta)
            yb_, zb = DORM_Y + hw * math.cos(tb), DORM_SPR + rise * math.sin(tb)
            xa = max(N_WALL + 0.2, vault_x(za) + (0.0 if inward else 0.02))
            xb = max(N_WALL + 0.2, vault_x(zb) + (0.0 if inward else 0.02))
            nx = pick(lod, 3, 2, 1)
            for k in range(nx):
                f0, f1 = k / nx, (k + 1) / nx
                x_end = DORM_X1 + (0.25 if not inward else -0.7)
                q = [(xa + (x_end - xa) * f0, ya_, za), (xb + (x_end - xb) * f0, yb_, zb), (xb + (x_end - xb) * f1, yb_, zb), (xa + (x_end - xa) * f1, ya_, za)]
                nrm = V((0, math.cos((ta + tb) / 2), math.sin((ta + tb) / 2)))
                K.face(p, mat, q, -nrm if inward else nrm)
    # roof ribs and eave trim
    if lod < 2:
        for xx in (14.8, 17.6, DORM_X1 + 0.1):
            K.sweep(p, "Brass", [V((xx, DORM_Y + (DORM_HW + DORM_WALL + 0.05) * math.cos(PI * i / seg), DORM_SPR + (DORM_RISE + 0.55) * math.sin(PI * i / seg))) for i in range(seg + 1)], 0.3, 0.3, side=K.X, chamfer=pick(lod, 0.05, 0))
        for (yy, sg) in ((ya - DORM_WALL - 0.05, -1), (yb + DORM_WALL + 0.05, 1)):
            K.beam(p, "CopperPatina", (13.2, yy + sg * 0.1, DORM_SPR - 0.1), (DORM_X1 + 0.2, yy + sg * 0.1, DORM_SPR - 0.1), 0.4, 0.3, side=K.Y, cell=cell)
        K.gbox(b, "LimestoneDark", (12.9, ya - DORM_WALL - 0.2, 0), (DORM_X1 + 0.2, yb + DORM_WALL + 0.2, 0.6), cell=cell, skip="-z+z")
        K.gbox(p, "TileTurquoise", (DORM_X1, ya - 0.5, 6.9), (DORM_X1 + 0.05, yb + 0.5, 7.5), cell=cell, skip="-x")
        # copper finial at the gable
        p.lathe("Brass", [(0.0, 0.0), (0.22, 0.1), (0.3, 0.4), (0.1, 0.7), (0.05, 1.7), (0.0, 1.8)], 6, (DORM_X1 - 0.2, DORM_Y, DORM_SPR + DORM_RISE + 0.5))
    # floor of the wheel pit
    if lod < 2:
        K.gbox(p, "Paving", (N_WALL, ya, -0.2), (DORM_X1 - 0.7, yb, 0.0), cell=cell, skip="-z-x+x-y+y")


# ---- planting and furniture -----------------------------------------------------------------------

_RIGHT = ["lush", "palm", "bench", "lush", "tree", "palm", "lush", "wheel", "low"]
_LEFT = ["palm", "lush", "tree", "bench", "palm", "lush", "tree", "lush", "palm"]


def raised_bed(P: K.Part, x0, x1, y0, y1, sx, h=0.7):
    lod = P.lod
    p, b = P.p, P.b
    a, c2 = sorted((sx * x0, sx * x1))
    cell = pick(lod, 3.0, 9.0)
    K.gbox(p, "Limestone", (a, y0, 0), (c2, y1, h - 0.14), cell=cell, skip="-z+z")
    K.gbox(b, "LimestoneCarved", (a - 0.07, y0 - 0.07, h - 0.14), (c2 + 0.07, y1 + 0.07, h), cell=cell, top_mat="LimestoneCarved")
    K.grid(p, "Moss", (a + 0.32, y0 + 0.32, h + 0.012), (c2 - a - 0.64, 0, 0), (0, y1 - y0 - 0.64, 0), max(1, round((c2 - a) / 2)), max(1, round((y1 - y0) / 2)), (0, 0, 1), (0.42, 0.4, 0.36))
    if lod == 0:
        xi = sx * x0 - sx * 0.025
        K.face(p, "TileTurquoise", [(xi, y0 + 0.25, 0.2), (xi, y1 - 0.25, 0.2), (xi, y1 - 0.25, 0.42), (xi, y0 + 0.25, 0.42)], (-sx, 0, 0))


def bench(P: K.Part, c, facing):
    """Iron bench with branching end frames. `facing` = unit xy direction the sitter looks."""
    p = P.p
    f = V((facing[0], facing[1], 0)).normalized()
    s = V((-f.y, f.x, 0))
    c = V(c)
    L = 2.3
    for e in (-1, 1):
        o = c + s * (e * L / 2)
        K.sweep(p, "Iron", K.bezier(o + f * 0.32, o + f * 0.3 + K.Z * 0.3, o + f * 0.05 + K.Z * 0.42, o - f * 0.28 + K.Z * 0.46, 4), 0.07, 0.07, side=s)
        K.sweep(p, "Iron", K.bezier(o - f * 0.36, o - f * 0.3 + K.Z * 0.4, o - f * 0.3 + K.Z * 0.7, o - f * 0.42 + K.Z * 1.0, 4), 0.07, 0.07, side=s)
        K.sweep(p, "Iron", [o - f * 0.1 + K.Z * 0.44, o + f * 0.1 + K.Z * 0.2, o + f * 0.02], 0.06, 0.06, side=s)
    for k in range(4):
        q = c + f * (0.24 - k * 0.16) + K.Z * 0.47
        K.beam(p, "Iron", q - s * (L / 2 + 0.1), q + s * (L / 2 + 0.1), 0.03, 0.11, side=K.Z, cell=5, tint=(1.25, 1.2, 1.1))
    for k in range(3):
        q = c - f * (0.33 + k * 0.035) + K.Z * (0.62 + k * 0.16)
        K.beam(p, "Iron", q - s * (L / 2 + 0.1), q + s * (L / 2 + 0.1), 0.1, 0.03, side=K.Z, cell=5, tint=(1.25, 1.2, 1.1))


def urn(P: K.Part, c, r=1.0, h=1.3, seed=0, plant="shrub"):
    lod = P.lod
    p = P.p
    seg = pick(lod, 14, 8)
    cx, cy, cz = c
    prof = [(0.0, 0.0), (r * 0.62, 0.0), (r * 0.62, h * 0.08), (r * 0.42, h * 0.16), (r * 0.5, h * 0.24), (r * 0.9, h * 0.5), (r, h * 0.78), (r * 0.94, h * 0.92), (r * 1.06, h * 0.94), (r * 1.06, h), (r * 0.86, h), (r * 0.8, h * 0.9), (0.0, h * 0.9)]
    if lod > 0:
        prof = [(0.0, 0.0), (r * 0.6, 0.0), (r * 0.45, h * 0.18), (r, h * 0.75), (r * 1.05, h), (r * 0.82, h), (0.0, h * 0.9)]
    p.lathe("LimestoneCarved", prof[1:], seg, (cx, cy, cz))
    p.lathe("TileTurquoise", [(r * 0.93, h * 0.56), (r * 1.015, h * 0.6), (r * 1.03, h * 0.74), (r * 0.99, h * 0.74)], seg, (cx, cy, cz))
    top = (cx, cy, cz + h)
    if plant == "shrub":
        K.shrub(p, (cx, cy, cz + h + r * 0.45), r * 0.95, seed, lod)
        if lod == 0:
            K.fern(p, top, r * 1.3, 6, seed + 3)
    elif plant == "tree":
        K.small_tree(p, top, 4.2, 2.6, seed, lod)
    else:
        K.frond_palm(p, top, 1.6, seed, 9, 2.6, lod)


def nave_garden(P: K.Part):
    lod = P.lod
    if lod == 2:
        # a low green mass each side so the far card reads as a planted interior
        for sx in (-1, 1):
            for i, yc in enumerate(BAYS[:-1]):
                if sx > 0 and yc == 96.0:
                    continue
                K.blob(P.p, "FoliageJade", (sx * 8.6, yc + 6, 1.6 + (i % 3) * 0.6), (1.9, 4.0, 2.0 + (i % 3)), i + (5 if sx > 0 else 0), 1, 0.3, 1.0, tint=(0.8, 0.8, 0.8))
        return
    p = P.p
    for sx, kinds in ((1, _RIGHT), (-1, _LEFT)):
        for i, kind in enumerate(kinds):
            yc = BAYS[i]
            R = K.rnd(1000 + i * 7 + (0 if sx > 0 else 99))
            seed = 300 + i * 11 + (0 if sx > 0 else 57)
            if kind == "wheel":
                continue
            y0, y1 = yc + 1.9, yc + 10.1
            if kind in ("lush", "palm", "low"):
                if kind == "low":
                    y0 = yc + 3.2
                raised_bed(P, 6.8, 10.7, y0, y1, sx)
                # low planting
                nsh = 3 if kind == "lush" else 2
                for k in range(nsh):
                    yy = y0 + (y1 - y0) * (k + 0.5) / nsh + R.uniform(-0.5, 0.5)
                    xx = sx * R.uniform(7.9, 9.7)
                    K.shrub(p, (xx, yy, 0.7 + 0.75), R.uniform(1.0, 1.55), seed + k, lod)
                if lod == 0:
                    for k in range(5):
                        K.fern(p, (sx * R.uniform(7.2, 10.3), R.uniform(y0 + 0.5, y1 - 0.5), 0.68), R.uniform(0.9, 1.5), 6, seed + 20 + k, rect=K.UV_FERN)
                    # coral blossom low mass
                    for k in range(2):
                        K.blossoms(p, (sx * R.uniform(7.1, 7.7), y0 + R.uniform(1, 7), 0.68), R.uniform(0.9, 1.2), 5, seed + 60 + k)
                if kind == "palm":
                    K.frond_palm(p, (sx * 8.9, yc + 4.2, 0.6), R.uniform(6.0, 7.4), seed + 1, 10, 3.6, lod, lean=(-sx * 0.9, 0.5))
                    K.frond_palm(p, (sx * 9.6, yc + 8.3, 0.6), R.uniform(3.4, 4.6), seed + 2, 8, 2.8, lod, lean=(-sx * 0.4, -0.4))
                elif kind == "lush":
                    K.small_tree(p, (sx * 9.3, yc + R.uniform(5, 7), 0.6), R.uniform(4.6, 5.8), 2.6, seed + 4, lod)
                else:
                    K.frond_palm(p, (sx * 9.2, yc + 7.0, 0.6), 3.0, seed + 2, 8, 2.6, lod)
            elif kind == "tree":
                # round tree pit with a taller tree
                cy = yc + 6.0
                K.ring_box(P.b, "LimestoneCarved", (sx * 8.8, cy, 0), 1.7, 2.05, 0.0, 0.55, seg=pick(lod, 16, 8), skip="bot")
                K.annulus(p, "Moss", (sx * 8.8, cy, 0.46), 0.0, 1.7, 0, K.TAU, pick(lod, 16, 8), 1, tint=(0.42, 0.4, 0.36))
                K.small_tree(p, (sx * 8.8, cy, 0.4), R.uniform(8.0, 9.2), 3.4, seed + 6, lod)
                if lod == 0:
                    for k in range(4):
                        K.fern(p, (sx * 8.8 + R.uniform(-1.1, 1.1), cy + R.uniform(-1.1, 1.1), 0.46), 1.1, 6, seed + 30 + k)
                urn(P, (sx * 9.6, yc + 2.6, 0), 0.8, 1.05, seed + 8, "shrub")
                urn(P, (sx * 9.6, yc + 9.4, 0), 0.8, 1.05, seed + 9, "palm")
            elif kind == "bench":
                urn(P, (sx * 9.0, yc + 3.0, 0), 1.15, 1.45, seed + 10, "tree")
                urn(P, (sx * 9.0, yc + 9.0, 0), 1.15, 1.45, seed + 11, "shrub")
                if lod == 0:
                    bench(P, (sx * 7.3, yc + 6.0, 0), (-sx, 0))
                else:
                    K.gbox(p, "Iron", (sx * 7.0, yc + 4.9, 0.3), (sx * 7.6, yc + 7.1, 0.5), cell=9)
            # vines hanging from the limb junction of this bay
            if lod == 0 and kind != "bench":
                q = V((sx * vault_x(SEC_Z, N_HW_R, N_RISE_R) - sx * 0.3, yc + 6.0, SEC_Z - 0.9))
                for k in range(3):
                    K.vine(p, q + V((R.uniform(-0.3, 0.3), R.uniform(-0.5, 0.5), 0)), R.uniform(2.2, 3.6), R.uniform(0.8, 1.2), seed + 40 + k, tint=(0.85, 0.9, 0.85))
    # coral banners hanging from the upper purlins, alternating sides (outside the runner's strip)
    for i, yc in enumerate(BAYS[1:-1:2]):
        sx = 1 if i % 2 == 0 else -1
        if sx > 0 and in_wheel_bay(yc + 6):
            sx = -1
        y = yc + 6.0
        x = sx * 6.6
        zt = N_SPR + N_RISE * math.sin(math.acos(6.6 / N_HW_G)) - 0.5
        K.beam(p, "Brass", (x - 0.9, y, zt), (x + 0.9, y, zt), 0.1, 0.1, cell=5)
        nb = pick(lod, 5, 2)
        zb = 10.2
        for k in range(nb):
            z0, z1 = zt - (zt - zb) * k / nb, zt - (zt - zb) * (k + 1) / nb
            w0, w1 = 0.12 * math.sin(k * 1.7 + i), 0.12 * math.sin((k + 1) * 1.7 + i)
            K.face(p, "CoralFabric", [(x - 0.8, y + w0, z0), (x + 0.8, y + w0, z0), (x + 0.8, y + w1, z1), (x - 0.8, y + w1, z1)], (0, -1, 0))
        w1 = 0.12 * math.sin(nb * 1.7 + i)
        K.face(p, "CoralFabric", [(x - 0.8, y + w1, zb), (x + 0.8, y + w1, zb), (x, y + w1, zb - 1.1)], (0, -1, 0))


# ---- assembly -------------------------------------------------------------------------------------


def build_nave(lod: int) -> K.Part:
    P = K.Part(lod)
    gate(P)
    nave_floor(P)
    nave_walls(P)
    nave_structure(P)
    nave_glass(P)
    wheelhouse(P)
    nave_garden(P)
    return P


def build_nave_shadow() -> C.Builder:
    """Ribs and columns only, true positions and thickness (the rib shadows on the gallery floor)."""
    s = C.Builder()
    for yc in BAYS:
        pts = main_rib_pts(yc, 12)
        K.sweep(s, "Brass", pts, 0.5, 0.8, side=K.Y, caps=False)
        for sx in (-1, 1):
            K.gbox(s, "Limestone", (sx * N_HW_R - 0.55, yc - 0.55, 0), (sx * N_HW_R + 0.55, yc + 0.55, COLLAR_Z), cell=20, skip="-z+z")
        for sgn in (-1, 1):
            if (yc == 12.0 and sgn < 0) or (yc == 120.0 and sgn > 0):
                continue
            for sx in (-1, 1):
                if sx > 0 and ((yc == 96.0 and sgn > 0) or (yc == 108.0 and sgn < 0)):
                    K.sweep(s, "Brass", groin_pts(yc, 4), 0.46, 0.55, normal=lambda q: V((q.x * 0.6, 0.0, max(0.2, q.z - N_SPR))), tri=True, caps=False)
                    continue
                K.sweep(s, "Brass", side_limb_pts(yc, sgn, sx, 3), 0.43, 0.47, normal=lambda q: V((q.x, 0.0, max(0.0, q.z - N_SPR) * 0.9 + 0.01)), tri=True, caps=False)
    for yc in BAYS[:-1]:
        ym = yc + 6.0
        tr = math.asin((DORM_SPR + DORM_RISE - N_SPR) / N_RISE_R) if abs(ym - DORM_Y) < 0.1 else None
        K.sweep(s, "Brass", sec_rib_pts(ym, 8, t_right=tr), 0.36, 0.45, side=K.Y, tri=True, caps=False)
    K.beam(s, "Brass", (0, NAVE_Y0, N_SPR + N_RISE_R), (0, NAVE_Y1, N_SPR + N_RISE_R), 0.44, 0.5, side=K.X, cell=60, tri=True)
    for sx in (-1, 1):
        K.beam(s, "Brass", (sx * 12.3, NAVE_Y0, N_SPR), (sx * 12.3, NAVE_Y1, N_SPR), 0.5, 1.0, side=K.X, cell=60, tri=True)
    return s
