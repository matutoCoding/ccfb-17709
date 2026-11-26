// 八层架车间 CPU 引擎性能基准（无浏览器环境）
import { seedLamps, seedWorkshop, seedPlan } from '../src/core/seed';
import { buildScene } from '../src/core/geometry';
import { runCpuEngine } from '../src/core/cpuEngine';

const lamps = seedLamps();
const lampMap = new Map(lamps.map((l) => [l.id, l]));
const ws = seedWorkshop();
const plan = seedPlan(ws.id, lamps[0].id);
plan.canopy.plantSpacing = 0.2; // 基准用稍大株距控制植株总量

const scene = buildScene(ws, plan, lampMap);
const totalPlants = scene.tiers.reduce((s, t) => s + t.plantX.length, 0);
console.log(`车间：${ws.racks.length} 排 × ${ws.racks[0].tiers} 层 = ${scene.tiers.length} 层`);
console.log(`灯条 ${scene.totalLamps} 条 · 植株 ${totalPlants} 株 · 冠层网格 48×48×${scene.tiers.length}`);

const t0 = performance.now();
const result = await runCpuEngine(scene, lampMap, {
  onProgress: (m) => process.stdout.write(`\r  ${m}...`)
});
console.log('\n');
console.log(`总耗时 ${result.totalMs.toFixed(0)} ms（目标 < 10000 ms）`);
console.log(`  直接光 ${result.directMs.toFixed(0)}ms · 反射 ${result.radiosityMs.toFixed(0)}ms · 蒙特卡洛 ${result.mcMs.toFixed(0)}ms`);
const t0r = result.tiers[0];
console.log(`首层：均值 PPFD ${t0r.mean.toFixed(1)} · min ${t0r.min.toFixed(1)} · max ${t0r.max.toFixed(1)} · 均匀度 ${t0r.uniformity.toFixed(3)}`);
console.log(`上层叶 ${(t0r.plantTop.reduce((a, b) => a + b, 0) / t0r.plantTop.length).toFixed(1)} · 下层叶 ${(t0r.plantLower.reduce((a, b) => a + b, 0) / t0r.plantLower.length).toFixed(1)}`);
if (result.totalMs > 10000) { console.error('超时！'); process.exit(1); }
console.log('性能达标');
