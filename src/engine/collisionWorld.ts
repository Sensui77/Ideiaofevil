import {
  Vec3,
  vec3,
  copyVec3,
  setVec3,
  dot,
  closestSegmentTriangle,
  rayTriangleIntersect,
} from './math';

export type SurfaceType = 'ground' | 'slope' | 'ramp' | 'wall' | 'bounce';

export interface ColliderTriangle {
  id: number;
  v0: Vec3;
  v1: Vec3;
  v2: Vec3;
  normal: Vec3;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  surface: SurfaceType;
  bouncePower: number;
  bounceDir: Vec3 | null;
}

export interface CapsuleContact {
  normal: Vec3;
  point: Vec3;
  depth: number;
  surface: SurfaceType;
  bouncePower: number;
  bounceDir: Vec3 | null;
  triNormal: Vec3;
}

export interface RayHit {
  hit: boolean;
  dist: number;
  point: Vec3;
  normal: Vec3;
  surface: SurfaceType;
}

const CELL_SIZE = 6.0;
const INV_CELL = 1 / CELL_SIZE;

function hashCell(cx: number, cy: number, cz: number): number {
  // Spatial hash supporting negative coordinates within +/-500 cells cleanly
  return ((cx + 512) * 1048576) + ((cy + 512) * 1024) + (cz + 512);
}

export class CollisionWorld {
  public readonly triangles: ColliderTriangle[] = [];
  private readonly cells = new Map<number, ColliderTriangle[]>();
  private stampCounter = 0;
  private visitedStamps: Int32Array = new Int32Array(0);

  // Reusable scratch vectors for zero-GC runtime queries
  private readonly _segA = vec3();
  private readonly _segB = vec3();
  private readonly _cSeg = vec3();
  private readonly _cTri = vec3();

  public addTriangle(
    v0: Vec3,
    v1: Vec3,
    v2: Vec3,
    surface: SurfaceType = 'ground',
    bouncePower = 0,
    bounceDir: Vec3 | null = null
  ): void {
    const e1x = v1.x - v0.x, e1y = v1.y - v0.y, e1z = v1.z - v0.z;
    const e2x = v2.x - v0.x, e2y = v2.y - v0.y, e2z = v2.z - v0.z;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (nLen < 1e-6) return; // Skip degenerate triangle
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    const minX = Math.min(v0.x, v1.x, v2.x);
    const minY = Math.min(v0.y, v1.y, v2.y);
    const minZ = Math.min(v0.z, v1.z, v2.z);
    const maxX = Math.max(v0.x, v1.x, v2.x);
    const maxY = Math.max(v0.y, v1.y, v2.y);
    const maxZ = Math.max(v0.z, v1.z, v2.z);

    const tri: ColliderTriangle = {
      id: this.triangles.length,
      v0: { x: v0.x, y: v0.y, z: v0.z },
      v1: { x: v1.x, y: v1.y, z: v1.z },
      v2: { x: v2.x, y: v2.y, z: v2.z },
      normal: { x: nx, y: ny, z: nz },
      minX, minY, minZ,
      maxX, maxY, maxZ,
      surface,
      bouncePower,
      bounceDir: bounceDir ? { ...bounceDir } : null,
    };

    this.triangles.push(tri);

    const cx0 = Math.floor(minX * INV_CELL);
    const cy0 = Math.floor(minY * INV_CELL);
    const cz0 = Math.floor(minZ * INV_CELL);
    const cx1 = Math.floor(maxX * INV_CELL);
    const cy1 = Math.floor(maxY * INV_CELL);
    const cz1 = Math.floor(maxZ * INV_CELL);

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const key = hashCell(cx, cy, cz);
          let bucket = this.cells.get(key);
          if (!bucket) {
            bucket = [];
            this.cells.set(key, bucket);
          }
          bucket.push(tri);
        }
      }
    }
  }

  public finalize(): void {
    this.visitedStamps = new Int32Array(this.triangles.length);
  }

  private nextStamp(): number {
    this.stampCounter++;
    if (this.stampCounter >= 2147483640) {
      this.visitedStamps.fill(0);
      this.stampCounter = 1;
    }
    return this.stampCounter;
  }

  /**
   * Finds the deepest single capsule penetration at `pos` (foot position),
   * or fills `outContacts` with all overlapping contacts.
   * Returns number of contacts written.
   */
  public gatherCapsuleContacts(
    pos: Vec3,
    radius: number,
    height: number,
    outContacts: CapsuleContact[],
    maxContacts: number
  ): number {
    const segA = setVec3(this._segA, pos.x, pos.y + radius, pos.z);
    const segB = setVec3(this._segB, pos.x, pos.y + Math.max(radius, height - radius), pos.z);

    const minX = pos.x - radius - 0.02;
    const maxX = pos.x + radius + 0.02;
    const minY = pos.y - 0.02;
    const maxY = pos.y + height + 0.02;
    const minZ = pos.z - radius - 0.02;
    const maxZ = pos.z + radius + 0.02;

    const cx0 = Math.floor(minX * INV_CELL);
    const cy0 = Math.floor(minY * INV_CELL);
    const cz0 = Math.floor(minZ * INV_CELL);
    const cx1 = Math.floor(maxX * INV_CELL);
    const cy1 = Math.floor(maxY * INV_CELL);
    const cz1 = Math.floor(maxZ * INV_CELL);

    const rSq = radius * radius;
    const stamp = this.nextStamp();
    let count = 0;

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const bucket = this.cells.get(hashCell(cx, cy, cz));
          if (!bucket) continue;

          for (let i = 0; i < bucket.length; i++) {
            const tri = bucket[i];
            if (this.visitedStamps[tri.id] === stamp) continue;
            this.visitedStamps[tri.id] = stamp;

            // Fast AABB rejection
            if (
              tri.maxX < minX || tri.minX > maxX ||
              tri.maxY < minY || tri.minY > maxY ||
              tri.maxZ < minZ || tri.minZ > maxZ
            ) {
              continue;
            }

            const distSq = closestSegmentTriangle(
              segA,
              segB,
              tri.v0,
              tri.v1,
              tri.v2,
              tri.normal,
              this._cSeg,
              this._cTri
            );

            if (distSq >= rSq) continue;

            // Signed distance from capsule segment point to triangle plane
            const planeDist =
              (this._cSeg.x - tri.v0.x) * tri.normal.x +
              (this._cSeg.y - tri.v0.y) * tri.normal.y +
              (this._cSeg.z - tri.v0.z) * tri.normal.z;

            // Ignore triangles where capsule is deeply behind the backface
            if (planeDist < -radius * 0.85) continue;

            let nx = tri.normal.x;
            let ny = tri.normal.y;
            let nz = tri.normal.z;
            let depth = 0;

            if (distSq > 1e-10) {
              const dist = Math.sqrt(distSq);
              const invD = 1 / dist;
              const dx = (this._cSeg.x - this._cTri.x) * invD;
              const dy = (this._cSeg.y - this._cTri.y) * invD;
              const dz = (this._cSeg.z - this._cTri.z) * invD;
              const facing = dx * tri.normal.x + dy * tri.normal.y + dz * tri.normal.z;

              if (facing < -0.001) {
                // Segment slightly penetrated past triangle plane; push back along outward face normal
                depth = radius - planeDist;
                nx = tri.normal.x;
                ny = tri.normal.y;
                nz = tri.normal.z;
              } else {
                depth = radius - dist;
                nx = dx;
                ny = dy;
                nz = dz;
              }
            } else {
              depth = radius - Math.min(0, planeDist);
              nx = tri.normal.x;
              ny = tri.normal.y;
              nz = tri.normal.z;
            }

            if (depth <= 1e-6) continue;

            if (count < maxContacts) {
              const c = outContacts[count++];
              setVec3(c.normal, nx, ny, nz);
              copyVec3(c.point, this._cTri);
              c.depth = depth;
              c.surface = tri.surface;
              c.bouncePower = tri.bouncePower;
              c.bounceDir = tri.bounceDir;
              copyVec3(c.triNormal, tri.normal);
            }
          }
        }
      }
    }

    return count;
  }

  /**
   * Checks whether an upright capsule at `pos` with (radius, height) has any significant overlap.
   */
  public overlapsCapsule(pos: Vec3, radius: number, height: number, margin = 0.015): boolean {
    const segA = setVec3(this._segA, pos.x, pos.y + radius, pos.z);
    const segB = setVec3(this._segB, pos.x, pos.y + Math.max(radius, height - radius), pos.z);
    const effR = Math.max(0.05, radius - margin);
    const rSq = effR * effR;

    const minX = pos.x - radius;
    const maxX = pos.x + radius;
    const minY = pos.y;
    const maxY = pos.y + height;
    const minZ = pos.z - radius;
    const maxZ = pos.z + radius;

    const cx0 = Math.floor(minX * INV_CELL);
    const cy0 = Math.floor(minY * INV_CELL);
    const cz0 = Math.floor(minZ * INV_CELL);
    const cx1 = Math.floor(maxX * INV_CELL);
    const cy1 = Math.floor(maxY * INV_CELL);
    const cz1 = Math.floor(maxZ * INV_CELL);

    const stamp = this.nextStamp();

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          const bucket = this.cells.get(hashCell(cx, cy, cz));
          if (!bucket) continue;

          for (let i = 0; i < bucket.length; i++) {
            const tri = bucket[i];
            if (this.visitedStamps[tri.id] === stamp) continue;
            this.visitedStamps[tri.id] = stamp;

            if (
              tri.maxX < minX || tri.minX > maxX ||
              tri.maxY < minY || tri.minY > maxY ||
              tri.maxZ < minZ || tri.minZ > maxZ
            ) {
              continue;
            }

            const distSq = closestSegmentTriangle(
              segA, segB, tri.v0, tri.v1, tri.v2, tri.normal, this._cSeg, this._cTri
            );
            if (distSq < rSq) {
              const planeDist =
                (this._cSeg.x - tri.v0.x) * tri.normal.x +
                (this._cSeg.y - tri.v0.y) * tri.normal.y +
                (this._cSeg.z - tri.v0.z) * tri.normal.z;
              if (planeDist > -radius * 0.8) {
                return true;
              }
            }
          }
        }
      }
    }
    return false;
  }

  /**
   * 3D DDA spatial-grid raycast against all collider triangles.
   */
  public raycast(origin: Vec3, dir: Vec3, maxDist: number, outHit: RayHit): boolean {
    outHit.hit = false;
    outHit.dist = maxDist;

    let cx = Math.floor(origin.x * INV_CELL);
    let cy = Math.floor(origin.y * INV_CELL);
    let cz = Math.floor(origin.z * INV_CELL);

    const stepX = dir.x > 0 ? 1 : dir.x < 0 ? -1 : 0;
    const stepY = dir.y > 0 ? 1 : dir.y < 0 ? -1 : 0;
    const stepZ = dir.z > 0 ? 1 : dir.z < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(CELL_SIZE / dir.x) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(CELL_SIZE / dir.y) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(CELL_SIZE / dir.z) : Infinity;

    let tMaxX =
      stepX > 0
        ? ((cx + 1) * CELL_SIZE - origin.x) / dir.x
        : stepX < 0
          ? (cx * CELL_SIZE - origin.x) / dir.x
          : Infinity;
    let tMaxY =
      stepY > 0
        ? ((cy + 1) * CELL_SIZE - origin.y) / dir.y
        : stepY < 0
          ? (cy * CELL_SIZE - origin.y) / dir.y
          : Infinity;
    let tMaxZ =
      stepZ > 0
        ? ((cz + 1) * CELL_SIZE - origin.z) / dir.z
        : stepZ < 0
          ? (cz * CELL_SIZE - origin.z) / dir.z
          : Infinity;

    const stamp = this.nextStamp();
    let bestT = maxDist;
    let hitTri: ColliderTriangle | null = null;
    let currentT = 0;

    // Limit steps to prevent runaway loops on extreme rays
    for (let iter = 0; iter < 128; iter++) {
      const bucket = this.cells.get(hashCell(cx, cy, cz));
      if (bucket) {
        for (let i = 0; i < bucket.length; i++) {
          const tri = bucket[i];
          if (this.visitedStamps[tri.id] === stamp) continue;
          this.visitedStamps[tri.id] = stamp;

          // Ignore back-facing triangles for camera/ground probes
          if (dot(dir, tri.normal) > 0.05) continue;

          const t = rayTriangleIntersect(origin, dir, tri.v0, tri.v1, tri.v2, bestT);
          if (t >= 0 && t < bestT) {
            bestT = t;
            hitTri = tri;
          }
        }
      }

      if (hitTri && bestT <= Math.min(tMaxX, tMaxY, tMaxZ) + 0.001) {
        break;
      }

      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          currentT = tMaxX;
          cx += stepX;
          tMaxX += tDeltaX;
        } else {
          currentT = tMaxZ;
          cz += stepZ;
          tMaxZ += tDeltaZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          currentT = tMaxY;
          cy += stepY;
          tMaxY += tDeltaY;
        } else {
          currentT = tMaxZ;
          cz += stepZ;
          tMaxZ += tDeltaZ;
        }
      }

      if (currentT > bestT) break;
    }

    if (hitTri) {
      outHit.hit = true;
      outHit.dist = bestT;
      setVec3(
        outHit.point,
        origin.x + dir.x * bestT,
        origin.y + dir.y * bestT,
        origin.z + dir.z * bestT
      );
      copyVec3(outHit.normal, hitTri.normal);
      outHit.surface = hitTri.surface;
      return true;
    }

    return false;
  }
}
