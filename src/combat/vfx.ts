import * as THREE from 'three';

interface FlashParticle {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
}

interface FireballParticle {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  velocity: THREE.Vector3;
}

interface ShockwaveParticle {
  mesh: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
}

interface TrailSprite {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  velocity: THREE.Vector3;
}

interface SparkInstance {
  active: boolean;
  age: number;
  lifetime: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  length: number;
  thickness: number;
  drag: number;
  baseColor: THREE.Color;
}

interface DeflectRingParticle {
  group: THREE.Group;
  outerMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  spinSpeed: number;
}

interface EmpBeamEffect {
  group: THREE.Group;
  coreMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  outerMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  arcLine: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  arcPositions: Float32Array;
  active: boolean;
  age: number;
  lifetime: number;
  length: number;
}

const MAX_FLASHES = 24;
const MAX_FIREBALLS = 48;
const MAX_SHOCKWAVES = 24;
const MAX_TRAILS = 150;
const MAX_SMOKE_TRAILS = 240;
const MAX_SPARKS = 360;
const MAX_DEFLECT_RINGS = 8;
const MAX_EMP_BEAMS = 6;
const EMP_ARC_SEGMENTS = 14;

export class VFXSystem {
  private readonly root = new THREE.Group();
  private readonly sphereGeo = new THREE.SphereGeometry(1, 14, 12);
  private readonly torusGeo = new THREE.TorusGeometry(1, 0.085, 8, 28);
  private readonly hexRingGeo = new THREE.TorusGeometry(1, 0.095, 6, 6);
  private readonly beamCoreGeo = new THREE.CylinderGeometry(0.18, 0.18, 1, 6, 1, true);
  private readonly beamOuterGeo = new THREE.CylinderGeometry(0.62, 0.62, 1, 8, 1, true);
  private readonly sparkGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly puffTexture: THREE.Texture;
  private readonly smokeTexture: THREE.Texture;

  private readonly flashes: FlashParticle[] = [];
  private readonly fireballs: FireballParticle[] = [];
  private readonly shockwaves: ShockwaveParticle[] = [];
  private readonly trails: TrailSprite[] = [];
  private readonly smokeTrails: TrailSprite[] = [];
  private readonly deflectRings: DeflectRingParticle[] = [];
  private readonly empBeams: EmpBeamEffect[] = [];

  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkInstance[] = [];
  private sparkCursor = 0;
  private trailCursor = 0;
  private smokeTrailCursor = 0;

  // Scratch math objects to avoid per-frame allocations
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly unitY = new THREE.Vector3(0, 1, 0);
  private readonly unitZ = new THREE.Vector3(0, 0, 1);
  private readonly hiddenMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    this.root.name = 'VFXRoot';
    scene.add(this.root);

    this.puffTexture = this.createRadialGlowTexture();
    this.smokeTexture = this.createSmokePuffTexture();

    // Pool flash spheres
    for (let i = 0; i < MAX_FLASHES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sphereGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.flashes.push({
        mesh,
        active: false,
        age: 0,
        lifetime: 0.2,
        startScale: 1,
        endScale: 5,
      });
    }

    // Pool fireball shells
    for (let i = 0; i < MAX_FIREBALLS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff6b2b,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sphereGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.fireballs.push({
        mesh,
        active: false,
        age: 0,
        lifetime: 0.7,
        startScale: 1,
        endScale: 10,
        baseOpacity: 0.85,
        velocity: new THREE.Vector3(),
      });
    }

    // Pool shockwave rings
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffb36b,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.torusGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.shockwaves.push({
        mesh,
        active: false,
        age: 0,
        lifetime: 0.65,
        startScale: 1,
        endScale: 18,
        baseOpacity: 0.9,
      });
    }

    // Pool additive glow trail sprites (explosions & rocket engine cores)
    for (let i = 0; i < MAX_TRAILS; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.puffTexture,
        color: 0xffb35c,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      this.root.add(sprite);
      this.trails.push({
        sprite,
        material,
        active: false,
        age: 0,
        lifetime: 0.5,
        startScale: 2,
        endScale: 6,
        baseOpacity: 0.65,
        velocity: new THREE.Vector3(),
      });
    }

    // Pool high-contrast billowing smoke trail sprites (pops against both space & sunlit ocean!)
    for (let i = 0; i < MAX_SMOKE_TRAILS; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.smokeTexture,
        color: 0xfff0d8,
        transparent: true,
        opacity: 0,
        blending: THREE.NormalBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      this.root.add(sprite);
      this.smokeTrails.push({
        sprite,
        material,
        active: false,
        age: 0,
        lifetime: 0.95,
        startScale: 2.2,
        endScale: 7.5,
        baseOpacity: 0.85,
        velocity: new THREE.Vector3(),
      });
    }

    // Single draw-call instanced debris & impact sparks
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(this.sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const black = new THREE.Color(0x000000);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, this.hiddenMat);
      this.sparkMesh.setColorAt(i, black);
      this.sparks.push({
        active: false,
        age: 0,
        lifetime: 0.6,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        length: 2.5,
        thickness: 0.22,
        drag: 1.8,
        baseColor: new THREE.Color(0xffb454),
      });
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.sparkMesh);

    // Pool hexagonal Perfect Deflect shock-rings
    for (let i = 0; i < MAX_DEFLECT_RINGS; i++) {
      const group = new THREE.Group();
      const outerMat = new THREE.MeshBasicMaterial({
        color: 0x3ef5ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const innerMat = new THREE.MeshBasicMaterial({
        color: 0xe6ffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const hexRing = new THREE.Mesh(this.hexRingGeo, outerMat);
      const innerRing = new THREE.Mesh(this.torusGeo, innerMat);
      innerRing.scale.setScalar(0.76);
      group.add(hexRing);
      group.add(innerRing);
      group.visible = false;
      group.frustumCulled = false;
      this.root.add(group);
      this.deflectRings.push({
        group,
        outerMat,
        innerMat,
        active: false,
        age: 0,
        lifetime: 0.42,
        startScale: 1.8,
        endScale: 15.5,
        spinSpeed: 2.2,
      });
    }

    // Pool piercing EMP rail-lance beams with crackling lightning arc
    for (let i = 0; i < MAX_EMP_BEAMS; i++) {
      const group = new THREE.Group();
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const outerMat = new THREE.MeshBasicMaterial({
        color: 0x38efff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const coreMesh = new THREE.Mesh(this.beamCoreGeo, coreMat);
      const outerMesh = new THREE.Mesh(this.beamOuterGeo, outerMat);
      coreMesh.frustumCulled = false;
      outerMesh.frustumCulled = false;

      const arcPositions = new Float32Array((EMP_ARC_SEGMENTS + 1) * 3);
      const arcGeo = new THREE.BufferGeometry();
      arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPositions, 3));
      const arcMat = new THREE.LineBasicMaterial({
        color: 0x9ef8ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const arcLine = new THREE.Line(arcGeo, arcMat);
      arcLine.frustumCulled = false;

      group.add(outerMesh);
      group.add(coreMesh);
      group.add(arcLine);
      group.visible = false;
      group.frustumCulled = false;
      this.root.add(group);
      this.empBeams.push({
        group,
        coreMesh,
        outerMesh,
        arcLine,
        arcPositions,
        active: false,
        age: 0,
        lifetime: 0.28,
        length: 1,
      });
    }
  }

  public spawnExplosion(pos: THREE.Vector3, scale = 1, color = 0xff6b2b): void {
    const s = Math.max(0.35, scale);

    // 1. Blinding white-hot flash sphere
    this.activateFlash(pos, 0xffffff, 1.4 * s, 9.5 * s, 0.19 + s * 0.03);

    // 2. Inner hot plasma core + outer glowing fiery fireball
    this.activateFireball(
      pos,
      0xfff1c4,
      1.2 * s,
      8.2 * s,
      0.42 + s * 0.08,
      0.92,
    );
    this.activateFireball(
      pos,
      color,
      1.8 * s,
      13.5 * s,
      0.68 + s * 0.14,
      0.78,
    );

    // Secondary offset plume for organic cinematic depth
    this.tmpPos.set(
      pos.x + (Math.random() - 0.5) * 2.2 * s,
      pos.y + (Math.random() - 0.5) * 2.2 * s,
      pos.z + (Math.random() - 0.5) * 2.2 * s,
    );
    this.activateFireball(
      this.tmpPos,
      color,
      1.4 * s,
      10.8 * s,
      0.62 + s * 0.12,
      0.56,
    );

    // 3. Expanding horizontal glowing shockwave torus ring
    this.activateShockwave(pos, color, 1.4 * s, 22 * s, 0.58 + s * 0.12, 0.92);

    // 4. 14-22 flying glowing debris sparks with additive blending
    const sparkCount = Math.min(22, Math.max(14, Math.round(14 + s * 5)));
    for (let i = 0; i < sparkCount; i++) {
      this.randomUnitVector(this.tmpDir);
      const speed = (28 + Math.random() * 68) * Math.sqrt(s);
      const sparkColor = i % 3 === 0 ? 0xfff3c8 : color;
      this.activateSpark(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        (2.4 + Math.random() * 3.8) * Math.min(2.0, s),
        (0.2 + Math.random() * 0.24) * Math.min(1.8, s),
        0.48 + Math.random() * 0.52,
        1.55,
        sparkColor,
      );
    }

    // Glowing plasma clouds lingering briefly
    const puffCount = Math.min(6, Math.max(3, Math.round(3 * s)));
    for (let i = 0; i < puffCount; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, (1.5 + Math.random() * 3) * s);
      this.activateTrail(
        this.tmpPos,
        color,
        4.2 * s,
        11.5 * s,
        0.55 + Math.random() * 0.28,
        0.52,
        this.tmpDir.x * 9 * s,
        this.tmpDir.y * 9 * s,
        this.tmpDir.z * 9 * s,
      );
    }
  }

  public spawnImpactSparks(pos: THREE.Vector3, color = 0x62efff, count = 10): void {
    const n = Math.max(4, Math.min(24, count));

    // Tiny crisp flash pop on hit
    this.activateFlash(pos, color, 0.65, 3.2, 0.11);

    for (let i = 0; i < n; i++) {
      this.randomUnitVector(this.tmpDir);
      const speed = 22 + Math.random() * 52;
      const col = i % 4 === 0 ? 0xffffff : color;
      this.activateSpark(
        pos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        1.4 + Math.random() * 2.1,
        0.14 + Math.random() * 0.12,
        0.22 + Math.random() * 0.24,
        2.6,
        col,
      );
    }
  }

  public spawnMissileTrail(pos: THREE.Vector3, color = 0xfff0d6): void {
    // Rich billowing smoke cloud (pops vividly against BOTH deep space & bright sunlit ocean!)
    this.tmpPos.set(
      pos.x + (Math.random() - 0.5) * 0.7,
      pos.y + (Math.random() - 0.5) * 0.7,
      pos.z + (Math.random() - 0.5) * 0.7,
    );
    this.activateSmokeTrail(
      this.tmpPos,
      color,
      2.2 + Math.random() * 0.55,
      7.5 + Math.random() * 1.4,
      0.88 + Math.random() * 0.16,
      0.86,
      (Math.random() - 0.5) * 4.5,
      (Math.random() - 0.5) * 4.5,
      (Math.random() - 0.5) * 4.5,
    );

    // Hot luminous rocket-core glow puff right along the exhaust spine
    const coreColor = color === 0xfff0d6 || color === 0xffe6b8 ? 0xff8c24 : color;
    this.activateTrail(
      pos,
      coreColor,
      2.05 + Math.random() * 0.4,
      4.8 + Math.random() * 1.1,
      0.26 + Math.random() * 0.08,
      0.78,
      (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 2.5,
      (Math.random() - 0.5) * 2.5,
    );
  }

  public spawnDeflectRing(pos: THREE.Vector3, forward: THREE.Vector3): void {
    let slot = this.deflectRings.find((r) => !r.active);
    if (!slot) {
      slot = this.deflectRings[0];
      for (let i = 1; i < this.deflectRings.length; i++) {
        if (this.deflectRings[i].age > slot.age) slot = this.deflectRings[i];
      }
    }

    this.tmpDir.copy(forward);
    if (this.tmpDir.lengthSq() < 0.0001) {
      this.tmpDir.set(0, 0, -1);
    } else {
      this.tmpDir.normalize();
    }

    this.tmpPos.copy(pos).addScaledVector(this.tmpDir, 2.8);

    slot.active = true;
    slot.age = 0;
    slot.lifetime = 0.42;
    slot.startScale = 1.9;
    slot.endScale = 15.5;
    slot.spinSpeed = (Math.random() < 0.5 ? -1 : 1) * 2.4;
    slot.group.position.copy(this.tmpPos);
    slot.group.quaternion.setFromUnitVectors(this.unitZ, this.tmpDir);
    slot.group.scale.setScalar(slot.startScale);
    slot.outerMat.opacity = 0.96;
    slot.innerMat.opacity = 0.92;
    slot.group.visible = true;

    // Bright cyan shield flash + radial sparks
    this.activateFlash(this.tmpPos, 0x70f8ff, 1.2, 6.2, 0.16);
    for (let i = 0; i < 12; i++) {
      this.randomUnitVector(this.tmpDir);
      const speed = 26 + Math.random() * 48;
      this.activateSpark(
        this.tmpPos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        1.6 + Math.random() * 2.2,
        0.16,
        0.22 + Math.random() * 0.18,
        2.4,
        i % 3 === 0 ? 0xffffff : 0x3ef5ff,
      );
    }
  }

  public spawnEmpBeam(start: THREE.Vector3, end: THREE.Vector3): void {
    let slot = this.empBeams.find((b) => !b.active);
    if (!slot) {
      slot = this.empBeams[0];
      for (let i = 1; i < this.empBeams.length; i++) {
        if (this.empBeams[i].age > slot.age) slot = this.empBeams[i];
      }
    }

    this.tmpDir.subVectors(end, start);
    const len = Math.max(1, this.tmpDir.length());
    this.tmpDir.multiplyScalar(1 / len);

    this.tmpPos.addVectors(start, end).multiplyScalar(0.5);

    slot.active = true;
    slot.age = 0;
    slot.lifetime = 0.28;
    slot.length = len;
    slot.group.position.copy(this.tmpPos);
    slot.group.quaternion.setFromUnitVectors(this.unitY, this.tmpDir);

    slot.coreMesh.scale.set(1, len, 1);
    slot.outerMesh.scale.set(1, len, 1);
    slot.coreMesh.material.opacity = 0.98;
    slot.outerMesh.material.opacity = 0.86;
    slot.arcLine.material.opacity = 0.95;
    this.jitterEmpArc(slot, 1.0);
    slot.group.visible = true;

    // Vivid muzzle pop & electric-cyan impact burst
    this.activateFlash(start, 0x7ef8ff, 0.9, 4.2, 0.14);
    this.activateFlash(end, 0xffffff, 1.4, 7.8, 0.2);
    this.activateShockwave(end, 0x38efff, 1.2, 16, 0.36, 0.9);
    this.spawnStunSparks(end);
  }

  public spawnStunSparks(pos: THREE.Vector3): void {
    this.activateFlash(pos, 0x56eeff, 0.45, 2.6, 0.09);

    for (let i = 0; i < 7; i++) {
      this.randomUnitVector(this.tmpDir);
      this.tmpPos.copy(pos).addScaledVector(this.tmpDir, 1.6 + Math.random() * 2.8);
      this.randomUnitVector(this.tmpDir);
      const speed = 18 + Math.random() * 34;
      const col = i % 3 === 0 ? 0xffffff : i % 2 === 0 ? 0x3ef2ff : 0x5ea6ff;
      this.activateSpark(
        this.tmpPos,
        this.tmpDir.x * speed,
        this.tmpDir.y * speed,
        this.tmpDir.z * speed,
        1.9 + Math.random() * 2.4,
        0.13 + Math.random() * 0.09,
        0.13 + Math.random() * 0.11,
        3.4,
        col,
      );
    }
  }

  public update(dt: number): void {
    const step = Math.min(dt, 0.05);

    // Update flashes
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i];
      if (!f.active) continue;
      f.age += step;
      const t = f.age / f.lifetime;
      if (t >= 1) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - (1 - t) * (1 - t);
      const s = f.startScale + (f.endScale - f.startScale) * easeOut;
      f.mesh.scale.setScalar(s);
      f.mesh.material.opacity = (1 - t) * (1 - t);
    }

    // Update fireballs
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
      fb.age += step;
      const t = fb.age / fb.lifetime;
      if (t >= 1) {
        fb.active = false;
        fb.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.4);
      const s = fb.startScale + (fb.endScale - fb.startScale) * easeOut;
      fb.mesh.scale.setScalar(s);
      fb.mesh.position.addScaledVector(fb.velocity, step);
      fb.mesh.material.opacity = fb.baseOpacity * Math.pow(1 - t, 1.5);
    }

    // Update shockwaves
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += step;
      const t = sw.age / sw.lifetime;
      if (t >= 1) {
        sw.active = false;
        sw.mesh.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.2);
      const s = sw.startScale + (sw.endScale - sw.startScale) * easeOut;
      // Thin out vertically as the shockwave expands
      sw.mesh.scale.set(s, s, Math.max(0.25, s * (1 - t * 0.65)));
      sw.mesh.material.opacity = sw.baseOpacity * Math.pow(1 - t, 1.7);
    }

    // Update Perfect Deflect hexagonal shock-rings
    for (let i = 0; i < this.deflectRings.length; i++) {
      const dr = this.deflectRings[i];
      if (!dr.active) continue;
      dr.age += step;
      const t = dr.age / dr.lifetime;
      if (t >= 1) {
        dr.active = false;
        dr.group.visible = false;
        continue;
      }
      const easeOut = 1 - Math.pow(1 - t, 2.6);
      const s = dr.startScale + (dr.endScale - dr.startScale) * easeOut;
      dr.group.scale.set(s, s, Math.max(0.3, s * (1 - t * 0.55)));
      dr.group.rotateZ(dr.spinSpeed * step);
      const fade = Math.pow(1 - t, 1.6);
      dr.outerMat.opacity = 0.96 * fade;
      dr.innerMat.opacity = 0.92 * fade * (1 - t * 0.35);
    }

    // Update EMP rail-lance beams
    for (let i = 0; i < this.empBeams.length; i++) {
      const b = this.empBeams[i];
      if (!b.active) continue;
      b.age += step;
      const t = b.age / b.lifetime;
      if (t >= 1) {
        b.active = false;
        b.group.visible = false;
        continue;
      }
      const fade = Math.pow(1 - t, 1.45);
      const radiusScale = Math.max(0.15, 1.15 - t * 0.9);
      b.coreMesh.scale.set(radiusScale, b.length, radiusScale);
      b.outerMesh.scale.set(radiusScale * 1.25, b.length, radiusScale * 1.25);
      b.coreMesh.material.opacity = 0.98 * fade;
      b.outerMesh.material.opacity = 0.85 * fade;
      b.arcLine.material.opacity = 0.95 * fade;
      this.jitterEmpArc(b, fade);
    }

    // Update additive glow trail sprites
    for (let i = 0; i < this.trails.length; i++) {
      const tr = this.trails[i];
      if (!tr.active) continue;
      tr.age += step;
      const t = tr.age / tr.lifetime;
      if (t >= 1) {
        tr.active = false;
        tr.sprite.visible = false;
        continue;
      }
      tr.sprite.position.addScaledVector(tr.velocity, step);
      const s = tr.startScale + (tr.endScale - tr.startScale) * t;
      tr.sprite.scale.set(s, s, 1);
      tr.material.opacity = tr.baseOpacity * (1 - t) * (1 - t);
    }

    // Update billowing high-contrast smoke trail sprites
    for (let i = 0; i < this.smokeTrails.length; i++) {
      const tr = this.smokeTrails[i];
      if (!tr.active) continue;
      tr.age += step;
      const t = tr.age / tr.lifetime;
      if (t >= 1) {
        tr.active = false;
        tr.sprite.visible = false;
        continue;
      }
      tr.sprite.position.addScaledVector(tr.velocity, step);
      const easeOut = 1 - Math.pow(1 - t, 1.8);
      const s = tr.startScale + (tr.endScale - tr.startScale) * easeOut;
      tr.sprite.scale.set(s, s, 1);
      // Stay bold early, then dissipate smoothly into the sky
      tr.material.opacity = tr.baseOpacity * Math.pow(1 - t, 1.45);
    }

    // Update instanced sparks
    let anySparkDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;
      anySparkDirty = true;

      sp.age += step;
      const t = sp.age / sp.lifetime;
      if (t >= 1) {
        sp.active = false;
        this.sparkMesh.setMatrixAt(i, this.hiddenMat);
        this.tmpColor.setRGB(0, 0, 0);
        this.sparkMesh.setColorAt(i, this.tmpColor);
        continue;
      }

      const damping = Math.exp(-sp.drag * step);
      sp.velocity.multiplyScalar(damping);
      sp.position.addScaledVector(sp.velocity, step);

      const fade = (1 - t) * (1 - t);
      const speedLen = sp.velocity.length();
      if (speedLen > 0.01) {
        this.tmpDir.copy(sp.velocity).multiplyScalar(1 / speedLen);
        this.tmpQuat.setFromUnitVectors(this.unitZ, this.tmpDir);
      } else {
        this.tmpQuat.identity();
      }

      const streakLen = Math.max(0.4, sp.length * (0.35 + 0.65 * (1 - t)));
      const thickness = Math.max(0.05, sp.thickness * (0.4 + 0.6 * (1 - t)));
      this.tmpScale.set(thickness, thickness, streakLen);
      this.tmpMat.compose(sp.position, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(i, this.tmpMat);

      this.tmpColor.copy(sp.baseColor).multiplyScalar(fade);
      this.sparkMesh.setColorAt(i, this.tmpColor);
    }

    if (anySparkDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public clear(): void {
    for (const f of this.flashes) {
      f.active = false;
      f.mesh.visible = false;
    }
    for (const fb of this.fireballs) {
      fb.active = false;
      fb.mesh.visible = false;
    }
    for (const sw of this.shockwaves) {
      sw.active = false;
      sw.mesh.visible = false;
    }
    for (const dr of this.deflectRings) {
      dr.active = false;
      dr.group.visible = false;
    }
    for (const b of this.empBeams) {
      b.active = false;
      b.group.visible = false;
    }
    for (const tr of this.trails) {
      tr.active = false;
      tr.sprite.visible = false;
    }
    for (const tr of this.smokeTrails) {
      tr.active = false;
      tr.sprite.visible = false;
    }

    this.tmpColor.setRGB(0, 0, 0);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparks[i].active = false;
      this.sparkMesh.setMatrixAt(i, this.hiddenMat);
      this.sparkMesh.setColorAt(i, this.tmpColor);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) {
      this.sparkMesh.instanceColor.needsUpdate = true;
    }
  }

  private jitterEmpArc(beam: EmpBeamEffect, intensity: number): void {
    const pos = beam.arcPositions;
    const halfLen = beam.length * 0.5;
    const amp = 2.4 * intensity;
    for (let s = 0; s <= EMP_ARC_SEGMENTS; s++) {
      const frac = s / EMP_ARC_SEGMENTS;
      const y = -halfLen + frac * beam.length;
      const edgeFade = s === 0 || s === EMP_ARC_SEGMENTS ? 0 : 1;
      pos[s * 3] = (Math.random() - 0.5) * amp * edgeFade;
      pos[s * 3 + 1] = y;
      pos[s * 3 + 2] = (Math.random() - 0.5) * amp * edgeFade;
    }
    const attr = beam.arcLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
  }

  private activateFlash(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
  ): void {
    let slot = this.flashes.find((f) => !f.active);
    if (!slot) {
      slot = this.flashes[0];
      for (let i = 1; i < this.flashes.length; i++) {
        if (this.flashes[i].age > slot.age) slot = this.flashes[i];
      }
    }
    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.mesh.position.copy(pos);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.material.color.setHex(color);
    slot.mesh.material.opacity = 1;
    slot.mesh.visible = true;
  }

  private activateFireball(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
  ): void {
    let slot = this.fireballs.find((f) => !f.active);
    if (!slot) {
      slot = this.fireballs[0];
      for (let i = 1; i < this.fireballs.length; i++) {
        if (this.fireballs[i].age > slot.age) slot = this.fireballs[i];
      }
    }
    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.velocity.set(
      (Math.random() - 0.5) * 4,
      (Math.random() - 0.5) * 4,
      (Math.random() - 0.5) * 4,
    );
    slot.mesh.position.copy(pos);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.material.color.setHex(color);
    slot.mesh.material.opacity = baseOpacity;
    slot.mesh.visible = true;
  }

  private activateShockwave(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
  ): void {
    let slot = this.shockwaves.find((sw) => !sw.active);
    if (!slot) {
      slot = this.shockwaves[0];
      for (let i = 1; i < this.shockwaves.length; i++) {
        if (this.shockwaves[i].age > slot.age) slot = this.shockwaves[i];
      }
    }
    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.mesh.position.copy(pos);
    // Horizontal shockwave ring with slight organic tilt so it always reads in 3D
    slot.mesh.rotation.set(
      Math.PI * 0.5 + (Math.random() - 0.5) * 0.45,
      (Math.random() - 0.5) * 0.45,
      Math.random() * Math.PI * 2,
    );
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.material.color.setHex(color);
    slot.mesh.material.opacity = baseOpacity;
    slot.mesh.visible = true;
  }

  private activateTrail(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
    vx: number,
    vy: number,
    vz: number,
  ): void {
    const slot = this.trails[this.trailCursor];
    this.trailCursor = (this.trailCursor + 1) % MAX_TRAILS;

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.velocity.set(vx, vy, vz);
    slot.sprite.position.copy(pos);
    slot.sprite.scale.set(startScale, startScale, 1);
    slot.material.color.setHex(color);
    slot.material.opacity = baseOpacity;
    slot.sprite.visible = true;
  }

  private activateSmokeTrail(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    lifetime: number,
    baseOpacity: number,
    vx: number,
    vy: number,
    vz: number,
  ): void {
    const slot = this.smokeTrails[this.smokeTrailCursor];
    this.smokeTrailCursor = (this.smokeTrailCursor + 1) % MAX_SMOKE_TRAILS;

    slot.active = true;
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.baseOpacity = baseOpacity;
    slot.velocity.set(vx, vy, vz);
    slot.sprite.position.copy(pos);
    slot.sprite.scale.set(startScale, startScale, 1);
    slot.material.color.setHex(color);
    slot.material.opacity = baseOpacity;
    slot.sprite.visible = true;
  }

  private activateSpark(
    pos: THREE.Vector3,
    vx: number,
    vy: number,
    vz: number,
    length: number,
    thickness: number,
    lifetime: number,
    drag: number,
    colorHex: number,
  ): void {
    const idx = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

    const sp = this.sparks[idx];
    sp.active = true;
    sp.age = 0;
    sp.lifetime = lifetime;
    sp.position.copy(pos);
    sp.velocity.set(vx, vy, vz);
    sp.length = length;
    sp.thickness = thickness;
    sp.drag = drag;
    sp.baseColor.setHex(colorHex);
  }

  private randomUnitVector(target: THREE.Vector3): THREE.Vector3 {
    const u = Math.random();
    const v = Math.random();
    const theta = u * 2.0 * Math.PI;
    const phi = Math.acos(2.0 * v - 1.0);
    const sinPhi = Math.sin(phi);
    return target.set(
      sinPhi * Math.cos(theta),
      sinPhi * Math.sin(theta),
      Math.cos(phi),
    );
  }

  private createRadialGlowTexture(): THREE.Texture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.28, 'rgba(235, 250, 255, 0.78)');
      grad.addColorStop(0.62, 'rgba(180, 225, 255, 0.28)');
      grad.addColorStop(1.0, 'rgba(120, 190, 255, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }

  private createSmokePuffTexture(): THREE.Texture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const half = size * 0.5;
      // Billowing dense rocket smoke puff: opaque warm core with soft feathered edges
      const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.96)');
      grad.addColorStop(0.35, 'rgba(255, 248, 238, 0.86)');
      grad.addColorStop(0.68, 'rgba(240, 232, 220, 0.44)');
      grad.addColorStop(1.0, 'rgba(220, 214, 205, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }
}
