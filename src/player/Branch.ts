import { BufferAttribute, BufferGeometry, Color, Vector3 } from 'three';
import { onSail } from './Glider';

/**
 * The flowering branch of a first three-leaf relay (Phase 6): raised embroidery on the wing's two trailing panels, either
 * side of the keel. Thread, not paint: a stem in cross-stitch, leaves in two greens with a gold vein, coral flowers with a
 * gold eye, all with a cream outline so that it reads on any cloth. It lies on both faces of the sail and moves with it.
 */
export function branchGeometry(): BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new Color();
  const a = new Vector3();
  const b = new Vector3();
  const n = new Vector3();
  const u = new Vector3();
  const w = new Vector3();
  let face = 1;
  /** A point of the cloth, `lift` off it on the face being sewn. */
  const at = (s: number, v: number, lift: number): Vector3 => {
    onSail(s + 0.01, v, u).sub(onSail(s - 0.01, v, a));
    onSail(s, v + 0.02, w).sub(onSail(s, v - 0.02, b));
    n.crossVectors(w, u).normalize();
    if (n.y < 0) n.negate();
    return onSail(s, v, new Vector3()).addScaledVector(n, face > 0 ? lift : -lift);
  };
  const poly = (pts: readonly (readonly [number, number])[], lift: number, hex: number, shade = 1): void => {
    const o = pos.length / 3;
    c.set(hex).multiplyScalar(shade);
    for (const [s, v] of pts) {
      const p = at(s, v, lift);
      pos.push(p.x, p.y, p.z);
      col.push(c.r, c.g, c.b);
    }
    for (let i = 1; i < pts.length - 1; i++) idx.push(o, o + i, o + i + 1);
  };
  /** Chord metres to `v`, span metres to `s` (near the trailing panels the chord is about 0.9 m, the half span 1.3). */
  const SV = 1 / 0.9;
  const SS = 1 / 1.3;
  const leafAt = (s: number, v: number, ang: number, L: number, hex: number): void => {
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const shape = (k: number, W: number): [number, number][] =>
      [[0, 0], [0.3, 0.8], [0.62, 0.85], [1, 0], [0.62, -0.85], [0.3, -0.8]].map(([t, q]) => {
        const x = (t - 0.5) * L * k + 0.5 * L;
        return [s + (dx * x - dy * q * W) * SS, v + (dy * x + dx * q * W) * SV];
      });
    poly(shape(1.16, L * 0.25), 0.005, 0xfff3d8);
    poly(shape(1, L * 0.19), 0.0075, hex);
    poly([[s + dx * L * 0.1 * SS, v + dy * L * 0.1 * SV], [s + (dx * L * 0.5 - dy * 0.004) * SS, v + (dy * L * 0.5 + dx * 0.004) * SV], [s + dx * L * 0.9 * SS, v + dy * L * 0.9 * SV], [s + (dx * L * 0.5 + dy * 0.004) * SS, v + (dy * L * 0.5 - dx * 0.004) * SV]], 0.0095, 0xffcb3d);
  };
  const flower = (s: number, v: number, r: number, turn: number): void => {
    for (const [k, lift, hex] of [[1.2, 0.006, 0xfff3d8], [1, 0.0085, 0xff6a4d]] as const)
      for (let i = 0; i < 5; i++) {
        const g = turn + (i * Math.PI * 2) / 5;
        const p = (t: number, q: number): [number, number] => [s + Math.cos(g + q) * t * r * k * SS, v + Math.sin(g + q) * t * r * k * SV];
        poly([[s, v], p(0.72, -0.5), p(1.02, -0.22), p(1.02, 0.22), p(0.72, 0.5)], lift, hex, 0.94 + 0.06 * (i % 2));
      }
    const eye: [number, number][] = [];
    for (let i = 0; i < 7; i++) eye.push([s + Math.cos((i * Math.PI * 2) / 7) * r * 0.27 * SS, v + Math.sin((i * Math.PI * 2) / 7) * r * 0.27 * SV]);
    poly(eye, 0.011, 0xffcb3d);
  };
  for (face of [1, -1])
    for (const m of [-1, 1]) {
      // The bough: from beside the keel out along the trailing edge, rising toward the tip.
      const bough = (t: number): [number, number] => [m * (0.09 + 0.62 * t), 0.86 - 0.05 * Math.sin(t * 7) - 0.2 * t * t];
      const N = 26;
      for (let i = 0; i < N; i++) {
        const [s0, v0] = bough(i / N);
        const [s1, v1] = bough((i + 0.82) / N);
        const h = 0.0105 * (1.25 - 0.7 * (i / N));
        poly([[s0, v0 - h], [s1, v1 - h * 0.8], [s1, v1 + h * 0.8], [s0, v0 + h]], 0.006, 0x6b4526);
        poly([[s0, v0 - h * 0.35], [s1, v1 - h * 0.3], [s1, v1 + h * 0.3], [s0, v0 + h * 0.35]], 0.008, 0xd9a24a);
      }
      const out = m > 0 ? 0 : Math.PI;
      const L = [0.09, 0.2, 0.31, 0.43, 0.55, 0.68, 0.8, 0.92];
      L.forEach((t, i) => {
        const [s, v] = bough(t);
        const up = i & 1 ? -1 : 1;
        leafAt(s, v, out + m * up * (0.9 - 0.25 * t), 0.115 - 0.03 * t, i % 3 ? 0x4fa85a : 0x8fcf57);
      });
      const [es, ev] = bough(1);
      leafAt(es, ev, out - m * 0.35, 0.09, 0x8fcf57);
      for (const [t, dv, r] of [[0.15, -0.075, 0.058], [0.37, 0.06, 0.05], [0.49, -0.07, 0.062], [0.74, 0.055, 0.046], [0.86, -0.055, 0.04]] as const) {
        const [s, v] = bough(t);
        flower(s, v + dv, r, t * 9);
      }
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('glow', new BufferAttribute(new Float32Array(pos.length / 3), 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
