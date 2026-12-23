import { BufferGeometry, DoubleSide, Group, Material, Matrix4, Mesh, MeshBasicMaterial } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { KitNode } from '../graphics/SunwaterKit';

/** Drawn only into the sun's depth map. Leaves are single sheets, so they cast from both faces. */
const CAST_SOLID = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const CAST_SHEET = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide });

interface Standing {
  node: KitNode;
  at: Matrix4;
  from: number;
  to: number;
}
interface Strip {
  mesh: Mesh;
  /** Where each piece's own triangles start in the index, in the order of the pieces; one more entry for the end. */
  starts: number[];
}

/** Every triangle the other way round: what a mirrored copy needs once the mirror is baked into it. */
function turnOver(g: BufferGeometry): void {
  const ix = g.index;
  if (!ix) return;
  for (let i = 0; i < ix.count; i += 3) {
    const a = ix.getX(i);
    ix.setX(i, ix.getX(i + 2));
    ix.setX(i + 2, a);
  }
}

/** One shadow caster (two when some of it is leaves) for all of a node's parts, instead of one draw for each. */
export function casters(node: KitNode): Mesh[] {
  const out: Mesh[] = [];
  for (const sheet of [false, true]) {
    const list = node.parts.filter((p) => (p.mat.side === DoubleSide) === sheet).map((p) => bare(p.geo));
    const geo = list.length ? mergeGeometries(list) : null;
    if (!geo) continue;
    const m = new Mesh(geo, sheet ? CAST_SHEET : CAST_SOLID);
    m.castShadow = true;
    m.name = `${node.name}:cast`;
    out.push(m);
  }
  return out;
}

function bare(g: BufferGeometry): BufferGeometry {
  const b = new BufferGeometry();
  b.setAttribute('position', g.getAttribute('position'));
  b.setIndex(g.index);
  return b;
}

/**
 * Pieces of the kit that stand still, one after another along the path (Phase 6). Drawn one by one they cost a call for
 * every material of every piece, and as many again for their shadows. Here everything of one material is one mesh, its
 * triangles in the order she passes them: a piece she has run by is dropped by starting the draw further along, so it
 * never stands between her and the camera. The surfaces, and what they cast, are the same triangles in the same places.
 */
export class Row {
  private readonly list: Standing[] = [];
  private readonly strips: Strip[] = [];
  private first = -1;
  private last = -1;

  constructor(private readonly root: Group) {}

  add(node: KitNode | null, x: number, y: number, z: number, from: number, to: number, mirror = false): void {
    if (node) this.list.push({ node, from, to, at: new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeScale(mirror ? -1 : 1, 1, 1)) });
  }

  build(name: string): void {
    this.list.sort((a, b) => a.to - b.to);
    const by = new Map<Material, (BufferGeometry[] | null)[]>();
    const solid: BufferGeometry[][] = this.list.map(() => []);
    const sheet: BufferGeometry[][] = this.list.map(() => []);
    this.list.forEach((s, i) => {
      for (const part of s.node.parts) {
        const g = part.geo.clone().applyMatrix4(s.at);
        if (s.at.determinant() < 0) turnOver(g);
        let row = by.get(part.mat);
        if (!row) by.set(part.mat, (row = this.list.map(() => null)));
        (row[i] ??= []).push(g);
        (part.mat.side === DoubleSide ? sheet : solid)[i].push(bare(g));
      }
    });
    for (const [mat, row] of by) this.strip(`${name}:${mat.name || 'part'}`, row, mat, false);
    this.strip(`${name}:cast`, solid, CAST_SOLID, true);
    this.strip(`${name}:cast leaves`, sheet, CAST_SHEET, true);
  }

  private strip(name: string, row: (BufferGeometry[] | null)[], mat: Material, cast: boolean): void {
    const flat: BufferGeometry[] = [];
    const starts: number[] = [];
    let n = 0;
    for (const gs of row) {
      starts.push(n);
      for (const g of gs ?? []) {
        flat.push(g);
        n += g.index ? g.index.count : g.getAttribute('position').count;
      }
    }
    starts.push(n);
    const geo = flat.length ? mergeGeometries(flat) : null;
    if (!geo) return;
    const mesh = new Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = !cast;
    this.root.add(mesh);
    this.strips.push({ mesh, starts });
  }

  /** What stands between here and there, for a runner at `D`; nothing at all when `on` is false. */
  show(D: number, on = true): void {
    let first = 0;
    let last = on ? this.list.length : 0;
    while (first < last && D >= this.list[first].to) first++;
    while (last > first && D <= this.list[last - 1].from) last--;
    if (first === this.first && last === this.last) return;
    this.first = first;
    this.last = last;
    for (const s of this.strips) {
      const a = s.starts[first];
      const n = s.starts[last] - a;
      s.mesh.visible = n > 0;
      s.mesh.geometry.setDrawRange(a, n);
    }
  }
}

