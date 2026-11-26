import { ComputeResult, LightingPlan } from '../types';
import { store } from '../state';
import { h, card, badge, drawHeatmap, toast } from '../ui/components';
import { runLighting } from '../core/runner';
import { simulateGrowth, computeEnergy } from '../core/growth';

export function renderComparePage(root: HTMLElement) {
  const plans = store.state.plans;
  root.append(
    h('div', { class: 'page-head' },
      h('h2', {}, '方案对比'),
      h('span', { class: 'muted small' }, '选择两套方案并排计算对比')
    )
  );

  const selA = h('select', {}, ...plans.map((p) => h('option', { value: p.id }, p.name))) as HTMLSelectElement;
  const selB = h('select', {}, ...plans.map((p) => h('option', {
    value: p.id, selected: p.id === plans[1]?.id ? 'selected' : undefined
  }, p.name))) as HTMLSelectElement;

  const resultArea = h('div', {});
  root.append(
    card('选择方案',
      h('div', { class: 'row' },
        h('span', { style: 'width:60px' }, '方案 A'), selA,
        h('span', { style: 'width:60px;margin-left:20px' }, '方案 B'), selB,
        h('button', {
          class: 'primary', onClick: () => start()
        }, '▶ 并排计算')
      )
    ),
    resultArea
  );

  async function start() {
    if (selA.value === selB.value) { toast('请选择两套不同的方案', 'err'); return; }
    resultArea.innerHTML = '';
    const msg = h('div', { class: 'card' }, h('div', { class: 'card-body' }, h('span', { class: 'muted' }, '计算中…')));
    resultArea.append(msg);
    try {
      const [a, b] = await Promise.all([
        computeOne(plans.find((p) => p.id === selA.value)!),
        computeOne(plans.find((p) => p.id === selB.value)!)
      ]);
      resultArea.innerHTML = '';
      resultArea.append(comparisonTable(a, b), heatmapRow(a, b), tierTable(a, b));
    } catch (e) {
      msg.textContent = '计算失败：' + (e as Error).message;
    }
  }
}

async function computeOne(plan: LightingPlan) {
  const ws = store.state.workshops.find((w) => w.id === plan.workshopId) ?? store.workshop;
  const result = await runLighting(ws, plan, store.lampMap(), { engine: 'auto' });
  const growth = simulateGrowth(result, plan, store.lampMap());
  const energy = computeEnergy(result, plan, store.lampMap(), growth, ws.racks.length);
  return { plan, ws, result, growth, energy };
}

type Bundle = Awaited<ReturnType<typeof computeOne>>;

function comparisonTable(a: Bundle, b: Bundle) {
  const ra = a.result, rb = b.result;
  const meanA = avg(ra.tiers.map((t) => t.mean));
  const meanB = avg(rb.tiers.map((t) => t.mean));
  const uniA = Math.min(...ra.tiers.map((t) => t.uniformity));
  const uniB = Math.min(...rb.tiers.map((t) => t.uniformity));
  const dliA = avg(ra.tiers.map((t) => t.dli));
  const dliB = avg(rb.tiers.map((t) => t.dli));
  const rows: [string, string, string, (x: number, y: number) => boolean][] = [
    ['平均 PPFD (µmol/m²/s)', meanA.toFixed(1), meanB.toFixed(1), (x, y) => x > y],
    ['最差均匀度 min/mean', uniA.toFixed(3), uniB.toFixed(3), (x, y) => x > y],
    ['平均 DLI (mol/m²/d)', dliA.toFixed(1), dliB.toFixed(1), (x, y) => x > y],
    ['灯条总数', String(ra.lampCount), String(rb.lampCount), (x, y) => x < y],
    ['装机功率 (kW)', (a.energy.installedW / 1000).toFixed(2), (b.energy.installedW / 1000).toFixed(2), (x, y) => x < y],
    ['日耗电 (kWh)', a.energy.kwhPerDay.toFixed(1), b.energy.kwhPerDay.toFixed(1), (x, y) => x < y],
    ['日电费 (元)', a.energy.costPerDay.toFixed(1), b.energy.costPerDay.toFixed(1), (x, y) => x < y],
    ['周期产量 (kg)', a.energy.yieldKg.toFixed(2), b.energy.yieldKg.toFixed(2), (x, y) => x > y],
    ['单位能耗 (kWh/kg)', a.energy.kwhPerKg.toFixed(2), b.energy.kwhPerKg.toFixed(2), (x, y) => x < y],
    ['计算耗时 (s)', (ra.totalMs / 1000).toFixed(2), (rb.totalMs / 1000).toFixed(2), (x, y) => x < y]
  ];
  const c = card('关键指标对比');
  c.append(h('table', {},
    h('thead', {}, h('tr', {},
      h('th', {}, '指标'), h('th', {}, a.plan.name), h('th', {}, b.plan.name), h('th', {}, '优势方')
    )),
    h('tbody', {}, ...rows.map(([label, va, vb, better]) => {
      const x = parseFloat(va), y = parseFloat(vb);
      const win = Math.abs(x - y) < 1e-9 ? '—' : better(x, y) ? 'A' : 'B';
      return h('tr', {},
        h('td', {}, label),
        h('td', { class: win === 'A' ? 'mono' : 'muted mono' }, va + (win === 'A' ? ' ✓' : '')),
        h('td', { class: win === 'B' ? 'mono' : 'muted mono' }, vb + (win === 'B' ? ' ✓' : '')),
        h('td', {}, win === '—' ? '' : badge(win, win === 'A' ? 'ok' : 'ok'))
      );
    }))
  ));
  return c;
}

function heatmapRow(a: Bundle, b: Bundle) {
  const c = card('首层冠层 PPFD 热力图对比');
  const grid = h('div', { class: 'compare-grid' });
  for (const bun of [a, b]) {
    const tier = bun.result.tiers[0];
    const canvas = h('canvas', { class: 'heatmap-canvas', width: 420, height: 420 }) as HTMLCanvasElement;
    const min = Math.min(...a.result.tiers[0].total, ...b.result.tiers[0].total);
    const max = Math.max(...a.result.tiers[0].total, ...b.result.tiers[0].total);
    requestAnimationFrame(() => drawHeatmap(canvas, tier.total, tier.gridW, tier.gridD, { min, max }));
    grid.append(h('div', {},
      h('div', { class: 'row', style: 'margin-bottom:8px' },
        h('strong', {}, bun.plan.name), badge(bun.result.engine, 'info')),
      canvas,
      h('div', { class: 'small muted', style: 'margin-top:6px' },
        `均值 ${tier.mean.toFixed(1)} · 均匀度 ${tier.uniformity.toFixed(3)} · 两图共用同一色标`)
    ));
  }
  c.querySelector('.card-body')!.append(grid);
  return c;
}

function tierTable(a: Bundle, b: Bundle) {
  const c = card('分层明细（均值 PPFD / 均匀度 / DLI）');
  const trs: HTMLElement[] = [];
  const n = Math.max(a.result.tiers.length, b.result.tiers.length);
  for (let i = 0; i < n; i++) {
    const ta = a.result.tiers[i], tb = b.result.tiers[i];
    trs.push(h('tr', {},
      h('td', {}, `第 ${i + 1} 层`),
      h('td', { class: 'mono' }, ta ? `${ta.mean.toFixed(0)} / ${ta.uniformity.toFixed(2)} / ${ta.dli.toFixed(1)}` : '—'),
      h('td', { class: 'mono' }, tb ? `${tb.mean.toFixed(0)} / ${tb.uniformity.toFixed(2)} / ${tb.dli.toFixed(1)}` : '—')
    ));
  }
  c.append(h('table', {},
    h('thead', {}, h('tr', {},
      h('th', {}, '层位'), h('th', {}, a.plan.name), h('th', {}, b.plan.name)
    )),
    h('tbody', {}, ...trs)
  ));
  return c;
}

function avg(n: number[]) { return n.reduce((s, v) => s + v, 0) / n.length; }
