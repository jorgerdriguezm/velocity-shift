/**
 * Fixed-capacity pool. All instances are created up front; `acquire` never allocates
 * unless `grow` is enabled (debug safety net — logs a warning so sizing can be fixed).
 */
export class ObjectPool<T> {
  private free: T[] = [];
  readonly active: T[] = [];

  constructor(
    private readonly factory: () => T,
    capacity: number,
    private readonly onAcquire?: (item: T) => void,
    private readonly onRelease?: (item: T) => void,
    private readonly grow = true,
  ) {
    for (let i = 0; i < capacity; i++) this.free.push(factory());
  }

  acquire(): T | null {
    let item = this.free.pop();
    if (item === undefined) {
      if (!this.grow) return null;
      console.warn('[ObjectPool] grew beyond capacity');
      item = this.factory();
    }
    this.active.push(item);
    this.onAcquire?.(item);
    return item;
  }

  release(item: T): void {
    const i = this.active.indexOf(item);
    if (i < 0) return;
    // swap-remove: O(1), order of `active` is not meaningful
    const last = this.active.length - 1;
    this.active[i] = this.active[last];
    this.active.pop();
    this.onRelease?.(item);
    this.free.push(item);
  }

  releaseAll(): void {
    while (this.active.length) this.release(this.active[this.active.length - 1]);
  }

  get size(): number {
    return this.active.length + this.free.length;
  }
}
