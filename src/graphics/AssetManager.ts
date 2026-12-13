import { loadExplorer, type ExplorerAsset } from './ExplorerLoader';

export type { ExplorerAsset } from './ExplorerLoader';

/** Everything loaded before the first frame. Each loader degrades on its own: a missing file never blocks the game. */
export class AssetManager {
  explorer: ExplorerAsset | null = null;

  async loadAll(): Promise<void> {
    this.explorer = await loadExplorer();
  }
}
