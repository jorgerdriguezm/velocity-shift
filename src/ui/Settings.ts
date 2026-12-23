import type { QualityMode, Settings } from '../meta/SaveSystem';

const SHAKE: Record<string, number> = { full: 1, reduced: 0.5, off: 0 };
const shakeName = (v: number): string => (v > 0.75 ? 'full' : v > 0.1 ? 'reduced' : 'off');

export interface SettingsHost {
  get(): Settings;
  set(patch: Partial<Settings>): void;
  /** Play a short test sound at the current levels. */
  ping(): void;
  /** Wipe progress (already confirmed). */
  resetSave(): void;
  onClose(): void;
}

const pct = (v: number): string => `${Math.round(v * 100)}`;

const seg = <T extends string>(key: string, value: T, options: readonly [T, string][]): string =>
  `<div class="st-seg" role="radiogroup">${options
    .map(([v, label]) => `<button role="radio" aria-checked="${v === value}" class="${v === value ? 'on' : ''}" data-seg="${key}:${v}">${label}</button>`)
    .join('')}</div>`;

const toggle = (key: string, on: boolean, label: string, note = ''): string =>
  `<button class="st-row st-toggle${on ? ' on' : ''}" role="switch" aria-checked="${on}" data-toggle="${key}"><span>${label}${note ? `<small>${note}</small>` : ''}</span><i></i></button>`;

const slider = (key: string, v: number, label: string): string =>
  `<label class="st-row st-slider"><span>${label}</span><input type="range" min="0" max="100" step="1" value="${pct(v)}" data-range="${key}" aria-label="${label}"><output>${pct(v)}</output></label>`;

/**
 * Settings: one overlay, one press away from anywhere on the home page or the pause card (gear
 * button or Esc). Four short groups — audio, quality, controls, data — and every control applies
 * live, so there is no Save button.
 */
export class SettingsPanel {
  private open_ = false;
  private confirming = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: SettingsHost,
  ) {
    root.className = 'settings hidden';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Settings');
    // The overlay owns its pointers: nothing here is a swipe, and sliders must drag natively.
    for (const type of ['pointerdown', 'pointermove', 'pointerup'] as const) root.addEventListener(type, (e) => e.stopPropagation());
    root.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      if (t === root) return this.close();
      const el = t.closest<HTMLElement>('[data-seg],[data-toggle],[data-st]');
      if (!el) return;
      e.preventDefault();
      this.press(el);
    });
    root.addEventListener('click', (e) => {
      if (e.detail !== 0) return;
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-seg],[data-toggle],[data-st]');
      if (el) this.press(el);
    });
    root.addEventListener('input', (e) => {
      const inp = e.target as HTMLInputElement;
      const key = inp.dataset.range as 'master' | 'music' | 'sfx' | 'swipe' | undefined;
      if (!key) return;
      const v = Number(inp.value) / 100;
      (inp.nextElementSibling as HTMLOutputElement).textContent = inp.value;
      const patch: Partial<Settings> = { [key]: v };
      // Dragging a volume up is a request for sound.
      if (key !== 'swipe' && v > 0) patch.muted = false;
      host.set(patch);
    });
    // A level change is confirmed by ear when the thumb is released.
    root.addEventListener('change', (e) => {
      const key = (e.target as HTMLInputElement).dataset.range;
      if (key && key !== 'swipe') host.ping();
    });
  }

  get isOpen(): boolean {
    return this.open_;
  }

  open(): void {
    if (this.open_) return;
    this.open_ = true;
    this.confirming = false;
    this.render();
    this.root.classList.remove('hidden');
  }

  close(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.root.classList.add('hidden');
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.host.onClose();
  }

  private press(el: HTMLElement): void {
    const host = this.host;
    const s = host.get();
    const d = el.dataset;
    if (d.seg) {
      const [key, v] = d.seg.split(':');
      if (key === 'quality') host.set({ quality: v as QualityMode });
      else if (key === 'shake') host.set({ shake: SHAKE[v] ?? 1 });
    } else if (d.toggle) {
      const key = d.toggle as 'shadows' | 'fps' | 'haptics' | 'muted';
      host.set({ [key]: !s[key] });
      if (key === 'haptics' && !s.haptics) {
        try {
          navigator.vibrate?.(20);
        } catch {
          /* unsupported */
        }
      }
    } else if (d.st === 'close') return this.close();
    else if (d.st === 'ping') return host.ping();
    else if (d.st === 'reset') this.confirming = true;
    else if (d.st === 'reset-no') this.confirming = false;
    else if (d.st === 'reset-yes') {
      this.confirming = false;
      host.resetSave();
    }
    this.render();
  }

  private render(): void {
    const s = this.host.get();
    const vib = typeof navigator !== 'undefined' && 'vibrate' in navigator;
    const body = this.root.querySelector<HTMLElement>('.st-body');
    const keep = body?.scrollTop ?? 0;
    this.root.innerHTML = `
      <div class="st-panel">
        <header><h2>SETTINGS</h2><button class="st-x" data-st="close" aria-label="Close settings"><kbd>Esc</kbd></button></header>
        <div class="st-body">
          <section>
            <h3>AUDIO</h3>
            ${slider('master', s.master, 'Master')}
            ${slider('music', s.music, 'Music')}
            ${slider('sfx', s.sfx, 'SFX')}
            <div class="st-row st-pair">
              ${toggle('muted', s.muted, 'Mute all')}
              <button class="st-btn" data-st="ping">▶ Test sound</button>
            </div>
          </section>
          <section>
            <h3>QUALITY</h3>
            <div class="st-row"><span>Quality<small>${s.quality === 'auto' ? 'adapts to hold 60 FPS' : s.quality === 'high' ? 'full resolution, 2048 shadows' : 'lower resolution, lighter shadows'}</small></span>
              ${seg('quality', s.quality, [['auto', 'Auto'], ['high', 'High'], ['performance', 'Performance']])}</div>
            <div class="st-row"><span>Camera shake</span>
              ${seg('shake', shakeName(s.shake), [['full', 'Full'], ['reduced', 'Reduced'], ['off', 'Off']])}</div>
            ${toggle('shadows', s.shadows, 'Sun shadows')}
            ${toggle('fps', s.fps, 'FPS counter')}
          </section>
          <section>
            <h3>CONTROLS</h3>
            <div class="st-keys">
              <div class="st-diagram">
                <b>KEYBOARD</b>
                <div class="st-pad"><i></i><kbd>W</kbd><i></i><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></div>
                <ul>
                  <li><em><kbd>A</kbd><kbd>D</kbd> / <kbd>←</kbd><kbd>→</kbd></em><span>lane</span></li>
                  <li><em><kbd>W</kbd> / <kbd>↑</kbd></em><span>jump · hold to glide</span></li>
                  <li><em><kbd>S</kbd> / <kbd>↓</kbd></em><span>roll · slam in air</span></li>
                  <li><em><kbd>Space</kbd> / <kbd>E</kbd></em><span>Dash-Shatter</span></li>
                </ul>
              </div>
              <div class="st-diagram">
                <b>TOUCH</b>
                <div class="st-swipe"><i class="u"></i><i class="l"></i><u></u><i class="r"></i><i class="d"></i></div>
                <ul>
                  <li><em>Swipe ← →</em><span>lane</span></li>
                  <li><em>Swipe ↑</em><span>jump · keep holding to glide</span></li>
                  <li><em>Swipe ↓</em><span>roll · slam in air</span></li>
                  <li><em>Double-tap</em><span>Dash-Shatter</span></li>
                </ul>
              </div>
            </div>
            ${slider('swipe', s.swipe, 'Swipe sensitivity')}
            ${toggle('haptics', s.haptics, 'Haptics', vib ? '' : 'not supported on this device')}
          </section>
          <section>
            <h3>DATA</h3>
            ${
              this.confirming
                ? `<div class="st-row st-confirm"><span>Erase all progress?<small>coins, relic shards, rank, goals, styles, best scores and the waterwheel repair</small></span>
                   <div class="st-pairb"><button class="st-btn" data-st="reset-no">Cancel</button><button class="st-btn danger" data-st="reset-yes">Erase</button></div></div>`
                : `<div class="st-row"><span>Reset save<small>start again from a first launch</small></span><button class="st-btn danger" data-st="reset">Reset…</button></div>`
            }
          </section>
        </div>
      </div>`;
    const nb = this.root.querySelector<HTMLElement>('.st-body');
    if (nb) nb.scrollTop = keep;
  }
}
