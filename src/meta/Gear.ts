import { Tuning } from '../config/Tuning';
import type { RigId } from '../core/GameContext';
import type { SaveSystem } from './SaveSystem';

/** Effective rig numbers for a run (base tuning with the equipped gear mod folded in). */
export interface GearStats {
  /** Multiplier on distance charge (higher = faster). */
  chargeMul: number;
  /** Aegis shockwave reach (m). */
  shockRange: number;
  blinkDistance: number;
  blinkMax: number;
  /** Fraction of a full charge returned after each blink. */
  blinkRefund: number;
  magnetRadius: number;
  pulseDuration: number;
}

export interface GearMod {
  id: string;
  rig: RigId;
  name: string;
  desc: string;
  /** Banked coins to unlock. */
  cost: number;
  apply(s: GearStats): void;
}

/**
 * One mod slot per rig; mods are bought once with banked coins (earned only by running — no
 * consumables) and swapped freely. Each rig has a "reach" mod and a "tempo" mod so the choice is
 * a play-style one rather than a strict upgrade.
 */
export const GEAR: readonly GearMod[] = [
  { id: 'aegis-overcharge', rig: 'aegis', name: 'Overcharge', desc: 'Shield blast clears 50 m of track (was 30).', cost: 450, apply: (s) => (s.shockRange = 50) },
  { id: 'aegis-quickarm', rig: 'aegis', name: 'Quick Arm', desc: 'Recharges 30% faster.', cost: 900, apply: (s) => (s.chargeMul = 1.3) },
  { id: 'blink-longphase', rig: 'blink', name: 'Long Phase', desc: 'Blink 20 m (was 14), stretch up to 60 m.', cost: 450, apply: (s) => ((s.blinkDistance = 20), (s.blinkMax = 60)) },
  { id: 'blink-echo', rig: 'blink', name: 'Echo Core', desc: 'Each blink refunds 35% charge.', cost: 900, apply: (s) => (s.blinkRefund = 0.35) },
  { id: 'pulse-widefield', rig: 'pulse', name: 'Wide Field', desc: 'Magnet pulls from 14 m (was 9).', cost: 450, apply: (s) => (s.magnetRadius = 14) },
  { id: 'pulse-afterburn', rig: 'pulse', name: 'Afterburn', desc: 'Thrusters + magnet last 11 s (was 8).', cost: 900, apply: (s) => (s.pulseDuration = 11) },
];

export function baseGear(): GearStats {
  const R = Tuning.rigs;
  return {
    chargeMul: 1,
    shockRange: Tuning.overdrive.clearAhead,
    blinkDistance: R.blinkDistance,
    blinkMax: 48,
    blinkRefund: 0,
    magnetRadius: R.magnetRadius,
    pulseDuration: R.pulseDuration,
  };
}

/** Recompute `out` for `rig` from what the save has equipped. */
export function computeGear(save: SaveSystem, rig: RigId, out: GearStats): GearStats {
  Object.assign(out, baseGear());
  const id = save.data.mods.equipped[rig];
  const mod = GEAR.find((m) => m.id === id);
  if (mod && mod.rig === rig && save.data.mods.owned.includes(mod.id)) mod.apply(out);
  return out;
}

export type GearAction = 'bought' | 'equipped' | 'unequipped' | 'poor';

/** Tap on a mod chip: buy (if affordable), else toggle equip. */
export function useGear(save: SaveSystem, id: string): GearAction {
  const mod = GEAR.find((m) => m.id === id);
  if (!mod) return 'poor';
  const d = save.data;
  if (!d.mods.owned.includes(id)) {
    if (d.bank < mod.cost) return 'poor';
    d.bank -= mod.cost;
    d.mods.owned.push(id);
    d.mods.equipped[mod.rig] = id;
    save.commit();
    return 'bought';
  }
  if (d.mods.equipped[mod.rig] === id) {
    delete d.mods.equipped[mod.rig];
    save.commit();
    return 'unequipped';
  }
  d.mods.equipped[mod.rig] = id;
  save.commit();
  return 'equipped';
}
