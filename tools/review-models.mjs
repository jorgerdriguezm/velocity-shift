// Review models (character candidates) live in review/models, outside public/, so a normal production
// build never copies them. This Vite plugin makes them reachable at the URL the game asks for,
// `<base>models/explorer-<variant>.glb`, only where the character switch exists (config/Review.ts):
//   - `vite` (dev server): answered straight from review/models
//   - a build made with VITE_EXPLORER set: copied into <outDir>/models when the bundle is written
// A plain `npm run build` does neither.
//
// It also lets the dev server hand out three's model decoder. In a worktree node_modules is a link to another
// checkout, which the dev server refuses to read from; without the decoder every GLB fails and the stand-in
// shapes appear instead. Only that one folder is added, and only while the dev server runs.
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const NAME = /\/models\/(explorer-[a-z0-9]+\.glb)(?:\?.*)?$/;

export function reviewModels(dir = 'review/models') {
  let root = process.cwd();
  let out = 'dist';
  let copy = false;
  return {
    name: 'vs-review-models',
    config(c, { command }) {
      const draco = join(resolve(c.root ?? '.'), 'node_modules/three/examples/jsm/libs/draco');
      if (command !== 'serve' || !existsSync(draco)) return;
      return { server: { fs: { allow: [resolve(c.root ?? '.'), realpathSync(draco)] } } };
    },
    configResolved(c) {
      root = c.root;
      out = resolve(c.root, c.build.outDir);
      copy = c.command === 'build' && !!(c.env?.VITE_EXPLORER || process.env.VITE_EXPLORER);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = NAME.exec(req.url ?? '');
        const file = m ? join(root, dir, m[1]) : '';
        if (!m || !existsSync(file)) return next();
        res.setHeader('Content-Type', 'model/gltf-binary');
        res.setHeader('Content-Length', statSync(file).size);
        res.setHeader('Cache-Control', 'no-cache');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const from = join(root, dir);
      if (!copy || !existsSync(from)) return;
      mkdirSync(join(out, 'models'), { recursive: true });
      for (const f of readdirSync(from)) if (/^explorer-[a-z0-9]+\.glb$/.test(f)) copyFileSync(join(from, f), join(out, 'models', f));
    },
  };
}
