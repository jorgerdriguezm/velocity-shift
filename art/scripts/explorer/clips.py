"""The six in-place clips, authored as pose functions of normalised time u in [0, 1].

All are sampled at 60 Hz.  Loops are built from whole periods of u, so frame N equals frame 0.

Run is the one the game does not play at a fixed rate: the left foot is planted for u in
[0, RUN_STANCE) and the right for [0.5, 0.5 + RUN_STANCE); during a stance the ball of the foot
travels straight back by RUN_STRIDE at constant speed and constant height.  The rig advances u so
that this travel matches the ground speed (see ExplorerRig), which is what removes the foot slide.
"""
import math

from mathutils import Vector

from . import spec as S
from .kit import clamp, lerp, smooth
from .pose import Pose, arm_fk, arm_ik, free_foot, leg_fk, plant, rx, ry, rz

FPS = 60
TAU = 2.0 * math.pi

RUN_STANCE = 1.0 / 6.0       # fraction of the cycle each foot is planted
RUN_FRONT = 0.30             # ball of the foot at strike (m ahead of the root)
RUN_BACK = 0.42              # ... and at toe-off (m behind)
RUN_STRIDE = RUN_FRONT + RUN_BACK
RUN_FEET_X = 0.085

# The glider's control bar in the game (ExplorerRig.gliderGeometry: bar at (0, -0.24, -0.08) in a
# wing placed at (0, 1.62, 0.05) and pitched 0.15 rad): pose space (0, 1.395, -0.065) in three.js,
# i.e. Blender (0, 0.065, 1.395).  The hands grip it 0.19 m either side of the centre.
GLIDE_BAR = Vector((0.0, 0.065, 1.395))
GLIDE_GRIP_X = 0.3


def hermite(keys, u, v0=None, v1=None):
    """Cubic Hermite through [(t, value)], Catmull-Rom tangents inside, given tangents at the ends."""
    n = len(keys)
    for i in range(n - 1):
        t0, p0 = keys[i]
        t1, p1 = keys[i + 1]
        if u <= t1 or i == n - 2:
            def tangent(j):
                if j == 0:
                    return v0 if v0 is not None else (keys[1][1] - keys[0][1]) / (keys[1][0] - keys[0][0])
                if j == n - 1:
                    return v1 if v1 is not None else (keys[-1][1] - keys[-2][1]) / (keys[-1][0] - keys[-2][0])
                return (keys[j + 1][1] - keys[j - 1][1]) / (keys[j + 1][0] - keys[j - 1][0])

            h = t1 - t0
            s = clamp((u - t0) / h)
            m0, m1 = tangent(i) * h, tangent(i + 1) * h
            s2, s3 = s * s, s * s * s
            return p0 * (2 * s3 - 3 * s2 + 1) + m0 * (s3 - 2 * s2 + s) + p1 * (-2 * s3 + 3 * s2) + m1 * (s3 - s2)
    return keys[-1][1]


def scarf_stream(u, base, wave=0.12, cycles=2, sag=0.0, phase=0.0, spread=0.0):
    """Six directions streaming along `base` with a travelling wave (whole cycles: loops)."""
    b = Vector(base).normalized()
    side = b.cross(Vector((0, 0, 1)))
    if side.length < 1e-3:
        side = Vector((1, 0, 0))
    side.normalize()
    up = side.cross(b)
    out = []
    for i in range(S.SCARF_N):
        k = i / (S.SCARF_N - 1)
        a = TAU * cycles * u - i * 0.95 + phase
        d = b + side * (wave * (0.35 + k) * math.sin(a) + spread * k) + up * (wave * 0.7 * (0.3 + k) * math.cos(a * 1.0 + 0.6) - sag * k)
        out.append(d.normalized())
    return out


# ---------------------------------------------------------------------------------------------
# Idle


def idle(u):
    P = Pose()
    b = math.sin(TAU * u)           # one breath per loop
    b2 = math.sin(TAU * u - 0.9)
    look = math.sin(TAU * u + 0.4)
    # weight on her right leg, left knee relaxed and turned out
    P.leg["R"] = plant(1, 0.118 - 0.035, yaw=-0.2, x=0.088)
    P.leg["L"] = plant(-1, 0.118 + 0.05, yaw=0.3, x=-0.118)
    P.hips_pos = Vector((0.032 + 0.004 * b2, -0.012, S.HIPS_Z - 0.014 + 0.004 * b))
    P.hips_rot = rz(-0.1) @ ry(-0.075) @ rx(-0.02)
    P.A["Spine"] = ry(0.06) @ rx(-0.02 + 0.012 * b) @ rz(0.05)
    P.A["Chest"] = ry(0.045) @ rx(0.03 + 0.022 * b) @ rz(0.06)
    P.A["Neck"] = rz(0.12 * look) @ rx(0.02)
    P.A["Head"] = rz(0.2 * look) @ rx(0.04 + 0.03 * math.sin(2 * TAU * u))
    P.A["Clavicle_R"] = ry(-0.05 - 0.03 * b)
    P.A["Clavicle_L"] = ry(0.03 + 0.03 * b)
    # right hand resting on the hip, left arm hanging loose
    P.arm["R"] = arm_ik((0.178, 0.035, 0.945 + 0.004 * b), (1.0, -0.75, 0.1), hand=rx(0.3))
    P.arm["L"] = arm_fk(swing=0.06 + 0.03 * b2, abd=0.13, twist=0.2, elbow=0.32 + 0.04 * b)
    P.A["Pack"] = rx(0.012 * b2)
    P.A["Mantle_Back"] = rx(-0.05 - 0.035 * b2)
    P.mantle_side = (0.02 + 0.02 * b2, 0.02 - 0.02 * b2)
    P.scarf = scarf_stream(u, (0.78, -0.55, -0.42), wave=0.1, cycles=1, phase=1.0, sag=0.25)
    return P


# ---------------------------------------------------------------------------------------------
# Run


def _run_foot(side, ph, hips_z):
    """Leg spec at phase `ph` after this foot's strike."""
    x = side * RUN_FEET_X
    vs = RUN_STRIDE / RUN_STANCE  # backward speed of the planted foot, per unit u

    def stance(k):
        ball_y = lerp(RUN_FRONT, -RUN_BACK, k)
        # forefoot strike with the heel just clear, heel kisses the ground, then peels to toe-off
        pitch = 0.16 * (1 - smooth(0.0, 0.28, k)) + 1.1 * smooth(0.36, 1.0, k) ** 1.25
        return plant(side, ball_y, pitch=pitch, x=x)

    if ph < RUN_STANCE:
        return stance(ph / RUN_STANCE)
    w = (ph - RUN_STANCE) / (1.0 - RUN_STANCE)
    a0 = stance(1.0)["ankle"]
    a1 = stance(0.0)["ankle"]
    # rate of change at the ends of the stance, per unit of swing time w
    eps = 1e-3
    sw = 1.0 - RUN_STANCE
    v0 = (stance(1.0)["ankle"] - stance(1.0 - eps)["ankle"]) / (eps * RUN_STANCE) * sw
    v1 = (stance(eps)["ankle"] - stance(0.0)["ankle"]) / (eps * RUN_STANCE) * sw
    hz = hips_z - 0.80
    keys = [
        (0.0, a0),
        (0.15, Vector((x, -0.56, 0.36 + hz))),    # follow-through behind
        (0.33, Vector((x, -0.36, 0.585 + hz))),   # heel up toward the seat
        (0.53, Vector((x, 0.0, 0.47 + hz))),      # passing: knee drives through
        (0.71, Vector((x, 0.33, 0.42 + hz))),     # up: thigh near level
        (0.87, Vector((x, 0.43, 0.25 + hz))),     # reach
        (1.0, a1),
    ]
    ankle = hermite(keys, w, v0, v1)
    pk = [(0.0, 1.1), (0.15, 1.5), (0.33, 1.6), (0.53, 0.9), (0.71, 0.25), (0.87, -0.12), (1.0, 0.16)]
    pitch = hermite(pk, w)
    _ = vs
    # the toes leave the ground flat and arrive flat: no snap at either end of the stance
    toe = 1.1 * (1 - smooth(0.0, 0.16, w)) + 0.16 * smooth(0.9, 1.0, w)
    return free_foot(ankle, pitch=pitch, toe=toe)


def run(u):
    P = Pose()
    c = math.cos(TAU * (u - 0.94))     # +1 when the left leg reaches forward
    s2 = math.sin(2 * TAU * (u - 0.1))
    hips_z = 0.803 - 0.03 * math.cos(2 * TAU * (u - 0.09))  # lowest just after mid-stance, highest mid-flight
    P.hips_pos = Vector((-0.012 * math.cos(TAU * (u - 0.08)), -0.015, hips_z))
    P.hips_rot = rz(-0.13 * c) @ rx(-0.17) @ ry(0.05 * math.sin(TAU * (u - 0.06)))
    P.leg["L"] = _run_foot(-1, u % 1.0, hips_z)
    P.leg["R"] = _run_foot(1, (u + 0.5) % 1.0, hips_z)
    P.A["Spine"] = rz(0.14 * c) @ rx(-0.11)
    P.A["Chest"] = rz(0.15 * c) @ rx(-0.09 + 0.02 * s2)
    P.A["Neck"] = rz(-0.07 * c) @ rx(0.1)
    P.A["Head"] = rz(-0.08 * c) @ rx(0.15 - 0.02 * s2)
    # arms oppose the legs: right arm forward with the left leg
    P.arm["R"] = arm_fk(swing=0.08 + 0.98 * c, abd=0.3, twist=0.2, elbow=1.62 + 0.3 * c)
    P.arm["L"] = arm_fk(swing=0.08 - 0.98 * c, abd=0.3, twist=0.2, elbow=1.62 - 0.3 * c)
    P.A["Clavicle_R"] = ry(-0.05) @ rz(0.1 * c)
    P.A["Clavicle_L"] = ry(0.05) @ rz(0.1 * c)
    P.A["Pack"] = rx(0.05 * math.sin(2 * TAU * (u - 0.2))) @ rz(-0.04 * c)
    P.A["Mantle_Back"] = rx(-0.36 - 0.1 * math.sin(2 * TAU * (u - 0.24)))
    P.mantle_follow = 0.45
    P.mantle_side = (0.16 + 0.07 * s2, 0.16 + 0.07 * s2)
    P.scarf = scarf_stream(u, (0.34, -1.0, 0.05), wave=0.16, cycles=2)
    P.scarf_twist = 0.5
    return P


# ---------------------------------------------------------------------------------------------
# Jump (one shot): push-off -> knee drive -> float


def jump(u):
    P = Pose()
    a = smooth(0.0, 0.34, u)       # push-off -> rise
    f = smooth(0.34, 1.0, u)       # rise -> float

    def k3(v0, v1, v2):
        return lerp(lerp(v0, v1, a), v2, f)

    P.hips_pos = Vector((0.0, -0.01, k3(0.84, 0.885, 0.875)))
    P.hips_rot = rx(k3(-0.2, -0.06, -0.1))
    P.leg["L"] = leg_fk(swing=k3(0.55, 1.42, 1.2), knee=k3(1.05, 1.8, 1.5), abd=0.04, foot=k3(0.1, 0.25, 0.15))
    P.leg["R"] = leg_fk(swing=k3(-0.62, -0.42, -0.12), knee=k3(0.12, 0.5, 0.8), abd=0.03, foot=k3(-0.85, -0.6, -0.35), toe=k3(-0.3, -0.1, 0.0))
    P.A["Spine"] = rx(k3(-0.08, 0.02, -0.03)) @ rz(k3(0.1, 0.16, 0.1))
    P.A["Chest"] = rx(k3(-0.05, 0.08, 0.02)) @ rz(k3(0.1, 0.16, 0.1))
    P.A["Neck"] = rx(0.06) @ rz(k3(-0.08, -0.14, -0.08))
    P.A["Head"] = rx(k3(0.12, 0.1, 0.02)) @ rz(k3(-0.08, -0.14, -0.1))
    P.arm["R"] = arm_fk(swing=k3(0.9, 1.3, 1.05), abd=k3(0.2, 0.35, 0.5), twist=0.25, elbow=k3(1.5, 1.35, 1.2))
    P.arm["L"] = arm_fk(swing=k3(-0.85, -0.7, -0.3), abd=k3(0.3, 0.55, 0.62), twist=0.0, elbow=k3(0.9, 0.55, 0.7))
    P.A["Clavicle_R"] = ry(k3(-0.1, -0.3, -0.2))
    P.A["Clavicle_L"] = ry(k3(0.05, 0.1, 0.12))
    P.A["Pack"] = rx(k3(0.04, -0.08, 0.02))
    P.A["Mantle_Back"] = rx(k3(-0.3, -0.08, -0.45))
    P.mantle_side = (k3(0.1, 0.0, 0.15), k3(0.1, 0.0, 0.2))
    d0 = Vector((0.3, -0.85, -0.2))
    d1 = Vector((0.22, -0.6, -0.78))
    d2 = Vector((0.3, -0.9, 0.12))
    base = d0.lerp(d1, a).lerp(d2, f)
    P.scarf = scarf_stream(u, base, wave=0.1, cycles=1)
    P.scarf_twist = 0.4
    return P


# ---------------------------------------------------------------------------------------------
# Fall (loop): reaching for the ground, arms out, cloth lifted by the air


def fall(u):
    P = Pose()
    s = math.sin(TAU * u)
    c = math.cos(TAU * u)
    P.hips_pos = Vector((0.0, -0.02, 0.875 + 0.004 * s))
    P.hips_rot = rx(-0.2 + 0.02 * s) @ ry(0.03 * c)
    P.leg["L"] = leg_fk(swing=0.78 + 0.06 * s, knee=1.05 + 0.08 * c, abd=0.22, twist=0.15, foot=0.2)
    P.leg["R"] = leg_fk(swing=0.22 - 0.06 * s, knee=1.2 - 0.08 * c, abd=0.2, twist=0.1, foot=-0.2, toe=-0.1)
    P.A["Spine"] = rx(-0.06)
    P.A["Chest"] = rx(0.03 + 0.015 * s) @ rz(0.04 * c)
    P.A["Neck"] = rx(-0.08)
    P.A["Head"] = rx(-0.16 + 0.02 * c)
    P.arm["R"] = arm_fk(swing=0.25 + 0.1 * c, abd=2.0 + 0.1 * s, twist=-0.3, elbow=1.0 + 0.12 * c)
    P.arm["L"] = arm_fk(swing=0.05 - 0.1 * c, abd=2.25 - 0.1 * s, twist=-0.3, elbow=0.7 - 0.12 * c)
    P.A["Clavicle_R"] = ry(-0.4)
    P.A["Clavicle_L"] = ry(0.4)
    P.A["Pack"] = rx(-0.1 + 0.02 * s)
    P.A["Mantle_Back"] = rx(-1.0 + 0.12 * s)
    P.mantle_follow = 0.3
    P.mantle_side = (0.25 + 0.06 * c, 0.25 - 0.06 * c)
    P.scarf = scarf_stream(u, (0.5, -0.8, 0.45), wave=0.16, cycles=1)
    P.scarf_twist = 0.6
    return P


# ---------------------------------------------------------------------------------------------
# Roll (loop): a held tuck.  The game supplies the somersault, so nothing here rotates.


def roll(u, sk=None, hips=(0.0, 0.0, 0.36)):
    P = Pose()
    b = math.sin(TAU * u)
    P.hips_pos = Vector(hips)
    P.hips_rot = rx(-0.3)
    tuck = 1.0 + 0.012 * b
    P.A["Spine"] = rx(-0.62 * tuck)
    P.A["Chest"] = rx(-0.58 * tuck)
    P.A["Neck"] = rx(-0.4)
    P.A["Head"] = rx(-0.45)
    P.leg["L"] = leg_fk(swing=2.42 * tuck, knee=2.62, abd=0.24, foot=0.5)
    P.leg["R"] = leg_fk(swing=2.42 * tuck, knee=2.62, abd=0.24, foot=0.5)
    P.A["Clavicle_R"] = rz(0.3)
    P.A["Clavicle_L"] = rz(-0.3)
    P.A["Pack"] = rx(0.06)
    P.A["Mantle_Back"] = rx(-0.12)
    P.mantle_follow = 0.3
    P.scarf = scarf_stream(u, (0.25, -0.75, -0.5), wave=0.06, cycles=1)
    # arms wrap the shins: solve the legs first, then reach for them
    P.arm["R"] = arm_fk(swing=1.2, abd=0.2, elbow=1.4)
    P.arm["L"] = arm_fk(swing=1.2, abd=0.2, elbow=1.4)
    if sk is not None:
        _F, H = sk.solve(P)
        for s, side in (("R", 1), ("L", -1)):
            knee, ankle = H[f"LowerLeg_{s}"], H[f"Foot_{s}"]
            target = knee.lerp(ankle, 0.42) + Vector((side * 0.075, 0.045, 0.02))
            P.arm[s] = arm_ik(target, (side * 1.0, -0.35, -0.5), hand=rz(-side * 0.5) @ rx(0.3))
    return P


# ---------------------------------------------------------------------------------------------
# Glide (loop): hanging from the control bar of the canopy wing, swept back by the air


def glide(u):
    P = Pose()
    s = math.sin(TAU * u)
    c = math.cos(TAU * u)
    lean = -0.62 + 0.02 * s
    P.hips_rot = ry(0.035 * s) @ rx(lean)
    # hang the shoulders just behind and below the bar
    sh = Vector((0.012 * s, -0.045, 0.915 + 0.006 * c))
    torso = Vector((0.0, 0.0, S.SHOULDER_Z - S.HIPS_Z))
    P.hips_pos = sh - P.hips_rot @ torso
    P.A["Spine"] = rx(0.1)
    P.A["Chest"] = rx(0.14)
    P.A["Neck"] = rx(0.3)
    P.A["Head"] = rx(0.34) @ rz(0.05 * c)
    P.A["Clavicle_R"] = ry(-0.42)
    P.A["Clavicle_L"] = ry(0.42)
    for sname, side in (("R", 1), ("L", -1)):
        grip = GLIDE_BAR + Vector((side * GLIDE_GRIP_X, 0.0, -0.062))
        P.arm[sname] = arm_ik(grip, (side * 1.0, -0.55, -0.25))
    P.leg["L"] = leg_fk(swing=-0.1 + 0.08 * s, knee=0.62 - 0.08 * s, abd=0.05, foot=-0.6, toe=-0.15)
    P.leg["R"] = leg_fk(swing=-0.42 - 0.08 * s, knee=0.22 + 0.08 * s, abd=0.04, foot=-0.75, toe=-0.2)
    P.A["Pack"] = rx(0.03 * c)
    P.A["Mantle_Back"] = rx(-0.28 + 0.06 * c)
    P.mantle_follow = 0.2
    P.mantle_side = (0.12 + 0.04 * c, 0.12 - 0.04 * c)
    P.scarf = scarf_stream(u, (0.2, -1.0, 0.0), wave=0.17, cycles=2)
    P.scarf_twist = 0.6
    return P


# name -> (pose function, frames, loop)
CLIPS = {
    "Idle": (idle, 240, True),
    "Run": (run, 48, True),
    "Jump": (jump, 30, False),
    "Fall": (fall, 48, True),
    "Roll": (roll, 36, True),
    "Glide": (glide, 96, True),
}
