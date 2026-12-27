import * as THREE from 'three';

export interface PlanetaryArena {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  sunLight: THREE.DirectionalLight;
  getFloorHeight(x: number, z: number): number;
  getCanyonPushout(pos: THREE.Vector3, margin: number, outPush: THREE.Vector3): boolean;
  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number,
    time: number
  ): void;
}

type RockArchetype = 'spire' | 'mesa' | 'pillar';

interface SpireCollider {
  x: number;
  z: number;
  radius: number;
  height: number;
  topTaper: number;
}

interface ArchCollider {
  x: number;
  z: number;
  cosYaw: number;
  sinYaw: number;
  halfSpan: number;
  thicknessZ: number;
  bridgeBottomY: number;
  bridgeTopY: number;
}

interface SurfInstance {
  x: number;
  z: number;
  radius: number;
  phase: number;
}

const WIND_COUNT = 280;
const WIND_BOX_XZ = 210;
const WIND_HALF_XZ = WIND_BOX_XZ * 0.5;
const WIND_BOX_Y = 150;
const WIND_HALF_Y = WIND_BOX_Y * 0.5;

const SPRAY_POOL_SIZE = 112;
const CLOUD_BANK_COUNT = 44;
const CLOUD_PUFFS_PER_BANK = 3;

/** Deterministic seeded PRNG so the archipelago layout is cleanly art-directed every run. */
function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Creates a procedural golden-hour horizontal anamorphic solar flare texture. */
function createSolarFlareTexture(): THREE.CanvasTexture {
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
    hGrad.addColorStop(0.0, 'rgba(255, 175, 95, 0.0)');
    hGrad.addColorStop(0.2, 'rgba(255, 198, 130, 0.22)');
    hGrad.addColorStop(0.42, 'rgba(255, 240, 206, 0.78)');
    hGrad.addColorStop(0.5, 'rgba(255, 255, 248, 1.0)');
    hGrad.addColorStop(0.58, 'rgba(255, 240, 206, 0.78)');
    hGrad.addColorStop(0.8, 'rgba(255, 198, 130, 0.22)');
    hGrad.addColorStop(1.0, 'rgba(255, 175, 95, 0.0)');

    ctx.fillStyle = hGrad;
    ctx.fillRect(0, cy - 12, width, 24);

    ctx.globalCompositeOperation = 'destination-in';
    const vGrad = ctx.createLinearGradient(cx, 0, cx, height);
    vGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)');
    vGrad.addColorStop(0.36, 'rgba(255, 255, 255, 0.18)');
    vGrad.addColorStop(0.47, 'rgba(255, 255, 255, 0.9)');
    vGrad.addColorStop(0.5, 'rgba(255, 255, 255, 1.0)');
    vGrad.addColorStop(0.53, 'rgba(255, 255, 255, 0.9)');
    vGrad.addColorStop(0.64, 'rgba(255, 255, 255, 0.18)');
    vGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, width, height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a warm radial solar corona glow texture. */
function createSunHaloTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size * 0.5;
    const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
    grad.addColorStop(0.0, 'rgba(255, 253, 242, 0.95)');
    grad.addColorStop(0.16, 'rgba(255, 232, 184, 0.65)');
    grad.addColorStop(0.4, 'rgba(255, 186, 112, 0.24)');
    grad.addColorStop(0.72, 'rgba(255, 152, 86, 0.06)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates seamless 1024x1024 procedural PBR coastal geology maps:
 * - Albedo (`map`): fractured volcanic basalt slate (#2d333b), weathered sunlit coastal
 *   sandstone highlights (#8a7965), vertical columnar basalt crevices, and mineral grain.
 * - Real tangent-space `normalMap` computed via periodic 3x3 Sobel filter from the
 *   multi-octave rock heightfield (zero uniform horizontal zebra stripes!).
 * - `roughnessMap`: matte deep crevices (0.95), weathered stone (0.84), and subtly
 *   sheened cleaved basalt edges (0.62..0.74).
 */
function createCliffMaps(): {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
} {
  const size = 1024;
  const mask = size - 1;
  const invSize = 1 / size;

  const gridSize = 256;
  const gridMask = gridSize - 1;
  const rand = createSeededRandom(440917);
  const randGrid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < randGrid.length; i++) {
    randGrid[i] = rand();
  }

  // Fast seamlessly tileable 2D value noise on power-of-two periods
  const samplePeriodic = (
    fx: number,
    fy: number,
    periodX: number,
    periodY: number,
    seedX: number,
    seedY: number
  ): number => {
    const pMaskX = periodX - 1;
    const pMaskY = periodY - 1;
    const xFl = Math.floor(fx);
    const yFl = Math.floor(fy);
    const dx = fx - xFl;
    const dy = fy - yFl;
    const tx = dx * dx * (3 - 2 * dx);
    const ty = dy * dy * (3 - 2 * dy);

    const ix0 = xFl & pMaskX;
    const ix1 = (ix0 + 1) & pMaskX;
    const iy0 = yFl & pMaskY;
    const iy1 = (iy0 + 1) & pMaskY;

    const r0 = ((iy0 + seedY) & gridMask) * gridSize;
    const r1 = ((iy1 + seedY) & gridMask) * gridSize;
    const c0 = (ix0 + seedX) & gridMask;
    const c1 = (ix1 + seedX) & gridMask;

    const v00 = randGrid[r0 + c0];
    const v10 = randGrid[r0 + c1];
    const v01 = randGrid[r1 + c0];
    const v11 = randGrid[r1 + c1];

    const top = v00 + (v10 - v00) * tx;
    const bot = v01 + (v11 - v01) * tx;
    return top + (bot - top) * ty;
  };

  const pixelCount = size * size;
  const heightField = new Float32Array(pixelCount);
  const albedoData = new Uint8Array(pixelCount * 4);
  const normalData = new Uint8Array(pixelCount * 4);
  const roughnessData = new Uint8Array(pixelCount * 4);

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const rowOff = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = rowOff + x;

      // Low-frequency periodic domain warp so basalt columns & fractures bend organically
      const wX =
        (samplePeriodic(u * 4, v * 4, 4, 4, 11, 23) - 0.5) * 1.15 +
        (samplePeriodic(u * 8, v * 8, 8, 8, 53, 97) - 0.5) * 0.45;
      const wY =
        (samplePeriodic(u * 4, v * 4, 4, 4, 131, 41) - 0.5) * 1.05 +
        (samplePeriodic(u * 8, v * 8, 8, 8, 179, 19) - 0.5) * 0.4;

      // 1. Vertical columnar basalt joints & angular faces (dominant coastal volcanic structure)
      const col1 = samplePeriodic(u * 16 + wX * 0.85, v * 4 + wY * 0.35, 16, 4, 13, 29);
      const rCol1 = 1.0 - Math.abs(col1 * 2.0 - 1.0);
      const colCrack1 = rCol1 * rCol1 * rCol1 * rCol1; // sharp vertical cleavage
      const colFace1 = Math.pow(Math.max(0, 1.0 - rCol1), 0.72);

      const col2 = samplePeriodic(u * 32 + wX * 1.35, v * 8 + wY * 0.55, 32, 8, 71, 103);
      const rCol2 = 1.0 - Math.abs(col2 * 2.0 - 1.0);
      const colCrack2 = rCol2 * rCol2 * rCol2 * rCol2;

      // 2. Angular fractured blocky rock planes (isotropic domain-warped ridged multifractal)
      const block1 = samplePeriodic(u * 8 + wX * 0.7, v * 8 + wY * 0.7, 8, 8, 37, 83);
      const rBlock1 = 1.0 - Math.abs(block1 * 2.0 - 1.0);
      const block2 = samplePeriodic(u * 16 + wX * 1.1, v * 16 + wY * 1.1, 16, 16, 149, 67);
      const rBlock2 = 1.0 - Math.abs(block2 * 2.0 - 1.0);
      const block3 = samplePeriodic(u * 32 + wX * 1.6, v * 32 + wY * 1.6, 32, 32, 193, 127);

      // 3. Oblique tectonic fault fractures & broken weathered ledges (seamless diagonal cleavage)
      const diagA = samplePeriodic(
        u * 8 + v * 16 + wX * 1.15,
        v * 8 - u * 8 + wY * 1.05,
        8,
        8,
        151,
        197
      );
      const rDiagA = 1.0 - Math.abs(diagA * 2.0 - 1.0);
      const diagCrack = rDiagA * rDiagA * rDiagA * rDiagA;

      const diagB = samplePeriodic(
        u * 16 + v * 16 + wX * 1.5,
        v * 16 - u * 16 + wY * 1.5,
        16,
        16,
        223,
        61
      );
      const rDiagB = 1.0 - Math.abs(diagB * 2.0 - 1.0);
      const fineCrack = rDiagB * rDiagB * rDiagB * rDiagB * rDiagB;

      // 4. Fine rock pitting & crystalline mineral grain for crisp close-range flybys
      const medDetail = samplePeriodic(u * 64 + wX * 0.6, v * 64 + wY * 0.6, 64, 64, 89, 241);
      const microGrain = samplePeriodic(u * 128, v * 128, 128, 128, 211, 59);
      const fineSpeck = samplePeriodic(u * 256, v * 256, 256, 256, 43, 173);

      // Stepped fracture shelving so rock faces read as cleaved coastal slabs, not soft clouds
      const rawMass = colFace1 * 0.36 + rBlock1 * 0.30 + rBlock2 * 0.20 + block3 * 0.14;
      const steppedMass = rawMass * 0.74 + Math.floor(rawMass * 5.0) * 0.052;
      const totalCrevice = Math.min(
        1.0,
        colCrack1 * 0.72 + colCrack2 * 0.42 + diagCrack * 0.52 + fineCrack * 0.38
      );

      const h =
        0.52 +
        (steppedMass - 0.5) * 0.62 -
        totalCrevice * 0.34 +
        (medDetail - 0.5) * 0.11 +
        (microGrain - 0.5) * 0.065 +
        (fineSpeck - 0.5) * 0.035;
      heightField[idx] = h;

      // Natural geological palette:
      // Dark volcanic slate (#2d333b) -> weathered basalt grey (#4b525a) -> warm coastal sandstone (#8a7965)
      const sandstonePatch = Math.max(
        0,
        Math.min(
          1,
          (block1 * 0.55 + block2 * 0.3 + colFace1 * 0.25 - 0.36) * 2.1
        )
      );
      const ochreAccent = Math.max(0, Math.min(1, (rBlock2 * 0.65 + medDetail * 0.35 - 0.52) * 2.4));
      const saltFleck = Math.max(0, (microGrain * 0.6 + fineSpeck * 0.4 - 0.72) * 3.0);

      // Base volcanic basalt slate (#2d333b -> RGB 45, 51, 59) to mid fractured slate (74, 80, 88)
      const slateMix = Math.max(0, Math.min(1, colFace1 * 0.65 + block3 * 0.35));
      let r = 45 + slateMix * 32;
      let g = 51 + slateMix * 31;
      let b = 59 + slateMix * 30;

      // Blend warm sunlit weathered coastal sandstone (#8a7965 -> RGB 138, 121, 101)
      const sandBlend = sandstonePatch * 0.72;
      r = r + (138 - r) * sandBlend;
      g = g + (121 - g) * sandBlend;
      b = b + (101 - b) * sandBlend;

      // Warm iron-oxide cliff highlight edges on raised fractured faces (#a38b6f)
      const hiBlend = ochreAccent * (1.0 - totalCrevice) * 0.36;
      r = r + (166 - r) * hiBlend;
      g = g + (142 - g) * hiBlend;
      b = b + (114 - b) * hiBlend;

      // Subtle mineral & salt-spray micro-speckling
      const grainDelta = (microGrain - 0.5) * 18 + (fineSpeck - 0.5) * 14 + saltFleck * 22;
      r += grainDelta;
      g += grainDelta;
      b += grainDelta * 0.94;

      // Deep ambient occlusion inside basalt columnar joints & fracture crevices
      const ao = 1.0 - totalCrevice * 0.68;
      r *= ao;
      g *= ao;
      b *= ao * 1.04;

      const p4 = idx * 4;
      albedoData[p4] = Math.max(0, Math.min(255, Math.round(r)));
      albedoData[p4 + 1] = Math.max(0, Math.min(255, Math.round(g)));
      albedoData[p4 + 2] = Math.max(0, Math.min(255, Math.round(b)));
      albedoData[p4 + 3] = 255;

      // Roughness: matte crevices (0.95), weathered sandstone (0.85), cleaved basalt (0.64..0.76)
      const baseRough =
        0.66 +
        sandBlend * 0.19 +
        totalCrevice * 0.28 +
        (medDetail - 0.5) * 0.08 +
        (fineSpeck - 0.5) * 0.05;
      const roughByte = Math.max(148, Math.min(250, Math.round(baseRough * 255)));
      roughnessData[p4] = roughByte;
      roughnessData[p4 + 1] = roughByte;
      roughnessData[p4 + 2] = roughByte;
      roughnessData[p4 + 3] = 255;
    }
  }

  // Compute crisp seamless tangent-space normal map via periodic 3x3 Sobel operator
  const normalStrength = 9.5;
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1) & mask) * size;
    const y0 = y * size;
    const yp = ((y + 1) & mask) * size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const hTL = heightField[ym + xm];
      const hT = heightField[ym + x];
      const hTR = heightField[ym + xp];
      const hL = heightField[y0 + xm];
      const hR = heightField[y0 + xp];
      const hBL = heightField[yp + xm];
      const hB = heightField[yp + x];
      const hBR = heightField[yp + xp];

      const dx = hTR + 2 * hR + hBR - (hTL + 2 * hL + hBL);
      const dy = hBL + 2 * hB + hBR - (hTL + 2 * hT + hTR);

      // DataTexture defaults to flipY = false so +y aligns with +v; tangent normal is (-dh/du, -dh/dv, 1)
      let nx = -dx * normalStrength;
      let ny = -dy * normalStrength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p4 = (y0 + x) * 4;
      normalData[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;
    }
  }

  const configurePbrTex = (data: Uint8Array, colorSpace: THREE.ColorSpace): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.colorSpace = colorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configurePbrTex(albedoData, THREE.SRGBColorSpace),
    normalMap: configurePbrTex(normalData, THREE.NoColorSpace),
    roughnessMap: configurePbrTex(roughnessData, THREE.NoColorSpace),
  };
}

/** Creates a soft multi-lobed procedural cumulus cloud puff canvas texture. */
function createCloudPuffTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const lobes = [
      { x: 0.5, y: 0.52, r: 0.38, a: 0.56 },
      { x: 0.34, y: 0.56, r: 0.28, a: 0.48 },
      { x: 0.67, y: 0.55, r: 0.29, a: 0.48 },
      { x: 0.44, y: 0.39, r: 0.25, a: 0.46 },
      { x: 0.59, y: 0.41, r: 0.24, a: 0.44 },
      { x: 0.24, y: 0.62, r: 0.2, a: 0.34 },
      { x: 0.77, y: 0.61, r: 0.21, a: 0.34 },
      { x: 0.5, y: 0.63, r: 0.32, a: 0.36 },
    ];

    for (let i = 0; i < lobes.length; i++) {
      const lobe = lobes[i];
      const cx = lobe.x * size;
      const cy = lobe.y * size;
      const radius = lobe.r * size;
      const grad = ctx.createRadialGradient(cx, cy - radius * 0.12, radius * 0.05, cx, cy, radius);
      grad.addColorStop(0.0, `rgba(255, 255, 255, ${lobe.a})`);
      grad.addColorStop(0.45, `rgba(252, 252, 255, ${lobe.a * 0.62})`);
      grad.addColorStop(0.78, `rgba(238, 244, 252, ${lobe.a * 0.18})`);
      grad.addColorStop(1.0, 'rgba(230, 240, 250, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Creates a golden-hour coastal atmospheric sky dome (`radius 9500`, `BackSide`)
 * transitioning from deep cobalt-sapphire zenith -> crisp coastal cerulean ->
 * warm sunlit amber/apricot horizon haze + crisp solar disc along `sunDirection`.
 */
function createCoastalSkyDome(sunDirection: THREE.Vector3): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(9500, 44, 30);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uTime: { value: 0 },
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
      uniform float uTime;
      varying vec3 vDir;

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

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);

        vec3 horizDir = normalize(vec3(dir.x, 0.0, dir.z) + vec3(0.0001));
        vec3 sunHoriz = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
        float horizSun = clamp(dot(horizDir, sunHoriz) * 0.5 + 0.5, 0.0, 1.0);
        float sunForward = clamp(dot(horizDir, sunHoriz), 0.0, 1.0);

        // Deep cobalt-sapphire zenith -> crisp coastal cerulean -> sunlit pale aqua -> warm golden-apricot horizon
        vec3 zenithCol = vec3(0.050, 0.165, 0.445);
        vec3 midSkyCol = vec3(0.145, 0.435, 0.745);
        vec3 lowSkyCol = vec3(0.410, 0.685, 0.855);
        vec3 coolHorizon = vec3(0.665, 0.805, 0.885);
        vec3 warmHorizon = vec3(0.985, 0.710, 0.445);

        vec3 horizonCol = mix(coolHorizon, warmHorizon, pow(horizSun, 1.75) * 0.82 + pow(sunForward, 3.0) * 0.25);

        vec3 sky = mix(lowSkyCol, midSkyCol, smoothstep(0.03, 0.27, h));
        sky = mix(sky, zenithCol, smoothstep(0.22, 0.82, h));

        // Luminous atmospheric horizon haze belt
        float horizonBand = exp(-max(dir.y, 0.0) * 8.6);
        sky = mix(sky, horizonCol, horizonBand * 0.93);

        // High-altitude sunlit wispy cirrus streaks for epic sky depth
        if (dir.y > 0.04) {
          vec2 cirrusUv = dir.xz / (dir.y + 0.22) * 1.45 + vec2(uTime * 0.0035, -uTime * 0.0018);
          float c1 = noise2(cirrusUv * 2.2);
          float c2 = noise2(cirrusUv * 5.1 + vec2(3.7, -2.1));
          float cirrus = smoothstep(0.56, 0.86, c1 * 0.65 + c2 * 0.35);
          float cirrusMask = smoothstep(0.04, 0.22, dir.y) * (1.0 - smoothstep(0.68, 0.96, dir.y));
          vec3 cirrusCol = mix(vec3(0.92, 0.95, 1.0), vec3(1.0, 0.82, 0.60), pow(horizSun, 1.5) * 0.75);
          sky = mix(sky, cirrusCol, cirrus * cirrusMask * 0.28);
        }

        // Below horizon: smooth blend into deep coastal marine mist so ocean fog has zero seam
        if (dir.y < 0.0) {
          vec3 belowCol = mix(horizonCol, vec3(0.11, 0.29, 0.42), smoothstep(0.0, -0.35, dir.y));
          sky = belowCol;
        }

        // Solar Mie forward-scattering glow + crisp glowing solar disc
        float sunDot = clamp(dot(dir, uSunDir), 0.0, 1.0);
        float aboveHorizon = smoothstep(-0.025, 0.03, dir.y);
        sky += vec3(1.0, 0.72, 0.40) * pow(sunDot, 7.0) * 0.22 * aboveHorizon;
        sky += vec3(1.0, 0.86, 0.62) * pow(sunDot, 42.0) * 0.44 * aboveHorizon;
        float sunDisc = smoothstep(0.9989, 0.99962, sunDot);
        sky += vec3(1.45, 1.32, 1.08) * sunDisc * aboveHorizon;

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = -100;
  skyMesh.frustumCulled = false;
  return skyMesh;
}

/** Creates the subtle golden-hour solar halo + anamorphic flare rig anchored on `sunDirection`. */
function createSunRig(sunDirection: THREE.Vector3): {
  sunGroup: THREE.Group;
  haloSprite: THREE.Sprite;
  flareSprite: THREE.Sprite;
} {
  const sunGroup = new THREE.Group();
  const haloTex = createSunHaloTexture();
  const flareTex = createSolarFlareTexture();

  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    color: 0xffdeb0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 0.46,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.scale.set(2500, 2500, 1);
  sunGroup.add(haloSprite);

  const flareMat = new THREE.SpriteMaterial({
    map: flareTex,
    color: 0xffe4b8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 0.58,
  });
  const flareSprite = new THREE.Sprite(flareMat);
  flareSprite.scale.set(4800, 320, 1);
  sunGroup.add(flareSprite);

  sunGroup.position.copy(sunDirection).multiplyScalar(7600);
  return { sunGroup, haloSprite, flareSprite };
}

/**
 * Creates the vast sunlit animated ocean plane (`14000 x 14000` at `y = 0`) with
 * 10-octave directional Gerstner waves + 3-octave domain-warped animated 2D gradient-noise
 * micro-ripple normals (fwidth + distance anti-aliased), deep cobalt-indigo troughs,
 * translucent emerald-turquoise sunlit wave crests, crisp Schlick Fresnel sky reflections,
 * pinpoint diamond liquid-gold sun-glitter facets, high-res cellular lacy sea foam &
 * downwind bubble-wake trails, and seamless horizon fog matching the sky dome.
 */
function createOceanSurface(sunDirection: THREE.Vector3): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  const geo = new THREE.PlaneGeometry(14000, 14000, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const material = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    depthWrite: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDirection.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;

      // Fast smooth 2D value noise for bathymetry variation, foam lace & micro-glints
      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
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

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
      }

      // Quintic-interpolated 2D analytical gradient noise returning vec3(value, d/dx, d/dy)
      vec3 gNoise2Deriv(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

        vec2 ga = hash22(i + vec2(0.0, 0.0));
        vec2 gb = hash22(i + vec2(1.0, 0.0));
        vec2 gc = hash22(i + vec2(0.0, 1.0));
        vec2 gd = hash22(i + vec2(1.0, 1.0));

        float va = dot(ga, f - vec2(0.0, 0.0));
        float vb = dot(gb, f - vec2(1.0, 0.0));
        float vc = dot(gc, f - vec2(0.0, 1.0));
        float vd = dot(gd, f - vec2(1.0, 1.0));

        float k0 = va;
        float k1 = vb - va;
        float k2 = vc - va;
        float k3 = va - vb - vc + vd;

        float val = k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
        vec2 grad =
          ga + (gb - ga) * u.x + (gc - ga) * u.y + (ga - gb - gc + gd) * u.x * u.y +
          du * (vec2(k1, k2) + k3 * u.yx);
        return vec3(val, grad);
      }

      // Crisp cellular lacy sea-foam web filament (sharp frothy strands around clear-water cells)
      float foamCell(vec2 p) {
        float n = noise2(p);
        float ridge = max(1.0 - abs(n * 2.0 - 1.0), 0.0);
        return pow(ridge, 2.6);
      }

      // Evaluates 10-octave directional Gerstner waves + 3-octave animated 2D gradient micro-ripple normal map
      vec4 sampleOceanWaves(
        vec2 p,
        float t,
        float detailFade,
        float aaChop,
        float aaMicro,
        float aaCap,
        out vec3 glintNormal
      ) {
        vec2 grad = vec2(0.0);
        float crest = 0.0;

        // Swell 1 (broad coastal groundswell with trochoidal sharpened crest)
        vec2 d1 = vec2(0.84, 0.54);
        float ph1 = dot(p, d1) * 0.040 + t * 1.12;
        float s1 = sin(ph1);
        float c1 = cos(ph1);
        float sharp1 = 0.28 * cos(ph1 * 2.0);
        grad += d1 * ((c1 + sharp1) * 0.078);
        crest += (s1 + 0.25 * sin(ph1 * 2.0)) * 0.34;

        // Swell 2 (cross-swell with slight domain modulation)
        vec2 d2 = vec2(-0.56, 0.83);
        float ph2 = dot(p, d2) * 0.071 - t * 1.44 + s1 * 0.38;
        float s2 = sin(ph2);
        float c2 = cos(ph2);
        grad += d2 * ((c2 + 0.22 * cos(ph2 * 2.0)) * 0.068);
        crest += s2 * 0.27;

        // Chop 3 (mid wind waves riding swells)
        vec2 d3 = vec2(0.32, -0.95);
        float ph3 = dot(p, d3) * 0.142 + t * 2.18 + s1 * 0.58;
        float s3 = sin(ph3);
        float c3 = cos(ph3);
        grad += d3 * ((c3 + 0.14 * cos(ph3 * 2.0)) * 0.078 * mix(0.42, 1.0, detailFade));
        crest += s3 * 0.22;

        // Chop 4 (cross wind-waves)
        vec2 d4 = vec2(-0.91, -0.41);
        float ph4 = dot(p, d4) * 0.285 - t * 3.05 + s2 * 0.48;
        float s4 = sin(ph4);
        grad += d4 * (cos(ph4) * 0.072 * detailFade);
        crest += s4 * 0.16 * detailFade;

        // Crisp wind-waves 5 & 6
        vec2 d5 = vec2(0.67, -0.74);
        float ph5 = dot(p, d5) * 0.58 + t * 4.2 + s3 * 0.35;
        float c5 = cos(ph5);
        grad += d5 * (c5 * 0.062 * aaChop);

        vec2 d6 = vec2(-0.29, 0.96);
        float ph6 = dot(p, d6) * 1.18 - t * 5.6 + s4 * 0.28;
        float c6 = cos(ph6);
        grad += d6 * (c6 * 0.056 * aaChop);

        // 4 high-frequency cross-directional wind-chop & micro-capillary octaves (1.85, 3.3, 6.1, 11.4)
        vec2 d7 = vec2(0.94, 0.34);
        float ph7 = dot(p, d7) * 1.85 + t * 6.8 + s3 * 0.32;
        float c7 = cos(ph7);

        vec2 d8 = vec2(-0.62, -0.78);
        float ph8 = dot(p, d8) * 3.30 - t * 8.9 + s4 * 0.24;
        float c8 = cos(ph8);

        vec2 d9 = vec2(0.41, -0.91);
        float ph9 = dot(p, d9) * 6.10 + t * 11.6;
        float c9 = cos(ph9);

        vec2 d10 = vec2(-0.86, 0.51);
        float ph10 = dot(p, d10) * 11.40 - t * 15.2;
        float c10 = cos(ph10);

        vec2 highWaveGrad =
          d7 * (c7 * 0.052 * aaChop) +
          d8 * (c8 * 0.048 * aaMicro) +
          d9 * (c9 * 0.042 * aaMicro) +
          d10 * (c10 * 0.034 * aaCap);

        // 3-octave domain-warped animated 2D gradient-noise micro-ripple normal map (0.55, 1.45, 3.15)
        vec3 ripA = gNoise2Deriv(p * 0.55 + vec2(t * 1.25, t * 0.78));
        vec2 warpUV = p + ripA.yz * 0.42;
        vec3 ripB = gNoise2Deriv(warpUV * 1.45 + vec2(-t * 1.65, t * 1.42));
        vec3 ripC = gNoise2Deriv(p * 3.15 + vec2(t * 2.35, -t * 1.95));

        vec2 rippleGrad =
          ripA.yz * (0.072 * aaChop) +
          ripB.yz * (0.068 * aaMicro) +
          ripC.yz * (0.050 * aaCap);

        grad += highWaveGrad * 0.68 + rippleGrad * 0.72;
        crest += (ripA.x * 0.09 * aaChop + ripB.x * 0.05 * aaMicro);

        vec2 glintExtra = highWaveGrad * 1.25 + rippleGrad * 1.55;
        vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
        glintNormal = normalize(vec3(-(grad.x + glintExtra.x), 1.0, -(grad.y + glintExtra.y)));
        return vec4(N, crest);
      }

      void main() {
        vec3 toCam = cameraPosition - vWorldPos;
        float dist = length(toCam);
        vec3 V = toCam / max(dist, 0.001);

        // Screen-space derivative + distance anti-aliasing: razor-sharp wavelets up close, zero distant moire
        float fwXZ = length(fwidth(vWorldPos.xz));
        float detailFade = 1.0 / (1.0 + dist * 0.00175);
        float aaChop  = clamp(1.0 - smoothstep(0.28, 1.05, fwXZ * 1.40), 0.0, 1.0) * (1.0 / (1.0 + dist * 0.0022));
        float aaMicro = clamp(1.0 - smoothstep(0.25, 0.92, fwXZ * 2.95), 0.0, 1.0) * (1.0 / (1.0 + dist * 0.0036));
        float aaCap   = clamp(1.0 - smoothstep(0.22, 0.82, fwXZ * 5.80), 0.0, 1.0) * (1.0 / (1.0 + dist * 0.0052));

        vec3 Nglint;
        vec4 wave = sampleOceanWaves(vWorldPos.xz, uTime, detailFade, aaChop, aaMicro, aaCap, Nglint);
        vec3 N = wave.xyz;
        float crest = wave.w;

        // Deep pelagic cobalt-indigo troughs shifting into rich coastal emerald-turquoise crests
        float bathy = noise2(vWorldPos.xz * 0.00125 + vec2(4.2, -1.7));
        float shallowSwirl = noise2(vWorldPos.xz * 0.0038 - vec2(uTime * 0.014, uTime * 0.008));
        float turquoiseMask = smoothstep(0.24, 0.78, bathy * 0.68 + shallowSwirl * 0.32);

        // Deepened optical wave contrast: cobalt-indigo shadowed troughs vs emerald-turquoise sunlit crests
        vec3 deepCobaltTrough = vec3(0.0032, 0.026, 0.064);
        vec3 emeraldTurquoise = vec3(0.012, 0.156, 0.210);
        vec3 waterBase = mix(deepCobaltTrough, emeraldTurquoise, turquoiseMask);

        float crestNorm = clamp(crest * 0.60 + 0.46, 0.0, 1.0);
        waterBase *= mix(0.54, 1.24, crestNorm);

        // Translucent emerald-turquoise backlit wave-crest subsurface scattering glow
        float sunBacklit = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 2.3);
        float sunSlope = clamp(dot(N, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
        float sssMask = pow(crestNorm, 1.75) * (0.36 + 0.64 * sunBacklit) * (0.50 + 0.50 * sunSlope);
        vec3 sssEmerald = vec3(0.025, 0.395, 0.435);
        waterBase += sssEmerald * sssMask * (0.62 + 0.54 * turquoiseMask);

        // Physically calibrated Schlick Fresnel sky reflection (F0 = 0.02 for seawater)
        float ndv = max(dot(N, V), 0.0);
        float fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

        vec3 R = reflect(-V, N);
        float rh = clamp(R.y, 0.0, 1.0);
        vec3 viewHoriz = normalize(vec3(vWorldPos.x - cameraPosition.x, 0.0, vWorldPos.z - cameraPosition.z) + vec3(0.0001));
        vec3 sunHoriz = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
        float horizSun = clamp(dot(viewHoriz, sunHoriz) * 0.5 + 0.5, 0.0, 1.0);
        float sunAlign = clamp(dot(viewHoriz, sunHoriz), 0.0, 1.0);

        vec3 horizonCol = mix(
          vec3(0.665, 0.805, 0.885),
          vec3(0.985, 0.710, 0.445),
          pow(horizSun, 1.75) * 0.82 + pow(sunAlign, 3.0) * 0.25
        );
        vec3 skyZenith = vec3(0.042, 0.162, 0.465);
        vec3 skyMid = vec3(0.22, 0.54, 0.82);
        vec3 skyRefl = mix(skyMid, skyZenith, smoothstep(0.06, 0.66, rh));
        skyRefl = mix(skyRefl, horizonCol, exp(-rh * 6.8) * 0.92);
        // Reflected warm solar Mie horizon glow
        float reflSunDot = clamp(dot(normalize(R), uSunDir), 0.0, 1.0);
        skyRefl += vec3(1.0, 0.74, 0.42) * pow(reflSunDot, 9.0) * 0.34;

        vec3 col = mix(waterBase, skyRefl, clamp(fresnel * 0.96, 0.0, 0.96));

        // Tighter, higher-contrast liquid-gold diamond water-facet sparkles from capillary Nglint
        vec3 H = normalize(uSunDir + V);
        float ndh = max(dot(N, H), 0.0);
        float ndhGlint = max(dot(Nglint, H), 0.0);
        float sparkleA = noise2(vWorldPos.xz * 0.72 + vec2(uTime * 1.9, -uTime * 1.3));
        float sparkleB = noise2(vWorldPos.xz * 2.15 - vec2(uTime * 2.7, uTime * 2.1));
        float sparkleCell = mix(sparkleA, sparkleA * 0.50 + sparkleB * 0.50, aaMicro);

        float broadSheen = pow(ndh, 34.0) * 0.22;
        float waveFacet = pow(ndh, 240.0) * (1.10 + 0.95 * aaChop);
        float crispSparkle =
          pow(ndhGlint, 920.0) *
          (1.60 + 2.60 * aaChop) *
          smoothstep(0.32, 0.86, sparkleCell);
        float diamondPinpoint =
          pow(ndhGlint, 2200.0) *
          (2.20 + 3.40 * aaMicro) *
          smoothstep(0.46, 0.92, sparkleCell);

        col +=
          vec3(1.0, 0.74, 0.40) * broadSheen +
          vec3(1.22, 1.04, 0.76) * waveFacet +
          vec3(1.75, 1.56, 1.22) * crispSparkle +
          vec3(2.15, 2.02, 1.72) * diamondPinpoint;

        // High-res cellular lacy webbed sea-foam (0.18, 0.52, 1.35) + frothy crests + downwind bubble wakes
        vec2 foamWarp = vec2(
          noise2(vWorldPos.xz * 0.085 + vec2(uTime * 0.22, -uTime * 0.16)),
          noise2(vWorldPos.xz * 0.085 + vec2(-uTime * 0.18 + 7.3, uTime * 0.24))
        ) - 0.5;
        vec2 foamP = vWorldPos.xz + foamWarp * 3.8 + N.xz * 2.4;

        float web18 = foamCell(foamP * 0.18 + vec2(uTime * 0.34, -uTime * 0.22));
        float web52 = foamCell(foamP * 0.52 - vec2(uTime * 0.52, uTime * 0.38));
        float web135 = foamCell(foamP * 1.35 + vec2(uTime * 0.76, -uTime * 0.61));
        float fineFroth = mix(0.46, noise2(foamP * 1.90 + vec2(-uTime * 0.68, uTime * 0.55)), aaMicro);

        float lacyWeb =
          web18 * 0.52 +
          mix(0.30, web52, aaChop) * 0.34 +
          mix(0.26, web135, aaMicro) * 0.28;

        float distFoamFade = smoothstep(2600.0, 120.0, dist);
        float crestEnv = smoothstep(0.36, 0.86, crest * 0.78 + (web18 - 0.34) * 0.42);
        float lacyWhitecap =
          smoothstep(0.40, 0.82, lacyWeb * 0.86 + fineFroth * 0.30) *
          crestEnv * distFoamFade;
        float frothyPeak =
          smoothstep(0.66, 0.96, crest * 0.82 + fineFroth * 0.42) *
          smoothstep(0.28, 0.72, lacyWeb + 0.18) * distFoamFade;

        // Delicate underwater bubble-wake & crisp Langmuir wind-streaks trailing downwind
        vec2 windUv = vec2(
          dot(vWorldPos.xz, vec2(0.84, 0.54)) * 0.024,
          dot(vWorldPos.xz, vec2(-0.54, 0.84)) * 0.135
        );
        float streakBand = noise2(windUv + vec2(uTime * 0.14, foamWarp.x * 0.65));
        float streakFiligree = foamCell(vec2(windUv.x * 7.5, windUv.y * 4.2) + vec2(uTime * 0.28, -uTime * 0.12));
        float windStreak =
          smoothstep(0.66, 0.90, streakBand * 0.64 + streakFiligree * 0.44) *
          smoothstep(0.08, 0.56, crestNorm) *
          distFoamFade * 0.30;

        // Submerged aerated aqua bubble-wake veil visible beneath surface foam trails
        float bubbleWake =
          smoothstep(0.24, 0.68, crest * 0.62 + web18 * 0.52) *
          smoothstep(0.56, 0.90, streakBand * 0.55 + web18 * 0.45) *
          distFoamFade * 0.26;
        col = mix(col, vec3(0.055, 0.34, 0.40), bubbleWake * (1.0 - lacyWhitecap));

        float foamTotal = clamp(lacyWhitecap * 0.64 + frothyPeak * 0.56 + windStreak, 0.0, 0.86);
        vec3 foamShadow = vec3(0.72, 0.86, 0.93);
        vec3 foamSunlit = vec3(1.04, 0.99, 0.92);
        vec3 foamTint = mix(foamShadow, foamSunlit, clamp(0.34 + 0.66 * sunSlope + frothyPeak * 0.24, 0.0, 1.0));
        col = mix(col, foamTint, foamTotal);

        // Seamless distance atmospheric horizon fog matching the sky dome & cliff aerial perspective
        float fogDist = smoothstep(1450.0, 6200.0, dist);
        float grazingHaze = pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0) * smoothstep(900.0, 4800.0, dist) * 0.35;
        float fogFactor = clamp(fogDist + grazingHaze, 0.0, 1.0);
        col = mix(col, horizonCol, fogFactor);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(0, 0, 0);
  mesh.frustumCulled = false;
  return { mesh, material };
}

/**
 * Builds a single-draw-call instanced shoreline breaking whitewater foam & shallow
 * emerald-turquoise shoal ring layer hugging every sea-stack, mesa, and rock arch pillar base (`y = 0.45`).
 */
function createCoastalSurfRings(
  instances: SurfInstance[],
  sunDirection: THREE.Vector3
): { mesh: THREE.InstancedMesh; material: THREE.ShaderMaterial } {
  const geo = new THREE.PlaneGeometry(2, 2, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const phases = new Float32Array(instances.length);
  for (let i = 0; i < instances.length; i++) {
    phases[i] = instances[i].phase;
  }
  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDirection.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying vec2 vLocal;
      varying vec3 vWorldPos;
      varying float vPhase;
      varying float vDist;
      void main() {
        vLocal = position.xz;
        vPhase = aPhase;
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vDist = length(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec2 vLocal;
      varying vec3 vWorldPos;
      varying float vPhase;
      varying float vDist;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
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

      // High-frequency cellular lacy bubbly foam filigree
      float surfCell(vec2 p) {
        float n = noise2(p);
        float ridge = max(1.0 - abs(n * 2.0 - 1.0), 0.0);
        return pow(ridge, 2.5);
      }

      void main() {
        // Compute screen-space derivative in uniform control flow before early radial discard
        float fwXZ = length(fwidth(vWorldPos.xz));
        float r = length(vLocal);
        if (r > 1.0 || r < 0.30) discard;

        float angle = atan(vLocal.y, vLocal.x);
        vec2 radDir = normalize(vLocal + vec2(0.0001));

        // Screen-space derivative + distance AA keeps coastal surf filigree crisp up close with zero moire
        float aa68  = clamp(1.0 - smoothstep(0.24, 0.92, fwXZ * 1.25), 0.0, 1.0) * (1.0 - smoothstep(420.0, 1450.0, vDist));
        float aa165 = clamp(1.0 - smoothstep(0.22, 0.85, fwXZ * 2.80), 0.0, 1.0) * (1.0 - smoothstep(200.0, 880.0, vDist));

        // Subtle organic radial backwash warp so foam webs stretch & curl around sea-stack bases
        vec2 surfWarp = vec2(
          noise2(vWorldPos.xz * 0.14 + vec2(uTime * 0.18, -uTime * 0.14)),
          noise2(vWorldPos.xz * 0.14 + vec2(-uTime * 0.15 + 5.1, uTime * 0.21))
        ) - 0.5;
        vec2 surfP = vWorldPos.xz + surfWarp * 2.2 - radDir * (sin(uTime * 1.85 + vPhase) * 0.85);

        // Multi-scale lacy bubbly foam filigree (0.22, 0.68, 1.65) + fine aerated bubble grain
        float lace22  = surfCell(surfP * 0.22 + vec2(uTime * 0.24, -uTime * 0.18));
        float lace68  = surfCell(surfP * 0.68 - vec2(uTime * 0.42, uTime * 0.31));
        float lace165 = surfCell(surfP * 1.65 + vec2(uTime * 0.68, -uTime * 0.54));
        float bubbleGrain = mix(0.46, noise2(surfP * 2.45 - vec2(uTime * 0.58, -uTime * 0.46)), aa165);

        float filigree =
          lace22 * 0.48 +
          mix(0.32, lace68, aa68) * 0.34 +
          mix(0.28, lace165, aa165) * 0.28;

        // Irregular sculpted coastal shoreline outline matching buttressed sea-stack skirts
        float wobble =
          sin(angle * 4.0 + vPhase) * 0.048 +
          cos(angle * 7.0 - vPhase * 1.4 + uTime * 0.35) * 0.028 +
          sin(angle * 13.0 + vPhase * 0.7) * 0.015 +
          (surfWarp.x) * 0.072;
        float rw = r + wobble;

        // Luminous shallow emerald-turquoise shoal glow surrounding every rock base
        float shoal = smoothstep(0.99, 0.50, rw) * smoothstep(0.34, 0.48, rw);

        // Sharp surging breaking whitewater fronts with crisp frothy crests and trailing cellular web
        float surgePhaseA = rw * 24.0 - uTime * 2.45 + vPhase + lace22 * 1.8;
        float surgePhaseB = rw * 41.0 - uTime * 3.35 + angle * 2.0 + vPhase * 1.7 - lace68 * 1.4;
        float surgeWave = sin(surgePhaseA) * 0.64 + sin(surgePhaseB) * 0.36;
        float ringEnvelope = smoothstep(0.93, 0.46, rw) * smoothstep(0.36, 0.45, rw);

        // Sharp breaking crest edge + fine frothy lace along each surge line
        float breakFront =
          smoothstep(0.36, 0.84, surgeWave + (filigree - 0.38) * 0.78 + (bubbleGrain - 0.5) * 0.30) *
          smoothstep(0.22, 0.68, filigree + bubbleGrain * 0.38) *
          ringEnvelope;

        // Crisp frothy rock-clinging waterline splash collar with scalloped bubbly edges
        float collarEnv = smoothstep(0.58, 0.40, rw) * smoothstep(0.33, 0.42, rw);
        float collarEdge = smoothstep(0.28, 0.74, filigree * 0.72 + bubbleGrain * 0.36 + collarEnv * 0.54);
        float collar = collarEnv * collarEdge;

        // Delicate outer lacy cellular sea-foam filigree drifting between breaking surges
        float webLace =
          smoothstep(0.46, 0.80, filigree) *
          smoothstep(0.88, 0.44, rw) *
          smoothstep(0.37, 0.46, rw) * 0.58;

        float foamMask = clamp(collar * 1.12 + breakFront * 0.94 + webLace, 0.0, 1.0);
        float distFade = 1.0 - smoothstep(1350.0, 3200.0, vDist);

        // Directional golden-hour sunlight tint on whitewater crests vs cool aqua shadow
        vec2 sunDirXZ = normalize(uSunDir.xz + vec2(0.0001));
        float sunSide = dot(radDir, sunDirXZ) * 0.5 + 0.5;

        vec3 turquoiseShoal = vec3(0.035, 0.36, 0.42);
        vec3 shadowFoam = vec3(0.72, 0.87, 0.93);
        vec3 sunlitFoam = vec3(1.04, 1.00, 0.94);
        vec3 foamCol = mix(shadowFoam, sunlitFoam, clamp(0.32 + 0.68 * sunSide + collar * 0.18, 0.0, 1.0));

        vec3 col = mix(turquoiseShoal, foamCol, clamp(foamMask * 1.28, 0.0, 1.0));
        float alpha = clamp((shoal * 0.30 + foamMask * 0.88) * distFade, 0.0, 0.92);

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, material, instances.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const outerRadius = inst.radius * 2.22;
    dummy.position.set(inst.x, 0.45, inst.z);
    dummy.rotation.set(0, inst.phase, 0);
    dummy.scale.set(outerRadius, 1, outerRadius);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;

  return { mesh, material };
}

/**
 * Welds vertex normals cleanly across the UV seam (`ix = 0` and `ix = ringSegs`) of a
 * closed tubular or radial indexed mesh so lighting is 100% seamless with smooth shading.
 */
function weldSeamNormals(geo: THREE.BufferGeometry, ringCount: number, ringSegs: number): void {
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const stride = ringSegs + 1;
  for (let iy = 0; iy < ringCount; iy++) {
    const i0 = iy * stride;
    const i1 = i0 + ringSegs;
    const nx = normAttr.getX(i0) + normAttr.getX(i1);
    const ny = normAttr.getY(i0) + normAttr.getY(i1);
    const nz = normAttr.getZ(i0) + normAttr.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    const ux = nx / len;
    const uy = ny / len;
    const uz = nz / len;
    normAttr.setXYZ(i0, ux, uy, uz);
    normAttr.setXYZ(i1, ux, uy, uz);
  }
  normAttr.needsUpdate = true;
}

/**
 * Creates a high-detail sculpted coastal volcanic basalt & weathered sandstone formation
 * in normalized unit space (`radius ~ 1`, `height 0..1` with submerged `-0.08` skirt).
 * Uses continuous multi-frequency columnar buttresses, oblique fracture terraces, wave-cut
 * sea-notches, concentric craggy summit rings, and subtle gully AO vertex colors
 * (zero low-poly horizontal stripes or cone pinching!).
 */
function createRockFormationGeometry(kind: RockArchetype, seed: number): THREE.BufferGeometry {
  const rand = createSeededRandom(seed);
  const radialSegs = 36;
  const heightSegs = 26;

  // Deterministic azimuthal harmonic weights for organic coastal cliff buttresses & vertical basalt ribs
  const h2Amp = 0.10 + rand() * 0.11;
  const h2Phase = rand() * Math.PI * 2;
  const h3Amp = 0.08 + rand() * 0.10;
  const h3Phase = rand() * Math.PI * 2;
  const h4Amp = 0.05 + rand() * 0.06;
  const h4Phase = rand() * Math.PI * 2;
  const ribCount = kind === 'mesa' ? 7 : kind === 'spire' ? 6 : 5;
  const ribPhase = rand() * Math.PI * 2;
  const ribAmp = kind === 'mesa' ? 0.075 : 0.095;
  const shoulderAngle = rand() * Math.PI * 2;
  const leanX = (rand() - 0.5) * (kind === 'pillar' ? 0.26 : kind === 'spire' ? 0.14 : 0.06);
  const leanZ = (rand() - 0.5) * (kind === 'pillar' ? 0.26 : kind === 'spire' ? 0.14 : 0.06);
  const twistRate = (rand() - 0.5) * (kind === 'pillar' ? 0.45 : 0.24);

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const pushVertex = (
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    r: number,
    g: number,
    b: number
  ) => {
    positions.push(x, y, z);
    uvs.push(u, v);
    colors.push(r, g, b);
  };

  // Evaluates sculpted radial radius and gully AO at (theta, frac)
  const evalProfile = (
    theta: number,
    frac: number
  ): { rad: number; gullyAo: number; ridgeBoost: number } => {
    // Base silhouette profile per archetype (preserving collision envelope)
    let baseR = 1.0;
    if (kind === 'spire') {
      // Flared wave-cut sea apron -> subtle wave-cut notch -> craggy tapered spire with mid shoulder
      const seaApron = Math.exp(-frac * 9.0) * 0.24;
      const waveNotch = -Math.exp(-Math.pow((frac - 0.085) / 0.05, 2)) * 0.065;
      const shoulderDir = Math.max(0, Math.cos(theta - shoulderAngle));
      const midShoulder =
        shoulderDir * shoulderDir * Math.exp(-Math.pow((frac - 0.54) / 0.19, 2)) * 0.22;
      baseR = 1.02 + seaApron + waveNotch - Math.pow(frac, 0.84) * 0.64 + midShoulder;
    } else if (kind === 'mesa') {
      // Broad coastal talus skirt -> wave-cut undercut -> sheer vertical basalt headland -> beveled rim
      const seaApron = Math.exp(-frac * 7.5) * 0.22;
      const waveNotch = -Math.exp(-Math.pow((frac - 0.09) / 0.055, 2)) * 0.07;
      const rimBevel = -Math.pow(Math.max(0, (frac - 0.88) / 0.12), 2.0) * 0.11;
      baseR = 0.96 + seaApron + waveNotch - frac * 0.09 + rimBevel;
    } else {
      // Dramatic asymmetric coastal sea-fin / volcanic tooth
      const seaApron = Math.exp(-frac * 8.5) * 0.20;
      const shoulderDir = Math.max(0, Math.cos(theta - shoulderAngle));
      const finStep =
        shoulderDir * Math.exp(-Math.pow((frac - 0.44) / 0.18, 2)) * 0.16;
      baseR = 1.0 + seaApron - Math.pow(frac, 0.92) * 0.52 + finStep;
    }

    // Angular vertical basalt column buttresses (sharp convex ribs separated by vertical gullies)
    const ribWave = Math.abs(Math.sin((theta * ribCount) * 0.5 + ribPhase + frac * twistRate));
    const ribSharp = Math.pow(ribWave, 0.62) - 0.58; // convex outward basalt rib, recessed crevice trough

    // Multi-frequency continuous 3D organic rock massing (tilted oblique faults, zero horizontal rings!)
    const obliqueA = Math.cos(theta * 2 + h2Phase + frac * 1.45) * h2Amp;
    const obliqueB = Math.cos(theta * 3 + h3Phase - frac * 2.15) * h3Amp;
    const obliqueC = Math.sin(theta * 4 + h4Phase + frac * 3.1) * h4Amp;
    const cragDetail =
      Math.sin(theta * 5 + h2Phase * 1.7 + frac * 4.8) * 0.032 +
      Math.cos(theta * 7 - h3Phase * 1.3 + frac * 6.4) * 0.020;

    // Slight asymmetric sea-cove indent on mesas so overhead silhouettes look like natural islands
    const coveIndent =
      kind === 'mesa'
        ? -Math.pow(Math.max(0, Math.cos(theta - h3Phase)), 3.0) *
          0.16 *
          (0.4 + 0.6 * Math.sin(frac * Math.PI))
        : 0;

    const ridgeMult = 1.0 + obliqueA + obliqueB + obliqueC + ribSharp * ribAmp + cragDetail + coveIndent;
    const rad = Math.max(0.16, baseR * ridgeMult);

    // Subtle vertex ambient occlusion inside recessed vertical gullies & wave-cut overhang
    const ribCrevice = 1.0 - Math.min(1.0, Math.pow(ribWave, 0.45));
    const notchAo = Math.exp(-Math.pow((frac - 0.075) / 0.06, 2)) * 0.14;
    const gullyAo = THREE.MathUtils.clamp(1.0 - ribCrevice * 0.24 - notchAo, 0.72, 1.04);
    const ridgeBoost = Math.max(0, ribSharp) * 0.12;

    return { rad, gullyAo, ridgeBoost };
  };

  const aspectX = kind === 'pillar' ? 1.28 : 1.0;
  const aspectZ = kind === 'pillar' ? 0.74 : 1.0;

  // Store top ring geometry for smooth multi-ring summit capping
  const topRingX = new Float32Array(radialSegs + 1);
  const topRingY = new Float32Array(radialSegs + 1);
  const topRingZ = new Float32Array(radialSegs + 1);
  const topRingAo = new Float32Array(radialSegs + 1);

  for (let iy = 0; iy <= heightSegs; iy++) {
    const frac = iy / heightSegs;
    const y = iy === 0 ? -0.08 : frac;

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const { rad, gullyAo, ridgeBoost } = evalProfile(theta, frac);

      // Gentle S-curve volcanic lean
      const leanCurve = Math.pow(frac, 1.25);
      const vx = cosT * rad * aspectX + leanX * leanCurve;
      const vz = sinT * rad * aspectZ + leanZ * leanCurve;

      // Craggy rugged summit skyline variation on upper slopes
      const topBlend = Math.pow(frac, 3.0);
      let vy = y;
      if (kind === 'mesa') {
        vy +=
          (Math.cos(theta * 2 + h2Phase) * 0.014 + Math.sin(theta * 5 + ribPhase) * 0.008) *
          topBlend;
      } else {
        vy +=
          (Math.cos(theta * 1 + shoulderAngle) * 0.042 +
            Math.cos(theta * 2 + h2Phase) * 0.036 +
            Math.sin(theta * 3 + h3Phase) * 0.022) *
          topBlend;
      }

      // Subtle warm-neutral AO modulation (geology color & wet tide-line handled in world-space PBR shader)
      const ao = gullyAo + ridgeBoost;
      pushVertex(vx, vy, vz, u * 4.0, frac * 3.4, ao, ao, ao);

      if (iy === heightSegs) {
        topRingX[ix] = vx;
        topRingY[ix] = vy;
        topRingZ[ix] = vz;
        topRingAo[ix] = ao;
      }
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Multi-ring organic rocky summit plateau / craggy peak cap (zero cone pinching or UV collapse!)
  const capScales = kind === 'mesa' ? [0.68, 0.34] : [0.58, 0.24];
  const capLifts =
    kind === 'mesa'
      ? [0.012, 0.018]
      : kind === 'spire'
        ? [0.058, 0.095]
        : [0.048, 0.082];
  const peakOffsetX = leanX + (kind === 'mesa' ? 0 : Math.cos(shoulderAngle) * 0.09);
  const peakOffsetZ = leanZ + (kind === 'mesa' ? 0 : Math.sin(shoulderAngle) * 0.09);

  let prevRingStart = heightSegs * stride;
  for (let rIdx = 0; rIdx < capScales.length; rIdx++) {
    const s = capScales[rIdx];
    const lift = capLifts[rIdx];
    const ringStart = positions.length / 3;

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const vx = peakOffsetX + (topRingX[ix] - peakOffsetX) * s;
      const vz = peakOffsetZ + (topRingZ[ix] - peakOffsetZ) * s;
      const rugged =
        kind === 'mesa'
          ? Math.sin(theta * 3 + h3Phase) * 0.010 + Math.cos(theta * 5 + ribPhase) * 0.006
          : Math.cos(theta * 2 + h2Phase) * 0.022 * s;
      const vy = topRingY[ix] + lift + rugged;
      const ao = THREE.MathUtils.lerp(topRingAo[ix], 1.0, 0.55);

      // Planar summit UVs keep stone texture crisp across mesa tabletops & craggy crests
      pushVertex(vx, vy, vz, 0.5 + vx * 1.15, 0.5 + vz * 1.15, ao, ao, ao);
    }

    for (let ix = 0; ix < radialSegs; ix++) {
      const a = prevRingStart + ix;
      const b = a + 1;
      const c = ringStart + ix;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
    prevRingStart = ringStart;
  }

  // Close summit center cleanly
  const capCenterIdx = positions.length / 3;
  const centerY = kind === 'mesa' ? 1.015 : kind === 'spire' ? 1.11 : 1.09;
  pushVertex(peakOffsetX, centerY, peakOffsetZ, 0.5, 0.5, 1.0, 1.0, 1.0);
  for (let ix = 0; ix < radialSegs; ix++) {
    const a = prevRingStart + ix;
    const b = a + 1;
    indices.push(a, capCenterIdx, b);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  weldSeamNormals(geo, heightSegs + 1 + capScales.length, radialSegs);
  return geo;
}

/**
 * Builds the high-detail ocean-eroded Natural Rock Arch geometry: two massive wave-cut
 * columnar basalt pillars rising from the sea into a sculpted vaulted sandstone & basalt
 * cathedral bridge (`~116u` wide × `~98u` tall open fly-through archway at unit scale).
 */
function createNaturalArchGeometry(): THREE.BufferGeometry {
  const spineSegs = 48;
  const ringSegs = 24;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const spinePts: THREE.Vector3[] = [];
  const spineTangents: THREE.Vector3[] = [];

  // Half-span center of pillars at x = +/- 84; soaring vaulted crown at y ~ 118
  for (let i = 0; i <= spineSegs; i++) {
    const t = i / spineSegs; // 0 = left submerged foot, 0.5 = crown, 1 = right submerged foot
    const angle = Math.PI * (1 - t); // PI -> 0
    // Subtle natural asymmetry so the arch reads as ocean-carved geology, not a symmetric torus
    const asymShift = Math.sin(t * Math.PI) * 3.8 * (t - 0.5);
    const sx = Math.cos(angle) * 84 + asymShift;
    const sinA = Math.sin(angle);
    const sy =
      -10 +
      Math.pow(Math.max(0, sinA), 0.60) * 128 +
      Math.sin(t * Math.PI * 3.0) * 2.2 * sinA;
    const sz = Math.sin(t * Math.PI * 2.0) * 4.5 + Math.cos(t * Math.PI * 3.0) * 1.8 * sinA;
    spinePts.push(new THREE.Vector3(sx, sy, sz));
  }

  for (let i = 0; i <= spineSegs; i++) {
    const prev = spinePts[Math.max(0, i - 1)];
    const next = spinePts[Math.min(spineSegs, i + 1)];
    spineTangents.push(new THREE.Vector3().subVectors(next, prev).normalize());
  }

  const zAxis = new THREE.Vector3(0, 0, 1);
  const normalVec = new THREE.Vector3();
  const binormalVec = new THREE.Vector3();

  for (let i = 0; i <= spineSegs; i++) {
    const t = i / spineSegs;
    const center = spinePts[i];
    const tangent = spineTangents[i];

    // Cross-section frame: normalVec points radially outward/upward along arch exterior, binormalVec is +Z
    normalVec.crossVectors(tangent, zAxis).normalize();
    binormalVec.copy(zAxis);

    // Flared wave-cut sea bases + sturdy basalt haunches + sculpted stone crown
    const edgeT = Math.min(t, 1 - t);
    const footFlare = Math.exp(-edgeT * 9.0);
    const waveNotch = -Math.exp(-Math.pow((edgeT - 0.065) / 0.032, 2)) * 2.4;
    const crownDist = Math.abs(t - 0.5) * 2.0; // 0 at crown, 1 at feet
    const crownMask = 1.0 - crownDist; // 1 at crown, 0 at feet
    const pillarMask = THREE.MathUtils.smoothstep(crownDist, 0.38, 0.88);
    // Slight asymmetry between left & right pillar massing
    const legMass = 1.0 + (0.5 - t) * 0.14;

    const radInPlane = (16.2 + crownDist * 8.2 + footFlare * 12.0 + waveNotch) * legMass;
    const radZ = (20.5 + crownDist * 8.4 + footFlare * 11.5 + waveNotch) * legMass;

    for (let j = 0; j <= ringSegs; j++) {
      const u = j / ringSegs;
      const phi = u * Math.PI * 2;
      const cPhi = Math.cos(phi);
      const sPhi = Math.sin(phi);

      // Continuous multi-frequency organic ocean-eroded sculpting (zero spiky single-vertex noise)
      const pillarRib =
        (Math.pow(Math.abs(Math.sin(phi * 3.0 + t * 2.4)), 0.65) - 0.55) * 0.16 * pillarMask;
      const organicCrag =
        Math.cos(phi * 2.0 + t * 9.5) * 0.085 +
        Math.sin(phi * 3.0 - t * 14.0 + 1.2) * 0.065 +
        Math.cos(phi * 5.0 + t * 21.0 - 0.7) * 0.036 +
        Math.sin(phi * 7.0 - t * 29.0) * 0.018;

      // Natural flat weathered bridge deck on outer top crown + carved concave vault on underside
      // Note: normalVec points outward along arch outer rim when cPhi > 0, inward toward archway when cPhi < 0
      const topFlatten = cPhi > 0.25 ? -Math.pow((cPhi - 0.25) / 0.75, 2.0) * 0.16 * crownMask : 0;
      const underVault = cPhi < -0.2 ? -Math.pow((-cPhi - 0.2) / 0.8, 1.8) * 0.14 * crownMask : 0;

      const rA = radInPlane * (1.0 + organicCrag + pillarRib + topFlatten + underVault);
      const rB = radZ * (1.0 + organicCrag * 0.92 + pillarRib * 0.85 + Math.cos(phi * 3.0 + t * 8.0) * 0.07);

      const vx = center.x + normalVec.x * cPhi * rA + binormalVec.x * sPhi * rB;
      const vy = center.y + normalVec.y * cPhi * rA + binormalVec.y * sPhi * rB;
      const vz = center.z + normalVec.z * cPhi * rA + binormalVec.z * sPhi * rB;

      // Subtle structural AO: deeper shadow inside the vaulted archway underside & vertical flutes
      const undersideAo = cPhi < 0 ? 1.0 - Math.min(1.0, -cPhi) * 0.24 * (0.4 + 0.6 * crownMask) : 1.0;
      const fluteAo = 1.0 - Math.max(0, -pillarRib) * 0.9;
      const ao = THREE.MathUtils.clamp(undersideAo * fluteAo, 0.70, 1.04);

      positions.push(vx, vy, vz);
      uvs.push(u * 3.5, t * 9.5);
      colors.push(ao, ao, ao);
    }
  }

  const stride = ringSegs + 1;
  for (let i = 0; i < spineSegs; i++) {
    for (let j = 0; j < ringSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  weldSeamNormals(geo, spineSegs + 1, ringSegs);
  return geo;
}

/**
 * Builds the entire Aegis Archipelago terrain:
 * - 3 giant fly-throughable Natural Rock Arches (1 instanced draw call)
 * - 48 sculpted sea-stack spires, flat-topped mesas, and coastal pillars (3 instanced draw calls)
 * - Matching surf/shoal foam rings around every single rock base (1 instanced draw call)
 * - Full collision cylinder + arch span bounds for smooth cliff pushout.
 */
function createArchipelagoTerrain(sunDirection: THREE.Vector3): {
  terrainGroup: THREE.Group;
  spires: SpireCollider[];
  arches: ArchCollider[];
  surfMaterial: THREE.ShaderMaterial;
} {
  const terrainGroup = new THREE.Group();
  const cliffMaps = createCliffMaps();

  const cliffMat = new THREE.MeshStandardMaterial({
    map: cliffMaps.map,
    normalMap: cliffMaps.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: cliffMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.35,
    vertexColors: true,
    flatShading: false,
  });

  cliffMat.customProgramCacheKey = () => 'aegis_archipelago_cliff_pbr_v2';
  cliffMat.onBeforeCompile = (shader) => {
    shader.uniforms.uCliffSunDir = { value: sunDirection.clone() };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vCliffWorldPos;
        varying vec3 vCliffWorldNormal;
        `
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `
        #include <project_vertex>
        vec4 cliffPosLocal = vec4( transformed, 1.0 );
        vec3 cliffNormLocal = objectNormal;
        #ifdef USE_INSTANCING
          cliffPosLocal = instanceMatrix * cliffPosLocal;
          // Exact inverse-transpose normal transform for orthogonal rotation + non-uniform scale
          vec3 instC0 = instanceMatrix[0].xyz;
          vec3 instC1 = instanceMatrix[1].xyz;
          vec3 instC2 = instanceMatrix[2].xyz;
          cliffNormLocal =
            (instC0 / max(dot(instC0, instC0), 1e-6)) * objectNormal.x +
            (instC1 / max(dot(instC1, instC1), 1e-6)) * objectNormal.y +
            (instC2 / max(dot(instC2, instC2), 1e-6)) * objectNormal.z;
        #endif
        vCliffWorldPos = ( modelMatrix * cliffPosLocal ).xyz;
        vCliffWorldNormal = normalize( mat3( modelMatrix ) * cliffNormLocal );
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform vec3 uCliffSunDir;
        varying vec3 vCliffWorldPos;
        varying vec3 vCliffWorldNormal;

        float cliffHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float cliffNoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = cliffHash21(i);
          float b = cliffHash21(i + vec2(1.0, 0.0));
          float c = cliffHash21(i + vec2(0.0, 1.0));
          float d = cliffHash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        `
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        vec3 cwNorm = normalize(vCliffWorldNormal);
        float cliffH = vCliffWorldPos.y;

        // World-space multi-scale geological variation to break repetition across all sea-stacks
        float worldPatch = cliffNoise2(vCliffWorldPos.xz * 0.011 + vec2(cliffH * 0.006, -cliffH * 0.005));
        float worldFracture = cliffNoise2(vec2(vCliffWorldPos.x * 0.032 + vCliffWorldPos.z * 0.024, cliffH * 0.018 + worldPatch * 2.2));
        float microVar = cliffNoise2(vCliffWorldPos.xz * 0.068 + vec2(cliffH * 0.044));

        // Natural dark volcanic slate (#2d333b) & warm sunlit coastal sandstone highlights (#8a7965)
        vec3 basaltSlateLin = vec3(0.028, 0.036, 0.048);
        vec3 sandstoneLin = vec3(0.245, 0.184, 0.124);
        float sunFacing = clamp(dot(cwNorm, uCliffSunDir) * 0.5 + 0.5, 0.0, 1.0);
        float sandMask =
          smoothstep(0.32, 0.78, worldPatch * 0.62 + worldFracture * 0.38) *
          smoothstep(10.0, 44.0, cliffH);
        vec3 geoTint = mix(
          basaltSlateLin * 2.3,
          sandstoneLin * 1.44,
          sandMask * (0.58 + 0.42 * sunFacing)
        );
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.72 + geoTint * 2.4), 0.52);

        // Soft mossy / coastal lichen accents (#3d4a3a) on upward-facing upper terraces & mesa plateaus
        float upFacing = smoothstep(0.46, 0.80, cwNorm.y);
        float mossHeight = smoothstep(24.0, 68.0, cliffH);
        float mossPatch = smoothstep(0.34, 0.72, worldPatch * 0.55 + microVar * 0.45);
        float cliffMossMask = upFacing * mossHeight * mossPatch;
        vec3 mossLichenLin = vec3(0.048, 0.072, 0.042);
        diffuseColor.rgb = mix(
          diffuseColor.rgb,
          mossLichenLin * (0.86 + 0.42 * microVar),
          cliffMossMask * 0.84
        );

        // Subtle dark damp wave-lashed tide-line (#161d24) at ocean base (y = 0..15)
        float tideWave = (worldFracture - 0.5) * 3.8 + (microVar - 0.5) * 1.8;
        float tideY = cliffH + tideWave;
        float cliffWetMask = 1.0 - smoothstep(4.0, 15.5, tideY);
        vec3 dampTideLin = vec3(0.0085, 0.0135, 0.020);
        diffuseColor.rgb = mix(
          diffuseColor.rgb,
          dampTideLin + diffuseColor.rgb * 0.24,
          cliffWetMask * 0.86
        );

        // Thin frothy white sea-salt & breaking spray rim clinging irregularly right at the waterline
        float sprayLine = (1.0 - smoothstep(0.5, 3.0, tideY)) * smoothstep(-2.5, 0.4, tideY);
        float sprayBreak = smoothstep(0.28, 0.74, microVar * 0.7 + worldFracture * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.64, 0.70, 0.74), sprayLine * sprayBreak * 0.50);
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        // Damp tide-line gleams naturally in golden-hour sunlight; upper moss terraces stay matte
        roughnessFactor = mix(roughnessFactor, 0.24, cliffWetMask * 0.86);
        roughnessFactor = mix(roughnessFactor, 0.96, cliffMossMask * 0.68);
        `
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        #include <opaque_fragment>
        // Golden-hour coastal aerial perspective haze so distant sea-stacks recede into warm mist
        vec3 cliffToFrag = vCliffWorldPos - cameraPosition;
        float cliffDist = length(cliffToFrag);
        vec3 cliffViewDir = cliffToFrag / max(cliffDist, 0.001);
        vec3 cliffViewHoriz = normalize(vec3(cliffViewDir.x, 0.0, cliffViewDir.z) + vec3(0.0001));
        vec3 cliffSunHoriz = normalize(vec3(uCliffSunDir.x, 0.0, uCliffSunDir.z));
        float cliffHorizSun = clamp(dot(cliffViewHoriz, cliffSunHoriz) * 0.5 + 0.5, 0.0, 1.0);
        float cliffSunAlign = clamp(dot(cliffViewHoriz, cliffSunHoriz), 0.0, 1.0);
        float cliffSunForward = pow(clamp(dot(cliffViewDir, uCliffSunDir), 0.0, 1.0), 4.0);

        vec3 cliffCoolMist = vec3(0.48, 0.66, 0.78);
        vec3 cliffWarmMist = vec3(0.96, 0.70, 0.44);
        vec3 cliffHazeCol = mix(
          cliffCoolMist,
          cliffWarmMist,
          pow(cliffHorizSun, 1.72) * 0.82 + pow(cliffSunAlign, 3.0) * 0.24
        );
        cliffHazeCol += vec3(0.42, 0.25, 0.11) * cliffSunForward * 0.45;

        float cliffHeightAtten = mix(1.0, 0.64, smoothstep(0.0, 240.0, vCliffWorldPos.y));
        float cliffHazeAmt = (1.0 - exp(-max(cliffDist - 110.0, 0.0) * 0.00056)) * cliffHeightAtten;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, cliffHazeCol, clamp(cliffHazeAmt * 0.82, 0.0, 0.84));
        `
      );
  };

  const spires: SpireCollider[] = [];
  const arches: ArchCollider[] = [];
  const surfInstances: SurfInstance[] = [];
  const rand = createSeededRandom(3141592);

  // --- 1. Three Giant Iconic Fly-Throughable Natural Rock Arches ---
  const archSpecs = [
    // Arch 1: Vanguard Gate on port bow along western canyon corridor
    { x: -275, z: -185, yaw: 0.36, scale: 1.04 },
    // Arch 2: Sunlit Cathedral Arch on starboard flank angled toward golden sun
    { x: 315, z: -330, yaw: -0.52, scale: 1.12 },
    // Arch 3: Leviathan Span straddling the far northern sea-channel straight ahead
    { x: 35, z: -835, yaw: 0.12, scale: 1.18 },
  ];

  const archGeo = createNaturalArchGeometry();
  const archMesh = new THREE.InstancedMesh(archGeo, cliffMat, archSpecs.length);
  const dummy = new THREE.Object3D();
  const rockColor = new THREE.Color();

  for (let i = 0; i < archSpecs.length; i++) {
    const a = archSpecs[i];
    dummy.position.set(a.x, 0, a.z);
    dummy.rotation.set(0, a.yaw, 0);
    dummy.scale.set(a.scale, a.scale, a.scale);
    dummy.updateMatrix();
    archMesh.setMatrixAt(i, dummy.matrix);

    rockColor.setHex(i === 1 ? 0xf6eadc : 0xe9e1d8);
    archMesh.setColorAt(i, rockColor);

    const cosY = Math.cos(a.yaw);
    const sinY = Math.sin(a.yaw);

    // Register both supporting pillar legs as collision cylinders + surf rings
    const pillarOffset = 84 * a.scale;
    const pillarRadius = 29 * a.scale;
    const pillarHeight = 118 * a.scale;
    for (const side of [-1, 1]) {
      const lx = side * pillarOffset;
      const wx = a.x + lx * cosY;
      const wz = a.z - lx * sinY;
      spires.push({
        x: wx,
        z: wz,
        radius: pillarRadius,
        height: pillarHeight,
        topTaper: 0.78,
      });
      surfInstances.push({
        x: wx,
        z: wz,
        radius: pillarRadius * 1.18,
        phase: rand() * Math.PI * 2,
      });
    }

    // Register overhead bridge span collider (leaves the entire archway below open!)
    arches.push({
      x: a.x,
      z: a.z,
      cosYaw: cosY,
      sinYaw: sinY,
      halfSpan: 72 * a.scale,
      thicknessZ: 24 * a.scale,
      bridgeBottomY: 96 * a.scale,
      bridgeTopY: 138 * a.scale,
    });
  }
  archMesh.instanceMatrix.needsUpdate = true;
  if (archMesh.instanceColor) archMesh.instanceColor.needsUpdate = true;
  terrainGroup.add(archMesh);

  // --- 2. ~48 Towering Sculpted Spires, Flat-Topped Mesas, and Coastal Pillars ---
  interface RockPlacement {
    kind: RockArchetype;
    x: number;
    z: number;
    radius: number;
    height: number;
    yaw: number;
    tint: number;
  }

  const placements: RockPlacement[] = [];
  const rockTints = [
    0xf4ebe0, // warm sunlit coastal sandstone-basalt
    0xe8dfd4, // weathered golden-slate cliff
    0xdadfe4, // cool volcanic sea-basalt
    0xe6e2dc, // weathered coastal granite-slate
    0xf0e3d2, // warm sunlit cliff face
  ];

  // Helper to verify a candidate rock never obstructs spawn corridor, mothership lagoon, or arch lanes
  const isClearPlacement = (x: number, z: number, radius: number): boolean => {
    // Keep main spawn corridor (0, 110, 140) -> (0, 120, -400) wide open and inviting
    if (z < 270 && z > -535 && Math.abs(x) < 158 + radius) {
      return false;
    }
    // Keep immediate spawn bubble around (0, 140) clear
    if (Math.hypot(x, z - 140) < 185 + radius) {
      return false;
    }
    // Keep central lagoon beneath hovering mothership around (0, -460) open
    if (Math.hypot(x, z + 460) < 175 + radius) {
      return false;
    }
    // Keep clear of all 3 Natural Rock Arch fly-through corridors (165u deep along arch axis)
    for (let i = 0; i < archSpecs.length; i++) {
      const arch = archSpecs[i];
      const dx = x - arch.x;
      const dz = z - arch.z;
      const cosY = Math.cos(arch.yaw);
      const sinY = Math.sin(arch.yaw);
      const localX = dx * cosY - dz * sinY;
      const localZ = dx * sinY + dz * cosY;
      if (Math.abs(localX) < 135 * arch.scale + radius && Math.abs(localZ) < 165 * arch.scale + radius) {
        return false;
      }
    }
    // Maintain navigable canyon clearance between neighboring rock formations
    for (let i = 0; i < placements.length; i++) {
      const other = placements[i];
      const minGap = radius + other.radius + 54;
      if (Math.hypot(x - other.x, z - other.z) < minGap) {
        return false;
      }
    }
    return true;
  };

  // Hand-directed hero canyon gateway walls & sweeping canyon sightlines (16 hero formations)
  const heroFormations: Array<{ kind: RockArchetype; x: number; z: number; radius: number; height: number }> = [
    // Western canyon gateway wall flanking the spawn corridor
    { kind: 'spire', x: -235, z: 75, radius: 46, height: 185 },
    { kind: 'mesa', x: -270, z: -380, radius: 64, height: 155 },
    { kind: 'pillar', x: -425, z: -55, radius: 36, height: 215 },
    { kind: 'spire', x: -490, z: -265, radius: 52, height: 235 },
    { kind: 'mesa', x: -345, z: -610, radius: 68, height: 170 },
    // Eastern canyon gateway wall flanking the spawn corridor
    { kind: 'mesa', x: 245, z: 65, radius: 58, height: 150 },
    { kind: 'spire', x: 240, z: -120, radius: 42, height: 195 },
    { kind: 'pillar', x: 445, z: -135, radius: 38, height: 225 },
    { kind: 'spire', x: 385, z: -555, radius: 54, height: 240 },
    { kind: 'mesa', x: 565, z: -370, radius: 70, height: 165 },
    // Northern & southern dramatic coastal approach monoliths
    { kind: 'spire', x: -205, z: -775, radius: 48, height: 220 },
    { kind: 'pillar', x: 270, z: -785, radius: 44, height: 245 },
    { kind: 'mesa', x: -165, z: 360, radius: 62, height: 145 },
    { kind: 'spire', x: 210, z: 335, radius: 48, height: 190 },
    // Outer dramatic coastal cathedrals framing distant horizon
    { kind: 'spire', x: -720, z: -520, radius: 64, height: 255 },
    { kind: 'spire', x: 740, z: -610, radius: 66, height: 260 },
  ];

  for (let i = 0; i < heroFormations.length; i++) {
    const h = heroFormations[i];
    if (isClearPlacement(h.x, h.z, h.radius)) {
      placements.push({
        kind: h.kind,
        x: h.x,
        z: h.z,
        radius: h.radius,
        height: h.height,
        yaw: rand() * Math.PI * 2,
        tint: rockTints[i % rockTints.length],
      });
    }
  }

  // Deterministically fill remaining ~32 spires/mesas/pillars into sweeping coastal arcs (total = 48)
  const targetCount = 48;
  const kinds: RockArchetype[] = ['spire', 'mesa', 'pillar'];
  let attempts = 0;

  while (placements.length < targetCount && attempts < 800) {
    attempts++;
    // Arrange along sweeping eastern/western archipelago arcs & outer canyon ring (radius 240..1480)
    const arcPick = rand();
    let angle: number;
    let dist: number;
    if (arcPick < 0.35) {
      // Sweeping western volcanic chain
      angle = Math.PI * (0.62 + rand() * 0.78);
      dist = 320 + Math.pow(rand(), 0.85) * 1120;
    } else if (arcPick < 0.7) {
      // Sweeping eastern reef chain
      angle = -Math.PI * (0.38 - rand() * 0.78);
      dist = 320 + Math.pow(rand(), 0.85) * 1120;
    } else {
      // Outer horizon monolith ring
      angle = rand() * Math.PI * 2;
      dist = 780 + rand() * 720;
    }

    const x = Math.cos(angle) * dist;
    const z = Math.sin(angle) * dist - 220;
    const kind = kinds[Math.floor(rand() * kinds.length)];

    const radius =
      kind === 'mesa'
        ? 40 + rand() * 32
        : kind === 'spire'
          ? 26 + rand() * 36
          : 22 + rand() * 24;

    // Taller dramatic monoliths further out, exhilarating mid-height spires closer in
    const distBoost = THREE.MathUtils.clamp((dist - 300) / 1100, 0, 1);
    const height =
      kind === 'mesa'
        ? 75 + rand() * 95 + distBoost * 35
        : 95 + rand() * 125 + distBoost * 40;

    if (!isClearPlacement(x, z, radius)) {
      continue;
    }

    placements.push({
      kind,
      x,
      z,
      radius,
      height: Math.min(260, height),
      yaw: rand() * Math.PI * 2,
      tint: rockTints[Math.floor(rand() * rockTints.length)],
    });
  }

  // Group placements by archetype -> only 3 InstancedMesh draw calls for all 48 formations!
  const buckets: Record<RockArchetype, RockPlacement[]> = {
    spire: [],
    mesa: [],
    pillar: [],
  };
  for (let i = 0; i < placements.length; i++) {
    buckets[placements[i].kind].push(placements[i]);
  }

  const archetypeSeeds: Record<RockArchetype, number> = {
    spire: 1091,
    mesa: 2083,
    pillar: 3067,
  };
  const archetypeTaper: Record<RockArchetype, number> = {
    spire: 0.45,
    mesa: 0.88,
    pillar: 0.56,
  };

  for (const kind of kinds) {
    const list = buckets[kind];
    if (list.length === 0) continue;

    const geo = createRockFormationGeometry(kind, archetypeSeeds[kind]);
    const mesh = new THREE.InstancedMesh(geo, cliffMat, list.length);

    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      dummy.position.set(p.x, 0, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.radius, p.height, p.radius);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      rockColor.setHex(p.tint).multiplyScalar(0.92 + rand() * 0.16);
      mesh.setColorAt(i, rockColor);

      spires.push({
        x: p.x,
        z: p.z,
        radius: p.radius * (kind === 'pillar' ? 1.06 : 1.02),
        height: p.height,
        topTaper: archetypeTaper[kind],
      });
      surfInstances.push({
        x: p.x,
        z: p.z,
        radius: p.radius * 1.16,
        phase: rand() * Math.PI * 2,
      });
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    terrainGroup.add(mesh);
  }

  // --- 3. Animated Coastal Surf & Shallow Turquoise Shoal Rings (1 draw call) ---
  const surf = createCoastalSurfRings(surfInstances, sunDirection);
  terrainGroup.add(surf.mesh);

  return {
    terrainGroup,
    spires,
    arches,
    surfMaterial: surf.material,
  };
}

/**
 * Creates ~44 soft sunlit translucent layered cloud banks (132 billboarded puffs in 1 draw call)
 * drifting slowly at altitude `y = 320..520` around the atmospheric mothership airspace,
 * with smooth near-camera volumetric dissolve when the player loops straight through them.
 */
function createCloudBanks(sunDirection: THREE.Vector3): {
  mesh: THREE.InstancedMesh;
  material: THREE.ShaderMaterial;
} {
  const rand = createSeededRandom(884219);
  const totalPuffs = CLOUD_BANK_COUNT * CLOUD_PUFFS_PER_BANK;
  const cloudTex = createCloudPuffTexture();

  const geo = new THREE.PlaneGeometry(1, 1);

  const centers = new Float32Array(totalPuffs * 3);
  const scales = new Float32Array(totalPuffs * 2);
  const meta = new Float32Array(totalPuffs * 3); // rotation, opacity, driftSpeed

  let idx = 0;
  for (let b = 0; b < CLOUD_BANK_COUNT; b++) {
    // Cluster ~30% of banks near the hovering mothership airspace (y = 330..470), rest across the sky
    const nearCruiser = b < 14;
    const angle = rand() * Math.PI * 2;
    const radius = nearCruiser ? 110 + rand() * 520 : 420 + rand() * 1450;
    const bx = Math.cos(angle) * radius;
    const bz = (nearCruiser ? -420 : -220) + Math.sin(angle) * radius;
    const by = 325 + rand() * 190; // 325..515

    const bankWidth = 115 + rand() * 145;
    const bankHeight = 46 + rand() * 58;
    const drift = 2.8 + rand() * 3.6;

    for (let p = 0; p < CLOUD_PUFFS_PER_BANK; p++) {
      const offX = (p - 1) * bankWidth * (0.28 + rand() * 0.14);
      const offY = (rand() - 0.35) * bankHeight * 0.42;
      const offZ = (rand() - 0.5) * bankWidth * 0.35;

      centers[idx * 3] = bx + offX;
      centers[idx * 3 + 1] = by + offY;
      centers[idx * 3 + 2] = bz + offZ;

      const puffScale = p === 1 ? 1.12 : 0.78 + rand() * 0.28;
      scales[idx * 2] = bankWidth * puffScale;
      scales[idx * 2 + 1] = bankHeight * puffScale;

      meta[idx * 3] = (rand() - 0.5) * 0.35; // gentle billboard tilt
      meta[idx * 3 + 1] = 0.48 + rand() * 0.24; // layered translucency
      meta[idx * 3 + 2] = drift;
      idx++;
    }
  }

  geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(centers, 3));
  geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 2));
  geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(meta, 3));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uMap: { value: cloudTex },
      uTime: { value: 0 },
      uSunDir: { value: sunDirection.clone() },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aCenter;
      attribute vec2 aScale;
      attribute vec3 aMeta;

      uniform float uTime;
      uniform vec3 uSunDir;

      varying vec2 vUv;
      varying float vOpacity;
      varying float vSunForward;
      varying float vCamDist;

      void main() {
        vUv = uv;

        // Gentle coastal wind drift wrapped seamlessly over a 3800u sky span
        vec3 center = aCenter;
        float driftX = mod(center.x + uTime * aMeta.z + 1900.0, 3800.0) - 1900.0;
        center.x = driftX;

        // View-aligned billboard expansion so volumetric puffs stay soft from every dive angle
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

        float rot = aMeta.x;
        float cr = cos(rot);
        float sr = sin(rot);
        vec2 rotated = vec2(
          position.x * cr - position.y * sr,
          position.x * sr + position.y * cr
        );

        vec3 worldPos = center + camRight * (rotated.x * aScale.x) + camUp * (rotated.y * aScale.y);
        vec3 toCloud = worldPos - cameraPosition;
        vCamDist = length(toCloud);
        vec3 viewDir = toCloud / max(vCamDist, 0.001);

        vSunForward = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 3.2);
        vOpacity = aMeta.y;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vOpacity;
      varying float vSunForward;
      varying float vCamDist;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.015) discard;

        // Sunlit warm cream-white crown shading into soft cool coastal blue-slate underside
        float topGrad = smoothstep(0.15, 0.88, vUv.y);
        vec3 baseShadow = vec3(0.60, 0.72, 0.85);
        vec3 sunlitCrown = vec3(1.00, 0.96, 0.90);
        vec3 col = mix(baseShadow, sunlitCrown, topGrad);

        // Warm golden-apricot silver lining when backlit by the low coastal sun
        vec3 silverLining = vec3(1.0, 0.80, 0.56) * vSunForward * (0.45 + 0.55 * (1.0 - tex.a * 0.5));
        col += silverLining * 0.58;

        // Soft volumetric dissolve when flying directly through a cloud bank + horizon fade
        float nearFade = smoothstep(22.0, 108.0, vCamDist);
        float farFade = 1.0 - smoothstep(1900.0, 4200.0, vCamDist);
        float alpha = tex.a * vOpacity * nearFade * farFade;
        if (alpha < 0.008) discard;

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, material, totalPuffs);
  const identity = new THREE.Matrix4();
  for (let i = 0; i < totalPuffs; i++) {
    mesh.setMatrixAt(i, identity);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;

  return { mesh, material };
}

interface WaterSpraySystem {
  points: THREE.Points;
  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number
  ): void;
}

/**
 * Creates a dynamic ocean-skim water-spray wake system:
 * when `playerPos.y < 42`, spawns billowing twin wingtip & fuselage roostertail mist puffs
 * right along the ocean surface (`y = 1.5..8`) directly beneath the Valkyrie.
 */
function createWaterSpraySystem(): WaterSpraySystem {
  const positions = new Float32Array(SPRAY_POOL_SIZE * 3);
  const velocities = new Float32Array(SPRAY_POOL_SIZE * 3);
  const ages = new Float32Array(SPRAY_POOL_SIZE);
  const lifetimes = new Float32Array(SPRAY_POOL_SIZE);
  const baseSizes = new Float32Array(SPRAY_POOL_SIZE);

  const sizes = new Float32Array(SPRAY_POOL_SIZE);
  const alphas = new Float32Array(SPRAY_POOL_SIZE);
  const seeds = new Float32Array(SPRAY_POOL_SIZE);

  const rand = createSeededRandom(654321);
  for (let i = 0; i < SPRAY_POOL_SIZE; i++) {
    ages[i] = 999;
    lifetimes[i] = 1;
    positions[i * 3 + 1] = -200;
    seeds[i] = rand() * 6.2831;
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const sizeAttr = new THREE.BufferAttribute(sizes, 1);
  sizeAttr.setUsage(THREE.DynamicDrawUsage);
  const alphaAttr = new THREE.BufferAttribute(alphas, 1);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('aSize', sizeAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uPixelRatio: { value: dpr },
    },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      attribute float aSeed;
      uniform float uPixelRatio;

      varying float vAlpha;
      varying float vSeed;

      void main() {
        vAlpha = aAlpha;
        vSeed = aSeed;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        float dist = max(-mvPos.z, 2.0);
        gl_PointSize = clamp((aSize * 290.0 / dist) * uPixelRatio, 0.0, 140.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying float vSeed;

      void main() {
        if (vAlpha <= 0.005) discard;
        vec2 c = gl_PointCoord - vec2(0.5);
        float r = length(c);
        if (r > 0.5) discard;

        float angle = atan(c.y, c.x);
        // Billowing turbulent mist edges
        float puffNoise = 0.88 + 0.12 * sin(angle * 5.0 + vSeed) * cos(angle * 3.0 - vSeed * 1.4);
        float radial = smoothstep(0.5 * puffNoise, 0.06, r);
        float softCore = radial * radial;

        // Crisp sunlit sea-spray white with faint turquoise shadow along bottom of puff
        vec3 sprayCol = mix(vec3(0.76, 0.92, 0.96), vec3(0.99, 0.99, 1.0), smoothstep(0.32, -0.25, c.y));
        float alpha = softCore * vAlpha * 0.72;
        if (alpha <= 0.005) discard;
        gl_FragColor = vec4(sprayCol, alpha);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;

  let cursor = 0;
  let spawnAccum = 0;
  let wingToggle = 1;

  const spawnParticle = (
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    life: number
  ) => {
    const i = cursor;
    cursor = (cursor + 1) % SPRAY_POOL_SIZE;
    const i3 = i * 3;
    positions[i3] = px;
    positions[i3 + 1] = py;
    positions[i3 + 2] = pz;
    velocities[i3] = vx;
    velocities[i3 + 1] = vy;
    velocities[i3 + 2] = vz;
    ages[i] = 0;
    lifetimes[i] = life;
    baseSizes[i] = size;
  };

  const update = (
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number
  ) => {
    const horizSpeed = Math.hypot(playerVel.x, playerVel.z);

    // Emit billowing water-spray wake right along the waves whenever skimming below y = 42
    if (playerPos.y < 42 && playerPos.y > -5 && horizSpeed > 10) {
      const skimIntensity = THREE.MathUtils.clamp((42 - playerPos.y) / 36, 0, 1);
      const speedFactor = THREE.MathUtils.clamp(horizSpeed / 90, 0.35, 1.8);
      const boostMult = 1.0 + Math.min(boostFactor, 1.2) * 0.55;
      const emitRate = (26 + skimIntensity * 72) * speedFactor * boostMult;
      spawnAccum += dt * emitRate;

      const fwdX = playerVel.x / horizSpeed;
      const fwdZ = playerVel.z / horizSpeed;
      const rightX = -fwdZ;
      const rightZ = fwdX;

      while (spawnAccum >= 1.0) {
        spawnAccum -= 1.0;
        wingToggle = -wingToggle;

        // Alternate twin wingtip roostertails + occasional central jet-wash plume
        const isCenter = rand() < 0.22;
        const wingOffset = isCenter
          ? (rand() - 0.5) * 4.0
          : wingToggle * (5.0 + rand() * 7.5 + (1 - skimIntensity) * 5.0);
        const trailOffset = 3.5 + rand() * 7.0;

        const sx = playerPos.x + rightX * wingOffset - fwdX * trailOffset;
        const sy = 1.5 + rand() * (2.5 + skimIntensity * 4.0); // 1.5..8.0 right on the wave crests
        const sz = playerPos.z + rightZ * wingOffset - fwdZ * trailOffset;

        const outSpeed = isCenter
          ? (rand() - 0.5) * 8.0
          : wingToggle * (13 + rand() * 18) * (0.65 + skimIntensity * 0.65);
        const backSpeed = -(6 + rand() * 16);
        const upSpeed = (5.5 + rand() * 11.5) * (0.55 + skimIntensity * 0.75) * boostMult;

        const vx = rightX * outSpeed + fwdX * backSpeed;
        const vz = rightZ * outSpeed + fwdZ * backSpeed;
        const size = (4.2 + rand() * 5.4) * (0.65 + skimIntensity * 0.6);
        const life = 0.52 + rand() * 0.55;

        spawnParticle(sx, sy, sz, vx, upSpeed, vz, size, life);
      }
    } else {
      spawnAccum = 0;
    }

    // Integrate active water-spray puffs (expanding + billowing outward + fading cleanly)
    const drag = Math.exp(-dt * 2.4);
    for (let i = 0; i < SPRAY_POOL_SIZE; i++) {
      const age = ages[i];
      const life = lifetimes[i];
      if (age >= life) {
        alphas[i] = 0;
        sizes[i] = 0;
        continue;
      }

      const nextAge = age + dt;
      ages[i] = nextAge;
      const t = nextAge / life;
      if (t >= 1.0) {
        alphas[i] = 0;
        sizes[i] = 0;
        continue;
      }

      const i3 = i * 3;
      velocities[i3] *= drag;
      velocities[i3 + 1] = velocities[i3 + 1] * drag - dt * 11.5;
      velocities[i3 + 2] *= drag;

      positions[i3] += velocities[i3] * dt;
      positions[i3 + 1] = Math.max(0.9, positions[i3 + 1] + velocities[i3 + 1] * dt);
      positions[i3 + 2] += velocities[i3 + 2] * dt;

      // Billow larger as spray disperses into sunlit sea mist
      sizes[i] = baseSizes[i] * (0.65 + t * 2.1);
      const fadeIn = Math.min(t * 7.0, 1.0);
      const fadeOut = (1.0 - t) * (1.0 - t);
      alphas[i] = fadeIn * fadeOut;
    }

    posAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  };

  return { points, update };
}

/** Creates 280 crisp atmospheric wind-streak lines around the player that stretch with speed & boost. */
function createWindStreakSystem(): {
  lines: THREE.LineSegments;
  seeds: Float32Array;
  brights: Float32Array;
  posAttr: THREE.BufferAttribute;
  colAttr: THREE.BufferAttribute;
} {
  const rand = createSeededRandom(994127);
  const seeds = new Float32Array(WIND_COUNT * 3);
  const brights = new Float32Array(WIND_COUNT);

  const positions = new Float32Array(WIND_COUNT * 2 * 3);
  const colors = new Float32Array(WIND_COUNT * 2 * 3);

  for (let i = 0; i < WIND_COUNT; i++) {
    seeds[i * 3] = (rand() - 0.5) * WIND_BOX_XZ;
    seeds[i * 3 + 1] = (rand() - 0.5) * WIND_BOX_Y;
    seeds[i * 3 + 2] = (rand() - 0.5) * WIND_BOX_XZ;
    brights[i] = 0.48 + rand() * 0.52;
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
    opacity: 0.64,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;

  return { lines, seeds, brights, posAttr, colAttr };
}

function wrapCoord(value: number, center: number, boxSize: number, halfBox: number): number {
  const rel = value - center;
  const wrapped = ((((rel + halfBox) % boxSize) + boxSize) % boxSize) - halfBox;
  return center + wrapped;
}

export function createPlanetaryArena(): PlanetaryArena {
  const group = new THREE.Group();
  group.name = 'PlanetaryArena';

  const sunDirection = new THREE.Vector3(0.55, 0.34, -0.76).normalize();

  // --- Golden-Hour Coastal Lighting (inside arena.group so toggling group.visible switches lighting cleanly) ---
  const sunLight = new THREE.DirectionalLight(0xfff0d4, 3.4);
  sunLight.position.copy(sunDirection).multiplyScalar(65);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.left = -14;
  sunLight.shadow.camera.right = 14;
  sunLight.shadow.camera.top = 14;
  sunLight.shadow.camera.bottom = -14;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 240;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.025;
  group.add(sunLight);
  group.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x7cc8ff, 0x164a5e, 1.15);
  group.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0xffcc88, 0.72);
  rimLight.position.set(-0.62, 0.28, 0.73).normalize().multiplyScalar(1100);
  group.add(rimLight);

  // --- Golden-Hour Sky Dome + Solar Flare Rig (anchored to playerPos for infinite horizon) ---
  const skyAnchor = new THREE.Group();
  const skyDome = createCoastalSkyDome(sunDirection);
  const skyMat = skyDome.material as THREE.ShaderMaterial;
  skyAnchor.add(skyDome);

  const { sunGroup, haloSprite, flareSprite } = createSunRig(sunDirection);
  skyAnchor.add(sunGroup);
  group.add(skyAnchor);

  // --- Vast Sparkling Sunlit Ocean Surface (y = 0) ---
  const ocean = createOceanSurface(sunDirection);
  group.add(ocean.mesh);

  // --- Dramatic Basalt & Sandstone Canyon Spires, Mesas, Natural Arches & Surf Rings ---
  const { terrainGroup, spires, arches, surfMaterial } = createArchipelagoTerrain(sunDirection);
  group.add(terrainGroup);

  // --- Volumetric-Feel Low Cloud Banks (y = 320..520) ---
  const clouds = createCloudBanks(sunDirection);
  group.add(clouds.mesh);

  // --- Dynamic Ocean-Skim Water Spray Wake + Atmospheric Wind Streaks ---
  const waterSpray = createWaterSpraySystem();
  group.add(waterSpray.points);

  const windStreaks = createWindStreakSystem();
  group.add(windStreaks.lines);

  const getFloorHeight = (_x: number, _z: number): number => 0;

  /**
   * Computes a smooth radial/crest pushout vector whenever a ship grazes any canyon spire,
   * sea-stack, arch pillar, or overhead natural rock arch bridge — while keeping open
   * archways completely fly-throughable.
   */
  const getCanyonPushout = (
    pos: THREE.Vector3,
    margin: number,
    outPush: THREE.Vector3
  ): boolean => {
    outPush.set(0, 0, 0);
    let hit = false;

    // 1. Check all sculpted sea-stacks, mesas, pillars, and arch support legs
    for (let i = 0; i < spires.length; i++) {
      const s = spires[i];
      if (pos.y > s.height + margin * 0.6) continue;

      const dx = pos.x - s.x;
      const dz = pos.z - s.z;
      const maxR = s.radius * 1.08 + margin;
      if (Math.abs(dx) > maxR || Math.abs(dz) > maxR) continue;

      const heightFrac = THREE.MathUtils.clamp(pos.y / Math.max(s.height, 1), 0, 1);
      const effectiveRadius = s.radius * THREE.MathUtils.lerp(1.06, s.topTaper, heightFrac);
      const clearance = effectiveRadius + margin;
      const distSq = dx * dx + dz * dz;

      if (distSq < clearance * clearance) {
        hit = true;
        const dist = Math.sqrt(distSq);
        // If skimming right over a spire/mesa summit, smoothly loft upward instead of slamming sideways
        if (pos.y > s.height - 10 && dist < effectiveRadius * 0.9) {
          outPush.y += s.height + margin * 0.6 - pos.y;
        } else if (dist > 0.001) {
          const pushMag = clearance - dist;
          outPush.x += (dx / dist) * pushMag;
          outPush.z += (dz / dist) * pushMag;
        } else {
          outPush.x += clearance;
        }
      }
    }

    // 2. Check the 3 Natural Rock Arch overhead bridge spans (open beneath bridgeBottomY!)
    for (let i = 0; i < arches.length; i++) {
      const a = arches[i];
      if (pos.y < a.bridgeBottomY - margin || pos.y > a.bridgeTopY + margin) {
        continue;
      }

      const dx = pos.x - a.x;
      const dz = pos.z - a.z;
      const localX = dx * a.cosYaw - dz * a.sinYaw;
      const localZ = dx * a.sinYaw + dz * a.cosYaw;

      if (Math.abs(localX) < a.halfSpan && Math.abs(localZ) < a.thicknessZ + margin) {
        hit = true;
        const midY = (a.bridgeBottomY + a.bridgeTopY) * 0.5;
        const penY =
          pos.y < midY
            ? pos.y - (a.bridgeBottomY - margin)
            : a.bridgeTopY + margin - pos.y;
        const penZ = a.thicknessZ + margin - Math.abs(localZ);

        if (penY <= penZ) {
          outPush.y += pos.y < midY ? -penY : penY;
        } else {
          const signZ = localZ >= 0 ? 1 : -1;
          // Transform local Z push back to world XZ
          outPush.x += a.sinYaw * signZ * penZ;
          outPush.z += a.cosYaw * signZ * penZ;
        }
      }
    }

    return hit;
  };

  // Pre-allocated vector to ensure zero per-frame garbage collection in update()
  const velDir = new THREE.Vector3(0, 0, -1);

  const update = (
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number,
    time: number
  ): void => {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const boost = THREE.MathUtils.clamp(boostFactor, 0, 1.5);

    // Keep infinite golden-hour sky dome and solar rig anchored on playerPos
    skyAnchor.position.copy(playerPos);
    skyMat.uniforms.uTime.value = time;

    // Gentle living shimmer on solar corona & anamorphic lens flare
    const flarePulse = 1.0 + Math.sin(time * 1.9) * 0.04;
    haloSprite.scale.set(2500 * flarePulse, 2500 * flarePulse, 1);
    flareSprite.scale.set(4800 * (1.0 + Math.sin(time * 1.2) * 0.05), 320, 1);

    // Keep ocean surface centered under the player horizontally while waves stay world-locked
    ocean.mesh.position.set(playerPos.x, 0, playerPos.z);
    ocean.material.uniforms.uTime.value = time;

    // Animate breaking coastal surf rings & drifting high sunlit cloud banks
    surfMaterial.uniforms.uTime.value = time;
    clouds.material.uniforms.uTime.value = time;

    // Update ocean-skim water spray roostertail wake beneath the Valkyrie
    waterSpray.update(safeDt, playerPos, playerVel, boost);

    // Update 280 crisp atmospheric wind-streak lines around playerPos (clamped above sea level)
    const speed = playerVel.length();
    if (speed > 0.5) {
      velDir.copy(playerVel).multiplyScalar(1 / speed);
    } else {
      velDir.set(0, 0, -1);
    }

    const streakLength = THREE.MathUtils.clamp(
      0.65 + speed * 0.05 + boost * 13.0,
      0.65,
      27.0
    );
    const tailX = -velDir.x * streakLength;
    const tailY = -velDir.y * streakLength;
    const tailZ = -velDir.z * streakLength;

    // Keep vertical streak box above ocean surface so wind lines never appear underwater
    const boxCenterY = Math.max(WIND_HALF_Y + 3.0, playerPos.y);
    const lowSkimBoost = playerPos.y < 45 ? 1.0 + (45 - Math.max(playerPos.y, 0)) / 90 : 1.0;

    const headR = THREE.MathUtils.lerp(0.76, 1.0, Math.min(boost, 1));
    const headG = THREE.MathUtils.lerp(0.90, 0.96, Math.min(boost, 1));
    const headB = THREE.MathUtils.lerp(0.98, 0.88, Math.min(boost, 1));

    const posArr = windStreaks.posAttr.array as Float32Array;
    const colArr = windStreaks.colAttr.array as Float32Array;
    const { seeds, brights } = windStreaks;

    for (let i = 0; i < WIND_COUNT; i++) {
      const si = i * 3;
      const hx = wrapCoord(seeds[si], playerPos.x, WIND_BOX_XZ, WIND_HALF_XZ);
      const hy = wrapCoord(seeds[si + 1], boxCenterY, WIND_BOX_Y, WIND_HALF_Y);
      const hz = wrapCoord(seeds[si + 2], playerPos.z, WIND_BOX_XZ, WIND_HALF_XZ);

      const vi = i * 6;
      posArr[vi] = hx;
      posArr[vi + 1] = hy;
      posArr[vi + 2] = hz;
      posArr[vi + 3] = hx + tailX;
      posArr[vi + 4] = Math.max(1.2, hy + tailY);
      posArr[vi + 5] = hz + tailZ;

      const dx = hx - playerPos.x;
      const dy = hy - boxCenterY;
      const dz = hz - playerPos.z;
      const edgeDist = Math.max(
        Math.abs(dx) / WIND_HALF_XZ,
        Math.abs(dy) / WIND_HALF_Y,
        Math.abs(dz) / WIND_HALF_XZ
      );
      const fade = THREE.MathUtils.clamp((1.0 - edgeDist) * 3.2, 0, 1) * brights[i];
      const speedVis = THREE.MathUtils.clamp((speed - 14) / 75, 0.2, 1.15);
      const intensity = fade * speedVis * (0.58 + Math.min(boost, 1.2) * 0.45) * lowSkimBoost;

      colArr[vi] = headR * intensity;
      colArr[vi + 1] = headG * intensity;
      colArr[vi + 2] = headB * intensity;

      colArr[vi + 3] = 0.03 * intensity;
      colArr[vi + 4] = 0.08 * intensity;
      colArr[vi + 5] = 0.12 * intensity;
    }

    windStreaks.posAttr.needsUpdate = true;
    windStreaks.colAttr.needsUpdate = true;
  };

  return {
    group,
    sunDirection,
    sunLight,
    getFloorHeight,
    getCanyonPushout,
    update,
  };
}
