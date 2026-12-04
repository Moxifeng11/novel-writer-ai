# 插件融合方案：能力收敛与 AI 写作适配

> **状态**：活文档（随代码同步）
> **建立时间**：2026-12-04
> **适用版本**：v4.98.0 / HEAD 01b79b8c 之后
> **数据来源**：本轮机器采集（`check:feature-split` / `test:journey` / `audit-agent-reachability`）

---

## 一、现状底账（实测，不是估计）

| 维度 | 数量 | 来源 |
| --- | ---: | --- |
| 源码文件 | 1088 | `gen:docs` |
| 命令 | 107 | `audit-agent-reachability` |
| Agent 工具 | 75 | 同上 |
| 设置字段 | 164 | `main.ts` 接口扫描 |
| 设置页签 | 17 | `section-factory.ts` |
| 门禁脚本 | 51 | `package.json` |
| 单测 + 集成 | 11623 通过 | `npm test` |
| E2E 用例 | 64（41 通过 / 1 失败 / 14 skip / 8 未跑） | 本轮真跑 |
| 正文写入入口 | 20 | 源码扫描 |
| **死配置** | **2**（`providerAssignments` / `semanticKeywordOverrides`） | 本轮扫描 |

**结论**：配置面与命令面都比预想健康；真正的风险在**同一能力多套实现**。

---

## 二、核心问题：能力分裂（已量化）

### 2.1 已修复的

| 分裂 | 数量 | 修复 |
| --- | ---: | --- |
| 自写 `/第(\d+)卷/` 解析 | **22 处 / 22 文件** | 收敛到 `parseVolumeNumberFromText` |
| 自写 `/第(\d+)章/`、`/第(\d+)节/集/` 解析 | **33 文件 / 59 处**（D2 审计口径） | 收敛到 `parseChapterNumberFromName` / `parseBodyPathVolume` / `parseModeUnitPath`；门禁基线归零 |
| 续写弹窗绕过专注模式/视角/衔接/侧重/节奏 | 1 个入口 | 接入 `shared/write-*` |
| 无头服务与 UI 双实现 | 11 个服务 | 全部接入 UI（`persist:false` 模式保留编辑体验） |
| 命令只开界面、Agent 用不了 | 71 → 0 | 补 29 个工具 + 分类登记 |

### 2.2 四族收敛状态（`check:feature-split` 逐处报告）

| 能力族 | 成员 | 未走通道 | 文件级 / 逐处豁免 | 状态 |
| --- | ---: | ---: | ---: | --- |
| 正文生成：接入上下文模块 | 14 | **0 处** | 11 / 2 | 2026-12-04 清零（§2.3） |
| 字数门禁：走 `bodyMinWordsForWrite` | 8 | **0 处** | 4 / 1 | 2026-12-04 清零 |
| 章节状态：走 `chapter-status` | 3 | **0 处** | 3 / 0 | 2026-12-04 清零 |
| 章/节/集序号解析 | 11 | **0 处** | 2 / 10 | 2026-12-04 D2 全量收敛，基线 38 → 0 |

> 2026-12-04 收口：四族「未走通道」全部归零，序号解析族基线从 38 降到 0（棘轮锁死）。
> 剩余 10 处命中「第N…」但不是取序号（问题定位/计数/标签截取/范围校验），已在
> `scripts/check-feature-split.mjs` 的 `siteExempt` 逐处登记理由。

**判定模型（2026-12-04 P1B 升级）**：旧门禁是文件级的——文件命中 `does` 即成员、
命中 `channel` 就整文件放行，于是「文件头 import 了真源、内部又写第二套自写实现」
永远不红（D2 就曾漏掉 `continue-chapters-modal.ts` 的 2 处自写卷号解析）。
现改为**逐处判定**：每个 `does` 命中行都必须在 `siteWindow` 行距内命中 `channel`，
否则算一处未走通道；确属合法例外用 `siteExempt` 逐处登记，`snippet` 与源码行不一致
即报「过期豁免」并使 `--check` 失败。纯函数在 `scripts/lib/feature-split-lib.mjs`
（有 `tests/unit/scripts/feature-split-lib.test.ts` 锁行为与接线）。

### 2.3 正文生成族：为什么有 12 个「成员」不算问题

检测把「调 AI 且涉及正文」都算成员，但其中多数**不负责组装上下文**：

| 文件 | 实际职责 | 判定 |
| --- | --- | --- |
| `engine/step-runner.ts` | 步骤执行器，注入由 resolver 完成 | 已覆盖（经 `applyBodyContextInjection`） |
| `ui/services/agent-port.ts` | Agent 端口，最终走 `run_write_step` | 已覆盖 |
| `engine/pending-body-service.ts` | 待确认正文的落盘/采纳 | 不产正文，只是搬运 |
| `ui/cowrite/body-save-controller.ts` | 协同写作保存 | 不产正文 |
| `engine/quality/four-check-refresh.ts` | 四项校验刷新 | 不产正文 |
| `ui/co-writing-view.ts` | 协同写作视图 | 产正文，**真缺口** |
| `ui/scene-confirm-modal.ts` | 逐场生成 | 已接入（2026-12-04）：`buildSceneConfirmContextModules` 在 `callAI` 包装层注入；**豁免已删除**，门禁直接覆盖 |
| `engine/mode-unit-writer.ts` | 短篇/剧本单元写作 | 产正文，**真缺口** |

**真正需要接入的只有 3 个**：`co-writing-view` / `scene-confirm-modal` / `mode-unit-writer`。
其余应登记为 exempt（并在脚本里写明理由），否则检测器会长期噪声化。

**进展（2026-12-04，DSH D1）**：`ui/scene-confirm-modal.ts` 已接入并从 exempt 中删除——
它现在自己命中 `channel`，删掉豁免本身就是它的回归测试；`engine/mode-unit-writer.ts` 由调用方传入
`contextModules` 并在 `stepCtx` 消费；`ui/co-writing-view.ts` 仍登记为豁免（注入在 `CoWriterEngine`
内部完成，文件本身不出现通道关键字）。

---

## 三、融合方案：三层收敛

### 3.1 第一层：上下文注入统一（最重要）

**目标**：所有「生成正文」的入口，共用同一套上下文组装。

```
        ┌─────────────────────────────────────────┐
        │  shared/write-context-modules.ts        │
        │  （33 模块 · 核心 12 锁定 · 三档预设）      │
        ├─────────────────────────────────────────┤
        │  shared/write-generation-options.ts     │
        │  （衔接模式 · 内容侧重 · 节奏）             │
        └───────────────┬─────────────────────────┘
                        │ buildContextPrompt / buildGenerationOptionsPrompt
                        ▼
        ┌─────────────────────────────────────────┐
        │  engine/prompt-resolver.ts              │
        │  applyBodyContextInjection（唯一注入点）    │
        └───────────────┬─────────────────────────┘
                        │
      ┌─────────────────┼─────────────────┬──────────────┐
      ▼                 ▼                 ▼              ▼
   步骤流水线        续写弹窗          逐场生成       协同写作
  （已接入）        （已接入）        （已接入）      （待接入）
```

**约束**：新增任何生成入口，必须经 `prompt-resolver`，否则 `check:feature-split` 报警。

### 3.2 第二层：能力单入口（服务化）

**目标**：同一能力的「逻辑」只有一份，UI 与 Agent 共用。

已完成的 11 个服务（`engine/*-service.ts`）是模板：

| 服务 | 职责 | UI 侧接入方式 |
| --- | --- | --- |
| `settlement-service` | 章节结算 | 弹窗传 `confirm` 回调 |
| `distill-run-service` | 批量蒸馏 | 命令传 `onProgress` |
| `entity-generate-service` | 实体生成 | 弹窗用 `persist:false` |
| `batch-create-service` | 建章骨架 | 弹窗传进度回调 |
| `mode-doc-service` | 短篇剧本文档 | 弹窗用 `persist:false` |
| `note-migration-service` | 笔记迁移 | 命令用 scan/apply |
| `synopsis-service` | 全书简介 | 弹窗传 `taskModel` |
| `cross-volume-snapshot-service` | 跨卷快照 | 弹窗调服务 |
| `meta-backup-service` | 元文件备份 | 弹窗调服务 |
| `manuscript-precheck-service` | 文面体检 | 弹窗调服务 |
| `project-health-service` | 项目体检 | 弹窗调服务 |

**模式（新增能力照此做）**：

1. 逻辑提到 `engine/` 或 `services/`，返回**结构化结果**（不弹 Notice、不开窗）；
2. 需要人决策的通过**回调**（`confirm` / `onProgress`）；
3. UI 保留确认框与文案——这是界面职责，不移入服务；
4. 「生成→编辑→保存」类用 `persist: false` 只返回数据。

### 3.3 第三层：判定唯一真源

| 判定 | 真源 | 现状 |
| --- | --- | --- |
| 章节状态 | `shared/chapter-status.ts` | 1 处未走（`planning-canvas-view`） |
| 字数门禁 | `shared/thresholds.ts::bodyMinWordsForWrite` | 1 处待确认 |
| 单元序号 | `shared/mode-content.ts` | 卷号+章号全量收敛（2026-12-04 D2）；门禁基线 0 |
| 正文路径 | `shared/body-path.ts` | 未发现分裂 |
| 内容处理模式 | `shared/mode-content.ts` | 未发现分裂 |

---

## 四、AI 写作适配：从「能写」到「写得对」

### 4.1 已有能力盘点

| 能力 | 实现 | 成熟度 |
| --- | --- | --- |
| 正文生成 | 11 步流水线 + 4 种模板变体 | 成熟 |
| 上下文控制 | 33 模块 / 3 档预设 / token 预算 | 成熟（本轮修好死变量） |
| 生成选项 | 衔接模式 / 内容侧重 / 节奏 | 成熟（本轮新增） |
| 质量闭环 | 四项校验 → 定向修订 → 复检 | 成熟 |
| 记忆与伏笔 | 章节摘要 / 伏笔库 / 承诺账本 / 跨卷快照 | 成熟 |
| 实体一致性 | 实体卡 / 关系图 / 断言索引 | 成熟 |
| 文风控制 | 指纹库 / 样文注入 / 9 维强度 | 成熟 |

### 4.2 三个待补的适配点

| 缺口 | 表现 | 建议 |
| --- | --- | --- |
| **生成入口不一致** | 逐场生成已接入（2026-12-04，§2.3）；协同写作经 `CoWriterEngine.buildUserWritingOptionsBlock` 注入（豁免中，未过门禁直检） | 剩余入口按 §3.1 接入；协同写作待取消豁免 |
| **长篇 vs 短篇/剧本割裂** | 短篇单元写作不走 11 步流水线 | 把「上下文注入」下沉到两模式共用层 |
| **AI 用量不可见** | 用户不知道一次生成花了多少 token | `ContextBudget` 已有数据，缺 UI 暴露 |

---

## 五、测试体系升级（R-A9）

### 5.1 问题：e2e 是假绿的

原 `npm run test:e2e` 未设 `OBSIDIAN_PATH` 时**全部 skip 且退出 0**。
17 个 spec 最后一次报告是 12-01，之后三天改动从未验证。

### 5.2 新入口：`npm run test:journey`

```bash
npm run test:journey                     # 完整旅程（开新书→…→导出）
npm run test:journey -- --journey=all    # 全量
npm run test:journey -- --list           # 只列出用例
```

**关键行为**：环境不满足时**明确报错退出 1**，不静默 skip。

### 5.3 旅程清单（按用户目标，不按文件）

| 旅程 | 覆盖 |
| --- | --- |
| `novel` | 创建 → 规划 → 正文 → 质控 → 分析 → 结算 → 导出 → 禁用重载 |
| `chapter` | 单章完整链路 |
| `settings` | 设置页结构与交互 |
| `agent` | Agent 工作台多轮对话 |
| `lifecycle` | 视图生命周期 / 按钮防抖 |

### 5.4 本轮真跑结果（64 用例）

- **41 通过**
- **1 失败**：`右侧项目速览面板`（已用 git stash 验证：**改动前同样失败**，既存问题）
- 14 skip（需真实 AI 凭据）
- 8 未跑（前序失败导致串行中断）

同时修了 1 个过时断言：`规则版本「重新检查」` 期望 1 个 section，
实际设置页合并后正常为 2 个（写作规则 + 角色识别），改为「与首次渲染数量一致」。

---

## 六、冲突预防：三道门禁

| 门禁 | 防什么 | 模式 |
| --- | --- | --- |
| `check:feature-split`（R-A8） | 同类能力多套实现 | 报告（可 `--check` 转门禁） |
| `check:bad-regex`（R-A7） | `\d` 被写成 `d` 导致静默错配 | 阻断 |
| `check:agent-coverage`（R-A6） | 新命令只开界面、Agent 用不了 | 阻断（棘轮） |
| `test:journey`（R-A9） | 跨模块改动破坏主链路 | 手动触发 |

---

## 七、执行顺序建议（按投入产出比）

| 优先级 | 事项 | 理由 |
| --- | --- | --- |
| **P0** | `check:feature-split` 的 3 个真缺口接入上下文（co-writing / scene-confirm / mode-unit） | 用户改设置却某些入口不生效，是最直接的「掣肘」 |
| **P1** | `body-writer.ts` 的字数判定确认是否走真源 | 自由写作模式可能在该路径失效 |
| **P2** | 检测器规则收紧（把 42 个「拼文件名」从解析族剔除） | 减少噪声，否则门禁会被无视 |
| **P3** | 修 `右侧项目速览面板` e2e 失败 | 既存问题，影响面板功能可信度 |
| **P4** | `ContextBudget` 数据暴露到 UI | 让用户看得见 AI 用量 |

---

## 八、如何维护本文

```bash
node scripts/check-feature-split.mjs   # 重新采集分裂报告
npm run test:journey -- --list         # 列出旅程用例
npm run audit:agent                    # 重新采集命令/工具底账
```

改动「生成正文」相关代码后，必须：
1. 跑 `check:feature-split` 确认未新增分裂；
2. 跑 `test:journey` 确认主链路仍通；
3. 若确属合理例外，在脚本 `FAMILIES[].exempt` 登记理由（不接受口头豁免）。
