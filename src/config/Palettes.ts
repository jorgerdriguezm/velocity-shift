import { Color } from 'three';

export interface BiomePalette {
  name: string;
  skyTop: Color;
  skyHorizon: Color;
  skyBottom: Color;
  sun: Color;
  cloudLit: Color;
  cloudShade: Color;
  /** Normalised direction to sun (sky disc + key light). */
  sunDir: [number, number, number];
  fog: Color;
  hemiSky: Color;
  hemiGround: Color;
  hemiIntensity: number;
  key: Color;
  keyIntensity: number;
  exposure: number;
  fogNear: number;
  fogFar: number;
  /** Sky details 0..1: star field, cloud cover, sun/moon disc size multiplier, lower-sky grid. */
  stars: number;
  clouds: number;
  sunSize: number;
  grid: number;
  /** Character rim-light colour. */
  rim: Color;
  /** Named vertex tints used by segment builders (multiply the painted textures). */
  c: Record<string, Color>;
}

const C = (hex: number): Color => new Color(hex);

/**
 * Metro Yard at dusk: peach/coral horizon under a violet-blue sky, warm sun, teal & magenta accents.
 * Shadows lean purple (hemisphere ground) instead of going muddy black.
 */
export const MetroYardDusk: BiomePalette = {
  name: 'Metro Yard',
  skyTop: C(0x2f45c9),
  skyHorizon: C(0xffa98a),
  skyBottom: C(0xb86a8f),
  sun: C(0xfff0c8),
  cloudLit: C(0xffd2b8),
  cloudShade: C(0x8a6fb8),
  sunDir: [0.45, 0.32, -1],
  fog: C(0xe7a49a),
  hemiSky: C(0xffe2cc),
  hemiGround: C(0x6a4fb0),
  hemiIntensity: 1.05,
  key: C(0xffd3a6),
  keyIntensity: 3.4,
  exposure: 1.1,
  fogNear: 45,
  fogFar: 240,
  stars: 0.7,
  clouds: 1,
  sunSize: 1,
  grid: 0,
  rim: C(0xffc9a8),
  c: {
    ground: C(0x9a8a9e),
    gantry: C(0x2fb7a8),
    gantryAlt: C(0xff6a4d),
    post: C(0x4a4f78),
    wall: C(0xe9d6c8),
    wallWarm: C(0xffc6a8),
    platform: C(0xf2e2d2),
    bench: C(0xff6a4d),
    vending: C(0x3a7bff),
    terracotta: C(0xff9a76),
    teal: C(0x6fd6c8),
    lavender: C(0xc9b3ff),
    mustard: C(0xffd66b),
    rose: C(0xff9ec2),
    sky: C(0x9fc8ff),
    skyline: C(0xb894c8),
    roofTint: C(0xd9c9d6),
    leafA: C(0x9be37a),
    leafB: C(0x6fcf9a),
    leafC: C(0xffb35c),
    bark: C(0x8a5a44),
    freightA: C(0xff6a4d),
    freightB: C(0x2fb7a8),
    freightC: C(0xffd66b),
    freightD: C(0x7b6cff),
  },
};

const SHARED = (o: Record<string, Color>): Record<string, Color> => ({ ...MetroYardDusk.c, ...o });

/**
 * Skyline Overpass at night: ink-navy sky over a magenta city glow, cool moonlight key,
 * violet bounce. Everything readable comes from emissives — windows, holo boards, lane lights.
 */
export const SkylineNight: BiomePalette = {
  name: 'Skyline Overpass',
  skyTop: C(0x070b26),
  skyHorizon: C(0x6a2f86),
  skyBottom: C(0x1a0d30),
  sun: C(0xd6e4ff),
  cloudLit: C(0x5a4f8e),
  cloudShade: C(0x1c1838),
  sunDir: [-0.35, 0.42, -1],
  fog: C(0x3a2562),
  hemiSky: C(0x8f9dff),
  hemiGround: C(0x4a1f66),
  hemiIntensity: 1.45,
  key: C(0xb6c6ff),
  keyIntensity: 2.6,
  exposure: 1.12,
  fogNear: 40,
  fogFar: 220,
  stars: 1,
  clouds: 0.55,
  sunSize: 0.55,
  grid: 0,
  rim: C(0x7fe8ff),
  c: SHARED({
    ground: C(0x4a4e68),
    deck: C(0x8a90ab),
    gantry: C(0x9aa6c8),
    gantryAlt: C(0xff3fa4),
    post: C(0x2c3150),
    wall: C(0x9aa2c2),
    wallWarm: C(0x7b86b0),
    glass: C(0x8fd8ff),
    tower: C(0x5a6390),
    towerB: C(0x3f4670),
    towerC: C(0x7a5a9a),
    skyline: C(0x3a2f6a),
    roofTint: C(0x5a5f80),
    terracotta: C(0x6a5a8a),
    teal: C(0x4a7a9a),
    lavender: C(0x6a5aa0),
    mustard: C(0x8a7a60),
    rose: C(0x8a5a8a),
    sky: C(0x5a7ab0),
    monorail: C(0xe6ecff),
  }),
};

/**
 * Sunken Aqueduct at golden hour: low amber sun raking across sandstone, teal water,
 * copper hydro-pipes, olive-green moss. Warm fog, soft long light.
 */
export const AqueductGold: BiomePalette = {
  name: 'Sunken Aqueduct',
  skyTop: C(0x4f7fd6),
  skyHorizon: C(0xf0a660),
  skyBottom: C(0xd88a5a),
  sun: C(0xffe0a0),
  cloudLit: C(0xffd9a2),
  cloudShade: C(0xb57a86),
  sunDir: [-0.55, 0.16, -1],
  fog: C(0xcf9566),
  hemiSky: C(0xffe6b8),
  hemiGround: C(0x7a5470),
  hemiIntensity: 0.92,
  key: C(0xffc27a),
  keyIntensity: 3.1,
  exposure: 1.06,
  fogNear: 70,
  fogFar: 300,
  stars: 0,
  clouds: 0.8,
  sunSize: 0.85,
  grid: 0,
  rim: C(0xffd08a),
  c: SHARED({
    ground: C(0xb09070),
    stone: C(0xc9a074),
    stoneDark: C(0x967250),
    stoneLight: C(0xdcba8c),
    moss: C(0x8aa860),
    water: C(0x48b8b8),
    copper: C(0xd2844a),
    pipeTeal: C(0x3fa59a),
    post: C(0x5a4a5a),
    gantry: C(0xd2844a),
    gantryAlt: C(0x3fa59a),
    wall: C(0xe2bd8e),
    wallWarm: C(0xf2c890),
    roofTint: C(0xc89a70),
    skyline: C(0xc89a90),
    leafA: C(0x7fae4a),
    leafB: C(0x5f8f4a),
    leafC: C(0xc8a040),
  }),
};

/**
 * Maglev Core at cyber dawn: pink dawn horizon under deep blue, white composite guideways with
 * cyan guide light, magenta energy gates, a glowing grid in the void far below.
 */
export const MaglevDawn: BiomePalette = {
  name: 'Maglev Core',
  skyTop: C(0x141c5c),
  skyHorizon: C(0xd871b4),
  skyBottom: C(0x5a3496),
  sun: C(0xffd9ee),
  cloudLit: C(0xffc2e0),
  cloudShade: C(0x5a4aa8),
  sunDir: [0.5, 0.2, -1],
  fog: C(0x6f4fae),
  hemiSky: C(0xd8e4ff),
  hemiGround: C(0x5a40a8),
  hemiIntensity: 0.8,
  key: C(0xffe4f2),
  keyIntensity: 2.3,
  exposure: 1.05,
  fogNear: 75,
  fogFar: 320,
  stars: 0.35,
  clouds: 0.45,
  sunSize: 0.7,
  grid: 1,
  rim: C(0x9ff4ff),
  c: SHARED({
    ground: C(0x6a5aa0),
    beam: C(0xaab2d8),
    beamDark: C(0x6a71a4),
    panel: C(0xc4cae8),
    panelDark: C(0x2a2f58),
    post: C(0x3a3f6a),
    gantry: C(0xc4cae8),
    gantryAlt: C(0xff4fb0),
    wall: C(0xb8bfdc),
    roofTint: C(0xc8cce6),
    skyline: C(0x6a58b0),
  }),
};

export const BIOME_PALETTES: readonly BiomePalette[] = [MetroYardDusk, SkylineNight, AqueductGold, MaglevDawn];

/** Emissive colours (linear, multiplied to HDR by the builder). */
export const Glow = {
  sodium: C(0xffb347),
  window: C(0xffd38a),
  windowCool: C(0x8fd8ff),
  neonMagenta: C(0xff3fa4),
  neonCyan: C(0x3ff7ff),
  signal: C(0xff3030),
  signalGreen: C(0x40ff7a),
  headlight: C(0xfff1c4),
};
