import boots from '../assets/gear/boots.webp';
import brooch from '../assets/gear/brooch.webp';
import clasp from '../assets/gear/clasp.webp';
import cuffs from '../assets/gear/cuffs.webp';
import pin from '../assets/gear/pin.webp';
import sash from '../assets/gear/sash.webp';
import leaf from '../assets/gear/stamp.webp';
import type { RunReport } from '../gameplay/Crossing';
import { PAIRS, TRIALS, WEARABLES, pairKey, wearable, type WearId, type Wearables } from '../meta/Wearables';

/** The pieces' pictures (rendered from the same models she wears: art/scripts/sunwater/gear.py). */
export const WEAR_ICON: Readonly<Record<WearId, string>> = { brooch, clasp, boots, cuffs, sash, pin };
export const LEAF_ICON = leaf;

const img = (src: string): string => `<img src="${src}" alt="" draggable="false">`;
export const wearIcon = (id: WearId): string => img(WEAR_ICON[id]);

/** What the two slots hold, in words. */
export const wornText = (worn: readonly (WearId | null)[]): string => {
  const on = WEARABLES.filter((w) => worn.includes(w.id)).map((w) => w.name);
  return on.length ? on.join(' + ') : 'Nothing worn';
};

/** One sentence for the slots as they stand. */
export const pairLine = (worn: readonly (WearId | null)[]): string => {
  const key = pairKey(worn);
  if (key) return PAIRS[key];
  const one = WEARABLES.find((w) => worn.includes(w.id));
  return one ? one.does : 'Any two pieces, one, or none. Every crossing can be made with empty slots.';
};

/** The quick picker of the results and practice cards: the pieces, what the two worn do together below. */
export function picker(w: Wearables): string {
  const buttons = WEARABLES.map((p) => {
    const has = w.has(p.id);
    const slot = w.worn.indexOf(p.id);
    return `<button class="wr-chip${slot >= 0 ? ' on' : ''}${has ? '' : ' locked'}" data-wear="${p.id}" aria-pressed="${slot >= 0}" aria-label="${p.name}${has ? (slot >= 0 ? ', worn' : '') : ', locked'}">
      ${wearIcon(p.id)}<span>${p.name.split(' ')[1]}</span></button>`;
  }).join('');
  return `<div class="wr-row">${buttons}</div><p class="wr-line">${pairLine(w.worn)}</p>`;
}

/** What a run just earned, for the results card. */
export function unlocked(ids: readonly WearId[]): string {
  return ids
    .map((id) => {
      const p = wearable(id);
      return `<div class="wr-new">${wearIcon(id)}<div><i>UNLOCKED</i><b>${p.name}</b><p>${p.does}</p></div></div>`;
    })
    .join('');
}

/** The leaf stamp's permanent mark: six segments, one for every pair that has brought it home. */
export function stampMark(w: Wearables): string {
  const s = w.data.stamp;
  // (Six segments for the six pairs of the crossing. The spillway's pieces do nothing for a leaf in the wind, so its count stays at six.)
  const keys = Object.keys(TRIALS);
  const got = s.pairs.filter((k) => keys.includes(k)).length;
  const R = 25;
  const gap = 0.16;
  const seg = keys
    .map((k, i) => {
      const a0 = -Math.PI / 2 + (i / 6) * Math.PI * 2 + gap / 2;
      const a1 = a0 + Math.PI / 3 - gap;
      const p = (a: number): string => `${(29 + Math.cos(a) * R).toFixed(2)} ${(29 + Math.sin(a) * R).toFixed(2)}`;
      return `<path class="${s.pairs.includes(k) ? 'on' : ''}" d="M${p(a0)}A${R} ${R} 0 0 1 ${p(a1)}"/>`;
    })
    .join('');
  const words =
    s.landed === 0
      ? '<b>Brass leaf</b><span>Catch it off the easy line of the wind route and land with it.</span>'
      : `<b>Brass leaf · home ${s.landed}×</b><span>${got < 6 ? `With ${got} of 6 pairs` : 'With all six pairs'} · ${s.streak > 0 ? `${s.streak} in a row, best ${s.best}` : `best run ${s.best} in a row`}</span>`;
  return `<div class="wr-stamp${s.landed ? ' got' : ''}"><div class="m"><svg viewBox="0 0 58 58" aria-hidden="true">${seg}</svg>${img(leaf)}</div><div>${words}</div></div>`;
}

/** The worn pair's trial (glider round), with the six pairs' marks: what this pair is asked, and whether it is done. */
export function trialMark(w: Wearables): string {
  const pair = w.pair;
  const done = w.data.trials;
  const marks = Object.keys(TRIALS)
    .map((k) => `<i class="${done.includes(k) ? 'on' : ''}${k === pair ? ' now' : ''}"></i>`)
    .join('');
  const t = pair ? TRIALS[pair] : null;
  const words = pair && !t
    ? `<b>Pair trials · ${done.length}/6</b><span>This pair has none: the sash and the pin do their work on the spillway.</span>`
    : t
    ? `<b>${t.name}${done.includes(pair!) ? ' <em>✓</em>' : ''}</b><span>${t.text}</span>`
    : `<b>Pair trials · ${done.length}/6</b><span>Wear two pieces: each pair has one crossing that needs both.</span>`;
  return `<div class="wr-trial"><div class="t" aria-hidden="true">${marks}</div><div>${words}</div></div>`;
}

/** The whole panel of the Style drawer: two slots, the pieces, the marks. `favs`: the two kept outfits (Phase 6). */
export function wearPanel(w: Wearables, last: RunReport | null = null, favs = ''): string {
  const slots = w.worn
    .map((id, i) =>
      id
        ? `<button class="wr-slot on" data-hm="wear" data-id="${id}" aria-label="Take off ${wearable(id).name}">${wearIcon(id)}<span>${wearable(id).name}</span></button>`
        : `<div class="wr-slot"><u></u><span>${i === 0 || w.worn[0] ? 'Empty slot' : 'Empty slot'}</span></div>`,
    )
    .join('');
  const list = WEARABLES.map((p) => {
    const has = w.has(p.id);
    const on = w.worn.includes(p.id);
    return `<button class="wr-item${on ? ' on' : ''}${has ? '' : ' locked'}" data-hm="wear" data-id="${p.id}" aria-pressed="${on}">
      ${wearIcon(p.id)}<span><b>${p.name}</b><em>${has ? p.does : `To unlock: ${p.need}`}</em></span><i>${has ? (on ? 'ON' : 'WEAR') : ''}</i></button>`;
  }).join('');
  // The last run stays in sight while the slots change (refinement pass); the trial mark below says what they now ask.
  // (Compact: the drawer is half a phone's height, and the slots below are what it is open for.)
  const prev = last && (last.route || last.worn.length) ? runReport(last, 'LAST RUN', true) : '';
  return `${prev}<div class="wr-slots">${slots}</div><p class="wr-line">${pairLine(w.worn)}</p>${favs}${trialMark(w)}<div class="wr-list">${list}</div>${stampMark(w)}`;
}

/**
 * A finished run, condition by condition (refinement pass): the pieces it was run with, the route and its chain, every
 * condition of that pair's trial met (✓) or missed (✗) with how far it got, and what each piece did. Built from the
 * report fixed when the run ended, so it reads the same however the slots are changed afterwards. `label`: THIS RUN on
 * the results card, LAST RUN in Style.
 */
export function runReport(r: RunReport, label: string, compact = false): string {
  const icons = r.worn.length ? r.worn.map(wearIcon).join('') : '<u></u>';
  const route = r.route === 'wind' ? 'BY THE WIND' : r.route === 'bridge' ? 'BY THE BRIDGE' : 'NOT ACROSS';
  const chain =
    r.route === 'wind'
      ? `${r.links}/3 eddies · ${r.caught ? (r.clean ? 'leaf home' : 'leaf lost') : 'no leaf'} · ${r.clean ? 'safe landing' : 'rough landing'}`
      : r.route === 'bridge'
        ? `${r.links}/3 links · ${r.clean ? 'untouched' : 'touched'} · ${r.coins} coins${r.swept ? ` · ${r.swept} swept` : ''}`
        : 'the run ended before the fork';
  let trial = '';
  if (r.pair) {
    const t = TRIALS[r.pair];
    const got = r.conds.filter((c) => c.done).length;
    const head = r.met ? '✓ TRIAL MET' : r.kept ? `TRIAL DONE BEFORE · ${got} OF ${r.conds.length} THIS RUN` : `TRIAL MISSED · ${got} OF ${r.conds.length}`;
    const rows = r.conds.map((c) => `<li class="${c.done ? 'ok' : 'no'}"><s aria-hidden="true">${c.done ? '✓' : '✗'}</s><span>${c.text}</span><em>${c.note}</em></li>`).join('');
    trial = `<div class="rr-trial${r.met ? ' met' : ''}"><i>${head}${r.practice ? ' · PRACTICE' : ''}</i><b>${t.name}</b><ul class="rr-c" aria-label="Trial conditions">${rows}</ul></div>`;
  } else if (r.worn.length === 2) trial = '<p class="rr-none">No crossing trial for this pair.</p>';
  else if (r.worn.length === 1) trial = '<p class="rr-none">One piece worn: no pair, no trial. Wear two for a trial.</p>';
  else trial = '<p class="rr-none">Nothing worn: the crossing on its own. Wear two pieces for a trial.</p>';
  const uses = r.uses.length && !compact
    ? `<ul class="rr-u">${r.uses.map((u) => `<li class="${u.n ? 'on' : ''}">${wearIcon(u.id)}<span><b>${wearable(u.id).name}</b>${u.text}</span></li>`).join('')}</ul>`
    : '';
  return `<section class="rr${compact ? ' compact' : ''}" aria-label="${label.toLowerCase()}">
    <header><span class="g">${icons}</span><div><i>${label}</i><b>${r.worn.length ? r.worn.map((id) => wearable(id).name).join(' + ') : 'Nothing worn'}</b></div></header>
    <p class="rr-way"><b>${route}</b>${chain}</p>
    ${trial}${uses}
  </section>`;
}

/** Under the picker, once the slots differ from the run's: what the next attempt will be asked. */
export function nextLine(w: Wearables, worn: readonly WearId[]): string {
  const same = w.worn.filter(Boolean).length === worn.length && worn.every((id) => w.worn.includes(id));
  if (same) return '';
  const pair = w.pair;
  const t = pair ? TRIALS[pair] : null;
  const done = pair ? w.data.trials.includes(pair) : false;
  return `<p class="wr-next"><i>NEXT RUN</i>${t ? `<b>${t.name}${done ? ' ✓' : ''}</b><span>${t.text}</span>` : pair ? `<b>For the spillway</b><span>${PAIRS[pair]}</span>` : `<b>${w.worn.some(Boolean) ? 'One piece' : 'Nothing worn'}</b><span>No trial without a pair.</span>`}</p>`;
}
