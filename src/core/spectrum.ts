import { SpectralPoint } from '../types';
import { photonsPerJoule, PAR_MIN, PAR_MAX, BLUE_MIN, BLUE_MAX, RED_MIN, RED_MAX, FR_MIN, FR_MAX, lerp } from './constants';

/** 线性插值采样光谱 */
export function sampleSpectrum(sp: SpectralPoint[], wl: number): number {
  if (wl <= sp[0].wl) return sp[0].value;
  for (let i = 1; i < sp.length; i++) {
    if (wl <= sp[i].wl) {
      const t = (wl - sp[i - 1].wl) / (sp[i].wl - sp[i - 1].wl);
      return lerp(sp[i - 1].value, sp[i].value, t);
    }
  }
  return sp[sp.length - 1].value;
}

function integrate(sp: SpectralPoint[], a: number, b: number, photon = false, step = 2): number {
  let sum = 0;
  for (let wl = a; wl < b; wl += step) {
    const w2 = Math.min(wl + step, b);
    const v1 = sampleSpectrum(sp, wl) * (photon ? photonsPerJoule(wl) : 1);
    const v2 = sampleSpectrum(sp, w2) * (photon ? photonsPerJoule(w2) : 1);
    sum += 0.5 * (v1 + v2) * (w2 - wl);
  }
  return sum;
}

/** 光谱分析：光子通量加权的红/蓝/白/远红比例 + µmol/J */
export function analyzeSpectrum(sp: SpectralPoint[]) {
  const parEnergy = integrate(sp, PAR_MIN, PAR_MAX);
  const parPhoton = integrate(sp, PAR_MIN, PAR_MAX, true);
  const blue = integrate(sp, BLUE_MIN, BLUE_MAX, true);
  const red = integrate(sp, RED_MIN, RED_MAX, true);
  const fr = integrate(sp, FR_MIN, FR_MAX, true);
  const total = parPhoton || 1;
  // 白 = PAR 内去掉红蓝（绿+多峰白光成分）
  const white = Math.max(0, parPhoton - blue - red);
  return {
    rRatio: red / total,
    bRatio: blue / total,
    wRatio: white / total,
    frRatio: fr / (parPhoton + fr || 1),
    // 光子因子：PAR 光子通量(µmol/s)/PAR 辐射功率(W)
    photonFactor: parEnergy > 0 ? parPhoton / parEnergy : 0,
    parEnergyFraction: parEnergy / integrate(sp, 380, 780)
  };
}

/** 由灯功率、光谱和电-光转换效率(wall-plug)推 PPF */
export function ppfFromPower(powerW: number, sp: SpectralPoint[], wpe = 0.62): number {
  const a = analyzeSpectrum(sp);
  return powerW * wpe * a.parEnergyFraction * a.photonFactor;
}

/** 生成多峰 LED 光谱（高斯峰叠加） */
export function makeSpectrum(peaks: { wl: number; fwhm: number; amp: number }[], step = 2): SpectralPoint[] {
  const out: SpectralPoint[] = [];
  for (let wl = 380; wl <= 780; wl += step) {
    let v = 0;
    for (const p of peaks) {
      const sigma = p.fwhm / 2.35482;
      v += p.amp * Math.exp(-0.5 * ((wl - p.wl) / sigma) ** 2);
    }
    out.push({ wl, value: v });
  }
  return out;
}
