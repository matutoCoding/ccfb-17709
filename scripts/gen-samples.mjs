// 造测试灯具：IES 配光文件 + 光谱 JSON。运行：node scripts/gen-samples.mjs
// 输出到 samples/ 目录，与应用源码分离。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'samples');
mkdirSync(OUT, { recursive: true });

const DEG = Math.PI / 180;

/** 生成 IESNA LM-63 文本（type C，单 phi 切片，theta 0..90） */
function writeIes(fileName, intensityFn, sourceLumens, powerW) {
  const theta = [];
  for (let t = 0; t <= 90; t += 5) theta.push(t);
  const candela = theta.map((t) => Math.max(0, intensityFn(t * DEG)));
  const lines = [];
  lines.push('IESNA:LM-63-1995');
  lines.push(`[TEST] Generated synthetic photometric file`);
  lines.push(`[MANUFAC] PlantFactory Lab`);
  lines.push(`[LUMCAT] ${fileName.replace('.ies', '')}`);
  lines.push(`[LUMINAIRE] Synthetic LED grow light`);
  lines.push('TILT=NONE');
  // 灯数 流明 乘数 nTheta nPhi 类型 单位 宽长高 镇流器因子 预留 输入功率
  lines.push(
    [
      1, sourceLumens.toFixed(1), 1.0,
      theta.length, 1,
      1, 1,
      0.05, 1.2, 0.03,
      1.0, 1.0, powerW
    ].join(' ')
  );
  lines.push(theta.join(' '));
  lines.push('0');
  lines.push(candela.map((v) => v.toFixed(2)).join(' '));
  writeFileSync(join(OUT, fileName), lines.join('\n'));
}

// 1) 朗伯型（cosθ）——单灯验证时理论 E=PPF/(πh²)
writeIes('lambert-120w.ies', (theta) => Math.cos(theta), 18000, 120);

// 2) 蝙蝠翼型：θ≈35° 起峰，多层架均匀照明常用
writeIes('batwing-200w.ies', (theta) => {
  const peak = 35 * DEG;
  return Math.cos(theta) * (0.55 + 0.75 * Math.exp(-((theta - peak) ** 2) / (2 * (18 * DEG) ** 2)));
}, 30000, 200);

// 3) 窄角聚光型（cos^3 θ）
writeIes('narrow-150w.ies', (theta) => Math.cos(theta) ** 3, 22000, 150);

/** 高斯峰光谱，步长 2nm */
function spectrum(peaks) {
  const out = [];
  for (let wl = 380; wl <= 780; wl += 2) {
    let v = 0;
    for (const [c, fwhm, amp] of peaks) {
      const sigma = fwhm / 2.35482;
      v += amp * Math.exp(-0.5 * ((wl - c) / sigma) ** 2);
    }
    out.push({ wl, value: +v.toFixed(4) });
  }
  return out;
}

const spectra = {
  // 红蓝为主 + 少量白光
  'spectrum-rbw.json': spectrum([
    [450, 22, 1.0], [660, 22, 1.6], [550, 35, 0.35]
  ]),
  // 全光谱白光（蓝峰 + 宽黄绿 + 红峰）
  'spectrum-full.json': spectrum([
    [452, 24, 0.9], [520, 45, 0.55], [590, 60, 0.5], [660, 25, 0.8]
  ]),
  // 高远红徒长配方
  'spectrum-fr.json': spectrum([
    [450, 22, 0.8], [660, 22, 1.1], [735, 28, 0.9], [550, 35, 0.25]
  ])
};
for (const [name, data] of Object.entries(spectra)) {
  writeFileSync(join(OUT, name), JSON.stringify(data, null, 0));
}

// 车间样例（八层架 ×4 排）
const workshop = {
  id: 'ws_demo_8tier',
  name: '八层叶菜车间（样例）',
  roomW: 10.4, roomD: 12.0, roomH: 4.2,
  wallReflectivity: 0.35,
  filmReflectivity: 0.82,
  ceilingReflectivity: 0.7,
  racks: [
    {
      id: 'rack-a', name: 'A排', x: -3.6, z: 0,
      width: 1.6, depth: 10.0, tiers: 8, tierPitch: 0.45, baseHeight: 0.25, film: true
    },
    {
      id: 'rack-b', name: 'B排', x: -1.2, z: 0,
      width: 1.6, depth: 10.0, tiers: 8, tierPitch: 0.45, baseHeight: 0.25, film: true
    },
    {
      id: 'rack-c', name: 'C排', x: 1.2, z: 0,
      width: 1.6, depth: 10.0, tiers: 8, tierPitch: 0.45, baseHeight: 0.25, film: true
    },
    {
      id: 'rack-d', name: 'D排', x: 3.6, z: 0,
      width: 1.6, depth: 10.0, tiers: 8, tierPitch: 0.45, baseHeight: 0.25, film: true
    }
  ],
  updatedAt: 0
};
writeFileSync(join(OUT, 'workshop-8tier.json'), JSON.stringify(workshop, null, 2));

// 小型单架验证车间（单灯正确性测试用）
const mini = {
  id: 'ws_mini_validation',
  name: '单架验证车间',
  roomW: 3.0, roomD: 3.0, roomH: 2.6,
  wallReflectivity: 0.0,
  filmReflectivity: 0.0,
  ceilingReflectivity: 0.0,
  racks: [{
    id: 'rack-1', name: '单架', x: 0, z: 0,
    width: 1.2, depth: 1.2, tiers: 1, tierPitch: 0.5, baseHeight: 0.8, film: false
  }],
  updatedAt: 0
};
writeFileSync(join(OUT, 'workshop-mini.json'), JSON.stringify(mini, null, 2));

console.log('样例文件已生成到 samples/：');
console.log('  IES:      lambert-120w.ies, batwing-200w.ies, narrow-150w.ies');
console.log('  光谱:     spectrum-rbw.json, spectrum-full.json, spectrum-fr.json');
console.log('  车间:     workshop-8tier.json, workshop-mini.json');
