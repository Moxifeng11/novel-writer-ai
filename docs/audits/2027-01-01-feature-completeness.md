# 全插件功能完成度盘点与缺陷摸排（2027-01-01 · ZCode）

> **性质**：历史快照（time-point audit）。数字为 2027-01-01 实测；代码演进后允许过期。
> **触发**：用户指示「梳理整个插件功能完成度，用 obsidian/computer-use/visualize 实际调用测试，
> 并摸排此前完成的多个程序是否存在细微 bug 与大逻辑错误」。
> **现场**：v4.98.0（HEAD `a85720f3` 之上本轮改动）· preflight EXIT 0（1394 files / 13582 passed）。
> **关联**：缺陷 364–372 的修复记录见 `docs/audits/2026-12-11-wordlist-inventory-audit.md` §62。

## 0. 一页结论

- **命令面完整**：`COMMAND_DEFINITIONS` **108** 条 ↔ `CommandIds` **108** 个 ↔ `InternalRegistry` 注册 **108** 个
  （uiCommandIds 77 + 第二段 9 + 直接 register 22）；Obsidian 命令面板 `addCommand` **105** 条
  （3 条 internalOnly）；`ui/command-ui-executor.ts` switch **93** 个 case（77+9 UI 委托全覆盖 + 13 个 core 直连）
  —— **无「有定义无执行体」/「有执行体无定义」/「UI 委托漏表」**。
- **视图面完整**：`main.ts` 直接注册 **10** 个主视图 + `FloatWorkspaceManager` **2** 个浮窗视图；
  每条均有命令与入口（命令面板/ Ribbon / 协同写作进入时打开浮窗）。
- **弹窗面**：`ui/*-modal.ts` **88** 个；除 `fingerprint-detail-modal`（被 views/ 引用）外全部被 ui 根文件引用，
  无死弹窗、无「open-modal 指向不存在模块」。
- **设置面**：6 个一级分组 / **17** 个页签；分组引用的 tab 集合与定义集合差集为空；`open-settings-<id>`
  17 条导航命令命令面板可达。
- **Agent 面**：108 命令 = 40 有等价工具 + 68 设计保留交互 + **0 待补**；Agent 工具 **75** 个。
- **测试面**：**1381** 个单测文件 / **13585** 用例（本轮 preflight 实测 13582 passed + 3 skipped）。
- **本轮确认并修复的真实缺陷**（详见 §3 与审计 §62）：只读模式 4 条写命令绕过（P0）、
  `mergeCorpusWithOverrides` 原地改内置语料、foreshadow/technique 题材命名空间混用与 `setGenreId` 缺失、
  学习节流粒度、单一置信度准入、语义/链式别名漏题材参照、卸载漏摘 3 视图、题材弹窗无 CSS 等。

## 1. 命令（108）按分组 × 执行方式

| 分组 | 条数 | 说明 |
|---|---:|---|
| ProjectManagement | 21 | 项目创建/短篇/剧本/规划/备份… |
| Tools | 45 | 诊断/一致性/质量闭环/导出/听校/统计… |
| WritingAssistant | 10 | 批量/续写/审稿/修订/结算… |
| KnowledgeBase | 18 | 设定/人物/势力/知识库/指纹/题材语料… |
| Views | 9 | 画布/图谱/主页/工作台/世界地图/协同/读者预览… |
| Version | 2 | 版本历史/保存版本 |
| Internal | 3 | 缓存清空/统计/设定库（不进命令面板） |

`agent-reachability.json` 的 `executorKind`（56 open-modal / 16 open-view / 36 action）**口径失真**（见 §3.4）：
生成器按 case 首条语句正则归类，9 条实际开 Modal 的记成 open-view、9 条实际 Modal/视图的记成 action。
不影响 `check:agent-coverage`（按 id 列表判定），但报表不能当「真实弹窗/视图/动作」口径。

## 2. 运行期实测（真实 Obsidian + obsidian CLI）

| 探针 | 结果 |
|---|---|
| `node scripts/func-probe.mjs` | 15/15 通过（规则 frontmatter 剥离 / 模板 / 预算 / 门禁 / 拆解 / 蒸馏回流 / 写作闭环命令） |
| `node scripts/decon-probe.mjs` | 6/6 通过（调度器可用 / LLM 非本地 / 向量模型 / 18 设置字段 / 无卡死任务） |
| `node scripts/prod-smoke.mjs --no-ai` | 4 pass + 1 skip（插件加载/版本一致/加载期无错误/运行期无新增错误） |
| `node scripts/ui-probe.mjs --command=novel-writer-diagnose` | 正常打开（w=640，leftGap=rightGap≈690） |
| `--command=novel-writer-quality-loop` | 正常打开（w=640） |
| `--command=novel-writer-story-structure` | 正常打开（w=640） |
| `--command=novel-writer-genre-corpus --expect="w=640"` | ✅ 通过（修复 nw-scope/nw-modal 后 640px / 圆角 16px；此前 560px 无样式） |
| `obsidian dev:errors` / `dev:console level=error` | No errors captured / 无记录 |
| `data.json` 供应商 | model=deepseek-flash，provider=null（探针后已恢复） |

## 3. 摸排确认的缺陷（按严重度）

### 3.1 P0：只读模式被 4 条写命令绕过（缺陷 369，已修）

- `shared/action-contract.ts` 的 `actionKind` 把 `PRUNE_SESSIONS` 判成 `read`（`'session'` 命中 `READ_TOKENS`）、
  `GENRE_CORPUS` / `MCP_MANAGER` / `ADD_FANFIC` 未命中任何 token 回落 `read`；
  而它们分别会删会话文件（`adapter.remove`）、写 `_config/genre-corpus-overrides.json`、
  改 `plugin.settings.mcpServers` 并 `saveSettings()`、写同人设定文件。
- 修复：`ACTION_KIND_OVERRIDES` 显式覆盖 4 条为 `admin`；运行时实测 `readOnlyMode=true` 时
  `executeCommandById('novel-writer-genre-corpus')` 不再开弹窗（modalOpened=0），恢复后正常（rows=87）。

### 3.2 P1：语料合并原地污染内置语料（缺陷 367，已修）

- `mergeCorpusWithOverrides` 只浅拷贝数组，`Object.assign(prev, e)` 把 learned/user 的
  `source/fromBook` 写进**内置条目对象**；之后所有 `getCorpus()`（含 `resetInstance()` 后）都把内置词当「学到的」。
- 修复：逐条深拷贝条目对象（含 aliases 数组）；新增单测锁定「合并后 builtin 原对象不变」。

### 3.3 P1：题材命名空间混用 + setGenreId 缺失（缺陷 368，已修）

- `ForeshadowDeconstructor.setGenreId` 只改 `genreId`，不注入 `genreConfig`/`genreForeshadowKeywords`
  （调度器传检测器 id，而 `genreTypeWeights` 只认 KB id）→ 题材伏笔关键词与权重从未生效。
- `TechniqueDeconstructor` **没有** `setGenreId`：调度器/worker 的 `typeof t.setGenreId === 'function'` 静默跳过 →
  技巧拆解的题材自适应筛选永远走通用库。
- 修复：foreshadow 从 `GenreConfigRegistry` 取 preset 注入 + `genreTypeWeights` 补全套检测器 id 键；
  technique 新增 `setGenreId/getGenreId` 并重建 `frameworkGenreConfig`；运行时实测均生效。

### 3.4 P1：学习节流粒度 + 单一置信度准入（缺陷 364–365，按用户要求改）

- 节流键从 `genreId` 改 `genreId::bookId`（每本书每题材各学一次）；旧键兼容且不阻塞新书。
- 准入从 `confidence >= 0.7` 改多信号：置信度×0.40 + 频次×0.25 + 跨章覆盖×0.20 + 来源×0.15，
  硬下限 0.45 + 综合分 0.62；`WorldbuildingEntry.source` 透传召回来源。
- 运行时探针：同书第二次 curate 0 次、换书 1 次；键 `cultivation::kb_bookA`；覆盖层写完还原。

### 3.5 P2：其他（均已修，详见审计 §62.1）

- 语义别名 / 链式别名两条通道漏注入题材参照与 genre 缓存键（缺陷 366）；
- 卸载 `detachPluginLeaves` 只摘 7/10 主视图，漏 MEMORY_GRAPH / PLANNING_CANVAS / READER_PREVIEW（缺陷 370）；
- 题材弹窗缺 `nw-scope/nw-modal` 与 CSS（新增 `styles-src/49-genre-corpus.css`，w 560→640）；
- `settings-tab.ts` `openTab` 用未解析的 legacy tabId 找分组；`POPULATE_SETTING_LIB` 命令面板误用内部 id（缺陷 371）。

### 3.6 待评估（未改，仅记录）

| 项 | 现状 |
|---|---|
| `GenreConfigRegistry` 自定义 loader（`setCustomConfigLoader/reloadCustomConfigs/loadCustomConfigs`） | 仅单测调用，生产零调用（文件头注释称 main.ts 注入，实际未接） |
| `KnowledgeBaseManager` 6 个题材偏好方法（`getGenreClassifier/classifyAllUncategorized/getPreferenceMemory/exportGenrePreference/importGenrePreference/resetGenrePreference`） | 无调用方 |
| `engine/setting-consistency.ts::hasBlockingConsistencyIssue` | 仅单测；step-runner 只上报不阻断（注释自述 non-blocking） |
| `GenreCorpusRegistry.registerCorpus/getLearnedOverrides/getUserOverrides` | 无调用方 |
| `services/project-health-service.ts::analyzeAllProjectHealth`、`canon-research-service.ts::canonSourceFingerprint` | 全仓零引用 |
| 若干 shared/service 测试专用导出（`bumpEpoch`、`CONTINUATION_MODES`、`resetExecutionLedger` 等） | 仅单测 |
| 其他单点置信度：alias 合并 0.5、relation 0.3、personality 0.4、gender 0.5 | 仍为单值阈值（各自带证据/上下文但判决是单值）→ 下一轮候选 |

## 4. 建议的下一轮顺序

1. 把 alias/relation/personality/gender 的单点 confidence 判决推广多信号（与 365 同构）；
2. 修正 `audit-agent-reachability` 的 executorKind 口径（或加注「近似值」）；
3. 逐项评估 §3.6「待评估」：要么接入入口（如题材偏好导出/导入按钮），要么标记为内部/计划中；
4. 文档过期注释清理（设置导航 20→17、PRUNE_SESSIONS 注释）。
