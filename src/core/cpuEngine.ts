import { Lamp, TierResult, ComputeResult } from '../types';
import { IesSampler, barPpfdAtPoint } from './ies';
import { SceneGeometry, TierRuntime, lightHours } from './geometry';
import { buildCanopy, rayTri, hemisphereDirs, CanopyGeometry } from './plants';
import { clamp } from './constants';
import { computeIndirectGlobal } from './indirect';

const MC_RAYS = 32;
const GRID_W = 48;
const GRID_D = 48;

export interface EngineOptions {
  gridW?: number;
  gridD?: number;
  mcRays?: number;
  onProgress?: (msg: string, pct: number) => void;
}

interface SamplerCache { samplers: Map<string, IesSampler> }

function getSampler(cache: SamplerCache, lamps: Map<string, Lamp>, id: string) {
  let s = cache.samplers.get(id);
  if (!s) {
    const lamp = lamps.get(id);
    if (!lamp) throw new Error('灯具不存在: ' + id);
    s = new IesSampler(lamp.ies);
    cache.samplers.set(id, s);
  }
  return s;
}

/** 单灯（灯条）在水平网格上的直接 PPFD */
function directGrid(
  tier: TierRuntime, lamp: Lamp, sampler: IesSampler,
  gw: number, gd: number, dimming: number
): Float32Array {
  const out = new Float32Array(gw * gd);
  const ppf = lamp.ppfUmols * dimming;
  for (const bar of tier.bars) {
    for (let j = 0; j < gd; j++) {
      const pz = tier.originZ + ((j + 0.5) / gd) * tier.gridD;
      for (let i = 0; i < gw; i++) {
        const px = tier.originX + ((i + 0.5) / gw) * tier.gridW;
        out[j * gw + i] += barPpfdAtPoint(sampler, ppf, bar, px, tier.canopyY, pz);
      }
    }
  }
  return out;
}

/** 蒙特卡洛：冠层内下层叶遮挡，输出每植株顶部/下部 PPFD */
function monteCarlo(
  tier: TierRuntime, canopy: CanopyGeometry, directAt: (x: number, z: number) => number,
  rays: number
) {
  const dirs = hemisphereDirs(rays);
  const n = canopy.plantCount;
  const top = new Float32Array(n);
  const lower = new Float32Array(n);
  const triCount = canopy.triPlant.length;
  const CULL_R2 = 0.5 * 0.5;
  for (let p = 0; p < n; p++) {
    top[p] = directAt(tier.plantX[p], tier.plantZ[p]);
  }

  // 每株三角形计数与前缀偏移（构建时三角形按株顺序写入）
  const triCountOfPlant = new Int32Array(n);
  for (let t = 0; t < triCount; t++) triCountOfPlant[canopy.triPlant[t]]++;
  const triStartOfPlant = new Int32Array(n);
  for (let p = 1; p < n; p++) triStartOfPlant[p] = triStartOfPlant[p - 1] + triCountOfPlant[p - 1];

  // 空间网格（纯定长数组，避免 Map/Set 开销）
  const CELL = 0.25;
  const gxN = Math.max(1, Math.ceil(tier.gridW / CELL));
  const gzN = Math.max(1, Math.ceil(tier.gridD / CELL));
  const nCells = gxN * gzN;
  const cellCount = new Int32Array(nCells);
  const cellOfPlant = new Int32Array(n);
  for (let p = 0; p < n; p++) {
    const cx = Math.min(gxN - 1, Math.max(0, Math.floor((tier.plantX[p] - tier.originX) / CELL)));
    const cz = Math.min(gzN - 1, Math.max(0, Math.floor((tier.plantZ[p] - tier.originZ) / CELL)));
    cellOfPlant[p] = cz * gxN + cx;
    cellCount[cellOfPlant[p]]++;
  }
  const cellStart = new Int32Array(nCells);
  for (let c = 1; c < nCells; c++) cellStart[c] = cellStart[c - 1] + cellCount[c - 1];
  const cellPlants = new Int32Array(n);
  const cellCursor = Int32Array.from(cellStart);
  for (let p = 0; p < n; p++) cellPlants[cellCursor[cellOfPlant[p]]++] = p;

  const candidateBuf = new Int32Array(triCount);
  for (let p = 0; p < n; p++) {
    let unblocked = 0;
    let eAtPoint = 0;
    for (let m = 0; m < canopy.lowerPerPlant; m++) {
      const idx = p * canopy.lowerPerPlant + m;
      const ox = canopy.lowerPts[idx * 3];
      const oy = canopy.lowerPts[idx * 3 + 1];
      const oz = canopy.lowerPts[idx * 3 + 2];
      eAtPoint += directAt(ox, oz);

      // 邻域 5×5 单元格 → 邻域植株 → 三角形质心精筛
      let candN = 0;
      const ccx = Math.floor((ox - tier.originX) / CELL);
      const ccz = Math.floor((oz - tier.originZ) / CELL);
      for (let ddz = -2; ddz <= 2; ddz++) {
        const cz2 = ccz + ddz;
        if (cz2 < 0 || cz2 >= gzN) continue;
        for (let ddx = -2; ddx <= 2; ddx++) {
          const cx2 = ccx + ddx;
          if (cx2 < 0 || cx2 >= gxN) continue;
          const c = cz2 * gxN + cx2;
          for (let q = cellStart[c], e = q + cellCount[c]; q < e; q++) {
            const np = cellPlants[q];
            for (let t = triStartOfPlant[np], te = t + triCountOfPlant[np]; t < te; t++) {
              const tcx = canopy.triCenter[t * 3], tcy = canopy.triCenter[t * 3 + 1], tcz = canopy.triCenter[t * 3 + 2];
              const ddx2 = tcx - ox, ddy2 = tcy - oy, ddz2 = tcz - oz;
              if (ddx2 * ddx2 + ddy2 * ddy2 + ddz2 * ddz2 <= CULL_R2) candidateBuf[candN++] = t;
            }
          }
        }
      }

      for (let r = 0; r < rays; r++) {
        const dx = dirs[r * 3], dy = dirs[r * 3 + 1], dz = dirs[r * 3 + 2];
        let blocked = false;
        for (let q = 0; q < candN; q++) {
          const t = candidateBuf[q];
          // 方向粗筛：三角形必须在射线方向半球内
          const ddx2 = canopy.triCenter[t * 3] - ox;
          const ddy2 = canopy.triCenter[t * 3 + 1] - oy;
          const ddz2 = canopy.triCenter[t * 3 + 2] - oz;
          if (ddx2 * dx + ddy2 * dy + ddz2 * dz <= 0.02) continue;
          if (rayTri(ox, oy, oz, dx, dy, dz, canopy.triVerts, t, 1.2) < Infinity) {
            blocked = true;
            break;
          }
        }
        if (!blocked) unblocked++;
      }
    }
    const total = canopy.lowerPerPlant * rays;
    // 余弦加权采样：未遮挡射线占比 = 水平点半球光子可见率，E_遮挡 = E_direct × 占比
    const eMean = eAtPoint / canopy.lowerPerPlant;
    lower[p] = clamp(eMean * (unblocked / total), 0, top[p]);
  }
  return { top, lower };
}

export async function runCpuEngine(
  scene: SceneGeometry, lamps: Map<string, Lamp>, opts: EngineOptions = {}
): Promise<ComputeResult> {
  const t0 = performance.now();
  const gw = opts.gridW ?? GRID_W, gd = opts.gridD ?? GRID_D;
  const mcRays = opts.mcRays ?? MC_RAYS;
  const cache: SamplerCache = { samplers: new Map() };
  const results: TierResult[] = [];
  const { plan } = scene;

  // 阶段 1：直接光
  const directMaps: Float32Array[] = [];
  for (const tier of scene.tiers) {
    const lamp = lamps.get(tier.layout.lampId)!;
    const sampler = getSampler(cache, lamps, tier.layout.lampId);
    const d = directGrid(tier, lamp, sampler, gw, gd, tier.layout.schedule.dimming);
    directMaps.push(d);
    opts.onProgress?.('直接光计算', results.length / scene.tiers.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  const tDirect = performance.now();

  // 阶段 2：一次反弹辐射度（与 GPU 引擎共用同一实现）
  const globalIndirect = computeIndirectGlobal(scene, lamps);
  const tRadio = performance.now();

  // 阶段 3：组装 + 蒙特卡洛
  for (let k = 0; k < scene.tiers.length; k++) {
    const tier = scene.tiers[k];
    const direct = directMaps[k];
    const indirect = new Float32Array(gw * gd).fill(globalIndirect);
    const total = new Float32Array(gw * gd);
    let mean = 0, min = Infinity, max = 0;
    for (let i = 0; i < total.length; i++) {
      total[i] = direct[i] + indirect[i];
      mean += total[i]; min = Math.min(min, total[i]); max = Math.max(max, total[i]);
    }
    mean /= total.length;

    const canopy = buildCanopy(tier, plan.canopy);
    const directAt = (x: number, z: number) => {
      const gx = clamp((x - tier.originX) / tier.gridW, 0, 1) * (gw - 1);
      const gz = clamp((z - tier.originZ) / tier.gridD, 0, 1) * (gd - 1);
      const i0 = Math.floor(gx), j0 = Math.floor(gz);
      const fx = gx - i0, fz = gz - j0;
      const i1 = Math.min(gw - 1, i0 + 1), j1 = Math.min(gd - 1, j0 + 1);
      const a = direct[j0 * gw + i0] * (1 - fx) + direct[j0 * gw + i1] * fx;
      const b = direct[j1 * gw + i0] * (1 - fx) + direct[j1 * gw + i1] * fx;
      return a * (1 - fz) + b * fz;
    };
    const { top, lower } = monteCarlo(tier, canopy, directAt, mcRays);
    const plantPpfd = new Float32Array(canopy.plantCount);
    for (let p = 0; p < canopy.plantCount; p++) {
      plantPpfd[p] = top[p] * 0.6 + lower[p] * 0.4 + globalIndirect;
    }

    const hours = lightHours(tier.layout.schedule); // PPFD 已含调光，DLI 不再乘 dimming
    const dli = mean * hours * 3600 / 1e6; // mol/m²/d
    results.push({
      rackId: tier.rackId, tierIndex: tier.tierIndex,
      canopyY: tier.canopyY,
      gridW: gw, gridD: gd,
      gridDx: tier.gridW / gw, gridDz: tier.gridD / gd,
      originX: tier.originX, originZ: tier.originZ,
      direct, indirect, total,
      plantX: tier.plantX, plantZ: tier.plantZ,
      plantPpfd, plantTop: top, plantLower: lower,
      mean, min, max, uniformity: min / mean, dli
    });
    opts.onProgress?.('蒙特卡洛遮挡', k / scene.tiers.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  const tEnd = performance.now();

  return {
    planId: plan.id, tiers: results, engine: 'cpu',
    directMs: tDirect - t0,
    radiosityMs: tRadio - tDirect,
    mcMs: tEnd - tRadio,
    totalMs: tEnd - t0,
    lampCount: scene.totalLamps
  };
}
