// Plan and elevation views of the authored world, for checking layout against the route.
//
//   node tools/plan.mjs --out shots/sunwater/plan [--dist dist] [--at 200] [--cx 30 --cz -240 --span 520]
//                       [--view top|east|south]
//
// Freezes the run at --at metres (so distance-dependent detail levels are what a runner there sees),
// then renders the scene through an orthographic camera fixed to the world: north (down-track at the
// start) is up in the top view.
import { mkdirSync } from 'node:fs';
import { VIEWPORTS, deterministic, installDriver, launch, openGame, parseArgs, serveDist, setHud, withDebug } from './lib/harness.mjs';

const args = parseArgs(process.argv.slice(2), { out: 'shots/plan', dist: 'dist', at: '200', cx: '30', cz: '-240', span: '520', view: 'top', base: '/' });
const server = args.url ? null : await serveDist(args.dist, { base: args.base });
const browser = await launch();
const ctx = await browser.newContext(VIEWPORTS.desktop);
await deterministic(ctx);
const page = await openGame(ctx, withDebug(args.url ?? server.url, args.query ?? ''), { errors: [] });
await installDriver(page);
await setHud(page, false);
mkdirSync(args.out, { recursive: true });
for (const view of String(args.view).split(',')) {
  await page.evaluate(
    ({ d, cx, cz, span, view }) => {
      const g = window.__vs;
      const drv = window.__drv;
      drv.takeClock();
      if (g.run.phase !== 'running') g.launch();
      drv.freezeAt(d);
      drv.step(2);
      const world = g.rc.scene.getObjectByName('world');
      const Ortho = g.rc.sun.shadow.camera.constructor;
      const h = (span * 9) / 16;
      const cam = new Ortho(-span / 2, span / 2, h / 2, -h / 2, 1, 2000);
      if (view === 'top') {
        cam.position.set(cx, 600, cz);
        cam.up.set(0, 0, -1);
        cam.lookAt(cx, 0, cz);
      } else if (view === 'east') {
        // Looking west from the east: the route runs right to left.
        cam.position.set(cx + 800, -20, cz);
        cam.lookAt(cx, -20, cz);
      } else {
        // Looking north from the south.
        cam.position.set(cx, -20, cz + 800);
        cam.lookAt(cx, -20, cz);
      }
      world.add(cam);
      world.updateMatrixWorld(true);
      cam.updateMatrixWorld(true);
      const r = g.rc.renderer;
      r.setRenderTarget(null);
      r.shadowMap.autoUpdate = false;
      r.render(g.rc.scene, cam);
      r.shadowMap.autoUpdate = true;
      world.remove(cam);
    },
    { d: Number(args.at), cx: Number(args.cx), cz: Number(args.cz), span: Number(args.span), view },
  );
  const file = `${args.out}/plan-${view}-${args.at}m.png`;
  await page.screenshot({ path: file });
  console.log(file);
}
await browser.close();
await server?.close();
