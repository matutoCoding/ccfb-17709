import { ComputeResult, Lamp, LightingPlan, Workshop } from '../types';
import { buildScene, SceneGeometry } from './geometry';
import { runCpuEngine } from './cpuEngine';
import { runGpuEngine, isWebGpuAvailable } from './gpuEngine';

export interface RunOptions {
  engine: 'auto' | 'webgpu' | 'cpu';
  onProgress?: (msg: string, pct: number) => void;
  gridW?: number;
  gridD?: number;
  mcRays?: number;
}

const resultCache = new Map<string, ComputeResult>();
const sceneCache = new Map<string, SceneGeometry>();

export function cacheKey(workshop: Workshop, plan: LightingPlan) {
  return `${workshop.id}:${plan.id}:${plan.updatedAt}:${workshop.updatedAt}`;
}

export function getCachedResult(key: string) {
  return resultCache.get(key);
}

export function getCachedScene(key: string) {
  return sceneCache.get(key);
}

export async function runLighting(
  workshop: Workshop, plan: LightingPlan, lamps: Map<string, Lamp>, opts: RunOptions
): Promise<ComputeResult> {
  const scene = buildScene(workshop, plan, lamps);
  const key = cacheKey(workshop, plan);
  sceneCache.set(key, scene);

  const useGpu =
    (opts.engine === 'auto' && isWebGpuAvailable()) || opts.engine === 'webgpu';

  let result: ComputeResult;
  try {
    if (useGpu) {
      result = await runGpuEngine(scene, lamps, opts.onProgress);
    } else {
      result = await runCpuEngine(scene, lamps, {
        onProgress: opts.onProgress,
        gridW: opts.gridW, gridD: opts.gridD, mcRays: opts.mcRays
      });
    }
  } catch (e) {
    if (opts.engine === 'webgpu') throw e;
    // auto 模式 GPU 失败则降级 CPU
    console.warn('WebGPU 计算失败，降级 CPU：', e);
    result = await runCpuEngine(scene, lamps, {
      onProgress: opts.onProgress,
      gridW: opts.gridW, gridD: opts.gridD, mcRays: opts.mcRays
    });
  }
  resultCache.set(key, result);
  return result;
}

export function clearCache() {
  resultCache.clear();
  sceneCache.clear();
}
