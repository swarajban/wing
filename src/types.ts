import * as THREE from 'three';

export type FlightPresetId = 'starfox' | 'rogue' | 'ace' | 'heavy';
export type WeaponType = 'laser' | 'missile' | 'bomb';
export type GameMode = 'mission1' | 'sandbox';
export type MissionPhase = 'title' | 'active' | 'victory' | 'defeat';
export type ManeuverType = 'none' | 'loop' | 'roll_left' | 'roll_right';
export type GraphicsQuality = 'high' | 'ultra' | 'performance';

export interface FlightTuning {
  preset: FlightPresetId;
  pitchSensitivity: number;   // rad/s at full stick (1.2 - 3.2)
  yawSensitivity: number;     // rad/s at full stick (1.0 - 2.8)
  cruiseSpeed: number;        // units/s (55 - 120)
  boostSpeed: number;         // units/s (115 - 220)
  brakeSpeed: number;         // units/s (22 - 55)
  bankStrength: number;       // roll angle induced by turning (0.4 - 1.5)
  autoLevelStrength: number;  // horizon leveling strength when neutral (0 - 3.0)
  cameraDistance: number;     // chase distance behind ship (11 - 24)
  cameraHeight: number;       // chase height above ship (2.5 - 7.5)
  cameraLag: number;          // spring softness / G-force lag (0.2 - 1.0)
  fovBase: number;            // base camera FOV (55 - 75)
  fovPunch: number;           // extra FOV during boost/loops (8 - 32)
  aimAssistDeg: number;       // magnetic laser assist cone in degrees (0 - 12)
  invertY: boolean;
  sFoilAutoOpen: boolean;
  graphicsQuality: GraphicsQuality;
  audioEnabled: boolean;
}

export interface ControlInput {
  stickX: number;        // -1 (left) to +1 (right)
  stickY: number;        // -1 (down/pitch up) to +1 (up/pitch down)
  firePrimary: boolean;
  fireSecondary: boolean;
  boost: boolean;
  brake: boolean;
  triggerLoop: boolean;
  triggerRoll: boolean;
  rollDir: -1 | 1;
  cycleWeapon: boolean;
  selectWeapon: WeaponType | null;
}

export interface PlayerState {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3; // local x=pitch, y=yaw, z=roll
  speed: number;
  throttle: number;          // 0..1..1.5 (boost)
  boostEnergy: number;       // 0..100
  shield: number;            // 0..100
  maxShield: number;
  shieldRegenDelay: number;  // seconds until regen begins
  shieldRecharging: boolean;
  hull: number;              // 0..100
  maxHull: number;
  activeWeapon: WeaponType;
  missileAmmo: number;
  maxMissileAmmo: number;
  bombAmmo: number;
  maxBombAmmo: number;
  laserHeat: number;         // 0..1
  laserOverheated: boolean;
  lockTargetId: string | null;
  lockProgress: number;      // 0..1 (1 = locked)
  activeManeuver: ManeuverType;
  maneuverProgress: number;  // 0..1
  gForce: number;            // ~1.0 normal, up to 8.0 in loops
  sFoilOpen: number;         // 0 (closed/boost) .. 1 (combat X-stance)
  bankAngle: number;         // visual bank angle in radians
  damageFlash: number;       // 0..1 screen flash
  shieldFlash: number;       // 0..1 shield hit flash
  repairFlash: number;       // 0..1 green repair pickup flash
  hitConfirmTimer: number;   // 0..1 reticle hit marker
  killConfirmTimer: number;  // 0..1 reticle kill flash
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
  aiState: 'strafe_cruiser' | 'dogfight' | 'evade';
  distanceToPlayer: number;
}

export interface PickupSnapshot {
  id: string;
  position: THREE.Vector3;
  type: 'repair';
}

export interface MissionState {
  mode: GameMode;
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
  secondaryBtn: HTMLElement;
  boostBtn: HTMLElement;
  brakeBtn: HTMLElement;
  loopBtn: HTMLElement;
  rollBtn: HTMLElement;
  weaponLaserBtn: HTMLElement;
  weaponMissileBtn: HTMLElement;
  weaponBombBtn: HTMLElement;
}

