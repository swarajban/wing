import * as THREE from 'three';

export type ShieldImpactKind = 'laser' | 'missile' | 'emp' | 'torpedo';

interface FlashParticle {
  mesh: THREE.Mesh<THREE.IcosahedronGeometry, THREE.ShaderMaterial>;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  hdrGain: number;
}

interface BlastLight {
  light: THREE.PointLight;
  active: boolean;
  age: number;
  lifetime: number;
  peakIntensity: number;
  baseColor: THREE.Color;
  flickerFreq: number;
  flickerAmp: number;
  seed: number;
}

interface CookoffEvent {
  active: boolean;
  delay: number;
  position: THREE.Vector3;
  scale: number;
  color: number;
  archetype: number;
}

interface AnamorphicFlareParticle {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  active: boolean;
  age: number;
  lifetime: number;
  startWidth: number;
  endWidth: number;
  startHeight: number;
  endHeight: number;
  baseColor: THREE.Color;
  hdrGain: number;
}

interface FireballParticle {
  mesh: THREE.Mesh<THREE.IcosahedronGeometry, THREE.ShaderMaterial>;
  active: boolean;
  delay: number;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  velocity: THREE.Vector3;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
}

interface ShockwaveParticle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
}

interface ShieldRippleParticle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  intensity: number;
}

interface TrailSprite {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  velocity: THREE.Vector3;
  angularVelocity: number;
  drag: number;
}

interface SparkInstance {
  active: boolean;
  age: number;
  lifetime: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  length: number;
  thickness: number;
  drag: number;
  baseColor: THREE.Color;
}

interface DebrisInstance {
  active: boolean;
  age: number;
  lifetime: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  scale: THREE.Vector3;
  drag: number;
  initialHeat: number;
  smokeTrailing: boolean;
  smokeTimer: number;
}

interface HexShardInstance {
  active: boolean;
  age: number;
  lifetime: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  spinAxis: THREE.Vector3;
  spinSpeed: number;
  scale: number;
  drag: number;
  baseColor: THREE.Color;
  crackleTimer: number;
}

interface FlareDecoyParticle {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  active: boolean;
  age: number;
  lifetime: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  smokeTimer: number;
  sparkTimer: number;
  seed: number;
  baseScale: number;
}

interface DeflectRingParticle {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  spinSpeed: number;
}

interface EmpBeamEffect {
  group: THREE.Group;
  coreMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  outerMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  arcLineA: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  arcLineB: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  arcPositionsA: Float32Array;
  arcPositionsB: Float32Array;
  active: boolean;
  age: number;
  lifetime: number;
  length: number;
  seed: number;
}

const MAX_POINT_LIGHTS = 4;
const MAX_COOKOFFS = 32;
const MAX_FLASHES = 36;
const MAX_ANAMORPHIC_FLARES = 36;
const MAX_FIREBALLS = 80;
const MAX_SHOCKWAVES = 48;
const MAX_SHIELD_RIPPLES = 20;
const MAX_TRAILS = 180;
const MAX_SMOKE_TRAILS = 360;
const MAX_SPARKS = 540;
const DEBRIS_TYPE_COUNT = 3;
const DEBRIS_PER_TYPE = 60;
const MAX_HEX_SHARDS = 120;
const MAX_FLARES = 24;
const MAX_DEFLECT_RINGS = 8;
const MAX_EMP_BEAMS = 6;
const EMP_ARC_SEGMENTS = 18;

// ─── Procedural GLSL Shaders (HDR tuned for ACES + UnrealBloomPass threshold ~1.18) ───

const FLASH_VERT = /* glsl */ `
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FLASH_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uHdrGain;

  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    float ndotv = clamp(dot(normalize(vViewNormal), normalize(vViewDir)), 0.0, 1.0);
    float core = pow(ndotv, 1.8);
    float hotCenter = pow(ndotv, 4.2);
    vec3 col = mix(uColor, vec3(1.0, 0.98, 0.92), hotCenter * 0.65) * uHdrGain;
    float alpha = core * uOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

const FIREBALL_VERT = /* glsl */ `
  uniform float uProgress;
  uniform float uSeed;

  varying vec3 vObjPos;
  varying vec3 vViewNormal;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  varying float vNoise;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);

    return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 3; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(17.1, 31.7, 11.3);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(position);
    vec3 seedVec = vec3(uSeed * 1.13, uSeed * 0.71, uSeed * 1.49);
    vec3 sampleP = dir * 2.15 + seedVec - dir * (uProgress * 1.35);
    float n = fbm3(sampleP);

    // Cauliflower billowing lobes swell outward as the blast expands
    float dispAmp = 0.24 + uProgress * 0.44;
    float billow = (n - 0.36) * dispAmp;
    vec3 displaced = position + normal * billow;

    vObjPos = dir;
    vNoise = n;
    vec3 bentNormal = normalize(normal + dir * billow * 0.55);
    vWorldNormal = normalize(mat3(modelMatrix) * bentNormal);

    vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
    vViewNormal = normalize(normalMatrix * bentNormal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FIREBALL_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uSeed;
  uniform vec3 uColor;
  uniform vec3 uCoreTint;
  uniform float uOpacity;

  varying vec3 vObjPos;
  varying vec3 vViewNormal;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;
  varying float vNoise;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);

    return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 3; i++) {
      v += a * noise3(p);
      p = p * 2.08 + vec3(13.7, 29.3, 7.9);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float p = clamp(uProgress, 0.0, 1.0);
    vec3 dir = normalize(vObjPos);
    vec3 seedVec = vec3(uSeed * 1.13, uSeed * 0.71, uSeed * 1.49);

    // Churning 3D procedural turbulence advecting outward
    float nHi = fbm3(dir * 3.35 + seedVec - dir * (p * 1.85));
    float n = mix(vNoise, nHi, 0.68);

    vec3 N = normalize(vViewNormal);
    vec3 V = normalize(vViewDir);
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.25);

    // Phase envelopes:
    // 0.00 - 0.22: Incandescent HDR white-gold / reactor cyan-white thermonuclear core
    // 0.22 - 0.60: Churning molten plasma fissures cracking through volcanic soot ridges
    // 0.60 - 1.00: Billowing dark-charcoal smoke with fading ember veins & organic dissolve
    float corePhase = 1.0 - smoothstep(0.06, 0.26, p);
    float plasmaPhase = smoothstep(0.04, 0.22, p) * (1.0 - smoothstep(0.42, 0.72, p));
    float emberPhase = 1.0 - smoothstep(0.56, 0.94, p);

    // Valleys of the billowing noise burn hot; raised lobes cool into volcanic soot
    float fissures = 1.0 - smoothstep(0.24, 0.64 - p * 0.14, n);
    float hotVeins = pow(1.0 - smoothstep(0.16, 0.48, n), 2.1);

    // Respect blue/cyan reactor breaches & per-lobe color temperature tint
    float blueBias = clamp(uColor.b - uColor.r, 0.0, 1.0);
    vec3 baseCore = mix(
      vec3(2.85, 2.52, 1.92),
      vec3(1.95, 2.82, 3.25),
      blueBias * 0.78
    );
    vec3 thermonuclearCore = baseCore * uCoreTint;

    vec3 moltenFissure = uColor * 2.0 + mix(vec3(0.68, 0.32, 0.08), vec3(0.35, 0.88, 1.15), blueBias) * hotVeins;

    // Sculpted dark-charcoal explosion smoke with directional lighting
    float sunDot = dot(normalize(vWorldNormal), normalize(vec3(0.45, 0.78, 0.42)));
    float smokeShade = 0.62 + 0.38 * clamp(sunDot * 0.5 + 0.5, 0.0, 1.0);
    vec3 sootRidge = vec3(0.11, 0.10, 0.11) * (0.76 + 0.54 * smokeShade) + vec3(0.04, 0.03, 0.025) * n;

    // Composite thermal evolution
    vec3 col = sootRidge;
    float moltenMask = clamp(fissures * (0.28 + plasmaPhase * 0.92) + hotVeins * plasmaPhase * 0.55, 0.0, 1.0);
    col = mix(col, moltenFissure, moltenMask);

    // Glowing dying ember veins through the dark smoke (0.60 - 1.00)
    col += uColor * 1.58 * hotVeins * emberPhase * (1.0 - corePhase) * 0.54;

    // Early blazing thermonuclear core (0.00 - 0.22)
    col = mix(col, thermonuclearCore * (0.88 + 0.32 * fissures), corePhase);

    // Hot Fresnel plasma rim during early/mid expansion
    float rimFade = 1.0 - smoothstep(0.16, 0.58, p);
    col += mix(thermonuclearCore, uColor * 2.15, 0.45) * fresnel * rimFade * 0.72;

    // Soft spherical silhouette + organic noise erosion dissolve
    float limbSoft = smoothstep(0.04, 0.40, ndotv);
    float erodeMask = smoothstep(p * 1.15 - 0.38, p * 1.15 - 0.02, n);
    float lateFade = 1.0 - smoothstep(0.64, 1.0, p);
    float alpha = uOpacity * limbSoft * mix(1.0, erodeMask, smoothstep(0.38, 0.76, p)) * lateFade;

    if (alpha < 0.012) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
  }
`;

const SHOCKWAVE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHOCKWAVE_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uSeed;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uSharpness;

  varying vec2 vUv;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * noise2(p);
      p = p * 2.07 + vec2(9.2, 14.7);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float ang = atan(p.y, p.x);
    vec2 dir = vec2(cos(ang), sin(ang));

    // Seamless radial/angular plasma turbulence (no +-PI seam)
    float turb = fbm2(dir * 3.4 + vec2(r * 3.6 - uProgress * 4.2, uSeed));
    float fine = noise2(dir * 9.0 - vec2(uProgress * 6.0, uSeed * 1.7));

    float sharp = clamp(uSharpness, 0.0, 1.0);
    float warpAmp = mix(0.145, 0.028, sharp);
    float warpedR = r + (turb - 0.5) * warpAmp * (0.45 + uProgress * 0.55);

    // Razor-thin Mach shock-ring when uSharpness -> 1, wide billowing plasma wave when -> 0
    float rimWidth = mix(mix(0.10, 0.052, uProgress), mix(0.034, 0.017, uProgress), sharp);
    float ringPos = mix(0.83, 0.89, sharp);
    float leadingRim = exp(-pow((warpedR - ringPos) / rimWidth, 2.0));

    // Trailing turbulent plasma wisps behind the shock front
    float innerWake = smoothstep(mix(0.30, 0.64, sharp), ringPos, warpedR)
      * (1.0 - smoothstep(ringPos, 0.99, warpedR))
      * (0.28 + 0.72 * turb * (0.65 + 0.35 * fine));

    float outerMask = smoothstep(1.0, mix(0.88, 0.94, sharp), r);
    float fade = pow(1.0 - uProgress, mix(1.55, 1.35, sharp)) * uOpacity * outerMask;

    vec3 machWhite = vec3(2.95, 2.85, 2.65);
    vec3 hotCrest = mix(uColor * 2.35, machWhite, pow(leadingRim, 1.8) * mix(0.56, 0.86, sharp));
    vec3 wakeCol = uColor * mix(1.62, 1.15, sharp);
    vec3 col = hotCrest * leadingRim + wakeCol * innerWake * mix(0.72, 0.24, sharp);
    if (max(col.r, max(col.g, col.b)) * fade < 0.004) discard;
    gl_FragColor = vec4(col, clamp(fade, 0.0, 1.0));
  }
`;

const SHIELD_RIPPLE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHIELD_RIPPLE_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uSeed;
  uniform vec3 uColor;
  uniform vec3 uEdgeColor;
  uniform float uIntensity;
  uniform float uHexScale;
  uniform float uDoubleRing;

  varying vec2 vUv;

  // Returns (distance-to-hex-border [0..0.5], per-cell random hash [0..1])
  vec2 hexMetrics(vec2 uv) {
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    vec2 id = uv - gv;
    vec2 q = abs(gv);
    float d = max(dot(q, normalize(vec2(1.0, 1.7320508))), q.x);
    float rnd = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
    return vec2(d, rnd);
  }

  float ringWave(float r, float center, float width) {
    return exp(-pow((r - center) / width, 2.0));
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float cs = cos(uSeed);
    float sn = sin(uSeed);
    vec2 rp = mat2(cs, -sn, sn, cs) * p;
    float ang = atan(rp.y, rp.x);

    vec2 seedShift = vec2(sin(uSeed * 2.13) * 3.7, cos(uSeed * 1.79) * 3.7);
    vec2 hm = hexMetrics(rp * uHexScale + seedShift);
    float hexLine = smoothstep(0.39, 0.485, hm.x);
    float hexCellPulse = 0.38 + 0.62 * sin(hm.y * 28.0 + uSeed * 4.3 + uProgress * 20.0);

    float ease = 1.0 - pow(1.0 - uProgress, 2.25);
    float w1 = mix(0.10, 0.90, ease);
    float width1 = mix(0.11, 0.055, uProgress);

    // Subtle chromatic dispersion across the expanding hexagonal shock rim
    float rBandR = ringWave(r - 0.022, w1, width1);
    float rBandG = ringWave(r, w1, width1);
    float rBandB = ringWave(r + 0.022, w1, width1);

    // Optional secondary concussive ring (missile / shield shatter)
    float w2 = max(0.04, w1 - 0.25);
    float ring2 = uDoubleRing * ringWave(r, w2, width1 * 1.25) * smoothstep(0.08, 0.26, uProgress);

    // Seeded unique crystalline fracture rays radiating from impact epicenter (seamless integer harmonics)
    float crackA = sin(ang * 5.0 + uSeed * 3.17 + sin(r * 9.5 + uSeed * 1.9) * 0.72);
    float crackB = sin(ang * 8.0 - uSeed * 4.83 + cos(r * 13.5 - uSeed * 2.3) * 0.85);
    float crackC = sin(ang * 3.0 + uSeed * 1.41 + r * 4.2);
    float rayA = exp(-pow(crackA / 0.13, 2.0));
    float rayB = exp(-pow(crackB / 0.11, 2.0)) * smoothstep(0.12, 0.42, r);
    float rayC = exp(-pow(crackC / 0.15, 2.0)) * (1.0 - smoothstep(0.52, 0.90, r));
    float fractureWindow = smoothstep(w1 + 0.06, w1 - 0.14, r) * (1.0 - smoothstep(0.10, 0.92, uProgress));
    float fractureRays = clamp(rayA * 0.72 + rayB * 0.60 + rayC * 0.48, 0.0, 1.35) * fractureWindow * (0.45 + 0.85 * hexLine);

    // Seeded crackling plasma arc branches leaping along the expanding wave crest
    float arcWarp = sin(ang * 11.0 + uSeed * 6.7 + uProgress * 30.0) * 0.046
                  + cos(ang * 19.0 - uSeed * 5.1 - uProgress * 38.0) * 0.026;
    float arcCore = exp(-pow((r - (w1 - 0.03 + arcWarp)) / 0.019, 2.0));
    float arcGate = smoothstep(0.28, 0.80, sin(ang * 4.0 + uSeed * 2.9 + uProgress * 14.0) * 0.5 + 0.5);
    float arcBranches = arcCore * arcGate * (0.65 + 0.85 * hexLine);

    // Impact core flash right at contact point
    float coreHot = exp(-r * r * 14.0) * (1.0 - smoothstep(0.0, 0.34, uProgress));

    // Honeycomb lattice illuminates strongly on the shockwave crests and softly inside the wake
    float insideWake = smoothstep(w1 + 0.06, w1 - 0.14, r) * (0.22 + 0.42 * hexCellPulse);
    float hexMask = hexLine * (0.45 + 1.35 * (rBandG + ring2) + 0.55 * insideWake)
                  + insideWake * 0.28 * (1.0 - hexLine);

    float outerSoft = smoothstep(1.0, 0.76, r);
    float fade = pow(1.0 - uProgress, 1.45) * outerSoft;

    vec3 chromaticRim = vec3(
      rBandR * mix(uColor.r, uEdgeColor.r, 0.65),
      rBandG * mix(uColor.g, uEdgeColor.g, 0.35),
      rBandB * mix(uColor.b, uEdgeColor.b, 0.55)
    );
    vec3 crystalWhite = mix(uEdgeColor, vec3(1.0, 0.99, 1.0), 0.76);

    vec3 col = (chromaticRim * 2.45
      + uColor * hexMask * 1.95
      + uEdgeColor * ring2 * (0.85 + 1.15 * hexLine) * 2.25
      + crystalWhite * fractureRays * 1.95
      + mix(uEdgeColor, vec3(1.0, 1.0, 1.0), 0.65) * arcBranches * 2.75
      + crystalWhite * coreHot * 2.85) * uIntensity;

    if (max(col.r, max(col.g, col.b)) * fade < 0.004) discard;
    gl_FragColor = vec4(col, clamp(fade, 0.0, 1.0));
  }
`;

const DEFLECT_RING_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DEFLECT_RING_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform float uSeed;

  varying vec2 vUv;

  float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
  }

  float hexGrid(vec2 uv) {
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    vec2 q = abs(gv);
    float d = max(dot(q, normalize(vec2(1.0, 1.7320508))), q.x);
    return smoothstep(0.41, 0.49, d);
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float rad = length(p);
    if (rad > 1.0) discard;

    // Outer hexagonal holographic shock perimeter
    float dOuter = sdHexagon(p, 0.80);
    float outerRim = exp(-pow(dOuter / 0.045, 2.0));

    // Counter-rotated inner prism hex ring
    float ang = 0.5235987 + uProgress * 0.65;
    float c = cos(ang);
    float s = sin(ang);
    vec2 ip = mat2(c, -s, s, c) * p;
    float dInner = sdHexagon(ip, 0.58);
    float innerRim = exp(-pow(dInner / 0.038, 2.0));

    // Holographic honeycomb field inside the hex frame
    float inside = 1.0 - smoothstep(-0.02, 0.05, dOuter);
    float hex = hexGrid(p * 6.5 + vec2(uSeed, -uTime * 0.8));
    float sweep = exp(-pow((rad - mix(0.18, 0.82, uProgress)) / 0.14, 2.0));

    // Chromatic prism edge shimmer
    float outerR = exp(-pow((dOuter - 0.02) / 0.045, 2.0));
    float outerB = exp(-pow((dOuter + 0.02) / 0.045, 2.0));

    float fade = pow(1.0 - uProgress, 1.55) * smoothstep(1.0, 0.88, rad);

    vec3 cyanHdr = vec3(0.42, 2.45, 3.05);
    vec3 whiteHdr = vec3(2.85, 3.15, 3.25);
    vec3 prism = vec3(outerR * 1.45, outerRim * 2.65, outerB * 3.15);

    vec3 col = prism
      + whiteHdr * (pow(outerRim, 2.4) * 0.72 + innerRim * 0.85)
      + cyanHdr * inside * (hex * (0.45 + 1.15 * sweep) + sweep * 0.25);

    if (max(col.r, max(col.g, col.b)) * fade < 0.004) discard;
    gl_FragColor = vec4(col, clamp(fade, 0.0, 1.0));
  }
`;

const EMP_BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const EMP_BEAM_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  uniform float uOpacity;
  uniform float uIsCore;
  uniform float uSeed;

  varying vec2 vUv;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.17);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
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
    float ndotv = abs(dot(normalize(vViewNormal), normalize(vViewDir)));
    float edgeSoft = pow(clamp(ndotv, 0.0, 1.0), uIsCore > 0.5 ? 0.65 : 1.45);

    float theta = vUv.x * 6.2831853;
    float axial = vUv.y * 16.0 - uTime * 34.0;

    // Counter-scrolling helical plasma bands + crackling high-freq turbulence
    float helixA = 0.5 + 0.5 * sin(axial + theta * 2.0 + uSeed);
    float helixB = 0.5 + 0.5 * sin(vUv.y * 24.0 + uTime * 22.0 - theta * 3.0);
    float turb = noise2(vec2(cos(theta) * 2.5 + uSeed, vUv.y * 14.0 - uTime * 28.0));

    float endPinch = smoothstep(0.0, 0.045, vUv.y) * smoothstep(1.0, 0.955, vUv.y);
    float plasmaMod = 0.65 + 0.35 * helixA * (0.6 + 0.4 * turb) + 0.22 * helixB;

    vec3 coreCol = vec3(2.75, 3.15, 3.45);
    vec3 sheathCol = mix(vec3(0.32, 2.25, 3.05), vec3(1.35, 0.72, 2.95), helixB * 0.45);
    vec3 col = mix(sheathCol, coreCol, uIsCore) * plasmaMod * (1.15 - uProgress * 0.35);

    float alpha = edgeSoft * endPinch * uOpacity * mix(0.62 + 0.38 * turb, 1.0, uIsCore);
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

const SPARK_VERT = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(1.0);
    #endif

    vec4 mvPos = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      mvPos = instanceMatrix * mvPos;
    #endif
    mvPos = modelViewMatrix * mvPos;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SPARK_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vLocalPos;

  void main() {
    // Taper softly toward tail (-0.5) while glowing white-hot at the leading head (+0.5)
    float along = clamp(vLocalPos.z + 0.5, 0.0, 1.0);
    float radial = length(vLocalPos.xy) * 2.0;
    float radialMask = clamp(1.0 - radial * 0.55, 0.15, 1.0);
    float headBoost = smoothstep(0.0, 0.85, along);

    float lum = max(vColor.r, max(vColor.g, vColor.b));
    if (lum < 0.004) discard;

    vec3 whiteHot = vec3(1.0, 0.96, 0.88) * lum;
    vec3 col = mix(vColor, whiteHot, headBoost * radialMask * 0.52);

    // True HDR incandescent output (> 2.4 peak) so sparks bloom cleanly above 1.18
    float shapeAlpha = clamp(radialMask * (0.35 + 0.65 * headBoost), 0.0, 1.0);
    gl_FragColor = vec4(col * 2.65, shapeAlpha);
  }
`;

const HEX_SHARD_VERT = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vLocalPos;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    vLocalPos = position;
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(0.3, 0.9, 1.0);
    #endif

    vec3 transformedNormal = normal;
    vec4 mvPos = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      mvPos = instanceMatrix * mvPos;
      transformedNormal = mat3(instanceMatrix) * transformedNormal;
    #endif
    mvPos = modelViewMatrix * mvPos;

    vViewNormal = normalize(normalMatrix * transformedNormal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const HEX_SHARD_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vLocalPos;
  varying vec3 vViewNormal;
  varying vec3 vViewDir;

  void main() {
    float lum = max(vColor.r, max(vColor.g, vColor.b));
    if (lum < 0.004) discard;

    // Bright hexagonal energy-glass bevel rim + translucent crystal interior
    float radial = length(vLocalPos.xy);
    float rim = smoothstep(0.56, 0.90, radial);

    vec3 N = normalize(vViewNormal);
    vec3 V = normalize(vViewDir);
    float ndotv = abs(dot(N, V));
    float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), 1.8);
    float glint = pow(ndotv, 5.0);

    vec3 crystalCore = vColor * (0.55 + 0.55 * glint);
    vec3 crystalRim = mix(vColor, vec3(1.0, 0.98, 1.0) * lum, 0.55) * (rim * 1.45 + fresnel * 0.95);
    vec3 hdr = (crystalCore + crystalRim) * 2.5;
    float alpha = clamp(0.42 + rim * 0.58 + fresnel * 0.35, 0.0, 1.0);

    gl_FragColor = vec4(hdr, alpha);
  }
`;

export class VFXSystem {
  private readonly root = new THREE.Group();

  // Shared lean geometries
  private readonly flashGeo = new THREE.IcosahedronGeometry(1, 2);
  private readonly fireballGeo = new THREE.IcosahedronGeometry(1, 3);
  private readonly discGeo = new THREE.PlaneGeometry(2, 2, 1, 1);
  private readonly beamCoreGeo = new THREE.CylinderGeometry(0.18, 0.18, 1, 8, 1, true);
  private readonly beamOuterGeo = new THREE.CylinderGeometry(0.66, 0.66, 1, 10, 1, true);
  private readonly sparkGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly debrisGeos: THREE.BufferGeometry[] = [];
  private readonly hexShardGeo: THREE.CylinderGeometry;

  // Procedural canvas textures
  private readonly puffTexture: THREE.Texture;
  private readonly smokeTextures: THREE.Texture[];
  private readonly anamorphicFlareTexture: THREE.Texture;
  private readonly moltenEdgeTexture: THREE.Texture;

  // Real-time dynamic HDR blast point lights + delayed secondary cook-off queue
  private readonly blastLights: BlastLight[] = [];
  private readonly pendingCookoffs: CookoffEvent[] = [];

  // Pooled effect banks
  private readonly flashes: FlashParticle[] = [];
  private readonly anamorphicFlares: AnamorphicFlareParticle[] = [];
  private readonly fireballs: FireballParticle[] = [];
  private readonly shockwaves: ShockwaveParticle[] = [];
  private readonly shieldRipples: ShieldRippleParticle[] = [];
  private readonly trails: TrailSprite[] = [];
  private readonly smokeTrails: TrailSprite[] = [];
  private readonly flares: FlareDecoyParticle[] = [];
  private readonly deflectRings: DeflectRingParticle[] = [];
  private readonly empBeams: EmpBeamEffect[] = [];

  // Single-draw-call InstancedMesh pools (including 3 sculpted metallic debris archetypes)
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkInstance[] = [];
  private readonly debrisMeshes: THREE.InstancedMesh[] = [];
  private readonly debrisHeatAttrs: THREE.InstancedBufferAttribute[] = [];
  private readonly debrisPools: DebrisInstance[][] = [];
  private readonly debrisCursors: number[] = [0, 0, 0];
  private readonly hexShardMesh: THREE.InstancedMesh;
  private readonly hexShards: HexShardInstance[] = [];

  private sparkCursor = 0;
  private hexShardCursor = 0;
  private trailCursor = 0;
  private smokeTrailCursor = 0;
  private elapsedTime = 0;

  // Pre-allocated scratch math objects (zero per-frame heap allocations)
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpTangentA = new THREE.Vector3();
  private readonly tmpTangentB = new THREE.Vector3();
  private readonly tmpBlastAxis = new THREE.Vector3();
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpSpinQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly unitX = new THREE.Vector3(1, 0, 0);
  private readonly unitY = new THREE.Vector3(0, 1, 0);
  private readonly unitZ = new THREE.Vector3(0, 0, 1);
  private readonly hiddenMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    this.root.name = 'VFXRoot';
    scene.add(this.root);

    this.puffTexture = this.createRadialGlowTexture();
    this.smokeTextures = this.createSmokeTextureSuite();
    this.anamorphicFlareTexture = this.createAnamorphicFlareTexture();
    this.moltenEdgeTexture = this.createMoltenEdgeEmissiveTexture();

    // 3 distinct sculpted metallic debris archetypes
    this.debrisGeos.push(
      this.createArmorPlateDebrisGeometry(),
      this.createWingSparDebrisGeometry(),
      this.createReactorBlockDebrisGeometry(),
    );
    this.hexShardGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.08, 6);
    this.hexShardGeo.rotateX(Math.PI * 0.5);

    // 0a. Pool 4 Real-Time Dynamic HDR Blast PointLights (zero allocations in combat)
    for (let i = 0; i < MAX_POINT_LIGHTS; i++) {
      const light = new THREE.PointLight(0xff8830, 0, 140, 1.25);
      light.visible = false;
      this.root.add(light);
      this.blastLights.push({
        light,
        active: false,
        age: 0,
        lifetime: 0.4,
        peakIntensity: 0,
        baseColor: new THREE.Color(0xff8830),
        flickerFreq: 42,
        flickerAmp: 0.25,
        seed: i * 17.3,
      });
    }

    // 0b. Pre-allocate Delayed Secondary Cook-Off Queue
    for (let i = 0; i < MAX_COOKOFFS; i++) {
      this.pendingCookoffs.push({
        active: false,
        delay: 0,
        position: new THREE.Vector3(),
        scale: 1,
        color: 0xff6b2b,
        archetype: 0,
      });
    }

    // 1. Pool HDR volumetric core flash spheres
    for (let i = 0; i < MAX_FLASHES; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: FLASH_VERT,
        fragmentShader: FLASH_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(0xffffff) },
          uOpacity: { value: 0 },
          uHdrGain: { value: 2.7 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.flashGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.root.add(mesh);
      this.flashes.push({
        mesh,
        active: false,
        age: 0,
        lifetime: 0.2,
        startScale: 1,
        endScale: 5,
        hdrGain: 2.7,
      });
    }

    // 2. Pool HDR anamorphic multi-angle flash flares
    for (let i = 0; i < MAX_ANAMORPHIC_FLARES; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.anamorphicFlareTexture,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 6;
      this.root.add(sprite);
      this.anamorphicFlares.push({
        sprite,
        material,
        active: false,
        age: 0,
        lifetime: 0.24,
        startWidth: 8,
        endWidth: 34,
        startHeight: 2.5,
        endHeight: 8,
        baseColor: new THREE.Color(0xfff1d0),
        hdrGain: 2.7,
      });
    }

    // 3. Pool Volumetric 3D-Noise GLSL Fireballs (NormalBlending for dark smoke + HDR incandescent cores)
    for (let i = 0; i < MAX_FIREBALLS; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: FIREBALL_VERT,
        fragmentShader: FIREBALL_FRAG,
        uniforms: {
          uProgress: { value: 0 },
          uSeed: { value: Math.random() * 100 },
          uColor: { value: new THREE.Color(0xff6b2b) },
          uCoreTint: { value: new THREE.Color(0xffffff) },
          uOpacity: { value: 0.95 },
        },
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
        side: THREE.FrontSide,
      });
      const mesh = new THREE.Mesh(this.fireballGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.root.add(mesh);
      this.fireballs.push({
        mesh,
        active: false,
        delay: 0,
        age: 0,
        lifetime: 0.9,
        startScale: 1,
        endScale: 11,
        baseOpacity: 0.96,
        velocity: new THREE.Vector3(),
        spinAxis: new THREE.Vector3(0, 1, 0),
        spinSpeed: 0.4,
      });
    }

    // 4. Pool Textured Turbulent GLSL Plasma & Razor Mach Shockwave Discs
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SHOCKWAVE_VERT,
        fragmentShader: SHOCKWAVE_FRAG,
        uniforms: {
          uProgress: { value: 0 },
          uSeed: { value: Math.random() * 100 },
          uColor: { value: new THREE.Color(0xffa854) },
          uOpacity: { value: 0.92 },
          uSharpness: { value: 0.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.discGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      this.root.add(mesh);
      this.shockwaves.push({
        mesh,
        active: false,
        age: 0,
        lifetime: 0.65,
        startScale: 1,
        endScale: 20,
        baseOpacity: 0.92,
      });
    }

    // 5. Pool Oriented 3D Hexagonal Shield Impact Ripple Discs
    for (let i = 0; i < MAX_SHIELD_RIPPLES; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SHIELD_RIPPLE_VERT,
        fragmentShader: SHIELD_RIPPLE_FRAG,
        uniforms: {
          uProgress: { value: 0 },
          uSeed: { value: 0 },
          uColor: { value: new THREE.Color(0x38e8ff) },
          uEdgeColor: { value: new THREE.Color(0xb8ffff) },
          uIntensity: { value: 1.0 },
          uHexScale: { value: 6.5 },
          uDoubleRing: { value: 0.0 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.discGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.root.add(mesh);
      this.shieldRipples.push({
        mesh,
        active: false,
        age: 0,
        lifetime: 0.35,
        startScale: 1.0,
        endScale: 6.0,
        intensity: 1.0,
      });
    }

    // 6. Pool Additive Glow Trail Sprites (rocket cores, fire licks, plasma wisps)
    for (let i = 0; i < MAX_TRAILS; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.puffTexture,
        color: 0xffb35c,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 4;
      this.root.add(sprite);
      this.trails.push({
        sprite,
        material,
        active: false,
        age: 0,
        lifetime: 0.5,
        startScale: 2,
        endScale: 6,
        baseOpacity: 0.65,
        velocity: new THREE.Vector3(),
        angularVelocity: 0,
        drag: 0.8,
      });
    }

    // 7. Pool 4-Variant 256x256 Sculpted Smoke & Fire Cloud Puffs
    for (let i = 0; i < MAX_SMOKE_TRAILS; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.smokeTextures[i % this.smokeTextures.length],
        color: 0xfff0d8,
        transparent: true,
        opacity: 0,
        blending: THREE.NormalBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 2;
      this.root.add(sprite);
      this.smokeTrails.push({
        sprite,
        material,
        active: false,
        age: 0,
        lifetime: 0.95,
        startScale: 2.2,
        endScale: 7.5,
        baseOpacity: 0.85,
        velocity: new THREE.Vector3(),
        angularVelocity: 0,
        drag: 0.9,
      });
    }

    // 8. Pool Top Gun / Ace Combat Magnesium Countermeasure Flares
    for (let i = 0; i < MAX_FLARES; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.anamorphicFlareTexture,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 6;
      this.root.add(sprite);
      this.flares.push({
        sprite,
        material,
        active: false,
        age: 0,
        lifetime: 1.8,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        smokeTimer: 0,
        sparkTimer: 0,
        seed: Math.random() * 100,
        baseScale: 5.5,
      });
    }

    // 9. Single Draw-Call HDR Incandescent Sparks & Plasma Streaks
    const sparkMat = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 5;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const black = new THREE.Color(0x000000);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, this.hiddenMat);
      this.sparkMesh.setColorAt(i, black);
      this.sparks.push({
        active: false,
        age: 0,
        lifetime: 0.6,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        length: 2.5,
        thickness: 0.22,
        drag: 1.8,
        baseColor: new THREE.Color(0xffb454),
      });
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.sparkMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.sparkMesh);

    // 10. 3 Distinct Sculpted Metallic Hull Debris Archetypes (60 each = 180 total)
    //     with Per-Instance Blackbody Molten-Edge Cooling (white-orange -> cherry-red -> gunmetal)
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x3a4048,
      roughness: 0.44,
      metalness: 0.86,
      emissive: 0xffffff,
      emissiveMap: this.moltenEdgeTexture,
      emissiveIntensity: 1.0,
    });
    debrisMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aHeat;
          varying float vHeat;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vHeat = aHeat;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vHeat;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float heat = clamp(vHeat, 0.0, 1.0);
          vec3 cherryCol = mix(vec3(0.0), vec3(1.25, 0.14, 0.02), smoothstep(0.04, 0.40, heat));
          vec3 moltenCol = mix(cherryCol, vec3(2.85, 0.92, 0.16), smoothstep(0.36, 0.76, heat));
          vec3 blazingCol = mix(moltenCol, vec3(3.55, 2.65, 1.45), smoothstep(0.74, 1.0, heat));
          totalEmissiveRadiance *= blazingCol;`,
        );
    };
    debrisMat.customProgramCacheKey = () => 'wing_debris_molten_cooling_v1';

    const gunmetalTints = [0xffffff, 0xdce2ea, 0xb8c2ce, 0xeef2f7, 0x9aa4b2, 0xcbd3dc];
    for (let typeIdx = 0; typeIdx < DEBRIS_TYPE_COUNT; typeIdx++) {
      const geo = this.debrisGeos[typeIdx];
      const heatArray = new Float32Array(DEBRIS_PER_TYPE);
      const heatAttr = new THREE.InstancedBufferAttribute(heatArray, 1);
      heatAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aHeat', heatAttr);
      this.debrisHeatAttrs.push(heatAttr);

      const mesh = new THREE.InstancedMesh(geo, debrisMat, DEBRIS_PER_TYPE);
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

      const pool: DebrisInstance[] = [];
      for (let i = 0; i < DEBRIS_PER_TYPE; i++) {
        mesh.setMatrixAt(i, this.hiddenMat);
        this.tmpColor.setHex(gunmetalTints[(i + typeIdx * 2) % gunmetalTints.length]);
        mesh.setColorAt(i, this.tmpColor);
        pool.push({
          active: false,
          age: 0,
          lifetime: 1.8,
          position: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          quaternion: new THREE.Quaternion(),
          spinAxis: new THREE.Vector3(0, 1, 0),
          spinSpeed: 8,
          scale: new THREE.Vector3(1, 1, 1),
          drag: 0.65,
          initialHeat: 1.0,
          smokeTrailing: false,
          smokeTimer: 0,
        });
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      this.root.add(mesh);
      this.debrisMeshes.push(mesh);
      this.debrisPools.push(pool);
    }

    // 11. Single Draw-Call Shield Shatter Hexagonal Energy-Glass Shards
    const hexShardMat = new THREE.ShaderMaterial({
      vertexShader: HEX_SHARD_VERT,
      fragmentShader: HEX_SHARD_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.hexShardMesh = new THREE.InstancedMesh(this.hexShardGeo, hexShardMat, MAX_HEX_SHARDS);
    this.hexShardMesh.frustumCulled = false;
    this.hexShardMesh.renderOrder = 5;
    this.hexShardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < MAX_HEX_SHARDS; i++) {
      this.hexShardMesh.setMatrixAt(i, this.hiddenMat);
      this.hexShardMesh.setColorAt(i, black);
      this.hexShards.push({
        active: false,
        age: 0,
        lifetime: 0.9,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        spinAxis: new THREE.Vector3(0, 1, 0),
        spinSpeed: 9,
        scale: 1,
        drag: 1.6,
        baseColor: new THREE.Color(0x38e8ff),
        crackleTimer: 0,
      });
    }
    this.hexShardMesh.instanceMatrix.needsUpdate = true;
    if (this.hexShardMesh.instanceColor) {
      this.hexShardMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.hexShardMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.hexShardMesh);

    // 12. Pool Holographic Hex-Prism Perfect Deflect Shock-Wave Discs
    for (let i = 0; i < MAX_DEFLECT_RINGS; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: DEFLECT_RING_VERT,
        fragmentShader: DEFLECT_RING_FRAG,
        uniforms: {
          uProgress: { value: 0 },
          uTime: { value: 0 },
          uSeed: { value: Math.random() * 20 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.discGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.root.add(mesh);
      this.deflectRings.push({
        mesh,
        active: false,
        age: 0,
        lifetime: 0.44,
        startScale: 2.0,
        endScale: 16.5,
        spinSpeed: 2.2,
      });
    }

    // 13. Pool Piercing EMP Rail-Lance Beams (Turbulent HDR GLSL cylinder + dual counter-twisting arcs)
    for (let i = 0; i < MAX_EMP_BEAMS; i++) {
      const group = new THREE.Group();

      const coreMat = new THREE.ShaderMaterial({
        vertexShader: EMP_BEAM_VERT,
        fragmentShader: EMP_BEAM_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uProgress: { value: 0 },
          uOpacity: { value: 0 },
          uIsCore: { value: 1.0 },
          uSeed: { value: i * 1.91 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const outerMat = new THREE.ShaderMaterial({
        vertexShader: EMP_BEAM_VERT,
        fragmentShader: EMP_BEAM_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uProgress: { value: 0 },
          uOpacity: { value: 0 },
          uIsCore: { value: 0.0 },
          uSeed: { value: i * 2.37 + 0.7 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const coreMesh = new THREE.Mesh(this.beamCoreGeo, coreMat);
      const outerMesh = new THREE.Mesh(this.beamOuterGeo, outerMat);
      coreMesh.frustumCulled = false;
      outerMesh.frustumCulled = false;
      coreMesh.renderOrder = 5;
      outerMesh.renderOrder = 4;

      const arcPositionsA = new Float32Array((EMP_ARC_SEGMENTS + 1) * 3);
      const arcGeoA = new THREE.BufferGeometry();
      arcGeoA.setAttribute('position', new THREE.BufferAttribute(arcPositionsA, 3));
      const arcMatA = new THREE.LineBasicMaterial({
        color: new THREE.Color(0xaef8ff).multiplyScalar(2.5),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const arcLineA = new THREE.Line(arcGeoA, arcMatA);
      arcLineA.frustumCulled = false;
      arcLineA.renderOrder = 6;

      const arcPositionsB = new Float32Array((EMP_ARC_SEGMENTS + 1) * 3);
      const arcGeoB = new THREE.BufferGeometry();
      arcGeoB.setAttribute('position', new THREE.BufferAttribute(arcPositionsB, 3));
      const arcMatB = new THREE.LineBasicMaterial({
        color: new THREE.Color(0xc28cff).multiplyScalar(2.4),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const arcLineB = new THREE.Line(arcGeoB, arcMatB);
      arcLineB.frustumCulled = false;
      arcLineB.renderOrder = 6;

      group.add(outerMesh);
      group.add(coreMesh);
      group.add(arcLineA);
      group.add(arcLineB);
      group.visible = false;
      group.frustumCulled = false;
      this.root.add(group);

      this.empBeams.push({
        group,
        coreMesh,
        outerMesh,
        arcLineA,
        arcLineB,
        arcPositionsA,
        arcPositionsB,
        active: false,
        age: 0,
        lifetime: 0.3,
        length: 1,
        seed: Math.random() * 50,
      });
    }
  }

  public spawnExplosion(pos: THREE.Vector3, scale = 1, color = 0xff6b2b): void {
    const s = Math.max(0.35, scale);

    // Randomize explosion character archetype so no two blasts ever look identical:
    // 0 = Fuel-Rich Billowing Inferno
    // 1 = Reactor-Core Blue-White Flash Breach
    // 2 = Asymmetric Directional Plasma Jet
    // 3 = Fragmentation Shrapnel Burst
    const inputIsCyan = (color & 0xff) > ((color >> 16) & 0xff) + 40;
    const archetype = inputIsCyan && Math.random() < 0.65 ? 1 : Math.floor(Math.random() * 4);

    // Pick a random primary blast axis for asymmetric lobes, jets, and tilted shockwaves
    this.randomUnitVector(this.tmpBlastAxis);
    const refAxis = Math.abs(this.tmpBlastAxis.y) < 0.9 ? this.unitY : this.unitX;
    this.tmpTangentA.crossVectors(refAxis, this.tmpBlastAxis).normalize();
    this.tmpTangentB.crossVectors(this.tmpBlastAxis, this.tmpTangentA).normalize();

    const isReactor = archetype === 1;
    const isJet = archetype === 2;
    const isFrag = archetype === 3;

    // 1. Real-Time Dynamic HDR Blast PointLight (flickering light onto wings, hulls & asteroids)
    const lightColor = isReactor
      ? (Math.random() < 0.55 ? 0x6eeeff : 0xa8d8ff)
      : (archetype === 0 ? 0xff7a22 : 0xff8e34);
    const blastLightIntensity = (22 + Math.random() * 4.5) * Math.min(1.65, Math.pow(s, 0.55));
    this.activateBlastLight(
      pos,
      lightColor,
      blastLightIntensity,
      140,
      0.62 + s * 0.16 + Math.random() * 0.14,
      36 + Math.random() * 24,
      0.28 + Math.random() * 0.12,
    );

    // 2. Multi-Angle Anamorphic Lens Flare + Soft Volumetric Thermonuclear Core Flash
    const flareTilt = (Math.random() - 0.5) * (isJet ? 1.25 : 0.62);
    const flareAspect = 0.85 + Math.random() * 0.42;
    const flareColor = isReactor
      ? (Math.random() < 0.5 ? 0x9cf8ff : 0xe4fcff)
      : (color === 0xff6b2b ? (Math.random() < 0.5 ? 0xfff0cc : 0xffd594) : color);
    this.activateAnamorphicFlare(
      pos,
      flareColor,
      (9.5 + Math.random() * 3.0) * s * flareAspect,
      (34 + Math.random() * 10) * s * flareAspect,
      (2.2 + Math.random() * 0.9) * s,
      (6.4 + Math.random() * 2.6) * s,
      0.21 + s * 0.045 + Math.random() * 0.04,
      isReactor || isFrag ? 2.95 : 2.75,
      flareTilt,
    );
    // Subtle secondary angled anamorphic cross-glare on reactor breaches or large detonations
    if (isReactor || s >= 1.45) {
      this.activateAnamorphicFlare(
        pos,
        isReactor ? 0x68d4ff : 0xffb866,
        5.5 * s,
        20 * s,
        1.4 * s,
        4.2 * s,
        0.16 + s * 0.03,
        2.35,
        flareTilt + (Math.random() < 0.5 ? 1 : -1) * (0.45 + Math.random() * 0.55),
      );
    }
    this.activateFlash(
      pos,
      isReactor ? 0xd8fbff : 0xfff5d8,
      (1.4 + Math.random() * 0.4) * s,
      (isFrag ? 10.6 : 9.0 + Math.random() * 1.8) * s,
      0.19 + s * 0.035,
      isReactor ? 3.05 : 2.85,
    );

    // 3. Asymmetric 4-6 Lobe Staggered Volumetric 3D-Noise GLSL Fireball Cluster
    const lobeCount = 4 + Math.floor(Math.random() * 3); // 4, 5, or 6 lobes
    const warmPalette = [color, 0xff5418, 0xff8224, 0xd93a14, 0xffae38];
    const reactorPalette = [0x4beeff, 0x8ef7ff, 0x389cff, 0xff9c38, color];
    for (let i = 0; i < lobeCount; i++) {
      const isPrimary = i === 0;
      const scaleMult = isPrimary
        ? 1.05 + Math.random() * 0.35
        : 0.60 + Math.random() * 0.78;

      // Directional asymmetric offset & ejection velocity along random blastAxis
      if (isPrimary) {
        this.tmpPos.copy(pos);
        this.tmpDir.copy(this.tmpBlastAxis).multiplyScalar((Math.random() - 0.5) * 3.5);
      } else {
        const axialSign = isJet ? (i % 2 === 0 ? 1 : -0.65) : (Math.random() < 0.5 ? 1 : -1);
        const axialMag = isJet ? (1.6 + Math.random() * 3.2) : (0.55 + Math.random() * 2.1);
        const radialAng = Math.random() * Math.PI * 2;
        const radialMag = (isJet ? 0.55 + Math.random() * 1.15 : 0.9 + Math.random() * 2.1) * s;

        this.tmpOffset
          .set(0, 0, 0)
          .addScaledVector(this.tmpBlastAxis, axialSign * axialMag * s)
          .addScaledVector(this.tmpTangentA, Math.cos(radialAng) * radialMag)
          .addScaledVector(this.tmpTangentB, Math.sin(radialAng) * radialMag);
        this.tmpPos.copy(pos).add(this.tmpOffset);

        const ejectSpeed = (isJet ? 9.5 + Math.random() * 11.5 : 3.2 + Math.random() * 6.8) * Math.sqrt(s);
        this.tmpDir.copy(this.tmpOffset).normalize().multiplyScalar(ejectSpeed);
        this.tmpDir.y += 1.2 + Math.random() * 1.8;
      }

      // Per-lobe color-temperature shifts
      let lobeColor: number;
      let coreTintHex: number;
      if (isReactor && (isPrimary || i <= 2)) {
        lobeColor = reactorPalette[i % reactorPalette.length];
        coreTintHex = i === 0 ? 0xc8fbff : 0xe4fdff;
      } else if (archetype === 0) {
        // Fuel-rich deep crimson-orange -> warm white-gold inferno
        lobeColor = warmPalette[i % warmPalette.length];
        coreTintHex = i % 2 === 0 ? 0xffe4b8 : 0xffb88c;
      } else {
        lobeColor = i === 0 ? color : warmPalette[(i + Math.floor(Math.random() * 3)) % warmPalette.length];
        coreTintHex = i % 3 === 0 ? 0xfff6dd : i % 3 === 1 ? 0xffd2a8 : 0xffe8c2;
      }

      const startDelay = isPrimary ? 0 : (0.015 + i * 0.018 + Math.random() * 0.025);
      const baseEnd = (archetype === 0 ? 11.8 : isFrag ? 9.2 : 10.6) * scaleMult * s;
      const life = (archetype === 0 ? 0.92 : isFrag ? 0.68 : 0.80) + s * 0.14 + Math.random() * 0.24;

      this.activateFireball(
        this.tmpPos,
        this.jitterColorHex(lobeColor, (Math.random() - 0.5) * 0.14, 0.06),
        (1.25 + Math.random() * 0.55) * scaleMult * s,
        baseEnd,
        life,
        isPrimary ? 0.98 : 0.80 + Math.random() * 0.15,
        this.tmpDir,
        startDelay,
        coreTintHex,
      );
    }

    // 4. Dual Asymmetric Shockwaves:
    //    (A) Crisp razor-thin white-hot Mach shock-ring
    const machColor = isReactor ? 0xc8f8ff : 0xfff2d6;
    this.activateShockwave(
      pos,
      machColor,
      (1.3 + Math.random() * 0.5) * s,
      (23 + Math.random() * 8.5) * s,
      (0.32 + s * 0.075 + Math.random() * 0.08),
      0.98,
      0.95,
    );
    //    (B) Slower, differently-tilted turbulent amber/cyan-plasma pressure wave
    const waveColor = isReactor ? 0x38e2ff : (archetype === 0 ? 0xff7b28 : color);
    this.activateShockwave(
      pos,
      this.jitterColorHex(waveColor, (Math.random() - 0.5) * 0.12, 0.05),
      (1.5 + Math.random() * 0.6) * s,
      (16.5 + Math.random() * 6.5) * s,
      (0.58 + s * 0.14 + Math.random() * 0.14),
      0.92,
      0.08 + Math.random() * 0.16,
    );

    // 5. 3-Archetype Sculpted Metallic Hull Debris + 3-5 Smoke-Trailing Hero Wreckage Shards
    const baseDebris = isFrag ? 16 + s * 9 : 11 + s * 7;
    const debrisCount = Math.min(34, Math.max(9, Math.round(baseDebris)));
    const heroSmokeCount = s >= 0.7 ? 3 + Math.floor(Math.random() * 3) : 1; // 3-5 hero shards on real blasts

    for (let i = 0; i < debrisCount; i++) {
      const isHero = i < heroSmokeCount;
      if (isJet && i % 2 === 0) {
        // Biased directional shrapnel jet along blastAxis
        this.hemisphereVector(
          this.tmpBlastAxis,
          this.tmpTangentA,
          this.tmpTangentB,
          0.35 + Math.random() * 0.45,
          this.tmpDir,
        );
        if (Math.random() < 0.35) this.tmpDir.negate();
      } else {
        this.randomUnitVector(this.tmpDir);
      }

      const speedMult = isFrag ? 1.25 : isHero ? 0.88 : 1.0;
      const speed = (22 + Math.random() * 62) * Math.sqrt(s) * speedMult;
      const baseSize = (isHero ? 0.68 + Math.random() * 0.62 : 0.36 + Math.random() * 0.66)
        * Math.min(2.1, Math.pow(s, 0.72));
      const shapeIdx = i % DEBRIS_TYPE_COUNT;

      // Shape-tailored proportions (0=curved armor plate, 1=snapped wing-spar beam, 2=chunky reactor block)
      let sx = baseSize;
      let sy = baseSize;
      let sz = baseSize;
      if (shapeIdx === 0) {
        sx = baseSize * (0.9 + Math.random() * 0.65);
        sy = baseSize * (0.55 + Math.random() * 0.35);
        sz = baseSize * (0.8 + Math.random() * 0.6);
      } else if (shapeIdx === 1) {
        sx = baseSize * (1.15 + Math.random() * 0.85);
        sy = baseSize * (0.48 + Math.random() * 0.32);
        sz = baseSize * (0.52 + Math.random() * 0.32);
      } else {
        sx = baseSize * (0.72 + Math.random() * 0.55);
        sy = baseSize * (0.68 + Math.random() * 0.52);
        sz = baseSize * (0.72 + Math.random() * 0.55);
      }

      this.activateDebris(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        sx,
        sy,
        sz,
        (isHero ? 1.85 + Math.random() * 1.15 : 1.15 + Math.random() * 1.25),
        isHero ? 0.34 + Math.random() * 0.22 : 0.48 + Math.random() * 0.45,
        shapeIdx,
        isHero,
        isHero ? 1.0 : 0.78 + Math.random() * 0.22,
      );
    }

    // 6. High-Velocity HDR Incandescent Plasma Sparks
    const sparkCount = Math.min(36, Math.max(16, Math.round((isFrag ? 24 : 18) + s * 7)));
    for (let i = 0; i < sparkCount; i++) {
      if (isJet && i < sparkCount * 0.6) {
        this.hemisphereVector(this.tmpBlastAxis, this.tmpTangentA, this.tmpTangentB, 0.42, this.tmpDir);
        if (i % 3 === 0) this.tmpDir.negate();
      } else {
        this.randomUnitVector(this.tmpDir);
      }
      const speed = (isFrag ? 42 + Math.random() * 92 : 30 + Math.random() * 78) * Math.sqrt(s);
      const sparkColor = isReactor
        ? (i % 3 === 0 ? 0xffffff : i % 2 === 0 ? 0x62f2ff : 0x8d82ff)
        : (i % 3 === 0 ? 0xfff4cf : i % 4 === 0 ? 0xffb347 : color);
      this.activateSpark(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        (2.2 + Math.random() * (isFrag ? 5.2 : 4.2)) * Math.min(2.0, s),
        (0.14 + Math.random() * 0.22) * Math.min(1.8, s),
        0.44 + Math.random() * 0.58,
        1.25 + Math.random() * 0.65,
        sparkColor,
      );
    }

    // 7. Billowing 4-Variant Post-Explosion Sculpted Smoke Puffs
    const smokeCount = Math.min(10, Math.max(5, Math.round((archetype === 0 ? 6 : 4) + s * 1.8)));
    for (let i = 0; i < smokeCount; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, (1.2 + Math.random() * 3.0) * s);
      const smokeTone = i % 3 === 0 ? 0x26201f : i % 3 === 1 ? 0x3b322e : 0x4b423d;
      const variant = i === 0 ? 0 : i === 1 ? 3 : -1;
      this.activateSmokeTrail(
        this.tmpPos,
        smokeTone,
        (3.2 + Math.random() * 1.2) * s,
        (11.0 + Math.random() * 5.8) * s,
        1.30 + Math.random() * 0.78,
        archetype === 0 ? 0.86 : 0.76,
        this.tmpDir.x * (6.5 + Math.random() * 4.5) * s,
        this.tmpDir.y * (6.5 + Math.random() * 4.0) * s + (2.5 + Math.random() * 2.5) * s,
        this.tmpDir.z * (6.5 + Math.random() * 4.5) * s,
        1.05 + Math.random() * 0.35,
        variant,
      );
    }

    // 8. Residual Incandescent Ember Glow Wisps
    const glowCount = Math.min(5, Math.max(2, Math.round(2.4 * s)));
    for (let i = 0; i < glowCount; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, (1.1 + Math.random() * 2.5) * s);
      this.activateTrail(
        this.tmpPos,
        isReactor && i % 2 === 0 ? 0x56ecff : color,
        (3.4 + Math.random() * 1.2) * s,
        (9.5 + Math.random() * 3.2) * s,
        0.42 + Math.random() * 0.26,
        0.56,
        this.tmpDir.x * 8.5 * s,
        this.tmpDir.y * 8.5 * s,
        this.tmpDir.z * 8.5 * s,
        1.65,
      );
    }

    // 9. Delayed Secondary Cook-Off Micro-Detonations (fuel / ordnance cooking off 0.14s-0.42s later!)
    if (s >= 0.9) {
      const cookoffCount = s >= 1.85
        ? 2 + (Math.random() < 0.65 ? 1 : 0)
        : 1 + (Math.random() < 0.62 ? 1 : 0);
      for (let i = 0; i < cookoffCount; i++) {
        this.randomUnitVector(this.tmpDir);
        const offsetDist = (2.1 + Math.random() * 4.0) * Math.min(2.2, s);
        this.tmpPos.copy(pos).addScaledVector(this.tmpDir, offsetDist);
        const delay = 0.14 + i * 0.095 + Math.random() * 0.09;
        const cookColor = isReactor && i === 0
          ? 0x58eeff
          : (i % 2 === 0 ? 0xff7824 : 0xffaa38);
        this.scheduleCookoff(
          this.tmpPos,
          delay,
          (0.42 + Math.random() * 0.28) * Math.min(1.65, s),
          cookColor,
          archetype,
        );
      }
    }
  }

  public spawnImpactSparks(pos: THREE.Vector3, color = 0x62efff, count = 10): void {
    const n = Math.max(4, Math.min(26, count));

    // Crisp HDR volumetric flash pop on hit
    this.activateFlash(pos, color, 0.55 + Math.random() * 0.25, 3.0 + Math.random() * 1.0, 0.11 + Math.random() * 0.03, 2.55);

    if (n >= 14) {
      this.activateBlastLight(pos, color, 6.8 + Math.random() * 2.2, 42, 0.18 + Math.random() * 0.06, 48, 0.22);
    }

    // Biased ricochet hemisphere so sparks fan organically
    this.randomUnitVector(this.tmpNormal);
    const refAxis = Math.abs(this.tmpNormal.y) < 0.9 ? this.unitY : this.unitX;
    this.tmpTangentA.crossVectors(refAxis, this.tmpNormal).normalize();
    this.tmpTangentB.crossVectors(this.tmpNormal, this.tmpTangentA).normalize();

    for (let i = 0; i < n; i++) {
      if (i % 3 !== 0) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.08, this.tmpDir);
      } else {
        this.randomUnitVector(this.tmpDir);
      }
      const speed = 22 + Math.random() * 58;
      const col = i % 4 === 0 ? 0xffffff : this.jitterColorHex(color, (Math.random() - 0.5) * 0.15, 0.06);
      this.activateSpark(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        1.3 + Math.random() * 2.6,
        0.10 + Math.random() * 0.14,
        0.20 + Math.random() * 0.26,
        1.9 + Math.random() * 1.0,
        col,
      );
    }

    // Heavy impacts kick off a few hot cooling metallic debris chips across all 3 archetypes
    if (n >= 16) {
      for (let i = 0; i < 4; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 18 + Math.random() * 36;
        const sz = 0.26 + Math.random() * 0.36;
        this.activateDebris(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          sz * (0.9 + Math.random() * 0.45),
          sz * (0.5 + Math.random() * 0.35),
          sz * (0.75 + Math.random() * 0.45),
          0.85 + Math.random() * 0.72,
          0.65 + Math.random() * 0.25,
          -1,
          false,
          0.65 + Math.random() * 0.35,
        );
      }
    }
  }

  public spawnLaserImpact(pos: THREE.Vector3, color = 0x38e8ff, isShieldHit = false): void {
    // Build a unique random ricochet fan axis so rapid bursts never look copy-pasted
    this.randomUnitVector(this.tmpNormal);
    const refAxis = Math.abs(this.tmpNormal.y) < 0.9 ? this.unitY : this.unitX;
    this.tmpTangentA.crossVectors(refAxis, this.tmpNormal).normalize();
    this.tmpTangentB.crossVectors(this.tmpNormal, this.tmpTangentA).normalize();

    const tempRoll = Math.random();
    const flareColor = isShieldHit
      ? (tempRoll < 0.45 ? 0x8cf4ff : tempRoll < 0.78 ? color : 0xb596ff)
      : (tempRoll < 0.5 ? 0xfff0c4 : 0xffca72);

    // 1. Dynamic real-time PointLight flicker on nearby armor/wings/asteroids
    const lightCol = isShieldHit
      ? (tempRoll < 0.5 ? 0x4ee6ff : 0x8670ff)
      : (tempRoll < 0.5 ? 0xffb242 : 0xff8c2e);
    this.activateBlastLight(
      pos,
      lightCol,
      7.4 + Math.random() * 2.2,
      38,
      0.15 + Math.random() * 0.07,
      54 + Math.random() * 28,
      0.32,
    );

    // 2. Randomized-angle HDR anamorphic glint + tight volumetric flash pop
    const flareScale = 0.82 + Math.random() * 0.44;
    this.activateAnamorphicFlare(
      pos,
      flareColor,
      2.0 * flareScale,
      (7.5 + Math.random() * 4.2) * flareScale,
      (0.55 + Math.random() * 0.32) * flareScale,
      (1.7 + Math.random() * 1.1) * flareScale,
      0.12 + Math.random() * 0.05,
      2.55 + Math.random() * 0.3,
      (Math.random() - 0.5) * 1.15,
    );
    this.activateFlash(
      pos,
      isShieldHit ? 0xc8ffff : 0xfff4d6,
      0.45 + Math.random() * 0.25,
      2.4 + Math.random() * 1.2,
      0.09 + Math.random() * 0.04,
      2.65,
    );

    // 3. Tilted mini plasma-spatter shock-ring with randomized sharpness & scale
    this.activateShockwave(
      pos,
      isShieldHit ? this.jitterColorHex(color, (Math.random() - 0.5) * 0.25, 0.05) : (Math.random() < 0.5 ? 0xffb84d : 0xff8232),
      0.42 + Math.random() * 0.3,
      3.0 + Math.random() * 2.1,
      0.17 + Math.random() * 0.09,
      0.86,
      0.35 + Math.random() * 0.6,
    );

    // 4. Biased ricochet cone spray of 10-16 HDR velocity-stretched sparks with varied geometry & color temp
    const sparkCount = 10 + Math.floor(Math.random() * 7); // 10-16 sparks
    const coneBias = 0.22 + Math.random() * 0.42;

    if (isShieldHit) {
      // Unique seeded mini electric cyan/violet hex ripple
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        tempRoll < 0.5 ? 0xa8ffff : 0xc0a0ff,
        0.55 + Math.random() * 0.22,
        3.2 + Math.random() * 1.2,
        0.19 + Math.random() * 0.08,
        1.18,
        5.4 + Math.random() * 2.0,
        0.0,
      );

      for (let i = 0; i < sparkCount; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, coneBias * 0.7, this.tmpDir);
        const speed = 24 + Math.random() * 58;
        const r = Math.random();
        const col = r < 0.24 ? 0xffffff
          : r < 0.52 ? 0x9cf8ff
          : r < 0.74 ? 0x8b72ff
          : this.jitterColorHex(color, (Math.random() - 0.5) * 0.18, 0.06);
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.15 + Math.random() * 2.6,
          0.08 + Math.random() * 0.13,
          0.15 + Math.random() * 0.22,
          2.0 + Math.random() * 1.3,
          col,
        );
      }
    } else {
      // Hull hit: ricochet fan of blue-violet <-> cyan-white <-> molten-gold sparks
      for (let i = 0; i < sparkCount; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, coneBias, this.tmpDir);
        const speed = 22 + Math.random() * 62;
        const r = Math.random();
        const col = r < 0.26 ? 0xfff6d8
          : r < 0.62 ? 0xffb43b
          : r < 0.82 ? 0xff7b28
          : (r < 0.92 ? 0xaef6ff : color);
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.2 + Math.random() * 2.8,
          0.09 + Math.random() * 0.13,
          0.18 + Math.random() * 0.26,
          1.6 + Math.random() * 1.2,
          col,
        );
      }

      // Randomized glowing micro-slag droplets (heavier, stubbier, lower drag molten beads)
      const slagCount = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < slagCount; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.15, this.tmpDir);
        const speed = 11 + Math.random() * 19;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed - 3.5,
          this.tmpDir.z * speed,
          0.55 + Math.random() * 0.65,
          0.18 + Math.random() * 0.10,
          0.32 + Math.random() * 0.26,
          0.85 + Math.random() * 0.35,
          i === 0 ? 0xffe49e : 0xff6e18,
        );
      }

      // Occasional tiny molten hull armor micro-chip peeling off
      if (Math.random() < 0.52) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.2, this.tmpDir);
        const chipSp = 15 + Math.random() * 24;
        const sz = 0.18 + Math.random() * 0.22;
        this.activateDebris(
          pos,
          this.tmpDir.x * chipSp,
          this.tmpDir.y * chipSp,
          this.tmpDir.z * chipSp,
          sz * 1.15,
          sz * 0.55,
          sz * 0.9,
          0.65 + Math.random() * 0.45,
          0.65,
          -1,
          false,
          0.88,
        );
      }

      // Occasional scorched armor smoke puff drifting off the impact site
      if (Math.random() < 0.78) {
        const smokeVariant = Math.random() < 0.55 ? 1 : 3;
        this.activateSmokeTrail(
          pos,
          Math.random() < 0.5 ? 0x262120 : 0x38302c,
          0.75 + Math.random() * 0.55,
          2.9 + Math.random() * 1.9,
          0.42 + Math.random() * 0.26,
          0.68 + Math.random() * 0.12,
          this.tmpNormal.x * 3.8 + (Math.random() - 0.5) * 3.2,
          this.tmpNormal.y * 3.8 + 1.2 + Math.random() * 2.2,
          this.tmpNormal.z * 3.8 + (Math.random() - 0.5) * 3.2,
          1.25 + Math.random() * 0.35,
          smokeVariant,
        );
      }
    }
  }

  public spawnShieldImpact(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    color = 0x38e8ff,
    isBreak = false,
    kind: ShieldImpactKind = 'laser',
  ): void {
    this.tmpNormal.copy(normal);
    if (this.tmpNormal.lengthSq() < 0.0001) {
      this.tmpNormal.set(0, 0, 1);
    } else {
      this.tmpNormal.normalize();
    }

    // Build orthonormal tangent basis for hemisphere-biased impact spray
    const refAxis = Math.abs(this.tmpNormal.y) < 0.9 ? this.unitY : this.unitX;
    this.tmpTangentA.crossVectors(refAxis, this.tmpNormal).normalize();
    this.tmpTangentB.crossVectors(this.tmpNormal, this.tmpTangentA).normalize();

    const scaleJitter = 0.9 + Math.random() * 0.22;
    const hexJitter = 0.88 + Math.random() * 0.24;

    // Weapon-tailored oriented 3D hex-ripple disc, dynamic light, flash & spark burst
    if (kind === 'missile') {
      this.activateBlastLight(pos, 0xffaa38, 13.5, 65, 0.38, 48, 0.26);
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xffaa33,
        2.0 * scaleJitter,
        12.5 * scaleJitter,
        0.55,
        1.48,
        9.0 * hexJitter,
        1.0,
      );
      this.activateAnamorphicFlare(pos, 0xffd27a, 6.5, 24.0, 1.8, 5.2, 0.24, 2.75, (Math.random() - 0.5) * 0.55);
      this.activateFlash(pos, 0xffe4a8, 1.2, 6.2, 0.19, 2.75);

      for (let i = 0; i < 22; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.22, this.tmpDir);
        const speed = 30 + Math.random() * 68;
        const col = i % 3 === 0 ? 0xffb342 : i % 4 === 0 ? 0xffffff : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          2.0 + Math.random() * 3.0,
          0.16 + Math.random() * 0.14,
          0.32 + Math.random() * 0.28,
          2.0,
          col,
        );
      }
    } else if (kind === 'emp') {
      this.activateBlastLight(pos, 0x9866ff, 14.0, 65, 0.42, 64, 0.34);
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xb45cff,
        1.5 * scaleJitter,
        9.5 * scaleJitter,
        0.52,
        1.38,
        8.2 * hexJitter,
        0.55,
      );
      this.activateAnamorphicFlare(pos, 0x9cf0ff, 5.0, 18.0, 1.3, 3.8, 0.2, 2.65, (Math.random() - 0.5) * 0.7);
      this.activateFlash(pos, 0xb894ff, 1.0, 5.0, 0.17, 2.6);
      this.spawnStunSparks(pos);

      for (let i = 0; i < 14; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.12, this.tmpDir);
        const speed = 26 + Math.random() * 54;
        const col = i % 3 === 0 ? 0xc074ff : i % 4 === 0 ? 0xffffff : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          2.2 + Math.random() * 2.8,
          0.13 + Math.random() * 0.1,
          0.18 + Math.random() * 0.2,
          3.1,
          col,
        );
      }
    } else if (kind === 'torpedo') {
      this.activateBlastLight(pos, 0xff3b78, 13.0, 65, 0.36, 46, 0.24);
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xff2b75,
        1.45 * scaleJitter,
        8.5 * scaleJitter,
        0.45,
        1.35,
        7.5 * hexJitter,
        0.45,
      );
      this.activateAnamorphicFlare(pos, 0xff5a96, 4.8, 17.5, 1.4, 4.2, 0.2, 2.7, (Math.random() - 0.5) * 0.6);
      this.activateFlash(pos, 0xff70a8, 0.95, 4.8, 0.16, 2.65);

      for (let i = 0; i < 16; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.18, this.tmpDir);
        const speed = 24 + Math.random() * 58;
        const col = i % 3 === 0 ? 0xff3b7f : i % 4 === 0 ? 0xffc4df : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.8 + Math.random() * 2.5,
          0.15 + Math.random() * 0.12,
          0.28 + Math.random() * 0.25,
          2.2,
          col,
        );
      }
    } else {
      // 'laser': crisp surgical fast hex-ripple + tight bright spark spray + quick electric light pop
      this.activateBlastLight(pos, color, 7.8, 42, 0.18, 52, 0.25);
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xb8ffff,
        0.95 * scaleJitter,
        4.8 * scaleJitter,
        0.28,
        1.22,
        6.0 * hexJitter,
        0.0,
      );
      this.activateFlash(pos, 0xc8ffff, 0.6, 2.8, 0.11, 2.55);

      for (let i = 0; i < 12; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.32, this.tmpDir);
        const speed = 24 + Math.random() * 52;
        const col = i % 3 === 0 ? 0xffffff : i % 5 === 0 ? 0x9cf0ff : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.3 + Math.random() * 2.1,
          0.10 + Math.random() * 0.10,
          0.17 + Math.random() * 0.18,
          2.6,
          col,
        );
      }
    }

    // SHIELD BROKEN! Blinding dynamic light shatter flash + 28 varied-size holographic hex-glass shards
    if (isBreak) {
      const isCrimsonShield = ((color >> 16) & 0xff) > (color & 0xff) + 40;
      const shatterLightColor = isCrimsonShield ? 0xff2c5c : 0x4ef2ff;
      this.activateBlastLight(pos, shatterLightColor, 16.5, 72, 0.52, 68, 0.35);

      // Large violent prism shock-ring oriented on impact plane + dual 3D shockwaves
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        isCrimsonShield ? 0xffa8c2 : 0xe8ffff,
        2.4,
        17.5,
        0.66,
        1.82,
        9.5 * hexJitter,
        1.0,
      );
      this.activateShockwave(pos, isCrimsonShield ? 0xff5a84 : 0xd0fbff, 1.6, 24.0, 0.42, 0.98, 0.92);
      this.activateShockwave(pos, color, 1.9, 19.5, 0.60, 0.94, 0.15);
      this.activateAnamorphicFlare(
        pos,
        isCrimsonShield ? 0xff8ab0 : 0xb8fbff,
        10.0,
        36.0,
        2.5,
        7.2,
        0.30,
        2.95,
        (Math.random() - 0.5) * 0.65,
      );
      this.activateFlash(pos, 0xffffff, 1.6, 9.2, 0.24, 3.0);

      // 28 varied-size spinning holographic hex-glass shards dissolving with electric crackle sparks!
      for (let i = 0; i < 28; i++) {
        this.randomUnitVector(this.tmpDir);
        this.tmpDir.addScaledVector(this.tmpNormal, 0.30).normalize();
        this.tmpPos.copy(pos).addScaledVector(this.tmpDir, 0.7 + Math.random() * 2.6);
        const speed = 15 + Math.random() * 48;
        const sizeRoll = Math.random();
        const shardScale = sizeRoll < 0.3
          ? 0.42 + Math.random() * 0.32
          : sizeRoll < 0.78
            ? 0.78 + Math.random() * 0.62
            : 1.42 + Math.random() * 0.55;
        const shardCol = i % 4 === 0
          ? 0xe8ffff
          : i % 5 === 0
            ? (isCrimsonShield ? 0xff6ea8 : 0x80a8ff)
            : color;
        this.activateHexShard(
          this.tmpPos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          shardScale,
          0.58 + Math.random() * 0.62,
          1.25 + Math.random() * 0.75,
          shardCol,
        );
      }

      // Crackling stun arcs + violent electric shatter spark burst
      this.spawnStunSparks(pos);
      for (let i = 0; i < 26; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 30 + Math.random() * 72;
        const col = i % 3 === 0
          ? 0xffffff
          : i % 4 === 0
            ? (isCrimsonShield ? 0xff4c78 : 0x9c88ff)
            : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          2.1 + Math.random() * 3.6,
          0.13 + Math.random() * 0.15,
          0.28 + Math.random() * 0.36,
          2.0 + Math.random() * 0.6,
          col,
        );
      }
    }
  }

  public spawnFlareDecoy(pos: THREE.Vector3, velocity: THREE.Vector3): void {
    let slot = this.flares[0];
    for (let i = 0; i < this.flares.length; i++) {
      if (!this.flares[i].active) {
        slot = this.flares[i];
        break;
      }
      if (this.flares[i].age > slot.age) {
        slot = this.flares[i];
      }
    }

    slot.active = true;
    slot.age = 0;
    slot.lifetime = 1.68 + Math.random() * 0.28;
    slot.position.copy(pos);
    slot.velocity.set(
      velocity.x + (Math.random() - 0.5) * 6,
      velocity.y + (Math.random() - 0.5) * 4,
      velocity.z + (Math.random() - 0.5) * 6,
    );
    slot.smokeTimer = 0;
    slot.sparkTimer = 0;
    slot.seed = Math.random() * 100;
    slot.baseScale = 5.4 + Math.random() * 1.4;

    slot.sprite.position.copy(pos);
    slot.sprite.scale.set(slot.baseScale * 2.35, slot.baseScale * 0.92, 1);
    // Blazing HDR white-gold magnesium core (rgb > 2.6)
    slot.material.color.setRGB(3.0, 2.7, 1.95);
    slot.material.opacity = 1.0;
    slot.sprite.visible = true;

    // Immediate ejection pop & magnesium sparks
    this.activateSmokeTrail(
      pos,
      0xf6f0e4,
      1.6,
      5.8,
      0.95,
      0.85,
      velocity.x * 0.15 + (Math.random() - 0.5) * 3,
      velocity.y * 0.15 + (Math.random() - 0.5) * 3,
      velocity.z * 0.15 + (Math.random() - 0.5) * 3,
      1.4,
      0,
    );
    for (let i = 0; i < 4; i++) {
      this.randomUnitVector(this.tmpDir);
      const sp = 14 + Math.random() * 24;
      this.activateSpark(
        pos,
        velocity.x * 0.35 + this.tmpDir.x * sp,
        velocity.y * 0.35 + this.tmpDir.y * sp,
        velocity.z * 0.35 + this.tmpDir.z * sp,
        1.1 + Math.random() * 1.3,
        0.1,
        0.18 + Math.random() * 0.14,
        2.5,
        0xfff2c6,
      );
    }
  }

  public spawnHullDamagePlume(pos: THREE.Vector3, critical = false): void {
    // Organic Dunkirk burning-aircraft multi-layered hull damage plume
    const windDriftX = (Math.random() - 0.5) * 5.6;
    const windDriftZ = (Math.random() - 0.5) * 5.6;

    // Layer 1: Thick dark-charcoal oily soot curls (rotating 4-variant smoke textures, favoring oil-soot & vortex)
    const puffCount = critical && Math.random() < 0.42 ? 2 : 1;
    for (let p = 0; p < puffCount; p++) {
      this.tmpPos.set(
        pos.x + (Math.random() - 0.5) * 1.1,
        pos.y + (Math.random() - 0.5) * 1.1,
        pos.z + (Math.random() - 0.5) * 1.1,
      );
      const toneRoll = Math.random();
      const smokeColor = critical
        ? (toneRoll < 0.38 ? 0x171414 : toneRoll < 0.72 ? 0x261f1d : 0x352b26)
        : (toneRoll < 0.38 ? 0x2f2b29 : toneRoll < 0.72 ? 0x453f3c : 0x57514c);
      // Favor Variant 1 (wind-torn oil-soot curl) & Variant 2 (vortex plume), with 0 & 3 mixed in
      const vRoll = Math.random();
      const variant = vRoll < 0.42 ? 1 : vRoll < 0.72 ? 2 : (critical && vRoll < 0.9 ? 3 : 0);

      this.activateSmokeTrail(
        this.tmpPos,
        smokeColor,
        critical ? 1.9 + Math.random() * 0.9 : 1.35 + Math.random() * 0.65,
        critical ? 7.6 + Math.random() * 3.0 : 5.4 + Math.random() * 2.2,
        critical ? 1.10 + Math.random() * 0.42 : 0.80 + Math.random() * 0.34,
        critical ? 0.86 + Math.random() * 0.08 : 0.68 + Math.random() * 0.12,
        windDriftX + (Math.random() - 0.5) * 2.8,
        2.0 + Math.random() * 4.2,
        windDriftZ + (Math.random() - 0.5) * 2.8,
        0.82 + Math.random() * 0.32,
        variant,
      );
    }

    // Layer 2: Flickering HDR orange-amber fire tongues & glowing embers when critical
    if (critical) {
      const fireLicks = Math.random() < 0.45 ? 2 : 1;
      for (let f = 0; f < fireLicks; f++) {
        const fireCol = Math.random() < 0.32 ? 0xffd068 : Math.random() < 0.68 ? 0xff6418 : 0xe83b12;
        this.tmpPos.set(
          pos.x + (Math.random() - 0.5) * 0.8,
          pos.y + (Math.random() - 0.5) * 0.8,
          pos.z + (Math.random() - 0.5) * 0.8,
        );
        this.activateTrail(
          this.tmpPos,
          fireCol,
          1.45 + Math.random() * 0.75,
          3.8 + Math.random() * 1.9,
          0.20 + Math.random() * 0.13,
          0.86,
          windDriftX * 0.7 + (Math.random() - 0.5) * 4.2,
          1.4 + Math.random() * 3.6,
          windDriftZ * 0.7 + (Math.random() - 0.5) * 4.2,
          1.55 + Math.random() * 0.35,
        );
      }

      // Sputtering molten embers
      const embers = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < embers; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 13 + Math.random() * 30;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed + 4.5,
          this.tmpDir.z * speed,
          1.1 + Math.random() * 1.8,
          0.09 + Math.random() * 0.06,
          0.20 + Math.random() * 0.26,
          1.8 + Math.random() * 0.6,
          i === 0 ? 0xffe49e : i === 1 ? 0xff6e1f : 0xffaa38,
        );
      }
    } else if (Math.random() < 0.36) {
      // Occasional faint warm ember lick inside non-critical damage smoke
      this.activateTrail(
        pos,
        Math.random() < 0.5 ? 0xff7a24 : 0xffaa44,
        0.95 + Math.random() * 0.35,
        2.5 + Math.random() * 0.9,
        0.16 + Math.random() * 0.08,
        0.48,
        (Math.random() - 0.5) * 3.2,
        1.1 + Math.random() * 1.2,
        (Math.random() - 0.5) * 3.2,
        1.55,
      );
    }

    // Layer 3: Occasional sputtering electric blue-white short-circuit arc sparks!
    if (Math.random() < (critical ? 0.38 : 0.18)) {
      const arcCount = 2 + Math.floor(Math.random() * 4);
      this.activateFlash(pos, 0x9cf4ff, 0.32, 1.65, 0.075, 2.5);
      for (let i = 0; i < arcCount; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 18 + Math.random() * 36;
        const arcCol = i % 3 === 0 ? 0xffffff : i % 2 === 0 ? 0x58eeff : 0x9c7cff;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.6 + Math.random() * 2.2,
          0.08 + Math.random() * 0.06,
          0.10 + Math.random() * 0.10,
          3.4,
          arcCol,
        );
      }
    }

    // Layer 4: Spinning blackened armor micro-flakes tearing off the wounded ship!
    if (Math.random() < (critical ? 0.34 : 0.13)) {
      const flakeCount = critical && Math.random() < 0.35 ? 2 : 1;
      for (let i = 0; i < flakeCount; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 11 + Math.random() * 24;
        const sz = 0.18 + Math.random() * 0.22;
        this.activateDebris(
          pos,
          this.tmpDir.x * speed + windDriftX * 0.8,
          this.tmpDir.y * speed - 2.0,
          this.tmpDir.z * speed + windDriftZ * 0.8,
          sz * 1.2,
          sz * 0.42,
          sz * 0.9,
          0.85 + Math.random() * 0.65,
          0.55 + Math.random() * 0.35,
          Math.random() < 0.65 ? 0 : 1,
          false,
          critical ? 0.38 + Math.random() * 0.25 : 0.08 + Math.random() * 0.12,
        );
      }
    }
  }

  public spawnMissileTrail(pos: THREE.Vector3, color = 0xfff0d6): void {
    // Rich 4-variant rotated 256x256 billowing smoke cloud (pops against deep space & sunlit ocean!)
    this.tmpPos.set(
      pos.x + (Math.random() - 0.5) * 0.7,
      pos.y + (Math.random() - 0.5) * 0.7,
      pos.z + (Math.random() - 0.5) * 0.7,
    );
    const variant = Math.random() < 0.5 ? 0 : (Math.random() < 0.65 ? 2 : 1);
    this.activateSmokeTrail(
      this.tmpPos,
      color,
      2.1 + Math.random() * 0.65,
      7.4 + Math.random() * 2.2,
      0.88 + Math.random() * 0.24,
      0.84,
      (Math.random() - 0.5) * 4.8,
      (Math.random() - 0.5) * 4.8,
      (Math.random() - 0.5) * 4.8,
      0.82 + Math.random() * 0.18,
      variant,
    );

    // Hot luminous HDR rocket-core glow puff right along the exhaust spine
    const coreColor = color === 0xfff0d6 || color === 0xffe6b8 ? 0xff8c24 : color;
    this.activateTrail(
      pos,
      coreColor,
      1.95 + Math.random() * 0.48,
      4.6 + Math.random() * 1.3,
      0.24 + Math.random() * 0.09,
      0.82,
      (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 2.5,
      1.25,
    );
  }

  public spawnDeflectRing(pos: THREE.Vector3, forward: THREE.Vector3): void {
    let slot = this.deflectRings[0];
    for (let i = 0; i < this.deflectRings.length; i++) {
      if (!this.deflectRings[i].active) {
        slot = this.deflectRings[i];
        break;
      }
      if (this.deflectRings[i].age > slot.age) {
        slot = this.deflectRings[i];
      }
    }

    this.tmpDir.copy(forward);
    if (this.tmpDir.lengthSq() < 0.0001) {
      this.tmpDir.set(0, 0, -1);
    } else {
      this.tmpDir.normalize();
    }

    this.tmpPos.copy(pos).addScaledVector(this.tmpDir, 2.8);

    slot.active = true;
    slot.age = 0;
    slot.lifetime = 0.44;
    slot.startScale = 2.0;
    slot.endScale = 16.5;
    slot.spinSpeed = (Math.random() < 0.5 ? -1 : 1) * 2.1;

    slot.mesh.position.copy(this.tmpPos);
    slot.mesh.quaternion.setFromUnitVectors(this.unitZ, this.tmpDir);
    slot.mesh.scale.setScalar(slot.startScale);
    slot.mesh.material.uniforms.uProgress.value = 0;
    slot.mesh.material.uniforms.uTime.value = this.elapsedTime;
    slot.mesh.material.uniforms.uSeed.value = Math.random() * 20;
    slot.mesh.visible = true;

    // Real-time cyan prism flash light + HDR anamorphic flare + core flash + radial plasma sparks
    this.activateBlastLight(this.tmpPos, 0x48f2ff, 12.5, 62, 0.32, 55, 0.22);
    this.activateAnamorphicFlare(this.tmpPos, 0x8efcff, 6.0, 22.0, 1.5, 4.2, 0.2, 2.8, (Math.random() - 0.5) * 0.4);
    this.activateFlash(this.tmpPos, 0x70f8ff, 1.2, 6.4, 0.16, 2.8);

    for (let i = 0; i < 14; i++) {
      this.randomUnitVector(this.tmpDir);
      const speed = 28 + Math.random() * 52;
      this.activateSpark(
        this.tmpPos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        1.7 + Math.random() * 2.3,
        0.16,
        0.22 + Math.random() * 0.18,
        2.3,
        i % 3 === 0 ? 0xffffff : 0x3ef5ff,
      );
    }
  }

  public spawnEmpBeam(start: THREE.Vector3, end: THREE.Vector3): void {
    let slot = this.empBeams[0];
    for (let i = 0; i < this.empBeams.length; i++) {
      if (!this.empBeams[i].active) {
        slot = this.empBeams[i];
        break;
      }
      if (this.empBeams[i].age > slot.age) {
        slot = this.empBeams[i];
      }
    }

    this.tmpDir.subVectors(end, start);
    const len = Math.max(1, this.tmpDir.length());
    this.tmpDir.multiplyScalar(1 / len);

    this.tmpPos.addVectors(start, end).multiplyScalar(0.5);

    slot.active = true;
    slot.age = 0;
    slot.lifetime = 0.3;
    slot.length = len;
    slot.seed = Math.random() * 40;
    slot.group.position.copy(this.tmpPos);
    slot.group.quaternion.setFromUnitVectors(this.unitY, this.tmpDir);

    slot.coreMesh.scale.set(1.1, len, 1.1);
    slot.outerMesh.scale.set(1.3, len, 1.3);
    slot.coreMesh.material.uniforms.uProgress.value = 0;
    slot.coreMesh.material.uniforms.uOpacity.value = 1.0;
    slot.coreMesh.material.uniforms.uTime.value = this.elapsedTime;
    slot.outerMesh.material.uniforms.uProgress.value = 0;
    slot.outerMesh.material.uniforms.uOpacity.value = 0.92;
    slot.outerMesh.material.uniforms.uTime.value = this.elapsedTime;
    slot.arcLineA.material.opacity = 1.0;
    slot.arcLineB.material.opacity = 0.95;

    this.jitterEmpArcs(slot, 1.0, 0);
    slot.group.visible = true;

    // Real-time electric cyan-violet impact light + HDR muzzle pop & electric-cyan impact burst
    this.activateBlastLight(end, 0x62e8ff, 15.0, 78, 0.34, 65, 0.32);
    this.activateAnamorphicFlare(start, 0x8ef8ff, 3.8, 12.5, 1.0, 2.8, 0.16, 2.75, (Math.random() - 0.5) * 0.4);
    this.activateFlash(start, 0x7ef8ff, 0.9, 4.4, 0.14, 2.7);
    this.activateAnamorphicFlare(end, 0xbefcff, 7.5, 26.0, 1.9, 5.2, 0.22, 2.9, (Math.random() - 0.5) * 0.6);
    this.activateFlash(end, 0xffffff, 1.4, 8.2, 0.2, 2.9);
    this.activateShockwave(end, 0x38efff, 1.2, 17.5, 0.38, 0.94, 0.65);
    this.spawnStunSparks(end);
  }

  public spawnStunSparks(pos: THREE.Vector3): void {
    this.activateFlash(pos, 0x56eeff, 0.45, 2.8, 0.1, 2.55);

    for (let i = 0; i < 8; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, 1.5 + Math.random() * 2.8);
      this.randomUnitVector(this.tmpDir);
      const speed = 20 + Math.random() * 38;
      const col = i % 3 === 0 ? 0xffffff : i % 2 === 0 ? 0x3ef2ff : 0x8d6eff;
      this.activateSpark(
        this.tmpPos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        2.0 + Math.random() * 2.6,
        0.13 + Math.random() * 0.09,
        0.14 + Math.random() * 0.12,
        3.2,
        col,
      );
    }
  }

  public update(dt: number): void {
    const step = Math.min(dt, 0.05);
    this.elapsedTime += step;

    // 0a. Process Delayed Secondary Cook-Off Micro-Detonations
    for (let i = 0; i < this.pendingCookoffs.length; i++) {
      const co = this.pendingCookoffs[i];
      if (!co.active) continue;
      co.delay -= step;
      if (co.delay <= 0) {
        co.active = false;
        this.triggerCookoff(co);
      }
    }

    // 0b. Update Real-Time Dynamic HDR Blast PointLights (organic flickering exponential decay)
    for (let i = 0; i < this.blastLights.length; i++) {
      const bl = this.blastLights[i];
      if (!bl.active) continue;
      bl.age += step;
      const t = bl.age / bl.lifetime;
      if (t >= 1) {
        bl.active = false;
        bl.light.intensity = 0;
        bl.light.visible = false;
        continue;
      }
      const waveA = Math.sin(bl.age * bl.flickerFreq + bl.seed);
      const waveB = Math.sin(bl.age * bl.flickerFreq * 1.73 + bl.seed * 2.1);
      const flicker = 1 - bl.flickerAmp * 0.5 + bl.flickerAmp * (0.3 * waveA + 0.2 * waveB);
      const decay = Math.pow(1 - t, 1.75);
      bl.light.intensity = Math.max(0, bl.peakIntensity * decay * flicker);
    }

    // 1. Update HDR volumetric flash spheres
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i];
      if (!f.active) continue;
      f.age += step;
      const t = f.age / f.lifetime;
      if (t >= 1) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - (1 - t) * (1 - t);
      const s = f.startScale + (f.endScale - f.startScale) * easeOut;
      f.mesh.scale.setScalar(s);
      f.mesh.material.uniforms.uOpacity.value = (1 - t) * (1 - t);
      f.mesh.material.uniforms.uHdrGain.value = f.hdrGain * (1 - t * 0.35);
    }

    // 2. Update HDR anamorphic multi-angle flash flares
    for (let i = 0; i < this.anamorphicFlares.length; i++) {
      const af = this.anamorphicFlares[i];
      if (!af.active) continue;
      af.age += step;
      const t = af.age / af.lifetime;
      if (t >= 1) {
        af.active = false;
        af.sprite.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.8);
      const w = af.startWidth + (af.endWidth - af.startWidth) * easeOut;
      const h = af.startHeight + (af.endHeight - af.startHeight) * easeOut;
      af.sprite.scale.set(w, h, 1);
      const fade = Math.pow(1 - t, 1.85);
      af.material.opacity = fade;
      af.material.color.copy(af.baseColor).multiplyScalar(af.hdrGain * (0.45 + 0.55 * fade));
    }

    // 3. Update Volumetric 3D-Noise GLSL Fireballs (supports staggered lobe delays)
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
      if (fb.delay > 0) {
        fb.delay -= step;
        if (fb.delay > 0) continue;
        fb.mesh.visible = true;
      }
      fb.age += step;
      const t = fb.age / fb.lifetime;
      if (t >= 1) {
        fb.active = false;
        fb.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.45);
      const s = fb.startScale + (fb.endScale - fb.startScale) * easeOut;
      fb.mesh.scale.setScalar(s);
      fb.mesh.position.addScaledVector(fb.velocity, step);
      fb.velocity.multiplyScalar(Math.exp(-1.1 * step));
      fb.mesh.rotateOnAxis(fb.spinAxis, fb.spinSpeed * step);
      fb.mesh.material.uniforms.uProgress.value = t;
      fb.mesh.material.uniforms.uOpacity.value = fb.baseOpacity;
    }

    // 4. Update Turbulent GLSL Plasma Shockwave Discs
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += step;
      const t = sw.age / sw.lifetime;
      if (t >= 1) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.3);
      const s = sw.startScale + (sw.endScale - sw.startScale) * easeOut;
      sw.mesh.scale.setScalar(s);
      sw.mesh.material.uniforms.uProgress.value = t;
      sw.mesh.material.uniforms.uOpacity.value = sw.baseOpacity;
    }

    // 5. Update Oriented 3D Hexagonal Shield Impact Ripples
    for (let i = 0; i < this.shieldRipples.length; i++) {
      const sr = this.shieldRipples[i];
      if (!sr.active) continue;
      sr.age += step;
      const t = sr.age / sr.lifetime;
      if (t >= 1) {
        sr.active = false;
        sr.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.35);
      const s = sr.startScale + (sr.endScale - sr.startScale) * easeOut;
      sr.mesh.scale.setScalar(s);
      sr.mesh.material.uniforms.uProgress.value = t;
      sr.mesh.material.uniforms.uIntensity.value = sr.intensity;
    }

    // 6. Update Holographic Hex-Prism Perfect Deflect Rings
    for (let i = 0; i < this.deflectRings.length; i++) {
      const dr = this.deflectRings[i];
      if (!dr.active) continue;
      dr.age += step;
      const t = dr.age / dr.lifetime;
      if (t >= 1) {
        dr.active = false;
        dr.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.5);
      const s = dr.startScale + (dr.endScale - dr.startScale) * easeOut;
      dr.mesh.scale.setScalar(s);
      dr.mesh.rotateZ(dr.spinSpeed * step);
      dr.mesh.material.uniforms.uProgress.value = t;
      dr.mesh.material.uniforms.uTime.value = this.elapsedTime;
    }

    // 7. Update Piercing EMP Rail-Lance Beams + Dual Counter-Twisting Lightning Arcs
    for (let i = 0; i < this.empBeams.length; i++) {
      const b = this.empBeams[i];
      if (!b.active) continue;
      b.age += step;
      const t = b.age / b.lifetime;
      if (t >= 1) {
        b.active = false;
        b.group.visible = false;
        continue;
      }
      const fade = Math.pow(1 - t, 1.4);
      const radiusScale = Math.max(0.18, 1.25 - t * 0.92);
      b.coreMesh.scale.set(radiusScale, b.length, radiusScale);
      b.outerMesh.scale.set(radiusScale * 1.32, b.length, radiusScale * 1.32);

      b.coreMesh.material.uniforms.uTime.value = this.elapsedTime;
      b.coreMesh.material.uniforms.uProgress.value = t;
      b.coreMesh.material.uniforms.uOpacity.value = fade;
      b.outerMesh.material.uniforms.uTime.value = this.elapsedTime;
      b.outerMesh.material.uniforms.uProgress.value = t;
      b.outerMesh.material.uniforms.uOpacity.value = 0.92 * fade;

      b.arcLineA.material.opacity = fade;
      b.arcLineB.material.opacity = 0.92 * fade;
      this.jitterEmpArcs(b, fade, t);
    }

    // 8. Update Magnesium Countermeasure Flares (ballistic drift + curling decoy smoke)
    for (let i = 0; i < this.flares.length; i++) {
      const fl = this.flares[i];
      if (!fl.active) continue;
      fl.age += step;
      const t = fl.age / fl.lifetime;
      if (t >= 1) {
        fl.active = false;
        fl.sprite.visible = false;
        continue;
      }

      const dragFactor = Math.exp(-1.12 * step);
      fl.velocity.multiplyScalar(dragFactor);
      fl.velocity.y -= 9.5 * step;
      // Subtle aerodynamic flutter curl
      fl.velocity.x += Math.sin(fl.age * 5.2 + fl.seed) * 4.5 * step;
      fl.velocity.z += Math.cos(fl.age * 4.7 + fl.seed * 1.3) * 4.5 * step;
      fl.position.addScaledVector(fl.velocity, step);

      fl.sprite.position.copy(fl.position);
      const flicker = 0.84 + 0.16 * Math.sin(fl.age * 52.0 + fl.seed);
      const burnEnvelope = 1 - Math.pow(t, 3.2);
      const sz = fl.baseScale * (0.72 + 0.28 * burnEnvelope) * flicker;
      fl.sprite.scale.set(sz * 2.4, sz * 0.95, 1);

      const hdr = 3.05 * burnEnvelope * flicker;
      fl.material.color.setRGB(hdr, hdr * 0.9, hdr * 0.65);
      fl.material.opacity = Math.min(1, burnEnvelope * 1.3);

      // Rapid curling thick white-cream decoy smoke puffs
      fl.smokeTimer += step;
      if (fl.smokeTimer >= 0.032) {
        fl.smokeTimer = 0;
        const creamTint = Math.random() < 0.5 ? 0xf7f2e8 : 0xeae1d0;
        this.activateSmokeTrail(
          fl.position,
          creamTint,
          1.45 + Math.random() * 0.45,
          6.8 + Math.random() * 1.8,
          1.12 + Math.random() * 0.28,
          0.84 * (0.55 + 0.45 * burnEnvelope),
          fl.velocity.x * 0.08 + (Math.random() - 0.5) * 3.8,
          fl.velocity.y * 0.08 + 1.4 + (Math.random() - 0.5) * 2.5,
          fl.velocity.z * 0.08 + (Math.random() - 0.5) * 3.8,
          1.25,
        );
      }

      // Occasional hot magnesium ember sputter
      fl.sparkTimer += step;
      if (fl.sparkTimer >= 0.075 && t < 0.85) {
        fl.sparkTimer = 0;
        this.randomUnitVector(this.tmpDir);
        const sp = 10 + Math.random() * 18;
        this.activateSpark(
          fl.position,
          fl.velocity.x * 0.25 + this.tmpDir.x * sp,
          fl.velocity.y * 0.25 + this.tmpDir.y * sp,
          fl.velocity.z * 0.25 + this.tmpDir.z * sp,
          0.95 + Math.random() * 1.1,
          0.09,
          0.16 + Math.random() * 0.14,
          2.6,
          0xfff3cc,
        );
      }
    }

    // 9. Update Additive Glow Trail Sprites
    for (let i = 0; i < this.trails.length; i++) {
      const tr = this.trails[i];
      if (!tr.active) continue;
      tr.age += step;
      const t = tr.age / tr.lifetime;
      if (t >= 1) {
        tr.active = false;
        tr.sprite.visible = false;
        continue;
      }
      tr.velocity.multiplyScalar(Math.exp(-tr.drag * step));
      tr.sprite.position.addScaledVector(tr.velocity, step);
      const s = tr.startScale + (tr.endScale - tr.startScale) * t;
      tr.sprite.scale.set(s, s, 1);
      tr.material.rotation += tr.angularVelocity * step;
      tr.material.opacity = tr.baseOpacity * (1 - t) * (1 - t);
    }

    // 10. Update Painterly Rotated Cauliflower Smoke Puffs
    for (let i = 0; i < this.smokeTrails.length; i++) {
      const tr = this.smokeTrails[i];
      if (!tr.active) continue;
      tr.age += step;
      const t = tr.age / tr.lifetime;
      if (t >= 1) {
        tr.active = false;
        tr.sprite.visible = false;
        continue;
      }
      tr.velocity.multiplyScalar(Math.exp(-tr.drag * step));
      tr.sprite.position.addScaledVector(tr.velocity, step);
      const easeOut = 1 - Math.pow(1 - t, 1.85);
      const s = tr.startScale + (tr.endScale - tr.startScale) * easeOut;
      tr.sprite.scale.set(s, s, 1);
      tr.material.rotation += tr.angularVelocity * step;
      const fadeIn = t < 0.08 ? t / 0.08 : 1;
      tr.material.opacity = tr.baseOpacity * fadeIn * Math.pow(1 - t, 1.45);
    }

    // 11. Update Instanced HDR Sparks
    let anySparkDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;
      anySparkDirty = true;

      sp.age += step;
      const t = sp.age / sp.lifetime;
      if (t >= 1) {
        sp.active = false;
        this.sparkMesh.setMatrixAt(i, this.hiddenMat);
        this.tmpColor.setRGB(0, 0, 0);
        this.sparkMesh.setColorAt(i, this.tmpColor);
        continue;
      }

      sp.velocity.multiplyScalar(Math.exp(-sp.drag * step));
      sp.position.addScaledVector(sp.velocity, step);

      const fade = (1 - t) * (1 - t);
      const speedLen = sp.velocity.length();
      if (speedLen > 0.01) {
        this.tmpDir.copy(sp.velocity).multiplyScalar(1 / speedLen);
        this.tmpQuat.setFromUnitVectors(this.unitZ, this.tmpDir);
      } else {
        this.tmpQuat.identity();
      }

      const streakLen = Math.max(0.42, sp.length * (0.35 + 0.65 * (1 - t)));
      const thickness = Math.max(0.05, sp.thickness * (0.4 + 0.6 * (1 - t)));
      this.tmpScale.set(thickness, thickness, streakLen);
      this.tmpMat.compose(sp.position, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(i, this.tmpMat);

      this.tmpColor.copy(sp.baseColor).multiplyScalar(fade);
      this.sparkMesh.setColorAt(i, this.tmpColor);
    }

    if (anySparkDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.needsUpdate = true;
      }
    }

    // 12. Update 3 Archetypes of Tumbling Metallic Hull Debris (Molten Cooling + Smoke-Trailing Hero Wreckage)
    for (let typeIdx = 0; typeIdx < DEBRIS_TYPE_COUNT; typeIdx++) {
      const pool = this.debrisPools[typeIdx];
      const mesh = this.debrisMeshes[typeIdx];
      const heatAttr = this.debrisHeatAttrs[typeIdx];
      let anyDebrisDirty = false;

      for (let i = 0; i < DEBRIS_PER_TYPE; i++) {
        const db = pool[i];
        if (!db.active) continue;
        anyDebrisDirty = true;

        db.age += step;
        const t = db.age / db.lifetime;
        if (t >= 1) {
          db.active = false;
          mesh.setMatrixAt(i, this.hiddenMat);
          heatAttr.setX(i, 0);
          continue;
        }

        db.velocity.multiplyScalar(Math.exp(-db.drag * step));
        db.position.addScaledVector(db.velocity, step);
        this.tmpSpinQuat.setFromAxisAngle(db.spinAxis, db.spinSpeed * step);
        db.quaternion.premultiply(this.tmpSpinQuat);

        // Smooth molten edge cooling: blazing white-orange -> cherry-red -> charred gunmetal
        const coolFactor = Math.pow(Math.max(0, 1 - t * 1.18), 1.55);
        const heat = db.initialHeat * coolFactor;
        heatAttr.setX(i, heat);

        // Hero wreckage shards physically emit thin curling dark-charcoal soot puffs as they tumble!
        if (db.smokeTrailing && t < 0.86) {
          db.smokeTimer += step;
          if (db.smokeTimer >= 0.044) {
            db.smokeTimer = 0;
            const sootTone = Math.random() < 0.5 ? 0x1c1918 : 0x2d2724;
            const sootVariant = Math.random() < 0.65 ? 1 : 2;
            const baseScale = Math.max(0.75, (db.scale.x + db.scale.z) * 0.68);
            this.activateSmokeTrail(
              db.position,
              sootTone,
              baseScale * (0.85 + Math.random() * 0.3),
              baseScale * (3.1 + Math.random() * 1.1),
              0.72 + Math.random() * 0.34,
              0.74 * (1 - t * 0.45),
              db.velocity.x * 0.06 + (Math.random() - 0.5) * 2.4,
              db.velocity.y * 0.06 + 0.8 + (Math.random() - 0.5) * 1.8,
              db.velocity.z * 0.06 + (Math.random() - 0.5) * 2.4,
              1.15,
              sootVariant,
            );
            // Occasional hot ember spark shed while edges are still molten
            if (heat > 0.35 && Math.random() < 0.35) {
              this.randomUnitVector(this.tmpDir);
              this.activateSpark(
                db.position,
                db.velocity.x * 0.25 + this.tmpDir.x * 12,
                db.velocity.y * 0.25 + this.tmpDir.y * 12,
                db.velocity.z * 0.25 + this.tmpDir.z * 12,
                0.75 + Math.random() * 0.85,
                0.08,
                0.15 + Math.random() * 0.12,
                2.2,
                heat > 0.65 ? 0xffd27a : 0xff6a1a,
              );
            }
          }
        }

        // Hold full size for most of flight, then shrink cleanly at the end
        const shrink = t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
        this.tmpScale.copy(db.scale).multiplyScalar(Math.max(0.001, shrink));
        this.tmpMat.compose(db.position, db.quaternion, this.tmpScale);
        mesh.setMatrixAt(i, this.tmpMat);
      }

      if (anyDebrisDirty) {
        mesh.instanceMatrix.needsUpdate = true;
        heatAttr.needsUpdate = true;
      }
    }

    // 13. Update Shield Shatter Hexagonal Energy-Glass Shards (with electric crackle sparks)
    let anyHexDirty = false;
    for (let i = 0; i < MAX_HEX_SHARDS; i++) {
      const hs = this.hexShards[i];
      if (!hs.active) continue;
      anyHexDirty = true;

      hs.age += step;
      const t = hs.age / hs.lifetime;
      if (t >= 1) {
        hs.active = false;
        this.hexShardMesh.setMatrixAt(i, this.hiddenMat);
        this.tmpColor.setRGB(0, 0, 0);
        this.hexShardMesh.setColorAt(i, this.tmpColor);
        continue;
      }

      hs.velocity.multiplyScalar(Math.exp(-hs.drag * step));
      hs.position.addScaledVector(hs.velocity, step);
      this.tmpSpinQuat.setFromAxisAngle(hs.spinAxis, hs.spinSpeed * step);
      hs.quaternion.premultiply(this.tmpSpinQuat);

      // Occasional dissolving electric crackle spark leaping off tumbling hex-glass shards
      if (t < 0.75) {
        hs.crackleTimer -= step;
        if (hs.crackleTimer <= 0) {
          hs.crackleTimer = 0.22 + Math.random() * 0.28;
          this.randomUnitVector(this.tmpDir);
          const sp = 12 + Math.random() * 24;
          this.activateSpark(
            hs.position,
            hs.velocity.x * 0.25 + this.tmpDir.x * sp,
            hs.velocity.y * 0.25 + this.tmpDir.y * sp,
            hs.velocity.z * 0.25 + this.tmpDir.z * sp,
            0.9 + Math.random() * 1.4,
            0.08,
            0.09 + Math.random() * 0.08,
            3.2,
            Math.random() < 0.45 ? 0xffffff : hs.baseColor.getHex(),
          );
        }
      }

      const scaleEase = hs.scale * (1 - t * 0.48);
      this.tmpScale.set(scaleEase, scaleEase, scaleEase);
      this.tmpMat.compose(hs.position, hs.quaternion, this.tmpScale);
      this.hexShardMesh.setMatrixAt(i, this.tmpMat);

      // Electric flicker as shards dissolve
      const flicker = 0.76 + 0.24 * Math.sin(hs.age * 46 + i * 3.1);
      const fade = Math.pow(1 - t, 1.55) * flicker;
      this.tmpColor.copy(hs.baseColor).multiplyScalar(fade);
      this.hexShardMesh.setColorAt(i, this.tmpColor);
    }

    if (anyHexDirty) {
      this.hexShardMesh.instanceMatrix.needsUpdate = true;
      if (this.hexShardMesh.instanceColor) {
        this.hexShardMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public clear(): void {
    for (const bl of this.blastLights) {
      bl.active = false;
      bl.age = 0;
      bl.light.intensity = 0;
      bl.light.visible = false;
    }
    for (const co of this.pendingCookoffs) {
      co.active = false;
      co.delay = 0;
    }
    for (const f of this.flashes) {
      f.active = false;
      f.mesh.visible = false;
    }
    for (const af of this.anamorphicFlares) {
      af.active = false;
      af.sprite.visible = false;
    }
    for (const fb of this.fireballs) {
      fb.active = false;
      fb.delay = 0;
      fb.mesh.visible = false;
    }
    for (const sw of this.shockwaves) {
      sw.active = false;
      sw.mesh.visible = false;
    }
    for (const sr of this.shieldRipples) {
      sr.active = false;
      sr.mesh.visible = false;
    }
    for (const dr of this.deflectRings) {
      dr.active = false;
      dr.mesh.visible = false;
    }
    for (const b of this.empBeams) {
      b.active = false;
      b.group.visible = false;
    }
    for (const fl of this.flares) {
      fl.active = false;
      fl.sprite.visible = false;
    }
    for (const tr of this.trails) {
      tr.active = false;
      tr.sprite.visible = false;
    }
    for (const tr of this.smokeTrails) {
      tr.active = false;
      tr.sprite.visible = false;
    }

    this.tmpColor.setRGB(0, 0, 0);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks[i].active = false;
      this.sparkMesh.setMatrixAt(i, this.hiddenMat);
      this.sparkMesh.setColorAt(i, this.tmpColor);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.needsUpdate = true;
    }

    for (let typeIdx = 0; typeIdx < DEBRIS_TYPE_COUNT; typeIdx++) {
      const pool = this.debrisPools[typeIdx];
      const mesh = this.debrisMeshes[typeIdx];
      const heatAttr = this.debrisHeatAttrs[typeIdx];
      for (let i = 0; i < DEBRIS_PER_TYPE; i++) {
        pool[i].active = false;
        pool[i].smokeTrailing = false;
        mesh.setMatrixAt(i, this.hiddenMat);
        heatAttr.setX(i, 0);
      }
      mesh.instanceMatrix.needsUpdate = true;
      heatAttr.needsUpdate = true;
      this.debrisCursors[typeIdx] = 0;
    }

    for (let i = 0; i < MAX_HEX_SHARDS; i++) {
      this.hexShards[i].active = false;
      this.hexShardMesh.setMatrixAt(i, this.hiddenMat);
      this.hexShardMesh.setColorAt(i, this.tmpColor);
    }
    this.hexShardMesh.instanceMatrix.needsUpdate = true;
    if (this.hexShardMesh.instanceColor) {
      this.hexShardMesh.instanceColor.needsUpdate = true;
    }

    this.sparkCursor = 0;
    this.hexShardCursor = 0;
    this.trailCursor = 0;
    this.smokeTrailCursor = 0;
  }

  // ─── Internal Pool Activators ───

  private jitterEmpArcs(beam: EmpBeamEffect, intensity: number, progress: number): void {
    const posA = beam.arcPositionsA;
    const posB = beam.arcPositionsB;
    const halfLen = beam.length * 0.5;
    const spiralRadius = (1.25 + 1.15 * intensity) * (1 - progress * 0.35);
    const jitterAmp = 1.65 * intensity;
    const twistRate = Math.max(2.5, beam.length * 0.085);
    const phaseTime = this.elapsedTime * 22.0 + beam.seed;

    for (let s = 0; s <= EMP_ARC_SEGMENTS; s++) {
      const frac = s / EMP_ARC_SEGMENTS;
      const y = -halfLen + frac * beam.length;
      const edgeFade = s === 0 || s === EMP_ARC_SEGMENTS ? 0 : Math.sin(frac * Math.PI);

      // Arc A: clockwise jagged helix
      const angA = frac * twistRate * Math.PI * 2 + phaseTime;
      const rA = spiralRadius * edgeFade;
      posA[s * 3] = Math.cos(angA) * rA + (Math.random() - 0.5) * jitterAmp * edgeFade;
      posA[s * 3 + 1] = y;
      posA[s * 3 + 2] = Math.sin(angA) * rA + (Math.random() - 0.5) * jitterAmp * edgeFade;

      // Arc B: counter-twisting opposite-phase jagged helix
      const angB = -frac * twistRate * Math.PI * 2 - phaseTime * 1.15 + Math.PI;
      const rB = spiralRadius * 1.15 * edgeFade;
      posB[s * 3] = Math.cos(angB) * rB + (Math.random() - 0.5) * jitterAmp * edgeFade;
      posB[s * 3 + 1] = y;
      posB[s * 3 + 2] = Math.sin(angB) * rB + (Math.random() - 0.5) * jitterAmp * edgeFade;
    }

    const attrA = beam.arcLineA.geometry.getAttribute('position') as THREE.BufferAttribute;
    attrA.needsUpdate = true;
    const attrB = beam.arcLineB.geometry.getAttribute('position') as THREE.BufferAttribute;
    attrB.needsUpdate = true;
  }

  private activateBlastLight(
    pos: THREE.Vector3,
    colorHex: number,
    peakIntensity: number,
    distance: number,
    lifetime: number,
    flickerFreq = 44,
    flickerAmp = 0.25,
  ): void {
    let slot: BlastLight | null = null;
    let lowestRemaining = Infinity;
    let lowestSlot: BlastLight = this.blastLights[0];

    for (let i = 0; i < this.blastLights.length; i++) {
      const bl = this.blastLights[i];
      if (!bl.active) {
        slot = bl;
        break;
      }
      const remaining = bl.peakIntensity * Math.max(0, 1 - bl.age / bl.lifetime);
      if (remaining < lowestRemaining) {
        lowestRemaining = remaining;
        lowestSlot = bl;
      }
    }

    if (!slot) {
      // Preserve brighter ongoing detonations over tiny laser pops
      if (peakIntensity < lowestRemaining * 0.5) return;
      slot = lowestSlot;
    }

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.peakIntensity = peakIntensity;
    slot.baseColor.setHex(colorHex);
    slot.flickerFreq = flickerFreq;
    slot.flickerAmp = flickerAmp;
    slot.seed = Math.random() * 100;

    slot.light.position.copy(pos);
    slot.light.color.copy(slot.baseColor);
    slot.light.distance = distance;
    slot.light.intensity = peakIntensity;
    slot.light.visible = true;
  }

  private scheduleCookoff(
    pos: THREE.Vector3,
    delay: number,
    scale: number,
    color: number,
    archetype: number,
  ): void {
    let slot = this.pendingCookoffs[0];
    for (let i = 0; i < this.pendingCookoffs.length; i++) {
      if (!this.pendingCookoffs[i].active) {
        slot = this.pendingCookoffs[i];
        break;
      }
      if (this.pendingCookoffs[i].delay < slot.delay) {
        slot = this.pendingCookoffs[i];
      }
    }

    slot.active = true;
    slot.delay = delay;
    slot.position.copy(pos);
    slot.scale = scale;
    slot.color = color;
    slot.archetype = archetype;
  }

  private triggerCookoff(co: CookoffEvent): void {
    const cs = Math.max(0.35, co.scale);
    const isReactor = co.archetype === 1;
    const p = co.position;

    // Sharp secondary dynamic PointLight spike
    this.activateBlastLight(
      p,
      isReactor ? 0x74eeff : 0xff9438,
      13.5 + Math.random() * 4.5,
      95,
      0.28 + Math.random() * 0.14,
      52 + Math.random() * 24,
      0.32,
    );

    // Tight crisp flash + angled anamorphic glint
    this.activateFlash(p, isReactor ? 0xdcfbff : 0xfff3d4, 0.85 * cs, 5.8 * cs, 0.14 + Math.random() * 0.04, 2.85);
    this.activateAnamorphicFlare(
      p,
      isReactor ? 0x9cf6ff : 0xffe4aa,
      4.5 * cs,
      17 * cs,
      1.2 * cs,
      3.8 * cs,
      0.16 + Math.random() * 0.04,
      2.75,
      (Math.random() - 0.5) * 1.1,
    );

    // Sharp secondary volumetric fireball lobe
    this.randomUnitVector(this.tmpDir);
    this.tmpDir.multiplyScalar(4.5 * cs);
    this.tmpDir.y += 1.8;
    this.activateFireball(
      p,
      this.jitterColorHex(co.color, (Math.random() - 0.5) * 0.14, 0.05),
      0.95 * cs,
      (6.4 + Math.random() * 2.4) * cs,
      0.54 + Math.random() * 0.2,
      0.94,
      this.tmpDir,
      0,
      isReactor ? 0xd2fbff : 0xfff0cc,
    );

    // Crisp micro Mach shock-ring
    this.activateShockwave(p, isReactor ? 0x9ef6ff : 0xffd288, 0.8 * cs, 11.5 * cs, 0.28 + Math.random() * 0.08, 0.9, 0.85);

    // Fresh directional spark fan
    this.randomUnitVector(this.tmpNormal);
    const refAxis = Math.abs(this.tmpNormal.y) < 0.9 ? this.unitY : this.unitX;
    this.tmpTangentA.crossVectors(refAxis, this.tmpNormal).normalize();
    this.tmpTangentB.crossVectors(this.tmpNormal, this.tmpTangentA).normalize();
    const sparks = 10 + Math.floor(Math.random() * 6);
    for (let i = 0; i < sparks; i++) {
      this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.12, this.tmpDir);
      const sp = (26 + Math.random() * 58) * Math.sqrt(cs);
      const col = isReactor
        ? (i % 3 === 0 ? 0xffffff : 0x62f2ff)
        : (i % 3 === 0 ? 0xfff5d4 : i % 2 === 0 ? 0xffae3c : co.color);
      this.activateSpark(
        p,
        this.tmpDir.x * sp,
        this.tmpDir.y * sp,
        this.tmpDir.z * sp,
        1.6 + Math.random() * 2.8,
        0.12 + Math.random() * 0.14,
        0.26 + Math.random() * 0.30,
        1.7,
        col,
      );
    }

    // 2 fresh spinning molten shrapnel chunks + oily soot puff
    for (let i = 0; i < 2; i++) {
      this.randomUnitVector(this.tmpDir);
      const sp = (20 + Math.random() * 38) * Math.sqrt(cs);
      const sz = (0.34 + Math.random() * 0.34) * cs;
      this.activateDebris(
        p,
        this.tmpDir.x * sp,
        this.tmpDir.y * sp,
        this.tmpDir.z * sp,
        sz * 1.1,
        sz * 0.6,
        sz * 0.85,
        1.0 + Math.random() * 0.75,
        0.55,
        -1,
        i === 0,
        1.0,
      );
    }
    this.activateSmokeTrail(
      p,
      0x241e1c,
      2.2 * cs,
      7.4 * cs,
      1.0 + Math.random() * 0.4,
      0.78,
      (Math.random() - 0.5) * 6,
      2.5 + Math.random() * 3.0,
      (Math.random() - 0.5) * 6,
      1.1,
      Math.random() < 0.5 ? 1 : 3,
    );
  }

  private activateFlash(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    hdrGain = 2.65,
  ): void {
    let slot = this.flashes[0];
    for (let i = 0; i < this.flashes.length; i++) {
      if (!this.flashes[i].active) {
        slot = this.flashes[i];
        break;
      }
      if (this.flashes[i].age > slot.age) {
        slot = this.flashes[i];
      }
    }

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.hdrGain = hdrGain;
    slot.mesh.position.copy(pos);
    slot.mesh.scale.setScalar(startScale);
    (slot.mesh.material.uniforms.uColor.value as THREE.Color).setHex(color);
    slot.mesh.material.uniforms.uOpacity.value = 1.0;
    slot.mesh.material.uniforms.uHdrGain.value = hdrGain;
    slot.mesh.visible = true;
  }

  private activateAnamorphicFlare(
    pos: THREE.Vector3,
    color: number,
    startWidth: number,
    endWidth: number,
    startHeight: number,
    endHeight: number,
    lifetime: number,
    hdrGain = 2.7,
    tiltRad = 0,
  ): void {
    let slot = this.anamorphicFlares[0];
    for (let i = 0; i < this.anamorphicFlares.length; i++) {
      if (!this.anamorphicFlares[i].active) {
        slot = this.anamorphicFlares[i];
        break;
      }
      if (this.anamorphicFlares[i].age > slot.age) {
        slot = this.anamorphicFlares[i];
      }
    }

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startWidth = startWidth;
    slot.endWidth = endWidth;
    slot.startHeight = startHeight;
    slot.endHeight = endHeight;
    slot.hdrGain = hdrGain;
    slot.baseColor.setHex(color);

    slot.sprite.position.copy(pos);
    slot.sprite.scale.set(startWidth, startHeight, 1);
    slot.material.color.copy(slot.baseColor).multiplyScalar(hdrGain);
    slot.material.rotation = tiltRad;
    slot.material.opacity = 1.0;
    slot.sprite.visible = true;
  }

  private activateFireball(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
    velocity?: THREE.Vector3,
    delay = 0,
    coreTintHex = 0xffffff,
  ): void {
    let slot = this.fireballs[0];
    for (let i = 0; i < this.fireballs.length; i++) {
      if (!this.fireballs[i].active) {
        slot = this.fireballs[i];
        break;
      }
      if (this.fireballs[i].age > slot.age) {
        slot = this.fireballs[i];
      }
    }

    slot.active = true;
    slot.delay = delay;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    if (velocity) {
      slot.velocity.copy(velocity);
    } else {
      slot.velocity.set(
        (Math.random() - 0.5) * 4.5,
        (Math.random() - 0.5) * 4.5 + 1.0,
        (Math.random() - 0.5) * 4.5,
      );
    }
    this.randomUnitVector(slot.spinAxis);
    slot.spinSpeed = 0.25 + Math.random() * 0.65;

    slot.mesh.position.copy(pos);
    slot.mesh.rotation.set(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
    );
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.material.uniforms.uProgress.value = 0;
    slot.mesh.material.uniforms.uSeed.value = Math.random() * 1000;
    (slot.mesh.material.uniforms.uColor.value as THREE.Color).setHex(color);
    (slot.mesh.material.uniforms.uCoreTint.value as THREE.Color).setHex(coreTintHex);
    slot.mesh.material.uniforms.uOpacity.value = baseOpacity;
    slot.mesh.visible = delay <= 0;
  }

  private activateShockwave(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
    sharpness = 0.0,
  ): void {
    let slot = this.shockwaves[0];
    for (let i = 0; i < this.shockwaves.length; i++) {
      if (!this.shockwaves[i].active) {
        slot = this.shockwaves[i];
        break;
      }
      if (this.shockwaves[i].age > slot.age) {
        slot = this.shockwaves[i];
      }
    }

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.mesh.position.copy(pos);
    // Distinct random 3D tilted plane per shockwave so dual shockwaves visibly intersect in 3D space
    slot.mesh.rotation.set(
      Math.PI * 0.5 + (Math.random() - 0.5) * 1.15,
      (Math.random() - 0.5) * 1.15,
      Math.random() * Math.PI * 2,
    );
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.material.uniforms.uProgress.value = 0;
    slot.mesh.material.uniforms.uSeed.value = Math.random() * 1000;
    (slot.mesh.material.uniforms.uColor.value as THREE.Color).setHex(color);
    slot.mesh.material.uniforms.uOpacity.value = baseOpacity;
    slot.mesh.material.uniforms.uSharpness.value = sharpness;
    slot.mesh.visible = true;
  }

  private activateShieldRipple(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    color: number,
    edgeColor: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    intensity: number,
    hexScale: number,
    doubleRing: number,
  ): void {
    let slot = this.shieldRipples[0];
    for (let i = 0; i < this.shieldRipples.length; i++) {
      if (!this.shieldRipples[i].active) {
        slot = this.shieldRipples[i];
        break;
      }
      if (this.shieldRipples[i].age > slot.age) {
        slot = this.shieldRipples[i];
      }
    }

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.intensity = intensity;

    // Offset slightly along impact normal so the hex ripple sits cleanly outside the shield surface
    slot.mesh.position.copy(pos).addScaledVector(normal, 0.18);
    slot.mesh.quaternion.setFromUnitVectors(this.unitZ, normal);
    slot.mesh.scale.setScalar(startScale);

    const u = slot.mesh.material.uniforms;
    u.uProgress.value = 0;
    // Wide random seed guarantees unique crystalline fracture rays & plasma arc branches every impact
    u.uSeed.value = Math.random() * 100.0;
    (u.uColor.value as THREE.Color).setHex(color);
    (u.uEdgeColor.value as THREE.Color).setHex(edgeColor);
    u.uIntensity.value = intensity;
    u.uHexScale.value = hexScale;
    u.uDoubleRing.value = doubleRing;
    slot.mesh.visible = true;
  }

  private activateTrail(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
    vx: number,
    vy: number,
    vz: number,
    hdrBoost = 1.5,
  ): void {
    const slot = this.trails[this.trailCursor];
    this.trailCursor = (this.trailCursor + 1) % MAX_TRAILS;

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.velocity.set(vx, vy, vz);
    slot.angularVelocity = (Math.random() - 0.5) * 1.6;
    slot.drag = 0.85;
    slot.sprite.position.copy(pos);
    slot.sprite.scale.set(startScale, startScale, 1);
    slot.material.color.setHex(color).multiplyScalar(hdrBoost);
    slot.material.rotation = Math.random() * Math.PI * 2;
    slot.material.opacity = baseOpacity;
    slot.sprite.visible = true;
  }

  private activateSmokeTrail(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
    vx: number,
    vy: number,
    vz: number,
    drag = 0.9,
    variantIndex = -1,
  ): void {
    const slot = this.smokeTrails[this.smokeTrailCursor];
    this.smokeTrailCursor = (this.smokeTrailCursor + 1) % MAX_SMOKE_TRAILS;

    const texIdx = variantIndex >= 0 && variantIndex < this.smokeTextures.length
      ? variantIndex
      : Math.floor(Math.random() * this.smokeTextures.length);
    slot.material.map = this.smokeTextures[texIdx];

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.velocity.set(vx, vy, vz);
    const spinSign = Math.random() < 0.5 ? -1 : 1;
    slot.angularVelocity = spinSign * (0.35 + Math.random() * 1.15);
    slot.drag = drag;
    slot.sprite.position.copy(pos);
    slot.sprite.scale.set(startScale, startScale, 1);
    slot.material.color.setHex(this.jitterColorHex(color, (Math.random() - 0.5) * 0.12, 0.06));
    slot.material.rotation = Math.random() * Math.PI * 2;
    slot.material.opacity = baseOpacity * 0.25;
    slot.sprite.visible = true;
  }

  private activateSpark(
    pos: THREE.Vector3,
    vx: number,
    vy: number,
    vz: number,
    length: number,
    thickness: number,
    lifetime: number,
    drag: number,
    colorHex: number,
  ): void {
    const idx = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

    const sp = this.sparks[idx];
    sp.active = true;
    sp.age = 0;
    sp.lifetime = lifetime;
    sp.position.copy(pos);
    sp.velocity.set(vx, vy, vz);
    sp.length = length;
    sp.thickness = thickness;
    sp.drag = drag;
    sp.baseColor.setHex(colorHex);
  }

  private activateDebris(
    pos: THREE.Vector3,
    vx: number,
    vy: number,
    vz: number,
    sx: number,
    sy: number,
    sz: number,
    lifetime: number,
    drag: number,
    archetype = -1,
    smokeTrailing = false,
    initialHeat = 1.0,
  ): void {
    const typeIdx = archetype >= 0 && archetype < DEBRIS_TYPE_COUNT
      ? archetype
      : Math.floor(Math.random() * DEBRIS_TYPE_COUNT);
    const idx = this.debrisCursors[typeIdx];
    this.debrisCursors[typeIdx] = (idx + 1) % DEBRIS_PER_TYPE;

    const db = this.debrisPools[typeIdx][idx];
    db.active = true;
    db.age = 0;
    db.lifetime = lifetime;
    db.position.copy(pos);
    db.velocity.set(vx, vy, vz);
    db.scale.set(sx, sy, sz);
    db.drag = drag;
    db.initialHeat = initialHeat;
    db.smokeTrailing = smokeTrailing;
    db.smokeTimer = 0.01 + Math.random() * 0.03;
    this.randomUnitVector(db.spinAxis);
    db.spinSpeed = 4.5 + Math.random() * 12.5;
    db.quaternion.setFromAxisAngle(db.spinAxis, Math.random() * Math.PI * 2);
    this.debrisHeatAttrs[typeIdx].setX(idx, initialHeat);
  }

  private activateHexShard(
    pos: THREE.Vector3,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    lifetime: number,
    drag: number,
    colorHex: number,
  ): void {
    const idx = this.hexShardCursor;
    this.hexShardCursor = (this.hexShardCursor + 1) % MAX_HEX_SHARDS;

    const hs = this.hexShards[idx];
    hs.active = true;
    hs.age = 0;
    hs.lifetime = lifetime;
    hs.position.copy(pos);
    hs.velocity.set(vx, vy, vz);
    hs.scale = scale;
    hs.drag = drag;
    hs.baseColor.setHex(colorHex);
    hs.crackleTimer = 0.06 + Math.random() * 0.24;
    this.randomUnitVector(hs.spinAxis);
    hs.spinSpeed = 6.0 + Math.random() * 12.5;
    hs.quaternion.setFromAxisAngle(hs.spinAxis, Math.random() * Math.PI * 2);
  }

  // ─── Math & Procedural Asset Builders ───

  private jitterColorHex(baseHex: number, tempShift: number, lumJitter = 0.06): number {
    this.tmpColor.setHex(baseHex);
    const lum = 1 + (Math.random() - 0.5) * 2 * lumJitter;
    const r = Math.min(1, Math.max(0, (this.tmpColor.r + tempShift * 0.55) * lum));
    const g = Math.min(1, Math.max(0, (this.tmpColor.g + tempShift * 0.14) * lum));
    const b = Math.min(1, Math.max(0, (this.tmpColor.b - tempShift * 0.55) * lum));
    this.tmpColor.setRGB(r, g, b);
    return this.tmpColor.getHex();
  }

  private randomUnitVector(target: THREE.Vector3): THREE.Vector3 {
    const u = Math.random();
    const v = Math.random();
    const theta = u * 2.0 * Math.PI;
    const phi = Math.acos(2.0 * v - 1.0);
    const sinPhi = Math.sin(phi);
    return target.set(
      sinPhi * Math.cos(theta),
      sinPhi * Math.sin(theta),
      Math.cos(phi),
    );
  }

  private hemisphereVector(
    normal: THREE.Vector3,
    tangentA: THREE.Vector3,
    tangentB: THREE.Vector3,
    minNormalBias: number,
    target: THREE.Vector3,
  ): THREE.Vector3 {
    const angle = Math.random() * Math.PI * 2;
    const nDot = minNormalBias + Math.random() * (1 - minNormalBias);
    const sinTheta = Math.sqrt(Math.max(0, 1 - nDot * nDot));
    const ca = Math.cos(angle) * sinTheta;
    const sa = Math.sin(angle) * sinTheta;
    return target
      .set(0, 0, 0)
      .addScaledVector(normal, nDot)
      .addScaledVector(tangentA, ca)
      .addScaledVector(tangentB, sa)
      .normalize();
  }

  /**
   * Debris Archetype 0: Bent/torn curved fuselage armor plate with sheared molten-cut perimeter bevels.
   */
  private createArmorPlateDebrisGeometry(): THREE.BufferGeometry {
    const sides = 7;
    const radii = [1.14, 0.78, 1.22, 0.72, 1.04, 0.85, 0.96];
    const angleJitter = [0.0, 0.13, -0.10, 0.16, -0.08, 0.11, -0.06];
    const thickness = [0.11, 0.08, 0.10, 0.07, 0.12, 0.09, 0.10];

    const topRing: [number, number, number][] = [];
    const botRing: [number, number, number][] = [];
    const rimUv: [number, number][] = [];

    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + angleJitter[i];
      const r = radii[i];
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 0.82;
      // Curved fuselage bend + twisted torn lip along one edge
      const bendY = 0.24 * (x * x - 0.36) + 0.11 * x * z + (i === 2 ? 0.16 : 0);
      topRing.push([x, bendY + thickness[i], z]);
      botRing.push([x * 0.93, bendY - thickness[i], z * 0.93]);
      rimUv.push([0.5 + 0.48 * Math.cos(a), 0.5 + 0.48 * Math.sin(a)]);
    }

    const positions: number[] = [];
    const uvs: number[] = [];
    const pushTri = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      ua: [number, number],
      ub: [number, number],
      uc: [number, number],
    ): void => {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    };

    const topCenter: [number, number, number] = [0.02, -0.04, -0.02];
    const botCenter: [number, number, number] = [-0.02, -0.22, 0.02];
    const centerUv: [number, number] = [0.5, 0.5];

    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      pushTri(topCenter, topRing[next], topRing[i], centerUv, rimUv[next], rimUv[i]);
      pushTri(botCenter, botRing[i], botRing[next], centerUv, rimUv[i], rimUv[next]);
      pushTri(topRing[i], topRing[next], botRing[i], rimUv[i], rimUv[next], rimUv[i]);
      pushTri(topRing[next], botRing[next], botRing[i], rimUv[next], rimUv[next], rimUv[i]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Debris Archetype 1: Jagged snapped structural wing-spar beam with glowing fractured ends.
   */
  private createWingSparDebrisGeometry(): THREE.BufferGeometry {
    // 6-vertex flanged I-beam-like cross-section extruded along X with jagged diagonal snapped ends
    const ringProfile: ReadonlyArray<[number, number, number]> = [
      // [y, z, xSnapBias]
      [0.24, 0.28, 0.14],
      [0.24, -0.28, -0.08],
      [0.04, -0.14, -0.20],
      [-0.24, -0.28, 0.06],
      [-0.24, 0.28, -0.12],
      [-0.04, 0.14, 0.18],
    ];
    const n = ringProfile.length;
    const leftRing: [number, number, number][] = [];
    const rightRing: [number, number, number][] = [];

    for (let i = 0; i < n; i++) {
      const [y, z, bias] = ringProfile[i];
      leftRing.push([-1.18 + bias * 0.9, y, z]);
      rightRing.push([1.18 - bias * 1.05, y * 0.92, z * 0.94]);
    }

    const positions: number[] = [];
    const uvs: number[] = [];
    const pushTri = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      ua: [number, number],
      ub: [number, number],
      uc: [number, number],
    ): void => {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    };

    const coolUv: [number, number] = [0.5, 0.5];
    const hotUvA: [number, number] = [0.97, 0.5];
    const hotUvB: [number, number] = [0.03, 0.5];

    // Mid-span split ring so the middle of the beam stays dark charred metal while snapped ends glow hot!
    const midRing: [number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      const [y, z] = ringProfile[i];
      midRing.push([0, y * 0.96, z * 0.96]);
    }

    const leftCapCenter: [number, number, number] = [-1.24, 0.02, -0.02];
    const rightCapCenter: [number, number, number] = [1.22, -0.02, 0.03];

    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      // Left half -> mid (hot snapped left end cooling toward cool center)
      pushTri(leftRing[i], midRing[i], midRing[next], hotUvB, coolUv, coolUv);
      pushTri(leftRing[i], midRing[next], leftRing[next], hotUvB, coolUv, hotUvB);
      // Mid -> right half (cool center heating toward hot snapped right end)
      pushTri(midRing[i], rightRing[i], rightRing[next], coolUv, hotUvA, hotUvA);
      pushTri(midRing[i], rightRing[next], midRing[next], coolUv, hotUvA, coolUv);
      // Jagged snapped end caps (molten hot)
      pushTri(leftCapCenter, leftRing[next], leftRing[i], hotUvB, hotUvB, hotUvB);
      pushTri(rightCapCenter, rightRing[i], rightRing[next], hotUvA, hotUvA, hotUvA);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Debris Archetype 2: Chunky faceted mechanical reactor/engine block with glowing torn fracture faces.
   */
  private createReactorBlockDebrisGeometry(): THREE.BufferGeometry {
    const sides = 6;
    const topRing: [number, number, number][] = [];
    const midRing: [number, number, number][] = [];
    const botRing: [number, number, number][] = [];
    const radii = [0.76, 0.62, 0.82, 0.58, 0.74, 0.68];

    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + (i % 2 === 0 ? 0.09 : -0.08);
      const r = radii[i];
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      topRing.push([cx * r * 0.72, 0.52 + (i === 1 ? -0.14 : 0.05), cz * r * 0.72]);
      midRing.push([cx * r * 1.05, (i % 2 === 0 ? 0.08 : -0.06), cz * r * 1.05]);
      botRing.push([cx * r * 0.78, -0.54 + (i === 4 ? 0.16 : -0.04), cz * r * 0.78]);
    }

    const positions: number[] = [];
    const uvs: number[] = [];
    const pushTri = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      ua: [number, number],
      ub: [number, number],
      uc: [number, number],
    ): void => {
      positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    };

    const coolUv: [number, number] = [0.5, 0.5];
    const warmUv: [number, number] = [0.82, 0.5];
    const hotUv: [number, number] = [0.98, 0.5];

    const topCenter: [number, number, number] = [0.05, 0.62, -0.04];
    const botCenter: [number, number, number] = [-0.06, -0.60, 0.05];

    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      // Two adjacent faces act as sheared glowing molten fracture planes; remaining faces are dark armor casing
      const isFractureFace = i === 1 || i === 4;
      const sideUvA = isFractureFace ? hotUv : coolUv;
      const sideUvB = isFractureFace ? hotUv : warmUv;

      // Top chamfered cap
      pushTri(topCenter, topRing[next], topRing[i], coolUv, sideUvB, sideUvA);
      // Upper chamfered mechanical belt
      pushTri(topRing[i], topRing[next], midRing[i], sideUvA, sideUvB, sideUvA);
      pushTri(topRing[next], midRing[next], midRing[i], sideUvB, sideUvB, sideUvA);
      // Lower chamfered mechanical belt
      pushTri(midRing[i], midRing[next], botRing[i], sideUvA, sideUvB, sideUvA);
      pushTri(midRing[next], botRing[next], botRing[i], sideUvB, sideUvB, sideUvA);
      // Bottom cap
      pushTri(botCenter, botRing[i], botRing[next], coolUv, sideUvA, sideUvB);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * High-contrast radial molten-edge emissive mask driven by the per-instance blackbody cooling ramp
   * (dark charred interior -> blazing white-orange -> cherry-red -> cooled gunmetal on sheared rims).
   */
  private createMoltenEdgeEmissiveTexture(): THREE.Texture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgb(4, 4, 4)');
      grad.addColorStop(0.48, 'rgb(16, 14, 12)');
      grad.addColorStop(0.68, 'rgb(145, 138, 130)');
      grad.addColorStop(0.84, 'rgb(238, 234, 228)');
      grad.addColorStop(1.0, 'rgb(255, 255, 255)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  private createRadialGlowTexture(): THREE.Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.24, 'rgba(245, 252, 255, 0.84)');
      grad.addColorStop(0.58, 'rgba(195, 232, 255, 0.28)');
      grad.addColorStop(1.0, 'rgba(120, 190, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  /**
   * 4-Variant High-Res (256x256) Procedural Smoke & Fire Cloud Texture Suite:
   *   0: Dense billowing cauliflower rocket/explosion smoke with directional warm/cool lighting
   *   1: Wispy ragged wind-torn oil-soot curl (Dunkirk burning planes & hero wreckage trails)
   *   2: Turbulent swirling vortex plume puff
   *   3: Sparse hot-core ember-smoke puff
   */
  private createSmokeTextureSuite(): THREE.Texture[] {
    return [
      this.createCauliflowerSmokeTexture(),
      this.createOilSootCurlTexture(),
      this.createVortexPlumeTexture(),
      this.createEmberSmokeTexture(),
    ];
  }

  private createSeededRandom(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  private applySmokeVignette(ctx: CanvasRenderingContext2D, size: number): void {
    const half = size * 0.5;
    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createRadialGradient(half, half, size * 0.14, half, half, half);
    mask.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    mask.addColorStop(0.66, 'rgba(255, 255, 255, 0.94)');
    mask.addColorStop(0.89, 'rgba(255, 255, 255, 0.30)');
    mask.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Variant 0 (256x256): Dense billowing cauliflower smoke with directional warm/cool lighting gradient. */
  private createCauliflowerSmokeTexture(): THREE.Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      const half = size * 0.5;
      const rand = this.createSeededRandom(104729);

      // Base shadowed cumulus belly + 38 multi-scale billowing cauliflower sub-lobes
      for (let i = 0; i < 40; i++) {
        const layer = i < 10 ? 0 : i < 26 ? 1 : 2;
        const ang = rand() * Math.PI * 2;
        const dist = layer === 0
          ? rand() * 34
          : layer === 1
            ? 24 + rand() * 44
            : 40 + rand() * 48;
        const dx = Math.cos(ang) * dist;
        const dy = Math.sin(ang) * dist;
        const r = layer === 0
          ? 44 + rand() * 24
          : layer === 1
            ? 28 + rand() * 20
            : 16 + rand() * 16;

        // Directional top-left sunlit warm crest vs bottom-right cool slate shadow
        const lightFactor = Math.max(0, Math.min(1, 0.56 - (dx * 0.0046 + dy * 0.0052)));
        const rHi = Math.round(168 + 87 * lightFactor);
        const gHi = Math.round(170 + 82 * lightFactor);
        const bHi = Math.round(178 + 64 * lightFactor);
        const rLo = Math.round(112 + 48 * lightFactor);
        const gLo = Math.round(118 + 46 * lightFactor);
        const bLo = Math.round(134 + 38 * lightFactor);
        const alpha = layer === 0 ? 0.58 : layer === 1 ? 0.52 : 0.42;

        const cx = half + dx;
        const cy = half + dy;
        const g = ctx.createRadialGradient(cx - r * 0.22, cy - r * 0.22, r * 0.06, cx, cy, r);
        g.addColorStop(0.0, `rgba(${rHi}, ${gHi}, ${bHi}, ${alpha})`);
        g.addColorStop(0.48, `rgba(${Math.round((rHi + rLo) * 0.5)}, ${Math.round((gHi + gLo) * 0.5)}, ${Math.round((bHi + bLo) * 0.5)}, ${alpha * 0.72})`);
        g.addColorStop(0.82, `rgba(${rLo}, ${gLo}, ${bLo}, ${alpha * 0.22})`);
        g.addColorStop(1.0, `rgba(${rLo}, ${gLo}, ${bLo}, 0.0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      this.applySmokeVignette(ctx, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  /** Variant 1 (256x256): Wispy ragged wind-torn oil-soot curl for burning planes & hero debris trails. */
  private createOilSootCurlTexture(): THREE.Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      const half = size * 0.5;
      const rand = this.createSeededRandom(229183);

      // S-curved wind-sheared oil-soot spine with frayed trailing wisps
      for (let i = 0; i < 44; i++) {
        const t = i / 43;
        const spineX = (t - 0.5) * 142 + Math.sin(t * Math.PI * 2.2) * 20;
        const spineY = Math.sin(t * Math.PI * 1.85 - 0.6) * 44 + (rand() - 0.5) * 26;
        const stretchX = 20 + rand() * 34;
        const stretchY = 9 + rand() * 18;
        const rot = Math.atan2(Math.cos(t * Math.PI * 1.85 - 0.6) * 44, 70) + (rand() - 0.5) * 0.65;

        const crest = Math.max(0, Math.min(1, 0.52 - spineY * 0.0055));
        const hi = Math.round(152 + 86 * crest);
        const lo = Math.round(98 + 44 * crest);
        const alpha = (0.34 + 0.34 * Math.sin(t * Math.PI)) * (0.65 + rand() * 0.35);

        ctx.save();
        ctx.translate(half + spineX, half + spineY);
        ctx.rotate(rot);
        ctx.scale(1.0, stretchY / stretchX);
        const g = ctx.createRadialGradient(-stretchX * 0.15, -stretchX * 0.15, stretchX * 0.05, 0, 0, stretchX);
        g.addColorStop(0.0, `rgba(${hi}, ${hi - 4}, ${hi - 8}, ${alpha})`);
        g.addColorStop(0.55, `rgba(${lo + 20}, ${lo + 16}, ${lo + 14}, ${alpha * 0.58})`);
        g.addColorStop(1.0, `rgba(${lo}, ${lo}, ${lo + 4}, 0.0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, stretchX, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Frayed torn peripheral oil-soot tatters
      for (let i = 0; i < 18; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = 42 + rand() * 48;
        const r = 10 + rand() * 18;
        const cx = half + Math.cos(ang) * dist;
        const cy = half + Math.sin(ang) * dist;
        const lum = Math.round(155 + rand() * 75);
        const g = ctx.createRadialGradient(cx, cy, r * 0.08, cx, cy, r);
        g.addColorStop(0.0, `rgba(${lum}, ${lum - 3}, ${lum - 6}, 0.28)`);
        g.addColorStop(1.0, `rgba(${lum}, ${lum}, ${lum}, 0.0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      this.applySmokeVignette(ctx, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  /** Variant 2 (256x256): Turbulent swirling vortex plume puff with 3 logarithmic spiral arms. */
  private createVortexPlumeTexture(): THREE.Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      const half = size * 0.5;
      const rand = this.createSeededRandom(371849);
      const eyeX = half - 6;
      const eyeY = half + 4;

      // 3 turbulent logarithmic spiral arms wrapping around the vortex core
      for (let arm = 0; arm < 3; arm++) {
        const baseAngle = (arm / 3) * Math.PI * 2;
        for (let step = 0; step < 16; step++) {
          const t = step / 15;
          const theta = baseAngle + t * Math.PI * 1.95;
          const dist = 10 + Math.pow(t, 0.88) * 76;
          const px = eyeX + Math.cos(theta) * dist + (rand() - 0.5) * 10;
          const py = eyeY + Math.sin(theta) * dist + (rand() - 0.5) * 10;
          const r = (18 + (1 - t * 0.35) * 24) * (0.82 + rand() * 0.36);

          const sun = Math.max(0, Math.min(1, 0.54 - ((px - half) * 0.0042 + (py - half) * 0.0048)));
          const hi = Math.round(166 + 86 * sun);
          const lo = Math.round(116 + 44 * sun);
          const alpha = (0.50 - t * 0.20) * (0.8 + rand() * 0.25);

          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(theta + Math.PI * 0.5);
          ctx.scale(1.35, 0.72);
          const g = ctx.createRadialGradient(-r * 0.16, -r * 0.16, r * 0.06, 0, 0, r);
          g.addColorStop(0.0, `rgba(${hi}, ${hi - 2}, ${Math.min(255, hi + 4)}, ${alpha})`);
          g.addColorStop(0.55, `rgba(${Math.round((hi + lo) * 0.5)}, ${Math.round((hi + lo) * 0.5)}, ${Math.round((hi + lo) * 0.5 + 4)}, ${alpha * 0.65})`);
          g.addColorStop(1.0, `rgba(${lo}, ${lo}, ${lo + 8}, 0.0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      this.applySmokeVignette(ctx, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  /** Variant 3 (256x256): Sparse hot-core ember-smoke puff with convective center & glowing cinder motes. */
  private createEmberSmokeTexture(): THREE.Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      const half = size * 0.5;
      const rand = this.createSeededRandom(519307);

      // Ragged billowing outer ash ring leaving a semi-open hot convective interior
      for (let i = 0; i < 30; i++) {
        const ang = (i / 30) * Math.PI * 2 + (rand() - 0.5) * 0.35;
        const dist = 26 + rand() * 54;
        const cx = half + Math.cos(ang) * dist;
        const cy = half + Math.sin(ang) * dist;
        const r = 18 + rand() * 28;
        const sun = Math.max(0, Math.min(1, 0.52 - ((cx - half) * 0.004 + (cy - half) * 0.004)));
        const hi = Math.round(158 + 82 * sun);
        const lo = Math.round(108 + 38 * sun);
        const alpha = 0.34 + rand() * 0.24;

        const g = ctx.createRadialGradient(cx - r * 0.15, cy - r * 0.15, r * 0.08, cx, cy, r);
        g.addColorStop(0.0, `rgba(${hi}, ${hi - 6}, ${hi - 14}, ${alpha})`);
        g.addColorStop(0.62, `rgba(${lo + 14}, ${lo + 10}, ${lo + 6}, ${alpha * 0.52})`);
        g.addColorStop(1.0, `rgba(${lo}, ${lo}, ${lo}, 0.0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle warm convective core glow pocket
      const coreGrad = ctx.createRadialGradient(half, half, 4, half, half, 56);
      coreGrad.addColorStop(0.0, 'rgba(255, 224, 178, 0.52)');
      coreGrad.addColorStop(0.48, 'rgba(220, 176, 138, 0.26)');
      coreGrad.addColorStop(1.0, 'rgba(180, 140, 118, 0.0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(half, half, 56, 0, Math.PI * 2);
      ctx.fill();

      // Embedded hot glowing cinder / ember speckles inside the turbulent ash cloud
      for (let i = 0; i < 24; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = 6 + rand() * 68;
        const ex = half + Math.cos(ang) * dist;
        const ey = half + Math.sin(ang) * dist;
        const er = 1.6 + rand() * 3.2;
        const eg = ctx.createRadialGradient(ex, ey, 0, ex, ey, er);
        eg.addColorStop(0.0, 'rgba(255, 245, 210, 0.92)');
        eg.addColorStop(0.55, 'rgba(255, 196, 118, 0.45)');
        eg.addColorStop(1.0, 'rgba(255, 150, 70, 0.0)');
        ctx.fillStyle = eg;
        ctx.beginPath();
        ctx.arc(ex, ey, er, 0, Math.PI * 2);
        ctx.fill();
      }

      this.applySmokeVignette(ctx, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  /**
   * 256x128 Crisp Cinematic Anamorphic Horizontal Star-Flare Texture
   * (blazing center core + long razor-sharp horizontal anamorphic streak + subtle star cross).
   */
  private createAnamorphicFlareTexture(): THREE.Texture {
    const width = 256;
    const height = 128;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const cx = width * 0.5;
      const cy = height * 0.5;
      ctx.clearRect(0, 0, width, height);

      // 1. Wide horizontal anamorphic lens streak
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1.0, 0.11);
      const horizGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, width * 0.49);
      horizGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      horizGrad.addColorStop(0.18, 'rgba(255, 250, 240, 0.92)');
      horizGrad.addColorStop(0.5, 'rgba(235, 242, 255, 0.36)');
      horizGrad.addColorStop(0.82, 'rgba(200, 225, 255, 0.08)');
      horizGrad.addColorStop(1.0, 'rgba(180, 215, 255, 0.0)');
      ctx.fillStyle = horizGrad;
      ctx.beginPath();
      ctx.arc(0, 0, width * 0.49, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2. Razor-thin core filament along horizontal axis
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1.0, 0.035);
      const thinGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, width * 0.48);
      thinGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      thinGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.72)');
      thinGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = thinGrad;
      ctx.beginPath();
      ctx.arc(0, 0, width * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 3. Subtle crisp vertical star spike
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(0.075, 1.0);
      const vertGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, height * 0.44);
      vertGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.92)');
      vertGrad.addColorStop(0.35, 'rgba(255, 248, 235, 0.42)');
      vertGrad.addColorStop(1.0, 'rgba(255, 240, 220, 0.0)');
      ctx.fillStyle = vertGrad;
      ctx.beginPath();
      ctx.arc(0, 0, height * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 4. Blazing central incandescent starburst halo
      const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, height * 0.46);
      coreGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      coreGrad.addColorStop(0.16, 'rgba(255, 252, 245, 0.95)');
      coreGrad.addColorStop(0.42, 'rgba(255, 236, 205, 0.36)');
      coreGrad.addColorStop(1.0, 'rgba(255, 220, 180, 0.0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, height * 0.46, 0, Math.PI * 2);
      ctx.fill();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }
}
