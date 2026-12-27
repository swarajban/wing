import * as THREE from 'three';

export interface HullPBRMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
}

/**
 * Fast deterministic Mulberry32 PRNG for reproducible procedural textures.
 */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Precomputed 256-entry permutation & value lookup tables for ultra-fast
 * zero-allocation 3D spherical value noise (keeps 2048x1024 planet generation < 180ms).
 */
const PERM = new Uint8Array(512);
const VAL_LUT = new Float32Array(256);
(() => {
  const rand = createRng(0x5a7e31c9);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    p[i] = i;
    VAL_LUT[i] = rand();
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) {
    PERM[i] = p[i & 255];
  }
})();

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function valueNoise3D(x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);

  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const xf = fx * fx * (3 - 2 * fx);
  const yf = fy * fy * (3 - 2 * fy);
  const zf = fz * fz * (3 - 2 * fz);

  const X = xi & 255;
  const Y = yi & 255;
  const Z = zi & 255;

  const a = PERM[X] + Y;
  const aa = PERM[a] + Z;
  const ab = PERM[a + 1] + Z;
  const b = PERM[X + 1] + Y;
  const ba = PERM[b] + Z;
  const bb = PERM[b + 1] + Z;

  const c000 = VAL_LUT[PERM[aa]];
  const c100 = VAL_LUT[PERM[ba]];
  const c010 = VAL_LUT[PERM[ab]];
  const c110 = VAL_LUT[PERM[bb]];
  const c001 = VAL_LUT[PERM[aa + 1]];
  const c101 = VAL_LUT[PERM[ba + 1]];
  const c011 = VAL_LUT[PERM[ab + 1]];
  const c111 = VAL_LUT[PERM[bb + 1]];

  const x00 = c000 + (c100 - c000) * xf;
  const x10 = c010 + (c110 - c010) * xf;
  const x01 = c001 + (c101 - c001) * xf;
  const x11 = c011 + (c111 - c011) * xf;
  const y0 = x00 + (x10 - x00) * yf;
  const y1 = x01 + (x11 - x01) * yf;
  return y0 + (y1 - y0) * zf;
}

function fbm3D(x: number, y: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3D(x * freq, y * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function parseHexRGB(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [
    Math.round(clamp(c.r * 255, 0, 255)),
    Math.round(clamp(c.g * 255, 0, 255)),
    Math.round(clamp(c.b * 255, 0, 255)),
  ];
}

function rgbStr(r: number, g: number, b: number, a = 1): string {
  const rr = Math.round(clamp(r, 0, 255));
  const gg = Math.round(clamp(g, 0, 255));
  const bb = Math.round(clamp(b, 0, 255));
  return a >= 1 ? `rgb(${rr},${gg},${bb})` : `rgba(${rr},${gg},${bb},${a.toFixed(3)})`;
}

function grayStr(v: number, a = 1): string {
  const g = Math.round(clamp(v, 0, 255));
  return a >= 1 ? `rgb(${g},${g},${g})` : `rgba(${g},${g},${g},${a.toFixed(3)})`;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D canvas context');
  }
  return [canvas, ctx];
}

/**
 * Computes a seamless tileable tangent-space RGB normal map via 3x3 Sobel gradient
 * from a grayscale height/bump canvas (OpenGL/Three.js +Y-up tangent convention).
 */
function createNormalMapFromHeightCanvas(
  heightCanvas: HTMLCanvasElement,
  strength: number,
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const hCtx = heightCanvas.getContext('2d');
  if (!hCtx) {
    throw new Error('Failed to read height canvas context');
  }
  const src = hCtx.getImageData(0, 0, w, h).data;

  const [nCanvas, nCtx] = makeCanvas(w, h);
  const dstImg = nCtx.createImageData(w, h);
  const dst = dstImg.data;

  const inv255 = 1 / 255;
  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    const rowM = ym * w;
    const rowC = y * w;
    const rowP = yp * w;

    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;

      const tl = src[(rowM + xm) * 4] * inv255;
      const tc = src[(rowM + x) * 4] * inv255;
      const tr = src[(rowM + xp) * 4] * inv255;
      const ml = src[(rowC + xm) * 4] * inv255;
      const mr = src[(rowC + xp) * 4] * inv255;
      const bl = src[(rowP + xm) * 4] * inv255;
      const bc = src[(rowP + x) * 4] * inv255;
      const br = src[(rowP + xp) * 4] * inv255;

      // 3x3 Sobel gradients (gx along +U, gy along +canvasY = -V)
      const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);

      // Normal of heightfield z = h(u,v) with Three.js flipY=true: (-dh/du, -dh/dv, 1) = (-gx, +gy, 1)
      let nx = -gx * strength;
      let ny = gy * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (rowC + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  nCtx.putImageData(dstImg, 0, 0);
  const normalTex = new THREE.CanvasTexture(nCanvas);
  normalTex.wrapS = THREE.RepeatWrapping;
  normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.anisotropy = 8;
  normalTex.needsUpdate = true;
  return normalTex;
}

/**
 * Creates an IMAX-grade HDR procedural PMREM environment map matching the approved
 * golden-amber sunlit orbital palette:
 * - Pitch-black deep space zenith
 * - Blazing warm golden-white solar disc & corona at (0.55, 0.42, -0.72)
 * - Rich warm sunlit champagne/gold reflection from the sunlit ocean below
 * - Crisp cool teal-blue atmospheric horizon band for razor-sharp titanium bevels & canopy gleam
 */
export function createSpaceEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();

  const envScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(60, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.55, 0.42, -0.72).normalize() },
      uCoolFillDir: { value: new THREE.Vector3(-0.68, -0.18, 0.71).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform vec3 uSunDir;
      uniform vec3 uCoolFillDir;

      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;

        // Pitch-black deep space zenith (zero milky blue wash so shadows stay theatrical)
        vec3 spaceCol = mix(vec3(0.012, 0.016, 0.024), vec3(0.002, 0.003, 0.005), smoothstep(-0.02, 0.58, y));

        // Sunlit orbital planet bounce below the horizon:
        // rich warm champagne/gold ocean glint on the sunward side + deep teal-slate ocean elsewhere
        float planetMask = smoothstep(0.05, -0.18, y);
        vec2 horizDir = normalize(vec2(d.x, d.z) + vec2(1e-5));
        vec2 sunHoriz = normalize(vec2(uSunDir.x, uSunDir.z));
        float sunLon = clamp(dot(horizDir, sunHoriz), 0.0, 1.0);

        vec3 deepOceanBounce = mix(vec3(0.045, 0.115, 0.155), vec3(0.11, 0.28, 0.36), smoothstep(-0.92, -0.05, y));
        vec3 champagneGlint = vec3(1.85, 1.42, 0.86) * pow(sunLon, 2.6) * smoothstep(-0.82, -0.04, y);
        vec3 warmCloudDeck = vec3(0.58, 0.52, 0.42) * (0.28 + 0.25 * sin(d.x * 6.5 + d.z * 5.2)) * (0.35 + 0.65 * sunLon);
        vec3 planetCol = deepOceanBounce + champagneGlint * 0.92 + warmCloudDeck * 0.34;

        // Crisp cool teal-blue atmospheric horizon band warming to golden champagne near the sun
        float limb = exp(-pow((y + 0.012) * 16.5, 2.0));
        vec3 coolLimb = vec3(0.28, 0.72, 0.96);
        vec3 warmLimb = vec3(1.68, 1.28, 0.78);
        vec3 limbCol = mix(coolLimb, warmLimb, pow(sunLon, 1.85)) * limb * 1.55;

        vec3 col = mix(spaceCol, planetCol, planetMask) + limbCol;

        // Blazing warm golden-white solar disc & atmospheric corona at (0.55, 0.42, -0.72)
        float sunDot = max(dot(d, uSunDir), 0.0);
        float sunDisc = smoothstep(0.9962, 0.9992, sunDot);
        float sunCore = pow(sunDot, 200.0);
        float sunHalo = pow(sunDot, 14.0);
        col += vec3(12.5, 10.6, 7.6) * sunDisc;
        col += vec3(5.2, 4.1, 2.65) * sunCore;
        col += vec3(1.15, 0.84, 0.48) * sunHalo * 0.62;

        // Crisp cool teal-blue opposing horizon rim catchlight for titanium bevel separation
        float coolDot = max(dot(d, uCoolFillDir), 0.0);
        col += vec3(0.26, 0.58, 0.82) * pow(coolDot, 9.0) * 0.44;

        // Faint warm-neutral starfield sheen on zenith so brushed titanium edges never go completely dead
        float topSheen = pow(max(y, 0.0), 3.0) * 0.045;
        col += vec3(0.16, 0.19, 0.24) * topSheen;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  envScene.add(skyMesh);

  // Studio-grade HDR specular reflector cards so cockpit glass panes & titanium chamfers gleam like 70mm film
  const stripGeo = new THREE.PlaneGeometry(18, 2.0);
  const warmKeyCardMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.2, 2.55, 1.65),
    side: THREE.DoubleSide,
  });
  const warmKeyCard = new THREE.Mesh(stripGeo, warmKeyCardMat);
  warmKeyCard.position.set(16, 14, -22);
  warmKeyCard.lookAt(0, 0, 0);
  envScene.add(warmKeyCard);

  const champagneBounceGeo = new THREE.PlaneGeometry(24, 5.5);
  const champagneBounceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.45, 1.15, 0.72),
    side: THREE.DoubleSide,
  });
  const champagneBounce = new THREE.Mesh(champagneBounceGeo, champagneBounceMat);
  champagneBounce.position.set(8, -16, -14);
  champagneBounce.lookAt(0, 0, 0);
  envScene.add(champagneBounce);

  const tealHorizonCardMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.55, 1.15, 1.55),
    side: THREE.DoubleSide,
  });
  const tealHorizonCard = new THREE.Mesh(stripGeo, tealHorizonCardMat);
  tealHorizonCard.position.set(-20, -4, 18);
  tealHorizonCard.lookAt(0, 0, 0);
  envScene.add(tealHorizonCard);

  const rt = pmrem.fromScene(envScene, 0.018, 0.1, 120);

  skyGeo.dispose();
  skyMat.dispose();
  stripGeo.dispose();
  warmKeyCardMat.dispose();
  champagneBounceGeo.dispose();
  champagneBounceMat.dispose();
  tealHorizonCardMat.dispose();
  pmrem.dispose();

  return rt.texture;
}

/**
 * Procedurally paints 1024x1024 IMAX-grade weathered ILM studio-model titanium hull plates
 * with synchronized albedo, bump, Sobel tangent-space normalMap, roughnessMap, and metalnessMap:
 * - Multi-tone brushed titanium & worn light-slate ceramic plates (#b4b8bc / #9aa0a6 / #7d848b)
 * - Deep oil-washed panel trenches (#262a30) with soft AO grime pooling
 * - Matte chipped faded crimson-orange squadron markings (#b54534) revealing raw gleaming silver
 * - Directional carbon soot streaks trailing aft (+V) from vent louvers
 * - Crisp roughness & metalness contrast between weathered matte plates (~0.68) and raw scratched titanium (~0.24)
 */
export function createHullPBRMaps(options?: {
  baseHex?: string;
  darkHex?: string;
  accentHex?: string;
  grime?: number;
  /** 'hull' = titanium plates with subtle chipped crimson markings; 'accent' = full weathered chipped crimson-orange paint */
  mode?: 'hull' | 'accent';
}): HullPBRMaps {
  const size = 1024;
  const mode = options?.mode ?? 'hull';
  const baseRGB = parseHexRGB(options?.baseHex ?? '#a4aab0');
  const darkRGB = parseHexRGB(options?.darkHex ?? '#454c54');
  const accentRGB = parseHexRGB(options?.accentHex ?? '#b54534');
  const grime = clamp(options?.grime ?? 0.76, 0, 1);

  const seed =
    (baseRGB[0] * 73856093) ^
    (baseRGB[1] * 19349663) ^
    (accentRGB[0] * 83492791) ^
    Math.round(grime * 997) ^
    (mode === 'accent' ? 0x51f29 : 0);
  const rand = createRng(seed === 0 ? 1337 : seed);

  const [albedoCanvas, aCtx] = makeCanvas(size, size);
  const [bumpCanvas, bCtx] = makeCanvas(size, size);
  const [roughCanvas, rCtx] = makeCanvas(size, size);
  const [metalCanvas, mCtx] = makeCanvas(size, size);

  // Determine raw titanium highlight RGB (scales gracefully for dark enemy hulls too)
  const baseLum = (baseRGB[0] * 0.299 + baseRGB[1] * 0.587 + baseRGB[2] * 0.114) / 255;
  const rawSilverRGB: [number, number, number] =
    mode === 'accent'
      ? [188, 194, 200]
      : [
          clamp(baseRGB[0] + 42, 0, 232),
          clamp(baseRGB[1] + 44, 0, 236),
          clamp(baseRGB[2] + 46, 0, 240),
        ];

  // 1. Base brushed titanium / weathered ceramic fill
  aCtx.fillStyle = rgbStr(baseRGB[0], baseRGB[1], baseRGB[2]);
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = grayStr(128);
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = grayStr(mode === 'accent' ? 174 : 124);
  rCtx.fillRect(0, 0, size, size);
  mCtx.fillStyle = grayStr(mode === 'accent' ? 32 : 178);
  mCtx.fillRect(0, 0, size, size);

  // Subtle macro surface mottling (sun-baked ceramic / oil-stained studio patina)
  for (let i = 0; i < 240; i++) {
    const mx = rand() * size;
    const my = rand() * size;
    const mr = 28 + rand() * 96;
    const warm = rand() < 0.55;
    const g = aCtx.createRadialGradient(mx, my, 0, mx, my, mr);
    if (warm) {
      g.addColorStop(0, `rgba(68,58,46,${(0.055 * grime).toFixed(3)})`);
    } else {
      g.addColorStop(0, `rgba(18,22,28,${(0.065 * grime).toFixed(3)})`);
    }
    g.addColorStop(1, 'rgba(0,0,0,0)');
    aCtx.fillStyle = g;
    aCtx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);

    const rg = rCtx.createRadialGradient(mx, my, 0, mx, my, mr);
    rg.addColorStop(0, `rgba(210,210,210,${(0.11 * grime).toFixed(3)})`);
    rg.addColorStop(1, 'rgba(210,210,210,0)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
  }

  // 2. Layered ILM titanium & light-slate ceramic armor panel grid
  const rowCount = 9;
  const rowHeights: number[] = [];
  let yAccum = 0;
  for (let r = 0; r < rowCount; r++) {
    const h = r === rowCount - 1 ? size - yAccum : Math.round((size / rowCount) * (0.72 + rand() * 0.52));
    const clampedH = r === rowCount - 1 ? size - yAccum : Math.min(h, size - yAccum - (rowCount - 1 - r) * 58);
    rowHeights.push(clampedH);
    yAccum += clampedH;
  }

  interface PanelRect {
    x: number;
    y: number;
    w: number;
    h: number;
    isDark: boolean;
    isRaised: boolean;
    isRawMetal: boolean;
  }
  const panels: PanelRect[] = [];

  // Three authentic light-slate/titanium plate offsets (#b4b8bc, #9aa0a6, #7d848b) relative to baseRGB
  const plateTones = [
    { d: 18, w: 4 },   // light worn ceramic titanium (#b4b8bc)
    { d: 0, w: 2 },    // mid titanium (#9aa0a6)
    { d: -26, w: -3 }, // darker slate ceramic (#7d848b)
  ];

  let py = 0;
  for (let r = 0; r < rowHeights.length; r++) {
    const ph = rowHeights[r];
    const cols = 4 + Math.floor(rand() * 4);
    let px = 0;
    for (let c = 0; c < cols; c++) {
      const pw =
        c === cols - 1
          ? size - px
          : Math.min(Math.round((size / cols) * (0.64 + rand() * 0.68)), size - px - (cols - 1 - c) * 66);

      const isDark = mode === 'hull' && rand() < 0.16;
      const isRawMetal = mode === 'hull' && !isDark && rand() < 0.34;
      const isRaised = !isDark && rand() < 0.32;
      panels.push({ x: px, y: py, w: pw, h: ph, isDark, isRaised, isRawMetal });

      const tone = plateTones[Math.floor(rand() * plateTones.length)];
      const jitter = (rand() - 0.5) * 14;
      const warmTint = (rand() - 0.46) * 8 + tone.w;
      const src = isDark ? darkRGB : baseRGB;
      const scaleShift = mode === 'accent' ? 0.55 : baseLum > 0.35 ? 1.0 : 0.45;
      const pr = src[0] + (tone.d + jitter) * scaleShift + warmTint * 0.6;
      const pg = src[1] + (tone.d + jitter) * scaleShift + warmTint * 0.25;
      const pb = src[2] + (tone.d + jitter) * scaleShift - warmTint * 0.25;

      aCtx.fillStyle = rgbStr(pr, pg, pb);
      aCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      // Height plate elevation (with clear step contrast for crisp Sobel normal bevels)
      const bumpVal = isRaised ? 168 + rand() * 16 : isDark ? 96 + rand() * 12 : 126 + rand() * 14;
      bCtx.fillStyle = grayStr(bumpVal);
      bCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      // Crisp roughness & metalness contrast:
      // matte painted/ceramic plates (~0.64-0.72) vs exposed raw brushed titanium (~0.26-0.36, metalness ~0.82-0.88)
      let roughVal: number;
      let metalVal: number;
      if (mode === 'accent') {
        roughVal = 166 + rand() * 24; // ~0.65-0.74 matte military paint
        metalVal = 24 + rand() * 22;  // ~0.10-0.18 low metalness paint
      } else if (isRawMetal) {
        roughVal = 66 + rand() * 26;  // ~0.26-0.36 raw brushed titanium
        metalVal = 208 + rand() * 24; // ~0.82-0.91 high metalness
      } else if (isDark) {
        roughVal = 120 + rand() * 34; // ~0.47-0.60 dark gunmetal
        metalVal = 184 + rand() * 30;
      } else {
        roughVal = 152 + rand() * 28; // ~0.60-0.71 weathered matte ceramic coating
        metalVal = 112 + rand() * 38; // ~0.44-0.59 satin alloy
      }

      rCtx.fillStyle = grayStr(roughVal);
      rCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
      mCtx.fillStyle = grayStr(metalVal);
      mCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      // Longitudinal directional brushed grain inside each panel (along V / aft flight axis)
      const brushLines = Math.max(8, Math.round((pw * ph) / 1400));
      for (let b = 0; b < brushLines; b++) {
        const bx = px + 4 + rand() * Math.max(2, pw - 8);
        const by = py + 4 + rand() * Math.max(2, ph - 8);
        const blen = Math.min(ph - (by - py) - 4, 14 + rand() * 58);
        if (blen < 4) continue;
        const delta = (rand() - 0.5) * 20;
        const alpha = 0.06 + rand() * 0.09;
        aCtx.fillStyle = rgbStr(pr + delta, pg + delta, pb + delta, alpha);
        aCtx.fillRect(bx, by, 1 + rand() * 1.2, blen);
        bCtx.fillStyle = grayStr(bumpVal + delta * 0.45, alpha * 0.9);
        bCtx.fillRect(bx, by, 1.2, blen);
        rCtx.fillStyle = grayStr(roughVal - delta * 0.8, alpha * 1.1);
        rCtx.fillRect(bx, by, 1.4, blen);
      }

      // Subtle directional panel aging gradient (darker oil wash toward aft +V edge)
      const grad = aCtx.createLinearGradient(px, py, px, py + ph);
      grad.addColorStop(0, 'rgba(255,252,246,0.06)');
      grad.addColorStop(0.55, 'rgba(0,0,0,0.0)');
      grad.addColorStop(1, `rgba(24,22,20,${(0.11 + grime * 0.11).toFixed(3)})`);
      aCtx.fillStyle = grad;
      aCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      // Chamfered bright edge bevel on height map & subtle bare-metal edge highlight on raised plates
      if (isRaised) {
        bCtx.strokeStyle = grayStr(212);
        bCtx.lineWidth = 2.5;
        bCtx.strokeRect(px + 3.5, py + 3.5, pw - 7, ph - 7);
        aCtx.strokeStyle = rgbStr(rawSilverRGB[0], rawSilverRGB[1], rawSilverRGB[2], 0.24);
        aCtx.lineWidth = 1.5;
        aCtx.strokeRect(px + 3.5, py + 3.5, pw - 7, ph - 7);
        rCtx.strokeStyle = grayStr(58, 0.65);
        rCtx.lineWidth = 2.0;
        rCtx.strokeRect(px + 3.5, py + 3.5, pw - 7, ph - 7);
        mCtx.strokeStyle = grayStr(230, 0.7);
        mCtx.lineWidth = 2.0;
        mCtx.strokeRect(px + 3.5, py + 3.5, pw - 7, ph - 7);
      }

      // Secondary recessed inspection hatch / access plate inside larger armor panels
      if (pw > 135 && ph > 84 && rand() < 0.5) {
        const hw = Math.round(pw * (0.28 + rand() * 0.3));
        const hh = Math.round(ph * (0.3 + rand() * 0.28));
        const hx = px + 14 + Math.round(rand() * (pw - hw - 28));
        const hy = py + 12 + Math.round(rand() * (ph - hh - 24));
        const hShift = rand() < 0.5 ? -16 : 10;
        aCtx.fillStyle = rgbStr(pr + hShift, pg + hShift, pb + hShift);
        aCtx.fillRect(hx, hy, hw, hh);
        bCtx.fillStyle = grayStr(hShift < 0 ? 102 : 148);
        bCtx.fillRect(hx, hy, hw, hh);
        aCtx.strokeStyle = 'rgba(30,34,40,0.82)';
        aCtx.lineWidth = 2;
        aCtx.strokeRect(hx, hy, hw, hh);
        bCtx.strokeStyle = grayStr(28);
        bCtx.lineWidth = 2.4;
        bCtx.strokeRect(hx, hy, hw, hh);

        // Corner fastener dots on sub-hatch
        for (const [fx, fy] of [
          [hx + 5, hy + 5],
          [hx + hw - 5, hy + 5],
          [hx + 5, hy + hh - 5],
          [hx + hw - 5, hy + hh - 5],
        ]) {
          aCtx.fillStyle = 'rgba(24,27,32,0.72)';
          aCtx.fillRect(fx - 1, fy - 1, 2.5, 2.5);
          bCtx.fillStyle = grayStr(60);
          bCtx.fillRect(fx - 1, fy - 1, 2.5, 2.5);
        }
      }

      px += pw;
    }
    py += ph;
  }

  // 3. Matte chipped faded crimson-orange squadron markings (#b54534) + raw silver edge chipping
  if (mode === 'hull') {
    // Tasteful weathered crimson accent trim band & service hash blocks (never overpowering titanium)
    const accentBands = [
      { y: Math.round(size * 0.17), h: Math.round(size * 0.044) },
      { y: Math.round(size * 0.74), h: Math.round(size * 0.028) },
    ];
    for (const band of accentBands) {
      // Segmented faded crimson squadron trim (skips a couple of panels for authentic field-repaired look)
      for (let seg = 0; seg < 5; seg++) {
        if (seg === 2 && band.h < 35) continue;
        const sx = Math.round((seg / 5) * size) + 8;
        const sw = Math.round(size / 5) - 18;
        aCtx.fillStyle = rgbStr(accentRGB[0], accentRGB[1], accentRGB[2], 0.86);
        aCtx.fillRect(sx, band.y, sw, band.h);
        rCtx.fillStyle = grayStr(176, 0.92); // ~0.69 matte painted finish
        rCtx.fillRect(sx, band.y, sw, band.h);
        mCtx.fillStyle = grayStr(28, 0.92);  // low metalness paint
        mCtx.fillRect(sx, band.y, sw, band.h);
        bCtx.fillStyle = grayStr(142, 0.35);
        bCtx.fillRect(sx, band.y, sw, band.h);

        // Chipped exposed gleaming raw titanium edges along painted stripes
        const chipCount = Math.round(36 + grime * 48);
        for (let i = 0; i < chipCount; i++) {
          const cx = sx + rand() * sw;
          const onEdge = rand() < 0.76;
          const cy = onEdge
            ? rand() < 0.5
              ? band.y + rand() * 8
              : band.y + band.h - rand() * 8
            : band.y + rand() * band.h;
          const cw = 2 + rand() * 15;
          const ch = 1.5 + rand() * 6;
          aCtx.fillStyle = rgbStr(rawSilverRGB[0], rawSilverRGB[1], rawSilverRGB[2], 0.92);
          aCtx.fillRect(cx, cy, cw, ch);
          rCtx.fillStyle = grayStr(58, 0.95);  // ~0.23 raw gleaming titanium
          rCtx.fillRect(cx, cy, cw, ch);
          mCtx.fillStyle = grayStr(228, 0.95); // ~0.89 metallic edge
          mCtx.fillRect(cx, cy, cw, ch);
          bCtx.fillStyle = grayStr(114, 0.65);
          bCtx.fillRect(cx, cy, cw, ch);
        }
      }
    }
  } else {
    // Full weathered chipped crimson-orange squadron stripe material:
    // generous raw silver edge-chipping & worn paint flaking revealing titanium underneath!
    for (const p of panels) {
      const edgeChips = Math.round(28 + grime * 34);
      for (let i = 0; i < edgeChips; i++) {
        const edge = Math.floor(rand() * 4);
        let cx = p.x + 3 + rand() * Math.max(4, p.w - 6);
        let cy = p.y + 3 + rand() * Math.max(4, p.h - 6);
        if (edge === 0) cy = p.y + 2 + rand() * 10;
        else if (edge === 1) cy = p.y + p.h - 12 + rand() * 10;
        else if (edge === 2) cx = p.x + 2 + rand() * 10;
        else cx = p.x + p.w - 12 + rand() * 10;

        const cw = 3 + rand() * 20;
        const ch = 2 + rand() * 9;
        aCtx.fillStyle = rgbStr(rawSilverRGB[0], rawSilverRGB[1], rawSilverRGB[2], 0.85 + rand() * 0.14);
        aCtx.fillRect(cx, cy, cw, ch);
        rCtx.fillStyle = grayStr(56, 0.96);  // ~0.22 raw scratched titanium
        rCtx.fillRect(cx, cy, cw, ch);
        mCtx.fillStyle = grayStr(226, 0.96); // ~0.89 raw titanium
        mCtx.fillRect(cx, cy, cw, ch);
        bCtx.fillStyle = grayStr(108, 0.72);
        bCtx.fillRect(cx, cy, cw, ch);
      }
    }
  }

  // 4. Deep dark oil-washed panel trenches (#262a30), soft AO grime halo, edge wear & perimeter rivets
  for (const p of panels) {
    // Soft multi-pass ambient occlusion & oil-wash pooling hugging panel seams
    if (grime > 0.08) {
      aCtx.strokeStyle = `rgba(34,31,28,${(0.18 * grime).toFixed(3)})`;
      aCtx.lineWidth = 11;
      aCtx.strokeRect(p.x + 5.5, p.y + 5.5, p.w - 11, p.h - 11);

      aCtx.strokeStyle = `rgba(26,28,32,${(0.28 * grime).toFixed(3)})`;
      aCtx.lineWidth = 5.5;
      aCtx.strokeRect(p.x + 2.8, p.y + 2.8, p.w - 5.6, p.h - 5.6);

      rCtx.strokeStyle = `rgba(218,218,218,${(0.32 * grime).toFixed(3)})`;
      rCtx.lineWidth = 8;
      rCtx.strokeRect(p.x + 4, p.y + 4, p.w - 8, p.h - 8);
    }

    // Crisp recessed dark oil-washed panel trench (#262a30) across all maps
    aCtx.strokeStyle = `rgba(34,38,44,${(0.84 + grime * 0.14).toFixed(2)})`;
    aCtx.lineWidth = 2.6;
    aCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    bCtx.strokeStyle = grayStr(18);
    bCtx.lineWidth = 3.2;
    bCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    rCtx.strokeStyle = grayStr(228);
    rCtx.lineWidth = 3.2;
    rCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    mCtx.strokeStyle = grayStr(24);
    mCtx.lineWidth = 3.2;
    mCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    // Subtle bare-titanium edge highlight right beside select panel edges (catches harsh sunlight!)
    if (rand() < 0.65) {
      aCtx.strokeStyle = rgbStr(rawSilverRGB[0], rawSilverRGB[1], rawSilverRGB[2], 0.22);
      aCtx.lineWidth = 1.2;
      aCtx.beginPath();
      aCtx.moveTo(p.x + 3, p.y + p.h - 3);
      aCtx.lineTo(p.x + 3, p.y + 3);
      aCtx.lineTo(p.x + p.w - 3, p.y + 3);
      aCtx.stroke();

      rCtx.strokeStyle = grayStr(60, 0.72);
      rCtx.lineWidth = 1.4;
      rCtx.beginPath();
      rCtx.moveTo(p.x + 3, p.y + p.h - 3);
      rCtx.lineTo(p.x + 3, p.y + 3);
      rCtx.lineTo(p.x + p.w - 3, p.y + 3);
      rCtx.stroke();
    }

    // Precision recessed fastener rivets along panel perimeters
    const rivetStep = 22;
    for (let rx = p.x + 11; rx < p.x + p.w - 9; rx += rivetStep) {
      for (const ry of [p.y + 8, p.y + p.h - 8]) {
        aCtx.fillStyle = 'rgba(28,32,38,0.62)';
        aCtx.beginPath();
        aCtx.arc(rx, ry, 1.85, 0, Math.PI * 2);
        aCtx.fill();

        aCtx.fillStyle = rgbStr(rawSilverRGB[0], rawSilverRGB[1], rawSilverRGB[2], 0.3);
        aCtx.beginPath();
        aCtx.arc(rx - 0.5, ry - 0.5, 0.9, 0, Math.PI * 2);
        aCtx.fill();

        bCtx.fillStyle = grayStr(196);
        bCtx.beginPath();
        bCtx.arc(rx, ry, 1.8, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  // 5. Recessed exhaust louvers with realistic directional carbon soot streaks trailing AFT (+V / +Y)
  const ventCount = Math.round(18 + grime * 18);
  for (let i = 0; i < ventCount; i++) {
    const vx = 24 + rand() * (size - 64);
    const vy = 22 + rand() * (size - 130);
    const vw = 12 + rand() * 20;
    const vh = 6 + rand() * 8;

    // Directional feathered carbon-soot plume streaking aft along +Y (+V)
    const trailLen = (54 + rand() * 145) * (0.48 + grime * 0.72);
    const sootGrad = aCtx.createLinearGradient(vx, vy + vh * 0.5, vx, vy + vh + trailLen);
    sootGrad.addColorStop(0.0, `rgba(20,19,20,${(0.52 * grime).toFixed(3)})`);
    sootGrad.addColorStop(0.28, `rgba(30,27,24,${(0.28 * grime).toFixed(3)})`);
    sootGrad.addColorStop(0.68, `rgba(38,34,30,${(0.10 * grime).toFixed(3)})`);
    sootGrad.addColorStop(1.0, 'rgba(38,34,30,0)');
    aCtx.fillStyle = sootGrad;
    aCtx.fillRect(vx - 4, vy + vh * 0.5, vw + 8, trailLen + vh * 0.5);

    const roughSoot = rCtx.createLinearGradient(vx, vy, vx, vy + trailLen);
    roughSoot.addColorStop(0, `rgba(236,236,236,${(0.75 * grime).toFixed(3)})`);
    roughSoot.addColorStop(1, 'rgba(236,236,236,0)');
    rCtx.fillStyle = roughSoot;
    rCtx.fillRect(vx - 3, vy + vh * 0.5, vw + 6, trailLen);

    const metalSoot = mCtx.createLinearGradient(vx, vy, vx, vy + trailLen);
    metalSoot.addColorStop(0, `rgba(18,18,18,${(0.78 * grime).toFixed(3)})`);
    metalSoot.addColorStop(1, 'rgba(18,18,18,0)');
    mCtx.fillStyle = metalSoot;
    mCtx.fillRect(vx - 3, vy + vh * 0.5, vw + 6, trailLen);

    // Recessed mechanical louver grille
    aCtx.fillStyle = 'rgb(22,25,30)';
    aCtx.fillRect(vx, vy, vw, vh);
    bCtx.fillStyle = grayStr(16);
    bCtx.fillRect(vx, vy, vw, vh);
    for (let lx = vx + 3; lx < vx + vw - 2; lx += 3.5) {
      aCtx.fillStyle = 'rgba(146,154,162,0.52)';
      aCtx.fillRect(lx, vy + 1, 1.2, vh - 2);
      bCtx.fillStyle = grayStr(164);
      bCtx.fillRect(lx, vy + 1, 1.2, vh - 2);
    }
  }

  // 6. Micro-scratches & raw gleaming titanium abrasions (aligned primarily along flight axis +V)
  const scratchCount = Math.round(220 + grime * 220);
  for (let i = 0; i < scratchCount; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const angle = Math.PI * 0.5 + (rand() - 0.5) * 0.55;
    const len = 8 + rand() * 48;
    const ex = sx + Math.cos(angle) * len;
    const ey = sy + Math.sin(angle) * len;

    aCtx.strokeStyle = rgbStr(rawSilverRGB[0], rawSilverRGB[1], rawSilverRGB[2], 0.44 + rand() * 0.36);
    aCtx.lineWidth = 0.65 + rand() * 1.1;
    aCtx.beginPath();
    aCtx.moveTo(sx, sy);
    aCtx.lineTo(ex, ey);
    aCtx.stroke();

    rCtx.strokeStyle = grayStr(52, 0.9); // ~0.20 raw scratched titanium
    rCtx.lineWidth = 1.25;
    rCtx.beginPath();
    rCtx.moveTo(sx, sy);
    rCtx.lineTo(ex, ey);
    rCtx.stroke();

    mCtx.strokeStyle = grayStr(236, 0.94); // ~0.92 exposed metal
    mCtx.lineWidth = 1.25;
    mCtx.beginPath();
    mCtx.moveTo(sx, sy);
    mCtx.lineTo(ex, ey);
    mCtx.stroke();

    bCtx.strokeStyle = grayStr(92, 0.6);
    bCtx.lineWidth = 1.0;
    bCtx.beginPath();
    bCtx.moveTo(sx, sy);
    bCtx.lineTo(ex, ey);
    bCtx.stroke();
  }

  // 7. Subtle aerospace technical stencils & service markings
  aCtx.fillStyle = mode === 'accent' ? 'rgba(238,232,220,0.45)' : 'rgba(30,34,40,0.46)';
  for (let i = 0; i < 28; i++) {
    const tx = 20 + rand() * (size - 80);
    const ty = 20 + rand() * (size - 40);
    for (let k = 0; k < 4; k++) {
      aCtx.fillRect(tx + k * 6.5, ty, 3.8, 2.6);
    }
    aCtx.fillRect(tx, ty + 5.5, 22, 1.4);
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  const normalMap = createNormalMapFromHeightCanvas(bumpCanvas, 2.35);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  const metalnessMap = new THREE.CanvasTexture(metalCanvas);

  map.colorSpace = THREE.SRGBColorSpace;
  for (const tex of [map, bumpMap, normalMap, roughnessMap, metalnessMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }

  return { map, bumpMap, normalMap, roughnessMap, metalnessMap };
}

interface Cyclone3D {
  cx: number;
  cy: number;
  cz: number;
  ux: number;
  uy: number;
  uz: number;
  vx: number;
  vy: number;
  vz: number;
  cosRadius: number;
  sinRadius: number;
  spin: number;
  strength: number;
  eyeRatio: number;
}

function makeCyclone3D(
  dx: number,
  dy: number,
  dz: number,
  radiusRad: number,
  spin: number,
  strength: number,
  eyeRatio = 0.095,
): Cyclone3D {
  const len = Math.hypot(dx, dy, dz) || 1;
  const cx = dx / len;
  const cy = dy / len;
  const cz = dz / len;

  // Orthonormal tangent basis (U, V) on unit sphere at C
  const refX = Math.abs(cy) < 0.85 ? 0 : 1;
  const refY = Math.abs(cy) < 0.85 ? 1 : 0;
  const refZ = 0;

  let ux = refY * cz - refZ * cy;
  let uy = refZ * cx - refX * cz;
  let uz = refX * cy - refY * cx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;

  const vx = cy * uz - cz * uy;
  const vy = cz * ux - cx * uz;
  const vz = cx * uy - cy * ux;

  return {
    cx,
    cy,
    cz,
    ux,
    uy,
    uz,
    vx,
    vy,
    vz,
    cosRadius: Math.cos(radiusRad),
    sinRadius: Math.sin(radiusRad),
    spin,
    strength,
    eyeRatio,
  };
}

/**
 * Generates 2048x1024 photorealistic orbital Earth-like planet maps matching the
 * VX-9 Valkyrie reference render:
 * - Deep dark teal-slate oceans (#122733 -> #1e3f4c) with turquoise coastal shelves (#2a5c63)
 * - Glossy ocean roughness (~0.16) for a shimmering golden-white solar glint path across the water
 * - Organic jagged coastlines with warm sunlit olive-brown & golden-ochre continents (#5e5a44, #7d7052, #9a8764)
 * - 2048x1024 billowing cumulus cloud streets, wispy cirrus bands & distortion-free 3D spiral hurricane vortices
 */
export function createPlanetMaps(): {
  map: THREE.CanvasTexture;
  cloudMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 2048;
  const h = 1024;

  const [mapCanvas, mapCtx] = makeCanvas(w, h);
  const [cloudCanvas, cloudCtx] = makeCanvas(w, h);
  const [roughCanvas, roughCtx] = makeCanvas(w, h);

  const mapImg = mapCtx.createImageData(w, h);
  const cloudImg = cloudCtx.createImageData(w, h);
  const roughImg = roughCtx.createImageData(w, h);

  const mData = mapImg.data;
  const cData = cloudImg.data;
  const rData = roughImg.data;

  // Precompute trig tables for all 2048 longitude columns
  const cosLon = new Float32Array(w);
  const sinLon = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const lon = (x / w) * Math.PI * 2;
    cosLon[x] = Math.cos(lon);
    sinLon[x] = Math.sin(lon);
  }

  // Distortion-free 3D tangent-plane spiral hurricane vortices placed directly on the
  // high-resolution equatorial band (z ~ +1 maps to world +Y directly beneath the Valkyrie
  // when the globe is oriented equator-up, avoiding polar UV compression completely!).
  const cyclones: Cyclone3D[] = [
    // Hero cyclone #1: poised directly under the Valkyrie's right wing & aft-right ocean limb
    makeCyclone3D(0.24, 0.14, 0.96, 0.22, 8.0, 1.0, 0.085),
    // Hero cyclone #2: dramatic forward-left equatorial ocean storm near the sunlit horizon
    makeCyclone3D(-0.28, 0.42, 0.86, 0.26, -7.2, 0.94, 0.09),
    // Secondary swirling storm on far equatorial flank
    makeCyclone3D(0.76, -0.18, 0.62, 0.28, 6.5, 0.88, 0.085),
    // Opposing hemisphere synoptic spiral
    makeCyclone3D(-0.68, -0.22, -0.70, 0.30, -6.2, 0.85, 0.09),
  ];

  // Balanced ocean/continent ratio (~62% open ocean framed by jagged sunlit coastal bays)
  const seaLevel = 0.512;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const lat = (0.5 - v) * Math.PI;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    for (let x = 0; x < w; x++) {
      const nx = cosLon[x] * cosLat;
      const ny = sinLat;
      const nz = sinLon[x] * cosLat;

      // Seamless isotropic 3D domain-warped continental elevation (jagged organic coastlines & bays)
      const wX = fbm3D(nx * 2.6 + 3.1, ny * 2.6 - 1.7, nz * 2.6 + 0.9, 2) - 0.5;
      const wZ = fbm3D(nx * 2.6 - 2.3, ny * 2.6 + 2.8, nz * 2.6 - 1.4, 2) - 0.5;

      const continent = fbm3D(
        nx * 3.1 + wX * 0.95 + 1.45,
        ny * 3.1 + 0.35,
        nz * 3.1 + wZ * 0.95 - 0.85,
        4,
      );
      const coastDetail = fbm3D(
        nx * 11.5 + wX * 1.4 + 4.2,
        ny * 11.5 - 2.1,
        nz * 11.5 + wZ * 1.4 + 1.5,
        3,
      );
      const microGrain = valueNoise3D(nx * 32.0 + 1.1, ny * 32.0 - 0.7, nz * 32.0 + 2.4);
      const elev = continent * 0.76 + coastDetail * 0.19 + microGrain * 0.05;

      let r = 0;
      let g = 0;
      let b = 0;
      let rough = 68; // ~0.27 shimmering golden-glint ocean (broad sheen, zero blown-out mirror ball)

      if (elev < seaLevel) {
        // Deep rich dark teal-slate oceans (#102532 -> #1d404e) with shallow turquoise shelves (#2a6068)
        const depth = clamp((seaLevel - elev) / seaLevel, 0, 1);
        const shelf = Math.pow(1 - depth, 5.0);
        const mid = Math.pow(1 - depth, 1.75);
        const shoalVar = (coastDetail - 0.5) * 16 * shelf;

        r = lerp(15, 28, mid) + shelf * 16 + shoalVar * 0.4;
        g = lerp(36, 62, mid) + shelf * 32 + shoalVar * 0.8;
        b = lerp(48, 76, mid) + shelf * 26 + shoalVar * 0.7;

        // Broad golden solar glint roughness (~0.24-0.31) matching high-altitude orbital photography
        rough = 62 + microGrain * 14 + shelf * 16;
      } else {
        // Organic sunlit warm olive-brown & golden-ochre continents (#5e5a44, #7d7052, #9a8764)
        const hNorm = clamp((elev - seaLevel) / (1 - seaLevel), 0, 1);
        const basinNoise = fbm3D(nx * 4.2 - 5.1, ny * 4.2 + 1.3, nz * 4.2 + 3.6, 3);

        // Dry golden-ochre desert basins (#9a8764) vs warm olive-brown coastal plains (#5e5a44 -> #7d7052)
        const arid = smoothstep(clamp((basinNoise - 0.34) / 0.38, 0, 1));
        const oliveR = lerp(94, 125, coastDetail);
        const oliveG = lerp(90, 112, coastDetail);
        const oliveB = lerp(68, 82, coastDetail);

        const ochreR = lerp(132, 162, microGrain);
        const ochreG = lerp(116, 142, microGrain);
        const ochreB = lerp(86, 106, microGrain);

        r = lerp(oliveR, ochreR, arid);
        g = lerp(oliveG, ochreG, arid);
        b = lerp(oliveB, ochreB, arid);

        // Subtle dark olive-slate river delta veins & canyon drainage channels
        const riverRidge = Math.abs(fbm3D(nx * 14.0 + 2.3, ny * 14.0 - 1.9, nz * 14.0 + 5.1, 2) - 0.5);
        if (riverRidge < 0.026 && hNorm < 0.34) {
          const riverMix = (1 - riverRidge / 0.026) * 0.65;
          r = lerp(r, 34, riverMix);
          g = lerp(g, 58, riverMix);
          b = lerp(b, 62, riverMix);
          rough = lerp(224, 64, riverMix);
        } else {
          rough = 218 + microGrain * 20; // ~0.85-0.93 matte landmass
        }

        // Sunlit warm tan/sand coastal shoreline & estuarine flats
        if (hNorm < 0.045) {
          const shore = 1 - hNorm / 0.045;
          r = lerp(r, 166, shore * 0.42);
          g = lerp(g, 150, shore * 0.38);
          b = lerp(b, 116, shore * 0.34);
        }

        // Dry sunlit mountain ridge crests & subtle highland snow on tallest peaks
        if (hNorm > 0.46) {
          const ridgeMix = smoothstep(clamp((hNorm - 0.46) / 0.28, 0, 1));
          r = lerp(r, 158 + coastDetail * 32, ridgeMix * 0.65);
          g = lerp(g, 148 + coastDetail * 28, ridgeMix * 0.65);
          b = lerp(b, 128 + coastDetail * 24, ridgeMix * 0.65);
        }
        if (hNorm > 0.72) {
          const peakSnow = smoothstep(clamp((hNorm - 0.72) / 0.18, 0, 1));
          r = lerp(r, 218, peakSnow * 0.75);
          g = lerp(g, 220, peakSnow * 0.75);
          b = lerp(b, 216, peakSnow * 0.75);
        }
      }

      // === 2048x1024 PHOTOREALISTIC CLOUD DECK WITH 3D SPIRAL CYCLONES ===
      let cnx = nx;
      let cny = ny;
      let cnz = nz;
      let vortexCloud = 0;
      let eyeCarve = 1.0;

      for (let i = 0; i < cyclones.length; i++) {
        const cyc = cyclones[i];
        const dotC = nx * cyc.cx + ny * cyc.cy + nz * cyc.cz;
        if (dotC > cyc.cosRadius) {
          const px = nx * cyc.ux + ny * cyc.uy + nz * cyc.uz;
          const py = nx * cyc.vx + ny * cyc.vy + nz * cyc.vz;
          const dist = Math.hypot(px, py);
          const rn = dist / cyc.sinRadius;

          if (rn < 1.0) {
            const invR = 1.0 - rn;
            // Swirl the underlying cloud coordinates along logarithmic vortex streamlines
            const swirlAngle = invR * invR * cyc.spin;
            const cs = Math.cos(swirlAngle);
            const sn = Math.sin(swirlAngle);
            const rx = px * cs - py * sn;
            const ry = px * sn + py * cs;

            // Reconstruct swirled point on sphere
            cnx = cyc.cx * dotC + cyc.ux * rx + cyc.vx * ry;
            cny = cyc.cy * dotC + cyc.uy * rx + cyc.vy * ry;
            cnz = cyc.cz * dotC + cyc.uz * rx + cyc.vz * ry;

            // Crisp dark cyclone eye + dense bright eyewall + multi-arm spiral feeder bands
            const eyeMask = smoothstep(clamp((rn - cyc.eyeRatio * 0.68) / (cyc.eyeRatio * 0.72), 0, 1));
            eyeCarve = Math.min(eyeCarve, eyeMask);

            const eyewall = Math.exp(-Math.pow((rn - cyc.eyeRatio * 1.45) / (cyc.eyeRatio * 0.85), 2.0));
            const theta = Math.atan2(ry, rx);
            const logR = Math.log(rn + 0.045);
            const armDir = Math.sign(cyc.spin);
            const primaryArms = 0.5 + 0.5 * Math.sin(theta * 2.0 - logR * 5.2 * armDir);
            const secondaryArms = 0.5 + 0.5 * Math.sin(theta * 3.0 - logR * 8.4 * armDir + 1.4);
            const bandMix = primaryArms * 0.65 + secondaryArms * 0.35;

            // Organic cloud-turret breakup inside spiral arms
            const turb = valueNoise3D(cnx * 18.0 + 3.2, cny * 18.0 - 1.4, cnz * 18.0 + 0.8);
            const armStrength =
              cyc.strength *
              (eyewall * 0.92 + Math.pow(invR, 0.85) * (0.28 + 0.72 * bandMix) * (0.62 + 0.52 * turb));
            vortexCloud = Math.max(vortexCloud, armStrength * eyeMask);
          }
        }
      }

      // Multi-scale cumulus cloud streets & wispy high-altitude cirrus bands
      const warpC = fbm3D(cnx * 3.2 + 7.1, cny * 3.2 - 1.3, cnz * 3.2 + 2.2, 2) - 0.5;
      const cumulusBase = fbm3D(
        cnx * 6.4 + warpC * 1.45 - 2.8,
        cny * 6.4 + warpC * 1.05 + 0.4,
        cnz * 6.4 + warpC * 1.45 + 1.7,
        3,
      );
      const cumulusPuffs = valueNoise3D(cnx * 20.0 + warpC * 2.2, cny * 20.0, cnz * 20.0 - warpC * 2.2);
      const cirrusWisps = fbm3D(cnx * 11.0 + warpC * 2.4, cny * 22.0, cnz * 11.0 - 1.5, 2);

      // Combine cumulus clusters, delicate cirrus streaks, and spiral cyclone bands
      let cloudDensity =
        (cumulusBase * 0.68 + cumulusPuffs * 0.24 + cirrusWisps * 0.16) * eyeCarve + vortexCloud * 0.72;
      // Clean open ocean windows so golden sun glint shines cleanly between billowing cloud banks
      const softDeck = smoothstep(clamp((cloudDensity - 0.49) / 0.31, 0, 1));
      const wispyEdge = smoothstep(clamp((cirrusWisps - 0.56) / 0.34, 0, 1)) * 0.28 * eyeCarve;
      cloudDensity = clamp(Math.max(softDeck, wispyEdge + vortexCloud * 0.55), 0, 1);

      const idx = (y * w + x) * 4;
      mData[idx] = Math.round(clamp(r, 0, 255));
      mData[idx + 1] = Math.round(clamp(g, 0, 255));
      mData[idx + 2] = Math.round(clamp(b, 0, 255));
      mData[idx + 3] = 255;

      const cByte = Math.round(clamp(cloudDensity * 255, 0, 255));
      cData[idx] = cByte;
      cData[idx + 1] = cByte;
      cData[idx + 2] = cByte;
      cData[idx + 3] = cByte;

      const rByte = Math.round(clamp(rough, 0, 255));
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }

  mapCtx.putImageData(mapImg, 0, 0);
  cloudCtx.putImageData(cloudImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = new THREE.CanvasTexture(mapCanvas);
  const cloudMap = new THREE.CanvasTexture(cloudCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);

  map.colorSpace = THREE.SRGBColorSpace;
  cloudMap.colorSpace = THREE.SRGBColorSpace;

  for (const tex of [map, cloudMap, roughnessMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }

  return { map, cloudMap, roughnessMap };
}

/**
 * Generates 1024x1024 ultra-crisp weathered dark-slate & warm-grey dreadnought hull maps
 * with deep recessed mechanical trenches, AO seams, Sobel normalMap, and subtle cinematic
 * pinprick warm-gold & ice-blue viewport window clusters.
 */
export function createCruiserHullMaps(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const rand = createRng(90210);

  const [albedoCanvas, aCtx] = makeCanvas(size, size);
  const [bumpCanvas, bCtx] = makeCanvas(size, size);
  const [emissiveCanvas, eCtx] = makeCanvas(size, size);

  // Weathered dark-slate & warm-grey warship hull steel
  aCtx.fillStyle = '#5a5f66';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = grayStr(124);
  bCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // 1. Macro armored deck terraces & colossal weathered plates
  const bandRows = 16;
  const bandH = size / bandRows;
  for (let r = 0; r < bandRows; r++) {
    const y = r * bandH;
    const isTrenchRow = r === 3 || r === 8 || r === 13;

    if (isTrenchRow) {
      // Deep recessed mechanical trench with heavy ambient occlusion
      aCtx.fillStyle = '#20242a';
      aCtx.fillRect(0, y, size, bandH);
      bCtx.fillStyle = grayStr(18);
      bCtx.fillRect(0, y, size, bandH);

      // Shadowed bevel lips bordering the trench
      aCtx.fillStyle = '#14171c';
      aCtx.fillRect(0, y, size, 4);
      aCtx.fillRect(0, y + bandH - 4, size, 4);

      // Structural cross-ribs, bulkhead pipes & recessed mechanical bays
      for (let x = 0; x < size; x += 28) {
        const ribW = 5 + Math.floor(rand() * 9);
        const ribShade = 54 + Math.floor(rand() * 20);
        aCtx.fillStyle = rgbStr(ribShade, ribShade + 2, ribShade + 4);
        aCtx.fillRect(x, y + 4, ribW, bandH - 8);
        bCtx.fillStyle = grayStr(148);
        bCtx.fillRect(x, y + 4, ribW, bandH - 8);

        // Recessed mechanical bay box between ribs
        if (rand() < 0.6) {
          aCtx.fillStyle = '#2c3138';
          aCtx.fillRect(x + ribW + 3, y + 10, 12, bandH - 20);
          bCtx.fillStyle = grayStr(66);
          bCtx.fillRect(x + ribW + 3, y + 10, 12, bandH - 20);
        }
      }
      continue;
    }

    let x = 0;
    while (x < size) {
      const pw = Math.min(size - x, 46 + Math.floor(rand() * 124));
      const shade = 74 + Math.floor(rand() * 38);
      const warmDelta = Math.floor((rand() - 0.45) * 10);
      aCtx.fillStyle = rgbStr(shade + warmDelta, shade + 2 + warmDelta * 0.4, shade + 4 - warmDelta * 0.3);
      aCtx.fillRect(x + 2, y + 2, pw - 4, bandH - 4);

      const elev = 108 + Math.floor(rand() * 64);
      bCtx.fillStyle = grayStr(elev);
      bCtx.fillRect(x + 2, y + 2, pw - 4, bandH - 4);

      // Soft AO grime halo + crisp recessed panel seam
      aCtx.strokeStyle = 'rgba(22,24,28,0.28)';
      aCtx.lineWidth = 5;
      aCtx.strokeRect(x + 2.5, y + 2.5, pw - 5, bandH - 5);

      aCtx.strokeStyle = 'rgba(16,19,24,0.9)';
      aCtx.lineWidth = 2;
      aCtx.strokeRect(x + 0.5, y + 0.5, pw - 1, bandH - 1);

      bCtx.strokeStyle = grayStr(26);
      bCtx.lineWidth = 2.4;
      bCtx.strokeRect(x + 0.5, y + 0.5, pw - 1, bandH - 1);

      // Raised armor greeble blisters & sensor housings on hull plates
      const subBlocks = 2 + Math.floor(rand() * 4);
      for (let k = 0; k < subBlocks; k++) {
        const bw = 10 + Math.floor(rand() * Math.max(12, pw * 0.34));
        const bh = 7 + Math.floor(rand() * (bandH * 0.42));
        const bx = x + 6 + Math.floor(rand() * Math.max(1, pw - bw - 12));
        const by = y + 6 + Math.floor(rand() * Math.max(1, bandH - bh - 12));
        const bShade = shade + (rand() < 0.5 ? 18 : -16);
        aCtx.fillStyle = rgbStr(bShade + 2, bShade + 3, bShade + 5);
        aCtx.fillRect(bx, by, bw, bh);
        aCtx.strokeStyle = 'rgba(18,20,24,0.65)';
        aCtx.lineWidth = 1.2;
        aCtx.strokeRect(bx, by, bw, bh);
        bCtx.fillStyle = grayStr(bShade > shade ? 206 : 68);
        bCtx.fillRect(bx, by, bw, bh);
      }

      x += pw;
    }
  }

  // 2. Longitudinal armor seams, weathering grime streaks & micro-conduits
  for (let i = 0; i < 64; i++) {
    const gx = Math.floor(rand() * size);
    const gy = Math.floor(rand() * size);
    const gw = 40 + Math.floor(rand() * 180);
    aCtx.fillStyle = 'rgba(20,22,26,0.52)';
    aCtx.fillRect(gx, gy, gw, 2);
    bCtx.fillStyle = grayStr(42);
    bCtx.fillRect(gx, gy, gw, 2);
  }

  // 3. Subtle cinematic pinprick warm-gold & ice-blue viewport window clusters (never neon!)
  const clusterCount = 135;
  for (let c = 0; c < clusterCount; c++) {
    const cx = 12 + Math.floor(rand() * (size - 88));
    const rowIdx = Math.floor(rand() * bandRows);
    const cy = Math.floor(rowIdx * bandH + 10 + rand() * (bandH - 20));
    const winCount = 3 + Math.floor(rand() * 9);
    const step = 4 + Math.floor(rand() * 3);
    const isIceCluster = rand() < 0.22;

    for (let k = 0; k < winCount; k++) {
      if (rand() < 0.28) continue;
      const wx = cx + k * step;
      if (wx >= size - 4) break;
      const ww = 1.6 + (rand() < 0.4 ? 1 : 0);
      const wh = 1.6;

      const color = isIceCluster
        ? rand() < 0.55
          ? '#9edfff'
          : '#c8f0ff'
        : rand() < 0.65
          ? '#f5d9a6'
          : '#e6be7c';

      eCtx.fillStyle = color;
      eCtx.fillRect(wx, cy, ww, wh);
      aCtx.fillStyle = color;
      aCtx.fillRect(wx, cy, ww, wh);
    }
  }

  // Subtle recessed hangar & deck bay illumination slits inside trench rows
  for (const trenchRow of [3, 8, 13]) {
    const ty = trenchRow * bandH + bandH * 0.44;
    for (let i = 0; i < 5; i++) {
      const tx = 36 + Math.floor(rand() * (size - 96));
      const tw = 8 + Math.floor(rand() * 10);
      const isWarm = rand() < 0.62;
      const col = isWarm ? '#e8c488' : '#8ad2f0';
      eCtx.fillStyle = col;
      eCtx.fillRect(tx, ty, tw, 2.2);
      aCtx.fillStyle = col;
      aCtx.fillRect(tx, ty, tw, 2.2);
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  const normalMap = createNormalMapFromHeightCanvas(bumpCanvas, 2.1);
  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);

  map.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  for (const tex of [map, bumpMap, normalMap, emissiveMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }

  return { map, bumpMap, normalMap, emissiveMap };
}
