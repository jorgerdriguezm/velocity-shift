"""Preview renders for the glasshouse (never shipped). Opens a .blend written by glasshouse.py, dresses
the scene the way the game will (set pieces instanced at their placements, a stand-in deck and ground,
low sun from ahead-left with shadows) and renders named views.

blender --background --factory-startup --python art/scripts/sunwater/glasshouse_preview.py -- \
    [--blend path] [--views a,b,c | all] [--out dir] [--size 1280x720] [--tag name] [--lod 0|1|far] [--proxy-shadows]
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunwater import common as C  # noqa: E402

OUT = C.ROOT / "shots" / "sunwater" / "art" / "glasshouse"

# set-piece placements in the building frame: name -> [(location, yaw_deg)]
PLACE = {
    "PorticoColumn": [((-7.5, -9, 0), 0), ((7.5, -9, 0), 205), ((-7.5, -19, 0), 97), ((7.5, -19, 0), 318), ((-7.5, -29, 0), 151), ((7.5, -29, 0), 52)],
    "CradleTree": [((0, 156, 0), 0)],
    "GalleryWheel": [((12.5, 104, 7.6), 0)],
    "GalleryWheelFrame": [((12.5, 104, 7.6), 0)],
    "PetalRing": [((0, -19, 10.5), 0)],
    "PipeRun": [((14.0, 236 + 8 * i, 0), 0) for i in range(2)],
    "PulseSource": [((14.0, 254, 0), 0)],
    "PipeElbow": [((14.0, 252, 0), 180)],
}


def eye(y, z=3.0, look_dy=60.0, look_z=6.0, fov=62.0):
    return dict(pos=(0, y, z), look=(0, y + look_dy, look_z), fov=fov)


HF90 = math.degrees(2 * math.atan(math.tan(math.radians(45)) * 9 / 16))  # vertical FOV for 90 deg horizontal at 16:9

VIEWS = {
    # exterior
    "sil385": dict(pos=(0, -229, 3), look=(0, 156, 3), fov=HF90, sil=True),
    "sil385_noglass": dict(pos=(0, -229, 3), look=(0, 156, 3), fov=HF90, sil=True, noglass=True),
    "sil_gate385": dict(pos=(0, -385, 3), look=(0, 156, 3), fov=HF90, sil=True),
    "ext385": dict(pos=(0, -229, 3), look=(0, 156, 3), fov=HF90),
    "ext385_zoom": dict(pos=(0, -229, 3), look=(0, 156, 22), fov=22),
    "sil385_zoom": dict(pos=(0, -229, 3), look=(0, 156, 22), fov=22, sil=True, noglass=True),
    "ext_quarter": dict(pos=(-150, -90, 60), look=(0, 130, 14), fov=42),
    "ext_quarter_r": dict(pos=(140, -60, 38), look=(0, 140, 14), fov=44),
    "ext_back": dict(pos=(90, 330, 40), look=(0, 190, 10), fov=44),
    "ext_top": dict(pos=(0, 120, 330), look=(0, 121, 0), fov=40),
    "ext_gate": dict(pos=(-9, -46, 3), look=(0, 0, 13), fov=62),
    "ext_gate_far": dict(pos=(0, -106, 3), look=(0, 60, 16), fov=50),
    "ext_wing": dict(pos=(-70, 70, 4), look=(-40, 156, 12), fov=55),
    # interior, runner's eye
    "int_m60": eye(-60, look_z=10),
    "int_m20": eye(-20, look_z=9),
    "int_20": eye(20, look_z=7),
    "int_70": eye(70, look_z=7),
    "int_110": eye(110, look_z=9),
    "int_150": eye(150, look_z=12),
    "int_190": eye(190, look_z=4),
    "int_70_up": dict(pos=(0, 70, 3), look=(2, 100, 22), fov=70),
    "int_wheel": dict(pos=(-2.5, 88, 3), look=(11, 104, 8), fov=62),
    "int_rot_up": dict(pos=(0, 132, 3), look=(0, 156, 40), fov=75),
    "int_rot_side": dict(pos=(-22, 140, 4), look=(6, 160, 16), fov=70),
    "int_cist_back": dict(pos=(3, 250, 3), look=(0, 186, 12), fov=62),
    "int_floor": dict(pos=(0, 40, 9), look=(0, 70, 0), fov=60),
    # set pieces
    "col_close": dict(pos=(-2.5, -26, 3), look=(-7.5, -19, 9), fov=70),
    "col_far": dict(pos=(16, -50, 6), look=(-2, -19, 13), fov=46),
    "col_up": dict(pos=(-4.4, -21.5, 1.7), look=(-7.5, -19, 19), fov=80),
    "tree": dict(pos=(-30, 118, 22), look=(0, 156, 22), fov=50),
    "tree_under": dict(pos=(0, 141, 3), look=(0, 156, 13), fov=75),
    "wheel": dict(pos=(-1.5, 91, 4), look=(12.5, 104, 7.6), fov=55),
    "petal_closed": dict(pos=(0, -44, 3), look=(0, -19, 9), fov=50),
    "petal_under": dict(pos=(0, -27, 3), look=(0, -19, 10), fov=80),
    "int_150_wing": dict(pos=(0, 150, 3), look=(40, 156, 9), fov=62),
    "int_170": eye(170, look_z=6),
    "int_210": eye(210, look_z=4),
    "cist_side": dict(pos=(-3, 200, 3), look=(14, 216, 4), fov=62),
    "petal_side": dict(pos=(-22, -34, 16), look=(0, -19, 9), fov=40),
    "pipes": dict(pos=(10, 232, 2.2), look=(14, 246, 0), fov=50),
}


def args_after_dashes():
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {}
    i = 0
    while i < len(a):
        if a[i].startswith("--"):
            k = a[i][2:]
            if i + 1 < len(a) and not a[i + 1].startswith("--"):
                out[k] = a[i + 1]
                i += 2
            else:
                out[k] = True
                i += 1
        else:
            i += 1
    return out


def leaf_atlas_image():
    """Use the real atlas if the other artist has delivered it, else paint a stand-in (preview only)."""
    real = C.TEXTURES / "leafcards.png"
    if real.exists():
        return bpy.data.images.load(str(real))
    import numpy as np

    n = 256
    img = np.zeros((n, n, 4), dtype=np.float32)
    rs = np.random.RandomState(4)
    yy, xx = np.mgrid[0:n, 0:n]

    def leaf(cx, cy, ln, wd, ang, col):
        dx, dy = xx - cx, yy - cy
        u = dx * math.cos(ang) + dy * math.sin(ang)
        v = -dx * math.sin(ang) + dy * math.cos(ang)
        m = ((u / ln) ** 2 + (v / (wd * (1.05 - np.clip(u / ln, -1, 1) * 0.6))) ** 2) < 1
        shade = 0.75 + 0.35 * np.clip(v / wd, -1, 1)
        for k in range(3):
            img[..., k] = np.where(m, col[k] * shade, img[..., k])
        img[..., 3] = np.where(m, 1.0, img[..., 3])

    half = n // 2
    # top-left (v 0.5..1): jade cluster; top-right: light cluster
    for (ox, col) in ((0, (0.10, 0.30, 0.14)), (half, (0.36, 0.52, 0.16))):
        for _ in range(26):
            a = rs.uniform(0, math.tau)
            r = rs.uniform(8, 44)
            leaf(ox + half / 2 + math.cos(a) * r, half + half / 2 + math.sin(a) * r, rs.uniform(14, 22), rs.uniform(5, 8), a + rs.uniform(-0.5, 0.5), [c * rs.uniform(0.75, 1.2) for c in col])
    # bottom-left: hanging vine, stem at the top edge
    for s in range(3):
        x0 = half * (0.3 + 0.2 * s)
        for k in range(14):
            y = half - 6 - k * 8.5
            x = x0 + math.sin(k * 0.8 + s) * 7
            leaf(x - 6, y, 8, 3.5, math.pi * 1.2, (0.12, 0.34, 0.15))
            leaf(x + 6, y - 3, 8, 3.5, -0.2 * math.pi, (0.16, 0.4, 0.17))
    # bottom-right: fern / blossom spray fanning up from the bottom centre
    for k in range(9):
        a = math.pi * (0.15 + 0.7 * k / 8)
        for t in range(3, 12):
            leaf(half + half / 2 + math.cos(a) * t * 9, 4 + math.sin(a) * t * 9, 7, 2.6, a + 1.2, (0.18, 0.42, 0.16))
            leaf(half + half / 2 + math.cos(a) * t * 9, 4 + math.sin(a) * t * 9, 7, 2.6, a - 1.2, (0.14, 0.36, 0.15))
    for _ in range(7):
        leaf(half + rs.uniform(30, 98), rs.uniform(60, 112), 4.5, 4.5, 0, (0.9, 0.4, 0.3))
    im = bpy.data.images.new("leafcards_preview", n, n, alpha=True)
    im.pixels = img.reshape(-1).tolist()
    im.pack()
    return im


def dress_leafcards():
    m = bpy.data.materials.get("LeafCard")
    if not m:
        return
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = leaf_atlas_image()
    mul = next((n for n in nt.nodes if n.type == "MIX_RGB"), None)
    if mul:
        nt.links.new(tex.outputs["Color"], mul.inputs[1])
    else:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    try:
        m.surface_render_method = "DITHERED"
    except Exception:
        pass
    m.use_backface_culling = False


def make_plain(name, color, rough=0.9):  # noqa: E302
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    return m


def dress(lod="0", proxy_shadows=False):
    sc = bpy.context.scene
    C.setup_preview(sky=(0.42, 0.66, 0.9), sun_strength=4.2)
    sun = bpy.data.lights["Sun"]
    sun.angle = math.radians(1.2)
    try:
        sc.eevee.use_shadows = True
        sc.eevee.taa_render_samples = 24
        sc.eevee.use_raytracing = False
        sc.eevee.shadow_ray_count = 1
        sc.eevee.shadow_step_count = 6
        sc.eevee.shadow_pool_size = "1024"
    except Exception as e:
        print("[preview] eevee settings:", e)
    # sky gradient
    w = sc.world
    nt = w.node_tree
    bg = next(n for n in nt.nodes if n.type == "BACKGROUND")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.93, 0.83, 0.66, 1)
    ramp.color_ramp.elements[1].position = 0.45
    ramp.color_ramp.elements[1].color = (0.30, 0.55, 0.86, 1)
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 0.75
    try:
        sc.view_settings.view_transform = "Standard"
        sc.view_settings.exposure = -0.35
    except Exception:
        pass
    dress_leafcards()
    # which nodes are visible
    for o in list(sc.objects):
        if o.type != "MESH":
            continue
        n = o.name
        suffix = n.rsplit("_", 1)[-1]
        show = suffix == "LOD0"
        if lod == "1":
            show = suffix == "LOD1" or (suffix == "LOD0" and (n[:-1] + "1") not in bpy.data.objects)
        if lod == "far":
            show = suffix == "FAR"
        if n.startswith("Glass_") and lod != "far":
            show = suffix == "LOD0"
        o.hide_render = not show
        if n.startswith("Water_"):
            show = lod != "far"
        if n.startswith("Glass_") or n.startswith("Water_"):
            o.visible_shadow = False
        if proxy_shadows:
            if suffix == "SHADOW" and n.startswith("Shell_"):
                o.hide_render = False
                o.visible_camera = False
                o.visible_diffuse = False
                o.visible_glossy = False
            elif n.startswith("Shell_"):
                o.visible_shadow = False
    # instance the set pieces (linked duplicates at their placements)
    suff = {"0": "LOD0", "1": "LOD1", "far": "LOD9"}[lod]
    for base, places in PLACE.items():
        src = bpy.data.objects.get(f"{base}_{suff}") or bpy.data.objects.get(f"{base}_LOD0")
        if src is None:
            continue
        kids = [o for o in sc.objects if o.name.startswith("Petal_")] if base == "PetalRing" else []
        for i, (loc, yaw) in enumerate(places):
            inst = bpy.data.objects.new(f"inst_{base}_{i}", src.data)
            sc.collection.objects.link(inst)
            inst.location = loc
            inst.rotation_euler = (0, 0, math.radians(yaw))
            for k in kids:
                ki = bpy.data.objects.new(f"inst_{k.name}_{i}", k.data)
                sc.collection.objects.link(ki)
                ki.parent = inst
                ki.matrix_basis = PETAL_REST.setdefault(k.name, k.matrix_basis.copy())
                ki["petal"] = k.name
        src.hide_render = True
        for k in kids:
            k.hide_render = True
    # stand-in runner's deck and ground (preview only)
    deck = make_plain("__deck", (0.62, 0.54, 0.4), 0.85)
    b = C.Builder()
    for (y0, y1) in ((-140, 196), (236, 300)):
        b.box("Paving", (0, (y0 + y1) / 2, -0.25), (6.6, y1 - y0, 0.5))
    for k in range(8):
        b.box("Paving", ((-1.4 if k % 2 else 1.4), 199 + k * 5, -0.75), (2.2, 2.6, 0.5))
    d = b.build("__PreviewDeck", smooth_angle=None)
    d.data.materials.clear()
    d.data.materials.append(deck)
    ground = make_plain("__ground", (0.42, 0.44, 0.27), 0.95)
    g = C.Builder()

    def inside(x, y):
        if abs(x) < 12.9 and -4.5 < y < 126:
            return True
        if abs(x) < 15.2 and -4.5 < y < 3.5:
            return True
        if x * x + (y - 156) ** 2 < 32.7 ** 2:
            return True
        if abs(x) < 85 and 144.5 < y < 167.5 and (abs(x) < 73 or (abs(x) - 73) ** 2 + (y - 156) ** 2 < 11.8 ** 2):
            return True
        if abs(x) < 50 and 184 < y < 264:
            return True
        if 12 < x < 21.2 and 96 < y < 108:
            return True
        return False

    step = 4.0
    x = -400.0
    while x < 400:
        y = -500.0
        while y < 700:
            big = abs(x) > 120 or y < -60 or y > 300
            s = 40.0 if big else step
            if big and (x % 40 or y % 40):
                y += step
                continue
            if not inside(x + s / 2, y + s / 2):
                g.add("Paving", [(x, y, -0.04), (x + s, y, -0.04), (x + s, y + s, -0.04), (x, y + s, -0.04)], [(0, 1, 2, 3)])
            y += step
        x += step
    go = g.build("__PreviewGround", smooth_angle=None)
    go.data.materials.clear()
    go.data.materials.append(ground)


PETAL_REST = {}


def set_petals(angle_deg):
    """Swing every petal instance about its own local +X (the hinge) from the modelled closed pose."""
    from mathutils import Matrix

    for o in bpy.context.scene.objects:
        if o.get("petal"):
            o.matrix_basis = PETAL_REST[o["petal"]] @ Matrix.Rotation(math.radians(angle_deg), 4, "X")


def main():
    a = args_after_dashes()
    blend = a.get("blend", str(C.GENERATED / "glasshouse.blend"))
    out = Path(a.get("out", str(OUT)))
    size = tuple(int(v) for v in a.get("size", "1280x720").split("x"))
    tag = a.get("tag", "")
    views = a.get("views", "sil385,ext_quarter,int_20,int_70")
    names = list(VIEWS.keys()) if views == "all" else views.split(",")
    if "cam" in a:  # ad-hoc view: --cam "x,y,z:lx,ly,lz:fov[:sil]"
        parts = a["cam"].split(":")
        VIEWS["cam"] = dict(pos=tuple(float(v) for v in parts[0].split(",")), look=tuple(float(v) for v in parts[1].split(",")), fov=float(parts[2]) if len(parts) > 2 else 60.0, sil=len(parts) > 3)
        names = ["cam"]
    bpy.ops.wm.open_mainfile(filepath=blend)
    dress(a.get("lod", "0"), bool(a.get("proxy-shadows", False)))
    if "petals" in a:
        set_petals(float(a["petals"]))
    for n in names:
        v = VIEWS[n]
        glass_hidden = []
        if v.get("sil"):
            for o in bpy.context.scene.objects:
                if o.name.startswith("__Preview") and not o.hide_render:
                    o.hide_render = True
                    glass_hidden.append(o)
        if v.get("noglass"):
            for o in bpy.context.scene.objects:
                if o.name.startswith("Glass_") and not o.hide_render:
                    o.hide_render = True
                    glass_hidden.append(o)
        sz = v.get("size", size)
        path = out / f"{n}{('_' + tag) if tag else ''}.png"
        C.render(path, v["pos"], v["look"], v.get("fov", 60.0), sz, silhouette=bool(v.get("sil")))
        for o in glass_hidden:
            o.hide_render = False
        print("[preview] wrote", path)


if __name__ == "__main__":
    main()
