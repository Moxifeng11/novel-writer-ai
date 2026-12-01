# 全插件验收审阅（2026-12）

> 状态：历史快照（2026-12-02，工作树 v4.97.5 + 未发布改动）
> 目的：回答「当前插件是否达到设计预期与验收标准」，按 `docs/STANDARD.md` §二 的 L1/L2/L3 给出证据与差距。
> 注意：本文是时间点取证，不替代 `docs/STANDARD.md` 的验收口径；文内命令结果以当日工作树为准。

## 一、结论摘要

**产品能力层面：达到设计预期（P0 = 0，16 个业务板块均有实现、测试与文档入口）。**

**验收流程层面：L1/L2 可判达到（以复跑结果为准），L3 未达到。** 未达到 L3 的原因不是功能缺失，而是发版前置条件尚未满足：

1. 当前工作树仍是 `4.97.5` 之后的开发态，`docs/releases/next.md` 草案尚未并入 CHANGELOG/正式发布说明；`check:release:notes` 因此按设计失败。
2. 真实 AI 探针未跑：生产冒烟使用 `--no-ai`，AI 步骤按设计跳过；`check:prod` 的真实 AI 链路没有当日一手证据。
3. UI 覆盖率阈值仍很低（`ui/**` 行覆盖 10%），不足以支撑「UI 全链路已覆盖」的强结论。

**已发布版本存在一个 P1 回归，当前工作树已修复但尚未发版。** 详见 §三。

## 二、验收范围与证据等级

- **L1（代码级）**：`npm run typecheck`、受影响单测、`npm run preflight` EXIT=0、基线不增长。
- **L2（功能级）**：L1 + 验收项逐条证据 + 运行时一手实测（`check:prod` / `check:func` / `check:decon` / 实机）+ 文档同步。
- **L3（发布级）**：L2 + `preflight:release`（含覆盖率）+ 真实 AI 三探针 + CHANGELOG/release notes/program-status 三处版本一致 + 用户确认 tag/Release。

本次一手实测：

| 探针 | 结果 | 说明 |
|---|---|---|
| `npm run check:prod -- --no-ai` | 5 步 / 通过 4 / 失败 0 / 跳过 1 | 插件加载、版本一致、加载期无错误、运行期无新增错误；AI 步骤跳过 |
| `npm run check:func` | 15/15 通过 | frontmatter、模板、预算、生成门禁、朱雀、拆解 LLM、调度器、蒸馏、写作闭环 |
| `npm run check:decon` | 6/6 通过 | LLM/向量模型、17 字段、队列无残留 |
| `npm run check:published -- --expect 4.97.5` | 通过 | 4.97.5 发布记录/tag/说明一致 |
| `obsidian dev:errors` | 修复前 27 条同型错误；修复后清 0 | 见 §三 |

## 三、P1：已发布版本的 Document 级创建崩溃（5 个调用点）

### 症状

生产冒烟首次失败：捕获 27 条插件相关错误，全部同型：

```text
HierarchyRequestError: Failed to execute 'appendChild' on 'Node': Only one element on document allowed.
    at window.createEl (enhance.js)
    at Node.createEl (enhance.js)
    at plugin:novel-writer-ai:1805:104612
    ...
    at HTMLButtonElement.<anonymous>
```

集中在 09:57 与 20:08，均由「桌宠 → 选择电脑图片」按钮触发。

### 根因

提交 `4fc8f969`（2026-11-21，清社区审核 warn 第二批）把跨窗口的 `Document.createElement` 批量替换成 `doc.createEl/createDiv/createSpan`。Obsidian 的 Document 级 `createEl` 会把新节点 append 到 Document 本身，而 Document 只允许一个根元素，**必然**抛 `HierarchyRequestError`。该提交是 tag `4.97.4`、`4.97.5` 的祖先，因此已发布版本含此回归。

### 实际受影响路径（共 5 处）

| 位置 | 触发条件 | 用户可见后果 |
|---|---|---|
| `ui/pet-image-settings.ts:318` | 点击「选择电脑图片」 | 文件框不弹、控制台报错 |
| `ui/pet-image-settings.ts:441` | 选图后压缩 canvas | 选图后处理中断、桌宠形象不保存 |
| `ui/tts/tts-player.ts:291` | 打开 TTS 播放条 | 播放条不出现 |
| `ui/polish-editor.ts:87` | 正文命中实体名、走实体高亮 | 高亮渲染崩溃 |
| `ui/components/categorization-review-panel.ts:151` | 分类建议列表非空 | 审核建议列表不渲染 |

### 修复

新增 `shared/dom-window.ts:52` 的 `createDetachedElement(doc, tag)`：只调 `doc.createElement` 创建**游离**节点，需要挂载时由调用方 `appendChild`。5 处全部改走该 helper。修复后：

- 桌宠选图流程恢复，适配 Obsidian 1.15 独立设置窗口（`activeDocument`）。
- `check:prod --no-ai` 由 2 fail 变为 0 fail；`dev:errors` 清零后不再新增。
- 回归测试：`tests/unit/shared/dom-window.test.ts`（helper 只调 createElement、结果无父节点）、`tests/unit/ui/pet-image-settings-picker.test.ts`（Document#createEl 抛错替身）、`tests/unit/ui/tts-player.test.ts`、`tests/unit/ui/polish-editor-entity-marked.test.ts`。

### 为什么门禁没拦住

- 单测替身的 `doc.createEl` 是「返回元素」而非「append 到 Document」，没有模拟 Obsidian 的真实语义。
- 生产冒烟只在点击特定 UI 时触发，静态检查与常规单测都不会走到。
- `prefer-create-el` 的自动修复把「创建游离节点」误改成「挂到 Document」，反而制造了运行时错误。

**流程建议**：`prefer-create-el` 自动修复不得直接用于 Document 级对象；跨窗口 DOM 创建统一走 `createDetachedElement`，并保留「Document#createEl 必抛」替身测试。

## 四、16 个业务板块对照

依据 `docs/PROGRAM.md` §二 的板块定义，按代码入口、单测文件名关键词与 E2E 证据对照。测试文件数为文件名近似计数，不代表覆盖率。

| 板块 | 测试文件数 | 结论 | 主要证据 / 备注 |
|---|---:|---|---|
| B1 创作流水线（11 步） | 30 | 达到 | `engine/step-runner.ts`、写作闭环与生成门禁测试；第 7 步四项校验已接真门禁 |
| B2 协同写作 | 75 | 达到 | `ui/co-writing-view.ts`、句级生成/质量提示/自动保存测试 |
| B3 Agent 工作台 | 28 | 达到 | Agent 会话、工作台阶段面板、spill 测试 |
| B4 质量控制与修订闭环 | 82 | 达到 | 质量仪表盘、QSE/偏离检测 6 项修复、四项校验 |
| B5 结算 | 22 | 达到 | 轻结算/事务恢复/失败不标 settled 的测试 |
| B6 上下文装配 | 57 | 达到 | 上下文快照、故事上下文总线、预算测试 |
| B7 知识库 | 79 | 达到 | 拆解调度、向量、语料语义检索与人工编辑/合并 |
| B8 写作指纹 | 52 | 达到 | 指纹提取、风格蒸馏、指纹库视图测试 |
| B9 实体与设定 | 54 | 达到 | 实体状态、识别层、一致性校验测试 |
| B10 三模式与项目生命周期 | 50 | 达到 | 长篇/短篇/剧本、重命名/删除/迁移清理测试 |
| B11 成稿导出 | 7 | 达到 | `engine/export/epub-builder.ts`、`docx-builder.ts`；`tests/e2e/obsidian-plugin.spec.ts:1964-2057` 实测 EPUB ZIP 头/正文/封面嵌入 |
| B12 设置/密钥/主题/迁移 | 45 | 基本达到 | 加密、迁移、设置页测试充分；Obsidian 1.15 独立设置窗口仅桌宠选图路径有直接回归测试 |
| B13 写作统计与桌宠 | 20 | 达到（修复后） | 统计、桌宠渲染、选图 P1 已修 |
| B14 命令与原生集成 | 8 | 基本达到 | 命令注册/模式守卫/视图生命周期测试；命令面板全量可用性依赖 E2E |
| B15 数据存储与缓存 | 28 | 达到 | 路径、事务、缓存、孤儿清理测试 |
| B16 质量基建 | 72 | 达到 | 40+ 门禁、静默失败、格式契约、JSDoc、i18n 检查 |

**板块层面的薄弱点**：B11 与 B14 的单元测试文件数明显少于其他板块（7 / 8），主要靠 E2E 与架构门禁兜底；B12 对 1.15 独立窗口的覆盖只集中在本次修复的选图路径。

## 五、门禁与基线

- `preflight` 串联 40+ 道检查：typecheck、lint、审核规则、review-warn、测试、模板、样式、API、密钥、依赖、文档、JSDoc、i18n、格式契约等。
- 首次全量 `preflight`：1100 个测试文件 / 11264 通过 + 3 跳过，97.14s；唯一失败是 `check:docs` 报 `docs/generated/*` 漂移，因为 `check:jsdoc` 先重写了生成物。已执行 `npm run gen:docs`（1078 个源码文件）。
- 第二次全量 `preflight`：**EXIT=0**；`Test Files 1100 passed (1100)`、`Tests 11264 passed | 3 skipped (11267)`；typecheck、lint、review-warn、test、jsdoc、docs、doc-anchors、standard-map、build、bundle、release 全部通过。
- `docs/progress/program-status.json` 基线：files 1099 / cases 11264；脚本允许 ±10% 偏差，实际 1100/11264 未触发漂移。新增测试后是否需要更新基线，以复跑结果为准。
- `check:review-warn` 基线已按「游离节点必要例外」更新：total 120、prefer-create-el 2，并写明理由；这是基线**显式**变更，不是静默放宽。
- `check-engines` 仍报 8 个应单例类被直接 new（SuggestionManager / DeconstructionWorkerManager / WorkerManager / QualityScoreEngine / StyleIntensityEngine / RewriteSuggestionEngine / ForeshadowConfigManager / KnowledgeBaseConfigManager），按 `.arch-baseline.json` 既有豁免通过；属既有架构债。

## 六、差距清单（P0/P1/P2）

### P0

无。

### P1

1. **已发布 4.97.4/4.97.5 的 Document 级创建崩溃（5 个调用点）**：当前工作树已修复，待下一次发版；在发布前，使用 4.97.5 的用户点击桌宠选图、打开 TTS 播放条、实体高亮、分类建议列表仍可能报错。这是本次审阅最重要的发现。

### P2

1. **UI 覆盖率阈值偏低**：`vitest.config.ts:98` 的 `ui/**` 行覆盖阈值仅 10%，而 UI 是插件的主要交互面。建议按板块逐步上调，优先 B13/B12/B14。
2. **B11/B14 单元测试偏少**：分别 7 / 8 个测试文件，主要依赖 E2E；E2E 不进入默认 preflight，回归保护弱于其他板块。
3. **真实 AI 链路未验收**：`check:prod` 当日使用 `--no-ai`，只证明「加载与 UI 运行期无错误」，不证明 AI 生成/拆解/结算的真实链路。L3 前必须补跑。
4. **发布说明仍是草案**：`docs/releases/next.md` 未合并，`check:release:notes` 失败是发版设计行为；不修代码，按发版流程处理。
5. **8 个单例类直接 new**：架构基线豁免中，非本次新增；建议在后续重构中逐步收敛。
6. **文档生成物漂移**：`check:jsdoc` 会重写 `docs/generated/jsdoc-coverage.md`，紧随其后的 `check:docs` 会报漂移。当前流程要求先 `npm run gen:docs` 再跑 preflight；建议把 gen:docs 前置到 check:jsdoc 内，减少「跑一次红、再跑一次绿」的噪声。
7. **体积基线距阈值过近**：`check:bundle` 报 `main.js` 6,554,758 字节，相对 `.bundle-baseline.json` 的 5,973,312 增长 581,446 字节（9.73%，阈值 10%）；`styles.css` 830,899 对 805,773（+3.12%）。这不是本次修复造成（本次改动仅数 KB），而是 4.97.5 之后 194 个未发布提交累积未更新基线。发下一版前应确认体积是否可接受，并在发版批次显式更新基线，避免发布时被严格模式拦下。

## 七、L1/L2/L3 判定

| 级别 | 判定 | 依据 |
|---|---|---|
| L1 | 达到 | 第二次全量 preflight EXIT=0；typecheck 通过；1100 文件 / 11264 用例通过 + 3 跳过；生成物漂移已 gen:docs 消除；review-warn 基线为显式理由变更，未静默放宽 |
| L2 | 达到 | check:prod 4/4（AI 跳过）、check:func 15/15、check:decon 6/6；16 板块均有代码/测试/文档；P1 修复有回归测试；README 与历史文档已纠偏 |
| L3 | 未达到 | 未 bump 版本、next.md 未合并、真实 AI 未跑、覆盖率未达发布口径；tag/Release 需用户确认 |

**最终回答**：当前工作树在「产品能力」上达到设计预期；在「验收标准」上达到 L2，尚未达到 L3。已发布 4.97.5 因 P1 回归不满足本次审阅的运行时无错误要求，需尽快发下一版。

## 八、复现与验证命令

```bash
npm run typecheck
npm run build
node scripts/dev-vault.mjs sync --vault=<dev-vault>
obsidian plugin:reload id=novel-writer-ai
obsidian dev:errors clear
npm run check:prod -- --no-ai
npm run check:func
npm run check:decon
npm run preflight
```

修复前可用「桌宠 → 选择电脑图片」复现 27 条 `HierarchyRequestError`；修复后同一路径应无新增错误。

---

**审阅人**：DSH
**取证时间**：2026-12-02
**工作树**：v4.97.5，HEAD `908f0e4a` + 本次修复
