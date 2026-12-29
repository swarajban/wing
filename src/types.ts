import * as THREE from 'three';

export type FlightPresetId = 'starfox' | 'rogue' | 'ace' | 'heavy';
export type SpecialWeaponType = 'limpet' | 'emp' | 'bomb';
export type ArenaBiome = 'orbital' | 'planetary';
export type GameMode = 'duel' | 'mission1' | 'sandbox';
export type MissionPhase = 'title' | 'active' | 'victory' | 'defeat';
export type ManeuverType = 'none' | 'loop' | 'roll_left' | 'roll_right';
export type GraphicsQuality = 'high' | 'ultra' | 'performance';

export interface MechanicsToggles {
  activeVent: boolean;
  swarmPaint: boolean;
  perfectDeflect: boolean;
  gridTime: boolean;
  driftFlip: boolean;
  fpsSpecials: boolean;
}

export interface FlightTuning {
  preset: FlightPresetId;
  arena: ArenaBiome;
  pitchSensitivity: number;   // rad/s at full stick (1.0 - 3.0)
  yawSensitivity: number;     // rad/s at full stick (0.9 - 2.6)
  cruiseSpeed: number;        // units/s (38 - 105)
  boostSpeed: number;         // units/s (95 - 200)
  brakeSpeed: number;         // units/s (16 - 45)
  bankStrength: number;       // roll angle induced by turning (0.4 - 1.5)
  autoLevelStrength: number;  // horizon leveling strength when neutral (0 - 3.0)
  cameraDistance: number;     // chase distance behind ship (11 - 24)
  cameraHeight: number;       // chase height above ship (2.5 - 7.5)
  cameraLag: number;          // spring softness / G-force lag (0.2 - 1.0)
  fovBase: number;            // base camera FOV (55 - 75)
  fovPunch: number;           // extra FOV during boost/loops (8 - 32)
  aimAssistDeg: number;       // magnetic laser assist cone in degrees (0 - 14)
  invertY: boolean;
  sFoilAutoOpen: boolean;
  graphicsQuality: GraphicsQuality;
  audioEnabled: boolean;
  hapticsEnabled: boolean;
  mechanics: MechanicsToggles;
}

export interface ControlInput {
  stickX: number;        // -1 (left) to +1 (right)
  stickY: number;        // +1 (UP) to -1 (DOWN)
  firePrimary: boolean;
  firePrimaryJustPressed: boolean;
  holdMissile: boolean;
  missileJustReleased: boolean;
  fireSpecial: boolean;
  boost: boolean;
  brake: boolean;
  drift: boolean;
  triggerLoop: boolean;
  triggerRoll: boolean;
  triggerGridTime: boolean;
  rollDir: -1 | 1;
  selectSpecial: SpecialWeaponType | null;
  cycleSpecial: boolean;
}

export interface IncomingThreat {
  id: string;
  position: THREE.Vector3;
  kind: 'bolt' | 'torpedo' | 'missile';
  timeToImpact: number;  // seconds
  distance: number;      // meters from player
  evadeNow: boolean;     // true inside the critical last-second Behind Enemy Lines break window
  deflectable: boolean;
}

export interface PlayerState {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  speed: number;
  throttle: number;          // 0..1..1.5 (boost)
  boostEnergy: number;       // 0..100
  shield: number;            // 0..100
  maxShield: number;
  shieldRegenDelay: number;
  shieldRecharging: boolean;
  hull: number;              // 0..100
  maxHull: number;

  // Always-available FPS Arsenal
  missileAmmo: number;
  maxMissileAmmo: number;
  missileCooldown: number;   // seconds remaining before next missile/salvo
  activeSpecial: SpecialWeaponType;
  limpetAmmo: number;
  maxLimpetAmmo: number;
  empCooldown: number;       // seconds remaining (0 = ready)
  empMaxCooldown: number;
  bombAmmo: number;
  maxBombAmmo: number;

  // Active Thermal Vent (Gears-style Active Reload)
  laserHeat: number;         // 0..1
  laserOverheated: boolean;
  ventZoneMin: number;       // e.g. 0.64
  ventZoneMax: number;       // e.g. 0.84
  ventWindowActive: boolean; // true when player can tap to active-vent
  overchargeTimer: number;   // >0 = overcharged shield-shredding plasma
  ventFeedback: 'none' | 'perfect' | 'jam';
  ventFeedbackTimer: number;

  // Hold-to-Paint Multi-Lock Swarm Missiles
  isPaintingMissiles: boolean;
  paintedTargetIds: string[];  // up to 6 entries (can stack on same enemy!)
  maxPaintLocks: number;
  lockTargetId: string | null; // primary closest-to-center target
  lockProgress: number;        // 0..1

  // Ship Mind "Grid-Time" Overclock
  mindSync: number;          // 0..100
  gridTimeActive: boolean;
  gridTimeRemaining: number; // seconds

  // Maneuvers & Kinetic Drift-Flip
  activeManeuver: ManeuverType;
  maneuverProgress: number;  // 0..1
  drifting: boolean;
  driftEnergy: number;       // 0..1 visual intensity
  gForce: number;            // ~1.0 normal, up to 8.5 in high-G loops
  sFoilOpen: number;         // 0 (closed/boost) .. 1 (combat X-stance)
  bankAngle: number;         // visual bank angle in radians

  // Planetary altitude telemetry
  altitude: number;
  lowAltitudeWarning: boolean;

  // Combat, RWR & Behind Enemy Lines Defensive Telemetry
  damageFlash: number;
  shieldFlash: number;
  repairFlash: number;
  perfectDeflectTimer: number;
  hitstopTimer: number;
  hitConfirmTimer: number;
  killConfirmTimer: number;
  lastHitKind: 'shield' | 'hull' | 'kill';
  lastHitEnemyId: string | null;
  threatIncoming: boolean;          // true when deflectable threat is in window
  enemyLockProgress: number;        // 0..1 RWR warning while an enemy Ace is locking onto you
  incomingMissileDist: number;      // meters to closest chasing enemy missile (-1 if none)
  incomingMissileEvadeNow: boolean; // true inside critical last-second flare/roll break window
  incomingMissileProgress: number;  // 0..1 smooth progress along parry timing bar
  incomingMissileZone: 'none' | 'approach' | 'good' | 'perfect';
  incomingMissileTti: number;       // seconds to impact (-1 if none)
  parryFeedback: 'none' | 'perfect' | 'good' | 'early';
  parryFeedbackTimer: number;       // seconds to hold result stamp on gauge
  parryFeedbackPos: number;         // 0..1 frozen cursor position at moment of input
  calloutText: string;
  calloutColor: 'cyan' | 'amber' | 'emerald' | 'crimson';
  calloutTimer: number;
}

export interface EnemySnapshot {
  id: string;
  name: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  alive: boolean;
  stunnedTimer: number;
  limpetAttached: boolean;
  paintCount: number;
  hitRevealTimer: number;
  aiState: 'strafe_cruiser' | 'dogfight' | 'evade' | 'stunned';
  distanceToPlayer: number;
}

export interface PickupSnapshot {
  id: string;
  position: THREE.Vector3;
  type: 'repair';
}

export interface MissileSnapshot {
  id: string;
  position: THREE.Vector3;
  targetId: string | null;
}

export interface MissionState {
  mode: GameMode;
  arena: ArenaBiome;
  phase: MissionPhase;
  missionTitle: string;
  objectiveText: string;
  cruiserPosition: THREE.Vector3;
  cruiserHull: number;
  cruiserMaxHull: number;
  enemiesTotal: number;
  enemiesDestroyed: number;
  waveNumber: number;
  elapsedSeconds: number;
  score: number;
  kills: number;
  radioSpeaker: string;
  radioMessage: string;
  radioTimer: number;
  outOfBoundsWarning: boolean;
}

export interface TouchControlElements {
  stickZone: HTMLElement;
  stickBase: HTMLElement;
  stickNub: HTMLElement;
  fireBtn: HTMLElement;
  missileBtn: HTMLElement;
  specialBtn: HTMLElement;
  boostBtn: HTMLElement;
  driftBtn: HTMLElement;
  loopBtn: HTMLElement;
  rollBtn: HTMLElement;
  gridBtn: HTMLElement;
  specialLimpetBtn: HTMLElement;
  specialEmpBtn: HTMLElement;
  specialBombBtn: HTMLElement;
}
