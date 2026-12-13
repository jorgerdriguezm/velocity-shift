"""The glasshouse: landmark conservatory for the Sunwater run -> public/models/glasshouse.glb

blender --background --factory-startup --python-exit-code 1 --python art/scripts/sunwater/glasshouse.py
    [-- --fast] [--dev out.blend] [--only shells|props] [--stats]

Building frame: origin = centre of the gate threshold at floor level; +Y down-track, +X runner's
right, +Z up. Geometry lives in the helper modules (glasshouse_kit / _nave / _rotunda / _wings /
_court / _props); this file assembles nodes, paints age and wetness, bakes occlusion, enforces the
triangle budgets, exports, and writes the manifest.

--fast  skips paint + AO (massing iteration).   --dev  saves the .blend elsewhere and does not export.
"""
from __future__ import annotations

import math
import sys
import time
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunwater import common as C  # noqa: E402
from sunwater import glasshouse_kit as K  # noqa: E402
from sunwater import glasshouse_nave as N  # noqa: E402
from sunwater import glasshouse_rotunda as R  # noqa: E402
from sunwater import glasshouse_wings as W  # noqa: E402
from sunwater import glasshouse_court as Q  # noqa: E402
from sunwater import glasshouse_props as PR  # noqa: E402

V = Vector

BUDGET = {
    "Shell_Nave": (90000, 22000),
    "Shell_Rotunda": (90000, 22000),
    "Shell_WingL": (30000, 8000),
    "Shell_WingR": (30000, 8000),
    "Shell_Cistern": (40000, 10000),
    "PorticoColumn": (9000, 2500),
    "CradleTree": (45000, 12000),
    "GalleryWheel": (18000, 5000),
    "GalleryWheelFrame": (8000, 2000),
    "PetalRing": (4000, 4000),
    "PipeRun": (600, 150),
}
GLASS_BUDGET = 6000
FAR_BUDGET = 14000
GLASS_FAR_BUDGET = 2000
SHADOW_BUDGET = {"Shell_Nave": 3000, "Shell_Rotunda": 3000, "PorticoColumn": 1000, "CradleTree": 1000, "GalleryWheel": 1000}

SHELLS = {
    "Nave": N.build_nave,
    "Rotunda": R.build_rotunda,
    "WingL": lambda lod: W.build_wing(lod, -1),
    "WingR": lambda lod: W.build_wing(lod, 1),
    "Cistern": Q.build_cistern,
}

STONE = {"Limestone", "LimestoneCarved", "LimestoneDark", "Paving", "Rock"}
TILE = {"TileTurquoise", "TileDeep", "TileCream"}
FOLIAGE = {"FoliageJade", "FoliageLight", "Moss"}
SKIP_PAINT = {"Glass", "Water", "WaterFall", "Glow"}
MOSS_C = (0.56, 0.66, 0.42)
TARNISH = (0.62, 0.8, 0.68)


# ----------------------------------------------------------------------------------------------------
# Age and wetness


def water_distance(x, y):
    """Plan distance (m) to the nearest water in the building frame."""
    ax = abs(x)
    d = 99.0
    if 10.0 < y < 197.0:
        d = min(d, max(0.0, abs(ax - 5.1) - 0.5))
    if -5.0 < y < 12.0:
        d = min(d, max(0.0, abs(ax - 11.0) - 0.5))
    r = math.hypot(x, y - R.CY)
    d = min(d, max(0.0, r - R.POOL_RIM))
    dx = max(0.0, ax - Q.B_HW)
    dy = max(0.0, Q.B_Y0 - y, y - Q.B_Y1)
    d = min(d, math.hypot(dx, dy))
    d = min(d, max(0.0, math.hypot(x - N.WHEEL[0], y - N.WHEEL[1]) - 2.5))
    return d


def spout_streak(x, y, z):
    """Wet streak under each cistern spout (inside face of the rim wall)."""
    if abs(abs(x) - Q.B_HW) > 0.6 or z > 1.3:
        return 0.0
    s = 0.0
    for sy in Q.SPOUTS:
        s = max(s, 1.0 - abs(y - sy) / 0.9)
    return max(0.0, s)


def make_paint(local_to_building: Matrix | None = None, floor_z: float = 0.0, wet: bool = True, seed: int = 3):
    """fn(co, n, material) -> rgb multiplier, all <= 1 (the stored colour stays inside 0..1).
    Broad and low-frequency: damp feet, green near water, stains running down from copings, weathered
    metal low down, foliage shaded from below."""
    sm = C.smoothstep

    def fn(co, n, m):
        if m in SKIP_PAINT:
            return (1, 1, 1)
        p = local_to_building @ co if local_to_building is not None else co
        x, y, z = p.x, p.y, p.z - floor_z
        nn = C.fbm(x * 0.07, y * 0.07, z * 0.06, 3, seed) * 0.5 + 0.5
        if m in STONE:
            vert = abs(n.z) < 0.5
            k = (0.9 + 0.1 * nn) * (0.93 + 0.07 * sm(3.0, 24.0, z))
            c = [k, k * 0.995, k * 0.985]
            wd = water_distance(x, y) if wet else 99.0
            wetk = (1 - sm(0.2, 2.2, wd)) * (1 - sm(0.3, 1.8, z))
            if vert:
                foot = 1 - sm(0.0, 1.2, z)
                k2 = 1 - 0.2 * foot * (0.55 + 0.45 * nn)
                # stains running down the face: fine across, very long down
                u = x * 0.7 + y * 0.7
                st = C.fbm(u * 0.33, z * 0.035, 1.7, 2, seed + 9) * 0.5 + 0.5
                st = sm(0.52, 0.8, st) * (0.35 + 0.65 * sm(1.0, 9.0, z))
                k2 *= 1 - 0.2 * st
                c = [c[0] * k2, c[1] * k2, c[2] * k2 * (1 - 0.04 * st)]
            else:
                st = 0.0
            sp = spout_streak(x, y, z) if wet else 0.0
            g = max(wetk * (0.35 + 0.65 * nn), sp * 0.9)
            # moss: near water, on low ledges, in broad patches low down
            ledge = sm(0.3, 0.9, n.z) * (1 - sm(0.2, 3.0, z)) * sm(0.55, 0.8, nn) * (0.0 if m == "Paving" else 1.0)
            g = max(g, ledge * 0.55)
            if g > 0:
                dk = 1 - 0.22 * g
                c = [C.lerp(c[0], MOSS_C[0] * 0.95, g * 0.55) * dk, C.lerp(c[1], MOSS_C[1], g * 0.55) * dk, C.lerp(c[2], MOSS_C[2] * 0.95, g * 0.55) * dk]
            return tuple(min(1.0, v) for v in c)
        if m in TILE:
            k = 0.86 + 0.14 * nn
            wd = water_distance(x, y) if wet else 99.0
            lowk = (1 - sm(0.0, 1.0, z)) * 0.14 + (1 - sm(0.2, 2.0, wd)) * (1 - sm(0.2, 1.4, z)) * 0.12
            k *= 1 - lowk
            return (k * 0.98, k, k)
        if m == "Brass":
            k = 0.82 + 0.18 * sm(0.25, 0.8, nn)
            wd = water_distance(x, y) if wet else 99.0
            t = max((1 - sm(0.5, 3.0, wd)) * (1 - sm(0.5, 3.0, z)), (1 - sm(0.0, 2.2, z)) * 0.5) * (0.5 + 0.5 * nn)
            # rain-washed tops stay bright, sheltered undersides go brown
            k *= 0.9 + 0.1 * sm(-0.6, 0.5, n.z)
            return (k * C.lerp(1.0, TARNISH[0], t), k * C.lerp(1.0, TARNISH[1], t), k * C.lerp(1.0, TARNISH[2], t))
        if m == "Copper":
            t = sm(0.42, 0.78, nn) * (0.45 + 0.55 * sm(-0.2, 0.7, n.z))
            k = 0.88 + 0.12 * nn
            return (k * C.lerp(1.0, 0.66, t), k * C.lerp(1.0, 0.9, t), k * C.lerp(1.0, 0.84, t))
        if m == "CopperPatina":
            k = 0.8 + 0.2 * nn
            return (k * 0.96, k, k * 0.97)
        if m in FOLIAGE:
            sh = 0.56 + 0.44 * sm(-0.7, 0.75, n.z)
            n2 = C.noise3(x * 0.21 + 7.1, y * 0.21, z * 0.21, seed + 4)
            return (sh * (0.86 + 0.14 * n2), sh * (0.92 + 0.08 * nn), sh * (0.82 + 0.18 * (1 - n2)))
        if m == "LeafCard":
            n2 = C.noise3(x * 0.45, y * 0.45, z * 0.45, seed + 5) * 0.5 + 0.5
            sh = 0.7 + 0.3 * sm(-0.8, 0.6, n.z)
            k = sh * (0.8 + 0.2 * n2)
            return (k * (0.9 + 0.1 * nn), k, k * (0.84 + 0.16 * n2))
        if m == "Bark":
            k = (0.74 + 0.26 * nn) * (0.82 + 0.18 * sm(-0.5, 0.6, n.z))
            g = sm(0.6, 0.85, nn) * sm(0.0, 0.7, n.z) * 0.5
            return (C.lerp(k, k * 0.8, g), C.lerp(k, k * 1.0, g), C.lerp(k, k * 0.7, g))
        if m == "CoralFabric":
            k = 0.86 + 0.14 * nn
            return (k, k * (0.94 + 0.06 * nn), k * (0.9 + 0.1 * nn))
        if m == "Iron":
            k = 0.85 + 0.15 * nn
            return (k, k, k)
        k = 0.9 + 0.1 * nn
        return (k, k, k)

    return fn


def paint(obj, fn):
    """Same contract as common.paint (multiply `Col` by fn(world_pos, world_normal, material)), but reads
    and writes the mesh in bulk. common.paint reads `me.corner_normals[li]` while writing colours one
    corner at a time; on Blender 5.3 every write invalidates the normals, so on a 90k-triangle shell it
    recomputes them for each corner and never finishes."""
    import numpy as np

    me = obj.data
    col = me.color_attributes.get("Col") or me.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
    nl = len(me.loops)
    nrm = np.empty(nl * 3, dtype=np.float32)
    me.corner_normals.foreach_get("vector", nrm)
    vidx = np.empty(nl, dtype=np.int32)
    me.loops.foreach_get("vertex_index", vidx)
    co = np.empty(len(me.vertices) * 3, dtype=np.float32)
    me.vertices.foreach_get("co", co)
    cols = np.empty(nl * 4, dtype=np.float32)
    col.data.foreach_get("color", cols)
    npoly = len(me.polygons)
    ls = np.empty(npoly, dtype=np.int32)
    lt = np.empty(npoly, dtype=np.int32)
    mi = np.empty(npoly, dtype=np.int32)
    me.polygons.foreach_get("loop_start", ls)
    me.polygons.foreach_get("loop_total", lt)
    me.polygons.foreach_get("material_index", mi)
    names = [s.material.name if s.material else "" for s in obj.material_slots]
    mw = obj.matrix_world
    ident = mw == Matrix.Identity(4)
    nm3 = mw.to_3x3()
    cache = {}
    co = co.reshape(-1, 3).tolist()
    nrm = nrm.reshape(-1, 3).tolist()
    vidx = vidx.tolist()
    out = cols.reshape(-1, 4)
    for pi in range(npoly):
        mname = names[mi[pi]] if names else ""
        if mname in SKIP_PAINT:
            continue
        for li in range(ls[pi], ls[pi] + lt[pi]):
            vi = vidx[li]
            n = nrm[li]
            key = (vi, mname, round(n[0] * 3), round(n[1] * 3), round(n[2] * 3))
            c = cache.get(key)
            if c is None:
                p = Vector(co[vi])
                nv = Vector(n)
                if not ident:
                    p = mw @ p
                    nv = (nm3 @ nv).normalized()
                c = cache[key] = fn(p, nv, mname)
            o = out[li]
            o[0] *= c[0]
            o[1] *= c[1]
            o[2] *= c[2]
    col.data.foreach_set("color", out.reshape(-1))
    me.update()


# ----------------------------------------------------------------------------------------------------
# helpers


def mat_stats(obj):
    names = [s.material.name if s.material else "?" for s in obj.material_slots]
    out = {}
    for p in obj.data.polygons:
        nm = names[p.material_index] if names else "?"
        out[nm] = out.get(nm, 0) + len(p.vertices) - 2
    return ", ".join(f"{k}:{v}" for k, v in sorted(out.items(), key=lambda kv: -kv[1]))


def flat_build(b: C.Builder, name: str):
    return b.build(name, smooth_angle=None) if b.f else None


def soften(obj, mats=frozenset({"FoliageJade", "FoliageLight", "Moss", "Bark"})):
    """Foliage and bark shade fully smooth (the angle-based sharp edges would facet the lumpy masses)."""
    import bmesh

    idx = {i for i, s in enumerate(obj.material_slots) if s.material and s.material.name in mats}
    if not idx:
        return
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for e in bm.edges:
        if e.link_faces and all(f.material_index in idx for f in e.link_faces):
            e.smooth = True
    for f in bm.faces:
        if f.material_index in idx:
            f.smooth = True
    bm.to_mesh(obj.data)
    bm.free()


def node(name, plain=None, bevelled=None, flat=None, bevel=0.05, smooth=38.0):
    o = K.build_parts(name, plain, bevelled, bevel=bevel, smooth=smooth, flat=flat)
    soften(o)
    return o


def args():
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {}
    i = 0
    while i < len(a):
        k = a[i].lstrip("-")
        if i + 1 < len(a) and not a[i + 1].startswith("--"):
            out[k] = a[i + 1]
            i += 2
        else:
            out[k] = True
            i += 1
    return out


def far_tree(b: C.Builder):
    """The cradle tree as a dark mass for the far mesh (building frame)."""
    limbs, clusters = PR.tree_skeleton()
    o = V((0, R.CY, 0))
    for (c, r) in clusters[::2]:
        K.blob(b, "FoliageJade", c + o, (r * 1.25, r * 1.25, r * 0.75), 7, 1, 0.2, 0.9, tint=(0.6, 0.62, 0.6))
    K.limb(b, "Bark", [o + V((0, 0, 13)), o + V((0, 0, 23))], 2.0, 1.4, sides=5, caps=False)
    K.blob(b, "Moss", o + V((0, 0, 11.6)), (5.6, 5.6, 2.6), 3, 1, 0.1, 1.0, tint=(0.55, 0.55, 0.5))
    for i in range(4):
        a = math.radians(22.5 + 90 * i)
        K.sweep(b, "Brass", [o + V((3 * math.cos(a), 3 * math.sin(a), 44)), o + V((6.2 * math.cos(a), 6.2 * math.sin(a), 13.4))], 0.3, 0.3, side=K.Z.cross(V((math.cos(a), math.sin(a), 0))), tri=True, caps=False)


# ----------------------------------------------------------------------------------------------------


def build():
    a = args()
    fast = bool(a.get("fast"))
    only = a.get("only")
    stats = bool(a.get("stats"))
    t0 = time.time()
    C.reset_scene()
    export = []
    report = {}

    def keep(o, budget=None):
        if o is None:
            return None
        t = K.tris(o)
        report[o.name] = (t, budget)
        flag = "" if budget is None or t <= budget else "   <-- OVER"
        print(f"[glasshouse] {o.name:28s} {t:7d} tris" + (f" / {budget}" if budget else "") + flag)
        if stats:
            print("             ", mat_stats(o))
        export.append(o)
        return o

    shell0, shell1 = [], []
    if only in (None, "shells"):
        far_p, far_g = C.Builder(), C.Builder()
        for name, fn in SHELLS.items():
            for lod in (0, 1, 2):
                P = fn(lod)
                if lod == 2:
                    K.merge(far_p, P.p)
                    K.merge(far_p, P.b)
                    K.merge(far_g, P.g)
                    continue
                o = node(f"Shell_{name}_LOD{lod}", P.p, P.b, bevel=0.05 if lod == 0 else 0.0)
                o = K.enforce_budget(o, BUDGET[f"Shell_{name}"][lod])
                (shell0 if lod == 0 else shell1).append(o)
                keep(o, BUDGET[f"Shell_{name}"][lod])
                if lod == 0:
                    if P.g.f:
                        g = P.g.build(f"Glass_{name}_LOD0", smooth_angle=None)
                        C.box_uv(g)
                        keep(g, GLASS_BUDGET)
                    if P.w.f:
                        w = P.w.build(f"Water_{name}", smooth_angle=None)
                        C.box_uv(w)
                        keep(w)
        far_tree(far_p)
        far = far_p.build("Shell_FAR", smooth_angle=50.0)
        C.box_uv(far)
        far = K.enforce_budget(far, FAR_BUDGET)
        keep(far, FAR_BUDGET)
        gf = far_g.build("Glass_FAR", smooth_angle=None)
        C.box_uv(gf)
        keep(gf, GLASS_FAR_BUDGET)
        for nm, fn in (("Shell_Nave", N.build_nave_shadow), ("Shell_Rotunda", R.build_rotunda_shadow)):
            s = fn().build(nm + "_SHADOW", smooth_angle=None)
            keep(s, SHADOW_BUDGET[nm])
        if not fast:
            t1 = time.time()
            fn = make_paint()
            for o in shell0 + shell1 + [far]:
                paint(o, fn)
            print(f"[glasshouse] shells painted in {time.time() - t1:.0f}s")
            C.bake_ao(shell0, shell0, samples=28, distance=6.0, strength=0.85, floor=0.3)
            C.bake_ao(shell1, shell0, samples=20, distance=6.0, strength=0.85, floor=0.3)
            C.bake_ao([far], [far], samples=12, distance=12.0, strength=0.8, floor=0.35)

    if only in (None, "props"):
        props = []

        def prop(base, lod_builders, floor_z=None, shadow=None, ao_dist=2.5, wet=False, bevel=0.04, paint_floor=None):
            made = []
            for lod, bs in lod_builders.items():
                plain, bev, flat = bs
                o = node(f"{base}_LOD{lod}", plain, bev, flat, bevel=bevel if lod == 0 else 0.0)
                if base in BUDGET:
                    o = K.enforce_budget(o, BUDGET[base][lod])
                keep(o, BUDGET[base][lod] if base in BUDGET else None)
                made.append(o)
            if shadow is not None:
                s = shadow.build(f"{base}_SHADOW", smooth_angle=None)
                keep(s, SHADOW_BUDGET.get(base, 1000))
            if not fast:
                fn = make_paint(None, paint_floor if paint_floor is not None else (floor_z or 0.0), wet=wet, seed=11)
                for o in made:
                    paint(o, fn)
                C.bake_ao(made[:1], made[:1], samples=28, distance=ao_dist, strength=0.85, floor=0.3, ground_z=floor_z)
                if len(made) > 1:
                    C.bake_ao(made[1:], made[:1], samples=20, distance=ao_dist, strength=0.85, floor=0.3, ground_z=floor_z)
            props.extend(made)
            return made

        # portico column (glass leaves stay in the column mesh: material Glass)
        cols = {}
        for lod in (0, 1):
            p, b, g = PR.portico_column(lod)
            cols[lod] = (p, b, g)
        prop("PorticoColumn", cols, floor_z=0.0, shadow=PR.portico_column(3)[0], ao_dist=3.0)
        # cradle tree
        tr = {}
        for lod in (0, 1):
            p, b, w = PR.cradle_tree(lod)
            tr[lod] = (p, b, w)
        prop("CradleTree", tr, floor_z=None, shadow=PR.cradle_tree(3)[0], ao_dist=4.0)
        # wheel + frame
        prop("GalleryWheel", {lod: (PR.gallery_wheel(lod)[0], PR.gallery_wheel(lod)[1], None) for lod in (0, 1)}, shadow=PR.gallery_wheel(3)[0], ao_dist=2.0, paint_floor=-50.0)
        fr = {}
        for lod in (0, 1):
            p, b, w = PR.wheel_frame(lod)
            fr[lod] = (p, b, w)
        prop("GalleryWheelFrame", fr, floor_z=PR.FLOOR, ao_dist=2.5)
        # petal ring and petals
        prop("PetalRing", {lod: (PR.petal_ring(lod)[0], PR.petal_ring(lod)[1], None) for lod in (0, 1)}, ao_dist=1.5, paint_floor=-50.0)
        pm = PR.petal().build("Petal_00_LOD0", smooth_angle=40.0)
        C.box_uv(pm)
        if not fast:
            paint(pm, make_paint(None, -20.0, wet=False, seed=13))
            C.bake_ao([pm], [pm], samples=16, distance=1.2, strength=0.8, floor=0.35)
        for k in range(PR.PETAL_N):
            o = pm if k == 0 else bpy.data.objects.new(f"Petal_{k:02d}_LOD0", pm.data)
            if k:
                bpy.context.scene.collection.objects.link(o)
            o.matrix_world = PR.petal_matrix(k)
            keep(o, 700)
        # pipes
        prop("PipeRun", {lod: (PR.pipe_run(lod)[0], PR.pipe_run(lod)[1], None) for lod in (0, 1)}, floor_z=0.0, ao_dist=1.0, bevel=0.02)
        el = PR.pipe_elbow()
        prop("PipeElbow", {0: (el[0], el[1], None)}, floor_z=0.0, ao_dist=1.0, bevel=0.02)
        ps = PR.pulse_source().build("PulseSource_LOD0", smooth_angle=30.0)
        C.box_uv(ps)
        if not fast:
            paint(ps, make_paint(None, -20.0, wet=False, seed=17))
        keep(ps)

    bpy.context.view_layer.update()
    over = [f"{n} {t}/{b}" for n, (t, b) in report.items() if b and t > b]
    print(f"[glasshouse] built {len(export)} nodes in {time.time() - t0:.0f}s; over budget: {over or 'none'}")
    if a.get("dev"):
        bpy.ops.wm.save_as_mainfile(filepath=str(a["dev"]))
        return
    C.save_blend("glasshouse")
    path = C.export_glb("glasshouse", export)
    C.write_manifest("glasshouse", path, "art/scripts/sunwater/glasshouse.py", notes=NOTES, extra=manifest_extra())


NOTES = (
    "Landmark glasshouse. Building frame: origin = centre of gate threshold at floor; Blender +Y down-track "
    "(glTF -Z), +X runner's right, +Z up. Shell_*, Glass_*, Water_*, *_FAR and Shell_*_SHADOW nodes are in "
    "the building frame; set pieces have their own origins (see placements)."
)


def manifest_extra():
    return {
        "frame": "building frame, Blender axes: +Y down-track, +X runner's right, +Z up (glTF: x, z, -y)",
        "placements": {
            "PorticoColumn": "origin base centre; 6 instances at x=+-7.5; rotate each about vertical by a different yaw (limbs are irregular on purpose)",
            "CradleTree": [0, 156, 0],
            "GalleryWheel": {"hub": [12.5, 104, 7.6], "axis": "Blender +Y (glTF -Z)", "spin": "the trough delivers at the top, 3.3 m to the path side of the hub (x < hub): the path-side rim should travel downward"},
            "GalleryWheelFrame": {"origin": [12.5, 104, 7.6], "floor": -7.6},
            "PetalRing": {"origin": "ring centre, 10.5 m above the deck between portico columns", "brackets": "reach x=+-7.5, y=+-1.5 in ring frame"},
        },
        "petals": {
            "nodes": [f"Petal_{k:02d}_LOD0" for k in range(PR.PETAL_N)],
            "transforms": "node translation/rotation are in the PetalRing frame (parent them to whatever places PetalRing)",
            "origin": "on the hinge, on the ring centre-line radius 5",
            "localAxes": "+X = hinge axis (ring tangent, counter-clockwise seen from above); Blender local +Y = toward the ring axis, +Z = up (glTF local: +X hinge, +Y up, -Z toward axis)",
            "closedPose": "as modelled: hanging inward-down, bud tip 3.5 m below the ring on its axis",
            "open": {
                "axis": "local +X",
                "sign": "negative",
                "angleDeg": PETAL_OPEN_DEG,
                "note": "rotateX(angle) on the node's own frame, same sign in three.js as in Blender. The closed petal's chord points inward 35 deg below horizontal, so the tip swings down, then out: -115 deg leaves the petals splayed outward about 30 deg BELOW horizontal, -145 is flat, -155 (recommended) is an open flower about 10 deg above horizontal with the enamel facing up. Positive angles drive the petals through each other. Both -115 and -155 were posed and rendered (shots/sunwater/art/glasshouse/petal_*_open115.png, *_open155.png).",
            },
            "azimuthsDeg": [22.5 + 45 * k for k in range(PR.PETAL_N)],
        },
        "water": {"cisternSurfaceZ": Q.WATER_Z, "rotundaPoolZ": R.POOL_Z, "rillFloorZ": N.RILL_Z},
        "deviations": DEVIATIONS,
    }


PETAL_OPEN_DEG = -155.0

DEVIATIONS = [
    "Water arches in the gate are centred at x=+-11.0 (not ~+-8): a >=14 m great arch leaves no room at 8. The rills enter there, run along x 10.5..11.5 to Y 10.4, turn across (Y 10.4..11.4) and join the gallery channels at x 4.6..5.6.",
    "Great arch clear opening 14.3 m wide x 17.0 m high. Facade gable top ~26.5 m, finial ~29.6 m.",
    "Nave-to-rotunda portal is 21.2 m clear (not the full 24 m gallery width) because the drum's jamb piers frame it; crown 20.4. Wing portals 19.6 m clear, crown 18.4.",
    "A copper-roofed wheelhouse dormer was added on the runner's right at Y 97.1..106.9, out to x=20.8, because the wheel (hub x=12.5, r=7) straddles the gallery wall.",
    "Four corner towers (~27 m) at (+-33, 156+-33) carry the flying ribs between wings, nave and drum.",
    "Rosette centre uses the Blossom material (no coral tile in the palette; CoralFabric left for cloth).",
    "Water_Cistern spans the full basin width including |x|<3.6 (surface z=-0.9).",
]


if __name__ == "__main__":
    build()
