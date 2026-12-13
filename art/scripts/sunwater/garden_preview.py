"""Preview scene and cameras for the garden (never exported): the artist's eyes.

Mimics the game: the leaf cards do not cast shadows, `Tree_SHADOW` does (and is hidden from the camera),
the atlas is sampled with alpha on the `LeafCard` material. Cameras follow the brief:
  home    (4.0, -6, 1.75) looking down-track
  chase   5.6 m behind the runner, 3 m up, looking +Y, horizontal FOV 90 (1280 x 720)
  phone   6.2 m behind, 6 m up, pitched down 24 deg, vertical FOV 75 (390 x 844)
"""
from __future__ import annotations

import math
from pathlib import Path

import bpy
from mathutils import Vector

from . import common as C

VFOV_LANDSCAPE = math.degrees(2 * math.atan(math.tan(math.radians(45)) * 720 / 1280))  # 58.7


def _pv_mat(name, rgb, rough=0.9):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    return m


def leaf_preview_material() -> None:
    """Sample the atlas (colour x Col, alpha) on LeafCard. Call AFTER export: the GLB must not embed it."""
    m = C.mat("LeafCard")
    nt = m.node_tree
    if any(n.type == "TEX_IMAGE" for n in nt.nodes):
        return
    img = bpy.data.images.load(str(C.TEXTURES / "leafcards.png"))
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    mul = next(n for n in nt.nodes if n.type == "MIX_RGB")
    nt.links.new(tex.outputs["Color"], mul.inputs[1])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    try:
        bsdf.inputs["Subsurface Weight"].default_value = 0.0
    except Exception:
        pass
    m.surface_render_method = "DITHERED"
    m.use_backface_culling = False
    # a little translucency, like the game's foliage lighting
    try:
        bsdf.inputs["Transmission Weight"].default_value = 0.0
    except Exception:
        pass


def bark_preview_material() -> None:
    """Put bark_n.png on Bark (1.5 m repeat on the tube UVs) so the previews show what the game's bark
    shader will add. Call AFTER export."""
    m = C.mat("Bark")
    nt = m.node_tree
    if any(n.type == "NORMAL_MAP" for n in nt.nodes):
        return
    img = bpy.data.images.load(str(C.TEXTURES / "bark_n.png"), check_existing=True)
    img.colorspace_settings.name = "Non-Color"
    uv = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1 / 1.5, 1 / 1.5, 1)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nm = nt.nodes.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 1.0
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    nt.links.new(uv.outputs["UV"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], nm.inputs["Color"])
    nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])


def setup(sun_strength=3.4, sky=(0.36, 0.62, 0.95), sky_strength=0.55) -> None:
    C.setup_preview(sky=sky, sun_strength=sun_strength)
    sc = bpy.context.scene
    bg = next(n for n in sc.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[1].default_value = sky_strength
    sun = bpy.data.objects["PreviewSun"]
    sun.data.angle = math.radians(1.6)
    sc.view_settings.view_transform = "Standard"  # saturated, like the game's output
    try:
        sc.eevee.taa_render_samples = 24
    except Exception:
        pass


def dressing(bridge=True) -> list[bpy.types.Object]:
    """Lawn, deck, the Y = 60 hurdle, a runner proxy at Y = 0. Preview only."""
    out = []
    b = C.Builder()
    b.box("Paving", (0, 40, -0.25), (6.6, 160, 0.5))
    deck = b.build("pv_Deck", smooth_angle=None)
    out.append(deck)
    b = C.Builder()
    b.box("Paving", (0, 40, -0.3), (400, 400, 0.5))
    lawn = b.build("pv_Lawn", smooth_angle=None)
    lawn.data.materials.clear()
    lawn.data.materials.append(_pv_mat("pv_lawn", (0.20, 0.30, 0.10)))
    out.append(lawn)
    b = C.Builder()
    b.box("LimestoneCarved", (0, 60, 0.45), (2.2, 0.5, 0.9))
    out.append(b.build("pv_Hurdle", bevel=0.04))
    b = C.Builder()
    b.tube("CoralFabric", [(0, 0, 0.0), (0, 0, 0.9), (0, 0, 1.45)], [0.22, 0.26, 0.2], sides=8)
    b.tube("Paving", [(0, 0, 1.45), (0, 0, 1.78)], [0.16, 0.14], sides=8)
    out.append(b.build("pv_Runner"))
    return out


def place(src: bpy.types.Object, loc, rot_z=0.0, scale=(1, 1, 1)) -> bpy.types.Object:
    """A linked preview instance of an exported node at its place in the garden."""
    o = bpy.data.objects.new("pv_" + src.name, src.data)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (0, 0, rot_z)
    o.scale = scale
    return o


def chase(y):
    return (0, y - 5.6, 3.0), (0, y + 40, 3.0)


def phone(y):
    p = Vector((0, y - 6.2, 6.0))
    a = math.radians(24)
    return tuple(p), tuple(p + Vector((0, math.cos(a), -math.sin(a))) * 30)


def home():
    return (3.4, -6.0, 1.75), (2.8, 40.0, 4.2)


def home_phone():
    return (2.4, -7.4, 2.1), (1.4, 40.0, 4.2)


def render_views(outdir: Path, tag: str, ys=(0, 20, 40, 60), portrait=True, landscape=True) -> list[Path]:
    paths = []
    if landscape:
        C.render(outdir / f"{tag}_trunk.png", (-1.5, 13.0, 2.0), (-12.0, 27.0, 5.0), 60.0, (1280, 720))
        p = outdir / f"{tag}_home.png"
        C.render(p, *home(), VFOV_LANDSCAPE, (1280, 720))
        paths.append(p)
        for y in ys:
            p = outdir / f"{tag}_chase_{y:03d}.png"
            C.render(p, *chase(y), VFOV_LANDSCAPE, (1280, 720))
            paths.append(p)
    if portrait:
        p = outdir / f"{tag}_home_portrait.png"
        C.render(p, *home_phone(), 75.0, (390, 844))
        paths.append(p)
        for y in ys:
            p = outdir / f"{tag}_phone_{y:03d}.png"
            C.render(p, *phone(y), 75.0, (390, 844))
            paths.append(p)
    return paths


def render_top_shadow(path: Path, hide: list[bpy.types.Object]) -> None:
    """Top-down orthographic view of the ground with the real sun shadows (casters hidden from camera)."""
    sc = bpy.context.scene
    saved = [(o, o.visible_camera) for o in hide]
    for o in hide:
        o.visible_camera = False
    cam = bpy.data.objects.get("PreviewTop")
    if cam is None:
        cam = bpy.data.objects.new("PreviewTop", bpy.data.cameras.new("PreviewTop"))
        sc.collection.objects.link(cam)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 130.0
    cam.data.clip_end = 500
    cam.location = (-5.0, 35.0, 200.0)
    cam.rotation_euler = (0, 0, -math.pi / 2)  # +Y (down-track) to the right of the picture
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = 1560, 840
    sc.render.filepath = str(path)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.render.render(write_still=True)
    for o, v in saved:
        o.visible_camera = v


def render_silhouette(path: Path, cam_pos, look_at, vfov, size, hide: list[bpy.types.Object]) -> None:
    """Black-on-white silhouette that respects the leaf cards' alpha (common.render(silhouette=True)
    fills the card quads solid)."""
    sc = bpy.context.scene
    black = bpy.data.materials.get("__silA") or bpy.data.materials.new("__silA")
    black.use_nodes = True
    nt = black.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs[0].default_value = (0, 0, 0, 1)
    nt.links.new(em.outputs[0], out.inputs[0])
    leaf = bpy.data.materials.get("__silLeaf") or bpy.data.materials.new("__silLeaf")
    leaf.use_nodes = True
    nt = leaf.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    try:
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
    except Exception:
        pass
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(C.TEXTURES / "leafcards.png"), check_existing=True)
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    leaf.surface_render_method = "DITHERED"
    leaf.use_backface_culling = False
    saved = []
    saved_mats = []  # per MESH: instances share their mesh, and with it the material slots
    seen = set()
    for o in sc.objects:
        if o.type != "MESH":
            continue
        saved.append((o, o.hide_render))
        if o in hide:
            o.hide_render = True
        me = o.data
        if me.name in seen:
            continue
        seen.add(me.name)
        saved_mats.append((me, list(me.materials)))
        for i, m_ in enumerate(me.materials):
            me.materials[i] = leaf if (m_ and m_.name == "LeafCard") else black
    bg = next(n for n in sc.world.node_tree.nodes if n.type == "BACKGROUND")
    old = (tuple(bg.inputs[0].default_value), bg.inputs[1].default_value)
    bg.inputs[0].default_value = (1, 1, 1, 1)
    bg.inputs[1].default_value = 1.0
    sun = bpy.data.objects.get("PreviewSun")
    e = sun.data.energy
    sun.data.energy = 0.0
    vt, look = sc.view_settings.view_transform, sc.view_settings.look
    sc.view_settings.view_transform = "Standard"
    C.render(path, cam_pos, look_at, vfov, size)
    sc.view_settings.view_transform = vt
    try:
        sc.view_settings.look = look
    except Exception:
        pass
    sun.data.energy = e
    bg.inputs[0].default_value = old[0]
    bg.inputs[1].default_value = old[1]
    for o, hr in saved:
        o.hide_render = hr
    for me, mats_ in saved_mats:
        for i, m_ in enumerate(mats_):
            me.materials[i] = m_
