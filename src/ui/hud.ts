import * as THREE from 'three';
import type {
  ControlInput,
  EnemySnapshot,
  GameMode,
  MissionPhase,
  MissionState,
  PickupSnapshot,
  PlayerState,
  TouchControlElements,
  WeaponType,
} from '../types';

export interface HUDCallbacks {
  onStartMission: (mode: GameMode) => void;
  onRestart: () => void;
  onNextWave: () => void;
  onToggleTuning: () => void;
  onToggleAudio: () => void;
}

const COLOR_ICE = '#eef6ff';
const COLOR_CYAN = '#38e8ff';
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

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function formatTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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

  // Canvases
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly radarCanvas: HTMLCanvasElement;
  private readonly radarCtx: CanvasRenderingContext2D;

  // Top-center mission strip
  private readonly cruiserBlock: HTMLElement;
  private readonly cruiserFill: HTMLElement;
  private readonly cruiserPct: HTMLElement;
  private readonly hostilesBlock: HTMLElement;
  private readonly hostilesPips: HTMLElement;
  private readonly hostilesCount: HTMLElement;
  private readonly sandboxBanner: HTMLElement;
  private readonly waveBadge: HTMLElement;
  private readonly scoreReadout: HTMLElement;

  // Radio comms & warnings
  private readonly radioBanner: HTMLElement;
  private readonly radioSpeakerEl: HTMLElement;
  private readonly radioMsgEl: HTMLElement;
  private readonly oobWarningEl: HTMLElement;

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
  private readonly boostFill: HTMLElement;
  private readonly speedValue: HTMLElement;
  private readonly gForceEl: HTMLElement;
  private readonly sFoilEl: HTMLElement;

  // Dynamic touch button sub-elements
  private readonly secondaryIconEl: HTMLElement;
  private readonly secondaryAmmoEl: HTMLElement;
  private readonly missilePillCount: HTMLElement;
  private readonly bombPillCount: HTMLElement;

  // Debrief elements
  private readonly debriefCard: HTMLElement;
  private readonly debriefBadge: HTMLElement;
  private readonly debriefTitle: HTMLElement;
  private readonly debriefSub: HTMLElement;
  private readonly debriefKills: HTMLElement;
  private readonly debriefTime: HTMLElement;
  private readonly debriefCruiser: HTMLElement;
  private readonly debriefScore: HTMLElement;
  private readonly debriefNextBtn: HTMLButtonElement;
  private readonly debriefRestartBtn: HTMLButtonElement;

  // Cached render state to minimize redundant DOM writes
  private overlayW = 0;
  private overlayH = 0;
  private overlayDpr = 1;
  private radarSize = 0;
  private radarDpr = 1;
  private lastPhase: MissionPhase | null = null;
  private lastMode: GameMode | null = null;
  private lastEnemiesTotal = -1;
  private lastEnemiesDestroyed = -1;
  private lastWeapon: WeaponType | null = null;
  private lastMissileAmmo = -1;
  private lastBombAmmo = -1;
  private lastRadioText = '';
  private lastRadioSpeaker = '';
  private lastRadioVisible = false;
  private lastOobVisible = false;
  private animClock = 0;
  private titleExplicitlyVisible = true;

  constructor(root: HTMLElement, callbacks: HUDCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.innerHTML = this.buildMarkup();

    this.activeLayer = this.q<HTMLElement>('.hud-active-layer');
    this.titleOverlay = this.q<HTMLElement>('.hud-title-overlay');
    this.debriefOverlay = this.q<HTMLElement>('.hud-debrief-overlay');
    this.portraitHint = this.q<HTMLElement>('.hud-portrait-hint');
    this.vignetteEl = this.q<HTMLElement>('.hud-vignette');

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

    // Mission strip
    this.cruiserBlock = this.q<HTMLElement>('.hud-cruiser-block');
    this.cruiserFill = this.q<HTMLElement>('.hud-cruiser-fill');
    this.cruiserPct = this.q<HTMLElement>('.hud-cruiser-pct');
    this.hostilesBlock = this.q<HTMLElement>('.hud-hostiles-block');
    this.hostilesPips = this.q<HTMLElement>('.hud-hostiles-pips');
    this.hostilesCount = this.q<HTMLElement>('.hud-hostiles-count');
    this.sandboxBanner = this.q<HTMLElement>('.hud-sandbox-banner');
    this.waveBadge = this.q<HTMLElement>('.hud-wave-badge');
    this.scoreReadout = this.q<HTMLElement>('.hud-score-readout');

    // Comms & OOB
    this.radioBanner = this.q<HTMLElement>('.hud-radio-banner');
    this.radioSpeakerEl = this.q<HTMLElement>('.hud-radio-speaker');
    this.radioMsgEl = this.q<HTMLElement>('.hud-radio-msg');
    this.oobWarningEl = this.q<HTMLElement>('.hud-oob-warning');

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
    this.boostFill = this.q<HTMLElement>('.hud-boost-fill');
    this.speedValue = this.q<HTMLElement>('.hud-speed-val');
    this.gForceEl = this.q<HTMLElement>('.hud-gforce-val');
    this.sFoilEl = this.q<HTMLElement>('.hud-sfoil-val');

    // Touch controls
    this.touchElements = {
      stickZone: this.q<HTMLElement>('[data-touch="stick-zone"]'),
      stickBase: this.q<HTMLElement>('[data-touch="stick-base"]'),
      stickNub: this.q<HTMLElement>('[data-touch="stick-nub"]'),
      fireBtn: this.q<HTMLElement>('[data-touch="fire"]'),
      secondaryBtn: this.q<HTMLElement>('[data-touch="secondary"]'),
      boostBtn: this.q<HTMLElement>('[data-touch="boost"]'),
      brakeBtn: this.q<HTMLElement>('[data-touch="brake"]'),
      loopBtn: this.q<HTMLElement>('[data-touch="loop"]'),
      rollBtn: this.q<HTMLElement>('[data-touch="roll"]'),
      weaponLaserBtn: this.q<HTMLElement>('[data-touch="weapon-laser"]'),
      weaponMissileBtn: this.q<HTMLElement>('[data-touch="weapon-missile"]'),
      weaponBombBtn: this.q<HTMLElement>('[data-touch="weapon-bomb"]'),
    };

    this.secondaryIconEl = this.q<HTMLElement>('.touch-ord-label');
    this.secondaryAmmoEl = this.q<HTMLElement>('.touch-ord-ammo');
    this.missilePillCount = this.q<HTMLElement>('.pill-ammo-msl');
    this.bombPillCount = this.q<HTMLElement>('.pill-ammo-bmb');

    // Debrief elements
    this.debriefCard = this.q<HTMLElement>('.hud-debrief-card');
    this.debriefBadge = this.q<HTMLElement>('.hud-debrief-badge');
    this.debriefTitle = this.q<HTMLElement>('.hud-debrief-title');
    this.debriefSub = this.q<HTMLElement>('.hud-debrief-sub');
    this.debriefKills = this.q<HTMLElement>('[data-stat="kills"]');
    this.debriefTime = this.q<HTMLElement>('[data-stat="time"]');
    this.debriefCruiser = this.q<HTMLElement>('[data-stat="cruiser"]');
    this.debriefScore = this.q<HTMLElement>('[data-stat="score"]');
    this.debriefNextBtn = this.q<HTMLButtonElement>('[data-action="next-wave"]');
    this.debriefRestartBtn = this.q<HTMLButtonElement>('[data-action="restart"]');

    // Wire UI actions
    this.q<HTMLButtonElement>('[data-action="start-mission1"]').addEventListener('click', () => {
      this.callbacks.onStartMission('mission1');
    });
    this.q<HTMLButtonElement>('[data-action="start-sandbox"]').addEventListener('click', () => {
      this.callbacks.onStartMission('sandbox');
    });
    this.q<HTMLButtonElement>('[data-action="debrief-sandbox"]').addEventListener('click', () => {
      this.callbacks.onStartMission('sandbox');
    });
    this.debriefNextBtn.addEventListener('click', () => {
      this.callbacks.onNextWave();
    });
    this.debriefRestartBtn.addEventListener('click', () => {
      this.callbacks.onRestart();
    });
    tuneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleTuning();
    });
    this.audioBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleAudio();
    });
    this.q<HTMLButtonElement>('[data-action="dismiss-portrait"]').addEventListener('click', () => {
      this.portraitHint.classList.add('is-dismissed');
    });

    this.resizeCanvases();
    this.showTitle(true);
  }

  public getTouchElements(): TouchControlElements {
    return this.touchElements;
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

  public update(
    player: PlayerState,
    mission: MissionState,
    enemies: EnemySnapshot[],
    pickups: PickupSnapshot[],
    camera: THREE.PerspectiveCamera,
    aimLeadWorld: THREE.Vector3 | null,
    input: ControlInput,
  ): void {
    this.animClock += 0.0167;
    this.resizeCanvases();

    // Sync phase visibility
    if (mission.phase !== this.lastPhase) {
      this.lastPhase = mission.phase;
      this.applyPhaseState(mission);
    }

    // Always keep title visibility consistent if mission is active
    const isFlight = mission.phase === 'active' && !this.titleExplicitlyVisible;

    // Update vignette flashes
    this.updateVignette(player, mission, isFlight);

    if (!isFlight) {
      // Clear overlay canvas when not actively flying
      this.overlayCtx.clearRect(0, 0, this.overlayW, this.overlayH);
      return;
    }

    // Update DOM telemetry & mission bar
    this.updateMissionStrip(mission);
    this.updateCommsAndWarnings(mission);
    this.updateBottomTelemetry(player);
    this.updateTouchButtonStates(player, input);

    // Draw 3D radar & screen-space avionics
    this.drawRadar(player, mission, enemies, pickups);
    this.drawOverlayAvionics(player, mission, enemies, pickups, camera, aimLeadWorld, input);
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
    this.debriefCard.classList.toggle('is-victory', isVictory);
    this.debriefCard.classList.toggle('is-defeat', !isVictory);

    const cruiserPct =
      mission.cruiserMaxHull > 0
        ? Math.max(0, Math.round((mission.cruiserHull / mission.cruiserMaxHull) * 100))
        : 0;

    if (isVictory) {
      this.debriefBadge.textContent = `WAVE ${mission.waveNumber} CLEARED // ORBITAL PERIMETER SECURE`;
      this.debriefTitle.textContent = 'INTERCEPT COMPLETE';
      this.debriefSub.textContent =
        'GSV Reasonable Force intact. All hostile raiders neutralized — rather tidily, if the Mind does say so.';
      this.debriefNextBtn.style.display = 'inline-flex';
      this.debriefRestartBtn.classList.remove('hud-btn-primary');
      this.debriefRestartBtn.classList.add('hud-btn-secondary');
    } else {
      const cruiserLost = mission.cruiserHull <= 0;
      this.debriefBadge.textContent = cruiserLost
        ? 'CRITICAL LOSS // GSV REASONABLE FORCE LOST'
        : 'MIND LINK SEVERED // ROU SUBTLETY OPTIONAL DOWN';
      this.debriefTitle.textContent = 'MISSION FAILED';
      this.debriefSub.textContent = cruiserLost
        ? 'GSV Reasonable Force suffered catastrophic hull breach. Regroup and launch intercept.'
        : 'ROU Subtlety Optional airframe lost in orbital combat. Re-deploying backup Mind-state.';
      this.debriefNextBtn.style.display = 'none';
      this.debriefRestartBtn.classList.remove('hud-btn-secondary');
      this.debriefRestartBtn.classList.add('hud-btn-primary');
    }

    this.debriefKills.textContent = String(mission.kills);
    this.debriefTime.textContent = formatTime(mission.elapsedSeconds);
    this.debriefCruiser.textContent = `${cruiserPct}%`;
    this.debriefScore.textContent = mission.score.toLocaleString('en-US');
  }

  private updateVignette(player: PlayerState, mission: MissionState, isFlight: boolean): void {
    if (!isFlight) {
      this.vignetteEl.style.setProperty('--shield-flash', '0');
      this.vignetteEl.style.setProperty('--damage-flash', '0');
      this.vignetteEl.style.setProperty('--repair-flash', '0');
      this.vignetteEl.style.setProperty('--g-stress', '0');
      this.vignetteEl.style.setProperty('--oob-pulse', '0');
      return;
    }
    const gStress = clamp((player.gForce - 3.2) / 4.3, 0, 1);
    const oobPulse = mission.outOfBoundsWarning
      ? 0.45 + 0.35 * Math.sin(this.animClock * 9)
      : 0;
    this.vignetteEl.style.setProperty('--shield-flash', clamp(player.shieldFlash, 0, 1).toFixed(3));
    this.vignetteEl.style.setProperty('--damage-flash', clamp(player.damageFlash, 0, 1).toFixed(3));
    this.vignetteEl.style.setProperty('--repair-flash', clamp(player.repairFlash, 0, 1).toFixed(3));
    this.vignetteEl.style.setProperty('--g-stress', gStress.toFixed(3));
    this.vignetteEl.style.setProperty('--oob-pulse', oobPulse.toFixed(3));
  }

  private updateMissionStrip(mission: MissionState): void {
    if (mission.mode !== this.lastMode) {
      this.lastMode = mission.mode;
      const isSandbox = mission.mode === 'sandbox';
      this.cruiserBlock.style.display = isSandbox ? 'none' : 'flex';
      this.hostilesBlock.style.display = isSandbox ? 'none' : 'flex';
      this.sandboxBanner.style.display = isSandbox ? 'flex' : 'none';
    }

    this.waveBadge.textContent =
      mission.mode === 'sandbox' ? 'SANDBOX' : `W${mission.waveNumber}`;
    this.scoreReadout.textContent = mission.score.toLocaleString('en-US').padStart(5, '0');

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

        // Rebuild compact hostile pips (only when count changes)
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

  private updateCommsAndWarnings(mission: MissionState): void {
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
  }

  private updateBottomTelemetry(player: PlayerState): void {
    const shieldRatio = player.maxShield > 0 ? clamp(player.shield / player.maxShield, 0, 1) : 0;
    const hullRatio = player.maxHull > 0 ? clamp(player.hull / player.maxHull, 0, 1) : 0;
    const boostRatio = clamp(player.boostEnergy / 100, 0, 1);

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

    const speedNum = Math.round(player.speed);
    this.speedValue.textContent = String(speedNum).padStart(3, '0');

    const gVal = Math.max(0, player.gForce);
    this.gForceEl.textContent = `${gVal.toFixed(1)}G`;
    this.gForceEl.classList.toggle('is-warn', gVal >= 3.2 && gVal < 5.5);
    this.gForceEl.classList.toggle('is-crit', gVal >= 5.5);

    this.sFoilEl.textContent = player.sFoilOpen > 0.5 ? 'X-ATK' : 'CRUISE';
    this.sFoilEl.classList.toggle('is-attack', player.sFoilOpen > 0.5);
  }

  private updateTouchButtonStates(player: PlayerState, input: ControlInput): void {
    // Active weapon pill highlights & ordnance button label
    if (
      player.activeWeapon !== this.lastWeapon ||
      player.missileAmmo !== this.lastMissileAmmo ||
      player.bombAmmo !== this.lastBombAmmo
    ) {
      this.lastWeapon = player.activeWeapon;
      this.lastMissileAmmo = player.missileAmmo;
      this.lastBombAmmo = player.bombAmmo;

      this.touchElements.weaponLaserBtn.classList.toggle('is-active', player.activeWeapon === 'laser');
      this.touchElements.weaponMissileBtn.classList.toggle('is-active', player.activeWeapon === 'missile');
      this.touchElements.weaponBombBtn.classList.toggle('is-active', player.activeWeapon === 'bomb');

      this.missilePillCount.textContent = String(player.missileAmmo);
      this.bombPillCount.textContent = String(player.bombAmmo);

      if (player.activeWeapon === 'bomb') {
        this.secondaryIconEl.textContent = 'BMB';
        this.secondaryAmmoEl.textContent = String(player.bombAmmo);
      } else {
        this.secondaryIconEl.textContent = 'MSL';
        this.secondaryAmmoEl.textContent = String(player.missileAmmo);
      }
    }

    const isLocked = player.lockTargetId !== null && player.lockProgress >= 1;
    const isLocking = player.lockTargetId !== null && player.lockProgress > 0 && player.lockProgress < 1;
    this.touchElements.secondaryBtn.classList.toggle('is-locked', isLocked);
    this.touchElements.secondaryBtn.classList.toggle('is-locking', isLocking);
    this.touchElements.fireBtn.classList.toggle('is-pressed', input.firePrimary);
    this.touchElements.fireBtn.classList.toggle('is-overheat', player.laserOverheated);
    this.touchElements.boostBtn.classList.toggle('is-pressed', input.boost);
    this.touchElements.brakeBtn.classList.toggle('is-pressed', input.brake);
    this.touchElements.loopBtn.classList.toggle('is-pressed', player.activeManeuver === 'loop');
    this.touchElements.rollBtn.classList.toggle(
      'is-pressed',
      player.activeManeuver === 'roll_left' || player.activeManeuver === 'roll_right',
    );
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
    bgGrad.addColorStop(0, 'rgba(20, 48, 72, 0.32)');
    bgGrad.addColorStop(1, 'rgba(4, 10, 20, 0.12)');
    ctx.fillStyle = bgGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Forward 64-deg sensor cone
    const coneHalf = (32 * Math.PI) / 180;
    const coneGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius);
    coneGrad.addColorStop(0, 'rgba(56, 232, 255, 0.20)');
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
    ctx.lineTo(
      cx + Math.sin(coneHalf) * radius,
      cy - Math.cos(coneHalf) * radius,
    );
    ctx.moveTo(cx, cy);
    ctx.lineTo(
      cx - Math.sin(coneHalf) * radius,
      cy - Math.cos(coneHalf) * radius,
    );
    ctx.stroke();

    // Inverse player orientation maps world deltas into ship-local coordinates:
    // Local +X = right, Local +Y = up, Local -Z = forward
    _qInvPlayer.copy(player.quaternion).invert();

    const plotBlip = (
      worldPos: THREE.Vector3,
      color: string,
      kind: 'enemy' | 'locked' | 'cruiser' | 'repair',
    ): void => {
      _vDelta.copy(worldPos).sub(player.position).applyQuaternion(_qInvPlayer);

      // Horizontal plane coords: rx = right (+X), rz = forward (-Z -> up on radar)
      const scale = (radius - 6) / RADAR_MAX_RANGE;
      let px = _vDelta.x * scale;
      let py = _vDelta.z * scale; // forward (-Z) => negative py (up)

      const planarDist = Math.hypot(px, py);
      const maxPlanar = radius - 6;
      if (planarDist > maxPlanar && planarDist > 0.001) {
        const s = maxPlanar / planarDist;
        px *= s;
        py *= s;
      }

      // Vertical height offset (3D stalk): positive local Y = above ship -> stalk goes UP
      const hStalk = clamp((_vDelta.y / (RADAR_MAX_RANGE * 0.55)) * (radius * 0.34), -14, 14);
      const baseX = cx + px;
      const baseY = cy + py;
      const dotY = baseY - hStalk;

      // Height stalk line & plane foot tick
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
      } else {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(baseX, dotY, kind === 'locked' ? 3 : 2.3, 0, Math.PI * 2);
        ctx.fill();

        if (kind === 'locked') {
          const pulse = 5 + Math.sin(this.animClock * 10) * 1.2;
          ctx.strokeStyle = COLOR_AMBER;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(baseX, dotY, pulse, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    };

    // Plot UNS Valiant
    if (mission.mode === 'mission1' && mission.cruiserHull > 0) {
      plotBlip(mission.cruiserPosition, COLOR_CYAN, 'cruiser');
    }

    // Plot repair pickups
    for (let i = 0; i < pickups.length; i++) {
      plotBlip(pickups[i].position, COLOR_EMERALD, 'repair');
    }

    // Plot alive enemies
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      const isLocked = player.lockTargetId === e.id;
      plotBlip(e.position, isLocked ? COLOR_AMBER : COLOR_CRIMSON, isLocked ? 'locked' : 'enemy');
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

    // 1. Subtle friendly marker for UNS Valiant
    if (mission.mode === 'mission1' && mission.cruiserHull > 0) {
      this.drawCruiserMarker(ctx, mission.cruiserPosition, player.position, camera, w, h);
    }

    // 2. Emerald repair pickup markers
    for (let i = 0; i < pickups.length; i++) {
      this.drawPickupMarker(ctx, pickups[i], player.position, camera, w, h);
    }

    // 3. Enemy target brackets, missile lock diamond & off-screen edge chevrons
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.alive) continue;
      const isLockTarget = player.lockTargetId === enemy.id;
      this.drawEnemyMarker(
        ctx,
        enemy,
        isLockTarget,
        isLockTarget ? player.lockProgress : 0,
        camera,
        w,
        h,
      );
    }

    // 4. Center dynamic reticle & laser heat arc
    const retX = w * 0.5 + input.stickX * Math.min(34, w * 0.032);
    const retY = h * 0.5 - input.stickY * Math.min(26, h * 0.042);

    // 5. Lead aim pip & predictor tether
    if (aimLeadWorld) {
      this.drawLeadPip(ctx, aimLeadWorld, retX, retY, camera, w, h);
    }

    this.drawCenterReticle(ctx, retX, retY, player);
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
      // Flip vector around screen center so off-screen chevron points the right turn direction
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

    // Intersect ray with super-ellipse / safe box margin
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const tx = Math.abs(cos) > 0.0001 ? rx / Math.abs(cos) : 1e6;
    const ty = Math.abs(sin) > 0.0001 ? ry / Math.abs(sin) : 1e6;
    const t = Math.min(tx, ty);

    let ex = cx + cos * t;
    let ey = cy + sin * t;

    // Keep bottom-center off-screen arrows clear of the Shield/Hull telemetry bar
    const telemetryHalfW = Math.min(170, w * 0.2);
    if (ey > h - 104 && Math.abs(ex - cx) < telemetryHalfW) {
      ey = h - 104;
    }

    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(angle);

    // Outer chevron arrow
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
      ctx.fillStyle = 'rgba(4, 9, 18, 0.72)';
      const tw = ctx.measureText(label).width + 8;
      ctx.fillRect(lx - tw * 0.5, ly - 7, tw, 14);
      ctx.fillStyle = color;
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
  }

  private drawEnemyMarker(
    ctx: CanvasRenderingContext2D,
    enemy: EnemySnapshot,
    isLockTarget: boolean,
    lockProgress: number,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): void {
    const p = this.projectToScreen(enemy.position, camera, w, h);
    const distM = Math.round(enemy.distanceToPlayer);

    if (!p.onScreen) {
      this.drawEdgeChevron(
        ctx,
        p.x,
        p.y,
        w,
        h,
        isLockTarget ? COLOR_AMBER : COLOR_CRIMSON,
        `${distM}m`,
        10,
      );
      return;
    }

    const x = p.x;
    const y = p.y;
    const locked = isLockTarget && lockProgress >= 1;
    const baseColor = enemy.aiState === 'strafe_cruiser' ? COLOR_AMBER : COLOR_CRIMSON;
    const r = clamp(24 - enemy.distanceToPlayer * 0.012, 13, 22);

    ctx.save();

    // Open tactical diamond bracket
    ctx.strokeStyle = locked ? COLOR_CRIMSON : baseColor;
    ctx.lineWidth = locked ? 1.8 : 1.35;
    ctx.shadowColor = locked ? COLOR_CRIMSON : baseColor;
    ctx.shadowBlur = locked ? 10 : 4;

    const gap = r * 0.42;
    ctx.beginPath();
    // Top vertex
    ctx.moveTo(x - gap, y - r + gap);
    ctx.lineTo(x, y - r);
    ctx.lineTo(x + gap, y - r + gap);
    // Right vertex
    ctx.moveTo(x + r - gap, y - gap);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x + r - gap, y + gap);
    // Bottom vertex
    ctx.moveTo(x + gap, y + r - gap);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - gap, y + r - gap);
    // Left vertex
    ctx.moveTo(x - r + gap, y + gap);
    ctx.lineTo(x - r, y);
    ctx.lineTo(x - r + gap, y - gap);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Animated missile lock diamond
    if (isLockTarget && lockProgress > 0.01) {
      const lp = clamp(lockProgress, 0, 1);
      const lockR = locked ? r + 5 : r + 26 * (1 - lp) + 4;
      const rot = locked ? Math.PI * 0.25 : (1 - lp) * Math.PI * 1.4 + this.animClock * 1.6;
      const lockColor = locked ? COLOR_CRIMSON : COLOR_AMBER;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.strokeStyle = lockColor;
      ctx.lineWidth = locked ? 2 : 1.5;
      ctx.shadowColor = lockColor;
      ctx.shadowBlur = locked ? 12 : 6;

      if (!locked) {
        ctx.setLineDash([6, 4]);
      }
      ctx.strokeRect(-lockR * 0.72, -lockR * 0.72, lockR * 1.44, lockR * 1.44);
      ctx.setLineDash([]);
      ctx.restore();

      if (locked) {
        ctx.font = '700 10px "Rajdhani", sans-serif';
        ctx.fillStyle = COLOR_CRIMSON;
        ctx.textAlign = 'center';
        ctx.fillText('LOCK', x, y - r - 21);
      }
    }

    // Callsign + distance label with crisp smoked backing pill
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    const tagText = `${enemy.name}  ${distM}m`;
    const tagW = ctx.measureText(tagText).width + 10;
    ctx.fillStyle = 'rgba(4, 9, 18, 0.68)';
    ctx.fillRect(x - tagW * 0.5, y - r - 17, tagW, 14);
    ctx.fillStyle = 'rgba(238, 246, 255, 0.96)';
    ctx.fillText(tagText, x, y - r - 7);

    // Micro shield & hull bars below diamond
    const barW = 34;
    const bx = x - barW * 0.5;
    const by = y + r + 5;

    if (enemy.maxShield > 0) {
      const sRatio = clamp(enemy.shield / enemy.maxShield, 0, 1);
      ctx.fillStyle = 'rgba(6, 12, 22, 0.65)';
      ctx.fillRect(bx, by, barW, 2.5);
      if (sRatio > 0) {
        ctx.fillStyle = COLOR_CYAN;
        ctx.fillRect(bx, by, barW * sRatio, 2.5);
      }
    }

    const hRatio = enemy.maxHp > 0 ? clamp(enemy.hp / enemy.maxHp, 0, 1) : 0;
    const hy = enemy.maxShield > 0 ? by + 4 : by;
    ctx.fillStyle = 'rgba(6, 12, 22, 0.65)';
    ctx.fillRect(bx, hy, barW, 3);
    ctx.fillStyle = hRatio > 0.35 ? baseColor : COLOR_CRIMSON;
    ctx.fillRect(bx, hy, barW * hRatio, 3);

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

    // Octagonal repair badge
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.stroke();

    // Plus cross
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
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = COLOR_CYAN;
    ctx.lineWidth = 1.2;

    // Subtle friendly chevron-bracket above cruiser
    ctx.beginPath();
    ctx.moveTo(x - 10, y - 4);
    ctx.lineTo(x, y - 12);
    ctx.lineTo(x + 10, y - 4);
    ctx.stroke();

    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.fillStyle = COLOR_CYAN;
    ctx.textAlign = 'center';
    ctx.fillText(`GSV REASONABLE FORCE ${distM}m`, x, y - 16);
    ctx.restore();
  }

  private drawLeadPip(
    ctx: CanvasRenderingContext2D,
    aimLeadWorld: THREE.Vector3,
    retX: number,
    retY: number,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): void {
    const p = this.projectToScreen(aimLeadWorld, camera, w, h);
    if (!p.onScreen) return;

    const dx = p.x - retX;
    const dy = p.y - retY;
    const dist = Math.hypot(dx, dy);
    const aligned = dist < 24;
    const color = aligned ? COLOR_CYAN : 'rgba(238, 246, 255, 0.85)';

    ctx.save();
    // Faint dashed tether line between center reticle and lead pip
    if (dist > 28 && dist < 340) {
      ctx.strokeStyle = aligned ? 'rgba(56, 232, 255, 0.42)' : 'rgba(238, 246, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(retX + (dx / dist) * 20, retY + (dy / dist) * 20);
      ctx.lineTo(p.x - (dx / dist) * 12, p.y - (dy / dist) * 12);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Glowing lead circle
    ctx.strokeStyle = color;
    ctx.lineWidth = aligned ? 1.8 : 1.3;
    ctx.shadowColor = COLOR_CYAN;
    ctx.shadowBlur = aligned ? 12 : 5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, aligned ? 9.5 : 8, 0, Math.PI * 2);
    ctx.stroke();

    // Inner dot
    ctx.fillStyle = aligned ? COLOR_CYAN : COLOR_ICE;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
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

    // Subtle artificial bank horizon ticks
    ctx.save();
    ctx.rotate(-player.bankAngle * 0.45);
    ctx.strokeStyle = 'rgba(238, 246, 255, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-36, 0);
    ctx.lineTo(-27, 0);
    ctx.moveTo(27, 0);
    ctx.lineTo(36, 0);
    ctx.stroke();
    ctx.restore();

    // Open aerospace bracket crosshair
    const br = 18;
    const arm = 6;
    ctx.strokeStyle = player.laserOverheated
      ? COLOR_CRIMSON
      : hasKill
        ? COLOR_CRIMSON
        : 'rgba(238, 246, 255, 0.88)';
    ctx.lineWidth = 1.5;

    ctx.beginPath();
    // Top-left bracket
    ctx.moveTo(-br, -br + arm);
    ctx.lineTo(-br, -br);
    ctx.lineTo(-br + arm, -br);
    // Top-right bracket
    ctx.moveTo(br - arm, -br);
    ctx.lineTo(br, -br);
    ctx.lineTo(br, -br + arm);
    // Bottom-right bracket
    ctx.moveTo(br, br - arm);
    ctx.lineTo(br, br);
    ctx.lineTo(br - arm, br);
    // Bottom-left bracket
    ctx.moveTo(-br + arm, br);
    ctx.lineTo(-br, br);
    ctx.lineTo(-br, br - arm);
    ctx.stroke();

    // Fine center pip
    ctx.fillStyle = player.laserOverheated ? COLOR_CRIMSON : COLOR_CYAN;
    ctx.beginPath();
    ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Laser heat curved arcs (right & left outer arcs)
    const heat = clamp(player.laserHeat, 0, 1);
    const arcR = 26;
    const span = Math.PI * 0.46;

    // Track arc
    ctx.strokeStyle = 'rgba(238, 246, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, arcR, -span * 0.5, span * 0.5);
    ctx.stroke();

    if (heat > 0.01) {
      const heatColor = player.laserOverheated
        ? COLOR_CRIMSON
        : heat > 0.72
          ? COLOR_AMBER
          : COLOR_CYAN;
      ctx.strokeStyle = heatColor;
      ctx.shadowColor = heatColor;
      ctx.shadowBlur = 6;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, arcR, span * 0.5 - span * heat, span * 0.5);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    if (player.laserOverheated) {
      ctx.font = '700 9.5px "Rajdhani", sans-serif';
      ctx.fillStyle = COLOR_CRIMSON;
      ctx.textAlign = 'center';
      ctx.fillText('THERMAL LIMIT', 0, 38);
    }

    // Active maneuver progress arc (left side)
    if (player.activeManeuver !== 'none') {
      const mp = clamp(player.maneuverProgress, 0, 1);
      ctx.strokeStyle = COLOR_AMBER;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, arcR, Math.PI - span * 0.5, Math.PI - span * 0.5 + span * (1 - mp));
      ctx.stroke();

      ctx.font = '700 9.5px "Rajdhani", sans-serif';
      ctx.fillStyle = COLOR_AMBER;
      ctx.textAlign = 'center';
      const label =
        player.activeManeuver === 'loop'
          ? 'IMMELMANN LOOP'
          : player.activeManeuver === 'roll_left'
            ? 'BARREL ROLL L'
            : 'BARREL ROLL R';
      ctx.fillText(label, 0, -34);
    }

    // Hit / Kill confirmation X-ticks
    if (hasHit || hasKill) {
      const alpha = clamp(Math.max(player.hitConfirmTimer, player.killConfirmTimer), 0, 1);
      const inner = hasKill ? 7 : 6;
      const outer = hasKill ? 15 + (1 - alpha) * 6 : 12 + (1 - alpha) * 3;
      ctx.strokeStyle = hasKill ? COLOR_CRIMSON : COLOR_ICE;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = hasKill ? 2.4 : 1.7;
      ctx.shadowColor = hasKill ? COLOR_CRIMSON : COLOR_CYAN;
      ctx.shadowBlur = hasKill ? 10 : 5;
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

      if (hasKill) {
        ctx.font = '700 10px "Rajdhani", sans-serif';
        ctx.fillStyle = COLOR_CRIMSON;
        ctx.textAlign = 'center';
        ctx.fillText('TARGET DESTROYED', 0, -33);
      }
    }

    ctx.restore();
  }

  private buildMarkup(): string {
    return `
      <!-- Full-screen reactive FX vignette -->
      <div class="hud-vignette" aria-hidden="true"></div>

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

        <!-- Top-Center: Mission Objective Strip + Collapsible Radio Comms -->
        <div class="hud-top-center">
          <div class="hud-mission-strip">
            <span class="hud-wave-badge">W1</span>

            <div class="hud-cruiser-block">
              <div class="hud-mini-header">
                <span class="hud-mini-label">GSV REASONABLE FORCE</span>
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
          <span>BOUNDARY WARNING — RETURN TO ORBITAL PERIMETER</span>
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

        <!-- Bottom-Center: Halo-Style Shield + Hull + Boost Telemetry -->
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

          <div class="hud-boost-track">
            <div class="hud-bar-fill hud-boost-fill"></div>
          </div>

          <div class="hud-telem-footer hud-mono">
            <span class="hud-telem-stat">SPD <strong class="hud-speed-val">084</strong></span>
            <span class="hud-telem-sep">·</span>
            <span class="hud-telem-stat"><strong class="hud-gforce-val">1.0G</strong></span>
            <span class="hud-telem-sep">·</span>
            <span class="hud-sfoil-val is-attack">X-ATK</span>
          </div>
        </div>

        <!-- Landscape Dual-Thumb Touch Controls -->
        <div class="touch-controls">
          <!-- Left Third: Dynamic Virtual Stick -->
          <div class="touch-stick-zone" data-touch="stick-zone">
            <div class="touch-stick-base" data-touch="stick-base">
              <div class="touch-stick-ring"></div>
              <div class="touch-stick-nub" data-touch="stick-nub"></div>
            </div>
          </div>

          <!-- Right Third: Ergonomic Thumb-Arc Flight & Weapons Cluster -->
          <div class="touch-right-cluster">
            <div class="touch-weapon-pill" role="group" aria-label="Weapon Select">
              <button type="button" class="touch-pill-btn is-active" data-touch="weapon-laser">
                <span>LSR</span>
              </button>
              <button type="button" class="touch-pill-btn" data-touch="weapon-missile">
                <span>MSL</span>
                <em class="pill-ammo-msl hud-mono">6</em>
              </button>
              <button type="button" class="touch-pill-btn" data-touch="weapon-bomb">
                <span>BMB</span>
                <em class="pill-ammo-bmb hud-mono">3</em>
              </button>
            </div>

            <div class="touch-action-arc">
              <button type="button" class="touch-btn touch-btn-maneuver touch-btn-loop" data-touch="loop">
                <span class="touch-btn-label">LOOP</span>
              </button>
              <button type="button" class="touch-btn touch-btn-maneuver touch-btn-roll" data-touch="roll">
                <span class="touch-btn-label">ROLL</span>
              </button>
              <button type="button" class="touch-btn touch-btn-boost" data-touch="boost">
                <span class="touch-btn-label">BST</span>
              </button>
              <button type="button" class="touch-btn touch-btn-brake" data-touch="brake">
                <span class="touch-btn-label">BRK</span>
              </button>
              <button type="button" class="touch-btn touch-btn-secondary" data-touch="secondary">
                <span class="touch-ord-label">MSL</span>
                <span class="touch-ord-ammo hud-mono">6</span>
              </button>
              <button type="button" class="touch-btn touch-btn-fire" data-touch="fire">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8">
                  <circle cx="12" cy="12" r="7" />
                  <line x1="12" y1="2" x2="12" y2="6" />
                  <line x1="12" y1="18" x2="12" y2="22" />
                  <line x1="2" y1="12" x2="6" y2="12" />
                  <line x1="18" y1="12" x2="22" y2="12" />
                </svg>
                <span class="touch-btn-label">FIRE</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Cinematic Title Overlay -->
      <div class="hud-title-overlay is-visible">
        <div class="hud-title-lockup">
          <div class="hud-title-eyebrow">
            <span class="hud-mind-dot" aria-hidden="true"></span>
            <span>ROU SUBTLETY OPTIONAL</span>
          </div>
          <h1 class="hud-title-wordmark">WING</h1>
          <div class="hud-title-sub">VX-9 VALKYRIE // EMBEDDED SHIP MIND ONLINE</div>
          <p class="hud-title-premise">
            Defend <strong>GSV Reasonable Force</strong> from 3 incoming raiders with your embedded Ship Mind.
          </p>
          <div class="hud-title-actions">
            <button type="button" class="hud-cta hud-btn-primary" data-action="start-mission1">
              LAUNCH MISSION 1
            </button>
            <button type="button" class="hud-cta hud-btn-secondary" data-action="start-sandbox">
              FLIGHT FEEL SANDBOX
            </button>
          </div>
          <div class="hud-key-hints hud-mono">
            <span><kbd>WASD</kbd> STEER</span>
            <span><kbd>SPACE</kbd> FIRE</span>
            <span><kbd>F</kbd> ORDNANCE</span>
            <span><kbd>SHIFT</kbd> BOOST</span>
            <span><kbd>Q</kbd> LOOP</span>
            <span><kbd>E</kbd> ROLL</span>
            <span><kbd>T</kbd> LAB</span>
          </div>
        </div>
      </div>

      <!-- Victory / Defeat Debrief Overlay -->
      <div class="hud-debrief-overlay">
        <div class="hud-debrief-card">
          <div class="hud-debrief-badge">WAVE 1 CLEARED</div>
          <h2 class="hud-debrief-title">INTERCEPT COMPLETE</h2>
          <p class="hud-debrief-sub">GSV Reasonable Force perimeter held.</p>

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
              <span class="hud-stat-label">GSV HULL</span>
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
            ROU Subtlety Optional avionics and dual-thumb flight controls are tuned for widescreen landscape combat.
          </p>
          <button type="button" class="hud-cta hud-btn-secondary" data-action="dismiss-portrait">
            FLY IN PORTRAIT
          </button>
        </div>
      </div>
    `;
  }
}
