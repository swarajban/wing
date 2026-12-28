import { applyPreset } from '../config/tuning';
import type {
  ArenaBiome,
  FlightPresetId,
  FlightTuning,
  GameMode,
  GraphicsQuality,
  MechanicsToggles,
} from '../types';

import type { PWAState } from '../pwa/pwaManager';

export interface TuningLabCallbacks {
  onChange: (tuning: FlightTuning) => void;
  onSwitchMode: (mode: GameMode) => void;
  onSwitchArena: (arena: ArenaBiome) => void;
  onRespawnWave: () => void;
  onReturnToTitle: () => void;
  onRefreshApp?: () => Promise<void>;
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

type MechanicKey = keyof MechanicsToggles;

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

const ARENAS: ReadonlyArray<{ id: ArenaBiome; label: string; sub: string }> = [
  { id: 'orbital', label: 'Orbital Space', sub: 'Zero-G Intercept' },
  { id: 'planetary', label: 'Planetary Canyon', sub: 'Ocean & Gravity' },
];

const MECHANIC_DEFS: ReadonlyArray<{ key: MechanicKey; label: string; hint: string }> = [
  { key: 'swarmPaint', label: 'Swarm Paint Missiles', hint: 'Hold-to-lock' },
  { key: 'activeVent', label: 'Active Thermal Vent', hint: 'Gears reload' },
  { key: 'perfectDeflect', label: 'Perfect-Deflect Roll', hint: 'Reflect + shield' },
  { key: 'driftFlip', label: 'Kinetic Drift-Flip', hint: '180° power-slide' },
  { key: 'gridTime', label: 'Mind Grid-Time', hint: 'Slow-mo overclock' },
  { key: 'fpsSpecials', label: 'FPS Specials', hint: 'Limpet / EMP / Bomb loadout' },
];

interface FocusPreset {
  id: string;
  label: string;
  mechanics: MechanicsToggles;
}

const GUIDED_FOCUS_PRESETS: ReadonlyArray<FocusPreset> = [
  {
    id: 'missiles',
    label: '1: Missiles',
    mechanics: {
      swarmPaint: true,
      activeVent: false,
      perfectDeflect: false,
      driftFlip: false,
      gridTime: false,
      fpsSpecials: false,
    },
  },
  {
    id: 'vent',
    label: '2: +Vent',
    mechanics: {
      swarmPaint: true,
      activeVent: true,
      perfectDeflect: false,
      driftFlip: false,
      gridTime: false,
      fpsSpecials: false,
    },
  },
  {
    id: 'deflect',
    label: '3: +Deflect',
    mechanics: {
      swarmPaint: true,
      activeVent: false,
      perfectDeflect: true,
      driftFlip: false,
      gridTime: false,
      fpsSpecials: false,
    },
  },
  {
    id: 'drift',
    label: '4: +Drift',
    mechanics: {
      swarmPaint: true,
      activeVent: false,
      perfectDeflect: false,
      driftFlip: true,
      gridTime: false,
      fpsSpecials: false,
    },
  },
  {
    id: 'grid',
    label: '5: +Grid',
    mechanics: {
      swarmPaint: true,
      activeVent: false,
      perfectDeflect: false,
      driftFlip: false,
      gridTime: true,
      fpsSpecials: false,
    },
  },
  {
    id: 'all',
    label: 'All On',
    mechanics: {
      swarmPaint: true,
      activeVent: true,
      perfectDeflect: true,
      driftFlip: true,
      gridTime: true,
      fpsSpecials: true,
    },
  },
];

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
        min: 1.0,
        max: 3.0,
        step: 0.05,
        format: (v) => `${v.toFixed(2)} r/s`,
      },
      {
        key: 'yawSensitivity',
        label: 'Yaw Sensitivity',
        min: 0.9,
        max: 2.6,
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
        min: 38,
        max: 105,
        step: 1,
        format: (v) => `${Math.round(v)} m/s`,
      },
      {
        key: 'boostSpeed',
        label: 'Boost Speed',
        min: 95,
        max: 200,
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
        max: 14,
        step: 0.5,
        format: (v) => `${v.toFixed(1)}°`,
      },
    ],
  },
];

function cloneTuning(tuning: FlightTuning): FlightTuning {
  return {
    ...tuning,
    mechanics: { ...tuning.mechanics },
  };
}

export class TuningLab {
  private readonly root: HTMLElement;
  private readonly callbacks: TuningLabCallbacks;
  private tuning: FlightTuning;
  private open = false;
  private activeMode: GameMode = 'duel';

  private readonly drawerEl: HTMLElement;
  private readonly arenaButtons: Map<ArenaBiome, HTMLButtonElement> = new Map();
  private readonly focusButtons: Map<string, HTMLButtonElement> = new Map();
  private readonly mechanicInputs: Map<MechanicKey, HTMLInputElement> = new Map();
  private readonly presetButtons: Map<FlightPresetId, HTMLButtonElement> = new Map();
  private readonly modeButtons: Map<GameMode, HTMLButtonElement> = new Map();
  private readonly qualityButtons: Map<GraphicsQuality, HTMLButtonElement> = new Map();
  private readonly sliders: SliderControl[] = [];
  private readonly invertYInput: HTMLInputElement;
  private readonly sFoilInput: HTMLInputElement;
  private readonly hapticsInput: HTMLInputElement;
  private readonly savedBadgeEl: HTMLElement;
  private readonly labVersionEl: HTMLElement;
  private readonly labRefreshBtn: HTMLButtonElement;
  private savedFlashTimeout: number | null = null;

  constructor(root: HTMLElement, initial: FlightTuning, callbacks: TuningLabCallbacks) {
    this.root = root;
    this.tuning = cloneTuning(initial);
    this.callbacks = callbacks;

    this.root.innerHTML = this.buildMarkup();

    this.drawerEl = this.q<HTMLElement>('.tuning-drawer');
    this.invertYInput = this.q<HTMLInputElement>('[data-toggle="invertY"]');
    this.sFoilInput = this.q<HTMLInputElement>('[data-toggle="sFoilAutoOpen"]');
    this.hapticsInput = this.q<HTMLInputElement>('[data-toggle="hapticsEnabled"]');
    this.savedBadgeEl = this.q<HTMLElement>('.lab-saved-badge');
    this.labVersionEl = this.q<HTMLElement>('.lab-version-text');
    this.labRefreshBtn = this.q<HTMLButtonElement>('[data-action="refresh-app"]');

    // Prevent touch/pointer interaction inside drawer from triggering flight stick underneath
    const stopProp = (e: Event): void => {
      e.stopPropagation();
    };
    this.drawerEl.addEventListener('pointerdown', stopProp);
    this.drawerEl.addEventListener('touchstart', stopProp, { passive: true });

    // Return to Start Screen button
    this.q<HTMLButtonElement>('[data-action="return-title"]').addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onReturnToTitle();
    });

    // 1-Tap PWA Refresh / Update button
    this.labRefreshBtn.addEventListener('click', () => {
      if (!this.callbacks.onRefreshApp) return;
      this.labRefreshBtn.disabled = true;
      this.labRefreshBtn.classList.add('is-spinning');
      void this.callbacks.onRefreshApp();
    });

    // Close button
    this.q<HTMLButtonElement>('[data-action="close-lab"]').addEventListener('click', () => {
      this.setOpen(false);
      this.callbacks.onClose();
    });

    // Arena biome toggle
    for (let i = 0; i < ARENAS.length; i++) {
      const a = ARENAS[i];
      const btn = this.q<HTMLButtonElement>(`[data-lab-arena="${a.id}"]`);
      this.arenaButtons.set(a.id, btn);
      btn.addEventListener('click', () => {
        if (this.tuning.arena === a.id) return;
        this.tuning.arena = a.id;
        this.renderArenaState();
        this.emitChange();
        this.callbacks.onSwitchArena(a.id);
      });
    }

    // Guided Focus quick-presets
    for (let i = 0; i < GUIDED_FOCUS_PRESETS.length; i++) {
      const preset = GUIDED_FOCUS_PRESETS[i];
      const btn = this.q<HTMLButtonElement>(`[data-focus="${preset.id}"]`);
      this.focusButtons.set(preset.id, btn);
      btn.addEventListener('click', () => {
        this.tuning.mechanics = { ...preset.mechanics };
        this.renderMechanicsState();
        this.emitChange();
      });
    }

    // Combat Mechanics Lab toggles
    for (let i = 0; i < MECHANIC_DEFS.length; i++) {
      const def = MECHANIC_DEFS[i];
      const input = this.q<HTMLInputElement>(`[data-mechanic="${def.key}"]`);
      this.mechanicInputs.set(def.key, input);
      input.addEventListener('change', () => {
        this.tuning.mechanics[def.key] = input.checked;
        this.renderFocusState();
        this.emitChange();
      });
    }

    // Preset pills
    for (let i = 0; i < PRESETS.length; i++) {
      const p = PRESETS[i];
      const btn = this.q<HTMLButtonElement>(`[data-preset="${p.id}"]`);
      this.presetButtons.set(p.id, btn);
      btn.addEventListener('click', () => {
        this.tuning = cloneTuning(applyPreset(this.tuning, p.id));
        this.renderState();
        this.emitChange();
      });
    }

    // Mode buttons (3-pill grid: 1v1 Duel, Mission 1, Sandbox)
    const modes: GameMode[] = ['duel', 'mission1', 'sandbox'];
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

    // Respawn button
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
    this.hapticsInput.addEventListener('change', () => {
      this.tuning.hapticsEnabled = this.hapticsInput.checked;
      this.emitChange();
    });
    const testHapticBtn = this.q<HTMLButtonElement>('[data-action="test-haptic"]');
    const testHapticLabel = this.q<HTMLSpanElement>('.lab-test-haptic-label');
    testHapticBtn.addEventListener('click', () => {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(25);
        } catch {
          // Ignore
        }
      }
      testHapticLabel.textContent = 'TAPPED!';
      testHapticBtn.classList.add('is-flashed');
      window.setTimeout(() => {
        testHapticLabel.textContent = 'TEST HAPTIC';
        testHapticBtn.classList.remove('is-flashed');
      }, 420);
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
    this.tuning = cloneTuning(tuning);
    this.renderState();
  }

  public setActiveMode(mode: GameMode): void {
    this.activeMode = mode;
    this.renderModeState();
  }

  private q<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`TuningLab missing expected element: ${selector}`);
    }
    return el;
  }

  private emitChange(): void {
    this.callbacks.onChange(cloneTuning(this.tuning));
    this.flashSavedBadge();
  }

  private flashSavedBadge(): void {
    this.savedBadgeEl.classList.add('is-visible');
    if (this.savedFlashTimeout !== null) {
      window.clearTimeout(this.savedFlashTimeout);
    }
    this.savedFlashTimeout = window.setTimeout(() => {
      this.savedBadgeEl.classList.remove('is-visible');
      this.savedFlashTimeout = null;
    }, 1150);
  }

  private renderState(): void {
    this.renderArenaState();
    this.renderMechanicsState();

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
    this.hapticsInput.checked = this.tuning.hapticsEnabled;
    this.renderQualityState();
  }

  private renderMechanicsState(): void {
    this.mechanicInputs.forEach((input, key) => {
      input.checked = this.tuning.mechanics[key];
    });
    this.renderFocusState();
  }

  private renderFocusState(): void {
    const m = this.tuning.mechanics;
    for (let i = 0; i < GUIDED_FOCUS_PRESETS.length; i++) {
      const preset = GUIDED_FOCUS_PRESETS[i];
      const btn = this.focusButtons.get(preset.id);
      if (!btn) continue;
      const pm = preset.mechanics;
      const matches =
        m.swarmPaint === pm.swarmPaint &&
        m.activeVent === pm.activeVent &&
        m.perfectDeflect === pm.perfectDeflect &&
        m.driftFlip === pm.driftFlip &&
        m.gridTime === pm.gridTime &&
        m.fpsSpecials === pm.fpsSpecials;
      btn.classList.toggle('is-active', matches);
      btn.setAttribute('aria-pressed', matches ? 'true' : 'false');
    }
  }

  private renderArenaState(): void {
    this.arenaButtons.forEach((btn, arena) => {
      const active = this.tuning.arena === arena;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  private renderModeState(): void {
    this.modeButtons.forEach((btn, mode) => {
      const active = this.activeMode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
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
    const arenasHtml = ARENAS.map(
      (a) => `
        <button type="button" class="lab-arena-btn" data-lab-arena="${a.id}" aria-pressed="false">
          <span class="lab-arena-title">${a.label}</span>
          <span class="lab-arena-sub">${a.sub}</span>
        </button>
      `,
    ).join('');

    const focusHtml = GUIDED_FOCUS_PRESETS.map(
      (f) => `<button type="button" class="lab-pill lab-focus-pill" data-focus="${f.id}" aria-pressed="false">${f.label}</button>`,
    ).join('');

    const mechanicsHtml = MECHANIC_DEFS.map(
      (m) => `
        <label class="lab-toggle-row lab-mechanic-row">
          <span class="lab-toggle-text">
            <span class="lab-toggle-label">${m.label}</span>
            <span class="lab-toggle-hint">${m.hint}</span>
          </span>
          <span class="lab-switch">
            <input type="checkbox" data-mechanic="${m.key}" />
            <span class="lab-switch-track"></span>
          </span>
        </label>
      `,
    ).join('');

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
            <div class="lab-status-row">
              <span class="lab-paused-badge">PAUSED</span>
              <span class="lab-saved-badge">SAVED</span>
            </div>
            <h2 class="lab-title">FLIGHT FEEL LAB</h2>
          </div>
          <div class="lab-header-actions">
            <button type="button" class="lab-menu-btn" data-action="return-title">
              MAIN MENU
            </button>
            <button type="button" class="lab-close-btn" data-action="close-lab" aria-label="Close Flight Lab">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </header>

        <div class="lab-scroll-body">
          <section class="lab-section">
            <div class="lab-section-title">ARENA BIOME</div>
            <div class="lab-pill-grid lab-pill-grid-2">
              ${arenasHtml}
            </div>
          </section>

          <section class="lab-section">
            <div class="lab-section-title">STICK CONTROLS</div>
            <div class="lab-toggles">
              <label class="lab-toggle-row lab-mechanic-row">
                <span class="lab-toggle-text">
                  <span class="lab-toggle-label">Invert Y-Axis (Flight Stick)</span>
                  <span class="lab-toggle-hint">ON: Pull down to climb · OFF: Push up to climb</span>
                </span>
                <span class="lab-switch">
                  <input type="checkbox" data-toggle="invertY" />
                  <span class="lab-switch-track"></span>
                </span>
              </label>
            </div>
          </section>

          <section class="lab-section">
            <div class="lab-section-title">COMBAT MECHANICS LAB</div>
            <div class="lab-focus-block">
              <div class="lab-focus-eyebrow">GUIDED FOCUS</div>
              <div class="lab-pill-grid lab-pill-grid-3 lab-focus-grid">
                ${focusHtml}
              </div>
            </div>
            <div class="lab-toggles lab-mechanics-list">
              ${mechanicsHtml}
            </div>
          </section>

          <section class="lab-section">
            <div class="lab-section-title">FLIGHT PRESETS</div>
            <div class="lab-pill-grid lab-pill-grid-4">
              ${presetsHtml}
            </div>
          </section>

          <section class="lab-section">
            <div class="lab-section-title">SORTIE MODE</div>
            <div class="lab-mode-bar">
              <div class="lab-pill-grid lab-pill-grid-3">
                <button type="button" class="lab-pill is-active" data-mode="duel" aria-pressed="true">1v1 Duel</button>
                <button type="button" class="lab-pill" data-mode="mission1" aria-pressed="false">Mission 1</button>
                <button type="button" class="lab-pill" data-mode="sandbox" aria-pressed="false">Sandbox</button>
              </div>
              <button type="button" class="lab-respawn-btn" data-action="respawn-wave">
                Respawn
              </button>
            </div>
          </section>

          ${slidersHtml}

          <section class="lab-section">
            <div class="lab-section-title">SYSTEMS &amp; GRAPHICS</div>
            <div class="lab-toggles">
              <label class="lab-toggle-row lab-mechanic-row">
                <span class="lab-toggle-text">
                  <span class="lab-toggle-label">Haptics / Vibration</span>
                  <span class="lab-toggle-hint">iPhone Taptic button clicks · Android vibration</span>
                </span>
                <span class="lab-switch">
                  <input type="checkbox" data-toggle="hapticsEnabled" />
                  <span class="lab-switch-track"></span>
                </span>
              </label>
              <div class="lab-haptic-test-row">
                <span class="lab-toggle-hint">Tap to verify iPhone Taptic click (needs System Haptics ON)</span>
                <button type="button" class="lab-test-haptic-btn" data-action="test-haptic">
                  <span class="lab-test-haptic-label">TEST HAPTIC</span>
                </button>
              </div>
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

            <div class="lab-version-row">
              <div class="lab-version-meta">
                <span class="lab-version-eyebrow">APP BUILD</span>
                <span class="lab-version-text hud-mono">v0.9.5</span>
              </div>
              <button type="button" class="lab-refresh-btn" data-action="refresh-app">
                <span class="refresh-glyph" aria-hidden="true">↻</span>
                <span class="lab-refresh-label">REFRESH</span>
              </button>
            </div>
          </section>
        </div>
      </aside>
    `;
  }

  public setPWAState(state: PWAState): void {
    const timePart = state.build.buildTime ? ` · ${state.build.buildTime}` : '';
    this.labVersionEl.textContent = `${state.build.label}${timePart}`;
    this.labRefreshBtn.classList.toggle('is-update-ready', state.updateAvailable);
    this.labRefreshBtn.classList.toggle('is-spinning', state.checkingUpdate);
    const lbl = this.labRefreshBtn.querySelector('.lab-refresh-label');
    if (lbl) {
      lbl.textContent = state.updateAvailable
        ? `UPDATE${state.remoteLabel ? ` (${state.remoteLabel.split(' ')[0]})` : ''}`
        : 'REFRESH';
    }
  }
}
