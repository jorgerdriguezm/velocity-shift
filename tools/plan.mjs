// Plan and elevation views of the authored world, for checking layout against the route.
//
//   node tools/plan.mjs --out shots/sunwater/plan [--dist dist] [--at 200] [--cx 30 --cz -240 --span 520]
//                       [--view top|east|south]
//   node tools/plan.mjs --out dir --at 150 --eye=-30,20,-120 --look=0,5,-170 [--fov 55] [--name wheel]
//                       a perspective inspection camera at a world position (art review of one piece)
//                       --pulse 3   fire the relic's pulse and let it run for that many seconds first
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
    ({ d, cx, cz, span, view, eye, look, fov, pulse }) => {
      const g = window.__vs;
      const drv = window.__drv;
      drv.takeClock();
      if (g.run.phase !== 'running') g.launch();
      drv.freezeAt(d);
      drv.step(2);
      if (pulse > 0) {
        g.scenery.world.firePulse();
        drv.step(Math.round(pulse * 60));
      }
      const world = g.rc.scene.getObjectByName('world');
      const Ortho = g.rc.sun.shadow.camera.constructor;
      const h = (span * 9) / 16;
      let cam = new Ortho(-span / 2, span / 2, h / 2, -h / 2, 1, 2000);
      if (eye) {
        cam = g.rc.camera.clone();
        cam.fov = fov;
        cam.near = 0.5;
        cam.far = 3000;
        cam.updateProjectionMatrix();
        cam.position.set(eye[0], eye[1], eye[2]);
        cam.up.set(0, 1, 0);
        cam.lookAt(look[0], look[1], look[2]);
      } else if (view === 'top') {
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
    { d: Number(args.at), cx: Number(args.cx), cz: Number(args.cz), span: Number(args.span), view, eye: args.eye ? String(args.eye).split(',').map(Number) : null, look: args.look ? String(args.look).split(',').map(Number) : [0, 0, 0], fov: Number(args.fov ?? 55), pulse: Number(args.pulse ?? 0) },
  );
  const file = `${args.out}/${args.eye ? `view-${args.name ?? 'cam'}` : `plan-${view}`}-${args.at}m.png`;
  await page.screenshot({ path: file });
  console.log(file);
}
await browser.close();
await server?.close();
