# 04 · 接口与数据契约

> 状态：活跃 · 2026-11-17
> 目的：把「谁能改、改了会破坏谁」说清楚。公开面只增不改；内部面可重构但必须走评审。
> 签名参考见 [../API.md](../API.md)；本文件定规则，不逐个列签名。

---

## 1. 稳定性分级

| 级别 | 范围 | 兼容承诺 | 改动要求 |
|---|---|---|---|
| **公开契约** | `plugin-api.ts` 导出的类型/字段、命令 ID、事件名、frontmatter 字段、设置键、对外文件路径 | 只增不改；废弃需保留至少一个 minor 并给迁移说明 | 更新本文 + `@deprecated` + CHANGELOG |
| **内部契约** | engine 子域之间的方法、services 对 engine 的调用、UI 对 engine 的调用 | 可重构 | 同 PR 改调用方 + 测试 |
| **实现细节** | 私有方法、内部类型、临时缓存结构 | 不承诺 | 无 |

## 2. 公开面清单

### 2.1 类型门面

- 文件：`plugin-api.ts`。
- 只放跨层需要的接口（Provider、Settings 视图、Engine 能力），不放实现。
- 新增字段必须可选（`?`）或提供默认值；删除字段视为破坏性变更。
- 迁移示例：给旧字段标 `@deprecated`，注释里写替代字段与移除版本。

### 2.2 引擎 token

- 常量在 `shared/engine-names.ts`；消费方通过 `plugin.engineRegistry.get(...)` 或类型化 token 获取。
- 不允许在 UI/服务里写裸字符串 token。
- token 重命名 = 内部重构；必须同 PR 改全部引用，并跑 `check-engines`。

### 2.3 命令

- 前缀固定 `novel-writer-`；ID 使用 kebab-case。
- 三处登记：命令定义、内部注册、命令面板。
- 命令回调必须：
  - 失败有可见反馈；
  - 长任务可取消/有超时；
  - 不在 `running` 时静默吞掉重试（见 `chapter-orchestrator` 相关回归）。
- 新增/改名必须同步：`docs/regression/LINKED-SCENARIOS.md` 的锚点、Agent 工具目录、模式规则。
- 蒸馏回流应用命令：`novel-writer-apply-distill-backflow`（长篇专属）——读取本章 `.蒸馏回流.json` 侧车，写入「剧情记忆/第N章_摘要.md」受管块；PH/OP 除回填相邻章摘要外，还追加到相邻章 `_大纲摘要.md`（章尾悬念/章首承接）与 `_信息规划.md`（章末钩子/开头承接）的受管块（目标文件不存在则跳过）。协议 v2 侧车另回写人物连续性/承诺账本/时间线/关系状态（CR 定性→小增量直接写）。**不写角色/伏笔/势力等权威数据表**。
- 批量蒸馏命令：`novel-writer-distill-batch`（长篇专属）——扫描缺失/过时/失败章节，确认后逐章调用模型，写 `.蒸馏回流.json` 与 `.蒸馏状态.json`；可取消，失败只写状态。
- 世界地图命令：`novel-writer-world-map`——地点卡按 `所在世界/区域` 组层级树，可切换 SVG 网络布局；显示 SC 蒸馏到访与大纲计划到访（`04-项目总控/剧情记忆/场景到访.json`）、在场人物、正文关联要素与地图图片；可设置本地地图图片或按配置的图片模型 AI 生成地图图片、打开地点卡或进入既有「生成地点」。只读展示；图片只写地点卡字段，不另造正文入口。
- 待确认正文命令：`novel-writer-pending-bodies`（长篇专属）——扫描 `03-大纲与章节/正文/**/.pending/*.md`，展示预览并「采用 / 弃用」；采用走 `BodyWriter.adoptPending`（完整 frontmatter/备份/字数流程），弃用只删待确认文件。
- 逐场确认生成命令：`novel-writer-scene-confirm`（长篇专属）——以当前活动章节为入参，读同目录 `Scene展开` + `大纲摘要`（缺省回退 `情节蒸馏`），打开 `ui/scene-confirm-modal.ts::openSceneConfirmWizard`；每个场景确认后继续，失败场景留断点，最后统一写入正文。缺章节或本章无 `Scene展开` 时只提示、不生成。工作台「全部章节」列表的长篇章行另有右键菜单：「从本章逐场生成」与命令共用 `ui/services/scene-confirm-entry.ts::openSceneConfirmForChapter`（按 `pjStepDir` 定位步骤目录），并就近提供「打开章节大纲树」「批量从本章生成」（`BatchNovelsModal` 预填 project/volumeNum/startChapter）、「从本章续写」（`ContinueChaptersModal` 预填 project 与 startChapter=本章+1）。
- 章节大纲树命令：`novel-writer-chapter-outline-tree`（长篇专属）——按当前项目打开 `ui/chapter-outline-tree-modal.ts::ChapterOutlineTreeModal`，按卷/章/场景查看与编辑分卷大纲（区间过滤、拖拽排序、场景级编辑），保存按源文件分组回写；此前只能从「AI 全书规划」生成完成或工作台大纲步骤进入。无项目时只提示。
- 故事结构命令：`novel-writer-story-structure`（长篇专属）——按当前项目打开 `ui/story-settings-modal.ts::StorySettingsModal`，编辑叙述结构与创作模式；保存走 `.project` 写锁并同步 `00-系统模板/故事结构指南.md` 与 `创作模式指南.md`，后续提示词立即生效。此前只能从创建向导第一步或 Agent 动作进入。
- 风格/偏好记忆命令：`novel-writer-memory-manager`（长篇专属）——按当前项目组装 E1 `StyleLearner` 与 E3 `PreferenceMemory`，打开 `ui/cowrite/memory-manager-modal.ts::MemoryManagerModal`；新增偏好直接写项目偏好文件（读失败留档+串行写入），不依赖协同写作会话。此前只能从协同写作视图的「记忆管理」菜单进入。传入活动章节时，偏好按近期使用优先排序并显示本章提示（偏好本身仍是项目级共享，不做隐藏式过滤）；「近期」窗口由设置 `memoryRecentWindowDays` 控制（默认 14 天，0=不置顶）。
- 开书探讨命令：`novel-writer-opening-explore`（长篇专属）——11 步引导（开篇/世界观/主角/金手指/核心冲突/势力/力量/货币/地图/情节脉络/自由讨论），每步带引导说明、输入占位与快速想法；答案写入 `01-世界架构/设定库.md` 的 `NW-EXPLORE` 受管块，随既有 settingLib 进入正文上下文。情节脉络前 9 步全部完成后才解锁。无项目时先进入创建项目流程。
- 侧抽屉约定：世界地图、待确认正文、新建项目、脑洞构思、黄金开篇统一走 `ui/components/side-drawer.ts::prepareSideDrawer`，同一窗口只保留一个；关闭仍走 Obsidian Modal 生命周期与既有未保存守卫。**表现层按窗口宽度自适应**（2026-12-02 修复：这 5 个弹窗此前同时保留 `nw-modal` 与 `nw-side-drawer` 两套类，`nw-modal` 特异性更高，形成「640px 半弹窗 + 贴右满高」的缝合态，并把内容 `padding` 压成 0，表现为弹窗不居中、内容贴边被裁）——≥1440px 贴右满高抽屉（520px，复杂编辑器 720px）；<1440px 回落 Obsidian 居中弹窗，沿用 `nw-modal` 尺寸档（复杂编辑器仍 720px）；内容内边距两种状态都保留。约束见 `styles-src/48-side-drawer-and-workbench.css` 与 `tests/unit/ui/side-drawer-layout-contract.test.ts`。
- **开书探讨不走侧抽屉**（2026-12-02 用户要求改回居中）：`ui/opening-explore-modal.ts` 只用 `nw-modal nw-modal-lg`（900px 居中档），11 步引导需要横向空间；`styles-src/47-opening-explore.css` 直接给 `.modal-content.nw-opening-explore` 内边距，因为居中态没有抽屉那条 padding 规则。
- 读者预览命令：`novel-writer-reader-preview`（长篇专属）——打开 `ui/reader-preview-view.ts::ReaderPreviewView`，左栏章节、右栏只读正文与互动点；选择记录写 `<项目>/05-读者互动/responses/<章节>.json`，互动点定义写 `05-读者互动/interactions.json`，均不修改章节正文。互动点由场景卡工具栏 🎯 打开 `ui/reader-interaction-modal.ts` 编辑。
- 只读守卫：命令路由（同步/异步）、命令面板、项目速览、世界地图统一走 `shared/read-only-guard.ts::isReadOnlyBlocked`——`read` 放行、`write-prose`/`write-setting` 阻止、`admin` 默认放行（命令面板显式 `blockAdmin` 保持历史语义）；新增写入口不得再手写 `settings.readOnlyMode` 判定。

### 2.4 事件

- 插件内广播统一 `novel-writer:*` 命名（例如 `novel-writer:body-written`）。
- 事件负载只放可序列化的最小信息（路径、统计、状态），不放 TFile/App。
- 新增事件在本文登记「触发点 / 负载 / 消费方」。

### 2.5 设置键

- 声明：`main.ts#NovelWriterSettings`；默认值：`core/settings-service.ts`；迁移：`shared/settings-migrator.ts`。
- 键名 camelCase；同一功能用统一前缀（`dsh*`、`pet*`、`agent*`）。
- 密钥字段必须加密存储、输入框不回填密文（`shared/secret-display.ts`）。
- 删除键必须走迁移，不允许静默丢弃用户配置。

**已登记的写作链设置键（示例子集，完整以类型声明为准）**

| 键 | 取值 | 语义 | 消费方 |
|---|---|---|---|
| `structuredChangeLines` | boolean | 正文末尾追加协议行（CR/CI/BT/NE）指令；完整写作、模式单元写作均支持 | `template-vars-builder` + `step-result-saver` + `mode-unit-writer` + `unit-writer-controller` |
| `bodyPendingItemsSystemSection` | boolean（默认 false） | 正文生成时把待兑现伏笔/强制揭示再提炼一份放到 system 头部；不删除 user prompt 原内容 | `shared/prompt-experiments.ts` + `engine/step-runner` + `ui/full-writer-view` + `ui/full-writer/batch-pipeline-runner` |
| `bodyTailL0Confirmation` | boolean（默认 false） | 正文 user prompt 末尾追加 L0 硬约束；在知识注入/预算装配之后确保仍在最后 | 同上 |
| `distillBackflowMode` | `off` / `parse` / `inject` / `auto` / `writeback` | 蒸馏回流模式：`parse` 只解析蒸馏行生成待确认清单（零 token）；`inject` 另注入指令；`auto` 在正文完整落盘后另调一次蒸馏（无侧车时才调用，约 1 次/章）；`writeback` 在 `auto` 基础上把协议 v2 结果回写人物/承诺/时间线（关系进待确认队列） | `template-vars-builder` + `step-result-saver` + `step-runner`（`shared/distill-contract.ts`、`shared/distill-protocol.ts`、`engine/distill-auto.ts`、`engine/distill-backflow-service.ts`） |
| `bodyConfirmMode` | `off` / `overwrite` / `always` | 正文写入确认：`overwrite` 仅覆盖**已有实稿**时进入 `.pending`（空章/占位骨架：`status: pending`、`word_count: 0` 或去标题后正文 <40 字，直接写入）；`always` 每次进入；主流水线正文步骤与续写规划同口径消费 | `engine/step-result-saver.ts` + `engine/body-writer.ts::isPlaceholderBody` + `ui/continue-chapters-modal.ts` |
| `imageGenerationProviderId` | string（空=当前渠道） | 地图 AI 生图渠道 | `ui/world-map-modal.ts` + `engine/image-generation-service.ts` |
| `imageGenerationModel` | string（空=关闭） | 地图 AI 生图模型；只调用 OpenAI 兼容 `/images/generations`，失败不回落聊天模型 | 同上 |
| `imageGenerationSize` | string | 生图尺寸（默认 `1024x1024`） | 同上 |

### 2.6 frontmatter 字段

| 字段 | 写入方 | 语义 |
|---|---|---|
| `status` | 结算 / BodyWriter | `pending` / `draft` / `written` / `settled`；结算只升不降 |
| `step_status` | 步骤落盘 | 当前步骤完成态；截断时删除 |
| `word_count` | BodyWriter / 结算 | 正文字数（不含标题行） |
| `卷` / `章` / `标题` | BodyWriter | 章节定位信息 |
| `step_template_id/version`、`step_rules_version/hash` | 步骤编排 | 生成归因 |
| `entity_last_changed_at/chapter` | 结算 | 实体字段溯源 |
| `涉及人物/地点/势力/物品功法` | 结算 | 章节涉及实体 |
| `蒸馏状态` / `蒸馏时间` / `正文快照哈希` / `蒸馏失败原因` | 蒸馏状态机 | 章节蒸馏结果镜像（与 `.蒸馏状态.json` 同源） |
| `已知信息/伤势/持有物品` | 结算 | 连续性账本（追加语义） |
| `地图图片` | 地图弹窗（地点卡） | 世界/地点地图图片路径；不参与正文，缺失时降级为无图 |

- 新字段先在本表登记，再实现写入与读取；不要用同一字段承载两种语义。
- 承诺账本新增可选列 `截止章` / `优先级`（旧 9 列账本仍可解析）；超过截止章未兑现由蒸馏回写自动置 `expired`（爽约）。
- 读取方必须容忍字段缺失（旧数据）。

### 2.7 路径与存储

- 路径一律通过 `shared/paths.ts` 的 `pj*` 函数生成，不手拼字符串。
- 项目列表/项目身份/项目删除一律走 `shared/project-catalog.ts`：`listProjectIds`（列表）、`projectIdFromPath`（路径推断）、`isProjectDirectory`（身份判据）、`projectIdentityExists`（写入前防复活）、`removeProjectDirectory`（删除）；历史 `listProjects` / `detectProjects` 已改为委托，禁止新增第二套扫描。
- 插件数据目录与 vault 内容分离；会话/缓存不得写入用户正文目录。
- 配置目录/点开头隐藏目录不在 vault 索引内时，使用 `writeVaultText` 的分流或显式 `adapter` 并注明理由。
- 蒸馏回流派生文件（均可重建，不属于权威数据）：正文同目录的 `.蒸馏回流待确认.md`（人读清单）与 `.蒸馏回流.json`（机器侧车）；`04-项目总控/剧情记忆/时间轴链.json`（跨章 T 行账本）；`04-项目总控/剧情记忆/场景到访.json`（outline 计划到访 + distill 实际到访，路径 `pjSceneVisitLedgerFile`）。路径后缀统一走 `shared/paths.ts` 的 `distillChecklistPathForBody` / `distillRecordPathForBody` / `pjTimelineLedgerFile` / `pjSceneVisitLedgerFile`。
- 待确认正文走正文同目录的 `.pending/`（点开头，Obsidian 不索引；扫描必须用 `adapter.list`）；采用后由 `BodyWriter` 清理，弃用只删该文件。
- 地图图片存放 `01-世界架构/地点/附件/`，路径写回地点卡 frontmatter `地图图片`；图片是可替换资产，不参与正文写入。
- 开书探讨答案写 `01-世界架构/设定库.md` 的 `<!-- NW-EXPLORE:START -->…<!-- NW-EXPLORE:END -->` 受管块；重复保存按步骤标记幂等替换，保留设定库其他内容。

### 2.8 Agent 工具权限面

- 内置 Harness 的宿主工具在 `engine/agent/harness/host-tools.ts`，权限声明在 `sideEffect`：
  - `none`：只读；
  - `write`：写文件/移动文件（默认放行，重复调用会被拦截）；
  - `dangerous`：删除项目/删除文件/批量命令（必须用户确认，未提供确认端口一律拒绝）。
- 写类工具（`sideEffect: 'write'`）：`create_long_project`、`create_short_project`、`create_script_project`、`write_file`、`move_file`；危险类（`sideEffect: 'dangerous'`，必须用户确认）：`delete_file`、`delete_project`、`run_command`。写正文仍优先走写作命令，避免绕过 `BodyWriter` 的 frontmatter/格式契约。
- `run_command`（v4.72.0，用户拍板）：`list_commands` 与可执行集合统一以 `plugin.registry.has(id)` 为准；`rename-project`（打开重命名 Modal 自带确认）、`prune-sessions`、`populate-setting-lib` 已注册进 registry 可由 Agent 执行；`prune`/`populate` 命中危险关键词正则，执行前必须确认。
- 工具执行后必须同步 `AgentContext.projects`；项目删除走 `delete_project` 时由工具本身刷新，其他视图删除由 Agent 工作台的 vault 事件刷新。
- 新增/删除工具必须同步本节与 `tests/unit/engine/harness/host-tools-guard.test.ts`。

### 2.9 外部接口

- AI 端点、模型能力、协议（OpenAI/Anthropic/DeepSeek）在 `engine/ai-api-client.ts` 与 `shared/model-*` 收口。
- 新增供应商/协议必须补请求契约测试（参考 `tests/unit/engine/embedding-provider-contract.test.ts`）。
- 外部 dsh 后端已于 v4.96 前移除（6c8d79b7），Agent 只跑内置 Harness；历史 dsh 协议资料在 `docs/research/deepseek-harness/`，仅作参考，不再有对应门禁。

---

## 3. 错误与异步约定

| 场景 | 约定 |
|---|---|
| 用户可感知的失败 | 必须 `Notice`/`showError`/`setAiStatus` + 日志；不允许空 catch |
| 可重试失败 | `warn` + 重试计数；不得被 `running` 守卫短路 |
| 可降级失败 | `warn` + 明确降级去向（默认值/跳过/本地模型） |
| Promise | 不使用裸 `void promise`；至少 `.catch` 或 `// silent-ok:` 说明 |
| 取消 | 长任务提供 `AbortSignal` 或显式 `cancel()`；取消后恢复 UI 状态 |
| 超时 | 有上限并给出可读错误；不要无限等待 |

---

## 4. 兼容与废弃

1. 破坏性变更必须升 minor（或按 semver 约定），并在 `docs/releases/` 写明迁移步骤。
2. 旧字段/旧命令至少保留一个 minor；用 `@deprecated` 标注替代方案。
3. 迁移代码必须幂等，重复执行不重复改写。
4. 删除公开面前先搜索全仓引用与文档锚点（`check:linked-scenarios` 会拦一部分）。

---

## 5. 契约变更检查表

- [ ] 是否影响公开面？若是，本文已更新。
- [ ] 是否影响命令/事件/frontmatter？若是，`docs/regression/LINKED-SCENARIOS.md` 已更新。
- [ ] 是否影响设置？三处（接口/默认值/迁移）已改。
- [ ] 是否影响 Agent 工具/模式规则？已同步。
- [ ] 是否有回归测试覆盖旧数据/旧配置？
- [ ] `@deprecated` 是否给出替代与移除版本？
