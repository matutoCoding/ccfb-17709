import { store } from '../state';
import { h, card, drawHeatmap, toast, badge, pct, heatCss } from '../ui/components';
import { runLighting, cacheKey } from '../core/runner';
import { validateSingleLamp, crossCheck } from '../core/validation';
import { runCpuEngine } from '../core/cpuEngine';
import { buildScene } from '../core/geometry';
import { ComputeResult, TierResult } from '../types';

export function renderCanopyPage(root: HTMLElement) {
  const ws = store.workshop;
  const plan = store.plan;
  const key = cacheKey(ws, plan);
  const cached = store.state.resultKey === key ? store.state.result : undefined;

  root.append(
    h('div', { class: 'page-head' },
      h('h2', {}, '冠层光分布'),
      h('span', { class: 'muted small' }, `${ws.name} / ${plan.name}`),
      h('div', { class: 'spacer' }),
      h('select', { id: 'engine-sel' },
        h('option', { value: 'auto' }, '自动选择引擎'),
        h('option', { value: 'webgpu' }, '强制 WebGPU'),
        h('option', { value: 'cpu' }, '强制 CPU 参考')
      ),
      h('button', {
        class: 'primary', id: 'run-btn', onClick: () => startCompute()
      }, '▶ 开始计算')
    )
  );

  const progressCard = card('计算进度',
    h('div', { class: 'progress' }, h('div', { id: 'prog-bar', style: 'width:0%' })),
    h('div', { id: 'prog-msg', class: 'small muted', style: 'margin-top:6px' }, '等待计算')
  );
  progressCard.hidden = true;
  root.append(progressCard);

  const content = h('div', {});
  root.append(content);

  if (cached) renderResults(content, cached);
  renderValidation(content);

  async function startCompute() {
    progressCard.hidden = false;
    const bar = progressCard.querySelector('#prog-bar') as HTMLElement;
    const msg = progressCard.querySelector('#prog-msg') as HTMLElement;
    const btn = root.querySelector('#run-btn') as HTMLButtonElement;
    btn.disabled = true;
    const engine = (root.querySelector('#engine-sel') as HTMLSelectElement).value as 'auto' | 'webgpu' | 'cpu';
    try {
      const t0 = performance.now();
      const result = await runLighting(ws, plan, store.lampMap(), {
        engine,
        onProgress: (m, p) => { bar.style.width = `${Math.round(p * 100)}%`; msg.textContent = m; }
      });
      bar.style.width = '100%';
      msg.textContent = `完成，总耗时 ${result.totalMs.toFixed(0)} ms（引擎：${result.engine === 'webgpu' ? 'WebGPU 计算着色器' : 'CPU 参考'}）`;
      store.setResult(result, key);
      content.innerHTML = '';
      renderResults(content, result);
      renderValidation(content, result);
      if (result.totalMs > 10000) toast(`计算耗时 ${(result.totalMs / 1000).toFixed(1)}s，超过 10s 目标`, 'err');
      else toast(`计算完成，耗时 ${(performance.now() - t0).toFixed(0)} ms`);
    } catch (e) {
      msg.textContent = '计算失败：' + (e as Error).message;
      toast('计算失败：' + (e as Error).message, 'err');
    } finally {
      btn.disabled = false;
    }
  }
}

function renderResults(root: HTMLElement, result: ComputeResult) {
  // 总览统计
  const means = result.tiers.map((t) => t.mean);
  const unis = result.tiers.map((t) => t.uniformity);
  const overallMean = means.reduce((a, b) => a + b, 0) / means.length;
  const minUni = Math.min(...unis);
  const dliAvg = result.tiers.reduce((s, t) => s + t.dli, 0) / result.tiers.length;

  root.append(card('总体指标',
    h('div', { class: 'stat-grid' },
      stat(overallMean.toFixed(1), '平均 PPFD µmol/m²/s', overallMean >= 200),
      stat(minUni.toFixed(3), '最差层均匀度 min/mean', minUni >= 0.7),
      stat(dliAvg.toFixed(1), '平均 DLI mol/m²/d', dliAvg >= 10),
      stat(result.lampCount, '灯条总数'),
      stat((result.totalMs / 1000).toFixed(2) + ' s', '计算总耗时', result.totalMs <= 10000)
    ),
    h('div', { class: 'row small muted', style: 'margin-top:8px' },
      badge(result.engine === 'webgpu' ? 'WebGPU 计算着色器' : 'CPU 参考引擎', result.engine === 'webgpu' ? 'ok' : 'info'),
      h('span', {}, `直接光 ${result.directMs.toFixed(0)}ms · 反射 ${result.radiosityMs.toFixed(0)}ms · 蒙特卡洛 ${result.mcMs.toFixed(0)}ms`)
    )
  ));

  // 分层查看
  const tierCard = card('分层冠层热力图');
  const tb = tierCard.querySelector('.card-body')!;
  const rackNames = new Map(result.tiers.map((t) => [t.rackId, store.workshop.racks.find((r) => r.id === t.rackId)?.name ?? t.rackId]));
  const pills = h('div', { class: 'row' });
  const panels: HTMLElement[] = [];
  result.tiers.forEach((tier, idx) => {
    const pill = h('button', { class: `tier-pill ${idx === 0 ? 'active' : ''}` },
      `${rackNames.get(tier.rackId)}-${tier.tierIndex + 1}层`);
    const panel = tierPanel(tier);
    panel.hidden = idx !== 0;
    panels.push(panel);
    pill.addEventListener('click', () => {
      panels.forEach((p, i) => { p.hidden = i !== idx; });
      pills.querySelectorAll('.tier-pill').forEach((p, i) => p.classList.toggle('active', i === idx));
    });
    pills.append(pill);
  });
  tb.append(pills, ...panels);
  root.append(tierCard);

  // 边缘 vs 中心
  root.append(edgeVsCenter(result));
}

function tierPanel(tier: TierResult) {
  const wrap = h('div', { style: 'display:grid;grid-template-columns:minmax(280px,520px) 1fr;gap:18px;align-items:start' });
  const canvas = h('canvas', { class: 'heatmap-canvas', width: 480, height: 480 }) as HTMLCanvasElement;
  requestAnimationFrame(() => drawHeatmap(canvas, tier.total, tier.gridW, tier.gridD, { showScale: true }));

  const globalMin = Math.min(...tier.total);
  const globalMax = Math.max(...tier.total);
  wrap.append(
    canvas,
    h('div', {},
      h('div', { class: 'stat-grid' },
        stat(tier.mean.toFixed(1), '平均 PPFD'),
        stat(tier.max.toFixed(1), '最大 PPFD'),
        stat(tier.min.toFixed(1), '最小 PPFD'),
        stat(tier.uniformity.toFixed(3), '均匀度 min/mean', tier.uniformity >= 0.7),
        stat(tier.dli.toFixed(1), 'DLI mol/m²/d')
      ),
      h('div', { class: 'small muted', style: 'margin-top:10px' },
        `冠层网格 ${tier.gridW}×${tier.gridD} · 单元格 ${(tier.gridDx * 100).toFixed(1)}cm × ${(tier.gridDz * 100).toFixed(1)}cm · 冠层高度 ${tier.canopyY.toFixed(2)}m`),
      h('div', { class: 'small', style: 'margin-top:8px' },
        `直接光均值 ${avg(tier.direct).toFixed(1)} · 反射光均值 ${avg(tier.indirect).toFixed(1)} µmol/m²/s`),
      h('div', { class: 'small', style: 'margin-top:6px' },
        `上部叶平均 ${avg(tier.plantTop).toFixed(1)} · 下层叶平均 ${avg(tier.plantLower).toFixed(1)} µmol/m²/s（蒙特卡洛遮挡后）`),
      h('div', { class: 'row', style: 'margin-top:10px' },
        h('button', {
          onClick: () => requestAnimationFrame(() => drawHeatmap(canvas, tier.direct, tier.gridW, tier.gridD))
        }, '只看直接光'),
        h('button', {
          onClick: () => requestAnimationFrame(() => drawHeatmap(canvas, tier.indirect, tier.gridW, tier.gridD))
        }, '只看反射光'),
        h('button', {
          onClick: () => requestAnimationFrame(() => drawHeatmap(canvas, tier.total, tier.gridW, tier.gridD))
        }, '总 PPFD')
      ),
      h('div', { class: 'small muted', style: 'margin-top:8px' },
        `色带范围 ${globalMin.toFixed(0)} – ${globalMax.toFixed(0)} µmol/m²/s`)
    )
  );
  return wrap;
}

function edgeVsCenter(result: ComputeResult) {
  const c = card('边缘 vs 中心（解释边行瘦弱现象）');
  const body = c.querySelector('.card-body')!;
  const rows = h('div', {});
  for (const tier of result.tiers.slice(0, 8)) {
    const cols = Math.round(Math.sqrt(tier.plantPpfd.length * (tier.gridW / tier.gridD)));
    const rowsN = Math.ceil(tier.plantPpfd.length / Math.max(1, cols));
    let edge: number[] = [], center: number[] = [];
    for (let p = 0; p < tier.plantPpfd.length; p++) {
      const r = Math.floor(p / cols), col = p % cols;
      const isEdge = r === 0 || r === rowsN - 1 || col === 0 || col === cols - 1;
      (isEdge ? edge : center).push(tier.plantPpfd[p]);
    }
    const eAvg = avg(Float32Array.from(edge));
    const cAvg = avg(Float32Array.from(center));
    const gap = cAvg > 0 ? (1 - eAvg / cAvg) * 100 : 0;
    const rackName = store.workshop.racks.find((r) => r.id === tier.rackId)?.name ?? tier.rackId;
    rows.append(h('div', { class: 'row', style: 'margin:5px 0' },
      h('span', { style: 'width:90px' }, `${rackName}-${tier.tierIndex + 1}层`),
      h('div', { style: 'flex:1;display:flex;height:18px;border-radius:5px;overflow:hidden' },
        h('div', { style: `flex:${eAvg};background:${heatCss(0.25)}`, title: '边缘' }),
        h('div', { style: `flex:${cAvg};background:${heatCss(0.75)}`, title: '中心' })
      ),
      h('span', { class: 'small mono', style: 'width:230px;text-align:right' },
        `边缘 ${eAvg.toFixed(0)} vs 中心 ${cAvg.toFixed(0)} · 差 ${gap.toFixed(1)}%`)
    ));
  }
  body.append(rows,
    h('div', { class: 'small muted' }, '边缘 PPFD 低于中心即对应边行植株受光不足、生长瘦弱；负值说明边缘补光过强。'));
  return c;
}

function renderValidation(root: HTMLElement, gpuResult?: ComputeResult) {
  const c = card('物理正确性验证');
  const body = c.querySelector('.card-body')!;
  const cases = validateSingleLamp();
  for (const v of cases) {
    body.append(h('div', { class: 'row', style: 'justify-content:space-between' },
      h('span', {}, v.name),
      badge(v.passed ? `PASS ${v.errorPct.toFixed(2)}%` : `FAIL ${v.errorPct.toFixed(2)}%`,
        v.passed ? 'ok' : 'warn')
    ));
    body.append(h('div', { class: 'small muted' }, v.detail));
  }
  if (gpuResult && gpuResult.engine === 'webgpu') {
    body.append(h('hr', { style: 'border-color:var(--border);width:100%' }));
    const btn = h('button', {}, '运行 CPU 对照计算并交叉校验');
    body.append(btn);
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.textContent = 'CPU 对照计算中…';
      try {
        const scene = buildScene(store.workshop, store.plan, store.lampMap());
        // 同 48×48 网格、同蒙特卡洛射线数，保证两引擎输入完全一致
        const cpu = await runCpuEngine(scene, store.lampMap(), { gridW: 48, gridD: 48, mcRays: 64 });
        // 直接光：同公式同分辨率，硬门槛 3%
        const cc = crossCheck(gpuResult.tiers[0].direct, cpu.tiers[0].direct, '首层直接光');
        body.append(h('div', { class: 'row', style: 'justify-content:space-between;margin-top:8px' },
          h('span', {}, cc.name),
          badge(cc.passed ? `PASS ${cc.errorPct.toFixed(2)}%` : `FAIL ${cc.errorPct.toFixed(2)}%`,
            cc.passed ? 'ok' : 'warn')
        ));
        body.append(h('div', { class: 'small muted' }, cc.detail));
        // 反射光：GPU 12×12 粗采样、CPU 48×48，存在采样分辨率差，仅作信息展示
        const ic = crossCheck(gpuResult.tiers[0].indirect, cpu.tiers[0].indirect, '首层反射光（采样分辨率不同，仅参考）');
        body.append(h('div', { class: 'row', style: 'justify-content:space-between;margin-top:6px' },
          h('span', { class: 'muted' }, ic.name),
          h('span', { class: 'small mono muted' }, `偏差 ${ic.errorPct.toFixed(2)}%`)
        ));
      } finally { btn.disabled = false; btn.textContent = '重新运行 CPU 对照'; }
    });
  }
  root.append(c);
}

function stat(v: string | number, l: string, good?: boolean) {
  return h('div', { class: `stat ${good === true ? 'good' : good === false ? 'bad' : ''}` },
    h('div', { class: 'v' }, String(v)), h('div', { class: 'l' }, l));
}
function avg(a: Float32Array) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0; }
void pct;
