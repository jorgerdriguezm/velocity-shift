"""A small FK / IK pose solver working in character axes (+X right, +Y forward, +Z up).

A pose is described anatomically (lean, twist, limb swing, planted ball of the foot, hand
targets); the solver turns it into one accumulated rotation `F` and a head position per bone,
where F = identity is the rest pose.  Those are converted to Blender pose-bone bases for
keyframing, and are also used to skin the vertices in Python so that every clip can be measured
(lowest point, foot travel, roll support) without the depsgraph.
"""
import math

from mathutils import Matrix, Quaternion, Vector

from . import spec as S
from .kit import X, Y, Z

I3 = Matrix.Identity(3)


def rx(a):
    return Matrix.Rotation(a, 3, "X")


def ry(a):
    return Matrix.Rotation(a, 3, "Y")


def rz(a):
    return Matrix.Rotation(a, 3, "Z")


def triad(d, h):
    d = d.normalized()
    h = (h - d * h.dot(d)).normalized()
    n = d.cross(h)
    return Matrix((d, h, n)).transposed()


LEG_T0_INV = triad(Vector((0, 0, -1)), X).inverted()


def arm_t0_inv(side):
    d0 = S.arm_dir(side)
    return triad(d0, d0.cross(Y)).inverted()


REST_BALL_FROM_ANKLE = Vector((0.0, S.BALL_Y, S.BALL_Z - S.ANKLE_Z))


def plant(side, ball_y, pitch=0.0, yaw=0.0, x=None, ball_z=S.BALL_Z, toe=None):
    """A leg spec with the ball of the foot placed at (x, ball_y, ball_z).

    pitch > 0 lifts the heel about the ball; the toes stay flat on the ground unless `toe`
    (radians, relative to the foot) is given.
    """
    if x is None:
        x = side * S.HIP_X
    f = rz(yaw) @ rx(-pitch)
    ball = Vector((x, ball_y, ball_z))
    ankle = ball - f @ REST_BALL_FROM_ANKLE
    return {"mode": "ik", "ankle": ankle, "foot": f, "toe_abs": rz(yaw) if toe is None else f @ rx(toe), "pole": rz(yaw) @ Y}


def free_foot(ankle, pitch=0.0, yaw=0.0, toe=0.0, pole=None):
    """A leg spec from an ankle position (swing phase): pitch > 0 points the toes down."""
    f = rz(yaw) @ rx(-pitch)
    return {"mode": "ik", "ankle": Vector(ankle), "foot": f, "toe_abs": f @ rx(toe), "pole": pole or (rz(yaw) @ Y)}


def leg_fk(swing=0.0, knee=0.0, abd=0.0, twist=0.0, foot=0.0, toe=0.0):
    """swing > 0 thigh forward, knee >= 0 flexion, abd > 0 outward, twist > 0 toe-out, foot > 0 toes up."""
    return {"mode": "fk", "swing": swing, "knee": knee, "abd": abd, "twist": twist, "foot": foot, "toe": toe}


def arm_fk(swing=0.0, abd=0.1, twist=0.0, elbow=0.25, hand=None):
    """swing > 0 arm forward, abd > 0 away from the body, twist > 0 forearm bends inward, elbow >= 0."""
    return {"mode": "fk", "swing": swing, "abd": abd, "twist": twist, "elbow": elbow, "hand": hand}


def arm_ik(wrist, pole, hand=None, hand_abs=None):
    return {"mode": "ik", "wrist": Vector(wrist), "pole": Vector(pole), "hand": hand, "hand_abs": hand_abs}


class Pose:
    def __init__(self):
        self.hips_pos = Vector((0.0, 0.0, S.HIPS_Z))
        self.hips_rot = I3.copy()
        self.A = {}
        self.leg = {"R": leg_fk(), "L": leg_fk()}
        self.arm = {"R": arm_fk(), "L": arm_fk()}
        self.scarf = None        # six absolute directions for the tail, or None for rest
        self.scarf_twist = 0.0
        self.mantle_follow = 0.5  # how much the side panels follow the upper arms
        self.mantle_side = (0.0, 0.0)  # extra outward lift of the (R, L) panels


class Skeleton:
    """Rest data read back from the Blender armature."""

    def __init__(self, arm_ob):
        self.ob = arm_ob
        self.names = [b.name for b in arm_ob.data.bones]
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in arm_ob.data.bones}
        self.rest = {b.name: b.matrix_local.copy() for b in arm_ob.data.bones}
        self.rest_inv = {n: m.inverted() for n, m in self.rest.items()}
        self.rot = {n: m.to_3x3() for n, m in self.rest.items()}
        self.head = {b.name: b.head_local.copy() for b in arm_ob.data.bones}
        self.tail = {b.name: b.tail_local.copy() for b in arm_ob.data.bones}
        # parent-first order
        order, seen = [], set()

        def visit(n):
            if n in seen:
                return
            p = self.parent[n]
            if p:
                visit(p)
            seen.add(n)
            order.append(n)

        for n in self.names:
            visit(n)
        self.order = order
        self.scarf_rest = [(self.tail[f"Scarf_{i + 1:02d}"] - self.head[f"Scarf_{i + 1:02d}"]).normalized() for i in range(S.SCARF_N)]

    # ---- solve ---------------------------------------------------------------------------------
    def solve(self, P):
        F, H = {"Root": I3.copy()}, {"Root": Vector((0, 0, 0))}
        head, parent = self.head, self.parent

        def place(n):
            p = parent[n]
            H[n] = H[p] + F[p] @ (head[n] - head[p])

        def fk(n):
            place(n)
            F[n] = F[parent[n]] @ P.A.get(n, I3)

        F["Hips"] = P.hips_rot.copy()
        H["Hips"] = P.hips_pos.copy()
        for n in ("Spine", "Chest", "Neck", "Head", "Clavicle_R", "Clavicle_L", "Pack"):
            fk(n)

        for s, side in (("R", 1), ("L", -1)):
            # ---- arm ------------------------------------------------------------------------
            up, lo, hand = f"UpperArm_{s}", f"LowerArm_{s}", f"Hand_{s}"
            place(up)
            a = P.arm[s]
            t0 = arm_t0_inv(side)
            if a["mode"] == "fk":
                R = rx(a["swing"]) @ ry(-side * a["abd"]) @ rz(side * a["twist"])
                d = F["Chest"] @ (R @ Vector((0, 0, -1)))
                h = F["Chest"] @ (R @ X)
                d2 = Quaternion(h, a["elbow"]) @ d
            else:
                n = a["wrist"] - H[up]
                dist = min(n.length, S.UPPER + S.FORE - 1e-4)
                n.normalize()
                ca = (S.UPPER**2 + dist**2 - S.FORE**2) / (2 * S.UPPER * dist)
                sa = math.sqrt(max(0.0, 1 - ca * ca))
                u = a["pole"] - n * a["pole"].dot(n)
                u.normalize()
                d = n * ca + u * sa
                d2 = (H[up] + n * dist - (H[up] + d * S.UPPER)).normalized()
                h = u.cross(n).normalized()
            F[up] = triad(d, h) @ t0
            F[lo] = triad(d2, h) @ t0
            place(lo)
            place(hand)
            if a.get("hand_abs") is not None:
                F[hand] = a["hand_abs"]
            else:
                F[hand] = F[lo] @ (a.get("hand") or I3)

            # ---- leg ------------------------------------------------------------------------
            up, lo, foot, toe = f"UpperLeg_{s}", f"LowerLeg_{s}", f"Foot_{s}", f"Toe_{s}"
            place(up)
            g = P.leg[s]
            if g["mode"] == "fk":
                R = rx(g["swing"]) @ ry(-side * g["abd"]) @ rz(-side * g["twist"])
                d = F["Hips"] @ (R @ Vector((0, 0, -1)))
                h = F["Hips"] @ (R @ X)
                d2 = Quaternion(h, -g["knee"]) @ d
                F[up] = triad(d, h) @ LEG_T0_INV
                F[lo] = triad(d2, h) @ LEG_T0_INV
                F[foot] = F[lo] @ rx(g["foot"])
                F[toe] = F[foot] @ rx(g["toe"])
            else:
                n = g["ankle"] - H[up]
                dist = min(n.length, S.THIGH + S.SHIN - 2e-4)
                n.normalize()
                ca = (S.THIGH**2 + dist**2 - S.SHIN**2) / (2 * S.THIGH * dist)
                sa = math.sqrt(max(0.0, 1 - ca * ca))
                u = g["pole"] - n * g["pole"].dot(n)
                u.normalize()
                d = n * ca + u * sa
                d2 = (H[up] + n * dist - (H[up] + d * S.THIGH)).normalized()
                h = n.cross(u).normalized()
                F[up] = triad(d, h) @ LEG_T0_INV
                F[lo] = triad(d2, h) @ LEG_T0_INV
                F[foot] = g["foot"]
                F[toe] = g["toe_abs"]
            place(lo)
            place(foot)
            place(toe)

        # ---- mantle: the side panels ride up with the upper arms -------------------------------
        fc_inv = F["Chest"].inverted()
        for i, (s, side) in enumerate((("R", 1), ("L", -1))):
            n = f"Mantle_{s}"
            place(n)
            if n in P.A:
                F[n] = F["Chest"] @ P.A[n]
            else:
                q = (fc_inv @ F[f"UpperArm_{s}"]).to_quaternion()
                ang = q.angle * P.mantle_follow
                ang = min(ang, 1.15)
                rel = Quaternion(q.axis, ang).to_matrix() if q.angle > 1e-5 else I3
                F[n] = F["Chest"] @ rel @ ry(-side * P.mantle_side[i])
        fk("Mantle_Back")

        # ---- scarf: absolute directions (root space), minimal twist ------------------------------
        prev = "Chest"
        for i in range(S.SCARF_N):
            n = f"Scarf_{i + 1:02d}"
            place(n)
            if P.scarf is None:
                F[n] = F[prev] if i else F["Chest"]
            else:
                q = self.scarf_rest[i].rotation_difference(P.scarf[i].normalized())
                tw = Quaternion(P.scarf[i].normalized(), P.scarf_twist * (i + 1) / S.SCARF_N)
                F[n] = (tw @ q).to_matrix()
            prev = n
        return F, H

    # ---- conversions -----------------------------------------------------------------------------
    def pose_matrices(self, F, H):
        """Armature-space 4x4 pose matrix per bone."""
        return {n: Matrix.Translation(H[n]) @ (F[n] @ self.rot[n]).to_4x4() for n in self.order}

    def bases(self, F, H):
        """Blender pose-bone basis (location, quaternion) per bone."""
        M = self.pose_matrices(F, H)
        out = {}
        for n in self.order:
            p = self.parent[n]
            if p:
                b = (M[p] @ self.rest_inv[p] @ self.rest[n]).inverted() @ M[n]
            else:
                b = self.rest_inv[n] @ M[n]
            out[n] = (b.to_translation(), b.to_quaternion())
        return out

    def skin_matrices(self, F, H):
        """Per-bone matrix taking a rest-pose point to its posed position."""
        return {n: Matrix.Translation(H[n]) @ F[n].to_4x4() @ Matrix.Translation(-self.head[n]) for n in self.order}


def skin_points(parts, SM, only_support=False):
    """Linear-blend skin all part vertices with skin matrices SM -> list of Vectors."""
    out = []
    for p in parts:
        if only_support and not p.support:
            continue
        for co, w in zip(p.verts, p.w):
            v = Vector((0.0, 0.0, 0.0))
            for b, x in w.items():
                v += (SM[b] @ co) * x
            out.append(v)
    return out


__all__ = ["Pose", "Skeleton", "plant", "free_foot", "leg_fk", "arm_fk", "arm_ik", "skin_points", "rx", "ry", "rz", "I3", "X", "Y", "Z"]
