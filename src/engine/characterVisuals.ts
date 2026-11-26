import * as THREE from 'three';
import { CollisionWorld, RayHit } from './collisionWorld';
import { MovementEvent, PlayerController } from './playerController';
import { clamp, damp, lerp, setVec3, vec3 } from './math';

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  maxScale: number;
  active: boolean;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  active: boolean;
}

const TRAIL_POINTS = 28;
const MAX_RINGS = 16;
const MAX_SPARKS = 44;

export class CharacterVisuals {
  public readonly root = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly dashBarMesh: THREE.Mesh;
  private readonly dashBarMat: THREE.MeshBasicMaterial;
  private readonly shadowMesh: THREE.Mesh;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  // Dual speed ribbons
  private readonly trailLeftGeo: THREE.BufferGeometry;
  private readonly trailRightGeo: THREE.BufferGeometry;
  private readonly trailMat: THREE.MeshBasicMaterial;
  private readonly trailLeftPts: THREE.Vector3[] = [];
  private readonly trailRightPts: THREE.Vector3[] = [];
  private trailTimer = 0;

  // Pooled shockwave rings & slide/dash sparks
  private readonly rings: ShockRing[] = [];
  private readonly sparks: SparkParticle[] = [];
  private sparkSpawnAccum = 0;

  // Spring-damped squash/stretch & posture state
  private squashY = 1.0;
  private squashVel = 0;
  private leanPitch = 0;
  private leanRoll = 0;
  private diveSpin = 0;
  private prevDashReady = true;
  private dashPulse = 0;

  private readonly _rayOrigin = vec3();
  private readonly _rayDown = vec3(0, -1, 0);
  private readonly _rayHit: RayHit = {
    hit: false,
    dist: 0,
    point: vec3(),
    normal: vec3(0, 1, 0),
    surface: 'ground',
  };
  private readonly _upVec = new THREE.Vector3(0, 1, 0);
  private readonly _tmpNorm = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();
  private readonly _tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    // =========================================================================
    // 1. CLEAN GREYBOX KINETIC CHARACTER DUMMY
    // =========================================================================
    this.root.add(this.bodyPivot);

    const bodyMat = new THREE.MeshLambertMaterial({ color: 0x2a323d });
    const accentMat = new THREE.MeshLambertMaterial({ color: 0x4b5869 });
    const visorMat = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });

    // Main capsule torso
    const torsoGeo = new THREE.CapsuleGeometry(0.38, 0.96, 8, 16);
    const torso = new THREE.Mesh(torsoGeo, bodyMat);
    torso.position.y = 0.90;
    torso.castShadow = true;
    this.bodyPivot.add(torso);

    // Directional visor on front (-Z in local space)
    const visorGeo = new THREE.BoxGeometry(0.50, 0.16, 0.22);
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.38, -0.29);
    this.bodyPivot.add(visor);

    // Shoulder/hip belt ring for clean rotation readability
    const beltGeo = new THREE.CylinderGeometry(0.41, 0.41, 0.13, 14);
    const belt = new THREE.Mesh(beltGeo, accentMat);
    belt.position.y = 0.86;
    this.bodyPivot.add(belt);

    // Diegetic Back-Mounted Dash-Ready Core (glows bright cyan when ready, fills smoothly on cooldown!)
    const packFrameGeo = new THREE.BoxGeometry(0.32, 0.48, 0.14);
    const packFrame = new THREE.Mesh(packFrameGeo, accentMat);
    packFrame.position.set(0, 1.06, 0.36);
    this.bodyPivot.add(packFrame);

    const dashBarGeo = new THREE.BoxGeometry(0.20, 0.36, 0.08);
    this.dashBarMat = new THREE.MeshBasicMaterial({ color: 0x38e8ff });
    this.dashBarMesh = new THREE.Mesh(dashBarGeo, this.dashBarMat);
    this.dashBarMesh.position.set(0, 1.06, 0.42);
    this.bodyPivot.add(this.dashBarMesh);

    scene.add(this.root);

    // =========================================================================
    // 2. GROUNDED CONTACT SHADOW DISC (Essential for 3D bhop & platforming!)
    // =========================================================================
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 64;
    shadowCanvas.height = 64;
    const sctx = shadowCanvas.getContext('2d')!;
    const grad = sctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(15, 22, 32, 0.58)');
    grad.addColorStop(0.6, 'rgba(15, 22, 32, 0.25)');
    grad.addColorStop(1, 'rgba(15, 22, 32, 0.0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 64, 64);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);

    const shadowGeo = new THREE.PlaneGeometry(1.35, 1.35);
    shadowGeo.rotateX(-Math.PI * 0.5);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMat);
    scene.add(this.shadowMesh);

    // =========================================================================
    // 3. DUAL VELOCITY RIBBONS (Diegetic speed & momentum tier feedback!)
    // =========================================================================
    for (let i = 0; i < TRAIL_POINTS; i++) {
      this.trailLeftPts.push(new THREE.Vector3());
      this.trailRightPts.push(new THREE.Vector3());
    }
    this.trailMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.trailLeftGeo = this.createRibbonGeometry();
    this.trailRightGeo = this.createRibbonGeometry();
    const trailLeft = new THREE.Mesh(this.trailLeftGeo, this.trailMat);
    const trailRight = new THREE.Mesh(this.trailRightGeo, this.trailMat);
    trailLeft.frustumCulled = false;
    trailRight.frustumCulled = false;
    scene.add(trailLeft);
    scene.add(trailRight);

    // =========================================================================
    // 4. POOLED NORMAL-ALIGNED SHOCKWAVE RINGS & SPARKS
    // =========================================================================
    const ringGeo = new THREE.RingGeometry(0.68, 1.0, 28);
    ringGeo.rotateX(-Math.PI * 0.5);
    for (let i = 0; i < MAX_RINGS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.rings.push({ mesh, mat, age: 0, maxAge: 0.35, maxScale: 2.5, active: false });
    }

    const sparkGeo = new THREE.BoxGeometry(0.11, 0.11, 0.11);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
    for (let i = 0; i < MAX_SPARKS; i++) {
      const mesh = new THREE.Mesh(sparkGeo, sparkMat);
      mesh.visible = false;
      scene.add(mesh);
      this.sparks.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.3,
        active: false,
      });
    }
  }

  private createRibbonGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(TRAIL_POINTS * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    return geo;
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public resetTrails(x: number, y: number, z: number): void {
    for (let i = 0; i < TRAIL_POINTS; i++) {
      this.trailLeftPts[i].set(x, y + 0.8, z);
      this.trailRightPts[i].set(x, y + 0.8, z);
    }
    this.updateRibbonMesh(this.trailLeftGeo, this.trailLeftPts, 0.01);
    this.updateRibbonMesh(this.trailRightGeo, this.trailRightPts, 0.01);
  }

  public handleEvent(ev: MovementEvent): void {
    switch (ev.type) {
      case 'jump':
        this.squashVel += 3.8;
        this.spawnRing(ev.position, ev.normal, 0xffffff, 1.5, 0.24);
        break;
      case 'perfectBhop': {
        this.squashVel += 5.0;
        const col = ev.streak >= 4 ? 0xffc857 : 0x45e8ff;
        this.spawnRing(ev.position, ev.normal, col, 1.9 + ev.streak * 0.14, 0.28);
        this.spawnSparkBurst(ev.position, 5, 5.5);
        break;
      }
      case 'doubleJump':
        this.squashVel += 4.2;
        this.spawnRing(ev.position, { x: 0, y: 1, z: 0 }, 0x8be9fd, 1.75, 0.25);
        break;
      case 'land':
        this.squashVel -= clamp(ev.intensity * 4.5, 1.5, 5.5);
        break;
      case 'slideBurst':
        this.squashVel -= 2.6;
        this.spawnSparkBurst(ev.position, 8, 7.5);
        break;
      case 'diveStart':
        this.squashVel += 3.0;
        this.spawnRing(ev.position, { x: 0, y: 1, z: 0 }, 0xffb703, 1.8, 0.22);
        break;
      case 'slamSlope':
        this.squashVel -= 6.5;
        this.spawnRing(ev.position, ev.normal, 0xffb703, 3.8, 0.38);
        this.spawnSparkBurst(ev.position, 14, 11.0);
        break;
      case 'slamFlat':
        this.squashVel -= 7.2;
        this.spawnRing(ev.position, ev.normal, 0xff7b54, 3.4, 0.36);
        this.spawnSparkBurst(ev.position, 12, 9.5);
        break;
      case 'superBounce':
        this.squashVel += 7.5;
        this.spawnRing(ev.position, ev.normal, 0x72efdd, 3.4, 0.34);
        this.spawnSparkBurst(ev.position, 10, 9.0);
        break;
      case 'wallKick':
        this.squashVel += 4.5;
        this.spawnRing(ev.position, ev.normal, 0xff9f68, 2.2, 0.26);
        this.spawnSparkBurst(ev.position, 8, 7.0);
        break;
      case 'dash':
        this.squashVel += 3.5;
        this.spawnRing({ x: ev.position.x, y: ev.position.y + 0.9, z: ev.position.z }, ev.normal, 0x38e8ff, 2.1, 0.24);
        this.spawnSparkBurst({ x: ev.position.x, y: ev.position.y + 0.8, z: ev.position.z }, 10, 8.5);
        break;
      case 'bouncePad':
        this.squashVel += 7.0;
        this.spawnRing(ev.position, ev.normal, 0x72f29c, 3.6, 0.36);
        break;
      case 'ledgeVault':
        this.squashVel += 2.8;
        break;
    }
  }

  private spawnRing(
    pos: { x: number; y: number; z: number },
    normal: { x: number; y: number; z: number },
    colorHex: number,
    maxScale: number,
    maxAge: number
  ): void {
    const slot = this.rings.find((r) => !r.active) ?? this.rings[0];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.maxScale = maxScale;
    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = 0.85;
    slot.mesh.visible = true;
    slot.mesh.position.set(
      pos.x + normal.x * 0.06,
      pos.y + normal.y * 0.06,
      pos.z + normal.z * 0.06
    );
    this._tmpNorm.set(normal.x, normal.y, normal.z).normalize();
    this._tmpQuat.setFromUnitVectors(this._upVec, this._tmpNorm);
    slot.mesh.quaternion.copy(this._tmpQuat);
    slot.mesh.scale.setScalar(0.35);
  }

  private spawnSparkBurst(pos: { x: number; y: number; z: number }, count: number, speed: number): void {
    let spawned = 0;
    for (let i = 0; i < this.sparks.length && spawned < count; i++) {
      const sp = this.sparks[i];
      if (sp.active) continue;
      sp.active = true;
      sp.age = 0;
      sp.maxAge = 0.22 + Math.random() * 0.18;
      sp.mesh.visible = true;
      sp.mesh.position.set(
        pos.x + (Math.random() - 0.5) * 0.4,
        pos.y + 0.15 + Math.random() * 0.25,
        pos.z + (Math.random() - 0.5) * 0.4
      );
      const ang = Math.random() * Math.PI * 2;
      const r = (0.35 + Math.random() * 0.65) * speed;
      sp.vel.set(Math.cos(ang) * r, 2.2 + Math.random() * 4.5, Math.sin(ang) * r);
      sp.mesh.scale.setScalar(1);
      spawned++;
    }
  }

  public update(
    player: PlayerController,
    world: CollisionWorld,
    renderX: number,
    renderY: number,
    renderZ: number,
    dt: number
  ): void {
    // =========================================================================
    // 1. CHARACTER POSITION, SQUASH/STRETCH & KINETIC POSTURE
    // =========================================================================
    this.root.position.set(renderX, renderY, renderZ);
    this.root.rotation.y = player.facingYaw;

    // Spring-damper for squash/stretch
    const springForce = (1.0 - this.squashY) * 140 - this.squashVel * 14;
    this.squashVel += springForce * dt;
    this.squashY = clamp(this.squashY + this.squashVel * dt, 0.58, 1.42);

    const crouchRatio = player.height / 1.80;
    const finalSy = this.squashY * lerp(0.62, 1.0, clamp((crouchRatio - 0.56) / 0.44, 0, 1));
    const invXz = 1 / Math.sqrt(Math.max(0.55, this.squashY));
    this.bodyPivot.scale.set(invXz, finalSy, invXz);

    // Target kinetic lean based on movement state
    const spdNorm = clamp(player.horizSpeed / 36, 0, 1);
    let targetPitch = -spdNorm * 0.26; // Lean forward into run/bhop momentum
    let targetRoll = 0;

    if (player.isSliding) {
      // Aggressive skateboard/snowboard lean-back carve stance!
      targetPitch = 0.58;
    } else if (player.isDiving) {
      this.diveSpin += dt * 11;
      targetPitch = -0.95;
    } else {
      this.diveSpin = damp(this.diveSpin, 0, 14, dt);
    }

    // Lateral banking during wall-ride or sharp turning
    if (player.isWallRiding) {
      const rightX = Math.cos(player.facingYaw);
      const rightZ = -Math.sin(player.facingYaw);
      const side = player.wallNormal.x * rightX + player.wallNormal.z * rightZ;
      targetRoll = side * 0.35;
    } else if (player.horizSpeed > 3) {
      const rightX = Math.cos(player.facingYaw);
      const rightZ = -Math.sin(player.facingYaw);
      const latVel = (player.vel.x * rightX + player.vel.z * rightZ) / Math.max(player.horizSpeed, 1);
      targetRoll = clamp(-latVel * 0.42, -0.35, 0.35);
    }

    this.leanPitch = damp(this.leanPitch, targetPitch, 14, dt);
    this.leanRoll = damp(this.leanRoll, targetRoll, 12, dt);
    this.bodyPivot.rotation.set(this.leanPitch, 0, this.leanRoll);

    // =========================================================================
    // 2. DIEGETIC DASH-READY BACKPACK CORE
    // =========================================================================
    const dashRatio = player.getDashReadyRatio();
    const dashReady = dashRatio >= 0.999;
    if (dashReady && !this.prevDashReady) {
      this.dashPulse = 1.0;
    }
    this.prevDashReady = dashReady;
    if (this.dashPulse > 0) this.dashPulse = Math.max(0, this.dashPulse - dt * 4.5);

    this.dashBarMesh.scale.set(
      1 + this.dashPulse * 0.45,
      Math.max(0.08, dashRatio) * (1 + this.dashPulse * 0.25),
      1 + this.dashPulse * 0.45
    );
    if (dashReady) {
      this.dashBarMat.color.setHex(0x38e8ff);
    } else {
      this.dashBarMat.color.setHex(0x5d6c7d);
    }

    // =========================================================================
    // 3. EXACT GROUNDED CONTACT SHADOW RAYCAST
    // =========================================================================
    setVec3(this._rayOrigin, renderX, renderY + 0.25, renderZ);
    if (world.raycast(this._rayOrigin, this._rayDown, 42, this._rayHit)) {
      const heightAbove = Math.max(0, this._rayHit.dist - 0.25);
      this.shadowMesh.visible = true;
      this.shadowMesh.position.set(
        this._rayHit.point.x + this._rayHit.normal.x * 0.03,
        this._rayHit.point.y + this._rayHit.normal.y * 0.03,
        this._rayHit.point.z + this._rayHit.normal.z * 0.03
      );
      this._tmpNorm.set(this._rayHit.normal.x, this._rayHit.normal.y, this._rayHit.normal.z).normalize();
      this._tmpQuat.setFromUnitVectors(this._upVec, this._tmpNorm);
      this.shadowMesh.quaternion.copy(this._tmpQuat);

      const scale = clamp(1.0 + heightAbove * 0.035, 0.85, 2.1);
      this.shadowMesh.scale.setScalar(scale);
      this.shadowMat.opacity = clamp(0.82 - heightAbove * 0.025, 0.12, 0.82);
    } else {
      this.shadowMesh.visible = false;
    }

    // =========================================================================
    // 4. DUAL SPEED RIBBONS
    // =========================================================================
    this.trailTimer += dt;
    const speedIntensity = clamp((player.speed - 14.5) / 36, 0, 1);

    // Sample ribbon anchor points every ~1/90s so ribbons stay silky smooth at any FPS
    if (this.trailTimer >= 0.011) {
      this.trailTimer = 0;
      for (let i = TRAIL_POINTS - 1; i > 0; i--) {
        this.trailLeftPts[i].copy(this.trailLeftPts[i - 1]);
        this.trailRightPts[i].copy(this.trailRightPts[i - 1]);
      }

      const cosY = Math.cos(player.facingYaw);
      const sinY = Math.sin(player.facingYaw);
      const lateral = 0.34;
      const anchorY = renderY + (player.isSliding ? 0.36 : 0.88);
      this.trailLeftPts[0].set(renderX - cosY * lateral, anchorY, renderZ + sinY * lateral);
      this.trailRightPts[0].set(renderX + cosY * lateral, anchorY, renderZ - sinY * lateral);

      const ribbonWidth = lerp(0.02, 0.13, speedIntensity);
      this.updateRibbonMesh(this.trailLeftGeo, this.trailLeftPts, ribbonWidth);
      this.updateRibbonMesh(this.trailRightGeo, this.trailRightPts, ribbonWidth);
    }

    // Smooth diegetic color tier: White -> Electric Cyan -> Supersonic Amber-Gold
    if (player.speed < 27) {
      this._tmpColor.setHex(0xffffff).lerp(new THREE.Color(0x45e8ff), clamp((player.speed - 16) / 11, 0, 1));
    } else {
      this._tmpColor.setHex(0x45e8ff).lerp(new THREE.Color(0xffbe3b), clamp((player.speed - 27) / 18, 0, 1));
    }
    this.trailMat.color.copy(this._tmpColor);
    this.trailMat.opacity = speedIntensity * 0.55;

    // Continuous skid sparks when sliding fast on ground/slopes
    if ((player.isSliding || player.onSurfSlope) && player.speed > 17) {
      this.sparkSpawnAccum += dt * clamp(player.speed * 0.9, 10, 38);
      while (this.sparkSpawnAccum >= 1) {
        this.sparkSpawnAccum -= 1;
        this.spawnSparkBurst({ x: renderX, y: renderY, z: renderZ }, 1, 3.8);
      }
    }

    // =========================================================================
    // 5. UPDATE POOLED RINGS & SPARKS
    // =========================================================================
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.age += dt;
      const t = r.age / r.maxAge;
      if (t >= 1) {
        r.active = false;
        r.mesh.visible = false;
      } else {
        const ease = 1 - (1 - t) * (1 - t);
        r.mesh.scale.setScalar(lerp(0.35, r.maxScale, ease));
        r.mat.opacity = (1 - t) * 0.72;
      }
    }

    for (let i = 0; i < this.sparks.length; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;
      sp.age += dt;
      const t = sp.age / sp.maxAge;
      if (t >= 1) {
        sp.active = false;
        sp.mesh.visible = false;
      } else {
        sp.vel.y -= 18 * dt;
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.scale.setScalar(1 - t);
      }
    }
  }

  private updateRibbonMesh(geo: THREE.BufferGeometry, pts: THREE.Vector3[], halfWidth: number): void {
    const attr = geo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const p = pts[i];
      const taper = 1 - i / (TRAIL_POINTS - 1);
      const w = halfWidth * taper;
      const idx = i * 6;
      arr[idx] = p.x;
      arr[idx + 1] = p.y + w;
      arr[idx + 2] = p.z;
      arr[idx + 3] = p.x;
      arr[idx + 4] = p.y - w;
      arr[idx + 5] = p.z;
    }
    attr.needsUpdate = true;
  }
}
