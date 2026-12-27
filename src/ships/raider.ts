import * as THREE from 'three';
import { createHullPBRMaps } from './textures';
import type { ShieldHitKind } from './valkyrie';

export type { ShieldHitKind };

export interface RaiderRig {
  group: THREE.Group;
  update(
    dt: number,
    throttle: number,
    shieldFlash: number,
    time: number,
    shieldRatio?: number,
    hullRatio?: number,
  ): void;
  getMuzzleWorldPosition(): THREE.Vector3;
  triggerShieldHit(worldImpactDir?: THREE.Vector3, kind?: ShieldHitKind): void;
  triggerMuzzleFlash(): void;
}

interface SharedRaiderAssets {
  maps: ReturnType<typeof createHullPBRMaps>;
  normalMap: THREE.Texture | null;
  muzzleFlashTextures: THREE.CanvasTexture[];
  fuselageGeo: THREE.BufferGeometry;
  spineGeo: THREE.BufferGeometry;
  dorsalFinGeo: THREE.BufferGeometry;
  cockpitGeo: THREE.BufferGeometry;
  canopyFrameGeo: THREE.BufferGeometry;
  wingRightGeo: THREE.BufferGeometry;
  wingLeftGeo: THREE.BufferGeometry;
  stripeRightGeo: THREE.BufferGeometry;
  stripeLeftGeo: THREE.BufferGeometry;
  intakeHousingRightGeo: THREE.BufferGeometry;
  intakeHousingLeftGeo: THREE.BufferGeometry;
  intakeLouversRightGeo: THREE.BufferGeometry;
  intakeLouversLeftGeo: THREE.BufferGeometry;
  intakeRecessRightGeo: THREE.BufferGeometry;
  intakeRecessLeftGeo: THREE.BufferGeometry;
  blasterPodGeo: THREE.BufferGeometry;
  blasterBarrelsGeo: THREE.BufferGeometry;
  engineShroudGeo: THREE.BufferGeometry;
  engineInnerLinerGeo: THREE.BufferGeometry;
  engineLipRingGeo: THREE.BufferGeometry;
  engineCoreOuterGeo: THREE.BufferGeometry;
  engineCoreInnerGeo: THREE.BufferGeometry;
  plasmaConeGeo: THREE.BufferGeometry;
  shieldGeo: THREE.BufferGeometry;
}

let cachedAssets: SharedRaiderAssets | null = null;

/** Safely reads an optional normalMap property from procedural texture bundles. */
function extractNormalMap(maps: object): THREE.Texture | null {
  const candidate = (maps as { normalMap?: THREE.Texture | null }).normalMap;
  return candidate ?? null;
}

/** Merges multiple transformed BufferGeometries into one static geometry to minimize draw calls. */
function mergeSimpleGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geometries.map((g) => {
    const out = g.index ? g.toNonIndexed() : g.clone();
    if (!out.attributes.normal) {
      out.computeVertexNormals();
    }
    return out;
  });

  let totalVerts = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    totalVerts += nonIndexed[i].attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    const posAttr = g.attributes.position as THREE.BufferAttribute;
    const normAttr = g.attributes.normal as THREE.BufferAttribute;
    const uvAttr = g.attributes.uv as THREE.BufferAttribute | undefined;
    const count = posAttr.count;

    for (let v = 0; v < count; v++) {
      const i3 = (vOffset + v) * 3;
      const i2 = (vOffset + v) * 2;
      positions[i3] = posAttr.getX(v);
      positions[i3 + 1] = posAttr.getY(v);
      positions[i3 + 2] = posAttr.getZ(v);

      normals[i3] = normAttr.getX(v);
      normals[i3 + 1] = normAttr.getY(v);
      normals[i3 + 2] = normAttr.getZ(v);

      if (uvAttr) {
        uvs[i2] = uvAttr.getX(v);
        uvs[i2 + 1] = uvAttr.getY(v);
      }
    }

    vOffset += count;
    g.dispose();
  }

  for (let i = 0; i < geometries.length; i++) {
    geometries[i].dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}

/**
 * Builds a seamless, watertight ship-conformal energy shield shell from one or more
 * ship hull/wing geometries (already in Raider ship-root coordinates).
 * Converts to non-indexed triangles, welds shared corners by quantized (0.005) position
 * to compute angle-weighted smooth outward normals, and inflates along those smooth normals
 * without mutating or disposing the input geometries.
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

/**
 * Builds a watertight faceted lofted BufferGeometry from ordered cross-section rings.
 * Each ring must have identical vertex count and consistent winding around the loft axis.
 */
function createLoftedGeometry(
  sections: THREE.Vector3[][],
  mirrorX = false,
  uvScale = 0.22
): THREE.BufferGeometry {
  const ringCount = sections.length;
  const ringSize = sections[0].length;
  const positions: number[] = [];
  const uvs: number[] = [];

  const getVert = (r: number, i: number, target: THREE.Vector3): THREE.Vector3 => {
    const src = sections[r][i];
    return target.set(mirrorX ? -src.x : src.x, src.y, src.z);
  };

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const v1 = a;
    const v2 = mirrorX ? c : b;
    const v3 = mirrorX ? b : c;
    positions.push(v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z);
    uvs.push(
      (v1.x + v1.y) * uvScale,
      v1.z * uvScale,
      (v2.x + v2.y) * uvScale,
      v2.z * uvScale,
      (v3.x + v3.y) * uvScale,
      v3.z * uvScale
    );
  };

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const q0 = new THREE.Vector3();
  const q1 = new THREE.Vector3();

  for (let r = 0; r < ringCount - 1; r++) {
    for (let i = 0; i < ringSize; i++) {
      const next = (i + 1) % ringSize;
      getVert(r, i, p0);
      getVert(r, next, p1);
      getVert(r + 1, i, q0);
      getVert(r + 1, next, q1);
      pushTri(p0, q0, q1);
      pushTri(p0, q1, p1);
    }
  }

  // Cap first section (front / root)
  const capStart = new THREE.Vector3();
  for (let i = 0; i < ringSize; i++) {
    capStart.add(getVert(0, i, p0));
  }
  capStart.multiplyScalar(1 / ringSize);
  for (let i = 0; i < ringSize; i++) {
    const next = (i + 1) % ringSize;
    getVert(0, i, p0);
    getVert(0, next, p1);
    pushTri(capStart, p0, p1);
  }

  // Cap last section (stern / tip)
  const capEnd = new THREE.Vector3();
  for (let i = 0; i < ringSize; i++) {
    capEnd.add(getVert(ringCount - 1, i, q0));
  }
  capEnd.multiplyScalar(1 / ringSize);
  for (let i = 0; i < ringSize; i++) {
    const next = (i + 1) % ringSize;
    getVert(ringCount - 1, i, q0);
    getVert(ringCount - 1, next, q1);
    pushTri(capEnd, q1, q0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/** Builds the sharp angular dagger fuselage (~10.0 units long, forward = -Z). */
function buildDaggerFuselageGeometry(): THREE.BufferGeometry {
  const ring = (
    z: number,
    topY: number,
    chineY: number,
    botY: number,
    halfW: number,
    topW: number,
    botW: number
  ): THREE.Vector3[] => [
    new THREE.Vector3(0, topY, z),
    new THREE.Vector3(topW, topY * 0.72 + chineY * 0.28, z),
    new THREE.Vector3(halfW, chineY, z),
    new THREE.Vector3(botW, botY, z),
    new THREE.Vector3(-botW, botY, z),
    new THREE.Vector3(-halfW, chineY, z),
    new THREE.Vector3(-topW, topY * 0.72 + chineY * 0.28, z),
  ];

  const sections = [
    ring(-5.55, 0.05, 0.0, -0.06, 0.08, 0.05, 0.05),   // Razor needle nose
    ring(-3.45, 0.34, 0.02, -0.34, 0.68, 0.36, 0.34),  // Forward dagger spear
    ring(-1.1, 0.88, 0.08, -0.58, 1.34, 0.75, 0.68),   // Cockpit shoulders
    ring(1.6, 0.96, 0.12, -0.64, 2.0, 1.26, 1.08),     // Broad mid-fuselage / wing root
    ring(4.15, 0.78, 0.06, -0.56, 2.08, 1.50, 1.36),   // Twin-engine stern block
  ];

  return createLoftedGeometry(sections, false, 0.26);
}

/** Builds a swept curved scythe / bent-delta wing with menacing anhedral outer blade. */
function buildScytheWingGeometry(mirrorX: boolean): THREE.BufferGeometry {
  const airfoil = (
    x: number,
    yCenter: number,
    zLead: number,
    zTrail: number,
    thickTop: number,
    thickBot: number
  ): THREE.Vector3[] => {
    const zMid = zLead * 0.62 + zTrail * 0.38;
    return [
      new THREE.Vector3(x, yCenter + thickTop, zMid),
      new THREE.Vector3(x, yCenter, zLead),
      new THREE.Vector3(x, yCenter - thickBot, zMid),
      new THREE.Vector3(x, yCenter - 0.02, zTrail),
    ];
  };

  const sections = [
    airfoil(1.25, 0.12, -0.65, 3.65, 0.34, 0.26),  // Armored wing root
    airfoil(2.65, 0.28, -0.15, 2.95, 0.24, 0.18),  // Raised raptor inner shoulder
    airfoil(3.95, -0.12, -1.65, 1.45, 0.16, 0.12), // Bent-delta elbow diving slightly downward
    airfoil(5.05, -0.78, -3.55, -0.55, 0.1, 0.08), // Forward-curving razor scythe blade
    airfoil(5.55, -1.12, -4.45, -3.15, 0.04, 0.03),// Needle scythe tip
  ];

  return createLoftedGeometry(sections, mirrorX, 0.24);
}

/** Builds weathered crimson squadron war-paint leading-edge stripes hugging the scythe wings. */
function buildCrimsonStripeGeometry(mirrorX: boolean): THREE.BufferGeometry {
  const strip = (
    x: number,
    yCenter: number,
    zLead: number,
    width: number,
    thick: number
  ): THREE.Vector3[] => [
    new THREE.Vector3(x, yCenter + thick, zLead + width * 0.5),
    new THREE.Vector3(x, yCenter, zLead - 0.06),
    new THREE.Vector3(x, yCenter - thick, zLead + width * 0.5),
    new THREE.Vector3(x, yCenter, zLead + width),
  ];

  const sections = [
    strip(1.55, 0.16, -0.55, 0.52, 0.24),
    strip(2.68, 0.28, -0.17, 0.46, 0.21),
    strip(3.96, -0.12, -1.67, 0.42, 0.15),
    strip(5.04, -0.78, -3.56, 0.34, 0.1),
    strip(5.52, -1.1, -4.42, 0.22, 0.05),
  ];

  return createLoftedGeometry(sections, mirrorX, 0.32);
}

/** Builds precision metallic canopy frame mullions hugging the faceted smoked-crimson canopy. */
function buildCanopyFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const addBar = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    thickness: number
  ) => {
    const start = new THREE.Vector3(ax, ay, az);
    const end = new THREE.Vector3(bx, by, bz);
    const dir = end.clone().sub(start);
    const len = dir.length();
    const mid = start.clone().add(end).multiplyScalar(0.5);

    const bar = new THREE.BoxGeometry(thickness, thickness, len + thickness * 0.4);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      dir.normalize()
    );
    const mat = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
    bar.applyMatrix4(mat);
    parts.push(bar);
  };

  // Center dorsal windscreen mullion spine
  addBar(0, 0.46, -3.12, 0, 1.01, -1.35, 0.075);
  addBar(0, 1.01, -1.35, 0, 0.99, -0.14, 0.085);

  // Port & starboard angled canopy windscreen mullions and lower sills
  for (const s of [-1, 1]) {
    // Upper corner ridges
    addBar(s * 0.29, 0.34, -2.96, s * 0.70, 0.78, -1.25, 0.07);
    addBar(s * 0.70, 0.78, -1.25, s * 0.48, 0.80, -0.14, 0.075);

    // Lower cockpit armored sills
    addBar(s * 0.33, 0.19, -2.96, s * 0.78, 0.48, -1.25, 0.08);
    addBar(s * 0.78, 0.48, -1.25, s * 0.56, 0.54, -0.14, 0.08);

    // Mid-canopy transverse arch hoop
    addBar(0, 1.01, -1.35, s * 0.70, 0.78, -1.25, 0.085);
    addBar(s * 0.70, 0.78, -1.25, s * 0.78, 0.48, -1.25, 0.085);

    // Forward windshield transverse brow bar
    addBar(0, 0.74, -2.24, s * 0.50, 0.57, -2.10, 0.065);
    addBar(s * 0.50, 0.57, -2.10, s * 0.56, 0.34, -2.10, 0.065);

    // Aft armored collar arch
    addBar(0, 0.99, -0.14, s * 0.48, 0.80, -0.14, 0.09);
    addBar(s * 0.48, 0.80, -0.14, s * 0.56, 0.54, -0.14, 0.09);
  }

  return mergeSimpleGeometries(parts);
}

/** Builds recessed wing-root intake cowling, dark duct recess, and angled louver slats for one side. */
function buildWingRootIntakeSet(side: 1 | -1): {
  housing: THREE.BufferGeometry;
  recess: THREE.BufferGeometry;
  louvers: THREE.BufferGeometry;
} {
  const housingParts: THREE.BufferGeometry[] = [];
  const louverParts: THREE.BufferGeometry[] = [];

  const cx = side * 1.46;
  const cy = 0.10;
  const cz = -0.35;

  // Top & bottom beveled intake cowling shrouds
  const topLip = new THREE.BoxGeometry(0.66, 0.12, 1.92);
  topLip.translate(cx, cy + 0.30, cz + 0.12);
  housingParts.push(topLip);

  const botLip = new THREE.BoxGeometry(0.62, 0.11, 1.80);
  botLip.translate(cx, cy - 0.28, cz + 0.14);
  housingParts.push(botLip);

  // Outer armored intake cheek splitter plate
  const outerWall = new THREE.BoxGeometry(0.11, 0.64, 1.88);
  outerWall.translate(cx + side * 0.30, cy + 0.01, cz + 0.12);
  housingParts.push(outerWall);

  // Deep matte dark intake interior cavity
  const recess = new THREE.BoxGeometry(0.50, 0.48, 1.56);
  recess.translate(cx - side * 0.02, cy + 0.01, cz + 0.14);

  // 4 crisp angled metallic intake louver vanes recessed inside the duct mouth
  for (let i = 0; i < 4; i++) {
    const slat = new THREE.BoxGeometry(0.52, 0.045, 0.24);
    slat.rotateX(-0.42);
    slat.translate(cx - side * 0.01, cy - 0.15 + i * 0.105, cz - 0.64 + i * 0.09);
    louverParts.push(slat);
  }

  return {
    housing: mergeSimpleGeometries(housingParts),
    recess,
    louvers: mergeSimpleGeometries(louverParts),
  };
}

/** Builds twin protruding under-chin laser cannon barrels with muzzle collars. */
function buildBlasterBarrelsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const barrel = new THREE.CylinderGeometry(0.062, 0.085, 2.05, 8);
    barrel.rotateX(Math.PI * 0.5);
    barrel.translate(side * 0.18, -0.38, -4.55);
    parts.push(barrel);

    const collar = new THREE.CylinderGeometry(0.095, 0.095, 0.24, 8);
    collar.rotateX(Math.PI * 0.5);
    collar.translate(side * 0.18, -0.38, -5.32);
    parts.push(collar);
  }
  return mergeSimpleGeometries(parts);
}

/** Lazily initializes and caches shared geometries & PBR texture maps across all raiders. */
function getSharedRaiderAssets(): SharedRaiderAssets {
  if (cachedAssets) {
    return cachedAssets;
  }

  const maps = createHullPBRMaps({
    baseHex: '#232933',
    darkHex: '#101319',
    accentHex: '#a31a24',
    grime: 0.72,
  });
  maps.map.wrapS = THREE.RepeatWrapping;
  maps.map.wrapT = THREE.RepeatWrapping;
  maps.bumpMap.wrapS = THREE.RepeatWrapping;
  maps.bumpMap.wrapT = THREE.RepeatWrapping;
  maps.roughnessMap.wrapS = THREE.RepeatWrapping;
  maps.roughnessMap.wrapT = THREE.RepeatWrapping;
  maps.metalnessMap.wrapS = THREE.RepeatWrapping;
  maps.metalnessMap.wrapT = THREE.RepeatWrapping;

  const normalMap = extractNormalMap(maps);
  if (normalMap) {
    normalMap.wrapS = THREE.RepeatWrapping;
    normalMap.wrapT = THREE.RepeatWrapping;
  }

  const fuselageGeo = buildDaggerFuselageGeometry();

  // Sloped dorsal armored spine ridge behind cockpit
  const spineGeo = createLoftedGeometry(
    [
      [
        new THREE.Vector3(0, 0.94, -0.3),
        new THREE.Vector3(0.42, 0.78, -0.3),
        new THREE.Vector3(0.54, 0.52, -0.3),
        new THREE.Vector3(-0.54, 0.52, -0.3),
        new THREE.Vector3(-0.42, 0.78, -0.3),
      ],
      [
        new THREE.Vector3(0, 1.32, 1.5),
        new THREE.Vector3(0.48, 1.08, 1.5),
        new THREE.Vector3(0.68, 0.65, 1.5),
        new THREE.Vector3(-0.68, 0.65, 1.5),
        new THREE.Vector3(-0.48, 1.08, 1.5),
      ],
      [
        new THREE.Vector3(0, 1.02, 3.85),
        new THREE.Vector3(0.32, 0.85, 3.85),
        new THREE.Vector3(0.55, 0.56, 3.85),
        new THREE.Vector3(-0.55, 0.56, 3.85),
        new THREE.Vector3(-0.32, 0.85, 3.85),
      ],
    ],
    false,
    0.26
  );

  // Swept predator dorsal sensor keel fin perched atop the aft spine
  const dorsalFinGeo = createLoftedGeometry(
    [
      [
        new THREE.Vector3(0.06, 1.24, 1.35),
        new THREE.Vector3(0.06, 1.10, 3.55),
        new THREE.Vector3(-0.06, 1.10, 3.55),
        new THREE.Vector3(-0.06, 1.24, 1.35),
      ],
      [
        new THREE.Vector3(0.025, 1.88, 2.45),
        new THREE.Vector3(0.025, 1.62, 3.82),
        new THREE.Vector3(-0.025, 1.62, 3.82),
        new THREE.Vector3(-0.025, 1.88, 2.45),
      ],
    ],
    false,
    0.32
  );

  // Sharp faceted smoked-crimson cockpit glass canopy
  const cockpitGeo = createLoftedGeometry(
    [
      [
        new THREE.Vector3(0, 0.44, -3.1),
        new THREE.Vector3(0.28, 0.32, -2.95),
        new THREE.Vector3(0.32, 0.18, -2.95),
        new THREE.Vector3(-0.32, 0.18, -2.95),
        new THREE.Vector3(-0.28, 0.32, -2.95),
      ],
      [
        new THREE.Vector3(0, 0.98, -1.35),
        new THREE.Vector3(0.68, 0.76, -1.25),
        new THREE.Vector3(0.76, 0.46, -1.25),
        new THREE.Vector3(-0.76, 0.46, -1.25),
        new THREE.Vector3(-0.68, 0.76, -1.25),
      ],
      [
        new THREE.Vector3(0, 0.96, -0.15),
        new THREE.Vector3(0.46, 0.78, -0.15),
        new THREE.Vector3(0.54, 0.52, -0.15),
        new THREE.Vector3(-0.54, 0.52, -0.15),
        new THREE.Vector3(-0.46, 0.78, -0.15),
      ],
    ],
    false,
    0.4
  );

  const canopyFrameGeo = buildCanopyFrameGeometry();

  const wingRightGeo = buildScytheWingGeometry(false);
  const wingLeftGeo = buildScytheWingGeometry(true);
  const stripeRightGeo = buildCrimsonStripeGeometry(false);
  const stripeLeftGeo = buildCrimsonStripeGeometry(true);

  const intakeRight = buildWingRootIntakeSet(1);
  const intakeLeft = buildWingRootIntakeSet(-1);

  const blasterPodGeo = new THREE.BoxGeometry(0.62, 0.28, 2.15);
  const blasterBarrelsGeo = buildBlasterBarrelsGeometry();

  // Metallic chamfered engine turbine shrouds + recessed inner dark throat + exhaust lip ring
  const engineShroudGeo = new THREE.CylinderGeometry(0.62, 0.76, 1.52, 16, 1, true);
  engineShroudGeo.rotateX(Math.PI * 0.5);

  const engineInnerLinerGeo = new THREE.CylinderGeometry(0.55, 0.65, 1.44, 14, 1, true);
  engineInnerLinerGeo.rotateX(Math.PI * 0.5);

  const engineLipRingGeo = new THREE.TorusGeometry(0.60, 0.065, 8, 18);

  const engineCoreOuterGeo = new THREE.CircleGeometry(0.46, 16);
  const engineCoreInnerGeo = new THREE.CircleGeometry(0.22, 14);

  // Focused fiery crimson-amber Mach plasma exhaust cone
  const plasmaConeGeo = new THREE.CylinderGeometry(0.46, 0.03, 1.0, 14, 1, true);
  plasmaConeGeo.translate(0, -0.5, 0);
  plasmaConeGeo.rotateX(-Math.PI * 0.5);

  const shieldGeo = createConformalShieldGeometry(
    [fuselageGeo, spineGeo, wingRightGeo, wingLeftGeo, dorsalFinGeo, cockpitGeo],
    0.28,
  );
  const muzzleFlashTextures = createRaiderMuzzleFlashTextures();

  cachedAssets = {
    maps,
    normalMap,
    muzzleFlashTextures,
    fuselageGeo,
    spineGeo,
    dorsalFinGeo,
    cockpitGeo,
    canopyFrameGeo,
    wingRightGeo,
    wingLeftGeo,
    stripeRightGeo,
    stripeLeftGeo,
    intakeHousingRightGeo: intakeRight.housing,
    intakeHousingLeftGeo: intakeLeft.housing,
    intakeLouversRightGeo: intakeRight.louvers,
    intakeLouversLeftGeo: intakeLeft.louvers,
    intakeRecessRightGeo: intakeRight.recess,
    intakeRecessLeftGeo: intakeLeft.recess,
    blasterPodGeo,
    blasterBarrelsGeo,
    engineShroudGeo,
    engineInnerLinerGeo,
    engineLipRingGeo,
    engineCoreOuterGeo,
    engineCoreInnerGeo,
    plasmaConeGeo,
    shieldGeo,
  };
  return cachedAssets;
}

interface RaiderBattleDamageUniforms {
  uDamage: { value: number };
  uDamageSeed: { value: number };
  uTime: { value: number };
}

/**
 * Injects real-time procedural 3D object-space battle damage into the VEX Raider's armorMat:
 * - Each spawned Raider uses its own unique random uDamageSeed so every enemy scorches uniquely
 * - uDamage > 0.22: charred carbon blast-scorch patches (#141214, higher roughness, low metalness)
 * - uDamage > 0.45: glowing cherry-orange -> molten-amber laser-burn gashes & hot cracked armor seams
 * - uDamage > 0.70: occasional erratic electric micro-spark flickers along damaged panel seams
 */
function applyRaiderBattleDamageShader(
  mat: THREE.MeshStandardMaterial,
  uniforms: RaiderBattleDamageUniforms,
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

        float rbd_hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        float rbd_noise3(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = rbd_hash31(i + vec3(0.0, 0.0, 0.0));
          float n100 = rbd_hash31(i + vec3(1.0, 0.0, 0.0));
          float n010 = rbd_hash31(i + vec3(0.0, 1.0, 0.0));
          float n110 = rbd_hash31(i + vec3(1.0, 1.0, 0.0));
          float n001 = rbd_hash31(i + vec3(0.0, 0.0, 1.0));
          float n101 = rbd_hash31(i + vec3(1.0, 0.0, 1.0));
          float n011 = rbd_hash31(i + vec3(0.0, 1.0, 1.0));
          float n111 = rbd_hash31(i + vec3(1.0, 1.0, 1.0));
          float nx00 = mix(n000, n100, f.x);
          float nx10 = mix(n010, n110, f.x);
          float nx01 = mix(n001, n101, f.x);
          float nx11 = mix(n011, n111, f.x);
          return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
        }

        float rbd_fbm3(vec3 p) {
          float v = 0.0;
          float a = 0.52;
          for (int i = 0; i < 3; i++) {
            v += a * rbd_noise3(p);
            p = p * 2.09 + vec3(13.1, 7.7, 19.3);
            a *= 0.48;
          }
          return v;
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float rbdCharMask = 0.0;
        vec3 rbdDamageEmissive = vec3(0.0);
        if (uDamage > 0.22) {
          vec3 seedOff = vec3(uDamageSeed * 1.43, uDamageSeed * 2.71, uDamageSeed * 0.89);
          vec3 scorchP = vObjPos * vec3(0.68, 0.82, 0.54) + seedOff;
          float baseField = rbd_fbm3(scorchP);
          vec3 gashP = vObjPos * vec3(1.42, 1.55, 0.72) + seedOff * 1.65 + vec3(baseField * 1.25);
          float gashField = 1.0 - abs(rbd_noise3(gashP) * 2.0 - 1.0);
          float gashRidge = pow(clamp(gashField, 0.0, 1.0), 4.0);

          float dmgChar = smoothstep(0.22, 0.95, uDamage);
          float threshold = mix(0.73, 0.33, dmgChar);
          float patchMask = smoothstep(threshold, threshold + 0.16, baseField + gashRidge * 0.18);
          float sootHalo = smoothstep(threshold - 0.14, threshold + 0.06, baseField) * 0.55;
          float charGain = smoothstep(0.22, 0.38, uDamage);
          rbdCharMask = clamp(max(patchMask, sootHalo) * charGain, 0.0, 1.0);

          // Charred carbon blast-scorch (#141214 in linear space)
          vec3 charCarbon = vec3(0.008, 0.007, 0.0085);
          vec3 ashRim = vec3(0.026, 0.020, 0.020);
          diffuseColor.rgb = mix(diffuseColor.rgb, ashRim, sootHalo * charGain * 0.65);
          diffuseColor.rgb = mix(diffuseColor.rgb, charCarbon, patchMask * charGain * 0.92);

          // Below 55% hull (uDamage > 0.45): glowing cherry-orange -> molten-amber laser-burn gashes & hot cracked seams
          if (uDamage > 0.45) {
            float moltenLvl = smoothstep(0.45, 0.95, uDamage);
            float rimBand = smoothstep(threshold - 0.035, threshold + 0.045, baseField)
                          * (1.0 - smoothstep(threshold + 0.045, threshold + 0.14, baseField));
            float crackNoise = 1.0 - abs(rbd_noise3(vObjPos * 3.0 + seedOff * 2.1 + vec3(baseField * 1.55)) * 2.0 - 1.0);
            float hotCrack = pow(clamp(crackNoise, 0.0, 1.0), 5.8) * (0.38 + 0.62 * patchMask);
            float burnGash = (rimBand * 1.05 + hotCrack * 1.50 + gashRidge * patchMask * 0.90) * moltenLvl;

            float heatPulse = 0.76 + 0.24 * sin(uTime * 4.1 + baseField * 10.5 + uDamageSeed);
            float hotCore = clamp(hotCrack * 1.35 + gashRidge * 0.80 * moltenLvl, 0.0, 1.0);
            vec3 cherryOrange = vec3(0.98, 0.14, 0.02);
            vec3 moltenAmber = vec3(1.0, 0.56, 0.08);
            vec3 whiteHotEdge = vec3(1.0, 0.92, 0.56);
            vec3 emberCol = mix(cherryOrange, moltenAmber, clamp(burnGash * 1.15, 0.0, 1.0));
            emberCol = mix(emberCol, whiteHotEdge, pow(hotCore, 2.1) * 0.78);

            rbdDamageEmissive += emberCol * burnGash * heatPulse * (1.55 + moltenLvl * 1.45);
          }

          // Below 30% hull (uDamage > 0.70): occasional erratic electric micro-spark flickers along damaged panel seams
          if (uDamage > 0.70) {
            float critLvl = smoothstep(0.70, 0.98, uDamage);
            vec3 sparkCell = floor(vObjPos * 2.4 + seedOff * 0.5);
            float cellId = rbd_hash31(sparkCell);
            float rate = 9.5 + cellId * 11.5;
            float phase = uTime * rate + cellId * 41.0;
            float timeBucket = floor(phase);
            float fracPhase = fract(phase);
            float strobe = step(0.85 - critLvl * 0.11, rbd_hash31(sparkCell + vec3(timeBucket * 0.17, timeBucket * 0.31, uDamageSeed * 0.1)));
            float seamLine = pow(clamp(1.0 - abs(rbd_noise3(vObjPos * 5.6 + seedOff * 2.9 + vec3(0.0, uTime * 0.35, 0.0)) * 2.0 - 1.0), 0.0, 1.0), 8.2);
            float localPulse = smoothstep(0.0, 0.14, fracPhase) * (1.0 - smoothstep(0.18, 0.58, fracPhase));
            float sparkMask = seamLine * strobe * localPulse * (0.35 + 0.65 * rbdCharMask) * critLvl;
            vec3 sparkCol = mix(vec3(1.0, 0.72, 0.28), vec3(0.75, 0.94, 1.0), step(0.45, cellId));
            rbdDamageEmissive += sparkCol * sparkMask * 4.6;
          }
        }
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.95, rbdCharMask);
        `,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `
        #include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.06, rbdCharMask);
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += rbdDamageEmissive;
        `,
      );
  };
}

/**
 * Generates 3 distinct 128x128 crimson-orange optical blaster muzzle-flash textures
 * for the VEX Raider's twin under-chin blasters so every salvo looks organic & unique:
 * - Variant 0: Wide horizontal crimson-amber anamorphic flare + asymmetric 4-point cross star
 * - Variant 1: Intense 6-ray fiery crimson-orange corona burst + concentric incandescent gold lens ring
 * - Variant 2: Violent ragged twin-jet plasma spatter + tilted diagonal fiery diffraction spikes
 */
function createRaiderMuzzleFlashTextures(): THREE.CanvasTexture[] {
  const size = 128;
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

  const drawSpike = (
    ctx: CanvasRenderingContext2D,
    lenNeg: number,
    lenPos: number,
    halfWidth: number,
    angleRad: number,
    colorMid: string,
    alphaCore = 1.0,
  ) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleRad);
    const grad = ctx.createLinearGradient(-lenNeg, 0, lenPos, 0);
    grad.addColorStop(0.0, 'rgba(255,34,18,0.0)');
    grad.addColorStop(0.30, colorMid);
    grad.addColorStop(0.5, `rgba(255,250,238,${alphaCore})`);
    grad.addColorStop(0.70, colorMid);
    grad.addColorStop(1.0, 'rgba(255,34,18,0.0)');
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

  const drawCore = (ctx: CanvasRenderingContext2D, radius: number) => {
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    core.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    core.addColorStop(0.45, 'rgba(255,232,198,0.96)');
    core.addColorStop(1.0, 'rgba(255,68,28,0.0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  };

  // --- VARIANT 0: Wide horizontal crimson-amber anamorphic flare + asymmetric 4-point cross star ---
  const [c0, ctx0] = makeCanvas();
  {
    const outerGlow = ctx0.createRadialGradient(cx, cy, 0, cx, cy, size * 0.34);
    outerGlow.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    outerGlow.addColorStop(0.18, 'rgba(255,205,170,0.94)');
    outerGlow.addColorStop(0.44, 'rgba(255,54,28,0.42)');
    outerGlow.addColorStop(1.0, 'rgba(180,10,16,0.0)');
    ctx0.fillStyle = outerGlow;
    ctx0.fillRect(0, 0, size, size);

    drawSpike(ctx0, size * 0.49, size * 0.45, 5.0, 0, 'rgba(255,56,28,0.68)', 0.98);
    drawSpike(ctx0, size * 0.47, size * 0.43, 1.9, 0, 'rgba(255,222,185,0.96)', 1.0);
    drawSpike(ctx0, size * 0.38, size * 0.32, 3.5, Math.PI * 0.5 + 0.03, 'rgba(255,92,42,0.56)', 0.94);
    drawSpike(ctx0, size * 0.34, size * 0.28, 1.4, Math.PI * 0.5 + 0.03, 'rgba(255,236,210,0.96)', 1.0);
    drawSpike(ctx0, size * 0.22, size * 0.19, 1.7, Math.PI * 0.24, 'rgba(255,118,56,0.52)', 0.84);
    drawSpike(ctx0, size * 0.18, size * 0.24, 1.7, -Math.PI * 0.26, 'rgba(255,118,56,0.52)', 0.84);
    drawCore(ctx0, size * 0.13);
  }

  // --- VARIANT 1: Intense 6-ray fiery crimson-orange corona burst + concentric incandescent gold lens ring ---
  const [c1, ctx1] = makeCanvas();
  {
    const corona = ctx1.createRadialGradient(cx, cy, 0, cx, cy, size * 0.38);
    corona.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    corona.addColorStop(0.22, 'rgba(255,214,158,0.92)');
    corona.addColorStop(0.50, 'rgba(255,76,22,0.46)');
    corona.addColorStop(1.0, 'rgba(170,14,10,0.0)');
    ctx1.fillStyle = corona;
    ctx1.fillRect(0, 0, size, size);

    const ring = ctx1.createRadialGradient(cx, cy, size * 0.17, cx, cy, size * 0.34);
    ring.addColorStop(0.0, 'rgba(255,160,60,0.0)');
    ring.addColorStop(0.40, 'rgba(255,112,38,0.38)');
    ring.addColorStop(0.55, 'rgba(255,224,140,0.55)');
    ring.addColorStop(0.75, 'rgba(255,52,24,0.24)');
    ring.addColorStop(1.0, 'rgba(180,10,10,0.0)');
    ctx1.fillStyle = ring;
    ctx1.beginPath();
    ctx1.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
    ctx1.fill();

    const angles = [0.05, Math.PI / 3 + 0.06, (2 * Math.PI) / 3 - 0.04];
    const lens: Array<[number, number, number]> = [
      [size * 0.45, size * 0.42, 3.4],
      [size * 0.38, size * 0.35, 2.9],
      [size * 0.36, size * 0.40, 2.9],
    ];
    for (let r = 0; r < 3; r++) {
      const [ln, lp, hw] = lens[r];
      drawSpike(ctx1, ln, lp, hw, angles[r], 'rgba(255,88,32,0.62)', 0.96);
      drawSpike(ctx1, ln * 0.88, lp * 0.88, hw * 0.42, angles[r], 'rgba(255,232,182,0.95)', 1.0);
    }
    drawCore(ctx1, size * 0.145);
  }

  // --- VARIANT 2: Violent ragged twin-jet plasma spatter + tilted diagonal fiery diffraction spikes ---
  const [c2, ctx2] = makeCanvas();
  {
    const burst = ctx2.createRadialGradient(cx, cy, 0, cx, cy, size * 0.35);
    burst.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    burst.addColorStop(0.20, 'rgba(255,196,152,0.95)');
    burst.addColorStop(0.46, 'rgba(255,44,24,0.48)');
    burst.addColorStop(1.0, 'rgba(160,8,20,0.0)');
    ctx2.fillStyle = burst;
    ctx2.fillRect(0, 0, size, size);

    const drawJet = (dir: -1 | 1, tilt: number, reach: number, spread: number) => {
      ctx2.save();
      ctx2.translate(cx, cy);
      ctx2.rotate(tilt);
      const grad = ctx2.createLinearGradient(0, 0, dir * reach, 0);
      grad.addColorStop(0.0, 'rgba(255,250,238,0.96)');
      grad.addColorStop(0.28, 'rgba(255,148,54,0.85)');
      grad.addColorStop(0.65, 'rgba(255,42,24,0.52)');
      grad.addColorStop(1.0, 'rgba(190,10,16,0.0)');
      ctx2.fillStyle = grad;
      ctx2.beginPath();
      ctx2.moveTo(0, -spread * 0.4);
      ctx2.lineTo(dir * reach * 0.36, -spread * 0.86);
      ctx2.lineTo(dir * reach * 0.58, -spread * 0.32);
      ctx2.lineTo(dir * reach * 0.85, -spread * 0.56);
      ctx2.lineTo(dir * reach, 0);
      ctx2.lineTo(dir * reach * 0.78, spread * 0.52);
      ctx2.lineTo(dir * reach * 0.50, spread * 0.28);
      ctx2.lineTo(dir * reach * 0.28, spread * 0.74);
      ctx2.lineTo(0, spread * 0.4);
      ctx2.closePath();
      ctx2.fill();
      ctx2.restore();
    };

    drawJet(1, 0.12, size * 0.46, 11);
    drawJet(-1, -0.14, size * 0.44, 10);

    // Tilted diagonal fiery diffraction X-spikes + spark embers
    drawSpike(ctx2, size * 0.44, size * 0.46, 2.7, 0.42, 'rgba(255,86,32,0.68)', 1.0);
    drawSpike(ctx2, size * 0.42, size * 0.45, 2.6, 0.42 + Math.PI * 0.5, 'rgba(255,86,32,0.68)', 1.0);
    drawSpike(ctx2, size * 0.42, size * 0.44, 1.1, 0.42, 'rgba(255,235,195,0.96)', 1.0);
    drawSpike(ctx2, size * 0.40, size * 0.43, 1.1, 0.42 + Math.PI * 0.5, 'rgba(255,235,195,0.96)', 1.0);

    const sparks: Array<[number, number, number]> = [
      [-32, -10, 2.3],
      [34, 8, 2.1],
      [-24, 14, 1.9],
      [27, -13, 2.0],
      [-42, 3, 1.6],
      [43, -5, 1.5],
    ];
    for (const [sx, sy, sr] of sparks) {
      const sg = ctx2.createRadialGradient(cx + sx, cy + sy, 0, cx + sx, cy + sy, sr * 2.4);
      sg.addColorStop(0.0, 'rgba(255,248,232,0.95)');
      sg.addColorStop(0.5, 'rgba(255,112,38,0.65)');
      sg.addColorStop(1.0, 'rgba(220,24,14,0.0)');
      ctx2.fillStyle = sg;
      ctx2.beginPath();
      ctx2.arc(cx + sx, cy + sy, sr * 2.4, 0, Math.PI * 2);
      ctx2.fill();
    }
    drawCore(ctx2, size * 0.14);
  }

  return [toTexture(c0), toTexture(c1), toTexture(c2)];
}

/** Creates an animated additive fiery crimson-amber Mach shock-diamond plasma cone shader material. */
function createRaiderPlasmaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uThrottle: { value: 0.75 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uThrottle;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // vUv.y = 1 at recessed turbine nozzle, 0 at sharp exhaust tail tip
        float axial = pow(smoothstep(0.0, 0.95, vUv.y), 1.2);
        float core = pow(axial, 2.8);
        float edge = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.15);

        // Crisp standing Mach shock diamonds pulsing down the plasma core
        float machWave = pow(0.5 + 0.5 * cos(vUv.y * 24.0 - uTime * 22.0), 3.0);
        float machDiamond = machWave * smoothstep(0.18, 0.92, vUv.y) * 0.45;
        float flutter = 0.91 + 0.09 * sin(uTime * 34.0 + vUv.y * 14.0);

        vec3 deepCrimson = vec3(0.95, 0.09, 0.04);
        vec3 fieryAmber = vec3(1.0, 0.48, 0.10);
        vec3 hotGold = vec3(1.0, 0.92, 0.68);

        vec3 col = mix(deepCrimson, fieryAmber, clamp(axial + machDiamond * 0.6, 0.0, 1.0));
        col = mix(col, hotGold, clamp(core * 0.78 + machDiamond * 0.55, 0.0, 1.0));

        float alpha = clamp(axial * edge * flutter * (0.42 + 0.52 * uThrottle) * (0.85 + machDiamond), 0.0, 0.92);
        gl_FragColor = vec4(col * alpha * 1.45, alpha);
      }
    `,
  });
}

/**
 * Ship-conformal crimson / molten-amber hexagonal energy shield shader for the VEX Raider:
 * - Hugs the exact dagger fuselage, dorsal spine/fin, cockpit, and curved scythe wings
 * - Completely hidden when not being attacked (zero always-on idle crimson bubble!)
 * - Flares vividly on impact with 4-slot simultaneous localized weapon-typed reactions
 *   (laser crisp crimson-white ring, missile concussive molten-amber buckling + vertex flex,
 *   EMP violet-cyan lightning spiderweb, torpedo magenta-crimson chromatic splash)
 * - Below 40% shield health: flickers fractured molten-amber/white arcs under fire
 */
function createRaiderShieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    toneMapped: false,
    uniforms: {
      uFlash: { value: 0.0 },
      uTime: { value: 0.0 },
      uHealth: { value: 1.0 },
      uHitDirs: {
        value: [
          new THREE.Vector3(0, 0.1, -1).normalize(),
          new THREE.Vector3(0, 0.1, -1).normalize(),
          new THREE.Vector3(0, 0.1, -1).normalize(),
          new THREE.Vector3(0, 0.1, -1).normalize(),
        ],
      },
      uHitAges: { value: [1.0, 1.0, 1.0, 1.0] },
      uHitKinds: { value: [0.0, 0.0, 0.0, 0.0] },
      uHitSeeds: { value: [0.0, 0.0, 0.0, 0.0] },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uHitDirs[4];
      uniform float uHitAges[4];
      uniform float uHitKinds[4];

      varying vec3 vShipPos;
      varying vec3 vShipNormal;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vBuckle;

      float sq(float x) { return x * x; }

      void main() {
        vec3 hitSample = length(position) > 0.0001 ? normalize(position) : vec3(0.0, 1.0, 0.0);

        // Concussive radial flex for heavy missile & torpedo hits, safely clear of hull
        float totalDisp = 0.0;
        for (int i = 0; i < 4; i++) {
          float age = uHitAges[i];
          if (age > 0.0 && age < 1.0) {
            float kind = uHitKinds[i];
            float ang = acos(clamp(dot(hitSample, uHitDirs[i]), -1.0, 1.0));
            if (kind > 0.5 && kind < 1.5) {
              float env = 1.0 - age;
              float dent = -0.10 * exp(-ang * 3.0) * sin(clamp(age * 1.4, 0.0, 1.0) * 3.14159265) * env;
              float crest = 0.21 * exp(-sq((ang - age * 1.45) * 5.0)) * env;
              totalDisp += dent + crest;
            } else if (kind > 2.5) {
              float env = 1.0 - age;
              float dent = -0.08 * exp(-ang * 4.1) * env * env;
              float crest = 0.15 * exp(-sq((ang - age * 1.05) * 6.4)) * env;
              totalDisp += dent + crest;
            }
          }
        }

        vec3 smoothN = normalize(normal);
        vec3 pos = position + smoothN * totalDisp;
        vBuckle = clamp(abs(totalDisp) * 5.5, 0.0, 1.0);
        vShipPos = pos;
        vShipNormal = smoothN;

        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalView = normalize(normalMatrix * smoothN);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFlash;
      uniform float uTime;
      uniform float uHealth;
      uniform vec3 uHitDirs[4];
      uniform float uHitAges[4];
      uniform float uHitKinds[4];
      uniform float uHitSeeds[4];

      varying vec3 vShipPos;
      varying vec3 vShipNormal;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying float vBuckle;

      float sq(float x) { return x * x; }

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

      vec3 triplanarHex(vec3 p, vec3 n, float scale) {
        vec3 w = pow(max(abs(n), vec3(0.0001)), vec3(5.0));
        w /= max(w.x + w.y + w.z, 0.0001);
        vec3 hx = hexCell(p.yz * scale);
        vec3 hy = hexCell(p.xz * scale);
        vec3 hz = hexCell(p.xy * scale);
        return hx * w.x + hy * w.y + hz * w.z;
      }

      // Menacing molten plasma veins crawling nose-to-tail across the Raider shield
      float moltenFlow(vec3 p, float t) {
        vec3 q = p * vec3(0.52, 0.88, 0.42);
        q.z -= t * 1.25;
        float f1 = sin(q.z * 2.3 + sin(q.x * 2.1 - t * 0.85) * 1.35 + cos(q.y * 2.5 + t * 0.65));
        float f2 = cos(q.x * 3.1 - q.z * 1.85 + t * 1.4 + sin(q.y * 2.9 + q.z));
        float vein = 1.0 - abs(f1 * 0.6 + f2 * 0.4);
        return pow(clamp(vein, 0.0001, 1.0), 3.4);
      }

      float crackleArc(vec3 p, float t) {
        vec3 q = p * 1.4;
        float v1 = sin(q.x * 4.5 + cos(q.z * 3.9 - t * 12.0) * 1.7 + sin(q.y * 5.0 + t * 9.0));
        float v2 = cos(q.z * 5.4 - sin(q.x * 4.6 + t * 10.5) * 1.6 + q.y * 4.1);
        return clamp(pow(clamp(1.0 - abs(v1), 0.0001, 1.0), 7.0) + pow(clamp(1.0 - abs(v2), 0.0001, 1.0), 8.0) * 0.8, 0.0, 1.0);
      }

      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float oneMinusNdotV = max(1.0 - ndotv, 0.0001);
        float rim = pow(oneMinusNdotV, 2.25);
        float extremeRim = pow(oneMinusNdotV, 4.4);
        float softRim = pow(oneMinusNdotV, 1.45);

        vec3 shipN = normalize(vShipNormal);
        vec3 fineHex = triplanarHex(vShipPos, shipN, 2.25);
        vec3 macroHex = triplanarHex(vShipPos, shipN, 0.68);

        float fineBorder = smoothstep(0.415, 0.492, fineHex.x);
        float fineHairline = smoothstep(0.466, 0.498, fineHex.x);
        float fineHash = fineHex.y;
        float macroBorder = smoothstep(0.45, 0.496, macroHex.x);

        float molten = moltenFlow(vShipPos, uTime);
        float normZ = clamp((vShipPos.z + 0.7) / 5.2, -1.25, 1.25);

        vec3 deepCrimson = vec3(0.88, 0.06, 0.10);
        vec3 moltenOrange = vec3(1.0, 0.36, 0.06);
        vec3 hotGold = vec3(1.0, 0.88, 0.56);
        vec3 hotWhite = vec3(1.0, 0.96, 0.90);

        vec3 baseCol = mix(deepCrimson, moltenOrange, clamp(0.28 + molten * 0.65 + fineBorder * 0.45, 0.0, 1.0));
        baseCol = mix(baseCol, hotGold, clamp(fineHairline * 0.45 + extremeRim * 0.42, 0.0, 1.0));

        // Activity envelope: ZERO when not under attack, smooth 0..1 while struck
        float hitActivity = 0.0;
        for (int i = 0; i < 4; i++) {
          float age = uHitAges[i];
          if (age > 0.0 && age < 1.0) {
            hitActivity = max(hitActivity, 1.0 - smoothstep(0.42, 1.0, age));
          }
        }
        float activeEnv = clamp(max(uFlash, hitActivity), 0.0, 1.0);
        if (activeEnv < 0.002) discard;

        // 1. Reactive scythe-winged crimson conformal silhouette (ONLY during impacts)
        float silhouetteRim = rim * (0.28 + fineBorder * 0.78 + macroBorder * 0.28 + molten * 0.34);
        float silhouetteBody = (0.045 + fineBorder * 0.24 + molten * 0.14) * (0.42 + 0.58 * softRim);

        // Below 40% shield: fractured molten-amber / white arcs flicker under fire
        float aliveMask = smoothstep(0.005, 0.04, uHealth);
        float strain = smoothstep(0.40, 0.04, uHealth) * aliveMask * activeEnv;
        vec3 strainCol = vec3(0.0);
        float strainDropout = 1.0;
        if (strain > 0.005) {
          float pulse = 0.62 + 0.38 * sin(uTime * (10.0 + strain * 10.0) + normZ * 5.0);
          float arc = crackleArc(vShipPos * 0.9, uTime * (1.3 + strain * 1.2));
          float flick = fract(fineHash * 11.3 + floor(uTime * 15.0) * 0.37);
          float hotCell = step(0.78 - strain * 0.30, flick) * (0.3 + 0.7 * fineBorder);
          float deadCell = step(0.84 - strain * 0.26, fract(fineHash * 16.7 + floor(uTime * 11.0) * 0.29));
          strainDropout = mix(1.0, 0.20, deadCell * strain);

          vec3 fracCol = mix(moltenOrange, hotWhite, clamp(arc * 0.85, 0.0, 1.0));
          strainCol += fracCol * arc * (0.42 + rim * 0.95 + fineBorder * 0.85) * strain * pulse * 1.75;
          strainCol += mix(hotGold, hotWhite, flick) * hotCell * strain * (0.38 + rim * 0.9) * 1.5;
        }

        vec3 totalHdr = baseCol * (silhouetteRim + silhouetteBody) * activeEnv * 0.95 * strainDropout;
        totalHdr += strainCol;

        // 2. 4-Slot Simultaneous Localized Weapon-Typed Impacts (UNIQUE CRYSTALLINE SEEDS)
        vec3 hitSample = length(vShipPos) > 0.0001 ? normalize(vShipPos) : vec3(0.0, 1.0, 0.0);
        float empAmbientAtten = 1.0;

        for (int i = 0; i < 4; i++) {
          float age = uHitAges[i];
          if (age > 0.0 && age < 1.0) {
            float kind = uHitKinds[i];
            vec3 hDir = uHitDirs[i];
            float seed = uHitSeeds[i];
            float ang = acos(clamp(dot(hitSample, hDir), -1.0, 1.0));
            float fade = 1.0 - smoothstep(0.50, 1.0, age);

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

            // Jagged radial plasma-crack rays + secondary micro-arc lightning branches unique per impact
            float rayCount = 5.0 + floor(sA * 5.0);
            float jagTheta = theta + seed * 1.618 + sin(ang * (11.0 + sB * 7.0) + seed * 2.7) * 0.28 + (fineHash - 0.5) * 0.30;
            float crackRays = pow(clamp(1.0 - abs(sin(jagTheta * rayCount * 0.5)), 0.0001, 1.0), 7.5);
            vec3 arcPos = vShipPos * (1.15 + sB * 0.45) + hDir * 2.5 + vec3(seed * 0.37, -seed * 0.53, seed * 0.29);
            float microBranch = crackleArc(arcPos, uTime * (1.7 + sC * 0.9) + seed);
            float forkArc = pow(clamp(1.0 - abs(cos(jagTheta * (rayCount + 3.0) + ang * 8.5 - seed * 1.9)), 0.0001, 1.0), 9.0);
            float crystalCrack = clamp(crackRays * 1.05 + forkArc * 0.65 + microBranch * 0.55, 0.0, 1.45);

            // Seeded individual hex-cell ignition sparkle offsets & subtle crimson<->molten-gold<->magenta prism shift
            float hitCellHash = fract(fineHash * (3.7 + sA * 4.3) + sB * 1.7 + seed * 0.13);
            float cellSparkle = smoothstep(0.42, 0.96, hitCellHash) * (0.32 + 0.68 * fineBorder);
            vec3 hitPrism = sC < 0.5
              ? mix(vec3(1.0, 0.16, 0.16), vec3(1.0, 0.74, 0.16), sC * 2.0)
              : mix(vec3(1.0, 0.74, 0.16), vec3(1.0, 0.16, 0.66), (sC - 0.5) * 2.0);

            if (kind < 0.5) {
              // --- LASER (0.0): Surgical white-crimson pinpoint hex ignition + unique crystalline crack rays ---
              float radius = age * (0.52 + sB * 0.10);
              float ring = exp(-sq((ang - radius) * 18.0)) * (1.0 - age);
              float pinpoint = exp(-ang * 9.0) * (1.0 - smoothstep(0.0, 0.55, age));
              float crackZone = exp(-ang * 3.8) * smoothstep(radius + 0.16, 0.0, ang) * (1.0 - age);
              float cells = (0.35 + 1.2 * fineBorder + 0.55 * fineHairline + 0.48 * cellSparkle) * (pinpoint * 1.55 + ring * 1.4);
              float crackEnergy = crystalCrack * crackZone * (0.72 + fineBorder * 0.65);

              vec3 laserTint = mix(vec3(1.0, 0.24, 0.18), hitPrism, 0.58);
              vec3 laserCol = mix(laserTint, vec3(1.0, 0.94, 0.90), clamp(pinpoint + fineHairline * 0.70 + crackRays * 0.45, 0.0, 1.0));
              totalHdr += laserCol * (cells + crackEnergy * 1.35) * 2.4;
            } else if (kind < 1.5) {
              // --- MISSILE (1.0): Massive concussive shock-dome + seeded shattering fracture web ---
              float radius = age * 1.45;
              float ring1 = exp(-sq((ang - radius) * 6.5)) * fade;
              float ring2 = exp(-sq((ang - max(0.0, radius - 0.36)) * 9.5)) * fade * 0.65;
              float dome = smoothstep(radius + 0.14, max(0.0, radius - 0.42), ang) * exp(-ang * 1.35) * fade;
              float cells = 0.32 + 1.25 * fineBorder + 0.45 * macroBorder + 0.55 * cellSparkle;
              float shatter = crystalCrack * (dome * 0.85 + ring1 * 0.72);

              vec3 mCol = mix(moltenOrange, hotGold, clamp(ring1 * 0.7 + fineBorder * 0.5 + vBuckle * 0.5, 0.0, 1.0));
              mCol = mix(mCol, hotWhite, clamp(ring1 * fineBorder + dome * 0.48 + crackRays * 0.35, 0.0, 1.0));
              totalHdr += mCol * ((ring1 * 1.7 + ring2 * 0.98 + dome * 0.78) * cells + shatter * 0.95 + vBuckle * 0.45) * 2.1;
              totalHdr += hitPrism * forkArc * ring1 * 0.85;
            } else if (kind < 2.5) {
              // --- EMP (2.0): Jagged electric-violet / hyper-cyan lightning spiderweb with unique seeded branch angles ---
              float radius = age * 1.85;
              float zone = smoothstep(radius + 0.22, max(0.0, radius - 0.35), ang) * fade;
              float surgeFront = exp(-sq((ang - radius) * 8.0)) * fade;

              vec3 rel = hitSample - hDir;
              float spokeA = sin(ang * (18.0 + sA * 6.0) + theta * (4.0 + floor(sB * 4.0)) + rel.x * 19.0 - rel.y * 17.0 - uTime * 36.0 + seed * 2.3);
              float spokeB = cos(rel.y * 23.0 + rel.z * 21.0 - ang * 14.0 + theta * 5.0 + uTime * 31.0 - seed * 1.7);
              float branch = pow(clamp(1.0 - abs(spokeA * 0.55 + spokeB * 0.45), 0.0001, 1.0), 6.2);
              float spiderweb = clamp(branch * 1.15 + microBranch * 0.95 + crackRays * 0.55, 0.0, 1.5) * (zone + surgeFront);

              float glitch = fract(hitCellHash * 17.3 + floor(uTime * 26.0) * 0.37);
              float dropout = step(0.56, glitch) * zone;
              empAmbientAtten *= mix(1.0, 0.12, dropout);
              float shortedHex = step(0.75, glitch) * zone * (0.35 + fineBorder * 1.15);

              vec3 empViolet = vec3(0.70, 0.20, 1.0);
              vec3 hyperCyan = vec3(0.20, 0.96, 1.0);
              vec3 arcWhite = vec3(0.95, 0.88, 1.0);
              vec3 empCol = mix(empViolet, hyperCyan, clamp(microBranch + 0.45 * sin(uTime * 28.0 + hitCellHash * 6.28), 0.0, 1.0));
              empCol = mix(empCol, arcWhite, clamp(spiderweb * 0.65, 0.0, 1.0));

              totalHdr += empCol * (spiderweb * 1.9 + surgeFront * (0.4 + fineBorder * 1.1) + shortedHex * 1.2) * 1.8;
            } else {
              // --- TORPEDO (3.0): Intense plasma-magenta / crimson thermal splash + seeded chromatic fracture halo ---
              float radius = age * 1.08;
              float swirl = 0.5 + 0.5 * sin(ang * 12.0 + theta * (2.0 + floor(sA * 3.0)) - uTime * 17.0 + seed * 1.9 + (vShipPos.x + vShipPos.y) * 2.2 + vShipPos.z * 1.8);
              float splash = exp(-ang * 2.35) * fade * (0.55 + 0.45 * swirl);

              float ringR = exp(-sq((ang - (radius + 0.065)) * 10.5)) * fade;
              float ringG = exp(-sq((ang - radius) * 11.5)) * fade;
              float ringB = exp(-sq((ang - max(0.0, radius - 0.065)) * 10.5)) * fade;
              vec3 chromaRing = vec3(ringR * 1.38 + ringG * 0.65, ringG * 0.46 + ringB * 0.25, ringB * 1.35 + ringG * 0.72);

              vec3 plasmaMagenta = vec3(1.0, 0.14, 0.58);
              vec3 hotCrimson = vec3(1.0, 0.26, 0.16);
              vec3 torpWhite = vec3(1.0, 0.86, 0.96);
              vec3 splashCol = mix(plasmaMagenta, hotCrimson, swirl * 0.65);
              splashCol = mix(splashCol, torpWhite, clamp(splash * fineBorder * 1.15, 0.0, 1.0));

              float hexMod = 0.35 + fineBorder * 1.2 + macroBorder * 0.45 + 0.38 * cellSparkle;
              totalHdr += (splashCol * splash * hexMod * 2.25 + chromaRing * (0.55 + fineBorder * 1.35) * 2.45 + mix(hitPrism, torpWhite, 0.4) * crystalCrack * splash * 1.2);
            }
          }
        }

        totalHdr *= mix(1.0, empAmbientAtten, 0.55);

        // Full-shell honeycomb impact flash resonance across the scythe-shaped shell
        if (uFlash > 0.005) {
          float cascade = 0.55 + 0.45 * sin(vShipPos.z * 1.5 - uTime * 22.0 + length(vShipPos.xy) * 1.1);
          float flashTerm = uFlash * cascade * (0.20 + fineBorder * 1.05 + softRim * 0.85);
          totalHdr += mix(moltenOrange, hotWhite, clamp(fineBorder * 0.65 + uFlash * 0.5, 0.0, 1.0)) * flashTerm * 1.35;
        }

        float lum = max(totalHdr.r, max(totalHdr.g, totalHdr.b));
        if (lum < 0.003) discard;

        gl_FragColor = vec4(totalHdr, 1.0);
      }
    `,
  });
}

export function createRaider(envMap: THREE.Texture): RaiderRig {
  const assets = getSharedRaiderAssets();
  const group = new THREE.Group();
  group.name = 'VEX_Raider';

  const normalOrBump = assets.normalMap
    ? { normalMap: assets.normalMap, normalScale: new THREE.Vector2(0.88, 0.88) }
    : { bumpMap: assets.maps.bumpMap, bumpScale: 0.16 };

  const trimNormalOrBump = assets.normalMap
    ? { normalMap: assets.normalMap, normalScale: new THREE.Vector2(0.55, 0.55) }
    : { bumpMap: assets.maps.bumpMap, bumpScale: 0.10 };

  // --- Photorealistic Brushed Obsidian-Titanium PBR Materials ---
  const damageUniforms: RaiderBattleDamageUniforms = {
    uDamage: { value: 0.0 },
    uDamageSeed: { value: Math.random() * 100.0 },
    uTime: { value: 0.0 },
  };

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: assets.maps.map,
    ...normalOrBump,
    roughnessMap: assets.maps.roughnessMap,
    roughness: 0.72,
    metalnessMap: assets.maps.metalnessMap,
    metalness: 0.86,
    envMap,
    envMapIntensity: 1.05,
  });
  applyRaiderBattleDamageShader(armorMat, damageUniforms, 'raider-armor-battle-damage-v1');

  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x161b23,
    ...trimNormalOrBump,
    roughness: 0.48,
    metalness: 0.88,
    envMap,
    envMapIntensity: 0.92,
  });

  const turbineMetalMat = new THREE.MeshStandardMaterial({
    color: 0x2b303a,
    roughness: 0.34,
    metalness: 0.94,
    envMap,
    envMapIntensity: 1.2,
  });

  const innerThroatMat = new THREE.MeshStandardMaterial({
    color: 0x0b0e14,
    roughness: 0.58,
    metalness: 0.75,
    side: THREE.BackSide,
  });

  const intakeRecessMat = new THREE.MeshStandardMaterial({
    color: 0x050609,
    roughness: 0.92,
    metalness: 0.15,
  });

  // Weathered matte-satin crimson squadron war-paint (real painted military alloy, not glowing plastic)
  const crimsonAccentMat = new THREE.MeshStandardMaterial({
    color: 0xb81b25,
    map: assets.maps.map,
    ...trimNormalOrBump,
    roughnessMap: assets.maps.roughnessMap,
    roughness: 0.58,
    metalness: 0.34,
    emissive: new THREE.Color(0x36050a),
    emissiveIntensity: 0.28,
    envMap,
    envMapIntensity: 0.82,
  });

  // Sharp faceted smoked-crimson stealth cockpit canopy glass with specular clearcoat
  const smokedCanopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x180407,
    emissive: new THREE.Color(0x5a0812),
    emissiveIntensity: 0.55,
    roughness: 0.07,
    metalness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 0.95,
    envMap,
    envMapIntensity: 1.85,
  });

  const shieldMat = createRaiderShieldMaterial();

  const addShadowMesh = (mesh: THREE.Mesh): THREE.Mesh => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // --- Assemble Photorealistic Obsidian Ace Interceptor ---
  // 1. Angular brushed obsidian-titanium dagger fuselage
  addShadowMesh(new THREE.Mesh(assets.fuselageGeo, armorMat));

  // 2. Dorsal armored spine cowl + predator interceptor keel fin
  addShadowMesh(new THREE.Mesh(assets.spineGeo, darkTrimMat));
  addShadowMesh(new THREE.Mesh(assets.dorsalFinGeo, darkTrimMat));

  // 3. Sharp faceted smoked-crimson cockpit canopy + metallic frame mullions
  addShadowMesh(new THREE.Mesh(assets.cockpitGeo, smokedCanopyMat));
  addShadowMesh(new THREE.Mesh(assets.canopyFrameGeo, darkTrimMat));

  // 4 & 5. Twin swept curved scythe / bent-delta wings
  addShadowMesh(new THREE.Mesh(assets.wingRightGeo, armorMat));
  addShadowMesh(new THREE.Mesh(assets.wingLeftGeo, armorMat));

  // 6 & 7. Weathered crimson squadron edge stripes hugging the leading scythe edges
  addShadowMesh(new THREE.Mesh(assets.stripeRightGeo, crimsonAccentMat));
  addShadowMesh(new THREE.Mesh(assets.stripeLeftGeo, crimsonAccentMat));

  // 8-13. Recessed wing-root intake cowlings, dark ducts & angled metallic louver slats
  addShadowMesh(new THREE.Mesh(assets.intakeHousingRightGeo, darkTrimMat));
  addShadowMesh(new THREE.Mesh(assets.intakeHousingLeftGeo, darkTrimMat));
  addShadowMesh(new THREE.Mesh(assets.intakeRecessRightGeo, intakeRecessMat));
  addShadowMesh(new THREE.Mesh(assets.intakeRecessLeftGeo, intakeRecessMat));
  addShadowMesh(new THREE.Mesh(assets.intakeLouversRightGeo, turbineMetalMat));
  addShadowMesh(new THREE.Mesh(assets.intakeLouversLeftGeo, turbineMetalMat));

  // 14 & 15. Under-chin twin blaster cannon pod, twin protruding barrels + world muzzle anchor
  const blasterPod = new THREE.Mesh(assets.blasterPodGeo, darkTrimMat);
  blasterPod.position.set(0, -0.38, -3.85);
  addShadowMesh(blasterPod);
  addShadowMesh(new THREE.Mesh(assets.blasterBarrelsGeo, turbineMetalMat));

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, -0.38, -5.45);
  group.add(muzzleAnchor);

  // HDR crimson-orange anamorphic muzzle star flash at twin-blaster tips (cycles 3 optical variants)
  const muzzleFlashMat = new THREE.SpriteMaterial({
    map: assets.muzzleFlashTextures[0],
    color: new THREE.Color(3.1, 1.35, 0.95),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const muzzleFlashSprite = new THREE.Sprite(muzzleFlashMat);
  muzzleFlashSprite.position.copy(muzzleAnchor.position);
  muzzleFlashSprite.scale.set(0.01, 0.01, 1);
  muzzleFlashSprite.visible = false;
  muzzleFlashSprite.renderOrder = 7;
  group.add(muzzleFlashSprite);

  // 16+. Twin metallic engine turbine shrouds + per-engine plasma cones & cores for damaged sputtering
  interface RaiderEngineUnit {
    cone: THREE.Mesh;
    plasmaMat: THREE.ShaderMaterial;
    coreOuterMat: THREE.MeshBasicMaterial;
    coreInnerMat: THREE.MeshBasicMaterial;
    sputterPhase: number;
  }

  const engines: RaiderEngineUnit[] = [];
  const baseSputterSeed = Math.random() * 100.0;
  for (let idx = 0; idx < 2; idx++) {
    const side = idx === 0 ? -1 : 1;
    const ex = side * 1.12;
    const ey = 0.08;

    const shroud = new THREE.Mesh(assets.engineShroudGeo, turbineMetalMat);
    shroud.position.set(ex, ey, 4.18);
    addShadowMesh(shroud);

    const innerLiner = new THREE.Mesh(assets.engineInnerLinerGeo, innerThroatMat);
    innerLiner.position.set(ex, ey, 4.20);
    group.add(innerLiner);

    const lipRing = new THREE.Mesh(assets.engineLipRingGeo, darkTrimMat);
    lipRing.position.set(ex, ey, 4.92);
    addShadowMesh(lipRing);

    const coreOuterMat = new THREE.MeshBasicMaterial({ color: 0xff5a1a });
    const coreOuter = new THREE.Mesh(assets.engineCoreOuterGeo, coreOuterMat);
    coreOuter.position.set(ex, ey, 4.52);
    group.add(coreOuter);

    const coreInnerMat = new THREE.MeshBasicMaterial({ color: 0xffe49c });
    const coreInner = new THREE.Mesh(assets.engineCoreInnerGeo, coreInnerMat);
    coreInner.position.set(ex, ey, 4.55);
    group.add(coreInner);

    const plasmaMat = createRaiderPlasmaMaterial();
    const cone = new THREE.Mesh(assets.plasmaConeGeo, plasmaMat);
    cone.position.set(ex, ey, 4.62);
    cone.scale.set(1.0, 1.0, 4.2);
    group.add(cone);

    engines.push({
      cone,
      plasmaMat,
      coreOuterMat,
      coreInnerMat,
      sputterPhase: baseSputterSeed + idx * 4.7,
    });
  }

  // Ship-shaped scythe-winged conformal energy shield (hidden unless struck!)
  const shieldMesh = new THREE.Mesh(assets.shieldGeo, shieldMat);
  shieldMesh.scale.set(1, 1, 1);
  shieldMesh.position.set(0, 0, 0);
  shieldMesh.visible = false;
  shieldMesh.renderOrder = 6;
  group.add(shieldMesh);

  let smoothedThrottle = 0.7;
  let muzzleFlashTimer = 0.0;
  let muzzleFlashScale = 1.85;
  let muzzleFlashAspect = 1.45;
  let lastMuzzleTexIdx = -1;
  const MUZZLE_FLASH_DURATION = 0.11;

  // 4-slot simultaneous multi-impact ring buffer state
  const SHIELD_HIT_SLOTS = 4;
  const hitDurations = [0.42, 0.42, 0.42, 0.42];
  let hitCursor = 0;
  let lastFlashVal = 0.0;
  const invQuat = new THREE.Quaternion();
  const tmpHitDir = new THREE.Vector3();

  const resolveHitKind = (kind: ShieldHitKind): { code: number; duration: number } => {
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
  };

  const triggerShieldHit = (worldImpactDir?: THREE.Vector3, kind: ShieldHitKind = 'laser'): void => {
    if (worldImpactDir && worldImpactDir.lengthSq() > 1e-6) {
      invQuat.copy(group.quaternion).invert();
      tmpHitDir.copy(worldImpactDir).normalize().applyQuaternion(invQuat).normalize();
    } else {
      const ang = (Math.random() - 0.5) * 1.9;
      tmpHitDir.set(Math.sin(ang), (Math.random() - 0.45) * 0.5, -Math.cos(ang)).normalize();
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
    shieldMesh.visible = true;
  };

  const triggerMuzzleFlash = (): void => {
    const texCount = assets.muzzleFlashTextures.length;
    let texIdx = Math.floor(Math.random() * texCount);
    if (texIdx === lastMuzzleTexIdx) {
      texIdx = (texIdx + 1 + Math.floor(Math.random() * (texCount - 1))) % texCount;
    }
    lastMuzzleTexIdx = texIdx;

    // Randomize scale, aspect, roll & HDR crimson <-> amber warmth on every burst
    muzzleFlashScale = 1.40 + Math.random() * 0.72;
    muzzleFlashAspect = texIdx === 0 ? 1.46 + Math.random() * 0.28 : 1.06 + Math.random() * 0.34;
    const rollRange = texIdx === 0 ? 0.36 : 1.30;
    const warmth = Math.random(); // 0 = seared crimson, 1 = molten amber-orange

    muzzleFlashTimer = MUZZLE_FLASH_DURATION;
    muzzleFlashSprite.visible = true;
    muzzleFlashMat.map = assets.muzzleFlashTextures[texIdx];
    muzzleFlashMat.color.setRGB(
      THREE.MathUtils.lerp(3.45, 3.30, warmth),
      THREE.MathUtils.lerp(0.95, 1.88, warmth),
      THREE.MathUtils.lerp(0.68, 0.84, warmth),
    );
    muzzleFlashMat.rotation = (Math.random() - 0.5) * rollRange;
    muzzleFlashMat.opacity = 1.0;
    muzzleFlashSprite.scale.set(muzzleFlashScale * muzzleFlashAspect, muzzleFlashScale, 1);
  };

  const getMuzzleWorldPosition = (): THREE.Vector3 => {
    group.updateWorldMatrix(true, false);
    const out = new THREE.Vector3();
    muzzleAnchor.getWorldPosition(out);
    return out;
  };

  const update = (
    dt: number,
    throttle: number,
    shieldFlash: number,
    time: number,
    shieldRatio = 1,
    hullRatio = 1,
  ): void => {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const clampedHull = THREE.MathUtils.clamp(hullRatio, 0, 1);

    // 0. Real-time procedural battle-damage scorch, molten gashes & micro-sparks on armorMat
    const targetDamage = 1.0 - clampedHull;
    damageUniforms.uDamage.value += (targetDamage - damageUniforms.uDamage.value) * (1 - Math.exp(-12.0 * safeDt));
    damageUniforms.uTime.value = time;

    const targetThrottle = THREE.MathUtils.clamp(throttle, 0, 1.6);
    smoothedThrottle += (targetThrottle - smoothedThrottle) * Math.min(1, safeDt * 12.0);

    // Animate fiery crimson-amber Mach shock-diamond thruster plumes + sputtering when hull < 55%
    const dmgSeverity = clampedHull < 0.55 ? THREE.MathUtils.clamp((0.55 - clampedHull) / 0.45, 0, 1) : 0;
    const baseFlutter = 0.93 + 0.07 * Math.sin(time * 29.0);
    const baseConeLength = (1.6 + smoothedThrottle * 3.8) * baseFlutter;
    const baseConeRadius = 0.80 + smoothedThrottle * 0.24;
    const baseCoreWarmth = THREE.MathUtils.clamp(0.55 + smoothedThrottle * 0.45, 0.4, 1.0);

    for (let i = 0; i < engines.length; i++) {
      const eng = engines[i];
      let sputterMul = 1.0;
      if (dmgSeverity > 0) {
        const phase = eng.sputterPhase;
        // Erratic power dips using high-frequency beat pattern gated by irregular cough bursts
        const wave = Math.sin(time * 37.0 + phase) * Math.cos(time * 61.0 + phase * 1.3);
        const burstGate = Math.sin(time * 9.5 + phase * 0.8) + 0.45 * Math.cos(time * 15.2 - phase);
        if (burstGate > -0.15 && wave < 0.08) {
          const dipDepth = THREE.MathUtils.clamp((0.08 - wave) / 1.08, 0, 1);
          sputterMul = THREE.MathUtils.clamp(1.0 - dipDepth * (0.48 + dmgSeverity * 0.42), 0.14, 1.0);
        } else if (wave > 0.72) {
          // Occasional brief fuel-rich flare surge between coughs
          sputterMul = 1.0 + dmgSeverity * 0.22;
        }
      }

      eng.plasmaMat.uniforms.uThrottle.value = smoothedThrottle * sputterMul;
      eng.plasmaMat.uniforms.uTime.value = time;
      eng.cone.scale.set(
        baseConeRadius * (0.76 + 0.24 * sputterMul),
        baseConeRadius * (0.76 + 0.24 * sputterMul),
        baseConeLength * sputterMul,
      );

      // Responsive incandescent crimson-amber engine core warmth dipping visibly during sputter
      const coreMul = 0.28 + 0.72 * Math.min(1.15, sputterMul);
      const cw = baseCoreWarmth * coreMul;
      eng.coreOuterMat.color.setRGB(
        Math.min(1.0, 0.35 + 0.65 * coreMul),
        (0.30 + cw * 0.26) * coreMul,
        (0.06 + cw * 0.12) * coreMul,
      );
      eng.coreInnerMat.color.setRGB(
        Math.min(1.0, 0.40 + 0.60 * coreMul),
        (0.78 + cw * 0.18) * coreMul,
        (0.48 + cw * 0.30) * coreMul,
      );
    }

    // Subtle crimson interior cockpit HUD pulse on smoked canopy
    smokedCanopyMat.emissiveIntensity = 0.48 + 0.12 * Math.sin(time * 3.4);

    // Twin-blaster HDR anamorphic muzzle flash decay (0.11s crisp punch)
    if (muzzleFlashTimer > 0) {
      muzzleFlashTimer = Math.max(0, muzzleFlashTimer - safeDt);
      const t = muzzleFlashTimer / MUZZLE_FLASH_DURATION;
      if (t > 0.002) {
        muzzleFlashSprite.visible = true;
        const s = (0.36 + t * 0.64) * muzzleFlashScale;
        muzzleFlashSprite.scale.set(s * muzzleFlashAspect, s, 1);
        muzzleFlashMat.opacity = Math.min(1, t * 1.38);
      } else {
        muzzleFlashSprite.visible = false;
        muzzleFlashMat.opacity = 0;
      }
    }

    // Ship-shaped scythe-winged conformal shield: hidden unless under attack
    const healthRatio = THREE.MathUtils.clamp(shieldRatio, 0, 1);
    const flash = THREE.MathUtils.clamp(shieldFlash, 0, 1);

    const ages = shieldMat.uniforms.uHitAges.value as number[];
    let hasFreshHit = false;
    for (let i = 0; i < SHIELD_HIT_SLOTS; i++) {
      if (ages[i] > 0.0 && ages[i] < 0.08) hasFreshHit = true;
    }
    if (flash > lastFlashVal + 0.22 && !hasFreshHit) {
      triggerShieldHit(undefined, 'laser');
    }
    lastFlashVal = flash;

    let hasActiveHit = false;
    for (let i = 0; i < SHIELD_HIT_SLOTS; i++) {
      if (ages[i] > 0.0 && ages[i] < 1.0) {
        ages[i] = Math.min(1.0, ages[i] + safeDt / hitDurations[i]);
        if (ages[i] < 1.0) hasActiveHit = true;
      }
    }

    const shieldVisible = flash > 0.008 || hasActiveHit;
    shieldMesh.visible = shieldVisible;
    if (shieldVisible) {
      shieldMat.uniforms.uFlash.value = flash;
      shieldMat.uniforms.uTime.value = time;
      shieldMat.uniforms.uHealth.value = healthRatio;
    }
  };

  return {
    group,
    update,
    getMuzzleWorldPosition,
    triggerShieldHit,
    triggerMuzzleFlash,
  };
}
