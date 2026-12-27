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
 * Merges static geometries grouped by material into single draw-call BufferGeometries
 * so 300+ ILM practical-model micro-details render in ~11 lean GPU draw calls.
 */
class StaticMeshBatcher {
  private buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private tempPos = new THREE.Vector3();
  private tempQuat = new THREE.Quaternion();
  private tempEuler = new THREE.Euler();
  private tempScale = new THREE.Vector3(1, 1, 1);
  private tempMat = new THREE.Matrix4();

  add(
    sourceGeo: THREE.BufferGeometry,
    material: THREE.Material,
    matrix?: THREE.Matrix4
  ): void {
    const g = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }
    if (matrix) {
      g.applyMatrix4(matrix);
    }
    let list = this.buckets.get(material);
    if (!list) {
      list = [];
      this.buckets.set(material, list);
    }
    list.push(g);
  }

  addTRS(
    sourceGeo: THREE.BufferGeometry,
    material: THREE.Material,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    parentMatrix?: THREE.Matrix4
  ): void {
    this.tempPos.set(px, py, pz);
    this.tempEuler.set(rx, ry, rz);
    this.tempQuat.setFromEuler(this.tempEuler);
    this.tempScale.set(1, 1, 1);
    this.tempMat.compose(this.tempPos, this.tempQuat, this.tempScale);
    if (parentMatrix) {
      this.tempMat.premultiply(parentMatrix);
    }
    this.add(sourceGeo, material, this.tempMat);
  }

  build(parent: THREE.Object3D, receiveShadowMaterials: Set<THREE.Material>): void {
    for (const [material, geos] of this.buckets) {
      if (geos.length === 0) continue;

      let totalVerts = 0;
      for (let i = 0; i < geos.length; i++) {
        totalVerts += geos[i].attributes.position.count;
      }

      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const uvs = new Float32Array(totalVerts * 2);

      let vOffset = 0;
      for (let i = 0; i < geos.length; i++) {
        const g = geos[i];
        const posAttr = g.attributes.position as THREE.BufferAttribute;
        const normAttr = g.attributes.normal as THREE.BufferAttribute;
        const uvAttr = g.attributes.uv as THREE.BufferAttribute | undefined;
        const count = posAttr.count;

        for (let k = 0; k < count; k++) {
          const v3 = (vOffset + k) * 3;
          const v2 = (vOffset + k) * 2;
          positions[v3] = posAttr.getX(k);
          positions[v3 + 1] = posAttr.getY(k);
          positions[v3 + 2] = posAttr.getZ(k);

          normals[v3] = normAttr.getX(k);
          normals[v3 + 1] = normAttr.getY(k);
          normals[v3 + 2] = normAttr.getZ(k);

          if (uvAttr) {
            uvs[v2] = uvAttr.getX(k);
            uvs[v2 + 1] = uvAttr.getY(k);
          }
        }

        vOffset += count;
        g.dispose();
      }

      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      merged.computeBoundingSphere();

      const mesh = new THREE.Mesh(merged, material);
      mesh.receiveShadow = receiveShadowMaterials.has(material);
      parent.add(mesh);
    }

    this.buckets.clear();
  }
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

/** Creates a crisp radial glow sprite texture for navigation strobes, focused engines, floodlights, and damage vents. */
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

/** Creates a warm industrial hangar bay interior bounce light gradient texture. */
function createHangarBounceTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Horizontal soft falloff across the hangar bay mouth
    const hGrad = ctx.createLinearGradient(0, 0, w, 0);
    hGrad.addColorStop(0.0, 'rgba(255, 165, 68, 0.0)');
    hGrad.addColorStop(0.14, 'rgba(255, 178, 86, 0.72)');
    hGrad.addColorStop(0.5, 'rgba(255, 198, 114, 1.0)');
    hGrad.addColorStop(0.86, 'rgba(255, 178, 86, 0.72)');
    hGrad.addColorStop(1.0, 'rgba(255, 165, 68, 0.0)');
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, w, h);

    // Stronger warm bounce near floor deck & overhead sodium light strips
    ctx.globalCompositeOperation = 'destination-in';
    const vGrad = ctx.createLinearGradient(0, 0, 0, h);
    vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    vGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.85)');
    vGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.42)');
    vGrad.addColorStop(0.82, 'rgba(255, 255, 255, 0.92)');
    vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Creates a sharper, multi-layered electric-cyan directional ion plume shader with
 * authentic standing Mach shock rings (outer sheath or coaxial inner Mach diamond core).
 */
function createIonPlumeMaterial(isInnerCore: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uIntensity: { value: 1.0 },
      uTime: { value: 0.0 },
      uCoreMode: { value: isInnerCore ? 1.0 : 0.0 },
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
      uniform float uCoreMode;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        // vUv.y = 1.0 at recessed nozzle throat, 0.0 at slender exhaust tip
        float distFromThroat = clamp(1.0 - vUv.y, 0.0, 1.0);
        float axial = pow(smoothstep(0.0, 0.97, vUv.y), mix(1.42, 1.85, uCoreMode));

        // Authentic standing Mach shock rings: fixed harmonic compression stations with subtle high-freq shimmer
        float machCoord = pow(distFromThroat, 0.78) * mix(22.0, 28.0, uCoreMode);
        float machShimmer = sin(uTime * 11.5 + distFromThroat * 6.0) * 0.14;
        float standingWave = 0.5 + 0.5 * cos(machCoord + machShimmer);
        float machNodes = pow(standingWave, mix(3.4, 5.2, uCoreMode));
        float machEnvelope = smoothstep(0.04, 0.18, distFromThroat) * smoothstep(0.92, 0.24, distFromThroat);
        float machFactor = 1.0 + machNodes * machEnvelope * mix(0.38, 0.72, uCoreMode);

        // Subtle longitudinal shear-layer exhaust striations
        float shear = 0.90 + 0.10 * sin(vUv.x * 37.699 + sin(vUv.y * 9.0 - uTime * 8.0) * 0.4);
        float throatBoost = pow(axial, mix(2.8, 2.1, uCoreMode));
        float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), mix(1.55, 1.25, uCoreMode));
        float flicker = 0.95 + 0.05 * sin(uTime * 19.0 + vUv.y * 12.0);

        vec3 outerCobalt = vec3(0.08, 0.44, 0.92);
        vec3 midCyan = vec3(0.28, 0.76, 1.00);
        vec3 machWhite = vec3(0.82, 0.96, 1.00);

        vec3 col = mix(outerCobalt, midCyan, clamp(throatBoost * 0.72 + machNodes * machEnvelope * 0.32, 0.0, 1.0));
        col = mix(col, machWhite, clamp(uCoreMode * (0.48 + machNodes * 0.40) + throatBoost * 0.45, 0.0, 0.92));

        float baseOpacity = mix(0.56, 0.66, uCoreMode);
        float alpha = clamp(axial * edgeFade * shear * machFactor * flicker * uIntensity * baseOpacity, 0.0, 0.74);
        gl_FragColor = vec4(col * alpha * mix(1.12, 1.22, uCoreMode), alpha);
      }
    `,
  });
}

export function createStarCruiser(envMap: THREE.Texture): StarCruiserRig {
  const group = new THREE.Group();
  group.name = 'GSV_REASONABLE_FORCE';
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
    ? { normalMap, normalScale: new THREE.Vector2(0.95, 0.95) }
    : { bumpMap: hullMaps.bumpMap, bumpScale: 0.54 };

  const darkNormalOrBump = normalMap
    ? { normalMap, normalScale: new THREE.Vector2(0.72, 0.72) }
    : { bumpMap: hullMaps.bumpMap, bumpScale: 0.40 };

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

  // Restrained, scale-accurate illuminated bridge, bay, & floodlight accents (strictly bloom-safe)
  const bridgeSlitMat = new THREE.MeshBasicMaterial({
    color: 0x9ce2f2,
  });

  const trenchSlitMat = new THREE.MeshBasicMaterial({
    color: 0xdccaa8,
  });

  const hangarAmberMat = new THREE.MeshBasicMaterial({
    color: 0xefa548,
  });

  const hangarDeckGuideMat = new THREE.MeshBasicMaterial({
    color: 0xffd27c,
  });

  const floodlightMat = new THREE.MeshBasicMaterial({
    color: 0xf7ecd8,
  });

  const hangarFieldMat = new THREE.MeshBasicMaterial({
    color: 0x3ea8d8,
    transparent: true,
    opacity: 0.18,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const hangarBounceTex = createHangarBounceTexture();
  const hangarBounceMat = new THREE.MeshBasicMaterial({
    map: hangarBounceTex,
    color: 0xffb656,
    transparent: true,
    opacity: 0.48,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Focused two-zone ion drive materials (deep electric cyan outer + tight pale focal core)
  const engineOuterCoreMat = new THREE.MeshBasicMaterial({
    color: 0x4fc0f5,
  });
  const engineInnerCoreMat = new THREE.MeshBasicMaterial({
    color: 0xd8f7ff,
  });

  const innerThroatMat = new THREE.MeshStandardMaterial({
    color: 0x10141c,
    roughness: 0.52,
    metalness: 0.78,
    side: THREE.BackSide,
  });

  const outerPlumeMat = createIonPlumeMaterial(false);
  const innerPlumeMat = createIonPlumeMaterial(true);

  const receiveShadowMats = new Set<THREE.Material>([
    armorMat,
    midHullMat,
    darkArmorMat,
    cowlMetalMat,
    lightTrimMat,
    navalStripeMat,
  ]);

  const batcher = new StaticMeshBatcher();
  const framePos = new THREE.Vector3();
  const frameEuler = new THREE.Euler();
  const frameQuat = new THREE.Quaternion();
  const frameScale = new THREE.Vector3(1, 1, 1);

  const makeMatrix = (
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ): THREE.Matrix4 => {
    framePos.set(px, py, pz);
    frameEuler.set(rx, ry, rz);
    frameQuat.setFromEuler(frameEuler);
    return new THREE.Matrix4().compose(framePos, frameQuat, frameScale);
  };

  // --- 1. Sleeker Multi-Tiered Armored Dreadnought Hull (~330 units long, z = -168 .. +162) ---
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
  batcher.add(mainHullGeo, armorMat);
  mainHullGeo.dispose();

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
  batcher.add(flankSkirtGeo, midHullMat);
  flankSkirtGeo.dispose();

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
  batcher.add(keelGeo, darkArmorMat);
  keelGeo.dispose();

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
  batcher.add(terrace1Geo, armorMat);
  terrace1Geo.dispose();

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
  batcher.add(terrace2Geo, armorMat);
  terrace2Geo.dispose();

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
  batcher.add(bowPlate1Geo, lightTrimMat);
  bowPlate1Geo.dispose();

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
  batcher.add(bowPlate2Geo, midHullMat);
  bowPlate2Geo.dispose();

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
  const prowClampGeo = new THREE.BoxGeometry(1.4, 2.6, 18);
  for (const side of [-1, 1]) {
    batcher.addTRS(prongGeo, lightTrimMat, side * 6.4, 0.4, 0);
    batcher.addTRS(prowClampGeo, cowlMetalMat, side * 4.2, 2.2, -148);
  }
  prongGeo.dispose();
  prowClampGeo.dispose();

  // Deep dark recessed forward railgun / sensor slot between prow mandibles
  const prowTrenchGeo = new THREE.BoxGeometry(7.2, 4.2, 26);
  batcher.addTRS(prowTrenchGeo, darkArmorMat, 0, 0.5, -148);
  prowTrenchGeo.dispose();

  const prowSlitGeo = new THREE.BoxGeometry(3.4, 0.7, 14);
  batcher.addTRS(prowSlitGeo, bridgeSlitMat, 0, 0.8, -155);
  prowSlitGeo.dispose();

  // Subtle muted naval slate tactical stripes & raised dorsal armor strakes on upper deck
  const stripeGeo = new THREE.BoxGeometry(2.8, 0.45, 168);
  const armorStrakeGeo = new THREE.BoxGeometry(1.3, 0.85, 134);
  for (const side of [-1, 1]) {
    batcher.addTRS(stripeGeo, navalStripeMat, side * 12.2, 16.4, 16, -0.036, side * -0.092, 0);
    batcher.addTRS(armorStrakeGeo, lightTrimMat, side * 16.8, 15.2, 26, -0.036, side * -0.105, 0);
  }
  stripeGeo.dispose();
  armorStrakeGeo.dispose();

  // --- 2. Deep Recessed Broadside Mechanical Trenches (Dark Gunmetal Rib Cages) ---
  const trenchRecessGeo = new THREE.BoxGeometry(4.4, 6.2, 236);
  const ribGeo = new THREE.BoxGeometry(5.2, 10.2, 3.0);
  const crossTrussGeo = new THREE.BoxGeometry(3.4, 1.4, 228);
  const conduitGeo = new THREE.CylinderGeometry(0.55, 0.55, 224, 6);
  conduitGeo.rotateX(Math.PI * 0.5);
  const microSlitGeo = new THREE.BoxGeometry(0.45, 0.65, 9.5);
  const trenchClampGeo = new THREE.BoxGeometry(1.6, 2.2, 4.6);

  for (const side of [-1, 1]) {
    const flankMat = makeMatrix(side * 26.8, -0.4, 6, 0, side * -0.118, 0);

    batcher.add(trenchRecessGeo, darkArmorMat, flankMat);

    // Upper and lower armored trench lip rails
    for (const ry of [-3.3, 3.3]) {
      batcher.addTRS(crossTrussGeo, lightTrimMat, side * 1.4, ry, 0, 0, 0, 0, flankMat);
    }

    // Twin longitudinal mechanical conduit pipes tucked inside the dark trench
    for (const cy of [-1.2, 1.2]) {
      batcher.addTRS(conduitGeo, cowlMetalMat, side * 1.75, cy, 0, 0, 0, 0, flankMat);
    }

    // 16 vertical armored gunmetal rib-cage bulkheads + maintenance viewports spanning the broadside trench
    for (let r = 0; r < 16; r++) {
      const zPos = -112 + r * 15;
      batcher.addTRS(
        ribGeo,
        r % 2 === 0 ? darkArmorMat : midHullMat,
        side * 1.1,
        0,
        zPos,
        0,
        0,
        0,
        flankMat
      );

      if (r % 2 === 0) {
        batcher.addTRS(trenchClampGeo, cowlMetalMat, side * 2.1, 0, zPos + 7.5, 0, 0, 0, flankMat);
      }

      if (r % 3 === 1) {
        batcher.addTRS(microSlitGeo, trenchSlitMat, side * 2.25, 0.1, zPos + 7.5, 0, 0, 0, flankMat);
      }
    }
  }
  trenchRecessGeo.dispose();
  ribGeo.dispose();
  crossTrussGeo.dispose();
  conduitGeo.dispose();
  microSlitGeo.dispose();
  trenchClampGeo.dispose();

  // --- 3. Layered Dorsal Deck Greebles, Reactor Spines, Radiator Louvres & Sensor Domes ---
  const spineCoreGeo = new THREE.BoxGeometry(6.8, 3.2, 118);
  batcher.addTRS(spineCoreGeo, darkArmorMat, 0, 20.5, -18, -0.042, 0, 0);
  spineCoreGeo.dispose();

  // Flanking armored reactor transfer conduits running beside the dorsal spine
  const dorsalPipeGeo = new THREE.CylinderGeometry(0.65, 0.65, 110, 6);
  dorsalPipeGeo.rotateX(Math.PI * 0.5);
  for (const side of [-1, 1]) {
    batcher.addTRS(dorsalPipeGeo, cowlMetalMat, side * 4.2, 20.1, -18, -0.042, 0, 0);
  }
  dorsalPipeGeo.dispose();

  // 12 stepped dorsal reactor cooling radiator fins & transverse armored louvres
  const finGeo = new THREE.BoxGeometry(9.6, 2.2, 3.6);
  const louvreCapGeo = new THREE.BoxGeometry(5.6, 0.9, 1.8);
  for (let f = 0; f < 12; f++) {
    const fz = -74 + f * 10.6;
    const fy = 16.3 + ((fz + 74) / 118) * 7.2;
    batcher.addTRS(finGeo, f % 2 === 0 ? lightTrimMat : midHullMat, 0, fy, fz);
    batcher.addTRS(louvreCapGeo, cowlMetalMat, 0, fy + 1.35, fz);
  }
  finGeo.dispose();
  louvreCapGeo.dispose();

  // Forward dorsal whip-antenna cluster & armored sensor blister near prow deck
  const forwardWhipGeo = new THREE.CylinderGeometry(0.11, 0.28, 12.5, 5);
  batcher.addTRS(forwardWhipGeo, cowlMetalMat, -3.6, 17.5, -88, 0.10, 0, 0.06);
  batcher.addTRS(forwardWhipGeo, cowlMetalMat, 3.8, 16.0, -82, 0.08, 0, -0.05);
  forwardWhipGeo.dispose();

  // Asymmetric armored equipment blisters, deck hatches & dorsal armor ribs
  const greebleSpecs: Array<{
    pos: [number, number, number];
    size: [number, number, number];
    mat: THREE.Material;
  }> = [
    { pos: [-11.5, 16.6, -24], size: [5.5, 2.6, 18], mat: darkArmorMat },
    { pos: [11.5, 16.6, -18], size: [5.5, 2.6, 22], mat: lightTrimMat },
    { pos: [-16.5, 19.4, 34], size: [6.8, 3.4, 24], mat: lightTrimMat },
    { pos: [16.5, 19.4, 34], size: [6.8, 3.4, 24], mat: darkArmorMat },
    { pos: [-9.2, 23.6, 52], size: [5.2, 3.2, 16], mat: darkArmorMat },
    { pos: [9.2, 23.6, 52], size: [5.2, 3.2, 16], mat: lightTrimMat },
    // Extra ILM studio-model stepped hull plates, capacitor pods & ventilation manifolds
    { pos: [-6.4, 14.4, -56], size: [4.0, 2.0, 14], mat: midHullMat },
    { pos: [6.4, 14.4, -52], size: [4.2, 2.2, 12], mat: darkArmorMat },
    { pos: [-14.2, 17.8, 6], size: [4.4, 2.2, 16], mat: cowlMetalMat },
    { pos: [14.8, 18.0, 10], size: [4.8, 2.4, 14], mat: midHullMat },
    { pos: [-21.5, 18.8, 82], size: [5.6, 3.0, 22], mat: midHullMat },
    { pos: [21.5, 18.8, 82], size: [5.6, 3.0, 22], mat: darkArmorMat },
    { pos: [0, 25.0, 48], size: [7.6, 2.4, 18], mat: midHullMat },
  ];
  for (let i = 0; i < greebleSpecs.length; i++) {
    const g = greebleSpecs[i];
    const boxGeo = new THREE.BoxGeometry(g.size[0], g.size[1], g.size[2]);
    batcher.addTRS(boxGeo, g.mat, g.pos[0], g.pos[1], g.pos[2]);
    boxGeo.dispose();
  }

  // Twin armored geodesic sensor / deflector domes flanking the upper superstructure
  const sensorDomeGeo = new THREE.IcosahedronGeometry(3.4, 1);
  const sensorPedestalGeo = new THREE.CylinderGeometry(2.0, 2.8, 3.2, 8);
  const sensorCollarGeo = new THREE.TorusGeometry(2.9, 0.32, 6, 12);
  sensorCollarGeo.rotateX(Math.PI * 0.5);
  for (const side of [-1, 1]) {
    batcher.addTRS(sensorPedestalGeo, darkArmorMat, side * 12.2, 24.5, 68);
    batcher.addTRS(sensorCollarGeo, cowlMetalMat, side * 12.2, 25.8, 68);
    batcher.addTRS(sensorDomeGeo, lightTrimMat, side * 12.2, 27.6, 68);
  }
  sensorDomeGeo.dispose();
  sensorPedestalGeo.dispose();
  sensorCollarGeo.dispose();

  // --- 4. Recessed Warm-Amber Broadside & Ventral Fighter Hangar Bays ---
  // True recessed hangar cavities with armored blast-door collars, interior gantry ribs,
  // crisp glowing warm-amber landing-deck guide strips, and warm interior bay bounce!
  const bayBackWallGeo = new THREE.BoxGeometry(1.6, 9.2, 50);
  const bayRoofSlabGeo = new THREE.BoxGeometry(9.6, 1.5, 50);
  const bayDeckSlabGeo = new THREE.BoxGeometry(9.8, 1.6, 50);
  const bayBulkheadGeo = new THREE.BoxGeometry(9.6, 9.2, 2.4);
  const bayHeaderLipGeo = new THREE.BoxGeometry(2.4, 1.8, 52);
  const bayJambPillarGeo = new THREE.BoxGeometry(2.2, 9.4, 2.8);
  const bayGantryRibGeo = new THREE.BoxGeometry(7.2, 1.1, 1.4);
  const bayStanchionGeo = new THREE.BoxGeometry(1.4, 7.2, 1.3);
  const bayCeilingAmberGeo = new THREE.BoxGeometry(2.6, 0.55, 42);
  const bayDeckRailGeo = new THREE.BoxGeometry(0.65, 0.35, 43);
  const bayRunwayPipGeo = new THREE.BoxGeometry(2.8, 0.32, 1.6);
  const bayThresholdBarGeo = new THREE.BoxGeometry(0.55, 0.45, 44);
  const bayBounceGeo = new THREE.PlaneGeometry(45, 7.6);
  const bayFieldGeo = new THREE.PlaneGeometry(44, 6.8);

  const warmBounceTex = createGlowSpriteTexture(
    'rgba(255, 224, 158, 0.90)',
    'rgba(255, 166, 66, 0.48)',
    'rgba(205, 102, 24, 0.06)'
  );

  for (const side of [-1, 1]) {
    const bayMat = makeMatrix(side * 33.4, -4.6, 44, 0, side * -0.112, 0);

    // Deep recessed dark armored hangar bay box (open outward on +side X!)
    batcher.addTRS(bayBackWallGeo, cowlMetalMat, -side * 3.8, 0, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayRoofSlabGeo, darkArmorMat, side * 0.6, 4.2, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayDeckSlabGeo, darkArmorMat, side * 0.7, -4.2, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayBulkheadGeo, darkArmorMat, side * 0.6, 0, -24.0, 0, 0, 0, bayMat);
    batcher.addTRS(bayBulkheadGeo, darkArmorMat, side * 0.6, 0, 24.0, 0, 0, 0, bayMat);

    // Outer armored blast-door surround collar (top brow, bottom apron, fore & aft jambs)
    batcher.addTRS(bayHeaderLipGeo, lightTrimMat, side * 4.8, 4.4, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayHeaderLipGeo, midHullMat, side * 4.8, -4.4, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayJambPillarGeo, lightTrimMat, side * 4.7, 0, -24.4, 0, 0, 0, bayMat);
    batcher.addTRS(bayJambPillarGeo, lightTrimMat, side * 4.7, 0, 24.4, 0, 0, 0, bayMat);

    // Interior structural overhead gantry ribs & recessed bay stanchions
    for (let g = 0; g < 6; g++) {
      const gz = -17.5 + g * 7.0;
      batcher.addTRS(bayGantryRibGeo, cowlMetalMat, side * 0.4, 3.0, gz, 0, 0, 0, bayMat);
      batcher.addTRS(bayStanchionGeo, midHullMat, -side * 2.4, 0, gz, 0, 0, 0, bayMat);
    }

    // Recessed warm-amber overhead sodium-vapor bay strip banks
    batcher.addTRS(bayCeilingAmberGeo, hangarAmberMat, side * 1.4, 3.25, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayCeilingAmberGeo, hangarDeckGuideMat, -side * 1.2, 3.35, 0, 0, 0, 0, bayMat);

    // Crisp glowing warm-amber landing-deck guide strips + threshold runway approach markers
    batcher.addTRS(bayDeckRailGeo, hangarAmberMat, side * 3.8, -3.28, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayDeckRailGeo, hangarDeckGuideMat, side * 1.2, -3.28, 0, 0, 0, 0, bayMat);
    batcher.addTRS(bayThresholdBarGeo, bridgeSlitMat, side * 4.55, -3.45, 0, 0, 0, 0, bayMat);

    for (let p = 0; p < 8; p++) {
      const pz = -17.5 + p * 5.0;
      batcher.addTRS(bayRunwayPipGeo, hangarDeckGuideMat, side * 2.4, -3.30, pz, 0, 0, 0, bayMat);
    }

    // Warm interior bay bounce light plane tucked inside the recessed hangar mouth
    batcher.addTRS(bayBounceGeo, hangarBounceMat, side * 3.4, 0, 0, 0, Math.PI * 0.5, 0, bayMat);

    // Subtle cool atmospheric containment field plane recessed at the hangar aperture
    batcher.addTRS(bayFieldGeo, hangarFieldMat, side * 4.35, 0, 0, 0, Math.PI * 0.5, 0, bayMat);

    // Soft warm-amber interior bounce glow sprites recessed inside bay depth (gives rich ILM hangar warmth)
    for (const bz of [-11, 0, 11]) {
      const bounceSpriteMat = new THREE.SpriteMaterial({
        map: warmBounceTex,
        color: 0xffb24c,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0.28,
      });
      const bounceSprite = new THREE.Sprite(bounceSpriteMat);
      const localBounce = new THREE.Vector3(side * 2.6, -0.4, bz).applyMatrix4(bayMat);
      bounceSprite.position.copy(localBounce);
      bounceSprite.scale.set(17.5, 9.5, 1);
      group.add(bounceSprite);
    }
  }
  bayBackWallGeo.dispose();
  bayRoofSlabGeo.dispose();
  bayDeckSlabGeo.dispose();
  bayBulkheadGeo.dispose();
  bayHeaderLipGeo.dispose();
  bayJambPillarGeo.dispose();
  bayGantryRibGeo.dispose();
  bayStanchionGeo.dispose();
  bayCeilingAmberGeo.dispose();
  bayDeckRailGeo.dispose();
  bayRunwayPipGeo.dispose();
  bayThresholdBarGeo.dispose();
  bayBounceGeo.dispose();
  bayFieldGeo.dispose();

  // Ventral recovery hangar bay with armored coaming & warm amber landing rails
  const ventralBayGeo = new THREE.BoxGeometry(16.5, 4.2, 42);
  const ventralCoamingGeo = new THREE.BoxGeometry(18.5, 1.2, 44);
  const ventralAmberGeo = new THREE.BoxGeometry(1.4, 0.65, 36);
  const ventralBounceGeo = new THREE.PlaneGeometry(14, 36);
  batcher.addTRS(ventralBayGeo, darkArmorMat, 0, -19.5, 22);
  batcher.addTRS(ventralCoamingGeo, midHullMat, 0, -21.2, 22);
  for (const vx of [-4.6, 0, 4.6]) {
    batcher.addTRS(ventralAmberGeo, vx === 0 ? hangarDeckGuideMat : hangarAmberMat, vx, -21.55, 22);
  }
  batcher.addTRS(ventralBounceGeo, hangarBounceMat, 0, -21.65, 22, Math.PI * 0.5, 0, 0);
  ventralBayGeo.dispose();
  ventralCoamingGeo.dispose();
  ventralAmberGeo.dispose();
  ventralBounceGeo.dispose();

  // --- 5. Compact Stepped Aft Armored Bridge Citadel, Dorsal Sensor Mast & Comms Antenna Spires ---
  const citadelMat = makeMatrix(0, 22, 92);

  // Lower citadel armored base + lateral armored buttress ribs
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
  batcher.add(citadelBaseGeo, armorMat, citadelMat);
  citadelBaseGeo.dispose();

  const buttressGeo = new THREE.BoxGeometry(2.6, 10.5, 4.2);
  for (const side of [-1, 1]) {
    for (const bz of [-22, -6, 10]) {
      batcher.addTRS(buttressGeo, midHullMat, side * 14.2, 5.2, bz, 0, 0, side * 0.24, citadelMat);
    }
  }
  buttressGeo.dispose();

  // Mid stepped superstructure deck + observation catwalk ledges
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
  batcher.add(citadelMidGeo, midHullMat, citadelMat);
  citadelMidGeo.dispose();

  const catwalkGeo = new THREE.BoxGeometry(24.5, 1.1, 32);
  batcher.addTRS(catwalkGeo, lightTrimMat, 0, 11.4, -2, 0, 0, 0, citadelMat);
  catwalkGeo.dispose();

  // Secondary lower command deck recessed telemetry slits
  const midSlitGeo = new THREE.BoxGeometry(14.5, 0.65, 0.8);
  batcher.addTRS(midSlitGeo, trenchSlitMat, 0, 15.6, -20.2, 0, 0, 0, citadelMat);
  midSlitGeo.dispose();

  // Armored bridge neck riser with armored cooling conduits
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
  batcher.add(neckGeo, darkArmorMat, citadelMat);
  neckGeo.dispose();

  const neckRibGeo = new THREE.BoxGeometry(1.4, 8.2, 2.2);
  for (const side of [-1, 1]) {
    batcher.addTRS(neckRibGeo, lightTrimMat, side * 6.8, 22.8, -5.5, 0, 0, side * 0.14, citadelMat);
    batcher.addTRS(neckRibGeo, cowlMetalMat, side * 7.6, 22.8, 3.5, 0, 0, side * 0.14, citadelMat);
  }
  neckRibGeo.dispose();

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
  batcher.add(bridgeHeadGeo, lightTrimMat, citadelMat);
  bridgeHeadGeo.dispose();

  // Overhanging armored bridge visor brow casting deep shadow over the command slits
  const bridgeBrowGeo = new THREE.BoxGeometry(33.5, 1.35, 4.2);
  batcher.addTRS(bridgeBrowGeo, darkArmorMat, 0, 31.8, -10.4, 0, 0, 0, citadelMat);
  bridgeBrowGeo.dispose();

  // Crisp narrow recessed command viewport slits (front, sides & aft flight-control) with dark mullions
  const frontBridgeSlitGeo = new THREE.BoxGeometry(27.5, 0.85, 0.8);
  batcher.addTRS(frontBridgeSlitGeo, bridgeSlitMat, 0, 30.3, -10.45, 0, 0, 0, citadelMat);
  frontBridgeSlitGeo.dispose();

  const sideBridgeSlitGeo = new THREE.BoxGeometry(32.6, 0.72, 8.5);
  batcher.addTRS(sideBridgeSlitGeo, bridgeSlitMat, 0, 30.3, -3.5, 0, 0, 0, citadelMat);
  sideBridgeSlitGeo.dispose();

  const aftBridgeSlitGeo = new THREE.BoxGeometry(16.0, 0.65, 0.8);
  batcher.addTRS(aftBridgeSlitGeo, trenchSlitMat, 0, 30.6, 10.55, 0, 0, 0, citadelMat);
  aftBridgeSlitGeo.dispose();

  const mullionGeo = new THREE.BoxGeometry(0.95, 1.35, 1.4);
  for (const mx of [-10.5, -5.2, 0, 5.2, 10.5]) {
    batcher.addTRS(mullionGeo, darkArmorMat, mx, 30.3, -10.5, 0, 0, 0, citadelMat);
  }
  mullionGeo.dispose();

  // --- Dorsal Sensor Mast, Phased-Array Plates, Parabolic Dish & Communications Antenna Spires ---
  // Central stepped armored dorsal sensor mast pylon rising cleanly aft of the rotating radar array
  const sensorMastBaseGeo = new THREE.BoxGeometry(6.4, 5.2, 6.0);
  const sensorMastMidGeo = new THREE.CylinderGeometry(1.15, 2.15, 13.5, 6);
  const sensorMastTopGeo = new THREE.CylinderGeometry(0.24, 0.88, 12.5, 6);
  const yardarmWideGeo = new THREE.BoxGeometry(14.5, 0.72, 0.95);
  const yardarmUpperGeo = new THREE.BoxGeometry(8.8, 0.55, 0.75);
  const phasedPanelGeo = new THREE.BoxGeometry(3.8, 2.8, 0.65);
  const dishBowlGeo = new THREE.CylinderGeometry(2.3, 0.65, 1.15, 12);
  const dishFeedGeo = new THREE.CylinderGeometry(0.14, 0.18, 2.2, 5);

  batcher.addTRS(sensorMastBaseGeo, darkArmorMat, 0, 36.2, 4.8, 0, 0, 0, citadelMat);
  batcher.addTRS(sensorMastMidGeo, cowlMetalMat, 0, 44.5, 5.2, 0.08, 0, 0, citadelMat);
  batcher.addTRS(sensorMastTopGeo, darkArmorMat, 0, 56.8, 6.2, 0.08, 0, 0, citadelMat);
  // Horizontal naval cross-yardarms on the dorsal sensor mast
  batcher.addTRS(yardarmWideGeo, lightTrimMat, 0, 46.2, 5.3, 0, 0, 0, citadelMat);
  batcher.addTRS(yardarmUpperGeo, midHullMat, 0, 52.8, 5.9, 0, 0, 0, citadelMat);

  // Angled phased-array flat-panel sensor plates on the bridge roof shoulders
  for (const side of [-1, 1]) {
    batcher.addTRS(phasedPanelGeo, lightTrimMat, side * 10.6, 35.6, -4.5, -0.22, side * 0.35, 0, citadelMat);
  }
  // Port-side deep-space parabolic communications dish
  batcher.addTRS(dishBowlGeo, lightTrimMat, -6.2, 46.6, 4.6, Math.PI * 0.38, 0.25, 0.15, citadelMat);
  batcher.addTRS(dishFeedGeo, cowlMetalMat, -6.2, 47.0, 3.5, Math.PI * 0.38, 0.25, 0.15, citadelMat);

  // Twin primary raked comms spires + needle-thin secondary whip antennas (ILM capital-ship silhouette!)
  const mastGeo = new THREE.CylinderGeometry(0.28, 0.92, 19.5, 6);
  const mastNeedleGeo = new THREE.CylinderGeometry(0.08, 0.24, 9.5, 5);
  const wingWhipGeo = new THREE.CylinderGeometry(0.09, 0.26, 13.0, 5);

  for (const side of [-1, 1]) {
    batcher.addTRS(mastGeo, darkArmorMat, side * 5.8, 42.6, 1.5, 0.07, 0, side * -0.12, citadelMat);
    batcher.addTRS(mastNeedleGeo, lightTrimMat, side * 6.9, 55.8, 2.4, 0.07, 0, side * -0.12, citadelMat);
    // Outboard raked tactical comms whip spires along bridge wings
    batcher.addTRS(wingWhipGeo, cowlMetalMat, side * 13.8, 39.8, 5.2, 0.12, 0, side * -0.16, citadelMat);
  }
  // Asymmetric aft ECM spire
  batcher.addTRS(wingWhipGeo, cowlMetalMat, 3.2, 41.2, 9.2, 0.16, 0, -0.05, citadelMat);

  sensorMastBaseGeo.dispose();
  sensorMastMidGeo.dispose();
  sensorMastTopGeo.dispose();
  yardarmWideGeo.dispose();
  yardarmUpperGeo.dispose();
  phasedPanelGeo.dispose();
  dishBowlGeo.dispose();
  dishFeedGeo.dispose();
  mastGeo.dispose();
  mastNeedleGeo.dispose();
  wingWhipGeo.dispose();

  // Animated rotating tactical radar array (kept as dedicated animated pivot!)
  const radarPivot = new THREE.Group();
  radarPivot.position.set(0, 22 + 38.2, 92 - 1.5);
  const radarMainBar = new THREE.Mesh(new THREE.BoxGeometry(14.0, 1.05, 1.75), lightTrimMat);
  radarMainBar.receiveShadow = true;
  radarPivot.add(radarMainBar);
  const radarSubVane = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.5, 0.65), cowlMetalMat);
  radarSubVane.position.set(0, 0.95, 0);
  radarPivot.add(radarSubVane);
  const radarCore = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.9, 3.8, 8), darkArmorMat);
  radarCore.position.y = -1.8;
  radarCore.receiveShadow = true;
  radarPivot.add(radarCore);
  group.add(radarPivot);

  // --- 6. Six Armored Naval Defensive Turret Housings (API & muzzle anchors 100% preserved!) ---
  const turretAnchors: THREE.Object3D[] = [];
  const turretLocalCoords: Array<[number, number, number]> = [
    [-10.2, 11.4, -96], // Forward port dorsal
    [10.2, 11.4, -96],  // Forward starboard dorsal
    [-20.8, 16.0, -14], // Mid-port broadside dorsal
    [20.8, 16.0, -14],  // Mid-starboard broadside dorsal
    [-25.0, 20.0, 62],  // Aft port citadel flank
    [25.0, 20.0, 62],   // Aft starboard citadel flank
  ];

  // Detailed battleship gunhouse components (merged into static batches for zero extra draw calls!)
  const barbetteGeo = new THREE.CylinderGeometry(3.4, 4.1, 1.5, 8);
  const casemateGeo = createTaperedWedgeGeometry({
    zFront: -2.6,
    zBack: 3.1,
    frontTopHalfW: 2.0,
    frontBotHalfW: 2.8,
    backTopHalfW: 2.5,
    backBotHalfW: 3.3,
    frontTopY: 2.4,
    frontBotY: 0.4,
    backTopY: 2.6,
    backBotY: 0.4,
    uvScale: 1 / 14,
  });
  const cupolaGeo = new THREE.CylinderGeometry(1.05, 1.25, 0.65, 8);
  const rangefinderEarGeo = new THREE.BoxGeometry(5.8, 0.72, 1.05);
  const mantletGeo = new THREE.BoxGeometry(3.1, 1.35, 1.35);
  const recoilJacketGeo = new THREE.CylinderGeometry(0.46, 0.54, 2.4, 8);
  recoilJacketGeo.rotateX(Math.PI * 0.5);
  const turretBarrelGeo = new THREE.CylinderGeometry(0.26, 0.36, 6.6, 6);
  turretBarrelGeo.rotateX(Math.PI * 0.5);
  const muzzleBrakeGeo = new THREE.CylinderGeometry(0.38, 0.35, 0.85, 6);
  muzzleBrakeGeo.rotateX(Math.PI * 0.5);

  for (let i = 0; i < turretLocalCoords.length; i++) {
    const [tx, ty, tz] = turretLocalCoords[i];
    const tMat = makeMatrix(tx, ty, tz);

    batcher.addTRS(barbetteGeo, midHullMat, 0, -0.35, 0, 0, 0, 0, tMat);
    batcher.add(casemateGeo, darkArmorMat, tMat);
    batcher.addTRS(cupolaGeo, lightTrimMat, 0, 2.75, 0.7, 0, 0, 0, tMat);
    batcher.addTRS(rangefinderEarGeo, lightTrimMat, 0, 1.75, 0.9, 0, 0, 0, tMat);
    batcher.addTRS(mantletGeo, cowlMetalMat, 0, 1.35, -2.55, 0, 0, 0, tMat);

    for (const bSide of [-0.90, 0.90]) {
      batcher.addTRS(recoilJacketGeo, cowlMetalMat, bSide, 1.32, -3.15, 0, 0, 0, tMat);
      batcher.addTRS(turretBarrelGeo, lightTrimMat, bSide, 1.32, -5.05, 0, 0, 0, tMat);
      batcher.addTRS(muzzleBrakeGeo, cowlMetalMat, bSide, 1.32, -8.25, 0, 0, 0, tMat);
    }

    const muzzleAnchor = new THREE.Object3D();
    muzzleAnchor.position.set(tx, ty + 1.3, tz - 4.5);
    group.add(muzzleAnchor);
    turretAnchors.push(muzzleAnchor);
  }
  barbetteGeo.dispose();
  casemateGeo.dispose();
  cupolaGeo.dispose();
  rangefinderEarGeo.dispose();
  mantletGeo.dispose();
  recoilJacketGeo.dispose();
  turretBarrelGeo.dispose();
  muzzleBrakeGeo.dispose();

  // --- 7. Sculpted Armored Stern Engine Manifold (Cooling Vanes + Coaxial Mach-Ring Ion Plumes) ---
  const sternCoreGeo = new THREE.BoxGeometry(64, 24, 18);
  batcher.addTRS(sternCoreGeo, darkArmorMat, 0, -1.2, 147);
  sternCoreGeo.dispose();

  const sternOverhangTopGeo = new THREE.BoxGeometry(68, 3.4, 15);
  batcher.addTRS(sternOverhangTopGeo, midHullMat, 0, 12.2, 151);
  sternOverhangTopGeo.dispose();

  const sternOverhangBotGeo = new THREE.BoxGeometry(60, 3.0, 14);
  batcher.addTRS(sternOverhangBotGeo, midHullMat, 0, -14.2, 150);
  sternOverhangBotGeo.dispose();

  const engineSpecs: Array<{ x: number; y: number; r: number; plumeLen: number }> = [
    { x: -19.5, y: 4.6, r: 6.2, plumeLen: 38 },
    { x: 0, y: 5.2, r: 7.2, plumeLen: 46 },
    { x: 19.5, y: 4.6, r: 6.2, plumeLen: 38 },
    { x: -17.5, y: -7.2, r: 5.5, plumeLen: 32 },
    { x: 0, y: -7.6, r: 6.4, plumeLen: 38 },
    { x: 17.5, y: -7.2, r: 5.5, plumeLen: 32 },
  ];

  const engineGlowTex = createGlowSpriteTexture(
    'rgba(218, 250, 255, 0.88)',
    'rgba(78, 198, 255, 0.48)',
    'rgba(18, 95, 220, 0.08)'
  );
  const engineFlareSprites: Array<{ sprite: THREE.Sprite; baseScale: number }> = [];
  const enginePlumes: Array<{ outer: THREE.Mesh; inner: THREE.Mesh; baseLen: number }> = [];

  for (let i = 0; i < engineSpecs.length; i++) {
    const spec = engineSpecs[i];

    // Deep dark recessed outer armored engine cowl tapering smoothly aft to z = 160.5
    const outerCowlGeo = new THREE.CylinderGeometry(spec.r * 1.0, spec.r * 1.18, 13.5, 18, 1, true);
    outerCowlGeo.rotateX(Math.PI * 0.5);
    batcher.addTRS(outerCowlGeo, cowlMetalMat, spec.x, spec.y, 154.0);
    outerCowlGeo.dispose();

    // 8 radial thruster cooling vane fins around the armored cowl exterior
    const vaneGeo = new THREE.BoxGeometry(0.65, spec.r * 0.34, 11.2);
    for (let v = 0; v < 8; v++) {
      const a = (v / 8) * Math.PI * 2;
      const vx = spec.x + Math.cos(a) * spec.r * 1.12;
      const vy = spec.y + Math.sin(a) * spec.r * 1.12;
      batcher.addTRS(vaneGeo, cowlMetalMat, vx, vy, 154.4, 0, 0, a - Math.PI * 0.5);
    }
    vaneGeo.dispose();

    // Metallic beveled exhaust lip collar flush with aft edge of cowl
    const lipGeo = new THREE.TorusGeometry(spec.r * 1.0, spec.r * 0.11, 8, 20);
    batcher.addTRS(lipGeo, darkArmorMat, spec.x, spec.y, 160.5);
    lipGeo.dispose();

    // Recessed interior nozzle baffle cross-struts
    const baffleGeo = new THREE.BoxGeometry(spec.r * 1.65, 0.55, 0.7);
    batcher.addTRS(baffleGeo, darkArmorMat, spec.x, spec.y, 156.2);
    batcher.addTRS(baffleGeo, darkArmorMat, spec.x, spec.y, 156.2, 0, 0, Math.PI * 0.5);
    baffleGeo.dispose();

    // Inner shadowed nozzle throat wall (BackSide so looking inside the cowl sees dark machined steel)
    const innerThroatGeo = new THREE.CylinderGeometry(spec.r * 0.90, spec.r * 1.02, 12.2, 16, 1, true);
    innerThroatGeo.rotateX(Math.PI * 0.5);
    batcher.addTRS(innerThroatGeo, innerThroatMat, spec.x, spec.y, 154.3);
    innerThroatGeo.dispose();

    // Deeply recessed electric-cyan outer ion diffuser + tight hot focal core inside cowl
    const outerCoreGeo = new THREE.CircleGeometry(spec.r * 0.68, 18);
    batcher.addTRS(outerCoreGeo, engineOuterCoreMat, spec.x, spec.y, 152.2);
    outerCoreGeo.dispose();

    const innerCoreGeo = new THREE.CircleGeometry(spec.r * 0.32, 16);
    batcher.addTRS(innerCoreGeo, engineInnerCoreMat, spec.x, spec.y, 152.5);
    innerCoreGeo.dispose();

    // Tight, understated electric-cyan nozzle glow halo
    const flareMat = new THREE.SpriteMaterial({
      map: engineGlowTex,
      color: 0x62cbff,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.34,
    });
    const flare = new THREE.Sprite(flareMat);
    flare.position.set(spec.x, spec.y, 158.8);
    const baseScale = spec.r * 1.85;
    flare.scale.set(baseScale, baseScale, 1);
    group.add(flare);
    engineFlareSprites.push({ sprite: flare, baseScale });

    // Multi-layered coaxial Mach ion plumes: outer electric sheath + crisp inner Mach-diamond jet
    const outerPlumeGeo = new THREE.CylinderGeometry(spec.r * 0.58, spec.r * 0.055, 1, 16, 1, true);
    outerPlumeGeo.translate(0, -0.5, 0);
    outerPlumeGeo.rotateX(-Math.PI * 0.5);
    const outerPlume = new THREE.Mesh(outerPlumeGeo, outerPlumeMat);
    outerPlume.position.set(spec.x, spec.y, 154.6);
    outerPlume.scale.set(1, 1, spec.plumeLen);
    group.add(outerPlume);

    const innerPlumeGeo = new THREE.CylinderGeometry(spec.r * 0.28, spec.r * 0.03, 1, 12, 1, true);
    innerPlumeGeo.translate(0, -0.5, 0);
    innerPlumeGeo.rotateX(-Math.PI * 0.5);
    const innerPlume = new THREE.Mesh(innerPlumeGeo, innerPlumeMat);
    innerPlume.position.set(spec.x, spec.y, 154.2);
    innerPlume.scale.set(1, 1, spec.plumeLen * 0.68);
    group.add(innerPlume);

    enginePlumes.push({ outer: outerPlume, inner: innerPlume, baseLen: spec.plumeLen });
  }

  // --- 8. Subtle ILM Practical-Model Hull Floodlight Emitters & Glints ---
  const floodHousingGeo = new THREE.BoxGeometry(1.1, 0.7, 1.4);
  const floodLensGeo = new THREE.BoxGeometry(0.85, 0.42, 0.4);
  const floodlightTex = createGlowSpriteTexture(
    'rgba(255, 250, 236, 0.92)',
    'rgba(255, 232, 188, 0.42)',
    'rgba(210, 228, 255, 0.04)'
  );

  const floodSpecs: Array<{ pos: [number, number, number]; color: number; scale: number; opacity: number }> = [
    // Bridge citadel uplighting & brow glints
    { pos: [-11.8, 33.4, 89], color: 0xfff0d6, scale: 5.4, opacity: 0.34 },
    { pos: [11.8, 33.4, 89], color: 0xfff0d6, scale: 5.4, opacity: 0.34 },
    { pos: [0, 52.8, 81.2], color: 0xdcf0ff, scale: 5.0, opacity: 0.30 },
    // Dorsal reactor spine & bow hull grazing floodlights
    { pos: [-5.6, 21.8, -10], color: 0xfff0d6, scale: 4.6, opacity: 0.28 },
    { pos: [5.6, 21.8, -10], color: 0xfff0d6, scale: 4.6, opacity: 0.28 },
    { pos: [-8.2, 8.8, -124], color: 0xe6f2ff, scale: 4.4, opacity: 0.28 },
    { pos: [8.2, 8.8, -124], color: 0xe6f2ff, scale: 4.4, opacity: 0.28 },
    // Broadside hangar brow inspection glints
    { pos: [37.4, -0.2, 22], color: 0xffe4b4, scale: 5.2, opacity: 0.34 },
    { pos: [39.8, -0.2, 66], color: 0xffe4b4, scale: 5.2, opacity: 0.34 },
    { pos: [-37.4, -0.2, 22], color: 0xffe4b4, scale: 5.2, opacity: 0.34 },
    { pos: [-39.8, -0.2, 66], color: 0xffe4b4, scale: 5.2, opacity: 0.34 },
  ];

  for (let i = 0; i < floodSpecs.length; i++) {
    const fl = floodSpecs[i];
    batcher.addTRS(floodHousingGeo, cowlMetalMat, fl.pos[0], fl.pos[1], fl.pos[2]);
    batcher.addTRS(floodLensGeo, floodlightMat, fl.pos[0], fl.pos[1] + 0.15, fl.pos[2] - 0.55);

    const fMat = new THREE.SpriteMaterial({
      map: floodlightTex,
      color: fl.color,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: fl.opacity,
    });
    const glint = new THREE.Sprite(fMat);
    glint.position.set(fl.pos[0], fl.pos[1] + 0.3, fl.pos[2] - 0.4);
    glint.scale.set(fl.scale, fl.scale, 1);
    group.add(glint);
  }
  floodHousingGeo.dispose();
  floodLensGeo.dispose();

  // Finalize all static dreadnought architecture into merged per-material draw-call batches!
  batcher.build(group, receiveShadowMats);

  // --- 9. Crisp Pinpoint Aviation Navigation Strobes ---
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
    { pos: [-7.0, 82, 94.5], color: 0xeaf4ff, phase: 0.4, period: 2.3, scale: 5.4 }, // Port comms spire white
    { pos: [7.0, 82, 94.5], color: 0xeaf4ff, phase: 1.55, period: 2.3, scale: 5.4 }, // Starboard comms spire white
    { pos: [0, 85, 98.4], color: 0xff5a4a, phase: 0.85, period: 2.3, scale: 5.0 },   // Dorsal mast apex beacon
    { pos: [0, 2.5, -168], color: 0xffbc52, phase: 0.2, period: 1.5, scale: 5.5 },   // Prow beacon amber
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

  // --- 10. Hull Damage Flicker, Plasma Fire & Smoke Glow Nodes (active when hullRatio < 0.7) ---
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

    outerPlumeMat.uniforms.uTime.value = time;
    outerPlumeMat.uniforms.uIntensity.value = engineIntensity;
    innerPlumeMat.uniforms.uTime.value = time;
    innerPlumeMat.uniforms.uIntensity.value = engineIntensity;

    for (let i = 0; i < enginePlumes.length; i++) {
      const ep = enginePlumes[i];
      const throb = 1.0 + Math.sin(time * 7.5 + i * 1.1) * 0.045;
      const dynLen = ep.baseLen * throb * (0.82 + 0.18 * engineIntensity);
      ep.outer.scale.set(1, 1, dynLen);
      ep.inner.scale.set(1, 1, dynLen * 0.68);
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
