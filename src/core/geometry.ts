import { Workshop, LightingPlan, TierLayout, Lamp, RackDef } from '../types';
import { Bar } from './ies';

export interface TierRuntime {
  key: string;
  rackId: string;
  tierIndex: number;
  rack: RackDef;
  layout: TierLayout;
  canopyY: number;       // 冠层平面高度
  lampY: number;         // 灯具高度
  // 冠层采样网格（覆盖架面内缩 2cm）
  originX: number; originZ: number;
  gridW: number; gridD: number;
  // 植株采样位置
  plantX: Float32Array;
  plantZ: Float32Array;
  rows: number; cols: number;
  bars: Bar[];
  // 冠层四角（用于辐射度 patch）
  patchX0: number; patchX1: number; patchZ0: number; patchZ1: number;
}

export interface SceneGeometry {
  workshop: Workshop;
  plan: LightingPlan;
  tiers: TierRuntime[];
  totalLamps: number;
}

export function tierKey(rackId: string, i: number) { return `${rackId}:${i}`; }

function resolveLayout(plan: LightingPlan, rackId: string, i: number): TierLayout {
  return plan.tiers[tierKey(rackId, i)] ?? plan.defaultTier;
}

const MARGIN = 0.02;

export function buildScene(workshop: Workshop, plan: LightingPlan, lamps: Map<string, Lamp>): SceneGeometry {
  const tiers: TierRuntime[] = [];
  let totalLamps = 0;

  for (const rack of workshop.racks) {
    for (let i = 0; i < rack.tiers; i++) {
      const layout = resolveLayout(plan, rack.id, i);
      const lamp = lamps.get(layout.lampId);
      const canopyY = rack.baseHeight + i * rack.tierPitch + 0.18; // 槽面+株高近似
      const lampY = canopyY + layout.mountHeight;

      const gridW = rack.width - 2 * MARGIN;
      const gridD = rack.depth - 2 * MARGIN;
      const originX = rack.x - gridW / 2;
      const originZ = rack.z - gridD / 2;

      // 植株网格
      const spacing = Math.max(0.05, plan.canopy.plantSpacing);
      const cols = Math.max(1, Math.round(gridW / spacing));
      const rows = Math.max(1, Math.round(gridD / spacing));
      const plantX = new Float32Array(rows * cols);
      const plantZ = new Float32Array(rows * cols);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          plantX[idx] = originX + ((c + 0.5) / cols) * gridW;
          plantZ[idx] = originZ + ((r + 0.5) / rows) * gridD;
        }
      }

      // 灯条：沿架长 z 方向铺设，沿架宽 x 方向按设定间距等距、架中心对称排布
      const bars: Bar[] = [];
      const n = Math.max(1, layout.barCount);
      const usableW = rack.width - 2 * MARGIN;
      for (let k = 0; k < n; k++) {
        // 以中心为原点：第 k 条的偏移 = (k - (n-1)/2) × spacing
        const offset = (k - (n - 1) / 2) * layout.spacing;
        if (Math.abs(offset) > usableW / 2) continue; // 超出架宽的灯条不放置
        const bx = rack.x + offset;
        bars.push({
          x: bx, y: lampY, z: rack.z,
          axisX: 0, axisZ: 1,
          length: Math.min(lamp?.barLength ?? rack.depth - 0.1, rack.depth - 0.05)
        });
      }
      totalLamps += bars.length;

      tiers.push({
        key: tierKey(rack.id, i),
        rackId: rack.id, tierIndex: i, rack, layout,
        canopyY, lampY,
        originX, originZ, gridW, gridD,
        plantX, plantZ, rows, cols, bars,
        patchX0: rack.x - rack.width / 2, patchX1: rack.x + rack.width / 2,
        patchZ0: rack.z - rack.depth / 2, patchZ1: rack.z + rack.depth / 2
      });
    }
  }

  return { workshop, plan, tiers, totalLamps };
}

/** 开灯时长（小时/天），支持跨零点 */
export function lightHours(s: { startHour: number; endHour: number }): number {
  let h = s.endHour - s.startHour;
  if (h <= 0) h += 24;
  return h;
}
