"""Evidence renders: the gameplay-angle silhouette sheet and the shaded turnaround."""
import math
import os

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

# ---- a tiny 5x7 bitmap font so the sheets can be labelled without any external library ---------
_FONT = {
    "A": "01110 10001 10001 11111 10001 10001 10001", "B": "11110 10001 11110 10001 10001 10001 11110",
    "C": "01111 10000 10000 10000 10000 10000 01111", "D": "11110 10001 10001 10001 10001 10001 11110",
    "E": "11111 10000 11110 10000 10000 10000 11111", "F": "11111 10000 11110 10000 10000 10000 10000",
    "G": "01111 10000 10000 10011 10001 10001 01111", "H": "10001 10001 11111 10001 10001 10001 10001",
    "I": "11111 00100 00100 00100 00100 00100 11111", "J": "00111 00010 00010 00010 00010 10010 01100",
    "K": "10001 10010 11100 10100 10010 10001 10001", "L": "10000 10000 10000 10000 10000 10000 11111",
    "M": "10001 11011 10101 10101 10001 10001 10001", "N": "10001 11001 10101 10011 10001 10001 10001",
    "O": "01110 10001 10001 10001 10001 10001 01110", "P": "11110 10001 10001 11110 10000 10000 10000",
    "Q": "01110 10001 10001 10001 10101 10010 01101", "R": "11110 10001 10001 11110 10100 10010 10001",
    "S": "01111 10000 10000 01110 00001 00001 11110", "T": "11111 00100 00100 00100 00100 00100 00100",
    "U": "10001 10001 10001 10001 10001 10001 01110", "V": "10001 10001 10001 10001 10001 01010 00100",
    "W": "10001 10001 10001 10101 10101 11011 10001", "X": "10001 10001 01010 00100 01010 10001 10001",
    "Y": "10001 10001 01010 00100 00100 00100 00100", "Z": "11111 00001 00010 00100 01000 10000 11111",
    "0": "01110 10001 10011 10101 11001 10001 01110", "1": "00100 01100 00100 00100 00100 00100 01110",
    "2": "01110 10001 00001 00110 01000 10000 11111", "3": "11110 00001 00001 01110 00001 00001 11110",
    "4": "00010 00110 01010 10010 11111 00010 00010", "5": "11111 10000 11110 00001 00001 10001 01110",
    "6": "00110 01000 10000 11110 10001 10001 01110", "7": "11111 00001 00010 00100 01000 01000 01000",
    "8": "01110 10001 10001 01110 10001 10001 01110", "9": "01110 10001 10001 01111 00001 00010 01100",
    " ": "00000 00000 00000 00000 00000 00000 00000", ".": "00000 00000 00000 00000 00000 01100 01100",
    "-": "00000 00000 00000 11111 00000 00000 00000", ":": "00000 01100 01100 00000 01100 01100 00000",
    "/": "00001 00001 00010 00100 01000 10000 10000", "(": "00010 00100 01000 01000 01000 00100 00010",
    ")": "01000 00100 00010 00010 00010 00100 01000", "@": "01110 10001 10111 10101 10111 10000 01111",
    "+": "00000 00100 00100 11111 00100 00100 00000", ",": "00000 00000 00000 00000 01100 00100 01000",
    "=": "00000 00000 11111 00000 11111 00000 00000", "%": "11001 11010 00010 00100 01000 01011 10011",
}


def stamp(img, text, x, y, scale=2, color=(0.1, 0.1, 0.1)):
    """Draw text on an (h, w, 3) float image; (x, y) is the top-left corner in pixels."""
    h = img.shape[0]
    for ch in text.upper():
        rows = _FONT.get(ch, _FONT[" "]).split()
        for r, bits in enumerate(rows):
            for c, bit in enumerate(bits):
                if bit == "1":
                    y0 = h - (y + (r + 1) * scale)
                    img[max(0, y0): max(0, y0 + scale), x + c * scale: x + (c + 1) * scale] = color
        x += 6 * scale
    return img


def load_rgb(path):
    im = bpy.data.images.load(path, check_existing=False)
    w, h = im.size
    a = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, im.channels)[:, :, :3].copy()
    bpy.data.images.remove(im)
    return a


def save_rgb(arr, path):
    h, w, _ = arr.shape
    im = bpy.data.images.new("out", w, h, alpha=False)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(arr, 0, 1)
    im.pixels.foreach_set(rgba.ravel())
    im.filepath_raw = path
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)


def paste(dst, src, x, y):
    """Paste src with its top-left at (x, y) (pixel rows counted from the top)."""
    H = dst.shape[0]
    h, w, _ = src.shape
    dst[H - y - h: H - y, x: x + w] = src
    return dst


def box_down(a, k):
    h, w, c = a.shape
    h2, w2 = h // k, w // k
    return a[: h2 * k, : w2 * k].reshape(h2, k, w2, k, c).mean(axis=(1, 3))


def look_at(cam, pos, target):
    cam.location = Vector(pos)
    d = Vector(target) - Vector(pos)
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def game_camera(scene, cam, portrait):
    """The game's chase camera (CameraRig.ts), converted from three.js (x, y, z) to Blender (x, -z, y)."""
    if portrait:
        look_at(cam, (0, -6.2, 6.0), (0, 4.6, 1.2))
        cam.data.sensor_fit = "VERTICAL"
        cam.data.angle_y = math.radians(88.0)   # Renderer.verticalFovFor(60) at 390:844
        return 390, 844
    look_at(cam, (0, -5.6, 2.95), (0, 10.0, 1.6))
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle_y = math.radians(60.0)
    return 1280, 720


def workbench_flat(scene, colour=None):
    scene.render.engine = "BLENDER_WORKBENCH"
    sh = scene.display.shading
    sh.light = "FLAT"
    sh.show_shadows = False
    sh.show_cavity = False
    sh.show_object_outline = False
    if colour is None:
        sh.color_type = "VERTEX"
    else:
        sh.color_type = "SINGLE"
        sh.single_color = colour
    scene.display.render_aa = "8"
    scene.view_settings.view_transform = "Standard"
    scene.render.film_transparent = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new("World")
    scene.world.use_nodes = False
    scene.world.color = (1, 1, 1)


def render_crop(scene, cam, points, res, scale, pad, cell, path):
    """Render the region of the game frame around `points` at `scale`x the game's pixel size.

    Returns (image (cell_h, cell_w, 3), character height in game pixels).
    """
    W, H = res
    scene.render.resolution_x = W * scale
    scene.render.resolution_y = H * scale
    scene.render.resolution_percentage = 100
    bpy.context.view_layer.update()
    uv = [world_to_camera_view(scene, cam, p) for p in points]
    x0, x1 = min(p.x for p in uv), max(p.x for p in uv)
    y0, y1 = min(p.y for p in uv), max(p.y for p in uv)
    px_h = (y1 - y0) * H
    cw, ch = cell[0] / (W * scale), cell[1] / (H * scale)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 + pad / (H * scale)
    bx0, by0 = cx - cw / 2, cy - ch / 2
    scene.render.use_border = True
    scene.render.use_crop_to_border = True
    scene.render.border_min_x = max(0.0, bx0)
    scene.render.border_max_x = min(1.0, bx0 + cw)
    scene.render.border_min_y = max(0.0, by0)
    scene.render.border_max_y = min(1.0, by0 + ch)
    scene.render.filepath = path
    scene.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)
    scene.render.use_border = False
    img = load_rgb(path)
    out = np.ones((cell[1], cell[0], 3), dtype=np.float32)
    h, w = min(img.shape[0], cell[1]), min(img.shape[1], cell[0])
    out[:h, :w] = img[:h, :w]
    os.remove(path)
    return out, px_h
