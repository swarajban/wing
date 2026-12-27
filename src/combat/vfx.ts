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

const MAX_FLASHES = 28;
const MAX_ANAMORPHIC_FLARES = 28;
const MAX_FIREBALLS = 48;
const MAX_SHOCKWAVES = 28;
const MAX_SHIELD_RIPPLES = 16;
const MAX_TRAILS = 160;
const MAX_SMOKE_TRAILS = 280;
const MAX_SPARKS = 420;
const MAX_DEBRIS = 160;
const MAX_HEX_SHARDS = 80;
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
    // 0.00 - 0.22: Incandescent HDR white-gold thermonuclear core + Fresnel plasma edge
    // 0.22 - 0.60: Churning molten plasma fissures cracking through volcanic soot ridges
    // 0.60 - 1.00: Billowing dark-charcoal smoke with fading ember veins & organic dissolve
    float corePhase = 1.0 - smoothstep(0.06, 0.26, p);
    float plasmaPhase = smoothstep(0.04, 0.22, p) * (1.0 - smoothstep(0.42, 0.72, p));
    float emberPhase = 1.0 - smoothstep(0.56, 0.94, p);

    // Valleys of the billowing noise burn hot; raised lobes cool into volcanic soot
    float fissures = 1.0 - smoothstep(0.24, 0.64 - p * 0.14, n);
    float hotVeins = pow(1.0 - smoothstep(0.16, 0.48, n), 2.1);

    // Respect blue/cyan plasma explosions while keeping classic orange blasts pure white-gold
    float blueBias = clamp(uColor.b - uColor.r, 0.0, 1.0);
    vec3 thermonuclearCore = mix(
      vec3(2.8, 2.5, 1.9),
      vec3(2.0, 2.75, 3.1),
      blueBias * 0.72
    );

    vec3 moltenFissure = uColor * 1.95 + mix(vec3(0.65, 0.32, 0.08), vec3(0.35, 0.85, 1.1), blueBias) * hotVeins;

    // Sculpted dark-charcoal explosion smoke with directional lighting
    float sunDot = dot(normalize(vWorldNormal), normalize(vec3(0.45, 0.78, 0.42)));
    float smokeShade = 0.62 + 0.38 * clamp(sunDot * 0.5 + 0.5, 0.0, 1.0);
    vec3 sootRidge = vec3(0.11, 0.10, 0.11) * (0.76 + 0.54 * smokeShade) + vec3(0.04, 0.03, 0.025) * n;

    // Composite thermal evolution
    vec3 col = sootRidge;
    float moltenMask = clamp(fissures * (0.28 + plasmaPhase * 0.92) + hotVeins * plasmaPhase * 0.55, 0.0, 1.0);
    col = mix(col, moltenFissure, moltenMask);

    // Glowing dying ember veins through the dark smoke (0.60 - 1.00)
    col += uColor * 1.55 * hotVeins * emberPhase * (1.0 - corePhase) * 0.52;

    // Early blazing thermonuclear core (0.00 - 0.22)
    col = mix(col, thermonuclearCore * (0.88 + 0.32 * fissures), corePhase);

    // Hot Fresnel plasma rim during early/mid expansion
    float rimFade = 1.0 - smoothstep(0.16, 0.58, p);
    col += mix(thermonuclearCore, uColor * 2.1, 0.45) * fresnel * rimFade * 0.68;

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

    float warpedR = r + (turb - 0.5) * 0.13 * (0.45 + uProgress * 0.55);
    float rimWidth = mix(0.095, 0.048, uProgress);
    float leadingRim = exp(-pow((warpedR - 0.84) / rimWidth, 2.0));

    // Trailing turbulent plasma wisps behind the shock front
    float innerWake = smoothstep(0.32, 0.84, warpedR)
      * (1.0 - smoothstep(0.84, 0.98, warpedR))
      * (0.28 + 0.72 * turb * (0.65 + 0.35 * fine));

    float outerMask = smoothstep(1.0, 0.88, r);
    float fade = pow(1.0 - uProgress, 1.55) * uOpacity * outerMask;

    vec3 hotCrest = mix(uColor * 2.25, vec3(2.6, 2.45, 2.15), pow(leadingRim, 2.0) * 0.58);
    vec3 wakeCol = uColor * 1.55;
    vec3 col = hotCrest * leadingRim + wakeCol * innerWake * 0.65;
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

    vec2 hm = hexMetrics(rp * uHexScale);
    float hexLine = smoothstep(0.39, 0.485, hm.x);
    float hexCellPulse = 0.42 + 0.58 * sin(hm.y * 24.0 + uProgress * 18.0);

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

    vec3 col = (chromaticRim * 2.45
      + uColor * hexMask * 1.95
      + uEdgeColor * ring2 * (0.85 + 1.15 * hexLine) * 2.25
      + mix(uEdgeColor, vec3(1.0, 0.98, 1.0), 0.72) * coreHot * 2.85) * uIntensity;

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
  private readonly debrisGeo: THREE.BufferGeometry;
  private readonly hexShardGeo: THREE.CylinderGeometry;

  // Procedural canvas textures
  private readonly puffTexture: THREE.Texture;
  private readonly smokeTexture: THREE.Texture;
  private readonly anamorphicFlareTexture: THREE.Texture;
  private readonly moltenEdgeTexture: THREE.Texture;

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

  // Single-draw-call InstancedMesh pools
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkInstance[] = [];
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debris: DebrisInstance[] = [];
  private readonly hexShardMesh: THREE.InstancedMesh;
  private readonly hexShards: HexShardInstance[] = [];

  private sparkCursor = 0;
  private debrisCursor = 0;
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
    this.smokeTexture = this.createSmokePuffTexture();
    this.anamorphicFlareTexture = this.createAnamorphicFlareTexture();
    this.moltenEdgeTexture = this.createMoltenEdgeEmissiveTexture();

    this.debrisGeo = this.createDebrisShardGeometry();
    this.hexShardGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.08, 6);
    this.hexShardGeo.rotateX(Math.PI * 0.5);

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

    // 2. Pool HDR anamorphic horizontal flash flares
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

    // 4. Pool Textured Turbulent GLSL Plasma Shockwave Discs
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: SHOCKWAVE_VERT,
        fragmentShader: SHOCKWAVE_FRAG,
        uniforms: {
          uProgress: { value: 0 },
          uSeed: { value: Math.random() * 100 },
          uColor: { value: new THREE.Color(0xffa854) },
          uOpacity: { value: 0.92 },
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

    // 7. Pool Painterly Rotated Cauliflower Smoke Puffs
    for (let i = 0; i < MAX_SMOKE_TRAILS; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.smokeTexture,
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

    // 10. Single Draw-Call Tumbling Metallic Hull Debris Shards with Molten Edges
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0x3a4048,
      roughness: 0.48,
      metalness: 0.84,
      emissive: 0xff5a18,
      emissiveMap: this.moltenEdgeTexture,
      emissiveIntensity: 1.5,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, debrisMat, MAX_DEBRIS);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const gunmetalTints = [0xffffff, 0xdce2ea, 0xc0c8d2, 0xeef2f7];
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisMesh.setMatrixAt(i, this.hiddenMat);
      this.tmpColor.setHex(gunmetalTints[i % gunmetalTints.length]);
      this.debrisMesh.setColorAt(i, this.tmpColor);
      this.debris.push({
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
      });
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.debrisMesh);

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

    // 1. Blazing HDR anamorphic horizontal flash flare + soft volumetric thermonuclear core flash
    this.activateAnamorphicFlare(
      pos,
      color === 0xff6b2b ? 0xfff0cc : color,
      10 * s,
      36 * s,
      2.6 * s,
      7.5 * s,
      0.22 + s * 0.04,
      2.75,
    );
    this.activateFlash(pos, 0xfff5d8, 1.5 * s, 9.2 * s, 0.2 + s * 0.03, 2.8);

    // 2. Volumetric 3D-noise GLSL fireballs (thermonuclear core -> molten fissures -> billowing soot)
    this.activateFireball(
      pos,
      color,
      1.6 * s,
      11.8 * s,
      0.85 + s * 0.16,
      0.98,
    );

    // Secondary offset billowing plume lobes for organic ILM depth
    const extraLobes = s >= 1.4 ? 2 : 1;
    for (let i = 0; i < extraLobes; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, (1.1 + Math.random() * 1.6) * s);
      this.activateFireball(
        this.tmpPos,
        color,
        1.25 * s,
        (8.8 + Math.random() * 2.4) * s,
        0.74 + s * 0.14 + Math.random() * 0.14,
        0.88,
      );
    }

    // 3. Textured turbulent GLSL plasma shockwave disc
    this.activateShockwave(pos, color, 1.5 * s, 23 * s, 0.56 + s * 0.12, 0.96);

    // 4. Tumbling metallic hull debris shards with glowing molten edges
    const debrisCount = Math.min(28, Math.max(8, Math.round(10 + s * 7)));
    for (let i = 0; i < debrisCount; i++) {
      this.randomUnitVector(this.tmpDir);
      const speed = (22 + Math.random() * 62) * Math.sqrt(s);
      const baseSize = (0.42 + Math.random() * 0.72) * Math.min(2.1, Math.pow(s, 0.75));
      this.activateDebris(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        baseSize * (0.85 + Math.random() * 0.7),
        baseSize * (0.55 + Math.random() * 0.4),
        baseSize * (0.75 + Math.random() * 0.65),
        1.25 + Math.random() * 1.35,
        0.48 + Math.random() * 0.45,
      );
    }

    // 5. High-velocity HDR incandescent plasma sparks
    const sparkCount = Math.min(28, Math.max(16, Math.round(16 + s * 6)));
    for (let i = 0; i < sparkCount; i++) {
      this.randomUnitVector(this.tmpDir);
      const speed = (32 + Math.random() * 78) * Math.sqrt(s);
      const sparkColor = i % 3 === 0 ? 0xfff4cf : i % 4 === 0 ? 0xffb347 : color;
      this.activateSpark(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        (2.4 + Math.random() * 4.2) * Math.min(2.0, s),
        (0.18 + Math.random() * 0.22) * Math.min(1.8, s),
        0.48 + Math.random() * 0.55,
        1.45,
        sparkColor,
      );
    }

    // 6. Billowing post-explosion dark-warm charcoal smoke puffs rising/drifting from blast center
    const smokeCount = Math.min(7, Math.max(4, Math.round(3.5 + s * 1.5)));
    for (let i = 0; i < smokeCount; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, (1.4 + Math.random() * 2.8) * s);
      const smokeTone = i % 2 === 0 ? 0x2b2523 : 0x3f3530;
      this.activateSmokeTrail(
        this.tmpPos,
        smokeTone,
        3.6 * s,
        (11.5 + Math.random() * 4.5) * s,
        1.35 + Math.random() * 0.65,
        0.78,
        this.tmpDir.x * 7.5 * s,
        this.tmpDir.y * 7.5 * s + 3.2 * s,
        this.tmpDir.z * 7.5 * s,
        1.15,
      );
    }

    // 7. Residual incandescent ember glow wisps
    const glowCount = Math.min(4, Math.max(2, Math.round(2 * s)));
    for (let i = 0; i < glowCount; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, (1.2 + Math.random() * 2.2) * s);
      this.activateTrail(
        this.tmpPos,
        color,
        3.8 * s,
        10.5 * s,
        0.45 + Math.random() * 0.22,
        0.55,
        this.tmpDir.x * 8 * s,
        this.tmpDir.y * 8 * s,
        this.tmpDir.z * 8 * s,
        1.6,
      );
    }
  }

  public spawnImpactSparks(pos: THREE.Vector3, color = 0x62efff, count = 10): void {
    const n = Math.max(4, Math.min(26, count));

    // Crisp HDR volumetric flash pop on hit
    this.activateFlash(pos, color, 0.65, 3.4, 0.12, 2.5);

    for (let i = 0; i < n; i++) {
      this.randomUnitVector(this.tmpDir);
      const speed = 24 + Math.random() * 54;
      const col = i % 4 === 0 ? 0xffffff : color;
      this.activateSpark(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        1.5 + Math.random() * 2.3,
        0.13 + Math.random() * 0.12,
        0.22 + Math.random() * 0.25,
        2.4,
        col,
      );
    }

    // Heavy impacts kick off a few hot metallic debris chips
    if (n >= 16) {
      for (let i = 0; i < 4; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 18 + Math.random() * 34;
        const sz = 0.28 + Math.random() * 0.34;
        this.activateDebris(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          sz * 1.1,
          sz * 0.6,
          sz * 0.9,
          0.9 + Math.random() * 0.65,
          0.7,
        );
      }
    }
  }

  public spawnLaserImpact(pos: THREE.Vector3, color = 0x38e8ff, isShieldHit = false): void {
    const flareColor = isShieldHit ? color : 0xfff0c4;

    // 1. Crisp HDR directional plasma flash star + tight core pop
    this.activateAnamorphicFlare(pos, flareColor, 2.2, 8.8, 0.65, 2.1, 0.14, 2.65);
    this.activateFlash(pos, isShieldHit ? 0xc2ffff : 0xfff4d6, 0.55, 2.9, 0.11, 2.65);

    // 2. Tight mini shock-ring
    this.activateShockwave(pos, isShieldHit ? color : 0xffb84d, 0.55, 3.8, 0.21, 0.88);

    // 3. 8-12 high-velocity HDR sparks + hit-type signature
    const sparkCount = 9 + Math.floor(Math.random() * 4);
    if (isShieldHit) {
      // Electric cyan-prism mini hex ripple
      this.randomUnitVector(this.tmpNormal);
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xa8ffff,
        0.65,
        3.6,
        0.22,
        1.15,
        6.0,
        0.0,
      );

      for (let i = 0; i < sparkCount; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 26 + Math.random() * 52;
        const col = i % 3 === 0 ? 0xffffff : i % 4 === 0 ? 0x9cf8ff : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.4 + Math.random() * 2.2,
          0.12 + Math.random() * 0.1,
          0.18 + Math.random() * 0.18,
          2.6,
          col,
        );
      }
    } else {
      // Hot molten gold-white hull spark shower + dark micro-smoke puff
      for (let i = 0; i < sparkCount; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 24 + Math.random() * 58;
        const col = i % 3 === 0 ? 0xfff6d8 : i % 2 === 0 ? 0xffb43b : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.5 + Math.random() * 2.4,
          0.13 + Math.random() * 0.1,
          0.22 + Math.random() * 0.22,
          2.1,
          col,
        );
      }

      // Dark charred micro-smoke puff at hull impact point
      this.activateSmokeTrail(
        pos,
        0x2b2624,
        0.95,
        3.6,
        0.48 + Math.random() * 0.16,
        0.72,
        (Math.random() - 0.5) * 4.2,
        1.5 + Math.random() * 2.4,
        (Math.random() - 0.5) * 4.2,
        1.3,
      );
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

    // Weapon-tailored oriented 3D hex-ripple disc, flash & spark burst
    if (kind === 'missile') {
      // Massive concussive double-ring hex-shockwave with golden-amber molten strain edge
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xffaa33,
        2.0,
        12.5,
        0.55,
        1.48,
        9.0,
        1.0,
      );
      this.activateAnamorphicFlare(pos, 0xffd27a, 6.5, 24.0, 1.8, 5.2, 0.24, 2.75);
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
      // Crackling electric-violet / cyan hex-ripple + jagged electric stun arcs
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xb45cff,
        1.5,
        9.5,
        0.52,
        1.38,
        8.2,
        0.55,
      );
      this.activateAnamorphicFlare(pos, 0x9cf0ff, 5.0, 18.0, 1.3, 3.8, 0.2, 2.65);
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
      // Heavy crimson-magenta plasma splash ripple + hot plasma embers
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xff2b75,
        1.45,
        8.5,
        0.45,
        1.35,
        7.5,
        0.45,
      );
      this.activateAnamorphicFlare(pos, 0xff5a96, 4.8, 17.5, 1.4, 4.2, 0.2, 2.7);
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
      // 'laser': crisp surgical small-to-medium fast hex-ripple + tight bright spark spray
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xb8ffff,
        0.95,
        4.8,
        0.28,
        1.22,
        6.0,
        0.0,
      );
      this.activateFlash(pos, 0xc8ffff, 0.6, 2.8, 0.11, 2.55);

      for (let i = 0; i < 10; i++) {
        this.hemisphereVector(this.tmpNormal, this.tmpTangentA, this.tmpTangentB, 0.35, this.tmpDir);
        const speed = 24 + Math.random() * 48;
        const col = i % 3 === 0 ? 0xffffff : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          1.3 + Math.random() * 1.9,
          0.11 + Math.random() * 0.09,
          0.18 + Math.random() * 0.16,
          2.8,
          col,
        );
      }
    }

    // SHIELD BROKEN! Full hexagonal energy-glass shatter cascade regardless of weapon type
    if (isBreak) {
      // Large violent prism shock-ring oriented on impact plane + secondary 3D shockwave
      this.activateShieldRipple(
        pos,
        this.tmpNormal,
        color,
        0xe8ffff,
        2.4,
        16.8,
        0.64,
        1.78,
        9.5,
        1.0,
      );
      this.activateShockwave(pos, color, 1.8, 22.0, 0.56, 0.96);
      this.activateAnamorphicFlare(pos, 0xb8fbff, 9.5, 34.0, 2.4, 6.8, 0.28, 2.9);
      this.activateFlash(pos, 0xffffff, 1.6, 8.8, 0.22, 2.95);

      // 22 glowing translucent hexagonal energy-glass shards spinning outward & dissolving
      for (let i = 0; i < 22; i++) {
        this.randomUnitVector(this.tmpDir);
        // Bias slightly outward from the impact normal while still bursting across the whole shield hull
        this.tmpDir.addScaledVector(this.tmpNormal, 0.32).normalize();
        this.tmpPos.copy(pos).addScaledVector(this.tmpDir, 0.8 + Math.random() * 2.2);
        const speed = 18 + Math.random() * 44;
        const shardCol = i % 4 === 0 ? 0xe8ffff : i % 5 === 0 ? 0x80a8ff : color;
        this.activateHexShard(
          this.tmpPos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          0.75 + Math.random() * 1.15,
          0.62 + Math.random() * 0.52,
          1.35 + Math.random() * 0.65,
          shardCol,
        );
      }

      // Crackling stun arcs + violent electric shatter spark burst
      this.spawnStunSparks(pos);
      for (let i = 0; i < 20; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 32 + Math.random() * 68;
        const col = i % 3 === 0 ? 0xffffff : i % 4 === 0 ? 0x9c88ff : color;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed,
          this.tmpDir.z * speed,
          2.2 + Math.random() * 3.4,
          0.15 + Math.random() * 0.14,
          0.32 + Math.random() * 0.34,
          2.1,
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
    this.tmpPos.set(
      pos.x + (Math.random() - 0.5) * 0.9,
      pos.y + (Math.random() - 0.5) * 0.9,
      pos.z + (Math.random() - 0.5) * 0.9,
    );

    // Thick billowing dark oil/charcoal hull smoke with organic cauliflower rotation
    const smokeColor = critical
      ? (Math.random() < 0.5 ? 0x1d1918 : 0x2c2420)
      : (Math.random() < 0.5 ? 0x3c3734 : 0x524c48);
    this.activateSmokeTrail(
      this.tmpPos,
      smokeColor,
      critical ? 2.1 + Math.random() * 0.7 : 1.5 + Math.random() * 0.5,
      critical ? 8.2 + Math.random() * 2.2 : 5.8 + Math.random() * 1.6,
      critical ? 1.15 + Math.random() * 0.3 : 0.85 + Math.random() * 0.25,
      critical ? 0.88 : 0.72,
      (Math.random() - 0.5) * 5.0,
      2.2 + Math.random() * 3.5,
      (Math.random() - 0.5) * 5.0,
      0.95,
    );

    if (critical) {
      // Flickering HDR orange-amber engine/hull fire lick
      this.activateTrail(
        pos,
        Math.random() < 0.35 ? 0xffc864 : 0xff6218,
        1.65 + Math.random() * 0.55,
        4.4 + Math.random() * 1.2,
        0.24 + Math.random() * 0.1,
        0.85,
        (Math.random() - 0.5) * 4.5,
        1.2 + Math.random() * 3.0,
        (Math.random() - 0.5) * 4.5,
        1.4,
      );

      // Sputtering molten embers
      const embers = 2 + (Math.random() < 0.45 ? 1 : 0);
      for (let i = 0; i < embers; i++) {
        this.randomUnitVector(this.tmpDir);
        const speed = 14 + Math.random() * 28;
        this.activateSpark(
          pos,
          this.tmpDir.x * speed,
          this.tmpDir.y * speed + 4,
          this.tmpDir.z * speed,
          1.2 + Math.random() * 1.6,
          0.11,
          0.22 + Math.random() * 0.22,
          1.9,
          i === 0 ? 0xffe49e : 0xff6e1f,
        );
      }
    } else if (Math.random() < 0.35) {
      // Occasional faint warm ember inside non-critical damage smoke
      this.activateTrail(
        pos,
        0xff7a24,
        1.0,
        2.6,
        0.18,
        0.48,
        (Math.random() - 0.5) * 3,
        1.0,
        (Math.random() - 0.5) * 3,
        1.6,
      );
    }
  }

  public spawnMissileTrail(pos: THREE.Vector3, color = 0xfff0d6): void {
    // Rich rotated billowing cauliflower smoke cloud (pops against deep space & sunlit ocean!)
    this.tmpPos.set(
      pos.x + (Math.random() - 0.5) * 0.7,
      pos.y + (Math.random() - 0.5) * 0.7,
      pos.z + (Math.random() - 0.5) * 0.7,
    );
    this.activateSmokeTrail(
      this.tmpPos,
      color,
      2.2 + Math.random() * 0.55,
      7.8 + Math.random() * 1.6,
      0.92 + Math.random() * 0.18,
      0.86,
      (Math.random() - 0.5) * 4.5,
      (Math.random() - 0.5) * 4.5,
      (Math.random() - 0.5) * 4.5,
      0.85,
    );

    // Hot luminous HDR rocket-core glow puff right along the exhaust spine
    const coreColor = color === 0xfff0d6 || color === 0xffe6b8 ? 0xff8c24 : color;
    this.activateTrail(
      pos,
      coreColor,
      2.05 + Math.random() * 0.4,
      4.9 + Math.random() * 1.1,
      0.26 + Math.random() * 0.08,
      0.82,
      (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 2.5,
      1.2,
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

    // Vivid HDR cyan anamorphic flare + core flash + radial plasma sparks
    this.activateAnamorphicFlare(this.tmpPos, 0x8efcff, 6.0, 22.0, 1.5, 4.2, 0.2, 2.8);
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

    // Vivid HDR muzzle pop & electric-cyan impact burst
    this.activateAnamorphicFlare(start, 0x8ef8ff, 3.8, 12.5, 1.0, 2.8, 0.16, 2.75);
    this.activateFlash(start, 0x7ef8ff, 0.9, 4.4, 0.14, 2.7);
    this.activateAnamorphicFlare(end, 0xbefcff, 7.5, 26.0, 1.9, 5.2, 0.22, 2.9);
    this.activateFlash(end, 0xffffff, 1.4, 8.2, 0.2, 2.9);
    this.activateShockwave(end, 0x38efff, 1.2, 17.5, 0.38, 0.94);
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

    // 2. Update HDR anamorphic horizontal flash flares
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

    // 3. Update Volumetric 3D-Noise GLSL Fireballs
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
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

    // 12. Update Tumbling Metallic Hull Debris Shards
    let anyDebrisDirty = false;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const db = this.debris[i];
      if (!db.active) continue;
      anyDebrisDirty = true;

      db.age += step;
      const t = db.age / db.lifetime;
      if (t >= 1) {
        db.active = false;
        this.debrisMesh.setMatrixAt(i, this.hiddenMat);
        continue;
      }

      db.velocity.multiplyScalar(Math.exp(-db.drag * step));
      db.position.addScaledVector(db.velocity, step);
      this.tmpSpinQuat.setFromAxisAngle(db.spinAxis, db.spinSpeed * step);
      db.quaternion.premultiply(this.tmpSpinQuat);

      // Hold full size for most of flight, then shrink cleanly at the end
      const shrink = t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
      this.tmpScale.copy(db.scale).multiplyScalar(Math.max(0.001, shrink));
      this.tmpMat.compose(db.position, db.quaternion, this.tmpScale);
      this.debrisMesh.setMatrixAt(i, this.tmpMat);
    }

    if (anyDebrisDirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }

    // 13. Update Shield Shatter Hexagonal Energy-Glass Shards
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

      const scaleEase = hs.scale * (1 - t * 0.48);
      this.tmpScale.set(scaleEase, scaleEase, scaleEase);
      this.tmpMat.compose(hs.position, hs.quaternion, this.tmpScale);
      this.hexShardMesh.setMatrixAt(i, this.tmpMat);

      // Electric flicker as shards dissolve
      const flicker = 0.78 + 0.22 * Math.sin(hs.age * 42 + i * 3.1);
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

    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debris[i].active = false;
      this.debrisMesh.setMatrixAt(i, this.hiddenMat);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;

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
    this.debrisCursor = 0;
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
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.velocity.set(
      (Math.random() - 0.5) * 4.5,
      (Math.random() - 0.5) * 4.5 + 1.0,
      (Math.random() - 0.5) * 4.5,
    );
    this.randomUnitVector(slot.spinAxis);
    slot.spinSpeed = 0.25 + Math.random() * 0.55;

    slot.mesh.position.copy(pos);
    slot.mesh.rotation.set(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
    );
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.material.uniforms.uProgress.value = 0;
    slot.mesh.material.uniforms.uSeed.value = Math.random() * 100;
    (slot.mesh.material.uniforms.uColor.value as THREE.Color).setHex(color);
    slot.mesh.material.uniforms.uOpacity.value = baseOpacity;
    slot.mesh.visible = true;
  }

  private activateShockwave(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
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
    // Slightly tilted horizontal blast plane so it reads vividly in 3D space
    slot.mesh.rotation.set(
      Math.PI * 0.5 + (Math.random() - 0.5) * 0.48,
      (Math.random() - 0.5) * 0.48,
      Math.random() * Math.PI * 2,
    );
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.material.uniforms.uProgress.value = 0;
    slot.mesh.material.uniforms.uSeed.value = Math.random() * 100;
    (slot.mesh.material.uniforms.uColor.value as THREE.Color).setHex(color);
    slot.mesh.material.uniforms.uOpacity.value = baseOpacity;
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
    u.uSeed.value = Math.random() * Math.PI * 2;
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
    slot.angularVelocity = (Math.random() - 0.5) * 1.4;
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
  ): void {
    const slot = this.smokeTrails[this.smokeTrailCursor];
    this.smokeTrailCursor = (this.smokeTrailCursor + 1) % MAX_SMOKE_TRAILS;

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.velocity.set(vx, vy, vz);
    slot.angularVelocity = (Math.random() - 0.5) * 1.15;
    slot.drag = drag;
    slot.sprite.position.copy(pos);
    slot.sprite.scale.set(startScale, startScale, 1);
    slot.material.color.setHex(color);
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
  ): void {
    const idx = this.debrisCursor;
    this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;

    const db = this.debris[idx];
    db.active = true;
    db.age = 0;
    db.lifetime = lifetime;
    db.position.copy(pos);
    db.velocity.set(vx, vy, vz);
    db.scale.set(sx, sy, sz);
    db.drag = drag;
    this.randomUnitVector(db.spinAxis);
    db.spinSpeed = 5.0 + Math.random() * 11.5;
    db.quaternion.setFromAxisAngle(db.spinAxis, Math.random() * Math.PI * 2);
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
    this.randomUnitVector(hs.spinAxis);
    hs.spinSpeed = 6.0 + Math.random() * 12.0;
    hs.quaternion.setFromAxisAngle(hs.spinAxis, Math.random() * Math.PI * 2);
  }

  // ─── Math & Procedural Asset Builders ───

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
   * Builds a jagged faceted angular armor-plate BufferGeometry whose flat faces map to the
   * center of the molten-edge emissive map (dark charred gunmetal) and sheared bevel perimeter
   * maps to the outer rim (glowing molten orange-amber!).
   */
  private createDebrisShardGeometry(): THREE.BufferGeometry {
    const sides = 6;
    const radii = [1.08, 0.74, 1.15, 0.68, 0.96, 0.82];
    const angleJitter = [0.0, 0.14, -0.11, 0.18, -0.09, 0.12];
    const topY = [0.13, 0.09, 0.11, 0.08, 0.14, 0.1];
    const botY = [-0.11, -0.14, -0.09, -0.12, -0.08, -0.13];

    const topRing: [number, number, number][] = [];
    const botRing: [number, number, number][] = [];
    const rimUv: [number, number][] = [];

    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + angleJitter[i];
      const r = radii[i];
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 0.78;
      topRing.push([x, topY[i], z]);
      botRing.push([x * 0.92, botY[i], z * 0.92]);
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

    const topCenter: [number, number, number] = [0.04, 0.16, -0.03];
    const botCenter: [number, number, number] = [-0.04, -0.15, 0.03];
    const centerUv: [number, number] = [0.5, 0.5];

    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      // Top armor plate facet
      pushTri(topCenter, topRing[next], topRing[i], centerUv, rimUv[next], rimUv[i]);
      // Bottom armor plate facet
      pushTri(botCenter, botRing[i], botRing[next], centerUv, rimUv[i], rimUv[next]);
      // Molten sheared side bevel facets (UVs live right on the hot emissive border)
      pushTri(topRing[i], topRing[next], botRing[i], rimUv[i], rimUv[next], rimUv[i]);
      pushTri(topRing[next], botRing[next], botRing[i], rimUv[next], rimUv[next], rimUv[i]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  private createMoltenEdgeEmissiveTexture(): THREE.Texture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      // Dark charred gunmetal center transitioning into hot glowing sheared molten edges
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgb(12, 4, 2)');
      grad.addColorStop(0.46, 'rgb(32, 10, 3)');
      grad.addColorStop(0.68, 'rgb(210, 82, 16)');
      grad.addColorStop(0.86, 'rgb(255, 198, 102)');
      grad.addColorStop(1.0, 'rgb(255, 245, 190)');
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
   * 128x128 Painterly Multi-Lobe Cauliflower Smoke Puff with sculpted sunlit volume & feathered rim.
   */
  private createSmokePuffTexture(): THREE.Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      const half = size * 0.5;

      // Deterministic multi-lobe cauliflower cloud silhouette (top-left lit, bottom-right shaded)
      const lobes: ReadonlyArray<[number, number, number, number, number]> = [
        // [dx, dy, radius, brightness (0..255), alpha]
        [0, 2, 34, 215, 0.72],
        [-16, -12, 26, 252, 0.72],
        [15, -14, 25, 248, 0.68],
        [-22, 6, 24, 224, 0.66],
        [21, 8, 25, 206, 0.65],
        [-6, -22, 23, 255, 0.66],
        [6, 21, 24, 188, 0.64],
        [-14, 19, 21, 195, 0.58],
        [18, -2, 22, 230, 0.62],
        [-25, -4, 18, 236, 0.52],
        [12, 18, 19, 186, 0.52],
        [-2, -4, 29, 246, 0.74],
      ];

      for (let i = 0; i < lobes.length; i++) {
        const [dx, dy, r, lum, a] = lobes[i];
        const cx = half + dx;
        const cy = half + dy;
        const g = ctx.createRadialGradient(cx - r * 0.18, cy - r * 0.18, r * 0.08, cx, cy, r);
        const hi = Math.min(255, lum + 12);
        const mid = Math.max(140, lum - 14);
        const lo = Math.max(110, lum - 34);
        g.addColorStop(0.0, `rgba(${hi}, ${Math.min(255, hi - 2)}, ${Math.max(0, hi - 8)}, ${a})`);
        g.addColorStop(0.45, `rgba(${mid}, ${Math.max(0, mid - 3)}, ${Math.max(0, mid - 9)}, ${a * 0.76})`);
        g.addColorStop(0.78, `rgba(${lo}, ${Math.max(0, lo - 3)}, ${Math.max(0, lo - 8)}, ${a * 0.28})`);
        g.addColorStop(1.0, `rgba(${lo}, ${lo}, ${lo}, 0.0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft radial vignette mask to guarantee zero canvas-edge clipping when rotated
      ctx.globalCompositeOperation = 'destination-in';
      const mask = ctx.createRadialGradient(half, half, size * 0.14, half, half, half);
      mask.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      mask.addColorStop(0.68, 'rgba(255, 255, 255, 0.94)');
      mask.addColorStop(0.9, 'rgba(255, 255, 255, 0.32)');
      mask.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.fillStyle = mask;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'source-over';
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
