/** The list `tools/load/packs.mjs` makes when the game is built: what travels in which pack, and how big it is. */
declare module 'virtual:packs' {
  export type PackName = 'home' | 'course' | 'terrace' | 'glasshouse' | 'spillway' | 'valley' | 'inside';
  const index: {
    /** Where the packs are, under the base path. */
    dir: string;
    packs: { pack: PackName; file: string; bytes: number; nodes: string[] }[];
    explorer: { file: string; bytes: number };
    maps: { name: string; file: string; bytes: number; type: string }[];
    /** Surfaces (`public/textures/p7/`) that open smaller than they are, by name. */
    first: Record<string, { file: string; bytes: number }>;
    /** Sizes of the files fetched as they are, by path under the base. */
    sizes: Record<string, number>;
  };
  export default index;
}
