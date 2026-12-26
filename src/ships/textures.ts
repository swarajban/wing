import * as THREE from 'three';

export interface HullPBRMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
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

function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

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
  const xf = smoothstep(x - xi);
  const yf = smoothstep(y - yi);
  const zf = smoothstep(z - zi);

  const c000 = hash3(xi, yi, zi);
  const c100 = hash3(xi + 1, yi, zi);
  const c010 = hash3(xi, yi + 1, zi);
  const c110 = hash3(xi + 1, yi + 1, zi);
  const c001 = hash3(xi, yi, zi + 1);
  const c101 = hash3(xi + 1, yi, zi + 1);
  const c011 = hash3(xi, yi + 1, zi + 1);
  const c111 = hash3(xi + 1, yi + 1, zi + 1);

  const x00 = lerp(c000, c100, xf);
  const x10 = lerp(c010, c110, xf);
  const x01 = lerp(c001, c101, xf);
  const x11 = lerp(c011, c111, xf);
  const y0 = lerp(x00, x10, yf);
  const y1 = lerp(x01, x11, yf);
  return lerp(y0, y1, zf);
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
 * Creates an HDR-feel procedural PMREM environment map for realistic orbital reflections:
 * deep space zenith, blazing golden-white solar disc & corona, turquoise/amber planet bounce below,
 * and subtle rim fill accents so brushed titanium bevels and cockpit glass gleam cleanly.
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
      uSunDir: { value: new THREE.Vector3(-0.32, 0.28, -0.9).normalize() },
      uFillDir: { value: new THREE.Vector3(0.65, 0.35, 0.67).normalize() },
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
      uniform vec3 uFillDir;

      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;

        // Deep space zenith gradient
        vec3 spaceCol = mix(vec3(0.03, 0.055, 0.11), vec3(0.008, 0.014, 0.032), smoothstep(0.0, 0.72, y));

        // Luminous planetary bounce below the horizon (sapphire/teal oceans + golden-amber sun glint)
        float planetMask = smoothstep(0.06, -0.22, y);
        float sunLon = clamp(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0, 1.0);
        vec3 oceanBounce = mix(vec3(0.08, 0.28, 0.44), vec3(0.24, 0.68, 0.82), smoothstep(-0.85, -0.04, y));
        vec3 goldenGlint = vec3(1.55, 1.12, 0.62) * pow(sunLon, 3.0) * smoothstep(-0.75, -0.05, y);
        vec3 cloudBounce = vec3(0.55, 0.68, 0.76) * (0.35 + 0.35 * sin(d.x * 7.0 + d.z * 5.0));
        vec3 planetCol = oceanBounce + goldenGlint + cloudBounce * 0.35;

        // Thin bright cyan atmospheric limb band right at the horizon
        float limb = exp(-pow((y + 0.015) * 14.0, 2.0));
        vec3 limbCol = mix(vec3(0.32, 0.85, 1.25), vec3(1.35, 1.08, 0.78), pow(sunLon, 2.0)) * limb * 1.45;

        vec3 col = mix(spaceCol, planetCol, planetMask) + limbCol;

        // Crisp HDR golden-white solar highlight + warm atmospheric corona
        float sunDot = max(dot(d, uSunDir), 0.0);
        float sunDisc = smoothstep(0.9965, 0.9992, sunDot);
        float sunCore = pow(sunDot, 220.0);
        float sunHalo = pow(sunDot, 16.0);
        col += vec3(11.0, 9.4, 7.2) * sunDisc;
        col += vec3(4.5, 3.7, 2.5) * sunCore;
        col += vec3(0.95, 0.74, 0.48) * sunHalo * 0.7;

        // Cool electric-cyan opposing studio rim catchlight for titanium bevel definition
        float fillDot = max(dot(d, uFillDir), 0.0);
        col += vec3(0.35, 0.72, 1.15) * pow(fillDot, 10.0) * 0.55;

        // Subtle overhead star-nebula sheen so top titanium plates never go dead black
        float topSheen = pow(max(y, 0.0), 2.5) * 0.12;
        col += vec3(0.18, 0.28, 0.44) * topSheen;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  envScene.add(skyMesh);

  // Add two crisp HDR reflector cards to give canopy glass & chamfered bevels razor-sharp specular streaks
  const stripGeo = new THREE.PlaneGeometry(18, 2.2);
  const warmStripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 2.0, 1.45),
    side: THREE.DoubleSide,
  });
  const warmStrip = new THREE.Mesh(stripGeo, warmStripMat);
  warmStrip.position.set(-14, 15, -24);
  warmStrip.lookAt(0, 0, 0);
  envScene.add(warmStrip);

  const coolStripMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.85, 1.45, 2.1),
    side: THREE.DoubleSide,
  });
  const coolStrip = new THREE.Mesh(stripGeo, coolStripMat);
  coolStrip.position.set(18, -6, 20);
  coolStrip.lookAt(0, 0, 0);
  envScene.add(coolStrip);

  const rt = pmrem.fromScene(envScene, 0.02, 0.1, 120);

  skyGeo.dispose();
  skyMat.dispose();
  stripGeo.dispose();
  warmStripMat.dispose();
  coolStripMat.dispose();
  pmrem.dispose();

  return rt.texture;
}

/**
 * Procedurally paints 1024x1024 ILM studio-model weathered metallic hull plates
 * with synchronized albedo, bump, roughness, and metalness maps.
 */
export function createHullPBRMaps(options?: {
  baseHex?: string;
  darkHex?: string;
  accentHex?: string;
  grime?: number;
}): HullPBRMaps {
  const size = 1024;
  const baseRGB = parseHexRGB(options?.baseHex ?? '#9ca3aa');
  const darkRGB = parseHexRGB(options?.darkHex ?? '#3f464e');
  const accentRGB = parseHexRGB(options?.accentHex ?? '#bf422b');
  const grime = clamp(options?.grime ?? 0.72, 0, 1);

  const seed =
    (baseRGB[0] * 73856093) ^
    (baseRGB[1] * 19349663) ^
    (accentRGB[0] * 83492791) ^
    Math.round(grime * 997);
  const rand = createRng(seed === 0 ? 1337 : seed);

  const [albedoCanvas, aCtx] = makeCanvas(size, size);
  const [bumpCanvas, bCtx] = makeCanvas(size, size);
  const [roughCanvas, rCtx] = makeCanvas(size, size);
  const [metalCanvas, mCtx] = makeCanvas(size, size);

  // 1. Base brushed titanium fill
  aCtx.fillStyle = rgbStr(baseRGB[0], baseRGB[1], baseRGB[2]);
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = grayStr(128);
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = grayStr(92); // ~0.36 base titanium roughness
  rCtx.fillRect(0, 0, size, size);
  mCtx.fillStyle = grayStr(198); // ~0.78 base titanium metalness
  mCtx.fillRect(0, 0, size, size);

  // Fine directional brushed metal grain
  for (let i = 0; i < 1800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 30 + rand() * 140;
    const delta = (rand() - 0.5) * 18;
    const alpha = 0.05 + rand() * 0.09;
    aCtx.fillStyle = rgbStr(baseRGB[0] + delta, baseRGB[1] + delta, baseRGB[2] + delta, alpha);
    aCtx.fillRect(x, y, len, 1 + rand() * 1.5);

    rCtx.fillStyle = grayStr(92 + delta * 1.4, alpha * 1.1);
    rCtx.fillRect(x, y, len, 1.5);
  }

  // 2. Layered ILM titanium armor panel grid
  const rowCount = 8;
  const rowHeights: number[] = [];
  let yAccum = 0;
  for (let r = 0; r < rowCount; r++) {
    const h = r === rowCount - 1 ? size - yAccum : Math.round((size / rowCount) * (0.78 + rand() * 0.44));
    const clampedH = r === rowCount - 1 ? size - yAccum : Math.min(h, size - yAccum - (rowCount - 1 - r) * 64);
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
  }
  const panels: PanelRect[] = [];

  let py = 0;
  for (let r = 0; r < rowHeights.length; r++) {
    const ph = rowHeights[r];
    const cols = 4 + Math.floor(rand() * 4);
    let px = 0;
    for (let c = 0; c < cols; c++) {
      const pw =
        c === cols - 1
          ? size - px
          : Math.min(Math.round((size / cols) * (0.68 + rand() * 0.64)), size - px - (cols - 1 - c) * 72);
      const isDark = rand() < 0.18;
      const isRaised = !isDark && rand() < 0.28;
      panels.push({ x: px, y: py, w: pw, h: ph, isDark, isRaised });

      const toneShift = (rand() - 0.5) * 28;
      const warmTint = (rand() - 0.48) * 10;
      const src = isDark ? darkRGB : baseRGB;
      const pr = src[0] + toneShift + warmTint;
      const pg = src[1] + toneShift + warmTint * 0.4;
      const pb = src[2] + toneShift - warmTint * 0.3;

      aCtx.fillStyle = rgbStr(pr, pg, pb);
      aCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      const bumpVal = isRaised ? 156 + rand() * 14 : isDark ? 104 + rand() * 10 : 124 + rand() * 12;
      bCtx.fillStyle = grayStr(bumpVal);
      bCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      // Slight panel roughness & metalness diversity
      const roughVal = isDark ? 128 + rand() * 34 : 76 + rand() * 42;
      rCtx.fillStyle = grayStr(roughVal);
      rCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      const metalVal = isDark ? 160 + rand() * 36 : 186 + rand() * 42;
      mCtx.fillStyle = grayStr(metalVal);
      mCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      // Subtle directional panel gradient sheen
      const grad = aCtx.createLinearGradient(px, py, px, py + ph);
      grad.addColorStop(0, 'rgba(255,255,255,0.06)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.0)');
      grad.addColorStop(1, `rgba(18,22,28,${(0.08 + grime * 0.08).toFixed(3)})`);
      aCtx.fillStyle = grad;
      aCtx.fillRect(px + 2, py + 2, pw - 4, ph - 4);

      // Raised bevel highlight on top/left of raised plates
      if (isRaised) {
        bCtx.strokeStyle = grayStr(195);
        bCtx.lineWidth = 2;
        bCtx.strokeRect(px + 3, py + 3, pw - 6, ph - 6);
        aCtx.strokeStyle = 'rgba(230,238,245,0.18)';
        aCtx.lineWidth = 1.5;
        aCtx.strokeRect(px + 3, py + 3, pw - 6, ph - 6);
      }

      // Secondary sub-hatch or inspection panel inside larger plates
      if (pw > 150 && ph > 95 && rand() < 0.45) {
        const hw = Math.round(pw * (0.28 + rand() * 0.28));
        const hh = Math.round(ph * (0.32 + rand() * 0.28));
        const hx = px + 14 + Math.round(rand() * (pw - hw - 28));
        const hy = py + 12 + Math.round(rand() * (ph - hh - 24));
        aCtx.fillStyle = rgbStr(pr - 14, pg - 13, pb - 11);
        aCtx.fillRect(hx, hy, hw, hh);
        bCtx.fillStyle = grayStr(110);
        bCtx.fillRect(hx, hy, hw, hh);
        aCtx.strokeStyle = 'rgba(20,24,28,0.68)';
        aCtx.lineWidth = 2;
        aCtx.strokeRect(hx, hy, hw, hh);
        bCtx.strokeStyle = grayStr(42);
        bCtx.lineWidth = 2;
        bCtx.strokeRect(hx, hy, hw, hh);
      }

      px += pw;
    }
    py += ph;
  }

  // 3. Chipped crimson-orange (or custom accent) squadron stripes across two horizontal bands
  const stripeBands = [
    { y: Math.round(size * 0.19), h: Math.round(size * 0.065) },
    { y: Math.round(size * 0.71), h: Math.round(size * 0.045) },
  ];
  for (const band of stripeBands) {
    // Paint band with slight military matte sheen
    aCtx.fillStyle = rgbStr(accentRGB[0], accentRGB[1], accentRGB[2], 0.92);
    aCtx.fillRect(0, band.y, size, band.h);
    // Matte painted roughness, low metalness
    rCtx.fillStyle = grayStr(156, 0.9);
    rCtx.fillRect(0, band.y, size, band.h);
    mCtx.fillStyle = grayStr(36, 0.9);
    mCtx.fillRect(0, band.y, size, band.h);
    bCtx.fillStyle = grayStr(142, 0.45);
    bCtx.fillRect(0, band.y, size, band.h);

    // Thin secondary pinstripe alongside main squadron stripe
    const pinY = band.y + band.h + 10;
    aCtx.fillStyle = rgbStr(accentRGB[0], accentRGB[1], accentRGB[2], 0.85);
    aCtx.fillRect(0, pinY, size, 9);
    rCtx.fillStyle = grayStr(156, 0.85);
    rCtx.fillRect(0, pinY, size, 9);
    mCtx.fillStyle = grayStr(40, 0.85);
    mCtx.fillRect(0, pinY, size, 9);

    // Chipped paint edges revealing raw gleaming titanium underneath!
    const chipCount = Math.round(130 + grime * 160);
    for (let i = 0; i < chipCount; i++) {
      const cx = rand() * size;
      const onEdge = rand() < 0.7;
      const cy = onEdge
        ? (rand() < 0.5 ? band.y + rand() * 10 : band.y + band.h - rand() * 10)
        : band.y + rand() * band.h;
      const cw = 3 + rand() * 18;
      const ch = 2 + rand() * 8;
      // Raw bright titanium chip
      aCtx.fillStyle = rgbStr(baseRGB[0] + 34, baseRGB[1] + 36, baseRGB[2] + 38, 0.88);
      aCtx.fillRect(cx, cy, cw, ch);
      rCtx.fillStyle = grayStr(46, 0.95); // gleaming raw metal
      rCtx.fillRect(cx, cy, cw, ch);
      mCtx.fillStyle = grayStr(242, 0.95);
      mCtx.fillRect(cx, cy, cw, ch);
      bCtx.fillStyle = grayStr(116, 0.7);
      bCtx.fillRect(cx, cy, cw, ch);
    }
  }

  // 4. Crisp recessed panel seams + seam grime + perimeter rivets
  for (const p of panels) {
    // Seam recess across all 4 maps
    aCtx.strokeStyle = `rgba(18,21,26,${(0.75 + grime * 0.2).toFixed(2)})`;
    aCtx.lineWidth = 2.4;
    aCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    bCtx.strokeStyle = grayStr(30);
    bCtx.lineWidth = 2.8;
    bCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    rCtx.strokeStyle = grayStr(210);
    rCtx.lineWidth = 3.0;
    rCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    mCtx.strokeStyle = grayStr(52);
    mCtx.lineWidth = 3.0;
    mCtx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    // Subtle grime halo along panel borders
    if (grime > 0.1) {
      aCtx.strokeStyle = `rgba(38,32,26,${(0.14 * grime).toFixed(3)})`;
      aCtx.lineWidth = 7;
      aCtx.strokeRect(p.x + 3.5, p.y + 3.5, p.w - 7, p.h - 7);
    }

    // Precision rivets along top & bottom edges of panels
    const rivetStep = 24;
    for (let rx = p.x + 12; rx < p.x + p.w - 10; rx += rivetStep) {
      for (const ry of [p.y + 8, p.y + p.h - 8]) {
        aCtx.fillStyle = 'rgba(26,30,36,0.55)';
        aCtx.beginPath();
        aCtx.arc(rx, ry, 1.9, 0, Math.PI * 2);
        aCtx.fill();

        aCtx.fillStyle = 'rgba(215,222,230,0.28)';
        aCtx.beginPath();
        aCtx.arc(rx - 0.5, ry - 0.5, 1.0, 0, Math.PI * 2);
        aCtx.fill();

        bCtx.fillStyle = grayStr(188);
        bCtx.beginPath();
        bCtx.arc(rx, ry, 1.7, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  // 5. Recessed exhaust vents with directional carbon soot streaks
  const ventCount = Math.round(14 + grime * 16);
  for (let i = 0; i < ventCount; i++) {
    const vx = 32 + rand() * (size - 96);
    const vy = 24 + rand() * (size - 48);
    const vw = 12 + rand() * 20;
    const vh = 6 + rand() * 9;

    // Feathered carbon soot trail streaking backward (+X / +Y)
    const trailLen = (48 + rand() * 115) * (0.45 + grime * 0.75);
    const sootGrad = aCtx.createLinearGradient(vx, vy + vh * 0.5, vx + trailLen, vy + vh * 0.5);
    sootGrad.addColorStop(0, `rgba(18,17,18,${(0.42 * grime).toFixed(3)})`);
    sootGrad.addColorStop(0.35, `rgba(28,25,23,${(0.22 * grime).toFixed(3)})`);
    sootGrad.addColorStop(1, 'rgba(28,25,23,0)');
    aCtx.fillStyle = sootGrad;
    aCtx.fillRect(vx, vy - 5, trailLen, vh + 10);

    const roughSoot = rCtx.createLinearGradient(vx, vy, vx + trailLen, vy);
    roughSoot.addColorStop(0, `rgba(232,232,232,${(0.65 * grime).toFixed(3)})`);
    roughSoot.addColorStop(1, 'rgba(232,232,232,0)');
    rCtx.fillStyle = roughSoot;
    rCtx.fillRect(vx, vy - 4, trailLen, vh + 8);

    const metalSoot = mCtx.createLinearGradient(vx, vy, vx + trailLen, vy);
    metalSoot.addColorStop(0, `rgba(24,24,24,${(0.65 * grime).toFixed(3)})`);
    metalSoot.addColorStop(1, 'rgba(24,24,24,0)');
    mCtx.fillStyle = metalSoot;
    mCtx.fillRect(vx, vy - 4, trailLen, vh + 8);

    // Louver port slot
    aCtx.fillStyle = 'rgb(22,25,30)';
    aCtx.fillRect(vx, vy, vw, vh);
    bCtx.fillStyle = grayStr(22);
    bCtx.fillRect(vx, vy, vw, vh);
    for (let lx = vx + 3; lx < vx + vw - 2; lx += 4) {
      aCtx.fillStyle = 'rgba(130,140,150,0.45)';
      aCtx.fillRect(lx, vy + 1, 1.2, vh - 2);
      bCtx.fillStyle = grayStr(150);
      bCtx.fillRect(lx, vy + 1, 1.2, vh - 2);
    }
  }

  // 6. Metallic edge scratches & micro-abrasions (gleaming raw titanium highlights)
  const scratchCount = Math.round(160 + grime * 180);
  for (let i = 0; i < scratchCount; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const angle = (rand() - 0.5) * 0.45;
    const len = 8 + rand() * 44;
    const ex = sx + Math.cos(angle) * len;
    const ey = sy + Math.sin(angle) * len;

    aCtx.strokeStyle = rgbStr(baseRGB[0] + 48, baseRGB[1] + 50, baseRGB[2] + 54, 0.42 + rand() * 0.32);
    aCtx.lineWidth = 0.7 + rand() * 1.1;
    aCtx.beginPath();
    aCtx.moveTo(sx, sy);
    aCtx.lineTo(ex, ey);
    aCtx.stroke();

    rCtx.strokeStyle = grayStr(38, 0.85);
    rCtx.lineWidth = 1.2;
    rCtx.beginPath();
    rCtx.moveTo(sx, sy);
    rCtx.lineTo(ex, ey);
    rCtx.stroke();

    mCtx.strokeStyle = grayStr(248, 0.9);
    mCtx.lineWidth = 1.2;
    mCtx.beginPath();
    mCtx.moveTo(sx, sy);
    mCtx.lineTo(ex, ey);
    mCtx.stroke();

    bCtx.strokeStyle = grayStr(98, 0.55);
    bCtx.lineWidth = 1.0;
    bCtx.beginPath();
    bCtx.moveTo(sx, sy);
    bCtx.lineTo(ex, ey);
    bCtx.stroke();
  }

  // 7. Subtle aerospace technical stencils / service markings
  aCtx.fillStyle = 'rgba(28,32,38,0.42)';
  for (let i = 0; i < 24; i++) {
    const tx = 20 + rand() * (size - 80);
    const ty = 20 + rand() * (size - 40);
    // Tiny bar-code/service stencil blocks
    for (let k = 0; k < 4; k++) {
      aCtx.fillRect(tx + k * 7, ty, 4, 3);
    }
    aCtx.fillRect(tx, ty + 6, 22, 1.5);
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  const metalnessMap = new THREE.CanvasTexture(metalCanvas);

  map.colorSpace = THREE.SRGBColorSpace;
  for (const tex of [map, bumpMap, roughnessMap, metalnessMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }

  return { map, bumpMap, roughnessMap, metalnessMap };
}

/**
 * Generates 1024x512 sunlit orbital planet maps matching the VX-9 Valkyrie concept art:
 * deep sapphire/teal oceans, turquoise shelves, golden-tan/olive continents, subtle city/coastal
 * detail, matching ocean/land roughness map, and a swirling hurricane-rich cloud deck texture.
 */
export function createPlanetMaps(): {
  map: THREE.CanvasTexture;
  cloudMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const [mapCanvas, mapCtx] = makeCanvas(w, h);
  const [cloudCanvas, cloudCtx] = makeCanvas(w, h);
  const [roughCanvas, roughCtx] = makeCanvas(w, h);

  const mapImg = mapCtx.createImageData(w, h);
  const cloudImg = cloudCtx.createImageData(w, h);
  const roughImg = roughCtx.createImageData(w, h);

  const mData = mapImg.data;
  const cData = cloudImg.data;
  const rData = roughImg.data;

  // Hurricane vortex centers (lon in [0, 2π], lat in [-π/2, π/2])
  const cyclones = [
    { lon: 2.15, lat: 0.34, radius: 0.44, spin: 5.8, strength: 1.0 },
    { lon: 4.75, lat: -0.28, radius: 0.36, spin: -5.2, strength: 0.92 },
    { lon: 0.65, lat: -0.42, radius: 0.28, spin: -4.6, strength: 0.78 },
    { lon: 3.55, lat: 0.52, radius: 0.25, spin: 4.9, strength: 0.74 },
  ];

  const seaLevel = 0.515;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const lat = (0.5 - v) * Math.PI; // +π/2 north pole, -π/2 south pole
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    const absLat = Math.abs(sinLat);

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const lon = u * Math.PI * 2;
      const nx = Math.cos(lon) * cosLat;
      const ny = sinLat;
      const nz = Math.sin(lon) * cosLat;

      // Seamless 3D spherical continental elevation
      const warpX = fbm3D(nx * 2.1 + 3.1, ny * 2.1 - 1.7, nz * 2.1 + 0.9, 3) - 0.5;
      const warpZ = fbm3D(nx * 2.1 - 2.3, ny * 2.1 + 2.8, nz * 2.1 - 1.4, 3) - 0.5;
      const continent = fbm3D(
        nx * 2.35 + warpX * 0.75 + 1.2,
        ny * 2.35 + 0.4,
        nz * 2.35 + warpZ * 0.75 - 0.8,
        5,
      );
      const ridge = fbm3D(nx * 8.5 + 4.2, ny * 8.5 - 2.1, nz * 8.5 + 1.5, 4);
      const elev = continent * 0.84 + ridge * 0.16;

      let r = 0;
      let g = 0;
      let b = 0;
      let rough = 58;

      if (elev < seaLevel) {
        // Ocean bathymetry: deep sapphire -> teal -> luminous turquoise coastal shelf
        const depth = clamp((seaLevel - elev) / seaLevel, 0, 1);
        const shelf = Math.pow(1 - depth, 4.2);
        const mid = Math.pow(1 - depth, 1.6);

        r = lerp(10, 22, mid) + shelf * 36;
        g = lerp(34, 78, mid) + shelf * 84;
        b = lerp(64, 110, mid) + shelf * 62;
        rough = 52 + shelf * 14; // glossy ocean for golden sunlight glint
      } else {
        // Continental terrain: golden-tan shores, olive/sage coastal plains, ochre plateaus, highland rock
        const hNorm = clamp((elev - seaLevel) / (1 - seaLevel), 0, 1);
        const moisture = fbm3D(nx * 3.8 - 5.2, ny * 3.8 + 1.1, nz * 3.8 + 3.7, 4);

        // Warm golden-tan desert/shelf vs olive-sage vegetation
        const arid = clamp(1.0 - moisture * 1.35 + (1 - absLat) * 0.25, 0, 1);
        const coastR = lerp(84, 188, arid);
        const coastG = lerp(98, 162, arid);
        const coastB = lerp(66, 114, arid);

        // Highland stone / ochre ridges
        const highR = 132 + ridge * 38;
        const highG = 118 + ridge * 32;
        const highB = 96 + ridge * 24;

        const highMix = smoothstep(clamp(hNorm * 1.9, 0, 1));
        r = lerp(coastR, highR, highMix);
        g = lerp(coastG, highG, highMix);
        b = lerp(coastB, highB, highMix);

        // Subtle golden-tan sandy coastal beach & faint harbor/city warmth along low coastlines
        if (hNorm < 0.055) {
          const beach = 1 - hNorm / 0.055;
          r = lerp(r, 206, beach * 0.55);
          g = lerp(g, 182, beach * 0.52);
          b = lerp(b, 134, beach * 0.45);

          // Tiny subtle sunlit urban / harbor clusters
          const citySpark = valueNoise3D(nx * 46, ny * 46, nz * 46);
          if (citySpark > 0.84 && absLat < 0.65) {
            const cBoost = (citySpark - 0.84) / 0.16;
            r += cBoost * 42;
            g += cBoost * 34;
            b += cBoost * 16;
          }
        }

        // High mountain snow caps
        if (hNorm > 0.58) {
          const snow = smoothstep(clamp((hNorm - 0.58) / 0.24, 0, 1));
          r = lerp(r, 224, snow);
          g = lerp(g, 230, snow);
          b = lerp(b, 236, snow);
        }

        rough = 205 + ridge * 30;
      }

      // Polar ice caps
      const iceThreshold = 0.8 + (ridge - 0.5) * 0.14;
      if (absLat > iceThreshold) {
        const iceMix = smoothstep(clamp((absLat - iceThreshold) / 0.11, 0, 1));
        r = lerp(r, 218, iceMix);
        g = lerp(g, 228, iceMix);
        b = lerp(b, 236, iceMix);
        rough = lerp(rough, 155, iceMix);
      }

      // Swirling hurricane-rich cloud deck
      let cLon = lon;
      let cLat = lat;
      let vortexBoost = 0;

      for (let i = 0; i < cyclones.length; i++) {
        const cyc = cyclones[i];
        let dLon = lon - cyc.lon;
        if (dLon > Math.PI) dLon -= Math.PI * 2;
        if (dLon < -Math.PI) dLon += Math.PI * 2;
        const dLat = lat - cyc.lat;
        const dx = dLon * Math.cos(cyc.lat);
        const dist = Math.hypot(dx, dLat);

        if (dist < cyc.radius) {
          const t = 1 - dist / cyc.radius;
          const swirlAngle = t * t * cyc.spin;
          const s = Math.sin(swirlAngle);
          const c = Math.cos(swirlAngle);
          const rx = dx * c - dLat * s;
          const ry = dx * s + dLat * c;
          cLon = cyc.lon + rx / Math.max(0.25, Math.cos(cyc.lat));
          cLat = clamp(cyc.lat + ry, -Math.PI * 0.49, Math.PI * 0.49);

          // Dramatic spiral cloud arms + clear hurricane eye at center
          const spiralPhase = Math.atan2(ry, rx) * 2.0 + dist * 16.0 * Math.sign(cyc.spin);
          const arms = 0.5 + 0.5 * Math.sin(spiralPhase);
          const eyeMask = smoothstep(clamp((dist - cyc.radius * 0.085) / (cyc.radius * 0.08), 0, 1));
          vortexBoost = Math.max(vortexBoost, cyc.strength * t * (0.48 + 0.52 * arms) * eyeMask);
        }
      }

      const cCos = Math.cos(cLat);
      const cnx = Math.cos(cLon) * cCos;
      const cny = Math.sin(cLat);
      const cnz = Math.sin(cLon) * cCos;

      // Trade-wind cloud streaks + domain-warped cumulus decks
      const cw1 = fbm3D(cnx * 3.4 + 7.1, cny * 5.2 - 1.3, cnz * 3.4 + 2.2, 4);
      const cw2 = fbm3D(
        cnx * 6.2 + cw1 * 1.35 - 3.0,
        cny * 8.4 + cw1 * 0.9,
        cnz * 6.2 + cw1 * 1.35 + 1.8,
        4,
      );
      const wisp = valueNoise3D(cnx * 18.0, cny * 22.0, cnz * 18.0);

      let cloudDensity = cw2 * 0.72 + wisp * 0.28 + vortexBoost * 0.58;
      // Clean sky gaps with crisp luminous cloud edges
      cloudDensity = smoothstep(clamp((cloudDensity - 0.47) / 0.34, 0, 1));
      const cByte = Math.round(clamp(cloudDensity * 255, 0, 255));

      const idx = (y * w + x) * 4;
      mData[idx] = Math.round(clamp(r, 0, 255));
      mData[idx + 1] = Math.round(clamp(g, 0, 255));
      mData[idx + 2] = Math.round(clamp(b, 0, 255));
      mData[idx + 3] = 255;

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
 * Generates 1024x1024 capital-ship hull greeble maps: colossal armor plating,
 * recessed trenches, structural decks, and crisp warm-white/cyan viewport window clusters.
 */
export function createCruiserHullMaps(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const rand = createRng(90210);

  const [albedoCanvas, aCtx] = makeCanvas(size, size);
  const [bumpCanvas, bCtx] = makeCanvas(size, size);
  const [emissiveCanvas, eCtx] = makeCanvas(size, size);

  // Heavy warship base armor steel
  aCtx.fillStyle = '#555d68';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = grayStr(124);
  bCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // 1. Macro armored deck terraces & hull plates
  const bandRows = 16;
  const bandH = size / bandRows;
  for (let r = 0; r < bandRows; r++) {
    const y = r * bandH;
    const isTrenchRow = r === 3 || r === 8 || r === 13;

    if (isTrenchRow) {
      // Deep mechanical equatorial/flank armor trench
      aCtx.fillStyle = '#22272f';
      aCtx.fillRect(0, y, size, bandH);
      bCtx.fillStyle = grayStr(28);
      bCtx.fillRect(0, y, size, bandH);

      // Trench cross-ribs and recessed bays
      for (let x = 0; x < size; x += 32) {
        const ribW = 6 + Math.floor(rand() * 10);
        aCtx.fillStyle = '#3c434d';
        aCtx.fillRect(x, y + 4, ribW, bandH - 8);
        bCtx.fillStyle = grayStr(140);
        bCtx.fillRect(x, y + 4, ribW, bandH - 8);
      }
      continue;
    }

    let x = 0;
    while (x < size) {
      const pw = Math.min(size - x, 48 + Math.floor(rand() * 128));
      const shade = 74 + Math.floor(rand() * 34);
      aCtx.fillStyle = rgbStr(shade, shade + 5, shade + 12);
      aCtx.fillRect(x + 2, y + 2, pw - 4, bandH - 4);

      const elev = 112 + Math.floor(rand() * 56);
      bCtx.fillStyle = grayStr(elev);
      bCtx.fillRect(x + 2, y + 2, pw - 4, bandH - 4);

      // Recessed seam
      aCtx.strokeStyle = 'rgba(18,22,28,0.85)';
      aCtx.lineWidth = 2;
      aCtx.strokeRect(x + 0.5, y + 0.5, pw - 1, bandH - 1);
      bCtx.strokeStyle = grayStr(36);
      bCtx.lineWidth = 2;
      bCtx.strokeRect(x + 0.5, y + 0.5, pw - 1, bandH - 1);

      // Raised armor greeble blocks on top of hull plates
      const subBlocks = 2 + Math.floor(rand() * 4);
      for (let k = 0; k < subBlocks; k++) {
        const bw = 10 + Math.floor(rand() * Math.max(12, pw * 0.36));
        const bh = 8 + Math.floor(rand() * (bandH * 0.45));
        const bx = x + 6 + Math.floor(rand() * Math.max(1, pw - bw - 12));
        const by = y + 6 + Math.floor(rand() * Math.max(1, bandH - bh - 12));
        const bShade = shade + (rand() < 0.5 ? 16 : -14);
        aCtx.fillStyle = rgbStr(bShade, bShade + 5, bShade + 11);
        aCtx.fillRect(bx, by, bw, bh);
        bCtx.fillStyle = grayStr(bShade > shade ? 202 : 76);
        bCtx.fillRect(bx, by, bw, bh);
      }

      x += pw;
    }
  }

  // 2. Longitudinal structural spine ribs & micro-conduit lines
  for (let i = 0; i < 42; i++) {
    const gx = Math.floor(rand() * size);
    const gy = Math.floor(rand() * size);
    const gw = 40 + Math.floor(rand() * 190);
    aCtx.fillStyle = 'rgba(24,28,34,0.55)';
    aCtx.fillRect(gx, gy, gw, 2);
    bCtx.fillStyle = grayStr(48);
    bCtx.fillRect(gx, gy, gw, 2);
  }

  // 3. Crisp tiny warm-white & cyan viewport window clusters
  const clusterCount = 145;
  for (let c = 0; c < clusterCount; c++) {
    const cx = 12 + Math.floor(rand() * (size - 96));
    const rowIdx = Math.floor(rand() * bandRows);
    const cy = Math.floor(rowIdx * bandH + 10 + rand() * (bandH - 20));
    const winCount = 3 + Math.floor(rand() * 10);
    const step = 5 + Math.floor(rand() * 3);
    const isCyanCluster = rand() < 0.24;

    for (let k = 0; k < winCount; k++) {
      if (rand() < 0.22) continue; // dark unlit cabin for realism
      const wx = cx + k * step;
      if (wx >= size - 4) break;
      const ww = 2 + Math.floor(rand() * 2);
      const wh = 2;

      const color = isCyanCluster
        ? rand() < 0.5
          ? '#7cecff'
          : '#bff8ff'
        : rand() < 0.65
          ? '#ffe8bd'
          : '#ffd285';

      eCtx.fillStyle = color;
      eCtx.fillRect(wx, cy, ww, wh);
      aCtx.fillStyle = color;
      aCtx.fillRect(wx, cy, ww, wh);
    }
  }

  // Bright cyan hangar / sensor bay slits along the trench rows
  for (const trenchRow of [3, 8, 13]) {
    const ty = trenchRow * bandH + bandH * 0.42;
    for (let i = 0; i < 6; i++) {
      const tx = 30 + Math.floor(rand() * (size - 100));
      const tw = 16 + Math.floor(rand() * 22);
      eCtx.fillStyle = '#5ee2ff';
      eCtx.fillRect(tx, ty, tw, 4);
      aCtx.fillStyle = '#8ef0ff';
      aCtx.fillRect(tx, ty, tw, 4);
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);

  map.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  for (const tex of [map, bumpMap, emissiveMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }

  return { map, bumpMap, emissiveMap };
}
