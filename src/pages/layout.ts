import { LightingPlan, TierLayout } from '../types';
import { store } from '../state';
import { h, card, field, numInput, toast, badge } from '../ui/components';
import { tierKey, lightHours } from '../core/geometry';
import { uid } from '../core/db';

export function renderLayoutPage(root: HTMLElement) {
  const ws = store.workshop;
  const plan = store.plan;
  const lamps = store.state.lamps;

  root.append(
    h('div', { class: 'page-head' },
      h('h2', {}, '布灯方案'),
      h('select', {
        onChange: (e: Event) => store.selectPlan((e.target as HTMLSelectElement).value)
      }, ...store.state.plans.map((p) =>
        h('option', { value: p.id, selected: p.id === plan.id ? 'selected' : undefined }, p.name)
      )),
      h('div', { class: 'spacer' }),
      h('button', { onClick: async () => { const c = await store.duplicatePlan(plan.id); toast('已复制为「' + c.name + '」'); } }, '复制方案'),
      h('button', {
        class: 'primary', onClick: async () => {
          const np: LightingPlan = structuredClone(plan);
          np.id = uid('plan'); np.name = '新布灯方案 ' + (store.state.plans.length + 1);
          np.updatedAt = Date.now();
          await store.addPlan(np);
        }
      }, '新建方案')
    )
  );

  const layout = h('div', { class: 'layout' });
  root.append(layout);
  const left = h('div', {}); const right = h('div', {});
  layout.append(left, right);

  // 方案全局参数
  const globalCard = card('方案参数');
  const nameInp = h('input', { value: plan.name });
  nameInp.addEventListener('change', () => { plan.name = nameInp.value; store.savePlan(plan); });
  const priceInp = numInput(plan.electricityPrice, 0.05, 0, 5);
  priceInp.addEventListener('change', () => { plan.electricityPrice = +priceInp.value; store.savePlan(plan); });
  const spacingInp = numInput(plan.canopy.plantSpacing, 0.01, 0.05, 0.5);
  spacingInp.addEventListener('change', () => { plan.canopy.plantSpacing = +spacingInp.value; store.savePlan(plan); });
  const leafInp = numInput(plan.canopy.leafCount, 1, 4, 24);
  leafInp.addEventListener('change', () => { plan.canopy.leafCount = +leafInp.value; store.savePlan(plan); });
  const lenInp = numInput(plan.canopy.leafLength, 0.01, 0.05, 0.4);
  lenInp.addEventListener('change', () => { plan.canopy.leafLength = +lenInp.value; store.savePlan(plan); });
  globalCard.querySelector('.card-body')!.append(
    field('方案名称', nameInp),
    field('电价 (元/kWh)', priceInp),
    field('株距 (m)', spacingInp),
    field('每株叶片数', leafInp),
    field('成熟叶长 (m)', lenInp),
    h('div', { class: 'btn-row' },
      h('button', {
        onClick: () => {
          for (const k of Object.keys(plan.tiers)) delete plan.tiers[k];
          store.savePlan(plan);
          toast('已全部重置为默认层参数');
          renderLayoutPage(root);
        }
      }, '清除各层独立配置')
    )
  );
  left.append(globalCard);

  // 默认层配置
  left.append(tierEditorCard('默认层参数（未单独配置的层使用）', plan.defaultTier, (t) => {
    plan.defaultTier = t; store.savePlan(plan);
  }, lamps));

  // 按架分组的层选择
  const tierCard = card('逐层布灯');
  const tb = tierCard.querySelector('.card-body')!;
  for (const rack of ws.racks) {
    tb.append(h('div', { style: 'margin-top:6px' },
      h('strong', {}, rack.name),
      h('span', { class: 'muted small', style: 'margin-left:8px' },
        `${rack.tiers} 层 · 架宽 ${rack.width}m`)
    ));
    const pills = h('div', { class: 'row', style: 'margin:6px 0' });
    for (let i = 0; i < rack.tiers; i++) {
      const key = tierKey(rack.id, i);
      const custom = !!plan.tiers[key];
      const pill = h('button', { class: `tier-pill ${custom ? 'active' : ''}` },
        `${i + 1}层${custom ? '✎' : ''}`);
      pill.addEventListener('click', () => openTierEditor(rack.id, i, custom));
      pills.append(pill);
    }
    tb.append(pills);
  }
  right.append(tierCard);

  // 汇总
  const summary = computeSummary(plan, ws);
  right.append(card('布灯汇总',
    h('div', { class: 'stat-grid' },
      stat(summary.totalBars, '灯条总数'),
      stat(summary.installedKw.toFixed(2), '装机功率 kW'),
      stat(summary.dailyKwh.toFixed(1), '日耗电 kWh'),
      stat(summary.dailyCost.toFixed(1), '日电费 元')
    ),
    h('div', { class: 'small muted', style: 'margin-top:8px' },
      '时段按各层开关时间分别计算；实际 PPFD 与均匀度请在「冠层光分布」页运行计算')
  ));

  function openTierEditor(rackId: string, tierIdx: number, isCustom: boolean) {
    const key = tierKey(rackId, tierIdx);
    const draft: TierLayout = structuredClone(plan.tiers[key] ?? plan.defaultTier);
    const dlg = h('div', {
      style: 'position:fixed;inset:0;background:rgba(5,10,16,.6);z-index:40;display:flex;align-items:center;justify-content:center'
    });
    const panel = h('div', { class: 'card', style: 'width:460px;margin:0' });
    panel.querySelector('h3')!.textContent = `${ws.racks.find((r) => r.id === rackId)!.name} 第 ${tierIdx + 1} 层`;
    const body = panel.querySelector('.card-body')!;
    body.append(tierEditorFields(draft, lamps, () => {
      hoursEl.textContent = `每日开灯 ${lightHours(draft.schedule).toFixed(1)} 小时（含调光 ${(lightHours(draft.schedule) * draft.schedule.dimming).toFixed(1)} 等效小时）`;
    }));
    const hoursEl = h('div', { class: 'small muted' }, '');
    body.append(hoursEl);
    panel.append(h('div', { class: 'btn-row', style: 'margin-top:12px' },
      h('button', {
        class: 'primary', onClick: () => {
          plan.tiers[key] = draft;
          store.savePlan(plan);
          dlg.remove(); renderLayoutPage(root);
          toast('该层配置已保存');
        }
      }, '保存为独立配置'),
      isCustom ? h('button', {
        class: 'danger', onClick: () => {
          delete plan.tiers[key]; store.savePlan(plan);
          dlg.remove(); renderLayoutPage(root);
          toast('已恢复默认参数');
        }
      }, '恢复默认') : null,
      h('button', { onClick: () => dlg.remove() }, '取消')
    ));
    dlg.append(panel);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.remove(); });
    document.body.append(dlg);
  }
}

function stat(v: string | number, l: string) {
  return h('div', { class: 'stat' }, h('div', { class: 'v' }, String(v)), h('div', { class: 'l' }, l));
}

function tierEditorCard(title: string, t: TierLayout, onSave: (t: TierLayout) => void, lamps: { id: string; name: string; powerW: number }[]) {
  const c = card(title);
  const body = c.querySelector('.card-body')!;
  const draft = structuredClone(t);
  body.append(tierEditorFields(draft, lamps, () => {
    const hint = body.querySelector('.hours-hint') as HTMLElement;
    if (hint) hint.textContent = `每日开灯 ${lightHours(draft.schedule).toFixed(1)} h · 等效 ${(lightHours(draft.schedule) * draft.schedule.dimming).toFixed(1)} h`;
  }));
  body.append(h('div', { class: 'hours-hint small muted' }, ''));
  body.append(h('button', {
    class: 'primary', onClick: () => { onSave(structuredClone(draft)); toast('已保存'); }
  }, '保存'));
  return c;
}

function tierEditorFields(
  draft: TierLayout, lamps: { id: string; name: string; powerW: number }[],
  onChange: () => void
) {
  const wrap = h('div', { style: 'display:flex;flex-direction:column;gap:10px' });
  const lampSel = h('select', {}, ...lamps.map((l) =>
    h('option', { value: l.id, selected: l.id === draft.lampId ? 'selected' : undefined }, `${l.name} (${l.powerW}W)`)
  ));
  lampSel.addEventListener('change', () => { draft.lampId = lampSel.value; onChange(); });

  const barInp = numInput(draft.barCount, 1, 1, 20);
  barInp.addEventListener('change', () => { draft.barCount = +barInp.value; onChange(); });
  const spInp = numInput(draft.spacing, 0.01, 0.05, 2);
  spInp.addEventListener('change', () => { draft.spacing = +spInp.value; onChange(); });
  const hInp = numInput(draft.mountHeight, 0.01, 0.1, 2);
  hInp.addEventListener('change', () => { draft.mountHeight = +hInp.value; onChange(); });
  const startInp = numInput(draft.schedule.startHour, 0.5, 0, 24);
  startInp.addEventListener('change', () => { draft.schedule.startHour = +startInp.value; onChange(); });
  const endInp = numInput(draft.schedule.endHour, 0.5, 0, 24);
  endInp.addEventListener('change', () => { draft.schedule.endHour = +endInp.value; onChange(); });
  const dimInp = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: draft.schedule.dimming });
  const dimVal = h('span', { class: 'mono' }, draft.schedule.dimming.toFixed(2));
  dimInp.addEventListener('input', () => {
    draft.schedule.dimming = +dimInp.value;
    dimVal.textContent = (+dimInp.value).toFixed(2);
    onChange();
  });

  const overflowHint = h('div', { class: 'small', style: 'color:var(--warn)' }, '');
  const updateOverflow = () => {
    const rackW = store.workshop.racks[0]?.width ?? 1.6;
    const usable = rackW - 0.04;
    const span = (draft.barCount - 1) * draft.spacing;
    overflowHint.textContent = span > usable
      ? `⚠ 灯条总跨距 ${span.toFixed(2)}m 超过架宽 ${rackW.toFixed(2)}m，超出部分将不放置（实际灯条数减少）`
      : `灯条总跨距 ${span.toFixed(2)}m，架宽 ${rackW.toFixed(2)}m，可正常排布`;
    overflowHint.style.color = span > usable ? 'var(--warn)' : 'var(--muted)';
  };

  wrap.append(
    field('灯具', lampSel),
    field('灯条数量', barInp),
    field('灯条间距 m', spInp),
    overflowHint,
    field('离冠层高度 m', hInp),
    field('开灯时刻 h', startInp),
    field('关灯时刻 h', endInp),
    h('div', { class: 'slider-row' },
      h('span', { class: 'field-label' }, '调光比例'), dimInp, dimVal
    )
  );
  barInp.addEventListener('change', updateOverflow);
  spInp.addEventListener('change', updateOverflow);
  updateOverflow();
  onChange();
  return wrap;
}

function computeSummary(plan: LightingPlan, ws: { racks: { id: string; tiers: number }[] }) {
  let totalBars = 0, installedW = 0, dailyKwh = 0;
  for (const rack of ws.racks) {
    for (let i = 0; i < rack.tiers; i++) {
      const t = plan.tiers[tierKey(rack.id, i)] ?? plan.defaultTier;
      totalBars += t.barCount;
      const lamp = store.state.lamps.find((l) => l.id === t.lampId);
      if (lamp) {
        const w = lamp.powerW * t.barCount * t.schedule.dimming;
        installedW += w;
        dailyKwh += w * lightHours(t.schedule) / 1000;
      }
    }
  }
  return {
    totalBars, installedKw: installedW / 1000,
    dailyKwh, dailyCost: dailyKwh * plan.electricityPrice
  };
}

void badge;
