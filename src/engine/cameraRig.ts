import * as THREE from 'three';
import { CollisionWorld, RayHit } from './collisionWorld';
import { MovementEvent, PlayerController } from './playerController';
import { clamp, damp, setVec3, vec3 } from './math';

export class CameraRig {
  public yaw = 0;
  public pitch = -0.18;
  public firstPerson = false;

  private currentFov = 74;
  private currentRoll = 0;
  private currentDist = 6.2;
  private pivotHeight = 1.55;
  private verticalPunch = 0;
  private verticalPunchVel = 0;
  private fovKick = 0;

  private readonly _rayOrigin = vec3();
  private readonly _rayDir = vec3();
  private readonly _rayHit: RayHit = {
    hit: false,
    dist: 0,
    point: vec3(),
    normal: vec3(0, 1, 0),
    surface: 'ground',
  };

  private readonly _lookTarget = new THREE.Vector3();
  private readonly _camPos = new THREE.Vector3();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');

  public reset(yaw: number): void {
    this.yaw = yaw;
    this.pitch = -0.18;
    this.currentFov = 74;
    this.currentRoll = 0;
    this.currentDist = 6.2;
    this.verticalPunch = 0;
    this.verticalPunchVel = 0;
    this.fovKick = 0;
  }

  public applyLookDelta(dx: number, dy: number, sensitivity = 0.0022): void {
    this.yaw -= dx * sensitivity;
    this.pitch = clamp(this.pitch - dy * sensitivity, -1.32, 1.28);
  }

  public toggleViewMode(): boolean {
    this.firstPerson = !this.firstPerson;
    return this.firstPerson;
  }

  public handleEvent(ev: MovementEvent): void {
    switch (ev.type) {
      case 'land':
        this.verticalPunchVel -= clamp(ev.intensity * 1.9, 0.4, 2.4);
        break;
      case 'slamFlat':
        this.verticalPunchVel -= 4.8;
        this.fovKick += 4.0;
        break;
      case 'slamSlope':
        this.verticalPunchVel -= 3.5;
        this.fovKick += 8.5;
        break;
      case 'superBounce':
      case 'bouncePad':
        this.verticalPunchVel += 2.6;
        this.fovKick += 6.0;
        break;
      case 'dash':
        this.fovKick += 7.0;
        break;
      case 'slideBurst':
        this.fovKick += 4.5;
        break;
      case 'perfectBhop':
        this.fovKick += clamp(1.2 + ev.streak * 0.25, 1.2, 3.5);
        break;
      case 'wallKick':
        this.fovKick += 4.2;
        break;
    }
  }

  public update(
    camera: THREE.PerspectiveCamera,
    player: PlayerController,
    world: CollisionWorld,
    renderX: number,
    renderY: number,
    renderZ: number,
    strafeInput: number,
    dt: number
  ): void {
    // Vertical punch spring-damper (tactile landing dip / bounce pop)
    const springF = -this.verticalPunch * 115 - this.verticalPunchVel * 14;
    this.verticalPunchVel += springF * dt;
    this.verticalPunch = clamp(this.verticalPunch + this.verticalPunchVel * dt, -0.45, 0.35);

    // Smoothly decay transient FOV kicks
    this.fovKick = damp(this.fovKick, 0, 7.5, dt);

    // Velocity-reactive FOV (huge visceral speed sensation with ZERO HUD!)
    const speedNorm = clamp((player.speed - 11) / 48, 0, 1);
    const baseFov = this.firstPerson ? 86 : 74;
    const targetFov = clamp(baseFov + speedNorm * 28 + this.fovKick, 72, 114);
    this.currentFov = damp(this.currentFov, targetFov, 9.5, dt);
    if (Math.abs(camera.fov - this.currentFov) > 0.02) {
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }

    // Subtle dynamic camera roll/banking on wall-rides, carve slides & strafes
    let targetRoll = 0;
    if (player.isWallRiding) {
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      const side = player.wallNormal.x * rightX + player.wallNormal.z * rightZ;
      targetRoll = side * 0.115; // Bank crisply away from wall (~6.5 deg)
    } else if (player.isSliding) {
      targetRoll = -strafeInput * 0.075;
    } else {
      targetRoll = -strafeInput * 0.026 * clamp(player.horizSpeed / 18, 0, 1);
    }
    this.currentRoll = damp(this.currentRoll, targetRoll, 11, dt);

    // Smooth eye/shoulder pivot height tracking crouch/slide
    const targetPivotH = this.firstPerson
      ? (player.height - 0.18)
      : (player.isSliding ? 1.05 : 1.56);
    this.pivotHeight = damp(this.pivotHeight, targetPivotH, 16, dt);

    const pivotX = renderX;
    const pivotY = renderY + this.pivotHeight + this.verticalPunch;
    const pivotZ = renderZ;

    if (this.firstPerson) {
      camera.position.set(pivotX, pivotY, pivotZ);
      this._euler.set(this.pitch, this.yaw, this.currentRoll, 'YXZ');
      camera.quaternion.setFromEuler(this._euler);
      return;
    }

    // Third-person camera orbit + dynamic pull-back at high speed
    const desiredDist = 5.9 + speedNorm * 1.65 + (player.isDiving ? 0.65 : 0);

    // Camera backward unit vector from yaw & pitch
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);

    // Forward look vector is (-sinY*cosP, sinP, -cosY*cosP), so camera offset vector is opposite
    const backX = sinY * cosP;
    const backY = -sinP;
    const backZ = cosY * cosP;

    // Slight shoulder elevation & wall-collision spring-arm probe
    setVec3(this._rayOrigin, pivotX, pivotY + 0.15, pivotZ);
    setVec3(this._rayDir, backX, backY, backZ);

    let allowedDist = desiredDist;
    if (world.raycast(this._rayOrigin, this._rayDir, desiredDist + 0.45, this._rayHit)) {
      allowedDist = Math.max(0.85, this._rayHit.dist - 0.38);
    }

    // Pull in immediately if occluded, recover smoothly when clear
    if (allowedDist < this.currentDist) {
      this.currentDist = damp(this.currentDist, allowedDist, 32, dt);
    } else {
      this.currentDist = damp(this.currentDist, allowedDist, 9, dt);
    }

    this._camPos.set(
      pivotX + backX * this.currentDist,
      pivotY + 0.15 + backY * this.currentDist,
      pivotZ + backZ * this.currentDist
    );

    // Subtle look-ahead target slightly above character
    this._lookTarget.set(pivotX, pivotY + 0.12, pivotZ);
    camera.position.copy(this._camPos);

    this._euler.set(this.pitch, this.yaw, this.currentRoll, 'YXZ');
    camera.quaternion.setFromEuler(this._euler);
  }
}
