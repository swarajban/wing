import * as THREE from 'three';
import type { PlayerState } from '../types';
import { createHullPBRMaps } from './textures';

export type ShieldHitKind = 'laser' | 'missile' | 'emp' | 'torpedo';

export interface ValkyrieRig {
  group: THREE.Group;
  update(dt: number, state: PlayerState, time: number): void;
  getMuzzleWorldPositions(): THREE.Vector3[];
  getOrdnanceWorldPosition(): THREE.Vector3;
  triggerMuzzleFlash(barrelIndex: number): void;
  triggerShieldHit(worldImpactDir?: THREE.Vector3, kind?: ShieldHitKind): void;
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

/**
 * Builds a seamless, watertight ship-conformal energy shield shell from one or more
 * ship hull/wing geometries (already in their target parent space).
 * Converts to non-indexed triangles, welds shared vertices by quantized (0.005) position
 * to accumulate angle-weighted smooth outward normals, and inflates along those smooth
 * normals so sharp faceted hulls & beveled wings expand without splitting edges apart.
 */
function createConformalShieldGeometry(
  geometries: THREE.BufferGeometry[],
  inflateOffset: number,
): THREE.BufferGeometry {
  const sources: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (const raw of geometries) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    const pos = g.getAttribute('position');
    if (pos && pos.count > 0) {
      totalVerts += pos.count;
      sources.push(g);
    } else {
      g.dispose();
    }
  }

  const positions = new Float32Array(totalVerts * 3);
  let vOffset = 0;
  for (const g of sources) {
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const i3 = (vOffset + i) * 3;
      positions[i3] = pos.getX(i);
      positions[i3 + 1] = pos.getY(i);
      positions[i3 + 2] = pos.getZ(i);
    }
    vOffset += pos.count;
    g.dispose();
  }

  const INV_QUANT = 200; // 1 / 0.005
  const normalAccum = new Map<string, [number, number, number]>();
  const vertKeys = new Array<string>(totalVerts);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fn = new THREE.Vector3();

  const quantKey = (x: number, y: number, z: number): string =>
    `${Math.round(x * INV_QUANT)},${Math.round(y * INV_QUANT)},${Math.round(z * INV_QUANT)}`;

  for (let i = 0; i + 2 < totalVerts; i += 3) {
    const i0 = i * 3;
    const i1 = (i + 1) * 3;
    const i2 = (i + 2) * 3;

    a.set(positions[i0], positions[i0 + 1], positions[i0 + 2]);
    b.set(positions[i1], positions[i1 + 1], positions[i1 + 2]);
    c.set(positions[i2], positions[i2 + 1], positions[i2 + 2]);

    const k0 = quantKey(a.x, a.y, a.z);
    const k1 = quantKey(b.x, b.y, b.z);
    const k2 = quantKey(c.x, c.y, c.z);
    vertKeys[i] = k0;
    vertKeys[i + 1] = k1;
    vertKeys[i + 2] = k2;

    e1.subVectors(b, a);
    e2.subVectors(c, a);
    fn.crossVectors(e1, e2);
    const fnLenSq = fn.lengthSq();
    if (fnLenSq < 1e-12) continue;
    fn.divideScalar(Math.sqrt(fnLenSq));

    const abLen = e1.length();
    const acLen = e2.length();
    const w0 =
      abLen > 1e-7 && acLen > 1e-7
        ? Math.acos(THREE.MathUtils.clamp(e1.dot(e2) / (abLen * acLen), -1, 1))
        : 1.0;

    e1.subVectors(c, b);
    e2.subVectors(a, b);
    const bcLen = e1.length();
    const baLen = e2.length();
    const w1 =
      bcLen > 1e-7 && baLen > 1e-7
        ? Math.acos(THREE.MathUtils.clamp(e1.dot(e2) / (bcLen * baLen), -1, 1))
        : 1.0;

    const w2 = Math.max(0.01, Math.PI - w0 - w1);

    const accum = (key: string, weight: number) => {
      const existing = normalAccum.get(key);
      if (existing) {
        existing[0] += fn.x * weight;
        existing[1] += fn.y * weight;
        existing[2] += fn.z * weight;
      } else {
        normalAccum.set(key, [fn.x * weight, fn.y * weight, fn.z * weight]);
      }
    };

    accum(k0, w0);
    accum(k1, w1);
    accum(k2, w2);
  }

  for (const vec of normalAccum.values()) {
    const len = Math.hypot(vec[0], vec[1], vec[2]);
    if (len > 1e-7) {
      vec[0] /= len;
      vec[1] /= len;
      vec[2] /= len;
    } else {
      vec[0] = 0;
      vec[1] = 1;
      vec[2] = 0;
    }
  }

  const normals = new Float32Array(totalVerts * 3);
  for (let i = 0; i < totalVerts; i++) {
    const i3 = i * 3;
    const sn = normalAccum.get(vertKeys[i]);
    const nx = sn ? sn[0] : 0;
    const ny = sn ? sn[1] : 1;
    const nz = sn ? sn[2] : 0;

    positions[i3] += nx * inflateOffset;
    positions[i3 + 1] += ny * inflateOffset;
    positions[i3 + 2] += nz * inflateOffset;

    normals[i3] = nx;
    normals[i3 + 1] = ny;
    normals[i3 + 2] = nz;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.computeBoundingSphere();
  return out;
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

function setShadowFlags(mesh: THREE.Mesh, cast = true, receive = true): THREE.Mesh {
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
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
      pushTri(
        center,
        p1,
        p0,
        [0.5, 0.5],
        [0.5 + p1[0] * 0.2, 0.5 + p1[1] * 0.2],
        [0.5 + p0[0] * 0.2, 0.5 + p0[1] * 0.2],
      );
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
      pushTri(
        center,
        p0,
        p1,
        [0.5, 0.5],
        [0.5 + p0[0] * 0.2, 0.5 + p0[1] * 0.2],
        [0.5 + p1[0] * 0.2, 0.5 + p1[1] * 0.2],
      );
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

interface BattleDamageUniforms {
  uDamage: { value: number };
  uDamageSeed: { value: number };
  uTime: { value: number };
}

/**
 * Injects ultra-lean real-time procedural 3D object-space battle damage into a MeshStandardMaterial:
 * - Early-outs on `uDamage > 0.01` so pristine hulls pay near-zero fragment cost
 * - 1-octave trig/hash 3D scorch & streak function (~4-6 ALU ops, instant iOS Metal compile)
 * - Visible charred carbon blast-scorch patches, glowing cherry-orange -> molten-amber streaks,
 *   and critical electric micro-spark flickers as hull damage climbs
 */
function applyHullBattleDamageShader(
  mat: THREE.MeshStandardMaterial,
  uniforms: BattleDamageUniforms,
  cacheKey: string,
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDamage = uniforms.uDamage;
    shader.uniforms.uDamageSeed = uniforms.uDamageSeed;
    shader.uniforms.uTime = uniforms.uTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vObjPos;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vObjPos = position;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vObjPos;
        uniform float uDamage;
        uniform float uDamageSeed;
        uniform float uTime;

        // Ultra-fast 1-octave trig 3D scorch field (~4 ALU ops, zero loops)
        float bd_scorch3(vec3 p) {
          vec3 s = sin(p + cos(p.yzx * 1.43 + p.zxy * 0.71));
          return dot(s, vec3(0.18, 0.16, 0.16)) + 0.5;
        }

        float bd_hash1(vec3 p) {
          return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float bdCharMask = 0.0;
        vec3 bdDamageEmissive = vec3(0.0);
        if (uDamage > 0.01) {
          vec3 seedOff = vec3(uDamageSeed * 1.37, uDamageSeed * 2.91, uDamageSeed * 0.73);
          vec3 scorchP = vObjPos * vec3(0.95, 1.12, 0.68) + seedOff;
          float baseField = bd_scorch3(scorchP);
          float streakWave = sin(dot(scorchP, vec3(1.85, 2.15, 0.78)) + baseField * 4.4);
          float streakRidge = pow(clamp(1.0 - abs(streakWave), 0.0, 1.0), 4.5);

          float dmgChar = smoothstep(0.04, 0.94, uDamage);
          float threshold = mix(0.78, 0.34, dmgChar);
          float patchMask = smoothstep(threshold, threshold + 0.15, baseField + streakRidge * 0.22);
          float sootHalo = smoothstep(threshold - 0.14, threshold + 0.05, baseField) * 0.55;
          float charGain = smoothstep(0.02, 0.30, uDamage);
          bdCharMask = clamp(max(patchMask, sootHalo) * charGain, 0.0, 1.0);

          // Charred carbon blast-scorch (#141214 in linear space) + feathered outer soot rim
          vec3 charCarbon = vec3(0.008, 0.007, 0.0085);
          vec3 sootTint = vec3(0.030, 0.024, 0.022);
          diffuseColor.rgb = mix(diffuseColor.rgb, sootTint, sootHalo * charGain * 0.72);
          diffuseColor.rgb = mix(diffuseColor.rgb, charCarbon, patchMask * charGain * 0.92);

          // Glowing cherry-orange -> molten-amber plasma burns & molten hull streaks
          if (uDamage > 0.35) {
            float moltenLvl = smoothstep(0.35, 0.95, uDamage);
            float rimBand = smoothstep(threshold - 0.03, threshold + 0.045, baseField)
                          * (1.0 - smoothstep(threshold + 0.045, threshold + 0.14, baseField));
            float hotStreak = streakRidge * (0.45 + 0.55 * patchMask);
            float burnGash = (rimBand * 0.95 + hotStreak * 1.45) * moltenLvl;

            float heatPulse = 0.78 + 0.22 * sin(uTime * 3.8 + baseField * 11.0 + uDamageSeed);
            vec3 emberCol = mix(vec3(0.96, 0.14, 0.02), vec3(1.0, 0.56, 0.08), clamp(burnGash * 1.15, 0.0, 1.0));
            emberCol = mix(emberCol, vec3(1.0, 0.92, 0.58), clamp(hotStreak * moltenLvl * 0.85, 0.0, 1.0));
            bdDamageEmissive += emberCol * burnGash * heatPulse * (1.45 + moltenLvl * 1.40);
          }

          // Critical damage (<32% hull): erratic electric micro-spark flickers along damaged streaks
          if (uDamage > 0.68) {
            float critLvl = smoothstep(0.68, 0.98, uDamage);
            vec3 sparkCell = floor(vObjPos * 2.5 + seedOff * 0.5);
            float cellId = bd_hash1(sparkCell);
            float phase = uTime * (9.0 + cellId * 11.0) + cellId * 37.0;
            float strobe = step(0.86 - critLvl * 0.11, bd_hash1(sparkCell + floor(phase) * 0.19));
            float fracPhase = fract(phase);
            float localPulse = smoothstep(0.0, 0.14, fracPhase) * (1.0 - smoothstep(0.18, 0.56, fracPhase));
            float sparkMask = streakRidge * strobe * localPulse * (0.35 + 0.65 * bdCharMask) * critLvl;
            vec3 sparkCol = mix(vec3(0.32, 0.84, 1.0), vec3(0.96, 0.98, 1.0), streakRidge);
            bdDamageEmissive += sparkCol * sparkMask * 4.2;
          }
        }
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.95, bdCharMask);
        `,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `
        #include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.06, bdCharMask);
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += bdDamageEmissive;
        `,
      );
  };
}

/**
 * Generates 4 distinct 256x256 procedural ILM-style optical muzzle-flash textures so every
 * Valkyrie twin-linked plasma discharge looks organic, crisp, and visually unique:
 * - Variant 0: Razor-sharp asymmetric 4-point ice-blue plasma star + electric-violet horizontal anamorphic streak
 * - Variant 1: Intense 6-ray cobalt-blue corona burst + concentric cyan lens-halo ring
 * - Variant 2: Violent ragged twin-jet plasma discharge (electric-blue core + vivid neon-purple side wisps)
 * - Variant 3: Blinding compact white-cyan starflare with tilted diagonal violet diffraction spikes
 */
function createValkyrieMuzzleTextures(): THREE.CanvasTexture[] {
  const size = 256;
  const cx = size * 0.5;
  const cy = size * 0.5;

  const makeCanvas = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'lighter';
    return [canvas, ctx];
  };

  const toTexture = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const drawDiamondSpike = (
    ctx: CanvasRenderingContext2D,
    lenNeg: number,
    lenPos: number,
    halfWidth: number,
    angleRad: number,
    colorOuter: string,
    colorMid: string,
    alphaCore = 1.0,
  ) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    const grad = ctx.createLinearGradient(-lenNeg, 0, lenPos, 0);
    grad.addColorStop(0.0, 'rgba(138,44,255,0.0)');
    grad.addColorStop(0.18, colorOuter);
    grad.addColorStop(0.38, colorMid);
    grad.addColorStop(0.5, `rgba(244,250,255,${alphaCore})`);
    grad.addColorStop(0.62, colorMid);
    grad.addColorStop(0.82, colorOuter);
    grad.addColorStop(1.0, 'rgba(138,44,255,0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-lenNeg, 0);
    ctx.lineTo(0, -halfWidth);
    ctx.lineTo(lenPos, 0);
    ctx.lineTo(0, halfWidth);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawCore = (ctx: CanvasRenderingContext2D, radius: number, midColor: string, outerColor: string) => {
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    core.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    core.addColorStop(0.42, midColor);
    core.addColorStop(1.0, outerColor);
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  };

  // --- VARIANT 0: Razor-sharp asymmetric 4-point ice-blue plasma star + electric-violet horizontal anamorphic streak ---
  const [c0, ctx0] = makeCanvas();
  {
    const halo = ctx0.createRadialGradient(cx, cy, 0, cx, cy, size * 0.34);
    halo.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    halo.addColorStop(0.16, 'rgba(182,232,255,0.92)');
    halo.addColorStop(0.42, 'rgba(74,132,255,0.44)');
    halo.addColorStop(0.74, 'rgba(154,60,255,0.20)');
    halo.addColorStop(1.0, 'rgba(110,24,245,0.0)');
    ctx0.fillStyle = halo;
    ctx0.fillRect(0, 0, size, size);

    // Asymmetric wide horizontal electric-violet -> ice-blue anamorphic streak
    drawDiamondSpike(ctx0, size * 0.49, size * 0.46, 9.5, 0.0, 'rgba(164,62,255,0.58)', 'rgba(72,142,255,0.78)', 0.98);
    drawDiamondSpike(ctx0, size * 0.48, size * 0.44, 3.6, 0.0, 'rgba(146,162,255,0.72)', 'rgba(206,238,255,0.98)', 1.0);
    // Razor asymmetric vertical ice-blue star spikes
    drawDiamondSpike(ctx0, size * 0.39, size * 0.33, 6.8, Math.PI * 0.5 + 0.03, 'rgba(150,74,255,0.46)', 'rgba(92,168,255,0.72)', 0.94);
    drawDiamondSpike(ctx0, size * 0.35, size * 0.29, 2.8, Math.PI * 0.5 + 0.03, 'rgba(176,204,255,0.68)', 'rgba(226,246,255,0.96)', 1.0);
    // Subtle crisp secondary micro-needles
    drawDiamondSpike(ctx0, size * 0.22, size * 0.18, 3.0, Math.PI * 0.24, 'rgba(172,82,255,0.42)', 'rgba(112,184,255,0.62)', 0.84);
    drawDiamondSpike(ctx0, size * 0.19, size * 0.24, 3.0, -Math.PI * 0.26, 'rgba(172,82,255,0.42)', 'rgba(112,184,255,0.62)', 0.84);
    drawCore(ctx0, size * 0.125, 'rgba(214,242,255,0.98)', 'rgba(92,142,255,0.0)');
  }

  // --- VARIANT 1: Intense 6-ray cobalt-blue corona burst + concentric cyan lens-halo ring ---
  const [c1, ctx1] = makeCanvas();
  {
    const corona = ctx1.createRadialGradient(cx, cy, 0, cx, cy, size * 0.38);
    corona.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    corona.addColorStop(0.20, 'rgba(152,216,255,0.94)');
    corona.addColorStop(0.48, 'rgba(48,108,255,0.48)');
    corona.addColorStop(0.78, 'rgba(84,64,255,0.16)');
    corona.addColorStop(1.0, 'rgba(40,60,220,0.0)');
    ctx1.fillStyle = corona;
    ctx1.fillRect(0, 0, size, size);

    // Concentric optical cyan lens-halo ring
    const ringGrad = ctx1.createRadialGradient(cx, cy, size * 0.18, cx, cy, size * 0.34);
    ringGrad.addColorStop(0.0, 'rgba(64,225,255,0.0)');
    ringGrad.addColorStop(0.35, 'rgba(72,228,255,0.34)');
    ringGrad.addColorStop(0.50, 'rgba(178,246,255,0.58)');
    ringGrad.addColorStop(0.65, 'rgba(92,146,255,0.28)');
    ringGrad.addColorStop(1.0, 'rgba(112,62,255,0.0)');
    ctx1.fillStyle = ringGrad;
    ctx1.beginPath();
    ctx1.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
    ctx1.fill();

    // 6-ray cobalt-blue optical corona spikes (3 crossing axes, varied lengths)
    const rayAngles = [0.06, Math.PI / 3 + 0.04, (2 * Math.PI) / 3 - 0.05];
    const rayLens: Array<[number, number, number]> = [
      [size * 0.45, size * 0.43, 6.2],
      [size * 0.39, size * 0.35, 5.4],
      [size * 0.36, size * 0.41, 5.4],
    ];
    for (let r = 0; r < 3; r++) {
      const [ln, lp, hw] = rayLens[r];
      drawDiamondSpike(ctx1, ln, lp, hw, rayAngles[r], 'rgba(76,118,255,0.52)', 'rgba(96,198,255,0.82)', 0.96);
      drawDiamondSpike(ctx1, ln * 0.9, lp * 0.9, hw * 0.42, rayAngles[r], 'rgba(130,224,255,0.72)', 'rgba(225,248,255,0.98)', 1.0);
    }
    drawCore(ctx1, size * 0.14, 'rgba(196,242,255,0.96)', 'rgba(56,128,255,0.0)');
  }

  // --- VARIANT 2: Violent ragged twin-jet plasma discharge (bright electric-blue core + vivid neon-purple side wisps) ---
  const [c2, ctx2] = makeCanvas();
  {
    const burst = ctx2.createRadialGradient(cx, cy, 0, cx, cy, size * 0.35);
    burst.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    burst.addColorStop(0.18, 'rgba(176,220,255,0.95)');
    burst.addColorStop(0.44, 'rgba(86,112,255,0.50)');
    burst.addColorStop(0.76, 'rgba(178,48,255,0.22)');
    burst.addColorStop(1.0, 'rgba(130,20,240,0.0)');
    ctx2.fillStyle = burst;
    ctx2.fillRect(0, 0, size, size);

    // Ragged twin lateral plasma discharge jets venting outward with vivid neon-purple outer wisps
    const drawRaggedJet = (dir: -1 | 1, tilt: number, reach: number, spread: number) => {
      ctx2.save();
      ctx2.translate(cx, cy);
      ctx2.rotate(tilt);
      const grad = ctx2.createLinearGradient(0, 0, dir * reach, 0);
      grad.addColorStop(0.0, 'rgba(248,252,255,0.98)');
      grad.addColorStop(0.24, 'rgba(112,188,255,0.88)');
      grad.addColorStop(0.58, 'rgba(176,68,255,0.58)');
      grad.addColorStop(1.0, 'rgba(148,26,255,0.0)');
      ctx2.fillStyle = grad;
      ctx2.beginPath();
      ctx2.moveTo(0, -spread * 0.42);
      ctx2.lineTo(dir * reach * 0.34, -spread * 0.88);
      ctx2.lineTo(dir * reach * 0.56, -spread * 0.36);
      ctx2.lineTo(dir * reach * 0.84, -spread * 0.62);
      ctx2.lineTo(dir * reach, 0);
      ctx2.lineTo(dir * reach * 0.78, spread * 0.56);
      ctx2.lineTo(dir * reach * 0.52, spread * 0.28);
      ctx2.lineTo(dir * reach * 0.28, spread * 0.78);
      ctx2.lineTo(0, spread * 0.42);
      ctx2.closePath();
      ctx2.fill();
      ctx2.restore();
    };

    drawRaggedJet(1, 0.08, size * 0.47, 22);
    drawRaggedJet(-1, -0.10, size * 0.45, 20);
    drawRaggedJet(1, -0.34, size * 0.33, 13);
    drawRaggedJet(-1, 0.30, size * 0.31, 12);

    // Sharp electric-blue cross core & energetic neon-purple plasma flecks
    drawDiamondSpike(ctx2, size * 0.46, size * 0.47, 4.2, -0.02, 'rgba(186,62,255,0.62)', 'rgba(98,176,255,0.92)', 1.0);
    drawDiamondSpike(ctx2, size * 0.26, size * 0.29, 4.0, Math.PI * 0.52, 'rgba(180,58,255,0.52)', 'rgba(128,196,255,0.84)', 0.96);

    const flecks: Array<[number, number, number]> = [
      [-62, -18, 4.2],
      [68, 14, 3.8],
      [-48, 24, 3.2],
      [54, -22, 3.6],
      [-84, 6, 2.8],
      [86, -8, 2.6],
      [22, -46, 2.8],
      [-26, 44, 2.6],
    ];
    for (const [fx, fy, fr] of flecks) {
      const fg = ctx2.createRadialGradient(cx + fx, cy + fy, 0, cx + fx, cy + fy, fr * 2.4);
      fg.addColorStop(0.0, 'rgba(246,248,255,0.95)');
      fg.addColorStop(0.45, 'rgba(186,74,255,0.68)');
      fg.addColorStop(1.0, 'rgba(136,30,255,0.0)');
      ctx2.fillStyle = fg;
      ctx2.beginPath();
      ctx2.arc(cx + fx, cy + fy, fr * 2.4, 0, Math.PI * 2);
      ctx2.fill();
    }
    drawCore(ctx2, size * 0.135, 'rgba(202,232,255,0.98)', 'rgba(116,96,255,0.0)');
  }

  // --- VARIANT 3: Blinding compact white-cyan starflare with tilted diagonal violet diffraction spikes ---
  const [c3, ctx3] = makeCanvas();
  {
    const tightGlow = ctx3.createRadialGradient(cx, cy, 0, cx, cy, size * 0.28);
    tightGlow.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    tightGlow.addColorStop(0.24, 'rgba(204,248,255,0.96)');
    tightGlow.addColorStop(0.55, 'rgba(92,196,255,0.44)');
    tightGlow.addColorStop(1.0, 'rgba(148,54,255,0.0)');
    ctx3.fillStyle = tightGlow;
    ctx3.fillRect(0, 0, size, size);

    // Long razor-thin tilted diagonal violet diffraction spikes (~24° and ~114°)
    const tiltA = 0.42;
    const tiltB = tiltA + Math.PI * 0.5;
    drawDiamondSpike(ctx3, size * 0.48, size * 0.46, 5.2, tiltA, 'rgba(174,64,255,0.64)', 'rgba(118,214,255,0.86)', 1.0);
    drawDiamondSpike(ctx3, size * 0.46, size * 0.44, 2.0, tiltA, 'rgba(196,130,255,0.78)', 'rgba(232,252,255,1.0)', 1.0);
    drawDiamondSpike(ctx3, size * 0.44, size * 0.47, 5.0, tiltB, 'rgba(174,64,255,0.62)', 'rgba(118,214,255,0.84)', 1.0);
    drawDiamondSpike(ctx3, size * 0.42, size * 0.45, 2.0, tiltB, 'rgba(196,130,255,0.76)', 'rgba(232,252,255,1.0)', 1.0);

    // Subtle crisp horizontal cyan lens glint
    drawDiamondSpike(ctx3, size * 0.34, size * 0.34, 3.2, 0.0, 'rgba(128,96,255,0.40)', 'rgba(140,238,255,0.76)', 0.94);

    // Compact blinding diamond-white starflare core
    drawCore(ctx3, size * 0.155, 'rgba(226,252,255,1.0)', 'rgba(104,212,255,0.0)');
  }

  return [toTexture(c0), toTexture(c1), toTexture(c2), toTexture(c3)];
}

/**
 * Custom GLSL ShaderMaterial for photographic translucent Mach shock-diamond exhaust plumes:
 * wispy pale-blue outer supersonic sheath + 3 crisp internal bright cyan shock diamonds
 * with controlled HDR output so the dark metallic nozzle lips stay razor-sharp under bloom.
 */
function createPlumeShaderMaterial(seed: number): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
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

        // Subtle high-frequency supersonic shear flutter along plume tail
        float t = uv.y;
        float wave = sin(t * 19.0 - uTime * 46.0 + uSeed) * 0.028
                   + cos(t * 31.0 - uTime * 68.0 + uSeed * 1.9) * 0.015;
        // Slight Mach pinch right behind nozzle mouth, then smooth expansion & taper
        float pinch = 1.0 - 0.14 * exp(-pow((t - 0.14) * 9.0, 2.0));
        float flare = pinch * (1.0 + wave * smoothstep(0.06, 0.85, t) * (0.65 + uThrottle * 0.45 + uBoost * 0.65));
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
        float t = clamp(vUv.y, 0.0, 1.0); // 0 = recessed inside nozzle exit, 1 = wispy tail tip

        // Smooth cylindrical falloff tuned so plumes & Mach shock diamonds read cleanly from BOTH
        // 3/4 hero angles and directly behind in chase camera
        float facing = clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.0, 1.0);
        float outerSheath = mix(0.32, 1.0, pow(facing, 0.92));
        float innerAxis = mix(0.26, 1.0, pow(facing, 1.85));

        // Subtle animated wispy gas filaments streaming down the exhaust cone
        float angle = vUv.x * 6.2831853;
        float wisp = 0.78 + 0.22 * sin(angle * 5.0 + t * 14.0 - uTime * 28.0 + uSeed)
                          * cos(angle * 3.0 - t * 9.0 + uTime * 20.0);

        // 3 crisp discrete internal Mach shock diamonds along the exhaust stream
        float jitter = sin(uTime * 38.0 + uSeed * 4.1) * 0.012;
        float d1 = exp(-pow((t - (0.14 + jitter)) / 0.055, 2.0));
        float d2 = exp(-pow((t - (0.37 - jitter)) / 0.072, 2.0)) * 0.78;
        float d3 = exp(-pow((t - (0.62 + jitter * 0.7)) / 0.088, 2.0)) * 0.52;
        float shockDiamonds = (d1 + d2 + d3) * innerAxis * (0.92 + uBoost * 0.65);

        // Smooth entry fade inside nozzle lip + gradual translucent tail dissipation
        float entryMask = smoothstep(0.0, 0.05, t);
        float tailFade = pow(max(1.0 - t, 0.0), 1.45) * smoothstep(1.0, 0.76, t);
        float throatGlow = exp(-t * 8.5) * innerAxis * 0.48;

        float flicker = 0.92 + 0.08 * sin(uTime * 52.0 + uSeed * 6.7 + t * 8.0);
        float power = (0.58 + uThrottle * 0.48 + uBoost * 0.38) * flicker;

        // Translucent pale-blue/ice-cyan sheath -> bright electric-cyan shock cores
        vec3 paleBlueSheath = vec3(0.24, 0.60, 0.98);
        vec3 electricCyan = vec3(0.32, 0.88, 1.0);
        vec3 shockWhite = vec3(0.86, 0.98, 1.0);

        float sheathDensity = tailFade * outerSheath * wisp * 0.58 * entryMask;
        float coreDensity = (throatGlow + shockDiamonds * 0.95) * entryMask;

        vec3 col = paleBlueSheath * sheathDensity * 1.05
                 + mix(electricCyan, shockWhite, clamp(shockDiamonds * 0.9 + throatGlow * 0.5, 0.0, 1.0)) * coreDensity * 1.25;

        col *= power;

        float alpha = clamp((sheathDensity * 0.9 + coreDensity * 0.98) * power, 0.0, 0.86);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  mat.customProgramCacheKey = () => 'wing_valkyrie_plume';
  return mat;
}

/**
 * Translucent icy-white/cyan high-G wingtip condensation vortex GLSL shader:
 * additive feathered ribbon that whips out behind each S-foil wingtip pod during
 * high-G pulls, loops, rolls, and hard high-speed carves, with smooth tip/tail fade
 * and supersonic helical vapor shimmer.
 */
function createWingtipVaporMaterial(seed: number): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uSeed: { value: seed },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uSeed;

      void main() {
        vUv = uv;
        vec3 pos = position;

        // uv.y = 0 at tight wingtip pod genesis (+0z), 1 at diffused trailing tail (+1z)
        float t = clamp(uv.y, 0.0, 1.0);
        float swayEnv = smoothstep(0.04, 0.92, t) * (0.45 + uIntensity * 0.55);
        float spiralPhase = t * 14.0 - uTime * 36.0 + uSeed;
        pos.x += sin(spiralPhase) * 0.036 * swayEnv;
        pos.y += cos(spiralPhase) * 0.036 * swayEnv;

        float shimmerRadial = 1.0 + 0.14 * sin(t * 24.0 - uTime * 54.0 + uSeed * 2.1) * swayEnv;
        pos.xy *= shimmerRadial;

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
      uniform float uIntensity;
      uniform float uSeed;

      void main() {
        float t = clamp(vUv.y, 0.0, 1.0);

        // Soft feathered cylindrical edges so vapor never shows hard polygon edges
        float facing = clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.0, 1.0);
        float feather = pow(facing, 1.35);

        // Smooth condensation onset off the wingtip pod + graceful aerodynamic tail dissipation
        float tipFade = smoothstep(0.0, 0.075, t);
        float tailFade = pow(max(1.0 - t, 0.0), 1.65) * smoothstep(1.0, 0.72, t);

        // Helical vortex core filaments & supersonic pressure shimmer
        float angle = vUv.x * 6.2831853;
        float vortexWisp = 0.72 + 0.28 * sin(angle * 2.0 + t * 18.0 - uTime * 38.0 + uSeed);
        float shimmer = 0.86 + 0.14 * sin(t * 32.0 - uTime * 62.0 + uSeed * 3.7);

        float density = tipFade * tailFade * feather * vortexWisp * shimmer * uIntensity;
        float alpha = clamp(density * 0.72, 0.0, 0.78);
        if (alpha < 0.004) discard;

        vec3 paleCyan = vec3(0.56, 0.88, 1.0);
        vec3 icyWhite = vec3(0.94, 0.98, 1.0);
        vec3 col = mix(paleCyan, icyWhite, clamp(feather * 0.68 + (1.0 - t) * 0.36, 0.0, 1.0));

        gl_FragColor = vec4(col * density * 0.95, alpha);
      }
    `,
  });
  mat.customProgramCacheKey = () => 'wing_valkyrie_vapor';
  return mat;
}

/**
 * Lightweight custom GLSL ShaderMaterial for the 3D in-world shrinking parry glint ring:
 * razor-sharp luminous inner ring edge + 4 crisp cardinal glint ticks at 0°/90°/180°/270°
 * + subtle high-frequency energy shimmer and white-gold sweet-spot flare.
 */
function createParryRingShaderMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Vector3(1.8, 0.55, 0.35) },
      uOpacity: { value: 0.0 },
      uGlint: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocalPos;

      void main() {
        vLocalPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vLocalPos;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uGlint;
      uniform float uTime;

      void main() {
        float r = length(vLocalPos);
        float radialT = clamp((r - 0.84) / 0.16, 0.0, 1.0);
        float ang = atan(vLocalPos.y, vLocalPos.x);

        // Smooth edge anti-aliasing so ring polygon stays razor-clean at any scale
        float innerAA = smoothstep(0.0, 0.09, radialT);
        float outerAA = 1.0 - smoothstep(0.86, 1.0, radialT);

        // Razor-sharp luminous inner ring edge + sleek outer energy halo
        float sharpEdge = exp(-pow((radialT - 0.15) / 0.085, 2.0)) * innerAA;
        float innerCore = exp(-pow((radialT - 0.15) / 0.04, 2.0)) * innerAA;
        float outerHalo = exp(-pow((radialT - 0.36) / 0.34, 2.0)) * 0.36 * innerAA * outerAA;

        // 4 crisp radial glint ticks at 0°/90°/180°/270°
        float cos4 = max(0.0, cos(ang * 4.0));
        float tickRadial = smoothstep(0.02, 0.14, radialT) * (1.0 - smoothstep(0.82, 1.0, radialT));
        float tickSharp = pow(cos4, 68.0) * tickRadial;
        float tickFlare = pow(cos4, 20.0) * tickRadial * (0.20 + uGlint * 0.88);

        // Subtle animated energy shimmer + sweet-spot/deflect pulse
        float shimmer = 0.88 + 0.12 * sin(ang * 8.0 - uTime * 9.5) * cos(ang * 4.0 + uTime * 6.0);
        float glintPulse = 1.0 + uGlint * (0.26 + 0.14 * sin(uTime * 30.0));

        float energy = (sharpEdge * 1.15 + outerHalo + tickSharp * (1.15 + uGlint * 1.1) + tickFlare)
                     * shimmer
                     * glintPulse;

        vec3 whiteHot = vec3(1.5, 1.44, 1.25);
        float hotMix = clamp(innerCore * (0.35 + uGlint * 0.65) + tickSharp * (0.4 + uGlint * 0.6), 0.0, 1.0);
        vec3 col = mix(uColor, max(uColor, whiteHot), hotMix) * energy;

        float alpha = clamp(energy * uOpacity, 0.0, 1.0);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  mat.customProgramCacheKey = () => 'wing_valkyrie_parry_ring';
  return mat;
}

/**
 * Ship-conformal multi-layered procedural GLSL energy shield shader for the VX-9 Valkyrie:
 * - Shared seamlessly across the fuselage conformal shell AND all 4 articulated S-foil wing shells
 *   via uShipInvMatrix so triplanar hex cells, recharge waves, and localized weapon impacts flow
 *   continuously across the nose, canopy, stabilizer fins, and pivoting wings
 * - Completely hidden when not under attack or recharging (zero always-on idle bubble!)
 * - Erupts dramatically on impacts & recharge with weapon-typed reactions (laser crisp blue-cyan hex ring,
 *   missile concussive golden-amber buckling wave + vertex flex, EMP violet-cyan lightning web,
 *   torpedo crimson-magenta chromatic splash) + low-shield (<45%) amber-white strain crackle under fire
 */
function createHexShieldMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uRecharge: { value: 0 },
      uHealth: { value: 1.0 },
      uShipInvMatrix: { value: new THREE.Matrix4() },
      uHitDirs: {
        value: [
          new THREE.Vector3(0, 0.15, -1).normalize(),
          new THREE.Vector3(0, 0.15, -1).normalize(),
          new THREE.Vector3(0, 0.15, -1).normalize(),
          new THREE.Vector3(0, 0.15, -1).normalize(),
        ],
      },
      uHitAges: { value: [1.0, 1.0, 1.0, 1.0] },
      uHitKinds: { value: [0.0, 0.0, 0.0, 0.0] },
      uHitSeeds: { value: [0.0, 0.0, 0.0, 0.0] },
    },
    vertexShader: /* glsl */ `
      uniform mat4 uShipInvMatrix;
      uniform vec3 uHitDirs[4];
      uniform float uHitAges[4];
      uniform float uHitKinds[4];

      varying vec3 vShipPos;
      varying vec3 vShipNormal;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      varying float vBuckle;

      float sq(float x) { return x * x; }

      void main() {
        // Transform vertex & smooth normal into ship-root space so fuselage + pivoting S-foils share one continuous field
        mat4 toShip = uShipInvMatrix * modelMatrix;
        vec3 shipBase = (toShip * vec4(position, 1.0)).xyz;
        vec3 hitSample = length(shipBase) > 0.0001 ? normalize(shipBase) : vec3(0.0, 1.0, 0.0);

        // Concussive radial shield flex for heavy ordnance (missile & torpedo), kept safely clear of hull
        float totalDisp = 0.0;
        for (int i = 0; i < 4; i++) {
          float age = uHitAges[i];
          if (age > 0.0 && age < 1.0) {
            float kind = uHitKinds[i];
            float ang = acos(clamp(dot(hitSample, uHitDirs[i]), -1.0, 1.0));
            if (kind > 0.5 && kind < 1.5) {
              // Missile: concussive inward flex + rolling outward shock-crest
              float env = 1.0 - age;
              float dent = -0.095 * exp(-ang * 3.1) * sin(clamp(age * 1.4, 0.0, 1.0) * 3.14159265) * env;
              float crest = 0.20 * exp(-sq((ang - age * 1.45) * 5.2)) * env;
              totalDisp += dent + crest;
            } else if (kind > 2.5) {
              // Torpedo: crisp thermal punch dimple + outward shock ripple
              float env = 1.0 - age;
              float dent = -0.075 * exp(-ang * 4.2) * env * env;
              float crest = 0.14 * exp(-sq((ang - age * 1.05) * 6.5)) * env;
              totalDisp += dent + crest;
            }
          }
        }

        vec3 smoothN = normalize(normal);
        vec3 pos = position + smoothN * totalDisp;
        vBuckle = clamp(abs(totalDisp) * 5.5, 0.0, 1.0);

        vShipPos = (toShip * vec4(pos, 1.0)).xyz;
        vShipNormal = normalize(mat3(toShip) * smoothN);

        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vViewNormal = normalize(normalMatrix * smoothN);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vShipPos;
      varying vec3 vShipNormal;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      varying float vBuckle;

      uniform float uTime;
      uniform float uFlash;
      uniform float uRecharge;
      uniform float uHealth;
      uniform vec3 uHitDirs[4];
      uniform float uHitAges[4];
      uniform float uHitKinds[4];
      uniform float uHitSeeds[4];

      float sq(float x) { return x * x; }

      // Exact hex grid returning vec3(edgeDist 0..0.5, stableCellHash 0..1, radialCenterDist)
      vec3 hexCell(vec2 p) {
        vec2 r = vec2(1.0, 1.7320508);
        vec2 h = r * 0.5;
        vec2 a = mod(p, r) - h;
        vec2 b = mod(p - h, r) - h;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        vec2 id = p - gv;
        vec2 q = abs(gv);
        float d = max(dot(q, vec2(0.5, 0.8660254)), q.x);
        vec2 key = floor(id * vec2(2.0, 1.1547005) + 0.5);
        float hash = fract(sin(dot(key, vec2(127.1, 311.7))) * 43758.5453);
        return vec3(d, hash, length(gv));
      }

      // Uniform ship-space triplanar hex projection across fuselage, canopy, fins & pivoting wings
      vec3 triplanarHex(vec3 p, vec3 n, float scale) {
        vec3 w = pow(max(abs(n), vec3(0.0001)), vec3(5.0));
        w /= max(w.x + w.y + w.z, 0.0001);
        vec3 hx = hexCell(p.yz * scale);
        vec3 hy = hexCell(p.xz * scale);
        vec3 hz = hexCell(p.xy * scale);
        return hx * w.x + hy * w.y + hz * w.z;
      }

      // Flowing 3D auroral plasma filaments streaming gracefully nose (-Z) to tail (+Z)
      float auroraFlow(vec3 p, float t) {
        vec3 q = p * vec3(0.46, 0.88, 0.36);
        q.z -= t * 1.1;
        float f1 = sin(q.z * 2.15 + sin(q.x * 1.85 + t * 0.72) * 1.3 + cos(q.y * 2.2 - t * 0.55));
        float f2 = sin(q.x * 2.95 - q.z * 1.65 + t * 1.25 + cos(q.y * 3.1 + q.z * 1.2));
        float f3 = cos((q.x - q.y) * 2.4 + q.z * 2.75 - t * 1.65);
        float ribbon = 1.0 - abs(f1 * 0.62 + f2 * 0.38);
        return pow(clamp(ribbon, 0.0001, 1.0), 3.1) * (0.62 + 0.38 * (0.5 + 0.5 * f3));
      }

      // High-contrast electric fissure / lightning vein ridge noise
      float lightningVein(vec3 p, float t) {
        vec3 q = p * 1.35;
        float v1 = sin(q.x * 4.3 + cos(q.z * 3.7 - t * 11.0) * 1.8 + sin(q.y * 5.1 + t * 8.5));
        float v2 = cos(q.z * 5.2 - sin(q.x * 4.8 + t * 9.5) * 1.6 + q.y * 3.9);
        float ridge1 = pow(clamp(1.0 - abs(v1), 0.0001, 1.0), 7.0);
        float ridge2 = pow(clamp(1.0 - abs(v2), 0.0001, 1.0), 8.0);
        return clamp(ridge1 + ridge2 * 0.85, 0.0, 1.0);
      }

      void main() {
        vec3 N = normalize(vViewNormal);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float oneMinusNdotV = max(1.0 - ndotv, 0.0001);
        float rim = pow(oneMinusNdotV, 2.3);
        float extremeRim = pow(oneMinusNdotV, 4.4);
        float softRim = pow(oneMinusNdotV, 1.45);

        vec3 shipN = normalize(vShipNormal);
        vec3 fineHex = triplanarHex(vShipPos, shipN, 2.35);
        vec3 macroHex = triplanarHex(vShipPos, shipN, 0.68);

        float fineBorder = smoothstep(0.415, 0.492, fineHex.x);
        float fineHairline = smoothstep(0.466, 0.498, fineHex.x);
        float fineHash = fineHex.y;
        float macroBorder = smoothstep(0.448, 0.496, macroHex.x);
        float macroHash = macroHex.y;

        // Normalized nose (-1) to tail (+1) coordinate across the Valkyrie silhouette
        float normZ = clamp((vShipPos.z + 0.7) / 6.0, -1.25, 1.25);

        // Per-cell iridescent crystal facet glint reacting to ship banking & view angle
        float cellFacet = (0.5 + 0.5 * sin(uTime * 1.55 + fineHash * 6.28318 + ndotv * 4.8)) * (1.0 - fineBorder);
        float plateSheen = (0.5 + 0.5 * cos(uTime * 0.95 + macroHash * 6.28318 - normZ * 3.2)) * (1.0 - macroBorder);

        // Animated auroral plasma currents streaming nose-to-tail
        float aurora = auroraFlow(vShipPos, uTime);

        // Chromatic prism palette: sapphire -> electric cyan -> ice-white -> grazing violet
        vec3 deepSapphire = vec3(0.06, 0.36, 1.0);
        vec3 electricCyan = vec3(0.16, 0.88, 1.0);
        vec3 iceWhite = vec3(0.88, 0.98, 1.0);
        vec3 prismViolet = vec3(0.54, 0.30, 1.0);

        vec3 prismColor = mix(deepSapphire, electricCyan, clamp(0.35 + aurora * 0.65 + fineBorder * 0.45, 0.0, 1.0));
        prismColor = mix(prismColor, iceWhite, clamp(fineHairline * 0.55 + extremeRim * 0.45, 0.0, 1.0));
        prismColor = mix(prismColor, prismViolet, extremeRim * (0.34 + 0.28 * sin(vShipPos.z * 0.65 - uTime * 1.4 + macroHash * 6.28)));

        // Compute activity envelope: ZERO when idle, smooth 0..1 while hit, flashing, or recharging
        float hitActivity = 0.0;
        for (int i = 0; i < 4; i++) {
          float age = uHitAges[i];
          if (age > 0.0 && age < 1.0) {
            hitActivity = max(hitActivity, 1.0 - smoothstep(0.42, 1.0, age));
          }
        }
        float activeEnv = clamp(max(max(uFlash, uRecharge * 0.85), hitActivity), 0.0, 1.0);
        if (activeEnv < 0.002) discard;

        vec3 totalHdr = vec3(0.0);

        // =====================================================================
        // 1. REACTIVE SHIP-SHAPED CONFORMAL SILHOUETTE (ONLY DURING ATTACK / RECHARGE)
        // =====================================================================
        float silhouetteRim = rim * (0.28 + fineBorder * 0.78 + macroBorder * 0.28 + aurora * 0.34 + plateSheen * 0.14);
        float silhouetteBody = (0.045 + fineBorder * 0.24 + aurora * 0.14 + cellFacet * 0.08) * (0.42 + 0.58 * softRim);

        // Low-shield (<45%) strain crackle amber-white fissures active under fire / recharge
        float aliveMask = smoothstep(0.005, 0.04, uHealth);
        float strain = smoothstep(0.45, 0.04, uHealth) * aliveMask * activeEnv;
        vec3 strainCol = vec3(0.0);
        float strainDropout = 1.0;
        if (strain > 0.005) {
          float tensePulse = 0.68 + 0.32 * sin(uTime * (8.5 + strain * 10.0) + normZ * 4.5);
          float crackle = lightningVein(vShipPos * 0.85, uTime * (1.2 + strain * 1.1));
          float cellFlicker = fract(fineHash * 9.7 + floor(uTime * 13.0) * 0.41);
          float fracturedCell = step(0.80 - strain * 0.28, cellFlicker) * (0.25 + 0.75 * fineBorder);
          float deadCell = step(0.86 - strain * 0.24, fract(fineHash * 15.3 + floor(uTime * 9.0) * 0.29));
          strainDropout = mix(1.0, 0.24, deadCell * strain);

          vec3 amberFissure = mix(vec3(1.0, 0.48, 0.08), vec3(1.0, 0.92, 0.54), crackle);
          vec3 stressCyan = vec3(0.35, 0.92, 1.0);
          float fissureMask = crackle * (0.42 + rim * 0.95 + fineBorder * 0.85) * strain * tensePulse;
          strainCol += amberFissure * fissureMask * 1.65;
          strainCol += mix(amberFissure, stressCyan, cellFlicker) * fracturedCell * strain * (0.38 + rim * 0.9) * 1.4;
          prismColor = mix(prismColor, vec3(0.98, 0.56, 0.24), strain * 0.35 * (0.5 + 0.5 * sin(uTime * 14.0)));
        }

        totalHdr += prismColor * (silhouetteRim + silhouetteBody) * activeEnv * 0.92 * strainDropout;
        totalHdr += strainCol;

        // =====================================================================
        // 2. DRAMATIC RECHARGE RESTORATION WAVE (NOSE-TO-TAIL EMERALD-CYAN)
        // =====================================================================
        if (uRecharge > 0.005) {
          float recPhase = fract(uTime * 0.92);
          float recZ = mix(-1.25, 1.25, recPhase);
          // Per-cell stagger makes individual hex rows snap online sequentially from nose to wings & tail
          float cellZ = normZ + (fineHash - 0.5) * 0.14;
          float waveFront = exp(-sq((cellZ - recZ) * 6.8));
          float wake = smoothstep(recZ + 0.12, recZ - 0.65, cellZ) * smoothstep(recZ - 0.95, recZ - 0.18, cellZ);
          float cellIgnite = smoothstep(0.18, 0.85, fineHash) * wake * (0.28 + 0.72 * fineBorder);

          vec3 emerald = vec3(0.12, 1.0, 0.74);
          vec3 brightCyan = vec3(0.68, 1.0, 1.0);
          vec3 recCol = mix(emerald, brightCyan, clamp(fineBorder * 0.65 + waveFront * 0.55, 0.0, 1.0));

          float frontIntensity = waveFront * (0.42 + fineBorder * 1.45 + rim * 0.85);
          float wakeIntensity = (wake * (0.12 + fineBorder * 0.52 + rim * 0.38) + cellIgnite * 0.55);
          totalHdr += recCol * (frontIntensity * 1.45 + wakeIntensity * 0.85) * uRecharge;
        }

        // =====================================================================
        // 3. 4-SLOT SIMULTANEOUS LOCALIZED WEAPON-TYPED IMPACTS (UNIQUE CRYSTALLINE SEEDS)
        // =====================================================================
        vec3 hitSample = length(vShipPos) > 0.0001 ? normalize(vShipPos) : vec3(0.0, 1.0, 0.0);
        float empAmbientAtten = 1.0;

        for (int i = 0; i < 4; i++) {
          float age = uHitAges[i];
          if (age > 0.0 && age < 1.0) {
            float kind = uHitKinds[i];
            vec3 hDir = uHitDirs[i];
            float seed = uHitSeeds[i];
            float ang = acos(clamp(dot(hitSample, hDir), -1.0, 1.0));
            float fade = 1.0 - smoothstep(0.52, 1.0, age);

            // Deterministic per-hit crystalline fracture parameters from uHitSeeds[i]
            float sA = fract(sin(seed * 12.9898 + 1.23) * 43758.5453);
            float sB = fract(sin(seed * 78.233 + 4.56) * 43758.5453);
            float sC = fract(sin(seed * 39.425 + 7.89) * 43758.5453);

            vec3 refUp = abs(hDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
            vec3 hTan = normalize(cross(refUp, hDir));
            vec3 hBit = cross(hDir, hTan);
            vec3 relDir = hitSample - hDir * dot(hitSample, hDir);
            float relX = dot(relDir, hTan);
            float relY = dot(relDir, hBit);
            float theta = (relX * relX + relY * relY) > 1e-8 ? atan(relY, relX) : 0.0;

            // Jagged radial plasma-crack rays + secondary micro-arc branches unique per impact
            float rayCount = 5.0 + floor(sA * 5.0);
            float jagTheta = theta + seed * 1.618 + sin(ang * (11.0 + sB * 7.0) + seed * 2.7) * 0.28 + (fineHash - 0.5) * 0.30;
            float crackRays = pow(clamp(1.0 - abs(sin(jagTheta * rayCount * 0.5)), 0.0001, 1.0), 7.5);
            vec3 arcPos = vShipPos * (1.15 + sB * 0.45) + hDir * 2.5 + vec3(seed * 0.37, -seed * 0.53, seed * 0.29);
            float microBranch = lightningVein(arcPos, uTime * (1.7 + sC * 0.9) + seed);
            float forkArc = pow(clamp(1.0 - abs(cos(jagTheta * (rayCount + 3.0) + ang * 8.5 - seed * 1.9)), 0.0001, 1.0), 9.0);
            float crystalCrack = clamp(crackRays * 1.05 + forkArc * 0.65 + microBranch * 0.55, 0.0, 1.45);

            // Seeded individual hex-cell ignition sparkle offsets & subtle cyan<->sapphire<->violet prism shift
            float hitCellHash = fract(fineHash * (3.7 + sA * 4.3) + sB * 1.7 + seed * 0.13);
            float cellSparkle = smoothstep(0.42, 0.96, hitCellHash) * (0.32 + 0.68 * fineBorder);
            vec3 hitPrism = sC < 0.5
              ? mix(vec3(0.16, 0.95, 1.0), vec3(0.14, 0.46, 1.0), sC * 2.0)
              : mix(vec3(0.14, 0.46, 1.0), vec3(0.64, 0.30, 1.0), (sC - 0.5) * 2.0);

            if (kind < 0.5) {
              // --- LASER (0.0): Tight surgical pinpoint hex ignition + unique crystalline fracture burst & prism ring ---
              float radius = age * (0.54 + sB * 0.10);
              float ring = exp(-sq((ang - radius) * 18.0)) * (1.0 - age);
              float pinpoint = exp(-ang * 9.2) * (1.0 - smoothstep(0.0, 0.55, age));
              float crackZone = exp(-ang * 3.8) * smoothstep(radius + 0.16, 0.0, ang) * (1.0 - age);
              float struckCells = (0.35 + 1.15 * fineBorder + 0.55 * fineHairline + 0.48 * cellSparkle) * (pinpoint * 1.55 + ring * 1.4);
              float crackEnergy = crystalCrack * crackZone * (0.72 + fineBorder * 0.65);

              vec3 laserTint = mix(vec3(0.24, 0.92, 1.0), hitPrism, 0.58);
              vec3 laserCore = mix(laserTint, vec3(0.95, 1.0, 1.0), clamp(pinpoint + fineHairline * 0.68 + crackRays * 0.45, 0.0, 1.0));
              totalHdr += laserCore * (struckCells + crackEnergy * 1.35) * 2.35;
            } else if (kind < 1.5) {
              // --- MISSILE (1.0): Massive concussive shock-dome + seeded shattering fracture web & molten strain ---
              float radius = age * 1.45;
              float ring1 = exp(-sq((ang - radius) * 6.5)) * fade;
              float ring2 = exp(-sq((ang - max(0.0, radius - 0.36)) * 9.5)) * fade * 0.62;
              float dome = smoothstep(radius + 0.14, max(0.0, radius - 0.42), ang) * exp(-ang * 1.35) * fade;
              float cellBurst = (0.32 + 1.25 * fineBorder + 0.45 * macroBorder + 0.55 * cellSparkle);
              float shatter = crystalCrack * (dome * 0.85 + ring1 * 0.72);

              vec3 moltenAmber = vec3(1.0, 0.46, 0.08);
              vec3 hotGold = vec3(1.0, 0.88, 0.46);
              vec3 whiteHot = vec3(1.0, 0.98, 0.90);
              vec3 missileCol = mix(moltenAmber, hotGold, clamp(ring1 * 0.7 + fineBorder * 0.5 + vBuckle * 0.5, 0.0, 1.0));
              missileCol = mix(missileCol, whiteHot, clamp(ring1 * fineBorder + dome * 0.45 + crackRays * 0.35, 0.0, 1.0));

              totalHdr += missileCol * ((ring1 * 1.65 + ring2 * 0.95 + dome * 0.75) * cellBurst + shatter * 0.95 + vBuckle * 0.45) * 2.05;
              totalHdr += hitPrism * forkArc * ring1 * 0.85;
            } else if (kind < 2.5) {
              // --- EMP (2.0): Jagged electric-violet/hyper-cyan lightning spiderweb with unique seeded branch angles ---
              float radius = age * 1.85;
              float zone = smoothstep(radius + 0.22, max(0.0, radius - 0.35), ang) * fade;
              float surgeFront = exp(-sq((ang - radius) * 8.0)) * fade;

              // Branching jagged spiderweb arcs rotated & phase-shifted per impact seed
              vec3 rel = hitSample - hDir;
              float spokeA = sin(ang * (18.0 + sA * 6.0) + theta * (4.0 + floor(sB * 4.0)) + rel.x * 19.0 - rel.y * 17.0 - uTime * 36.0 + seed * 2.3);
              float spokeB = cos(rel.y * 23.0 + rel.z * 21.0 - ang * 14.0 + theta * 5.0 + uTime * 31.0 - seed * 1.7);
              float branch = pow(clamp(1.0 - abs(spokeA * 0.55 + spokeB * 0.45), 0.0001, 1.0), 6.2);
              float spiderweb = clamp(branch * 1.15 + microBranch * 0.95 + crackRays * 0.55, 0.0, 1.5) * (zone + surgeFront);

              // Flickering hexagonal cell dropouts / static glitch with seeded cell offsets
              float glitch = fract(hitCellHash * 17.3 + floor(uTime * 26.0) * 0.37);
              float dropout = step(0.58, glitch) * zone;
              empAmbientAtten *= mix(1.0, 0.14, dropout);
              float shortedHex = step(0.76, glitch) * zone * (0.35 + fineBorder * 1.15);

              vec3 empViolet = mix(vec3(0.68, 0.20, 1.0), hitPrism, 0.38);
              vec3 hyperCyan = vec3(0.18, 0.96, 1.0);
              vec3 arcWhite = vec3(0.94, 0.86, 1.0);
              vec3 empCol = mix(empViolet, hyperCyan, clamp(microBranch + 0.45 * sin(uTime * 28.0 + hitCellHash * 6.28), 0.0, 1.0));
              empCol = mix(empCol, arcWhite, clamp(spiderweb * 0.65, 0.0, 1.0));

              totalHdr += empCol * (spiderweb * 1.85 + surgeFront * (0.4 + fineBorder * 1.1) + shortedHex * 1.15) * 1.72;
            } else {
              // --- TORPEDO (3.0): Intense plasma-magenta / crimson thermal splash + seeded chromatic fracture halo ---
              float radius = age * 1.08;
              float swirl = 0.5 + 0.5 * sin(ang * 12.0 + theta * (2.0 + floor(sA * 3.0)) - uTime * 17.0 + seed * 1.9 + (vShipPos.x + vShipPos.y) * 2.2 + vShipPos.z * 1.8);
              float splash = exp(-ang * 2.35) * fade * (0.55 + 0.45 * swirl);

              // Chromatic RGB split concentric aberration rings
              float ringR = exp(-sq((ang - (radius + 0.065)) * 10.5)) * fade;
              float ringG = exp(-sq((ang - radius) * 11.5)) * fade;
              float ringB = exp(-sq((ang - max(0.0, radius - 0.065)) * 10.5)) * fade;
              vec3 chromaRing = vec3(ringR * 1.35 + ringG * 0.65, ringG * 0.48 + ringB * 0.25, ringB * 1.35 + ringG * 0.72);

              vec3 plasmaMagenta = vec3(1.0, 0.14, 0.58);
              vec3 hotCrimson = vec3(1.0, 0.28, 0.18);
              vec3 torpWhite = vec3(1.0, 0.86, 0.96);
              vec3 splashCol = mix(plasmaMagenta, hotCrimson, swirl * 0.65);
              splashCol = mix(splashCol, torpWhite, clamp(splash * fineBorder * 1.15, 0.0, 1.0));

              float hexMod = 0.35 + fineBorder * 1.2 + macroBorder * 0.45 + 0.38 * cellSparkle;
              totalHdr += (splashCol * splash * hexMod * 2.2 + chromaRing * (0.55 + fineBorder * 1.35) * 2.4 + mix(hitPrism, torpWhite, 0.4) * crystalCrack * splash * 1.2);
            }
          }
        }

        // Apply EMP cell dropouts to ambient base while letting EMP arcs blaze above
        totalHdr *= mix(1.0, empAmbientAtten, 0.55);

        // General impact flash resonance across the entire ship-shaped conformal shell
        if (uFlash > 0.005) {
          float cascade = 0.55 + 0.45 * sin(vShipPos.z * 1.45 - uTime * 22.0 + length(vShipPos.xy) * 1.1);
          float flashTerm = uFlash * cascade * (0.18 + fineBorder * 0.98 + softRim * 0.78);
          totalHdr += mix(electricCyan, iceWhite, clamp(fineBorder * 0.65 + uFlash * 0.45, 0.0, 1.0)) * flashTerm * 1.2;
        }

        float lum = max(totalHdr.r, max(totalHdr.g, totalHdr.b));
        if (lum < 0.003) discard;

        // Output linear HDR directly (AdditiveBlending SRC_ALPHA=1 adds exact HDR radiance to bloom buffer)
        gl_FragColor = vec4(totalHdr, 1.0);
      }
    `,
  });
  mat.customProgramCacheKey = () => 'wing_valkyrie_shield';
  return mat;
}

/**
 * Builds the VX-9 Valkyrie practical studio-model hero interceptor rig:
 * - Multi-tone weathered brushed titanium hull with Sobel tangent-space normal maps & real-time self-shadowing
 * - Chipped faded crimson-orange squadron markings on nose cheeks & outer wingtips
 * - Sculpted faceted dark smoked glass cockpit canopy with thick weathered titanium struts & pilot interior
 * - Deep exposed dorsal mechanical spine trench with circular turbine vent rings & twin coolant manifolds
 * - Four articulated swept split-delta S-foils packed with recessed inboard weapon/hydraulic bays & twin-collar cannons
 * - Twin canted dorsal & ventral beveled stabilizer fins
 * - Four stepped scorched gunmetal-titanium ribbed engine nacelles with recessed dark bells,
 *   tight electric-cyan turbine cores & translucent Mach shock-diamond GLSL plumes
 * - Halo-style hexagonal energy shield shell
 */
export function createValkyrie(envMap: THREE.Texture): ValkyrieRig {
  const group = new THREE.Group();
  group.name = 'VX9_Valkyrie';

  // --- Shared IMAX-Grade PBR Material Library ---
  const hullMaps = createHullPBRMaps({
    baseHex: '#a5abb1',
    darkHex: '#434a52',
    accentHex: '#b54534',
    grime: 0.78,
    mode: 'hull',
  });

  // Dedicated weathered chipped crimson-orange squadron paint PBR maps (matte paint + raw silver edge chips)
  const accentMaps = createHullPBRMaps({
    baseHex: '#b54534',
    darkHex: '#8d3426',
    accentHex: '#b54534',
    grime: 0.8,
    mode: 'accent',
  });

  const normalScaleArmor = new THREE.Vector2(1.15, 1.15);

  const damageUniforms: BattleDamageUniforms = {
    uDamage: { value: 0.0 },
    uDamageSeed: { value: Math.random() * 100.0 },
    uTime: { value: 0.0 },
  };

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: hullMaps.map,
    normalMap: hullMaps.normalMap,
    normalScale: normalScaleArmor,
    roughnessMap: hullMaps.roughnessMap,
    roughness: 1.0,
    metalnessMap: hullMaps.metalnessMap,
    metalness: 1.0,
    envMap,
    envMapIntensity: 0.92,
  });
  applyHullBattleDamageShader(hullMat, damageUniforms, 'valkyrie-hull-battle-damage-v1');

  // Weathered chipped faded crimson-orange squadron markings (#b54534)
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: accentMaps.map,
    normalMap: accentMaps.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: accentMaps.roughnessMap,
    roughness: 1.0,
    metalnessMap: accentMaps.metalnessMap,
    metalness: 1.0,
    envMap,
    envMapIntensity: 0.85,
  });

  // Dark oil-washed gunmetal armor, inboard cannon breeches, recessed vents & spine bay floor
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x363c44,
    normalMap: hullMaps.normalMap,
    normalScale: normalScaleArmor,
    roughnessMap: hullMaps.roughnessMap,
    roughness: 0.78,
    metalness: 0.84,
    envMap,
    envMapIntensity: 0.96,
  });

  // Machined brushed titanium/steel hydraulic rods, braided conduits, turbine rings & actuator collars
  const greebleMetalMat = new THREE.MeshStandardMaterial({
    color: 0x8f97a1,
    normalMap: hullMaps.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: hullMaps.roughnessMap,
    roughness: 0.46,
    metalness: 0.88,
    envMap,
    envMapIntensity: 1.08,
  });

  // Thick weathered titanium cockpit canopy frame struts
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x8e959d,
    normalMap: hullMaps.normalMap,
    normalScale: normalScaleArmor,
    roughnessMap: hullMaps.roughnessMap,
    roughness: 0.56,
    metalness: 0.8,
    envMap,
    envMapIntensity: 0.98,
  });

  // Sculpted angular dark smoked glass cockpit canopy panes
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0a131c,
    metalness: 0.16,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMap,
    envMapIntensity: 2.6,
    transparent: true,
    opacity: 0.86,
  });

  // Subtle warm-amber cockpit console & diagnostic micro-LED material
  const amberGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffbc68,
    emissive: 0xff8a24,
    emissiveIntensity: 1.15,
    roughness: 0.35,
    metalness: 0.1,
  });

  // Restrained pinpoint cyan diagnostic micro-LEDs in the dorsal spine bay
  const statusCyanMat = new THREE.MeshStandardMaterial({
    color: 0x8cf4ff,
    emissive: 0x2fd8ff,
    emissiveIntensity: 1.25,
    roughness: 0.25,
    metalness: 0.1,
  });

  // Laser cannon barrel material (subtly warms emissive when laserHeat rises)
  const barrelMat = new THREE.MeshStandardMaterial({
    color: 0x4f5660,
    normalMap: hullMaps.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: hullMaps.roughnessMap,
    roughness: 0.42,
    metalness: 0.9,
    emissive: new THREE.Color(0xff4a18),
    emissiveIntensity: 0.0,
    envMap,
    envMapIntensity: 1.35,
  });

  // Heat-blued dark scorched gunmetal-titanium outer engine nozzle cowls
  const nozzleOuterMat = new THREE.MeshStandardMaterial({
    color: 0x3b424c,
    normalMap: hullMaps.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: hullMaps.roughnessMap,
    roughness: 0.32,
    metalness: 0.88,
    envMap,
    envMapIntensity: 1.55,
  });

  // Deeply recessed matte-charcoal scorched interior nozzle bell liner (frames cyan core crisply!)
  const nozzleInnerWallMat = new THREE.MeshStandardMaterial({
    color: 0x151920,
    roughness: 0.66,
    metalness: 0.74,
    envMap,
    envMapIntensity: 0.55,
  });

  // Controlled incandescent electric-cyan inner turbine core (tight jewel-like glow without blowing out rim)
  const nozzleCoreMat = new THREE.MeshStandardMaterial({
    color: 0x8aefff,
    emissive: 0x38d9ff,
    emissiveIntensity: 1.45,
    roughness: 0.2,
    metalness: 0.08,
  });

  // =========================================================================
  // 1. SCULPTED CHISEL-NOSE FUSELAGE & SIDE CHEEK STRAKES
  // =========================================================================
  const hullGeos: THREE.BufferGeometry[] = [];

  const mainBodyGeo = createLoftedHull(
    [
      { z: -5.65, ring: octRing(0.32, 0.2, 0.2, 0.2, 0.06, -0.08, -0.22) },
      { z: -4.2, ring: octRing(0.62, 0.38, 0.36, 0.42, 0.14, -0.18, -0.44) },
      { z: -2.65, ring: octRing(0.95, 0.56, 0.52, 0.62, 0.22, -0.26, -0.58) },
      { z: -0.7, ring: octRing(1.22, 0.72, 0.68, 0.68, 0.28, -0.32, -0.68) },
      { z: 0.75, ring: octRing(1.32, 0.86, 0.76, 0.76, 0.34, -0.36, -0.74) },
      { z: 3.35, ring: octRing(1.36, 0.98, 0.84, 0.84, 0.38, -0.42, -0.82) },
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
          depth: 3.98,
          bevelEnabled: true,
          bevelThickness: 0.05,
          bevelSize: 0.04,
          bevelSegments: 1,
        }),
        0.32,
        0.32,
      );
      hullGeos.push(transformGeo(railGeo, [0.52, 0.66, 0.54]));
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
          depth: 3.98,
          bevelEnabled: true,
          bevelThickness: 0.05,
          bevelSize: 0.04,
          bevelSegments: 1,
        }),
        0.32,
        0.32,
      );
      hullGeos.push(transformGeo(lGeo, [-0.52, 0.66, 0.54]));
    }

    // Armored forward nose cheek strakes (faceted stealth chine)
    const strake = scaleUVs(new THREE.BoxGeometry(0.18, 0.32, 3.65), 0.5, 0.5);
    hullGeos.push(transformGeo(strake, [side * 0.82, -0.02, -2.6], [0, side * -0.17, side * 0.12]));

    // Sculpted rear engine nacelle shoulder fairings tying fuselage cleanly into the 4 nozzles
    const shoulderFairing = scaleUVs(new THREE.BoxGeometry(0.38, 0.42, 1.32), 0.4, 0.4);
    hullGeos.push(transformGeo(shoulderFairing, [side * 1.04, 0.42, 4.18], [0, side * 0.08, side * -0.22]));
  }

  // Forward armored nose deck ridge plate + twin sensor panel blisters
  const noseDeck = scaleUVs(new THREE.BoxGeometry(0.48, 0.12, 2.75), 0.4, 0.4);
  hullGeos.push(transformGeo(noseDeck, [0, 0.46, -4.08], [0.135, 0, 0]));
  hullGeos.push(transformGeo(scaleUVs(new THREE.BoxGeometry(0.32, 0.06, 0.68), 0.5, 0.5), [0, 0.57, -3.15], [0.12, 0, 0]));

  const fuselageMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(hullGeos), hullMat), true, true);
  fuselageMesh.name = 'Fuselage_Armor';
  group.add(fuselageMesh);

  // =========================================================================
  // 2. CHIPPED CRIMSON-ORANGE FUSELAGE NOSE-CHEEK SQUADRON STRIPES
  // =========================================================================
  const flankAccentGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    // Tapered weathered crimson racing stripe running along both fuselage nose cheeks
    const stripe = scaleUVs(new THREE.BoxGeometry(0.042, 0.24, 3.55), 0.5, 0.65);
    flankAccentGeos.push(
      transformGeo(stripe, [side * 0.915, 0.03, -2.42], [-0.045, side * -0.17, side * 0.12]),
    );
    // Forward nose-top crimson hash patch (visible in reference art ahead of cockpit!)
    const nosePatch = scaleUVs(new THREE.BoxGeometry(0.16, 0.018, 0.44), 0.6, 0.6);
    flankAccentGeos.push(transformGeo(nosePatch, [side * 0.2, 0.51, -3.88], [0.135, 0, side * -0.12]));
    // Secondary aft flank squadron hash block ahead of wing-root turbine drum
    const hashBar = scaleUVs(new THREE.BoxGeometry(0.05, 0.2, 0.56), 0.5, 0.5);
    flankAccentGeos.push(transformGeo(hashBar, [side * 1.245, 0.06, 0.18], [0, side * -0.05, 0]));
  }
  const flankAccentMesh = setShadowFlags(
    new THREE.Mesh(mergeGeometries(flankAccentGeos), accentMat),
    false,
    true,
  );
  flankAccentMesh.name = 'Fuselage_SquadronStripes';
  group.add(flankAccentMesh);

  // =========================================================================
  // 3. DARK GUNMETAL CHISEL NOSE CAP, HINGE DRUMS, VENTRAL BAY & SPINE TRENCH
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

  // Recessed chin sensor scoop & side cheek intake louver vents
  darkGeos.push(transformGeo(new THREE.BoxGeometry(0.42, 0.16, 1.35), [0, -0.44, -4.15], [-0.14, 0, 0]));
  for (const side of [-1, 1] as const) {
    darkGeos.push(
      transformGeo(new THREE.BoxGeometry(0.14, 0.18, 1.12), [side * 0.54, -0.22, -4.35], [0, side * -0.18, 0]),
    );

    // Muscular ribbed cylindrical wing-root turbine / S-foil hinge housings (matching concept art!)
    darkGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.56, 0.62, 2.95, 18), [side * 1.48, 0.0, 2.55], [Math.PI * 0.5, 0, 0]),
    );
    // Forward beveled intake ring lip on hinge drum
    darkGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.46, 0.58, 0.44, 18), [side * 1.48, 0.0, 0.92], [Math.PI * 0.5, 0, 0]),
    );
    // Rear tapered bearing cap on hinge drum
    darkGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.6, 0.4, 0.54, 18), [side * 1.48, 0.0, 4.26], [Math.PI * 0.5, 0, 0]),
    );
  }

  // Ventral ordnance bay fairing (missile / proton bomb launcher)
  darkGeos.push(transformGeo(new THREE.BoxGeometry(0.66, 0.24, 2.05), [0, -0.74, -0.65]));
  darkGeos.push(
    transformGeo(new THREE.CylinderGeometry(0.14, 0.16, 0.55, 10), [0, -0.82, -1.55], [Math.PI * 0.5, 0, 0]),
  );

  // Deep recessed dorsal mechanical spine trench floor, recessed turbine wells & bulkheads
  darkGeos.push(transformGeo(new THREE.BoxGeometry(1.04, 0.14, 4.05), [0, 0.64, 2.5]));
  darkGeos.push(transformGeo(new THREE.BoxGeometry(1.06, 0.36, 0.2), [0, 0.82, 4.48]));
  // Dark inner recess discs inside the two dorsal circular turbine vent bays
  darkGeos.push(transformGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.1, 16), [0, 0.74, 2.22]));
  darkGeos.push(transformGeo(new THREE.CylinderGeometry(0.19, 0.19, 0.1, 14), [0, 0.74, 1.18]));

  // Armored deck cross-ribs along the spine bay
  for (let z = 0.82; z <= 4.18; z += 0.42) {
    darkGeos.push(transformGeo(new THREE.BoxGeometry(0.98, 0.1, 0.075), [0, 0.72, z]));
  }
  // Aft angled heat-exchanger radiator louvers inside spine trench
  for (let i = 0; i < 6; i++) {
    darkGeos.push(transformGeo(new THREE.BoxGeometry(0.76, 0.075, 0.07), [0, 0.78, 3.46 + i * 0.155], [0.42, 0, 0]));
  }

  const darkMetalMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(darkGeos), darkMetalMat), true, true);
  darkMetalMesh.name = 'Fuselage_DarkStructure';
  group.add(darkMetalMesh);

  // =========================================================================
  // 4. EXPOSED DORSAL MECHANICAL SPINE BAY GREEBLES (HERO CHASE-CAM FOCAL POINT)
  // =========================================================================
  const spineGeos: THREE.BufferGeometry[] = [];

  // Primary circular reactor / turbine vent ring assembly (z = +2.22)
  spineGeos.push(transformGeo(new THREE.CylinderGeometry(0.37, 0.41, 0.18, 18), [0, 0.77, 2.22]));
  spineGeos.push(transformGeo(new THREE.TorusGeometry(0.32, 0.048, 8, 20), [0, 0.87, 2.22], [Math.PI * 0.5, 0, 0]));
  spineGeos.push(transformGeo(new THREE.TorusGeometry(0.18, 0.028, 6, 16), [0, 0.89, 2.22], [Math.PI * 0.5, 0, 0]));
  spineGeos.push(transformGeo(new THREE.CylinderGeometry(0.11, 0.15, 0.16, 12), [0, 0.88, 2.22]));
  // Radial stator vanes across primary dorsal turbine ring
  for (let k = 0; k < 4; k++) {
    spineGeos.push(transformGeo(new THREE.BoxGeometry(0.56, 0.03, 0.032), [0, 0.86, 2.22], [0, (k * Math.PI) / 4, 0]));
  }

  // Forward secondary circular coolant turbine drum (z = +1.18)
  spineGeos.push(transformGeo(new THREE.CylinderGeometry(0.25, 0.28, 0.16, 16), [0, 0.77, 1.18]));
  spineGeos.push(transformGeo(new THREE.TorusGeometry(0.21, 0.034, 8, 16), [0, 0.86, 1.18], [Math.PI * 0.5, 0, 0]));
  spineGeos.push(transformGeo(new THREE.CylinderGeometry(0.09, 0.11, 0.14, 10), [0, 0.87, 1.18]));

  // Twin parallel ribbed titanium coolant manifolds + braided conduits + collars along full spine
  for (const side of [-1, 1] as const) {
    spineGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.056, 0.056, 3.76, 10), [side * 0.37, 0.79, 2.48], [Math.PI * 0.5, 0, 0]),
    );
    // Secondary parallel hydraulic line
    spineGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.032, 0.032, 3.6, 8), [side * 0.25, 0.76, 2.52], [Math.PI * 0.5, 0, 0]),
    );
    // Clamping pipe collars along the main coolant manifolds
    for (const cz of [0.92, 1.65, 2.75, 3.32, 3.98]) {
      spineGeos.push(transformGeo(new THREE.TorusGeometry(0.064, 0.018, 6, 10), [side * 0.37, 0.79, cz]));
    }
    // Cylindrical auxiliary power cells aft of the reactor drum
    spineGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.62, 12), [side * 0.19, 0.81, 3.06], [Math.PI * 0.5, 0, 0]),
    );
    // Machined metallic cooling collar rings on the cylindrical wing-root hinge drums
    for (const rz of [1.18, 1.62, 2.12, 2.62, 3.12, 3.62, 3.96]) {
      spineGeos.push(transformGeo(new THREE.TorusGeometry(0.585, 0.036, 8, 20), [side * 1.48, 0.0, rz]));
    }
  }

  // Transverse armored brace bridging between the two turbine rings
  spineGeos.push(transformGeo(new THREE.BoxGeometry(0.88, 0.07, 0.16), [0, 0.84, 1.7]));
  spineGeos.push(transformGeo(new THREE.BoxGeometry(0.88, 0.07, 0.14), [0, 0.84, 2.7]));

  const spineGreeblesMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(spineGeos), greebleMetalMat), true, true);
  spineGreeblesMesh.name = 'DorsalSpine_Greebles';
  group.add(spineGreeblesMesh);

  // Subtle pinpoint cyan & warm-amber diagnostic micro-LEDs in the dorsal spine bay
  const cyanLedGeos: THREE.BufferGeometry[] = [
    transformGeo(new THREE.BoxGeometry(0.055, 0.02, 0.11), [-0.29, 0.85, 1.68]),
    transformGeo(new THREE.BoxGeometry(0.055, 0.02, 0.11), [0.29, 0.85, 1.68]),
    transformGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.03, 10), [0, 0.97, 2.22]),
  ];
  const spineCyanLedMesh = new THREE.Mesh(mergeGeometries(cyanLedGeos), statusCyanMat);
  spineCyanLedMesh.name = 'DorsalSpine_LEDs';
  group.add(spineCyanLedMesh);

  const warmLedGeos: THREE.BufferGeometry[] = [
    transformGeo(new THREE.BoxGeometry(0.085, 0.02, 0.045), [0, 0.86, 2.71]),
    transformGeo(new THREE.BoxGeometry(0.04, 0.02, 0.04), [-0.2, 0.85, 1.18]),
    transformGeo(new THREE.BoxGeometry(0.04, 0.02, 0.04), [0.2, 0.85, 1.18]),
  ];
  const spineWarmLedMesh = new THREE.Mesh(mergeGeometries(warmLedGeos), amberGlowMat);
  spineWarmLedMesh.name = 'DorsalSpine_WarmLEDs';
  group.add(spineWarmLedMesh);

  // =========================================================================
  // 5. SCULPTED FACETED DARK SMOKED GLASS COCKPIT CANOPY + THICK TITANIUM FRAME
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
  const canopyGlassMesh = setShadowFlags(new THREE.Mesh(canopyGlassGeo, glassMat), false, true);
  canopyGlassMesh.name = 'Cockpit_Glass';
  group.add(canopyGlassMesh);

  // Thick weathered titanium canopy struts (angular multi-pane studio silhouette)
  const frameGeos: THREE.BufferGeometry[] = [];
  const addStrut = (p0: [number, number, number], p1: [number, number, number], r = 0.05) => {
    const v0 = new THREE.Vector3(...p0);
    const v1 = new THREE.Vector3(...p1);
    const dir = new THREE.Vector3().subVectors(v1, v0);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(v0, v1).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const box = scaleUVs(new THREE.BoxGeometry(r * 2.1, len + r * 0.65, r * 1.8), 0.5, 0.5);
    const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    box.applyMatrix4(mat);
    frameGeos.push(box);
  };

  // Top roof crossbars & heavy rollbar arch
  addStrut([-0.25, 0.68, -2.7], [0.25, 0.68, -2.7], 0.05);
  addStrut([-0.3, 1.22, -1.52], [0.3, 1.22, -1.52], 0.058);
  addStrut([-0.36, 1.26, -0.58], [0.36, 1.26, -0.58], 0.062);
  addStrut([-0.37, 1.25, -0.16], [0.37, 1.25, -0.16], 0.06);
  addStrut([-0.42, 0.98, 0.48], [0.42, 0.98, 0.48], 0.066);

  for (const side of [-1, 1] as const) {
    // Windscreen diagonal A-pillars
    addStrut([side * 0.24, 0.67, -2.7], [side * 0.3, 1.22, -1.52], 0.054);
    // Top longitudinal roof rails
    addStrut([side * 0.3, 1.22, -1.52], [side * 0.37, 1.25, -0.16], 0.054);
    // Rear sloped C-pillars
    addStrut([side * 0.37, 1.25, -0.16], [side * 0.42, 0.97, 0.48], 0.06);
    // Lower armored canopy sill rails
    addStrut([side * 0.45, 0.56, -2.7], [side * 0.55, 0.65, -1.52], 0.056);
    addStrut([side * 0.55, 0.65, -1.52], [side * 0.61, 0.71, -0.16], 0.058);
    addStrut([side * 0.61, 0.71, -0.16], [side * 0.57, 0.74, 0.48], 0.058);
    // Side angled mullions (front, mid rollbar, aft)
    addStrut([side * 0.55, 0.65, -1.52], [side * 0.3, 1.22, -1.52], 0.05);
    addStrut([side * 0.59, 0.69, -0.58], [side * 0.36, 1.26, -0.58], 0.056);
    addStrut([side * 0.61, 0.71, -0.16], [side * 0.37, 1.25, -0.16], 0.054);
  }

  // Rear armored headrest fairing tying canopy cleanly into the dorsal mechanical spine
  frameGeos.push(
    transformGeo(scaleUVs(new THREE.BoxGeometry(0.86, 0.25, 0.48), 0.4, 0.4), [0, 0.88, 0.4], [-0.36, 0, 0]),
  );

  const canopyFrameMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(frameGeos), frameMat), true, true);
  canopyFrameMesh.name = 'Cockpit_Frame';
  group.add(canopyFrameMesh);

  // Recessed cockpit interior tub + sculpted pilot ejection seat headrest, bolsters & glare shield
  const interiorTubGeos: THREE.BufferGeometry[] = [
    transformGeo(new THREE.BoxGeometry(0.76, 0.16, 2.2), [0, 0.64, -1.15]),
    // Sculpted pilot seat backrest & headrest silhouette visible through smoked glass
    transformGeo(new THREE.BoxGeometry(0.32, 0.38, 0.18), [0, 0.87, -0.46], [-0.2, 0, 0]),
    transformGeo(new THREE.BoxGeometry(0.22, 0.18, 0.16), [0, 1.07, -0.38], [-0.14, 0, 0]),
    transformGeo(new THREE.BoxGeometry(0.08, 0.26, 0.24), [-0.21, 0.84, -0.54], [-0.18, 0.12, 0]),
    transformGeo(new THREE.BoxGeometry(0.08, 0.26, 0.24), [0.21, 0.84, -0.54], [-0.18, -0.12, 0]),
    // Forward instrument glare shield & HUD combiner frame
    transformGeo(new THREE.BoxGeometry(0.54, 0.18, 0.44), [0, 0.76, -1.78], [0.42, 0, 0]),
  ];
  const cockpitInteriorMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(interiorTubGeos), darkMetalMat), true, true);
  cockpitInteriorMesh.name = 'Cockpit_Interior';
  group.add(cockpitInteriorMesh);

  // Subtle warm-amber recessed cockpit avionics console
  const consoleGeos: THREE.BufferGeometry[] = [
    transformGeo(new THREE.BoxGeometry(0.42, 0.1, 0.14), [0, 0.78, -1.56], [-0.45, 0, 0]),
    transformGeo(new THREE.BoxGeometry(0.065, 0.035, 0.68), [-0.31, 0.72, -1.12]),
    transformGeo(new THREE.BoxGeometry(0.065, 0.035, 0.68), [0.31, 0.72, -1.12]),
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
        depth: 0.085,
        bevelEnabled: true,
        bevelThickness: 0.026,
        bevelSize: 0.022,
        bevelSegments: 1,
      }),
      0.34,
      0.34,
    );
    g.translate(0, 0, -0.0425);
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

  const cant = 0.36;
  const sinC = Math.sin(cant);
  const cosC = Math.cos(cant);

  for (const side of [-1, 1] as const) {
    // Dorsal canted stabilizer fin (sleek weathered trapezoidal blade around engine cluster)
    const dH = 1.54;
    const dSweep = 1.36;
    const dorsalFin = buildFin(dH, 2.28, 0.82, dSweep);
    finHullGeos.push(transformGeo(dorsalFin, [side * 0.98, 0.72, 2.34], [0, 0, side * -cant]));
    addEdgeTrim(
      [side * 0.98, 0.72, 2.34],
      [side * (0.98 + dH * sinC), 0.72 + dH * cosC, 2.34 + dSweep],
      0.105,
      0.135,
    );
    // Dark structural fin root fillet fairing
    finTrimGeos.push(transformGeo(new THREE.BoxGeometry(0.18, 0.22, 2.2), [side * 1.0, 0.76, 3.45], [0, 0, side * -0.2]));

    // Ventral canted stabilizer fin
    const vH = 1.15;
    const vSweep = 1.1;
    const ventralFin = buildFin(vH, 1.98, 0.7, vSweep);
    finHullGeos.push(transformGeo(ventralFin, [side * 0.96, -0.72, 2.58], [0, 0, side * cant + Math.PI]));
    addEdgeTrim(
      [side * 0.96, -0.72, 2.58],
      [side * (0.96 + vH * sinC), -0.72 - vH * cosC, 2.58 + vSweep],
      0.095,
      0.12,
    );
  }

  const stabilizerFinsMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(finHullGeos), hullMat), true, true);
  stabilizerFinsMesh.name = 'Stabilizer_Fins';
  group.add(stabilizerFinsMesh);

  const stabilizerTrimMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(finTrimGeos), darkMetalMat), true, true);
  stabilizerTrimMesh.name = 'Stabilizer_Trim';
  group.add(stabilizerTrimMesh);

  // =========================================================================
  // 7. FOUR ARTICULATED SPLIT-DELTA S-FOIL WINGS + INBOARD WEAPON/HYDRAULIC BAYS
  // =========================================================================
  const muzzleTextures = createValkyrieMuzzleTextures();

  // Shared ionized plasma glow collar hugging the laser cannon muzzle brake tip
  const barrelGlowGeo = new THREE.CylinderGeometry(0.092, 0.068, 0.44, 12, 1, true);
  barrelGlowGeo.rotateX(Math.PI * 0.5);

  interface WingUnit {
    pivot: THREE.Group;
    side: -1 | 1;
    vert: -1 | 1;
    barrelMesh: THREE.Mesh;
    barrelGlowMesh: THREE.Mesh;
    barrelGlowMat: THREE.MeshBasicMaterial;
    barrelGlowTimer: number;
    muzzleMarker: THREE.Object3D;
    flashSprite: THREE.Sprite;
    flashTimer: number;
    flashScale: number;
    flashAspect: number;
    lastTexIdx: number;
    vaporMesh: THREE.Mesh;
    vaporMat: THREE.ShaderMaterial;
  }

  // Tapered open cylinder along +Z for high-G wingtip condensation vortex trails
  const wingtipVaporGeo = new THREE.CylinderGeometry(0.14, 0.015, 1.0, 8, 8, true);
  wingtipVaporGeo.rotateX(Math.PI * 0.5);
  wingtipVaporGeo.translate(0, 0, 0.5);

  const buildWingBladeGeo = (side: -1 | 1): THREE.BufferGeometry => {
    const pts: Array<[number, number]> = [
      [0.0, 0.96],
      [5.24, -0.94],
      [5.24, -2.38],
      [1.86, -2.54],
      [0.0, -2.22],
    ];

    const shape = new THREE.Shape();
    if (side === 1) {
      shape.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    } else {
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
    geo.rotateX(-Math.PI * 0.5);
    geo.translate(0, -0.065, 0);
    return geo;
  };

  const rightBladeBase = buildWingBladeGeo(1);
  const leftBladeBase = buildWingBladeGeo(-1);

  // Shared ship-space conformal energy shield material & mesh registry (fuselage + 4 articulated S-foils)
  const shieldMat = createHexShieldMaterial();
  const shieldMeshes: THREE.Mesh[] = [];

  const buildWingConformalShieldGeo = (side: -1 | 1, bladeBase: THREE.BufferGeometry): THREE.BufferGeometry => {
    const podBox = transformGeo(new THREE.BoxGeometry(0.32, 0.24, 1.68), [side * 5.28, 0, 1.56]);
    const podIntake = transformGeo(
      new THREE.CylinderGeometry(0.14, 0.175, 0.68, 12),
      [side * 5.28, 0, 0.58],
      [Math.PI * 0.5, 0, 0],
    );
    const shieldGeo = createConformalShieldGeometry([bladeBase, podBox, podIntake], 0.22);
    podBox.dispose();
    podIntake.dispose();
    return shieldGeo;
  };
  const rightWingShieldGeo = buildWingConformalShieldGeo(1, rightBladeBase);
  const leftWingShieldGeo = buildWingConformalShieldGeo(-1, leftBladeBase);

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

    // Wing main beveled delta armor + stepped root armor fairing cuff + mid-span panel rib
    const wingArmorGeos: THREE.BufferGeometry[] = [
      (side === 1 ? rightBladeBase : leftBladeBase).clone(),
      // Sculpted root hinge armor cuff
      transformGeo(scaleUVs(new THREE.BoxGeometry(1.22, 0.22, 2.58), 0.35, 0.35), [side * 0.54, vert * 0.05, 0.74]),
      // Raised stepped inboard louver armor cover (visible beside dorsal fins in reference art!)
      transformGeo(
        scaleUVs(new THREE.BoxGeometry(1.18, 0.09, 1.15), 0.38, 0.38),
        [side * 1.05, vert * 0.145, 1.25],
        [0, side * -0.14, 0],
      ),
      // Mid-span beveled structural armor plate on outer face
      transformGeo(
        scaleUVs(new THREE.BoxGeometry(2.38, 0.048, 0.78), 0.35, 0.35),
        [side * 2.48, vert * 0.108, 1.18],
        [0, side * -0.26, 0],
      ),
    ];
    const wingMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(wingArmorGeos), hullMat), true, true);
    pivot.add(wingMesh);

    // Weathered chipped crimson-orange wingtip racing stripes matching the exact reference-art pattern:
    // outer main chevron band + split twin trailing-edge finger bars + lower-wing leading-edge accent
    const stripeGeos: THREE.BufferGeometry[] = [];
    for (const faceSign of [-1, 1] as const) {
      const yOff = faceSign * 0.102;
      // Primary outer squadron stripe block
      stripeGeos.push(
        transformGeo(
          scaleUVs(new THREE.BoxGeometry(0.56, 0.012, 1.26), 0.55, 0.55),
          [side * 3.94, yOff, 1.52],
          [0, side * -0.18, 0],
        ),
      );
      // Split twin trailing-edge finger bars (characteristic double-bar notch from reference!)
      stripeGeos.push(
        transformGeo(
          scaleUVs(new THREE.BoxGeometry(0.56, 0.012, 0.26), 0.55, 0.55),
          [side * 3.44, yOff, 1.88],
          [0, side * -0.22, 0],
        ),
      );
      stripeGeos.push(
        transformGeo(
          scaleUVs(new THREE.BoxGeometry(0.56, 0.012, 0.26), 0.55, 0.55),
          [side * 3.36, yOff, 1.48],
          [0, side * -0.22, 0],
        ),
      );
      // Leading-edge connecting bar
      stripeGeos.push(
        transformGeo(
          scaleUVs(new THREE.BoxGeometry(0.95, 0.012, 0.24), 0.55, 0.55),
          [side * 3.68, yOff, 1.02],
          [0, side * -0.34, 0],
        ),
      );
      // Sleek crimson leading-edge accent stripe on lower S-foil wings (matching reference lower-left wing!)
      if (vert === -1) {
        stripeGeos.push(
          transformGeo(
            scaleUVs(new THREE.BoxGeometry(1.95, 0.012, 0.14), 0.65, 0.65),
            [side * 3.48, yOff, 0.42],
            [0, side * -0.35, 0],
          ),
        );
      }
    }
    const wingStripeMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(stripeGeos), accentMat), false, true);
    pivot.add(wingStripeMesh);

    // Richly packed recessed inboard split wing-root weapon/hydraulic bays (dark gunmetal structure)
    const mechGeos: THREE.BufferGeometry[] = [];
    const greebleGeos: THREE.BufferGeometry[] = [];
    const innerY = -vert * 0.112; // Faces directly into the exposed X-stance split gap!
    const outerY = vert * 0.112;

    // Recessed dark mechanical bay tray embedded into inboard wing-root face (visible when S-foils open!)
    mechGeos.push(
      transformGeo(new THREE.BoxGeometry(2.45, 0.075, 1.18), [side * 1.52, innerY * 0.72, 0.72], [0, side * -0.24, 0]),
    );

    // Twin parallel heavy dark gunmetal internal cannon breeches / hydraulic actuators inside the wing-root bay!
    mechGeos.push(
      transformGeo(
        new THREE.CylinderGeometry(0.088, 0.102, 2.55, 12),
        [side * 1.45, innerY, 0.44],
        [0, side * -0.24, Math.PI * 0.5],
      ),
    );
    mechGeos.push(
      transformGeo(
        new THREE.CylinderGeometry(0.068, 0.082, 2.72, 10),
        [side * 1.62, innerY, 0.86],
        [0, side * -0.24, Math.PI * 0.5],
      ),
    );
    // Secondary aft recoil/flap actuator tube
    mechGeos.push(
      transformGeo(
        new THREE.CylinderGeometry(0.052, 0.058, 2.25, 8),
        [side * 1.42, innerY, 1.24],
        [0, side * -0.18, Math.PI * 0.5],
      ),
    );

    // Structural bay cross-bulkheads & heavy actuator clevis collars
    for (const rx of [0.55, 1.08, 1.64, 2.22, 2.72]) {
      const zShift = (rx - 1.45) * 0.24;
      mechGeos.push(
        transformGeo(new THREE.BoxGeometry(0.18, 0.125, 1.06), [side * rx, innerY, 0.74 + zShift], [0, side * -0.24, 0]),
      );
    }

    // Stepped cooling louver ribs on outer wing-root fairing (matching left upper wing root detail!)
    for (let k = 0; k < 5; k++) {
      mechGeos.push(
        transformGeo(
          new THREE.BoxGeometry(0.12, 0.045, 0.58),
          [side * (0.78 + k * 0.17), outerY + vert * 0.072, 1.22 + k * 0.03],
          [0, side * -0.14, 0],
        ),
      );
    }

    // Machined brushed-steel hydraulic piston rods, braided conduits & actuator collar rings (greebleMetalMat)
    greebleGeos.push(
      transformGeo(
        new THREE.CylinderGeometry(0.036, 0.036, 2.85, 8),
        [side * 1.72, innerY - vert * 0.025, 0.64],
        [0, side * -0.24, Math.PI * 0.5],
      ),
    );
    greebleGeos.push(
      transformGeo(
        new THREE.CylinderGeometry(0.028, 0.028, 2.52, 8),
        [side * 1.56, innerY - vert * 0.02, 1.06],
        [0, side * -0.21, Math.PI * 0.5],
      ),
    );
    // Finned cooling jacket collars along the primary inboard cannon breech
    for (let k = 0; k < 7; k++) {
      const cx = 0.72 + k * 0.28;
      const cz = 0.44 + (cx - 1.45) * 0.24;
      greebleGeos.push(
        transformGeo(
          new THREE.CylinderGeometry(0.112, 0.112, 0.055, 12),
          [side * cx, innerY, cz],
          [0, side * -0.24, Math.PI * 0.5],
        ),
      );
    }
    // Exposed metallic hydraulic feed manifolds tying wing-root hinge drum into the bay
    for (const mz of [0.32, 0.78, 1.18]) {
      greebleGeos.push(
        transformGeo(new THREE.TorusGeometry(0.068, 0.018, 6, 10), [side * 0.42, innerY, mz], [0, Math.PI * 0.5, 0]),
      );
    }

    // Wingtip armored laser cannon pod fairing & intake cowl
    mechGeos.push(transformGeo(new THREE.BoxGeometry(0.32, 0.24, 1.68), [side * 5.28, 0, 1.56]));
    mechGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.14, 0.175, 0.68, 12), [side * 5.28, 0, 0.58], [Math.PI * 0.5, 0, 0]),
    );
    greebleGeos.push(
      transformGeo(new THREE.TorusGeometry(0.155, 0.022, 6, 12), [side * 5.28, 0, 0.84]),
    );

    const wingMechMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(mechGeos), darkMetalMat), true, true);
    pivot.add(wingMechMesh);

    const wingGreebleMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(greebleGeos), greebleMetalMat), true, true);
    pivot.add(wingGreebleMesh);

    // Long wingtip twin-collar laser cannon barrel extending forward along -Z
    const barrelGeos: THREE.BufferGeometry[] = [
      transformGeo(new THREE.CylinderGeometry(0.072, 0.095, 2.35, 12), [0, 0, -0.78], [Math.PI * 0.5, 0, 0]),
      transformGeo(new THREE.CylinderGeometry(0.045, 0.064, 0.88, 10), [0, 0, -2.28], [Math.PI * 0.5, 0, 0]),
      transformGeo(new THREE.CylinderGeometry(0.115, 0.115, 0.26, 12), [0, 0, -0.42], [Math.PI * 0.5, 0, 0]),
      transformGeo(new THREE.CylinderGeometry(0.105, 0.105, 0.24, 12), [0, 0, -1.28], [Math.PI * 0.5, 0, 0]),
      transformGeo(new THREE.CylinderGeometry(0.072, 0.048, 0.22, 10), [0, 0, -2.74], [Math.PI * 0.5, 0, 0]),
    ];
    const barrelMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(barrelGeos), barrelMat), true, true);
    barrelMesh.position.set(side * 5.28, 0, 0.42);
    pivot.add(barrelMesh);

    // Subtle HDR ionized glow collar at the firing barrel muzzle tip (recoils with barrelMesh)
    const barrelGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 1.45, 2.85),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const barrelGlowMesh = new THREE.Mesh(barrelGlowGeo, barrelGlowMat);
    barrelGlowMesh.position.set(0, 0, -2.66);
    barrelGlowMesh.visible = false;
    barrelGlowMesh.renderOrder = 6;
    barrelMesh.add(barrelGlowMesh);

    // Articulated S-foil conformal energy shield hugging this wing blade & wingtip cannon pod
    const wingShieldMesh = new THREE.Mesh(side === 1 ? rightWingShieldGeo : leftWingShieldGeo, shieldMat);
    wingShieldMesh.visible = false;
    wingShieldMesh.renderOrder = 6;
    wingShieldMesh.name = `${cfg.name}_Shield`;
    pivot.add(wingShieldMesh);
    shieldMeshes.push(wingShieldMesh);

    // Exact muzzle tip world-position marker
    const muzzleMarker = new THREE.Object3D();
    muzzleMarker.position.set(side * 5.28, 0, -2.46);
    pivot.add(muzzleMarker);

    // Additive HDR ILM anamorphic muzzle star sprite (cycles 4 distinct 256x256 plasma optics)
    const flashMat = new THREE.SpriteMaterial({
      map: muzzleTextures[0],
      color: new THREE.Color(1.65, 1.85, 3.45),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const flashSprite = new THREE.Sprite(flashMat);
    flashSprite.position.copy(muzzleMarker.position);
    flashSprite.scale.set(0.01, 0.01, 1);
    flashSprite.visible = false;
    flashSprite.renderOrder = 7;
    pivot.add(flashSprite);

    // High-G wingtip condensation vortex ribbon trailing along +Z behind each wingtip laser pod
    const vaporMat = createWingtipVaporMaterial(wings.length * 1.9 + (side < 0 ? 0.5 : 3.7));
    const vaporMesh = new THREE.Mesh(wingtipVaporGeo, vaporMat);
    vaporMesh.position.set(side * 5.28, 0, 2.38);
    vaporMesh.visible = false;
    vaporMesh.renderOrder = 5;
    vaporMesh.name = `${cfg.name}_VaporTrail`;
    pivot.add(vaporMesh);

    wings.push({
      pivot,
      side,
      vert,
      barrelMesh,
      barrelGlowMesh,
      barrelGlowMat,
      barrelGlowTimer: 0,
      muzzleMarker,
      flashSprite,
      flashTimer: 0,
      flashScale: 1.85,
      flashAspect: 1.42,
      lastTexIdx: -1,
      vaporMesh,
      vaporMat,
    });
  }

  rightBladeBase.dispose();
  leftBladeBase.dispose();

  // =========================================================================
  // 8. FOUR STEPPED SCORCHED GUNMETAL-TITANIUM ENGINE NACELLES & MACH PLUMES
  // =========================================================================
  const nozzleOffsets: Array<[number, number, number]> = [
    [-0.6, 0.46, 5.18],
    [0.6, 0.46, 5.18],
    [-0.6, -0.46, 5.18],
    [0.6, -0.46, 5.18],
  ];

  // One prominent upper nacelle develops subtle intermittent sputtering when hull drops below 45%
  const sputterNacelleIdx = Math.random() < 0.5 ? 0 : 1;
  const sputterSeed = Math.random() * 50.0;
  const sputterCoreMat = nozzleCoreMat.clone();

  const cowlGeos: THREE.BufferGeometry[] = [];
  const innerWallGeos: THREE.BufferGeometry[] = [];
  const ribGeos: THREE.BufferGeometry[] = [];
  const coreGeos: THREE.BufferGeometry[] = [];
  const sputterCoreGeos: THREE.BufferGeometry[] = [];
  const plumes: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial }> = [];

  // Tapered hollow cylinder for translucent Mach shock-diamond plumes
  const plumeGeo = new THREE.CylinderGeometry(0.032, 0.285, 1.0, 22, 16, true);
  plumeGeo.rotateX(Math.PI * 0.5);
  plumeGeo.translate(0, 0, 0.5);

  // Sculpted thick-walled stepped cylindrical outer engine bell (clear metallic turbine lip!)
  const nozzleOuterProfile = [
    new THREE.Vector2(0.51, -0.78),
    new THREE.Vector2(0.52, -0.26),
    new THREE.Vector2(0.49, -0.18),
    new THREE.Vector2(0.47, 0.16),
    new THREE.Vector2(0.445, 0.58),
    new THREE.Vector2(0.425, 0.66),
    new THREE.Vector2(0.365, 0.66),
    new THREE.Vector2(0.355, 0.61),
  ];
  const baseNozzleOuter = new THREE.LatheGeometry(nozzleOuterProfile, 24);
  baseNozzleOuter.rotateX(Math.PI * 0.5);

  // Deeply recessed dark scorched interior nozzle wall framing the tight cyan turbine core
  const nozzleInnerProfile = [
    new THREE.Vector2(0.355, 0.61),
    new THREE.Vector2(0.33, 0.42),
    new THREE.Vector2(0.305, 0.16),
  ];
  const baseNozzleInner = new THREE.LatheGeometry(nozzleInnerProfile, 22);
  baseNozzleInner.rotateX(Math.PI * 0.5);

  // Subtle glowing inner plasma ring recessed deep inside the bell
  const coreCollarProfile = [
    new THREE.Vector2(0.295, 0.3),
    new THREE.Vector2(0.285, 0.17),
  ];
  const baseCoreCollar = new THREE.LatheGeometry(coreCollarProfile, 20);
  baseCoreCollar.rotateX(Math.PI * 0.5);

  nozzleOffsets.forEach(([nx, ny, nz], idx) => {
    // Main heat-blued dark scorched titanium turbine cowl
    cowlGeos.push(transformGeo(baseNozzleOuter.clone(), [nx, ny, nz]));

    // 12 radially arrayed overlapping exhaust actuator petals around the outer nozzle bell!
    const petalCount = 12;
    for (let p = 0; p < petalCount; p++) {
      const ang = (p / petalCount) * Math.PI * 2;
      const px = nx + Math.cos(ang) * 0.455;
      const py = ny + Math.sin(ang) * 0.455;
      cowlGeos.push(
        transformGeo(new THREE.BoxGeometry(0.068, 0.032, 0.54), [px, py, nz + 0.34], [0, 0, ang + Math.PI * 0.5]),
      );
    }

    // Circumferential machined metallic cooling ribs & turbine lip rings
    for (const [rz, rad, tube] of [
      [-0.46, 0.525, 0.028],
      [-0.22, 0.515, 0.032],
      [0.02, 0.485, 0.026],
      [0.59, 0.432, 0.022],
    ]) {
      ribGeos.push(transformGeo(new THREE.TorusGeometry(rad, tube, 8, 22), [nx, ny, nz + rz]));
    }

    // Recessed dark interior nozzle bell wall + subtle 6-spoke dark turbine stator cross-ring in front of glow
    innerWallGeos.push(transformGeo(baseNozzleInner.clone(), [nx, ny, nz]));
    innerWallGeos.push(
      transformGeo(new THREE.CylinderGeometry(0.065, 0.095, 0.14, 10), [nx, ny, nz + 0.25], [Math.PI * 0.5, 0, 0]),
    );
    for (let s = 0; s < 3; s++) {
      innerWallGeos.push(
        transformGeo(new THREE.BoxGeometry(0.56, 0.022, 0.04), [nx, ny, nz + 0.23], [0, 0, (s * Math.PI) / 3]),
      );
    }

    // Tight recessed electric-cyan inner turbine core disc & short deep liner
    const targetCoreList = idx === sputterNacelleIdx ? sputterCoreGeos : coreGeos;
    targetCoreList.push(transformGeo(new THREE.CircleGeometry(0.292, 20), [nx, ny, nz + 0.18]));
    targetCoreList.push(transformGeo(baseCoreCollar.clone(), [nx, ny, nz]));

    // Translucent wispy pale-blue Mach shock-diamond GLSL plume starting cleanly inside the dark nozzle lip
    const pMat = createPlumeShaderMaterial(idx * 1.73 + 0.4);
    const pMesh = new THREE.Mesh(plumeGeo, pMat);
    pMesh.position.set(nx, ny, nz + 0.46);
    pMesh.name = `Afterburner_Plume_${idx}`;
    group.add(pMesh);
    plumes.push({ mesh: pMesh, mat: pMat });
  });

  baseNozzleOuter.dispose();
  baseNozzleInner.dispose();
  baseCoreCollar.dispose();

  const nozzleCowlsMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(cowlGeos), nozzleOuterMat), true, true);
  nozzleCowlsMesh.name = 'Afterburner_Nozzles';
  group.add(nozzleCowlsMesh);

  const nozzleInnerMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(innerWallGeos), nozzleInnerWallMat), true, true);
  nozzleInnerMesh.name = 'Afterburner_NozzleInners';
  group.add(nozzleInnerMesh);

  const nozzleRibsMesh = setShadowFlags(new THREE.Mesh(mergeGeometries(ribGeos), greebleMetalMat), true, true);
  nozzleRibsMesh.name = 'Afterburner_Ribs';
  group.add(nozzleRibsMesh);

  const nozzleCoresMesh = new THREE.Mesh(mergeGeometries(coreGeos), nozzleCoreMat);
  nozzleCoresMesh.name = 'Afterburner_Cores';
  group.add(nozzleCoresMesh);

  const sputterCoreMesh = new THREE.Mesh(mergeGeometries(sputterCoreGeos), sputterCoreMat);
  sputterCoreMesh.name = 'Afterburner_Core_Sputter';
  group.add(sputterCoreMesh);

  // Restrained cyan rear engine point light subtly catching the beveled canted tail fins
  const engineLight = new THREE.PointLight(0x38d9ff, 1.35, 11, 2);
  engineLight.position.set(0, 0, 6.4);
  group.add(engineLight);

  // =========================================================================
  // 9. SHIP-SHAPED CONFORMAL HEXAGONAL ENERGY SHIELD SHELL (FUSELAGE + 4 WINGS)
  // =========================================================================
  const fuselageShieldGeo = createConformalShieldGeometry(
    [mainBodyGeo, noseCap, canopyGlassGeo, ...finHullGeos],
    0.26,
  );
  const fuselageShieldMesh = new THREE.Mesh(fuselageShieldGeo, shieldMat);
  fuselageShieldMesh.visible = false;
  fuselageShieldMesh.renderOrder = 6;
  fuselageShieldMesh.name = 'Energy_Shield_Fuselage';
  group.add(fuselageShieldMesh);
  shieldMeshes.push(fuselageShieldMesh);

  // Ventral ordnance bay launch point marker
  const ordnanceMarker = new THREE.Object3D();
  ordnanceMarker.position.set(0, -0.84, -0.68);
  group.add(ordnanceMarker);

  // =========================================================================
  // 10. SLEEK 3D IN-WORLD SHRINKING PARRY GLINT RING (ZERO POINT LIGHTS)
  // =========================================================================
  const parryRingGroup = new THREE.Group();
  parryRingGroup.name = 'Parry_Glint_Ring';
  parryRingGroup.position.set(0, 0.1, -0.4);
  parryRingGroup.visible = false;
  const parryRingGeo = new THREE.RingGeometry(0.84, 1.0, 48);
  const parryRingMat = createParryRingShaderMaterial();
  const parryRingMesh = new THREE.Mesh(parryRingGeo, parryRingMat);
  parryRingMesh.renderOrder = 7;
  parryRingMesh.frustumCulled = false;
  parryRingGroup.add(parryRingMesh);
  group.add(parryRingGroup);

  // Fixed snug target ring hugging Valkyrie's wings so the player sees the exact bullseye timing!
  const parryTargetGroup = new THREE.Group();
  parryTargetGroup.name = 'Parry_Target_Ring';
  parryTargetGroup.position.set(0, 0.1, -0.4);
  parryTargetGroup.scale.setScalar(4.7);
  parryTargetGroup.visible = false;
  const parryTargetMat = createParryRingShaderMaterial();
  const parryTargetMesh = new THREE.Mesh(parryRingGeo, parryTargetMat);
  parryTargetMesh.renderOrder = 6;
  parryTargetMesh.frustumCulled = false;
  parryTargetGroup.add(parryTargetMesh);
  group.add(parryTargetGroup);

  // --- Dynamic Animation State ---
  const minDihedral = THREE.MathUtils.degToRad(3);
  const maxDihedral = THREE.MathUtils.degToRad(14);
  let currentDihedral = maxDihedral;
  let smoothThrottle = 0.7;
  let smoothBoost = 0.0;
  let smoothVapor = 0.0;
  let rechargeAlpha = 0.0;
  let wasDamaged = false;

  // 4-slot simultaneous localized weapon-typed impact ring buffer
  const SHIELD_HIT_SLOTS = 4;
  const hitDurations = [0.42, 0.42, 0.42, 0.42];
  let hitCursor = 0;
  let lastFlashVal = 0.0;
  const invQuat = new THREE.Quaternion();
  const tmpHitDir = new THREE.Vector3();
  const invShipMatrix = shieldMat.uniforms.uShipInvMatrix.value as THREE.Matrix4;

  function setShieldMeshesVisible(visible: boolean): void {
    for (let i = 0; i < shieldMeshes.length; i++) {
      shieldMeshes[i].visible = visible;
    }
  }

  function resolveHitKind(kind: ShieldHitKind): { code: number; duration: number } {
    switch (kind) {
      case 'missile':
        return { code: 1.0, duration: 0.85 };
      case 'emp':
        return { code: 2.0, duration: 0.95 };
      case 'torpedo':
        return { code: 3.0, duration: 0.65 };
      case 'laser':
      default:
        return { code: 0.0, duration: 0.42 };
    }
  }

  function triggerShieldHit(worldImpactDir?: THREE.Vector3, kind: ShieldHitKind = 'laser'): void {
    if (worldImpactDir && worldImpactDir.lengthSq() > 1e-6) {
      invQuat.copy(group.quaternion).invert();
      tmpHitDir.copy(worldImpactDir).normalize().applyQuaternion(invQuat).normalize();
    } else {
      const ang = (Math.random() - 0.5) * 1.9;
      tmpHitDir.set(Math.sin(ang), 0.12 + (Math.random() - 0.5) * 0.48, -Math.cos(ang)).normalize();
    }

    const cfg = resolveHitKind(kind);
    const dirs = shieldMat.uniforms.uHitDirs.value as THREE.Vector3[];
    const ages = shieldMat.uniforms.uHitAges.value as number[];
    const kinds = shieldMat.uniforms.uHitKinds.value as number[];
    const seeds = shieldMat.uniforms.uHitSeeds.value as number[];

    dirs[hitCursor].copy(tmpHitDir);
    ages[hitCursor] = 0.001;
    kinds[hitCursor] = cfg.code;
    seeds[hitCursor] = Math.random() * 100.0;
    hitDurations[hitCursor] = cfg.duration;
    hitCursor = (hitCursor + 1) % SHIELD_HIT_SLOTS;

    group.updateWorldMatrix(true, false);
    invShipMatrix.copy(group.matrixWorld).invert();
    setShieldMeshesVisible(true);
  }

  function update(dt: number, state: PlayerState, time: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);

    // 0. Real-time procedural hull battle-damage & molten scorch progression
    const hullRatio = state.maxHull > 0 ? THREE.MathUtils.clamp(state.hull / state.maxHull, 0, 1) : 1.0;
    const targetDamage = 1.0 - hullRatio;
    if (targetDamage <= 0.01 && wasDamaged) {
      damageUniforms.uDamageSeed.value = Math.random() * 100.0;
      wasDamaged = false;
    } else if (targetDamage > 0.22) {
      wasDamaged = true;
    }
    damageUniforms.uDamage.value += (targetDamage - damageUniforms.uDamage.value) * (1 - Math.exp(-12.0 * safeDt));
    damageUniforms.uTime.value = time;

    // 1. Articulated S-foil wings: smooth sweep between ±3° (boost/cruise) and ±14° (combat X-stance)
    const targetDihedral = THREE.MathUtils.lerp(
      minDihedral,
      maxDihedral,
      THREE.MathUtils.clamp(state.sFoilOpen, 0, 1),
    );
    const wingLerp = 1 - Math.exp(-8.5 * safeDt);
    currentDihedral += (targetDihedral - currentDihedral) * wingLerp;

    // 1b. High-G wingtip condensation vortex trails (hidden in calm flight; whips out on >3.1G, LOOP, ROLL, hard high-speed turns)
    const turnRate = Math.hypot(state.angularVelocity.x, state.angularVelocity.y);
    const highG = THREE.MathUtils.clamp((state.gForce - 3.1) / 3.4, 0, 1);
    const isLoop = state.activeManeuver === 'loop';
    const isRoll = state.activeManeuver === 'roll_left' || state.activeManeuver === 'roll_right';
    const maneuverVapor = isLoop
      ? Math.sin(Math.PI * THREE.MathUtils.clamp(state.maneuverProgress, 0, 1))
      : isRoll
        ? Math.sin(Math.PI * THREE.MathUtils.clamp(state.maneuverProgress, 0, 1)) * 0.88
        : 0;
    const highSpeedCarve =
      THREE.MathUtils.clamp((state.speed - 56) / 34, 0, 1) *
      THREE.MathUtils.clamp((turnRate - 1.25) / 1.15, 0, 1) *
      0.85;
    // Speed gate ensures slow braking never triggers condensation ribbons
    const speedGate = isLoop || isRoll ? 1.0 : THREE.MathUtils.clamp((state.speed - 44) / 16, 0, 1);
    const targetVapor = THREE.MathUtils.clamp(
      Math.max(highG, maneuverVapor, highSpeedCarve) * speedGate,
      0,
      1,
    );

    const vaporRate = targetVapor > smoothVapor ? 11.5 : 6.0;
    smoothVapor += (targetVapor - smoothVapor) * (1 - Math.exp(-vaporRate * safeDt));
    if (targetVapor === 0 && smoothVapor < 0.008) {
      smoothVapor = 0;
    }

    const vaporVisible = smoothVapor > 0.01;
    const vaporLength = THREE.MathUtils.lerp(3.5, 10.5, smoothVapor);
    const vaporWidth = THREE.MathUtils.lerp(0.85, 1.35, smoothVapor);

    for (let i = 0; i < wings.length; i++) {
      const w = wings[i];
      w.pivot.rotation.z = w.side * w.vert * currentDihedral;

      w.vaporMesh.visible = vaporVisible;
      if (vaporVisible) {
        w.vaporMesh.scale.set(vaporWidth, vaporWidth, vaporLength);
        w.vaporMat.uniforms.uTime.value = time;
        w.vaporMat.uniforms.uIntensity.value = smoothVapor;
      }

      if (w.flashTimer > 0) {
        w.flashTimer = Math.max(0, w.flashTimer - safeDt * 12.5);
        const f = w.flashTimer;
        if (f > 0.002) {
          w.flashSprite.visible = true;
          const s = (0.34 + f * 0.66) * w.flashScale;
          w.flashSprite.scale.set(s * w.flashAspect, s, 1);
          w.flashSprite.material.opacity = Math.min(1, f * 1.42);
          w.barrelMesh.position.z = 0.42 + f * 0.24;
        } else {
          w.flashSprite.visible = false;
          w.flashSprite.material.opacity = 0;
          w.barrelMesh.position.z = 0.42;
        }
      }

      if (w.barrelGlowTimer > 0) {
        w.barrelGlowTimer = Math.max(0, w.barrelGlowTimer - safeDt * 7.5);
        const g = w.barrelGlowTimer;
        if (g > 0.004) {
          w.barrelGlowMesh.visible = true;
          w.barrelGlowMat.opacity = g * g * 0.85;
          const glowScale = 0.96 + g * 0.14;
          w.barrelGlowMesh.scale.set(glowScale, glowScale, 0.92 + g * 0.16);
        } else {
          w.barrelGlowMesh.visible = false;
          w.barrelGlowMat.opacity = 0;
        }
      }
    }

    // 2. Translucent Mach shock-diamond plumes & controlled jewel-like cyan turbine cores
    const targetThrottle = THREE.MathUtils.clamp(state.throttle, 0.08, 1.65);
    const boostFromThrottle = THREE.MathUtils.clamp((state.throttle - 0.95) / 0.55, 0, 1.1);
    const boostFromG = THREE.MathUtils.clamp((state.gForce - 2.0) / 5.5, 0, 0.65);
    const targetBoost = Math.min(1.4, boostFromThrottle + boostFromG);

    const engLerp = 1 - Math.exp(-10.0 * safeDt);
    smoothThrottle += (targetThrottle - smoothThrottle) * engLerp;
    smoothBoost += (targetBoost - smoothBoost) * engLerp;

    const plumeLength = 1.4 + smoothThrottle * 2.45 + smoothBoost * 3.35;
    const plumeWidth = 0.9 + smoothThrottle * 0.1 + smoothBoost * 0.14;

    // Subtle intermittent sputtering on 1 of the 4 engine nacelles when hull < 45%
    let nacelleSputterMul = 1.0;
    if (hullRatio < 0.45) {
      const severity = THREE.MathUtils.clamp((0.45 - hullRatio) / 0.35, 0, 1);
      const coughWindow = Math.sin(time * 7.4 + sputterSeed) + 0.45 * Math.cos(time * 13.1 + sputterSeed * 0.7);
      if (coughWindow > 0.25) {
        const sputterWave = Math.sin(time * 37.0 + sputterSeed) * Math.cos(time * 61.0 + sputterSeed * 1.3);
        const dip = sputterWave < -0.12 ? THREE.MathUtils.clamp((-sputterWave - 0.12) / 0.88, 0, 1) : 0;
        nacelleSputterMul = THREE.MathUtils.clamp(1.0 - dip * (0.42 + severity * 0.38), 0.18, 1.12);
      }
    }

    for (let i = 0; i < plumes.length; i++) {
      const p = plumes[i];
      const mul = i === sputterNacelleIdx ? nacelleSputterMul : 1.0;
      p.mesh.scale.set(
        plumeWidth * (0.82 + 0.18 * mul),
        plumeWidth * (0.82 + 0.18 * mul),
        plumeLength * mul,
      );
      p.mat.uniforms.uTime.value = time;
      p.mat.uniforms.uThrottle.value = smoothThrottle * mul;
      p.mat.uniforms.uBoost.value = smoothBoost * mul;
    }

    // Disciplined HDR emissive intensity keeps metallic nozzle lips crisp and never white-blown!
    const baseCoreEmissive = 1.05 + smoothThrottle * 0.62 + smoothBoost * 0.72;
    nozzleCoreMat.emissiveIntensity = baseCoreEmissive;
    sputterCoreMat.emissiveIntensity = baseCoreEmissive * (0.35 + 0.65 * nacelleSputterMul);
    engineLight.intensity = (0.85 + smoothThrottle * 0.8 + smoothBoost * 0.95) * (0.88 + 0.12 * nacelleSputterMul);

    // 3. Laser barrel thermal glow feedback when weapon heat runs high
    const heatGlow = state.laserOverheated
      ? 1.5 + 0.35 * Math.sin(time * 18.0)
      : THREE.MathUtils.clamp((state.laserHeat - 0.52) / 0.48, 0, 1) * 1.15;
    barrelMat.emissiveIntensity = heatGlow;

    // 4. Subtle cockpit console & dorsal spine telemetry pulse
    amberGlowMat.emissiveIntensity = 1.05 + 0.14 * Math.sin(time * 3.2);
    statusCyanMat.emissiveIntensity = 1.15 + 0.3 * Math.sin(time * 5.0);

    // 5. Ship-shaped conformal energy shield: 100% hidden unless being attacked or actively recharging
    const isActivelyRecharging = state.shieldRecharging && state.shield < state.maxShield - 0.5;
    const targetRecharge = isActivelyRecharging ? 1.0 : 0.0;
    rechargeAlpha += (targetRecharge - rechargeAlpha) * (1 - Math.exp(-5.5 * safeDt));
    if (!isActivelyRecharging && rechargeAlpha < 0.004) {
      rechargeAlpha = 0.0;
    }

    const flashVal = THREE.MathUtils.clamp(state.shieldFlash, 0, 1);
    const healthRatio = state.maxShield > 0 ? THREE.MathUtils.clamp(state.shield / state.maxShield, 0, 1) : 0;

    const ages = shieldMat.uniforms.uHitAges.value as number[];
    let hasFreshHit = false;
    for (let i = 0; i < SHIELD_HIT_SLOTS; i++) {
      if (ages[i] > 0.0 && ages[i] < 0.08) hasFreshHit = true;
    }
    if (flashVal > lastFlashVal + 0.22 && !hasFreshHit) {
      triggerShieldHit(undefined, 'laser');
    }
    lastFlashVal = flashVal;

    let hasActiveHit = false;
    for (let i = 0; i < SHIELD_HIT_SLOTS; i++) {
      if (ages[i] > 0.0 && ages[i] < 1.0) {
        ages[i] = Math.min(1.0, ages[i] + safeDt / hitDurations[i]);
        if (ages[i] < 1.0) hasActiveHit = true;
      }
    }

    const shieldVisible = flashVal > 0.004 || hasActiveHit || rechargeAlpha > 0.008;
    setShieldMeshesVisible(shieldVisible);
    if (shieldVisible) {
      group.updateWorldMatrix(true, false);
      invShipMatrix.copy(group.matrixWorld).invert();
      shieldMat.uniforms.uTime.value = time;
      shieldMat.uniforms.uFlash.value = flashVal;
      shieldMat.uniforms.uRecharge.value = rechargeAlpha;
      shieldMat.uniforms.uHealth.value = healthRatio;
    }

    // 6. Sleek 3D in-world 2-ring dodge bullseye: inner wing target ring + outer shrinking timing ring
    const parryColor = parryRingMat.uniforms.uColor.value as THREE.Vector3;
    const targetColor = parryTargetMat.uniforms.uColor.value as THREE.Vector3;
    if (state.parryFeedback === 'perfect' && state.parryFeedbackTimer > 0.01) {
      // State A1 — PERFECT DODGE Shock-Burst: blinding white-gold shockwave blasts outward
      parryRingGroup.visible = true;
      parryTargetGroup.visible = false;
      const burst = 1 - Math.min(1, state.parryFeedbackTimer / 0.45);
      const burstScale = THREE.MathUtils.lerp(4.7, 16.5, burst);
      parryRingGroup.scale.setScalar(burstScale);
      parryRingGroup.rotation.z += safeDt * 2.8;
      parryColor.set(2.8, 2.4, 1.45);
      parryRingMat.uniforms.uGlint.value = 1.0;
      parryRingMat.uniforms.uOpacity.value = Math.pow(Math.max(0, 1 - burst), 1.5);
      parryRingMat.uniforms.uTime.value = time;
    } else if (state.parryFeedback === 'good' && state.parryFeedbackTimer > 0.01) {
      // State A2 — OK / Early DODGED Slip-Burst: crisp lighter cyan slip ring (clearly distinct from gold PERFECT)
      parryRingGroup.visible = true;
      parryTargetGroup.visible = false;
      const burst = 1 - Math.min(1, state.parryFeedbackTimer / 0.28);
      const burstScale = THREE.MathUtils.lerp(4.7, 9.8, burst);
      parryRingGroup.scale.setScalar(burstScale);
      parryRingGroup.rotation.z += safeDt * 1.4;
      parryColor.set(0.55, 1.85, 2.35);
      parryRingMat.uniforms.uGlint.value = 0.25;
      parryRingMat.uniforms.uOpacity.value = Math.pow(Math.max(0, 1 - burst), 1.6) * 0.82;
      parryRingMat.uniforms.uTime.value = time;
    } else if (
      state.incomingMissileZone === 'approach' ||
      state.incomingMissileZone === 'good' ||
      state.incomingMissileZone === 'perfect'
    ) {
      // State B — Incoming Missile/Plasma Shrinking Ring converging onto the fixed inner wing target ring
      parryRingGroup.visible = true;
      parryTargetGroup.visible = true;
      const prog = THREE.MathUtils.clamp(state.incomingMissileProgress, 0, 1);
      const shrinkScale = THREE.MathUtils.lerp(11.8, 4.7, prog);
      parryRingGroup.scale.setScalar(shrinkScale);
      parryRingGroup.rotation.z = (1 - prog) * 0.52;
      parryTargetGroup.rotation.z = -time * 0.35;

      if (state.incomingMissileZone === 'perfect') {
        // Sweet spot (outer ring snapped onto wings): BOTH rings flash blazing white-gold!
        parryColor.set(2.85, 2.32, 1.12);
        parryRingMat.uniforms.uOpacity.value = 0.98;
        parryRingMat.uniforms.uGlint.value = 1.0;

        targetColor.set(2.75, 2.35, 1.25);
        parryTargetMat.uniforms.uOpacity.value = 0.94;
        parryTargetMat.uniforms.uGlint.value = 1.0;
      } else {
        // Early / OK approach: cool cyan inner bullseye + shrinking outer ring warming toward gold as it nears wings
        const nearGold = THREE.MathUtils.smoothstep(prog, 0.32, 0.56);
        parryColor.set(
          THREE.MathUtils.lerp(0.65, 2.1, nearGold),
          THREE.MathUtils.lerp(1.75, 1.45, nearGold),
          THREE.MathUtils.lerp(2.35, 0.65, nearGold),
        );
        parryRingMat.uniforms.uOpacity.value = 0.72 + nearGold * 0.16;
        parryRingMat.uniforms.uGlint.value = 0.12 + nearGold * 0.32;

        targetColor.set(0.52, 1.68, 2.25);
        parryTargetMat.uniforms.uOpacity.value = 0.56 + nearGold * 0.16;
        parryTargetMat.uniforms.uGlint.value = 0.18;
      }
      parryRingMat.uniforms.uTime.value = time;
      parryTargetMat.uniforms.uTime.value = time;
    } else {
      // State C — Normal Flight: completely hidden, zero clutter
      parryRingGroup.visible = false;
      parryTargetGroup.visible = false;
    }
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

    // Pick a fresh random optical muzzle texture from the 4 variants (never repeating back-to-back on the same barrel)
    let texIdx = Math.floor(Math.random() * muzzleTextures.length);
    if (texIdx === w.lastTexIdx) {
      texIdx = (texIdx + 1 + Math.floor(Math.random() * (muzzleTextures.length - 1))) % muzzleTextures.length;
    }
    w.lastTexIdx = texIdx;

    // Randomize scale (1.55-2.25), aspect, roll jitter & subtle HDR ice-cyan-blue <-> electric indigo-violet shift
    const flashScale = 1.55 + Math.random() * 0.70;
    const flashAspect = texIdx === 0 ? 1.48 + Math.random() * 0.24 : 1.08 + Math.random() * 0.34;
    const rollRange = texIdx === 0 ? 0.34 : 1.35;
    const tempT = Math.random(); // 0 = ice-cyan-blue, 1 = electric indigo-violet

    w.flashScale = flashScale;
    w.flashAspect = flashAspect;
    w.flashTimer = 1.0;
    w.flashSprite.visible = true;
    w.flashSprite.material.map = muzzleTextures[texIdx];
    w.flashSprite.material.color.setRGB(
      THREE.MathUtils.lerp(1.32, 2.10, tempT),
      THREE.MathUtils.lerp(2.24, 1.46, tempT),
      THREE.MathUtils.lerp(3.55, 3.85, tempT),
    );
    w.flashSprite.material.rotation = (Math.random() - 0.5) * rollRange;
    w.flashSprite.material.opacity = 1.0;
    w.flashSprite.scale.set(flashScale * flashAspect, flashScale, 1);
    w.barrelMesh.position.z = 0.66;

    // Flash subtle HDR ionized glow collar at firing barrel muzzle tip
    w.barrelGlowTimer = 1.0;
    w.barrelGlowMesh.visible = true;
    w.barrelGlowMat.color.setRGB(
      THREE.MathUtils.lerp(0.45, 1.25, tempT),
      THREE.MathUtils.lerp(1.55, 0.78, tempT),
      THREE.MathUtils.lerp(2.85, 3.15, tempT),
    );
    w.barrelGlowMat.opacity = 0.85;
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
    triggerShieldHit,
  };
}
