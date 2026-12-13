import { BufferAttribute, BufferGeometry, Color, IcosahedronGeometry, Vector3 } from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm } from './Noise';

/** Linear-space colour from an sRGB hex (for paint callbacks). */
export const lin = (hex: number): Color => new Color(hex);

const _v = new Vector3();
const _c = new Color();

/** Strip normals / uvs and weld, so displacement cannot tear seams open. */
export function welded(g: BufferGeometry): BufferGeometry {
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-4);
  g.dispose();
  return m;
}

/** Move every vertex through `fn` (in place), then rebuild smooth normals. */
export function displace(g: BufferGeometry, fn: (v: Vector3) => void): BufferGeometry {
  const P = g.getAttribute('position') as BufferAttribute;
  for (let i = 0; i < P.count; i++) {
    _v.fromBufferAttribute(P, i);
    fn(_v);
    P.setXYZ(i, _v.x, _v.y, _v.z);
  }
  P.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/** Hard edges above `deg` degrees, smooth below (hewn stone that is not faceted like a gem). */
export function creased(g: BufferGeometry, deg = 40): BufferGeometry {
  const c = toCreasedNormals(g, (deg * Math.PI) / 180);
  if (c !== g) g.dispose();
  return c;
}

/** A lumpy sphere: foliage clusters, boulders. */
export function blob(r: number, detail: number, seed: number, amp = 0.22, freq = 1.3): BufferGeometry {
  const g = welded(new IcosahedronGeometry(r, detail));
  return displace(g, (v) => {
    const n = fbm(v.x * freq / r + seed * 7.13, v.y * freq / r + seed * 3.7, v.z * freq / r - seed * 1.9, 3);
    v.multiplyScalar(1 + n * amp * 1.6);
  });
}

/**
 * A tube along a polyline with a radius per point (branches, trunks, vines). Parallel-transport
 * frames keep it from twisting; the far end is capped with a small dome.
 */
export function tube(pts: readonly Vector3[], radii: readonly number[], radial = 7, cap = true): BufferGeometry {
  const n = pts.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const T = new Vector3();
  const N = new Vector3();
  const B = new Vector3();
  const tmp = new Vector3();
  // Initial normal: anything not parallel to the first tangent.
  T.subVectors(pts[1], pts[0]).normalize();
  N.set(0, 0, 1);
  if (Math.abs(T.dot(N)) > 0.9) N.set(1, 0, 0);
  N.sub(tmp.copy(T).multiplyScalar(N.dot(T))).normalize();
  for (let i = 0; i < n; i++) {
    const t2 = new Vector3();
    if (i < n - 1) t2.subVectors(pts[i + 1], pts[i]);
    else t2.subVectors(pts[i], pts[i - 1]);
    if (i > 0) {
      const prev = new Vector3().subVectors(pts[i], pts[i - 1]).normalize();
      t2.add(prev);
    }
    t2.normalize();
    // Transport N onto the new tangent.
    N.sub(tmp.copy(t2).multiplyScalar(N.dot(t2))).normalize();
    B.crossVectors(t2, N);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const r = radii[i];
      pos.push(pts[i].x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * r, pts[i].y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * r, pts[i].z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * r);
    }
    T.copy(t2);
  }
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      const c = a + radial;
      const d = b + radial;
      idx.push(a, c, b, b, c, d);
    }
  if (cap) {
    const tip = pts[n - 1].clone().add(T.clone().multiplyScalar(radii[n - 1] * 0.8));
    const ti = pos.length / 3;
    pos.push(tip.x, tip.y, tip.z);
    const base = (n - 1) * radial;
    for (let j = 0; j < radial; j++) idx.push(base + j, ti, base + ((j + 1) % radial));
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Foliage normals: blend each vertex normal toward the direction from the crown's centre, so a
 * crown of many clusters shades as one soft volume instead of a pile of separate balls.
 */
export function softenNormals(g: BufferGeometry, center: Vector3, k = 0.55, squash = 1): void {
  const P = g.getAttribute('position') as BufferAttribute;
  const Nn = g.getAttribute('normal') as BufferAttribute;
  const n = new Vector3();
  for (let i = 0; i < P.count; i++) {
    _v.fromBufferAttribute(P, i).sub(center);
    _v.y *= squash;
    _v.normalize();
    n.fromBufferAttribute(Nn, i).multiplyScalar(1 - k).addScaledVector(_v, k).normalize();
    Nn.setXYZ(i, n.x, n.y, n.z);
  }
  Nn.needsUpdate = true;
}

/** Multiply the vertex colours of a built geometry by `fn` (baked occlusion after assembly). */
export function shade(g: BufferGeometry, fn: (x: number, y: number, z: number) => number): void {
  const P = g.getAttribute('position') as BufferAttribute;
  const C = g.getAttribute('color') as BufferAttribute;
  for (let i = 0; i < P.count; i++) {
    const k = fn(P.getX(i), P.getY(i), P.getZ(i));
    C.setXYZ(i, C.getX(i) * k, C.getY(i) * k, C.getZ(i) * k);
  }
  C.needsUpdate = true;
}

/** Colour helper for paint callbacks: mix two linear colours into `out`. */
export function mixInto(out: Color, a: Color, b: Color, t: number): Color {
  return out.copy(a).lerp(b, Math.min(1, Math.max(0, t)));
}

export { _c as scratchColor };
