# 读者互动（reader-interaction）

> 状态：stable（MVP 交付 2026-12-01，按段揭示与结果导出 2026-12-01 补齐，并发防重 2026-12-02，持久化损坏防护 2026-12-05）　｜　最后更新：2026-12-05　｜　Owner：trae

## 1. 定位

- 用户视角：作者在场景卡上挂「选择 / 投票 / 评论」互动点；读者在只读预览里读正文并做出选择，选择记录回到项目目录，供作者复盘。
- 代码入口：
  - 模型与校验：`shared/reader-interaction.ts`
  - 存储：`services/reader-interaction-store.ts`
  - 作者编辑：`ui/reader-interaction-modal.ts`（场景卡工具栏 🎯）
  - 读者预览：`ui/reader-preview-view.ts`（`VIEW_TYPE_READER_PREVIEW`）
  - 命令：`shared/command-ids.ts#READER_PREVIEW`、`core/command-registry.ts`、`ui/command-ui-executor.ts`、`main.ts#openReaderPreview`
- 数据：
  - 互动点：`<项目>/05-读者互动/interactions.json`
  - 选择记录：`<项目>/05-读者互动/responses/<章节>.json`
  - 导出报告：`<项目>/05-读者互动/导出/<章节>-互动结果.md`（知识库/互动结果，不属于正文）
  - 损坏留档：`<项目>/05-读者互动/interactions.corrupt-<时间戳>.json`、`<项目>/05-读者互动/responses/<章节>.corrupt-<时间戳>.json`（只在解析失败时生成，不参与读取）

## 2. 现状（事实）

### 2.1 作者侧

- 场景卡编辑器工具栏新增「🎯」按钮，打开 `ReaderInteractionModal`，绑定当前项目、`第N章`、场景序号。
- 表单字段：类型（选择/投票/评论）、问题、选项（每行一个）、揭示片段（可选）。
- 校验：章节必填、场景序号 > 0、问题必填；选择/投票至少两个选项；评论不要求选项。
- 已有互动点可编辑 / 删除；保存走 `ReaderInteractionStore.upsert`，`withWriteLock` 串行化。
- 保存带 `saving` 重入锁，双击只提交一次；列表渲染带 `listSeq` 代际，连续保存/删除只允许最后一次结果落到列表，关闭后迟到结果直接丢弃。
- 写入前重新校验数据文件：解析失败时先把原始内容留档为 `*.corrupt-<时间戳>.json` 再按空集合重建；文件存在但读不出（占用/权限）或留档失败时**中止本次写入**并提示「保存/删除互动点失败（互动数据文件可能损坏，详情见控制台日志）」，绝不拿空集合覆盖原文件（AR43）。

### 2.2 读者侧

- 命令面板「📖 读者预览」打开独立 `ItemView`；左栏章节列表来自 `getChaptersForProject`，右栏正文只读。
- 正文读 `vault.cachedRead`，只剥 frontmatter 展示，不回写；按空行切成 `.nw-rp-paragraph` 逐段渲染（段内单换行保留）。
- 互动点按 `chapter` 过滤后走 `layoutInteractions` 按段揭示：`revealAfter` 命中的段落后插入该点卡片（同段多点保持原顺序）；无锚点或锚点未命中退化到正文末尾的互动区，并在卡片顶部提示「未在正文找到揭示锚点」——宁可退化到末尾也不丢点。
- 选择/投票渲染按钮，评论渲染文本框；提交期间用局部 `submitting` 锁并禁用按钮，防双击重复写同一回应，失败恢复按钮并提示「提交失败，请重试」；提交后写 `responses/<章节>.json` 并刷新为「已选择」。
- 顶部「导出互动结果」按钮把本章互动点 + 回应按 `buildInteractionReport` 生成 Markdown（票数与百分比、评论逐条、揭示位置），写入 `05-读者互动/导出/`；无互动点时只提示不落盘。
- 互动点不存在时只显示正文，不显示空互动区。
- 互动点/选择记录读取失败时预览按「无互动」降级展示（不抛错打断正文渲染），日志 warn；保护点在写入口，只读一次不会产生副作用。

### 2.3 边界

- 不修改章节正文、frontmatter、Scene 展开文件；导出报告只新增 `05-读者互动/导出/` 下的文件。
- 不做账号/云端同步；选择记录只在本 vault。
- 不做实时多人互动；当前是单机读者预览。

## 3. 问题清单

| 编号 | 级别 | 现象 | 期望 | 状态 |
| --- | --- | --- | --- | --- |
| R-01 | P1 | 作品无法与读者形成互动闭环 | 场景互动点 + 只读预览 + 选择记录 | done |
| R-02 | P2 | 互动点只能按场景挂，不能按句/段挂 | `revealAfter` 命中段落后揭示，未命中退化到末尾 | done（2026-12-01） |
| R-03 | P2 | 选择结果没有统计视图 | 预览内不再加图；导出报告给票数与百分比 | partial（导出已含统计，分布图 open） |
| R-04 | P2 | 评论没有审核/导出 | 评论逐条进导出报告；删除确认仍走原弹窗 | done（导出部分，2026-12-01） |
| R-05 | P1 | 数据文件损坏/读不出被当空集合，任意一次保存/删除静默覆盖全部互动点与选择记录且不留档 | 解析失败先留档再重建；读不出或留档失败中止写入并提示；只读展示保持降级 | done（2026-12-05，AR43） |

## 4. 关键决策

- 2026-12-01：互动点独立存 `05-读者互动/`，不塞进 Scene 卡字段。理由：Scene 卡是写作契约，互动是读者层数据，混在一起会让场景审计与序列化变复杂。
- 2026-12-01：读者预览只读正文，不提供编辑。理由：避免读者视图变成第二个编辑器，写入路径仍由协同写作/工作台负责。
- 2026-12-01：选择记录按章一文件，便于按章复盘与后续导出。
- 2026-12-01：评论与选择共用 `ReaderResponse`，不引入第二套记录格式。
- 2026-12-01：按段揭示用「段落包含锚点」匹配（`paragraphs.findIndex(p => p.includes(anchor))`），不做句内偏移。理由：作者填的是人写片段，标点/空格不稳定，精确偏移会频繁失配；退化到末尾只是位置不理想，不会丢互动点。
- 2026-12-01：导出报告写 Markdown 到 `05-读者互动/导出/`，不写 CSV。理由：观察者要直接读，Markdown 免转义且能和 vault 内其他产物统一；`buildInteractionReport` 是纯函数，后续要 CSV 再加一层渲染即可。
- 2026-12-01：导出不修改正文、不碰 `responses/`，只新增文件。理由：导出是只读视图的副产物，任何回写都会让「读者预览只读」的边界失效。
- 2026-12-02：保存/列表/提交都加客户端重入保护，而不是在 `recordResponse` 按 `interactionId` 去重。理由：同一读者对同一互动点可能有多条评论，按 id 去重会误删合法记录；重入只应拦「同一次用户操作被双击」。
- 2026-12-05：读写语义分离——`list()` / `listResponses()` 对损坏继续降级为空集合（展示路径），写入口 `upsert` / `remove` / `recordResponse` 统一先经 `loadPointsForWrite` / `loadResponsesForWrite` 校验：解析失败先留档再重建，读不出或留档失败直接抛错中止。理由：损坏后「展示为空」只是观感问题，而「拿空集合合并再覆盖写」会永久洗掉用户数据；留档是唯一能从插件内恢复原文的路径。未把写盘改成临时文件 + rename 的原子写，留作后续候选。

## 5. 验收记录

| 日期 | 操作 | 结果 | 证据 |
| --- | --- | --- | --- |
| 2026-12-01 | `npx vitest run tests/unit/shared/reader-interaction.test.ts tests/unit/services/reader-interaction-store.test.ts` | 12 条通过（切段/锚点/退化/报告/导出落盘） | vitest |
| 2026-12-01 | `npm run typecheck` | EXIT 0 | tsc |
| 2026-12-01 | `npm run preflight` | 见本轮收口结果 | preflight 日志 |
| 2026-12-01 | 实机（P0–P3 验收，开发库；spec 已下线） | 场景卡 🎯 建互动点（2→3 条）→ 读者预览点选项 → `05-读者互动/responses/第1章.json` 落盘、正文字节不变 | `P0P3_READER_RESPONSES [{"interactionId":"ri-choice","choice":"破门",...}]`，截图 `D:/nw-dev-vault/_verify/p0p3-1796137244960/D-reader-preview.png` |
| 2026-12-01 | 实机（按段揭示 + 导出，dev vault） | 正文切 4 段、锚点在第 3 段（index 2）、选择卡片紧跟锚点段、评论点留末尾互动区且无缺失提示；导出报告 269 B 落 `05-读者互动/导出/第1章-互动结果.md`，正文零改动 | `P0P3_READER_LAYOUT {"paragraphs":4,"anchorIndex":2,"inlineCards":1,"cardRightAfterAnchor":true,"trailingCards":1,"anchorHints":0}`、`P0P3_READER_EXPORT`、1 passed 22.5s、截图 `_verify/p0p3-1796138154789/D-reader-preview-anchored.png` |
| 2026-12-02 | `npx vitest run tests/unit/ui/reader-interaction-modal-race.test.ts tests/unit/ui/reader-preview-chapter-race.test.ts` | 5 条通过（双击保存只 upsert 一次、迟到列表不覆盖、双击选项只 recordResponse 一次、切章丢弃旧章结果、切章先清旧互动） | vitest |
| 2026-12-02 | `npx tsc --noEmit -p tsconfig.json` | EXIT 0 | tsc |
| 2026-12-05 | `node node_modules/vitest/vitest.mjs run tests/unit/services/reader-interaction-store-corrupt.test.ts tests/unit/services/reader-interaction-store.test.ts tests/unit/ui/reader-interaction-modal-write-failure.test.ts tests/unit/ui/reader-interaction-modal-race.test.ts --reporter=dot` | 4 文件 16 条通过（损坏留档/中止写入/展示降级/UI 失败提示）；旧存储实现 6 failed / 2 passed、旧弹窗 2 failed | vitest |
| 2026-12-05 | `node node_modules/typescript/bin/tsc --noEmit` | EXIT 0 | tsc |

## 6. 测试清单

- 纯逻辑：`tests/unit/shared/reader-interaction.test.ts`（必填/选项/评论、空行切段、锚点命中/退化、报告票数与百分比）
- 存储：`tests/unit/services/reader-interaction-store.test.ts`（upsert 覆盖、按章记录、删除、导出路径）
- 损坏语义：`tests/unit/services/reader-interaction-store-corrupt.test.ts`（互动点/选择记录解析失败留档重建、读不出中止且原文不动、留档失败中止、`list`/`listResponses` 降级不写盘、正常写入不产留档）
- 契约：命令注册（`tests/unit/core/command-registry.test.ts`）、i18n 键（`check:i18n`）
- UI 并发：`tests/unit/ui/reader-interaction-modal-race.test.ts`（保存重入、列表代际）、`tests/unit/ui/reader-preview-chapter-race.test.ts`（切章代际、旧互动清空、选项双击防重）
- UI 失败提示：`tests/unit/ui/reader-interaction-modal-write-failure.test.ts`（保存失败 Notice、删除失败 Notice 且列表只刷新一次）
- 实机：无项目空态 / 无章节空态 / 有互动点选择 / 评论提交 / 重复进入已选择态 / 正文哈希不变 / 锚点揭示位置 / 导出报告落盘

## 7. 剩余 backlog（P2/P3）

- [x] `revealAfter` 在预览中按段落揭示，而不是一次性展示全部互动点。（2026-12-01）
- [x] 选择结果统计与导出（Markdown 报告）。CSV 仍未做。
- [ ] 互动点按句/段挂载，而非只按场景（当前是「锚点片段包含匹配」，不是结构化段 ID）。
- [ ] 读者预览的阅读排版（字号、行距、夜间模式）。

## 8. 交接备注

- 互动点 id 由弹窗生成 `ri-<timestamp>-<random>`；编辑时沿用原 id，新增才生成。
- 章节键统一用 `第N章`，与 `getChaptersForProject` 的 `chapter` 字段一致；文件名会去掉空白与非法字符。
- 任何新增写入都必须走 `withWriteLock`，并保持 `write-entry-allow` 注释（JSON 不走 Markdown 写入通道）。
- 写入口不要直接调 `list()` / `listResponses()` 再合并：它们对损坏降级为空集合，必须走 `loadPointsForWrite` / `loadResponsesForWrite`（解析失败留档重建、读不出中止）。展示路径继续降级即可，不要为了「看见错误」让只读视图抛错（AR43）。
- 导出报告的文件名会去掉空白与 `\\/:*?"<>|`，章节键仍是 `第N章`；报告生成是纯函数 `buildInteractionReport`，要加 CSV/XLSX 只加渲染层，不改存储。
- 在预览里做布局判断请只用 `splitReaderParagraphs` + `layoutInteractions`，不要在视图里自写切段或锚点匹配。
