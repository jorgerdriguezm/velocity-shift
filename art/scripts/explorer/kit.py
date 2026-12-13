"""Small procedural-modelling kit for the explorer generator (pure bpy / bmesh / stdlib).

Coordinates are Blender's (Z up).  The character is authored facing +Y with her right hand at
+X, so that the glTF exporter's Y-up conversion (x, y, z) -> (x, z, -y) leaves her facing -Z
with +X still her right, which is what the game expects.
"""
import math

import bmesh
from mathutils import Matrix, Vector

X = Vector((1.0, 0.0, 0.0))
Y = Vector((0.0, 1.0, 0.0))
Z = Vector((0.0, 0.0, 1.0))


# ---------------------------------------------------------------------------------------------
# Colour helpers (vertex colours are stored linear, like glTF COLOR_0)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexlin(h):
    """0xRRGGBB (sRGB) -> linear (r, g, b)."""
    return tuple(srgb_to_linear(((h >> s) & 255) / 255.0) for s in (16, 8, 0))


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def mul(a, k):
    return tuple(a[i] * k for i in range(3))


def clamp(x, lo=0.0, hi=1.0):
    return lo if x < lo else hi if x > hi else x


def smooth(a, b, x):
    """smoothstep that also accepts a > b (falling edge)."""
    if a == b:
        return 0.0 if x < a else 1.0
    t = clamp((x - a) / (b - a))
    return t * t * (3.0 - 2.0 * t)


def lerp(a, b, t):
    return a + (b - a) * t


# ---------------------------------------------------------------------------------------------
# Parts


class Part:
    """One closed shell of the character with per-vertex colour, skin weights and style data."""

    def __init__(self, name, mat, bm, smooth_angle=40.0):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.verts.ensure_lookup_table()
        bm.verts.index_update()
        bm.normal_update()
        self.name = name
        self.mat = mat
        self.verts = [v.co.copy() for v in bm.verts]
        self.normals = [v.normal.copy() for v in bm.verts]
        self.faces = [tuple(v.index for v in f.verts) for f in bm.faces]
        self.smooth_angle = smooth_angle
        n = len(self.verts)
        self.col = [(1.0, 1.0, 1.0)] * n
        self.w = [{} for _ in range(n)]
        # (trim, deepen): how the wardrobe recolours this vertex (cloth only).
        self.style = [(0.0, 0.0)] * n
        self.ao_cast = True     # occludes other parts in the AO bake
        self.ao_recv = 1.0      # strength of received AO
        self.support = True     # counts for the roll support table
        self.lod1 = True        # kept in LOD1
        bm.free()

    # -- fluent per-vertex assignment ---------------------------------------------------------
    def paint(self, fn):
        """fn(co, normal) -> linear rgb, or a constant rgb tuple."""
        if callable(fn):
            self.col = [tuple(fn(v, n)) for v, n in zip(self.verts, self.normals)]
        else:
            self.col = [tuple(fn)] * len(self.verts)
        return self

    def weight(self, fn):
        """fn(co) -> {bone: weight}, or a bone name for a rigid part."""
        if callable(fn):
            self.w = [normalise(fn(v)) for v in self.verts]
        else:
            self.w = [{fn: 1.0} for _ in self.verts]
        return self

    def styled(self, fn):
        if callable(fn):
            self.style = [tuple(fn(v)) for v in self.verts]
        else:
            self.style = [tuple(fn)] * len(self.verts)
        return self

    def opts(self, **kw):
        for k, v in kw.items():
            setattr(self, k, v)
        return self

    def tris(self):
        return sum(len(f) - 2 for f in self.faces)


def normalise(w, limit=4):
    items = sorted(((b, x) for b, x in w.items() if x > 1e-4), key=lambda kv: -kv[1])[:limit]
    s = sum(x for _, x in items) or 1.0
    return {b: x / s for b, x in items}


def blend(x, stops):
    """Piecewise-linear weights along a coordinate.

    stops = [(x0, boneA), (x1, boneB), ...] sorted by x: below x0 all boneA, above the last all
    of the last bone, smooth in between.  Two stops with the same bone make a plateau.
    """
    if x <= stops[0][0]:
        return {stops[0][1]: 1.0}
    for (x0, b0), (x1, b1) in zip(stops, stops[1:]):
        if x <= x1:
            t = smooth(x0, x1, x)
            if b0 == b1:
                return {b0: 1.0}
            return {b0: 1.0 - t, b1: t}
    return {stops[-1][1]: 1.0}


def wmix(a, b, t):
    """Blend two weight dicts."""
    out = {}
    for k, v in a.items():
        out[k] = out.get(k, 0.0) + v * (1.0 - t)
    for k, v in b.items():
        out[k] = out.get(k, 0.0) + v * t
    return out


# ---------------------------------------------------------------------------------------------
# Geometry


def ring(c, rx, ry, n, ax=X, ay=Y, power=2.0, phase=0.0):
    """A closed superellipse loop of n points around c in the (ax, ay) plane."""
    pts = []
    e = 2.0 / power
    for k in range(n):
        t = phase + 2.0 * math.pi * k / n
        ct, st = math.cos(t), math.sin(t)
        x = math.copysign(abs(ct) ** e, ct) * rx
        y = math.copysign(abs(st) ** e, st) * ry
        pts.append(Vector(c) + ax * x + ay * y)
    return pts


def loft(rings, cap0="fan", cap1="fan", closed=True):
    """Skin a list of equal-length loops with quads.  Caps: 'fan' | 'ngon' | 'none'."""
    bm = bmesh.new()
    n = len(rings[0])
    vs = [[bm.verts.new(p) for p in r] for r in rings]
    rng = range(n) if closed else range(n - 1)
    for a, b in zip(vs, vs[1:]):
        for j in rng:
            k = (j + 1) % n
            bm.faces.new((a[j], a[k], b[k], b[j]))
    for cap, loop in ((cap0, vs[0]), (cap1, vs[-1])):
        if cap == "ngon":
            bm.faces.new(loop)
        elif cap == "fan":
            c = Vector((0, 0, 0))
            for v in loop:
                c += v.co
            cv = bm.verts.new(c / n)
            for j in range(n):
                bm.faces.new((loop[j], loop[(j + 1) % n], cv))
    return bm


def grid(rows, closed=False):
    """An open sheet from rows of points (rows run along the first axis)."""
    return loft(rows, "none", "none", closed=closed)


def solidify(bm, thickness):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=thickness)
    return bm


def box(size, bevel=0.0, segments=2, at=(0, 0, 0), rot=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True)
    xform(bm, at, rot)
    return bm


def sphere(radii, u=12, v=8, at=(0, 0, 0), rot=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=1.0)
    if isinstance(radii, (int, float)):
        radii = (radii, radii, radii)
    for vert in bm.verts:
        vert.co.x *= radii[0]
        vert.co.y *= radii[1]
        vert.co.z *= radii[2]
    xform(bm, at, rot)
    return bm


def cyl(r0, r1, depth, n=12, at=(0, 0, 0), rot=None, cap=True):
    """A cone / cylinder along +Z, centred."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=cap, cap_tris=False, segments=n, radius1=r0, radius2=r1, depth=depth)
    xform(bm, at, rot)
    return bm


def xform(bm, at=(0, 0, 0), rot=None, scale=None):
    """rot = (rx, ry, rz) Euler XYZ in radians, applied before the translation."""
    m = Matrix.Translation(Vector(at))
    if rot is not None:
        from mathutils import Euler

        m = m @ Euler(rot, "XYZ").to_matrix().to_4x4()
    if scale is not None:
        m = m @ Matrix.Diagonal((*scale, 1.0))
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts[:])
    return bm


def join(*bms):
    """Merge several bmeshes into the first (shells stay separate)."""
    out = bms[0]
    for other in bms[1:]:
        other.verts.index_update()
        new = [out.verts.new(v.co) for v in other.verts]
        for f in other.faces:
            out.faces.new([new[v.index] for v in f.verts])
        other.free()
    return out


def mirror_x(bm):
    """Return a mirrored copy of bm across X = 0 (faces flipped back to face outward)."""
    out = bmesh.new()
    bm.verts.index_update()
    new = [out.verts.new((-v.co.x, v.co.y, v.co.z)) for v in bm.verts]
    for f in bm.faces:
        out.faces.new([new[v.index] for v in reversed(f.verts)])
    return out


def subdivide(bm, cuts=1, smooth_amount=0.0):
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True, smooth=smooth_amount)
    return bm


def spherify(bm, centre, amount):
    """Pull vertices toward a sphere around centre (keeps the average radius)."""
    c = Vector(centre)
    r = sum((v.co - c).length for v in bm.verts) / max(1, len(bm.verts))
    for v in bm.verts:
        d = v.co - c
        if d.length > 1e-6:
            v.co = c + d.lerp(d.normalized() * r, amount)
    return bm
