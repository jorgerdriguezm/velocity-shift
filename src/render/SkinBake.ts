import {
  Color,
  Float32BufferAttribute,
  Matrix4,
  MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  type Bone,
  type BufferAttribute,
  type BufferGeometry,
  type IUniform,
  type Material,
  type Mesh,
  type MeshBasicMaterial,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyCurvedWorld } from './CurvedWorld';

export interface SkinBake {
  mesh: SkinnedMesh;
  /** Repaint every vertex that came from `source` (colourways). Unlit glow parts repaint their emission. */
  recolor(source: Material, color: Color, intensity?: number): void;
}

export interface SkinBakeOptions {
  /** Private rim-light uniforms (so one character can be rim-lit harder than the rest). */
  rimUniforms?: { uRimColor: IUniform<Color>; uRimStrength: IUniform<number> };
  roughness?: number;
  metalness?: number;
}

const _rel = new Matrix4();
const _inv = new Matrix4();
const _c = new Color();

/**
 * Collapse a rigid, jointed hierarchy of small meshes into ONE skinned mesh.
 *
 * Every mesh under `root` (except those flagged `userData.noBake`) is welded to its parent joint
 * with weight 1, its material colour is baked into vertex colours and any unlit glow into a per-vertex
 * emission attribute. The joints (plain Groups) become the skeleton, so the animator keeps writing
 * the same rotations — but the whole character is one draw call and one shadow draw call.
 * Call with the rig in its rest pose; the result is added to `parent`.
 */
export function bakeSkinned(root: Object3D, parent: Object3D, opts: SkinBakeOptions = {}): SkinBake {
  root.updateMatrixWorld(true);
  parent.updateMatrixWorld(true);
  _inv.copy(parent.matrixWorld).invert();

  const bones: Object3D[] = [];
  const parts: BufferGeometry[] = [];
  const ranges = new Map<Material, { start: number; count: number; glow: boolean }[]>();
  const sources: Mesh[] = [];
  root.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && !m.userData.noBake && m.parent) sources.push(m);
  });
  let cursor = 0;
  for (const m of sources) {
    const joint = m.parent!;
    let bi = bones.indexOf(joint);
    if (bi < 0) bi = bones.push(joint) - 1;
    let g = m.geometry.clone();
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.applyMatrix4(_rel.multiplyMatrices(_inv, m.matrixWorld));
    const n = g.attributes.position.count;
    const mat = m.material as MeshStandardMaterial | MeshBasicMaterial;
    const glow = (mat as MeshBasicMaterial).isMeshBasicMaterial === true;
    const col = new Float32Array(n * 3);
    const emi = new Float32Array(n * 3);
    const std = mat as MeshStandardMaterial;
    for (let i = 0; i < n; i++) {
      if (glow) {
        emi.set([mat.color.r, mat.color.g, mat.color.b], i * 3);
      } else {
        col.set([mat.color.r, mat.color.g, mat.color.b], i * 3);
        _c.copy(std.emissive).multiplyScalar(std.emissiveIntensity);
        emi.set([_c.r, _c.g, _c.b], i * 3);
      }
    }
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    g.setAttribute('aEmis', new Float32BufferAttribute(emi, 3));
    const si = new Uint16Array(n * 4);
    const sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      si[i * 4] = bi;
      sw[i * 4] = 1;
    }
    g.setAttribute('skinIndex', new Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(sw, 4));
    parts.push(g);
    let list = ranges.get(mat);
    if (!list) ranges.set(mat, (list = []));
    list.push({ start: cursor, count: n, glow });
    cursor += n;
    joint.remove(m);
  }
  const geometry = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();

  const material = applyCurvedWorld(
    new MeshStandardMaterial({ vertexColors: true, roughness: opts.roughness ?? 0.58, metalness: opts.metalness ?? 0.05, envMapIntensity: 0.9 }),
    {
      rim: true,
      rimUniforms: opts.rimUniforms,
      key: 'skin',
      patch: (shader) => {
        shader.vertexShader = 'attribute vec3 aEmis;\nvarying vec3 vEmis;\n' + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvEmis = aEmis;');
        shader.fragmentShader = 'varying vec3 vEmis;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vEmis;');
      },
    },
  );
  const mesh = new SkinnedMesh(geometry, material);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  parent.add(mesh);
  mesh.updateMatrixWorld(true);
  mesh.bind(new Skeleton(bones as unknown as Bone[]));

  const colAttr = geometry.attributes.color as BufferAttribute;
  const emiAttr = geometry.attributes.aEmis as BufferAttribute;
  return {
    mesh,
    recolor(source, color, intensity = 1) {
      const list = ranges.get(source);
      if (!list) return;
      for (const r of list) {
        const attr = r.glow ? emiAttr : colAttr;
        for (let i = r.start; i < r.start + r.count; i++) attr.setXYZ(i, color.r * intensity, color.g * intensity, color.b * intensity);
        attr.needsUpdate = true;
      }
    },
  };
}
