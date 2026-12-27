import * as THREE from 'three';
import { createHullPBRMaps } from './textures';

export interface RaiderRig {
  group: THREE.Group;
  update(dt: number, throttle: number, shieldFlash: number, time: number): void;
  getMuzzleWorldPosition(): THREE.Vector3;
}

interface SharedRaiderAssets {
  maps: ReturnType<typeof createHullPBRMaps>;
  normalMap: THREE.Texture | null;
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

  const shieldGeo = new THREE.IcosahedronGeometry(5.6, 2);

  cachedAssets = {
    maps,
    normalMap,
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

/** Creates a translucent crimson Fresnel impact-shield material that pulses when struck. */
function createImpactShieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uFlash: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFlash;
      uniform float uTime;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float fresnel = pow(1.0 - ndotv, 2.4);

        float ripple = 0.78 + 0.22 * sin(vLocalPos.z * 2.2 - uTime * 18.0 + vLocalPos.y * 1.4);

        vec3 rimColor = mix(vec3(0.95, 0.08, 0.16), vec3(1.0, 0.55, 0.35), fresnel * 0.65);
        float alpha = clamp((0.14 + fresnel * 0.95) * ripple * uFlash, 0.0, 1.0);
        gl_FragColor = vec4(rimColor * alpha * 1.45, alpha);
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

  const engineCoreOuterMat = new THREE.MeshBasicMaterial({
    color: 0xff5a1a,
  });

  const engineCoreInnerMat = new THREE.MeshBasicMaterial({
    color: 0xffe49c,
  });

  const plasmaMat = createRaiderPlasmaMaterial();
  const shieldMat = createImpactShieldMaterial();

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

  // 16+. Twin metallic engine turbine shrouds + recessed fiery crimson-amber Mach plasma cones
  const plasmaCones: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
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

    const coreOuter = new THREE.Mesh(assets.engineCoreOuterGeo, engineCoreOuterMat);
    coreOuter.position.set(ex, ey, 4.52);
    group.add(coreOuter);

    const coreInner = new THREE.Mesh(assets.engineCoreInnerGeo, engineCoreInnerMat);
    coreInner.position.set(ex, ey, 4.55);
    group.add(coreInner);

    const cone = new THREE.Mesh(assets.plasmaConeGeo, plasmaMat);
    cone.position.set(ex, ey, 4.62);
    cone.scale.set(1.0, 1.0, 4.2);
    group.add(cone);
    plasmaCones.push(cone);
  }

  // Translucent crimson Fresnel impact-shield ellipsoid (hidden when shieldFlash <= 0)
  const shieldMesh = new THREE.Mesh(assets.shieldGeo, shieldMat);
  shieldMesh.scale.set(1.12, 0.44, 1.08);
  shieldMesh.position.set(0, -0.1, -0.2);
  shieldMesh.visible = false;
  group.add(shieldMesh);

  let smoothedThrottle = 0.7;

  const getMuzzleWorldPosition = (): THREE.Vector3 => {
    group.updateWorldMatrix(true, false);
    const out = new THREE.Vector3();
    muzzleAnchor.getWorldPosition(out);
    return out;
  };

  const update = (dt: number, throttle: number, shieldFlash: number, time: number): void => {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const targetThrottle = THREE.MathUtils.clamp(throttle, 0, 1.6);
    smoothedThrottle += (targetThrottle - smoothedThrottle) * Math.min(1, safeDt * 12.0);

    // Animate fiery crimson-amber Mach shock-diamond thruster plumes
    plasmaMat.uniforms.uThrottle.value = smoothedThrottle;
    plasmaMat.uniforms.uTime.value = time;

    const flutter = 0.93 + 0.07 * Math.sin(time * 29.0);
    const coneLength = (1.6 + smoothedThrottle * 3.8) * flutter;
    const coneRadius = 0.80 + smoothedThrottle * 0.24;
    for (let i = 0; i < plasmaCones.length; i++) {
      plasmaCones[i].scale.set(coneRadius, coneRadius, coneLength);
    }

    // Responsive incandescent crimson-amber engine core warmth
    const coreWarmth = THREE.MathUtils.clamp(0.55 + smoothedThrottle * 0.45, 0.4, 1.0);
    engineCoreOuterMat.color.setRGB(1.0, 0.30 + coreWarmth * 0.26, 0.06 + coreWarmth * 0.12);
    engineCoreInnerMat.color.setRGB(1.0, 0.78 + coreWarmth * 0.18, 0.48 + coreWarmth * 0.30);

    // Subtle crimson interior cockpit HUD pulse on smoked canopy
    smokedCanopyMat.emissiveIntensity = 0.48 + 0.12 * Math.sin(time * 3.4);

    // Translucent crimson impact-shield flash
    const flash = THREE.MathUtils.clamp(shieldFlash, 0, 1);
    if (flash > 0.01) {
      shieldMesh.visible = true;
      shieldMat.uniforms.uFlash.value = flash;
      shieldMat.uniforms.uTime.value = time;
    } else {
      shieldMesh.visible = false;
    }
  };

  return {
    group,
    update,
    getMuzzleWorldPosition,
  };
}
