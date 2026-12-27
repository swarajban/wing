import * as THREE from 'three';
import { createRaider, type RaiderRig } from '../ships/raider';
import type { ValkyrieRig } from '../ships/valkyrie';
import type { StarCruiserRig } from '../ships/cruiser';
import type {
  ControlInput,
  EnemySnapshot,
  FlightTuning,
  GameMode,
  IncomingThreat,
  ManeuverType,
  MissileSnapshot,
  MissionState,
  PickupSnapshot,
  PlayerState,
  SpecialWeaponType,
} from '../types';
import type { SoundEngine } from '../audio/soundEngine';
import type { HapticEvent } from '../input/haptics';
import type { VFXSystem } from './vfx';

type ProjectileKind =
  | 'player_laser'
  | 'player_overcharge'
  | 'enemy_laser'
  | 'enemy_torpedo'
  | 'deflected_counter'
  | 'cruiser_flak'
  | 'missile'
  | 'limpet'
  | 'bomb';

interface MissileRibbon {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshBasicMaterial;
  positions: Float32Array;
  colors: Float32Array;
  points: THREE.Vector3[];
  sampleTimer: number;
  fading: boolean;
  fadeAge: number;
  fadeDuration: number;
  baseOpacity: number;
}

interface Projectile {
  id: string;
  kind: ProjectileKind;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  lifetime: number;
  damage: number;
  shieldDamageMult: number;
  targetId: string | null;
  ownerEnemyId: string | null;
  proxMine: boolean;
  trailTimer: number;
  pulsePhase: number;
  stage2Ignited?: boolean;
  flareGroup?: THREE.Group;
  ribbon?: MissileRibbon;
}

interface PendingSalvoMissile {
  delay: number;
  targetId: string | null;
  splayIndex: number;
  totalCount: number;
}

interface EnemyEntity {
  id: string;
  name: string;
  rig: RaiderRig;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  speed: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  shieldRegenDelay: number;
  shieldFlash: number;
  alive: boolean;
  isAceDuel: boolean;
  halfHullAnnounced: boolean;
  aiState: 'strafe_cruiser' | 'dogfight' | 'evade' | 'stunned';
  stateTimer: number;
  stunnedTimer: number;
  stunSparkTimer: number;
  fireCooldown: number;
  torpedoCooldown: number;
  flareCooldown: number;
  burstRemaining: number;
  burstTimer: number;
  orbitAngle: number;
  orbitDir: number;
  altitudeOffset: number;
  evadeDir: THREE.Vector3;
  limpetAttached: boolean;
  limpetTimer: number;
  limpetBeepTimer: number;
  limpetMesh: THREE.Group | null;
  paintCount: number;
  hitRevealTimer: number;
  damageSmokeTimer: number;
}

interface PickupEntity {
  id: string;
  type: 'repair';
  mesh: THREE.Group;
  ring: THREE.Mesh;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  lifetime: number;
  magnetized: boolean;
}

interface PendingRadio {
  delay: number;
  speaker: string;
  message: string;
  duration: number;
}

const SPEAKER_MIND = 'ROU Subtlety Optional';
const SPEAKER_CRUISER = 'GSV Reasonable Force';

const DUEL_ACE_NAMES = [
  'VFP Unsolicited Advice // ACE',
  'VFP Aggressive Negotiations // ACE',
  'VFP Terminal Velocity // ACE',
  'VFP Gravity Optional // ACE',
];

const DUEL_ACE_TAUNTS = [
  'One on one, Subtlety Optional? Adorable. Try keeping up.',
  "You scratched my wingmate's paint. Let's negotiate up close.",
  'Impressive reflexes, Subtlety Optional. Let us see how you handle real velocity.',
  'Two Minds, open sky, zero mercy. Try not to blink.',
];

const MISSION1_RAIDER_NAMES = [
  'VFP Aggressive Negotiations',
  'VFP Unsolicited Advice',
  'VFP Bad Manners',
];

const EXTRA_CULTURE_NAMES = [
  'VFP Mildly Inconvenient',
  'VFP Terminal Velocity',
  'VFP Poor Impulse Control',
  'VFP Strictly Personal',
  'VFP Gravity Optional',
  'VFP Questionable Ethics',
  'VFP Excess Enthusiasm',
  'VFP Unscheduled Maintenance',
  'VFP Casual Disregard',
  'VFP Overdue Apology',
];

const KILL_QUIPS = [
  'Two down. Their tactical Mind really should have stayed in drydock.',
  "Splash another. I'm updating their obituary to 'insufficiently agile'.",
  'Direct hit. Subtlety remains strictly optional.',
  'Clean intercept. My targeting heuristics are practically purring.',
  'Another hostile retired. Honestly, this is barely cardio.',
];

const LOOP_QUIPS = [
  '7.4G—trying to rearrange my internal gyroscopes, pilot?',
  'Full vertical loop at combat thrust. Bold. Slightly unwise. I approve.',
  'Lovely Immelmann geometry. My inertial dampers are mildly impressed.',
];

const VENT_QUIPS = [
  'Thermal dump nailed. Ion burners supercharged—melt their shields.',
  'Textbook active vent! Cooling conduits sing when you time it like that.',
  'Overcharge online. Try to look apologetic while vaporizing them.',
];

const DEFLECT_QUIPS = [
  'Returned to sender! I do love rude ballistics.',
  'Textbook shield parry. Shields topped up and pride thoroughly inflated.',
  'Deflected straight back down their throat. Subtlety remains optional.',
];

const PLAYER_LASER_SPEED = 460;
const ENEMY_LASER_SPEED = 215;
const ENEMY_TORPEDO_SPEED = 135;
const DEFLECT_COUNTER_SPEED = 420;
const CRUISER_FLAK_SPEED = 360;
const MISSILE_SPEED = 295;
const LIMPET_SPEED = 260;
const BOMB_SPEED = 175;
const RIBBON_SEGMENTS = 32;

const SPECIAL_ORDER: SpecialWeaponType[] = ['limpet', 'emp', 'bomb'];

export class CombatSystem {
  private readonly scene: THREE.Scene;
  private readonly envMap: THREE.Texture;
  private readonly vfx: VFXSystem;
  private readonly audio: SoundEngine;
  private readonly onCameraShake: (amount: number) => void;
  private readonly onHaptic?: (event: HapticEvent) => void;

  private readonly combatRoot = new THREE.Group();
  private readonly enemies: EnemyEntity[] = [];
  private readonly projectiles: Projectile[] = [];
  private readonly lingeringRibbons: MissileRibbon[] = [];
  private readonly pickups: PickupEntity[] = [];
  private readonly pendingMissileQueue: PendingSalvoMissile[] = [];
  private readonly incomingThreats: IncomingThreat[] = [];
  private readonly announcedThreatIds = new Set<string>();

  // Shared geometries & materials for zero-leak mobile performance
  private readonly boltOuterGeo = new THREE.CylinderGeometry(0.24, 0.24, 13.5, 6, 1, true);
  private readonly boltCoreGeo = new THREE.CylinderGeometry(0.11, 0.11, 13.0, 6, 1, true);
  private readonly overchargeOuterGeo = new THREE.CylinderGeometry(0.42, 0.42, 16.5, 6, 1, true);
  private readonly overchargeCoreGeo = new THREE.CylinderGeometry(0.2, 0.2, 16.0, 6, 1, true);
  private readonly enemyBoltOuterGeo = new THREE.CylinderGeometry(0.32, 0.32, 12.5, 6, 1, true);
  private readonly enemyTorpCoreGeo = new THREE.SphereGeometry(1.15, 12, 10);
  private readonly enemyTorpHaloGeo = new THREE.TorusGeometry(1.85, 0.16, 6, 20);
  private readonly counterOuterGeo = new THREE.CylinderGeometry(0.46, 0.46, 17.0, 6, 1, true);
  private readonly flakGeo = new THREE.CylinderGeometry(0.22, 0.22, 11.5, 6, 1, true);
  private readonly missileBodyGeo = new THREE.CylinderGeometry(0.56, 0.72, 3.8, 8);
  private readonly missileNoseGeo = new THREE.ConeGeometry(0.56, 1.8, 8);
  private readonly missileBandGeo = new THREE.CylinderGeometry(0.66, 0.68, 0.55, 8);
  private readonly missileFinGeo = new THREE.BoxGeometry(2.15, 1.05, 0.14);
  private readonly missileFlareCoreGeo = new THREE.SphereGeometry(0.95, 10, 8);
  private readonly missileFlareOuterGeo = new THREE.SphereGeometry(1.0, 10, 8);
  private readonly limpetCoreGeo = new THREE.SphereGeometry(0.95, 12, 10);
  private readonly limpetRingGeo = new THREE.TorusGeometry(1.55, 0.14, 6, 20);
  private readonly bombCoreGeo = new THREE.SphereGeometry(1.45, 14, 12);
  private readonly bombHaloGeo = new THREE.TorusGeometry(2.2, 0.17, 8, 24);
  private readonly pickupCrystalGeo = new THREE.OctahedronGeometry(2.1, 0);
  private readonly pickupRingGeo = new THREE.TorusGeometry(3.2, 0.18, 8, 28);
  private readonly pickupGlowGeo = new THREE.SphereGeometry(3.8, 12, 10);

  private readonly playerLaserOuterMat = new THREE.MeshBasicMaterial({
    color: 0x35e8ff,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly overchargeOuterMat = new THREE.MeshBasicMaterial({
    color: 0x92f8ff,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly boltCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly enemyLaserOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff2b55,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly enemyLaserCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffccd6,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly enemyTorpCoreMat = new THREE.MeshBasicMaterial({
    color: 0xff2860,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly enemyTorpHaloMat = new THREE.MeshBasicMaterial({
    color: 0xff94b2,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly counterOuterMat = new THREE.MeshBasicMaterial({
    color: 0x3ef8ff,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly cruiserFlakMat = new THREE.MeshBasicMaterial({
    color: 0x4dffb8,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly missileBodyMat = new THREE.MeshBasicMaterial({
    color: 0xf7fbff,
  });
  private readonly missileNoseMat = new THREE.MeshBasicMaterial({
    color: 0x1c222e,
  });
  private readonly missileBandMat = new THREE.MeshBasicMaterial({
    color: 0xff5424,
  });
  private readonly missileFlareCoreMat = new THREE.MeshBasicMaterial({
    color: 0xfff8dc,
  });
  private readonly missileFlareOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff881c,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly missileFlareHaloMat = new THREE.MeshBasicMaterial({
    color: 0xff5200,
    transparent: true,
    opacity: 0.46,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly limpetCoreMat = new THREE.MeshBasicMaterial({
    color: 0x38f2ff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly limpetRingMat = new THREE.MeshBasicMaterial({
    color: 0xffb84d,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly bombCoreMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly bombHaloMat = new THREE.MeshBasicMaterial({
    color: 0x54f0ff,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly pickupCrystalMat = new THREE.MeshBasicMaterial({
    color: 0x26ffa6,
  });
  private readonly pickupRingMat = new THREE.MeshBasicMaterial({
    color: 0x7effdf,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly pickupGlowMat = new THREE.MeshBasicMaterial({
    color: 0x19e696,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Combat timers & state
  private primaryCooldown = 0;
  private specialCooldown = 0;
  private barrelToggle = 0;
  private missilePylonToggle = 0;
  private missileHitstopCooldown = 0;
  private recentMissileHitTimer = 0;
  private recentMissileHitCount = 0;
  private missileRegenTimer = 0;
  private limpetRegenTimer = 0;
  private bombRegenTimer = 0;
  private paintTimer = 0;
  private lockBeepTimer = 0;
  private cruiserFlakTimer = 0.8;
  private sandboxRespawnTimer = 0;
  private prevCycleSpecial = false;
  private prevManeuver: ManeuverType = 'none';
  private rollElapsed = 99;
  private deflectRewardCooldown = 0;
  private gridTimeDrainRate = 25;
  private loopQuipCooldown = 0;
  private ventQuipCooldown = 0;
  private deflectQuipCooldown = 0;
  private shieldQuipCooldown = 0;
  private lowCruiserWarned = false;
  private firstKillAnnounced = false;
  private killQuipIndex = 0;
  private loopQuipIndex = 0;
  private ventQuipIndex = 0;
  private deflectQuipIndex = 0;
  private nameIndex = 0;
  private entityCounter = 0;
  private pendingRadio: PendingRadio | null = null;

  // Last known player transform for spawning Wave 2+ Duel rivals right ahead
  private readonly lastPlayerPos = new THREE.Vector3(0, 0, 0);
  private readonly lastPlayerQuat = new THREE.Quaternion();

  // Scratch vectors & matrices to minimize GC pressure
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly ribbonTan = new THREE.Vector3();
  private readonly ribbonSideA = new THREE.Vector3();
  private readonly ribbonSideB = new THREE.Vector3();
  private readonly orientX = new THREE.Vector3();
  private readonly orientY = new THREE.Vector3();
  private readonly orientZ = new THREE.Vector3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly unitY = new THREE.Vector3(0, 1, 0);
  private readonly worldUp = new THREE.Vector3(0, 1, 0);

  constructor(
    scene: THREE.Scene,
    envMap: THREE.Texture,
    vfx: VFXSystem,
    audio: SoundEngine,
    onCameraShake: (amount: number) => void,
    onHaptic?: (event: HapticEvent) => void,
  ) {
    this.scene = scene;
    this.envMap = envMap;
    this.vfx = vfx;
    this.audio = audio;
    this.onCameraShake = onCameraShake;
    this.onHaptic = onHaptic;

    this.combatRoot.name = 'CombatSystemRoot';
    this.scene.add(this.combatRoot);
  }

  public startMission(
    mode: GameMode,
    mission: MissionState,
    player: PlayerState,
  ): void {
    this.clear();

    this.lastPlayerPos.copy(player.position);
    this.lastPlayerQuat.copy(player.quaternion);

    mission.mode = mode;
    mission.phase = 'active';
    mission.waveNumber = 1;
    mission.elapsedSeconds = 0;
    mission.score = 0;
    mission.kills = 0;
    mission.enemiesDestroyed = 0;
    mission.enemiesTotal = 0;
    mission.cruiserMaxHull = mission.cruiserMaxHull > 0 ? mission.cruiserMaxHull : 100;
    mission.cruiserHull = mission.cruiserMaxHull;
    mission.outOfBoundsWarning = false;

    if (mode === 'duel') {
      mission.missionTitle =
        mission.arena === 'planetary'
          ? '1v1 ACE DUEL // AEGIS CANYON'
          : '1v1 ACE DUEL // ORBITAL';
      mission.objectiveText = `Defeat Ace Rival: ${DUEL_ACE_NAMES[0]}`;
    } else if (mode === 'mission1') {
      mission.missionTitle =
        mission.arena === 'planetary'
          ? 'INTERCEPT: AEGIS CANYON DEFENSE'
          : 'INTERCEPT: DEFEND GSV REASONABLE FORCE';
      mission.objectiveText = 'Eliminate hostile VFP raiders (0/3)';
    } else {
      mission.missionTitle = 'FLIGHT LAB // LIVE-FIRE RANGE';
      mission.objectiveText = 'Test flight physics, Grid-Time & FPS arsenal';
    }

    // Reset player combat state cleanly
    player.shield = player.maxShield;
    player.hull = player.maxHull;
    player.shieldRegenDelay = 0;
    player.shieldRecharging = false;

    player.maxMissileAmmo = player.maxMissileAmmo > 0 ? player.maxMissileAmmo : 12;
    player.missileAmmo = player.maxMissileAmmo;
    player.maxLimpetAmmo = player.maxLimpetAmmo > 0 ? player.maxLimpetAmmo : 4;
    player.limpetAmmo = player.maxLimpetAmmo;
    player.empMaxCooldown = 6.0;
    player.empCooldown = 0;
    player.maxBombAmmo = player.maxBombAmmo > 0 ? player.maxBombAmmo : 4;
    player.bombAmmo = player.maxBombAmmo;

    player.laserHeat = 0;
    player.laserOverheated = false;
    player.ventZoneMin = 0.62;
    player.ventZoneMax = 0.84;
    player.ventWindowActive = false;
    player.overchargeTimer = 0;
    player.ventFeedback = 'none';
    player.ventFeedbackTimer = 0;

    player.isPaintingMissiles = false;
    player.paintedTargetIds = [];
    player.maxPaintLocks = 6;
    player.lockTargetId = null;
    player.lockProgress = 0;

    player.mindSync = mode === 'sandbox' ? 100 : 50;
    player.gridTimeActive = false;
    player.gridTimeRemaining = 0;

    player.damageFlash = 0;
    player.shieldFlash = 0;
    player.repairFlash = 0;
    player.perfectDeflectTimer = 0;
    player.hitstopTimer = 0;
    player.hitConfirmTimer = 0;
    player.killConfirmTimer = 0;
    player.threatIncoming = false;
    player.calloutText = '';
    player.calloutColor = 'cyan';
    player.calloutTimer = 0;

    this.primaryCooldown = 0;
    this.specialCooldown = 0;
    this.barrelToggle = 0;
    this.missilePylonToggle = 0;
    this.missileHitstopCooldown = 0;
    this.recentMissileHitTimer = 0;
    this.recentMissileHitCount = 0;
    this.missileRegenTimer = 0;
    this.limpetRegenTimer = 0;
    this.bombRegenTimer = 0;
    this.paintTimer = 0;
    this.lockBeepTimer = 0;
    this.cruiserFlakTimer = 0.7;
    this.sandboxRespawnTimer = 0;
    this.prevCycleSpecial = false;
    this.prevManeuver = 'none';
    this.rollElapsed = 99;
    this.deflectRewardCooldown = 0;
    this.loopQuipCooldown = 2.0;
    this.ventQuipCooldown = 0;
    this.deflectQuipCooldown = 0;
    this.shieldQuipCooldown = 0;
    this.lowCruiserWarned = false;
    this.firstKillAnnounced = false;
    this.pendingRadio = null;

    if (mode === 'duel') {
      // Spawn EXACTLY ONE imposing Ace Rival right ahead for a classic head-on pass!
      const ace = this.spawnAceDuelRival(mission, player.position, player.quaternion);
      this.setRadio(
        mission,
        ace.name.toUpperCase(),
        DUEL_ACE_TAUNTS[0],
        5.4,
      );
    } else {
      // Spawn initial wing of 3 raiders
      this.spawnRaiderWave(mission, 3, true);

      if (mode === 'mission1') {
        this.setRadio(
          mission,
          SPEAKER_CRUISER,
          'Subtlety Optional, three VFP raiders inbound on our flank—kindly discourage them.',
          4.6,
        );
        this.pendingRadio = {
          delay: 4.8,
          speaker: SPEAKER_MIND,
          message: 'Three hostile pickets? Hold MSL to paint targets, Roll on red threat arcs. Weapons hot!',
          duration: 4.4,
        };
      } else {
        this.setRadio(
          mission,
          SPEAKER_MIND,
          'Flight Lab online. Grid-Time charged to 100%—go test Active Vents, Swarm Missiles & Limpets.',
          5.0,
        );
      }
    }
  }

  public spawnNextWave(mission: MissionState): void {
    mission.waveNumber += 1;
    mission.phase = 'active';

    if (mission.mode === 'duel') {
      const ace = this.spawnAceDuelRival(
        mission,
        this.lastPlayerPos,
        this.lastPlayerQuat,
      );
      mission.objectiveText = `Round ${mission.waveNumber} — Defeat ${ace.name}`;
      const taunt =
        DUEL_ACE_TAUNTS[(mission.waveNumber - 1) % DUEL_ACE_TAUNTS.length];
      this.setRadio(mission, ace.name.toUpperCase(), taunt, 5.2);
      return;
    }

    const count =
      mission.mode === 'sandbox' ? 3 : Math.min(6, 2 + mission.waveNumber);
    this.spawnRaiderWave(mission, count, false);

    if (mission.mode === 'mission1') {
      mission.objectiveText = `Wave ${mission.waveNumber}: Intercept raiders (${mission.enemiesDestroyed}/${mission.enemiesTotal})`;
      this.setRadio(
        mission,
        SPEAKER_CRUISER,
        `Wave ${mission.waveNumber} raiders dropping out of slipspace. Encore, Subtlety Optional.`,
        4.6,
      );
      this.pendingRadio = {
        delay: 4.8,
        speaker: SPEAKER_MIND,
        message: `${count} fresh contacts. Let's remind them why politeness matters.`,
        duration: 4.0,
      };
    } else {
      this.setRadio(
        mission,
        SPEAKER_MIND,
        'Fresh target wing spawned off the port bow. Try sticking a Plasma Limpet or popping Grid-Time.',
        4.2,
      );
    }
  }

  public getIncomingThreats(): IncomingThreat[] {
    return this.incomingThreats;
  }

  public update(
    dt: number,
    realDt: number,
    time: number,
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    valkyrie: ValkyrieRig,
    cruiser: StarCruiserRig,
    mission: MissionState,
  ): void {
    const step = Math.min(dt, 0.05);
    const realStep = Math.min(realDt, 0.05);

    this.lastPlayerPos.copy(player.position);
    this.lastPlayerQuat.copy(player.quaternion);

    // Decay HUD flashes & timers smoothly in real time
    player.damageFlash = Math.max(0, player.damageFlash - realStep * 2.4);
    player.shieldFlash = Math.max(0, player.shieldFlash - realStep * 2.8);
    player.repairFlash = Math.max(0, player.repairFlash - realStep * 2.1);
    player.perfectDeflectTimer = Math.max(0, player.perfectDeflectTimer - realStep * 1.4);
    player.hitConfirmTimer = Math.max(0, player.hitConfirmTimer - realStep * 4.5);
    player.killConfirmTimer = Math.max(0, player.killConfirmTimer - realStep * 2.2);
    player.ventFeedbackTimer = Math.max(0, player.ventFeedbackTimer - realStep);
    if (player.ventFeedbackTimer <= 0) {
      player.ventFeedback = 'none';
    }
    player.calloutTimer = Math.max(0, player.calloutTimer - realStep);
    if (player.calloutTimer <= 0) {
      player.calloutText = '';
    }

    this.loopQuipCooldown = Math.max(0, this.loopQuipCooldown - realStep);
    this.ventQuipCooldown = Math.max(0, this.ventQuipCooldown - realStep);
    this.deflectQuipCooldown = Math.max(0, this.deflectQuipCooldown - realStep);
    this.shieldQuipCooldown = Math.max(0, this.shieldQuipCooldown - realStep);
    this.deflectRewardCooldown = Math.max(0, this.deflectRewardCooldown - realStep);
    this.missileHitstopCooldown = Math.max(0, this.missileHitstopCooldown - realStep);
    if (this.recentMissileHitTimer > 0) {
      this.recentMissileHitTimer = Math.max(0, this.recentMissileHitTimer - realStep);
      if (this.recentMissileHitTimer <= 0) {
        this.recentMissileHitCount = 0;
      }
    }

    // Delayed follow-up radio comms
    if (this.pendingRadio) {
      this.pendingRadio.delay -= realStep;
      if (this.pendingRadio.delay <= 0) {
        const next = this.pendingRadio;
        this.pendingRadio = null;
        if (mission.radioTimer <= 0.15) {
          this.setRadio(mission, next.speaker, next.message, next.duration);
        }
      }
    }

    // Keep cruiser position synced into mission state
    mission.cruiserPosition.copy(cruiser.position);

    // Fade lingering 3D missile contrail ribbons smoothly in the sky
    this.updateLingeringRibbons(realStep);

    if (mission.phase !== 'active') {
      this.incomingThreats.length = 0;
      player.threatIncoming = false;
      this.updateProjectiles(step, realStep, player, tuning, cruiser, mission, false);
      this.updatePickups(step, time, player, mission, false);
      return;
    }

    // Track maneuver timing (for Perfect Deflect window & loop quips)
    this.handleManeuverTracking(realStep, player, mission);

    // Ship Mind "Grid-Time" Overclock
    this.updateGridTime(realStep, player, input, tuning, mission);

    // Special weapon selection
    this.handleSpecialSelection(player, input);

    // Halo-style shield regen + heat cooling + ordnance regen
    this.updatePlayerResources(step, realStep, player, input, tuning, mission);

    // Active Thermal Vent (Gears-style Active Reload)
    this.handleActiveVent(player, input, tuning, mission);

    // Primary lock-on reticle computer (for lead pip & quick-tap missiles)
    this.updateLockOn(realStep, player);

    // Hold-to-Paint Multi-Lock Swarm Missiles & staggered salvo launcher
    this.handleSwarmMissiles(realStep, player, input, tuning, valkyrie);

    // Player primary lasers & always-available FPS specials
    this.handlePlayerWeapons(realStep, player, input, tuning, valkyrie, mission);

    // Enemy raider AI flight, EMP stun, attached limpets & weapons
    this.updateEnemies(step, time, player, cruiser, mission);

    // Friendly Star Cruiser ambient point-defense flak (paused in pure 1v1 Duel)
    this.updateCruiserPointDefense(step, cruiser, mission);

    // Move projectiles, resolve Perfect Deflects & collisions
    this.updateProjectiles(step, realStep, player, tuning, cruiser, mission, true);

    // Compute live telegraphed incoming threat arcs for HUD
    this.updateIncomingThreats(player);

    // Update nanite repair cells
    this.updatePickups(step, time, player, mission, true);

    // Sync enemy paint counts for HUD snapshots
    this.syncEnemyPaintCounts(player);

    // Check mission victory/defeat or sandbox auto-respawn
    this.updateMissionProgress(realStep, player, mission);
  }

  public getEnemySnapshots(playerPos: THREE.Vector3): EnemySnapshot[] {
    const snapshots: EnemySnapshot[] = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      snapshots.push({
        id: e.id,
        name: e.name,
        position: e.position.clone(),
        velocity: e.velocity.clone(),
        hp: e.hp,
        maxHp: e.maxHp,
        shield: e.shield,
        maxShield: e.maxShield,
        alive: e.alive,
        stunnedTimer: e.stunnedTimer,
        limpetAttached: e.limpetAttached,
        paintCount: e.paintCount,
        hitRevealTimer: e.hitRevealTimer,
        aiState: e.aiState,
        distanceToPlayer: e.position.distanceTo(playerPos),
      });
    }
    return snapshots;
  }

  public getPickupSnapshots(): PickupSnapshot[] {
    const snapshots: PickupSnapshot[] = [];
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      snapshots.push({
        id: p.id,
        position: p.position.clone(),
        type: p.type,
      });
    }
    return snapshots;
  }

  public getMissileSnapshots(): MissileSnapshot[] {
    const snapshots: MissileSnapshot[] = [];
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.kind !== 'missile') continue;
      snapshots.push({
        id: p.id,
        position: p.position.clone(),
        targetId: p.targetId,
      });
    }
    return snapshots;
  }

  public getAimLeadPoint(
    targetId: string | null,
    playerPos: THREE.Vector3,
  ): THREE.Vector3 | null {
    if (!targetId) return null;
    const enemy = this.findEnemyById(targetId);
    if (!enemy || !enemy.alive) return null;
    return this.computeInterceptPoint(
      playerPos,
      enemy.position,
      enemy.velocity,
      PLAYER_LASER_SPEED,
      new THREE.Vector3(),
    );
  }

  public clear(): void {
    for (const enemy of this.enemies) {
      if (enemy.limpetMesh) {
        enemy.rig.group.remove(enemy.limpetMesh);
        enemy.limpetMesh = null;
      }
      this.combatRoot.remove(enemy.rig.group);
    }
    this.enemies.length = 0;

    for (const proj of this.projectiles) {
      if (proj.ribbon) {
        this.disposeRibbon(proj.ribbon);
        proj.ribbon = undefined;
      }
      this.combatRoot.remove(proj.mesh);
    }
    this.projectiles.length = 0;

    for (const ribbon of this.lingeringRibbons) {
      this.disposeRibbon(ribbon);
    }
    this.lingeringRibbons.length = 0;

    for (const pickup of this.pickups) {
      this.combatRoot.remove(pickup.mesh);
    }
    this.pickups.length = 0;

    this.pendingMissileQueue.length = 0;
    this.incomingThreats.length = 0;
    this.announcedThreatIds.clear();
    this.pendingRadio = null;
    this.vfx.clear();
  }

  private handleManeuverTracking(
    realDt: number,
    player: PlayerState,
    mission: MissionState,
  ): void {
    if (player.activeManeuver !== this.prevManeuver) {
      if (player.activeManeuver === 'loop') {
        if (this.loopQuipCooldown <= 0 && mission.radioTimer <= 0.2) {
          const line = LOOP_QUIPS[this.loopQuipIndex % LOOP_QUIPS.length];
          this.loopQuipIndex += 1;
          this.setRadio(mission, SPEAKER_MIND, line, 3.8);
          this.loopQuipCooldown = 14;
        }
      } else if (
        player.activeManeuver === 'roll_left' ||
        player.activeManeuver === 'roll_right'
      ) {
        this.rollElapsed = 0;
      }
      this.prevManeuver = player.activeManeuver;
    }

    if (
      player.activeManeuver === 'roll_left' ||
      player.activeManeuver === 'roll_right'
    ) {
      this.rollElapsed += realDt;
    } else {
      this.rollElapsed = 99;
    }
  }

  private updateGridTime(
    realDt: number,
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    mission: MissionState,
  ): void {
    if (!tuning.mechanics.gridTime) {
      if (player.gridTimeActive) {
        player.gridTimeActive = false;
        player.gridTimeRemaining = 0;
        this.audio.playGridTime(false);
      }
      return;
    }

    if (input.triggerGridTime && !player.gridTimeActive && player.mindSync >= 40) {
      const duration = 1.8 + (player.mindSync / 100) * 1.8;
      player.gridTimeActive = true;
      player.gridTimeRemaining = duration;
      this.gridTimeDrainRate = player.mindSync / Math.max(0.1, duration);

      this.audio.playGridTime(true);
      this.onCameraShake(0.24);
      this.triggerCallout(player, 'GRID-TIME OVERCLOCK', 'cyan', 1.5);
      this.setRadio(
        mission,
        SPEAKER_MIND,
        'Entering Grid-Time. Microsecond reflexes engaged—pick your targets.',
        3.6,
      );
      return;
    }

    if (player.gridTimeActive) {
      player.gridTimeRemaining = Math.max(0, player.gridTimeRemaining - realDt);
      player.mindSync = Math.max(0, player.mindSync - this.gridTimeDrainRate * realDt);
      if (player.gridTimeRemaining <= 0) {
        player.gridTimeActive = false;
        player.gridTimeRemaining = 0;
        player.mindSync = 0;
        this.audio.playGridTime(false);
      }
    }
  }

  private handleSpecialSelection(player: PlayerState, input: ControlInput): void {
    if (input.selectSpecial) {
      player.activeSpecial = input.selectSpecial;
    }
    if (input.cycleSpecial && !this.prevCycleSpecial) {
      const idx = SPECIAL_ORDER.indexOf(player.activeSpecial);
      player.activeSpecial = SPECIAL_ORDER[(idx + 1) % SPECIAL_ORDER.length];
    }
    this.prevCycleSpecial = input.cycleSpecial;
  }

  private updatePlayerResources(
    worldDt: number,
    realDt: number,
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    mission: MissionState,
  ): void {
    // Overcharge decay
    if (player.overchargeTimer > 0) {
      player.overchargeTimer = Math.max(0, player.overchargeTimer - realDt);
      if (!tuning.mechanics.activeVent) {
        player.overchargeTimer = 0;
      }
    }

    if (!tuning.mechanics.activeVent) {
      player.laserHeat = 0;
      player.laserOverheated = false;
    } else {
      // Laser cooling tuned so firing builds smoothly into [0.62, 0.84] vent sweet spot
      const coolRate = player.laserOverheated
        ? 0.3
        : input.firePrimary
          ? 0.08
          : 0.38;
      player.laserHeat = Math.max(0, player.laserHeat - coolRate * realDt);
      if (player.laserOverheated && player.laserHeat <= 0.18) {
        player.laserOverheated = false;
      }
    }

    // Halo-style energy shield regeneration
    if (player.shield < player.maxShield) {
      if (player.shieldRegenDelay > 0) {
        player.shieldRegenDelay = Math.max(0, player.shieldRegenDelay - worldDt);
        player.shieldRecharging = false;
      } else {
        if (!player.shieldRecharging) {
          player.shieldRecharging = true;
          this.audio.playShieldRecharge();
          if (
            player.shield < player.maxShield * 0.35 &&
            this.shieldQuipCooldown <= 0 &&
            mission.radioTimer <= 0.4
          ) {
            this.setRadio(
              mission,
              SPEAKER_MIND,
              'Shields back online. Feel free to be reckless again.',
              3.6,
            );
            this.shieldQuipCooldown = 12;
          }
        }
        player.shield = Math.min(player.maxShield, player.shield + 24 * realDt);
        if (player.shield >= player.maxShield) {
          player.shieldRecharging = false;
        }
      }
    } else {
      player.shieldRecharging = false;
    }

    // EMP cooldown
    if (player.empCooldown > 0) {
      player.empCooldown = Math.max(0, player.empCooldown - realDt);
    }

    // Regenerate 1 swarm missile every 11s (up to 12)
    if (player.missileAmmo < player.maxMissileAmmo) {
      this.missileRegenTimer += realDt;
      if (this.missileRegenTimer >= 11) {
        this.missileRegenTimer = 0;
        player.missileAmmo = Math.min(player.maxMissileAmmo, player.missileAmmo + 1);
      }
    } else {
      this.missileRegenTimer = 0;
    }

    // Regenerate 1 Plasma Limpet every 12s
    if (player.limpetAmmo < player.maxLimpetAmmo) {
      this.limpetRegenTimer += realDt;
      if (this.limpetRegenTimer >= 12) {
        this.limpetRegenTimer = 0;
        player.limpetAmmo = Math.min(player.maxLimpetAmmo, player.limpetAmmo + 1);
      }
    } else {
      this.limpetRegenTimer = 0;
    }

    // Regenerate 1 Heavy Proton Bomb every 18s
    if (player.bombAmmo < player.maxBombAmmo) {
      this.bombRegenTimer += realDt;
      if (this.bombRegenTimer >= 18) {
        this.bombRegenTimer = 0;
        player.bombAmmo = Math.min(player.maxBombAmmo, player.bombAmmo + 1);
      }
    } else {
      this.bombRegenTimer = 0;
    }
  }

  private handleActiveVent(
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    mission: MissionState,
  ): void {
    if (!tuning.mechanics.activeVent) {
      player.ventWindowActive = false;
      return;
    }

    const inSweetSpot =
      player.laserHeat >= player.ventZoneMin && player.laserHeat <= player.ventZoneMax;
    player.ventWindowActive = player.overchargeTimer <= 0 && inSweetSpot;

    if (
      input.firePrimaryJustPressed &&
      player.overchargeTimer <= 0 &&
      (player.laserOverheated || player.laserHeat >= 0.58)
    ) {
      if (inSweetSpot) {
        // PERFECT ACTIVE THERMAL VENT!
        player.laserHeat = 0;
        player.laserOverheated = false;
        player.overchargeTimer = 4.6;
        player.ventWindowActive = false;
        player.mindSync = Math.min(100, player.mindSync + 24);
        player.ventFeedback = 'perfect';
        player.ventFeedbackTimer = 1.1;

        this.triggerCallout(player, 'OVERCHARGE VENT!', 'cyan', 1.4);
        this.audio.playActiveVent(true);
        this.onCameraShake(0.18);

        if (this.ventQuipCooldown <= 0 && mission.radioTimer <= 0.3) {
          const line = VENT_QUIPS[this.ventQuipIndex % VENT_QUIPS.length];
          this.ventQuipIndex += 1;
          this.setRadio(mission, SPEAKER_MIND, line, 3.6);
          this.ventQuipCooldown = 12;
        }
      } else if (player.laserOverheated) {
        // MISSED VENT WHILE OVERHEATED -> JAM!
        player.laserHeat = 1.0;
        player.ventFeedback = 'jam';
        player.ventFeedbackTimer = 0.8;
        this.triggerCallout(player, 'THERMAL JAM!', 'amber', 0.9);
        this.audio.playActiveVent(false);
        this.onCameraShake(0.12);
      }
    }
  }

  private updateLockOn(dt: number, player: PlayerState): void {
    const forward = this.getForwardVector(player.quaternion, this.tmpForward);
    const maxAngleRad = THREE.MathUtils.degToRad(12);
    const cosLimit = Math.cos(maxAngleRad);

    let bestEnemy: EnemyEntity | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      this.tmpVecA.subVectors(e.position, player.position);
      const dist = this.tmpVecA.length();
      if (dist > 950 || dist < 1) continue;

      const dot = this.tmpVecA.dot(forward) / dist;
      if (dot < cosLimit) continue;

      const stickyBonus = e.id === player.lockTargetId ? 0.015 : 0;
      const score = dot + stickyBonus - dist * 0.00004;
      if (score > bestScore) {
        bestScore = score;
        bestEnemy = e;
      }
    }

    if (bestEnemy) {
      if (player.lockTargetId === bestEnemy.id) {
        const wasLocked = player.lockProgress >= 1;
        player.lockProgress = Math.min(1, player.lockProgress + dt / 0.95);

        if (!wasLocked && player.lockProgress >= 1 && !player.isPaintingMissiles) {
          this.audio.playLockBeep(true, 1.0);
          this.onHaptic?.('lockAcquired');
          this.onCameraShake(0.09);
          this.triggerCallout(player, 'TARGET LOCKED', 'crimson', 0.85);
          this.lockBeepTimer = 0.25;
        } else if (player.lockProgress < 1 && !player.isPaintingMissiles) {
          this.lockBeepTimer -= dt;
          if (this.lockBeepTimer <= 0) {
            this.audio.playLockBeep(false, player.lockProgress);
            this.onHaptic?.('lockTick');
            this.lockBeepTimer = 0.22 - player.lockProgress * 0.13;
          }
        }
      } else {
        player.lockTargetId = bestEnemy.id;
        player.lockProgress = 0.06;
        if (!player.isPaintingMissiles) {
          this.audio.playLockBeep(false, player.lockProgress);
          this.onHaptic?.('lockTick');
        }
        this.lockBeepTimer = 0.22 - player.lockProgress * 0.13;
      }
    } else {
      player.lockProgress = Math.max(0, player.lockProgress - dt * 2.4);
      if (player.lockProgress <= 0) {
        player.lockTargetId = null;
      }
    }
  }

  private handleSwarmMissiles(
    realDt: number,
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    valkyrie: ValkyrieRig,
  ): void {
    const forward = this.getForwardVector(player.quaternion, this.tmpForward);

    // Tick down missile tube reload cooldown
    if (player.missileCooldown > 0) {
      player.missileCooldown = Math.max(0, player.missileCooldown - realDt);
    }

    // Process queued staggered rapid-fire swarm salvo launches (0.11s apart!)
    for (let i = this.pendingMissileQueue.length - 1; i >= 0; i--) {
      const item = this.pendingMissileQueue[i];
      item.delay -= realDt;
      if (item.delay <= 0) {
        this.launchSingleSwarmMissile(
          player,
          valkyrie,
          forward,
          item.targetId,
          item.splayIndex,
          item.totalCount,
        );
        this.pendingMissileQueue.splice(i, 1);
      }
    }

    const tubesReady = player.missileCooldown <= 0.01;

    // HOLD MSL: Multi-lock painting (only when reload tubes are ready)
    if (input.holdMissile && player.missileAmmo > 0 && tubesReady) {
      if (tuning.mechanics.swarmPaint) {
        player.isPaintingMissiles = true;

        // Prune dead enemies from active paint list
        for (let i = player.paintedTargetIds.length - 1; i >= 0; i--) {
          const target = this.findEnemyById(player.paintedTargetIds[i]);
          if (!target || !target.alive) {
            player.paintedTargetIds.splice(i, 1);
          }
        }

        const maxLocks = Math.min(player.maxPaintLocks, player.missileAmmo);
        if (player.paintedTargetIds.length > maxLocks) {
          player.paintedTargetIds.length = maxLocks;
        }

        this.paintTimer -= realDt;
        if (this.paintTimer <= 0 && player.paintedTargetIds.length < maxLocks) {
          const picked = this.pickNextPaintTarget(player, forward);
          if (picked) {
            player.paintedTargetIds.push(picked.id);
            this.audio.playPaintLock(player.paintedTargetIds.length);
            this.onHaptic?.('lockAcquired');
            this.paintTimer = player.gridTimeActive ? 0.22 : 0.52;
          } else {
            this.paintTimer = 0.08;
          }
        }
      } else {
        player.isPaintingMissiles = false;
      }
    } else if (!tubesReady && player.isPaintingMissiles) {
      player.isPaintingMissiles = false;
      player.paintedTargetIds = [];
    }

    // RELEASE MSL: Homing ONLY when locked; unlocked quick-taps fire dumb-fire rockets straight ahead!
    if (input.missileJustReleased) {
      player.isPaintingMissiles = false;
      this.paintTimer = 0;

      if (!tubesReady) {
        player.paintedTargetIds = [];
      } else if (player.paintedTargetIds.length > 0 && player.missileAmmo > 0) {
        const launchCount = Math.min(player.paintedTargetIds.length, player.missileAmmo);
        player.missileAmmo -= launchCount;
        player.missileCooldown = 2.6 + (launchCount - 1) * 0.45;

        for (let i = 0; i < launchCount; i++) {
          const targetId = player.paintedTargetIds[i];
          if (i === 0) {
            this.launchSingleSwarmMissile(
              player,
              valkyrie,
              forward,
              targetId,
              0,
              launchCount,
            );
          } else {
            this.pendingMissileQueue.push({
              delay: i * 0.11,
              targetId,
              splayIndex: i,
              totalCount: launchCount,
            });
          }
        }

        if (launchCount >= 2) {
          this.triggerCallout(player, `FOX 2 // ×${launchCount} LOCKED`, 'amber', 1.3);
        } else {
          this.triggerCallout(player, 'FOX 2 // LOCKED', 'amber', 1.05);
        }
        player.paintedTargetIds = [];
      } else if (player.missileAmmo > 0) {
        // Quick-tap: ONLY home if primary reticle already has full lock (lockProgress >= 1); otherwise dumb-fire!
        player.missileAmmo -= 1;
        player.missileCooldown = 2.6;
        let targetId: string | null = null;
        if (player.lockTargetId && player.lockProgress >= 1) {
          const locked = this.findEnemyById(player.lockTargetId);
          if (locked && locked.alive) {
            targetId = locked.id;
          }
        }
        const pylonIdx = this.missilePylonToggle;
        this.missilePylonToggle = 1 - this.missilePylonToggle;
        this.launchSingleSwarmMissile(
          player,
          valkyrie,
          forward,
          targetId,
          pylonIdx,
          1,
        );
        this.triggerCallout(
          player,
          targetId ? 'FOX 2 // LOCKED' : 'DUMB-FIRE // NO LOCK',
          targetId ? 'amber' : 'cyan',
          1.0,
        );
        player.paintedTargetIds = [];
      } else {
        player.paintedTargetIds = [];
      }
    } else if (!input.holdMissile && player.isPaintingMissiles) {
      player.isPaintingMissiles = false;
      player.paintedTargetIds = [];
      this.paintTimer = 0;
    }
  }

  private launchSingleSwarmMissile(
    player: PlayerState,
    valkyrie: ValkyrieRig,
    forward: THREE.Vector3,
    targetId: string | null,
    splayIndex: number,
    totalCount: number,
  ): void {
    // Alternating outer wingtip/under-wing pylons (±5.4 right, -0.8 up, -1.5 forward)
    const sideSign = splayIndex % 2 === 0 ? -1 : 1;
    const shipQuat = valkyrie.group.quaternion;
    const right = this.tmpRight.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    const up = this.tmpUp.set(0, 1, 0).applyQuaternion(shipQuat).normalize();
    const origin = player.position
      .clone()
      .addScaledVector(right, sideSign * 5.4)
      .addScaledVector(up, -0.8)
      .addScaledVector(forward, -1.5);

    this.spawnSwarmMissile(
      origin,
      forward,
      shipQuat,
      player.velocity,
      targetId,
      splayIndex,
      totalCount,
    );

    // Visceral ignition burst, audio salvo sweep & crisp camera recoil thump on EACH rocket!
    this.vfx.spawnImpactSparks(origin, 0xffaa33, 8);
    this.vfx.spawnMissileTrail(origin, 0xffd28a);
    this.audio.playMissileLaunch(splayIndex);
    this.onHaptic?.('missileLaunch');
    this.onCameraShake(0.15);
  }

  private pickNextPaintTarget(
    player: PlayerState,
    forward: THREE.Vector3,
  ): EnemyEntity | null {
    const cosLimit = Math.cos(THREE.MathUtils.degToRad(12));
    const candidates: Array<{ enemy: EnemyEntity; dot: number; count: number }> = [];

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      this.tmpVecA.subVectors(e.position, player.position);
      const dist = this.tmpVecA.length();
      if (dist > 1100 || dist < 4) continue;
      const dot = this.tmpVecA.dot(forward) / dist;
      if (dot < cosLimit) continue;

      let count = 0;
      for (let j = 0; j < player.paintedTargetIds.length; j++) {
        if (player.paintedTargetIds[j] === e.id) count += 1;
      }
      candidates.push({ enemy: e, dot, count });
    }

    if (candidates.length === 0) return null;

    // Cycle across all enemies in cone before stacking multiple locks onto the same enemy
    let minCount = Infinity;
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].count < minCount) {
        minCount = candidates[i].count;
      }
    }

    let best: EnemyEntity | null = null;
    let bestDot = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].count === minCount && candidates[i].dot > bestDot) {
        bestDot = candidates[i].dot;
        best = candidates[i].enemy;
      }
    }
    return best;
  }

  private handlePlayerWeapons(
    realDt: number,
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    valkyrie: ValkyrieRig,
    mission: MissionState,
  ): void {
    this.primaryCooldown = Math.max(0, this.primaryCooldown - realDt);
    this.specialCooldown = Math.max(0, this.specialCooldown - realDt);

    const forward = this.getForwardVector(player.quaternion, this.tmpForward);

    if (!tuning.mechanics.activeVent) {
      player.laserHeat = 0;
      player.laserOverheated = false;
    }

    // Primary fire: deliberate quad wingtip plasma lasers (or Overcharged Ion-Burners!)
    if (input.firePrimary && this.primaryCooldown <= 0 && !player.laserOverheated) {
      const overcharged = player.overchargeTimer > 0;
      const muzzles = valkyrie.getMuzzleWorldPositions();
      const targetPoint = this.computeAimAssistedPoint(
        player.position,
        forward,
        tuning.aimAssistDeg,
        PLAYER_LASER_SPEED,
      );

      if (muzzles.length >= 4) {
        const pair = this.barrelToggle === 0 ? [0, 3] : [1, 2];
        this.barrelToggle = 1 - this.barrelToggle;
        for (const barrelIndex of pair) {
          valkyrie.triggerMuzzleFlash(barrelIndex);
          this.spawnPlayerLaser(muzzles[barrelIndex], targetPoint, overcharged);
        }
      } else if (muzzles.length > 0) {
        for (let i = 0; i < muzzles.length; i++) {
          valkyrie.triggerMuzzleFlash(i);
          this.spawnPlayerLaser(muzzles[i], targetPoint, overcharged);
        }
      } else {
        this.spawnPlayerLaser(player.position, targetPoint, overcharged);
      }

      this.audio.playLaser();
      this.onHaptic?.('laser');
      this.primaryCooldown = overcharged ? 0.13 : 0.16;
      if (tuning.mechanics.activeVent) {
        const heatGain = overcharged ? 0.015 : 0.068;
        player.laserHeat = Math.min(1, player.laserHeat + heatGain);
        if (player.laserHeat >= 1) {
          player.laserOverheated = true;
        }
      } else {
        player.laserHeat = 0;
        player.laserOverheated = false;
      }
    }

    // Always-available FPS Special Weapon ('limpet' | 'emp' | 'bomb') — guarded by fpsSpecials toggle
    if (tuning.mechanics.fpsSpecials && input.fireSpecial && this.specialCooldown <= 0) {
      if (player.activeSpecial === 'limpet') {
        if (player.limpetAmmo > 0) {
          player.limpetAmmo -= 1;
          this.firePlasmaLimpet(player, forward, valkyrie);
          this.specialCooldown = 0.42;
        }
      } else if (player.activeSpecial === 'emp') {
        if (player.empCooldown <= 0) {
          this.fireEmpLance(player, forward, valkyrie, mission);
          player.empCooldown = player.empMaxCooldown;
          this.specialCooldown = 0.42;
        }
      } else if (player.activeSpecial === 'bomb') {
        if (player.bombAmmo > 0) {
          player.bombAmmo -= 1;
          const origin = valkyrie.getOrdnanceWorldPosition();
          const aimPoint = this.computeAimAssistedPoint(
            player.position,
            forward,
            Math.max(5, tuning.aimAssistDeg),
            BOMB_SPEED,
          );
          this.spawnBomb(origin, aimPoint, player.velocity);
          this.audio.playBombDrop();
          this.onCameraShake(0.28);
          this.specialCooldown = 0.68;
        }
      }
    }
  }

  private firePlasmaLimpet(
    player: PlayerState,
    forward: THREE.Vector3,
    valkyrie: ValkyrieRig,
  ): void {
    const enemyAhead = this.findClosestEnemyInCone(player.position, forward, 25, 720);
    let tailgaterBehind = false;

    if (!enemyAhead) {
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (!e.alive) continue;
        this.tmpVecA.subVectors(e.position, player.position);
        const dist = this.tmpVecA.length();
        if (dist < 160 && dist > 1) {
          const dot = this.tmpVecA.dot(forward) / dist;
          if (dot < -0.2) {
            tailgaterBehind = true;
            break;
          }
        }
      }
    }

    const group = this.createLimpetMesh();

    if (tailgaterBehind) {
      // Drop glowing proximity tailgater mine right behind Valkyrie's tail!
      const dropPos = player.position.clone().addScaledVector(forward, -10.5);
      group.position.copy(dropPos);
      this.combatRoot.add(group);

      const vel = player.velocity.clone().multiplyScalar(0.15).addScaledVector(forward, -14);
      this.entityCounter += 1;
      this.projectiles.push({
        id: `proj-${this.entityCounter}`,
        kind: 'limpet',
        mesh: group,
        position: dropPos,
        velocity: vel,
        age: 0,
        lifetime: 12.0,
        damage: 115,
        shieldDamageMult: 1.0,
        targetId: null,
        ownerEnemyId: null,
        proxMine: true,
        trailTimer: 0,
        pulsePhase: Math.random() * Math.PI * 2,
      });

      this.audio.playBombDrop();
      this.onCameraShake(0.18);
      this.triggerCallout(player, 'TAIL MINE DROPPED!', 'amber', 1.0);
      return;
    }

    // Forward magnetic plasma limpet with generous 14° magnetic snap
    const origin = valkyrie.getOrdnanceWorldPosition();
    const snapTarget = this.findClosestEnemyInCone(player.position, forward, 14, 750);
    const aimPoint = snapTarget
      ? this.computeInterceptPoint(
          origin,
          snapTarget.position,
          snapTarget.velocity,
          LIMPET_SPEED,
          new THREE.Vector3(),
        )
      : origin.clone().addScaledVector(forward, 320);

    const dir = aimPoint.sub(origin).normalize();
    group.position.copy(origin);
    this.combatRoot.add(group);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'limpet',
      mesh: group,
      position: origin.clone(),
      velocity: dir.multiplyScalar(LIMPET_SPEED),
      age: 0,
      lifetime: 4.2,
      damage: 115,
      shieldDamageMult: 1.0,
      targetId: snapTarget ? snapTarget.id : null,
      ownerEnemyId: null,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: Math.random() * Math.PI * 2,
    });

    this.audio.playBombDrop();
    this.onCameraShake(0.22);
  }

  private fireEmpLance(
    player: PlayerState,
    forward: THREE.Vector3,
    valkyrie: ValkyrieRig,
    mission: MissionState,
  ): void {
    const start = valkyrie.getOrdnanceWorldPosition();
    const primaryTarget = this.findClosestEnemyInCone(player.position, forward, 11, 860);

    const beamDir = new THREE.Vector3();
    let beamLength = 760;
    if (primaryTarget) {
      beamDir.subVectors(primaryTarget.position, start).normalize();
      beamLength = Math.min(900, start.distanceTo(primaryTarget.position) + 65);
    } else {
      beamDir.copy(forward);
    }
    const end = start.clone().addScaledVector(beamDir, beamLength);

    this.vfx.spawnEmpBeam(start, end);
    this.audio.playEmpBlast();
    this.onCameraShake(0.34);

    let hitAny = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const hit =
        e === primaryTarget || this.segmentHitsSphere(start, end, e.position, 11.5);
      if (!hit) continue;

      hitAny = true;
      // Shred 100% of enemy shield immediately!
      if (e.shield > 0) {
        e.shield = 0;
        e.shieldFlash = 1.0;
        e.shieldRegenDelay = 8.0;
        this.vfx.spawnImpactSparks(e.position, 0x38e8ff, 18);
        this.onHaptic?.('shieldBreak');
      }

      // Deal 22 hull damage (1.6x during Grid-Time handled inside damageEnemy)
      this.damageEnemy(e, 22, 1.0, player, mission, true);

      if (e.alive) {
        e.stunnedTimer = 2.8;
        e.stunSparkTimer = 0;
        e.aiState = 'stunned';
        e.burstRemaining = 0;
        this.vfx.spawnStunSparks(e.position);
      }
    }

    if (hitAny) {
      player.mindSync = Math.min(100, player.mindSync + 14);
      this.triggerCallout(player, 'EMP SHIELD SHRED & STUN!', 'cyan', 1.3);
    }
  }

  private findClosestEnemyInCone(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    coneDeg: number,
    maxDist: number,
  ): EnemyEntity | null {
    const cosLimit = Math.cos(THREE.MathUtils.degToRad(coneDeg));
    let best: EnemyEntity | null = null;
    let bestDot = cosLimit;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      this.tmpVecA.subVectors(e.position, origin);
      const dist = this.tmpVecA.length();
      if (dist > maxDist || dist < 3) continue;
      const dot = this.tmpVecA.dot(forward) / dist;
      if (dot > bestDot) {
        bestDot = dot;
        best = e;
      }
    }
    return best;
  }

  private computeAimAssistedPoint(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    aimAssistDeg: number,
    projectileSpeed: number,
  ): THREE.Vector3 {
    const out = new THREE.Vector3()
      .copy(origin)
      .addScaledVector(forward, 380);

    if (aimAssistDeg <= 0.1) return out;

    const bestEnemy = this.findClosestEnemyInCone(origin, forward, aimAssistDeg, 950);
    if (bestEnemy) {
      return this.computeInterceptPoint(
        origin,
        bestEnemy.position,
        bestEnemy.velocity,
        projectileSpeed,
        out,
      );
    }

    return out;
  }

  private spawnPlayerLaser(
    origin: THREE.Vector3,
    aimPoint: THREE.Vector3,
    overcharged: boolean,
  ): void {
    const dir = this.tmpVecB.subVectors(aimPoint, origin).normalize();
    const group = new THREE.Group();

    const outer = new THREE.Mesh(
      overcharged ? this.overchargeOuterGeo : this.boltOuterGeo,
      overcharged ? this.overchargeOuterMat : this.playerLaserOuterMat,
    );
    const core = new THREE.Mesh(
      overcharged ? this.overchargeCoreGeo : this.boltCoreGeo,
      this.boltCoreMat,
    );
    group.add(outer);
    group.add(core);

    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.entityCounter += 1;
    const baseDamage = 12;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: overcharged ? 'player_overcharge' : 'player_laser',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(PLAYER_LASER_SPEED),
      age: 0,
      lifetime: 2.0,
      damage: overcharged ? baseDamage * 1.75 : baseDamage,
      shieldDamageMult: overcharged ? 2.3 / 1.75 : 1.0,
      targetId: null,
      ownerEnemyId: null,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: 0,
    });
  }

  private spawnEnemyLaser(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    damage: number,
    ownerEnemyId: string,
  ): void {
    const group = new THREE.Group();
    const outer = new THREE.Mesh(this.enemyBoltOuterGeo, this.enemyLaserOuterMat);
    const core = new THREE.Mesh(this.boltCoreGeo, this.enemyLaserCoreMat);
    group.add(outer);
    group.add(core);

    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'enemy_laser',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(ENEMY_LASER_SPEED),
      age: 0,
      lifetime: 3.1,
      damage,
      shieldDamageMult: 1.0,
      targetId: null,
      ownerEnemyId,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: 0,
    });
  }

  private spawnEnemyTorpedo(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    ownerEnemyId: string,
  ): void {
    const group = new THREE.Group();
    const core = new THREE.Mesh(this.enemyTorpCoreGeo, this.enemyTorpCoreMat);
    const halo = new THREE.Mesh(this.enemyTorpHaloGeo, this.enemyTorpHaloMat);
    group.add(core);
    group.add(halo);
    group.position.copy(origin);
    this.combatRoot.add(group);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'enemy_torpedo',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(ENEMY_TORPEDO_SPEED),
      age: 0,
      lifetime: 5.2,
      damage: 20,
      shieldDamageMult: 1.0,
      targetId: null,
      ownerEnemyId,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: Math.random() * Math.PI * 2,
    });
  }

  private spawnCruiserFlak(origin: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    const bolt = new THREE.Mesh(this.flakGeo, this.cruiserFlakMat);
    group.add(bolt);
    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'cruiser_flak',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(CRUISER_FLAK_SPEED),
      age: 0,
      lifetime: 2.1,
      damage: 4,
      shieldDamageMult: 1.0,
      targetId: null,
      ownerEnemyId: null,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: 0,
    });
  }

  private spawnSwarmMissile(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    shipQuat: THREE.Quaternion,
    playerVelocity: THREE.Vector3,
    targetId: string | null,
    splayIndex: number,
    totalCount: number,
  ): void {
    // High-contrast Macross missile mesh (radius 0.72, length 5.6 + blazing amber-orange flare!)
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.missileBodyGeo, this.missileBodyMat);
    const nose = new THREE.Mesh(this.missileNoseGeo, this.missileNoseMat);
    nose.position.set(0, 2.8, 0);
    const band = new THREE.Mesh(this.missileBandGeo, this.missileBandMat);
    band.position.set(0, 1.35, 0);
    const finA = new THREE.Mesh(this.missileFinGeo, this.missileNoseMat);
    finA.position.set(0, -1.35, 0);
    const finB = new THREE.Mesh(this.missileFinGeo, this.missileNoseMat);
    finB.position.set(0, -1.35, 0);
    finB.rotation.y = Math.PI * 0.5;

    // Blazing white-hot & fiery amber-orange rocket engine flare at tail
    const flareGroup = new THREE.Group();
    flareGroup.position.set(0, -2.35, 0);
    const flareCore = new THREE.Mesh(this.missileFlareCoreGeo, this.missileFlareCoreMat);
    const flareOuter = new THREE.Mesh(this.missileFlareOuterGeo, this.missileFlareOuterMat);
    flareOuter.scale.setScalar(2.1);
    const flareHalo = new THREE.Mesh(this.missileFlareOuterGeo, this.missileFlareHaloMat);
    flareHalo.scale.setScalar(3.3);
    flareGroup.add(flareCore);
    flareGroup.add(flareOuter);
    flareGroup.add(flareHalo);

    group.add(body);
    group.add(nose);
    group.add(band);
    group.add(finA);
    group.add(finB);
    group.add(flareGroup);

    // Stage-1 Drop & Splay velocity: separates visibly outward off left/right wings right in view!
    const right = this.tmpRight.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    const up = this.tmpUp.set(0, 1, 0).applyQuaternion(shipQuat).normalize();

    const sideSign = splayIndex % 2 === 0 ? -1 : 1;
    const tier = Math.floor(splayIndex / 2);
    const forwardSpeed = Math.max(96, Math.min(128, playerVelocity.dot(forward) + 42));
    const lateralKick = sideSign * (totalCount > 1 ? 52 + tier * 12 : 40);
    const verticalKick =
      totalCount > 1 ? (tier === 0 ? 16 : tier === 1 ? -10 : 24) : 12;

    const initVel = forward
      .clone()
      .multiplyScalar(forwardSpeed)
      .addScaledVector(right, lateralKick)
      .addScaledVector(up, verticalKick);

    const dir = initVel.clone().normalize();
    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    // Persistent 3D crossed-ribbon smoke contrail that lingers & fades after detonation!
    const ribbon = this.createMissileRibbon(origin);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'missile',
      mesh: group,
      position: origin.clone(),
      velocity: initVel,
      age: 0,
      lifetime: 6.2,
      damage: 48,
      shieldDamageMult: 1.0,
      targetId,
      ownerEnemyId: null,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: splayIndex * 1.37,
      stage2Ignited: false,
      flareGroup,
      ribbon,
    });
  }

  private createMissileRibbon(origin: THREE.Vector3): MissileRibbon {
    const vertCount = RIBBON_SEGMENTS * 4;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];

    for (let strip = 0; strip < 2; strip++) {
      const base = strip * RIBBON_SEGMENTS * 2;
      for (let s = 0; s < RIBBON_SEGMENTS - 1; s++) {
        const v0 = base + s * 2;
        const v1 = v0 + 1;
        const v2 = v0 + 2;
        const v3 = v0 + 3;
        indices.push(v0, v1, v2, v1, v3, v2);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(indices);

    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    this.combatRoot.add(mesh);

    const ribbon: MissileRibbon = {
      mesh,
      geometry,
      material,
      positions,
      colors,
      points: [origin.clone(), origin.clone()],
      sampleTimer: 0,
      fading: false,
      fadeAge: 0,
      fadeDuration: 1.3,
      baseOpacity: 0.9,
    };
    this.rebuildRibbonGeometry(ribbon, 1.0);
    return ribbon;
  }

  private updateMissileRibbon(
    ribbon: MissileRibbon,
    headPos: THREE.Vector3,
    dt: number,
  ): void {
    ribbon.points[0].copy(headPos);
    ribbon.sampleTimer += dt;
    const distMovedSq = ribbon.points[0].distanceToSquared(ribbon.points[1]);
    if (ribbon.sampleTimer >= 0.018 || distMovedSq >= 6.25) {
      ribbon.sampleTimer = 0;
      if (ribbon.points.length < RIBBON_SEGMENTS) {
        ribbon.points.splice(1, 0, headPos.clone());
      } else {
        const recycled = ribbon.points.pop()!;
        recycled.copy(headPos);
        ribbon.points.splice(1, 0, recycled);
      }
    }
    this.rebuildRibbonGeometry(ribbon, 1.0);
  }

  private rebuildRibbonGeometry(ribbon: MissileRibbon, widthMult: number): void {
    const pts = ribbon.points;
    const activeCount = pts.length;
    if (activeCount < 2) return;

    const pos = ribbon.positions;
    const col = ribbon.colors;
    const stripBOffset = RIBBON_SEGMENTS * 2;
    const denom = Math.max(1, activeCount - 1);

    for (let s = 0; s < RIBBON_SEGMENTS; s++) {
      const idx = s < activeCount ? s : activeCount - 1;
      const pt = pts[idx];
      const t = s < activeCount ? s / denom : 1;

      // Tangent along the flight curve
      if (idx === 0) {
        this.ribbonTan.subVectors(pts[0], pts[1]);
      } else if (idx === activeCount - 1) {
        this.ribbonTan.subVectors(pts[idx - 1], pts[idx]);
      } else {
        this.ribbonTan.subVectors(pts[idx - 1], pts[idx + 1]);
      }
      if (this.ribbonTan.lengthSq() < 1e-6) {
        this.ribbonTan.set(0, 0, -1);
      } else {
        this.ribbonTan.normalize();
      }

      // Crossed perpendicular basis so ribbon reads volumetric from ANY camera angle!
      this.ribbonSideA.crossVectors(this.ribbonTan, this.worldUp);
      if (this.ribbonSideA.lengthSq() < 1e-4) {
        this.ribbonSideA.crossVectors(this.ribbonTan, this.tmpRight.set(1, 0, 0));
      }
      this.ribbonSideA.normalize();
      this.ribbonSideB.crossVectors(this.ribbonTan, this.ribbonSideA).normalize();

      // Width: bold ~1.8 at rocket, blooms slightly mid-plume, tapers cleanly to 0.18 at tail
      let halfWidth = 0;
      if (s < activeCount) {
        const bloom = Math.sin(Math.min(1, t * 2.2) * Math.PI) * 0.25;
        const taper = 0.92 * (1 - t * 0.88) + bloom * (1 - t * 0.5);
        halfWidth = Math.max(0.09, taper) * widthMult;
      }

      // Color gradient: blazing white-gold -> fiery amber-orange -> luminous warm smoke
      let r: number;
      let g: number;
      let b: number;
      if (t < 0.14) {
        const u = t / 0.14;
        r = 1.0;
        g = 0.97 - u * 0.37;
        b = 0.84 - u * 0.66;
      } else if (t < 0.36) {
        const u = (t - 0.14) / 0.22;
        r = 1.0;
        g = 0.6 + u * 0.32;
        b = 0.18 + u * 0.62;
      } else {
        const u = (t - 0.36) / 0.64;
        r = 1.0 - u * 0.14;
        g = 0.92 - u * 0.12;
        b = 0.8 - u * 0.08;
      }

      const ax = this.ribbonSideA.x * halfWidth;
      const ay = this.ribbonSideA.y * halfWidth;
      const az = this.ribbonSideA.z * halfWidth;

      const vA0 = s * 2;
      const pA0 = vA0 * 3;
      const pA1 = (vA0 + 1) * 3;
      pos[pA0] = pt.x + ax;
      pos[pA0 + 1] = pt.y + ay;
      pos[pA0 + 2] = pt.z + az;
      pos[pA1] = pt.x - ax;
      pos[pA1 + 1] = pt.y - ay;
      pos[pA1 + 2] = pt.z - az;

      col[pA0] = r;
      col[pA0 + 1] = g;
      col[pA0 + 2] = b;
      col[pA1] = r;
      col[pA1 + 1] = g;
      col[pA1 + 2] = b;

      const bx = this.ribbonSideB.x * halfWidth;
      const by = this.ribbonSideB.y * halfWidth;
      const bz = this.ribbonSideB.z * halfWidth;

      const vB0 = stripBOffset + s * 2;
      const pB0 = vB0 * 3;
      const pB1 = (vB0 + 1) * 3;
      pos[pB0] = pt.x + bx;
      pos[pB0 + 1] = pt.y + by;
      pos[pB0 + 2] = pt.z + bz;
      pos[pB1] = pt.x - bx;
      pos[pB1 + 1] = pt.y - by;
      pos[pB1 + 2] = pt.z - bz;

      col[pB0] = r;
      col[pB0 + 1] = g;
      col[pB0 + 2] = b;
      col[pB1] = r;
      col[pB1 + 1] = g;
      col[pB1 + 2] = b;
    }

    const posAttr = ribbon.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = ribbon.geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  private detachMissileRibbon(ribbon: MissileRibbon): void {
    ribbon.fading = true;
    ribbon.fadeAge = 0;
    this.lingeringRibbons.push(ribbon);
  }

  private updateLingeringRibbons(dt: number): void {
    for (let i = this.lingeringRibbons.length - 1; i >= 0; i--) {
      const r = this.lingeringRibbons[i];
      r.fadeAge += dt;
      const t = r.fadeAge / r.fadeDuration;
      if (t >= 1) {
        this.disposeRibbon(r);
        this.lingeringRibbons.splice(i, 1);
        continue;
      }
      // Smoke softly blooms wider while fading out over 1.3s
      this.rebuildRibbonGeometry(r, 1 + t * 0.55);
      r.material.opacity = r.baseOpacity * Math.pow(1 - t, 1.45);
    }
  }

  private disposeRibbon(ribbon: MissileRibbon): void {
    this.combatRoot.remove(ribbon.mesh);
    ribbon.geometry.dispose();
    ribbon.material.dispose();
  }

  private spawnBomb(
    origin: THREE.Vector3,
    aimPoint: THREE.Vector3,
    playerVelocity: THREE.Vector3,
  ): void {
    const group = new THREE.Group();
    const core = new THREE.Mesh(this.bombCoreGeo, this.bombCoreMat);
    const halo = new THREE.Mesh(this.bombHaloGeo, this.bombHaloMat);
    group.add(core);
    group.add(halo);
    group.position.copy(origin);
    this.combatRoot.add(group);

    const dir = aimPoint.clone().sub(origin).normalize();
    const forwardSpeed = Math.max(BOMB_SPEED, playerVelocity.dot(dir) + 85);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'bomb',
      mesh: group,
      position: origin.clone(),
      velocity: dir.multiplyScalar(forwardSpeed),
      age: 0,
      lifetime: 5.2,
      damage: 130,
      shieldDamageMult: 1.0,
      targetId: null,
      ownerEnemyId: null,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: Math.random() * Math.PI * 2,
    });
  }

  private createLimpetMesh(): THREE.Group {
    const group = new THREE.Group();
    const core = new THREE.Mesh(this.limpetCoreGeo, this.limpetCoreMat);
    const ring = new THREE.Mesh(this.limpetRingGeo, this.limpetRingMat);
    group.add(core);
    group.add(ring);
    return group;
  }

  private spawnAceDuelRival(
    mission: MissionState,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
  ): EnemyEntity {
    this.entityCounter += 1;
    const id = `ace-${this.entityCounter}`;
    const name =
      DUEL_ACE_NAMES[(mission.waveNumber - 1) % DUEL_ACE_NAMES.length];
    const isPlanetary = mission.arena === 'planetary';

    // Spawn ~310u directly ahead & slightly elevated so you lock eyes in a classic head-on pass!
    const playerForward = this.getForwardVector(playerQuat, this.tmpForward).clone();
    const spawnPos = playerPos
      .clone()
      .addScaledVector(playerForward, 310)
      .addScaledVector(this.worldUp, 24);
    if (isPlanetary) {
      spawnPos.y = THREE.MathUtils.clamp(spawnPos.y, 92, 290);
    }

    // Face straight toward the player for a dramatic opening joust pass
    const toPlayer = new THREE.Vector3().subVectors(playerPos, spawnPos).normalize();
    const speed = 58;

    const rig = createRaider(this.envMap);
    rig.group.scale.setScalar(1.28);
    rig.group.position.copy(spawnPos);
    this.combatRoot.add(rig.group);

    const quat = new THREE.Quaternion();
    this.orientShipQuaternion(toPlayer, this.worldUp, quat);
    rig.group.quaternion.copy(quat);

    const ace: EnemyEntity = {
      id,
      name,
      rig,
      position: spawnPos,
      velocity: toPlayer.multiplyScalar(speed),
      quaternion: quat,
      speed,
      hp: 260,
      maxHp: 260,
      shield: 160,
      maxShield: 160,
      shieldRegenDelay: 0,
      shieldFlash: 0,
      alive: true,
      isAceDuel: true,
      halfHullAnnounced: false,
      aiState: 'dogfight',
      stateTimer: 6.5,
      stunnedTimer: 0,
      stunSparkTimer: 0,
      fireCooldown: 1.6,
      torpedoCooldown: 2.8,
      flareCooldown: 1.5,
      burstRemaining: 0,
      burstTimer: 0,
      orbitAngle: 0,
      orbitDir: mission.waveNumber % 2 === 0 ? -1 : 1,
      altitudeOffset: 24,
      evadeDir: new THREE.Vector3(1, 0.35, 0).normalize(),
      limpetAttached: false,
      limpetTimer: 0,
      limpetBeepTimer: 0,
      limpetMesh: null,
      paintCount: 0,
      hitRevealTimer: 0,
      damageSmokeTimer: 0,
    };

    this.enemies.push(ace);
    mission.enemiesTotal =
      mission.enemiesDestroyed + this.enemies.filter((e) => e.alive).length;
    return ace;
  }

  private spawnRaiderWave(
    mission: MissionState,
    count: number,
    isWaveOne: boolean,
  ): void {
    const cruiserPos = mission.cruiserPosition;
    const isPlanetary = mission.arena === 'planetary';

    for (let i = 0; i < count; i++) {
      this.entityCounter += 1;
      const id = `raider-${this.entityCounter}`;
      let name: string;
      if (isWaveOne && i < MISSION1_RAIDER_NAMES.length) {
        name = MISSION1_RAIDER_NAMES[i];
      } else {
        name = EXTRA_CULTURE_NAMES[this.nameIndex % EXTRA_CULTURE_NAMES.length];
        this.nameIndex += 1;
      }

      const angle = (i / count) * Math.PI * 2 + (isWaveOne ? 0.55 : Math.random() * 2);
      const radius = 260 + Math.random() * 130;
      const alt = isPlanetary
        ? -80 + (i - (count - 1) * 0.5) * 42 + (Math.random() - 0.5) * 28
        : (i - (count - 1) * 0.5) * 46 + (Math.random() - 0.5) * 24;

      const spawnY = isPlanetary
        ? THREE.MathUtils.clamp(cruiserPos.y + alt, 72, 295)
        : cruiserPos.y + alt;

      const pos = new THREE.Vector3(
        cruiserPos.x + Math.cos(angle) * radius,
        spawnY,
        cruiserPos.z + Math.sin(angle) * radius,
      );

      // Swoop tangentially toward the cruiser flank at readable dogfight pace
      const tangent = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle));
      const toCruiser = new THREE.Vector3().subVectors(cruiserPos, pos).normalize();
      const dir = tangent.multiplyScalar(0.55).addScaledVector(toCruiser, 0.45).normalize();
      const speed = 48 + Math.random() * 8;

      const rig = createRaider(this.envMap);
      rig.group.position.copy(pos);
      this.combatRoot.add(rig.group);

      const quat = new THREE.Quaternion();
      this.orientShipQuaternion(dir, this.worldUp, quat);
      rig.group.quaternion.copy(quat);

      this.enemies.push({
        id,
        name,
        rig,
        position: pos,
        velocity: dir.multiplyScalar(speed),
        quaternion: quat,
        speed,
        hp: 110,
        maxHp: 110,
        shield: 65,
        maxShield: 65,
        shieldRegenDelay: 0,
        shieldFlash: 0,
        alive: true,
        isAceDuel: false,
        halfHullAnnounced: false,
        aiState: i === 2 && !isWaveOne ? 'dogfight' : 'strafe_cruiser',
        stateTimer: 4.5 + Math.random() * 4.5,
        stunnedTimer: 0,
        stunSparkTimer: 0,
        fireCooldown: 1.5 + Math.random() * 1.4,
        torpedoCooldown: 4.2 + Math.random() * 2.5,
        flareCooldown: 5.0 + Math.random() * 3.0,
        burstRemaining: 0,
        burstTimer: 0,
        orbitAngle: angle,
        orbitDir: i % 2 === 0 ? 1 : -1,
        altitudeOffset: isPlanetary ? THREE.MathUtils.clamp(alt, -140, 35) : alt * 0.6,
        evadeDir: new THREE.Vector3(1, 0.3, 0).normalize(),
        limpetAttached: false,
        limpetTimer: 0,
        limpetBeepTimer: 0,
        limpetMesh: null,
        paintCount: 0,
        hitRevealTimer: 0,
        damageSmokeTimer: 0,
      });
    }

    mission.enemiesTotal =
      mission.enemiesDestroyed + this.enemies.filter((e) => e.alive).length;
  }

  private updateEnemies(
    dt: number,
    time: number,
    player: PlayerState,
    cruiser: StarCruiserRig,
    mission: MissionState,
  ): void {
    const safeCruiserRadius = Math.max(95, cruiser.boundingRadius + 46);
    const isPlanetary = mission.arena === 'planetary';

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      // Shield flash decay, flare countermeasure cooldown & regenerating shield
      e.shieldFlash = Math.max(0, e.shieldFlash - dt * 3.0);
      if (e.hitRevealTimer > 0) {
        e.hitRevealTimer = Math.max(0, e.hitRevealTimer - dt);
      }

      // 3D visual hull damage smoke & flickering orange sparks
      const hullRatio = e.hp / Math.max(1, e.maxHp);
      if (hullRatio < 0.58) {
        e.damageSmokeTimer -= dt;
        if (e.damageSmokeTimer <= 0) {
          if (hullRatio < 0.3) {
            this.vfx.spawnMissileTrail(
              e.position,
              Math.random() < 0.55 ? 0xff7028 : 0x4a3d36,
            );
            if (Math.random() < 0.6) {
              this.vfx.spawnImpactSparks(e.position, 0xff8c2b, 4);
            }
            e.damageSmokeTimer = 0.075;
          } else {
            this.vfx.spawnMissileTrail(e.position, 0x554840);
            if (Math.random() < 0.45) {
              this.vfx.spawnImpactSparks(e.position, 0xff8c2b, 3);
            }
            e.damageSmokeTimer = 0.18;
          }
        }
      }

      if (e.flareCooldown > 0) {
        e.flareCooldown = Math.max(0, e.flareCooldown - dt);
      }
      if (e.shield < e.maxShield && e.stunnedTimer <= 0) {
        if (e.shieldRegenDelay > 0) {
          e.shieldRegenDelay = Math.max(0, e.shieldRegenDelay - dt);
        } else {
          const regenRate = e.isAceDuel ? 18.0 : 5.5;
          e.shield = Math.min(e.maxShield, e.shield + regenRate * dt);
        }
      }

      // Attached Magnetic Plasma Limpet countdown!
      if (e.limpetAttached) {
        e.limpetTimer -= dt;
        const urgency = 1 - THREE.MathUtils.clamp(e.limpetTimer / 1.6, 0, 1);

        if (e.limpetMesh) {
          const pulseFreq = 10 + urgency * 26;
          const pulse = 1.05 + Math.sin(time * pulseFreq) * (0.28 + urgency * 0.25);
          e.limpetMesh.scale.setScalar(pulse);
          e.limpetMesh.rotation.y += dt * (4 + urgency * 10);
          e.limpetMesh.rotation.x += dt * (3 + urgency * 8);
        }

        e.limpetBeepTimer -= dt;
        if (e.limpetBeepTimer <= 0 && e.limpetTimer > 0.08) {
          this.audio.playLimpetTick(urgency);
          this.vfx.spawnImpactSparks(e.position, urgency > 0.65 ? 0xffb84d : 0x38f2ff, 5);
          e.limpetBeepTimer = Math.max(0.11, 0.34 - urgency * 0.22);
        }

        if (e.limpetTimer <= 0) {
          this.detonateAttachedLimpet(e, player, mission);
          if (!e.alive) continue;
        }
      }

      // EMP Stunned state: tumbling helplessly with crackling blue arcs!
      if (e.stunnedTimer > 0) {
        e.stunnedTimer = Math.max(0, e.stunnedTimer - dt);
        e.aiState = 'stunned';
        e.speed = THREE.MathUtils.lerp(e.speed, 16, 1 - Math.exp(-3.2 * dt));
        if (e.velocity.lengthSq() > 0.01) {
          e.velocity.normalize().multiplyScalar(e.speed);
        }
        e.position.addScaledVector(e.velocity, dt);
        if (isPlanetary) {
          e.position.y = THREE.MathUtils.clamp(e.position.y, 34, 340);
        }

        // Helpless zero-G electrical tumble
        this.tmpQuat.setFromEuler(
          new THREE.Euler(dt * 1.9, dt * 1.35, dt * 3.1),
        );
        e.quaternion.multiply(this.tmpQuat).normalize();
        e.rig.group.position.copy(e.position);
        e.rig.group.quaternion.copy(e.quaternion);
        e.rig.update(dt, 0.1, e.shieldFlash, time);

        e.stunSparkTimer -= dt;
        if (e.stunSparkTimer <= 0) {
          this.vfx.spawnStunSparks(e.position);
          e.stunSparkTimer = 0.17;
        }

        if (e.stunnedTimer <= 0) {
          e.aiState = 'dogfight';
          e.stateTimer = 4.5;
        }
        continue;
      }

      const distToPlayer = e.position.distanceTo(player.position);
      const distToCruiser = e.position.distanceTo(cruiser.position);

      // Evade when heavily painted or locked on
      const beingLocked =
        (player.lockTargetId === e.id && player.lockProgress > 0.72) ||
        e.paintCount >= 2;
      if (beingLocked && e.aiState !== 'evade' && e.stateTimer < 3.0) {
        this.enterEvadeState(e, player.position);
      }

      e.stateTimer -= dt;
      if (e.stateTimer <= 0) {
        if (e.isAceDuel) {
          // 100% Player-Focused Ace Duel AI: aggressive dogfight turns + occasional dramatic evasive breaks
          if (e.aiState === 'evade') {
            e.aiState = 'dogfight';
            e.stateTimer = 6.0 + Math.random() * 3.2;
          } else {
            if (distToPlayer < 240 && Math.random() < 0.42) {
              this.enterEvadeState(e, player.position);
            } else {
              e.aiState = 'dogfight';
              e.stateTimer = 5.5 + Math.random() * 3.0;
              e.orbitDir = -e.orbitDir;
            }
          }
        } else if (e.aiState === 'evade') {
          e.aiState = distToPlayer < 360 ? 'dogfight' : 'strafe_cruiser';
          e.stateTimer = 5.5 + Math.random() * 4.0;
        } else if (e.aiState === 'strafe_cruiser') {
          e.aiState = distToPlayer < 310 ? 'dogfight' : 'strafe_cruiser';
          e.stateTimer = 5.0 + Math.random() * 4.5;
          e.orbitAngle += e.orbitDir * (1.1 + Math.random() * 1.0);
        } else {
          e.aiState = distToPlayer > 420 ? 'strafe_cruiser' : 'dogfight';
          e.stateTimer = 6.0 + Math.random() * 4.5;
        }
      }

      // Readable AI pacing tuned for player's 56 cruise speed
      const desiredDir = this.tmpVecA;
      let targetSpeed = 50;
      let turnRate = 1.35;

      if (e.aiState === 'strafe_cruiser' && !e.isAceDuel) {
        e.orbitAngle += e.orbitDir * dt * 0.27;
        const swoopRadius = safeCruiserRadius + 62 + Math.sin(time * 0.45 + i * 2.1) * 52;
        const targetY = isPlanetary
          ? THREE.MathUtils.clamp(
              cruiser.position.y + e.altitudeOffset + Math.sin(time * 0.7 + i) * 28,
              64,
              305,
            )
          : cruiser.position.y + e.altitudeOffset + Math.sin(time * 0.7 + i) * 30;
        this.tmpVecB.set(
          cruiser.position.x + Math.cos(e.orbitAngle) * swoopRadius,
          targetY,
          cruiser.position.z + Math.sin(e.orbitAngle) * swoopRadius,
        );
        desiredDir.subVectors(this.tmpVecB, e.position).normalize();
        targetSpeed = 48 + Math.sin(time * 0.65 + i) * 5;
        turnRate = 1.28;
      } else if (e.aiState === 'dogfight') {
        const breakDist = e.isAceDuel ? 88 : 82;
        if (distToPlayer < breakDist) {
          // Dramatic swooping break-off past the player
          this.tmpVecB
            .subVectors(e.position, player.position)
            .normalize()
            .addScaledVector(this.worldUp, (e.isAceDuel ? 0.42 : 0.3) * e.orbitDir);
          desiredDir.copy(this.tmpVecB).normalize();
          targetSpeed = e.isAceDuel ? 66 : 58;
          turnRate = e.isAceDuel ? 1.95 : 1.65;
        } else {
          const flankRadius = e.isAceDuel ? 52 : 38;
          const flankX = Math.cos(time * 0.85 + i * 2.3) * flankRadius * e.orbitDir;
          const flankY = Math.sin(time * 0.95 + i * 1.7) * (e.isAceDuel ? 30 : 22);
          this.tmpVecB
            .copy(player.position)
            .addScaledVector(player.velocity, e.isAceDuel ? 0.5 : 0.4);
          this.tmpVecB.x += flankX;
          this.tmpVecB.y += flankY;
          if (isPlanetary) {
            this.tmpVecB.y = THREE.MathUtils.clamp(this.tmpVecB.y, 58, 315);
          }
          desiredDir.subVectors(this.tmpVecB, e.position).normalize();
          if (e.isAceDuel) {
            targetSpeed = distToPlayer > 320 ? 72 : 58;
            turnRate = 1.75;
          } else {
            targetSpeed = distToPlayer > 250 ? 58 : 50;
            turnRate = 1.5;
          }
        }
      } else {
        // Readable corkscrew evasive break
        const cork = Math.sin(time * 4.2 + i * 1.9);
        const corkY = Math.cos(time * 3.6 + i * 1.3);
        desiredDir
          .copy(e.evadeDir)
          .addScaledVector(this.worldUp, corkY * 0.42);
        desiredDir.x += cork * 0.38;
        desiredDir.normalize();
        targetSpeed = e.isAceDuel ? 76 : 72;
        turnRate = e.isAceDuel ? 2.15 : 2.05;
      }

      // Smooth repulsion from Star Cruiser hull
      if (distToCruiser < safeCruiserRadius) {
        this.tmpVecC.subVectors(e.position, cruiser.position).normalize();
        const pushWeight = (safeCruiserRadius - distToCruiser) / safeCruiserRadius;
        desiredDir.addScaledVector(this.tmpVecC, 1.8 * pushWeight).normalize();
      }

      // Gentle flock separation from fellow raiders
      for (let j = 0; j < this.enemies.length; j++) {
        if (i === j || !this.enemies[j].alive) continue;
        this.tmpVecC.subVectors(e.position, this.enemies[j].position);
        const sepDist = this.tmpVecC.length();
        if (sepDist > 0.1 && sepDist < 34) {
          desiredDir
            .addScaledVector(this.tmpVecC, ((34 - sepDist) / 34) * 0.95 / sepDist)
            .normalize();
        }
      }

      // Arena tether: Ace Rival stays locked onto the player; regular raiders stay near cruiser
      if (e.isAceDuel) {
        if (distToPlayer > 520) {
          this.tmpVecC.subVectors(player.position, e.position).normalize();
          desiredDir.lerp(this.tmpVecC, 0.72).normalize();
        }
      } else if (distToCruiser > 600) {
        this.tmpVecC.subVectors(cruiser.position, e.position).normalize();
        desiredDir.lerp(this.tmpVecC, 0.55).normalize();
      }

      // Planetary ocean floor & upper atmosphere altitude safety
      if (isPlanetary) {
        if (e.position.y < 60) {
          const lift = (60 - e.position.y) / 26;
          desiredDir.y = Math.max(desiredDir.y, 0.35 + lift * 0.55);
          desiredDir.normalize();
        } else if (e.position.y > 312) {
          const drop = (e.position.y - 312) / 28;
          desiredDir.y = Math.min(desiredDir.y, -0.35 - drop * 0.5);
          desiredDir.normalize();
        }
      }

      // Steer velocity smoothly and bank ship into turns
      const prevVel = this.tmpVecD.copy(e.velocity);
      const currentDir = this.tmpVecC.copy(e.velocity);
      if (currentDir.lengthSq() < 0.001) {
        currentDir.copy(desiredDir);
      } else {
        currentDir.normalize();
      }
      const maxTurn = turnRate * dt;
      const dot = THREE.MathUtils.clamp(currentDir.dot(desiredDir), -1, 1);
      const angle = Math.acos(dot);
      if (angle > 0.001) {
        const blend = Math.min(1, maxTurn / angle);
        currentDir.lerp(desiredDir, blend).normalize();
      }

      e.speed = THREE.MathUtils.lerp(e.speed, targetSpeed, 1 - Math.exp(-2.8 * dt));
      e.velocity.copy(currentDir).multiplyScalar(e.speed);
      e.position.addScaledVector(e.velocity, dt);

      if (isPlanetary) {
        if (e.position.y < 34) {
          e.position.y = 34;
          if (e.velocity.y < 0) e.velocity.y = 0;
        } else if (e.position.y > 340) {
          e.position.y = 340;
          if (e.velocity.y > 0) e.velocity.y = 0;
        }
      }

      // Derive natural banking up vector from lateral acceleration
      const accel = this.tmpVecB.subVectors(e.velocity, prevVel).divideScalar(Math.max(dt, 0.008));
      const bankedUp = this.tmpUp
        .copy(this.worldUp)
        .addScaledVector(accel, 0.028)
        .normalize();

      this.orientShipQuaternion(currentDir, bankedUp, this.tmpQuat);
      e.quaternion.slerp(this.tmpQuat, 1 - Math.exp(-7.5 * dt));

      e.rig.group.position.copy(e.position);
      e.rig.group.quaternion.copy(e.quaternion);
      const throttle = THREE.MathUtils.clamp((e.speed - 30) / 50, 0.25, 1.15);
      e.rig.update(dt, throttle, e.shieldFlash, time);

      // Enemy Weapons Fire (readable laser bursts + telegraphed Crimson Plasma Torpedoes)
      this.updateEnemyFiring(dt, e, player, cruiser, mission, currentDir);
    }
  }

  private updateEnemyFiring(
    dt: number,
    enemy: EnemyEntity,
    player: PlayerState,
    cruiser: StarCruiserRig,
    mission: MissionState,
    enemyForward: THREE.Vector3,
  ): void {
    // Telegraphed Crimson Plasma Torpedo (~4.5s for Ace Duel, ~5.5s for raiders)
    enemy.torpedoCooldown -= dt;
    if (enemy.torpedoCooldown <= 0 && enemy.aiState !== 'evade') {
      const toPlayer = this.tmpVecB.subVectors(player.position, enemy.position);
      const distPlayer = toPlayer.length();
      const maxTorpRange = enemy.isAceDuel ? 520 : 460;
      const minAlign = enemy.isAceDuel ? 0.62 : 0.72;
      if (distPlayer < maxTorpRange && distPlayer > 50) {
        const alignment = toPlayer.dot(enemyForward) / distPlayer;
        if (alignment > minAlign) {
          const muzzle = enemy.rig.getMuzzleWorldPosition();
          const dir = this.tmpVecC.subVectors(player.position, muzzle).normalize();
          this.spawnEnemyTorpedo(muzzle, dir, enemy.id);
          enemy.torpedoCooldown = enemy.isAceDuel
            ? 4.1 + Math.random() * 0.8
            : 5.2 + Math.random() * 1.4;
          if (distPlayer < maxTorpRange) {
            this.audio.playEnemyLaser();
          }
        }
      }
    }

    if (enemy.burstRemaining > 0) {
      enemy.burstTimer -= dt;
      if (enemy.burstTimer <= 0) {
        enemy.burstRemaining -= 1;
        enemy.burstTimer = 0.18;

        const muzzle = enemy.rig.getMuzzleWorldPosition();
        const aimAtPlayer = enemy.isAceDuel || enemy.aiState === 'dogfight';
        const targetPos = aimAtPlayer ? player.position : cruiser.position;
        const targetVel = aimAtPlayer ? player.velocity : this.tmpVecD.set(0, 0, 0);

        const lead = this.computeInterceptPoint(
          muzzle,
          targetPos,
          targetVel,
          ENEMY_LASER_SPEED,
          this.tmpVecB,
        );
        const spread = aimAtPlayer ? (enemy.isAceDuel ? 8.2 : 9.0) : 14.0;
        lead.x += (Math.random() - 0.5) * spread;
        lead.y += (Math.random() - 0.5) * spread;
        lead.z += (Math.random() - 0.5) * spread;

        const dir = this.tmpVecC.subVectors(lead, muzzle).normalize();
        const boltDamage = aimAtPlayer
          ? 9
          : Math.max(0.65, mission.cruiserMaxHull * 0.008);
        this.spawnEnemyLaser(muzzle, dir, boltDamage, enemy.id);

        if (enemy.position.distanceTo(player.position) < 460) {
          this.audio.playEnemyLaser();
        }
      }
      return;
    }

    enemy.fireCooldown -= dt;
    if (enemy.fireCooldown > 0 || enemy.aiState === 'evade') return;

    const aimAtPlayer = enemy.isAceDuel || enemy.aiState === 'dogfight';
    const targetPos = aimAtPlayer ? player.position : cruiser.position;
    const toTarget = this.tmpVecB.subVectors(targetPos, enemy.position);
    const dist = toTarget.length();
    const maxRange = enemy.isAceDuel ? 440 : aimAtPlayer ? 390 : 370;

    if (dist < maxRange && dist > 35) {
      const alignment = toTarget.dot(enemyForward) / dist;
      if (alignment > (enemy.isAceDuel ? 0.8 : 0.85)) {
        enemy.burstRemaining = aimAtPlayer ? 3 : 4;
        enemy.burstTimer = 0;
        enemy.fireCooldown = enemy.isAceDuel
          ? 2.0 + Math.random() * 1.1
          : aimAtPlayer
            ? 2.3 + Math.random() * 1.4
            : 2.7 + Math.random() * 1.8;
      }
    }
  }

  private updateCruiserPointDefense(
    dt: number,
    cruiser: StarCruiserRig,
    mission: MissionState,
  ): void {
    // Pure 1v1 Ace Duel: cruiser holds fire so the duel is strictly pilot vs rival!
    if (mission.mode === 'duel') return;

    this.cruiserFlakTimer -= dt;
    if (this.cruiserFlakTimer > 0) return;

    let target: EnemyEntity | null = null;
    let bestDist = 560;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const d = e.position.distanceTo(cruiser.position);
      if (d < bestDist) {
        bestDist = d;
        target = e;
      }
    }

    if (!target) {
      this.cruiserFlakTimer = 0.6;
      return;
    }

    const turrets = cruiser.getTurretPositions();
    const origin =
      turrets.length > 0
        ? turrets[Math.floor(Math.random() * turrets.length)]
        : cruiser.position;

    const lead = this.computeInterceptPoint(
      origin,
      target.position,
      target.velocity,
      CRUISER_FLAK_SPEED,
      this.tmpVecA,
    );
    lead.x += (Math.random() - 0.5) * 26;
    lead.y += (Math.random() - 0.5) * 26;
    lead.z += (Math.random() - 0.5) * 26;

    const dir = this.tmpVecB.subVectors(lead, origin).normalize();
    this.spawnCruiserFlak(origin, dir);
    this.cruiserFlakTimer = 0.45 + Math.random() * 0.55;
  }

  private updateProjectiles(
    worldDt: number,
    realDt: number,
    player: PlayerState,
    tuning: FlightTuning,
    cruiser: StarCruiserRig,
    mission: MissionState,
    resolveHits: boolean,
  ): void {
    const playerForward = this.getForwardVector(player.quaternion, this.tmpForward);
    const inRoll =
      player.activeManeuver === 'roll_left' || player.activeManeuver === 'roll_right';
    const inPerfectWindow =
      tuning.mechanics.perfectDeflect && inRoll && this.rollElapsed <= 0.38;

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const isPlayerOwned =
        p.kind === 'player_laser' ||
        p.kind === 'player_overcharge' ||
        p.kind === 'deflected_counter' ||
        p.kind === 'missile' ||
        p.kind === 'limpet' ||
        p.kind === 'bomb';
      const pDt =
        isPlayerOwned && player.gridTimeActive
          ? Math.max(worldDt, realDt * 0.62)
          : worldDt;

      p.age += pDt;

      if (p.age >= p.lifetime) {
        if (p.kind === 'bomb' && resolveHits) {
          this.detonateBomb(p.position, player, mission);
        }
        this.announcedThreatIds.delete(p.id);
        this.removeProjectile(i);
        continue;
      }

      // Two-Stage Macross Swarm Missile: wing-drop splay (0..0.20s), then strict lock-only dodgeable homing (4.0 rad/s, 62° seeker cone)!
      if (p.kind === 'missile') {
        if (p.age < 0.2) {
          // Stage 1: Drop & splay outward visibly off the wings right in front of the chase camera!
          const stage1Speed = Math.min(138, p.velocity.length() + 45 * pDt);
          if (p.velocity.lengthSq() > 0.01) {
            p.velocity.normalize().multiplyScalar(stage1Speed);
          }
        } else {
          // Stage 2: Main solid-rocket motor ignite!
          if (!p.stage2Ignited) {
            p.stage2Ignited = true;
            this.vfx.spawnImpactSparks(p.position, 0xffaa33, 10);
            this.vfx.spawnMissileTrail(p.position, 0xffb84d);
          }

          // Strict lock-only guidance: unlocked/dumb-fire or flare-spoofed missiles NEVER auto-acquire!
          const target: EnemyEntity | null = p.targetId
            ? this.findEnemyById(p.targetId)
            : null;

          if (target && target.alive) {
            const distToTarget = p.position.distanceTo(target.position);

            // Enemy Ace / Raider flare countermeasure + evasive break when missile closes inside 195u!
            if (
              distToTarget < 195 &&
              distToTarget > 48 &&
              target.flareCooldown <= 0 &&
              target.stunnedTimer <= 0
            ) {
              target.flareCooldown = target.isAceDuel ? 6.8 : 9.5;
              this.vfx.spawnImpactSparks(target.position, 0xffd27d, 18);
              this.vfx.spawnMissileTrail(target.position, 0xfff0d0);
              this.enterEvadeState(target, player.position);
              // Spoof this incoming missile so it veers cleanly off-lock!
              p.targetId = null;
              const veerDir = this.tmpVecB
                .copy(p.velocity)
                .normalize()
                .addScaledVector(target.evadeDir, -0.45)
                .normalize();
              p.velocity
                .copy(veerDir)
                .multiplyScalar(Math.min(MISSILE_SPEED, p.velocity.length() + 180 * pDt));
              this.triggerCallout(player, 'RIVAL FLARES // LOCK SPOOFED', 'amber', 1.15);
            } else {
              const intercept = this.computeInterceptPoint(
                p.position,
                target.position,
                target.velocity,
                MISSILE_SPEED,
                this.tmpVecA,
              );
              const desiredDir = this.tmpVecB.subVectors(intercept, p.position).normalize();
              const currentDir = this.tmpVecC.copy(p.velocity).normalize();
              const dot = THREE.MathUtils.clamp(currentDir.dot(desiredDir), -1, 1);

              // Realistic 62° seeker cone: if target whips past the missile, lock breaks cleanly (no 180° U-turns!)
              if (dot < Math.cos(THREE.MathUtils.degToRad(62))) {
                p.targetId = null;
              } else {
                const maxTurn = 4.0 * pDt;
                const ang = Math.acos(dot);
                if (ang > 0.001) {
                  currentDir.lerp(desiredDir, Math.min(1, maxTurn / ang)).normalize();
                }
              }
              const nextSpeed = Math.min(MISSILE_SPEED, p.velocity.length() + 390 * pDt);
              p.velocity.copy(currentDir).multiplyScalar(nextSpeed);
            }
          } else {
            // Dumb-fire / broken-lock missile flies straight
            p.targetId = null;
            const nextSpeed = Math.min(MISSILE_SPEED, p.velocity.length() + 360 * pDt);
            p.velocity.normalize().multiplyScalar(nextSpeed);
          }
        }

        const dir = this.tmpVecA.copy(p.velocity).normalize();
        p.mesh.quaternion.setFromUnitVectors(this.unitY, dir);

        // Pulsing fiery white-hot / amber-orange rocket engine flare
        if (p.flareGroup) {
          p.pulsePhase += pDt * 34;
          const stageBoost = p.stage2Ignited ? 1.28 : 0.82;
          const flicker = stageBoost * (0.9 + Math.sin(p.pulsePhase) * 0.22);
          p.flareGroup.scale.set(flicker, flicker * 1.35, flicker);
        }

        // Tail nozzle world position for crisp ribbon & dense billowing smoke puffs
        const tailPos = this.tmpVecB.copy(p.position).addScaledVector(dir, -2.5);
        if (p.ribbon) {
          this.updateMissileRibbon(p.ribbon, tailPos, pDt);
        }

        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.016;
          const trailColor = Math.random() < 0.62 ? 0xfff0d6 : 0xffa83e;
          this.vfx.spawnMissileTrail(tailPos, trailColor);
        }
      }

      // Deflected Supercharged Counter-Shot light homing back to attacker!
      if (p.kind === 'deflected_counter') {
        if (p.targetId) {
          const target = this.findEnemyById(p.targetId);
          if (target && target.alive) {
            const desiredDir = this.tmpVecB.subVectors(target.position, p.position).normalize();
            const currentDir = this.tmpVecC.copy(p.velocity).normalize();
            currentDir.lerp(desiredDir, Math.min(1, 5.5 * pDt)).normalize();
            p.velocity.copy(currentDir).multiplyScalar(DEFLECT_COUNTER_SPEED);
            p.mesh.quaternion.setFromUnitVectors(this.unitY, currentDir);
          }
        }
        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.024;
          this.vfx.spawnMissileTrail(p.position, 0x4ef8ff);
        }
      }

      // Incoming Enemy Homing Torpedo/Missile (dodgeable via ROLL, LOOP, or breaking its 65° seeker cone!)
      if (p.kind === 'enemy_torpedo') {
        const distToPlayer = p.position.distanceTo(player.position);
        const isEvadingManeuver = inRoll || player.activeManeuver === 'loop';

        if (p.targetId !== 'evaded') {
          const desiredDir = this.tmpVecB.subVectors(player.position, p.position).normalize();
          const currentDir = this.tmpVecC.copy(p.velocity).normalize();
          const dot = THREE.MathUtils.clamp(currentDir.dot(desiredDir), -1, 1);

          // Break lock on ROLL/LOOP within 130u (when not already reflecting via Perfect Deflect) or past 65° seeker cone!
          if (
            (isEvadingManeuver && distToPlayer < 130 && (!inPerfectWindow || distToPlayer > 55)) ||
            dot < Math.cos(THREE.MathUtils.degToRad(65))
          ) {
            p.targetId = 'evaded';
            if (distToPlayer < 145) {
              this.triggerCallout(player, 'MISSILE EVADED!', 'emerald', 1.1);
            }
          } else {
            const maxTurn = 1.75 * pDt;
            const ang = Math.acos(dot);
            if (ang > 0.001) {
              currentDir.lerp(desiredDir, Math.min(1, maxTurn / ang)).normalize();
            }
            p.velocity.copy(currentDir).multiplyScalar(ENEMY_TORPEDO_SPEED);
          }
        }

        p.pulsePhase += pDt * 13;
        const pulse = 1 + Math.sin(p.pulsePhase) * 0.25;
        p.mesh.scale.setScalar(pulse);
        p.mesh.rotation.x += pDt * 4.2;
        p.mesh.rotation.y += pDt * 5.6;

        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.026;
          this.vfx.spawnMissileTrail(p.position, 0xff3b6b);
        }
      }

      // Magnetic Plasma Limpet (forward magnetic snap OR hovering tailgater mine)
      if (p.kind === 'limpet') {
        p.pulsePhase += pDt * 14;
        const pulse = 1 + Math.sin(p.pulsePhase) * 0.22;
        p.mesh.scale.setScalar(pulse);
        p.mesh.rotation.y += pDt * 5.5;
        p.mesh.rotation.z += pDt * 4.0;

        if (p.proxMine) {
          p.velocity.multiplyScalar(Math.exp(-2.2 * pDt));
        } else {
          // Generous magnetic pull toward target or any raider within 28u
          let magTarget: EnemyEntity | null = p.targetId
            ? this.findEnemyById(p.targetId)
            : null;
          if (!magTarget || !magTarget.alive) {
            magTarget = null;
            let bestDist = 32;
            for (let j = 0; j < this.enemies.length; j++) {
              const e = this.enemies[j];
              if (!e.alive) continue;
              const d = e.position.distanceTo(p.position);
              if (d < bestDist) {
                bestDist = d;
                magTarget = e;
              }
            }
          }
          if (magTarget) {
            const desiredDir = this.tmpVecB.subVectors(magTarget.position, p.position).normalize();
            const currentDir = this.tmpVecC.copy(p.velocity).normalize();
            const dist = magTarget.position.distanceTo(p.position);
            const pullRate = dist < 45 ? 10.5 : 3.2;
            currentDir.lerp(desiredDir, Math.min(1, pullRate * pDt)).normalize();
            p.velocity.copy(currentDir).multiplyScalar(LIMPET_SPEED);
          }
        }

        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = p.proxMine ? 0.14 : 0.032;
          this.vfx.spawnMissileTrail(p.position, 0x45f2ff);
        }
      }

      // Pulsing Heavy Proton Bomb animation & trail
      if (p.kind === 'bomb') {
        p.pulsePhase += pDt * 11;
        const pulse = 1 + Math.sin(p.pulsePhase) * 0.22;
        p.mesh.scale.setScalar(pulse);
        p.mesh.rotation.x += pDt * 3.8;
        p.mesh.rotation.y += pDt * 5.2;

        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.042;
          this.vfx.spawnMissileTrail(p.position, 0xffb85c);
        }
      }

      // Advance position along swept segment
      const prevPos = this.tmpVecD.copy(p.position);
      p.position.addScaledVector(p.velocity, pDt);
      p.mesh.position.copy(p.position);

      if (!resolveHits) continue;

      let hit = false;

      if (
        p.kind === 'player_laser' ||
        p.kind === 'player_overcharge' ||
        p.kind === 'deflected_counter' ||
        p.kind === 'missile' ||
        p.kind === 'limpet' ||
        p.kind === 'bomb'
      ) {
        const hitRadius =
          p.kind === 'bomb'
            ? 26
            : p.kind === 'limpet'
              ? p.proxMine
                ? 30
                : 13
              : p.kind === 'missile'
                ? 9.5
                : p.kind === 'deflected_counter'
                  ? 11.0
                  : 8.5;

        for (let j = 0; j < this.enemies.length; j++) {
          const enemy = this.enemies[j];
          if (!enemy.alive) continue;

          if (this.segmentHitsSphere(prevPos, p.position, enemy.position, hitRadius)) {
            if (p.kind === 'bomb') {
              this.detonateBomb(p.position, player, mission);
            } else if (p.kind === 'limpet') {
              this.stickLimpetToEnemy(enemy, player);
            } else if (p.kind === 'missile') {
              // VISCERAL MACROSS MISSILE DETONATION JUICE!
              this.vfx.spawnExplosion(p.position, 2.35, 0xff8c2b);
              this.vfx.spawnImpactSparks(p.position, 0xffe082, 20);
              this.audio.playMissileImpact();
              this.onHaptic?.('missileImpact');
              this.onCameraShake(0.36);
              if (this.missileHitstopCooldown <= 0) {
                player.hitstopTimer = Math.max(player.hitstopTimer, 0.035);
                this.missileHitstopCooldown = 0.22;
              }
              this.recentMissileHitCount += 1;
              this.recentMissileHitTimer = 0.85;
              this.triggerCallout(
                player,
                this.recentMissileHitCount >= 2 ? 'SWARM HIT!' : 'MISSILE IMPACT!',
                'amber',
                1.15,
              );

              this.damageEnemy(enemy, p.damage, 1.0, player, mission, true);
              for (let k = 0; k < this.enemies.length; k++) {
                const other = this.enemies[k];
                if (other === enemy || !other.alive) continue;
                if (other.position.distanceTo(p.position) < 26) {
                  this.damageEnemy(other, 22, 1.0, player, mission, true);
                }
              }
            } else if (p.kind === 'deflected_counter') {
              this.vfx.spawnExplosion(p.position, 1.15, 0x3ef8ff);
              this.audio.playExplosion(0.95);
              this.onCameraShake(0.35);
              this.damageEnemy(enemy, p.damage, 1.3, player, mission, true);
            } else {
              this.vfx.spawnImpactSparks(
                p.position,
                enemy.shield > 0
                  ? p.kind === 'player_overcharge'
                    ? 0xa4ffff
                    : 0x62f2ff
                  : 0xffaa44,
                p.kind === 'player_overcharge' ? 12 : 8,
              );
              this.damageEnemy(enemy, p.damage, p.shieldDamageMult, player, mission, true);
            }
            hit = true;
            break;
          }
        }
      } else if (p.kind === 'cruiser_flak') {
        for (let j = 0; j < this.enemies.length; j++) {
          const enemy = this.enemies[j];
          if (!enemy.alive) continue;
          if (this.segmentHitsSphere(prevPos, p.position, enemy.position, 7.5)) {
            this.vfx.spawnImpactSparks(p.position, 0x4dffb8, 7);
            if (enemy.shield > 0) {
              enemy.shield = Math.max(0, enemy.shield - p.damage);
              enemy.shieldFlash = 0.85;
              enemy.shieldRegenDelay = 5.0;
            } else if (enemy.hp > 14) {
              enemy.hp = Math.max(14, enemy.hp - p.damage);
            }
            hit = true;
            break;
          }
        }
      } else if (p.kind === 'enemy_laser' || p.kind === 'enemy_torpedo') {
        const distToPlayer = p.position.distanceTo(player.position);
        const directHitRadius = p.kind === 'enemy_torpedo' ? 8.2 : 6.4;
        const struckShip = this.segmentHitsSphere(
          prevPos,
          p.position,
          player.position,
          directHitRadius,
        );

        // PERFECT DEFLECT BARREL ROLL (first 0.38s within 55u OR direct strike during roll!)
        if (
          tuning.mechanics.perfectDeflect &&
          inRoll &&
          ((inPerfectWindow && distToPlayer <= 55) || struckShip)
        ) {
          this.executePerfectDeflect(p, player, playerForward, mission);
          continue;
        }

        if (struckShip) {
          if (inRoll) {
            // Classic Star Fox fallback roll deflection when perfectDeflect toggle is off
            this.vfx.spawnImpactSparks(p.position, 0x5beeff, 13);
            this.audio.playShieldHit(false);
            p.velocity.negate();
            p.velocity.x += (Math.random() - 0.5) * 140;
            p.velocity.y += (Math.random() - 0.5) * 140;
            p.velocity.z += (Math.random() - 0.5) * 140;
            p.kind = 'cruiser_flak';
            p.lifetime = Math.min(p.lifetime, p.age + 0.45);
            const deflectedDir = this.tmpVecA.copy(p.velocity).normalize();
            p.mesh.quaternion.setFromUnitVectors(this.unitY, deflectedDir);
          } else {
            if (p.kind === 'enemy_torpedo') {
              this.vfx.spawnExplosion(p.position, 1.15, 0xff2b55);
              this.audio.playExplosion(0.9);
            }
            this.applyPlayerDamage(p.damage, p.position, player, mission);
            hit = true;
          }
        } else if (
          this.segmentHitsSphere(
            prevPos,
            p.position,
            cruiser.position,
            Math.max(42, cruiser.boundingRadius * 0.72),
          )
        ) {
          this.vfx.spawnImpactSparks(p.position, 0xff5a6e, 8);
          if (mission.mode !== 'sandbox' && mission.mode !== 'duel') {
            mission.cruiserHull = Math.max(0, mission.cruiserHull - p.damage);
            const hullRatio = mission.cruiserHull / Math.max(1, mission.cruiserMaxHull);
            if (!this.lowCruiserWarned && hullRatio < 0.48) {
              this.lowCruiserWarned = true;
              this.setRadio(
                mission,
                SPEAKER_CRUISER,
                'Subtlety Optional, they are scuffing my ventral plating. Some urgency would be appreciated.',
                4.8,
              );
            }
          }
          hit = true;
        }
      }

      if (hit) {
        this.announcedThreatIds.delete(p.id);
        this.removeProjectile(i);
      }
    }
  }

  private executePerfectDeflect(
    p: Projectile,
    player: PlayerState,
    playerForward: THREE.Vector3,
    mission: MissionState,
  ): void {
    this.announcedThreatIds.delete(p.id);

    // Pick attacker (or nearest alive enemy) to return fire straight back at them!
    let attacker: EnemyEntity | null = p.ownerEnemyId
      ? this.findEnemyById(p.ownerEnemyId)
      : null;
    if (!attacker || !attacker.alive) {
      let bestDist = Infinity;
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (!e.alive) continue;
        const d = e.position.distanceTo(player.position);
        if (d < bestDist) {
          bestDist = d;
          attacker = e;
        }
      }
    }

    const counterDir = this.tmpVecA;
    if (attacker) {
      counterDir.subVectors(attacker.position, p.position).normalize();
    } else {
      counterDir.copy(p.velocity).negate().normalize();
    }

    // Swap mesh to a blazing supercharged electric-cyan counter-bolt
    this.combatRoot.remove(p.mesh);
    const group = new THREE.Group();
    const outer = new THREE.Mesh(this.counterOuterGeo, this.counterOuterMat);
    const core = new THREE.Mesh(this.overchargeCoreGeo, this.boltCoreMat);
    group.add(outer);
    group.add(core);
    group.position.copy(p.position);
    group.quaternion.setFromUnitVectors(this.unitY, counterDir);
    this.combatRoot.add(group);

    p.mesh = group;
    p.kind = 'deflected_counter';
    p.velocity.copy(counterDir).multiplyScalar(DEFLECT_COUNTER_SPEED);
    p.age = 0;
    p.lifetime = 3.0;
    p.damage = 55;
    p.shieldDamageMult = 1.3;
    p.targetId = attacker ? attacker.id : null;
    p.ownerEnemyId = null;

    this.vfx.spawnImpactSparks(p.position, 0x4ef8ff, 18);

    // Grant visceral hitstop + shield/boost/sync rewards once per roll burst
    if (this.deflectRewardCooldown <= 0) {
      this.deflectRewardCooldown = 0.28;
      player.hitstopTimer = 0.065;
      player.perfectDeflectTimer = 1.0;
      player.shield = Math.min(player.maxShield, player.shield + 35);
      player.shieldFlash = 1.0;
      player.boostEnergy = Math.min(100, player.boostEnergy + 30);
      player.mindSync = Math.min(100, player.mindSync + 28);

      this.vfx.spawnDeflectRing(player.position, playerForward);
      this.audio.playPerfectDeflect();
      this.onCameraShake(0.36);
      this.triggerCallout(player, 'PERFECT DEFLECT! +35 SHD', 'cyan', 1.45);

      if (this.deflectQuipCooldown <= 0 && mission.radioTimer <= 0.35) {
        const line = DEFLECT_QUIPS[this.deflectQuipIndex % DEFLECT_QUIPS.length];
        this.deflectQuipIndex += 1;
        this.setRadio(mission, SPEAKER_MIND, line, 3.6);
        this.deflectQuipCooldown = 10;
      }
    }
  }

  private updateIncomingThreats(player: PlayerState): void {
    this.incomingThreats.length = 0;
    let hasDeflectable = false;

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.kind !== 'enemy_laser' && p.kind !== 'enemy_torpedo') continue;

      this.tmpVecA.subVectors(player.position, p.position);
      const dist = this.tmpVecA.length();
      if (dist > 160 || dist < 0.5) continue;

      const closingSpeed = p.velocity.dot(this.tmpVecA) / dist;
      if (closingSpeed <= 18) continue;

      const timeToImpact = dist / closingSpeed;
      const deflectable = (dist <= 135 && timeToImpact < 0.72) || dist <= 58;
      if (deflectable) {
        hasDeflectable = true;
      }

      this.incomingThreats.push({
        id: p.id,
        position: p.position.clone(),
        kind: p.kind === 'enemy_torpedo' ? 'torpedo' : 'bolt',
        timeToImpact,
        deflectable,
      });

      // Audio chirp warning on newly incoming plasma torpedoes
      if (
        p.kind === 'enemy_torpedo' &&
        deflectable &&
        !this.announcedThreatIds.has(p.id)
      ) {
        this.announcedThreatIds.add(p.id);
        this.audio.playThreatWarning();
      }
    }

    player.threatIncoming = hasDeflectable;
  }

  private stickLimpetToEnemy(enemy: EnemyEntity, player: PlayerState): void {
    if (!enemy.limpetMesh) {
      const orb = this.createLimpetMesh();
      orb.position.set(0, 1.35, -1.1);
      orb.scale.setScalar(1.1);
      enemy.rig.group.add(orb);
      enemy.limpetMesh = orb;
    }
    enemy.limpetAttached = true;
    enemy.limpetTimer = 1.6;
    enemy.limpetBeepTimer = 0.42;

    this.vfx.spawnImpactSparks(enemy.position, 0x38f5ff, 16);
    this.audio.playLimpetStick();
    this.onCameraShake(0.2);
    this.triggerCallout(player, 'STUCK!', 'amber', 1.35);
    player.hitConfirmTimer = 1.0;
  }

  private detonateAttachedLimpet(
    enemy: EnemyEntity,
    player: PlayerState,
    mission: MissionState,
  ): void {
    const pos = enemy.position.clone();
    if (enemy.limpetMesh) {
      enemy.rig.group.remove(enemy.limpetMesh);
      enemy.limpetMesh = null;
    }
    enemy.limpetAttached = false;
    enemy.limpetTimer = 0;

    this.vfx.spawnExplosion(pos, 2.15, 0xffaa33);
    this.vfx.spawnExplosion(pos, 1.45, 0x38f2ff);
    this.audio.playExplosion(1.75);
    this.onCameraShake(0.78);

    // 115 massive direct damage + nearby splash!
    this.damageEnemy(enemy, 115, 1.25, player, mission, true);
    for (let i = 0; i < this.enemies.length; i++) {
      const other = this.enemies[i];
      if (other === enemy || !other.alive) continue;
      if (other.position.distanceTo(pos) < 38) {
        this.damageEnemy(other, 62, 1.0, player, mission, true);
      }
    }
  }

  private detonateBomb(
    pos: THREE.Vector3,
    player: PlayerState,
    mission: MissionState,
  ): void {
    this.vfx.spawnExplosion(pos, 2.55, 0xffaa33);
    this.vfx.spawnExplosion(pos, 1.6, 0x4ef2ff);
    this.audio.playExplosion(2.0);
    this.onCameraShake(0.95);

    const blastRadius = 62;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const dist = e.position.distanceTo(pos);
      if (dist <= blastRadius) {
        const falloff =
          dist <= 36 ? 1.0 : 1.0 - ((dist - 36) / (blastRadius - 36)) * 0.35;
        this.damageEnemy(e, 130 * falloff, 1.15, player, mission, true);
      }
    }
  }

  private damageEnemy(
    enemy: EnemyEntity,
    amount: number,
    shieldDamageMult: number,
    player: PlayerState,
    mission: MissionState,
    fromPlayer: boolean,
  ): void {
    if (!enemy.alive) return;

    enemy.hitRevealTimer = 2.5;

    // 1.6x weak-point crit damage during Ship Mind Grid-Time!
    const gridCritMult = fromPlayer && player.gridTimeActive ? 1.6 : 1.0;
    let remaining = amount * gridCritMult;
    enemy.shieldRegenDelay = enemy.isAceDuel ? 5.5 : 6.5;

    const prevShield = enemy.shield;
    if (enemy.shield > 0) {
      const effectiveShieldDamage = remaining * Math.max(1, shieldDamageMult);
      if (effectiveShieldDamage <= enemy.shield) {
        enemy.shield -= effectiveShieldDamage;
        remaining = 0;
      } else {
        const usedRatio = enemy.shield / effectiveShieldDamage;
        enemy.shield = 0;
        remaining *= 1 - usedRatio;
      }
      enemy.shieldFlash = 1.0;
    }

    const shieldJustBroke = prevShield > 0 && enemy.shield <= 0;
    if (shieldJustBroke) {
      this.vfx.spawnImpactSparks(enemy.position, 0x38e8ff, 18);
      this.onHaptic?.('shieldBreak');
      if (fromPlayer) {
        this.triggerCallout(player, 'SHIELD BROKEN!', 'cyan', 1.2);
      }
    }

    if (remaining > 0) {
      enemy.hp = Math.max(0, enemy.hp - remaining);
    }

    // Ace Duel <50% hull tactical banter!
    if (
      enemy.isAceDuel &&
      !enemy.halfHullAnnounced &&
      enemy.hp > 0 &&
      enemy.hp <= enemy.maxHp * 0.5
    ) {
      enemy.halfHullAnnounced = true;
      this.setRadio(
        mission,
        SPEAKER_MIND,
        'Rival shields cracked—paint them with Swarm Missiles and finish the pass!',
        4.8,
      );
    }

    // Provoke non-stunned raider to turn & fight or juke when hit by player
    if (fromPlayer && enemy.alive && enemy.hp > 0 && enemy.stunnedTimer <= 0) {
      if (enemy.shield <= 0 && enemy.aiState !== 'evade' && Math.random() < 0.3) {
        this.enterEvadeState(enemy, player.position);
      } else if (enemy.aiState === 'strafe_cruiser') {
        enemy.aiState = 'dogfight';
        enemy.stateTimer = 7.0 + Math.random() * 3.5;
      }
    }

    if (enemy.hp <= 0) {
      const hadLimpet = enemy.limpetAttached;
      if (enemy.limpetMesh) {
        enemy.rig.group.remove(enemy.limpetMesh);
        enemy.limpetMesh = null;
      }
      enemy.limpetAttached = false;
      enemy.alive = false;
      this.combatRoot.remove(enemy.rig.group);

      if (player.lockTargetId === enemy.id) {
        player.lockTargetId = null;
        player.lockProgress = 0;
      }

      if (enemy.isAceDuel) {
        this.vfx.spawnExplosion(enemy.position, 2.5, 0xff7828);
        this.vfx.spawnExplosion(enemy.position, 1.6, 0x3ef2ff);
        this.audio.playExplosion(1.85);
        this.onCameraShake(0.85);
        player.hitstopTimer = Math.max(player.hitstopTimer, 0.055);
      } else {
        this.vfx.spawnExplosion(enemy.position, hadLimpet ? 2.0 : 1.55, 0xff6b2b);
        if (hadLimpet) {
          this.vfx.spawnExplosion(enemy.position, 1.3, 0x38f2ff);
        }
        this.audio.playExplosion(1.35);
        this.onCameraShake(0.65);
      }

      mission.kills += 1;
      mission.enemiesDestroyed += 1;
      const baseScore = enemy.isAceDuel ? 1000 : 500;
      mission.score += player.gridTimeActive ? Math.round(baseScore * 1.5) : baseScore;

      if (fromPlayer) {
        player.hitConfirmTimer = 1.0;
        player.killConfirmTimer = 1.0;
        if (!player.gridTimeActive) {
          player.mindSync = Math.min(100, player.mindSync + 18);
        }
        this.audio.playHitConfirm(true);
        this.onHaptic?.('kill');
      }

      // Drop rare Nanite Repair Cell (35% normally, 100% if player hull < 65)
      if (player.hull < 65 || Math.random() < 0.35) {
        this.spawnRepairPickup(enemy.position, mission.arena === 'planetary');
      }

      const remainingEnemies = this.enemies.filter((e) => e.alive).length;
      if (mission.mode === 'mission1') {
        mission.objectiveText =
          remainingEnemies > 0
            ? `Intercept hostile VFP raiders (${mission.enemiesDestroyed}/${mission.enemiesTotal})`
            : 'Sector clear — GSV Reasonable Force secure';
      } else if (mission.mode === 'duel' && remainingEnemies === 0) {
        mission.objectiveText = 'Ace Rival eliminated — Next challenger ready';
      }

      if (remainingEnemies > 0) {
        if (!this.firstKillAnnounced) {
          this.firstKillAnnounced = true;
          this.setRadio(
            mission,
            SPEAKER_MIND,
            'Scratch one. Frankly, their evasion math was embarrassing.',
            4.2,
          );
        } else {
          const line = KILL_QUIPS[this.killQuipIndex % KILL_QUIPS.length];
          this.killQuipIndex += 1;
          this.setRadio(mission, SPEAKER_MIND, line, 3.8);
        }
      }
    } else if (fromPlayer) {
      player.hitConfirmTimer = 1.0;
      if (!player.gridTimeActive) {
        player.mindSync = Math.min(100, player.mindSync + 2.5);
      }
      this.audio.playHitConfirm(false);
      if (!shieldJustBroke) {
        this.onHaptic?.('hit');
      }
    }
  }

  private applyPlayerDamage(
    amount: number,
    hitPos: THREE.Vector3,
    player: PlayerState,
    mission: MissionState,
  ): void {
    const hadShield = player.shield > 0;
    let remaining = amount;

    player.shieldRegenDelay = 4.2;
    player.shieldRecharging = false;
    this.onHaptic?.('playerHit');

    if (player.shield > 0) {
      const absorbed = Math.min(player.shield, remaining);
      player.shield -= absorbed;
      remaining -= absorbed;
      player.shieldFlash = 1.0;

      const broken = hadShield && player.shield <= 0;
      this.vfx.spawnImpactSparks(hitPos, 0x5beeff, broken ? 18 : 10);
      this.audio.playShieldHit(broken);
      this.onCameraShake(broken ? 0.62 : 0.26);

      if (broken) {
        this.setRadio(
          mission,
          SPEAKER_MIND,
          'Shields down! Barrel roll on incoming threats to recharge!',
          3.8,
        );
      }
    }

    if (remaining > 0) {
      player.hull = Math.max(0, player.hull - remaining);
      player.damageFlash = 1.0;
      this.vfx.spawnImpactSparks(hitPos, 0xff5a36, 12);
      this.audio.playHullHit();
      this.onCameraShake(0.48);

      if (mission.mode === 'sandbox' && player.hull <= 12) {
        player.hull = player.maxHull;
        player.repairFlash = 1.0;
        this.audio.playPickup();
        this.setRadio(
          mission,
          SPEAKER_MIND,
          'Flight Lab safety nanites engaged. Hull restored—try that maneuver again.',
          3.8,
        );
      }
    }
  }

  private spawnRepairPickup(pos: THREE.Vector3, isPlanetary: boolean): void {
    this.entityCounter += 1;
    const spawnPos = pos.clone();
    if (isPlanetary) {
      spawnPos.y = Math.max(30, spawnPos.y);
    }
    const group = new THREE.Group();
    const crystal = new THREE.Mesh(this.pickupCrystalGeo, this.pickupCrystalMat);
    const ring = new THREE.Mesh(this.pickupRingGeo, this.pickupRingMat);
    const glow = new THREE.Mesh(this.pickupGlowGeo, this.pickupGlowMat);

    group.add(crystal);
    group.add(ring);
    group.add(glow);
    group.position.copy(spawnPos);
    this.combatRoot.add(group);

    this.pickups.push({
      id: `pickup-${this.entityCounter}`,
      type: 'repair',
      mesh: group,
      ring,
      position: spawnPos,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.5) * 6,
      ),
      age: 0,
      lifetime: 38,
      magnetized: false,
    });
  }

  private updatePickups(
    dt: number,
    time: number,
    player: PlayerState,
    mission: MissionState,
    allowCollect: boolean,
  ): void {
    const isPlanetary = mission.arena === 'planetary';
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.age += dt;
      if (p.age >= p.lifetime) {
        this.combatRoot.remove(p.mesh);
        this.pickups.splice(i, 1);
        continue;
      }

      p.mesh.rotation.y += dt * 2.4;
      p.ring.rotation.x = time * 2.8 + i;
      p.ring.rotation.z = time * 1.9;
      const pulse = 1 + Math.sin(time * 5.2 + i) * 0.12;
      p.mesh.scale.setScalar(pulse);

      if (allowCollect) {
        const toPlayer = this.tmpVecA.subVectors(player.position, p.position);
        const dist = toPlayer.length();

        if (dist < 44 || p.magnetized) {
          p.magnetized = true;
          const pullSpeed = Math.max(115, player.speed + 75);
          if (dist > 0.01) {
            p.velocity.copy(toPlayer).multiplyScalar(pullSpeed / dist);
          }
        } else {
          p.velocity.multiplyScalar(Math.exp(-1.5 * dt));
        }

        p.position.addScaledVector(p.velocity, dt);
        if (isPlanetary) {
          p.position.y = Math.max(26, p.position.y);
        }
        p.mesh.position.copy(p.position);

        if (dist < 10.5) {
          player.hull = Math.min(player.maxHull, player.hull + 35);
          player.missileAmmo = Math.min(
            player.maxMissileAmmo,
            player.missileAmmo + 3,
          );
          player.limpetAmmo = Math.min(player.maxLimpetAmmo, player.limpetAmmo + 1);
          player.repairFlash = 1.0;
          mission.score += 150;
          this.audio.playPickup();
          this.vfx.spawnImpactSparks(player.position, 0x26ffa6, 16);
          this.triggerCallout(player, '+35 HULL // +3 MSL', 'emerald', 1.2);
          this.setRadio(
            mission,
            SPEAKER_MIND,
            'Nanites absorbed. Hull integrity looking much less tragic.',
            3.8,
          );

          this.combatRoot.remove(p.mesh);
          this.pickups.splice(i, 1);
          continue;
        }
      } else {
        p.position.addScaledVector(p.velocity, dt);
        p.mesh.position.copy(p.position);
      }
    }
  }

  private syncEnemyPaintCounts(player: PlayerState): void {
    for (let i = 0; i < this.enemies.length; i++) {
      this.enemies[i].paintCount = 0;
    }
    for (let j = 0; j < player.paintedTargetIds.length; j++) {
      const target = this.findEnemyById(player.paintedTargetIds[j]);
      if (target && target.alive) {
        target.paintCount += 1;
      }
    }
  }

  private updateMissionProgress(
    dt: number,
    player: PlayerState,
    mission: MissionState,
  ): void {
    const aliveCount = this.enemies.filter((e) => e.alive).length;

    if (mission.mode === 'sandbox') {
      mission.cruiserHull = mission.cruiserMaxHull;
      if (aliveCount === 0) {
        this.sandboxRespawnTimer += dt;
        if (this.sandboxRespawnTimer >= 2.6) {
          this.sandboxRespawnTimer = 0;
          this.spawnNextWave(mission);
        }
      } else {
        this.sandboxRespawnTimer = 0;
      }
      return;
    }

    if (mission.mode === 'duel') {
      mission.cruiserHull = mission.cruiserMaxHull;
    }

    if (player.hull <= 0) {
      mission.phase = 'defeat';
      player.gridTimeActive = false;
      this.vfx.spawnExplosion(player.position, 2.0, 0xff5a2b);
      this.audio.playExplosion(1.8);
      this.onCameraShake(1.0);
      this.setRadio(
        mission,
        SPEAKER_CRUISER,
        'Subtlety Optional—transponder lost! Launching emergency recovery drones.',
        5.5,
      );
      return;
    }

    if (mission.mode !== 'duel' && mission.cruiserHull <= 0) {
      mission.phase = 'defeat';
      player.gridTimeActive = false;
      this.vfx.spawnExplosion(mission.cruiserPosition, 3.2, 0xff642b);
      this.audio.playExplosion(2.2);
      this.onCameraShake(1.1);
      this.setRadio(
        mission,
        SPEAKER_MIND,
        'GSV Reasonable Force is down. That... was decidedly not the optimal outcome.',
        5.5,
      );
      return;
    }

    if (aliveCount === 0) {
      mission.phase = 'victory';
      player.gridTimeActive = false;
      if (mission.mode === 'duel') {
        mission.score += 1500;
        mission.objectiveText = 'Ace Rival eliminated — Ready for next duel';
        this.setRadio(
          mission,
          SPEAKER_MIND,
          'Ace rival splashed. Honestly, they talked a much bigger game on open comms.',
          5.5,
        );
      } else {
        mission.score += Math.round(
          (mission.cruiserHull / Math.max(1, mission.cruiserMaxHull)) * 1000,
        );
        this.setRadio(
          mission,
          SPEAKER_CRUISER,
          'Well flown, Subtlety Optional. Hull paint barely scuffed.',
          5.5,
        );
      }
    }
  }

  private enterEvadeState(enemy: EnemyEntity, threatPos: THREE.Vector3): void {
    enemy.aiState = 'evade';
    enemy.stateTimer = 2.0 + Math.random() * 1.3;
    const away = this.tmpVecB.subVectors(enemy.position, threatPos).normalize();
    const side = this.tmpVecC.crossVectors(away, this.worldUp);
    if (side.lengthSq() < 0.01) side.set(1, 0, 0);
    side.normalize().multiplyScalar(Math.random() < 0.5 ? 1 : -1);
    enemy.evadeDir
      .copy(side)
      .multiplyScalar(0.78)
      .addScaledVector(away, 0.45)
      .addScaledVector(this.worldUp, (Math.random() - 0.5) * 0.45)
      .normalize();
  }

  private triggerCallout(
    player: PlayerState,
    text: string,
    color: 'cyan' | 'amber' | 'emerald' | 'crimson',
    duration: number,
  ): void {
    player.calloutText = text;
    player.calloutColor = color;
    player.calloutTimer = duration;
  }

  private setRadio(
    mission: MissionState,
    speaker: string,
    message: string,
    duration: number,
  ): void {
    mission.radioSpeaker = speaker;
    mission.radioMessage = message;
    mission.radioTimer = duration;
  }

  private removeProjectile(index: number): void {
    const p = this.projectiles[index];
    if (p.ribbon) {
      this.detachMissileRibbon(p.ribbon);
      p.ribbon = undefined;
    }
    this.combatRoot.remove(p.mesh);
    this.projectiles.splice(index, 1);
  }

  private findEnemyById(id: string): EnemyEntity | null {
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].id === id) return this.enemies[i];
    }
    return null;
  }

  private getForwardVector(
    quaternion: THREE.Quaternion,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    return out.set(0, 0, -1).applyQuaternion(quaternion).normalize();
  }

  private orientShipQuaternion(
    forward: THREE.Vector3,
    upHint: THREE.Vector3,
    out: THREE.Quaternion,
  ): THREE.Quaternion {
    const zAxis = this.orientZ.copy(forward).negate().normalize();
    const xAxis = this.orientX.crossVectors(upHint, zAxis);
    if (xAxis.lengthSq() < 0.0001) {
      xAxis.set(1, 0, 0);
    } else {
      xAxis.normalize();
    }
    const yAxis = this.orientY.crossVectors(zAxis, xAxis).normalize();
    this.tmpMat4.makeBasis(xAxis, yAxis, zAxis);
    return out.setFromRotationMatrix(this.tmpMat4);
  }

  private computeInterceptPoint(
    shooterPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    targetVel: THREE.Vector3,
    projectileSpeed: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const dist = shooterPos.distanceTo(targetPos);
    const t0 = Math.min(2.2, dist / Math.max(1, projectileSpeed));
    out.copy(targetPos).addScaledVector(targetVel, t0);
    const dist2 = shooterPos.distanceTo(out);
    const t1 = Math.min(2.2, dist2 / Math.max(1, projectileSpeed));
    return out.copy(targetPos).addScaledVector(targetVel, t1);
  }

  private segmentHitsSphere(
    a: THREE.Vector3,
    b: THREE.Vector3,
    center: THREE.Vector3,
    radius: number,
  ): boolean {
    const abX = b.x - a.x;
    const abY = b.y - a.y;
    const abZ = b.z - a.z;
    const lenSq = abX * abX + abY * abY + abZ * abZ;

    let t = 0;
    if (lenSq > 0.000001) {
      t =
        ((center.x - a.x) * abX +
          (center.y - a.y) * abY +
          (center.z - a.z) * abZ) /
        lenSq;
      t = Math.max(0, Math.min(1, t));
    }

    const closestX = a.x + abX * t;
    const closestY = a.y + abY * t;
    const closestZ = a.z + abZ * t;
    const dx = center.x - closestX;
    const dy = center.y - closestY;
    const dz = center.z - closestZ;
    return dx * dx + dy * dy + dz * dz <= radius * radius;
  }
}
