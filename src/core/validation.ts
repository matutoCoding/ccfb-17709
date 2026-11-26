import { Lamp } from '../types';
import { IesSampler, barPpfdAtPoint } from './ies';
import { makeSpectrum, ppfFromPower } from './spectrum';
import { parseIes } from './ies';

export interface ValidationCase {
  name: string;
  passed: boolean;
  errorPct: number;
  expected: number;
  actual: number;
  detail: string;
}

/** 各向同性 IES（I_rel=1）：理论 E = PPF/(4πh²) */
function isotropicIes() {
  return parseIes(
    ['IESNA:LM-63-1995', 'TILT=NONE',
      '1 1000 1.0 19 1 1 1 0.1 0.1 0.1 1 1 100',
      Array.from({ length: 19 }, (_, i) => i * 5).join(' '),
      '0',
      Array.from({ length: 19 }, () => '1').join(' ')].join('\n'),
    'iso.ies'
  );
}

/** 朗伯 IES（cosθ）：理论 E = PPF/(πh²) */
function lambertIes() {
  const theta = Array.from({ length: 19 }, (_, i) => i * 5);
  return parseIes(
    ['IESNA:LM-63-1995', 'TILT=NONE',
      '1 1000 1.0 19 1 1 1 0.1 0.1 0.1 1 1 100',
      theta.join(' '), '0',
      theta.map((t) => Math.cos((t * Math.PI) / 180).toFixed(4)).join(' ')].join('\n'),
    'lambert.ies'
  );
}

function makeTestLamp(ies: ReturnType<typeof parseIes>, ppf: number): Lamp {
  const sp = makeSpectrum([{ wl: 450, fwhm: 20, amp: 1 }, { wl: 660, fwhm: 20, amp: 1 }]);
  return {
    id: 'test', name: 'test', powerW: 100, ppfUmols: ppf,
    barLength: 0.02, barWidth: 0.02, spectrum: sp, ies,
    ...{ rRatio: 0.5, bRatio: 0.5, wRatio: 0, frRatio: 0, photonFactor: ppfFromPower(100, sp) / 100 },
    updatedAt: 0
  };
}

/**
 * 单灯验证：把灯条缩到极短（2cm）近似点光源，
 * 在灯下 h 处与解析公式对比，要求误差 < 3%。
 */
export function validateSingleLamp(): ValidationCase[] {
  const cases: ValidationCase[] = [];
  const h = 0.5;
  const PPF = 200; // µmol/s

  // case 1：各向同性（仅下半球 θ∈[0,90°]，L=2π）：灯下 E = PPF/(2πh²)
  {
    const lamp = makeTestLamp(isotropicIes(), PPF);
    const sampler = new IesSampler(lamp.ies);
    const bar = { x: 0, y: h, z: 0, axisX: 0, axisZ: 1, length: 0.02 };
    const actual = barPpfdAtPoint(sampler, PPF, bar, 0, 0, 0, 16);
    const expected = PPF / (2 * Math.PI * h * h);
    const err = Math.abs(actual - expected) / expected * 100;
    cases.push({
      name: '各向同性点光源（下半球）E=PPF/(2πh²)',
      passed: err < 3, errorPct: err, expected, actual,
      detail: `h=${h}m，PPF=${PPF}µmol/s，期望 ${expected.toFixed(2)}，实算 ${actual.toFixed(2)}`
    });
  }
  // case 2：朗伯
  {
    const lamp = makeTestLamp(lambertIes(), PPF);
    const sampler = new IesSampler(lamp.ies);
    const bar = { x: 0, y: h, z: 0, axisX: 0, axisZ: 1, length: 0.02 };
    const actual = barPpfdAtPoint(sampler, PPF, bar, 0, 0, 0, 16);
    const expected = PPF / (Math.PI * h * h);
    const err = Math.abs(actual - expected) / expected * 100;
    cases.push({
      name: '朗伯点光源 E=PPF/(πh²)',
      passed: err < 3, errorPct: err, expected, actual,
      detail: `h=${h}m，PPF=${PPF}µmol/s，期望 ${expected.toFixed(2)}，实算 ${actual.toFixed(2)}`
    });
  }
  // case 3：距离加倍 → PPFD  quarter（平方反比）
  {
    const lamp = makeTestLamp(lambertIes(), PPF);
    const sampler = new IesSampler(lamp.ies);
    const bar1 = { x: 0, y: h, z: 0, axisX: 0, axisZ: 1, length: 0.02 };
    const bar2 = { x: 0, y: h * 2, z: 0, axisX: 0, axisZ: 1, length: 0.02 };
    const e1 = barPpfdAtPoint(sampler, PPF, bar1, 0, 0, 0, 16);
    const e2 = barPpfdAtPoint(sampler, PPF, bar2, 0, 0, 0, 16);
    const ratio = e2 / e1;
    const err = Math.abs(ratio - 0.25) / 0.25 * 100;
    cases.push({
      name: '平方反比：距离×2 → PPFD×1/4',
      passed: err < 3, errorPct: err, expected: 0.25, actual: ratio,
      detail: `E(2h)/E(h)=${ratio.toFixed(4)}，期望 0.25`
    });
  }
  // case 4：积分守恒——半球立体角积分应还原 PPF
  {
    const lamp = makeTestLamp(lambertIes(), PPF);
    const sampler = new IesSampler(lamp.ies);
    let sum = 0;
    const N = 64;
    for (let it = 0; it < N; it++) {
      const theta = ((it + 0.5) / N) * (Math.PI / 2);
      const phi0 = sampler.sample(theta, 0);
      sum += (PPF * phi0 / sampler.integral) * Math.sin(theta) * (Math.PI / 2 / N) * 2 * Math.PI;
    }
    const err = Math.abs(sum - PPF) / PPF * 100;
    cases.push({
      name: '配光归一化：∫I_ph dΩ = PPF',
      passed: err < 3, errorPct: err, expected: PPF, actual: sum,
      detail: `半球积分 ${sum.toFixed(2)} µmol/s，期望 ${PPF}`
    });
  }
  return cases;
}

/** CPU/GPU 同方案结果对比（由页面在两次计算后调用） */
export function crossCheck(a: Float32Array, b: Float32Array, label = ''): ValidationCase {
  let diff = 0, denom = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    diff += Math.abs(a[i] - b[i]);
    denom += Math.abs(a[i]);
  }
  const err = denom > 0 ? (diff / denom) * 100 : 0;
  return {
    name: `CPU/GPU 交叉校验 ${label}`,
    passed: err < 3, errorPct: err,
    expected: 0, actual: err,
    detail: `网格平均相对偏差 ${err.toFixed(2)}%（阈值 3%）`
  };
}
