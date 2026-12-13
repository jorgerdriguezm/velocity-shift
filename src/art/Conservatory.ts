import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, Shape, SphereGeometry, TorusGeometry, ConeGeometry, Vector3, type BufferGeometry } from 'three';
import { Geo } from '../render/Geo';
import { blob, softenNormals } from './Kit';
import { STONE, column, steps, weather } from './Masonry';
import { cypress, oak, stonePine, shrub } from './Trees';

export interface ConservatoryAsset {
  stone: BufferGeometry;
  brass: BufferGeometry;
  glass: BufferGeometry;
  leaves: BufferGeometry;
  bark: BufferGeometry;
}

const GLASS = 0x5fa89e;
const GLASS_TOP = 0xa9d8cf;

/**
 * The Glass & Brass Conservatory — an original design in the tradition of Victorian palm houses.
 *
 * A limestone podium with a grand stair; a sixteen-sided glazed rotunda on a masonry drum, crowned
 * by a ribbed glass dome and a lantern; two barrel-vaulted wings ending in octagonal pavilions; a
 * pedimented portico facing the path; and a planted interior that shows through the glass.
 * Local origin: centre of the rotunda on the podium floor; front faces −X; long axis along Z.
 */
export function conservatory(): ConservatoryAsset {
  const stone = new Geo();
  const brass = new Geo();
  const glass = new Geo();
  const leaves = new Geo();
  const bark = new Geo();

  // ---- Podium and stair ------------------------------------------------------------------------
  stone.add(new BoxGeometry(44, 3.2, 100), STONE.ashlar, { at: [1, -1.6, 0], paint: weather(-3.2, 3.2, 1) });
  stone.add(new BoxGeometry(45, 0.5, 101), STONE.trim, { at: [1, 0.05, 0] });
  stone.add(new BoxGeometry(45.2, 0.7, 101.2), STONE.ashlarDark, { at: [1, -2.9, 0], top: STONE.ashlar });
  const stair = steps(16, 16, 0.2, 0.42);
  stair.rotateY(-Math.PI / 2);
  stone.add(stair, 0xffffff, { at: [-21, -3.2, 0], keep: true });
  for (const sz of [-1, 1]) {
    stone.add(new BoxGeometry(7.4, 3.4, 1.4), STONE.ashlarWarm, { at: [-24.5, -1.5, sz * 8.7], paint: weather(-3.2, 3.4, 2) });
    stone.add(new SphereGeometry(0.7, 14, 10), STONE.trim, { at: [-27.6, 0.8, sz * 8.7] });
  }

  // ---- Rotunda ---------------------------------------------------------------------------------
  const R = 13;
  const N = 16;
  stone.add(new CylinderGeometry(R + 0.6, R + 0.9, 2.4, 48), STONE.ashlar, { at: [0, 1.2, 0], paint: weather(0, 2.4, 3) });
  stone.add(new CylinderGeometry(R + 1.0, R + 1.0, 0.4, 48), STONE.trim, { at: [0, 2.5, 0] });
  const wallH = 11;
  const y0 = 2.7;
  glass.add(new CylinderGeometry(R, R, wallH, N, 1, true), GLASS, { at: [0, y0 + wallH / 2, 0], top: GLASS_TOP });
  for (let i = 0; i < N * 3; i++) {
    const a = (i / (N * 3)) * Math.PI * 2 + Math.PI / N;
    const main = i % 3 === 0;
    brass.add(new BoxGeometry(main ? 0.32 : 0.12, wallH, main ? 0.4 : 0.16), STONE.brass, { at: [Math.cos(a) * R, y0 + wallH / 2, Math.sin(a) * R], rot: [0, -a, 0] });
  }
  for (const y of [y0, y0 + 3.8, y0 + 7.6, y0 + wallH]) brass.add(new TorusGeometry(R, y === y0 || y === y0 + wallH ? 0.22 : 0.12, 4, 48), STONE.brass, { at: [0, y, 0], rot: [Math.PI / 2, 0, 0] });
  // Cornice and a balustraded gallery at the foot of the dome.
  const yc = y0 + wallH;
  stone.add(new CylinderGeometry(R + 0.9, R + 0.5, 0.9, 48), STONE.trim, { at: [0, yc + 0.45, 0] });
  brass.add(new TorusGeometry(R + 0.75, 0.07, 4, 48), STONE.brass, { at: [0, yc + 1.75, 0], rot: [Math.PI / 2, 0, 0] });
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    brass.add(new BoxGeometry(0.06, 0.85, 0.06), STONE.brassDark, { at: [Math.cos(a) * (R + 0.75), yc + 1.32, Math.sin(a) * (R + 0.75)] });
  }
  // Dome: a slightly raised glass hemisphere, sixteen ribs, two rings.
  const yd = yc + 0.9;
  const sq = 0.92;
  glass.add(new SphereGeometry(R - 0.2, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), GLASS, { at: [0, yd, 0], scale: [1, sq, 1], top: GLASS_TOP });
  for (let i = 0; i < N; i++) brass.add(new TorusGeometry(R - 0.12, 0.2, 4, 28, Math.PI), STONE.brass, { at: [0, yd, 0], rot: [0, (i / N) * Math.PI, 0], scale: [1, sq, 1] });
  for (const k of [0.45, 0.8]) {
    const rr = (R - 0.1) * Math.cos(Math.asin(k));
    brass.add(new TorusGeometry(rr, 0.13, 4, 40), STONE.brass, { at: [0, yd + (R - 0.1) * k * sq, 0], rot: [Math.PI / 2, 0, 0] });
  }
  // Lantern and finial.
  const yl = yd + (R - 0.2) * sq;
  brass.add(new CylinderGeometry(2.6, 2.8, 0.5, 16), STONE.brassDark, { at: [0, yl - 0.1, 0] });
  glass.add(new CylinderGeometry(2.2, 2.2, 2.8, 8, 1, true), 0xfff0c4, { at: [0, yl + 1.5, 0], glow: 0.25 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    brass.add(new BoxGeometry(0.16, 2.8, 0.16), STONE.brass, { at: [Math.cos(a) * 2.2, yl + 1.5, Math.sin(a) * 2.2] });
  }
  brass.add(new SphereGeometry(2.5, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2), STONE.brass, { at: [0, yl + 2.9, 0], scale: [1, 0.7, 1] });
  brass.add(new ConeGeometry(0.35, 4.2, 8), STONE.brass, { at: [0, yl + 6.0, 0] });
  brass.add(new SphereGeometry(0.4, 10, 8), 0xe0b55a, { at: [0, yl + 4.1, 0] });

  // ---- Wings: barrel-vaulted glasshouses ------------------------------------------------------
  const W = 8.5;
  const wallW = 6.4;
  for (const sz of [-1, 1]) {
    const z0 = sz * 13.5;
    const z1 = sz * 41;
    const len = Math.abs(z1 - z0);
    const zc = (z0 + z1) / 2;
    stone.add(new BoxGeometry(W * 2 + 1, 1.4, len), STONE.ashlar, { at: [0, 0.7, zc], paint: weather(0, 1.4, 4) });
    stone.add(new BoxGeometry(W * 2 + 1.3, 0.3, len + 0.2), STONE.trim, { at: [0, 1.5, zc] });
    for (const sx of [-1, 1]) glass.add(new BoxGeometry(0.06, wallW, len), GLASS, { at: [sx * W, 1.65 + wallW / 2, zc], top: GLASS_TOP });
    const vault = new CylinderGeometry(W, W, len, 24, 1, true, 0, Math.PI);
    vault.rotateX(Math.PI / 2);
    vault.rotateZ(Math.PI / 2);
    glass.add(vault, GLASS, { at: [0, 1.65 + wallW, zc], top: GLASS_TOP });
    const ribs = Math.round(len / 2.5);
    for (let i = 0; i <= ribs; i++) {
      const z = z0 + (z1 - z0) * (i / ribs);
      const main = i % 2 === 0;
      brass.add(new TorusGeometry(W + 0.05, main ? 0.2 : 0.11, 4, 24, Math.PI), STONE.brass, { at: [0, 1.65 + wallW, z] });
      for (const sx of [-1, 1]) brass.add(new BoxGeometry(main ? 0.3 : 0.14, wallW, main ? 0.3 : 0.14), STONE.brass, { at: [sx * W, 1.65 + wallW / 2, z] });
    }
    for (const sx of [-1, 1]) {
      brass.add(new BoxGeometry(0.3, 0.3, len), STONE.brass, { at: [sx * W, 1.65 + wallW, zc] });
      brass.add(new BoxGeometry(0.16, 0.16, len), STONE.brass, { at: [sx * W, 1.65 + wallW * 0.5, zc] });
    }
    brass.add(new BoxGeometry(0.5, 0.5, len), STONE.brass, { at: [0, 1.65 + wallW + W, zc] });
    // Ridge cresting.
    for (let i = 0; i < len / 1.2; i++) brass.add(new ConeGeometry(0.12, 0.6, 4), STONE.brassDark, { at: [0, 1.65 + wallW + W + 0.5, z0 + sz * (i * 1.2 + 0.6)] });

    // End pavilion: octagonal, domed.
    const pz = sz * 46;
    stone.add(new CylinderGeometry(7.4, 7.6, 1.8, 8), STONE.ashlar, { at: [0, 0.9, pz], paint: weather(0, 1.8, 5) });
    glass.add(new CylinderGeometry(6.6, 6.6, 8, 8, 1, true), GLASS, { at: [0, 5.8, pz], top: GLASS_TOP });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      brass.add(new BoxGeometry(0.34, 8, 0.34), STONE.brass, { at: [Math.cos(a) * 6.6, 5.8, pz + Math.sin(a) * 6.6] });
      brass.add(new TorusGeometry(6.4, 0.16, 4, 16, Math.PI), STONE.brass, { at: [0, 9.8, pz], rot: [0, (i / 8) * Math.PI, 0], scale: [1, 0.9, 1] });
    }
    stone.add(new CylinderGeometry(7.2, 7.0, 0.6, 8), STONE.trim, { at: [0, 9.8, pz] });
    glass.add(new SphereGeometry(6.4, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), GLASS, { at: [0, 9.9, pz], scale: [1, 0.9, 1], top: GLASS_TOP });
    brass.add(new ConeGeometry(0.28, 3.4, 8), STONE.brass, { at: [0, 17.2, pz] });
  }

  // ---- Portico ---------------------------------------------------------------------------------
  const px = -16.5;
  for (let i = 0; i < 4; i++) stone.add(column(40 + i, 10, true, 0.55), 0xffffff, { at: [px, 0.3, -6 + i * 4], keep: true });
  stone.add(new BoxGeometry(4.4, 1.5, 16.2), STONE.ashlarWarm, { at: [px + 1.4, 11.05, 0], paint: weather(10, 2) });
  stone.add(new BoxGeometry(4.8, 0.45, 16.8), STONE.trim, { at: [px + 1.4, 12.0, 0] });
  const ped = new Shape();
  ped.moveTo(-8.4, 0);
  ped.lineTo(8.4, 0);
  ped.lineTo(0, 3.4);
  ped.lineTo(-8.4, 0);
  const pg = new ExtrudeGeometry(ped, { depth: 4.2, bevelEnabled: false });
  pg.rotateY(Math.PI / 2);
  stone.add(pg, STONE.ashlar, { at: [px - 0.7, 12.2, 0], paint: weather(12, 3) });
  stone.add(new BoxGeometry(4.5, 0.3, 16.6), STONE.ashlar, { at: [px + 1.4, 10.15, 0] });
  // Roof from portico to the drum.
  stone.add(new BoxGeometry(5, 0.6, 15), STONE.ashlarDark, { at: [px + 4.2, 12.1, 0] });

  // ---- Planting inside --------------------------------------------------------------------------
  const plant = (a: { bark: BufferGeometry | null; leaves: BufferGeometry }, x: number, y: number, z: number, s: number, ry = 0): void => {
    if (a.bark) bark.add(a.bark.clone(), 0xffffff, { at: [x, y, z], scale: s, rot: [0, ry, 0], keep: true });
    leaves.add(a.leaves.clone(), 0xffffff, { at: [x, y, z], scale: s, rot: [0, ry, 0], keep: true });
  };
  plant(stonePine(901), 0, 2.7, 0, 1.45);
  plant(oak(903, 1), 4, 2.7, 5, 0.75, 1.2);
  plant(oak(904, 1), -5, 2.7, -4, 0.7, 2.4);
  for (const sz of [-1, 1])
    for (let i = 0; i < 6; i++) {
      const z = sz * (16 + i * 4.3);
      plant(i % 3 === 1 ? cypress(910 + i, 1) : shrub(920 + i + (sz > 0 ? 9 : 0), 1.6 + (i % 2) * 0.5, i % 2 ? 0.6 : 0.2), (i % 2 ? 3.5 : -3.5), 1.65, z, i % 3 === 1 ? 0.55 : 1);
    }
  for (const sz of [-1, 1]) plant(shrub(950 + sz, 2.2, 0.5), 0, 1.8, sz * 46, 1);
  // Low planting in the podium beds outside.
  for (let i = 0; i < 10; i++) {
    const z = -44 + i * 9.8;
    const b = blob(1.0, 1, 77 + i, 0.3, 1.6);
    leaves.add(b, 0x3d6a2e, { at: [-19.5, 0.5, z], scale: [1.2, 0.7, 2.4], top: 0x7f9e48 });
  }

  const lg = leaves.build();
  softenNormals(lg, new Vector3(0, 6, 0), 0.25, 1);
  return { stone: stone.build(), brass: brass.build(), glass: glass.build(), leaves: lg, bark: bark.build() };
}
