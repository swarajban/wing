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

/**
 * Builds an 8-vertex beveled dreadnought wedge block with verified outward normals
 * and world-scaled planar UVs so hull armor plates and window strips tile crisply.
 */
function createTaperedWedgeGeometry(spec: TaperedWedgeSpec): THREE.BufferGeometry {
  const uvScale = spec.uvScale ?? 1 / 46;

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

/** Creates a soft radial glow sprite texture for navigation strobes, engines, and damage vents. */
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
    grad.addColorStop(0.28, mid);
    grad.addColorStop(0.65, outer);
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates an additive ion-plume shader material with crisp axial and Fresnel fade. */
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
        // vUv.y = 1 at engine nozzle, 0 at exhaust tail tip
        float axial = smoothstep(0.0, 0.92, vUv.y);
        float coreBoost = pow(axial, 2.4);
        float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.15);
        float flicker = 0.92 + 0.08 * sin(uTime * 19.0 + vUv.y * 12.0);

        vec3 outerCyan = vec3(0.14, 0.68, 1.0);
        vec3 hotCore = vec3(0.84, 0.97, 1.0);
        vec3 col = mix(outerCyan, hotCore, coreBoost);

        float alpha = axial * edgeFade * flicker * uIntensity * 0.85;
        gl_FragColor = vec4(col * alpha * 1.4, alpha);
      }
    `,
  });
}

export function createStarCruiser(envMap: THREE.Texture): StarCruiserRig {
  const group = new THREE.Group();
  group.name = 'UNS_VALIANT';
  group.position.set(0, -35, -460);
  group.rotation.set(0, 0.28, -0.04);

  // --- Textures & Materials ---
  const hullMaps = createCruiserHullMaps();
  hullMaps.map.wrapS = THREE.RepeatWrapping;
  hullMaps.map.wrapT = THREE.RepeatWrapping;
  hullMaps.bumpMap.wrapS = THREE.RepeatWrapping;
  hullMaps.bumpMap.wrapT = THREE.RepeatWrapping;
  hullMaps.emissiveMap.wrapS = THREE.RepeatWrapping;
  hullMaps.emissiveMap.wrapT = THREE.RepeatWrapping;

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0xd6dfe8,
    map: hullMaps.map,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.48,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: hullMaps.emissiveMap,
    emissiveIntensity: 1.35,
    roughness: 0.5,
    metalness: 0.58,
    envMap,
    envMapIntensity: 0.9,
  });

  const darkArmorMat = new THREE.MeshStandardMaterial({
    color: 0x26303d,
    bumpMap: hullMaps.bumpMap,
    bumpScale: 0.35,
    roughness: 0.62,
    metalness: 0.72,
    envMap,
    envMapIntensity: 0.75,
  });

  const lightTrimMat = new THREE.MeshStandardMaterial({
    color: 0xc2d0de,
    roughness: 0.42,
    metalness: 0.52,
    envMap,
    envMapIntensity: 1.0,
  });

  const navalStripeMat = new THREE.MeshStandardMaterial({
    color: 0x2a5a8f,
    roughness: 0.48,
    metalness: 0.42,
    envMap,
    envMapIntensity: 0.85,
  });

  const bridgeGlowMat = new THREE.MeshBasicMaterial({
    color: 0x62f2ff,
  });

  const hangarAmberMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
  });

  const hangarFieldMat = new THREE.MeshBasicMaterial({
    color: 0x3ad8ff,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const engineCoreMat = new THREE.MeshBasicMaterial({
    color: 0xe2fbff,
  });

  const plumeMat = createIonPlumeMaterial();

  // --- 1. Terraced Armored Wedge Dreadnought Hull (~320 units long, z = -160 .. +160) ---
  // Main lower-mid wedge spine
  const mainHullGeo = createTaperedWedgeGeometry({
    zFront: -158,
    zBack: 146,
    frontTopHalfW: 11,
    frontBotHalfW: 8,
    backTopHalfW: 44,
    backBotHalfW: 36,
    frontTopY: 5,
    frontBotY: -5,
    backTopY: 16,
    backBotY: -18,
    uvScale: 1 / 48,
  });
  const mainHull = new THREE.Mesh(mainHullGeo, armorMat);
  group.add(mainHull);

  // Sculpted ventral armored keel
  const keelGeo = createTaperedWedgeGeometry({
    zFront: -124,
    zBack: 132,
    frontTopHalfW: 8,
    frontBotHalfW: 3.5,
    backTopHalfW: 26,
    backBotHalfW: 11,
    frontTopY: -4,
    frontBotY: -11,
    backTopY: -16,
    backBotY: -27,
    uvScale: 1 / 44,
  });
  const keelMesh = new THREE.Mesh(keelGeo, darkArmorMat);
  group.add(keelMesh);

  // Upper terraced armored carapace deck (steps inward like classic orbital dreadnoughts)
  const terrace1Geo = createTaperedWedgeGeometry({
    zFront: -132,
    zBack: 138,
    frontTopHalfW: 7.5,
    frontBotHalfW: 9.5,
    backTopHalfW: 32,
    backBotHalfW: 37,
    frontTopY: 11,
    frontBotY: 5,
    backTopY: 23,
    backBotY: 15,
    uvScale: 1 / 44,
  });
  const terrace1 = new THREE.Mesh(terrace1Geo, armorMat);
  group.add(terrace1);

  // Second dorsal armored deck terrace leading to citadel
  const terrace2Geo = createTaperedWedgeGeometry({
    zFront: -78,
    zBack: 128,
    frontTopHalfW: 6,
    frontBotHalfW: 8.5,
    backTopHalfW: 21,
    backBotHalfW: 25,
    frontTopY: 17,
    frontBotY: 11,
    backTopY: 29,
    backBotY: 22,
    uvScale: 1 / 40,
  });
  const terrace2 = new THREE.Mesh(terrace2Geo, armorMat);
  group.add(terrace2);

  // Twin reinforced armored prow prongs & forward sensor trench
  const prongGeo = createTaperedWedgeGeometry({
    zFront: -166,
    zBack: -96,
    frontTopHalfW: 2.6,
    frontBotHalfW: 2.0,
    backTopHalfW: 6.2,
    backBotHalfW: 5.0,
    frontTopY: 4.5,
    frontBotY: -3.2,
    backTopY: 9.5,
    backBotY: -5.5,
    uvScale: 1 / 36,
  });
  for (const side of [-1, 1]) {
    const prong = new THREE.Mesh(prongGeo, lightTrimMat);
    prong.position.set(side * 6.8, 0.5, 0);
    group.add(prong);
  }

  // Forward prow glowing sensor core nestled between prongs
  const prowCore = new THREE.Mesh(new THREE.BoxGeometry(5.5, 2.4, 18), bridgeGlowMat);
  prowCore.position.set(0, 1.0, -150);
  group.add(prowCore);

  // Naval blue fleet livery dorsal stripes
  const stripeGeo = new THREE.BoxGeometry(3.2, 0.6, 170);
  for (const side of [-1, 1]) {
    const stripe = new THREE.Mesh(stripeGeo, navalStripeMat);
    stripe.position.set(side * 12.5, 19.6, 18);
    stripe.rotation.y = side * -0.095;
    stripe.rotation.x = -0.044;
    group.add(stripe);
  }

  // --- 2. Broadside Armored Trenches & Structural Ribs ---
  const ribGeo = new THREE.BoxGeometry(5.8, 12.5, 4.2);
  const trenchBarGeo = new THREE.BoxGeometry(2.2, 5.2, 224);
  const trenchLightGeo = new THREE.BoxGeometry(0.8, 1.3, 212);

  for (const side of [-1, 1]) {
    const flankGroup = new THREE.Group();
    // Align along the tapered hull edge from z = -125 (x ~ 13) to z = +125 (x ~ 41)
    flankGroup.position.set(side * 26.5, 0.5, 2);
    flankGroup.rotation.y = side * -0.112;

    const trenchBar = new THREE.Mesh(trenchBarGeo, darkArmorMat);
    flankGroup.add(trenchBar);

    const trenchLight = new THREE.Mesh(trenchLightGeo, bridgeGlowMat);
    trenchLight.position.set(side * 1.15, 0.2, 0);
    flankGroup.add(trenchLight);

    // 11 chunky armored broadside ribs spanning the trench
    for (let r = 0; r < 11; r++) {
      const rib = new THREE.Mesh(ribGeo, lightTrimMat);
      rib.position.set(side * 0.6, 0.4, -100 + r * 20);
      flankGroup.add(rib);
    }

    group.add(flankGroup);
  }

  // --- 3. Glowing Side & Ventral Fighter Hangar Bays ---
  const bayRecessGeo = new THREE.BoxGeometry(8.5, 9.5, 48);
  const bayCeilingStripGeo = new THREE.BoxGeometry(4.5, 1.2, 42);
  const bayFieldGeo = new THREE.PlaneGeometry(44, 7.6);
  const bayGuideGeo = new THREE.BoxGeometry(1.4, 0.8, 44);

  for (const side of [-1, 1]) {
    const bayGroup = new THREE.Group();
    bayGroup.position.set(side * 33.5, -5.2, 46);
    bayGroup.rotation.y = side * -0.11;

    const recess = new THREE.Mesh(bayRecessGeo, darkArmorMat);
    bayGroup.add(recess);

    // Warm amber interior launch-deck glow
    const amberStrip = new THREE.Mesh(bayCeilingStripGeo, hangarAmberMat);
    amberStrip.position.set(side * 1.8, 2.8, 0);
    bayGroup.add(amberStrip);

    // Cyan approach guide rail along lower deck
    const cyanGuide = new THREE.Mesh(bayGuideGeo, bridgeGlowMat);
    cyanGuide.position.set(side * 4.1, -3.6, 0);
    bayGroup.add(cyanGuide);

    // Magnetic containment field plane
    const field = new THREE.Mesh(bayFieldGeo, hangarFieldMat);
    field.position.set(side * 4.35, 0, 0);
    field.rotation.y = Math.PI * 0.5;
    bayGroup.add(field);

    group.add(bayGroup);
  }

  // Ventral fighter launch bay recess
  const ventralBay = new THREE.Mesh(new THREE.BoxGeometry(18, 4.5, 42), darkArmorMat);
  ventralBay.position.set(0, -21.5, 20);
  group.add(ventralBay);

  const ventralAmber = new THREE.Mesh(new THREE.BoxGeometry(14, 1.0, 36), hangarAmberMat);
  ventralAmber.position.set(0, -23.6, 20);
  group.add(ventralAmber);

  // --- 4. Sculpted Dorsal Bridge Superstructure Citadel & Comm Mast ---
  const citadelGroup = new THREE.Group();
  citadelGroup.position.set(0, 26, 86);

  // Lower citadel block
  const citadelBaseGeo = createTaperedWedgeGeometry({
    zFront: -34,
    zBack: 30,
    frontTopHalfW: 11,
    frontBotHalfW: 15,
    backTopHalfW: 15,
    backBotHalfW: 19,
    frontTopY: 13,
    frontBotY: 0,
    backTopY: 14,
    backBotY: 0,
    uvScale: 1 / 34,
  });
  citadelGroup.add(new THREE.Mesh(citadelBaseGeo, armorMat));

  // Armored bridge neck riser + angled buttress fins
  const neckGeo = createTaperedWedgeGeometry({
    zFront: -14,
    zBack: 14,
    frontTopHalfW: 5.5,
    frontBotHalfW: 8.0,
    backTopHalfW: 7.5,
    backBotHalfW: 10.5,
    frontTopY: 28,
    frontBotY: 12,
    backTopY: 28,
    backBotY: 13,
    uvScale: 1 / 30,
  });
  citadelGroup.add(new THREE.Mesh(neckGeo, darkArmorMat));

  // Winged command bridge head
  const bridgeHeadGeo = createTaperedWedgeGeometry({
    zFront: -11,
    zBack: 12,
    frontTopHalfW: 17,
    frontBotHalfW: 19,
    backTopHalfW: 15,
    backBotHalfW: 17,
    frontTopY: 36,
    frontBotY: 27,
    backTopY: 37,
    backBotY: 27,
    uvScale: 1 / 28,
  });
  citadelGroup.add(new THREE.Mesh(bridgeHeadGeo, lightTrimMat));

  // Wrap-around glowing cyan command bridge windows
  const frontBridgeWindow = new THREE.Mesh(new THREE.BoxGeometry(31, 2.3, 1.4), bridgeGlowMat);
  frontBridgeWindow.position.set(0, 31.5, -10.8);
  citadelGroup.add(frontBridgeWindow);

  const sideBridgeWindow = new THREE.Mesh(new THREE.BoxGeometry(36.8, 1.6, 12), bridgeGlowMat);
  sideBridgeWindow.position.set(0, 31.5, -2.5);
  citadelGroup.add(sideBridgeWindow);

  // Twin angled sensor / comms masts + rotating tactical radar array
  const mastGeo = new THREE.CylinderGeometry(0.45, 1.15, 22, 6);
  for (const side of [-1, 1]) {
    const mast = new THREE.Mesh(mastGeo, darkArmorMat);
    mast.position.set(side * 6.5, 46, 2);
    mast.rotation.z = side * -0.14;
    mast.rotation.x = 0.08;
    citadelGroup.add(mast);
  }

  const radarPivot = new THREE.Group();
  radarPivot.position.set(0, 41.5, -2);
  const radarBar = new THREE.Mesh(new THREE.BoxGeometry(15, 1.4, 2.2), lightTrimMat);
  radarPivot.add(radarBar);
  const radarCore = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.2, 4.2, 8), darkArmorMat);
  radarCore.position.y = -2.0;
  radarPivot.add(radarCore);
  citadelGroup.add(radarPivot);

  group.add(citadelGroup);

  // --- 5. Six Dorsal & Flank Defensive Turret Blisters ---
  const turretAnchors: THREE.Object3D[] = [];
  const turretLocalCoords: Array<[number, number, number]> = [
    [-10.5, 13.5, -96], // Forward port dorsal
    [10.5, 13.5, -96],  // Forward starboard dorsal
    [-21.5, 18.8, -14], // Mid-port broadside dorsal
    [21.5, 18.8, -14],  // Mid-starboard broadside dorsal
    [-26.0, 23.2, 64],  // Aft port citadel flank
    [26.0, 23.2, 64],   // Aft starboard citadel flank
  ];

  const turretDomeGeo = new THREE.CylinderGeometry(2.6, 3.8, 2.8, 8);
  const turretBarrelGeo = new THREE.CylinderGeometry(0.32, 0.42, 6.2, 6);
  turretBarrelGeo.rotateX(Math.PI * 0.5);

  for (let i = 0; i < turretLocalCoords.length; i++) {
    const [tx, ty, tz] = turretLocalCoords[i];
    const turret = new THREE.Group();
    turret.position.set(tx, ty, tz);

    const dome = new THREE.Mesh(turretDomeGeo, darkArmorMat);
    turret.add(dome);

    for (const bSide of [-0.95, 0.95]) {
      const barrel = new THREE.Mesh(turretBarrelGeo, lightTrimMat);
      barrel.position.set(bSide, 0.6, -3.4);
      turret.add(barrel);
    }

    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.set(0, 1.4, -4.5);
    turret.add(muzzleAnchor);
    turretAnchors.push(muzzleAnchor);

    group.add(turret);
  }

  // --- 6. Massive Rear Ion Engine Bank (6 Huge Recessed Cyan-White Ion Drives) ---
  const sternHousing = new THREE.Mesh(new THREE.BoxGeometry(68, 28, 18), darkArmorMat);
  sternHousing.position.set(0, -1, 145);
  group.add(sternHousing);

  const engineSpecs: Array<{ x: number; y: number; r: number; plumeLen: number }> = [
    { x: -20, y: 5.5, r: 7.4, plumeLen: 64 },
    { x: 0, y: 6.2, r: 8.6, plumeLen: 74 },
    { x: 20, y: 5.5, r: 7.4, plumeLen: 64 },
    { x: -18, y: -8.5, r: 6.6, plumeLen: 54 },
    { x: 0, y: -9.0, r: 7.6, plumeLen: 62 },
    { x: 18, y: -8.5, r: 6.6, plumeLen: 54 },
  ];

  const engineGlowTex = createGlowSpriteTexture(
    'rgba(245, 254, 255, 1.0)',
    'rgba(95, 220, 255, 0.85)',
    'rgba(20, 115, 255, 0.22)'
  );
  const engineFlareSprites: Array<{ sprite: THREE.Sprite; baseScale: number }> = [];
  const enginePlumes: Array<{ mesh: THREE.Mesh; baseLen: number }> = [];

  for (let i = 0; i < engineSpecs.length; i++) {
    const spec = engineSpecs[i];
    const nozzleGeo = new THREE.CylinderGeometry(spec.r * 1.12, spec.r * 0.96, 12, 16, 1, true);
    nozzleGeo.rotateX(Math.PI * 0.5);
    const nozzle = new THREE.Mesh(nozzleGeo, darkArmorMat);
    nozzle.position.set(spec.x, spec.y, 154);
    group.add(nozzle);

    // Recessed glowing ion core disc
    const coreGeo = new THREE.CircleGeometry(spec.r * 0.88, 16);
    const core = new THREE.Mesh(coreGeo, engineCoreMat);
    core.position.set(spec.x, spec.y, 155.5);
    group.add(core);

    // Additive engine glow flare sprite
    const flareMat = new THREE.SpriteMaterial({
      map: engineGlowTex,
      color: 0x8ce8ff,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.9,
    });
    const flare = new THREE.Sprite(flareMat);
    flare.position.set(spec.x, spec.y, 161);
    const baseScale = spec.r * 4.6;
    flare.scale.set(baseScale, baseScale, 1);
    group.add(flare);
    engineFlareSprites.push({ sprite: flare, baseScale });

    // Additive ion exhaust plume cone extending astern (+Z)
    const plumeGeo = new THREE.CylinderGeometry(spec.r * 0.86, spec.r * 0.14, 1, 14, 1, true);
    plumeGeo.translate(0, -0.5, 0); // top rim at y=0, tip at y=-1
    plumeGeo.rotateX(-Math.PI * 0.5); // rim at z=0, tip extending along +Z
    const plume = new THREE.Mesh(plumeGeo, plumeMat);
    plume.position.set(spec.x, spec.y, 155.8);
    plume.scale.set(1, 1, spec.plumeLen);
    group.add(plume);
    enginePlumes.push({ mesh: plume, baseLen: spec.plumeLen });
  }

  // --- 7. Blinking Navigation Strobes ---
  const strobeTex = createGlowSpriteTexture(
    'rgba(255, 255, 255, 1.0)',
    'rgba(255, 255, 255, 0.75)',
    'rgba(255, 255, 255, 0.12)'
  );

  interface StrobeEntry {
    sprite: THREE.Sprite;
    phase: number;
    period: number;
    baseScale: number;
  }

  const strobeSpecs: Array<{ pos: [number, number, number]; color: number; phase: number; period: number; scale: number }> = [
    { pos: [-43, 8, 134], color: 0xff2b3e, phase: 0.0, period: 1.8, scale: 14 }, // Port red
    { pos: [43, 8, 134], color: 0x2cff88, phase: 0.0, period: 1.8, scale: 14 },  // Starboard green
    { pos: [-16, 6, -158], color: 0xff2b3e, phase: 0.9, period: 1.8, scale: 11 }, // Prow port red
    { pos: [16, 6, -158], color: 0x2cff88, phase: 0.9, period: 1.8, scale: 11 },  // Prow starboard green
    { pos: [-7.5, 83, 89], color: 0xffffff, phase: 0.4, period: 2.2, scale: 13 }, // Port mast white
    { pos: [7.5, 83, 89], color: 0xffffff, phase: 1.5, period: 2.2, scale: 13 },  // Starboard mast white
    { pos: [0, 3, -167], color: 0xffbb38, phase: 0.2, period: 1.4, scale: 12 },   // Prow beacon amber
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
      opacity: 0.95,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(s.pos[0], s.pos[1], s.pos[2]);
    sprite.scale.set(s.scale, s.scale, 1);
    group.add(sprite);
    strobes.push({ sprite, phase: s.phase, period: s.period, baseScale: s.scale });
  }

  // --- 8. Hull Damage Flicker, Plasma Fire & Smoke Glow Nodes (active when hullRatio < 0.7) ---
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
    { pos: [-16, 17, -64], threshold: 0.7, scale: 26 },
    { pos: [24, 14, 14], threshold: 0.62, scale: 32 },
    { pos: [-26, 6, 48], threshold: 0.54, scale: 30 },
    { pos: [12, 24, -18], threshold: 0.46, scale: 28 },
    { pos: [6, 42, 82], threshold: 0.36, scale: 25 },
    { pos: [-18, 18, 108], threshold: 0.25, scale: 36 },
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

    // Blinking navigation strobes (sharp aviation-style double flash)
    for (let i = 0; i < strobes.length; i++) {
      const st = strobes[i];
      const cycle = ((time + st.phase) % st.period) / st.period;
      const pulse =
        cycle < 0.08
          ? 1.0
          : cycle > 0.15 && cycle < 0.22
            ? 0.75
            : 0.16;
      const mat = st.sprite.material as THREE.SpriteMaterial;
      mat.opacity = pulse;
      const s = st.baseScale * (0.65 + pulse * 0.45);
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
      const throb = 1.0 + Math.sin(time * 7.5 + i * 1.1) * 0.06;
      ep.mesh.scale.set(1, 1, ep.baseLen * throb * (0.8 + 0.2 * engineIntensity));
    }

    for (let i = 0; i < engineFlareSprites.length; i++) {
      const ef = engineFlareSprites[i];
      const throb = 0.94 + Math.sin(time * 9.0 + i * 0.8) * 0.08;
      const s = ef.baseScale * throb * (0.75 + 0.25 * engineIntensity);
      ef.sprite.scale.set(s, s, 1);
    }

    // Hull interior window lighting flickers slightly under severe damage
    armorMat.emissiveIntensity =
      clampedHull < 0.5
        ? 1.35 * (0.55 + 0.45 * clampedHull * 2) * (0.85 + 0.15 * Math.sin(time * 23.0))
        : 1.35;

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
      fireMat.opacity = THREE.MathUtils.clamp(severity * flicker * 0.95, 0, 1);
      const fireScale = node.baseScale * (0.65 + severity * 0.65) * (0.88 + flicker * 0.22);
      node.fireSprite.scale.set(fireScale, fireScale, 1);

      // Smoke drifts gently upward/aft from each breach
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
