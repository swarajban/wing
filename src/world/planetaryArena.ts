import * as THREE from 'three';

export interface PlanetaryArena {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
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
 * Generates procedurally striated coastal cliff albedo + bump maps:
 * layered weathered volcanic basalt, warm sunlit sandstone strata, mineral veins,
 * and fine vertical basalt fracture lines for intense peripheral ground-rush parallax.
 */
function createCliffMaps(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 512;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const rand = createSeededRandom(440917);

  if (aCtx && bCtx) {
    // Base weathered sandstone-basalt midtone
    aCtx.fillStyle = '#5c554e';
    aCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    // Horizontal & gently undulating sedimentary/volcanic strata bands
    const strataPalette = [
      '#2d333b', // dark volcanic basalt
      '#3f444c', // slate basalt
      '#6c5848', // weathered umber rock
      '#947154', // warm coastal sandstone
      '#b38b67', // sunlit golden ochre strata
      '#4a4744', // iron-rich shale
      '#7c6654', // terracotta canyon band
      '#c2ab90', // pale limestone vein
    ];

    let y = 0;
    while (y < size) {
      const bandH = 6 + Math.floor(rand() * 26);
      const col = strataPalette[Math.floor(rand() * strataPalette.length)];
      const bumpVal = 72 + Math.floor(rand() * 125);
      const waveAmp = 1.5 + rand() * 4.5;
      const waveFreq = (1 + Math.floor(rand() * 3)) * ((Math.PI * 2) / size);
      const wavePhase = rand() * Math.PI * 2;

      aCtx.fillStyle = col;
      bCtx.fillStyle = `rgb(${bumpVal},${bumpVal},${bumpVal})`;

      aCtx.beginPath();
      bCtx.beginPath();
      aCtx.moveTo(0, y);
      bCtx.moveTo(0, y);
      for (let x = 0; x <= size; x += 16) {
        const wy = y + Math.sin(x * waveFreq + wavePhase) * waveAmp;
        aCtx.lineTo(x, wy);
        bCtx.lineTo(x, wy);
      }
      for (let x = size; x >= 0; x -= 16) {
        const wy = y + bandH + Math.sin(x * waveFreq + wavePhase + 0.35) * waveAmp;
        aCtx.lineTo(x, wy);
        bCtx.lineTo(x, wy);
      }
      aCtx.closePath();
      bCtx.closePath();
      aCtx.fill();
      bCtx.fill();

      // Dark crevice shadow line between major strata ledges
      aCtx.strokeStyle = 'rgba(18, 20, 26, 0.42)';
      aCtx.lineWidth = 1.5 + rand() * 1.5;
      aCtx.beginPath();
      for (let x = 0; x <= size; x += 16) {
        const wy = y + Math.sin(x * waveFreq + wavePhase) * waveAmp;
        if (x === 0) aCtx.moveTo(x, wy);
        else aCtx.lineTo(x, wy);
      }
      aCtx.stroke();

      bCtx.strokeStyle = 'rgba(22, 22, 22, 0.72)';
      bCtx.lineWidth = 2.0;
      bCtx.beginPath();
      for (let x = 0; x <= size; x += 16) {
        const wy = y + Math.sin(x * waveFreq + wavePhase) * waveAmp;
        if (x === 0) bCtx.moveTo(x, wy);
        else bCtx.lineTo(x, wy);
      }
      bCtx.stroke();

      y += bandH;
    }

    // Fine vertical columnar basalt fractures & erosion streaks
    for (let i = 0; i < 160; i++) {
      const fx = rand() * size;
      const fy = rand() * size;
      const fh = 26 + rand() * 110;
      const fw = 1 + rand() * 2.2;
      const dark = rand() > 0.32;

      aCtx.fillStyle = dark ? 'rgba(20, 24, 30, 0.28)' : 'rgba(232, 206, 174, 0.16)';
      aCtx.fillRect(fx, fy, fw, fh);

      bCtx.fillStyle = dark ? 'rgba(30, 30, 30, 0.45)' : 'rgba(220, 220, 220, 0.35)';
      bCtx.fillRect(fx, fy, fw, fh);
    }

    // Fine mineral grain speckles for crisp close-range flyby sharpness
    for (let i = 0; i < 900; i++) {
      const gx = rand() * size;
      const gy = rand() * size;
      const gs = 1.2 + rand() * 3.2;
      const bright = rand() > 0.5;
      aCtx.fillStyle = bright ? 'rgba(228, 205, 178, 0.12)' : 'rgba(22, 24, 30, 0.14)';
      aCtx.fillRect(gx, gy, gs, gs * 0.7);
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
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
 * multi-octave animated wave normals, turquoise subsurface scatter, Fresnel sky
 * reflections, shimmering golden-white solar glint track, whitecap flecks, and
 * seamless horizon fog blending directly into the sky dome.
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

      // Fast smooth 2D value noise for bathymetry variation & foam breakup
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

      // Evaluates a 5-octave directional ocean wave normal + crest height in world XZ
      vec4 sampleOceanWaves(vec2 p, float t, float detailFade) {
        vec2 grad = vec2(0.0);
        float crest = 0.0;

        // Swell 1 (broad coastal groundswell)
        vec2 d1 = vec2(0.84, 0.54);
        float ph1 = dot(p, d1) * 0.042 + t * 1.15;
        float s1 = sin(ph1);
        float c1 = cos(ph1);
        grad += d1 * (c1 * 0.068);
        crest += s1 * 0.34;

        // Swell 2 (cross-swell)
        vec2 d2 = vec2(-0.56, 0.83);
        float ph2 = dot(p, d2) * 0.074 - t * 1.48;
        float s2 = sin(ph2);
        float c2 = cos(ph2);
        grad += d2 * (c2 * 0.062);
        crest += s2 * 0.28;

        // Chop 3 (mid wind waves)
        vec2 d3 = vec2(0.32, -0.95);
        float ph3 = dot(p, d3) * 0.145 + t * 2.15 + s1 * 0.55;
        float s3 = sin(ph3);
        float c3 = cos(ph3);
        grad += d3 * (c3 * 0.068 * mix(0.45, 1.0, detailFade));
        crest += s3 * 0.22;

        // Crisp ripples 4 & 5 (high-speed surface texture, attenuated smoothly at distance)
        vec2 d4 = vec2(-0.91, -0.41);
        float ph4 = dot(p, d4) * 0.31 - t * 3.1 + s2 * 0.45;
        grad += d4 * (cos(ph4) * 0.064 * detailFade);
        crest += sin(ph4) * 0.16 * detailFade;

        vec2 d5 = vec2(0.67, -0.74);
        float ph5 = dot(p, d5) * 0.62 + t * 4.25;
        grad += d5 * (cos(ph5) * 0.048 * detailFade * detailFade);

        vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
        return vec4(N, crest);
      }

      void main() {
        vec3 toCam = cameraPosition - vWorldPos;
        float dist = length(toCam);
        vec3 V = toCam / max(dist, 0.001);

        // Smooth distance attenuation prevents distant ripple aliasing on mobile displays
        float detailFade = 1.0 / (1.0 + dist * 0.0019);
        vec4 wave = sampleOceanWaves(vWorldPos.xz, uTime, detailFade);
        vec3 N = wave.xyz;
        float crest = wave.w;

        // Bathymetry variation: pelagic deep sapphire shifting into luminous coastal turquoise
        float bathy = noise2(vWorldPos.xz * 0.00135 + vec2(4.2, -1.7));
        float shallowSwirl = noise2(vWorldPos.xz * 0.0038 - vec2(uTime * 0.015, 0.0));
        float turquoiseMask = smoothstep(0.28, 0.78, bathy * 0.72 + shallowSwirl * 0.28);

        vec3 deepSapphire = vec3(0.016, 0.095, 0.225);
        vec3 coastalTurquoise = vec3(0.032, 0.265, 0.375);
        vec3 waterBase = mix(deepSapphire, coastalTurquoise, turquoiseMask);

        // Translucent sunlit emerald-aqua subsurface scatter through wave crests
        float sunForward = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 3.0);
        float crestLit = clamp(crest * 0.55 + 0.45, 0.0, 1.0);
        vec3 sssColor = vec3(0.04, 0.46, 0.49) * crestLit * (0.28 + 0.72 * sunForward) * (0.45 + 0.55 * turquoiseMask);
        waterBase += sssColor * 0.58;

        // Crisp Schlick Fresnel reflection of the golden-hour coastal sky gradient
        float ndv = max(dot(N, V), 0.0);
        float fresnel = 0.025 + 0.975 * pow(1.0 - ndv, 4.6);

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
        vec3 skyRefl = mix(vec3(0.36, 0.65, 0.84), vec3(0.06, 0.20, 0.49), smoothstep(0.05, 0.68, rh));
        skyRefl = mix(skyRefl, horizonCol, exp(-rh * 7.5) * 0.88);

        vec3 col = mix(waterBase, skyRefl, clamp(fresnel * 0.92, 0.0, 0.94));

        // Dual-lobe shimmering golden-white solar specular glint track across the waves
        vec3 H = normalize(uSunDir + V);
        float ndh = max(dot(N, H), 0.0);
        float glitter = pow(ndh, 360.0) * (1.85 + 1.25 * detailFade);
        float sunSheen = pow(ndh, 32.0) * 0.36;
        col += vec3(1.28, 1.14, 0.88) * glitter + vec3(1.0, 0.78, 0.46) * sunSheen;

        // Subtle wind-driven sea-foam whitecaps on wave crests
        float foamNoise = noise2(vWorldPos.xz * 0.085 + vec2(uTime * 0.45, -uTime * 0.32));
        float whitecap = smoothstep(0.56, 0.90, crest * 0.72 + foamNoise * 0.58) * smoothstep(2400.0, 160.0, dist);
        col = mix(col, vec3(0.92, 0.96, 0.99), whitecap * 0.36);

        // Seamless distance atmospheric horizon fog matching the sky dome horizon exactly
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
 * Builds a single-draw-call instanced surf-foam & shallow-turquoise shoal ring layer
 * right around every sea-stack, mesa, and rock arch pillar base (`y = 0.45`).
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
      varying float vPhase;
      varying float vDist;
      void main() {
        vLocal = position.xz;
        vPhase = aPhase;
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vDist = length(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vLocal;
      varying float vPhase;
      varying float vDist;

      void main() {
        float r = length(vLocal);
        if (r > 1.0 || r < 0.32) discard;

        float angle = atan(vLocal.y, vLocal.x);
        // Organic irregular surf outline so rings feel coastal, not geometric
        float wobble =
          sin(angle * 5.0 + vPhase) * 0.045 +
          cos(angle * 9.0 - vPhase * 1.3 + uTime * 0.4) * 0.025 +
          sin(angle * 14.0 + vPhase * 0.7) * 0.014;
        float rw = r + wobble;

        // Luminous shallow turquoise shoal halo around rock base
        float shoal = smoothstep(0.98, 0.56, rw) * smoothstep(0.36, 0.52, rw);

        // Expanding white breaking surf wave rings + waterline splash collar
        float wave1 = sin(rw * 24.0 - uTime * 2.5 + vPhase);
        float wave2 = sin(rw * 38.0 - uTime * 3.4 + angle * 3.0 + vPhase);
        float foamRings = smoothstep(0.42, 0.92, wave1 * 0.68 + wave2 * 0.32) * smoothstep(0.92, 0.46, rw) * smoothstep(0.37, 0.47, rw);
        float collar = smoothstep(0.60, 0.43, rw) * smoothstep(0.35, 0.43, rw);

        float foamMask = clamp(collar * 0.92 + foamRings * 0.72, 0.0, 1.0);
        float distFade = 1.0 - smoothstep(1400.0, 3200.0, vDist);

        vec3 turquoiseCol = vec3(0.11, 0.62, 0.66);
        vec3 foamCol = vec3(0.96, 0.98, 1.0);
        vec3 col = mix(turquoiseCol, foamCol, clamp(foamMask * 1.15, 0.0, 1.0));
        float alpha = clamp((shoal * 0.28 + foamMask * 0.68) * distFade, 0.0, 0.85);

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, material, instances.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const outerRadius = inst.radius * 2.15;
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
 * Creates a sculpted coastal basalt/sandstone rock formation geometry in normalized
 * unit space (`radius ~ 1`, `height 0..1` with submerged `-0.08` skirt) with baked
 * vertex colors for white sea-spray waterline, wet basalt base, and sunlit summit cap.
 */
function createRockFormationGeometry(kind: RockArchetype, seed: number): THREE.BufferGeometry {
  const rand = createSeededRandom(seed);
  const radialSegs = 16;
  const heightSegs = 11;

  // Deterministic azimuthal harmonic weights for jagged coastal cliff buttresses
  const h2Amp = 0.08 + rand() * 0.10;
  const h2Phase = rand() * Math.PI * 2;
  const h3Amp = 0.07 + rand() * 0.11;
  const h3Phase = rand() * Math.PI * 2;
  const h5Amp = 0.04 + rand() * 0.06;
  const h5Phase = rand() * Math.PI * 2;
  const leanX = (rand() - 0.5) * (kind === 'pillar' ? 0.24 : 0.1);
  const leanZ = (rand() - 0.5) * (kind === 'pillar' ? 0.24 : 0.1);

  // Per-height-ring stepped strata shelves
  const ringStep = new Float32Array(heightSegs + 1);
  for (let iy = 0; iy <= heightSegs; iy++) {
    ringStep[iy] = (rand() - 0.5) * 0.11;
  }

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

  const getWaterlineTint = (t: number, isCap: boolean): [number, number, number] => {
    if (isCap) {
      return kind === 'mesa' ? [0.98, 0.92, 0.78] : [0.92, 0.87, 0.80];
    }
    if (t < 0.045) {
      // Frothy white sea-spray & salt crust band right at waterline
      return [1.12, 1.14, 1.16];
    }
    if (t < 0.11) {
      // Wet dark wave-lashed volcanic basalt
      return [0.58, 0.61, 0.66];
    }
    if (t < 0.24) {
      return [0.80, 0.79, 0.78];
    }
    // Warm sunlit cliff strata climbing higher into golden light
    const warm = THREE.MathUtils.clamp((t - 0.24) / 0.76, 0, 1);
    return [0.92 + warm * 0.14, 0.89 + warm * 0.09, 0.85 + warm * 0.03];
  };

  for (let iy = 0; iy <= heightSegs; iy++) {
    const frac = iy / heightSegs;
    const y = iy === 0 ? -0.08 : frac;

    // Profile radius curve per archetype
    let profileR = 1.0;
    if (kind === 'spire') {
      // Flared wave-cut base -> craggy tapered spire summit
      profileR = 1.18 - Math.pow(frac, 0.78) * 0.88 + Math.sin(frac * Math.PI * 3.0) * 0.045;
    } else if (kind === 'mesa') {
      // Broad coastal skirt -> sheer terraced cliff walls -> wide flat tabletop
      const baseFlare = Math.exp(-frac * 6.5) * 0.22;
      profileR = 0.98 + baseFlare - frac * 0.14 + Math.sin(frac * Math.PI * 4.0) * 0.035;
    } else {
      // Tall slender asymmetric volcanic tooth / coastal fin
      profileR = 1.08 - Math.pow(frac, 0.95) * 0.66 + Math.sin(frac * Math.PI * 2.5) * 0.06;
    }

    if (iy > 0 && iy < heightSegs) {
      profileR += ringStep[iy];
    }

    const [cr, cg, cb] = getWaterlineTint(frac, false);

    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const ridge =
        1.0 +
        Math.cos(theta * 2 + h2Phase + frac * 0.9) * h2Amp +
        Math.cos(theta * 3 + h3Phase - frac * 1.1) * h3Amp +
        Math.sin(theta * 5 + h5Phase + frac * 1.8) * h5Amp;

      // Elongate pillars slightly into dramatic knife-edge fins
      const aspectX = kind === 'pillar' ? 1.24 : 1.0;
      const aspectZ = kind === 'pillar' ? 0.78 : 1.0;

      const rad = Math.max(0.14, profileR * ridge);
      const vx = cosT * rad * aspectX + leanX * frac;
      const vz = sinT * rad * aspectZ + leanZ * frac;
      // Add slight rugged summit tooth variation on spires/pillars
      let vy = y;
      if (iy === heightSegs && kind !== 'mesa') {
        vy += Math.cos(theta * 2 + h2Phase) * 0.055;
      }

      pushVertex(vx, vy, vz, u * 3.0, frac * 2.6, cr, cg, cb);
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

  // Cap the top cleanly (flat plateau for mesas, sculpted craggy peak for spires/pillars)
  const topRingStart = heightSegs * stride;
  const capCenterIdx = positions.length / 3;
  const [capR, capG, capB] = getWaterlineTint(1.0, true);
  const peakHeight = kind === 'mesa' ? 1.005 : kind === 'spire' ? 1.09 : 1.06;
  pushVertex(leanX, peakHeight, leanZ, 0.5, 0.5, capR, capG, capB);

  for (let ix = 0; ix < radialSegs; ix++) {
    const a = topRingStart + ix;
    const b = topRingStart + ix + 1;
    indices.push(a, capCenterIdx, b);
  }

  const indexedGeo = new THREE.BufferGeometry();
  indexedGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  indexedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  indexedGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  indexedGeo.setIndex(indices);

  // Convert to non-indexed so flatShading gives razor-sharp sunlit volcanic rock facets
  const faceted = indexedGeo.toNonIndexed();
  indexedGeo.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

/**
 * Builds the sculptural Natural Rock Arch geometry: two massive wave-cut basalt pillars
 * rising from the sea connected by a dramatic vaulted stone bridge overhead with a huge
 * open cathedral archway (`~116u` wide × `~98u` tall at unit scale) you can fly right through.
 */
function createNaturalArchGeometry(): THREE.BufferGeometry {
  const rand = createSeededRandom(778821);
  const spineSegs = 26;
  const ringSegs = 12;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const spinePts: THREE.Vector3[] = [];
  const spineTangents: THREE.Vector3[] = [];

  // Half-span center of pillars at x = +/- 84; vaulted crown rises to y = 116
  for (let i = 0; i <= spineSegs; i++) {
    const t = i / spineSegs; // 0 = left submerged foot, 0.5 = crown, 1 = right submerged foot
    const angle = Math.PI * (1 - t); // PI -> 0
    const sx = Math.cos(angle) * 84;
    // Steep coastal pillar legs curving smoothly into a soaring vaulted bridge
    const sinA = Math.sin(angle);
    const sy = -10 + Math.pow(Math.max(0, sinA), 0.62) * 128;
    const sz = Math.sin(t * Math.PI * 2) * 3.5;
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

  // Pre-roll per-station crag offsets so left/right legs look organic and asymmetrical
  const cragNoise = new Float32Array((spineSegs + 1) * (ringSegs + 1));
  for (let i = 0; i < cragNoise.length; i++) {
    cragNoise[i] = 0.86 + rand() * 0.28;
  }

  for (let i = 0; i <= spineSegs; i++) {
    const t = i / spineSegs;
    const center = spinePts[i];
    const tangent = spineTangents[i];

    // Cross-section frame in XY plane + Z thickness
    normalVec.crossVectors(tangent, zAxis).normalize();
    binormalVec.copy(zAxis);

    // Wider wave-cut bases at both feet, tapering slightly toward the rugged stone crown
    const footFactor = Math.exp(-Math.min(t, 1 - t) * 9.5);
    const crownDist = Math.abs(t - 0.5) * 2.0; // 0 at crown, 1 at feet
    const radInPlane = 17.5 + crownDist * 7.5 + footFactor * 11.5;
    const radZ = 21.0 + crownDist * 8.0 + footFactor * 11.0;

    for (let j = 0; j <= ringSegs; j++) {
      const u = j / ringSegs;
      const phi = u * Math.PI * 2;
      const cPhi = Math.cos(phi);
      const sPhi = Math.sin(phi);

      const nIdx = i * (ringSegs + 1) + (j % ringSegs);
      const crag = cragNoise[nIdx];
      // Slight flat sandstone cap along top outer crest of the arch
      const rA = radInPlane * crag;
      const rB = radZ * (0.92 + 0.16 * Math.cos(phi * 3 + i * 0.5));

      const vx = center.x + normalVec.x * cPhi * rA + binormalVec.x * sPhi * rB;
      const vy = center.y + normalVec.y * cPhi * rA + binormalVec.y * sPhi * rB;
      const vz = center.z + normalVec.z * cPhi * rA + binormalVec.z * sPhi * rB;

      // Waterline sea-spray + wet basalt base + sunlit warm sandstone span
      let cr = 0.96;
      let cg = 0.91;
      let cb = 0.84;
      if (vy < 4.5) {
        cr = 1.12;
        cg = 1.14;
        cb = 1.16;
      } else if (vy < 14.0) {
        cr = 0.62;
        cg = 0.65;
        cb = 0.69;
      } else if (vy > 118.0) {
        cr = 1.04;
        cg = 0.96;
        cb = 0.84;
      }

      positions.push(vx, vy, vz);
      uvs.push(u * 2.5, t * 7.5);
      colors.push(cr, cg, cb);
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

  const indexedGeo = new THREE.BufferGeometry();
  indexedGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  indexedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  indexedGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  indexedGeo.setIndex(indices);

  const faceted = indexedGeo.toNonIndexed();
  indexedGeo.dispose();
  faceted.computeVertexNormals();
  return faceted;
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
    bumpMap: cliffMaps.bumpMap,
    bumpScale: 2.2,
    roughness: 0.88,
    metalness: 0.06,
    vertexColors: true,
    flatShading: true,
  });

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

    rockColor.setHex(i === 1 ? 0xf2dfc8 : 0xe4d6c5);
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
    0xeadbc8, // warm sunlit coastal sandstone
    0xdcc8b2, // golden weathered cliff
    0xc9beb4, // basalt-sandstone mix
    0xbec2c8, // weathered sea-basalt
    0xe5cdb2, // warm ochre canyon rock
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
  const sunLight = new THREE.DirectionalLight(0xfff1d6, 3.2);
  sunLight.position.copy(sunDirection).multiplyScalar(1800);
  group.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(0x7cc8ff, 0x164a5e, 1.05);
  group.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0xffcc88, 0.75);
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
    getFloorHeight,
    getCanyonPushout,
    update,
  };
}
