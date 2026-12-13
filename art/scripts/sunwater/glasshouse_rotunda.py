"""Glasshouse: the rotunda (drum, branching dome, lantern, pool, corner towers) and the portal arches."""
from __future__ import annotations

import math
import sys
from pathlib import Path

from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunwater import common as C  # noqa: E402
from sunwater import glasshouse_kit as K  # noqa: E402
from sunwater import glasshouse_nave as N  # noqa: E402

V = Vector
PI = math.pi
TAU = 2 * PI
pick = K.pick

CY = 156.0                 # rotunda centre (0, CY)
CEN = (0.0, CY, 0.0)
RI, RO = 30.0, 32.5        # drum wall
R_D = 30.5                 # dome glass radius at the drum top
DRUM_Z = 16.0
DOME_RISE = 42.0           # crown z = 58
RING_R = 4.6               # compression ring
T_RING = math.acos(RING_R / R_D)
RING_Z = DRUM_Z + DOME_RISE * math.sin(T_RING)
JUNC_Z = 32.0              # where the forked limbs join into the 16 primary ribs
RING_LEVELS = (24.0, 32.0, 40.0, 47.0, 53.0)
STEP = TAU / 16            # pier spacing (22.5 deg)
PIER_HALF = math.radians(2.4)
POOL_R = 9.0
POOL_RIM = 9.6
POOL_Z = -0.45
HANG_Z = 45.2              # ring the cradle hangs from (the CradleTree's own top ring is at 44)
# portal arches (clear half-width, springing, rise)
PORTAL_NAVE = (10.6, 7.0, 13.4)
PORTAL_WING = (9.8, 6.0, 12.4)
PORTAL_DEPTH = 5.0
PORTAL_THICK = 2.4


def phi_k(k):
    return k * STEP


def kind(k):
    k %= 16
    return "key" if k % 4 == 0 else ("diag" if k % 4 == 2 else "jamb")


def dome(phi, z, R=R_D):
    s = max(-1.0, min(1.0, (z - DRUM_Z) / DOME_RISE))
    r = R * math.sqrt(1 - s * s)
    return V((r * math.cos(phi), CY + r * math.sin(phi), z))


def dome_normal(p):
    return V((p.x / (R_D * R_D), (p.y - CY) / (R_D * R_D), max(0.0, p.z - DRUM_Z) / (DOME_RISE * DOME_RISE) + 1e-6)).normalized()


def key_z(k):
    hw, spr, rise = PORTAL_NAVE if (k % 16) in (4, 12) else PORTAL_WING
    return spr + rise + PORTAL_THICK - 0.3


def limb_pts(k, sgn, n):
    """Forked limb from pier / keystone k up to the junction at (k + sgn/2)."""
    z0 = key_z(k) if kind(k) == "key" else DRUM_Z
    pts = []
    for i in range(n + 1):
        s = i / n
        f = s ** 1.55
        pts.append(dome(phi_k(k) + sgn * STEP / 2 * f, z0 + (JUNC_Z - z0) * s))
    return pts


def primary_pts(k, n):
    """Primary rib k (at the junction azimuth k + 1/2) from the junction to the compression ring."""
    phi = phi_k(k) + STEP / 2
    return [dome(phi, JUNC_Z + (RING_Z - JUNC_Z) * (1 - (1 - i / n) ** 1.35)) for i in range(n + 1)]


def polar(r, phi, z=0.0):
    return V((r * math.cos(phi), CY + r * math.sin(phi), z))


def rot(phi):
    return K.rot_z(phi, CEN)


# ---- portals ----------------------------------------------------------------------------------------


def portal_unit(lod, hw, spr, rise, depth=PORTAL_DEPTH, thick=PORTAL_THICK):
    """A deep gabled arch, canonical frame: arch in the XZ plane, centred on the origin, outside = -Y."""
    P = K.Part(lod)
    p, b = P.p, P.b
    seg = pick(lod, 24, 12, 8)
    y0, y1 = -depth / 2, depth / 2
    ow, orise = hw + thick, rise + thick

    def top(x):
        return spr + orise * math.sqrt(max(0.0, 1 - (x / ow) ** 2))

    K.arch_wall(p, "Limestone", 0, y0, y1, hw, spr, rise, top, -ow, ow, 0, seg, soffit_mat="LimestoneCarved", faces="fbste", flank_n=pick(lod, 3, 2, 1), cell=pick(lod, 3.0, 5.0, 9.0))
    if lod == 2:
        return P
    for yy in (y0 - 0.14, y1 + 0.14):
        K.arch_band(b if lod == 0 else p, "LimestoneCarved", (0, yy, spr), hw, rise, 0.3, 0.85, seg)
        K.arch_band(p, "TileTurquoise", (0, yy * 0.985, spr), hw + 0.95, rise + 0.95, 0.1, 0.4, seg)
    K.arch_band(p, "TileTurquoise", (0, 0, spr), hw - 0.03, rise - 0.03, depth * 0.5, 0.03, seg)
    for yy in (-depth * 0.28, depth * 0.28):
        K.arch_band(p, "TileDeep", (0, yy, spr), hw - 0.045, rise - 0.045, 0.16, 0.045, seg)
    for sx in (-1, 1):
        K.gbox(b, "LimestoneCarved", (sx * (hw - 0.12), y0 - 0.2, spr - 0.4), (sx * (ow + 0.05), y1 + 0.2, spr), cell=4)
        K.gbox(b, "LimestoneDark", (sx * (hw - 0.08), y0 - 0.15, 0), (sx * (ow + 0.12), y1 + 0.15, 1.0), cell=4, skip="-z")
        K.face(p, "TileTurquoise", [(sx * (hw - 0.025), -depth * 0.25, 1.2), (sx * (hw - 0.025), depth * 0.25, 1.2), (sx * (hw - 0.025), depth * 0.25, spr - 0.45), (sx * (hw - 0.025), -depth * 0.25, spr - 0.45)], (-sx, 0, 0))
    # coping and brass sun bosses at the keystone
    cop = [V((ow * math.cos(PI * i / seg), 0, top(ow * math.cos(PI * i / seg)) + 0.12)) for i in range(seg + 1)]
    K.sweep(p, "Copper", cop, depth + 0.3, 0.2, side=K.Y)
    for yy, ay in ((y0 - 0.3, -1), (y1 + 0.3, 1)):
        K.lathe_axis(p, "Brass", [(0.85, 0.0), (0.85, 0.12), (0.6, 0.26), (0.25, 0.36), (0.0, 0.4)], (0, yy, spr + rise + 0.75), (0, ay, 0), pick(lod, 12, 8))
    return P


def place_part(dst: K.Part, src: K.Part, xf):
    K.merge(dst.p, src.p, xf)
    K.merge(dst.b, src.b, xf)
    K.merge(dst.g, src.g, xf)
    K.merge(dst.w, src.w, xf)


PORTAL_XF = {
    "nave": Matrix.Translation((0, CY - RI, 0)),
    "cistern": Matrix.Translation((0, CY + RI, 0)) @ Matrix.Rotation(PI, 4, "Z"),
    "wingR": Matrix.Translation((RI, CY, 0)) @ Matrix.Rotation(PI / 2, 4, "Z"),
    "wingL": Matrix.Translation((-RI, CY, 0)) @ Matrix.Rotation(-PI / 2, 4, "Z"),
}


# ---- drum -------------------------------------------------------------------------------------------


def sector_unit(lod):
    """One 22.5 deg wall sector of the drum between two piers, azimuth 0..STEP about CEN."""
    P = K.Part(lod)
    p, b, g = P.p, P.b, P.g
    a0, a1 = 0.0, STEP
    seg = pick(lod, 6, 3, 2)
    nz = pick(lod, 1, 1, 1)
    if lod == 2:
        K.ring_box(p, "Limestone", CEN, RI, RO, 0, 3.2, a0, a1, seg, skip="bot ends in")
        K.ring_box(p, "Limestone", CEN, RI, RO, 12.6, DRUM_Z, a0, a1, seg, skip="bot ends in")
        K.cyl_wall(p, "TileTurquoise", CEN, RO + 0.05, 13.0, 13.9, a0, a1, seg)
        K.cyl_wall(g, "Glass", CEN, 31.2, 3.2, 12.6, a0, a1, 2)
        return P
    # base wall
    K.ring_box(b, "LimestoneDark", CEN, RI - 0.12, RO + 0.15, 0, 0.7, a0, a1, seg, skip="bot ends")
    K.ring_box(p, "Limestone", CEN, RI, RO, 0.7, 2.2, a0, a1, seg, skip="bot top ends")
    K.cyl_wall(p, "TileTurquoise", CEN, RO + 0.03, 2.2, 2.75, a0, a1, seg)
    K.cyl_wall(p, "TileTurquoise", CEN, RI - 0.03, 2.2, 2.75, a0, a1, seg, inward=True)
    K.cyl_wall(p, "TileDeep", CEN, RO + 0.045, 2.75, 2.86, a0, a1, seg)
    K.cyl_wall(p, "TileDeep", CEN, RI - 0.045, 2.75, 2.86, a0, a1, seg, inward=True)
    K.ring_box(b, "LimestoneCarved", CEN, RI - 0.12, RO + 0.12, 2.86, 3.2, a0, a1, seg, skip="ends")
    # window zone: stone mullion in the middle, brass mullions, transom
    mid = STEP / 2
    mh = math.radians(0.85)
    K.ring_box(p, "LimestoneCarved", CEN, RI + 0.2, RO - 0.2, 3.2, 12.6, mid - mh, mid + mh, 1, nz=pick(lod, 3, 1), skip="bot top")
    if lod == 0:
        for a in (PIER_HALF + (mid - mh - PIER_HALF) / 2, STEP - PIER_HALF - (mid - mh - PIER_HALF) / 2):
            q0, q1 = polar(31.2, a, 3.2), polar(31.2, a, 12.6)
            K.beam(p, "Brass", q0, q1, 0.16, 0.24, side=V((-math.sin(a), math.cos(a), 0)), cell=5, caps=False)
    for z in ((7.9,) if lod == 0 else ()):
        K.ring(p, "Brass", (0, CY, z), 31.2, 0.2, 0.16, seg=seg, a0=PIER_HALF, a1=STEP - PIER_HALF)
    # glass
    for (aa, ab) in ((PIER_HALF * 0.6, mid), (mid, STEP - PIER_HALF * 0.6)):
        for (za, zb) in ((3.2, 7.9), (7.9, 12.6)) if lod == 0 else ((3.2, 12.6),):
            qa, qb = polar(31.2, aa), polar(31.2, ab)
            K.glass_quad(g, [(qa.x, qa.y, za), (qb.x, qb.y, za), (qb.x, qb.y, zb), (qa.x, qa.y, zb)], ((qa.x + qb.x), (qa.y + qb.y) - 2 * CY, 0), aa * 50 + za)
    # upper wall, tile frieze, cornice, attic, gutter
    K.ring_box(p, "Limestone", CEN, RI, RO, 12.6, 14.2, a0, a1, seg, skip="top ends")
    K.cyl_wall(p, "TileTurquoise", CEN, RO + 0.03, 13.0, 13.9, a0, a1, seg)
    K.cyl_wall(p, "TileTurquoise", CEN, RI - 0.03, 13.0, 13.9, a0, a1, seg, inward=True)
    if lod == 0:
        for i in range(4):
            a = STEP * (i + 0.5) / 4
            for (rr, sgn) in ((RO + 0.05, 1), (RI - 0.05, -1)):
                c0 = polar(rr, a, 13.45)
                tv = V((-math.sin(a), math.cos(a), 0))
                K.face(p, "TileCream", [c0 - tv * 0.3, c0 + V((0, 0, 0.33)), c0 + tv * 0.3, c0 - V((0, 0, 0.33))], V((math.cos(a), math.sin(a), 0)) * sgn)
    K.ring_box(b, "LimestoneCarved", CEN, RI - 0.4, RO + 0.5, 14.2, 14.75, a0, a1, seg, skip="ends")
    K.ring_box(b, "LimestoneCarved", CEN, RI - 0.6, RO + 0.75, 14.75, 15.3, a0, a1, seg, skip="ends")
    K.ring_box(p, "Limestone", CEN, RI + 0.1, RO + 0.1, 15.3, DRUM_Z + 0.2, a0, a1, seg, skip="bot ends")
    K.ring(p, "Copper", (0, CY, 15.2), RO + 0.95, 0.45, 0.36, seg=seg, a0=a0, a1=a1)
    K.ring(p, "CopperPatina", (0, CY, 15.02), RO + 1.2, 0.07, 0.2, seg=seg, a0=a0, a1=a1)
    # inner balcony at the window heads, brass balustrade
    K.ring_box(b, "LimestoneCarved", CEN, 28.3, RI, 12.2, 12.6, PIER_HALF * 0.3, STEP - PIER_HALF * 0.3, seg, skip="ends")
    K.ring(p, "Brass", (0, CY, 13.7), 28.4, 0.12, 0.1, seg=seg, a0=a0, a1=a1)
    if lod == 0:
        K.ring(p, "Brass", (0, CY, 13.15), 28.4, 0.06, 0.06, seg=seg, a0=a0, a1=a1)
        for i in range(8):
            a = STEP * (i + 0.5) / 8
            q = polar(28.4, a, 12.6)
            K.beam(p, "Brass", q, q + V((0, 0, 1.1)), 0.07, 0.07, cell=5, caps=False)
    # exterior mid-sector buttress with a flying limb onto the dome
    bu = N.buttress_unit(lod, h=12.4, depth=3.0, fly=True, fly_to=(-2.15, 20.2), width=1.7)
    xf = Matrix.Translation((0, CY, 0)) @ Matrix.Rotation(mid, 4, "Z") @ Matrix.Translation((RO, 0, 0))
    K.merge(p, bu[0], xf)
    K.merge(b, bu[1], xf)
    return P


def pier_unit(lod, big):
    """Drum pier at azimuth 0: engaged branching column inside, masonry through the wall; diagonal piers
    (`big`) also carry the large exterior buttress."""
    P = K.Part(lod)
    p, b = P.p, P.b
    seg = pick(lod, 2, 1, 1)
    K.ring_box(p, "Limestone", CEN, RI - 0.25, RO + 0.25, 0, 15.3, -PIER_HALF, PIER_HALF, seg, nz=pick(lod, 5, 2, 1), skip="bot")
    if lod == 2:
        if big:
            bu = N.buttress_unit(2, h=14.5, depth=4.2, fly=True, fly_to=(-2.3, 22.5), width=2.4)
            K.merge(p, bu[0], Matrix.Translation((RO + 0.25, CY, 0)))
        return P
    K.cyl_wall(p, "TileTurquoise", CEN, RO + 0.28, 13.0, 13.9, -PIER_HALF, PIER_HALF, seg)
    K.cyl_wall(p, "TileTurquoise", CEN, RI - 0.28, 13.0, 13.9, -PIER_HALF, PIER_HALF, seg, inward=True)
    # pedestal
    cx = 29.35
    K.gbox(b, "LimestoneDark", (cx - 1.25, CY - 1.45, 0), (cx + 0.6, CY + 1.45, 0.7), cell=4, skip="-z")
    K.gbox(b, "Limestone", (cx - 1.1, CY - 1.3, 0.7), (cx + 0.6, CY + 1.3, 2.86), cell=4, skip="-z+z")
    K.gbox(b, "LimestoneCarved", (cx - 1.2, CY - 1.4, 2.86), (cx + 0.6, CY + 1.4, 3.2), cell=4)
    K.face(p, "TileTurquoise", [(cx - 1.13, CY - 0.8, 1.1), (cx - 1.13, CY + 0.8, 1.1), (cx - 1.13, CY + 0.8, 2.45), (cx - 1.13, CY - 0.8, 2.45)], (-1, 0, 0))
    K.face(p, "TileCream", [(cx - 1.15, CY, 1.3), (cx - 1.15, CY + 0.42, 1.78), (cx - 1.15, CY, 2.25), (cx - 1.15, CY - 0.42, 1.78)], (-1, 0, 0))
    sg = pick(lod, 16, 10)
    if lod == 0:
        prof = [(0.0, 3.2), (1.12, 3.2), (1.12, 3.42), (0.98, 3.54), (1.05, 3.66), (1.05, 3.78), (0.9, 3.92), (0.86, 4.1), (0.76, 11.0), (0.85, 11.1), (0.85, 11.24), (0.77, 11.32), (0.82, 11.5), (1.1, 12.0), (1.16, 12.12), (0.0, 12.12)]
    else:
        prof = [(0.0, 3.2), (1.1, 3.2), (1.1, 3.5), (0.88, 3.9), (0.76, 11.1), (1.12, 12.0), (0.0, 12.1)]
    p.lathe("LimestoneCarved", prof[1:], sg, (cx - 0.25, CY, 0))
    p.lathe("TileTurquoise", [(0.8, 5.6), (0.9, 5.6), (0.9, 6.2), (0.8, 6.2)], sg, (cx - 0.25, CY, 0))
    p.lathe("TileDeep", [(0.8, 6.2), (0.92, 6.2), (0.92, 6.34), (0.8, 6.34)], sg, (cx - 0.25, CY, 0))
    p.lathe("Brass", [(0.74, 11.22), (0.93, 11.22), (0.97, 11.36), (0.93, 11.5), (0.74, 11.5)], sg, (cx - 0.25, CY, 0))
    # branching brackets under the balcony
    nb = pick(lod, 5, 3)
    for sgn in (-1, 1):
        s0 = V((cx - 0.5, CY + sgn * 0.3, 11.5))
        for (ang, rr) in ((math.radians(4.4), 28.5), (math.radians(8.6), 28.55)):
            e = polar(rr, sgn * ang, 12.12)
            pts = K.bezier(s0, s0 + V((-0.5, sgn * 0.4, 0.45)), e + V((0.2, -sgn * 0.9, -0.5)), e, nb)
            K.sweep(p, "Brass", pts, K.lerp_list(0.3, 0.2, nb), K.lerp_list(0.3, 0.22, nb), side=K.Z, chamfer=pick(lod, 0.05, 0))
    # pilaster from the balcony to the dome springing
    K.gbox(b, "LimestoneCarved", (RI - 0.55, CY - 0.85, 12.6), (RI - 0.2, CY + 0.85, 15.6), cell=4)
    # dome springer block (brass shoe the two limbs grow from)
    K.gbox(b, "Brass", (R_D - 0.55, CY - 0.75, 15.5), (R_D + 0.55, CY + 0.75, 16.5), cell=4)
    if big:
        bu = N.buttress_unit(lod, h=14.5, depth=4.2, fly=True, fly_to=(-2.3, 22.5), width=2.4)
        xf = Matrix.Translation((RO + 0.25, CY, 0))
        K.merge(p, bu[0], xf)
        K.merge(b, bu[1], xf)
    return P


def drum(P: K.Part):
    lod = P.lod
    su = sector_unit(lod)
    pu_small = pier_unit(lod, False)
    pu_big = pier_unit(lod, True)
    for k in range(16):
        kd = kind(k)
        if kd != "key":
            place_part(P, pu_big if kd == "diag" else pu_small, rot(phi_k(k)))
        # the sector from k to k+1 is wall unless either end is a keystone (an opening)
        if kind(k) != "key" and kind(k + 1) != "key":
            place_part(P, su, rot(phi_k(k)))
    # portals through the drum (the cistern-side one belongs to Shell_Cistern)
    for name in ("nave", "wingR", "wingL"):
        hw, spr, rise = PORTAL_NAVE if name == "nave" else PORTAL_WING
        place_part(P, portal_unit(lod, hw, spr, rise), PORTAL_XF[name])


# ---- dome -------------------------------------------------------------------------------------------


def dome_structure(P: K.Part):
    lod = P.lod
    p = P.p
    ch = pick(lod, 0.1, 0.0, 0.0)
    tri = lod == 2
    nl = pick(lod, 9, 5, 3)
    npr = pick(lod, 12, 6, 4)
    for k in range(16):
        for sgn in (-1, 1):
            pts = limb_pts(k, sgn, nl)
            K.sweep(p, "Brass", pts, K.lerp_list(0.62, 0.52, nl), K.lerp_list(0.9, 0.85, nl), normal=dome_normal, chamfer=ch, tri=tri)
        pts = primary_pts(k, npr)
        K.sweep(p, "Brass", pts, K.lerp_list(0.6, 0.4, npr), K.lerp_list(0.95, 0.6, npr), normal=dome_normal, chamfer=ch, tri=tri)
        if lod == 0:
            j = dome(phi_k(k) + STEP / 2, JUNC_Z)
            nrm = dome_normal(j)
            K.lathe_axis(p, "Brass", [(0.0, -0.62), (0.4, -0.5), (0.62, -0.2), (0.62, 0.2), (0.4, 0.5), (0.0, 0.62)], j, nrm, 10)
            K.lathe_axis(p, "TileTurquoise", [(0.36, 0.5), (0.3, 0.66), (0.0, 0.72)], j, nrm, 10)
            K.lathe_axis(p, "TileTurquoise", [(0.0, 0.72), (0.3, 0.66), (0.36, 0.5)], j, -nrm, 10)
    # ring purlins: 32-gons through the pane corners
    for z in RING_LEVELS:
        major = abs(z - JUNC_Z) < 0.1
        if lod == 2 and not major and z not in (47.0,):
            continue
        pts = [dome(TAU * i / 32, z) for i in range(32)]
        K.sweep(p, "Brass" if major else "Copper", pts, 0.5 if major else 0.26, 0.6 if major else 0.34, normal=dome_normal, chamfer=ch * 0.6 if major else 0.0, closed=True, tri=tri)
    # thin meridian bars: up from each pier (between its two limbs), and under each junction
    if lod < 2:
        nb = pick(lod, 9, 4)
        for k in range(16):
            z0 = key_z(k) if kind(k) == "key" else DRUM_Z + 0.4
            K.sweep(p, "Iron", [dome(phi_k(k), z0 + (53.0 - z0) * i / nb) for i in range(nb + 1)], 0.2, 0.3, normal=dome_normal, caps=False)
            zj = DRUM_Z + 0.2
            if kind(k) == "key" or kind(k + 1) == "key":
                zj = 21.5
            K.sweep(p, "Iron", [dome(phi_k(k) + STEP / 2, zj + (JUNC_Z - zj) * i / 4) for i in range(5)], 0.2, 0.3, normal=dome_normal, caps=False)
    if lod == 0:
        # finer glazing bars in the big lower panes
        for k in range(32):
            ph = TAU * (k + 0.5) / 32
            K.sweep(p, "Iron", [dome(ph, 24.0 + (47.0 - 24.0) * i / 6) for i in range(7)], 0.1, 0.18, normal=dome_normal, caps=False)
    # dome base ring on the drum
    K.ring(p, "Brass", (0, CY, DRUM_Z + 0.25), R_D, 0.7, 0.5, seg=pick(lod, 64, 32, 16), chamfer=ch * 0.6, tri=tri)
    # compression ring
    K.ring(p, "Brass", (0, CY, RING_Z), RING_R, 0.9, 1.0, seg=pick(lod, 24, 12, 8), chamfer=ch)


def dome_glass(P: K.Part):
    lod = P.lod
    g = P.g
    levels = [DRUM_Z, 20.0, 24.0, 28.0, 32.0, 36.0, 40.0, 47.0, 53.0, RING_Z]
    if lod == 1:
        levels = [DRUM_Z, 24.0, 32.0, 40.0, 47.0, 53.0, RING_Z]
    if lod == 2:
        levels = [DRUM_Z, 24.0, 32.0, 42.0, 51.0, RING_Z]
    n = pick(lod, 32, 32, 16)
    for i in range(n):
        a0, a1 = TAU * i / n, TAU * (i + 1) / n
        for j in range(len(levels) - 1):
            q = [dome(a0, levels[j]), dome(a1, levels[j]), dome(a1, levels[j + 1]), dome(a0, levels[j + 1])]
            mid = (q[0] + q[2]) / 2
            K.glass_quad(g, q, dome_normal(mid), i * 13 + j)


def lantern(P: K.Part):
    lod = P.lod
    p, g = P.p, P.g
    z0 = RING_Z + 0.5
    z1 = 62.6
    R = 4.0
    seg = pick(lod, 16, 8, 8)
    if lod == 2:
        p.lathe("Brass", [(R, z0), (R, z1)], 8, (0, CY, 0))
    else:
        for i in range(8):
            a = TAU * i / 8
            q = polar(R, a, z0)
            K.beam(p, "Brass", q, q + V((0, 0, z1 - z0)), 0.3, 0.34, side=V((math.cos(a), math.sin(a), 0)), cell=9, chamfer=pick(lod, 0.06, 0))
            if lod == 0:
                # little forked heads under the cornice
                for s in (-1, 1):
                    e = polar(R, a + s * TAU / 32, z1 - 0.1)
                    K.sweep(p, "Brass", K.bezier(q + V((0, 0, 3.2)), q + V((0, 0, 4.0)), e - V((0, 0, 0.5)), e, 3), 0.16, 0.18, normal=lambda v: V((v.x, v.y - CY, 0)))
        K.ring(p, "Brass", (0, CY, z0 + 2.3), R, 0.16, 0.16, seg=seg)
        for i in range(8):
            a0, a1 = TAU * i / 8, TAU * (i + 1) / 8
            qa, qb = polar(R, a0), polar(R, a1)
            K.glass_quad(g, [(qa.x, qa.y, z0), (qb.x, qb.y, z0), (qb.x, qb.y, z1), (qa.x, qa.y, z1)], (qa.x + qb.x, qa.y + qb.y - 2 * CY, 0), i)
    p.lathe("Copper", [(R + 0.2, z1 - 0.2), (R + 0.6, z1), (R + 0.66, z1 + 0.22), (R + 0.2, z1 + 0.5), (3.3, z1 + 1.2), (1.9, z1 + 2.1), (0.9, z1 + 2.7), (0.42, z1 + 3.2), (0.2, z1 + 3.6), (0.0, z1 + 3.6)], seg, (0, CY, 0))
    if lod < 2:
        # copper bud ribs
        prof = [(R + 0.25, z1 + 0.5), (3.35, z1 + 1.22), (1.95, z1 + 2.12), (0.95, z1 + 2.72), (0.45, z1 + 3.22)]
        for i in range(8):
            a = TAU * i / 8 + TAU / 16
            K.sweep(p, "Brass", [polar(r, a, z) for (r, z) in prof], 0.14, 0.16, normal=lambda v: V((v.x, v.y - CY, 3.0)), caps=False)
    p.lathe("Brass", [(0.0, z1 + 3.5), (0.3, z1 + 3.55), (0.42, z1 + 3.85), (0.16, z1 + 4.15), (0.1, z1 + 4.9), (0.0, z1 + 5.0)][1:], 6, (0, CY, 0))
    if lod == 2:
        return
    # hangers from the compression ring down to the cradle's suspension ring
    nh = pick(lod, 6, 3)
    for i in range(8):
        a = TAU * i / 8
        top = polar(RING_R - 0.3, a, RING_Z - 0.4)
        bot = polar(3.0, a, HANG_Z + 0.1)
        pts = K.bezier(top, top + V((0, 0, -4.0)), bot + V((0, 0, 4.0)) + (polar(0.6, a) - polar(0, 0)), bot, nh)
        K.sweep(p, "Brass", pts, 0.2, 0.24, normal=lambda v: V((v.x, v.y - CY, 0.01)), chamfer=pick(lod, 0.04, 0))
    K.ring(p, "Brass", (0, CY, HANG_Z), 3.0, 0.34, 0.4, seg=pick(lod, 24, 12), chamfer=pick(lod, 0.06, 0))
    K.ring(p, "Brass", (0, CY, 51.2), 3.55, 0.14, 0.14, seg=pick(lod, 24, 12))


# ---- floor, pool, planting --------------------------------------------------------------------------

_RINGS = [  # (r0, r1, material)
    (POOL_RIM, 11.2, "Paving"),
    (11.2, 11.6, "TileTurquoise"),
    (11.6, 12.4, "Paving"),
    (12.4, 19.0, "rays"),
    (19.0, 19.5, "Paving"),
    (19.5, 20.0, "TileDeep"),
    (20.0, 26.6, "Paving"),
    (26.6, 27.0, "TileTurquoise"),
    (27.0, RI, "Paving"),
]


def rotunda_floor(P: K.Part):
    lod = P.lod
    if lod == 2:
        return
    p, b, w = P.p, P.b, P.w
    seg = pick(lod, 96, 48)
    ko = 5.8  # outer rill kerb
    for sx in (-1, 1):
        clips = [(sx, 0.0, -ko)]
        for (r0, r1, m) in _RINGS:
            nr = max(1, round((r1 - r0) / pick(lod, 2.4, 6.0)))
            if m == "rays":
                per = seg // 16
                K.polar_floor(p, "Paving", CEN, r0, r1, 0, TAU, seg, nr, clips, mat_fn=lambda i, j: "TileTurquoise" if i % per == 0 else "Paving")
            else:
                K.polar_floor(p, m, CEN, r0, r1, 0, TAU, seg, nr, clips)
    # thresholds between the straight portal sills and the circle
    for name, (hw, spr, rise) in (("nave", PORTAL_NAVE), ("cistern", PORTAL_NAVE), ("wingR", PORTAL_WING), ("wingL", PORTAL_WING)):
        n = pick(lod, 6, 3)
        x_in = ko if name in ("nave", "cistern") else 0.0
        for sx in (-1, 1):
            for i in range(n):
                xa = x_in + (hw - x_in) * i / n
                xb = x_in + (hw - x_in) * (i + 1) / n
                if name in ("nave", "cistern"):
                    sy = -1 if name == "nave" else 1
                    pts = [(sx * xa, CY + sy * RI), (sx * xb, CY + sy * RI), (sx * xb, CY + sy * math.sqrt(RI * RI - xb * xb)), (sx * xa, CY + sy * math.sqrt(RI * RI - xa * xa))]
                else:
                    sw = 1 if name == "wingR" else -1
                    pts = [(sw * RI, CY + sx * xa), (sw * RI, CY + sx * xb), (sw * math.sqrt(RI * RI - xb * xb), CY + sx * xb), (sw * math.sqrt(RI * RI - xa * xa), CY + sx * xa)]
                K.face(p, "TileTurquoise", [(q[0], q[1], 0.0) for q in pts], (0, 0, 1))
    # axis strips with the rills, both sides, through the whole rotunda
    t = C.Builder()

    def cell(x, y):
        r = math.hypot(x, y - CY)
        if r < POOL_R:
            return None
        ch = N.RILL[0] < x < N.RILL[1]
        if r < POOL_RIM:
            return (N.RILL_Z, "TileDeep") if ch else ((0.12, "LimestoneCarved") if 4.4 < x < 5.8 else None)
        if ch:
            return (N.RILL_Z, "TileDeep")
        if 4.4 < x < 5.8:
            return (0.12, "LimestoneCarved")
        return (0.0, "Paving")

    ys = [126.0, 186.0]
    for sgn in (-1, 1):
        for r in (POOL_R, POOL_RIM):
            for xx in (3.6, 4.4, 4.6, 5.6, 5.8):
                ys.append(CY + sgn * math.sqrt(r * r - xx * xx))
    K.terrace(t, [N.DECK, 4.4, 4.6, 5.6, 5.8], ys, cell, max_cell=pick(lod, 3.0, 6.0), skirt_x0=0.5)
    K.merge(p, t)
    K.merge(p, t, K.mirror_x())
    # pool: rim, basin walls and floor, causeway kerbs, water
    a_rim = math.acos(ko / 9.3)
    a_in = math.acos(3.9 / POOL_R)
    sg = pick(lod, 20, 10)
    for base in (0.0, PI):
        K.ring_box(b, "LimestoneCarved", CEN, POOL_R, POOL_RIM, 0.0, 0.5, base - a_rim, base + a_rim, sg, skip="bot")
        K.cyl_wall(p, "TileTurquoise", CEN, POOL_RIM + 0.02, 0.12, 0.36, base - a_rim * 0.97, base + a_rim * 0.97, sg)
        K.cyl_wall(p, "Limestone", CEN, POOL_R, -1.3, 0.0, base - a_in, base + a_in, sg, nz=2, inward=True)
        K.cyl_wall(p, "TileTurquoise", CEN, POOL_R - 0.02, -0.75, -0.25, base - a_in, base + a_in, sg, inward=True)
    for sx in (-1, 1):
        # causeway kerb wall along the runner's strip
        yy = math.sqrt(POOL_RIM ** 2 - 3.75 ** 2)
        K.gbox(b, "LimestoneCarved", (sx * 3.6, CY - yy, -1.3), (sx * 3.9, CY + yy, 0.0), cell=3, skip="-z")
        for sy in (-1, 1):
            ya, yb = math.sqrt(POOL_R ** 2 - 16), math.sqrt(POOL_RIM ** 2 - 16)
            K.gbox(b, "LimestoneCarved", (sx * 3.9, CY + sy * ya, 0.0), (sx * 4.4, CY + sy * yb, 0.5), cell=3, skip="-z")
        clips = [(sx, 0.0, -3.9)]
        K.polar_floor(p, "TileDeep", (0, CY, -1.3), 0.0, POOL_R, 0, TAU, pick(lod, 32, 16), pick(lod, 3, 1), clips)
        K.polar_floor(w, "Water", (0, CY, POOL_Z), 0.0, POOL_R, 0, TAU, pick(lod, 32, 16), pick(lod, 3, 1), clips)


def crescent_bed(P: K.Part, phi_c, half, r0, r1, seed):
    lod = P.lod
    p, b = P.p, P.b
    sg = pick(lod, 12, 6)
    a0, a1 = phi_c - half, phi_c + half
    K.ring_box(p, "Limestone", CEN, r0, r1, 0.0, 0.62, a0, a1, sg, skip="bot top")
    K.ring_box(b, "LimestoneCarved", CEN, r0 - 0.07, r1 + 0.07, 0.62, 0.78, a0 - 0.003, a1 + 0.003, sg)
    K.annulus(p, "Moss", (0, CY, 0.795), r0 + 0.3, r1 - 0.3, a0 + 0.012, a1 - 0.012, sg, 2, tint=(0.42, 0.4, 0.36))
    K.cyl_wall(p, "TileTurquoise", CEN, r0 - 0.025, 0.22, 0.46, a0 + 0.01, a1 - 0.01, sg, inward=True)
    R = K.rnd(seed)
    n = 5
    for i in range(n):
        a = a0 + (a1 - a0) * (i + 0.5) / n + R.uniform(-0.02, 0.02)
        rr = R.uniform(r0 + 1.2, r1 - 1.2)
        q = polar(rr, a, 0.7)
        if i % 2 == 0:
            K.frond_palm(p, q, R.uniform(6.5, 10.5), seed + i, 11, 4.2, lod, lean=(R.uniform(-0.8, 0.8), R.uniform(-0.8, 0.8)))
        else:
            K.small_tree(p, q, R.uniform(5.0, 7.0), 3.0, seed + i, lod)
        q2 = polar(R.uniform(r0 + 0.9, r1 - 0.9), a + (a1 - a0) / (2 * n), 0.8 + 0.8)
        K.shrub(p, q2, R.uniform(1.1, 1.7), seed + 20 + i, lod)
        if lod == 0:
            for k in range(3):
                K.fern(p, polar(R.uniform(r0 + 0.5, r1 - 0.5), a + R.uniform(-0.05, 0.05), 0.8), R.uniform(1.0, 1.6), 6, seed + 40 + i * 3 + k)


def rotunda_garden(P: K.Part):
    lod = P.lod
    if lod == 2:
        for k in (2, 6, 10, 14):
            q = polar(23.5, phi_k(k), 3.5)
            K.blob(P.p, "FoliageJade", q, (5.5, 5.5, 4.5), k, 1, 0.3, 0.9, tint=(0.8, 0.8, 0.8))
        return
    for i, k in enumerate((2, 6, 10, 14)):
        crescent_bed(P, phi_k(k), math.radians(27), 20.6, 26.2, 700 + i * 31)
        # bench in front of the bed, facing the pool, and urns
        if lod == 0:
            q = polar(18.6, phi_k(k))
            N.bench(P, (q.x, q.y, 0), (-math.cos(phi_k(k)), -math.sin(phi_k(k))))
        for s in (-1, 1):
            q = polar(13.2, phi_k(k) + s * math.radians(17))
            N.urn(P, (q.x, q.y, 0), 0.95, 1.25, 760 + i * 5 + s, "shrub" if s < 0 else "palm")


# ---- corner towers and the connected buttresses ------------------------------------------------------


def flyer(p, a, bpt, lift, w0, d0, w1, d1, lod):
    a, bpt = V(a), V(bpt)
    n = pick(lod, 10, 5, 3)
    h = (bpt - a)
    c1 = a + h * 0.15 + V((0, 0, lift))
    c2 = a + h * 0.7 + V((0, 0, lift * 0.75))
    c1.z = a.z + lift
    pts = K.bezier(a, c1, c2, bpt, n)
    side = h.cross(K.Z).normalized()
    K.sweep(p, "Brass", pts, K.lerp_list(w0, w1, n), K.lerp_list(d0, d1, n), side=side, chamfer=pick(lod, 0.1, 0.0, 0.0), tri=lod == 2)


def corner_tower(P: K.Part, sx, sy):
    lod = P.lod
    p, b = P.p, P.b
    tx, ty = sx * 33.0, CY + sy * 33.0
    seg = pick(lod, 8, 8, 6)
    H = 18.0
    if lod == 2:
        p.lathe("Limestone", [(2.1, 0.0), (1.75, 1.5), (1.55, H - 1.0), (2.1, H)], 6, (tx, ty, 0))
    else:
        b.lathe("LimestoneDark", [(2.5, 0.0), (2.5, 0.8), (2.25, 1.0)], seg, (tx, ty, 0))
        prof = [(2.25, 1.0), (2.25, 1.3), (2.0, 1.5), (2.05, 1.7), (1.8, 1.95), (1.75, 2.2), (1.55, H - 1.6), (1.65, H - 1.5), (1.65, H - 1.3), (1.56, H - 1.2), (1.7, H - 0.9), (2.2, H - 0.15), (2.3, H), (0.0, H + 0.1)]
        b.lathe("Limestone", prof, seg, (tx, ty, 0))
        for (z, m, hh) in ((5.6, "TileTurquoise", 0.7), (6.3, "TileDeep", 0.14), (11.6, "TileTurquoise", 0.7), (12.3, "TileDeep", 0.14)):
            rr = 1.75 - (z - 2.2) * (0.2 / (H - 3.8)) + 0.05
            p.lathe(m, [(rr - 0.06, z), (rr, z), (rr, z + hh), (rr - 0.06, z + hh)], seg, (tx, ty, 0))
        p.lathe("Brass", [(1.6, H - 1.48), (1.82, H - 1.44), (1.86, H - 1.3), (1.82, H - 1.16), (1.6, H - 1.12)], seg, (tx, ty, 0))
    top = V((tx, ty, H - 0.2))
    # flyers: to the drum (diagonal pier), to the wing, to the nave (front) / court pylon (back)
    ddir = V((sx, sy, 0)).normalized()
    drum_pt = V((0, CY, 0)) + ddir * (RO + 0.9) + V((0, 0, 17.4))
    wing_pt = V((sx * 41.0, CY + sy * 12.5, 7.9))
    third = V((sx * 14.0, 120.0, 8.6)) if sy < 0 else V((sx * 11.5, CY + RI + 2.4, 14.3))
    for (target, lift) in ((drum_pt, 5.5), (wing_pt, 5.0), (third, 5.5)):
        d = (target - top)
        d.z = 0
        d.normalize()
        flyer(p, top + d * 1.2 + V((0, 0, 0.2)), target, lift, 0.75, 0.95, 0.5, 0.6, lod)
    # spire limb with copper bud
    n = pick(lod, 5, 3, 2)
    sp = [top + V((0, 0, 0.2 + 5.6 * i / n)) for i in range(n + 1)]
    K.sweep(p, "Brass", sp, K.lerp_list(0.8, 0.4, n), K.lerp_list(0.8, 0.4, n), side=K.X, chamfer=pick(lod, 0.1, 0, 0), tri=lod == 2)
    p.lathe("Copper", [(0.0, H + 5.4), (0.7, H + 5.6), (1.0, H + 6.2), (0.8, H + 7.0), (0.3, H + 8.0), (0.08, H + 9.2), (0.0, H + 9.4)][1:], pick(lod, 8, 6, 5), (tx, ty, 0))


def towers(P: K.Part):
    for sx in (-1, 1):
        for sy in (-1, 1):
            corner_tower(P, sx, sy)


# ---- assembly ---------------------------------------------------------------------------------------


def build_rotunda(lod: int) -> K.Part:
    P = K.Part(lod)
    drum(P)
    dome_structure(P)
    dome_glass(P)
    lantern(P)
    rotunda_floor(P)
    rotunda_garden(P)
    towers(P)
    return P


def build_rotunda_shadow() -> C.Builder:
    s = C.Builder()
    for k in range(16):
        for sgn in (-1, 1):
            K.sweep(s, "Brass", limb_pts(k, sgn, 3), 0.57, 0.87, normal=dome_normal, tri=True, caps=False)
        K.sweep(s, "Brass", primary_pts(k, 4), K.lerp_list(0.6, 0.4, 4), K.lerp_list(0.95, 0.6, 4), normal=dome_normal, tri=True, caps=False)
        if kind(k) != "key":
            K.ring_box(s, "Limestone", CEN, RI - 0.9, RO + 0.25, 0, DRUM_Z, phi_k(k) - PIER_HALF, phi_k(k) + PIER_HALF, 1, skip="bot top")
    for z in (JUNC_Z, 47.0):
        K.sweep(s, "Brass", [dome(TAU * i / 32, z) for i in range(32)], 0.4, 0.5, normal=dome_normal, closed=True, tri=True)
    K.ring(s, "Brass", (0, CY, RING_Z), RING_R, 0.9, 1.0, seg=8)
    s.lathe("Copper", [(4.2, RING_Z), (4.6, 62.6), (2.0, 64.6), (0.0, 66.0)], 8, (0, CY, 0))
    # drum ring above the windows and the three portal arches
    K.ring_box(s, "Limestone", CEN, RI - 0.5, RO, 12.4, DRUM_Z, 0, TAU, 32, skip="bot top")
    for name in ("nave", "wingR", "wingL"):
        hw, spr, rise = PORTAL_NAVE if name == "nave" else PORTAL_WING
        t = C.Builder()
        t.arch_ring("Limestone", (0, 0, spr), hw * 2, rise, PORTAL_DEPTH, PORTAL_THICK, 8)
        for sx in (-1, 1):
            K.gbox(t, "Limestone", (sx * hw, -PORTAL_DEPTH / 2, 0), (sx * (hw + PORTAL_THICK), PORTAL_DEPTH / 2, spr), cell=20, skip="-z+z")
        K.merge(s, t, PORTAL_XF[name])
    return s
