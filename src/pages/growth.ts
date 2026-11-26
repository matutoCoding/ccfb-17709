import { store } from '../state';
import { h, card, drawHeatmap, badge, heatCss } from '../ui/components';
import { GrowthResult } from '../types';

export function renderGrowthPage(root: HTMLElement) {
  const result = store.state.result;
  const growth = store.state.growth;
  const energy = store.state.energy;
  const plan = store.plan;

  root.append(
    h('div', { class: 'page-head' },
      h('h2', {}, '生长推演'),
      h('span', { class: 'muted small' }, '基于每日光积分 DLI 的经验生长模型（28 天生菜周期）')
    )
  );

  if (!result || !growth || !energy) {
    root.append(card('尚未计算',
      h('div', { class: 'card-body' },
        h('p', { class: 'muted' }, '请先在「冠层光分布」页运行一次光照计算。'),
        h('a', { href: '#/canopy' }, '前往冠层光分布 →')
      )
    ));
    return;
  }

  // 能耗卡片
  root.append(card('能耗与单位产量能耗',
    h('div', { class: 'stat-grid' },
      stat((energy.installedW / 1000).toFixed(2), '装机功率 kW'),
      stat(energy.kwhPerDay.toFixed(1), '日耗电 kWh'),
      stat(energy.costPerDay.toFixed(1), `日电费 元（电价 ${plan.electricityPrice}/kWh）`),
      stat(energy.yieldKg.toFixed(2), '周期末总产量 kg'),
      stat(energy.kwhPerKg.toFixed(2), '单位产量能耗 kWh/kg', energy.kwhPerKg < 25),
      stat(energy.lampCount, '灯条总数')
    )
  ));

  // 徒长预警
  const frCard = card('光谱形态影响（徒长模型）');
  const frBody = frCard.querySelector('.card-body')!;
  if (growth.frFlag) {
  const maxStem = Math.max(...growth!.days[growth!.days.length - 1].stemFactor);
    frBody.append(
      h('div', { class: 'row' }, badge('远红光过量·徒长预警', 'warn')),
      h('p', {}, '检测到灯具远红占比超过 12% 阈值。模型预测茎秆伸长、叶球松散，同化物向茎分配，叶球增重下降 25%（按胁迫程度）。'),
      h('div', { class: 'small muted' }, `第 28 天徒长系数最高达 ${maxStem.toFixed(2)}×（正常植株 ≈ 1.0）`)
    );
  } else {
    frBody.append(
      h('div', { class: 'row' }, badge('远红占比正常', 'ok')),
      h('p', { class: 'muted' }, '未触发徒长模型，植株形态按正常生菜发育。')
    );
  }
  root.append(frCard);

  // 时间轴
  const days = growth.days.length;
  const dayCard = card('逐日生长（拖动查看冠层重量分布）');
  const db = dayCard.querySelector('.card-body')!;
  const slider = h('input', { type: 'range', min: '1', max: String(days), value: String(days), style: 'width:100%' }) as HTMLInputElement;
  const dayLabel = h('strong', {}, `第 ${days} 天`);
  const statsRow = h('div', { class: 'stat-grid' });
  const canvas = h('canvas', { class: 'heatmap-canvas', width: 420, height: 420 }) as HTMLCanvasElement;
  const curveCanvas = h('canvas', { width: 560, height: 200, style: 'width:100%;background:#0b1118;border-radius:8px' }) as HTMLCanvasElement;

  db.append(
    h('div', { class: 'row' }, dayLabel, h('span', { class: 'muted small' }, `平均 DLI ${growth.meanDli.toFixed(1)} mol/m²/d`)),
    slider, statsRow,
    h('div', { style: 'display:grid;grid-template-columns:420px 1fr;gap:18px;align-items:start' },
      canvas,
      h('div', {},
        h('div', { class: 'small muted', style: 'margin-bottom:6px' }, '单株鲜重生长曲线（边缘 / 中心 / 全田平均）'),
        curveCanvas
      )
    )
  );
  root.append(dayCard);

  const tier0 = result.tiers[0];
  const cols = Math.round(Math.sqrt(tier0.plantPpfd.length * (tier0.gridW / tier0.gridD)));
  const rowsN = Math.ceil(tier0.plantPpfd.length / Math.max(1, cols));

  function drawDay(day: number) {
    const gd = growth!.days[day - 1];
    dayLabel.textContent = `第 ${day} 天`;
    const weights = gd.weights;
    const meanW = weights.reduce((a, b) => a + b, 0) / weights.length;
    const edge: number[] = [], center: number[] = [];
    const grid = new Float32Array(rowsN * cols);
    for (let p = 0; p < weights.length; p++) {
      const r = Math.floor(p / cols), c = p % cols;
      grid[r * cols + c] = weights[p];
      const isEdge = r === 0 || r === rowsN - 1 || c === 0 || c === cols - 1;
      (isEdge ? edge : center).push(weights[p]);
    }
    const eAvg = edge.reduce((a, b) => a + b, 0) / Math.max(1, edge.length);
    const cAvg = center.reduce((a, b) => a + b, 0) / Math.max(1, center.length);
    const gap = cAvg > 0 ? (1 - eAvg / cAvg) * 100 : 0;
    statsRow.innerHTML = '';
    statsRow.append(
      stat(meanW.toFixed(1), '平均单株鲜重 g'),
      stat(eAvg.toFixed(1), '边缘单株 g'),
      stat(cAvg.toFixed(1), '中心单株 g'),
      stat(gap.toFixed(1) + '%', '边缘/中心重量差', gap < 15),
      stat((gd.stemFactor.reduce((a, b) => Math.max(a, b), 0)).toFixed(2), '最大徒长系数')
    );
    requestAnimationFrame(() => drawHeatmap(canvas, grid, cols, rowsN));
  }
  slider.addEventListener('input', () => drawDay(+slider.value));
  drawDay(days);
  requestAnimationFrame(() => drawGrowthCurve(curveCanvas, growth, cols, rowsN));

  // 生长模型说明
  root.append(card('模型说明',
    h('ul', { class: 'plain small muted' },
      h('li', {}, '日增重 ΔW = RUE × DLI株 × min(1, DLI/12) × (1 − W/Wmax)，RUE=0.85 g/mol，Wmax=180g（生菜经验量级）'),
      h('li', {}, '每株 DLI 由其所在位置的冠层 PPFD（含蒙特卡洛遮挡后的上下层叶加权）乘以开灯时长得到'),
      h('li', {}, '远红占比 >12% 触发徒长：茎伸长系数每日 ×(1+0.045×胁迫度)，叶球增重乘以 (1−0.25×胁迫度)'),
      h('li', {}, '模型为工程简化版，用于方案间相对比较；绝对产量需用实测品种参数标定')
    )
  ));
}

function drawGrowthCurve(canvas: HTMLCanvasElement, growth: GrowthResult, cols: number, rowsN: number) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height, P = 34;
  ctx.clearRect(0, 0, W, H);
  const n = growth.days[0].weights.length;
  const edgeIdx = new Set<number>();
  for (let p = 0; p < n; p++) {
    const r = Math.floor(p / cols), c = p % cols;
    if (r === 0 || r === rowsN - 1 || c === 0 || c === cols - 1) edgeIdx.add(p);
  }
  const series: { label: string; color: string; vals: number[] }[] = [
    { label: '中心', color: '#37d0a0', vals: [] },
    { label: '边缘', color: '#f0b84a', vals: [] },
    { label: '全田', color: '#4ea1ff', vals: [] }
  ];
  for (const d of growth.days) {
    let e = 0, ec = 0, c = 0, cc = 0, tot = 0;
    d.weights.forEach((w, p) => {
      tot += w;
      if (edgeIdx.has(p)) { e += w; ec++; } else { c += w; cc++; }
    });
    series[0].vals.push(c / Math.max(1, cc));
    series[1].vals.push(e / Math.max(1, ec));
    series[2].vals.push(tot / n);
  }
  const maxV = Math.max(...series.flatMap((s) => s.vals)) * 1.05;
  ctx.strokeStyle = '#2a3849'; ctx.beginPath();
  ctx.moveTo(P, H - P); ctx.lineTo(W - 8, H - P);
  ctx.moveTo(P, 8); ctx.lineTo(P, H - P); ctx.stroke();
  ctx.fillStyle = '#8fa1b5'; ctx.font = '11px system-ui';
  ctx.fillText('g/株', 6, 16);
  ctx.fillText('天', W - 20, H - 10);
  for (const s of series) {
    ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
    s.vals.forEach((v, i) => {
      const x = P + (i / (s.vals.length - 1)) * (W - P - 12);
      const y = H - P - (v / maxV) * (H - P - 16);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  series.forEach((s, i) => {
    ctx.fillStyle = s.color;
    ctx.fillRect(W - 90, 14 + i * 18, 12, 12);
    ctx.fillStyle = '#dfe6ee';
    ctx.fillText(s.label, W - 72, 24 + i * 18);
  });
}

function stat(v: string | number, l: string, good?: boolean) {
  return h('div', { class: `stat ${good === true ? 'good' : good === false ? 'bad' : ''}` },
    h('div', { class: 'v' }, String(v)), h('div', { class: 'l' }, l));
}
void heatCss;
