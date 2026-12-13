"""The explorer's geometry: a list of Parts (closed shells) with colour, weights and style data.

Everything is modelled in the rest pose (a narrow A-pose), feet on z = 0, facing +Y.
Read at running size first: a shaped ochre brim, a coral shoulder mantle with an arched back hem,
a leather pack framed by that arch, a wide scarf streaming to her right, dark trousers and
cuffed boots.
"""
import math

from mathutils import Vector

from . import kit
from . import spec as S
from .kit import X, Y, Z, Part, blend, clamp, lerp, mix, mul, smooth, wmix

C = S.C


# ---------------------------------------------------------------------------------------------
# shared weight fields


def w_torso(v):
    return blend(v.z, [(0.90, "Hips"), (0.985, "Spine"), (1.0, "Spine"), (1.10, "Chest")])


def w_leg(side):
    s = "R" if side > 0 else "L"

    def f(v):
        if v.z > 0.40:
            return blend(-v.z, [(-0.525, f"UpperLeg_{s}"), (-0.395, f"LowerLeg_{s}")])
        return {f"LowerLeg_{s}": 1.0}

    return f


def w_boot(side):
    s = "R" if side > 0 else "L"

    def f(v):
        # shaft -> foot across the ankle, foot -> toe across the ball
        if v.y > 0.085 and v.z < 0.085:
            return blend(v.y, [(0.092, f"Foot_{s}"), (0.142, f"Toe_{s}")])
        return blend(-v.z, [(-0.155, f"LowerLeg_{s}"), (-0.06, f"Foot_{s}")])

    return f


def arm_frame(side):
    d = S.arm_dir(side)
    sh = Vector((side * S.SHOULDER_X, 0.0, S.SHOULDER_Z))
    h = d.cross(Y).normalized()  # elbow hinge axis
    return sh, d, h


def w_arm(side):
    s = "R" if side > 0 else "L"
    sh, d, _h = arm_frame(side)

    def f(v):
        a = (v - sh).dot(d)
        if a < 0.03:
            return blend(a, [(-0.04, f"Clavicle_{s}"), (0.03, f"UpperArm_{s}")])
        if a < S.UPPER + 0.08:
            return blend(a, [(S.UPPER - 0.06, f"UpperArm_{s}"), (S.UPPER + 0.06, f"LowerArm_{s}")])
        return blend(a, [(S.UPPER + S.FORE - 0.02, f"LowerArm_{s}"), (S.UPPER + S.FORE + 0.02, f"Hand_{s}")])

    return f


def shade_down(col, amount=0.25):
    """Darken faces that point at the ground (a cheap sky-light bake on top of the AO)."""

    def f(_v, n):
        return mul(col, 1.0 - amount * max(0.0, -n.z))

    return f


# ---------------------------------------------------------------------------------------------
# parts


def legs(parts):
    n = 12
    for side in (1, -1):
        x0 = side * S.HIP_X
        s = "R" if side > 0 else "L"
        # ---- trouser leg: one tube with five loops through the knee -------------------------
        prof = [
            # z, rx, ry, cy
            (0.895, 0.040, 0.044, 0.0),
            (0.870, 0.066, 0.072, 0.0),
            (0.835, 0.082, 0.089, -0.002),
            (0.770, 0.088, 0.096, -0.006),
            (0.680, 0.085, 0.092, -0.004),
            (0.590, 0.072, 0.077, 0.0),
            (0.525, 0.060, 0.064, 0.002),
            (0.492, 0.058, 0.062, 0.004),
            (0.460, 0.057, 0.061, 0.006),
            (0.428, 0.055, 0.059, 0.004),
            (0.395, 0.056, 0.060, 0.0),
            (0.350, 0.058, 0.063, -0.006),
            (0.300, 0.054, 0.056, -0.004),
        ]
        rings = [kit.ring((x0, cy, z), rx, ry, n, power=2.2) for z, rx, ry, cy in prof]

        def trouser(v, nrm):
            c = mix(C["trouser"], C["trouser_hi"], clamp(nrm.y * 0.6 + 0.4) * smooth(0.4, 0.8, v.z))
            return mul(c, 1.0 - 0.2 * max(0.0, -nrm.z))

        parts.append(Part(f"leg_{s}", "Explorer_Fabric", kit.loft(rings)).paint(trouser).weight(w_leg(side)))

        # ---- boot shaft with a folded cuff ---------------------------------------------------
        prof = [
            (0.318, 0.050, 0.052, -0.004),
            (0.334, 0.064, 0.066, -0.004),
            (0.343, 0.072, 0.075, -0.004),
            (0.330, 0.076, 0.079, -0.004),
            (0.296, 0.073, 0.076, -0.004),
            (0.284, 0.063, 0.066, -0.004),
            (0.240, 0.058, 0.062, -0.004),
            (0.180, 0.052, 0.058, -0.002),
            (0.130, 0.047, 0.056, 0.0),
            (0.095, 0.046, 0.058, 0.004),
            (0.060, 0.044, 0.060, 0.006),
        ]
        rings = [kit.ring((x0, cy, z), rx, ry, n, power=2.2) for z, rx, ry, cy in prof]

        def boot(v, nrm):
            c = C["boot_cuff"] if v.z > 0.29 else C["boot"]
            if v.z < 0.29:
                c = mix(c, C["leather_edge"], 0.35 * smooth(0.2, 0.08, v.z))
            return mul(c, 1.0 - 0.25 * max(0.0, -nrm.z))

        parts.append(Part(f"boot_shaft_{s}", "Explorer_Leather", kit.loft(rings)).paint(boot).weight(w_boot(side)))

        # ---- foot: lofted heel -> toe with a flat, darker sole ------------------------------------
        fprof = [
            # y, half width, top z, floor z
            (-0.070, 0.026, 0.060, 0.030),
            (-0.058, 0.040, 0.085, 0.006),
            (-0.030, 0.047, 0.112, 0.0),
            (0.010, 0.050, 0.120, 0.0),
            (0.050, 0.052, 0.098, 0.010),
            (0.090, 0.055, 0.078, 0.002),
            (0.118, 0.056, 0.068, 0.0),
            (0.150, 0.054, 0.062, 0.0),
            (0.182, 0.046, 0.054, 0.004),
            (0.203, 0.030, 0.044, 0.012),
        ]
        rings = []
        for y, hw, top, floor in fprof:
            r = []
            for k in range(n):
                t = 2.0 * math.pi * k / n
                ct, st = math.cos(t), math.sin(t)
                px = math.copysign(abs(ct) ** 0.72, ct) * hw
                # upper half is a rounded vamp, lower half a flat sole with a welt
                if st >= 0:
                    pz = lerp(0.022 + floor, top, st ** 0.8)
                else:
                    pz = lerp(0.022 + floor, floor, min(1.0, -st * 1.6))
                r.append(Vector((x0 + px, y, pz)))
            rings.append(r)

        def foot(v, nrm):
            if v.z < 0.024:
                return C["sole"]
            c = mix(C["boot"], C["leather_edge"], 0.3 * smooth(0.06, 0.03, v.z))
            c = mix(c, C["boot_cuff"], 0.25 * smooth(0.13, 0.2, v.y) * max(0.0, nrm.z))
            return c

        parts.append(Part(f"foot_{s}", "Explorer_Leather", kit.loft(rings)).paint(foot).weight(w_boot(side)))

        # ankle strap and its brass buckle on the outside
        band = [kit.ring((x0, 0.004, z), rx, ry, n, power=2.2) for z, rx, ry in ((0.118, 0.045, 0.054), (0.118, 0.054, 0.063), (0.152, 0.056, 0.064), (0.152, 0.047, 0.056))]
        parts.append(Part(f"boot_strap_{s}", "Explorer_Leather", kit.loft(band, "none", "none")).paint(C["leather_edge"]).weight(w_boot(side)))
        parts.append(
            Part(f"boot_buckle_{s}", "Explorer_Brass", kit.box((0.012, 0.034, 0.034), 0.004, 1, at=(x0 + side * 0.058, 0.006, 0.135)), 30)
            .paint(C["brass"])
            .weight(w_boot(side))
            .opts(lod1=False)
        )


def pelvis_and_torso(parts):
    n = 16
    prof = [(0.960, 0.116, 0.084), (0.925, 0.131, 0.094), (0.875, 0.141, 0.101), (0.825, 0.139, 0.099), (0.785, 0.108, 0.086), (0.760, 0.060, 0.055)]
    rings = [kit.ring((0, -0.002, z), rx, ry, n, power=2.3) for z, rx, ry in prof]

    def w_pelvis(v):
        t = smooth(0.87, 0.78, v.z) * 0.55 * clamp(abs(v.x) / 0.1)
        return wmix({"Hips": 1.0}, {"UpperLeg_R" if v.x > 0 else "UpperLeg_L": 1.0}, t)

    parts.append(Part("pelvis", "Explorer_Fabric", kit.loft(rings)).paint(shade_down(C["trouser"])).weight(w_pelvis))

    prof = [
        (0.905, 0.128, 0.092, 0.0),
        (0.940, 0.121, 0.087, 0.0),
        (0.975, 0.112, 0.081, 0.002),
        (1.040, 0.124, 0.090, 0.004),
        (1.110, 0.143, 0.100, 0.006),
        (1.175, 0.152, 0.099, 0.004),
        (1.222, 0.136, 0.088, 0.0),
        (1.250, 0.088, 0.066, 0.0),
        (1.262, 0.052, 0.050, 0.002),
    ]
    rings = [kit.ring((0, cy, z), rx, ry, n, power=2.3) for z, rx, ry, cy in prof]

    def tunic(v, nrm):
        c = mix(C["linen_shade"], C["linen"], clamp(0.55 + nrm.z * 0.3 + nrm.y * 0.25))
        return c

    parts.append(Part("tunic", "Explorer_Fabric", kit.loft(rings)).paint(tunic).weight(w_torso))

    # belt, buckle and a hip pouch
    band = [kit.ring((0, 0.0, z), rx, ry, n, power=2.3) for z, rx, ry in ((0.908, 0.124, 0.088), (0.908, 0.137, 0.099), (0.956, 0.128, 0.093), (0.956, 0.114, 0.082))]
    parts.append(Part("belt", "Explorer_Leather", kit.loft(band, "none", "none")).paint(shade_down(C["belt"])).weight(w_torso))
    parts.append(Part("belt_buckle", "Explorer_Brass", kit.box((0.056, 0.016, 0.05), 0.006, 2, at=(0, 0.098, 0.932)), 30).paint(C["brass"]).weight(w_torso))
    parts.append(Part("belt_pouch", "Explorer_Leather", kit.box((0.07, 0.05, 0.085), 0.018, 2, at=(0.118, 0.062, 0.895), rot=(0, 0, -0.55))).paint(shade_down(C["leather"])).weight("Hips"))
    parts.append(Part("belt_pouch_snap", "Explorer_Brass", kit.sphere(0.011, 8, 6, at=(0.138, 0.085, 0.9)), 60).paint(C["brass"]).weight("Hips").opts(lod1=False))

    # pack straps down the chest, from under the mantle to the belt
    for side in (1, -1):
        st = [(0.074, 0.089, 1.235), (0.088, 0.106, 1.17), (0.104, 0.106, 1.10), (0.116, 0.094, 1.03), (0.118, 0.089, 0.955)]
        rows = []
        for x, y, z in st:
            p = Vector((side * x, y, z))
            out = Vector((side * 0.35, 1.0, 0.0)).normalized()
            wdir = Vector((1.0, -side * 0.35, 0.0)).normalized()
            rows.append([p - wdir * 0.019 + out * 0.004, p + wdir * 0.019 + out * 0.004])
        bm = kit.solidify(kit.grid(rows), 0.011)
        parts.append(Part(f"strap_{'R' if side > 0 else 'L'}", "Explorer_Leather", bm, 30).paint(C["leather_dark"]).weight(w_torso))


def neck_and_head(parts):
    rings = [kit.ring((0, 0.0 + 0.004 * k, z), r, r * 0.98, 10) for k, (z, r) in enumerate(((1.235, 0.046), (1.262, 0.042), (1.285, 0.040), (1.31, 0.041)))]

    def w_neck(v):
        return blend(v.z, [(1.245, "Chest"), (1.27, "Neck"), (1.292, "Neck"), (1.312, "Head")])

    parts.append(Part("neck", "Explorer_Skin", kit.loft(rings)).paint(C["skin_shade"]).weight(w_neck))

    hc = S.HEAD_C
    bm = kit.sphere((0.098, 0.106, 0.108), 18, 12, at=hc)
    for v in bm.verts:
        dz = (v.co.z - hc.z) / 0.108
        if dz < 0:
            k = dz * dz
            v.co.x *= 1.0 - 0.24 * k  # jaw taper
            v.co.y += 0.012 * k * (1.0 if v.co.y > 0 else 0.3)  # chin forward

    def skin(v, nrm):
        c = C["skin"]
        cheek = math.exp(-(((abs(v.x) - 0.058) / 0.026) ** 2) - ((v.z - (hc.z - 0.033)) / 0.022) ** 2) * (1.0 if v.y > 0.04 else 0.0)
        c = mix(c, C["blush"], 0.55 * cheek)
        return mix(c, C["skin_shade"], smooth(1.30, 1.27, v.z) * 0.7)

    parts.append(Part("head", "Explorer_Skin", bm).paint(skin).weight("Head"))
    for sx in (1, -1):
        parts.append(Part("ear", "Explorer_Skin", kit.sphere((0.013, 0.02, 0.028), 8, 6, at=(sx * 0.097, -0.004, hc.z - 0.008))).paint(C["skin_shade"]).weight("Head").opts(lod1=False))
        parts.append(Part("eye", "Explorer_Skin", kit.sphere((0.0135, 0.008, 0.019), 8, 6, at=(sx * 0.041, 0.0965, hc.z + 0.008)), 80).paint(C["eye"]).weight("Head").opts(ao_recv=0.0))
        parts.append(Part("eye_glint", "Explorer_Skin", kit.sphere((0.004, 0.003, 0.005), 6, 4, at=(sx * 0.041 + 0.004, 0.1035, hc.z + 0.015)), 80).paint((0.9, 0.9, 0.85)).weight("Head").opts(ao_recv=0.0, lod1=False))
        parts.append(Part("brow", "Explorer_Skin", kit.box((0.04, 0.008, 0.009), 0.003, 1, at=(sx * 0.043, 0.0985, hc.z + 0.04), rot=(0, sx * 0.16, sx * -0.25))).paint(C["hair"]).weight("Head").opts(ao_recv=0.0, lod1=False))
        parts.append(Part("hair_lock", "Explorer_Skin", kit.sphere((0.02, 0.03, 0.062), 8, 6, at=(sx * 0.088, 0.04, hc.z - 0.024), rot=(0.25, 0, 0))).paint(C["hair"]).weight("Head"))
    parts.append(Part("nose", "Explorer_Skin", kit.sphere((0.012, 0.015, 0.015), 8, 6, at=(0, 0.11, hc.z - 0.02))).paint(mix(C["skin"], C["blush"], 0.25)).weight("Head").opts(lod1=False))
    parts.append(Part("mouth", "Explorer_Skin", kit.sphere((0.02, 0.004, 0.0055), 8, 4, at=(0, 0.1015, hc.z - 0.058)), 80).paint(mix(C["blush"], C["eye"], 0.45)).weight("Head").opts(ao_recv=0.0, lod1=False))

    # hair: a bob that covers the nape; the face pokes out of it in front
    bm = kit.sphere((0.107, 0.113, 0.11), 16, 10, at=(0, hc.y - 0.017, hc.z + 0.004))
    for v in bm.verts:
        if v.co.z < hc.z and v.co.y < 0.01:
            v.co.z = hc.z + (v.co.z - hc.z) * 1.12
            v.co.y -= 0.01 * smooth(hc.z, hc.z - 0.1, v.co.z)

    def hair(v, nrm):
        return mix(C["hair"], C["hair_hi"], clamp(nrm.z * 0.7 + 0.2) * 0.8)

    parts.append(Part("hair", "Explorer_Skin", bm).paint(hair).weight("Head"))


def hat(parts):
    """A sun hat with a shaped brim: swept wide at the sides, kicked up at the back, dipped to a
    soft peak in front, under a tall pinched crown."""
    n = 48
    tilt = math.radians(8.0)  # front lifted so the face stays visible
    ct, st = math.cos(tilt), math.sin(tilt)
    origin = Vector((0.0, -0.006, 1.412))

    def place(p):
        return origin + Vector((p.x, p.y * ct - p.z * st, p.y * st + p.z * ct))

    def brim_r(th):
        s = math.sin(th)
        # 0.228 at the sides, a 0.215 peak in front, 0.2 at the back
        return 0.204 + 0.024 * math.cos(2 * th) + (0.035 * s if s > 0 else 0.02 * s) + 0.014 * max(0.0, s) ** 6

    rows = []
    for u in (0.0, 0.2, 0.42, 0.64, 0.84, 1.0):
        row = []
        for k in range(n):
            th = 2 * math.pi * k / n
            c, s = math.cos(th), math.sin(th)
            r = lerp(0.092, brim_r(th), u)
            z = -0.026 * u ** 1.4
            z += 0.082 * u * u * max(0.0, -s) ** 1.5    # back kicked up, clear of the nape and the scarf
            z -= 0.02 * u * u * max(0.0, s) ** 2        # front dips to shade the eyes
            z += 0.034 * u ** 2.5 * c * c               # sides curl up
            row.append(place(Vector((c * r, s * r, z))))
        rows.append(row)
    bm = kit.solidify(kit.grid(rows, closed=True), 0.009)

    def brim(v, nrm):
        if nrm.z < -0.2:
            return C["hat_under"]
        d = math.hypot(v.x - origin.x, v.y - origin.y)
        weave = 0.5 + 0.5 * math.cos(d * 110.0)   # woven rings
        edge = smooth(0.17, 0.2, d)
        return mix(mix(C["hat"], C["hat_hi"], 0.2 + 0.5 * weave * smooth(0.1, 0.14, d)), C["hat_under"], 0.35 * edge)

    parts.append(Part("hat_brim", "Explorer_Hat", bm, 50).paint(brim).weight("Head").opts(support=False))

    def crown_ring(r, z, pinch):
        out = []
        for k in range(24):
            th = 2 * math.pi * k / 24
            c, s = math.cos(th), math.sin(th)
            # pinched toward the front, fuller at the back
            rr = r * (1.0 - pinch * max(0.0, s) ** 2 * (1.0 - 0.55 * abs(c)))
            out.append(place(Vector((c * rr, s * rr * 1.08 - pinch * 0.012, z))))
        return out

    prof = [(0.094, -0.004, 0.0), (0.098, 0.02, 0.0), (0.097, 0.046, 0.08), (0.09, 0.07, 0.2), (0.072, 0.088, 0.3), (0.042, 0.094, 0.3)]
    rings = [crown_ring(r, z, p) for r, z, p in prof]

    def crown_col(v, nrm):
        return mix(C["hat"], C["hat_hi"], clamp(nrm.z * 0.8 + 0.1))

    parts.append(Part("hat_crown", "Explorer_Hat", kit.loft(rings, "none", "fan")).paint(crown_col).weight("Head"))
    band = [crown_ring(r, z, 0.0) for r, z in ((0.096, -0.002), (0.104, 0.0), (0.104, 0.028), (0.097, 0.03))]
    parts.append(Part("hat_band", "Explorer_Leather", kit.loft(band, "none", "none")).paint(C["hat_band"]).weight("Head"))
    # glazed tile and a brass pin on her left of the band
    parts.append(Part("hat_tile", "Explorer_Leather", kit.box((0.012, 0.036, 0.036), 0.005, 2, at=place(Vector((-0.105, 0.012, 0.014))), rot=(tilt, 0, 0)), 30).paint(C["tile"]).weight("Head").opts(lod1=False))
    parts.append(Part("hat_pin", "Explorer_Brass", kit.sphere(0.011, 8, 6, at=place(Vector((-0.106, -0.024, 0.014)))), 60).paint(C["brass"]).weight("Head").opts(lod1=False))
    return [p for p in parts if p.name.startswith("hat_")]


def arms(parts):
    n = 10
    for side in (1, -1):
        s = "R" if side > 0 else "L"
        sh, d, h = arm_frame(side)
        w = w_arm(side)

        def rings_for(prof):
            return [kit.ring(sh + d * a, r, r * 1.04, n, ax=h, ay=Y) for a, r in prof]

        sleeve = [(-0.036, 0.022), (-0.016, 0.039), (0.02, 0.047), (0.07, 0.049), (0.118, 0.05), (0.142, 0.054), (0.146, 0.044)]
        parts.append(Part(f"sleeve_{s}", "Explorer_Fabric", kit.loft(rings_for(sleeve))).paint(lambda v, nrm: mix(C["linen_shade"], C["linen"], clamp(0.6 + nrm.z * 0.4))).weight(w))

        E = S.UPPER
        arm = [(0.12, 0.039), (E - 0.06, 0.0385), (E - 0.03, 0.0385), (E, 0.039), (E + 0.03, 0.039), (E + 0.06, 0.0395), (E + 0.1, 0.038), (E + 0.17, 0.031), (E + S.FORE + 0.004, 0.027)]
        parts.append(Part(f"arm_{s}", "Explorer_Skin", kit.loft(rings_for(arm))).paint(C["skin"]).weight(w))

        b0, b1 = E + 0.085, E + S.FORE - 0.012
        bracer = [(b0 - 0.002, 0.036), (b0, 0.0445), (b0 + 0.012, 0.0455), (b1 - 0.012, 0.037), (b1, 0.0365), (b1 + 0.002, 0.028)]

        def bracer_col(v, nrm, b0=b0, b1=b1, sh=sh, d=d):
            a = (v - sh).dot(d)
            edge = smooth(b0 + 0.02, b0, a) + smooth(b1 - 0.02, b1, a)
            return mix(C["leather"], C["leather_edge"], 0.6 * clamp(edge))

        parts.append(Part(f"bracer_{s}", "Explorer_Leather", kit.loft(rings_for(bracer))).paint(bracer_col).weight(w))
        parts.append(
            Part(f"bracer_stud_{s}", "Explorer_Brass", kit.sphere(0.0095, 8, 6, at=sh + d * (b0 + 0.04) + h * (0.043 * side)), 60).paint(C["brass"]).weight(w).opts(lod1=False)
        )

        # hand: a relaxed mitten with a thumb (palm toward the thigh)
        wr = sh + d * (E + S.FORE)
        palm = kit.box((0.03, 0.062, 0.074), 0.012, 2)
        fingers = kit.box((0.026, 0.058, 0.05), 0.011, 2, at=(-0.006, 0.0, -0.052), rot=(0, 0.35, 0))
        thumb = kit.sphere((0.011, 0.012, 0.03), 8, 6, at=(-0.004, 0.036, -0.012), rot=(-0.5, 0, 0))
        bm = kit.join(palm, fingers, thumb)
        # local axes: x = palm normal (pointing away from the body), y = forward, z = up the arm
        for v in bm.verts:
            v.co = wr + d * (0.045 - v.co.z) + Y * v.co.y + h * (v.co.x * side)
        parts.append(Part(f"hand_{s}", "Explorer_Skin", bm).paint(C["skin"]).weight(f"Hand_{s}"))


def mantle_hem_z(th):
    s = math.sin(th)
    deg = math.degrees(th) % 360.0
    if s > 0:
        z = 1.05 + 0.062 * s * s
        z += 0.05 * math.exp(-(((deg - 90.0) / 11.0) ** 2))  # front notch under the clasp
    else:
        z = 1.05 + 0.082 * smooth(58.0, 26.0, abs(deg - 270.0))  # arch that frames the pack
    return z


def mantle(parts):
    n = 56
    ts = [0.0, 0.12, 0.28, 0.48, 0.68, 0.85, 0.925, 0.945, 1.0]
    g = [0.0, 0.025, 0.085, 0.22, 0.405, 0.67, 0.835, 0.875, 1.0]
    RX = [0.072, 0.122, 0.184, 0.229, 0.258, 0.281, 0.289, 0.291, 0.297]
    RF = [0.066, 0.092, 0.109, 0.119, 0.125, 0.128, 0.129, 0.129, 0.13]
    RB = [0.064, 0.094, 0.113, 0.127, 0.139, 0.148, 0.151, 0.152, 0.154]
    z_top = 1.288
    rows, meta = [], []
    for i, t in enumerate(ts):
        row = []
        for k in range(n):
            th = 2 * math.pi * k / n
            c, s = math.cos(th), math.sin(th)
            e = 2.0 / 2.35
            x = math.copysign(abs(c) ** e, c) * RX[i]
            y = math.copysign(abs(s) ** e, s) * (RF[i] if s > 0 else RB[i])
            z = z_top - g[i] * (z_top - mantle_hem_z(th))
            # soft folds toward the hem
            fold = 1.0 + 0.035 * math.sin(th * 9.0) * smooth(0.3, 1.0, t)
            row.append(Vector((x * fold, y * fold - 0.004, z)))
            meta.append((t, th))
        rows.append(row)
    bm = kit.grid(rows, closed=True)
    # remember (t, theta) per vertex through the solidify by nearest original position
    orig = [(v.co.copy(), meta[i]) for i, v in enumerate(bm.verts)]
    kit.solidify(bm, 0.011)

    def lookup(v):
        best, bd = None, 1e9
        for co, m in orig:
            d2 = (co - v).length_squared
            if d2 < bd:
                bd, best = d2, m
        return best

    cache = {}

    def tm(v):
        key = (round(v.x, 5), round(v.y, 5), round(v.z, 5))
        if key not in cache:
            cache[key] = lookup(v)
        return cache[key]

    def w(v):
        t, th = tm(v)
        c, s = math.cos(th), math.sin(th)
        ws = abs(c) ** 1.4 * smooth(0.18, 0.7, t) * 0.92
        wb = max(0.0, -s) ** 1.4 * smooth(0.3, 0.95, t) * (1.0 - ws) * 0.85
        return {"Chest": max(0.0, 1.0 - ws - wb), "Mantle_R" if c > 0 else "Mantle_L": ws, "Mantle_Back": wb}

    def style(v):
        t, _th = tm(v)
        return (1.0 if t >= 0.94 else 0.0, 1.0)

    def shade(v, nrm):
        t, th = tm(v)
        k = 0.9 + 0.1 * math.sin(th * 9.0 + 1.3) * smooth(0.3, 1.0, t)  # light on the fold crests
        return (k, k, k)

    parts.append(Part("mantle", "Explorer_Cloth", bm, 50).paint(shade).weight(w).styled(style).opts(support=False))
    # clasp at the throat: a brass disc with a glazed turquoise inlay
    parts.append(Part("clasp", "Explorer_Brass", kit.cyl(0.021, 0.019, 0.012, 12, at=(0, 0.074, 1.262), rot=(math.radians(100), 0, 0)), 40).paint(C["brass"]).weight("Chest"))
    parts.append(Part("clasp_tile", "Explorer_Leather", kit.sphere((0.011, 0.006, 0.011), 8, 6, at=(0, 0.081, 1.261)), 80).paint(C["tile"]).weight("Chest").opts(lod1=False))


def scarf(parts):
    # ---- neck wrap: a soft roll, fuller in front ----------------------------------------------
    nseg, ncs = 20, 8
    rings = []
    for k in range(nseg + 1):
        a = 2 * math.pi * (k % nseg) / nseg
        c, s = math.cos(a), math.sin(a)
        front = max(0.0, s)
        centre = Vector((c * 0.064, s * (0.07 if s > 0 else 0.058) - 0.002, 1.287 - 0.02 * front - 0.006 * max(0.0, -s)))
        radial = Vector((c, s, 0.0))
        rr = 0.027 + 0.008 * front
        rz = 0.030 + 0.012 * front
        rings.append(kit.ring(centre, rr, rz, ncs, ax=radial, ay=Z))
    bm = kit.loft(rings, "none", "none")
    import bmesh

    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-5)

    def wrap_shade(v, nrm):
        k = 0.86 + 0.14 * clamp(nrm.z * 0.8 + 0.5)
        return (k, k, k)

    def w_wrap(v):
        return {"Chest": 0.55, "Neck": 0.45}

    parts.append(Part("scarf_wrap", "Explorer_Cloth", bm).paint(wrap_shade).weight(w_wrap).styled((0.0, 0.0)))

    # ---- knot and wind-swept tail -----------------------------------------------------------
    pts = S.scarf_rest_points()
    parts.append(Part("scarf_knot", "Explorer_Cloth", kit.sphere((0.03, 0.028, 0.03), 10, 6, at=pts[0] + Vector((0.0, 0.006, 0.0)))).paint((0.84, 0.84, 0.84)).weight("Chest").styled((0.0, 0.0)))

    sub = 2
    stations = []
    for i in range(S.SCARF_N):
        for j in range(sub):
            stations.append((i, j / sub))
    stations.append((S.SCARF_N - 1, 1.0))
    total = len(stations) - 1
    rings, info = [], []
    for si, (i, f) in enumerate(stations):
        p = pts[i].lerp(pts[i + 1], f)
        tan = (pts[i + 1] - pts[i]).normalized()
        u = si / total
        side = tan.cross(Z).normalized()
        up = side.cross(tan).normalized()
        # the ribbon lies fairly flat and twists a quarter turn along its length
        tw = 0.25 + 0.85 * u
        ax = side * math.cos(tw) + up * math.sin(tw)
        ay = up * math.cos(tw) - side * math.sin(tw)
        half = 0.062 * (0.6 + 0.4 * smooth(0.0, 0.2, u)) * (1.0 - 0.1 * u)
        wave = ay * (0.012 * math.sin(u * 9.0))
        r = kit.ring(p + wave, half, 0.0075, 8, ax=ax, ay=ay, power=3.0)
        if si == total:
            # swallow-tail: pull the middle of the end back toward the knot
            for q in r:
                lat = (q - p).dot(ax) / half
                q -= tan * 0.05 * (1.0 - lat * lat)
        rings.append(r)
        info.append((p.copy(), i, f, u))
    bm = kit.loft(rings, "fan", "fan")

    def station_of(v):
        best, bd = None, 1e9
        for p, i, f, u in info:
            d2 = (p - v).length_squared
            if d2 < bd:
                bd, best = d2, (i, f, u)
        return best

    def w_tail(v):
        i, f, _u = station_of(v)
        name = f"Scarf_{i + 1:02d}"
        if f < 0.25:  # at a joint: share with the previous bone
            prev = "Chest" if i == 0 else f"Scarf_{i:02d}"
            return {name: 0.5, prev: 0.5}
        return {name: 1.0}

    def tail_style(v):
        _i, _f, u = station_of(v)
        return (1.0 if u > 0.86 else 0.0, 0.0)

    def tail_shade(v, nrm):
        _i, _f, u = station_of(v)
        k = 0.88 + 0.12 * math.sin(u * 14.0)
        return (k, k, k)

    parts.append(Part("scarf_tail", "Explorer_Cloth", bm, 50).paint(tail_shade).weight(w_tail).styled(tail_style).opts(ao_cast=False, ao_recv=0.35, support=False))


def pack(parts):
    """A sculpted leather pack worn low, framed by the mantle's arch; bedroll beneath, canteen at her left."""
    import bmesh

    cz, cy = 0.992, -0.158
    bm = kit.box((0.25, 0.132, 0.245), 0.04, 3, at=(0, cy, cz))
    kit.subdivide(bm, 1)
    for v in bm.verts:
        tz = (v.co.z - (cz - 0.1225)) / 0.245
        v.co.x *= lerp(1.04, 0.86, tz)                           # tapers to the top
        if v.co.y < cy:
            v.co.y -= 0.024 * math.sin(clamp(tz) * math.pi) ** 1.5 * (1.0 - (v.co.x / 0.14) ** 2)  # full belly
        v.co.z += 0.012 * (1.0 - (v.co.x / 0.13) ** 2) * smooth(0.6, 1.0, tz)   # domed top

    def body(v, nrm):
        c = mix(C["leather"], C["leather_dark"], smooth(0.95, 0.88, v.z) * 0.5)
        seam = math.exp(-((abs(v.x) - 0.105) / 0.012) ** 2) * (1.0 if v.y < cy else 0.0)
        c = mix(c, C["leather_edge"], 0.45 * seam)
        return mul(c, 1.0 - 0.22 * max(0.0, -nrm.z))

    parts.append(Part("pack_body", "Explorer_Leather", bm).paint(body).weight("Pack"))

    # flap: over the top and down the back, ending in a rounded tongue
    rows = []
    path = [(-0.092, 1.105), (-0.13, 1.128), (-0.19, 1.124), (-0.238, 1.085), (-0.252, 1.03), (-0.25, 0.975)]
    for j, (y, z) in enumerate(path):
        v = j / (len(path) - 1)
        hw = 0.118 * (1.0 - 0.2 * smooth(0.6, 1.0, v))
        row = []
        for k in range(7):
            u = k / 6 * 2 - 1
            round_end = 0.03 * (u * u) * smooth(0.7, 1.0, v)
            row.append(Vector((u * hw, y - 0.004 * (1 - u * u), z + round_end + 0.008 * (1 - u * u))))
        rows.append(row)
    bm = kit.solidify(kit.grid(rows), -0.012)

    def flap(v, nrm):
        edge = smooth(0.085, 0.112, abs(v.x)) + smooth(1.0, 0.98, v.z)
        return mix(C["leather_dark"], C["leather_edge"], 0.6 * clamp(edge))

    parts.append(Part("pack_flap", "Explorer_Leather", bm, 45).paint(flap).weight("Pack"))

    for sx in (1, -1):
        # buckled straps over the flap
        rows = [[Vector((sx * 0.062 - 0.015, y - 0.008, z)), Vector((sx * 0.062 + 0.015, y - 0.008, z))] for y, z in ((-0.125, 1.137), (-0.19, 1.135), (-0.243, 1.093), (-0.259, 1.03), (-0.262, 0.94), (-0.25, 0.885))]
        parts.append(Part("pack_strap", "Explorer_Leather", kit.solidify(kit.grid(rows), 0.008), 30).paint(C["belt"]).weight("Pack"))
        parts.append(Part("pack_buckle", "Explorer_Brass", kit.box((0.044, 0.014, 0.038), 0.005, 2, at=(sx * 0.062, -0.268, 0.99)), 30).paint(C["brass"]).weight("Pack"))
        # side pouch
        pb = kit.box((0.05, 0.085, 0.105), 0.02, 2, at=(sx * 0.138, -0.15, 0.955))
        parts.append(Part("pack_pouch", "Explorer_Leather", pb).paint(shade_down(C["leather_dark"])).weight("Pack"))
        parts.append(Part("pack_pouch_snap", "Explorer_Brass", kit.sphere(0.009, 8, 6, at=(sx * 0.165, -0.15, 0.985)), 60).paint(C["brass"]).weight("Pack").opts(lod1=False))
        # bedroll straps
        band = [kit.ring((sx * 0.085 + dx, -0.162, 0.842), r, r, 12, ax=Y, ay=Z) for dx, r in ((-0.012, 0.05), (-0.012, 0.058), (0.012, 0.058), (0.012, 0.05))]
        parts.append(Part("bedroll_strap", "Explorer_Leather", kit.loft(band, "none", "none")).paint(C["belt"]).weight("Pack"))

    # bedroll: a rolled turquoise blanket with pale end stripes
    xs = [-0.172, -0.166, -0.15, -0.05, 0.05, 0.15, 0.166, 0.172]
    rr = [0.03, 0.049, 0.054, 0.054, 0.054, 0.054, 0.049, 0.03]
    rings = [kit.ring((x, -0.162, 0.842), r, r, 14, ax=Y, ay=Z) for x, r in zip(xs, rr)]

    def roll(v, nrm):
        stripe = smooth(0.118, 0.126, abs(v.x)) * smooth(0.15, 0.142, abs(v.x))
        c = mix(C["bedroll"], C["bedroll_stripe"], stripe)
        if abs(v.x) > 0.168:
            c = mix(C["tile_dark"], C["bedroll"], 0.3)
        return mul(c, 1.0 - 0.3 * max(0.0, -nrm.z))

    parts.append(Part("bedroll", "Explorer_Fabric", kit.loft(rings), 50).paint(roll).weight("Pack"))

    # copper canteen on her left
    cb = kit.sphere((0.03, 0.05, 0.052), 12, 8, at=(-0.172, -0.135, 0.975))
    parts.append(Part("canteen", "Explorer_Brass", cb).paint(lambda v, nrm: mix(C["copper"], C["brass"], clamp(nrm.z * 0.5 + 0.2))).weight("Pack"))
    parts.append(Part("canteen_cap", "Explorer_Brass", kit.cyl(0.013, 0.011, 0.03, 8, at=(-0.172, -0.135, 1.036)), 40).paint(C["brass"]).weight("Pack").opts(lod1=False))
    _ = bmesh


def build_parts():
    parts = []
    legs(parts)
    pelvis_and_torso(parts)
    neck_and_head(parts)
    hat_parts = hat(parts)
    arms(parts)
    mantle(parts)
    scarf(parts)
    pack(parts)
    # The loader normalises to the rest-pose bounding box: put the top of the crown at exactly 1.5 m
    # and make sure nothing else is taller, and the soles at exactly 0.
    top = max(v.z for p in hat_parts for v in p.verts)
    dz = S.HEIGHT - top
    for p in hat_parts:
        for v in p.verts:
            v.z += dz
    lo = min(v.z for p in parts for v in p.verts)
    hi = max(v.z for p in parts for v in p.verts)
    assert abs(lo) < 1e-6, f"soles must sit on z = 0 (min z {lo})"
    assert abs(hi - S.HEIGHT) < 1e-6, f"hat must be the highest point (max z {hi})"
    return parts
