// Superseded by tools/capture.mjs — this file only forwards to it, so the old documented command
// (`node tools/shots.mjs <outDir> [baseUrl]`) keeps working.
//
// The old positional arguments are translated: <outDir> → --out <outDir>, [baseUrl] → --url <baseUrl>.
// Every --flag is passed through unchanged; see tools/capture.mjs for what they do.
const out = [];
const positional = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    out.push(argv[i]);
    if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out.push(argv[++i]);
  } else positional.push(argv[i]);
}
if (positional[0] && !out.includes('--out')) out.push('--out', positional[0]);
if (positional[1] && !out.includes('--url')) out.push('--url', positional[1]);
process.argv = [process.argv[0], new URL('./capture.mjs', import.meta.url).pathname, ...out];
await import('./capture.mjs');
