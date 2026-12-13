"""Geometry kit for the glasshouse generator (built on common.Builder).

Everything is Blender space: +Y down-track, +X runner's right, +Z up, metres.
`lod` is 0 (near), 1 (mid) or 2 (far / merged card).
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunwater import common as C  # noqa: E402

V = Vector
PI = math.pi
TAU = 2 * math.pi
Z = Vector((0, 0, 1))
Y = Vector((0, 1, 0))
X = Vector((1, 0, 0))

# Leaf-card atlas cells (u0, v0, u1, v1)
UV_LEAF = (0.0, 0.5, 0.5, 1.0)
UV_NEW = (0.5, 0.5, 1.0, 1.0)
UV_VINE = (0.0, 0.0, 0.5, 0.5)
UV_FERN = (0.5, 0.0, 1.0, 0.5)


def pick(lod, a, b, c=None):
    return a if lod == 0 else b if lod == 1 else (b if c is None else c)


def rnd(seed: int):
    return C.rng(seed)


# ------------------------------------------------------------------------------------------------
# curves


def ell(hw, spring, rise, t):
    return hw * math.cos(t), spring + rise * math.sin(t)


def arc_xz(hw, spring, rise, y, n, t0=0.0, t1=PI, cx=0.0):
    """Points of an elliptical arch in the XZ plane at Y=y (t=0 is the +X springing)."""
    return [V((cx + hw * math.cos(t0 + (t1 - t0) * i / n), y, spring + rise * math.sin(t0 + (t1 - t0) * i / n))) for i in range(n + 1)]


def bezier(p0, p1, p2, p3, n):
    p0, p1, p2, p3 = V(p0), V(p1), V(p2), V(p3)
    out = []
    for i in range(n + 1):
        t = i / n
        a = (1 - t) ** 3
        b = 3 * t * (1 - t) ** 2
        c = 3 * t * t * (1 - t)
        d = t ** 3
        out.append(p0 * a + p1 * b + p2 * c + p3 * d)
    return out


def circle(c, r, n, a0=0.0, a1=TAU, closed_dup=False):
    """n+1 points for an open arc; n points for a full circle (unless closed_dup)."""
    full = abs((a1 - a0) - TAU) < 1e-6
    cnt = n if (full and not closed_dup) else n + 1
    return [V((c[0] + r * math.cos(a0 + (a1 - a0) * i / n), c[1] + r * math.sin(a0 + (a1 - a0) * i / n), c[2])) for i in range(cnt)]


def resample(pts, n):
    """Resample a polyline to n+1 points evenly by arc length."""
    pts = [V(p) for p in pts]
    d = [0.0]
    for i in range(1, len(pts)):
        d.append(d[-1] + (pts[i] - pts[i - 1]).length)
    out = []
    j = 0
    for k in range(n + 1):
        s = d[-1] * k / n
        while j < len(pts) - 2 and d[j + 1] < s:
            j += 1
        seg = d[j + 1] - d[j]
        t = 0.0 if seg < 1e-9 else (s - d[j]) / seg
        out.append(pts[j].lerp(pts[j + 1], t))
    return out


def lerp_list(a, b, n):
    return [a + (b - a) * i / n for i in range(n + 1)]


# ------------------------------------------------------------------------------------------------
# faces with guaranteed orientation


def face(b: C.Builder, material, pts, toward, uvs=None, tint=None):
    """One polygon whose normal is flipped to point along `toward` (a direction)."""
    pts = [V(p) for p in pts]
    n = V((0, 0, 0))
    for i in range(len(pts)):
        a, c = pts[i], pts[(i + 1) % len(pts)]
        n += V(((a.y - c.y) * (a.z + c.z), (a.z - c.z) * (a.x + c.x), (a.x - c.x) * (a.y + c.y)))
    if n.dot(V(toward)) < 0:
        pts = list(reversed(pts))
        if uvs is not None:
            uvs = list(reversed(uvs))
    b.add(material, [tuple(p) for p in pts], [tuple(range(len(pts)))], None, [uvs] if uvs is not None else None, tint)


def grid(b: C.Builder, material, p0, du, dv, nu=1, nv=1, toward=None, tint=None):
    """Planar grid from corner p0 spanning du and dv. Normal = du x dv unless `toward` says otherwise."""
    p0, du, dv = V(p0), V(du), V(dv)
    n = du.cross(dv)
    flip = toward is not None and n.dot(V(toward)) < 0
    nu, nv = max(1, int(nu)), max(1, int(nv))
    verts = [tuple(p0 + du * (i / nu) + dv * (j / nv)) for j in range(nv + 1) for i in range(nu + 1)]
    faces = []
    for j in range(nv):
        for i in range(nu):
            a = j * (nu + 1) + i
            f = (a, a + 1, a + nu + 2, a + nu + 1)
            faces.append(tuple(reversed(f)) if flip else f)
    b.add(material, verts, faces, None, None, tint)


def gbox(b: C.Builder, material, lo, hi, cell=3.0, skip="", tint=None, top_mat=None):
    """Axis-aligned box with faces subdivided to ~`cell` metres (so vertex AO / paint can vary along it).
    `skip` lists faces to omit: any of '-x', '+x', '-y', '+y', '-z', '+z'."""
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    if x1 < x0:
        x0, x1 = x1, x0
    if y1 < y0:
        y0, y1 = y1, y0
    if z1 < z0:
        z0, z1 = z1, z0
    nx = max(1, round((x1 - x0) / cell))
    ny = max(1, round((y1 - y0) / cell))
    nz = max(1, round((z1 - z0) / cell))
    dx, dy, dz = V((x1 - x0, 0, 0)), V((0, y1 - y0, 0)), V((0, 0, z1 - z0))
    if "-z" not in skip:
        grid(b, material, (x0, y0, z0), dx, dy, nx, ny, (0, 0, -1), tint)
    if "+z" not in skip:
        grid(b, top_mat or material, (x0, y0, z1), dx, dy, nx, ny, (0, 0, 1), tint)
    if "-y" not in skip:
        grid(b, material, (x0, y0, z0), dx, dz, nx, nz, (0, -1, 0), tint)
    if "+y" not in skip:
        grid(b, material, (x0, y1, z0), dx, dz, nx, nz, (0, 1, 0), tint)
    if "-x" not in skip:
        grid(b, material, (x0, y0, z0), dy, dz, ny, nz, (-1, 0, 0), tint)
    if "+x" not in skip:
        grid(b, material, (x1, y0, z0), dy, dz, ny, nz, (1, 0, 0), tint)


def tint_since(b: C.Builder, f0: int, tint):
    for i in range(f0, len(b.f)):
        b.col[i] = tint


def merge(dst: C.Builder, src: C.Builder, xf: Matrix | None = None):
    """Append builder `src` into `dst`, optionally transformed (mirrors flip the winding)."""
    base = len(dst.v)
    fbase = len(dst.f)
    flip = xf is not None and xf.to_3x3().determinant() < 0
    if xf is None:
        dst.v.extend(src.v)
    else:
        dst.v.extend(tuple(xf @ V(p)) for p in src.v)
    for i, f in enumerate(src.f):
        g = tuple(base + k for k in f)
        dst.f.append(tuple(reversed(g)) if flip else g)
        dst.fm.append(src.fm[i])
        if i in src.uv:
            dst.uv[fbase + i] = list(reversed(src.uv[i])) if flip else src.uv[i]
        if i in src.col:
            dst.col[fbase + i] = src.col[i]


def mirror_x():
    return Matrix.Scale(-1, 4, X)


def mirror_y(y0=0.0):
    return Matrix.Translation((0, y0, 0)) @ Matrix.Scale(-1, 4, Y) @ Matrix.Translation((0, -y0, 0))


def rot_z(a, c=(0, 0, 0)):
    return Matrix.Translation(c) @ Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((-c[0], -c[1], -c[2]))


# ------------------------------------------------------------------------------------------------
# sweeps: the rib language


def _section(w, d, chamfer, tri):
    hw, hd = w / 2, d / 2
    if tri:
        return [(-hw, -hd), (hw, -hd), (0.0, hd)]
    if chamfer <= 0:
        return [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
    c = min(chamfer, hw * 0.45, hd * 0.45)
    return [(-hw + c, -hd), (hw - c, -hd), (hw, -hd + c), (hw, hd - c), (hw - c, hd), (-hw + c, hd), (-hw, hd - c), (-hw, -hd + c)]


def sweep(b: C.Builder, material, pts, w, d, side=None, normal=None, chamfer=0.0, tri=False, caps=True, closed=False, tint=None):
    """Sweep a (chamfered) rectangular section along a polyline.

    `w` is the section size along the `side` vector, `d` along (tangent x side). Give either
      side   = a constant vector the width runs along (e.g. +Y for an arch rib in the XZ plane), or
      normal = a vector or callable(point) -> surface normal; the DEPTH then runs along the normal.
    w / d may be per-point lists (tapering limbs)."""
    P = [V(p) for p in pts]
    n = len(P)
    if n < 2:
        return
    W = w if isinstance(w, (list, tuple)) else [w] * n
    D = d if isinstance(d, (list, tuple)) else [d] * n
    m = None
    verts = []
    prev_s = None
    for i in range(n):
        if closed:
            t = P[(i + 1) % n] - P[(i - 1) % n]
        else:
            t = P[min(n - 1, i + 1)] - P[max(0, i - 1)]
        if t.length < 1e-9:
            t = V((0, 0, 1))
        t.normalize()
        s = None
        if normal is not None:
            nn = V(normal(P[i])) if callable(normal) else V(normal)
            s = nn.cross(t)
        elif side is not None:
            sv = V(side)
            s = sv - t * sv.dot(t)
        if s is None or s.length < 1e-5:
            if prev_s is not None:
                s = prev_s - t * prev_s.dot(t)
            else:
                ref = Z if abs(t.z) < 0.95 else X
                s = t.cross(ref)
        s.normalize()
        prev_s = s
        nv = t.cross(s)
        prof = _section(W[i], D[i], chamfer, tri)
        m = len(prof)
        for (pu, pv) in prof:
            verts.append(tuple(P[i] + s * pu + nv * pv))
    faces = []
    last = n if closed else n - 1
    for i in range(last):
        i2 = (i + 1) % n
        for k in range(m):
            k2 = (k + 1) % m
            faces.append((i * m + k, i * m + k2, i2 * m + k2, i2 * m + k))
    if caps and not closed:
        faces.append(tuple(reversed(range(m))))
        faces.append(tuple(range((n - 1) * m, n * m)))
    b.add(material, verts, faces, None, None, tint)


def ring(b: C.Builder, material, c, r, radial, height, seg=32, chamfer=0.0, a0=0.0, a1=TAU, tri=False, tint=None):
    """Horizontal ring (or arc) of rectangular section."""
    full = abs((a1 - a0) - TAU) < 1e-6
    sweep(b, material, circle(c, r, seg, a0, a1), height, radial, side=Z, chamfer=chamfer, tri=tri, closed=full, tint=tint)


def beam(b: C.Builder, material, p0, p1, w, d, side=Z, cell=3.0, chamfer=0.0, tri=False, caps=True, tint=None):
    """Straight member, subdivided every ~cell metres."""
    p0, p1 = V(p0), V(p1)
    n = max(1, round((p1 - p0).length / cell))
    sweep(b, material, [p0.lerp(p1, i / n) for i in range(n + 1)], w, d, side=side, chamfer=chamfer, tri=tri, caps=caps, tint=tint)


def limb(b: C.Builder, material, pts, r0, r1, sides=8, seed=0, wobble=0.0, power=1.0, caps=True, tint=None):
    """Organic round limb: radius eases r0 -> r1, optional noise wobble of the path."""
    P = [V(p) for p in pts]
    n = len(P)
    if wobble > 0:
        for i in range(1, n - 1):
            p = P[i]
            P[i] = p + V((C.fbm(p.x * 0.31, p.y * 0.31, p.z * 0.31, 2, seed), C.fbm(p.y * 0.31, p.z * 0.31, p.x * 0.31, 2, seed + 5), C.fbm(p.z * 0.31, p.x * 0.31, p.y * 0.31, 2, seed + 9))) * wobble
    radii = [r0 + (r1 - r0) * ((i / (n - 1)) ** power) for i in range(n)]
    f0 = len(b.f)
    b.tube(material, P, radii, sides=sides, caps=caps)
    if tint is not None:
        tint_since(b, f0, tint)
    return P


# ------------------------------------------------------------------------------------------------
# round things


def lathe_axis(b: C.Builder, material, profile, origin, axis, segments=24, arc=TAU, a0=0.0, tint=None):
    """Revolve [(radius, h)] about an arbitrary axis through `origin` (h runs along the axis).
    Profile order: counter-clockwise in the (r, h) half-plane (out along the bottom, up, back in)."""
    ax = V(axis).normalized()
    ref = Z if abs(ax.z) < 0.9 else X
    u = ref.cross(ax).normalized()
    v = ax.cross(u)
    m = Matrix((
        (u.x, v.x, ax.x, origin[0]),
        (u.y, v.y, ax.y, origin[1]),
        (u.z, v.z, ax.z, origin[2]),
        (0, 0, 0, 1),
    )) @ Matrix.Rotation(a0, 4, "Z")
    f0 = len(b.f)
    b.lathe(material, profile, segments=segments, xf=m, arc=arc)
    if tint is not None:
        tint_since(b, f0, tint)


def cyl_wall(b: C.Builder, material, c, r, z0, z1, a0, a1, seg, nz=1, inward=False, tint=None):
    """Cylindrical wall patch about a vertical axis through c (faces outward unless `inward`)."""
    verts = []
    for j in range(nz + 1):
        z = z0 + (z1 - z0) * j / nz
        for i in range(seg + 1):
            a = a0 + (a1 - a0) * i / seg
            verts.append((c[0] + r * math.cos(a), c[1] + r * math.sin(a), z))
    faces = []
    for j in range(nz):
        for i in range(seg):
            a = j * (seg + 1) + i
            f = (a, a + 1, a + seg + 2, a + seg + 1)
            faces.append(tuple(reversed(f)) if inward else f)
    b.add(material, verts, faces, None, None, tint)


def annulus(b: C.Builder, material, c, r0, r1, a0, a1, seg, nr=1, up=True, z1=None, tint=None):
    """Flat (or conical if z1 given: height at r1) annular sector at height c[2]."""
    verts = []
    for j in range(nr + 1):
        r = r0 + (r1 - r0) * j / nr
        z = c[2] if z1 is None else c[2] + (z1 - c[2]) * j / nr
        for i in range(seg + 1):
            a = a0 + (a1 - a0) * i / seg
            verts.append((c[0] + r * math.cos(a), c[1] + r * math.sin(a), z))
    faces = []
    for j in range(nr):
        for i in range(seg):
            a = j * (seg + 1) + i
            f = (a, a + 1, a + seg + 2, a + seg + 1)
            faces.append(f if up else tuple(reversed(f)))
    b.add(material, verts, faces, None, None, tint)


def ring_box(b: C.Builder, material, c, r0, r1, z0, z1, a0=0.0, a1=TAU, seg=32, nz=1, skip="", tint=None, top_mat=None):
    """Solid annular wall segment (curved box): inner + outer faces, top, bottom, ends."""
    full = abs((a1 - a0) - TAU) < 1e-6
    cz = (c[0], c[1], 0)
    if "out" not in skip:
        cyl_wall(b, material, cz, r1, z0, z1, a0, a1, seg, nz, False, tint)
    if "in" not in skip:
        cyl_wall(b, material, cz, r0, z0, z1, a0, a1, seg, nz, True, tint)
    if "top" not in skip:
        annulus(b, top_mat or material, (c[0], c[1], z1), r0, r1, a0, a1, seg, 1, True, None, tint)
    if "bot" not in skip:
        annulus(b, material, (c[0], c[1], z0), r0, r1, a0, a1, seg, 1, False, None, tint)
    if not full and "ends" not in skip:
        for a, sgn in ((a0, -1), (a1, 1)):
            ca, sa = math.cos(a), math.sin(a)
            p = [(c[0] + r0 * ca, c[1] + r0 * sa, z0), (c[0] + r1 * ca, c[1] + r1 * sa, z0), (c[0] + r1 * ca, c[1] + r1 * sa, z1), (c[0] + r0 * ca, c[1] + r0 * sa, z1)]
            face(b, material, p, (-sa * sgn, ca * sgn, 0), None, tint)


# ------------------------------------------------------------------------------------------------
# polygon clipping (floors around the runner's strip and the rills)


def clip_poly(pts, a, bb, c):
    """Keep the part of a convex polygon [(x, y, ...)] where a*x + b*y + c >= 0."""
    out = []
    n = len(pts)
    for i in range(n):
        p, q = pts[i], pts[(i + 1) % n]
        dp = a * p[0] + bb * p[1] + c
        dq = a * q[0] + bb * q[1] + c
        if dp >= 0:
            out.append(p)
        if (dp >= 0) != (dq >= 0):
            t = dp / (dp - dq)
            out.append(tuple(p[k] + (q[k] - p[k]) * t for k in range(len(p))))
    return out


def polar_floor(b: C.Builder, material, c, r0, r1, a0, a1, seg, nr, clips=(), z=None, tint=None, mat_fn=None):
    """Floor made of polar cells about c, each clipped by half-planes [(a, b, c)] in WORLD xy."""
    z = c[2] if z is None else z
    for j in range(nr):
        ra = r0 + (r1 - r0) * j / nr
        rb = r0 + (r1 - r0) * (j + 1) / nr
        for i in range(seg):
            aa = a0 + (a1 - a0) * i / seg
            ab = a0 + (a1 - a0) * (i + 1) / seg
            poly = [(c[0] + ra * math.cos(aa), c[1] + ra * math.sin(aa)), (c[0] + rb * math.cos(aa), c[1] + rb * math.sin(aa)), (c[0] + rb * math.cos(ab), c[1] + rb * math.sin(ab)), (c[0] + ra * math.cos(ab), c[1] + ra * math.sin(ab))]
            if ra < 1e-6:
                poly = poly[1:3] + [poly[0]]
            for cl in clips:
                poly = clip_poly(poly, *cl)
                if len(poly) < 3:
                    break
            if len(poly) < 3:
                continue
            m = mat_fn(i, j) if mat_fn else material
            face(b, m, [(p[0], p[1], z) for p in poly], (0, 0, 1), None, tint)


# ------------------------------------------------------------------------------------------------
# arches in walls


def arch_wall(b: C.Builder, material, cx, y0, y1, hw, spring, rise, top, x_lo, x_hi, base_z=0.0, segs=16, soffit_mat=None, faces="fbst", cell=3.0, flank_n=None):
    """A wall slab (Y y0..y1, X x_lo..x_hi, up to `top` (number or fn(x))) pierced by an elliptical
    arch centred at cx. faces: f=front(-Y) b=back(+Y) s=soffit+jambs t=top e=ends."""
    topf = top if callable(top) else (lambda x: top)
    A = [(cx + hw * math.cos(PI * j / segs), spring + rise * math.sin(PI * j / segs)) for j in range(segs + 1)]  # +x springing .. -x
    flanks = []
    for xa, xb in ((x_lo, cx - hw), (cx + hw, x_hi)):
        if xb - xa < 1e-4:
            continue
        nx = flank_n or max(1, round((xb - xa) / cell))
        for i in range(nx):
            flanks.append((xa + (xb - xa) * i / nx, xa + (xb - xa) * (i + 1) / nx))
    sides = []
    if "f" in faces:
        sides.append((y0, (0, -1, 0)))
    if "b" in faces:
        sides.append((y1, (0, 1, 0)))
    for yy, tw in sides:
        for j in range(segs):
            (xa, za), (xb, zb) = A[j], A[j + 1]
            ta, tb = topf(xa), topf(xb)
            nz = max(1, round((max(ta, tb) - min(za, zb)) / (cell * 1.5)))
            for k in range(nz):
                f0, f1 = k / nz, (k + 1) / nz
                face(b, material, [(xa, yy, za + (ta - za) * f0), (xb, yy, zb + (tb - zb) * f0), (xb, yy, zb + (tb - zb) * f1), (xa, yy, za + (ta - za) * f1)], tw)
        for xs, xe in flanks:
            ts, te = topf(xs), topf(xe)
            nz = max(1, round((max(ts, te) - base_z) / cell))
            for k in range(nz):
                f0, f1 = k / nz, (k + 1) / nz
                face(b, material, [(xs, yy, base_z + (ts - base_z) * f0), (xe, yy, base_z + (te - base_z) * f0), (xe, yy, base_z + (te - base_z) * f1), (xs, yy, base_z + (ts - base_z) * f1)], tw)
    sm = soffit_mat or material
    ny = max(1, round(abs(y1 - y0) / cell))
    if "s" in faces:
        for j in range(segs):
            (xa, za), (xb, zb) = A[j], A[j + 1]
            mid = V(((xa + xb) / 2 - cx, 0, (za + zb) / 2 - spring))
            for i in range(ny):
                ya, yb = y0 + (y1 - y0) * i / ny, y0 + (y1 - y0) * (i + 1) / ny
                face(b, sm, [(xa, ya, za), (xb, ya, zb), (xb, yb, zb), (xa, yb, za)], -mid)
        for sx in (-1, 1):
            nz = max(1, round((spring - base_z) / cell))
            for k in range(nz):
                za, zb = base_z + (spring - base_z) * k / nz, base_z + (spring - base_z) * (k + 1) / nz
                for i in range(ny):
                    ya, yb = y0 + (y1 - y0) * i / ny, y0 + (y1 - y0) * (i + 1) / ny
                    face(b, sm, [(cx + sx * hw, ya, za), (cx + sx * hw, yb, za), (cx + sx * hw, yb, zb), (cx + sx * hw, ya, zb)], (-sx, 0, 0))
    if "t" in faces:
        spans = flanks + [(A[j + 1][0], A[j][0]) for j in range(segs)]
        for xs, xe in spans:
            face(b, material, [(xs, y0, topf(xs)), (xe, y0, topf(xe)), (xe, y1, topf(xe)), (xs, y1, topf(xs))], (0, 0, 1))
    if "e" in faces:
        for xx, sx in ((x_lo, -1), (x_hi, 1)):
            face(b, material, [(xx, y0, base_z), (xx, y1, base_z), (xx, y1, topf(xx)), (xx, y0, topf(xx))], (sx, 0, 0))


def arch_band(b: C.Builder, material, c, hw, spring_rise, depth, thick, segs=24, axis="x", proud=0.0):
    """Voussoir band (common.arch_ring) in the XZ plane (axis='x') or the YZ plane (axis='y')."""
    cx, cy, cz = c
    if axis == "x":
        b.arch_ring(material, (cx, cy, cz), hw * 2, spring_rise, depth, thick, segs)
    else:
        m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(PI / 2, 4, "Z")
        b.arch_ring(material, (0, 0, 0), hw * 2, spring_rise, depth, thick, segs, xf=m)


# ------------------------------------------------------------------------------------------------
# foliage

_ICO: dict[int, tuple] = {}


def ico(sub: int):
    if sub not in _ICO:
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
        bm.verts.ensure_lookup_table()
        vs = [tuple(v.co) for v in bm.verts]
        fs = []
        for f in bm.faces:
            idx = [v.index for v in f.verts]
            a, bb, cc = (V(vs[i]) for i in idx)
            if (bb - a).cross(cc - a).dot(a + bb + cc) < 0:
                idx.reverse()
            fs.append(tuple(idx))
        bm.free()
        _ICO[sub] = (vs, fs)
    return _ICO[sub]


def blob(b: C.Builder, material, c, r, seed=0, sub=2, amp=0.28, freq=0.9, tint=None, zmin=None):
    """Lumpy mass (foliage, moss, root ball). r is a radius or (rx, ry, rz)."""
    vs, fs = ico(sub)
    rx, ry, rz = (r, r, r) if isinstance(r, (int, float)) else r
    out = []
    for (x, y, z) in vs:
        k = 1 + amp * C.fbm(x * freq + seed * 1.7, y * freq - seed * 0.9, z * freq + seed * 0.3, 3, seed)
        p = (c[0] + x * rx * k, c[1] + y * ry * k, c[2] + z * rz * k)
        if zmin is not None and p[2] < zmin:
            p = (p[0], p[1], zmin)
        out.append(p)
    b.add(material, out, fs, None, None, tint)


def cards_on_blob(b: C.Builder, c, r, n, size, seed=0, rects=(UV_LEAF, UV_LEAF, UV_NEW), up_bias=0.25, lift=0.92, material="LeafCard", tint=None):
    """Leaf-cluster cards standing off a blob's surface, facing outward with random roll."""
    R = rnd(seed)
    rx, ry, rz = (r, r, r) if isinstance(r, (int, float)) else r
    for i in range(n):
        z = R.uniform(-0.55, 1.0)
        a = R.uniform(0, TAU)
        s = math.sqrt(max(0.0, 1 - z * z))
        d = V((s * math.cos(a), s * math.sin(a), z))
        p = V((c[0] + d.x * rx * lift, c[1] + d.y * ry * lift, c[2] + d.z * rz * lift))
        nrm = (d + V((R.uniform(-0.4, 0.4), R.uniform(-0.4, 0.4), R.uniform(-0.2, 0.4) + up_bias))).normalized()
        sz = size * R.uniform(0.75, 1.3)
        f0 = len(b.f)
        b.card(material, p, (sz, sz), nrm, R.uniform(0, TAU), rects[i % len(rects)])
        if tint is not None:
            k = R.uniform(0.8, 1.05)
            tint_since(b, f0, (tint[0] * k, tint[1] * k, tint[2] * k))


def vine(b: C.Builder, top, length, width, seed=0, facing=None, tint=None):
    """A hanging vine-strand card (stem at the top edge)."""
    R = rnd(seed)
    a = R.uniform(0, TAU) if facing is None else facing
    n = V((math.cos(a), math.sin(a), 0))
    c = V(top) - V((0, 0, length / 2))
    f0 = len(b.f)
    b.card("LeafCard", c, (width, length), n, 0.0, UV_VINE)
    if tint is not None:
        tint_since(b, f0, tint)


def fern(b: C.Builder, c, size, n=6, seed=0, lean=0.7, rect=UV_FERN):
    """A clump of fern / blossom-spray cards fanning out of a point."""
    R = rnd(seed)
    for i in range(n):
        a = TAU * i / n + R.uniform(-0.3, 0.3)
        out = V((math.cos(a), math.sin(a), 0))
        up = (Z * 1.0 + out * lean * R.uniform(0.7, 1.2)).normalized()
        sz = size * R.uniform(0.8, 1.2)
        centre = V(c) + up * sz * 0.5
        nrm = up.cross(Z.cross(up)).normalized() if abs(up.z) < 0.999 else out
        # card plane contains `up`; its normal is horizontal-ish, perpendicular to up
        nrm = Z.cross(out)
        f0 = len(b.f)
        pts_u = nrm
        hw = sz * 0.5
        p = [centre - pts_u * hw - up * hw, centre + pts_u * hw - up * hw, centre + pts_u * hw + up * hw, centre - pts_u * hw + up * hw]
        u0, v0, u1, v1 = rect
        b.add("LeafCard", [tuple(q) for q in p], [(0, 1, 2, 3)], None, [[(u0, v0), (u1, v0), (u1, v1), (u0, v1)]])
        k = R.uniform(0.8, 1.05)
        tint_since(b, f0, (k, k, k))


def frond_palm(b: C.Builder, base, height, seed=0, fronds=9, frond_len=3.2, lod=0, lean=(0.0, 0.0)):
    """A palm: leaning bark trunk and arched ribbon fronds (double-sided strips)."""
    R = rnd(seed)
    base = V(base)
    top = base + V((lean[0], lean[1], height))
    mid = base + V((lean[0] * 0.2, lean[1] * 0.2, height * 0.55))
    n = pick(lod, 6, 3, 2)
    path = bezier(base, mid, top - V((0, 0, height * 0.2)), top, n)
    limb(b, "Bark", path, 0.11 * height ** 0.5 + 0.08, 0.07 * height ** 0.5 + 0.03, sides=pick(lod, 7, 5, 4), caps=False)
    nf = pick(lod, fronds, max(5, fronds // 2 + 1), 5)
    segs = pick(lod, 4, 2, 2)
    for i in range(nf):
        a = TAU * i / nf + R.uniform(-0.25, 0.25)
        out = V((math.cos(a), math.sin(a), 0))
        L = frond_len * R.uniform(0.75, 1.15)
        rise = R.uniform(0.15, 0.6) * L
        left, right = [], []
        sidev = Z.cross(out)
        for k in range(segs + 1):
            t = k / segs
            p = top + out * (L * t) + Z * (rise * math.sin(t * PI * 0.62) - L * 0.55 * t * t)
            wv = 0.42 * L * 0.3 * math.sin(PI * min(1.0, t * 0.9 + 0.1)) + 0.03
            left.append(p - sidev * wv)
            right.append(p + sidev * wv + Z * 0.0)
        mat = "FoliageJade" if i % 3 else "FoliageLight"
        f0 = len(b.f)
        b.strip(mat, left, right, double=True)
        k = R.uniform(0.75, 1.05)
        tint_since(b, f0, (k, k, k))
    return top


def shrub(b: C.Builder, c, r, seed=0, lod=0, cards=True, mats=("FoliageJade", "FoliageLight")):
    """Low mounded shrub: two or three soft flattened lobes, leaf cards breaking the outline."""
    R = rnd(seed)
    sub = pick(lod, 2, 1, 1)
    n = pick(lod, 3, 2, 1)
    for i in range(n):
        o = V((R.uniform(-0.55, 0.55) * r, R.uniform(-0.55, 0.55) * r, R.uniform(-0.1, 0.3) * r))
        rr = r * R.uniform(0.6, 0.9)
        cc = V(c) + o
        k = R.uniform(0.72, 1.0)
        blob(b, mats[0] if i != 1 else mats[1], cc, (rr, rr, rr * R.uniform(0.55, 0.75)), seed * 7 + i, sub if i == 0 else 1, 0.16, 0.8, tint=(k, k, k))
        if cards and lod == 0:
            cards_on_blob(b, cc, (rr, rr, rr * 0.7), max(5, int(rr * 6)), rr * 0.95, seed * 13 + i, up_bias=0.45)
        elif cards and lod == 1:
            cards_on_blob(b, cc, (rr, rr, rr * 0.7), max(2, int(rr * 2)), rr * 1.2, seed * 13 + i, up_bias=0.45)


def blossoms(b: C.Builder, c, size, n=5, seed=0, tint=(1.0, 0.96, 0.92)):
    """Low spray of flowering stems (fern / blossom quadrant of the atlas), tinted warm."""
    f0 = len(b.f)
    fern(b, c, size, n, seed, lean=0.5)
    tint_since(b, f0, tint)


def canopy_pad(b: C.Builder, c, r, seed=0, lod=0, mat="FoliageJade", cards=8, tint=1.0, thick=0.46):
    """One tier of a layered crown: a soft lens with leaf cards round its rim and over its top."""
    blob(b, mat, c, (r, r, r * thick), seed, pick(lod, 2, 1, 1) if r > 2.2 else 1, 0.17, 0.75, tint=(tint, tint, tint))
    if lod == 2 or cards <= 0:
        return
    R = rnd(seed + 500)
    n = cards if lod == 0 else max(2, cards // 3)
    for i in range(n):
        a = TAU * (i + R.uniform(-0.3, 0.3)) / n
        rim = i % 3 != 2
        rad = r * (R.uniform(0.82, 1.02) if rim else R.uniform(0.2, 0.6))
        q = V((c[0] + math.cos(a) * rad, c[1] + math.sin(a) * rad, c[2] + (r * thick * (0.15 if rim else 0.85))))
        nrm = V((math.cos(a) * (0.9 if rim else 0.3), math.sin(a) * (0.9 if rim else 0.3), 0.75 if rim else 1.0)).normalized()
        sz = r * R.uniform(0.62, 0.9) * (1.0 if lod == 0 else 1.3)
        f0 = len(b.f)
        b.card("LeafCard", q, (sz, sz), nrm, R.uniform(0, TAU), UV_NEW if i % 4 == 1 else UV_LEAF)
        k = R.uniform(0.82, 1.0)
        tint_since(b, f0, (k, k, k))
    if lod == 0:
        # a couple of strands hanging from the underside
        for i in range(2):
            a = R.uniform(0, TAU)
            q = V((c[0] + math.cos(a) * r * 0.6, c[1] + math.sin(a) * r * 0.6, c[2] - r * thick * 0.4))
            ln = min(R.uniform(0.9, 1.8) * (0.6 + 0.2 * r), max(0.6, q.z - 1.6))
            vine(b, q, ln, ln * 0.45, seed + 900 + i, tint=(0.82, 0.9, 0.82))


def small_tree(b: C.Builder, base, height, crown, seed=0, lod=0):
    """Garden tree with a layered, spreading crown: leaning trunk, three or four boughs, each carrying
    a flat pad of foliage at its own height (tiers overlap, sky shows between them)."""
    R = rnd(seed)
    base = V(base)
    lean = V((R.uniform(-0.7, 0.7), R.uniform(-0.7, 0.7), 0))
    fork = base + V((lean.x * 0.5, lean.y * 0.5, height * 0.48))
    if lod == 2:
        blob(b, "FoliageJade", base + V((lean.x, lean.y, height * 0.86)), (crown, crown, crown * 0.5), seed, 1, 0.2, 0.9, tint=(0.8, 0.8, 0.8))
        limb(b, "Bark", [base, fork + V((0, 0, height * 0.3))], 0.3, 0.2, sides=3, caps=False)
        return
    limb(b, "Bark", bezier(base, base + V((0, 0, height * 0.22)), fork - V((0, 0, height * 0.14)), fork, pick(lod, 4, 2, 1)), 0.2 + 0.03 * height, 0.13 + 0.015 * height, sides=pick(lod, 7, 5, 4), seed=seed, wobble=0.1)
    nb = pick(lod, 4, 3, 1)
    a0 = R.uniform(0, TAU)
    for i in range(nb):
        a = a0 + TAU * i / nb + R.uniform(-0.4, 0.4)
        top = i == nb - 1
        reach = 0.0 if top else crown * R.uniform(0.5, 0.72)
        hz = height * (1.0 if top else R.uniform(0.66, 0.9))
        tip = V((fork.x + math.cos(a) * reach + lean.x * 0.4, fork.y + math.sin(a) * reach + lean.y * 0.4, base.z + hz))
        mid = fork.lerp(tip, 0.45) + V((0, 0, height * 0.1))
        limb(b, "Bark", bezier(fork, fork + V((0, 0, height * 0.1)), mid, tip - V((0, 0, 0.15)), pick(lod, 3, 2, 1)), 0.12 + 0.014 * height, 0.05, sides=pick(lod, 5, 4, 3), caps=False)
        rr = crown * (R.uniform(0.62, 0.74) if top else R.uniform(0.46, 0.62))
        k = R.uniform(0.74, 1.0)
        canopy_pad(b, tip, rr, seed * 3 + i, lod, "FoliageLight" if (top or i % 3 == 1) else "FoliageJade", cards=pick(lod, 12, 4, 0), tint=k)


# ------------------------------------------------------------------------------------------------
# object finishing


def finish(parts, name, origin=(0, 0, 0)):
    """Join built objects into one named node, box-UV the rest, set the origin."""
    parts = [p for p in parts if p is not None and len(p.data.polygons) > 0]
    obj = C.join(parts, name) if len(parts) > 1 else parts[0]
    obj.name = name
    obj.data.name = name
    C.box_uv(obj)
    if tuple(origin) != (0, 0, 0):
        C.set_origin(obj, origin)
    return obj


def build_parts(name, plain: C.Builder | None = None, bevelled: C.Builder | None = None, bevel=0.05, smooth=38.0, flat: C.Builder | None = None, origin=(0, 0, 0), bevel_segments=1):
    parts = []
    if plain is not None and plain.f:
        parts.append(plain.build(name + "_p", smooth_angle=smooth))
    if bevelled is not None and bevelled.f:
        parts.append(bevelled.build(name + "_b", smooth_angle=smooth, bevel=bevel, bevel_segments=bevel_segments))
    if flat is not None and flat.f:
        parts.append(flat.build(name + "_f", smooth_angle=None))
    return finish(parts, name, origin)


def tris(obj):
    return C.tri_count(obj)


def enforce_budget(obj, budget, label=None):
    """Decimation fallback if a node is over budget. Returns the (possibly replaced) object."""
    t = C.tri_count(obj)
    if t <= budget:
        print(f"[glasshouse] {obj.name}: {t} tris (budget {budget})")
        return obj
    ratio = budget / t * 0.97
    name = obj.name
    obj.name = name + "_pre"
    new = C.decimate(obj, name, ratio)
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.context.view_layer.update()   # common.select_only trips over the stale entry otherwise
    print(f"[glasshouse] {name}: {t} tris OVER budget {budget}: decimated to {C.tri_count(new)}")
    return new


def refine(vals, max_cell):
    """Insert breakpoints so no interval exceeds max_cell."""
    vals = sorted(set(round(v, 5) for v in vals))
    out = [vals[0]]
    for a, b in zip(vals, vals[1:]):
        n = max(1, math.ceil((b - a) / max_cell - 1e-6))
        for k in range(1, n + 1):
            out.append(a + (b - a) * k / n)
    return out


def terrace(b: C.Builder, xs, ys, cell_fn, riser="LimestoneCarved", max_cell=3.0, skirt_x0=0.0):
    """Stepped floor on a rectilinear grid. cell_fn(xc, yc) -> (z, material) or None (no floor).
    Vertical risers are generated wherever neighbouring cells differ in height."""
    xs = refine(xs, max_cell)
    ys = refine(ys, max_cell)
    cells = {}
    for i in range(len(xs) - 1):
        for j in range(len(ys) - 1):
            c = cell_fn((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)
            if c:
                cells[(i, j)] = c
    for (i, j), (z, m) in cells.items():
        face(b, m, [(xs[i], ys[j], z), (xs[i + 1], ys[j], z), (xs[i + 1], ys[j + 1], z), (xs[i], ys[j + 1], z)], (0, 0, 1))
        nb = cells.get((i + 1, j))
        if nb is not None and abs(nb[0] - z) > 1e-6:
            face(b, riser, [(xs[i + 1], ys[j], z), (xs[i + 1], ys[j + 1], z), (xs[i + 1], ys[j + 1], nb[0]), (xs[i + 1], ys[j], nb[0])], (1 if z > nb[0] else -1, 0, 0))
        nb = cells.get((i, j + 1))
        if nb is not None and abs(nb[0] - z) > 1e-6:
            face(b, riser, [(xs[i], ys[j + 1], z), (xs[i + 1], ys[j + 1], z), (xs[i + 1], ys[j + 1], nb[0]), (xs[i], ys[j + 1], nb[0])], (0, 1 if z > nb[0] else -1, 0))
        if skirt_x0 > 0 and i == 0:
            face(b, riser, [(xs[0], ys[j], z), (xs[0], ys[j + 1], z), (xs[0], ys[j + 1], z - skirt_x0), (xs[0], ys[j], z - skirt_x0)], (-1, 0, 0))


class Part:
    """Builders for one shell section at one LOD: p = plain, b = bevelled, g = glass, w = water."""

    def __init__(self, lod: int):
        self.lod = lod
        self.p = C.Builder()
        self.b = C.Builder()
        self.g = C.Builder()
        self.w = C.Builder()


def glass_quad(g: C.Builder, pts, toward, seed=0):
    k = 0.86 + 0.14 * C._h(int(seed * 7.3) & 0xFFFF, int(seed * 3.1) & 0xFFFF, 5, 11)
    face(g, "Glass", pts, toward, None, (k, k * 1.0, k))
