import * as THREE from 'three';
import { createRaider, type RaiderRig } from '../ships/raider';
import type { ShieldHitKind, ValkyrieRig } from '../ships/valkyrie';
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

type TerrainPushoutFn = (
  pos: THREE.Vector3,
  margin: number,
  outPush: THREE.Vector3,
) => boolean;

type ProjectileKind =
  | 'player_laser'
  | 'player_overcharge'
  | 'enemy_laser'
  | 'enemy_torpedo'
  | 'enemy_missile'
  | 'deflected_counter'
  | 'cruiser_flak'
  | 'missile'
  | 'limpet'
  | 'bomb';

interface MissileRibbon {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  positions: Float32Array;
  uvs: Float32Array;
  points: THREE.Vector3[];
  activeCount: number;
  inUse: boolean;
  sampleTimer: number;
  fading: boolean;
  fadeAge: number;
  fadeDuration: number;
  baseOpacity: number;
  widthScale: number;
}

interface IonSparkSlot {
  active: boolean;
  age: number;
  lifetime: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  baseLength: number;
  baseRadius: number;
  baseColor: THREE.Color;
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
  boltHalfLength?: number;
  sparkColor?: number;
  stage2Ignited?: boolean;
  flareGroup?: THREE.Group;
  ribbon?: MissileRibbon;
  ringA?: THREE.Object3D;
  ringB?: THREE.Object3D;
  spoofed?: boolean;
  spoofStunTimer?: number;
  loopBackCount?: number;
  flybyPlayed?: boolean;
  wobblePhase?: number;
  wobbleFreq?: number;
  wobbleAmp?: number;
  wobbleRollDir?: number;
  nozzleJitterPhase?: number;
  parryCuePlayed?: boolean;
  parryApproachSmooth?: number;
  counterParried?: boolean;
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
  shieldBrokenSparkTimer: number;
  shieldBrokenArcTimer: number;
  shieldStaggerTimer: number;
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
  lockOnPlayer: number;
  hunterMissileCooldown: number;
  dying: boolean;
  deathSpiralTimer: number;
  deathSpinVel: THREE.Vector3;
  deathSmokeTimer: number;
  killedByPlayer: boolean;
}

interface PickupEntity {
  id: string;
  type: 'repair';
  mesh: THREE.Group;
  ring: THREE.Mesh;
  ringB: THREE.Mesh;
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

const SPEAKER_MIND = 'F-9X Subtlety Optional';
const SPEAKER_CRUISER = 'CVN-77 Reasonable Force';

const DUEL_ACE_NAMES = [
  'ACE-1 Unsolicited Advice',
  'ACE-2 Aggressive Negotiations',
  'ACE-3 Terminal Velocity',
  'ACE-4 Gravity Optional',
];

const DUEL_ACE_TAUNTS = [
  'One on one, Subtlety Optional? Adorable. Try keeping up.',
  "You scratched my wingmate's paint. Let's negotiate up close.",
  'Impressive reflexes, Subtlety Optional. Let us see how you handle real velocity.',
  'Two fighters, open sky, zero mercy. Try not to blink.',
];

const MISSION1_RAIDER_NAMES = [
  'BANDIT-1 Aggressive Negotiations',
  'BANDIT-2 Unsolicited Advice',
  'BANDIT-3 Bad Manners',
  'BANDIT-4 Mildly Inconvenient',
];

const EXTRA_CULTURE_NAMES = [
  'INT-1 Mildly Inconvenient',
  'INT-2 Terminal Velocity',
  'INT-3 Poor Impulse Control',
  'INT-4 Strictly Personal',
  'INT-5 Gravity Optional',
  'INT-6 Questionable Ethics',
  'INT-7 Excess Enthusiasm',
  'INT-8 Unscheduled Maintenance',
  'INT-9 Casual Disregard',
  'INT-10 Overdue Apology',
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
const ENEMY_TORPEDO_SPEED = 195;
const ENEMY_MISSILE_SPEED = 162;
const ENEMY_MISSILE_TURN_RATE = 3.6;
const PARRY_WINDOW_DURATION = 0.72;  // seconds (tti = 0.72s -> 0.0, tti = 0.0s -> 1.0)
const PARRY_PERFECT_PROGRESS = 0.22; // progress >= 0.22 (tti <= 0.56s) -> blinding white-gold + SHING!
const BARREL_ROLL_PARRY_WINDOW = 0.32;
const BARREL_ROLL_PARRY_RANGE = 105;
const BARREL_ROLL_PARRY_TTI = 0.58;
const BARREL_ROLL_LASER_RANGE = 48;
const MISSILE_SPOOF_BREAK_RANGE = 135;
const DEFLECT_TORPEDO_SPEED = 620;
const DEFLECT_LASER_SPEED = 580;
const CRUISER_FLAK_SPEED = 360;
const MISSILE_SPEED = 295;
const LIMPET_SPEED = 260;
const BOMB_SPEED = 175;
const RIBBON_SEGMENTS = 32;
const MISSILE_RIBBON_POOL_SIZE = 10;
const ION_SPARK_POOL_SIZE = 48;

const SPECIAL_ORDER: SpecialWeaponType[] = ['limpet', 'emp', 'bomb'];

// ============================================================================
// AAA PROCEDURAL GEOMETRIES & HDR GLSL SHADERS (ACESFilmic + UnrealBloom >1.18)
// ============================================================================

function createLightRodGeometry(
  radius: number,
  length: number,
  radialSegments = 16,
): THREE.LatheGeometry {
  const halfLen = length * 0.5;
  const capRadius = Math.min(radius, halfLen * 0.25);
  const bodyHalf = Math.max(0.01, halfLen - capRadius);
  const capSteps = 6;
  const bodySteps = 12;
  const pts: THREE.Vector2[] = [];

  // Rear hemispherical cap (-Y tail tip -> start of cylindrical rod body)
  for (let i = 0; i <= capSteps; i++) {
    const angle = -Math.PI * 0.5 + (i / capSteps) * (Math.PI * 0.5);
    const r = Math.max(0.001 * radius, Math.cos(angle) * radius);
    const y = -bodyHalf + Math.sin(angle) * capRadius;
    pts.push(new THREE.Vector2(r, y));
  }

  // Uniform straight cylindrical rod body
  for (let i = 1; i <= bodySteps; i++) {
    const t = i / bodySteps;
    const y = -bodyHalf + t * (bodyHalf * 2);
    pts.push(new THREE.Vector2(radius, y));
  }

  // Front hemispherical cap (end of cylindrical rod body -> +Y leading nose)
  for (let i = 1; i <= capSteps; i++) {
    const angle = (i / capSteps) * (Math.PI * 0.5);
    const r = Math.max(0.001 * radius, Math.cos(angle) * radius);
    const y = bodyHalf + Math.sin(angle) * capRadius;
    pts.push(new THREE.Vector2(r, y));
  }

  const geo = new THREE.LatheGeometry(pts, radialSegments);
  geo.computeVertexNormals();

  // Remap uv.y to exact normalized physical position along rod (0.0 = tail tip, 1.0 = leading nose)
  const posAttr = geo.getAttribute('position');
  const uvAttr = geo.getAttribute('uv');
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    uvAttr.setY(i, Math.max(0, Math.min(1, (y + halfLen) / length)));
  }
  uvAttr.needsUpdate = true;

  return geo;
}

function createCrossedFlareGeometry(width: number, height: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const hd = width * 0.58;

  // Three crossed quads (XY, ZY, and head-on XZ) merged into 1 draw call
  const positions = new Float32Array([
    // Quad 1: XY plane
    -hw, -hh, 0,
     hw, -hh, 0,
     hw,  hh, 0,
    -hw,  hh, 0,
    // Quad 2: ZY plane
    0, -hh, -hw,
    0, -hh,  hw,
    0,  hh,  hw,
    0,  hh, -hw,
    // Quad 3: XZ plane (head-on star glare)
    -hd, 0, -hd,
     hd, 0, -hd,
     hd, 0,  hd,
    -hd, 0,  hd,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
  ]);
  const indices = [
    0, 1, 2, 0, 2, 3,
    4, 5, 6, 4, 6, 7,
    8, 9, 10, 8, 10, 11,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function createSweptFinGeometry(
  rootRadius: number,
  span: number,
  rootChord: number,
  tipChord: number,
  sweepBack: number,
  thickness: number,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const halfRoot = rootChord * 0.5;
  shape.moveTo(rootRadius, halfRoot);
  shape.lineTo(rootRadius + span, halfRoot - sweepBack);
  shape.lineTo(rootRadius + span, halfRoot - sweepBack - tipChord);
  shape.lineTo(rootRadius, -halfRoot);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.25,
    bevelSize: thickness * 0.2,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function createMissileSeekerDomeGeometry(
  baseRadius: number,
  height: number,
): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = t * height;
    // Smooth tangent-ogive nose tapering into recessed IR optic ring
    const r = Math.max(baseRadius * 0.34, baseRadius * Math.cos(t * Math.PI * 0.44));
    pts.push(new THREE.Vector2(r, y));
  }
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.computeVertexNormals();
  return geo;
}

function createMissileNozzleGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.58, 0.0),
    new THREE.Vector2(0.44, -0.22),
    new THREE.Vector2(0.56, -0.58),
    new THREE.Vector2(0.48, -0.58),
    new THREE.Vector2(0.36, -0.22),
  ];
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.computeVertexNormals();
  return geo;
}

function createMachPlumeGeometry(
  nozzleRadius: number,
  length: number,
): THREE.LatheGeometry {
  const steps = 14;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 = sharp plume tip (-length), 1 = nozzle exit (0)
    const y = -(1 - t) * length;
    const bulge = Math.sin(t * Math.PI) * 0.28;
    const r = Math.max(0.015, nozzleRadius * (Math.pow(t, 0.58) * 1.12 + bulge));
    pts.push(new THREE.Vector2(r, y));
  }
  const geo = new THREE.LatheGeometry(pts, 14);
  geo.computeVertexNormals();
  return geo;
}

function createWeatheredTitaniumTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#cfd8e4';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle brushed titanium streaks
  for (let y = 0; y < 128; y += 2) {
    const v = 192 + Math.floor(((Math.sin(y * 1.7) + 1) * 0.5) * 32);
    ctx.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
    ctx.fillRect(0, y, 128, 1);
  }
  // Panel seams & maintenance bands
  ctx.fillStyle = '#5a6575';
  ctx.fillRect(0, 26, 128, 2);
  ctx.fillRect(0, 82, 128, 2);
  ctx.fillRect(0, 108, 128, 3);
  ctx.fillStyle = '#7c8798';
  ctx.fillRect(32, 0, 1, 128);
  ctx.fillRect(96, 0, 1, 128);
  // Subtle soot weathering near aft section
  const grad = ctx.createLinearGradient(0, 96, 0, 128);
  grad.addColorStop(0, 'rgba(30, 32, 38, 0)');
  grad.addColorStop(1, 'rgba(26, 24, 22, 0.52)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 96, 128, 32);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface LightRodMaterialConfig {
  tipColor: THREE.Vector3;
  midColor: THREE.Vector3;
  tailColor: THREE.Vector3;
  coreColor: THREE.Vector3;
  auraIntensity: number;
  waveSpeed: number;
  pulseStrength: number;
  seed?: number;
  hueShift?: number;
  helixPitch?: number;
  arcIntensity?: number;
}

function createPlasmaBoltMaterial(
  timeUniform: { value: number },
  config: LightRodMaterialConfig,
  cacheKey = 'wing_laser_rod_player',
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uTipColor: { value: config.tipColor.clone() },
      uMidColor: { value: config.midColor.clone() },
      uTailColor: { value: config.tailColor.clone() },
      uCoreColor: { value: config.coreColor.clone() },
      uAuraIntensity: { value: config.auraIntensity },
      uWaveSpeed: { value: config.waveSpeed },
      uPulseStrength: { value: config.pulseStrength },
      uSeed: { value: config.seed ?? 0.0 },
      uHueShift: { value: config.hueShift ?? 0.0 },
      uHelixPitch: { value: config.helixPitch ?? 18.0 },
      uArcIntensity: { value: config.arcIntensity ?? 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uTipColor;
      uniform vec3 uMidColor;
      uniform vec3 uTailColor;
      uniform vec3 uCoreColor;
      uniform float uAuraIntensity;
      uniform float uWaveSpeed;
      uniform float uPulseStrength;
      uniform float uSeed;
      uniform float uHueShift;
      uniform float uHelixPitch;
      uniform float uArcIntensity;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      // Luminance-preserving Rodrigues hue rotation in linear HDR space
      vec3 shiftHue(vec3 col, float angle) {
        const vec3 k = vec3(0.57735027);
        float cosA = cos(angle);
        float sinA = sin(angle);
        vec3 rot = col * cosA + cross(k, col) * sinA + k * dot(k, col) * (1.0 - cosA);
        return max(rot, vec3(0.0));
      }

      void main() {
        float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
        float vAlong = vUv.y;
        float angle = vUv.x * 6.2831853;
        float seedPhase = uSeed * 6.2831853;
        float chirality = step(0.5, fract(uSeed * 0.37)) * 2.0 - 1.0;

        // Per-bolt helical plasma twist pitch, chirality & speed + subtle plasma heartbeat
        float helixPrimary = sin(vAlong * uHelixPitch - uTime * uWaveSpeed + angle * (2.0 * chirality) + seedPhase);
        float helixHarmonic = sin(vAlong * (uHelixPitch * 1.72) - uTime * (uWaveSpeed * 1.48) - angle * (3.0 * chirality) + seedPhase * 1.63);
        float heartbeat = 0.5 + 0.5 * sin(vAlong * (7.0 + fract(uSeed * 0.19) * 3.5) - uTime * (uWaveSpeed * 0.42) + seedPhase * 0.5);

        // Two-octave longitudinal crackling ionization noise streaming down the rod
        vec2 angCoord = vec2(cos(angle + uSeed), sin(angle - uSeed));
        float crackleCoarse = vnoise(vec2(
          angCoord.x * 1.8 + angCoord.y * 1.8 + uSeed * 3.1,
          vAlong * 18.0 - uTime * (uWaveSpeed * 0.62) + uSeed * 7.3
        ));
        float crackleFine = vnoise(vec2(
          angCoord.x * 4.2 - angCoord.y * 3.6 + uSeed * 11.7,
          vAlong * 44.0 - uTime * (uWaveSpeed * 1.28) + uSeed * 19.1
        ));
        float ionizationNoise = 0.62 * crackleCoarse + 0.38 * crackleFine;

        float livingWave = 0.5 + 0.25 * helixPrimary + 0.14 * helixHarmonic + 0.13 * (ionizationNoise * 2.0 - 1.0);

        // Shimmering electric plasma arc filament streaks wrapping along the rod length
        float arcWarp = (crackleCoarse - 0.5) * 2.15 + (crackleFine - 0.5) * 0.85;
        float arcA = abs(sin(angle * 2.0 * chirality + vAlong * (uHelixPitch * 0.54) - uTime * (uWaveSpeed * 0.92) + seedPhase * 0.77 + arcWarp));
        float arcB = abs(sin(angle * 3.0 * chirality - vAlong * (uHelixPitch * 0.82) - uTime * (uWaveSpeed * 1.32) + seedPhase * 1.41 - arcWarp * 1.25));
        float filamentA = pow(clamp(1.0 - arcA, 0.0, 1.0), 10.0);
        float filamentB = pow(clamp(1.0 - arcB, 0.0, 1.0), 14.0);
        float crackleGate = smoothstep(0.30, 0.84, crackleFine);
        float arcFilaments = (filamentA * 0.68 + filamentB * 0.92) * (0.42 + 0.88 * crackleGate)
                           * smoothstep(0.04, 0.20, vAlong) * pow(ndotv, 0.58) * uArcIntensity;

        // Per-bolt hue-shifted color stops (subtle blue<->indigo<->neon-purple or crimson<->scarlet balance)
        vec3 tipCol = shiftHue(uTipColor, uHueShift * 0.26);
        vec3 midCol = shiftHue(uMidColor, uHueShift * 0.34);
        vec3 tailCol = shiftHue(uTailColor, uHueShift * 0.24);

        // Dynamically shift the tail <-> mid <-> tip transition boundary so every light-rod feels alive
        float gradShift = (helixPrimary * 0.068 + helixHarmonic * 0.032 + (heartbeat - 0.5) * 0.085 + uHueShift * 0.06) * uPulseStrength;
        float g = clamp(vAlong + gradShift, 0.0, 1.0);

        // Smooth 3-stop luminous gradient along the rod length (0.0 tail -> 1.0 leading tip)
        float tTailToMid = smoothstep(0.08, 0.44, g);
        float tMidToTip = smoothstep(0.42, 0.86, g);
        vec3 rodGradient = mix(tailCol, midCol, tTailToMid);
        rodGradient = mix(rodGradient, tipCol, tMidToTip);

        // Uniform glowing light-rod envelope (keeps rear & front rounded caps smoothly luminous)
        float tailCap = smoothstep(0.0, 0.085, vAlong);
        float rodBodyEnv = mix(0.45, 1.0, tailCap);
        float noseSurge = 0.90 + 0.28 * smoothstep(0.58, 0.95, vAlong);

        // Smooth luminous Fresnel plasma aura with crisp HDR bloom (> 1.18) and zero hard dark edges
        float edgeFeather = smoothstep(0.0, 0.24, ndotv);
        float auraProfile = pow(ndotv, 0.85) * edgeFeather;
        float waveMod = 0.76 + 0.42 * livingWave + 0.16 * heartbeat + 0.14 * crackleFine;
        vec3 auraCol = rodGradient * (auraProfile * waveMod * rodBodyEnv * noseSurge * uAuraIntensity);

        // Razor-bright incandescent axial core + shimmering electric plasma arc filaments
        float corePulse = 0.90 + 0.14 * livingWave + 0.08 * heartbeat;
        float axialCore = pow(ndotv, 2.8) * smoothstep(0.03, 0.16, vAlong);
        float noseCore = pow(ndotv, 1.8) * smoothstep(0.76, 0.98, vAlong) * 0.42;
        vec3 arcCol = mix(tipCol, uCoreColor, 0.58) * (arcFilaments * rodBodyEnv * 0.78);
        vec3 coreCol = uCoreColor * ((axialCore + noseCore) * corePulse * noseSurge);

        vec3 col = auraCol + coreCol + arcCol;
        float alpha = clamp(edgeFeather * (0.48 + 0.52 * tailCap) + arcFilaments * 0.25, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => cacheKey;
  return mat;
}

function createTipGlareMaterial(
  timeUniform: { value: number },
  coreHex: number,
  flareHex: number,
  intensity: number,
  streakAspect: number,
  streakHex: number = flareHex,
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uCoreColor: { value: new THREE.Color(coreHex) },
      uFlareColor: { value: new THREE.Color(flareHex) },
      uStreakColor: { value: new THREE.Color(streakHex) },
      uIntensity: { value: intensity },
      uStreakAspect: { value: streakAspect },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uFlareColor;
      uniform vec3 uStreakColor;
      uniform float uIntensity;
      uniform float uStreakAspect;

      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        float hotCore = exp(-r * r * 18.0);
        float softHalo = exp(-r * r * 4.4) * (1.0 - smoothstep(0.55, 1.0, r));
        float hStreak = exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * (3.0 / uStreakAspect));
        float vStreak = exp(-abs(p.x) * 18.0) * exp(-abs(p.y) * 5.2);
        float diag = exp(-abs(p.x + p.y) * 16.0) * exp(-abs(p.x - p.y) * 9.0) * 0.34
                   + exp(-abs(p.x - p.y) * 16.0) * exp(-abs(p.x + p.y) * 9.0) * 0.34;

        float shimmer = 0.92 + 0.08 * sin(uTime * 42.0 + r * 6.0);
        vec3 anamorphicCol = mix(uFlareColor, uStreakColor, smoothstep(0.14, 0.72, abs(p.x)));
        vec3 col = uFlareColor * (softHalo * 0.85 + vStreak * 0.44);
        col += anamorphicCol * ((hStreak * 0.90 + diag) * 0.92);
        col += uCoreColor * (hotCore * 1.42 + hStreak * 0.34);
        col *= uIntensity * shimmer;

        float alpha = clamp(hotCore + softHalo * 0.85 + hStreak * 0.72 + vStreak * 0.45, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'wing_tip_glare';
  return mat;
}

interface MachPlumeVariantConfig {
  seed: number;
  diamondFreq: number;
  diamondSpeed: number;
  tintShift: number;
  turbulence: number;
}

function createMachPlumeMaterial(
  timeUniform: { value: number },
  crimson = false,
  variant: MachPlumeVariantConfig = {
    seed: 0,
    diamondFreq: 26.0,
    diamondSpeed: 8.5,
    tintShift: 0,
    turbulence: 0.24,
  },
): THREE.ShaderMaterial {
  const shift = variant.tintShift; // -1 (brighter gold-amber) .. +1 (deeper crimson-amber)
  const outerFlame = crimson
    ? new THREE.Vector3(
        2.55 + shift * 0.28,
        Math.max(0.08, 0.20 - shift * 0.10),
        Math.max(0.05, 0.11 + shift * 0.05),
      )
    : new THREE.Vector3(
        2.08 + shift * 0.34,
        Math.max(0.24, 0.62 - shift * 0.24),
        Math.max(0.05, 0.10 - shift * 0.04),
      );
  const innerFlame = crimson
    ? new THREE.Vector3(
        3.48 + shift * 0.22,
        Math.max(0.45, 0.86 - shift * 0.26),
        Math.max(0.10, 0.20 - shift * 0.06),
      )
    : new THREE.Vector3(
        3.05 + shift * 0.32,
        Math.max(1.05, 1.72 - shift * 0.42),
        Math.max(0.18, 0.44 - shift * 0.16),
      );
  const shockHot = crimson
    ? new THREE.Vector3(
        3.92 + shift * 0.14,
        Math.max(2.05, 2.62 - shift * 0.35),
        Math.max(1.35, 1.88 - shift * 0.32),
      )
    : new THREE.Vector3(
        3.62 + shift * 0.16,
        Math.max(2.55, 3.08 - shift * 0.30),
        Math.max(1.65, 2.22 - shift * 0.36),
      );

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uOuterFlame: { value: outerFlame },
      uInnerFlame: { value: innerFlame },
      uShockHot: { value: shockHot },
      uSeed: { value: variant.seed },
      uDiamondFreq: { value: variant.diamondFreq },
      uDiamondSpeed: { value: variant.diamondSpeed },
      uTurbulence: { value: variant.turbulence },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uOuterFlame;
      uniform vec3 uInnerFlame;
      uniform vec3 uShockHot;
      uniform float uSeed;
      uniform float uDiamondFreq;
      uniform float uDiamondSpeed;
      uniform float uTurbulence;

      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float nozzleProx = vUv.y; // 1.0 at rocket nozzle exit, 0.0 at trailing tip
        float angle = vUv.x * 6.2831853;

        // Turbulent supersonic rocket exhaust roar (unique per plume variant)
        float n1 = vnoise(vec2(
          cos(angle) * 2.1 + uSeed * 3.7,
          (1.0 - nozzleProx) * 11.5 - uTime * 28.0 + uSeed * 5.3
        ));
        float n2 = vnoise(vec2(
          sin(angle) * 3.4 - uSeed * 6.1,
          (1.0 - nozzleProx) * 24.0 - uTime * 46.0 + uSeed * 11.9
        ));
        float turb = (0.62 * n1 + 0.38 * n2) * 2.0 - 1.0;

        float flicker = 0.86
          + 0.14 * sin(uTime * (54.0 + fract(uSeed * 0.13) * 16.0) + nozzleProx * 10.0 + uSeed * 4.2)
          + 0.09 * sin(uTime * 97.0 + uSeed * 9.7)
          + turb * uTurbulence * 0.55;

        // Standing Mach shock diamond pressure nodes with per-variant count/spacing & turbulent shimmer
        float shockCoord = (1.0 - nozzleProx) * uDiamondFreq - uTime * uDiamondSpeed + uSeed * 3.1 + turb * 0.85;
        float shockWave = pow(max(0.0, cos(shockCoord)), 4.8);
        float diamonds = shockWave * smoothstep(0.12, 0.89, nozzleProx) * pow(ndotv, 1.9);

        // Hot inner core + roaring turbulent outer plasma sheath
        float core = pow(ndotv, 2.55) * smoothstep(0.08, 0.84, nozzleProx + turb * 0.06);
        float sheath = pow(ndotv, 1.08) * smoothstep(0.02, 0.34, ndotv)
                     * smoothstep(0.0, 0.56, nozzleProx + turb * uTurbulence * 0.35);
        float throatFade = smoothstep(1.0, 0.94, nozzleProx);

        vec3 col = (sheath * uOuterFlame + core * uInnerFlame + diamonds * uShockHot) * max(0.35, flicker);
        float alpha = clamp((sheath * 0.85 + core + diamonds) * (0.55 + 0.45 * throatFade), 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => 'wing_mach_plume';
  return mat;
}

function createMissileRibbonMaterial(
  timeUniform: { value: number },
  seed: number,
  crimsonExhaust = false,
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uOpacity: { value: 0.96 },
      uFadeProgress: { value: 0.0 },
      uSeed: { value: seed },
      uExhaustOuter: {
        value: crimsonExhaust
          ? new THREE.Vector3(2.85, 0.32, 0.16)
          : new THREE.Vector3(2.35, 0.92, 0.18),
      },
      uExhaustInner: {
        value: crimsonExhaust
          ? new THREE.Vector3(3.65, 1.55, 0.55)
          : new THREE.Vector3(3.35, 2.45, 1.15),
      },
      uSmokeShadow: {
        value: crimsonExhaust
          ? new THREE.Vector3(0.62, 0.65, 0.72)
          : new THREE.Vector3(0.40, 0.43, 0.50),
      },
      uSmokeSunlit: {
        value: crimsonExhaust
          ? new THREE.Vector3(1.04, 1.02, 1.00)
          : new THREE.Vector3(0.97, 0.94, 0.89),
      },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uFadeProgress;
      uniform float uSeed;
      uniform vec3 uExhaustOuter;
      uniform vec3 uExhaustInner;
      uniform vec3 uSmokeShadow;
      uniform vec3 uSmokeSunlit;

      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 3; i++) {
          v += a * vnoise(p);
          p = p * 2.07 + vec2(11.3, 7.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        float along = vUv.x; // 0.0 = rocket nozzle head, 1.0 = tail
        float lat = abs(vUv.y - 0.5) * 2.0;

        // Curling billowing smoke coordinates
        float swirl = sin(along * 13.0 + uSeed * 6.2831 - uTime * 2.1) * 0.34;
        vec2 smokeUv = vec2(along * 15.5 + uSeed * 19.7 - uTime * 0.85, (vUv.y - 0.5) * 3.1 + swirl);
        float n1 = fbm(smokeUv);
        float n2 = fbm(smokeUv * 2.35 + vec2(4.2, -uTime * 1.45));
        float billow = 0.64 * n1 + 0.36 * n2;

        // Near rocket head (vUv.x < 0.18): blazing HDR molten exhaust (>2.0)
        float heatActive = clamp(1.0 - uFadeProgress * 2.2, 0.0, 1.0);
        float headMask = (1.0 - smoothstep(0.02, 0.20, along)) * heatActive;
        float hotCore = exp(-lat * lat * 4.5);
        float exhaustFlicker = 0.90 + 0.14 * sin(uTime * 54.0 + along * 28.0 + uSeed * 9.0);
        vec3 exhaustCol = mix(
          uExhaustOuter,
          uExhaustInner,
          clamp(hotCore * (1.0 - along * 3.2), 0.0, 1.0)
        ) * exhaustFlicker;

        // Mid-to-tail (vUv.x >= 0.18): dense curling sunlit rocket smoke (reads in space & bright sky!)
        float lightGrad = 0.52 + 0.48 * vUv.y;
        float smokeShade = clamp(billow * 0.72 + lightGrad * 0.38, 0.0, 1.0);
        vec3 smokeCol = mix(uSmokeShadow, uSmokeSunlit, smokeShade);

        // Glowing hot embers carried inside early turbulent rocket-wash
        float emberZone = smoothstep(0.06, 0.16, along) * (1.0 - smoothstep(0.20, 0.45, along)) * heatActive;
        float emberSpark = smoothstep(0.66, 0.85, n2) * (1.0 - smoothstep(0.2, 0.88, lat));
        vec3 emberCol = uExhaustOuter * (emberZone * emberSpark * 1.15);

        // Soft feathered turbulent edges & graceful tail dissipation
        float edgeRagged = (billow - 0.48) * 0.42;
        float latAlpha = 1.0 - smoothstep(0.24 + edgeRagged, 0.98, lat);
        float tailAlpha = 1.0 - smoothstep(0.60, 1.0, along);
        float headAttach = smoothstep(0.0, 0.015, along);
        float smokeAlpha = latAlpha * tailAlpha * headAttach * (0.64 + 0.36 * billow);

        vec3 col = mix(smokeCol, exhaustCol, clamp(headMask * (0.48 + 0.52 * hotCore), 0.0, 1.0));
        col += emberCol;

        float alpha = max(smokeAlpha, headMask * hotCore * 0.96) * uOpacity;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    blending: THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'wing_missile_ribbon';
  return mat;
}

function createPlasmaOrbMaterial(
  timeUniform: { value: number },
  colorAHex: number,
  colorBHex: number,
  coreHex: number,
  intensity: number,
  pulseSpeed: number,
  swirlSpeed: number,
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uColorA: { value: new THREE.Color(colorAHex) },
      uColorB: { value: new THREE.Color(colorBHex) },
      uCoreColor: { value: new THREE.Color(coreHex) },
      uIntensity: { value: intensity },
      uPulseSpeed: { value: pulseSpeed },
      uSwirlSpeed: { value: swirlSpeed },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uCoreColor;
      uniform float uIntensity;
      uniform float uPulseSpeed;
      uniform float uSwirlSpeed;

      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vec3 p = vLocalPos;
        float t = uTime * uSwirlSpeed;

        // Swirling spherical plasma convection turbulence
        float w1 = sin(p.x * 5.2 + t) * cos(p.y * 5.6 - t * 1.15) * sin(p.z * 5.0 + t * 0.8);
        float w2 = sin((p.x + p.y) * 9.5 - t * 1.7) * cos((p.y - p.z) * 9.0 + t * 1.35);
        float w3 = cos((p.z - p.x) * 14.0 + t * 2.2);
        float turb = 0.5 + 0.34 * w1 + 0.24 * w2 + 0.14 * w3;
        float veins = smoothstep(0.56, 0.92, turb);

        float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.1);
        float pulse = 0.88 + 0.18 * sin(uTime * uPulseSpeed);

        vec3 basePlasma = mix(uColorA, uColorB, clamp(turb, 0.0, 1.0));
        vec3 col = basePlasma * (0.95 + 0.45 * fresnel) + uCoreColor * (veins * 0.92 + pow(ndotv, 2.5) * 0.48);
        col *= uIntensity * pulse;

        gl_FragColor = vec4(col, 0.98);
      }
    `,
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => 'wing_plasma_orb';
  return mat;
}

function createEnergyRingMaterial(
  timeUniform: { value: number },
  colorAHex: number,
  colorBHex: number,
  intensity: number,
  arcCount: number,
  spinSpeed: number,
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uColorA: { value: new THREE.Color(colorAHex) },
      uColorB: { value: new THREE.Color(colorBHex) },
      uIntensity: { value: intensity },
      uArcCount: { value: arcCount },
      uSpinSpeed: { value: spinSpeed },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uIntensity;
      uniform float uArcCount;
      uniform float uSpinSpeed;

      varying vec2 vUv;

      void main() {
        float angle = vUv.x * 6.2831853;
        float wave = 0.5 + 0.5 * sin(angle * uArcCount - uTime * uSpinSpeed);
        float pulse = pow(wave, 2.2);
        float fine = 0.5 + 0.5 * sin(angle * (uArcCount * 3.0) + uTime * (uSpinSpeed * 1.8));

        vec3 col = mix(uColorA, uColorB, pulse * 0.78 + fine * 0.22);
        col *= uIntensity * (0.55 + 0.85 * pulse);
        float alpha = clamp(0.45 + 0.55 * pulse, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'wing_energy_ring';
  return mat;
}

function createEmeraldCrystalMaterial(timeUniform: { value: number }): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;

      varying vec3 vLocalPos;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewDir);
        float ndotv = clamp(abs(dot(n, v)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 1.9);

        // Bioluminescent emerald shimmer sweeping across crystal facets
        float wave = 0.5 + 0.5 * sin(vLocalPos.y * 4.5 - uTime * 5.2 + vLocalPos.x * 2.4);
        float spec = pow(clamp(dot(n, normalize(vec3(0.45, 0.75, 0.6))), 0.0, 1.0), 8.0);
        float pulse = 0.90 + 0.16 * sin(uTime * 4.6);

        vec3 deepEmerald = vec3(0.08, 1.15, 0.68);
        vec3 brightBio = vec3(0.32, 2.45, 1.55);
        vec3 glintWhite = vec3(1.55, 3.1, 2.35);

        vec3 col = mix(deepEmerald, brightBio, 0.45 + 0.55 * wave);
        col += brightBio * (fresnel * 1.05);
        col += glintWhite * (spec * 0.95);
        col *= pulse;

        gl_FragColor = vec4(col, 0.98);
      }
    `,
    transparent: false,
    depthWrite: true,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => 'wing_emerald_crystal';
  return mat;
}

function createSoftAuraMaterial(
  timeUniform: { value: number },
  colorHex: number,
  intensity: number,
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform,
      uColor: { value: new THREE.Color(colorHex) },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uIntensity;

      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
        float rim = pow(1.0 - ndotv, 2.4) * smoothstep(0.0, 0.35, ndotv);
        float breath = 0.82 + 0.18 * sin(uTime * 4.4);
        vec3 col = uColor * (uIntensity * rim * breath);
        gl_FragColor = vec4(col, clamp(rim * 0.72, 0.0, 1.0));
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => 'wing_soft_aura';
  return mat;
}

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
  private readonly missileRibbonPool: MissileRibbon[] = [];
  private readonly lingeringRibbons: MissileRibbon[] = [];
  private readonly pickups: PickupEntity[] = [];
  private readonly pendingMissileQueue: PendingSalvoMissile[] = [];
  private readonly incomingThreats: IncomingThreat[] = [];
  private readonly announcedThreatIds = new Set<string>();

  // Shared single-update uniform driving ALL custom HDR shaders simultaneously
  private readonly sharedTimeUniform = { value: 0 };

  // Shared sculpted light-rod geometries for zero-leak AAA performance
  private readonly playerBoltGeo = createLightRodGeometry(0.34, 28.0, 16);
  private readonly overchargeBoltGeo = createLightRodGeometry(0.46, 33.0, 16);
  private readonly enemyBoltGeo = createLightRodGeometry(0.34, 22.0, 16);
  private readonly counterBoltGeo = createLightRodGeometry(0.46, 32.0, 16);
  private readonly flakBoltGeo = createLightRodGeometry(0.30, 20.0, 14);
  private readonly boltTipGlareGeo = createCrossedFlareGeometry(3.4, 3.8);
  private readonly heavyTipGlareGeo = createCrossedFlareGeometry(4.6, 5.0);

  // Sculpted PBR homing missile geometries
  private readonly missileBodyGeo = new THREE.CylinderGeometry(0.54, 0.62, 3.6, 14);
  private readonly missileDomeGeo = createMissileSeekerDomeGeometry(0.54, 1.42);
  private readonly missileOpticGeo = new THREE.SphereGeometry(0.22, 10, 8);
  private readonly missileBandGeo = new THREE.CylinderGeometry(0.57, 0.59, 0.58, 14);
  private readonly missileStripeGeo = new THREE.CylinderGeometry(0.605, 0.615, 0.24, 14);
  private readonly missileTailFinGeo = createSweptFinGeometry(0.52, 1.25, 1.42, 0.58, 0.55, 0.11);
  private readonly missileCanardGeo = createSweptFinGeometry(0.48, 0.52, 0.62, 0.24, 0.28, 0.08);
  private readonly missileNozzleGeo = createMissileNozzleGeometry();
  private readonly missileNozzleThroatGeo = new THREE.CircleGeometry(0.36, 12);
  private readonly missilePlumeGeo = createMachPlumeGeometry(0.64, 5.4);
  private readonly missileStarFlareGeo = createCrossedFlareGeometry(4.6, 4.6);

  // Special ordnance & enemy torpedo sculpted geometries
  private readonly enemyTorpOrbGeo = new THREE.SphereGeometry(1.26, 20, 16);
  private readonly enemyTorpRingAGeo = new THREE.TorusGeometry(2.05, 0.13, 8, 32);
  private readonly enemyTorpRingBGeo = new THREE.TorusGeometry(2.48, 0.095, 8, 32);
  private readonly torpGlareGeo = createCrossedFlareGeometry(4.2, 4.2);

  private readonly limpetCoreGeo = new THREE.SphereGeometry(0.92, 18, 14);
  private readonly limpetCollarGeo = new THREE.CylinderGeometry(1.18, 1.18, 0.52, 8);
  private readonly limpetProngGeo = new THREE.BoxGeometry(0.30, 0.88, 0.30);
  private readonly limpetRingGeo = new THREE.TorusGeometry(1.72, 0.11, 8, 32);

  private readonly bombCoreGeo = new THREE.SphereGeometry(1.48, 22, 18);
  private readonly bombBeltGeo = new THREE.CylinderGeometry(1.74, 1.74, 0.68, 8);
  private readonly bombCapGeo = new THREE.CylinderGeometry(0.88, 1.26, 0.42, 8);
  private readonly bombRibGeo = new THREE.BoxGeometry(0.28, 2.55, 0.32);
  private readonly bombRingAGeo = new THREE.TorusGeometry(2.35, 0.14, 8, 32);
  private readonly bombRingBGeo = new THREE.TorusGeometry(2.74, 0.11, 8, 32);

  private readonly pickupCrystalGeo = new THREE.OctahedronGeometry(2.15, 0);
  private readonly pickupRingAGeo = new THREE.TorusGeometry(3.15, 0.14, 8, 36);
  private readonly pickupRingBGeo = new THREE.TorusGeometry(3.85, 0.10, 8, 36);
  private readonly pickupAuraGeo = new THREE.SphereGeometry(4.3, 18, 14);

  // Custom HDR Plasma Bolt Variant Pools & Tip-Glare ShaderMaterials (zero runtime compile stutter!)
  private readonly playerLaserBoltMats: THREE.ShaderMaterial[];
  private readonly playerLaserGlareMat: THREE.ShaderMaterial;
  private readonly overchargeBoltMats: THREE.ShaderMaterial[];
  private readonly overchargeGlareMat: THREE.ShaderMaterial;
  private readonly enemyLaserBoltMats: THREE.ShaderMaterial[];
  private readonly enemyLaserGlareMat: THREE.ShaderMaterial;
  private readonly counterBoltMats: THREE.ShaderMaterial[];
  private readonly counterGlareMat: THREE.ShaderMaterial;
  private readonly flakBoltMats: THREE.ShaderMaterial[];
  private readonly flakGlareMat: THREE.ShaderMaterial;

  // PBR weathered metallic ordnance & pre-compiled HDR Mach exhaust plume pools
  private readonly missileBodyMat: THREE.MeshStandardMaterial;
  private readonly missileDarkMetalMat: THREE.MeshStandardMaterial;
  private readonly missileBandMat: THREE.MeshStandardMaterial;
  private readonly missileOpticMat: THREE.MeshStandardMaterial;
  private readonly missileNozzleThroatMat: THREE.MeshStandardMaterial;
  private readonly ordnanceArmorMat: THREE.MeshStandardMaterial;
  private readonly missilePlumeMats: THREE.ShaderMaterial[];
  private readonly missileStarFlareMat: THREE.ShaderMaterial;
  private readonly enemyMissileBodyMat: THREE.MeshStandardMaterial;
  private readonly enemyMissileBandMat: THREE.MeshStandardMaterial;
  private readonly enemyMissileOpticMat: THREE.MeshStandardMaterial;
  private readonly enemyMissileNozzleThroatMat: THREE.MeshStandardMaterial;
  private readonly enemyMissilePlumeMats: THREE.ShaderMaterial[];
  private readonly enemyMissileStarFlareMat: THREE.ShaderMaterial;

  // 1-draw-call zero-allocation InstancedMesh pool for trailing laser plasma ionization sparks
  private readonly ionSparkGeo = new THREE.BoxGeometry(0.14, 1.0, 0.14);
  private readonly ionSparkMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  private readonly ionSparkMesh: THREE.InstancedMesh;
  private readonly ionSparks: IonSparkSlot[] = [];
  private ionSparkCursor = 0;

  // Non-repeating variant cursors so consecutive rapid-fire shots always look distinct
  private lastPlayerBoltIdx = -1;
  private lastOverchargeBoltIdx = -1;
  private lastEnemyBoltIdx = -1;
  private lastCounterBoltIdx = -1;
  private lastFlakBoltIdx = -1;
  private lastMissilePlumeIdx = -1;
  private lastEnemyPlumeIdx = -1;

  // Custom HDR Special Ordnance, Torpedo & Repair Pickup ShaderMaterials
  private readonly enemyTorpOrbMat: THREE.ShaderMaterial;
  private readonly enemyTorpRingMat: THREE.ShaderMaterial;
  private readonly enemyTorpGlareMat: THREE.ShaderMaterial;
  private readonly limpetCoreMat: THREE.ShaderMaterial;
  private readonly limpetRingMat: THREE.ShaderMaterial;
  private readonly bombCoreMat: THREE.ShaderMaterial;
  private readonly bombRingMat: THREE.ShaderMaterial;
  private readonly pickupCrystalMat: THREE.ShaderMaterial;
  private readonly pickupRingMat: THREE.ShaderMaterial;
  private readonly pickupAuraMat: THREE.ShaderMaterial;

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
  private multiKillCount = 0;
  private multiKillTimer = 0;
  private lockBeepTimer = 0;
  private cruiserFlakTimer = 0.8;
  private sandboxRespawnTimer = 0;
  private prevCycleSpecial = false;
  private prevManeuver: ManeuverType = 'none';
  private rollElapsed = 99;
  private rollBreakHandled = false;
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
  private currentValkyrie: ValkyrieRig | null = null;

  // Last known player transform for spawning Wave 2+ Duel rivals right ahead
  private readonly lastPlayerPos = new THREE.Vector3(0, 0, 0);
  private readonly lastPlayerQuat = new THREE.Quaternion();

  // Scratch vectors & matrices to minimize GC pressure
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpVecD = new THREE.Vector3();
  private readonly tmpTerrainPush = new THREE.Vector3();
  private readonly tmpTerrainProbe = new THREE.Vector3();
  private readonly tmpHitPos = new THREE.Vector3();
  private readonly tmpHitNormal = new THREE.Vector3();
  private readonly tmpHitSurface = new THREE.Vector3();
  private readonly tmpLocalDir = new THREE.Vector3();
  private readonly tmpInvQuat = new THREE.Quaternion();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly ribbonTan = new THREE.Vector3();
  private readonly ribbonSideA = new THREE.Vector3();
  private readonly ribbonSideB = new THREE.Vector3();
  private readonly orientX = new THREE.Vector3();
  private readonly orientY = new THREE.Vector3();
  private readonly orientZ = new THREE.Vector3();
  private readonly tmpSparkScale = new THREE.Vector3();
  private readonly tmpSparkColor = new THREE.Color();
  private readonly tmpSparkDir = new THREE.Vector3();
  private readonly tmpMat4 = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly unitY = new THREE.Vector3(0, 1, 0);
  private readonly unitX = new THREE.Vector3(1, 0, 0);
  private readonly worldUp = new THREE.Vector3(0, 1, 0);
  private readonly valkyrieShieldRadii = new THREE.Vector3(8.2, 3.1, 10.2);
  private readonly raiderShieldRadii = new THREE.Vector3(6.4, 3.0, 8.6);
  private readonly aceShieldRadii = new THREE.Vector3(8.2, 3.85, 11.0);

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

    // 1. Pre-Compiled Living Blue<->Indigo<->Neon-Purple HDR Light-Rod Variant Pools (shared program cache keys!)
    const playerBoltSpecs: Array<{
      seed: number;
      hueShift: number;
      waveSpeed: number;
      helixPitch: number;
      pulseStrength: number;
      arcIntensity: number;
      tip: [number, number, number];
      mid: [number, number, number];
      tail: [number, number, number];
    }> = [
      {
        seed: 7.4,
        hueShift: -0.82,
        waveSpeed: 33.5,
        helixPitch: 15.2,
        pulseStrength: 0.94,
        arcIntensity: 1.0,
        tip: [0.26, 1.58, 3.55],
        mid: [0.22, 0.72, 3.3],
        tail: [1.35, 0.28, 3.15],
      },
      {
        seed: 41.2,
        hueShift: 0.0,
        waveSpeed: 39.5,
        helixPitch: 19.6,
        pulseStrength: 1.1,
        arcIntensity: 1.24,
        tip: [0.38, 1.28, 3.45],
        mid: [0.42, 0.48, 3.3],
        tail: [2.05, 0.22, 3.25],
      },
      {
        seed: 76.1,
        hueShift: 0.85,
        waveSpeed: 43.0,
        helixPitch: 22.8,
        pulseStrength: 1.18,
        arcIntensity: 1.35,
        tip: [0.58, 1.12, 3.55],
        mid: [0.85, 0.34, 3.4],
        tail: [2.45, 0.24, 3.25],
      },
    ];
    this.playerLaserBoltMats = playerBoltSpecs.map((spec) =>
      createPlasmaBoltMaterial(
        this.sharedTimeUniform,
        {
          tipColor: new THREE.Vector3(...spec.tip),
          midColor: new THREE.Vector3(...spec.mid),
          tailColor: new THREE.Vector3(...spec.tail),
          coreColor: new THREE.Vector3(2.85, 3.12, 3.85),
          auraIntensity: 1.06,
          waveSpeed: spec.waveSpeed,
          pulseStrength: spec.pulseStrength,
          seed: spec.seed,
          hueShift: spec.hueShift,
          helixPitch: spec.helixPitch,
          arcIntensity: spec.arcIntensity,
        },
        'wing_laser_rod_player',
      ),
    );
    this.playerLaserGlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xeef8ff,
      0x3898ff,
      2.55,
      1.85,
      0xa855ff,
    );

    const overchargeBoltSpecs: Array<{
      seed: number;
      hueShift: number;
      waveSpeed: number;
      helixPitch: number;
      arcIntensity: number;
    }> = [
      { seed: 13.7, hueShift: -0.72, waveSpeed: 45.5, helixPitch: 17.8, arcIntensity: 1.32 },
      { seed: 82.9, hueShift: 0.78, waveSpeed: 53.5, helixPitch: 23.6, arcIntensity: 1.52 },
    ];
    this.overchargeBoltMats = overchargeBoltSpecs.map((spec) =>
      createPlasmaBoltMaterial(
        this.sharedTimeUniform,
        {
          tipColor: new THREE.Vector3(0.85, 2.35, 4.1),
          midColor: new THREE.Vector3(0.38, 0.88, 3.9),
          tailColor: new THREE.Vector3(2.85, 0.28, 3.65),
          coreColor: new THREE.Vector3(3.6, 3.9, 4.5),
          auraIntensity: 1.22,
          waveSpeed: spec.waveSpeed,
          pulseStrength: 1.3,
          seed: spec.seed,
          hueShift: spec.hueShift,
          helixPitch: spec.helixPitch,
          arcIntensity: spec.arcIntensity,
        },
        'wing_laser_rod_special',
      ),
    );
    this.overchargeGlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xffffff,
      0x5ce8ff,
      3.15,
      2.1,
      0xd85cff,
    );

    const enemyBoltSpecs: Array<{
      seed: number;
      hueShift: number;
      waveSpeed: number;
      helixPitch: number;
      arcIntensity: number;
    }> = [
      { seed: 11.2, hueShift: -0.75, waveSpeed: 28.0, helixPitch: 15.8, arcIntensity: 0.96 },
      { seed: 64.5, hueShift: 0.72, waveSpeed: 34.0, helixPitch: 20.8, arcIntensity: 1.16 },
    ];
    this.enemyLaserBoltMats = enemyBoltSpecs.map((spec) =>
      createPlasmaBoltMaterial(
        this.sharedTimeUniform,
        {
          tipColor: new THREE.Vector3(3.6, 1.55, 0.42),
          midColor: new THREE.Vector3(3.35, 0.24, 0.38),
          tailColor: new THREE.Vector3(2.45, 0.14, 0.82),
          coreColor: new THREE.Vector3(3.8, 2.75, 2.35),
          auraIntensity: 1.05,
          waveSpeed: spec.waveSpeed,
          pulseStrength: 0.92,
          seed: spec.seed,
          hueShift: spec.hueShift,
          helixPitch: spec.helixPitch,
          arcIntensity: spec.arcIntensity,
        },
        'wing_laser_rod_enemy',
      ),
    );
    this.enemyLaserGlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xfff0e6,
      0xff2842,
      2.5,
      1.6,
      0xff5a28,
    );

    const counterBoltSpecs: Array<{
      seed: number;
      hueShift: number;
      waveSpeed: number;
      helixPitch: number;
    }> = [
      { seed: 19.4, hueShift: -0.65, waveSpeed: 49.0, helixPitch: 18.8 },
      { seed: 87.2, hueShift: 0.72, waveSpeed: 56.5, helixPitch: 24.2 },
    ];
    this.counterBoltMats = counterBoltSpecs.map((spec) =>
      createPlasmaBoltMaterial(
        this.sharedTimeUniform,
        {
          tipColor: new THREE.Vector3(4.4, 3.85, 1.6),
          midColor: new THREE.Vector3(4.1, 2.55, 0.42),
          tailColor: new THREE.Vector3(3.2, 1.15, 0.16),
          coreColor: new THREE.Vector3(4.8, 4.65, 3.85),
          auraIntensity: 1.32,
          waveSpeed: spec.waveSpeed,
          pulseStrength: 1.38,
          seed: spec.seed,
          hueShift: spec.hueShift * 0.28,
          helixPitch: spec.helixPitch,
          arcIntensity: 1.55,
        },
        'wing_laser_rod_special',
      ),
    );
    this.counterGlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xffffff,
      0xffe066,
      3.45,
      2.25,
      0xffaa28,
    );

    const flakBoltSpecs: Array<{
      seed: number;
      hueShift: number;
      waveSpeed: number;
      helixPitch: number;
    }> = [
      { seed: 15.1, hueShift: -0.6, waveSpeed: 24.5, helixPitch: 15.4 },
      { seed: 79.3, hueShift: 0.65, waveSpeed: 30.5, helixPitch: 20.6 },
    ];
    this.flakBoltMats = flakBoltSpecs.map((spec) =>
      createPlasmaBoltMaterial(
        this.sharedTimeUniform,
        {
          tipColor: new THREE.Vector3(1.15, 3.35, 2.55),
          midColor: new THREE.Vector3(0.24, 2.75, 1.65),
          tailColor: new THREE.Vector3(0.12, 1.85, 1.55),
          coreColor: new THREE.Vector3(2.8, 3.6, 3.25),
          auraIntensity: 1.0,
          waveSpeed: spec.waveSpeed,
          pulseStrength: 0.82,
          seed: spec.seed,
          hueShift: spec.hueShift,
          helixPitch: spec.helixPitch,
          arcIntensity: 0.95,
        },
        'wing_laser_rod_special',
      ),
    );
    this.flakGlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xf0fff9,
      0x32ffb8,
      2.35,
      1.5,
      0x1ae8c4,
    );

    // 2. Sculpted PBR Weathered Metallic Ordnance & 2-Variant Pre-Compiled HDR Mach Plume Pools
    const titaniumTex = createWeatheredTitaniumTexture();
    this.missileBodyMat = new THREE.MeshStandardMaterial({
      color: 0xe6edf5,
      map: titaniumTex,
      metalness: 0.72,
      roughness: 0.34,
      envMap: this.envMap,
      envMapIntensity: 1.35,
    });
    this.missileDarkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x262e3b,
      metalness: 0.86,
      roughness: 0.3,
      envMap: this.envMap,
      envMapIntensity: 1.45,
    });
    this.missileBandMat = new THREE.MeshStandardMaterial({
      color: 0xe84a1e,
      metalness: 0.34,
      roughness: 0.46,
      envMap: this.envMap,
      envMapIntensity: 1.05,
    });
    this.missileOpticMat = new THREE.MeshStandardMaterial({
      color: 0xff5a2b,
      emissive: new THREE.Color(0xff3814),
      emissiveIntensity: 3.1,
      metalness: 0.2,
      roughness: 0.15,
      envMap: this.envMap,
    });
    this.missileNozzleThroatMat = new THREE.MeshStandardMaterial({
      color: 0xffbb66,
      emissive: new THREE.Color(0xff7718),
      emissiveIntensity: 3.4,
      roughness: 0.25,
    });
    this.ordnanceArmorMat = new THREE.MeshStandardMaterial({
      color: 0x2d3544,
      metalness: 0.88,
      roughness: 0.28,
      envMap: this.envMap,
      envMapIntensity: 1.45,
    });

    const plumeVariants: MachPlumeVariantConfig[] = [
      { seed: 6.3, diamondFreq: 22.0, diamondSpeed: 7.6, tintShift: -0.65, turbulence: 0.25 },
      { seed: 58.4, diamondFreq: 29.5, diamondSpeed: 10.4, tintShift: 0.6, turbulence: 0.31 },
    ];
    this.missilePlumeMats = plumeVariants.map((variant) =>
      createMachPlumeMaterial(this.sharedTimeUniform, false, variant),
    );
    this.missileStarFlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xfff9e2,
      0xff9824,
      3.1,
      1.7,
    );
    this.enemyMissileBodyMat = new THREE.MeshStandardMaterial({
      color: 0x2a2f3a,
      map: titaniumTex,
      metalness: 0.82,
      roughness: 0.3,
      envMap: this.envMap,
      envMapIntensity: 1.45,
    });
    this.enemyMissileBandMat = new THREE.MeshStandardMaterial({
      color: 0xe61c34,
      emissive: new THREE.Color(0x6e0814),
      emissiveIntensity: 0.85,
      metalness: 0.35,
      roughness: 0.4,
      envMap: this.envMap,
      envMapIntensity: 1.15,
    });
    this.enemyMissileOpticMat = new THREE.MeshStandardMaterial({
      color: 0xff2842,
      emissive: new THREE.Color(0xff182e),
      emissiveIntensity: 3.8,
      metalness: 0.2,
      roughness: 0.12,
      envMap: this.envMap,
    });
    this.enemyMissileNozzleThroatMat = new THREE.MeshStandardMaterial({
      color: 0xff7048,
      emissive: new THREE.Color(0xff2c14),
      emissiveIntensity: 3.8,
      roughness: 0.22,
    });
    const enemyPlumeVariants: MachPlumeVariantConfig[] = [
      { seed: 12.8, diamondFreq: 23.0, diamondSpeed: 9.0, tintShift: -0.55, turbulence: 0.29 },
      { seed: 67.5, diamondFreq: 31.0, diamondSpeed: 11.8, tintShift: 0.65, turbulence: 0.35 },
    ];
    this.enemyMissilePlumeMats = enemyPlumeVariants.map((variant) =>
      createMachPlumeMaterial(this.sharedTimeUniform, true, variant),
    );
    this.enemyMissileStarFlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xfff2e4,
      0xff2a1e,
      3.45,
      1.85,
      0xff6b24,
    );

    // 3. AAA Special Ordnance, Enemy Torpedoes & Repair Pickup HDR ShaderMaterials
    this.enemyTorpOrbMat = createPlasmaOrbMaterial(
      this.sharedTimeUniform,
      0xb80838,
      0xff2a68,
      0xffd8e6,
      2.55,
      11.5,
      3.6,
    );
    this.enemyTorpRingMat = createEnergyRingMaterial(
      this.sharedTimeUniform,
      0xff2055,
      0xffa8c8,
      2.25,
      3.0,
      7.5,
    );
    this.enemyTorpGlareMat = createTipGlareMaterial(
      this.sharedTimeUniform,
      0xffe8f0,
      0xff2860,
      2.35,
      1.45,
    );
    this.limpetCoreMat = createPlasmaOrbMaterial(
      this.sharedTimeUniform,
      0x18c8e8,
      0xffaa28,
      0xf4ffff,
      2.45,
      13.0,
      4.4,
    );
    this.limpetRingMat = createEnergyRingMaterial(
      this.sharedTimeUniform,
      0x2beeff,
      0xffba42,
      2.35,
      4.0,
      9.2,
    );
    this.bombCoreMat = createPlasmaOrbMaterial(
      this.sharedTimeUniform,
      0xd94408,
      0xffa624,
      0xfff6c8,
      2.85,
      9.8,
      3.4,
    );
    this.bombRingMat = createEnergyRingMaterial(
      this.sharedTimeUniform,
      0x24d8ff,
      0xa8ffff,
      2.2,
      3.0,
      6.8,
    );
    this.pickupCrystalMat = createEmeraldCrystalMaterial(this.sharedTimeUniform);
    this.pickupRingMat = createEnergyRingMaterial(
      this.sharedTimeUniform,
      0x18e896,
      0xa8ffe4,
      2.15,
      2.0,
      5.2,
    );
    this.pickupAuraMat = createSoftAuraMaterial(
      this.sharedTimeUniform,
      0x24ffa8,
      1.85,
    );

    // 4. Pre-allocate fixed pool of 10 reusable missile contrail ribbons (ZERO runtime BufferGeometry/ShaderMaterial allocations!)
    for (let i = 0; i < MISSILE_RIBBON_POOL_SIZE; i++) {
      this.missileRibbonPool.push(this.allocatePooledRibbon());
    }

    // 5. 1-draw-call pooled trailing plasma ionization spark slivers for laser rods (capped to 48 slots)
    const sparkPoolSize = ION_SPARK_POOL_SIZE;
    this.ionSparkMesh = new THREE.InstancedMesh(
      this.ionSparkGeo,
      this.ionSparkMat,
      sparkPoolSize,
    );
    this.ionSparkMesh.frustumCulled = false;
    this.ionSparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tmpMat4.makeScale(0, 0, 0);
    this.tmpSparkColor.setRGB(1, 1, 1);
    for (let i = 0; i < sparkPoolSize; i++) {
      this.ionSparks.push({
        active: false,
        age: 0,
        lifetime: 0.18,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        baseLength: 1.0,
        baseRadius: 1.0,
        baseColor: new THREE.Color(1, 1, 1),
      });
      this.ionSparkMesh.setMatrixAt(i, this.tmpMat4);
      this.ionSparkMesh.setColorAt(i, this.tmpSparkColor);
    }
    this.ionSparkMesh.instanceMatrix.needsUpdate = true;
    if (this.ionSparkMesh.instanceColor) {
      this.ionSparkMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.ionSparkMesh.instanceColor.needsUpdate = true;
    }
    this.combatRoot.add(this.ionSparkMesh);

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
          : 'INTERCEPT: DEFEND CVN-77 REASONABLE FORCE';
      mission.objectiveText = 'Eliminate hostile bandit squadron (0/4)';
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
    player.enemyLockProgress = 0;
    player.incomingMissileDist = -1;
    player.incomingMissileEvadeNow = false;
    player.incomingMissileProgress = 0;
    player.incomingMissileZone = 'none';
    player.incomingMissileTti = -1;
    player.parryFeedback = 'none';
    player.parryFeedbackTimer = 0;
    player.parryFeedbackPos = 0;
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
    this.multiKillCount = 0;
    this.multiKillTimer = 0;
    this.lockBeepTimer = 0;
    this.cruiserFlakTimer = 0.7;
    this.sandboxRespawnTimer = 0;
    this.prevCycleSpecial = false;
    this.prevManeuver = 'none';
    this.rollElapsed = 99;
    this.rollBreakHandled = false;
    this.deflectRewardCooldown = 0;
    this.loopQuipCooldown = 2.0;
    this.ventQuipCooldown = 0;
    this.deflectQuipCooldown = 0;
    this.shieldQuipCooldown = 0;
    this.lowCruiserWarned = false;
    this.firstKillAnnounced = false;
    this.pendingRadio = null;

    if (mode === 'duel') {
      // Spawn EXACTLY ONE imposing Shielded Ace Rival on a dramatic flank cross-pass!
      const ace = this.spawnAceDuelRival(mission, player.position, player.quaternion);
      this.setRadio(
        mission,
        ace.name.toUpperCase(),
        DUEL_ACE_TAUNTS[0],
        5.4,
      );
    } else {
      // Halo Enemy Hierarchy: Wave 1 launches a crisp 4-ship V-formation of fast unshielded Bandits!
      this.spawnRaiderWave(mission, 4, true, false);

      if (mode === 'mission1') {
        this.setRadio(
          mission,
          SPEAKER_CRUISER,
          'Subtlety Optional, four unshielded bandits diving in formation—clear them off our bow!',
          4.6,
        );
        this.pendingRadio = {
          delay: 4.8,
          speaker: SPEAKER_MIND,
          message: 'Four light fighters, zero shields! Hold MSL and sweep across the wing to multi-lock all four!',
          duration: 4.8,
        };
      } else {
        this.setRadio(
          mission,
          SPEAKER_MIND,
          'Flight Lab online. Four unshielded targets up ahead—test Hold-MSL Macross Multi-Lock!',
          5.0,
        );
      }
    }
  }

  public spawnNextWave(mission: MissionState): void {
    mission.waveNumber += 1;
    mission.phase = 'active';
    this.multiKillCount = 0;
    this.multiKillTimer = 0;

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

    // Wave 2+: Halo "Elite + Grunts" hierarchy — 3–5 unshielded Bandits + 1 Shielded Ace Squadron Leader!
    const banditCount =
      mission.mode === 'sandbox' ? 4 : Math.min(5, 2 + mission.waveNumber);
    const includeAceLeader = mission.mode === 'mission1';
    this.spawnRaiderWave(mission, banditCount, false, includeAceLeader);

    if (mission.mode === 'mission1') {
      mission.objectiveText = `Wave ${mission.waveNumber}: Intercept Ace + Squadron (${mission.enemiesDestroyed}/${mission.enemiesTotal})`;
      this.setRadio(
        mission,
        SPEAKER_CRUISER,
        `Wave ${mission.waveNumber} inbound—shielded Ace Leader escorting ${banditCount} light bandits!`,
        4.6,
      );
      this.pendingRadio = {
        delay: 4.8,
        speaker: SPEAKER_MIND,
        message: 'Sweep the light bandits with a multi-lock swarm, then crack the Ace Leader’s shield!',
        duration: 4.4,
      };
    } else {
      this.setRadio(
        mission,
        SPEAKER_MIND,
        'Fresh four-ship bandit wing spawned ahead. Hold MSL to sweep-lock the formation!',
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
    terrainPushout?: TerrainPushoutFn,
  ): void {
    const step = Math.min(dt, 0.05);
    const realStep = Math.min(realDt, 0.05);

    this.sharedTimeUniform.value = time;
    this.currentValkyrie = valkyrie;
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
      player.enemyLockProgress = 0;
      player.incomingMissileDist = -1;
      player.incomingMissileEvadeNow = false;
      player.incomingMissileProgress = 0;
      player.incomingMissileZone = 'none';
      player.incomingMissileTti = -1;
      player.parryFeedback = 'none';
      player.parryFeedbackTimer = 0;
      player.parryFeedbackPos = 0;
      this.updateProjectiles(step, realStep, player, cruiser, mission, false, terrainPushout);
      this.updateIonSparks(realStep);
      this.updatePickups(step, time, player, mission, false);
      return;
    }

    if (this.multiKillTimer > 0) {
      this.multiKillTimer = Math.max(0, this.multiKillTimer - realStep);
      if (this.multiKillTimer <= 0) {
        this.multiKillCount = 0;
      }
    }

    // Track maneuver timing (Star Fox x Jedi barrel-roll deflect, missile break & loop quips)
    this.handleManeuverTracking(realStep, player, valkyrie, mission);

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

    // Enemy raider AI flight, death spirals, RWR lock-on, EMP stun, attached limpets & weapons
    this.updateEnemies(step, time, player, cruiser, mission, terrainPushout);

    // Friendly Star Cruiser ambient point-defense flak (paused in pure 1v1 Duel)
    this.updateCruiserPointDefense(step, cruiser, mission);

    // Move projectiles, resolve Barrel-Roll Deflects, hunter missiles & terrain collisions
    this.updateProjectiles(step, realStep, player, cruiser, mission, true, terrainPushout);

    // Update trailing laser plasma ionization sparks
    this.updateIonSparks(realStep);

    // Compute live telegraphed incoming threat arcs & RWR missile warnings for HUD/Audio
    this.updateIncomingThreats(realStep, player);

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
      if (!e.alive || e.dying) continue;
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
    if (!enemy || !enemy.alive || enemy.dying) return null;
    return this.computeInterceptPoint(
      playerPos,
      enemy.position,
      enemy.velocity,
      PLAYER_LASER_SPEED,
      new THREE.Vector3(),
    );
  }

  public clear(player?: PlayerState): void {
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
        this.releaseMissileRibbon(proj.ribbon);
        proj.ribbon = undefined;
      }
      this.combatRoot.remove(proj.mesh);
    }
    this.projectiles.length = 0;

    for (const ribbon of this.lingeringRibbons) {
      this.releaseMissileRibbon(ribbon);
    }
    this.lingeringRibbons.length = 0;

    for (let i = 0; i < this.missileRibbonPool.length; i++) {
      this.releaseMissileRibbon(this.missileRibbonPool[i]);
    }

    for (const pickup of this.pickups) {
      this.combatRoot.remove(pickup.mesh);
    }
    this.pickups.length = 0;

    this.tmpMat4.makeScale(0, 0, 0);
    for (let i = 0; i < this.ionSparks.length; i++) {
      this.ionSparks[i].active = false;
      this.ionSparkMesh.setMatrixAt(i, this.tmpMat4);
    }
    this.ionSparkMesh.instanceMatrix.needsUpdate = true;

    this.pendingMissileQueue.length = 0;
    this.incomingThreats.length = 0;
    this.announcedThreatIds.clear();
    this.pendingRadio = null;
    this.vfx.clear();

    if (player) {
      player.threatIncoming = false;
      player.enemyLockProgress = 0;
      player.incomingMissileDist = -1;
      player.incomingMissileEvadeNow = false;
      player.incomingMissileProgress = 0;
      player.incomingMissileZone = 'none';
      player.incomingMissileTti = -1;
      player.parryFeedback = 'none';
      player.parryFeedbackTimer = 0;
      player.parryFeedbackPos = 0;
    }
  }

  private handleManeuverTracking(
    realDt: number,
    player: PlayerState,
    valkyrie: ValkyrieRig,
    mission: MissionState,
  ): void {
    let loopJustStarted = false;
    if (player.activeManeuver !== this.prevManeuver) {
      const wasNone = this.prevManeuver === 'none';

      if (player.activeManeuver === 'loop') {
        loopJustStarted = wasNone;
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
        this.rollBreakHandled = false;
      }
      this.prevManeuver = player.activeManeuver;
    }

    const inRoll =
      player.activeManeuver === 'roll_left' ||
      player.activeManeuver === 'roll_right';

    if (inRoll) {
      if (this.rollElapsed <= BARREL_ROLL_PARRY_WINDOW) {
        this.handleBarrelRollParry(player, valkyrie, mission, false);
      } else if (!this.rollBreakHandled) {
        this.rollBreakHandled = true;
        this.tryBreakChasingMissiles(player, valkyrie);
      }
      this.rollElapsed += realDt;
    } else {
      if (loopJustStarted) {
        const parried = this.handleBarrelRollParry(player, valkyrie, mission, true);
        if (!parried) {
          this.tryBreakChasingMissiles(player, valkyrie);
        }
      }
      this.rollElapsed = 99;
      this.rollBreakHandled = false;
    }
  }

  private computeMissileTimeToImpact(
    p: Projectile,
    player: PlayerState,
  ): { dist: number; tti: number; closingSpeed: number } {
    this.tmpVecA.subVectors(player.position, p.position);
    const dist = this.tmpVecA.length();
    if (dist <= 0.1) {
      return { dist: 0, tti: 0, closingSpeed: ENEMY_MISSILE_SPEED };
    }
    const toPlayerDir = this.tmpVecA.multiplyScalar(1 / dist);
    const closingSpeed =
      (p.velocity.x - player.velocity.x) * toPlayerDir.x +
      (p.velocity.y - player.velocity.y) * toPlayerDir.y +
      (p.velocity.z - player.velocity.z) * toPlayerDir.z;
    const effectiveClosing = Math.max(45, closingSpeed);
    const surfaceDist = Math.max(0, dist - 7.5);

    const missileSpeed = p.velocity.length();
    const alignment =
      missileSpeed > 0.1
        ? THREE.MathUtils.clamp(p.velocity.dot(toPlayerDir) / missileSpeed, -1, 1)
        : 1;
    const turnAngle = Math.acos(alignment);
    const turnDelay =
      turnAngle > 0.25 ? (turnAngle - 0.25) / ENEMY_MISSILE_TURN_RATE : 0;
    const stunDelay = p.spoofStunTimer && p.spoofStunTimer > 0 ? p.spoofStunTimer : 0;

    const tti = surfaceDist / effectiveClosing + stunDelay + turnDelay;
    return { dist, tti, closingSpeed };
  }

  private computeProjectileInterceptMetrics(
    p: Projectile,
    player: PlayerState,
  ): {
    dist: number;
    closingSpeed: number;
    projClosing: number;
    tti: number;
    missDist: number;
  } {
    this.tmpVecA.subVectors(player.position, p.position);
    const dist = this.tmpVecA.length();
    if (dist <= 0.1) {
      const spd = p.velocity.length();
      return { dist: 0, closingSpeed: spd, projClosing: spd, tti: 0, missDist: 0 };
    }
    const invDist = 1 / dist;
    const dirX = this.tmpVecA.x * invDist;
    const dirY = this.tmpVecA.y * invDist;
    const dirZ = this.tmpVecA.z * invDist;
    const projClosing = p.velocity.x * dirX + p.velocity.y * dirY + p.velocity.z * dirZ;
    const closingSpeed =
      (p.velocity.x - player.velocity.x) * dirX +
      (p.velocity.y - player.velocity.y) * dirY +
      (p.velocity.z - player.velocity.z) * dirZ;
    const velSpeed = p.velocity.length();
    const align = velSpeed > 0.1 ? THREE.MathUtils.clamp(projClosing / velSpeed, -1, 1) : 1;
    const missDist = dist * Math.sqrt(Math.max(0, 1 - align * align));
    const tti = closingSpeed > 20 ? Math.max(0, dist - 7.5) / closingSpeed : Infinity;
    return { dist, closingSpeed, projClosing, tti, missDist };
  }

  private findCounterTarget(
    ownerEnemyId: string | null,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    preferFront: boolean,
  ): EnemyEntity | null {
    if (ownerEnemyId) {
      const shooter = this.findEnemyById(ownerEnemyId);
      if (shooter && shooter.alive && !shooter.dying) {
        return shooter;
      }
    }

    let bestFront: EnemyEntity | null = null;
    let bestFrontDistSq = Infinity;
    let bestAny: EnemyEntity | null = null;
    let bestAnyDistSq = Infinity;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive || e.dying) continue;
      this.tmpVecD.subVectors(e.position, playerPos);
      const dSq = this.tmpVecD.lengthSq();
      if (dSq < bestAnyDistSq) {
        bestAnyDistSq = dSq;
        bestAny = e;
      }
      if (preferFront && dSq > 1e-4) {
        const dot = this.tmpVecD.dot(playerForward) / Math.sqrt(dSq);
        if (dot > 0.15 && dSq < bestFrontDistSq) {
          bestFrontDistSq = dSq;
          bestFront = e;
        }
      }
    }

    return bestFront ?? bestAny;
  }

  private spawnMagnesiumFlares(
    player: PlayerState,
    valkyrie: ValkyrieRig,
    offsets: Array<[number, number, number]>,
    forwardStart = 1.4,
  ): void {
    const shipQuat = valkyrie.group.quaternion;
    const right = this.tmpRight.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    const up = this.tmpUp.set(0, 1, 0).applyQuaternion(shipQuat).normalize();
    const fwd = this.tmpForward.set(0, 0, -1).applyQuaternion(shipQuat).normalize();

    for (let f = 0; f < offsets.length; f++) {
      const [latSpeed, vertSpeed, fwdSpeed] = offsets[f];
      const lateralOffset = latSpeed === 0 ? 0 : latSpeed < 0 ? -2.8 : 2.8;
      const flareOrigin = player.position
        .clone()
        .addScaledVector(fwd, forwardStart)
        .addScaledVector(right, lateralOffset)
        .addScaledVector(up, -0.5);
      const flareVel = player.velocity
        .clone()
        .multiplyScalar(0.68)
        .addScaledVector(right, latSpeed)
        .addScaledVector(up, vertSpeed)
        .addScaledVector(fwd, fwdSpeed);
      this.vfx.spawnFlareDecoy(flareOrigin, flareVel);
    }
  }

  private convertMissileToCounterParry(
    p: Projectile,
    missileIndex: number,
    player: PlayerState,
    valkyrie: ValkyrieRig,
  ): void {
    const shipQuat = valkyrie.group.quaternion;
    const right = this.tmpRight.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    const up = this.tmpUp.set(0, 1, 0).applyQuaternion(shipQuat).normalize();
    const fwd = this.tmpForward.set(0, 0, -1).applyQuaternion(shipQuat).normalize();

    const breakSide =
      player.activeManeuver === 'roll_left'
        ? 1
        : player.activeManeuver === 'roll_right'
          ? -1
          : Math.random() < 0.5
            ? 1
            : -1;
    const sideSign = missileIndex % 2 === 0 ? breakSide : -breakSide;

    const counterTarget = this.findCounterTarget(p.ownerEnemyId, player.position, fwd, false);

    // Position right off wingtip and whip visibly forward across screen straight back at attacker!
    p.position
      .copy(player.position)
      .addScaledVector(right, sideSign * (6.8 + missileIndex * 1.8))
      .addScaledVector(up, 1.1 + (missileIndex % 2) * 0.9)
      .addScaledVector(fwd, 4.2 + missileIndex * 2.2);

    const counterDir = this.tmpVecB
      .copy(fwd)
      .addScaledVector(right, sideSign * 0.12)
      .addScaledVector(up, 0.06)
      .normalize();
    const counterSpeed = Math.max(MISSILE_SPEED * 1.12, player.speed + 230);

    p.kind = 'missile';
    p.counterParried = true;
    p.ownerEnemyId = null;
    p.targetId = counterTarget ? counterTarget.id : null;
    p.damage = 68;
    p.shieldDamageMult = 1.35;
    p.spoofed = false;
    p.spoofStunTimer = 0;
    p.flybyPlayed = true;
    p.stage2Ignited = true;
    p.age = 0.25;
    p.lifetime = counterTarget ? 4.6 : 0.65;
    p.velocity.copy(counterDir).multiplyScalar(counterSpeed);
    p.mesh.position.copy(p.position);
    p.mesh.quaternion.setFromUnitVectors(this.unitY, counterDir);

    const tailPos = this.tmpVecC.copy(p.position).addScaledVector(counterDir, -2.5);
    if (p.ribbon) {
      this.resetMissileRibbon(p.ribbon, tailPos, true);
    }
    this.vfx.spawnImpactSparks(p.position, 0xffe478, 18);
    this.announcedThreatIds.delete(p.id);
  }

  private convertShotToGoldenCounter(
    p: Projectile,
    player: PlayerState,
    playerForward: THREE.Vector3,
  ): void {
    this.announcedThreatIds.delete(p.id);
    const isTorpedo = p.kind === 'enemy_torpedo';
    const incomingKind: ShieldHitKind = isTorpedo ? 'torpedo' : 'laser';

    const attacker = this.findCounterTarget(
      p.ownerEnemyId,
      player.position,
      playerForward,
      isTorpedo,
    );

    const counterDir = this.tmpVecA;
    if (attacker) {
      counterDir.subVectors(attacker.position, p.position).normalize();
    } else {
      counterDir.copy(p.velocity).negate().normalize();
    }

    // Swap mesh to a blazing HDR white-gold hyper-velocity Counter-Bolt!
    this.combatRoot.remove(p.mesh);
    const group = new THREE.Group();
    const lenScale = (isTorpedo ? 1.18 : 0.96) + Math.random() * 0.18;
    const radScale = (isTorpedo ? 1.24 : 0.96) + Math.random() * 0.14;

    this.lastCounterBoltIdx = this.pickVariantIndex(
      this.counterBoltMats.length,
      this.lastCounterBoltIdx,
    );
    const counterSparkPalette = [0xffe478, 0xffcc42, 0xfff3b8];
    const sparkColor = counterSparkPalette[this.lastCounterBoltIdx % counterSparkPalette.length];

    const bolt = new THREE.Mesh(
      this.counterBoltGeo,
      this.counterBoltMats[this.lastCounterBoltIdx],
    );
    bolt.scale.set(radScale, lenScale, radScale);
    bolt.rotation.y = Math.random() * Math.PI * 2;

    const tipGlare = new THREE.Mesh(this.heavyTipGlareGeo, this.counterGlareMat);
    tipGlare.position.set(0, 32.0 * 0.46 * lenScale, 0);
    tipGlare.scale.setScalar((isTorpedo ? 1.28 : 0.96) + Math.random() * 0.24);
    tipGlare.rotation.set(
      (Math.random() - 0.5) * 0.24,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.42,
    );
    group.add(bolt);
    group.add(tipGlare);
    group.position.copy(p.position);
    group.quaternion.setFromUnitVectors(this.unitY, counterDir);
    this.combatRoot.add(group);

    const counterSpeed = isTorpedo ? DEFLECT_TORPEDO_SPEED : DEFLECT_LASER_SPEED;
    p.mesh = group;
    p.kind = 'deflected_counter';
    p.velocity.copy(counterDir).multiplyScalar(counterSpeed);
    p.age = 0;
    p.lifetime = 3.0;
    p.damage = isTorpedo ? 75 : 32;
    p.shieldDamageMult = isTorpedo ? 1.5 : 1.35;
    p.targetId = attacker ? attacker.id : null;
    p.ownerEnemyId = null;
    p.ringA = undefined;
    p.ringB = undefined;
    p.boltHalfLength = 32.0 * 0.46 * lenScale;
    p.sparkColor = sparkColor;

    this.vfx.spawnImpactSparks(p.position, 0xffe066, isTorpedo ? 20 : 12);

    // Light up Valkyrie's living shield at the localized parry angle!
    this.computeLocalizedShieldHit(
      player.position,
      player.quaternion,
      p.position,
      p.position,
      this.valkyrieShieldRadii,
      this.tmpHitSurface,
      this.tmpHitNormal,
    );
    this.currentValkyrie?.triggerShieldHit(this.tmpHitNormal, incomingKind);
  }

  private grantDeflectFlowPayoff(
    player: PlayerState,
    valkyrie: ValkyrieRig | null,
    mission: MissionState,
    reflectedMissile: boolean,
  ): void {
    const fwd = this.getForwardVector(player.quaternion, this.tmpForward);

    if (this.deflectRewardCooldown <= 0) {
      this.deflectRewardCooldown = 0.35;

      // Crisp 48ms impact hitstop
      player.hitstopTimer = Math.max(player.hitstopTimer, 0.048);

      // Blazing golden shock-ring + impact sparks (+ 4 quick magnesium flares if missile)
      this.vfx.spawnDeflectRing(player.position, fwd);
      this.vfx.spawnImpactSparks(player.position, 0xffe066, 22);
      if (reflectedMissile && valkyrie) {
        this.spawnMagnesiumFlares(
          player,
          valkyrie,
          [
            [-36, 10, 38],
            [36, 10, 38],
            [-50, -10, 30],
            [50, -10, 30],
          ],
          2.0,
        );
      }

      // Drive 3D Valkyrie ring shock-burst & crisp 0.25s post-fx flash
      player.parryFeedback = 'perfect';
      player.parryFeedbackTimer = 0.45;
      player.parryFeedbackPos = player.incomingMissileProgress;
      player.perfectDeflectTimer = 0.45;

      // Jedi / Sekiro metallic CLANG-BOOM + haptic + punchy shake
      this.audio.playPerfectParry();
      if (reflectedMissile) {
        this.audio.playMissileFlyby();
      }
      this.onHaptic?.('evade');
      this.onCameraShake(0.30);

      // Instant flow rewards: +35 Boost, shield regen kickstart (+18 shield), 3.0s Golden Overcharge
      player.boostEnergy = Math.min(100, player.boostEnergy + 35);
      player.shieldRegenDelay = 0;
      player.shield = Math.min(player.maxShield, player.shield + 18);
      player.shieldFlash = 0.85;
      player.overchargeTimer = Math.max(player.overchargeTimer, 3.0);
      player.mindSync = Math.min(100, player.mindSync + 20);

      // Minimal zero-clutter 1-word callout
      this.triggerCallout(player, reflectedMissile ? 'PARRY!' : 'DEFLECT!', 'amber', 0.72);

      if (this.deflectQuipCooldown <= 0 && mission.radioTimer <= 0.35) {
        const line = DEFLECT_QUIPS[this.deflectQuipIndex % DEFLECT_QUIPS.length];
        this.deflectQuipIndex += 1;
        this.setRadio(mission, SPEAKER_MIND, line, 3.6);
        this.deflectQuipCooldown = 12;
      }
    } else if (reflectedMissile) {
      // If a laser deflected earlier in the same roll, still pop missile flares & upgrade callout!
      if (valkyrie) {
        this.spawnMagnesiumFlares(
          player,
          valkyrie,
          [
            [-36, 10, 38],
            [36, 10, 38],
            [-50, -10, 30],
            [50, -10, 30],
          ],
          2.0,
        );
      }
      this.audio.playMissileFlyby();
      this.triggerCallout(player, 'PARRY!', 'amber', 0.72);
    }
  }

  private handleBarrelRollParry(
    player: PlayerState,
    valkyrie: ValkyrieRig,
    mission: MissionState,
    missilesOnly: boolean,
  ): boolean {
    const playerForward = this.getForwardVector(player.quaternion, this.tmpForward).clone();
    let deflectedAny = false;
    let reflectedMissile = false;
    let missileIndex = 0;

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];

      if (p.kind === 'enemy_missile' && !p.spoofed) {
        const { dist, tti, closingSpeed } = this.computeMissileTimeToImpact(p, player);
        if (dist <= BARREL_ROLL_PARRY_RANGE || (closingSpeed > 20 && tti <= BARREL_ROLL_PARRY_TTI)) {
          this.convertMissileToCounterParry(p, missileIndex, player, valkyrie);
          missileIndex += 1;
          reflectedMissile = true;
          deflectedAny = true;
        }
        continue;
      }

      if (missilesOnly) continue;

      if (p.kind === 'enemy_torpedo') {
        const { dist, closingSpeed, projClosing, tti, missDist } =
          this.computeProjectileInterceptMetrics(p, player);
        const withinParry =
          dist <= BARREL_ROLL_LASER_RANGE ||
          ((closingSpeed > 20 || projClosing > 20) &&
            missDist <= 48 &&
            (dist <= BARREL_ROLL_PARRY_RANGE || tti <= BARREL_ROLL_PARRY_TTI));
        if (withinParry) {
          this.convertShotToGoldenCounter(p, player, playerForward);
          deflectedAny = true;
        }
      } else if (p.kind === 'enemy_laser') {
        const { dist, projClosing } = this.computeProjectileInterceptMetrics(p, player);
        if (dist <= BARREL_ROLL_LASER_RANGE && (projClosing > 0 || dist <= 22)) {
          this.convertShotToGoldenCounter(p, player, playerForward);
          deflectedAny = true;
        }
      }
    }

    if (deflectedAny) {
      this.grantDeflectFlowPayoff(player, valkyrie, mission, reflectedMissile);
    }
    return deflectedAny;
  }

  private tryBreakChasingMissiles(
    player: PlayerState,
    valkyrie: ValkyrieRig,
  ): void {
    const chasingMissiles: Projectile[] = [];
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (p.kind !== 'enemy_missile' || p.spoofed) continue;
      if (p.position.distanceTo(player.position) <= MISSILE_SPOOF_BREAK_RANGE) {
        chasingMissiles.push(p);
      }
    }
    if (chasingMissiles.length === 0) return;

    // Pop 5 crisp magnesium flares & spoof chasing missile cleanly past wingtip (zero nag text!)
    this.spawnMagnesiumFlares(
      player,
      valkyrie,
      [
        [-34, 8, 34],
        [34, 8, 34],
        [-50, -10, 26],
        [50, -10, 26],
        [0, -22, 20],
      ],
      1.6,
    );

    const shipQuat = valkyrie.group.quaternion;
    const right = this.tmpRight.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    const up = this.tmpUp.set(0, 1, 0).applyQuaternion(shipQuat).normalize();
    const fwd = this.tmpForward.set(0, 0, -1).applyQuaternion(shipQuat).normalize();
    const breakSide =
      player.activeManeuver === 'roll_left'
        ? 1
        : player.activeManeuver === 'roll_right'
          ? -1
          : Math.random() < 0.5
            ? 1
            : -1;

    for (let i = 0; i < chasingMissiles.length; i++) {
      const p = chasingMissiles[i];
      const sideSign = i % 2 === 0 ? breakSide : -breakSide;

      p.position
        .copy(player.position)
        .addScaledVector(right, sideSign * (8.5 + i * 2.2))
        .addScaledVector(up, 1.4 + (i % 2) * 1.0)
        .addScaledVector(fwd, -12.0 - i * 2.5);

      const flybyDir = this.tmpVecB
        .copy(fwd)
        .addScaledVector(right, sideSign * 0.16)
        .addScaledVector(up, 0.05)
        .normalize();
      const flybySpeed = player.speed + 195;

      p.spoofed = true;
      p.spoofStunTimer = 0;
      p.flybyPlayed = true;
      p.lifetime = p.age + 0.48 + i * 0.06;
      p.velocity.copy(flybyDir).multiplyScalar(flybySpeed);
      p.mesh.position.copy(p.position);
      p.mesh.quaternion.setFromUnitVectors(this.unitY, flybyDir);

      const tailPos = this.tmpVecC.copy(p.position).addScaledVector(flybyDir, -2.8);
      if (p.ribbon) {
        this.resetMissileRibbon(p.ribbon, tailPos, false);
      }
      this.vfx.spawnImpactSparks(
        player.position.clone().addScaledVector(right, sideSign * 7.5).addScaledVector(fwd, 2.5),
        0xff9442,
        12,
      );
      this.announcedThreatIds.delete(p.id);
    }

    this.audio.playFlarePop();
    this.audio.playMissileFlyby();
    this.onHaptic?.('evade');
    this.onCameraShake(0.20);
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
    // Overcharge decay (earned via Active Thermal Vent OR Perfect Missile Parry)
    if (player.overchargeTimer > 0) {
      player.overchargeTimer = Math.max(0, player.overchargeTimer - realDt);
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
      if (!e.alive || e.dying) continue;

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
        const exposedMult = bestEnemy.shield <= 0 ? 1.4 : 1.0;
        player.lockProgress = Math.min(1, player.lockProgress + (dt * exposedMult) / 0.95);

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

        // Prune dead or dying enemies from active paint list
        for (let i = player.paintedTargetIds.length - 1; i >= 0; i--) {
          const target = this.findEnemyById(player.paintedTargetIds[i]);
          if (!target || !target.alive || target.dying) {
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
            if (player.gridTimeActive) {
              this.paintTimer = 0.16;
            } else if (picked.maxShield <= 0) {
              this.paintTimer = 0.26;
            } else {
              this.paintTimer = picked.shield <= 0 ? 0.32 : 0.46;
            }
          } else {
            this.paintTimer = 0.06;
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
        player.missileCooldown = 2.2 + (launchCount - 1) * 0.25;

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
              delay: i * 0.1,
              targetId,
              splayIndex: i,
              totalCount: launchCount,
            });
          }
        }

        if (launchCount >= 2) {
          this.triggerCallout(player, `FOX 2 // ×${launchCount} SWARM`, 'amber', 1.35);
        } else {
          this.triggerCallout(player, 'FOX 2 // LOCKED', 'amber', 1.05);
        }
        player.paintedTargetIds = [];
      } else if (player.missileAmmo > 0) {
        // Quick-tap: ONLY home if primary reticle already has full lock (lockProgress >= 1); otherwise dumb-fire!
        player.missileAmmo -= 1;
        player.missileCooldown = 2.2;
        let targetId: string | null = null;
        if (player.lockTargetId && player.lockProgress >= 1) {
          const locked = this.findEnemyById(player.lockTargetId);
          if (locked && locked.alive && !locked.dying) {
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
    // 16° Macross sweep cone so painting a 4-ship formation feels crisp & intoxicating
    const cosLimit = Math.cos(THREE.MathUtils.degToRad(16));
    const candidates: Array<{ enemy: EnemyEntity; dot: number; count: number }> = [];

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive || e.dying) continue;
      this.tmpVecA.subVectors(e.position, player.position);
      const dist = this.tmpVecA.length();
      if (dist > 1150 || dist < 4) continue;
      const dot = this.tmpVecA.dot(forward) / dist;
      if (dot < cosLimit) continue;

      let count = 0;
      for (let j = 0; j < player.paintedTargetIds.length; j++) {
        if (player.paintedTargetIds[j] === e.id) count += 1;
      }

      // Smart Halo Hierarchy Cap: unshielded 1-shot Bandits cap at 1 missile lock (never waste 2 missiles on a grunt!),
      // while Shielded Aces can stack up to 3 locks.
      const maxLocksForTarget = e.maxShield > 0 ? 3 : 1;
      if (count >= maxLocksForTarget) continue;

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

      if (overcharged) {
        this.audio.playOverchargeLaser();
      } else {
        this.audio.playLaser();
      }
      this.onHaptic?.('laser');
      this.primaryCooldown = overcharged ? 0.135 : 0.18;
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
        if (!e.alive || e.dying) continue;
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
    const arcRing = group.getObjectByName('limpetArcRing') ?? undefined;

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
        ringA: arcRing,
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
      ringA: arcRing,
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
      if (!e.alive || e.dying) continue;
      const hit =
        e === primaryTarget || this.segmentHitsSphere(start, end, e.position, 11.5);
      if (!hit) continue;

      hitAny = true;
      const prevShield = e.shield;

      // Compute true localized EMP impact point & direction on the side facing the rail-lance
      const radii = e.isAceDuel ? this.aceShieldRadii : this.raiderShieldRadii;
      this.computeLocalizedShieldHit(
        e.position,
        e.quaternion,
        start,
        player.position,
        radii,
        this.tmpHitSurface,
        this.tmpHitNormal,
      );
      const empSurfacePos = this.tmpHitSurface.clone();
      const empHitDir = this.tmpHitNormal.clone();

      // Electrify enemy shield with localized violet-cyan EMP lightning web!
      e.rig.triggerShieldHit(empHitDir, 'emp');
      this.vfx.spawnShieldImpact(empSurfacePos, empHitDir, 0x7a5cff, prevShield > 0, 'emp');

      // Shred 100% of enemy shield immediately!
      if (e.shield > 0) {
        e.shield = 0;
        e.shieldFlash = 1.0;
        e.shieldRegenDelay = 8.0;
        e.shieldBrokenSparkTimer = 3.2;
        e.shieldBrokenArcTimer = 0.05;
        e.shieldStaggerTimer = 0.55;
        e.fireCooldown = Math.max(e.fireCooldown, 0.85);
        e.hitRevealTimer = Math.max(e.hitRevealTimer, 4.0);
        player.hitstopTimer = Math.max(player.hitstopTimer, 0.048);
        this.audio.playEnemyShieldBreak();
        this.vfx.spawnImpactSparks(empSurfacePos, 0x7a5cff, 18);
        this.onHaptic?.('shieldBreak');
      }

      // Deal 22 hull damage (1.6x during Grid-Time handled inside damageEnemy)
      this.damageEnemy(e, 22, 1.0, player, mission, true, empSurfacePos, 'emp');

      if (e.alive && !e.dying) {
        e.stunnedTimer = 2.8;
        e.stunSparkTimer = 0;
        e.aiState = 'stunned';
        e.burstRemaining = 0;
        e.lockOnPlayer = 0;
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
      if (!e.alive || e.dying) continue;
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

    if (aimAssistDeg <= 0.05) return out;

    const maxAssistDist = 620;
    let bestAngleDeg = aimAssistDeg;
    let bestLeadDist = 380;
    let found = false;
    const bestLeadDir = this.tmpVecD;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive || e.dying) continue;

      this.tmpVecA.subVectors(e.position, origin);
      const dist = this.tmpVecA.length();
      if (dist > maxAssistDist || dist < 3) continue;

      // Coarse forward hemisphere pre-filter before computing lead intercept
      if (this.tmpVecA.dot(forward) / dist < 0.72) continue;

      // Measure angular error directly against the enemy's lead intercept pip!
      this.computeInterceptPoint(
        origin,
        e.position,
        e.velocity,
        projectileSpeed,
        this.tmpVecB,
      );
      this.tmpVecC.subVectors(this.tmpVecB, origin);
      const leadDist = this.tmpVecC.length();
      if (leadDist < 1 || leadDist > maxAssistDist + 140) continue;
      this.tmpVecC.multiplyScalar(1 / leadDist);

      const dotLead = THREE.MathUtils.clamp(forward.dot(this.tmpVecC), -1, 1);
      const angleToLeadDeg = THREE.MathUtils.radToDeg(Math.acos(dotLead));
      if (angleToLeadDeg <= bestAngleDeg) {
        bestAngleDeg = angleToLeadDeg;
        bestLeadDist = leadDist;
        bestLeadDir.copy(this.tmpVecC);
        found = true;
      }
    }

    if (!found) return out;

    // Smooth skill-rewarding magnetism: strong 0.88 pull inside tight core, quadratic taper to 0 at cone edge
    const coreDeg = Math.min(1.25, aimAssistDeg * 0.42);
    let pull: number;
    if (bestAngleDeg <= coreDeg) {
      pull = 0.88;
    } else {
      const edgeT = THREE.MathUtils.clamp(
        (bestAngleDeg - coreDeg) / Math.max(0.001, aimAssistDeg - coreDeg),
        0,
        1,
      );
      const inv = 1 - edgeT;
      pull = 0.88 * inv * inv;
    }

    const blendedDir = this.tmpVecA.copy(forward).lerp(bestLeadDir, pull).normalize();
    return out.copy(origin).addScaledVector(blendedDir, bestLeadDist);
  }

  private pickVariantIndex(length: number, lastIdx: number): number {
    if (length <= 1) return 0;
    let idx = Math.floor(Math.random() * length);
    if (idx === lastIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (length - 1))) % length;
    }
    return idx;
  }

  private spawnPlayerLaser(
    origin: THREE.Vector3,
    aimPoint: THREE.Vector3,
    overcharged: boolean,
  ): void {
    const dir = this.tmpVecB.subVectors(aimPoint, origin).normalize();

    // Subtle realistic twin-cannon dispersion (±0.38° normal, ±0.22° overcharged)
    const maxSpreadRad = THREE.MathUtils.degToRad(overcharged ? 0.22 : 0.38);
    const spreadR = Math.sqrt(Math.random()) * maxSpreadRad;
    const spreadAng = Math.random() * Math.PI * 2;
    const refAxis = Math.abs(dir.y) > 0.92 ? this.unitX : this.worldUp;
    this.orientX.crossVectors(dir, refAxis).normalize();
    this.orientZ.crossVectors(dir, this.orientX).normalize();
    const spreadMag = Math.tan(spreadR);
    dir
      .addScaledVector(this.orientX, Math.cos(spreadAng) * spreadMag)
      .addScaledVector(this.orientZ, Math.sin(spreadAng) * spreadMag)
      .normalize();

    const group = new THREE.Group();

    const lenScale = 0.9 + Math.random() * 0.24; // 0.90x - 1.14x unique per-shot length
    const radScale = 0.92 + Math.random() * 0.18; // 0.92x - 1.10x unique per-shot radius
    const baseLength = overcharged ? 33.0 : 28.0;

    let boltMat: THREE.ShaderMaterial;
    let sparkColor: number;
    if (overcharged) {
      this.lastOverchargeBoltIdx = this.pickVariantIndex(
        this.overchargeBoltMats.length,
        this.lastOverchargeBoltIdx,
      );
      boltMat = this.overchargeBoltMats[this.lastOverchargeBoltIdx];
      const overchargeSparkPalette = [0x68f4ff, 0xa87cff, 0xdc64ff];
      sparkColor = overchargeSparkPalette[this.lastOverchargeBoltIdx % overchargeSparkPalette.length];
    } else {
      this.lastPlayerBoltIdx = this.pickVariantIndex(
        this.playerLaserBoltMats.length,
        this.lastPlayerBoltIdx,
      );
      boltMat = this.playerLaserBoltMats[this.lastPlayerBoltIdx];
      const playerSparkPalette = [0x38c2ff, 0x569eff, 0x7a76ff, 0x9c64ff, 0xc254ff, 0x4cb0ff];
      sparkColor = playerSparkPalette[this.lastPlayerBoltIdx % playerSparkPalette.length];
    }

    const bolt = new THREE.Mesh(
      overcharged ? this.overchargeBoltGeo : this.playerBoltGeo,
      boltMat,
    );
    bolt.scale.set(radScale, lenScale, radScale);
    bolt.rotation.y = Math.random() * Math.PI * 2;

    const tipGlare = new THREE.Mesh(
      overcharged ? this.heavyTipGlareGeo : this.boltTipGlareGeo,
      overcharged ? this.overchargeGlareMat : this.playerLaserGlareMat,
    );
    tipGlare.position.set(0, baseLength * 0.46 * lenScale, 0);
    const glareScale = 0.86 + Math.random() * 0.34;
    tipGlare.scale.set(
      glareScale * (0.92 + Math.random() * 0.18),
      glareScale * (0.92 + Math.random() * 0.18),
      glareScale,
    );
    tipGlare.rotation.set(
      (Math.random() - 0.5) * 0.24,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.42,
    );
    group.add(bolt);
    group.add(tipGlare);

    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: overcharged ? 'player_overcharge' : 'player_laser',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(PLAYER_LASER_SPEED),
      age: 0,
      lifetime: 2.0,
      damage: overcharged ? 17 : 11,
      shieldDamageMult: overcharged ? 1.45 : 1.1,
      targetId: null,
      ownerEnemyId: null,
      proxMine: false,
      trailTimer: 0.012 + Math.random() * 0.036,
      pulsePhase: Math.random() * Math.PI * 2,
      boltHalfLength: baseLength * 0.46 * lenScale,
      sparkColor,
    });
  }

  private spawnEnemyLaser(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    damage: number,
    ownerEnemyId: string,
  ): void {
    const group = new THREE.Group();
    const lenScale = 0.9 + Math.random() * 0.24;
    const radScale = 0.92 + Math.random() * 0.18;

    this.lastEnemyBoltIdx = this.pickVariantIndex(
      this.enemyLaserBoltMats.length,
      this.lastEnemyBoltIdx,
    );
    const enemySparkPalette = [0xff8838, 0xff4838, 0xff285a, 0xff5a42];
    const sparkColor = enemySparkPalette[this.lastEnemyBoltIdx % enemySparkPalette.length];

    const bolt = new THREE.Mesh(
      this.enemyBoltGeo,
      this.enemyLaserBoltMats[this.lastEnemyBoltIdx],
    );
    bolt.scale.set(radScale, lenScale, radScale);
    bolt.rotation.y = Math.random() * Math.PI * 2;

    const tipGlare = new THREE.Mesh(this.boltTipGlareGeo, this.enemyLaserGlareMat);
    tipGlare.position.set(0, 22.0 * 0.46 * lenScale, 0);
    const glareScale = 0.85 + Math.random() * 0.32;
    tipGlare.scale.set(
      glareScale * (0.92 + Math.random() * 0.18),
      glareScale * (0.92 + Math.random() * 0.18),
      glareScale,
    );
    tipGlare.rotation.set(
      (Math.random() - 0.5) * 0.24,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.42,
    );
    group.add(bolt);
    group.add(tipGlare);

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
      trailTimer: 0.02 + Math.random() * 0.045,
      pulsePhase: Math.random() * Math.PI * 2,
      boltHalfLength: 22.0 * 0.46 * lenScale,
      sparkColor,
    });
  }

  private spawnEnemyTorpedo(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    ownerEnemyId: string,
  ): void {
    const group = new THREE.Group();
    const core = new THREE.Mesh(this.enemyTorpOrbGeo, this.enemyTorpOrbMat);
    const ringA = new THREE.Mesh(this.enemyTorpRingAGeo, this.enemyTorpRingMat);
    ringA.rotation.set(0.65, 0.2, 0.35);
    const ringB = new THREE.Mesh(this.enemyTorpRingBGeo, this.enemyTorpRingMat);
    ringB.rotation.set(-0.75, 0.45, -0.55);
    const glare = new THREE.Mesh(this.torpGlareGeo, this.enemyTorpGlareMat);
    group.add(core);
    group.add(ringA);
    group.add(ringB);
    group.add(glare);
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
      ringA,
      ringB,
    });
  }

  private spawnEnemyHunterMissile(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    ownerEnemyId: string,
    initialArcTimer = 0,
  ): void {
    // Sculpted PBR dark-stealth & crimson-accented hunter seeker + unique Mach plume variant
    const group = new THREE.Group();

    const body = new THREE.Mesh(this.missileBodyGeo, this.enemyMissileBodyMat);
    const seekerDome = new THREE.Mesh(this.missileDomeGeo, this.missileDarkMetalMat);
    seekerDome.position.set(0, 1.8, 0);
    const seekerOptic = new THREE.Mesh(this.missileOpticGeo, this.enemyMissileOpticMat);
    seekerOptic.position.set(0, 3.16, 0);

    const warheadBand = new THREE.Mesh(this.missileBandGeo, this.enemyMissileBandMat);
    warheadBand.position.set(0, 1.15, 0);
    const telemetryBand = new THREE.Mesh(this.missileStripeGeo, this.enemyMissileBandMat);
    telemetryBand.position.set(0, -0.35, 0);

    const nozzle = new THREE.Mesh(this.missileNozzleGeo, this.missileDarkMetalMat);
    nozzle.position.set(0, -1.78, 0);
    const nozzleThroat = new THREE.Mesh(
      this.missileNozzleThroatGeo,
      this.enemyMissileNozzleThroatMat,
    );
    nozzleThroat.rotation.x = Math.PI * 0.5;
    nozzleThroat.position.set(0, -2.02, 0);

    group.add(body);
    group.add(seekerDome);
    group.add(seekerOptic);
    group.add(warheadBand);
    group.add(telemetryBand);
    group.add(nozzle);
    group.add(nozzleThroat);

    for (let f = 0; f < 4; f++) {
      const fin = new THREE.Mesh(this.missileTailFinGeo, this.missileDarkMetalMat);
      fin.position.set(0, -1.12, 0);
      fin.rotation.y = (f * Math.PI) * 0.5;
      group.add(fin);

      const canard = new THREE.Mesh(this.missileCanardGeo, this.enemyMissileBandMat);
      canard.position.set(0, 1.56, 0);
      canard.rotation.y = (f * Math.PI) * 0.5 + Math.PI * 0.25;
      group.add(canard);
    }

    // Molten crimson-orange HDR Mach rocket plume (unique pre-compiled variant) & star flare
    this.lastEnemyPlumeIdx = this.pickVariantIndex(
      this.enemyMissilePlumeMats.length,
      this.lastEnemyPlumeIdx,
    );
    const flareGroup = new THREE.Group();
    flareGroup.position.set(0, -2.32, 0);
    const machPlume = new THREE.Mesh(
      this.missilePlumeGeo,
      this.enemyMissilePlumeMats[this.lastEnemyPlumeIdx],
    );
    machPlume.rotation.y = Math.random() * Math.PI * 2;
    const starFlare = new THREE.Mesh(
      this.missileStarFlareGeo,
      this.enemyMissileStarFlareMat,
    );
    starFlare.position.set(0, -0.18, 0);
    starFlare.rotation.y = Math.random() * Math.PI * 2;
    flareGroup.add(machPlume);
    flareGroup.add(starFlare);
    group.add(flareGroup);

    // Slightly larger scale (1.18x) so the screaming hunter missile reads terrifyingly clear in the sky!
    group.scale.setScalar(1.18);
    group.position.copy(origin);
    group.quaternion.setFromUnitVectors(this.unitY, dir);
    this.combatRoot.add(group);

    // Thick curling sunlit white Behind Enemy Lines smoke contrail ribbon (lingers 2.6s!)
    const ribbon = this.acquireMissileRibbon(
      origin,
      1.42 * (0.94 + Math.random() * 0.14),
      2.6,
      true,
    );

    this.vfx.spawnImpactSparks(origin, 0xff4228, 12);
    this.vfx.spawnMissileTrail(origin, 0xfff0e6);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'enemy_missile',
      mesh: group,
      position: origin.clone(),
      velocity: dir.clone().multiplyScalar(ENEMY_MISSILE_SPEED),
      age: 0,
      lifetime: 8.8,
      damage: 38,
      shieldDamageMult: 1.0,
      targetId: null,
      ownerEnemyId,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: Math.random() * Math.PI * 2,
      flareGroup,
      ribbon,
      spoofed: false,
      spoofStunTimer: initialArcTimer,
      loopBackCount: 0,
      flybyPlayed: false,
      parryCuePlayed: false,
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleFreq: 5.5 + Math.random() * 3.7,
      wobbleAmp: 0.08 + Math.random() * 0.1,
      wobbleRollDir: Math.random() < 0.5 ? -1 : 1,
      nozzleJitterPhase: Math.random() * Math.PI * 2,
    });
  }

  private spawnCruiserFlak(origin: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    const lenScale = 0.9 + Math.random() * 0.24;
    const radScale = 0.92 + Math.random() * 0.18;

    this.lastFlakBoltIdx = this.pickVariantIndex(
      this.flakBoltMats.length,
      this.lastFlakBoltIdx,
    );
    const flakSparkPalette = [0x46ffd2, 0x2cffaa, 0x70ffe8];
    const sparkColor = flakSparkPalette[this.lastFlakBoltIdx % flakSparkPalette.length];

    const bolt = new THREE.Mesh(
      this.flakBoltGeo,
      this.flakBoltMats[this.lastFlakBoltIdx],
    );
    bolt.scale.set(radScale, lenScale, radScale);
    bolt.rotation.y = Math.random() * Math.PI * 2;

    const tipGlare = new THREE.Mesh(this.boltTipGlareGeo, this.flakGlareMat);
    tipGlare.position.set(0, 20.0 * 0.46 * lenScale, 0);
    const glareScale = 0.85 * (0.86 + Math.random() * 0.3);
    tipGlare.scale.setScalar(glareScale);
    tipGlare.rotation.set(
      (Math.random() - 0.5) * 0.24,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.4,
    );
    group.add(bolt);
    group.add(tipGlare);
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
      trailTimer: 0.025 + Math.random() * 0.05,
      pulsePhase: Math.random() * Math.PI * 2,
      boltHalfLength: 20.0 * 0.46 * lenScale,
      sparkColor,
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
    // Sculpted PBR weathered metallic seeker ordnance + unique HDR Mach shock-diamond plume variant
    const group = new THREE.Group();

    const body = new THREE.Mesh(this.missileBodyGeo, this.missileBodyMat);
    const seekerDome = new THREE.Mesh(this.missileDomeGeo, this.missileDarkMetalMat);
    seekerDome.position.set(0, 1.8, 0);
    const seekerOptic = new THREE.Mesh(this.missileOpticGeo, this.missileOpticMat);
    seekerOptic.position.set(0, 3.16, 0);

    const warheadBand = new THREE.Mesh(this.missileBandGeo, this.missileBandMat);
    warheadBand.position.set(0, 1.15, 0);
    const telemetryBand = new THREE.Mesh(this.missileStripeGeo, this.missileDarkMetalMat);
    telemetryBand.position.set(0, -0.35, 0);

    const nozzle = new THREE.Mesh(this.missileNozzleGeo, this.missileDarkMetalMat);
    nozzle.position.set(0, -1.78, 0);
    const nozzleThroat = new THREE.Mesh(
      this.missileNozzleThroatGeo,
      this.missileNozzleThroatMat,
    );
    nozzleThroat.rotation.x = Math.PI * 0.5;
    nozzleThroat.position.set(0, -2.02, 0);

    group.add(body);
    group.add(seekerDome);
    group.add(seekerOptic);
    group.add(warheadBand);
    group.add(telemetryBand);
    group.add(nozzle);
    group.add(nozzleThroat);

    // 4 swept cruciform tail fins + 4 small forward guidance canards
    for (let f = 0; f < 4; f++) {
      const fin = new THREE.Mesh(this.missileTailFinGeo, this.missileDarkMetalMat);
      fin.position.set(0, -1.12, 0);
      fin.rotation.y = (f * Math.PI) * 0.5;
      group.add(fin);

      const canard = new THREE.Mesh(this.missileCanardGeo, this.missileDarkMetalMat);
      canard.position.set(0, 1.56, 0);
      canard.rotation.y = (f * Math.PI) * 0.5 + Math.PI * 0.25;
      group.add(canard);
    }

    // HDR GLSL Mach Shock-Diamond Exhaust Cone (4 pre-compiled variants) + Blazing Golden-White Flare Star
    this.lastMissilePlumeIdx = this.pickVariantIndex(
      this.missilePlumeMats.length,
      this.lastMissilePlumeIdx,
    );
    const flareGroup = new THREE.Group();
    flareGroup.position.set(0, -2.32, 0);
    const machPlume = new THREE.Mesh(
      this.missilePlumeGeo,
      this.missilePlumeMats[this.lastMissilePlumeIdx],
    );
    machPlume.rotation.y = Math.random() * Math.PI * 2;
    const starFlare = new THREE.Mesh(this.missileStarFlareGeo, this.missileStarFlareMat);
    starFlare.position.set(0, -0.18, 0);
    starFlare.rotation.y = Math.random() * Math.PI * 2;
    flareGroup.add(machPlume);
    flareGroup.add(starFlare);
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

    // Persistent 3D crossed-ribbon turbulent smoke & molten exhaust contrail!
    const ribbon = this.acquireMissileRibbon(origin, 0.92 + Math.random() * 0.18);

    this.entityCounter += 1;
    this.projectiles.push({
      id: `proj-${this.entityCounter}`,
      kind: 'missile',
      mesh: group,
      position: origin.clone(),
      velocity: initVel,
      age: 0,
      lifetime: 6.2,
      damage: 62,
      shieldDamageMult: 1.0,
      targetId,
      ownerEnemyId: null,
      proxMine: false,
      trailTimer: 0,
      pulsePhase: splayIndex * 1.37 + Math.random() * 2.0,
      stage2Ignited: false,
      flareGroup,
      ribbon,
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleFreq: 5.5 + Math.random() * 3.7,
      wobbleAmp: 0.08 + Math.random() * 0.1,
      wobbleRollDir: Math.random() < 0.5 ? -1 : 1,
      nozzleJitterPhase: Math.random() * Math.PI * 2,
    });
  }

  private allocatePooledRibbon(): MissileRibbon {
    const vertCount = RIBBON_SEGMENTS * 4;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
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
    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const uvAttr = new THREE.BufferAttribute(uvs, 2);
    uvAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', posAttr);
    geometry.setAttribute('uv', uvAttr);
    geometry.setIndex(indices);

    const material = createMissileRibbonMaterial(this.sharedTimeUniform, 0, false);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.combatRoot.add(mesh);

    const points: THREE.Vector3[] = [];
    for (let i = 0; i < RIBBON_SEGMENTS; i++) {
      points.push(new THREE.Vector3());
    }

    return {
      mesh,
      geometry,
      material,
      positions,
      uvs,
      points,
      activeCount: 0,
      inUse: false,
      sampleTimer: 0,
      fading: false,
      fadeAge: 0,
      fadeDuration: 1.45,
      baseOpacity: 0.96,
      widthScale: 1.0,
    };
  }

  private acquireMissileRibbon(
    origin: THREE.Vector3,
    widthScale = 1.0,
    fadeDuration = 1.45,
    crimsonExhaust = false,
  ): MissileRibbon | undefined {
    let ribbon: MissileRibbon | undefined;
    for (let i = 0; i < this.missileRibbonPool.length; i++) {
      if (!this.missileRibbonPool[i].inUse) {
        ribbon = this.missileRibbonPool[i];
        break;
      }
    }

    // If pool is saturated, reclaim the oldest fading lingering ribbon (zero runtime allocations!)
    if (!ribbon && this.lingeringRibbons.length > 0) {
      let oldestIdx = 0;
      let highestProgress = -1;
      for (let i = 0; i < this.lingeringRibbons.length; i++) {
        const candidate = this.lingeringRibbons[i];
        const progress = candidate.fadeAge / Math.max(0.01, candidate.fadeDuration);
        if (progress > highestProgress) {
          highestProgress = progress;
          oldestIdx = i;
        }
      }
      ribbon = this.lingeringRibbons[oldestIdx];
      this.lingeringRibbons.splice(oldestIdx, 1);
    }

    if (!ribbon) {
      return undefined;
    }

    const u = ribbon.material.uniforms;
    u.uOpacity.value = 0.96;
    u.uFadeProgress.value = 0.0;
    u.uSeed.value = Math.random() * 100.0;
    if (crimsonExhaust) {
      (u.uExhaustOuter.value as THREE.Vector3).set(2.85, 0.32, 0.16);
      (u.uExhaustInner.value as THREE.Vector3).set(3.65, 1.55, 0.55);
      (u.uSmokeShadow.value as THREE.Vector3).set(0.62, 0.65, 0.72);
      (u.uSmokeSunlit.value as THREE.Vector3).set(1.04, 1.02, 1.0);
    } else {
      (u.uExhaustOuter.value as THREE.Vector3).set(2.35, 0.92, 0.18);
      (u.uExhaustInner.value as THREE.Vector3).set(3.35, 2.45, 1.15);
      (u.uSmokeShadow.value as THREE.Vector3).set(0.4, 0.43, 0.5);
      (u.uSmokeSunlit.value as THREE.Vector3).set(0.97, 0.94, 0.89);
    }

    ribbon.inUse = true;
    ribbon.fading = false;
    ribbon.fadeAge = 0;
    ribbon.fadeDuration = fadeDuration;
    ribbon.baseOpacity = 0.96;
    ribbon.widthScale = widthScale;
    ribbon.sampleTimer = 0;
    ribbon.activeCount = 2;
    ribbon.points[0].copy(origin);
    ribbon.points[1].copy(origin);
    ribbon.mesh.visible = true;

    this.rebuildRibbonGeometry(ribbon, 1.0);
    return ribbon;
  }

  private resetMissileRibbon(
    ribbon: MissileRibbon,
    origin: THREE.Vector3,
    goldenCounter = false,
  ): void {
    ribbon.sampleTimer = 0;
    ribbon.activeCount = 2;
    ribbon.points[0].copy(origin);
    ribbon.points[1].copy(origin);
    ribbon.fading = false;
    ribbon.fadeAge = 0;
    ribbon.mesh.visible = true;
    const u = ribbon.material.uniforms;
    u.uOpacity.value = 0.98;
    u.uFadeProgress.value = 0.0;
    if (goldenCounter) {
      (u.uExhaustOuter.value as THREE.Vector3).set(3.4, 2.25, 0.35);
      (u.uExhaustInner.value as THREE.Vector3).set(4.0, 3.7, 2.1);
      (u.uSmokeShadow.value as THREE.Vector3).set(0.32, 0.56, 0.72);
      (u.uSmokeSunlit.value as THREE.Vector3).set(1.06, 0.96, 0.68);
      ribbon.widthScale = 1.28;
    }
    this.rebuildRibbonGeometry(ribbon, 1.0);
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
      const nextCount = Math.min(ribbon.activeCount + 1, RIBBON_SEGMENTS);
      for (let k = nextCount - 1; k > 1; k--) {
        ribbon.points[k].copy(ribbon.points[k - 1]);
      }
      ribbon.points[1].copy(headPos);
      ribbon.activeCount = nextCount;
    }
    this.rebuildRibbonGeometry(ribbon, 1.0);
  }

  private rebuildRibbonGeometry(ribbon: MissileRibbon, widthMult: number): void {
    const pts = ribbon.points;
    const activeCount = ribbon.activeCount;
    if (activeCount < 2) return;

    const pos = ribbon.positions;
    const uvs = ribbon.uvs;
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

      // Width: tight molten exhaust at nozzle -> billows outward into curling sunlit smoke -> graceful taper
      let halfWidth = 0;
      if (s < activeCount) {
        const billowSwell = Math.sin(Math.min(1, t * 1.45) * Math.PI) * 0.72;
        const baseWidth = 1.08 * (1 - t * 0.62) + billowSwell * (1 - t * 0.35);
        halfWidth = Math.max(0.16, baseWidth) * widthMult * ribbon.widthScale;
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

      const uvA0 = vA0 * 2;
      const uvA1 = (vA0 + 1) * 2;
      uvs[uvA0] = t;
      uvs[uvA0 + 1] = 0;
      uvs[uvA1] = t;
      uvs[uvA1 + 1] = 1;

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

      const uvB0 = vB0 * 2;
      const uvB1 = (vB0 + 1) * 2;
      uvs[uvB0] = t;
      uvs[uvB0 + 1] = 0;
      uvs[uvB1] = t;
      uvs[uvB1 + 1] = 1;
    }

    const posAttr = ribbon.geometry.getAttribute('position') as THREE.BufferAttribute;
    const uvAttr = ribbon.geometry.getAttribute('uv') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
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
        this.releaseMissileRibbon(r);
        this.lingeringRibbons.splice(i, 1);
        continue;
      }
      // Smoke softly blooms wider & cools from molten exhaust into dissipating smoke over 1.45s
      this.rebuildRibbonGeometry(r, 1 + t * 0.65);
      r.material.uniforms.uOpacity.value = r.baseOpacity * Math.pow(1 - t, 1.4);
      r.material.uniforms.uFadeProgress.value = t;
    }
  }

  private releaseMissileRibbon(ribbon: MissileRibbon): void {
    ribbon.inUse = false;
    ribbon.fading = false;
    ribbon.fadeAge = 0;
    ribbon.activeCount = 0;
    ribbon.mesh.visible = false;
    ribbon.material.uniforms.uOpacity.value = 0;
  }

  private spawnBomb(
    origin: THREE.Vector3,
    aimPoint: THREE.Vector3,
    playerVelocity: THREE.Vector3,
  ): void {
    const group = new THREE.Group();

    // Roaring HDR golden-orange thermonuclear core inside heavy armored metallic casing
    const core = new THREE.Mesh(this.bombCoreGeo, this.bombCoreMat);
    const belt = new THREE.Mesh(this.bombBeltGeo, this.ordnanceArmorMat);
    const topCap = new THREE.Mesh(this.bombCapGeo, this.ordnanceArmorMat);
    topCap.position.set(0, 1.48, 0);
    const botCap = new THREE.Mesh(this.bombCapGeo, this.ordnanceArmorMat);
    botCap.position.set(0, -1.48, 0);
    botCap.rotation.x = Math.PI;

    group.add(core);
    group.add(belt);
    group.add(topCap);
    group.add(botCap);

    for (let r = 0; r < 4; r++) {
      const ang = (r * Math.PI) * 0.5;
      const rib = new THREE.Mesh(this.bombRibGeo, this.ordnanceArmorMat);
      rib.position.set(Math.cos(ang) * 1.56, 0, Math.sin(ang) * 1.56);
      rib.rotation.y = -ang;
      group.add(rib);
    }

    // Dual counter-rotating cyan magnetic containment rings
    const ringA = new THREE.Mesh(this.bombRingAGeo, this.bombRingMat);
    ringA.rotation.set(0.55, 0.25, 0);
    const ringB = new THREE.Mesh(this.bombRingBGeo, this.bombRingMat);
    ringB.rotation.set(-0.85, 0.5, 0.7);
    group.add(ringA);
    group.add(ringB);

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
      ringA,
      ringB,
    });
  }

  private createLimpetMesh(): THREE.Group {
    const group = new THREE.Group();

    // Pulsing HDR electric-cyan/amber plasma core inside dark-titanium magnetic clamp housing
    const core = new THREE.Mesh(this.limpetCoreGeo, this.limpetCoreMat);
    const collar = new THREE.Mesh(this.limpetCollarGeo, this.ordnanceArmorMat);
    group.add(core);
    group.add(collar);

    for (let p = 0; p < 4; p++) {
      const ang = (p * Math.PI) * 0.5 + Math.PI * 0.25;
      const prong = new THREE.Mesh(this.limpetProngGeo, this.ordnanceArmorMat);
      prong.position.set(Math.cos(ang) * 1.08, -0.18, Math.sin(ang) * 1.08);
      prong.rotation.y = -ang;
      prong.rotation.z = 0.38;
      group.add(prong);
    }

    const ring = new THREE.Mesh(this.limpetRingGeo, this.limpetRingMat);
    ring.name = 'limpetArcRing';
    ring.rotation.set(0.65, 0.3, 0);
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

    // Spawn on a high-speed Top Gun flanking oblique cross-pass (offset & elevated, NOT sitting in crosshair!)
    const playerForward = this.getForwardVector(playerQuat, this.tmpForward).clone();
    const playerRight = new THREE.Vector3()
      .crossVectors(playerForward, this.worldUp)
      .normalize();
    if (playerRight.lengthSq() < 0.01) playerRight.set(1, 0, 0);
    const flankSide = mission.waveNumber % 2 === 0 ? -1 : 1;

    const spawnPos = playerPos
      .clone()
      .addScaledVector(playerForward, 440)
      .addScaledVector(playerRight, flankSide * 165)
      .addScaledVector(this.worldUp, 78);
    if (isPlanetary) {
      spawnPos.y = THREE.MathUtils.clamp(spawnPos.y, 118, 295);
    }

    // Slash obliquely across the player's opposite bow into a high-energy Top Gun merge!
    const crossAimPoint = playerPos
      .clone()
      .addScaledVector(playerForward, 95)
      .addScaledVector(playerRight, -flankSide * 115)
      .addScaledVector(this.worldUp, 18);
    const launchDir = crossAimPoint.sub(spawnPos).normalize();
    const speed = 92;

    const rig = createRaider(this.envMap);
    rig.group.scale.setScalar(1.28);
    rig.group.position.copy(spawnPos);
    this.combatRoot.add(rig.group);

    const quat = new THREE.Quaternion();
    this.orientShipQuaternion(launchDir, this.worldUp, quat);
    rig.group.quaternion.copy(quat);

    const roundScale = Math.max(0, mission.waveNumber - 1);
    const aceMaxHp = 195 + roundScale * 25;
    const aceMaxShield = 125 + roundScale * 20;

    const ace: EnemyEntity = {
      id,
      name,
      rig,
      position: spawnPos,
      velocity: launchDir.multiplyScalar(speed),
      quaternion: quat,
      speed,
      hp: aceMaxHp,
      maxHp: aceMaxHp,
      shield: aceMaxShield,
      maxShield: aceMaxShield,
      shieldRegenDelay: 0,
      shieldFlash: 0,
      shieldBrokenSparkTimer: 0,
      shieldBrokenArcTimer: 0,
      shieldStaggerTimer: 0,
      alive: true,
      isAceDuel: true,
      halfHullAnnounced: false,
      aiState: 'dogfight',
      stateTimer: 4.2,
      stunnedTimer: 0,
      stunSparkTimer: 0,
      fireCooldown: 1.2,
      torpedoCooldown: 2.0,
      flareCooldown: 1.5,
      burstRemaining: 0,
      burstTimer: 0,
      orbitAngle: 0,
      orbitDir: flankSide,
      altitudeOffset: 34,
      evadeDir: new THREE.Vector3(-flankSide, 0.42, 0).normalize(),
      limpetAttached: false,
      limpetTimer: 0,
      limpetBeepTimer: 0,
      limpetMesh: null,
      paintCount: 0,
      hitRevealTimer: 0,
      damageSmokeTimer: 0,
      lockOnPlayer: 0,
      hunterMissileCooldown: 2.3,
      dying: false,
      deathSpiralTimer: 0,
      deathSpinVel: new THREE.Vector3(),
      deathSmokeTimer: 0,
      killedByPlayer: false,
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
    includeAceLeader = false,
  ): void {
    const cruiserPos = mission.cruiserPosition;
    const isPlanetary = mission.arena === 'planetary';

    // Spawn Bandits in a dramatic forward V-echelon formation ahead of the player so you can
    // sweep Hold-MSL across the entire wing for Macross multi-lock kills!
    const playerForward = this.getForwardVector(this.lastPlayerQuat, this.tmpForward).clone();
    const playerRight = new THREE.Vector3()
      .crossVectors(playerForward, this.worldUp)
      .normalize();
    if (playerRight.lengthSq() < 0.01) playerRight.set(1, 0, 0);

    const formOrigin = this.lastPlayerPos
      .clone()
      .addScaledVector(playerForward, isWaveOne ? 410 : 460)
      .addScaledVector(this.worldUp, isPlanetary ? 45 : 32);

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

      // Tight, photogenic V-echelon spacing (~52u lateral, ~26u stepped back)
      const centeredIdx = i - (count - 1) * 0.5;
      const latOffset = centeredIdx * 54 + (Math.random() - 0.5) * 14;
      const depthOffset = Math.abs(centeredIdx) * 34 + (Math.random() - 0.5) * 16;
      const vertOffset = (i % 2 === 0 ? 1 : -1) * 16 + (Math.random() - 0.5) * 12;

      const pos = formOrigin
        .clone()
        .addScaledVector(playerRight, latOffset)
        .addScaledVector(playerForward, depthOffset)
        .addScaledVector(this.worldUp, vertOffset);

      if (isPlanetary) {
        pos.y = THREE.MathUtils.clamp(pos.y, 82, 295);
      }

      // Swoop dynamically toward the carrier/player flank on a crisp oblique intercept
      const toCruiser = new THREE.Vector3().subVectors(cruiserPos, pos).normalize();
      const cross = playerRight.clone().multiplyScalar(centeredIdx >= 0 ? -0.35 : 0.35);
      const dir = toCruiser.multiplyScalar(0.75).add(cross).normalize();
      const speed = 62 + Math.random() * 10;

      const rig = createRaider(this.envMap);
      rig.group.position.copy(pos);
      this.combatRoot.add(rig.group);

      const quat = new THREE.Quaternion();
      this.orientShipQuaternion(dir, this.worldUp, quat);
      rig.group.quaternion.copy(quat);

      // HALO ENEMY HIERARCHY: Squadron Bandits are UNSHIELDED glass-cannon fighters (58 HP, 0 shield)!
      // 1 locked missile (62 dmg) or 3 clean twin-laser bursts = instant fiery kill!
      const angle = Math.atan2(pos.z - cruiserPos.z, pos.x - cruiserPos.x);
      this.enemies.push({
        id,
        name,
        rig,
        position: pos,
        velocity: dir.multiplyScalar(speed),
        quaternion: quat,
        speed,
        hp: 58,
        maxHp: 58,
        shield: 0,
        maxShield: 0,
        shieldRegenDelay: 0,
        shieldFlash: 0,
        shieldBrokenSparkTimer: 0,
        shieldBrokenArcTimer: 0,
        shieldStaggerTimer: 0,
        alive: true,
        isAceDuel: false,
        halfHullAnnounced: false,
        aiState: i % 2 === 0 ? 'dogfight' : 'strafe_cruiser',
        stateTimer: 4.0 + Math.random() * 3.5,
        stunnedTimer: 0,
        stunSparkTimer: 0,
        fireCooldown: 1.4 + Math.random() * 1.4,
        torpedoCooldown: 2.2 + Math.random() * 2.0,
        flareCooldown: 9.0,
        burstRemaining: 0,
        burstTimer: 0,
        orbitAngle: angle,
        orbitDir: i % 2 === 0 ? 1 : -1,
        altitudeOffset: isPlanetary ? THREE.MathUtils.clamp(vertOffset, -80, 45) : vertOffset,
        evadeDir: new THREE.Vector3(1, 0.3, 0).normalize(),
        limpetAttached: false,
        limpetTimer: 0,
        limpetBeepTimer: 0,
        limpetMesh: null,
        paintCount: 0,
        hitRevealTimer: 0,
        damageSmokeTimer: 0,
        lockOnPlayer: 0,
        hunterMissileCooldown: 14.0 + Math.random() * 6.0,
        dying: false,
        deathSpiralTimer: 0,
        deathSpinVel: new THREE.Vector3(),
        deathSmokeTimer: 0,
        killedByPlayer: false,
      });
    }

    // Wave 2+ Halo "Elite" Squadron Leader: 1 larger Shielded Ace leading the unshielded Bandits!
    if (includeAceLeader) {
      this.entityCounter += 1;
      const leaderId = `ace-ldr-${this.entityCounter}`;
      const leaderName =
        DUEL_ACE_NAMES[(mission.waveNumber - 2) % DUEL_ACE_NAMES.length];
      const leaderPos = formOrigin
        .clone()
        .addScaledVector(playerForward, 65)
        .addScaledVector(this.worldUp, 44);
      if (isPlanetary) {
        leaderPos.y = THREE.MathUtils.clamp(leaderPos.y, 115, 295);
      }
      const leaderDir = new THREE.Vector3()
        .subVectors(this.lastPlayerPos, leaderPos)
        .addScaledVector(playerRight, (mission.waveNumber % 2 === 0 ? 1 : -1) * 90)
        .normalize();
      const leaderSpeed = 82;

      const leaderRig = createRaider(this.envMap);
      leaderRig.group.scale.setScalar(1.22);
      leaderRig.group.position.copy(leaderPos);
      this.combatRoot.add(leaderRig.group);

      const leaderQuat = new THREE.Quaternion();
      this.orientShipQuaternion(leaderDir, this.worldUp, leaderQuat);
      leaderRig.group.quaternion.copy(leaderQuat);

      const waveScale = Math.max(0, mission.waveNumber - 2);
      const ldrShield = 125 + waveScale * 20;
      const ldrHp = 185 + waveScale * 25;

      this.enemies.push({
        id: leaderId,
        name: leaderName,
        rig: leaderRig,
        position: leaderPos,
        velocity: leaderDir.multiplyScalar(leaderSpeed),
        quaternion: leaderQuat,
        speed: leaderSpeed,
        hp: ldrHp,
        maxHp: ldrHp,
        shield: ldrShield,
        maxShield: ldrShield,
        shieldRegenDelay: 0,
        shieldFlash: 0,
        shieldBrokenSparkTimer: 0,
        shieldBrokenArcTimer: 0,
        shieldStaggerTimer: 0,
        alive: true,
        isAceDuel: true,
        halfHullAnnounced: false,
        aiState: 'dogfight',
        stateTimer: 4.5,
        stunnedTimer: 0,
        stunSparkTimer: 0,
        fireCooldown: 1.3,
        torpedoCooldown: 2.2,
        flareCooldown: 2.0,
        burstRemaining: 0,
        burstTimer: 0,
        orbitAngle: 0,
        orbitDir: mission.waveNumber % 2 === 0 ? -1 : 1,
        altitudeOffset: 38,
        evadeDir: new THREE.Vector3(1, 0.35, 0).normalize(),
        limpetAttached: false,
        limpetTimer: 0,
        limpetBeepTimer: 0,
        limpetMesh: null,
        paintCount: 0,
        hitRevealTimer: 0,
        damageSmokeTimer: 0,
        lockOnPlayer: 0,
        hunterMissileCooldown: 3.5,
        dying: false,
        deathSpiralTimer: 0,
        deathSpinVel: new THREE.Vector3(),
        deathSmokeTimer: 0,
        killedByPlayer: false,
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
    terrainPushout?: TerrainPushoutFn,
  ): void {
    const safeCruiserRadius = Math.max(95, cruiser.boundingRadius + 46);
    const isPlanetary = mission.arena === 'planetary';
    let maxLockOnPlayer = 0;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      // Flaming Dunkirk corkscrew death spiral before massive volumetric fireball detonation!
      if (e.dying) {
        e.lockOnPlayer = 0;
        e.deathSpiralTimer -= dt;

        // Plunging corkscrew trajectory
        e.velocity.y -= 36 * dt;
        e.velocity.x += Math.sin(time * 9.5 + i * 2.1) * 26 * dt;
        e.velocity.z += Math.cos(time * 9.5 + i * 2.1) * 26 * dt;
        const spiralSpd = e.velocity.length();
        if (spiralSpd > 92) {
          e.velocity.multiplyScalar(92 / spiralSpd);
        }
        e.position.addScaledVector(e.velocity, dt);

        // Violent flaming barrel-roll & nose-down tumble
        this.tmpEuler.set(
          e.deathSpinVel.x * dt,
          e.deathSpinVel.y * dt,
          e.deathSpinVel.z * dt,
        );
        this.tmpQuat.setFromEuler(this.tmpEuler);
        e.quaternion.multiply(this.tmpQuat).normalize();
        e.rig.group.position.copy(e.position);
        e.rig.group.quaternion.copy(e.quaternion);
        e.rig.update(dt, 0.25, 0, time, 0, e.hp / Math.max(1, e.maxHp));

        // Continuous thick dark Dunkirk oil smoke & molten sparks
        e.deathSmokeTimer -= dt;
        if (e.deathSmokeTimer <= 0) {
          this.vfx.spawnHullDamagePlume(e.position, true);
          this.vfx.spawnImpactSparks(e.position, 0xff8c2b, 6);
          e.deathSmokeTimer = 0.045;
        }

        const hitOcean = isPlanetary && e.position.y < 16;
        const hitRock =
          terrainPushout !== undefined &&
          terrainPushout(e.position, 6.0, this.tmpTerrainPush);

        if (e.deathSpiralTimer <= 0 || hitOcean || hitRock) {
          this.killEnemy(e, player, mission);
        }
        continue;
      }

      // Shield flash decay, flare countermeasure cooldown & regenerating shield
      e.shieldFlash = Math.max(0, e.shieldFlash - dt * 3.0);
      if (e.hitRevealTimer > 0) {
        e.hitRevealTimer = Math.max(0, e.hitRevealTimer - dt);
      }
      if (e.shieldStaggerTimer > 0) {
        e.shieldStaggerTimer = Math.max(0, e.shieldStaggerTimer - dt);
      }

      // Vivid Dunkirk 3D hull damage: billowing dark oil smoke (<72%) & blazing fire + sparks (<40%)
      const hullRatio = e.hp / Math.max(1, e.maxHp);
      if (hullRatio < 0.72) {
        e.damageSmokeTimer -= dt;
        if (e.damageSmokeTimer <= 0) {
          const critical = hullRatio < 0.4;
          this.vfx.spawnHullDamagePlume(e.position, critical);
          if (critical && Math.random() < 0.6) {
            this.vfx.spawnImpactSparks(e.position, 0xff8c2b, 5);
          }
          e.damageSmokeTimer = critical ? 0.065 : 0.12;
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

      // Visibly sputter blue-white electrical arcs + dark smoke for 3.2s after shield shatter!
      if (e.shield > 0) {
        e.shieldBrokenSparkTimer = 0;
      } else if (e.shieldBrokenSparkTimer > 0) {
        e.shieldBrokenSparkTimer = Math.max(0, e.shieldBrokenSparkTimer - dt);
        e.shieldBrokenArcTimer -= dt;
        if (e.shieldBrokenArcTimer <= 0) {
          this.vfx.spawnStunSparks(e.position);
          this.vfx.spawnHullDamagePlume(e.position, false);
          e.shieldBrokenArcTimer = 0.22;
        }
      }

      const shieldRatio = e.shield / Math.max(1, e.maxShield);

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
          const arcRing = e.limpetMesh.getObjectByName('limpetArcRing');
          if (arcRing) {
            arcRing.rotation.z += dt * (8 + urgency * 18);
          }
        }

        e.limpetBeepTimer -= dt;
        if (e.limpetBeepTimer <= 0 && e.limpetTimer > 0.08) {
          this.audio.playLimpetTick(urgency);
          this.vfx.spawnImpactSparks(e.position, urgency > 0.65 ? 0xffb84d : 0x38f2ff, 5);
          e.limpetBeepTimer = Math.max(0.11, 0.34 - urgency * 0.22);
        }

        if (e.limpetTimer <= 0) {
          this.detonateAttachedLimpet(e, player, mission);
          if (!e.alive || e.dying) continue;
        }
      }

      // EMP Stunned state: tumbling helplessly with crackling blue arcs!
      if (e.stunnedTimer > 0) {
        e.lockOnPlayer = 0;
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
        this.tmpEuler.set(dt * 1.9, dt * 1.35, dt * 3.1);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        e.quaternion.multiply(this.tmpQuat).normalize();
        e.rig.group.position.copy(e.position);
        e.rig.group.quaternion.copy(e.quaternion);
        e.rig.update(dt, 0.1, e.shieldFlash, time, shieldRatio, hullRatio);

        e.stunSparkTimer -= dt;
        if (e.stunSparkTimer <= 0) {
          this.vfx.spawnStunSparks(e.position);
          const ang = time * 11.3 + i * 2.1;
          this.tmpHitNormal.set(Math.cos(ang), Math.sin(ang * 0.7) * 0.6, Math.sin(ang)).normalize();
          e.rig.triggerShieldHit(this.tmpHitNormal, 'emp');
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
          // 100% Player-Focused Top Gun Ace AI: screaming merges, vertical sun-climbs & high-energy breaks
          if (e.aiState === 'evade') {
            e.aiState = 'dogfight';
            e.stateTimer = 4.6 + Math.random() * 2.4;
          } else {
            if (distToPlayer < 210 && Math.random() < 0.45) {
              this.enterEvadeState(e, player.position);
            } else {
              e.aiState = 'dogfight';
              e.stateTimer = 4.4 + Math.random() * 2.4;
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

      // High-energy jet combat flight dynamics (Top Gun merges & vertical arcs — zero slow circling!)
      const desiredDir = this.tmpVecA;
      let targetSpeed = 58;
      let turnRate = 1.45;

      if (e.aiState === 'strafe_cruiser' && !e.isAceDuel) {
        e.orbitAngle += e.orbitDir * dt * 0.29;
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
        targetSpeed = 54 + Math.sin(time * 0.65 + i) * 6;
        turnRate = 1.35;
      } else if (e.aiState === 'dogfight') {
        const breakDist = e.isAceDuel ? 115 : 88;
        if (distToPlayer < breakDist) {
          // Screaming Top Gun post-merge vertical sun-climb & high-G break-off!
          const climbSign = isPlanetary && e.position.y > 260 ? -0.52 : 0.74;
          this.tmpVecB
            .subVectors(e.position, player.position)
            .normalize()
            .addScaledVector(this.worldUp, e.isAceDuel ? climbSign : 0.36 * e.orbitDir);
          this.tmpVecB.x += e.orbitDir * (e.isAceDuel ? 0.42 : 0.28);
          desiredDir.copy(this.tmpVecB).normalize();
          targetSpeed = e.isAceDuel ? 92 : 68;
          turnRate = e.isAceDuel ? 2.25 : 1.75;
        } else {
          // High-speed swooping dive & vertical arc slash passes
          const flankRadius = e.isAceDuel ? 86 : 44;
          const flankX = Math.cos(time * 0.75 + i * 2.3) * flankRadius * e.orbitDir;
          const flankY = Math.sin(time * 0.82 + i * 1.7) * (e.isAceDuel ? 62 : 26);
          this.tmpVecB
            .copy(player.position)
            .addScaledVector(player.velocity, e.isAceDuel ? 0.58 : 0.42);
          this.tmpVecB.x += flankX;
          this.tmpVecB.y += flankY;
          if (isPlanetary) {
            this.tmpVecB.y = THREE.MathUtils.clamp(this.tmpVecB.y, 58, 315);
          }
          desiredDir.subVectors(this.tmpVecB, e.position).normalize();
          if (e.isAceDuel) {
            targetSpeed = distToPlayer > 310 ? 96 : 84;
            turnRate = 2.05;
          } else {
            targetSpeed = distToPlayer > 250 ? 68 : 58;
            turnRate = 1.62;
          }
        }
      } else {
        // High-energy corkscrew break maneuver
        const cork = Math.sin(time * 4.4 + i * 1.9);
        const corkY = Math.cos(time * 3.8 + i * 1.3);
        desiredDir
          .copy(e.evadeDir)
          .addScaledVector(this.worldUp, corkY * (e.isAceDuel ? 0.52 : 0.42));
        desiredDir.x += cork * 0.4;
        desiredDir.normalize();
        targetSpeed = e.isAceDuel ? 82 : 74;
        turnRate = e.isAceDuel ? 2.3 : 2.05;
      }

      // Smooth repulsion from Star Cruiser hull
      if (distToCruiser < safeCruiserRadius) {
        this.tmpVecC.subVectors(e.position, cruiser.position).normalize();
        const pushWeight = (safeCruiserRadius - distToCruiser) / safeCruiserRadius;
        desiredDir.addScaledVector(this.tmpVecC, 1.8 * pushWeight).normalize();
      }

      // Gentle flock separation from fellow raiders
      for (let j = 0; j < this.enemies.length; j++) {
        if (i === j || !this.enemies[j].alive || this.enemies[j].dying) continue;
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
        if (distToPlayer > 560) {
          this.tmpVecC.subVectors(player.position, e.position).normalize();
          desiredDir.lerp(this.tmpVecC, 0.78).normalize();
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

      e.speed = THREE.MathUtils.lerp(e.speed, targetSpeed, 1 - Math.exp(-3.1 * dt));
      e.velocity.copy(currentDir).multiplyScalar(e.speed);
      e.position.addScaledVector(e.velocity, dt);

      // Keep alive planetary fighters cleanly clear of basalt sea-stacks & rock arches
      if (terrainPushout && terrainPushout(e.position, 14.0, this.tmpTerrainPush)) {
        e.position.add(this.tmpTerrainPush);
        if (this.tmpTerrainPush.lengthSq() > 1e-4) {
          this.tmpTerrainPush.normalize();
          const inward = e.velocity.dot(this.tmpTerrainPush);
          if (inward < 0) {
            e.velocity.addScaledVector(this.tmpTerrainPush, -inward * 1.25);
          }
          if (e.velocity.lengthSq() > 0.01) {
            currentDir.copy(e.velocity).normalize();
          }
        }
      }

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
      if (e.shieldStaggerTimer > 0) {
        const staggerNorm = e.shieldStaggerTimer / 0.55;
        const wobbleRoll = Math.sin(time * 28 + i * 1.7) * 0.45 * staggerNorm;
        const wobblePitch = Math.cos(time * 21 + i) * 0.14 * staggerNorm;
        this.tmpEuler.set(wobblePitch, 0, wobbleRoll);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        e.rig.group.quaternion.multiply(this.tmpQuat);
      }
      const throttle = THREE.MathUtils.clamp((e.speed - 35) / 55, 0.35, 1.3);
      e.rig.update(dt, throttle, e.shieldFlash, time, shieldRatio, hullRatio);

      // Enemy Weapons Fire (RWR Hunter Missile Lock-On + laser bursts + Crimson Plasma Torpedoes)
      this.updateEnemyFiring(dt, e, player, cruiser, mission, currentDir, terrainPushout);
      if (e.lockOnPlayer > maxLockOnPlayer) {
        maxLockOnPlayer = e.lockOnPlayer;
      }
    }

    player.enemyLockProgress = maxLockOnPlayer;
  }

  private isLineOfSightOccluded(
    from: THREE.Vector3,
    to: THREE.Vector3,
    terrainPushout?: TerrainPushoutFn,
  ): boolean {
    if (!terrainPushout) return false;
    for (let s = 1; s <= 3; s++) {
      const t = s * 0.25;
      this.tmpTerrainProbe.lerpVectors(from, to, t);
      if (terrainPushout(this.tmpTerrainProbe, 2.0, this.tmpTerrainPush)) {
        return true;
      }
    }
    return false;
  }

  private updateEnemyFiring(
    dt: number,
    enemy: EnemyEntity,
    player: PlayerState,
    cruiser: StarCruiserRig,
    mission: MissionState,
    enemyForward: THREE.Vector3,
    terrainPushout?: TerrainPushoutFn,
  ): void {
    // 1. Behind Enemy Lines RWR Lock-On & Relentless Hunter Missile Launch
    if (enemy.hunterMissileCooldown > 0) {
      enemy.hunterMissileCooldown = Math.max(0, enemy.hunterMissileCooldown - dt);
    }
    const canTrackHunter =
      (enemy.isAceDuel || enemy.aiState === 'dogfight') &&
      enemy.aiState !== 'evade' &&
      enemy.hunterMissileCooldown <= 0;

    if (canTrackHunter) {
      const toPlayer = this.tmpVecB.subVectors(player.position, enemy.position);
      const distPlayer = toPlayer.length();
      const alignment = distPlayer > 0.1 ? toPlayer.dot(enemyForward) / distPlayer : -1;
      const hasClearBead =
        distPlayer >= 110 &&
        distPlayer <= 600 &&
        alignment > 0.54 &&
        !this.isLineOfSightOccluded(enemy.position, player.position, terrainPushout);

      if (hasClearBead) {
        enemy.lockOnPlayer = Math.min(1, enemy.lockOnPlayer + dt / 0.95);
        if (enemy.lockOnPlayer >= 1.0) {
          enemy.lockOnPlayer = 0;
          enemy.hunterMissileCooldown = enemy.isAceDuel
            ? 4.8 + Math.random() * 1.4
            : 8.5 + Math.random() * 2.8;
          const muzzle = enemy.rig.getMuzzleWorldPosition();
          const launchDir = this.tmpVecC.subVectors(player.position, muzzle).normalize();

          // Ensure readable initial flight arc — if the Ace is super close (<150u), launch strongly outward so the player NEVER gets an unreactable point-blank hit!
          let initialArcTimer = 0;
          if (distPlayer < 220) {
            const refUp = Math.abs(launchDir.y) > 0.92 ? this.unitX : this.worldUp;
            const sideVec = this.tmpRight.crossVectors(launchDir, refUp).normalize();
            const sideSign = Math.random() < 0.5 ? 1 : -1;
            if (distPlayer < 150) {
              launchDir
                .addScaledVector(sideVec, sideSign * 1.15)
                .addScaledVector(refUp, 0.36)
                .normalize();
              initialArcTimer = 0.34;
            } else {
              launchDir
                .addScaledVector(sideVec, sideSign * 0.42)
                .addScaledVector(refUp, 0.16)
                .normalize();
              initialArcTimer = 0.12;
            }
          }

          enemy.rig.triggerMuzzleFlash();
          this.spawnEnemyHunterMissile(muzzle, launchDir, enemy.id, initialArcTimer);
          this.audio.playMissileLaunch(0);
          this.audio.playThreatWarning();
        }
      } else {
        enemy.lockOnPlayer = Math.max(0, enemy.lockOnPlayer - dt * 2.4);
      }
    } else {
      enemy.lockOnPlayer = Math.max(0, enemy.lockOnPlayer - dt * 2.4);
    }

    // 2. Fast, Bright Crimson Plasma Torpedoes (~3.2s Ace, ~4.0s Bandits) for regular Star Fox x Jedi deflects!
    enemy.torpedoCooldown -= dt;
    if (enemy.torpedoCooldown <= 0 && enemy.aiState !== 'evade') {
      const toPlayer = this.tmpVecB.subVectors(player.position, enemy.position);
      const distPlayer = toPlayer.length();
      const maxTorpRange = enemy.isAceDuel ? 540 : 500;
      const minAlign = enemy.isAceDuel ? 0.56 : 0.64;
      if (distPlayer < maxTorpRange && distPlayer > 65) {
        const alignment = toPlayer.dot(enemyForward) / distPlayer;
        if (alignment > minAlign) {
          const muzzle = enemy.rig.getMuzzleWorldPosition();
          const dir = this.tmpVecC.subVectors(player.position, muzzle).normalize();
          enemy.rig.triggerMuzzleFlash();
          this.spawnEnemyTorpedo(muzzle, dir, enemy.id);
          enemy.torpedoCooldown = enemy.isAceDuel
            ? 2.9 + Math.random() * 0.9
            : 3.5 + Math.random() * 1.4;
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
        enemy.rig.triggerMuzzleFlash();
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
      if (!e.alive || e.dying) continue;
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
    cruiser: StarCruiserRig,
    mission: MissionState,
    resolveHits: boolean,
    terrainPushout?: TerrainPushoutFn,
  ): void {
    const playerForward = this.getForwardVector(player.quaternion, this.tmpForward).clone();
    const inRoll =
      player.activeManeuver === 'roll_left' || player.activeManeuver === 'roll_right';
    const inParryWindow = inRoll && this.rollElapsed <= BARREL_ROLL_PARRY_WINDOW;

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
        } else if (
          ((p.kind === 'enemy_missile' && p.spoofed) || (p.kind === 'missile' && p.counterParried)) &&
          resolveHits
        ) {
          const blastNormal = this.tmpHitNormal.copy(p.velocity);
          if (blastNormal.lengthSq() > 1e-4) {
            blastNormal.negate().normalize();
          } else {
            blastNormal.copy(this.worldUp);
          }
          this.vfx.spawnMissileExplosion(p.position, blastNormal, p.counterParried ? 1.15 : 0.95);
          this.vfx.spawnImpactSparks(p.position, p.counterParried ? 0xffe478 : 0xff9442, 18);
          this.audio.playExplosion(0.95);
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

          if (target && target.alive && !target.dying) {
            const distToTarget = p.position.distanceTo(target.position);

            // Enemy Ace / Raider flare countermeasure + evasive break when missile closes inside 195u!
            // Counter-parried golden missiles bypass flares for a guaranteed cinematic Expedition-33 payoff!
            if (
              !p.counterParried &&
              distToTarget < 195 &&
              distToTarget > 48 &&
              target.flareCooldown <= 0 &&
              target.stunnedTimer <= 0
            ) {
              target.flareCooldown = target.isAceDuel ? 6.8 : 9.5;
              this.vfx.spawnImpactSparks(target.position, 0xffe4a0, 14);

              // Launch 4 dramatic magnesium flare decoys arcing left/right/down behind the Ace!
              const aceRight = this.tmpRight
                .set(1, 0, 0)
                .applyQuaternion(target.quaternion)
                .normalize();
              const aceUp = this.tmpUp
                .set(0, 1, 0)
                .applyQuaternion(target.quaternion)
                .normalize();
              const aceFwd = this.tmpVecC
                .set(0, 0, -1)
                .applyQuaternion(target.quaternion)
                .normalize();

              const flareOffsets: Array<[number, number, number]> = [
                [-34, -14, -18],
                [34, -14, -18],
                [-50, -24, -26],
                [50, -24, -26],
              ];
              for (let f = 0; f < flareOffsets.length; f++) {
                const [latSpeed, downSpeed, aftSpeed] = flareOffsets[f];
                const flareOrigin = target.position
                  .clone()
                  .addScaledVector(aceFwd, -3.2)
                  .addScaledVector(aceRight, f % 2 === 0 ? -1.8 : 1.8)
                  .addScaledVector(aceUp, -0.8);
                const flareVel = target.velocity
                  .clone()
                  .multiplyScalar(0.42)
                  .addScaledVector(aceRight, latSpeed)
                  .addScaledVector(aceUp, downSpeed)
                  .addScaledVector(aceFwd, aftSpeed);
                this.vfx.spawnFlareDecoy(flareOrigin, flareVel);
              }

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
              const targetSpd = p.counterParried ? MISSILE_SPEED * 1.15 : MISSILE_SPEED;
              const intercept = this.computeInterceptPoint(
                p.position,
                target.position,
                target.velocity,
                targetSpd,
                this.tmpVecA,
              );
              const desiredDir = this.tmpVecB.subVectors(intercept, p.position).normalize();
              const currentDir = this.tmpVecC.copy(p.velocity).normalize();
              const dot = THREE.MathUtils.clamp(currentDir.dot(desiredDir), -1, 1);

              // Realistic 62° seeker cone for normal missiles; counter-parried golden missiles carve a full return arc!
              if (!p.counterParried && dot < Math.cos(THREE.MathUtils.degToRad(62))) {
                p.targetId = null;
              } else {
                const maxTurn = (p.counterParried ? 6.2 : 4.0) * pDt;
                const ang = Math.acos(dot);
                if (ang > 0.001) {
                  currentDir.lerp(desiredDir, Math.min(1, maxTurn / ang)).normalize();
                }
              }
              const nextSpeed = Math.min(targetSpd, p.velocity.length() + 390 * pDt);
              p.velocity.copy(currentDir).multiplyScalar(nextSpeed);
            }
          } else {
            // Dumb-fire / broken-lock missile flies straight
            p.targetId = null;
            const nextSpeed = Math.min(MISSILE_SPEED, p.velocity.length() + 360 * pDt);
            p.velocity.normalize().multiplyScalar(nextSpeed);
          }

          // Unique organic corkscrew weave after Stage-2 ignition (tapered near target for crisp hits!)
          const lockTarget = p.targetId ? this.findEnemyById(p.targetId) : null;
          const distToLock =
            lockTarget && lockTarget.alive && !lockTarget.dying
              ? p.position.distanceTo(lockTarget.position)
              : 200;
          const weaveTaper = THREE.MathUtils.clamp((distToLock - 14) / 28, 0.2, 1.0);
          this.applyMissileCorkscrewWeave(p, pDt, (p.counterParried ? 0.28 : 0.42) * weaveTaper);
        }

        const dir = this.tmpVecA.copy(p.velocity).normalize();
        p.mesh.quaternion.setFromUnitVectors(this.unitY, dir);
        this.tmpQuat.setFromAxisAngle(
          this.unitY,
          (p.wobblePhase ?? 0) + p.age * 3.1 * (p.wobbleRollDir ?? 1),
        );
        p.mesh.quaternion.multiply(this.tmpQuat);

        // Pulsing Mach shock-diamond plume + explosive flare surge + live nozzle flicker jitter!
        if (p.flareGroup) {
          p.pulsePhase += pDt * (36 + ((p.wobbleFreq ?? 7) - 5.5) * 2.2);
          const jitterPhase = (p.nozzleJitterPhase ?? 0) + p.age * 74;
          const stage2Flash = p.stage2Ignited
            ? Math.max(0, 1 - (p.age - 0.2) * 4.2)
            : 0;
          const stageBoost = p.stage2Ignited ? 1.24 + stage2Flash * 0.72 : 0.68;
          const flicker =
            stageBoost *
            (0.9 + Math.sin(p.pulsePhase) * 0.15 + Math.sin(jitterPhase * 1.37) * 0.06);
          const stretch =
            flicker * (1.16 + stage2Flash * 0.55 + Math.cos(jitterPhase * 0.91) * 0.09);
          p.flareGroup.scale.set(
            flicker * (0.95 + Math.sin(jitterPhase) * 0.08),
            stretch,
            flicker * (0.95 + Math.cos(jitterPhase) * 0.08),
          );
          const jAmp = p.stage2Ignited ? 0.055 : 0.025;
          p.flareGroup.position.set(
            Math.sin(jitterPhase * 1.13) * jAmp,
            -2.32 + Math.cos(jitterPhase * 1.71) * jAmp * 0.8,
            Math.cos(jitterPhase * 0.89) * jAmp,
          );
          p.flareGroup.rotation.y = p.pulsePhase * 0.35;
        }

        // Tail nozzle world position for crisp ribbon & dense billowing smoke puffs
        const tailPos = this.tmpVecB.copy(p.position).addScaledVector(dir, -2.5);
        if (p.ribbon) {
          this.updateMissileRibbon(p.ribbon, tailPos, pDt);
        }

        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = p.counterParried ? 0.012 : 0.016;
          const trailColor = p.counterParried
            ? Math.random() < 0.55
              ? 0xffe478
              : 0x54f0ff
            : Math.random() < 0.62
              ? 0xfff0d6
              : 0xffa83e;
          this.vfx.spawnMissileTrail(tailPos, trailColor);
          if (p.counterParried && Math.random() < 0.5) {
            this.vfx.spawnImpactSparks(tailPos, 0xffe066, 2);
          }
        }
      }

      // Readable, Skillful Enemy Hunter Missile (136 u/s, 3.25 rad/s homing, Expedition-33 parry timing & loop-back!)
      if (p.kind === 'enemy_missile') {
        const distToPlayer = p.position.distanceTo(player.position);
        if (p.spoofStunTimer && p.spoofStunTimer > 0) {
          p.spoofStunTimer = Math.max(0, p.spoofStunTimer - pDt);
        } else if (!p.spoofed) {
          const desiredDir = this.tmpVecB.subVectors(player.position, p.position).normalize();
          const currentDir = this.tmpVecC.copy(p.velocity).normalize();
          const dot = THREE.MathUtils.clamp(currentDir.dot(desiredDir), -1, 1);
          const ang = Math.acos(dot);
          const maxTurn = ENEMY_MISSILE_TURN_RATE * pDt;
          if (ang > 0.001) {
            currentDir.lerp(desiredDir, Math.min(1, maxTurn / ang)).normalize();
          }
          p.velocity.copy(currentDir).multiplyScalar(ENEMY_MISSILE_SPEED);
        } else if (!p.flybyPlayed && distToPlayer < 45) {
          p.flybyPlayed = true;
          this.audio.playMissileFlyby();
        }

        // Unique organic corkscrew weave (tapers near terminal intercept so lethality & evasion stay 100% intact!)
        const hunterWeaveTaper = p.spoofed
          ? 0.45
          : THREE.MathUtils.clamp((distToPlayer - 14) / 30, 0.24, 1.0);
        this.applyMissileCorkscrewWeave(p, pDt, 0.54 * hunterWeaveTaper);

        const dir = this.tmpVecA.copy(p.velocity).normalize();
        p.mesh.quaternion.setFromUnitVectors(this.unitY, dir);
        this.tmpQuat.setFromAxisAngle(
          this.unitY,
          (p.wobblePhase ?? 0) + p.age * 3.6 * (p.wobbleRollDir ?? 1),
        );
        p.mesh.quaternion.multiply(this.tmpQuat);

        if (p.flareGroup) {
          p.pulsePhase += pDt * (42 + ((p.wobbleFreq ?? 7) - 5.5) * 2.5);
          const jitterPhase = (p.nozzleJitterPhase ?? 0) + p.age * 86;
          const flicker =
            1.28 *
            (0.89 + Math.sin(p.pulsePhase) * 0.17 + Math.sin(jitterPhase * 1.43) * 0.07);
          p.flareGroup.scale.set(
            flicker * (0.94 + Math.sin(jitterPhase) * 0.09),
            flicker * (1.26 + Math.cos(jitterPhase * 0.93) * 0.11),
            flicker * (0.94 + Math.cos(jitterPhase) * 0.09),
          );
          p.flareGroup.position.set(
            Math.sin(jitterPhase * 1.19) * 0.062,
            -2.32 + Math.cos(jitterPhase * 1.67) * 0.048,
            Math.cos(jitterPhase * 0.91) * 0.062,
          );
          p.flareGroup.rotation.y = p.pulsePhase * 0.42;
        }

        const tailPos = this.tmpVecB.copy(p.position).addScaledVector(dir, -2.8);
        if (p.ribbon) {
          this.updateMissileRibbon(p.ribbon, tailPos, pDt);
        }

        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = p.spoofed ? 0.01 : 0.014;
          const trailColor = p.spoofed
            ? Math.random() < 0.55
              ? 0xff5a36
              : 0xffd278
            : Math.random() < 0.78
              ? 0xf4f7ff
              : 0xff5a36;
          this.vfx.spawnMissileTrail(tailPos, trailColor);
          if (p.spoofed && Math.random() < 0.6) {
            this.vfx.spawnImpactSparks(tailPos, 0xff8c38, 2);
          }
        }
      }

      // Shed 1-2 tiny trailing plasma ionization sparks intermittently off every flying laser rod
      if (
        p.kind === 'player_laser' ||
        p.kind === 'player_overcharge' ||
        p.kind === 'enemy_laser' ||
        p.kind === 'cruiser_flak'
      ) {
        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer =
            p.kind === 'player_overcharge'
              ? 0.028 + Math.random() * 0.036
              : 0.038 + Math.random() * 0.056;
          const sparkCount = Math.random() < 0.45 ? 2 : 1;
          this.spawnLaserIonSparks(
            p.position,
            p.velocity,
            p.boltHalfLength ?? 12.0,
            p.sparkColor ?? 0x62b8ff,
            sparkCount,
            p.kind === 'player_overcharge',
          );
        }
      }

      // Deflected White-Gold Counter-Bolt hyper-velocity homing back to shooter!
      if (p.kind === 'deflected_counter') {
        if (p.targetId) {
          const target = this.findEnemyById(p.targetId);
          if (target && target.alive && !target.dying) {
            const desiredDir = this.tmpVecB.subVectors(target.position, p.position).normalize();
            const currentSpeed = Math.max(DEFLECT_LASER_SPEED, p.velocity.length());
            const currentDir = this.tmpVecC.copy(p.velocity).normalize();
            currentDir.lerp(desiredDir, Math.min(1, 7.5 * pDt)).normalize();
            p.velocity.copy(currentDir).multiplyScalar(currentSpeed);
            p.mesh.quaternion.setFromUnitVectors(this.unitY, currentDir);
          }
        }
        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.022;
          this.vfx.spawnMissileTrail(p.position, 0xffe066);
          this.spawnLaserIonSparks(
            p.position,
            p.velocity,
            p.boltHalfLength ?? 14.5,
            p.sparkColor ?? 0xffe478,
            Math.random() < 0.5 ? 2 : 1,
            true,
          );
        }
      }

      // Incoming Enemy Plasma Torpedo (195 u/s glowing crimson orb — bat back with Barrel-Roll or dodge with LOOP!)
      if (p.kind === 'enemy_torpedo') {
        const distToPlayer = p.position.distanceTo(player.position);

        if (p.targetId !== 'evaded') {
          const desiredDir = this.tmpVecB.subVectors(player.position, p.position).normalize();
          const currentDir = this.tmpVecC.copy(p.velocity).normalize();
          const dot = THREE.MathUtils.clamp(currentDir.dot(desiredDir), -1, 1);

          // Break lock on LOOP within 130u or past 65° seeker cone (never prematurely on ROLL so you can bat it back!)
          if (
            (player.activeManeuver === 'loop' && distToPlayer < 130) ||
            dot < Math.cos(THREE.MathUtils.degToRad(65))
          ) {
            p.targetId = 'evaded';
          } else {
            const maxTurn = 1.55 * pDt;
            const ang = Math.acos(dot);
            if (ang > 0.001) {
              currentDir.lerp(desiredDir, Math.min(1, maxTurn / ang)).normalize();
            }
            p.velocity.copy(currentDir).multiplyScalar(ENEMY_TORPEDO_SPEED);
          }
        }

        p.pulsePhase += pDt * 13;
        const pulse = 1 + Math.sin(p.pulsePhase) * 0.16;
        p.mesh.scale.setScalar(pulse);
        p.mesh.rotation.y += pDt * 2.8;
        if (p.ringA) {
          p.ringA.rotation.x += pDt * 5.8;
          p.ringA.rotation.z += pDt * 4.2;
        }
        if (p.ringB) {
          p.ringB.rotation.x -= pDt * 4.9;
          p.ringB.rotation.y += pDt * 6.4;
        }

        p.trailTimer -= pDt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.026;
          this.vfx.spawnMissileTrail(p.position, 0xff3b6b);
        }
      }

      // Magnetic Plasma Limpet (forward magnetic snap OR hovering tailgater mine)
      if (p.kind === 'limpet') {
        p.pulsePhase += pDt * 14;
        const pulse = 1 + Math.sin(p.pulsePhase) * 0.14;
        p.mesh.scale.setScalar(pulse);
        p.mesh.rotation.y += pDt * 4.6;
        p.mesh.rotation.z += pDt * 3.0;
        if (p.ringA) {
          p.ringA.rotation.x += pDt * 7.2;
          p.ringA.rotation.y -= pDt * 5.4;
        }

        if (p.proxMine) {
          p.velocity.multiplyScalar(Math.exp(-2.2 * pDt));
        } else {
          // Generous magnetic pull toward target or any raider within 28u
          let magTarget: EnemyEntity | null = p.targetId
            ? this.findEnemyById(p.targetId)
            : null;
          if (!magTarget || !magTarget.alive || magTarget.dying) {
            magTarget = null;
            let bestDist = 32;
            for (let j = 0; j < this.enemies.length; j++) {
              const e = this.enemies[j];
              if (!e.alive || e.dying) continue;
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

      // Pulsing Heavy Proton Bomb animation & dual counter-rotating containment rings
      if (p.kind === 'bomb') {
        p.pulsePhase += pDt * 11;
        const pulse = 1 + Math.sin(p.pulsePhase) * 0.14;
        p.mesh.scale.setScalar(pulse);
        p.mesh.rotation.x += pDt * 2.2;
        p.mesh.rotation.y += pDt * 3.1;
        if (p.ringA) {
          p.ringA.rotation.x += pDt * 5.2;
          p.ringA.rotation.z += pDt * 3.8;
        }
        if (p.ringB) {
          p.ringB.rotation.x -= pDt * 4.6;
          p.ringB.rotation.y -= pDt * 5.8;
        }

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
          if (!enemy.alive || enemy.dying) continue;

          if (this.segmentHitsSphere(prevPos, p.position, enemy.position, hitRadius)) {
            this.computeSegmentSphereHitPoint(
              prevPos,
              p.position,
              enemy.position,
              hitRadius,
              this.tmpHitPos,
            );
            const impactPoint = this.tmpHitPos.clone();

            if (p.kind === 'bomb') {
              this.detonateBomb(impactPoint, player, mission);
            } else if (p.kind === 'limpet') {
              this.stickLimpetToEnemy(enemy, player);
            } else if (p.kind === 'missile') {
              // VISCERAL LETHAL WARHEAD DETONATION JUICE!
              const impactNormal = this.tmpHitNormal.subVectors(impactPoint, enemy.position);
              if (impactNormal.lengthSq() > 1e-4) {
                impactNormal.normalize();
              } else {
                impactNormal.copy(p.velocity).negate().normalize();
              }
              this.vfx.spawnMissileExplosion(
                impactPoint,
                impactNormal,
                p.counterParried ? 1.35 : enemy.isAceDuel ? 1.25 : 1.05,
              );
              this.vfx.spawnImpactSparks(impactPoint, p.counterParried ? 0xffe478 : 0xffe082, 24);
              this.audio.playMissileImpact();
              this.onHaptic?.('missileImpact');
              this.onCameraShake(enemy.isAceDuel ? 0.52 : 0.44);
              if (this.missileHitstopCooldown <= 0) {
                player.hitstopTimer = Math.max(player.hitstopTimer, 0.035);
                this.missileHitstopCooldown = 0.24;
              }
              this.recentMissileHitCount += 1;
              this.recentMissileHitTimer = 0.85;
              this.triggerCallout(
                player,
                p.counterParried
                  ? 'COUNTER HIT!'
                  : this.recentMissileHitCount >= 2
                    ? 'SWARM HIT!'
                    : 'MISSILE IMPACT!',
                'amber',
                p.counterParried ? 0.9 : 1.15,
              );

              this.damageEnemy(
                enemy,
                p.damage,
                p.shieldDamageMult,
                player,
                mission,
                true,
                impactPoint,
                'missile',
              );
              for (let k = 0; k < this.enemies.length; k++) {
                const other = this.enemies[k];
                if (other === enemy || !other.alive || other.dying) continue;
                if (other.position.distanceTo(impactPoint) < 26) {
                  this.damageEnemy(
                    other,
                    22,
                    1.0,
                    player,
                    mission,
                    true,
                    impactPoint,
                    'missile',
                  );
                }
              }
            } else if (p.kind === 'deflected_counter') {
              const isHeavyTorp = p.damage >= 70;
              this.vfx.spawnExplosion(impactPoint, isHeavyTorp ? 1.45 : 0.95, 0xffd24c);
              this.vfx.spawnImpactSparks(impactPoint, 0xffe478, isHeavyTorp ? 22 : 14);
              this.audio.playExplosion(isHeavyTorp ? 1.15 : 0.85);
              this.onCameraShake(isHeavyTorp ? 0.40 : 0.24);
              this.damageEnemy(
                enemy,
                p.damage,
                p.shieldDamageMult,
                player,
                mission,
                true,
                impactPoint,
                isHeavyTorp ? 'missile' : 'laser',
              );
            } else {
              if (enemy.shield > 0) {
                this.vfx.spawnLaserImpact(
                  impactPoint,
                  p.kind === 'player_overcharge' ? 0xb870ff : 0x7c6cff,
                  true,
                );
              }
              this.vfx.spawnImpactSparks(
                impactPoint,
                enemy.shield > 0
                  ? p.kind === 'player_overcharge'
                    ? 0xb870ff
                    : 0x7c6cff
                  : 0xffaa44,
                p.kind === 'player_overcharge' ? 12 : 8,
              );
              this.damageEnemy(
                enemy,
                p.damage,
                p.shieldDamageMult,
                player,
                mission,
                true,
                impactPoint,
                'laser',
              );
            }
            hit = true;
            break;
          }
        }

        // Player missile terrain / ocean impact detonation
        if (!hit && p.kind === 'missile') {
          if (terrainPushout && terrainPushout(p.position, 4.0, this.tmpTerrainPush)) {
            const rockNormal = this.tmpHitNormal.copy(this.tmpTerrainPush);
            if (rockNormal.lengthSq() > 1e-4) {
              rockNormal.normalize();
            } else {
              rockNormal.copy(p.velocity).negate().normalize();
            }
            this.vfx.spawnMissileExplosion(p.position, rockNormal, 1.05);
            this.vfx.spawnImpactSparks(p.position, 0xffb84d, 18);
            this.audio.playMissileImpact();
            this.onCameraShake(0.28);
            hit = true;
          } else if (mission.arena === 'planetary' && p.position.y < 14) {
            this.vfx.spawnMissileExplosion(p.position, this.worldUp, 1.0);
            this.audio.playMissileImpact();
            this.onCameraShake(0.24);
            hit = true;
          }
        }
      } else if (p.kind === 'cruiser_flak') {
        for (let j = 0; j < this.enemies.length; j++) {
          const enemy = this.enemies[j];
          if (!enemy.alive || enemy.dying) continue;
          if (this.segmentHitsSphere(prevPos, p.position, enemy.position, 7.5)) {
            this.computeSegmentSphereHitPoint(
              prevPos,
              p.position,
              enemy.position,
              7.5,
              this.tmpHitPos,
            );
            this.vfx.spawnImpactSparks(this.tmpHitPos, 0x4dffb8, 7);
            if (enemy.shield > 0) {
              const prevShield = enemy.shield;
              enemy.shield = Math.max(0, enemy.shield - p.damage);
              enemy.shieldFlash = 0.85;
              enemy.shieldRegenDelay = 5.0;
              const radii = enemy.isAceDuel ? this.aceShieldRadii : this.raiderShieldRadii;
              this.computeLocalizedShieldHit(
                enemy.position,
                enemy.quaternion,
                this.tmpHitPos,
                prevPos,
                radii,
                this.tmpHitSurface,
                this.tmpHitNormal,
              );
              enemy.rig.triggerShieldHit(this.tmpHitNormal, 'laser');
              this.vfx.spawnShieldImpact(
                this.tmpHitSurface,
                this.tmpHitNormal,
                0xff4538,
                prevShield > 0 && enemy.shield <= 0,
                'laser',
              );
            } else {
              this.vfx.spawnLaserImpact(this.tmpHitPos, 0x32ffb8, false);
              if (enemy.hp > 14) {
                enemy.hp = Math.max(14, enemy.hp - p.damage);
              }
            }
            hit = true;
            break;
          }
        }
      } else if (p.kind === 'enemy_missile') {
        // Planetary Canyon Terrain Kill: smash chasing hunter missiles into basalt sea-stacks & rock arches!
        if (terrainPushout && terrainPushout(p.position, 4.5, this.tmpTerrainPush)) {
          const rockNormal = this.tmpHitNormal.copy(this.tmpTerrainPush);
          if (rockNormal.lengthSq() > 1e-4) {
            rockNormal.normalize();
          } else {
            rockNormal.copy(p.velocity).negate().normalize();
          }
          this.vfx.spawnMissileExplosion(p.position, rockNormal, 1.15);
          this.vfx.spawnImpactSparks(p.position, 0xffb84d, 22);
          this.audio.playExplosion(1.65);
          this.onCameraShake(0.42);
          if (!p.spoofed) {
            mission.score += 150;
            this.triggerCallout(player, 'MISSILE SMASHED INTO ROCK!', 'emerald', 1.45);
            this.onHaptic?.('evade');
          }
          hit = true;
        } else if (mission.arena === 'planetary' && p.position.y < 14) {
          this.vfx.spawnMissileExplosion(p.position, this.worldUp, 1.05);
          this.audio.playExplosion(1.35);
          this.onCameraShake(0.32);
          hit = true;
        } else if (
          !p.spoofed &&
          inParryWindow &&
          this.currentValkyrie &&
          p.position.distanceTo(player.position) <= BARREL_ROLL_PARRY_RANGE
        ) {
          this.convertMissileToCounterParry(p, 0, player, this.currentValkyrie);
          this.grantDeflectFlowPayoff(player, this.currentValkyrie, mission, true);
          continue;
        } else if (
          !p.spoofed &&
          this.segmentHitsSphere(prevPos, p.position, player.position, 7.5)
        ) {
          this.computeSegmentSphereHitPoint(
            prevPos,
            p.position,
            player.position,
            7.5,
            this.tmpHitPos,
          );
          const impactPoint = this.tmpHitPos.clone();
          const hitNormal = this.tmpHitNormal.subVectors(impactPoint, player.position);
          if (hitNormal.lengthSq() > 1e-4) {
            hitNormal.normalize();
          } else {
            hitNormal.copy(p.velocity).negate().normalize();
          }
          this.vfx.spawnMissileExplosion(impactPoint, hitNormal, 1.2);
          this.vfx.spawnImpactSparks(impactPoint, 0xff9a44, 24);
          this.audio.playMissileImpact();
          this.onCameraShake(0.50);
          if (this.missileHitstopCooldown <= 0) {
            player.hitstopTimer = Math.max(player.hitstopTimer, 0.035);
            this.missileHitstopCooldown = 0.26;
          }
          this.applyPlayerDamage(p.damage, impactPoint, player, mission, 'missile');
          hit = true;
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
        const deflectRadius =
          p.kind === 'enemy_torpedo' ? BARREL_ROLL_PARRY_RANGE : BARREL_ROLL_LASER_RANGE;

        // ALWAYS-ACTIVE Star Fox x Jedi Barrel-Roll Deflection!
        if (inRoll && ((inParryWindow && distToPlayer <= deflectRadius) || struckShip)) {
          this.convertShotToGoldenCounter(p, player, playerForward);
          this.grantDeflectFlowPayoff(player, this.currentValkyrie, mission, false);
          continue;
        }

        if (struckShip) {
          this.computeSegmentSphereHitPoint(
            prevPos,
            p.position,
            player.position,
            directHitRadius,
            this.tmpHitPos,
          );
          const impactPoint = this.tmpHitPos.clone();
          const hitKind: ShieldHitKind =
            p.kind === 'enemy_torpedo' ? 'torpedo' : 'laser';

          if (p.kind === 'enemy_torpedo') {
            this.vfx.spawnExplosion(impactPoint, 1.15, 0xff2b55);
            this.audio.playExplosion(0.9);
          }
          this.applyPlayerDamage(p.damage, impactPoint, player, mission, hitKind);
          hit = true;
        } else if (
          this.segmentHitsSphere(
            prevPos,
            p.position,
            cruiser.position,
            Math.max(42, cruiser.boundingRadius * 0.72),
          )
        ) {
          this.vfx.spawnLaserImpact(p.position, 0xff3b5c, false);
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

  private applyMissileCorkscrewWeave(
    p: Projectile,
    dt: number,
    strengthScale: number,
  ): void {
    const speedSq = p.velocity.lengthSq();
    if (speedSq < 1e-3 || strengthScale <= 0) return;

    const speed = Math.sqrt(speedSq);
    const dir = this.tmpVecC.copy(p.velocity).multiplyScalar(1 / speed);
    const refAxis = Math.abs(dir.y) > 0.92 ? this.unitX : this.worldUp;
    this.orientX.crossVectors(dir, refAxis).normalize();
    this.orientZ.crossVectors(dir, this.orientX).normalize();

    const freq = p.wobbleFreq ?? 7.2;
    const amp = p.wobbleAmp ?? 0.12;
    const rollDir = p.wobbleRollDir ?? 1;
    const phase = (p.wobblePhase ?? 0) + p.age * freq * rollDir;
    const steer = amp * freq * strengthScale * dt;

    dir
      .addScaledVector(this.orientX, Math.cos(phase) * steer)
      .addScaledVector(this.orientZ, Math.sin(phase) * steer)
      .normalize();

    p.velocity.copy(dir).multiplyScalar(speed);
  }

  private spawnLaserIonSparks(
    boltPos: THREE.Vector3,
    boltVel: THREE.Vector3,
    boltHalfLength: number,
    colorHex: number,
    count: number,
    overcharged: boolean,
  ): void {
    const speedSq = boltVel.lengthSq();
    if (speedSq < 1e-3) return;
    const speed = Math.sqrt(speedSq);
    const dir = this.tmpSparkDir.copy(boltVel).multiplyScalar(1 / speed);

    for (let k = 0; k < count; k++) {
      const slot = this.ionSparks[this.ionSparkCursor];
      this.ionSparkCursor = (this.ionSparkCursor + 1) % this.ionSparks.length;

      // Emit along the trailing half of the laser rod with crisp radial crackle drift
      const aftOffset = boltHalfLength * (0.28 + Math.random() * 0.78);
      slot.pos.copy(boltPos).addScaledVector(dir, -aftOffset);
      slot.pos.x += (Math.random() - 0.5) * 0.85;
      slot.pos.y += (Math.random() - 0.5) * 0.85;
      slot.pos.z += (Math.random() - 0.5) * 0.85;

      const lateralSpread = overcharged ? 22 : 16;
      slot.vel
        .copy(dir)
        .multiplyScalar(speed * (0.1 + Math.random() * 0.1));
      slot.vel.x += (Math.random() - 0.5) * lateralSpread;
      slot.vel.y += (Math.random() - 0.5) * lateralSpread;
      slot.vel.z += (Math.random() - 0.5) * lateralSpread;

      slot.active = true;
      slot.age = 0;
      slot.lifetime = 0.1 + Math.random() * 0.11;
      slot.baseLength = (overcharged ? 1.55 : 1.05) + Math.random() * 1.15;
      slot.baseRadius = (overcharged ? 1.1 : 0.8) + Math.random() * 0.4;
      slot.baseColor
        .setHex(Math.random() < 0.25 ? 0xdcf4ff : colorHex)
        .multiplyScalar(overcharged ? 3.1 : 2.5);
    }
  }

  private updateIonSparks(dt: number): void {
    let anyDirty = false;
    const drag = Math.exp(-5.4 * dt);

    for (let i = 0; i < this.ionSparks.length; i++) {
      const slot = this.ionSparks[i];
      if (!slot.active) continue;

      anyDirty = true;
      slot.age += dt;
      if (slot.age >= slot.lifetime) {
        slot.active = false;
        this.tmpMat4.makeScale(0, 0, 0);
        this.ionSparkMesh.setMatrixAt(i, this.tmpMat4);
        continue;
      }

      slot.pos.addScaledVector(slot.vel, dt);
      slot.vel.multiplyScalar(drag);

      const fade = 1 - slot.age / slot.lifetime;
      const velLenSq = slot.vel.lengthSq();
      if (velLenSq > 1e-4) {
        this.tmpSparkDir.copy(slot.vel).multiplyScalar(1 / Math.sqrt(velLenSq));
      } else {
        this.tmpSparkDir.copy(this.unitY);
      }
      this.tmpQuat.setFromUnitVectors(this.unitY, this.tmpSparkDir);
      this.tmpSparkScale.set(
        slot.baseRadius * fade,
        slot.baseLength * (0.4 + 0.6 * fade),
        slot.baseRadius * fade,
      );
      this.tmpMat4.compose(slot.pos, this.tmpQuat, this.tmpSparkScale);
      this.ionSparkMesh.setMatrixAt(i, this.tmpMat4);

      this.tmpSparkColor.copy(slot.baseColor).multiplyScalar(fade * fade);
      this.ionSparkMesh.setColorAt(i, this.tmpSparkColor);
    }

    if (anyDirty) {
      this.ionSparkMesh.instanceMatrix.needsUpdate = true;
      if (this.ionSparkMesh.instanceColor) {
        this.ionSparkMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateIncomingThreats(realDt: number, player: PlayerState): void {
    // Tick down brief deflect shock-burst timer (drives 3D Valkyrie ring + crisp 0.25s post-fx flash)
    if (player.parryFeedbackTimer > 0) {
      player.parryFeedbackTimer = Math.max(0, player.parryFeedbackTimer - realDt);
      if (player.parryFeedbackTimer <= 0) {
        player.parryFeedback = 'none';
      }
    }

    this.incomingThreats.length = 0;
    let closestAnyMissileDist = Infinity;
    let closestImminent: Projectile | null = null;
    let closestImminentTti = Infinity;
    let closestImminentDist = Infinity;
    let closestImminentProgress = 0;

    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];

      if (p.kind === 'enemy_missile') {
        if (p.spoofed) continue;
        const { dist, tti: timeToImpact, closingSpeed } = this.computeMissileTimeToImpact(p, player);
        if (dist < closestAnyMissileDist) {
          closestAnyMissileDist = dist;
        }

        const isImminent =
          closingSpeed > 20 && (timeToImpact <= PARRY_WINDOW_DURATION || dist <= 155);
        const progress = isImminent
          ? THREE.MathUtils.clamp(
              Math.max(
                1 - timeToImpact / PARRY_WINDOW_DURATION,
                dist <= 155 ? (1 - dist / 155) * 0.55 : 0,
              ),
              0,
              1,
            )
          : 0;

        this.incomingThreats.push({
          id: p.id,
          position: p.position.clone(),
          kind: 'missile',
          timeToImpact,
          distance: dist,
          evadeNow: isImminent && progress >= PARRY_PERFECT_PROGRESS,
          deflectable: isImminent,
        });

        if (
          isImminent &&
          (timeToImpact < closestImminentTti ||
            (timeToImpact === closestImminentTti && dist < closestImminentDist))
        ) {
          closestImminent = p;
          closestImminentTti = timeToImpact;
          closestImminentDist = dist;
          closestImminentProgress = progress;
        }
        continue;
      }

      if (p.kind === 'enemy_torpedo') {
        const { dist, closingSpeed, projClosing, tti: timeToImpact, missDist } =
          this.computeProjectileInterceptMetrics(p, player);
        if (dist < 0.5) continue;

        const headingToward = projClosing > 20 && (missDist <= 44 || dist <= 48);
        const isImminent =
          headingToward &&
          closingSpeed > 20 &&
          (timeToImpact <= PARRY_WINDOW_DURATION || dist <= 155);
        const progress = isImminent
          ? THREE.MathUtils.clamp(
              Math.max(
                1 - timeToImpact / PARRY_WINDOW_DURATION,
                dist <= 155 ? (1 - dist / 155) * 0.55 : 0,
              ),
              0,
              1,
            )
          : 0;

        if (headingToward && dist <= 185) {
          this.incomingThreats.push({
            id: p.id,
            position: p.position.clone(),
            kind: 'torpedo',
            timeToImpact,
            distance: dist,
            evadeNow: isImminent && progress >= PARRY_PERFECT_PROGRESS,
            deflectable: isImminent,
          });
        }

        if (
          isImminent &&
          (timeToImpact < closestImminentTti ||
            (timeToImpact === closestImminentTti && dist < closestImminentDist))
        ) {
          closestImminent = p;
          closestImminentTti = timeToImpact;
          closestImminentDist = dist;
          closestImminentProgress = progress;
        }
        continue;
      }

      if (p.kind === 'enemy_laser') {
        const { dist, closingSpeed, tti: timeToImpact } =
          this.computeProjectileInterceptMetrics(p, player);
        if (dist > 110 || dist < 0.5 || closingSpeed <= 20) continue;

        this.incomingThreats.push({
          id: p.id,
          position: p.position.clone(),
          kind: 'bolt',
          timeToImpact,
          distance: dist,
          evadeNow: false,
          deflectable: dist <= BARREL_ROLL_LASER_RANGE,
        });
      }
    }

    if (closestImminent !== null) {
      const zone: 'approach' | 'perfect' =
        closestImminentProgress >= PARRY_PERFECT_PROGRESS ? 'perfect' : 'approach';
      closestImminent.parryApproachSmooth = closestImminentProgress;

      player.incomingMissileProgress = closestImminentProgress;
      player.incomingMissileTti = closestImminentTti;
      player.incomingMissileDist = closestImminentDist;
      player.incomingMissileZone = zone;
      player.incomingMissileEvadeNow = zone === 'perfect';
      player.threatIncoming = zone === 'perfect';

      // One crisp crystalline SHING! glint per incoming missile or torpedo entering white-gold parry zone
      if (zone === 'perfect' && !closestImminent.parryCuePlayed) {
        closestImminent.parryCuePlayed = true;
        this.audio.playParryCue();
      }
    } else {
      player.incomingMissileProgress = 0;
      player.incomingMissileZone = 'none';
      player.incomingMissileTti = -1;
      player.incomingMissileEvadeNow = false;
      player.threatIncoming = false;
      player.incomingMissileDist =
        closestAnyMissileDist < Infinity ? closestAnyMissileDist : -1;
    }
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
    const attachWorldPos = pos.clone();
    if (enemy.limpetMesh) {
      enemy.limpetMesh.getWorldPosition(attachWorldPos);
      enemy.rig.group.remove(enemy.limpetMesh);
      enemy.limpetMesh = null;
    }
    enemy.limpetAttached = false;
    enemy.limpetTimer = 0;

    this.vfx.spawnExplosion(attachWorldPos, 2.15, 0xffaa33);
    this.vfx.spawnExplosion(attachWorldPos, 1.45, 0x38f2ff);
    this.audio.playExplosion(1.75);
    this.onCameraShake(0.78);

    // 115 massive direct damage + nearby splash!
    this.damageEnemy(enemy, 115, 1.25, player, mission, true, attachWorldPos, 'missile');
    for (let i = 0; i < this.enemies.length; i++) {
      const other = this.enemies[i];
      if (other === enemy || !other.alive || other.dying) continue;
      if (other.position.distanceTo(pos) < 38) {
        this.damageEnemy(other, 62, 1.0, player, mission, true, attachWorldPos, 'missile');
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
      if (!e.alive || e.dying) continue;
      const dist = e.position.distanceTo(pos);
      if (dist <= blastRadius) {
        const falloff =
          dist <= 36 ? 1.0 : 1.0 - ((dist - 36) / (blastRadius - 36)) * 0.35;
        this.damageEnemy(e, 130 * falloff, 1.15, player, mission, true, pos, 'missile');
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
    hitPos?: THREE.Vector3,
    hitKind: ShieldHitKind = 'laser',
  ): void {
    if (!enemy.alive || enemy.dying) return;

    enemy.hitRevealTimer = Math.max(enemy.hitRevealTimer, 2.5);

    // 1.6x weak-point crit damage during Ship Mind Grid-Time!
    const gridCritMult = fromPlayer && player.gridTimeActive ? 1.6 : 1.0;
    let remaining = amount * gridCritMult;
    enemy.shieldRegenDelay = enemy.isAceDuel ? 5.5 : 6.5;

    const impactPos = hitPos ?? enemy.position;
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

    // Living shield directional impact ripple + weapon-specific shield shatter OR bare hull impact!
    if (prevShield > 0) {
      const radii = enemy.isAceDuel ? this.aceShieldRadii : this.raiderShieldRadii;
      this.computeLocalizedShieldHit(
        enemy.position,
        enemy.quaternion,
        impactPos,
        player.position,
        radii,
        this.tmpHitSurface,
        this.tmpHitNormal,
      );
      enemy.rig.triggerShieldHit(this.tmpHitNormal, hitKind);
      this.vfx.spawnShieldImpact(
        this.tmpHitSurface,
        this.tmpHitNormal,
        hitKind === 'emp' ? 0x7a5cff : 0xff4538,
        shieldJustBroke,
        hitKind,
      );
      if (!shieldJustBroke && fromPlayer) {
        this.audio.playEnemyShieldHit(enemy.shield / Math.max(1, enemy.maxShield));
      }
    } else {
      this.vfx.spawnLaserImpact(
        impactPos,
        hitKind === 'emp' ? 0x7a5cff : 0xffa638,
        false,
      );
    }

    if (shieldJustBroke) {
      this.audio.playEnemyShieldBreak();
      player.hitstopTimer = Math.max(player.hitstopTimer, 0.048);
      this.onCameraShake(0.36);
      enemy.shieldBrokenSparkTimer = 3.2;
      enemy.shieldBrokenArcTimer = 0.05;
      enemy.shieldStaggerTimer = 0.55;
      enemy.fireCooldown = Math.max(enemy.fireCooldown, 0.85);
      enemy.burstRemaining = 0;
      enemy.hitRevealTimer = Math.max(enemy.hitRevealTimer, 4.0);
      this.vfx.spawnImpactSparks(enemy.position, 0x38e8ff, 22);
      this.onHaptic?.('shieldBreak');
      if (fromPlayer) {
        this.triggerCallout(player, '⚡ SHIELD SHATTERED · HULL EXPOSED ⚡', 'cyan', 1.55);
      }
      if (enemy.isAceDuel && enemy.aiState !== 'stunned') {
        this.enterEvadeState(enemy, player.position);
      }
    }

    if (remaining > 0) {
      const exposedMult = enemy.maxShield > 0 && enemy.shield <= 0 ? 1.2 : 1.0;
      enemy.hp = Math.max(0, enemy.hp - remaining * exposedMult);
    }

    // Reactive Top Gun break-turn when Ace is taking sustained player fire in front of you
    if (
      fromPlayer &&
      enemy.isAceDuel &&
      enemy.aiState === 'dogfight' &&
      enemy.stateTimer < 3.4 &&
      Math.random() < 0.28
    ) {
      this.enterEvadeState(enemy, player.position);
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
      // Enter dramatic flaming Dunkirk corkscrew death spiral before full volumetric detonation!
      enemy.hp = 0;
      enemy.dying = true;
      enemy.killedByPlayer = fromPlayer;
      enemy.deathSpiralTimer = 0.85;
      enemy.deathSmokeTimer = 0;
      enemy.lockOnPlayer = 0;
      enemy.burstRemaining = 0;
      enemy.stunnedTimer = 0;

      const rollSign = Math.random() < 0.5 ? 1 : -1;
      enemy.deathSpinVel.set(
        -(1.6 + Math.random() * 1.1),
        rollSign * (1.2 + Math.random() * 0.9),
        rollSign * (7.5 + Math.random() * 3.5),
      );

      // Initial fiery hit pop & instant smoke burst
      this.vfx.spawnExplosion(impactPos, 1.15, 0xff7828);
      this.vfx.spawnImpactSparks(enemy.position, 0xffaa33, 18);
      this.vfx.spawnHullDamagePlume(enemy.position, true);
      this.audio.playExplosion(0.85);
      this.onCameraShake(0.32);

      // Release player lock-on & paint targets immediately so you can snap to the next bandit
      if (player.lockTargetId === enemy.id) {
        player.lockTargetId = null;
        player.lockProgress = 0;
      }
      for (let k = player.paintedTargetIds.length - 1; k >= 0; k--) {
        if (player.paintedTargetIds[k] === enemy.id) {
          player.paintedTargetIds.splice(k, 1);
        }
      }

      if (fromPlayer) {
        player.hitConfirmTimer = 1.0;
        this.audio.playHitConfirm(true);
        this.onHaptic?.('hit');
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

  private killEnemy(
    enemy: EnemyEntity,
    player: PlayerState,
    mission: MissionState,
  ): void {
    if (!enemy.alive) return;

    const hadLimpet = enemy.limpetAttached;
    if (enemy.limpetMesh) {
      enemy.rig.group.remove(enemy.limpetMesh);
      enemy.limpetMesh = null;
    }
    enemy.limpetAttached = false;
    enemy.alive = false;
    enemy.dying = false;
    enemy.lockOnPlayer = 0;
    this.combatRoot.remove(enemy.rig.group);

    if (player.lockTargetId === enemy.id) {
      player.lockTargetId = null;
      player.lockProgress = 0;
    }

    // AAA torn ship wreckage destruction: tumbling flaming wings, torn engine pods, boiling fire & cook-offs!
    this.vfx.spawnShipDestruction(enemy.position, enemy.velocity, enemy.isAceDuel);

    if (enemy.isAceDuel) {
      this.vfx.spawnImpactSparks(enemy.position, 0xffd27a, 32);
      this.audio.playExplosion(1.95);
      this.onCameraShake(0.92);
      player.hitstopTimer = Math.max(player.hitstopTimer, 0.055);
    } else {
      this.vfx.spawnImpactSparks(enemy.position, hadLimpet ? 0x38f2ff : 0xffb84d, 24);
      this.audio.playExplosion(1.45);
      this.onCameraShake(0.72);
    }

    mission.kills += 1;
    mission.enemiesDestroyed += 1;
    const baseScore = enemy.isAceDuel ? 1000 : 500;
    mission.score += player.gridTimeActive ? Math.round(baseScore * 1.5) : baseScore;

    if (enemy.killedByPlayer) {
      player.hitConfirmTimer = 1.0;
      player.killConfirmTimer = 1.0;
      if (!player.gridTimeActive) {
        player.mindSync = Math.min(100, player.mindSync + 18);
      }
      // Keep multi-lock swarm flow rolling: +1 missile refill on every kill!
      player.missileAmmo = Math.min(player.maxMissileAmmo, player.missileAmmo + 1);
      this.multiKillCount += 1;
      this.multiKillTimer = 2.8;
      if (this.multiKillCount === 2) {
        player.boostEnergy = Math.min(100, player.boostEnergy + 15);
        this.triggerCallout(player, '⚡ DOUBLE KILL! · +15 BOOST', 'amber', 1.3);
      } else if (this.multiKillCount === 3) {
        player.boostEnergy = Math.min(100, player.boostEnergy + 20);
        this.triggerCallout(player, '⚡ TRIPLE KILL! · +20 BOOST', 'amber', 1.45);
      } else if (this.multiKillCount >= 4) {
        player.boostEnergy = Math.min(100, player.boostEnergy + 30);
        this.triggerCallout(
          player,
          `★ SQUAD WIPE ×${this.multiKillCount}! · +30 BOOST ★`,
          'amber',
          1.65,
        );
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
          ? `Intercept hostile interceptors (${mission.enemiesDestroyed}/${mission.enemiesTotal})`
          : 'Sector clear — CVN-77 Reasonable Force secure';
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
  }

  private applyPlayerDamage(
    amount: number,
    hitPos: THREE.Vector3,
    player: PlayerState,
    mission: MissionState,
    hitKind: ShieldHitKind = 'laser',
    valkyrie?: ValkyrieRig,
  ): void {
    const hadShield = player.shield > 0;
    const activeValkyrie = valkyrie ?? this.currentValkyrie;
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

      // Compute true localized impact point & outward normal on Valkyrie's shield ellipsoid!
      this.computeLocalizedShieldHit(
        player.position,
        player.quaternion,
        hitPos,
        hitPos,
        this.valkyrieShieldRadii,
        this.tmpHitSurface,
        this.tmpHitNormal,
      );
      activeValkyrie?.triggerShieldHit(this.tmpHitNormal, hitKind);
      this.vfx.spawnShieldImpact(
        this.tmpHitSurface,
        this.tmpHitNormal,
        0x38e8ff,
        broken,
        hitKind,
      );

      this.vfx.spawnImpactSparks(this.tmpHitSurface, 0x5beeff, broken ? 18 : 10);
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
      this.vfx.spawnLaserImpact(hitPos, 0xff5a36, false);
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

    // Faceted gleaming emerald-bioluminescent crystal + dual counter-rotating gyroscopic rings
    const crystal = new THREE.Mesh(this.pickupCrystalGeo, this.pickupCrystalMat);
    crystal.scale.set(0.85, 1.35, 0.85);
    const ring = new THREE.Mesh(this.pickupRingAGeo, this.pickupRingMat);
    const ringB = new THREE.Mesh(this.pickupRingBGeo, this.pickupRingMat);
    ringB.rotation.set(Math.PI * 0.45, 0.4, 0.3);
    const aura = new THREE.Mesh(this.pickupAuraGeo, this.pickupAuraMat);

    group.add(crystal);
    group.add(ring);
    group.add(ringB);
    group.add(aura);
    group.position.copy(spawnPos);
    this.combatRoot.add(group);

    this.pickups.push({
      id: `pickup-${this.entityCounter}`,
      type: 'repair',
      mesh: group,
      ring,
      ringB,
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
      p.ringB.rotation.x = -time * 2.2 - i * 0.7;
      p.ringB.rotation.y = time * 3.1;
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
      if (target && target.alive && !target.dying) {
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
        'CVN-77 Reasonable Force is down. That... was decidedly not the optimal outcome.',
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

  private computeSegmentSphereHitPoint(
    a: THREE.Vector3,
    b: THREE.Vector3,
    center: THREE.Vector3,
    radius: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const abX = b.x - a.x;
    const abY = b.y - a.y;
    const abZ = b.z - a.z;
    const lenSq = abX * abX + abY * abY + abZ * abZ;

    if (lenSq <= 1e-6) {
      return out.copy(b);
    }

    // Solve earliest entry intersection along ray a -> b with sphere(center, radius)
    const caX = a.x - center.x;
    const caY = a.y - center.y;
    const caZ = a.z - center.z;
    const halfB = caX * abX + caY * abY + caZ * abZ;
    const c = caX * caX + caY * caY + caZ * caZ - radius * radius;
    const disc = halfB * halfB - lenSq * c;

    let t: number;
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc);
      const tEntry = (-halfB - sqrtDisc) / lenSq;
      if (tEntry >= 0 && tEntry <= 1) {
        t = tEntry;
      } else {
        // Already inside sphere at segment start -> use closest point to center
        t = Math.max(0, Math.min(1, -halfB / lenSq));
      }
    } else {
      t = Math.max(0, Math.min(1, -halfB / lenSq));
    }

    return out.set(a.x + abX * t, a.y + abY * t, a.z + abZ * t);
  }

  private computeLocalizedShieldHit(
    shipCenter: THREE.Vector3,
    shipQuat: THREE.Quaternion,
    hitPos: THREE.Vector3,
    fallbackFromPos: THREE.Vector3,
    radii: THREE.Vector3,
    outSurfacePos: THREE.Vector3,
    outWorldNormal: THREE.Vector3,
  ): void {
    // True world-space direction from ship center to exact projectile impact point
    outWorldNormal.subVectors(hitPos, shipCenter);
    if (outWorldNormal.lengthSq() < 1e-4) {
      outWorldNormal.subVectors(fallbackFromPos, shipCenter);
      if (outWorldNormal.lengthSq() < 1e-4) {
        outWorldNormal.set(0, 1, 0);
      }
    }
    outWorldNormal.normalize();

    // Transform impact direction into ship-local space and project onto bounding ellipsoid
    // so the 3D hex-ripple impact disc sits flush on the exact struck wing / nose / flank!
    this.tmpInvQuat.copy(shipQuat).invert();
    this.tmpLocalDir.copy(outWorldNormal).applyQuaternion(this.tmpInvQuat);

    const nx = this.tmpLocalDir.x / radii.x;
    const ny = this.tmpLocalDir.y / radii.y;
    const nz = this.tmpLocalDir.z / radii.z;
    const invEllip = 1 / Math.max(1e-4, Math.sqrt(nx * nx + ny * ny + nz * nz));

    outSurfacePos
      .set(
        this.tmpLocalDir.x * invEllip,
        this.tmpLocalDir.y * invEllip,
        this.tmpLocalDir.z * invEllip,
      )
      .applyQuaternion(shipQuat)
      .add(shipCenter);
  }
}
