import { applyPreset } from '../config/tuning';
import type {
  FlightPresetId,
  FlightTuning,
  GameMode,
  GraphicsQuality,
} from '../types';

export interface TuningLabCallbacks {
  onChange: (tuning: FlightTuning) => void;
  onSwitchMode: (mode: GameMode) => void;
  onRespawnWave: () => void;
  onClose: () => void;
}

type NumericTuningKey =
  | 'pitchSensitivity'
  | 'yawSensitivity'
  | 'cruiseSpeed'
  | 'boostSpeed'
  | 'bankStrength'
  | 'autoLevelStrength'
  | 'cameraDistance'
  | 'cameraLag'
  | 'fovBase'
  | 'fovPunch'
  | 'aimAssistDeg';

interface SliderDef {
  key: NumericTuningKey;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}

interface SliderControl {
  def: SliderDef;
  input: HTMLInputElement;
  valueEl: HTMLElement;
}

const PRESETS: ReadonlyArray<{ id: FlightPresetId; label: string }> = [
  { id: 'starfox', label: 'Star Fox' },
  { id: 'rogue', label: 'Rogue' },
  { id: 'ace', label: 'Ace' },
  { id: 'heavy', label: 'Heavy' },
];

const GRAPHICS_OPTIONS: ReadonlyArray<{ id: GraphicsQuality; label: string }> = [
  { id: 'performance', label: 'Perf' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

const SLIDER_GROUPS: ReadonlyArray<{ title: string; sliders: ReadonlyArray<SliderDef> }> = [
  {
    title: 'FLIGHT HANDLING',
    sliders: [
      {
        key: 'pitchSensitivity',
        label: 'Pitch Sensitivity',
        min: 1.2,
        max: 3.2,
        step: 0.05,
        format: (v) => `${v.toFixed(2)} r/s`,
      },
      {
        key: 'yawSensitivity',
        label: 'Yaw Sensitivity',
        min: 1.0,
        max: 2.8,
        step: 0.05,
        format: (v) => `${v.toFixed(2)} r/s`,
      },
      {
        key: 'bankStrength',
        label: 'Banking Strength',
        min: 0.4,
        max: 1.5,
        step: 0.02,
        format: (v) => v.toFixed(2),
      },
      {
        key: 'autoLevelStrength',
        label: 'Auto-Leveling',
        min: 0,
        max: 3.0,
        step: 0.05,
        format: (v) => v.toFixed(2),
      },
    ],
  },
  {
    title: 'PROPULSION & OPTICS',
    sliders: [
      {
        key: 'cruiseSpeed',
        label: 'Cruise Speed',
        min: 55,
        max: 120,
        step: 1,
        format: (v) => `${Math.round(v)} m/s`,
      },
      {
        key: 'boostSpeed',
        label: 'Boost Speed',
        min: 115,
        max: 220,
        step: 1,
        format: (v) => `${Math.round(v)} m/s`,
      },
      {
        key: 'cameraDistance',
        label: 'Camera Distance',
        min: 11,
        max: 24,
        step: 0.5,
        format: (v) => `${v.toFixed(1)}m`,
      },
      {
        key: 'cameraLag',
        label: 'Camera G-Lag',
        min: 0.2,
        max: 1.0,
        step: 0.02,
        format: (v) => v.toFixed(2),
      },
      {
        key: 'fovBase',
        label: 'Base FOV',
        min: 55,
        max: 75,
        step: 1,
        format: (v) => `${Math.round(v)}°`,
      },
      {
        key: 'fovPunch',
        label: 'Boost / Loop FOV Punch',
        min: 8,
        max: 32,
        step: 1,
        format: (v) => `+${Math.round(v)}°`,
      },
    ],
  },
  {
    title: 'FIRE CONTROL',
    sliders: [
      {
        key: 'aimAssistDeg',
        label: 'Aim Assist Cone',
        min: 0,
        max: 12,
        step: 0.5,
        format: (v) => `${v.toFixed(1)}°`,
      },
    ],
  },
];

export class TuningLab {
  private readonly root: HTMLElement;
  private readonly callbacks: TuningLabCallbacks;
  private tuning: FlightTuning;
  private open = false;
  private activeMode: GameMode = 'mission1';

  private readonly drawerEl: HTMLElement;
  private readonly presetButtons: Map<FlightPresetId, HTMLButtonElement> = new Map();
  private readonly modeButtons: Map<GameMode, HTMLButtonElement> = new Map();
  private readonly qualityButtons: Map<GraphicsQuality, HTMLButtonElement> = new Map();
  private readonly sliders: SliderControl[] = [];
  private readonly invertYInput: HTMLInputElement;
  private readonly sFoilInput: HTMLInputElement;

  constructor(root: HTMLElement, initial: FlightTuning, callbacks: TuningLabCallbacks) {
    this.root = root;
    this.tuning = { ...initial };
    this.callbacks = callbacks;

    this.root.innerHTML = this.buildMarkup();

    this.drawerEl = this.q<HTMLElement>('.tuning-drawer');
    this.invertYInput = this.q<HTMLInputElement>('[data-toggle="invertY"]');
    this.sFoilInput = this.q<HTMLInputElement>('[data-toggle="sFoilAutoOpen"]');

    // Prevent touch/pointer interaction inside drawer from triggering flight stick underneath
    const stopProp = (e: Event): void => {
      e.stopPropagation();
    };
    this.drawerEl.addEventListener('pointerdown', stopProp);
    this.drawerEl.addEventListener('touchstart', stopProp, { passive: true });

    // Close button
    this.q<HTMLButtonElement>('[data-action="close-lab"]').addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onClose();
    });

    // Preset pills
    for (let i = 0; i < PRESETS.length; i++) {
      const p = PRESETS[i];
      const btn = this.q<HTMLButtonElement>(`[data-preset="${p.id}"]`);
      this.presetButtons.set(p.id, btn);
      btn.addEventListener('click', () => {
        this.tuning = applyPreset(this.tuning, p.id);
        this.renderState();
        this.emitChange();
      });
    }

    // Mode buttons
    const modes: GameMode[] = ['mission1', 'sandbox'];
    for (let i = 0; i < modes.length; i++) {
      const mode = modes[i];
      const btn = this.q<HTMLButtonElement>(`[data-mode="${mode}"]`);
      this.modeButtons.set(mode, btn);
      btn.addEventListener('click', () => {
        this.activeMode = mode;
        this.renderModeState();
        this.callbacks.onSwitchMode(mode);
      });
    }

    // Respawn wave button
    this.q<HTMLButtonElement>('[data-action="respawn-wave"]').addEventListener('click', () => {
      this.callbacks.onRespawnWave();
    });

    // Sliders
    for (let g = 0; g < SLIDER_GROUPS.length; g++) {
      const group = SLIDER_GROUPS[g];
      for (let s = 0; s < group.sliders.length; s++) {
        const def = group.sliders[s];
        const input = this.q<HTMLInputElement>(`[data-slider="${def.key}"]`);
        const valueEl = this.q<HTMLElement>(`[data-slider-val="${def.key}"]`);
        this.sliders.push({ def, input, valueEl });

        input.addEventListener('input', () => {
          const parsed = Number(input.value);
          if (!Number.isFinite(parsed)) return;
          this.tuning[def.key] = parsed;
          valueEl.textContent = def.format(parsed);
          this.updateSliderTrackFill(input);
          this.emitChange();
        });
      }
    }

    // Toggle switches
    this.invertYInput.addEventListener('change', () => {
      this.tuning.invertY = this.invertYInput.checked;
      this.emitChange();
    });
    this.sFoilInput.addEventListener('change', () => {
      this.tuning.sFoilAutoOpen = this.sFoilInput.checked;
      this.emitChange();
    });

    // Graphics quality pills
    for (let i = 0; i < GRAPHICS_OPTIONS.length; i++) {
      const opt = GRAPHICS_OPTIONS[i];
      const btn = this.q<HTMLButtonElement>(`[data-quality="${opt.id}"]`);
      this.qualityButtons.set(opt.id, btn);
      btn.addEventListener('click', () => {
        this.tuning.graphicsQuality = opt.id;
        this.renderQualityState();
        this.emitChange();
      });
    }

    this.renderState();
    this.renderModeState();
    this.setOpen(false);
  }

  public toggle(): void {
    this.setOpen(!this.open);
  }

  public setOpen(open: boolean): void {
    this.open = open;
    this.drawerEl.classList.toggle('is-open', open);
    this.drawerEl.setAttribute('aria-hidden', open ? 'false' : 'true');
  }

  public isOpen(): boolean {
    return this.open;
  }

  public sync(tuning: FlightTuning): void {
    this.tuning = { ...tuning };
    this.renderState();
  }

  private q<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`TuningLab missing expected element: ${selector}`);
    }
    return el;
  }

  private emitChange(): void {
    this.callbacks.onChange({ ...this.tuning });
  }

  private renderState(): void {
    this.presetButtons.forEach((btn, id) => {
      btn.classList.toggle('is-active', this.tuning.preset === id);
    });

    for (let i = 0; i < this.sliders.length; i++) {
      const { def, input, valueEl } = this.sliders[i];
      const val = this.tuning[def.key];
      input.value = String(val);
      valueEl.textContent = def.format(val);
      this.updateSliderTrackFill(input);
    }

    this.invertYInput.checked = this.tuning.invertY;
    this.sFoilInput.checked = this.tuning.sFoilAutoOpen;
    this.renderQualityState();
  }

  private renderModeState(): void {
    this.modeButtons.forEach((btn, mode) => {
      btn.classList.toggle('is-active', this.activeMode === mode);
    });
  }

  private renderQualityState(): void {
    this.qualityButtons.forEach((btn, quality) => {
      btn.classList.toggle('is-active', this.tuning.graphicsQuality === quality);
    });
  }

  private updateSliderTrackFill(input: HTMLInputElement): void {
    const min = Number(input.min);
    const max = Number(input.max);
    const val = Number(input.value);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--fill-pct', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
  }

  private buildMarkup(): string {
    const presetsHtml = PRESETS.map(
      (p) => `<button type="button" class="lab-pill" data-preset="${p.id}">${p.label}</button>`,
    ).join('');

    const qualityHtml = GRAPHICS_OPTIONS.map(
      (q) => `<button type="button" class="lab-pill" data-quality="${q.id}">${q.label}</button>`,
    ).join('');

    const slidersHtml = SLIDER_GROUPS.map((group) => {
      const rows = group.sliders
        .map(
          (s) => `
            <label class="lab-slider-row">
              <span class="lab-slider-top">
                <span class="lab-slider-label">${s.label}</span>
                <span class="lab-slider-val hud-mono" data-slider-val="${s.key}">0</span>
              </span>
              <input
                type="range"
                class="lab-range"
                data-slider="${s.key}"
                min="${s.min}"
                max="${s.max}"
                step="${s.step}"
              />
            </label>
          `,
        )
        .join('');

      return `
        <section class="lab-section">
          <div class="lab-section-title">${group.title}</div>
          <div class="lab-slider-list">${rows}</div>
        </section>
      `;
    }).join('');

    return `
      <aside class="tuning-drawer" aria-label="Flight Feel Tuning Lab" aria-hidden="true">
        <header class="lab-header">
          <div class="lab-title-group">
            <span class="lab-eyebrow">ROU SUBTLETY OPTIONAL</span>
            <h2 class="lab-title">FLIGHT FEEL LAB</h2>
          </div>
          <button type="button" class="lab-close-btn" data-action="close-lab" aria-label="Close Flight Lab">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        <div class="lab-scroll-body">
          <section class="lab-section">
            <div class="lab-section-title">FLIGHT PRESETS</div>
            <div class="lab-pill-grid lab-pill-grid-4">
              ${presetsHtml}
            </div>
          </section>

          <section class="lab-section">
            <div class="lab-section-title">SORTIE MODE</div>
            <div class="lab-mode-bar">
              <div class="lab-pill-grid lab-pill-grid-2">
                <button type="button" class="lab-pill is-active" data-mode="mission1">Mission 1</button>
                <button type="button" class="lab-pill" data-mode="sandbox">Sandbox</button>
              </div>
              <button type="button" class="lab-respawn-btn" data-action="respawn-wave">
                Respawn Wave
              </button>
            </div>
          </section>

          ${slidersHtml}

          <section class="lab-section">
            <div class="lab-section-title">SYSTEMS &amp; GRAPHICS</div>
            <div class="lab-toggles">
              <label class="lab-toggle-row">
                <span class="lab-toggle-label">Invert Y-Axis</span>
                <span class="lab-switch">
                  <input type="checkbox" data-toggle="invertY" />
                  <span class="lab-switch-track"></span>
                </span>
              </label>

              <label class="lab-toggle-row">
                <span class="lab-toggle-label">Auto S-Foils</span>
                <span class="lab-switch">
                  <input type="checkbox" data-toggle="sFoilAutoOpen" />
                  <span class="lab-switch-track"></span>
                </span>
              </label>
            </div>

            <div class="lab-quality-block">
              <span class="lab-toggle-label">Graphics Quality</span>
              <div class="lab-pill-grid lab-pill-grid-3">
                ${qualityHtml}
              </div>
            </div>
          </section>
        </div>
      </aside>
    `;
  }
}
