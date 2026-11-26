import * as THREE from 'three';
import { CollisionWorld, SurfaceType } from './collisionWorld';
import { Vec3 } from './math';
import { createSurfaceMaterials } from './textures';

interface SurfaceBucket {
  positions: number[];
  normals: number[];
  uvs: number[];
}

class LevelBuilder {
  private readonly buckets: Record<SurfaceType, SurfaceBucket> = {
    ground: { positions: [], normals: [], uvs: [] },
    slope: { positions: [], normals: [], uvs: [] },
    ramp: { positions: [], normals: [], uvs: [] },
    wall: { positions: [], normals: [], uvs: [] },
    bounce: { positions: [], normals: [], uvs: [] },
  };

  private readonly world: CollisionWorld;

  constructor(world: CollisionWorld) {
    this.world = world;
  }

  /**
   * Adds a CCW triangle (a, b, c) with outward normal `(b-a) x (c-a)`.
   */
  public addTri(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    surface: SurfaceType,
    bouncePower = 0,
    bounceDir: Vec3 | null = null
  ): void {
    const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
    const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len < 1e-6) return;
    nx /= len;
    ny /= len;
    nz /= len;

    const bucket = this.buckets[surface];
    bucket.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    bucket.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    bucket.uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);

    this.world.addTriangle(a, b, c, surface, bouncePower, bounceDir);
  }

  /**
   * Adds a CCW quad (a, b, c, d) where (b-a) x (c-a) points outward.
   */
  public addQuad(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    d: Vec3,
    surface: SurfaceType,
    uvA?: [number, number],
    uvB?: [number, number],
    uvC?: [number, number],
    uvD?: [number, number],
    bouncePower = 0,
    bounceDir: Vec3 | null = null
  ): void {
    // Compute automatic metric UVs if not provided (1 tile = 4m => 0.25 scale)
    let ua = uvA, ub = uvB, uc = uvC, ud = uvD;
    if (!ua || !ub || !uc || !ud) {
      const w1 = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 0.25;
      const w2 = Math.hypot(c.x - d.x, c.y - d.y, c.z - d.z) * 0.25;
      const h1 = Math.hypot(d.x - a.x, d.y - a.y, d.z - a.z) * 0.25;
      const h2 = Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z) * 0.25;
      const w = (w1 + w2) * 0.5;
      const h = (h1 + h2) * 0.5;
      ua = [0, 0];
      ub = [w, 0];
      uc = [w, h];
      ud = [0, h];
    }
    this.addTri(a, b, c, ua, ub, uc, surface, bouncePower, bounceDir);
    this.addTri(a, c, d, ua, uc, ud, surface, bouncePower, bounceDir);
  }

  private transformLocal(lx: number, ly: number, lz: number, ox: number, oy: number, oz: number, yaw: number): Vec3 {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return {
      x: ox + lx * c + lz * s,
      y: oy + ly,
      z: oz - lx * s + lz * c,
    };
  }

  /**
   * Oriented solid box centered at (cx, baseY + sy/2, cz) with dimensions (sx, sy, sz).
   */
  public addBox(
    cx: number,
    baseY: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    surface: SurfaceType,
    yaw = 0,
    topSurface?: SurfaceType,
    bouncePower = 0,
    bounceDir: Vec3 | null = null
  ): void {
    const hx = sx * 0.5;
    const hz = sz * 0.5;
    const y0 = 0;
    const y1 = sy;

    const pt = (lx: number, ly: number, lz: number) =>
      this.transformLocal(lx, ly, lz, cx, baseY, cz, yaw);

    // 8 corners
    const b00 = pt(-hx, y0, -hz);
    const b10 = pt(hx, y0, -hz);
    const b11 = pt(hx, y0, hz);
    const b01 = pt(-hx, y0, hz);

    const t00 = pt(-hx, y1, -hz);
    const t10 = pt(hx, y1, -hz);
    const t11 = pt(hx, y1, hz);
    const t01 = pt(-hx, y1, hz);

    const topS = topSurface ?? surface;
    const uvTopX = topS === 'bounce' ? 1 : sx * 0.25;
    const uvTopZ = topS === 'bounce' ? 1 : sz * 0.25;

    // Top (+Y): CCW looking from +Y -> t00, t01, t11, t10
    this.addQuad(
      t00, t01, t11, t10,
      topS,
      [0, 0], [0, uvTopZ], [uvTopX, uvTopZ], [uvTopX, 0],
      bouncePower,
      bounceDir
    );
    // Bottom (-Y): b00, b10, b11, b01
    if (baseY > 0.05) {
      this.addQuad(b00, b10, b11, b01, surface);
    }
    // Front (+Z): b01, b11, t11, t01
    this.addQuad(b01, b11, t11, t01, surface);
    // Back (-Z): b10, b00, t00, t10
    this.addQuad(b10, b00, t00, t10, surface);
    // Right (+X): b11, b10, t10, t11
    this.addQuad(b11, b10, t10, t11, surface);
    // Left (-X): b00, b01, t01, t00
    this.addQuad(b00, b01, t01, t00, surface);
  }

  /**
   * Solid linear wedge ramp: low at local -Z (z = -length/2), high at local +Z (z = +length/2).
   * After yaw rotation, local +Z points along (sin(yaw), 0, cos(yaw)).
   */
  public addWedge(
    cx: number,
    baseY: number,
    cz: number,
    width: number,
    height: number,
    length: number,
    yaw: number,
    surface: SurfaceType = 'ramp'
  ): void {
    const hx = width * 0.5;
    const hz = length * 0.5;
    const pt = (lx: number, ly: number, lz: number) =>
      this.transformLocal(lx, ly, lz, cx, baseY, cz, yaw);

    const bL0 = pt(-hx, 0, -hz);
    const bR0 = pt(hx, 0, -hz);
    const bL1 = pt(-hx, 0, hz);
    const bR1 = pt(hx, 0, hz);
    const tL1 = pt(-hx, height, hz);
    const tR1 = pt(hx, height, hz);

    const slopeLen = Math.hypot(length, height);
    const uW = width * 0.25;
    const vL = slopeLen * 0.25;

    // Sloped face (normal points up and -Z): bL0 -> tL1 -> tR1 -> bR0
    // Verify CCW: (tL1 - bL0) = (0, H, L), (tR1 - bL0) = (W, H, L)
    // Cross = (H*L - L*H, L*W - 0, 0 - H*W) = (0, L*W, -H*W) -> +Y and -Z! Correct!
    this.addQuad(
      bL0, tL1, tR1, bR0,
      surface,
      [0, 0], [0, vL], [uW, vL], [uW, 0]
    );

    // Back vertical face (+Z): bL1 -> bR1 -> tR1 -> tL1
    this.addQuad(bL1, bR1, tR1, tL1, 'ground');

    // Left side (-X): bL0 -> bL1 -> tL1
    // (bL1-bL0)=(0,0,L), (tL1-bL0)=(0,H,L) -> cross = (-L*H, 0, 0) -> -X! Correct!
    this.addTri(bL0, bL1, tL1, [0, 0], [length * 0.25, 0], [length * 0.25, height * 0.25], 'ground');

    // Right side (+X): bR0 -> tR1 -> bR1
    // (tR1-bR0)=(0,H,L), (bR1-bR0)=(0,0,L) -> cross = (H*L, 0, 0) -> +X! Correct!
    this.addTri(bR0, tR1, bR1, [0, 0], [length * 0.25, height * 0.25], [length * 0.25, 0], 'ground');
  }

  /**
   * Smooth multi-segment curved ramp or ski chute.
   * Local z goes from 0 (low start, y=0) to length (high end, y=height).
   * curveType:
   *  - 'concave': quarter-pipe / launch kicker (flat at bottom, steep at top)
   *  - 'scurve': smooth cosine drop chute (flat at top AND bottom for buttery transitions!)
   *  - 'parabola': quadratic jump kicker
   */
  public addCurvedRamp(
    startX: number,
    baseY: number,
    startZ: number,
    width: number,
    length: number,
    height: number,
    yaw: number,
    segments: number,
    surface: SurfaceType,
    curveType: 'concave' | 'scurve' | 'parabola' = 'concave',
    solidSides = true
  ): void {
    const hx = width * 0.5;
    const pt = (lx: number, ly: number, lz: number) =>
      this.transformLocal(lx, ly, lz, startX, baseY, startZ, yaw);

    const evalY = (t: number): number => {
      if (curveType === 'scurve') {
        return height * 0.5 * (1 - Math.cos(Math.PI * t));
      }
      if (curveType === 'parabola') {
        return height * (t * t);
      }
      // Concave smooth quarter-pipe curve (leaves slightly angled for clean air launch)
      return height * (1 - Math.cos(t * Math.PI * 0.46)) / (1 - Math.cos(Math.PI * 0.46));
    };

    let arcLen = 0;
    let prevZ = 0;
    let prevY = evalY(0);
    const uW = width * 0.25;

    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const curZ = t * length;
      const curY = evalY(t);
      const segLen = Math.hypot(curZ - prevZ, curY - prevY);
      const nextArc = arcLen + segLen;

      const pL0 = pt(-hx, prevY, prevZ);
      const pR0 = pt(hx, prevY, prevZ);
      const pL1 = pt(-hx, curY, curZ);
      const pR1 = pt(hx, curY, curZ);

      // Top riding surface: pL0 -> pL1 -> pR1 -> pR0 (+Y / -Z outward normal)
      this.addQuad(
        pL0, pL1, pR1, pR0,
        surface,
        [0, arcLen * 0.25],
        [0, nextArc * 0.25],
        [uW, nextArc * 0.25],
        [uW, arcLen * 0.25]
      );

      if (solidSides) {
        const bL0 = pt(-hx, 0, prevZ);
        const bL1 = pt(-hx, 0, curZ);
        const bR0 = pt(hx, 0, prevZ);
        const bR1 = pt(hx, 0, curZ);

        // Left side (-X): bL0 -> bL1 -> pL1 -> pL0
        if (prevY > 0.01 || curY > 0.01) {
          this.addQuad(
            bL0, bL1, pL1, pL0,
            'ground',
            [prevZ * 0.25, 0],
            [curZ * 0.25, 0],
            [curZ * 0.25, curY * 0.25],
            [prevZ * 0.25, prevY * 0.25]
          );
          // Right side (+X): bR1 -> bR0 -> pR0 -> pR1
          this.addQuad(
            bR1, bR0, pR0, pR1,
            'ground',
            [curZ * 0.25, 0],
            [prevZ * 0.25, 0],
            [prevZ * 0.25, prevY * 0.25],
            [curZ * 0.25, curY * 0.25]
          );
        }
      }

      prevZ = curZ;
      prevY = curY;
      arcLen = nextArc;
    }

    if (solidSides && height > 0.05) {
      // Back wall at z = length (+Z outward)
      const bL = pt(-hx, 0, length);
      const bR = pt(hx, 0, length);
      const tL = pt(-hx, height, length);
      const tR = pt(hx, height, length);
      this.addQuad(bL, bR, tR, tL, 'ground');
    }
  }

  /**
   * Sculpted U-shaped Skatepark Half-Pipe with flat center floor, smooth curved quarter-pipe walls,
   * and wide flat top coping decks on both sides.
   */
  public addHalfPipe(
    cx: number,
    baseY: number,
    cz: number,
    length: number,
    flatWidth: number,
    wallWidth: number,
    wallHeight: number,
    deckWidth: number,
    yaw: number,
    segments = 14
  ): void {
    // Center flat floor
    const halfFlat = flatWidth * 0.5;
    const hz = length * 0.5;
    const pt = (lx: number, ly: number, lz: number) =>
      this.transformLocal(lx, ly, lz, cx, baseY, cz, yaw);

    // Flat floor quad (subtle overlap flush with baseY)
    const f00 = pt(-halfFlat, 0.02, -hz);
    const f01 = pt(-halfFlat, 0.02, hz);
    const f11 = pt(halfFlat, 0.02, hz);
    const f10 = pt(halfFlat, 0.02, -hz);
    this.addQuad(f00, f01, f11, f10, 'slope');

    // Left & right smooth walls using curved ramps rotated +/-90 degrees
    // Left wall goes from x = -halfFlat outward to -halfFlat - wallWidth
    this.addCurvedRamp(
      cx - halfFlat * Math.cos(yaw),
      baseY,
      cz + halfFlat * Math.sin(yaw),
      length,
      wallWidth,
      wallHeight,
      yaw - Math.PI * 0.5,
      segments,
      'slope',
      'concave',
      true
    );

    // Right wall goes from x = +halfFlat outward to +halfFlat + wallWidth
    this.addCurvedRamp(
      cx + halfFlat * Math.cos(yaw),
      baseY,
      cz - halfFlat * Math.sin(yaw),
      length,
      wallWidth,
      wallHeight,
      yaw + Math.PI * 0.5,
      segments,
      'slope',
      'concave',
      true
    );

    // Left & right top decks so players can air out and land cleanly on top
    const deckOffset = halfFlat + wallWidth + deckWidth * 0.5;
    this.addBox(
      cx - deckOffset * Math.cos(yaw),
      baseY,
      cz + deckOffset * Math.sin(yaw),
      deckWidth,
      wallHeight,
      length,
      'ground',
      yaw
    );
    this.addBox(
      cx + deckOffset * Math.cos(yaw),
      baseY,
      cz - deckOffset * Math.sin(yaw),
      deckWidth,
      wallHeight,
      length,
      'ground',
      yaw
    );
  }

  /**
   * Classic Source-engine triangular Surf Prism (`/\` cross-section running along local Z).
   */
  public addSurfRamp(
    cx: number,
    baseY: number,
    cz: number,
    length: number,
    halfWidth: number,
    height: number,
    yaw: number,
    surface: SurfaceType = 'slope'
  ): void {
    const hz = length * 0.5;
    const pt = (lx: number, ly: number, lz: number) =>
      this.transformLocal(lx, ly, lz, cx, baseY, cz, yaw);

    const bL0 = pt(-halfWidth, 0, -hz);
    const bR0 = pt(halfWidth, 0, -hz);
    const t0 = pt(0, height, -hz);

    const bL1 = pt(-halfWidth, 0, hz);
    const bR1 = pt(halfWidth, 0, hz);
    const t1 = pt(0, height, hz);

    const slopeW = Math.hypot(halfWidth, height) * 0.25;
    const lenUV = length * 0.25;

    // Left surf face (-X, +Y normal): bL0 -> bL1 -> t1 -> t0
    // (bL1-bL0)=(0,0,L), (t1-bL0)=(hw, H, L) -> cross = (-L*H, L*hw, 0) -> (-X, +Y)! Correct!
    this.addQuad(
      bL0, bL1, t1, t0,
      surface,
      [0, 0], [lenUV, 0], [lenUV, slopeW], [0, slopeW]
    );

    // Right surf face (+X, +Y normal): bR1 -> bR0 -> t0 -> t1
    // (bR0-bR1)=(0,0,-L), (t0-bR1)=(-hw, H, -L) -> cross = (L*H, L*hw, 0) -> (+X, +Y)! Correct!
    this.addQuad(
      bR1, bR0, t0, t1,
      surface,
      [0, 0], [lenUV, 0], [lenUV, slopeW], [0, slopeW]
    );

    // End caps
    this.addTri(bR0, bL0, t0, [0, 0], [halfWidth * 0.5, 0], [halfWidth * 0.25, height * 0.25], 'ground');
    this.addTri(bL1, bR1, t1, [0, 0], [halfWidth * 0.5, 0], [halfWidth * 0.25, height * 0.25], 'ground');
    // Bottom face (if elevated)
    if (baseY > 0.1) {
      this.addQuad(bL0, bR0, bR1, bL1, 'ground');
    }
  }

  /**
   * Rolling sinusoidal ski hills (Megabonk/Tribes rollercoaster waves).
   */
  public addWaveHills(
    startX: number,
    baseY: number,
    startZ: number,
    width: number,
    totalLength: number,
    waveCount: number,
    amplitude: number,
    yaw: number,
    segments = 48,
    surface: SurfaceType = 'slope'
  ): void {
    const hx = width * 0.5;
    const pt = (lx: number, ly: number, lz: number) =>
      this.transformLocal(lx, ly, lz, startX, baseY, startZ, yaw);

    const evalY = (t: number): number => {
      // Smooth wave that starts and ends cleanly at y = 0
      return amplitude * 0.5 * (1 - Math.cos(Math.PI * 2 * waveCount * t));
    };

    let arc = 0;
    let prevZ = 0;
    let prevY = evalY(0);
    const uW = width * 0.25;

    for (let i = 1; i <= segments; i++) {
      const t = i / segments;
      const curZ = t * totalLength;
      const curY = evalY(t);
      const nextArc = arc + Math.hypot(curZ - prevZ, curY - prevY);

      const pL0 = pt(-hx, prevY, prevZ);
      const pR0 = pt(hx, prevY, prevZ);
      const pL1 = pt(-hx, curY, curZ);
      const pR1 = pt(hx, curY, curZ);

      this.addQuad(
        pL0, pL1, pR1, pR0,
        surface,
        [0, arc * 0.25], [0, nextArc * 0.25], [uW, nextArc * 0.25], [uW, arc * 0.25]
      );

      // Solid sides down to baseY
      const bL0 = pt(-hx, 0, prevZ);
      const bL1 = pt(-hx, 0, curZ);
      const bR0 = pt(hx, 0, prevZ);
      const bR1 = pt(hx, 0, curZ);
      if (prevY > 0.02 || curY > 0.02) {
        this.addQuad(bL0, bL1, pL1, pL0, 'ground');
        this.addQuad(bR1, bR0, pR0, pR1, 'ground');
      }

      prevZ = curZ;
      prevY = curY;
      arc = nextArc;
    }
  }

  /**
   * Sweeping Banked Velodrome Curve: smooth curved radial bank rising from innerR (y=0) to outerR (y=bankHeight).
   */
  public addBankedTurn(
    centerX: number,
    baseY: number,
    centerZ: number,
    innerR: number,
    outerR: number,
    startAngle: number,
    endAngle: number,
    bankHeight: number,
    arcSegs = 22,
    radSegs = 8,
    surface: SurfaceType = 'slope'
  ): void {
    const sample = (u: number, v: number): Vec3 => {
      const ang = startAngle + (endAngle - startAngle) * u;
      const r = innerR + (outerR - innerR) * v;
      // Parabolic bowl profile rising cleanly toward outer edge
      const y = baseY + bankHeight * (v * v);
      return {
        x: centerX + Math.cos(ang) * r,
        y,
        z: centerZ + Math.sin(ang) * r,
      };
    };

    const dirSign = endAngle >= startAngle ? 1 : -1;

    for (let i = 0; i < arcSegs; i++) {
      const u0 = i / arcSegs;
      const u1 = (i + 1) / arcSegs;

      for (let j = 0; j < radSegs; j++) {
        const v0 = j / radSegs;
        const v1 = (j + 1) / radSegs;

        const p00 = sample(u0, v0);
        const p10 = sample(u1, v0);
        const p11 = sample(u1, v1);
        const p01 = sample(u0, v1);

        // Ensure upward (+Y) and inward-facing normal regardless of arc direction
        if (dirSign > 0) {
          this.addQuad(p00, p10, p11, p01, surface);
        } else {
          this.addQuad(p00, p01, p11, p10, surface);
        }
      }

      // Outer vertical backing wall (outward normal away from center)
      const o0 = sample(u0, 1);
      const o1 = sample(u1, 1);
      const b0 = { x: o0.x, y: baseY, z: o0.z };
      const b1 = { x: o1.x, y: baseY, z: o1.z };
      if (dirSign > 0) {
        this.addQuad(b1, b0, o0, o1, 'ground');
      } else {
        this.addQuad(b0, b1, o1, o0, 'ground');
      }
    }
  }

  /**
   * Kinetic Bounce Pad block with impulse metadata.
   */
  public addBouncePad(
    cx: number,
    baseY: number,
    cz: number,
    width: number,
    depth: number,
    power: number,
    bounceDir: Vec3 | null = null,
    yaw = 0
  ): void {
    let normDir: Vec3 | null = null;
    if (bounceDir) {
      const len = Math.hypot(bounceDir.x, bounceDir.y, bounceDir.z);
      if (len > 1e-5) {
        normDir = { x: bounceDir.x / len, y: bounceDir.y / len, z: bounceDir.z / len };
      }
    }
    this.addBox(cx, baseY, cz, width, 0.36, depth, 'ground', yaw, 'bounce', power, normDir);
  }

  public buildMeshes(): THREE.Group {
    const materials = createSurfaceMaterials();
    const group = new THREE.Group();

    (Object.keys(this.buckets) as SurfaceType[]).forEach((surface) => {
      const bucket = this.buckets[surface];
      if (bucket.positions.length === 0) return;

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normals, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uvs, 2));
      geo.computeBoundingSphere();

      const mesh = new THREE.Mesh(geo, materials[surface]);
      mesh.receiveShadow = true;
      mesh.castShadow = surface !== 'ground'; // Keep shadows crisp & fast
      group.add(mesh);
    });

    return group;
  }
}

export function buildMovementPlayground(world: CollisionWorld): {
  group: THREE.Group;
  spawnPos: Vec3;
  spawnYaw: number;
} {
  const b = new LevelBuilder(world);

  // =========================================================================
  // 0. MAIN ARENA FLOOR (260m x 260m) + PERIMETER QUARTER-PIPE RIM WALLS
  // =========================================================================
  const ARENA_HALF = 128;
  b.addQuad(
    { x: -ARENA_HALF, y: 0, z: -ARENA_HALF },
    { x: -ARENA_HALF, y: 0, z: ARENA_HALF },
    { x: ARENA_HALF, y: 0, z: ARENA_HALF },
    { x: ARENA_HALF, y: 0, z: -ARENA_HALF },
    'ground',
    [0, 0],
    [0, ARENA_HALF * 0.5],
    [ARENA_HALF * 0.5, ARENA_HALF * 0.5],
    [ARENA_HALF * 0.5, 0]
  );

  // Smooth curved perimeter quarter-pipe walls all around the arena so you carve back in!
  const rimDist = 114;
  const rimSpan = 228;
  const rimDepth = 14;
  const rimHeight = 14;
  // North rim (curving upward toward -Z)
  b.addCurvedRamp(0, 0, -rimDist, rimSpan, rimDepth, rimHeight, Math.PI, 10, 'slope', 'concave', false);
  // South rim (curving upward toward +Z)
  b.addCurvedRamp(0, 0, rimDist, rimSpan, rimDepth, rimHeight, 0, 10, 'slope', 'concave', false);
  // East rim (curving upward toward +X)
  b.addCurvedRamp(rimDist, 0, 0, rimSpan, rimDepth, rimHeight, Math.PI * 0.5, 10, 'slope', 'concave', false);
  // West rim (curving upward toward -X)
  b.addCurvedRamp(-rimDist, 0, 0, rimSpan, rimDepth, rimHeight, -Math.PI * 0.5, 10, 'slope', 'concave', false);

  // =========================================================================
  // 1. CENTRAL LAUNCH PLAZA — Immediate Starter Kickers, Spine & Flow Entry
  // =========================================================================
  // Twin launch kickers framing the North sightline toward the Grand Half-Pipe
  b.addCurvedRamp(-11.5, 0, 8, 7.5, 10, 4.2, Math.PI, 10, 'ramp', 'parabola');
  b.addCurvedRamp(11.5, 0, 8, 7.5, 10, 4.2, Math.PI, 10, 'ramp', 'parabola');

  // Classic Skatepark Spine Transfer (double-sided back-to-back concave ramps) right at plaza east-center
  b.addCurvedRamp(24, 0, 26, 12, 7.5, 4.6, 0, 10, 'ramp', 'concave');
  b.addCurvedRamp(24, 0, 41, 12, 7.5, 4.6, Math.PI, 10, 'ramp', 'concave');

  // Quick Directional Bounce Pad flanking spawn for instant aerial testing
  b.addBouncePad(-22, 0, 18, 5, 5, 25, { x: 0, y: 1, z: 0 });
  b.addBouncePad(22, 0, 18, 5, 5, 26, { x: 0.45, y: 1, z: -0.35 }); // Launches right toward Surf Circuit!

  // =========================================================================
  // 2. NORTH ZONE — THE GRAND HALF-PIPE & ROLLERCOASTER SKI VALLEY
  // =========================================================================
  // Huge 52m-long Half-Pipe aligned straight ahead from Spawn!
  // Flat bottom width 14m, smooth 11m curved walls rising to 11.5m high, 6m top decks!
  b.addHalfPipe(0, 0, -34, 52, 14, 11, 11.5, 6, 0, 14);

  // Smooth entry roll-in ramps up onto the Half-Pipe coping decks from the South side
  b.addCurvedRamp(-21, 0, 10, 6, 18, 11.5, Math.PI, 12, 'slope', 'scurve');
  b.addCurvedRamp(21, 0, 10, 6, 18, 11.5, Math.PI, 12, 'slope', 'scurve');

  // Rollercoaster Ski-Wave Run extending North from the Half-Pipe exit (z = -62 -> -104)
  // 3 big smooth rolling sine hills (6.8m high) — Dive-Slam the backsides for Mach 1!
  b.addWaveHills(0, 0, -62, 24, 42, 3, 6.8, Math.PI, 48, 'slope');

  // =========================================================================
  // 3. EAST ZONE — SOURCE SURF CIRCUIT & BANKED VELODROME BOWL
  // =========================================================================
  // Elevated Surf Start Platform (y = 14m) with bounce-pad elevator & roll-in chute
  b.addBox(48, 0, 34, 16, 14, 16, 'ground');
  b.addBouncePad(36, 0, 34, 5.5, 5.5, 24, { x: 0.3, y: 1, z: 0 }); // Easy 1-hop elevator up!
  // Steep drop-in slide descending North from the platform (z=26, y=14 -> z=6, y=0) directly into Surf Ramp #1!
  b.addCurvedRamp(48, 0, 6, 10, 20, 14, 0, 14, 'slope', 'scurve');

  // Chain of Classic Angled Source Surf Wedges curving smoothly North & East!
  // Surf Wedge #1
  b.addSurfRamp(52, 1.2, -8, 24, 6.2, 6.4, 0.08, 'slope');
  // Surf Wedge #2 (slightly higher & shifted right — air-strafe from #1 onto #2!)
  b.addSurfRamp(64, 5, -30, 26, 6.4, 6.6, -0.14, 'slope');
  // Surf Wedge #3 (sweeping into the northeast velodrome!)
  b.addSurfRamp(72, 4, -58, 26, 6.4, 6.6, -0.32, 'slope');
  // Ground recovery kicker underneath the surf line
  b.addCurvedRamp(60, 0, -16, 10, 12, 5.5, Math.PI, 10, 'ramp', 'parabola');

  // Giant 180-Degree Banked Velodrome Turn in Northeast corner (center at x=54, z=-78)
  // Curves smoothly from East around North back toward West/Half-Pipe!
  b.addBankedTurn(56, 0, -78, 16, 40, -Math.PI * 0.85, Math.PI * 0.2, 13, 24, 10, 'slope');

  // Sweeping Downhill Return Ski Chute along the East flank (x = 86, running South)
  b.addBox(92, 0, -40, 14, 18, 16, 'ground');
  b.addCurvedRamp(92, 0, 22, 14, 54, 18, Math.PI, 20, 'slope', 'scurve');
  // Big ramp at bottom of the East Ski Chute launching you diagonally toward Center Plaza
  b.addCurvedRamp(92, 0, 34, 14, 14, 6.5, -Math.PI * 0.25, 12, 'ramp', 'concave');

  // =========================================================================
  // 4. WEST ZONE — WALL-KICK CANYON, STEP/VAULT LAB & BHOP PILLARS
  // =========================================================================
  // Micro Step-Up & Ledge-Vault Test Deck near Spawn West
  for (let i = 0; i < 8; i++) {
    // Crisp 0.32m stairs (auto step-up glides effortlessly!)
    b.addBox(-30, 0, 24 - i * 1.1, 6, (i + 1) * 0.32, 1.15, 'ground');
  }
  b.addBox(-30, 0, 13, 6, 2.56, 5, 'ground');
  // Ledge-vault height test blocks (1.0m, 1.8m, 2.8m)
  b.addBox(-38, 0, 22, 4.5, 1.1, 4.5, 'ground');
  b.addBox(-38, 0, 15, 4.5, 2.0, 4.5, 'ground');
  b.addBox(-38, 0, 8, 4.5, 3.0, 4.5, 'ground');

  // WALL-KICK CANYON: Staggered parallel terracotta wall-run/wall-kick panels rising toward North-West Overlook!
  // Base recovery ramp at south entrance to launch into the canyon
  b.addCurvedRamp(-52, 0, 12, 10, 12, 4.8, Math.PI, 10, 'ramp', 'parabola');

  // 5 alternating wall-kick slabs spaced 9.5m apart laterally, ascending in altitude
  b.addBox(-58, 2, -6, 1.8, 13, 18, 'wall');
  b.addBox(-46, 5, -19, 1.8, 13, 18, 'wall');
  b.addBox(-58, 8, -32, 1.8, 13, 18, 'wall');
  b.addBox(-46, 11, -45, 1.8, 13, 18, 'wall');
  b.addBox(-58, 14, -58, 1.8, 13, 18, 'wall');

  // High West Overlook Summit (y = 20m) rewarding a clean 5-wall-kick chain!
  b.addBox(-52, 0, -76, 22, 20, 18, 'ground');
  // Giant downhill ski ramp descending East off the West Overlook (x=-41, y=20 -> x=-11, y=0) into the North Valley!
  b.addCurvedRamp(-11, 0, -76, 12, 30, 20, -Math.PI * 0.5, 18, 'slope', 'scurve');

  // Double-sided Freestanding Wall-Kick Fin Pillars scattered in the West Plaza for freestyle combos
  b.addBox(-32, 0, -24, 1.6, 12, 16, 'wall', 0.25);
  b.addBox(-32, 0, -54, 1.6, 12, 16, 'wall', -0.25);

  // BHOP STEPPING-STONE PILLARS (Far West, x = -86): Progressively wider gaps!
  const pillarZ = [44, 30, 12, -10, -36, -68];
  const pillarH = [3.5, 4.5, 5.5, 6.5, 7.5, 9.0];
  const pillarSize = [9, 8, 7.5, 7, 7, 10];
  // Entry ramp up to Pillar #1
  b.addCurvedRamp(-86, 0, 62, 8, 14, 3.5, Math.PI, 10, 'ramp', 'scurve');
  for (let i = 0; i < pillarZ.length; i++) {
    b.addBox(-86, 0, pillarZ[i], pillarSize[i], pillarH[i], pillarSize[i], 'ground');
  }
  // Launch kicker on final pillar toward the West Overlook
  b.addCurvedRamp(-86, 9, -71, 8, 8, 3.5, Math.PI * 0.4, 8, 'ramp', 'parabola');

  // =========================================================================
  // 5. SOUTH ZONE — THE SKY SPIRE & QUAD DIVE-SLAM DROP CHUTES (y = 32m!)
  // =========================================================================
  const spireX = 0;
  const spireZ = 78;
  const spireH = 32;

  // Massive Summit Deck
  b.addBox(spireX, 0, spireZ, 20, spireH, 20, 'ground');

  // PRIMARY NORTH MEGA DROP-IN SKI CHUTE (from y=32m at z=68 down to y=0 at z=28!)
  // Drop off, hold Slide/Dive-Slam mid-air onto this 38° chute -> EXPLODE toward the Grand Half-Pipe!
  b.addCurvedRamp(spireX, 0, 28, 14, 40, spireH, 0, 22, 'slope', 'scurve');

  // WEST DROP CHUTE (sweeping toward the Bhop Pillars & Wall-Kick Canyon)
  b.addCurvedRamp(-52, 0, spireZ, 12, 42, spireH, Math.PI * 0.5, 20, 'slope', 'scurve');

  // EAST DROP CHUTE (sweeping toward the Surf Circuit & East Velodrome)
  b.addCurvedRamp(52, 0, spireZ, 12, 42, spireH, -Math.PI * 0.5, 20, 'slope', 'scurve');

  // 3-STAGE BOUNCE PAD ELEVATOR CHAIN (South-East side of Spire -> Summit in 3 huge hops!)
  b.addBouncePad(26, 0, 62, 6, 6, 25, { x: 0.15, y: 1, z: 0.25 });
  b.addBox(32, 0, 78, 10, 12, 10, 'ground');
  b.addBouncePad(32, 12, 78, 6, 6, 25, { x: -0.25, y: 1, z: 0.2 });
  b.addBox(20, 0, 96, 10, 22, 10, 'ground');
  b.addBouncePad(20, 22, 96, 6, 6, 23, { x: -0.4, y: 1, z: -0.35 });

  // FAST DIRECT SUPER-BOUNCE PAD right near South-West Spire Base (slam onto it for instant Sky Spire launch!)
  b.addBouncePad(-18, 0, 56, 6.5, 6.5, 34, { x: 0.28, y: 1, z: 0.35 });

  // =========================================================================
  // 6. MID-AIR FLOATING ISLANDS & COMBO CONNECTORS (Rewarding high-altitude air control!)
  // =========================================================================
  // High Sky Bridge Island right above the North Half-Pipe mouth (y = 18m)
  b.addBox(0, 17, -4, 14, 1.5, 10, 'ground');
  b.addBouncePad(0, 18.5, -4, 5, 5, 24, { x: 0, y: 1, z: -0.55 });

  // Mid-air Surf-to-Half-Pipe Transfer Wedge (y = 13m)
  b.addSurfRamp(34, 11, -36, 18, 5, 5.2, -0.5, 'slope');

  // Mid-air Wall-Kick Sky Billboard floating over Central-West (y = 11m)
  b.addBox(-24, 10, -10, 1.6, 10, 16, 'wall', 0.45);

  world.finalize();
  const group = b.buildMeshes();

  // Spawn slightly south of center plaza, looking straight North toward the Kickers & Grand Half-Pipe!
  return {
    group,
    spawnPos: { x: 0, y: 0.05, z: 18 },
    spawnYaw: 0,
  };
}
