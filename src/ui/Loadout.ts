import type { RigId } from '../core/GameContext';
import { RIGS } from '../gameplay/RigSystem';
import { GEAR, useGear } from '../meta/Gear';
import { DAILY_REWARD, MAX_RANK, missionDef, missionText } from '../meta/Missions';
import type { MissionState, SaveSystem } from '../meta/SaveSystem';
import { Tuning } from '../config/Tuning';

export interface LoadoutHost {
  save: SaveSystem;
  rig(): RigId;
  selectRig(id: RigId): void;
  setSound(kind: 'music' | 'sfx', on: boolean): void;
  ui(kind: 'tick' | 'buy' | 'deny'): void;
}

const fmt = (n: number): string => Math.floor(n).toLocaleString('en-US');

export function missionRow(m: MissionState, daily = false): string {
  const def = missionDef(m.id);
  const unit = def?.unit ? ` ${def.unit}` : '';
  const p = Math.min(1, m.progress / m.target);
  const num = m.done ? '✓' : `${fmt(Math.min(m.progress, m.target))}/${fmt(m.target)}${unit}`;
  return (
    `<div class="ms${m.done ? ' done' : ''}${daily ? ' daily' : ''}">` +
    `<div class="ms-t">${daily ? `<i>DAILY</i>` : ''}${missionText(m)}</div>` +
    `<div class="ms-n">${num}</div>` +
    `<div class="ms-bar"><div style="transform:scaleX(${p.toFixed(3)})"></div></div>` +
    (daily ? `<div class="ms-r">${m.done ? 'claimed' : `+${DAILY_REWARD}`} <i class="coin"></i></div>` : '') +
    `</div>`
  );
}

/**
 * Title-screen loadout: pick the active rig (keys 1–3 too), buy / equip its gear mods with banked
 * coins, see the three active missions + the daily challenge and the permanent score multiplier,
 * and toggle music / sound. Taps on the panel never start the run; anywhere else does.
 */
export class Loadout {
  constructor(
    private readonly root: HTMLElement,
    private readonly host: LoadoutHost,
  ) {
    root.addEventListener('pointerdown', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-rig],[data-mod],[data-snd]');
      if (!el) return;
      e.stopPropagation();
      e.preventDefault();
      if (el.dataset.rig) {
        host.selectRig(el.dataset.rig as RigId);
        host.ui('tick');
      } else if (el.dataset.mod) {
        const r = useGear(host.save, el.dataset.mod);
        host.ui(r === 'bought' ? 'buy' : r === 'poor' ? 'deny' : 'tick');
        if (r === 'poor') {
          el.classList.remove('shake');
          void el.offsetWidth;
          el.classList.add('shake');
          return;
        }
        // Re-apply gear to the selected rig.
        host.selectRig(host.rig());
      } else if (el.dataset.snd) {
        const s = host.save.data.settings;
        const kind = el.dataset.snd as 'music' | 'sfx';
        host.setSound(kind, s[kind] <= 0);
        host.ui('tick');
      }
      this.render();
    });
  }

  render(): void {
    const d = this.host.save.data;
    const rig = this.host.rig();
    const info = RIGS.find((r) => r.id === rig)!;
    const rigs = RIGS.map(
      (r, i) =>
        `<button class="lo-rig${r.id === rig ? ' on' : ''}" data-rig="${r.id}"><span class="g">${r.glyph}</span>` +
        `<span class="nm">${r.name}</span><kbd>${i + 1}</kbd></button>`,
    ).join('');
    const mods = GEAR.filter((m) => m.rig === rig)
      .map((m) => {
        const owned = d.mods.owned.includes(m.id);
        const eq = d.mods.equipped[rig] === m.id;
        const state = eq ? 'eq' : owned ? 'own' : d.bank >= m.cost ? 'buy' : 'locked';
        const tag = eq ? 'EQUIPPED' : owned ? 'EQUIP' : `<i class="coin"></i>${fmt(m.cost)}`;
        return `<button class="lo-mod ${state}" data-mod="${m.id}"><b>${m.name}</b><span>${m.desc}</span><em>${tag}</em></button>`;
      })
      .join('');
    const charge = Tuning.rigs.chargeMetres[rig];
    const sets = d.missions.map((m) => missionRow(m)).join('');
    const music = d.settings.music > 0;
    const sfx = d.settings.sfx > 0;
    this.root.innerHTML = `
      <div class="lo-panel lo-gear">
        <div class="lo-h">TECH RIG</div>
        <div class="lo-rigs">${rigs}</div>
        <div class="lo-blurb">${info.blurb} <span>· charges every ${charge} m</span></div>
        <div class="lo-h sm">GEAR MOD <span>one per rig · bought with banked coins</span></div>
        <div class="lo-mods">${mods}</div>
      </div>
      <div class="lo-panel lo-missions">
        <div class="lo-h">MISSIONS <span class="rank">SCORE ×${d.rank}${d.rank >= MAX_RANK ? ' MAX' : ''}</span></div>
        ${sets}
        <div class="lo-note">Clear all three to raise your score multiplier.</div>
        ${d.daily ? missionRow(d.daily, true) : ''}
      </div>
      <div class="lo-foot">
        <span>BEST <b>${fmt(d.best)}</b></span>
        <span><i class="coin"></i><b>${fmt(d.bank)}</b></span>
        <button class="snd${music ? ' on' : ''}" data-snd="music">♪ Music</button>
        <button class="snd${sfx ? ' on' : ''}" data-snd="sfx">✦ SFX</button>
        <span class="hint"><kbd>M</kbd> mute</span>
      </div>`;
  }
}
