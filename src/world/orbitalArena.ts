import * as THREE from 'three';

export interface OrbitalArena {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  sunLight: THREE.DirectionalLight;
  getObstaclePushout(pos: THREE.Vector3, margin: number, outPush: THREE.Vector3): boolean;
  getLastHitKind(): 'none' | 'planet' | 'asteroid';
  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number,
    time: number
  ): void;
}

const PLANET_RADIUS = 4200;
const PLANET_CENTER = new THREE.Vector3(180, -4450, -950);
const CRUISER_CENTER = new THREE.Vector3(0, -35, -460);

const STAR_COUNT = 5400;
const DUST_COUNT = 320;
const DUST_BOX_SIZE = 220;
const DUST_HALF_BOX = DUST_BOX_SIZE * 0.5;

// Shared galactic coordinate frame: tilted plane sweeping diagonally across the upper-right obsidian sky
const GALACTIC_NORMAL = new THREE.Vector3(0.42, 0.80, 0.43).normalize();
const GALACTIC_CORE_SEED = new THREE.Vector3(0.54, 0.22, -0.82);
const GALACTIC_CORE_DIR = GALACTIC_CORE_SEED.clone()
  .addScaledVector(GALACTIC_NORMAL, -GALACTIC_CORE_SEED.dot(GALACTIC_NORMAL))
  .normalize();
const GALACTIC_V = new THREE.Vector3().crossVectors(GALACTIC_NORMAL, GALACTIC_CORE_DIR).normalize();

/** Deterministic seeded PRNG so the orbital field is always cleanly art-directed. */
function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Creates a procedural dark cratered basalt/regolith albedo & bump texture pair for orbital rocks. */
function createAsteroidRegolithMaps(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = createSeededRandom(44821);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (aCtx && bCtx) {
    // Deep matte carbonaceous basalt base
    aCtx.fillStyle = '#36383e';
    aCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    // Fine regolith mineral speckle & striations
    for (let i = 0; i < 1600; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1 + rand() * 3.5;
      const v = Math.floor(38 + rand() * 52);
      aCtx.fillStyle = `rgba(${v + 4}, ${v + 2}, ${v}, ${(0.22 + rand() * 0.35).toFixed(2)})`;
      aCtx.fillRect(x, y, r, r);

      const bv = Math.floor(88 + rand() * 88);
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.35)`;
      bCtx.fillRect(x, y, r, r);
    }

    // Impact micro-craters with dark shadowed bowls and pale ejecta rims
    for (let i = 0; i < 65; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rad = 3 + Math.pow(rand(), 1.8) * 18;

      const aGrad = aCtx.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad);
      aGrad.addColorStop(0.0, 'rgba(18, 19, 22, 0.72)');
      aGrad.addColorStop(0.68, 'rgba(26, 27, 31, 0.45)');
      aGrad.addColorStop(0.86, 'rgba(92, 90, 86, 0.36)');
      aGrad.addColorStop(1.0, 'rgba(54, 56, 62, 0.0)');
      aCtx.fillStyle = aGrad;
      aCtx.beginPath();
      aCtx.arc(cx, cy, rad, 0, Math.PI * 2);
      aCtx.fill();

      const bGrad = bCtx.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad);
      bGrad.addColorStop(0.0, 'rgba(20, 20, 20, 0.85)');
      bGrad.addColorStop(0.7, 'rgba(55, 55, 55, 0.55)');
      bGrad.addColorStop(0.88, 'rgba(215, 215, 215, 0.65)');
      bGrad.addColorStop(1.0, 'rgba(128, 128, 128, 0.0)');
      bCtx.fillStyle = bGrad;
      bCtx.beginPath();
      bCtx.arc(cx, cy, rad, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const tex of [map, bumpMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.needsUpdate = true;
  }

  return { map, bumpMap };
}

/** Creates a higher-detail smooth-shaded weathered cratered asteroid geometry with clean spherical UVs. */
function createAsteroidGeometry(seed: number, detail: number, elongation: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  const rand = createSeededRandom(seed);
  const ridges: Array<{ dir: THREE.Vector3; freq: number; amp: number; phase: number }> = [];
  for (let i = 0; i < 8; i++) {
    const dir = new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
    ridges.push({
      dir,
      freq: 2.0 + rand() * 4.2,
      amp: 0.06 + rand() * 0.11,
      phase: rand() * Math.PI * 2,
    });
  }

  const craters: Array<{ dir: THREE.Vector3; radius: number; depth: number }> = [];
  for (let i = 0; i < 6; i++) {
    craters.push({
      dir: new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize(),
      radius: 0.28 + rand() * 0.34,
      depth: 0.09 + rand() * 0.13,
    });
  }

  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dir = v.clone().normalize();
    let r = 1.0;

    for (let j = 0; j < ridges.length; j++) {
      const ridge = ridges[j];
      const wave = Math.sin(dir.dot(ridge.dir) * ridge.freq + ridge.phase);
      r += Math.abs(wave) * ridge.amp - ridge.amp * 0.45;
    }

    for (let j = 0; j < craters.length; j++) {
      const crater = craters[j];
      const angDist = Math.acos(THREE.MathUtils.clamp(dir.dot(crater.dir), -1, 1));
      if (angDist < crater.radius) {
        const t = angDist / crater.radius;
        const bowl = (1 - t * t) * crater.depth;
        const rim = Math.exp(-Math.pow((t - 0.88) / 0.12, 2)) * crater.depth * 0.28;
        r -= bowl - rim;
      }
    }

    v.copy(dir).multiplyScalar(Math.max(0.48, r));
    v.x *= 1.0 + elongation * 0.38;
    v.y *= 1.0 - elongation * 0.24;
    pos.setXYZ(i, v.x, v.y, v.z);

    // Spherical UV projection for seamless basalt regolith bump wrapping
    uvs[i * 2] = 0.5 + Math.atan2(dir.z, dir.x) / (Math.PI * 2);
    uvs[i * 2 + 1] = 0.5 - Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) / Math.PI;
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/** Creates a warm golden-white radial solar disc & optical corona texture. */
function createSunDiscTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size * 0.5;
    const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
    grad.addColorStop(0.0, 'rgba(255, 254, 245, 1.0)');
    grad.addColorStop(0.09, 'rgba(255, 248, 224, 0.98)');
    grad.addColorStop(0.22, 'rgba(255, 218, 152, 0.78)');
    grad.addColorStop(0.45, 'rgba(255, 174, 88, 0.28)');
    grad.addColorStop(0.75, 'rgba(215, 130, 58, 0.06)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a subtle warm champagne-gold 70mm anamorphic lens flare streak texture. */
function createAnamorphicFlareTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = width * 0.5;
    const cy = height * 0.5;

    const hGrad = ctx.createLinearGradient(0, cy, width, cy);
    hGrad.addColorStop(0.0, 'rgba(255, 185, 105, 0.0)');
    hGrad.addColorStop(0.24, 'rgba(255, 204, 135, 0.20)');
    hGrad.addColorStop(0.44, 'rgba(255, 238, 200, 0.72)');
    hGrad.addColorStop(0.5, 'rgba(255, 252, 240, 1.0)');
    hGrad.addColorStop(0.56, 'rgba(255, 238, 200, 0.72)');
    hGrad.addColorStop(0.76, 'rgba(255, 204, 135, 0.20)');
    hGrad.addColorStop(1.0, 'rgba(255, 185, 105, 0.0)');

    ctx.fillStyle = hGrad;
    ctx.fillRect(0, cy - 8, width, 16);

    ctx.globalCompositeOperation = 'destination-in';
    const vGrad = ctx.createLinearGradient(cx, 0, cx, height);
    vGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)');
    vGrad.addColorStop(0.4, 'rgba(255, 255, 255, 0.16)');
    vGrad.addColorStop(0.485, 'rgba(255, 255, 255, 0.88)');
    vGrad.addColorStop(0.5, 'rgba(255, 255, 255, 1.0)');
    vGrad.addColorStop(0.515, 'rgba(255, 255, 255, 0.88)');
    vGrad.addColorStop(0.6, 'rgba(255, 255, 255, 0.16)');
    vGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, width, height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a pitch-black obsidian deep-space sky dome with an aligned ultra-subtle dusty Milky Way band and solar corona. */
function createSpaceSkyDome(sunDirection: THREE.Vector3): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(7800, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uGalacticNormal: { value: GALACTIC_NORMAL.clone() },
      uGalacticCore: { value: GALACTIC_CORE_DIR.clone() },
      uGalacticV: { value: GALACTIC_V.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uGalacticNormal;
      uniform vec3 uGalacticCore;
      uniform vec3 uGalacticV;
      varying vec3 vDir;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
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
        float nxy0 = mix(nx00, nx10, f.y);
        float nxy1 = mix(nx01, nx11, f.y);
        return mix(nxy0, nxy1, f.z);
      }

      float fbm(vec3 p) {
        float v = 0.54 * noise3(p);
        p = p * 2.07 + vec3(17.1, 31.7, 11.3);
        v += 0.28 * noise3(p);
        p = p * 2.07 + vec3(17.1, 31.7, 11.3);
        v += 0.14 * noise3(p);
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);

        // True obsidian deep-space zenith so stars, horizon rim, and metallic ships pop
        vec3 col = vec3(0.001, 0.002, 0.0045);

        // Photorealistic ultra-subtle Milky Way aligned identically with the clustered starfield plane
        float galLat = dot(dir, uGalacticNormal);
        float outerHalo = exp(-galLat * galLat * 7.2);

        if (outerHalo > 0.005) {
          float galCoreAlign = clamp(dot(dir, uGalacticCore), -1.0, 1.0);
          float coreBulge = pow(0.5 + 0.5 * galCoreAlign, 3.0);

          // Thick outer unresolved star halo + tighter inner galactic disk slightly swollen near core
          float bandTightness = mix(34.0, 18.0, coreBulge * 0.65);
          float innerBand = exp(-galLat * galLat * bandTightness);

          // Galactic-frame coordinates elongate spiral star-clouds & dark rifts naturally along the plane
          vec3 galCoord = vec3(
            dot(dir, uGalacticCore),
            galLat * 2.35,
            dot(dir, uGalacticV)
          );
          vec3 mwWarp = vec3(
            noise3(galCoord * 3.2 + vec3(1.7, -2.1, 0.9)),
            noise3(galCoord * 3.2 + vec3(-3.2, 1.4, 2.6)),
            noise3(galCoord * 3.2 + vec3(2.3, 3.1, -1.8))
          ) - 0.5;

          float starCloudsMacro = fbm(galCoord * 4.4 + mwWarp * 1.15);
          float starCloudsFine = noise3(galCoord * 12.0 + mwWarp * 1.55);
          float cloudDensity = smoothstep(0.28, 0.80, starCloudsMacro * 0.66 + starCloudsFine * 0.34);

          // Delicate dark molecular dust-lane rifts (Great Rift style) carving sinuous absorption lanes
          float riftMacro = fbm(galCoord * 6.5 + mwWarp * 1.35 + vec3(5.2, -1.7, 3.4));
          float riftFilaments = noise3(galCoord * 16.5 - mwWarp * 1.20 + vec3(-2.8, 4.1, -6.3));
          float midplaneMask = exp(-galLat * galLat * 145.0);
          float darkRift = smoothstep(0.41, 0.72, riftMacro * 0.66 + riftFilaments * 0.34);
          float dustCarve = 1.0 - darkRift * (0.48 * innerBand + 0.44 * midplaneMask);

          // Faint silver-indigo outer spiral arms warming subtly toward the dusty galactic core
          vec3 silverIndigo = vec3(0.022, 0.031, 0.052);
          vec3 warmCoreDust = vec3(0.058, 0.047, 0.034);
          vec3 mwTint = mix(silverIndigo, warmCoreDust, coreBulge * 0.72);

          vec3 mwGlow = mwTint * (outerHalo * 0.24 + innerBand * (0.34 + 0.94 * cloudDensity)) * (0.62 + 0.64 * coreBulge);
          mwGlow *= clamp(dustCarve, 0.14, 1.0);

          // Strictly cap Milky Way glow <= 0.065 so deep space stays photorealistic obsidian
          col += min(mwGlow, vec3(0.065));
        }

        // Tight warm golden-amber solar corona scattering closely hugging the sun disc
        float sunDot = clamp(dot(dir, uSunDir), 0.0, 1.0);
        col += vec3(0.38, 0.24, 0.10) * pow(sunDot, 34.0) * 0.46;
        col += vec3(0.16, 0.10, 0.045) * pow(sunDot, 11.0) * 0.19;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = -100;
  skyMesh.frustumCulled = false;
  return skyMesh;
}

type ClusterSpectralMode = 'obCluster' | 'mixedCluster' | 'jewelCluster';

interface StarClusterSpec {
  dir: THREE.Vector3;
  sigmaRad: number;
  weight: number;
  mode: ClusterSpectralMode;
  eccentricity: number;
  angle: number;
}

/** Projects galactic longitude (lonRad from core) & latitude (latRad from plane) onto unit sphere. */
function dirFromGalactic(lonRad: number, latRad: number): THREE.Vector3 {
  const cosLat = Math.cos(latRad);
  const sinLat = Math.sin(latRad);
  const cosLon = Math.cos(lonRad);
  const sinLon = Math.sin(lonRad);
  return new THREE.Vector3()
    .addScaledVector(GALACTIC_CORE_DIR, cosLat * cosLon)
    .addScaledVector(GALACTIC_V, cosLat * sinLon)
    .addScaledVector(GALACTIC_NORMAL, sinLat)
    .normalize();
}

/**
 * Creates 8,600 astronomically realistic clustered 3D stars:
 * - ~46% concentrated in a Gaussian band along the tilted galactic plane
 * - ~18% in 14 realistic open star clusters & OB associations (Pleiades/Orion/Jewel-Box style) + 28 close binary pairs
 * - ~36% isotropic deep-field background stars
 * - Authentic power-law apparent magnitude distribution & blackbody spectral palette
 * - Vacuum-space steadiness & subtle optical 4-point diffraction/Airy-disc glints on brightest ~1.5% hero stars
 */
function createStarfield(): { points: THREE.Points; material: THREE.ShaderMaterial } {
  const rand = createSeededRandom(133742);
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  const sizes = new Float32Array(STAR_COUNT);
  const phases = new Float32Array(STAR_COUNT);
  const glints = new Float32Array(STAR_COUNT);

  const gaussianRand = (): number => {
    const u1 = Math.max(rand(), 1e-7);
    const u2 = rand();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(Math.PI * 2.0 * u2);
  };

  // True astrophysical blackbody spectral palette (O/B, A, F/G, K, M)
  const specOB = new THREE.Color(0xbad8ff); // O/B ice-blue
  const specA = new THREE.Color(0xf6f9ff);  // A pure white
  const specFG = new THREE.Color(0xfff3dc); // F/G warm solar white
  const specK = new THREE.Color(0xffd29d);  // K golden-amber
  const specM = new THREE.Color(0xffb485);  // M subtle pale red-orange

  const pickSpectralColor = (
    population: 'field' | 'galactic' | ClusterSpectralMode
  ): THREE.Color => {
    const p = rand();
    if (population === 'obCluster') {
      if (p < 0.56) return specOB;
      if (p < 0.88) return specA;
      if (p < 0.96) return specFG;
      return specK;
    }
    if (population === 'jewelCluster') {
      if (p < 0.34) return specOB;
      if (p < 0.68) return specA;
      if (p < 0.84) return specFG;
      if (p < 0.95) return specK;
      return specM;
    }
    if (population === 'mixedCluster') {
      if (p < 0.28) return specOB;
      if (p < 0.62) return specA;
      if (p < 0.84) return specFG;
      if (p < 0.95) return specK;
      return specM;
    }
    if (population === 'galactic') {
      if (p < 0.24) return specOB;
      if (p < 0.54) return specA;
      if (p < 0.79) return specFG;
      if (p < 0.93) return specK;
      return specM;
    }
    // Isotropic deep-field background
    if (p < 0.14) return specOB;
    if (p < 0.42) return specA;
    if (p < 0.72) return specFG;
    if (p < 0.90) return specK;
    return specM;
  };

  // 14 realistic open star clusters & OB associations across the galactic plane & deep sky
  const clusters: StarClusterSpec[] = [
    // Prominent forward upper-right Milky Way & obsidian sky clusters
    { dir: dirFromGalactic(-0.18, 0.055), sigmaRad: 0.022, weight: 1.35, mode: 'obCluster', eccentricity: 1.24, angle: 0.4 },   // Pleiades-style OB knot
    { dir: dirFromGalactic(-0.48, -0.085), sigmaRad: 0.036, weight: 1.45, mode: 'obCluster', eccentricity: 1.32, angle: 1.1 },  // Orion-OB1 association
    { dir: dirFromGalactic(0.08, -0.018), sigmaRad: 0.044, weight: 1.55, mode: 'mixedCluster', eccentricity: 1.28, angle: 0.2 }, // Galactic core star cloud
    { dir: dirFromGalactic(0.34, 0.042), sigmaRad: 0.021, weight: 1.10, mode: 'jewelCluster', eccentricity: 1.14, angle: 2.0 },  // Jewel Box open cluster
    { dir: dirFromGalactic(-0.76, 0.032), sigmaRad: 0.017, weight: 1.00, mode: 'obCluster', eccentricity: 1.12, angle: 0.8 },    // Double Cluster A (h Persei)
    { dir: dirFromGalactic(-0.69, 0.056), sigmaRad: 0.017, weight: 0.95, mode: 'obCluster', eccentricity: 1.16, angle: 2.3 },    // Double Cluster B (chi Persei)
    { dir: new THREE.Vector3(-0.56, 0.58, -0.59).normalize(), sigmaRad: 0.032, weight: 1.00, mode: 'mixedCluster', eccentricity: 1.18, angle: 1.5 }, // Upper-left Beehive cluster
    // Wider sky & outer galactic arm associations
    { dir: dirFromGalactic(0.68, -0.068), sigmaRad: 0.038, weight: 1.05, mode: 'jewelCluster', eccentricity: 1.22, angle: 0.6 },
    { dir: dirFromGalactic(1.06, 0.022), sigmaRad: 0.030, weight: 0.95, mode: 'obCluster', eccentricity: 1.26, angle: 1.9 },
    { dir: dirFromGalactic(1.74, -0.042), sigmaRad: 0.028, weight: 0.90, mode: 'mixedCluster', eccentricity: 1.15, angle: 2.7 },
    { dir: dirFromGalactic(2.62, 0.030), sigmaRad: 0.034, weight: 0.95, mode: 'obCluster', eccentricity: 1.20, angle: 0.3 },
    { dir: dirFromGalactic(-2.12, -0.052), sigmaRad: 0.026, weight: 0.90, mode: 'obCluster', eccentricity: 1.18, angle: 1.2 },
    { dir: new THREE.Vector3(0.08, 0.92, 0.38).normalize(), sigmaRad: 0.032, weight: 0.85, mode: 'mixedCluster', eccentricity: 1.14, angle: 2.1 },
    { dir: new THREE.Vector3(-0.62, -0.22, 0.75).normalize(), sigmaRad: 0.030, weight: 0.85, mode: 'jewelCluster', eccentricity: 1.20, angle: 0.9 },
  ];

  // Precompute local tangent basis for each cluster
  const clusterBases = clusters.map((c) => {
    const ref = Math.abs(c.dir.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(ref, c.dir).normalize();
    const v = new THREE.Vector3().crossVectors(c.dir, u).normalize();
    return { u, v };
  });

  // Population budgets: ~46% galactic plane, ~18% open clusters + binary pairs, ~36% isotropic deep field
  const galacticCount = Math.round(STAR_COUNT * 0.46); // 3,956
  const binaryPairs = 28;                              // 56 stars (28 close pairs)
  const clusterTotalCount = Math.round(STAR_COUNT * 0.18) - binaryPairs * 2; // 1,492

  const totalClusterWeight = clusters.reduce((acc, c) => acc + c.weight, 0);
  const clusterCounts = clusters.map((c) => Math.max(40, Math.round((c.weight / totalClusterWeight) * clusterTotalCount)));
  // Adjust first cluster count so sum equals clusterTotalCount exactly
  const assignedClusterStars = clusterCounts.reduce((acc, n) => acc + n, 0);
  clusterCounts[0] += clusterTotalCount - assignedClusterStars;

  const tempDir = new THREE.Vector3();
  const tempColor = new THREE.Color();
  const upRef = new THREE.Vector3(0, 1, 0);
  const altRef = new THREE.Vector3(1, 0, 0);
  const binU = new THREE.Vector3();
  const binV = new THREE.Vector3();

  let writeIdx = 0;

  const writeStar = (
    dir: THREE.Vector3,
    baseColor: THREE.Color,
    magRollOverride?: number
  ): void => {
    if (writeIdx >= STAR_COUNT) return;
    const i = writeIdx++;

    const radius = 6050 + rand() * 1350;
    positions[i * 3] = dir.x * radius;
    positions[i * 3 + 1] = dir.y * radius;
    positions[i * 3 + 2] = dir.z * radius;

    // Authentic power-law apparent magnitude distribution:
    // ~78% razor-fine pinprick dust, ~18% crisp medium stars, ~4% bright 1st-magnitude hero stars
    // (with top ~1.5% receiving subtle 4-point optical diffraction/Airy-disc glints)
    const magRoll = magRollOverride !== undefined ? magRollOverride : rand();
    let brightness = 0.4;
    let size = 1.0;
    let glint = 0.0;

    if (magRoll >= 0.985) {
      // Top ~1.5% 1st-magnitude hero stars with delicate optical 4-point diffraction glints
      glint = 0.42 + rand() * 0.58;
      size = 6.2 + rand() * 2.8;
      brightness = 0.88 + rand() * 0.16;
    } else if (magRoll >= 0.96) {
      // Remaining ~2.5% bright 1st/2nd-magnitude stars (crisp pinpoint, no spikes)
      size = 2.45 + rand() * 1.15;
      brightness = 0.80 + rand() * 0.20;
    } else if (magRoll >= 0.78) {
      // ~18% crisp medium stars
      const t = (magRoll - 0.78) / 0.18;
      size = 1.38 + Math.pow(t, 1.4) * 0.96;
      brightness = 0.56 + t * 0.28;
    } else {
      // ~78% razor-fine faint pinprick star dust
      const t = magRoll / 0.78;
      size = 0.68 + Math.pow(t, 2.1) * 0.66;
      brightness = 0.22 + Math.pow(t, 1.75) * 0.34;
    }

    // Subtle per-star spectral micro-variation so no two stars share identical RGB
    tempColor.copy(baseColor);
    const tintShift = (rand() - 0.5) * 0.05;
    colors[i * 3] = THREE.MathUtils.clamp((tempColor.r + tintShift) * brightness, 0, 1.15);
    colors[i * 3 + 1] = THREE.MathUtils.clamp(tempColor.g * brightness, 0, 1.15);
    colors[i * 3 + 2] = THREE.MathUtils.clamp((tempColor.b - tintShift) * brightness, 0, 1.15);

    sizes[i] = size;
    phases[i] = rand() * Math.PI * 2;
    glints[i] = glint;
  };

  // 1. ~46% Galactic Plane Concentration (tight thin-disk core + softer thick-disk wings, denser toward core)
  for (let i = 0; i < galacticCount; i++) {
    const isThinDisk = rand() < 0.66;
    const latSigma = isThinDisk ? 0.072 : 0.185;
    const lat = THREE.MathUtils.clamp(gaussianRand() * latSigma, -1.15, 1.15);

    // Mild concentration toward galactic core longitude (lon = 0 in upper-right sky)
    let lon = (rand() * 2 - 1) * Math.PI;
    if (rand() < 0.45) {
      lon = gaussianRand() * 0.95;
    }

    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    tempDir
      .set(0, 0, 0)
      .addScaledVector(GALACTIC_CORE_DIR, cosLat * Math.cos(lon))
      .addScaledVector(GALACTIC_V, cosLat * Math.sin(lon))
      .addScaledVector(GALACTIC_NORMAL, sinLat)
      .normalize();

    // Subtle natural dark-rift density thinning right along patchy dust lanes
    const riftWave = Math.sin(lon * 3.1 + 0.7) * 0.025 + Math.cos(lon * 6.4 - 1.1) * 0.015;
    const inDarkRift = Math.abs(lat - riftWave) < 0.026 && Math.cos(lon) > -0.25 && rand() < 0.58;
    const magRoll = inDarkRift ? rand() * 0.72 : undefined;

    writeStar(tempDir, pickSpectralColor('galactic'), magRoll);
  }

  // 2. 14 Realistic Open Star Clusters & OB Associations
  for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
    const cluster = clusters[cIdx];
    const basis = clusterBases[cIdx];
    const count = clusterCounts[cIdx];
    const cosA = Math.cos(cluster.angle);
    const sinA = Math.sin(cluster.angle);

    for (let s = 0; s < count; s++) {
      // Dense core (55%) + softer outer cluster halo (45%) with realistic Gaussian falloff
      const radialScale = s < count * 0.55 ? cluster.sigmaRad * 0.55 : cluster.sigmaRad * 1.18;
      const gx = gaussianRand() * radialScale * cluster.eccentricity;
      const gy = gaussianRand() * (radialScale / cluster.eccentricity);
      const du = gx * cosA - gy * sinA;
      const dv = gx * sinA + gy * cosA;

      tempDir
        .copy(cluster.dir)
        .addScaledVector(basis.u, du)
        .addScaledVector(basis.v, dv)
        .normalize();

      // Anchor each cluster with 2-3 bright cluster-core jewel members + authentic faint member skirt
      let magOverride: number | undefined;
      let starColor = pickSpectralColor(cluster.mode);
      if (s === 0) {
        magOverride = 0.987 + rand() * 0.012; // Hero cluster jewel with delicate optical glint
        starColor = cluster.mode === 'jewelCluster' ? specK : specOB;
      } else if (s <= 2) {
        magOverride = 0.962 + rand() * 0.022;
        starColor = cluster.mode === 'obCluster' ? specOB : specA;
      } else if (s <= 9) {
        magOverride = 0.80 + rand() * 0.16;
      }

      writeStar(tempDir, starColor, magOverride);
    }
  }

  // 3. 28 Close Visual/Physical Binary Star Pairs (e.g. Albireo-style golden K + ice-blue B/A pairs)
  for (let b = 0; b < binaryPairs; b++) {
    // Place ~60% near the forward/galactic sky and ~40% across the deep sky
    if (b < 17) {
      const lon = gaussianRand() * 0.85;
      const lat = gaussianRand() * 0.22;
      const cosLat = Math.cos(lat);
      tempDir
        .set(0, 0, 0)
        .addScaledVector(GALACTIC_CORE_DIR, cosLat * Math.cos(lon))
        .addScaledVector(GALACTIC_V, cosLat * Math.sin(lon))
        .addScaledVector(GALACTIC_NORMAL, Math.sin(lat))
        .normalize();
    } else {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      tempDir.set(s * Math.cos(theta), u, s * Math.sin(theta));
    }

    const ref = Math.abs(tempDir.y) < 0.85 ? upRef : altRef;
    binU.crossVectors(ref, tempDir).normalize();
    binV.crossVectors(tempDir, binU).normalize();

    const pairStyle = rand();
    const primaryCol = pairStyle < 0.45 ? specK : pairStyle < 0.8 ? specOB : specFG;
    const secondaryCol = pairStyle < 0.45 ? specOB : pairStyle < 0.8 ? specA : specK;

    // Primary star
    const primaryMag = b < 6 ? 0.986 + rand() * 0.012 : 0.84 + rand() * 0.14;
    writeStar(tempDir, primaryCol, primaryMag);

    // Close companion offset by 0.0028..0.0062 radians (~10-21 arcminutes visual separation)
    const sep = 0.0028 + rand() * 0.0034;
    const pa = rand() * Math.PI * 2;
    tempDir
      .addScaledVector(binU, Math.cos(pa) * sep)
      .addScaledVector(binV, Math.sin(pa) * sep)
      .normalize();
    writeStar(tempDir, secondaryCol, 0.76 + rand() * 0.16);
  }

  // 4. ~36% Isotropic Deep-Field Background Stars
  while (writeIdx < STAR_COUNT) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    tempDir.set(s * Math.cos(theta), u, s * Math.sin(theta));
    writeStar(tempDir, pickSpectralColor('field'));
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aGlint', new THREE.BufferAttribute(glints, 1));

  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: dpr },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aPhase;
      attribute float aGlint;
      uniform float uTime;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vSteady;
      varying float vGlint;

      void main() {
        vColor = aColor;
        vGlint = aGlint;
        // Vacuum-space steadiness: bright/medium stars rock-steady, only tiniest pinpricks show barely perceptible sub-pixel scintillation
        float microScint = (1.0 - smoothstep(0.82, 1.85, aSize)) * 0.036;
        vSteady = 1.0 - microScint * (0.5 + 0.5 * sin(uTime * 0.8 + aPhase));
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vSteady;
      varying float vGlint;

      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float r = length(c);
        if (r > 0.5) discard;
        float d2 = r * r;

        // Hero stars use a larger sprite solely to contain optical rays; tighten nucleus exponent so star stays pinpoint
        float isHero = step(0.01, vGlint);
        float coreExp = mix(34.0, 92.0, isHero);
        float haloExp = mix(10.5, 28.0, isHero);

        float core = exp(-d2 * coreExp);
        float airyHalo = exp(-d2 * haloExp) * mix(0.30, 0.22, isHero);

        // Subtle Hasselblad/IMAX 4-point optical diffraction & first Airy ring on brightest ~1.5% hero stars
        float diffraction = 0.0;
        if (vGlint > 0.01) {
          // ~18 deg rotated aperture diffraction cross so rays look genuinely optical, never pixel-grid aligned
          vec2 rc = vec2(c.x * 0.951 - c.y * 0.309, c.x * 0.309 + c.y * 0.951);
          float edgeMask = smoothstep(0.49, 0.15, r);
          float rayH = exp(-abs(rc.y) * 44.0) * exp(-abs(rc.x) * 7.6);
          float rayV = exp(-abs(rc.x) * 44.0) * exp(-abs(rc.y) * 7.6);
          float airyRing = exp(-pow((r - 0.145) * 28.0, 2.0)) * 0.075;
          diffraction = ((rayH + rayV) * 0.32 + airyRing) * edgeMask * vGlint;
        }

        float alpha = clamp((core + airyHalo + diffraction) * vSteady, 0.0, 1.0);
        // Strictly controlled below excessive bloom glare for authentic Hasselblad orbital exposure
        vec3 rgb = min(vColor * (1.02 + core * 0.30 + diffraction * 0.24), vec3(1.14));
        gl_FragColor = vec4(rgb, alpha);
      }
    `,
  });

  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  return { points, material };
}

const PLANET_NOISE_GLSL = /* glsl */ `
  float pHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float pNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    float n000 = pHash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = pHash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = pHash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = pHash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = pHash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = pHash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = pHash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = pHash31(i + vec3(1.0, 1.0, 1.0));

    float x00 = mix(n000, n100, u.x);
    float x10 = mix(n010, n110, u.x);
    float x01 = mix(n001, n101, u.x);
    float x11 = mix(n011, n111, u.x);
    return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
  }

  float pFbm2(vec3 p) {
    float v = 0.65 * pNoise3(p);
    p = p * 2.09 + vec3(13.1, -8.3, 6.7);
    v += 0.35 * pNoise3(p);
    return v;
  }

  float pFbm3(vec3 p) {
    float v = 0.54 * pNoise3(p);
    p = p * 2.07 + vec3(11.3, -7.1, 5.7);
    v += 0.28 * pNoise3(p);
    p = p * 2.07 + vec3(11.3, -7.1, 5.7);
    v += 0.14 * pNoise3(p);
    return v;
  }

  float pFbm5(vec3 p) {
    float v = 0.0;
    float a = 0.50;
    for (int i = 0; i < 5; i++) {
      v += a * pNoise3(p);
      p = p * 2.06 + vec3(13.7, -9.2, 6.1);
      a *= 0.50;
    }
    return v;
  }

  // Fast 3-octave ridged multi-fractal for razor-sharp tectonic mountain spines, fjord ridges & alpine crests
  float pRidged3(vec3 p) {
    float v = 0.0;
    float a = 0.56;
    float w = 1.0;
    for (int i = 0; i < 3; i++) {
      float n = 1.0 - abs(pNoise3(p) * 2.0 - 1.0);
      n = n * n * w;
      w = clamp(n * 1.9, 0.22, 1.0);
      v += a * n;
      p = p * 2.13 + vec3(19.3, -11.7, 7.9);
      a *= 0.48;
    }
    return v;
  }

  // Evaluates a distortion-free 3D tangent-plane spiral hurricane eye, stadium-effect eyewall & cirrus outflow on unit sphere P
  vec2 evalCyclone(vec3 p, vec3 center, float radiusRad, float spin, float eyeRatio, float pxScale, float pxFine) {
    float dotC = dot(p, center);
    float cosR = cos(radiusRad);
    if (dotC <= cosR) return vec2(0.0, 1.0);

    vec3 ref = abs(center.y) < 0.85 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 uAxis = normalize(cross(ref, center));
    vec3 vAxis = cross(center, uAxis);

    float px = dot(p, uAxis);
    float py = dot(p, vAxis);
    float dist = length(vec2(px, py));
    float rn = dist / sin(radiusRad);
    if (rn >= 1.0) return vec2(0.0, 1.0);

    float invR = 1.0 - rn;
    float swirl = invR * invR * spin;
    float cs = cos(swirl);
    float sn = sin(swirl);
    float rx = px * cs - py * sn;
    float ry = px * sn + py * cs;

    vec3 sp = center * dotC + uAxis * rx + vAxis * ry;
    float turbMacro = pFbm3(sp * 38.0 + vec3(2.4, -1.7, 3.1));
    float turbFine = pFbm2(sp * 102.0 + vec3(-4.1, 3.2, -1.8));
    // High-frequency convective eyewall striations & overshooting turrets (150 + 340 Hz, AA-gated)
    float stria150 = pxScale > 0.01 ? pNoise3(sp * 150.0 + vec3(1.8, -3.4, 2.2)) : 0.5;
    float stria340 = pxFine > 0.01 ? pNoise3(sp * 340.0 + vec3(-5.2, 2.7, -4.1)) : 0.5;
    float striaWave = (stria150 - 0.5) * 0.58 * pxScale + (stria340 - 0.5) * 0.40 * pxFine;

    float theta = atan(ry, rx) + (turbMacro - 0.5) * 1.52 + striaWave * 0.30;
    float logR = log(rn + 0.032) + (turbFine - 0.5) * 0.22 + (stria150 - 0.5) * 0.06 * pxScale;
    float dirSign = sign(spin);

    float armsA = 0.5 + 0.5 * sin(theta * 2.0 - logR * 5.0 * dirSign);
    float armsB = 0.5 + 0.5 * sin(theta * 3.0 - logR * 8.6 * dirSign + 1.3);
    float armsC = 0.5 + 0.5 * sin(theta * 5.0 - logR * 15.2 * dirSign + turbFine * 2.4);
    float arms = pow(clamp(armsA * 0.54 + armsB * 0.31 + armsC * 0.15 * pxScale, 0.0, 1.0), 1.42);

    // Razor-crisp dark-teal ocean eye clarity framed by a towering concentric stadium-effect eyewall collar
    float eyeEdge = rn + (turbMacro - 0.5) * 0.018 + (stria150 - 0.5) * 0.008 * pxScale;
    float eyeMask = smoothstep(eyeRatio * 0.64, eyeRatio * 1.18, eyeEdge);
    float eyeDist = (rn - eyeRatio * 1.24) / (eyeRatio * 0.68);
    float outerRingDist = (rn - eyeRatio * 2.15) / (eyeRatio * 0.85);
    float eyewall =
      exp(-(eyeDist * eyeDist)) * (0.84 + 0.34 * turbFine + striaWave * 0.72) +
      exp(-(outerRingDist * outerRingDist)) * (0.34 + 0.26 * armsB) * (0.68 + 0.32 * turbFine);

    // Crisp outer filamentous cirrus outflow wisps streaming off the cyclone skirt
    float outflowMask = smoothstep(0.30, 0.88, rn) * pow(invR, 0.52);
    float outflowWisp =
      pow(clamp(armsC * 0.64 + (1.0 - abs(stria150 * 2.0 - 1.0)) * 0.46, 0.0, 1.0), 1.85) *
      outflowMask * (0.30 + 0.26 * pxScale);

    float cloudBreakup = smoothstep(0.24, 0.76, turbMacro * 0.48 + turbFine * 0.52 + striaWave * 0.48);
    float density =
      (eyewall * 0.98 +
       pow(invR, 0.68) * (0.14 + 0.86 * arms) * (0.25 + 0.98 * cloudBreakup) +
       outflowWisp) * eyeMask;
    return vec2(clamp(density, 0.0, 1.0), eyeMask);
  }

  // 3-Layer ISS orbital cloud morphology (Voronoi-free for fast mobile Retina performance):
  //   x = total cloud density
  //   y = towering cumulonimbus / hurricane eyewall altitude factor (for 3D self-shadowing)
  //   z = high-altitude jet-stream cirrus fraction
  //   w = marine stratocumulus popcorn breakup fraction
  vec4 evalOrbitalCloudLayers(vec3 p, float time, float pxScale, float pxFine) {
    // Gentle atmospheric super-rotation drift along orbital wind vector
    float drift = time * 0.00055;
    float cd = cos(drift);
    float sd = sin(drift);
    vec3 q = vec3(p.x * cd - p.z * sd, p.y, p.x * sd + p.z * cd);

    // Hero swirling hurricane right beneath the VX-9 Valkyrie's right wing + secondary horizon storms
    vec2 cyc1 = evalCyclone(q, normalize(vec3(0.072, 0.992, 0.098)), 0.078, 8.8, 0.092, pxScale, pxFine);
    vec2 cyc2 = evalCyclone(q, normalize(vec3(-0.185, 0.974, -0.105)), 0.088, -7.4, 0.098, pxScale, pxFine);
    vec2 cyc3 = evalCyclone(q, normalize(vec3(0.24, 0.955, -0.17)), 0.082, 7.0, 0.094, pxScale, pxFine);

    float vortex = max(cyc1.x, max(cyc2.x * 0.92, cyc3.x * 0.88));
    float eyeCarve = min(cyc1.y, min(cyc2.y, cyc3.y));

    // Macro synoptic domain warp for organic frontal cloud bands
    vec3 warp = vec3(
      pFbm2(q * 14.0 + vec3(4.1, -2.3, 1.7)),
      pFbm2(q * 14.0 + vec3(-3.2, 5.4, -2.8)),
      pFbm2(q * 14.0 + vec3(1.9, -4.1, 6.2))
    ) - 0.5;

    // LAYER 2: Towering Billowing Cumulonimbus & Synoptic Frontal Cloud Decks
    float macroBanks = pFbm3(q * 17.5 + warp * 1.18);
    float cumulusTurrets = pFbm3(q * 46.0 + warp * 1.65);

    float cell95 = pxScale > 0.01 ? pNoise3(q * 96.0 + warp * 2.05) : 0.5;
    float cell220 = pxFine > 0.01 ? pNoise3(q * 225.0 + warp * 2.55) : 0.5;
    float cell460 = pxFine > 0.01 ? pNoise3(q * 465.0 + warp * 3.05) : 0.5;
    float billow95 = (smoothstep(0.18, 0.86, cell95) - 0.5) * 0.175 * pxScale;
    float billow220 = (smoothstep(0.20, 0.84, cell220) - 0.5) * 0.118 * pxFine;
    float billow460 = (cell460 - 0.5) * 0.072 * pxFine;

    float rawCumulus = macroBanks * 0.53 + cumulusTurrets * 0.37 + 0.05 + billow95 + billow220 + billow460;
    float cumulusMask = smoothstep(0.495, 0.680, rawCumulus) * eyeCarve;
    float anvilTower = smoothstep(0.555, 0.785, rawCumulus) * eyeCarve;

    // LAYER 1: Organic Marine Stratocumulus Popcorn Clouds (1 single fast pNoise3 tap — zero Voronoi loops!)
    float stratZone = smoothstep(0.40, 0.72, pNoise3(q * 11.2 + vec3(-3.8, 2.1, 4.9)));
    float marineStrat = 0.0;
    if (stratZone > 0.02 && pxScale > 0.04) {
      vec3 stratWarp = warp * 1.85 + vec3(cell95 - 0.5, cell220 - 0.5, cell95 - 0.5) * 0.45;
      float stratPop = pNoise3(q * 76.0 + stratWarp);
      float closedCells = smoothstep(0.36, 0.78, stratPop);
      float puffBreakup = smoothstep(0.32, 0.76, cell95 * 0.58 + cell220 * 0.42);
      marineStrat = closedCells * (0.45 + 0.65 * puffBreakup) * 0.72 * stratZone * (0.30 + 0.70 * pxScale) * eyeCarve;
    }

    // LAYER 3: Stretched High-Altitude Jet-Stream Cirrus Wisps flowing along curved Rossby streamlines
    float jetWave = sin(q.x * 6.4 + q.z * 4.1) * 0.13 + cos(q.z * 7.6 - q.x * 3.2) * 0.085;
    vec3 jetP = vec3(
      q.x * 24.0 + warp.z * 2.2,
      (q.y + jetWave) * 76.0 + warp.y * 1.7,
      q.z * 18.0 - warp.x * 2.0
    );
    float jetCorridor = smoothstep(0.40, 0.74, pNoise3(vec3(q.x * 6.8, (q.y + jetWave) * 15.0, q.z * 6.8) + vec3(2.4, -3.1, 1.5)));
    float cirrusSheet = pFbm2(jetP);
    float cirrusFibers = pxScale > 0.01 ? (1.0 - abs(pNoise3(jetP * vec3(2.4, 3.6, 2.2) + vec3(4.1, -2.7, 3.3)) * 2.0 - 1.0)) : 0.5;
    float cirrusRaw = cirrusSheet * 0.66 + (cirrusFibers - 0.5) * 0.36 * pxScale;
    float cirrusMask = smoothstep(0.545, 0.795, cirrusRaw) * (0.28 + 0.72 * jetCorridor) * 0.44 * eyeCarve;

    float lowerDeck = max(max(cumulusMask, marineStrat * 0.84), vortex * 0.98);
    float totalDensity = clamp(max(lowerDeck, cirrusMask) + cirrusMask * 0.20 * (1.0 - lowerDeck), 0.0, 1.0);
    float towerHeight = clamp(max(vortex * 1.08, max(cumulusMask * 0.72 + anvilTower * 0.34, marineStrat * 0.36)), 0.0, 1.0);
    float cirrusOnly = clamp(cirrusMask * (1.0 - smoothstep(0.14, 0.62, lowerDeck)) * 2.1, 0.0, 1.0);

    return vec4(totalDensity, towerHeight, cirrusOnly, marineStrat);
  }

  // Super-lean cloud density shadow evaluator: ONLY 1 cyclone warp + 1 pFbm2 (~5-6 noise taps total!)
  float evalCloudShadowFast(vec3 p, float time) {
    float drift = time * 0.00055;
    float cd = cos(drift);
    float sd = sin(drift);
    vec3 q = vec3(p.x * cd - p.z * sd, p.y, p.x * sd + p.z * cd);

    // 1 fast cyclone warp aligned with the hero hurricane beneath the right wing
    float vortex = 0.0;
    float eyeCarve = 1.0;
    vec3 cCenter = normalize(vec3(0.072, 0.992, 0.098));
    float dotC = dot(q, cCenter);
    if (dotC > 0.99696) {
      vec3 uAxis = normalize(cross(vec3(1.0, 0.0, 0.0), cCenter));
      vec3 vAxis = cross(cCenter, uAxis);
      float px = dot(q, uAxis);
      float py = dot(q, vAxis);
      float rn = length(vec2(px, py)) / 0.07792;
      if (rn < 1.0) {
        float invR = 1.0 - rn;
        float swirl = invR * invR * 8.8;
        float cs = cos(swirl);
        float sn = sin(swirl);
        float rx = px * cs - py * sn;
        float ry = px * sn + py * cs;
        vec3 sp = cCenter * dotC + uAxis * rx + vAxis * ry;
        float turb = pNoise3(sp * 38.0 + vec3(2.4, -1.7, 3.1));
        float theta = atan(ry, rx) + (turb - 0.5) * 1.45;
        float logR = log(rn + 0.032);
        float arms = pow(clamp(0.5 + 0.5 * sin(theta * 2.0 - logR * 5.0), 0.0, 1.0), 1.35);
        eyeCarve = smoothstep(0.059, 0.109, rn + (turb - 0.5) * 0.018);
        float eyeDist = (rn - 0.114) / 0.063;
        float eyewall = exp(-(eyeDist * eyeDist)) * (0.88 + 0.25 * turb);
        vortex = clamp((eyewall + pow(invR, 0.68) * (0.18 + 0.82 * arms) * (0.35 + 0.75 * turb)) * eyeCarve, 0.0, 1.0);
      }
    }

    // 1 fast macro warp (3 single pNoise3 taps) + 1 pFbm2 (2 taps) aligned with synoptic cloud banks
    vec3 fastWarp = vec3(
      pNoise3(q * 14.0 + vec3(4.1, -2.3, 1.7)),
      pNoise3(q * 14.0 + vec3(-3.2, 5.4, -2.8)),
      pNoise3(q * 14.0 + vec3(1.9, -4.1, 6.2))
    ) - 0.5;
    float deck = pFbm2(q * 17.5 + fastWarp * 1.18);
    float cumulus = smoothstep(0.505, 0.70, deck) * eyeCarve;
    return max(cumulus, vortex * 0.96);
  }
`;

/**
 * Builds the colossal sunlit orbital planet using infinite-resolution procedural GPU GLSL shaders:
 * - Genuine 8K ISS-style continents, dendritic river valleys, coastal sediment plumes, turquoise reefs & snow-dusted alpine ranges
 * - Mesoscale ocean wind-slick variation along the golden solar reflection corridor (champagne-gold calms vs amber ripples)
 * - Geometrically projected 3D cloud drop-shadows cast directly onto the ocean and landmasses below
 * - 3-layer volumetric orbital cloud deck (marine stratocumulus cells, towering cumulonimbus/hurricane eyewalls, jet-stream cirrus)
 * - Razor-thin bloom-safe azure/golden Fresnel horizon atmosphere
 */
function createPlanetSystem(sunDirection: THREE.Vector3): {
  planetGroup: THREE.Group;
  surfaceMat: THREE.ShaderMaterial;
  cloudMat: THREE.ShaderMaterial;
} {
  const planetGroup = new THREE.Group();
  planetGroup.position.copy(PLANET_CENTER);

  // 1. Infinite-resolution 8K GPU procedural planetary surface (water wind-slicks, sediment plumes, rivers, alpine ranges, cloud shadows)
  const surfaceGeo = new THREE.SphereGeometry(PLANET_RADIUS, 80, 52);
  const surfaceMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vUnitDir;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUnitDir = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      varying vec3 vUnitDir;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      ${PLANET_NOISE_GLSL}

      void main() {
        vec3 P = normalize(vUnitDir);
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Screen-space derivative anti-aliasing keeps low-orbit terrain 8K-sharp with zero distant horizon moire
        float fw = length(fwidth(P));
        float pxScale180 = clamp(1.0 - fw * 180.0, 0.0, 1.0);
        float pxScale380 = clamp(1.0 - fw * 380.0, 0.0, 1.0);
        float pxScale780 = clamp(1.0 - fw * 780.0, 0.0, 1.0);

        // Domain-warped crisp low-orbit continents, jagged fjord coastlines, archipelagos & ridged mountain ranges
        vec3 cWarp = vec3(
          pFbm2(P * 11.0 + vec3(2.1, -1.7, 3.4)),
          pFbm2(P * 11.0 + vec3(-4.3, 2.8, -1.2)),
          pFbm2(P * 11.0 + vec3(1.5, -3.9, 2.7))
        ) - 0.5;

        float macroLand = pFbm5(P * 13.5 + cWarp * 1.15 + vec3(0.42, -0.18, 0.35));
        float fineCoast = pFbm3(P * 55.0 + cWarp * 1.95);
        float microCoast = mix(0.5, pNoise3(P * 190.0 + cWarp * 2.4), pxScale180);
        float grain380 = pNoise3(P * 380.0 + vec3(7.3, -4.1, 2.9));
        float grain780 = pNoise3(P * 780.0 + vec3(-3.7, 8.2, -5.4));

        // Ridged multi-fractal tectonic mountain belts & highland canyon spurs
        float mountainBelt = pRidged3(P * 32.0 + cWarp * 1.45 + vec3(-2.4, 3.8, 1.9));
        float ridgeSpurs = pRidged3(P * 96.0 + cWarp * 1.85);
        float microRidges = (1.0 - abs(grain380 * 2.0 - 1.0)) * pxScale380;

        float baseElev =
          macroLand * 0.725 +
          fineCoast * 0.195 +
          (microCoast - 0.5) * 0.068 +
          (grain380 - 0.5) * 0.022 * pxScale380 +
          (grain780 - 0.5) * 0.011 * pxScale780;

        // Crisp offshore archipelago island chains breaking up the sunlit ocean corridor
        float shelfBand = smoothstep(0.465, 0.520, baseElev) * (1.0 - smoothstep(0.525, 0.548, baseElev));
        float islandChain = pRidged3(P * 124.0 + cWarp * 2.2);
        float archipelagoBoost = smoothstep(0.52, 0.84, islandChain) * shelfBand * 0.048 * (0.40 + 0.60 * pxScale180);

        float elev = baseElev + archipelagoBoost;

        // Carve an expansive sunlit ocean bay directly under the hero hurricane on the right
        float bayDist = length(P - normalize(vec3(0.065, 0.992, 0.095)));
        elev -= smoothstep(0.11, 0.02, bayDist) * 0.11;

        float seaLevel = 0.526;
        float isLand = smoothstep(seaLevel - 0.0022, seaLevel + 0.0032, elev);
        float oceanMask = 1.0 - isLand;

        // Dendritic river drainage valleys & lowland braided river deltas (evaluated early to feed coastal sediment plumes!)
        float rValA = abs(pFbm2(P * 44.0 + cWarp * 1.85) * 2.0 - 1.0);
        float rValB = abs(pNoise3(P * 94.0 + cWarp * 2.25) * 2.0 - 1.0);
        float mainRiver = 1.0 - smoothstep(0.016, 0.082, rValA);
        float tribRiver = (1.0 - smoothstep(0.020, 0.092, rValB)) * pxScale180;

        // Sculpt mountain spine relief and carve river drainage valleys across continent interiors
        float inlandMask = smoothstep(seaLevel + 0.006, seaLevel + 0.072, elev);
        float mtnRelief = (mountainBelt * 0.60 + ridgeSpurs * 0.28 + microRidges * 0.12) * inlandMask;
        float prelimHNorm = clamp((elev + mtnRelief * 0.14 - seaLevel) / 0.28, 0.0, 1.0);
        float valleyCarve = max(mainRiver, tribRiver * 0.65) * smoothstep(0.44, 0.01, prelimHNorm);
        float elevWithMtn = elev + mtnRelief * 0.145 - valleyCarve * 0.016 * isLand;

        // Deep pelagic teal-indigo ocean -> crisp turquoise coral shelves & turbid coastal river sediment plumes
        float coastDist = max(seaLevel - elev, 0.0);
        float depth = clamp(coastDist / 0.175, 0.0, 1.0);
        float midShelf = pow(1.0 - depth, 2.2);
        float coralShelf = pow(1.0 - depth, 5.4);
        float reefPattern = smoothstep(0.28, 0.80, fineCoast * 0.52 + microCoast * 0.48);

        vec3 abyssOcean = vec3(0.018, 0.052, 0.092);
        vec3 deepOcean = vec3(0.034, 0.092, 0.142);
        vec3 midOcean = vec3(0.058, 0.162, 0.214);
        vec3 turquoiseReef = vec3(0.105, 0.365, 0.382);
        vec3 cyanShoal = vec3(0.175, 0.478, 0.462);

        vec3 oceanAlbedo = mix(abyssOcean, deepOcean, smoothstep(0.86, 0.34, depth));
        oceanAlbedo = mix(oceanAlbedo, midOcean, midShelf * 0.84);
        oceanAlbedo = mix(oceanAlbedo, turquoiseReef, coralShelf * (0.56 + 0.44 * reefPattern));
        oceanAlbedo = mix(oceanAlbedo, cyanShoal, coralShelf * coralShelf * reefPattern * 0.68);

        // Coastal sediment plumes dispersing outward near river mouths into shallow coastal water
        float mouthField = 1.0 - smoothstep(0.0, 0.19, rValA);
        float plumeSwirl = pFbm2(P * 78.0 + cWarp * 2.1 + vec3(2.8, -1.9, 4.2));
        float plumeReach = smoothstep(0.048, 0.0, coastDist) * oceanMask;
        float sedimentPlume = mouthField * plumeReach * smoothstep(0.30, 0.78, plumeSwirl) * (0.52 + 0.48 * pxScale180);
        vec3 siltJade = vec3(0.23, 0.41, 0.35);
        vec3 siltOchre = vec3(0.47, 0.41, 0.27);
        vec3 plumeCol = mix(siltJade, siltOchre, smoothstep(0.022, 0.0, coastDist) * 0.78);
        oceanAlbedo = mix(oceanAlbedo, plumeCol, clamp(sedimentPlume * 0.72, 0.0, 0.72));

        // Razor-crisp bright turquoise shoreline shallow rim hugging fjords & archipelago islands
        float shoreShoal = smoothstep(0.011, 0.0, coastDist) * oceanMask;
        oceanAlbedo = mix(oceanAlbedo, vec3(0.46, 0.66, 0.68), shoreShoal * (0.34 + 0.46 * microCoast) * pxScale180);

        // Rich 8K orbital land biomes: dark-emerald temperate forests, sunlit arid ochre basins, river valleys & snow-dusted alpine ranges
        float hNorm = clamp((elevWithMtn - seaLevel) / 0.28, 0.0, 1.0);
        float arid = smoothstep(0.34, 0.70, pFbm3(P * 22.0 + vec3(-5.1, 2.3, 4.0)));
        float riverWater = mainRiver * smoothstep(0.22, 0.0, hNorm) * isLand * (0.48 + 0.52 * pxScale180);
        float riverBank = valleyCarve * isLand * (0.45 + 0.55 * pxScale180);

        vec3 deepEmerald = vec3(0.056, 0.116, 0.072);
        vec3 temperateCanopy = vec3(0.148, 0.198, 0.114);
        vec3 lushLand = mix(deepEmerald, temperateCanopy, clamp(fineCoast * 0.62 + microCoast * 0.38, 0.0, 1.0));

        vec3 warmBasin = vec3(0.385, 0.288, 0.180);
        vec3 sunlitOchre = vec3(0.545, 0.438, 0.294);
        vec3 dryLand = mix(warmBasin, sunlitOchre, clamp(mountainBelt * 0.50 + grain380 * 0.50, 0.0, 1.0));
        // Subtle pale alluvial salt-flat basins in arid lowlands
        float saltPan = smoothstep(0.62, 0.88, fineCoast) * smoothstep(0.22, 0.04, hNorm) * arid;
        dryLand = mix(dryLand, vec3(0.62, 0.56, 0.44), saltPan * 0.42);

        vec3 landAlbedo = mix(lushLand, dryLand, arid);
        // Lush riparian corridors & crisp river threads carving through valleys
        landAlbedo = mix(landAlbedo, vec3(0.12, 0.22, 0.13), riverBank * 0.46);
        landAlbedo = mix(landAlbedo, vec3(0.08, 0.22, 0.26), riverWater * 0.64);

        // Pale warm coastal sandbars & barrier beaches
        float shoreLine = smoothstep(0.040, 0.0, hNorm) * isLand;
        landAlbedo = mix(landAlbedo, vec3(0.56, 0.49, 0.35), shoreLine * (0.34 + 0.34 * microCoast));

        // Exposed granite-slate escarpments & sharp snow-dusted ridged alpine ranges
        float ridgeCrest = mountainBelt * 0.62 + ridgeSpurs * 0.38;
        float alpineRock = smoothstep(0.34, 0.72, hNorm) * smoothstep(0.28, 0.70, ridgeCrest);
        landAlbedo = mix(landAlbedo, vec3(0.41, 0.39, 0.36), alpineRock * 0.68);
        float snowLine = smoothstep(0.66, 0.90, hNorm + (ridgeSpurs - 0.44) * 0.24 + microRidges * 0.08) * (1.0 - arid * 0.58);
        landAlbedo = mix(landAlbedo, vec3(0.84, 0.86, 0.89), snowLine * 0.72);

        // Fine 8K mineral & forest-canopy micro-grain (380 + 780 Hz, zero-mean AA-attenuated)
        float landGrain =
          (grain380 - 0.5) * 0.22 * pxScale380 +
          (grain780 - 0.5) * 0.15 * pxScale780;
        landAlbedo *= (1.0 + landGrain);

        // Razor-crisp directional mountain & valley shading:
        // 1) Finite-difference elevation gradient along tangent sunlight vector tL (crisp leeward shadows, zero quad artifacts)
        vec3 tL = normalize(L - N * dot(L, N) + vec3(1e-5));
        float sunEps = max(0.00052, fw * 1.25);
        vec3 pSun = normalize(P + tL * sunEps);
        float mtnSun =
          pRidged3(pSun * 32.0 + cWarp * 1.45 + vec3(-2.4, 3.8, 1.9)) * 0.60 +
          pRidged3(pSun * 96.0 + cWarp * 1.85) * 0.28;
        float coastSun = mix(0.5, pNoise3(pSun * 190.0 + cWarp * 2.4), pxScale180);
        float macroSlope =
          ((mountainBelt * 0.60 + ridgeSpurs * 0.28) - mtnSun) * inlandMask * 2.95 +
          (microCoast - coastSun) * 0.32 * pxScale180;

        // 2) Screen-space derivative micro-normal perturbation from full 8K elevation + valley field
        vec3 dPosX = dFdx(vWorldPos);
        vec3 dPosY = dFdy(vWorldPos);
        float dElevX = dFdx(elevWithMtn);
        float dElevY = dFdy(elevWithMtn);
        vec3 r1 = cross(dPosY, N);
        vec3 r2 = cross(N, dPosX);
        float det = dot(dPosX, r1);
        float detSign = det >= 0.0 ? 1.0 : -1.0;
        vec3 surfGrad = (r1 * dElevX + r2 * dElevY) / (abs(det) + 1e-4) * detSign;
        float microSlope = clamp(dot(-surfGrad, L) * 17.5 * pxScale380, -0.24, 0.28);

        float topoShade = clamp(1.0 + (macroSlope + microSlope) * isLand, 0.42, 1.56);

        vec3 baseAlbedo = mix(oceanAlbedo, landAlbedo, isLand);

        // Physically grounded orbital sunlight + soft atmospheric terminator wrap
        float ndotl = dot(N, L);
        float sunDiff = smoothstep(-0.14, 0.82, ndotl) * topoShade;
        float daySide = smoothstep(-0.18, 0.35, ndotl);

        // Geometrically projected 1-tap fast 3D cloud drop-shadow cast directly onto water & land below
        float shadowDist = 0.0062 / max(ndotl, 0.34);
        vec3 shadP = normalize(P + tL * shadowDist);
        float cloudOcc = evalCloudShadowFast(shadP, uTime);
        float shadowFactor = 1.0 - smoothstep(0.05, 0.80, cloudOcc) * 0.66;

        vec3 sunColor = vec3(1.0, 0.92, 0.78);
        vec3 ambientColor = vec3(0.052, 0.105, 0.162);

        vec3 litSurface = baseAlbedo * (ambientColor + sunColor * sunDiff * 1.44 * shadowFactor);

        // Realistic ISS ocean wind-slick variation along the golden solar reflection corridor:
        // calm glassy patches (including island/coastal wind-lees) glint warm champagne-gold,
        // while neighboring rougher wind-rippled sea scatters softer amber light!
        float windField = pFbm3(P * 24.0 + cWarp * 1.15 + vec3(3.2, -1.8, 2.7));
        float leeCalm = smoothstep(0.065, 0.0, coastDist) * 0.36;
        float windRough = clamp(windField - leeCalm, 0.0, 1.0);
        float slickMask = smoothstep(0.56, 0.22, windRough);

        vec3 H = normalize(L + V);
        float waveNoise = pFbm3(P * 128.0 + vec3(uTime * 0.028, 0.0, -uTime * 0.020));
        float capWaveA = pNoise3(P * 320.0 + vec3(uTime * 0.055, -uTime * 0.025, uTime * 0.038));
        float capWaveB = pNoise3(P * 680.0 - vec3(uTime * 0.082, uTime * 0.035, -uTime * 0.065));

        float roughScale = mix(1.26, 0.42, slickMask);
        float capPerturb =
          ((capWaveA - 0.5) * 0.052 * pxScale380 +
           (capWaveB - 0.5) * 0.038 * pxScale780) * roughScale;

        float ndoth = clamp(dot(N, H) + (waveNoise - 0.5) * 0.055 * roughScale + capPerturb, 0.0, 1.0);

        float roughAmberSheen = pow(ndoth, 18.0) * mix(0.46, 0.18, slickMask);
        float glassyChampagne = pow(ndoth, mix(72.0, 148.0, slickMask)) * mix(0.28, 0.72, slickMask);
        float glitterPeak = smoothstep(0.54, 0.90, capWaveA * 0.55 + capWaveB * 0.45);
        float microGlitter = pow(ndoth, 280.0) * (0.28 + 0.88 * glitterPeak) * mix(0.55, 1.15, slickMask) * pxScale380;

        // Also allow subtle specular glint along wide sunlit river channels
        float waterSpecMask = clamp(oceanMask + riverWater * 0.45, 0.0, 1.0);

        vec3 glintCol =
          (vec3(0.98, 0.76, 0.46) * roughAmberSheen +
           vec3(1.00, 0.88, 0.64) * glassyChampagne +
           vec3(1.00, 0.95, 0.84) * microGlitter) *
          waterSpecMask * daySide * shadowFactor;

        litSurface += glintCol;

        // Orbital Rayleigh aerial perspective haze gently tinting distant horizon curve
        float viewDot = clamp(dot(N, V), 0.0, 1.0);
        float horizonHaze = pow(1.0 - viewDot, 3.0) * daySide;
        float sunForward = pow(clamp(dot(-V, L), 0.0, 1.0), 4.0);
        vec3 hazeColor = mix(vec3(0.28, 0.54, 0.76), vec3(0.86, 0.72, 0.50), sunForward * 0.62);
        litSurface = mix(litSurface, hazeColor, clamp(horizonHaze * 0.58, 0.0, 0.62));

        // Keep strictly <= 0.96 (bloom-safe) so ocean glints warm champagne-gold without white bloom blotches
        litSurface = min(litSurface, vec3(0.96));
        gl_FragColor = vec4(litSurface, 1.0);
      }
    `,
  });
  const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
  surfaceMesh.renderOrder = 0;
  planetGroup.add(surfaceMesh);

  // 2. Volumetric 3-layer ISS orbital cloud deck + swirling hero hurricane eye (radius 4226)
  const cloudGeo = new THREE.SphereGeometry(PLANET_RADIUS + 26, 80, 52);
  const cloudMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vUnitDir;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUnitDir = normalize(position);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      varying vec3 vUnitDir;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      ${PLANET_NOISE_GLSL}

      void main() {
        vec3 P = normalize(vUnitDir);
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        float fw = length(fwidth(P));
        float pxScale180 = clamp(1.0 - fw * 180.0, 0.0, 1.0);
        float pxScale380 = clamp(1.0 - fw * 380.0, 0.0, 1.0);

        vec4 c0 = evalOrbitalCloudLayers(P, uTime, pxScale180, pxScale380);
        float density = c0.x;
        if (density < 0.015) discard;

        float towerH = c0.y;
        float cirrusOnly = c0.z;
        float marineCell = c0.w;

        // Single fast light-sample along tangent sun vector tL for 3D self-shadowing & sunlit rims
        vec3 tL = normalize(L - N * dot(L, N) + vec3(1e-5));
        float stepDist = mix(0.0022, 0.0044, 1.0 - pxScale180);
        float sunOcc = evalCloudShadowFast(normalize(P + tL * stepDist), uTime);

        float heightDelta = (towerH - sunOcc * 0.88) * 1.35 + (density - sunOcc) * 1.05;
        float beerTrans = exp(-sunOcc * (1.55 + 0.65 * towerH));
        float sunLit = clamp(beerTrans * 0.72 + 0.34 + heightDelta * 0.58, 0.08, 1.24);
        // High-altitude thin jet-stream cirrus stays brighter & more translucent than dense lower turrets
        sunLit = mix(sunLit, clamp(0.84 + (density - sunOcc) * 0.45, 0.55, 1.08), cirrusOnly * 0.78);

        float ndotl = dot(N, L);
        float daySide = smoothstep(-0.18, 0.42, ndotl);
        float terminator = smoothstep(-0.16, 0.14, ndotl) * (1.0 - smoothstep(0.14, 0.48, ndotl));
        float sunForward = pow(clamp(dot(-V, L), 0.0, 1.0), 3.8);

        // 3-tone photographic cloud ramp: warm ivory sunlit crowns -> soft mid-grey flanks -> deep cool steel-blue shadowed undersides
        vec3 crownIvory = mix(
          vec3(0.95, 0.935, 0.90),
          vec3(0.99, 0.85, 0.65),
          clamp(terminator * 0.58 + sunForward * 0.44, 0.0, 0.84)
        );
        vec3 flankGrey = mix(vec3(0.56, 0.61, 0.69), vec3(0.70, 0.58, 0.50), terminator * 0.50);
        vec3 underShadow = vec3(0.16, 0.25, 0.38);

        float litFactor = clamp(sunLit * (0.20 + 0.80 * daySide), 0.0, 1.0);
        vec3 col = mix(underShadow, flankGrey, smoothstep(0.06, 0.56, litFactor));
        col = mix(col, crownIvory, smoothstep(0.46, 0.96, litFactor));

        // Sunlit warm-ivory crown pop on towering cumulonimbus & eyewall crests
        float crownPop = smoothstep(0.74, 1.18, sunLit) * smoothstep(0.36, 0.88, density) * daySide;
        col += vec3(0.11, 0.10, 0.08) * crownPop;

        // Silky high-altitude ice-crystal sheen on jet-stream cirrus wisps
        float cirrusScat = cirrusOnly * (0.14 + 0.24 * sunForward) * daySide;
        col = mix(col, vec3(0.92, 0.94, 0.97), clamp(cirrusScat, 0.0, 0.45));

        // Crisp cellular top highlight so marine stratocumulus clusters read clearly over dark ocean
        col += vec3(0.055) * smoothstep(0.26, 0.84, marineCell) * daySide;

        // Soft orbital horizon integration
        float viewDot = clamp(dot(N, V), 0.0, 1.0);
        float limbFade = smoothstep(0.02, 0.18, viewDot);
        float alpha = clamp(density * (0.94 - cirrusOnly * 0.26) * limbFade, 0.0, 0.94);

        // Strictly <= 0.94 bloom-safe so swirling clouds retain razor-sharp sculptural contrast
        col = min(col * (0.13 + 0.87 * daySide), vec3(0.94));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.renderOrder = 2;
  planetGroup.add(cloudMesh);

  // 4. Inner FrontSide razor-thin atmospheric limb glaze (strictly capped below bloom threshold <= 0.65)
  const innerAtmoGeo = new THREE.SphereGeometry(PLANET_RADIUS + 34, 48, 32);
  const innerAtmoMat = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float viewDot = clamp(dot(N, V), 0.0, 1.0);
        // Tight high-order Fresnel keeps ocean/continents crystal clear and focuses glow on the horizon curve
        float fresnel = pow(1.0 - viewDot, 6.2);

        float sunDot = dot(N, uSunDir);
        float daySide = smoothstep(-0.20, 0.42, sunDot);
        float terminatorBand = smoothstep(-0.18, 0.08, sunDot) * (1.0 - smoothstep(0.08, 0.40, sunDot));
        float sunForward = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 5.5);

        vec3 deepCerulean = vec3(0.14, 0.46, 0.86);
        vec3 paleAzure = vec3(0.56, 0.82, 0.98);
        vec3 warmGold = vec3(0.92, 0.68, 0.36);

        vec3 atmoColor = mix(deepCerulean, paleAzure, clamp(fresnel * 1.15 + daySide * 0.22, 0.0, 1.0));
        atmoColor = mix(atmoColor, warmGold, clamp(terminatorBand * 0.42 + sunForward * 0.62, 0.0, 0.72));

        float intensity = clamp(fresnel * (0.06 + 0.56 * daySide) * (1.0 + sunForward * 0.24), 0.0, 0.58);
        vec3 finalRgb = min(atmoColor * intensity, vec3(0.62));
        gl_FragColor = vec4(finalRgb, intensity);
      }
    `,
  });
  const innerAtmoMesh = new THREE.Mesh(innerAtmoGeo, innerAtmoMat);
  innerAtmoMesh.renderOrder = 3;
  planetGroup.add(innerAtmoMesh);

  // 5. Outer BackSide razor-thin atmospheric horizon curve transitioning crisply into pitch-black space
  const outerAtmoGeo = new THREE.SphereGeometry(PLANET_RADIUS + 82, 48, 32);
  const outerAtmoMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // bDot = 0 at outer vacuum edge, ~0.195 right against the solid horizon limb
        float bDot = clamp(dot(-N, V), 0.0, 1.0);
        float rimT = clamp(bDot / 0.195, 0.0, 1.0);
        float halo = pow(rimT, 4.4) * smoothstep(0.0, 0.035, bDot);

        float sunDot = dot(N, uSunDir);
        float lit = smoothstep(-0.24, 0.42, sunDot);
        float sunForward = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 4.8);

        vec3 outerCerulean = vec3(0.20, 0.58, 0.94);
        vec3 innerIceWhite = vec3(0.68, 0.88, 1.0);
        vec3 solarAmber = vec3(0.96, 0.72, 0.38);

        vec3 rimColor = mix(outerCerulean, innerIceWhite, pow(rimT, 2.2));
        rimColor = mix(rimColor, solarAmber, clamp(sunForward * 0.68 + smoothstep(-0.14, 0.14, sunDot) * 0.18, 0.0, 0.74));

        float alpha = clamp(halo * (0.06 + 0.52 * lit) * (1.0 + sunForward * 0.25), 0.0, 0.56);
        vec3 finalRgb = min(rimColor * alpha, vec3(0.62));
        gl_FragColor = vec4(finalRgb, alpha);
      }
    `,
  });
  const outerAtmoMesh = new THREE.Mesh(outerAtmoGeo, outerAtmoMat);
  outerAtmoMesh.renderOrder = 4;
  planetGroup.add(outerAtmoMesh);

  return { planetGroup, surfaceMat, cloudMat };
}

/** Creates the warm golden solar disc, soft corona, and subtle 70mm optical lens flare anchored along sunDirection. */
function createSunRig(sunDirection: THREE.Vector3): {
  sunGroup: THREE.Group;
  coreSprite: THREE.Sprite;
  flareSprite: THREE.Sprite;
} {
  const sunGroup = new THREE.Group();
  const sunDiscTex = createSunDiscTexture();
  const anamorphicTex = createAnamorphicFlareTexture();

  const coreMat = new THREE.SpriteMaterial({
    map: sunDiscTex,
    color: 0xfff6e0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 0.96,
  });
  const coreSprite = new THREE.Sprite(coreMat);
  coreSprite.scale.set(1450, 1450, 1);
  sunGroup.add(coreSprite);

  const haloMat = new THREE.SpriteMaterial({
    map: sunDiscTex,
    color: 0xffba66,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 0.44,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.scale.set(3200, 3200, 1);
  sunGroup.add(haloSprite);

  const flareMat = new THREE.SpriteMaterial({
    map: anamorphicTex,
    color: 0xffe4bd,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 0.46,
  });
  const flareSprite = new THREE.Sprite(flareMat);
  flareSprite.scale.set(3900, 220, 1);
  sunGroup.add(flareSprite);

  sunGroup.position.copy(sunDirection).multiplyScalar(6700);
  return { sunGroup, coreSprite, flareSprite };
}

interface AsteroidState {
  mesh: THREE.InstancedMesh;
  count: number;
  positions: Float32Array;
  rotations: Float32Array;
  spinRates: Float32Array;
  scales: Float32Array;
}

/**
 * Creates ~55 weathered, higher-detail dark cratered basalt asteroids in a wide distant orbital ring
 * (radius 520..1850), keeping the central 500m hero corridor around the Valkyrie and Cruiser wide open.
 */
function createAsteroidField(): { group: THREE.Group; batches: AsteroidState[] } {
  const group = new THREE.Group();
  const rand = createSeededRandom(908172);

  const regolith = createAsteroidRegolithMaps();

  const geoA = createAsteroidGeometry(101, 3, 0.28);
  const geoB = createAsteroidGeometry(209, 2, 0.72);

  const matA = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: regolith.map,
    bumpMap: regolith.bumpMap,
    bumpScale: 0.42,
    roughness: 0.94,
    metalness: 0.08,
  });
  const matB = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: regolith.map,
    bumpMap: regolith.bumpMap,
    bumpScale: 0.36,
    roughness: 0.92,
    metalness: 0.16,
  });

  const batchSpecs = [
    { geo: geoA, mat: matA, count: 35 },
    { geo: geoB, mat: matB, count: 20 },
  ];

  const batches: AsteroidState[] = [];
  const dummy = new THREE.Object3D();
  const candidate = new THREE.Vector3();
  const color = new THREE.Color();

  // Dark weathered carbonaceous basalt & iron-regolith tones (zero bright grey clay)
  const rockPalette = [
    new THREE.Color(0x3a3d45), // dark basalt slate
    new THREE.Color(0x47413c), // weathered regolith brown-grey
    new THREE.Color(0x2a2d34), // carbonaceous obsidian rock
    new THREE.Color(0x4f4943), // sunlit iron-dust stone
    new THREE.Color(0x3c3430), // dark iron-oxide fragment
  ];

  for (const spec of batchSpecs) {
    const mesh = new THREE.InstancedMesh(spec.geo, spec.mat, spec.count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const positions = new Float32Array(spec.count * 3);
    const rotations = new Float32Array(spec.count * 3);
    const spinRates = new Float32Array(spec.count * 3);
    const scales = new Float32Array(spec.count * 3);

    for (let i = 0; i < spec.count; i++) {
      let placed = false;
      for (let tries = 0; tries < 60; tries++) {
        const angle = rand() * Math.PI * 2;
        const ringRadius = 520 + Math.pow(rand(), 0.82) * 1330; // 520..1850
        const yOffset = (rand() - 0.36) * 560;

        candidate.set(
          CRUISER_CENTER.x + Math.cos(angle) * ringRadius,
          CRUISER_CENTER.y + yOffset,
          CRUISER_CENTER.z + Math.sin(angle) * ringRadius
        );

        // Keep clear of planet atmosphere & cloud deck
        if (candidate.distanceTo(PLANET_CENTER) < PLANET_RADIUS + 340) {
          continue;
        }
        // Keep central 500m radius clear around cruiser
        if (candidate.distanceTo(CRUISER_CENTER) < 520) {
          continue;
        }
        // Keep central 500m radius clear around player spawn (0, 0, 0)
        if (candidate.length() < 520) {
          continue;
        }
        // Keep the entire central 500m hero corridor between Valkyrie and Cruiser completely wide open
        if (
          candidate.z < 200 &&
          candidate.z > -760 &&
          Math.hypot(candidate.x, candidate.y + 15) < 500
        ) {
          continue;
        }

        placed = true;
        break;
      }

      if (!placed) {
        const fallbackAngle = (i / spec.count) * Math.PI * 2;
        candidate.set(
          CRUISER_CENTER.x + Math.cos(fallbackAngle) * 1150,
          160 + (rand() - 0.5) * 200,
          CRUISER_CENTER.z + Math.sin(fallbackAngle) * 1150
        );
      }

      const baseScale = 7.0 + Math.pow(rand(), 2.1) * 32.0;
      const sx = baseScale * (0.76 + rand() * 0.52);
      const sy = baseScale * (0.64 + rand() * 0.46);
      const sz = baseScale * (0.76 + rand() * 0.52);

      const rx = rand() * Math.PI * 2;
      const ry = rand() * Math.PI * 2;
      const rz = rand() * Math.PI * 2;

      positions[i * 3] = candidate.x;
      positions[i * 3 + 1] = candidate.y;
      positions[i * 3 + 2] = candidate.z;

      rotations[i * 3] = rx;
      rotations[i * 3 + 1] = ry;
      rotations[i * 3 + 2] = rz;

      const spinScale = 0.20 / (1 + baseScale * 0.08);
      spinRates[i * 3] = (rand() - 0.5) * spinScale;
      spinRates[i * 3 + 1] = (rand() - 0.5) * spinScale;
      spinRates[i * 3 + 2] = (rand() - 0.5) * spinScale;

      scales[i * 3] = sx;
      scales[i * 3 + 1] = sy;
      scales[i * 3 + 2] = sz;

      dummy.position.copy(candidate);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      const baseCol = rockPalette[Math.floor(rand() * rockPalette.length)];
      color.copy(baseCol).multiplyScalar(0.84 + rand() * 0.30);
      mesh.setColorAt(i, color);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    group.add(mesh);

    batches.push({
      mesh,
      count: spec.count,
      positions,
      rotations,
      spinRates,
      scales,
    });
  }

  return { group, batches };
}

/** Creates 320 delicate silver-gold velocity-stretched 3D speed-dust hairlines wrapped around the player. */
function createSpeedDustSystem(): {
  lines: THREE.LineSegments;
  seeds: Float32Array;
  brights: Float32Array;
  posAttr: THREE.BufferAttribute;
  colAttr: THREE.BufferAttribute;
} {
  const rand = createSeededRandom(551923);
  const seeds = new Float32Array(DUST_COUNT * 3);
  const brights = new Float32Array(DUST_COUNT);

  const positions = new Float32Array(DUST_COUNT * 2 * 3);
  const colors = new Float32Array(DUST_COUNT * 2 * 3);

  for (let i = 0; i < DUST_COUNT; i++) {
    seeds[i * 3] = (rand() - 0.5) * DUST_BOX_SIZE;
    seeds[i * 3 + 1] = (rand() - 0.5) * DUST_BOX_SIZE;
    seeds[i * 3 + 2] = (rand() - 0.5) * DUST_BOX_SIZE;
    brights[i] = 0.35 + rand() * 0.65;
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(colors, 3);
  colAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', colAttr);

  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.54,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;

  return { lines, seeds, brights, posAttr, colAttr };
}

function wrapCoord(value: number, center: number): number {
  const rel = value - center;
  const wrapped = ((((rel + DUST_HALF_BOX) % DUST_BOX_SIZE) + DUST_BOX_SIZE) % DUST_BOX_SIZE) - DUST_HALF_BOX;
  return center + wrapped;
}

export function createOrbitalArena(scene: THREE.Scene): OrbitalArena {
  const group = new THREE.Group();
  group.name = 'OrbitalArena';

  scene.background = new THREE.Color(0x010205);

  // Warm upper-left-center golden key light positioned right above the distant dreadnought
  // so sunlight glints directly across the ocean waters beneath the VX-9 Valkyrie
  const sunDirection = new THREE.Vector3(-0.22, 0.36, -0.90).normalize();

  // --- Shadow-Ready Hero Lighting Rig ---
  const sunLight = new THREE.DirectionalLight(0xfff1dc, 2.90);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.left = -14;
  sunLight.shadow.camera.right = 14;
  sunLight.shadow.camera.top = 14;
  sunLight.shadow.camera.bottom = -14;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 220;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.camera.updateProjectionMatrix();
  sunLight.position.copy(sunDirection).multiplyScalar(95);
  sunLight.target.position.set(0, 0, 0);
  group.add(sunLight);
  group.add(sunLight.target);

  // Cool teal-gold planetary earthshine bounce
  const earthshineLight = new THREE.HemisphereLight(0x4f7899, 0x8a795d, 0.78);
  group.add(earthshineLight);

  // Crisp cool space fill rim light separating dark metallic bevels from obsidian space
  const rimLight = new THREE.DirectionalLight(0x76b8ff, 0.55);
  rimLight.position.set(0.72, 0.28, 0.64).normalize().multiplyScalar(900);
  group.add(rimLight);

  // --- Pitch-Black Obsidian Sky Dome, Pinpoint Starfield & Golden Solar Rig ---
  const skyAnchor = new THREE.Group();
  const skyDome = createSpaceSkyDome(sunDirection);
  skyAnchor.add(skyDome);

  const { points: starPoints, material: starMaterial } = createStarfield();
  skyAnchor.add(starPoints);

  const { sunGroup, coreSprite, flareSprite } = createSunRig(sunDirection);
  skyAnchor.add(sunGroup);
  group.add(skyAnchor);

  // --- Colossal Sunlit Curving Planet with 3D Cloud Shadows & Razor Horizon Rim ---
  const { planetGroup, surfaceMat, cloudMat } = createPlanetSystem(sunDirection);
  group.add(planetGroup);

  // --- Distant Weathered Cratered Basalt Asteroid Ring (Central 500m Hero Corridor Clear) ---
  const { group: asteroidGroup, batches: asteroidBatches } = createAsteroidField();
  group.add(asteroidGroup);

  // --- Delicate Silver-Gold Cinematic Speed-Dust Hairlines ---
  const speedDust = createSpeedDustSystem();
  group.add(speedDust.lines);

  scene.add(group);

  // Pre-allocated helpers to ensure zero per-frame garbage collection in update()
  const velDir = new THREE.Vector3(0, 0, -1);
  const dummy = new THREE.Object3D();

  const update = (
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number,
    time: number
  ): void => {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const boost = THREE.MathUtils.clamp(boostFactor, 0, 1.5);

    // Keep tight 1024x1024 self-shadow frustum anchored directly onto the VX-9 Valkyrie
    sunLight.target.position.copy(playerPos);
    sunLight.position.copy(playerPos).addScaledVector(sunDirection, 95);
    sunLight.target.updateMatrixWorld();

    // Keep infinite sky dome, starfield, and distant sun centered on player
    skyAnchor.position.copy(playerPos);
    starMaterial.uniforms.uTime.value = time;

    // Subtle organic breathing on warm golden solar corona & 70mm optical flare
    const flarePulse = 1.0 + Math.sin(time * 1.9) * 0.03;
    coreSprite.scale.set(1450 * flarePulse, 1450 * flarePulse, 1);
    flareSprite.scale.set(3900 * (1.0 + Math.sin(time * 1.2) * 0.04), 220, 1);

    // Slow majestic planetary cloud drift & micro-wave ocean shimmer
    surfaceMat.uniforms.uTime.value = time;
    cloudMat.uniforms.uTime.value = time;

    // Gentle orbital tumbling of the distant asteroid ring
    for (let b = 0; b < asteroidBatches.length; b++) {
      const batch = asteroidBatches[b];
      const { mesh, count, positions, rotations, spinRates, scales } = batch;
      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        rotations[idx] += spinRates[idx] * safeDt;
        rotations[idx + 1] += spinRates[idx + 1] * safeDt;
        rotations[idx + 2] += spinRates[idx + 2] * safeDt;

        dummy.position.set(positions[idx], positions[idx + 1], positions[idx + 2]);
        dummy.rotation.set(rotations[idx], rotations[idx + 1], rotations[idx + 2]);
        dummy.scale.set(scales[idx], scales[idx + 1], scales[idx + 2]);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // Dynamic silver-gold cinematic speed-dust hairlines wrapped around playerPos
    const speed = playerVel.length();
    if (speed > 0.5) {
      velDir.copy(playerVel).multiplyScalar(1 / speed);
    } else {
      velDir.set(0, 0, -1);
    }

    const streakLength = THREE.MathUtils.clamp(
      0.85 + speed * 0.056 + boost * 14.0,
      0.85,
      30.0
    );
    const tailX = -velDir.x * streakLength;
    const tailY = -velDir.y * streakLength;
    const tailZ = -velDir.z * streakLength;

    // Delicate silver-gold hairlines warming slightly under boost
    const headR = THREE.MathUtils.lerp(0.86, 0.98, Math.min(boost, 1));
    const headG = THREE.MathUtils.lerp(0.84, 0.93, Math.min(boost, 1));
    const headB = THREE.MathUtils.lerp(0.80, 0.88, Math.min(boost, 1));

    const posArr = speedDust.posAttr.array as Float32Array;
    const colArr = speedDust.colAttr.array as Float32Array;
    const { seeds, brights } = speedDust;

    for (let i = 0; i < DUST_COUNT; i++) {
      const si = i * 3;
      const hx = wrapCoord(seeds[si], playerPos.x);
      const hy = wrapCoord(seeds[si + 1], playerPos.y);
      const hz = wrapCoord(seeds[si + 2], playerPos.z);

      const vi = i * 6;
      posArr[vi] = hx;
      posArr[vi + 1] = hy;
      posArr[vi + 2] = hz;
      posArr[vi + 3] = hx + tailX;
      posArr[vi + 4] = hy + tailY;
      posArr[vi + 5] = hz + tailZ;

      const dx = hx - playerPos.x;
      const dy = hy - playerPos.y;
      const dz = hz - playerPos.z;
      const edgeDist = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / DUST_HALF_BOX;
      const fade = THREE.MathUtils.clamp((1.0 - edgeDist) * 3.5, 0, 1) * brights[i];
      const boostGlow = 0.62 + Math.min(boost, 1.2) * 0.42;
      const intensity = fade * boostGlow;

      colArr[vi] = headR * intensity;
      colArr[vi + 1] = headG * intensity;
      colArr[vi + 2] = headB * intensity;

      // Tail fades cleanly to warm-silver zero
      colArr[vi + 3] = 0.08 * intensity;
      colArr[vi + 4] = 0.07 * intensity;
      colArr[vi + 5] = 0.06 * intensity;
    }

    speedDust.posAttr.needsUpdate = true;
    speedDust.colAttr.needsUpdate = true;
  };

  let lastHitKind: 'none' | 'planet' | 'asteroid' = 'none';
  const PLANET_ATMOS_SHELL_RADIUS = PLANET_RADIUS + 96; // Outer glowing atmospheric boundary — impossible to clip inside!

  const getObstaclePushout = (
    pos: THREE.Vector3,
    margin: number,
    outPush: THREE.Vector3,
  ): boolean => {
    outPush.set(0, 0, 0);
    let hit = false;
    lastHitKind = 'none';

    // 1. Solid Planet Upper Atmosphere Floor (curved radial deflection so you skim the glowing atmosphere, never fly inside!)
    const pdx = pos.x - PLANET_CENTER.x;
    const pdy = pos.y - PLANET_CENTER.y;
    const pdz = pos.z - PLANET_CENTER.z;
    const pMinR = PLANET_ATMOS_SHELL_RADIUS + margin;
    const pDistSq = pdx * pdx + pdy * pdy + pdz * pdz;
    if (pDistSq < pMinR * pMinR) {
      const pDist = Math.sqrt(Math.max(pDistSq, 1e-6));
      const pen = pMinR - pDist;
      const inv = 1 / pDist;
      outPush.x += pdx * inv * pen;
      outPush.y += pdy * inv * pen;
      outPush.z += pdz * inv * pen;
      hit = true;
      lastHitKind = 'planet';
    }

    // 2. Solid Collision against all 55 Orbital Asteroids (exact per-instance world bounds!)
    for (let b = 0; b < asteroidBatches.length; b++) {
      const { count, positions, scales } = asteroidBatches[b];
      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        const ax = positions[idx];
        const ay = positions[idx + 1];
        const az = positions[idx + 2];
        const sx = scales[idx];
        const sy = scales[idx + 1];
        const sz = scales[idx + 2];
        // Tight rock bounding radius (~0.92 of max half-axis matches displaced cratered mesh cleanly)
        const rockRadius = Math.max(sx, sy, sz) * 0.92;
        const minDist = rockRadius + margin;

        const dx = pos.x - ax;
        const dy = pos.y - ay;
        const dz = pos.z - az;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(Math.max(distSq, 1e-6));
          const pen = minDist - dist;
          const inv = 1 / dist;
          outPush.x += dx * inv * pen;
          outPush.y += dy * inv * pen;
          outPush.z += dz * inv * pen;
          hit = true;
          lastHitKind = 'asteroid';
        }
      }
    }

    return hit;
  };

  const getLastHitKind = (): 'none' | 'planet' | 'asteroid' => lastHitKind;

  return {
    group,
    sunDirection,
    sunLight,
    getObstaclePushout,
    getLastHitKind,
    update,
  };
}
