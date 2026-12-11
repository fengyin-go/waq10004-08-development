# 生态监测台

生态监测站记录野外样方数据，沿样线核对比对植被覆盖与物种分布。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 监测样地 | `plot` | 监测样地 | 样地编号、样地类型、所在区域 |
| 植被样方 | `quadrat` | 植被样方 | 样方编号、植被类型、盖度 |
| 土壤剖面 | `soil` | 土壤剖面 | 剖面编号、土层深度、土壤类型 |
| 水样记录 | `watersample` | 水样记录 | 采样点编号、pH值、溶解氧 |
| 空气质量 | `airquality` | 空气质量 | 监测站点、污染物、浓度值 |
| 动物观测 | `wildlife` | 动物观测 | 物种名称、个体数量、活动类型 |
| 物候记录 | `phenology` | 物候记录 | 物种名称、物候阶段、记录日期 |
| 冠层覆盖 | `canopy` | 冠层覆盖 | 观测点编号、覆盖类型、郁闭度 |
| 凋落物 | `litter` | 凋落物 | 收集器编号、干重、收集日期 |
| 根系采样 | `root` | 根系采样 | 采样深度、根生物量、采样日期 |
| 昆虫诱捕 | `insect` | 昆虫诱捕 | 诱捕器编号、诱捕方式、捕获数量 |
| 鸟类调查 | `bird` | 鸟类调查 | 调查样线、鸟种名称、遇见数量 |
| 两栖调查 | `amphibian` | 两栖调查 | 调查水体、物种名称、数量统计 |
| 栖息地评估 | `habitat` | 栖息地评估 | 评估区域、栖息地类型、质量等级 |
| 干扰记录 | `disturbance` | 干扰记录 | 干扰类型、影响面积、发生日期 |
| 恢复样地 | `restoration` | 恢复样地 | 恢复措施、实施年份、覆盖面积 |
| 碳储量 | `carbon` | 碳储量 | 碳库类型、碳密度、估算方法 |
| 年度汇总 | `summary` | 年度汇总 | 汇总年份、监测指标、汇总人员 |

## 空气质量站点日复核与年度汇总采用

空气质量模块在通用工作台之上提供专用页面 `src/views/AirQualityView.vue` 与 `src/views/SummaryView.vue`：

- **试验阈值 75**（`src/domain/airquality.ts` 的 `TRIAL_THRESHOLD`）：浓度恰好 `= 75` 判**临界**，留在临界记录、不进异常采用单；`> 75` 判**超标（异常）**，复核确认后按「同一监测站点 + 同一污染物 + 同一采样时段」生成**异常采用单**（带受理凭据，单号/凭据号对同一口径稳定）。
- 点击行内「确认记录」只打开 `data-testid="anomaly-review"` 的异常复核弹窗（判级为纯计算，打开时不写盘、不重建 3000 行大表）；弹窗内「确认复核并形成异常采用单」才落状态与台账。
- 年度汇总页 `#/summary` 的「异常采用单办理」逐单提供 `办理本轮采用`（`data-testid="process-adoption-<单号>"`）。同一轮重复办理幂等，只更新核对次数，异常量按口径实时核算，不把 localStorage 里的历史异常量与新轮时段混加。
- **晚到补报对账**：同口径的迟到/补报读数（如东湾原 76 已受理、现场补报已核实 75）会与已受理采用单对应，冲突值登记为 `待核更正`；「办理本轮采用」仍依据有受理凭据的原读数（76），采用单保持「已受理 · 未结案」。只有在更正区显式「采纳更正」才会按 75 临界结案原件；「维持原据」则驳回更正。
- **缺测时段**自动进入补测交办，`转给采样员补办` 生成交办凭据（`data-testid="retask-assign-<交办单号>"`）；其他站点的有效日异常采用单可独立办理。
- 台账持久化在 `eco-monitor:air-workflow-v1`（采用单、更正、补测交办），读数仍以 `eco-monitor:entries` 中的空气质量记录为唯一来源；数据集整体替换后旧口径台账自动清理。
- 3000+ 行历史下表体使用 `content-visibility: auto`、限定滚动视口、`v-memo` 行缓存，并把复核弹窗拆为独立子组件 + 模块级 UI store，保证点开复核后计时任务快速得到处理。
- 规则的纯逻辑与端到端对账见 `frontend/tests/air-review.test.ts`（`npm test`）。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `eco-monitor:entries` 这一项，或调用 `resetModule(模块)`。
