import * as THREE from 'three';
import type {
  ArenaBiome,
  ControlInput,
  FlightTuning,
  ManeuverType,
  PlayerState,
} from '../types';

const ORBITAL_SPAWN_POSITION = new THREE.Vector3(0, 32, 140);
const PLANETARY_SPAWN_POSITION = new THREE.Vector3(0, 115, 160);
const INITIAL_CRUISE_SPEED = 56;

const STICK_DEADZONE = 0.08;
const STICK_CURVE_EXPONENT = 1.35;

const LOOP_DURATION = 1.45;
const LOOP_BOOST_COST = 22;
const ROLL_DURATION = 0.56;
const ROLL_STRAFE_SPEED = 44;

const BOOST_DRAIN_PER_SEC = 28;
const BOOST_REGEN_PER_SEC = 18;
const BOOST_REGEN_DELAY = 0.6;
const BOOST_MIN_START_ENERGY = 4;
const BOOST_DEPLETED_RECOVER_ENERGY = 14;

const DRIFT_DRAG_PER_SEC = 0.75;
const DRIFT_TURN_MULTIPLIER = 2.35;
const DRIFT_SURGE_DURATION = 0.52;
const APEX_SLINGSHOT_DURATION = 0.42;

const OCEAN_FLOOR_Y = 14;
const OCEAN_CUSHION_Y = 25;
const LOW_ALTITUDE_WARNING_Y = 32;
const PLANETARY_CEILING_SOFT_Y = 610;
const PLANETARY_CEILING_Y = 650;
const TERRAIN_PUSHOUT_MARGIN = 5.5;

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
 * Smoothstep easing for crisp 0.56s axial barrel rolls.
 */
function smoothstep(u: number): number {
  const t = clamp(u, 0, 1);
  return t * t * (3 - 2 * t);
}

export function createInitialPlayerState(): PlayerState {
  return {
    position: ORBITAL_SPAWN_POSITION.clone(),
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

    // Always-available FPS Arsenal
    missileAmmo: 12,
    maxMissileAmmo: 12,
    missileCooldown: 0,
    activeSpecial: 'limpet',
    limpetAmmo: 4,
    maxLimpetAmmo: 4,
    empCooldown: 0,
    empMaxCooldown: 6,
    bombAmmo: 4,
    maxBombAmmo: 4,

    // Active Thermal Vent (Gears-style Active Reload)
    laserHeat: 0,
    laserOverheated: false,
    ventZoneMin: 0.62,
    ventZoneMax: 0.84,
    ventWindowActive: false,
    overchargeTimer: 0,
    ventFeedback: 'none',
    ventFeedbackTimer: 0,

    // Hold-to-Paint Multi-Lock Swarm Missiles
    isPaintingMissiles: false,
    paintedTargetIds: [],
    maxPaintLocks: 4,
    lockTargetId: null,
    lockProgress: 0,

    // Ship Mind "Grid-Time" Overclock
    mindSync: 35,
    gridTimeActive: false,
    gridTimeRemaining: 0,

    // Maneuvers, Corner Speed & Kinetic Drift-Flip
    activeManeuver: 'none',
    maneuverProgress: 0,
    drifting: false,
    driftEnergy: 0,
    cornerSpeedFactor: 0,
    isApexTurning: false,
    gForce: 1.0,
    sFoilOpen: 1,
    bankAngle: 0,

    // Planetary altitude telemetry
    altitude: ORBITAL_SPAWN_POSITION.y,
    lowAltitudeWarning: false,

    // Combat & Defensive feedback
    damageFlash: 0,
    shieldFlash: 0,
    repairFlash: 0,
    perfectDeflectTimer: 0,
    hitstopTimer: 0,
    hitConfirmTimer: 0,
    killConfirmTimer: 0,
    threatIncoming: false,
    banditOnSix: false,
    calloutText: '',
    calloutColor: 'cyan',
    calloutTimer: 0,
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

  // Kinetic Drift-Flip inertia & snap-out surge state
  private readonly driftVelocity = new THREE.Vector3();
  private wasDrifting = false;
  private driftSnapBlend = 0;
  private driftSurgeTimer = 0;

  // Corner Speed apex turn charge & slingshot exit surge state
  private apexCharge = 0;
  private apexSlingshotTimer = 0;

  // Planetary dive/climb gravity energy bonus
  private gravitySpeedBonus = 0;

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
  private readonly terrainPush = new THREE.Vector3();
  private readonly pushNormal = new THREE.Vector3();
  private readonly desiredForward = new THREE.Vector3();
  private readonly cushionQuat = new THREE.Quaternion();

  public reset(state: PlayerState, arena?: ArenaBiome): void {
    const spawn = arena === 'planetary' ? PLANETARY_SPAWN_POSITION : ORBITAL_SPAWN_POSITION;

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

    this.driftVelocity.set(0, 0, -INITIAL_CRUISE_SPEED);
    this.wasDrifting = false;
    this.driftSnapBlend = 0;
    this.driftSurgeTimer = 0;
    this.apexCharge = 0;
    this.apexSlingshotTimer = 0;
    this.gravitySpeedBonus = 0;

    state.position.copy(spawn);
    state.quaternion.identity();
    state.velocity.set(0, 0, -INITIAL_CRUISE_SPEED);
    state.angularVelocity.set(0, 0, 0);
    state.speed = INITIAL_CRUISE_SPEED;
    state.throttle = 1.0;
    state.boostEnergy = 100;
    state.activeManeuver = 'none';
    state.maneuverProgress = 0;
    state.drifting = false;
    state.driftEnergy = 0;
    state.cornerSpeedFactor = 0;
    state.isApexTurning = false;
    state.gForce = 1.0;
    state.sFoilOpen = 1;
    state.bankAngle = 0;
    state.altitude = Math.max(0, spawn.y);
    state.lowAltitudeWarning = false;
    state.missileCooldown = 0;
    state.banditOnSix = false;
  }

  public update(
    dt: number,
    realDt: number,
    state: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    arenaCenter: THREE.Vector3,
    terrainPushout?: (pos: THREE.Vector3, margin: number, outPush: THREE.Vector3) => boolean,
  ): { outOfBounds: boolean; maneuverStarted: ManeuverType | null; driftStarted: boolean } {
    const safeDt = clamp(dt, 0.0001, 0.05);
    const safeRealDt = clamp(realDt, 0.0001, 0.05);
    // During Grid-Time, player turning uses a blend of world dt & realDt for razor-sharp slow-mo aiming
    const turnDt = state.gridTimeActive ? THREE.MathUtils.lerp(safeDt, safeRealDt, 0.72) : safeDt;

    let maneuverStarted: ManeuverType | null = null;
    let driftStarted = false;

    if (this.maneuverCooldown > 0) {
      this.maneuverCooldown = Math.max(0, this.maneuverCooldown - safeDt);
    }
    if (this.driftSurgeTimer > 0) {
      this.driftSurgeTimer = Math.max(0, this.driftSurgeTimer - safeDt);
    }
    if (this.apexSlingshotTimer > 0) {
      this.apexSlingshotTimer = Math.max(0, this.apexSlingshotTimer - safeDt);
    }

    // Input shaping: deadzone + exponential precision curve + ultra-snappy smoothing
    const targetStickX = shapeStickAxis(clamp(input.stickX, -1, 1));
    const targetStickY = shapeStickAxis(clamp(input.stickY, -1, 1));
    const stickAlpha = 1 - Math.exp(-20 * turnDt);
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

    // Slamming boost always breaks out of a Kinetic Drift-Flip cleanly
    const canBoost =
      input.boost &&
      (!input.brake || this.wasDrifting || (tuning.mechanics.driftFlip && input.drift)) &&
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

    // Kinetic Drift-Flip state machine
    const driftAllowed =
      tuning.mechanics.driftFlip && !canBoost && state.activeManeuver !== 'loop';
    const currentDriftSpeed = this.driftVelocity.length();
    const driftRequested =
      driftAllowed &&
      (this.wasDrifting
        ? (input.drift || input.brake) && currentDriftSpeed > tuning.brakeSpeed * 0.55
        : (input.drift && state.speed > tuning.cruiseSpeed * 0.78) ||
          (input.brake && state.speed > tuning.cruiseSpeed * 1.08));

    const isDrifting = driftRequested;

    if (isDrifting && !this.wasDrifting) {
      driftStarted = true;
      this.driftVelocity.copy(state.velocity);
      const entrySpeed = this.driftVelocity.length();
      const minDriftSpeed = tuning.cruiseSpeed * 0.92;
      if (entrySpeed < 1) {
        this.forward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
        this.driftVelocity.copy(this.forward).multiplyScalar(Math.max(state.speed, minDriftSpeed));
      } else if (entrySpeed < minDriftSpeed) {
        this.driftVelocity.multiplyScalar(minDriftSpeed / entrySpeed);
      }
      this.driftSnapBlend = 0;
      this.driftSurgeTimer = 0;
    } else if (!isDrifting && this.wasDrifting) {
      // Released drift or slammed boost: smoothly snap velocity back into new nose heading with surge!
      this.driftSnapBlend = 1.0;
      this.driftSurgeTimer = DRIFT_SURGE_DURATION;
    }
    this.wasDrifting = isDrifting;
    state.drifting = isDrifting;

    const targetDriftEnergy = isDrifting ? 1.0 : 0.0;
    const driftEnergyRate = isDrifting ? 11.0 : 5.5;
    state.driftEnergy += (targetDriftEnergy - state.driftEnergy) * (1 - Math.exp(-driftEnergyRate * safeRealDt));

    // When driftFlip is toggled off (or moving too slowly to drift), drift/brake acts as a clean airbrake
    const isBraking =
      !isDrifting &&
      (input.brake || input.drift) &&
      !canBoost &&
      state.activeManeuver !== 'loop';

    // Apex Slingshot Exit Surge: punching BST right after carving an apex turn unleashes an instant exit kick
    if (canBoost && this.apexCharge > 0.32 && !isDrifting) {
      this.apexSlingshotTimer = APEX_SLINGSHOT_DURATION;
      this.apexCharge = 0;
    }

    // Current ship basis vectors before integration
    this.forward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
    this.right.copy(LOCAL_RIGHT).applyQuaternion(state.quaternion).normalize();
    this.localUp.copy(LOCAL_UP).applyQuaternion(state.quaternion).normalize();

    // Speed dynamics
    let targetSpeed = tuning.cruiseSpeed;
    let speedResponse = 3.4;

    if (state.activeManeuver === 'loop') {
      const u = clamp(this.maneuverElapsed / LOOP_DURATION, 0, 1);
      // Surge on climb entry, thrilling float at inverted apex, accelerate through the dive-out
      const entryBoost = Math.sin(Math.PI * Math.min(1, u * 2.2)) * (tuning.cruiseSpeed * 0.36);
      const apexDip = -Math.sin(Math.PI * u) * (tuning.cruiseSpeed * 0.22);
      const diveSurge =
        u > 0.55 ? Math.sin(((u - 0.55) / 0.45) * Math.PI) * (tuning.cruiseSpeed * 0.48) : 0;
      targetSpeed = clamp(
        Math.max(this.loopEntrySpeed, tuning.cruiseSpeed * 1.12) + entryBoost + apexDip + diveSurge,
        tuning.cruiseSpeed * 0.85,
        tuning.boostSpeed * 1.08,
      );
      speedResponse = 5.0;
    } else if (canBoost) {
      targetSpeed = tuning.boostSpeed;
      speedResponse = 5.4;
    } else if (isBraking) {
      targetSpeed = tuning.brakeSpeed;
      speedResponse = 6.4;
    }

    // Juicy post-drift snap-out acceleration surge
    if (this.driftSurgeTimer > 0 && !isDrifting && !isBraking) {
      const surgeRatio = this.driftSurgeTimer / DRIFT_SURGE_DURATION;
      const surgeBoost = canBoost
        ? (tuning.boostSpeed - tuning.cruiseSpeed) * 0.26 * surgeRatio
        : (tuning.boostSpeed - tuning.cruiseSpeed) * 0.34 * surgeRatio;
      targetSpeed += surgeBoost;
      speedResponse = Math.max(speedResponse, 6.8);
    }

    // Apex Slingshot Exit Surge: punchy +18% acceleration kick on boost exit out of a corner-speed turn
    if (this.apexSlingshotTimer > 0 && !isDrifting && !isBraking) {
      const slingshotRatio = this.apexSlingshotTimer / APEX_SLINGSHOT_DURATION;
      targetSpeed += (tuning.boostSpeed - tuning.cruiseSpeed) * 0.16 * slingshotRatio;
      speedResponse = Math.max(speedResponse, 8.2);
    }

    // Planetary gravity energy: diving accelerates smoothly up to +38%, steep climbs bleed speed
    if (tuning.arena === 'planetary' && !isDrifting) {
      const diveFactor = -this.forward.y; // +1 straight down, -1 straight up
      const gAccel = diveFactor * 28 * safeDt;
      this.gravitySpeedBonus += gAccel;
      this.gravitySpeedBonus *= Math.exp(-0.85 * safeDt);
      const maxDiveBonus = targetSpeed * 0.38;
      const maxClimbPenalty = -targetSpeed * 0.22;
      this.gravitySpeedBonus = clamp(this.gravitySpeedBonus, maxClimbPenalty, maxDiveBonus);
      targetSpeed = clamp(
        targetSpeed + this.gravitySpeedBonus,
        tuning.brakeSpeed * 0.72,
        tuning.boostSpeed * 1.38,
      );
    } else {
      this.gravitySpeedBonus *= Math.exp(-2.8 * safeDt);
    }

    if (isDrifting) {
      // Preserve momentum direction with gentle drag while flipping the nose
      this.driftVelocity.multiplyScalar(Math.exp(-DRIFT_DRAG_PER_SEC * safeDt));
      if (tuning.arena === 'planetary') {
        this.driftVelocity.y -= 4.5 * safeDt;
      }
      state.speed = this.driftVelocity.length();
    } else {
      state.speed += (targetSpeed - state.speed) * (1 - Math.exp(-speedResponse * safeDt));
    }

    // Dynamic Corner Speed Turn-Fighting Curve:
    // Peak razor-tight 1.68x turn rate in the BRK/corner sweet spot, crisp 1.0x at cruise,
    // smoothly widening to 0.56x heavy-G arc at full afterburner boost.
    const cornerCenter = tuning.brakeSpeed + (tuning.cruiseSpeed - tuning.brakeSpeed) * 0.44;
    const cornerHalfWidth = Math.max(8, (tuning.cruiseSpeed - tuning.brakeSpeed) * 0.38);
    let cornerSpeedFactor = clamp(
      Math.exp(-Math.pow((state.speed - cornerCenter) / cornerHalfWidth, 2.0)),
      0,
      1,
    );
    if (isBraking && state.speed <= cornerCenter + 4) {
      cornerSpeedFactor = Math.max(cornerSpeedFactor, 0.88);
    }

    const boostRatio = clamp(
      (state.speed - tuning.cruiseSpeed) / Math.max(1, tuning.boostSpeed - tuning.cruiseSpeed),
      0,
      1,
    );
    const overspeedPenalty = 1.0 - 0.44 * Math.pow(boostRatio, 0.85);
    const cruiseCornerBaseline = Math.exp(
      -Math.pow((tuning.cruiseSpeed - cornerCenter) / cornerHalfWidth, 2.0),
    );
    const cornerTurnBlend =
      state.speed <= tuning.cruiseSpeed
        ? clamp(
            (cornerSpeedFactor - cruiseCornerBaseline) / Math.max(0.001, 1 - cruiseCornerBaseline),
            0,
            1,
          )
        : 0;
    const speedTurnMult =
      state.speed <= tuning.cruiseSpeed
        ? THREE.MathUtils.lerp(1.0, 1.68, cornerTurnBlend)
        : overspeedPenalty;
    const turnMultiplier = isDrifting ? DRIFT_TURN_MULTIPLIER : speedTurnMult;

    const smoothedStickMag = Math.hypot(this.smoothedStickX, this.smoothedStickY);
    const isApexTurning =
      !isDrifting &&
      cornerSpeedFactor > 0.56 &&
      smoothedStickMag > 0.34 &&
      state.activeManeuver === 'none';

    if (isApexTurning && !canBoost && this.apexSlingshotTimer <= 0) {
      this.apexCharge = Math.min(1, this.apexCharge + safeDt * 1.45);
    } else {
      this.apexCharge = Math.max(0, this.apexCharge - safeDt * 0.65);
    }

    state.cornerSpeedFactor = cornerSpeedFactor;
    state.isApexTurning = isApexTurning;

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
    state.sFoilOpen += (targetSFoil - state.sFoilOpen) * (1 - Math.exp(-5.0 * safeRealDt));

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
      this.omega.set(dPitch, yawRate * turnDt, 0);
      const angle = this.omega.length();
      if (angle > 1e-6) {
        this.omegaAxis.copy(this.omega).divideScalar(angle);
        this.deltaQuat.setFromAxisAngle(this.omegaAxis, angle);
        state.quaternion.multiply(this.deltaQuat).normalize();
      }

      // Relax visual wings level during the loop
      state.bankAngle += (0 - state.bankAngle) * (1 - Math.exp(-8 * turnDt));

      // Peak G-force up to 7.5G at the inverted apex
      const apexBell = Math.pow(Math.sin(Math.PI * nextU), 1.15);
      targetGForce = 1.0 + 6.5 * apexBell;

      if (nextU >= 1) {
        state.activeManeuver = 'none';
        state.maneuverProgress = 0;
        this.maneuverCooldown = state.boostEnergy < 10 ? 0.75 : 0.35;
      }
    } else {
      // Standard pure-quaternion free-flight (active also during barrel rolls & drift-flips)
      // Standardized input: stickY +1 = UP, -1 = DOWN.
      // invertY false (arcade): stickY +1 pitches nose UP (+X rotation).
      // invertY true (flight-sim): stickY -1 pitches nose UP (+X rotation).
      const pitchInput = tuning.invertY ? -this.smoothedStickY : this.smoothedStickY;

      pitchRate = pitchInput * tuning.pitchSensitivity * turnMultiplier;
      yawRate = -this.smoothedStickX * tuning.yawSensitivity * turnMultiplier;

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

          if (
            isNearNeutral &&
            state.activeManeuver === 'none' &&
            !isActivelyClimbingInverted &&
            !isDrifting
          ) {
            // Gentle horizon auto-leveling when stick is neutral
            const levelRate = clamp(
              -currentRollZ * tuning.autoLevelStrength * 1.85 * horizFactor,
              -2.6,
              2.6,
            );
            rollRate += levelRate;
          } else if (
            Math.abs(this.smoothedStickX) > 0.04 &&
            cosRoll > 0.2 &&
            Math.abs(pitchInput) < 0.72
          ) {
            // Gentle real roll coupling into turns for crisp carving feel (bounded so it never spins)
            const targetCarveRoll =
              -this.smoothedStickX * Math.min(0.28, 0.22 * tuning.bankStrength);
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
        this.deltaQuat.setFromAxisAngle(this.omegaAxis, omegaMag * turnDt);
        state.quaternion.multiply(this.deltaQuat).normalize();
      }

      // Barrel Roll: crisp 0.56s 360° axial spin + snappy lateral evasion strafe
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
        // Speed-coupled crisp visual banking roll (+16% extra carve tilt during apex turns)
        const speedBankScale = isDrifting
          ? 1.18
          : clamp(state.speed / Math.max(1, tuning.cruiseSpeed), 0.72, 1.25);
        const apexBankBoost = isApexTurning ? 1.16 : 1.0;
        const targetBank = clamp(
          -this.smoothedStickX * tuning.bankStrength * speedBankScale * apexBankBoost,
          -1.45,
          1.45,
        );
        state.bankAngle += (targetBank - state.bankAngle) * (1 - Math.exp(-9.5 * turnDt));
      }

      // Dynamic arcade G-force telemetry (with extra stomach-drop weight in apex turns)
      const turnRate = Math.hypot(pitchRate, yawRate);
      const longitudinalAccel = (state.speed - this.prevSpeed) / safeDt;
      targetGForce =
        1.0 +
        (state.speed * turnRate) / 48 +
        Math.max(0, longitudinalAccel) / 42 +
        (isDrifting ? 0.85 : 0) +
        (isApexTurning ? 1.45 * cornerSpeedFactor : 0) +
        (state.activeManeuver !== 'none' ? 2.4 * Math.sin(Math.PI * state.maneuverProgress) : 0);
    }

    // Soft Arena Leash so player never drifts away into empty space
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

    // Planetary ocean floor & ceiling gentle aerodynamic nose cushion before integrating velocity
    this.forward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
    if (tuning.arena === 'planetary' && state.activeManeuver !== 'loop') {
      if (state.position.y < OCEAN_CUSHION_Y && this.forward.y < -0.02) {
        const proximity = clamp(
          (OCEAN_CUSHION_Y - state.position.y) / (OCEAN_CUSHION_Y - OCEAN_FLOOR_Y),
          0,
          1,
        );
        this.desiredForward.set(this.forward.x, 0.08, this.forward.z);
        if (this.desiredForward.lengthSq() > 1e-5) {
          this.desiredForward.normalize();
          const liftAlpha = clamp((1.6 + proximity * proximity * 7.5) * safeDt, 0, 0.45);
          this.cushionQuat.setFromUnitVectors(this.forward, this.desiredForward);
          this.cushionQuat.slerpQuaternions(this.identityQuat, this.cushionQuat, liftAlpha);
          state.quaternion.premultiply(this.cushionQuat).normalize();
        }
      } else if (state.position.y > PLANETARY_CEILING_SOFT_Y && this.forward.y > 0.04) {
        const ceilingProx = clamp(
          (state.position.y - PLANETARY_CEILING_SOFT_Y) /
            (PLANETARY_CEILING_Y - PLANETARY_CEILING_SOFT_Y),
          0,
          1,
        );
        this.desiredForward.set(this.forward.x, -0.06, this.forward.z);
        if (this.desiredForward.lengthSq() > 1e-5) {
          this.desiredForward.normalize();
          const pushDownAlpha = clamp((1.2 + ceilingProx * 4.5) * safeDt, 0, 0.35);
          this.cushionQuat.setFromUnitVectors(this.forward, this.desiredForward);
          this.cushionQuat.slerpQuaternions(this.identityQuat, this.cushionQuat, pushDownAlpha);
          state.quaternion.premultiply(this.cushionQuat).normalize();
        }
      }
    }

    // Recompute basis after final orientation update and integrate velocity + position
    this.forward.copy(LOCAL_FORWARD).applyQuaternion(state.quaternion).normalize();
    this.right.copy(LOCAL_RIGHT).applyQuaternion(state.quaternion).normalize();

    if (isDrifting) {
      state.velocity.copy(this.driftVelocity);
    } else if (this.driftSnapBlend > 0.005) {
      this.driftSnapBlend *= Math.exp(-7.5 * safeDt);
      this.driftVelocity.multiplyScalar(Math.exp(-2.2 * safeDt));
      state.velocity
        .copy(this.forward)
        .multiplyScalar(state.speed)
        .lerp(this.driftVelocity, this.driftSnapBlend);
    } else {
      this.driftSnapBlend = 0;
      state.velocity.copy(this.forward).multiplyScalar(state.speed);
    }

    if (lateralStrafeSpeed !== 0) {
      state.velocity.addScaledVector(this.right, lateralStrafeSpeed);
    }

    state.position.addScaledVector(state.velocity, safeDt);

    // Planetary ocean floor & ceiling safety clamps
    if (tuning.arena === 'planetary') {
      if (state.position.y < OCEAN_FLOOR_Y) {
        state.position.y = OCEAN_FLOOR_Y;
        if (state.velocity.y < 0) state.velocity.y = 0;
        if (this.driftVelocity.y < 0) this.driftVelocity.y = 0;
      } else if (state.position.y > PLANETARY_CEILING_Y) {
        state.position.y = PLANETARY_CEILING_Y;
        if (state.velocity.y > 0) state.velocity.y = 0;
        if (this.driftVelocity.y > 0) this.driftVelocity.y = 0;
      }
    }

    // Terrain spire avoidance (canyon walls & coastal monoliths)
    if (terrainPushout) {
      this.terrainPush.set(0, 0, 0);
      if (terrainPushout(state.position, TERRAIN_PUSHOUT_MARGIN, this.terrainPush)) {
        state.position.add(this.terrainPush);
        const pushLen = this.terrainPush.length();
        if (pushLen > 1e-5) {
          this.pushNormal.copy(this.terrainPush).divideScalar(pushLen);

          // Softly deflect velocity tangent to the cliff
          const velIntoCliff = state.velocity.dot(this.pushNormal);
          if (velIntoCliff < 0) {
            state.velocity.addScaledVector(this.pushNormal, -velIntoCliff * 1.12);
          }
          if (isDrifting) {
            const driftIntoCliff = this.driftVelocity.dot(this.pushNormal);
            if (driftIntoCliff < 0) {
              this.driftVelocity.addScaledVector(this.pushNormal, -driftIntoCliff * 1.12);
            }
          }

          // Gently steer ship nose tangent to cliff so scraping canyon walls feels silky
          const noseIntoCliff = this.forward.dot(this.pushNormal);
          if (noseIntoCliff < -0.05 && state.activeManeuver !== 'loop') {
            this.desiredForward
              .copy(this.forward)
              .addScaledVector(this.pushNormal, -noseIntoCliff + 0.12);
            if (this.desiredForward.lengthSq() > 1e-5) {
              this.desiredForward.normalize();
              this.cushionQuat.setFromUnitVectors(this.forward, this.desiredForward);
              this.cushionQuat.slerpQuaternions(
                this.identityQuat,
                this.cushionQuat,
                clamp(8.0 * safeDt, 0, 0.35),
              );
              state.quaternion.premultiply(this.cushionQuat).normalize();
            }
          }
        }
      }
    }

    // Hard outer sphere clamp as an absolute safety net
    this.toCenter.subVectors(state.position, arenaCenter);
    const postDist = this.toCenter.length();
    if (postDist > ARENA_HARD_RADIUS) {
      this.toCenter.multiplyScalar(ARENA_HARD_RADIUS / postDist);
      state.position.copy(arenaCenter).add(this.toCenter);
    }

    // Planetary altitude telemetry
    state.altitude = Math.max(0, state.position.y);
    state.lowAltitudeWarning =
      tuning.arena === 'planetary' &&
      state.position.y < LOW_ALTITUDE_WARNING_Y &&
      (state.velocity.y < -0.5 || this.forward.y < -0.06 || state.position.y < OCEAN_FLOOR_Y + 2.5);

    // Record angular velocity & smoothed G-force
    state.angularVelocity.set(pitchRate, yawRate, rollRate);
    const clampedG = clamp(targetGForce, 0.5, 8.0);
    state.gForce += (clampedG - state.gForce) * (1 - Math.exp(-8.5 * safeDt));
    this.prevSpeed = state.speed;

    return { outOfBounds, maneuverStarted, driftStarted };
  }
}
