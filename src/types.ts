// 全局数据模型

export interface Vec3 { x: number; y: number; z: number }

/** 车间内栽培架定义（坐标系：x 横向，y 高度，z 纵深，单位 m） */
export interface RackDef {
  id: string;
  name: string;
  x: number;          // 架中心 x
  z: number;          // 架中心 z
  width: number;      // 架宽（x 方向）
  depth: number;      // 架长（z 方向）
  tiers: number;      // 层数
  tierPitch: number;  // 层高 m
  baseHeight: number; // 第一层栽培面离地高度 m
  film: boolean;      // 架体侧面是否贴反光膜
}

export interface Workshop {
  id: string;
  name: string;
  roomW: number;
  roomD: number;
  roomH: number;
  wallReflectivity: number;   // 墙面反射率 ρ
  filmReflectivity: number;   // 反光膜反射率
  ceilingReflectivity: number;
  racks: RackDef[];
  updatedAt: number;
}

/** IES 配光（已归一化，candela 为相对值，最大值 1） */
export interface IesData {
  nTheta: number;
  nPhi: number;
  theta: number[];   // deg，0 = 灯轴方向（向下）
  phi: number[];     // deg
  candela: number[][]; // [phi][theta]，相对强度
  sourceLumens: number;
  fileName: string;
}

export interface SpectralPoint { wl: number; value: number }

export interface Lamp {
  id: string;
  name: string;
  powerW: number;        // 额定输入功率
  ppfUmols: number;      // 总 PPF（µmol/s）
  barLength: number;     // 灯条长度 m
  barWidth: number;
  spectrum: SpectralPoint[]; // 380–780 nm 相对功率
  ies: IesData;
  // 由光谱派生并缓存
  rRatio: number; bRatio: number; wRatio: number; frRatio: number;
  photonFactor: number;  // µmol/J（按光谱加权）
  updatedAt: number;
}

export interface LightSchedule {
  startHour: number; // 0–24
  endHour: number;   // 支持跨零点
  dimming: number;   // 0–1
}

/** 单层布灯参数 */
export interface TierLayout {
  lampId: string;
  barCount: number;
  spacing: number;       // 灯条间距 m（沿架宽方向）
  mountHeight: number;   // 灯到冠层高度 m
  schedule: LightSchedule;
}

export interface CanopyParams {
  plantSpacing: number; // m
  leafCount: number;
  leafLength: number;   // m，成熟叶长
  randomSeed: number;
}

export interface LightingPlan {
  id: string;
  name: string;
  workshopId: string;
  // 每个架每层一条；不足时用 default 兜底
  tiers: Record<string, TierLayout>; // key: `${rackId}:${tierIndex}`
  defaultTier: TierLayout;
  canopy: CanopyParams;
  electricityPrice: number; // 元/kWh
  updatedAt: number;
}

/** 计算结果 */
export interface TierResult {
  rackId: string;
  tierIndex: number;
  canopyY: number;
  gridW: number; gridD: number;
  gridDx: number; gridDz: number;
  originX: number; originZ: number;
  direct: Float32Array;    // 冠层网格直接光 PPFD
  indirect: Float32Array;  // 一次反弹
  total: Float32Array;
  plantX: Float32Array; plantZ: Float32Array;
  plantPpfd: Float32Array;   // 植株平均
  plantTop: Float32Array;    // 上部叶
  plantLower: Float32Array;  // 下层叶
  mean: number; min: number; max: number;
  uniformity: number; // min/mean
  dli: number;
}

export interface ComputeResult {
  planId: string;
  tiers: TierResult[];
  engine: 'webgpu' | 'cpu';
  directMs: number; radiosityMs: number; mcMs: number; totalMs: number;
  lampCount: number;
}

export interface GrowthDay {
  day: number;
  weights: Float32Array; // 与植株网格同序，g/株 鲜重
  stemFactor: Float32Array; // 徒长系数
}

export interface GrowthResult {
  days: GrowthDay[];
  frFlag: boolean;
  meanDli: number;
}

export interface EnergyResult {
  kwhPerDay: number;
  costPerDay: number;
  kwhPerKg: number;
  yieldKg: number;
  lampCount: number;
  installedW: number;
}
