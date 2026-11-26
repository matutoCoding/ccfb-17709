// 轻量 DOM 辅助与可视化组件

type ElAttrs = Record<string, string | number | boolean | undefined | EventListenerOrEventListenerObject>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: ElAttrs = {}, ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      el.className = String(v);
    } else if (k === 'style' && typeof v === 'object') {
      Object.assign(el.style, v);
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    if (c === null) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function clear(el: HTMLElement) { while (el.firstChild) el.removeChild(el.firstChild); }

export function field(label: string, input: HTMLElement, hint?: string) {
  return h('label', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    input,
    hint ? h('span', { class: 'field-hint' }, hint) : h('span')
  );
}

export function numInput(value: number, step = 1, min?: number, max?: number) {
  const i = h('input', { type: 'number', step, value } as any);
  if (min !== undefined) i.min = String(min);
  if (max !== undefined) i.max = String(max);
  return i;
}

export function card(title: string, ...body: (Node | string)[]) {
  return h('section', { class: 'card' },
    h('h3', {}, title),
    h('div', { class: 'card-body' }, ...body)
  );
}

export function badge(text: string, tone: 'ok' | 'warn' | 'info' = 'info') {
  return h('span', { class: `badge badge-${tone}` }, text);
}

/** PPFD 热力图色带：蓝→青→绿→黄→红 */
export function heatColor(t: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0.0, [30, 60, 160]],
    [0.25, [40, 160, 200]],
    [0.5, [60, 190, 90]],
    [0.75, [240, 200, 40]],
    [1.0, [220, 50, 40]]
  ];
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < stops.length; i++) {
    if (x <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (x - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * f),
        Math.round(c0[1] + (c1[1] - c0[1]) * f),
        Math.round(c0[2] + (c1[2] - c0[2]) * f)
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export function heatCss(t: number): string {
  const [r, g, b] = heatColor(t);
  return `rgb(${r},${g},${b})`;
}

/** 把 PPFD 网格画到 canvas（冠层俯视图热力图） */
export function drawHeatmap(
  canvas: HTMLCanvasElement,
  data: Float32Array, gw: number, gd: number,
  opts: { min?: number; max?: number; showScale?: boolean } = {}
) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height;
  const min = opts.min ?? Math.min(...data);
  const max = opts.max ?? Math.max(...data);
  const img = ctx.createImageData(gw, gd);
  for (let j = 0; j < gd; j++) {
    for (let i = 0; i < gw; i++) {
      const v = data[j * gw + i];
      const t = max > min ? (v - min) / (max - min) : 0.5;
      const [r, g, b] = heatColor(t);
      const o = ((gd - 1 - j) * gw + i) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  ctx.imageSmoothingEnabled = true;
  const tmp = document.createElement('canvas');
  tmp.width = gw; tmp.height = gd;
  tmp.getContext('2d')!.putImageData(img, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(tmp, 0, 0, W, H);

  if (opts.showScale !== false) {
    const sw = 14, sh = H - 20, sx = W - 26, sy = 10;
    for (let y = 0; y < sh; y++) {
      const t = 1 - y / sh;
      ctx.fillStyle = heatCss(t);
      ctx.fillRect(sx, sy + y, sw, 1.5);
    }
    ctx.fillStyle = '#dfe6ee';
    ctx.font = '11px system-ui';
    ctx.fillText(max.toFixed(0), sx - 4, sy + 10);
    ctx.fillText(min.toFixed(0), sx - 4, sy + sh + 4);
    ctx.save();
    ctx.translate(sx - 12, sy + sh / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('PPFD', -14, 0);
    ctx.restore();
  }
}

/** 光谱曲线 canvas */
export function drawSpectrum(canvas: HTMLCanvasElement, sp: { wl: number; value: number }[]) {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const maxV = Math.max(...sp.map((p) => p.value));
  const xOf = (wl: number) => ((wl - 380) / 400) * W;
  const yOf = (v: number) => H - 6 - (v / maxV) * (H - 14);

  // 可见光底色
  for (let wl = 380; wl < 780; wl += 4) {
    ctx.fillStyle = wlColor(wl, 0.18);
    ctx.fillRect(xOf(wl), 0, xOf(wl + 4) - xOf(wl) + 1, H);
  }
  ctx.strokeStyle = '#e8edf3';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  sp.forEach((p, i) => {
    const x = xOf(p.wl), y = yOf(p.value);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.fillStyle = '#9fb0c0';
  ctx.font = '10px system-ui';
  ctx.fillText('400', xOf(400), H - 1);
  ctx.fillText('500', xOf(500), H - 1);
  ctx.fillText('600', xOf(600), H - 1);
  ctx.fillText('700', xOf(700), H - 1);
  ctx.fillText('780 nm', xOf(760), H - 1);
}

export function wlColor(wl: number, alpha = 1): string {
  let r = 0, g = 0, b = 0;
  if (wl < 440) { r = -(wl - 440) / 60; g = 0; b = 1; }
  else if (wl < 490) { r = 0; g = (wl - 440) / 50; b = 1; }
  else if (wl < 510) { r = 0; g = 1; b = -(wl - 510) / 20; }
  else if (wl < 580) { r = (wl - 510) / 70; g = 1; b = 0; }
  else if (wl < 645) { r = 1; g = -(wl - 645) / 65; b = 0; }
  else { r = 1; g = 0; b = 0; }
  return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${alpha})`;
}

export function toast(msg: string, tone: 'ok' | 'err' = 'ok') {
  const t = h('div', { class: `toast toast-${tone}` }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
}

export function pct(v: number, d = 1) { return (v * 100).toFixed(d) + '%'; }
