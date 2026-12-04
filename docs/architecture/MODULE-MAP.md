# 模块地图与 Agent 可达性矩阵

> **状态**：活文档（随代码同步）
> **生成依据**：`scripts/audit-agent-reachability.mjs` 机器采集 + 人工复核
> **数据源**：`docs/generated/agent-reachability.json`（可重新生成，不手改）
> **建立时间**：2026-12-03
> **适用范围**：`novel-writer-ai`（v4.98.0 / HEAD 235b9c87 基线）

本文回答三个问题：

1. 这个插件由哪些模块组成，模块之间怎么依赖？
2. 每个用户可见功能，Agent（对话工作台）能不能独立完成？
3. 不能的地方，缺口在哪、属于什么性质？

> **口径约定（用户 2026-12-03 拍板）**：目标口径 **A** ——
> 所有**非交互型**功能都必须有 Agent 直调入口（工具或可调 service）；
> 纯配置选择类（调色、图片选择、文件选择器）保留「打开界面让人选」。
> 因此「只能开弹窗」不等于缺陷，只有「弹窗里的动作本质可以无头执行、却没有入口」才是缺陷。

---

## 一、分层架构（唯一可执行口径）

分层边界由 `scripts/check-dependencies.mjs` 强制，下表与它同源：

| 层 | 目录 | 允许依赖 | 文件数 |
| --- | --- | ---: | ---: |
| UI 层 | `ui/` | engine / services / domains / utils / shared / core | 323 |
| Engine 层 | `engine/` | services / domains / utils / shared / core / repository | 378 |
| Services 层 | `services/` | domains / shared / core | 71 |
| Domains 领域层 | `domains/` | shared | 15 |
| Shared 层 | `shared/` | shared | 306 |
| Core 层 | `core/` | shared | 7 |
| Utils 工具层 | `utils/` | shared | 1 |

**关键约束**：`shared/` 只能依赖自己，`core/` 只能依赖 shared。
这条约束是「为什么很多常量放在 shared」的原因——例如 `shared/engine-names.ts`
若放进 `engine/engine-registry.ts`，会让 `core/command-registry` 反向依赖 engine 并成环。

源码规模（2026-12-04 实测）：**1112 个 TS 文件 / 273,473 行有效代码**（物理行 383,498，含空行 32,949、注释行 77,076；均不含 tests）。
统计口径：`git ls-files "*.ts" | grep -v '^tests/'`，有效行 = 物理行去掉空行与整行注释。

---

## 二、模块分组与职责

### 2.1 Engine 子模块

| 子模块 | 文件数 | 职责 | 主要入口 |
| --- | ---: | --- | --- |
| `engine/agent/harness/` | 12 | Agent 会话、工具注册表、MCP 客户端 | `harness-engine.ts` |
| `engine/agent/` | 2 | Agent 类型与对话引擎 | `conversation-engine.ts` |
| `engine/context/` | 11 | 上下文装配、故事总线、关联解析 | `story-context-service.ts` |
| `engine/consistency/` | 18 | 断言模型、事实库、一致性校验 | `assertion-model.ts` |
| `engine/quality/` | 9 | 质量评分、偏离检测、闸门快照 | `quality-gate.ts` |
| `engine/settlement/` | 8 | 章节结算各步骤 | `settlement-engine.ts` |
| `engine/style/` | 12 | 文风指纹、风格强度 | `style-intensity-engine.ts` |
| `engine/repository/` | 9 | Markdown + Frontmatter 持久化 | `base-markdown-repository.ts` |
| `engine/harness/` | 12 | 长文任务 harness 与工具 | `long-novel-tasks.ts` |
| `engine/prompts/` | — | 提示词模板常量与注册 | `prompt-registry.ts` |
| `engine/memory/` | 2 | 章节摘要与长期记忆 | `chapter-digest.ts` |
| `engine/rag/` | 1 | 检索服务 | `retrieval-service.ts` |

其余 `engine/*.ts` 为平铺模块（AI 引擎、正文写入、章节工具、上下文管理器等），
按「一个职责一个文件」组织。

### 2.2 UI 子模块

| 子模块 | 职责 |
| --- | --- |
| `ui/views/` | 侧栏与主视图（知识库、指纹库、创作主页等） |
| `ui/full-writer/` | 11 步流程工作台（拆分后的控制器群） |
| `ui/co-writing/` + `ui/cowrite/` | 句级协同写作 |
| `ui/agent-workbench/` | Agent 对话工作台 |
| `ui/settings/` | 设置页各分区 |
| `ui/{*-modal}.ts` | 87 个独立弹窗（功能载体） |

### 2.3 引擎注册表（跨层契约）

`shared/engine-names.ts` 定义 **44 个**引擎 key，由 `engine/engine-registry.ts` 统一注册。

**实际使用情况（2026-12-03 实测，不是设计意图）**：
- `engineRegistry.get(ENGINE_NAMES.X)` 共 **97 处**；
- 直接 `new XxxEngine(...)` 共 **22 处**（排除 tests），集中在 `ui/agent-workbench-view.ts`、
  `ui/monitor-panel-b.ts`、`ui/quality-dashboard-modal.ts` 等。

即：主路径走注册表，但存在 22 处绕过。绕过本身不一定是缺陷（部分是无状态工具类），
但**新增引擎应优先走注册表**；若要 new，必须确认它不是需要共享状态的单例
（历史上出现过「两处各 new 一个，缓存互不可见」的问题）。

---

## 三、Agent 工具面（当前 75 个）

由 `engine/agent/harness/*.ts` 注册。`kind` 字段取值（2026-12-04 实测）：
`read` 34 / `admin` 10 / `write-setting` 28 / `write-prose` 3。

| kind | 含义 | 数量 |
| --- | --- | ---: |
| `read` | 只读，不改数据 | 34 |
| `admin` | 高成本/破坏性，执行前请求确认 | 10 |
| `write-setting` | 写设置/记忆/骨架/实体/迁移类数据 | 28 |
| `write-prose` | 写正文 | 3 |

### 3.1 工具清单

**项目与文件**：`list_projects` `random_story_settings` `create_long_project`
`create_short_project` `create_script_project` `delete_project` `get_project_status`
`read_file` `search_vault` `write_file` `patch_file` `delete_file` `move_file`

**章节与写作**：`list_chapters` `read_chapter` `write_chapter` `open_chapter`
`list_write_steps` `read_write_step` `run_write_step` `write_write_step`

**命令通道**：`list_commands` `run_command`

**界面跳转**：`open_wizard` `open_flow` `open_full_writer` `open_story_settings`
`open_pre_research` `open_co_writing` `open_view`

**记忆与目标**：`update_memory` `memory_search` `memory_patch` `update_plan`
`create_goal` `update_goal` `complete_goal` `read_goal`

**写作生成选项**（2026-12-03 第二批）：`get_write_options` `set_write_options`

**只读体检与导出前置**（2026-12-03 口径 A 第二批）：`precheck_manuscript`
`check_project_health` `compile_manuscript`

**审查与修订**（2026-12-03 口径 A 第三批）：`review_chapter`（read）
`revise_chapter`（write-prose）

**建章与批量**（2026-12-03 口径 A 第四批）：`batch_create_chapters`（write-setting）

**结算**（2026-12-03 口径 A 第五批）：`settle_chapter`（write-prose + dangerous）

**校验与蒸馏**（2026-12-03 口径 A 第六批）：`check_chapter`（read）
`scan_distill`（read）`run_distill_batch`（write-setting）

**实体生成**（2026-12-03 口径 A 第七批）：`generate_worldview`（write-setting）
`generate_entities`（write-setting，覆盖 factions/locations/items；角色卡另有解析流程）

**计划与规格**：`write_spec` `write_plan` `read_plan`

**上下文与附件**：`request_context` `read_attachment`

**技能与执行**：`list_skills` `use_skill` `get_execution_status`

---

## 四、命令可达性矩阵（107 条命令）

### 4.1 总量

| 指标 | 数量 | 说明 |
| --- | ---: | --- |
| `COMMANDS` 表登记 | 107 | id 唯一真相源 |
| `run_command` 可达 | **107 / 107** | 全部在 `registerInternalCommands()` 中登记 |
| UI 执行器 case 分支 | 92 | `ui/command-ui-executor.ts` |
| 走 `r.register` 直连 | 15 | 无 case，注册表直接执行 |

> **重要纠正（2026-12-03 审计）**：早期用正则粗查得出「85 条命令 Agent 不可执行」，
> 那是错的——漏了 `registerInternalCommands` 里的 `uiCommandIds` 数组写法。
> 实际上命令层 **100% 可达**，Agent 不会出现「列表能看到、执行必失败」。

### 4.2 按动作类型分布

| 执行器动作 | 数量 | 含义 |
| --- | ---: | --- |
| `open-modal` | 55 | 执行后打开一个弹窗，需人操作 |
| `open-view` | 16 | 执行后打开一个视图/侧栏 |
| `action` | 36 | 直接执行完（含 15 条 `r.register` 直连 + 21 条 case 内直接动作） |

**这就是真实缺口所在**：55 + 16 = **71 条命令，Agent 执行后只是「把界面打开」**。

### 4.3 按分组（实测）

| 分组 | 命令数 | 只开界面 | 真执行 |
| --- | ---: | ---: | ---: |
| Tools | 45 | 24 | 21 |
| ProjectManagement | 21 | 19 | 2 |
| KnowledgeBase | 17 | 13 | 4 |
| WritingAssistant | 10 | 7 | 3 |
| Views | 9 | 7 | 2 |
| Internal | 3 | 0 | 3 |
| Version | 2 | 1 | 1 |

**ProjectManagement 是缺口最集中的分组**（21 条里 19 条只开界面）。

完整逐条明细见 `docs/generated/agent-reachability.json` 的 `commands` 数组。

---

## 五、Agent 可达性缺口分析（口径 A）

### 5.1 判定标准

一条「只开界面」的命令，是否算缺陷，按下面顺序判定：

1. **本质是交互选择** → 不算缺陷（例：`model-picker-modal` 选模型、`mcp-file-picker-modal` 选文件）
2. **本质是长流程执行，弹窗只是参数收集** → **是缺陷**，应有 agent 直调入口
3. **本质是只读展示** → **是缺陷**（应改为工具返回结构化结果，而非开窗口）

### 5.2 缺口分层（按修复价值排序）

#### P0 — 长流程执行类（弹窗只收集参数，动作可无头执行）

**进度：14 / 16 已补 Agent 入口**（标 ✅ 的为已交付）

| 命令 | 弹窗内实际动作 | 可复用底层（已核实路径） | 状态 |
| --- | --- | --- | --- |
| `TEXT_PRECHECK` | 本地规则扫描错别字/标点 | `shared/manuscript-precheck.ts` + `services/manuscript-precheck-service.ts` | ✅ `precheck_manuscript` |
| `PROJECT_HEALTH` | 只读检查项目异常 | `services/project-health-service.ts::analyzeProjectHealth` | ✅ `check_project_health` |
| `EXPORT_MANUSCRIPT` | 编译并导出 Markdown/TXT/HTML/EPUB/DOCX | `engine/export/manuscript-compiler.ts::compileManuscript` | ✅ `compile_manuscript`（只编译不落盘；写入仍需 run_command） |
| `CHAPTER_SETTLEMENT` | 跑结算各步骤写回 | `engine/settlement-service.ts`（新抽）+ `engine/settlement-engine.ts` | ✅ `settle_chapter` |
| `BATCH_NOVELS` | 批量逐章跑 7 步流程 | `ui/full-writer/batch-pipeline-runner.ts` | 待补 |
| `CONTINUE_CHAPTERS` | 读前章+大纲，AI 生成续写 | `engine/body-writer.ts` | 待补 |
| `BATCH_CREATE` | 按模板批量建章文件 | `engine/batch-create-service.ts` | ✅ `batch_create_chapters` |
| `REBUILD_CHAPTERS` | 重建章节结构 | 直接读写 | 待补 |
| `WORLDVIEW` | 生成世界观 | `engine/ai-worldview-generator.ts` | ✅ `generate_worldview` |
| `FACTION` / `LOCATION` / `ITEM` | 生成势力/地点/物品 | `engine/entity-generate-service.ts`（新抽） | ✅ `generate_entities` |
| `CHARACTER` | 生成人物 | 弹窗内有分段/补全/校验解析（约 100 行） | 待补（需先抽解析层） |
| `ENTITY_GENERATE` | 统一生成实体 | 同上（复用各 generateXxxBatch） | ✅ 由 `generate_entities` 覆盖 |
| `PLAN_BOOK` | AI 全书规划 | `engine/ai-outline-generator.ts` | 设计上保留交互（见下） |
| `TARGETED_REVISION` | 定向修订 | `services/targeted-revision-service.ts` + `plugin.autoReviseChapter` | ✅ `revise_chapter` |
| `REVIEW_CHAPTER` | 连贯性审查 | `engine/review-agent.ts` | ✅ `review_chapter` |
| `QUALITY_LOOP` | 生成后校验+定向修订循环 | `services/post-generation-check-service.ts` | ✅ `check_chapter` + `revise_chapter` |
| `RUN_DISTILL_BATCH` | 批量蒸馏 | `engine/distill-run-service.ts`（新抽）+ `distill-batch-service.ts` | ✅ `run_distill_batch` + `scan_distill` |
| `APPLY_DISTILL_BACKFLOW` | 蒸馏回写 | `engine/distill-apply-service.ts` | 依赖「当前活动文件」，设计上保留交互 |
| `RUN_DISTILL_BATCH` / `APPLY_DISTILL_BACKFLOW` | 批量蒸馏/回写 | 见上方两行 | ✅ / 保留交互 |

> 这一档的共同特征：**动作逻辑已存在且无 UI 依赖，缺的只是 Agent 入口**。

#### P1 — 只读展示类（应返回结构化结果，不必开窗）

`ASSET_REGISTRY` `USAGE_LEDGER` `JOB_CENTER` `BACKUP_CENTER` `WRITING_STATS`
`STEP_RESULT_VIEWER` `DIAGNOSE` `FACT_STORE` `STORY_LINKAGE_BOARD` `VERSION_HISTORY`

#### P2 — 交互选择类（口径 A 允许保留开窗）

`OPEN_SETTINGS` `MODEL_PICKER` `MCP_MANAGER` `CONTEXT_INJECTOR` `ADD_FANFIC`
`PROJECT_SIDE_PANEL` `OPEN_ONBOARDING` `OPEN_HOME` 等纯导航/选择入口。

#### P3 — 需要人机协作的设计类

`IDEATION` `OPENING_EXPLORE` `GOLDEN_OPENING` `AI_BUILDER` `CHARACTER_RECOGNITION`
这类是「逐步问出来的」流程，保留交互、但应让 Agent 能驱动每一步（补充工具而非替换弹窗）。

### 5.3 一项必须同时修的结构问题

`P0` 档的 15+ 条命令，其逻辑目前多数写在 **Modal 的私有方法里**。
直接给 Agent 加工具会导致「同一逻辑两份实现」——这是本仓反复出现过的缺陷模式
（参见 2026-12-03「死变量」）。

**正确做法**：先把逻辑从 Modal 提到 `services/` 或 `shared/`，Modal 与 Agent 工具
共同调用同一入口，再补工具。否则修完就是新的分裂源。

### 5.4 已发现的同类分裂：续写弹窗绕过全部新机制

2026-12-03 复核 `CONTINUE_CHAPTERS`（续写规划）时发现：

`ui/continue-chapters-modal.ts` 用**硬编码的简化 prompt** 生成正文，
完全绕过本轮建立的机制——专注模式（`writeContextModules`）、写作视角、
续写衔接模式、内容侧重、节奏一个都不生效。

这与「死变量」同源：设置项在一个入口生效、另一个入口不生效。

**已修**（2026-12-03 第五批）：
- system prompt 追加专注模式片段与生成选项片段（与主流水线同源 `shared/write-*`）；
- 大纲摘要模式下 `prevTail` 改用上一章大纲摘要，并标注「非逐字正文」；
- 新增 `tests/unit/ui/continue-chapters-unification.test.ts`（11 例）锁定。

> **教训**：新增任何「生成正文」的入口时，必须检查它是否接入了
> `writeContextModules` / `generationOptionsPrompt`。建议后续加门禁：
> 扫描所有调用 `aiEngine.callAI(...isWritingTask)` 的位置，要求同一批上下文变量。

### 5.5 双实现清理（2026-12-04，5 批）

新增 11 个无头服务后，UI 仍走旧路径，形成「Agent 用服务、UI 用自实现」的双份代码。
已按「服务负责逻辑，UI 保留确认框/进度/编辑体验」的原则逐批合并：

| 批 | 内容 | 净行数 |
| --- | --- | ---: |
| 1 | note-migration（4 条迁移命令）+ meta-backup + mode-doc + cross-volume | -107 |
| 2 | settlement 弹窗（+ 新增 R-A7 正则门禁） | -137 |
| 3 | 三个实体生成弹窗（faction/location/item） | -2 |
| 4 | batch-create 弹窗（补短篇/剧本分支） | -22 |
| 5 | distill-run（批量蒸馏命令） | -35 |

**结果**：**11/11 个服务的 UI 侧已全部接入**（无例外）。

**`synopsis-service` 的接入方式（2026-12-04 补）**

`ui/volume-intro-modal.ts` 的生成段夹在四层异步守卫中间（`generationSeq` /
`projectEpoch` / 草稿防抖 / 保存循环）。做法：

1. **先抽守卫**：`shared/async-guard.ts` 提供 `isEpochCurrent` / `bumpEpoch`，
   配 8 例单测锁定四种情形（项目变/代次变/都变/都没变）；
   Modal 的 `isProjectCurrent` 改为调用它，判定与 Agent 侧同源。
2. **再改生成段**：调 `generateSynopsis`，用 `taskModel` 传
   `resolveTaskModelConfig('quality')` 的结果，模型/endpoint/thinking 行为不变。
3. **逐个删死代码**：`buildContext` + 5 个读取辅助方法共 74 行，
   确认调用数为 0 后一次删除，`tsc` 立即验证。

**顺带改进**：角色名册改为「按路径排序后取前 3」。原实现用 `vault.getFiles()`
的全局顺序，受其它笔记增删影响，同一项目两次生成可能喂入不同人物；
排序后可预测（不影响提示词结构）。

文件从 522 → 446 行，lint 零警告。

**必须保留的 UI 职责**（不能移入服务）：
- 确认框（OperationConfirmModal）与危险操作警告
- 进度提示（progressHandle / Notice）与取消按钮
- 生成后的「预览 → 编辑 → 手动保存」体验（用服务 `persist: false` 模式实现）

**踩坑记录**：本会话 4 次被 Git Bash 的转义/展开吃掉内容
（`\d` → `d`、反斜杠、`${...}`、`⏳`）。已新增 `check:bad-regex` 门禁
专门拦「`\d` 被吃成 `d`」这类静默错误。批量改写含反斜杠或模板字符串的代码，
一律用文件写入，不用 shell heredoc。

---

## 六、本轮新功能（v4.98.0 后）的 agent 缺口

2026-12-03 第二批新增的三个写作控件（续写衔接 / 内容侧重 / 节奏），
**已补齐 Agent 入口**（2026-12-03 第三批）：

| 工具 | kind | 说明 |
| --- | --- | --- |
| `get_write_options` | `read` | 读取当前三项，生成正文前先看一眼 |
| `set_write_options` | `write-setting` | 部分更新；`pacing` 空串=清除，不传=不动 |

权限按 harness 既有分级（不新增一套）：`write-setting` 走 `writeApproval=ask` 的
会话策略，用户设为 allow 时自动放行；没有升级为 `dangerous`，避免每条都弹确认。
读写都调用 `shared/write-generation-options.ts::normalizeWriteOptionsPatch`，
与设置页同一口径。

> **权限分级说明（用户 2026-12-03 拍板）**：不要求每条工具都弹确认，沿用
> `ActionKind` 四级 + `readOnlyMode` + `writeApproval` 的既有模型：
> `read` 不确认；`write-setting`/`write-prose` 按会话策略；`admin`/`dangerous` 一律确认。

---

## 七、模块关系的三条硬约束（易被违反）

1. **状态与格式判断只走唯一真源**
   `shared/chapter-status.ts`、`shared/mode-content.ts`、`shared/thresholds.ts`。
   历史缺陷：同一判定在 5 处各写一遍，改一处漏四处。

2. **字数门禁只走 `bodyMinWordsForWrite`**
   自由写作返回 `undefined`。禁止各处自算 `bodyMinWordsFromTarget`——有结构性测试拦截。

3. **「已修复」必须确认落在活路径**
   本仓多次出现「修在死代码上」+「赋值了但没人消费」。判定方法：
   - 该函数是否有调用方（`grep` 到 call site）
   - 该变量是否有模板/渲染消费方
   - 是否有端到端断言（而不是只测纯函数输出）

---

## 八、如何更新本文

```bash
node scripts/audit-agent-reachability.mjs   # 重新采集 docs/generated/agent-reachability.json
node scripts/check-agent-coverage.mjs       # 校验「待补」数量未上升（R-A6）
```

改动命令注册、UI 执行器、Agent 工具后必须重跑并同步本文的表格数字。

### 8.1 Agent 覆盖门禁（R-A6）

`check:agent-coverage` 已接入 preflight，规则：

- 「待补」数量**只许下降不许上升**，基线在 `docs/generated/agent-coverage.baseline.json`；
- 新增「只开界面」的命令必须二选一：
  ① 补 agent 工具；② 在脚本的 `DESIGNED_INTERACTIVE` 里显式登记并写分类理由；
- 已有等价工具的，登记在 `COVERED_BY_TOOL` 并写清对应工具名。

**当前状态（2026-12-04 收口）**：107 条命令 = **40 条已有等价工具** + **67 条设计上保留交互**
+ **0 条待补**。

> 2026-12-04 DSH 口径修正：`DESIGNED_INTERACTIVE` 里曾有 7 条**已删除命令**的过期 id
> （MODEL_PICKER / MODEL_EDITOR / FONT_MANAGER / PASSWORD / MINI_SETTINGS / WELCOME / CHAPTER_VERSION），
> 导致旧输出把「设计上保留交互」虚报为 74（40+74=114≠107）。已清理过期 id，并改为
> 按实际命令取交集输出、对残留过期条目告警；此后该数字与 107 条命令恒等。

### 8.2 收口过程（30 → 0）

| 批次 | 消化数 | 内容 |
| --- | ---: | --- |
| 1 | 2 | 写作生成选项（续写衔接/内容侧重/节奏） |
| 2 | 3 | 文面体检 / 项目体检 / 稿件编译 |
| 3 | 2 | 连贯性审查 / 定向修订 |
| 4 | 1 | 批量建章 |
| 5 | 1 | 章节结算（+ 修续写提示词分裂） |
| 6 | 3 | 生成后校验 / 蒸馏扫描 / 批量蒸馏 |
| 7 | 2 | 世界观生成 / 实体生成（faction/location/item） |
| 8 | 7 | 短篇剧本文档×5 + 项目重命名 + 示例导入 |
| 9 | 4 | 元文件备份 / 会话清理 + 4 条分类修正 |
| 10 | 4 | 笔记级迁移 scan/apply ×3 + Bases 看板 |
| 11 | 4 | 简介生成 / 元文件保护 / 派生大纲重建 / 台账迁移 |
| 12 | 3 | 跨卷快照 / 结算恢复 / 维护动作 |
| 分类登记 | 3 | REBUILD_CHAPTERS / CHARACTER / SWITCH_PROVIDER（见下） |

**最后 3 条的登记理由**（不是跳过，是判定后保留交互）：

| 命令 | 理由 | 替代路径 |
| --- | --- | --- |
| `REBUILD_CHAPTERS` | 会先删除伏笔库/时间线看板中该章的行再重建骨架，需用户明确指定起止章号并确认删除 | `batch_create_chapters` + 手工确认 |
| `CHARACTER` | 弹窗内有分段/补全/校验解析（约 100 行 UI 逻辑），需先抽解析层到 shared | `generate_entities` 覆盖势力/地点/物品 |
| `SWITCH_PROVIDER` | 纯交互选择（选哪个渠道），无头无意义 | `set_write_options` 不含模型切换 |

> 若新增门禁，必须在 `docs/STANDARD.md` §三 登记，否则 `check:standard-map` 会拦下。
