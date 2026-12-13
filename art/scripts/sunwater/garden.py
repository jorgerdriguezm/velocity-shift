"""Sunwater garden: the monumental tree, root walls, rill + railing, exit gate, rock towers, dressing.

    blender --background --factory-startup --python-exit-code 1 --python art/scripts/sunwater/garden.py
        [-- --only tree,walls,rill,gate,rocks,kit] [--shots scene,parts,rocks,kit,lods,top,sil] [--tag r1]
        [--no-export] [--no-tex]

Writes public/models/garden.glb (+ manifest fragment) and art/generated/garden.blend when everything is
built (no --only), and with --shots the preview renders in shots/sunwater/art/garden/.
"""
from __future__ import annotations

import math
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bpy  # noqa: E402

from sunwater import common as C  # noqa: E402
from sunwater import garden_parts as GP  # noqa: E402
from sunwater import garden_preview as PV  # noqa: E402
from sunwater import garden_scenery as GS  # noqa: E402
from sunwater import garden_tree as GT  # noqa: E402
from sunwater import textures_leaf as TL  # noqa: E402

SHOTS = C.ROOT / "shots" / "sunwater" / "art" / "garden"

BUDGET = {
    "Tree_Trunk_LOD0": 22000, "Tree_Trunk_LOD1": 6000, "Tree_Canopy_LOD0": 26000, "Tree_Canopy_LOD1": 7000, "Tree_SHADOW": 3000,
    "RootWall_A_LOD0": 9000, "RootWall_A_LOD1": 2500, "RootWall_B_LOD0": 9000, "RootWall_B_LOD1": 2500,
    "RillRail_LOD0": 2400, "RillRail_LOD1": 500, "ExitGate_LOD0": 9000, "ExitGate_LOD1": 2500,
    "RockTower_A_LOD0": 4000, "RockTower_B_LOD0": 4000, "RockTower_C_LOD0": 4000,
    "RockTower_A_LOD1": 1000, "RockTower_B_LOD1": 1000, "RockTower_C_LOD1": 1000,
    "HangingVine_A_LOD0": 900, "HangingVine_B_LOD0": 900, "Fern_A_LOD0": 900, "Fern_B_LOD0": 900,
    "FlowerBed_A_LOD0": 900, "Shrub_Jade_A_LOD0": 900, "Shrub_Jade_B_LOD0": 900,
}

# Where the preview (and, I suggest, the game) stands the pieces in the garden frame.
PLACE = {
    "RootWall_A": ((-6.6, 30.0, 0.0), 0.0),
    "RootWall_B": ((6.6, 50.0, 0.0), math.pi),
    "ExitGate": ((0.0, 92.0, 0.0), 0.0),
}
RILL_X = 4.75
VINES = [((-6.45, 35.2, 4.2), -math.pi / 2), ((6.45, 50.2, 3.06), math.pi / 2)]  # (anchor, rotZ): +Y of the vine points out of the wall
SHAFT_H = 14.0  # height at which the manifest reports the canopy gaps

ALL = ("tree", "walls", "rill", "gate", "rocks", "kit")


def _args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    opt = {"only": None, "shots": [], "tag": "garden", "export": True, "tex": True}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--only":
            opt["only"] = argv[i + 1].split(",")
            i += 1
        elif a == "--shots":
            opt["shots"] = argv[i + 1].split(",")
            i += 1
        elif a == "--tag":
            opt["tag"] = argv[i + 1]
            i += 1
        elif a == "--no-export":
            opt["export"] = False
        elif a == "--no-tex":
            opt["tex"] = False
        i += 1
    return opt


def build_tree():
    t0 = time.time()
    tree = GT.Tree()
    tree.report()
    trunk0 = GT.build_trunk(tree, 0, "Tree_Trunk_LOD0")
    trunk1 = GT.build_trunk(tree, 1, "Tree_Trunk_LOD1")
    for o in (trunk0, trunk1):
        GT.finish_bark(o)
    C.bake_ao([trunk0], samples=20, distance=3.0, strength=0.5, floor=0.5, ground_z=0.0)
    C.bake_ao([trunk1], samples=16, distance=3.0, strength=0.5, floor=0.5, ground_z=0.0)
    can0 = GT.build_canopy(tree, 0, "Tree_Canopy_LOD0", card_budget=6300)
    can1 = GT.build_canopy(tree, 1, "Tree_Canopy_LOD1", card_budget=2000)
    shadow = GT.build_shadow(tree, "Tree_SHADOW")
    print(f"[garden] tree built in {time.time() - t0:.1f}s")
    return [trunk0, trunk1, can0, can1, shadow]


def build_walls():
    out = []
    for lod in (0, 1):
        a = GP.build_root_wall_a(lod, f"RootWall_A_LOD{lod}")
        GP.finish_wall(a, 5.0, 2)
        b = GP.build_root_wall_b(lod, f"RootWall_B_LOD{lod}")
        GP.finish_wall(b, 3.2, 9)
        C.bake_ao([a], samples=18, distance=1.6, strength=0.7, floor=0.35, ground_z=0.0)
        C.bake_ao([b], samples=18, distance=1.6, strength=0.7, floor=0.35, ground_z=0.0)
        out += [a, b]
    return out


def build_rill():
    out = []
    for lod in (0, 1):
        o = GP.build_rill(lod, f"RillRail_LOD{lod}")
        GP.finish_rill(o)
        if lod == 0:
            C.bake_ao([o], samples=14, distance=0.6, strength=0.6, floor=0.45, ground_z=0.0)
        _unshade(o, {"Water"})
        out.append(o)
    return out


def _unshade(obj, materials):
    """Water / glow must not carry baked occlusion or tint: reset their `Col` to white."""
    me = obj.data
    names = [s.material.name if s.material else "" for s in obj.material_slots]
    col = me.color_attributes["Col"]
    for p in me.polygons:
        if names[p.material_index] in materials:
            for li in p.loop_indices:
                col.data[li].color = (1, 1, 1, 1)


def build_gate():
    out = []
    for lod in (0, 1):
        o = GP.build_exit_gate(lod, f"ExitGate_LOD{lod}")
        GP.finish_gate(o)
        C.bake_ao([o], samples=16, distance=1.6, strength=0.65, floor=0.4, ground_z=0.0)
        _unshade(o, {"Glow"})
        out.append(o)
    out.append(GP.build_exit_gate_shadow("ExitGate_SHADOW"))
    return out


def build_rocks():
    out = []
    for name in ("RockTower_A", "RockTower_B", "RockTower_C"):
        h = GS.TOWERS[name][0][0]
        for lod in (0, 1):
            o = GS.build_rock_tower(name, lod)
            o.name = o.data.name = f"{name}_LOD{lod}"
            GS.finish_rock(o, h)
            C.bake_ao([o], samples=12, distance=14.0, strength=0.5, floor=0.5)
            out.append(o)
    return out


def build_kit():
    return [
        GS.build_hanging_vine("HangingVine_A_LOD0", 2.0, 6.0, 4),
        GS.build_hanging_vine("HangingVine_B_LOD0", 3.0, 12.0, 9),
        GS.build_fern("Fern_A_LOD0", 2, 11, 1.2, 1.3),
        GS.build_fern("Fern_B_LOD0", 6, 15, 1.4, 1.38),
        GS.build_flower_bed("FlowerBed_A_LOD0", 3),
        GS.build_shrub("Shrub_Jade_A_LOD0", 1.5, 5),
        GS.build_shrub("Shrub_Jade_B_LOD0", 2.5, 8),
    ]


STONE = {"Limestone", "LimestoneCarved", "LimestoneDark", "TileDeep", "TileTurquoise", "TileCream", "Paving", "Rock"}


def _box_uv(obj) -> None:
    """World-scale box projection for faces without explicit UVs, like common.box_uv but with a stable
    choice of axis: common.box_uv takes the largest normal component, which flips from run to run on
    faces lying at exactly 45 degrees (diamond tiles, chamfers) and made the GLB differ between builds."""
    me = obj.data
    uvl = me.uv_layers.active or me.uv_layers.new(name="UVMap")
    names = [sl.material.name if sl.material else "" for sl in obj.material_slots]
    for p in me.polygons:
        loops = list(p.loop_indices)
        # masonry never carries explicit UVs here, but the bevel modifier leaves arbitrary (and not
        # repeatable) UVs on its corner triangles: always project those materials
        stone = names[p.material_index] in STONE if names else False
        if not stone and any(abs(uvl.data[li].uv[0]) > 1e-9 or abs(uvl.data[li].uv[1]) > 1e-9 for li in loops):
            continue
        n = [abs(c) for c in p.normal]
        top = max(n)
        ax = next(i for i in (2, 0, 1) if n[i] >= top - 1e-3)  # ties go to Z, then X, then Y
        for li in loops:
            co = me.vertices[me.loops[li].vertex_index].co
            uvl.data[li].uv = (co.x, co.y) if ax == 2 else (co.y, co.z) if ax == 0 else (co.x, co.z)


BUILDERS = {"tree": build_tree, "walls": build_walls, "rill": build_rill, "gate": build_gate, "rocks": build_rocks, "kit": build_kit}


def build(opt=None):
    opt = opt or {"only": None, "shots": [], "tag": "garden", "export": True, "tex": True}
    only = opt["only"]
    C.reset_scene()
    if opt["tex"]:
        TL.build(SHOTS)
    objs = []
    for key in ALL:
        if only is None or key in only:
            t0 = time.time()
            got = BUILDERS[key]()
            objs += got
            print(f"[garden] {key}: {len(got)} nodes in {time.time() - t0:.1f}s")
    for o in objs:
        if not o.name.endswith("_SHADOW"):
            _box_uv(o)
    over = []
    for o in objs:
        n = C.tri_count(o)
        lim = BUDGET.get(o.name)
        flag = ""
        if lim and n > lim:
            flag = f"  OVER BUDGET ({lim})"
            over.append(o.name)
        print(f"[garden] {o.name:22s} {n:6d} tris{flag}")
    extra = {"suggestedPlacement": {k: {"position": list(v[0]), "rotZ": v[1]} for k, v in PLACE.items()}, "overBudget": over,
             "vineAnchors": [{"position": list(p), "rotZ": r} for p, r in VINES], "rillX": RILL_X}
    shadow = next((o for o in objs if o.name == "Tree_SHADOW"), None)
    if shadow is not None:
        pools = GT.shadow_map([shadow], SHOTS / f"{opt['tag']}_shadowmap.png")
        print(f"[garden] sun pools on the centre lanes (Y ranges): {pools}")
        extra["sunPools"] = [[round(a, 1), round(b, 1)] for a, b in pools]
        shafts = []
        for a, b in pools:
            if a < 5.0 or b - a > 12.0:
                continue  # the open start and the open sky beyond the crown are not shafts
            yc = (a + b) / 2
            gx, gy = -GT.SX * SHAFT_H, yc - GT.SY * SHAFT_H  # the point of the canopy the sun passes on its way to the pool
            shafts.append({"garden": [round(gx, 2), round(gy, 2), SHAFT_H], "three": {"x": round(gx, 2), "y": SHAFT_H, "z": round(-gy, 2)}, "r": round(min(3.0, (b - a) * 0.5), 2), "poolY": [round(a, 1), round(b, 1)]})
        extra["canopyGaps"] = shafts
    if opt["export"] and only is None:
        path = C.export_glb("garden", objs)
        C.write_manifest(
            "garden",
            path,
            "art/scripts/sunwater/garden.py",
            notes="Garden frame: origin on the path centre line at the runner's start, +Y down-track (glTF -Z). "
            "Tree_* nodes share that origin. RootWall_A/B: pivot at the path-side foot centre, face looking local +X (B takes a half turn on the right-hand side). "
            "RillRail: 8 m module, pivot at its start on the trough centre line, railing on local +X, water flows toward local +Y. "
            "HangingVine_*: pivot top centre, hangs -Z, local +Y points out of the wall. sunPools / canopyGaps: measured from Tree_SHADOW projected along the sun. "
            "ExitGate: pivot on the centre line. RockTower_*: pivot at the base centre. Kit pieces: pivot at the base / top attachment.",
            extra=extra,
        )
        C.save_blend("garden")
    if opt["shots"]:
        shots(opt, objs)
    return objs


# ------------------------------------------------------------------------------------------------
# previews


def _stage(objs):
    """Stand the pieces in the garden for the runner's-eye views. Returns preview-only objects."""
    by = {o.name: o for o in objs}
    extra = PV.dressing()
    for o in objs:
        o.hide_render = True  # exported nodes sit on their pivots; the placed instances are what we look at
    inst = []

    def put(name, loc, rot=0.0, scale=(1, 1, 1)):
        if name in by:
            inst.append(PV.place(by[name], loc, rot, scale))
            return inst[-1]

    for n in ("Tree_Trunk_LOD0", "Tree_Canopy_LOD0", "Tree_SHADOW"):
        put(n, (0, 0, 0))
    for key, (loc, rot) in PLACE.items():
        put(key + "_LOD0", loc, rot)
    put("ExitGate_SHADOW", PLACE["ExitGate"][0])
    for k in range(-3, 11):
        y0 = k * 8.0 + 2.0  # the game's chain: modules start at Y = -22, -14 ... 82
        if y0 not in (26.0, 34.0):  # left run broken where RootWall_A stands
            put("RillRail_LOD0", (-RILL_X, y0, 0))
        if y0 not in (42.0, 50.0):  # right run (half-turned modules) broken at RootWall_B
            put("RillRail_LOD0", (RILL_X, y0 + 8.0, 0), math.pi)
    put("RockTower_C_LOD0", (150.0, 470.0, -40.0))
    put("RockTower_B_LOD0", (-95.0, 380.0, -40.0))
    put("RockTower_A_LOD0", (70.0, 300.0, -40.0))
    # dressing
    for loc, rot in VINES:
        put("HangingVine_A_LOD0", loc, rot)
    for (n, x, y, r) in (("Fern_A_LOD0", -6.3, 20.2, 0.3), ("Fern_B_LOD0", -6.4, 39.4, 1.2), ("Fern_A_LOD0", -6.2, 41.2, 2.0), ("Fern_B_LOD0", 6.3, 16.8, 0.5), ("Fern_A_LOD0", 6.2, 5.2, 2.2),
                         ("Shrub_Jade_B_LOD0", 8.6, 20.5, 0.0), ("Shrub_Jade_A_LOD0", 7.0, 18.6, 1.0), ("Shrub_Jade_A_LOD0", -7.0, 44.0, 2.0), ("Shrub_Jade_B_LOD0", -8.6, 47.0, 0.7),
                         ("Shrub_Jade_A_LOD0", 6.9, 30.0, 0.4), ("FlowerBed_A_LOD0", 6.6, 26.0, math.pi / 2), ("FlowerBed_A_LOD0", 6.6, 36.0, math.pi / 2), ("Shrub_Jade_B_LOD0", 8.4, 62.0, 2.0),
                         ("FlowerBed_A_LOD0", -6.6, 54.0, math.pi / 2), ("Fern_B_LOD0", 6.3, 41.0, 0.2), ("Shrub_Jade_A_LOD0", 6.9, 68.0, 0.2), ("Shrub_Jade_B_LOD0", -7.8, 66.0, 1.1), ("Fern_A_LOD0", -6.3, 60.0, 0.0),
                         ("Fern_B_LOD0", 6.2, 57.6, 1.9), ("Fern_A_LOD0", 6.1, 44.2, 0.9)):
        put(n, (x, y, 0), r)
    for o in inst:
        n = o.name
        if n.endswith("_SHADOW"):
            o.visible_camera = False
        if "Canopy" in n:
            o.visible_shadow = False
    return extra, inst


def _studio(src_objs, spacing, origin=(5000.0, 0.0, 0.0)):
    out = []
    for i, o in enumerate(src_objs):
        out.append(PV.place(o, (origin[0] + i * spacing, origin[1], origin[2])))
    return out


def shots(opt, objs):
    tag = opt["tag"]
    want = set(opt["shots"])
    PV.leaf_preview_material()
    PV.bark_preview_material()
    PV.setup()
    by = {o.name: o for o in objs}
    extra, inst = _stage(objs)
    shadow_inst = [o for o in inst if o.name.endswith("_SHADOW")]
    if "scene" in want:
        PV.render_views(SHOTS, tag)
    if "parts" in want:
        C.render(SHOTS / f"{tag}_wall_a.png", (0.6, 21.5, 1.9), (-6.6, 30.6, 2.3), 62.0, (1280, 720))
        C.render(SHOTS / f"{tag}_wall_a_front.png", (2.5, 30.5, 2.6), (-6.6, 30.5, 2.3), 62.0, (1280, 720))
        C.render(SHOTS / f"{tag}_wall_b.png", (-0.8, 41.5, 1.8), (6.6, 50.0, 1.3), 60.0, (1280, 720))
        C.render(SHOTS / f"{tag}_wall_b_front.png", (-1.5, 50.0, 2.2), (6.6, 50.0, 1.4), 60.0, (1280, 720))
        C.render(SHOTS / f"{tag}_rill.png", (-1.2, 3.2, 1.6), (-4.7, 8.6, 0.5), 50.0, (1280, 720))
        C.render(SHOTS / f"{tag}_gate.png", (0.0, 70.0, 3.0), (0.0, 92.0, 6.4), 58.7, (1280, 720))
        C.render(SHOTS / f"{tag}_gate_side.png", (-9.0, 80.0, 2.2), (0.5, 92.0, 6.6), 62.0, (1280, 720))
    if "top" in want:
        PV.render_top_shadow(SHOTS / f"{tag}_top_shadow.png", [o for o in inst if not o.name.endswith("_SHADOW")])
    if "sil" in want:
        hide = extra + shadow_inst
        PV.render_silhouette(SHOTS / f"{tag}_sil_side.png", (95, 30, 12), (-9, 30, 15), 40, (1280, 720), hide)
        PV.render_silhouette(SHOTS / f"{tag}_sil_start.png", (2.0, -30, 2.0), (-6, 30, 14), 62, (1280, 720), hide)
        PV.render_silhouette(SHOTS / f"{tag}_sil_chase_000.png", *PV.chase(0), PV.VFOV_LANDSCAPE, (1280, 720), [extra[1]] + shadow_inst)
        PV.render_silhouette(SHOTS / f"{tag}_sil_chase_020.png", *PV.chase(20), PV.VFOV_LANDSCAPE, (1280, 720), [extra[1]] + shadow_inst)
    # --- studio shots: placed far from the garden, against the sky
    if "rocks" in want and "RockTower_A_LOD0" in by:
        st = _studio([by["RockTower_A_LOD0"], by["RockTower_B_LOD0"], by["RockTower_C_LOD0"]], 62.0, origin=(5000.0, 300.0, 0.0))
        sc = bpy.context.scene
        bg = next(n for n in sc.world.node_tree.nodes if n.type == "BACKGROUND")
        old = (tuple(bg.inputs[0].default_value), bg.inputs[1].default_value)
        bg.inputs[0].default_value = (0.72, 0.93, 0.90, 1)  # bright turquoise haze
        bg.inputs[1].default_value = 1.0
        C.render(SHOTS / f"{tag}_rocks_backlit_300m.png", (5062.0, 0.0, 30.0), (5062.0, 300.0, 72.0), 34.0, (1280, 720))
        bg.inputs[0].default_value, bg.inputs[1].default_value = old
        PV.render_silhouette(SHOTS / f"{tag}_rocks_sil.png", (5062.0, 0.0, 30.0), (5062.0, 300.0, 72.0), 34.0, (1280, 720), [])
        st1 = _studio([by["RockTower_A_LOD0"], by["RockTower_A_LOD1"], by["RockTower_B_LOD0"], by["RockTower_B_LOD1"], by["RockTower_C_LOD0"], by["RockTower_C_LOD1"]], 40.0, origin=(7000.0, 300.0, 0.0))
        C.render(SHOTS / f"{tag}_rocks_lods_side.png", (7230.0, 120.0, 60.0), (7100.0, 300.0, 66.0), 46.0, (1280, 720))
    if "kit" in want and "Fern_A_LOD0" in by:
        names = ["HangingVine_A_LOD0", "HangingVine_B_LOD0", "Fern_A_LOD0", "Fern_B_LOD0", "FlowerBed_A_LOD0", "Shrub_Jade_A_LOD0", "Shrub_Jade_B_LOD0"]
        xs = [0.0, 3.4, 7.2, 9.8, 13.2, 16.6, 20.0]
        for n, x in zip(names, xs):
            z = 6.4 if n.startswith("HangingVine_A") else 12.2 if n.startswith("HangingVine_B") else 0.0
            PV.place(by[n], (9000.0 + x, 0.0 if z == 0 else -1.2, z), 0.0)
        b = C.Builder()
        b.box("Paving", (9010.0, 0, -0.1), (40, 14, 0.2))
        b.box("Limestone", (9001.7, -1.8, 6.2), (7.0, 1.2, 12.4))
        b.build("pv_kit_floor", smooth_angle=None)
        C.render(SHOTS / f"{tag}_kit.png", (9010.5, 17.0, 4.2), (9010.5, 0.0, 3.4), 40.0, (1280, 720))
        C.render(SHOTS / f"{tag}_kit_close.png", (9013.5, 7.5, 2.4), (9013.5, 0.0, 0.9), 50.0, (1280, 720))
    if "lods" in want:
        def pair(a, b_, dx, cam, look, fov, fname, base=(11000.0, 0.0, 0.0), idx=[0]):
            ox = base[0] + idx[0] * 400.0
            idx[0] += 1
            for n in a:
                if n in by:
                    PV.place(by[n], (ox, 0, 0))
            for n in b_:
                if n in by:
                    PV.place(by[n], (ox + dx, 0, 0))
            C.render(SHOTS / f"{tag}_{fname}.png", (ox + cam[0], cam[1], cam[2]), (ox + look[0], look[1], look[2]), fov, (1280, 720))

        if "Tree_Trunk_LOD0" in by:
            pair(["Tree_Trunk_LOD0", "Tree_Canopy_LOD0"], ["Tree_Trunk_LOD1", "Tree_Canopy_LOD1"], 62.0, (22.0, -420.0, 60.0), (22.0, 30.0, 14.0), 15.0, "lod_tree")
        if "RootWall_A_LOD0" in by:
            ox = 13000.0
            PV.place(by["RootWall_A_LOD0"], (ox, 0, 0))
            PV.place(by["RootWall_A_LOD1"], (ox, 16.0, 0))
            PV.place(by["RootWall_B_LOD0"], (ox, 30.0, 0))
            PV.place(by["RootWall_B_LOD1"], (ox, 42.0, 0))
            g = C.Builder()
            g.box("Paving", (ox, 20, -0.1), (30, 70, 0.2))
            g.build("pv_lod_floor", smooth_angle=None)
            C.render(SHOTS / f"{tag}_lod_walls.png", (ox + 30.0, 20.0, 9.0), (ox, 20.0, 2.0), 62.0, (1280, 720))
        if "ExitGate_LOD0" in by:
            ox = 15000.0
            PV.place(by["ExitGate_LOD0"], (ox, 0, 0))
            PV.place(by["ExitGate_LOD1"], (ox + 16.0, 0, 0))
            PV.place(by["RillRail_LOD0"], (ox + 26.0, -4, 0))
            PV.place(by["RillRail_LOD1"], (ox + 29.0, -4, 0))
            g = C.Builder()
            g.box("Paving", (ox + 12, 0, -0.1), (60, 30, 0.2))
            g.build("pv_lod_floor2", smooth_angle=None)
            C.render(SHOTS / f"{tag}_lod_gate_rill.png", (ox + 12.0, -30.0, 5.0), (ox + 12.0, 0.0, 6.0), 56.0, (1280, 720))


if __name__ == "__main__":
    build(_args())
