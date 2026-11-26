// jsdom 端到端冒烟测试：验证状态初始化、IndexedDB 持久化、各页面渲染、CPU 引擎全链路
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

// 极简 IndexedDB 内存桩
const clone = (v) => JSON.parse(JSON.stringify(v));
class FakeStore {
  map = new Map();
  _req(value) { return { result: value, onsuccess: null, onerror: null, error: null }; }
  put(value) {
    const r = this._req(undefined); this.map.set(value.id, clone(value));
    queueMicrotask(() => r.onsuccess?.()); return r;
  }
  get(id) { const r = this._req(clone(this.map.get(id))); queueMicrotask(() => r.onsuccess?.()); return r; }
  getAll() { const r = this._req([...this.map.values()].map(clone)); queueMicrotask(() => r.onsuccess?.()); return r; }
  delete(id) { const r = this._req(undefined); this.map.delete(id); queueMicrotask(() => r.onsuccess?.()); return r; }
}
class FakeDB {
  stores = new Map();
  objectStoreNames = { contains: (n) => this.stores.has(n) };
  createObjectStore(n) { const s = new FakeStore(); this.stores.set(n, s); return s; }
  transaction(n) { return { objectStore: (name) => this.stores.get(name) }; }
}
class FakeIDB {
  db = new FakeDB();
  open() {
    const r = { result: this.db, onsuccess: null, onerror: null, onupgradeneeded: null, error: null };
    queueMicrotask(() => { r.onupgradeneeded?.(); r.onsuccess?.(); });
    return r;
  }
}

const dom = new JSDOM(readFileSync(join(ROOT, 'index.html'), 'utf8'), {
  url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.location = window.location;
globalThis.history = window.history;
globalThis.indexedDB = new FakeIDB();
globalThis.addEventListener = window.addEventListener.bind(window);
globalThis.removeEventListener = window.removeEventListener.bind(window);
globalThis.dispatchEvent = window.dispatchEvent.bind(window);
try { Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true }); } catch { /* Node 22 内置只读 navigator */ }
globalThis.HTMLElement = window.HTMLElement;
globalThis.HTMLInputElement = window.HTMLInputElement;
globalThis.HTMLSelectElement = window.HTMLSelectElement;
globalThis.HTMLCanvasElement = window.HTMLCanvasElement;
globalThis.Event = window.Event;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.indexedDB = globalThis.indexedDB;
window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
// canvas 2D / WebGL 打桩（组件只在 rAF 中调用，给空实现即可）
window.HTMLCanvasElement.prototype.getContext = function () {
  return new Proxy({}, { get: (t, p) => {
    if (p === 'createImageData') return () => ({ data: new Uint8ClampedArray(4) });
    if (p === 'measureText') return () => ({ width: 0 });
    return typeof p === 'string' ? () => {} : undefined;
  } });
};
window.structuredClone = globalThis.structuredClone;
window.confirm = () => true;

let failures = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
};

// 拦截 three.js（jsdom 无 WebGL），viewer 模块用桩替代
const viewerStub = join(HERE, '.viewer-stub.mjs').replace(/\\/g, '/');
const { createServer } = await import('vite');
const server = await createServer({
  root: ROOT, server: { middlewareMode: true }, logLevel: 'silent',
  resolve: {
    alias: [
      { find: '../ui/viewer', replacement: viewerStub },
      { find: '../../ui/viewer', replacement: viewerStub }
    ]
  }
});
await server.ssrLoadModule('/src/main.ts').catch((e) => {
  console.error('启动失败：', e); failures++;
});

await new Promise((r) => setTimeout(r, 300));
const { store } = await server.ssrLoadModule('/src/state.ts');

check('种子数据：3 款灯具', store.state.lamps.length === 3, `${store.state.lamps.length} 款`);
check('种子数据：八层车间', store.state.workshops[0]?.racks[0]?.tiers === 8);
check('种子数据：默认方案', store.state.plans.length === 1);
check('默认路由渲染车间页', !!document.querySelector('h2')?.textContent.includes('车间建模'));
check('3D 查看器容器存在（已打桩）', !!document.querySelector('.canvas-wrap'));

// 各页面渲染冒烟
const pages = [
  ['#/lamps', '灯具库'], ['#/layout', '布灯方案'], ['#/canopy', '冠层光分布'],
  ['#/growth', '生长推演'], ['#/compare', '方案对比']
];
for (const [hash, title] of pages) {
  window.location.hash = hash;
  window.dispatchEvent(new window.Event('hashchange'));
  await new Promise((r) => setTimeout(r, 50));
  const text = document.getElementById('page-root')?.textContent ?? '';
  check(`页面渲染：${title}`, text.includes(title), `卡片数 ${document.querySelectorAll('#page-root .card').length}`);
}

// IndexedDB 持久化
const { Store } = await server.ssrLoadModule('/src/core/db.ts');
const lampsAfter = await Store.listLamps();
check('IndexedDB 持久化灯具', lampsAfter.length === 3);

// 全链路 CPU 计算
window.location.hash = '#/canopy';
window.dispatchEvent(new window.Event('hashchange'));
await new Promise((r) => setTimeout(r, 50));
const { runLighting } = await server.ssrLoadModule('/src/core/runner.ts');
const t0 = performance.now();
const result = await runLighting(store.workshop, store.plan, store.lampMap(), { engine: 'cpu' });
const ms = performance.now() - t0;
check('八层车间 CPU 全冠层计算完成', result.tiers.length === 32, `${result.tiers.length} 层`);
// 注意：SSR+jsdom 环境有跨模块/Proxy 开销，绝对性能以 `node scripts/bench.mjs`（esbuild 直跑）为准
console.log(`  （SSR 环境耗时 ${ms.toFixed(0)} ms，仅作功能验证；生产性能见 bench 脚本）`);
check('PPFD 量级合理（100–1500）', result.tiers[0].mean > 100 && result.tiers[0].mean < 1500,
  `首层均值 ${result.tiers[0].mean.toFixed(1)}`);
check('均匀度在 0–1 之间', result.tiers.every((t) => t.uniformity > 0 && t.uniformity <= 1));
check('蒙特卡洛下层叶有值', result.tiers[0].plantLower.every((v) => v >= 0 && isFinite(v)));
check('DLI 为正且有限', result.tiers.every((t) => isFinite(t.dli) && t.dli > 0));

// 生长 + 能耗
const { simulateGrowth, computeEnergy } = await server.ssrLoadModule('/src/core/growth.ts');
const growth = simulateGrowth(result, store.plan, store.lampMap());
const energy = computeEnergy(result, store.plan, store.lampMap(), growth, store.workshop.racks.length);
check('生长推演 28 天', growth.days.length === 28);
check('末天株重 > 移栽苗', growth.days.at(-1).weights[0] > 0.8,
  `${growth.days.at(-1).weights[0].toFixed(1)} g`);
check('能耗 kWh/kg 为正', energy.kwhPerKg > 0, `${energy.kwhPerKg.toFixed(2)} kWh/kg`);
check('日耗电与装机功率一致量级', energy.kwhPerDay > 0 && energy.installedW > 1000);

// 方案对比数据
const plan2 = structuredClone(store.plan);
plan2.id = 'plan_test_b'; plan2.name = '对比方案';
plan2.defaultTier.barCount = 6;
await store.addPlan(plan2);
check('新增方案成功', store.state.plans.length === 2);

await server.close();
console.log(failures === 0 ? '\n冒烟测试全部通过' : `\n${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
