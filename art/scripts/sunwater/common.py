"""Shared asset-studio library for the Sunwater Crossing (Blender 5.x, background mode).

Conventions every generator follows
-----------------------------------
* Units are metres. Author in Blender's Z-up space with
      +Y = down-track (the way the runner runs),  +X = the runner's right,  +Z = up.
  The glTF exporter converts to +Y up, and Blender +Y becomes glTF −Z, which is "ahead" in the game.
* One object per exported node. Node names are the contract with the game (see each asset's spec):
  `Thing_LOD0`, `Thing_LOD1`, `Thing_LOD2`, `Thing_SHADOW` (cheap shadow caster). The object's origin
  is its pivot: put it where the game will place / rotate the piece.
* Materials come ONLY from `PALETTE` (by name). The game maps those names to its own shaders, so a
  made-up material name renders as an error-magenta fallback. Colour variation (age, damp, moss,
  sun-bleach) goes into the `Col` colour attribute, which also carries the baked ambient occlusion.
* UVs are world-scale: 1 UV unit = 1 metre (`box_uv`), except strips that flow (water, pipes), where
  V runs along the flow in metres and U across 0..1 (`strip` does this).
* Nothing here downloads anything. Everything is generated; licence = original work.
"""
from __future__ import annotations

import json
import math
import os
import random
import struct
import time
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[3]
ART = ROOT / "art"
GENERATED = ART / "generated"
MASTERS = ART / "masters"
MODELS = ROOT / "public" / "models"
TEXTURES = ROOT / "public" / "textures"
MANIFEST_DIR = MODELS / "manifest.d"
LICENCE = "Original work generated for Velocity Shift by the scripts in art/scripts; no third-party assets."

# ------------------------------------------------------------------------------------------------
# Palette: the single design language. name -> (sRGB hex, roughness, metallic, note)
#   branching ribs · glazed turquoise tiles · burnished copper · pale limestone · shaded jade
#   foliage · coral fabric · warm sunlight

PALETTE = {
    # stone
    "Limestone": ("E9DCC0", 0.90, 0.0, "pale ashlar; the game draws mortar courses on vertical faces"),
    "LimestoneCarved": ("F1E6CE", 0.82, 0.0, "dressed trim, mouldings, capitals: no courses"),
    "LimestoneDark": ("B9A482", 0.93, 0.0, "plinths, foundations, shadowed reveals"),
    "Rock": ("A89878", 0.96, 0.0, "living rock the masonry grows out of"),
    "Paving": ("DCCBA6", 0.88, 0.0, "floors"),
    # glazed tile
    "TileTurquoise": ("2FB5A6", 0.22, 0.0, "glazed turquoise tile"),
    "TileDeep": ("14746F", 0.26, 0.0, "deep lagoon glaze, bands and inlays"),
    "TileCream": ("F2E7C9", 0.30, 0.0, "cream glaze between turquoise"),
    # metal
    "Copper": ("C8774A", 0.34, 1.0, "burnished copper"),
    "CopperPatina": ("5FA892", 0.70, 0.25, "verdigris where water runs"),
    "Brass": ("E0A94A", 0.28, 1.0, "sun brass: ribs, petals, fittings"),
    "Iron": ("2E4A4C", 0.55, 0.6, "deep bronze-green ironwork"),
    # plants
    "FoliageJade": ("2F6B45", 0.85, 0.0, "shaded jade leaf mass"),
    "FoliageLight": ("7FA850", 0.85, 0.0, "sunlit new growth"),
    "LeafCard": ("FFFFFF", 0.80, 0.0, "alpha-tested painted leaf clusters (leafcards.png atlas)"),
    "Bark": ("6B4A34", 0.95, 0.0, "trunks, roots"),
    "Moss": ("6E8A45", 0.95, 0.0, "moss and lichen"),
    "Blossom": ("F27A63", 0.80, 0.0, "coral flowers"),
    # cloth
    "CoralFabric": ("E8604C", 0.82, 0.0, "banners, awnings"),
    # glass
    "Glass": ("CFEDE6", 0.06, 0.0, "glazing: transparent, warm sky reflection"),
    # water (the game animates these; UV.v must run along the flow, in metres)
    "Water": ("3FAE9F", 0.10, 0.0, "channel / pool surface"),
    "WaterFall": ("BFEDE4", 0.20, 0.0, "falling sheets and spouts"),
    # light
    "Glow": ("FFE7A8", 0.50, 0.0, "self-lit: lamps, the relic pulse inside pipes (UV.v along the pipe, metres)"),
}


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h: str) -> tuple[float, float, float]:
    """sRGB hex -> linear RGB."""
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i : i + 2], 16) / 255) for i in (0, 2, 4))


def lerp(a, b, t):
    return a + (b - a) * t


def mix(c0, c1, t):
    return tuple(lerp(a, b, t) for a, b in zip(c0, c1))


def clamp01(v):
    return 0.0 if v < 0 else 1.0 if v > 1 else v


def smoothstep(a, b, v):
    t = clamp01((v - a) / (b - a)) if a != b else float(v >= a)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------------------------------------
# Deterministic noise (value noise + fbm), so colour ageing and displacement repeat exactly.


def _h(ix: int, iy: int, iz: int, seed: int = 0) -> float:
    n = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 362437) & 0xFFFFFFFF
    n = (n ^ (n >> 13)) * 1274126177 & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def noise3(x: float, y: float, z: float, seed: int = 0) -> float:
    """Smooth value noise in 0..1."""
    ix, iy, iz = math.floor(x), math.floor(y), math.floor(z)
    fx, fy, fz = x - ix, y - iy, z - iz
    fx, fy, fz = (f * f * (3 - 2 * f) for f in (fx, fy, fz))
    v = 0.0
    for dz in (0, 1):
        for dy in (0, 1):
            for dx in (0, 1):
                w = (fx if dx else 1 - fx) * (fy if dy else 1 - fy) * (fz if dz else 1 - fz)
                v += w * _h(ix + dx, iy + dy, iz + dz, seed)
    return v


def fbm(x: float, y: float, z: float, octaves: int = 3, seed: int = 0) -> float:
    """Fractal noise, roughly −1..1."""
    a, f, s, n = 0.5, 1.0, 0.0, 0.0
    for o in range(octaves):
        s += a * (noise3(x * f, y * f, z * f, seed + o * 17) * 2 - 1)
        n += a
        a *= 0.5
        f *= 2.03
    return s / n


# ------------------------------------------------------------------------------------------------
# Scene / materials


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1.0


_mats: dict[str, bpy.types.Material] = {}


def mat(name: str) -> bpy.types.Material:
    """Palette material. The preview shader multiplies base colour by the `Col` attribute, like the game."""
    if name not in PALETTE:
        raise KeyError(f"'{name}' is not in PALETTE: add it to common.py (and tell the lead) rather than inventing materials")
    m = bpy.data.materials.get(name)
    if m:
        return m
    hexcol, rough, metal, _ = PALETTE[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    r, g, b = hex_rgb(hexcol)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    mul = nt.nodes.new("ShaderNodeMixRGB")
    mul.blend_type = "MULTIPLY"
    mul.inputs[0].default_value = 1.0
    mul.inputs[1].default_value = (r, g, b, 1)
    nt.links.new(attr.outputs["Color"], mul.inputs[2])
    nt.links.new(mul.outputs["Color"], bsdf.inputs["Base Color"])
    if name == "Glass":
        bsdf.inputs["Alpha"].default_value = 0.3
        try:
            m.surface_render_method = "BLENDED"
        except Exception:
            pass
    if name == "Glow":
        try:
            bsdf.inputs["Emission Color"].default_value = (r, g, b, 1)
            bsdf.inputs["Emission Strength"].default_value = 2.0
        except Exception:
            pass
    m.diffuse_color = (r, g, b, 1)
    m.use_backface_culling = name not in ("LeafCard", "Water", "WaterFall", "CoralFabric", "Glass")
    _mats[name] = m
    return m


# ------------------------------------------------------------------------------------------------
# Mesh building


class Builder:
    """Accumulates polygons per palette material, then makes ONE object (one primitive per material).

    All coordinates are Blender space (+Y down-track, +X right, +Z up). Faces are wound counter-
    clockwise seen from outside. Helpers cover the shapes this kit keeps needing; for anything else
    use `add(verts, faces)` or build with bmesh / modifiers and `absorb(obj)`.
    """

    def __init__(self) -> None:
        self.v: list[tuple[float, float, float]] = []
        self.f: list[tuple[int, ...]] = []
        self.fm: list[str] = []
        self.uv: dict[int, list[tuple[float, float]]] = {}
        self.col: dict[int, tuple[float, float, float]] = {}

    # --- raw
    def add(self, material: str, verts, faces, xf: Matrix | None = None, uvs=None, tint=None) -> None:
        base = len(self.v)
        if xf is not None:
            verts = [tuple(xf @ Vector(p)) for p in verts]
        self.v.extend(tuple(p) for p in verts)
        for i, face in enumerate(faces):
            self.f.append(tuple(base + k for k in face))
            self.fm.append(material)
            if uvs is not None:
                self.uv[len(self.f) - 1] = uvs[i]
            if tint is not None:
                self.col[len(self.f) - 1] = tint

    def absorb(self, obj: bpy.types.Object, material: str | None = None, remove: bool = True) -> None:
        """Take an existing mesh object (modifiers applied) into the builder."""
        dg = bpy.context.evaluated_depsgraph_get()
        ev = obj.evaluated_get(dg)
        me = ev.to_mesh()
        mw = obj.matrix_world
        names = [s.material.name if s.material else None for s in obj.material_slots]
        verts = [tuple(mw @ v.co) for v in me.vertices]
        base = len(self.v)
        self.v.extend(verts)
        for p in me.polygons:
            self.f.append(tuple(base + i for i in p.vertices))
            self.fm.append(material or (names[p.material_index] if names else None) or "Limestone")
        ev.to_mesh_clear()
        if remove:
            bpy.data.objects.remove(obj, do_unlink=True)

    # --- primitives
    def box(self, material: str, centre, size, rot_z: float = 0.0, xf: Matrix | None = None, taper: float = 1.0) -> None:
        """Axis box; `taper` scales the top face (1 = straight sides)."""
        cx, cy, cz = centre
        hx, hy, hz = size[0] / 2, size[1] / 2, size[2] / 2
        t = taper
        pts = [(-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz), (-hx * t, -hy * t, hz), (hx * t, -hy * t, hz), (hx * t, hy * t, hz), (-hx * t, hy * t, hz)]
        m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, "Z")
        if xf is not None:
            m = xf @ m
        self.add(material, pts, [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], m)

    def prism(self, material: str, profile, a, b, xf: Matrix | None = None, cap: bool = True) -> None:
        """Extrude a closed 2D profile [(u, v)] (counter-clockwise) from point a to point b.
        The profile's u axis is horizontal-perpendicular to a→b, v is 'up' (world Z projected)."""
        a, b = Vector(a), Vector(b)
        w = (b - a).normalized()
        up = Vector((0, 0, 1))
        if abs(w.dot(up)) > 0.999:
            up = Vector((0, 1, 0))
        u = w.cross(up).normalized()
        v = u.cross(w).normalized()
        n = len(profile)
        pts = [a + u * p[0] + v * p[1] for p in profile] + [b + u * p[0] + v * p[1] for p in profile]
        faces = [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
        if cap:
            faces += [tuple(range(n)), tuple(reversed(range(n, 2 * n)))]
        self.add(material, [tuple(p) for p in pts], faces, xf)

    def tube(self, material: str, path, radius, sides: int = 8, xf: Matrix | None = None, caps: bool = True, flow_uv: bool = False) -> None:
        """Round tube along a polyline. `radius` is a number or a per-point list (tapers, branches).
        With `flow_uv`, UV.v = metres along the path and UV.u = 0..1 around (water spouts, pipes)."""
        pts = [Vector(p) for p in path]
        n = len(pts)
        radii = radius if isinstance(radius, (list, tuple)) else [radius] * n
        frames = []
        prev_u = None
        for i in range(n):
            t = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
            if prev_u is None:
                ref = Vector((0, 0, 1)) if abs(t.z) < 0.95 else Vector((1, 0, 0))
                u = t.cross(ref).normalized()
            else:
                u = (prev_u - t * prev_u.dot(t)).normalized()
            prev_u = u
            frames.append((u, t.cross(u).normalized()))
        verts = []
        for i in range(n):
            u, v = frames[i]
            for k in range(sides):
                a = 2 * math.pi * k / sides
                verts.append(tuple(pts[i] + (u * math.cos(a) + v * math.sin(a)) * radii[i]))
        faces, uvs = [], []
        dist = 0.0
        for i in range(n - 1):
            seg = (pts[i + 1] - pts[i]).length
            for k in range(sides):
                k2 = (k + 1) % sides
                faces.append((i * sides + k, i * sides + k2, (i + 1) * sides + k2, (i + 1) * sides + k))
                uvs.append([(k / sides, dist), ((k + 1) / sides, dist), ((k + 1) / sides, dist + seg), (k / sides, dist + seg)])
            dist += seg
        if caps:
            faces.append(tuple(reversed(range(sides))))
            uvs.append([(0.5, 0.0)] * sides)
            faces.append(tuple(range((n - 1) * sides, n * sides)))
            uvs.append([(0.5, dist)] * sides)
        self.add(material, verts, faces, xf, uvs if flow_uv else None)

    def lathe(self, material: str, profile, segments: int = 24, centre=(0, 0, 0), xf: Matrix | None = None, arc: float = 2 * math.pi) -> None:
        """Revolve [(radius, z)] about the Z axis through `centre`."""
        closed = abs(arc - 2 * math.pi) < 1e-6
        cols = segments if closed else segments + 1
        verts = []
        for j in range(cols):
            a = arc * j / segments
            for r, z in profile:
                verts.append((centre[0] + r * math.cos(a), centre[1] + r * math.sin(a), centre[2] + z))
        m = len(profile)
        faces = []
        for j in range(segments):
            j2 = (j + 1) % cols
            for i in range(m - 1):
                if profile[i][0] < 1e-6 and profile[i + 1][0] < 1e-6:
                    continue
                faces.append((j * m + i, j2 * m + i, j2 * m + i + 1, j * m + i + 1))
        self.add(material, verts, faces, xf)

    def arch_ring(self, material: str, centre, span: float, rise: float, depth: float, thick: float, segments: int = 24, xf: Matrix | None = None, a0: float = 0.0, a1: float = math.pi) -> None:
        """An arch voussoir band in the XZ plane (elliptical: half-span, rise), extruded `depth` along Y.
        `centre` is the springing-line centre. The band grows outward by `thick`."""
        cx, cy, cz = centre
        rx, rz = span / 2, rise
        verts, faces = [], []
        for j in range(segments + 1):
            a = a0 + (a1 - a0) * j / segments
            c, s = math.cos(a), math.sin(a)
            for (ex, ez) in ((rx, rz), (rx + thick, rz + thick)):
                for y in (cy - depth / 2, cy + depth / 2):
                    verts.append((cx + ex * c, y, cz + ez * s))
        for j in range(segments):
            o, p = j * 4, (j + 1) * 4
            faces += [(o + 1, o, p, p + 1), (o + 2, o + 3, p + 3, p + 2), (o, o + 2, p + 2, p), (o + 3, o + 1, p + 1, p + 3)]
        faces += [(0, 1, 3, 2), (segments * 4 + 1, segments * 4, segments * 4 + 2, segments * 4 + 3)]
        self.add(material, verts, faces, xf)

    def strip(self, material: str, left, right, xf: Matrix | None = None, v0: float = 0.0, double: bool = False) -> None:
        """A ribbon between two polylines (same length). UV.u = 0 (left) .. 1 (right), UV.v = metres along.
        Use for water surfaces, falling sheets and anything the game scrolls along V."""
        L = [Vector(p) for p in left]
        R = [Vector(p) for p in right]
        verts = [tuple(p) for pair in zip(L, R) for p in pair]
        faces, uvs = [], []
        dist = v0
        for i in range(len(L) - 1):
            seg = ((L[i + 1] + R[i + 1]) * 0.5 - (L[i] + R[i]) * 0.5).length
            faces.append((i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2))
            uvs.append([(0, dist), (1, dist), (1, dist + seg), (0, dist + seg)])
            dist += seg
        self.add(material, verts, faces, xf, uvs)
        if double:
            self.add(material, verts, [tuple(reversed(f)) for f in faces], xf, [list(reversed(u)) for u in uvs])

    def card(self, material: str, centre, size, normal=(0, -1, 0), roll: float = 0.0, uv_rect=(0, 0, 1, 1), xf: Matrix | None = None) -> None:
        """A single textured quad (leaf-cluster cards). `uv_rect` = (u0, v0, u1, v1) in the atlas."""
        n = Vector(normal).normalized()
        ref = Vector((0, 0, 1)) if abs(n.z) < 0.95 else Vector((1, 0, 0))
        u = ref.cross(n).normalized()
        v = n.cross(u).normalized()
        if roll:
            rot = Matrix.Rotation(roll, 3, n)
            u, v = rot @ u, rot @ v
        c = Vector(centre)
        hw, hh = size[0] / 2, size[1] / 2
        pts = [c - u * hw - v * hh, c + u * hw - v * hh, c + u * hw + v * hh, c - u * hw + v * hh]
        u0, v0, u1, v1 = uv_rect
        self.add(material, [tuple(p) for p in pts], [(0, 1, 2, 3)], xf, [[(u0, v0), (u1, v0), (u1, v1), (u0, v1)]])

    # --- output
    def build(self, name: str, smooth_angle: float | None = 38.0, bevel: float = 0.0, bevel_segments: int = 1, merge: float = 0.0005, origin=(0, 0, 0)) -> bpy.types.Object:
        """Make the object. `bevel` (m) chamfers sharp edges (use it where the silhouette catches light:
        pier arrises, cornices, rail tops; 0.02–0.08 is typical). `smooth_angle` in degrees, None = flat."""
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        order = []
        for m in self.fm:
            if m not in order:
                order.append(m)
        for m in order:
            me.materials.append(mat(m))
        idx = {m: i for i, m in enumerate(order)}
        for p, m in zip(me.polygons, self.fm):
            p.material_index = idx[m]
        uvl = me.uv_layers.new(name="UVMap")
        for pi, uvs in self.uv.items():
            p = me.polygons[pi]
            for k, li in enumerate(p.loop_indices):
                uvl.data[li].uv = uvs[k]
        me["_explicit_uv_faces"] = len(self.uv)
        col = me.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
        for d in col.data:
            d.color = (1, 1, 1, 1)
        for pi, c in self.col.items():
            for li in me.polygons[pi].loop_indices:
                col.data[li].color = (c[0], c[1], c[2], 1)
        me.validate(verbose=False)
        me.update()
        obj = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(obj)
        explicit = set(self.uv.keys())
        obj["_uv_explicit"] = len(explicit)
        if merge > 0:
            # Weld coincident vertices WITHOUT merging across materials' UV seams: positions only.
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge)
            bm.to_mesh(me)
            bm.free()
        if bevel > 0:
            mod = obj.modifiers.new("Bevel", "BEVEL")
            mod.width = bevel
            mod.segments = bevel_segments
            mod.limit_method = "ANGLE"
            mod.angle_limit = math.radians(40)
            mod.harden_normals = False
            mod.miter_outer = "MITER_ARC"
            apply_modifiers(obj)
        if smooth_angle is not None:
            shade_by_angle(obj, smooth_angle)
        if origin != (0, 0, 0):
            set_origin(obj, origin)
        return obj


def apply_modifiers(obj: bpy.types.Object) -> None:
    select_only(obj)
    for m in list(obj.modifiers):
        try:
            bpy.ops.object.modifier_apply(modifier=m.name)
        except RuntimeError as e:
            print(f"[common] could not apply {m.name} on {obj.name}: {e}")
            obj.modifiers.remove(m)


def select_only(*objs: bpy.types.Object) -> None:
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def shade_by_angle(obj: bpy.types.Object, degrees: float = 38.0) -> None:
    select_only(obj)
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(degrees), keep_sharp_edges=False)
        apply_modifiers(obj)
    except Exception:
        bpy.ops.object.shade_smooth()


def set_origin(obj: bpy.types.Object, world_point) -> None:
    """Move the pivot to `world_point` without moving the geometry."""
    p = Vector(world_point)
    delta = obj.matrix_world.inverted() @ p
    obj.data.transform(Matrix.Translation(-delta))
    obj.matrix_world.translation = p


def join(objs: list[bpy.types.Object], name: str) -> bpy.types.Object:
    objs = [o for o in objs if o is not None]
    select_only(*objs)
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    return o


def duplicate(obj: bpy.types.Object, name: str) -> bpy.types.Object:
    c = obj.copy()
    c.data = obj.data.copy()
    c.name = name
    c.data.name = name
    bpy.context.scene.collection.objects.link(c)
    return c


# ------------------------------------------------------------------------------------------------
# Finishing: UVs, colour, occlusion, LOD


def box_uv(obj: bpy.types.Object, scale: float = 1.0, only_missing: bool = True) -> None:
    """World-scale box projection (1 UV unit = `scale` metres) by dominant face-normal axis.
    Faces that already carry explicit UVs (strips, tubes with flow_uv, cards) are left alone: a face
    counts as explicit if any of its UVs is non-zero."""
    me = obj.data
    uvl = me.uv_layers.active or me.uv_layers.new(name="UVMap")
    mw = obj.matrix_world
    for p in me.polygons:
        loops = list(p.loop_indices)
        if only_missing and any(abs(uvl.data[li].uv[0]) > 1e-9 or abs(uvl.data[li].uv[1]) > 1e-9 for li in loops):
            continue
        n = (mw.to_3x3() @ p.normal).normalized()
        ax = max(range(3), key=lambda i: abs(n[i]))
        for li in loops:
            co = mw @ me.vertices[me.loops[li].vertex_index].co
            if ax == 2:
                uv = (co.x, co.y)
            elif ax == 0:
                uv = (co.y, co.z)
            else:
                uv = (co.x, co.z)
            uvl.data[li].uv = (uv[0] / scale, uv[1] / scale)


def paint(obj: bpy.types.Object, fn, materials: set[str] | None = None) -> None:
    """Multiply the `Col` attribute per face-corner by fn(world_position, world_normal, material_name)
    -> (r, g, b) in linear space (1,1,1 = unchanged). Use for damp feet, moss under ledges, sun-bleach,
    darker reveals, per-block tone. Keep it broad and low-frequency: no speckle."""
    me = obj.data
    col = me.color_attributes.get("Col") or me.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
    mw = obj.matrix_world
    nm = mw.to_3x3()
    names = [s.material.name if s.material else "" for s in obj.material_slots]
    normals = me.corner_normals
    for p in me.polygons:
        mname = names[p.material_index] if names else ""
        if materials is not None and mname not in materials:
            continue
        for li in p.loop_indices:
            co = mw @ me.vertices[me.loops[li].vertex_index].co
            n = (nm @ Vector(normals[li].vector)).normalized()
            r, g, b = fn(co, n, mname)
            c = col.data[li].color
            col.data[li].color = (c[0] * r, c[1] * g, c[2] * b, 1)


def weathering(base_z: float, height: float, seed: int = 0, damp: float = 0.28, moss: float = 0.35, bleach: float = 0.08):
    """A ready-made `paint` function for masonry: darker, damper feet; moss on up-facing ledges and in
    noise patches low down; a little sun-bleach high up. Returns fn(co, n, material)."""
    moss_c = hex_rgb("7C8F55")
    stone = {"Limestone", "LimestoneCarved", "LimestoneDark", "Rock", "Paving"}

    def fn(co, n, m):
        if m not in stone:
            return (1, 1, 1)
        u = clamp01((co.z - base_z) / max(0.5, height))
        foot = (1 - smoothstep(0.0, 0.3, u)) * damp
        nn = fbm(co.x * 0.11, co.y * 0.11, co.z * 0.07, 3, seed)
        k = 1 - foot + u * bleach + nn * 0.07
        c = (k, k * 0.995, k * 0.985)
        g = clamp01((nn * 0.5 + 0.5 - 0.48) * 4) * moss * (1 - u * 0.75) * (0.55 + 0.45 * max(0.0, n.z))
        if g > 0:
            c = mix(c, tuple(a * 1.25 for a in moss_c), g)
        return c

    return fn


def bake_ao(objs: list[bpy.types.Object], occluders: list[bpy.types.Object] | None = None, samples: int = 24, distance: float = 3.0, strength: float = 0.75, floor: float = 0.3, seed: int = 7, ground_z: float | None = None) -> None:
    """Ambient occlusion baked into the `Col` attribute by ray casting (BVH), per vertex, deterministic.
    For each vertex, `samples` cosine-weighted rays over the hemisphere; hits within `distance` occlude.
    `occluders` defaults to the objects themselves (pass neighbours for contact shadows between parts).
    `ground_z` adds an infinite ground plane (grounding shadow at the foot of things that stand on a floor)."""
    occluders = occluders or objs
    dg = bpy.context.evaluated_depsgraph_get()
    verts, polys = [], []
    for o in occluders:
        me = o.data
        mw = o.matrix_world
        base = len(verts)
        verts.extend(mw @ v.co for v in me.vertices)
        polys.extend(tuple(base + i for i in p.vertices) for p in me.polygons)
    if ground_z is not None:
        base = len(verts)
        e = 4000.0
        verts.extend(Vector(p) for p in ((-e, -e, ground_z), (e, -e, ground_z), (e, e, ground_z), (-e, e, ground_z)))
        polys.append((base, base + 1, base + 2, base + 3))
    tree = BVHTree.FromPolygons(verts, polys, all_triangles=False, epsilon=0.0)
    rng = random.Random(seed)
    dirs = []
    for i in range(samples):
        # Cosine-weighted hemisphere (z up), stratified.
        u1 = (i + rng.random()) / samples
        u2 = rng.random()
        r = math.sqrt(u1)
        a = 2 * math.pi * u2
        dirs.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(max(0.0, 1 - u1)))))
    t0 = time.time()
    total = 0
    for o in objs:
        me = o.data
        mw = o.matrix_world
        nm = mw.to_3x3()
        occ = [1.0] * len(me.vertices)
        vn = me.vertex_normals
        for vi, v in enumerate(me.vertices):
            n = (nm @ Vector(vn[vi].vector)).normalized()
            if n.length < 0.5:
                continue
            ref = Vector((0, 0, 1)) if abs(n.z) < 0.95 else Vector((1, 0, 0))
            t = ref.cross(n).normalized()
            b = n.cross(t)
            p = mw @ v.co + n * 0.01
            hit = 0.0
            for d in dirs:
                w = t * d.x + b * d.y + n * d.z
                loc, _, _, dist = tree.ray_cast(p, w, distance)
                if loc is not None:
                    hit += 1.0 - (dist / distance) * 0.6
            occ[vi] = 1.0 - (hit / samples)
        total += len(me.vertices)
        col = me.color_attributes.get("Col") or me.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
        for li, loop in enumerate(me.loops):
            a = occ[loop.vertex_index]
            k = max(floor, 1.0 - strength * (1.0 - a))
            c = col.data[li].color
            col.data[li].color = (c[0] * k, c[1] * k, c[2] * k, 1)
    print(f"[common] AO baked on {total} verts in {time.time() - t0:.1f}s")


def decimate(obj: bpy.types.Object, name: str, ratio: float, planar_deg: float | None = None) -> bpy.types.Object:
    """A lower LOD by decimation (collapse to `ratio`, or planar dissolve). Keeps `Col` and UVs.
    Prefer BUILDING lower LODs with fewer segments / omitted detail when the generator can: decimation
    is the fallback for organic shapes."""
    c = duplicate(obj, name)
    mod = c.modifiers.new("Decimate", "DECIMATE")
    if planar_deg is not None:
        mod.decimate_type = "DISSOLVE"
        mod.angle_limit = math.radians(planar_deg)
    else:
        mod.ratio = ratio
    apply_modifiers(c)
    select_only(c)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris(quad_method="BEAUTY", ngon_method="BEAUTY")
    bpy.ops.object.mode_set(mode="OBJECT")
    return c


def tri_count(obj: bpy.types.Object) -> int:
    return sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)


def bounds(objs: list[bpy.types.Object]):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


# ------------------------------------------------------------------------------------------------
# Export + manifest


def save_blend(name: str) -> Path:
    """Save the regenerable .blend. A hand-edited master at art/masters/<name>.blend is never touched."""
    GENERATED.mkdir(parents=True, exist_ok=True)
    p = GENERATED / f"{name}.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(p), compress=True)
    return p


def master_for(name: str) -> Path | None:
    p = MASTERS / f"{name}.blend"
    return p if p.exists() else None


# Draco mesh compression for the environment sets (the game decodes with three's DRACOLoader and the
# decoder three.js bundles). Plain float GLBs of these sets were ~52 MB; quantised and entropy-coded they
# are a few MB. Positions keep 16 bits over each mesh's own bounds (under 3 mm on the widest shell).
DRACO = {"level": 7, "position": 16, "normal": 10, "texcoord": 14, "color": 8, "generic": 12}


def export_glb(name: str, objs: list[bpy.types.Object], animations: bool = False, draco: bool = True) -> Path:
    """Export the given objects (and only them) to public/models/<name>.glb: binary glTF, +Y up,
    modifiers applied, `Col` as COLOR_0, UVs, no cameras / lights; Draco-compressed unless `draco=False`."""
    MODELS.mkdir(parents=True, exist_ok=True)
    for o in objs:
        me = o.data
        if getattr(me, "color_attributes", None) and me.color_attributes.get("Col"):
            me.color_attributes.active_color = me.color_attributes["Col"]
            try:
                me.color_attributes.render_color_index = list(me.color_attributes).index(me.color_attributes["Col"])
            except Exception:
                pass
    select_only(*objs)
    path = MODELS / f"{name}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True,
        export_attributes=True,
        export_animations=animations,
        export_animation_mode="ACTIONS",
        export_force_sampling=True,
        export_skins=True,
        export_cameras=False,
        export_lights=False,
        export_extras=True,
        export_draco_mesh_compression_enable=draco,
        export_draco_mesh_compression_level=DRACO["level"],
        export_draco_position_quantization=DRACO["position"],
        export_draco_normal_quantization=DRACO["normal"],
        export_draco_texcoord_quantization=DRACO["texcoord"],
        export_draco_color_quantization=DRACO["color"],
        export_draco_generic_quantization=DRACO["generic"],
    )
    return path


def glb_summary(path: Path) -> dict:
    """Read the exported GLB back (JSON chunk) and summarise it: nodes, triangles, materials, clips."""
    raw = path.read_bytes()
    n = struct.unpack("<I", raw[12:16])[0]
    doc = json.loads(raw[20 : 20 + n])
    acc = doc.get("accessors", [])
    meshes = doc.get("meshes", [])
    out_nodes = {}
    for node in doc.get("nodes", []):
        if "mesh" not in node:
            continue
        m = meshes[node["mesh"]]
        tris = 0
        lo = [1e9] * 3
        hi = [-1e9] * 3
        attrs = set()
        for p in m["primitives"]:
            tris += (acc[p["indices"]]["count"] if "indices" in p else acc[p["attributes"]["POSITION"]]["count"]) // 3
            pos = acc[p["attributes"]["POSITION"]]
            lo = [min(a, b) for a, b in zip(lo, pos["min"])]
            hi = [max(a, b) for a, b in zip(hi, pos["max"])]
            attrs |= set(p["attributes"].keys())
        out_nodes[node["name"]] = {
            "triangles": tris,
            "primitives": len(m["primitives"]),
            "boundsMin": [round(v, 3) for v in lo],
            "boundsMax": [round(v, 3) for v in hi],
            "translation": [round(v, 3) for v in node.get("translation", [0, 0, 0])],
            "attributes": sorted(attrs),
        }
    return {
        "bytes": len(raw),
        "nodes": out_nodes,
        "materials": [m["name"] for m in doc.get("materials", [])],
        "clips": [a.get("name", "") for a in doc.get("animations", [])],
        "images": len(doc.get("images", [])),
        "extensionsUsed": doc.get("extensionsUsed", []),
    }


def write_manifest(name: str, path: Path, script: str, notes: str = "", extra: dict | None = None) -> dict:
    """Write public/models/manifest.d/<name>.json from the file that was really exported."""
    s = glb_summary(path)
    lods: dict[str, int] = {}
    for node, info in s["nodes"].items():
        key = node.rsplit("_", 1)[-1] if node.rsplit("_", 1)[-1] in ("LOD0", "LOD1", "LOD2", "SHADOW") else "LOD0"
        lods[key] = lods.get(key, 0) + info["triangles"]
    lo = [min(n["boundsMin"][i] + n["translation"][i] for n in s["nodes"].values()) for i in range(3)] if s["nodes"] else [0, 0, 0]
    hi = [max(n["boundsMax"][i] + n["translation"][i] for n in s["nodes"].values()) for i in range(3)] if s["nodes"] else [0, 0, 0]
    doc = {
        "name": name,
        "file": f"models/{path.name}",
        "bytes": s["bytes"],
        "dimensions": {"min": [round(v, 2) for v in lo], "max": [round(v, 2) for v in hi], "size": [round(b - a, 2) for a, b in zip(lo, hi)], "space": "glTF: +Y up, -Z down-track, metres"},
        "materialCount": len(s["materials"]),
        "materials": s["materials"],
        "trianglesByLod": lods,
        "nodes": s["nodes"],
        "clips": s["clips"],
        "embeddedImages": s["images"],
        "extensionsUsed": s["extensionsUsed"],
        "generator": script,
        "blender": bpy.app.version_string,
        "licence": LICENCE,
        "notes": notes,
    }
    if extra:
        doc.update(extra)
    MANIFEST_DIR.mkdir(parents=True, exist_ok=True)
    (MANIFEST_DIR / f"{name}.json").write_text(json.dumps(doc, indent=2) + "\n")
    print(f"[common] {name}.glb  {s['bytes'] / 1024:.0f} kB  " + "  ".join(f"{k}:{v} tris" for k, v in sorted(lods.items())) + f"  materials: {', '.join(s['materials'])}")
    return doc


# ------------------------------------------------------------------------------------------------
# Preview renders (for the artist to LOOK at the work; never shipped)

SUN_TO = Vector((-0.52, 0.58, 0.62)).normalized()  # direction TO the sun in Blender space (ahead-left, 38 deg up)


def setup_preview(sky=(0.35, 0.62, 0.86), sun_strength: float = 4.0) -> None:
    sc = bpy.context.scene
    try:
        sc.render.engine = "BLENDER_EEVEE"
    except Exception:
        pass
    w = bpy.data.worlds.new("Sky")
    w.use_nodes = True
    bg = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (*sky, 1)
    bg.inputs[1].default_value = 1.0
    sc.world = w
    sun = bpy.data.lights.new("Sun", "SUN")
    sun.energy = sun_strength
    sun.color = (1.0, 0.91, 0.76)
    so = bpy.data.objects.new("PreviewSun", sun)
    sc.collection.objects.link(so)
    so.rotation_euler = SUN_TO.to_track_quat("Z", "Y").to_euler()
    sc.view_settings.view_transform = "AgX" if "AgX" in [e.identifier for e in type(sc.view_settings).bl_rna.properties["view_transform"].enum_items] else "Filmic"
    sc.render.film_transparent = False


def render(path: str | Path, cam_pos, look_at, lens_fov_deg: float = 60.0, size=(1280, 720), silhouette: bool = False) -> None:
    """Render a still from `cam_pos` looking at `look_at` (Blender coords). `silhouette` renders black
    shapes on white (composition / thumbnail check). Call setup_preview() once first."""
    sc = bpy.context.scene
    cam = bpy.data.objects.get("PreviewCam")
    if cam is None:
        cam = bpy.data.objects.new("PreviewCam", bpy.data.cameras.new("PreviewCam"))
        sc.collection.objects.link(cam)
    cam.location = Vector(cam_pos)
    cam.rotation_euler = (Vector(look_at) - Vector(cam_pos)).to_track_quat("-Z", "Y").to_euler()
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(lens_fov_deg)
    cam.data.clip_start = 0.3
    cam.data.clip_end = 4000
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = size
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.filepath = str(path)
    saved = None
    if silhouette:
        saved = [(o, [s.material for s in o.material_slots]) for o in sc.objects if o.type == "MESH"]
        black = bpy.data.materials.get("__sil") or bpy.data.materials.new("__sil")
        black.use_nodes = True
        nt = black.node_tree
        nt.nodes.clear()
        em = nt.nodes.new("ShaderNodeEmission")
        em.inputs[0].default_value = (0, 0, 0, 1)
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(em.outputs[0], out.inputs[0])
        for o, _ in saved:
            for s in o.material_slots:
                s.material = black
        bg = next(n for n in sc.world.node_tree.nodes if n.type == "BACKGROUND")
        old = tuple(bg.inputs[0].default_value)
        bg.inputs[0].default_value = (1, 1, 1, 1)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.render.render(write_still=True)
    if silhouette:
        for o, mats_ in saved:
            for s, m in zip(o.material_slots, mats_):
                s.material = m
        bg.inputs[0].default_value = old


def rng(seed: int) -> random.Random:
    return random.Random(seed)
