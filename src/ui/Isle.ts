import type { GameEvents } from '../core/EventBus';
import type { TripReport } from '../gameplay/Chapter';
import { leafCount, type CanopyData, type Favourite, type LeafWay, type RelayBest } from '../meta/Canopy';
import { CLOAKS } from '../meta/Styles';
import { wearable, type WearId } from '../meta/Wearables';
import { wearIcon } from './Wear';

/** The interface of the second half of the chapter (Phase 6): the relay's three leaves, the chapter's links, the favourites. */

const LEAF = '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="b" d="M10 18.4C4.6 15.8 3 11 4.4 6.6 6.4 5.2 8.6 3.6 10 1.4c1.4 2.2 3.6 3.8 5.6 5.2C17 11 15.4 15.8 10 18.4Z"/><path class="v" d="M10 17V6.4M10 13 6.8 9.8M10 11l3-3"/></svg>';
export const PLACE = ['Crossing', 'Gate', 'Crown'] as const;
/** What each leaf asks: the bold way, and the dependable one. Short enough for the chip on a 360 px phone. */
export const ASK: readonly (readonly [string, string])[] = [
  ['BRASS LEAF HOME', 'or 2 bridge links, no hit'],
  ['3 WAKE HOOPS', 'or both dry arches'],
  ['CROWN OF LEAVES', 'or both root valves'],
];
const WAY: readonly Readonly<Record<LeafWay, string>>[] = [
  { high: 'leaf home by the wind', low: 'by the bridge, untouched' },
  { high: 'the whole marked wake', low: 'both dry arches' },
  { high: 'seed from the crown', low: 'both root valves' },
];

/** Three leaves: gold for the bold way, jade for the dependable one, hollow for one still ahead, crossed if it was missed. */
export function leafMarks(leaves: readonly (LeafWay | null)[], judged = 7, now = -1): string {
  return `<span class="lf" aria-hidden="true">${leaves.map((w, i) => `<i class="${w ?? (judged & (1 << i) ? 'no' : 'to')}${i === now ? ' now' : ''}">${LEAF}</i>`).join('')}</span>`;
}

/** "Gate · 2 leaves · 1 ahead": against her own best run at the same place, or nothing if there is none. */
export function leafLine(e: GameEvents['leaf']): string {
  const n = `${e.n} ${e.n === 1 ? 'leaf' : 'leaves'}`;
  const vs = e.ahead === null ? '' : e.ahead > 0 ? ` · ${e.ahead} ahead` : e.ahead < 0 ? ` · ${-e.ahead} behind` : e.coins === 0 ? ' · level' : ` · ${Math.abs(e.coins)} ${Math.abs(e.coins) === 1 ? 'coin' : 'coins'} ${e.coins > 0 ? 'ahead' : 'behind'}`;
  // (Where it takes two lines, it breaks before the comparison.)
  return `${PLACE[e.i]} · ${n}`.replace(/ /g, '\u00a0') + vs.replace(/ (?!·)/g, '\u00a0');
}

/** Wheel, gate, tree: what is mended, in the order the water runs. */
export function links(wheel: boolean, gate: boolean, roots: boolean): string {
  const at = [wheel, gate, roots];
  const next = at.indexOf(false);
  return `<ol class="lk">${['Wheel', 'Gate', 'Roots'].map((n, i) => `<li class="${at[i] ? 'on' : i === next ? 'next' : ''}"><i></i>${n}</li>`).join('')}</ol>`;
}

/** What the gallery saw of a finished run: what came off, the one thing missed, and what to do about it. */
export function tripList(t: TripReport, wear: boolean): string {
  if (!t.did.length && !t.miss) return '';
  const did = t.did.map((s) => `<li class="ok"><s aria-hidden="true">✓</s><span>${s}</span></li>`).join('');
  const miss = t.miss ? `<li class="no"><s aria-hidden="true">✗</s><span>${t.miss}</span></li>` : '';
  const piece = t.suggest && wear ? `<button class="tr-try" data-wear="${t.suggest}">${wearIcon(t.suggest)}<span>Try it with the <b>${wearable(t.suggest).name}</b></span></button>` : '';
  return `<section class="rr tr" aria-label="the gallery">
    <ul class="rr-c">${did}${miss}</ul>${t.tip ? `<p class="tr-tip"><i>NEXT TIME</i>${t.tip}</p>` : ''}${piece}</section>`;
}

const row = (i: number, w: LeafWay | null, judged: number): string => {
  const reached = (judged & (1 << i)) !== 0;
  return `<li class="${w ?? (reached ? 'no' : 'to')}">${leafMarks([w], reached ? 1 : 0)}<b>${PLACE[i]}</b><span>${w ? WAY[i][w] : reached ? `missed · ${ASK[i][0].toLowerCase()}, ${ASK[i][1]}` : 'not reached'}</span></li>`;
};
export const relayScore = (b: RelayBest): string => `${leafCount(b.leaves)} ${leafCount(b.leaves) === 1 ? 'leaf' : 'leaves'} · ${b.coins} coins`;

/** A relay's three leaves on the results card, and how it stands against the best before it. */
export function relayCard(r: NonNullable<GameEvents['gameOver']['relay']>): string {
  const b = r.before;
  const dn = b ? r.n - leafCount(b.leaves) : 0;
  const dc = b ? r.mine.coins - b.coins : 0;
  const vs = !r.home
    ? 'It counts when you reach the end of the court.'
    : !b
      ? 'Your first full relay. This is the one to beat.'
      : r.best
        ? `Best yet. Before: ${relayScore(b)}.`
        : dn < 0
          ? `Your best: ${relayScore(b)}.`
          : dc === 0
            ? `Level with your best: ${relayScore(b)}.`
            : `${Math.abs(dc)} ${Math.abs(dc) === 1 ? 'coin' : 'coins'} short of your best.`;
  const worn = b && b.worn.length && r.home && !r.best ? `<span class="g">${b.worn.map(wearIcon).join('')}</span>` : '';
  return `<section class="rl${r.best ? ' best' : ''}" aria-label="Garden Relay">
      <header>${leafMarks(r.mine.leaves, r.judged)}<div><b>${r.home ? `${r.n} OF 3 LEAVES` : 'RELAY CUT SHORT'}</b><span>${r.mine.coins} coins</span></div>${r.best ? '<em>BEST</em>' : ''}</header>
      <ol>${r.mine.leaves.map((w, i) => row(i, w, r.judged)).join('')}</ol>
      <p>${vs}${worn}</p>
    </section>${r.branch ? `<div class="wr-new br">${BRANCH}<div><i>YOURS FOR GOOD</i><b>Flowering branch</b><p>Three leaves in one relay. It is stitched along your wing now; Style turns it off and on.</p></div></div>` : ''}`;
}

/** The branch as a small picture: in its colours once it is hers, a silhouette before. */
export const BRANCH =
  '<svg class="brn" viewBox="0 0 64 40" aria-hidden="true"><path class="s" d="M3 33C18 32 40 27 61 9"/>' +
  [[13, 32, -62], [22, 30, 30], [30, 27, -66], [39, 23, 26], [47, 18, -78], [55, 13, 12]].map(([x, y, a]) => `<path class="l" transform="translate(${x} ${y}) rotate(${a})" d="M0 0C3-4 8-5 12 0 8 4 3 4 0 0Z"/>`).join('') +
  [[18, 24, 4.4], [35, 32, 4], [43, 13, 4.6]].map(([x, y, r]) => `<g class="f" transform="translate(${x} ${y})">${[0, 72, 144, 216, 288].map((a) => `<circle transform="rotate(${a})" cx="0" cy="${-r * 0.62}" r="${r * 0.55}"/>`).join('')}<circle class="e" r="${r * 0.36}"/></g>`).join('') +
  '</svg>';

export function branchItem(c: CanopyData): string {
  const has = c.branch;
  return `<h3>WING EMBROIDERY</h3><button class="wr-item br${has ? (c.branchOn ? ' on' : '') : ' locked'}" data-hm="branch" aria-pressed="${has && c.branchOn}">
    ${BRANCH}<span><b>Flowering branch</b><em>${has ? 'Stitched along the trailing edge. Only for looks.' : 'To unlock: bring all three leaves home in one Garden Relay.'}</em></span><i>${has ? (c.branchOn ? 'ON' : 'WEAR') : ''}</i></button>`;
}

/** Two outfits kept in Style: one press puts one on; it can be replaced by what she wears now, or emptied. */
export function favourites(favs: readonly (Favourite | null)[], now: Favourite, has: (id: WearId) => boolean): string {
  const same = (f: Favourite): boolean => f.cloak === now.cloak && [...f.worn].filter(Boolean).sort().join() === [...now.worn].filter(Boolean).sort().join();
  const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
  const cards = favs
    .map((f, i) => {
      if (!f) return `<div class="fv empty"><button class="fv-go" data-hm="keep" data-id="${i}"><b>Keep this outfit</b><span>favourite ${i + 1} is empty</span></button></div>`;
      const c = CLOAKS.find((s) => s.id === f.cloak) ?? CLOAKS[0];
      const on = f.worn.filter((id): id is WearId => id !== null && has(id));
      const names = on.length ? on.map((id) => wearable(id).name.split(' ')[1]).join(' + ') : 'no pieces';
      const is = same(f);
      return `<div class="fv${is ? ' on' : ''}"><button class="fv-go" data-hm="fav" data-id="${i}" aria-pressed="${is}" aria-label="Favourite ${i + 1}: ${c.name}, ${names}"><i style="--a:${hex(c.color)};--b:${hex(c.trim)}"></i><span class="g">${on.map(wearIcon).join('')}</span><span class="n">${names}</span></button>
        ${is ? '' : `<button class="fv-x" data-hm="keep" data-id="${i}" aria-label="Replace favourite ${i + 1} with this outfit">Replace</button>`}<button class="fv-x" data-hm="unkeep" data-id="${i}" aria-label="Clear favourite ${i + 1}">Clear</button></div>`;
    })
    .join('');
  return `<h3>FAVOURITES</h3><div class="fvs">${cards}</div>`;
}
