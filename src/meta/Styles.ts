export interface Style {
  id: string;
  name: string;
  /** Expedition rank that unlocks it for free. */
  rank: number;
  /** Or buy it early with Relic Shards. */
  shards: number;
  /** Main colour, trim colour (sRGB). */
  color: number;
  trim: number;
}

/** Cloak styles recolour the poncho and the Wind-Scarf. */
export const CLOAKS: readonly Style[] = [
  { id: 'coral', name: 'Sunset Coral', rank: 1, shards: 0, color: 0xff7a59, trim: 0xffe6a8 },
  { id: 'lagoon', name: 'Lagoon Teal', rank: 3, shards: 6, color: 0x1fb8a6, trim: 0xd9fff2 },
  { id: 'marigold', name: 'Marigold', rank: 6, shards: 12, color: 0xffb81f, trim: 0xfff3c4 },
  { id: 'orchid', name: 'Orchid Dusk', rank: 10, shards: 20, color: 0xa55be0, trim: 0xffd0f0 },
  { id: 'moss', name: 'Moss Ranger', rank: 15, shards: 30, color: 0x5fa83c, trim: 0xf2e9b8 },
  { id: 'starlit', name: 'Starlit Indigo', rank: 22, shards: 45, color: 0x3d4fd6, trim: 0xa8f4ff },
];

/** Glider styles recolour the Canopy Glide wing. */
export const GLIDERS: readonly Style[] = [
  { id: 'leaf', name: 'Leaf Wing', rank: 1, shards: 0, color: 0x7fd24a, trim: 0xe9ffb0 },
  { id: 'fan', name: 'Coral Fan', rank: 4, shards: 8, color: 0xff6f8f, trim: 0xffe2c8 },
  { id: 'kite', name: 'Brass Kite', rank: 8, shards: 16, color: 0xe0a83a, trim: 0xfff0b8 },
  { id: 'moth', name: 'Mist Moth', rank: 13, shards: 26, color: 0xb59cf2, trim: 0xf4eaff },
  { id: 'sun', name: 'Sunfeather', rank: 20, shards: 40, color: 0xffd23f, trim: 0xff8a3c },
];

export const styleById = (list: readonly Style[], id: string): Style => list.find((s) => s.id === id) ?? list[0];
