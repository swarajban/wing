import * as THREE from 'three';
import type {
  ArenaBiome,
  ControlInput,
  EnemySnapshot,
  GameMode,
  IncomingThreat,
  MechanicsToggles,
  MissileSnapshot,
  MissionPhase,
  MissionState,
  PickupSnapshot,
  PlayerState,
  SpecialWeaponType,
  TouchControlElements,
} from '../types';
import type { PWAState } from '../pwa/pwaManager';

export interface HUDCallbacks {
  onStartMission: (mode: GameMode, arena: ArenaBiome) => void;
  onSelectArena?: (arena: ArenaBiome) => void;
  onRestart: () => void;
  onNextWave: () => void;
  onToggleTuning: () => void;
  onToggleAudio: () => void;
  onReturnToTitle?: () => void;
  onToggleFullscreen?: () => void;
  onInstallPWA?: () => Promise<'prompted' | 'ios-guide' | 'unsupported'>;
  onRefreshApp?: () => Promise<void>;
}

const COLOR_ICE = '#eef6ff';
const COLOR_CYAN = '#38e8ff';
const COLOR_CYAN_HYPER = '#9cf8ff';
const COLOR_GOLD = '#ffd452';
const COLOR_AMBER = '#ffb02e';
const COLOR_EMERALD = '#2ef2a2';
const COLOR_CRIMSON = '#ff3b4e';

const RADAR_MAX_RANGE = 1150;

// Reusable scratch vectors/quaternions to keep per-frame GC pressure at zero
const _vProj = new THREE.Vector3();
const _vCamPos = new THREE.Vector3();
const _vCamFwd = new THREE.Vector3();
const _vDelta = new THREE.Vector3();
const _qInvPlayer = new THREE.Quaternion();
const _qInvCam = new THREE.Quaternion();

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerpRgb(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
  t: number,
): string {
  const k = clamp(t, 0, 1);
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const b = Math.round(b1 + (b2 - b1) * k);
  return `rgb(${r}, ${g}, ${b})`;
}

function lockAcquireColor(progress: number): string {
  const p = clamp(progress, 0, 1);
  if (p < 0.7) {
    // Tactical amber -> fiery orange-crimson
    return lerpRgb(255, 176, 46, 255, 74, 66, p / 0.7);
  }
  // Fiery orange-crimson -> hot white-crimson nearing 100%
  return lerpRgb(255, 74, 66, 255, 214, 220, (p - 0.7) / 0.3);
}

function formatTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function calloutHex(color: PlayerState['calloutColor']): string {
  switch (color) {
    case 'amber':
      return COLOR_AMBER;
    case 'emerald':
      return COLOR_EMERALD;
    case 'crimson':
      return COLOR_CRIMSON;
    default:
      return COLOR_CYAN;
  }
}

export class TacticalHUD {
  private readonly root: HTMLElement;
  private readonly callbacks: HUDCallbacks;
  private readonly touchElements: TouchControlElements;

  // Layers
  private readonly activeLayer: HTMLElement;
  private readonly titleOverlay: HTMLElement;
  private readonly debriefOverlay: HTMLElement;
  private readonly portraitHint: HTMLElement;
  private readonly vignetteEl: HTMLElement;
  private readonly gVignetteEl: HTMLElement;

  // Title arena selector buttons
  private readonly arenaBtns: Map<ArenaBiome, HTMLButtonElement> = new Map();
  private selectedArena: ArenaBiome = 'orbital';

  // Canvases
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D;

  // Top-center mission strip & Duel rival callsign
  private readonly missionStrip: HTMLElement;
  private readonly cruiserBlock: HTMLElement;
  private readonly cruiserFill: HTMLElement;
  private readonly cruiserPct: HTMLElement;
  private readonly hostilesBlock: HTMLElement;
  private readonly hostilesPips: HTMLElement;
  private readonly hostilesCount: HTMLElement;
  private readonly bossBlock: HTMLElement;
  private readonly bossNameEl: HTMLElement;
  private readonly sandboxBanner: HTMLElement;
  private readonly waveBadge: HTMLElement;
  private readonly scoreReadout: HTMLElement;

  // Radio comms & warnings
  private readonly radioBanner: HTMLElement;
  private readonly radioSpeakerEl: HTMLElement;
  private readonly radioMsgEl: HTMLElement;
  private readonly oobWarningEl: HTMLElement;
  private readonly oobTextEl: HTMLElement;
  private readonly lowAltWarningEl: HTMLElement;
  private readonly rwrWarningEl: HTMLElement;
  private readonly rwrTextEl: HTMLElement;
  private readonly rwrSubEl: HTMLElement;
  private readonly rwrFillEl: HTMLElement;
  private readonly parryTrailEl: HTMLElement;
  private readonly parryCursorEl: HTMLElement;

  // Top-right buttons
  private readonly audioBtn: HTMLButtonElement;
  private readonly audioIconOn: HTMLElement;
  private readonly audioIconOff: HTMLElement;

  // Bottom-center Halo-style telemetry
  private readonly shieldRow: HTMLElement;
  private readonly shieldFill: HTMLElement;
  private readonly shieldStatus: HTMLElement;
  private readonly hullRow: HTMLElement;
  private readonly hullFill: HTMLElement;
  private readonly hullValue: HTMLElement;
  private readonly dualMicroBars: HTMLElement;
  private readonly boostFill: HTMLElement;
  private readonly mindBarFill: HTMLElement;
  private readonly mindBarRow: HTMLElement;
  private readonly speedValue: HTMLElement;
  private readonly gForceEl: HTMLElement;
  private readonly sFoilEl: HTMLElement;
  private readonly altStatWrap: HTMLElement;
  private readonly altSepEl: HTMLElement;
  private readonly altValueEl: HTMLElement;
  private readonly driftPillEl: HTMLElement;

  // Dynamic touch button sub-elements
  private readonly weaponPillEl: HTMLElement;
  private readonly fireLabelEl: HTMLElement;
  private readonly driftBtnLabelEl: HTMLElement;
  private readonly missileAmmoEl: HTMLElement;
  private readonly missileHintEl: HTMLElement;
  private readonly missilePaintBadgeEl: HTMLElement;
  private readonly specialLabelEl: HTMLElement;
  private readonly specialAmmoEl: HTMLElement;
  private readonly limpetPillCount: HTMLElement;
  private readonly empPillStatus: HTMLElement;
  private readonly bombPillCount: HTMLElement;
  private readonly gridBtnLabel: HTMLElement;
  private readonly gridBtnSub: HTMLElement;
  private readonly gridBtnFill: HTMLElement;

  // Debrief elements
  private readonly debriefCard: HTMLElement;
  private readonly debriefBadge: HTMLElement;
  private readonly debriefTitle: HTMLElement;
  private readonly debriefSub: HTMLElement;
  private readonly debriefKills: HTMLElement;
  private readonly debriefTime: HTMLElement;
  private readonly debriefCruiserLabel: HTMLElement;
  private readonly debriefCruiser: HTMLElement;
  private readonly debriefScore: HTMLElement;
  private readonly debriefNextBtn: HTMLButtonElement;
  private readonly debriefRestartBtn: HTMLButtonElement;
  private readonly debriefAltBtn: HTMLButtonElement;

  // Fullscreen, PWA install & version/update elements
  private readonly fullscreenBtn: HTMLButtonElement;
  private readonly pwaInstallBtn: HTMLButtonElement;
  private readonly pwaGuideModal: HTMLElement;
  private readonly versionTagEl: HTMLElement;
  private readonly pwaRefreshBtn: HTMLButtonElement;

  // Active mechanics toggles (controls clutter-free HUD & button visibility)
  private mechanics: MechanicsToggles = {
    activeVent: false,
    swarmPaint: true,
    perfectDeflect: false,
    gridTime: false,
    driftFlip: false,
    fpsSpecials: false,
  };

  // Cached render state to minimize redundant DOM writes
  private overlayW = 0;
  private overlayH = 0;
  private overlayDpr = 1;
  private radarSize = 0;
  private radarDpr = 1;
  private lastPhase: MissionPhase | null = null;
  private lastMode: GameMode | null = null;
  private lastDebriefMode: GameMode = 'duel';
  private lastArena: ArenaBiome | null = null;
  private lastEnemiesTotal = -1;
  private lastEnemiesDestroyed = -1;
  private lastSpecial: SpecialWeaponType | null = null;
  private lastMissileAmmo = -1;
  private lastLimpetAmmo = -1;
  private lastBombAmmo = -1;
  private lastEmpCdText = '';
  private lastRadioText = '';
  private lastRadioSpeaker = '';
  private lastRadioVisible = false;
  private lastOobVisible = false;
  private lastLowAltVisible = false;
  private lastRwrMode:
    | 'none'
    | 'tracking'
    | 'missile-approach'
    | 'missile-good'
    | 'missile-perfect'
    | 'feedback-perfect'
    | 'feedback-good'
    | 'feedback-early' = 'none';
  private lastRwrText = '';
  private lastRwrSub = '';
  private lastParryCursorPct = -1;
  private gStrainSmooth = 0;
  private animClock = 0;
  private paintRingSmooth = 0;
  private maxOverchargeSeen = 4.5;
  private maxGridTimeSeen = 4.5;
  private maxCalloutSeen = 1.6;
  private lastCalloutText = '';
  private titleExplicitlyVisible = true;

  // Duel rival callsign cache
  private lastBossName = 'ACE-1 UNSOLICITED ADVICE';

  // Dramatic missile lock-on snap flash tracking
  private prevPrimaryLocked = false;
  private prevPrimaryLockTargetId: string | null = null;
  private prevTotalPaintCount = 0;
  private lockSnapFlashTimer = 0;
  private lockSnapTargetId: string | null = null;

  // In-flight missile launch flash tracking
  private lastMissileCount = 0;
  private missileLaunchFlashTimer = 0;

  // Per-enemy shield-break transition & shatter burst tracking
  private readonly prevEnemyShields: Map<string, number> = new Map();
  private readonly enemyShieldShatterTimers: Map<string, number> = new Map();
  private crosshairShieldShatterTimer = 0;

  constructor(root: HTMLElement, callbacks: HUDCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.innerHTML = this.buildMarkup();

    this.activeLayer = this.q<HTMLElement>('.hud-active-layer');
    this.titleOverlay = this.q<HTMLElement>('.hud-title-overlay');
    this.debriefOverlay = this.q<HTMLElement>('.hud-debrief-overlay');
    this.portraitHint = this.q<HTMLElement>('.hud-portrait-hint');
    this.vignetteEl = this.q<HTMLElement>('.hud-vignette');
    this.gVignetteEl = this.q<HTMLElement>('.hud-g-vignette');

    this.overlayCanvas = this.q<HTMLCanvasElement>('.hud-overlay-canvas');
    const oCtx = this.overlayCanvas.getContext('2d');
    if (!oCtx) {
      throw new Error('Failed to initialize 2D HUD overlay context');
    }
    this.overlayCtx = oCtx;

    this.radarCanvas = this.q<HTMLCanvasElement>('.hud-radar-canvas');
    const rCtx = this.radarCanvas.getContext('2d');
    if (!rCtx) {
      throw new Error('Failed to initialize 2D radar context');
    }
    this.radarCtx = rCtx;

    // Mission strip & Duel rival telemetry
    this.missionStrip = this.q<HTMLElement>('.hud-mission-strip');
    this.cruiserBlock = this.q<HTMLElement>('.hud-cruiser-block');
    this.cruiserFill = this.q<HTMLElement>('.hud-cruiser-fill');
    this.cruiserPct = this.q<HTMLElement>('.hud-cruiser-pct');
    this.hostilesBlock = this.q<HTMLElement>('.hud-hostiles-block');
    this.hostilesPips = this.q<HTMLElement>('.hud-hostiles-pips');
    this.hostilesCount = this.q<HTMLElement>('.hud-hostiles-count');
    this.bossBlock = this.q<HTMLElement>('.hud-boss-block');
    this.bossNameEl = this.q<HTMLElement>('.hud-boss-name');
    this.sandboxBanner = this.q<HTMLElement>('.hud-sandbox-banner');
    this.waveBadge = this.q<HTMLElement>('.hud-wave-badge');
    this.scoreReadout = this.q<HTMLElement>('.hud-score-readout');

    // Comms & Warnings
    this.radioBanner = this.q<HTMLElement>('.hud-radio-banner');
    this.radioSpeakerEl = this.q<HTMLElement>('.hud-radio-speaker');
    this.radioMsgEl = this.q<HTMLElement>('.hud-radio-msg');
    this.oobWarningEl = this.q<HTMLElement>('.hud-oob-warning');
    this.oobTextEl = this.q<HTMLElement>('.hud-oob-text');
    this.lowAltWarningEl = this.q<HTMLElement>('.hud-lowalt-warning');
    this.rwrWarningEl = this.q<HTMLElement>('.hud-rwr-warning');
    this.rwrTextEl = this.q<HTMLElement>('.hud-rwr-text');
    this.rwrSubEl = this.q<HTMLElement>('.hud-rwr-sub');
    this.rwrFillEl = this.q<HTMLElement>('.hud-rwr-fill');
    this.parryTrailEl = this.q<HTMLElement>('.hud-parry-trail');
    this.parryCursorEl = this.q<HTMLElement>('.hud-parry-cursor');

    // Top-right buttons
    const tuneBtn = this.q<HTMLButtonElement>('.hud-btn-tune');
    this.audioBtn = this.q<HTMLButtonElement>('.hud-btn-audio');
    this.audioIconOn = this.q<HTMLElement>('.hud-audio-on');
    this.audioIconOff = this.q<HTMLElement>('.hud-audio-off');

    // Bottom telemetry
    this.shieldRow = this.q<HTMLElement>('.hud-shield-row');
    this.shieldFill = this.q<HTMLElement>('.hud-shield-fill');
    this.shieldStatus = this.q<HTMLElement>('.hud-shield-status');
    this.hullRow = this.q<HTMLElement>('.hud-hull-row');
    this.hullFill = this.q<HTMLElement>('.hud-hull-fill');
    this.hullValue = this.q<HTMLElement>('.hud-hull-value');
    this.dualMicroBars = this.q<HTMLElement>('.hud-dual-micro-bars');
    this.boostFill = this.q<HTMLElement>('.hud-boost-fill');
    this.mindBarRow = this.q<HTMLElement>('.hud-mind-micro-track');
    this.mindBarFill = this.q<HTMLElement>('.hud-mind-micro-fill');
    this.speedValue = this.q<HTMLElement>('.hud-speed-val');
    this.gForceEl = this.q<HTMLElement>('.hud-gforce-val');
    this.sFoilEl = this.q<HTMLElement>('.hud-sfoil-val');
    this.altStatWrap = this.q<HTMLElement>('.hud-alt-stat');
    this.altSepEl = this.q<HTMLElement>('.hud-alt-sep');
    this.altValueEl = this.q<HTMLElement>('.hud-alt-val');
    this.driftPillEl = this.q<HTMLElement>('.hud-drift-pill');

    // Touch controls (all 14 required TouchControlElements)
    this.touchElements = {
      stickZone: this.q<HTMLElement>('[data-touch="stick-zone"]'),
      stickBase: this.q<HTMLElement>('[data-touch="stick-base"]'),
      stickNub: this.q<HTMLElement>('[data-touch="stick-nub"]'),
      fireBtn: this.q<HTMLElement>('[data-touch="fire"]'),
      missileBtn: this.q<HTMLElement>('[data-touch="missile"]'),
      specialBtn: this.q<HTMLElement>('[data-touch="special"]'),
      boostBtn: this.q<HTMLElement>('[data-touch="boost"]'),
      driftBtn: this.q<HTMLElement>('[data-touch="drift"]'),
      loopBtn: this.q<HTMLElement>('[data-touch="loop"]'),
      rollBtn: this.q<HTMLElement>('[data-touch="roll"]'),
      gridBtn: this.q<HTMLElement>('[data-touch="grid"]'),
      specialLimpetBtn: this.q<HTMLElement>('[data-touch="special-limpet"]'),
      specialEmpBtn: this.q<HTMLElement>('[data-touch="special-emp"]'),
      specialBombBtn: this.q<HTMLElement>('[data-touch="special-bomb"]'),
    };

    this.weaponPillEl = this.q<HTMLElement>('.touch-weapon-pill');
    this.fireLabelEl = this.q<HTMLElement>('.touch-fire-label');
    this.driftBtnLabelEl = this.q<HTMLElement>('.touch-drift-label');
    this.missileAmmoEl = this.q<HTMLElement>('.touch-msl-ammo');
    this.missileHintEl = this.q<HTMLElement>('.touch-msl-hint');
    this.missilePaintBadgeEl = this.q<HTMLElement>('.touch-msl-paint-badge');
    this.specialLabelEl = this.q<HTMLElement>('.touch-spc-label');
    this.specialAmmoEl = this.q<HTMLElement>('.touch-spc-ammo');
    this.limpetPillCount = this.q<HTMLElement>('.pill-ammo-lmp');
    this.empPillStatus = this.q<HTMLElement>('.pill-status-emp');
    this.bombPillCount = this.q<HTMLElement>('.pill-ammo-bmb');
    this.gridBtnLabel = this.q<HTMLElement>('.touch-grid-label');
    this.gridBtnSub = this.q<HTMLElement>('.touch-grid-sub');
    this.gridBtnFill = this.q<HTMLElement>('.touch-grid-fill');

    // Debrief elements
    this.debriefCard = this.q<HTMLElement>('.hud-debrief-card');
    this.debriefBadge = this.q<HTMLElement>('.hud-debrief-badge');
    this.debriefTitle = this.q<HTMLElement>('.hud-debrief-title');
    this.debriefSub = this.q<HTMLElement>('.hud-debrief-sub');
    this.debriefKills = this.q<HTMLElement>('[data-stat="kills"]');
    this.debriefTime = this.q<HTMLElement>('[data-stat="time"]');
    this.debriefCruiserLabel = this.q<HTMLElement>('[data-stat-label="cruiser"]');
    this.debriefCruiser = this.q<HTMLElement>('[data-stat="cruiser"]');
    this.debriefScore = this.q<HTMLElement>('[data-stat="score"]');
    this.debriefNextBtn = this.q<HTMLButtonElement>('[data-action="next-wave"]');
    this.debriefRestartBtn = this.q<HTMLButtonElement>('[data-action="restart"]');
    this.debriefAltBtn = this.q<HTMLButtonElement>('[data-action="debrief-sandbox"]');

    // Fullscreen, PWA install & version/update elements
    this.fullscreenBtn = this.q<HTMLButtonElement>('.hud-btn-fullscreen');
    this.pwaInstallBtn = this.q<HTMLButtonElement>('[data-action="install-pwa"]');
    this.pwaGuideModal = this.q<HTMLElement>('.hud-pwa-modal');
    this.versionTagEl = this.q<HTMLElement>('.hud-version-tag');
    this.pwaRefreshBtn = this.q<HTMLButtonElement>('[data-action="refresh-app"]');

    // Title arena selector
    const arenas: ArenaBiome[] = ['orbital', 'planetary'];
    for (let i = 0; i < arenas.length; i++) {
      const arena = arenas[i];
      const btn = this.q<HTMLButtonElement>(`[data-title-arena="${arena}"]`);
      this.arenaBtns.set(arena, btn);
      btn.addEventListener('click', () => {
        this.setSelectedArena(arena);
        this.callbacks.onSelectArena?.(arena);
      });
    }

    // Wire UI actions
    this.q<HTMLButtonElement>('[data-action="start-duel"]').addEventListener('click', () => {
      this.callbacks.onStartMission('duel', this.selectedArena);
    });
    this.q<HTMLButtonElement>('[data-action="start-mission1"]').addEventListener('click', () => {
      this.callbacks.onStartMission('mission1', this.selectedArena);
    });
    this.q<HTMLButtonElement>('[data-action="start-sandbox"]').addEventListener('click', () => {
      this.callbacks.onStartMission('sandbox', this.selectedArena);
    });
    this.debriefAltBtn.addEventListener('click', () => {
      const targetMode: GameMode = this.lastDebriefMode === 'duel' ? 'mission1' : 'sandbox';
      this.callbacks.onStartMission(targetMode, this.selectedArena);
    });
    this.debriefNextBtn.addEventListener('click', () => {
      this.callbacks.onNextWave();
    });
    this.debriefRestartBtn.addEventListener('click', () => {
      this.callbacks.onRestart();
    });
    this.q<HTMLButtonElement>('[data-action="return-title"]').addEventListener('click', () => {
      this.callbacks.onReturnToTitle?.();
    });
    tuneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleTuning();
    });
    this.audioBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleAudio();
    });
    this.fullscreenBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleFullscreen?.();
    });
    this.pwaInstallBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.callbacks.onInstallPWA) return;
      void this.callbacks.onInstallPWA().then((result) => {
        if (result === 'ios-guide') {
          this.pwaGuideModal.classList.add('is-visible');
        }
      });
    });
    this.pwaRefreshBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.callbacks.onRefreshApp) return;
      this.pwaRefreshBtn.disabled = true;
      this.pwaRefreshBtn.classList.add('is-spinning');
      void this.callbacks.onRefreshApp();
    });
    this.q<HTMLButtonElement>('[data-action="close-pwa-guide"]').addEventListener('click', () => {
      this.pwaGuideModal.classList.remove('is-visible');
    });
    this.pwaGuideModal.addEventListener('click', (e) => {
      if (e.target === this.pwaGuideModal) {
        this.pwaGuideModal.classList.remove('is-visible');
      }
    });
    this.q<HTMLButtonElement>('[data-action="dismiss-portrait"]').addEventListener('click', () => {
      this.portraitHint.classList.add('is-dismissed');
    });

    this.setSelectedArena('orbital');
    this.applyMechanicsVisibility();
    this.resizeCanvases();
    this.showTitle(true);
  }

  public setPWAState(state: PWAState): void {
    // Show top-right fullscreen button on browsers supporting requestFullscreen (desktop / Android)
    this.fullscreenBtn.style.display = state.canFullscreen ? '' : 'none';
    this.fullscreenBtn.classList.toggle('is-active', state.isFullscreen);
    this.fullscreenBtn.title = state.isFullscreen ? 'Exit Fullscreen' : 'Fullscreen';

    // Show Title Screen "INSTALL FULLSCREEN APP" pill when not yet running as an installed PWA
    const showInstallPill = !state.isStandalone && (state.isIOS || state.canInstallPrompt);
    this.pwaInstallBtn.style.display = showInstallPill ? '' : 'none';
    const labelSpan = this.pwaInstallBtn.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = state.isIOS ? 'FULLSCREEN APP' : 'INSTALL APP';
    }

    // Update live build version readout & 1-tap Refresh / Update button
    this.versionTagEl.textContent = state.build.label;
    this.pwaRefreshBtn.classList.toggle('is-update-ready', state.updateAvailable);
    this.pwaRefreshBtn.classList.toggle('is-spinning', state.checkingUpdate);
    const refreshLabel = this.pwaRefreshBtn.querySelector('.hud-refresh-label');
    if (refreshLabel) {
      refreshLabel.textContent = state.updateAvailable
        ? `UPDATE${state.remoteLabel ? ` · ${state.remoteLabel.split(' ')[0]}` : ''}`
        : 'REFRESH';
    }
  }

  public getTouchElements(): TouchControlElements {
    return this.touchElements;
  }

  public setMechanics(mechanics: MechanicsToggles): void {
    this.mechanics = { ...mechanics };
    this.applyMechanicsVisibility();
  }

  private applyMechanicsVisibility(): void {
    const m = this.mechanics;
    this.weaponPillEl.classList.toggle('is-hidden', !m.fpsSpecials);
    this.touchElements.specialBtn.classList.toggle('is-hidden', !m.fpsSpecials);

    this.touchElements.gridBtn.classList.toggle('is-hidden', !m.gridTime);
    this.mindBarRow.classList.toggle('is-hidden', !m.gridTime);
    this.dualMicroBars.classList.toggle('is-single', !m.gridTime);

    this.driftBtnLabelEl.textContent = m.driftFlip ? 'DRF' : 'BRK';
    if (!m.driftFlip) {
      this.touchElements.driftBtn.classList.remove('is-drifting');
      this.driftPillEl.classList.remove('is-visible');
    }
    if (!m.perfectDeflect) {
      this.touchElements.rollBtn.classList.remove('is-threat-alert');
    }
  }

  public showTitle(show: boolean): void {
    this.titleExplicitlyVisible = show;
    this.titleOverlay.classList.toggle('is-visible', show);
    if (show) {
      this.debriefOverlay.classList.remove('is-visible');
      this.activeLayer.classList.remove('is-flight-active');
    } else {
      this.activeLayer.classList.add('is-flight-active');
    }
  }

  public setAudioMuted(muted: boolean): void {
    this.audioBtn.classList.toggle('is-muted', muted);
    this.audioBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    this.audioBtn.title = muted ? 'Unmute Audio' : 'Mute Audio';
    this.audioIconOn.style.display = muted ? 'none' : 'block';
    this.audioIconOff.style.display = muted ? 'block' : 'none';
  }

  public setSelectedArena(arena: ArenaBiome): void {
    this.selectedArena = arena;
    this.arenaBtns.forEach((btn, key) => {
      const active = key === arena;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  public update(
    player: PlayerState,
    mission: MissionState,
    enemies: EnemySnapshot[],
    pickups: PickupSnapshot[],
    threats: IncomingThreat[],
    missiles: MissileSnapshot[],
    camera: THREE.PerspectiveCamera,
    aimLeadWorld: THREE.Vector3 | null,
    input: ControlInput,
  ): void {
    const dt = 0.0167;
    this.animClock += dt;
    if (this.lockSnapFlashTimer > 0) {
      this.lockSnapFlashTimer = Math.max(0, this.lockSnapFlashTimer - dt);
    }
    if (this.missileLaunchFlashTimer > 0) {
      this.missileLaunchFlashTimer = Math.max(0, this.missileLaunchFlashTimer - dt);
    }
    if (this.crosshairShieldShatterTimer > 0) {
      this.crosshairShieldShatterTimer = Math.max(0, this.crosshairShieldShatterTimer - dt);
    }

    this.resizeCanvases();

    // Sync selected arena if switched externally (e.g. from Tuning Lab)
    if (mission.arena !== this.lastArena) {
      this.lastArena = mission.arena;
      this.setSelectedArena(mission.arena);
      this.oobTextEl.textContent =
        mission.arena === 'planetary'
          ? 'BOUNDARY WARNING — RETURN TO CANYON ZONE'
          : 'BOUNDARY WARNING — RETURN TO ORBITAL PERIMETER';
      const isPlanetary = mission.arena === 'planetary';
      this.altStatWrap.style.display = isPlanetary ? 'inline' : 'none';
      this.altSepEl.style.display = isPlanetary ? 'inline' : 'none';
    }

    // Track peak durations for smooth shrinking arcs
    if (player.overchargeTimer > 0.01) {
      if (player.overchargeTimer > this.maxOverchargeSeen) {
        this.maxOverchargeSeen = player.overchargeTimer;
      }
    } else {
      this.maxOverchargeSeen = 4.5;
    }

    if (player.gridTimeActive && player.gridTimeRemaining > 0.01) {
      if (player.gridTimeRemaining > this.maxGridTimeSeen) {
        this.maxGridTimeSeen = player.gridTimeRemaining;
      }
    } else {
      this.maxGridTimeSeen = 4.5;
    }

    if (player.calloutTimer > 0.01 && player.calloutText.length > 0) {
      if (player.calloutText !== this.lastCalloutText || player.calloutTimer > this.maxCalloutSeen) {
        this.lastCalloutText = player.calloutText;
        this.maxCalloutSeen = Math.max(0.8, player.calloutTimer);
      }
    } else {
      this.lastCalloutText = '';
    }

    // Smooth expansion for Swarm Paint sensor ring
    const targetPaint = player.isPaintingMissiles ? 1 : 0;
    this.paintRingSmooth += (targetPaint - this.paintRingSmooth) * 0.24;
    if (this.paintRingSmooth < 0.01) this.paintRingSmooth = 0;

    // Sync phase visibility
    if (mission.phase !== this.lastPhase) {
      this.lastPhase = mission.phase;
      this.applyPhaseState(mission);
    }

    // Always keep title visibility consistent if mission is active
    const isFlight = mission.phase === 'active' && !this.titleExplicitlyVisible;

    if (!isFlight) {
      this.prevPrimaryLocked = false;
      this.prevPrimaryLockTargetId = null;
      this.prevTotalPaintCount = 0;
      this.lockSnapFlashTimer = 0;
      this.lockSnapTargetId = null;
      this.prevEnemyShields.clear();
      this.enemyShieldShatterTimers.clear();
      this.crosshairShieldShatterTimer = 0;
      this.updateVignette(player, mission, false);
      if (this.lastRwrMode !== 'none') {
        this.lastRwrMode = 'none';
        this.lastRwrText = '';
        this.lastRwrSub = '';
        this.lastParryCursorPct = -1;
        this.rwrWarningEl.classList.remove(
          'is-visible',
          'is-tracking',
          'is-parry-active',
          'is-missile',
          'is-evade-good',
          'is-evade-perfect',
          'is-evade-now',
          'is-feedback-perfect',
          'is-feedback-good',
          'is-feedback-early',
        );
      }
      this.touchElements.rollBtn.classList.remove('is-evade-now', 'is-evade-good', 'is-evade-perfect');
      this.touchElements.loopBtn.classList.remove('is-evade-now', 'is-evade-good', 'is-evade-perfect');
      this.touchElements.fireBtn.classList.remove('is-overcharged');
      this.overlayCtx.clearRect(0, 0, this.overlayW, this.overlayH);
      return;
    }

    // Detect per-enemy shield-shatter transition (prevShield > 0 -> shield <= 0) for instant HUD burst
    this.enemyShieldShatterTimers.forEach((remaining, id) => {
      const next = remaining - dt;
      if (next <= 0) {
        this.enemyShieldShatterTimers.delete(id);
      } else {
        this.enemyShieldShatterTimers.set(id, next);
      }
    });
    const seenEnemyIds = new Set<string>();
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      seenEnemyIds.add(e.id);
      const prevShield = this.prevEnemyShields.get(e.id);
      if (prevShield !== undefined && prevShield > 0 && e.shield <= 0 && e.maxShield > 0) {
        this.enemyShieldShatterTimers.set(e.id, 0.55);
        this.crosshairShieldShatterTimer = 0.55;
      }
      this.prevEnemyShields.set(e.id, e.shield);
    }
    this.prevEnemyShields.forEach((_val, id) => {
      if (!seenEnemyIds.has(id)) {
        this.prevEnemyShields.delete(id);
        this.enemyShieldShatterTimers.delete(id);
      }
    });

    // Update vignette flashes (including Grid-Time chromatic edge, shield shatter pulse & low-altitude amber)
    this.updateVignette(player, mission, true);

    // Trigger dramatic lock-on snap flash the exact instant full lock is acquired or paint count rises
    const primaryLocked = player.lockTargetId !== null && player.lockProgress >= 1;
    const totalPaintCount = player.paintedTargetIds.length;
    if (
      primaryLocked &&
      (!this.prevPrimaryLocked || player.lockTargetId !== this.prevPrimaryLockTargetId)
    ) {
      this.lockSnapFlashTimer = 0.42;
      this.lockSnapTargetId = player.lockTargetId;
    } else if (totalPaintCount > this.prevTotalPaintCount) {
      this.lockSnapFlashTimer = 0.42;
      this.lockSnapTargetId =
        player.paintedTargetIds[totalPaintCount - 1] ?? player.lockTargetId;
    }
    this.prevPrimaryLocked = primaryLocked;
    this.prevPrimaryLockTargetId = player.lockTargetId;
    this.prevTotalPaintCount = totalPaintCount;

    // Update DOM telemetry, alerts & touch controls
    this.updateMissionStrip(mission, enemies);
    this.updateCommsAndWarnings(player, mission);
    this.updateBottomTelemetry(player, mission);
    this.updateTouchButtonStates(player, missiles, input);

    // Draw 3D radar & screen-space avionics
    this.drawRadar(player, mission, enemies, pickups, threats);
    this.drawOverlayAvionics(player, mission, enemies, pickups, threats, missiles, camera, aimLeadWorld, input);
  }

  private q<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) {
      throw new Error(`TacticalHUD missing expected element: ${selector}`);
    }
    return el;
  }

  private applyPhaseState(mission: MissionState): void {
    if (mission.phase === 'title') {
      this.titleExplicitlyVisible = true;
      this.titleOverlay.classList.add('is-visible');
      this.debriefOverlay.classList.remove('is-visible');
      this.activeLayer.classList.remove('is-flight-active');
    } else if (mission.phase === 'active') {
      this.titleExplicitlyVisible = false;
      this.titleOverlay.classList.remove('is-visible');
      this.debriefOverlay.classList.remove('is-visible');
      this.activeLayer.classList.add('is-flight-active');
    } else {
      // victory or defeat
      this.titleExplicitlyVisible = false;
      this.titleOverlay.classList.remove('is-visible');
      this.activeLayer.classList.remove('is-flight-active');
      this.populateDebrief(mission);
      this.debriefOverlay.classList.add('is-visible');
    }
  }

  private populateDebrief(mission: MissionState): void {
    const isVictory = mission.phase === 'victory';
    const isDuel = mission.mode === 'duel';
    this.lastDebriefMode = mission.mode;
    this.debriefCard.classList.toggle('is-victory', isVictory);
    this.debriefCard.classList.toggle('is-defeat', !isVictory);

    const cruiserPct =
      mission.cruiserMaxHull > 0
        ? Math.max(0, Math.round((mission.cruiserHull / mission.cruiserMaxHull) * 100))
        : 0;

    const sectorLabel = mission.arena === 'planetary' ? 'CANYON PERIMETER' : 'ORBITAL PERIMETER';

    if (isDuel) {
      if (isVictory) {
        this.debriefBadge.textContent = `DUEL W${mission.waveNumber} CLEARED // ${sectorLabel}`;
        this.debriefTitle.textContent = 'ACE RIVAL NEUTRALIZED';
        this.debriefSub.textContent =
          'Hostile Ace eliminated in 1-on-1 combat — crisp missile guidance, if the Mind does say so.';
        this.debriefNextBtn.textContent = 'NEXT ACE RIVAL';
        this.debriefNextBtn.style.display = 'inline-flex';
        this.debriefRestartBtn.textContent = 'REMATCH';
        this.debriefRestartBtn.classList.remove('hud-btn-primary');
        this.debriefRestartBtn.classList.add('hud-btn-secondary');
      } else {
        this.debriefBadge.textContent = `DUEL W${mission.waveNumber} LOST // MIND LINK SEVERED`;
        this.debriefTitle.textContent = 'DEFEATED BY ACE RIVAL';
        this.debriefSub.textContent =
          'F-9X Subtlety Optional airframe lost in 1v1 combat. Re-deploying backup flight-core for rematch.';
        this.debriefNextBtn.style.display = 'none';
        this.debriefRestartBtn.textContent = 'REMATCH';
        this.debriefRestartBtn.classList.remove('hud-btn-secondary');
        this.debriefRestartBtn.classList.add('hud-btn-primary');
      }
      this.debriefAltBtn.textContent = 'MISSION 1';
      this.debriefCruiserLabel.textContent = 'DUEL WAVE';
      this.debriefCruiser.textContent = `W${mission.waveNumber}`;
    } else {
      if (isVictory) {
        this.debriefBadge.textContent = `WAVE ${mission.waveNumber} CLEARED // ${sectorLabel} SECURE`;
        this.debriefTitle.textContent = 'INTERCEPT COMPLETE';
        this.debriefSub.textContent =
          'CVN-77 Reasonable Force intact. All hostile interceptors neutralized — rather tidily, if I do say so.';
        this.debriefNextBtn.textContent = 'NEXT WAVE';
        this.debriefNextBtn.style.display = 'inline-flex';
        this.debriefRestartBtn.textContent = 'REPLAY MISSION';
        this.debriefRestartBtn.classList.remove('hud-btn-primary');
        this.debriefRestartBtn.classList.add('hud-btn-secondary');
      } else {
        const cruiserLost = mission.cruiserHull <= 0;
        this.debriefBadge.textContent = cruiserLost
          ? 'CRITICAL LOSS // CVN-77 REASONABLE FORCE LOST'
          : 'AIRFRAME LOST // F-9X SUBTLETY OPTIONAL DOWN';
        this.debriefTitle.textContent = 'MISSION FAILED';
        this.debriefSub.textContent = cruiserLost
          ? 'CVN-77 Reasonable Force suffered catastrophic hull breach. Regroup and launch intercept.'
          : 'F-9X Subtlety Optional airframe lost in combat. Re-deploying backup flight-core.';
        this.debriefNextBtn.style.display = 'none';
        this.debriefRestartBtn.textContent = 'REPLAY MISSION';
        this.debriefRestartBtn.classList.remove('hud-btn-secondary');
        this.debriefRestartBtn.classList.add('hud-btn-primary');
      }
      this.debriefAltBtn.textContent = 'FLIGHT SANDBOX';
      this.debriefCruiserLabel.textContent = 'CARRIER HULL';
      this.debriefCruiser.textContent = `${cruiserPct}%`;
    }

    this.debriefKills.textContent = String(mission.kills);
    this.debriefTime.textContent = formatTime(mission.elapsedSeconds);
    this.debriefScore.textContent = mission.score.toLocaleString('en-US');
  }

  private updateVignette(player: PlayerState, mission: MissionState, isFlight: boolean): void {
    if (!isFlight) {
      this.gStrainSmooth = 0;
      this.gVignetteEl.style.opacity = '0';
      this.vignetteEl.style.setProperty('--shield-flash', '0');
      this.vignetteEl.style.setProperty('--damage-flash', '0');
      this.vignetteEl.style.setProperty('--repair-flash', '0');
      this.vignetteEl.style.setProperty('--g-stress', '0');
      this.vignetteEl.style.setProperty('--oob-pulse', '0');
      this.vignetteEl.style.setProperty('--grid-time', '0');
      this.vignetteEl.style.setProperty('--shatter-flash', '0');
      this.vignetteEl.classList.remove('is-grid-time', 'is-shield-shatter');
      return;
    }

    const gStrainTarget = clamp((player.gForce - 4.0) / 4.5, 0, 1);
    this.gStrainSmooth += (gStrainTarget - this.gStrainSmooth) * 0.18;
    if (this.gStrainSmooth < 0.002) this.gStrainSmooth = 0;
    this.gVignetteEl.style.opacity = (this.gStrainSmooth * 0.44).toFixed(3);

    const alertActive = mission.outOfBoundsWarning || (mission.arena === 'planetary' && player.lowAltitudeWarning);
    const oobPulse = alertActive ? 0.48 + 0.36 * Math.sin(this.animClock * 10) : 0;
    const gridVal = player.gridTimeActive ? 0.78 + 0.22 * Math.sin(this.animClock * 5) : 0;
    const shatterVal = clamp(this.crosshairShieldShatterTimer / 0.55, 0, 1);

    this.vignetteEl.style.setProperty('--shield-flash', clamp(player.shieldFlash, 0, 1).toFixed(3));
    this.vignetteEl.style.setProperty('--damage-flash', clamp(player.damageFlash, 0, 1).toFixed(3));
    this.vignetteEl.style.setProperty('--repair-flash', clamp(player.repairFlash, 0, 1).toFixed(3));
    this.vignetteEl.style.setProperty('--g-stress', '0');
    this.vignetteEl.style.setProperty('--oob-pulse', oobPulse.toFixed(3));
    this.vignetteEl.style.setProperty('--grid-time', gridVal.toFixed(3));
    this.vignetteEl.style.setProperty('--shatter-flash', shatterVal.toFixed(3));
    this.vignetteEl.classList.toggle('is-grid-time', player.gridTimeActive);
    this.vignetteEl.classList.toggle('is-shield-shatter', shatterVal > 0.04);
  }

  private updateMissionStrip(mission: MissionState, enemies: EnemySnapshot[]): void {
    if (mission.mode !== this.lastMode) {
      this.lastMode = mission.mode;
      const isDuel = mission.mode === 'duel';
      const isSandbox = mission.mode === 'sandbox';
      const isMission1 = mission.mode === 'mission1';
      this.missionStrip.classList.toggle('is-duel', isDuel);
      this.cruiserBlock.style.display = isMission1 ? 'flex' : 'none';
      this.hostilesBlock.style.display = isMission1 ? 'flex' : 'none';
      this.bossBlock.style.display = isDuel ? 'flex' : 'none';
      this.sandboxBanner.style.display = isSandbox ? 'flex' : 'none';
    }

    this.waveBadge.textContent =
      mission.mode === 'sandbox'
        ? 'SANDBOX'
        : mission.mode === 'duel'
          ? `DUEL W${mission.waveNumber}`
          : `W${mission.waveNumber}`;
    this.scoreReadout.textContent = mission.score.toLocaleString('en-US').padStart(5, '0');

    if (mission.mode === 'duel') {
      const rival = enemies.find((e) => e.alive) ?? enemies[0] ?? null;
      const rawName = rival ? rival.name.trim().toUpperCase() : '';
      const displayName =
        rawName.length > 0
          ? rawName.includes('ACE')
            ? rawName
            : `${rawName} // ACE`
          : 'ACE-1 UNSOLICITED ADVICE';
      if (displayName !== this.lastBossName) {
        this.lastBossName = displayName;
        this.bossNameEl.textContent = displayName;
      }
      return;
    }

    if (mission.mode === 'mission1') {
      const ratio =
        mission.cruiserMaxHull > 0 ? clamp(mission.cruiserHull / mission.cruiserMaxHull, 0, 1) : 0;
      const pct = Math.round(ratio * 100);
      this.cruiserFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
      this.cruiserPct.textContent = `${pct}%`;
      this.cruiserBlock.classList.toggle('is-warn', ratio <= 0.5 && ratio > 0.25);
      this.cruiserBlock.classList.toggle('is-crit', ratio <= 0.25);

      if (
        mission.enemiesTotal !== this.lastEnemiesTotal ||
        mission.enemiesDestroyed !== this.lastEnemiesDestroyed
      ) {
        this.lastEnemiesTotal = mission.enemiesTotal;
        this.lastEnemiesDestroyed = mission.enemiesDestroyed;
        const remaining = Math.max(0, mission.enemiesTotal - mission.enemiesDestroyed);
        this.hostilesCount.textContent = `${remaining}/${mission.enemiesTotal}`;

        const totalPips = Math.min(mission.enemiesTotal, 10);
        let html = '';
        for (let i = 0; i < totalPips; i++) {
          const alive = i < remaining;
          html += `<span class="hud-hostile-pip${alive ? ' is-alive' : ''}"></span>`;
        }
        this.hostilesPips.innerHTML = html;
      }
    }
  }

  private updateCommsAndWarnings(player: PlayerState, mission: MissionState): void {
    const showRadio = mission.radioTimer > 0 && mission.radioMessage.length > 0;
    if (showRadio !== this.lastRadioVisible) {
      this.lastRadioVisible = showRadio;
      this.radioBanner.classList.toggle('is-visible', showRadio);
    }
    if (showRadio) {
      if (mission.radioSpeaker !== this.lastRadioSpeaker) {
        this.lastRadioSpeaker = mission.radioSpeaker;
        this.radioSpeakerEl.textContent = mission.radioSpeaker || 'SHIP MIND';
      }
      if (mission.radioMessage !== this.lastRadioText) {
        this.lastRadioText = mission.radioMessage;
        this.radioMsgEl.textContent = mission.radioMessage;
      }
    }

    if (mission.outOfBoundsWarning !== this.lastOobVisible) {
      this.lastOobVisible = mission.outOfBoundsWarning;
      this.oobWarningEl.classList.toggle('is-visible', mission.outOfBoundsWarning);
    }

    const showLowAlt = mission.arena === 'planetary' && player.lowAltitudeWarning;
    if (showLowAlt !== this.lastLowAltVisible) {
      this.lastLowAltVisible = showLowAlt;
      this.lowAltWarningEl.classList.toggle('is-visible', showLowAlt);
    }

    // Expedition 33 Parry + Gears Active Reload RWR Timing Gauge
    const activeMissile = player.incomingMissileDist > 0;
    const missileZone: 'none' | 'approach' | 'good' | 'perfect' = activeMissile
      ? player.incomingMissileZone !== 'none'
        ? player.incomingMissileZone
        : player.incomingMissileEvadeNow
          ? 'perfect'
          : 'approach'
      : 'none';
    const anotherMissileUrgent =
      activeMissile && (missileZone === 'good' || missileZone === 'perfect');
    const showFeedbackStamp =
      player.parryFeedbackTimer > 0 &&
      player.parryFeedback !== 'none' &&
      !anotherMissileUrgent;

    let rwrMode:
      | 'none'
      | 'tracking'
      | 'missile-approach'
      | 'missile-good'
      | 'missile-perfect'
      | 'feedback-perfect'
      | 'feedback-good'
      | 'feedback-early' = 'none';
    let rwrText = '';
    let rwrSub = '';
    let parryPos = -1;

    if (showFeedbackStamp) {
      parryPos = clamp(player.parryFeedbackPos, 0, 1);
      if (player.parryFeedback === 'perfect') {
        rwrMode = 'feedback-perfect';
        rwrText = '★ PERFECT PARRY · MISSILE COUNTERED! ★';
        rwrSub = '+50 BOOST · 4.5s OVERCHARGE · SHIELD SURGE';
      } else if (player.parryFeedback === 'good') {
        rwrMode = 'feedback-good';
        rwrText = '✓ MISSILE EVADED · FLARE BREAK';
        rwrSub = '+20 BOOST · MISSILE SPOOFED';
      } else {
        rwrMode = 'feedback-early';
        rwrText = '✕ TOO EARLY · MISSILE RE-LOCKING';
        rwrSub = 'WAIT FOR CYAN / GOLD ZONE';
      }
    } else if (activeMissile) {
      const distM = Math.max(0, Math.round(player.incomingMissileDist));
      parryPos = clamp(player.incomingMissileProgress, 0, 1);
      if (missileZone === 'perfect') {
        rwrMode = 'missile-perfect';
        rwrText = '✦ PARRY NOW! · ROLL / LOOP ✦';
        rwrSub = 'OVERCHARGE';
      } else if (missileZone === 'good') {
        rwrMode = 'missile-good';
        rwrText = '⚡ TAP ROLL / LOOP · GOOD ⚡';
        rwrSub = `${distM}m`;
      } else {
        rwrMode = 'missile-approach';
        rwrText = `MISSILE INBOUND · ${distM}m`;
        rwrSub = 'WAIT FOR ZONE';
      }
    } else if (player.enemyLockProgress > 0.12) {
      rwrMode = 'tracking';
      rwrText = '⚠ RADAR LOCK · PREPARE EVADE';
      rwrSub = 'ROLL / LOOP';
    }

    if (rwrMode !== this.lastRwrMode) {
      this.lastRwrMode = rwrMode;
      const showParryGauge =
        rwrMode === 'missile-approach' ||
        rwrMode === 'missile-good' ||
        rwrMode === 'missile-perfect' ||
        rwrMode === 'feedback-perfect' ||
        rwrMode === 'feedback-good' ||
        rwrMode === 'feedback-early';
      this.rwrWarningEl.classList.toggle('is-visible', rwrMode !== 'none');
      this.rwrWarningEl.classList.toggle('is-tracking', rwrMode === 'tracking');
      this.rwrWarningEl.classList.toggle('is-parry-active', showParryGauge);
      this.rwrWarningEl.classList.toggle('is-missile', rwrMode === 'missile-approach');
      this.rwrWarningEl.classList.toggle('is-evade-good', rwrMode === 'missile-good');
      this.rwrWarningEl.classList.toggle('is-evade-perfect', rwrMode === 'missile-perfect');
      this.rwrWarningEl.classList.toggle('is-evade-now', rwrMode === 'missile-perfect');
      this.rwrWarningEl.classList.toggle('is-feedback-perfect', rwrMode === 'feedback-perfect');
      this.rwrWarningEl.classList.toggle('is-feedback-good', rwrMode === 'feedback-good');
      this.rwrWarningEl.classList.toggle('is-feedback-early', rwrMode === 'feedback-early');
      if (rwrMode === 'none') {
        this.lastParryCursorPct = -1;
      }
    }

    if (rwrMode !== 'none') {
      if (rwrText !== this.lastRwrText) {
        this.lastRwrText = rwrText;
        this.rwrTextEl.textContent = rwrText;
      }
      if (rwrSub !== this.lastRwrSub) {
        this.lastRwrSub = rwrSub;
        this.rwrSubEl.textContent = rwrSub;
      }
    }

    if (rwrMode === 'tracking') {
      const lockFill = clamp(player.enemyLockProgress, 0, 1);
      this.rwrFillEl.style.transform = `scaleX(${lockFill.toFixed(3)})`;
    } else if (parryPos >= 0) {
      const pct = parryPos * 100;
      if (Math.abs(pct - this.lastParryCursorPct) > 0.05) {
        this.lastParryCursorPct = pct;
        this.parryCursorEl.style.transform = `translateX(${pct.toFixed(2)}%)`;
        this.parryTrailEl.style.transform = `scaleX(${parryPos.toFixed(4)})`;
      }
    }
  }

  private updateBottomTelemetry(player: PlayerState, mission: MissionState): void {
    const shieldRatio = player.maxShield > 0 ? clamp(player.shield / player.maxShield, 0, 1) : 0;
    const hullRatio = player.maxHull > 0 ? clamp(player.hull / player.maxHull, 0, 1) : 0;
    const boostRatio = clamp(player.boostEnergy / 100, 0, 1);
    const mindRatio = player.gridTimeActive
      ? clamp(player.gridTimeRemaining / Math.max(0.5, this.maxGridTimeSeen), 0, 1)
      : clamp(player.mindSync / 100, 0, 1);

    this.shieldFill.style.transform = `scaleX(${shieldRatio.toFixed(3)})`;
    this.shieldRow.classList.toggle('is-recharging', player.shieldRecharging);
    this.shieldRow.classList.toggle('is-hit', player.shieldFlash > 0.12);
    this.shieldRow.classList.toggle('is-depleted', shieldRatio <= 0.01);

    if (player.shieldRecharging) {
      this.shieldStatus.textContent = 'RECHARGING';
    } else if (shieldRatio <= 0.01) {
      this.shieldStatus.textContent = 'DEPLETED';
    } else {
      this.shieldStatus.textContent = `${Math.round(shieldRatio * 100)}%`;
    }

    this.hullFill.style.transform = `scaleX(${hullRatio.toFixed(3)})`;
    this.hullValue.textContent = `${Math.round(hullRatio * 100)}%`;
    this.hullRow.classList.toggle('is-warn', hullRatio <= 0.6 && hullRatio > 0.35);
    this.hullRow.classList.toggle('is-crit', hullRatio <= 0.35);

    this.boostFill.style.transform = `scaleX(${boostRatio.toFixed(3)})`;

    this.mindBarFill.style.transform = `scaleX(${mindRatio.toFixed(3)})`;
    this.mindBarRow.classList.toggle('is-ready', !player.gridTimeActive && player.mindSync >= 40);
    this.mindBarRow.classList.toggle('is-active', player.gridTimeActive);

    const speedNum = Math.round(player.speed);
    this.speedValue.textContent = String(speedNum).padStart(3, '0');

    const gVal = Math.max(0, player.gForce);
    this.gForceEl.textContent = `${gVal.toFixed(1)}G`;
    this.gForceEl.classList.toggle('is-warn', gVal >= 3.2 && gVal < 5.5);
    this.gForceEl.classList.toggle('is-crit', gVal >= 5.5);

    if (mission.arena === 'planetary') {
      const altM = Math.max(0, Math.round(player.altitude));
      this.altValueEl.textContent = `${String(altM).padStart(3, '0')}m`;
      this.altStatWrap.classList.toggle('is-warn', player.lowAltitudeWarning);
    }

    this.sFoilEl.textContent = player.sFoilOpen > 0.5 ? 'X-ATK' : 'CRUISE';
    this.sFoilEl.classList.toggle('is-attack', player.sFoilOpen > 0.5);

    this.driftPillEl.classList.toggle('is-visible', this.mechanics.driftFlip && player.drifting);
  }

  private updateTouchButtonStates(
    player: PlayerState,
    missiles: MissileSnapshot[],
    input: ControlInput,
  ): void {
    const empReady = player.empCooldown <= 0.05;
    const empCdText = empReady ? 'RDY' : `${Math.ceil(player.empCooldown)}s`;

    // Update special selector pill & SPC button only when values change
    if (
      this.mechanics.fpsSpecials &&
      (player.activeSpecial !== this.lastSpecial ||
        player.limpetAmmo !== this.lastLimpetAmmo ||
        player.bombAmmo !== this.lastBombAmmo ||
        empCdText !== this.lastEmpCdText)
    ) {
      this.lastSpecial = player.activeSpecial;
      this.lastLimpetAmmo = player.limpetAmmo;
      this.lastBombAmmo = player.bombAmmo;
      this.lastEmpCdText = empCdText;

      this.touchElements.specialLimpetBtn.classList.toggle('is-active', player.activeSpecial === 'limpet');
      this.touchElements.specialEmpBtn.classList.toggle('is-active', player.activeSpecial === 'emp');
      this.touchElements.specialBombBtn.classList.toggle('is-active', player.activeSpecial === 'bomb');
      this.touchElements.specialEmpBtn.classList.toggle('is-ready', empReady);

      this.limpetPillCount.textContent = String(player.limpetAmmo);
      this.empPillStatus.textContent = empCdText;
      this.bombPillCount.textContent = String(player.bombAmmo);

      if (player.activeSpecial === 'limpet') {
        this.specialLabelEl.textContent = 'LMP';
        this.specialAmmoEl.textContent = String(player.limpetAmmo);
        this.touchElements.specialBtn.classList.toggle('is-cooldown', player.limpetAmmo <= 0);
      } else if (player.activeSpecial === 'emp') {
        this.specialLabelEl.textContent = 'EMP';
        this.specialAmmoEl.textContent = empCdText;
        this.touchElements.specialBtn.classList.toggle('is-cooldown', !empReady);
      } else {
        this.specialLabelEl.textContent = 'BMB';
        this.specialAmmoEl.textContent = String(player.bombAmmo);
        this.touchElements.specialBtn.classList.toggle('is-cooldown', player.bombAmmo <= 0);
      }
    }

    // Swarm Missile button (with bright fiery amber flash while launching / in flight)
    const ammoDropped = this.lastMissileAmmo >= 0 && player.missileAmmo < this.lastMissileAmmo;
    if (player.missileAmmo !== this.lastMissileAmmo) {
      this.lastMissileAmmo = player.missileAmmo;
      this.missileAmmoEl.textContent = String(player.missileAmmo);
    }

    if (input.missileJustReleased || ammoDropped || missiles.length > this.lastMissileCount) {
      this.missileLaunchFlashTimer = 0.45;
    }
    this.lastMissileCount = missiles.length;

    const paintCount = player.paintedTargetIds.length;
    const isReloading = player.missileCooldown > 0.05;
    const isPainting = !isReloading && (player.isPaintingMissiles || input.holdMissile);
    const isReadyLock =
      player.lockTargetId !== null &&
      player.lockProgress >= 1 &&
      player.missileCooldown <= 0.05 &&
      player.missileAmmo > 0;
    const missilesInFlight = missiles.length > 0 || this.missileLaunchFlashTimer > 0;
    this.touchElements.missileBtn.classList.toggle('is-painting', isPainting);
    this.touchElements.missileBtn.classList.toggle('is-locked', paintCount > 0);
    this.touchElements.missileBtn.classList.toggle('is-ready-lock', isReadyLock);
    this.touchElements.missileBtn.classList.toggle('is-in-flight', missilesInFlight);
    this.touchElements.missileBtn.classList.toggle('is-empty', player.missileAmmo <= 0 || isReloading);

    if (isReloading) {
      this.missilePaintBadgeEl.classList.remove('is-visible');
      this.missileHintEl.textContent = `${player.missileCooldown.toFixed(1)}s`;
    } else if (paintCount > 0) {
      this.missilePaintBadgeEl.textContent = `×${paintCount}`;
      this.missilePaintBadgeEl.classList.add('is-visible');
      this.missileHintEl.textContent = 'REL';
    } else if (isReadyLock) {
      this.missilePaintBadgeEl.classList.remove('is-visible');
      this.missileHintEl.textContent = 'FOX 2';
    } else {
      this.missilePaintBadgeEl.classList.remove('is-visible');
      this.missileHintEl.textContent = isPainting ? 'SCAN' : missilesInFlight ? 'LIVE' : 'HOLD';
    }

    // Primary FIRE button (Active Vent + Overcharge + Parry Overcharge + Overheat states)
    const ventEnabled = this.mechanics.activeVent;
    const isOvercharge = ventEnabled && player.overchargeTimer > 0.01;
    const isVentWindow = ventEnabled && player.ventWindowActive && !isOvercharge;
    const isOvercharged = player.overchargeTimer > 0.01;
    this.touchElements.fireBtn.classList.toggle('is-pressed', input.firePrimary);
    this.touchElements.fireBtn.classList.toggle(
      'is-overheat',
      ventEnabled && player.laserOverheated && !isVentWindow,
    );
    this.touchElements.fireBtn.classList.toggle('is-vent-window', isVentWindow);
    this.touchElements.fireBtn.classList.toggle('is-overcharge', isOvercharge);
    this.touchElements.fireBtn.classList.toggle('is-overcharged', isOvercharged);
    this.fireLabelEl.textContent = isOvercharged ? 'OVRG' : isVentWindow ? 'VENT' : 'FIRE';

    // Special / Boost / Drift / Loop / Roll buttons
    this.touchElements.specialBtn.classList.toggle('is-pressed', input.fireSpecial);
    this.touchElements.boostBtn.classList.toggle('is-pressed', input.boost);
    this.touchElements.driftBtn.classList.toggle('is-pressed', input.drift || input.brake);
    this.touchElements.driftBtn.classList.toggle('is-drifting', this.mechanics.driftFlip && player.drifting);
    this.touchElements.loopBtn.classList.toggle('is-pressed', player.activeManeuver === 'loop');
    this.touchElements.rollBtn.classList.toggle(
      'is-pressed',
      player.activeManeuver === 'roll_left' || player.activeManeuver === 'roll_right',
    );
    this.touchElements.rollBtn.classList.toggle(
      'is-threat-alert',
      this.mechanics.perfectDeflect && player.threatIncoming,
    );
    const activeMissileZone =
      player.incomingMissileDist > 0
        ? player.incomingMissileZone !== 'none'
          ? player.incomingMissileZone
          : player.incomingMissileEvadeNow
            ? 'perfect'
            : 'approach'
        : 'none';
    const isEvadeGood = activeMissileZone === 'good';
    const isEvadePerfect = activeMissileZone === 'perfect';
    this.touchElements.rollBtn.classList.toggle('is-evade-good', isEvadeGood);
    this.touchElements.loopBtn.classList.toggle('is-evade-good', isEvadeGood);
    this.touchElements.rollBtn.classList.toggle('is-evade-perfect', isEvadePerfect);
    this.touchElements.loopBtn.classList.toggle('is-evade-perfect', isEvadePerfect);
    this.touchElements.rollBtn.classList.toggle('is-evade-now', isEvadePerfect);
    this.touchElements.loopBtn.classList.toggle('is-evade-now', isEvadePerfect);

    // Mind Grid-Time button
    if (this.mechanics.gridTime) {
      const mindPct = Math.round(clamp(player.mindSync, 0, 100));
      const gridReady = !player.gridTimeActive && player.mindSync >= 40;
      const fillPct = player.gridTimeActive
        ? clamp((player.gridTimeRemaining / Math.max(0.5, this.maxGridTimeSeen)) * 100, 0, 100)
        : mindPct;

      this.gridBtnFill.style.transform = `scaleX(${(fillPct / 100).toFixed(3)})`;
      this.touchElements.gridBtn.classList.toggle('is-ready', gridReady);
      this.touchElements.gridBtn.classList.toggle('is-active', player.gridTimeActive);

      if (player.gridTimeActive) {
        this.gridBtnLabel.textContent = 'GRID-TIME';
        this.gridBtnSub.textContent = `${player.gridTimeRemaining.toFixed(1)}s`;
      } else if (gridReady) {
        this.gridBtnLabel.textContent = 'GRID READY';
        this.gridBtnSub.textContent = `${mindPct}%`;
      } else {
        this.gridBtnLabel.textContent = 'MIND';
        this.gridBtnSub.textContent = `${mindPct}%`;
      }
    }
  }

  private resizeCanvases(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (vw !== this.overlayW || vh !== this.overlayH || dpr !== this.overlayDpr) {
      this.overlayW = vw;
      this.overlayH = vh;
      this.overlayDpr = dpr;
      this.overlayCanvas.width = Math.max(1, Math.floor(vw * dpr));
      this.overlayCanvas.height = Math.max(1, Math.floor(vh * dpr));
      this.overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const radarRect = this.radarCanvas.getBoundingClientRect();
    const rSize = Math.round(radarRect.width);
    if (rSize > 0 && (rSize !== this.radarSize || dpr !== this.radarDpr)) {
      this.radarSize = rSize;
      this.radarDpr = dpr;
      this.radarCanvas.width = Math.max(1, Math.floor(rSize * dpr));
      this.radarCanvas.height = Math.max(1, Math.floor(rSize * dpr));
      this.radarCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  private drawRadar(
    player: PlayerState,
    mission: MissionState,
    enemies: EnemySnapshot[],
    pickups: PickupSnapshot[],
    threats: IncomingThreat[],
  ): void {
    const size = this.radarSize;
    if (size <= 0) return;

    const ctx = this.radarCtx;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const radius = size * 0.44;

    ctx.clearRect(0, 0, size, size);

    // Subtle smoked scope interior glow
    const bgGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius);
    bgGrad.addColorStop(0, 'rgba(20, 48, 72, 0.36)');
    bgGrad.addColorStop(1, 'rgba(4, 10, 20, 0.18)');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Forward 64-deg sensor cone
    const coneHalf = (32 * Math.PI) / 180;
    const coneGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius);
    coneGrad.addColorStop(0, 'rgba(56, 232, 255, 0.22)');
    coneGrad.addColorStop(1, 'rgba(56, 232, 255, 0.02)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, -Math.PI * 0.5 - coneHalf, -Math.PI * 0.5 + coneHalf);
    ctx.closePath();
    ctx.fill();

    // Range rings & crosshair
    ctx.strokeStyle = 'rgba(238, 246, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.52, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(56, 232, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    // Cone edge lines
    ctx.strokeStyle = 'rgba(56, 232, 255, 0.28)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(coneHalf) * radius, cy - Math.cos(coneHalf) * radius);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - Math.sin(coneHalf) * radius, cy - Math.cos(coneHalf) * radius);
    ctx.stroke();

    _qInvPlayer.copy(player.quaternion).invert();

    const plotBlip = (
      worldPos: THREE.Vector3,
      color: string,
      kind: 'enemy' | 'locked' | 'painted' | 'cruiser' | 'repair' | 'missile',
    ): void => {
      _vDelta.copy(worldPos).sub(player.position).applyQuaternion(_qInvPlayer);

      const scale = (radius - 6) / RADAR_MAX_RANGE;
      let px = _vDelta.x * scale;
      let py = _vDelta.z * scale;

      const planarDist = Math.hypot(px, py);
      const maxPlanar = radius - 6;
      if (planarDist > maxPlanar && planarDist > 0.001) {
        const s = maxPlanar / planarDist;
        px *= s;
        py *= s;
      }

      const hStalk = clamp((_vDelta.y / (RADAR_MAX_RANGE * 0.55)) * (radius * 0.34), -14, 14);
      const baseX = cx + px;
      const baseY = cy + py;
      const dotY = baseY - hStalk;

      if (Math.abs(hStalk) > 1.5) {
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(baseX, baseY);
        ctx.lineTo(baseX, dotY);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(baseX - 2, baseY);
        ctx.lineTo(baseX + 2, baseY);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      if (kind === 'cruiser') {
        ctx.strokeStyle = COLOR_CYAN;
        ctx.fillStyle = 'rgba(56, 232, 255, 0.35)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.rect(baseX - 3.5, dotY - 2, 7, 4);
        ctx.fill();
        ctx.stroke();
      } else if (kind === 'repair') {
        ctx.strokeStyle = COLOR_EMERALD;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(baseX - 2.6, dotY);
        ctx.lineTo(baseX + 2.6, dotY);
        ctx.moveTo(baseX, dotY - 2.6);
        ctx.lineTo(baseX, dotY + 2.6);
        ctx.stroke();
      } else if (kind === 'missile') {
        const pulse = Math.sin(this.animClock * 20) > 0;
        const ringR = 4.2 + ((this.animClock * 10) % 3.4);
        ctx.save();
        ctx.strokeStyle = pulse ? '#ffffff' : COLOR_CRIMSON;
        ctx.lineWidth = 1.25;
        ctx.shadowColor = COLOR_CRIMSON;
        ctx.shadowBlur = 7;
        ctx.beginPath();
        ctx.arc(baseX, dotY, ringR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = pulse ? '#ffffff' : COLOR_CRIMSON;
        ctx.beginPath();
        ctx.moveTo(baseX, dotY - 3.2);
        ctx.lineTo(baseX + 3.2, dotY);
        ctx.lineTo(baseX, dotY + 3.2);
        ctx.lineTo(baseX - 3.2, dotY);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(baseX, dotY, kind === 'enemy' ? 2.3 : 3, 0, Math.PI * 2);
        ctx.fill();

        if (kind === 'locked' || kind === 'painted') {
          const pulse = 5 + Math.sin(this.animClock * 10) * 1.2;
          ctx.strokeStyle = kind === 'painted' ? COLOR_CYAN : COLOR_AMBER;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(baseX, dotY, pulse, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    };

    if (mission.mode === 'mission1' && mission.cruiserHull > 0) {
      plotBlip(mission.cruiserPosition, COLOR_CYAN, 'cruiser');
    }

    for (let i = 0; i < pickups.length; i++) {
      plotBlip(pickups[i].position, COLOR_EMERALD, 'repair');
    }

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      if (e.paintCount > 0) {
        plotBlip(e.position, COLOR_CYAN, 'painted');
      } else {
        const isLocked = player.lockTargetId === e.id;
        plotBlip(e.position, isLocked ? COLOR_AMBER : COLOR_CRIMSON, isLocked ? 'locked' : 'enemy');
      }
    }

    for (let i = 0; i < threats.length; i++) {
      const t = threats[i];
      if (t.kind === 'missile') {
        plotBlip(t.position, COLOR_CRIMSON, 'missile');
      }
    }

    // Player center chevron
    ctx.fillStyle = COLOR_ICE;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 4.2);
    ctx.lineTo(cx + 3.2, cy + 3.2);
    ctx.lineTo(cx, cy + 1.4);
    ctx.lineTo(cx - 3.2, cy + 3.2);
    ctx.closePath();
    ctx.fill();
  }

  private drawOverlayAvionics(
    player: PlayerState,
    mission: MissionState,
    enemies: EnemySnapshot[],
    pickups: PickupSnapshot[],
    threats: IncomingThreat[],
    missiles: MissileSnapshot[],
    camera: THREE.PerspectiveCamera,
    aimLeadWorld: THREE.Vector3 | null,
    input: ControlInput,
  ): void {
    const ctx = this.overlayCtx;
    const w = this.overlayW;
    const h = this.overlayH;
    ctx.clearRect(0, 0, w, h);

    camera.getWorldPosition(_vCamPos);
    camera.getWorldDirection(_vCamFwd);
    _qInvCam.copy(camera.quaternion).invert();

    // 1. Friendly marker for GSV Reasonable Force
    if (mission.mode === 'mission1' && mission.cruiserHull > 0) {
      this.drawCruiserMarker(ctx, mission.cruiserPosition, player.position, camera, w, h);
    }

    // 2. Emerald repair pickup markers
    for (let i = 0; i < pickups.length; i++) {
      this.drawPickupMarker(ctx, pickups[i], player.position, camera, w, h);
    }

    // Center dynamic reticle position (needed for lock-on guide & convergence lines)
    const retX = w * 0.5 + input.stickX * Math.min(34, w * 0.032);
    const retY = h * 0.5 - input.stickY * Math.min(26, h * 0.042);

    // 3. Enemy target brackets, dramatic lock-on avionics, qualitative lock/hit bars & off-screen chevrons
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.alive) continue;
      const isLockTarget = player.lockTargetId === enemy.id;
      this.drawEnemyMarker(
        ctx,
        enemy,
        isLockTarget,
        isLockTarget ? player.lockProgress : 0,
        player.gridTimeActive,
        retX,
        retY,
        camera,
        w,
        h,
      );
    }

    // 4. Live in-flight player missile tracker diamonds & dashed lead lines to locked targets
    if (missiles.length > 0) {
      this.drawMissileMarkers(ctx, missiles, enemies, camera, w, h);
    }

    // 6. Swarm Paint expanding sensor ring (behind reticle brackets)
    if (this.paintRingSmooth > 0.02) {
      this.drawSwarmPaintRing(ctx, retX, retY, player, w, h);
    }

    // 7. Incoming Threat Directional Danger Arcs + 3D Chasing Enemy Missile Trackers
    if (threats.length > 0) {
      this.drawIncomingThreatArcs(ctx, retX, retY, threats);
      this.drawIncomingMissileMarkers(
        ctx,
        threats,
        camera,
        w,
        h,
        player.incomingMissileZone,
      );
    }

    // 8. Lead aim pip & predictor tether
    if (aimLeadWorld) {
      this.drawLeadPip(ctx, aimLeadWorld, retX, retY, camera, w, h, player.gridTimeActive);
    }

    // 9. Center reticle, Active Thermal Vent sweet-spot arc, Overcharge, Grid-Time arc & Callouts
    this.drawCenterReticle(ctx, retX, retY, player);
  }

  private drawMissileMarkers(
    ctx: CanvasRenderingContext2D,
    missiles: MissileSnapshot[],
    enemies: EnemySnapshot[],
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): void {
    ctx.save();
    for (let i = 0; i < missiles.length; i++) {
      const m = missiles[i];
      const mp = this.projectToScreen(m.position, camera, w, h);
      const missileVisible =
        mp.inFront && mp.x >= 10 && mp.x <= w - 10 && mp.y >= 10 && mp.y <= h - 10;
      if (!missileVisible) continue;

      // Subtle dashed lead line connecting missile to its locked enemy if both are on-screen
      if (m.targetId) {
        let targetEnemy: EnemySnapshot | null = null;
        for (let j = 0; j < enemies.length; j++) {
          if (enemies[j].id === m.targetId && enemies[j].alive) {
            targetEnemy = enemies[j];
            break;
          }
        }
        if (targetEnemy) {
          const ep = this.projectToScreen(targetEnemy.position, camera, w, h);
          const enemyVisible =
            ep.inFront && ep.x >= 10 && ep.x <= w - 10 && ep.y >= 10 && ep.y <= h - 10;
          if (enemyVisible) {
            const dx = ep.x - mp.x;
            const dy = ep.y - mp.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 18) {
              const ux = dx / dist;
              const uy = dy / dist;
              ctx.save();
              ctx.strokeStyle = 'rgba(255, 160, 44, 0.56)';
              ctx.lineWidth = 1.15;
              ctx.setLineDash([4, 4]);
              ctx.lineDashOffset = -(this.animClock * 42);
              ctx.beginPath();
              ctx.moveTo(mp.x + ux * 9, mp.y + uy * 9);
              ctx.lineTo(ep.x - ux * 14, ep.y - uy * 14);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }
        }
      }

      // Sharp glowing fiery amber-orange mini diamond
      const pulse = 1 + Math.sin(this.animClock * 22 + i * 1.7) * 0.14;
      const r = 6.2 * pulse;
      const mx = mp.x;
      const my = mp.y;

      // Dark smoked backing halo for daylight canyon contrast
      ctx.strokeStyle = 'rgba(12, 6, 2, 0.72)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(mx, my - r);
      ctx.lineTo(mx + r, my);
      ctx.lineTo(mx, my + r);
      ctx.lineTo(mx - r, my);
      ctx.closePath();
      ctx.stroke();

      // Fiery amber-orange outline & warm inner core
      ctx.strokeStyle = '#ff9d2e';
      ctx.fillStyle = 'rgba(255, 118, 20, 0.3)';
      ctx.shadowColor = '#ff7b1c';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 1.65;
      ctx.beginPath();
      ctx.moveTo(mx, my - r);
      ctx.lineTo(mx + r, my);
      ctx.lineTo(mx, my + r);
      ctx.lineTo(mx - r, my);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Hot white-gold center spark
      ctx.fillStyle = '#fff2cf';
      ctx.beginPath();
      ctx.arc(mx, my, 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      // Crisp MSL micro-tag
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const labelY = my - r - 3;
      ctx.fillStyle = 'rgba(10, 6, 4, 0.8)';
      ctx.fillRect(mx - 11.5, labelY - 9.5, 23, 10);
      ctx.fillStyle = '#ffc15e';
      ctx.fillText('MSL', mx, labelY);
    }
    ctx.restore();
  }

  private projectToScreen(
    worldPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): { x: number; y: number; inFront: boolean; onScreen: boolean } {
    _vDelta.copy(worldPos).sub(_vCamPos);
    const inFront = _vDelta.dot(_vCamFwd) > 0;

    _vProj.copy(worldPos).project(camera);
    let sx = (_vProj.x * 0.5 + 0.5) * w;
    let sy = (-_vProj.y * 0.5 + 0.5) * h;

    if (!inFront) {
      sx = w - sx;
      sy = h - sy;
    }

    const marginX = Math.max(40, w * 0.045);
    const marginY = Math.max(36, h * 0.07);
    const onScreen =
      inFront &&
      sx >= marginX &&
      sx <= w - marginX &&
      sy >= marginY &&
      sy <= h - marginY;

    return { x: sx, y: sy, inFront, onScreen };
  }

  private drawPillBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    text: string,
    fg: string,
    borderColor: string,
    font = '700 10px "Rajdhani", sans-serif',
    padX = 7,
    height = 16,
  ): void {
    ctx.save();
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width + padX * 2;
    const rx = x - tw * 0.5;
    const ry = y - height * 0.5;

    ctx.fillStyle = 'rgba(4, 10, 20, 0.82)';
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(rx, ry, tw, height, 3.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  private drawEdgeChevron(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    w: number,
    h: number,
    color: string,
    label: string | null,
    size: number,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const dx = sx - cx;
    const dy = sy - cy;
    const angle = Math.atan2(dy, dx);

    const padX = Math.max(36, w * 0.055);
    const padY = Math.max(38, h * 0.09);
    const rx = w * 0.5 - padX;
    const ry = h * 0.5 - padY;

    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tx = Math.abs(cos) > 0.0001 ? rx / Math.abs(cos) : 1e6;
    const ty = Math.abs(sin) > 0.0001 ? ry / Math.abs(sin) : 1e6;
    const t = Math.min(tx, ty);

    const ex = cx + cos * t;
    const ey = cy + sin * t;

    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(angle);

    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.65, -size * 0.68);
    ctx.lineTo(-size * 0.28, 0);
    ctx.lineTo(-size * 0.65, size * 0.68);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (label) {
      ctx.save();
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lx = ex - cos * 22;
      const ly = ey - sin * 20;
      ctx.fillStyle = 'rgba(4, 9, 18, 0.78)';
      const tw = ctx.measureText(label).width + 8;
      ctx.fillRect(lx - tw * 0.5, ly - 7, tw, 14);
      ctx.fillStyle = color;
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
  }

  private drawLockCornerBrackets(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    d: number,
    arm: number,
    color: string,
    lineWidth: number,
    shadowBlur: number,
    withOuterTicks: boolean,
  ): void {
    const traceBrackets = (): void => {
      ctx.beginPath();
      // Top-left chevron
      ctx.moveTo(x - d, y - d + arm);
      ctx.lineTo(x - d, y - d);
      ctx.lineTo(x - d + arm, y - d);
      // Top-right chevron
      ctx.moveTo(x + d - arm, y - d);
      ctx.lineTo(x + d, y - d);
      ctx.lineTo(x + d, y - d + arm);
      // Bottom-right chevron
      ctx.moveTo(x + d, y + d - arm);
      ctx.lineTo(x + d, y + d);
      ctx.lineTo(x + d - arm, y + d);
      // Bottom-left chevron
      ctx.moveTo(x - d + arm, y + d);
      ctx.lineTo(x - d, y + d);
      ctx.lineTo(x - d, y + d - arm);

      if (withOuterTicks) {
        const spur = 7.5;
        // Bold diagonal outer corner ticks
        ctx.moveTo(x - d - 1, y - d - 1);
        ctx.lineTo(x - d - spur, y - d - spur);
        ctx.moveTo(x + d + 1, y - d - 1);
        ctx.lineTo(x + d + spur, y - d - spur);
        ctx.moveTo(x + d + 1, y + d + 1);
        ctx.lineTo(x + d + spur, y + d + spur);
        ctx.moveTo(x - d - 1, y + d + 1);
        ctx.lineTo(x - d - spur, y + d + spur);

        // Crisp cardinal clamp ticks
        const tick = 5.5;
        ctx.moveTo(x, y - d - 1);
        ctx.lineTo(x, y - d - tick);
        ctx.moveTo(x, y + d + 1);
        ctx.lineTo(x, y + d + tick);
        ctx.moveTo(x - d - 1, y);
        ctx.lineTo(x - d - tick, y);
        ctx.moveTo(x + d + 1, y);
        ctx.lineTo(x + d + tick, y);
      }
    };

    ctx.save();
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';

    // Smoked dark contrast outline for sunlit sky readability
    ctx.strokeStyle = 'rgba(4, 10, 20, 0.74)';
    ctx.lineWidth = lineWidth + 2.2;
    traceBrackets();
    ctx.stroke();

    // Vivid glowing bracket foreground
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.shadowColor = color;
    ctx.shadowBlur = shadowBlur;
    traceBrackets();
    ctx.stroke();
    ctx.restore();
  }

  private drawEnemyMarker(
    ctx: CanvasRenderingContext2D,
    enemy: EnemySnapshot,
    isLockTarget: boolean,
    lockProgress: number,
    gridTimeActive: boolean,
    retX: number,
    retY: number,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): void {
    const p = this.projectToScreen(enemy.position, camera, w, h);
    const distM = Math.round(enemy.distanceToPlayer);
    const painted = enemy.paintCount > 0;

    if (!p.onScreen) {
      this.drawEdgeChevron(
        ctx,
        p.x,
        p.y,
        w,
        h,
        painted ? COLOR_CYAN : isLockTarget ? COLOR_AMBER : COLOR_CRIMSON,
        painted ? `×${enemy.paintCount} ${distM}m` : `${distM}m`,
        10,
      );
      return;
    }

    const x = p.x;
    const y = p.y;
    const lp = clamp(lockProgress, 0, 1);
    const locked = isLockTarget && lp >= 1;
    const fullLocked = locked || painted;
    const acquiring = !fullLocked && isLockTarget && lp > 0.01 && lp < 1;
    const baseColor =
      enemy.stunnedTimer > 0
        ? COLOR_CYAN
        : enemy.aiState === 'strafe_cruiser'
          ? COLOR_AMBER
          : COLOR_CRIMSON;
    const r = clamp(24 - enemy.distanceToPlayer * 0.012, 13, 22);

    ctx.save();

    // =========================================================================
    // 1. GUIDE / CONVERGENCE LINES FROM CENTER RETICLE TO LOCKED/TRACKING BANDIT
    // =========================================================================
    if (acquiring || fullLocked) {
      const dx = x - retX;
      const dy = y - retY;
      const dist = Math.hypot(dx, dy);
      if (dist > r + 28) {
        const ux = dx / dist;
        const uy = dy / dist;
        const px = -uy;
        const py = ux;

        if (acquiring) {
          // Faint animated dashed acquisition guide line from center crosshair
          const endOffset = r + 58 - 50 * lp + 8;
          const lineEnd = Math.max(26, dist - endOffset);
          if (lineEnd > 32) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 176, 46, 0.36)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([5, 5]);
            ctx.lineDashOffset = -(this.animClock * 40);
            ctx.beginPath();
            ctx.moveTo(retX + ux * 25, retY + uy * 25);
            ctx.lineTo(retX + ux * lineEnd, retY + uy * lineEnd);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          }
        } else {
          // Subtle faint crimson convergence tick lines pointing from reticle toward locked bandit
          const startDist = 28;
          const endDist = dist - (r + 16);
          if (endDist > startDist + 10) {
            ctx.save();
            // Hairline crimson sight vector
            ctx.strokeStyle = 'rgba(255, 59, 78, 0.24)';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(retX + ux * startDist, retY + uy * startDist);
            ctx.lineTo(retX + ux * endDist, retY + uy * endDist);
            ctx.stroke();

            // Reticle-edge crimson pointer tick
            ctx.strokeStyle = 'rgba(255, 59, 78, 0.65)';
            ctx.lineWidth = 1.7;
            ctx.beginPath();
            ctx.moveTo(retX + ux * 28, retY + uy * 28);
            ctx.lineTo(retX + ux * 37, retY + uy * 37);
            ctx.stroke();

            // Marching subtle crimson convergence chevron ticks along the vector
            const span = endDist - startDist;
            const tickCount = Math.min(4, Math.max(2, Math.floor(span / 65)));
            ctx.strokeStyle = 'rgba(255, 78, 96, 0.48)';
            ctx.lineWidth = 1.3;
            for (let t = 0; t < tickCount; t++) {
              const phase = (t / tickCount + (this.animClock * 0.9) % 1) % 1;
              const dAlong = startDist + 14 + phase * Math.max(8, span - 24);
              const tipX = retX + ux * dAlong;
              const tipY = retY + uy * dAlong;
              const tailX = tipX - ux * 6;
              const tailY = tipY - uy * 6;
              ctx.beginPath();
              ctx.moveTo(tailX + px * 4.5, tailY + py * 4.5);
              ctx.lineTo(tipX, tipY);
              ctx.lineTo(tailX - px * 4.5, tailY - py * 4.5);
              ctx.stroke();
            }
            ctx.restore();
          }
        }
      }
    }

    // =========================================================================
    // 2. GRID-TIME GOLDEN WEAK-POINT RING
    // =========================================================================
    if (gridTimeActive) {
      const pulse = 1 + Math.sin(this.animClock * 9) * 0.1;
      const wr = r * 0.62 * pulse;
      ctx.save();
      ctx.strokeStyle = COLOR_GOLD;
      ctx.shadowColor = COLOR_GOLD;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(x, y, wr, 0, Math.PI * 2);
      ctx.stroke();

      // Inner precision dot & cardinal ticks
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - wr - 4, y);
      ctx.lineTo(x - wr + 2, y);
      ctx.moveTo(x + wr - 2, y);
      ctx.lineTo(x + wr + 4, y);
      ctx.moveTo(x, y - wr - 4);
      ctx.lineTo(x, y - wr + 2);
      ctx.moveTo(x, y + wr - 2);
      ctx.lineTo(x, y + wr + 4);
      ctx.stroke();

      ctx.fillStyle = COLOR_GOLD;
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // =========================================================================
    // 3. OPEN TACTICAL DIAMOND BRACKET + SHIELD-SHATTER BURST & VULNERABILITY
    // =========================================================================
    const isShieldDown = enemy.maxShield > 0 && enemy.shield <= 0 && enemy.alive;
    const shatterTimer = this.enemyShieldShatterTimers.get(enemy.id) ?? 0;

    // 0.55s electric cyan-white shatter ring burst + crystalline shards right on the target diamond!
    if (shatterTimer > 0.005) {
      const t = clamp(shatterTimer / 0.55, 0, 1);
      const expand = 1 - t;
      const outerR = r + 6 + expand * 76;
      const innerR = r + 2 + expand * 34;

      ctx.save();
      // Outer electric cyan shockwave ring
      ctx.strokeStyle = `rgba(56, 232, 255, ${(t * 0.96).toFixed(3)})`;
      ctx.shadowColor = COLOR_CYAN;
      ctx.shadowBlur = 22;
      ctx.lineWidth = 4.6 * t + 1.0;
      ctx.beginPath();
      ctx.arc(x, y, outerR, 0, Math.PI * 2);
      ctx.stroke();

      // Blinding white-cyan inner snap ring
      ctx.strokeStyle = `rgba(235, 252, 255, ${(t * 0.98).toFixed(3)})`;
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 16;
      ctx.lineWidth = 2.4 * t + 0.6;
      ctx.beginPath();
      ctx.arc(x, y, innerR, 0, Math.PI * 2);
      ctx.stroke();

      // 8 radial crystalline shield-shatter shards flying outward from diamond
      const shardCount = 8;
      const shardInner = r + 4 + expand * 28;
      const shardOuter = shardInner + (14 * t + 4);
      ctx.strokeStyle = `rgba(196, 250, 255, ${(t * 0.95).toFixed(3)})`;
      ctx.shadowColor = COLOR_CYAN_HYPER;
      ctx.shadowBlur = 14;
      ctx.lineWidth = 2.2 * t + 0.7;
      ctx.beginPath();
      for (let s = 0; s < shardCount; s++) {
        const ang = (s / shardCount) * Math.PI * 2 + Math.PI * 0.125;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        ctx.moveTo(x + cos * shardInner, y + sin * shardInner);
        ctx.lineTo(x + cos * shardOuter, y + sin * shardOuter);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Subtle pulsing cracked-shield vulnerability outline while enemy shields are down
    if (isShieldDown) {
      const pulse = 0.58 + 0.42 * Math.sin(this.animClock * 11);
      const vr = r + 3.5;
      ctx.save();
      ctx.strokeStyle = `rgba(56, 232, 255, ${(0.42 + pulse * 0.44).toFixed(3)})`;
      ctx.shadowColor = COLOR_CYAN;
      ctx.shadowBlur = 8;
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 3]);
      ctx.lineDashOffset = -(this.animClock * 18);
      ctx.beginPath();
      ctx.moveTo(x, y - vr);
      ctx.lineTo(x + vr, y);
      ctx.lineTo(x, y + vr);
      ctx.lineTo(x - vr, y);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    ctx.strokeStyle =
      shatterTimer > 0.15
        ? COLOR_CYAN_HYPER
        : painted
          ? COLOR_CYAN
          : locked
            ? COLOR_CRIMSON
            : isShieldDown
              ? COLOR_AMBER
              : baseColor;
    ctx.lineWidth = fullLocked || isShieldDown ? 1.9 : 1.35;
    ctx.shadowColor =
      shatterTimer > 0.15
        ? COLOR_CYAN
        : painted
          ? COLOR_CYAN
          : locked
            ? COLOR_CRIMSON
            : isShieldDown
              ? COLOR_AMBER
              : baseColor;
    ctx.shadowBlur = fullLocked || shatterTimer > 0.05 ? 11 : isShieldDown ? 7 : 4;

    const gap = r * 0.42;
    ctx.beginPath();
    ctx.moveTo(x - gap, y - r + gap);
    ctx.lineTo(x, y - r);
    ctx.lineTo(x + gap, y - r + gap);
    ctx.moveTo(x + r - gap, y - gap);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x + r - gap, y + gap);
    ctx.moveTo(x + gap, y + r - gap);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - gap, y + r - gap);
    ctx.moveTo(x - r + gap, y + gap);
    ctx.lineTo(x - r, y);
    ctx.lineTo(x - r + gap, y - gap);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // =========================================================================
    // 4. DRAMATIC MISSILE LOCK-ON VISUALS (ACQUIRING & FULL LOCK / SWARM PAINT)
    // =========================================================================
    if (acquiring) {
      const acquireCol = lockAcquireColor(lp);

      // 4 bold outer corner brackets physically converging & clamping inward from r+58 -> r+8
      const bracketDist = r + 58 - 50 * lp;
      const arm = 12 + (1 - lp) * 4;
      this.drawLockCornerBrackets(ctx, x, y, bracketDist, arm, acquireCol, 2.35, 10 + lp * 6, false);

      // Crisp glowing circular progress ring filling 0 -> 2π around the enemy
      const ringR = r + 6.5;
      const startAng = -Math.PI * 0.5;
      const endAng = startAng + lp * Math.PI * 2;

      ctx.save();
      // Smoked dark backdrop ring
      ctx.strokeStyle = 'rgba(4, 10, 20, 0.58)';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(x, y, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Faint amber base ring track
      ctx.strokeStyle = 'rgba(255, 176, 46, 0.22)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Glowing progress arc shifting amber -> hot white-crimson
      ctx.strokeStyle = acquireCol;
      ctx.shadowColor = lp > 0.7 ? COLOR_CRIMSON : COLOR_AMBER;
      ctx.shadowBlur = 10 + lp * 10;
      ctx.lineWidth = 2.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x, y, ringR, startAng, endAng);
      ctx.stroke();

      // Hot leading spark dot at the tip of the lock ring
      const tipX = x + Math.cos(endAng) * ringR;
      const tipY = y + Math.sin(endAng) * ringR;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(tipX, tipY, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (fullLocked) {
      const isSnapTarget =
        this.lockSnapFlashTimer > 0 &&
        (this.lockSnapTargetId === enemy.id || this.lockSnapTargetId === null);

      // Blinding white-crimson expanding shock-ring + snappy cross-flash on lock acquisition!
      if (isSnapTarget) {
        const normFade = clamp(this.lockSnapFlashTimer / 0.42, 0, 1);
        const expandT = 1 - normFade;
        const shockR = r + 4 + expandT * 66;

        ctx.save();
        // Outer crimson shockwave
        ctx.strokeStyle = `rgba(255, 59, 78, ${(normFade * 0.96).toFixed(3)})`;
        ctx.shadowColor = COLOR_CRIMSON;
        ctx.shadowBlur = 22;
        ctx.lineWidth = 4.6 * normFade + 1.2;
        ctx.beginPath();
        ctx.arc(x, y, shockR, 0, Math.PI * 2);
        ctx.stroke();

        // Blinding white-hot core ring
        ctx.strokeStyle = `rgba(255, 255, 255, ${(normFade * 0.95).toFixed(3)})`;
        ctx.shadowColor = '#ffffff';
        ctx.shadowBlur = 14;
        ctx.lineWidth = 2.1 * normFade + 0.5;
        ctx.beginPath();
        ctx.arc(x, y, shockR, 0, Math.PI * 2);
        ctx.stroke();

        // Secondary tight recoil ring
        ctx.strokeStyle = `rgba(255, 224, 228, ${(normFade * 0.72).toFixed(3)})`;
        ctx.lineWidth = 1.6 * normFade;
        ctx.beginPath();
        ctx.arc(x, y, r + 3 + expandT * 24, 0, Math.PI * 2);
        ctx.stroke();

        // Snappy white-crimson cross-flash centered right on the enemy!
        const flashAlpha = clamp((normFade - 0.18) / 0.82, 0, 1);
        if (flashAlpha > 0.02) {
          const crossLen = (r + 38) * (0.35 + 0.65 * flashAlpha);
          const diagLen = crossLen * 0.55;
          ctx.strokeStyle = `rgba(255, 59, 78, ${(flashAlpha * 0.9).toFixed(3)})`;
          ctx.lineWidth = 4.2 * flashAlpha + 1;
          ctx.shadowColor = COLOR_CRIMSON;
          ctx.shadowBlur = 18;
          ctx.beginPath();
          ctx.moveTo(x - crossLen, y);
          ctx.lineTo(x + crossLen, y);
          ctx.moveTo(x, y - crossLen);
          ctx.lineTo(x, y + crossLen);
          ctx.stroke();

          ctx.strokeStyle = `rgba(255, 255, 255, ${flashAlpha.toFixed(3)})`;
          ctx.lineWidth = 2.2 * flashAlpha + 0.6;
          ctx.beginPath();
          ctx.moveTo(x - crossLen * 0.85, y);
          ctx.lineTo(x + crossLen * 0.85, y);
          ctx.moveTo(x, y - crossLen * 0.85);
          ctx.lineTo(x, y + crossLen * 0.85);
          ctx.moveTo(x - diagLen, y - diagLen);
          ctx.lineTo(x + diagLen, y + diagLen);
          ctx.moveTo(x + diagLen, y - diagLen);
          ctx.lineTo(x - diagLen, y + diagLen);
          ctx.stroke();

          ctx.fillStyle = `rgba(255, 255, 255, ${(flashAlpha * 0.9).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y, 5.5 * flashAlpha, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 4 SOLID CRIMSON corner chevrons clamped tight around the enemy with bold outer tick marks!
      const clampSnap = isSnapTarget ? Math.max(0, (this.lockSnapFlashTimer - 0.28) * 24) : 0;
      const clampedDist = r + 8 - Math.min(3.5, clampSnap);
      const pulseGlow = 12 + 5 * Math.sin(this.animClock * 14);
      this.drawLockCornerBrackets(
        ctx,
        x,
        y,
        clampedDist,
        10.5,
        COLOR_CRIMSON,
        2.6,
        pulseGlow,
        true,
      );

      // Tight inner crimson lock-confirmation ring
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 59, 78, 0.72)';
      ctx.shadowColor = COLOR_CRIMSON;
      ctx.shadowBlur = 10;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x, y, r + 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Multi-Lock Swarm Paint nested rotating lock diamonds + bold ×N badge!
      if (painted) {
        const rings = Math.min(enemy.paintCount, 4);
        for (let k = 0; k < rings; k++) {
          const dir = k % 2 === 0 ? 1 : -1;
          const speed = 1.9 + k * 0.65;
          const rot = Math.PI * 0.25 + dir * this.animClock * speed + k * 0.4;
          const dr = r + 4 + k * 4.5;
          const ringColor = k === 0 ? COLOR_CYAN : k % 2 === 1 ? COLOR_AMBER : COLOR_CYAN_HYPER;

          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(rot);
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = k === 0 ? 1.8 : 1.25;
          ctx.shadowColor = ringColor;
          ctx.shadowBlur = k === 0 ? 9 : 4;
          ctx.strokeRect(-dr * 0.72, -dr * 0.72, dr * 1.44, dr * 1.44);
          ctx.restore();
        }

        // Bold ×N badge right beside top-right of clamped bracket
        const badgeX = x + r + 20;
        const badgeY = y - r * 0.55;
        this.drawPillBadge(
          ctx,
          badgeX,
          badgeY,
          `×${enemy.paintCount}`,
          enemy.paintCount >= 3 ? COLOR_AMBER : COLOR_CYAN_HYPER,
          enemy.paintCount >= 3 ? 'rgba(255, 176, 46, 0.88)' : 'rgba(56, 232, 255, 0.92)',
          '700 11.5px "JetBrains Mono", monospace',
          5.5,
          17,
        );
      }
    }

    // =========================================================================
    // 5. ABOVE-TARGET BADGES: CALLSIGN/DIST + LOCKING/FOX 2 + STATUS MICRO-TAGS
    // =========================================================================
    const lockBadgeShown = acquiring || fullLocked;

    if (acquiring) {
      const lockPct = Math.min(99, Math.max(1, Math.round(lp * 100)));
      const acquireCol = lockAcquireColor(lp);
      this.drawPillBadge(
        ctx,
        x,
        y - r - 28,
        `LOCKING ${lockPct}%`,
        acquireCol,
        acquireCol,
        '700 9.5px "JetBrains Mono", monospace',
        6,
        15,
      );
    } else if (fullLocked) {
      const pulse = Math.sin(this.animClock * 18) > 0;
      ctx.save();
      ctx.shadowColor = COLOR_CRIMSON;
      ctx.shadowBlur = pulse ? 14 : 7;
      this.drawPillBadge(
        ctx,
        x,
        y - r - 29,
        'LOCKED // FOX 2',
        pulse ? '#ffffff' : '#ffccd2',
        pulse ? '#ffffff' : COLOR_CRIMSON,
        '700 10px "Rajdhani", sans-serif',
        7.5,
        16,
      );
      ctx.restore();
    }

    // Status micro-tags (EMP STUN / LIMPET / WEAK PT) stacked cleanly above lock badge
    const statusY = lockBadgeShown ? y - r - 47 : y - r - 27;
    if (enemy.limpetAttached) {
      const flash = Math.sin(this.animClock * 18) > 0;
      this.drawPillBadge(
        ctx,
        x,
        statusY,
        'LIMPET ARMED',
        flash ? '#ffffff' : COLOR_AMBER,
        flash ? COLOR_CRIMSON : COLOR_AMBER,
        '700 9px "Rajdhani", sans-serif',
        5,
        13,
      );
    } else if (enemy.stunnedTimer > 0) {
      this.drawPillBadge(
        ctx,
        x,
        statusY,
        'EMP STUN',
        COLOR_CYAN_HYPER,
        COLOR_CYAN,
        '700 9px "Rajdhani", sans-serif',
        5,
        13,
      );
    } else if (gridTimeActive) {
      ctx.font = '700 9px "Rajdhani", sans-serif';
      ctx.fillStyle = COLOR_GOLD;
      ctx.textAlign = 'center';
      ctx.fillText('WEAK POINT', x, statusY + 4);
    }

    // Callsign + distance label with crisp smoked backing pill
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const tagText = `${enemy.name} ${distM}m`;
    const tagW = ctx.measureText(tagText).width + 10;
    ctx.fillStyle = 'rgba(4, 9, 18, 0.74)';
    ctx.fillRect(x - tagW * 0.5, y - r - 17, tagW, 14);
    ctx.fillStyle = 'rgba(238, 246, 255, 0.96)';
    ctx.fillText(tagText, x, y - r - 7);

    // =========================================================================
    // 6. PULSING HULL EXPOSED BADGE + QUALITATIVE SHIELD/HULL REVEAL
    // =========================================================================
    let belowY = y + r + (fullLocked ? 14 : 8);

    // Always show crisp pulsing ⚡ HULL EXPOSED micro-badge while enemy shields are down
    // (keeps exact HP bars hidden until locked or hit!)
    if (isShieldDown) {
      const exposedPulse = Math.sin(this.animClock * 12) > 0;
      const badgeCenterY = belowY + 6;
      ctx.save();
      ctx.shadowColor = shatterTimer > 0.05 ? COLOR_CYAN_HYPER : COLOR_CYAN;
      ctx.shadowBlur = shatterTimer > 0.05 ? 14 : exposedPulse ? 10 : 5;
      this.drawPillBadge(
        ctx,
        x,
        badgeCenterY,
        '⚡ HULL EXPOSED',
        exposedPulse || shatterTimer > 0.05 ? '#ffffff' : COLOR_CYAN_HYPER,
        exposedPulse || shatterTimer > 0.05 ? COLOR_CYAN_HYPER : COLOR_AMBER,
        '700 8.5px "JetBrains Mono", monospace',
        5.5,
        13.5,
      );
      ctx.restore();
      belowY += 16;
    }

    const isLockedOrPainted = (isLockTarget && lp >= 0.35) || painted;
    const showHealthReveal = isLockedOrPainted || enemy.hitRevealTimer > 0;
    if (showHealthReveal) {
      const revealAlpha = isLockedOrPainted ? 1.0 : clamp(enemy.hitRevealTimer / 0.65, 0, 1);
      if (revealAlpha > 0.02) {
        ctx.save();
        ctx.globalAlpha = revealAlpha;

        const barW = 42;
        const bx = x - barW * 0.5;
        let curY = belowY;

        // Shield bar (electric cyan while shield > 0)
        if (enemy.maxShield > 0 && enemy.shield > 0) {
          const sRatio = clamp(enemy.shield / enemy.maxShield, 0, 1);
          ctx.fillStyle = 'rgba(4, 10, 20, 0.8)';
          ctx.fillRect(bx - 1, curY - 1, barW + 2, 5);
          ctx.fillStyle = 'rgba(56, 232, 255, 0.16)';
          ctx.fillRect(bx, curY, barW, 3);
          ctx.fillStyle = COLOR_CYAN;
          ctx.shadowColor = COLOR_CYAN;
          ctx.shadowBlur = 6;
          ctx.fillRect(bx, curY, barW * sRatio, 3);
          ctx.shadowBlur = 0;
          curY += 6;
        }

        // Sleek unlabeled hull integrity bar shifting emerald -> amber -> crimson
        const hRatio = enemy.maxHp > 0 ? clamp(enemy.hp / enemy.maxHp, 0, 1) : 0;
        const hullColor =
          hRatio >= 0.65 ? COLOR_EMERALD : hRatio >= 0.3 ? COLOR_AMBER : COLOR_CRIMSON;
        ctx.fillStyle = 'rgba(4, 10, 20, 0.82)';
        ctx.fillRect(bx - 1, curY - 1, barW + 2, 5.5);
        ctx.fillStyle = 'rgba(238, 246, 255, 0.14)';
        ctx.fillRect(bx, curY, barW, 3.5);
        ctx.fillStyle = hullColor;
        ctx.shadowColor = hullColor;
        ctx.shadowBlur = 6;
        ctx.fillRect(bx, curY, barW * hRatio, 3.5);
        ctx.shadowBlur = 0;
        curY += 6.5;

        // Tiny qualitative hull state micro-tag ONLY when damaged (never exact % or HP!)
        if (hRatio < 0.65) {
          const isCritical = hRatio < 0.3;
          const stateText = isCritical ? 'CRITICAL' : 'DAMAGED';
          const critPulse = isCritical && Math.sin(this.animClock * 16) > 0;
          ctx.font = '700 8px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const stW = ctx.measureText(stateText).width + 8;
          ctx.fillStyle = 'rgba(8, 8, 16, 0.82)';
          ctx.fillRect(x - stW * 0.5, curY, stW, 11);
          ctx.fillStyle = isCritical
            ? critPulse
              ? '#ffffff'
              : COLOR_CRIMSON
            : COLOR_AMBER;
          ctx.fillText(stateText, x, curY + 5.5);
        }

        ctx.restore();
      }
    }

    ctx.restore();
  }

  private drawPickupMarker(
    ctx: CanvasRenderingContext2D,
    pickup: PickupSnapshot,
    playerPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): void {
    const p = this.projectToScreen(pickup.position, camera, w, h);
    const distM = Math.round(pickup.position.distanceTo(playerPos));

    if (!p.onScreen) {
      if (distM < 900) {
        this.drawEdgeChevron(ctx, p.x, p.y, w, h, COLOR_EMERALD, null, 7);
      }
      return;
    }

    const x = p.x;
    const y = p.y;
    const pulse = 1 + Math.sin(this.animClock * 6) * 0.12;
    const r = 10 * pulse;

    ctx.save();
    ctx.strokeStyle = COLOR_EMERALD;
    ctx.lineWidth = 1.4;
    ctx.shadowColor = COLOR_EMERALD;
    ctx.shadowBlur = 8;

    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x - 4, y);
    ctx.lineTo(x + 4, y);
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y + 4);
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = COLOR_EMERALD;
    ctx.textAlign = 'center';
    ctx.fillText(`REPAIR ${distM}m`, x, y - r - 6);
    ctx.restore();
  }

  private drawCruiserMarker(
    ctx: CanvasRenderingContext2D,
    cruiserPos: THREE.Vector3,
    playerPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): void {
    const distM = Math.round(cruiserPos.distanceTo(playerPos));
    const p = this.projectToScreen(cruiserPos, camera, w, h);

    if (!p.onScreen) {
      this.drawEdgeChevron(ctx, p.x, p.y, w, h, 'rgba(56, 232, 255, 0.55)', null, 6.5);
      return;
    }

    const x = p.x;
    const y = p.y;
    ctx.save();
    ctx.globalAlpha = 0.76;
    ctx.strokeStyle = COLOR_CYAN;
    ctx.lineWidth = 1.2;

    ctx.beginPath();
    ctx.moveTo(x - 10, y - 4);
    ctx.lineTo(x, y - 12);
    ctx.lineTo(x + 10, y - 4);
    ctx.stroke();

    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = COLOR_CYAN;
    ctx.textAlign = 'center';
    ctx.fillText(`CVN-77 REASONABLE FORCE ${distM}m`, x, y - 16);
    ctx.restore();
  }

  private drawSwarmPaintRing(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    player: PlayerState,
    w: number,
    h: number,
  ): void {
    const t = this.paintRingSmooth;
    const targetR = clamp(Math.min(w, h) * 0.22, 68, 128);
    const r = targetR * (0.45 + 0.55 * t);
    const maxLocks = Math.max(1, player.maxPaintLocks || 6);
    const count = player.paintedTargetIds.length;
    const isFull = count >= maxLocks;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = clamp(t, 0, 1);

    // Subtle sensor wash inside ring
    const grad = ctx.createRadialGradient(0, 0, r * 0.65, 0, 0, r);
    grad.addColorStop(0, 'rgba(56, 232, 255, 0)');
    grad.addColorStop(1, isFull ? 'rgba(255, 176, 46, 0.14)' : 'rgba(56, 232, 255, 0.12)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Outer rotating dashed scanner ring
    ctx.save();
    ctx.rotate(this.animClock * 0.8);
    ctx.strokeStyle = isFull ? COLOR_AMBER : 'rgba(56, 232, 255, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Inner solid crisp ring
    ctx.strokeStyle = isFull ? 'rgba(255, 176, 46, 0.45)' : 'rgba(56, 232, 255, 0.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r - 6, 0, Math.PI * 2);
    ctx.stroke();

    // 4 cardinal sensor ticks
    ctx.strokeStyle = isFull ? COLOR_AMBER : COLOR_CYAN;
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r - 9), Math.sin(a) * (r - 9));
      ctx.lineTo(Math.cos(a) * (r + 5), Math.sin(a) * (r + 5));
      ctx.stroke();
    }

    // Segmented lock pips along bottom arc of sensor ring
    const pipSpan = Math.PI * 0.52;
    const pipGap = 0.045;
    const segAngle = (pipSpan - pipGap * (maxLocks - 1)) / maxLocks;
    const baseStart = Math.PI * 0.5 - pipSpan * 0.5;
    for (let i = 0; i < maxLocks; i++) {
      const a0 = baseStart + i * (segAngle + pipGap);
      const a1 = a0 + segAngle;
      const filled = i < count;
      ctx.strokeStyle = filled
        ? isFull
          ? COLOR_AMBER
          : COLOR_CYAN_HYPER
        : 'rgba(238, 246, 255, 0.22)';
      ctx.lineWidth = filled ? 4.2 : 2.2;
      ctx.shadowColor = filled ? (isFull ? COLOR_AMBER : COLOR_CYAN) : 'transparent';
      ctx.shadowBlur = filled ? 8 : 0;
      ctx.beginPath();
      ctx.arc(0, 0, r + 9, a0, a1);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;

    // Crisp PAINTED X/6 badge at bottom of ring
    const label = isFull ? `SWARM FULL ${count}/${maxLocks}` : `PAINTED ${count}/${maxLocks}`;
    this.drawPillBadge(
      ctx,
      0,
      r + 24,
      label,
      isFull ? COLOR_AMBER : COLOR_CYAN_HYPER,
      isFull ? COLOR_AMBER : COLOR_CYAN,
      '700 10.5px "JetBrains Mono", monospace',
      8,
      17,
    );

    ctx.restore();
  }

  private drawIncomingThreatArcs(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    threats: IncomingThreat[],
  ): void {
    ctx.save();
    ctx.translate(cx, cy);

    for (let i = 0; i < threats.length; i++) {
      const threat = threats[i];
      // Transform threat relative position into camera-local axes:
      // +X = right, +Y = up (so screen down = -Y)
      _vDelta.copy(threat.position).sub(_vCamPos).applyQuaternion(_qInvCam);
      let dx = _vDelta.x;
      let dy = -_vDelta.y;
      if (Math.hypot(dx, dy) < 0.01) {
        dx = 0;
        dy = _vDelta.z > 0 ? 1 : -1;
      }
      const angle = Math.atan2(dy, dx);

      // Urgency climbs steeply as timeToImpact drops under 2.2s
      const urgency = clamp(1 - threat.timeToImpact / 2.2, 0.15, 1);
      const pulse = 0.65 + 0.35 * Math.sin(this.animClock * (10 + urgency * 14));
      const arcR = 46 + (1 - urgency) * 14;
      const halfSpan = 0.22 + urgency * 0.2;
      const lw = 2.4 + urgency * 3.8;

      const isTorpedo = threat.kind === 'torpedo';
      const isMissile = threat.kind === 'missile';
      const isUrgent = threat.timeToImpact < 1.1 || threat.evadeNow || isMissile;
      const evadeFlash = threat.evadeNow && Math.sin(this.animClock * 26) > 0;
      const color = evadeFlash ? COLOR_GOLD : isUrgent ? COLOR_CRIMSON : COLOR_AMBER;

      ctx.strokeStyle = color;
      ctx.globalAlpha = clamp((0.42 + urgency * 0.58) * pulse, 0.25, 1);
      ctx.lineWidth = isMissile ? lw + 1.1 : lw;
      ctx.lineCap = 'round';
      ctx.shadowColor = color;
      ctx.shadowBlur = 8 + urgency * 10;

      ctx.beginPath();
      ctx.arc(0, 0, arcR, angle - halfSpan, angle + halfSpan);
      ctx.stroke();

      // Secondary inner chevron tick on urgent, missile, or torpedo threats
      if (isTorpedo || isMissile || isUrgent) {
        ctx.save();
        ctx.rotate(angle);
        ctx.fillStyle = evadeFlash ? COLOR_GOLD : isUrgent ? '#ffffff' : COLOR_AMBER;
        const tipX = arcR - 5;
        ctx.beginPath();
        ctx.moveTo(tipX - 5, 0);
        ctx.lineTo(tipX + 2, -4);
        ctx.lineTo(tipX + 2, 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  private drawIncomingMissileMarkers(
    ctx: CanvasRenderingContext2D,
    threats: IncomingThreat[],
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
    incomingMissileZone: PlayerState['incomingMissileZone'],
  ): void {
    const isPerfectZone = incomingMissileZone === 'perfect';
    const isGoodZone = incomingMissileZone === 'good';

    for (let i = 0; i < threats.length; i++) {
      const threat = threats[i];
      if (threat.kind !== 'missile') continue;

      const p = this.projectToScreen(threat.position, camera, w, h);
      const distM = Math.max(0, Math.round(threat.distance));
      const evade = threat.evadeNow || isPerfectZone || isGoodZone;
      const flash = Math.sin(this.animClock * (isPerfectZone ? 30 : evade ? 24 : 16) + i * 1.1) > 0;

      if (p.onScreen) {
        const mx = p.x;
        const my = p.y;
        const pulse = Math.sin(this.animClock * (evade ? 24 : 16) + i * 1.4);
        const r = (evade ? 10.5 : 8.5) + pulse * 1.5;

        ctx.save();

        // Pulsing outer alarm ring when inside the critical EVADE / PARRY window
        if (evade) {
          const ringColor = isPerfectZone
            ? flash
              ? '#ffffff'
              : COLOR_GOLD
            : flash
              ? COLOR_CYAN_HYPER
              : COLOR_CRIMSON;
          const expandR = r + 5 + ((this.animClock * 24 + i * 3) % 12);
          const expandAlpha = clamp(1 - (expandR - (r + 5)) / 12, 0.18, 0.96);

          ctx.strokeStyle = ringColor;
          ctx.globalAlpha = expandAlpha;
          ctx.shadowColor = ringColor;
          ctx.shadowBlur = 16;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(mx, my, expandR, 0, Math.PI * 2);
          ctx.stroke();

          ctx.globalAlpha = 0.95;
          ctx.strokeStyle = flash ? '#ffffff' : isPerfectZone ? COLOR_GOLD : COLOR_CYAN;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(mx, my, r + 5.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Smoked dark backing outline for sunlit readability
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(10, 4, 8, 0.84)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(mx, my - r);
        ctx.lineTo(mx + r, my);
        ctx.lineTo(mx, my + r);
        ctx.lineTo(mx - r, my);
        ctx.closePath();
        ctx.stroke();

        // Flashing crimson (or blazing gold-white during perfect parry) diamond
        const strokeCol = isPerfectZone
          ? flash
            ? '#ffffff'
            : COLOR_GOLD
          : evade && flash
            ? COLOR_CYAN_HYPER
            : flash
              ? '#ff99a4'
              : COLOR_CRIMSON;
        ctx.strokeStyle = strokeCol;
        ctx.fillStyle = isPerfectZone
          ? 'rgba(255, 212, 82, 0.36)'
          : evade
            ? 'rgba(255, 59, 78, 0.34)'
            : 'rgba(255, 59, 78, 0.24)';
        ctx.shadowColor = isPerfectZone ? COLOR_GOLD : COLOR_CRIMSON;
        ctx.shadowBlur = isPerfectZone ? 18 : evade ? 15 : 11;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(mx, my - r);
        ctx.lineTo(mx + r, my);
        ctx.lineTo(mx, my + r);
        ctx.lineTo(mx - r, my);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Hot center core pip
        ctx.fillStyle = flash ? '#ffffff' : isPerfectZone ? COLOR_GOLD : COLOR_CRIMSON;
        ctx.beginPath();
        ctx.arc(mx, my, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;

        // Crisp distance tag + PARRY!/EVADE! micro-badge when critical
        const distY = my - r - (evade ? 15 : 12);
        this.drawPillBadge(
          ctx,
          mx,
          distY,
          `MISSILE ${distM}m`,
          isPerfectZone ? '#ffffff' : evade && flash ? '#ffffff' : '#ffccd2',
          isPerfectZone ? COLOR_GOLD : evade ? (flash ? COLOR_CYAN : COLOR_CRIMSON) : COLOR_CRIMSON,
          '700 9.5px "JetBrains Mono", monospace',
          5.5,
          14,
        );

        if (evade) {
          this.drawPillBadge(
            ctx,
            mx,
            distY - 16,
            isPerfectZone ? '★ PARRY! ★' : 'EVADE!',
            flash ? '#ffffff' : isPerfectZone ? COLOR_GOLD : COLOR_CYAN_HYPER,
            isPerfectZone ? COLOR_GOLD : COLOR_CYAN,
            '700 10px "Rajdhani", sans-serif',
            6.5,
            15,
          );
        }

        ctx.restore();
        continue;
      }

      // Off-screen chasing enemy missile: camera-local direction so rear-tail missiles ALWAYS point accurately to bottom/rear edge!
      const cx = w * 0.5;
      const cy = h * 0.5;
      _vDelta.copy(threat.position).sub(_vCamPos).applyQuaternion(_qInvCam);
      let dx = _vDelta.x;
      let dy = -_vDelta.y;
      // When missile is behind camera (+Z in camera-local space), bias downward toward bottom-rear edge if near dead-six
      if (_vDelta.z > 0) {
        const lateralMag = Math.hypot(dx, dy);
        if (lateralMag < _vDelta.z * 0.45) {
          dy = Math.max(dy, _vDelta.z * 0.55);
        }
      }
      if (Math.hypot(dx, dy) < 0.01) {
        dx = 0;
        dy = 1; // dead-six directly behind tail -> bottom edge
      }
      const angle = Math.atan2(dy, dx);

      const padX = Math.max(46, w * 0.062);
      const padTop = Math.max(52, h * 0.11);
      const padBottom = Math.max(108, h * 0.16);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const rx = w * 0.5 - padX;
      const ry = sin >= 0 ? h * 0.5 - padBottom : h * 0.5 - padTop;
      const tx = Math.abs(cos) > 0.0001 ? rx / Math.abs(cos) : 1e6;
      const ty = Math.abs(sin) > 0.0001 ? ry / Math.abs(sin) : 1e6;
      const t = Math.min(tx, ty);

      const ex = cx + cos * t;
      const ey = cy + sin * t;
      const pulse = Math.sin(this.animClock * (isPerfectZone ? 30 : evade ? 24 : 16) + i * 1.3);
      const chevSize = isPerfectZone ? 17 + pulse * 2.6 : evade ? 15.5 + pulse * 2.1 : 13.5 + pulse * 1.6;
      const mainColor = isPerfectZone
        ? flash
          ? '#ffffff'
          : COLOR_GOLD
        : isGoodZone && flash
          ? COLOR_CYAN_HYPER
          : COLOR_CRIMSON;

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(angle);

      // Pulsing outer alarm echo chevron so you feel a lethal missile screaming behind your tail
      ctx.strokeStyle = isPerfectZone
        ? flash
          ? COLOR_GOLD
          : '#ffffff'
        : isGoodZone
          ? COLOR_CYAN
          : 'rgba(255, 59, 78, 0.85)';
      ctx.lineWidth = isPerfectZone ? 2.8 : 2.1;
      ctx.shadowColor = isPerfectZone ? COLOR_GOLD : COLOR_CRIMSON;
      ctx.shadowBlur = isPerfectZone ? 18 : 12;
      ctx.beginPath();
      ctx.moveTo(-chevSize * 1.05, -chevSize * 0.68);
      ctx.lineTo(-chevSize * 0.3, 0);
      ctx.lineTo(-chevSize * 1.05, chevSize * 0.68);
      ctx.stroke();

      // Smoked dark backing stroke for contrast over bright skies
      ctx.strokeStyle = 'rgba(10, 4, 8, 0.88)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(chevSize, 0);
      ctx.lineTo(-chevSize * 0.65, -chevSize * 0.74);
      ctx.lineTo(-chevSize * 0.2, 0);
      ctx.lineTo(-chevSize * 0.65, chevSize * 0.74);
      ctx.closePath();
      ctx.stroke();

      // Blazing pulsing crimson / gold-white chevron
      ctx.fillStyle = mainColor;
      ctx.shadowColor = isPerfectZone ? COLOR_GOLD : COLOR_CRIMSON;
      ctx.shadowBlur = isPerfectZone ? 20 : evade ? 16 : 12;
      ctx.fill();

      // Crisp inner hot white spearhead
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(chevSize * 0.62, 0);
      ctx.lineTo(-chevSize * 0.22, -chevSize * 0.28);
      ctx.lineTo(-chevSize * 0.05, 0);
      ctx.lineTo(-chevSize * 0.22, chevSize * 0.28);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Clamped label pill inward from the chevron: "MISSILE 140m" or blazing gold-white "★ PARRY 110m ★"
      const labelText = isPerfectZone
        ? `★ PARRY ${distM}m ★`
        : `MISSILE ${distM}m`;
      const lx = clamp(ex - cos * 42, 62, w - 62);
      const ly = clamp(ey - sin * 28, 32, h - padBottom + 16);

      ctx.save();
      ctx.shadowColor = isPerfectZone ? COLOR_GOLD : isGoodZone ? COLOR_CYAN : COLOR_CRIMSON;
      ctx.shadowBlur = isPerfectZone ? 16 : 10;
      this.drawPillBadge(
        ctx,
        lx,
        ly,
        labelText,
        isPerfectZone ? (flash ? '#ffffff' : COLOR_GOLD) : flash ? '#ffffff' : '#ffb8c0',
        isPerfectZone ? (flash ? '#ffffff' : COLOR_GOLD) : isGoodZone ? COLOR_CYAN : COLOR_CRIMSON,
        isPerfectZone ? '700 11px "Rajdhani", sans-serif' : '700 10px "JetBrains Mono", monospace',
        isPerfectZone ? 8 : 7,
        isPerfectZone ? 18 : 16,
      );
      ctx.restore();
    }
  }

  private drawLeadPip(
    ctx: CanvasRenderingContext2D,
    aimLeadWorld: THREE.Vector3,
    retX: number,
    retY: number,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
    gridTimeActive: boolean,
  ): void {
    const p = this.projectToScreen(aimLeadWorld, camera, w, h);
    if (!p.onScreen) return;

    const dx = p.x - retX;
    const dy = p.y - retY;
    const dist = Math.hypot(dx, dy);
    const aligned = dist < 24;
    const accent = gridTimeActive ? COLOR_GOLD : COLOR_CYAN;
    const color = aligned ? accent : 'rgba(238, 246, 255, 0.88)';

    ctx.save();
    if (dist > 28 && dist < 340) {
      ctx.strokeStyle = aligned
        ? gridTimeActive
          ? 'rgba(255, 212, 82, 0.5)'
          : 'rgba(56, 232, 255, 0.44)'
        : 'rgba(238, 246, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(retX + (dx / dist) * 20, retY + (dy / dist) * 20);
      ctx.lineTo(p.x - (dx / dist) * 12, p.y - (dy / dist) * 12);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = aligned ? 1.9 : 1.35;
    ctx.shadowColor = accent;
    ctx.shadowBlur = aligned ? 12 : 5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, aligned ? 9.5 : 8, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = aligned ? accent : COLOR_ICE;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawCenterReticle(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    player: PlayerState,
  ): void {
    ctx.save();
    ctx.translate(cx, cy);

    const hasKill = player.killConfirmTimer > 0.01;
    const hasHit = player.hitConfirmTimer > 0.01;
    const ventEnabled = this.mechanics.activeVent;
    const isOvercharge = player.overchargeTimer > 0.01;
    const isVentWindow = ventEnabled && player.ventWindowActive && !isOvercharge;
    const isVentJam = ventEnabled && player.ventFeedback === 'jam' && player.ventFeedbackTimer > 0.01;
    const hasShieldShatter = this.crosshairShieldShatterTimer > 0.01;

    // Electric cyan-white shield-shatter flash pulse on center crosshair!
    if (hasShieldShatter) {
      const st = clamp(this.crosshairShieldShatterTimer / 0.55, 0, 1);
      const shatterR = 16 + (1 - st) * 44;
      ctx.save();
      ctx.strokeStyle = `rgba(56, 232, 255, ${(st * 0.92).toFixed(3)})`;
      ctx.shadowColor = COLOR_CYAN;
      ctx.shadowBlur = 18;
      ctx.lineWidth = 3.2 * st + 0.8;
      ctx.beginPath();
      ctx.arc(0, 0, shatterR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(235, 252, 255, ${(st * 0.95).toFixed(3)})`;
      ctx.lineWidth = 1.6 * st + 0.5;
      ctx.beginPath();
      ctx.arc(0, 0, 12 + (1 - st) * 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Perfect deflect ripple ring!
    if (this.mechanics.perfectDeflect && player.perfectDeflectTimer > 0.01) {
      const dt = clamp(player.perfectDeflectTimer / 0.65, 0, 1);
      const ripR = 26 + (1 - dt) * 44;
      ctx.save();
      ctx.strokeStyle = COLOR_CYAN_HYPER;
      ctx.globalAlpha = dt * 0.9;
      ctx.lineWidth = 2.6 * dt + 0.8;
      ctx.shadowColor = COLOR_CYAN;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(0, 0, ripR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle artificial bank horizon ticks
    ctx.save();
    ctx.rotate(-player.bankAngle * 0.45);
    ctx.strokeStyle = isOvercharge
      ? 'rgba(56, 232, 255, 0.52)'
      : player.gridTimeActive
        ? 'rgba(255, 212, 82, 0.42)'
        : 'rgba(238, 246, 255, 0.26)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-38, 0);
    ctx.lineTo(-28, 0);
    ctx.moveTo(28, 0);
    ctx.lineTo(38, 0);
    ctx.stroke();
    ctx.restore();

    // Open aerospace bracket crosshair
    const br = isOvercharge ? 19.5 : 18;
    const arm = isOvercharge ? 7 : 6;
    const isOverheated = ventEnabled && player.laserOverheated && !isVentWindow;
    const bracketColor = hasShieldShatter
      ? COLOR_CYAN_HYPER
      : isOvercharge
        ? COLOR_CYAN_HYPER
        : isVentJam
          ? COLOR_AMBER
          : isOverheated
            ? COLOR_CRIMSON
            : hasKill
              ? COLOR_CRIMSON
              : player.gridTimeActive
                ? COLOR_GOLD
                : 'rgba(238, 246, 255, 0.92)';

    // Subtle smoked shadow behind crosshair for bright sunlit ocean/cloud readability
    ctx.strokeStyle = 'rgba(4, 10, 20, 0.55)';
    ctx.lineWidth = 3.2;
    this.traceCrosshairBrackets(ctx, br, arm);
    ctx.stroke();

    ctx.strokeStyle = bracketColor;
    ctx.lineWidth = isOvercharge || hasShieldShatter ? 2 : 1.55;
    if (isOvercharge || player.gridTimeActive || hasShieldShatter) {
      ctx.shadowColor = isOvercharge || hasShieldShatter ? COLOR_CYAN : COLOR_GOLD;
      ctx.shadowBlur = hasShieldShatter ? 16 : 12;
    }
    this.traceCrosshairBrackets(ctx, br, arm);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Fine center pip
    ctx.fillStyle = isOvercharge
      ? COLOR_CYAN_HYPER
      : isOverheated
        ? COLOR_CRIMSON
        : player.gridTimeActive
          ? COLOR_GOLD
          : COLOR_CYAN;
    ctx.beginPath();
    ctx.arc(0, 0, isOvercharge ? 2.3 : 1.85, 0, Math.PI * 2);
    ctx.fill();

    const arcR = 27.5;

    // =========================================================================
    // CURVED LASER HEAT ARC (ONLY drawn when Active Thermal Vent is ON)
    // =========================================================================
    if (ventEnabled) {
      const arcStart = -Math.PI * 0.32; // heat = 1.0 (top-right)
      const arcEnd = Math.PI * 0.44;    // heat = 0.0 (bottom-right)
      const arcSpan = arcEnd - arcStart;
      const angleForHeat = (t: number): number => arcEnd - arcSpan * clamp(t, 0, 1);

      // Smoked dark backdrop track for high contrast over sunlit skies
      ctx.strokeStyle = 'rgba(4, 10, 20, 0.62)';
      ctx.lineWidth = 5;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.arc(0, 0, arcR, arcStart, arcEnd);
      ctx.stroke();

      // Track base stroke
      ctx.strokeStyle = 'rgba(238, 246, 255, 0.18)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, arcR, arcStart, arcEnd);
      ctx.stroke();

      if (isOvercharge) {
        // Shrinking hyper-cyan OVERCHARGE arc!
        const ovRatio = clamp(player.overchargeTimer / Math.max(0.5, this.maxOverchargeSeen), 0, 1);
        ctx.strokeStyle = COLOR_CYAN_HYPER;
        ctx.shadowColor = COLOR_CYAN;
        ctx.shadowBlur = 14;
        ctx.lineWidth = 3.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, arcR, angleForHeat(ovRatio), arcEnd);
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        const heat = clamp(player.laserHeat, 0, 1);
        const showSweetSpot = heat > 0.35 || isVentWindow;

        // Highlight [ventZoneMin..ventZoneMax] cyan sweet-spot notch on the arc!
        if (showSweetSpot && player.ventZoneMax > player.ventZoneMin) {
          const zTop = angleForHeat(player.ventZoneMax);
          const zBot = angleForHeat(player.ventZoneMin);
          const ventPulse = 0.72 + 0.28 * Math.sin(this.animClock * 18);

          ctx.save();
          ctx.strokeStyle = isVentWindow ? COLOR_CYAN_HYPER : 'rgba(56, 232, 255, 0.82)';
          ctx.shadowColor = COLOR_CYAN;
          ctx.shadowBlur = isVentWindow ? 14 : 6;
          ctx.lineWidth = isVentWindow ? 4.4 + ventPulse * 1.6 : 3.4;
          ctx.beginPath();
          ctx.arc(0, 0, arcR, zTop, zBot);
          ctx.stroke();

          // Crisp radial notch boundary ticks
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = isVentWindow ? '#ffffff' : COLOR_CYAN;
          for (const a of [zTop, zBot]) {
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * (arcR - 4.5), Math.sin(a) * (arcR - 4.5));
            ctx.lineTo(Math.cos(a) * (arcR + 4.5), Math.sin(a) * (arcR + 4.5));
            ctx.stroke();
          }
          ctx.restore();
        }

        // Active thermal fill
        if (heat > 0.01) {
          const heatAngle = angleForHeat(heat);
          const heatColor = isVentJam
            ? COLOR_AMBER
            : isVentWindow
              ? COLOR_CYAN_HYPER
              : player.laserOverheated
                ? COLOR_CRIMSON
                : heat > 0.72
                  ? COLOR_AMBER
                  : COLOR_CYAN;

          ctx.strokeStyle = heatColor;
          ctx.shadowColor = heatColor;
          ctx.shadowBlur = isVentWindow ? 10 : 6;
          ctx.lineWidth = 2.6;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(0, 0, arcR, heatAngle, arcEnd);
          ctx.stroke();

          // Bright heat needle pip so player can time the Gears-style sweet-spot tap!
          if (showSweetSpot) {
            const px = Math.cos(heatAngle) * arcR;
            const py = Math.sin(heatAngle) * arcR;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(px, py, isVentWindow ? 3.2 : 2.3, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.shadowBlur = 0;
        }
      }
    }

    // =========================================================================
    // LEFT OUTER ARC: GRID-TIME COUNTDOWN OR ACTIVE MANEUVER PROGRESS
    // =========================================================================
    const leftSpan = Math.PI * 0.56;
    if (this.mechanics.gridTime && player.gridTimeActive) {
      const gtRatio = clamp(player.gridTimeRemaining / Math.max(0.5, this.maxGridTimeSeen), 0, 1);
      ctx.strokeStyle = 'rgba(4, 10, 20, 0.55)';
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.arc(0, 0, arcR, Math.PI - leftSpan * 0.5, Math.PI + leftSpan * 0.5);
      ctx.stroke();

      ctx.strokeStyle = COLOR_GOLD;
      ctx.shadowColor = COLOR_GOLD;
      ctx.shadowBlur = 10;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, arcR, Math.PI - leftSpan * 0.5, Math.PI - leftSpan * 0.5 + leftSpan * gtRatio);
      ctx.stroke();
      ctx.shadowBlur = 0;
    } else if (player.activeManeuver !== 'none') {
      const mp = clamp(player.maneuverProgress, 0, 1);
      ctx.strokeStyle = COLOR_AMBER;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, arcR, Math.PI - leftSpan * 0.5, Math.PI - leftSpan * 0.5 + leftSpan * (1 - mp));
      ctx.stroke();
    }

    // =========================================================================
    // BELOW-RETICLE MICRO PROMPTS (Active Vent / Overcharge / Jam / Grid-Time)
    // =========================================================================
    if (isOvercharge) {
      this.drawPillBadge(
        ctx,
        0,
        40,
        `OVERCHARGE ${player.overchargeTimer.toFixed(1)}s`,
        COLOR_CYAN_HYPER,
        COLOR_CYAN,
        '700 10px "Rajdhani", sans-serif',
        7,
        15,
      );
    } else if (isVentJam) {
      this.drawPillBadge(
        ctx,
        0,
        40,
        'VENT JAM',
        COLOR_AMBER,
        'rgba(255, 176, 46, 0.85)',
        '700 10px "Rajdhani", sans-serif',
        7,
        15,
      );
    } else if (isVentWindow) {
      const flash = Math.sin(this.animClock * 20) > -0.25;
      this.drawPillBadge(
        ctx,
        0,
        40,
        'TAP FIRE · VENT',
        flash ? '#ffffff' : COLOR_CYAN_HYPER,
        COLOR_CYAN,
        '700 10.5px "Rajdhani", sans-serif',
        8,
        16,
      );
    } else if (ventEnabled && player.laserOverheated) {
      this.drawPillBadge(
        ctx,
        0,
        40,
        'THERMAL LIMIT',
        COLOR_CRIMSON,
        'rgba(255, 59, 78, 0.8)',
        '700 9.5px "Rajdhani", sans-serif',
        7,
        15,
      );
    } else if (this.mechanics.gridTime && player.gridTimeActive) {
      this.drawPillBadge(
        ctx,
        0,
        40,
        `GRID-TIME ${player.gridTimeRemaining.toFixed(1)}s`,
        COLOR_GOLD,
        'rgba(255, 212, 82, 0.85)',
        '700 10px "JetBrains Mono", monospace',
        7,
        15,
      );
    }

    // =========================================================================
    // ABOVE-RETICLE PROMPTS: ROLL TO DEFLECT + ARCADE-AEROSPACE CALLOUT BANNER
    // =========================================================================
    let topCursorY = -36;

    if (this.mechanics.perfectDeflect && player.threatIncoming) {
      const pulse = Math.sin(this.animClock * 20) > 0;
      this.drawPillBadge(
        ctx,
        0,
        topCursorY,
        'ROLL TO DEFLECT',
        pulse ? '#ffffff' : COLOR_CYAN_HYPER,
        pulse ? COLOR_AMBER : COLOR_CYAN,
        '700 11px "Rajdhani", sans-serif',
        9,
        18,
      );
      topCursorY -= 22;
    } else if (player.activeManeuver !== 'none') {
      const label =
        player.activeManeuver === 'loop'
          ? 'IMMELMANN LOOP'
          : player.activeManeuver === 'roll_left'
            ? 'BARREL ROLL L'
            : 'BARREL ROLL R';
      ctx.font = '700 9.5px "Rajdhani", sans-serif';
      ctx.fillStyle = COLOR_AMBER;
      ctx.textAlign = 'center';
      ctx.fillText(label, 0, topCursorY + 2);
      topCursorY -= 16;
    }

    // Punchy arcade-aerospace callout banner (PERFECT DEFLECT! +35 SHD, OVERCHARGE VENT!, STUCK!, EMP STUN!)
    if (player.calloutTimer > 0.01 && player.calloutText.length > 0) {
      const norm = clamp(player.calloutTimer / Math.max(0.5, this.maxCalloutSeen), 0, 1);
      const popIn = norm > 0.82 ? 1 + (norm - 0.82) * 1.15 : 1;
      const alpha = norm < 0.25 ? norm / 0.25 : 1;
      const rise = (1 - norm) * 7;
      const hex = calloutHex(player.calloutColor);

      ctx.save();
      ctx.translate(0, topCursorY - rise);
      ctx.scale(popIn, popIn);
      ctx.globalAlpha = clamp(alpha, 0, 1);
      this.drawPillBadge(
        ctx,
        0,
        0,
        player.calloutText,
        '#ffffff',
        hex,
        '700 12px "Rajdhani", sans-serif',
        11,
        20,
      );
      // Colored accent bar along left side of callout
      ctx.font = '700 12px "Rajdhani", sans-serif';
      const tw = ctx.measureText(player.calloutText).width + 22;
      ctx.fillStyle = hex;
      ctx.fillRect(-tw * 0.5, -10, 3, 20);
      ctx.restore();
    } else if (hasKill) {
      ctx.font = '700 10px "Rajdhani", sans-serif';
      ctx.fillStyle = COLOR_CRIMSON;
      ctx.textAlign = 'center';
      ctx.fillText('TARGET DESTROYED', 0, topCursorY + 2);
    }

    // Hit / Shield-Shatter / Kill confirmation X-ticks
    if (hasHit || hasKill || hasShieldShatter) {
      const shatterAlpha = hasShieldShatter
        ? clamp(this.crosshairShieldShatterTimer / 0.55, 0, 1)
        : 0;
      const alpha = clamp(
        Math.max(player.hitConfirmTimer, player.killConfirmTimer, shatterAlpha),
        0,
        1,
      );
      const inner = hasKill ? 7 : hasShieldShatter ? 7 : 6;
      const outer = hasKill
        ? 15 + (1 - alpha) * 6
        : hasShieldShatter
          ? 16 + (1 - shatterAlpha) * 8
          : 12 + (1 - alpha) * 3;
      ctx.strokeStyle = hasKill
        ? COLOR_CRIMSON
        : hasShieldShatter
          ? COLOR_CYAN_HYPER
          : COLOR_ICE;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = hasKill ? 2.4 : hasShieldShatter ? 2.6 : 1.7;
      ctx.shadowColor = hasKill ? COLOR_CRIMSON : COLOR_CYAN;
      ctx.shadowBlur = hasKill ? 10 : hasShieldShatter ? 14 : 5;
      ctx.beginPath();
      ctx.moveTo(-outer, -outer);
      ctx.lineTo(-inner, -inner);
      ctx.moveTo(outer, -outer);
      ctx.lineTo(inner, -inner);
      ctx.moveTo(outer, outer);
      ctx.lineTo(inner, inner);
      ctx.moveTo(-outer, outer);
      ctx.lineTo(-inner, inner);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  private traceCrosshairBrackets(ctx: CanvasRenderingContext2D, br: number, arm: number): void {
    ctx.beginPath();
    ctx.moveTo(-br, -br + arm);
    ctx.lineTo(-br, -br);
    ctx.lineTo(-br + arm, -br);

    ctx.moveTo(br - arm, -br);
    ctx.lineTo(br, -br);
    ctx.lineTo(br, -br + arm);

    ctx.moveTo(br, br - arm);
    ctx.lineTo(br, br);
    ctx.lineTo(br - arm, br);

    ctx.moveTo(-br + arm, br);
    ctx.lineTo(-br, br);
    ctx.lineTo(-br, br - arm);
  }

  private buildMarkup(): string {
    return `
      <!-- Full-screen reactive FX vignette -->
      <div class="hud-vignette" aria-hidden="true"></div>

      <!-- 8-9G Top Gun Peripheral Cockpit Strain Vignette -->
      <div class="hud-g-vignette" aria-hidden="true"></div>

      <!-- Active In-Flight HUD Layer -->
      <div class="hud-active-layer">
        <canvas class="hud-overlay-canvas" aria-hidden="true"></canvas>

        <!-- Top-Left: Compact 3D Tactical Radar -->
        <div class="hud-radar-wrap">
          <div class="hud-radar-shell">
            <canvas class="hud-radar-canvas" width="112" height="112"></canvas>
            <span class="hud-radar-north" aria-hidden="true">FWD</span>
          </div>
          <div class="hud-radar-caption">3D SCOPE · 1.2KM</div>
        </div>

        <!-- Top-Center: Mission Objective Strip / Ace Rival Boss Bar + Radio Comms -->
        <div class="hud-top-center">
          <div class="hud-mission-strip">
            <span class="hud-wave-badge">W1</span>

            <div class="hud-cruiser-block">
              <div class="hud-mini-header">
                <span class="hud-mini-label">CVN-77 REASONABLE FORCE</span>
                <span class="hud-cruiser-pct hud-mono">100%</span>
              </div>
              <div class="hud-bar-track hud-cruiser-track">
                <div class="hud-bar-fill hud-cruiser-fill"></div>
              </div>
            </div>

            <div class="hud-hostiles-block">
              <div class="hud-mini-header">
                <span class="hud-mini-label">HOSTILES</span>
                <span class="hud-hostiles-count hud-mono">3/3</span>
              </div>
              <div class="hud-hostiles-pips"></div>
            </div>

            <div class="hud-boss-block" style="display:none">
              <span class="hud-boss-name">ACE-1 UNSOLICITED ADVICE</span>
            </div>

            <div class="hud-sandbox-banner" style="display:none">
              <span class="hud-sandbox-dot"></span>
              <span>FLIGHT FEEL SANDBOX</span>
            </div>

            <span class="hud-score-readout hud-mono">00000</span>
          </div>

          <div class="hud-radio-banner" role="status" aria-live="polite">
            <div class="hud-mind-avatar" aria-hidden="true">
              <span class="hud-mind-orb"></span>
              <div class="hud-radio-waves">
                <span></span><span></span><span></span><span></span><span></span>
              </div>
            </div>
            <div class="hud-radio-body">
              <div class="hud-radio-header">
                <span class="hud-radio-speaker">SHIP MIND</span>
                <span class="hud-mind-tag hud-mono">AI LINK</span>
              </div>
              <div class="hud-radio-msg"></div>
            </div>
          </div>
        </div>

        <!-- Out-of-bounds tactical warning -->
        <div class="hud-oob-warning" role="alert">
          <span class="hud-oob-icon">▲</span>
          <span class="hud-oob-text">BOUNDARY WARNING — RETURN TO ORBITAL PERIMETER</span>
        </div>

        <!-- Planetary Low-Altitude PULL UP Warning -->
        <div class="hud-lowalt-warning" role="alert">
          <span class="hud-oob-icon">▲</span>
          <span>PULL UP // LOW ALT</span>
        </div>

        <!-- Expedition 33 Parry + Gears Active Reload RWR Timing Gauge -->
        <div class="hud-rwr-warning" role="alert" aria-live="assertive">
          <div class="hud-rwr-header">
            <span class="hud-rwr-text hud-mono">⚠ RADAR LOCK · PREPARE EVADE</span>
            <span class="hud-rwr-sub hud-mono"></span>
          </div>
          <div class="hud-rwr-track" aria-hidden="true">
            <div class="hud-rwr-fill"></div>
          </div>
          <div class="hud-parry-gauge" aria-hidden="true">
            <div class="hud-parry-lane">
              <div class="hud-parry-zone-good"></div>
              <div class="hud-parry-zone-perfect"></div>
              <div class="hud-parry-trail"></div>
              <div class="hud-parry-burst"></div>
              <div class="hud-parry-cursor"></div>
            </div>
            <div class="hud-parry-legend hud-mono">
              <span class="hud-parry-lbl-wait">WAIT</span>
              <span class="hud-parry-lbl-good">GOOD</span>
              <span class="hud-parry-lbl-perfect">★ PARRY</span>
            </div>
          </div>
        </div>

        <!-- Top-Right: Compact Flight Lab & Audio Controls -->
        <div class="hud-top-right">
          <button type="button" class="hud-icon-btn hud-btn-tune" title="Flight Feel Lab (T)">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
              <line x1="4" y1="6" x2="20" y2="6" />
              <circle cx="9" cy="6" r="2.2" fill="currentColor" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <circle cx="16" cy="12" r="2.2" fill="currentColor" />
              <line x1="4" y1="18" x2="20" y2="18" />
              <circle cx="11" cy="18" r="2.2" fill="currentColor" />
            </svg>
            <span>LAB</span>
          </button>
          <button type="button" class="hud-icon-btn hud-btn-fullscreen" style="display:none" title="Fullscreen" aria-label="Toggle Fullscreen">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 3 21 3 21 9" />
              <polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" />
              <line x1="3" y1="21" x2="10" y2="14" />
            </svg>
          </button>
          <button type="button" class="hud-icon-btn hud-btn-audio" title="Mute Audio" aria-pressed="false">
            <svg class="hud-audio-on" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path d="M18.8 5.8a9 9 0 0 1 0 12.4" />
            </svg>
            <svg class="hud-audio-off" style="display:none" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <line x1="22" y1="9" x2="16" y2="15" />
              <line x1="16" y1="9" x2="22" y2="15" />
            </svg>
          </button>
        </div>

        <!-- Bottom-Center: Halo-Style Shield + Hull + Boost + Mind Sync + Altimeter Telemetry -->
        <div class="hud-bottom-telemetry">
          <div class="hud-telem-row hud-shield-row">
            <div class="hud-telem-meta">
              <span class="hud-telem-label">SHIELD</span>
              <span class="hud-shield-status hud-mono">100%</span>
            </div>
            <div class="hud-bar-track hud-shield-track">
              <div class="hud-bar-fill hud-shield-fill"></div>
            </div>
          </div>

          <div class="hud-telem-row hud-hull-row">
            <div class="hud-telem-meta">
              <span class="hud-telem-label">HULL</span>
              <span class="hud-hull-value hud-mono">100%</span>
            </div>
            <div class="hud-bar-track hud-hull-track">
              <div class="hud-bar-fill hud-hull-fill"></div>
            </div>
          </div>

          <div class="hud-dual-micro-bars">
            <div class="hud-boost-track" title="Afterburner Boost">
              <div class="hud-bar-fill hud-boost-fill"></div>
            </div>
            <div class="hud-mind-micro-track" title="Ship Mind Sync (G)">
              <div class="hud-bar-fill hud-mind-micro-fill"></div>
            </div>
          </div>

          <div class="hud-telem-footer hud-mono">
            <span class="hud-telem-stat">SPD <strong class="hud-speed-val">056</strong></span>
            <span class="hud-telem-sep">·</span>
            <span class="hud-telem-stat"><strong class="hud-gforce-val">1.0G</strong></span>
            <span class="hud-telem-sep hud-alt-sep" style="display:none">·</span>
            <span class="hud-telem-stat hud-alt-stat" style="display:none">ALT <strong class="hud-alt-val">084m</strong></span>
            <span class="hud-telem-sep">·</span>
            <span class="hud-sfoil-val is-attack">X-ATK</span>
            <span class="hud-drift-pill">DRIFT</span>
          </div>
        </div>

        <!-- Landscape Dual-Thumb FPS Touch Controls -->
        <div class="touch-controls">
          <!-- Left Third: Dynamic Virtual Stick -->
          <div class="touch-stick-zone" data-touch="stick-zone">
            <div class="touch-stick-base" data-touch="stick-base">
              <div class="touch-stick-ring"></div>
              <div class="touch-stick-nub" data-touch="stick-nub"></div>
            </div>
          </div>

          <!-- Right Third: Ergonomic Thumb-Arc FPS Arsenal & Flight Cluster -->
          <div class="touch-right-cluster">
            <div class="touch-weapon-pill" role="group" aria-label="Special Ordnance Select">
              <button type="button" class="touch-pill-btn is-active" data-touch="special-limpet">
                <span>LMP</span>
                <em class="pill-ammo-lmp hud-mono">4</em>
              </button>
              <button type="button" class="touch-pill-btn is-ready" data-touch="special-emp">
                <span>EMP</span>
                <em class="pill-status-emp hud-mono">RDY</em>
              </button>
              <button type="button" class="touch-pill-btn" data-touch="special-bomb">
                <span>BMB</span>
                <em class="pill-ammo-bmb hud-mono">3</em>
              </button>
            </div>

            <div class="touch-action-arc">
              <button type="button" class="touch-btn touch-btn-grid" data-touch="grid">
                <span class="touch-grid-fill"></span>
                <span class="touch-grid-content">
                  <span class="touch-grid-label">MIND</span>
                  <span class="touch-grid-sub hud-mono">0%</span>
                </span>
              </button>

              <button type="button" class="touch-btn touch-btn-maneuver touch-btn-loop" data-touch="loop">
                <span class="touch-btn-label">LOOP</span>
              </button>

              <button type="button" class="touch-btn touch-btn-maneuver touch-btn-roll" data-touch="roll">
                <span class="touch-btn-label">ROLL</span>
              </button>

              <button type="button" class="touch-btn touch-btn-boost" data-touch="boost">
                <span class="touch-speed-chev" aria-hidden="true">▲▲</span>
                <span class="touch-btn-label">BST</span>
              </button>

              <button type="button" class="touch-btn touch-btn-special" data-touch="special">
                <span class="touch-spc-label">LMP</span>
                <span class="touch-spc-ammo hud-mono">4</span>
              </button>

              <button type="button" class="touch-btn touch-btn-drift" data-touch="drift">
                <span class="touch-speed-chev" aria-hidden="true">▼▼</span>
                <span class="touch-btn-label touch-drift-label">BRK</span>
              </button>

              <button type="button" class="touch-btn touch-btn-missile" data-touch="missile">
                <span class="touch-msl-paint-badge hud-mono">×0</span>
                <span class="touch-msl-hint">HOLD</span>
                <span class="touch-msl-row">
                  <span class="touch-msl-label">MSL</span>
                  <span class="touch-msl-ammo hud-mono">12</span>
                </span>
              </button>

              <button type="button" class="touch-btn touch-btn-fire" data-touch="fire">
                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8">
                  <circle cx="12" cy="12" r="7" />
                  <line x1="12" y1="2" x2="12" y2="6" />
                  <line x1="12" y1="18" x2="12" y2="22" />
                  <line x1="2" y1="12" x2="6" y2="12" />
                  <line x1="18" y1="12" x2="22" y2="12" />
                </svg>
                <span class="touch-btn-label touch-fire-label">FIRE</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Cinematic Title Overlay -->
      <div class="hud-title-overlay is-visible">
        <div class="hud-title-lockup">
          <div class="hud-title-eyebrow">
            <span class="hud-eyebrow-left">
              <span class="hud-mind-dot" aria-hidden="true"></span>
              <span>F-9X SUBTLETY OPTIONAL</span>
            </span>
            <button type="button" class="hud-pwa-pill" data-action="install-pwa" style="display:none">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3v12" />
                <polyline points="7 8 12 3 17 8" />
                <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
              </svg>
              <span>FULLSCREEN APP</span>
            </button>
          </div>
          <h1 class="hud-title-wordmark">WING</h1>
          <div class="hud-title-sub">F-9X VALKYRIE // EMBEDDED TACTICAL AI ONLINE</div>
          <p class="hud-title-premise">
            Challenge an enemy Ace 1-on-1 or defend carrier <strong>CVN-77 Reasonable Force</strong> with your embedded flight AI.
          </p>

          <!-- Arena Selector 2-Pill -->
          <div class="hud-arena-selector" role="group" aria-label="Select Combat Arena">
            <button type="button" class="hud-arena-pill is-active" data-title-arena="orbital" aria-pressed="true">
              <span class="hud-arena-name">ORBITAL SPACE</span>
              <span class="hud-arena-desc">Zero-G Carrier Intercept</span>
            </button>
            <button type="button" class="hud-arena-pill" data-title-arena="planetary" aria-pressed="false">
              <span class="hud-arena-name">PLANETARY CANYON</span>
              <span class="hud-arena-desc">Ocean Skim, Sea-Stacks &amp; Gravity</span>
            </button>
          </div>

          <div class="hud-title-actions">
            <button type="button" class="hud-cta hud-btn-primary hud-btn-duel" data-action="start-duel">
              1v1 ACE DUEL
            </button>
            <button type="button" class="hud-cta hud-btn-secondary" data-action="start-mission1">
              MISSION 1 · 4v1 SQUAD
            </button>
            <button type="button" class="hud-cta hud-btn-ghost hud-btn-tertiary" data-action="start-sandbox">
              SANDBOX
            </button>
          </div>

          <div class="hud-key-hints hud-mono">
            <span><kbd>WASD</kbd> Steer</span>
            <span><kbd>SPACE</kbd> Fire</span>
            <span><kbd>HOLD F</kbd> Swarm Missiles</span>
            <span><kbd>SHIFT</kbd> Boost</span>
            <span><kbd>C</kbd> Brake</span>
            <span><kbd>Q</kbd> Loop</span>
            <span><kbd>E</kbd> Roll</span>
            <span><kbd>T</kbd> Flight Lab</span>
          </div>
        </div>

        <div class="hud-version-bar" aria-label="Build version and update controls">
          <span class="hud-version-tag hud-mono">v0.9.5</span>
          <button type="button" class="hud-refresh-btn" data-action="refresh-app" title="Clear cache and reload latest build">
            <span class="refresh-glyph" aria-hidden="true">↻</span>
            <span class="hud-refresh-label">REFRESH</span>
          </button>
        </div>
      </div>

      <!-- iOS Fullscreen PWA Install Guide Modal -->
      <div class="hud-pwa-modal" role="dialog" aria-label="Install WING Fullscreen App">
        <div class="hud-pwa-card">
          <div class="hud-pwa-title">LAUNCH FULLSCREEN ON IPHONE</div>
          <ol class="hud-pwa-steps">
            <li>Tap Safari's <strong>Share</strong> button (square with upward arrow).</li>
            <li>Scroll down and tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.</li>
            <li>Open <strong>WING</strong> from your Home Screen for true edge-to-edge fullscreen with zero Safari bars and screen wake lock!</li>
          </ol>
          <button type="button" class="hud-cta hud-btn-primary" data-action="close-pwa-guide">
            GOT IT
          </button>
        </div>
      </div>

      <!-- Victory / Defeat Debrief Overlay -->
      <div class="hud-debrief-overlay">
        <div class="hud-debrief-card">
          <div class="hud-debrief-badge">WAVE 1 CLEARED</div>
          <h2 class="hud-debrief-title">INTERCEPT COMPLETE</h2>
          <p class="hud-debrief-sub">CVN-77 Reasonable Force perimeter held.</p>

          <div class="hud-debrief-stats">
            <div class="hud-stat-cell">
              <span class="hud-stat-label">KILLS</span>
              <strong class="hud-stat-val hud-mono" data-stat="kills">0</strong>
            </div>
            <div class="hud-stat-cell">
              <span class="hud-stat-label">TIME</span>
              <strong class="hud-stat-val hud-mono" data-stat="time">00:00</strong>
            </div>
            <div class="hud-stat-cell">
              <span class="hud-stat-label" data-stat-label="cruiser">CARRIER HULL</span>
              <strong class="hud-stat-val hud-mono" data-stat="cruiser">100%</strong>
            </div>
            <div class="hud-stat-cell">
              <span class="hud-stat-label">SCORE</span>
              <strong class="hud-stat-val hud-mono" data-stat="score">0</strong>
            </div>
          </div>

          <div class="hud-debrief-actions">
            <button type="button" class="hud-cta hud-btn-primary" data-action="next-wave">
              NEXT WAVE
            </button>
            <button type="button" class="hud-cta hud-btn-secondary" data-action="restart">
              REPLAY MISSION
            </button>
            <button type="button" class="hud-cta hud-btn-ghost" data-action="debrief-sandbox">
              FLIGHT SANDBOX
            </button>
            <button type="button" class="hud-cta hud-btn-ghost" data-action="return-title">
              MAIN MENU
            </button>
          </div>
        </div>
      </div>

      <!-- Portrait Orientation Hint (narrow mobile portrait only, dismissible) -->
      <div class="hud-portrait-hint" role="dialog" aria-label="Rotate device to landscape">
        <div class="hud-portrait-card">
          <div class="hud-rotate-icon" aria-hidden="true">
            <svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="14" y="6" width="20" height="34" rx="4" />
              <line x1="21" y1="35" x2="27" y2="35" />
              <path d="M38 14a16 16 0 0 1 4 14" stroke="#38e8ff" />
              <polyline points="42 24 42 29 37 28" stroke="#38e8ff" />
            </svg>
          </div>
          <div class="hud-portrait-title">ROTATE TO LANDSCAPE</div>
          <p class="hud-portrait-desc">
            F-9X Subtlety Optional avionics and dual-thumb flight controls are tuned for widescreen landscape combat.
          </p>
          <button type="button" class="hud-cta hud-btn-secondary" data-action="dismiss-portrait">
            FLY IN PORTRAIT
          </button>
        </div>
      </div>
    `;
  }
}
