# 写作工作台首页（workbench-home）

> 状态：**实现完成，待验收**（2026-11-16；范围 A3 只做工作台首页，决策 B1/C1/D2/E1）
> 模块入口：`ui/home-view.ts`（创作主页，Ribbon 主入口）、`ui/full-writer/project-selector-controller.ts`（工作台首页「项目与章节」）、`ui/full-writer-view.ts`（工作台宿主）
> 目标（INDEX）：信息层级、空态引导、快捷入口可发现性

## 1. 现状盘点（2026-11-16）

### 1.0 范围澄清

INDEX 旧登记的代码入口是 `ui/full-writer-view.ts`，但实际有两个「首页」：

1. **创作主页**（`ui/home-view.ts`，235 行）：Ribbon 图标唯一入口，结构 = hero（8 个次级按钮）→ 开始创作（3 张模式卡）→ 下一步（1 张建议卡）→ 最近项目（≤6 行）。
2. **工作台首页**（`ui/full-writer/project-selector-controller.ts`，907 行；宿主 `full-writer-view.ts` 2515 行）：模式卡进入后的「📋 项目与章节」页，结构 = 左侧创作分类导航 + 项目卡片网格，右侧「项目概览 + 流程摘要 + 快捷工具」常驻面板。

### 1.1 实机结构（本 vault，0 项目）

**创作主页**：sections = 开始创作 / 下一步 / 最近项目；hero 按钮 8 个（任务中心、项目体检、资产总览、规划画布、设定实体图、用量账本、备份中心、首启引导）；模式卡 3 张（新建长篇小说 / 新建短篇小说 / 新建短剧剧本）；空态「下一步」卡给出 ✨ 导入示例项目 + 新建长篇。

**工作台首页**：分类导航 📖长篇小说0 / 📄短篇小说0 / 🎬剧本0；空态 hero（创建第一篇长篇小说 + 两个 CTA，文案完整）；右栏快捷按钮 17+ 个。**2026-11-16 时点前 15 个里含 3 个「（旧）」工具**（整章生成（旧）、自动写作器（旧）、批量写正文（旧））；这三条命令已于 2026-11-19 整链删除，见 `docs/planning/2026-11-19-legacy-modal-retirement.md` §八。

### 1.2 关键代码事实

- `home-view.ts renderRecent`：排序是「activeProject 优先 + 显示名 localeCompare」，**没有任何 lastOpened 记录**——「最近项目」实际是「按名称排序的前 6 个」。
- `home-view.ts renderNextStep`：有 key 有项目时永远输出「继续《项目》→ 打开创作流程」，目标取 activeProject 否则 `projects[0]`（字母序第一个），不读项目实际状态（向导是否完成、有无未写章节、任务是否在跑）。
- `home-view.ts renderModes`：短篇/剧本有项目时按钮文案是「进入短篇小说」，点击执行 `CommandIds.CREATE_SHORT` → `command-ui-executor.ts:261` 打开 **PreResearchModal（创建/定位表单）**。**现有短篇/剧本项目没有任何主页入口**。
- `project-selector-controller.ts renderRightPanel`：右栏 = 项目概览 + 流程摘要 + `renderQuickToolsPanel`（`getToolCatalogForMode` 的 groups）+ 被过滤动作提示；工具清单含「（旧）」工具，与现行工具同权重平铺。
- 项目卡动作常驻 7 个：🧙向导（或 📚前期调研）/ ✍️写作 / ✍️句级协同 / 全部章节 / ✏️重命名 / 🗑️删除。
- 空态引导（两处）现状良好：无项目时 hero + 分类文案 + 推荐 Agent 路径；无 key 时「下一步」直指去配置 API。这部分**不是**问题。

## 2. 问题清单

### P1

| 编号 | 现象 | 证据 | 影响 |
| --- | --- | --- | --- |
| H-01 | 「最近项目」不按最近排序 | `renderRecent` 仅字母序 + active 优先 | 用户每次都要在列表里找刚写的那本 |
| H-02 | hero 8 个等权按钮，信息层级失衡 | 实机 buttons 前 8 个全是次级工具 | 真正高频的「继续写作」与低频的「备份中心」视觉权重相同 |
| H-03 | 「下一步」是静态建议，不反映项目真实状态 | `renderNextStep` 只看 hasKey / projects.length | 向导没建完、章节写了一半的任务不会被告知 |
| H-04 | 短篇/剧本「进入」按钮实为创建表单，现有项目无入口 | `command-ui-executor.ts:260-265` | 短篇/剧本作者每次只能绕道工作台分类导航找旧项目 |
| W-01 | 右栏把 3 个「（旧）」工具当一等按钮 | 实机 rightButtons | 新用户困惑新旧差异，误点旧流程 |
| W-02 | 右栏 17+ 按钮平铺，无主操作卡 | `renderRightPanel` | 「继续写作这个项目」和「脑洞构思工坊」权重相同 |
| W-03 | 项目卡 7 个常驻动作，删除按钮裸露 | render() L455-512 | 误触删除（有确认框但仍高频暴露）；卡片拥挤 |

### P2

| 编号 | 现象 |
| --- | --- |
| H-05 | 最近项目行只有「打开」一种动作，不显示进度 |
| W-04 | 项目多时（>12）卡片网格无搜索/过滤 |
| W-05 | 「核心写作2▾ / 项目规划6▾」等下拉无 title 说明 |

### 明确不是问题（现状良好，不动）

- 两处空态 hero（无项目 / 无 key）文案与 CTA 完整；
- 工作台分类导航 + 计数徽章；
- tab 栏右端模型快速切换器；
- 项目卡进度条与「下一章待写」提示。

## 3. Brief（待确认）

### 3.1 目标

把两个首页从「平铺入口」升级为「以项目为中心」：进主页先看到「接着写什么」，工具按层级收纳。

### 3.2 范围（确认后实施）

1. **最近项目真排序（H-01）**：记录 `projectLastOpened`（settings 持久化，打开项目/章节时写入）；主页按此排序，无记录的排后面。
2. **「下一步」真实化（H-03）**：三态判定——向导未完成 → 继续向导；有未写章节 → 继续写第 N 章；有任务在跑 → 任务中心（带进度）。目标项目取 lastOpened 最新。
3. **短篇/剧本入口（H-04）**：模式卡有项目时改为「进入工作台 · 该分类」并自动选中该分类下的最近项目；无项目时保持新建表单。
4. **hero 分组（H-02）**：保留「任务中心（带在跑数）+ 项目体检」两个常驻，其余 6 个收进「更多工具 ⌄」下拉。
5. **右栏主操作卡（W-02）**：选中项目时顶部先渲染「继续写第 N 章 / 打开创作流程」主卡，快捷工具分组保持但收窄视觉权重。
6. **旧版工具收纳（W-01）**：「（旧）」工具折进右栏底部「旧版工具」可展开分组，默认收起。（**2026-11-19 起该分组已删除**：3 条旧命令被整链移除，目录里不再有「（旧）」按钮，见 `docs/planning/2026-11-19-legacy-modal-retirement.md` §八。）
7. **项目卡动作收纳（W-03）**：保留 向导/前期调研 + 写作 + 句级协同；重命名、删除、全部章节、封面 收进卡片右上「⋯」菜单。
8. **最近项目行增强（H-05）**：显示进度（已完稿 x/y）+「继续写作」直达下一章。
9. **INDEX 修正**：本模块代码入口补 `ui/home-view.ts`。

### 3.3 不做（本轮排除）

- 不动写作三栏/步骤导航/执行面板（属「正文编辑器」模块）；
- 不做项目搜索过滤（W-04，等有真实多项目需求再议）；
- 不改 Agent 工作台与脑洞构思内部；
- 不改任何命令语义（只改入口与排序）。

### 3.4 验收标准

| # | 验收项 | 判定 |
| --- | --- | --- |
| 1 | 打开过两个项目后，主页最近项目按最近使用排序 | 实机 |
| 2 | 「下一步」能区分三态（向导未完 / 未写章 / 任务在跑） | 单测 + 实机 |
| 3 | 有短篇/剧本项目时，主页能进入对应工作台分类 | 实机（导入示例后） |
| 4 | hero 常驻按钮 ≤2，其余在下拉里 | 实机 |
| 5 | 右栏选项目后首屏出现主操作卡 | 实机 |
| 6 | 旧版工具默认收起 | 实机 |
| 7 | 项目卡常驻动作 ≤3 + ⋯ 菜单 | 实机 |
| 8 | 无回归 | preflight EXIT=0 |

### 3.5 风险

- `projectLastOpened` 写入点分散（打开章节/协同/流程三处），漏写会让排序退化回旧貌——用统一入口函数兜底。
- 「下一步」三态需要读 wizard 状态与章节扫描，注意复用已有缓存避免主页变慢。
- 项目卡「⋯」菜单在触屏/移动端的可用性（Obsidian mobile）——菜单用 Menu 组件自带适配。

## 4. 决策（2026-11-16 用户确认）

| 决策 | 选项 | 建议 |
| --- | --- | --- |
| A. 范围 | A1 两个首页都做 / A2 只做创作主页 / A3 只做工作台首页 | **A3（本轮只做工作台首页）** |
| B. 最近排序数据源 | B1 新增 settings.projectLastOpened 持久化 / B2 只用现有 activeProject | **B1（已实现）** |
| C. 旧版工具 | C1 折叠「旧版工具」分组默认收起 / C2 直接隐藏 / C3 保持现状 | **C1（已实现）** |
| D. 「下一步」智能度 | D1 三态轻量判定 / D2 深度接入 flow-state 全量推演 | **D2（已实现，复用流程快照）** |
| E. 项目卡动作 | E1 ⋯ 菜单收纳低频动作 / E2 保持 7 个常驻 | **E1（已实现）** |
## 5. 实现记录（2026-11-16）

| 问题 | 实现 |
| --- | --- |
| H-01 最近不按最近排 | 新增 `ui/full-writer/recent-projects.ts`：`recordProjectOpened`（上限 30 条，超出丢弃最旧）、`sortProjectsByRecent`（纯函数，无记录保持原序）、`pruneMissingProjects`（清已删项目幽灵键）、`formatRecentLabel`；设置新增 `projectLastOpened` 并落盘 |
| H-03 下一步静态 | 新增 `ui/full-writer/next-step.ts` 的 `buildNextStepPlan`：从 `shared/creation-flow` 快照推演标题/说明/CTA；blocked 阶段沿依赖回溯到可执行阶段（防环）；全部完成给导出收尾卡 |
| 右栏主操作卡 | `renderNextStepCard` 置右栏顶部（下一步 + 百分比 + 主/次按钮）；`dispatchNextStep` 按 `CreationFlowAction` 分发到向导/调研/文档/建章/写作/结算/导出，与流程页签同一语义 |
| W-01 旧工具平铺 | 「整章生成/自动写作器/批量写正文（旧）」从「📝 章节生成」拆出为「📦 旧版工具」，默认折叠（2026-11-19 三条命令删除后整组移除） |
| W-03 卡片动作裸露 | 常驻收敛为「向导（或调研）+ 写作 + 句级协同 + ⋯」；全部章节 / 更换封面 / 重命名 / 删除 收进 ⋯ 菜单；删除按钮样式类已移除 |
| 性能 | 流程快照每次右栏渲染只采集一次，`collectSnapshotSafe` 失败不阻塞渲染；长篇复用已扫描章节 |
| 排序可解释 | 卡片 meta 行显示「刚刚 / N 分钟前 / N 天前」，让排序结果有据可查 |

### 5.1 验证矩阵

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 旧版工具默认折叠 | ✅ 实机 `.nw-qt-group` 列表：「📦 旧版工具 collapsed=true」，且「📝 章节生成」只剩「批量建章」（2026-11-19 后整组删除，现由 `workbench-home-wiring.test.ts` 断言目录内无「（旧）」入口） |
| 2 | 卡片常驻动作收敛 | ✅ 实机：`[🧙 向导, ✍️ 写作, ✍️ 句级协同, ⋯]` |
| 3 | 下一步主操作卡 | ✅ 实机（示例项目）：标题「继续写第 1 章」、25%、按钮「继续写作 / 查看完整流程」 |
| 4 | 最近打开落盘 | ✅ 实机：选中项目后 `data.json` 写入 `"projectLastOpened": {"示例项目": ...}`，卡片显示「刚刚」 |
| 5 | 幽灵记录清理 | ✅ 删除示例项目后重开工作台：projectCards=0、hero=true、lastOpened={} |
| 6 | 空态未回归 | ✅ 0 项目时仍显示 hero「创建第一篇长篇小说」+ 两个 CTA |
| 7 | 单测 | 新增 40 条：recent-projects 17、next-step 10、接线 10、弹窗等既有 3 |
| 8 | 门禁 | `preflight` 见提交 |

> 验证用的「示例项目」由官方导入命令创建，验证后已删除（删除前完整备份到临时目录），vault 恢复为 0 项目。

### 5.2 未做（本轮按 A3 排除）

- 创作主页（`ui/home-view.ts`）的 H-02 hero 分组、H-04 短篇/剧本进入入口、H-05 最近行进度：留待 A1 范围或后续。
- W-04 项目搜索/过滤、W-05 下拉说明。
- 正文三栏、步骤导航、执行面板（属「正文编辑器」模块）。

## 6. 关联弹窗生命周期（2026-12-02）

`ui/project-health-modal.ts` 与 `ui/backup-center-modal.ts` 的 `onOpen()` 都是 `void this.load()`；
`onClose()` 原先只 `contentEl.empty()`，在途扫描返回后仍向已分离 DOM 写报告。现在两处均持有
`loadSeq` 代际，关闭时自增并清空 `bodyEl`，`load()` 在 await 后同时校验代际与 `bodyEl` 身份。
备份中心的回滚/版本历史另加 `actionBusy` 防重入，避免双击弹两个确认框或两个历史弹窗。
回归用例：`tests/unit/ui/project-health-modal.test.ts` 与
`tests/unit/ui/backup-center-modal-lifecycle.test.ts`。

同口径扩展（2026-12-02）：
- `ui/asset-registry-modal.ts`：`loadSeq` + 局部 `bodyEl` 身份校验，关闭后迟到报告不再渲染。
- `ui/world-map-modal.ts`：`loadSeq` 覆盖大纲同步、节点构建与账本读取三个 await；关闭时清空
  `bodyEl/viewEl/detailEl`。
- `ui/pending-bodies-modal.ts`：`loadSeq` 丢弃关闭后的扫描结果；`resolving` 防重入，双击采用只写一次。
- `ui/volume-intro-modal.ts`：`projectEpoch` 同时保护加载、保存、采用与版本行删除；切项目后旧续体
  不覆盖新项目快照，也不在新项目上重载/重绘。
- 回归用例：`tests/unit/ui/asset-registry-modal.test.ts`、`tests/unit/ui/world-map-modal.test.ts`、
  `tests/unit/ui/pending-bodies-modal-lifecycle.test.ts`、`tests/unit/ui/volume-intro-project-race.test.ts`。

同口径扩展（2026-12-02，视图与列表）：
- `ui/opening-explore-modal.ts`：`loadSeq` + `closed` 标记；关闭或重开时旧答案读取返回后直接丢弃，不再重绘已分离 DOM。
- `ui/views/planning-canvas-view.ts`：`loadSeq` 同时校验项目是否变化；关闭/切项目后的迟到画布不写入、不渲染。
- `ui/views/memory-graph-view.ts`：`loadSeq` 覆盖 `reload`、`loadHistory` 与 `restoreSnapshot`，恢复快照的两段 await 都校验代际。
- `ui/views/writing-fingerprint-view.ts`：`lifecycleSeq` 覆盖 `onOpen` 全链路，`loadAllFingerprints` 的字段写入也按代际丢弃；关闭后 `isLoading` 不被旧加载清掉。
- `ui/backup-center-modal.ts`：每类默认只渲染前 60 条，超出时显示「显示更多（剩余 N 条）」，点击后带同一份报告展开全部；刷新扫描会重置展开状态。
- 回归用例：`tests/unit/ui/view-close-during-load.test.ts`（规划画布/设定实体图/开书探讨）、`tests/unit/ui/views/writing-fingerprint-view.test.ts`（生命周期）、`tests/unit/ui/backup-center-modal-lifecycle.test.ts`（展开）。
