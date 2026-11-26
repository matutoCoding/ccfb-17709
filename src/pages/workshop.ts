import { RackDef, Workshop } from '../types';
import { store } from '../state';
import { h, card, field, numInput, toast, badge } from '../ui/components';
import { WorkshopViewer } from '../ui/viewer';
import { uid } from '../core/db';

export function renderWorkshopPage(root: HTMLElement) {
  const ws = store.workshop;
  const plan = store.plan;
  const lamps = store.lampMap();

  root.append(
    h('div', { class: 'page-head' },
      h('h2', {}, '车间建模'),
      h('span', { class: 'muted small' }, ws.name),
      h('div', { class: 'spacer' }),
      h('button', {
        class: 'ghost', onClick: async () => {
          const copy: Workshop = structuredClone(ws);
          copy.id = uid('ws'); copy.name = ws.name + ' 副本'; copy.updatedAt = Date.now();
          await store.addWorkshop(copy);
          toast('已复制车间');
        }
      }, '另存为新车间')
    )
  );

  const layout = h('div', { class: 'layout' });
  const left = h('div', {});
  const right = h('div', {});
  layout.append(left, right);
  root.append(layout);

  // —— 房间参数 ——
  const roomCard = card('房间参数');
  const roomFields: [keyof Workshop, string, number, number][] = [
    ['roomW', '房间宽 (m)', 0.1, 50],
    ['roomD', '房间深 (m)', 0.1, 80],
    ['roomH', '房间高 (m)', 0.1, 12],
    ['wallReflectivity', '墙面反射率', 0.01, 1],
    ['filmReflectivity', '反光膜反射率', 0.01, 1],
    ['ceilingReflectivity', '顶棚反射率', 0.01, 1]
  ];
  for (const [key, label, step, max] of roomFields) {
    const input = numInput(ws[key] as number, step, 0, max);
    if (key.includes('Reflectivity')) input.step = '0.01';
    input.addEventListener('change', () => {
      (ws as any)[key] = +input.value;
      store.saveWorkshop(ws); viewer.render(store.workshop, store.plan, store.lampMap());
    });
    roomCard.querySelector('.card-body')!.append(field(label, input));
  }
  const nameInput = h('input', { value: ws.name });
  nameInput.addEventListener('change', () => { ws.name = nameInput.value; store.saveWorkshop(ws); });
  roomCard.querySelector('.card-body')!.prepend(field('车间名称', nameInput));

  // —— 栽培架列表 ——
  const rackCard = card('栽培架', h('div', { class: 'muted small' },
    `共 ${ws.racks.length} 排 · ${ws.racks.reduce((s, r) => s + r.tiers, 0)} 层`));
  const rackBody = rackCard.querySelector('.card-body')!;
  function refreshRackList() {
    rackBody.querySelectorAll('.rack-item').forEach((n) => n.remove());
    ws.racks.forEach((rack, idx) => {
      const item = h('div', { class: 'rack-item' },
        h('div', { class: 'row', style: 'justify-content:space-between' },
          h('strong', {}, rack.name),
          h('div', { class: 'btn-row' },
            h('button', {
              class: 'ghost small', onClick: () => editRack(rack)
            }, '编辑'),
            h('button', {
              class: 'danger small', onClick: async () => {
                ws.racks = ws.racks.filter((r) => r.id !== rack.id);
                await store.saveWorkshop(ws);
                renderWorkshopPage(root);
              }
            }, '删除')
          )
        ),
        h('div', { class: 'muted small' },
          `${rack.tiers} 层 × 层高 ${rack.tierPitch}m · 架宽 ${rack.width}m · 架长 ${rack.depth}m · ${rack.film ? '贴反光膜' : '无膜'}`)
      );
      void idx;
      rackBody.append(item);
    });
  }
  refreshRackList();
  rackBody.append(h('button', {
    onClick: () => editRack(null)
  }, '＋ 添加栽培架'));

  left.append(roomCard, rackCard,
    h('div', { class: 'card' },
      h('h3', {}, '当前方案'),
      h('div', { class: 'card-body' },
        h('div', { class: 'row' },
          h('span', {}, plan.name),
          badge(`${store.state.lamps.find((l) => l.id === plan.defaultTier.lampId)?.name ?? '未选灯'}`, 'info')
        ),
        h('a', { href: '#/layout' }, '前往布灯方案 →')
      )
    )
  );

  // —— 3D 视图 ——
  const wrap = h('div', { class: 'canvas-wrap' }, h('canvas', {}));
  right.append(wrap);
  const viewer = new WorkshopViewer(wrap.querySelector('canvas')!);
  viewer.render(ws, plan, lamps);

  function editRack(existing: RackDef | null) {
    const draft: RackDef = existing ? structuredClone(existing) : {
      id: uid('rack'), name: `架${String(ws.racks.length + 1).padStart(2, '0')}`,
      x: 0, z: 0, width: 1.6, depth: 6, tiers: 6, tierPitch: 0.45,
      baseHeight: 0.25, film: true
    };
    const dlg = h('div', {
      style: 'position:fixed;inset:0;background:rgba(5,10,16,.6);z-index:40;display:flex;align-items:center;justify-content:center'
    });
    const panel = h('div', { class: 'card', style: 'width:440px;margin:0' });
    const body = panel.querySelector('.card-body')!;
    const defs: [keyof RackDef, string, number][] = [
      ['x', '中心 X (m)', 0.05], ['z', '中心 Z (m)', 0.05],
      ['width', '架宽 (m)', 0.05], ['depth', '架长 (m)', 0.1],
      ['tiers', '层数', 1], ['tierPitch', '层高 (m)', 0.01],
      ['baseHeight', '底层离地 (m)', 0.01]
    ];
    const inputs = new Map<keyof RackDef, HTMLInputElement>();
    for (const [key, label, step] of defs) {
      const inp = numInput(draft[key] as number, step);
      inputs.set(key, inp);
      body.append(field(label, inp));
    }
    const filmChk = h('input', { type: 'checkbox' }) as HTMLInputElement;
    filmChk.checked = draft.film;
    body.append(field('侧面反光膜', filmChk));
    const nameInp = h('input', { value: draft.name });
    body.prepend(field('架名称', nameInp));

    panel.append(h('div', { class: 'btn-row', style: 'margin-top:12px' },
      h('button', {
        class: 'primary', onClick: async () => {
          draft.name = nameInp.value;
          for (const [key, inp] of inputs) (draft as any)[key] = +inp.value;
          draft.film = filmChk.checked;
          if (existing) {
            ws.racks = ws.racks.map((r) => (r.id === draft.id ? draft : r));
          } else ws.racks = [...ws.racks, draft];
          await store.saveWorkshop(ws);
          dlg.remove();
          renderWorkshopPage(root);
          toast('栽培架已保存');
        }
      }, '保存'),
      h('button', { onClick: () => dlg.remove() }, '取消')
    ));
    dlg.append(panel);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.remove(); });
    document.body.append(dlg);
  }
}
