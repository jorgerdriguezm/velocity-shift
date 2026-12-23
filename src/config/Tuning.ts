/** Lane spacing (m). Lanes sit at x = −LANE, 0, +LANE. */
export const LANE = 2.0;

export const Tuning = {
  sim: { step: 1 / 120, maxFrameDt: 0.05 },
  input: { bufferWindowMs: 150, swipeDeadzonePx: 25, swipeMaxMs: 400, doubleTapMs: 280, doubleTapSlopPx: 44 },
  lane: { settle: 0.12 },
  player: {
    gravity: 46,
    jumpV: 14.2,
    /** Seconds after running off an edge in which a jump still counts. */
    coyote: 0.09,
    slamV: -34,
    rollTime: 0.6,
    /** Canopy Glide: seconds of glider per airtime, and its sink rate (m/s). */
    glideMax: 1.8,
    glideFall: 1.9,
    glideEase: 9,
    dashTime: 0.3,
    dashCooldown: 0.7,
    dashBoost: 1.4,
    halfW: 0.32,
    halfL: 0.3,
    height: 1.5,
    rollHeight: 0.72,
    glideHeight: 1.0,
    /** Bounce-Mushroom launch (reaches the High Canopy walkways) and the lower "chain" bounce. */
    bounceV: 22.8,
    chainBounceV: 15,
    /** Landing on top of a ruin block from above: a free hop instead of a crash. */
    hopV: 8.5,
    /** Boost ring: lift (m/s), speed multiplier and its duration (s). */
    ringV: 12,
    ringBoost: 1.22,
    ringTime: 1.0,
  },
  speed: { start: 13, max: 25, ramp: 3000 },
  course: { highY: 4.6, ahead: 180, behind: 28 },
  /**
   * Phase 5: the wind over the gorge (src/player/Flight.ts), in lane space. `u` is how far she is to the right of the
   * easy line; everything lateral is relative to the current, which carries her along it by itself.
   */
  wind: {
    /** Throw of the leaf ramp (m/s up), and the spring that takes her to the current's height (rad/s). */
    rampV: 13,
    liftOmega: 4.4,
    /** Seconds after the take-off before the glider opens. */
    open: 0.2,
    /** Sideways push of a held turn (m/s²), and how quickly the air takes it up again (s): held, turned against, let go. */
    push: 12,
    holdTau: 0.42,
    turnTau: 0.2,
    driftTau: 0.62,
    /** Hands off, the current leads her gently back to its middle (1/s²). */
    centre: 0.7,
    /** How far a turn has to be held for (s) before it counts as the one that went for the stamp. */
    minTurn: 0.05,
    /** Seconds after a landing in which a stone met at once is a stumble and not a crash. */
    settle: 0.6,
    /** Touch: pixels of sideways drag for a full turn, and the pixels that mean nothing yet. */
    dragFull: 54,
    dragDead: 6,
  },
  /**
   * Phase 6: the spillway (src/player/Ride.ts). `u` is how far up the channel's outer wall she is (m along the surface);
   * the water carries her along it at the running speed.
   */
  ride: {
    /** Her weight on the slope and the push of a held turn (m/s²), and how fast the water takes her climb up (s): held, turned against, let go. */
    weight: 20,
    push: 17,
    holdTau: 0.42,
    turnTau: 0.22,
    driftTau: 0.5,
    /** A turn smaller than this is no turn (the drag's own dead zone comes before it). */
    dead: 0.12,
    /** The rim turns her back from this far below the top of the wall (m), this firmly (rad/s). */
    rim: 0.3,
    wall: 11,
    /** Above this on the wall she gathers its throw, all of it in this long (s). */
    high: 2.1,
    chargeTime: 1.4,
    /** Off the crest: straight up (m/s), what the wall's slope and what a gathered bank add, and how much she carries away from the wall. */
    liftV: 11.5,
    liftWall: 1.6,
    liftCharge: 1.8,
    carry: 2.6,
    carryCharge: 2.8,
    /**
     * And how high the air over the crest then holds her: a throw from this far up the wall, over this span (m), is worth
     * `throwWall` of it, a gathered bank the rest. No throw at all leaves her `sink` metres under the line of the crown.
     */
    throwFrom: 0.9,
    throwSpan: 2.2,
    throwWall: 0.62,
    sink: 2.7,
    /** A jump before the lift zone: a skip off the water (m/s up). */
    hop: 7.5,
    /**
     * Height for pace, as the camera feels it (her course along the route never changes): a metre climbed costs this share, a
     * metre dropped gives it back, never more than `surge` either way, settling over `surgeTau` s (`airTau` once she has left
     * the water). `inlet`: the shove as it takes her.
     */
    trade: 0.055,
    surge: 0.14,
    surgeTau: 0.85,
    airTau: 0.6,
    inlet: 0.06,
  },
  /** Phase 5: what each wearable changes. Expedition only; with none worn every number above stands alone. */
  gear: {
    /** Wind brooch: a held turn deepens from `bankFrom` to `bankTo` seconds until it pushes this much harder. */
    bankGain: 2.15,
    bankFrom: 0.12,
    bankTo: 0.5,
    /** Sail clasp: drift dies this fast (s) once she lets go. */
    claspTau: 0.11,
    /** Canal boots: a dash tapped this long (s) before a safe landing waits for the ground. */
    heelWindow: 0.18,
    /** Vine cuffs: length of a sweep (s), how far it reaches ahead, to the sides and up (m), and how hard it pulls (1/s). */
    sweepTime: 1.5,
    sweepAhead: 3.6,
    sweepSide: 4.6,
    sweepUp: 2.4,
    sweepPull: 9,
    /** Reed sash: a carve held this long (s) arms it; a turn at least this full the other way spends it: that fast across (m/s), for that long (s). */
    sashArm: 0.38,
    sashTurn: 0.45,
    sashSpeed: 15,
    sashTime: 0.3,
    sashDrag: 1.2,
    /** Kingfisher pin: how hard the plunge pool throws her back up (m/s). */
    pinV: 19,
  },
  zone: { length: 600, blend: 90 },
  stumble: { chase: 5.5, invuln: 0.9, slow: 0.62, recover: 1.6 },
  flow: { window: 4.5, tiers: [0, 2, 5, 9] as readonly number[] },
  camera: {
    // The chase framing on a wide screen: metres behind and above the runner, the point looked at,
    // and how much of a jump's height the camera (airCam) and its aim point (airLook) follow.
    distance: 5.6,
    height: 2.95,
    lookAhead: 10,
    lookHeight: 1.6,
    airCam: 0.55,
    airLook: 0.7,
    /** 0..1: how far the camera slides to the outside of a bend so the runner stays centred (see CameraRig). */
    bendHold: 0,
    /** The same on a tall phone: a higher camera pitched down, horizon in the top quarter. */
    tall: { distance: 6.2, height: 6.0, lookAhead: 4.6, lookHeight: 1.2, airCam: 0.55, airLook: 0.7, bendHold: 0 },
    /**
     * Camera C (the default): Camera B framed about 18 % nearer the explorer, set separately for the two
     * compositions against the framing measurements in tools/camera-trace.mjs.
     *   wide  lower and closer, pitched down a little more so the route ahead keeps its share of the
     *         picture and the feet keep their margin; the aim point follows a jump less (airLook),
     *         which keeps the landing spot from dropping further out of frame than it does in B.
     *   tall  closer and a metre lower at nearly the same downward angle; the camera slides with the
     *         bend preview (bendHold) so the larger explorer is not pushed toward the outside edge,
     *         and pans a larger share of a lane change for the same reason.
     */
    /**
     * Phase 5, the wind route only: the camera goes with her over the gorge (`follow` of her offset), a little farther
     * back and higher so the bridge stays in the picture below, and rises with her. The ground framing is untouched.
     */
    aloft: { follow: 0.9, distance: 1.1, height: 0.45, tallDistance: 1.6, tallHeight: 0.5, airCam: 0.95, airLook: 0.72, quick: 1.1 },
    /**
     * Phase 6, the spillway only: the camera slides out over the channel with her, a little farther back and higher so the
     * wall, the kerb and the crest ahead are all in the picture; it climbs with her only a little.
     * `roll` (rad, wide and tall): the picture leans with the wall she is on. `open` (° for all of `ride.surge`): it widens as she
     * drops in and gathers pace, and closes as the climb takes it from her; and she draws away from it and comes back to it,
     * by `pull` m for each second of all her pace, never more than `pullMax`, settling over `pullTau` s.
     */
    skim: { follow: 0.66, tallFollow: 0.9, distance: 0.9, height: 0.35, tallDistance: 1.0, tallHeight: 0.55, airCam: 0.3, airLook: 0.35, quick: 0.35, roll: 0.085, tallRoll: 0.065, open: 26, tallOpen: 18, pull: 11, pullMax: 0.95, pullTau: 0.7 },
    /**
     * Phase 6, the hanging tree: as it opens she looks up, and the picture with her (`up` m at the aim point, wide and tall;
     * in, held, out in s). And under its cradle the camera stays this low, or it would pass through the brass.
     */
    gaze: { up: 1.9, tallUp: 1.75, into: 0.35, hold: 1.0, out: 0.8 },
    duck: { y: 7.55, from: 624, until: 655 },
    /**
     * Phase 6, the high walkway: on the ground beneath it the picture goes under the deck with her. From its usual height
     * the portrait camera stood on the boards and she was out of sight for 45 m, just where both ways to the tree come home.
     */
    under: { y: 3.15, from: 600, until: 676.5, ease: 0.1 },
    close: {
      wide: { distance: 4.6, height: 2.6, lookAhead: 10, lookHeight: 0.6, airCam: 0.55, airLook: 0.4, bendHold: 0 },
      tall: { distance: 5.2, height: 5.0, lookAhead: 4.6, lookHeight: 1.0, airCam: 0.55, airLook: 0.7, bendHold: 1 },
      /** Pan share of the lateral spring for this framing (the settle times are Camera B's). */
      follow: 0.34,
      tallFollow: 0.72,
    },
    fov: 60,
    fovSpeed: 9,
    /** Original rig (Camera A): share of the runner's lane offset the camera origin trails. */
    followX: 0.62,
    /**
     * Steady rig (Phase 01 candidate): pan share and 95 % settle time, wide screen → tall phone.
     * The phone values started at 0.59 / 0.18 s; they follow a little more and a little sooner so the
     * explorer keeps a wider margin from the screen edge in a fast sweep on a narrow phone.
     */
    steady: { follow: 0.34, settle: 0.26, tallFollow: 0.64, tallSettle: 0.16 },
  },
} as const;

/** Cruise speed (m/s) at track distance `d`: a pure function of distance, so the generator can plan with it. */
export function speedAt(d: number): number {
  const s = Tuning.speed;
  const u = Math.min(1, Math.max(0, d) / s.ramp);
  return s.start + (s.max - s.start) * (1 - (1 - u) * (1 - u));
}
