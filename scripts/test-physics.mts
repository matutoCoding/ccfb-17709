import { validateSingleLamp } from '../src/core/validation';
import { IesSampler, barPpfdAtPoint } from '../src/core/ies';
import { seedLamps } from '../src/core/seed';

let fail = 0;
console.log('=== 单灯解析解验证（阈值 3%）===');
for (const c of validateSingleLamp()) {
  console.log(`${c.passed ? 'PASS' : 'FAIL'}  ${c.name}  误差=${c.errorPct.toFixed(3)}%`);
  console.log(`      ${c.detail}`);
  if (!c.passed) fail++;
}

console.log('\n=== 种子灯具配光积分 ===');
for (const lamp of seedLamps()) {
  const s = new IesSampler(lamp.ies);
  // 灯下 0.3m 中心点 PPFD
  const bar = { x: 0, y: 0.3, z: 0, axisX: 0, axisZ: 1, length: lamp.barLength };
  const e = barPpfdAtPoint(s, lamp.ppfUmols, bar, 0, 0, 0, 8);
  console.log(`${lamp.name}: PPF=${lamp.ppfUmols.toFixed(1)}µmol/s, 积分L=${s.integral.toFixed(3)}, 灯下30cm PPFD=${e.toFixed(1)}`);
  console.log(`  红/蓝/白/远红 = ${(lamp.rRatio * 100).toFixed(0)}% / ${(lamp.bRatio * 100).toFixed(0)}% / ${(lamp.wRatio * 100).toFixed(0)}% / ${(lamp.frRatio * 100).toFixed(1)}%`);
}

console.log('\n=== 灯条分段收敛性（朗伯灯，h=0.3，灯下中心）===');
const lamp = seedLamps()[0];
const s = new IesSampler(lamp.ies);
const bar = { x: 0, y: 0.3, z: 0, axisX: 0, axisZ: 1, length: lamp.barLength };
for (const n of [1, 2, 4, 8, 16, 32]) {
  console.log(`seg=${String(n).padStart(2)}  中心 PPFD=${barPpfdAtPoint(s, lamp.ppfUmols, bar, 0, 0, 0, n).toFixed(3)}  偏置点 PPFD=${barPpfdAtPoint(s, lamp.ppfUmols, bar, 0.1, 0, 0.5, n).toFixed(3)}`);
}

// 分段收敛：32 段相对 8 段（GPU 默认段数）偏差应 < 1%
{
  const e8 = barPpfdAtPoint(s, lamp.ppfUmols, bar, 0.1, 0, 0.5, 8);
  const e32 = barPpfdAtPoint(s, lamp.ppfUmols, bar, 0.1, 0, 0.5, 32);
  const err = Math.abs(e8 - e32) / e32 * 100;
  console.log(`分段收敛：8段=${e8.toFixed(3)} 32段=${e32.toFixed(3)} 偏差=${err.toFixed(2)}%`);
  // 点光源极限：灯条缩到 2cm
  const tiny = { ...bar, length: 0.02 };
  const eTiny = barPpfdAtPoint(s, lamp.ppfUmols, tiny, 0, 0, 0, 16);
  const ePoint = lamp.ppfUmols / (Math.PI * 0.3 * 0.3);
  const err2 = Math.abs(eTiny - ePoint) / ePoint * 100;
  console.log(`短线光源→点光源极限：点光源=${ePoint.toFixed(3)} 数值=${eTiny.toFixed(3)} 误差=${err2.toFixed(2)}%`);
  if (err >= 1 || err2 >= 3) { console.error('线光源验证失败'); process.exit(1); }
}

if (fail > 0) {
  console.error(`\n${fail} 项验证失败`);
  process.exit(1);
}
console.log('\n全部通过');
