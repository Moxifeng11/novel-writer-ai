# 质量闭环 / 审稿

> 状态：stable　｜　最后更新：2026-12-01　｜　Owner：trae

## 1. 定位

- 用户视角：给已写正文做「生成后校验 → 定向修订 → 历史复盘」的闭环，并提供章节六维质量仪表盘与四项校验（字数/格式/视角/钩子）软视图。
- 代码入口：
  - 面板：`ui/quality-loop-modal.ts`（质量闭环 B1/B2/B4）、`ui/quality-dashboard-modal.ts`（章节质量仪表盘）
  - 编排：`services/post-generation-check-service.ts`、`engine/quality/four-check-refresh.ts`、`engine/quality-gate.ts`
  - 模型：`shared/quality-panel-model.ts`、`shared/quality-loop-model.ts`、`shared/chapter-four-checks-model.ts`、`shared/post-generation-check-model.ts`
  - 持久化：`services/quality-panel-service.ts`、`services/four-check-store.ts`
  - 命令注册：`ui/command-ui-executor.ts`（`QUALITY_LOOP` / `QUALITY_DASHBOARD`）
- 相关数据字段/文件：
  - `<项目>/04-项目总控/质量面板/校验历史.json`（按条追加，保留 200 条）
  - `<项目>/04-项目总控/质量面板/四项校验.json`（按章覆盖，最多 500 章）
  - 另有 `<项目>/04-项目总控/质量历史.json`（面板 B/协同写作使用，本模块只读不写）

## 2. 现状（事实，不写愿望）

- 质量闭环：选项目/章节 → `runPostGenerationCheck`（纯规则校验，记录进校验历史）→ 看报告 → `autoReviseChapter`（AI 定向修订，二次确认、轮次上限、守卫失败不落盘）→ 自动重读历史/四项校验。
- 章节质量仪表盘：定位当前章 → 扫描项目章节 → 按时间范围（当前/最近3/最近5/全部）评估六维分 → 雷达图 + 维度横条钻取 + 问题清单（点行跳正文）+ 导出 JSON。
- 四项校验：正文保存（步骤 7）自动记录；不经步骤 7 的写入路径可在面板「按磁盘正文重算」，口径复用 `analyzeBodyFormat` / `detectPerspectiveMix` / `detectHookCoverage`。
- 章节号解析统一口径为 `shared/chapter-ref.ts#chapterNumber`（支持「第十二章」等中文数字）；本轮把生成后校验、仪表盘扫描都对齐到它。
- 已知语义：质量闸门 `passed` 只看结构层 + 人物一致性高严重度；规则层（冲突/AI 词）降级为报告项，不再一票否决。

## 3. 问题清单

| 编号 | 级别 | 现象 | 期望 | 状态 |
| --- | --- | --- | --- | --- |
| QL-01 | P1 | 生成后校验 `chapterNumOf` 与伏笔「计划回收」只认阿拉伯数字：中文数字章（第十二章）章号为 0，伏笔逾期与已记录矛盾两项被静默跳过却返回「通过」（假通过） | 与章节列表同口径解析章号，中文数字章同样执行两项检查 | done |
| QL-02 | P1 | 仪表盘 `refreshData` 无代次：快速切时间范围时，旧范围的慢请求晚到会覆盖新范围图表 | 旧代次完成后不得覆盖新代次 | done |
| QL-03 | P1 | 仪表盘单章读盘/评分抛错使整盘刷新 reject，图表停在半截且无提示 | 跳过失败章、记录 warn，其余章继续 | done |
| QL-04 | P1 | 质量闭环 busy 期间仍可切章/切项目，异步校验/修订结果落到新章节标题下 | 进行中禁用项目/章节下拉并守卫切换 | done |
| QL-05 | P1 | 章节列表含「只建步骤目录、无正文」的骨架章，可对其运行校验并显示「通过」 | 只列已有正文的章 | done |
| QL-06 | P2 | 仪表盘 `scanChapters` 用 `parseInt` 解析章号，中文数字章被过滤成 0 后整章丢弃 | 复用 `chapterNumber` | done |
| QL-07 | P2 | 仪表盘导出在评分未完成时写出 0 分假数据 | 导出前先确保当前范围已评分 | done |
| QL-08 | P2 | 面板模型遇缺 `kinds`/`revisionRounds`/`checkedAt` 的脏记录会整份读取抛错 | 缺字段按 0 兜底 | done |
| QL-09 | P2 | 定向修订确认框等待期间 busy 仍为空，可触发其它操作导致并发修订 | 弹确认前先占 busy，取消后复位 | done |

## 4. 关键决策

- 2026-12-01：章号解析不新增实现，统一复用 `shared/chapter-ref.ts#chapterNumber`，避免四处各自 `parseInt`/正则漂移（QL-01/QL-06 同源）。
- 2026-12-01：仪表盘并发用「刷新代次」而不是禁用下拉——切范围要即时响应，旧请求完成后静默丢弃比锁住 UI 更符合预期。
- 2026-12-01：单章评分失败选择「跳过该章」而非整盘失败；质量面板是软视图，局部缺失比空白整页更好。
- 2026-12-01：质量闭环只列有正文的章（与仪表盘一致），骨架章不参与校验，避免「对空章报通过」。

## 5. 验收记录

| 日期 | 操作 | 结果 | 证据 |
| --- | --- | --- | --- |
| 2026-12-01 | 定向单测（6 文件） | 54 passed | `vitest run post-generation-check / quality-panel / quality-dashboard-modal / quality-loop-model / four-check-trend-wiring / quality-gate` |
| 2026-12-01 | 类型检查 | 通过 | `npm run typecheck` |
| 2026-12-01 | Lint | 0 error（156 warning 为既有基线） | `npm run lint` |
| 2026-12-01 | 全量门禁 | 见本轮 preflight | `npm run preflight` |

## 6. 测试清单

- 纯逻辑：`tests/unit/shared/quality-loop-model.test.ts`、`tests/unit/services/quality-panel.test.ts`（含脏记录兜底）、`tests/unit/services/post-generation-check.test.ts`（含中文数字章）
- UI/DOM：`tests/unit/ui/quality-dashboard-modal.test.ts`（含中文数字章扫描）、`tests/unit/ui/quality-loop-four-check-trend-wiring.test.ts`
- 回归：`tests/unit/engine/quality-gate.test.ts`、`tests/unit/services/four-check-store.test.ts`、`tests/unit/shared/chapter-four-checks-model.test.ts`、`tests/unit/shared/four-check-trend.test.ts`
- 实机（reload 后）：默认有项目/无项目、空历史、切章/切项目、运行校验、定向修订取消/确认、四项校验重算、仪表盘切范围与导出

## 7. 剩余 backlog（P2/P3）

- [ ] `ui/quality-loop-modal.ts`（384 行）、`ui/quality-dashboard-modal.ts`（470 行）按「渲染/取数/导出」拆文件
- [ ] `engine/quality/quality-score-engine.ts`（1848 行）、`engine/quality/deviation-detector.ts`（1860 行）尚未按本轮深度复审
- [ ] 四项校验「最近 N 章」趋势只显示已记录章；可补未记录章的占位
- [ ] 仪表盘 `activeDimension` 在范围切换后清理已做，但导出仍可能读到旧维度（低概率）

## 8. 交接备注

- 下一轮建议从 `engine/quality/quality-score-engine.ts` 与 `engine/quality/deviation-detector.ts` 入手（本模块最大、最未被审的两块）。
- 已知坑：任何「章号」解析一律走 `shared/chapter-ref.ts`，不要再写 `parseInt(match(/\d+/))`；任何异步取数结果回写 UI 前先判代次/身份。
