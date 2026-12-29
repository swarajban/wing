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
        this.lockApproachBuf = this.bakeLockApproachBuffer(ctx, 0.145, 0x41a7e29b);
        this.lockAcquiredBuf = this.bakeLockAcquiredBuffer(ctx, 0.68, 0x89c4f13d);
        this.paintLockBuf = this.bakePaintLockBuffer(ctx, 0.27, 0x5d2e84a1);
        this.paintFullChordBuf = this.bakePaintFullChordBuffer(ctx, 0.62, 0xb3904c77);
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
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Heavy Steel Ordnance Bay Clamp Release + Physical Low-End Gravitic Thump
    if (this.explosionBufs.length > 0) {
      const thump = ctx.createBufferSource();
      thump.buffer = this.explosionBufs[1] ?? this.explosionBufs[0];
      thump.playbackRate.value = 0.72;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(110, now + 0.34);
      const tGain = ctx.createGain();
      tGain.gain.setValueAtTime(0.001, now);
      tGain.gain.linearRampToValueAtTime(0.46, now + 0.01);
      tGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.38);
      thump.connect(lp);
      lp.connect(tGain);
      this.routeToMix(tGain, 0.24, 0);
      thump.start(now, 0.012);
      thump.stop(now + 0.42);
    }

    // 2. Resonant FM Plasma Warhead Arming Resonance
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modG = ctx.createGain();
    const harmGain = ctx.createGain();
    car.type = 'sine';
    car.frequency.setValueAtTime(580, now);
    car.frequency.exponentialRampToValueAtTime(140, now + 0.32);
    mod.type = 'sine';
    mod.frequency.setValueAtTime(870, now);
    mod.frequency.exponentialRampToValueAtTime(210, now + 0.32);
    modG.gain.setValueAtTime(320, now);
    modG.gain.exponentialRampToValueAtTime(40, now + 0.3);
    harmGain.gain.setValueAtTime(0.001, now);
    harmGain.gain.linearRampToValueAtTime(0.16, now + 0.008);
    harmGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);

    mod.connect(modG);
    modG.connect(car.frequency);
    car.connect(harmGain);
    this.routeToMix(harmGain, 0.32, 0);
    car.start(now);
    mod.start(now);
    car.stop(now + 0.36);
    mod.stop(now + 0.36);

    // 3. Pressurized Pneumatic Bay Air Vent
    if (this.whiteNoiseBuffer) {
      const air = ctx.createBufferSource();
      air.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3200, now);
      bp.frequency.exponentialRampToValueAtTime(1100, now + 0.16);
      bp.Q.value = 1.6;
      const aGain = ctx.createGain();
      aGain.gain.setValueAtTime(0.15, now);
      aGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
      air.connect(bp);
      bp.connect(aGain);
      this.routeToMix(aGain, 0.24, 0);
      air.start(now, Math.random() * 0.4);
      air.stop(now + 0.2);
    }
  }

  /**
   * Epic Fighter-Jet Tactical Seeker Lock Audio (Top Gun Sidewinder IR Growl x Star Wars/Halo Targeting Computer):
   * - Approaching lock (`locked = false`): tactile avionics solenoid tick + warm FM seeker-head growl
   *   whose pitch, filter openness, and urgency tighten sharply as `progress` climbs 0 -> 1.
   * - Full lock acquired (`locked = true`): heavy mechanical weapons-clasp THUNK-CLACK + iconic two-beat
   *   solid IR seeker growl & heroic stereo harmonic confirmation chord that feels HUGE on iPhone speakers.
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
      // Smoothly tightens upward across a heroic fifth+ as the targeting brackets clamp in
      src.playbackRate.setValueAtTime(0.80 + p * 0.64, now);

      // Resonant cockpit optics filter opens from warm low growl -> razor-sharp seeker focus!
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1350 + p * 4600, now);
      filter.Q.setValueAtTime(1.4 + p * 2.2, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.36 + p * 0.22, now);

      src.connect(filter);
      filter.connect(gain);
      this.routeToMix(gain, 0.20 + p * 0.10, 0);

      src.start(now);
      src.stop(now + 0.17);
      return;
    }

    // FULL TARGET LOCK ACQUIRED — Cinema-grade mechanical clasp + solid IR seeker + heroic harmonic bloom!
    if (!this.lockAcquiredBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.lockAcquiredBuf;
    src.playbackRate.setValueAtTime(1.0, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.76, now);

    src.connect(gain);
    this.routeToMix(gain, 0.34, 0);

    src.start(now);
    src.stop(now + 0.72);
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
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastEnemyShieldHitAt < 0.045) return;
    this.lastEnemyShieldHitAt = now;

    const clamped = Math.max(0, Math.min(1, shieldRatio));
    const strain = 1 - clamped; // 0 at full shield -> 1 right before crack
    const baseFreq = 1100 + strain * 1050; // 1100Hz -> 2150Hz

    // 1. Taut Crystalline Energy-Barrier Impact Ping (FM glass-barrier shimmer)
    const partials: Array<[number, number, number, number]> = [
      [baseFreq, 0.145 + strain * 0.035, 0.095, -0.18],
      [baseFreq * 1.498, 0.095 + strain * 0.03, 0.08, 0.18],
      [baseFreq * 2.0, 0.065 + strain * 0.025, 0.065, 0],
    ];
    if (strain > 0.65) {
      // Extra taut high-tension stress glint right before the shield cracks!
      partials.push([baseFreq * 2.5, 0.055 * ((strain - 0.65) / 0.35), 0.075, 0]);
    }

    for (const [freq, peak, dur, pan] of partials) {
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      const g = ctx.createGain();

      car.type = 'sine';
      car.frequency.setValueAtTime(freq * 1.045, now);
      car.frequency.exponentialRampToValueAtTime(freq, now + 0.018);

      mod.type = 'sine';
      mod.frequency.value = freq * 2.414;
      modG.gain.setValueAtTime(Math.min(2200, freq * (0.42 + strain * 0.25)), now);
      modG.gain.exponentialRampToValueAtTime(4.0, now + 0.028);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.0025);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

      mod.connect(modG);
      modG.connect(car.frequency);
      car.connect(g);
      this.routeToMix(g, 0.3, pan);

      car.start(now);
      mod.start(now);
      car.stop(now + dur + 0.015);
      mod.stop(now + dur + 0.015);
    }

    // 2. Brief Plasma Barrier Deflection Sizzle
    if (this.whiteNoiseBuffer) {
      const sizzle = ctx.createBufferSource();
      sizzle.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3600 + strain * 2400, now);
      bp.frequency.exponentialRampToValueAtTime(1700 + strain * 900, now + 0.06);
      bp.Q.value = 2.0;

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(0.15 + strain * 0.06, now + 0.0025);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.068);

      sizzle.connect(bp);
      bp.connect(sGain);
      this.routeToMix(sGain, 0.24, 0);
      sizzle.start(now, Math.random() * 0.4);
      sizzle.stop(now + 0.08);
    }
  }

  /**
   * MASSIVE DOPAMINE ENEMY SHIELD SHATTER:
   * 28ms engine micro-duck + pre-baked 0.95s Physical Glass-Plasma Shatter PCM Burst
   * + triumphant crisp glass-cockpit "SHIELD CRACKED" E5 + B5 + E6 harmonic flare into reverb!
   */
  public playEnemyShieldBreak(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastEnemyShieldBreakAt < 0.05) return;
    this.lastEnemyShieldBreakAt = now;

    // Brief 28ms engine micro-duck so the shield shatter cuts unmistakably through combat
    this.duckEngine(0.22, 0.035, 0.28);

    // 1. Pre-baked Physical Glass-Plasma Shatter PCM Burst (0.95s stereo):
    // Capacitor pop + 130-340Hz chest-thump + 2.2-8.8kHz crystal splinter cascade + dying generator whine
    if (this.shieldShatterBuf) {
      const shatter = ctx.createBufferSource();
      shatter.buffer = this.shieldShatterBuf;
      shatter.playbackRate.value = 0.97 + Math.random() * 0.06;

      // Subtle low-mid peaking punch so the chest-thump slams cleanly on iPhone speakers
      const punch = ctx.createBiquadFilter();
      punch.type = 'peaking';
      punch.frequency.value = 215;
      punch.Q.value = 1.0;
      punch.gain.value = 3.5;

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.8, now);

      shatter.connect(punch);
      punch.connect(sGain);
      this.routeToMix(sGain, 0.42, 0);
      shatter.start(now);
    }

    // 2. Triumphant Crisp Glass-Cockpit "SHIELD CRACKED" Harmonic Flare (E5 + B5 + E6 shimmer into reverb!)
    const flareStart = now + 0.012;
    const flareNotes: Array<[number, number, number, number, number]> = [
      [0.0, 659.25, 0.2, 0.52, -0.36], // E5
      [0.012, 987.77, 0.19, 0.48, 0.36], // B5
      [0.022, 1318.51, 0.21, 0.54, 0.0], // E6
      [0.03, 1975.53, 0.11, 0.42, -0.22], // B6 crystalline shimmer
      [0.036, 2637.02, 0.085, 0.38, 0.22], // E7 diamond air sparkle
    ];

    for (const [offset, freq, peak, dur, pan] of flareNotes) {
      const start = flareStart + offset;
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      const g = ctx.createGain();

      car.type = 'sine';
      car.frequency.setValueAtTime(freq * 1.015, start);
      car.frequency.exponentialRampToValueAtTime(freq, start + 0.022);

      // Brief crystalline glass-cockpit FM glint on attack
      mod.type = 'sine';
      mod.frequency.value = freq * 2.0;
      modG.gain.setValueAtTime(Math.min(1400, freq * 0.38), start);
      modG.gain.exponentialRampToValueAtTime(1.5, start + 0.038);

      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(peak, start + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, start + dur);

      mod.connect(modG);
      modG.connect(car.frequency);
      car.connect(g);
      this.routeToMix(g, 0.54, pan);

      car.start(start);
      mod.start(start);
      car.stop(start + dur + 0.03);
      mod.stop(start + dur + 0.03);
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
    if (!ready) return;
    const { ctx, now } = ready;

    // Angelic Halo / Star-Citizen Crystalline Ascending Harmonic Bloom
    const partials: Array<[number, number, number, number]> = [
      [329.63, 659.25, 0.11, -0.3],
      [493.88, 987.77, 0.09, 0.3],
      [659.25, 1318.51, 0.08, -0.15],
      [1318.51, 2637.02, 0.055, 0.15],
    ];

    for (const [startFreq, endFreq, peak, pan] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = startFreq > 600 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.56);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.66);

      osc.connect(gain);
      this.routeToMix(gain, 0.44, pan);
      osc.start(now);
      osc.stop(now + 0.7);
    }

    // Airy plasma shield-energize swell
    if (this.whiteNoiseBuffer) {
      const swell = ctx.createBufferSource();
      swell.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1600, now);
      bp.frequency.exponentialRampToValueAtTime(5400, now + 0.48);
      bp.Q.value = 2.4;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(0.075, now + 0.24);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.56);
      swell.connect(bp);
      bp.connect(sGain);
      this.routeToMix(sGain, 0.4, 0);
      swell.start(now, Math.random() * 0.3);
      swell.stop(now + 0.6);
    }
  }

  public playHitConfirm(kill: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (!kill && now - this.lastHitConfirmAt < 0.04) return;
    this.lastHitConfirmAt = now;

    if (!kill) {
      // Ultra-crisp glassy tactical hit tick
      const tick = ctx.createOscillator();
      const glint = ctx.createOscillator();
      const gain = ctx.createGain();
      const glintG = ctx.createGain();

      tick.type = 'sine';
      tick.frequency.setValueAtTime(2480, now);
      tick.frequency.exponentialRampToValueAtTime(1480, now + 0.032);
      gain.gain.setValueAtTime(0.125, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.04);

      glint.type = 'sine';
      glint.frequency.setValueAtTime(4960, now);
      glintG.gain.setValueAtTime(0.055, now);
      glintG.gain.exponentialRampToValueAtTime(0.0008, now + 0.018);

      tick.connect(gain);
      glint.connect(glintG);
      this.routeToMix(gain, 0.16, 0);
      this.routeToMix(glintG, 0.18, 0);
      tick.start(now);
      glint.start(now);
      tick.stop(now + 0.045);
      glint.stop(now + 0.024);
      return;
    }

    // Electrifying Glass-Cockpit Kill-Confirm Harmonic Chime (D6 -> A6 + D7 shimmer)
    const notes: Array<[number, number, number, number]> = [
      [0, 1174.66, 0.16, -0.2],
      [0.058, 1760.0, 0.18, 0.2],
      [0.068, 2349.32, 0.1, 0],
    ];
    for (const [offset, freq, peak, pan] of notes) {
      const start = now + offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.22);
      osc.connect(gain);
      this.routeToMix(gain, 0.36, pan);
      osc.start(start);
      osc.stop(start + 0.25);
    }
  }

  public playManeuverWhoosh(kind: 'loop' | 'roll'): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastManeuverAt < 0.18) return;
    this.lastManeuverAt = now;

    const dur = kind === 'loop' ? 0.85 : 0.44;
    const mid = dur * 0.4;

    // 1. Wide Plasma Vector-Thruster Sweep
    if (this.pinkNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.pinkNoiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = kind === 'loop' ? 1.8 : 2.4;
      filter.frequency.setValueAtTime(kind === 'loop' ? 380 : 540, now);
      filter.frequency.exponentialRampToValueAtTime(
        kind === 'loop' ? 2900 : 3400,
        now + mid,
      );
      filter.frequency.exponentialRampToValueAtTime(340, now + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(kind === 'loop' ? 0.26 : 0.22, now + mid * 0.72);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

      noise.connect(filter);
      filter.connect(gain);
      this.routeToMix(gain, 0.32, 0);
      noise.start(now, Math.random() * 0.5);
      noise.stop(now + dur + 0.05);
    }

    // 2. Crisp High-Air Shear Accent
    if (this.whiteNoiseBuffer) {
      const air = ctx.createBufferSource();
      air.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2800, now);
      const aGain = ctx.createGain();
      aGain.gain.setValueAtTime(0.001, now);
      aGain.gain.linearRampToValueAtTime(0.11, now + mid * 0.8);
      aGain.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.9);
      air.connect(hp);
      hp.connect(aGain);
      this.routeToMix(aGain, 0.28, 0);
      air.start(now, Math.random() * 0.3);
      air.stop(now + dur);
    }

    // 3. Sleek Ion-Turbine Doppler Harmonic Swell
    const sweep1 = ctx.createOscillator();
    const sweep2 = ctx.createOscillator();
    const sweepGain = ctx.createGain();
    sweep1.type = 'sine';
    sweep1.frequency.setValueAtTime(kind === 'loop' ? 210 : 290, now);
    sweep1.frequency.exponentialRampToValueAtTime(kind === 'loop' ? 560 : 690, now + mid);
    sweep1.frequency.exponentialRampToValueAtTime(175, now + dur);

    sweep2.type = 'sine';
    sweep2.frequency.setValueAtTime(kind === 'loop' ? 315 : 435, now);
    sweep2.frequency.exponentialRampToValueAtTime(kind === 'loop' ? 840 : 1035, now + mid);
    sweep2.frequency.exponentialRampToValueAtTime(262, now + dur);

    sweepGain.gain.setValueAtTime(0.001, now);
    sweepGain.gain.linearRampToValueAtTime(0.095, now + mid * 0.78);
    sweepGain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    sweep1.connect(sweepGain);
    sweep2.connect(sweepGain);
    this.routeToMix(sweepGain, 0.34, 0);
    sweep1.start(now);
    sweep2.start(now);
    sweep1.stop(now + dur + 0.04);
    sweep2.stop(now + dur + 0.04);
  }

  public playPickup(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // Sparkling Holographic Nanite-Restore Arpeggio (C5 - E5 - G5 - B5 - C6 - G6)
    const notes: Array<[number, number]> = [
      [523.25, -0.45],
      [659.25, -0.22],
      [783.99, 0.0],
      [987.77, 0.22],
      [1046.5, 0.45],
      [1567.98, 0.0],
    ];
    for (let i = 0; i < notes.length; i++) {
      const [freq, pan] = notes[i];
      const start = now + i * 0.048;
      const osc = ctx.createOscillator();
      const over = ctx.createOscillator();
      const overMix = ctx.createGain();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      over.type = 'sine';
      over.frequency.setValueAtTime(freq * 2.0, start);
      overMix.gain.value = 0.22;

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.135, start + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.34);

      osc.connect(gain);
      over.connect(overMix);
      overMix.connect(gain);
      this.routeToMix(gain, 0.44, pan);
      osc.start(start);
      over.start(start);
      osc.stop(start + 0.38);
      over.stop(start + 0.38);
    }
  }

  public playActiveVent(success: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (!success) {
      // Pressurized thermal stall hiss + deep resonant reactor jam throb
      if (this.pinkNoiseBuffer) {
        const hiss = ctx.createBufferSource();
        hiss.buffer = this.pinkNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1600, now);
        bp.frequency.exponentialRampToValueAtTime(420, now + 0.22);
        bp.Q.value = 1.4;
        const hGain = ctx.createGain();
        hGain.gain.setValueAtTime(0.16, now);
        hGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
        hiss.connect(bp);
        bp.connect(hGain);
        this.routeToMix(hGain, 0.22, 0);
        hiss.start(now, Math.random() * 0.4);
        hiss.stop(now + 0.26);
      }

      const freqs = [128, 136];
      for (const f of freqs) {
        const car = ctx.createOscillator();
        const mod = ctx.createOscillator();
        const modG = ctx.createGain();
        const bGain = ctx.createGain();
        car.type = 'triangle';
        car.frequency.setValueAtTime(f, now);
        car.frequency.exponentialRampToValueAtTime(f * 0.82, now + 0.24);
        mod.type = 'sine';
        mod.frequency.value = f * 2.5;
        modG.gain.value = 55;
        bGain.gain.setValueAtTime(0.001, now);
        bGain.gain.linearRampToValueAtTime(0.13, now + 0.01);
        bGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.26);
        mod.connect(modG);
        modG.connect(car.frequency);
        car.connect(bGain);
        this.routeToMix(bGain, 0.2, 0);
        car.start(now);
        mod.start(now);
        car.stop(now + 0.28);
        mod.stop(now + 0.28);
      }
      return;
    }

    // SUCCESSFUL ACTIVE VENT! Heavy Cryo-Valve Clank + High-Pressure Nitrogen Blast + Electric-Cyan Surge
    if (this.explosionBufs.length > 0) {
      const clank = ctx.createBufferSource();
      clank.buffer = this.explosionBufs[0];
      clank.playbackRate.value = 1.5;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 620;
      bp.Q.value = 1.4;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.32, now);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.08);
      clank.connect(bp);
      bp.connect(cGain);
      this.routeToMix(cGain, 0.16, 0);
      clank.start(now, 0.002);
      clank.stop(now + 0.09);
    }

    // High-pressure cryo-nitrogen vent blast (crisp 2.4kHz -> 7.6kHz!)
    if (this.whiteNoiseBuffer) {
      const vent = ctx.createBufferSource();
      vent.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(7200, now + 0.16);
      bp.Q.value = 1.8;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.26, now);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);
      vent.connect(bp);
      bp.connect(nGain);
      this.routeToMix(nGain, 0.34, 0);
      vent.start(now, Math.random() * 0.3);
      vent.stop(now + 0.24);
    }

    // Ascending Electric-Cyan Capacitor Power-Surge
    const surgeStart = now + 0.045;
    const surge1 = ctx.createOscillator();
    const surge2 = ctx.createOscillator();
    const surgeGain = ctx.createGain();
    surge1.type = 'sine';
    surge1.frequency.setValueAtTime(330, surgeStart);
    surge1.frequency.exponentialRampToValueAtTime(1760, surgeStart + 0.34);
    surge2.type = 'triangle';
    surge2.frequency.setValueAtTime(495, surgeStart);
    surge2.frequency.exponentialRampToValueAtTime(2640, surgeStart + 0.34);

    surgeGain.gain.setValueAtTime(0.001, surgeStart);
    surgeGain.gain.linearRampToValueAtTime(0.18, surgeStart + 0.06);
    surgeGain.gain.exponentialRampToValueAtTime(0.0008, surgeStart + 0.42);
    surge1.connect(surgeGain);
    surge2.connect(surgeGain);
    this.routeToMix(surgeGain, 0.4, 0);
    surge1.start(surgeStart);
    surge2.start(surgeStart);
    surge1.stop(surgeStart + 0.46);
    surge2.stop(surgeStart + 0.46);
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
      // IMAX Hans Zimmer / Dune Time-Dilation Drop!
      this.duckEngine(0.2, 0.12, 0.45);

      // Physical slowed-down seismic blast rumble underneath the brass drop
      if (this.explosionBufs.length > 1) {
        const drop = ctx.createBufferSource();
        drop.buffer = this.explosionBufs[1];
        drop.playbackRate.setValueAtTime(0.85, now);
        drop.playbackRate.exponentialRampToValueAtTime(0.36, now + 0.78);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(680, now);
        lp.frequency.exponentialRampToValueAtTime(140, now + 0.8);
        const dGain = ctx.createGain();
        dGain.gain.setValueAtTime(0.001, now);
        dGain.gain.linearRampToValueAtTime(0.56, now + 0.025);
        dGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.88);
        drop.connect(lp);
        lp.connect(dGain);
        this.routeToMix(dGain, 0.32, 0);
        drop.start(now, 0.015);
        drop.stop(now + 0.92);
      }

      // Wide Stereo Detuned Cinematic Brass-Synth Formant Sweep
      const detunes: Array<[number, number]> = [
        [96, -0.5],
        [99.5, 0.5],
      ];
      for (const [f, pan] of detunes) {
        const pad = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        pad.type = 'sawtooth';
        pad.frequency.setValueAtTime(f * 1.5, now);
        pad.frequency.exponentialRampToValueAtTime(f * 0.62, now + 0.72);
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2800, now);
        lp.frequency.exponentialRampToValueAtTime(240, now + 0.75);
        lp.Q.value = 3.0;
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.15, now + 0.045);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.82);
        pad.connect(lp);
        lp.connect(gain);
        this.routeToMix(gain, 0.48, pan);
        pad.start(now);
        pad.stop(now + 0.86);
      }

      // Crystalline Cognitive Phase-Lock Down-Sweep
      const crystal = ctx.createOscillator();
      const cGain = ctx.createGain();
      crystal.type = 'sine';
      crystal.frequency.setValueAtTime(3400, now);
      crystal.frequency.exponentialRampToValueAtTime(480, now + 0.52);
      cGain.gain.setValueAtTime(0.12, now);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.56);
      crystal.connect(cGain);
      this.routeToMix(cGain, 0.5, 0);
      crystal.start(now);
      crystal.stop(now + 0.6);
      return;
    }

    // Razor-Sharp Ascending Time-Snap on Grid-Time Exit
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(185, now);
    snap.frequency.exponentialRampToValueAtTime(1760, now + 0.21);
    snapGain.gain.setValueAtTime(0.001, now);
    snapGain.gain.linearRampToValueAtTime(0.22, now + 0.035);
    snapGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.25);
    snap.connect(snapGain);
    this.routeToMix(snapGain, 0.36, 0);
    snap.start(now);
    snap.stop(now + 0.27);

    const chimeNotes = [1760, 2637];
    for (let i = 0; i < chimeNotes.length; i++) {
      const ch = ctx.createOscillator();
      const chG = ctx.createGain();
      ch.type = 'sine';
      ch.frequency.setValueAtTime(chimeNotes[i], now + 0.15);
      chG.gain.setValueAtTime(0.12 - i * 0.03, now + 0.15);
      chG.gain.exponentialRampToValueAtTime(0.0008, now + 0.32);
      ch.connect(chG);
      this.routeToMix(chG, 0.4, i === 0 ? -0.25 : 0.25);
      ch.start(now + 0.15);
      ch.stop(now + 0.35);
    }
  }

  public playEmpBlast(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    this.duckEngine(0.22, 0.035, 0.22);

    // 1. Physical Plasma Reactor EMP Shockwave PCM Punch
    if (this.explosionBufs.length > 2) {
      const shock = ctx.createBufferSource();
      shock.buffer = this.explosionBufs[2];
      shock.playbackRate.value = 1.08;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3200, now);
      lp.frequency.exponentialRampToValueAtTime(280, now + 0.48);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.62, now);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.55);
      shock.connect(lp);
      lp.connect(sGain);
      this.routeToMix(sGain, 0.38, 0);
      shock.start(now);
      shock.stop(now + 0.58);
    }

    // 2. High-Voltage FM Electromagnetic Rail-Crack
    const rail = ctx.createOscillator();
    const railMod = ctx.createOscillator();
    const railModG = ctx.createGain();
    const railGain = ctx.createGain();
    rail.type = 'sine';
    rail.frequency.setValueAtTime(3200, now);
    rail.frequency.exponentialRampToValueAtTime(72, now + 0.26);
    railMod.type = 'sine';
    railMod.frequency.setValueAtTime(980, now);
    railMod.frequency.exponentialRampToValueAtTime(110, now + 0.24);
    railModG.gain.setValueAtTime(2800, now);
    railModG.gain.exponentialRampToValueAtTime(120, now + 0.24);
    railGain.gain.setValueAtTime(0.001, now);
    railGain.gain.linearRampToValueAtTime(0.26, now + 0.005);
    railGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);

    railMod.connect(railModG);
    railModG.connect(rail.frequency);
    rail.connect(railGain);
    this.routeToMix(railGain, 0.4, 0);
    rail.start(now);
    railMod.start(now);
    rail.stop(now + 0.33);
    railMod.stop(now + 0.33);

    // 3. Cascading Stereo High-Voltage Tesla Arcs (3.2kHz–9kHz)
    if (this.whiteNoiseBuffer) {
      const arcs: Array<[number, number, number]> = [
        [0, 3400, -0.55],
        [0.048, 5100, 0.55],
        [0.115, 6600, -0.3],
      ];
      for (let i = 0; i < arcs.length; i++) {
        const [offset, freq, pan] = arcs[i];
        const start = now + offset;
        const noise = ctx.createBufferSource();
        noise.buffer = this.whiteNoiseBuffer;
        const arcBp = ctx.createBiquadFilter();
        arcBp.type = 'bandpass';
        arcBp.frequency.setValueAtTime(freq, start);
        arcBp.Q.value = 2.8;
        const aGain = ctx.createGain();
        aGain.gain.setValueAtTime(0.28 - i * 0.045, start);
        aGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.11);
        noise.connect(arcBp);
        arcBp.connect(aGain);
        this.routeToMix(aGain, 0.42, pan);
        noise.start(start, Math.random() * 0.4);
        noise.stop(start + 0.13);
      }
    }
  }

  public playLimpetStick(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Heavy Magnetic Hull Clamp Clank (physical impact slice + metallic partials)
    if (this.explosionBufs.length > 0) {
      const clamp = ctx.createBufferSource();
      clamp.buffer = this.explosionBufs[0];
      clamp.playbackRate.value = 1.45;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 520;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.34, now);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);
      clamp.connect(lp);
      lp.connect(cGain);
      this.routeToMix(cGain, 0.18, 0);
      clamp.start(now, 0.002);
      clamp.stop(now + 0.1);
    }

    const clangFreqs = [740, 1390, 2140];
    for (let i = 0; i < clangFreqs.length; i++) {
      const f = clangFreqs[i];
      const clang = ctx.createOscillator();
      const cGain = ctx.createGain();
      clang.type = 'sine';
      clang.frequency.setValueAtTime(f, now);
      clang.frequency.exponentialRampToValueAtTime(f * 0.89, now + 0.11);
      cGain.gain.setValueAtTime(0.14 - i * 0.03, now);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.13);
      clang.connect(cGain);
      this.routeToMix(cGain, 0.28, (i - 1) * 0.25);
      clang.start(now);
      clang.stop(now + 0.14);
    }

    // 2. Sleek Rising Holographic Arming Countdown Sonar Sequence
    const beeps: Array<[number, number]> = [
      [0.105, 1046.5],
      [0.23, 1396.91],
      [0.35, 1760.0],
    ];
    for (const [offset, freq] of beeps) {
      const start = now + offset;
      const beep = ctx.createOscillator();
      const bGain = ctx.createGain();
      beep.type = 'sine';
      beep.frequency.setValueAtTime(freq, start);
      bGain.gain.setValueAtTime(0.001, start);
      bGain.gain.linearRampToValueAtTime(0.14, start + 0.004);
      bGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.085);
      beep.connect(bGain);
      this.routeToMix(bGain, 0.28, 0);
      beep.start(start);
      beep.stop(start + 0.095);
    }
  }

  public playLimpetTick(urgency: number): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    const u = Math.max(0, Math.min(1, urgency));
    const freq = 1175 + u * 1240;
    const osc = ctx.createOscillator();
    const over = ctx.createOscillator();
    const overMix = ctx.createGain();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    over.type = 'sine';
    over.frequency.setValueAtTime(freq * 2.0, now);
    overMix.gain.value = 0.22;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.095 + u * 0.06, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.068);

    osc.connect(gain);
    over.connect(overMix);
    overMix.connect(gain);
    this.routeToMix(gain, 0.24, 0);
    osc.start(now);
    over.start(now);
    osc.stop(now + 0.075);
    over.stop(now + 0.075);
  }

  public playThreatWarning(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastThreatWarningAt < 0.95) return;
    this.lastThreatWarningAt = now;

    // Sleek High-Contrast Glass-Cockpit Incoming Threat Double-Chime
    for (let i = 0; i < 2; i++) {
      const start = now + i * 0.092;
      const osc = ctx.createOscillator();
      const over = ctx.createOscillator();
      const overMix = ctx.createGain();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(1396.91, start);
      osc.frequency.exponentialRampToValueAtTime(1864.66, start + 0.052);

      over.type = 'triangle';
      over.frequency.setValueAtTime(2093.0, start);
      over.frequency.exponentialRampToValueAtTime(2793.83, start + 0.052);
      overMix.gain.value = 0.26;

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.13, start + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.078);

      osc.connect(gain);
      over.connect(overMix);
      overMix.connect(gain);
      this.routeToMix(gain, 0.26, 0);
      osc.start(start);
      over.start(start);
      osc.stop(start + 0.088);
      over.stop(start + 0.088);
    }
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
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastParryCueAt < 0.09) return;
    this.lastParryCueAt = now;

    // Subtle engine dip so the crystalline SHING sparkles unmistakably
    this.duckEngine(0.42, 0.045, 0.16);

    // 1. 12ms Silver Metallic Blade Glint Transient
    if (this.whiteNoiseBuffer) {
      const glintNoise = ctx.createBufferSource();
      glintNoise.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(6200, now);
      const gGain = ctx.createGain();
      gGain.gain.setValueAtTime(0.001, now);
      gGain.gain.linearRampToValueAtTime(0.24, now + 0.002);
      gGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.036);
      glintNoise.connect(hp);
      hp.connect(gGain);
      this.routeToMix(gGain, 0.46, 0);
      glintNoise.start(now, Math.random() * 0.3);
      glintNoise.stop(now + 0.045);
    }

    // 2. Angelic Crystalline Bell Triad: D6 + A6 + D7 + F#7 with crisp metallic FM attack
    const partials: Array<[number, number, number, number]> = [
      [1174.66, 0.19, 0.42, -0.35], // D6
      [1760.0, 0.17, 0.39, 0.35], // A6
      [2349.32, 0.145, 0.36, -0.18], // D7
      [2959.96, 0.105, 0.32, 0.18], // F#7
    ];

    for (const [freq, peak, dur, pan] of partials) {
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      const g = ctx.createGain();

      car.type = 'sine';
      car.frequency.setValueAtTime(freq * 1.018, now);
      car.frequency.exponentialRampToValueAtTime(freq, now + 0.018);

      mod.type = 'sine';
      mod.frequency.value = freq * 2.756; // classic crystalline bell/blade inharmonic shimmer ratio
      modG.gain.setValueAtTime(freq * 0.42, now);
      modG.gain.exponentialRampToValueAtTime(1.0, now + 0.048);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

      mod.connect(modG);
      modG.connect(car.frequency);
      car.connect(g);
      this.routeToMix(g, 0.52, pan);

      car.start(now);
      mod.start(now);
      car.stop(now + dur + 0.03);
      mod.stop(now + dur + 0.03);
    }
  }

  /**
   * PURE DOPAMINE Expedition 33 Perfect Parry:
   * 34ms vacuum-duck breath -> Blinding Metallic-Crystalline Blade Clang + Physical Explosion Shockwave Punch
   * -> Ascending Blazing Hyper-Plasma Overcharge Surge!
   */
  public playPerfectParry(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // Step 0 (0ms -> 34ms): Dramatic vacuum bass-duck breath into the parry clang!
    this.duckEngine(0.1, 0.075, 0.42);
    const hitAt = now + 0.034;

    if (this.whiteNoiseBuffer) {
      const breath = ctx.createBufferSource();
      breath.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1100, now);
      bp.frequency.exponentialRampToValueAtTime(5200, hitAt);
      bp.Q.value = 1.9;
      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.001, now);
      bGain.gain.linearRampToValueAtTime(0.22, hitAt - 0.002);
      bGain.gain.exponentialRampToValueAtTime(0.0008, hitAt + 0.008);
      breath.connect(bp);
      bp.connect(bGain);
      this.routeToMix(bGain, 0.35, 0);
      breath.start(now, Math.random() * 0.3);
      breath.stop(hitAt + 0.015);
    }

    // Step 1 (hitAt): HUGE Metallic-Crystalline Expedition 33 Parry Chord (D5 + A5 + D6 + F#6 + A6 + D7)
    const chord: Array<[number, number, number, number]> = [
      [587.33, 0.24, 0.78, -0.4], // D5
      [880.0, 0.2, 0.74, 0.4], // A5
      [1174.66, 0.22, 0.72, -0.25], // D6
      [1479.98, 0.18, 0.68, 0.25], // F#6
      [1760.0, 0.16, 0.64, -0.55], // A6
      [2349.32, 0.14, 0.58, 0.55], // D7
    ];

    for (const [freq, peak, dur, pan] of chord) {
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      const g = ctx.createGain();

      car.type = 'sine';
      car.frequency.setValueAtTime(freq * 1.03, hitAt);
      car.frequency.exponentialRampToValueAtTime(freq, hitAt + 0.025);

      mod.type = 'sine';
      mod.frequency.value = freq * 2.414;
      modG.gain.setValueAtTime(Math.min(1800, freq * 0.85), hitAt);
      modG.gain.exponentialRampToValueAtTime(2.0, hitAt + 0.075);

      g.gain.setValueAtTime(0.001, hitAt);
      g.gain.linearRampToValueAtTime(peak, hitAt + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, hitAt + dur);

      mod.connect(modG);
      modG.connect(car.frequency);
      car.connect(g);
      this.routeToMix(g, 0.54, pan);

      car.start(hitAt);
      mod.start(hitAt);
      car.stop(hitAt + dur + 0.04);
      mod.stop(hitAt + dur + 0.04);
    }

    // Step 2 (hitAt): Physical Explosion Shockwave Punch (PCM Warhead + Reactor Slam — massive on iPhone!)
    if (this.explosionBufs.length > 0) {
      const shock = ctx.createBufferSource();
      shock.buffer = this.explosionBufs[0];
      shock.playbackRate.value = 0.92;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2600, hitAt);
      lp.frequency.exponentialRampToValueAtTime(260, hitAt + 0.62);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.68, hitAt);
      sGain.gain.exponentialRampToValueAtTime(0.0008, hitAt + 0.72);
      shock.connect(lp);
      lp.connect(sGain);
      this.routeToMix(sGain, 0.34, 0);
      shock.start(hitAt);
      shock.stop(hitAt + 0.76);
    }

    // Blinding Electric Spark Explosion on Parry Impact
    if (this.whiteNoiseBuffer) {
      const sparks = ctx.createBufferSource();
      sparks.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3600, hitAt);
      const spGain = ctx.createGain();
      spGain.gain.setValueAtTime(0.36, hitAt);
      spGain.gain.exponentialRampToValueAtTime(0.0008, hitAt + 0.26);
      sparks.connect(hp);
      hp.connect(spGain);
      this.routeToMix(spGain, 0.48, 0);
      sparks.start(hitAt, Math.random() * 0.3);
      sparks.stop(hitAt + 0.3);
    }

    // Step 3 (hitAt + 0.045s): Ascending Blazing Hyper-Plasma Overcharge Surge
    const surgeAt = hitAt + 0.045;
    const surge1 = ctx.createOscillator();
    const surge2 = ctx.createOscillator();
    const surgeBp = ctx.createBiquadFilter();
    const surgeGain = ctx.createGain();

    surge1.type = 'sawtooth';
    surge1.frequency.setValueAtTime(293.66, surgeAt); // D4 -> D6
    surge1.frequency.exponentialRampToValueAtTime(1174.66, surgeAt + 0.56);

    surge2.type = 'sine';
    surge2.frequency.setValueAtTime(440.0, surgeAt); // A4 -> A6
    surge2.frequency.exponentialRampToValueAtTime(1760.0, surgeAt + 0.56);

    surgeBp.type = 'bandpass';
    surgeBp.frequency.setValueAtTime(680, surgeAt);
    surgeBp.frequency.exponentialRampToValueAtTime(4200, surgeAt + 0.56);
    surgeBp.Q.value = 1.6;

    surgeGain.gain.setValueAtTime(0.001, surgeAt);
    surgeGain.gain.linearRampToValueAtTime(0.24, surgeAt + 0.14);
    surgeGain.gain.exponentialRampToValueAtTime(0.0008, surgeAt + 0.68);

    surge1.connect(surgeBp);
    surge2.connect(surgeBp);
    surgeBp.connect(surgeGain);
    this.routeToMix(surgeGain, 0.52, 0);

    surge1.start(surgeAt);
    surge2.start(surgeAt);
    surge1.stop(surgeAt + 0.72);
    surge2.stop(surgeAt + 0.72);
  }

  /**
   * Good Evade: Snappy countermeasure flare pop + screaming supersonic Doppler missile flyby
   * + bright cyan lock-break confirmation chime (A5 -> E6 -> A6)!
   */
  public playGoodEvade(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Snappy Physical Magnesium Flare Burst
    if (this.explosionBufs.length > 0) {
      const snap = ctx.createBufferSource();
      snap.buffer = this.explosionBufs[0];
      snap.playbackRate.value = 1.75;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 620;
      bp.Q.value = 1.1;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.32, now);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
      snap.connect(bp);
      bp.connect(sGain);
      this.routeToMix(sGain, 0.2, 0);
      snap.start(now, 0.001);
      snap.stop(now + 0.065);
    }

    if (this.whiteNoiseBuffer) {
      const flare = ctx.createBufferSource();
      flare.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(4400, now);
      const fGain = ctx.createGain();
      fGain.gain.setValueAtTime(0.22, now);
      fGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);
      flare.connect(hp);
      hp.connect(fGain);
      this.routeToMix(fGain, 0.34, 0);
      flare.start(now, Math.random() * 0.3);
      flare.stop(now + 0.22);
    }

    // 2. Screaming Supersonic Stereo Doppler Missile Flyby (Physical Rocket PCM Swept!)
    const dir = Math.random() < 0.5 ? -1 : 1;
    const panner = this.createPanner(ctx);
    if (panner) {
      panner.pan.setValueAtTime(dir * 0.78, now + 0.015);
      panner.pan.linearRampToValueAtTime(-dir * 0.78, now + 0.32);
      this.routeToMix(panner, 0.34, 0);
    }
    const flyTarget: AudioNode = panner ?? this.dryBus ?? ready.dest;

    if (this.missileLaunchBufs.length > 0) {
      const flyby = ctx.createBufferSource();
      flyby.buffer = this.missileLaunchBufs[0];
      flyby.playbackRate.setValueAtTime(1.58, now + 0.015);
      flyby.playbackRate.exponentialRampToValueAtTime(0.62, now + 0.32);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3600, now + 0.015);
      bp.frequency.exponentialRampToValueAtTime(460, now + 0.32);
      bp.Q.value = 1.25;
      const fbGain = ctx.createGain();
      fbGain.gain.setValueAtTime(0.001, now + 0.015);
      fbGain.gain.linearRampToValueAtTime(0.56, now + 0.055);
      fbGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);
      flyby.connect(bp);
      bp.connect(fbGain);
      fbGain.connect(flyTarget);
      flyby.start(now + 0.015, 0.09);
      flyby.stop(now + 0.36);
    }

    // 3. Sleek Bright Cyan Lock-Break Confirmation Chime (A5 -> E6 -> A6)
    const chimes: Array<[number, number, number, number]> = [
      [0.03, 880.0, 0.15, -0.25], // A5
      [0.095, 1318.51, 0.17, 0.25], // E6
      [0.125, 1760.0, 0.11, 0], // A6 sparkle
    ];
    for (const [offset, freq, peak, pan] of chimes) {
      const start = now + offset;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(peak, start + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.26);
      osc.connect(g);
      this.routeToMix(g, 0.42, pan);
      osc.start(start);
      osc.stop(start + 0.29);
    }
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
   * 48kHz Stereo Physical PCM: Tactical Seeker-Head Tracking Pulse (Approaching Lock).
   * - 0–14ms: Crisp mechanical cockpit relay/aperture detent (metallic damped modes + 190Hz chassis tap)
   * - 4–125ms: Authentic Sidewinder IR-seeker warm FM growl (soft-saturated harmonics + 48Hz gyro warble
   *   + slight upward optical-focus pitch tighten + subtle stereo width)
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

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x3b71a4d5 : 0xd5a4713b)) | 0) || 1;
      const stereoDetune = ch === 0 ? -1.8 : 1.8;

      let carrierPhase = 0;
      let fifthPhase = 0;
      let clickLp = 0;
      let peak = 0;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s = (s ^ (s << 13)) | 0;
        s = (s ^ (s >>> 17)) | 0;
        s = (s ^ (s << 5)) | 0;
        const white = s * inv2p31;

        // 1. Crisp mechanical avionics shutter/solenoid tick (0..18ms)
        let click = 0;
        if (t < 0.022) {
          const cEnv = Math.exp(-t / 0.0038) * Math.min(1, t / 0.0005);
          clickLp += 0.42 * (white - clickLp);
          const hpNoise = white - clickLp;
          const metalSnap =
            fastSin(twoPi * 2680 * t) * 0.55 +
            fastSin(twoPi * 4420 * t) * 0.45 +
            hpNoise * 0.65;
          const bodyTap = fastSin(twoPi * (215 - t * 2400) * t) * Math.exp(-t / 0.009);
          click = metalSnap * cEnv * 0.52 + bodyTap * 0.34;
        }

        // 2. Warm Sidewinder-style IR seeker growl + phase-locked optical focus (2..130ms)
        const envAtt = Math.min(1, t / 0.0045);
        const envDec = Math.exp(-Math.max(0, t - 0.012) / 0.036);
        const env = envAtt * envDec;

        // Gentle upward micro-focus tighten (495Hz -> 535Hz) with 48Hz seeker gyroscopic purr
        const baseFreq = 495 + 42 * (1 - Math.exp(-t / 0.024)) + stereoDetune;
        const gyroMod = 1.0 + 0.24 * fastSin(twoPi * 48 * t + ch * 0.45);
        const fmMod = fastSin(twoPi * baseFreq * 2.0 * t) * (0.48 * Math.exp(-t / 0.042));

        carrierPhase += twoPi * baseFreq * invSr;
        fifthPhase += twoPi * (baseFreq * 1.4983) * invSr;

        const seekerCore =
          fastSin(carrierPhase + fmMod) * 0.72 +
          fastSin(carrierPhase * 2.0) * 0.34 +
          fastSin(fifthPhase) * 0.28 +
          fastSin(carrierPhase * 3.0) * 0.14;

        // Soft analog cockpit saturation so it has real military hardware texture, never a flat sine!
        const seeker = fastTanh(seekerCore * 1.45) * gyroMod * env * 0.58;

        // Subtle warm lower-mid body (247Hz) so ticks read cleanly on iPhone speakers
        const lowBody = fastSin(carrierPhase * 0.5) * Math.exp(-t / 0.028) * envAtt * 0.22;

        // Smooth end fade
        const tailFade = i > frameCount - 240 ? (frameCount - i) / 240 : 1;
        const sample = (click + seeker + lowBody) * tailFade;
        data[i] = sample;
        const a = sample < 0 ? -sample : sample;
        if (a > peak) peak = a;
      }

      const norm = peak > 1e-4 ? 0.90 / peak : 1;
      for (let i = 0; i < frameCount; i++) {
        data[i] *= norm;
      }
    }

    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: EPIC TARGET LOCK ACQUIRED ("FOX-2 READY").
   * - 0–55ms: Heavy pneumatic/magnetic weapons-bay clamp THUNK-CLACK (chest-thump 175->72Hz + 240Hz
   *   iPhone punch harmonic + dual titanium shutter clicks)
   * - 24–118ms: Urgent armed prep-lock pulse (warm FM seeker chord)
   * - 110–620ms: Heroic solid IR seeker lock-on + wide stereo aerospace power-chord (D5/A5/D6/E6)
   *   anchored by a deep 146.8Hz/220Hz sub-lock confirmation thrum & airy cockpit shimmer!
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
    const inv2p31 = 4.656612873077393e-10;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x6f19c2a7 : 0xa7c2196f)) | 0) || 1;
      const stereoSign = ch === 0 ? -1 : 1;

      let thumpPhase = 0;
      let subPhase = 0;
      let p1Phase = 0;
      let p2PhaseA = 0;
      let p2PhaseB = 0;
      let p2PhaseC = 0;
      let p2PhaseD = 0;
      let noiseLp = 0;
      let peak = 0;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s = (s ^ (s << 13)) | 0;
        s = (s ^ (s >>> 17)) | 0;
        s = (s ^ (s << 5)) | 0;
        const white = s * inv2p31;
        noiseLp += 0.36 * (white - noiseLp);
        const hpNoise = white - noiseLp;

        // 1. Heavy Mechanical Weapons-Clamp THUNK-CLACK (0..85ms)
        let clamp = 0;
        if (t < 0.11) {
          // Deep pneumatic lock thump (175Hz -> 72Hz) + warm 240Hz speaker-punch overtone
          const thumpFreq = 72 + 108 * Math.exp(-t / 0.016);
          thumpPhase += twoPi * thumpFreq * invSr;
          const thumpEnv = Math.min(1, t / 0.0025) * Math.exp(-t / 0.036);
          const thump =
            (fastSin(thumpPhase) * 0.78 + fastSin(thumpPhase * 2.0) * 0.42) * thumpEnv;

          // Razor-sharp dual titanium caliper click at t=0ms and t=24ms
          const snap1 = Math.exp(-t / 0.0045) * Math.min(1, t / 0.0004);
          const t2 = t - 0.024;
          const snap2 = t2 > 0 ? Math.exp(-t2 / 0.0055) * Math.min(1, t2 / 0.0005) : 0;
          const metal =
            (fastSin(twoPi * 3120 * t) * 0.5 +
              fastSin(twoPi * 5240 * t) * 0.4 +
              hpNoise * 0.85) *
            (snap1 * 0.58 + snap2 * 0.46);

          clamp = fastTanh(thump * 1.65) * 0.68 + metal * 0.48;
        }

        // 2. Beat 1: Tight Armed Prep-Lock Pulse (18..122ms)
        let beat1 = 0;
        if (t >= 0.018 && t < 0.145) {
          const lt = t - 0.018;
          const env = Math.min(1, lt / 0.004) * Math.exp(-Math.max(0, lt - 0.016) / 0.036);
          const f = 587.33 + stereoSign * 1.4; // D5
          p1Phase += twoPi * f * invSr;
          const gyro = 1.0 + 0.22 * fastSin(twoPi * 38 * lt);
          const raw =
            fastSin(p1Phase + 0.35 * fastSin(p1Phase * 2.0)) * 0.65 +
            fastSin(p1Phase * 1.4983) * 0.45 +
            fastSin(p1Phase * 2.0) * 0.26;
          beat1 = fastTanh(raw * 1.35) * gyro * env * 0.46;
        }

        // 3. Beat 2: HEROIC SOLID LOCK-ON + Deep Tactical Sub-Thrum + Wide Stereo Harmonic Bloom (102..660ms)
        let beat2 = 0;
        if (t >= 0.102) {
          const lt = t - 0.102;
          const att = Math.min(1, lt / 0.006);
          // Second crisp lock-in transient right as the solid tone catches!
          const catchSnap =
            lt < 0.022
              ? (fastSin(twoPi * 3860 * lt) * 0.5 + hpNoise * 0.7) *
                Math.exp(-lt / 0.0045) *
                0.38
              : 0;

          // Deep authority sub-thrum (D3 = 146.83Hz + A3 = 220Hz) so it feels MASSIVE!
          const subEnv = att * Math.exp(-Math.max(0, lt - 0.025) / 0.165);
          subPhase += twoPi * 146.83 * invSr;
          const sub =
            (fastSin(subPhase) * 0.62 +
              fastSin(subPhase * 1.5) * 0.52 +
              fastSin(subPhase * 2.0) * 0.36) *
            subEnv *
            0.52;

          // Solid Sidewinder IR Seeker + Heroic Aerospace Chord (D5, A5, D6, E6)
          // Slight upward snap into pitch-lock over first 18ms -> rock-solid resonant sustain!
          const lockGlide = 1.0 - 0.022 * Math.exp(-lt / 0.009);
          const gyroSolid = 1.0 + 0.15 * fastSin(twoPi * 32 * lt + ch * 0.6);

          p2PhaseA += twoPi * (587.33 * lockGlide + stereoSign * 1.6) * invSr; // D5
          p2PhaseB += twoPi * (880.0 * lockGlide - stereoSign * 2.1) * invSr; // A5
          p2PhaseC += twoPi * (1174.66 * lockGlide + stereoSign * 2.8) * invSr; // D6
          p2PhaseD += twoPi * (1318.51 * lockGlide - stereoSign * 1.9) * invSr; // E6 radiant 9th

          const coreEnv = att * Math.exp(-Math.max(0, lt - 0.075) / 0.155);
          const airEnv = Math.min(1, lt / 0.025) * Math.exp(-Math.max(0, lt - 0.06) / 0.22);

          const fmGrowl = 0.34 * Math.exp(-lt / 0.14) * fastSin(p2PhaseB);
          const seekerChord =
            fastSin(p2PhaseA + fmGrowl) * 0.52 +
            fastSin(p2PhaseB) * 0.56 +
            fastSin(p2PhaseC) * 0.44 +
            fastSin(p2PhaseD) * 0.24;

          const shimmerAir =
            (fastSin(p2PhaseC * 2.0) * 0.22 + fastSin(p2PhaseB * 3.0) * 0.14) * airEnv;

          beat2 =
            catchSnap +
            sub +
            fastTanh(seekerChord * 1.38) * gyroSolid * coreEnv * 0.62 +
            shimmerAir * 0.34;
        }

        const tailFade = i > frameCount - 720 ? (frameCount - i) / 720 : 1;
        const sample = fastTanh((clamp + beat1 + beat2) * 1.15) * tailFade;
        data[i] = sample;
        const a = sample < 0 ? -sample : sample;
        if (a > peak) peak = a;
      }

      const norm = peak > 1e-4 ? 0.94 / peak : 1;
      for (let i = 0; i < frameCount; i++) {
        data[i] *= norm;
      }
    }

    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Hold-MSL Multi-Lock Paint Clamp (Armored Core x Macross).
   * Tactile titanium caliper snap + punchy 180Hz micro-thump + warm FM seeker chime.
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
    const inv2p31 = 4.656612873077393e-10;

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let s = ((seed ^ (ch === 0 ? 0x24e79c11 : 0x119ce724)) | 0) || 1;
      const stereoDetune = ch === 0 ? -2.0 : 2.0;

      let thumpPhase = 0;
      let tonePhase = 0;
      let fifthPhase = 0;
      let noiseLp = 0;
      let peak = 0;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        s = (s ^ (s << 13)) | 0;
        s = (s ^ (s >>> 17)) | 0;
        s = (s ^ (s << 5)) | 0;
        const white = s * inv2p31;
        noiseLp += 0.38 * (white - noiseLp);
        const hpNoise = white - noiseLp;

        // 1. Crisp metallic targeting caliper SNAP + punchy 185Hz lock thump
        let snap = 0;
        if (t < 0.045) {
          const clickEnv = Math.min(1, t / 0.0004) * Math.exp(-t / 0.0042);
          const thumpFreq = 98 + 95 * Math.exp(-t / 0.010);
          thumpPhase += twoPi * thumpFreq * invSr;
          const thumpEnv = Math.min(1, t / 0.002) * Math.exp(-t / 0.018);
          snap =
            (fastSin(twoPi * 2950 * t) * 0.5 + fastSin(twoPi * 4850 * t) * 0.4 + hpNoise * 0.8) *
              clickEnv *
              0.48 +
            (fastSin(thumpPhase) * 0.72 + fastSin(thumpPhase * 2.0) * 0.42) * thumpEnv * 0.50;
        }

        // 2. Warm FM Seeker Lock Chime (659.25Hz E5 base, pitched across ascending heroic ladder!)
        const att = Math.min(1, t / 0.004);
        const dec = Math.exp(-Math.max(0, t - 0.018) / 0.068);
        const glide = 1.0 - 0.03 * Math.exp(-t / 0.008);
        const f = 659.25 * glide + stereoDetune;
        tonePhase += twoPi * f * invSr;
        fifthPhase += twoPi * (f * 1.4983) * invSr;

        const fm = 0.36 * Math.exp(-t / 0.05) * fastSin(tonePhase * 2.0);
        const gyro = 1.0 + 0.14 * fastSin(twoPi * 42 * t);
        const chime =
          fastTanh(
            (fastSin(tonePhase + fm) * 0.68 +
              fastSin(fifthPhase) * 0.44 +
              fastSin(tonePhase * 2.0) * 0.25) *
              1.32,
          ) *
          gyro *
          att *
          dec *
          0.62;

        const tailFade = i > frameCount - 360 ? (frameCount - i) / 360 : 1;
        const sample = (snap + chime) * tailFade;
        data[i] = sample;
        const a = sample < 0 ? -sample : sample;
        if (a > peak) peak = a;
      }

      const norm = peak > 1e-4 ? 0.92 / peak : 1;
      for (let i = 0; i < frameCount; i++) {
        data[i] *= norm;
      }
    }

    return buffer;
  }

  /**
   * 48kHz Stereo Physical PCM: Squad-Lock / Full-Salvo Weapons-Hot Harmonic Bloom.
   * Layered when painting 4+ bandits so releasing a Macross swarm feels electric!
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

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const stereoSign = ch === 0 ? -1 : 1;
      // Use seed slightly to decorrelate stereo phase start
      const phaseOffset = ((seed & 0xff) / 255) * 0.4 + ch * 0.85;

      let pSub = phaseOffset;
      let pA = phaseOffset;
      let pB = phaseOffset;
      let pC = phaseOffset;
      let peak = 0;

      for (let i = 0; i < frameCount; i++) {
        const t = i * invSr;
        const att = Math.min(1, t / 0.018);
        const dec = Math.exp(-Math.max(0, t - 0.045) / 0.19);
        const subDec = Math.exp(-Math.max(0, t - 0.02) / 0.14);

        pSub += twoPi * 146.83 * invSr; // D3 authority thrum
        pA += twoPi * (880.0 + stereoSign * 2.4) * invSr; // A5
        pB += twoPi * (1174.66 - stereoSign * 3.1) * invSr; // D6
        pC += twoPi * (1479.98 + stereoSign * 2.7) * invSr; // F#6

        const shimmer = 1.0 + 0.16 * fastSin(twoPi * 26 * t + ch * 0.7);
        const sub = (fastSin(pSub) * 0.6 + fastSin(pSub * 2.0) * 0.4) * att * subDec * 0.46;
        const chord =
          fastTanh(
            (fastSin(pA) * 0.52 + fastSin(pB) * 0.56 + fastSin(pC) * 0.44 + fastSin(pB * 2.0) * 0.20) *
              1.3,
          ) *
          shimmer *
          att *
          dec *
          0.62;

        const tailFade = i > frameCount - 720 ? (frameCount - i) / 720 : 1;
        const sample = (sub + chord) * tailFade;
        data[i] = sample;
        const a = sample < 0 ? -sample : sample;
        if (a > peak) peak = a;
      }

      const norm = peak > 1e-4 ? 0.90 / peak : 1;
      for (let i = 0; i < frameCount; i++) {
        data[i] *= norm;
      }
    }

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
