"""Armature, mesh assembly (weights, colours, style attribute, UVs), computed AO and LOD1."""
import math
import random

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from . import spec as S
from .kit import mix


def make_armature(name="Explorer"):
    arm = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, arm)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    for bname, head, tail, parent in S.bones():
        eb = arm.edit_bones.new(bname)
        eb.head = head
        eb.tail = tail
        if parent:
            eb.parent = arm.edit_bones[parent]
        d = (Vector(tail) - Vector(head)).normalized()
        # deterministic rolls: bone Z toward the back for upright bones, forward/up otherwise
        if abs(d.z) > 0.9:
            eb.align_roll(Vector((0, -1, 0)) if d.z > 0 else Vector((0, 1, 0)))
        elif bname.startswith(("UpperArm", "LowerArm", "Hand", "Clavicle")):
            eb.align_roll(Vector((0, 1, 0)))
        else:
            eb.align_roll(Vector((0, 0, 1)))
        eb.use_deform = True
    bpy.ops.object.mode_set(mode="OBJECT")
    arm.display_type = "STICK"
    for pb in ob.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return ob


def compute_ao(parts, samples=64, max_dist=0.42, seed=7):
    """Hemisphere occlusion per vertex by BVH ray casts (cosine weighted, distance limited).

    This is a computed occlusion, not a Cycles bake: it is deterministic, needs no render
    device, and lets moving cloth (the scarf tail) be left out of the occluders.
    """
    verts, tris = [], []
    for p in parts:
        if not p.ao_cast:
            continue
        base = len(verts)
        verts.extend(p.verts)
        for f in p.faces:
            for i in range(1, len(f) - 1):
                tris.append((base + f[0], base + f[i], base + f[i + 1]))
    tree = BVHTree.FromPolygons(verts, tris, all_triangles=True)
    rng = random.Random(seed)
    dirs = []
    for _ in range(samples):
        # cosine-weighted directions around +Z
        u, v = rng.random(), rng.random()
        r, phi = math.sqrt(u), 2.0 * math.pi * v
        dirs.append(Vector((r * math.cos(phi), r * math.sin(phi), math.sqrt(1.0 - u))))
    out = []
    for p in parts:
        ao = []
        for co, n in zip(p.verts, p.normals):
            if n.length_squared < 1e-12:
                ao.append(1.0)
                continue
            t = n.orthogonal().normalized()
            b = n.cross(t)
            origin = co + n * 0.004
            occ = 0.0
            for d in dirs:
                w = t * d.x + b * d.y + n * d.z
                hit = tree.ray_cast(origin, w, max_dist)
                if hit[0] is not None:
                    occ += 1.0 - (hit[3] / max_dist) ** 2
            # floor bounce: a little occlusion from the ground plane near the soles
            ground = max(0.0, 1.0 - co.z / 0.12) * max(0.0, -n.z) * 0.5
            a = 1.0 - min(1.0, occ / samples + ground)
            ao.append(a)
        out.append(ao)
    return out


def assemble(name, parts, ao, armature, lod1=False):
    """One mesh object from the parts: materials, vertex colours (albedo x AO), _STYLE, weights."""
    use = [(p, a) for p, a in zip(parts, ao) if (p.lod1 or not lod1)]
    verts, faces, fmat, col, style, weights, smooth_deg = [], [], [], [], [], [], []
    mats = list(S.MATERIALS.keys())
    deep = S.C["cloak_deep"]
    for p, a in use:
        base = len(verts)
        verts.extend(p.verts)
        for f in p.faces:
            faces.append(tuple(base + i for i in f))
            fmat.append(mats.index(p.mat))
            smooth_deg.append(p.smooth_angle)
        for i in range(len(p.verts)):
            k = 1.0 - p.ao_recv * (1.0 - a[i]) * 0.78  # AO strength
            k = max(0.22, k)
            if p.mat == "Explorer_Cloth":
                trim, dp = p.style[i]
                shade = p.col[i][0] * k
                c = mix(S.C["cloak"], deep, dp * S.MANTLE_DEEPEN)
                c = mix(c, S.C["cloak_trim"], trim)
                col.append((c[0] * shade, c[1] * shade, c[2] * shade))
                style.append((shade, trim, dp))
            else:
                # occlusion leans warm/dark instead of grey so the albedo keeps its hue
                c = p.col[i]
                col.append((c[0] * k, c[1] * (k ** 1.08), c[2] * (k ** 1.16)))
                style.append((1.0, 0.0, 0.0))
            weights.append(p.w[i])

    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    for m in mats:
        me.materials.append(bpy.data.materials[m])
    me.polygons.foreach_set("material_index", fmat)
    me.polygons.foreach_set("use_smooth", [True] * len(faces))

    ca = me.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    ca.data.foreach_set("color", [x for c in col for x in (c[0], c[1], c[2], 1.0)])
    me.color_attributes.active_color = ca
    me.color_attributes.render_color_index = 0
    st = me.attributes.new("_STYLE", "FLOAT_VECTOR", "POINT")
    st.data.foreach_set("vector", [x for s in style for x in s])

    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    groups = {}
    for i, w in enumerate(weights):
        assert w, f"vertex {i} of {name} has no weights"
        for b, x in w.items():
            g = groups.get(b)
            if g is None:
                g = groups[b] = ob.vertex_groups.new(name=b)
            g.add([i], x, "REPLACE")

    # sharp edges per part (bevelled metal reads crisp, cloth and limbs stay smooth)
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    for e in bm.edges:
        if len(e.link_faces) == 2:
            lim = math.radians(min(smooth_deg[e.link_faces[0].index], smooth_deg[e.link_faces[1].index]))
            e.smooth = e.calc_face_angle(0.0) < lim
    bm.to_mesh(me)
    bm.free()

    ob.parent = armature
    mod = ob.modifiers.new("Armature", "ARMATURE")
    mod.object = armature
    return ob


def unwrap(ob):
    """Non-overlapping UVs (smart projection): the game is vertex-colour driven, the UVs are there for lightmaps / later texturing."""
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")


def decimate(ob, ratio):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    mod = ob.modifiers.new("Decimate", "DECIMATE")
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    # the Decimate modifier must be evaluated before the armature
    bpy.ops.object.modifier_move_to_index(modifier="Decimate", index=0)
    bpy.ops.object.modifier_apply(modifier="Decimate")
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)


def tri_count(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def weight_report(ob):
    """(unweighted vertex count, max influences, worst |sum - 1|)."""
    unweighted, most, worst = 0, 0, 0.0
    for v in ob.data.vertices:
        ws = [g.weight for g in v.groups if g.weight > 1e-5]
        if not ws:
            unweighted += 1
            continue
        most = max(most, len(ws))
        worst = max(worst, abs(sum(ws) - 1.0))
    return unweighted, most, worst
