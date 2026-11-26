import * as THREE from 'three';
import { CollisionWorld } from './collisionWorld';
import { buildMovementPlayground } from './levelBuilder';
import { PlayerController, PlayerInput } from './playerController';
import { CharacterVisuals } from './characterVisuals';
import { CameraRig } from './cameraRig';
import { AudioEngine } from './audioEngine';
import { lerp } from './math';

const FIXED_DT = 1 / 120;
const MAX_FRAME_DT = 0.05;

export class GameEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly world: CollisionWorld;
  private readonly player: PlayerController;
  private readonly visuals: CharacterVisuals;
  private readonly camRig: CameraRig;
  private readonly audio: AudioEngine;

  private readonly keys = new Set<string>();
  private queuedJumpPress = false;
  private queuedWheelJumpPress = false;
  private queuedSlidePress = false;
  private queuedDashPress = false;

  private isPlaying = false;
  private pointerLocked = false;
  private mouseDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  private rafId = 0;
  private lastTime = 0;
  private accumulator = 0;
  private disposed = false;

  private readonly spawnYaw: number;
  private readonly onPlayStateChange: (playing: boolean) => void;

  constructor(canvas: HTMLCanvasElement, onPlayStateChange: (playing: boolean) => void) {
    this.canvas = canvas;
    this.onPlayStateChange = onPlayStateChange;

    // =========================================================================
    // 1. CLEAN HIGH-CLARITY GREYBOX WEBGL SCENE & LIGHTING
    // =========================================================================
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xcfdce8);
    this.scene.fog = new THREE.Fog(0xcfdce8, 130, 320);

    this.camera = new THREE.PerspectiveCamera(
      74,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      450
    );

    // Crisp prototype studio daylight (neutral hemisphere + clean sun directional)
    const hemi = new THREE.HemisphereLight(0xf6fbff, 0x7c8794, 0.92);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff9ee, 1.05);
    sun.position.set(70, 125, 55);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 320;
    const d = 135;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    // =========================================================================
    // 2. PHYSICS COLLISION WORLD + GREYBOX PLAYGROUND + CONTROLLER
    // =========================================================================
    this.world = new CollisionWorld();
    const { group, spawnPos, spawnYaw } = buildMovementPlayground(this.world);
    this.scene.add(group);
    this.spawnYaw = spawnYaw;

    this.player = new PlayerController(spawnPos, spawnYaw);
    this.visuals = new CharacterVisuals(this.scene);
    this.visuals.resetTrails(spawnPos.x, spawnPos.y, spawnPos.z);

    this.camRig = new CameraRig();
    this.camRig.reset(spawnYaw);

    this.audio = new AudioEngine();

    this.bindEvents();
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public startPlay(): void {
    this.audio.unlock();
    this.setPlaying(true);

    // Request Pointer Lock for true 1:1 mouse-look air-strafing
    try {
      const req = this.canvas.requestPointerLock?.();
      if (req && typeof (req as Promise<void>).catch === 'function') {
        (req as Promise<void>).catch(() => {
          // Graceful fallback: stay playable with click-drag / arrow keys if pointer lock is restricted
        });
      }
    } catch {
      // Fallback remains active
    }
  }

  private setPlaying(playing: boolean): void {
    if (this.isPlaying !== playing) {
      this.isPlaying = playing;
      this.onPlayStateChange(playing);
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  private readonly onResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private readonly onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (this.pointerLocked) {
      this.setPlaying(true);
    } else {
      // User pressed ESC to unlock pointer -> gently restore minimal pause prompt
      this.keys.clear();
      this.setPlaying(false);
    }
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.mouseDragging = false;
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    this.audio.unlock();

    if (!this.isPlaying) {
      this.startPlay();
      return;
    }

    if (!this.pointerLocked && e.button === 0) {
      // Allow re-attempting pointer lock or drag-looking seamlessly
      this.mouseDragging = true;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      try {
        const req = this.canvas.requestPointerLock?.();
        if (req && typeof (req as Promise<void>).catch === 'function') {
          (req as Promise<void>).catch(() => {});
        }
      } catch {
        // Ignore
      }
    }

    // Right Click -> Kinetic Air-Dash!
    if (e.button === 2) {
      e.preventDefault();
      this.queuedDashPress = true;
    }
  };

  private readonly onMouseUp = (): void => {
    this.mouseDragging = false;
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (this.pointerLocked) {
      // Guard against occasional giant pointer-lock spike frames
      const dx = Math.abs(e.movementX) < 350 ? e.movementX : 0;
      const dy = Math.abs(e.movementY) < 350 ? e.movementY : 0;
      this.camRig.applyLookDelta(dx, dy);
    } else if (this.mouseDragging && this.isPlaying) {
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.camRig.applyLookDelta(dx, dy, 0.0042);
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.isPlaying) return;
    e.preventDefault();
    // Classic Megabonk / Source Scroll-Wheel Bunny Hop (buffers ground/surf/wall-kick cleanly without wasting mid-air double-jump!)
    this.queuedWheelJumpPress = true;
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;

    // Prevent browser scrolling on gameplay keys
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!this.isPlaying && (code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' || code === 'Space')) {
      this.audio.unlock();
      this.setPlaying(true);
    }

    const wasDown = this.keys.has(code);
    this.keys.add(code);

    if (!wasDown) {
      if (code === 'Space') {
        this.queuedJumpPress = true;
      } else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'ControlLeft' || code === 'ControlRight' || code === 'KeyC') {
        this.queuedSlidePress = true;
      } else if (code === 'KeyE' || code === 'KeyQ') {
        this.queuedDashPress = true;
      } else if (code === 'KeyR') {
        this.player.reset();
        this.camRig.reset(this.spawnYaw);
        this.visuals.resetTrails(this.player.pos.x, this.player.pos.y, this.player.pos.z);
      } else if (code === 'KeyV') {
        const isFirstPerson = this.camRig.toggleViewMode();
        this.visuals.setVisible(!isFirstPerson);
      } else if (code === 'KeyM') {
        this.audio.toggleMute();
      }
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private buildInput(): PlayerInput {
    const forward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const right = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const jumpHeld = this.keys.has('Space');
    const slideHeld =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.keys.has('ControlLeft') ||
      this.keys.has('ControlRight') ||
      this.keys.has('KeyC');

    const input: PlayerInput = {
      forward,
      right,
      jumpHeld,
      jumpPressed: this.queuedJumpPress,
      wheelJumpPressed: this.queuedWheelJumpPress,
      slideHeld,
      slidePressed: this.queuedSlidePress,
      dashPressed: this.queuedDashPress,
      yaw: this.camRig.yaw,
      pitch: this.camRig.pitch,
    };

    // Consume single-tick edge triggers
    this.queuedJumpPress = false;
    this.queuedWheelJumpPress = false;
    this.queuedSlidePress = false;
    this.queuedDashPress = false;

    return input;
  }

  private dispatchMovementEvents(): void {
    const evs = this.player.events;
    if (evs.length === 0) return;

    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      this.visuals.handleEvent(ev);
      this.camRig.handleEvent(ev);

      switch (ev.type) {
        case 'jump':
          this.audio.playJump(ev.streak, false, false);
          break;
        case 'perfectBhop':
          this.audio.playJump(ev.streak, true, false);
          break;
        case 'doubleJump':
          this.audio.playJump(0, false, true);
          break;
        case 'land':
          this.audio.playLand(this.player.lastImpactSpeed);
          break;
        case 'slideBurst':
          this.audio.playSlideBurst();
          break;
        case 'diveStart':
          this.audio.playDiveStart();
          break;
        case 'slamSlope':
          this.audio.playSlamConvert(this.player.speed);
          break;
        case 'slamFlat':
          this.audio.playLand(30);
          break;
        case 'superBounce':
          this.audio.playSuperBounce();
          break;
        case 'wallKick':
          this.audio.playWallKick(ev.streak);
          break;
        case 'dash':
          this.audio.playDash();
          break;
        case 'bouncePad':
          this.audio.playBouncePad();
          break;
      }
    }
    evs.length = 0;
  }

  private readonly loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const frameDt = Math.min((now - this.lastTime) * 0.001, MAX_FRAME_DT);
    this.lastTime = now;

    // Optional keyboard arrow camera turning (great fallback on trackpads!)
    const turnKey = (this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0);
    const pitchKey = (this.keys.has('ArrowDown') ? 1 : 0) - (this.keys.has('ArrowUp') ? 1 : 0);
    if (turnKey !== 0 || pitchKey !== 0) {
      this.camRig.applyLookDelta(turnKey * frameDt * 950, pitchKey * frameDt * 680);
    }

    // Fixed 120Hz Physics Accumulator
    this.accumulator += frameDt;
    while (this.accumulator >= FIXED_DT) {
      const input = this.buildInput();
      this.player.step(input, this.world, FIXED_DT);
      this.dispatchMovementEvents();
      this.accumulator -= FIXED_DT;
    }

    // Render interpolation between previous and current 120Hz physics tick
    const alpha = this.accumulator / FIXED_DT;
    const rx = lerp(this.player.prevPos.x, this.player.pos.x, alpha);
    const ry = lerp(this.player.prevPos.y, this.player.pos.y, alpha);
    const rz = lerp(this.player.prevPos.z, this.player.pos.z, alpha);

    const strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    this.visuals.update(this.player, this.world, rx, ry, rz, frameDt);
    this.camRig.update(this.camera, this.player, this.world, rx, ry, rz, strafe, frameDt);
    this.audio.updateContinuous(
      this.player.speed,
      this.player.isSliding || this.player.onSurfSlope,
      this.player.isWallRiding,
      this.player.isDiving
    );

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.audio.dispose();
    this.renderer.dispose();
  }
}
