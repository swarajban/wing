import * as THREE from 'three';
import { createHullPBRMaps } from './textures';

export interface RaiderRig {
  group: THREE.Group;
  update(dt: number, throttle: number, shieldFlash: number, time: number): void;
  getMuzzleWorldPosition(): THREE.Vector3;
}

interface SharedRaiderAssets {
  maps: ReturnType<typeof createHullPBRMaps>;
  fuselageGeo: THREE.BufferGeometry;
  spineGeo: THREE.BufferGeometry;
  cockpitGeo: THREE.BufferGeometry;
  wingRightGeo: THREE.BufferGeometry;
  wingLeftGeo: THREE.BufferGeometry;
  stripeRightGeo: THREE.BufferGeometry;
  stripeLeftGeo: THREE.BufferGeometry;
  blasterPodGeo: THREE.BufferGeometry;
  engineCowlGeo: THREE.BufferGeometry;
  engineCoreGeo: THREE.BufferGeometry;
  plasmaConeGeo: THREE.BufferGeometry;
  shieldGeo: THREE.BufferGeometry;
}

let cachedAssets: SharedRaiderAssets | null = null;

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
    ring(-5.45, 0.05, 0.0, -0.06, 0.08, 0.05, 0.05),   // Razor needle nose
    ring(-3.4, 0.34, 0.02, -0.34, 0.68, 0.36, 0.34),   // Forward dagger spear
    ring(-1.1, 0.88, 0.08, -0.58, 1.32, 0.74, 0.68),   // Cockpit shoulders
    ring(1.6, 0.96, 0.12, -0.64, 1.98, 1.24, 1.08),    // Broad mid-fuselage / wing root
    ring(4.15, 0.76, 0.06, -0.56, 2.05, 1.48, 1.35),   // Twin-engine stern block
  ];

  return createLoftedGeometry(sections, false, 0.24);
}

/** Builds a swept curved scythe / bent-delta wing with menacing anhedral outer blade. */
function buildScytheWingGeometry(mirrorX: boolean): THREE.BufferGeometry {
  // Cross-section ring in YZ plane ordered: top ridge -> leading edge (-Z) -> bottom ridge -> trailing edge (+Z)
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

  // Root at fuselage flank -> angled shoulder -> sweeping forward bent-delta scythe tip (x = 5.55)
  const sections = [
    airfoil(1.25, 0.12, -0.65, 3.65, 0.34, 0.26),  // Armored wing root
    airfoil(2.65, 0.28, -0.15, 2.95, 0.24, 0.18),  // Raised raptor inner shoulder
    airfoil(3.95, -0.12, -1.65, 1.45, 0.16, 0.12), // Bent-delta elbow diving slightly downward
    airfoil(5.05, -0.78, -3.55, -0.55, 0.1, 0.08), // Forward-curving razor scythe blade
    airfoil(5.55, -1.12, -4.45, -3.15, 0.04, 0.03),// Needle scythe tip
  ];

  return createLoftedGeometry(sections, mirrorX, 0.22);
}

/** Builds high-contrast crimson leading-edge war-paint trim hugging the scythe wing edge. */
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

  return createLoftedGeometry(sections, mirrorX, 0.3);
}

/** Lazily initializes and caches shared geometries & PBR texture maps across all raiders. */
function getSharedRaiderAssets(): SharedRaiderAssets {
  if (cachedAssets) {
    return cachedAssets;
  }

  const maps = createHullPBRMaps({
    baseHex: '#252a33',
    darkHex: '#12151b',
    accentHex: '#b91c1c',
    grime: 0.7,
  });
  maps.map.wrapS = THREE.RepeatWrapping;
  maps.map.wrapT = THREE.RepeatWrapping;
  maps.bumpMap.wrapS = THREE.RepeatWrapping;
  maps.bumpMap.wrapT = THREE.RepeatWrapping;
  maps.roughnessMap.wrapS = THREE.RepeatWrapping;
  maps.roughnessMap.wrapT = THREE.RepeatWrapping;
  maps.metalnessMap.wrapS = THREE.RepeatWrapping;
  maps.metalnessMap.wrapT = THREE.RepeatWrapping;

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

  // Ominous angular glowing crimson-red cockpit slit visor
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

  const wingRightGeo = buildScytheWingGeometry(false);
  const wingLeftGeo = buildScytheWingGeometry(true);
  const stripeRightGeo = buildCrimsonStripeGeometry(false);
  const stripeLeftGeo = buildCrimsonStripeGeometry(true);

  const blasterPodGeo = new THREE.BoxGeometry(0.58, 0.28, 2.35);

  const engineCowlGeo = new THREE.CylinderGeometry(0.74, 0.6, 1.35, 10, 1, false);
  engineCowlGeo.rotateX(-Math.PI * 0.5);

  const engineCoreGeo = new THREE.CircleGeometry(0.52, 12);

  // Additive fiery exhaust cone: wide hot base (uv.y=1) at z=0 nozzle, tapering to sharp tip (uv.y=0) at z=+1
  const plasmaConeGeo = new THREE.CylinderGeometry(0.52, 0.03, 1.0, 10, 1, true);
  plasmaConeGeo.translate(0, -0.5, 0);
  plasmaConeGeo.rotateX(-Math.PI * 0.5);

  const shieldGeo = new THREE.IcosahedronGeometry(5.6, 2);

  cachedAssets = {
    maps,
    fuselageGeo,
    spineGeo,
    cockpitGeo,
    wingRightGeo,
    wingLeftGeo,
    stripeRightGeo,
    stripeLeftGeo,
    blasterPodGeo,
    engineCowlGeo,
    engineCoreGeo,
    plasmaConeGeo,
    shieldGeo,
  };
  return cachedAssets;
}

/** Creates an animated additive fiery crimson-orange plasma cone shader material. */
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
        // vUv.y = 1 at base nozzle, 0 at sharp exhaust tip
        float axial = smoothstep(0.0, 0.94, vUv.y);
        float core = pow(axial, 2.3);
        float edge = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.9);
        float flutter = 0.88 + 0.12 * sin(uTime * 34.0 + vUv.y * 15.0);

        vec3 crimson = vec3(1.0, 0.12, 0.05);
        vec3 fieryOrange = vec3(1.0, 0.54, 0.12);
        vec3 hotYellow = vec3(1.0, 0.92, 0.65);

        vec3 col = mix(crimson, fieryOrange, axial);
        col = mix(col, hotYellow, core * 0.85);

        float alpha = axial * edge * flutter * (0.45 + 0.55 * uThrottle);
        gl_FragColor = vec4(col * alpha * 1.55, alpha);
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

        // Subtle energy ripple bands across the shield shell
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

  // --- Materials (lean, reusing cached PBR maps) ---
  const armorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: assets.maps.map,
    bumpMap: assets.maps.bumpMap,
    bumpScale: 0.14,
    roughnessMap: assets.maps.roughnessMap,
    roughness: 0.78,
    metalnessMap: assets.maps.metalnessMap,
    metalness: 0.82,
    envMap,
    envMapIntensity: 0.95,
  });

  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x161a22,
    roughness: 0.55,
    metalness: 0.85,
    envMap,
    envMapIntensity: 0.8,
  });

  const crimsonAccentMat = new THREE.MeshStandardMaterial({
    color: 0xdc1f2c,
    emissive: new THREE.Color(0x6e0810),
    emissiveIntensity: 0.65,
    roughness: 0.38,
    metalness: 0.45,
    envMap,
    envMapIntensity: 0.9,
  });

  const cockpitSlitMat = new THREE.MeshBasicMaterial({
    color: 0xff2233,
  });

  const engineCoreMat = new THREE.MeshBasicMaterial({
    color: 0xff7b28,
  });

  const plasmaMat = createRaiderPlasmaMaterial();
  const shieldMat = createImpactShieldMaterial();

  // --- Assemble ~15 meshes total for crisp 60fps dogfighting on mobile ---
  // 1. Angular dagger fuselage
  const fuselage = new THREE.Mesh(assets.fuselageGeo, armorMat);
  group.add(fuselage);

  // 2. Dorsal armored spine cowl
  const spine = new THREE.Mesh(assets.spineGeo, darkTrimMat);
  group.add(spine);

  // 3. Ominous glowing crimson-red cockpit slit
  const cockpit = new THREE.Mesh(assets.cockpitGeo, cockpitSlitMat);
  group.add(cockpit);

  // 4 & 5. Twin swept curved scythe / bent-delta wings
  const wingRight = new THREE.Mesh(assets.wingRightGeo, armorMat);
  const wingLeft = new THREE.Mesh(assets.wingLeftGeo, armorMat);
  group.add(wingRight, wingLeft);

  // 6 & 7. Crimson edge war-paint stripes along leading wing scythes
  const stripeRight = new THREE.Mesh(assets.stripeRightGeo, crimsonAccentMat);
  const stripeLeft = new THREE.Mesh(assets.stripeLeftGeo, crimsonAccentMat);
  group.add(stripeRight, stripeLeft);

  // 8. Under-chin twin blaster cannon pod + world muzzle anchor
  const blasterPod = new THREE.Mesh(assets.blasterPodGeo, darkTrimMat);
  blasterPod.position.set(0, -0.38, -3.95);
  group.add(blasterPod);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, -0.38, -5.45);
  group.add(muzzleAnchor);

  // 9-14. Twin blazing fiery crimson-orange rear ion thrusters & additive plasma cones
  const plasmaCones: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const ex = side * 1.12;
    const ey = 0.08;

    const cowl = new THREE.Mesh(assets.engineCowlGeo, darkTrimMat);
    cowl.position.set(ex, ey, 4.15);
    group.add(cowl);

    const core = new THREE.Mesh(assets.engineCoreGeo, engineCoreMat);
    core.position.set(ex, ey, 4.84);
    group.add(core);

    const cone = new THREE.Mesh(assets.plasmaConeGeo, plasmaMat);
    cone.position.set(ex, ey, 4.82);
    cone.scale.set(1.0, 1.0, 4.2);
    group.add(cone);
    plasmaCones.push(cone);
  }

  // 15. Translucent crimson impact-shield ellipsoid (hidden when shieldFlash <= 0)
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

    // Animate fiery crimson-orange thruster plumes
    plasmaMat.uniforms.uThrottle.value = smoothedThrottle;
    plasmaMat.uniforms.uTime.value = time;

    const flutter = 0.92 + 0.08 * Math.sin(time * 29.0);
    const coneLength = (1.6 + smoothedThrottle * 3.8) * flutter;
    const coneRadius = 0.78 + smoothedThrottle * 0.28;
    for (let i = 0; i < plasmaCones.length; i++) {
      plasmaCones[i].scale.set(coneRadius, coneRadius, coneLength);
    }

    // Subtle sinister pulse on cockpit visor and engine core brightness
    const coreWarmth = THREE.MathUtils.clamp(0.55 + smoothedThrottle * 0.45, 0.4, 1.0);
    engineCoreMat.color.setRGB(1.0, 0.38 + coreWarmth * 0.34, 0.08 + coreWarmth * 0.18);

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
