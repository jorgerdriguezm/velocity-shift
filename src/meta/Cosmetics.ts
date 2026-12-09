import type { SaveSystem } from './SaveSystem';

/** Runner outfit colours, by repaintable slot (see RunnerRig.applyColorway). */
export interface Colorway {
  id: string;
  name: string;
  /** Vault Shards to unlock (0 = free), or… */
  cost: number;
  /** …unlocked for free once the mission rank reaches this. */
  rank: number;
  colors: { hoodie: number; hoodieDark: number; trim: number; pants: number; accent: number; glow: number };
}

/** Scarf gradient + the sparkle stream that follows the runner. */
export interface Trail {
  id: string;
  name: string;
  cost: number;
  rank: number;
  a: number;
  b: number;
}

/**
 * Cosmetics are earned two ways, both by playing well: Vault Shards (picked up in Flux Vaults) buy
 * the shard styles, and Mission Rank unlocks the rank styles outright. Purely visual.
 */
export const COLORWAYS: readonly Colorway[] = [
  { id: 'signal', name: 'Signal', cost: 0, rank: 0, colors: { hoodie: 0xff5a2e, hoodieDark: 0xd9431f, trim: 0x19c3b1, pants: 0x2b2f6e, accent: 0xff3fa4, glow: 0x3ff7ff } },
  { id: 'voltage', name: 'Voltage', cost: 6, rank: 0, colors: { hoodie: 0xffd23a, hoodieDark: 0xd9a51f, trim: 0x23264a, pants: 0x1c1e3c, accent: 0x3ff7ff, glow: 0xfff07a } },
  { id: 'glacier', name: 'Glacier', cost: 0, rank: 3, colors: { hoodie: 0xdff3ff, hoodieDark: 0xa9cfe8, trim: 0x3f8cff, pants: 0x27407a, accent: 0x3ff7ff, glow: 0x9fe8ff } },
  { id: 'ember', name: 'Ember', cost: 12, rank: 0, colors: { hoodie: 0x2a2030, hoodieDark: 0x1a1420, trim: 0xff7a2e, pants: 0x3a1c22, accent: 0xffb02e, glow: 0xff6a2a } },
  { id: 'monarch', name: 'Monarch', cost: 0, rank: 6, colors: { hoodie: 0x7a3fd8, hoodieDark: 0x5a2aa8, trim: 0xffc23a, pants: 0x241a44, accent: 0xffc23a, glow: 0xd69bff } },
  { id: 'toxic', name: 'Toxic', cost: 20, rank: 0, colors: { hoodie: 0x7dff3a, hoodieDark: 0x4fc41f, trim: 0x1a1c24, pants: 0x20242c, accent: 0xff3fa4, glow: 0xb6ff5a } },
];

export const TRAILS: readonly Trail[] = [
  { id: 'neon', name: 'Neon', cost: 0, rank: 0, a: 0xff3fa4, b: 0x3ff7ff },
  { id: 'solar', name: 'Solar', cost: 8, rank: 0, a: 0xffc23a, b: 0xff5a2e },
  { id: 'aurora', name: 'Aurora', cost: 0, rank: 4, a: 0x5affc0, b: 0x7b6bff },
  { id: 'void', name: 'Void', cost: 24, rank: 0, a: 0xb46bff, b: 0x1a1030 },
];

export type CosmeticKind = 'colorway' | 'trail';
type Item = Colorway | Trail;

const list = (kind: CosmeticKind): readonly Item[] => (kind === 'colorway' ? COLORWAYS : TRAILS);

export function colorwayOf(save: SaveSystem): Colorway {
  return COLORWAYS.find((c) => c.id === save.data.style.colorway && cosmeticOwned(save, c)) ?? COLORWAYS[0];
}

export function trailOf(save: SaveSystem): Trail {
  return TRAILS.find((t) => t.id === save.data.style.trail && cosmeticOwned(save, t)) ?? TRAILS[0];
}

/** Free, bought with shards, or granted by mission rank. */
export function cosmeticOwned(save: SaveSystem, it: Pick<Item, 'id' | 'cost' | 'rank'>): boolean {
  if (it.cost === 0 && it.rank === 0) return true;
  if (it.rank > 0) return save.data.rank >= it.rank;
  return save.data.style.owned.includes(it.id);
}

export type CosmeticAction = 'equipped' | 'bought' | 'poor' | 'locked';

/** Tap on a style chip: equip if owned, buy with shards if affordable. */
export function useCosmetic(save: SaveSystem, kind: CosmeticKind, id: string): CosmeticAction {
  const it = list(kind).find((c) => c.id === id);
  if (!it) return 'locked';
  const d = save.data;
  let action: CosmeticAction = 'equipped';
  if (!cosmeticOwned(save, it)) {
    if (it.rank > 0) return 'locked';
    if (d.shards < it.cost) return 'poor';
    d.shards -= it.cost;
    d.style.owned.push(it.id);
    action = 'bought';
  }
  if (kind === 'colorway') d.style.colorway = id;
  else d.style.trail = id;
  save.commit();
  return action;
}
