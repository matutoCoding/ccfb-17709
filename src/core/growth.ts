import { ComputeResult, GrowthResult, GrowthDay, Lamp, LightingPlan } from '../types';
import { lightHours } from './geometry';
import { analyzeSpectrum } from './spectrum';

/**
 * 简化生菜生长模型（经验模型）：
 *  dW/dt = RUE × DLI_plant × f_T × (1 - W/Wmax)，单位 g/株/天
 *  远红光占比 > 阈值时触发徒长：茎伸长系数随 FR/PAR 升高，同化物向茎分配、叶重略降。
 */
export function simulateGrowth(
  result: ComputeResult, plan: LightingPlan, lamps: Map<string, Lamp>, days = 28
): GrowthResult {
  const out: GrowthDay[] = [];
  const n = result.tiers[0]?.plantPpfd.length ?? 0;
  let weights = new Float32Array(n).fill(0.8); // 移栽苗初始鲜重 g
  let stem = new Float32Array(n).fill(1);

  // 远红 flag：取方案里所有灯具光谱最大 FR 占比
  let frMax = 0;
  const lampIds = new Set(Object.values(plan.tiers).map((t) => t.lampId));
  lampIds.add(plan.defaultTier.lampId);
  for (const id of lampIds) {
    const lamp = lamps.get(id);
    if (lamp) frMax = Math.max(frMax, lamp.frRatio);
  }
  const frFlag = frMax > 0.12;
  const frStress = Math.max(0, (frMax - 0.12) / 0.15); // 0..1+

  // 每植株的日均 DLI（跨层平均）
  const plantDli = new Float32Array(n);
  const hoursByTier = new Map<string, number>();
  for (const tr of result.tiers) {
    hoursByTier.set(`${tr.rackId}:${tr.tierIndex}`, 0);
  }
  for (const tier of result.tiers) {
    const h = lightHours(
      plan.tiers[`${tier.rackId}:${tier.tierIndex}`]?.schedule ?? plan.defaultTier.schedule
    );
    for (let p = 0; p < n && p < tier.plantPpfd.length; p++) {
      plantDli[p] += (tier.plantPpfd[p] * h * 3600 / 1e6) / result.tiers.length;
    }
  }
  const meanDli = plantDli.reduce((a, b) => a + b, 0) / Math.max(1, n);

  const RUE = 0.85;     // g 鲜重 / mol 光子（生菜经验值量级）
  const W_MAX = 180;    // 单株上限鲜重 g
  for (let d = 0; d < days; d++) {
    const next = new Float32Array(n);
    const nextStem = new Float32Array(n);
    for (let p = 0; p < n; p++) {
      const dli = plantDli[p];
      const lightLimit = Math.min(1, dli / 12); // DLI 12 以上光响应饱和
      const dw = RUE * dli * lightLimit * Math.max(0, 1 - weights[p] / W_MAX);
      const frPenalty = 1 - 0.25 * frStress;    // 徒长时叶球增重下降
      next[p] = weights[p] + dw * frPenalty;
      // 徒长系数每天累积
      nextStem[p] = stem[p] * (1 + 0.045 * frStress * lightLimit);
    }
    weights = next;
    stem = nextStem;
    out.push({ day: d + 1, weights: Float32Array.from(weights), stemFactor: Float32Array.from(stem) });
  }

  return { days: out, frFlag, meanDli };
}

/** 能耗与单位产量能耗 */
export function computeEnergy(
  result: ComputeResult, plan: LightingPlan, lamps: Map<string, Lamp>,
  growth: GrowthResult, rackCount: number
) {
  let installedW = 0;
  let kwhPerDay = 0;
  for (const tier of result.tiers) {
    const layout = plan.tiers[`${tier.rackId}:${tier.tierIndex}`] ?? plan.defaultTier;
    const lamp = lamps.get(layout.lampId);
    if (!lamp) continue;
    // 该层灯条数 = 该层植株网格无关，直接取布局参数
    const bars = layout.barCount;
    const tierW = lamp.powerW * bars * layout.schedule.dimming;
    installedW += tierW;
    kwhPerDay += tierW * lightHours(layout.schedule) / 1000;
  }
  const costPerDay = kwhPerDay * plan.electricityPrice;
  // 产量：末天单株均重 × 单层株数 × 总层数（result.tiers 已含全部架全部层）
  const last = growth.days[growth.days.length - 1];
  const meanW = last.weights.reduce((a, b) => a + b, 0) / Math.max(1, last.weights.length);
  const plantsPerTier = last.weights.length;
  const totalTiers = result.tiers.length;
  void rackCount;
  const yieldKg = (meanW * plantsPerTier * totalTiers) / 1000;
  const kwhPerKg = yieldKg > 0 ? (kwhPerDay * growth.days.length) / yieldKg : 0;
  return { kwhPerDay, costPerDay, kwhPerKg, yieldKg, lampCount: result.lampCount, installedW };
}

export function spectrumNote(lamps: Map<string, Lamp>, ids: Iterable<string>): string {
  for (const id of ids) {
    const lamp = lamps.get(id);
    if (!lamp) continue;
    const a = analyzeSpectrum(lamp.spectrum);
    if (a.frRatio > 0.12) return `远红占比 ${(a.frRatio * 100).toFixed(1)}%，超过 12% 阈值，预计徒长`;
  }
  return '远红占比正常，无明显徒长风险';
}
