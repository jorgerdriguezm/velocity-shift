/**
 * Ground-height queries. The base ground is y = 0; providers (trains, roofs, ramps, rails…)
 * register themselves and report the highest walkable top under the player's footprint.
 */
export interface SurfaceProvider {
  /**
   * Highest walkable surface top under [x − halfWidth, x + halfWidth] at track distance `d`
   * that is at most `maxY` (so you can't snap up onto a wall). Return −Infinity for none.
   */
  sampleGround(x: number, d: number, halfWidth: number, maxY: number): number;
  /** Tag of the surface the last `sampleGround` returned (e.g. 'rail'). */
  readonly lastTag?: string;
  /** Is there a wall-run panel on `side` (−1 left, +1 right) at distance `d`? */
  wallAt?(side: number, d: number): boolean;
}

export class SurfaceQuery {
  private readonly providers: SurfaceProvider[] = [];
  baseGround = 0;
  /** Tag of the surface returned by the last `groundAt` ('' = plain ground / roof). */
  lastTag = '';

  add(p: SurfaceProvider): void {
    this.providers.push(p);
  }

  remove(p: SurfaceProvider): void {
    const i = this.providers.indexOf(p);
    if (i >= 0) this.providers.splice(i, 1);
  }

  /** Highest surface ≤ maxY under the footprint. */
  groundAt(x: number, d: number, halfWidth: number, maxY: number): number {
    let h = this.baseGround;
    let tag = '';
    for (let i = 0; i < this.providers.length; i++) {
      const p = this.providers[i];
      const s = p.sampleGround(x, d, halfWidth, maxY);
      if (s > h) {
        h = s;
        tag = p.lastTag ?? '';
      }
    }
    this.lastTag = tag;
    return h;
  }

  wallAt(side: number, d: number): boolean {
    for (let i = 0; i < this.providers.length; i++) if (this.providers[i].wallAt?.(side, d)) return true;
    return false;
  }
}
