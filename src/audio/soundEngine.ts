type AudioContextConstructor = typeof AudioContext;

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: AudioContextConstructor;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous starfighter engine nodes
  private turbineOsc1: OscillatorNode | null = null;
  private turbineOsc2: OscillatorNode | null = null;
  private turbineFilter: BiquadFilterNode | null = null;
  private turbineGain: GainNode | null = null;

  private afterburnerSource: AudioBufferSourceNode | null = null;
  private afterburnerFilter: BiquadFilterNode | null = null;
  private afterburnerGain: GainNode | null = null;

  private gRushSource: AudioBufferSourceNode | null = null;
  private gRushFilter: BiquadFilterNode | null = null;
  private gRushGain: GainNode | null = null;

  private enabled = true;
  private unlocked = false;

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

        this.ctx = new AudioCtx();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -14;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 6;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.16;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.enabled ? 0.72 : 0;

        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);

        this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.0);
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
      this.masterGain.gain.setTargetAtTime(enabled ? 0.72 : 0, now, 0.04);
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
      this.turbineGain?.gain.setTargetAtTime(0, now, 0.12);
      this.afterburnerGain?.gain.setTargetAtTime(0, now, 0.1);
      this.gRushGain?.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    // Dual-oscillator starfighter ion turbine hum
    const baseFreq = 54 + clampedSpeed * 66 + (boosting ? 26 : 0);
    const harmFreq = baseFreq * 2.015;
    const filterCutoff = 210 + clampedSpeed * 520 + (boosting ? 560 : 0);
    const turbineLevel = 0.055 + clampedSpeed * 0.045 + (boosting ? 0.03 : 0);

    this.turbineOsc1?.frequency.setTargetAtTime(baseFreq, now, 0.08);
    this.turbineOsc2?.frequency.setTargetAtTime(harmFreq, now, 0.08);
    this.turbineFilter?.frequency.setTargetAtTime(filterCutoff, now, 0.08);
    this.turbineGain?.gain.setTargetAtTime(turbineLevel, now, 0.1);

    // Filtered noise afterburner plasma roar
    const burnerCutoff = boosting ? 1280 + clampedSpeed * 320 : 340 + clampedSpeed * 260;
    const burnerLevel = boosting ? 0.115 : 0.014 + clampedSpeed * 0.018;
    this.afterburnerFilter?.frequency.setTargetAtTime(burnerCutoff, now, 0.09);
    this.afterburnerGain?.gain.setTargetAtTime(burnerLevel, now, 0.09);

    // G-force hull vibration & high-G (4-9G) Top Gun / Dunkirk airframe wind-shear strain
    const gCutoff = 520 + gExcess * 1550 + highGStrain * 420;
    const gQ = 2.4 + highGStrain * 1.1;
    const gLevel = Math.min(0.112, gExcess * 0.07 + highGStrain * highGStrain * 0.019);
    this.gRushFilter?.frequency.setTargetAtTime(gCutoff, now, 0.07);
    this.gRushFilter?.Q.setTargetAtTime(gQ, now, 0.08);
    this.gRushGain?.gain.setTargetAtTime(gLevel, now, 0.07);
  }

  public playLaser(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    const jitter = 0.94 + Math.random() * 0.12;

    // Punchy Star Wars-style rapid frequency-sweep plasma blaster bolt
    const osc = ctx.createOscillator();
    const subOsc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1680 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(210 * jitter, now + 0.125);

    subOsc.type = 'triangle';
    subOsc.frequency.setValueAtTime(840 * jitter, now);
    subOsc.frequency.exponentialRampToValueAtTime(125 * jitter, now + 0.115);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900 * jitter, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.12);
    filter.Q.value = 1.6;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.135);

    osc.connect(filter);
    subOsc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(now);
    subOsc.start(now);
    osc.stop(now + 0.145);
    subOsc.stop(now + 0.145);

    // Crisp blaster transient click
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(3200 * jitter, now);
    snap.frequency.exponentialRampToValueAtTime(760, now + 0.028);
    snapGain.gain.setValueAtTime(0.11, now);
    snapGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.032);
    snap.connect(snapGain);
    snapGain.connect(dest);
    snap.start(now);
    snap.stop(now + 0.036);
  }

  public playEnemyLaser(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (now - this.lastEnemyLaserAt < 0.045) return;
    this.lastEnemyLaserAt = now;

    const jitter = 0.92 + Math.random() * 0.16;

    // Deeper snarling crimson TIE/raider bolt
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(920 * jitter, now);
    osc1.frequency.exponentialRampToValueAtTime(140 * jitter, now + 0.18);

    osc2.type = 'square';
    osc2.frequency.setValueAtTime(985 * jitter, now);
    osc2.frequency.exponentialRampToValueAtTime(118 * jitter, now + 0.18);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(860 * jitter, now);
    filter.frequency.exponentialRampToValueAtTime(240, now + 0.18);
    filter.Q.value = 3.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.2);
    osc2.stop(now + 0.2);
  }

  public playMissileLaunch(salvoIndex = 0): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    const idx = Math.max(0, Math.min(8, salvoIndex));
    const pitchMult = 1 + idx * 0.065;

    // 1. Crisp metallic pylon release "clack"
    const clack = ctx.createOscillator();
    const clackGain = ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(1180 * pitchMult, now);
    clack.frequency.exponentialRampToValueAtTime(360 * pitchMult, now + 0.032);
    const clackBp = ctx.createBiquadFilter();
    clackBp.type = 'bandpass';
    clackBp.frequency.value = 1650 * pitchMult;
    clackBp.Q.value = 2.4;
    clackGain.gain.setValueAtTime(0.001, now);
    clackGain.gain.linearRampToValueAtTime(0.22, now + 0.003);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
    clack.connect(clackBp);
    clackBp.connect(clackGain);
    clackGain.connect(dest);
    clack.start(now);
    clack.stop(now + 0.048);

    // 2. Solid-rocket motor ignition thump
    const pop = ctx.createOscillator();
    const popGain = ctx.createGain();
    pop.type = 'sine';
    pop.frequency.setValueAtTime(295 * pitchMult, now + 0.014);
    pop.frequency.exponentialRampToValueAtTime(54, now + 0.13);
    popGain.gain.setValueAtTime(0.001, now + 0.014);
    popGain.gain.linearRampToValueAtTime(0.32, now + 0.024);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    pop.connect(popGain);
    popGain.connect(dest);
    pop.start(now + 0.014);
    pop.stop(now + 0.16);

    // 3. Roaring filtered solid-rocket ignition whoosh ("FWOOOSH!")
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2400 * pitchMult, now + 0.012);
      filter.frequency.exponentialRampToValueAtTime(520 * pitchMult, now + 0.62);
      filter.Q.value = 1.25;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + 0.012);
      gain.gain.linearRampToValueAtTime(0.34, now + 0.048);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.66);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      noise.start(now + 0.012, Math.random() * 0.5);
      noise.stop(now + 0.68);

      // High-energy fizzle tail for unmistakable rocket burn
      const hiss = ctx.createBufferSource();
      hiss.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1900 * pitchMult, now + 0.018);
      const hissGain = ctx.createGain();
      hissGain.gain.setValueAtTime(0.001, now + 0.018);
      hissGain.gain.linearRampToValueAtTime(0.14, now + 0.042);
      hissGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      hiss.connect(hp);
      hp.connect(hissGain);
      hissGain.connect(dest);
      hiss.start(now + 0.018, Math.random() * 0.7);
      hiss.stop(now + 0.45);
    }
  }

  public playMissileImpact(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (now - this.lastMissileImpactAt < 0.032) return;
    this.lastMissileImpactAt = now;

    // 1. Chest-thumping sub-bass warhead detonation boom
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(148, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.58);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.5, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.64);
    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.68);

    // 2. High-energy warhead crack / mid punch
    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(420, now);
    punch.frequency.exponentialRampToValueAtTime(52, now + 0.22);
    punchGain.gain.setValueAtTime(0.001, now);
    punchGain.gain.linearRampToValueAtTime(0.32, now + 0.005);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    punch.connect(punchGain);
    punchGain.connect(dest);
    punch.start(now);
    punch.stop(now + 0.28);

    // 3. Sharp concussive crack + fiery detonation roar
    if (this.noiseBuffer) {
      // Initial supersonic snap crack
      const crack = ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const crackBp = ctx.createBiquadFilter();
      crackBp.type = 'bandpass';
      crackBp.frequency.setValueAtTime(2850, now);
      crackBp.frequency.exponentialRampToValueAtTime(780, now + 0.14);
      crackBp.Q.value = 1.5;
      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.001, now);
      crackGain.gain.linearRampToValueAtTime(0.36, now + 0.004);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      crack.connect(crackBp);
      crackBp.connect(crackGain);
      crackGain.connect(dest);
      crack.start(now, Math.random() * 0.5);
      crack.stop(now + 0.18);

      // Deep fiery shockwave roar
      const roar = ctx.createBufferSource();
      roar.buffer = this.noiseBuffer;
      const roarLp = ctx.createBiquadFilter();
      roarLp.type = 'lowpass';
      roarLp.frequency.setValueAtTime(1950, now);
      roarLp.frequency.exponentialRampToValueAtTime(135, now + 0.72);
      const roarGain = ctx.createGain();
      roarGain.gain.setValueAtTime(0.001, now);
      roarGain.gain.linearRampToValueAtTime(0.38, now + 0.014);
      roarGain.gain.exponentialRampToValueAtTime(0.001, now + 0.76);
      roar.connect(roarLp);
      roarLp.connect(roarGain);
      roarGain.connect(dest);
      roar.start(now, Math.random() * 0.6);
      roar.stop(now + 0.8);
    }
  }

  public playBombDrop(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Deep resonant proton charge release thump
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(165, now);
    thump.frequency.exponentialRampToValueAtTime(36, now + 0.34);

    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.36, now + 0.012);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    thump.connect(thumpGain);
    thumpGain.connect(dest);
    thump.start(now);
    thump.stop(now + 0.4);

    // Resonant plasma warhead arming tone
    const harmonic = ctx.createOscillator();
    const harmFilter = ctx.createBiquadFilter();
    const harmGain = ctx.createGain();
    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(480, now);
    harmonic.frequency.exponentialRampToValueAtTime(140, now + 0.28);

    harmFilter.type = 'lowpass';
    harmFilter.frequency.setValueAtTime(900, now);

    harmGain.gain.setValueAtTime(0.14, now);
    harmGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    harmonic.connect(harmFilter);
    harmFilter.connect(harmGain);
    harmGain.connect(dest);
    harmonic.start(now);
    harmonic.stop(now + 0.32);
  }

  public playLockBeep(locked: boolean, progress = 0.5): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (!locked) {
      // Tense Top-Gun / Ace Combat radar chirp climbing 560 Hz -> 1360 Hz with lock progress
      const p = Math.max(0, Math.min(1, progress));
      const baseFreq = 560 + p * 800;

      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.075, now + 0.024);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(baseFreq * 1.15, now);
      filter.Q.value = 1.8;

      const peak = 0.09 + p * 0.055;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.056);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.062);

      // Subtle secondary harmonic radar growl that intensifies as lock closes in
      const growl = ctx.createOscillator();
      const growlFilter = ctx.createBiquadFilter();
      const growlGain = ctx.createGain();
      growl.type = 'sawtooth';
      growl.frequency.setValueAtTime(baseFreq * 0.5, now);
      growl.frequency.linearRampToValueAtTime(baseFreq * 0.525, now + 0.048);

      growlFilter.type = 'lowpass';
      growlFilter.frequency.setValueAtTime(900 + p * 1400, now);
      growlFilter.Q.value = 2.6;

      growlGain.gain.setValueAtTime(0.001, now);
      growlGain.gain.linearRampToValueAtTime(0.032 + p * 0.035, now + 0.006);
      growlGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.058);

      growl.connect(growlFilter);
      growlFilter.connect(growlGain);
      growlGain.connect(dest);
      growl.start(now);
      growl.stop(now + 0.064);
      return;
    }

    // LOCK ACQUIRED! High-voltage radar clamp mechanical clack
    const clack = ctx.createOscillator();
    const clackBp = ctx.createBiquadFilter();
    const clackGain = ctx.createGain();
    clack.type = 'square';
    clack.frequency.setValueAtTime(1520, now);
    clack.frequency.exponentialRampToValueAtTime(420, now + 0.026);
    clackBp.type = 'bandpass';
    clackBp.frequency.value = 1850;
    clackBp.Q.value = 2.4;
    clackGain.gain.setValueAtTime(0.001, now);
    clackGain.gain.linearRampToValueAtTime(0.22, now + 0.003);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.034);
    clack.connect(clackBp);
    clackBp.connect(clackGain);
    clackGain.connect(dest);
    clack.start(now);
    clack.stop(now + 0.04);

    if (this.noiseBuffer) {
      const snap = ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const snapHp = ctx.createBiquadFilter();
      snapHp.type = 'highpass';
      snapHp.frequency.value = 2200;
      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.14, now);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
      snap.connect(snapHp);
      snapHp.connect(snapGain);
      snapGain.connect(dest);
      snap.start(now, Math.random() * 0.5);
      snap.stop(now + 0.034);
    }

    // Iconic piercing twin-harmonic 1180Hz / 1770Hz double-pulse LOCK TONE
    const pulses: Array<[number, number]> = [
      [0.014, 0.088],
      [0.112, 0.165],
    ];
    for (let i = 0; i < pulses.length; i++) {
      const start = now + pulses[i][0];
      const dur = pulses[i][1];

      // Fundamental 1180 Hz lock tone
      const oscA = ctx.createOscillator();
      const lpA = ctx.createBiquadFilter();
      const gainA = ctx.createGain();
      oscA.type = 'sawtooth';
      oscA.frequency.setValueAtTime(1180, start);
      lpA.type = 'lowpass';
      lpA.frequency.value = 3200;
      gainA.gain.setValueAtTime(0.001, start);
      gainA.gain.linearRampToValueAtTime(i === 1 ? 0.155 : 0.135, start + 0.005);
      gainA.gain.exponentialRampToValueAtTime(0.0008, start + dur);
      oscA.connect(lpA);
      lpA.connect(gainA);
      gainA.connect(dest);
      oscA.start(start);
      oscA.stop(start + dur + 0.012);

      // Piercing fifth-harmonic 1770 Hz twin chime
      const oscB = ctx.createOscillator();
      const gainB = ctx.createGain();
      oscB.type = 'sine';
      oscB.frequency.setValueAtTime(1770, start);
      gainB.gain.setValueAtTime(0.001, start);
      gainB.gain.linearRampToValueAtTime(i === 1 ? 0.145 : 0.12, start + 0.005);
      gainB.gain.exponentialRampToValueAtTime(0.0008, start + dur);
      oscB.connect(gainB);
      gainB.connect(dest);
      oscB.start(start);
      oscB.stop(start + dur + 0.012);
    }
  }

  public playExplosion(scale = 1): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (now - this.lastExplosionAt < 0.045) return;
    this.lastExplosionAt = now;

    const s = Math.max(0.45, Math.min(2.6, scale));
    const dur = 0.55 + s * 0.38;

    // Sub-bass shockwave boom
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + dur * 0.72);

    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(Math.min(0.48, 0.28 * s), now + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.85);

    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    sub.stop(now + dur * 0.9);

    // Mid impact punch
    const punch = ctx.createOscillator();
    const punchGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(240, now);
    punch.frequency.exponentialRampToValueAtTime(44, now + 0.18 * s);
    punchGain.gain.setValueAtTime(Math.min(0.26, 0.16 * s), now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22 * s);
    punch.connect(punchGain);
    punchGain.connect(dest);
    punch.start(now);
    punch.stop(now + 0.24 * s);

    // Layered crackling filtered noise burst
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(2200, now);
      lowpass.frequency.exponentialRampToValueAtTime(140, now + dur);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.001, now);
      noiseGain.gain.linearRampToValueAtTime(Math.min(0.38, 0.24 * s), now + 0.015);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(lowpass);
      lowpass.connect(noiseGain);
      noiseGain.connect(dest);
      noise.start(now);
      noise.stop(now + dur + 0.04);

      // High-end debris crackle
      const crackle = ctx.createBufferSource();
      crackle.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2600, now);
      hp.Q.value = 1.4;
      const crackleGain = ctx.createGain();
      crackleGain.gain.setValueAtTime(Math.min(0.18, 0.11 * s), now);
      crackleGain.gain.exponentialRampToValueAtTime(0.001, now + Math.min(0.45, dur * 0.5));
      crackle.connect(hp);
      hp.connect(crackleGain);
      crackleGain.connect(dest);
      crackle.start(now, Math.random() * 0.8);
      crackle.stop(now + Math.min(0.48, dur * 0.55));
    }
  }

  public playShieldHit(broken: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Electric plasma shield deflection crackle
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(900, now + 0.14);
      bp.Q.value = 2.4;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      noise.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      noise.start(now, Math.random() * 0.5);
      noise.stop(now + 0.18);
    }

    const zap = ctx.createOscillator();
    const zapGain = ctx.createGain();
    zap.type = 'sawtooth';
    zap.frequency.setValueAtTime(740, now);
    zap.frequency.exponentialRampToValueAtTime(240, now + 0.13);
    zapGain.gain.setValueAtTime(0.12, now);
    zapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    zap.connect(zapGain);
    zapGain.connect(dest);
    zap.start(now);
    zap.stop(now + 0.15);

    if (broken) {
      // Halo-style shield-break power-down sweep + urgent warning pulses
      const drop = ctx.createOscillator();
      const dropGain = ctx.createGain();
      drop.type = 'sawtooth';
      drop.frequency.setValueAtTime(580, now);
      drop.frequency.exponentialRampToValueAtTime(85, now + 0.45);

      const dropFilter = ctx.createBiquadFilter();
      dropFilter.type = 'lowpass';
      dropFilter.frequency.setValueAtTime(1400, now);
      dropFilter.frequency.exponentialRampToValueAtTime(260, now + 0.45);

      dropGain.gain.setValueAtTime(0.22, now);
      dropGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

      drop.connect(dropFilter);
      dropFilter.connect(dropGain);
      dropGain.connect(dest);
      drop.start(now);
      drop.stop(now + 0.5);

      // Three crisp low-shield warning alarm chirps
      for (let i = 0; i < 3; i++) {
        const start = now + 0.08 + i * 0.14;
        const alarm = ctx.createOscillator();
        const alarmGain = ctx.createGain();
        alarm.type = 'square';
        alarm.frequency.setValueAtTime(920, start);
        alarm.frequency.linearRampToValueAtTime(720, start + 0.08);

        const alarmFilter = ctx.createBiquadFilter();
        alarmFilter.type = 'lowpass';
        alarmFilter.frequency.value = 1800;

        alarmGain.gain.setValueAtTime(0.001, start);
        alarmGain.gain.linearRampToValueAtTime(0.095, start + 0.008);
        alarmGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.095);

        alarm.connect(alarmFilter);
        alarmFilter.connect(alarmGain);
        alarmGain.connect(dest);
        alarm.start(start);
        alarm.stop(start + 0.105);
      }
    }
  }

  public playHullHit(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Heavy metallic thud
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(145, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.22);
    thudGain.gain.setValueAtTime(0.32, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    thud.connect(thudGain);
    thudGain.connect(dest);
    thud.start(now);
    thud.stop(now + 0.27);

    // Metallic crunch noise
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(680, now);
      bp.Q.value = 2.8;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      noise.connect(bp);
      bp.connect(gain);
      gain.connect(dest);
      noise.start(now, Math.random() * 0.4);
      noise.stop(now + 0.18);
    }

    // Cockpit damage warning buzz
    const buzz = ctx.createOscillator();
    const buzzFilter = ctx.createBiquadFilter();
    const buzzGain = ctx.createGain();
    buzz.type = 'sawtooth';
    buzz.frequency.setValueAtTime(390, now + 0.02);
    buzzFilter.type = 'lowpass';
    buzzFilter.frequency.value = 1100;
    buzzGain.gain.setValueAtTime(0.095, now + 0.02);
    buzzGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    buzz.connect(buzzFilter);
    buzzFilter.connect(buzzGain);
    buzzGain.connect(dest);
    buzz.start(now + 0.02);
    buzz.stop(now + 0.17);
  }

  public playShieldRecharge(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Clean Halo-inspired ascending harmonic shimmer chime
    const partials: Array<[number, number, number]> = [
      [330, 660, 0.1],
      [495, 990, 0.075],
      [660, 1320, 0.055],
    ];

    for (const [startFreq, endFreq, peak] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.56);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.62);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + 0.65);
    }
  }

  public playHitConfirm(kill: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (!kill && now - this.lastHitConfirmAt < 0.04) return;
    this.lastHitConfirmAt = now;

    if (!kill) {
      // Tight crisp hit tick
      const tick = ctx.createOscillator();
      const gain = ctx.createGain();
      tick.type = 'sine';
      tick.frequency.setValueAtTime(1750, now);
      tick.frequency.exponentialRampToValueAtTime(1180, now + 0.032);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.038);
      tick.connect(gain);
      gain.connect(dest);
      tick.start(now);
      tick.stop(now + 0.042);
      return;
    }

    // Crisp double-chime on kill confirm
    const notes = [1175, 1760];
    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.16, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.16);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(start);
      osc.stop(start + 0.17);
    }
  }

  public playManeuverWhoosh(kind: 'loop' | 'roll'): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (now - this.lastManeuverAt < 0.18) return;
    this.lastManeuverAt = now;

    const dur = kind === 'loop' ? 0.85 : 0.42;
    const mid = dur * 0.42;

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = kind === 'loop' ? 2.2 : 3.0;
      filter.frequency.setValueAtTime(kind === 'loop' ? 260 : 420, now);
      filter.frequency.exponentialRampToValueAtTime(
        kind === 'loop' ? 1650 : 1950,
        now + mid,
      );
      filter.frequency.exponentialRampToValueAtTime(300, now + dur);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(kind === 'loop' ? 0.24 : 0.2, now + mid * 0.75);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      noise.start(now, Math.random() * 0.5);
      noise.stop(now + dur + 0.04);
    }

    // Turbine doppler accent
    const sweep = ctx.createOscillator();
    const sweepGain = ctx.createGain();
    sweep.type = 'sine';
    sweep.frequency.setValueAtTime(kind === 'loop' ? 160 : 240, now);
    sweep.frequency.exponentialRampToValueAtTime(
      kind === 'loop' ? 420 : 520,
      now + mid,
    );
    sweep.frequency.exponentialRampToValueAtTime(140, now + dur);

    sweepGain.gain.setValueAtTime(0.001, now);
    sweepGain.gain.linearRampToValueAtTime(0.09, now + mid * 0.8);
    sweepGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    sweep.connect(sweepGain);
    sweepGain.connect(dest);
    sweep.start(now);
    sweep.stop(now + dur + 0.04);
  }

  public playPickup(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Bright uplifting nanite-repair arpeggiated chord (C5 - E5 - G5 - C6)
    const freqs = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < freqs.length; i++) {
      const start = now + i * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === freqs.length - 1 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freqs[i], start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.13, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.28);

      osc.connect(gain);
      gain.connect(dest);
      osc.start(start);
      osc.stop(start + 0.3);
    }
  }

  public playActiveVent(success: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (!success) {
      // Short dull thermal hiss + low dissonant jam buzz
      if (this.noiseBuffer) {
        const hiss = ctx.createBufferSource();
        hiss.buffer = this.noiseBuffer;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1150, now);
        lp.frequency.exponentialRampToValueAtTime(340, now + 0.19);
        const hGain = ctx.createGain();
        hGain.gain.setValueAtTime(0.14, now);
        hGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
        hiss.connect(lp);
        lp.connect(hGain);
        hGain.connect(dest);
        hiss.start(now, Math.random() * 0.4);
        hiss.stop(now + 0.23);
      }

      const freqs = [132, 141];
      for (const f of freqs) {
        const buzz = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const bGain = ctx.createGain();
        buzz.type = 'sawtooth';
        buzz.frequency.setValueAtTime(f, now);
        buzz.frequency.linearRampToValueAtTime(f * 0.86, now + 0.22);
        lp.type = 'lowpass';
        lp.frequency.value = 460;
        bGain.gain.setValueAtTime(0.001, now);
        bGain.gain.linearRampToValueAtTime(0.12, now + 0.012);
        bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        buzz.connect(lp);
        lp.connect(bGain);
        bGain.connect(dest);
        buzz.start(now);
        buzz.stop(now + 0.26);
      }
      return;
    }

    // Crisp mechanical "ka-chunk" latch
    const clack1 = ctx.createOscillator();
    const clack1Gain = ctx.createGain();
    clack1.type = 'triangle';
    clack1.frequency.setValueAtTime(540, now);
    clack1.frequency.exponentialRampToValueAtTime(145, now + 0.042);
    clack1Gain.gain.setValueAtTime(0.24, now);
    clack1Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
    clack1.connect(clack1Gain);
    clack1Gain.connect(dest);
    clack1.start(now);
    clack1.stop(now + 0.055);

    const clack2 = ctx.createOscillator();
    const clack2Gain = ctx.createGain();
    clack2.type = 'square';
    clack2.frequency.setValueAtTime(920, now + 0.048);
    clack2.frequency.exponentialRampToValueAtTime(340, now + 0.095);
    const clack2Lp = ctx.createBiquadFilter();
    clack2Lp.type = 'lowpass';
    clack2Lp.frequency.value = 2100;
    clack2Gain.gain.setValueAtTime(0.15, now + 0.048);
    clack2Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.105);
    clack2.connect(clack2Lp);
    clack2Lp.connect(clack2Gain);
    clack2Gain.connect(dest);
    clack2.start(now + 0.048);
    clack2.stop(now + 0.115);

    if (this.noiseBuffer) {
      const ventBurst = ctx.createBufferSource();
      ventBurst.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1900, now);
      bp.frequency.exponentialRampToValueAtTime(4200, now + 0.14);
      bp.Q.value = 3.0;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.16, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      ventBurst.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      ventBurst.start(now, Math.random() * 0.5);
      ventBurst.stop(now + 0.18);
    }

    // Ascending electric-cyan power-surge whine
    const surgeStart = now + 0.055;
    const surge1 = ctx.createOscillator();
    const surge2 = ctx.createOscillator();
    const surgeFilter = ctx.createBiquadFilter();
    const surgeGain = ctx.createGain();

    surge1.type = 'sawtooth';
    surge1.frequency.setValueAtTime(290, surgeStart);
    surge1.frequency.exponentialRampToValueAtTime(1380, surgeStart + 0.34);

    surge2.type = 'sine';
    surge2.frequency.setValueAtTime(580, surgeStart);
    surge2.frequency.exponentialRampToValueAtTime(2760, surgeStart + 0.34);

    surgeFilter.type = 'bandpass';
    surgeFilter.frequency.setValueAtTime(620, surgeStart);
    surgeFilter.frequency.exponentialRampToValueAtTime(2900, surgeStart + 0.34);
    surgeFilter.Q.value = 1.9;

    surgeGain.gain.setValueAtTime(0.001, surgeStart);
    surgeGain.gain.linearRampToValueAtTime(0.18, surgeStart + 0.08);
    surgeGain.gain.exponentialRampToValueAtTime(0.0008, surgeStart + 0.42);

    surge1.connect(surgeFilter);
    surge2.connect(surgeFilter);
    surgeFilter.connect(surgeGain);
    surgeGain.connect(dest);

    surge1.start(surgeStart);
    surge2.start(surgeStart);
    surge1.stop(surgeStart + 0.45);
    surge2.stop(surgeStart + 0.45);
  }

  public playPaintLock(count: number): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Ascending pentatonic avionics scale (D5, E5, F#5, A5, B5, D6)
    const scale = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
    const idx = Math.max(0, count - 1);
    const baseFreq = scale[idx % scale.length] * Math.pow(2, Math.floor(idx / scale.length));

    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.92, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq, now + 0.018);

    harm.type = 'triangle';
    harm.frequency.setValueAtTime(baseFreq * 2.0, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.145, now + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);

    osc.connect(gain);
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.28;
    harm.connect(harmGain);
    harmGain.connect(gain);
    gain.connect(dest);

    osc.start(now);
    harm.start(now);
    osc.stop(now + 0.16);
    harm.stop(now + 0.16);

    // Extra crystalline chord sparkle when hitting full 6-lock
    if (count >= 6) {
      const sparkle = ctx.createOscillator();
      const sGain = ctx.createGain();
      sparkle.type = 'sine';
      sparkle.frequency.setValueAtTime(1760, now + 0.045);
      sGain.gain.setValueAtTime(0.001, now + 0.045);
      sGain.gain.linearRampToValueAtTime(0.11, now + 0.055);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.26);
      sparkle.connect(sGain);
      sGain.connect(dest);
      sparkle.start(now + 0.045);
      sparkle.stop(now + 0.28);
    }
  }

  public playPerfectDeflect(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Razor-sharp resonant shield gong (harmonic metallic partials)
    const partials: Array<[number, number, number]> = [
      [392, 0.2, 0.52],
      [784, 0.14, 0.44],
      [1176, 0.11, 0.36],
      [1864, 0.075, 0.28],
    ];
    for (const [freq, peak, dur] of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = freq > 1000 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq * 1.04, now);
      osc.frequency.exponentialRampToValueAtTime(freq, now + 0.035);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }

    // Sparkling harmonic ricochet sweep
    const whip = ctx.createOscillator();
    const whipGain = ctx.createGain();
    whip.type = 'sawtooth';
    whip.frequency.setValueAtTime(860, now);
    whip.frequency.exponentialRampToValueAtTime(3400, now + 0.11);
    whip.frequency.exponentialRampToValueAtTime(1480, now + 0.27);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.Q.value = 2.0;

    whipGain.gain.setValueAtTime(0.001, now);
    whipGain.gain.linearRampToValueAtTime(0.16, now + 0.015);
    whipGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.29);

    whip.connect(bp);
    bp.connect(whipGain);
    whipGain.connect(dest);
    whip.start(now);
    whip.stop(now + 0.31);

    // Tight plasma deflection crackle
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2400, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.16, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      noise.connect(hp);
      hp.connect(nGain);
      nGain.connect(dest);
      noise.start(now, Math.random() * 0.6);
      noise.stop(now + 0.15);
    }
  }

  public playGridTime(enter: boolean): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (enter) {
      // Deep cinematic "BWOOOOM" sub-bass time-dilation drop
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(125, now);
      sub.frequency.exponentialRampToValueAtTime(34, now + 0.72);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.42, now + 0.035);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.82);
      sub.connect(subGain);
      subGain.connect(dest);
      sub.start(now);
      sub.stop(now + 0.86);

      // Dark detuned brassy dilation sweep
      const detunes = [92, 95.5];
      for (const f of detunes) {
        const pad = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        pad.type = 'sawtooth';
        pad.frequency.setValueAtTime(f * 1.45, now);
        pad.frequency.exponentialRampToValueAtTime(f * 0.62, now + 0.68);
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1600, now);
        lp.frequency.exponentialRampToValueAtTime(175, now + 0.7);
        lp.Q.value = 3.2;
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.14, now + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.76);
        pad.connect(lp);
        lp.connect(gain);
        gain.connect(dest);
        pad.start(now);
        pad.stop(now + 0.8);
      }

      // High-tech cognitive crystal down-sweep
      const crystal = ctx.createOscillator();
      const cGain = ctx.createGain();
      crystal.type = 'sine';
      crystal.frequency.setValueAtTime(2400, now);
      crystal.frequency.exponentialRampToValueAtTime(520, now + 0.45);
      cGain.gain.setValueAtTime(0.09, now);
      cGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.48);
      crystal.connect(cGain);
      cGain.connect(dest);
      crystal.start(now);
      crystal.stop(now + 0.5);
      return;
    }

    // Crisp ascending snap on Grid-Time exit
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(165, now);
    snap.frequency.exponentialRampToValueAtTime(1040, now + 0.21);
    snapGain.gain.setValueAtTime(0.001, now);
    snapGain.gain.linearRampToValueAtTime(0.2, now + 0.04);
    snapGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.25);
    snap.connect(snapGain);
    snapGain.connect(dest);
    snap.start(now);
    snap.stop(now + 0.27);

    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = 'sine';
    click.frequency.setValueAtTime(1840, now + 0.16);
    click.frequency.exponentialRampToValueAtTime(1240, now + 0.23);
    clickGain.gain.setValueAtTime(0.13, now + 0.16);
    clickGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.25);
    click.connect(clickGain);
    clickGain.connect(dest);
    click.start(now + 0.16);
    click.stop(now + 0.27);
  }

  public playEmpBlast(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // High-voltage railgun kinetic punch
    const rail = ctx.createOscillator();
    const railGain = ctx.createGain();
    rail.type = 'sawtooth';
    rail.frequency.setValueAtTime(2150, now);
    rail.frequency.exponentialRampToValueAtTime(88, now + 0.24);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1850, now);
    bp.frequency.exponentialRampToValueAtTime(320, now + 0.24);
    bp.Q.value = 1.8;
    railGain.gain.setValueAtTime(0.001, now);
    railGain.gain.linearRampToValueAtTime(0.28, now + 0.006);
    railGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    rail.connect(bp);
    bp.connect(railGain);
    railGain.connect(dest);
    rail.start(now);
    rail.stop(now + 0.3);

    // Sub-bass discharge thump
    const thump = ctx.createOscillator();
    const tGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(38, now + 0.26);
    tGain.gain.setValueAtTime(0.32, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.29);
    thump.connect(tGain);
    tGain.connect(dest);
    thump.start(now);
    thump.stop(now + 0.31);

    // Crackling high-voltage electric arcs
    if (this.noiseBuffer) {
      const arcOffsets = [0, 0.055, 0.13];
      for (let i = 0; i < arcOffsets.length; i++) {
        const start = now + arcOffsets[i];
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const arcBp = ctx.createBiquadFilter();
        arcBp.type = 'bandpass';
        arcBp.frequency.setValueAtTime(2900 + i * 520, start);
        arcBp.Q.value = 4.2;
        const aGain = ctx.createGain();
        aGain.gain.setValueAtTime(0.22 - i * 0.04, start);
        aGain.gain.exponentialRampToValueAtTime(0.001, start + 0.095);
        noise.connect(arcBp);
        arcBp.connect(aGain);
        aGain.connect(dest);
        noise.start(start, Math.random() * 0.7);
        noise.stop(start + 0.11);
      }
    }
  }

  public playLimpetStick(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // Metallic magnetic hull clank
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(210, now);
    thud.frequency.exponentialRampToValueAtTime(68, now + 0.08);
    thudGain.gain.setValueAtTime(0.26, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    thud.connect(thudGain);
    thudGain.connect(dest);
    thud.start(now);
    thud.stop(now + 0.1);

    const clangFreqs = [640, 1185];
    for (const f of clangFreqs) {
      const clang = ctx.createOscillator();
      const cGain = ctx.createGain();
      clang.type = 'triangle';
      clang.frequency.setValueAtTime(f, now);
      clang.frequency.exponentialRampToValueAtTime(f * 0.88, now + 0.11);
      cGain.gain.setValueAtTime(0.14, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      clang.connect(cGain);
      cGain.connect(dest);
      clang.start(now);
      clang.stop(now + 0.13);
    }

    // Urgent rising arming countdown beep sequence
    const beeps: Array<[number, number]> = [
      [0.11, 960],
      [0.24, 1260],
      [0.36, 1620],
    ];
    for (const [offset, freq] of beeps) {
      const start = now + offset;
      const beep = ctx.createOscillator();
      const bGain = ctx.createGain();
      beep.type = 'sine';
      beep.frequency.setValueAtTime(freq, start);
      bGain.gain.setValueAtTime(0.001, start);
      bGain.gain.linearRampToValueAtTime(0.13, start + 0.006);
      bGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.075);
      beep.connect(bGain);
      bGain.connect(dest);
      beep.start(start);
      beep.stop(start + 0.085);
    }
  }

  public playLimpetTick(urgency: number): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    const u = Math.max(0, Math.min(1, urgency));
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1100 + u * 1150, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085 + u * 0.055, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.06);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.068);
  }

  public playThreatWarning(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (now - this.lastThreatWarningAt < 0.95) return;
    this.lastThreatWarningAt = now;

    // Sharp double-chirp incoming threat alert
    for (let i = 0; i < 2; i++) {
      const start = now + i * 0.095;
      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1360, start);
      osc.frequency.linearRampToValueAtTime(1780, start + 0.055);
      lp.type = 'lowpass';
      lp.frequency.value = 2600;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.115, start + 0.007);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.068);
      osc.connect(lp);
      lp.connect(gain);
      gain.connect(dest);
      osc.start(start);
      osc.stop(start + 0.078);
    }
  }

  public playDriftWhoosh(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (now - this.lastDriftAt < 0.25) return;
    this.lastDriftAt = now;

    // Low aerodynamic slide-whoosh for Kinetic Drift-Flip
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.8;
      bp.frequency.setValueAtTime(280, now);
      bp.frequency.exponentialRampToValueAtTime(920, now + 0.16);
      bp.frequency.exponentialRampToValueAtTime(220, now + 0.48);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.22, now + 0.11);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      noise.start(now, Math.random() * 0.5);
      noise.stop(now + 0.54);
    }

    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(215, now + 0.15);
    sub.frequency.exponentialRampToValueAtTime(86, now + 0.44);
    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.11, now + 0.09);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    sub.connect(sGain);
    sGain.connect(dest);
    sub.start(now);
    sub.stop(now + 0.48);
  }

  public playRwrWarning(stage: 'tracking' | 'missile', urgency = 0.5): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    const u = Math.max(0, Math.min(1, urgency));
    const minGap = stage === 'tracking' ? 0.32 : 0.28 - u * 0.185;
    if (now - this.lastRwrAt < minGap) return;
    this.lastRwrAt = now;

    if (stage === 'tracking') {
      // Crisp fighter cockpit RWR lock-acquisition chirp (880 Hz -> 960 Hz, ~0.055s)
      const tri = ctx.createOscillator();
      const sq = ctx.createOscillator();
      const sqMix = ctx.createGain();
      const bp = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      tri.type = 'triangle';
      tri.frequency.setValueAtTime(880, now);
      tri.frequency.exponentialRampToValueAtTime(960, now + 0.052);

      sq.type = 'square';
      sq.frequency.setValueAtTime(880, now);
      sq.frequency.exponentialRampToValueAtTime(960, now + 0.052);
      sqMix.gain.value = 0.36;

      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1180, now);
      bp.frequency.exponentialRampToValueAtTime(1320, now + 0.052);
      bp.Q.value = 2.5;

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.003);
      gain.gain.linearRampToValueAtTime(0.095, now + 0.036);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.055);

      tri.connect(bp);
      sq.connect(sqMix);
      sqMix.connect(bp);
      bp.connect(gain);
      gain.connect(dest);

      tri.start(now);
      sq.start(now);
      tri.stop(now + 0.062);
      sq.stop(now + 0.062);
      return;
    }

    // Iconic Top Gun / Behind Enemy Lines alternating 1180 Hz / 1560 Hz missile-inbound RWR klaxon
    this.rwrHighTone = !this.rwrHighTone;
    const freq = this.rwrHighTone ? 1560 : 1180;
    const dur = 0.112 - u * 0.048;
    const peak = 0.135 + u * 0.055;

    const sq = ctx.createOscillator();
    const tri = ctx.createOscillator();
    const triMix = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    sq.type = 'square';
    sq.frequency.setValueAtTime(freq, now);

    tri.type = 'triangle';
    tri.frequency.setValueAtTime(freq * 1.002, now);
    triMix.gain.value = 0.45;

    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(freq * (1.06 + u * 0.14), now);
    bp.Q.value = 2.0 + u * 2.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.003);
    gain.gain.linearRampToValueAtTime(peak * 0.9, now + dur * 0.72);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    sq.connect(bp);
    tri.connect(triMix);
    triMix.connect(bp);
    bp.connect(gain);
    gain.connect(dest);

    sq.start(now);
    tri.start(now);
    sq.stop(now + dur + 0.008);
    tri.stop(now + dur + 0.008);

    // High-clarity harmonic overtone that sharpens as missile impact urgency rises
    const overtone = ctx.createOscillator();
    const overtoneGain = ctx.createGain();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 2, now);
    overtoneGain.gain.setValueAtTime(0.001, now);
    overtoneGain.gain.linearRampToValueAtTime(0.015 + u * 0.035, now + 0.003);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.8);
    overtone.connect(overtoneGain);
    overtoneGain.connect(dest);
    overtone.start(now);
    overtone.stop(now + dur * 0.85 + 0.006);
  }

  public playMissileFlyby(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    if (now - this.lastMissileFlybyAt < 0.08) return;
    this.lastMissileFlybyAt = now;

    // 1. Doppler supersonic air-shearing swoosh (2400 Hz -> 260 Hz over 0.36s)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.9;
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(260, now + 0.36);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.34, now + 0.042);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      noise.start(now, Math.random() * 0.6);
      noise.stop(now + 0.38);
    }

    // 2. Descending sawtooth solid-rocket motor shriek (1650 Hz -> 210 Hz)
    const shriek = ctx.createOscillator();
    const shriekFilter = ctx.createBiquadFilter();
    const shriekGain = ctx.createGain();
    shriek.type = 'sawtooth';
    shriek.frequency.setValueAtTime(1650, now);
    shriek.frequency.exponentialRampToValueAtTime(210, now + 0.34);

    shriekFilter.type = 'bandpass';
    shriekFilter.Q.value = 1.7;
    shriekFilter.frequency.setValueAtTime(2250, now);
    shriekFilter.frequency.exponentialRampToValueAtTime(360, now + 0.34);

    shriekGain.gain.setValueAtTime(0.001, now);
    shriekGain.gain.linearRampToValueAtTime(0.165, now + 0.034);
    shriekGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.36);

    shriek.connect(shriekFilter);
    shriekFilter.connect(shriekGain);
    shriekGain.connect(dest);
    shriek.start(now);
    shriek.stop(now + 0.38);

    // 3. Brief punchy canopy shockwave sub-bass pressure thump (85 Hz -> 36 Hz)
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(85, now + 0.008);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.16);

    subGain.gain.setValueAtTime(0.001, now + 0.008);
    subGain.gain.linearRampToValueAtTime(0.34, now + 0.022);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.185);

    sub.connect(subGain);
    subGain.connect(dest);
    sub.start(now + 0.008);
    sub.stop(now + 0.205);
  }

  public playFlarePop(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, dest, now } = ready;

    // 3 rapid staggered (0ms, 55ms, 110ms) metallic chaff/flare dispenser "pop-pop-pop" transients
    const offsets = [0, 0.055, 0.11];
    for (let i = 0; i < offsets.length; i++) {
      const start = now + offsets[i];
      const pitch = 1 + i * 0.07;

      // Cartridge ejector punch
      const pop = ctx.createOscillator();
      const popGain = ctx.createGain();
      pop.type = 'triangle';
      pop.frequency.setValueAtTime(360 * pitch, start);
      pop.frequency.exponentialRampToValueAtTime(92 * pitch, start + 0.042);

      popGain.gain.setValueAtTime(0.001, start);
      popGain.gain.linearRampToValueAtTime(0.24, start + 0.003);
      popGain.gain.exponentialRampToValueAtTime(0.001, start + 0.05);

      pop.connect(popGain);
      popGain.connect(dest);
      pop.start(start);
      pop.stop(start + 0.058);

      // Metallic breech transient snap
      const snap = ctx.createOscillator();
      const snapBp = ctx.createBiquadFilter();
      const snapGain = ctx.createGain();
      snap.type = 'square';
      snap.frequency.setValueAtTime(1680 * pitch, start);
      snap.frequency.exponentialRampToValueAtTime(520 * pitch, start + 0.02);

      snapBp.type = 'bandpass';
      snapBp.frequency.value = 2100 * pitch;
      snapBp.Q.value = 2.4;

      snapGain.gain.setValueAtTime(0.001, start);
      snapGain.gain.linearRampToValueAtTime(0.15, start + 0.002);
      snapGain.gain.exponentialRampToValueAtTime(0.001, start + 0.026);

      snap.connect(snapBp);
      snapBp.connect(snapGain);
      snapGain.connect(dest);
      snap.start(start);
      snap.stop(start + 0.032);

      // Pyro cartridge ejection puff
      if (this.noiseBuffer) {
        const puff = ctx.createBufferSource();
        puff.buffer = this.noiseBuffer;
        const puffBp = ctx.createBiquadFilter();
        puffBp.type = 'bandpass';
        puffBp.frequency.value = 2600 * pitch;
        puffBp.Q.value = 1.6;
        const puffGain = ctx.createGain();
        puffGain.gain.setValueAtTime(0.001, start);
        puffGain.gain.linearRampToValueAtTime(0.14, start + 0.003);
        puffGain.gain.exponentialRampToValueAtTime(0.001, start + 0.044);
        puff.connect(puffBp);
        puffBp.connect(puffGain);
        puffGain.connect(dest);
        puff.start(start, Math.random() * 0.6);
        puff.stop(start + 0.05);
      }
    }

    // Bright high-passed magnesium flare ignition sizzle hiss fading over 0.26s
    if (this.noiseBuffer) {
      const sizzle = ctx.createBufferSource();
      sizzle.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3400, now + 0.012);
      hp.frequency.exponentialRampToValueAtTime(2400, now + 0.375);

      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now + 0.012);
      sGain.gain.linearRampToValueAtTime(0.16, now + 0.045);
      sGain.gain.linearRampToValueAtTime(0.14, now + 0.115);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.375);

      sizzle.connect(hp);
      hp.connect(sGain);
      sGain.connect(dest);
      sizzle.start(now + 0.012, Math.random() * 0.6);
      sizzle.stop(now + 0.395);
    }
  }

  private ensureReady(): { ctx: AudioContext; dest: AudioNode; now: number } | null {
    if (!this.enabled || !this.ctx || !this.masterGain) return null;
    if (this.ctx.state !== 'running') {
      void this.ctx.resume().catch(() => {
        // Ignore resume failure if called outside user gesture
      });
      return null;
    }
    return {
      ctx: this.ctx,
      dest: this.masterGain,
      now: this.ctx.currentTime,
    };
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const frameCount = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, frameCount, sampleRate);
    const data = buffer.getChannelData(0);

    // Lightly pink-tinted noise sounds warmer for engines and explosions
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < frameCount; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.35) * 0.9));
    }
    return buffer;
  }

  private initEngineLoop(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const ctx = this.ctx;

    // Dual-oscillator turbine hum
    this.turbineOsc1 = ctx.createOscillator();
    this.turbineOsc2 = ctx.createOscillator();
    this.turbineFilter = ctx.createBiquadFilter();
    this.turbineGain = ctx.createGain();

    this.turbineOsc1.type = 'sawtooth';
    this.turbineOsc1.frequency.value = 72;

    this.turbineOsc2.type = 'triangle';
    this.turbineOsc2.frequency.value = 145;

    this.turbineFilter.type = 'lowpass';
    this.turbineFilter.frequency.value = 340;
    this.turbineFilter.Q.value = 2.0;

    this.turbineGain.gain.value = 0;

    this.turbineOsc1.connect(this.turbineFilter);
    this.turbineOsc2.connect(this.turbineFilter);
    this.turbineFilter.connect(this.turbineGain);
    this.turbineGain.connect(this.masterGain);

    this.turbineOsc1.start();
    this.turbineOsc2.start();

    // Afterburner roar loop
    this.afterburnerSource = ctx.createBufferSource();
    this.afterburnerSource.buffer = this.noiseBuffer;
    this.afterburnerSource.loop = true;

    this.afterburnerFilter = ctx.createBiquadFilter();
    this.afterburnerFilter.type = 'lowpass';
    this.afterburnerFilter.frequency.value = 460;
    this.afterburnerFilter.Q.value = 1.1;

    this.afterburnerGain = ctx.createGain();
    this.afterburnerGain.gain.value = 0;

    this.afterburnerSource.connect(this.afterburnerFilter);
    this.afterburnerFilter.connect(this.afterburnerGain);
    this.afterburnerGain.connect(this.masterGain);
    this.afterburnerSource.start();

    // G-force air rush loop
    this.gRushSource = ctx.createBufferSource();
    this.gRushSource.buffer = this.noiseBuffer;
    this.gRushSource.loop = true;

    this.gRushFilter = ctx.createBiquadFilter();
    this.gRushFilter.type = 'bandpass';
    this.gRushFilter.frequency.value = 700;
    this.gRushFilter.Q.value = 2.4;

    this.gRushGain = ctx.createGain();
    this.gRushGain.gain.value = 0;

    this.gRushSource.connect(this.gRushFilter);
    this.gRushFilter.connect(this.gRushGain);
    this.gRushGain.connect(this.masterGain);
    this.gRushSource.start();
  }
}
