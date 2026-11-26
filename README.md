# 植物工厂补光布灯与冠层光分布系统

浏览器内运行的叶菜植物工厂补光设计工具：TypeScript + three.js 建模，WebGPU 计算着色器做光照/蒙特卡洛计算（无 WebGPU 时自动降级 CPU 参考引擎），方案持久化在 IndexedDB。

## 功能页面

| 页面 | 功能 |
|---|---|
| 车间建模 | 房间尺寸、墙面/反光膜/顶棚反射率；栽培架按层数、层高、架宽、架长、过道建模；three.js 3D 预览 |
| 灯具库 | 导入 IESNA LM-63 配光文件；每盏灯挂光谱分布（380–780nm），自动算红/蓝/白/远红比例、光子因子、PPF |
| 布灯方案 | 每层独立配置：灯具、灯条数量、间距、离冠层高度、开关时段、调光比例 |
| 冠层光分布 | 按光谱算 PPFD，48×48 冠层网格热力图，均匀度 min/mean、DLI、边缘 vs 中心对比、物理正确性验证 |
| 生长推演 | 按每日光积分 DLI 推 28 天株重（边缘/中心差异），时间轴拖动；远红光过量徒长模型；能耗电费与 kWh/kg |
| 方案对比 | 两套方案并排计算，关键指标、热力图（共用色标）、分层明细对比 |

## 光照物理模型

- **配光归一化**：IES 相对配光按立体角积分 L = ∫I_rel dΩ，光子强度 I_ph(θ,φ) = PPF·I_rel/L，保证 ∫I_ph dΩ = PPF
- **直接光**：灯条按 8 段线光源，每段 E = I_ph/r²·cosα；PPFD 单位 µmol/m²/s
- **一次反弹**：冠层截获功率 × 加权反射率（墙面/反光膜/顶棚）× 回流系数，均布为间接光
- **冠层遮挡**：程序化生菜（每株 10 片倾斜四边形叶），下层叶用余弦加权半球蒙特卡洛射线（GPU 64 条/CPU 32 条），空间网格 + 质心距离 + 方向三级剔除
- **DLI**：PPFD × 开灯小时 × 3600 / 10⁶（mol/m²/d）

## 正确性保证（最核心要求）

`scripts/test-physics.mts` 解析解对标，阈值 3%：

- 各向同性点光源 E = PPF/(2πh²)（IES 只覆盖下半球）
- 朗伯点光源 E = PPF/(πh²)
- 平方反比：距离 ×2 → PPFD ×1/4
- 配光归一化：半球立体角积分还原 PPF
- 线光源分段收敛（8 段 vs 32 段 < 1%）、短线光源→点光源极限

当前实测误差均 < 0.25%。冠层页内置同一验证面板，并支持 WebGPU/CPU 同方案交叉校验。

## 性能

`scripts/bench.mts`：4 排 × 8 层 = 32 层、128 条灯、12800 株的车间全冠层计算：

- CPU 参考引擎：约 6–8 s（目标 < 10 s）
- WebGPU 引擎：直接光 + 蒙特卡洛两个 compute pass，一次 dispatch，预期亚秒级（需支持 WebGPU 的浏览器，如 Chrome 113+）

## 运行

```bash
npm install
npm run dev        # 开发服务器
npm run build      # 类型检查 + 生产构建
npm run gen-samples  # 生成 samples/ 下的 IES、光谱、车间测试文件
node --import tsx scripts/test-physics.mts  # 或用 esbuild 打包后运行，见下
npx esbuild scripts/test-physics.mts --bundle --platform=node --format=esm --outfile=scripts/.t.mjs && node scripts/.t.mjs
npx esbuild scripts/bench.mts --bundle --platform=node --format=esm --outfile=scripts/.b.mjs && node scripts/.b.mjs
```

## 数据

全部数据存浏览器 IndexedDB（`plant-factory-lighting` 库，workshops/lamps/plans 三个 store），首次打开自动播种：3 款灯具（朗伯/蝙蝠翼/窄角，含一款高远红）、八层四排车间、基准布灯方案。

## 模型简化说明

- 反射只做一次反弹的工程近似，未做多次迭代辐射度
- 生长模型为经验模型（RUE、Wmax 为生菜量级参数），用于方案间相对比较，绝对产量需品种实测标定
- 植株形态为程序化四边形叶，未做真实网格曲面
