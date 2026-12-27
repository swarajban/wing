import * as THREE from 'three';

export interface OrbitalArena {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  sunLight: THREE.DirectionalLight;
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

const STAR_COUNT = 3600;
const DUST_COUNT = 320;
const DUST_BOX_SIZE = 220;
const DUST_HALF_BOX = DUST_BOX_SIZE * 0.5;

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

/** Creates a pitch-black obsidian deep-space sky dome with tight golden-amber solar corona glow. */
function createSpaceSkyDome(sunDirection: THREE.Vector3): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(7800, 40, 28);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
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
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise3(p);
          p = p * 2.07 + vec3(17.1, 31.7, 11.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);

        // True IMAX pitch-black obsidian void so stars, horizon rim, and metallic ships pop
        vec3 col = vec3(0.001, 0.002, 0.005);

        // Whisper-subtle cosmic dust band (kept ultra-dark so deep space remains pitch-black obsidian)
        vec3 bandNormal = normalize(vec3(-0.34, 0.82, 0.46));
        float bandDist = abs(dot(dir, bandNormal));
        float bandMask = exp(-bandDist * bandDist * 20.0);

        float n1 = fbm(dir * 3.6 + vec3(2.1, -1.3, 0.7));
        float n2 = fbm(dir * 8.2 - vec3(4.2, 1.9, 3.1));
        float dustLane = smoothstep(0.46, 0.78, n1);
        float darkRift = smoothstep(0.46, 0.78, n2);

        vec3 faintIndigo = vec3(0.006, 0.011, 0.024) * bandMask * dustLane;
        float riftCarve = 1.0 - darkRift * bandMask * 0.72;
        col += faintIndigo * riftCarve;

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

/** Creates 3600 crisp pinpoint 3D stars with realistic stellar color temperatures. */
function createStarfield(): { points: THREE.Points; material: THREE.ShaderMaterial } {
  const rand = createSeededRandom(133742);
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  const sizes = new Float32Array(STAR_COUNT);
  const phases = new Float32Array(STAR_COUNT);

  const bandNormal = new THREE.Vector3(-0.34, 0.82, 0.46).normalize();
  const tempDir = new THREE.Vector3();
  const palette = [
    new THREE.Color(0xb4d8ff), // cool ice-blue
    new THREE.Color(0xd8ecff), // pale white-blue
    new THREE.Color(0xffffff), // pure crisp white
    new THREE.Color(0xfff4e2), // soft solar white
    new THREE.Color(0xffdfa8), // warm amber-gold
  ];

  for (let i = 0; i < STAR_COUNT; i++) {
    const onBand = i < STAR_COUNT * 0.34;
    let x = 0;
    let y = 0;
    let z = 0;

    if (onBand) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const u = rand() * 2 - 1;
        const theta = rand() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u);
        tempDir.set(s * Math.cos(theta), u, s * Math.sin(theta));
        if (Math.abs(tempDir.dot(bandNormal)) < 0.25) {
          break;
        }
      }
      x = tempDir.x;
      y = tempDir.y;
      z = tempDir.z;
    } else {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      x = s * Math.cos(theta);
      y = u;
      z = s * Math.sin(theta);
    }

    const radius = 6000 + rand() * 1400;
    positions[i * 3] = x * radius;
    positions[i * 3 + 1] = y * radius;
    positions[i * 3 + 2] = z * radius;

    const pick = rand();
    const color =
      pick < 0.2
        ? palette[0]
        : pick < 0.44
          ? palette[1]
          : pick < 0.78
            ? palette[2]
            : pick < 0.91
              ? palette[3]
              : palette[4];

    const brightness = 0.52 + Math.pow(rand(), 1.9) * 0.48;
    colors[i * 3] = color.r * brightness;
    colors[i * 3 + 1] = color.g * brightness;
    colors[i * 3 + 2] = color.b * brightness;

    // Fine 70mm astrophotography pinpoint distribution
    const sizeRoll = rand();
    sizes[i] = sizeRoll > 0.972 ? 3.1 + rand() * 1.7 : 0.95 + Math.pow(sizeRoll, 2.7) * 1.85;
    phases[i] = rand() * Math.PI * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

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
      uniform float uTime;
      uniform float uPixelRatio;
      varying vec3 vColor;
      varying float vTwinkle;

      void main() {
        vColor = aColor;
        vTwinkle = 0.88 + 0.12 * sin(uTime * 1.3 + aPhase);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vTwinkle;

      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float d2 = dot(c, c);
        if (d2 > 0.25) discard;
        float core = exp(-d2 * 30.0);
        float halo = exp(-d2 * 9.5) * 0.36;
        float alpha = clamp((core + halo) * vTwinkle, 0.0, 1.0);
        gl_FragColor = vec4(vColor * (1.05 + core * 0.55), alpha);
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
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * pNoise3(p);
      p = p * 2.07 + vec3(11.3, -7.1, 5.7);
      a *= 0.49;
    }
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

  // Fast 3-octave ridged multi-fractal for razor-sharp tectonic mountain spines, fjord ridges & cloud striations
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

  // Evaluates a distortion-free 3D tangent-plane spiral hurricane eye, convective striations & cirrus outflow on unit sphere P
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
    float turbMacro = pFbm3(sp * 36.0 + vec3(2.4, -1.7, 3.1));
    float turbFine = pFbm3(sp * 96.0 + vec3(-4.1, 3.2, -1.8));
    // High-frequency convective cloud-wall striations & filamentous cirrus bands (140 + 320 Hz, AA-gated)
    float stria140 = pNoise3(sp * 142.0 + vec3(1.8, -3.4, 2.2));
    float stria320 = pNoise3(sp * 320.0 + vec3(-5.2, 2.7, -4.1));
    float striaWave = (stria140 - 0.5) * 0.55 * pxScale + (stria320 - 0.5) * 0.36 * pxFine;

    float theta = atan(ry, rx) + (turbMacro - 0.5) * 1.55 + striaWave * 0.28;
    float logR = log(rn + 0.034) + (turbFine - 0.5) * 0.22 + (stria140 - 0.5) * 0.06 * pxScale;
    float dir = sign(spin);

    float armsA = 0.5 + 0.5 * sin(theta * 2.0 - logR * 4.8 * dir);
    float armsB = 0.5 + 0.5 * sin(theta * 3.0 - logR * 8.2 * dir + 1.3);
    float armsC = 0.5 + 0.5 * sin(theta * 5.0 - logR * 14.5 * dir + turbFine * 2.2);
    float arms = pow(clamp(armsA * 0.56 + armsB * 0.30 + armsC * 0.14 * pxScale, 0.0, 1.0), 1.38);

    // Razor-crisp dark-teal ocean eye clarity framed by a dense convective eyewall collar
    float eyeMask = smoothstep(
      eyeRatio * 0.66,
      eyeRatio * 1.24,
      rn + (turbMacro - 0.5) * 0.020 + (stria140 - 0.5) * 0.008 * pxScale
    );
    float eyeDist = (rn - eyeRatio * 1.26) / (eyeRatio * 0.72);
    float eyewall =
      exp(-(eyeDist * eyeDist)) *
      (0.76 + 0.34 * turbFine + striaWave * 0.65);

    // Crisp outer filamentous cirrus outflow wisps streaming off the cyclone skirt
    float outflowMask = smoothstep(0.32, 0.88, rn) * pow(invR, 0.55);
    float outflowWisp =
      pow(clamp(armsC * 0.65 + (1.0 - abs(stria140 * 2.0 - 1.0)) * 0.45, 0.0, 1.0), 1.8) *
      outflowMask * (0.28 + 0.24 * pxScale);

    float cloudBreakup = smoothstep(0.24, 0.76, turbMacro * 0.50 + turbFine * 0.50 + striaWave * 0.45);
    float density =
      (eyewall * 0.96 +
       pow(invR, 0.70) * (0.14 + 0.86 * arms) * (0.26 + 0.96 * cloudBreakup) +
       outflowWisp) * eyeMask;
    return vec2(clamp(density, 0.0, 1.0), eyeMask);
  }

  // Shared 3D orbital cloud density field (evaluated by both the volumetric cloud deck and surface drop-shadows)
  float evalOrbitalCloud(vec3 p, float time, float pxScale, float pxFine) {
    // Gentle atmospheric super-rotation drift along orbital wind vector
    float drift = time * 0.00055;
    float cd = cos(drift);
    float sd = sin(drift);
    vec3 q = vec3(p.x * cd - p.z * sd, p.y, p.x * sd + p.z * cd);

    // Hero swirling hurricane right beneath the VX-9 Valkyrie's right wing (matching reference art!)
    vec2 cyc1 = evalCyclone(q, normalize(vec3(0.072, 0.992, 0.098)), 0.076, 8.6, 0.095, pxScale, pxFine);
    // Secondary swirling horizon storm on left-forward limb
    vec2 cyc2 = evalCyclone(q, normalize(vec3(-0.185, 0.974, -0.105)), 0.088, -7.4, 0.10, pxScale, pxFine);
    // Distant right-horizon cyclone
    vec2 cyc3 = evalCyclone(q, normalize(vec3(0.24, 0.955, -0.17)), 0.082, 7.0, 0.095, pxScale, pxFine);

    float vortex = max(cyc1.x, max(cyc2.x * 0.92, cyc3.x * 0.88));
    float eyeCarve = min(cyc1.y, min(cyc2.y, cyc3.y));

    // Fast 2-octave macro domain warp so cumulus banks twist organically without wasting ALU
    vec3 warp = vec3(
      pFbm2(q * 14.0 + vec3(4.1, -2.3, 1.7)),
      pFbm2(q * 14.0 + vec3(-3.2, 5.4, -2.8)),
      pFbm2(q * 14.0 + vec3(1.9, -4.1, 6.2))
    ) - 0.5;

    float macroBanks = pFbm3(q * 18.0 + warp * 1.15);
    float cumulusTurrets = pFbm5(q * 46.0 + warp * 1.65);

    // High-frequency puffy cumulus turret cells (95 + 220 + 460 Hz, zero-mean AA-gated so distant limb never shimmers)
    float cell95 = pNoise3(q * 95.0 + warp * 2.05);
    float cell220 = pNoise3(q * 220.0 + warp * 2.55);
    float cell460 = pNoise3(q * 460.0 + warp * 3.05);
    float billow95 = (smoothstep(0.18, 0.86, cell95) - 0.5) * 0.165 * pxScale;
    float billow220 = (smoothstep(0.20, 0.84, cell220) - 0.5) * 0.110 * pxFine;
    float billow460 = (cell460 - 0.5) * 0.068 * pxFine;

    float rawCumulus = macroBanks * 0.54 + cumulusTurrets * 0.36 + 0.05 + billow95 + billow220 + billow460;
    float cumulusMask = smoothstep(0.492, 0.682, rawCumulus) * eyeCarve;

    // Crisp filamentous high-altitude cirrus streaks
    float cirrusBase = pFbm3(vec3(q.x * 38.0 + warp.z * 2.4, q.y * 74.0, q.z * 26.0 - warp.x * 2.2));
    float cirrusWisp = (1.0 - abs(pNoise3(vec3(q.x * 135.0 + warp.z * 3.1, q.y * 230.0, q.z * 92.0)) * 2.0 - 1.0));
    float cirrus = cirrusBase + (cirrusWisp - 0.5) * 0.16 * pxScale;
    float cirrusMask = smoothstep(0.565, 0.785, cirrus) * 0.38 * eyeCarve;

    return clamp(max(max(cumulusMask, cirrusMask), vortex * 0.97), 0.0, 1.0);
  }
`;

/**
 * Builds the colossal sunlit orbital planet using infinite-resolution procedural GPU GLSL shaders:
 * - Razor-sharp 4K satellite continents, fjord coastlines, turquoise coral shelves, braided river deltas & ridged mountain ranges
 * - Anti-aliased micro-wave golden-champagne ocean solar glint (bloom-safe, zero white mirror ball)
 * - True projected 3D cloud drop-shadows cast directly onto the ocean and landmasses below
 * - Sculptural sunlit billowing cumulus cloud deck & hyper-crisp swirling hurricane eye under the right wing
 * - Razor-thin bloom-safe azure/golden Fresnel horizon atmosphere
 */
function createPlanetSystem(sunDirection: THREE.Vector3): {
  planetGroup: THREE.Group;
  surfaceMat: THREE.ShaderMaterial;
  cloudMat: THREE.ShaderMaterial;
} {
  const planetGroup = new THREE.Group();
  planetGroup.position.copy(PLANET_CENTER);

  // 1. Infinite-resolution 4K GPU procedural planetary surface (continents, ridged mountains, reefs, ocean glint, cloud shadows)
  const surfaceGeo = new THREE.SphereGeometry(PLANET_RADIUS, 128, 84);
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

        // Screen-space derivative anti-aliasing keeps low-orbit terrain 4K-sharp with zero distant horizon moire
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

        // Tiny offshore archipelago island chains hugging continental shelves
        float shelfBand = smoothstep(0.472, 0.520, baseElev) * (1.0 - smoothstep(0.525, 0.548, baseElev));
        float islandChain = pRidged3(P * 124.0 + cWarp * 2.2);
        float archipelagoBoost = smoothstep(0.54, 0.84, islandChain) * shelfBand * 0.044 * (0.40 + 0.60 * pxScale180);

        float elev = baseElev + archipelagoBoost;

        // Carve an expansive sunlit ocean bay directly under the hero hurricane on the right
        float bayDist = length(P - normalize(vec3(0.065, 0.992, 0.095)));
        elev -= smoothstep(0.11, 0.02, bayDist) * 0.11;

        float seaLevel = 0.526;
        float isLand = smoothstep(seaLevel - 0.0025, seaLevel + 0.0035, elev);
        float oceanMask = 1.0 - isLand;

        // Sculpt mountain spine relief across continent interiors
        float inlandMask = smoothstep(seaLevel + 0.006, seaLevel + 0.072, elev);
        float mtnRelief = (mountainBelt * 0.60 + ridgeSpurs * 0.28 + microRidges * 0.12) * inlandMask;
        float elevWithMtn = elev + mtnRelief * 0.14;

        // Deep pelagic teal-indigo ocean -> crisp turquoise coral-shelf gradients & coastal surf shoals
        float depth = clamp((seaLevel - elev) / 0.175, 0.0, 1.0);
        float midShelf = pow(1.0 - depth, 2.2);
        float coralShelf = pow(1.0 - depth, 5.2);
        float reefPattern = smoothstep(0.30, 0.80, fineCoast * 0.52 + microCoast * 0.48);

        vec3 abyssOcean = vec3(0.022, 0.060, 0.098);
        vec3 deepOcean = vec3(0.038, 0.098, 0.145);
        vec3 midOcean = vec3(0.064, 0.168, 0.218);
        vec3 turquoiseReef = vec3(0.112, 0.358, 0.378);
        vec3 cyanShoal = vec3(0.185, 0.468, 0.455);

        vec3 oceanAlbedo = mix(abyssOcean, deepOcean, smoothstep(0.86, 0.34, depth));
        oceanAlbedo = mix(oceanAlbedo, midOcean, midShelf * 0.84);
        oceanAlbedo = mix(oceanAlbedo, turquoiseReef, coralShelf * (0.56 + 0.44 * reefPattern));
        oceanAlbedo = mix(oceanAlbedo, cyanShoal, coralShelf * coralShelf * reefPattern * 0.66);

        // Razor-crisp bright turquoise shoreline shallow rim hugging fjords & tiny islands
        float shoreShoal = smoothstep(0.011, 0.0, max(seaLevel - elev, 0.0)) * oceanMask;
        oceanAlbedo = mix(oceanAlbedo, vec3(0.45, 0.65, 0.67), shoreShoal * (0.34 + 0.46 * microCoast) * pxScale180);

        // Rich fine 4K land biomes: emerald-olive coastal forests, warm ochre plateaus, braided river deltas & alpine rock
        float hNorm = clamp((elevWithMtn - seaLevel) / 0.28, 0.0, 1.0);
        float arid = smoothstep(0.34, 0.70, pFbm3(P * 22.0 + vec3(-5.1, 2.3, 4.0)));

        // Dendritic canyon valleys & pale braided river deltas near lowlands
        float riverChannel = 1.0 - smoothstep(0.06, 0.24, abs(pNoise3(P * 68.0 + cWarp * 1.9) - 0.5) * 2.0);
        float riverDelta = riverChannel * smoothstep(0.32, 0.02, hNorm) * isLand * (0.42 + 0.58 * pxScale180);

        vec3 deepForest = vec3(0.088, 0.138, 0.090);
        vec3 oliveCanopy = vec3(0.182, 0.215, 0.132);
        vec3 lushLand = mix(deepForest, oliveCanopy, clamp(fineCoast * 0.62 + microCoast * 0.38, 0.0, 1.0));

        vec3 sandstone = vec3(0.360, 0.284, 0.186);
        vec3 paleOchre = vec3(0.510, 0.422, 0.295);
        vec3 dryLand = mix(sandstone, paleOchre, clamp(mountainBelt * 0.52 + grain380 * 0.48, 0.0, 1.0));

        vec3 landAlbedo = mix(lushLand, dryLand, arid);
        landAlbedo = mix(landAlbedo, vec3(0.24, 0.32, 0.25), riverDelta * 0.44 * (1.0 - arid * 0.55));
        landAlbedo = mix(landAlbedo, vec3(0.48, 0.42, 0.31), riverDelta * 0.34 * arid);

        // Pale warm coastal sandbars & beaches
        float shoreLine = smoothstep(0.044, 0.0, hNorm) * isLand;
        landAlbedo = mix(landAlbedo, vec3(0.56, 0.49, 0.35), shoreLine * (0.36 + 0.32 * microCoast));

        // Exposed granite-slate mountain spines & crisp high-altitude scree/snow crests
        float alpineRock = smoothstep(0.36, 0.74, hNorm) * smoothstep(0.30, 0.72, mountainBelt * 0.64 + ridgeSpurs * 0.36);
        landAlbedo = mix(landAlbedo, vec3(0.43, 0.40, 0.36), alpineRock * 0.66);
        float snowCrest = smoothstep(0.76, 0.94, hNorm + (ridgeSpurs - 0.5) * 0.18) * (1.0 - arid * 0.64);
        landAlbedo = mix(landAlbedo, vec3(0.78, 0.80, 0.82), snowCrest * 0.52);

        // Fine 4K mineral & forest-canopy micro-grain (380 + 780 Hz, zero-mean AA-attenuated)
        float landGrain =
          (grain380 - 0.5) * 0.22 * pxScale380 +
          (grain780 - 0.5) * 0.15 * pxScale780;
        landAlbedo *= (1.0 + landGrain);

        // Razor-crisp directional mountain & valley shading:
        // 1) Finite-difference elevation gradient along tangent sunlight vector tL (crisp leeward shadows, zero quad artifacts)
        vec3 tL = normalize(L - N * dot(L, N) + vec3(1e-5));
        float sunEps = max(0.00055, fw * 1.30);
        vec3 pSun = normalize(P + tL * sunEps);
        float mtnSun =
          pRidged3(pSun * 32.0 + cWarp * 1.45 + vec3(-2.4, 3.8, 1.9)) * 0.60 +
          pRidged3(pSun * 96.0 + cWarp * 1.85) * 0.28;
        float coastSun = mix(0.5, pNoise3(pSun * 190.0 + cWarp * 2.4), pxScale180);
        float macroSlope =
          ((mountainBelt * 0.60 + ridgeSpurs * 0.28) - mtnSun) * inlandMask * 2.75 +
          (microCoast - coastSun) * 0.30 * pxScale180;

        // 2) Screen-space derivative micro-normal perturbation from full 4K elevation field
        vec3 dPosX = dFdx(vWorldPos);
        vec3 dPosY = dFdy(vWorldPos);
        float dElevX = dFdx(elevWithMtn);
        float dElevY = dFdy(elevWithMtn);
        vec3 r1 = cross(dPosY, N);
        vec3 r2 = cross(N, dPosX);
        float det = dot(dPosX, r1);
        float detSign = det >= 0.0 ? 1.0 : -1.0;
        vec3 surfGrad = (r1 * dElevX + r2 * dElevY) / (abs(det) + 1e-4) * detSign;
        float microSlope = clamp(dot(-surfGrad, L) * 16.0 * pxScale380, -0.22, 0.26);

        float topoShade = clamp(1.0 + (macroSlope + microSlope) * isLand, 0.44, 1.54);

        vec3 baseAlbedo = mix(oceanAlbedo, landAlbedo, isLand);

        // Projected 3D floating cloud drop-shadow cast along -uSunDir onto the ocean & continents below!
        vec3 shadowSampleP = normalize(P + L * 0.0058);
        float cloudShadow = evalOrbitalCloud(shadowSampleP, uTime, pxScale180 * 0.85, pxScale380 * 0.55);
        float shadowFactor = 1.0 - smoothstep(0.06, 0.84, cloudShadow) * 0.58;

        // Physically grounded orbital sunlight + soft atmospheric terminator wrap
        float ndotl = dot(N, L);
        float sunDiff = smoothstep(-0.14, 0.82, ndotl) * topoShade;
        float daySide = smoothstep(-0.18, 0.35, ndotl);
        vec3 sunColor = vec3(1.0, 0.92, 0.78);
        vec3 ambientColor = vec3(0.055, 0.11, 0.165);

        vec3 litSurface = baseAlbedo * (ambientColor + sunColor * sunDiff * 1.42 * shadowFactor);

        // Shimmering micro-wave golden-champagne ocean solar glint (320 + 680 Hz capillary glitter, bloom-safe!)
        vec3 H = normalize(L + V);
        float waveNoise = pFbm3(P * 125.0 + vec3(uTime * 0.032, 0.0, -uTime * 0.022));
        float capWaveA = pNoise3(P * 320.0 + vec3(uTime * 0.065, -uTime * 0.030, uTime * 0.045));
        float capWaveB = pNoise3(P * 680.0 - vec3(uTime * 0.095, uTime * 0.040, -uTime * 0.075));
        float capPerturb =
          (capWaveA - 0.5) * 0.055 * pxScale380 +
          (capWaveB - 0.5) * 0.042 * pxScale780;

        float ndoth = clamp(dot(N, H) + (waveNoise - 0.5) * 0.058 + capPerturb, 0.0, 1.0);
        float broadGlint = pow(ndoth, 20.0) * 0.44;
        float tightGlint = pow(ndoth, 110.0) * (0.42 + 0.34 * capWaveA * pxScale380);
        float glitterPeak = smoothstep(0.56, 0.92, capWaveA * 0.55 + capWaveB * 0.45);
        float microGlitter = pow(ndoth, 260.0) * (0.34 + 0.86 * glitterPeak) * pxScale380;

        vec3 glintCol =
          (vec3(1.0, 0.84, 0.58) * broadGlint +
           vec3(1.0, 0.90, 0.70) * tightGlint +
           vec3(1.0, 0.95, 0.84) * microGlitter) *
          oceanMask * daySide * shadowFactor;

        litSurface += glintCol;

        // Orbital Rayleigh aerial perspective haze gently tinting distant horizon curve
        float viewDot = clamp(dot(N, V), 0.0, 1.0);
        float horizonHaze = pow(1.0 - viewDot, 3.0) * daySide;
        float sunForward = pow(clamp(dot(-V, L), 0.0, 1.0), 4.0);
        vec3 hazeColor = mix(vec3(0.28, 0.54, 0.76), vec3(0.86, 0.72, 0.50), sunForward * 0.62);
        litSurface = mix(litSurface, hazeColor, clamp(horizonHaze * 0.58, 0.0, 0.62));

        // Keep strictly below bloom threshold (1.18) so the ocean glints gold without white bloom blotches
        litSurface = min(litSurface, vec3(0.96));
        gl_FragColor = vec4(litSurface, 1.0);
      }
    `,
  });
  const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
  surfaceMesh.renderOrder = 0;
  planetGroup.add(surfaceMesh);

  // 2. Volumetric-feel sunlit billowing 4K orbital cloud deck + swirling hero hurricane eye (radius 4226)
  const cloudGeo = new THREE.SphereGeometry(PLANET_RADIUS + 26, 112, 72);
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

        float density = evalOrbitalCloud(P, uTime, pxScale180, pxScale380);
        if (density < 0.015) discard;

        // Sharp directional cumulus turret volumetric shading along tangent sun direction tL
        vec3 tL = normalize(L - N * dot(L, N) + vec3(1e-5));
        float sunStep = mix(0.0013, 0.0026, 1.0 - pxScale180);
        float sunSample = evalOrbitalCloud(normalize(P + tL * sunStep), uTime, pxScale180 * 0.85, pxScale380 * 0.65);
        float slopeLight = clamp(0.58 + (density - sunSample) * 1.95, 0.18, 1.26);

        float ndotl = dot(N, L);
        float daySide = smoothstep(-0.18, 0.42, ndotl);
        float terminator = smoothstep(-0.16, 0.14, ndotl) * (1.0 - smoothstep(0.14, 0.48, ndotl));
        float sunForward = pow(clamp(dot(-V, L), 0.0, 1.0), 3.8);

        // Crisp warm-ivory sunlit turret tops vs cool steel-blue shadowed sides
        vec3 cloudLit = mix(
          vec3(0.95, 0.94, 0.91),
          vec3(1.00, 0.87, 0.68),
          clamp(terminator * 0.55 + sunForward * 0.45, 0.0, 0.82)
        );
        vec3 cloudShadowCol = vec3(0.22, 0.32, 0.45);

        vec3 col = mix(cloudShadowCol, cloudLit, clamp(slopeLight * (0.24 + 0.76 * daySide), 0.0, 1.0));
        // Subtle sunlit silver-lining boost on dense crisp cumulus turret peaks
        float turretHighlight = smoothstep(0.72, 1.22, slopeLight) * smoothstep(0.45, 0.92, density) * daySide;
        col += vec3(0.12, 0.11, 0.09) * turretHighlight;

        // Soft orbital horizon integration
        float viewDot = clamp(dot(N, V), 0.0, 1.0);
        float limbFade = smoothstep(0.02, 0.18, viewDot);
        float alpha = clamp(density * 0.95 * limbFade, 0.0, 0.95);

        // Strictly bloom-safe so swirling clouds retain crisp volumetric sculptural contrast
        col = min(col * (0.14 + 0.86 * daySide), vec3(0.94));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.renderOrder = 2;
  planetGroup.add(cloudMesh);

  // 4. Inner FrontSide razor-thin atmospheric limb glaze (strictly capped below bloom threshold <= 0.65)
  const innerAtmoGeo = new THREE.SphereGeometry(PLANET_RADIUS + 34, 96, 64);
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
  const outerAtmoGeo = new THREE.SphereGeometry(PLANET_RADIUS + 82, 96, 64);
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

  return {
    group,
    sunDirection,
    sunLight,
    update,
  };
}
