import { IesData } from '../types';
import { DEG, clamp } from './constants';

/**
 * 解析 IESNA LM-63 文本。
 * 约定：垂直角 0° = 灯具正下方（灯轴方向），与 type C 光度学一致。
 */
export function parseIes(text: string, fileName: string): IesData {
  const tokens = text
    .replace(/,/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const tiltIdx = tokens.findIndex((t) => t.toUpperCase().startsWith('TILT='));
  if (tiltIdx < 0) throw new Error('非法 IES：缺少 TILT 段');
  let p = tiltIdx + 1;
  if (!tokens[tiltIdx].toUpperCase().endsWith('=NONE')) p += 4; // 内联 TILT 表（罕见），样例不涉及
  const nLamps = +tokens[p++];
  const sourceLumens = +tokens[p++];
  const mult = +tokens[p++];
  const nTheta = +tokens[p++];
  const nPhi = +tokens[p++];
  const photometricType = +tokens[p++];
  const unitsType = +tokens[p++];
  p += 3; // 发光面 宽/长/高
  p += 3; // 镇流器因子、预留乘数、输入功率
  void photometricType; void unitsType;
  const theta: number[] = [];
  for (let i = 0; i < nTheta; i++) theta.push(+tokens[p++]);
  const phi: number[] = [];
  for (let i = 0; i < nPhi; i++) phi.push(+tokens[p++]);
  const raw: number[][] = [];
  for (let j = 0; j < nPhi; j++) {
    const row: number[] = [];
    for (let i = 0; i < nTheta; i++) row.push(+tokens[p++] * mult);
    raw.push(row);
  }
  void nLamps;
  // 归一化为相对配光（最大值 1），物理量级在光照计算时按 PPF 还原
  let maxV = 0;
  for (const row of raw) for (const v of row) maxV = Math.max(maxV, v);
  const candela = raw.map((row) => row.map((v) => (maxV > 0 ? v / maxV : 0)));
  return { nTheta, nPhi, theta, phi, candela, sourceLumens, fileName };
}

/**
 * 配光积分 L = ∫ I_rel dΩ（立体角积分，梯形法）。
 * 光子强度 I_ph(θ,φ) = PPF · I_rel / L，保证 ∫ I_ph dΩ = PPF。
 */
export function solidAngleIntegral(ies: IesData): number {
  let total = 0;
  for (let j = 0; j < ies.nPhi; j++) {
    const j2 = (j + 1) % ies.nPhi;
    // 单 φ 切片表示旋转对称，跨度为整周 2π；否则取相邻 φ 角差
    const dPhi =
      ies.nPhi === 1
        ? 2 * Math.PI
        : j < ies.nPhi - 1
          ? (ies.phi[j + 1] - ies.phi[j]) * DEG
          : 2 * Math.PI - ies.phi[j] * DEG;
    let row = 0;
    for (let i = 0; i < ies.nTheta - 1; i++) {
      const t1 = ies.theta[i] * DEG, t2 = ies.theta[i + 1] * DEG;
      const v1 = 0.5 * (ies.candela[j][i] + ies.candela[j2][i]);
      const v2 = 0.5 * (ies.candela[j][i + 1] + ies.candela[j2][i + 1]);
      // ∫ sinθ dθ
      row += 0.5 * (v1 * Math.sin(t1) + v2 * Math.sin(t2)) * (t2 - t1);
    }
    total += row * dPhi;
  }
  return total;
}

/**
 * 配光采样器：返回 I_rel(θ,φ)，θ 相对灯轴(向下)，弧度。
 * φ 周期环绕；θ 超出数据范围按 0 处理（灯具无向上光）。
 */
export class IesSampler {
  theta: Float32Array;
  phi: Float32Array;
  c: Float32Array; // 展平 [phi*nTheta + theta]
  nTheta: number; nPhi: number;
  integral: number;

  constructor(public ies: IesData) {
    this.nTheta = ies.nTheta;
    this.nPhi = ies.nPhi;
    this.theta = Float32Array.from(ies.theta.map((d) => d * DEG));
    this.phi = Float32Array.from(ies.phi.map((d) => d * DEG));
    this.c = new Float32Array(this.nTheta * this.nPhi);
    for (let j = 0; j < this.nPhi; j++)
      for (let i = 0; i < this.nTheta; i++) this.c[j * this.nTheta + i] = ies.candela[j][i];
    this.integral = solidAngleIntegral(ies);
  }

  sample(theta: number, phi: number): number {
    if (theta < this.theta[0] || theta > this.theta[this.nTheta - 1]) return 0;
    // θ 二分/线性定位
    let i = 0;
    while (i < this.nTheta - 2 && this.theta[i + 1] < theta) i++;
    const tFrac = (theta - this.theta[i]) / (this.theta[i + 1] - this.theta[i] || 1);
    // φ 周期化
    let ph = phi % (2 * Math.PI);
    if (ph < 0) ph += 2 * Math.PI;
    const phiEnd = this.nPhi === 1 ? 2 * Math.PI : this.phi[this.nPhi - 1];
    if (ph > phiEnd) ph = phiEnd;
    let j = 0;
    while (j < this.nPhi - 2 && this.phi[j + 1] < ph) j++;
    const pFrac = this.nPhi === 1 ? 0 : (ph - this.phi[j]) / (this.phi[j + 1] - this.phi[j] || 1);
    const j2 = this.nPhi === 1 ? 0 : (j + 1) % this.nPhi;
    const v00 = this.c[j * this.nTheta + i];
    const v01 = this.c[j * this.nTheta + i + 1];
    const v10 = this.c[j2 * this.nTheta + i];
    const v11 = this.c[j2 * this.nTheta + i + 1];
    const a = v00 + (v01 - v00) * tFrac;
    const b = v10 + (v11 - v10) * tFrac;
    return a + (b - a) * pFrac;
  }
}

/**
 * 单灯对冠层平面一点的直接 PPFD 贡献（µmol/m²/s）。
 * 灯建模为沿灯条长度方向的 N 段分段线光源，每段按点光源公式计算。
 * E = Σ I_ph(θ,φ)/r² · cosα，cosα 为受光面法线与光线夹角。
 */
export function directContribution(
  sampler: IesSampler,
  ppf: number,
  // 灯条段中心（世界坐标，y 为灯高度）
  segX: number, segY: number, segZ: number,
  // 灯条朝向（单位向量，沿长度方向）
  dirX: number, dirZ: number,
  // 受光点
  px: number, py: number, pz: number
): number {
  const dx = px - segX, dy = py - segY, dz = pz - segZ;
  const r2 = dx * dx + dy * dy + dz * dz;
  if (r2 < 1e-8) return 0;
  const r = Math.sqrt(r2);
  // θ：光线与灯轴（-y）夹角
  const cosTheta = clamp(-dy / r, -1, 1);
  const theta = Math.acos(cosTheta);
  // φ：绕灯轴方位角，以灯条长度方向为 0
  let phi = Math.atan2(dz * dirX - dx * dirZ, dx * dirX + dz * dirZ);
  if (phi < 0) phi += 2 * Math.PI;
  const iRel = sampler.sample(theta, phi);
  const iPh = (ppf * iRel) / sampler.integral; // µmol/s/sr（整灯）
  const cosAlpha = clamp(-dy / r, 0, 1); // 水平冠层，法线 +y，光线朝下
  // 段功率份额由调用方 barPpfdAtPoint 按 1/N 加权，这里返回整灯点光源公式值
  return iPh * cosAlpha / r2;
}

export interface Bar {
  x: number; y: number; z: number;   // 灯条中心
  axisX: number; axisZ: number;      // 长度方向单位向量
  length: number;
}

/** 整条灯条对一点的 PPFD：N 段线光源，每段功率按 1/N 分配 */
export function barPpfdAtPoint(
  sampler: IesSampler, ppf: number, bar: Bar,
  px: number, py: number, pz: number, nSeg = 8
): number {
  let sum = 0;
  for (let k = 0; k < nSeg; k++) {
    const t = (k + 0.5) / nSeg;                 // 段中心位置参数 0..1
    const off = (t - 0.5) * bar.length;
    const sx = bar.x + bar.axisX * off;
    const sz = bar.z + bar.axisZ * off;
    sum += directContribution(
      sampler, ppf, sx, bar.y, sz,
      bar.axisX, bar.axisZ,
      px, py, pz
    );
  }
  return sum / nSeg;
}
