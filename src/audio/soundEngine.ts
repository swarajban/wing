type AudioContextConstructor = typeof AudioContext;

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: AudioContextConstructor;
}

interface ReadyAudio {
  ctx: AudioContext;
  dest: AudioNode;
  now: number;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private engineBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private reverbReturn: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private subShelf: BiquadFilterNode | null = null;
  private presenceShelf: BiquadFilterNode | null = null;
  private saturator: WaveShaperNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;

  // Pre-generated audio buffers (created once on unlock, zero runtime allocations)
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;

  // Continuous 4-layer sci-fi Ion-Drive + Gravitic Reactor engine rig
  // Layer 1: Gravitic Sub-Core (pulsating deep reactor + mobile-audible warm upper harmonic)
  private coreOsc1: OscillatorNode | null = null;
  private coreOsc2: OscillatorNode | null = null;
  private coreHarmOsc: OscillatorNode | null = null;
  private coreHarmFilter: BiquadFilterNode | null = null;
  private coreLfo: OscillatorNode | null = null;
  private coreLfoGain: GainNode | null = null;
  private coreGain: GainNode | null = null;

  // Layer 2: Twin-Ion Harmonic Turbine Howl (FM-enriched dual resonant formants)
  private ionOsc1: OscillatorNode | null = null;
  private ionOsc2: OscillatorNode | null = null;
  private ionModOsc: OscillatorNode | null = null;
  private ionModGain: GainNode | null = null;
  private ionFormantA: BiquadFilterNode | null = null;
  private ionFormantB: BiquadFilterNode | null = null;
  private ionGain: GainNode | null = null;
  private ionReverbTap: GainNode | null = null;

  // Layer 3: High-Energy Plasma Jet Wash (wide plasma exhaust + crisp boost air)
  private plasmaSource: AudioBufferSourceNode | null = null;
  private plasmaFilter: BiquadFilterNode | null = null;
  private plasmaGain: GainNode | null = null;
  private plasmaAirFilter: BiquadFilterNode | null = null;
  private plasmaAirGain: GainNode | null = null;

  // Layer 4: High-G Inertial Dampener / Quantum Shear
  private gRushSource: AudioBufferSourceNode | null = null;
  private gRushFilter: BiquadFilterNode | null = null;
  private gRushGain: GainNode | null = null;
  private gHarmOsc: OscillatorNode | null = null;
  private gHarmGain: GainNode | null = null;

  private enabled = true;
  private unlocked = false;
  private wasBoosting = false;
  private laserSide = 1;

  // Lightweight rate-limiters to keep overlapping combat audio crisp
  private lastEnemyLaserAt = 0;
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

    try {
      // iOS 17+/18+ Safari & PWAs default Web Audio to 'ambient' (muted when hardware Silent Switch is on).
      // Setting audioSession.type = 'playback' lets game SFX play even when the iPhone silent switch is enabled!
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession && nav.audioSession.type !== 'playback') {
        try {
          nav.audioSession.type = 'playback';
        } catch {
          // Ignore if browser rejects audioSession mutation
        }
      }

      if (!this.ctx) {
        const win = window as WindowWithWebkitAudio;
        const AudioCtx = window.AudioContext ?? win.webkitAudioContext;
        if (!AudioCtx) return;

        const ctx = new AudioCtx();
        this.ctx = ctx;

        // Master Bus Mastering Chain:
        // [dryBus / engineBus / reverbReturn] -> masterGain -> subShelf (+3dB @ 75Hz)
        //   -> presenceShelf (+3.5dB @ 3.2kHz) -> warm tanh saturator -> compressor -> destination
        this.masterGain = ctx.createGain();
        this.masterGain.gain.value = this.enabled ? 0.84 : 0;

        this.subShelf = ctx.createBiquadFilter();
        this.subShelf.type = 'lowshelf';
        this.subShelf.frequency.value = 75;
        this.subShelf.gain.value = 3.0;

        this.presenceShelf = ctx.createBiquadFilter();
        this.presenceShelf.type = 'highshelf';
        this.presenceShelf.frequency.value = 3200;
        this.presenceShelf.gain.value = 3.5;

        this.saturator = ctx.createWaveShaper();
        this.saturator.curve = this.createSoftClipCurve(1.42);
        this.saturator.oversample = 'none';

        this.compressor = ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -12;
        this.compressor.knee.value = 14;
        this.compressor.ratio.value = 4.5;
        this.compressor.attack.value = 0.003;
        this.compressor.release.value = 0.12;

        this.masterGain.connect(this.subShelf);
        this.subShelf.connect(this.presenceShelf);
        this.presenceShelf.connect(this.saturator);
        this.saturator.connect(this.compressor);
        this.compressor.connect(ctx.destination);

        // Dry SFX Bus & Dedicated Engine Bus (allows cinematic micro-ducking on parries & seismic blasts)
        this.dryBus = ctx.createGain();
        this.dryBus.gain.value = 1.0;
        this.dryBus.connect(this.masterGain);

        this.engineBus = ctx.createGain();
        this.engineBus.gain.value = 1.0;
        this.engineBus.connect(this.masterGain);

        // Lush Stereo Sci-Fi Space Reverb Bus (0.85s shimmering decorrelated stereo IR, HPF 260Hz, LPF 7.4kHz)
        this.reverbSend = ctx.createGain();
        this.reverbSend.gain.value = 1.0;

        const reverbHp = ctx.createBiquadFilter();
        reverbHp.type = 'highpass';
        reverbHp.frequency.value = 260;

        const reverbLp = ctx.createBiquadFilter();
        reverbLp.type = 'lowpass';
        reverbLp.frequency.value = 7400;

        this.convolver = ctx.createConvolver();
        this.convolver.normalize = true;
        this.convolver.buffer = this.createSpaceReverbImpulse(ctx, 0.85);

        this.reverbReturn = ctx.createGain();
        this.reverbReturn.gain.value = 0.27;

        this.reverbSend.connect(reverbHp);
        reverbHp.connect(this.convolver);
        this.convolver.connect(reverbLp);
        reverbLp.connect(this.reverbReturn);
        this.reverbReturn.connect(this.masterGain);

        // Pre-generate stereo pink & white noise buffers once
        this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 1.8);
        this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(ctx, 1.0);

        this.initEngineLoop();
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

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(enabled ? 0.84 : 0, now, 0.04);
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
      this.coreLfoGain?.gain.setTargetAtTime(0, now, 0.08);
      this.coreGain?.gain.setTargetAtTime(0, now, 0.12);
      this.ionGain?.gain.setTargetAtTime(0, now, 0.11);
      this.plasmaGain?.gain.setTargetAtTime(0, now, 0.1);
      this.plasmaAirGain?.gain.setTargetAtTime(0, now, 0.09);
      this.gRushGain?.gain.setTargetAtTime(0, now, 0.1);
      this.gHarmGain?.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    // Trigger explosive sci-fi afterburner ignition WHOOMPH on boost engagement
    if (boosting && !this.wasBoosting && now - this.lastBoostIgnitionAt > 0.42) {
      this.lastBoostIgnitionAt = now;
      this.playBoostIgnition();
    }
    this.wasBoosting = boosting;

    // 1. Gravitic Reactor Sub-Core: silky pulsating fifth + warm upper harmonic (no airplane sputter!)
    const coreBase = 48 + clampedSpeed * 22 + (boosting ? 18 : 0);
    const coreFifth = coreBase * 1.504; // slight detuned fifth for organic gravitic beating
    const coreLevel = 0.075 + clampedSpeed * 0.04 + (boosting ? 0.055 : 0);
    this.coreOsc1?.frequency.setTargetAtTime(coreBase, now, 0.09);
    this.coreOsc2?.frequency.setTargetAtTime(coreFifth, now, 0.09);
    this.coreHarmOsc?.frequency.setTargetAtTime(coreBase * 2.0, now, 0.09);
    this.coreHarmFilter?.frequency.setTargetAtTime(
      260 + clampedSpeed * 210 + (boosting ? 240 : 0),
      now,
      0.09,
    );
    this.coreLfo?.frequency.setTargetAtTime(
      0.45 + clampedSpeed * 0.65 + (boosting ? 0.85 : 0),
      now,
      0.14,
    );
    this.coreLfoGain?.gain.setTargetAtTime(coreLevel * 0.18, now, 0.12);
    this.coreGain?.gain.setTargetAtTime(coreLevel, now, 0.09);

    // 2. Twin-Ion Harmonic Turbine Howl: hyper-sleek X-Wing / Star Citizen quantum whine
    const ionBase = 230 + clampedSpeed * 270 + (boosting ? 210 : 0);
    const ionFifth = ionBase * 1.498;
    const ionModFreq = ionBase * 1.5;
    const ionModDepth = 16 + clampedSpeed * 42 + (boosting ? 68 : 0);
    const formantAFreq = 520 + clampedSpeed * 820 + (boosting ? 920 : 0);
    const formantBFreq = 1220 + clampedSpeed * 1380 + (boosting ? 1350 : 0);
    const ionLevel = 0.042 + clampedSpeed * 0.044 + (boosting ? 0.046 : 0);

    this.ionOsc1?.frequency.setTargetAtTime(ionBase, now, 0.075);
    this.ionOsc2?.frequency.setTargetAtTime(ionFifth, now, 0.075);
    this.ionModOsc?.frequency.setTargetAtTime(ionModFreq, now, 0.075);
    this.ionModGain?.gain.setTargetAtTime(ionModDepth, now, 0.08);
    this.ionFormantA?.frequency.setTargetAtTime(formantAFreq, now, 0.075);
    this.ionFormantB?.frequency.setTargetAtTime(formantBFreq, now, 0.075);
    this.ionGain?.gain.setTargetAtTime(ionLevel, now, 0.085);

    // 3. High-Energy Plasma Jet Wash (bright airy sci-fi thrust up to 4.5kHz on boost!)
    const plasmaFreq = boosting
      ? 2350 + clampedSpeed * 1250
      : 720 + clampedSpeed * 980;
    const plasmaLevel = boosting
      ? 0.125
      : 0.016 + clampedSpeed * 0.026;
    const plasmaAirLevel = boosting
      ? 0.068
      : 0.004 + clampedSpeed * 0.012;

    this.plasmaFilter?.frequency.setTargetAtTime(plasmaFreq, now, 0.08);
    this.plasmaGain?.gain.setTargetAtTime(plasmaLevel, now, 0.08);
    this.plasmaAirGain?.gain.setTargetAtTime(plasmaAirLevel, now, 0.07);

    // 4. High-G Inertial Dampener / Quantum Shear (4G–9G intense futuristic airframe strain)
    const gCutoff = 920 + gExcess * 1850 + highGStrain * 850;
    const gQ = 2.6 + highGStrain * 2.2;
    const gLevel = Math.min(0.11, gExcess * 0.062 + highGStrain * highGStrain * 0.032);
    const gHarmFreq = 310 + gExcess * 240 + highGStrain * 230;
    const gHarmLevel = highGStrain * 0.034 + gExcess * 0.012;

    this.gRushFilter?.frequency.setTargetAtTime(gCutoff, now, 0.065);
    this.gRushFilter?.Q.setTargetAtTime(gQ, now, 0.075);
    this.gRushGain?.gain.setTargetAtTime(gLevel, now, 0.065);
    this.gHarmOsc?.frequency.setTargetAtTime(gHarmFreq, now, 0.07);
    this.gHarmGain?.gain.setTargetAtTime(gHarmLevel, now, 0.07);
  }

  public playLaser(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    const jitter = 0.94 + Math.random() * 0.12;
    this.laserSide = -this.laserSide;
    const pan = this.laserSide * 0.2;

    // 1. Ben Burtt Star Wars FM Metallic Plasma Whip ("PCHEW!")
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const bodyPeak = ctx.createBiquadFilter();
    const whipGain = ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(4200 * jitter, now);
    carrier.frequency.exponentialRampToValueAtTime(215 * jitter, now + 0.135);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(890 * jitter, now);
    mod.frequency.exponentialRampToValueAtTime(132 * jitter, now + 0.125);

    modGain.gain.setValueAtTime(2450 * jitter, now);
    modGain.gain.exponentialRampToValueAtTime(95, now + 0.115);

    bodyPeak.type = 'peaking';
    bodyPeak.frequency.setValueAtTime(2750 * jitter, now);
    bodyPeak.frequency.exponentialRampToValueAtTime(840, now + 0.12);
    bodyPeak.Q.value = 1.8;
    bodyPeak.gain.value = 5.5;

    whipGain.gain.setValueAtTime(0.001, now);
    whipGain.gain.linearRampToValueAtTime(0.24, now + 0.004);
    whipGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.145);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(bodyPeak);
    bodyPeak.connect(whipGain);
    this.routeToMix(whipGain, 0.24, pan);

    carrier.start(now);
    mod.start(now);
    carrier.stop(now + 0.155);
    mod.stop(now + 0.155);

    // 2. Razor-crisp 5.5kHz Electric Ignition Spark + Harmonic Glint
    const glint = ctx.createOscillator();
    const glintGain = ctx.createGain();
    glint.type = 'sine';
    glint.frequency.setValueAtTime(6100 * jitter, now);
    glint.frequency.exponentialRampToValueAtTime(1650 * jitter, now + 0.022);
    glintGain.gain.setValueAtTime(0.12, now);
    glintGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.026);
    glint.connect(glintGain);
    this.routeToMix(glintGain, 0.18, pan);
    glint.start(now);
    glint.stop(now + 0.03);

    if (this.whiteNoiseBuffer) {
      const spark = ctx.createBufferSource();
      spark.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(5400 * jitter, now);
      bp.Q.value = 1.3;
      const sparkGain = ctx.createGain();
      sparkGain.gain.setValueAtTime(0.16, now);
      sparkGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.028);
      spark.connect(bp);
      bp.connect(sparkGain);
      this.routeToMix(sparkGain, 0.16, pan);
      spark.start(now, Math.random() * 0.5);
      spark.stop(now + 0.034);
    }

    // 3. Tight Chest-Punch Plasma Recoil Kick
    const kick = ctx.createOscillator();
    const kickGain = ctx.createGain();
    kick.type = 'sine';
    kick.frequency.setValueAtTime(148 * jitter, now);
    kick.frequency.exponentialRampToValueAtTime(48, now + 0.075);
    kickGain.gain.setValueAtTime(0.001, now);
    kickGain.gain.linearRampToValueAtTime(0.24, now + 0.004);
    kickGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);
    kick.connect(kickGain);
    this.routeToMix(kickGain, 0.08, pan * 0.4);
    kick.start(now);
    kick.stop(now + 0.095);
  }

  public playOverchargeLaser(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    const jitter = 0.96 + Math.random() * 0.08;
    this.laserSide = -this.laserSide;
    const pan = this.laserSide * 0.16;

    // 1. Twin Power-Fifth Hyper-Plasma FM Rail-Whips
    const freqs = [
      { cStart: 4900, cEnd: 245, mStart: 1080, mEnd: 155, mDepth: 3200, gain: 0.25 },
      { cStart: 7350, cEnd: 368, mStart: 1620, mEnd: 230, mDepth: 2200, gain: 0.15 },
    ];
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i];
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      const outG = ctx.createGain();

      car.type = 'sine';
      car.frequency.setValueAtTime(f.cStart * jitter, now);
      car.frequency.exponentialRampToValueAtTime(f.cEnd * jitter, now + 0.17);

      mod.type = 'sine';
      mod.frequency.setValueAtTime(f.mStart * jitter, now);
      mod.frequency.exponentialRampToValueAtTime(f.mEnd * jitter, now + 0.16);

      modG.gain.setValueAtTime(f.mDepth * jitter, now);
      modG.gain.exponentialRampToValueAtTime(140, now + 0.15);

      outG.gain.setValueAtTime(0.001, now);
      outG.gain.linearRampToValueAtTime(f.gain, now + 0.004);
      outG.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);

      mod.connect(modG);
      modG.connect(car.frequency);
      car.connect(outG);
      this.routeToMix(outG, 0.36, i === 0 ? pan : -pan);

      car.start(now);
      mod.start(now);
      car.stop(now + 0.2);
      mod.stop(now + 0.2);
    }

    // 2. Golden Crystalline Shimmer Choir Accent
    const shimmer = ctx.createOscillator();
    const shimmerGain = ctx.createGain();
    shimmer.type = 'triangle';
    shimmer.frequency.setValueAtTime(2349.32 * jitter, now);
    shimmer.frequency.exponentialRampToValueAtTime(1174.66 * jitter, now + 0.15);
    shimmerGain.gain.setValueAtTime(0.11, now);
    shimmerGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    shimmer.connect(shimmerGain);
    this.routeToMix(shimmerGain, 0.42, 0);
    shimmer.start(now);
    shimmer.stop(now + 0.17);

    // 3. Fierce Sizzling High-Voltage Plasma Arc
    if (this.whiteNoiseBuffer) {
      const arc = ctx.createBufferSource();
      arc.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3600, now);
      const arcGain = ctx.createGain();
      arcGain.gain.setValueAtTime(0.24, now);
      arcGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
      arc.connect(hp);
      hp.connect(arcGain);
      this.routeToMix(arcGain, 0.3, pan);
      arc.start(now, Math.random() * 0.4);
      arc.stop(now + 0.13);
    }

    // 4. Huge Railgun Sub-Punch
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(172, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.14);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.36, now + 0.005);
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    sub.connect(subGain);
    this.routeToMix(subGain, 0.15, 0);
    sub.start(now);
    sub.stop(now + 0.17);
  }

  public playEnemyLaser(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastEnemyLaserAt < 0.045) return;
    this.lastEnemyLaserAt = now;

    const jitter = 0.91 + Math.random() * 0.18;
    const pan = (Math.random() - 0.5) * 0.65;

    // Terrifying TIE-Fighter / Sith Interceptor Twin-Formant FM Scream
    const car1 = ctx.createOscillator();
    const car2 = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();

    car1.type = 'sawtooth';
    car1.frequency.setValueAtTime(1540 * jitter, now);
    car1.frequency.exponentialRampToValueAtTime(168 * jitter, now + 0.2);

    car2.type = 'triangle';
    car2.frequency.setValueAtTime(1655 * jitter, now);
    car2.frequency.exponentialRampToValueAtTime(142 * jitter, now + 0.2);

    mod.type = 'sine';
    mod.frequency.setValueAtTime(215 * jitter, now);
    mod.frequency.exponentialRampToValueAtTime(64 * jitter, now + 0.19);
    modGain.gain.setValueAtTime(560, now);
    modGain.gain.exponentialRampToValueAtTime(110, now + 0.19);

    mod.connect(modGain);
    modGain.connect(car1.frequency);

    // Parallel dual resonant formants give the iconic menacing TIE shriek
    const formA = ctx.createBiquadFilter();
    formA.type = 'bandpass';
    formA.frequency.setValueAtTime(1920 * jitter, now);
    formA.frequency.exponentialRampToValueAtTime(440, now + 0.2);
    formA.Q.value = 3.8;

    const formB = ctx.createBiquadFilter();
    formB.type = 'bandpass';
    formB.frequency.setValueAtTime(860 * jitter, now);
    formB.frequency.exponentialRampToValueAtTime(220, now + 0.2);
    formB.Q.value = 3.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.145, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);

    car1.connect(formA);
    car2.connect(formA);
    car1.connect(formB);
    car2.connect(formB);
    formA.connect(gain);
    formB.connect(gain);
    this.routeToMix(gain, 0.26, pan);

    car1.start(now);
    car2.start(now);
    mod.start(now);
    car1.stop(now + 0.22);
    car2.stop(now + 0.22);
    mod.stop(now + 0.22);

    // Sharp crimson plasma zip transient
    if (this.whiteNoiseBuffer) {
      const zip = ctx.createBufferSource();
      zip.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3600 * jitter, now);
      bp.Q.value = 2.0;
      const zGain = ctx.createGain();
      zGain.gain.setValueAtTime(0.075, now);
      zGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);
      zip.connect(bp);
      bp.connect(zGain);
      this.routeToMix(zGain, 0.2, pan);
      zip.start(now, Math.random() * 0.5);
      zip.stop(now + 0.038);
    }
  }

  public playMissileLaunch(salvoIndex = 0): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    const idx = Math.max(0, Math.min(8, salvoIndex));
    const pitchMult = 1 + idx * 0.06;
    const pan = (idx % 2 === 0 ? -1 : 1) * 0.26;

    // 1. Sleek Magnetic Pylon Release Ping + Pneumatic Air Hiss (NO 8-bit square clack!)
    const rail = ctx.createOscillator();
    const railMod = ctx.createOscillator();
    const railModG = ctx.createGain();
    const railGain = ctx.createGain();
    rail.type = 'sine';
    rail.frequency.setValueAtTime(1840 * pitchMult, now);
    rail.frequency.exponentialRampToValueAtTime(520 * pitchMult, now + 0.042);
    railMod.type = 'sine';
    railMod.frequency.value = 3120 * pitchMult;
    railModG.gain.setValueAtTime(920, now);
    railModG.gain.exponentialRampToValueAtTime(40, now + 0.038);
    railGain.gain.setValueAtTime(0.001, now);
    railGain.gain.linearRampToValueAtTime(0.18, now + 0.003);
    railGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);

    railMod.connect(railModG);
    railModG.connect(rail.frequency);
    rail.connect(railGain);
    this.routeToMix(railGain, 0.22, pan);
    rail.start(now);
    railMod.start(now);
    rail.stop(now + 0.055);
    railMod.stop(now + 0.055);

    // 2. Deep Plasma Rocket Ignition Thump
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(145 * pitchMult, now + 0.012);
    thump.frequency.exponentialRampToValueAtTime(38, now + 0.16);
    thumpGain.gain.setValueAtTime(0.001, now + 0.012);
    thumpGain.gain.linearRampToValueAtTime(0.36, now + 0.022);
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
    thump.connect(thumpGain);
    this.routeToMix(thumpGain, 0.16, pan * 0.5);
    thump.start(now + 0.012);
    thump.stop(now + 0.19);

    // 3. Futuristic Rising Plasma Motor Whistle
    const whistle = ctx.createOscillator();
    const wGain = ctx.createGain();
    whistle.type = 'triangle';
    whistle.frequency.setValueAtTime(640 * pitchMult, now + 0.015);
    whistle.frequency.exponentialRampToValueAtTime(1520 * pitchMult, now + 0.14);
    whistle.frequency.exponentialRampToValueAtTime(460 * pitchMult, now + 0.48);
    wGain.gain.setValueAtTime(0.001, now + 0.015);
    wGain.gain.linearRampToValueAtTime(0.085, now + 0.06);
    wGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.5);
    whistle.connect(wGain);
    this.routeToMix(wGain, 0.3, pan);
    whistle.start(now + 0.015);
    whistle.stop(now + 0.52);

    // 4. Blazing Stereo Plasma Thruster Whoosh + Crisp High-Energy Burn Crackle
    if (this.pinkNoiseBuffer) {
      const roar = ctx.createBufferSource();
      roar.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3200 * pitchMult, now + 0.01);
      bp.frequency.exponentialRampToValueAtTime(560 * pitchMult, now + 0.62);
      bp.Q.value = 1.05;
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now + 0.01);
      rGain.gain.linearRampToValueAtTime(0.34, now + 0.044);
      rGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.65);
      roar.connect(bp);
      bp.connect(rGain);
      this.routeToMix(rGain, 0.28, pan);
      roar.start(now + 0.01, Math.random() * 0.5);
      roar.stop(now + 0.68);
    }

    if (this.whiteNoiseBuffer) {
      const sizzle = ctx.createBufferSource();
      sizzle.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3400 * pitchMult, now + 0.014);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now + 0.014);
      sGain.gain.linearRampToValueAtTime(0.18, now + 0.036);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.42);
      sizzle.connect(hp);
      hp.connect(sGain);
      this.routeToMix(sGain, 0.24, pan);
      sizzle.start(now + 0.014, Math.random() * 0.4);
      sizzle.stop(now + 0.45);
    }
  }

  public playMissileImpact(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastMissileImpactAt < 0.032) return;
    this.lastMissileImpactAt = now;

    // Brief 24ms seismic vacuum breath before warhead detonation
    this.duckEngine(0.28, 0.03, 0.2);
    const dropAt = now + 0.024;

    if (this.whiteNoiseBuffer) {
      const suck = ctx.createBufferSource();
      suck.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1900, now);
      bp.frequency.exponentialRampToValueAtTime(380, dropAt);
      bp.Q.value = 2.2;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.001, now);
      sg.gain.linearRampToValueAtTime(0.14, dropAt - 0.003);
      sg.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.008);
      suck.connect(bp);
      bp.connect(sg);
      this.routeToMix(sg, 0.15, 0);
      suck.start(now, Math.random() * 0.4);
      suck.stop(dropAt + 0.015);
    }

    // 1. Massive Seismic Sub-Bass Drop + Mobile-Audible Second Harmonic
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(128, dropAt);
    sub.frequency.exponentialRampToValueAtTime(22, dropAt + 0.62);
    subGain.gain.setValueAtTime(0.001, dropAt);
    subGain.gain.linearRampToValueAtTime(0.54, dropAt + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.68);
    sub.connect(subGain);
    this.routeToMix(subGain, 0.22, 0);
    sub.start(dropAt);
    sub.stop(dropAt + 0.72);

    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(340, dropAt);
    punch.frequency.exponentialRampToValueAtTime(46, dropAt + 0.24);
    punchGain.gain.setValueAtTime(0.001, dropAt);
    punchGain.gain.linearRampToValueAtTime(0.32, dropAt + 0.005);
    punchGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.28);
    punch.connect(punchGain);
    this.routeToMix(punchGain, 0.24, 0);
    punch.start(dropAt);
    punch.stop(dropAt + 0.31);

    // 2. Blinding Supersonic Metallic Snap + Sizzling Shrapnel (2kHz–9kHz crisp!)
    if (this.whiteNoiseBuffer) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.whiteNoiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(4800, dropAt);
      hp.frequency.exponentialRampToValueAtTime(1600, dropAt + 0.16);
      hp.Q.value = 1.0;
      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, dropAt);
      crackGain.gain.linearRampToValueAtTime(0.42, dropAt + 0.003);
      crackGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.2);
      crack.connect(hp);
      hp.connect(crackGain);
      this.routeToMix(crackGain, 0.36, 0);
      crack.start(dropAt, Math.random() * 0.4);
      crack.stop(dropAt + 0.23);

      const shrapnel = ctx.createBufferSource();
      shrapnel.buffer = this.whiteNoiseBuffer;
      const shp = ctx.createBiquadFilter();
      shp.type = 'highpass';
      shp.frequency.value = 3400;
      const shGain = ctx.createGain();
      shGain.gain.setValueAtTime(0.001, dropAt + 0.02);
      shGain.gain.linearRampToValueAtTime(0.22, dropAt + 0.05);
      shGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.44);
      shrapnel.connect(shp);
      shp.connect(shGain);
      this.routeToMix(shGain, 0.42, 0);
      shrapnel.start(dropAt + 0.02, Math.random() * 0.4);
      shrapnel.stop(dropAt + 0.48);
    }

    // 3. Booming Stereo Shockwave Tail
    if (this.pinkNoiseBuffer) {
      const roar = ctx.createBufferSource();
      roar.buffer = this.pinkNoiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3400, dropAt);
      lp.frequency.exponentialRampToValueAtTime(180, dropAt + 0.78);
      const roarGain = ctx.createGain();
      roarGain.gain.setValueAtTime(0.001, dropAt);
      roarGain.gain.linearRampToValueAtTime(0.38, dropAt + 0.012);
      roarGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.82);
      roar.connect(lp);
      lp.connect(roarGain);
      this.routeToMix(roarGain, 0.42, 0);
      roar.start(dropAt, Math.random() * 0.5);
      roar.stop(dropAt + 0.86);
    }
  }

  public playBombDrop(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Deep Gravitic Proton Bay Release Thump
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(32, now + 0.36);
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.4, now + 0.01);
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.4);
    thump.connect(thumpGain);
    this.routeToMix(thumpGain, 0.25, 0);
    thump.start(now);
    thump.stop(now + 0.43);

    // 2. Resonant FM Plasma Warhead Arming Resonance
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modG = ctx.createGain();
    const harmGain = ctx.createGain();
    car.type = 'sine';
    car.frequency.setValueAtTime(640, now);
    car.frequency.exponentialRampToValueAtTime(145, now + 0.34);
    mod.type = 'sine';
    mod.frequency.setValueAtTime(960, now);
    mod.frequency.exponentialRampToValueAtTime(217, now + 0.34);
    modG.gain.setValueAtTime(380, now);
    modG.gain.exponentialRampToValueAtTime(45, now + 0.32);
    harmGain.gain.setValueAtTime(0.18, now);
    harmGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);

    mod.connect(modG);
    modG.connect(car.frequency);
    car.connect(harmGain);
    this.routeToMix(harmGain, 0.34, 0);
    car.start(now);
    mod.start(now);
    car.stop(now + 0.38);
    mod.stop(now + 0.38);

    // 3. Pneumatic Bay Air Release
    if (this.whiteNoiseBuffer) {
      const air = ctx.createBufferSource();
      air.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, now);
      bp.frequency.exponentialRampToValueAtTime(1200, now + 0.16);
      bp.Q.value = 1.6;
      const aGain = ctx.createGain();
      aGain.gain.setValueAtTime(0.14, now);
      aGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
      air.connect(bp);
      bp.connect(aGain);
      this.routeToMix(aGain, 0.24, 0);
      air.start(now, Math.random() * 0.4);
      air.stop(now + 0.2);
    }
  }

  public playLockBeep(locked: boolean, progress = 0.5): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (!locked) {
      // Sleek Modern Sci-Fi Glass-Cockpit Sonar Ping (zero harsh sawtooth/square buzz!)
      const p = Math.max(0, Math.min(1, progress));
      const baseFreq = 680 + p * 860;

      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const overMix = ctx.createGain();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.04, now + 0.032);

      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(baseFreq * 2.0, now);
      overMix.gain.value = 0.24 + p * 0.16;

      const peak = 0.1 + p * 0.055;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.068);

      osc.connect(gain);
      overtone.connect(overMix);
      overMix.connect(gain);
      this.routeToMix(gain, 0.22, 0);

      osc.start(now);
      overtone.start(now);
      osc.stop(now + 0.075);
      overtone.stop(now + 0.075);
      return;
    }

    // LOCK ACQUIRED! Crisp holographic lock-clamp + radiant dual-pulse D6/A6 glass chord
    const clamp = ctx.createOscillator();
    const clampGain = ctx.createGain();
    clamp.type = 'sine';
    clamp.frequency.setValueAtTime(240, now);
    clamp.frequency.exponentialRampToValueAtTime(86, now + 0.042);
    clampGain.gain.setValueAtTime(0.22, now);
    clampGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);
    clamp.connect(clampGain);
    this.routeToMix(clampGain, 0.12, 0);
    clamp.start(now);
    clamp.stop(now + 0.055);

    if (this.whiteNoiseBuffer) {
      const click = ctx.createBufferSource();
      click.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 4600;
      bp.Q.value = 2.0;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.14, now);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.022);
      click.connect(bp);
      bp.connect(cGain);
      this.routeToMix(cGain, 0.18, 0);
      click.start(now, Math.random() * 0.4);
      click.stop(now + 0.028);
    }

    const pulses: Array<[number, number, number]> = [
      [0.012, 0.095, 0.14],
      [0.105, 0.21, 0.165],
    ];
    for (const [offset, dur, peak] of pulses) {
      const start = now + offset;
      const notes: Array<[number, number, number]> = [
        [1174.66, peak, -0.18], // D6
        [1760.0, peak * 0.85, 0.18], // A6
        [2349.32, peak * 0.42, 0], // D7 crystalline sparkle
      ];
      for (const [freq, nPeak, pan] of notes) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(nPeak, start + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0008, start + dur);
        osc.connect(g);
        this.routeToMix(g, 0.28, pan);
        osc.start(start);
        osc.stop(start + dur + 0.015);
      }
    }
  }

  public playExplosion(scale = 1): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastExplosionAt < 0.045) return;
    this.lastExplosionAt = now;

    const s = Math.max(0.45, Math.min(2.6, scale));
    const dur = 0.62 + s * 0.42;
    const isMassive = s >= 1.15;
    const dropAt = isMassive ? now + 0.028 : now;

    // Jango Fett Seismic Charge / Dune brief 28ms vacuum breath on big blasts!
    if (isMassive) {
      this.duckEngine(0.18, 0.042, 0.28);
      if (this.whiteNoiseBuffer) {
        const vac = ctx.createBufferSource();
        vac.buffer = this.whiteNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2400, now);
        bp.frequency.exponentialRampToValueAtTime(340, dropAt);
        bp.Q.value = 2.4;
        const vg = ctx.createGain();
        vg.gain.setValueAtTime(0.001, now);
        vg.gain.linearRampToValueAtTime(0.16, dropAt - 0.003);
        vg.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.008);
        vac.connect(bp);
        bp.connect(vg);
        this.routeToMix(vg, 0.2, 0);
        vac.start(now, Math.random() * 0.4);
        vac.stop(dropAt + 0.015);
      }
    }

    // 1. Massive Sub-Bass Seismic Boom (115Hz -> 22Hz)
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, dropAt);
    sub.frequency.exponentialRampToValueAtTime(22, dropAt + dur * 0.74);
    subGain.gain.setValueAtTime(0.001, dropAt);
    subGain.gain.linearRampToValueAtTime(Math.min(0.56, 0.34 * s), dropAt + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + dur * 0.88);
    sub.connect(subGain);
    this.routeToMix(subGain, 0.24, 0);
    sub.start(dropAt);
    sub.stop(dropAt + dur * 0.92);

    // 2. Seismic Charge Metallic Bass-Twang (unmistakable Hollywood sci-fi hull detonation!)
    if (s >= 1.0) {
      const twang = ctx.createOscillator();
      const twangMod = ctx.createOscillator();
      const twangModG = ctx.createGain();
      const twangGain = ctx.createGain();
      twang.type = 'sine';
      twang.frequency.setValueAtTime(118, dropAt);
      twang.frequency.exponentialRampToValueAtTime(42, dropAt + Math.min(0.85, dur * 0.65));
      twangMod.type = 'sine';
      twangMod.frequency.setValueAtTime(295, dropAt);
      twangMod.frequency.exponentialRampToValueAtTime(76, dropAt + Math.min(0.75, dur * 0.6));
      twangModG.gain.setValueAtTime(240 * Math.min(1.6, s), dropAt);
      twangModG.gain.exponentialRampToValueAtTime(24, dropAt + Math.min(0.7, dur * 0.55));
      twangGain.gain.setValueAtTime(0.001, dropAt);
      twangGain.gain.linearRampToValueAtTime(Math.min(0.24, 0.14 * s), dropAt + 0.012);
      twangGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + Math.min(0.88, dur * 0.72));

      twangMod.connect(twangModG);
      twangModG.connect(twang.frequency);
      twang.connect(twangGain);
      this.routeToMix(twangGain, 0.44, 0);
      twang.start(dropAt);
      twangMod.start(dropAt);
      twang.stop(dropAt + Math.min(0.92, dur * 0.76));
      twangMod.stop(dropAt + Math.min(0.92, dur * 0.76));
    }

    // 3. Punchy Mid-Body Detonation Impact
    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(275, dropAt);
    punch.frequency.exponentialRampToValueAtTime(42, dropAt + 0.22 * Math.min(1.5, s));
    punchGain.gain.setValueAtTime(Math.min(0.3, 0.19 * s), dropAt);
    punchGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + 0.25 * Math.min(1.5, s));
    punch.connect(punchGain);
    this.routeToMix(punchGain, 0.28, 0);
    punch.start(dropAt);
    punch.stop(dropAt + 0.28 * Math.min(1.5, s));

    // 4. Rolling Stereo Shockwave Roar (wide brightness — NOT muffled!)
    if (this.pinkNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.pinkNoiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3600, dropAt);
      lp.frequency.exponentialRampToValueAtTime(165, dropAt + dur);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, dropAt);
      nGain.gain.linearRampToValueAtTime(Math.min(0.42, 0.27 * s), dropAt + 0.012);
      nGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + dur);
      noise.connect(lp);
      lp.connect(nGain);
      this.routeToMix(nGain, 0.44, 0);
      noise.start(dropAt, Math.random() * 0.4);
      noise.stop(dropAt + dur + 0.05);
    }

    // 5. Blinding Crisp Metallic Shrapnel & Plasma Crackle (2.2kHz–9kHz)
    if (this.whiteNoiseBuffer) {
      const crackle = ctx.createBufferSource();
      crackle.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(5200, dropAt);
      bp.frequency.exponentialRampToValueAtTime(2200, dropAt + Math.min(0.55, dur * 0.55));
      bp.Q.value = 0.9;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.001, dropAt);
      cGain.gain.linearRampToValueAtTime(Math.min(0.32, 0.21 * s), dropAt + 0.005);
      cGain.gain.exponentialRampToValueAtTime(0.0008, dropAt + Math.min(0.58, dur * 0.58));
      crackle.connect(bp);
      bp.connect(cGain);
      this.routeToMix(cGain, 0.46, 0);
      crackle.start(dropAt, Math.random() * 0.4);
      crackle.stop(dropAt + Math.min(0.62, dur * 0.62));
    }
  }

  public playShieldHit(broken: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Sparkling FM Crystalline Energy-Shield Absorption Ripple (1.4kHz–5.2kHz!)
    const partials: Array<[number, number, number]> = [
      [1480, 0.13, -0.35],
      [2217.46, 0.11, 0.35],
      [3135.96, 0.085, 0],
    ];
    for (const [freq, peak, pan] of partials) {
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modG = ctx.createGain();
      const g = ctx.createGain();

      car.type = 'sine';
      car.frequency.setValueAtTime(freq * 1.15, now);
      car.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.17);

      mod.type = 'sine';
      mod.frequency.value = freq * 0.42;
      modG.gain.setValueAtTime(720, now);
      modG.gain.exponentialRampToValueAtTime(30, now + 0.15);

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);

      mod.connect(modG);
      modG.connect(car.frequency);
      car.connect(g);
      this.routeToMix(g, 0.38, pan);

      car.start(now);
      mod.start(now);
      car.stop(now + 0.21);
      mod.stop(now + 0.21);
    }

    // 2. Crisp Electric Plasma Deflection Spark
    if (this.whiteNoiseBuffer) {
      const spark = ctx.createBufferSource();
      spark.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(4800, now);
      bp.frequency.exponentialRampToValueAtTime(1600, now + 0.14);
      bp.Q.value = 1.6;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.22, now);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
      spark.connect(bp);
      bp.connect(sGain);
      this.routeToMix(sGain, 0.32, 0);
      spark.start(now, Math.random() * 0.4);
      spark.stop(now + 0.18);
    }

    // 3. Tight Plasma Barrier Absorption Thump
    const thump = ctx.createOscillator();
    const tGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(190, now);
    thump.frequency.exponentialRampToValueAtTime(58, now + 0.11);
    tGain.gain.setValueAtTime(0.22, now);
    tGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.13);
    thump.connect(tGain);
    this.routeToMix(tGain, 0.16, 0);
    thump.start(now);
    thump.stop(now + 0.14);

    if (broken) {
      // GLASS-SHATTERING PLASMA SHIELD COLLAPSE!
      this.duckEngine(0.25, 0.04, 0.26);

      // Cascading crystalline energy shards shattering across stereo field
      const shards: Array<[number, number, number]> = [
        [0.0, 4434.92, -0.6],
        [0.025, 3520.0, 0.55],
        [0.052, 2793.83, -0.45],
        [0.082, 2093.0, 0.4],
        [0.115, 1567.98, 0],
      ];
      for (const [offset, freq, pan] of shards) {
        const start = now + offset;
        const shard = ctx.createOscillator();
        const sMod = ctx.createOscillator();
        const sModG = ctx.createGain();
        const sGain = ctx.createGain();
        shard.type = 'sine';
        shard.frequency.setValueAtTime(freq, start);
        shard.frequency.exponentialRampToValueAtTime(freq * 0.78, start + 0.16);
        sMod.type = 'sine';
        sMod.frequency.value = freq * 1.414;
        sModG.gain.setValueAtTime(freq * 0.45, start);
        sModG.gain.exponentialRampToValueAtTime(20, start + 0.12);
        sGain.gain.setValueAtTime(0.001, start);
        sGain.gain.linearRampToValueAtTime(0.14, start + 0.003);
        sGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.19);

        sMod.connect(sModG);
        sModG.connect(shard.frequency);
        shard.connect(sGain);
        this.routeToMix(sGain, 0.48, pan);
        shard.start(start);
        sMod.start(start);
        shard.stop(start + 0.21);
        sMod.stop(start + 0.21);
      }

      // Thunderous Electric Arc Discharge Crack
      if (this.whiteNoiseBuffer) {
        const arc = ctx.createBufferSource();
        arc.buffer = this.whiteNoiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(2400, now);
        const aGain = ctx.createGain();
        aGain.gain.setValueAtTime(0.32, now);
        aGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);
        arc.connect(hp);
        hp.connect(aGain);
        this.routeToMix(aGain, 0.42, 0);
        arc.start(now, Math.random() * 0.3);
        arc.stop(now + 0.38);
      }

      // Deep Shield Generator Power-Down Collapse Sweep
      const drop = ctx.createOscillator();
      const dropLp = ctx.createBiquadFilter();
      const dropGain = ctx.createGain();
      drop.type = 'triangle';
      drop.frequency.setValueAtTime(640, now);
      drop.frequency.exponentialRampToValueAtTime(52, now + 0.52);
      dropLp.type = 'lowpass';
      dropLp.frequency.setValueAtTime(2400, now);
      dropLp.frequency.exponentialRampToValueAtTime(220, now + 0.52);
      dropGain.gain.setValueAtTime(0.28, now);
      dropGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.55);
      drop.connect(dropLp);
      dropLp.connect(dropGain);
      this.routeToMix(dropGain, 0.34, 0);
      drop.start(now);
      drop.stop(now + 0.58);

      // Sleek Futuristic Shield-Offline Cockpit Double-Alert (pure glass-cockpit harmonic, zero square wave!)
      for (let i = 0; i < 3; i++) {
        const start = now + 0.1 + i * 0.135;
        const tone = ctx.createOscillator();
        const harm = ctx.createOscillator();
        const harmMix = ctx.createGain();
        const g = ctx.createGain();
        tone.type = 'sine';
        tone.frequency.setValueAtTime(987.77, start);
        tone.frequency.exponentialRampToValueAtTime(659.25, start + 0.085);
        harm.type = 'triangle';
        harm.frequency.setValueAtTime(1479.98, start);
        harm.frequency.exponentialRampToValueAtTime(987.77, start + 0.085);
        harmMix.gain.value = 0.32;
        g.gain.setValueAtTime(0.001, start);
        g.gain.linearRampToValueAtTime(0.11, start + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0008, start + 0.095);
        tone.connect(g);
        harm.connect(harmMix);
        harmMix.connect(g);
        this.routeToMix(g, 0.24, 0);
        tone.start(start);
        harm.start(start);
        tone.stop(start + 0.105);
        harm.stop(start + 0.105);
      }
    }
  }

  public playHullHit(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Heavy Titanium Hull Impact Thud
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(152, now);
    thud.frequency.exponentialRampToValueAtTime(30, now + 0.24);
    thudGain.gain.setValueAtTime(0.38, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.27);
    thud.connect(thudGain);
    this.routeToMix(thudGain, 0.2, 0);
    thud.start(now);
    thud.stop(now + 0.29);

    // 2. Metallic Armor Clang (Inharmonic FM partials)
    const clangs = [415, 702, 1185];
    for (let i = 0; i < clangs.length; i++) {
      const f = clangs[i];
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.84, now + 0.15);
      g.gain.setValueAtTime(0.13 - i * 0.025, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.17);
      osc.connect(g);
      this.routeToMix(g, 0.28, (i - 1) * 0.3);
      osc.start(now);
      osc.stop(now + 0.19);
    }

    // 3. Crisp Tearing Hull Sparks
    if (this.whiteNoiseBuffer) {
      const crunch = ctx.createBufferSource();
      crunch.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2800, now);
      bp.frequency.exponentialRampToValueAtTime(920, now + 0.16);
      bp.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.26, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
      crunch.connect(bp);
      bp.connect(g);
      this.routeToMix(g, 0.28, 0);
      crunch.start(now, Math.random() * 0.4);
      crunch.stop(now + 0.2);
    }

    // 4. Urgent Sleek Cockpit Structural-Stress Pulse
    const alert = ctx.createOscillator();
    const alertGain = ctx.createGain();
    alert.type = 'triangle';
    alert.frequency.setValueAtTime(460, now + 0.018);
    alert.frequency.exponentialRampToValueAtTime(295, now + 0.16);
    alertGain.gain.setValueAtTime(0.11, now + 0.018);
    alertGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
    alert.connect(alertGain);
    this.routeToMix(alertGain, 0.22, 0);
    alert.start(now + 0.018);
    alert.stop(now + 0.2);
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

    // SUCCESSFUL ACTIVE VENT! Crisp Magnetic Cryo-Latch + Pressurized Nitrogen Blast + Electric-Cyan Surge
    const latch1 = ctx.createOscillator();
    const l1Gain = ctx.createGain();
    latch1.type = 'sine';
    latch1.frequency.setValueAtTime(620, now);
    latch1.frequency.exponentialRampToValueAtTime(140, now + 0.042);
    l1Gain.gain.setValueAtTime(0.28, now);
    l1Gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);
    latch1.connect(l1Gain);
    this.routeToMix(l1Gain, 0.16, 0);
    latch1.start(now);
    latch1.stop(now + 0.055);

    const latch2 = ctx.createOscillator();
    const l2Gain = ctx.createGain();
    latch2.type = 'triangle';
    latch2.frequency.setValueAtTime(1480, now + 0.045);
    latch2.frequency.exponentialRampToValueAtTime(480, now + 0.095);
    l2Gain.gain.setValueAtTime(0.18, now + 0.045);
    l2Gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.105);
    latch2.connect(l2Gain);
    this.routeToMix(l2Gain, 0.22, 0);
    latch2.start(now + 0.045);
    latch2.stop(now + 0.115);

    // High-pressure cryo-nitrogen vent hiss (crisp 2.4kHz -> 7.6kHz!)
    if (this.whiteNoiseBuffer) {
      const vent = ctx.createBufferSource();
      vent.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(7200, now + 0.16);
      bp.Q.value = 1.8;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.24, now);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.2);
      vent.connect(bp);
      bp.connect(nGain);
      this.routeToMix(nGain, 0.34, 0);
      vent.start(now, Math.random() * 0.3);
      vent.stop(now + 0.23);
    }

    // Ascending Electric-Cyan Capacitor Power-Surge
    const surgeStart = now + 0.05;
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
    if (!ready) return;
    const { ctx, now } = ready;

    // Ascending pentatonic crystalline avionics chimes (D5, E5, F#5, A5, B5, D6)
    const scale = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
    const idx = Math.max(0, count - 1);
    const baseFreq = scale[idx % scale.length] * Math.pow(2, Math.floor(idx / scale.length));
    const pan = ((idx % 6) / 5 - 0.5) * 0.7;

    const osc = ctx.createOscillator();
    const over = ctx.createOscillator();
    const overMix = ctx.createGain();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.96, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.014);

    over.type = 'sine';
    over.frequency.setValueAtTime(baseFreq * 2.0, now);
    overMix.gain.value = 0.28;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);

    osc.connect(gain);
    over.connect(overMix);
    overMix.connect(gain);
    this.routeToMix(gain, 0.34, pan);

    osc.start(now);
    over.start(now);
    osc.stop(now + 0.21);
    over.stop(now + 0.21);

    // Radiant crystalline chord bloom at full 6-lock
    if (count >= 6) {
      const chord: Array<[number, number]> = [
        [1760.0, -0.35],
        [2349.32, 0.35],
        [2959.96, 0],
      ];
      for (const [f, cPan] of chord) {
        const sp = ctx.createOscillator();
        const sg = ctx.createGain();
        sp.type = 'sine';
        sp.frequency.setValueAtTime(f, now + 0.035);
        sg.gain.setValueAtTime(0.001, now + 0.035);
        sg.gain.linearRampToValueAtTime(0.1, now + 0.045);
        sg.gain.exponentialRampToValueAtTime(0.0008, now + 0.32);
        sp.connect(sg);
        this.routeToMix(sg, 0.46, cPan);
        sp.start(now + 0.035);
        sp.stop(now + 0.35);
      }
    }
  }

  public playPerfectDeflect(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // Electrifying Lightsaber / Energy-Shield Plasma Ricochet + Metallic Bell Ring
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

    // Blazing FM Plasma Ricochet Whip
    const whip = ctx.createOscillator();
    const whipMod = ctx.createOscillator();
    const whipModG = ctx.createGain();
    const whipGain = ctx.createGain();
    whip.type = 'sine';
    whip.frequency.setValueAtTime(1080, now);
    whip.frequency.exponentialRampToValueAtTime(4200, now + 0.095);
    whip.frequency.exponentialRampToValueAtTime(1480, now + 0.28);
    whipMod.type = 'sine';
    whipMod.frequency.setValueAtTime(540, now);
    whipMod.frequency.exponentialRampToValueAtTime(1650, now + 0.11);
    whipModG.gain.setValueAtTime(1500, now);
    whipModG.gain.exponentialRampToValueAtTime(140, now + 0.27);
    whipGain.gain.setValueAtTime(0.001, now);
    whipGain.gain.linearRampToValueAtTime(0.2, now + 0.01);
    whipGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);

    whipMod.connect(whipModG);
    whipModG.connect(whip.frequency);
    whip.connect(whipGain);
    this.routeToMix(whipGain, 0.4, 0);
    whip.start(now);
    whipMod.start(now);
    whip.stop(now + 0.33);
    whipMod.stop(now + 0.33);

    // Sizzling Electric Plasma Deflection Spark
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

      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(132, now);
      sub.frequency.exponentialRampToValueAtTime(28, now + 0.78);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.48, now + 0.025);
      subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.88);
      sub.connect(subGain);
      this.routeToMix(subGain, 0.3, 0);
      sub.start(now);
      sub.stop(now + 0.92);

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

    // 1. High-Voltage FM Electromagnetic Rail-Crack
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
    railGain.gain.linearRampToValueAtTime(0.32, now + 0.005);
    railGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);

    railMod.connect(railModG);
    railModG.connect(rail.frequency);
    rail.connect(railGain);
    this.routeToMix(railGain, 0.4, 0);
    rail.start(now);
    railMod.start(now);
    rail.stop(now + 0.33);
    railMod.stop(now + 0.33);

    // 2. Massive Seismic EMP Sub-Discharge
    const thump = ctx.createOscillator();
    const tGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(165, now);
    thump.frequency.exponentialRampToValueAtTime(28, now + 0.32);
    tGain.gain.setValueAtTime(0.42, now);
    tGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);
    thump.connect(tGain);
    this.routeToMix(tGain, 0.24, 0);
    thump.start(now);
    thump.stop(now + 0.39);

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

    // 1. Heavy Magnetic Hull Clamp Clank
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(220, now);
    thud.frequency.exponentialRampToValueAtTime(64, now + 0.085);
    thudGain.gain.setValueAtTime(0.3, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.095);
    thud.connect(thudGain);
    this.routeToMix(thudGain, 0.2, 0);
    thud.start(now);
    thud.stop(now + 0.11);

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
      nGain.gain.linearRampToValueAtTime(0.26, now + 0.09);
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

    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(155, now);
    sub.frequency.exponentialRampToValueAtTime(245, now + 0.14);
    sub.frequency.exponentialRampToValueAtTime(74, now + 0.46);
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.15, now + 0.07);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.48);
    sub.connect(sGain);
    this.routeToMix(sGain, 0.24, 0);
    sub.start(now);
    sub.stop(now + 0.5);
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
      // Sleek Futuristic Cockpit RWR Radar-Track Ping (pure bright harmonic sine+triangle, zero square wave!)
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

  public playMissileFlyby(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    if (now - this.lastMissileFlybyAt < 0.08) return;
    this.lastMissileFlybyAt = now;

    const dir = Math.random() < 0.5 ? -1 : 1;
    const panner = this.createPanner(ctx);
    if (panner) {
      panner.pan.setValueAtTime(dir * 0.85, now);
      panner.pan.linearRampToValueAtTime(-dir * 0.85, now + 0.36);
      this.routeToMix(panner, 0.3, 0);
    }
    const target: AudioNode = panner ?? this.dryBus ?? ready.dest;

    // 1. Supersonic Air-Shearing Doppler Swoosh (4200Hz -> 300Hz)
    if (this.whiteNoiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.6;
      bp.frequency.setValueAtTime(4200, now);
      bp.frequency.exponentialRampToValueAtTime(300, now + 0.36);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.36, now + 0.04);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.37);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(target);
      noise.start(now, Math.random() * 0.3);
      noise.stop(now + 0.4);
    }

    // 2. Fierce FM Plasma-Rocket Doppler Scream (2150Hz -> 230Hz)
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modG = ctx.createGain();
    const shriekGain = ctx.createGain();

    car.type = 'sine';
    car.frequency.setValueAtTime(2150, now);
    car.frequency.exponentialRampToValueAtTime(230, now + 0.34);
    mod.type = 'sine';
    mod.frequency.setValueAtTime(620, now);
    mod.frequency.exponentialRampToValueAtTime(92, now + 0.34);
    modG.gain.setValueAtTime(1150, now);
    modG.gain.exponentialRampToValueAtTime(120, now + 0.34);

    shriekGain.gain.setValueAtTime(0.001, now);
    shriekGain.gain.linearRampToValueAtTime(0.22, now + 0.032);
    shriekGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);

    mod.connect(modG);
    modG.connect(car.frequency);
    car.connect(shriekGain);
    shriekGain.connect(target);
    car.start(now);
    mod.start(now);
    car.stop(now + 0.39);
    mod.stop(now + 0.39);

    // 3. Canopy Pressure Shockwave Sub-Thump
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(96, now + 0.01);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    subGain.gain.setValueAtTime(0.001, now + 0.01);
    subGain.gain.linearRampToValueAtTime(0.36, now + 0.025);
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.2);
    sub.connect(subGain);
    this.routeToMix(subGain, 0.18, 0);
    sub.start(now + 0.01);
    sub.stop(now + 0.22);
  }

  public playFlarePop(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 3 rapid staggered (0ms, 52ms, 104ms) stereo countermeasure dispenser pops
    const shots: Array<[number, number]> = [
      [0, -0.4],
      [0.052, 0.0],
      [0.104, 0.4],
    ];
    for (let i = 0; i < shots.length; i++) {
      const [offset, pan] = shots[i];
      const start = now + offset;
      const pitch = 1 + i * 0.08;

      // Pneumatic cartridge ejector punch
      const pop = ctx.createOscillator();
      const popGain = ctx.createGain();
      pop.type = 'sine';
      pop.frequency.setValueAtTime(380 * pitch, start);
      pop.frequency.exponentialRampToValueAtTime(86 * pitch, start + 0.044);
      popGain.gain.setValueAtTime(0.001, start);
      popGain.gain.linearRampToValueAtTime(0.26, start + 0.003);
      popGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.052);
      pop.connect(popGain);
      this.routeToMix(popGain, 0.16, pan);
      pop.start(start);
      pop.stop(start + 0.06);

      // Crisp metallic FM breech snap (no square wave!)
      const snap = ctx.createOscillator();
      const sMod = ctx.createOscillator();
      const sModG = ctx.createGain();
      const snapGain = ctx.createGain();
      snap.type = 'sine';
      snap.frequency.setValueAtTime(2200 * pitch, start);
      snap.frequency.exponentialRampToValueAtTime(680 * pitch, start + 0.022);
      sMod.type = 'sine';
      sMod.frequency.value = 3400 * pitch;
      sModG.gain.value = 1100;
      snapGain.gain.setValueAtTime(0.001, start);
      snapGain.gain.linearRampToValueAtTime(0.14, start + 0.002);
      snapGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.028);
      sMod.connect(sModG);
      sModG.connect(snap.frequency);
      snap.connect(snapGain);
      this.routeToMix(snapGain, 0.22, pan);
      snap.start(start);
      sMod.start(start);
      snap.stop(start + 0.034);
      sMod.stop(start + 0.034);

      // Pyro ejection puff
      if (this.whiteNoiseBuffer) {
        const puff = ctx.createBufferSource();
        puff.buffer = this.whiteNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 3400 * pitch;
        bp.Q.value = 1.4;
        const puffGain = ctx.createGain();
        puffGain.gain.setValueAtTime(0.001, start);
        puffGain.gain.linearRampToValueAtTime(0.18, start + 0.003);
        puffGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.048);
        puff.connect(bp);
        bp.connect(puffGain);
        this.routeToMix(puffGain, 0.22, pan);
        puff.start(start, Math.random() * 0.4);
        puff.stop(start + 0.055);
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
      sGain.gain.linearRampToValueAtTime(0.22, now + 0.042);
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
   * 35ms vacuum-duck breath -> Massive Metallic-Crystalline Parry Clang + Seismic Boom
   * -> Ascending Blazing Hyper-Plasma Overcharge Roar!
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

    // Step 2 (hitAt): Seismic Sub-Bass Shockwave Drop (126Hz -> 28Hz) + Chest Punch Harmonic
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(126, hitAt);
    sub.frequency.exponentialRampToValueAtTime(28, hitAt + 0.68);
    subGain.gain.setValueAtTime(0.001, hitAt);
    subGain.gain.linearRampToValueAtTime(0.58, hitAt + 0.006);
    subGain.gain.exponentialRampToValueAtTime(0.0008, hitAt + 0.74);
    sub.connect(subGain);
    this.routeToMix(subGain, 0.28, 0);
    sub.start(hitAt);
    sub.stop(hitAt + 0.78);

    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(256, hitAt);
    punch.frequency.exponentialRampToValueAtTime(56, hitAt + 0.24);
    punchGain.gain.setValueAtTime(0.32, hitAt);
    punchGain.gain.exponentialRampToValueAtTime(0.0008, hitAt + 0.28);
    punch.connect(punchGain);
    this.routeToMix(punchGain, 0.3, 0);
    punch.start(hitAt);
    punch.stop(hitAt + 0.3);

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

    // Step 3 (hitAt + 0.045s): Ascending Blazing Hyper-Plasma Overcharge Roar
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
   * Good Evade: Snappy magnesium flare crackle + fierce Doppler supersonic missile flyby scream
   * + bright cyan harmonic confirmation chime (A5 -> E6 -> A6)!
   */
  public playGoodEvade(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Snappy Magnesium Flare Burst
    const pop = ctx.createOscillator();
    const popGain = ctx.createGain();
    pop.type = 'sine';
    pop.frequency.setValueAtTime(420, now);
    pop.frequency.exponentialRampToValueAtTime(92, now + 0.048);
    popGain.gain.setValueAtTime(0.26, now);
    popGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);
    pop.connect(popGain);
    this.routeToMix(popGain, 0.2, 0);
    pop.start(now);
    pop.stop(now + 0.062);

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

    // 2. Fierce Stereo Doppler Supersonic Missile Flyby Scream (1850Hz -> 310Hz)
    const dir = Math.random() < 0.5 ? -1 : 1;
    const panner = this.createPanner(ctx);
    if (panner) {
      panner.pan.setValueAtTime(dir * 0.75, now + 0.015);
      panner.pan.linearRampToValueAtTime(-dir * 0.75, now + 0.32);
      this.routeToMix(panner, 0.34, 0);
    }
    const flyTarget: AudioNode = panner ?? this.dryBus ?? ready.dest;

    const shriek = ctx.createOscillator();
    const sMod = ctx.createOscillator();
    const sModG = ctx.createGain();
    const sGain = ctx.createGain();
    shriek.type = 'sine';
    shriek.frequency.setValueAtTime(1850, now + 0.015);
    shriek.frequency.exponentialRampToValueAtTime(310, now + 0.3);
    sMod.type = 'sine';
    sMod.frequency.setValueAtTime(540, now + 0.015);
    sMod.frequency.exponentialRampToValueAtTime(98, now + 0.3);
    sModG.gain.setValueAtTime(860, now + 0.015);
    sModG.gain.exponentialRampToValueAtTime(90, now + 0.3);
    sGain.gain.setValueAtTime(0.001, now + 0.015);
    sGain.gain.linearRampToValueAtTime(0.18, now + 0.045);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.32);

    sMod.connect(sModG);
    sModG.connect(shriek.frequency);
    shriek.connect(sGain);
    sGain.connect(flyTarget);
    shriek.start(now + 0.015);
    sMod.start(now + 0.015);
    shriek.stop(now + 0.35);
    sMod.stop(now + 0.35);

    if (this.pinkNoiseBuffer) {
      const swoosh = ctx.createBufferSource();
      swoosh.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, now + 0.015);
      bp.frequency.exponentialRampToValueAtTime(380, now + 0.31);
      bp.Q.value = 1.7;
      const swGain = ctx.createGain();
      swGain.gain.setValueAtTime(0.001, now + 0.015);
      swGain.gain.linearRampToValueAtTime(0.28, now + 0.05);
      swGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.33);
      swoosh.connect(bp);
      bp.connect(swGain);
      swGain.connect(flyTarget);
      swoosh.start(now + 0.015, Math.random() * 0.4);
      swoosh.stop(now + 0.36);
    }

    // 3. Sleek Bright Cyan Harmonic Confirmation Chime (A5 -> E6 -> A6)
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
   * Automatic sci-fi afterburner ignition WHOOMPH fired on boost engagement.
   */
  private playBoostIgnition(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, now } = ready;

    // 1. Deep Ion-Afterburner Sub-Thump
    const thump = ctx.createOscillator();
    const tGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(118, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.26);
    tGain.gain.setValueAtTime(0.001, now);
    tGain.gain.linearRampToValueAtTime(0.32, now + 0.014);
    tGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.3);
    thump.connect(tGain);
    this.routeToMix(tGain, 0.2, 0);
    thump.start(now);
    thump.stop(now + 0.33);

    // 2. Blazing Plasma Ignition Whoosh (sweeps bright up to 4.8kHz!)
    if (this.pinkNoiseBuffer) {
      const whoosh = ctx.createBufferSource();
      whoosh.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(620, now);
      bp.frequency.exponentialRampToValueAtTime(4600, now + 0.14);
      bp.frequency.exponentialRampToValueAtTime(1600, now + 0.42);
      bp.Q.value = 1.1;
      const wGain = ctx.createGain();
      wGain.gain.setValueAtTime(0.001, now);
      wGain.gain.linearRampToValueAtTime(0.28, now + 0.045);
      wGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.44);
      whoosh.connect(bp);
      bp.connect(wGain);
      this.routeToMix(wGain, 0.32, 0);
      whoosh.start(now, Math.random() * 0.4);
      whoosh.stop(now + 0.48);
    }

    // 3. Rising Crystalline Ion-Turbine Spool Surge
    const spool = ctx.createOscillator();
    const sGain = ctx.createGain();
    spool.type = 'sine';
    spool.frequency.setValueAtTime(280, now);
    spool.frequency.exponentialRampToValueAtTime(980, now + 0.24);
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.11, now + 0.06);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.32);
    spool.connect(sGain);
    this.routeToMix(sGain, 0.36, 0);
    spool.start(now);
    spool.stop(now + 0.35);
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

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < frameCount; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.996 * b0 + white * 0.032;
        b1 = 0.982 * b1 + white * 0.036;
        b2 = 0.945 * b2 + white * 0.052;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.42) * 0.85));
      }
    }
    return buffer;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < frameCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return buffer;
  }

  private createSpaceReverbImpulse(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, frameCount, sampleRate);

    // Bright, wide stereo sci-fi space impulse with crisp cockpit early reflections + silky diffuse tail
    const earlyTaps: Array<[number, number, number]> = [
      [0.009, 0.34, -0.28],
      [0.019, -0.26, 0.31],
      [0.031, 0.22, 0.19],
      [0.044, -0.17, -0.21],
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lpState = 0;
      for (let i = 0; i < frameCount; i++) {
        const t = i / frameCount;
        const env = Math.pow(1 - t, 2.3);
        const white = Math.random() * 2 - 1;
        // Start super bright & sparkling (~7.5kHz) and gently warm over the tail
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

  private initEngineLoop(): void {
    if (
      !this.ctx ||
      !this.engineBus ||
      !this.pinkNoiseBuffer ||
      !this.whiteNoiseBuffer
    ) {
      return;
    }
    const ctx = this.ctx;

    // ─── LAYER 1: Gravitic Sub-Core (smooth organic pulsating spaceship reactor) ───
    this.coreOsc1 = ctx.createOscillator();
    this.coreOsc2 = ctx.createOscillator();
    this.coreHarmOsc = ctx.createOscillator();
    this.coreHarmFilter = ctx.createBiquadFilter();
    this.coreLfo = ctx.createOscillator();
    this.coreLfoGain = ctx.createGain();
    this.coreGain = ctx.createGain();

    this.coreOsc1.type = 'sine';
    this.coreOsc1.frequency.value = 50;

    this.coreOsc2.type = 'sine';
    this.coreOsc2.frequency.value = 75.2;

    const coreFifthTrim = ctx.createGain();
    coreFifthTrim.gain.value = 0.58;

    this.coreHarmOsc.type = 'triangle';
    this.coreHarmOsc.frequency.value = 100;
    this.coreHarmFilter.type = 'lowpass';
    this.coreHarmFilter.frequency.value = 320;
    const coreHarmTrim = ctx.createGain();
    coreHarmTrim.gain.value = 0.34;

    this.coreLfo.type = 'sine';
    this.coreLfo.frequency.value = 0.45;
    this.coreLfoGain.gain.value = 0;
    this.coreGain.gain.value = 0;

    this.coreOsc1.connect(this.coreGain);
    this.coreOsc2.connect(coreFifthTrim);
    coreFifthTrim.connect(this.coreGain);
    this.coreHarmOsc.connect(this.coreHarmFilter);
    this.coreHarmFilter.connect(coreHarmTrim);
    coreHarmTrim.connect(this.coreGain);
    this.coreLfo.connect(this.coreLfoGain);
    this.coreLfoGain.connect(this.coreGain.gain);
    this.coreGain.connect(this.engineBus);

    this.coreOsc1.start();
    this.coreOsc2.start();
    this.coreHarmOsc.start();
    this.coreLfo.start();

    // ─── LAYER 2: Twin-Ion Harmonic Turbine Howl (FM + Dual Resonant Formants) ───
    this.ionOsc1 = ctx.createOscillator();
    this.ionOsc2 = ctx.createOscillator();
    this.ionModOsc = ctx.createOscillator();
    this.ionModGain = ctx.createGain();
    this.ionFormantA = ctx.createBiquadFilter();
    this.ionFormantB = ctx.createBiquadFilter();
    this.ionGain = ctx.createGain();

    this.ionOsc1.type = 'sine';
    this.ionOsc1.frequency.value = 240;

    this.ionOsc2.type = 'triangle';
    this.ionOsc2.frequency.value = 360;

    this.ionModOsc.type = 'sine';
    this.ionModOsc.frequency.value = 360;
    this.ionModGain.gain.value = 20;

    this.ionFormantA.type = 'bandpass';
    this.ionFormantA.frequency.value = 620;
    this.ionFormantA.Q.value = 3.6;

    this.ionFormantB.type = 'bandpass';
    this.ionFormantB.frequency.value = 1480;
    this.ionFormantB.Q.value = 4.4;

    const formantBTrim = ctx.createGain();
    formantBTrim.gain.value = 0.55;

    this.ionGain.gain.value = 0;

    this.ionModOsc.connect(this.ionModGain);
    this.ionModGain.connect(this.ionOsc1.frequency);

    this.ionOsc1.connect(this.ionFormantA);
    this.ionOsc2.connect(this.ionFormantA);
    this.ionOsc1.connect(this.ionFormantB);
    this.ionOsc2.connect(this.ionFormantB);

    this.ionFormantA.connect(this.ionGain);
    this.ionFormantB.connect(formantBTrim);
    formantBTrim.connect(this.ionGain);
    this.ionGain.connect(this.engineBus);

    // Subtle stereo reverb bloom on the ion turbine so the starfighter feels huge & cinematic
    if (this.reverbSend) {
      this.ionReverbTap = ctx.createGain();
      this.ionReverbTap.gain.value = 0.16;
      this.ionGain.connect(this.ionReverbTap);
      this.ionReverbTap.connect(this.reverbSend);
    }

    this.ionOsc1.start();
    this.ionOsc2.start();
    this.ionModOsc.start();

    // ─── LAYER 3: High-Energy Plasma Jet Wash (wide plasma exhaust + boost air) ───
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

    // ─── LAYER 4: High-G Inertial Dampener / Quantum Shear (4G–9G loops) ───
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
