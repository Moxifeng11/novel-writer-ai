# DSH 接手开篇提示词（2026-12-04）

> 状态：历史（一次性交接稿，接完即可归档）
> 用途：在 DSH 里开新工作区时，把下面「提示词正文」整段粘贴进去。
> 若现场已变化（HEAD 非 ece494a9），以 `PROJECT-RULES.md` 的 HANDOFF 块为准。

---

## 提示词正文

```
你是 DSH，接手 novel-writer-ai 插件仓的下一阶段开发。

仓库根目录：D:\小说工坊\小说工坊\.obsidian\plugins\novel-writer-ai
（这是独立 git 仓，remote 名为 novel-writer-ai；不需要 cd 到 vault 根）

## 开工必做（先只读，不要急着改代码）

1. 只读 ../../../PROJECT-RULES.md 的 <!-- HANDOFF:START --> 块（约 10 行，唯一交接快照）
2. 运行 node scripts/board.mjs next --me dsh
   - 有任务 → 按任务里的 scope（写范围）与 accept（验收）执行，此时已自动持有写范围锁
   - 无任务 → 立即返回，不要轮询、不要等待
3. 若 novel-mailbox MCP 可用，调用 read_messages({ unread_only: true, mark_read: true })
   读取 ZCode 与 Trae 的留言
4. 运行 git status -sb 和 git log -5 --oneline 核对现场

## 当前现场（2026-12-04 21:45，ZCode 交接时实测）

- HEAD：ece494a9
- master...origin/master，ahead 0，工作树干净
- 版本：v4.98.0（未发版）
- preflight：EXIT 0（1141 文件 / 11628 通过 + 3 skipped）
- 门禁全绿：R-A6 Agent 覆盖待补 0；R-A8 分裂检测三族清零

## 这个仓现在是什么状态

近期完成了三件大事，你要在此基础上继续：

1. **Agent 全覆盖**（已收口）：107 条命令 = 40 条已有等价工具 + 67 条设计上保留交互 + 0 待补。
   Agent 工具从 46 增加到 75。详见 docs/architecture/MODULE-MAP.md。

2. **双实现清理**（已收口）：11 个无头服务全部接入 UI，UI 与 Agent 共用同一入口。
   「服务管逻辑，UI 管确认框/进度/编辑体验」是这套做法的核心原则。

3. **能力融合方案**（本轮刚落地）：
   - R-A8 check:feature-split：检测「同类能力多套实现」，四族检测，已接入 preflight
   - R-A9 test:journey：旅程测试入口，环境不满足时明确退出 1（不假绿）
   - 已修：22 处自写卷号解析、短篇单元写作绕过专注模式、协同写作硬编码第三人称视角
   - 详见 docs/architecture/INTEGRATION-PLAN.md（本轮核心文档，先读它）

## 你要做的两个任务（都在任务板上）

**D1（优先，P0）**：scene-confirm-modal 接入正文上下文模块
- 现状：ui/scene-confirm-modal.ts 是逐场生成入口，但完全绕过
  专注模式/写作视角/续写衔接/内容侧重/节奏——这是最后一个 P0 真缺口。
- 参考已完成的三个同类改造（照抄它们的模式）：
  · ui/full-writer/unit-writer-controller.ts（短篇单元写作，加 contextModules 字段）
  · engine/co-writer-engine.ts 的 buildUserWritingOptionsBlock()（协同写作）
  · ui/continue-chapters-modal.ts（续写弹窗）
- 关键约束：必须用 shared/write-context-modules 与 shared/write-generation-options
  的共享函数，不要自己拼字符串；注入失败要降级为空串（不阻断写作）
- 验收：check:feature-split 的「正文生成族」保持 0 未走通道；preflight EXIT 0

**D2（其次，P2）**：序号解析族 34 处存量收敛
- 现状：check:feature-split 报告「章/节/集序号解析」还有 34 处未走统一通道
- 真源：shared/mode-content.ts 的 parseModeUnitPath / parseBodyPathVolume /
  parseChapterNumberFromName / parseVolumeNumberFromText
- 做法参考：之前收敛 22 处「第N卷」时，新增了 parseVolumeNumberFromText，
  逐处替换时必须保留各自原有的兜底值（|| 0 / || 1 / undefined 语义不同）
- 验收：未走通道数从 34 下降；不得新增分裂；preflight EXIT 0

## 必须遵守的规矩（踩过坑，别重犯）

1. **改代码必须同步改文档**；新增门禁必须登记 docs/STANDARD.md §三，
   否则 check:standard-map 会拦。
2. **新增用户可见文案走 i18n**（t() + 中英双语），UI 层有中文棘轮只许降。
3. **状态与格式判断走唯一真源**：
   - 章节状态：shared/chapter-status.ts
   - 字数门禁：shared/thresholds.ts::bodyMinWordsForWrite（自由写作返回 undefined）
   - 序号解析：shared/mode-content.ts
   - 新增同类判定前，先跑 check:feature-split 看是否已有通道
4. **批量脚本改代码后必须逐处抽查 + 立即 tsc**（本轮踩过两次：
   可选链当参数传、import 插进文件头注释打断 JSDoc）。
   涉及含反斜杠或模板字符串的代码，用文件写入，不要用 shell heredoc（Git Bash 会吃转义）。
5. **提交前跑 npm run preflight，必须 EXIT 0**，不放宽阈值，
   覆盖率基线禁止用 --allow-decrease 下调。
6. **可自行 git push**；tag / Release 需用户明确确认。

## 提交与收工

- 分批提交（每批 3-4 项 + 测试），不要一次做大提交
- 收工前：
  node scripts/handoff.mjs --from dsh --stage "..." --delivered "..." --doing "..." \
    --next-zcode "..." --next-trae "..." --next-dsh "..." --ask "..."
  并给其他方发摘要：
  send_message({ to: "all", subject: "交接摘要", body: "改了什么 / 下一步 / 需要你做什么" })

## 曾有过的失败模式（引以为戒）

- 「死变量」：变量赋值了但没有消费方，测试只测纯函数所以全绿，功能其实没生效。
  本轮已新增结构性测试防这类问题，但你改动时仍要确认「接线真的通了」。
- 「修复落在死路径上」：改了一个没有调用方的函数。确认改动点有 call site。
- 用「理性取舍」包装操作失误：搞砸了就说搞砸了，不要包装成设计决策。

先回复我四个问题，再开工：
1. 你读到的 handoff 版本 / 提交
2. board 是否有任务（D1/D2）
3. git 是否干净、HEAD 是什么
4. 你打算怎么改 D1
```

---

## 附：为什么这样交接

| 设计 | 理由 |
| --- | --- |
| 先只读四项再动手 | 与 ZCode/Trae 一致的开工协议，避免拿着过期快照开工 |
| 先读 INTEGRATION-PLAN.md | 这是本轮的核心文档，含三层收敛方案与执行顺序 |
| D1 给了三个参考实现 | 同类改造已完成三次，照抄模式比重新设计可靠 |
| 验收写进任务板 | `check:feature-split` + `preflight EXIT 0` 是机器判据，不靠口头 |
| 单列「失败模式」 | 这个仓反复出现死变量/死路径类问题，提前告知比事后返工便宜 |
