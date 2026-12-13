"""Proportions, skeleton and palette of the explorer (metres, Blender axes: +X her right, +Y forward, +Z up)."""
import math

from mathutils import Vector

from .kit import hexlin

HEIGHT = 1.5  # top of the hat crown in the rest pose: the loader normalises to this

# ---- joints ---------------------------------------------------------------------------------
ANKLE_Z = 0.085
KNEE_Z = 0.46
HIP_Z = 0.84
HIP_X = 0.085
BALL_Y = 0.118
BALL_Z = 0.026
TOE_Y = 0.205
HIPS_Z = 0.86
SPINE_Z = 0.96
CHEST_Z = 1.07
NECK_Z = 1.255
HEAD_Z = 1.31
SHOULDER_X = 0.165
SHOULDER_Z = 1.222
ARM_REST = math.radians(22.0)  # A-pose: arm angle from vertical
UPPER = 0.245
FORE = 0.225
HAND = 0.09
THIGH = HIP_Z - KNEE_Z
SHIN = KNEE_Z - ANKLE_Z
HEAD_C = Vector((0.0, 0.004, 1.366))  # centre of the skull

SCARF_N = 6
SCARF_SEG = 0.12


def arm_dir(side):
    """Rest direction of the arm (side: +1 her right, -1 her left)."""
    return Vector((side * math.sin(ARM_REST), 0.0, -math.cos(ARM_REST)))


def scarf_rest_points():
    """Rest path of the scarf tail: knotted at the right of the nape, streaming back and to her right."""
    p = Vector((0.045, -0.088, 1.292))
    pts = [p.copy()]
    for i in range(SCARF_N):
        u = i / (SCARF_N - 1)
        # back (-Y), drifting right, sagging a little and then lifting at the tip: a wind-swept S.
        d = Vector((0.36 + 0.10 * math.sin(u * 2.4), -1.0, -0.30 + 0.42 * u + 0.10 * math.sin(u * 3.1))).normalized()
        p = p + d * SCARF_SEG
        pts.append(p.copy())
    return pts


def bones():
    """[(name, head, tail, parent)] in parent-first order."""
    out = [
        ("Root", (0, 0, 0), (0, 0, 0.2), None),
        ("Hips", (0, 0, HIPS_Z), (0, 0, SPINE_Z), "Root"),
        ("Spine", (0, 0, SPINE_Z), (0, 0, CHEST_Z), "Hips"),
        ("Chest", (0, 0, CHEST_Z), (0, 0, NECK_Z), "Spine"),
        ("Neck", (0, 0, NECK_Z), (0, 0.004, HEAD_Z), "Chest"),
        ("Head", (0, 0.004, HEAD_Z), (0, 0.004, HEIGHT), "Neck"),
    ]
    for side, s in ((1, "R"), (-1, "L")):
        sh = Vector((side * SHOULDER_X, 0.0, SHOULDER_Z))
        d = arm_dir(side)
        el = sh + d * UPPER
        wr = el + d * FORE
        out += [
            (f"Clavicle_{s}", (side * 0.03, 0.0, SHOULDER_Z - 0.008), tuple(sh), "Chest"),
            (f"UpperArm_{s}", tuple(sh), tuple(el), f"Clavicle_{s}"),
            (f"LowerArm_{s}", tuple(el), tuple(wr), f"UpperArm_{s}"),
            (f"Hand_{s}", tuple(wr), tuple(wr + d * HAND), f"LowerArm_{s}"),
        ]
    for side, s in ((1, "R"), (-1, "L")):
        x = side * HIP_X
        out += [
            (f"UpperLeg_{s}", (x, 0, HIP_Z), (x, 0, KNEE_Z), "Hips"),
            (f"LowerLeg_{s}", (x, 0, KNEE_Z), (x, 0, ANKLE_Z), f"UpperLeg_{s}"),
            (f"Foot_{s}", (x, 0, ANKLE_Z), (x, BALL_Y, BALL_Z), f"LowerLeg_{s}"),
            (f"Toe_{s}", (x, BALL_Y, BALL_Z), (x, TOE_Y, BALL_Z), f"Foot_{s}"),
        ]
    out += [
        ("Pack", (0, -0.095, 1.105), (0, -0.16, 0.90), "Chest"),
        ("Mantle_Back", (0, -0.085, 1.235), (0, -0.165, 1.10), "Chest"),
        ("Mantle_R", (0.15, 0.0, 1.25), (0.275, -0.01, 1.05), "Chest"),
        ("Mantle_L", (-0.15, 0.0, 1.25), (-0.275, -0.01, 1.05), "Chest"),
    ]
    pts = scarf_rest_points()
    for i in range(SCARF_N):
        out.append((f"Scarf_{i + 1:02d}", tuple(pts[i]), tuple(pts[i + 1]), "Chest" if i == 0 else f"Scarf_{i:02d}"))
    return out


# ---- palette (sRGB hex -> linear) --------------------------------------------------------------
C = {
    "skin": hexlin(0xB9794F),
    "skin_shade": hexlin(0x9A5E3C),
    "blush": hexlin(0xC46F52),
    "hair": hexlin(0x2A1A15),
    "hair_hi": hexlin(0x4A2E22),
    "eye": hexlin(0x1A1210),
    "hat": hexlin(0xC48C42),
    "hat_hi": hexlin(0xD9A85A),
    "hat_under": hexlin(0x80562A),
    "hat_band": hexlin(0x5A3320),
    "tile": hexlin(0x25B3A4),       # glazed turquoise accents
    "tile_dark": hexlin(0x167A72),
    "linen": hexlin(0xEADDC0),
    "linen_shade": hexlin(0xC9B894),
    "trouser": hexlin(0x36535E),
    "trouser_hi": hexlin(0x4B707C),
    "boot": hexlin(0x6A3D22),
    "boot_cuff": hexlin(0xA9703C),
    "sole": hexlin(0x26180F),
    "leather": hexlin(0x9C6338),
    "leather_dark": hexlin(0x714527),
    "leather_edge": hexlin(0x4A2A17),
    "belt": hexlin(0x54301C),
    "brass": hexlin(0xD9A944),
    "copper": hexlin(0xC77B45),
    "bedroll": hexlin(0x2A9F95),
    "bedroll_stripe": hexlin(0xEFE2BE),
    # default wardrobe (Sunset Coral): the game recolours these through the _STYLE attribute
    "cloak": hexlin(0xFF7A59),
    "cloak_trim": hexlin(0xFFE6A8),
    "cloak_deep": hexlin(0x4A3122),
}
# How far the mantle is deepened toward leather so the pure-colour scarf stays the accent.
MANTLE_DEEPEN = 0.36

MATERIALS = {
    # name: (default base colour factor, roughness, metallic)
    "Explorer_Cloth": ((1, 1, 1), 0.86, 0.0),
    "Explorer_Fabric": ((1, 1, 1), 0.82, 0.0),
    "Explorer_Leather": ((1, 1, 1), 0.44, 0.0),
    "Explorer_Brass": ((1, 1, 1), 0.3, 1.0),
    "Explorer_Skin": ((1, 1, 1), 0.6, 0.0),
    "Explorer_Hat": ((1, 1, 1), 0.9, 0.0),
}
