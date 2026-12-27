import * as THREE from 'three';
import type { FlightTuning, PlayerState } from '../types';

const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);
const LOCAL_UP = new THREE.Vector3(0, 1, 0);
const LOOK_AHEAD_DISTANCE = 38;
const PLANETARY_CAMERA_MIN_Y = 5.5;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class StomachDropCameraRig {
  private readonly camera: THREE.PerspectiveCamera;

  private readonly rigQuat = new THREE.Quaternion();
  private readonly currentPos = new THREE.Vector3();
  private readonly currentLookTarget = new THREE.Vector3();
  private readonly prevVelocity = new THREE.Vector3();
  private readonly accelLagOffset = new THREE.Vector3();
  private readonly accelLagVel = new THREE.Vector3();

  private currentDist = 15.2;
  private currentHeight = 4.0;
  private currentLateral = 0;
  private currentCamBank = 0;
  private currentFov = 63;
  private driftBlend = 0;

  private shakeIntensity = 0;
  private prevBoostFactor = 0;
  private lastMode: 'title' | 'gameplay' | null = null;

  // Scratch vectors & quaternions for zero-GC updates
  private readonly shipForward = new THREE.Vector3();
  private readonly shipUp = new THREE.Vector3();
  private readonly shipRight = new THREE.Vector3();
  private readonly rigForward = new THREE.Vector3();
  private readonly rigUp = new THREE.Vector3();
  private readonly rigRight = new THREE.Vector3();
  private readonly idealPos = new THREE.Vector3();
  private readonly idealLook = new THREE.Vector3();
  private readonly viewDir = new THREE.Vector3();
  private readonly rolledUp = new THREE.Vector3();
  private readonly bankQuat = new THREE.Quaternion();
  private readonly dv = new THREE.Vector3();
  private readonly velDir = new THREE.Vector3();
  private readonly shakeOffset = new THREE.Vector3();
  private readonly camRight = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3();

  public constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.currentFov = camera.fov;
  }

  public reset(state: PlayerState, tuning: FlightTuning): void {
    this.rigQuat.copy(state.quaternion);
    this.currentDist = tuning.cameraDistance;
    this.currentHeight = tuning.cameraHeight;
    this.currentLateral = 0;
    this.currentCamBank = 0;
    this.currentFov = tuning.fovBase;
    this.driftBlend = 0;
    this.shakeIntensity = 0;
    this.prevBoostFactor = 0;
    this.lastMode = null;

    this.prevVelocity.copy(state.velocity);
    this.accelLagOffset.set(0, 0, 0);
    this.accelLagVel.set(0, 0, 0);

    this.shipForward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
    this.shipUp.copy(LOCAL_UP).applyQuaternion(state.quaternion).normalize();

    this.currentPos
      .copy(state.position)
      .addScaledVector(this.shipForward, -tuning.cameraDistance)
      .addScaledVector(this.shipUp, tuning.cameraHeight);

    if (tuning.arena === 'planetary' && this.currentPos.y < PLANETARY_CAMERA_MIN_Y) {
      this.currentPos.y = PLANETARY_CAMERA_MIN_Y;
    }

    this.currentLookTarget
      .copy(state.position)
      .addScaledVector(this.shipForward, LOOK_AHEAD_DISTANCE);

    this.camera.position.copy(this.currentPos);
    this.camera.up.copy(this.shipUp);
    this.camera.lookAt(this.currentLookTarget);
    this.camera.fov = tuning.fovBase;
    this.camera.updateProjectionMatrix();
  }

  public addShake(amount: number): void {
    if (amount <= 0) return;
    const base = Math.max(this.shakeIntensity, amount);
    const blend = Math.min(this.shakeIntensity, amount) * 0.35;
    this.shakeIntensity = Math.min(2.2, base + blend);
  }

  public update(
    dt: number,
    state: PlayerState,
    tuning: FlightTuning,
    mode: 'title' | 'gameplay',
    time: number,
  ): void {
    const safeDt = clamp(dt, 0.0001, 0.05);

    this.shipForward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
    this.shipUp.copy(LOCAL_UP).applyQuaternion(state.quaternion).normalize();
    this.shipRight.copy(LOCAL_RIGHT).applyQuaternion(state.quaternion).normalize();

    if (mode === 'title') {
      this.updateTitleCamera(safeDt, state, tuning, time);
      this.lastMode = 'title';
      return;
    }

    // Smooth handoff when transitioning from title orbit into active gameplay
    const enteringGameplay = this.lastMode === 'title';
    this.lastMode = 'gameplay';

    const lag = clamp(tuning.cameraLag, 0.2, 1.0);
    const boostFactor = clamp((state.throttle - 1.0) / 0.5, 0, 1);
    const brakeFactor = state.drifting ? 0 : clamp(1.0 - state.throttle, 0, 1);
    const gExcess = clamp((state.gForce - 1.0) / 6.5, 0, 1);
    const isLooping = state.activeManeuver === 'loop';
    const isRolling =
      state.activeManeuver === 'roll_left' || state.activeManeuver === 'roll_right';
    const loopPulse = isLooping ? Math.sin(Math.PI * state.maneuverProgress) : 0;

    // Smooth Drift-Flip cinematography envelope
    const targetDriftBlend = state.drifting ? 1.0 : 0.0;
    const driftRate = state.drifting ? 7.5 : 4.5;
    this.driftBlend += (targetDriftBlend - this.driftBlend) * (1 - Math.exp(-driftRate * safeDt));

    // Subtle micro-shake kick on afterburner ignition
    if (boostFactor > 0.25 && this.prevBoostFactor <= 0.15) {
      this.addShake(0.22);
    }
    this.prevBoostFactor = boostFactor;

    // 1. Elastic orientation spring (slerp behind ship quaternion — zero gimbal lock in loops!)
    // Slightly looser during high-G climbs/loops; tracks crisply behind nose during Drift-Flip
    let orientStiffness = lerp(14.0, 5.4, lag);
    if (isLooping) {
      // Trail more on climb & apex for stomach-drop belly view, then catch up on exit
      orientStiffness *= lerp(0.58, 0.92, state.maneuverProgress);
    } else if (this.driftBlend > 0.01) {
      orientStiffness *= lerp(1.0, 1.38, this.driftBlend);
    }
    const orientAlpha = 1 - Math.exp(-orientStiffness * safeDt);
    this.rigQuat.slerp(state.quaternion, orientAlpha).normalize();

    this.rigForward.copy(LOCAL_FORWARD).applyQuaternion(this.rigQuat).normalize();
    this.rigUp.copy(LOCAL_UP).applyQuaternion(this.rigQuat).normalize();
    this.rigRight.copy(LOCAL_RIGHT).applyQuaternion(this.rigQuat).normalize();

    // 2. Acceleration-only elastic G-impulse spring (zero steady-state velocity drift!)
    this.dv.subVectors(state.velocity, this.prevVelocity);
    this.prevVelocity.copy(state.velocity);
    // Clamp impulse spike on resets or teleports
    if (this.dv.lengthSq() < 1600) {
      const impulseScale = (0.22 + lag * 0.28) * lerp(1.0, 0.55, this.driftBlend);
      this.accelLagVel.addScaledVector(this.dv, -impulseScale);
    }
    // Critically-damped spring restoring accelLagOffset -> 0
    const springK = lerp(42, 18, lag);
    const springDamp = 2 * Math.sqrt(springK) * 0.88;
    this.accelLagVel.addScaledVector(this.accelLagOffset, -springK * safeDt);
    this.accelLagVel.multiplyScalar(Math.exp(-springDamp * safeDt));
    this.accelLagOffset.addScaledVector(this.accelLagVel, safeDt);
    const maxAccelLag = 2.8 + lag * 3.2;
    if (this.accelLagOffset.lengthSq() > maxAccelLag * maxAccelLag) {
      this.accelLagOffset.setLength(maxAccelLag);
    }

    // 3. Stomach-drop chase offset: pull back on boost/G-load, swing wider (+3.2) during Drift-Flip
    const targetDist =
      tuning.cameraDistance +
      boostFactor * (2.6 + lag * 2.4) +
      gExcess * (2.2 + lag * 2.8) +
      loopPulse * (3.4 + lag * 2.6) +
      this.driftBlend * 3.2 -
      brakeFactor * 1.45;

    // Positive angularVelocity.x = pitching nose UP => dip camera lower under ship's belly
    const pitchDrop =
      clamp(state.angularVelocity.x * 0.72, -1.35, 2.5) *
      (0.65 + lag * 0.85) *
      lerp(1.0, 0.45, this.driftBlend);
    const loopBellyDip = loopPulse * (2.9 + lag * 1.9);
    const targetHeight = clamp(
      tuning.cameraHeight -
        pitchDrop -
        loopBellyDip +
        this.driftBlend * 0.55 +
        brakeFactor * 0.45,
      -2.2,
      tuning.cameraHeight + 2.8,
    );

    // Subtle lateral reveal when carving hard yaw turns + power-slide framing during Drift-Flip
    let driftLateralOffset = 0;
    if (this.driftBlend > 0.01 && state.velocity.lengthSq() > 4) {
      this.velDir.copy(state.velocity).normalize();
      const lateralSlip = this.velDir.dot(this.shipRight);
      driftLateralOffset = clamp(-lateralSlip * 2.1, -2.2, 2.2) * this.driftBlend;
    }
    const targetLateral =
      clamp(state.angularVelocity.y * 0.9, -1.8, 1.8) *
        (0.45 + lag * 0.65) *
        lerp(1.0, 0.45, this.driftBlend) +
      driftLateralOffset;

    const offsetStiffness = lerp(11.0, 4.8, lag);
    const offsetAlpha = 1 - Math.exp(-offsetStiffness * safeDt);
    this.currentDist += (targetDist - this.currentDist) * offsetAlpha;
    this.currentHeight += (targetHeight - this.currentHeight) * offsetAlpha;
    this.currentLateral += (targetLateral - this.currentLateral) * offsetAlpha;

    // Compose ideal chase camera position around the player ship
    this.idealPos
      .copy(state.position)
      .addScaledVector(this.rigForward, -this.currentDist)
      .addScaledVector(this.rigUp, this.currentHeight)
      .addScaledVector(this.rigRight, this.currentLateral)
      .add(this.accelLagOffset);

    if (tuning.arena === 'planetary' && this.idealPos.y < PLANETARY_CAMERA_MIN_Y) {
      this.idealPos.y = PLANETARY_CAMERA_MIN_Y;
    }

    if (enteringGameplay) {
      // Smooth quick swoop from title orbit into chase camera
      this.currentPos.lerp(this.idealPos, 1 - Math.exp(-9 * safeDt));
    } else {
      // Tight world follow (elastic lag is already encoded cleanly in rigQuat + offsets + accel spring)
      const posAlpha = 1 - Math.exp(-26 * safeDt);
      this.currentPos.lerp(this.idealPos, posAlpha);
    }

    if (tuning.arena === 'planetary' && this.currentPos.y < PLANETARY_CAMERA_MIN_Y) {
      this.currentPos.y = PLANETARY_CAMERA_MIN_Y;
    }

    // 4. Look-ahead target (-Z * 38 ahead of nose)
    this.idealLook
      .copy(state.position)
      .addScaledVector(this.shipForward, LOOK_AHEAD_DISTANCE)
      .addScaledVector(this.shipUp, 0.75);

    const lookRate = enteringGameplay ? 10 : lerp(22, 28, this.driftBlend);
    const lookAlpha = 1 - Math.exp(-lookRate * safeDt);
    this.currentLookTarget.lerp(this.idealLook, lookAlpha);

    // 5. Banking Lag (~45% of visual ship bank angle, gentle sympathetic tilt during barrel rolls)
    let targetCamBank = clamp(state.bankAngle * 0.45, -0.78, 0.78);
    if (isRolling) {
      const rollSign = state.activeManeuver === 'roll_left' ? 1 : -1;
      targetCamBank = rollSign * 0.24 * Math.sin(Math.PI * state.maneuverProgress);
    }
    this.currentCamBank += (targetCamBank - this.currentCamBank) * (1 - Math.exp(-8.5 * safeDt));

    // 6. Micro-shake tremor (decaying impacts/firing/boost + subtle high-G rumble)
    this.shakeIntensity *= Math.exp(-9.5 * safeDt);
    if (this.shakeIntensity < 0.001) {
      this.shakeIntensity = 0;
    }

    const highGRumble = state.gForce > 4.2 ? clamp((state.gForce - 4.2) / 3.5, 0, 1) * 0.09 : 0;
    const totalShake = this.shakeIntensity + highGRumble;

    // Build final camera basis & apply banking lag + shake
    this.viewDir.subVectors(this.currentLookTarget, this.currentPos).normalize();
    // Roll camera up vector around -viewDir (local +Z axis) by currentCamBank + micro roll jitter
    const rollJitter = totalShake > 0 ? Math.sin(time * 79.3) * totalShake * 0.018 : 0;
    this.bankQuat.setFromAxisAngle(this.viewDir, -(this.currentCamBank + rollJitter));
    this.rolledUp.copy(this.rigUp).applyQuaternion(this.bankQuat).normalize();

    this.camera.position.copy(this.currentPos);
    if (totalShake > 0) {
      this.camRight.crossVectors(this.viewDir, this.rolledUp).normalize();
      this.camUp.crossVectors(this.camRight, this.viewDir).normalize();
      const sx = (Math.sin(time * 53.1) + 0.5 * Math.cos(time * 97.7)) * totalShake * 0.34;
      const sy = (Math.cos(time * 61.7) + 0.5 * Math.sin(time * 89.3)) * totalShake * 0.34;
      this.shakeOffset
        .copy(this.camRight)
        .multiplyScalar(sx)
        .addScaledVector(this.camUp, sy);
      this.camera.position.add(this.shakeOffset);
    }

    // Ocean deck clamp: camera NEVER dips underwater in planetary biome
    if (tuning.arena === 'planetary' && this.camera.position.y < PLANETARY_CAMERA_MIN_Y) {
      this.camera.position.y = PLANETARY_CAMERA_MIN_Y;
    }

    this.camera.up.copy(this.rolledUp);
    this.camera.lookAt(this.currentLookTarget);

    // 7. FOV Punch: boost surge, peak loop dives, gentle airbrake compression & Grid-Time tactical focus
    const boostPunch = boostFactor * tuning.fovPunch;
    const loopDiveCurve = isLooping
      ? Math.sin(Math.PI * Math.pow(clamp(state.maneuverProgress, 0, 1), 0.82))
      : 0;
    const loopPunch = loopDiveCurve * tuning.fovPunch * 1.08;
    const gPunch = gExcess * tuning.fovPunch * 0.22;
    const driftPunch = this.driftBlend * 3.5;
    const positivePunch = Math.min(
      tuning.fovPunch * 1.18,
      Math.max(boostPunch, loopPunch) + gPunch + driftPunch,
    );
    const brakeCompress = brakeFactor * Math.min(6.5, tuning.fovBase * 0.095);
    const gridTimeFocus = state.gridTimeActive ? 5.0 : 0;
    const targetFov = clamp(
      tuning.fovBase + positivePunch - brakeCompress - gridTimeFocus,
      44,
      108,
    );

    const fovRate = targetFov > this.currentFov ? 6.8 : 4.6;
    this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-fovRate * safeDt));

    if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateTitleCamera(
    dt: number,
    state: PlayerState,
    tuning: FlightTuning,
    time: number,
  ): void {
    // Low-angle cinematic rear-3/4 hero sweep framing the sunlit Valkyrie's split wings &
    // cyan afterburners in foreground with the Star Cruiser & orbital/planetary horizon behind (-Z)
    const sweepAngle = Math.sin(time * 0.24) * 0.78 + 0.28;
    const radius = 13.8 + Math.cos(time * 0.31) * 1.6;
    const lowElevation = 1.45 + Math.sin(time * 0.42) * 0.95;

    const backOffset = Math.cos(sweepAngle) * radius;
    const sideOffset = Math.sin(sweepAngle) * radius;

    this.idealPos
      .copy(state.position)
      .addScaledVector(this.shipForward, -backOffset)
      .addScaledVector(this.shipRight, sideOffset)
      .addScaledVector(this.shipUp, lowElevation);

    if (tuning.arena === 'planetary' && this.idealPos.y < PLANETARY_CAMERA_MIN_Y) {
      this.idealPos.y = PLANETARY_CAMERA_MIN_Y;
    }

    this.idealLook
      .copy(state.position)
      .addScaledVector(this.shipForward, 6.5)
      .addScaledVector(this.shipUp, 0.65);

    if (this.lastMode !== 'title') {
      this.currentPos.copy(this.idealPos);
      this.currentLookTarget.copy(this.idealLook);
      this.rigQuat.copy(state.quaternion);
    } else {
      const alpha = 1 - Math.exp(-4.5 * dt);
      this.currentPos.lerp(this.idealPos, alpha);
      this.currentLookTarget.lerp(this.idealLook, alpha);
      this.rigQuat.slerp(state.quaternion, alpha).normalize();
    }

    if (tuning.arena === 'planetary' && this.currentPos.y < PLANETARY_CAMERA_MIN_Y) {
      this.currentPos.y = PLANETARY_CAMERA_MIN_Y;
    }

    // Subtle cinema horizon cant
    this.viewDir.subVectors(this.currentLookTarget, this.currentPos).normalize();
    this.bankQuat.setFromAxisAngle(this.viewDir, Math.sin(time * 0.24) * 0.045);
    this.rolledUp.copy(this.shipUp).applyQuaternion(this.bankQuat).normalize();

    this.camera.position.copy(this.currentPos);
    this.camera.up.copy(this.rolledUp);
    this.camera.lookAt(this.currentLookTarget);

    const titleFov = 54;
    this.currentFov += (titleFov - this.currentFov) * (1 - Math.exp(-3.5 * dt));
    if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
  }
}
