import { ComputeResult, Lamp } from '../types';
import { SceneGeometry } from './geometry';
import { IesSampler } from './ies';
import { buildCanopy } from './plants';
import { lightHours } from './geometry';
import { WGSL } from './shaders.wgsl';
import { computeIndirectGlobal } from './indirect';

const GRID_W = 48;
const GRID_D = 48;
const MC_RAYS = 64;
const N_SEG = 8;

export function isWebGpuAvailable(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.gpu;
}

interface GpuTierInfo {
  barStart: number; barCount: number;
  plantStart: number; plantCount: number;
  lowerStart: number;
  triStart: number; triCount: number;
  cells: number;
}

export async function runGpuEngine(
  scene: SceneGeometry, lamps: Map<string, Lamp>,
  onProgress?: (m: string, p: number) => void
): Promise<ComputeResult> {
  const t0 = performance.now();
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('无可用 GPU 适配器');
  const device = await adapter.requestDevice();

  const { plan, tiers } = scene;

  // —— IES 表 ——
  const lampTypes = [...new Set(tiers.map((t) => t.layout.lampId))].map((id) => {
    const lamp = lamps.get(id)!;
    return { id, lamp, sampler: new IesSampler(lamp.ies) };
  });
  const typeIndex = new Map(lampTypes.map((t, i) => [t.id, i]));
  const iesBlob: number[] = [];
  const iesOffset: number[] = [];
  for (const lt of lampTypes) {
    iesOffset.push(iesBlob.length);
    const s = lt.sampler;
    for (let i = 0; i < s.nTheta; i++) iesBlob.push(s.theta[i]);
    for (let j = 0; j < s.nPhi; j++) iesBlob.push(s.phi[j]);
    for (const v of s.c) iesBlob.push(v);
  }

  const barTab: number[] = [];
  const tierTab: number[] = [];
  const infoList: GpuTierInfo[] = [];
  const plantXZ: number[] = [];
  const lowerAll: number[] = [];
  const triAll: number[] = [];
  const triCenterAll: number[] = [];
  let plantCursor = 0, lowerCursor = 0, triCursor = 0;
  const canopies = tiers.map((tier) => buildCanopy(tier, plan.canopy));

  for (let k = 0; k < tiers.length; k++) {
    const tier = tiers[k];
    const canopy = canopies[k];
    const barStart = barTab.length / 8;
    const ti = typeIndex.get(tier.layout.lampId)!;
    for (const bar of tier.bars) {
      barTab.push(bar.x, bar.y, bar.z, bar.axisX, bar.axisZ, bar.length, ti, tier.layout.schedule.dimming);
    }
    for (let p = 0; p < tier.plantX.length; p++) plantXZ.push(tier.plantX[p], tier.plantZ[p]);
    for (const v of canopy.lowerPts) lowerAll.push(v);
    for (const v of canopy.triVerts) triAll.push(v);
    for (const v of canopy.triCenter) triCenterAll.push(v);

    infoList.push({
      barStart, barCount: tier.bars.length,
      plantStart: plantCursor, plantCount: tier.plantX.length,
      lowerStart: lowerCursor,
      triStart: triCursor, triCount: canopy.triPlant.length,
      cells: GRID_W * GRID_D
    });
    tierTab.push(
      tier.originX, tier.originZ, tier.gridW, tier.gridD, tier.canopyY,
      GRID_W, GRID_D,
      barStart, tier.bars.length,
      plantCursor, tier.plantX.length,
      lowerCursor, triCursor, canopy.triPlant.length
    );
    plantCursor += tier.plantX.length;
    lowerCursor += canopy.lowerPts.length;
    triCursor += canopy.triPlant.length;
  }

  const totalCells = infoList.reduce((s, t) => s + t.cells, 0);
  const totalPlants = plantCursor;

  // —— 一次反弹：与 CPU 引擎共用同一实现 ——
  const indirectGlobal = computeIndirectGlobal(scene, lamps);
  const tRadio = performance.now();
  onProgress?.('反射辐射度', 0.2);

  // —— LampType 平铺表（PPF 不含调光；调光在每灯条上）——
  const ltTab: number[] = [];
  for (let i = 0; i < lampTypes.length; i++) {
    const { lamp } = lampTypes[i];
    ltTab.push(
      lamp.ppfUmols,
      iesOffset[i],
      lampTypes[i].sampler.nTheta,
      lampTypes[i].sampler.nPhi,
      lampTypes[i].sampler.integral,
      lamp.barLength, 0, 0
    );
  }

  const paramsF32 = new Float32Array([
    tiers.length, totalCells, totalPlants, MC_RAYS,
    indirectGlobal, N_SEG, 0, 0
  ]);

  const device_ = device;
  const f32 = (arr: number[] | Float32Array) => new Float32Array(arr);
  const write = (buf: GPUBuffer, data: Float32Array) => {
    device_.queue.writeBuffer(
      buf, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength
    );
  };
  const mkStorage = (data: Float32Array) => {
    const buf = device_.createBuffer({
      size: Math.max(16, data.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    write(buf, data);
    return buf;
  };

  const paramBuf = device.createBuffer({
    size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
  });
  write(paramBuf, paramsF32);
  const tierBuf = mkStorage(f32(tierTab));
  const barBuf = mkStorage(f32(barTab));
  const ltBuf = mkStorage(f32(ltTab));
  const iesBuf = mkStorage(f32(iesBlob));
  const plantBuf = mkStorage(f32(plantXZ));
  const lowerBuf = mkStorage(f32(lowerAll));
  const triBuf = mkStorage(f32(triAll));
  const triCenterBuf = mkStorage(f32(triCenterAll));
  const directBuf = device.createBuffer({
    size: Math.max(16, totalCells * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
  });
  const indirectBuf = device.createBuffer({
    size: Math.max(16, totalCells * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
  });
  const topBuf = device.createBuffer({
    size: Math.max(16, totalPlants * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
  });
  const lowerOutBuf = device.createBuffer({
    size: Math.max(16, totalPlants * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
  });

  const module = device.createShaderModule({ code: WGSL });
  const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'directPass' } });
  const mcPipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'mcPass' } });
  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: paramBuf } },
      { binding: 1, resource: { buffer: tierBuf } },
      { binding: 2, resource: { buffer: barBuf } },
      { binding: 3, resource: { buffer: ltBuf } },
      { binding: 4, resource: { buffer: iesBuf } },
      { binding: 5, resource: { buffer: directBuf } },
      { binding: 6, resource: { buffer: indirectBuf } },
      { binding: 7, resource: { buffer: plantBuf } },
      { binding: 8, resource: { buffer: lowerBuf } },
      { binding: 9, resource: { buffer: triBuf } },
      { binding: 12, resource: { buffer: triCenterBuf } },
      { binding: 10, resource: { buffer: topBuf } },
      { binding: 11, resource: { buffer: lowerOutBuf } }
    ]
  });

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bindGroup);
  pass.dispatchWorkgroups(Math.ceil(totalCells / 64));
  pass.setPipeline(mcPipeline);
  pass.dispatchWorkgroups(Math.ceil(totalPlants / 32));
  pass.end();

  const mkRead = (n: number) => device.createBuffer({
    size: Math.max(16, n * 4), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
  });
  const directRead = mkRead(totalCells);
  const indirectRead = mkRead(totalCells);
  const topRead = mkRead(totalPlants);
  const lowerRead = mkRead(totalPlants);
  encoder.copyBufferToBuffer(directBuf, 0, directRead, 0, totalCells * 4);
  encoder.copyBufferToBuffer(indirectBuf, 0, indirectRead, 0, totalCells * 4);
  encoder.copyBufferToBuffer(topBuf, 0, topRead, 0, totalPlants * 4);
  encoder.copyBufferToBuffer(lowerOutBuf, 0, lowerRead, 0, totalPlants * 4);
  device.queue.submit([encoder.finish()]);
  onProgress?.('GPU 计算完成，回读', 0.8);

  await Promise.all([
    directRead.mapAsync(GPUMapMode.READ), indirectRead.mapAsync(GPUMapMode.READ),
    topRead.mapAsync(GPUMapMode.READ), lowerRead.mapAsync(GPUMapMode.READ)
  ]);
  const directAll = new Float32Array(directRead.getMappedRange().slice(0));
  const indirectAll = new Float32Array(indirectRead.getMappedRange().slice(0));
  const topAll = new Float32Array(topRead.getMappedRange().slice(0));
  const lowerAllOut = new Float32Array(lowerRead.getMappedRange().slice(0));
  const tGpu = performance.now();

  const results = [];
  let cellOff = 0, plantOff = 0;
  for (let k = 0; k < tiers.length; k++) {
    const tier = tiers[k];
    const cells = GRID_W * GRID_D;
    const direct = directAll.slice(cellOff, cellOff + cells);
    const indirect = indirectAll.slice(cellOff, cellOff + cells);
    const total = new Float32Array(cells);
    let mean = 0, min = Infinity, max = 0;
    for (let i = 0; i < cells; i++) {
      total[i] = direct[i] + indirect[i];
      mean += total[i]; min = Math.min(min, total[i]); max = Math.max(max, total[i]);
    }
    mean /= cells;
    const nPlant = tier.plantX.length;
    const top = topAll.slice(plantOff, plantOff + nPlant);
    const lower = lowerAllOut.slice(plantOff, plantOff + nPlant);
    const plantPpfd = new Float32Array(nPlant);
    for (let p = 0; p < nPlant; p++) plantPpfd[p] = top[p] * 0.6 + lower[p] * 0.4 + indirectGlobal;
    const hours = lightHours(tier.layout.schedule); // PPFD 已含调光，DLI 不再乘 dimming
    results.push({
      rackId: tier.rackId, tierIndex: tier.tierIndex,
      canopyY: tier.canopyY,
      gridW: GRID_W, gridD: GRID_D,
      gridDx: tier.gridW / GRID_W, gridDz: tier.gridD / GRID_D,
      originX: tier.originX, originZ: tier.originZ,
      direct, indirect, total,
      plantX: tier.plantX, plantZ: tier.plantZ,
      plantPpfd, plantTop: top, plantLower: lower,
      mean, min, max, uniformity: min / mean,
      dli: mean * hours * 3600 / 1e6
    });
    cellOff += cells;
    plantOff += nPlant;
  }
  const tEnd = performance.now();
  onProgress?.('完成', 1);

  return {
    planId: plan.id, tiers: results, engine: 'webgpu',
    directMs: tRadio - t0,
    radiosityMs: tGpu - tRadio,
    mcMs: tEnd - tGpu,
    totalMs: tEnd - t0,
    lampCount: scene.totalLamps
  };
}
