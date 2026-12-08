/**
 * Critically damped spring, integrated with the exact closed-form solution so it is
 * stable and identical at any frame rate. (After D. Holden, "Spring-It-On".)
 */
export class CriticalSpring {
  value: number;
  velocity = 0;
  target: number;
  /** Angular frequency ω. */
  omega: number;

  constructor(initial: number, omega: number) {
    this.value = initial;
    this.target = initial;
    this.omega = omega;
  }

  /** ω such that a step response reaches `fraction` (e.g. 0.95) of the way in `seconds`. */
  static omegaForSettle(seconds: number, fraction = 0.95): number {
    // Solve 1 - (1 + x) e^-x = fraction for x = ωt with Newton iterations.
    let x = 4.0;
    for (let i = 0; i < 20; i++) {
      const f = 1 - (1 + x) * Math.exp(-x) - fraction;
      const df = x * Math.exp(-x);
      x -= f / df;
    }
    return x / seconds;
  }

  step(dt: number): void {
    const w = this.omega;
    const j0 = this.value - this.target;
    const j1 = this.velocity + j0 * w;
    const e = Math.exp(-w * dt);
    this.value = e * (j0 + j1 * dt) + this.target;
    this.velocity = e * (this.velocity - j1 * w * dt);
  }

  snap(v: number): void {
    this.value = v;
    this.target = v;
    this.velocity = 0;
  }
}
