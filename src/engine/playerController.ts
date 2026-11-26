import { CapsuleContact, CollisionWorld, RayHit, SurfaceType } from './collisionWorld';
import {
  Vec3,
  vec3,
  copyVec3,
  setVec3,
  dot,
  cross,
  length,
  horizLength,
  clamp,
  normalize,
  clipVelocity,
} from './math';

export interface PlayerInput {
  forward: number; // -1..+1 (W=+1, S=-1)
  right: number;   // -1..+1 (D=+1, A=-1)
  jumpHeld: boolean;
  jumpPressed: boolean; // Space press (can double-jump mid-air)
  wheelJumpPressed?: boolean; // Mouse wheel bhop/wall-kick tick (never wastes mid-air double-jump!)
  slideHeld: boolean;
  slidePressed: boolean;
  dashPressed: boolean;
  yaw: number;
  pitch: number;
}

export type MovementEventType =
  | 'jump'
  | 'doubleJump'
  | 'perfectBhop'
  | 'land'
  | 'slideBurst'
  | 'diveStart'
  | 'slamSlope'
  | 'slamFlat'
  | 'superBounce'
  | 'wallKick'
  | 'dash'
  | 'bouncePad'
  | 'ledgeVault';

export interface MovementEvent {
  type: MovementEventType;
  position: Vec3;
  normal: Vec3;
  intensity: number;
  streak: number;
}

// Tuned Athletic Source/Megabonk+ Physics Constants
const CAPSULE_RADIUS = 0.42;
const STAND_HEIGHT = 1.80;
const CROUCH_HEIGHT = 1.02;

const GRAVITY = 30.0;
const JUMP_VELOCITY = 12.6;
const DOUBLE_JUMP_VELOCITY = 11.8;
const SUPER_BOUNCE_VELOCITY = 18.2;

const MAX_RUN_SPEED = 14.0;
const CROUCH_WALK_SPEED = 6.5;
const GROUND_ACCEL = 185.0;
const GROUND_FRICTION = 8.4;

const AIR_WISH_CAP = 3.25;
const AIR_ACCEL = 142.0;
const LOW_SPEED_AIR_CAP = 11.2;
const LOW_SPEED_AIR_ACCEL = 42.0;

const SLIDE_BURST_SPEED = 8.4;
const SLIDE_BURST_CEILING = 26.0;
const SLIDE_FLAT_FRICTION = 1.15;
const SLIDE_DOWNHILL_FRICTION = 0.14;
const SLIDE_UPHILL_FRICTION = 0.9;
const SLIDE_COOLDOWN = 0.68;

const DIVE_MIN_VY = -31.0;
const DIVE_MAX_VY = -56.0;

const DASH_COOLDOWN = 1.08;
const DASH_MIN_SPEED = 25.5;
const DASH_ADD_SPEED = 6.0;
const DASH_MAX_SPEED = 46.0;

const WALKABLE_NY = 0.71;     // ~44.7 deg
const SURFABLE_NY = 0.34;     // ~70 deg (surf wedges & upper half-pipe walls)
const STEP_HEIGHT = 0.46;

const MAX_CONTACTS = 24;

export class PlayerController {
  public readonly pos = vec3();
  public readonly prevPos = vec3();
  public readonly vel = vec3();
  public readonly groundNormal = vec3(0, 1, 0);
  public readonly wallNormal = vec3(0, 0, 0);

  public height = STAND_HEIGHT;
  public readonly radius = CAPSULE_RADIUS;

  public grounded = false;
  public onSurfSlope = false;
  public isSliding = false;
  public isCrouched = false;
  public isDiving = false;
  public isWallRiding = false;
  public groundSurface: SurfaceType = 'ground';

  public bhopStreak = 0;
  public wallKickChain = 0;
  public doubleJumpAvailable = true;
  public dashCooldown = 0;

  public facingYaw = 0;
  public airTime = 0;
  public groundTime = 0;
  public lastImpactSpeed = 0;
  public speed = 0;
  public horizSpeed = 0;

  // Forgiveness & feel timers
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private landGraceTimer = 0;
  private slideBoostCooldown = 0;
  private slamBounceWindow = 0;
  private wallCoyoteTimer = 0;
  private lastWallKickNormal = vec3();
  private sameWallLockTimer = 0;
  private dashFloatTimer = 0;
  private jumpCutDisabledTimer = 0;
  private bouncePadCooldown = 0;
  private justJumpedTimer = 0;
  private stepUpGraceTimer = 0;
  private storedDiveSpeed = 0;

  private readonly spawnPos = vec3();
  private spawnYaw = 0;

  public readonly events: MovementEvent[] = [];

  // Pre-allocated collision scratch memory
  private readonly contacts: CapsuleContact[] = [];
  private readonly planeNormals: Vec3[] = [];
  private readonly _rayHit: RayHit = {
    hit: false,
    dist: 0,
    point: vec3(),
    normal: vec3(0, 1, 0),
    surface: 'ground',
  };
  private readonly _wishDir = vec3();
  private readonly _forward = vec3();
  private readonly _right = vec3();
  private readonly _tmpA = vec3();
  private readonly _tmpB = vec3();
  private readonly _crease = vec3();

  constructor(spawnPos: Vec3, spawnYaw: number) {
    copyVec3(this.spawnPos, spawnPos);
    this.spawnYaw = spawnYaw;
    for (let i = 0; i < MAX_CONTACTS; i++) {
      this.contacts.push({
        normal: vec3(),
        point: vec3(),
        depth: 0,
        surface: 'ground',
        bouncePower: 0,
        bounceDir: null,
        triNormal: vec3(),
      });
    }
    for (let i = 0; i < 8; i++) {
      this.planeNormals.push(vec3());
    }
    this.reset();
  }

  public reset(): void {
    copyVec3(this.pos, this.spawnPos);
    copyVec3(this.prevPos, this.spawnPos);
    setVec3(this.vel, 0, 0, 0);
    setVec3(this.groundNormal, 0, 1, 0);
    setVec3(this.wallNormal, 0, 0, 0);
    this.height = STAND_HEIGHT;
    this.grounded = false;
    this.onSurfSlope = false;
    this.isSliding = false;
    this.isCrouched = false;
    this.isDiving = false;
    this.isWallRiding = false;
    this.groundSurface = 'ground';
    this.bhopStreak = 0;
    this.wallKickChain = 0;
    this.doubleJumpAvailable = true;
    this.dashCooldown = 0;
    this.facingYaw = this.spawnYaw;
    this.airTime = 0;
    this.groundTime = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.landGraceTimer = 0;
    this.slideBoostCooldown = 0;
    this.slamBounceWindow = 0;
    this.wallCoyoteTimer = 0;
    this.sameWallLockTimer = 0;
    this.dashFloatTimer = 0;
    this.jumpCutDisabledTimer = 0;
    this.bouncePadCooldown = 0;
    this.justJumpedTimer = 0;
    this.stepUpGraceTimer = 0;
    this.storedDiveSpeed = 0;
    this.speed = 0;
    this.horizSpeed = 0;
  }

  public getDashReadyRatio(): number {
    return clamp(1 - this.dashCooldown / DASH_COOLDOWN, 0, 1);
  }

  private emit(type: MovementEventType, normal?: Vec3, intensity = 1, streak = 0): void {
    this.events.push({
      type,
      position: { x: this.pos.x, y: this.pos.y, z: this.pos.z },
      normal: normal ? { x: normal.x, y: normal.y, z: normal.z } : { x: 0, y: 1, z: 0 },
      intensity,
      streak,
    });
  }

  public step(input: PlayerInput, world: CollisionWorld, dt: number): void {
    copyVec3(this.prevPos, this.pos);

    // Tick timers
    if (this.coyoteTimer > 0) this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    if (this.jumpBufferTimer > 0) this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    if (this.landGraceTimer > 0) this.landGraceTimer = Math.max(0, this.landGraceTimer - dt);
    if (this.slideBoostCooldown > 0) this.slideBoostCooldown = Math.max(0, this.slideBoostCooldown - dt);
    if (this.slamBounceWindow > 0) this.slamBounceWindow = Math.max(0, this.slamBounceWindow - dt);
    if (this.wallCoyoteTimer > 0) this.wallCoyoteTimer = Math.max(0, this.wallCoyoteTimer - dt);
    if (this.sameWallLockTimer > 0) this.sameWallLockTimer = Math.max(0, this.sameWallLockTimer - dt);
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.dashFloatTimer > 0) this.dashFloatTimer = Math.max(0, this.dashFloatTimer - dt);
    if (this.jumpCutDisabledTimer > 0) this.jumpCutDisabledTimer = Math.max(0, this.jumpCutDisabledTimer - dt);
    if (this.bouncePadCooldown > 0) this.bouncePadCooldown = Math.max(0, this.bouncePadCooldown - dt);
    if (this.justJumpedTimer > 0) this.justJumpedTimer = Math.max(0, this.justJumpedTimer - dt);
    if (this.stepUpGraceTimer > 0) this.stepUpGraceTimer = Math.max(0, this.stepUpGraceTimer - dt);

    if (input.jumpPressed || input.wheelJumpPressed) {
      this.jumpBufferTimer = 0.15;
    }

    // Build camera-relative horizontal basis vectors
    const sinY = Math.sin(input.yaw);
    const cosY = Math.cos(input.yaw);
    setVec3(this._forward, -sinY, 0, -cosY);
    setVec3(this._right, cosY, 0, -sinY);

    let wx = this._forward.x * input.forward + this._right.x * input.right;
    let wz = this._forward.z * input.forward + this._right.z * input.right;
    const wLen = Math.hypot(wx, wz);
    if (wLen > 1e-5) {
      wx /= wLen;
      wz /= wLen;
    }
    setVec3(this._wishDir, wx, 0, wz);
    const hasWish = wLen > 1e-4;

    // =========================================================================
    // 1. CROUCH / SLIDE / DIVE-SLAM STATE TRANSITIONS
    // =========================================================================
    const wantsCrouch = input.slideHeld;
    this.updateCrouchHeight(wantsCrouch, world, dt);

    const prevGrounded = this.grounded;
    const prevOnSurf = this.onSurfSlope;
    const prevSurface = this.groundSurface;

    // Trigger Air Dive-Slam when pressing Slide in mid-air
    if (!this.grounded && !this.onSurfSlope && input.slidePressed && !this.isDiving) {
      // Check we're genuinely off the ground (not 10cm above floor trying to start a slide)
      const highEnough = this.airTime > 0.11 || !world.raycast(
        setVec3(this._tmpA, this.pos.x, this.pos.y + 0.2, this.pos.z),
        setVec3(this._tmpB, 0, -1, 0),
        1.15,
        this._rayHit
      );
      if (highEnough) {
        this.isDiving = true;
        this.dashFloatTimer = 0;
        this.vel.y = Math.min(this.vel.y, DIVE_MIN_VY);
        this.emit('diveStart', this.groundNormal, 1);
      }
    }
    // Cancel dive early if releasing slide while high up (optional fluid control) or allow hold-to-slam
    if (this.isDiving && !input.slideHeld && this.vel.y > DIVE_MIN_VY * 0.7) {
      this.isDiving = false;
    }

    // Trigger Flat/Slope Slide Initiation Burst
    const curHoriz = horizLength(this.vel);
    if (this.grounded && wantsCrouch && !this.isSliding) {
      this.isSliding = true;
      if (curHoriz >= 6.0 && this.slideBoostCooldown <= 0) {
        // Compute slide burst direction along ground tangent
        const dirX = hasWish ? wx : this.vel.x / Math.max(curHoriz, 0.001);
        const dirZ = hasWish ? wz : this.vel.z / Math.max(curHoriz, 0.001);
        const targetSpeed = Math.max(curHoriz, Math.min(curHoriz + SLIDE_BURST_SPEED, SLIDE_BURST_CEILING));
        const boost = Math.max(0, targetSpeed - curHoriz);
        if (boost > 0.5) {
          this.vel.x += dirX * boost;
          this.vel.z += dirZ * boost;
          // Project cleanly onto slope tangent so uphill slides climb and downhill slides hug
          this.projectVelocityOntoGround();
          this.slideBoostCooldown = SLIDE_COOLDOWN;
          this.emit('slideBurst', this.groundNormal, clamp(targetSpeed / 26, 0.5, 1.3));
        }
      }
    } else if (!wantsCrouch || !this.grounded) {
      if (!wantsCrouch) {
        this.isSliding = false;
      }
    }

    // =========================================================================
    // 2. KINETIC AIR-DASH (Right Click / E / Q)
    // =========================================================================
    if (input.dashPressed && this.dashCooldown <= 0) {
      this.performDash(input, hasWish);
    }

    // =========================================================================
    // 3. JUMP / BHOP / SUPER-BOUNCE / WALL-KICK / DOUBLE-JUMP
    // =========================================================================
    const canGroundJump = this.grounded || this.onSurfSlope || this.coyoteTimer > 0;
    const autoHopReady = input.jumpHeld && (this.grounded || this.onSurfSlope) && this.groundTime < 0.08;
    const wantsJump = this.jumpBufferTimer > 0 || autoHopReady;

    if (wantsJump && canGroundJump) {
      const isManualTiming = this.jumpBufferTimer > 0;
      this.performGroundJump(hasWish, isManualTiming);
    } else if (this.jumpBufferTimer > 0 && !this.grounded && this.wallCoyoteTimer > 0) {
      // Wall-Kick!
      this.performWallKick(hasWish);
    } else if ((input.jumpPressed || input.wheelJumpPressed) && !this.grounded && !this.onSurfSlope && this.coyoteTimer <= 0 && this.wallCoyoteTimer <= 0) {
      // Predictive Wall-Kick proximity probe (so pressing Space/Wheel right as you kiss a wall always wall-kicks!)
      if (this.probeNearbyWallForKick(world)) {
        this.performWallKick(hasWish);
      } else if (input.jumpPressed && this.doubleJumpAvailable) {
        // Smart Bhop Buffer Guard: if falling within 1.15m of walkable ground, let Space buffer a frame-perfect Bhop instead of wasting Double-Jump!
        const aboutToLand =
          this.vel.y < -0.5 &&
          world.raycast(
            setVec3(this._tmpA, this.pos.x, this.pos.y + 0.15, this.pos.z),
            setVec3(this._tmpB, 0, -1, 0),
            1.3,
            this._rayHit
          ) &&
          this._rayHit.normal.y >= WALKABLE_NY;

        if (!aboutToLand) {
          this.performDoubleJump(hasWish);
        }
      }
    }

    // =========================================================================
    // 4. ACCELERATION, FRICTION, SLOPE CARVING & AIR-STRAFING
    // =========================================================================
    if (this.grounded) {
      this.applyGroundMovement(input, hasWish, dt);
    } else if (this.onSurfSlope) {
      this.applySurfMovement(input, hasWish, dt);
    } else {
      this.applyAirMovement(input, hasWish, dt);
    }

    // =========================================================================
    // 5. SUB-STEPPED MOVE & SLIDE + STEP-UP + LEDGE-VAULT + GROUND-SNAP
    // =========================================================================
    const preVy = this.vel.y;
    if (this.isDiving) {
      this.storedDiveSpeed = Math.max(this.storedDiveSpeed, Math.abs(preVy));
    }

    this.moveAndResolve(world, dt, prevGrounded, prevSurface, input.slideHeld);

    // Handle Landing Transitions (Slam Transfer on both walkable & steep surf slopes, Super-Bounce Window, Sound/Juice)
    if ((!prevGrounded && this.grounded) || (!prevGrounded && !prevOnSurf && this.onSurfSlope)) {
      this.onLanded(preVy, input.slideHeld);
    }

    // Track ground/air timers & reset bhop streak if lingering on ground upright
    if (this.grounded) {
      this.airTime = 0;
      this.groundTime += dt;
      this.coyoteTimer = 0.12;
      this.doubleJumpAvailable = true;
      this.wallKickChain = 0;
      this.isWallRiding = false;
      this.wallCoyoteTimer = 0;

      // Reset bhop streak only if standing upright past the landing grace window
      if (!this.isSliding && this.groundTime > 0.17) {
        this.bhopStreak = 0;
      }
    } else {
      this.groundTime = 0;
      this.airTime += dt;
      this.isSliding = false;
    }

    // Safety respawn if launched below arena abyss
    if (this.pos.y < -28) {
      this.reset();
    }

    // Update scalar speed metrics & smooth facing yaw
    this.speed = length(this.vel);
    this.horizSpeed = horizLength(this.vel);

    if (this.horizSpeed > 1.2) {
      const targetYaw = Math.atan2(-this.vel.x, -this.vel.z);
      let diff = targetYaw - this.facingYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.facingYaw += diff * Math.min(1, 14 * dt);
    }
  }

  private updateCrouchHeight(wantsCrouch: boolean, world: CollisionWorld, dt: number): void {
    const targetH = wantsCrouch ? CROUCH_HEIGHT : STAND_HEIGHT;
    if (targetH > this.height) {
      // Check headroom before standing up
      if (!world.overlapsCapsule(this.pos, this.radius * 0.94, targetH, 0.02)) {
        this.height = Math.min(targetH, this.height + 7.5 * dt);
        this.isCrouched = this.height < STAND_HEIGHT - 0.15;
      } else {
        this.isCrouched = true;
      }
    } else {
      this.height = Math.max(targetH, this.height - 10.0 * dt);
      this.isCrouched = wantsCrouch;
    }
  }

  private projectVelocityOntoGround(): void {
    const n = this.groundNormal;
    const vDotN = dot(this.vel, n);
    if (vDotN > 0 && this.groundSurface === 'ramp') return; // Never pull down off a launch ramp!
    this.vel.x -= n.x * vDotN;
    this.vel.y -= n.y * vDotN;
    this.vel.z -= n.z * vDotN;
  }

  private performGroundJump(hasWish: boolean, isManualTiming: boolean): void {
    const curHoriz = horizLength(this.vel);
    const wasSurf = this.onSurfSlope && !this.grounded;
    const wasSlidingFast = this.isSliding && curHoriz > MAX_RUN_SPEED * 0.78;
    const isSuperBounce = this.slamBounceWindow > 0;
    const isBhopWindow =
      !isSuperBounce &&
      (this.landGraceTimer > 0 || this.groundTime < 0.11 || wasSlidingFast) &&
      curHoriz > MAX_RUN_SPEED * 0.72;

    this.grounded = false;
    this.onSurfSlope = false;
    this.isSliding = false;
    this.isDiving = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.landGraceTimer = 0;
    this.justJumpedTimer = 0.085;

    if (isSuperBounce) {
      this.slamBounceWindow = 0;
      this.vel.y = SUPER_BOUNCE_VELOCITY;
      this.jumpCutDisabledTimer = 0.25;
      this.emit('superBounce', this.groundNormal, 1.3);
      return;
    }

    // Preserve upward slope launch velocity when jumping off ramps/uphill!
    const slopeUpBoost = Math.max(0, this.vel.y * 0.55);
    this.vel.y = Math.max(JUMP_VELOCITY + slopeUpBoost * 0.65, this.vel.y + JUMP_VELOCITY * 0.72);

    // If launching off a steep surf wedge, also pop slightly along the surf normal so you clear the ridge cleanly
    if (wasSurf) {
      this.vel.x += this.groundNormal.x * 3.8;
      this.vel.z += this.groundNormal.z * 3.8;
    }

    // Bhop momentum pop & streak!
    if (isBhopWindow) {
      // Smooth diminishing returns curve so speed climbs rapidly from 14 -> 38+ m/s without exploding uncontrollably
      const taper = clamp(1 - (curHoriz - 12) / 42, 0.2, 1.0);
      const boost = (isManualTiming ? 2.15 : 0.65) * taper;
      const dirX = curHoriz > 0.5 ? this.vel.x / curHoriz : this._wishDir.x;
      const dirZ = curHoriz > 0.5 ? this.vel.z / curHoriz : this._wishDir.z;
      this.vel.x += dirX * boost;
      this.vel.z += dirZ * boost;

      if (isManualTiming) {
        this.bhopStreak = Math.min(this.bhopStreak + 1, 16);
        this.emit('perfectBhop', this.groundNormal, clamp(curHoriz / 30, 0.6, 1.6), this.bhopStreak);
      } else {
        this.emit('jump', this.groundNormal, 0.9, this.bhopStreak);
      }
    } else {
      // Standing/running jump: slight forward nudge if pressing direction
      if (hasWish && curHoriz < MAX_RUN_SPEED * 1.15) {
        this.vel.x += this._wishDir.x * 1.4;
        this.vel.z += this._wishDir.z * 1.4;
      }
      this.emit('jump', this.groundNormal, 0.85, 0);
    }
  }

  private performDoubleJump(hasWish: boolean): void {
    this.doubleJumpAvailable = false;
    this.isDiving = false;
    this.jumpBufferTimer = 0;

    const curHoriz = horizLength(this.vel);
    this.vel.y = Math.max(DOUBLE_JUMP_VELOCITY, this.vel.y * 0.45 + DOUBLE_JUMP_VELOCITY);

    // Allow responsive mid-air direction redirect on double jump while preserving speed!
    if (hasWish) {
      const targetSpd = Math.max(curHoriz, MAX_RUN_SPEED * 0.92);
      const blend = curHoriz > 16 ? 0.42 : 0.78;
      const curDirX = curHoriz > 0.2 ? this.vel.x / curHoriz : this._wishDir.x;
      const curDirZ = curHoriz > 0.2 ? this.vel.z / curHoriz : this._wishDir.z;
      let nx = curDirX * (1 - blend) + this._wishDir.x * blend;
      let nz = curDirZ * (1 - blend) + this._wishDir.z * blend;
      const nLen = Math.hypot(nx, nz);
      if (nLen > 1e-4) {
        nx /= nLen;
        nz /= nLen;
      }
      this.vel.x = nx * targetSpd;
      this.vel.z = nz * targetSpd;
    }

    this.emit('doubleJump', { x: 0, y: 1, z: 0 }, 1);
  }

  private performWallKick(hasWish: boolean): void {
    const wn = this.wallNormal;
    // Prevent infinitely climbing the exact same flat wall vertically without alternating
    if (this.sameWallLockTimer > 0 && dot(wn, this.lastWallKickNormal) > 0.88) {
      return;
    }

    this.jumpBufferTimer = 0;
    this.wallCoyoteTimer = 0;
    this.isWallRiding = false;
    this.isDiving = false;
    copyVec3(this.lastWallKickNormal, wn);
    this.sameWallLockTimer = 0.34;
    this.jumpCutDisabledTimer = 0.22;
    this.justJumpedTimer = 0.085;

    // Refresh air mobility on every clean wall kick!
    this.doubleJumpAvailable = true;
    this.dashCooldown = 0;
    this.wallKickChain++;

    // Keep & boost tangent speed along the wall/camera direction
    const vDotN = this.vel.x * wn.x + this.vel.z * wn.z;
    let tx = this.vel.x - wn.x * vDotN;
    let tz = this.vel.z - wn.z * vDotN;
    const tLen = Math.hypot(tx, tz);

    if (hasWish) {
      // Blend toward player's forward look/wish direction along the wall plane
      const wDotN = this._wishDir.x * wn.x + this._wishDir.z * wn.z;
      const wtx = this._wishDir.x - wn.x * wDotN;
      const wtz = this._wishDir.z - wn.z * wDotN;
      const wtLen = Math.hypot(wtx, wtz);
      if (wtLen > 0.05) {
        const boostSpeed = Math.max(tLen + 3.4, 15.5);
        tx = (wtx / wtLen) * boostSpeed;
        tz = (wtz / wtLen) * boostSpeed;
      }
    } else if (tLen > 0.5) {
      const boostSpeed = tLen + 2.8;
      tx = (tx / tLen) * boostSpeed;
      tz = (tz / tLen) * boostSpeed;
    }

    // Kick briskly away from wall + upward!
    this.vel.x = tx + wn.x * 10.2;
    this.vel.z = tz + wn.z * 10.2;
    this.vel.y = Math.max(13.8, this.vel.y * 0.4 + 12.2);

    this.emit('wallKick', wn, 1.15, this.wallKickChain);
  }

  private performDash(input: PlayerInput, hasWish: boolean): void {
    this.dashCooldown = DASH_COOLDOWN;
    this.dashFloatTimer = 0.13;
    this.isDiving = false;
    this.jumpCutDisabledTimer = 0.18;

    let dx = hasWish ? this._wishDir.x : this._forward.x;
    let dz = hasWish ? this._wishDir.z : this._forward.z;
    const len = Math.hypot(dx, dz);
    if (len > 1e-4) {
      dx /= len;
      dz /= len;
    }

    const curH = horizLength(this.vel);
    const targetSpeed = clamp(Math.max(curH + DASH_ADD_SPEED, DASH_MIN_SPEED), DASH_MIN_SPEED, Math.max(curH, DASH_MAX_SPEED));

    this.vel.x = dx * targetSpeed;
    this.vel.z = dz * targetSpeed;

    if (!this.grounded) {
      // Slight upward pitch lift if looking upward while dashing in mid-air
      const upwardLift = clamp(Math.sin(input.pitch) * 8.5, -2.0, 6.2);
      this.vel.y = Math.max(this.vel.y * 0.25, 2.8 + upwardLift);
    } else {
      this.projectVelocityOntoGround();
    }

    this.emit('dash', { x: -dx, y: 0, z: -dz }, 1.1);
  }

  private applyGroundMovement(input: PlayerInput, hasWish: boolean, dt: number): void {
    const n = this.groundNormal;

    if (this.isSliding) {
      // =====================================================================
      // CROUCH-SLIDE & DOWNHILL SKI / CARVE PHYSICS
      // =====================================================================
      // Project gravity onto ground plane to get exact downhill slope pull
      const gDotN = -GRAVITY * n.y;
      const gTanX = -n.x * gDotN;
      const gTanY = -GRAVITY - n.y * gDotN;
      const gTanZ = -n.z * gDotN;

      const slopeSin = Math.sqrt(Math.max(0, 1 - n.y * n.y));
      const isSloped = slopeSin > 0.065; // > ~3.7 deg

      // Determine whether currently sliding downhill vs uphill
      const gTanLen = Math.hypot(gTanX, gTanY, gTanZ);
      let downhillDot = 0;
      if (gTanLen > 1e-4 && this.speed > 0.5) {
        downhillDot = (this.vel.x * gTanX + this.vel.y * gTanY + this.vel.z * gTanZ) / (gTanLen * this.speed);
      }

      // Downhill slope acceleration multiplier — gives that electrifying Megabonk/Tribes ski surge!
      const surfaceMult = this.groundSurface === 'slope' ? 2.45 : 2.05;
      if (isSloped) {
        const slopeBoost = downhillDot >= -0.15 ? surfaceMult : 1.05;
        this.vel.x += gTanX * slopeBoost * dt;
        this.vel.y += gTanY * slopeBoost * dt;
        this.vel.z += gTanZ * slopeBoost * dt;
      }

      // Very low friction when sliding downhill; gentle slide drag on flat ground
      let friction = SLIDE_FLAT_FRICTION;
      if (isSloped && downhillDot > 0.15) {
        friction = SLIDE_DOWNHILL_FRICTION;
      } else if (isSloped && downhillDot < -0.15) {
        friction = SLIDE_UPHILL_FRICTION;
      }

      // Subtle aerodynamic drag only at extreme speeds (> 55 m/s) so velocity stays controllable yet thrilling
      const curSpd = length(this.vel);
      if (curSpd > 0.01) {
        const drag = friction + (curSpd > 52 ? (curSpd - 52) * 0.045 : 0);
        const drop = Math.max(curSpd * drag * dt, curSpd < 2.2 ? 3.5 * dt : 0);
        const newSpd = Math.max(0, curSpd - drop);
        const scale = newSpd / curSpd;
        this.vel.x *= scale;
        this.vel.y *= scale;
        this.vel.z *= scale;
      }

      // Snowboard/Hoverboard Carve Steering! Pressing A/D smoothly curves velocity around the slope normal
      const curH = horizLength(this.vel);
      if (Math.abs(input.right) > 0.05 && curH > 2.0) {
        // Slightly tighter carve at medium speed, wide sweeping carve at 50 m/s
        const carveRate = clamp(2.85 - curH * 0.025, 1.35, 2.75);
        const ang = -input.right * carveRate * dt;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const vx = this.vel.x;
        const vz = this.vel.z;
        this.vel.x = vx * c + vz * s;
        this.vel.z = -vx * s + vz * c;
        this.projectVelocityOntoGround();
      }

      // Gentle push when crawling slowly while crouched
      if (hasWish && curH < CROUCH_WALK_SPEED) {
        const proj = this.vel.x * this._wishDir.x + this.vel.z * this._wishDir.z;
        const add = CROUCH_WALK_SPEED - proj;
        if (add > 0) {
          const acc = Math.min(28 * dt, add);
          this.vel.x += this._wishDir.x * acc;
          this.vel.z += this._wishDir.z * acc;
          this.projectVelocityOntoGround();
        }
      }
      return;
    }

    // =========================================================================
    // STANDARD RUNNING / GROUND FRICTION (with Bhop Landing Grace Window!)
    // =========================================================================
    const curSpd = horizLength(this.vel);
    const inGrace = this.landGraceTimer > 0;

    if (!inGrace && curSpd > 0.001) {
      const control = Math.max(curSpd, 4.5);
      const drop = control * GROUND_FRICTION * dt;
      const newSpd = Math.max(0, curSpd - drop);
      const scale = newSpd / curSpd;
      this.vel.x *= scale;
      this.vel.z *= scale;
    }

    // Accelerate toward wishDir along ground tangent
    if (hasWish) {
      // Project wishDir onto ground plane
      const wDotN = this._wishDir.x * n.x + this._wishDir.z * n.z;
      let tx = this._wishDir.x - n.x * wDotN;
      let ty = -n.y * wDotN;
      let tz = this._wishDir.z - n.z * wDotN;
      const tLen = Math.hypot(tx, ty, tz);
      if (tLen > 1e-5) {
        tx /= tLen;
        ty /= tLen;
        tz /= tLen;
      }

      const maxSpd = this.isCrouched ? CROUCH_WALK_SPEED : MAX_RUN_SPEED;
      const curProj = this.vel.x * tx + this.vel.y * ty + this.vel.z * tz;
      const addSpeed = maxSpd - curProj;
      if (addSpeed > 0) {
        const accel = Math.min(GROUND_ACCEL * dt, addSpeed);
        this.vel.x += tx * accel;
        this.vel.y += ty * accel;
        this.vel.z += tz * accel;
      }
    }

    // Keep grounded velocity aligned smoothly with non-ramp slopes
    if (this.groundSurface !== 'ramp' || this.vel.y < 0) {
      this.projectVelocityOntoGround();
    }
  }

  private applySurfMovement(input: PlayerInput, hasWish: boolean, dt: number): void {
    // =========================================================================
    // TRUE SOURCE-STYLE SURFING ON 44°-70° WEDGES & UPPER HALF-PIPE WALLS!
    // =========================================================================
    const n = this.groundNormal;

    // Gravity pulls along surf slope tangent (amplified slightly when crouched/carving)
    const gravScale = input.slideHeld ? 1.35 : 1.0;
    this.vel.y -= GRAVITY * gravScale * dt;

    // Apply Source air-strafe acceleration so pressing into the surf ramp smoothly guides you along it!
    if (hasWish) {
      const curProj = this.vel.x * this._wishDir.x + this.vel.z * this._wishDir.z;
      const addSpeed = AIR_WISH_CAP * 1.35 - curProj;
      if (addSpeed > 0) {
        const accel = Math.min(AIR_ACCEL * 1.15 * dt * AIR_WISH_CAP, addSpeed);
        this.vel.x += this._wishDir.x * accel;
        this.vel.z += this._wishDir.z * accel;
      }
    }

    // Clip velocity onto surf plane so you glide frictionlessly along the ridge!
    clipVelocity(this.vel, n, 1.001);
  }

  private applyAirMovement(input: PlayerInput, hasWish: boolean, dt: number): void {
    // 1. Gravity (with variable jump height cut, dash brief float, dive fast-fall, and wall-ride dampen)
    if (this.dashFloatTimer > 0) {
      this.vel.y -= GRAVITY * 0.18 * dt;
    } else if (this.isDiving) {
      this.vel.y = Math.max(DIVE_MAX_VY, this.vel.y - GRAVITY * 2.1 * dt);
    } else if (this.isWallRiding && this.vel.y < 0) {
      this.vel.y -= GRAVITY * 0.42 * dt;
      const wallFallCap = this.groundSurface === 'wall' ? -4.2 : -6.2;
      if (this.vel.y < wallFallCap) {
        this.vel.y = wallFallCap;
      }
    } else {
      // Crisp variable jump cut when releasing jump early during normal ascent
      const cutMult =
        !input.jumpHeld && this.vel.y > 3.5 && this.jumpCutDisabledTimer <= 0
          ? 1.42
          : 1.0;
      this.vel.y -= GRAVITY * cutMult * dt;
    }

    // 2. Hybrid Quake/Source Air-Strafing + Precision Low-Speed & CPMA Air-Control
    if (!hasWish) return;

    const curH = horizLength(this.vel);

    // (A) Authentic Source/Quake AirAccelerate: curving camera + A/D genuinely builds speed!
    const currentProj = this.vel.x * this._wishDir.x + this.vel.z * this._wishDir.z;
    const addSpeed = AIR_WISH_CAP - currentProj;
    if (addSpeed > 0) {
      const accelSpeed = Math.min(AIR_ACCEL * dt * AIR_WISH_CAP, addSpeed);
      this.vel.x += this._wishDir.x * accelSpeed;
      this.vel.z += this._wishDir.z * accelSpeed;
    }

    // (B) Low-speed precision platforming maneuverability (so small jumps feel super snappy!)
    if (curH < LOW_SPEED_AIR_CAP) {
      const lowAdd = LOW_SPEED_AIR_CAP - currentProj;
      if (lowAdd > 0) {
        const lowAcc = Math.min(LOW_SPEED_AIR_ACCEL * dt, lowAdd);
        this.vel.x += this._wishDir.x * lowAcc;
        this.vel.z += this._wishDir.z * lowAcc;
      }
    } else {
      // (C) CPMA forward air-control & intentional S air-braking
      const velDirX = this.vel.x / curH;
      const velDirZ = this.vel.z / curH;
      const align = velDirX * this._wishDir.x + velDirZ * this._wishDir.z;

      if (Math.abs(input.right) < 0.05 && input.forward > 0.5 && align > 0.25) {
        // Gentle speed-preserving steering when holding pure W toward camera
        const k = 2.4 * align * align * dt;
        let nx = velDirX + this._wishDir.x * k;
        let nz = velDirZ + this._wishDir.z * k;
        const nLen = Math.hypot(nx, nz);
        if (nLen > 1e-5) {
          this.vel.x = (nx / nLen) * curH;
          this.vel.z = (nz / nLen) * curH;
        }
      } else if (align < -0.55) {
        // Clean mid-air braking when pulling directly backward (helps stick pillar landings!)
        const brake = Math.min(curH, 16.0 * dt);
        this.vel.x -= velDirX * brake;
        this.vel.z -= velDirZ * brake;
      }
    }
  }

  private moveAndResolve(
    world: CollisionWorld,
    dt: number,
    wasGrounded: boolean,
    prevSurface: SurfaceType,
    slideHeld: boolean
  ): void {
    const moveDist = length(this.vel) * dt;
    const maxStepDist = this.radius * 0.44;
    const subSteps = clamp(Math.ceil(moveDist / maxStepDist), 1, 8);
    const subDt = dt / subSteps;

    let foundGround = false;
    let foundSurf = false;
    let foundWall = false;
    let steppedUpThisTick = false;
    let bestGroundNy = -1;
    let bestSurfNy = -1;
    let wallSurfType: SurfaceType = 'ground';

    for (let s = 0; s < subSteps; s++) {
      const preVx = this.vel.x;
      const preVz = this.vel.z;

      this.pos.x += this.vel.x * subDt;
      this.pos.y += this.vel.y * subDt;
      this.pos.z += this.vel.z * subDt;

      let numPlanes = 0;
      let hitWallInSubstep = false;
      let stepWallNormalX = 0;
      let stepWallNormalZ = 0;

      // Iterative capsule depenetration + multi-plane crease resolution
      for (let iter = 0; iter < 5; iter++) {
        const count = world.gatherCapsuleContacts(
          this.pos,
          this.radius,
          this.height,
          this.contacts,
          MAX_CONTACTS
        );
        if (count === 0) break;

        // Find deepest contact first (prevents corner-oscillation on concave seams!)
        let bestIdx = 0;
        let maxDepth = this.contacts[0].depth;
        for (let i = 1; i < count; i++) {
          if (this.contacts[i].depth > maxDepth) {
            maxDepth = this.contacts[i].depth;
            bestIdx = i;
          }
        }

        const c = this.contacts[bestIdx];

        // Trigger Bounce Pad instantly if touching a kinetic bounce pad!
        if (c.surface === 'bounce' && c.triNormal.y > 0.5 && this.bouncePadCooldown <= 0) {
          this.pos.x += c.normal.x * (c.depth + 0.02);
          this.pos.y += c.normal.y * (c.depth + 0.02);
          this.pos.z += c.normal.z * (c.depth + 0.02);
          this.triggerBouncePad(c.bouncePower, c.bounceDir, c.triNormal);
          return;
        }

        // Push capsule out of penetration
        this.pos.x += c.normal.x * c.depth;
        this.pos.y += c.normal.y * c.depth;
        this.pos.z += c.normal.z * c.depth;

        // Classify contact surface
        if (c.normal.y >= WALKABLE_NY) {
          if (c.normal.y > bestGroundNy) {
            bestGroundNy = c.normal.y;
            copyVec3(this.groundNormal, c.triNormal.y >= WALKABLE_NY ? c.triNormal : c.normal);
            this.groundSurface = c.surface;
          }
          foundGround = true;
        } else if (c.normal.y >= SURFABLE_NY) {
          if (!foundGround && c.normal.y > bestSurfNy) {
            bestSurfNy = c.normal.y;
            copyVec3(this.groundNormal, c.triNormal.y >= SURFABLE_NY ? c.triNormal : c.normal);
            this.groundSurface = c.surface;
          }
          foundSurf = true;
          // Also allow step-up when a capsule bottom hemisphere grazes a low stair corner!
          if ((wasGrounded || foundGround) && c.point.y - this.pos.y <= STEP_HEIGHT + 0.04 && c.surface === 'ground') {
            const hLen = Math.hypot(c.normal.x, c.normal.z);
            if (hLen > 0.1) {
              hitWallInSubstep = true;
              stepWallNormalX = c.normal.x / hLen;
              stepWallNormalZ = c.normal.z / hLen;
            }
          }
        } else if (c.normal.y > -0.34) {
          // Vertical / Wall contact!
          foundWall = true;
          hitWallInSubstep = true;
          const hLen = Math.hypot(c.normal.x, c.normal.z);
          if (hLen > 0.01) {
            stepWallNormalX = c.normal.x / hLen;
            stepWallNormalZ = c.normal.z / hLen;
            setVec3(this.wallNormal, stepWallNormalX, 0, stepWallNormalZ);
          }
          wallSurfType = c.surface;
        }

        // Record plane normal & clip velocity cleanly (with 2-plane crease projection!)
        if (numPlanes < this.planeNormals.length) {
          let duplicate = false;
          for (let p = 0; p < numPlanes; p++) {
            if (dot(this.planeNormals[p], c.normal) > 0.992) {
              duplicate = true;
              break;
            }
          }
          if (!duplicate) {
            copyVec3(this.planeNormals[numPlanes++], c.normal);
          }
        }

        if (dot(this.vel, c.normal) < 0) {
          if (numPlanes === 1) {
            clipVelocity(this.vel, c.normal, 1.001);
          } else {
            // Check if clipping against c.normal drives velocity into an earlier plane -> slide along crease!
            clipVelocity(this.vel, c.normal, 1.001);
            for (let p = 0; p < numPlanes - 1; p++) {
              if (dot(this.vel, this.planeNormals[p]) < -0.001) {
                cross(this._crease, this.planeNormals[p], c.normal);
                const cLen = length(this._crease);
                if (cLen > 1e-4) {
                  this._crease.x /= cLen;
                  this._crease.y /= cLen;
                  this._crease.z /= cLen;
                  const proj = dot(this.vel, this._crease);
                  this.vel.x = this._crease.x * proj;
                  this.vel.y = this._crease.y * proj;
                  this.vel.z = this._crease.z * proj;
                }
              }
            }
          }
        }
      }

      // Effortless Step-Up on stairs/curbs when grounded and brushing a vertical wall face (preserves 100% horizontal speed!)
      if (hitWallInSubstep && (wasGrounded || foundGround) && Math.hypot(preVx, preVz) > 0.4) {
        if (this.tryStepUp(world, stepWallNormalX, stepWallNormalZ)) {
          this.vel.x = preVx;
          this.vel.y = Math.max(0, this.vel.y * 0.25);
          this.vel.z = preVz;
          foundGround = true;
          steppedUpThisTick = true;
          this.stepUpGraceTimer = 0.08;
        }
      } else if (hitWallInSubstep && !foundGround && !wasGrounded && this.vel.y > -7.5) {
        // Forgiving auto ledge-vault if feet graze just beneath a flat platform lip
        this.tryLedgeVault(world, stepWallNormalX, stepWallNormalZ);
      }
    }

    // Update wall-riding / wall-coyote state
    if (foundWall && !foundGround) {
      this.wallCoyoteTimer = 0.17;
      const alongSpd = horizLength(this.vel);
      this.isWallRiding = alongSpd > 4.2 && this.airTime > 0.06;
      if (this.isWallRiding && wallSurfType === 'wall') {
        this.groundSurface = 'wall';
      }
    } else {
      this.isWallRiding = false;
    }

    // =========================================================================
    // SMART DOWNWARD GROUND-SNAP (Glues downhill carving over slope crests!)
    // =========================================================================
    const launchingUpward = (prevSurface === 'ramp' && this.vel.y > 1.5) || this.vel.y > 7.2;
    if (
      !foundGround &&
      !steppedUpThisTick &&
      this.stepUpGraceTimer <= 0 &&
      wasGrounded &&
      this.justJumpedTimer <= 0 &&
      !launchingUpward &&
      this.bouncePadCooldown <= 0
    ) {
      const snapDist = slideHeld ? 0.58 : 0.34;
      const probeStart = setVec3(this._tmpA, this.pos.x, this.pos.y + 0.18, this.pos.z);
      const downDir = setVec3(this._tmpB, 0, -1, 0);
      if (world.raycast(probeStart, downDir, snapDist + 0.18, this._rayHit)) {
        if (this._rayHit.normal.y >= WALKABLE_NY && this._rayHit.surface !== 'bounce') {
          const dropY = this.pos.y - this._rayHit.point.y;
          if (dropY >= -0.02 && dropY <= snapDist) {
            this.pos.y = this._rayHit.point.y + 0.002;
            copyVec3(this.groundNormal, this._rayHit.normal);
            this.groundSurface = this._rayHit.surface;
            foundGround = true;
            this.projectVelocityOntoGround();
          }
        }
      }
    }

    // Final grounded / surf flags — cleanly detached during justJumpedTimer, stays smoothly attached up curved ramps!
    if (foundGround && this.justJumpedTimer <= 0) {
      this.grounded = true;
      this.onSurfSlope = false;
    } else if (foundSurf && !foundGround && this.justJumpedTimer <= 0) {
      this.grounded = false;
      this.onSurfSlope = true;
    } else {
      this.grounded = false;
      this.onSurfSlope = false;
    }
  }

  private probeNearbyWallForKick(world: CollisionWorld): boolean {
    const origin = setVec3(this._tmpA, this.pos.x, this.pos.y + this.height * 0.5, this.pos.z);
    const maxDist = this.radius + 0.42;
    const dirs: [number, number][] = [
      [this._right.x, this._right.z],
      [-this._right.x, -this._right.z],
      [this._forward.x, this._forward.z],
      [-this._forward.x, -this._forward.z],
    ];

    for (let i = 0; i < dirs.length; i++) {
      setVec3(this._tmpB, dirs[i][0], 0, dirs[i][1]);
      if (world.raycast(origin, this._tmpB, maxDist, this._rayHit)) {
        if (Math.abs(this._rayHit.normal.y) < SURFABLE_NY) {
          const wLen = Math.hypot(this._rayHit.normal.x, this._rayHit.normal.z);
          if (wLen > 0.01) {
            setVec3(this.wallNormal, this._rayHit.normal.x / wLen, 0, this._rayHit.normal.z / wLen);
            // Respect same-wall anti-spam lock
            if (this.sameWallLockTimer > 0 && dot(this.wallNormal, this.lastWallKickNormal) > 0.88) {
              continue;
            }
            return true;
          }
        }
      }
    }
    return false;
  }

  private tryStepUp(world: CollisionWorld, wallNx: number, wallNz: number): boolean {
    // Probe forward into the step riser at STEP_HEIGHT above current feet
    const intoX = -wallNx;
    const intoZ = -wallNz;
    const probeDist = this.radius + 0.14;
    const origin = setVec3(
      this._tmpA,
      this.pos.x + intoX * probeDist,
      this.pos.y + STEP_HEIGHT + 0.06,
      this.pos.z + intoZ * probeDist
    );
    const down = setVec3(this._tmpB, 0, -1, 0);

    if (!world.raycast(origin, down, STEP_HEIGHT + 0.06, this._rayHit)) return false;
    if (this._rayHit.normal.y < WALKABLE_NY) return false;

    const stepRise = this._rayHit.point.y - this.pos.y;
    if (stepRise <= 0.02 || stepRise > STEP_HEIGHT) return false;

    // Verify standing capsule fits cleanly on top of the step
    const testPos = setVec3(
      this._tmpA,
      this.pos.x + intoX * 0.08,
      this._rayHit.point.y + 0.012,
      this.pos.z + intoZ * 0.08
    );
    if (!world.overlapsCapsule(testPos, this.radius * 0.92, this.height, 0.02)) {
      this.pos.x = testPos.x;
      this.pos.y = testPos.y;
      this.pos.z = testPos.z;
      return true;
    }
    return false;
  }

  private tryLedgeVault(world: CollisionWorld, wallNx: number, wallNz: number): void {
    const intoX = -wallNx;
    const intoZ = -wallNz;
    // Only vault if player is actively moving toward the ledge
    if (this.vel.x * intoX + this.vel.z * intoZ < 0.8) return;

    const probeDist = this.radius + 0.28;
    const origin = setVec3(
      this._tmpA,
      this.pos.x + intoX * probeDist,
      this.pos.y + 1.25,
      this.pos.z + intoZ * probeDist
    );
    const down = setVec3(this._tmpB, 0, -1, 0);

    if (!world.raycast(origin, down, 0.92, this._rayHit)) return;
    if (this._rayHit.normal.y < WALKABLE_NY) return;

    const rise = this._rayHit.point.y - this.pos.y;
    if (rise < 0.35 || rise > 1.15) return;

    const landingPos = setVec3(
      this._tmpA,
      this.pos.x + intoX * 0.34,
      this._rayHit.point.y + 0.02,
      this.pos.z + intoZ * 0.34
    );
    if (!world.overlapsCapsule(landingPos, this.radius * 0.9, CROUCH_HEIGHT, 0.02)) {
      this.pos.y = Math.max(this.pos.y, this._rayHit.point.y - 0.15);
      this.vel.y = Math.max(this.vel.y, 7.6);
      this.vel.x += intoX * 2.5;
      this.vel.z += intoZ * 2.5;
      this.emit('ledgeVault', this._rayHit.normal, 0.85);
    }
  }

  private triggerBouncePad(power: number, bounceDir: Vec3 | null, normal: Vec3): void {
    const wasDiving = this.isDiving;
    const boostMult = wasDiving ? 1.32 : 1.0; // Dive-Slamming a bounce pad supercharges it!!
    const launchPower = (power > 0 ? power : 25) * boostMult;

    this.grounded = false;
    this.onSurfSlope = false;
    this.isSliding = false;
    this.isDiving = false;
    this.doubleJumpAvailable = true;
    this.dashCooldown = 0; // Bounce pads refresh dash immediately!
    this.bouncePadCooldown = 0.22;
    this.jumpCutDisabledTimer = 0.38;
    this.justJumpedTimer = 0.1;

    if (bounceDir) {
      // Combine existing horizontal carry smoothly with directional launch
      this.vel.x = this.vel.x * 0.45 + bounceDir.x * launchPower;
      this.vel.y = Math.max(bounceDir.y * launchPower, 18);
      this.vel.z = this.vel.z * 0.45 + bounceDir.z * launchPower;
    } else {
      this.vel.y = Math.max(launchPower, this.vel.y + launchPower * 0.6);
    }

    this.emit('bouncePad', normal, wasDiving ? 1.5 : 1.0);
  }

  private onLanded(preImpactVy: number, slideHeld: boolean): void {
    const impactSpeed = Math.abs(Math.min(0, preImpactVy));
    this.lastImpactSpeed = impactSpeed;
    this.landGraceTimer = 0.09; // 90ms frictionless bhop/slide landing grace!

    const n = this.groundNormal;
    const slopeSin = Math.sqrt(Math.max(0, 1 - n.y * n.y));
    const isRealSlope = slopeSin >= 0.13; // >= ~7.5 deg

    // =========================================================================
    // DIVE-SLAM PAYOFFS: SLOPE VELOCITY TRANSFER OR FLAT SUPER-BOUNCE!
    // =========================================================================
    if (this.isDiving) {
      const divePower = Math.max(impactSpeed, this.storedDiveSpeed);
      this.isDiving = false;
      this.storedDiveSpeed = 0;

      if (isRealSlope) {
        // Compute unit downhill tangent vector along the slope plane!
        const downTan = setVec3(this._tmpA, n.x * n.y, -(1 - n.y * n.y), n.z * n.y);
        normalize(downTan, downTan);

        // Convert 90% of vertical dive impact directly into blazing downhill slope velocity!
        const convertedSpeed = divePower * 0.92;
        const curTangent = Math.max(0, dot(this.vel, downTan));
        const finalDownhill = Math.max(curTangent + convertedSpeed * 0.72, convertedSpeed * 1.08);
        const add = Math.max(0, finalDownhill - curTangent);

        this.vel.x += downTan.x * add;
        this.vel.y += downTan.y * add;
        this.vel.z += downTan.z * add;
        this.projectVelocityOntoGround();
        this.isSliding = true;

        this.emit('slamSlope', n, clamp(length(this.vel) / 38, 0.8, 1.8));
        return;
      } else {
        // Flat ground Dive-Slam -> opens Super-Bounce ("Bonk Bounce") rebound window!
        this.slamBounceWindow = 0.21;
        this.emit('slamFlat', n, clamp(divePower / 32, 0.8, 1.6));
        return;
      }
    }

    // Normal landing onto a downward slope while holding Slide -> preserve & transfer falling energy smoothly!
    if (slideHeld && isRealSlope && impactSpeed > 5.5) {
      const downTan = setVec3(this._tmpA, n.x * n.y, -(1 - n.y * n.y), n.z * n.y);
      normalize(downTan, downTan);
      const transfer = impactSpeed * 0.52 * slopeSin * 1.8;
      this.vel.x += downTan.x * transfer;
      this.vel.y += downTan.y * transfer;
      this.vel.z += downTan.z * transfer;
      this.projectVelocityOntoGround();
      this.isSliding = true;
    }

    if (impactSpeed > 4.2) {
      this.emit('land', n, clamp(impactSpeed / 24, 0.25, 1.3));
    }
  }
}
