import { CanopyParams } from '../types';
import { TierRuntime } from './geometry';
import { rng, clamp } from './constants';

export interface CanopyGeometry {
  triVerts: Float32Array; // 每三角形 9 个 float（3 顶点 × xyz）
  triCenter: Float32Array; // 每三角形质心 ×3，用于邻域剔除
  triPlant: Uint32Array;  // 每三角形所属植株索引
  lowerPts: Float32Array; // 每植株 M 个下层叶采样点 ×3
  lowerNorm: Float32Array;
  lowerPerPlant: number;
  plantCount: number;
  plantBaseY: Float32Array;
}

const LOWER_PER_PLANT = 3;

/**
 * 程序化生菜：每株 n 片叶，叶为倾斜四边形（2 三角形），
 * 外层叶长且平展、内层叶短而直立；方位角均匀分布加抖动。
 */
export function buildCanopy(tier: TierRuntime, cp: CanopyParams): CanopyGeometry {
  const rand = rng(cp.randomSeed + tier.tierIndex * 7919 + tier.rackId.length * 131);
  const n = tier.plantX.length;
  const baseY = tier.canopyY - 0.16;
  const plantBaseY = new Float32Array(n);
  const tris: number[] = [];
  const centers: number[] = [];
  const triPlant: number[] = [];
  const lowerPts = new Float32Array(n * LOWER_PER_PLANT * 3);
  const lowerNorm = new Float32Array(n * LOWER_PER_PLANT * 3);

  const addQuad = (p: number, a: number[], b: number[], c: number[], d: number[]) => {
    tris.push(...a, ...b, ...c, ...a, ...c, ...d);
    triPlant.push(p, p);
    // 两个三角形的质心
    centers.push(
      (a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3,
      (a[0] + c[0] + d[0]) / 3, (a[1] + c[1] + d[1]) / 3, (a[2] + c[2] + d[2]) / 3
    );
  };

  for (let p = 0; p < n; p++) {
    const cx = tier.plantX[p], cz = tier.plantZ[p];
    const rot = rand() * Math.PI * 2;
    const hScale = 0.85 + rand() * 0.3;
    plantBaseY[p] = baseY + rand() * 0.02;

    for (let leaf = 0; leaf < cp.leafCount; leaf++) {
      const f = leaf / Math.max(1, cp.leafCount - 1); // 0=外层 1=内层
      const az = rot + (leaf / cp.leafCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
      const tilt = (0.15 + f * 0.9) + (rand() - 0.5) * 0.12; // 与水平面倾角
      const len = cp.leafLength * (1 - 0.45 * f) * hScale;
      const width = len * (0.46 - 0.12 * f);
      const nodeH = 0.01 + f * 0.12;
      const node = [cx, plantBaseY[p] + nodeH, cz];
      const dir = [Math.cos(az), Math.sin(tilt), Math.sin(az)];
      const side = [-Math.sin(az), 0, Math.cos(az)];
      const tip = [node[0] + dir[0] * len, node[1] + dir[1] * len, node[2] + dir[2] * len];
      const mid = [node[0] + dir[0] * len * 0.5, node[1] + dir[1] * len * 0.5 + 0.015, node[2] + dir[2] * len * 0.5];
      const l = [mid[0] + side[0] * width * 0.5, mid[1], mid[2] + side[2] * width * 0.5];
      const r2 = [mid[0] - side[0] * width * 0.5, mid[1], mid[2] - side[2] * width * 0.5];
      addQuad(p, node, l, tip, r2);

      // 外层 3 片叶作为"下层叶"采样点
      if (leaf < LOWER_PER_PLANT) {
        const k = leaf;
        lowerPts.set(mid, (p * LOWER_PER_PLANT + k) * 3);
        // 法线 = dir × side
        const nx = dir[1] * side[2] - dir[2] * side[1];
        const ny = dir[2] * side[0] - dir[0] * side[2];
        const nz = dir[0] * side[1] - dir[1] * side[0];
        const nl = Math.hypot(nx, ny, nz) || 1;
        lowerNorm.set([nx / nl, Math.abs(ny) / nl, nz / nl], (p * LOWER_PER_PLANT + k) * 3);
      }
    }
  }

  return {
    triVerts: Float32Array.from(tris),
    triCenter: Float32Array.from(centers),
    triPlant: Uint32Array.from(triPlant),
    lowerPts, lowerNorm,
    lowerPerPlant: LOWER_PER_PLANT,
    plantCount: n,
    plantBaseY
  };
}

/** Möller–Trumbore 射线-三角形求交，命中且 t < maxT 返回 t，否则 Infinity */
export function rayTri(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  v: Float32Array, tri: number, maxT: number
): number {
  const b = tri * 9;
  const ax = v[b], ay = v[b + 1], az = v[b + 2];
  const bx = v[b + 3], by = v[b + 4], bz = v[b + 5];
  const cx = v[b + 6], cy = v[b + 7], cz = v[b + 8];
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < 1e-9) return Infinity;
  const inv = 1 / det;
  const sx = ox - ax, sy = oy - ay, sz = oz - az;
  const u = inv * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return Infinity;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const w = inv * (qx * e2x + qy * e2y + qz * e2z);
  if (w < 0 || u + w > 1) return Infinity;
  const t = inv * (qx * e1x + qy * e1y + qz * e1z);
  return t > 1e-4 && t < maxT ? t : Infinity;
}

/**
 * 确定性余弦加权半球方向表（分层采样），CPU/GPU 共用同一公式。
 * golden-angle 方位角 + 分层极角，避免随机数实现差异。
 */
export function hemisphereDirs(rays: number): Float32Array {
  const out = new Float32Array(rays * 3);
  const golden = 2.39996323;
  for (let i = 0; i < rays; i++)
    {
    const cosTheta = Math.sqrt((i + 0.5) / rays); // 余弦加权
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    const phi = i * golden;
    out[i * 3] = sinTheta * Math.cos(phi);
    out[i * 3 + 1] = cosTheta;
    out[i * 3 + 2] = sinTheta * Math.sin(phi);
  }
  return out;
}

/** 植株级哈希旋转角（确定性） */
export function plantRotation(plantIdx: number, seed: number): number {
  let h = (seed * 374761393 + plantIdx * 668265263) >>> 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296 * Math.PI * 2;
}

export { clamp };
