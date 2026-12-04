# 对抗性代码审查报告（2026-12-05，AR1 第一轮）

> 任务：`DSH-20261205-AR1`——多视角对抗性审查，只记录**已复现**的真实缺陷；每条缺陷必须给出可复现路径与用户可感影响，修复后补回归测试。
> 用户要求（m01650）：不做大文件拆分（避免开发文档索引失效），转向代码对抗性审查，找真实 bug、验证完整使用路径影响、进一步完善代码。

## 审查方法

| 视角 | 关注点 | 本轮结论 |
| --- | --- | --- |
| 数据一致性 / 并发 | 读-改-写竞态、锁边界、节流写入 | 发现缺陷 1（会话存档清空竞态） |
| 持久化格式 | frontmatter 文本合成、YAML 合法性、重复键 | 发现缺陷 2、3 |
| 写入口安全 | Agent 文件工具、删除/移动/路径穿越、正文强制通道 | 复核通过，未发现新缺陷（前几轮 S3 系列加固仍有效） |
| 定时器 / 异步清理 | setInterval 清理、fire-and-forget Promise | 复核 6 处 setInterval 均有对应 clear；`.then` 无 catch 的 5 处均为队列串行模式，非缺陷 |
| 解析边界 | 卷/章号解析、路径判定、名称清洗 | 复核通过（真源函数与 `isChapterBodyPath` 已有测试覆盖） |

## 已确认并修复的缺陷

### 1（P1）会话存档清空与在途落盘竞态——已清空会话会被旧快照复活

- **位置**：`ui/services/agent-session-store.ts`（`clear()` / `doFlush()` / `writing` 链）
- **复现**：保存快照 A 并 flush → 再保存快照 B（1s 节流）→ 触发 flush 使 `append` 已开始但未落盘 → 用户点「清空会话」→ `clear()` 删除存档文件 → 放行 append。旧实现 `clear()` 只清 `timer/pending` 后立即删文件，**不排队到写入链尾**，在途 append 在删除后落盘，把旧快照写回。
- **影响**：用户清空 Agent 工作台会话后重新打开，已清空的历史对话复活（可能包含用户以为已删除的敏感内容）；清空操作表现为「时灵时不灵」。
- **修复**：新增 `doClear`，通过 `writing = writing.then(doClear, doClear)` 排到写入链尾执行；排队执行时再次取消 timer、清空 pending，再删除当前与遗留路径。删除一定发生在所有在途 append/write 之后。
- **回归测试**：`tests/unit/ui/services/agent-session-clear-race.test.ts`（带 append 门闩的行为复现，修复前红、修复后绿）。

### 2（P1）正文 frontmatter 中文键永远匹配不到——第二次写同章出现重复键 + 块状值孤儿行

- **位置**：`engine/body-writer.ts` `mergeFrontmatterRaw()`（写前合成 frontmatter）
- **复现**：章节正文 frontmatter 已有 `涉及人物:`（块状数组）→ 再次生成/修订同一章，`frontmatterPatch` 携带 `涉及人物: ["顾青"]`。旧实现识别键的正则只认 ASCII（`^([A-Za-z_][\w-]*)`），中文键永远匹配不到 → 追加一行同名键；同时覆盖 ASCII 键时只替换键行、不跳过旧值的续行，残留 `  - 旧值` 孤儿行。
- **影响**：落盘后的正文 frontmatter 出现重复键，Obsidian 的 `processFrontMatter` 解析抛 `Map keys must be unique`，BodyWriter 只 `log.warn`（正文已写入、元数据未更新）→ 该章后续结算/写入/读取 frontmatter 的操作整体失败；孤儿缩进行还会让 YAML 非法。属「生成链路写坏用户正文元数据」。
- **修复**：`mergeFrontmatterRaw` 改为任意顶层键识别（`PATCH_KEY_LINE`，排除缩进/序列项/注释/空行）；覆盖时连同旧值续行（块状数组/块状映射）一起替换；历史重复键收敛为一行；字符串值复用 `shared/frontmatter.ts#yamlScalar`（必要时 JSON 双引号），数组/对象走 JSON（YAML 兼容）。
- **回归测试**：`tests/unit/engine/body-writer-frontmatter.test.ts` 新增 4 条纯函数 + 1 条「第二次写同一章」全路径用例（修复前 `expected 2 to be 1`）。

### 3（P2）实体重检写不回内联数组格式——「涉及人物」索引静默不扩展

- **位置**：`engine/entity-state-manager.ts` `updateInvolvedEntities()`（旧私有 `updateFrontmatterArray`）
- **复现**：章节正文由 BodyWriter 写出后，`涉及人物` 是内联流式数组 `涉及人物: ["沈砚"]`。用户手动编辑正文（3s 防抖触发实体重检）或全写器保存时，检测到新实体变更后调用 `updateInvolvedEntities` 合并新登场人物；旧实现的正则只认「键行 + 两空格 `  - ` 块」，内联数组永远匹配不到 → 把**未修改的内容**原样写回。
- **影响**：新登场角色不会进入章节「涉及人物」索引；紧凑上下文/知识库按涉及实体筛选时会漏掉这些角色（表现为角色信息不注入或只给摘要），且全程无提示。
- **修复**：`shared/frontmatter.ts` 新增 `setFrontmatterArray(content, key, values)`：内联数组/块状数组/空值行都能命中，覆盖时清除旧值续行，历史重复键收敛；`updateInvolvedEntities` 改用它，内容无变化时不写盘。
- **回归测试**：`tests/unit/engine/data-consistency-r3.test.ts` 新增 2 条（内联格式合并 / 无新人物不写盘，修复前红）；`tests/unit/shared/frontmatter-guard.test.ts` 新增 7 条（块状→内联、内联合并、重复键收敛、空值行、`$&` 不被替换展开、无 frontmatter、CRLF 保持）。

## 排除项（复核后判定非缺陷，避免「修复落在死路径」）

- **Agent 文件工具链**（`engine/agent/harness/host-tools.ts` + `ui/services/agent-port.ts`）：路径清洗、正文强制 BodyWriter、写入锁内重查存在性、删除/移动仅限当前项目等加固仍在位，未发现绕过。
- **6 处 setInterval** 均有对应 clear；两处队列式 `.then(task, task)` 是串行模式，不是吞错。
- **`engine/entity-state-manager.ts` / `engine/analysis-report-engine.ts`** 的标量 `updateFrontmatterField` 已委托 `setFrontmatterValue`，无重复键风险。
- **`engine/foreshadow-manager.ts` 的 revealForeshadows/addForeshadow/saveTracker**：全仓无调用方（死 API），P3 已只标注不修复，本轮不动。

## 未完成 / 下一轮候选

- `validateBodyGeneration` 的字数用 `pureText.length`（含标点与空白），与 UI/平台口径（`shared/word-count.ts`）不同——历史行为，改动会移动完成门禁阈值，需单独评估。
- 旧数据迁移、结算 `partialFailure` 分支、UI 弹窗关闭竞态尚未系统审查。
- 大文件拆分按用户 m01650 决定**不做**（避免开发文档索引失效）。

## 验证

- 定向测试：`frontmatter-guard.test.ts` + `data-consistency-r3.test.ts` 28 条通过；`body-writer*`/`step-result-saver*`/`template-service` 相关 12 文件 127 条通过。
- `npx tsc --noEmit` EXIT 0；改动文件 eslint 0 error。
- 全量 `npm run preflight` EXIT 0：**1147 个测试文件 / 11731 条用例通过 + 3 跳过**（较修复前 +1 文件 / +15 条，全部为本次新增回归测试）；`check:silent-failures` 0 处、`check:feature-split` 四族 0 未走通道。

