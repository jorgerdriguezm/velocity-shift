"""Velocity Shift — the explorer: model, rig, clips, evidence renders, GLB and manifest fragment.

    blender --background --factory-startup --python-exit-code 1 --python art/scripts/build_explorer.py
    ... -- --stage silhouette      only the blockout silhouette sheet (fast: no AO, no export)
    ... -- --debug <dir>           also write shaded pose sheets for every clip into <dir>

Deterministic, pure Blender + stdlib (+ the numpy that ships inside Blender): no downloads, no
external assets.  Everything it writes:

    public/models/explorer.glb                  Explorer_LOD0 + Explorer_LOD1, one skeleton, six clips
    public/models/manifest.d/explorer.json      numbers measured from what was exported
    art/generated/explorer.blend                the scene the GLB came from
    shots/sunwater/hero/silhouette-sheet.png    six states from the gameplay camera, black on white
    shots/sunwater/hero/turnaround.png          shaded turnaround + the six state poses
"""
import json
import math
import os
import struct
import sys
import time

import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
ROOT = os.path.dirname(os.path.dirname(HERE))

from explorer import clips as CL  # noqa: E402
from explorer import model, render, rig  # noqa: E402
from explorer import spec as S  # noqa: E402
from explorer.pose import Skeleton, skin_points  # noqa: E402

GLB = os.path.join(ROOT, "public", "models", "explorer.glb")
MANIFEST = os.path.join(ROOT, "public", "models", "manifest.d", "explorer.json")
BLEND = os.path.join(ROOT, "art", "generated", "explorer.blend")
SHOTS = os.path.join(ROOT, "shots", "sunwater", "hero")
TMP = os.environ.get("VS_SCRATCH") or os.path.join(ROOT, "art", "generated", "_tmp")

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
STAGE = argv[argv.index("--stage") + 1] if "--stage" in argv else "all"
DEBUG_DIR = argv[argv.index("--debug") + 1] if "--debug" in argv else None
LOD1_RATIO = 0.38
T0 = time.time()


def log(*a):
    print(f"[explorer {time.time() - T0:6.1f}s]", *a, flush=True)


# ---------------------------------------------------------------------------------------------
# scene


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = CL.FPS
    scene.unit_settings.system = "METRIC"
    scene.frame_start = 0
    return scene


def make_materials():
    for name, (base, rough, metal) in S.MATERIALS.items():
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
        bsdf.inputs["Base Color"].default_value = (*base, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Color"
        vc.location = (-300, 200)
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])


def apply_pose(arm, sk, P):
    F, H = sk.solve(P)
    for name, (loc, quat) in sk.bases(F, H).items():
        pb = arm.pose.bones[name]
        pb.location = loc
        pb.rotation_quaternion = quat
    bpy.context.view_layer.update()
    return F, H


def rest_pose(arm):
    for pb in arm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
    bpy.context.view_layer.update()


# ---------------------------------------------------------------------------------------------
# roll: calibrate the tuck so it sits on the floor, and tabulate its support for the game


def calibrate_roll(sk, parts):
    hips = Vector((0.0, 0.0, 0.36))
    for _ in range(3):
        P = CL.roll(0.0, sk, tuple(hips))
        F, H = sk.solve(P)
        pts = skin_points(parts, sk.skin_matrices(F, H), only_support=True)
        lo = min(p.z for p in pts)
        ymid = (min(p.y for p in pts) + max(p.y for p in pts)) / 2
        hips.z -= lo
        hips.y -= ymid
    P = CL.roll(0.0, sk, tuple(hips))
    F, H = sk.solve(P)
    pts = skin_points(parts, sk.skin_matrices(F, H), only_support=True)
    ys, zs = [p.y for p in pts], [p.z for p in pts]
    # pivot: the middle of the tuck (three.js axes: y up, z back = -Blender y)
    cy, cz = (min(zs) + max(zs)) / 2, -(min(ys) + max(ys)) / 2
    N = 24
    table = []
    # the hat brim does not shape the tuck (pivot, height), but it must not sink into the floor either
    floor_pts = pts + skin_points([p for p in parts if p.name == "hat_brim"], sk.skin_matrices(F, H))
    for k in range(N):
        a = -2.0 * math.pi * k / N  # the game's somersault angle about +X (negative = forward roll)
        ca, sa = math.cos(a), math.sin(a)
        lowest = min((p.z - cy) * ca - (-p.y - cz) * sa for p in floor_pts)
        table.append(round(-lowest, 4))
    width = max(table[k] + table[(k + N // 2) % N] for k in range(N))
    info = {
        "pivot": [round(cy, 4), round(cz, 4)],
        "support": table,
        "height_at_rest": round(max(zs) - min(zs), 4),
        "max_height_any_angle": round(width, 4),
        "length_at_rest": round(max(ys) - min(ys), 4),
    }
    return tuple(hips), info


# ---------------------------------------------------------------------------------------------
# actions


def bake_actions(arm, sk, roll_hips):
    arm.animation_data_create()
    stats = {}
    for name, (fn, frames, loop) in CL.CLIPS.items():
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        arm.animation_data.action = act
        samples = []
        for f in range(frames + 1):
            u = (f % frames) / frames if loop else f / frames
            P = CL.roll(u, sk, roll_hips) if name == "Roll" else fn(u)
            F, H = sk.solve(P)
            samples.append(sk.bases(F, H))
        for bone in sk.order:
            path = f'pose.bones["{bone}"].rotation_quaternion'
            quats = []
            prev = None
            for smp in samples:
                q = smp[bone][1].copy()
                if prev is not None and q.dot(prev) < 0:
                    q.negate()
                quats.append(q)
                prev = q
            if loop:
                quats[-1] = quats[0].copy()
            for i in range(4):
                fc = act.fcurve_ensure_for_datablock(arm, path, index=i)
                fc.keyframe_points.add(len(quats))
                co = [x for f, q in enumerate(quats) for x in (float(f), q[i])]
                fc.keyframe_points.foreach_set("co", co)
                for kp in fc.keyframe_points:
                    kp.interpolation = "LINEAR"
                fc.update()
            if bone == "Hips":
                path = 'pose.bones["Hips"].location'
                for i in range(3):
                    fc = act.fcurve_ensure_for_datablock(arm, path, index=i)
                    fc.keyframe_points.add(len(samples))
                    co = [x for f, smp in enumerate(samples) for x in (float(f), smp[bone][0][i])]
                    fc.keyframe_points.foreach_set("co", co)
                    for kp in fc.keyframe_points:
                        kp.interpolation = "LINEAR"
                    fc.update()
            else:
                drift = max(smp[bone][0].length for smp in samples)
                assert drift < 1e-4, f"{name}: bone {bone} would need a translation ({drift})"
        act.frame_range  # noqa: B018  (touch)
        stats[name] = {"frames": frames, "duration": round(frames / CL.FPS, 4), "loop": loop}
    arm.animation_data.action = None
    # one NLA track per clip, so each exports as its own glTF animation named after the track
    for name in CL.CLIPS:
        tr = arm.animation_data.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, 0, bpy.data.actions[name])
        st.name = name
        if hasattr(st, "action_slot") and st.action_slot is None and bpy.data.actions[name].slots:
            st.action_slot = bpy.data.actions[name].slots[0]
        tr.mute = False
    rest_pose(arm)
    return stats


def measure_clips(sk, parts, roll_hips):
    """Numbers from the authored poses: lowest point per clip, and how well the run plants its feet."""
    out = {}
    for name, (fn, frames, loop) in CL.CLIPS.items():
        lo = 1e9
        for f in range(0, frames, 2):
            u = f / frames
            P = CL.roll(u, sk, roll_hips) if name == "Roll" else fn(u)
            F, H = sk.solve(P)
            pts = skin_points(parts, sk.skin_matrices(F, H))
            lo = min(lo, min(p.z for p in pts))
        out[name] = {"lowest_point": round(lo, 4)}
    # run: ball of each foot through its stance
    worst_z, worst_lin = 0.0, 0.0
    for foot, off in (("Toe_L", 0.0), ("Toe_R", 0.5)):
        n = 64
        ys = []
        for k in range(n + 1):
            u = (off + CL.RUN_STANCE * k / n) % 1.0
            F, H = sk.solve(CL.run(u))
            b = H[foot]
            worst_z = max(worst_z, abs(b.z - S.BALL_Z))
            ys.append(b.y)
        for k, y in enumerate(ys):
            ideal = CL.RUN_FRONT + (-CL.RUN_BACK - CL.RUN_FRONT) * k / n
            worst_lin = max(worst_lin, abs(y - ideal))
    out["Run"].update({"stance_height_error": round(worst_z, 5), "stance_travel_error": round(worst_lin, 5)})
    return out


# ---------------------------------------------------------------------------------------------
# evidence renders


def glider_wing():
    """The game's canopy wing (ExplorerRig.gliderGeometry) so the Glide silhouette is judged with it."""
    span, chord, cols, rows = 2.5, 0.95, 16, 4
    rot = 0.15
    cr, sr = math.cos(rot), math.sin(rot)

    def to_blender(x, y, z):
        y, z = y * cr - z * sr, y * sr + z * cr       # wing pitch about X
        y, z = y + 1.62, z + 0.05                      # wing position in pose space
        return (x, -z, y)

    verts, faces = [], []
    for j in range(rows + 1):
        for i in range(cols + 1):
            u, v = i / cols - 0.5, j / rows - 0.5
            taper = 1 - abs(u) * 0.55
            verts.append(to_blender(u * span, 0.32 - u * u * 0.9 + (0.03 if v < 0 else 0) - v * v * 0.08, v * chord * taper + abs(u) * 0.22))
    for j in range(rows):
        for i in range(cols):
            a = j * (cols + 1) + i
            faces.append((a, a + 1, a + cols + 2, a + cols + 1))
    # control bar and the two struts, as thin quads
    def rod(p, q, r=0.012):
        b = len(verts)
        p, q = Vector(to_blender(*p)), Vector(to_blender(*q))
        for o in (Vector((0, 0, r)), Vector((0, r, 0)), Vector((0, 0, -r)), Vector((0, -r, 0))):
            verts.append(tuple(p + o))
            verts.append(tuple(q + o))
        for k in range(4):
            a, c = b + k * 2, b + ((k + 1) % 4) * 2
            faces.append((a, a + 1, c + 1, c))

    rod((-0.22, -0.24, -0.08), (0.22, -0.24, -0.08))
    rod((-0.22, -0.24, -0.08), (-0.45, 0.2, -0.05), 0.008)
    rod((0.22, -0.24, -0.08), (0.45, 0.2, -0.05), 0.008)
    me = bpy.data.meshes.new("GliderWing")
    me.from_pydata(verts, [], faces)
    ob = bpy.data.objects.new("GliderWing_preview", me)
    bpy.context.scene.collection.objects.link(ob)
    mat = bpy.data.materials.new("GliderWing_preview")
    mat.diffuse_color = (0.3, 0.75, 0.2, 1)
    me.materials.append(mat)
    ca = me.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    ca.data.foreach_set("color", [x for _ in verts for x in (0.21, 0.64, 0.07, 1.0)])
    ob.hide_render = True
    return ob


STATES = [
    ("IDLE", "Idle", 0.0, None),
    ("RUN CONTACT", "Run", 0.02, None),
    ("RUN PASSING", "Run", 0.27, None),
    ("JUMP", "Jump", 0.7, None),
    ("FALL", "Fall", 0.25, None),
    ("ROLL", "Roll", 0.0, None),
    ("GLIDE", "Glide", 0.1, "wing"),
]


def state_pose(sk, clip, u, roll_hips):
    return CL.roll(u, sk, roll_hips) if clip == "Roll" else CL.CLIPS[clip][0](u)


def silhouette_sheet(scene, arm, sk, parts, mesh_ob, wing, roll_hips, path):
    os.makedirs(TMP, exist_ok=True)
    cam = bpy.data.objects.new("SheetCam", bpy.data.cameras.new("SheetCam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    render.workbench_flat(scene, (0, 0, 0))
    cell = (440, 500)
    pad_top, gap = 64, 8
    cols = len(STATES)
    W = cols * (cell[0] + gap) + gap
    rows_px = [("LANDSCAPE 1280X720 - CHASE CAMERA 5.6 M BACK, 2.95 M UP, FOV 60", False), ("PORTRAIT 390X844 - CAMERA 6.2 M BACK, 6.0 M UP, FOV 88", True)]
    Hh = pad_top + len(rows_px) * (cell[1] + 240 + gap) + 30
    sheet = np.ones((Hh, W, 3), dtype=np.float32)
    render.stamp(sheet, "EXPLORER - SILHOUETTES FROM THE GAMEPLAY CAMERA (LANDSCAPE 2X, PORTRAIT 4X CSS PX; INSET BELOW = ACTUAL DEVICE PIXELS)", gap, 12, 2)
    y = pad_top
    sizes = {}
    for label, portrait in rows_px:
        res = render.game_camera(scene, cam, portrait)
        scale = 4 if portrait else 2
        render.stamp(sheet, label, gap, y - 22, 2, (0.35, 0.35, 0.35))
        for c, (title, clip, u, extra) in enumerate(STATES):
            P = state_pose(sk, clip, u, roll_hips)
            F, H = apply_pose(arm, sk, P)
            pts = skin_points(parts, sk.skin_matrices(F, H))
            wing.hide_render = extra != "wing"
            img, px = render.render_crop(scene, cam, pts, res, scale, 0, cell, os.path.join(TMP, "sil.png"))
            x = gap + c * (cell[0] + gap)
            render.paste(sheet, img, x, y)
            # actual-size inset: the same crop at the game's own pixel size (2x for the phone's DPR)
            small = render.box_down(img, 2)
            render.paste(sheet, small, x + (cell[0] - small.shape[1]) // 2, y + cell[1] + 6)
            render.stamp(sheet, title, x + 6, y + 6, 2)
            render.stamp(sheet, f"{px:.0f} PX TALL", x + 6, y + 24, 1, (0.4, 0.4, 0.4))
            sizes[f"{'portrait' if portrait else 'landscape'}:{title}"] = round(px, 1)
            sheet[Hh - y - cell[1] - 1: Hh - y - cell[1], x: x + cell[0]] = 0.8
        y += cell[1] + 240 + gap
    wing.hide_render = True
    render.save_rgb(sheet, path)
    bpy.data.objects.remove(cam)
    rest_pose(arm)
    return sizes


def studio(scene):
    scene.render.engine = "BLENDER_EEVEE"
    scene.view_settings.view_transform = "Standard"
    scene.render.film_transparent = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new("World")
    scene.world.use_nodes = True
    bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.62, 0.78, 0.9, 1.0)   # sky fill
    bg.inputs[1].default_value = 0.75
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.4
    sun.data.color = (1.0, 0.92, 0.78)
    sun.data.angle = math.radians(3)
    scene.collection.objects.link(sun)
    # the game's sun: ahead and to her left (three (-0.52, 0.62, -0.58) -> Blender (-0.52, 0.58, 0.62))
    sun.rotation_euler = Vector((-0.52, 0.58, 0.62)).to_track_quat("Z", "Y").to_euler()
    # pale limestone floor, to judge the palette against what she actually runs on
    me = bpy.data.meshes.new("Floor")
    s = 6.0
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    floor = bpy.data.objects.new("Floor_preview", me)
    mat = bpy.data.materials.new("Floor_preview")
    mat.use_nodes = True
    b = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (0.66, 0.6, 0.47, 1)
    b.inputs["Roughness"].default_value = 0.9
    me.materials.append(mat)
    scene.collection.objects.link(floor)
    return sun, floor


def shaded_views(scene, cam, views, size, tmp):
    out = []
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    for pos, target, fov in views:
        render.look_at(cam, pos, target)
        cam.data.sensor_fit = "VERTICAL"
        cam.data.angle_y = math.radians(fov)
        scene.render.filepath = tmp
        bpy.ops.render.render(write_still=True)
        out.append(render.load_rgb(tmp))
    return out


def orbit(deg, dist=3.4, h=1.05, look=0.78):
    a = math.radians(deg)
    return ((math.sin(a) * dist, math.cos(a) * dist, h), (0, 0, look), 27)


def turnaround(scene, arm, sk, wing, roll_hips, path):
    os.makedirs(TMP, exist_ok=True)
    tmp = os.path.join(TMP, "turn.png")
    cam = bpy.data.objects.new("TurnCam", bpy.data.cameras.new("TurnCam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    sun, floor = studio(scene)
    cw, ch, gap = 400, 620, 6
    # row 1: turnaround of the idle pose (0 deg = from the front, she faces +Y)
    apply_pose(arm, sk, CL.idle(0.0))
    angles = [0, 45, 90, 135, 180, 270]
    row1 = shaded_views(scene, cam, [orbit(a) for a in angles], (cw, ch), tmp)
    # row 2: the six states from the back three-quarter the player mostly sees
    row2 = []
    for title, clip, u, extra in STATES[1:]:
        apply_pose(arm, sk, state_pose(sk, clip, u, roll_hips))
        wing.hide_render = extra != "wing"
        dist, h, look = (4.6, 1.7, 1.0) if extra == "wing" else (3.6, 1.5, 0.75)
        row2 += shaded_views(scene, cam, [((math.sin(math.radians(155)) * dist, math.cos(math.radians(155)) * dist, h), (0, 0, look), 27)], (cw, ch), tmp)
    wing.hide_render = True
    # row 3: close-ups (bust front, bust back, boots) for materials
    apply_pose(arm, sk, CL.idle(0.0))
    row3 = shaded_views(
        scene, cam,
        [((0.5, 1.5, 1.42), (0, 0, 1.27), 24), ((-0.7, -1.4, 1.55), (0, 0, 1.2), 24), ((0.6, -1.5, 1.35), (0, -0.1, 1.02), 22), ((0.9, 1.1, 0.35), (0, 0.03, 0.16), 22), ((0, -5.6, 2.95), (0, 0.0, 0.8), 19), ((-1.6, -0.2, 1.3), (0, 0, 1.25), 22)],
        (cw, ch), tmp,
    )
    n = 6
    W = n * (cw + gap) + gap
    Hh = 40 + 3 * (ch + gap + 22)
    sheet = np.full((Hh, W, 3), 0.96, dtype=np.float32)
    render.stamp(sheet, "EXPLORER - TURNAROUND (BLENDER EEVEE, VERTEX COLOUR + COMPUTED AO, GAME SUN DIRECTION, LIMESTONE FLOOR)", gap, 12, 2)
    labels = [
        [f"IDLE {a} DEG" for a in angles],
        [s[0] + " (BACK 3/4)" for s in STATES[1:]],
        ["FACE", "HAT, SCARF, MANTLE", "PACK", "BOOTS", "GAMEPLAY ANGLE", "PROFILE"],
    ]
    y = 40
    for imgs, lab in zip((row1, row2, row3), labels):
        for c, im in enumerate(imgs):
            x = gap + c * (cw + gap)
            render.paste(sheet, im, x, y + 20)
            render.stamp(sheet, lab[c], x + 4, y + 4, 2)
        y += ch + gap + 22
    render.save_rgb(sheet, path)
    for o in (cam, sun, floor):
        bpy.data.objects.remove(o)
    rest_pose(arm)
    if os.path.exists(tmp):
        os.remove(tmp)


def debug_sheets(scene, arm, sk, roll_hips, out_dir):
    """Shaded front / side / back strips of several frames of every clip (for the artist, not shipped)."""
    os.makedirs(out_dir, exist_ok=True)
    tmp = os.path.join(out_dir, "_t.png")
    cam = bpy.data.objects.new("DbgCam", bpy.data.cameras.new("DbgCam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    sun, floor = studio(scene)
    cw, ch = 300, 420
    for name, (fn, frames, loop) in CL.CLIPS.items():
        us = [0.0, 0.17, 0.33, 0.5, 0.67, 0.83] if name != "Run" else [0.0, 0.08, 0.166, 0.25, 0.33, 0.42]
        rows = []
        for ang in (90, 180, 20):
            imgs = []
            for u in us:
                apply_pose(arm, sk, state_pose(sk, name, u, roll_hips))
                a = math.radians(ang)
                d = 4.3
                imgs += shaded_views(scene, cam, [((math.sin(a) * d, math.cos(a) * d, 1.0), (0, -0.15, 0.72), 24)], (cw, ch), tmp)
            rows.append(np.concatenate(imgs, axis=1))
        sheet = np.concatenate(rows[::-1], axis=0)
        render.stamp(sheet, f"{name}  U = {us}  ROWS: SIDE (FROM HER RIGHT), BACK, FRONT 3/4", 6, 6, 1)
        render.save_rgb(sheet, os.path.join(out_dir, f"debug-{name}.png"))
    for o in (cam, sun, floor):
        bpy.data.objects.remove(o)
    rest_pose(arm)
    if os.path.exists(tmp):
        os.remove(tmp)


# ---------------------------------------------------------------------------------------------
# export + manifest


def export_glb(arm, lods):
    bpy.ops.object.select_all(action="DESELECT")
    for o in [arm, *lods]:
        o.hide_render = False
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm
    os.makedirs(os.path.dirname(GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=GLB,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_attributes=True,
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_skins=True,
        export_influence_nb=4,
        export_all_influences=False,
        export_def_bones=False,
        export_rest_position_armature=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_frame_step=1,
        export_optimize_animation_size=False,
        export_anim_slide_to_zero=True,
        export_morph=False,
        export_draco_mesh_compression_enable=False,
    )


def read_glb_json(path):
    with open(path, "rb") as f:
        magic, _version, _length = struct.unpack("<III", f.read(12))
        assert magic == 0x46546C67
        n, kind = struct.unpack("<II", f.read(8))
        assert kind == 0x4E4F534A
        return json.loads(f.read(n))


def write_manifest(lods, roll_info, clip_stats, measures, sizes):
    g = read_glb_json(GLB)
    acc = g["accessors"]
    meshes = {m["name"]: m for m in g["meshes"]}
    tri = {}
    for node in g["nodes"]:
        if "mesh" in node:
            m = g["meshes"][node["mesh"]]
            tri[node["name"]] = sum(acc[p["indices"]]["count"] // 3 for p in m["primitives"])
    bounds_lo, bounds_hi = [1e9] * 3, [-1e9] * 3
    for m in g["meshes"]:
        for p in m["primitives"]:
            a = acc[p["attributes"]["POSITION"]]
            for i in range(3):
                bounds_lo[i] = min(bounds_lo[i], a["min"][i])
                bounds_hi[i] = max(bounds_hi[i], a["max"][i])
    anims = []
    for a in g.get("animations", []):
        dur = max(acc[s["input"]]["max"][0] for s in a["samplers"])
        anims.append({"name": a["name"], "duration": round(dur, 4), "loop": clip_stats.get(a["name"], {}).get("loop", True), "channels": len(a["channels"])})
    manifest = {
        "id": "explorer",
        "file": "models/explorer.glb",
        "bytes": os.path.getsize(GLB),
        "dimensions_m": {"width": round(bounds_hi[0] - bounds_lo[0], 4), "height": round(bounds_hi[1] - bounds_lo[1], 4), "depth": round(bounds_hi[2] - bounds_lo[2], 4), "min_y": round(bounds_lo[1], 5)},
        "up": "+Y",
        "facing": "-Z",
        "materials": {"count": len(g["materials"]), "names": [m["name"] for m in g["materials"]]},
        "triangles": {name: tri[name] for name in sorted(tri)},
        "bones": len(g["skins"][0]["joints"]),
        "skins": len(g["skins"]),
        "clips": anims,
        "run": {
            "left_strike": 0.0,
            "right_strike": 0.5,
            "stance_fraction": round(CL.RUN_STANCE, 6),
            "stride_m": round(CL.RUN_STRIDE, 4),
            "note": "Each foot is planted for stance_fraction of the cycle and travels stride_m straight back; the rig advances the phase so that travel equals ground speed.",
        },
        "roll": roll_info,
        "glide": {"bar_three": [0.0, round(CL.GLIDE_BAR.z, 4), round(-CL.GLIDE_BAR.y, 4)], "grip_x": CL.GLIDE_GRIP_X},
        "scarf": {"owner": "glb", "bones": [f"Scarf_{i + 1:02d}" for i in range(S.SCARF_N)], "segment_m": S.SCARF_SEG},
        "vertex_colours": "COLOR_0 = albedo x computed ambient occlusion (BVH hemisphere ray casts, 64 cosine-weighted rays, 0.42 m reach; not a Cycles bake)",
        "style_attribute": "_STYLE = (shade, trim, deepen) on Explorer_Cloth vertices: colour = mix(mix(cloak, 0x4a3122, deepen * %.2f), trim, trimMask) * shade" % S.MANTLE_DEEPEN,
        "authoring": {"clip_measures": measures, "silhouette_px": sizes},
        "generator": "art/scripts/build_explorer.py",
        "blender": bpy.app.version_string,
        "licence": "Original work generated by art/scripts/build_explorer.py for Velocity Shift; no third-party assets",
    }
    _ = meshes
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    with open(MANIFEST, "w") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    return manifest


# ---------------------------------------------------------------------------------------------


def main():
    scene = reset_scene()
    make_materials()
    parts = model.build_parts()
    log(f"parts: {len(parts)}, triangles (LOD0): {sum(p.tris() for p in parts)}")
    arm = rig.make_armature("Explorer")
    sk = Skeleton(arm)
    roll_hips, roll_info = calibrate_roll(sk, parts)
    log("roll tuck:", roll_info)

    fast = STAGE == "silhouette"
    ao = [[1.0] * len(p.verts) for p in parts] if fast else rig.compute_ao(parts)
    log("ao done")
    lod0 = rig.assemble("Explorer_LOD0", parts, ao, arm)
    wing = glider_wing()
    os.makedirs(SHOTS, exist_ok=True)

    if fast:
        sizes = silhouette_sheet(scene, arm, sk, parts, lod0, wing, roll_hips, os.path.join(SHOTS, "silhouette-sheet.png"))
        log("silhouette sheet written", sizes)
        return

    rig.unwrap(lod0)
    lod1 = rig.assemble("Explorer_LOD1", parts, ao, arm, lod1=True)
    rig.unwrap(lod1)
    rig.decimate(lod1, LOD1_RATIO)
    for ob in (lod0, lod1):
        log(ob.name, "tris", rig.tri_count(ob), "weights (unweighted, max influences, worst sum error)", rig.weight_report(ob))
    lod1.hide_render = True

    measures = measure_clips(sk, parts, roll_hips)
    log("clip measures:", measures)
    # game data travels in the GLB as extras on the armature node
    arm["vs_run_stance"] = CL.RUN_STANCE
    arm["vs_run_stride"] = CL.RUN_STRIDE
    arm["vs_roll_pivot"] = roll_info["pivot"]
    arm["vs_roll_support"] = roll_info["support"]
    arm["vs_scarf_bones"] = S.SCARF_N
    arm["vs_mantle_deepen"] = S.MANTLE_DEEPEN

    sizes = silhouette_sheet(scene, arm, sk, parts, lod0, wing, roll_hips, os.path.join(SHOTS, "silhouette-sheet.png"))
    log("silhouette sheet written")
    turnaround(scene, arm, sk, wing, roll_hips, os.path.join(SHOTS, "turnaround.png"))
    log("turnaround written")
    if DEBUG_DIR:
        debug_sheets(scene, arm, sk, roll_hips, DEBUG_DIR)
        log("debug sheets written")

    # actions are baked last: once the NLA tracks exist they drive the pose bones
    clip_stats = bake_actions(arm, sk, roll_hips)
    export_glb(arm, [lod0, lod1])
    manifest = write_manifest([lod0, lod1], roll_info, clip_stats, measures, sizes)
    log("exported", GLB, manifest["bytes"], "bytes", manifest["triangles"], "bones", manifest["bones"], [(c["name"], c["duration"]) for c in manifest["clips"]])

    os.makedirs(os.path.dirname(BLEND), exist_ok=True)
    scene.render.engine = "BLENDER_EEVEE"
    bpy.ops.wm.save_as_mainfile(filepath=BLEND, compress=True)
    if os.path.isdir(TMP) and not os.environ.get("VS_SCRATCH"):
        try:
            os.rmdir(TMP)
        except OSError:
            pass
    log("done")


main()
