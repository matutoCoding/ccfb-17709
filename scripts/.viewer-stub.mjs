// jsdom 测试用 three.js 查看器桩：保留相同接口，跳过 WebGL
export class WorkshopViewer {
  canvas;
  constructor(canvas) { this.canvas = canvas; }
  render() {}
  resize() {}
  dispose() {}
}
