# 专属语料库（knowledge-corpus）

> 状态：stable（MVP 交付 2026-12-01；语义检索 + 人工编辑/合并 2026-12-01；列表并发防护 2026-12-02；损坏留档 2026-12-05）　｜　最后更新：2026-12-05　｜　Owner：trae

## 1. 定位

- 用户视角：把知识库拆解出的向量样本聚合成「梗 / 桥段 / 钩子 / 场景模式」素材库，写作时按当前场景检索并注入提示词，解决「有向量、没有可直接用的梗」。
- 代码入口：
  - 类型：`engine/corpus/corpus-types.ts`
  - 构建：`engine/corpus/corpus-builder.ts`
  - 检索：`engine/corpus/corpus-retriever.ts`（关键词 + 语义混合）、`engine/corpus/corpus-merge.ts`（人工编辑/合并纯函数）
  - 存储：`services/corpus-store.ts`
  - 注入：`engine/knowledge-injector.ts#buildCorpusInjection`
  - 组合根：`engine/engine-registry.ts`（`KnowledgeInjector` 注入 `CorpusStore`）
  - UI：`ui/views/knowledge-base-view.ts`（语料库页签）、`ui/views/corpus-entry-edit-modal.ts`（编辑弹窗）、`ui/co-writing-view.ts#renderCorpusHits`
- 数据：`<插件根>/data/knowledge-corpus/index.json`（与 `data/knowledge-vectors` 同层，全局共享），结构 `{ version, updatedAt, entries: CorpusEntry[] }`。路径由 `shared/paths.ts#pluginDataFile('knowledge-corpus/index.json')` 提供——`vault.adapter` 是 vault 相对口径，写裸 `data/...` 会落到写作 vault 根目录。

## 2. 现状（事实）

### 2.1 构建

`buildCorpusEntries(samples, now)` 把 `KnowledgeVectorSample` 映射为 `CorpusEntry`：

| 向量维度 | 语料 kind |
| --- | --- |
| `technique` | `trope` |
| `structure` | `scene-pattern` |
| `character` | `trope` |
| `foreshadow` | `hook` |
| `canon` | `technique` |
| `original` | `scene-pattern` |
| `style` / `rhythm` | 跳过（属于文风，不是梗） |

- 条目 `id` 为 `corpus-${hashText(`${bookId}|${dimension}|${category}|${sampleText}`)}`，重复构建幂等；同书同维度同类别同文本才合并。
- `quality` 目前固定 50（占位，未接样本分数）；`tags` 带维度与来源标签；`genreIds` / `sourceBookIds` / `sourceVectorIds` 保留归因。
- 构建同时把来源样本的向量复制到 `CorpusEntry.vector`（旧数据可缺）：语义检索直接用它，不必二次调用嵌入模型编码语料。
- 构建入口在知识库视图「语料库」页签，读 `plugin.knowledgeVectorStore.getAllSamples()`；无样本时给空态，不伪造条目。
- 读快照前先 `await store.reloadIfChanged()`：向量库是懒加载，本次会话还没检索过时内存里是空 Map，直接读会把「磁盘上有向量」误报成「没有可用的拆解结果」。

### 2.2 存储

- `CorpusStore.listAll()` 每次回源文件，不做内存缓存；`listEnabled()` 过滤 `disabled`。索引解析失败/读不出时只降级为空数组展示（知识库视图不报错、不阻断列表渲染），日志 warn 说明原因。
- 写入口（`upsertMany` / `setDisabled` / `remove`）不走 `listAll()`，统一走 `loadForWrite()`：文件不存在 → 按空库写；解析失败 → 先把原始内容留档为 `index.corrupt-<时间戳>.json` 再重建；文件存在但读不出（占用/权限/同步冲突）→ 抛错中止写入，原文件与索引都不动。理由：一次「合并空数组 + 覆盖写」会静默洗掉最多 5000 条用户语料（AR42）。
- 留档失败时同样中止写入（`archiveCorrupt` 返回 false → 抛出「已中止写入以免覆盖原文件」）：宁可本次写入失败，也不覆盖不可恢复的数据。知识库页签的启停按钮对中止给出提示，编辑/合并/构建入口沿用各自失败 Notice。
- `upsertMany` 走 `withWriteLock('knowledge-corpus-state')`，按 `id` 合并，最多 5000 条，超出按 `createdAt` 保留最新。
- `setDisabled` / `remove` 同样在写锁内读-改-写。
- 语料库是全局共享，不按项目分文件；项目只通过 `genreIds` / `sourceBookIds` 影响检索排序。
- 落盘路径唯一出口是 `pluginDataFile()`：`vault.adapter` 的 `data/...` 是 **vault 根**，与 `knowledge-vectors`（`pluginDataDir()`）不是同一层；`tests/unit/services/corpus-store.test.ts` 用「写入路径必须等于 `.obsidian/plugins/novel-writer-ai/data/knowledge-corpus/index.json`」锁死这条。

### 2.3 检索与注入

- `retrieveCorpus(entries, query)`：先按 `kind` / `genre` / `tag` 过滤，再对 `title` / `summary` / `tags` 做关键词命中；`sceneType` 命中 +8、tag +4、token +3；无命中返回空，不硬塞。
- 语义混合：调用方把 `query.vector` 传进来且条目带 `vector` 时，额外叠加余弦相似度分。阈值 0.45、满分 6（`Math.round(similarity * 6)`）——刻意低于「标签命中 +8」，保证作者显式标签优先于语义近义；同分再比 `quality`。向量缺失或维度不一致静默退化关键词，不报错。
- 查询向量由 `KnowledgeVectorStore.embedQueryText(text)` 编码（复用查询向量 LRU 缓存）；嵌入不可用（未装/未启动 Ollama 等）返回 `null`，检索自动退化为纯关键词。查询文本用 `buildCorpusQueryText({ sceneType, objective, outline, text })` 拼装：去空、换行连接、截断 800 字符。
- `KnowledgeInjector.buildCorpusInjection(context)` 在 `injectForSceneExpand` 与 `injectForBodyGeneration` 中追加「可用梗/桥段」段，`topN: 3`；协同写作右栏与它同口径取查询向量。
- 每次命中经 `ragSink` 上报：`book: '语料库'`、`dimension: 'corpus:<kind>'`、`excerpt` 与 `score`，可在知识库监控面板归因。
- 协同写作右栏「🎭 可用梗/桥段」复用同一检索器，只展示不自动写入正文；命中区在**切回知识库页签**时重算（`switchRightTab('knowledge')` → `refreshCorpusHits()`），否则会一直停留在布局创建时的空态（C-06）。

### 2.4 人工编辑与合并

- 编辑：知识库 → 语料库每张卡片的「编辑」按钮打开 `CorpusEntryEditModal`（`ui/views/corpus-entry-edit-modal.ts`），只改标题/摘要/标签；`applyCorpusEdit(entry, edit)` 只覆盖显式字段，标题/摘要 `trim` 后为空时保留原值，标签去空/去重，向量与来源归因原样保留。
- 合并：卡片勾选框多选 ≥2 条 → 工具条「合并选中」→ `mergeCorpusEntries(entries)`：
  - 以 `createdAt` 最早的条目为基准（同时间按传入顺序），沿用它的 `id`；
  - `summary` / `sample` 去重后 `\n\n` 拼接；`tags` / `genreIds` / `sourceBookIds` / `sourceVectorIds` 并集保序；
  - `quality` 取最大、`usageCount` 求和、`createdAt` 取最早；`disabled` 取「全部停用」；
  - 向量只在所有条目维度一致时取质心，否则丢弃向量（宁可退回关键词，也不混用不同嵌入模型的向量）。
- 落盘顺序：先 `upsertMany([merged])` 再删除其余源条目，中途失败最多留下重复条目，不丢内容。筛选切换与重新构建会清空多选状态，避免合并到已隐藏条目。
- 列表渲染带 `corpusRenderSeq` 代际：切筛选/勾选会并发 `listAll()`，只有最后一次请求能清空并追加列表，旧筛选结果不会串进新列表；加载期间保留旧列表，避免空白闪烁。

## 3. 问题清单

| 编号 | 级别 | 现象 | 期望 | 状态 |
| --- | --- | --- | --- | --- |
| C-01 | P1 | 知识库只有向量/RAG，没有跨书可复用梗库 | 全局语料库 + 构建入口 | done |
| C-02 | P1 | 注入只来自当前书知识库，跨书素材无法进入提示词 | `KnowledgeInjector` 增加语料 section + 归因 | done |
| C-03 | P2 | 语料检索是关键词，语义近义梗召不回 | 语义混合检索 + 嵌入不可用退化 | done |
| C-04 | P2 | 语料条目无人工编辑/合并 | 知识库页签加编辑与多选合并 | done |
| C-05 | P1 | 启动期孤儿向量清理会把 `canon:<项目>` 虚拟书向量当无主文件删掉，语料库原料隔夜消失 | 清理跳过 canon 书（文件名是哈希，需读内容判 bookId） | done |
| C-06 | P2 | 协同写作「可用梗/桥段」只在布局创建时渲染一次，构建语料后切回知识库页签仍是空态 | 切回页签时重算命中 | done |
| C-07 | P1 | 索引解析失败/读不出时被当成空库，任意一次语料写入都会用空数组覆盖整库，且原文件不留档 | 解析失败先留档再重建；读不出中止写入并提示 | done（AR42） |

## 4. 关键决策

- 2026-12-01：语料库放全局 `data/knowledge-corpus/`，不按项目复制。理由：梗库的价值在跨书复用；项目差异用 `genreIds`/`sourceBookIds` 排序，而不是物理隔离。
- 2026-12-01：`style` / `rhythm` 不进语料库。理由：文风样本应由写作指纹/风格注入负责，混进梗库会稀释检索。
- 2026-12-01：检索无命中返回空，不回落随机条目。理由：避免「为了有内容而塞不相关梗」，污染提示词。
- 2026-12-01：注入归因 `book: '语料库'`，不伪装成当前书知识库。理由：监控面板必须能区分「本书知识」与「跨书梗」。
- 2026-12-01：协同写作命中区按「切回页签」刷新，不做输入时实时重算。理由：每次检索都回源读 `index.json` + 全量打分，输入高频重算不划算；切页签是用户查看意图的明确信号。
- 2026-12-01：语义分满分 6，低于标签命中 8。理由：作者手打的标签是显式意图，语义相似只是「第二信号」；调高会让近义梗压过场景卡指定的梗。
- 2026-12-01：合并保留最早条目的 id、其余删除。理由：id 变会让「停用状态/外部引用」失去锚点；以最早条目为基准也符合「合并进已有条目」的心智模型。
- 2026-12-01：只有全部条目向量维度一致才保留质心。理由：不同嵌入模型的向量不可比较；混算出的质心会把检索带到错误方向，宁可退回关键词。
- 2026-12-01：编辑只覆盖显式字段（标题/摘要/标签），不碰向量/来源。理由：人工判断的是文案，向量与来源属于拆解产物，编辑不应伪造归因。
- 2026-12-05：语料索引损坏分两类处理——解析失败先留档再重建（可人工抢救），读不出直接中止写入。理由：「写坏了」还能抢救，「读不出来」时任何写入都是拿不可验证的空库去覆盖真数据；留档失败也一律中止（AR42）。

## 5. 验收记录

| 日期 | 操作 | 结果 | 证据 |
| --- | --- | --- | --- |
| 2026-12-01 | `npx vitest run tests/unit/engine/corpus-builder.test.ts tests/unit/engine/corpus-retriever.test.ts tests/unit/services/corpus-store.test.ts` | 10 条通过 | vitest |
| 2026-12-01 | `npm run typecheck` | EXIT 0 | tsc |
| 2026-12-01 | `npm run preflight` | 见本轮收口结果 | preflight 日志 |
| 2026-12-01 | `npx vitest run tests/unit/services/corpus-store.test.ts` | 4 条通过（含落盘路径断言） | vitest |
| 2026-12-01 | 实机 | 开发 vault 构建按钮曾经空转：向量库懒加载未就绪 → 修「构建前先 reloadIfChanged」 | `tests/unit/ui/views/knowledge-base-view.test.ts` 断言调用顺序 reload → samples |
| 2026-12-01 | 实机 | 构建前向量库已加载 3 条样本，点「从拆解结果构建」后样本归零、文件仍不落盘 | 定位为启动期孤儿向量清理把 `canon:<项目>` 虚拟书向量删了（`services/knowledge-base-manager.ts#sweepOrphanVectorArtifacts`）；已加 canon 豁免，见 `docs/modules/knowledge-base.md` §3.13 |
| 2026-12-01 | `npx vitest run tests/unit/engine/corpus-retriever.test.ts tests/unit/engine/corpus-merge.test.ts tests/unit/engine/knowledge-injector-corpus-semantic.test.ts tests/unit/services/corpus-store.test.ts` | 21 条通过（含语义召回、退化、标签优先、合并质心） | vitest |
| 2026-12-01 | 实机（dev vault） | 语料库人工编辑：「双线并行」→「双线并行（人工改）」落盘；勾选「玉佩裂纹」+ 该条合并 → 条目数 3 → 2，合并摘要保留两段原文、来源向量 2 条 | （该 spec 已于 2026-12-02 随 dev vault 机制下线）实机随访 22.8s；日志 `P0P3_CORPUS_EDIT {"id":"corpus-96249225","title":"双线并行（人工改）"}`、`P0P3_CORPUS_MERGE {"title":"玉佩裂纹","sourceVectors":2}`；截图 `D:/nw-dev-vault/_verify/p0p3-1796139205813/C2-corpus-edit-merge.png` |
| 2026-12-01 | 实机（dev vault） | 知识库 → 语料库 → 从拆解结果构建：落盘 3 条（寒夜追逐 / 玉佩裂纹 / 双线并行）；停用「寒夜追逐」后回协同写作知识库页签，命中区只剩 `[scene-pattern] 双线并行`、`[hook] 玉佩裂纹` | （该 spec 已于 2026-12-02 随 dev vault 机制下线）实机随访 21.9s；截图 `D:/nw-dev-vault/_verify/p0p3-1796137244960/E-cowrite-corpus-hits.png`；日志 `P0P3_CORPUS_HITS ["[scene-pattern] 双线并行","[hook] 玉佩裂纹"]` |
| 2026-12-02 | `npx vitest run tests/unit/ui/knowledge-base-corpus-race.test.ts` | 1 条通过：先切到 hook 的后发请求先返回，再返回的 all 请求结果被丢弃，列表只含新筛选条目 | vitest |
| 2026-12-05 | `npx vitest run tests/unit/services/corpus-store-corrupt.test.ts tests/unit/services/corpus-store.test.ts` | 10 条通过（6 条损坏/读失败语义 + 4 条既有存储用例；旧实现 4 failed / 2 passed） | vitest（AR42） |

## 6. 测试清单

- 纯逻辑：`tests/unit/engine/corpus-builder.test.ts`（维度映射、去重、跳过 style/rhythm）
- 检索：`tests/unit/engine/corpus-retriever.test.ts`（kind/genre/tag 过滤、排序、空命中、语义阈值/维度不一致、标签优先、查询文本拼装）
- 注入：`tests/unit/engine/knowledge-injector-corpus-semantic.test.ts`（语义命中、嵌入不可用退化、双重不命中不注入）
- 编辑/合并：`tests/unit/engine/corpus-merge.test.ts`（显式字段覆盖、并集、质心、停用语义）
- 存储：`tests/unit/services/corpus-store.test.ts`（upsert 合并、停用、删除、落盘路径在插件数据目录）
- 存储损坏语义：`tests/unit/services/corpus-store-corrupt.test.ts`（解析失败留档重建、留档失败中止、读不出中止、entries 非数组、索引缺失、listAll 降级）
- UI 并发：`tests/unit/ui/knowledge-base-corpus-race.test.ts`（筛选/勾选并发时旧请求结果不追加到新列表）
- 回归：`tests/unit/engine/knowledge-injector-original-dedup.test.ts`、`tests/unit/engine/co-writer-knowledge-parts.test.ts`
- 实机：无向量样本空态 / 构建后有条目 / 停用后不注入 / 协同写作命中区 / 监控面板归因

## 7. 剩余 backlog（P2/P3）

- [x] 语料条目人工编辑、合并（删除走单条 remove，无二次确认）。
- [x] 语义检索：语料条目带来源样本向量，关键词 + 余弦混合。
- [ ] 按题材/项目配置默认启用的语料 kind。
- [ ] 语料使用次数与命中效果回流（`usageCount` 目前只保留字段，未累计）。

## 8. 交接备注

- 语料库与知识库向量是两层：向量是原料，语料库是可复用成品；不要反向让语料库写回向量文件。
- 新增 kind 时必须同步 `CorpusKind`、构建映射、知识库页签标签与 i18n。
- 注入段落在 `KnowledgeInjector` 内，改动时注意 `injectForSceneExpand` 与 `injectForBodyGeneration` 两处都要加，且 `ragSink` 归因不能省。
- 语义检索依赖 `KnowledgeVectorStore.embedQueryText`；它和 `search` 一样会吞掉嵌入错误返回 null，调用方不要当异常处理。
- 合并后条目 id 是「最早条目」的 id：外部若按 id 引用语料（停用记录、日志），合并会让被合并的 id 消失；这是有意的收敛，需要稳定 id 时先编辑保留基准条目。
