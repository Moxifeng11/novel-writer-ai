# 正文提示词实验（待兑现事项 system 段 · 尾部 L0）

> 状态：stable（MVP 2026-12-02）　｜　最后更新：2026-12-02　｜　Owner：dsh

## 1. 定位

- **用户视角**：设置 → 写作 → 「结构化变更行」附近新增两个实验开关，默认关闭；只有开启后才改变正文生成（`bodyGeneration`）的提示词，便于 A/B 对比。
  - **待兑现事项独立 system 段**：把本章必须兑现的伏笔 / 强制揭示提示，从正文 user prompt 里再提炼一份放到 system 开头，降低长上下文里被淹没的概率。
  - **尾部 L0 最终确认**：在 user prompt 的最末尾追加约 170 字的硬约束（只输出正文 / 平台合规 / 不泄露后章 / POV 与实体边界 / 不满足重写），利用尾部注意力。
- **代码入口**：
  - 纯逻辑：`shared/prompt-experiments.ts`（`applyPromptExperiments` / `ensureTailL0Confirmation` / `buildPendingItemsSystemBlock` / `collectPendingItems`）。
  - 单步预览：`ui/full-writer-view.ts` 的 `renderStep` 在 `resolveStepPrompt` 之后应用。
  - 单步发送：`engine/step-runner.ts` 的 `executeCurrentStepInner` 读取 textarea 后再兜一次；`assembleStepPrompt` 返回后对 `effectiveUserPrompt` 调 `ensureTailL0Confirmation`。
  - 顺序执行：`engine/step-runner.ts#prepareStepInputs`；批量执行：`ui/full-writer/batch-pipeline-runner.ts#preparePrompt`。
  - 设置：`main.ts` 的 `bodyPendingItemsSystemSection` / `bodyTailL0Confirmation`；默认值在 `core/settings-service.ts`；UI 在 `ui/settings/writing-sections.ts` 的 `structuredLines` 开关之后。
- **相关数据**：只读 `vars.unrevealedForeshadow` 与 `vars.forcedRevealHint`；不新增持久化文件，不改变章节落盘。

## 2. 现状（事实，不写愿望）

- 两个开关都是 `boolean`，默认 `false`；任一开关关闭时，输出与旧行为字节级一致。
- 只对 `bodyGeneration` 生效；`qualityControl`、大纲、拆解等步骤即使开启也不改 prompt。
- 待兑现事项块固定标题 `【待兑现事项清单（系统段）】`，插在 system prompt 最前面；内容按行清洗，过滤模板标题行与 `暂无/无/none/n/a/—/-/（无）`，单条最多 240 字、总计最多 1200 字、最多 40 行。没有有效事项时不插入空块。
- 尾部 L0 固定标题 `【L0·BLOCKING 最终强制确认】`；`ensureTailL0Confirmation` 会先摘掉旧块再追加，保证知识注入之后 L0 仍是最后一段。
- **不删除 user prompt 里原有的伏笔内容**：`engine/step-settlement.ts` 仍依赖 `unrevealedForeshadow` / `forcedRevealHint` 解析强制揭示；实验只是「同一信息在 system 再强调一次」。A/B 评估时要把这份重复计入变量。
- 三处接线都调用同一幂等函数：预览已插入的块，发送前不会重复；批量与顺序执行同口径。
- 步骤归因 hash 基于「实际发送的 system + user」计算；debug 详情会追加 `实验=pendingItemsSystemSection,tailL0Confirmation`。

## 3. 问题清单

| 编号 | 级别 | 现象 | 期望 | 状态 |
| --- | --- | --- | --- | --- |
| PE-01 | P2 | 两个实验默认关，尚无 A/B 数据证明收益 | 用真实章节对比重复设定率 / 伏笔兑现率 / 人工评分 | open |
| PE-02 | P3 | 待兑现事项同时出现在 system 与 user，存在重复 token | 若 A/B 证明 system 段可替代 user 段，再评估移除 user 段（需先改结算解析） | open |

## 4. 关键决策

- **2026-12-02：不扩展多 system 消息**。本仓 `shared/api-format.ts` 的 `ChatRequestInput` 只有单 `systemPrompt` / `userPrompt`，Anthropic 只支持顶层 system、Responses 用 instructions；跨供应商稳定做法是两段文本。
- **2026-12-02：待兑现事项追加而非搬移**。搬移会破坏 `engine/step-settlement.ts` 的强制揭示解析；先做「重复强调」这一条实验变量，成本可控。
- **2026-12-02：L0 在预算装配之后追加**。`engine/step-prompt-assembly.ts` 会把知识注入作为 extraTail 追加到 user 尾部；若在装配前插入，L0 会被挤到中间，失去尾部注意力。
- **2026-12-02：幂等靠固定 marker + 完整块文本**。只按 marker 的 `lastIndexOf` 切尾会误删 L0 之后已追加的知识注入；`stripTailBlock` 优先按完整 `TAIL_L0_CONFIRMATION` 摘除。

## 5. 验收记录

| 日期 | 操作 | 结果 | 证据 |
| --- | --- | --- | --- |
| 2026-12-02 | 聚焦单测 | 2 文件 8 条通过 | `npx vitest run tests/unit/shared/prompt-experiments.test.ts tests/unit/core/settings-version-defaults.test.ts` |
| 2026-12-02 | 类型与文案 | typecheck EXIT 0；check:i18n EXIT 0（zh/en 各 6735 条） | 本仓命令输出 |
| 2026-12-02 | 全量门禁 | EXIT 0；1115 测试文件 / 11335 通过 + 3 skipped（11338）；lint 0 error | `npm run preflight` |

## 6. 测试清单

- 纯逻辑：`tests/unit/shared/prompt-experiments.test.ts`（关闭原样 / 非正文步骤不生效 / 待兑现过滤 / 无事项不插空块 / 重复应用不重复 / 知识注入后 L0 仍在最后）。
- 默认值：`tests/unit/core/settings-version-defaults.test.ts` 断言两个字段默认 `false`。
- 回归：`tests/unit/engine/step-runner-*.test.ts`、`tests/unit/ui/full-writer-*.test.ts`（prompt 预览/发送链路）。
- 实机：在写作 vault 打开一个测试项目 → 设置 → 写作，分别开/关两个开关 → 正文步骤预览，确认 system 头部/尾部区块出现且不重复；开启后执行一章，检查 debug 详情里的 `实验=` 归因。

## 7. 剩余 backlog（P2/P3）

- [ ] 真实章节 A/B：记录重复设定率、伏笔兑现率、人工评分与 token 增量。
- [ ] 评估是否把待兑现事项从 user prompt 搬走（需改 `engine/step-settlement.ts` 的解析来源）。
- [ ] 若实验长期有效，考虑把两个开关从「实验」提升为模板变量/预设的一部分。

## 8. 交接备注

- 改这个模块先跑 `tests/unit/shared/prompt-experiments.test.ts`；任何新插入区块都必须幂等，并在 `assembleStepPrompt` 之后重新确保 L0 在末尾。
- 新增用户可见文案走 i18n：`settings.writing.pendingItemsSystemName/Desc`、`tailL0ConfirmationName/Desc`。
- 不要动 `structuredChangeLines` 的语义；它是协议行开关，和本模块独立。
