// 物理常量与光谱波段定义

export const PAR_MIN = 400;   // nm
export const PAR_MAX = 700;
export const BLUE_MIN = 400, BLUE_MAX = 500;
export const RED_MIN = 600, RED_MAX = 700;
export const FR_MIN = 700, FR_MAX = 780;
export const H_PLANCK = 6.62607015e-34;
export const C_LIGHT = 2.99792458e8;
export const N_A = 6.02214076e23;

/** 波长(nm)处 1W 单色辐射对应的光子通量 µmol/s = λ/(hc·N_A) 换算 */
export function photonsPerJoule(wlNm: number): number {
  const energyPerPhoton = H_PLANCK * C_LIGHT / (wlNm * 1e-9); // J
  return 1 / energyPerPhoton / N_A * 1e6;                     // µmol/J
}

export const DEG = Math.PI / 180;

export function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

export function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }

/** 确定性伪随机（mulberry32） */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
