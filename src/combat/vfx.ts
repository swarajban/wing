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

const MAX_FLASHES = 24;
const MAX_FIREBALLS = 40;
const MAX_SHOCKWAVES = 24;
const MAX_TRAILS = 150;
const MAX_SPARKS = 280;

export class VFXSystem {
  private readonly root = new THREE.Group();
  private readonly sphereGeo = new THREE.SphereGeometry(1, 14, 12);
  private readonly torusGeo = new THREE.TorusGeometry(1, 0.085, 8, 28);
  private readonly sparkGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly puffTexture: THREE.Texture;

  private readonly flashes: FlashParticle[] = [];
  private readonly fireballs: FireballParticle[] = [];
  private readonly shockwaves: ShockwaveParticle[] = [];
  private readonly trails: TrailSprite[] = [];

  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkInstance[] = [];
  private sparkCursor = 0;
  private trailCursor = 0;

  // Scratch math objects to avoid per-frame allocations
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly unitZ = new THREE.Vector3(0, 0, 1);
  private readonly hiddenMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(scene: THREE.Scene) {
    this.root.name = 'VFXRoot';
    scene.add(this.root);

    this.puffTexture = this.createRadialGlowTexture();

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

    // Pool missile trail sprites
    for (let i = 0; i < MAX_TRAILS; i++) {
      const material = new THREE.SpriteMaterial({
        map: this.puffTexture,
        color: 0x8beeff,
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

  public spawnMissileTrail(pos: THREE.Vector3, color = 0x7ce8ff): void {
    // Subtle random jitter for fluffy continuous exhaust ribbon
    this.tmpPos.set(
      pos.x + (Math.random() - 0.5) * 0.5,
      pos.y + (Math.random() - 0.5) * 0.5,
      pos.z + (Math.random() - 0.5) * 0.5,
    );
    this.activateTrail(
      this.tmpPos,
      color,
      1.55 + Math.random() * 0.65,
      5.4 + Math.random() * 1.8,
      0.42 + Math.random() * 0.18,
      0.62,
      (Math.random() - 0.5) * 3,
      (Math.random() - 0.5) * 3,
      (Math.random() - 0.5) * 3,
    );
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

    // Update missile trail sprites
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
    for (const tr of this.trails) {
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
}
