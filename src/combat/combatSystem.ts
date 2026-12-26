import * as THREE from 'three';
import { createRaider, type RaiderRig } from '../ships/raider';
import type { ValkyrieRig } from '../ships/valkyrie';
import type { StarCruiserRig } from '../ships/cruiser';
import type {
  ControlInput,
  EnemySnapshot,
  FlightTuning,
  GameMode,
  ManeuverType,
  MissionState,
  PickupSnapshot,
  PlayerState,
  WeaponType,
} from '../types';
import type { SoundEngine } from '../audio/soundEngine';
import type { VFXSystem } from './vfx';

type ProjectileKind =
  | 'player_laser'
  | 'player_salvo'
  | 'enemy_laser'
  | 'cruiser_flak'
  | 'missile'
  | 'bomb';

interface Projectile {
  kind: ProjectileKind;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  lifetime: number;
  damage: number;
  targetId: string | null;
  trailTimer: number;
  pulsePhase: number;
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
  aiState: 'strafe_cruiser' | 'dogfight' | 'evade';
  stateTimer: number;
  fireCooldown: number;
  burstRemaining: number;
  burstTimer: number;
  orbitAngle: number;
  orbitDir: number;
  altitudeOffset: number;
  evadeDir: THREE.Vector3;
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

const PLAYER_LASER_SPEED = 460;
const ENEMY_LASER_SPEED = 320;
const CRUISER_FLAK_SPEED = 370;
const MISSILE_SPEED = 295;
const BOMB_SPEED = 190;

const WEAPON_ORDER: WeaponType[] = ['laser', 'missile', 'bomb'];

export class CombatSystem {
  private readonly scene: THREE.Scene;
  private readonly envMap: THREE.Texture;
  private readonly vfx: VFXSystem;
  private readonly audio: SoundEngine;
  private readonly onCameraShake: (amount: number) => void;

  private readonly combatRoot = new THREE.Group();
  private readonly enemies: EnemyEntity[] = [];
  private readonly projectiles: Projectile[] = [];
  private readonly pickups: PickupEntity[] = [];

  // Shared geometries & materials for zero-leak mobile performance
  private readonly boltOuterGeo = new THREE.CylinderGeometry(0.24, 0.24, 13.5, 6, 1, true);
  private readonly boltCoreGeo = new THREE.CylinderGeometry(0.11, 0.11, 13.0, 6, 1, true);
  private readonly salvoOuterGeo = new THREE.CylinderGeometry(0.36, 0.36, 15.5, 6, 1, true);
  private readonly enemyBoltOuterGeo = new THREE.CylinderGeometry(0.28, 0.28, 12.0, 6, 1, true);
  private readonly flakGeo = new THREE.CylinderGeometry(0.22, 0.22, 11.5, 6, 1, true);
  private readonly missileBodyGeo = new THREE.ConeGeometry(0.45, 3.6, 8);
  private readonly missileGlowGeo = new THREE.SphereGeometry(0.7, 10, 8);
  private readonly bombCoreGeo = new THREE.SphereGeometry(1.35, 14, 12);
  private readonly bombHaloGeo = new THREE.TorusGeometry(2.05, 0.16, 8, 24);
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
  private readonly salvoOuterMat = new THREE.MeshBasicMaterial({
    color: 0x8ef5ff,
    transparent: true,
    opacity: 0.94,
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
    opacity: 0.9,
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
  private readonly cruiserFlakMat = new THREE.MeshBasicMaterial({
    color: 0x4dffb8,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly missileBodyMat = new THREE.MeshBasicMaterial({
    color: 0xdff8ff,
  });
  private readonly missileGlowMat = new THREE.MeshBasicMaterial({
    color: 0x55e6ff,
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
  private secondaryCooldown = 0;
  private barrelToggle = 0;
  private missileRegenTimer = 0;
  private bombRegenTimer = 0;
  private lockBeepTimer = 0;
  private cruiserFlakTimer = 0.8;
  private sandboxRespawnTimer = 0;
  private prevCycleWeapon = false;
  private prevManeuver: ManeuverType = 'none';
  private loopQuipCooldown = 0;
  private shieldQuipCooldown = 0;
  private lowCruiserWarned = false;
  private firstKillAnnounced = false;
  private killQuipIndex = 0;
  private loopQuipIndex = 0;
  private nameIndex = 0;
  private entityCounter = 0;
  private pendingRadio: PendingRadio | null = null;

  // Scratch vectors & matrices to minimize GC pressure
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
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
  ) {
    this.scene = scene;
    this.envMap = envMap;
    this.vfx = vfx;
    this.audio = audio;
    this.onCameraShake = onCameraShake;

    this.combatRoot.name = 'CombatSystemRoot';
    this.scene.add(this.combatRoot);
  }

  public startMission(
    mode: GameMode,
    mission: MissionState,
    player: PlayerState,
  ): void {
    this.clear();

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

    if (mode === 'mission1') {
      mission.missionTitle = 'INTERCEPT: DEFEND GSV REASONABLE FORCE';
      mission.objectiveText = 'Eliminate hostile VFP raiders (0/3)';
    } else {
      mission.missionTitle = 'ORBITAL FLIGHT LAB // LIVE-FIRE RANGE';
      mission.objectiveText = 'Test flight physics & weapons on target wing';
    }

    // Reset player combat state cleanly
    player.shield = player.maxShield;
    player.hull = player.maxHull;
    player.shieldRegenDelay = 0;
    player.shieldRecharging = false;
    player.missileAmmo = player.maxMissileAmmo;
    player.bombAmmo = player.maxBombAmmo;
    player.laserHeat = 0;
    player.laserOverheated = false;
    player.lockTargetId = null;
    player.lockProgress = 0;
    player.damageFlash = 0;
    player.shieldFlash = 0;
    player.repairFlash = 0;
    player.hitConfirmTimer = 0;
    player.killConfirmTimer = 0;

    this.primaryCooldown = 0;
    this.secondaryCooldown = 0;
    this.barrelToggle = 0;
    this.missileRegenTimer = 0;
    this.bombRegenTimer = 0;
    this.lockBeepTimer = 0;
    this.cruiserFlakTimer = 0.7;
    this.sandboxRespawnTimer = 0;
    this.prevCycleWeapon = false;
    this.prevManeuver = 'none';
    this.loopQuipCooldown = 2.0;
    this.shieldQuipCooldown = 0;
    this.lowCruiserWarned = false;
    this.firstKillAnnounced = false;
    this.pendingRadio = null;

    // Spawn initial wing of 3 raiders
    this.spawnRaiderWave(mission, 3, true);

    if (mode === 'mission1') {
      this.setRadio(
        mission,
        SPEAKER_CRUISER,
        'Subtlety Optional, three VFP raiders inbound on our port hull—kindly discourage them.',
        4.6,
      );
      this.pendingRadio = {
        delay: 4.8,
        speaker: SPEAKER_MIND,
        message: 'Three hostile pickets? I do love a warm-up. Weapons hot, pilot.',
        duration: 4.2,
      };
    } else {
      this.setRadio(
        mission,
        SPEAKER_MIND,
        'Flight Lab online. GSV Reasonable Force has shields pinned to max—go pull some irresponsible Gs.',
        5.0,
      );
    }
  }

  public spawnNextWave(mission: MissionState): void {
    mission.waveNumber += 1;
    mission.phase = 'active';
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
        'Fresh target wing spawned off the port bow. Try a vertical loop or a proton bomb.',
        4.2,
      );
    }
  }

  public update(
    dt: number,
    time: number,
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    valkyrie: ValkyrieRig,
    cruiser: StarCruiserRig,
    mission: MissionState,
  ): void {
    const step = Math.min(dt, 0.05);

    // Always decay HUD flashes & timers smoothly
    player.damageFlash = Math.max(0, player.damageFlash - step * 2.4);
    player.shieldFlash = Math.max(0, player.shieldFlash - step * 2.8);
    player.repairFlash = Math.max(0, player.repairFlash - step * 2.1);
    player.hitConfirmTimer = Math.max(0, player.hitConfirmTimer - step * 4.5);
    player.killConfirmTimer = Math.max(0, player.killConfirmTimer - step * 2.2);

    this.loopQuipCooldown = Math.max(0, this.loopQuipCooldown - step);
    this.shieldQuipCooldown = Math.max(0, this.shieldQuipCooldown - step);

    // Update radio timer & delayed follow-up comms
    if (mission.radioTimer > 0) {
      mission.radioTimer = Math.max(0, mission.radioTimer - step);
    }
    if (this.pendingRadio) {
      this.pendingRadio.delay -= step;
      if (this.pendingRadio.delay <= 0) {
        const next = this.pendingRadio;
        this.pendingRadio = null;
        if (mission.radioTimer <= 0.1) {
          this.setRadio(mission, next.speaker, next.message, next.duration);
        }
      }
    }

    // Keep cruiser position synced into mission state
    mission.cruiserPosition.copy(cruiser.position);

    if (mission.phase !== 'active') {
      // Keep ambient raiders drifting slowly & projectiles fading on title/victory/defeat
      this.updateProjectiles(step, player, cruiser, mission, false);
      this.updatePickups(step, time, player, mission, false);
      return;
    }

    mission.elapsedSeconds += step;

    // Maneuver audio & Ship Mind commentary
    this.handleManeuverFeedback(player, mission);

    // Weapon selection
    this.handleWeaponSelection(player, input);

    // Halo-style shield regen + ordnance regen
    this.updatePlayerShieldAndAmmo(step, player, mission);

    // Lock-on targeting computer
    this.updateLockOn(step, player);

    // Player primary & secondary fire
    this.handlePlayerWeapons(step, player, input, tuning, valkyrie);

    // Enemy raider AI flight & weapons
    this.updateEnemies(step, time, player, cruiser, mission);

    // Friendly Star Cruiser ambient point-defense flak
    this.updateCruiserPointDefense(step, cruiser);

    // Move projectiles & resolve collisions
    this.updateProjectiles(step, player, cruiser, mission, true);

    // Update nanite repair cells
    this.updatePickups(step, time, player, mission, true);

    // Check mission victory/defeat or sandbox auto-respawn
    this.updateMissionProgress(step, player, mission);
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
      this.combatRoot.remove(enemy.rig.group);
    }
    this.enemies.length = 0;

    for (const proj of this.projectiles) {
      this.combatRoot.remove(proj.mesh);
    }
    this.projectiles.length = 0;

    for (const pickup of this.pickups) {
      this.combatRoot.remove(pickup.mesh);
    }
    this.pickups.length = 0;

    this.pendingRadio = null;
    this.vfx.clear();
  }

  private handleManeuverFeedback(
    player: PlayerState,
    mission: MissionState,
  ): void {
    if (player.activeManeuver !== this.prevManeuver) {
      if (player.activeManeuver === 'loop') {
        this.audio.playManeuverWhoosh('loop');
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
        this.audio.playManeuverWhoosh('roll');
      }
      this.prevManeuver = player.activeManeuver;
    }
  }

  private handleWeaponSelection(player: PlayerState, input: ControlInput): void {
    if (input.selectWeapon) {
      player.activeWeapon = input.selectWeapon;
    }
    if (input.cycleWeapon && !this.prevCycleWeapon) {
      const idx = WEAPON_ORDER.indexOf(player.activeWeapon);
      player.activeWeapon = WEAPON_ORDER[(idx + 1) % WEAPON_ORDER.length];
    }
    this.prevCycleWeapon = input.cycleWeapon;
  }

  private updatePlayerShieldAndAmmo(
    dt: number,
    player: PlayerState,
    mission: MissionState,
  ): void {
    // Laser cooling
    const coolRate = player.laserOverheated ? 0.28 : 0.38;
    player.laserHeat = Math.max(0, player.laserHeat - coolRate * dt);
    if (player.laserOverheated && player.laserHeat <= 0.25) {
      player.laserOverheated = false;
    }

    // Halo-style energy shield regeneration
    if (player.shield < player.maxShield) {
      if (player.shieldRegenDelay > 0) {
        player.shieldRegenDelay = Math.max(0, player.shieldRegenDelay - dt);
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
        player.shield = Math.min(player.maxShield, player.shield + 24 * dt);
        if (player.shield >= player.maxShield) {
          player.shieldRecharging = false;
        }
      }
    } else {
      player.shieldRecharging = false;
    }

    // Regenerate 1 homing missile every 14s so player never runs permanently dry
    if (player.missileAmmo < player.maxMissileAmmo) {
      this.missileRegenTimer += dt;
      if (this.missileRegenTimer >= 14) {
        this.missileRegenTimer = 0;
        player.missileAmmo = Math.min(player.maxMissileAmmo, player.missileAmmo + 1);
      }
    } else {
      this.missileRegenTimer = 0;
    }

    // Regenerate proton bombs gently in sandbox mode
    if (mission.mode === 'sandbox' && player.bombAmmo < player.maxBombAmmo) {
      this.bombRegenTimer += dt;
      if (this.bombRegenTimer >= 22) {
        this.bombRegenTimer = 0;
        player.bombAmmo = Math.min(player.maxBombAmmo, player.bombAmmo + 1);
      }
    } else {
      this.bombRegenTimer = 0;
    }
  }

  private updateLockOn(dt: number, player: PlayerState): void {
    const forward = this.getForwardVector(player.quaternion, this.tmpForward);
    const maxAngleRad = THREE.MathUtils.degToRad(15);
    const cosLimit = Math.cos(maxAngleRad);

    let bestEnemy: EnemyEntity | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      this.tmpVecA.subVectors(e.position, player.position);
      const dist = this.tmpVecA.length();
      if (dist > 900 || dist < 1) continue;

      const dot = this.tmpVecA.dot(forward) / dist;
      if (dot < cosLimit) continue;

      // Slight stickiness bonus for current lock target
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
        player.lockProgress = Math.min(1, player.lockProgress + dt / 0.75);

        if (!wasLocked && player.lockProgress >= 1) {
          this.audio.playLockBeep(true);
          this.lockBeepTimer = 0.25;
        } else if (player.lockProgress < 1) {
          this.lockBeepTimer -= dt;
          if (this.lockBeepTimer <= 0) {
            this.audio.playLockBeep(false);
            this.lockBeepTimer = 0.17;
          }
        }
      } else {
        player.lockTargetId = bestEnemy.id;
        player.lockProgress = 0.06;
        this.audio.playLockBeep(false);
        this.lockBeepTimer = 0.17;
      }
    } else {
      player.lockProgress = Math.max(0, player.lockProgress - dt * 1.9);
      if (player.lockProgress <= 0) {
        player.lockTargetId = null;
      }
    }
  }

  private handlePlayerWeapons(
    dt: number,
    player: PlayerState,
    input: ControlInput,
    tuning: FlightTuning,
    valkyrie: ValkyrieRig,
  ): void {
    this.primaryCooldown = Math.max(0, this.primaryCooldown - dt);
    this.secondaryCooldown = Math.max(0, this.secondaryCooldown - dt);

    const forward = this.getForwardVector(player.quaternion, this.tmpForward);

    // Primary fire: ALWAYS fires rapid quad wingtip plasma lasers
    if (input.firePrimary && this.primaryCooldown <= 0 && !player.laserOverheated) {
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
          this.spawnPlayerLaser(muzzles[barrelIndex], targetPoint, false);
        }
      } else if (muzzles.length > 0) {
        for (let i = 0; i < muzzles.length; i++) {
          valkyrie.triggerMuzzleFlash(i);
          this.spawnPlayerLaser(muzzles[i], targetPoint, false);
        }
      } else {
        this.spawnPlayerLaser(player.position, targetPoint, false);
      }

      this.audio.playLaser();
      this.primaryCooldown = 0.11;
      player.laserHeat = Math.min(1, player.laserHeat + 0.048);
      if (player.laserHeat >= 1) {
        player.laserOverheated = true;
      }
    }

    // Secondary fire: Missile, Heavy Proton Bomb, or Quad-Link Laser Salvo
    if (input.fireSecondary && this.secondaryCooldown <= 0) {
      if (player.activeWeapon === 'laser') {
        if (!player.laserOverheated) {
          const muzzles = valkyrie.getMuzzleWorldPositions();
          const targetPoint = this.computeAimAssistedPoint(
            player.position,
            forward,
            tuning.aimAssistDeg,
            PLAYER_LASER_SPEED,
          );
          const count = Math.min(4, muzzles.length);
          for (let i = 0; i < count; i++) {
            valkyrie.triggerMuzzleFlash(i);
            this.spawnPlayerLaser(muzzles[i], targetPoint, true);
          }
          if (count === 0) {
            this.spawnPlayerLaser(player.position, targetPoint, true);
          }
          this.audio.playLaser();
          this.onCameraShake(0.16);
          this.secondaryCooldown = 0.36;
          player.laserHeat = Math.min(1, player.laserHeat + 0.15);
          if (player.laserHeat >= 1) {
            player.laserOverheated = true;
          }
        }
      } else if (player.activeWeapon === 'missile') {
        if (player.missileAmmo > 0) {
          player.missileAmmo -= 1;
          const origin = valkyrie.getOrdnanceWorldPosition();
          const lockedId =
            player.lockTargetId && player.lockProgress >= 0.92
              ? player.lockTargetId
              : null;
          this.spawnMissile(origin, forward, player.velocity, lockedId);
          this.audio.playMissileLaunch();
          this.onCameraShake(0.22);
          this.secondaryCooldown = 0.44;
        }
      } else if (player.activeWeapon === 'bomb') {
        if (player.bombAmmo > 0) {
          player.bombAmmo -= 1;
          const origin = valkyrie.getOrdnanceWorldPosition();
          const aimPoint = this.computeAimAssistedPoint(
            player.position,
            forward,
            Math.max(4, tuning.aimAssistDeg),
            BOMB_SPEED,
          );
          this.spawnBomb(origin, aimPoint, player.velocity);
          this.audio.playBombDrop();
          this.onCameraShake(0.28);
          this.secondaryCooldown = 0.72;
        }
      }
    }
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

    const cosLimit = Math.cos(THREE.MathUtils.degToRad(aimAssistDeg));
    let bestEnemy: EnemyEntity | null = null;
    let bestDot = cosLimit;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      this.tmpVecA.subVectors(e.position, origin);
      const dist = this.tmpVecA.length();
      if (dist > 950 || dist < 4) continue;
      const dot = this.tmpVecA.dot(forward) / dist;
      if (dot > bestDot) {
        bestDot = dot;
        bestEnemy = e;
      }
    }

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
    salvo: boolean,
  ): void {
    const dir = this.tmpVecB.subVectors(aimPoint, origin).normalize();
    const group = new THREE.Group();

    const outer = new THREE.Mesh(
      salvo ? this.salvoOuterGeo : this.boltOuterGeo,
      salvo ? this.salvoOuterMat : this.playerLaserOuterMat,
    );
    const core = new THREE.Mesh(this.boltCoreGeo, this.boltCoreMat);
    group.add(outer);
    group.add(core);

    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.projectiles.push({
      kind: salvo ? 'player_salvo' : 'player_laser',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(PLAYER_LASER_SPEED),
      age: 0,
      lifetime: 2.0,
      damage: salvo ? 15 : 11,
      targetId: null,
      trailTimer: 0,
      pulsePhase: 0,
    });
  }

  private spawnEnemyLaser(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    damage: number,
  ): void {
    const group = new THREE.Group();
    const outer = new THREE.Mesh(this.enemyBoltOuterGeo, this.enemyLaserOuterMat);
    const core = new THREE.Mesh(this.boltCoreGeo, this.enemyLaserCoreMat);
    group.add(outer);
    group.add(core);

    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.projectiles.push({
      kind: 'enemy_laser',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(ENEMY_LASER_SPEED),
      age: 0,
      lifetime: 2.3,
      damage,
      targetId: null,
      trailTimer: 0,
      pulsePhase: 0,
    });
  }

  private spawnCruiserFlak(origin: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    const bolt = new THREE.Mesh(this.flakGeo, this.cruiserFlakMat);
    group.add(bolt);
    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.projectiles.push({
      kind: 'cruiser_flak',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(CRUISER_FLAK_SPEED),
      age: 0,
      lifetime: 2.1,
      damage: 4,
      targetId: null,
      trailTimer: 0,
      pulsePhase: 0,
    });
  }

  private spawnMissile(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    playerVelocity: THREE.Vector3,
    targetId: string | null,
  ): void {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.missileBodyGeo, this.missileBodyMat);
    const glow = new THREE.Mesh(this.missileGlowGeo, this.missileGlowMat);
    glow.position.set(0, -1.9, 0);
    group.add(body);
    group.add(glow);

    const initVel = playerVelocity
      .clone()
      .addScaledVector(forward, 130);
    if (initVel.lengthSq() < 1) {
      initVel.copy(forward).multiplyScalar(180);
    }

    const dir = initVel.clone().normalize();
    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.projectiles.push({
      kind: 'missile',
      mesh: group,
      position: origin.clone(),
      velocity: initVel,
      age: 0,
      lifetime: 5.8,
      damage: 75,
      targetId,
      trailTimer: 0,
      pulsePhase: 0,
    });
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
    const forwardSpeed = Math.max(BOMB_SPEED, playerVelocity.dot(dir) + 90);

    this.projectiles.push({
      kind: 'bomb',
      mesh: group,
      position: origin.clone(),
      velocity: dir.multiplyScalar(forwardSpeed),
      age: 0,
      lifetime: 5.0,
      damage: 120,
      targetId: null,
      trailTimer: 0,
      pulsePhase: Math.random() * Math.PI * 2,
    });
  }

  private spawnRaiderWave(
    mission: MissionState,
    count: number,
    isWaveOne: boolean,
  ): void {
    const cruiserPos = mission.cruiserPosition;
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
      const radius = 290 + Math.random() * 140;
      const alt = (i - (count - 1) * 0.5) * 48 + (Math.random() - 0.5) * 26;

      const pos = new THREE.Vector3(
        cruiserPos.x + Math.cos(angle) * radius,
        cruiserPos.y + alt,
        cruiserPos.z + Math.sin(angle) * radius,
      );

      // Swoop tangentially toward the cruiser flank
      const tangent = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle));
      const toCruiser = new THREE.Vector3().subVectors(cruiserPos, pos).normalize();
      const dir = tangent.multiplyScalar(0.55).addScaledVector(toCruiser, 0.45).normalize();
      const speed = 64 + Math.random() * 12;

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
        hp: 60,
        maxHp: 60,
        shield: 40,
        maxShield: 40,
        shieldRegenDelay: 0,
        shieldFlash: 0,
        alive: true,
        aiState: i === 2 && !isWaveOne ? 'dogfight' : 'strafe_cruiser',
        stateTimer: 4.5 + Math.random() * 4.5,
        fireCooldown: 1.4 + Math.random() * 1.4,
        burstRemaining: 0,
        burstTimer: 0,
        orbitAngle: angle,
        orbitDir: i % 2 === 0 ? 1 : -1,
        altitudeOffset: alt * 0.6,
        evadeDir: new THREE.Vector3(1, 0.3, 0).normalize(),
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

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      // Shield flash decay & gentle enemy shield regen after long pause
      e.shieldFlash = Math.max(0, e.shieldFlash - dt * 3.0);
      if (e.shield < e.maxShield) {
        if (e.shieldRegenDelay > 0) {
          e.shieldRegenDelay = Math.max(0, e.shieldRegenDelay - dt);
        } else {
          e.shield = Math.min(e.maxShield, e.shield + 6 * dt);
        }
      }

      const distToPlayer = e.position.distanceTo(player.position);
      const distToCruiser = e.position.distanceTo(cruiser.position);

      // Evade hard when locked onto by the player
      const beingLocked =
        player.lockTargetId === e.id && player.lockProgress > 0.62;
      if (beingLocked && e.aiState !== 'evade' && e.stateTimer < 3.2) {
        this.enterEvadeState(e, player.position);
      }

      e.stateTimer -= dt;
      if (e.stateTimer <= 0) {
        if (e.aiState === 'evade') {
          e.aiState = distToPlayer < 360 ? 'dogfight' : 'strafe_cruiser';
          e.stateTimer = 5.5 + Math.random() * 4.0;
        } else if (e.aiState === 'strafe_cruiser') {
          e.aiState = distToPlayer < 290 ? 'dogfight' : 'strafe_cruiser';
          e.stateTimer = 5.0 + Math.random() * 4.5;
          e.orbitAngle += e.orbitDir * (1.2 + Math.random() * 1.1);
        } else {
          e.aiState = distToPlayer > 410 ? 'strafe_cruiser' : 'dogfight';
          e.stateTimer = 6.0 + Math.random() * 4.5;
        }
      }

      // Compute desired target waypoint and cruising speed by AI state
      const desiredDir = this.tmpVecA;
      let targetSpeed = 68;
      let turnRate = 1.65;

      if (e.aiState === 'strafe_cruiser') {
        e.orbitAngle += e.orbitDir * dt * 0.34;
        const swoopRadius = safeCruiserRadius + 55 + Math.sin(time * 0.55 + i * 2.1) * 58;
        this.tmpVecB.set(
          cruiser.position.x + Math.cos(e.orbitAngle) * swoopRadius,
          cruiser.position.y + e.altitudeOffset + Math.sin(time * 0.8 + i) * 32,
          cruiser.position.z + Math.sin(e.orbitAngle) * swoopRadius,
        );
        desiredDir.subVectors(this.tmpVecB, e.position).normalize();
        targetSpeed = 66 + Math.sin(time * 0.7 + i) * 8;
        turnRate = 1.5;
      } else if (e.aiState === 'dogfight') {
        if (distToPlayer < 88) {
          // Break off past the player instead of colliding nose-to-nose
          this.tmpVecB
            .subVectors(e.position, player.position)
            .normalize()
            .addScaledVector(this.worldUp, 0.35 * e.orbitDir);
          desiredDir.copy(this.tmpVecB).normalize();
          targetSpeed = 84;
          turnRate = 2.05;
        } else {
          // Lead the player slightly with a weaving flank offset
          const flankX = Math.cos(time * 0.9 + i * 2.3) * 42;
          const flankY = Math.sin(time * 1.1 + i * 1.7) * 26;
          this.tmpVecB
            .copy(player.position)
            .addScaledVector(player.velocity, 0.45);
          this.tmpVecB.x += flankX;
          this.tmpVecB.y += flankY;
          desiredDir.subVectors(this.tmpVecB, e.position).normalize();
          targetSpeed = distToPlayer > 260 ? 86 : 70;
          turnRate = 1.85;
        }
      } else {
        // High-G corkscrew evasive juke
        const cork = Math.sin(time * 5.2 + i * 1.9);
        const corkY = Math.cos(time * 4.4 + i * 1.3);
        desiredDir
          .copy(e.evadeDir)
          .addScaledVector(this.worldUp, corkY * 0.48);
        desiredDir.x += cork * 0.42;
        desiredDir.normalize();
        targetSpeed = 94;
        turnRate = 2.55;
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

      // Pull back into combat arena if drifting too far from cruiser
      if (distToCruiser > 620) {
        this.tmpVecC.subVectors(cruiser.position, e.position).normalize();
        desiredDir.lerp(this.tmpVecC, 0.55).normalize();
      }

      // Steer velocity smoothly and bank ship into turns
      const prevVel = this.tmpVecD.copy(e.velocity);
      const currentDir = this.tmpVecC.copy(e.velocity).normalize();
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
      const throttle = THREE.MathUtils.clamp((e.speed - 40) / 60, 0.25, 1.2);
      e.rig.update(dt, throttle, e.shieldFlash, time);

      // Enemy Weapons Fire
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
    if (enemy.burstRemaining > 0) {
      enemy.burstTimer -= dt;
      if (enemy.burstTimer <= 0) {
        enemy.burstRemaining -= 1;
        enemy.burstTimer = 0.16;

        const muzzle = enemy.rig.getMuzzleWorldPosition();
        const aimAtPlayer = enemy.aiState === 'dogfight';
        const targetPos = aimAtPlayer ? player.position : cruiser.position;
        const targetVel = aimAtPlayer ? player.velocity : this.tmpVecD.set(0, 0, 0);

        const lead = this.computeInterceptPoint(
          muzzle,
          targetPos,
          targetVel,
          ENEMY_LASER_SPEED,
          this.tmpVecB,
        );
        // Add slight realistic gunnery spread so dodging & barrel rolls shine
        const spread = aimAtPlayer ? 9.5 : 14.0;
        lead.x += (Math.random() - 0.5) * spread;
        lead.y += (Math.random() - 0.5) * spread;
        lead.z += (Math.random() - 0.5) * spread;

        const dir = this.tmpVecC.subVectors(lead, muzzle).normalize();
        const boltDamage = aimAtPlayer
          ? 9
          : Math.max(0.65, mission.cruiserMaxHull * 0.008);
        this.spawnEnemyLaser(muzzle, dir, boltDamage);

        if (enemy.position.distanceTo(player.position) < 420) {
          this.audio.playEnemyLaser();
        }
      }
      return;
    }

    enemy.fireCooldown -= dt;
    if (enemy.fireCooldown > 0 || enemy.aiState === 'evade') return;

    const aimAtPlayer = enemy.aiState === 'dogfight';
    const targetPos = aimAtPlayer ? player.position : cruiser.position;
    const toTarget = this.tmpVecB.subVectors(targetPos, enemy.position);
    const dist = toTarget.length();
    const maxRange = aimAtPlayer ? 390 : 370;

    if (dist < maxRange && dist > 35) {
      const alignment = toTarget.dot(enemyForward) / dist;
      if (alignment > 0.86) {
        enemy.burstRemaining = aimAtPlayer ? 3 : 4;
        enemy.burstTimer = 0;
        enemy.fireCooldown = aimAtPlayer
          ? 2.2 + Math.random() * 1.4
          : 2.6 + Math.random() * 1.8;
      }
    }
  }

  private updateCruiserPointDefense(dt: number, cruiser: StarCruiserRig): void {
    this.cruiserFlakTimer -= dt;
    if (this.cruiserFlakTimer > 0) return;

    // Pick a nearby alive raider within point-defense envelope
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
    // Dramatic wide point-defense scatter so flak lights up the sky
    lead.x += (Math.random() - 0.5) * 26;
    lead.y += (Math.random() - 0.5) * 26;
    lead.z += (Math.random() - 0.5) * 26;

    const dir = this.tmpVecB.subVectors(lead, origin).normalize();
    this.spawnCruiserFlak(origin, dir);
    this.cruiserFlakTimer = 0.45 + Math.random() * 0.55;
  }

  private updateProjectiles(
    dt: number,
    player: PlayerState,
    cruiser: StarCruiserRig,
    mission: MissionState,
    resolveHits: boolean,
  ): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += dt;

      if (p.age >= p.lifetime) {
        if (p.kind === 'bomb' && resolveHits) {
          this.detonateBomb(p.position, player, mission);
        }
        this.removeProjectile(i);
        continue;
      }

      // Homing missile guidance & exhaust trail
      if (p.kind === 'missile') {
        if (p.targetId) {
          const target = this.findEnemyById(p.targetId);
          if (target && target.alive) {
            const intercept = this.computeInterceptPoint(
              p.position,
              target.position,
              target.velocity,
              MISSILE_SPEED,
              this.tmpVecA,
            );
            const desiredDir = this.tmpVecB.subVectors(intercept, p.position).normalize();
            const currentDir = this.tmpVecC.copy(p.velocity).normalize();
            const maxTurn = 6.2 * dt;
            const dot = THREE.MathUtils.clamp(currentDir.dot(desiredDir), -1, 1);
            const ang = Math.acos(dot);
            if (ang > 0.001) {
              currentDir.lerp(desiredDir, Math.min(1, maxTurn / ang)).normalize();
            }
            const nextSpeed = Math.min(
              MISSILE_SPEED,
              p.velocity.length() + 260 * dt,
            );
            p.velocity.copy(currentDir).multiplyScalar(nextSpeed);
          } else {
            const nextSpeed = Math.min(MISSILE_SPEED, p.velocity.length() + 220 * dt);
            p.velocity.normalize().multiplyScalar(nextSpeed);
          }
        } else {
          const nextSpeed = Math.min(MISSILE_SPEED, p.velocity.length() + 220 * dt);
          p.velocity.normalize().multiplyScalar(nextSpeed);
        }

        const dir = this.tmpVecA.copy(p.velocity).normalize();
        p.mesh.quaternion.setFromUnitVectors(this.unitY, dir);

        p.trailTimer -= dt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.022;
          this.vfx.spawnMissileTrail(p.position, 0x7aeaff);
        }
      }

      // Pulsing Proton Bomb animation & trail
      if (p.kind === 'bomb') {
        p.pulsePhase += dt * 11;
        const pulse = 1 + Math.sin(p.pulsePhase) * 0.22;
        p.mesh.scale.setScalar(pulse);
        p.mesh.rotation.x += dt * 3.8;
        p.mesh.rotation.y += dt * 5.2;

        p.trailTimer -= dt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.045;
          this.vfx.spawnMissileTrail(p.position, 0xffb85c);
        }
      }

      // Advance position along swept segment
      const prevPos = this.tmpVecD.copy(p.position);
      p.position.addScaledVector(p.velocity, dt);
      p.mesh.position.copy(p.position);

      if (!resolveHits) continue;

      let hit = false;

      if (
        p.kind === 'player_laser' ||
        p.kind === 'player_salvo' ||
        p.kind === 'missile' ||
        p.kind === 'bomb'
      ) {
        const hitRadius =
          p.kind === 'bomb' ? 24 : p.kind === 'missile' ? 11.5 : 8.2;

        for (let j = 0; j < this.enemies.length; j++) {
          const enemy = this.enemies[j];
          if (!enemy.alive) continue;

          if (this.segmentHitsSphere(prevPos, p.position, enemy.position, hitRadius)) {
            if (p.kind === 'bomb') {
              this.detonateBomb(p.position, player, mission);
            } else if (p.kind === 'missile') {
              this.vfx.spawnExplosion(p.position, 1.25, 0x52e8ff);
              this.audio.playExplosion(1.1);
              this.onCameraShake(0.45);
              this.damageEnemy(enemy, p.damage, player, mission, true);
              // Secondary missile splash to nearby raiders
              for (let k = 0; k < this.enemies.length; k++) {
                const other = this.enemies[k];
                if (other === enemy || !other.alive) continue;
                if (other.position.distanceTo(p.position) < 26) {
                  this.damageEnemy(other, 30, player, mission, true);
                }
              }
            } else {
              this.vfx.spawnImpactSparks(
                p.position,
                enemy.shield > 0 ? 0x62f2ff : 0xffaa44,
                p.kind === 'player_salvo' ? 12 : 8,
              );
              this.damageEnemy(enemy, p.damage, player, mission, true);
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
            // Flak weakens raiders cinematically without stealing the player's kill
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
      } else if (p.kind === 'enemy_laser') {
        // Check hit on player ship
        if (this.segmentHitsSphere(prevPos, p.position, player.position, 6.2)) {
          if (
            player.activeManeuver === 'roll_left' ||
            player.activeManeuver === 'roll_right'
          ) {
            // Classic Star Fox barrel-roll laser deflection!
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
          if (mission.mode !== 'sandbox') {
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
        this.removeProjectile(i);
      }
    }
  }

  private detonateBomb(
    pos: THREE.Vector3,
    player: PlayerState,
    mission: MissionState,
  ): void {
    this.vfx.spawnExplosion(pos, 2.35, 0xffaa33);
    this.vfx.spawnExplosion(pos, 1.45, 0x4ef2ff);
    this.audio.playExplosion(1.9);
    this.onCameraShake(0.95);

    const blastRadius = 55;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const dist = e.position.distanceTo(pos);
      if (dist <= blastRadius) {
        const falloff =
          dist <= 32 ? 1.0 : 1.0 - ((dist - 32) / (blastRadius - 32)) * 0.38;
        this.damageEnemy(e, 120 * falloff, player, mission, true);
      }
    }
  }

  private damageEnemy(
    enemy: EnemyEntity,
    amount: number,
    player: PlayerState,
    mission: MissionState,
    fromPlayer: boolean,
  ): void {
    if (!enemy.alive) return;

    let remaining = amount;
    enemy.shieldRegenDelay = 6.5;

    if (enemy.shield > 0) {
      const absorbed = Math.min(enemy.shield, remaining);
      enemy.shield -= absorbed;
      remaining -= absorbed;
      enemy.shieldFlash = 1.0;
    }

    if (remaining > 0) {
      enemy.hp = Math.max(0, enemy.hp - remaining);
    }

    // Provoke raider to turn & fight or juke when hit by player
    if (fromPlayer && enemy.alive && enemy.hp > 0) {
      if (enemy.shield <= 0 && enemy.aiState !== 'evade' && Math.random() < 0.35) {
        this.enterEvadeState(enemy, player.position);
      } else if (enemy.aiState === 'strafe_cruiser') {
        enemy.aiState = 'dogfight';
        enemy.stateTimer = 7.0 + Math.random() * 3.5;
      }
    }

    if (enemy.hp <= 0) {
      enemy.alive = false;
      this.combatRoot.remove(enemy.rig.group);

      if (player.lockTargetId === enemy.id) {
        player.lockTargetId = null;
        player.lockProgress = 0;
      }

      this.vfx.spawnExplosion(enemy.position, 1.55, 0xff6b2b);
      this.audio.playExplosion(1.35);
      this.onCameraShake(0.65);

      mission.kills += 1;
      mission.enemiesDestroyed += 1;
      mission.score += 500;

      if (fromPlayer) {
        player.hitConfirmTimer = 1.0;
        player.killConfirmTimer = 1.0;
        this.audio.playHitConfirm(true);
      }

      // Drop rare Nanite Repair Cell (35% normally, 100% if player hull < 65)
      if (player.hull < 65 || Math.random() < 0.35) {
        this.spawnRepairPickup(enemy.position);
      }

      // Update objective & Ship Mind kill comms
      const remainingEnemies = this.enemies.filter((e) => e.alive).length;
      if (mission.mode === 'mission1') {
        mission.objectiveText =
          remainingEnemies > 0
            ? `Intercept hostile VFP raiders (${mission.enemiesDestroyed}/${mission.enemiesTotal})`
            : 'Sector clear — GSV Reasonable Force secure';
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
      this.audio.playHitConfirm(false);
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
          'Shields down! Try not to scratch the titanium.',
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

      // Keep sandbox stress-free with emergency nanite patch if hull gets critical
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

  private spawnRepairPickup(pos: THREE.Vector3): void {
    this.entityCounter += 1;
    const group = new THREE.Group();
    const crystal = new THREE.Mesh(this.pickupCrystalGeo, this.pickupCrystalMat);
    const ring = new THREE.Mesh(this.pickupRingGeo, this.pickupRingMat);
    const glow = new THREE.Mesh(this.pickupGlowGeo, this.pickupGlowMat);

    group.add(crystal);
    group.add(ring);
    group.add(glow);
    group.position.copy(pos);
    this.combatRoot.add(group);

    this.pickups.push({
      id: `pickup-${this.entityCounter}`,
      type: 'repair',
      mesh: group,
      ring,
      position: pos.clone(),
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
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.age += dt;
      if (p.age >= p.lifetime) {
        this.combatRoot.remove(p.mesh);
        this.pickups.splice(i, 1);
        continue;
      }

      // Spin crystal & ring and pulse glow gently
      p.mesh.rotation.y += dt * 2.4;
      p.ring.rotation.x = time * 2.8 + i;
      p.ring.rotation.z = time * 1.9;
      const pulse = 1 + Math.sin(time * 5.2 + i) * 0.12;
      p.mesh.scale.setScalar(pulse);

      if (allowCollect) {
        const toPlayer = this.tmpVecA.subVectors(player.position, p.position);
        const dist = toPlayer.length();

        if (dist < 42 || p.magnetized) {
          p.magnetized = true;
          const pullSpeed = Math.max(115, player.speed + 75);
          if (dist > 0.01) {
            p.velocity.copy(toPlayer).multiplyScalar(pullSpeed / dist);
          }
        } else {
          p.velocity.multiplyScalar(Math.exp(-1.5 * dt));
        }

        p.position.addScaledVector(p.velocity, dt);
        p.mesh.position.copy(p.position);

        if (dist < 10.5) {
          player.hull = Math.min(player.maxHull, player.hull + 35);
          player.missileAmmo = Math.min(
            player.maxMissileAmmo,
            player.missileAmmo + 2,
          );
          player.repairFlash = 1.0;
          mission.score += 150;
          this.audio.playPickup();
          this.vfx.spawnImpactSparks(player.position, 0x26ffa6, 16);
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

    // Mission 1 defeat conditions
    if (player.hull <= 0) {
      mission.phase = 'defeat';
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

    if (mission.cruiserHull <= 0) {
      mission.phase = 'defeat';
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

    // Mission 1 wave victory condition
    if (aliveCount === 0) {
      mission.phase = 'victory';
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

  private enterEvadeState(enemy: EnemyEntity, threatPos: THREE.Vector3): void {
    enemy.aiState = 'evade';
    enemy.stateTimer = 2.1 + Math.random() * 1.4;
    // Pick a sharp orthogonal banking break vector away from the threat
    const away = this.tmpVecB.subVectors(enemy.position, threatPos).normalize();
    const side = this.tmpVecC.crossVectors(away, this.worldUp);
    if (side.lengthSq() < 0.01) side.set(1, 0, 0);
    side.normalize().multiplyScalar(Math.random() < 0.5 ? 1 : -1);
    enemy.evadeDir
      .copy(side)
      .multiplyScalar(0.78)
      .addScaledVector(away, 0.45)
      .addScaledVector(this.worldUp, (Math.random() - 0.5) * 0.5)
      .normalize();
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
    // Ship local -Z faces forward, +Y faces up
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
    // One refinement pass for crisp lead accuracy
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
