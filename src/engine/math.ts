export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function copyVec3(out: Vec3, a: Vec3): Vec3 {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}

export function setVec3(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function lengthSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function length(a: Vec3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

export function horizLength(a: Vec3): number {
  return Math.sqrt(a.x * a.x + a.z * a.z);
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function damp(a: number, b: number, lambda: number, dt: number): number {
  return lerp(a, b, 1 - Math.exp(-lambda * dt));
}

export function normalize(out: Vec3, a: Vec3): Vec3 {
  const len = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
  if (len > 1e-8) {
    const inv = 1 / len;
    out.x = a.x * inv;
    out.y = a.y * inv;
    out.z = a.z * inv;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
  }
  return out;
}

export function cross(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ax = a.x, ay = a.y, az = a.z;
  const bx = b.x, by = b.y, bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

/**
 * Closest point on triangle (a, b, c) to point p (Real-Time Collision Detection, Ericson).
 * Zero allocations — writes into `out`.
 */
export function closestPointOnTriangle(
  p: Vec3,
  a: Vec3,
  b: Vec3,
  c: Vec3,
  out: Vec3
): Vec3 {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
  const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    return setVec3(out, a.x, a.y, a.z);
  }

  const bpx = p.x - b.x, bpy = p.y - b.y, bpz = p.z - b.z;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    return setVec3(out, b.x, b.y, b.z);
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return setVec3(out, a.x + abx * v, a.y + aby * v, a.z + abz * v);
  }

  const cpx = p.x - c.x, cpy = p.y - c.y, cpz = p.z - c.z;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    return setVec3(out, c.x, c.y, c.z);
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return setVec3(out, a.x + acx * w, a.y + acy * w, a.z + acz * w);
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return setVec3(
      out,
      b.x + (c.x - b.x) * w,
      b.y + (c.y - b.y) * w,
      b.z + (c.z - b.z) * w
    );
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  return setVec3(
    out,
    a.x + abx * v + acx * w,
    a.y + aby * v + acy * w,
    a.z + abz * v + acz * w
  );
}

/**
 * Closest point on segment (p0, p1) to point p.
 */
export function closestPointOnSegment(p: Vec3, p0: Vec3, p1: Vec3, out: Vec3): Vec3 {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-10) {
    return setVec3(out, p0.x, p0.y, p0.z);
  }
  const t = clamp(((p.x - p0.x) * dx + (p.y - p0.y) * dy + (p.z - p0.z) * dz) / lenSq, 0, 1);
  return setVec3(out, p0.x + dx * t, p0.y + dy * t, p0.z + dz * t);
}

/**
 * Closest points between two line segments (p1, q1) and (p2, q2).
 * Returns squared distance and writes closest points into c1, c2.
 */
export function closestPointsSegmentSegment(
  p1: Vec3,
  q1: Vec3,
  p2: Vec3,
  q2: Vec3,
  c1: Vec3,
  c2: Vec3
): number {
  const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
  const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= 1e-10 && e <= 1e-10) {
    setVec3(c1, p1.x, p1.y, p1.z);
    setVec3(c2, p2.x, p2.y, p2.z);
    return rx * rx + ry * ry + rz * rz;
  }
  if (a <= 1e-10) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-10) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      if (denom > 1e-10) {
        s = clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  c1.x = p1.x + d1x * s;
  c1.y = p1.y + d1y * s;
  c1.z = p1.z + d1z * s;

  c2.x = p2.x + d2x * t;
  c2.y = p2.y + d2y * t;
  c2.z = p2.z + d2z * t;

  const dx = c1.x - c2.x;
  const dy = c1.y - c2.y;
  const dz = c1.z - c2.z;
  return dx * dx + dy * dy + dz * dz;
}

// Reusable scratch buffers for exact segment-vs-triangle query
const _tmpTri = vec3();
const _tmpSeg = vec3();
const _tmpPlanePt = vec3();
const _e1 = vec3();
const _e2 = vec3();

/**
 * Exact closest points between line segment (segA, segB) and triangle (v0, v1, v2) with unit normal `normal`.
 * Returns squared distance; writes closest point on segment into `outSeg` and on triangle into `outTri`.
 */
export function closestSegmentTriangle(
  segA: Vec3,
  segB: Vec3,
  v0: Vec3,
  v1: Vec3,
  v2: Vec3,
  normal: Vec3,
  outSeg: Vec3,
  outTri: Vec3
): number {
  let bestDistSq = Infinity;

  // 1. Endpoint segA against triangle
  closestPointOnTriangle(segA, v0, v1, v2, _tmpTri);
  let dx = segA.x - _tmpTri.x;
  let dy = segA.y - _tmpTri.y;
  let dz = segA.z - _tmpTri.z;
  let dSq = dx * dx + dy * dy + dz * dz;
  if (dSq < bestDistSq) {
    bestDistSq = dSq;
    copyVec3(outSeg, segA);
    copyVec3(outTri, _tmpTri);
  }

  // 2. Endpoint segB against triangle
  closestPointOnTriangle(segB, v0, v1, v2, _tmpTri);
  dx = segB.x - _tmpTri.x;
  dy = segB.y - _tmpTri.y;
  dz = segB.z - _tmpTri.z;
  dSq = dx * dx + dy * dy + dz * dz;
  if (dSq < bestDistSq) {
    bestDistSq = dSq;
    copyVec3(outSeg, segB);
    copyVec3(outTri, _tmpTri);
  }

  // 3. Segment intersection with triangle plane
  const dA = (segA.x - v0.x) * normal.x + (segA.y - v0.y) * normal.y + (segA.z - v0.z) * normal.z;
  const dB = (segB.x - v0.x) * normal.x + (segB.y - v0.y) * normal.y + (segB.z - v0.z) * normal.z;
  const denom = dA - dB;
  if (Math.abs(denom) > 1e-8) {
    const t = dA / denom;
    if (t >= 0 && t <= 1) {
      _tmpPlanePt.x = segA.x + (segB.x - segA.x) * t;
      _tmpPlanePt.y = segA.y + (segB.y - segA.y) * t;
      _tmpPlanePt.z = segA.z + (segB.z - segA.z) * t;
      closestPointOnTriangle(_tmpPlanePt, v0, v1, v2, _tmpTri);
      closestPointOnSegment(_tmpTri, segA, segB, _tmpSeg);
      dx = _tmpSeg.x - _tmpTri.x;
      dy = _tmpSeg.y - _tmpTri.y;
      dz = _tmpSeg.z - _tmpTri.z;
      dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        copyVec3(outSeg, _tmpSeg);
        copyVec3(outTri, _tmpTri);
      }
      if (bestDistSq < 1e-12) return 0;
    }
  }

  // 4. Segment against each of the 3 triangle edges
  dSq = closestPointsSegmentSegment(segA, segB, v0, v1, _e1, _e2);
  if (dSq < bestDistSq) {
    bestDistSq = dSq;
    copyVec3(outSeg, _e1);
    copyVec3(outTri, _e2);
  }

  dSq = closestPointsSegmentSegment(segA, segB, v1, v2, _e1, _e2);
  if (dSq < bestDistSq) {
    bestDistSq = dSq;
    copyVec3(outSeg, _e1);
    copyVec3(outTri, _e2);
  }

  dSq = closestPointsSegmentSegment(segA, segB, v2, v0, _e1, _e2);
  if (dSq < bestDistSq) {
    bestDistSq = dSq;
    copyVec3(outSeg, _e1);
    copyVec3(outTri, _e2);
  }

  return bestDistSq;
}

/**
 * Ray-vs-triangle Möller–Trumbore intersection. Returns distance `t >= 0` or `-1` on miss.
 */
export function rayTriangleIntersect(
  origin: Vec3,
  dir: Vec3,
  v0: Vec3,
  v1: Vec3,
  v2: Vec3,
  maxDist: number
): number {
  const e1x = v1.x - v0.x, e1y = v1.y - v0.y, e1z = v1.z - v0.z;
  const e2x = v2.x - v0.x, e2y = v2.y - v0.y, e2z = v2.z - v0.z;

  const hx = dir.y * e2z - dir.z * e2y;
  const hy = dir.z * e2x - dir.x * e2z;
  const hz = dir.x * e2y - dir.y * e2x;

  const a = e1x * hx + e1y * hy + e1z * hz;
  if (a > -1e-7 && a < 1e-7) return -1;

  const f = 1 / a;
  const sx = origin.x - v0.x, sy = origin.y - v0.y, sz = origin.z - v0.z;
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return -1;

  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = f * (dir.x * qx + dir.y * qy + dir.z * qz);
  if (v < 0 || u + v > 1) return -1;

  const t = f * (e2x * qx + e2y * qy + e2z * qz);
  if (t > 1e-5 && t <= maxDist) return t;
  return -1;
}

/**
 * Quake/Source ClipVelocity: removes velocity moving into a surface normal without killing parallel speed.
 */
export function clipVelocity(vel: Vec3, normal: Vec3, overbounce = 1.001): void {
  const backoff = dot(vel, normal);
  if (backoff >= 0) return;
  const change = backoff * overbounce;
  vel.x -= normal.x * change;
  vel.y -= normal.y * change;
  vel.z -= normal.z * change;
}
