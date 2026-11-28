# 云笔项目复刻（三层交付）

> 来源：`https://aixiaoshuojia.cn` 前端 bundle 静态分析（6.3MB）+ 只读 API 勘察（3.2MB）
> 提取日期：2026-11-25 ~ 2026-11-26 · ZCode
> **授权边界**：用户明确「云笔登录后不能动现有项目；测试项目是『超神学院：我的基因是底层操作系统』，
> 另外两个项目不能动」。全程只读 GET，未触发任何生成或写入。

## 交付物结构

```
docs/research/yunbi/
├── README.md                  ← 本文件（三层导航 + 复刻边界）
├── prompts/                   ← 第一层：提示词资产库（26 个模块文件 + 索引）
│   ├── README.md              32 模块全表 + 提取可信度 A/B/C 分级
│   └── *.md                   各模块提示词原文
├── contracts.md               ← 第二层：数据契约（TS 接口 + 9 条可抄原则）
├── frontend-design-spec.md    ← 第三层：前端设计规范（33 抽屉 + 四态 + 11 步三件套）
└── runtime-flow.md            ← 运行时事实：触发/协议/解析/保存 API/状态机（2026-11-29 实测）
```

## 三层各自的定位

| 层 | 内容 | 复刻程度 | 用途 |
| --- | --- | --- | --- |
| **一、提示词资产库** | 32 个上下文模块的实际 prompt 文本 | **✅ 26 个逐字还原**（A/B 级），6 个是代码生成 | 直接参考/改写后用于本仓 |
| **二、数据契约** | 36 字段章节蓝图 / 11 步 schema / 协议行 / 时间线编码 | **✅ 完整**（来自真实 API 响应） | 本仓可直接定义接口 |
| **三、前端设计规范** | 33 抽屉 / 六档宽度 / 生成四态 / 进度文案 / 引导三件套 | **✅ 设计决策完整**，代码不可复刻 | 照此实现，不复制代码 |

## 一、提示词资产库（核心）

**云笔最值得拿的东西。** 它把正文生成拆成 32 个可开关模块：

| 模式 | 模块数 | 合计 tokens |
| --- | ---: | ---: |
| 普通 | 30 | **23250** |
| 专注 | 7 | 3750 |

专注模式强制保留「衔接三件套 + 动笔提醒」——**文采可省，衔接不能省**。

**最有价值的 5 个模块**：

| 模块 | tokens | 价值 |
| --- | ---: | --- |
| 叙事铁律（1-9） | 3000 | 10 条铁律全文，每条对应一个具体 AI 病灶 |
| 文笔技法（四层） | 2000 | 骨架/调色/构图/风格四层工具箱 |
| 优先级体系（L0-L3） | 400 | 规则冲突时的仲裁依据 |
| 协议行输出 | 1500 | CR/CI/NE/BT，省一次 distill LLM 调用 |
| 动笔前提醒 | 300 | 「默念三遍」+ 否定对比禁令，放 prompt 末尾 |

详见 [`prompts/README.md`](./prompts/README.md)。

## 二、数据契约

**核心洞察**：章节大纲不是笔记，是 **36 字段的施工图**。

包含：
- 36 字段章节蓝图（TS 接口，含摘要固定格式）
- 11 步探讨模式 schema（含依赖链：情节脉络依赖前 9 步全部）
- 协议行 CR/CI/NE/BT 字段约定 + 解析函数
- 时间线整数排序编码（`公元纪年-2-4-15` → `10002041500`）

**9 条可直接抄的设计原则**详见 [`contracts.md`](./contracts.md) §三。

## 三、前端设计规范

| 发现 | 说明 |
| --- | --- |
| 33 个抽屉面板 | 一切编辑在右侧抽屉完成，不跳页 |
| 六档宽度语义 | 560 管理 / 520 主数据 / 480 辅助 / 450 只读 / 420 编辑 / 380 轻详情 / 320 助手 |
| 生成结果四态 | 生成中 / **待确认** / 失败 / 已取消 |
| 进度文案暴露内部步骤 | 「正在加载主角事件线」而非「加载中」 |
| 11 步三件套 | 引导说明 + 输入占位 + 快速想法 |

详见 [`frontend-design-spec.md`](./frontend-design-spec.md)。

## 复刻边界（必须说清）

### ✅ 可以复刻

- 所有字符串常量（提示词、UI 文案、配置表）
- 数据结构与 API 契约
- 逻辑流程（读压缩代码的语义）
- 设计决策（宽度档位、四态、文案策略）

### ❌ 不能复刻

| 内容 | 原因 |
| --- | --- |
| Vue 组件源码 | bundle 是 webpack 压缩产物，变量名 `Te`/`ue`/`Ve` 大量重名，结构信息已丢失 |
| 后端业务逻辑 | 服务端执行（蒸馏调度、状态机、事务），前端只发请求收结果 |
| 数据库表结构 | 只能从 API 响应形状反推，看不到 DDL |
| Few-shot 示例原文 | 70KB prompt 里的大段示例故事未逐字提取 |
| 密钥与计费 | 后端管理 |

**能复刻的是设计，不是代码。**

## 与本仓的交叉验证（重要）

抄云笔提示词时**必须对照实测数据**，它的数值型约束有几处是错的：

| 云笔规定 | 实测（139 段真人网文） | 处置 |
| --- | --- | --- |
| 铁律 9：长句 ≥36 字占 10–20% | ≥35 字占 **39.13%**（P25 26.98） | ❌ 改为 ≥25% |
| 省略号禁止 | 中位 **2.38/千字**，真人在用 | ❌ 不禁 |
| 对话 ≥50% | 引号 18.53/千字，非 50% | ❌ 不采用该数值 |
| 口语词要多 | 1.17/千字，很克制 | 本仓 1.44 已达标 |

依据：`docs/audits/2026-11-25-zhuque-criteria-correction.md`

**云笔自己的产物也过不了朱雀**：项目 6153 全 10 章 softmax 0.9999。
它的价值在「人读着像人写」的技法设计，不在「过检测」。

## 已落地的部分

| 云笔设计 | 本仓落地 | commit |
| --- | --- | --- |
| L0-L3 优先级仲裁 | `engine/prompts/priority-system.ts` | `39270235` |
| 后章约束 | `nextChapterHook` 变量 + V2/V4 模板 | `39270235` |
| 抽屉宽度六档 | `--nw-drawer-*` + `.nw-drawer--*` | `d8210792` |
| 生成待确认（引擎） | `BodyWriteRequest.requireConfirm` | `d8210792` |
| 朱雀检测接入知识库 | `engine/zhuque-detector.ts` | `e5b8d64f` |
| T1-T8 优化模板（温度分档/预算计量/协议行/批注/待确认/预设/步骤门禁） | `shared/ai-task-profile.ts` 等 | 见 `docs/templates/yunbi-optimization-template.md` |
| **蒸馏回流（18 项中的 11 项 + 双向补写 + T 行链式）** | `shared/distill-contract.ts`、`shared/timeline-chain.ts` | `30ea0f66` |
| **蒸馏回流切片2（跨章聚合 + 一键应用 + 自动触发）** | `shared/timeline-ledger.ts`、`shared/distill-apply.ts`、`engine/distill-apply-service.ts`、`engine/distill-auto.ts` | `607d8248` + `17c63259` |
| **蒸馏回流切片3（E2E + 时间轴体检 UI + 大纲承接应用）** | `scripts/distill-e2e-probe.mjs`、`services/timeline-chain-service.ts`、`ui/project-health-modal.ts` | `e5db287a` |
| **蒸馏回流切片4（云笔运行时协议 v2 + 权威回写）** | `shared/distill-protocol.ts`、`engine/distill-backflow-{plan,service}.ts` | `78de9fb4` |
| **蒸馏回流切片5（状态机 + 过时检测 + 批量队列 + 体检状态）** | `shared/distill-state.ts`、`shared/distill-status.ts`、`engine/distill-batch-service.ts` | `fed9ea4c` |
| **蒸馏回流切片6（CR 直接回写 / DL 接 TTS / 批量 writeback）** | `engine/distill-backflow-service.ts`、`ui/tts/tts-player.ts`、`ui/command-ui-executor.ts` | `b0cbf266` |
| **切片7（GEO 地图消费链 + SC 到访 + 章节状态镜像）** | `shared/scene-visits.ts`、`ui/world-map-modal.ts`、`shared/frontmatter-schema.ts` | `9f5930b0` |
| **切片8（11 步开书探讨 + 待确认正文 + 自动爽约 + 地图网络/图片/计划到访）** | `shared/opening-explore.ts`、`ui/opening-explore-modal.ts`、`engine/pending-body-service.ts`、`engine/scene-visit-sync.ts`、`engine/promise-ledger.ts`、`engine/image-generation-service.ts` | `80b36cbd` |
| **切片9（写作仓 UI 复核 + 右侧抽屉 + 主工作台入口）** | `ui/components/side-drawer.ts`、`ui/home-view.ts`、`domains/long/tool-catalog.ts`、`styles-src/48-side-drawer-and-workbench.css` | `e08b480d` |

## 未落地的部分

见 `docs/templates/yunbi-optimization-template.md`（T1-T8 八个模板，含代码）。

~~优先级最高的是 T1 温度分档~~ —— T1-T8 已全部落地；T9（蒸馏回流）切片1 已完成（`30ea0f66`）。

### 蒸馏回流落地状态（T9，任务板 ZC-20261128-01）

| 云笔 18 项 | 本仓承担方 | 状态 |
|---|---|---|
| C/EL/T/CF/M/K/G/L/W/OP/PH（11 项） | `shared/distill-contract.ts` | ✅ 切片1 |
| CR/CI/BT/NE（关系/物品/境界/新实体） | `shared/protocol-lines.ts`（既有） | ✅ 已上线 |
| 出场角色 / 角色经历 | `analysis-report-engine` 实体提取（既有） | ✅ 已上线 |

**切片2 已补齐**：

1. **时间轴跨章聚合**：正文落盘时把本章 T 行登记到 `04-项目总控/剧情记忆/时间轴链.json`，再把「历史章 + 本章」一起跑链式校验——`backwards`（时间倒退）与 `mechanical-advance`（连续每章 +1 天）此前因只有单章数据而永不触发，现在可实际报出；重写同章幂等覆盖。
2. **待确认清单一键应用**：落盘时额外生成机器侧车 `<正文>.蒸馏回流.json`；命令「🧬 应用蒸馏回流」读取侧车，把 C/EL/T/CF/M/K/G/L/W 写入 `剧情记忆/第N章_摘要.md` 的 `NW-DISTILL` 受管块，PH/OP 回填相邻章摘要（目标摘要不存在时跳过）；重复应用幂等，结算重写摘要保留受管块。只写派生记忆，不碰权威数据表。
3. **流水线自动触发**：`distillBackflowMode` 新增 `auto`——正文完整落盘且本章还没有侧车时，另调一次蒸馏（约 1 次调用/章）；模型没产出 C/EL 行则跳过，失败不影响正文。默认仍是 `parse`（零额外 token）。

**切片3 已补齐（2026-11-29）**：

1. **端到端探针**：`scripts/distill-e2e-probe.mjs` 在开发 vault 用独立 Obsidian 实例跑真实插件——侧车 → 一键应用命令 → 摘要受管块 → `ctxManager.gatherChapterDigests`（下一章提示词数据源）→ 相邻章大纲/信息规划补写 → 体检 UI；10/10 通过（零 AI token；auto 模型调用由单测/check:func 覆盖）。
2. **时间轴体检 UI**：项目体检新增「🧬 时间轴链」区块，展示 `backwards` / `mechanical-advance` / `reversed-span`，可打开 `时间轴链.json` 核对原始记录（`services/timeline-chain-service.ts`）。
3. **大纲承接应用**：PH/OP 除摘要外，还追加到相邻章 `_大纲摘要.md`（章尾悬念/章首承接）与 `_信息规划.md`（章末钩子/开头承接）的受管块；目标文件不存在则跳过，重复应用幂等。

**切片4 已补齐（2026-11-29，按实际云笔运行链路）**：

1. **协议 v2**：`shared/distill-protocol.ts` 实现云笔运行时全协议（SC/EL/PE/PI/CR/CF/T/OL/EI/OLU/DT/DL）+ `[蒸馏完毕]` 哨兵 + 截断检测 + 最低有效校验（SC+EL）。提示词采用运行时同构上下文（项目背景/历法/角色名册/前章场景/正文/活跃 OL 清单）。
2. **权威回写**：`engine/distill-backflow-plan.ts` + `engine/distill-backflow-service.ts` 把协议结果映射到本仓数据——人物卡 `已知信息/伤势/持有物品/当前位置/当前情绪`（带章名追加/去重）、承诺账本（OL 新增/OLU 按 ID 改状态）、时间线看板（DT/T 追加）；CR 只进「关系变更待确认」队列，不直接改权威关系数值。
3. **模式**：`distillBackflowMode` 新增 `writeback`——正文后自动蒸馏并回写权威数据；默认仍是 `parse`（待确认）。一键应用命令对 v2 侧车会同时写摘要与权威数据。

E2E 探针扩展为 15 项：v1 清单/相邻章补写 + v2 摘要/人物/承诺/时间线 + 体检 UI，全部通过（零 AI token）。

**切片5 已补齐（2026-11-29，闭环状态机）**：

1. **章节级蒸馏状态**：正文同目录 `.蒸馏状态.json` 记录 `status`（pending/processing/done/failed）、`bodyHash`、模型、协议版本、失败原因；正文哈希剥离 frontmatter，自动蒸馏与批量扫描同口径。
2. **过时检测**：正文变化后状态与结果侧车不再直接删除（v2 侧车由自动蒸馏产生），由哈希比对判 `stale`；v1 内嵌蒸馏侧车仍按旧逻辑清理。
3. **批量队列**：命令「🧬 批量蒸馏」扫描缺失/过时/失败章节，确认后逐章执行（约 2k tokens/章），可取消；失败只写状态不改正文。
4. **体检可见**：项目体检新增「🧬 蒸馏状态」区块（完成/缺失/过时/失败/进行中）。

**切片6 已补齐（2026-11-29，去掉过度保守）**：

1. **CR 直接回写**：协议 CR 行不再只进待确认队列——定性描述映射 `trust/attraction/fear/resentment/dependence` 小增量，写入 `01-世界架构/关系状态.md`（未命中关键词的显式关系变化给 `trust+1` 兜底），带章名历史与幂等。
2. **DL 接 TTS**：TTS 朗读章节时读取蒸馏侧车 `DL列表`，按锚点识别每句说话人；有多音色时轮换音色，桌面端无音色清单时用音高（±0.12）区分，播放条显示当前说话人。
3. **批量 writeback**：`distillBackflowMode=writeback` 时，批量蒸馏完成后自动对成功章节执行摘要+权威数据回写（单章失败不阻断其余章节）。

E2E 探针扩展为 16 项（新增关系状态直接回写断言）。

**切片7 已补齐（2026-11-29，云笔 GEO 地图消费链）**：

1. **地图数据/展示**：`ui/world-map-modal.ts` 按地点卡 `所在世界/区域` 组层级树（世界→区域→城市→地点），显示类型/重要度/到访徽标/详情，选中可打开地点卡或进入既有「生成地点」。
2. **SC → 到访**：`shared/scene-visits.ts` 从协议 SC 场景中取 `主角是否在场=1` 的地点，写 `04-项目总控/剧情记忆/场景到访.json`（dedupe/章号/来源），对齐云笔 `来源=distill/状态=已来过`。
3. **消费**：正文生成时把「地图到访」摘要并入 `allLocs`（只取当前章之前的实际到访），约束空间连续性。
4. **章节状态镜像**：`.蒸馏状态.json` 同步写入章节 frontmatter `蒸馏状态/蒸馏时间/正文快照哈希/蒸馏失败原因`，属性面板可见。

E2E 探针扩展为 19 项（新增场景到访回写 + 世界地图层级/到访 UI）。

**切片8 已补齐（2026-11-29，写作闭环缺口）**：

1. **outline 计划到访**：`engine/scene-visit-sync.ts` 扫描 `步骤结果/**/*_Scene展开.md` 的 `location:` / `characters:` 行，写 `来源=outline / 状态=planned`；Scene展开落盘增量刷新本章，地图打开时全量重建（outline 是派生数据，按全量替换避免残留旧计划）。
2. **地图展示补全**：`ui/world-map-layout.ts` 提供 SVG 径向网络布局（树/网络切换、缩放）；详情显示计划/实际到访、在场人物、地点卡正文关联要素、别名解析、主要居民/势力、地理特征、地图图片（本地图片上传/展示；`engine/image-generation-service.ts` 支持 OpenAI 兼容 `/images/generations` AI 生图，图片模型需在设置里显式配置）。
3. **待确认正文出口**：`engine/pending-body-service.ts` 扫描 `.pending/`（点目录走 `adapter.list`），命令 `novel-writer-pending-bodies` 提供预览 + 采用/弃用；采用走 `BodyWriter.adoptPending`。
4. **11 步开书探讨**：`shared/opening-explore.ts` + `ui/opening-explore-modal.ts`，每步引导说明/输入占位/三条快速想法；情节脉络依赖前 9 步；答案写入 `01-世界架构/设定库.md` 受管块，自动进入 settingLib 上下文。
5. **承诺账本生命周期**：新增 `截止章/优先级` 列（旧 9 列兼容）；蒸馏回写后按当前章自动把过截止章未兑现项置 `expired`（爽约），不再进入待兑现 prompt。
6. **注意力 sandwich 底部**：正文内置模板 user prompt 末尾统一追加「动笔前最后核对」三条（顶部 L0-L3 保持），自定义模板不覆盖。

E2E 探针扩展为 26 项（新增计划到访生成、网络布局、AI 生图入口、开书探讨写入设定库、待确认正文弃用）。

**切片9 已补齐（2026-11-29，写作仓真实界面复核）**：

1. **入口补齐**：开书探讨/世界地图/待确认正文进入长篇快捷工具目录；项目空态与主页 CTA 不再只到命令面板，「新建长篇」直接进入创建项目流程。
2. **右侧抽屉**：`ui/components/side-drawer.ts::prepareSideDrawer` 统一 520px（地图 720px）全高侧抽屉，同一窗口只保留一个；新建项目、脑洞构思、黄金开篇、开书探讨、地图、待确认正文复用 Obsidian Modal 生命周期与未保存守卫。
3. **开书探讨布局**：改为横向步骤流 + 单步引导区 + 快速想法卡 + 大输入区，避免居中双栏挤压。
4. **地图交互**：网络图支持滚轮缩放、节点拖动与连线同步；树/网络切换与右侧详情保留。
5. **视觉收敛**：主页只留任务中心/体检/设置，其余收进「更多工具」；主题描边降为弱色，新增工具图标走 Obsidian `setIcon`，不再新增 emoji 图标。

验证：写作仓只读截图复核（无项目空态）；开发 vault E2E 27/27（新增节点拖动、抽屉单实例回归）。
