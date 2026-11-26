import { Lamp } from '../types';
import { store } from '../state';
import { h, card, field, numInput, drawSpectrum, toast, badge, pct } from '../ui/components';
import { importIesFile, importSpectrumFile } from '../core/seed';
import { analyzeSpectrum, ppfFromPower } from '../core/spectrum';
import { IesSampler } from '../core/ies';

export function renderLampPage(root: HTMLElement) {
  root.append(
    h('div', { class: 'page-head' },
      h('h2', {}, '灯具库'),
      h('span', { class: 'muted small' }, `共 ${store.state.lamps.length} 款灯具 · IES 配光 + 光谱双数据`),
      h('div', { class: 'spacer' }),
      h('label', { class: 'btn-row' },
        h('button', { class: 'primary' }, '导入 IES 配光文件'),
        h('input', {
          type: 'file', accept: '.ies', style: 'display:none',
          onChange: async (e: Event) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (!f) return;
            try {
              const lamp = await importIesFile(f);
              await store.addLamp(lamp);
              toast(`已导入 ${f.name}，默认 150W，请补全功率与光谱`);
            } catch (err) {
              toast('IES 解析失败：' + (err as Error).message, 'err');
            }
          }
        })
      )
    )
  );

  const grid = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(430px,1fr));gap:14px' });
  for (const lamp of store.state.lamps) grid.append(lampCard(lamp));
  root.append(grid);
}

function lampCard(lamp: Lamp) {
  const c = card(lamp.name);
  const body = c.querySelector('.card-body')!;
  const sampler = new IesSampler(lamp.ies);

  // 光谱
  const spCanvas = h('canvas', { class: 'spectrum-canvas', width: 400, height: 150 }) as HTMLCanvasElement;
  requestAnimationFrame(() => drawSpectrum(spCanvas, lamp.spectrum));

  // 配光极坐标示意
  const iesCanvas = h('canvas', { width: 180, height: 180, style: 'background:#0b1118;border-radius:8px' }) as HTMLCanvasElement;
  requestAnimationFrame(() => drawPolar(iesCanvas, sampler));

  const ratioBar = h('div', { style: 'display:flex;height:14px;border-radius:7px;overflow:hidden;font-size:10px' },
    h('div', { style: `flex:${lamp.bRatio};background:#4a7dff`, title: '蓝光' }, lamp.bRatio > 0.12 ? '蓝' : ''),
    h('div', { style: `flex:${lamp.wRatio};background:#9fdc8a`, title: '白光/绿光' }, lamp.wRatio > 0.12 ? '白' : ''),
    h('div', { style: `flex:${lamp.rRatio};background:#ef5d5d`, title: '红光' }, lamp.rRatio > 0.12 ? '红' : ''),
    h('div', { style: `flex:${lamp.frRatio};background:#7a4fd0`, title: '远红光' }, lamp.frRatio > 0.08 ? '远红' : '')
  );

  body.append(
    h('div', { class: 'row' },
      badge(`PPF ${lamp.ppfUmols.toFixed(0)} µmol/s`, 'ok'),
      badge(`${lamp.powerW} W`),
      badge(`光子因子 ${lamp.photonFactor.toFixed(2)} µmol/J`),
      lamp.frRatio > 0.12 ? badge('远红偏高·徒长风险', 'warn') : badge('远红正常', 'ok')
    ),
    h('div', { class: 'row', style: 'align-items:flex-start' }, spCanvas, iesCanvas),
    h('div', {},
      h('div', { class: 'small muted', style: 'margin-bottom:4px' },
        `红 ${pct(lamp.rRatio)} · 蓝 ${pct(lamp.bRatio)} · 白/绿 ${pct(lamp.wRatio)} · 远红 ${pct(lamp.frRatio)}`),
      ratioBar
    ),
    h('div', { class: 'small muted' },
      `IES：${lamp.ies.fileName} · ${lamp.ies.nTheta} 垂直角 × ${lamp.ies.nPhi} 方位角 · 立体角积分 L=${sampler.integral.toFixed(2)} · 灯条 ${lamp.barLength.toFixed(2)}m`)
  );

  // 可编辑参数
  const powerInp = numInput(lamp.powerW, 5, 1, 2000);
  const lenInp = numInput(lamp.barLength, 0.05, 0.1, 3);
  powerInp.addEventListener('change', () => {
    lamp.powerW = +powerInp.value;
    lamp.ppfUmols = ppfFromPower(lamp.powerW, lamp.spectrum);
    store.saveLamp(lamp);
    toast('功率与 PPF 已更新');
  });
  lenInp.addEventListener('change', () => { lamp.barLength = +lenInp.value; store.saveLamp(lamp); });
  body.append(
    h('div', { class: 'row' }, field('额定功率 W', powerInp), field('灯条长度 m', lenInp)),
    h('div', { class: 'btn-row' },
      h('label', {},
        h('button', {}, '导入光谱 JSON'),
        h('input', {
          type: 'file', accept: '.json', style: 'display:none',
          onChange: async (e: Event) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (!f) return;
            try {
              const updated = await importSpectrumFile(f, lamp);
              await store.saveLamp(updated);
              toast('光谱已更新');
            } catch (err) { toast('光谱解析失败：' + (err as Error).message, 'err'); }
          }
        })
      ),
      h('button', {
        class: 'danger', onClick: async () => {
          if (confirm(`删除灯具「${lamp.name}」？`)) { await store.deleteLamp(lamp.id); toast('已删除'); }
        }
      }, '删除')
    ),
    h('div', { class: 'small muted' }, '光谱 JSON 格式：[{"wl":450,"value":1}, …]，380–780nm')
  );
  return c;
}

function drawPolar(canvas: HTMLCanvasElement, sampler: IesSampler) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, cx = W / 2, cy = W / 2, R = W / 2 - 14;
  ctx.clearRect(0, 0, W, W);
  ctx.strokeStyle = '#2a3849';
  for (const rr of [0.33, 0.66, 1]) {
    ctx.beginPath(); ctx.arc(cx, cy, R * rr, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
  // IES 曲线：θ 0..90 向下为 +y，左右镜像
  ctx.strokeStyle = '#4ea1ff'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let side of [-1, 1]) {
    for (let i = 0; i <= 40; i++) {
      const theta = (i / 40) * (Math.PI / 2);
      const v = sampler.sample(theta, 0);
      const x = cx + side * Math.sin(theta) * R * v;
      const y = cy + Math.cos(theta) * R * v;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
  ctx.fillStyle = '#8fa1b5'; ctx.font = '10px system-ui';
  ctx.fillText('配光曲线', cx - 24, 12);
  void analyzeSpectrum;
}
