import * as THREE from 'three';
import type { PlayerState } from '../types';
import { createHullPBRMaps } from './textures';

export interface ValkyrieRig {
  group: THREE.Group;
  update(dt: number, state: PlayerState, time: number): void;
  getMuzzleWorldPositions(): THREE.Vector3[];
  getOrdnanceWorldPosition(): THREE.Vector3;
  triggerMuzzleFlash(barrelIndex: number): void;
}

/**
 * Merges multiple BufferGeometries (normalizing index, normals, and UVs) into a single
 * static draw call so high-density practical-model greebles stay fast on mobile GPUs.
 */
function mergeGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (const raw of geometries) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const pos = g.getAttribute('position');
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    }
    totalVerts += pos.count;
    normalized.push(g);
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const g of normalized) {
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const norm = g.getAttribute('normal') as THREE.BufferAttribute;
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;

    for (let i = 0; i < pos.count; i++) {
      const i3 = (vOffset + i) * 3;
      const i2 = (vOffset + i) * 2;
      positions[i3] = pos.getX(i);
      positions[i3 + 1] = pos.getY(i);
      positions[i3 + 2] = pos.getZ(i);

      normals[i3] = norm.getX(i);
      normals[i3 + 1] = norm.getY(i);
      normals[i3 + 2] = norm.getZ(i);

      uvs[i2] = uv.getX(i);
      uvs[i2 + 1] = uv.getY(i);
    }

    vOffset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}

function scaleUVs(geo: THREE.BufferGeometry, su: number, sv: number): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv');
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    }
    uv.needsUpdate = true;
  }
  return geo;
}

function transformGeo(
  geo: THREE.BufferGeometry,
  pos: [number, number, number],
  rot?: [number, number, number],
  scale?: [number, number, number],
): THREE.BufferGeometry {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rot?.[0] ?? 0, rot?.[1] ?? 0, rot?.[2] ?? 0, 'XYZ'),
  );
  const p = new THREE.Vector3(pos[0], pos[1], pos[2]);
  const s = new THREE.Vector3(scale?.[0] ?? 1, scale?.[1] ?? 1, scale?.[2] ?? 1);
  m.compose(p, q, s);
  geo.applyMatrix4(m);
  return geo;
}

interface LoftSection {
  z: number;
  /** Counter-clockwise XY points when viewed from +Z looking toward -Z */
  ring: Array<[number, number]>;
}

/**
 * Builds a sharp faceted aerospace lofted hull from ordered Z cross-sections (nose -Z -> tail +Z).
 * Emits crisp per-face outward normals and continuous hull UVs.
 */
function createLoftedHull(
  sections: LoftSection[],
  capFront = true,
  capRear = true,
  uvScaleZ = 0.22,
  uvScalePerim = 0.22,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  const pushTri = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
  ) => {
    a.set(p0[0], p0[1], p0[2]);
    b.set(p1[0], p1[1], p1[2]);
    c.set(p2[0], p2[1], p2[2]);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac).normalize();

    positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
    uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  };

  const ringCount = sections[0].ring.length;
  const z0 = sections[0].z;

  // Perimeter arc length parameterization per section
  const perimU: number[][] = sections.map((sec) => {
    const arr = [0];
    let acc = 0;
    for (let j = 0; j < ringCount; j++) {
      const p = sec.ring[j];
      const q = sec.ring[(j + 1) % ringCount];
      acc += Math.hypot(q[0] - p[0], q[1] - p[1]);
      arr.push(acc * uvScalePerim);
    }
    return arr;
  });

  for (let i = 0; i < sections.length - 1; i++) {
    const s0 = sections[i];
    const s1 = sections[i + 1];
    const v0 = (s0.z - z0) * uvScaleZ;
    const v1 = (s1.z - z0) * uvScaleZ;

    for (let j = 0; j < ringCount; j++) {
      const jNext = (j + 1) % ringCount;
      const p00: [number, number, number] = [s0.ring[j][0], s0.ring[j][1], s0.z];
      const p01: [number, number, number] = [s0.ring[jNext][0], s0.ring[jNext][1], s0.z];
      const p10: [number, number, number] = [s1.ring[j][0], s1.ring[j][1], s1.z];
      const p11: [number, number, number] = [s1.ring[jNext][0], s1.ring[jNext][1], s1.z];

      const u00 = perimU[i][j];
      const u01 = perimU[i][j + 1];
      const u10 = perimU[i + 1][j];
      const u11 = perimU[i + 1][j + 1];

      pushTri(p00, p01, p11, [u00, v0], [u01, v0], [u11, v1]);
      pushTri(p00, p11, p10, [u00, v0], [u11, v1], [u10, v1]);
    }
  }

  if (capFront) {
    const first = sections[0];
    let cy = 0;
    for (const pt of first.ring) cy += pt[1];
    cy /= ringCount;
    const center: [number, number, number] = [0, cy, first.z];
    for (let j = 0; j < ringCount; j++) {
      const jNext = (j + 1) % ringCount;
      const p0: [number, number, number] = [first.ring[j][0], first.ring[j][1], first.z];
      const p1: [number, number, number] = [first.ring[jNext][0], first.ring[jNext][1], first.z];
      pushTri(center, p1, p0, [0.5, 0.5], [0.5 + p1[0] * 0.2, 0.5 + p1[1] * 0.2], [0.5 + p0[0] * 0.2, 0.5 + p0[1] * 0.2]);
    }
  }

  if (capRear) {
    const last = sections[sections.length - 1];
    let cy = 0;
    for (const pt of last.ring) cy += pt[1];
    cy /= ringCount;
    const center: [number, number, number] = [0, cy, last.z];
    for (let j = 0; j < ringCount; j++) {
      const jNext = (j + 1) % ringCount;
      const p0: [number, number, number] = [last.ring[j][0], last.ring[j][1], last.z];
      const p1: [number, number, number] = [last.ring[jNext][0], last.ring[jNext][1], last.z];
      pushTri(center, p0, p1, [0.5, 0.5], [0.5 + p0[0] * 0.2, 0.5 + p0[1] * 0.2], [0.5 + p1[0] * 0.2, 0.5 + p1[1] * 0.2]);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Generates an 8-point chamfered hexagonal/octagonal fuselage cross-section (CCW in XY).
 */
function octRing(
  halfW: number,
  topW: number,
  botW: number,
  topY: number,
  midTopY: number,
  midBotY: number,
  botY: number,
): Array<[number, number]> {
  return [
    [halfW, midBotY],
    [halfW, midTopY],
    [topW, topY],
    [-topW, topY],
    [-halfW, midTopY],
    [-halfW, midBotY],
    [-botW, botY],
    [botW, botY],
  ];
}

/**
 * Creates a procedural starburst additive muzzle flash sprite texture.
 */
function createMuzzleFlashTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Radial plasma bloom
  const rad = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.48);
  rad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  rad.addColorStop(0.22, 'rgba(175,248,255,0.95)');
  rad.addColorStop(0.5, 'rgba(42,190,255,0.45)');
  rad.addColorStop(1.0, 'rgba(0,110,255,0.0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, size, size);

  // Crisp 4-point laser cross flare
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 2; i++) {
    const g = ctx.createLinearGradient(-size * 0.48, 0, size * 0.48, 0);
    g.addColorStop(0.0, 'rgba(70,220,255,0.0)');
    g.addColorStop(0.42, 'rgba(190,250,255,0.8)');
    g.addColorStop(0.5, 'rgba(255,255,255,1.0)');
    g.addColorStop(0.58, 'rgba(190,250,255,0.8)');
    g.addColorStop(1.0, 'rgba(70,220,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(-size * 0.48, -3.5, size * 0.96, 7);
    ctx.rotate(Math.PI * 0.5);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Custom GLSL ShaderMaterial for electric-cyan Mach shock-diamond afterburner plumes.
 */
function createPlumeShaderMaterial(seed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uThrottle: { value: 0.7 },
      uBoost: { value: 0.0 },
      uSeed: { value: seed },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uThrottle;
      uniform float uBoost;
      uniform float uSeed;

      void main() {
        vUv = uv;
        vec3 pos = position;

        // Subtle high-frequency jet exhaust flutter along the plume tail
        float t = uv.y;
        float wave = sin(t * 16.0 - uTime * 42.0 + uSeed) * 0.032 + cos(t * 27.0 - uTime * 65.0 + uSeed * 2.1) * 0.018;
        float flare = 1.0 + wave * smoothstep(0.05, 0.85, t) * (0.7 + uThrottle * 0.6 + uBoost * 0.8);
        pos.xy *= flare;

        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uThrottle;
      uniform float uBoost;
      uniform float uSeed;

      void main() {
        float t = clamp(vUv.y, 0.0, 1.0); // 0 = nozzle exit, 1 = tail tip

        // Soft cylindrical edge falloff so plume has no harsh polygon silhouette
        float facing = abs(dot(normalize(vNormal), normalize(vViewDir)));
        float coreFalloff = pow(facing, 0.9);
        float hotCore = pow(facing, 2.6);

        // Animated Mach shock-diamond standing pressure rings
        float shockFreq = mix(22.0, 32.0, uBoost);
        float shockWave = 0.5 + 0.5 * cos(t * shockFreq - uTime * 34.0 + uSeed);
        float machDiamonds = pow(shockWave, 3.4) * smoothstep(0.02, 0.14, t) * smoothstep(0.95, 0.18, t);

        // High-frequency plasma flicker
        float flicker = 0.88 + 0.12 * sin(uTime * 54.0 + uSeed * 7.3 + t * 9.0);

        // Axial fade: hot mouth, smooth tapered trail
        float throat = exp(-t * 6.5);
        float trail = pow(max(1.0 - t, 0.0), 1.55);

        float intensity = (trail * 0.72 + throat * 1.15 + machDiamonds * (0.85 + uBoost * 0.75))
          * coreFalloff * flicker * (0.45 + uThrottle * 0.62 + uBoost * 0.45);

        // Electric cyan core -> deep plasma blue outer sheath -> incandescent white throat & diamonds
        vec3 outerBlue = vec3(0.04, 0.44, 1.0);
        vec3 midCyan = vec3(0.18, 0.86, 1.0);
        vec3 whiteHot = vec3(0.88, 0.99, 1.0);

        vec3 col = mix(outerBlue, midCyan, clamp(hotCore * 1.15 + (1.0 - t) * 0.4, 0.0, 1.0));
        float whiteFactor = clamp((throat * 0.95 + machDiamonds * 0.85) * hotCore + uBoost * 0.25 * (1.0 - t), 0.0, 1.0);
        col = mix(col, whiteHot, whiteFactor);

        float alpha = clamp(intensity * 1.15, 0.0, 1.0) * smoothstep(1.0, 0.82, t);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col * intensity * 1.35, alpha);
      }
    `,
  });
}

/**
 * Custom GLSL ShaderMaterial for the Halo-style hexagonal energy shield ellipsoid.
 * Completely invisible normally (alpha = 0), flashes electric-cyan hex ripples on impact,
 * and softly pulses cyan hex bands while recharging.
 */
function createHexShieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uRecharge: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vUnitPos;
      varying vec3 vLocalNormal;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vUnitPos = position;
        vLocalNormal = normalize(normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vUnitPos;
      varying vec3 vLocalNormal;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uFlash;
      uniform float uRecharge;

      // Exact 2D hexagonal tiling distance to nearest cell border
      float hexEdge(vec2 p) {
        vec2 r = vec2(1.0, 1.7320508);
        vec2 h = r * 0.5;
        vec2 a = mod(p, r) - h;
        vec2 b = mod(p - h, r) - h;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        vec2 q = abs(gv);
        float d = max(dot(q, normalize(vec2(1.0, 1.7320508))), q.x);
        return smoothstep(0.41, 0.495, d);
      }

      float triplanarHex(vec3 p, vec3 n, float scale) {
        vec3 w = pow(abs(n), vec3(4.0));
        w /= max(w.x + w.y + w.z, 0.0001);
        float hx = hexEdge(p.yz * scale);
        float hy = hexEdge(p.xz * scale);
        float hz = hexEdge(p.xy * scale);
        return hx * w.x + hy * w.y + hz * w.z;
      }

      void main() {
        if (uFlash <= 0.002 && uRecharge <= 0.002) {
          gl_FragColor = vec4(0.0);
          discard;
        }

        vec3 N = normalize(vViewNormal);
        vec3 V = normalize(vViewDir);
        float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.2);

        float hex = triplanarHex(vUnitPos, vLocalNormal, 11.5);

        // Impact ripple wave propagating across hull during shieldFlash
        float rippleWave = 0.5 + 0.5 * sin(length(vUnitPos.xy) * 10.0 - vUnitPos.z * 7.5 - uTime * 20.0);
        float rippleBand = pow(rippleWave, 2.2);
        float flashEnergy = uFlash * (0.28 + 0.72 * rippleBand) * (0.35 + hex * 1.25 + fresnel * 1.15);

        // Soft pulsing cyan recharge scan wave sweeping along the fuselage
        float scan = 0.5 + 0.5 * sin(vUnitPos.z * 5.2 + uTime * 4.8);
        float pulse = 0.55 + 0.45 * sin(uTime * 3.4);
        float rechargeEnergy = uRecharge * (0.14 + 0.24 * scan) * pulse * (0.22 + hex * 0.95 + fresnel * 0.85);

        float alpha = clamp(flashEnergy + rechargeEnergy, 0.0, 0.92);
        if (alpha <= 0.003) discard;

        vec3 deepCyan = vec3(0.08, 0.68, 1.0);
        vec3 hotCyan = vec3(0.68, 0.98, 1.0);
        vec3 col = mix(deepCyan, hotCyan, clamp(hex * 0.65 + fresnel * 0.45 + uFlash * 0.4, 0.0, 1.0));

        gl_FragColor = vec4(col * (1.0 + uFlash * 0.85), alpha);
      }
    `,
  });
}

/**
 * Builds the VX-9 Valkyrie hero interceptor rig:
 * - Sculpted chisel-nose fuselage + crimson flank stripes
 * - Faceted dark-tinted glass cockpit canopy with titanium frame & warm-amber console
 * - Exposed recessed dorsal mechanical spine bay (hero chase-cam detail)
 * - Four articulated swept split-delta S-foil wings with inner actuators & twin-collar wingtip laser cannons
 * - Twin canted dorsal & ventral stabilizer fins
 * - Four tightly clustered burnt-titanium afterburner nozzles with custom GLSL Mach shock-diamond plumes
 * - Halo-style hexagonal energy shield shell
 */
export function createValkyrie(envMap: THREE.Texture): ValkyrieRig {
  const group = new THREE.Group();
  group.name = 'VX9_Valkyrie';

  // --- Shared PBR Material Library ---
  const hullMaps = createHullPBRMaps({
    baseHex: '#9da4ab',
    darkHex: '#3e454d',
    accentHex: '#bf422b',
    grime: 0.74,
  });

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hullMaps.map,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.032,
    roughnessMap: hullMaps.roughnessMap,
    roughness: 1.0,
    metalnessMap: hullMaps.metalnessMap,
    metalness: 1.0,
    envMap,
    envMapIntensity: 1.25,
  });

  // Weathered crimson-orange squadron markings sharing hull wear maps
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xc8432b,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.022,
    roughnessMap: hullMaps.roughnessMap,
    roughness: 0.88,
    metalness: 0.24,
    envMap,
    envMapIntensity: 0.95,
  });

  // Dark weathered gunmetal armor, recessed vents, wing-root hinge drums & spine floor
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x343a42,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.028,
    roughnessMap: hullMaps.roughnessMap,
    roughness: 0.72,
    metalness: 0.82,
    envMap,
    envMapIntensity: 1.15,
  });

  // High-metalness machined titanium/steel conduits & actuators (dorsal spine & wing split gap)
  const greebleMetalMat = new THREE.MeshStandardMaterial({
    color: 0x8a939e,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.018,
    roughness: 0.34,
    metalness: 0.92,
    envMap,
    envMapIntensity: 1.5,
  });

  // Armored titanium cockpit canopy frame struts
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x767e87,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.018,
    roughness: 0.42,
    metalness: 0.84,
    envMap,
    envMapIntensity: 1.35,
  });

  // Dark-tinted faceted cockpit glass canopy
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0d1722,
    metalness: 0.2,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMap,
    envMapIntensity: 2.4,
    transparent: true,
    opacity: 0.84,
  });

  // Warm-amber cockpit instrument console glow
  const amberGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffb35c,
    emissive: 0xff8c24,
    emissiveIntensity: 1.8,
    roughness: 0.3,
    metalness: 0.1,
  });

  // Tiny cyan telemetry LEDs in the dorsal spine bay
  const statusCyanMat = new THREE.MeshStandardMaterial({
    color: 0x88f4ff,
    emissive: 0x26d8ff,
    emissiveIntensity: 2.0,
    roughness: 0.2,
    metalness: 0.1,
  });

  // Laser cannon barrel material (subtly warms emissive when laserHeat rises)
  const barrelMat = new THREE.MeshStandardMaterial({
    color: 0x5c646f,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.016,
    roughness: 0.36,
    metalness: 0.9,
    emissive: new THREE.Color(0xff4a18),
    emissiveIntensity: 0.0,
    envMap,
    envMapIntensity: 1.35,
  });

  // Heat-blued burnt-titanium outer engine nozzle cowls
  const nozzleOuterMat = new THREE.MeshStandardMaterial({
    color: 0x2a303c,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.025,
    roughness: 0.32,
    metalness: 0.92,
    envMap,
    envMapIntensity: 1.6,
  });

  // Incandescent electric-cyan inner turbine core
  const nozzleCoreMat = new THREE.MeshStandardMaterial({
    color: 0xdffcff,
    emissive: 0x35d8ff,
    emissiveIntensity: 2.8,
    roughness: 0.15,
    metalness: 0.1,
  });

  // =========================================================================
  // 1. SCULPTED CHISEL-NOSE FUSELAGE & SIDE CHEEK STRAKES
  // =========================================================================
  const hullGeos: THREE.BufferGeometry[] = [];

  // Primary multi-section sculpted fuselage from chisel nose (-6.2) to rear engine bulkhead (+4.85)
  const mainBodyGeo = createLoftedHull(
    [
      // Chisel nose tip transition
      { z: -5.65, ring: octRing(0.32, 0.2, 0.2, 0.2, 0.06, -0.08, -0.22) },
      // Forward tapered nose
      { z: -4.2, ring: octRing(0.62, 0.38, 0.36, 0.42, 0.14, -0.18, -0.44) },
      // Pre-cockpit nose shoulder
      { z: -2.65, ring: octRing(0.95, 0.56, 0.52, 0.62, 0.22, -0.26, -0.58) },
      // Mid-cockpit muscular cheek strakes
      { z: -0.7, ring: octRing(1.22, 0.72, 0.68, 0.68, 0.28, -0.32, -0.68) },
      // Aft cockpit / wing-root fuselage waist
      { z: 0.75, ring: octRing(1.32, 0.86, 0.76, 0.76, 0.34, -0.36, -0.74) },
      // Aft spine fuselage body
      { z: 3.35, ring: octRing(1.36, 0.98, 0.84, 0.84, 0.38, -0.42, -0.82) },
      // Rear quad-engine housing flare
      { z: 4.82, ring: octRing(1.24, 0.88, 0.86, 0.94, 0.48, -0.48, -0.92) },
    ],
    true,
    true,
    0.22,
    0.24,
  );
  hullGeos.push(mainBodyGeo);

  // Raised armored dorsal cowlings flanking the recessed mechanical spine bay (left & right)
  for (const side of [-1, 1] as const) {
    if (side === 1) {
      const railShape = new THREE.Shape();
      railShape.moveTo(0, 0);
      railShape.lineTo(0.42, 0);
      railShape.lineTo(0.46, 0.16);
      railShape.lineTo(0.28, 0.32);
      railShape.lineTo(0.04, 0.32);
      railShape.lineTo(0, 0.24);
      railShape.closePath();

      const railGeo = scaleUVs(
        new THREE.ExtrudeGeometry(railShape, {
          depth: 3.95,
          bevelEnabled: true,
          bevelThickness: 0.05,
          bevelSize: 0.04,
          bevelSegments: 1,
        }),
        0.32,
        0.32,
      );
      hullGeos.push(transformGeo(railGeo, [0.52, 0.66, 0.56]));
    } else {
      const leftShape = new THREE.Shape();
      leftShape.moveTo(0, 0);
      leftShape.lineTo(0, 0.24);
      leftShape.lineTo(-0.04, 0.32);
      leftShape.lineTo(-0.28, 0.32);
      leftShape.lineTo(-0.46, 0.16);
      leftShape.lineTo(-0.42, 0);
      leftShape.closePath();

      const lGeo = scaleUVs(
        new THREE.ExtrudeGeometry(leftShape, {
          depth: 3.95,
          bevelEnabled: true,
          bevelThickness: 0.05,
          bevelSize: 0.04,
          bevelSegments: 1,
        }),
        0.32,
        0.32,
      );
      hullGeos.push(transformGeo(lGeo, [-0.52, 0.66, 0.56]));
    }

    // Armored forward nose cheek strakes (giving the crisp faceted stealth chine)
    const strake = scaleUVs(new THREE.BoxGeometry(0.18, 0.32, 3.65), 0.5, 0.5);
    hullGeos.push(transformGeo(strake, [side * 0.82, -0.02, -2.6], [0, side * -0.17, side * 0.12]));
  }

  // Forward armored nose deck ridge plate
  const noseDeck = scaleUVs(new THREE.BoxGeometry(0.48, 0.12, 2.75), 0.4, 0.4);
  hullGeos.push(transformGeo(noseDeck, [0, 0.46, -4.08], [0.135, 0, 0]));

  const fuselageMesh = new THREE.Mesh(mergeGeometries(hullGeos), hullMat);
  fuselageMesh.name = 'Fuselage_Armor';
  group.add(fuselageMesh);

  // =========================================================================
  // 2. CRIMSON-ORANGE FUSELAGE FLANK SQUADRON STRIPES
  // =========================================================================
  const flankAccentGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    // Tapered diagonal crimson-orange stripe along both side cheeks matching concept art
    const stripe = new THREE.BoxGeometry(0.05, 0.22, 3.45);
    flankAccentGeos.push(
      transformGeo(stripe, [side * 0.91, 0.03, -2.45], [-0.045, side * -0.17, side * 0.12]),
    );
    // Secondary rear flank hash block near wing intake
    const hashBar = new THREE.BoxGeometry(0.06, 0.18, 0.62);
    flankAccentGeos.push(transformGeo(hashBar, [side * 1.24, 0.08, 0.15], [0, side * -0.05, 0]));
  }
  const flankAccentMesh = new THREE.Mesh(mergeGeometries(flankAccentGeos), accentMat);
  flankAccentMesh.name = 'Fuselage_SquadronStripes';
  group.add(flankAccentMesh);

  // =========================================================================
  // 3. DARK GUNMETAL CHISEL NOSE CAP, CHIN INTAKES, WING-ROOT HINGE DRUMS & SPINE FLOOR
  // =========================================================================
  const darkGeos: THREE.BufferGeometry[] = [];

  // Blunt armored chisel nose tip cap (-6.35 to -5.58)
  const noseCap = createLoftedHull(
    [
      { z: -6.35, ring: octRing(0.16, 0.1, 0.09, 0.09, 0.03, -0.04, -0.1) },
      { z: -5.58, ring: octRing(0.35, 0.22, 0.22, 0.22, 0.07, -0.09, -0.24) },
    ],
    true,
    true,
    0.4,
    0.4,
  );
  darkGeos.push(noseCap);

  // Recessed chin sensor scoop & side intake vents
  darkGeos.push(transformGeo(new THREE.BoxGeometry(0.42, 0.16, 1.35), [0, -0.44, -4.15], [-0.14, 0, 0]));
  for (const side of [-1, 1] as const) {
    // Forward recessed chin/cheek louver vents
    darkGeos.push(
      transformGeo(new THREE.BoxGeometry(0.14, 0.18, 1.1), [side * 0.54, -0.22, -4.35], [0, side * -0.18, 0]),
    );

    // Muscular ribbed cylindrical wing-root turbine / S-foil hinge housings (matching concept art!)
    darkGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.56, 0.62, 2.95, 16), [side * 1.48, 0.0, 2.55], [Math.PI * 0.5, 0, 0]),
    );
    // Forward intake ring lip on hinge housing
    darkGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.48, 0.58, 0.42, 16), [side * 1.48, 0.0, 0.92], [Math.PI * 0.5, 0, 0]),
    );
    // Rear tapered bearing cap on hinge housing
    darkGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.6, 0.42, 0.52, 16), [side * 1.48, 0.0, 4.25], [Math.PI * 0.5, 0, 0]),
    );
  }

  // Ventral ordnance bay fairing (missile / proton bomb launcher)
  darkGeos.push(transformGeo(new THREE.BoxGeometry(0.66, 0.24, 2.05), [0, -0.74, -0.65]));
  darkGeos.push(transformGeo(new THREE.CylinderGeometry(0.14, 0.16, 0.55, 10), [0, -0.82, -1.55], [Math.PI * 0.5, 0, 0]));

  // Recessed dorsal mechanical spine trench floor & bulkheads
  darkGeos.push(transformGeo(new THREE.BoxGeometry(1.04, 0.14, 4.02), [0, 0.64, 2.5]));
  darkGeos.push(transformGeo(new THREE.BoxGeometry(1.06, 0.34, 0.18), [0, 0.82, 4.48]));

  // Spine bay dark cross-brackets & reactor housing base
  for (let z = 0.85; z <= 4.15; z += 0.55) {
    darkGeos.push(transformGeo(new THREE.BoxGeometry(0.96, 0.1, 0.08), [0, 0.72, z]));
  }
  // Aft radiator louvers inside spine trench
  for (let i = 0; i < 5; i++) {
    darkGeos.push(transformGeo(new THREE.BoxGeometry(0.74, 0.08, 0.08), [0, 0.78, 3.62 + i * 0.16], [0.4, 0, 0]));
  }

  const darkMetalMesh = new THREE.Mesh(mergeGeometries(darkGeos), darkMetalMat);
  darkMetalMesh.name = 'Fuselage_DarkStructure';
  group.add(darkMetalMesh);

  // =========================================================================
  // 4. EXPOSED DORSAL MECHANICAL SPINE BAY GREEBLES (HERO CHASE-CAM FOCAL POINT)
  // =========================================================================
  const spineGeos: THREE.BufferGeometry[] = [];

  // Prominent circular reactor / astromech heat-sink ring assembly right behind cockpit (z = +2.15)
  spineGeos.push(transformGeo(new THREE.CylinderGeometry(0.36, 0.4, 0.2, 18), [0, 0.78, 2.15]));
  spineGeos.push(transformGeo(new THREE.TorusGeometry(0.31, 0.045, 8, 18), [0, 0.88, 2.15], [Math.PI * 0.5, 0, 0]));
  spineGeos.push(transformGeo(new THREE.CylinderGeometry(0.18, 0.24, 0.16, 14), [0, 0.9, 2.15]));

  // Forward secondary circular coolant drum (z = +1.12)
  spineGeos.push(transformGeo(new THREE.CylinderGeometry(0.24, 0.27, 0.18, 14), [0, 0.77, 1.12]));
  spineGeos.push(transformGeo(new THREE.TorusGeometry(0.2, 0.032, 8, 14), [0, 0.86, 1.12], [Math.PI * 0.5, 0, 0]));

  // Twin parallel brushed-titanium ribbed coolant conduits running full length of spine trench
  for (const side of [-1, 1] as const) {
    spineGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.055, 0.055, 3.72, 10), [side * 0.36, 0.79, 2.48], [Math.PI * 0.5, 0, 0]),
    );
    // Secondary thin hydraulic line
    spineGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.03, 0.03, 3.55, 8), [side * 0.23, 0.76, 2.52], [Math.PI * 0.5, 0, 0]),
    );
    // Cylindrical power cells aft of the reactor drum
    spineGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.62, 10), [side * 0.19, 0.81, 3.12], [Math.PI * 0.5, 0, 0]),
    );
    // Machined metallic collar rings on the wing-root hinge drums
    for (const rz of [1.25, 1.85, 2.55, 3.25, 3.82]) {
      spineGeos.push(
        transformGeo(new THREE.TorusGeometry(0.585, 0.038, 8, 18), [side * 1.48, 0.0, rz]),
      );
    }
  }

  const spineGreeblesMesh = new THREE.Mesh(mergeGeometries(spineGeos), greebleMetalMat);
  spineGreeblesMesh.name = 'DorsalSpine_Greebles';
  group.add(spineGreeblesMesh);

  // Crisp glowing diagnostic telemetry LEDs along the dorsal spine bay
  const ledGeos: THREE.BufferGeometry[] = [
    transformGeo(new THREE.BoxGeometry(0.08, 0.03, 0.16), [-0.28, 0.84, 1.58]),
    transformGeo(new THREE.BoxGeometry(0.08, 0.03, 0.16), [0.28, 0.84, 1.58]),
    transformGeo(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 10), [0, 0.99, 2.15]),
    transformGeo(new THREE.BoxGeometry(0.14, 0.03, 0.06), [0, 0.85, 2.75]),
  ];
  const spineLedMesh = new THREE.Mesh(mergeGeometries(ledGeos), statusCyanMat);
  spineLedMesh.name = 'DorsalSpine_LEDs';
  group.add(spineLedMesh);

  // =========================================================================
  // 5. FACETED DARK-TINTED GLASS COCKPIT CANOPY + ARMOR FRAME + WARM CONSOLE
  // =========================================================================
  const canopyGlassGeo = createLoftedHull(
    [
      {
        z: -2.72,
        ring: [
          [0.44, 0.56],
          [0.24, 0.66],
          [-0.24, 0.66],
          [-0.44, 0.56],
          [-0.44, 0.48],
          [0.44, 0.48],
        ],
      },
      {
        z: -1.52,
        ring: [
          [0.54, 0.64],
          [0.29, 1.21],
          [-0.29, 1.21],
          [-0.54, 0.64],
          [-0.54, 0.56],
          [0.54, 0.56],
        ],
      },
      {
        z: -0.18,
        ring: [
          [0.6, 0.7],
          [0.36, 1.25],
          [-0.36, 1.25],
          [-0.6, 0.7],
          [-0.6, 0.62],
          [0.6, 0.62],
        ],
      },
      {
        z: 0.48,
        ring: [
          [0.56, 0.74],
          [0.4, 0.96],
          [-0.4, 0.96],
          [-0.56, 0.74],
          [-0.56, 0.66],
          [0.56, 0.66],
        ],
      },
    ],
    true,
    true,
    0.5,
    0.5,
  );
  const canopyGlassMesh = new THREE.Mesh(canopyGlassGeo, glassMat);
  canopyGlassMesh.name = 'Cockpit_Glass';
  group.add(canopyGlassMesh);

  // Structural armored titanium canopy frame struts (matching angular multi-pane concept silhouette)
  const frameGeos: THREE.BufferGeometry[] = [];
  const addStrut = (p0: [number, number, number], p1: [number, number, number], r = 0.045) => {
    const v0 = new THREE.Vector3(...p0);
    const v1 = new THREE.Vector3(...p1);
    const dir = new THREE.Vector3().subVectors(v1, v0);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const box = new THREE.BoxGeometry(r * 2, len + r * 0.6, r * 1.7);
    const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    box.applyMatrix4(mat);
    frameGeos.push(box);
  };

  // Top roof crossbars
  addStrut([-0.25, 0.68, -2.7], [0.25, 0.68, -2.7], 0.045);
  addStrut([-0.3, 1.22, -1.52], [0.3, 1.22, -1.52], 0.052);
  addStrut([-0.36, 1.26, -0.58], [0.36, 1.26, -0.58], 0.055); // main heavy rollbar arch
  addStrut([-0.37, 1.25, -0.16], [0.37, 1.25, -0.16], 0.055);
  addStrut([-0.42, 0.98, 0.48], [0.42, 0.98, 0.48], 0.06);

  for (const side of [-1, 1] as const) {
    // Windscreen diagonal A-pillars
    addStrut([side * 0.24, 0.67, -2.7], [side * 0.3, 1.22, -1.52], 0.048);
    // Top longitudinal roof rails
    addStrut([side * 0.3, 1.22, -1.52], [side * 0.37, 1.25, -0.16], 0.048);
    // Rear sloped C-pillars
    addStrut([side * 0.37, 1.25, -0.16], [side * 0.42, 0.97, 0.48], 0.054);
    // Lower canopy sill rails
    addStrut([side * 0.45, 0.56, -2.7], [side * 0.55, 0.65, -1.52], 0.05);
    addStrut([side * 0.55, 0.65, -1.52], [side * 0.61, 0.71, -0.16], 0.052);
    addStrut([side * 0.61, 0.71, -0.16], [side * 0.57, 0.74, 0.48], 0.052);
    // Side angled mullions (front, mid rollbar, aft)
    addStrut([side * 0.55, 0.65, -1.52], [side * 0.3, 1.22, -1.52], 0.044);
    addStrut([side * 0.59, 0.69, -0.58], [side * 0.36, 1.26, -0.58], 0.05);
    addStrut([side * 0.61, 0.71, -0.16], [side * 0.37, 1.25, -0.16], 0.048);
  }

  // Rear armored canopy headrest bulkhead fairing tying into dorsal spine
  frameGeos.push(transformGeo(new THREE.BoxGeometry(0.84, 0.24, 0.42), [0, 0.88, 0.42], [-0.36, 0, 0]));

  const canopyFrameMesh = new THREE.Mesh(mergeGeometries(frameGeos), frameMat);
  canopyFrameMesh.name = 'Cockpit_Frame';
  group.add(canopyFrameMesh);

  // Dark cockpit interior tub + pilot seat headrest + warm-amber illuminated avionics console
  const interiorTubGeos: THREE.BufferGeometry[] = [
    transformGeo(new THREE.BoxGeometry(0.76, 0.16, 2.2), [0, 0.64, -1.15]),
    transformGeo(new THREE.BoxGeometry(0.34, 0.38, 0.22), [0, 0.88, -0.42], [-0.18, 0, 0]), // pilot seat headrest
    transformGeo(new THREE.BoxGeometry(0.54, 0.18, 0.42), [0, 0.76, -1.78], [0.42, 0, 0]), // glare shield
  ];
  const cockpitInteriorMesh = new THREE.Mesh(mergeGeometries(interiorTubGeos), darkMetalMat);
  cockpitInteriorMesh.name = 'Cockpit_Interior';
  group.add(cockpitInteriorMesh);

  const consoleGeos: THREE.BufferGeometry[] = [
    transformGeo(new THREE.BoxGeometry(0.46, 0.12, 0.16), [0, 0.78, -1.58], [-0.45, 0, 0]),
    transformGeo(new THREE.BoxGeometry(0.08, 0.04, 0.72), [-0.32, 0.72, -1.12]),
    transformGeo(new THREE.BoxGeometry(0.08, 0.04, 0.72), [0.32, 0.72, -1.12]),
  ];
  const cockpitConsoleMesh = new THREE.Mesh(mergeGeometries(consoleGeos), amberGlowMat);
  cockpitConsoleMesh.name = 'Cockpit_AmberConsole';
  group.add(cockpitConsoleMesh);

  // =========================================================================
  // 6. TWIN CANTED DORSAL & VENTRAL VERTICAL STABILIZER FINS
  // =========================================================================
  const finHullGeos: THREE.BufferGeometry[] = [];
  const finTrimGeos: THREE.BufferGeometry[] = [];

  const buildFin = (height: number, baseChord: number, tipChord: number, sweep: number) => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(baseChord, 0);
    s.lineTo(sweep + tipChord, height);
    s.lineTo(sweep, height);
    s.closePath();

    const g = scaleUVs(
      new THREE.ExtrudeGeometry(s, {
        depth: 0.09,
        bevelEnabled: true,
        bevelThickness: 0.025,
        bevelSize: 0.02,
        bevelSegments: 1,
      }),
      0.35,
      0.35,
    );
    // Shape +X -> +Z aft, Shape +Y -> +Y up, extrude +Z -> X thickness
    g.translate(0, 0, -0.045);
    g.rotateY(-Math.PI * 0.5);
    return g;
  };

  const addEdgeTrim = (p0: [number, number, number], p1: [number, number, number], w: number, d: number) => {
    const v0 = new THREE.Vector3(...p0);
    const v1 = new THREE.Vector3(...p1);
    const dir = new THREE.Vector3().subVectors(v1, v0);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const box = new THREE.BoxGeometry(w, len, d);
    box.applyMatrix4(new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1)));
    finTrimGeos.push(box);
  };

  const cant = 0.35;
  const sinC = Math.sin(cant);
  const cosC = Math.cos(cant);

  for (const side of [-1, 1] as const) {
    // Dorsal canted stabilizer fin (angled outward ~20 deg like concept art)
    const dH = 1.48;
    const dSweep = 1.32;
    const dorsalFin = buildFin(dH, 2.25, 0.85, dSweep);
    finHullGeos.push(transformGeo(dorsalFin, [side * 0.98, 0.72, 2.35], [0, 0, side * -cant]));
    addEdgeTrim(
      [side * 0.98, 0.72, 2.35],
      [side * (0.98 + dH * sinC), 0.72 + dH * cosC, 2.35 + dSweep],
      0.11,
      0.14,
    );

    // Ventral canted stabilizer fin (matching lower silhouette)
    const vH = 1.12;
    const vSweep = 1.08;
    const ventralFin = buildFin(vH, 1.95, 0.72, vSweep);
    finHullGeos.push(
      transformGeo(ventralFin, [side * 0.96, -0.72, 2.6], [0, 0, side * cant + Math.PI]),
    );
    addEdgeTrim(
      [side * 0.96, -0.72, 2.6],
      [side * (0.96 + vH * sinC), -0.72 - vH * cosC, 2.6 + vSweep],
      0.1,
      0.12,
    );
  }

  const stabilizerFinsMesh = new THREE.Mesh(mergeGeometries(finHullGeos), hullMat);
  stabilizerFinsMesh.name = 'Stabilizer_Fins';
  group.add(stabilizerFinsMesh);

  const stabilizerTrimMesh = new THREE.Mesh(mergeGeometries(finTrimGeos), darkMetalMat);
  stabilizerTrimMesh.name = 'Stabilizer_Trim';
  group.add(stabilizerTrimMesh);

  // =========================================================================
  // 7. FOUR ARTICULATED SWEPT-BACK SPLIT-DELTA S-FOIL WINGS + TWIN-COLLAR CANNONS
  // =========================================================================
  const flashTex = createMuzzleFlashTexture();

  interface WingUnit {
    pivot: THREE.Group;
    side: -1 | 1;
    vert: -1 | 1; // +1 upper, -1 lower
    barrelMesh: THREE.Mesh;
    muzzleMarker: THREE.Object3D;
    flashSprite: THREE.Sprite;
    flashTimer: number;
  }

  const buildWingBladeGeo = (side: -1 | 1): THREE.BufferGeometry => {
    // Planform points in (spanX, forwardNegZ) for right wing (CCW)
    const pts: Array<[number, number]> = [
      [0.0, 0.96],    // root leading edge (z = -0.96)
      [5.22, -0.94],  // wingtip leading edge swept back (z = +0.94)
      [5.22, -2.36],  // wingtip trailing edge (z = +2.36)
      [1.85, -2.52],  // trailing mid notch (z = +2.52)
      [0.0, -2.22],   // root trailing edge (z = +2.22)
    ];

    const shape = new THREE.Shape();
    if (side === 1) {
      shape.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    } else {
      // Mirror X and reverse order so CCW winding & outward normals stay intact
      shape.moveTo(-pts[0][0], pts[0][1]);
      for (let i = pts.length - 1; i >= 1; i--) shape.lineTo(-pts[i][0], pts[i][1]);
    }
    shape.closePath();

    const geo = scaleUVs(
      new THREE.ExtrudeGeometry(shape, {
        depth: 0.13,
        bevelEnabled: true,
        bevelThickness: 0.032,
        bevelSize: 0.045,
        bevelSegments: 1,
      }),
      0.26,
      0.26,
    );
    // Map Shape +Y -> -Z forward, extrude +Z -> +Y thickness, center vertically
    geo.rotateX(-Math.PI * 0.5);
    geo.translate(0, -0.065, 0);
    return geo;
  };

  // Pre-build left and right wing blade geometries (shared by upper & lower S-foils)
  const rightBladeBase = buildWingBladeGeo(1);
  const leftBladeBase = buildWingBladeGeo(-1);

  // Order: [0: upper-left, 1: upper-right, 2: lower-left, 3: lower-right]
  const wingConfigs: Array<{ name: string; side: -1 | 1; vert: -1 | 1 }> = [
    { name: 'SFoil_UpperLeft', side: -1, vert: 1 },
    { name: 'SFoil_UpperRight', side: 1, vert: 1 },
    { name: 'SFoil_LowerLeft', side: -1, vert: -1 },
    { name: 'SFoil_LowerRight', side: 1, vert: -1 },
  ];

  const wings: WingUnit[] = [];

  for (const cfg of wingConfigs) {
    const { side, vert } = cfg;
    const pivot = new THREE.Group();
    pivot.name = cfg.name;
    pivot.position.set(side * 1.44, vert * 0.17, 1.88);
    group.add(pivot);

    // Wing main beveled delta armor + root fairing cuff + trailing flap rib
    const wingArmorGeos: THREE.BufferGeometry[] = [
      (side === 1 ? rightBladeBase : leftBladeBase).clone(),
      // Root hinge armor cuff
      transformGeo(scaleUVs(new THREE.BoxGeometry(1.15, 0.22, 2.55), 0.35, 0.35), [side * 0.52, vert * 0.05, 0.72]),
      // Mid-span structural rib armor plate on outer face
      transformGeo(
        scaleUVs(new THREE.BoxGeometry(2.45, 0.05, 0.78), 0.35, 0.35),
        [side * 2.35, vert * 0.11, 1.15],
        [0, side * -0.26, 0],
      ),
    ];
    const wingMesh = new THREE.Mesh(mergeGeometries(wingArmorGeos), hullMat);
    pivot.add(wingMesh);

    // Weathered crimson-orange wingtip squadron stripes (L-bar & twin hash bands like concept art)
    const stripeGeos: THREE.BufferGeometry[] = [];
    for (const faceSign of [-1, 1] as const) {
      const yOff = faceSign * 0.103;
      // Wide outer squadron bar
      stripeGeos.push(
        transformGeo(new THREE.BoxGeometry(0.62, 0.014, 1.24), [side * 3.85, yOff, 1.48], [0, side * -0.18, 0]),
      );
      // Parallel thin inboard accent stripe
      stripeGeos.push(
        transformGeo(new THREE.BoxGeometry(0.24, 0.014, 1.38), [side * 3.18, yOff, 1.34], [0, side * -0.2, 0]),
      );
      // Tip longitudinal edge bar connecting the L-marking
      stripeGeos.push(
        transformGeo(new THREE.BoxGeometry(1.05, 0.014, 0.22), [side * 3.62, yOff, 0.96], [0, side * -0.34, 0]),
      );
    }
    const wingStripeMesh = new THREE.Mesh(mergeGeometries(stripeGeos), accentMat);
    pivot.add(wingStripeMesh);

    // Recessed inner-gap mechanical hydraulic actuators, weapon linkage greebles & cannon pod housing
    const mechGeos: THREE.BufferGeometry[] = [];
    const innerY = -vert * 0.115; // Faces into the split gap between upper & lower S-foils!
    // Dual hydraulic actuator piston rods + linkage cylinders visible when S-foils open
    mechGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.065, 0.065, 2.35, 10), [side * 1.45, innerY, 0.65], [0, 0, Math.PI * 0.5]),
    );
    mechGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.048, 0.048, 2.65, 8), [side * 1.65, innerY, 1.12], [0, side * -0.16, Math.PI * 0.5]),
    );
    // Ribbed mechanical actuator collars along the split bay
    for (const rx of [0.55, 1.15, 1.75, 2.35]) {
      mechGeos.push(transformGeo(new THREE.BoxGeometry(0.22, 0.11, 0.86), [side * rx, innerY, 0.92]));
    }
    // Wingtip armored laser cannon pod fairing
    mechGeos.push(transformGeo(new THREE.BoxGeometry(0.32, 0.24, 1.65), [side * 5.26, 0, 1.56]));
    mechGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.14, 0.17, 0.65, 12), [side * 5.26, 0, 0.58], [Math.PI * 0.5, 0, 0]),
    );

    const wingMechMesh = new THREE.Mesh(mergeGeometries(mechGeos), darkMetalMat);
    pivot.add(wingMechMesh);

    // Long wingtip twin-collar laser cannon barrel extending forward along -Z
    const barrelGeos: THREE.BufferGeometry[] = [
      // Main stepped barrel tube
      transformGeo(new THREE.CylinderGeometry(0.072, 0.095, 2.35, 12), [0, 0, -0.78], [Math.PI * 0.5, 0, 0]),
      // Forward slender emitter lance
      transformGeo(new THREE.CylinderGeometry(0.045, 0.064, 0.88, 10), [0, 0, -2.28], [Math.PI * 0.5, 0, 0]),
      // Twin raised heavy cooling collars!
      transformGeo(new THREE.CylinderGeometry(0.115, 0.115, 0.26, 12), [0, 0, -0.42], [Math.PI * 0.5, 0, 0]),
      transformGeo(new THREE.CylinderGeometry(0.105, 0.105, 0.24, 12), [0, 0, -1.28], [Math.PI * 0.5, 0, 0]),
      // Flared flash-suppressor muzzle crown
      transformGeo(new THREE.CylinderGeometry(0.072, 0.048, 0.22, 10), [0, 0, -2.74], [Math.PI * 0.5, 0, 0]),
    ];
    const barrelMesh = new THREE.Mesh(mergeGeometries(barrelGeos), barrelMat);
    barrelMesh.position.set(side * 5.26, 0, 0.42);
    pivot.add(barrelMesh);

    // Exact muzzle tip world-position marker
    const muzzleMarker = new THREE.Object3D();
    muzzleMarker.position.set(side * 5.26, 0, -2.46);
    pivot.add(muzzleMarker);

    // Additive muzzle flash sprite (briefly blooms on triggerMuzzleFlash)
    const flashMat = new THREE.SpriteMaterial({
      map: flashTex,
      color: 0x8ef5ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flashSprite = new THREE.Sprite(flashMat);
    flashSprite.position.copy(muzzleMarker.position);
    flashSprite.scale.set(0.01, 0.01, 1);
    flashSprite.visible = false;
    pivot.add(flashSprite);

    wings.push({
      pivot,
      side,
      vert,
      barrelMesh,
      muzzleMarker,
      flashSprite,
      flashTimer: 0,
    });
  }

  rightBladeBase.dispose();
  leftBladeBase.dispose();

  // =========================================================================
  // 8. FOUR TIGHTLY CLUSTERED BURNT-TITANIUM AFTERBURNER NOZZLES & GLSL PLUMES
  // =========================================================================
  const nozzleOffsets: Array<[number, number, number]> = [
    [-0.6, 0.46, 5.18],
    [0.6, 0.46, 5.18],
    [-0.6, -0.46, 5.18],
    [0.6, -0.46, 5.18],
  ];

  const cowlGeos: THREE.BufferGeometry[] = [];
  const coreGeos: THREE.BufferGeometry[] = [];
  const plumes: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial }> = [];

  // Shared tapered hollow cylinder for Mach shock-diamond plasma plumes:
  // rotateX(+PI/2) + translate(0, 0, 0.5) maps vUv.y=0 to z=0 (nozzle mouth) and vUv.y=1 to z=+1 (tail tip)
  const plumeGeo = new THREE.CylinderGeometry(0.035, 0.36, 1.0, 20, 14, true);
  plumeGeo.rotateX(Math.PI * 0.5);
  plumeGeo.translate(0, 0, 0.5);

  // Thick-walled sculpted burnt-titanium jet nozzle bell (outer cowl + beveled exit lip + inner throat wall)
  const nozzleProfile = [
    new THREE.Vector2(0.49, -0.64),
    new THREE.Vector2(0.51, -0.2),
    new THREE.Vector2(0.475, -0.14),
    new THREE.Vector2(0.43, 0.58),
    new THREE.Vector2(0.41, 0.64),
    new THREE.Vector2(0.365, 0.64),
    new THREE.Vector2(0.35, 0.56),
    new THREE.Vector2(0.33, 0.16),
  ];
  const baseNozzleBell = new THREE.LatheGeometry(nozzleProfile, 20);
  baseNozzleBell.rotateX(Math.PI * 0.5);

  // Inner glowing cyan turbine chamber liner (inward-facing normals looking down the nozzle)
  const coreLinerProfile = [
    new THREE.Vector2(0.345, 0.54),
    new THREE.Vector2(0.325, 0.22),
  ];
  const baseCoreLiner = new THREE.LatheGeometry(coreLinerProfile, 18);
  baseCoreLiner.rotateX(Math.PI * 0.5);

  nozzleOffsets.forEach(([nx, ny, nz], idx) => {
    // Sculpted solid burnt-titanium thruster bell
    cowlGeos.push(transformGeo(baseNozzleBell.clone(), [nx, ny, nz]));
    // Forward stepped heat-ring collar
    cowlGeos.push(transformGeo(new THREE.TorusGeometry(0.495, 0.036, 8, 20), [nx, ny, nz - 0.17]));
    // Exit rim petal accent ring
    cowlGeos.push(transformGeo(new THREE.TorusGeometry(0.422, 0.026, 8, 20), [nx, ny, nz + 0.57]));

    // Incandescent glowing electric-cyan turbine core disc & deep glowing throat liner
    coreGeos.push(transformGeo(new THREE.CircleGeometry(0.33, 18), [nx, ny, nz + 0.23]));
    coreGeos.push(transformGeo(baseCoreLiner.clone(), [nx, ny, nz]));

    // Custom GLSL Mach shock-diamond plasma plume
    const pMat = createPlumeShaderMaterial(idx * 1.73 + 0.4);
    const pMesh = new THREE.Mesh(plumeGeo, pMat);
    pMesh.position.set(nx, ny, nz + 0.54);
    pMesh.name = `Afterburner_Plume_${idx}`;
    group.add(pMesh);
    plumes.push({ mesh: pMesh, mat: pMat });
  });

  baseNozzleBell.dispose();
  baseCoreLiner.dispose();

  const nozzleCowlsMesh = new THREE.Mesh(mergeGeometries(cowlGeos), nozzleOuterMat);
  nozzleCowlsMesh.name = 'Afterburner_Nozzles';
  group.add(nozzleCowlsMesh);

  const nozzleCoresMesh = new THREE.Mesh(mergeGeometries(coreGeos), nozzleCoreMat);
  nozzleCoresMesh.name = 'Afterburner_Cores';
  group.add(nozzleCoresMesh);

  // Subtle cyan engine point light tinting the canted stabilizer fins & trailing wing edges
  const engineLight = new THREE.PointLight(0x46d8ff, 2.2, 13, 2);
  engineLight.position.set(0, 0, 6.45);
  group.add(engineLight);

  // =========================================================================
  // 9. HALO-STYLE HEXAGONAL ENERGY SHIELD SHELL
  // =========================================================================
  const shieldGeo = new THREE.SphereGeometry(1, 36, 24);
  const shieldMat = createHexShieldMaterial();
  const shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
  shieldMesh.scale.set(7.35, 2.55, 6.95);
  shieldMesh.position.set(0, 0.04, 0.05);
  shieldMesh.visible = false;
  shieldMesh.renderOrder = 6;
  shieldMesh.name = 'Energy_Shield';
  group.add(shieldMesh);

  // Ventral ordnance bay launch point marker
  const ordnanceMarker = new THREE.Object3D();
  ordnanceMarker.position.set(0, -0.84, -0.68);
  group.add(ordnanceMarker);

  // --- Dynamic Animation State ---
  const minDihedral = THREE.MathUtils.degToRad(3);
  const maxDihedral = THREE.MathUtils.degToRad(14);
  let currentDihedral = maxDihedral;
  let smoothThrottle = 0.7;
  let smoothBoost = 0.0;
  let rechargeAlpha = 0.0;

  function update(dt: number, state: PlayerState, time: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);

    // 1. Articulated S-foil wings: smooth sweep between ±3° (boost/cruise) and ±14° (combat X-stance)
    const targetDihedral = THREE.MathUtils.lerp(
      minDihedral,
      maxDihedral,
      THREE.MathUtils.clamp(state.sFoilOpen, 0, 1),
    );
    const wingLerp = 1 - Math.exp(-8.5 * safeDt);
    currentDihedral += (targetDihedral - currentDihedral) * wingLerp;

    for (let i = 0; i < wings.length; i++) {
      const w = wings[i];
      // Right (+1) upper (+1) -> +angle; Right (+1) lower (-1) -> -angle;
      // Left (-1) upper (+1) -> -angle; Left (-1) lower (-1) -> +angle.
      w.pivot.rotation.z = w.side * w.vert * currentDihedral;

      // Muzzle flash decay & crisp cannon recoil kickback
      if (w.flashTimer > 0) {
        w.flashTimer = Math.max(0, w.flashTimer - safeDt * 13.5);
        const f = w.flashTimer;
        if (f > 0.002) {
          w.flashSprite.visible = true;
          const s = 0.55 + f * 1.25;
          w.flashSprite.scale.set(s, s, 1);
          w.flashSprite.material.opacity = Math.min(1, f * 1.4);
          w.barrelMesh.position.z = 0.42 + f * 0.24;
        } else {
          w.flashSprite.visible = false;
          w.flashSprite.material.opacity = 0;
          w.barrelMesh.position.z = 0.42;
        }
      }
    }

    // 2. Afterburner Mach shock-diamond plumes, incandescent turbine cores & rear engine light
    const targetThrottle = THREE.MathUtils.clamp(state.throttle, 0.08, 1.65);
    const boostFromThrottle = THREE.MathUtils.clamp((state.throttle - 0.95) / 0.55, 0, 1.1);
    const boostFromG = THREE.MathUtils.clamp((state.gForce - 2.0) / 5.5, 0, 0.65);
    const targetBoost = Math.min(1.4, boostFromThrottle + boostFromG);

    const engLerp = 1 - Math.exp(-10.0 * safeDt);
    smoothThrottle += (targetThrottle - smoothThrottle) * engLerp;
    smoothBoost += (targetBoost - smoothBoost) * engLerp;

    const plumeLength = 1.25 + smoothThrottle * 2.55 + smoothBoost * 3.1;
    const plumeWidth = 0.86 + smoothThrottle * 0.16 + smoothBoost * 0.2;

    for (let i = 0; i < plumes.length; i++) {
      const p = plumes[i];
      p.mesh.scale.set(plumeWidth, plumeWidth, plumeLength);
      p.mat.uniforms.uTime.value = time;
      p.mat.uniforms.uThrottle.value = smoothThrottle;
      p.mat.uniforms.uBoost.value = smoothBoost;
    }

    nozzleCoreMat.emissiveIntensity = 1.5 + smoothThrottle * 1.65 + smoothBoost * 1.9;
    engineLight.intensity = 1.15 + smoothThrottle * 1.55 + smoothBoost * 1.95;

    // 3. Laser barrel thermal glow feedback when weapon heat runs high
    const heatGlow = state.laserOverheated
      ? 1.6 + 0.4 * Math.sin(time * 18.0)
      : THREE.MathUtils.clamp((state.laserHeat - 0.52) / 0.48, 0, 1) * 1.25;
    barrelMat.emissiveIntensity = heatGlow;

    // 4. Subtle cockpit console & dorsal spine telemetry pulse
    amberGlowMat.emissiveIntensity = 1.65 + 0.18 * Math.sin(time * 3.2);
    statusCyanMat.emissiveIntensity = 1.7 + 0.45 * Math.sin(time * 5.0);

    // 5. Halo-style hexagonal energy shield shell (invisible unless hit or recharging)
    const targetRecharge = state.shieldRecharging ? 1.0 : 0.0;
    rechargeAlpha += (targetRecharge - rechargeAlpha) * (1 - Math.exp(-5.5 * safeDt));
    const flashVal = THREE.MathUtils.clamp(state.shieldFlash, 0, 1);

    shieldMat.uniforms.uTime.value = time;
    shieldMat.uniforms.uFlash.value = flashVal;
    shieldMat.uniforms.uRecharge.value = rechargeAlpha;
    shieldMesh.visible = flashVal > 0.004 || rechargeAlpha > 0.004;
  }

  function getMuzzleWorldPositions(): THREE.Vector3[] {
    group.updateMatrixWorld(true);
    return wings.map((w) => {
      const v = new THREE.Vector3();
      w.muzzleMarker.getWorldPosition(v);
      return v;
    });
  }

  function getOrdnanceWorldPosition(): THREE.Vector3 {
    group.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    ordnanceMarker.getWorldPosition(v);
    return v;
  }

  function triggerMuzzleFlash(barrelIndex: number): void {
    const idx = ((barrelIndex % wings.length) + wings.length) % wings.length;
    const w = wings[idx];
    w.flashTimer = 1.0;
    w.flashSprite.visible = true;
    w.flashSprite.material.rotation = Math.random() * Math.PI * 2;
    w.flashSprite.material.opacity = 1.0;
    w.flashSprite.scale.set(1.8, 1.8, 1);
    w.barrelMesh.position.z = 0.66;
  }

  // Initialize wing stance cleanly at combat X-stance on creation
  for (const w of wings) {
    w.pivot.rotation.z = w.side * w.vert * currentDihedral;
  }

  return {
    group,
    update,
    getMuzzleWorldPositions,
    getOrdnanceWorldPosition,
    triggerMuzzleFlash,
  };
}
