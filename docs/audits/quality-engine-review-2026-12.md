# 质量评分与偏离检测复审（2026-12）

> 范围：`engine/quality/quality-score-engine.ts`（QSE）与 `engine/quality/deviation-detector.ts`（偏离检测），连带其唯一生产内核 `engine/writing-quality-engine.ts`（WQE）与 `engine/plot-divergence-engine.ts`。
> 结论：无 P0（无崩溃/数据损坏）；4 项 P1、2 项 P2，已全部修复并补回归。未发版，故不写 CHANGELOG 版本节点。

## P1

### P1-1 用字检测把「的字」当错别字（WQE + QSE fallback）
- 证据：`engine/writing-quality-engine.ts` 的 `COMMON_TYPO_PATTERNS` 首项为 `/的得地/g`，命中即 `typoScore = 0` 并产生 high 级 issue；QSE fallback 复制了同款 `/的得地/`、`/在再/`、`/那哪/`、`/已以/` 字符类。任何正常中文都含「的」，所有章节恒被判用字错误。
- 修复：新增 `shared/typo-rules.ts`，`TYPO_PAIRS` 从 `shared/manuscript-precheck.ts` 迁出（51 对真实错词，如「既使→即使」），`findCommonTypos(text)` 逐对 `indexOf`。WQE 与 QSE 删除字符类启发式，改用该函数；`scanTypos` 同步改为复用，行为不变。
- 回归：`tests/unit/shared/typo-rules.test.ts`（4 例）、WQE/QSE 的「正常使用 的/在/那/已 不报用字问题」与真实错词命中用例。

### P1-2 QSE 上下文跨章残留
- 证据：`syncV1Context` 只 `updateOptions` 本次传入的键，后一次调用没给的名单/大纲/关键词沿用上一次（跨章、跨项目串味）。但全空上下文不得清空构造时配置的名单（`tests/unit/engine/quality/quality-score-engine-v1-context.test.ts` 已锁定）。
- 修复：`WritingQualityEngine#getOptions()` 返回选项快照；QSE 构造时记录 `v1Baseline`，`syncV1Context` 对缺席字段回退 baseline（`characterNames` / `chapterOutline` / `mainlineKeywords` 三键总是全传），并保留「首次全空不动内核」的早退。
- 回归：新增「上一次调用的名单不会残留到下一次」，原有「上下文缺席时不清空构造时名单」仍通过。

### P1-3 偏离检测在业务链路不可达
- 证据：全仓 `detectDeviation(` 仅有定义 `engine/heavy-task-worker-manager.ts:205`，无调用方；协同顶栏 `ui/monitor-panel-b.ts:199` 直接 `createPlotDivergenceEngine()` → `runDivergenceEval`（:342）→ `evaluate`（:346）；`RealtimeMonitor` 类已删除，但 `docs/DEVELOPMENT.md` 仍描述其接线。
- 处理：不强行复活死路径。文档改为按「引擎」而非按「类」约束（worker 走 `DeviationDetector`，面板 B 直连引擎，新增入口必须复用同一组纯计算引擎）；`RealtimeMonitor` 段落标注已下线，保留并发守卫与 AbortSignal 摘除两条历史教训。
- 后续：若要让 worker 的 `deviation:detect` 任务真正被消费，应作为独立需求接入调用方，不能靠文档假设。

### P1-4 偏离主线上下文串味
- 证据：`detectMainline` 调 `PlotDivergenceEngine#updateOptions({ chapterOutline, mainlineKeywords })`，而 `updateOptions` 对 `undefined` 不更新，后一章没给大纲/关键词时沿用前一章。
- 修复：显式传 `?? ''` / `?? []` 清场。
- 回归：断言无上下文时 `updateOptions` 收到 `{ chapterOutline: '', mainlineKeywords: [] }`。

## P2

### P2-1 CRLF 正文的 frontmatter 未剥离
- 证据：WQE、QSE、DeviationDetector、PlotDivergenceEngine 四处 `cleanText` 只用 `/^---\n[\s\S]*?\n---\n?/`，CRLF 文件不匹配，frontmatter 计入字数并参与评分。
- 修复：统一为 `/^---\r?\n[\s\S]*?\r?\n---\r?\n?/`；WQE、QSE、DeviationDetector 各补 CRLF 回归（`wordCount` 等于正文长度）。

### P2-2 增量跳过把「有大纲」误判为「无数据源」
- 证据：`canSkipType` 的 mainline 分支只看 `mainlineKeywords`，为空即跳过；但 `detectMainlineFallback` 会用 `chapterOutline` 提取关键词，纯大纲场景整类漏检。
- 修复：关键词为空且有 `chapterOutline` 时先 `extractKeywords(chapterOutline)` 再判定；仍为空才跳过。
- 回归：仅给大纲 + `changedRange` 时 mock 引擎被调用且 `typeScores.mainline > 0`。

## 验证

- 定点 vitest：WQE、QSE、QSE v1-context、DeviationDetector 主/rules、manuscript-precheck、typo-rules 共 7 文件 226 例通过。
- `npm run preflight` 全绿（exit 0）：全量测试 1099 文件 / 11264 例（11261 passed，3 skipped）；lint 0 errors / 156 既有 warnings；`check:docs`、`check:doc-anchors`、`check:standard-map`、`check:workers-inline`、`build`、`check:bundle`、`check:release` 均通过。
- `shared/workers-inline.generated.ts` 因 quality worker 打包了本轮修改的 WQE/QSE，随源码变化重新生成；连续两次生成 SHA-256 一致（`B6DBA0…4998`），确认可复现，非环境漂移。
