import './styles.css';
import { h, clear } from './ui/components';
import { store } from './state';
import { isWebGpuAvailable } from './core/gpuEngine';
import { renderWorkshopPage } from './pages/workshop';
import { renderLampPage } from './pages/lamps';
import { renderLayoutPage } from './pages/layout';
import { renderCanopyPage } from './pages/canopy';
import { renderGrowthPage } from './pages/growth';
import { renderComparePage } from './pages/compare';

const ROUTES: Record<string, (root: HTMLElement) => void> = {
  '#/workshop': renderWorkshopPage,
  '#/lamps': renderLampPage,
  '#/layout': renderLayoutPage,
  '#/canopy': renderCanopyPage,
  '#/growth': renderGrowthPage,
  '#/compare': renderComparePage
};

function renderShell() {
  const app = document.getElementById('app')!;
  clear(app);
  const hash = location.hash || '#/workshop';
  const gpu = isWebGpuAvailable();
  const header = h('header', { class: 'topbar' },
    h('div', { class: 'logo' }, 'PlantLight ', h('span', {}, '植物工厂补光设计系统')),
    h('nav', { class: 'tabs' },
      ...[
        ['#/workshop', '车间建模'],
        ['#/lamps', '灯具库'],
        ['#/layout', '布灯方案'],
        ['#/canopy', '冠层光分布'],
        ['#/growth', '生长推演'],
        ['#/compare', '方案对比']
      ].map(([route, label]) =>
        h('a', { href: route, class: hash.startsWith(route) ? 'active' : '' }, label)
      )
    ),
    h('div', { class: 'spacer' }),
    h('span', { class: `engine-pill ${gpu ? 'gpu' : ''}`, title: gpu ? 'WebGPU 计算着色器可用' : 'WebGPU 不可用，使用 CPU 参考引擎' },
      gpu ? '⚡ WebGPU' : '🖥 CPU 模式')
  );
  const main = h('main', { id: 'page-root' });
  app.append(header, main);

  const page = ROUTES[hash.split('?')[0]] ?? renderWorkshopPage;
  page(main);
}

window.addEventListener('hashchange', renderShell);
store.subscribe(() => {
  // 数据变化后仅重渲染当前页（保留滚动位置由各页面自行处理）
  const root = document.getElementById('page-root');
  if (root) {
    const hash = location.hash || '#/workshop';
    const page = ROUTES[hash.split('?')[0]] ?? renderWorkshopPage;
    page(root);
  }
});

async function boot() {
  await store.init();
  if (!location.hash) location.hash = '#/workshop';
  renderShell();
}
boot();
