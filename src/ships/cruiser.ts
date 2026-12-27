import * as THREE from 'three';
import { createCruiserHullMaps } from './textures';

export interface StarCruiserRig {
  group: THREE.Group;
  position: THREE.Vector3;
  boundingRadius: number;
  getTurretPositions(): THREE.Vector3[];
  update(dt: number, hullRatio: number, time: number): void;
}

interface TaperedWedgeSpec {
  zFront: number;
  zBack: number;
  frontTopHalfW: number;
  frontBotHalfW: number;
  backTopHalfW: number;
  backBotHalfW: number;
  frontTopY: number;
  frontBotY: number;
  backTopY: number;
  backBotY: number;
  uvScale?: number;
}

/** Safely reads an optional normalMap property from procedural texture bundles. */
function extractNormalMap(maps: object): THREE.Texture | null {
  const candidate = (maps as { normalMap?: THREE.Texture | null }).normalMap;
  return candidate ?? null;
}

/**
 * Builds an 8-vertex beveled dreadnought wedge block with verified outward normals
 * and world-scaled planar UVs so hull armor plates and window strips tile crisply.
 */
function createTaperedWedgeGeometry(spec: TaperedWedgeSpec): THREE.BufferGeometry {
  const uvScale = spec.uvScale ?? 1 / 44;

  const ftl = new THREE.Vector3(-spec.frontTopHalfW, spec.frontTopY, spec.zFront);
  const ftr = new THREE.Vector3(spec.frontTopHalfW, spec.frontTopY, spec.zFront);
  const fbl = new THREE.Vector3(-spec.frontBotHalfW, spec.frontBotY, spec.zFront);
  const fbr = new THREE.Vector3(spec.frontBotHalfW, spec.frontBotY, spec.zFront);

  const btl = new THREE.Vector3(-spec.backTopHalfW, spec.backTopY, spec.zBack);
  const btr = new THREE.Vector3(spec.backTopHalfW, spec.backTopY, spec.zBack);
  const bbl = new THREE.Vector3(-spec.backBotHalfW, spec.backBotY, spec.zBack);
  const bbr = new THREE.Vector3(spec.backBotHalfW, spec.backBotY, spec.zBack);

  const positions: number[] = [];
  const uvs: number[] = [];

  const pushQuad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    proj: 'xy' | 'zy' | 'xz'
  ) => {
    const verts = [a, b, c, a, c, d];
    for (let i = 0; i < verts.length; i++) {
      const p = verts[i];
      positions.push(p.x, p.y, p.z);
      if (proj === 'zy') {
        uvs.push(p.z * uvScale, p.y * uvScale);
      } else if (proj === 'xz') {
        uvs.push(p.x * uvScale, p.z * uvScale);
      } else {
        uvs.push(p.x * uvScale, p.y * uvScale);
      }
    }
  };

  // Starboard (+X), Port (-X), Top (+Y), Bottom (-Y), Prow (-Z), Stern (+Z)
  pushQuad(fbr, ftr, btr, bbr, 'zy');
  pushQuad(bbl, btl, ftl, fbl, 'zy');
  pushQuad(ftl, btl, btr, ftr, 'xz');
  pushQuad(fbl, fbr, bbr, bbl, 'xz');
  pushQuad(fbl, ftl, ftr, fbr, 'xy');
  pushQuad(bbr, btr, btl, bbl, 'xy');

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/** Creates a crisp radial glow sprite texture for navigation strobes, focused engines, and damage vents. */
function createGlowSpriteTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0.0, inner);
    grad.addColorStop(0.24, mid);
    grad.addColorStop(0.62, outer);
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates a tight, razor-sharp electric-cyan directional ion plume shader without over-blooming. */
function createIonPlumeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uIntensity: { value: 1.0 },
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
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // vUv.y = 1 at recessed nozzle throat, 0 at slender exhaust tip
        float axial = pow(smoothstep(0.0, 0.96, vUv.y), 1.35);
        float machRing = 0.88 + 0.12 * pow(0.5 + 0.5 * cos(vUv.y * 18.0 - uTime * 14.0), 2.0);
        float coreBoost = pow(axial, 3.0);
        float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.45);
        float flicker = 0.94 + 0.06 * sin(uTime * 17.0 + vUv.y * 10.0);

        vec3 outerBlue = vec3(0.10, 0.52, 0.92);
        vec3 tightCore = vec3(0.76, 0.94, 1.0);
        vec3 col = mix(outerBlue, tightCore, coreBoost * 0.82);

        float alpha = clamp(axial * edgeFade * machRing * flicker * uIntensity * 0.62, 0.0, 0.72);
        gl_FragColor = vec4(col * alpha * 1.15, alpha);
      }
    `,
  });
}

export function createStarCruiser(envMap: THREE.Texture): StarCruiserRig {
  const group = new THREE.Group();
  group.name = 'UNS_VALIANT';
  group.position.set(0, -35, -460);
  group.rotation.set(0, 0.28, -0.04);

  // --- Textures & Materials (ILM practical weathered battleship slate/warm-grey plating) ---
  const hullMaps = createCruiserHullMaps();
  hullMaps.map.wrapS = THREE.RepeatWrapping;
  hullMaps.map.wrapT = THREE.RepeatWrapping;
  hullMaps.bumpMap.wrapS = THREE.RepeatWrapping;
  hullMaps.bumpMap.wrapT = THREE.RepeatWrapping;
  hullMaps.emissiveMap.wrapS = THREE.RepeatWrapping;
  hullMaps.emissiveMap.wrapT = THREE.RepeatWrapping;

  const normalMap = extractNormalMap(hullMaps);
  if (normalMap) {
    normalMap.wrapS = THREE.RepeatWrapping;
    normalMap.wrapT = THREE.RepeatWrapping;
  }

  const normalOrBump = normalMap
    ? { normalMap, normalScale: new THREE.Vector2(0.92, 0.92) }
    : { bumpMap: hullMaps.bumpMap, bumpScale: 0.52 };

  const darkNormalOrBump = normalMap
    ? { normalMap, normalScale: new THREE.Vector2(0.7, 0.7) }
    : { bumpMap: hullMaps.bumpMap, bumpScale: 0.38 };

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0xd0d4d8,
    map: hullMaps.map,
    ...normalOrBump,
    emissive: new THREE.Color(0xfff5e4),
    emissiveMap: hullMaps.emissiveMap,
    emissiveIntensity: 0.74,
    roughness: 0.58,
    metalness: 0.48,
    envMap,
    envMapIntensity: 0.85,
  });

  const midHullMat = new THREE.MeshStandardMaterial({
    color: 0x8a929b,
    map: hullMaps.map,
    ...normalOrBump,
    roughness: 0.62,
    metalness: 0.56,
    envMap,
    envMapIntensity: 0.82,
  });

  const darkArmorMat = new THREE.MeshStandardMaterial({
    color: 0x22272f,
    ...darkNormalOrBump,
    roughness: 0.66,
    metalness: 0.72,
    envMap,
    envMapIntensity: 0.72,
  });

  const cowlMetalMat = new THREE.MeshStandardMaterial({
    color: 0x171b22,
    roughness: 0.46,
    metalness: 0.84,
    envMap,
    envMapIntensity: 0.85,
  });

  const lightTrimMat = new THREE.MeshStandardMaterial({
    color: 0xb6bec6,
    ...darkNormalOrBump,
    roughness: 0.5,
    metalness: 0.54,
    envMap,
    envMapIntensity: 0.92,
  });

  const navalStripeMat = new THREE.MeshStandardMaterial({
    color: 0x384b5e,
    roughness: 0.54,
    metalness: 0.44,
    envMap,
    envMapIntensity: 0.78,
  });

  // Restrained, scale-accurate illuminated bridge & bay slits (never over-bloomed)
  const bridgeSlitMat = new THREE.MeshBasicMaterial({
    color: 0x9ce2f2,
  });

  const trenchSlitMat = new THREE.MeshBasicMaterial({
    color: 0xdccaa8,
  });

  const hangarAmberMat = new THREE.MeshBasicMaterial({
    color: 0xd99b4e,
  });

  const hangarFieldMat = new THREE.MeshBasicMaterial({
    color: 0x3ea8d8,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Focused two-zone ion drive materials (deep electric cyan outer + tight pale focal core)
  const engineOuterCoreMat = new THREE.MeshBasicMaterial({
    color: 0x4fc0f5,
  });
  const engineInnerCoreMat = new THREE.MeshBasicMaterial({
    color: 0xcff5ff,
  });

  const plumeMat = createIonPlumeMaterial();

  const addOpaque = (mesh: THREE.Mesh, parent: THREE.Object3D = group): THREE.Mesh => {
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // --- 1. Sleeker Multi-Tiered Armored Dreadnought Hull (~330 units long, z = -168 .. +162) ---
  // Main lower-mid armored hull wedge
  const mainHullGeo = createTaperedWedgeGeometry({
    zFront: -158,
    zBack: 148,
    frontTopHalfW: 10.5,
    frontBotHalfW: 7.5,
    backTopHalfW: 41,
    backBotHalfW: 34,
    frontTopY: 4.5,
    frontBotY: -4.8,
    backTopY: 13.5,
    backBotY: -15.5,
    uvScale: 1 / 46,
  });
  addOpaque(new THREE.Mesh(mainHullGeo, armorMat));

  // Beveled armored flank cheek skirts giving the hull layered horizontal battleship mass
  const flankSkirtGeo = createTaperedWedgeGeometry({
    zFront: -120,
    zBack: 140,
    frontTopHalfW: 14,
    frontBotHalfW: 12.5,
    backTopHalfW: 45,
    backBotHalfW: 41.5,
    frontTopY: 2.2,
    frontBotY: -3.2,
    backTopY: 7.5,
    backBotY: -9.5,
    uvScale: 1 / 42,
  });
  addOpaque(new THREE.Mesh(flankSkirtGeo, midHullMat));

  // Sculpted ventral armored keel
  const keelGeo = createTaperedWedgeGeometry({
    zFront: -126,
    zBack: 136,
    frontTopHalfW: 7.5,
    frontBotHalfW: 3.2,
    backTopHalfW: 24,
    backBotHalfW: 10,
    frontTopY: -4.2,
    frontBotY: -9.8,
    backTopY: -14.5,
    backBotY: -24.5,
    uvScale: 1 / 42,
  });
  addOpaque(new THREE.Mesh(keelGeo, darkArmorMat));

  // Upper terraced armored carapace deck (tier 1)
  const terrace1Geo = createTaperedWedgeGeometry({
    zFront: -136,
    zBack: 142,
    frontTopHalfW: 7.2,
    frontBotHalfW: 9.2,
    backTopHalfW: 30,
    backBotHalfW: 35,
    frontTopY: 9.5,
    frontBotY: 4.2,
    backTopY: 19.5,
    backBotY: 13.0,
    uvScale: 1 / 42,
  });
  addOpaque(new THREE.Mesh(terrace1Geo, armorMat));

  // Second dorsal armored deck terrace leading to aft bridge citadel (tier 2)
  const terrace2Geo = createTaperedWedgeGeometry({
    zFront: -86,
    zBack: 132,
    frontTopHalfW: 5.8,
    frontBotHalfW: 8.2,
    backTopHalfW: 19.5,
    backBotHalfW: 24,
    frontTopY: 14.5,
    frontBotY: 9.2,
    backTopY: 24.5,
    backBotY: 18.8,
    uvScale: 1 / 38,
  });
  addOpaque(new THREE.Mesh(terrace2Geo, armorMat));

  // Multi-stepped overlapping bow armor plates stepping down toward the split prow
  const bowPlate1Geo = createTaperedWedgeGeometry({
    zFront: -156,
    zBack: -96,
    frontTopHalfW: 5.4,
    frontBotHalfW: 6.4,
    backTopHalfW: 12.8,
    backBotHalfW: 14.5,
    frontTopY: 6.4,
    frontBotY: 4.0,
    backTopY: 12.0,
    backBotY: 8.2,
    uvScale: 1 / 34,
  });
  addOpaque(new THREE.Mesh(bowPlate1Geo, lightTrimMat));

  const bowPlate2Geo = createTaperedWedgeGeometry({
    zFront: -144,
    zBack: -56,
    frontTopHalfW: 3.8,
    frontBotHalfW: 4.8,
    backTopHalfW: 9.8,
    backBotHalfW: 11.4,
    frontTopY: 8.2,
    frontBotY: 6.0,
    backTopY: 15.8,
    backBotY: 11.8,
    uvScale: 1 / 32,
  });
  addOpaque(new THREE.Mesh(bowPlate2Geo, midHullMat));

  // Twin reinforced armored prow mandibles flanking a deep dark recessed forward trench
  const prongGeo = createTaperedWedgeGeometry({
    zFront: -168,
    zBack: -96,
    frontTopHalfW: 2.3,
    frontBotHalfW: 1.8,
    backTopHalfW: 5.8,
    backBotHalfW: 4.8,
    frontTopY: 4.2,
    frontBotY: -2.8,
    backTopY: 8.4,
    backBotY: -5.2,
    uvScale: 1 / 32,
  });
  for (const side of [-1, 1]) {
    const prong = new THREE.Mesh(prongGeo, lightTrimMat);
    prong.position.set(side * 6.4, 0.4, 0);
    addOpaque(prong);
  }

  // Deep dark recessed forward railgun / sensor slot between prow mandibles
  const prowTrench = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.2, 26), darkArmorMat);
  prowTrench.position.set(0, 0.5, -148);
  addOpaque(prowTrench);

  const prowSlit = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.7, 14), bridgeSlitMat);
  prowSlit.position.set(0, 0.8, -155);
  group.add(prowSlit);

  // Subtle muted naval slate tactical stripes on upper deck
  const stripeGeo = new THREE.BoxGeometry(2.8, 0.45, 168);
  for (const side of [-1, 1]) {
    const stripe = new THREE.Mesh(stripeGeo, navalStripeMat);
    stripe.position.set(side * 12.2, 16.4, 16);
    stripe.rotation.y = side * -0.092;
    stripe.rotation.x = -0.036;
    addOpaque(stripe);
  }

  // --- 2. Deep Recessed Broadside Mechanical Trenches (Dark Gunmetal Rib Cages) ---
  const trenchRecessGeo = new THREE.BoxGeometry(4.4, 6.2, 236);
  const ribGeo = new THREE.BoxGeometry(5.2, 10.2, 3.0);
  const crossTrussGeo = new THREE.BoxGeometry(3.4, 1.4, 228);
  const conduitGeo = new THREE.CylinderGeometry(0.55, 0.55, 224, 6);
  conduitGeo.rotateX(Math.PI * 0.5);
  const microSlitGeo = new THREE.BoxGeometry(0.45, 0.65, 9.5);

  for (const side of [-1, 1]) {
    const flankGroup = new THREE.Group();
    // Hug the tapered flank edge cleanly from forward bow to aft stern
    flankGroup.position.set(side * 26.8, -0.4, 6);
    flankGroup.rotation.y = side * -0.118;

    const trenchRecess = new THREE.Mesh(trenchRecessGeo, darkArmorMat);
    addOpaque(trenchRecess, flankGroup);

    // Upper and lower armored trench lip rails
    for (const ry of [-3.3, 3.3]) {
      const lipRail = new THREE.Mesh(crossTrussGeo, lightTrimMat);
      lipRail.position.set(side * 1.4, ry, 0);
      addOpaque(lipRail, flankGroup);
    }

    // Twin longitudinal mechanical conduit pipes tucked inside the dark trench
    for (const cy of [-1.2, 1.2]) {
      const conduit = new THREE.Mesh(conduitGeo, cowlMetalMat);
      conduit.position.set(side * 1.75, cy, 0);
      addOpaque(conduit, flankGroup);
    }

    // 16 vertical armored gunmetal rib-cage bulkheads spanning the broadside trench
    for (let r = 0; r < 16; r++) {
      const zPos = -112 + r * 15;
      const rib = new THREE.Mesh(ribGeo, r % 2 === 0 ? darkArmorMat : midHullMat);
      rib.position.set(side * 1.1, 0, zPos);
      addOpaque(rib, flankGroup);

      // Occasional crisp subtle maintenance viewport slits recessed deep inside bays
      if (r % 3 === 1) {
        const slit = new THREE.Mesh(microSlitGeo, trenchSlitMat);
        slit.position.set(side * 2.25, 0.1, zPos + 7.5);
        flankGroup.add(slit);
      }
    }

    group.add(flankGroup);
  }

  // --- 3. Layered Dorsal Deck Greebles, Reactor Spines & Sensor Domes ---
  // Longitudinal dorsal reactor cooling spine running forward of the citadel
  const spineCore = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.2, 118), darkArmorMat);
  spineCore.position.set(0, 20.5, -18);
  spineCore.rotation.x = -0.042;
  addOpaque(spineCore);

  const finGeo = new THREE.BoxGeometry(9.6, 2.2, 3.6);
  for (let f = 0; f < 10; f++) {
    const fz = -72 + f * 12;
    const fy = 16.4 + ((fz + 72) / 108) * 6.8;
    const fin = new THREE.Mesh(finGeo, f % 2 === 0 ? lightTrimMat : midHullMat);
    fin.position.set(0, fy, fz);
    addOpaque(fin);
  }

  // Asymmetric armored equipment blisters & dorsal shield generator domes
  const greebleSpecs: Array<{ pos: [number, number, number]; size: [number, number, number]; dark?: boolean }> = [
    { pos: [-11.5, 16.6, -24], size: [5.5, 2.6, 18], dark: true },
    { pos: [11.5, 16.6, -18], size: [5.5, 2.6, 22], dark: false },
    { pos: [-16.5, 19.4, 34], size: [6.8, 3.4, 24], dark: false },
    { pos: [16.5, 19.4, 34], size: [6.8, 3.4, 24], dark: true },
    { pos: [-9.2, 23.6, 52], size: [5.2, 3.2, 16], dark: true },
    { pos: [9.2, 23.6, 52], size: [5.2, 3.2, 16], dark: false },
  ];
  for (let i = 0; i < greebleSpecs.length; i++) {
    const g = greebleSpecs[i];
    const block = new THREE.Mesh(
      new THREE.BoxGeometry(g.size[0], g.size[1], g.size[2]),
      g.dark ? darkArmorMat : lightTrimMat
    );
    block.position.set(g.pos[0], g.pos[1], g.pos[2]);
    addOpaque(block);
  }

  // Twin armored geodesic sensor / deflector domes flanking the upper superstructure
  const sensorDomeGeo = new THREE.IcosahedronGeometry(3.4, 1);
  const sensorPedestalGeo = new THREE.CylinderGeometry(2.0, 2.8, 3.2, 8);
  for (const side of [-1, 1]) {
    const ped = new THREE.Mesh(sensorPedestalGeo, darkArmorMat);
    ped.position.set(side * 12.2, 24.5, 68);
    addOpaque(ped);

    const dome = new THREE.Mesh(sensorDomeGeo, lightTrimMat);
    dome.position.set(side * 12.2, 27.6, 68);
    addOpaque(dome);
  }

  // --- 4. Recessed Side & Ventral Fighter Hangar Bays ---
  const bayRecessGeo = new THREE.BoxGeometry(8.2, 8.0, 44);
  const bayCeilingStripGeo = new THREE.BoxGeometry(3.2, 0.85, 38);
  const bayFieldGeo = new THREE.PlaneGeometry(40, 6.4);
  const bayGuideGeo = new THREE.BoxGeometry(0.9, 0.55, 40);

  for (const side of [-1, 1]) {
    const bayGroup = new THREE.Group();
    bayGroup.position.set(side * 33.8, -5.0, 46);
    bayGroup.rotation.y = side * -0.112;

    addOpaque(new THREE.Mesh(bayRecessGeo, darkArmorMat), bayGroup);

    const amberStrip = new THREE.Mesh(bayCeilingStripGeo, hangarAmberMat);
    amberStrip.position.set(side * 1.6, 2.5, 0);
    bayGroup.add(amberStrip);

    const guide = new THREE.Mesh(bayGuideGeo, bridgeSlitMat);
    guide.position.set(side * 3.9, -3.1, 0);
    bayGroup.add(guide);

    const field = new THREE.Mesh(bayFieldGeo, hangarFieldMat);
    field.position.set(side * 4.15, 0, 0);
    field.rotation.y = Math.PI * 0.5;
    bayGroup.add(field);

    group.add(bayGroup);
  }

  const ventralBay = new THREE.Mesh(new THREE.BoxGeometry(16, 4.2, 40), darkArmorMat);
  ventralBay.position.set(0, -19.5, 22);
  addOpaque(ventralBay);

  const ventralAmber = new THREE.Mesh(new THREE.BoxGeometry(12, 0.8, 34), hangarAmberMat);
  ventralAmber.position.set(0, -21.4, 22);
  group.add(ventralAmber);

  // --- 5. Compact Stepped Aft Armored Bridge Citadel & Narrow Recessed Viewports ---
  const citadelGroup = new THREE.Group();
  citadelGroup.position.set(0, 22, 92);

  // Lower citadel armored base
  const citadelBaseGeo = createTaperedWedgeGeometry({
    zFront: -34,
    zBack: 28,
    frontTopHalfW: 10.5,
    frontBotHalfW: 14.5,
    backTopHalfW: 14.5,
    backBotHalfW: 18.5,
    frontTopY: 11,
    frontBotY: 0,
    backTopY: 12,
    backBotY: 0,
    uvScale: 1 / 32,
  });
  addOpaque(new THREE.Mesh(citadelBaseGeo, armorMat), citadelGroup);

  // Mid stepped superstructure deck
  const citadelMidGeo = createTaperedWedgeGeometry({
    zFront: -22,
    zBack: 18,
    frontTopHalfW: 7.5,
    frontBotHalfW: 9.8,
    backTopHalfW: 10.2,
    backBotHalfW: 13.0,
    frontTopY: 19,
    frontBotY: 10.5,
    backTopY: 19.5,
    backBotY: 11.5,
    uvScale: 1 / 28,
  });
  addOpaque(new THREE.Mesh(citadelMidGeo, midHullMat), citadelGroup);

  // Armored bridge neck riser
  const neckGeo = createTaperedWedgeGeometry({
    zFront: -12,
    zBack: 11,
    frontTopHalfW: 4.8,
    frontBotHalfW: 6.8,
    backTopHalfW: 6.4,
    backBotHalfW: 8.8,
    frontTopY: 27,
    frontBotY: 18.5,
    backTopY: 27,
    backBotY: 19,
    uvScale: 1 / 26,
  });
  addOpaque(new THREE.Mesh(neckGeo, darkArmorMat), citadelGroup);

  // Wide low-slung armored command bridge head with recessed visor overhang
  const bridgeHeadGeo = createTaperedWedgeGeometry({
    zFront: -10.5,
    zBack: 10.5,
    frontTopHalfW: 15.5,
    frontBotHalfW: 16.8,
    backTopHalfW: 14.0,
    backBotHalfW: 15.5,
    frontTopY: 33.5,
    frontBotY: 26.5,
    backTopY: 34.2,
    backBotY: 26.5,
    uvScale: 1 / 26,
  });
  addOpaque(new THREE.Mesh(bridgeHeadGeo, lightTrimMat), citadelGroup);

  // Overhanging armored bridge visor brow casting deep shadow over the command slits
  const bridgeBrow = new THREE.Mesh(new THREE.BoxGeometry(33.5, 1.35, 4.2), darkArmorMat);
  bridgeBrow.position.set(0, 31.8, -10.4);
  addOpaque(bridgeBrow, citadelGroup);

  // Crisp narrow recessed command viewport slits with dark vertical armor mullions
  const frontBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(27.5, 0.85, 0.8), bridgeSlitMat);
  frontBridgeSlit.position.set(0, 30.3, -10.45);
  citadelGroup.add(frontBridgeSlit);

  const sideBridgeSlit = new THREE.Mesh(new THREE.BoxGeometry(32.6, 0.72, 8.5), bridgeSlitMat);
  sideBridgeSlit.position.set(0, 30.3, -3.5);
  citadelGroup.add(sideBridgeSlit);

  const mullionGeo = new THREE.BoxGeometry(0.95, 1.35, 1.4);
  for (const mx of [-10.5, -5.2, 0, 5.2, 10.5]) {
    const mullion = new THREE.Mesh(mullionGeo, darkArmorMat);
    mullion.position.set(mx, 30.3, -10.5);
    addOpaque(mullion, citadelGroup);
  }

  // Twin slender angled comms spires + rotating tactical radar array
  const mastGeo = new THREE.CylinderGeometry(0.32, 0.92, 19, 6);
  for (const side of [-1, 1]) {
    const mast = new THREE.Mesh(mastGeo, darkArmorMat);
    mast.position.set(side * 5.8, 42.5, 1.5);
    mast.rotation.z = side * -0.12;
    mast.rotation.x = 0.07;
    addOpaque(mast, citadelGroup);
  }

  const radarPivot = new THREE.Group();
  radarPivot.position.set(0, 38.2, -1.5);
  addOpaque(new THREE.Mesh(new THREE.BoxGeometry(13.5, 1.1, 1.8), lightTrimMat), radarPivot);
  const radarCore = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.9, 3.8, 8), darkArmorMat);
  radarCore.position.y = -1.8;
  addOpaque(radarCore, radarPivot);
  citadelGroup.add(radarPivot);

  group.add(citadelGroup);

  // --- 6. Six Dorsal & Flank Defensive Turret Blisters (API preserved for CombatSystem) ---
  const turretAnchors: THREE.Object3D[] = [];
  const turretLocalCoords: Array<[number, number, number]> = [
    [-10.2, 11.4, -96], // Forward port dorsal
    [10.2, 11.4, -96],  // Forward starboard dorsal
    [-20.8, 16.0, -14], // Mid-port broadside dorsal
    [20.8, 16.0, -14],  // Mid-starboard broadside dorsal
    [-25.0, 20.0, 62],  // Aft port citadel flank
    [25.0, 20.0, 62],   // Aft starboard citadel flank
  ];

  const turretDomeGeo = new THREE.CylinderGeometry(2.4, 3.6, 2.5, 8);
  const turretBarrelGeo = new THREE.CylinderGeometry(0.28, 0.38, 6.2, 6);
  turretBarrelGeo.rotateX(Math.PI * 0.5);

  for (let i = 0; i < turretLocalCoords.length; i++) {
    const [tx, ty, tz] = turretLocalCoords[i];
    const turret = new THREE.Group();
    turret.position.set(tx, ty, tz);

    addOpaque(new THREE.Mesh(turretDomeGeo, darkArmorMat), turret);

    for (const bSide of [-0.88, 0.88]) {
      const barrel = new THREE.Mesh(turretBarrelGeo, lightTrimMat);
      barrel.position.set(bSide, 0.55, -3.4);
      addOpaque(barrel, turret);
    }

    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.set(0, 1.3, -4.5);
    turret.add(muzzleAnchor);
    turretAnchors.push(muzzleAnchor);

    group.add(turret);
  }

  // --- 7. Sculpted Armored Stern Engine Manifold (Dark Recessed Cowls + Focused Electric-Cyan Ion Cores) ---
  const sternCoreBlock = new THREE.Mesh(new THREE.BoxGeometry(64, 24, 18), darkArmorMat);
  sternCoreBlock.position.set(0, -1.2, 147);
  addOpaque(sternCoreBlock);

  // Upper & lower armored stern overhang plates framing the recessed engine bank cleanly
  const sternOverhangTop = new THREE.Mesh(new THREE.BoxGeometry(68, 3.4, 15), midHullMat);
  sternOverhangTop.position.set(0, 12.2, 151);
  addOpaque(sternOverhangTop);

  const sternOverhangBot = new THREE.Mesh(new THREE.BoxGeometry(60, 3.0, 14), midHullMat);
  sternOverhangBot.position.set(0, -14.2, 150);
  addOpaque(sternOverhangBot);

  const engineSpecs: Array<{ x: number; y: number; r: number; plumeLen: number }> = [
    { x: -19.5, y: 4.6, r: 6.2, plumeLen: 34 },
    { x: 0, y: 5.2, r: 7.2, plumeLen: 40 },
    { x: 19.5, y: 4.6, r: 6.2, plumeLen: 34 },
    { x: -17.5, y: -7.2, r: 5.5, plumeLen: 28 },
    { x: 0, y: -7.6, r: 6.4, plumeLen: 34 },
    { x: 17.5, y: -7.2, r: 5.5, plumeLen: 28 },
  ];

  const engineGlowTex = createGlowSpriteTexture(
    'rgba(210, 248, 255, 0.85)',
    'rgba(78, 196, 255, 0.48)',
    'rgba(18, 95, 220, 0.08)'
  );
  const engineFlareSprites: Array<{ sprite: THREE.Sprite; baseScale: number }> = [];
  const enginePlumes: Array<{ mesh: THREE.Mesh; baseLen: number }> = [];
  const innerThroatMat = new THREE.MeshStandardMaterial({
    color: 0x10141c,
    roughness: 0.52,
    metalness: 0.78,
    side: THREE.BackSide,
  });

  for (let i = 0; i < engineSpecs.length; i++) {
    const spec = engineSpecs[i];

    // Deep dark recessed outer armored engine cowl tapering smoothly aft to z = 160.5
    const outerCowlGeo = new THREE.CylinderGeometry(spec.r * 1.0, spec.r * 1.18, 13.5, 18, 1, true);
    outerCowlGeo.rotateX(Math.PI * 0.5);
    const outerCowl = new THREE.Mesh(outerCowlGeo, cowlMetalMat);
    outerCowl.position.set(spec.x, spec.y, 154.0);
    addOpaque(outerCowl);

    // Metallic beveled exhaust lip collar flush with aft edge of cowl
    const lipGeo = new THREE.TorusGeometry(spec.r * 1.0, spec.r * 0.11, 8, 20);
    const lip = new THREE.Mesh(lipGeo, darkArmorMat);
    lip.position.set(spec.x, spec.y, 160.5);
    addOpaque(lip);

    // Inner shadowed nozzle throat wall (BackSide so looking inside the cowl sees dark machined steel)
    const innerThroatGeo = new THREE.CylinderGeometry(spec.r * 0.90, spec.r * 1.02, 12.2, 16, 1, true);
    innerThroatGeo.rotateX(Math.PI * 0.5);
    const innerThroat = new THREE.Mesh(innerThroatGeo, innerThroatMat);
    innerThroat.position.set(spec.x, spec.y, 154.3);
    group.add(innerThroat);

    // Deeply recessed electric-cyan outer ion diffuser + tight hot focal core inside cowl
    const outerCoreGeo = new THREE.CircleGeometry(spec.r * 0.68, 18);
    const outerCore = new THREE.Mesh(outerCoreGeo, engineOuterCoreMat);
    outerCore.position.set(spec.x, spec.y, 152.2);
    group.add(outerCore);

    const innerCoreGeo = new THREE.CircleGeometry(spec.r * 0.32, 16);
    const innerCore = new THREE.Mesh(innerCoreGeo, engineInnerCoreMat);
    innerCore.position.set(spec.x, spec.y, 152.5);
    group.add(innerCore);

    // Tight, understated electric-cyan nozzle glow halo (eliminates over-bloomed white marshmallows!)
    const flareMat = new THREE.SpriteMaterial({
      map: engineGlowTex,
      color: 0x62cbff,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.34,
    });
    const flare = new THREE.Sprite(flareMat);
    flare.position.set(spec.x, spec.y, 158.5);
    const baseScale = spec.r * 1.85;
    flare.scale.set(baseScale, baseScale, 1);
    group.add(flare);
    engineFlareSprites.push({ sprite: flare, baseScale });

    // Slender, focused directional Mach ion plume cone extending astern (+Z)
    const plumeGeo = new THREE.CylinderGeometry(spec.r * 0.58, spec.r * 0.06, 1, 14, 1, true);
    plumeGeo.translate(0, -0.5, 0);
    plumeGeo.rotateX(-Math.PI * 0.5);
    const plume = new THREE.Mesh(plumeGeo, plumeMat);
    plume.position.set(spec.x, spec.y, 154.5);
    plume.scale.set(1, 1, spec.plumeLen);
    group.add(plume);
    enginePlumes.push({ mesh: plume, baseLen: spec.plumeLen });
  }

  // --- 8. Crisp Pinpoint Aviation Navigation Strobes ---
  const strobeTex = createGlowSpriteTexture(
    'rgba(255, 255, 255, 0.95)',
    'rgba(255, 255, 255, 0.55)',
    'rgba(255, 255, 255, 0.06)'
  );

  interface StrobeEntry {
    sprite: THREE.Sprite;
    phase: number;
    period: number;
    baseScale: number;
  }

  const strobeSpecs: Array<{ pos: [number, number, number]; color: number; phase: number; period: number; scale: number }> = [
    { pos: [-44, 6, 134], color: 0xff3b4a, phase: 0.0, period: 1.9, scale: 6.2 },  // Port red
    { pos: [44, 6, 134], color: 0x36e68a, phase: 0.0, period: 1.9, scale: 6.2 },   // Starboard green
    { pos: [-15, 5, -160], color: 0xff3b4a, phase: 0.95, period: 1.9, scale: 5.2 }, // Prow port red
    { pos: [15, 5, -160], color: 0x36e68a, phase: 0.95, period: 1.9, scale: 5.2 }, // Prow starboard green
    { pos: [-6.8, 74, 94], color: 0xeaf4ff, phase: 0.4, period: 2.3, scale: 5.8 }, // Port mast white
    { pos: [6.8, 74, 94], color: 0xeaf4ff, phase: 1.55, period: 2.3, scale: 5.8 }, // Starboard mast white
    { pos: [0, 2.5, -168], color: 0xffbc52, phase: 0.2, period: 1.5, scale: 5.5 }, // Prow beacon amber
  ];

  const strobes: StrobeEntry[] = [];
  for (let i = 0; i < strobeSpecs.length; i++) {
    const s = strobeSpecs[i];
    const mat = new THREE.SpriteMaterial({
      map: strobeTex,
      color: s.color,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.78,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(s.pos[0], s.pos[1], s.pos[2]);
    sprite.scale.set(s.scale, s.scale, 1);
    group.add(sprite);
    strobes.push({ sprite, phase: s.phase, period: s.period, baseScale: s.scale });
  }

  // --- 9. Hull Damage Flicker, Plasma Fire & Smoke Glow Nodes (active when hullRatio < 0.7) ---
  const fireTex = createGlowSpriteTexture(
    'rgba(255, 245, 190, 1.0)',
    'rgba(255, 110, 24, 0.85)',
    'rgba(180, 24, 8, 0.18)'
  );
  const smokeTex = createGlowSpriteTexture(
    'rgba(28, 22, 20, 0.75)',
    'rgba(45, 32, 28, 0.45)',
    'rgba(18, 16, 20, 0.08)'
  );

  interface DamageNode {
    fireSprite: THREE.Sprite;
    smokeSprite: THREE.Sprite;
    threshold: number;
    baseScale: number;
    seed: number;
    basePos: THREE.Vector3;
  }

  const damageLocations: Array<{ pos: [number, number, number]; threshold: number; scale: number }> = [
    { pos: [-15, 15, -64], threshold: 0.7, scale: 25 },
    { pos: [23, 12, 14], threshold: 0.62, scale: 30 },
    { pos: [-25, 5, 48], threshold: 0.54, scale: 28 },
    { pos: [12, 21, -18], threshold: 0.46, scale: 26 },
    { pos: [5, 38, 86], threshold: 0.36, scale: 24 },
    { pos: [-17, 15, 108], threshold: 0.25, scale: 34 },
  ];

  const damageNodes: DamageNode[] = [];
  for (let i = 0; i < damageLocations.length; i++) {
    const loc = damageLocations[i];
    const basePos = new THREE.Vector3(loc.pos[0], loc.pos[1], loc.pos[2]);

    const smokeMat = new THREE.SpriteMaterial({
      map: smokeTex,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    const smokeSprite = new THREE.Sprite(smokeMat);
    smokeSprite.position.copy(basePos);
    smokeSprite.visible = false;
    group.add(smokeSprite);

    const fireMat = new THREE.SpriteMaterial({
      map: fireTex,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    const fireSprite = new THREE.Sprite(fireMat);
    fireSprite.position.copy(basePos);
    fireSprite.visible = false;
    group.add(fireSprite);

    damageNodes.push({
      fireSprite,
      smokeSprite,
      threshold: loc.threshold,
      baseScale: loc.scale,
      seed: i * 1.93 + 0.7,
      basePos,
    });
  }

  // Ensure initial world matrix is valid even before first render
  group.updateMatrixWorld(true);

  const getTurretPositions = (): THREE.Vector3[] => {
    group.updateWorldMatrix(true, false);
    const result: THREE.Vector3[] = [];
    for (let i = 0; i < turretAnchors.length; i++) {
      const worldPos = new THREE.Vector3();
      turretAnchors[i].getWorldPosition(worldPos);
      result.push(worldPos);
    }
    return result;
  };

  const update = (dt: number, hullRatio: number, time: number): void => {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    const clampedHull = THREE.MathUtils.clamp(hullRatio, 0, 1);

    // Subtle bridge tactical radar rotation
    radarPivot.rotation.y += safeDt * 0.65;

    // Blinking navigation strobes (crisp aviation-style double flash)
    for (let i = 0; i < strobes.length; i++) {
      const st = strobes[i];
      const cycle = ((time + st.phase) % st.period) / st.period;
      const pulse =
        cycle < 0.08
          ? 0.88
          : cycle > 0.15 && cycle < 0.22
            ? 0.62
            : 0.14;
      const mat = st.sprite.material as THREE.SpriteMaterial;
      mat.opacity = pulse;
      const s = st.baseScale * (0.7 + pulse * 0.35);
      st.sprite.scale.set(s, s, 1);
    }

    // Engine power & subtle battle-damage flicker when critically damaged
    const lowPowerFlicker =
      clampedHull < 0.45
        ? 0.72 + 0.28 * Math.sin(time * 27.0) * Math.cos(time * 13.3)
        : 1.0;
    const engineIntensity = (0.75 + 0.25 * clampedHull) * lowPowerFlicker;

    plumeMat.uniforms.uTime.value = time;
    plumeMat.uniforms.uIntensity.value = engineIntensity;

    for (let i = 0; i < enginePlumes.length; i++) {
      const ep = enginePlumes[i];
      const throb = 1.0 + Math.sin(time * 7.5 + i * 1.1) * 0.05;
      ep.mesh.scale.set(1, 1, ep.baseLen * throb * (0.82 + 0.18 * engineIntensity));
    }

    for (let i = 0; i < engineFlareSprites.length; i++) {
      const ef = engineFlareSprites[i];
      const throb = 0.95 + Math.sin(time * 9.0 + i * 0.8) * 0.06;
      const s = ef.baseScale * throb * (0.78 + 0.22 * engineIntensity);
      ef.sprite.scale.set(s, s, 1);
    }

    // Hull interior window lighting flickers slightly under severe damage
    armorMat.emissiveIntensity =
      clampedHull < 0.5
        ? 0.74 * (0.55 + 0.45 * clampedHull * 2) * (0.85 + 0.15 * Math.sin(time * 23.0))
        : 0.74;

    // Progressive damage fire & billowing smoke glow when hullRatio < 0.7
    for (let i = 0; i < damageNodes.length; i++) {
      const node = damageNodes[i];
      if (clampedHull >= node.threshold) {
        node.fireSprite.visible = false;
        node.smokeSprite.visible = false;
        continue;
      }

      const severity = THREE.MathUtils.clamp((node.threshold - clampedHull) / 0.45, 0.15, 1.0);
      const flicker =
        0.65 +
        0.25 * Math.sin(time * 17.0 + node.seed * 5.0) +
        0.18 * Math.cos(time * 31.0 + node.seed * 9.0);

      node.fireSprite.visible = true;
      node.smokeSprite.visible = true;

      const fireMat = node.fireSprite.material as THREE.SpriteMaterial;
      fireMat.opacity = THREE.MathUtils.clamp(severity * flicker * 0.92, 0, 1);
      const fireScale = node.baseScale * (0.65 + severity * 0.65) * (0.88 + flicker * 0.22);
      node.fireSprite.scale.set(fireScale, fireScale, 1);

      const driftPhase = (time * 0.45 + node.seed) % 1.0;
      node.smokeSprite.position.set(
        node.basePos.x,
        node.basePos.y + driftPhase * 14.0,
        node.basePos.z + driftPhase * 12.0
      );
      const smokeMat = node.smokeSprite.material as THREE.SpriteMaterial;
      smokeMat.opacity = severity * Math.sin(driftPhase * Math.PI) * 0.65;
      const smokeScale = node.baseScale * (1.1 + driftPhase * 1.45) * (0.7 + severity * 0.45);
      node.smokeSprite.scale.set(smokeScale, smokeScale, 1);
    }
  };

  return {
    group,
    position: group.position,
    boundingRadius: 170,
    getTurretPositions,
    update,
  };
}
