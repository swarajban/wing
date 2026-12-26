import * as THREE from 'three';
import { createPlanetMaps } from '../ships/textures';

export interface OrbitalArena {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    boostFactor: number,
    time: number
  ): void;
}

const PLANET_RADIUS = 3800;
const PLANET_CENTER = new THREE.Vector3(220, -4080, -900);
const CRUISER_CENTER = new THREE.Vector3(0, -35, -460);

const STAR_COUNT = 3500;
const DUST_COUNT = 360;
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

/** Creates a jagged faceted rocky asteroid geometry via deterministic vertex displacement. */
function createAsteroidGeometry(seed: number, detail: number, elongation: number): THREE.BufferGeometry {
  const baseGeo = new THREE.IcosahedronGeometry(1, detail);
  const pos = baseGeo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  // Deterministic pseudo-noise directions for rocky ridges and craters
  const rand = createSeededRandom(seed);
  const ridges: Array<{ dir: THREE.Vector3; freq: number; amp: number; phase: number }> = [];
  for (let i = 0; i < 6; i++) {
    const dir = new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize();
    ridges.push({
      dir,
      freq: 2.2 + rand() * 3.8,
      amp: 0.08 + rand() * 0.14,
      phase: rand() * Math.PI * 2,
    });
  }

  const craters: Array<{ dir: THREE.Vector3; radius: number; depth: number }> = [];
  for (let i = 0; i < 4; i++) {
    craters.push({
      dir: new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize(),
      radius: 0.35 + rand() * 0.32,
      depth: 0.12 + rand() * 0.14,
    });
  }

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
        // Depressed center with a subtle raised lip near t = 0.85
        const bowl = (1 - t * t) * crater.depth;
        const rim = Math.exp(-Math.pow((t - 0.88) / 0.12, 2)) * crater.depth * 0.25;
        r -= bowl - rim;
      }
    }

    v.copy(dir).multiplyScalar(Math.max(0.45, r));
    v.x *= 1.0 + elongation * 0.35;
    v.y *= 1.0 - elongation * 0.22;
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  const faceted = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
  if (faceted !== baseGeo) {
    baseGeo.dispose();
  }
  faceted.computeVertexNormals();
  return faceted;
}

/** Creates a procedural radial glow canvas texture for the solar disc and flares. */
function createSunDiscTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size * 0.5;
    const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.11, 'rgba(255, 252, 238, 1.0)');
    grad.addColorStop(0.22, 'rgba(255, 234, 186, 0.88)');
    grad.addColorStop(0.44, 'rgba(255, 190, 115, 0.32)');
    grad.addColorStop(0.72, 'rgba(130, 185, 255, 0.08)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a crisp horizontal anamorphic lens flare streak texture. */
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

    // Horizontal cyan-gold streak
    const hGrad = ctx.createLinearGradient(0, cy, width, cy);
    hGrad.addColorStop(0.0, 'rgba(70, 175, 255, 0.0)');
    hGrad.addColorStop(0.22, 'rgba(105, 195, 255, 0.24)');
    hGrad.addColorStop(0.43, 'rgba(255, 240, 210, 0.78)');
    hGrad.addColorStop(0.5, 'rgba(255, 255, 255, 1.0)');
    hGrad.addColorStop(0.57, 'rgba(255, 240, 210, 0.78)');
    hGrad.addColorStop(0.78, 'rgba(105, 195, 255, 0.24)');
    hGrad.addColorStop(1.0, 'rgba(70, 175, 255, 0.0)');

    ctx.fillStyle = hGrad;
    ctx.fillRect(0, cy - 10, width, 20);

    // Mask vertically with a razor-sharp Gaussian falloff
    ctx.globalCompositeOperation = 'destination-in';
    const vGrad = ctx.createLinearGradient(cx, 0, cx, height);
    vGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)');
    vGrad.addColorStop(0.38, 'rgba(255, 255, 255, 0.22)');
    vGrad.addColorStop(0.48, 'rgba(255, 255, 255, 0.92)');
    vGrad.addColorStop(0.5, 'rgba(255, 255, 255, 1.0)');
    vGrad.addColorStop(0.52, 'rgba(255, 255, 255, 0.92)');
    vGrad.addColorStop(0.62, 'rgba(255, 255, 255, 0.22)');
    vGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, width, height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a deep-space sky dome with subtle realistic indigo & warm-amber cosmic dust band. */
function createSpaceSkyDome(sunDirection: THREE.Vector3): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(7600, 40, 28);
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

        // Deep obsidian void base so stars and metallic ships pop with IMAX contrast
        vec3 col = mix(vec3(0.002, 0.004, 0.010), vec3(0.006, 0.012, 0.026), clamp(dir.y * 0.5 + 0.5, 0.0, 1.0));

        // Tilted galactic dust plane
        vec3 bandNormal = normalize(vec3(-0.34, 0.82, 0.46));
        float bandDist = abs(dot(dir, bandNormal));
        float bandMask = exp(-bandDist * bandDist * 16.0);

        float n1 = fbm(dir * 3.4 + vec3(2.1, -1.3, 0.7));
        float n2 = fbm(dir * 7.8 - vec3(4.2, 1.9, 3.1));
        float dustLane = smoothstep(0.40, 0.76, n1);
        float darkRift = smoothstep(0.45, 0.78, n2);

        // Subtle deep indigo + faint warm amber cosmic dust filaments
        vec3 indigoNebula = vec3(0.022, 0.052, 0.125) * bandMask * dustLane;
        float amberCore = pow(clamp(dot(dir, normalize(vec3(0.62, 0.24, -0.75))), 0.0, 1.0), 2.8);
        vec3 amberDust = vec3(0.14, 0.082, 0.042) * bandMask * (0.3 + 0.7 * amberCore) * smoothstep(0.50, 0.78, n1 * 0.7 + n2 * 0.3);

        // Carve dark interstellar absorption lanes through the bright band
        float riftCarve = 1.0 - darkRift * bandMask * 0.68;
        col += (indigoNebula + amberDust) * riftCarve;

        // Tight solar scattering glow around the sun direction only
        float sunDot = clamp(dot(dir, uSunDir), 0.0, 1.0);
        col += vec3(0.24, 0.17, 0.10) * pow(sunDot, 28.0) * 0.38;
        col += vec3(0.05, 0.09, 0.16) * pow(sunDot, 10.0) * 0.12;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.renderOrder = -100;
  skyMesh.frustumCulled = false;
  return skyMesh;
}

/** Creates 3500 crisp multi-layered 3D stars with subtle stellar color temperatures. */
function createStarfield(): { points: THREE.Points; material: THREE.ShaderMaterial } {
  const rand = createSeededRandom(133742);
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  const sizes = new Float32Array(STAR_COUNT);
  const phases = new Float32Array(STAR_COUNT);

  const bandNormal = new THREE.Vector3(-0.34, 0.82, 0.46).normalize();
  const tempDir = new THREE.Vector3();
  const palette = [
    new THREE.Color(0xa6d2ff), // ice-blue
    new THREE.Color(0xcce7ff), // cool white-blue
    new THREE.Color(0xffffff), // pure crisp white
    new THREE.Color(0xfff4e0), // soft solar white
    new THREE.Color(0xffdba8), // warm gold
  ];

  for (let i = 0; i < STAR_COUNT; i++) {
    // Bias ~35% of stars gently toward the galactic dust plane for astronomical realism
    const onBand = i < STAR_COUNT * 0.35;
    let x = 0;
    let y = 0;
    let z = 0;

    if (onBand) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const u = rand() * 2 - 1;
        const theta = rand() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u);
        tempDir.set(s * Math.cos(theta), u, s * Math.sin(theta));
        if (Math.abs(tempDir.dot(bandNormal)) < 0.26) {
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

    const radius = 5800 + rand() * 1400;
    positions[i * 3] = x * radius;
    positions[i * 3 + 1] = y * radius;
    positions[i * 3 + 2] = z * radius;

    const pick = rand();
    const color =
      pick < 0.22
        ? palette[0]
        : pick < 0.45
          ? palette[1]
          : pick < 0.78
            ? palette[2]
            : pick < 0.91
              ? palette[3]
              : palette[4];

    const brightness = 0.58 + Math.pow(rand(), 1.8) * 0.42;
    colors[i * 3] = color.r * brightness;
    colors[i * 3 + 1] = color.g * brightness;
    colors[i * 3 + 2] = color.b * brightness;

    // Power-law size distribution: many sharp pinpoints, a handful of vivid beacon stars
    const sizeRoll = rand();
    sizes[i] = sizeRoll > 0.965 ? 3.8 + rand() * 2.2 : 1.15 + Math.pow(sizeRoll, 2.5) * 2.4;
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
        vTwinkle = 0.86 + 0.14 * sin(uTime * 1.4 + aPhase);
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
        // Crisp luminous star core with soft pinpoint halo
        float core = exp(-d2 * 26.0);
        float halo = exp(-d2 * 8.5) * 0.42;
        float alpha = clamp((core + halo) * vTwinkle, 0.0, 1.0);
        gl_FragColor = vec4(vColor * (1.1 + core * 0.6), alpha);
      }
    `,
  });

  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  return { points, material };
}

/** Builds the colossal sunlit orbital planet with gleaming oceans, cloud deck, and dual-layer GLSL Fresnel atmosphere. */
function createPlanetSystem(sunDirection: THREE.Vector3): {
  planetGroup: THREE.Group;
  surfaceMesh: THREE.Mesh;
  cloudMesh: THREE.Mesh;
} {
  const planetGroup = new THREE.Group();
  planetGroup.position.copy(PLANET_CENTER);

  const planetMaps = createPlanetMaps();

  // 1. Planetary surface sphere (gleaming oceans via roughnessMap, matte continents)
  const surfaceGeo = new THREE.SphereGeometry(PLANET_RADIUS, 96, 64);
  const surfaceMat = new THREE.MeshStandardMaterial({
    map: planetMaps.map,
    roughnessMap: planetMaps.roughnessMap,
    roughness: 1.0,
    metalness: 0.08,
  });
  const surfaceMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
  surfaceMesh.rotation.set(0.18, -0.85, 0.12);
  planetGroup.add(surfaceMesh);

  // 2. Slightly larger rotating sunlit cloud deck
  const cloudGeo = new THREE.SphereGeometry(3826, 80, 56);
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xe6eff8,
    alphaMap: planetMaps.cloudMap,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    roughness: 0.96,
    metalness: 0.0,
  });
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.rotation.set(0.14, -0.42, 0.08);
  planetGroup.add(cloudMesh);

  // 3. Inner FrontSide atmospheric Fresnel limb haze (crisp orbital horizon band)
  const innerAtmoGeo = new THREE.SphereGeometry(3842, 80, 56);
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
        float fresnel = pow(1.0 - viewDot, 5.2);

        float sunDot = dot(N, uSunDir);
        float daySide = smoothstep(-0.22, 0.45, sunDot);

        float terminatorBand = smoothstep(-0.20, 0.08, sunDot) * (1.0 - smoothstep(0.08, 0.42, sunDot));
        float sunForward = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 5.0);

        vec3 turquoise = vec3(0.08, 0.56, 0.84);
        vec3 deepAzure = vec3(0.04, 0.24, 0.68);
        vec3 goldenAmber = vec3(0.86, 0.48, 0.16);

        vec3 atmoColor = mix(deepAzure, turquoise, clamp(fresnel * 1.1 + daySide * 0.3, 0.0, 1.0));
        atmoColor = mix(atmoColor, goldenAmber, clamp(terminatorBand * 0.55 + sunForward * 0.52, 0.0, 0.78));

        float intensity = clamp(fresnel * (0.08 + 0.58 * daySide) * (1.0 + sunForward * 0.28), 0.0, 0.62);
        gl_FragColor = vec4(atmoColor * intensity, intensity);
      }
    `,
  });
  const innerAtmoMesh = new THREE.Mesh(innerAtmoGeo, innerAtmoMat);
  planetGroup.add(innerAtmoMesh);

  // 4. Outer BackSide Fresnel atmospheric scattering rim shell (radius 3888)
  // Projects a tight, luminous curving orbital horizon line into deep space without blooming out.
  const outerAtmoGeo = new THREE.SphereGeometry(3888, 80, 56);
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

        float bDot = clamp(dot(-N, V), 0.0, 1.0);
        float halo = pow(clamp(bDot / 0.22, 0.0, 1.0), 3.6) * smoothstep(0.0, 0.06, bDot);

        float sunDot = dot(N, uSunDir);
        float lit = smoothstep(-0.28, 0.45, sunDot);
        float sunForward = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 4.0);

        vec3 cyanRim = vec3(0.10, 0.62, 0.90);
        vec3 goldRim = vec3(0.88, 0.52, 0.18);
        vec3 rimColor = mix(cyanRim, goldRim, clamp(sunForward * 0.68 + smoothstep(-0.14, 0.14, sunDot) * 0.22, 0.0, 0.78));

        float alpha = clamp(halo * (0.08 + 0.48 * lit) * (1.0 + sunForward * 0.30), 0.0, 0.55);
        gl_FragColor = vec4(rimColor * alpha, alpha);
      }
    `,
  });
  const outerAtmoMesh = new THREE.Mesh(outerAtmoGeo, outerAtmoMat);
  planetGroup.add(outerAtmoMesh);

  return { planetGroup, surfaceMesh, cloudMesh };
}

/** Creates the visible solar disc + anamorphic lens flare sprites anchored along sunDirection. */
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
    color: 0xfff8eb,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 1.0,
  });
  const coreSprite = new THREE.Sprite(coreMat);
  coreSprite.scale.set(1650, 1650, 1);
  sunGroup.add(coreSprite);

  const haloMat = new THREE.SpriteMaterial({
    map: sunDiscTex,
    color: 0xffc680,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 0.42,
  });
  const haloSprite = new THREE.Sprite(haloMat);
  haloSprite.scale.set(3400, 3400, 1);
  sunGroup.add(haloSprite);

  const flareMat = new THREE.SpriteMaterial({
    map: anamorphicTex,
    color: 0xbce6ff,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    opacity: 0.72,
  });
  const flareSprite = new THREE.Sprite(flareMat);
  flareSprite.scale.set(5200, 380, 1);
  sunGroup.add(flareSprite);

  sunGroup.position.copy(sunDirection).multiplyScalar(6500);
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

/** Creates ~130 instanced jagged rocky asteroids in a wide orbital ring with clear flight corridors. */
function createAsteroidField(): { group: THREE.Group; batches: AsteroidState[] } {
  const group = new THREE.Group();
  const rand = createSeededRandom(908172);

  const geoA = createAsteroidGeometry(101, 2, 0.32);
  const geoB = createAsteroidGeometry(209, 1, 0.78);

  const matA = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.91,
    metalness: 0.14,
    flatShading: true,
  });
  const matB = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.26,
    flatShading: true,
  });

  const batchSpecs = [
    { geo: geoA, mat: matA, count: 88 },
    { geo: geoB, mat: matB, count: 44 },
  ];

  const batches: AsteroidState[] = [];
  const dummy = new THREE.Object3D();
  const candidate = new THREE.Vector3();
  const color = new THREE.Color();

  const rockPalette = [
    new THREE.Color(0x5b6068), // basalt slate
    new THREE.Color(0x73695f), // weathered sandstone-iron
    new THREE.Color(0x454a54), // dark carbonaceous rock
    new THREE.Color(0x82786d), // sunlit limestone asteroid
    new THREE.Color(0x61554d), // iron-oxide debris
  ];

  for (const spec of batchSpecs) {
    const mesh = new THREE.InstancedMesh(spec.geo, spec.mat, spec.count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const positions = new Float32Array(spec.count * 3);
    const rotations = new Float32Array(spec.count * 3);
    const spinRates = new Float32Array(spec.count * 3);
    const scales = new Float32Array(spec.count * 3);

    for (let i = 0; i < spec.count; i++) {
      // Find a clean position in the orbital ring around the cruiser without obstructing key corridors
      let placed = false;
      for (let tries = 0; tries < 40; tries++) {
        const angle = rand() * Math.PI * 2;
        const ringRadius = 230 + Math.pow(rand(), 0.78) * 1370; // 230..1600
        const yOffset = (rand() - 0.44) * 520;

        candidate.set(
          CRUISER_CENTER.x + Math.cos(angle) * ringRadius,
          CRUISER_CENTER.y + yOffset,
          CRUISER_CENTER.z + Math.sin(angle) * ringRadius
        );

        // Keep clear of planet atmosphere / cloud deck
        if (candidate.distanceTo(PLANET_CENTER) < PLANET_RADIUS + 260) {
          continue;
        }
        // Keep clear of cruiser hull & immediate flank approach
        if (candidate.distanceTo(CRUISER_CENTER) < 235) {
          continue;
        }
        // Keep clear of player spawn (0, 0, 0)
        if (candidate.length() < 195) {
          continue;
        }
        // Keep clear flight corridor from player spawn (0,0,0) toward cruiser (0,-35,-460)
        if (
          candidate.z < 60 &&
          candidate.z > -520 &&
          Math.hypot(candidate.x, candidate.y + 15) < 125
        ) {
          continue;
        }

        placed = true;
        break;
      }

      if (!placed) {
        const fallbackAngle = (i / spec.count) * Math.PI * 2;
        candidate.set(
          CRUISER_CENTER.x + Math.cos(fallbackAngle) * 780,
          120 + (rand() - 0.5) * 180,
          CRUISER_CENTER.z + Math.sin(fallbackAngle) * 780
        );
      }

      const baseScale = 4.5 + Math.pow(rand(), 2.2) * 34.0;
      const sx = baseScale * (0.75 + rand() * 0.55);
      const sy = baseScale * (0.62 + rand() * 0.48);
      const sz = baseScale * (0.75 + rand() * 0.55);

      const rx = rand() * Math.PI * 2;
      const ry = rand() * Math.PI * 2;
      const rz = rand() * Math.PI * 2;

      positions[i * 3] = candidate.x;
      positions[i * 3 + 1] = candidate.y;
      positions[i * 3 + 2] = candidate.z;

      rotations[i * 3] = rx;
      rotations[i * 3 + 1] = ry;
      rotations[i * 3 + 2] = rz;

      // Larger asteroids tumble very slowly; smaller fragments tumble slightly faster
      const spinScale = 0.24 / (1 + baseScale * 0.08);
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
      color.copy(baseCol).multiplyScalar(0.82 + rand() * 0.36);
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

/** Creates 360 dynamic velocity-stretched 3D speed-dust streaks wrapped around the player. */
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
    brights[i] = 0.45 + rand() * 0.55;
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
    opacity: 0.78,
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

  scene.background = new THREE.Color(0x02040b);

  const sunDirection = new THREE.Vector3(0.55, 0.42, -0.72).normalize();

  // --- Harsh crisp solar lighting + cool planetary earthshine + sculptural rim light ---
  const sunLight = new THREE.DirectionalLight(0xfff5e4, 3.4);
  sunLight.position.copy(sunDirection).multiplyScalar(1400);
  group.add(sunLight);

  const earthshineLight = new THREE.HemisphereLight(0x4a7fb5, 0x1b2d45, 0.85);
  group.add(earthshineLight);

  const rimLight = new THREE.DirectionalLight(0x6bb8ff, 0.7);
  rimLight.position.set(-0.68, 0.24, 0.7).normalize().multiplyScalar(900);
  group.add(rimLight);

  // --- Sky Dome & 3D Starfield (follow playerPos so cosmos is infinitely distant) ---
  const skyAnchor = new THREE.Group();
  const skyDome = createSpaceSkyDome(sunDirection);
  skyAnchor.add(skyDome);

  const { points: starPoints, material: starMaterial } = createStarfield();
  skyAnchor.add(starPoints);

  const { sunGroup, coreSprite, flareSprite } = createSunRig(sunDirection);
  skyAnchor.add(sunGroup);
  group.add(skyAnchor);

  // --- Colossal Sunlit Curving Planet ---
  const { planetGroup, surfaceMesh, cloudMesh } = createPlanetSystem(sunDirection);
  group.add(planetGroup);

  // --- Instanced Orbital Asteroid & Derelict Debris Field ---
  const { group: asteroidGroup, batches: asteroidBatches } = createAsteroidField();
  group.add(asteroidGroup);

  // --- Dynamic 3D Velocity Speed-Dust Streaks ---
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

    // Keep infinite sky dome, starfield, and distant sun centered on player
    skyAnchor.position.copy(playerPos);
    starMaterial.uniforms.uTime.value = time;

    // Subtle organic breathing on solar corona & anamorphic lens flare
    const flarePulse = 1.0 + Math.sin(time * 2.1) * 0.035;
    coreSprite.scale.set(1650 * flarePulse, 1650 * flarePulse, 1);
    flareSprite.scale.set(5200 * (1.0 + Math.sin(time * 1.3) * 0.05), 380, 1);

    // Slow majestic planetary rotation + slightly faster upper-atmosphere cloud drift
    surfaceMesh.rotation.y += safeDt * 0.0022;
    cloudMesh.rotation.y += safeDt * 0.0038;

    // Gentle orbital tumbling of the instanced asteroid ring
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

    // Dynamic 3D speed-dust streaks wrapped in a 220x220x220 volume around playerPos
    const speed = playerVel.length();
    if (speed > 0.5) {
      velDir.copy(playerVel).multiplyScalar(1 / speed);
    } else {
      velDir.set(0, 0, -1);
    }

    const streakLength = THREE.MathUtils.clamp(
      0.7 + speed * 0.052 + boost * 13.5,
      0.7,
      28.0
    );
    const tailX = -velDir.x * streakLength;
    const tailY = -velDir.y * streakLength;
    const tailZ = -velDir.z * streakLength;

    const headR = THREE.MathUtils.lerp(0.62, 0.85, Math.min(boost, 1));
    const headG = THREE.MathUtils.lerp(0.84, 0.96, Math.min(boost, 1));
    const headB = 1.0;

    const posArr = speedDust.posAttr.array as Float32Array;
    const colArr = speedDust.colAttr.array as Float32Array;
    const { seeds, brights } = speedDust;

    for (let i = 0; i < DUST_COUNT; i++) {
      const si = i * 3;
      const hx = wrapCoord(seeds[si], playerPos.x);
      const hy = wrapCoord(seeds[si + 1], playerPos.y);
      const hz = wrapCoord(seeds[si + 2], playerPos.z);

      const vi = i * 6;
      // Head vertex
      posArr[vi] = hx;
      posArr[vi + 1] = hy;
      posArr[vi + 2] = hz;
      // Stretched tail vertex along -playerVel
      posArr[vi + 3] = hx + tailX;
      posArr[vi + 4] = hy + tailY;
      posArr[vi + 5] = hz + tailZ;

      // Distance fade near box edges so streaks never pop abruptly
      const dx = hx - playerPos.x;
      const dy = hy - playerPos.y;
      const dz = hz - playerPos.z;
      const edgeDist = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / DUST_HALF_BOX;
      const fade = THREE.MathUtils.clamp((1.0 - edgeDist) * 3.5, 0, 1) * brights[i];
      const boostGlow = 0.72 + Math.min(boost, 1.2) * 0.48;
      const intensity = fade * boostGlow;

      colArr[vi] = headR * intensity;
      colArr[vi + 1] = headG * intensity;
      colArr[vi + 2] = headB * intensity;

      // Tail fades to deep faint cyan-black (additive = invisible tail tip)
      colArr[vi + 3] = 0.04 * intensity;
      colArr[vi + 4] = 0.14 * intensity;
      colArr[vi + 5] = 0.24 * intensity;
    }

    speedDust.posAttr.needsUpdate = true;
    speedDust.colAttr.needsUpdate = true;
  };

  return {
    group,
    sunDirection,
    update,
  };
}
