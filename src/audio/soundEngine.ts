type AudioContextConstructor = typeof AudioContext;

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: AudioContextConstructor;
}

interface ReadyAudio {
  ctx: AudioContext;
  dest: AudioNode;
  now: number;
}

/**
 * Fast Padé rational tanh approximation (~20x faster than Math.tanh, max error < 0.004).
 */
function fastTanh(x: number): number {
  if (x >= 3) return 1;
  if (x <= -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

/**
 * Fast wrapped sine approximation for variable-frequency oscillators (range-reduces any radians).
 */
const INV_TWO_PI = 1 / (Math.PI * 2);
function fastSin(rad: number): number {
  let x = rad * INV_TWO_PI;
  x = (x - Math.floor(x)) * 2 - 1; // [-1, 1)
  const y = 4 * x * (1 - (x < 0 ? -x : x));
  return 0.225 * (y * (y < 0 ? -y : y) - y) + y;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private engineBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private reverbReturn: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private punchBell: BiquadFilterNode | null = null;
  private presenceShelf: BiquadFilterNode | null = null;
  private saturator: WaveShaperNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  // Pre-baked 48kHz-grade physical stereo PCM AudioBuffer banks (synthesized once in unlock())
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private missileLaunchBufs: AudioBuffer[] = [];
  private explosionBufs: AudioBuffer[] = [];
  private laserBufs: AudioBuffer[] = [];
  private enemyLaserBufs: AudioBuffer[] = [];
  private shieldShatterBuf: AudioBuffer | null = null;
  private playerShieldHitBufs: AudioBuffer[] = [];
  private playerShieldBreakBuf: AudioBuffer | null = null;
  private playerHullHitBufs: AudioBuffer[] = [];
  private enemyShieldHitBufs: AudioBuffer[] = [];
  private enemyShieldBreakFlareBuf: AudioBuffer | null = null;
  private hitConfirmHullBufs: AudioBuffer[] = [];
  private hitConfirmKillBuf: AudioBuffer | null = null;
  private shieldRechargeBuf: AudioBuffer | null = null;
  private maneuverRollBuf: AudioBuffer | null = null;
  private maneuverLoopBuf: AudioBuffer | null = null;
  private threatWarningBuf: AudioBuffer | null = null;
  private parryCueBuf: AudioBuffer | null = null;
  private perfectParryBuf: AudioBuffer | null = null;
  private ventJamBuf: AudioBuffer | null = null;
  private ventSuccessBuf: AudioBuffer | null = null;
  private pickupBuf: AudioBuffer | null = null;
  private bombDropBuf: AudioBuffer | null = null;
  private empBlastBuf: AudioBuffer | null = null;
  private limpetStickBuf: AudioBuffer | null = null;
  private limpetTickBuf: AudioBuffer | null = null;
  private gridEnterBuf: AudioBuffer | null = null;
  private gridExitBuf: AudioBuffer | null = null;
  private lockApproachBuf: AudioBuffer | null = null;
  private lockAcquiredBuf: AudioBuffer | null = null;
  private paintLockBuf: AudioBuffer | null = null;
  private paintFullChordBuf: AudioBuffer | null = null;
  private ionEngineBuf: AudioBuffer | null = null;
  private afterburnerIgniteBuf: AudioBuffer | null = null;

  // Continuous sci-fi Space-Fighter Ion-Drive engine rig (PCM loop + plasma wash + high-G shear)
  private ionSource: AudioBufferSourceNode | null = null;
  private ionFormantFilter: BiquadFilterNode | null = null;
  private ionLpFilter: BiquadFilterNode | null = null;
  private ionGain: GainNode | null = null;
  private ionReverbTap: GainNode | null = null;

  private plasmaSource: AudioBufferSourceNode | null = null;
  private plasmaFilter: BiquadFilterNode | null = null;
  private plasmaGain: GainNode | null = null;
  private plasmaAirFilter: BiquadFilterNode | null = null;
  private plasmaAirGain: GainNode | null = null;

  private gRushSource: AudioBufferSourceNode | null = null;
  private gRushFilter: BiquadFilterNode | null = null;
  private gRushGain: GainNode | null = null;
  private gHarmOsc: OscillatorNode | null = null;
  private gHarmGain: GainNode | null = null;

  private enabled = true;
  private unlocked = false;
  private wasBoosting = false;
  private laserSide = 1;
  private explosionCycle = 0;
  private playerHitCycle = 0;

  // Lightweight rate-limiters to keep overlapping combat audio crisp and punchy
  private lastEnemyLaserAt = 0;
  private lastEnemyShieldHitAt = 0;
  private lastEnemyShieldBreakAt = 0;
  private lastPlayerShieldHitAt = 0;
  private lastPlayerHullHitAt = 0;
  private lastExplosionAt = 0;
  private lastMissileImpactAt = 0;
  private lastHitConfirmAt = 0;
  private lastManeuverAt = 0;
  private lastThreatWarningAt = 0;
  private lastDriftAt = 0;
  private lastRwrAt = 0;
  private rwrHighTone = false;
  private lastMissileFlybyAt = 0;
  private lastBoostIgnitionAt = 0;
  private lastParryCueAt = 0;

  private iosHardwareWarmed = false;

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    try {
      // iOS 17+/18+ Safari & PWAs default Web Audio to 'ambient' (muted when hardware Silent Switch is on).
      // Setting audioSession.type = 'playback' ONLY while foregrounded lets game SFX play even on Silent Mode;
      // suspendForBackground() drops it back to 'ambient' on hide/close so iOS clears the Now Playing widget.
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (this.enabled && nav.audioSession && nav.audioSession.type !== 'playback') {
        try {
          nav.audioSession.type = 'playback';
        } catch {
          // Ignore if browser rejects audioSession mutation
        }
      }
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
        } catch {
          // Ignore
        }
      }

      if (this.ctx && this.ctx.state === 'closed') {
        this.ctx = null;
        this.masterGain = null;
        this.dryBus = null;
        this.engineBus = null;
        this.reverbSend = null;
        this.reverbReturn = null;
        this.convolver = null;
        this.ionGain = null;
        this.plasmaGain = null;
        this.plasmaAirGain = null;
        this.gRushGain = null;
        this.gHarmGain = null;
        this.unlocked = false;
      }

      if (!this.ctx) {
        const win = window as WindowWithWebkitAudio;
        const AudioCtx = window.AudioContext ?? win.webkitAudioContext;
        if (!AudioCtx) return;

        const ctx = new AudioCtx();
        this.ctx = ctx;

        // Master Bus tuned for BOTH iPhone speakers & studio headphones:
        // [dryBus / engineBus / reverbReturn] -> masterGain
        //   -> punchBell (+3.0dB @ 125Hz, Q 1.1: psychoacoustic mobile chest-punch without mud!)
        //   -> presenceShelf (+2.5dB @ 3.4kHz: crisp transient bite & metallic shimmer)
        //   -> warm saturator (tanh soft-clip glue)
        //   -> clean mastering DynamicsCompressorNode -> destination
        this.masterGain = ctx.createGain();
        this.masterGain.gain.value = this.enabled ? 0.88 : 0;

        this.punchBell = ctx.createBiquadFilter();
        this.punchBell.type = 'peaking';
        this.punchBell.frequency.value = 125;
        this.punchBell.Q.value = 1.1;
        this.punchBell.gain.value = 3.0;

        this.presenceShelf = ctx.createBiquadFilter();
        this.presenceShelf.type = 'highshelf';
        this.presenceShelf.frequency.value = 3400;
        this.presenceShelf.gain.value = 2.5;

        this.saturator = ctx.createWaveShaper();
        this.saturator.curve = this.createSoftClipCurve(1.52);
        this.saturator.oversample = 'none';

        this.compressor = ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -11;
        this.compressor.knee.value = 12;
        this.compressor.ratio.value = 4.5;
        this.compressor.attack.value = 0.0025;
        this.compressor.release.value = 0.11;

        this.masterGain.connect(this.punchBell);
        this.punchBell.connect(this.presenceShelf);
        this.presenceShelf.connect(this.saturator);
        this.saturator.connect(this.compressor);
        this.compressor.connect(ctx.destination);

        // Dry SFX Bus & Dedicated Engine Bus (supports cinematic micro-ducking on blasts & parries)
        this.dryBus = ctx.createGain();
        this.dryBus.gain.value = 1.0;
        this.dryBus.connect(this.masterGain);

        this.engineBus = ctx.createGain();
        this.engineBus.gain.value = 1.0;
        this.engineBus.connect(this.masterGain);

        // Lush 0.75s Stereo Space Reverb Bus (HPF 280Hz, LPF 7.6kHz)
        this.reverbSend = ctx.createGain();
        this.reverbSend.gain.value = 1.0;

        const reverbHp = ctx.createBiquadFilter();
        reverbHp.type = 'highpass';
        reverbHp.frequency.value = 280;

        const reverbLp = ctx.createBiquadFilter();
        reverbLp.type = 'lowpass';
        reverbLp.frequency.value = 7600;

        this.convolver = ctx.createConvolver();
        this.convolver.normalize = true;
        this.convolver.buffer = this.createSpaceReverbImpulse(ctx, 0.75);

        this.reverbReturn = ctx.createGain();
        this.reverbReturn.gain.value = 0.26;

        this.reverbSend.connect(reverbHp);
        reverbHp.connect(this.convolver);
        this.convolver.connect(reverbLp);
        reverbLp.connect(this.reverbReturn);
        this.reverbReturn.connect(this.masterGain);

        // Pre-bake physical PCM cinema sample banks once (<20ms total!)
        this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 1.6);
        this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(ctx, 0.9);
        this.missileLaunchBufs = [
          this.bakeMissileLaunchBuffer(ctx, 1.15, 0x3a91f211, 1.0),
          this.bakeMissileLaunchBuffer(ctx, 1.15, 0x7c42d905, 1.06),
        ];
        this.explosionBufs = [
          this.bakeExplosionBuffer(ctx, 1.35, 'warhead', 0x51a0e327),
          this.bakeExplosionBuffer(ctx, 1.85, 'massive', 0x9b24c813),
          this.bakeExplosionBuffer(ctx, 1.55, 'reactor', 0x1e8f7749),
        ];
        this.laserBufs = [
          this.bakeStarWarsLaserBuffer(ctx, 0.24, 0x2468ace1, 1.0),
          this.bakeStarWarsLaserBuffer(ctx, 0.24, 0x6284bd33, 1.045),
          this.bakeStarWarsLaserBuffer(ctx, 0.24, 0x9135cf77, 0.96),
        ];
        this.enemyLaserBufs = [
          this.bakeEnemyLaserBuffer(ctx, 0.26, 0x4f71b235, 1.0),
          this.bakeEnemyLaserBuffer(ctx, 0.26, 0x8d19e451, 1.07),
        ];
        this.shieldShatterBuf = this.bakeShieldShatterBuffer(ctx, 0.95, 0x7a3e91c5);
        this.playerShieldHitBufs = [
          this.bakePlayerShieldHitBuffer(ctx, 0.34, 0x31c8b471, 1.0),
          this.bakePlayerShieldHitBuffer(ctx, 0.34, 0x9e42d1a7, 1.06),
        ];
        this.playerShieldBreakBuf = this.bakePlayerShieldBreakBuffer(ctx, 1.05, 0x5c71a2e9);
        this.playerHullHitBufs = [
          this.bakePlayerHullHitBuffer(ctx, 0.42, 0x82b4f193, 1.0),
          this.bakePlayerHullHitBuffer(ctx, 0.42, 0x47d3c62b, 0.94),
        ];
        this.enemyShieldHitBufs = [
          this.bakeEnemyShieldHitBuffer(ctx, 0.18, 0x19d4a653, 1.0),
          this.bakeEnemyShieldHitBuffer(ctx, 0.18, 0x6c2f918b, 1.05),
        ];
        this.enemyShieldBreakFlareBuf = this.bakeEnemyShieldBreakFlareBuffer(ctx, 0.52, 0x4a7b2e19);
        this.hitConfirmHullBufs = [
          this.bakeHitConfirmHullBuffer(ctx, 0.115, 0x73e19b25, 1.0),
          this.bakeHitConfirmHullBuffer(ctx, 0.115, 0x2b84c571, 1.06),
        ];
        this.hitConfirmKillBuf = this.bakeHitConfirmKillBuffer(ctx, 0.42, 0x91f3a40d);
        this.shieldRechargeBuf = this.bakeShieldRechargeBuffer(ctx, 0.68, 0x3e62b981);
        this.maneuverRollBuf = this.bakeManeuverWhooshBuffer(ctx, 0.46, false, 0x57a91c43);
        this.maneuverLoopBuf = this.bakeManeuverWhooshBuffer(ctx, 0.88, true, 0x84d27e1b);
        this.threatWarningBuf = this.bakeThreatWarningBuffer(ctx, 0.30, 0x29c5f037);
        this.parryCueBuf = this.bakeParryCueBuffer(ctx, 0.26, 0x61b8d429);
        this.perfectParryBuf = this.bakePerfectParryBuffer(ctx, 0.68, 0xa274e913);
        this.ventJamBuf = this.bakeVentJamBuffer(ctx, 0.28, 0x4f19c875);
        this.ventSuccessBuf = this.bakeVentSuccessBuffer(ctx, 0.44, 0x7a35b109);
        this.pickupBuf = this.bakePickupBuffer(ctx, 0.42, 0x39e4a21f);
        this.bombDropBuf = this.bakeBombDropBuffer(ctx, 0.38, 0x8c21d647);
        this.empBlastBuf = this.bakeEmpBlastBuffer(ctx, 0.62, 0x52f8a931);
        this.limpetStickBuf = this.bakeLimpetStickBuffer(ctx, 0.42, 0x6b47e12d);
        this.limpetTickBuf = this.bakeLimpetTickBuffer(ctx, 0.08, 0x1d93f5a7);
        this.gridEnterBuf = this.bakeGridTimeBuffer(ctx, 0.78, true, 0x46c2b815);
        this.gridExitBuf = this.bakeGridTimeBuffer(ctx, 0.32, false, 0x94a7d32b);
        this.lockApproachBuf = this.bakeLockApproachBuffer(ctx, 0.068, 0x41a7e29b);
        this.lockAcquiredBuf = this.bakeLockAcquiredBuffer(ctx, 0.36, 0x89c4f13d);
        this.paintLockBuf = this.bakePaintLockBuffer(ctx, 0.15, 0x5d2e84a1);
        this.paintFullChordBuf = this.bakePaintFullChordBuffer(ctx, 0.45, 0xb3904c77);
        this.ionEngineBuf = this.bakeIonEngineLoopBuffer(ctx, 2.0, 0x1144aa88);
        this.afterburnerIgniteBuf = this.bakeAfterburnerIgnitionBuffer(ctx, 0.65, 0x66cc3399);

        this.initEngineLoop();
      }

      if (this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(this.enabled ? 0.88 : 0, now, 0.03);
      }

      // Resume both 'suspended' and iOS 'interrupted' AudioContext states
      if (this.ctx.state !== 'running') {
        void this.ctx.resume().catch(() => {
          // Ignore autoplay restriction rejections until the next user gesture
        });
      }

      // Prime iOS WebKit audio hardware pipeline synchronously inside the touch gesture
      if (!this.iosHardwareWarmed || this.ctx.state !== 'running') {
        const silent = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
        this.iosHardwareWarmed = true;
      }

      this.unlocked = true;
    } catch {
      // Safe no-op if Web Audio is unavailable in the environment
    }
  }

  /**
   * Cleanly silence and suspend/release Web Audio when the PWA is backgrounded or closed
   * so iOS immediately dismisses any Lock Screen / Dynamic Island "Now Playing" media widget.
   */
  public suspendForBackground(teardown = false): void {
    if (typeof window === 'undefined') return;
    this.wasBoosting = false;
    this.iosHardwareWarmed = false;

    try {
      if (this.ctx) {
        const now = this.ctx.currentTime;
        this.ionGain?.gain.cancelScheduledValues(now);
        this.ionGain?.gain.setValueAtTime(0, now);
        this.plasmaGain?.gain.cancelScheduledValues(now);
        this.plasmaGain?.gain.setValueAtTime(0, now);
        this.plasmaAirGain?.gain.cancelScheduledValues(now);
        this.plasmaAirGain?.gain.setValueAtTime(0, now);
        this.gRushGain?.gain.cancelScheduledValues(now);
        this.gRushGain?.gain.setValueAtTime(0, now);
        this.gHarmGain?.gain.cancelScheduledValues(now);
        this.gHarmGain?.gain.setValueAtTime(0, now);
        this.masterGain?.gain.cancelScheduledValues(now);
        this.masterGain?.gain.setValueAtTime(0, now);

        if (teardown) {
          const closingCtx = this.ctx;
          this.ctx = null;
          this.unlocked = false;
          void closingCtx.close().catch(() => {
            // Ignore close errors during page teardown
          });
        } else if (this.ctx.state === 'running') {
          void this.ctx.suspend().catch(() => {
            // Ignore suspend errors
          });
        }
      }

      // Release iOS Now Playing ownership by switching audioSession back to 'ambient'
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'ambient') {
        try {
          nav.audioSession.type = 'ambient';
        } catch {
          // Ignore
        }
      }
      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
        } catch {
          // Ignore
        }
      }
    } catch {
      // Safe no-op
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) {
      try {
        nav.audioSession.type = enabled ? 'playback' : 'ambient';
      } catch {
        // Ignore
      }
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(enabled ? 0.88 : 0, now, 0.04);
    }
  }

  public updateEngine(
    speedRatio: number,
    boosting: boolean,
    gForce: number,
    active: boolean,
  ): void {
    if (!this.ctx || !this.unlocked) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const clampedSpeed = Math.max(0, Math.min(1.6, speedRatio));
    const gExcess = Math.max(0, Math.min(1.35, (gForce - 1.35) / 5.5));
    const highGStrain = gForce > 4.0 ? Math.min(1, (gForce - 4.0) / 4.5) : 0;

    if (!active || !this.enabled) {
      this.wasBoosting = false;
      this.ionGain?.gain.setTargetAtTime(0, now, 0.11);
      this.plasmaGain?.gain.setTargetAtTime(0, now, 0.1);
      this.plasmaAirGain?.gain.setTargetAtTime(0, now, 0.09);
      this.gRushGain?.gain.setTargetAtTime(0, now, 0.1);
      this.gHarmGain?.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    // Trigger massive physical rocket-ignition afterburner WHOOMPH on boost engagement
    if (boosting && !this.wasBoosting && now - this.lastBoostIgnitionAt > 0.42) {
      this.lastBoostIgnitionAt = now;
      this.playBoostIgnition();
    }
    this.wasBoosting = boosting;

    // 1. Pre-baked Seamless Stereo Ion-Turbine PCM Texture:
    // Smooth playbackRate sweep: 0.72 (brake/low) -> 1.0 (cruise) -> 1.58 (afterburner!)
    const targetRate = boosting
      ? 1.36 + Math.min(0.22, clampedSpeed * 0.15)
      : 0.72 + Math.min(0.52, clampedSpeed * 0.36);
    const ionLevel = 0.165 + clampedSpeed * 0.075 + (boosting ? 0.085 : 0);
    const formantFreq = 480 + clampedSpeed * 780 + (boosting ? 940 : 0);
    const lpFreq = 1850 + clampedSpeed * 2200 + (boosting ? 2600 : 0);

    this.ionSource?.playbackRate.setTargetAtTime(targetRate, now, 0.085);
    this.ionFormantFilter?.frequency.setTargetAtTime(formantFreq, now, 0.08);
    this.ionLpFilter?.frequency.setTargetAtTime(lpFreq, now, 0.085);
    this.ionGain?.gain.setTargetAtTime(ionLevel, now, 0.085);

    // 2. Wide Stereo Plasma Afterburner Roar (pinkNoiseBuffer exhaust + bright supersonic air)
    const plasmaFreq = boosting
      ? 1950 + clampedSpeed * 1350
      : 680 + clampedSpeed * 820;
    const plasmaLevel = boosting
      ? 0.165
      : 0.024 + clampedSpeed * 0.032;
    const plasmaAirLevel = boosting
      ? 0.082
      : 0.005 + clampedSpeed * 0.014;

    this.plasmaFilter?.frequency.setTargetAtTime(plasmaFreq, now, 0.075);
    this.plasmaGain?.gain.setTargetAtTime(plasmaLevel, now, 0.075);
    this.plasmaAirGain?.gain.setTargetAtTime(plasmaAirLevel, now, 0.07);

    // 3. High-G Inertial Dampener / Airframe Quantum Shear (4G–9G high-energy turns)
    const gCutoff = 920 + gExcess * 1850 + highGStrain * 850;
    const gQ = 2.6 + highGStrain * 2.2;
    const gLevel = Math.min(0.115, gExcess * 0.062 + highGStrain * highGStrain * 0.034);
    const gHarmFreq = 310 + gExcess * 240 + highGStrain * 230;
    const gHarmLevel = highGStrain * 0.032 + gExcess * 0.01;

    this.gRushFilter?.frequency.setTargetAtTime(gCutoff, now, 0.065);
    this.gRushFilter?.Q.setTargetAtTime(gQ, now, 0.075);
    this.gRushGain?.gain.setTargetAtTime(gLevel, now, 0.065);
    this.gHarmOsc?.frequency.setTargetAtTime(gHarmFreq, now, 0.07);
    this.gHarmGain?.gain.setTargetAtTime(gHarmLevel, now, 0.07);
  }

  /**
   * Heavy Ballistic Starfighter Plasma Cannon (Pre-baked 0.24s Physical PCM).
   * Violent muzzle crack + hull-kicking chamber thump + snarling SVF plasma whip + airy ion sizzle.
   */
  public playLaser(): void {
    const ready = this.ensureReady();
    if (!ready || this.laserBufs.length === 0) return;
    const { ctx, now } = ready;

    this.laserSide = -this.laserSide;
    const pan = this.laserSide * 0.24;
    const buf = this.laserBufs[Math.floor(Math.random() * this.laserBufs.length)];
    const rate = 0.94 + Math.random() * 0.14;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    // Subtle low-mid peaking punch @ 210Hz so twin wingtip cannons kick hard on iPhone speakers
    const punch = ctx.createBiquadFilter();
    punch.type = 'peaking';
    punch.frequency.value = 210;
    punch.Q.value = 1.0;
    punch.gain.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.58, now);

    src.connect(punch);
    punch.connect(gain);
    this.routeToMix(gain, 0.24, pan);
    src.start(now);
  }

  /**
   * GODLIKE Dual-Wing Hyper-Plasma Rail-Cannon:
   * Heavy pitched-down rail-cannon boom + stereo dual-wing plasma tear + blinding electric arc crackle!
   */
  public playOverchargeLaser(): void {
    const ready = this.ensureReady();
    if (!ready || this.laserBufs.length === 0) return;
    const { ctx, now } = ready;

    this.laserSide = -this.laserSide;
    const pan = this.laserSide * 0.34;
    const idxA = Math.floor(Math.random() * this.laserBufs.length);
    const bufA = this.laserBufs[idxA];
    const bufB = this.laserBufs[(idxA + 1) % this.laserBufs.length];
    const bufC = this.laserBufs[(idxA + 2) % this.laserBufs.length];
    const jitter = 0.96 + Math.random() * 0.08;

    // Layer 1: Heavy pitched-down rail-cannon core with saturated low-mid slam
    const srcRail = ctx.createBufferSource();
    srcRail.buffer = bufA;
    srcRail.playbackRate.value = 0.78 * jitter;

    const shaper = ctx.createWaveShaper();
    shaper.curve = this.createSoftClipCurve(2.6);

    const railPunch = ctx.createBiquadFilter();
    railPunch.type = 'peaking';
    railPunch.frequency.value = 180;
    railPunch.Q.value = 0.95;
    railPunch.gain.value = 4.2;

    const railGain = ctx.createGain();
    railGain.gain.setValueAtTime(0.6, now);

    srcRail.connect(shaper);
    shaper.connect(railPunch);
    railPunch.connect(railGain);
    this.routeToMix(railGain, 0.34, pan * 0.35);
    srcRail.start(now);

    // Physical rail-cannon recoil chest-boom underneath the discharge (saturated PCM slice)
    if (this.explosionBufs.length > 0) {
      const boom = ctx.createBufferSource();
      boom.buffer = this.explosionBufs[0];
      boom.playbackRate.value = 1.14 * jitter;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(115, now + 0.14);
      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.001, now);
      bGain.gain.linearRampToValueAtTime(0.42, now + 0.005);
      bGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
      boom.connect(lp);
      lp.connect(bGain);
      this.routeToMix(bGain, 0.18, 0);
      boom.start(now, 0.002);
      boom.stop(now + 0.18);
    }

    // Layer 2: Wide stereo dual-wing superheated plasma tear (staggered twin wingtip cannons)
    const wingLeft = ctx.createBufferSource();
    wingLeft.buffer = bufB;
    wingLeft.playbackRate.value = 1.01 * jitter;
    const wingLeftGain = ctx.createGain();
    wingLeftGain.gain.setValueAtTime(0.42, now + 0.003);
    wingLeft.connect(wingLeftGain);
    this.routeToMix(wingLeftGain, 0.34, -pan);
    wingLeft.start(now + 0.003);

    const wingRight = ctx.createBufferSource();
    wingRight.buffer = bufC;
    wingRight.playbackRate.value = 1.17 * jitter;
    const wingRightGain = ctx.createGain();
    wingRightGain.gain.setValueAtTime(0.36, now + 0.007);
    wingRight.connect(wingRightGain);
    this.routeToMix(wingRightGain, 0.38, pan);
    wingRight.start(now + 0.007);

    // Layer 3: Blinding high-voltage electric arc crackle & plasma discharge snap
    if (this.whiteNoiseBuffer) {
      const arc = ctx.createBufferSource();
      arc.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(6000 * jitter, now);
      bp.frequency.exponentialRampToValueAtTime(1800, now + 0.18);
      bp.Q.value = 1.5;
      const arcGain = ctx.createGain();
      arcGain.gain.setValueAtTime(0.001, now);
      arcGain.gain.linearRampToValueAtTime(0.32, now + 0.004);
      arcGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);
      arc.connect(bp);
      bp.connect(arcGain);
      this.routeToMix(arcGain, 0.38, 0);
      arc.start(now, Math.random() * 0.4);
      arc.stop(now + 0.21);

      const snap = ctx.createBufferSource();
      snap.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3800, now);
      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.001, now);
      snapGain.gain.linearRampToValueAtTime(0.24, now + 0.002);
      snapGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.1);
      snap.connect(hp);
      hp.connect(snapGain);
      this.routeToMix(snapGain, 0.34, -pan * 0.6);
      snap.start(now, Math.random() * 0.4);
      snap.stop(now + 0.12);
    }
  }

  /**
   * Menacing Metallic Turbulent Enemy Plasma Bolt (Pre-baked PCM).
   */
  public playEnemyLaser(): void {
    const ready = this.ensureReady();
    if (!ready || this.enemyLaserBufs.length === 0) return;
    const { ctx, now } = ready;

    if (now - this.lastEnemyLaserAt < 0.045) return;
    this.lastEnemyLaserAt = now;

    const buf = this.enemyLaserBufs[Math.floor(Math.random() * this.enemyLaserBufs.length)];
    const rate = 0.91 + Math.random() * 0.2;
    const pan = (Math.random() - 0.5) * 0.72;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.36, now);

    src.connect(gain);
    this.routeToMix(gain, 0.26, pan);
    src.start(now);
  }

  /**
   * Physical Solid-Fuel Sidewinder / AIM-9X Deadly Rocket Launch (Pre-baked 48kHz PCM).
   * ZERO sine pops! ZERO slide-whistles! Pure steel bay latch -> violent Mach-crack ignition -> tearing supersonic rocket roar!
   */
  public playMissileLaunch(salvoIndex = 0): void {
    const ready = this.ensureReady();
    if (!ready || this.missileLaunchBufs.length === 0) return;
    const { ctx, now } = ready;

    const idx = Math.max(0, Math.min(8, salvoIndex));
    const buf = this.missileLaunchBufs[idx % this.missileLaunchBufs.length];
    const rate = 0.93 + Math.random() * 0.13 + idx * 0.018;
    const pan = (idx % 2 === 0 ? -1 : 1) * (0.24 + Math.random() * 0.08);

    // 1. Primary Physical Solid-Fuel Rocket Ignition + Supersonic Plume PCM Buffer
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    // Slight dynamic low-mid boost so every launch slams on iPhone speakers
    const bodyBoost = ctx.createBiquadFilter();
    bodyBoost.type = 'peaking';
    bodyBoost.frequency.value = 210;
    bodyBoost.Q.value = 1.0;
    bodyBoost.gain.value = 3.5;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.66, now);

    src.connect(bodyBoost);
    bodyBoost.connect(gain);
    this.routeToMix(gain, 0.24, pan);
    src.start(now);

    // 2. Subtle Physical Pylon-Recoil Chest Thump (saturated low-mid impulse — NOT a sine pop!)
    if (this.explosionBufs.length > 0) {
      const recoil = ctx.createBufferSource();
      recoil.buffer = this.explosionBufs[0];
      recoil.playbackRate.value = 1.25;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(340, now);
      lp.frequency.exponentialRampToValueAtTime(120, now + 0.11);
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now);
      rGain.gain.linearRampToValueAtTime(0.32, now + 0.008);
      rGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
      recoil.connect(lp);
      lp.connect(rGain);
      this.routeToMix(rGain, 0.12, pan * 0.5);
      recoil.start(now, 0.004);
      recoil.stop(now + 0.14);
    }
  }

  /**
   * Deadly Violent Warhead Detonation Impact (Pre-baked PCM Warhead + Armor Breach Crunch + 20ms Engine Duck).
   */
  public playMissileImpact(): void {
    const ready = this.ensureReady();
    if (!ready || this.explosionBufs.length === 0) return;
    const { ctx, now } = ready;

    if (now - this.lastMissileImpactAt < 0.032) return;
    this.lastMissileImpactAt = now;

    // Brief 20ms engine micro-duck so the warhead impact slams cleanly through the mix
    this.duckEngine(0.28, 0.02, 0.18);

    const rate = 0.94 + Math.random() * 0.14;
    const pan = (Math.random() - 0.5) * 0.28;

    // 1. Ferocious Pre-Baked Warhead PCM Detonation (Supersonic N-Wave Crack + Chest-Slam + Shrapnel)
    const src = ctx.createBufferSource();
    src.buffer = this.explosionBufs[0];
    src.playbackRate.value = rate;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.74, now);

    src.connect(gain);
    this.routeToMix(gain, 0.36, pan);
    src.start(now);

    // 2. Crisp Directional Metallic Armor-Breach Crunch
    if (this.whiteNoiseBuffer) {
      const crunch = ctx.createBufferSource();
      crunch.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400 * rate, now);
      bp.frequency.exponentialRampToValueAtTime(950, now + 0.14);
      bp.Q.value = 1.8;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.001, now);
      cGain.gain.linearRampToValueAtTime(0.28, now + 0.003);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
      crunch.connect(bp);
      bp.connect(cGain);
      this.routeToMix(cGain, 0.32, pan);
      crunch.start(now, Math.random() * 0.4);
      crunch.stop(now + 0.18);
    }
  }

  public playBombDrop(): void {
    const ready = this.ensureReady();
    if (!ready || !this.bombDropBuf) return;
    const { ctx, now } = ready;

    const src = ctx.createBufferSource();
    src.buffer = this.bombDropBuf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.72, now);
    src.connect(gain);
    this.routeToMix(gain, 0.26, 0);
    src.start(now);
    src.stop(now + 0.42);
  }

  /**
   * Low-Fatigue Modern Stealth-Fighter Optical Lock Audio:
   * - Approaching lock (`locked = false`): silky, muted camera-shutter / optical-detent micro-tick
   *   that gently warms and lifts in pitch as lock closes (ZERO harsh buzz or grating siren whine!).
   * - Full lock acquired (`locked = true`): reassuring warm magnetic latch thump + velvety G4/D5
   *   glass-cockpit confirmation interval that stays crisp and pleasant even heard 100x per session.
   */
  public playLockBeep(locked: boolean, progress = 0.5): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (!locked) {
      if (!this.lockApproachBuf) return;
      const p = Math.max(0, Math.min(1, progress));

      const src = ctx.createBufferSource();
      src.buffer = this.lockApproachBuf;
      // Subtle, smooth optical focus lift (clean fourth, never shrill)
      src.playbackRate.setValueAtTime(0.88 + p * 0.30, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(950 + p * 1350, now);
      filter.Q.setValueAtTime(0.75, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.26 + p * 0.14, now);

      src.connect(filter);
      filter.connect(gain);
      this.routeToMix(gain, 0.14 + p * 0.08, 0);

      src.start(now);
      src.stop(now + 0.09);
      return;
    }

    if (!this.lockAcquiredBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.lockAcquiredBuf;
    src.playbackRate.setValueAtTime(1.0, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.66, now);

    src.connect(gain);
    this.routeToMix(gain, 0.26, 0);

    src.start(now);
    src.stop(now + 0.40);
  }

  /**
   * Physical Deadly Ship & Capital Explosion Bank (Pre-baked PCM Warhead / Massive Kill / Reactor Breach).
   * ZERO synthetic sine pitch-drops! Pure supersonic N-wave crack + chest-slamming saturated fire + shrapnel crackle!
   */
  public playExplosion(scale = 1): void {
    const ready = this.ensureReady();
    if (!ready || this.explosionBufs.length === 0) return;
    const { ctx, now } = ready;

    if (now - this.lastExplosionAt < 0.045) return;
    this.lastExplosionAt = now;

    const s = Math.max(0.45, Math.min(2.6, scale));
    const isMassive = s >= 1.2;

    // Select variation based on scale: Warhead (0) for smaller/sharp hits, Massive (1) / Reactor (2) for kills & big blasts
    let bufIdx: number;
    let rate: number;
    if (s < 0.85) {
      bufIdx = 0;
      rate = 1.04 + Math.random() * 0.12;
    } else if (isMassive) {
      bufIdx = (this.explosionCycle++ % 2 === 0) ? 1 : 2;
      rate = Math.max(0.76, 1.0 - (s - 1.0) * 0.12) * (0.95 + Math.random() * 0.09);
    } else {
      bufIdx = this.explosionCycle++ % this.explosionBufs.length;
      rate = 0.92 + Math.random() * 0.14;
    }

    if (isMassive) {
      // Brief cinematic duck so massive capital/reactor detonations feel seismic
      this.duckEngine(0.2, 0.032, 0.24);
    }

    const pan = (Math.random() - 0.5) * 0.34;
    const level = Math.min(0.86, 0.5 + s * 0.22);

    const src = ctx.createBufferSource();
    src.buffer = this.explosionBufs[bufIdx];
    src.playbackRate.value = rate;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, now);

    src.connect(gain);
    this.routeToMix(gain, Math.min(0.5, 0.34 + s * 0.08), pan);
    src.start(now);

    // On massive kills (scale >= 1.35), layer a wide stereo delayed cavernous thunder tail
    if (s >= 1.35 && this.explosionBufs.length > 1) {
      const tail = ctx.createBufferSource();
      tail.buffer = this.explosionBufs[1];
      tail.playbackRate.value = rate * 0.78;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1100, now + 0.045);
      lp.frequency.exponentialRampToValueAtTime(180, now + 1.45);
      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.001, now + 0.04);
      tGain.gain.linearRampToValueAtTime(0.36, now + 0.1);
      tGain.gain.exponentialRampToValueAtTime(0.0008, now + 1.6);
      tail.connect(lp);
      lp.connect(tGain);
      this.routeToMix(tGain, 0.55, -pan * 0.6);
      tail.start(now + 0.04, 0.03);
      tail.stop(now + 1.65);
    }
  }

  /**
   * Physical 48kHz Stereo PCM Cockpit Energy-Shield Impact & Catastrophic Shield Collapse:
   * - Shield hit (`broken = false`): heavy sub-cockpit kinetic concussion + crackling electrostatic
   *   plasma-absorption arc + warm low-mid shield-capacitor hum (ZERO cheap FM sine boings!).
   * - Shield collapse (`broken = true`): physical glass-plasma shatter + massive capacitor blowout
   *   boom + Halo/Star-Wars dying shield-generator power-down whine!
   */
  public playShieldHit(broken: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (!broken) {
      if (now - this.lastPlayerShieldHitAt < 0.042) return;
      this.lastPlayerShieldHitAt = now;

      if (this.playerShieldHitBufs.length === 0) return;
      const buf = this.playerShieldHitBufs[this.playerHitCycle++ % this.playerShieldHitBufs.length];
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.setValueAtTime(0.93 + Math.random() * 0.15, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.76, now);

      const pan = (Math.random() - 0.5) * 0.34;
      src.connect(gain);
      this.routeToMix(gain, 0.28, pan);

      src.start(now);
      src.stop(now + 0.38);
      return;
    }

    // CATASTROPHIC COCKPIT SHIELD COLLAPSE!
    this.lastPlayerShieldHitAt = now;
    this.duckEngine(0.24, 0.03, 0.32);

    if (this.playerShieldBreakBuf) {
      const collapse = ctx.createBufferSource();
      collapse.buffer = this.playerShieldBreakBuf;
      collapse.playbackRate.setValueAtTime(0.98 + Math.random() * 0.05, now);

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.84, now);

      collapse.connect(cGain);
      this.routeToMix(cGain, 0.34, 0);
      collapse.start(now);
      collapse.stop(now + 1.12);
    }

    if (this.shieldShatterBuf) {
      const shatter = ctx.createBufferSource();
      shatter.buffer = this.shieldShatterBuf;
      shatter.playbackRate.setValueAtTime(0.88, now);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.62, now);

      shatter.connect(sGain);
      this.routeToMix(sGain, 0.40, 0);
      shatter.start(now);
      shatter.stop(now + 1.08);
    }
  }

  /**
   * Crisp, taut crystalline enemy energy-barrier impact ping + plasma sizzle.
   * Pitch rises smoothly (1100Hz -> 2150Hz) as shieldRatio drops (1.0 -> 0.0) so you hear the shield straining!
   */
  public playEnemyShieldHit(shieldRatio: number): void {
    const ready = this.ensureReady();
    if (!ready || this.enemyShieldHitBufs.length === 0) return;
    const { ctx, now } = ready;

    if (now - this.lastEnemyShieldHitAt < 0.045) return;
    this.lastEnemyShieldHitAt = now;

    const clamped = Math.max(0, Math.min(1, shieldRatio));
    const strain = 1 - clamped; // 0 at full shield -> 1 right before crack

    const buf = this.enemyShieldHitBufs[this.playerHitCycle++ % this.enemyShieldHitBufs.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    // Pitch tightens clearly (0.90 -> 1.38) as enemy shield weakens toward shattering!
    src.playbackRate.setValueAtTime(0.90 + strain * 0.48 + (Math.random() - 0.5) * 0.04, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.68 + strain * 0.14, now);

    const pan = (Math.random() - 0.5) * 0.24;
    src.connect(gain);
    this.routeToMix(gain, 0.24, pan);
    src.start(now);
    src.stop(now + 0.22);
  }

  /**
   * MASSIVE DOPAMINE ENEMY SHIELD SHATTER:
   * 28ms engine micro-duck + pre-baked 0.95s Physical Glass-Plasma Shatter PCM Burst
   * + warm studio PCM "SHIELD CRACKED" harmonic flare!
   */
  public playEnemyShieldBreak(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastEnemyShieldBreakAt < 0.05) return;
    this.lastEnemyShieldBreakAt = now;

    this.duckEngine(0.22, 0.035, 0.28);

    if (this.shieldShatterBuf) {
      const shatter = ctx.createBufferSource();
      shatter.buffer = this.shieldShatterBuf;
      shatter.playbackRate.value = 0.97 + Math.random() * 0.06;

      const punch = ctx.createBiquadFilter();
      punch.type = 'peaking';
      punch.frequency.value = 215;
      punch.Q.value = 1.0;
      punch.gain.value = 3.5;

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.82, now);

      shatter.connect(punch);
      punch.connect(sGain);
      this.routeToMix(sGain, 0.42, 0);
      shatter.start(now);
    }

    if (this.enemyShieldBreakFlareBuf) {
      const flare = ctx.createBufferSource();
      flare.buffer = this.enemyShieldBreakFlareBuf;
      const fGain = ctx.createGain();
      fGain.gain.setValueAtTime(0.62, now + 0.012);
      flare.connect(fGain);
      this.routeToMix(fGain, 0.44, 0);
      flare.start(now + 0.012);
      flare.stop(now + 0.56);
    }
  }

  /**
   * Physical 48kHz Stereo PCM Unshielded Titanium Hull Impact:
   * Violent ballistic armor slam + 8 damped structural titanium plate modes + hot shrapnel shear
   * + dark airframe bulkhead groan (ZERO cartoon triangle clangs or synth hurt beeps!).
   */
  public playHullHit(): void {
    const ready = this.ensureReady();
    if (!ready || this.playerHullHitBufs.length === 0) return;
    const { ctx, now } = ready;

    if (now - this.lastPlayerHullHitAt < 0.045) return;
    this.lastPlayerHullHitAt = now;

    this.duckEngine(0.20, 0.02, 0.16);

    const buf = this.playerHullHitBufs[this.playerHitCycle++ % this.playerHullHitBufs.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(0.92 + Math.random() * 0.16, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.84, now);

    const pan = (Math.random() - 0.5) * 0.36;
    src.connect(gain);
    this.routeToMix(gain, 0.30, pan);

    src.start(now);
    src.stop(now + 0.46);
  }

  public playShieldRecharge(): void {
    const ready = this.ensureReady();
    if (!ready || !this.shieldRechargeBuf) return;
    const { ctx, now } = ready;

    const src = ctx.createBufferSource();
    src.buffer = this.shieldRechargeBuf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.56, now);

    src.connect(gain);
    this.routeToMix(gain, 0.36, 0);
    src.start(now);
    src.stop(now + 0.72);
  }

  /**
   * Unmistakable, super-satisfying Hit Marker & Kill Confirmation (Pre-baked 48kHz PCM):
   * - Hull hit: crisp tactile armor-crunch THWACK-TICK that cuts right over your own lasers!
   * - Shield hit: lighter glassy confirm layer reinforcing playEnemyShieldHit without mud.
   * - Kill confirm: deep authoritative lock-punch + warm stereo victory double-resonance.
   */
  public playHitConfirm(kill: boolean, hitKind: 'shield' | 'hull' = 'hull'): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (!kill && now - this.lastHitConfirmAt < 0.042) return;
    this.lastHitConfirmAt = now;

    if (kill) {
      if (!this.hitConfirmKillBuf) return;
      const src = ctx.createBufferSource();
      src.buffer = this.hitConfirmKillBuf;
      src.playbackRate.setValueAtTime(0.98 + Math.random() * 0.05, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.80, now);

      src.connect(gain);
      this.routeToMix(gain, 0.36, 0);
      src.start(now);
      src.stop(now + 0.45);
      return;
    }

    if (this.hitConfirmHullBufs.length === 0) return;
    const buf = this.hitConfirmHullBufs[this.playerHitCycle++ % this.hitConfirmHullBufs.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;

    if (hitKind === 'shield') {
      // Crisp bright plasma-glint accent reinforcing playEnemyShieldHit
      src.playbackRate.setValueAtTime(1.32 + Math.random() * 0.08, now);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1450, now);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.36, now);
      src.connect(hp);
      hp.connect(gain);
      this.routeToMix(gain, 0.14, 0);
      src.start(now);
      src.stop(now + 0.12);
      return;
    }

    // Bare hull hit: punchy, unmistakable meaty armor-crunch hitmarker!
    src.playbackRate.setValueAtTime(0.95 + Math.random() * 0.11, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.76, now);
    src.connect(gain);
    this.routeToMix(gain, 0.16, 0);
    src.start(now);
    src.stop(now + 0.14);
  }

  public playManeuverWhoosh(kind: 'loop' | 'roll'): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastManeuverAt < 0.18) return;
    this.lastManeuverAt = now;

    const buf = kind === 'loop' ? this.maneuverLoopBuf : this.maneuverRollBuf;
    if (!buf) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(0.96 + Math.random() * 0.08, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(kind === 'loop' ? 0.68 : 0.62, now);

    src.connect(gain);
    this.routeToMix(gain, 0.30, 0);
    src.start(now);
    src.stop(now + (kind === 'loop' ? 0.92 : 0.50));
  }

  public playPickup(): void {
    const ready = this.ensureReady();
    if (!ready || !this.pickupBuf) return;
    const { ctx, now } = ready;

    const src = ctx.createBufferSource();
    src.buffer = this.pickupBuf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.68, now);
    src.connect(gain);
    this.routeToMix(gain, 0.34, 0);
    src.start(now);
    src.stop(now + 0.45);
  }

  public playActiveVent(success: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    const buf = success ? this.ventSuccessBuf : this.ventJamBuf;
    if (!buf) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(0.97 + Math.random() * 0.06, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(success ? 0.72 : 0.68, now);

    src.connect(gain);
    this.routeToMix(gain, success ? 0.30 : 0.18, 0);
    src.start(now);
    src.stop(now + (success ? 0.48 : 0.32));
  }

  public playPaintLock(count: number): void {
    const ready = this.ensureReady();
    if (!ready || !this.paintLockBuf) return;
    const { ctx, now } = ready;

    // Heroic ascending aerospace pentatonic lock ladder (D -> E -> F# -> A -> B -> D)
    const ratios = [0.891, 1.0, 1.122, 1.335, 1.498, 1.782];
    const idx = Math.max(0, count - 1);
    const rate = ratios[idx % ratios.length] * Math.pow(1.26, Math.floor(idx / ratios.length));
    const pan = ((idx % 6) / 5 - 0.5) * 0.65;

    const src = ctx.createBufferSource();
    src.buffer = this.paintLockBuf;
    src.playbackRate.setValueAtTime(rate, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.62 + Math.min(idx, 5) * 0.035, now);

    src.connect(gain);
    this.routeToMix(gain, 0.30, pan);

    src.start(now);
    src.stop(now + 0.32);

    // Squad-lock (4 targets) or full 6-missile salvo: layer epic weapons-hot harmonic bloom!
    if ((count === 4 || count >= 6) && this.paintFullChordBuf) {
      const bloom = ctx.createBufferSource();
      bloom.buffer = this.paintFullChordBuf;
      bloom.playbackRate.setValueAtTime(count >= 6 ? 1.122 : 1.0, now + 0.03);

      const bloomGain = ctx.createGain();
      bloomGain.gain.setValueAtTime(count >= 6 ? 0.68 : 0.48, now + 0.03);

      bloom.connect(bloomGain);
      this.routeToMix(bloomGain, 0.42, 0);

      bloom.start(now + 0.03);
      bloom.stop(now + 0.68);
    }
  }

  public playPerfectDeflect(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Lightsaber / Energy-Shield Metallic Bell Ring
    const partials: Array<[number, number, number, number]> = [
      [587.33, 0.2, 0.54, -0.25],
      [1174.66, 0.16, 0.46, 0.25],
      [1760.0, 0.13, 0.38, -0.15],
      [2959.96, 0.09, 0.32, 0.15],
    ];
    for (const [freq, peak, dur, pan] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * 1.05, now);
      osc.frequency.exponentialRampToValueAtTime(freq, now + 0.028);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(gain);
      this.routeToMix(gain, 0.44, pan);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // 2. Physical Guy-Wire Plasma Ricochet Whip (PCM laser buffer pitched up with bright resonance!)
    if (this.laserBufs.length > 0) {
      const ricochet = ctx.createBufferSource();
      ricochet.buffer = this.laserBufs[0];
      ricochet.playbackRate.setValueAtTime(1.18, now);
      ricochet.playbackRate.exponentialRampToValueAtTime(1.62, now + 0.14);
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.38, now);
      rGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);
      ricochet.connect(rGain);
      this.routeToMix(rGain, 0.42, 0);
      ricochet.start(now);
      ricochet.stop(now + 0.24);
    }

    // 3. Sizzling Electric Plasma Deflection Spark
    if (this.whiteNoiseBuffer) {
      const spark = ctx.createBufferSource();
      spark.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3400, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.22, now);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
      spark.connect(hp);
      hp.connect(nGain);
      this.routeToMix(nGain, 0.38, 0);
      spark.start(now, Math.random() * 0.4);
      spark.stop(now + 0.19);
    }
  }

  public playGridTime(enter: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (enter) {
      this.duckEngine(0.2, 0.12, 0.45);
      if (this.gridEnterBuf) {
        const src = ctx.createBufferSource();
        src.buffer = this.gridEnterBuf;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.80, now);
        src.connect(gain);
        this.routeToMix(gain, 0.42, 0);
        src.start(now);
        src.stop(now + 0.82);
      }
      return;
    }

    if (this.gridExitBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.gridExitBuf;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.68, now);
      src.connect(gain);
      this.routeToMix(gain, 0.34, 0);
      src.start(now);
      src.stop(now + 0.36);
    }
  }

  public playEmpBlast(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    this.duckEngine(0.22, 0.035, 0.22);

    if (this.empBlastBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.empBlastBuf;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.84, now);
      src.connect(gain);
      this.routeToMix(gain, 0.40, 0);
      src.start(now);
      src.stop(now + 0.66);
    }

    if (this.explosionBufs.length > 2) {
      const shock = ctx.createBufferSource();
      shock.buffer = this.explosionBufs[2];
      shock.playbackRate.value = 1.08;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400, now);
      lp.frequency.exponentialRampToValueAtTime(240, now + 0.44);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.50, now);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.50);
      shock.connect(lp);
      lp.connect(sGain);
      this.routeToMix(sGain, 0.34, 0);
      shock.start(now);
      shock.stop(now + 0.54);
    }
  }

  public playLimpetStick(): void {
    const ready = this.ensureReady();
    if (!ready || !this.limpetStickBuf) return;
    const { ctx, now } = ready;

    const src = ctx.createBufferSource();
    src.buffer = this.limpetStickBuf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.72, now);
    src.connect(gain);
    this.routeToMix(gain, 0.28, 0);
    src.start(now);
    src.stop(now + 0.45);
  }

  public playLimpetTick(urgency: number): void {
    const ready = this.ensureReady();
    if (!ready || !this.limpetTickBuf) return;
    const { ctx, now } = ready;

    const u = Math.max(0, Math.min(1, urgency));
    const src = ctx.createBufferSource();
    src.buffer = this.limpetTickBuf;
    src.playbackRate.setValueAtTime(0.92 + u * 0.48, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.38 + u * 0.22, now);
    src.connect(gain);
    this.routeToMix(gain, 0.20, 0);
    src.start(now);
    src.stop(now + 0.10);
  }

  public playThreatWarning(): void {
    const ready = this.ensureReady();
    if (!ready || !this.threatWarningBuf) return;
    const { ctx, now } = ready;

    if (now - this.lastThreatWarningAt < 0.95) return;
    this.lastThreatWarningAt = now;

    const src = ctx.createBufferSource();
    src.buffer = this.threatWarningBuf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.58, now);
    src.connect(gain);
    this.routeToMix(gain, 0.22, 0);
    src.start(now);
    src.stop(now + 0.34);
  }

  public playDriftWhoosh(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastDriftAt < 0.25) return;
    this.lastDriftAt = now;

    // Thrilling Vector-Flip Retro-Thruster Plasma Slide
    if (this.pinkNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.6;
      bp.frequency.setValueAtTime(420, now);
      bp.frequency.exponentialRampToValueAtTime(2150, now + 0.16);
      bp.frequency.exponentialRampToValueAtTime(280, now + 0.5);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.28, now + 0.09);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.52);

      noise.connect(bp);
      bp.connect(nGain);
      this.routeToMix(nGain, 0.32, 0);
      noise.start(now, Math.random() * 0.5);
      noise.stop(now + 0.56);
    }

    if (this.whiteNoiseBuffer) {
      const jets = ctx.createBufferSource();
      jets.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3000, now);
      const jGain = ctx.createGain();
      jGain.gain.setValueAtTime(0.001, now);
      jGain.gain.linearRampToValueAtTime(0.11, now + 0.08);
      jGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);
      jets.connect(hp);
      hp.connect(jGain);
      this.routeToMix(jGain, 0.28, 0);
      jets.start(now, Math.random() * 0.3);
      jets.stop(now + 0.4);
    }

    // Physical retro-thruster plume pulse from rocket PCM tail
    if (this.missileLaunchBufs.length > 0) {
      const retro = ctx.createBufferSource();
      retro.buffer = this.missileLaunchBufs[0];
      retro.playbackRate.setValueAtTime(0.95, now);
      retro.playbackRate.exponentialRampToValueAtTime(0.62, now + 0.44);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 640;
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now);
      rGain.gain.linearRampToValueAtTime(0.22, now + 0.07);
      rGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.46);
      retro.connect(lp);
      lp.connect(rGain);
      this.routeToMix(rGain, 0.24, 0);
      retro.start(now, 0.14);
      retro.stop(now + 0.48);
    }
  }

  public playRwrWarning(stage: 'tracking' | 'missile', urgency = 0.5): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    const u = Math.max(0, Math.min(1, urgency));
    const minGap = stage === 'tracking' ? 0.32 : 0.28 - u * 0.185;
    if (now - this.lastRwrAt < minGap) return;
    this.lastRwrAt = now;

    if (stage === 'tracking') {
      // Sleek Futuristic Cockpit RWR Radar-Track Ping (pure bright harmonic, zero square wave!)
      const fund = ctx.createOscillator();
      const over = ctx.createOscillator();
      const overMix = ctx.createGain();
      const gain = ctx.createGain();

      fund.type = 'sine';
      fund.frequency.setValueAtTime(932.33, now);
      fund.frequency.exponentialRampToValueAtTime(1046.5, now + 0.05);

      over.type = 'triangle';
      over.frequency.setValueAtTime(1864.66, now);
      over.frequency.exponentialRampToValueAtTime(2093.0, now + 0.05);
      overMix.gain.value = 0.28;

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.125, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.062);

      fund.connect(gain);
      over.connect(overMix);
      overMix.connect(gain);
      this.routeToMix(gain, 0.16, 0);

      fund.start(now);
      over.start(now);
      fund.stop(now + 0.068);
      over.stop(now + 0.068);
      return;
    }

    // High-Clarity Futuristic Fighter-Jet Alternating Missile-Inbound RWR Klaxon (Eb6 / Ab6)
    this.rwrHighTone = !this.rwrHighTone;
    const freq = this.rwrHighTone ? 1661.22 : 1244.51;
    const dur = 0.11 - u * 0.045;
    const peak = 0.14 + u * 0.055;

    const fund = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const shimmer = ctx.createOscillator();
    const harmMix = ctx.createGain();
    const shimmerMix = ctx.createGain();
    const gain = ctx.createGain();

    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, now);

    harm.type = 'triangle';
    harm.frequency.setValueAtTime(freq * 1.5, now);
    harmMix.gain.value = 0.24 + u * 0.12;

    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(freq * 2.0, now);
    shimmerMix.gain.value = 0.14 + u * 0.18;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.003);
    gain.gain.linearRampToValueAtTime(peak * 0.88, now + dur * 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    fund.connect(gain);
    harm.connect(harmMix);
    harmMix.connect(gain);
    shimmer.connect(shimmerMix);
    shimmerMix.connect(gain);
    this.routeToMix(gain, 0.18, 0);

    fund.start(now);
    harm.start(now);
    shimmer.start(now);
    fund.stop(now + dur + 0.01);
    harm.stop(now + dur + 0.01);
    shimmer.stop(now + dur + 0.01);
  }

  /**
   * Terrifying Supersonic Stereo Doppler Missile Flyby using Physical Rocket Plume PCM.
   */
  public playMissileFlyby(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastMissileFlybyAt < 0.08) return;
    this.lastMissileFlybyAt = now;

    const dir = Math.random() < 0.5 ? -1 : 1;
    const panner = this.createPanner(ctx);
    if (panner) {
      panner.pan.setValueAtTime(dir * 0.88, now);
      panner.pan.linearRampToValueAtTime(-dir * 0.88, now + 0.36);
      this.routeToMix(panner, 0.3, 0);
    }
    const target: AudioNode = panner ?? this.dryBus ?? ready.dest;

    // 1. Physical Solid-Rocket Plume Swept Through Dramatic Supersonic Doppler Pitch Drop (1.52 -> 0.58!)
    if (this.missileLaunchBufs.length > 0) {
      const rocket = ctx.createBufferSource();
      rocket.buffer = this.missileLaunchBufs[Math.floor(Math.random() * this.missileLaunchBufs.length)];
      rocket.playbackRate.setValueAtTime(1.52, now);
      rocket.playbackRate.exponentialRampToValueAtTime(0.58, now + 0.36);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.1;
      bp.frequency.setValueAtTime(3400, now);
      bp.frequency.exponentialRampToValueAtTime(420, now + 0.36);

      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now);
      rGain.gain.linearRampToValueAtTime(0.68, now + 0.055);
      rGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.38);

      rocket.connect(bp);
      bp.connect(rGain);
      rGain.connect(target);
      rocket.start(now, 0.09);
      rocket.stop(now + 0.42);
    }

    // 2. Supersonic Air-Shearing Mach Cone Swoosh
    if (this.whiteNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.8;
      bp.frequency.setValueAtTime(4800, now);
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.34);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.32, now + 0.04);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(target);
      noise.start(now, Math.random() * 0.3);
      noise.stop(now + 0.38);
    }

    // 3. Canopy Pressure Shockwave Thump (saturated PCM transient)
    if (this.explosionBufs.length > 0) {
      const pressure = ctx.createBufferSource();
      pressure.buffer = this.explosionBufs[0];
      pressure.playbackRate.value = 1.18;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 320;
      const pGain = ctx.createGain();
      pGain.gain.setValueAtTime(0.001, now + 0.025);
      pGain.gain.linearRampToValueAtTime(0.42, now + 0.042);
      pGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.2);
      pressure.connect(lp);
      lp.connect(pGain);
      this.routeToMix(pGain, 0.16, 0);
      pressure.start(now + 0.025, 0.004);
      pressure.stop(now + 0.22);
    }
  }

  /**
   * 3 Staggered Physical Countermeasure Mortar Ejections + Magnesium Flare Sizzle (zero bottle-cap pops!).
   */
  public playFlarePop(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    const shots: Array<[number, number]> = [
      [0, -0.4],
      [0.052, 0.0],
      [0.104, 0.4],
    ];
    for (let i = 0; i < shots.length; i++) {
      const [offset, pan] = shots[i];
      const start = now + offset;
      const pitch = 1.15 + i * 0.09;

      // Physical pneumatic mortar discharge snap (tight slice of Warhead PCM shockfront!)
      if (this.explosionBufs.length > 0) {
        const mortar = ctx.createBufferSource();
        mortar.buffer = this.explosionBufs[0];
        mortar.playbackRate.value = 1.55 * pitch;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 540 * pitch;
        bp.Q.value = 1.2;
        const mGain = ctx.createGain();
        mGain.gain.setValueAtTime(0.36, start);
        mGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.055);
        mortar.connect(bp);
        bp.connect(mGain);
        this.routeToMix(mGain, 0.18, pan);
        mortar.start(start, 0.001);
        mortar.stop(start + 0.065);
      }

      // Pressurized pyro ejection puff
      if (this.whiteNoiseBuffer) {
        const puff = ctx.createBufferSource();
        puff.buffer = this.whiteNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 3400 * pitch;
        bp.Q.value = 1.4;
        const puffGain = ctx.createGain();
        puffGain.gain.setValueAtTime(0.001, start);
        puffGain.gain.linearRampToValueAtTime(0.2, start + 0.003);
        puffGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.05);
        puff.connect(bp);
        bp.connect(puffGain);
        this.routeToMix(puffGain, 0.22, pan);
        puff.start(start, Math.random() * 0.4);
        puff.stop(start + 0.058);
      }
    }

    // Sparkling High-Frequency Magnesium Flare Ignition Sizzle (3.8kHz–10kHz)
    if (this.whiteNoiseBuffer) {
      const sizzle = ctx.createBufferSource();
      sizzle.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(4200, now + 0.01);
      hp.frequency.exponentialRampToValueAtTime(2800, now + 0.38);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now + 0.01);
      sGain.gain.linearRampToValueAtTime(0.24, now + 0.042);
      sGain.gain.linearRampToValueAtTime(0.16, now + 0.13);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.39);
      sizzle.connect(hp);
      hp.connect(sGain);
      this.routeToMix(sGain, 0.34, 0);
      sizzle.start(now + 0.01, Math.random() * 0.3);
      sizzle.stop(now + 0.42);
    }
  }

  /**
   * Expedition 33 signature crystalline harmonic "SHING!" parry cue.
   * Razor-bright angelic bell/blade glint that cuts cleanly through combat so you can parry by ear.
   */
  public playParryCue(): void {
    const ready = this.ensureReady();
    if (!ready || !this.parryCueBuf) return;
    const { ctx, now } = ready;

    if (now - this.lastParryCueAt < 0.09) return;
    this.lastParryCueAt = now;

    this.duckEngine(0.55, 0.03, 0.14);

    const src = ctx.createBufferSource();
    src.buffer = this.parryCueBuf;
    src.playbackRate.setValueAtTime(0.98 + Math.random() * 0.04, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.62, now);

    src.connect(gain);
    this.routeToMix(gain, 0.34, 0);
    src.start(now);
    src.stop(now + 0.28);
  }

  /**
   * Visceral Perfect Dodge / Power Surge (Pre-baked 48kHz PCM):
   * Brief engine breath -> kinetic shock-deflect punch + resonant titanium ring + warm overcharge swell.
   */
  public playPerfectParry(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    this.duckEngine(0.14, 0.055, 0.36);

    if (this.perfectParryBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.perfectParryBuf;
      src.playbackRate.setValueAtTime(0.99 + Math.random() * 0.03, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.84, now);

      src.connect(gain);
      this.routeToMix(gain, 0.42, 0);
      src.start(now);
      src.stop(now + 0.72);
    }

    if (this.explosionBufs.length > 0) {
      const shock = ctx.createBufferSource();
      shock.buffer = this.explosionBufs[0];
      shock.playbackRate.value = 0.94;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1800, now + 0.02);
      lp.frequency.exponentialRampToValueAtTime(220, now + 0.42);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.46, now + 0.02);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.46);
      shock.connect(lp);
      lp.connect(sGain);
      this.routeToMix(sGain, 0.28, 0);
      shock.start(now + 0.02);
      shock.stop(now + 0.48);
    }
  }

  /**
   * Good Evade: Flare pop + supersonic Doppler missile flyby + warm PCM confirmation pulse.
   */
  public playGoodEvade(): void {
    this.playFlarePop();
    this.playMissileFlyby();
    const ready = this.ensureReady();
    if (!ready || !this.parryCueBuf) return;
    const { ctx, now } = ready;

    const src = ctx.createBufferSource();
    src.buffer = this.parryCueBuf;
    src.playbackRate.setValueAtTime(1.12, now + 0.04);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.42, now + 0.04);

    src.connect(gain);
    this.routeToMix(gain, 0.32, 0);
    src.start(now + 0.04);
    src.stop(now + 0.30);
  }

  /**
   * Massive physical rocket-ignition afterburner WHOOMPH fired on boost engagement.
   */
  private playBoostIgnition(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (this.afterburnerIgniteBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.afterburnerIgniteBuf;
      src.playbackRate.value = 0.96 + Math.random() * 0.08;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.58, now);
      src.connect(gain);
      this.routeToMix(gain, 0.3, 0);
      src.start(now);
    }

    // Subtle rising ion-turbine spool harmonic
    const spool = ctx.createOscillator();
    const sGain = ctx.createGain();
    spool.type = 'sine';
    spool.frequency.setValueAtTime(220, now);
    spool.frequency.exponentialRampToValueAtTime(740, now + 0.24);
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.085, now + 0.055);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);
    spool.connect(sGain);
    this.routeToMix(sGain, 0.32, 0);
    spool.start(now);
    spool.stop(now + 0.33);
  }

  private ensureReady(): ReadyAudio | null {
    if (!this.enabled || !this.ctx || !this.dryBus) return null;
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {
        // Ignore resume failure if called outside user gesture
      });
      return null;
    }
    return {
      ctx: this.ctx,
      dest: this.dryBus,
      now: this.ctx.currentTime,
    };
  }

  private createPanner(ctx: AudioContext): StereoPannerNode | null {
    if (typeof ctx.createStereoPanner === 'function') {
      return ctx.createStereoPanner();
    }
    return null;
  }

  private routeToMix(source: AudioNode, wetAmount: number, pan = 0): void {
    if (!this.ctx || !this.dryBus) return;
    let outNode: AudioNode = source;
    if (pan !== 0) {
      const panner = this.createPanner(this.ctx);
      if (panner) {
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        source.connect(panner);
        outNode = panner;
      }
    }
    outNode.connect(this.dryBus);

    if (wetAmount > 0 && this.reverbSend) {
      const send = this.ctx.createGain();
      send.gain.value = wetAmount;
      outNode.connect(send);
      send.connect(this.reverbSend);
    }
  }

  private duckEngine(depth: number, holdSec: number, recoverSec: number): void {
    if (!this.ctx || !this.engineBus) return;
    const now = this.ctx.currentTime;
    const g = this.engineBus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.05, g.value), now);
    g.linearRampToValueAtTime(Math.max(0.05, depth), now + 0.008);
    g.setValueAtTime(Math.max(0.05, depth), now + 0.008 + holdSec);
    g.linearRampToValueAtTime(1.0, now + 0.008 + holdSec + recoverSec);
  }

  private createSoftClipCurve(drive: number): Float32Array<ArrayBuffer> {
    const samples = 1024;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    const norm = Math.tanh(drive);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * drive) / norm;
    }
    return curve;
  }

  /**
   * Peak-normalizes a stereo AudioBuffer to `targetPeak` while removing any residual DC offset.
   * For seamless looping buffers (`isLoop = true`), uses exact mean subtraction so the wrap seam stays click-free.
   */
  private finalizeStereoBuffer(
    buffer: AudioBuffer,
    targetPeak: number,
    isLoop = false,
  ): void {
    const len = buffer.length;
    let maxAbs = 1e-6;
    if (isLoop) {
      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        let sum = 0;
        for (let i = 0; i < len; i++) sum += data[i];
        const mean = sum / len;
        for (let i = 0; i < len; i++) {
          const y = data[i] - mean;
          data[i] = y;
          const a = y < 0 ? -y : y;
          if (a > maxAbs) maxAbs = a;
        }
      }
    } else {
      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        let prevX = 0;
        let prevY = 0;
        for (let i = 0; i < len; i++) {
          const x = data[i];
          const y = x - prevX + 0.995 * prevY;
          prevX = x;
          prevY = y;
          data[i] = y;
          const a = y < 0 ? -y : y;
          if (a > maxAbs) maxAbs = a;
        }
      }
    }
    const scale = targetPeak / maxAbs;
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] *= scale;
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PRE-BAKED PHYSICAL 48kHz PCM CINEMA SAMPLE SYNTHESIZERS (<20ms total!)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * 1. PHYSICAL SOLID-FUEL ROCKET / SIDEWINDER AIM-9X MISSILE LAUNCH PCM (1.15s stereo)
   * - 0–25ms: Heavy damped steel weapon-bay pneumatic latch THUNK (180–420Hz) + short compressed-air hiss
   * - 20–120ms: VIOLENT ROCKET MOTOR IGNITION ROAR — asymmetric hard-clipped combustion + Mach-crack shocklets
   * - 90–1150ms: TEARING SUPERSONIC ROCKET SCREAM — 32–55Hz plume flutter + receding jet-nozzle LPF (4800Hz -> 650Hz)
   *   + chest-thumping 130–320Hz saturated upper-bass rumble (huge on iPhone speakers!)
   */
  private bakeMissileLaunchBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
    pitchScale: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const maxSvfFc = sr * 0.14;
    const twoPi = Math.PI * 2;
    const inv2p31 = 4.656612873077393e-10;

    const latchSamples = Math.floor(sr * 0.032);
    const latchAttackSamples = Math.max(1, Math.floor(sr * 0.0012));
    const rocketStartSample = Math.floor(sr * 0.014);
    const rocketAttackSamples = Math.max(1, Math.floor(sr * 0.018));
    const shockDenseSamples = Math.floor(sr * 0.13);
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.06));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    // Multiplicative envelope decays (zero Math.exp inside inner loop!)
    const dLatch = Math.exp(-invSr / 0.0075);
    const dAir = Math.exp(-invSr / 0.009);
    const dIgnite = Math.exp(-invSr / 0.075);
    const dPlume = Math.exp(-invSr / 0.42);
    const dShock = Math.exp(-invSr / 0.45);
    const dTear = Math.exp(-invSr / 0.24);
    const dNozzle32 = Math.exp((-32 * invSr) / 0.34);
    const dBody32 = Math.exp((-32 * invSr) / 0.25);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x13579bdf : 0x2468ace0)) | 0) || 1;

      let pink0 = 0;
      let pink1 = 0;
      let pink2 = 0;
      let lowLp = 0;
      let highLp = 0;
      let flutterLp = 0;
      let airLp = 0;
      let svfLow = 0;
      let svfBand = 0;
      let bodyLow = 0;
      let bodyBand = 0;
      let shocklet = 0;

      // Quadrature oscillators for steel latch modes & turbulent 34–52Hz plume flutter
      const phaseOff = ch * 0.42;
      const wSteel1 = twoPi * 215 * pitchScale * invSr;
      const cosS1 = Math.cos(wSteel1);
      const sinS1 = Math.sin(wSteel1);
      let st1S = Math.sin(phaseOff);
      let st1C = Math.cos(phaseOff);

      const wSteel2 = twoPi * 365 * pitchScale * invSr;
      const cosS2 = Math.cos(wSteel2);
      const sinS2 = Math.sin(wSteel2);
      let st2S = Math.sin(phaseOff * 1.3);
      let st2C = Math.cos(phaseOff * 1.3);

      const wFlut1 = twoPi * (34 + (ch === 0 ? 0 : 3.5)) * pitchScale * invSr;
      const cosF1 = Math.cos(wFlut1);
      const sinF1 = Math.sin(wFlut1);
      let fl1S = Math.sin(phaseOff);
      let fl1C = Math.cos(phaseOff);

      const wFlut2 = twoPi * (49 + (ch === 0 ? 2.1 : -1.8)) * pitchScale * invSr;
      const cosF2 = Math.cos(wFlut2);
      const sinF2 = Math.sin(wFlut2);
      let fl2S = Math.sin(phaseOff * 1.7);
      let fl2C = Math.cos(phaseOff * 1.7);

      let latchEnv = 1;
      let airEnv = 1;
      let igniteEnv = 1.55;
      let plumeEnv = 1;
      let shockEnv = 1;
      let tearEnv = 0.42;
      let nozzleExp = 1;
      let bodyExp = 1;
      let f = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 4800 * pitchScale) * invSr);
      let bf = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 310 * pitchScale) * invSr);

      for (let i = 0; i < frameCount; i++) {
        // Inline xorshift32 PRNG
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;

        pink0 = 0.996 * pink0 + white * 0.04;
        pink1 = 0.98 * pink1 + white * 0.055;
        pink2 = 0.92 * pink2 + white * 0.09;
        const turb = pink0 + pink1 + pink2 + white * 0.34;

        // ── PHASE A (0–32ms): Heavy Steel Weapon-Bay Pneumatic Latch THUNK + Compressed-Air Hiss ──
        let latch = 0;
        if (i < latchSamples) {
          const att = i < latchAttackSamples ? i / latchAttackSamples : 1;
          const steelModes = st1S * 0.65 + st2S * 0.35;
          let ns = st1S * cosS1 + st1C * sinS1;
          st1C = st1C * cosS1 - st1S * sinS1;
          st1S = ns;
          ns = st2S * cosS2 + st2C * sinS2;
          st2C = st2C * cosS2 - st2S * sinS2;
          st2S = ns;

          airLp += 0.32 * (white - airLp);
          const airHiss = (white - airLp) * airEnv * 0.55;
          latch = fastTanh((steelModes * latchEnv * att * 1.45 + airHiss) * 2.2) * 0.58;
          latchEnv *= dLatch;
          airEnv *= dAir;
        }

        // ── PHASE B & C (14–1150ms): Violent Solid-Rocket Ignition + Mach Shocklets + Supersonic Plume ──
        let rocket = 0;
        if (i >= rocketStartSample) {
          const ri = i - rocketStartSample;
          if ((ri & 31) === 0) {
            const fc = Math.min(maxSvfFc, (650 + 4150 * nozzleExp) * pitchScale);
            f = 2 * Math.sin(Math.PI * fc * invSr);
            const bodyFc = Math.min(maxSvfFc, (145 + 165 * bodyExp) * pitchScale);
            bf = 2 * Math.sin(Math.PI * bodyFc * invSr);
            nozzleExp *= dNozzle32;
            bodyExp *= dBody32;
          }

          const attack = ri < rocketAttackSamples ? ri / rocketAttackSamples : 1;
          const mainPlumeEnv = attack * (0.42 + igniteEnv) * plumeEnv;

          // Organic 32–55Hz turbulent plume flutter
          flutterLp += 0.006 * (white - flutterLp);
          const flutter = 0.78 + 0.16 * fl1S + 0.1 * fl2S + flutterLp * 2.4;
          let nf = fl1S * cosF1 + fl1C * sinF1;
          fl1C = fl1C * cosF1 - fl1S * sinF1;
          fl1S = nf;
          nf = fl2S * cosF2 + fl2C * sinF2;
          fl2C = fl2C * cosF2 - fl2S * sinF2;
          fl2S = nf;

          // Mach-crack supersonic shocklets
          const shockProb = ri < shockDenseSamples ? 0.011 : 0.0028 * shockEnv;
          const uRand = (white + 1) * 0.5;
          if (uRand < shockProb) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            const r2 = (s | 0) * inv2p31;
            shocklet += (r2 > 0 ? 1 : -1) * (0.65 + (r2 < 0 ? -r2 : r2) * 0.85);
          }
          shocklet *= 0.84;
          if (shocklet < 1e-9 && shocklet > -1e-9) shocklet = 0;

          // Asymmetric hard-clipped rocket combustion roar
          const rawCombust = (turb * 1.25 + shocklet * 0.95) * (1.2 + igniteEnv * 0.95);
          const combust = fastTanh((rawCombust + 0.16 * rawCombust * rawCombust) * 4.5);

          // Receding jet-nozzle SVF lowpass (4800Hz -> 650Hz)
          const svfHigh = combust - svfLow - 0.85 * svfBand;
          svfBand += f * svfHigh;
          svfLow += f * svfBand;

          // Chest-thumping 130–320Hz saturated upper-bass rocket body (massive on iPhone speakers!)
          lowLp += 0.048 * (white - lowLp);
          const bodyIn = fastTanh(lowLp * 9.5);
          const bodyHigh = bodyIn - bodyLow - 0.9 * bodyBand;
          bodyBand += bf * bodyHigh;
          bodyLow += bf * bodyBand;

          // Supersonic exhaust tearing screech
          highLp += 0.28 * (combust - highLp);
          const tearingAir = (combust - highLp) * tearEnv;

          rocket =
            (svfLow * 0.72 + svfBand * 0.38 + bodyBand * 0.78 + tearingAir) *
            mainPlumeEnv *
            flutter;

          igniteEnv = igniteEnv > 1e-9 ? igniteEnv * dIgnite : 0;
          plumeEnv = plumeEnv > 1e-9 ? plumeEnv * dPlume : 0;
          shockEnv = shockEnv > 1e-9 ? shockEnv * dShock : 0;
          tearEnv = tearEnv > 1e-9 ? tearEnv * dTear : 0;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((latch + rocket) * 1.35) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.94, false);
    return buffer;
  }

  /**
   * 2. PHYSICAL DEADLY WARHEAD & SHIP EXPLOSION PCM BANK
   * - 'warhead' (1.35s): Sharp, violent armor-piercing missile warhead blast
   * - 'massive' (1.85s): Colossal capital/ship-kill explosion + rolling thunder + hull tear
   * - 'reactor' (1.55s): Cataclysmic plasma reactor breach + ionized roar + sparks
   * ZERO synthetic sine pitch-drops!
   */
  private bakeExplosionBuffer(
    ctx: AudioContext,
    durationSec: number,
    variant: 'warhead' | 'massive' | 'reactor',
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const maxSvfFc = sr * 0.14;
    const twoPi = Math.PI * 2;
    const inv2p31 = 4.656612873077393e-10;

    const bodyTau = variant === 'massive' ? 0.42 : variant === 'reactor' ? 0.34 : 0.25;
    const rumbleTau = variant === 'massive' ? 0.68 : variant === 'reactor' ? 0.56 : 0.44;
    const shockDrive = variant === 'warhead' ? 7.6 : 6.8;
    const isReactor = variant === 'reactor';
    const metalProb = variant === 'massive' ? 0.0014 : 0.0009;

    const shockSamples = Math.floor(sr * 0.022);
    const nWavePosSamples = Math.max(1, Math.floor(sr * 0.0038));
    const shockAttSamples = Math.max(1, Math.floor(sr * 0.0004));
    const slamAttSamples = Math.max(1, Math.floor(sr * 0.006));
    const rumbleAttSamples = Math.max(1, Math.floor(sr * 0.025));
    const metalStart = Math.floor(sr * 0.015);
    const metalEnd = Math.floor(sr * 0.42);
    const sparkStart = Math.floor(sr * 0.01);
    const sparkKnee = Math.floor(sr * 0.18);
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.09));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    // Multiplicative envelope decays
    const dRare = Math.exp(-invSr / 0.0042);
    const dSnap = Math.exp(-invSr / 0.0055);
    const dSlam = Math.exp(-invSr / bodyTau);
    const dRumble = Math.exp(-invSr / rumbleTau);
    const dSparkDens = Math.exp(-invSr / (rumbleTau * 0.85));
    const dSparkAmp = Math.exp(-invSr / (rumbleTau * 1.15));
    const dReactor = Math.exp(-invSr / 0.32);
    const dSlamFc32 = Math.exp((-32 * invSr) / 0.14);
    const dFireFc32 = Math.exp((-32 * invSr) / (rumbleTau * 0.58));
    const dReactorF32 = Math.exp((-32 * invSr) / 0.19);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x55aa33cc : 0xaa55cc33)) | 0) || 1;

      let brown = 0;
      let pink0 = 0;
      let pink1 = 0;
      let rumbleLp = 0;
      let billowLp = 0;
      let slamLow = 0;
      let slamBand = 0;
      let fireLow = 0;
      let fireBand = 0;
      let metalLow = 0;
      let metalBand = 0;
      let metalBurstEnv = 0;
      let mf = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 1250) * invSr);
      let sparkState = 0;
      let sparkLp = 0;
      let plasmaPhase = ch * 0.7;

      let rareEnv = 1;
      let snapEnv = 1;
      let slamEnv = 1;
      let rumbleEnv = 1;
      let sparkDensEnv = 1;
      let sparkAmpEnv = 0.48;
      let reactorEnv = 0.34;
      let slamFcExp = 1;
      let fireFcExp = 1;
      let reactorFExp = 1;

      let sf = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 360) * invSr);
      let ff = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 2515) * invSr);
      let rStep = twoPi * 1015 * invSr;

      for (let i = 0; i < frameCount; i++) {
        if ((i & 31) === 0) {
          const slamFc = Math.min(maxSvfFc, 95 + 265 * slamFcExp);
          sf = 2 * Math.sin(Math.PI * slamFc * invSr);
          const fireFc = Math.min(maxSvfFc, 165 + 2350 * fireFcExp);
          ff = 2 * Math.sin(Math.PI * fireFc * invSr);
          slamFcExp = slamFcExp > 1e-9 ? slamFcExp * dSlamFc32 : 0;
          fireFcExp = fireFcExp > 1e-9 ? fireFcExp * dFireFc32 : 0;
          if (isReactor) {
            rStep = twoPi * (135 + 880 * reactorFExp) * invSr;
            reactorFExp = reactorFExp > 1e-9 ? reactorFExp * dReactorF32 : 0;
          }
        }

        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;

        brown = 0.992 * brown + white * 0.085;
        pink0 = 0.995 * pink0 + white * 0.045;
        pink1 = 0.965 * pink1 + white * 0.08;
        const turb = pink0 + pink1 + white * 0.28;

        // ── 0–22ms: SUPERSONIC EXPLOSIVE N-WAVE SHOCKFRONT CRACK ──
        let shock = 0;
        if (i < shockSamples) {
          let nWave: number;
          if (i < nWavePosSamples) {
            nWave = 1.0 - (i / nWavePosSamples) * 1.45;
          } else {
            nWave = -0.45 * rareEnv;
            rareEnv *= dRare;
          }
          const rawShock = nWave * 1.35 + white * snapEnv * 1.9;
          const att = i < shockAttSamples ? i / shockAttSamples : 1;
          shock = fastTanh((rawShock + 0.22 * rawShock * rawShock) * shockDrive) * att;
          snapEnv *= dSnap;
        }

        // ── 8–480ms: MASSIVE PSYCHOACOUSTIC CHEST-SLAM BODY (85–380Hz saturated!) ──
        const slamAtt = i < slamAttSamples ? i / slamAttSamples : 1;
        const satBass = fastTanh((brown * 5.2 + 0.18 * brown * brown) * 2.4);
        const slamHigh = satBass - slamLow - 0.85 * slamBand;
        slamBand += sf * slamHigh;
        slamLow += sf * slamBand;
        const chestSlam = (slamLow * 0.65 + slamBand * 0.85) * slamEnv * slamAtt;

        // ── 20–420ms: JAGGED METALLIC HULL TEARING BURSTS ──
        let hullTear = 0;
        if (i > metalStart && i < metalEnd) {
          const uRand = (white + 1) * 0.5;
          if (uRand < metalProb) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            const r2 = ((s | 0) * inv2p31 + 1) * 0.5;
            metalBurstEnv = 0.55 + r2 * 0.75;
            const metalFc = Math.min(maxSvfFc, 720 + ((r2 * 1.73) % 1) * 1950);
            mf = 2 * Math.sin(Math.PI * metalFc * invSr);
          }
          if (metalBurstEnv > 0.01) {
            metalBurstEnv *= 0.9965;
            const mHigh = fastTanh(white * 3.0) - metalLow - 0.24 * metalBand;
            metalBand += mf * mHigh;
            metalLow += mf * metalBand;
            hullTear = metalBand * metalBurstEnv * 0.36;
          } else {
            metalBurstEnv = 0;
          }
        }

        // ── 80–1850ms: ROILING FIREBALL RUMBLE + GRANULAR SHRAPNEL CRACKLE ──
        billowLp += 0.0018 * (white - billowLp);
        const billow = 0.72 + fastTanh(billowLp * 18) * 0.45;
        const rAtt = i < rumbleAttSamples ? i / rumbleAttSamples : 1;

        const fireIn = fastTanh((turb * 1.8 + brown * 1.4) * 2.8);
        const fireHigh = fireIn - fireLow - 0.95 * fireBand;
        fireBand += ff * fireHigh;
        fireLow += ff * fireBand;

        rumbleLp += 0.032 * (fireLow - rumbleLp);
        const fireball = (fireLow * 0.72 + rumbleLp * 0.55) * rumbleEnv * rAtt * billow;

        // Granular stochastic fire-crackle & shrapnel sparks (independent L/R!)
        if (i > sparkStart) {
          const sparkDensity = i < sparkKnee ? 0.0045 : 0.0018 * sparkDensEnv;
          if (i >= sparkKnee && sparkDensEnv > 1e-9) sparkDensEnv *= dSparkDens;
          const uSp = (white + 1) * 0.5;
          if (uSp < sparkDensity) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            const r2 = (s | 0) * inv2p31;
            sparkState += (r2 > 0 ? 1 : -1) * (0.45 + (r2 < 0 ? -r2 : r2) * 0.95);
          }
        }
        sparkState *= 0.86;
        if (sparkState < 1e-9 && sparkState > -1e-9) sparkState = 0;
        sparkLp += 0.35 * (sparkState - sparkLp);
        if (sparkLp < 1e-9 && sparkLp > -1e-9) sparkLp = 0;
        const shrapnel = (sparkState - sparkLp * 0.6) * sparkAmpEnv;

        // Optional Reactor Breach ionized plasma tear
        let reactorTear = 0;
        if (isReactor && reactorEnv > 1e-9) {
          plasmaPhase += rStep;
          const ionized = fastTanh(
            (fastSin(plasmaPhase) + 0.55 * fastSin(plasmaPhase * 2.41 + turb * 2.2)) * 3.4,
          );
          reactorTear = ionized * reactorEnv;
          reactorEnv = reactorEnv > 1e-9 ? reactorEnv * dReactor : 0;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        const sum =
          shock * 0.85 +
          chestSlam * 0.92 +
          fireball * 0.78 +
          hullTear +
          shrapnel +
          reactorTear;

        data[i] = fastTanh(sum * 1.45) * fadeOut;

        slamEnv = slamEnv > 1e-9 ? slamEnv * dSlam : 0;
        rumbleEnv = rumbleEnv > 1e-9 ? rumbleEnv * dRumble : 0;
        sparkAmpEnv = sparkAmpEnv > 1e-9 ? sparkAmpEnv * dSparkAmp : 0;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.96, false);
    return buffer;
  }

  /**
   * 3. HEAVY BALLISTIC STARFIGHTER PLASMA CANNON PCM (0.24s stereo, 3 variations)
   * ZERO cartoon high-pitched sine-sweep "pew"! Pure physical weapon lethality:
   * - Layer A (0–12ms): Violent ballistic plasma-accelerator CRACK (asymmetric hard-clipped hpNoise * 7.5 + 2.0–6.2kHz electric snap)
   * - Layer B (0–52ms): Heavy hull-kicking cannon chamber THUMP (110–275Hz saturated odd/even harmonic kinetic punch)
   * - Layer C (3–115ms): Snarling, tearing superheated plasma whip (heavily overdriven resonant SVF bandpass turbulence 2100Hz -> 440Hz, Q=2.6)
   *   blended with a SHORT (32ms max!) gritty metallic comb-resonated plasma bite (520Hz -> 195Hz)
   * - Layer D (40–210ms): Crisp airy stereo-decorrelated ion-discharge sizzle tail
   */
  private bakeStarWarsLaserBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
    pitchScale: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const maxSvfFc = sr * 0.145;
    const twoPi = Math.PI * 2;
    const inv2p31 = 4.656612873077393e-10;

    // Layer timing windows
    const crackSamples = Math.floor(sr * 0.014);
    const nWavePosSamples = Math.max(1, Math.floor(sr * 0.0018));
    const crackAttSamples = Math.max(1, Math.floor(sr * 0.0003));

    const thumpSamples = Math.floor(sr * 0.068);
    const thumpAttSamples = Math.max(1, Math.floor(sr * 0.0015));

    const whipStartSample = Math.floor(sr * 0.003);
    const whipAttSamples = Math.max(1, Math.floor(sr * 0.003));
    const whipEndSample = Math.min(frameCount, Math.floor(sr * 0.145));

    // Strictly 32ms max metallic comb-resonated plasma bite (3ms -> 35ms)
    const biteLenSamples = Math.max(1, Math.floor(sr * 0.032));
    const biteEndSample = Math.min(frameCount, whipStartSample + biteLenSamples);
    const biteFadeSamples = Math.max(1, Math.floor(sr * 0.004));
    const biteFadeStart = biteEndSample - biteFadeSamples;
    const invBiteFade = 1 / biteFadeSamples;
    const combBufLen = Math.ceil(sr / 140) + 8;

    const sizzleStartSample = Math.floor(sr * 0.026);
    const sizzleRampSamples = Math.max(1, Math.floor(sr * 0.016));
    const sizzleEndSample = Math.min(frameCount, Math.floor(sr * 0.228));

    const fadeInSamples = Math.max(1, Math.floor(sr * 0.0005));
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.018));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    // Multiplicative envelope & sweep decays (zero Math.exp inside inner loop)
    const dRare = Math.exp(-invSr / 0.0024);
    const dCrack = Math.exp(-invSr / 0.0044);
    const dSnap = Math.exp(-invSr / 0.0048);
    const dSnapFc16 = Math.exp((-16 * invSr) / 0.0052);

    const dThumpEnv = Math.exp(-invSr / 0.021);
    const dThumpTone = Math.exp(-invSr / 0.015);
    const dThumpFc16 = Math.exp((-16 * invSr) / 0.018);

    const dWhipEnv = Math.exp(-invSr / 0.042);
    const dWhipFc16 = Math.exp((-16 * invSr) / 0.034);
    const whipDamp = 1 / 2.6; // Q = 2.6 resonant plasma whip

    const dBiteF = Math.exp(-invSr / 0.013);
    const dBiteEnv = Math.exp(-invSr / 0.011);

    const dSizzleEnv = Math.exp(-invSr / 0.062);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x11223344 : 0x55667788)) | 0) || 1;

      const combBuf = new Float32Array(combBufLen);
      let combWrite = 0;

      // Noise & filter states
      let brown = 0;
      let pink0 = 0;
      let pink1 = 0;
      let hpLp = 0;
      let ionLp1 = 0;
      let ionLp2 = 0;
      let crackleLp = 0;
      let microArc = 0;
      let sizzleArc = 0;

      // SVF states: Layer A electric snap, Layer B chamber thump, Layer C plasma whip
      let snapLow = 0;
      let snapBand = 0;
      let thumpLow = 0;
      let thumpBand = 0;
      let whipLow = 0;
      let whipBand = 0;

      // Envelopes & sweep states
      let rareEnv = 1;
      let crackEnv = 1;
      let snapEnv = 1;
      let snapFcExp = 1;
      let fSnap = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 6200 * pitchScale) * invSr);

      let thumpEnv = 1;
      let thumpToneEnv = 1;
      let thumpFcExp = 1;
      let chamberPhase = ch * 0.22;
      let fThump = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 275 * pitchScale) * invSr);

      let whipEnv = 1;
      let whipFcExp = 1;
      let fWhip = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 2100 * pitchScale) * invSr);

      let biteFExp = 1;
      let biteEnv = 1;
      let sizzleEnv = 1;

      for (let i = 0; i < frameCount; i++) {
        // Inline xorshift32 PRNG
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;

        brown = 0.985 * brown + white * 0.14;
        pink0 = 0.99 * pink0 + white * 0.065;
        pink1 = 0.94 * pink1 + white * 0.11;
        const turb = pink0 + pink1 + white * 0.34;

        hpLp += 0.22 * (white - hpLp);
        const hpNoise = white - hpLp;

        // ── LAYER A (0–12ms): Violent Ballistic Plasma-Accelerator CRACK ──
        let crack = 0;
        if (i < crackSamples) {
          if ((i & 15) === 0) {
            const snapFc = Math.min(maxSvfFc, (2000 + 4200 * snapFcExp) * pitchScale);
            fSnap = 2 * Math.sin(Math.PI * snapFc * invSr);
            snapFcExp *= dSnapFc16;
          }
          let nWave: number;
          if (i < nWavePosSamples) {
            nWave = 1.0 - (i / nWavePosSamples) * 1.45;
          } else {
            nWave = -0.45 * rareEnv;
            rareEnv *= dRare;
          }

          const rawCrack = hpNoise + 0.22 * hpNoise * hpNoise;
          const crackCore = fastTanh(rawCrack * 7.5) * crackEnv;

          const snapIn = fastTanh(white * 4.5);
          const snapHigh = snapIn - snapLow - 0.72 * snapBand;
          snapBand += fSnap * snapHigh;
          snapLow += fSnap * snapBand;

          const attA = i < crackAttSamples ? i / crackAttSamples : 1;
          crack = (crackCore * 0.76 + snapBand * snapEnv * 0.72 + nWave * crackEnv * 0.45) * attA;

          crackEnv *= dCrack;
          snapEnv *= dSnap;
        }

        // ── LAYER B (0–52ms): Heavy Hull-Kicking Cannon Chamber THUMP (110–275Hz) ──
        let thump = 0;
        if (i < thumpSamples) {
          const chamberFreq = (110 + 165 * thumpFcExp) * pitchScale;
          if ((i & 15) === 0) {
            fThump = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, chamberFreq) * invSr);
            thumpFcExp *= dThumpFc16;
          }
          chamberPhase += twoPi * chamberFreq * invSr;

          const attB = i < thumpAttSamples ? i / thumpAttSamples : 1;
          // Odd + even harmonic saturation so the cannon punch hits hard on iPhone speakers!
          const chamberRaw = brown * 4.6 + fastSin(chamberPhase) * thumpToneEnv * 0.62;
          const chamberSat = fastTanh((chamberRaw + 0.28 * chamberRaw * chamberRaw) * 3.8);

          const thHigh = chamberSat - thumpLow - 0.78 * thumpBand;
          thumpBand += fThump * thHigh;
          thumpLow += fThump * thumpBand;

          thump = (thumpLow * 0.56 + thumpBand * 0.96) * thumpEnv * attB;
          thumpEnv *= dThumpEnv;
          thumpToneEnv *= dThumpTone;
        }

        // ── LAYER C (3–115ms): Snarling Superheated Plasma Whip + 32ms Comb-Resonated Bite ──
        let plasmaWhip = 0;
        let combBite = 0;
        if (i >= whipStartSample && i < whipEndSample) {
          const wi = i - whipStartSample;
          if ((wi & 15) === 0) {
            const whipFc = Math.min(maxSvfFc, (440 + 1660 * whipFcExp) * pitchScale);
            fWhip = 2 * Math.sin(Math.PI * whipFc * invSr);
            whipFcExp = whipFcExp > 1e-9 ? whipFcExp * dWhipFc16 : 0;
          }

          // Micro-shocklets inside the plasma stream for violent tearing texture
          if ((white + 1) * 0.5 < 0.012) {
            microArc += (white > 0 ? 1 : -1) * 0.85;
          }
          microArc *= 0.82;
          if (microArc < 1e-9 && microArc > -1e-9) microArc = 0;

          const attC = wi < whipAttSamples ? wi / whipAttSamples : 1;
          const turbIn = fastTanh((turb * 1.95 + microArc * 0.9 + 0.18 * turb * turb) * 4.4);
          const wHigh = turbIn - whipLow - whipDamp * whipBand;
          whipBand += fWhip * wHigh;
          whipLow += fWhip * whipBand;

          plasmaWhip = fastTanh(whipBand * 2.5) * whipEnv * attC;
          whipEnv = whipEnv > 1e-9 ? whipEnv * dWhipEnv : 0;

          // SHORT (32ms max!) gritty metallic comb-resonated plasma bite (520Hz -> 195Hz)
          if (i < biteEndSample) {
            const biteFreq = (195 + 325 * biteFExp) * pitchScale;
            let delay = sr / biteFreq;
            if (delay < 2) delay = 2;
            if (delay > combBufLen - 2) delay = combBufLen - 2;

            let readPos = combWrite - delay;
            if (readPos < 0) readPos += combBufLen;
            const idx0 = readPos | 0;
            const frac = readPos - idx0;
            const idx1 = idx0 + 1 >= combBufLen ? 0 : idx0 + 1;
            const delayed = combBuf[idx0] + (combBuf[idx1] - combBuf[idx0]) * frac;

            const excite = fastTanh((hpNoise * 1.45 + microArc * 0.85) * 4.0);
            const combOut = fastTanh(excite * 0.55 + delayed * 0.68);
            combBuf[combWrite] = combOut;
            combWrite++;
            if (combWrite >= combBufLen) combWrite = 0;

            const biteFade = i > biteFadeStart ? (biteEndSample - i) * invBiteFade : 1;
            combBite = combOut * biteEnv * attC * biteFade;

            biteFExp *= dBiteF;
            biteEnv *= dBiteEnv;
          }
        }

        // ── LAYER D (40–210ms): Crisp Airy Stereo-Decorrelated Ion-Discharge Sizzle Tail ──
        let sizzle = 0;
        if (i >= sizzleStartSample && i < sizzleEndSample) {
          const si = i - sizzleStartSample;
          const sAtt = si < sizzleRampSamples ? si / sizzleRampSamples : 1;

          // Independent L/R stochastic high-voltage ionization micro-crackle
          const uSp = (white + 1) * 0.5;
          if (uSp < 0.0085 * sizzleEnv) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            const r2 = (s | 0) * inv2p31;
            sizzleArc += (r2 > 0 ? 1 : -1) * (0.5 + (r2 < 0 ? -r2 : r2) * 0.85);
          }
          sizzleArc *= 0.82;
          if (sizzleArc < 1e-9 && sizzleArc > -1e-9) sizzleArc = 0;
          crackleLp += 0.36 * (sizzleArc - crackleLp);
          const hvCrackle = sizzleArc - crackleLp * 0.65;

          // Crisp airy ionization hiss (~2.8kHz–7.5kHz)
          ionLp1 += 0.32 * (white - ionLp1);
          const hiAir = white - ionLp1;
          ionLp2 += 0.72 * (hiAir - ionLp2);
          sizzle = (hvCrackle * 0.78 + ionLp2 * 0.52) * sizzleEnv * sAtt;

          sizzleEnv = sizzleEnv > 1e-9 ? sizzleEnv * dSizzleEnv : 0;
        }

        const fadeIn = i < fadeInSamples ? i / fadeInSamples : 1;
        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;

        const sum =
          crack * 0.92 +
          thump * 0.96 +
          plasmaWhip * 0.88 +
          combBite * 0.54 +
          sizzle * 0.64;

        data[i] = fastTanh(sum * 1.32) * fadeIn * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.95, false);
    return buffer;
  }

  /**
   * 4. MENACING METALLIC TURBULENT ENEMY PLASMA BOLT PCM (0.26s stereo)
   * Aggressive plasma muzzle crack + turbulent twin-formant snarling alien-interceptor plasma
   * + stereo metallic comb bite + sizzling ionization wake (far less synthetic, menacing & crisp!).
   */
  private bakeEnemyLaserBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
    pitchScale: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const maxSvfFc = sr * 0.14;
    const twoPi = Math.PI * 2;
    const inv2p31 = 4.656612873077393e-10;

    const crackSamples = Math.floor(sr * 0.012);
    const attSamples = Math.max(1, Math.floor(sr * 0.002));
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.022));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    const dCrack = Math.exp(-invSr / 0.0042);
    const dSnarlF = Math.exp(-invSr / 0.042);
    const dModF = Math.exp(-invSr / 0.048);
    const dEnv = Math.exp(-invSr / 0.072);
    const dWake = Math.exp(-invSr / 0.085);
    const dFcA16 = Math.exp((-16 * invSr) / 0.055);
    const dFcB16 = Math.exp((-16 * invSr) / 0.062);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x336699cc : 0xcc996633)) | 0) || 1;

      // Stereo-offset metallic barrel comb resonator (~2.05ms L / ~2.55ms R)
      const combDelay = Math.max(12, Math.floor(sr * (ch === 0 ? 0.00205 : 0.00255)));
      const combBuf = new Float32Array(combDelay);
      let combIdx = 0;

      let pink0 = 0;
      let pink1 = 0;
      let hpLp = 0;
      let fALow = 0;
      let fABand = 0;
      let fBLow = 0;
      let fBBand = 0;
      let wakeArc = 0;
      let wakeLp = 0;

      let pCar = ch * 0.35;
      let pMod = ch * 0.17;

      let crackEnv = 1;
      let snarlFExp = 1;
      let modFExp = 1;
      let env = 1;
      let wakeEnv = 0.52;
      let fcAExp = 1;
      let fcBExp = 1;
      let fA = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 1950 * pitchScale) * invSr);
      let fB = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 840 * pitchScale) * invSr);

      for (let i = 0; i < frameCount; i++) {
        if ((i & 15) === 0) {
          const fcA = Math.min(maxSvfFc, (480 + 1470 * fcAExp) * pitchScale);
          fA = 2 * Math.sin(Math.PI * fcA * invSr);
          const fcB = Math.min(maxSvfFc, (230 + 610 * fcBExp) * pitchScale);
          fB = 2 * Math.sin(Math.PI * fcB * invSr);
          fcAExp = fcAExp > 1e-9 ? fcAExp * dFcA16 : 0;
          fcBExp = fcBExp > 1e-9 ? fcBExp * dFcB16 : 0;
        }

        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;

        pink0 = 0.988 * pink0 + white * 0.07;
        pink1 = 0.935 * pink1 + white * 0.12;
        const turb = pink0 + pink1 + white * 0.36;

        hpLp += 0.24 * (white - hpLp);
        const hpNoise = white - hpLp;

        // 0–12ms: Sharp metallic plasma-bolt crack
        let crack = 0;
        if (i < crackSamples) {
          crack = fastTanh((hpNoise + 0.2 * hpNoise * hpNoise) * 6.8) * crackEnv;
          crackEnv *= dCrack;
        }

        // Gritty metallic FM snarl heavily blended with turbulent plasma noise
        const modFreq = (58 + 115 * modFExp) * pitchScale;
        pMod += twoPi * modFreq * invSr;
        const carFreq = (135 + 245 * snarlFExp) * pitchScale + fastSin(pMod) * (145 * snarlFExp);
        pCar += twoPi * (carFreq > 45 ? carFreq : 45) * invSr;

        const metalCore = fastTanh(
          (fastSin(pCar) * 0.65 + fastSin(pCar * 2.41 + turb * 1.8) * 0.45) * 3.0,
        );
        const rawPlasma = fastTanh((turb * 1.85 + metalCore * 0.55 + 0.16 * turb * turb) * 3.6);

        // Metallic stereo comb-resonated excitation
        const combDelayed = combBuf[combIdx];
        const combOut = fastTanh(rawPlasma * 0.72 + combDelayed * 0.56);
        combBuf[combIdx] = combOut;
        combIdx++;
        if (combIdx >= combDelay) combIdx = 0;

        // Twin menacing resonant SVF formants
        const hA = combOut - fALow - 0.32 * fABand;
        fABand += fA * hA;
        fALow += fA * fABand;

        const hB = combOut - fBLow - 0.36 * fBBand;
        fBBand += fB * hB;
        fBLow += fB * fBBand;

        // Sizzling plasma wake micro-arcs
        if ((white + 1) * 0.5 < 0.007 * wakeEnv) {
          wakeArc += (white > 0 ? 1 : -1) * 0.75;
        }
        wakeArc *= 0.83;
        if (wakeArc < 1e-9 && wakeArc > -1e-9) wakeArc = 0;
        wakeLp += 0.34 * (wakeArc - wakeLp);
        const wake = (wakeArc - wakeLp * 0.6 + hpNoise * 0.28) * wakeEnv;

        const att = i < attSamples ? i / attSamples : 1;
        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;

        const body = fastTanh((fABand * 0.74 + fBBand * 0.62) * 1.9) * env * att;
        data[i] = fastTanh((crack * 0.75 + body * 0.94 + wake * 0.45) * 1.4) * fadeOut;

        snarlFExp = snarlFExp > 1e-9 ? snarlFExp * dSnarlF : 0;
        modFExp = modFExp > 1e-9 ? modFExp * dModF : 0;
        env = env > 1e-9 ? env * dEnv : 0;
        wakeEnv = wakeEnv > 1e-9 ? wakeEnv * dWake : 0;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.93, false);
    return buffer;
  }

  /**
   * 5. PHYSICAL GLASS-PLASMA ENEMY SHIELD SHATTER PCM BURST (0.95s stereo)
   * Baked once in unlock() for an UNFORGETTABLE Halo/Apex-grade shield-break dopamine moment:
   * - 0–20ms: Violent electromagnetic capacitor POP (asymmetric N-wave + hard-clipped HV arc crack)
   * - 0–185ms: Punchy 130–340Hz saturated chest-thump (huge impact on iPhone speakers!)
   * - 2–820ms: Blinding cascading high-voltage glass/crystal splinter crackle (2.2kHz–8.8kHz, 4 damped quadrature shard voices/ch!)
   * - 18–840ms: Descending dying shield-generator power-down whine (1100Hz -> 180Hz with emitter sputter)
   */
  private bakeShieldShatterBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const maxSvfFc = sr * 0.14;
    const maxShardFc = Math.min(8800, sr * 0.44);
    const twoPi = Math.PI * 2;
    const inv2p31 = 4.656612873077393e-10;

    // Timing windows
    const popSamples = Math.floor(sr * 0.022);
    const popPosSamples = Math.max(1, Math.floor(sr * 0.003));
    const popAttSamples = Math.max(1, Math.floor(sr * 0.0003));

    const thumpSamples = Math.floor(sr * 0.21);
    const thumpAttSamples = Math.max(1, Math.floor(sr * 0.004));

    const shardStart = Math.floor(sr * 0.002);
    const shardDenseEnd = Math.floor(sr * 0.16);
    const shardTriggerEnd = Math.floor(sr * 0.78);

    const genStart = Math.floor(sr * 0.018);
    const genAttSamples = Math.max(1, Math.floor(sr * 0.024));
    const genEnd = Math.min(frameCount, Math.floor(sr * 0.86));

    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.065));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    // Multiplicative decays
    const dPopRare = Math.exp(-invSr / 0.0042);
    const dPopEnv = Math.exp(-invSr / 0.0058);
    const dThumpEnv = Math.exp(-invSr / 0.066);
    const dThumpFc16 = Math.exp((-16 * invSr) / 0.048);
    const dShardDens = Math.exp(-invSr / 0.24);
    const dShardAmp = Math.exp(-invSr / 0.34);
    const dArcEnv = Math.exp(-invSr / 0.22);
    const dGenF = Math.exp(-invSr / 0.23);
    const dGenEnv = Math.exp(-invSr / 0.28);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x2a71e5c3 : 0xc5e17a29)) | 0) || 1;

      let brown = 0;
      let pink0 = 0;
      let hpLp = 0;
      let thumpLow = 0;
      let thumpBand = 0;
      let arcState = 0;
      let arcLp = 0;

      // 4 unconditionally-stable damped quadrature crystal-shard resonators (2.2kHz–8.8kHz)
      let r0 = 0;
      let im0 = 0;
      let c0 = 1;
      let s0 = 0;
      let dec0 = 0.995;

      let r1 = 0;
      let im1 = 0;
      let c1 = 1;
      let s1 = 0;
      let dec1 = 0.995;

      let r2 = 0;
      let im2 = 0;
      let c2 = 1;
      let s2 = 0;
      let dec2 = 0.995;

      let r3 = 0;
      let im3 = 0;
      let c3 = 1;
      let s3 = 0;
      let dec3 = 0.995;

      let nextVoice = ch; // Stagger initial voice assignment L/R

      // Dying emitter sputter quadrature LFO (~41Hz L / 45Hz R)
      const wSput = twoPi * (ch === 0 ? 41 : 45) * invSr;
      const cosSp = Math.cos(wSput);
      const sinSp = Math.sin(wSput);
      let spS = Math.sin(ch * 1.1);
      let spC = Math.cos(ch * 1.1);

      let popRareEnv = 1;
      let popEnv = 1;
      let thumpEnv = 1;
      let thumpFcExp = 1;
      let thumpPhase = ch * 0.25;
      let fThump = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 340) * invSr);

      let shardDensEnv = 1;
      let shardAmpEnv = 1;
      let arcEnv = 0.95;

      let genFExp = 1;
      let genEnv = 0.56;
      let genPhase = ch * 0.4;

      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;

        brown = 0.987 * brown + white * 0.125;
        pink0 = 0.975 * pink0 + white * 0.085;
        hpLp += 0.28 * (white - hpLp);
        const hpNoise = white - hpLp;

        // ── 0–20ms: Violent Electromagnetic Capacitor POP ──
        let capPop = 0;
        if (i < popSamples) {
          let nWave: number;
          if (i < popPosSamples) {
            nWave = 1.0 - (i / popPosSamples) * 1.5;
          } else {
            nWave = -0.5 * popRareEnv;
            popRareEnv *= dPopRare;
          }
          const rawPop = nWave * 1.35 + hpNoise * 1.95;
          const attP = i < popAttSamples ? i / popAttSamples : 1;
          capPop = fastTanh((rawPop + 0.24 * rawPop * rawPop) * 7.8) * popEnv * attP;
          popEnv *= dPopEnv;
        }

        // ── 0–185ms: Punchy 130–340Hz Saturated Chest-Thump ──
        let chestThump = 0;
        if (i < thumpSamples) {
          const thumpFc = 130 + 210 * thumpFcExp;
          if ((i & 15) === 0) {
            fThump = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, thumpFc) * invSr);
            thumpFcExp = thumpFcExp > 1e-9 ? thumpFcExp * dThumpFc16 : 0;
          }
          thumpPhase += twoPi * thumpFc * invSr;
          const attT = i < thumpAttSamples ? i / thumpAttSamples : 1;
          const bRaw = brown * 4.8 + fastSin(thumpPhase) * 0.65;
          const bSat = fastTanh((bRaw + 0.26 * bRaw * bRaw) * 3.8);
          const tHigh = bSat - thumpLow - 0.72 * thumpBand;
          thumpBand += fThump * tHigh;
          thumpLow += fThump * thumpBand;

          chestThump = (thumpLow * 0.58 + thumpBand * 0.94) * thumpEnv * attT;
          thumpEnv = thumpEnv > 1e-9 ? thumpEnv * dThumpEnv : 0;
        }

        // ── 2–820ms: Blinding Cascading High-Voltage Glass/Crystal Splinter Crackle (2.2kHz–8.8kHz) ──
        if (i >= shardStart && i < shardTriggerEnd) {
          const trigProb = i < shardDenseEnd ? 0.0052 : 0.0017 * shardDensEnv;
          if (i >= shardDenseEnd && shardDensEnv > 1e-9) shardDensEnv *= dShardDens;

          const uRand = (white + 1) * 0.5;
          if (uRand < trigProb) {
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            const u1 = ((s | 0) * inv2p31 + 1) * 0.5;
            s ^= s << 13;
            s ^= s >>> 17;
            s ^= s << 5;
            const u2 = ((s | 0) * inv2p31 + 1) * 0.5;

            // Random glassy shard pitch across 2.2kHz–8.8kHz with short crystalline ring (14–46ms)
            const shardFreq = Math.min(maxShardFc, 2200 + u1 * (maxShardFc - 2200));
            const w = twoPi * shardFreq * invSr;
            const c = Math.cos(w);
            const sn = Math.sin(w);
            const tau = 0.014 + u2 * 0.032;
            const dec = Math.exp(-invSr / tau);
            const amp = (0.55 + u2 * 0.65) * shardAmpEnv;

            const v = nextVoice & 3;
            nextVoice++;
            if (v === 0) {
              r0 += amp;
              c0 = c;
              s0 = sn;
              dec0 = dec;
            } else if (v === 1) {
              r1 += amp;
              c1 = c;
              s1 = sn;
              dec1 = dec;
            } else if (v === 2) {
              r2 += amp;
              c2 = c;
              s2 = sn;
              dec2 = dec;
            } else {
              r3 += amp;
              c3 = c;
              s3 = sn;
              dec3 = dec;
            }
          }

          // High-voltage electric splinter crackle spikes
          if (uRand > 1 - (i < shardDenseEnd ? 0.011 : 0.0038 * arcEnv)) {
            arcState += (white > 0 ? 1 : -1) * (0.65 + (uRand - 0.5) * 0.7);
          }
        }

        // Advance 4 damped crystal-shard voices (zero trig calls per sample!)
        let nr = (r0 * c0 - im0 * s0) * dec0;
        im0 = (r0 * s0 + im0 * c0) * dec0;
        r0 = nr;

        nr = (r1 * c1 - im1 * s1) * dec1;
        im1 = (r1 * s1 + im1 * c1) * dec1;
        r1 = nr;

        nr = (r2 * c2 - im2 * s2) * dec2;
        im2 = (r2 * s2 + im2 * c2) * dec2;
        r2 = nr;

        nr = (r3 * c3 - im3 * s3) * dec3;
        im3 = (r3 * s3 + im3 * c3) * dec3;
        r3 = nr;

        const glassShards = fastTanh((r0 + r1 + r2 + r3) * 1.45);

        arcState *= 0.83;
        if (arcState < 1e-9 && arcState > -1e-9) arcState = 0;
        arcLp += 0.34 * (arcState - arcLp);
        if (arcLp < 1e-9 && arcLp > -1e-9) arcLp = 0;
        const hvCrackle = (arcState - arcLp * 0.62 + hpNoise * 0.35 * arcEnv) * arcEnv;

        shardAmpEnv = shardAmpEnv > 1e-9 ? shardAmpEnv * dShardAmp : 0;
        arcEnv = arcEnv > 1e-9 ? arcEnv * dArcEnv : 0;

        // ── 18–840ms: Descending Dying Shield-Generator Power-Down Whine (1100Hz -> 180Hz) ──
        let genWhine = 0;
        if (i >= genStart && i < genEnd && genEnv > 1e-6) {
          const gi = i - genStart;
          const attG = gi < genAttSamples ? gi / genAttSamples : 1;
          const genFreq = 180 + 920 * genFExp;
          genPhase += twoPi * genFreq * invSr;

          const sputter = 0.82 + 0.18 * spS;
          const nsp = spS * cosSp + spC * sinSp;
          spC = spC * cosSp - spS * sinSp;
          spS = nsp;

          const genCore =
            fastSin(genPhase) * 0.65 +
            fastSin(genPhase * 2.0) * 0.28 +
            fastSin(genPhase * 3.01 + pink0 * 2.4) * 0.16;
          genWhine = fastTanh(genCore * 2.3) * genEnv * attG * sputter;

          genFExp = genFExp > 1e-9 ? genFExp * dGenF : 0;
          genEnv = genEnv > 1e-9 ? genEnv * dGenEnv : 0;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        const sum =
          capPop * 0.95 +
          chestThump * 0.92 +
          glassShards * 0.96 +
          hvCrackle * 0.78 +
          genWhine * 0.56;

        data[i] = fastTanh(sum * 1.38) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.96, false);
    return buffer;
  }

  /**
   * 5. SEAMLESS LOOPING 2.0s STEREO SCI-FI ION-TURBINE ENGINE PCM TEXTURE
   * - Warm saturated harmonic fifth-chord resonance (110Hz + 165Hz + 220Hz + 330Hz, exact integer cycles -> 0 click!)
   * - Comb-filtered turbulent plasma airflow with equal-power wrap-around crossfade -> 100% seamless loop!
   * - Sounds like a Star Wars X-Wing / Star Citizen / Ace Combat space fighter even on iPhone speakers!
   */
  private bakeIonEngineLoopBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const twoPi = Math.PI * 2;
    const invN = 1 / frameCount;
    const inv2p31 = 4.656612873077393e-10;
    const actualDur = frameCount / sr;

    // Exact integer cycle counts over actualDur guarantee phase continuity at wrap-around
    const w110 = twoPi * Math.max(1, Math.round(110 * actualDur)) * invN;
    const w165 = twoPi * Math.max(1, Math.round(165 * actualDur)) * invN;
    const w220 = twoPi * Math.max(1, Math.round(220 * actualDur)) * invN;
    const w330 = twoPi * Math.max(1, Math.round(330 * actualDur)) * invN;
    const w440 = twoPi * Math.max(1, Math.round(440 * actualDur)) * invN;
    const wLfo1 = twoPi * Math.max(1, Math.round(0.5 * actualDur)) * invN;
    const wLfo2 = twoPi * Math.max(1, Math.round(1.5 * actualDur)) * invN;

    const c110 = Math.cos(w110);
    const s110 = Math.sin(w110);
    const c165 = Math.cos(w165);
    const s165 = Math.sin(w165);
    const c220 = Math.cos(w220);
    const s220 = Math.sin(w220);
    const c330 = Math.cos(w330);
    const s330 = Math.sin(w330);
    const c440 = Math.cos(w440);
    const s440 = Math.sin(w440);
    const cL1 = Math.cos(wLfo1);
    const sL1 = Math.sin(wLfo1);
    const cL2 = Math.cos(wLfo2);
    const sL2 = Math.sin(wLfo2);

    const xfadeLen = Math.min(Math.floor(sr * 0.28), Math.floor(frameCount * 0.25));
    const totalNoiseLen = frameCount + xfadeLen;
    const airTemp = new Float32Array(totalNoiseLen);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x22446688 : 0x88664422)) | 0) || 1;

      // Comb-filtered turbulent plasma airflow (delay ~4.55ms L / 6.06ms R = metallic sci-fi turbine chamber!)
      const combDelay = Math.max(16, Math.floor(sr * (ch === 0 ? 0.00455 : 0.00606)));
      const combBuf = new Float32Array(combDelay);
      let combIdx = 0;
      let pink0 = 0;
      let pink1 = 0;
      let lpAir = 0;
      let hpAir = 0;

      for (let i = 0; i < totalNoiseLen; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const w = (s | 0) * inv2p31;

        pink0 = 0.992 * pink0 + w * 0.06;
        pink1 = 0.95 * pink1 + w * 0.12;
        const rawAir = pink0 + pink1 + w * 0.25;

        const delayed = combBuf[combIdx];
        const combOut = rawAir + delayed * 0.62;
        combBuf[combIdx] = combOut;
        combIdx++;
        if (combIdx >= combDelay) combIdx = 0;

        lpAir += 0.26 * (combOut - lpAir);
        hpAir += 0.022 * (lpAir - hpAir);
        airTemp[i] = (lpAir - hpAir) * 0.55;
      }

      // Equal-power wrap-around crossfade of the tail into the head -> 100% clickless seamless loop!
      const xfadeW = (Math.PI * 0.5) / xfadeLen;
      const xCos = Math.cos(xfadeW);
      const xSin = Math.sin(xfadeW);
      let hGain = 0; // sin(0)
      let tGain = 1; // cos(0)
      for (let k = 0; k < xfadeLen; k++) {
        airTemp[k] = airTemp[k] * hGain + airTemp[frameCount + k] * tGain;
        const nh = hGain * xCos + tGain * xSin;
        tGain = tGain * xCos - hGain * xSin;
        hGain = nh;
      }

      // Quadrature rotation states (ZERO Math.sin calls inside 96k-sample loop!)
      const chPhase = ch * 0.48;
      let o1S = Math.sin(chPhase * 0.5);
      let o1C = Math.cos(chPhase * 0.5);
      let o2S = Math.sin(chPhase * 0.9);
      let o2C = Math.cos(chPhase * 0.9);
      let o3S = Math.sin(chPhase * 1.2);
      let o3C = Math.cos(chPhase * 1.2);
      let o4S = Math.sin(chPhase * 1.5);
      let o4C = Math.cos(chPhase * 1.5);
      let o5S = Math.sin(chPhase * 2.0);
      let o5C = Math.cos(chPhase * 2.0);
      let l1S = Math.sin(chPhase);
      let l1C = Math.cos(chPhase);
      let l2S = Math.sin(chPhase * 1.6);
      let l2C = Math.cos(chPhase * 1.6);

      for (let i = 0; i < frameCount; i++) {
        const breath = 0.9 + 0.07 * l1S + 0.04 * l2S;
        const chord =
          o1S * 0.42 +
          o2S * 0.3 +
          o3S * 0.24 +
          o4S * 0.14 +
          o5S * 0.06;

        const warmIon = fastTanh(chord * 1.85) * 0.62 * breath;
        const plasmaAir = airTemp[i] * (0.48 + 0.08 * l2S);
        data[i] = fastTanh((warmIon + plasmaAir) * 1.25);

        let ns = o1S * c110 + o1C * s110;
        o1C = o1C * c110 - o1S * s110;
        o1S = ns;
        ns = o2S * c165 + o2C * s165;
        o2C = o2C * c165 - o2S * s165;
        o2S = ns;
        ns = o3S * c220 + o3C * s220;
        o3C = o3C * c220 - o3S * s220;
        o3S = ns;
        ns = o4S * c330 + o4C * s330;
        o4C = o4C * c330 - o4S * s330;
        o4S = ns;
        ns = o5S * c440 + o5C * s440;
        o5C = o5C * c440 - o5S * s440;
        o5S = ns;
        ns = l1S * cL1 + l1C * sL1;
        l1C = l1C * cL1 - l1S * sL1;
        l1S = ns;
        ns = l2S * cL2 + l2C * sL2;
        l2C = l2C * cL2 - l2S * sL2;
        l2S = ns;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.88, true);
    return buffer;
  }

  /**
   * 6. PHYSICAL ROCKET-IGNITION AFTERBURNER WHOOMPH PCM (0.65s stereo)
   */
  private bakeAfterburnerIgnitionBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const maxSvfFc = sr * 0.14;
    const inv2p31 = 4.656612873077393e-10;

    const attSamples = Math.max(1, Math.floor(sr * 0.016));
    const shockSamples = Math.floor(sr * 0.09);
    const flarePeakSamples = Math.floor(sr * 0.085);
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.05));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    const dEnv = Math.exp(-invSr / 0.19);
    const dFlare32 = Math.exp((-32 * invSr) / 0.18);
    const dBody32 = Math.exp((-32 * invSr) / 0.09);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x19283746 : 0x64738291)) | 0) || 1;

      let brown = 0;
      let pink = 0;
      let svfLow = 0;
      let svfBand = 0;
      let bodyLow = 0;
      let bodyBand = 0;
      let shocklet = 0;
      let env = 1;
      let flareExp = 1;
      let bodyExp = 1;
      let f = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 550) * invSr);
      let bf = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, 260) * invSr);

      for (let i = 0; i < frameCount; i++) {
        if ((i & 31) === 0) {
          let flareFc: number;
          if (i < flarePeakSamples) {
            flareFc = 550 + (i / flarePeakSamples) * 3250;
          } else {
            flareFc = 1100 + 2700 * flareExp;
            flareExp = flareExp > 1e-9 ? flareExp * dFlare32 : 0;
          }
          f = 2 * Math.sin(Math.PI * Math.min(maxSvfFc, flareFc) * invSr);
          const bodyFc = Math.min(maxSvfFc, 115 + 145 * bodyExp);
          bf = 2 * Math.sin(Math.PI * bodyFc * invSr);
          bodyExp = bodyExp > 1e-9 ? bodyExp * dBody32 : 0;
        }

        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const w = (s | 0) * inv2p31;

        brown = 0.99 * brown + w * 0.095;
        pink = 0.96 * pink + w * 0.11;

        if (i < shockSamples && (w + 1) * 0.5 < 0.008) {
          shocklet += (w > 0 ? 1 : -1) * 0.65;
        }
        shocklet *= 0.84;
        if (shocklet < 1e-9 && shocklet > -1e-9) shocklet = 0;

        const attack = i < attSamples ? i / attSamples : 1;

        const combust = fastTanh((pink * 2.2 + shocklet * 0.7) * 3.8);
        const high = combust - svfLow - 0.9 * svfBand;
        svfBand += f * high;
        svfLow += f * svfBand;

        const bIn = fastTanh(brown * 6.5);
        const bHigh = bIn - bodyLow - 0.85 * bodyBand;
        bodyBand += bf * bHigh;
        bodyLow += bf * bodyBand;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] =
          fastTanh((svfLow * 0.65 + svfBand * 0.42 + bodyBand * 0.92) * env * attack * 1.45) *
          fadeOut;

        env = env > 1e-9 ? env * dEnv : 0;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.92, false);
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);
    const inv2p31 = 4.656612873077393e-10;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = (ch === 0 ? 0x71234567 : 0x57654321) | 0;
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        b0 = 0.996 * b0 + white * 0.032;
        b1 = 0.982 * b1 + white * 0.036;
        b2 = 0.945 * b2 + white * 0.052;
        const v = (b0 + b1 + b2 + white * 0.42) * 0.85;
        data[i] = v > 1 ? 1 : v < -1 ? -1 : v;
      }
    }
    return buffer;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);
    const inv2p31 = 4.656612873077393e-10;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = (ch === 0 ? 0x31415926 : 0x27182818) | 0;
      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        data[i] = (s | 0) * inv2p31;
      }
    }
    return buffer;
  }

  private createSpaceReverbImpulse(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);
    const invLen = 1 / frameCount;
    const inv2p31 = 4.656612873077393e-10;

    // Bright, wide stereo sci-fi space impulse with crisp cockpit early reflections + silky diffuse tail
    const earlyTaps: Array<[number, number, number]> = [
      [0.008, 0.34, -0.28],
      [0.017, -0.26, 0.31],
      [0.029, 0.22, 0.19],
      [0.041, -0.17, -0.21],
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = (ch === 0 ? 0x5bcdef01 : 0x10fedcba) | 0;
      let lpState = 0;
      for (let i = 0; i < frameCount; i++) {
        const t = i * invLen;
        const u = 1 - t;
        const env = u * u * (u * 0.72 + 0.28); // Smooth ~u^2.35 decay with zero Math.pow!
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        const alpha = 0.72 - t * 0.42;
        lpState = lpState + alpha * (white - lpState);
        data[i] = lpState * env * 0.62;
      }

      for (const [sec, lAmp, rAmp] of earlyTaps) {
        const idx = Math.floor(sec * sampleRate);
        if (idx < frameCount) {
          data[idx] += ch === 0 ? lAmp : rAmp;
        }
      }
    }

    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Low-Fatigue Modern Stealth-Fighter Optical Detent (Approaching Lock).
   * Silky, warm, ultra-short camera-shutter / tactile optical focus pulse:
   * ZERO FM buzz, ZERO 48Hz AM warble, ZERO harsh high-frequency screech!
   */
  private bakeLockApproachBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 4.656612873077393e-10;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.014));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x3b71a4d5 : 0xd5a4713b)) | 0) || 1;
      let lpNoise = 0;
      let thudPhase = ch * 0.2;
      let prismPhase = ch * 0.45;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s = (s ^ (s << 13)) | 0;
        s = (s ^ (s >>> 17)) | 0;
        s = (s ^ (s << 5)) | 0;
        const white = s * inv2p31;
        lpNoise += 0.18 * (white - lpNoise);

        // 1) Soft muted tactile wooden/titanium aperture pulse (240Hz -> 148Hz, 12ms decay)
        const fThud = 148 + 92 * Math.exp(-t / 0.008);
        thudPhase += twoPi * fThud * invSr;
        const thudEnv = Math.min(1, t / 0.0018) * Math.exp(-t / 0.014);
        const thud = (fastSin(thudPhase) * 0.78 + lpNoise * 0.28) * thudEnv;

        // 2) Silky low-fatigue glass-prism focus ping (510Hz warm fundamental, zero buzz)
        prismPhase += twoPi * (510 + stereoSign * 1.4) * invSr;
        const prismEnv = Math.min(1, t / 0.003) * Math.exp(-t / 0.022);
        const prism = (fastSin(prismPhase) * 0.68 + fastSin(prismPhase * 1.5) * 0.16) * prismEnv;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((thud * 0.72 + prism * 0.62) * 1.08) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.84, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Smooth Magnetic Optics Lock Acquired.
   * Reassuring warm sub-latch thump (130Hz -> 76Hz) + velvety mellow G4 -> D5 glass-cockpit
   * confirmation interval (ZERO shrill 1760Hz screeches, ZERO harsh gyro buzz — classy & calm!).
   */
  private bakeLockAcquiredBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.05));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      const pOff = ((seed & 0xff) / 255) * 0.25 + ch * 0.4;

      let latchPhase = pOff;
      let pG4 = pOff;
      let pD5 = pOff;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;

        // 1) Tactile soft magnetic optics latch thump (0..55ms)
        const fLatch = 76 + 56 * Math.exp(-t / 0.015);
        latchPhase += twoPi * fLatch * invSr;
        const latch =
          (fastSin(latchPhase) * 0.74 + fastSin(latchPhase * 2.0) * 0.30) *
          Math.min(1, t / 0.003) *
          Math.exp(-t / 0.032) *
          0.68;

        // 2) Note 1: Velvety warm G4 (392Hz, starts at 0ms)
        pG4 += twoPi * (392.0 + stereoSign * 1.1) * invSr;
        const e1 = Math.min(1, t / 0.006) * Math.exp(-t / 0.095);
        const note1 = (fastSin(pG4) * 0.76 + fastSin(pG4 * 2.0) * 0.14) * e1 * 0.54;

        // 3) Note 2: Smooth open-fifth resolution D5 (587.33Hz, starts at 58ms)
        let note2 = 0;
        if (t >= 0.058) {
          const lt = t - 0.058;
          pD5 += twoPi * (587.33 - stereoSign * 1.5) * invSr;
          const e2 = Math.min(1, lt / 0.008) * Math.exp(-lt / 0.135);
          note2 =
            (fastSin(pD5) * 0.72 + fastSin(pD5 * 0.5) * 0.24 + fastSin(pD5 * 2.0) * 0.10) *
            e2 *
            0.66;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((latch + note1 + note2) * 1.12) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.88, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Hold-MSL Multi-Lock Paint Optical Latch.
   * Matches the warm, low-fatigue stealth-optics lock style (no harsh FM screech).
   */
  private bakePaintLockBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.025));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      const pOff = ((seed & 0xff) / 255) * 0.2 + ch * 0.35;
      let thumpPhase = pOff;
      let tonePhase = pOff;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        thumpPhase += twoPi * (92 + 78 * Math.exp(-t / 0.011)) * invSr;
        const thump =
          fastSin(thumpPhase) * Math.min(1, t / 0.002) * Math.exp(-t / 0.020) * 0.52;

        tonePhase += twoPi * (493.88 + stereoSign * 1.2) * invSr; // B4 warm mid-register
        const env = Math.min(1, t / 0.004) * Math.exp(-t / 0.052);
        const chime =
          (fastSin(tonePhase) * 0.72 + fastSin(tonePhase * 1.498) * 0.24) * env * 0.66;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((thump + chime) * 1.12) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.86, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Warm Multi-Lock Full-Salvo Harmonic Swell.
   */
  private bakePaintFullChordBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.05));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      const pOff = ((seed & 0xff) / 255) * 0.3 + ch * 0.55;
      let pSub = pOff;
      let pA = pOff;
      let pB = pOff;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        const att = Math.min(1, t / 0.016);
        const dec = Math.exp(-Math.max(0, t - 0.035) / 0.145);

        pSub += twoPi * 196.0 * invSr; // G3
        pA += twoPi * (392.0 + stereoSign * 1.5) * invSr; // G4
        pB += twoPi * (587.33 - stereoSign * 1.8) * invSr; // D5

        const sub = fastSin(pSub) * att * Math.exp(-t / 0.12) * 0.42;
        const chord =
          (fastSin(pA) * 0.56 + fastSin(pB) * 0.54 + fastSin(pB * 1.5) * 0.18) * att * dec * 0.62;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((sub + chord) * 1.12) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.86, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Inside-Cockpit Deflector Shield Impact.
   * Heavy sub-cockpit kinetic concussion + crackling electrostatic plasma-absorption arc
   * + warm low-mid shield-capacitor hum wrapping around the canopy (zero cheap sine boings).
   */
  private bakePlayerShieldHitBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
    pitchScale: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;

    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.032));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;
    const concEnd = Math.min(frameCount, Math.floor(sr * 0.075));
    const arcEnd = Math.min(frameCount, Math.floor(sr * 0.165));
    const humStart = Math.floor(sr * 0.006);
    const humAttSamples = Math.max(1, Math.floor(sr * 0.012));

    const dConcF = Math.exp(-invSr / 0.016);
    const dConcEnv = Math.exp(-invSr / 0.022);
    const dArcEnv = Math.exp(-invSr / 0.042);
    const dHumEnv = Math.exp(-invSr / 0.115);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x6d2b79f5 : 0x9e3779b9)) >>> 0) || 1;

      let brown = 0;
      let prevWhite = 0;
      let hpNoise = 0;
      let arcState = 0;
      let arcLp = 0;
      let thumpLp = 0;

      // Two fast damped ionized-lattice snap resonators (2.4kHz & 4.1kHz)
      const fSnap0 = (2420 + stereoSign * 65) * pitchScale;
      const fSnap1 = (4120 - stereoSign * 95) * pitchScale;
      const w0 = twoPi * fSnap0 * invSr;
      const w1 = twoPi * fSnap1 * invSr;
      const c0 = Math.cos(w0);
      const s0 = Math.sin(w0);
      const c1 = Math.cos(w1);
      const s1 = Math.sin(w1);
      const dec0 = Math.exp(-invSr / 0.014);
      const dec1 = Math.exp(-invSr / 0.009);
      let r0 = 0.65;
      let im0 = 0;
      let r1 = 0.55;
      let im1 = 0;

      let concFExp = 1;
      let concEnv = 1;
      let concPhase = ch * 0.3;

      let arcEnv = 1;
      let humEnv = 1;
      let humPhaseA = ch * 0.65;
      let humPhaseB = ch * 1.15;
      let ripplePhase = ch * 0.8;

      const humFreqA = (218 + stereoSign * 3.2) * pitchScale;
      const humFreqB = (334 - stereoSign * 4.1) * pitchScale;
      const rippleFreq = 62 + stereoSign * 2.5;

      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        const uRand = (s >>> 0) * (0.5 * inv2p31);

        brown = 0.985 * brown + white * 0.14;
        hpNoise = 0.78 * (hpNoise + white - prevWhite);
        prevWhite = white;

        // 1) 0–55ms: Heavy inside-cockpit kinetic concussion thump (165Hz -> 58Hz + 230Hz iPhone punch)
        let conc = 0;
        if (i < concEnd && concEnv > 1e-6) {
          const att = i < 48 ? i / 48 : 1;
          const fConc = (58 + 107 * concFExp) * pitchScale;
          concPhase += twoPi * fConc * invSr;
          thumpLp += 0.14 * (brown * 3.8 - thumpLp);

          const rawConc =
            fastSin(concPhase) * 0.72 +
            fastSin(concPhase * 2.0 + 0.18) * 0.42 +
            fastSin(concPhase * 3.0) * 0.16 +
            thumpLp * 0.85;
          conc = fastTanh((rawConc + 0.18 * rawConc * rawConc) * 2.4) * concEnv * att;

          concFExp *= dConcF;
          concEnv *= dConcEnv;
        }

        // 2) 0–155ms: Electrostatic plasma-absorption arc crackle & lattice snap
        let arc = 0;
        if (i < arcEnd && arcEnv > 1e-6) {
          if (uRand > 1 - (0.016 * arcEnv + 0.002)) {
            const spike = (white > 0 ? 1 : -1) * (0.7 + uRand * 0.6);
            arcState += spike;
            r0 += spike * 0.24;
            r1 += spike * 0.28;
          }

          let nr = (r0 * c0 - im0 * s0) * dec0;
          im0 = (r0 * s0 + im0 * c0) * dec0;
          r0 = nr;
          nr = (r1 * c1 - im1 * s1) * dec1;
          im1 = (r1 * s1 + im1 * c1) * dec1;
          r1 = nr;

          arcState *= 0.80;
          arcLp += 0.32 * (arcState - arcLp);
          const crackle = (arcState - arcLp * 0.65) * 0.92 + hpNoise * 0.48 * arcEnv;
          const latticeSnap = (r0 * 0.58 + r1 * 0.48) * 0.55;
          arc = fastTanh((crackle + latticeSnap) * 1.9) * arcEnv;

          arcEnv *= dArcEnv;
        }

        // 3) 6–310ms: Warm low-mid deflector capacitor absorption hum (wraps stereo field)
        let hum = 0;
        if (i >= humStart && humEnv > 1e-6) {
          const hi = i - humStart;
          const attH = hi < humAttSamples ? hi / humAttSamples : 1;
          humPhaseA += twoPi * humFreqA * invSr;
          humPhaseB += twoPi * humFreqB * invSr;
          ripplePhase += twoPi * rippleFreq * invSr;

          const ripple = 0.84 + 0.16 * fastSin(ripplePhase);
          const humCore =
            fastSin(humPhaseA) * 0.64 +
            fastSin(humPhaseB) * 0.44 +
            fastSin(humPhaseA * 2.0) * 0.22;
          hum = fastTanh(humCore * 1.55) * ripple * humEnv * attH;
          humEnv *= dHumEnv;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        const sum = conc * 1.05 + arc * 0.72 + hum * 0.56;
        data[i] = fastTanh(sum * 1.32) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.94, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Catastrophic Cockpit Shield-Capacitor Blowout & Collapse.
   * Massive overloaded breaker boom + tearing plasma de-ionization surge
   * + Halo/Star-Wars dying shield-generator power-down drain (zero cartoon triple-beeps!).
   */
  private bakePlayerShieldBreakBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const maxSvfFc = sr * 0.22;

    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.08));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    const boomEnd = Math.min(frameCount, Math.floor(sr * 0.26));
    const surgeEnd = Math.min(frameCount, Math.floor(sr * 0.34));
    const drainStart = Math.floor(sr * 0.035);
    const drainEnd = Math.min(frameCount, Math.floor(sr * 0.96));
    const drainAttSamples = Math.max(1, Math.floor(sr * 0.025));

    const dBoomF = Math.exp(-invSr / 0.036);
    const dBoomEnv = Math.exp(-invSr / 0.075);
    const dArcEnv = Math.exp(-invSr / 0.085);
    const dSurgeF = Math.exp(-invSr / 0.095);
    const dSurgeEnv = Math.exp(-invSr / 0.11);
    const dDrainF = Math.exp(-invSr / 0.25);
    const dDrainEnv = Math.exp(-invSr / 0.34);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0xa5a51234 : 0x51f2c8d1)) >>> 0) || 1;

      let brown = 0;
      let prevWhite = 0;
      let hpNoise = 0;
      let arcState = 0;
      let arcLp = 0;
      let boomLp = 0;

      // SVF for downward plasma de-ionization sweep (2400Hz -> 300Hz)
      let svfLow = 0;
      let svfBand = 0;

      let boomFExp = 1;
      let boomEnv = 1;
      let boomPhase = ch * 0.22;

      let arcEnv = 1;
      let surgeFExp = 1;
      let surgeEnv = 1;

      let drainFExp = 1;
      let drainEnv = 1;
      let drainPhase = ch * 0.45;
      let sputterPhase = ch * 1.1;
      const sputterFreq = 35 + stereoSign * 3.0;

      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        const uRand = (s >>> 0) * (0.5 * inv2p31);

        brown = 0.988 * brown + white * 0.135;
        hpNoise = 0.80 * (hpNoise + white - prevWhite);
        prevWhite = white;

        // 1) 0–140ms: Massive cockpit shield-capacitor blowout BOOM (135Hz -> 44Hz + 195Hz punch)
        let boom = 0;
        if (i < boomEnd && boomEnv > 1e-6) {
          const att = i < 40 ? i / 40 : 1;
          const fBoom = 44 + 91 * boomFExp;
          boomPhase += twoPi * fBoom * invSr;
          boomLp += 0.08 * (brown * 4.5 - boomLp);

          const rawBoom =
            fastSin(boomPhase) * 0.74 +
            fastSin(boomPhase * 2.0 + 0.15) * 0.46 +
            fastSin(boomPhase * 3.0) * 0.20 +
            boomLp * 0.95;
          boom = fastTanh((rawBoom + 0.22 * rawBoom * rawBoom) * 2.8) * boomEnv * att;

          boomFExp *= dBoomF;
          boomEnv *= dBoomEnv;
        }

        // 2) 0–240ms: Overloaded breaker HV arc + downward plasma de-ionization surge
        let surge = 0;
        if (i < surgeEnd && (surgeEnv > 1e-6 || arcEnv > 1e-6)) {
          if (uRand > 1 - (0.022 * arcEnv + 0.0015)) {
            arcState += (white > 0 ? 1 : -1) * (0.85 + uRand * 0.7);
          }
          arcState *= 0.82;
          arcLp += 0.30 * (arcState - arcLp);
          const breakerArc = ((arcState - arcLp * 0.62) + hpNoise * 0.55 * arcEnv) * arcEnv;

          const fc = Math.min(maxSvfFc, 280 + 2150 * surgeFExp);
          const f = 2 * Math.sin(Math.PI * fc * invSr);
          const svfHigh = white * 0.9 + hpNoise * 0.45 - svfLow - 0.52 * svfBand;
          svfBand += f * svfHigh;
          svfLow += f * svfBand;

          surge = fastTanh((breakerArc * 0.95 + svfBand * 0.82 * surgeEnv) * 1.85);
          arcEnv *= dArcEnv;
          surgeFExp *= dSurgeF;
          surgeEnv *= dSurgeEnv;
        }

        // 3) 35–920ms: Dying shield-generator power-down turbine/capacitor drain (660Hz -> 108Hz)
        let drain = 0;
        if (i >= drainStart && i < drainEnd && drainEnv > 1e-6) {
          const di = i - drainStart;
          const attD = di < drainAttSamples ? di / drainAttSamples : 1;
          const fDrain = (108 + 552 * drainFExp) * (1 + stereoSign * 0.008);
          drainPhase += twoPi * fDrain * invSr;
          sputterPhase += twoPi * sputterFreq * invSr;

          // Subtle voltage-starved relay sputter as capacitors bleed out
          const sputter = 0.78 + 0.22 * fastSin(sputterPhase);
          const grit = brown * 1.4;
          const drainCore =
            fastSin(drainPhase) * 0.62 +
            fastSin(drainPhase * 1.498) * 0.34 +
            fastSin(drainPhase * 2.0 + grit * 0.8) * 0.26 +
            fastSin(drainPhase * 3.0) * 0.12;
          drain = fastTanh(drainCore * 2.05) * sputter * drainEnv * attD;

          drainFExp *= dDrainF;
          drainEnv *= dDrainEnv;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        const sum = boom * 1.12 + surge * 0.78 + drain * 0.74;
        data[i] = fastTanh(sum * 1.35) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.96, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Unshielded Titanium Hull Armor Impact.
   * Supersonic ballistic armor-slam crack + heavy bulkhead concussion
   * + 6 tightly-damped inharmonic structural titanium plate modes (stressed metal crunch!)
   * + hot shrapnel shear hiss + dark airframe bulkhead groan (zero cartoon triangle clangs!).
   */
  private bakePlayerHullHitBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
    pitchScale: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;

    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.04));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    const slamEnd = Math.min(frameCount, Math.floor(sr * 0.085));
    const plateExciteEnd = Math.min(frameCount, Math.floor(sr * 0.026));
    const plateEnd = Math.min(frameCount, Math.floor(sr * 0.28));
    const hissEnd = Math.min(frameCount, Math.floor(sr * 0.17));
    const groanStart = Math.floor(sr * 0.015);
    const groanAttSamples = Math.max(1, Math.floor(sr * 0.018));

    const dCrackEnv = Math.exp(-invSr / 0.0085);
    const dPunchF = Math.exp(-invSr / 0.014);
    const dPunchEnv = Math.exp(-invSr / 0.026);
    const dHissEnv = Math.exp(-invSr / 0.044);
    const dGroanEnv = Math.exp(-invSr / 0.135);

    // 6 authentic inharmonic aerospace titanium bulkhead plate modes (Hz, decaySec, amp)
    const baseModes: ReadonlyArray<[number, number, number]> = [
      [412, 0.058, 0.56],
      [687, 0.046, 0.50],
      [1084, 0.036, 0.44],
      [1615, 0.026, 0.36],
      [2390, 0.018, 0.28],
      [3480, 0.012, 0.22],
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x2c1b3c6d : 0x7f4a7c15)) >>> 0) || 1;

      let brown = 0;
      let prevWhite = 0;
      let hpNoise = 0;
      let sparkState = 0;
      let sparkLp = 0;
      let groanLow = 0;
      let groanBand = 0;

      // Setup 6 unconditionally-stable damped quadrature plate resonators
      const mC = new Float64Array(6);
      const mS = new Float64Array(6);
      const mDec = new Float64Array(6);
      const mR = new Float64Array(6);
      const mI = new Float64Array(6);
      const mAmp = new Float64Array(6);

      for (let k = 0; k < 6; k++) {
        const [fBase, tau, amp] = baseModes[k];
        const detune = 1 + stereoSign * (0.014 + (k % 3) * 0.008);
        const w = twoPi * fBase * pitchScale * detune * invSr;
        mC[k] = Math.cos(w);
        mS[k] = Math.sin(w);
        mDec[k] = Math.exp(-invSr / tau);
        mAmp[k] = amp;
        // Immediate structural strike excitation at t=0
        mR[k] = amp * (0.85 + 0.15 * stereoSign * (k % 2 === 0 ? 1 : -1));
        mI[k] = 0;
      }

      let crackEnv = 1;
      let punchFExp = 1;
      let punchEnv = 1;
      let punchPhase = ch * 0.28;
      let hissEnv = 1;
      let groanEnv = 1;
      let shudderPhase = ch * 0.9;
      const fGroan = 2 * Math.sin(Math.PI * (135 + stereoSign * 14) * invSr);

      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        const uRand = (s >>> 0) * (0.5 * inv2p31);

        brown = 0.986 * brown + white * 0.145;
        hpNoise = 0.82 * (hpNoise + white - prevWhite);
        prevWhite = white;

        // 1) 0–45ms: Supersonic ballistic armor-slam CRACK + brutal bulkhead concussion
        let slam = 0;
        if (i < slamEnd) {
          const att = i < 24 ? i / 24 : 1;
          const fPunch = (52 + 143 * punchFExp) * pitchScale;
          punchPhase += twoPi * fPunch * invSr;

          const crack = fastTanh((hpNoise * 1.45 + white * 0.9) * 5.2) * crackEnv;
          const punchRaw =
            fastSin(punchPhase) * 0.72 +
            fastSin(punchPhase * 2.0 + 0.2) * 0.48 +
            fastSin(punchPhase * 3.0) * 0.22 +
            brown * 2.8;
          const punch = fastTanh((punchRaw + 0.24 * punchRaw * punchRaw) * 2.9) * punchEnv * att;
          slam = crack * 0.82 + punch * 1.05;

          crackEnv *= dCrackEnv;
          punchFExp *= dPunchF;
          punchEnv *= dPunchEnv;
        }

        // 2) 0–270ms: 6 damped inharmonic titanium bulkhead plate modes (stressed metal crunch)
        let plates = 0;
        if (i < plateEnd) {
          // Rapid secondary stress/ricochet micro-impulses in first 26ms make metal feel torn/crunched
          const microStrike = i < plateExciteEnd && uRand > 0.972 ? white * 0.52 : 0;
          let sumP = 0;
          for (let k = 0; k < 6; k++) {
            const rk = mR[k] + microStrike * mAmp[k];
            const ik = mI[k];
            const nr = (rk * mC[k] - ik * mS[k]) * mDec[k];
            mI[k] = (rk * mS[k] + ik * mC[k]) * mDec[k];
            mR[k] = nr;
            sumP += nr;
          }
          plates = fastTanh(sumP * 2.35) * 0.86;
        }

        // 3) 0–165ms: Hot shrapnel & hull-spark shear hiss (3.0–7.6kHz)
        let hiss = 0;
        if (i < hissEnd && hissEnv > 1e-6) {
          if (uRand > 1 - 0.015 * hissEnv) {
            sparkState += (white > 0 ? 1 : -1) * (0.75 + uRand * 0.55);
          }
          sparkState *= 0.78;
          sparkLp += 0.36 * (sparkState - sparkLp);
          hiss = fastTanh(((sparkState - sparkLp * 0.65) + hpNoise * 0.65) * 1.85) * hissEnv;
          hissEnv *= dHissEnv;
        }

        // 4) 15–390ms: Dark airframe bulkhead vibration rattle & groan (95–175Hz)
        let groan = 0;
        if (i >= groanStart && groanEnv > 1e-6) {
          const gi = i - groanStart;
          const attG = gi < groanAttSamples ? gi / groanAttSamples : 1;
          shudderPhase += twoPi * (48 + stereoSign * 2.8) * invSr;
          const shudder = 0.82 + 0.18 * fastSin(shudderPhase);

          const gHigh = brown * 2.4 + white * 0.35 - groanLow - 0.42 * groanBand;
          groanBand += fGroan * gHigh;
          groanLow += fGroan * groanBand;
          groan = fastTanh(groanBand * 2.6) * shudder * groanEnv * attG;
          groanEnv *= dGroanEnv;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        const sum = slam * 1.05 + plates * 0.82 + hiss * 0.52 + groan * 0.68;
        data[i] = fastTanh(sum * 1.38) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.96, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Enemy Energy-Shield Impact (when YOUR lasers hit an enemy shield).
   * Crisp plasma-barrier crack + tight glassy dielectric slap + electric deflection sizzle
   * (pitched up dynamically as enemy shield approaches shatter — unmistakable vs bare hull hits!).
   */
  private bakeEnemyShieldHitBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
    pitchScale: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.025));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    const dCrack = Math.exp(-invSr / 0.008);
    const dSizzle = Math.exp(-invSr / 0.036);
    const dBody = Math.exp(-invSr / 0.022);

    const modes: ReadonlyArray<[number, number, number]> = [
      [1180, 0.044, 0.62],
      [1768, 0.036, 0.48],
      [2840, 0.024, 0.36],
      [4320, 0.015, 0.24],
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x13579bdf : 0x2468ace0)) >>> 0) || 1;

      const mC = new Float64Array(4);
      const mS = new Float64Array(4);
      const mDec = new Float64Array(4);
      const mR = new Float64Array(4);
      const mI = new Float64Array(4);
      for (let k = 0; k < 4; k++) {
        const [fBase, tau, amp] = modes[k];
        const w = twoPi * fBase * pitchScale * (1 + stereoSign * (0.011 + k * 0.004)) * invSr;
        mC[k] = Math.cos(w);
        mS[k] = Math.sin(w);
        mDec[k] = Math.exp(-invSr / tau);
        mR[k] = amp;
        mI[k] = 0;
      }

      let prevWhite = 0;
      let hp = 0;
      let arcState = 0;
      let arcLp = 0;
      let bodyPhase = ch * 0.35;
      let crackEnv = 1;
      let sizzleEnv = 1;
      let bodyEnv = 1;

      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        const uRand = (s >>> 0) * (0.5 * inv2p31);

        hp = 0.76 * (hp + white - prevWhite);
        prevWhite = white;

        // 1) Crisp plasma barrier slap + 290Hz mobile-speaker punch
        bodyPhase += twoPi * (290 * pitchScale) * invSr;
        const body = (fastSin(bodyPhase) * 0.65 + fastSin(bodyPhase * 2.0) * 0.35) * bodyEnv * 0.45;
        const crack = fastTanh(hp * 4.2) * crackEnv * 0.62;

        // 2) 4 damped dielectric crystal lattice modes (reads as energy shield splash, never raw beep!)
        let ring = 0;
        for (let k = 0; k < 4; k++) {
          const nr = (mR[k] * mC[k] - mI[k] * mS[k]) * mDec[k];
          mI[k] = (mR[k] * mS[k] + mI[k] * mC[k]) * mDec[k];
          mR[k] = nr;
          ring += nr;
        }
        ring = fastTanh(ring * 1.65) * 0.85;

        // 3) Electrostatic deflection sizzle spikes
        if (uRand > 1 - 0.014 * sizzleEnv) {
          arcState += (white > 0 ? 1 : -1) * 0.72;
        }
        arcState *= 0.81;
        arcLp += 0.34 * (arcState - arcLp);
        const sizzle = ((arcState - arcLp * 0.6) + hp * 0.48) * sizzleEnv * 0.56;

        crackEnv *= dCrack;
        sizzleEnv *= dSizzle;
        bodyEnv *= dBody;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((body + crack + ring + sizzle) * 1.32) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.94, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Warm Triumphant Enemy Shield-Shatter Confirmation Accent.
   * Layered smoothly over shieldShatterBuf with warm stereo richness (zero harsh raw FM oscillators).
   */
  private bakeEnemyShieldBreakFlareBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.06));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      const pOff = ((seed & 0xff) / 255) * 0.3 + ch * 0.6;
      let pA = pOff;
      let pB = pOff;
      let pC = pOff;
      let pSub = pOff;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        const att = Math.min(1, t / 0.008);
        const dec = Math.exp(-Math.max(0, t - 0.025) / 0.145);
        const glide = 1 + 0.012 * Math.exp(-t / 0.014);

        pSub += twoPi * 164.81 * invSr; // E3
        pA += twoPi * (493.88 * glide + stereoSign * 1.8) * invSr; // B4
        pB += twoPi * (659.25 * glide - stereoSign * 2.2) * invSr; // E5
        pC += twoPi * (987.77 * glide + stereoSign * 2.5) * invSr; // B5

        const sub = (fastSin(pSub) * 0.65 + fastSin(pSub * 2.0) * 0.35) * att * Math.exp(-t / 0.11) * 0.48;
        const chord =
          fastTanh((fastSin(pA) * 0.56 + fastSin(pB) * 0.62 + fastSin(pC) * 0.42) * 1.25) *
          att *
          dec *
          0.66;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((sub + chord) * 1.18) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.90, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Tactical Armor-Crunch Hit Marker (Bare Hull Hit!).
   * Super-addictive CoD / Halo / Apex-style tactile THWACK-TICK:
   * - 0–16ms: Dry ballistic kevlar/titanium snap + punchy 265Hz chest thud
   * - 2–75ms: Crisp damped metallic shear click so EVERY single laser hit on bare armor feels meaty!
   */
  private bakeHitConfirmHullBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
    pitchScale: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.016));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    const dSnap = Math.exp(-invSr / 0.0045);
    const dThumpF = Math.exp(-invSr / 0.0085);
    const dThump = Math.exp(-invSr / 0.018);

    const modes: ReadonlyArray<[number, number, number]> = [
      [1540, 0.016, 0.64],
      [2680, 0.011, 0.52],
      [4180, 0.007, 0.34],
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x5f3759df : 0x9e3779b9)) >>> 0) || 1;

      const mC = new Float64Array(3);
      const mS = new Float64Array(3);
      const mDec = new Float64Array(3);
      const mR = new Float64Array(3);
      const mI = new Float64Array(3);
      for (let k = 0; k < 3; k++) {
        const [fBase, tau, amp] = modes[k];
        const w = twoPi * fBase * pitchScale * (1 + stereoSign * 0.012) * invSr;
        mC[k] = Math.cos(w);
        mS[k] = Math.sin(w);
        mDec[k] = Math.exp(-invSr / tau);
        mR[k] = amp;
        mI[k] = 0;
      }

      let prevWhite = 0;
      let hp = 0;
      let snapEnv = 1;
      let thumpFExp = 1;
      let thumpEnv = 1;
      let thumpPhase = ch * 0.15;

      for (let i = 0; i < frameCount; i++) {
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        hp = 0.72 * (hp + white - prevWhite);
        prevWhite = white;

        const att = i < 16 ? i / 16 : 1;
        // 1) Punchy dry armor-thud (330Hz -> 125Hz)
        const fThump = (125 + 205 * thumpFExp) * pitchScale;
        thumpPhase += twoPi * fThump * invSr;
        const thud =
          fastTanh((fastSin(thumpPhase) * 0.75 + fastSin(thumpPhase * 2.0) * 0.45) * 2.2) *
          thumpEnv *
          att;

        // 2) Crisp dry metallic-kevlar hitmarker snap
        const drySnap = fastTanh((hp * 1.4 + white * 0.6) * 4.5) * snapEnv;

        // 3) Tight damped titanium bite modes
        let bite = 0;
        for (let k = 0; k < 3; k++) {
          const nr = (mR[k] * mC[k] - mI[k] * mS[k]) * mDec[k];
          mI[k] = (mR[k] * mS[k] + mI[k] * mC[k]) * mDec[k];
          mR[k] = nr;
          bite += nr;
        }
        bite = fastTanh(bite * 1.8);

        snapEnv *= dSnap;
        thumpFExp *= dThumpF;
        thumpEnv *= dThump;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((thud * 0.96 + drySnap * 0.88 + bite * 0.74) * 1.28) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.96, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Rewarding Tactical Kill Confirmation.
   * Deep heavy lock-punch + dual titanium bolt-snap + warm stereo victory fifth (D5 -> A5).
   */
  private bakeHitConfirmKillBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.045));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x3c6ef372 : 0xa54ff53a)) >>> 0) || 1;
      let prevWhite = 0;
      let hp = 0;
      let subPhase = ch * 0.2;
      let p1 = ch * 0.4;
      let p2 = ch * 0.7;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        hp = 0.78 * (hp + white - prevWhite);
        prevWhite = white;

        // Heavy double-punch tactile kill snap (0ms & 55ms)
        const fSub = 78 + 130 * Math.exp(-t / 0.018);
        subPhase += twoPi * fSub * invSr;
        const sub =
          fastTanh((fastSin(subPhase) * 0.75 + fastSin(subPhase * 2.0) * 0.42) * 2.1) *
          Math.min(1, t / 0.002) *
          Math.exp(-t / 0.055);
        const snap1 = fastTanh(hp * 4.0) * Math.exp(-t / 0.0055) * 0.65;

        // Warm velvet two-beat victory interval: D5 (0ms) -> A5 (55ms)
        p1 += twoPi * (587.33 + stereoSign * 1.4) * invSr;
        const e1 = Math.min(1, t / 0.004) * Math.exp(-t / 0.085);
        const note1 = (fastSin(p1) * 0.72 + fastSin(p1 * 2.0) * 0.22) * e1 * 0.52;

        let note2 = 0;
        if (t >= 0.055) {
          const lt = t - 0.055;
          p2 += twoPi * (880.0 - stereoSign * 1.8) * invSr;
          const e2 = Math.min(1, lt / 0.005) * Math.exp(-lt / 0.145);
          const snap2 = fastTanh(hp * 3.2) * Math.exp(-lt / 0.005) * 0.42;
          note2 =
            snap2 +
            fastTanh((fastSin(p2) * 0.68 + fastSin(p2 * 0.5) * 0.32 + fastSin(p2 * 1.5) * 0.18) * 1.25) *
              e2 *
              0.68;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((sub * 0.85 + snap1 + note1 + note2) * 1.2) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.94, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Halo-Style Deflector Shield Capacitor Recharge Swell.
   * Warm magnetic coil charge climbing smoothly (180Hz -> 440Hz) + silky ionized airflow shimmer.
   */
  private bakeShieldRechargeBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const maxSvfFc = sr * 0.22;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x1a2b3c4d : 0x4d3c2b1a)) >>> 0) || 1;
      let pA = ch * 0.4;
      let pB = ch * 0.8;
      let pC = ch * 1.2;
      let svfLow = 0;
      let svfBand = 0;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        const u = t / durationSec;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;

        // Smooth S-curve magnetic coil pitch climb (196Hz G3 -> 392Hz G4 + fifth & octave warmth)
        const curve = u * u * (3 - 2 * u);
        const fBase = (196 + 196 * curve) * (1 + stereoSign * 0.006);
        pA += twoPi * fBase * invSr;
        pB += twoPi * (fBase * 1.4983) * invSr;
        pC += twoPi * (fBase * 2.0) * invSr;

        const env = Math.sin(Math.PI * Math.min(1, u)) * (0.35 + 0.65 * Math.min(1, t / 0.14));
        const hum =
          fastTanh(
            (fastSin(pA) * 0.58 + fastSin(pB) * 0.36 + fastSin(pC) * 0.24) * 1.28,
          ) * env;

        // Velvety rising ionized air shimmer
        const fc = Math.min(maxSvfFc, 900 + 2600 * curve);
        const f = 2 * Math.sin(Math.PI * fc * invSr);
        const svfH = white - svfLow - 0.55 * svfBand;
        svfBand += f * svfH;
        svfLow += f * svfBand;
        const air = svfBand * env * 0.42;

        data[i] = fastTanh((hum * 0.86 + air) * 1.18);
      }
    }

    this.finalizeStereoBuffer(buffer, 0.88, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Vector-Thruster RCS Burst & Supersonic Airframe Whoosh.
   * Used for DODGE rolls (`isLoop = false`) and ↻ 180° Immelmann reversals (`isLoop = true`).
   */
  private bakeManeuverWhooshBuffer(
    ctx: AudioContext,
    durationSec: number,
    isLoop: boolean,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const maxSvfFc = sr * 0.22;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x61c88647 : 0x2b992dd5)) >>> 0) || 1;
      let brown = 0;
      let svfLow = 0;
      let svfBand = 0;
      let jetLow = 0;
      let jetBand = 0;
      let turbPhase = ch * 0.5;
      let rcsPhase = ch * 0.2;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        const u = t / durationSec;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        brown = 0.985 * brown + white * 0.145;

        // Asymmetric aerodynamic bell peaking around 36% of maneuver duration
        const peakPos = isLoop ? 0.42 : 0.34;
        const shape =
          u < peakPos
            ? Math.sin((u / peakPos) * (Math.PI * 0.5))
            : Math.cos(((u - peakPos) / (1 - peakPos)) * (Math.PI * 0.5));
        const env = shape * shape;

        // Initial RCS directional thruster pop (0..45ms)
        rcsPhase += twoPi * (90 + 115 * Math.exp(-t / 0.018)) * invSr;
        const rcsPop =
          t < 0.09
            ? fastTanh((fastSin(rcsPhase) * 0.65 + brown * 3.0) * 2.1) *
              Math.min(1, t / 0.004) *
              Math.exp(-t / 0.028) *
              0.72
            : 0;

        // Sweeping stereo vector-jet wash (pan subtly L->R during roll)
        const stereoSweep = isLoop ? 1.0 : 0.78 + 0.22 * stereoSign * Math.cos(Math.PI * u);
        const fcAir = Math.min(maxSvfFc, (isLoop ? 320 : 420) + (isLoop ? 2100 : 2500) * env);
        const fAir = 2 * Math.sin(Math.PI * fcAir * invSr);
        const airH = white * 0.85 + brown * 1.2 - svfLow - 0.58 * svfBand;
        svfBand += fAir * airH;
        svfLow += fAir * svfBand;

        // Deep airframe G-load chest rumble (115Hz..260Hz)
        const fcJet = Math.min(maxSvfFc, 120 + 165 * env);
        const fJet = 2 * Math.sin(Math.PI * fcJet * invSr);
        const jetH = brown * 3.8 - jetLow - 0.65 * jetBand;
        jetBand += fJet * jetH;
        jetLow += fJet * jetBand;

        // Warm ion-turbine Doppler harmonic swell
        const fTurb = (isLoop ? 145 : 185) + (isLoop ? 245 : 295) * env + stereoSign * 3.2;
        turbPhase += twoPi * fTurb * invSr;
        const turb =
          fastTanh((fastSin(turbPhase) * 0.62 + fastSin(turbPhase * 1.5) * 0.34) * 1.4) *
          env *
          0.38;

        const sum = rcsPop + (svfBand * 0.82 + jetBand * 0.76 + turb) * stereoSweep;
        data[i] = fastTanh(sum * 1.28);
      }
    }

    this.finalizeStereoBuffer(buffer, 0.92, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Modern F-35 / Top Gun Tactical Incoming Missile RWR Warning.
   * Clean, authoritative two-pulse amber cockpit warning (crisp relay click + warm mid-register
   * avionics tone — urgent without cheap toy-beeper square/triangle screech).
   */
  private bakeThreatWarningBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.024));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x29a1c3e5 : 0x5e3c1a92)) >>> 0) || 1;
      let pA = ch * 0.3;
      let pB = ch * 0.6;
      let prevWhite = 0;
      let hp = 0;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        hp = 0.78 * (hp + white - prevWhite);
        prevWhite = white;

        let out = 0;
        for (let pulse = 0; pulse < 2; pulse++) {
          const lt = t - pulse * 0.115;
          if (lt >= 0 && lt < 0.092) {
            const att = Math.min(1, lt / 0.003);
            const dec = Math.exp(-Math.max(0, lt - 0.032) / 0.022);
            const relay = hp * Math.exp(-lt / 0.0035) * 0.35;
            const f = (pulse === 0 ? 523.25 : 659.25) + stereoSign * 1.2;
            pA += twoPi * f * invSr;
            pB += twoPi * (f * 1.498) * invSr;
            const tone =
              fastTanh((fastSin(pA) * 0.68 + fastSin(pB) * 0.34 + fastSin(pA * 0.5) * 0.28) * 1.35) *
              att *
              dec;
            out += relay + tone * 0.78;
          }
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh(out * 1.15) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.88, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Sleek Low-Fatigue Optical Dodge-Gate Cue.
   * Clean damped crystal-titanium ping + subtle pressurized air snap (replaces shrill bell triad).
   */
  private bakeParryCueBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.03));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x4b71a293 : 0x93a2714b)) >>> 0) || 1;
      let prevWhite = 0;
      let hp = 0;
      let pA = ch * 0.35;
      let pB = ch * 0.7;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        hp = 0.82 * (hp + white - prevWhite);
        prevWhite = white;

        const att = Math.min(1, t / 0.0025);
        const dec = Math.exp(-t / 0.072);
        const airSnap = hp * Math.exp(-t / 0.008) * 0.36;

        const glide = 1 + 0.015 * Math.exp(-t / 0.012);
        pA += twoPi * (783.99 * glide + stereoSign * 1.6) * invSr; // G5
        pB += twoPi * (1174.66 * glide - stereoSign * 2.1) * invSr; // D6
        const body = (fastSin(pA) * 0.62 + fastSin(pB) * 0.42 + fastSin(pA * 0.5) * 0.25) * att * dec;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((airSnap + body * 0.85) * 1.18) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.88, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: PERFECT! Dodge Kinetic Deflect & Power Overcharge Surge.
   * Brief 22ms vacuum intake -> heavy kinetic bass punch + titanium shock-ring + warm power swell.
   */
  private bakePerfectParryBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.06));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x71d3e5a1 : 0x1ae5d371)) >>> 0) || 1;
      let prevWhite = 0;
      let hp = 0;
      let brown = 0;
      let subPhase = ch * 0.2;
      let pA = ch * 0.4;
      let pB = ch * 0.8;
      let pC = ch * 1.2;
      let surgePhase = ch * 0.5;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        brown = 0.986 * brown + white * 0.14;
        hp = 0.80 * (hp + white - prevWhite);
        prevWhite = white;

        if (t < 0.022) {
          // Vacuum breath inhale before the impact drop
          const inh = (t / 0.022) * (t / 0.022);
          data[i] = hp * inh * 0.28;
          continue;
        }

        const lt = t - 0.022;
        const att = Math.min(1, lt / 0.003);

        // 1) Massive kinetic punch (160Hz -> 55Hz + 240Hz speaker punch)
        const fSub = 55 + 105 * Math.exp(-lt / 0.024);
        subPhase += twoPi * fSub * invSr;
        const punch =
          fastTanh((fastSin(subPhase) * 0.74 + fastSin(subPhase * 2.0) * 0.44 + brown * 2.2) * 2.4) *
          att *
          Math.exp(-lt / 0.085);

        // 2) Crisp titanium harmonic ring (D5 + A5 + D6, warm & wide, zero screech)
        pA += twoPi * (587.33 + stereoSign * 1.8) * invSr;
        pB += twoPi * (880.0 - stereoSign * 2.4) * invSr;
        pC += twoPi * (1174.66 + stereoSign * 2.8) * invSr;
        const ringEnv = att * Math.exp(-lt / 0.21);
        const ring =
          fastTanh((fastSin(pA) * 0.56 + fastSin(pB) * 0.52 + fastSin(pC) * 0.36) * 1.32) *
          ringEnv *
          0.74;

        // 3) Ascending warm overcharge turbine surge (220Hz -> 587Hz)
        const su = Math.min(1, lt / 0.46);
        const fSurge = 220 + 367 * su * su + stereoSign * 2.0;
        surgePhase += twoPi * fSurge * invSr;
        const surgeEnv = Math.min(1, lt / 0.06) * Math.exp(-Math.max(0, lt - 0.14) / 0.22);
        const surge =
          fastTanh((fastSin(surgePhase) * 0.62 + fastSin(surgePhase * 1.5) * 0.34) * 1.4) *
          surgeEnv *
          0.44;
        const spark = hp * Math.exp(-lt / 0.065) * 0.36;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((punch * 0.96 + ring + surge + spark) * 1.24) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.95, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Mechanical Breech-Jam / EARLY Dodge Clunk.
   * Visceral Gears-of-War-style metallic dead-clunk + pressurized thermal stall hiss.
   */
  private bakeVentJamBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.03));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x31415926 : 0x27182818)) >>> 0) || 1;
      let brown = 0;
      let prevWhite = 0;
      let hp = 0;
      let pA = ch * 0.2;
      let pB = ch * 0.5;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        brown = 0.985 * brown + white * 0.145;
        hp = 0.78 * (hp + white - prevWhite);
        prevWhite = white;

        const att = Math.min(1, t / 0.002);
        // Dull, heavy mechanical lock-jam clunk (160Hz -> 92Hz + detuned 128Hz metallic rattle)
        const fA = 92 + 68 * Math.exp(-t / 0.018);
        pA += twoPi * fA * invSr;
        pB += twoPi * (238 + stereoSign * 11) * invSr;
        const clunk =
          fastTanh((fastSin(pA) * 0.72 + fastSin(pB) * 0.42 + brown * 2.4) * 2.2) *
          att *
          Math.exp(-t / 0.055);
        const hiss = (hp * 0.55 + brown * 1.4) * Math.exp(-t / 0.11) * 0.42;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((clunk * 0.92 + hiss) * 1.25) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.92, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Cryo-Valve Snap + Nitrogen Vent + Overcharge Surge.
   */
  private bakeVentSuccessBuffer(
    ctx: AudioContext,
    durationSec: number,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const maxSvfFc = sr * 0.22;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.04));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x65432198 : 0x89123456)) >>> 0) || 1;
      let svfLow = 0;
      let svfBand = 0;
      let pLatch = ch * 0.2;
      let pSurge = ch * 0.5;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;

        // 1) Crisp mechanical valve snap (0..40ms)
        pLatch += twoPi * (145 + 140 * Math.exp(-t / 0.01)) * invSr;
        const latch =
          t < 0.06
            ? fastTanh((fastSin(pLatch) * 0.72 + white * 0.65) * 2.2) *
              Math.min(1, t / 0.0015) *
              Math.exp(-t / 0.016) *
              0.85
            : 0;

        // 2) High-pressure nitrogen cryo hiss (1800Hz -> 5600Hz)
        const fc = Math.min(maxSvfFc, 1800 + 3600 * Math.min(1, t / 0.14));
        const f = 2 * Math.sin(Math.PI * fc * invSr);
        const svfH = white - svfLow - 0.52 * svfBand;
        svfBand += f * svfH;
        svfLow += f * svfBand;
        const hiss = svfBand * Math.exp(-t / 0.095) * 0.62;

        // 3) Warm rising capacitor surge (293Hz -> 880Hz)
        const su = Math.min(1, Math.max(0, t - 0.03) / 0.28);
        pSurge += twoPi * (293.66 + 586.34 * su * su + stereoSign * 2.0) * invSr;
        const surgeEnv =
          t > 0.03 ? Math.min(1, (t - 0.03) / 0.04) * Math.exp(-Math.max(0, t - 0.12) / 0.15) : 0;
        const surge =
          fastTanh((fastSin(pSurge) * 0.65 + fastSin(pSurge * 1.5) * 0.35) * 1.3) * surgeEnv * 0.65;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((latch + hiss + surge) * 1.2) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.92, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Warm Nanite Repair / Pickup Confirmation.
   */
  private bakePickupBuffer(ctx: AudioContext, durationSec: number, seed: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.045));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    const notes: ReadonlyArray<[number, number]> = [
      [0.0, 523.25], // C5
      [0.055, 659.25], // E5
      [0.11, 783.99], // G5
      [0.165, 1046.5], // C6
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      const pOff = ((seed & 0xff) / 255) * 0.2 + ch * 0.5;
      const phases = new Float64Array(4);
      for (let k = 0; k < 4; k++) phases[k] = pOff;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        let sum = 0;
        for (let k = 0; k < notes.length; k++) {
          const [onset, freq] = notes[k];
          if (t >= onset) {
            const lt = t - onset;
            phases[k] += twoPi * (freq + stereoSign * (1.2 + k * 0.4)) * invSr;
            const env = Math.min(1, lt / 0.005) * Math.exp(-lt / 0.13);
            sum += (fastSin(phases[k]) * 0.74 + fastSin(phases[k] * 2.0) * 0.20) * env * 0.42;
          }
        }
        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh(sum * 1.15) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.88, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Heavy Ordnance Bay Clamp Release & Gravitic Bomb Drop.
   */
  private bakeBombDropBuffer(ctx: AudioContext, durationSec: number, seed: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.04));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x12345678 : 0x87654321)) >>> 0) || 1;
      let brown = 0;
      let prevWhite = 0;
      let hp = 0;
      let pSub = ch * 0.2;
      let pArm = ch * 0.4;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        brown = 0.986 * brown + white * 0.145;
        hp = 0.78 * (hp + white - prevWhite);
        prevWhite = white;

        const att = Math.min(1, t / 0.003);
        pSub += twoPi * (68 + 115 * Math.exp(-t / 0.032)) * invSr;
        const thump =
          fastTanh((fastSin(pSub) * 0.74 + fastSin(pSub * 2.0) * 0.40 + brown * 2.8) * 2.4) *
          att *
          Math.exp(-t / 0.095);

        pArm += twoPi * (140 + 320 * Math.exp(-t / 0.085)) * invSr;
        const arm =
          fastTanh((fastSin(pArm) * 0.62 + fastSin(pArm * 1.5) * 0.34) * 1.5) *
          att *
          Math.exp(-t / 0.12) *
          0.44;
        const vent = hp * Math.exp(-t / 0.065) * 0.36;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((thump * 0.95 + arm + vent) * 1.25) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.92, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: High-Voltage Electromagnetic EMP Pulse & Cascading Tesla Arcs.
   */
  private bakeEmpBlastBuffer(ctx: AudioContext, durationSec: number, seed: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.06));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x456789ab : 0xba987654)) >>> 0) || 1;
      let brown = 0;
      let prevWhite = 0;
      let hp = 0;
      let arcState = 0;
      let arcLp = 0;
      let pPulse = ch * 0.25;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        const uRand = (s >>> 0) * (0.5 * inv2p31);
        brown = 0.988 * brown + white * 0.14;
        hp = 0.80 * (hp + white - prevWhite);
        prevWhite = white;

        const att = Math.min(1, t / 0.003);
        const fPulse = (52 + 640 * Math.exp(-t / 0.042)) * (1 + stereoSign * 0.008);
        pPulse += twoPi * fPulse * invSr;
        const empWave =
          fastTanh((fastSin(pPulse) * 0.72 + fastSin(pPulse * 2.0) * 0.42 + brown * 3.0) * 2.6) *
          att *
          Math.exp(-t / 0.16);

        const arcEnv = Math.exp(-t / 0.19);
        if (uRand > 1 - 0.022 * arcEnv) {
          arcState += (white > 0 ? 1 : -1) * (0.8 + uRand * 0.6);
        }
        arcState *= 0.82;
        arcLp += 0.30 * (arcState - arcLp);
        const arcs = ((arcState - arcLp * 0.62) + hp * 0.55 * arcEnv) * arcEnv * 0.86;

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((empWave * 0.98 + arcs) * 1.28) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.94, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Sticky Limpet Magnetic Hull Clamp + Arming Sequence.
   */
  private bakeLimpetStickBuffer(ctx: AudioContext, durationSec: number, seed: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.03));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x11223344 : 0x44332211)) >>> 0) || 1;
      let prevWhite = 0;
      let hp = 0;
      let pClamp = ch * 0.2;
      let pBeep = ch * 0.3;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        hp = 0.78 * (hp + white - prevWhite);
        prevWhite = white;

        // Heavy magnetic steel hull clamp thud (0..85ms)
        pClamp += twoPi * (115 + 210 * Math.exp(-t / 0.012)) * invSr;
        const clamp =
          t < 0.095
            ? fastTanh((fastSin(pClamp) * 0.72 + hp * 0.85) * 2.3) *
              Math.min(1, t / 0.0015) *
              Math.exp(-t / 0.025)
            : 0;

        // Two crisp arming pulses at 110ms & 230ms
        let arm = 0;
        const pulses: ReadonlyArray<[number, number]> = [
          [0.11, 740],
          [0.23, 988],
        ];
        for (const [onset, freq] of pulses) {
          const lt = t - onset;
          if (lt >= 0 && lt < 0.08) {
            pBeep += twoPi * freq * invSr;
            arm += fastSin(pBeep) * Math.min(1, lt / 0.003) * Math.exp(-lt / 0.026) * 0.56;
          }
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((clamp * 0.92 + arm) * 1.2) * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.90, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Sticky Limpet Precision Countdown Pulse.
   */
  private bakeLimpetTickBuffer(ctx: AudioContext, durationSec: number, seed: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.012));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const pOff = ((seed & 0xff) / 255) * 0.2 + ch * 0.3;
      let p = pOff;
      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        p += twoPi * 880 * invSr;
        const env = Math.min(1, t / 0.002) * Math.exp(-t / 0.018);
        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = fastTanh((fastSin(p) * 0.72 + fastSin(p * 1.5) * 0.28) * 1.25) * env * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.86, false);
    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Cinematic Slow-Motion Time-Dilation Drop & Re-Sync Snap.
   */
  private bakeGridTimeBuffer(
    ctx: AudioContext,
    durationSec: number,
    enter: boolean,
    seed: number,
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const frameCount = Math.floor(sr * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sr);
    const invSr = 1 / sr;
    const twoPi = Math.PI * 2;
    const inv2p31 = 1 / 2147483648;
    const fadeOutSamples = Math.max(1, Math.floor(sr * 0.04));
    const fadeOutStart = frameCount - fadeOutSamples;
    const invFadeOut = 1 / fadeOutSamples;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      let s = ((seed ^ (ch === 0 ? 0x24681357 : 0x75318642)) >>> 0) || 1;
      let brown = 0;
      let pSub = ch * 0.2;
      let pPad = ch * 0.6;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        const u = t / durationSec;
        s ^= s << 13;
        s ^= s >>> 17;
        s ^= s << 5;
        const white = (s | 0) * inv2p31;
        brown = 0.988 * brown + white * 0.14;

        let sample = 0;
        if (enter) {
          const fSub = 46 + 115 * Math.exp(-t / 0.16);
          pSub += twoPi * fSub * invSr;
          pPad += twoPi * (fSub * 2.0 + stereoSign * 2.5) * invSr;
          const env = Math.min(1, t / 0.025) * Math.exp(-Math.max(0, t - 0.12) / 0.28);
          sample =
            fastTanh((fastSin(pSub) * 0.72 + fastSin(pPad) * 0.44 + brown * 2.2) * 2.2) * env;
        } else {
          const fSnap = 160 + 680 * u * u;
          pSub += twoPi * fSnap * invSr;
          pPad += twoPi * (fSnap * 1.498 + stereoSign * 2.0) * invSr;
          const env = Math.min(1, t / 0.02) * Math.exp(-Math.max(0, t - 0.09) / 0.09);
          sample = fastTanh((fastSin(pSub) * 0.68 + fastSin(pPad) * 0.42) * 1.4) * env;
        }

        const fadeOut = i > fadeOutStart ? (frameCount - i) * invFadeOut : 1;
        data[i] = sample * fadeOut;
      }
    }

    this.finalizeStereoBuffer(buffer, 0.90, false);
    return buffer;
  }

  private initEngineLoop(): void {
    if (
      !this.ctx ||
      !this.engineBus ||
      !this.ionEngineBuf ||
      !this.pinkNoiseBuffer ||
      !this.whiteNoiseBuffer
    ) {
      return;
    }
    const ctx = this.ctx;

    // ─── LAYER 1: Pre-Baked Seamless Stereo Ion-Turbine PCM Texture ───
    this.ionSource = ctx.createBufferSource();
    this.ionSource.buffer = this.ionEngineBuf;
    this.ionSource.loop = true;
    this.ionSource.playbackRate.value = 1.0;

    this.ionFormantFilter = ctx.createBiquadFilter();
    this.ionFormantFilter.type = 'peaking';
    this.ionFormantFilter.frequency.value = 720;
    this.ionFormantFilter.Q.value = 2.2;
    this.ionFormantFilter.gain.value = 4.5;

    this.ionLpFilter = ctx.createBiquadFilter();
    this.ionLpFilter.type = 'lowpass';
    this.ionLpFilter.frequency.value = 2400;
    this.ionLpFilter.Q.value = 0.9;

    this.ionGain = ctx.createGain();
    this.ionGain.gain.value = 0;

    this.ionSource.connect(this.ionFormantFilter);
    this.ionFormantFilter.connect(this.ionLpFilter);
    this.ionLpFilter.connect(this.ionGain);
    this.ionGain.connect(this.engineBus);

    // Subtle stereo reverb bloom on the ion turbine for cinematic scale
    if (this.reverbSend) {
      this.ionReverbTap = ctx.createGain();
      this.ionReverbTap.gain.value = 0.14;
      this.ionGain.connect(this.ionReverbTap);
      this.ionReverbTap.connect(this.reverbSend);
    }

    this.ionSource.start();

    // ─── LAYER 2: Wide Stereo Plasma Afterburner Roar (pinkNoiseBuffer exhaust + boost air) ───
    this.plasmaSource = ctx.createBufferSource();
    this.plasmaSource.buffer = this.pinkNoiseBuffer;
    this.plasmaSource.loop = true;

    this.plasmaFilter = ctx.createBiquadFilter();
    this.plasmaFilter.type = 'bandpass';
    this.plasmaFilter.frequency.value = 920;
    this.plasmaFilter.Q.value = 0.78;

    this.plasmaGain = ctx.createGain();
    this.plasmaGain.gain.value = 0;

    this.plasmaAirFilter = ctx.createBiquadFilter();
    this.plasmaAirFilter.type = 'highpass';
    this.plasmaAirFilter.frequency.value = 2650;

    this.plasmaAirGain = ctx.createGain();
    this.plasmaAirGain.gain.value = 0;

    this.plasmaSource.connect(this.plasmaFilter);
    this.plasmaFilter.connect(this.plasmaGain);
    this.plasmaGain.connect(this.engineBus);

    this.plasmaSource.connect(this.plasmaAirFilter);
    this.plasmaAirFilter.connect(this.plasmaAirGain);
    this.plasmaAirGain.connect(this.engineBus);

    this.plasmaSource.start();

    // ─── LAYER 3: High-G Inertial Dampener / Quantum Shear (4G–9G loops) ───
    this.gRushSource = ctx.createBufferSource();
    this.gRushSource.buffer = this.whiteNoiseBuffer;
    this.gRushSource.loop = true;

    this.gRushFilter = ctx.createBiquadFilter();
    this.gRushFilter.type = 'bandpass';
    this.gRushFilter.frequency.value = 1100;
    this.gRushFilter.Q.value = 2.8;

    this.gRushGain = ctx.createGain();
    this.gRushGain.gain.value = 0;

    this.gRushSource.connect(this.gRushFilter);
    this.gRushFilter.connect(this.gRushGain);
    this.gRushGain.connect(this.engineBus);
    this.gRushSource.start();

    this.gHarmOsc = ctx.createOscillator();
    this.gHarmOsc.type = 'sine';
    this.gHarmOsc.frequency.value = 340;
    this.gHarmGain = ctx.createGain();
    this.gHarmGain.gain.value = 0;
    this.gHarmOsc.connect(this.gHarmGain);
    this.gHarmGain.connect(this.engineBus);
    this.gHarmOsc.start();
  }
}
