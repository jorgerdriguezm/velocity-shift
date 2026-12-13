import { loadExplorer, type ExplorerAsset } from './ExplorerLoader';
import { loadSunwaterKit, type SunwaterKit } from './SunwaterKit';

export type { ExplorerAsset } from './ExplorerLoader';

/** Everything fetched before the first frame: the hero and the Sunwater kit. Both are optional at run time. */
export class AssetManager {
  explorer: ExplorerAsset | null = null;
  kit: SunwaterKit | null = null;

  async loadAll(): Promise<void> {
    [this.explorer, this.kit] = await Promise.all([loadExplorer(), loadSunwaterKit()]);
  }
}
