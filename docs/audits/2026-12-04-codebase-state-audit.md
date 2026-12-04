# 全仓现状梳理（2026-12-04 · DSH 接手后实测）

> **性质**：历史快照（time-point audit），不是活文档。数字按本文件底部「口径」实测；
> 代码演进后本文件允许过期，但**结论性风险与建议**应先核对再采信。
> **触发**：用户 2026-12-04 指示「把全部的代码梳理清楚，插件现在情况根本不确」。
> **现场**：v4.98.0（未发版）· D1/D2 收口后 · preflight EXIT 0。

## 0. 一页结论

- 仓已从「功能堆叠」进入「门禁治理」阶段：**52 个门禁脚本 / 59 条规矩定义**，
  `npm run preflight` 43 步串联，任一步失败即阻断；本轮实测 EXIT 0。
- 能力融合（R-A8 分裂检测）四族全部 0 处未走通道：正文生成 14/0、字数门禁 8/0、
  章节状态 3/0、序号解析 11/0（逐处判定，基线已归零锁死）。**这是本仓当前最硬的质量护栏。**
- Agent 覆盖收口：107 条命令 = 40 条已有等价工具 + 67 条设计上保留交互 + 0 待补；
  75 个 Agent 工具（详见 `docs/architecture/MODULE-MAP.md`）。
- 测试面：**1142 个测试文件 / 11,648 个用例（11,645 通过 + 3 skip）**，另 17 个 Playwright
  e2e spec（真实 Obsidian 链路，需 `OBSIDIAN_PATH`，不在 preflight 内）。
- 代码体量：**1112 个 TS 文件（不含 tests）/ 273,473 行有效代码**
  （物理行 383,498，含 32,949 空行与 77,076 注释行）。
- 仍存在的真实风险（按优先级）：①产物体积增长（main.js 6.37MB，+11.7%）未见拆包计划；
  ②文档/门禁数字靠手工维护，本轮已发现两处过期（已修）。
  （原 P1 两项——e2e 假绿、feature-split 文件级判定——已于 2026-12-04 修复，见 §5.1/§5.2；
  原 P2 两项——`t()` 动态键、silent-failures——已于 2026-12-05 修复，见 §5.5/§5.6。）

## 1. 规模与分层（实测）

| 层 / 目录 | 文件数 | 有效代码行 | 说明 |
| --- | ---: | ---: | --- |
| `engine/` | 378 | 109,496 | AI 引擎、正文写入、上下文、结算、知识库、拆解 |
| `ui/` | 323 | 91,314 | 视图 / Modal / 控制器 / 渲染 |
| `shared/` | 306 | 36,173 | 唯一真源层（常量、格式、路径、能力模块） |
| `i18n/` | 3 | 15,962 | zh-CN / en-US 各约 7.9k 行，单文件过大（见 §5.4） |
| `services/` | 71 | 13,926 | 无头服务（UI 与 Agent 共用入口） |
| `domains/` | 15 | 948 | 领域模型 |
| `core/` | 7 | 2,424 | 插件外壳、命令注册、设置 |
| `utils/` | 1 | 255 | 工具层（只 `utils/helpers.ts`） |
| 其他（根/main.ts 等） | 5 | 2,795 | `main.ts` 3,881 物理行为最大入口 |
| **合计（不含 tests）** | **1112** | **273,473** | 物理行 383,498 |

分层约束由 `scripts/check-dependencies.mjs` 强制：`shared/` 只能依赖自己，
`core/` 只能依赖 `shared/`；UI 不得被 engine 反向依赖。这是「常量为什么都在 shared」的根因。

数据与持久化：`engine/repository/`（9 文件）用 Markdown + Frontmatter 存项目，
`shared/paths.ts` 是插件根/数据目录/正文路径的**唯一派生入口**（门禁 R-A4 锁死硬编码路径）。

## 2. 运行链路（从用户点击到落盘）

1. **命令层**：`main.ts` 注册 107 条命令（`core/command-registry`，id 唯一真相源）；
   Agent 侧经 `list_commands`/`run_command` 100% 可达。
2. **UI 层**：命令 → Modal / View（`ui/views/`、各 `*-modal.ts`）；
   UI 负责确认框/进度/编辑体验，逻辑下沉 services/shared。
3. **服务/引擎层**：11 个无头服务（写作、质检、结算、蒸馏…）由 UI 与 Agent 工具共用同一入口；
   正文生成走 `engine/body-writer` / `engine/scene-body-generator`，
   上下文装配走 `shared/write-context-modules` + `shared/write-generation-options`。
4. **AI 调用**：`engine/ai-engine`（多端点 / 重试 / 降级）→ `shared/http-transport`（移动端兼容）。
5. **落盘**：`engine/repository` → `shared/file-system-port`（裸 adapter 写入门禁 R-A5）。

上下文注入的**唯一通道**（本轮 D1 收口的对象）：
`buildContextPrompt(buildPresetSelection(预设), 视角)` + `buildGenerationOptionsPrompt(衔接/侧重/节奏)`。
正文生成族 14 个入口都已走这条通道（短篇单元写作、续写弹窗、协同写作、逐场生成…）。

## 3. 门禁体系（52 脚本 / 43 步 preflight / 59 条规矩）

按目的分组（都在 `npm run preflight` 里，失败即阻断，除非标注「仅告警」）：

| 组 | 代表门禁 | 当前状态 |
| --- | --- | --- |
| 类型 / 静态 | `typecheck` `lint` `check:any` `check:jsdoc` | any 0/0；JSDoc 导出覆盖 100%、@example 60/60 |
| 测试 | `test` `check:test-standard` `check:view-tests` | 1142 文件 / 11,648 用例；视图测试未达标 63（基线 63） |
| 架构分层 | `check:deps` `check-engines` `check:write-entry` `check:obsidian-api` | 全部 0 违规（私 API / 直连 fetch / 全局变量 / 动态 style 共 9 项） |
| 能力一致性 | `check:feature-split`（R-A8）`check:agent-coverage`（R-A6） | 四族 0 未走通道；覆盖率 40+67+0 |
| 唯一真源 | `check:format-contracts` `check:relationship-authority` `check:command-handlers` | 格式契约存量 53 文件/95 处；99 个 exec 命令均有执行体 |
| 静默失败 | `check:silent-failures` `check:hotpaths` | 0 处（基线 0）；306 处 `silent-ok` 显式豁免；热路径全库扫描 0 次 |
| 文案 / i18n | `check:i18n` `check:cjk-keep` `check:engine-msg` | UI 中文棘轮 201 文件/4849 条（基线 4964） |
| 文档 | `check:docs` `check:doc-anchors` `check:standard-map` `check:changelog` | 22 个活跃文档锚点全有效；133 个版本节点 |
| 产物 | `build` `check:bundle` `check:release` `check:workers-inline` `check:support-qr` | main.js 6.37MB；worker 2 个共 777KB |
| 仅告警（不阻断） | CSS 预算 / 产物体积 / `t()` 非字面量 / changelog 历史重复 | 5 项 CSS 预算增长；main.js +11.7% |

棘轮机制（只降不升，改基线要进 diff）：any=0、agent 待补=0、feature-split 四族=0、
silent-failures=0、i18n=4964、格式契约=95、view-tests=63、hotpath=82、review-warn=120。
**本轮把序号解析族基线从 38、静默失败基线从 157 收紧到 0。**

## 4. 测试与验证体系

- 单测/集成：1142 文件 / 11,648 用例，全量约 3–4 分钟（node 4G 堆）。
- 替身忠实性：`check:test-standard` 强制 mock 必须与真实接口同形，防止「测试全绿但实现没接」。
- 旅程测试（R-A9）：`npm run test:journey`，**未配置 `OBSIDIAN_PATH` 时显式 exit 1**（不假绿）。
- e2e：17 个 Playwright spec（`tests/e2e/`），真实 Electron 启动 Obsidian；`npm run test:e2e`
  已包一层环境判定（`scripts/run-e2e.mjs`）：缺 `OBSIDIAN_PATH` / 缺构建产物直接 exit 1，`--list` 免环境；
  真跑仍需显式设环境，故未进 preflight，发版前链路用 `preflight:release`（含 journey）覆盖——见 §5.1。
- 视觉：`npm run visual:diff`、`npm run probe:ui -- --command=<id> --expect=...`（真实几何断言，只读）。

## 5. 发现的问题（按优先级，含证据与影响）

### 5.1 P1 · e2e 缺环境会假绿，且不在 preflight 内（已修 2026-12-04）
`playwright.config.ts` 与 spec 内部在缺 `OBSIDIAN_PATH` 时 skip；`npm run test:e2e` 因此退出 0。
R-A9 的 `test:journey` 已能诚实 exit 1，但**裸 playwright 入口仍可能被误当绿**。
**已修**：`test:e2e` / `test:e2e:ui` / `test:e2e:headed` 统一走 `scripts/run-e2e.mjs`——缺环境或
缺构建产物时逐条打印问题 + 设置指引并 exit 1，`--list` 免环境；`preflight:release` 已接入 `test:journey`。
回归：`tests/unit/scripts/e2e-env.test.ts`（16 条，锁判定 + 锁接线）。

### 5.2 P1 · feature-split 是「文件级」判定（已修 2026-12-04）
门禁逻辑：文件匹配 do 正则 + 文件内出现 channel 关键字即合规。同一文件里残留第二份自写实现，
门禁不会红（本轮 D2 之前，`continue-chapters-modal` 因 import 了真源而整体放行，内部仍有 5 处自写）。
**已修**：改为**逐处判定**——每个 `does` 命中行必须在 `siteWindow` 行距内命中 `channel`，
否则计一处「未走通道」；确属合理例外在 `siteExempt` 逐处登记，`snippet` 与源码行不一致即报
「过期豁免」并让 `--check` 失败（`exempt` 仅保留整文件不受约束的场景）。纯函数抽到
`scripts/lib/feature-split-lib.mjs`，`tests/unit/scripts/feature-split-lib.test.ts` 19 条锁行为与接线；
`continue-chapters-modal` 第 2 处自写卷号解析已随本项收敛。

### 5.3 P2 · 产物体积与 CSS 预算增长（2026-12-04 已定位，结论：不拆包、不加压缩）
main.js 6.37MB（较基线 +701KB / +11.7%），styles.css 0.80MB（+36KB）；CSS 5 项预算超基线。
仅告警不阻断（2026-11-27 起刻意改为报告模式，理由见 `scripts/check-bundle.mjs` 头注释：
逐 KB 审批阻塞开发，而 Obsidian 与社区目录都没有体积硬上限）。

**归因（`npm run analyze:bundle`，esbuild metafile 口径）**：主包 1045 个模块 / 6517KB，
按层 engine 33.1%（347 模块）/ ui 32.2%（319）/ shared 19.0%（287）/ i18n 9.6%（3）/ services 3.8%；
Top 模块全部是功能必需数据与代码：`shared/workers-inline.generated.ts` 344KB（3 文件安装下 Worker 必需）、
`i18n/messages/en-US.ts` 323KB + `zh-CN.ts` 302KB（双语资源）、`shared/webnovel-knowledge-base.ts` 211KB
（题材知识库）、其余为拆解器/创作台/Agent 工具。对比基线 commit `fccfa81a` 的 blob 大小，
增长主要来自近一个月功能代码：`engine/agent/harness/host-tools.ts` +78KB、i18n 双语 +102KB、
`ui/services/agent-port.ts` +41KB、`ui/world-map-modal.ts` +35KB、`shared/distill-protocol.ts` +33KB、
`shared/prompts/chapter-pipeline-prompts.ts` +32KB 等。**没有误引 npm 依赖**（`package.json` 无
`dependencies`，全部为 devDependencies），也不是 Worker/CSS 口径漂移（两个 Worker 与基线逐字节一致）。

**为什么不做拆包/按需加载**：社区目录只下发 `main.js` / `manifest.json` / `styles.css` 三件套，
不能拆出动态 import 分块；而 Obsidian 只加载单个 `main.js`，同一文件内的懒加载不减少解析成本
（见 `docs/PERFORMANCE.md` §5.1 实测）。

**为什么不做「静态资源压缩内联」**：实测把 i18n 双语 catalog 改「构建期 gzip+base64、运行时同步
inflate」，模块从 517KB 降到 313KB（含 fflate inflate 代码，净省 204KB / 主包 3.1%）；把
`webnovel-knowledge-base`（136KB→86KB）与模板资源（76KB→约 40KB）一并处理，合计约 7%。
代价是新增生成步 + 运行时解压（i18n 需同步解压，不能复用 Worker 的 `DecompressionStream` 异步路径）
+ 一套新门禁，且首屏多一次约 1MB 解压。**3%–7% 换构建/运行时复杂度，判断为不划算**，
明确不做；若未来超过 8MB 再重新评估。

**已做的改进**：新增 `npm run analyze:bundle`（`scripts/analyze-bundle.mjs` + 纯函数
`scripts/lib/bundle-composition.mjs`，10 条单测），在核对体积时一键给出 Top 模块与目录层归因，
避免每次手工写一次性脚本；`check:bundle` 保持报告模式不加阻断。

### 5.4 P2 · 大文件热点
`i18n/messages/{zh-CN,en-US}.ts` 各约 7.9k 行、`ui/co-writing-view.ts` 4,204 行、
`engine/deconstructors/*.ts` 3.9–4.1k 行、`main.ts` 3,881 行。
拆分收益：编辑冲突变少、JSDoc/测试更好维护；成本：跨文件引用需谨慎（本仓有分层门禁兜底）。

### 5.5 P2 · `t()` 非字面量键：已修（2026-12-05，P2B）
历史口径：按旧正则全量扫描为 38 个文件 / 71 处（此前报告的「10 个文件」是 `check:i18n` 只
`console.warn` 前 10 个文件名的截断显示）。真实调用点 **90 处动态 `t()`**，旧门禁只在文件级 warn、
不阻断，也不区分「已被其他提取器静态校验」的形态。

已修：`scripts/lib/i18n-dynamic-keys.mjs` 新增 AST 形态分类器（`classifyDynamicTCalls` /
`extractStringKeyMaps` / `extractReturnedStringLiterals` / `analyzeDynamicTCallSites`），
`check:i18n` 从文件级 warn 升级为**按处分类 + 未分类 exit 1**：

| 形态 | 处数 | 校验方式 |
|---|---|---|
| 模板字面量 `t(\`a.${x}.b\`)` | 22 | 按资源键片段顺序匹配 |
| owner 属性 `t(step.titleKey)` | 28 | 22 个 `I18N_KEY_OWNERS` 白名单值全仓校验（399 处） |
| 常量映射查表 `t(KEYS[x])` | 20 | 同文件/全仓唯一同名表的字面量值校验 |
| 三元字面量 | 11 | 两分支直接校验 |
| `hasMessage` 守卫 | 3 | 守卫存在即视为已校验 |
| helper 返回 `t(keyOf(x))` | 2 | helper 内全部含点字面量校验 |
| 形参字面量 `t(labelKey)` | 2 | 同文件调用点实参全为字面量 |
| 显式标注 `// i18n-dynamic-ok: 原因` | 2 | 人工说明，门禁放行 |
| **未分类** | **0** | **门禁失败** |

实测输出：`动态 t() 分类: 共 90 处 — 静态可校验 88 处 / 显式标注 2 处 / 未分类 0 处`，
资源缺失 0。两处标注：`ui/opening-explore-modal.ts`（键来自 `shared/opening-explore.ts` 的
`ideaKeys` 循环变量）、`shared/link-status-compute.ts`（`breakpointKey` 由白名单 `nameKey` 赋值，兜底行）。
回归：`tests/unit/scripts/i18n-dynamic-keys.test.ts` 29 条（含接线断言：分类器必须在
unresolved/missingKeys 处置 `failed = true`，旧的「动态键调用 N 处」文件级警告已删除）。

### 5.6 ✅ P2 已修（2026-12-05）· silent-failures 144 → 0（基线一并收紧到 0）
- 逐条分诊 144 处 catch（`tmp/` 临时清单 + 逐处读代码），分三类处理：
  - **真缺陷 9 处改为可见失败**：`engine/settlement-engine.ts` 角色行为摘要写失败 → `markPostStepFailure`
    （否则步骤被当成「已结算」）；`services/rules-service.ts` 备份失败**中止覆写** + Notice；
    质量历史 / 简介索引「留档失败仍继续重建」→ 留档失败即抛错，不再覆盖用户原文件；
    `ui/volume-intro-modal.ts` 草稿自动保存、`ui/ideation-modal.ts` 收藏、`ui/services/agent-session-store.ts`
    会话存档、`ui/generate-character-modal.ts` 主角标记失败补用户可见 `Notice`（会话存档只提示一次，
    避免节流 flush 反复打扰）。
  - **合法降级 135 处**：逐处插入 `// silent-ok: 理由`（理由来自代码既有语义：派生物可重建、
    断点/缓存尽力而为、归档失败不覆盖源文件、回调异常不影响主流程、UI 表现层降级、
    派生摘要不影响结算等）；0 条理由为空。
  - **死路径 4 处**只标注不修：`engine/preference-memory.ts` 的 `importPreferences`、
    `engine/foreshadow-manager.ts` 的 `revealForeshadows` / `addForeshadow` / `saveTracker`
    全仓无调用方（避免「修复落在死路径」）。
- 回归：`tests/unit/services/quality-history-store.test.ts` / `synopsis-store.test.ts`（留档失败中止覆盖）、
  `tests/unit/engine/data-consistency-r3d.test.ts`（规则备份失败中止覆写）、
  `tests/unit/engine/settlement-partial-failure.test.ts`（角色行为摘要接线）、
  `tests/unit/ui/services/agent-session-store-notice.test.ts`（只提示一次），共 28 条。
- 机制：`.silent-failures-baseline.json` `total` 157 → **0**，后续任何新增静默失败直接失败。

### 5.7 已修（本轮顺带发现的「数字/门禁失真」）
- `check-agent-coverage.mjs` 的 `DESIGNED_INTERACTIVE` 含 **7 条已删除命令的过期 id**
  （MODEL_PICKER / MODEL_EDITOR / FONT_MANAGER / PASSWORD / MINI_SETTINGS / WELCOME / CHAPTER_VERSION），
  输出把「设计上保留交互」写成 74（真实 67），且与 107 条命令对不上账。
  已清理过期 id + 输出改为按实际命令取交集，并对未来过期条目加告警。
- `docs/architecture/MODULE-MAP.md` 的规模/文件数过期（1075 文件 / 130,529 行），已按实测更新。
- `scripts/check-feature-split.mjs` 里 `scene-confirm-modal` 的过期豁免已删除（D1 接入即回归测试）。

## 6. 本轮交付（D1 / D2）

- **D1（P0）** `871b442e`：逐场生成入口接入正文上下文模块（专注模式/视角/衔接/侧重/节奏），
  注入失败降级空串不阻断写作；新增 15 条测试锁行为+锁接线。
- **D2（P2）** `516aa601`：序号解析族全量收敛到 `shared/mode-content` 四真源，
  逐处保留 `|| 0` / `|| 1` / `undefined` 原兜底语义；门禁基线 38→0；
  新增 volume-conflict-detector 2 条回归。
- 收口后 preflight **EXIT 0**（1142 文件 / 11,645 通过 + 3 skip）。

## 6.1 后续 P1 交付（2026-12-04）

- **P1A** `scripts/run-e2e.mjs`（+ `scripts/lib/e2e-env.mjs`）：`test:e2e` / `:ui` / `:headed` 统一入口，
  缺 `OBSIDIAN_PATH` 或构建产物逐条打印问题 + 指引并 exit 1，`--list` 免环境；`preflight:release`
  接入 `test:journey`；回归 16 条（`tests/unit/scripts/e2e-env.test.ts`）。
- **P1B** `scripts/check-feature-split.mjs` 升级为逐处判定（+ `scripts/lib/feature-split-lib.mjs`）：
  `siteWindow` 行距、`siteExempt` 逐处豁免含过期检查、`--check` 对分裂/超基线/过期豁免均 exit 1；
  四族实测 0 处未走通道（文件级 20 / 逐处 13）；回归 19 条（`tests/unit/scripts/feature-split-lib.test.ts`）。

## 6.2 后续 P3 交付（2026-12-05）

- **P3-a 静默失败收敛（已完成）**：见 §5.6 —— 144 处 → 0，基线收紧到 0；
  真正静默吞掉用户数据的 9 处已改为可见失败（含 2 处「备份失败仍覆盖」的数据丢失风险），
  135 处合法降级逐处标注理由，死路径只标注不修。
- **P3-b 大文件拆分（未动）**：`ui/co-writing-view.ts`、`i18n/messages/*`、`engine/deconstruction-scheduler.ts`
  等仍超千行，属渐进项。

## 7. 建议的下一步（按优先级）

1. ✅ **P1 已修（2026-12-04）** e2e 缺 `OBSIDIAN_PATH` 时 exit 1 + 把旅程测试接进发版前检查（`scripts/run-e2e.mjs` / `preflight:release`）。
2. ✅ **P1 已修（2026-12-04）** feature-split 升级为逐处计数 + `siteExempt` 过期检查（存量已清零，见 §5.2）。
3. ✅ **P2 已定位（2026-12-04）** 主包体积专项：`analyze:bundle` 归因到具体模块，确认增长来自
   功能代码而非误引依赖；拆包受 3 文件安装限制、静态资源压缩仅省 3%–7%，决策**不实施**，只保留报告
   + 归因工具（见 §5.3）。
4. ✅ **P2 已修（2026-12-05）** `t()` 动态键显式化：`scripts/lib/i18n-dynamic-keys.mjs` 新增 AST
   形态分类器（模板 / 三元 / 常量映射 / helper 返回 / 形参字面量 / owner 属性 / `hasMessage` 守卫），
   `check:i18n` 从「文件级 warn」升级为「按处分类 + 未分类 exit 1」；90 处动态调用已全部
   静态可校验（88）或显式标注（2），未分类 0（见 §5.5）。
5. ✅ **P2 已修（2026-12-05）** silent-failures 144 → 0：9 处真缺陷改为可见失败、135 处合法降级
   逐处 `silent-ok` 标注、4 处死路径只标注不修；基线收紧到 0（见 §5.6）。
6. **P3** 大文件拆分继续收敛（渐进项，不阻碍发版）。

## 8. 口径（可复现）

```bash
git ls-files                          # 3056 个被跟踪文件
git ls-files "*.ts" | grep -v '^tests/'   # 1112 个 TS 文件（不含 tests）
# 有效代码行 = 物理行 - 空行 - 整行注释（不含块注释内行外的行内注释）
npm run typecheck && npm run test     # 类型与测试
npm run preflight                     # 43 步全量门禁（本轮 EXIT 0）
node scripts/check-feature-split.mjs --check
node scripts/check-agent-coverage.mjs
node scripts/check-standard-map.mjs   # 52 门禁脚本 / 59 条规矩 / 23 条仅人工评审
```

文件数分层取自 `git ls-files` 按顶层目录聚合（TS 文件）；代码行为 `trim()` 非空后剔除
`//` 与 `/* */` 行（块注释按 `*/` 闭合判定）。与旧文档数字差异属快照过期，非统计冲突。
