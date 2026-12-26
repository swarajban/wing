import * as THREE from 'three';
import type { ControlInput, FlightTuning, ManeuverType, PlayerState } from '../types';

const SPAWN_POSITION = new THREE.Vector3(0, 18, 120);
const INITIAL_CRUISE_SPEED = 84;

const STICK_DEADZONE = 0.08;
const STICK_CURVE_EXPONENT = 1.35;

const LOOP_DURATION = 1.45;
const LOOP_BOOST_COST = 22;
const ROLL_DURATION = 0.58;
const ROLL_STRAFE_SPEED = 54;

const BOOST_DRAIN_PER_SEC = 28;
const BOOST_REGEN_PER_SEC = 18;
const BOOST_REGEN_DELAY = 0.6;
const BOOST_MIN_START_ENERGY = 4;
const BOOST_DEPLETED_RECOVER_ENERGY = 14;

const ARENA_WARNING_RADIUS = 1650;
const ARENA_LEASH_RADIUS = 1950;
const ARENA_HARD_RADIUS = 2600;

const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);
const LOCAL_UP = new THREE.Vector3(0, 1, 0);
const WORLD_UP = new THREE.Vector3(0, 1, 0);

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function shapeStickAxis(raw: number): number {
  const abs = Math.abs(raw);
  if (abs <= STICK_DEADZONE) return 0;
  const normalized = Math.min(1, (abs - STICK_DEADZONE) / (1 - STICK_DEADZONE));
  return Math.sign(raw) * Math.pow(normalized, STICK_CURVE_EXPONENT);
}

/**
 * Exact raised-cosine cumulative angle for a 360° vertical loop.
 * Integral of 2*PI*(1 - cos(2*PI*u)) over [0, u] = 2*PI*u - sin(2*PI*u).
 * Guarantees zero jerk at start/end and an exact 2*PI rotation at u = 1.
 */
function loopAngleAt(u: number): number {
  const t = clamp(u, 0, 1);
  return Math.PI * 2 * t - Math.sin(Math.PI * 2 * t);
}

/**
 * Smoothstep easing for crisp 0.58s axial barrel rolls.
 */
function smoothstep(u: number): number {
  const t = clamp(u, 0, 1);
  return t * t * (3 - 2 * t);
}

export function createInitialPlayerState(): PlayerState {
  return {
    position: SPAWN_POSITION.clone(),
    quaternion: new THREE.Quaternion(),
    velocity: new THREE.Vector3(0, 0, -INITIAL_CRUISE_SPEED),
    angularVelocity: new THREE.Vector3(0, 0, 0),
    speed: INITIAL_CRUISE_SPEED,
    throttle: 1.0,
    boostEnergy: 100,
    shield: 100,
    maxShield: 100,
    shieldRegenDelay: 0,
    shieldRecharging: false,
    hull: 100,
    maxHull: 100,
    activeWeapon: 'laser',
    missileAmmo: 12,
    maxMissileAmmo: 12,
    bombAmmo: 4,
    maxBombAmmo: 4,
    laserHeat: 0,
    laserOverheated: false,
    lockTargetId: null,
    lockProgress: 0,
    activeManeuver: 'none',
    maneuverProgress: 0,
    gForce: 1.0,
    sFoilOpen: 1,
    bankAngle: 0,
    damageFlash: 0,
    shieldFlash: 0,
    repairFlash: 0,
    hitConfirmTimer: 0,
    killConfirmTimer: 0,
  };
}

export class FlightController {
  private smoothedStickX = 0;
  private smoothedStickY = 0;
  private maneuverElapsed = 0;
  private maneuverCooldown = 0;
  private rollDir: -1 | 1 = 1;
  private rollStartBank = 0;
  private loopEntrySpeed = INITIAL_CRUISE_SPEED;

  private boostRegenTimer = 0;
  private boostDepleted = false;
  private prevSpeed = INITIAL_CRUISE_SPEED;

  // Scratch objects to avoid per-frame allocations in the flight loop
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly localUp = new THREE.Vector3();
  private readonly horizonRight = new THREE.Vector3();
  private readonly horizonUp = new THREE.Vector3();
  private readonly omega = new THREE.Vector3();
  private readonly omegaAxis = new THREE.Vector3();
  private readonly deltaQuat = new THREE.Quaternion();
  private readonly toCenter = new THREE.Vector3();
  private readonly dirToCenter = new THREE.Vector3();
  private readonly leashQuat = new THREE.Quaternion();
  private readonly identityQuat = new THREE.Quaternion();

  public reset(state: PlayerState): void {
    this.smoothedStickX = 0;
    this.smoothedStickY = 0;
    this.maneuverElapsed = 0;
    this.maneuverCooldown = 0;
    this.rollDir = 1;
    this.rollStartBank = 0;
    this.loopEntrySpeed = INITIAL_CRUISE_SPEED;
    this.boostRegenTimer = 0;
    this.boostDepleted = false;
    this.prevSpeed = INITIAL_CRUISE_SPEED;

    state.position.copy(SPAWN_POSITION);
    state.quaternion.identity();
    state.velocity.set(0, 0, -INITIAL_CRUISE_SPEED);
    state.angularVelocity.set(0, 0, 0);
    state.speed = INITIAL_CRUISE_SPEED;
    state.throttle = 1.0;
    state.boostEnergy = 100;
    state.activeManeuver = 'none';
    state.maneuverProgress = 0;
    state.gForce = 1.0;
    state.sFoilOpen = 1;
    state.bankAngle = 0;
  }

  public update(
    dt: number,
    state: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    arenaCenter: THREE.Vector3,
  ): { outOfBounds: boolean; maneuverStarted: ManeuverType | null } {
    const safeDt = clamp(dt, 0.0001, 0.05);
    let maneuverStarted: ManeuverType | null = null;

    if (this.maneuverCooldown > 0) {
      this.maneuverCooldown = Math.max(0, this.maneuverCooldown - safeDt);
    }

    // Input shaping: deadzone + exponential precision curve + ultra-snappy smoothing
    const targetStickX = shapeStickAxis(clamp(input.stickX, -1, 1));
    const targetStickY = shapeStickAxis(clamp(input.stickY, -1, 1));
    const stickAlpha = 1 - Math.exp(-20 * safeDt);
    this.smoothedStickX += (targetStickX - this.smoothedStickX) * stickAlpha;
    this.smoothedStickY += (targetStickY - this.smoothedStickY) * stickAlpha;

    // Trigger stomach-drop maneuvers when idle and off cooldown
    if (state.activeManeuver === 'none' && this.maneuverCooldown <= 0) {
      if (input.triggerLoop) {
        state.activeManeuver = 'loop';
        state.maneuverProgress = 0;
        this.maneuverElapsed = 0;
        this.loopEntrySpeed = Math.max(state.speed, tuning.cruiseSpeed);
        if (state.boostEnergy >= LOOP_BOOST_COST) {
          state.boostEnergy = Math.max(0, state.boostEnergy - LOOP_BOOST_COST);
          this.boostRegenTimer = BOOST_REGEN_DELAY;
        } else if (state.boostEnergy > 0) {
          // Works anytime even with low energy, with a slightly longer cooldown afterward
          state.boostEnergy = Math.max(0, state.boostEnergy - Math.min(state.boostEnergy, 8));
          this.boostRegenTimer = BOOST_REGEN_DELAY;
        }
        maneuverStarted = 'loop';
      } else if (input.triggerRoll) {
        const chosenDir: -1 | 1 =
          input.stickX < -0.18 ? -1 : input.stickX > 0.18 ? 1 : input.rollDir;
        this.rollDir = chosenDir;
        this.rollStartBank = state.bankAngle;
        state.activeManeuver = chosenDir === -1 ? 'roll_left' : 'roll_right';
        state.maneuverProgress = 0;
        this.maneuverElapsed = 0;
        maneuverStarted = state.activeManeuver;
      }
    }

    // Throttle, boost energy & airbrake handling
    if (!input.boost) {
      this.boostDepleted = false;
    } else if (this.boostDepleted && state.boostEnergy >= BOOST_DEPLETED_RECOVER_ENERGY) {
      this.boostDepleted = false;
    }

    const canBoost =
      input.boost &&
      !input.brake &&
      !this.boostDepleted &&
      state.boostEnergy > BOOST_MIN_START_ENERGY;

    if (canBoost) {
      state.boostEnergy = Math.max(0, state.boostEnergy - BOOST_DRAIN_PER_SEC * safeDt);
      this.boostRegenTimer = BOOST_REGEN_DELAY;
      if (state.boostEnergy <= BOOST_MIN_START_ENERGY) {
        this.boostDepleted = true;
      }
    } else {
      if (this.boostRegenTimer > 0) {
        this.boostRegenTimer = Math.max(0, this.boostRegenTimer - safeDt);
      } else if (state.boostEnergy < 100) {
        state.boostEnergy = Math.min(100, state.boostEnergy + BOOST_REGEN_PER_SEC * safeDt);
      }
    }

    const isBraking = input.brake && !canBoost && state.activeManeuver !== 'loop';
    const brakeTurnBonus = isBraking ? 1.22 : 1.0;

    // Speed dynamics
    let targetSpeed = tuning.cruiseSpeed;
    let speedResponse = 3.4;

    if (state.activeManeuver === 'loop') {
      const u = clamp(this.maneuverElapsed / LOOP_DURATION, 0, 1);
      // Surge on climb entry, thrilling float at inverted apex, accelerate through the dive-out
      const entryBoost = Math.sin(Math.PI * Math.min(1, u * 2.2)) * 28;
      const apexDip = -Math.sin(Math.PI * u) * 16;
      const diveSurge = u > 0.55 ? Math.sin(((u - 0.55) / 0.45) * Math.PI) * 38 : 0;
      targetSpeed = clamp(
        Math.max(this.loopEntrySpeed, tuning.cruiseSpeed * 1.15) + entryBoost + apexDip + diveSurge,
        tuning.cruiseSpeed * 0.85,
        tuning.boostSpeed * 1.05,
      );
      speedResponse = 5.0;
    } else if (canBoost) {
      targetSpeed = tuning.boostSpeed;
      speedResponse = 5.4;
    } else if (isBraking) {
      targetSpeed = tuning.brakeSpeed;
      speedResponse = 6.4;
    }

    state.speed += (targetSpeed - state.speed) * (1 - Math.exp(-speedResponse * safeDt));

    // Normalized throttle: 0 (brake) .. 1.0 (cruise) .. 1.5 (boost)
    if (state.speed <= tuning.cruiseSpeed) {
      const span = Math.max(1, tuning.cruiseSpeed - tuning.brakeSpeed);
      state.throttle = clamp((state.speed - tuning.brakeSpeed) / span, 0, 1);
    } else {
      const span = Math.max(1, tuning.boostSpeed - tuning.cruiseSpeed);
      state.throttle = 1 + 0.5 * clamp((state.speed - tuning.cruiseSpeed) / span, 0, 1);
    }

    // S-Foils: tuck streamlined during afterburner boost, unfold to combat X-stance otherwise
    const targetSFoil = tuning.sFoilAutoOpen && canBoost ? 0.15 : 1.0;
    state.sFoilOpen += (targetSFoil - state.sFoilOpen) * (1 - Math.exp(-5.0 * safeDt));

    // Current ship basis vectors
    this.forward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
    this.right.copy(LOCAL_RIGHT).applyQuaternion(state.quaternion).normalize();
    this.localUp.copy(LOCAL_UP).applyQuaternion(state.quaternion).normalize();

    let pitchRate = 0;
    let yawRate = 0;
    let rollRate = 0;
    let lateralStrafeSpeed = 0;
    let targetGForce = 1.0;

    if (state.activeManeuver === 'loop') {
      // Exact 360° high-G vertical backflip loop
      const prevU = clamp(this.maneuverElapsed / LOOP_DURATION, 0, 1);
      this.maneuverElapsed += safeDt;
      const nextU = clamp(this.maneuverElapsed / LOOP_DURATION, 0, 1);
      state.maneuverProgress = nextU;

      const dPitch = loopAngleAt(nextU) - loopAngleAt(prevU);
      pitchRate = dPitch / safeDt;
      // Subtle pilot yaw trim stays responsive without derailing the loop
      yawRate = -this.smoothedStickX * tuning.yawSensitivity * 0.25;

      // Apply exact quaternion rotation around local X (+ tiny yaw)
      this.omega.set(dPitch, yawRate * safeDt, 0);
      const angle = this.omega.length();
      if (angle > 1e-6) {
        this.omegaAxis.copy(this.omega).divideScalar(angle);
        this.deltaQuat.setFromAxisAngle(this.omegaAxis, angle);
        state.quaternion.multiply(this.deltaQuat).normalize();
      }

      // Relax visual wings level during the loop
      state.bankAngle += (0 - state.bankAngle) * (1 - Math.exp(-8 * safeDt));

      // Peak G-force up to 7.5G at the inverted apex
      const apexBell = Math.pow(Math.sin(Math.PI * nextU), 1.15);
      targetGForce = 1.0 + 6.5 * apexBell;

      if (nextU >= 1) {
        state.activeManeuver = 'none';
        state.maneuverProgress = 0;
        this.maneuverCooldown = state.boostEnergy < 10 ? 0.75 : 0.35;
      }
    } else {
      // Standard pure-quaternion free-flight (active also during barrel rolls for seamless aiming)
      // Standardized input: stickY +1 = UP, -1 = DOWN.
      // invertY false (arcade): stickY +1 pitches nose UP (+X rotation).
      // invertY true (flight-sim): stickY -1 pitches nose UP (+X rotation).
      const pitchInput = tuning.invertY ? -this.smoothedStickY : this.smoothedStickY;

      pitchRate = pitchInput * tuning.pitchSensitivity * brakeTurnBonus;
      yawRate = -this.smoothedStickX * tuning.yawSensitivity * brakeTurnBonus;

      // Horizon roll measurement (fades smoothly to zero near vertical climbs/dives so zero gimbal flip)
      const verticalDot = Math.abs(this.forward.y);
      const horizFactor = clamp(1 - verticalDot * verticalDot * 1.45, 0, 1);

      if (horizFactor > 0.01) {
        this.horizonRight.crossVectors(this.forward, WORLD_UP);
        const hrLenSq = this.horizonRight.lengthSq();
        if (hrLenSq > 1e-6) {
          this.horizonRight.divideScalar(Math.sqrt(hrLenSq));
          this.horizonUp.crossVectors(this.horizonRight, this.forward).normalize();

          const cosRoll = clamp(this.localUp.dot(this.horizonUp), -1, 1);
          const sinRoll = clamp(this.localUp.dot(this.horizonRight), -1, 1);
          // Positive roll angle around local +Z tilts localUp toward -horizonRight (bank left)
          const currentRollZ = -Math.atan2(sinRoll, cosRoll);

          const stickMagnitude = Math.hypot(input.stickX, input.stickY);
          const isNearNeutral = stickMagnitude < 0.22;
          const isActivelyClimbingInverted = cosRoll < -0.15 && Math.abs(pitchInput) > 0.12;

          if (isNearNeutral && state.activeManeuver === 'none' && !isActivelyClimbingInverted) {
            // Gentle horizon auto-leveling when stick is neutral
            const levelRate = clamp(
              -currentRollZ * tuning.autoLevelStrength * 1.85 * horizFactor,
              -2.6,
              2.6,
            );
            rollRate += levelRate;
          } else if (Math.abs(this.smoothedStickX) > 0.04 && cosRoll > 0.2 && Math.abs(pitchInput) < 0.72) {
            // Gentle real roll coupling into turns for crisp carving feel (bounded so it never spins)
            const targetCarveRoll = -this.smoothedStickX * Math.min(0.28, 0.22 * tuning.bankStrength);
            const carveError = targetCarveRoll - currentRollZ;
            rollRate += clamp(carveError * 3.2 * horizFactor, -1.6, 1.6);
          }
        }
      }

      // Exponential-map quaternion integration on SO(3) — zero gimbal lock at any pitch/roll
      this.omega.set(pitchRate, yawRate, rollRate);
      const omegaMag = this.omega.length();
      if (omegaMag > 1e-6) {
        this.omegaAxis.copy(this.omega).divideScalar(omegaMag);
        this.deltaQuat.setFromAxisAngle(this.omegaAxis, omegaMag * safeDt);
        state.quaternion.multiply(this.deltaQuat).normalize();
      }

      // Barrel Roll: crisp 0.58s 360° axial spin + snappy lateral evasion strafe
      if (state.activeManeuver === 'roll_left' || state.activeManeuver === 'roll_right') {
        const prevU = clamp(this.maneuverElapsed / ROLL_DURATION, 0, 1);
        this.maneuverElapsed += safeDt;
        const nextU = clamp(this.maneuverElapsed / ROLL_DURATION, 0, 1);
        state.maneuverProgress = nextU;

        // roll_left (rollDir=-1) => +2*PI around +Z; roll_right (rollDir=+1) => -2*PI around +Z
        const rollSign = -this.rollDir;
        const prevSpin = smoothstep(prevU) * Math.PI * 2 * rollSign;
        const nextSpin = smoothstep(nextU) * Math.PI * 2 * rollSign;
        const spinRate = (nextSpin - prevSpin) / safeDt;

        state.bankAngle = this.rollStartBank + nextSpin;
        rollRate = spinRate;

        // Snappy lateral evasion strafe impulse
        lateralStrafeSpeed = this.rollDir * ROLL_STRAFE_SPEED * Math.sin(Math.PI * nextU);

        if (nextU >= 1) {
          // Wrap cleanly mod 2*PI so visual bank resumes without any jump
          state.bankAngle -= Math.PI * 2 * rollSign;
          state.activeManeuver = 'none';
          state.maneuverProgress = 0;
          this.maneuverCooldown = 0.22;
        }
      } else {
        // Speed-coupled crisp visual banking roll
        const speedBankScale = clamp(state.speed / Math.max(1, tuning.cruiseSpeed), 0.72, 1.25);
        const targetBank = clamp(
          -this.smoothedStickX * tuning.bankStrength * speedBankScale,
          -1.45,
          1.45,
        );
        state.bankAngle += (targetBank - state.bankAngle) * (1 - Math.exp(-9.5 * safeDt));
      }

      // Dynamic arcade G-force telemetry
      const turnRate = Math.hypot(pitchRate, yawRate);
      const longitudinalAccel = (state.speed - this.prevSpeed) / safeDt;
      targetGForce =
        1.0 +
        (state.speed * turnRate) / 56 +
        Math.max(0, longitudinalAccel) / 48 +
        (state.activeManeuver !== 'none' ? 2.4 * Math.sin(Math.PI * state.maneuverProgress) : 0);
    }

    // Soft Orbital Arena Leash so player never drifts away into empty space
    this.toCenter.subVectors(arenaCenter, state.position);
    const distFromCenter = this.toCenter.length();
    const outOfBounds = distFromCenter > ARENA_WARNING_RADIUS;

    if (distFromCenter > ARENA_LEASH_RADIUS && state.activeManeuver !== 'loop') {
      this.dirToCenter.copy(this.toCenter).divideScalar(distFromCenter);
      this.forward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
      const alignment = this.forward.dot(this.dirToCenter);

      if (alignment < 0.995) {
        const excess = clamp((distFromCenter - ARENA_LEASH_RADIUS) / 400, 0, 1);
        const steerAlpha = clamp((0.85 + excess * 2.2) * safeDt, 0, 0.35);
        // Handle exact opposite vector gracefully
        if (alignment < -0.999) {
          this.leashQuat.setFromAxisAngle(WORLD_UP, Math.PI * steerAlpha);
        } else {
          this.leashQuat.setFromUnitVectors(this.forward, this.dirToCenter);
          this.leashQuat.slerpQuaternions(this.identityQuat, this.leashQuat, steerAlpha);
        }
        state.quaternion.premultiply(this.leashQuat).normalize();
      }
    }

    // Recompute basis after final orientation update and integrate position
    this.forward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
    this.right.copy(LOCAL_RIGHT).applyQuaternion(state.quaternion).normalize();

    state.velocity.copy(this.forward).multiplyScalar(state.speed);
    if (lateralStrafeSpeed !== 0) {
      state.velocity.addScaledVector(this.right, lateralStrafeSpeed);
    }

    state.position.addScaledVector(state.velocity, safeDt);

    // Hard outer sphere clamp as an absolute safety net
    this.toCenter.subVectors(state.position, arenaCenter);
    const postDist = this.toCenter.length();
    if (postDist > ARENA_HARD_RADIUS) {
      this.toCenter.multiplyScalar(ARENA_HARD_RADIUS / postDist);
      state.position.copy(arenaCenter).add(this.toCenter);
    }

    // Record angular velocity & smoothed G-force
    state.angularVelocity.set(pitchRate, yawRate, rollRate);
    const clampedG = clamp(targetGForce, 0.5, 8.0);
    state.gForce += (clampedG - state.gForce) * (1 - Math.exp(-8.5 * safeDt));
    this.prevSpeed = state.speed;

    return { outOfBounds, maneuverStarted };
  }
}
