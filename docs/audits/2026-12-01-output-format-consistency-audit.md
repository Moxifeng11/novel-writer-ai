# 跨模块输出格式一致性审计（2026-12-01）

> 类型：历史快照（时间点报告）· 第 162 轮
> 范围：`engine/ services/ shared/ ui/` 中「写入口 ↔ 读入口」的格式契约
> 结论口径：只认三种——**一致**（附位置）/ **不一致**（附读写两侧 + 影响 + 严重度）/ **无法判定**
> 原则：先确认是不是问题，再修；不为「看着像」改代码。

## 0. 结论摘要

| 维度 | 结论 | 处理 |
| --- | --- | --- |
| 1. 章节状态词汇 | **不一致（已修）** | 11 处调用方绕开 `shared/chapter-status.ts` 唯一口径 |
| 2. 单元身份解析 | **不一致（已修）** | `mode-unit-writer` 自写 `/第(\d+)(节\|集)/` |
| 3. frontmatter 标题键 | **不一致（已修）** | `listModeUnits` 旧结构分支只认 `标题` |
| 4. 场景细纲编解码 | 一致 | `serializeScene` ↔ `parseScenes` 键与中文枚举可互逆 |
| 5. 落盘 JSON | 一致 | 质量历史经 `shared/quality-history` 单一编解码 |
| 6. Agent 工具 I/O | 一致（阶段 A 已补测） | `list/read/write` 共用 `resolveProjectChapters` |
| 7. 导出/编译 | 一致 | `collectModeManuscript` 输出与编译器入参同构 |
| 8. 表单保存/审查 | 一致（除维度 1 的状态判断） | 表单字段键由 `BodyWriter`/`mode-unit-writer` 单点写入 |

**根因**：`shared/chapter-status.ts` 早在 B4/C2 就被定为「全仓唯一状态词汇」，但它只提供了函数，
没有强制调用方使用；各模块继续用字面量比较与全文子串匹配，形成多套口径。

## 1. 章节状态词汇（P1，已修）

唯一真源：`shared/chapter-status.ts`

- `normalizeChapterStatus(raw)`：`草稿/待写/draft → pending`、`已写/已生成/需修改 → written`、`已结算/已完稿/已完成/done → settled`
- `isWrittenOrSettledStatus(raw)` / `isChapterWrittenRecord(status, hasBody, size)`
- `readFrontmatterStatus(text)`：只读 frontmatter，避免正文出现同名字样

### 不一致点（修复前 → 修复后）

| 位置 | 修复前 | 影响 | 已改为 |
| --- | --- | --- | --- |
| `shared/mode-content.ts#findNextModeUnit` | `!== 'written' && !== 'settled'` | `已完稿/已结算` 单元仍被当作「下一章」，续写会重写已完成单元 | `isWrittenOrSettledStatus` |
| `ui/full-writer-view.ts` 下一单元建议 | 同上 | 同上 | 同上 |
| `ui/full-writer/creation-flow-state.ts` | `status === 'settled'` | 旧中文结算值不计入「已结算」，创建流程阶段进度偏低 | `normalizeChapterStatus(...) === 'settled'` |
| `ui/full-writer/unit-writer-controller.ts` 列表/状态/按钮（3 处） | `=== 'written' \|\| === 'settled'` | 已完成单元显示「待写」，头部状态与列表不一致 | `isWrittenOrSettledStatus` |
| `ui/export-manuscript-modal.ts` | 同上 | 旧值单元被计入「未完成」告警 | 同上 |
| `ui/co-writing/settlement-actions.ts#shouldShowSettlementBadge` | `content.includes('status: ...')` | 正文出现同名字样会误判；`已完稿` 永远显示「待结算」 | `readFrontmatterStatus + normalizeChapterStatus` |
| `ui/full-writer/title-bar-controller.ts` | 字面量比较 | 旧值章节标题栏不显示完成态 | `isWrittenOrSettledStatus` |
| `ui/story-linkage-modal.ts` | 字面量比较 | 旧值章节在联动视图显示未完成 | 同上 |
| `ui/continue-chapters-modal.ts`（2 处） | 字面量比较 | 续写起点回退到更早章节 | 同上 |
| `engine/foreshadow-manager.ts` | 字面量比较 | 旧值章节不参与伏笔回收统计 | 同上 |
| `engine/settlement-engine.ts` | 字面量比较 | 旧值章节被重复结算扫描 | 同上 |
| `ui/states/chapter-state-manager.ts`（2 处） | `settled \|\| 已完稿`（漏 `已结算`） | 协同写作状态与结算引擎不一致 | `normalizeChapterStatus` / `isWrittenOrSettledStatus` |
| `engine/chapter-utils.ts` | 全文 `includes('status: written')` | 正文误命中；漏 `已结算` | `readFrontmatterStatus + isWrittenOrSettledStatus` |
| `ui/rebuild-chapters-modal.ts` | 全文 `includes(...)` | 同上，重建时可能保留骨架 | 同上 |

回归测试：
- `tests/unit/shared/mode-content.test.ts` 新增「旧中文结算值不算待写」
- `tests/unit/ui/co-writing-settlement-actions.test.ts` 改为「已完稿是旧结算值，不再显示待结算」+ 正文同名字样不干扰
- `tests/unit/shared/chapter-status*.test.ts` 既有别名断言保持通过

> 说明：`co-writing-settlement-actions.test.ts` 旧断言把「已完稿」当 written，与
> `chapter-status.ts` 的 `SETTLED_STATUS_VALUES` 冲突。本轮以唯一真源为准修正测试，
> 而不是保留两套定义。

## 2. 单元身份解析（P2，已修）

唯一真源：`shared/mode-content.ts#parseModeUnitPath`

| 位置 | 问题 | 修复 |
| --- | --- | --- |
| `engine/mode-unit-writer.ts#createBodyWriterUnitFilePort` | 自写 `path.match(/第(\d+)(节\|集)/)`，与扫描/读取口径分离；命名变体一变就「列表有、写不进」 | 改用 `parseModeUnitPath(path, mode)` |

保留：`readUnitNumber`（扫描时只需要编号与模式，且需支持文件名/路径两处）；其模式与
`parseModeUnitPath` 一致，属于同一真源文件的内部实现，不构成第二套口径。

## 3. frontmatter 标题键（P3，已修）

`shared/mode-content.ts#listModeUnits` 旧结构回退分支只读 `frontmatter['标题']`，而
`unitInfo()` 同时接受 `标题` 与 `title`。同一个扫描函数对「新结构/旧结构」给出不同标题结果。

修复：旧结构分支同样 `标题 || title`。

## 4. 场景细纲编解码（一致）

- 写：`ui/full-writer/scene-outline-format.ts#serializeScene`（英文键 + 中文枚举标签）
- 读：`ui/full-writer/scene-outline-controller.ts#parseScenes`（英文键优先、中文旧键回退；
  `内在/外在/人际`、`打脸/升级/揭秘/收获`、`完成/进行` 均可逆）
- 标题：`engine/scene-expander.ts#parseSceneHeadings` 已是唯一入口（CHANGELOG 记录）
- 跨章复制目标：本轮新增纯函数 `listCopyTargets`，复用 `parseStepChapterPath`

未发现「写进去读不出」的字段。

## 5. 落盘 JSON（一致）

`services/quality-history-store.ts` 只通过 `shared/quality-history.ts` 的
`parseQualityHistoryFileDetailed` / `serializeQualityHistoryFile` 读写；追加走项目级串行队列，
读到坏数据先留档。未发现写读键不一致。

## 6. Agent 工具 I/O（一致，阶段 A 已补测）

`ui/services/agent-port.ts` 的 `readChapter` / `writeChapter` 共用
`resolveProjectChapters`（按 `.project` 模式分流）。新增
`tests/unit/ui/agent-port-write-chapter.test.ts` 证明：
- 短篇「节」/剧本「集」写入分派 `chapterNum/chapterLabel/title/path`
- 跨模式查询不误命中（短篇查「第3集」为空）

## 7. 导出/编译（一致）

`shared/mode-content.ts#collectModeManuscript` 输出的 `chapter` 已是 `第N节/集`；
`engine/export/manuscript-compiler.ts#formatChapterLabel` 仅在传入 `unitLabel` 时重写 `第N章`，
对已是 `第N节` 的标签是幂等的。未发现导出丢章。

## 8. 表单保存/审查（一致，除状态判断）

短篇/剧本表单字段由 `engine/mode-unit-writer.ts#applyUnitFrontmatter` 单点写入
（`标题` / `status` / `word_count`），读取侧 `listModeUnits` 与 `readChapter` 一致。
审查侧的唯一统计入口 `shared/chapter-progress.ts#summarizeChapterProgress` 使用
`isChapterWrittenRecord`。本轮修掉的字面量判断都位于审查/展示的旁路。

## 9. 残留与后续

- 历史快照允许过期；若后续新增读取方，必须复用 `shared/chapter-status.ts` 与
  `shared/mode-content.ts#parseModeUnitPath`（规则见 `docs/STANDARD.md` R-A5）。
- `docs/STANDARD.md` 新增 `check:format-contracts` 棘轮门禁，禁止新增字面量状态比较、
  全文 `status:` 子串匹配与自写单元正则。
