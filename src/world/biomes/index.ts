import { AqueductGold, MaglevDawn, MetroYardDusk, SkylineNight, type BiomePalette } from '../../config/Palettes';
import { buildMetroTemplates, type SegmentTemplate } from '../SegmentTemplates';
import { buildMaglevTemplates } from './MaglevCore';
import { buildSkylineTemplates } from './SkylineOverpass';
import { buildAqueductTemplates } from './SunkenAqueduct';

/** Weather / particle levels a district asks the Atmosphere system for (0..1 each). */
export interface AtmosLevels {
  rain: number;
  mist: number;
  motes: number;
}

export interface BiomeDef {
  id: 'metro' | 'skyline' | 'aqueduct' | 'maglev';
  name: string;
  tagline: string;
  palette: BiomePalette;
  /** Curved-world strength (bend) and lateral snake (sway) for this district. */
  bend: number;
  sway: number;
  atmos: AtmosLevels;
  build(p: BiomePalette): SegmentTemplate[];
}

/** District order along the run; it loops after Maglev Core. */
export const BIOMES: readonly BiomeDef[] = [
  {
    id: 'metro',
    name: 'Metro Yard',
    tagline: 'dusk · express lines',
    palette: MetroYardDusk,
    bend: 0.00105,
    sway: 0.00055,
    atmos: { rain: 0, mist: 0, motes: 0 },
    build: buildMetroTemplates,
  },
  {
    id: 'skyline',
    name: 'Skyline Overpass',
    tagline: 'neon night · glass viaducts',
    palette: SkylineNight,
    bend: 0.00112,
    sway: 0.0005,
    atmos: { rain: 1, mist: 0, motes: 0 },
    build: buildSkylineTemplates,
  },
  {
    id: 'aqueduct',
    name: 'Sunken Aqueduct',
    tagline: 'golden hour · stone & hydro-pipes',
    palette: AqueductGold,
    bend: 0.001,
    sway: 0.00075,
    atmos: { rain: 0, mist: 1, motes: 0 },
    build: buildAqueductTemplates,
  },
  {
    id: 'maglev',
    name: 'Maglev Core',
    tagline: 'cyber dawn · suspended guideways',
    palette: MaglevDawn,
    // A gentler dip than before plus more snake: the guideway visibly curves away instead of
    // reading as a flat tube to a white vanishing point.
    bend: 0.00122,
    sway: 0.00105,
    atmos: { rain: 0, mist: 0, motes: 1 },
    build: buildMaglevTemplates,
  },
];
