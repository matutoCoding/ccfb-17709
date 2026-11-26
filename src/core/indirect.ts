import { Lamp } from '../types';
import { IesSampler, barPpfdAtPoint } from './ies';
import { SceneGeometry } from './geometry';

/**
 * 一次反弹辐射度（工程近似，两引擎共用，保证 CPU/GPU 结果一致）：
 * 估算每层冠层截获的直接光子功率，按加权反射率与回流系数折算为全局均布间接 PPFD。
 */
export function computeIndirectGlobal(
  scene: SceneGeometry, lamps: Map<string, Lamp>, sampleN = 12
): number {
  const { workshop } = scene;
  let totalIncident = 0;
  const samplerCache = new Map<string, IesSampler>();

  for (const tier of scene.tiers) {
    const lamp = lamps.get(tier.layout.lampId);
    if (!lamp) continue;
    let sampler = samplerCache.get(tier.layout.lampId);
    if (!sampler) { sampler = new IesSampler(lamp.ies); samplerCache.set(tier.layout.lampId, sampler); }
    const ppf = lamp.ppfUmols * tier.layout.schedule.dimming;
    let sum = 0;
    for (const bar of tier.bars) {
      for (let j = 0; j < sampleN; j++) {
        for (let i = 0; i < sampleN; i++) {
          const px = tier.originX + ((i + 0.5) / sampleN) * tier.gridW;
          const pz = tier.originZ + ((j + 0.5) / sampleN) * tier.gridD;
          sum += barPpfdAtPoint(sampler, ppf, bar, px, tier.canopyY, pz);
        }
      }
    }
    totalIncident += (sum / (sampleN * sampleN)) * tier.gridW * tier.gridD;
  }

  const avgR =
    0.5 * (workshop.wallReflectivity + workshop.filmReflectivity) * 0.7 +
    workshop.ceilingReflectivity * 0.3;
  const leakFactor = 0.85; // 架边/端部漏光后能回到冠层的份额估计
  return (totalIncident * avgR * leakFactor) / (workshop.roomW * workshop.roomD);
}
