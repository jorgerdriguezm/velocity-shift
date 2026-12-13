/**
 * The plan of the authored route: every distance other systems key off, in one place with no
 * imports, so the renderer, the generator, the zones and the landscape can all read it.
 *
 *    −46 …  96 m   the garden under the monumental tree
 *     96 … 330 m   the viaduct: an S-bend across the gorge, under the aqueduct at 175 m
 *    330 … 342 m   the broken end over the spillway
 *    342 … 484 m   the terrace and the conservatory grounds
 *    484 … 746 m   inside the glasshouse: gallery, rotunda, cistern court
 *    746 … 780 m   out onto the canyon causeway, where the endless course takes over
 */
export const PLAN = {
  gardenEnd: 96,
  /** Where the aqueduct's hero bay crosses the route. */
  crossing: 175,
  lip: 330,
  landing: 342,
  relic: 358,
  /** Receiving gate threshold: origin of the glasshouse's building frame. */
  gate: 484,
  galleryEnd: 610,
  rotunda: 640,
  cistern0: 680,
  cistern1: 720,
  /** Last metre of glasshouse paving. */
  courtEnd: 746,
  /** The authored course ends and the generator starts here. */
  end: 780,
  /** The winding island and the wild scenery fade in from here. */
  wild: 800,
  valleyY: -74,
} as const;
