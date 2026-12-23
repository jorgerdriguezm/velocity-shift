import { defineConfig } from 'vite';
import { packs } from './tools/load/packs.mjs';
import { reviewModels } from './tools/review-models.mjs';

export default defineConfig({
  base: './',
  server: { host: true, port: 5173 },
  // Character candidates stay out of public/ (see tools/review-models.mjs).
  plugins: [reviewModels(), packs()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
