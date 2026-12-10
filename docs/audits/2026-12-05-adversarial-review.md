# 对抗性代码审查报告（2026-12-05，AR1 第一轮 + AR2 第二轮 + AR3 第三轮 + AR4 第四轮 + AR5 第五轮 + AR6 第六轮 + AR7 第七轮 + AR8 第八轮 + AR9 第九轮 + AR10 第十轮 + AR11 第十一轮 + AR12 第十二轮 + AR13 第十三轮 + AR14 第十四轮 + AR15 第十五轮 + AR16 第十六轮 + AR17 第十七轮 + AR18 第十八轮 + AR19 第十九轮 + AR20 第二十轮 + AR21 第二十一轮 + AR22 第二十二轮 + AR23 第二十三轮 + AR24 第二十四轮 + AR25 第二十五轮 + AR26 第二十六轮 + AR27 第二十七轮 + AR28 第二十八轮 + AR29 第二十九轮 + AR30 第三十轮 + AR31 第三十一轮 + AR32 第三十二轮 + AR33 第三十三轮 + AR34 第三十四轮 + AR35 第三十五轮 + AR36 第三十六轮 + AR37 第三十七轮 + AR38 第三十八轮 + AR39 第三十九轮 + AR40 第四十轮 + AR41 第四十一轮 + AR42 第四十二轮 + AR43 第四十三轮 + AR44 第四十四轮 + AR45 第四十五轮 + AR46 第四十六轮）

> 任务：`DSH-20261205-AR1` / `AR2` / `AR3` / `AR4` / `AR5` / `AR6` / `AR7` / `AR10` / `AR11` / `AR12` / `AR13` / `AR14` / `AR15` / `AR16` / `AR17` / `AR18` / `AR19` / `AR20` / `AR21` / `AR22` / `AR23` / `AR24` / `AR25` / `AR26` / `AR27` / `AR28` / `AR29` / `AR30` / `AR30H` / `AR31` / `AR32` / `AR33` / `AR34` / `AR35` / `AR36` / `AR37` / `AR38` / `AR39` / `AR40` / `AR41` / `AR42` / `AR43` / `AR44` / `AR45` / `AR46`——多视角对抗性审查，只记录**已复现**的真实缺陷；每条缺陷必须给出可复现路径与用户可感影响，修复后补回归测试。
> 用户要求（m01650）：不做大文件拆分（避免开发文档索引失效），转向代码对抗性审查，找真实 bug、验证完整使用路径影响、进一步完善代码。

## 审查方法

| 视角 | 关注点 | 本轮结论 |
| --- | --- | --- |
| 数据一致性 / 并发 | 读-改-写竞态、锁边界、节流写入 | 发现缺陷 1（会话存档清空竞态） |
| 持久化格式 | frontmatter 文本合成、YAML 合法性、重复键 | 发现缺陷 2、3 |
| 写入口安全 | Agent 文件工具、删除/移动/路径穿越、正文强制通道 | 复核通过，未发现新缺陷（前几轮 S3 系列加固仍有效） |
| 定时器 / 异步清理 | setInterval 清理、fire-and-forget Promise | 复核 6 处 setInterval 均有对应 clear；`.then` 无 catch 的 5 处均为队列串行模式，非缺陷 |
| 解析边界 | 卷/章号解析、路径判定、名称清洗、正则拼接 | 第二轮（AR2）发现缺陷 4：4 处把项目路径拼进 `new RegExp`，项目名含元字符时卷列表恒空；第三轮（AR3）全仓普查动态正则（1105 个源码文件）发现缺陷 5：伏笔名未转义 |
| 多实现一致性 / 归属语义 | 同类能力多套实现、数据落盘归属、死字段 | 第四轮（AR4）发现缺陷 6：续写规划两个建章/生成入口忽略大纲卷归属，多卷项目新章节全部落进最后一个已存在卷 |
| 唯一真源自洽性 | 旧值/别名登记是否与判定函数一致、消费方是否绕开真源 | 第五轮（AR5）发现缺陷 7：`chapter-status` 内部已结算别名表与判定列表不一致，旧值 `已完稿` 章节会被降级并重复结算 |
| 持久化格式 × 全路径归属 | 表格列下标是否随表头漂移、frontmatter 格式兼容（LF/CRLF/BOM）、快照消费方是否拿到真数据 | 第六轮（AR6）发现缺陷 8：跨卷状态快照按固定下标取伏笔状态列，未揭示伏笔漏采、已回收行误采、空占位行造假；CRLF 人物卡整张跳过 |
| 全路径归属 × 死占位 | 调用存在是否等于效果存在：清理是否真的删行、注入是否命中现行模板 | 第七轮（AR7）发现缺陷 9、10：重建章节台账清理按裸 split 下标读列，实际是空操作；分卷大纲解析只认旧两列表头，且替换旧占位恒不命中 |
| 表格解析 × 业务消费方 | 裸 split 固定下标是否随表头漂移、解析到的数据是否真有业务消费方 | 第八轮（AR8）发现缺陷 11、12：结构化约束块的高重要度伏笔永不生成；生成后校验的伏笔逾期恒不报。根因同为裸 split 列下标整体偏移 1 |
| 大纲表格 × 提示词变量 | 专题表是否按表头取列、章节单元格是否走唯一真源、变量是否真有提示词消费方 | 第九轮（AR9）发现缺陷 13：分卷大纲「伏笔布局规划」空单元格错列 + 「第N章」写法解析失败，「本章计划伏笔操作」几乎永不进入提示词 |
| 输出契约 × 摘要提取 | 提示词要求的字段形态与实际输出/解析形态是否一致、「只有标题的非空串」是否被当成有效内容 | 第十轮（AR10）发现缺陷 14：卷摘要提取只认 Markdown 标题小节，而 AI 按契约输出 `- **字段**：` 行，前情提要/前序卷摘要恒为空壳 |
| 改名迁移 × 路径重写 | 同一批次内「旧值」是否是新值的前缀（级联替换）、替换串里的 `$` 是否被展开成匹配片段、迁移后旧路径引用是否仍可解析 | 第十一轮（AR11）发现缺陷 15、16：改名时附件目录被二次替换成 `书A22-<hash>`；名称含 `$&` 时头像/元数据替换串被 JS 展开 |
| 多实现 × 全路径消费 | 同一能力是否还有第二套实现未被收口、其解析是否已跟随共享真源、空占位行/异常格式会不会变成业务数据 | 第十二轮（AR12）发现缺陷 17：跨卷快照的第二实现漏采 CRLF/BOM 人物卡、把伏笔库模板占位行当成空名伏笔 |
| 迁移数据保全 × 多实现 | 迁移器是否按当前模板解析、派生视图是否保留 frontmatter/字段、空派生视图是否静默空转 | 第十三轮（AR13）发现缺陷 18：台账迁移当前模板丢主线纪元/对应章节/影响、伏笔库读到 0 条；知识库派生丢 frontmatter |
| 诊断输出 × 表格真源 | 只读诊断/报告类消费方是否也按表头映射读表，固定下标在模板升级后是否失准 | 第十四轮（AR14）发现缺陷 19：流程诊断报告的未揭示伏笔统计把「相关人物」当状态列 |
| 派生看板 × 表格/实体真源 | 结算后重写的派生看板是否按表头取列、实体字段是否与各类模板一致、LF-only 解析在 CRLF 数据上是否整张丢 | 第十五轮（AR15）发现缺陷 20：信息债看板伏笔统计取最后一格当状态、CRLF 人物卡全判缺失；叙事总览三张表贴错源数据且列数错位 |
| 事件接线 × 统计台账 | rename/delete 等 vault 事件是否都接到状态迁移、迁移是否只改键不造 delta | 第十六轮（AR16）发现缺陷 21：正文改名/卷目录重命名后写作统计被整章重复计入 |
| 提示词上下文 × 台账数据源 | 「已有元素」是否从数据真源读取、正文表格数据是否被漏掉、读取失败是否降级、frontmatter 是否兼容 CRLF | 第十七轮（AR17）发现缺陷 22：开书规划只读 frontmatter，伏笔库/时间线看板正文数据恒不进入大纲提示词；CRLF 人物卡整张跳过 |
| 状态判定 × 表格分节 | 共享状态判定是否覆盖台账状态枚举、解析器是否按 `##` 分节与表头映射、同一数据源是否有多个消费方在用不同口径 | 第十八轮（AR18）发现缺陷 23：伏笔管理器固定下标/无视分节，信息债看板与正文注入的未揭示伏笔失真；共享状态判定漏「待回收」 |
| 角色卡解析 × 缩进/行尾 | 灵魂层与审查上下文提取是否依赖固定缩进或 LF 行尾、frontmatter 兼容性是否与共享真源一致 | 第十九轮（AR19）发现缺陷 24：4 空格/tab 缩进与 CRLF/BOM 人物卡的 9 个灵魂字段全部丢失、审查提示词整张跳过该角色 |
| 自动保存 × 切章生命周期 | 防抖 key 是否跨目标复用、切章/重渲染/销毁前是否先落盘、迟到回调会不会写错章节 | 第二十轮（AR20）发现缺陷 25：润色编辑器 500ms 防抖跨章复用同键，旧章末段编辑丢稿、迟到回调污染新章 `stepResults` |
| 失败语义 × 状态压缩 × 确认授权 | 结算失败/部分失败的数据状态是否原样传递给用户、确认回调是否按拒绝原因分别授权 | 第二十一轮（AR21）发现缺陷 26、27、28：轻结算部分失败被报成成功；回滚不完整与附加步骤未回滚被统一说成「已回滚」；`allowLight` 绕过已结算重跑守卫 |
| 文本编码 × frontmatter 边界 | 同一 frontmatter 边界判定是否在多个解析器各自实现、CRLF/BOM 是否被静默漏解析、解析失败是否变成「成功的空操作」 | 第二十二轮（AR22）发现缺陷 29、30：CRLF/BOM 正文的轻结算不更新任何实体却报成功；仓储层把 CRLF 章节读成空元数据 |
| 实体写回 × 值对象降级 / 文本编码 | 仓储 save 拿到的是值对象还是被 `toJSON()` 降级后的普通对象、降级后是否被静默 catch 掉；实体卡 body 剥离是否只认 LF、CRLF/BOM 卡写回会不会出现第二段 frontmatter | 第二十三轮（AR23）发现缺陷 31、32：CRLF/BOM 实体卡 body 残留整段 YAML；实体状态同步的仓储写回恒抛错被静默回退、缓存不失效 |
| 迁移写失败 × 用户可见结果 | 逐文件写入失败是否被计数并上报、聚合结果是否虚报 applied、全失败与部分失败是否仍显示成功 | 第二十四轮（AR24）发现缺陷 33：笔记级迁移写失败被吞，UI 与 Agent 报「迁移完成 / 无需迁移」 |
| 章节枚举口径 × 创作模式 | UI 与 Agent 是否共用同一「章节/单元」枚举口径、短篇/剧本单元是否被长篇扫描遗漏、枚举为空是否被当成「没有问题」 | 第二十五轮（AR25）发现缺陷 34：短篇/剧本文面体检恒「未发现问题」，UI 弹窗与 Agent 端口存在两套枚举实现 |
| 迁移失败 × 用户可见结果 | 迁移服务已收集的 failures/cards 是否被 Agent 端口透传、工具是否用计划摘要冒充执行结果、dry-run 与真实执行是否区分 | 第二十六轮（AR26）发现缺陷 35：Agent 台账/知识库迁移在回滚或部分失败时仍报「迁移完成」 |
| 取消 / 异步续体 × 生命周期 | 取消信号在引擎出口与控制器续体两处是否都生效、旧续体是否会写回新一轮或新目标单元、取消后状态提示与磁盘内容是否一致 | 第二十七轮（AR27）发现缺陷 36：取消后已流出的半截正文被当完整结果写回，迟到续体覆盖新一轮/新单元 |
| 结算产物 × 失败可见性 | 结算成功后结算表/快照/总览的写入失败是否有用户可见通道、批量入口是否把警告带回汇总、只写日志是否等于用户无感 | 第二十八轮（AR28）发现缺陷 37：步骤流与批量入口只写 console 日志，用户看到「章节结算完成」却缺产物 |
| 选区定位 × 文本替换 | 「替换用户选中的内容」是否按位置而不是按文本首次出现、同一段文本重复出现时落点是否正确、替换串里的 `$&` 是否被当成替换模式 | 第二十九轮（AR29）发现缺陷 38：选中段落润色按首次出现替换，重复段落改错位置且 `$&` 被展开 |
| 质量告警 × 消费方 | 引擎产出的 warnings 是否真有界面消费方、校验结果是否只取 errors、提示缺失是否等于「已完成」 | 第三十轮（AR30）发现缺陷 39：场景展开的 warnings 全链路无消费方，缺对话骨架/名场面/状态变化仍提示完成 |
| 替换串安全 × 工具脚本 | 是否把人工输入/用户文本直接当 `String.replace` 的替换参数（`$&` / `$1` / `` $` `` 会被展开）、脚本产物本身是否有回归 | 第三十轮（AR30H）发现缺陷 40：`handoff.mjs` 的 `--delivered` 含 `$&` 时复制整块快照，把 HANDOFF 撑到 14 行并拦下 `check:automation` |
| 实体改名 × 名称键真源 | 改名时是否按实体类型保留名称键（人物 `姓名` vs 势力/地点/物品 `名称`）、BOM 开头是否被当成无 frontmatter、替换串是否按字面写入、冲突时是否先写内容 | 第三十一轮（AR31）发现缺陷 41、42：实体管理改名把人物卡 `姓名` 写成 `名称`（人物变「未知角色」），BOM 文件写出第二段 frontmatter、`$&` 被展开；冲突时先改内容再跳过，内容与文件名不一致 |
| 上下文注入 × 项目身份/数据源 | 项目根是否走项目真源（模式库嵌套目录）、伏笔是否读当前单文件表格、实体卡 frontmatter 是否容忍 CRLF/BOM | 第三十二轮（AR32）发现缺陷 43：嵌套项目只取路径首段当项目根，实体与伏笔全部检索落空；缺陷 44：伏笔仍按逐文件 frontmatter 读取且跳过伏笔库.md、人物卡 LF-only 正则 |
| 完整性校验 × 文本编码 | 向导完整性检查的 frontmatter 解析是否容忍 BOM/CRLF、自动补全是否保留既有字段、误判是否会把已完成步骤降级 | 第三十三轮（AR33）发现缺陷 45、46：BOM 世界观打开向导即被整段重写并丢自定义字段；CRLF 文笔风格 / BOM 实体卡被判未完成并降级步骤 |
| 备份完整性 × 扫描失败语义 | 扫描阶段目录读取失败是否被当作空目录、备份结果是否只统计复制失败、UI/Agent 是否仍报「完成」 | 第三十四轮（AR34）发现缺陷 47：元文件子目录读不出来被当成空目录，整棵子树缺失仍报「备份完成」，顶层失败还误报「元文件为空」 |
| 实体状态同步 × 类型分支/失败可见性 | 检测阶段承诺的类型是否都有落盘分支、提示数字是按检测条数还是实际写入数、非人物变化与未匹配人物是否被静默丢弃 | 第三十五轮（AR35）发现缺陷 48：自动同步检测六类却只写人物，界面按检测条数报「已更新 N 位角色」，其余类型/未匹配项全部静默丢弃 |
| 派生视图重建 × 失败可见性 | 单元读取失败是否被当成空文件、重建结果是否只统计写入失败、UI/Agent 是否用摘要冒充执行结果 | 第三十六轮（AR36）发现缺陷 49：短篇/剧本派生大纲重建读取失败的单元被当作空节，写盘失败与读取失败都不进提示，命令与 Agent 工具仍报「重建完成」 |
| 项目速览 × 创作模式/进度口径 | 侧栏/统计入口是否固定用长篇章节扫描器、短篇/剧本单元是否被漏数、进度单位是否与项目模式一致 | 第三十七轮（AR37）发现缺陷 50：项目速览固定走 scanProjectChapters，短篇/剧本已写多节/多集仍恒显示 0/0 |
| 生成标记 × 成功提示语义 | 引擎为「已保留但不达标」内容追加的质量标记是否都被消费方识别、标记常量是否单一真源、漏识别是否被报成完全成功 | 第三十八轮（AR38）发现缺陷 51：全书规划 5 类质量注释只识别 2 类，蓝图降级/跨卷关键问题/全局章号缺口被报成「全书规划已生成」 |
| 蒸馏回写 × 失败可见性 | writeback 模式的回写结果是否逐章收集、单章失败/部分权威数据失败是否透传、UI 与 Agent 是否仍报「已回写」 | 第三十九轮（AR39）发现缺陷 52、53：批量蒸馏 writeback 单章回写失败被吞仍报已回写；单章结算忽略 backflowErrors 只报回写完成 |
| 章节归属 × 表格回写 | 跨容器拖拽是否只改显示序号而不移动数据行、回写定位（文件/行号）是否随移动更新、保存后是否重新解析、成功提示是否覆盖真实结果 | 第四十轮（AR40）发现缺陷 54：情节画布跨卷拖拽只改章号不回写卷归属，章节行留在原卷文件、目标卷缺失且提示保存成功 |
| 排序交互 × 未保存标记 | 点按/拖拽两种排序入口是否都标记未保存、关闭弹窗是否触发确认、成功提示是否让用户误以为已落盘、边界移动是否误标脏 | 第四十一轮（AR41）发现缺陷 55：章节树 ▲▼ 点按排序只改内存不标 dirty，关闭弹窗静默丢弃顺序且无提示 |
| 持久化损坏 × 读-改-写语义 | 索引/数据文件解析失败或读不出时是否被当成空集合、空集合参与的「合并 + 覆盖写」是否会洗掉真数据、损坏原文是否留档、留档失败是否仍继续覆盖 | 第四十二轮（AR42）发现缺陷 56：语料库索引读坏/读不出被当空库，任意一次写入静默覆盖整库且不留档 |
| 持久化损坏 × 同类数据文件 | 同一防护范式是否覆盖到其它「读失败 → 空集合 → 合并覆盖写」的文件（互动点、读者选择记录等） | 第四十三轮（AR43）发现缺陷 57：读者互动的 `interactions.json` 与 `responses/<章节>.json` 同形态——一次保存/删除静默覆盖全部互动点与选择记录；「展示降级、写入口留档/中止」规则现覆盖语料库与读者互动两个模块 |
| 持久化损坏 × 自动记录链 | 质量面板的自动记录文件是否同样「读失败 → 空集合 → 合并覆盖写」、写入是否由用户主动触发还是后台自动发生、损坏后能否从界面察觉 | 第四十四轮（AR44）发现缺陷 58：`校验历史.json` / `四项校验.json` 读坏被当空历史，一次生成后校验或正文保存自动记录就覆盖整份历史/全部章节快照且不留档 |
| 持久化损坏 × 迁移写路径 | ID 登记表（卡片/跨卷引用的主键登记）损坏后是否被当空表继续「分配 + 覆盖写」、迁移中的 ID 分配是否与实际卡片路径闭环、分配失败是否仍落盘临时 ID | 第四十五轮（AR45）发现缺陷 59、60：登记表读坏被当空表，一次迁移静默清空全部既有 ID 并从 0001 重发；台账迁移给已有正式 ID 的卡重复分配、登记表存临时路径、分配失败仍覆盖看板 |
| 持久化损坏 × 后台记账链 | 每次 AI 调用自动追加的用量账本是否也「读失败 → 空账本 → 整表覆盖写」、损坏是否留档、读不出时是否继续记账并覆盖 | 第四十六轮（AR46）发现缺陷 61：AI 用量账本 `usage-ledger.json` 读坏/读不出被当空账本，下一次 AI 调用用 1 条新记录覆盖全部历史 token/费用数据且不留档 |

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

### 4（P1）项目名拼进正则导致四个弹窗卷列表恒空——含正则元字符的项目名相关功能不可用

- **位置**：`ui/continue-chapters-modal.ts:625`（`getVolumes`）、`ui/rebuild-chapters-modal.ts:112`（`populateVolumes`）、`ui/diagnose-writer-modal.ts:143`（`populateVolumes`）、`ui/cross-volume-state-modal.ts:82`（`populateVolumes`）
- **复现**：项目文件夹名为 `书(修订)`（或含 `[`、`+`、`{1}` 等）——`shared/project-name.ts#isSafeProjectFolderName` 只拦 `\\ / : * ? " < > |`，这些字符合法；Agent 改名、AI 自动改名、手工/同步得到的项目文件夹都可能带它们。旧实现 `f.path.match(new RegExp(\`${project}/(?:正文|步骤结果)/(第\\d+卷)/\`))` 把项目名原样拼进正则：`(` 会形成捕获组导致整段匹配变形、`[` 会抛 `Invalid regular expression`，弹窗只显示「未找到卷目录」。
- **影响**：卷下拉恒空 → 依赖选卷的**续写章节、重建章节、全插件诊断、跨卷状态快照/恢复**对这类项目整体不可用，且无报错提示，用户只能看到「未找到卷目录」。同一路径匹配在 `ui/project-utils.ts:261` 却是先转义再拼——属同类能力多套实现、其中 4 处漏了转义。
- **修复**：`shared/paths.ts` 新增 `volumeDirFromProjectPath(filePath, project)` 与 `collectVolumeDirs(filePaths, project)` 安全真源：先 `startsWith(project + '/')` 划项目边界（防「书A」误吃「书AB」），再对项目内剩余路径用**不含项目名**的固定正则取卷目录名；4 个弹窗改走该函数，卷序统一 `parseVolumeNumberFromText` 数字排序（顺带修掉跨卷弹窗 `sort()` 字典序把第 10 卷排到第 2 卷前的旧问题）。
- **回归测试**：`tests/unit/shared/volume-dir-from-project-path.test.ts`（9 条：正文/步骤结果路径、元字符项目名、前缀碰撞、项目外、空参数、反斜杠归一化、去重顺序）；`tests/unit/ui/modal-volume-listing.test.ts`（6 条：4 个弹窗在 `长篇小说/书(修订)` 下均能列出 `第1卷/第2卷/第10卷`、空态文案、其它项目不混入）。把源码改动 stash 后跑弹窗测试为 **5 failed / 1 passed**；恢复后 15/15 通过。

### 5（P1）伏笔名含正则元字符导致增强分析崩溃 / 误判伏笔已回收

- **位置**：`engine/analysis-report-engine.ts:862` `isForeshadowRecovered()`（7 条回收词 pattern 直接拼接伏笔名）；同文件 `analyzeItemEntities()`（:710）对名字是转义过的，属同类能力两套实现、其中一处漏转义。
- **复现**：伏笔库 `${project}/02-时间线与伏笔/伏笔库.md` 的「伏笔名称」单元格属于用户/AI 可写数据。①填 `血玉(上`（未闭合括号）→ 步骤 9「增强分析」抛 `SyntaxError: Invalid regular expression: /血玉(上.*终于/: Unterminated group`；②填 `血玉(上)` 或 `灵剑[真]`（合法文件名级别的括号/方括号）→ 名字被当成分组/字符类，正文出现不含字面名的句子（如「血玉上终于有人认了出来」）即被判为「已回收」；③名称单元格留空 → `new RegExp('')` 匹配任意文本，凭空造出一条空名的已回收记录。
- **影响**：①整条增强分析中断（步骤 9 报「分析失败」，同批其它维度的结果一并拿不到）；②`applyReportChanges` 会把伏笔库该行状态改成「已回收」——用户明知未回收的伏笔被标成已回收，后续伏笔提醒/结算/大纲预警全部失真，属数据污染；③空名记录混入报告与回写。
- **修复**：`analyzeForeshadows` 循环跳过空名称行；`isForeshadowRecovered` 增加空名守卫并先 `const escaped = this.escapeRegex(name)`，7 条 pattern 全部改用 `${escaped}`（与 `analyzeItemEntities` 同口径）。
- **回归测试**：`tests/unit/engine/analysis-report-foreshadow-regex.test.ts`（5 条：未闭合括号不抛错、括号/方括号不被当分组字符类、回收词在字面名之前的正常用例仍能识别、空名行不产生记录）；旧实现 4 failed / 1 passed，修复后 5 passed。

### 6（P1）续写规划多卷建章落错卷——第2卷起的章节永远建不出来，新章正文写进第1卷

- **位置**：`ui/continue-chapters-modal.ts`——`autoCreateChapters()`（原 :216）、`autoGenerateContents()`（原 :372）都调 `findVolumeForChapter(project, chapter.num)`；`detectContinuePoint()`（原 :163）展示的续写卷也来自同一处。`parseOutlineChapters()` 早已把分卷大纲的 `### 第N卷` 归属写进 `ChapterInfo.volume`，但全文件没有消费方（死字段）。
- **复现**：项目有分卷大纲「第1卷：第1-2章；第2卷：第3-4章」，第1章正文已存在。点「自动创建章节」：`findVolumeForChapter` 只能凭「该卷下是否已有本章正文」反推卷——新建的第2/3/4章在任何卷都没有正文，遍历到的卷里只有第1卷目录，于是全部返回第1卷；第3、4章建在 `正文/第1卷/` 与 `步骤结果/第1卷/`，第2卷目录根本不会出现。跑真实的 `autoCreateChapters` 复现：旧实现 `pjBodyFile(project, 2, 3)` 不存在、`pjBodyFile(project, 1, 3)` 存在。
- **影响**：多卷项目（全书规划默认产出多卷大纲）的「自动创建章节 / 自动生成续写内容 / 检测续写起点」从第2卷开始整体失真——章节文件按错误的卷归档，第2卷及以后永远建不出来；「自动生成续写内容」还会把第2卷章节的正文写进第1卷（后续按卷读取的跨卷状态、卷简介、分卷导出、卷内审核都找不到这些章），用户只能手工搬文件；检测结果展示的卷也与实际落盘卷不一致（旧实现同样显示最后一个已存在卷）。
- **修复**：新增 `resolveChapterVolume(project, chapter)`，明确归属优先级：①已有本章正文的卷（保持历史位置，避免把已有章节复制到另一卷）；②大纲里的 `chapter.volume`（分卷大纲是权威来源）；③旧版单文件大纲没有卷头时才回退 `findVolumeForChapter` 粗判。建章、生成、检测三个入口统一走它；`findVolumeForChapter` 降级为纯兜底并改注释说明。
- **回归测试**：`tests/unit/ui/continue-chapters-volume.test.ts`（4 条：两卷大纲自动建章落第2卷且不在第1卷重复建章、`resolveChapterVolume` 三级优先级、三个入口接线、旧版无卷头大纲回退）。把源码换回旧实现后 3 failed / 1 passed（回退用例旧实现也通过），修复后 4 passed。

### 7（P1）章节状态唯一真源内部不一致——已结算章节被降级为 written 并重复结算

- **位置**：`shared/chapter-status.ts`——`STATUS_ALIASES`（:19-34）把 `settled` / `已结算` / `已完稿` / `已完成` / `done` 都映射为 settled，但 `SETTLED_STATUS_VALUES`（:89）只登记 `settled` / `已结算` / `已完稿`；`isChapterSettledText`（:131）与 `parseChapterStatus`（:145）用的是这个漏登记的列表。附带 `readFrontmatterStatus`（:118）识别不了 YAML 行内注释。
- **复现（全路径）**：①旧版插件真实写入的 `status: 已完稿` 章节（`shared/format-constants.ts:183` 是旧版真实值，`engine/settlement-engine.ts:878` 注释明确「旧值 已完稿 保留兼容」）→ 普通续写或协同自动保存触发 `engine/body-writer.ts:508` 的 `applyInvariants`，旧实现只认 `settled`/`已结算`，把状态降级成 `written`；②`ui/full-writer/batch-targets.ts:67 isBodySettled` 经 `isChapterSettledText` 判定 → `ui/full-writer/chapter-orchestrator.ts:137`、`engine/step-settlement.ts:154`、`engine/settlement-service.ts:127` 都认为未结算，批量续跑/再次结算按追加语义重写伏笔、关系、时间线（`ui/full-writer/batch-pipeline-runner.ts:195` 注释写明「重跑会写出重复行」）；③`status: 已完成` / `done`（`STATUS_ALIASES` 已声明接受，用户可在 Obsidian 属性面板手改）时，同一条正文在「结算徽章/批量目标」与「已结算判断」两个入口结论相反；④`ui/states/chapter-state-manager.ts:333` 的自写字面量漏 `已结算`/`已完成`/`done`，结算后 mtime 变化把质量控制/分析报告/修正记录误标过期；⑤`engine/settlement-engine.ts:1911` 的 `/^(?:settled|已结算|已完稿)$/` 漏别名，附加步骤失败后无法把状态降回 written 供重试（重试被幂等跳过）。
- **影响**：旧项目所有 `已完稿` 章节一旦续写就被判未结算 → 批量续跑重复写入伏笔/关系/时间线（结算按追加语义，重复行污染台账）；「重新结算」不再弹确认；导出/项目体检/结算徽章与真实状态相反；修正步骤的过期标脏失效，结算后新增的修正不会标脏。
- **修复**：`SETTLED_STATUS_VALUES` 补齐 `已完成` / `done` 并注释必须与 `STATUS_ALIASES` 一致；`isChapterSettledText` 委托 `isSettledStatus`、`parseChapterStatus` 委托 `normalizeChapterStatus`（保留 pending/待写 → unknown 的旧展示语义）；新增 `cleanStatusRawValue` 并在 `readFrontmatterStatus` 去行内注释与成对引号；`engine/body-writer.ts`、`engine/settlement-engine.ts`、`ui/states/chapter-state-manager.ts` 三处自写判定改走 `isSettledStatus`。
- **回归测试**：5 个测试文件共 87 条（`tests/unit/shared/chapter-status.test.ts`、`chapter-status-consistency.test.ts`、`tests/unit/ui/batch-pipeline-runner.test.ts`、`tests/unit/engine/body-writer.test.ts`、`tests/unit/ui/chapter-state-recognition.test.ts`）——新增别名判定、行内注释解析、旧值不降级（complete 级写入循环 `已完稿`/`已完成`/`done`）、别名不标脏全路径用例。修复前 7 failed / 80 passed，修复后 87 passed。

### 8（P1）跨卷状态快照按固定列下标取伏笔状态——未揭示伏笔几乎全丢，已回收行被误当未揭示

- **位置**：`engine/cross-volume-snapshot-service.ts` `generateCrossVolumeSnapshot()`（未揭示伏笔段与人物卡段）。同一文件还有卷号自写 `\d+` 正则、人物卡 frontmatter 只认 LF 两处解析缺陷，随本缺陷一并收口。
- **复现**：伏笔库 `${project}/02-时间线与伏笔/伏笔库.md` 是模板生成的 8 列表（`# | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态`）。旧实现跳过表头后执行 `const status = cols.length >= 6 ? cols[5] : cols[1] || ''`——第 6 列实际是「相关人物」，状态在第 8 列。于是：①未回收表里「相关人物」已填的伏笔（最常见情况）→ `cols[5]` 非空且不含「未揭示」→ 整条漏掉；②未回收表里「相关人物」留空的行 → `status === ''` 反而命中，靠巧合算对；③已回收表第 6 列是「关联主线」，旧行该列为空时被当成未揭示伏笔混入；④模板里每张表的全空占位行也会生成一条空名伏笔。人物卡段用 `/^---\n([\s\S]*?)\n---/` 只认 LF，Windows CRLF 或带 BOM 的人物卡整张跳过；`pick()` 的 `new RegExp` 也不剥 CRLF 取值。
- **影响**：跨卷状态快照「未揭示伏笔」段几乎总是「（无活跃伏笔）」，下一卷写作继承不到该卷埋下的伏笔（跨卷一致性风险）；同时混入已回收条目、空名条目，人物聚合为空。Agent 工具 `generate_cross_volume_snapshot` 汇报「聚合 N 个人物、M 条未揭示伏笔」的两个数字也失真。该快照是跨卷续写的主要上下文来源，属用户可感的数据错误（且全程无报错）。
- **修复**：伏笔段改用权威解析器 `parseForeshadowLibrary(content, pjForeshadowDB(project))`（按 `##` 分节、按表头名映射状态列、空名称行丢弃、同 ID 去重），只取 `status === 'unrevealed'`；人物卡段改用 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF，多行值语义一致）；卷号改用 `parseVolumeNumberFromText` 唯一真源。
- **回归测试**：`tests/unit/engine/cross-volume-snapshot-service.test.ts` 4 条（8 列未回收表两条伏笔只收未揭示、模板全空占位行不产生伏笔、LF 人物卡聚合、CRLF 人物卡聚合）；旧实现 3 failed / 1 passed，修复后 4 passed。

### 9（P1）重建章节的台账清理按裸 split 下标读列——实际是空操作，旧伏笔/时间线行永远删不掉

- **位置**：`ui/rebuild-chapters-modal.ts:156` `removeChapterRows()`（:163 `const cols = line.split('|').map(s => s.trim())`；:165 表头判定 `cols[0] === '#' || cols[0].includes('---')`）。
- **复现**：模板伏笔库是 8 列表（`| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |`），时间线看板是 4 列表（`| 时间 | 对应章节 | 事件 | 影响 |`）。重建流程备份台账后调用 `removeChapterRows(pjForeshadowDB(project), cols => cols.length >= 4 && chapNames.includes(cols[3].trim()))` 与 `removeChapterRows(pjTimelineBoard(project), cols => cols.length >= 2 && chapNames.includes(cols[1].trim()))`。裸 `split('|')` 不去首尾空列，返回数组首元素是空串，所有列下标比 `shared/chapter-table.ts#splitTableCells` 大 1：伏笔表 `cols[3]` 实际是「重要程度」，永不等于「第N章」→ 一行都不删；时间线表 `cols[1]` 实际是「时间」，仅当某行「时间」列恰好写成「第N章」时才错删。
- **影响**：重建章节会重置目标章的骨架/大纲/信息规划并保留已写正文，本应同时删除伏笔库与时间线看板里这些章对应的行，实际全部残留。重建后上下文注入、信息债看板、跨卷状态快照仍引用已重建章节的旧伏笔/事件，与新骨架错配；用户只看到「已备份台账」却看不到清理效果，反复重建会累积重复行。
- **修复**：改走 `shared/chapter-table.ts#splitTableCells`（与其它表格读者同一真源），表头/分隔行改用 `isTableSeparatorLine()` + `cols[0] === '#'`；两个回调的列下标在去外层空列后正好对应「埋设章节」与「对应章节」。
- **回归测试**：`tests/unit/ui/rebuild-chapters-lock.test.ts` 的 fixture 换成真实 8 列伏笔表 + 4 列时间线表（旧 fixture 是 3 列自定义表 `| 伏笔 | 状态 | 章节 |`，裸 split 的错位下标恰好命中，把缺陷掩盖了），新增行为 5 条 + 接线 3 条；旧实现 10 failed / 5 passed（与缺陷 10 用例合计），修复后 15 passed。

### 10（P2）重建章节的分卷大纲解析只认旧版两列表头——核心冲突读不到，且注入点是死占位

- **位置**：`ui/rebuild-chapters-modal.ts#parseChapRows()`（旧实现只识别表头 `| 章号 | 核心冲突 |`）与重建循环里的 `outlineContent.replace('> 钩子内容：', ...)`。
- **复现**：现行分卷大纲模板（`engine/template-service.ts` 的 `volumeOutline`、`00-系统模板/分卷大纲模板.md`）章节规划表是 5 列 `| # | 章节 | 核心冲突 | 一句话概要 | 字数预估 |`，旧版才是两列。新版项目重建时 `parseChapRows()` 找不到两列表头 → 返回 `null`，核心冲突既不进大纲也不参与后续重置。另一条独立问题：即使解析成功，旧注入查找的是引用式占位 `> 钩子内容：`，而现行章节大纲模板（`engine/template-service.ts:132-160`、`00-系统模板/章节大纲模板.md`）写的是列表式 `- 钩子内容：`，`String.replace` 恒不命中 → 冲突从未写进大纲（死路径）。
- **影响**：重建章节后分卷大纲里的「核心冲突」为空或保留旧值，后续正文步骤按缺失冲突生成，重建本应带来的方向修正不生效；用户可感的字段丢失。
- **修复**：`parseChapRows()` 重写为逐行扫描：`### 第N卷` 标题切换目标卷（兼容 `第N卷：` / `第N卷 ` 后缀），表头行按列名定位（章号列 `/^(?:#|序号|章号|章节|章)$/`、冲突列含「核心冲突」），分隔行跳过，章号走 `parseChapterNumberCell`，冲突单元格内的 `|` 转全角；新增 `injectConflictIntoOutline()`：优先在现行 `- 钩子内容：` 前插入 `> 核心冲突：…`，兼容旧 `> 钩子内容：`，都没有时插到一级标题后。冲突列名与注入行前缀抽到 `shared/chapter-table.ts`（`VOLUME_OUTLINE_CONFLICT_HEADER` / `OUTLINE_CONFLICT_PREFIX`），避免解析与写入各写一份中文字面量、也避免界面语言切换改变库内表格解析。
- **回归测试**：同文件新增 `parseChapRows` 3 条（新版 5 列只取目标卷并忽略卷内爽点数字表、旧版两列兼容、无章节表或卷不存在返回 null）与 `injectConflictIntoOutline` 4 条（现行列表式 / 旧引用式 / 自定义无钩子行 / 冲突含 `$&` 不被替换展开）；旧实现 10 failed / 5 passed，修复后 15 passed。

### 11（P1）结构化约束块的高重要度伏笔永不生成——正文生成必须层缺少「不得改设定」约束

- **位置**：`services/constraint-block-service.ts:92-100` `assemble()` 的伏笔段。
- **复现**：伏笔库模板是 8 列表（`# | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态`）。旧实现逐行裸 `split('|')`（保留首尾空单元格，下标比 `shared/chapter-table.ts#splitTableCells` 大 1）后取 `name = cells[1]`、`importance = cells[4]`：`cells[1]` 实际是 `#` 序号、`cells[4]` 实际是「埋设章节」，`/高/.test(importance)` 永不命中 → 无论用户填多少高重要度未回收伏笔，`kind: 'foreshadow'` 约束块都是 0 条。
- **完整使用路径**：`main.ts:2190 buildConstraintBlocks()`（`createVaultConstraintDeps` 直接读伏笔库）→ `main.ts:2120 generateChapterBySceneLoop()` 把 `constraints.section` 放进 `createSceneBodyGenerator` 的 `injectForSceneBody` / `injectForSceneBodyLayers.system`；引擎/步骤入口 `engine/step-runner.ts:1757-1760`；协同写作 `engine/co-writer-engine.ts:1018-1033`（`settings.coWriteStructuredConstraints === true` 时调用）；UI 入口 `ui/advanced-maintenance-modal.ts:192/209`。
- **影响**：正文生成必须遵守层里少了「高重要度伏笔尚未回收，本章若涉及必须与埋设一致」这条约束——用户明明在伏笔库标了「高」，生成时模型拿不到，容易提前揭破或改设定；协同写作开着结构化约束也同样失效。现有 `tests/unit/services/constraint-block.test.ts` 只测 fact/voice，没有伏笔 fixture，所以一直全绿。
- **修复**：改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头映射列 + `##` 分节判定状态），只取 `state === 'unrevealed'` 且重要程度含「高」的行；已回收/已废弃/低重要度不再混入。
- **回归测试**：`tests/unit/services/constraint-block.test.ts` 新增 2 条（8 列模板下高重要度未回收项进入约束块、已回收高重要度项不进入；修复前第 1 条 `expected length 0`）。

### 12（P1）生成后校验的「伏笔逾期」恒不报——一条已落在取错列死路径上的历史修复

- **位置**：`services/post-generation-check-service.ts:122-147` `checkForeshadowOverdue()`。
- **复现**：旧实现 `const name = cells[1]`、`const planned = chapterNumber(cells[3]) ?? 0`（裸 split 固定下标）。8 列标准模板下 `cells[1]` 是 `#`、`cells[3]` 是「重要程度」→ `chapterNumber('高')` 为 null → `planned <= 0` 恒成立，所有行被 `continue` 跳过，「计划回收逾期」检查项永远为空。**更值得注意的是**：原代码在 `:132-134` 有一段注释与修复历史——「章节引用可能是中文数字（第八章），与 chapterNumOf 同走 shared/chapter-ref，否则中文数字计划回收永远解析失败，逾期伏笔被静默漏报」——这条修复本身正确，但落在 `cells[3]` 这个取错列的死路径上，实际效果为零（与用户警告的「修复落在死路径」同型）。
- **完整使用路径**：`runPostGenerationCheck()`（:80-85）生成后依次执行场景覆盖/伏笔逾期/节奏/矛盾；结果进入质量面板、定向修订与 Agent 工具。
- **影响**：用户按「计划回收：第8章」埋下的伏笔到第12章仍未回收时，生成后校验不会给任何提醒，质量面板、定向修订建议与 Agent 自检都拿不到这条风险。
- **修复**：改走共享解析器，只对 `state === 'unrevealed'` 的行取 `plannedReveal`；章节引用仍走 `shared/chapter-ref#chapterNumber`（中文数字/阿拉伯数字都支持），已回收/已废弃行不再参与逾期统计。
- **回归测试**：`tests/unit/services/post-generation-check.test.ts` 新增 1 条 8 列标准模板全路径用例（逾期给出 1 条 warn 且含名称与计划章；修复前 `expected [] to have length 1`）；原有 4 列旧平表与中文数字用例继续通过（按表头映射后取列正确）。

### 共享修复：`shared/foreshadow-table.ts` 从「名称/状态」扩展为完整表格真源

- **原因**：`services/` 层按 `scripts/check-dependencies.mjs` 只允许依赖 `domains/shared/core`，不能 import `engine/ledger/ledger-parse.ts`；而两个服务需要「名称 + 状态 + 重要程度 + 计划回收」。
- **扩展**：`ForeshadowTableRow` 增加 `state`（复用 `shared/foreshadow-status.ts#parseForeshadowRevealState` 真源）/`importance`/`plannedReveal`/`buryChapter`；解析从「只看第一张表表头」改为逐表识别表头 + `##` 分节判定（未回收/已回收/已废弃三张表的列结构不同）；历史平表与旧无表头格式继续兼容，内联补全消费方行为不变。
- **回归测试**：新增 `tests/unit/shared/foreshadow-table.test.ts` 8 条（标准三节模板列映射、已回收/已废弃分节判定、空占位行、无分节平表状态列、4 列旧平表、无表头退回第二列、空内容）；`tests/unit/ui/inline-suggest.test.ts` 断言改为 `toMatchObject`。
### 13（P1）分卷大纲「伏笔布局规划」几乎不生效——空单元格错列 + 「第N章」写法解析失败

- **位置**：`ui/full-writer/template-vars-builder.ts:596-620`（旧行号）`buildContextVars` 的伏笔布局规划段。
- **复现**：模板 `03-大纲与章节/分卷大纲/第1卷_分卷大纲.md`（`shared/template-scaffold-assets.generated.ts`）与官方示例项目（`core/example-project-service.ts:201-205`）的规划表都写「埋入章：第1章 / 暗示章：第2章 / 揭示章：第3章」。旧实现：① `row.split('|').map(trim).filter(len > 0)` 把**中间空单元格**也过滤掉，任意一格留空（模板占位行本就全空、用户常只填部分）就列整体左移；② `parseInt(cells[2])` 对「第1章」得 `NaN` → 0，`hintNums` 同样全 `NaN`。结果 `[埋入]/[暗示]/[揭示]` 三类计划提示几乎永远不出现。
- **完整使用路径**：`buildContextVars`（:427）→ `vars.forcedRevealHint` → 提示词模板 `${forcedRevealHint}`（`shared/prompts/chapter-pipeline-prompts.ts:51/73/316`、`engine/prompts/body-v3-prompts.ts:84`、`engine/planning-combined.ts:124`、`shared/prompts/body-v2-prompts.ts:131`）→ 正文/规划步骤 system 提示词；`engine/step-settlement.ts:162` 还从同一变量解析「本章必须揭示」的名字（`parseForcedRevealNames`），计划提示缺失会连带影响强制揭示。
- **影响**：用户按模板规划好的伏笔埋入/暗示/揭示节奏不会进入提示词，模型只能看到「未揭示伏笔」列表自由发挥；分卷大纲里的跨章伏笔计划形同虚设。现有 `pure-helpers-coverage.test.ts` 用纯数字 `1` / `2,3` / `5` 造 fixture，恰好绕开两个坑，所以一直全绿。
- **修复**：新增 `shared/foreshadow-plan-table.ts#parseForeshadowPlanTable`——按表头名定位列（伏笔名/名称、埋入章/埋设章、暗示章、揭示章/计划回收），章节单元格走 `shared/chapter-table.ts#parseChapterNumberCell` 唯一真源（支持 `1` / `第1章` / `1（开篇）`），暗示章支持逗号/顿号/斜杠/分号多值并去重；`template-vars-builder` 的标题匹配放宽到 CRLF 与无引用块写法，旧的正则还硬编码 `\n\n`。
- **回归测试**：`tests/unit/shared/foreshadow-plan-table.test.ts` 7 条（表头映射、空单元格不移列、历史表头、空名/分隔行、空文本、多值暗示章）；`tests/unit/ui/pure-helpers-coverage.test.ts` 新增 1 条端到端（「第N章」+ 空「伏笔简述」+ 空名占位行；旧实现 1 failed / 118 passed）。
### 14（P1）卷摘要提取只认 Markdown 标题——「前情提要」与「前序卷摘要」恒为空壳

- **位置**：`engine/volume-outline-summarizer.ts` `extract()`（只调 `extractSection` 找 `## 人物弧光` 等标题小节）；消费方 `engine/long-term-memory.ts:103`、`engine/ai-outline-generator.ts:349/384`。
- **复现**：走真实大纲生成链路——`engine/ai-outline-generator.ts` 的输出契约要求卷内容写成 `- **主要事件**：`、`- **人物弧光**：`、`- **伏笔安排**：`、`- **势力变动**：` 等字段行（`OUTLINE_VOLUME_REQUIRED_KEYS`），`ui/plan-book-modal.ts:357#writeVolumeOutlines` 原样落盘 `分卷大纲/第N卷_分卷大纲.md`。`extract()` 对这些文件返回全空数组；`compress()` 又无条件输出 `## 第N卷摘要` 标题，`loadLongTermMemory` 只判 `compressed.trim()` 非空即注入——于是前情提要是「【前情提要：前 N 卷摘要】+ 只有卷标题」的空壳，`ai-outline-generator` 的 `【前序卷关键信息摘要】` 同样只剩标题。
- **完整使用路径**：①正文生成「长篇记忆」：`ui/full-writer/template-vars-builder.ts:953-961` → `vars.longTermMemory` → 正文提示词；`engine/co-writer-engine.ts:715-719` 同源。②递进式大纲：`generateOutline` Phase 2-N 逐卷生成，第 2 卷起的 `previousSummariesText` 进本卷生成提示词（单卷路径 `:250`、超长卷分段路径 `:775`）。
- **影响**：跨卷事件/伏笔/人物弧线不会进入后续卷的正文与大纲上下文，模型只能凭当前卷自由发挥，长线伏笔与势力演变容易断链；用户看到的「前情提要」有标题无内容，且无任何报错。`engine/outline-contract.ts:38-47` 注释自证这是历史缺口：当年只给提示词补了「伏笔安排」「势力变动」两个字段，没有同步改提取器。现有测试 fixture 全用 `## 人物弧光` 标题格式，所以一直全绿。
- **修复**：`extract()` 改为 `readItems`/`readText`：优先 `outline-contract#extractFieldValue` 读 AI 契约字段行（同行内联 + 换行子列表都支持，`isBlankValue` 判占位符），读不到时回退旧标题小节；`伏笔安排` 支持「埋设：A、B；回收：C」一条多值的拆分（保留前缀，pending/已回收分开）。`isBlankValue` 由私有改为导出复用，`toItems`/`splitForeshadowItems` 均为纯函数。
- **回归测试**：`tests/unit/engine/volume-outline-summarizer.test.ts` +3 条（契约字段行全字段提取、单条多伏笔拆分、压缩结果含真实内容）；`tests/unit/engine/long-term-memory.test.ts` +1 条（bullet 格式卷大纲 → 前情提要含「青云宗覆灭」等真实内容）；`tests/unit/engine/ai-outline-generator.test.ts` +1 条（2 卷生成时第 2 卷提示词含第 1 卷「主角完成初步成长」「事件一」「血脉真相」）。旧实现 **5 failed / 32 passed**，修复后 37/37 通过。

### 15（P1）改名时附件/spill 目录被级联二次替换——恢复会话后图片/spill 定位符全部失效

- **位置**：`shared/session-path-rewrite.ts#swapSessionProjectPaths`（旧版按顺序 `next.split(from).join(to)` 逐条替换 `literalReplacements`）；调用链 `services/project-scoped-state-service.ts:341-349#rewriteAgentSessionRaw`。
- **复现**：Agent 会话里带图片时，`ui/services/agent-attachment-store.ts#buildAttachmentBlock` 会把 `.sessions/agent/attachments/<slug>-<hash>/1.png` 写进消息文本。项目 `长篇小说/书A` 改名为 `长篇小说/书A2`（`validateProjectName` 允许，合法），迁移传入三条字面量：旧附件目录→新附件目录、旧「无哈希附件目录」→新无哈希目录、旧 spill 目录→新 spill 目录。第一条先把旧附件目录替换成 `.../attachments/长篇小说-书A2-<newHash>`；第二条的旧值 `.../attachments/长篇小说-书A` 恰是这个新目录的前缀 → 再次命中，产出 `.../attachments/长篇小说-书A22-<newHash>`。
- **完整使用路径**：`ui/rename-project-modal.ts` → `services/project-rename-service.ts#rename` → `ProjectScopedStateService.migrateAgentSession`（会话 JSONL 逐行 `rewriteSessionLineProjectPaths`）→ 目录也已被 `migrateDir` 搬到新名字。恢复会话后历史消息里的附件/spill 链接指向不存在的目录，用户点开图片、Agent 读取附件、spill 恢复都失败；磁盘上实际文件完好，属于「数据在但引用坏」。
- **影响**：改名是用户可见的常规操作，同前缀改名（书A→书A2、第二部→第二部修订）非常常见；只要用过图片附件就一定触发。
- **修复**：改为单遍替换——把有效替换收集进 `Map`，键按长度降序拼成正则（最长优先），用 `next.replace(new RegExp(...,'g'), m => map.get(m) ?? m)` 一次扫描完成；每条命中只替换一次，新值里的内容不会被其它规则再次命中。注释写明级联机制。
- **回归测试**：`tests/unit/shared/session-path-rewrite.test.ts` 级联用例 + `tests/unit/services/project-scoped-state-service.test.ts` 新增 1 条 `migrate` 全路径用例；旧实现 2 failed。

### 16（P2）项目名称含 `$` 时替换串被展开——世界观/写作配置元数据被写成 `新项目名称: 旧名`

- **位置**：`shared/session-path-rewrite.ts#swapSessionProjectPaths` 的项目路径替换串；`services/project-rename-service.ts#syncWorldview` / `#syncWritingProfile`。
- **复现**：`String.replace(re, \`$1${newProject}\`)` 与 `content.replace(/^项目名称:\s*.*$/m, line)` 都把新名称直接当替换串。名称含 `$1` → `` 见 长篇小说/书 /第1章_正文.md ``；名称含 `$&` → 被展开成整段匹配（`见 长篇小说/书 长篇小说/书A/第1章_正文.md`）；世界观文件则写成 `项目名称: 新项目名称: 旧名`。
- **可达性**：UI 改名弹窗 `ui/rename-project-modal.ts` 的 `validateProjectName` 用 `ALLOWED_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_-]+$/` 拦住了 `$`；但 Agent 工具 `rename_project`（`engine/agent/harness/host-tools.ts` → `ui/services/agent-port.ts`）与 `ui/wizard-checker.ts` 只走 `services/project-rename-service.ts#isSafeProjectFolderName`（只拦 `\\/:*?"<>|`、控制字符、首点、盘符、保留名），`$` 可以进入。另一条路径是旧会话/旧项目里已经存在带 `$` 的名字被再次迁移。
- **影响**：会话文本里的旧路径被重写成错误路径（项目引用失效）；世界观 `项目名称` / 写作配置 `projectName` 字段被写成 `新$&` 或展开后的错误字符串，后续读取项目名称/风格配置的模块拿到脏值。
- **修复**：项目路径替换改函数 `(_m, boundary) => boundary + newProject`；世界观/写作配置两处 `replace` 也改 `() => line`（与已有的 `syncProjectMeta` 注释口径一致）。
- **回归测试**：`tests/unit/shared/session-path-rewrite.test.ts` 的 `$1` / `$&` 两条 + `tests/unit/services/project-rename-service.test.ts` 新增 1 条；旧实现 4 failed。

### 17（P1）跨卷快照第二实现漏采 CRLF/BOM 人物卡、把模板占位行当成伏笔

- **位置**：`engine/cross-volume-integration.ts#CrossVolumeIntegrator` —— `scanCharacters`（:230-253）/`scanFactions`（:258-277）依赖私有 `parseYamlFrontmatter`（:396-417）；`scanForeshadows`（:283-330）。
- **复现**：该文件是跨卷快照的另一套实现（第六轮修的是 `engine/cross-volume-snapshot-service.ts`，两套能力并存）。①人物卡/势力卡用 `/^---\n([\s\S]*?)\n---/` 只认 LF 开头，Windows 下由 Obsidian/编辑器写成 CRLF 或带 BOM 的人物卡整张解析为空；但代码不判空，仍 push 一条全空记录，快照人物表出现 `|  |  |  |  |`。②伏笔扫描逐行 `splitTableCells` 后按裸下标 `cols[1..4]` 取名称/重要程度/埋设章/计划回收，只跳过首列为 `#`、含 `---`、等于 `伏笔` 的行；标准模板占位行 `| | | | | | | | 待回收 |` 首列为空 → 被当成一条空名伏笔。旧版无 `##` 分节平表也因固定下标取不到正确列。
- **完整使用路径**：①`ui/full-writer/context-loader-controller.ts:263-267` 在卷首章调用 `new CrossVolumeIntegrator(...).generateSnapshot(project, volName, `${project}/04-项目总控`)`，快照内容作为 `vars['crossVolumeSnapshot']` 前置拼进正文生成提示词（`ui/full-writer/template-vars-builder.ts:669-670`）；②`engine/co-writer-engine.ts:692-693` `getSnapshotContext()` 把快照拼进协同写作提示词；③`engine/ai-outline-generator.ts:296-298` `getSnapshotData()` 把结构化人物/伏笔喂给大纲蓝图质量控制。
- **影响**：卷首章正文与协同写作拿到的是「人物全空 + 一条空名伏笔」的快照，上一卷人物状态/势力变化完全丢失，跨卷续写容易人物设定漂移；大纲蓝图质量控制也拿不到上一卷真实人物/伏笔。用户端表现为跨卷快照文件里人物表整列空白、多出一条 `|  |  |  |  |`，且无任何报错。
- **修复**：人物卡/势力卡改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF），解析不到任何字段的说明文件直接跳过，`姓名`/`名称` 缺失时回退文件名；伏笔改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头映射列、按 `##` 分节判定状态），只保留 `state === 'unrevealed'` 的行，空名占位行由解析器丢弃；删除已无调用方的私有 `parseYamlFrontmatter`。
- **回归测试**：新增 `tests/unit/engine/cross-volume-integrator.test.ts` 6 条（8 列模板 + 占位行 / 旧无分节平表 / CRLF 人物卡 / BOM+CRLF 势力卡 / 无 frontmatter 说明文件 / `generateSnapshot` 端到端内容与落盘一致）；旧实现 6 failed / 0 passed。
### 18（P1）台账/知识库迁移按旧表格式解析——当前模板下时间线丢主线纪元、伏笔库空转、派生知识库丢 frontmatter

- **位置**：`shared/ledger-card-model.ts#parseTimelineBoard`（只取第一张「时间」表、列名只认 `章节/章/出处`）、`#parseForeshadowLibrary`（名称列只认 `伏笔/名称/伏笔名/内容`）；`shared/knowledge-card-model.ts#renderWorldview` / `#renderSettingLib`（固定输出标题与分节、丢弃 frontmatter/前言）；入口 `services/ledger-migration-service.ts`、`services/knowledge-migration-service.ts`，Agent 工具 `migrate_ledger_and_knowledge`。
- **复现**：①现行 `02-时间线与伏笔/时间线看板.md` 模板是「背景纪元」与「主线纪元」两张 `###` 表（`| 时间 | 对应章节 | 事件 | 影响 |`）。旧解析器找到第一张含「时间」的表后，遇到下一个 `###` 标题即 `break`——主线纪元整表丢失；列名映射不认「对应章节」，章节字段恒空；卡片模型没有 `影响` 字段，迁移写卡与派生看板把它丢掉。②现行 `伏笔库.md` 三节表的名称列写「伏笔名称」，旧候选列表 `伏笔/名称/伏笔名/内容` 匹配不到 → 解析出 0 张卡；迁移服务见派生视图为空就跳过替换，用户执行迁移后伏笔库仍是单表、卡片目录也没有生成（静默空转）；即使解析出来，「关联主线/回收方式/原因/废弃章节」也在渲染时丢失。③旧 `renderWorldview`/`renderSettingLib` 固定写 `# 世界观总览` + 请勿手改 + 各 `##`，把原文 frontmatter（`世界名称` / `项目名称`）与简介丢弃；项目改名服务 `syncWorldview` 依赖 `项目名称:` 行，`wizard-checker` 依赖 `世界名称` 自动填充，两处随之失效。
- **完整使用路径**：①`core/command-registry.ts:814 runLedgerMigrationCommand` 只做 dryRun 预览；实际执行入口是 Agent 工具 `engine/agent/harness/host-tools.ts:2161 migrate_ledger_and_knowledge`（`dryRun=false`）→ `ui/services/agent-port.ts:968` → `main.ts:2028 migrateKnowledge` / `:2040 migrateLedger`。②迁移结果：时间线事件卡/伏笔卡写入 `02-时间线与伏笔/时间线卡片/`、`伏笔卡片/`，并把原单表替换为「派生视图」；知识库把世界观总览/设定库按 `##` 拆成条目卡后重写原文件。
- **影响**：用户点「迁移台账与知识库」后，界面成功、无任何报错，但：主线纪元事件没有进入新卡片与派生看板（跨卷上下文、时间线注入从此只剩背景纪元）；伏笔库卡片目录为空、派生库没有更新（迁移等于没做）；世界观/设定库原文件的 frontmatter 与简介丢失，导致项目改名不再同步世界观、新建项目向导自动填充失效，且原数据只在备份文件里。属「用户可见操作静默丢数据」。
- **修复**：`parseTimelineBoard` 改为逐行扫描并跟踪 `###` 纪元标题（`era`），按表头名定位列（时间/事件名称/对应章节/地点/涉及人物/类型/影响），模型补 `impact`、`era`；`parseForeshadowLibrary` 按 `##`/`###` 分节标题判定状态（未回收/已回收/已废弃），名称列与各字段按表头名候选取，模型补 `mainline`/`method`/`reason`/`abandonedChapter`，跳过表头与空名占位行；`renderTimelineBoard` 按当前「时间/对应章节/事件/影响」列序并保留 `### 纪元` 分组，`renderForeshadowLibrary` 按当前模板三节列序输出，两者都清洗单元格 `|` 与换行，保证 `parse(render(x))` 往返一致；`services/ledger-migration-service.ts` 卡片渲染补「影响/纪元/关联主线/回收方式/原因/废弃章节」；`shared/knowledge-card-model.ts` 新增 `extractKnowledgePreamble()`，迁移时把首个 `##` 前的原文（frontmatter/H1/简介）作为前言写回派生视图，并修正知识库迁移 catch 里误标 kind `worldview` 的日志路径。
- **回归测试**：新增 `tests/unit/shared/ledger-card-model-current-template.test.ts` 4 条（当前双纪元时间线 3 卡含 impact/era/对应章节、渲染往返、当前三节伏笔 3 卡状态与字段、渲染往返）；`tests/unit/services/ledger-migration-service.test.ts` +1 条（当前模板 6 张卡、派生看板含主线事件与章节、派生伏笔库含三节与关联主线、时间线卡含影响/章节）；`tests/unit/services/knowledge-migration-service.test.ts` +1 条（派生世界观保留 tags/世界名称/项目名称 与简介）；旧实现 6 failed / 11 passed，修复后 5 文件 30 条全部通过。

### 19（P2）流程诊断报告的未揭示伏笔统计读错列——已回收伏笔被算成未揭示、模板占位行计入空名

- **位置**：`ui/diagnose-writer-modal.ts#diagnose` 的「## 4. 信息债状态」段（旧实现 `cols.length >= 6 ? cols[5] : cols[1] || ''` 取状态列）。
- **复现**：用标准模板建项目（`伏笔库.md` 为未回收 8 列 + 已回收 8 列 + 模板占位行），未回收表填 `| 1 | 血玉来历 | 高 | 第3章 | 第12章 | 林渊 | 主线-寻亲 | 未回收 |`，已回收表填一行但「关联主线」留空 → 打开命令面板「流程诊断工具」→ 选项目/卷/章号 → 开始诊断。旧实现下：`cols[5]` 是「相关人物」，血玉来历因 `status == '林渊'` 被漏计；已回收行的 `cols[5]` 是「关联主线」，为空时命中 `status === ''` 被算成未揭示；占位行 `| | | | | | | | 待回收 |` 首列为空不被跳过，同样按 `status === ''` 计入且名单里出现空名。历史 6 列平表里「待揭示」「待回收」不含字面「未揭示」，同样漏计。
- **完整使用路径**：命令面板「流程诊断工具」（`ui/command-ui-executor.ts:417`）→ `DiagnoseWriterModal.onOpen` →「开始诊断」→ `diagnose()` → 读取 `${project}/02-时间线与伏笔/伏笔库.md` → 组装报告写入 `${chapDir}/第N章_诊断报告.md` 并在 Obsidian 中打开。报告里的「未揭示伏笔: N 个」以及 N>5 时的「本批将揭示: …」是用户判断信息债与下一章揭示计划的依据。
- **影响**：诊断报告给出错误的信息债数量与名单——已回收伏笔被列为待揭示、真正待揭示的伏笔被漏掉、模板空行让数量偏多；用户按报告调整下一章揭示计划时会基于错数据。
- **修复**：新增导出 `summarizeUnrevealedForeshadows(content)`，内部走 `shared/foreshadow-table.ts#parseForeshadowRows`（与结构化约束块、生成后校验、内联补全同一真源），按表头映射状态列、按 `##` 分节推断、空名占位行由真源丢弃，只统计 `state === 'unrevealed'`；`diagnose()` 改用该函数，报告文案与计数分支不变。
- **回归测试**：新增 `tests/unit/ui/diagnose-foreshadow-count.test.ts` 6 条（8 列模板下相关人物已填的未回收伏笔计入、已回收表关联主线为空不计入、模板空占位行不产生空名、历史 6 列平表的未揭示/待揭示计入而已揭示不计、已废弃 4 列表不计入、空内容为 0）；旧实现 4 failed / 2 passed。

### 20（P1）结算派生看板读错列/错字段——信息债数字失真、叙事总览三张表整段错位

- **位置**：`engine/settlement-engine.ts#refreshInfoDebt`（伏笔统计取 `cols[cols.length-1]` 当状态；人物卡 `/^---\n([\s\S]*?)\n---/` + `includes('当前状态:')` LF-only）、`#generateNarrativeOverview`（`collectEntities` 硬编码 `名称`/`状态` 字段并固定输出 3 列；伏笔段/时间线段直接把台账原始行贴到 4 列/3 列表头下）。
- **复现**：标准项目——人物卡为 CRLF（`姓名: 林渊` / `当前状态: 重伤` / `entity_last_changed_at: 第3章`），势力/地点/物品卡各一张；伏笔库未回收 8 列一行 + 模板占位行 `| | | | | | | | 待回收 |`，已回收 8 列一行（回收方式为「决战中揭示」）；时间线看板主线纪元一行 `| 深夜 | 第1章 | 码头遇袭 | 局势紧张 |` → 触发结算重写 `04-项目总控/信息债看板.md` 与 `叙事总览.md`。旧实现输出：信息债看板「未揭示伏笔：1 / 已揭示伏笔：2」（占位行「待回收」含「回收」被算成已揭示）、「已填写当前状态：0 / 状态待更新：1」（CRLF 人物卡被整张判缺失）；叙事总览人物段只剩占位行 `| - | - | - |`（CRLF 卡整张跳过，LF 卡也只读到 `-` 状态）、势力/地点/物品的 3 列行贴进 2 列表头、伏笔段出现 `| # | 伏笔名称 | 重要程度 | …` 原始 8 列表头行与占位行、时间线段把 `| 深夜 | 第1章 | 码头遇袭 | 局势紧张 |` 贴进「时间点/事件/来源章」3 列表头。
- **完整使用路径**：每次结算 `engine/settlement-engine.ts:555` / `:765` 调 `refreshInfoDebt` 重写信息债看板；`engine/step-runner.ts:2464-2469`、`engine/settlement-service.ts:210-215`、`ui/full-writer/batch-pipeline-runner.ts:514-519` 调 `generateNarrativeOverview` 重写叙事总览。两个文件都落在 `04-项目总控/`，用户在工作台与 Agent 读取，也是跨卷续写前的总览依据。
- **影响**：信息债看板是用户判断「哪些人物状态过期、还有多少伏笔没回收」的依据，数字失真（已揭示多算、人物全判待更新名）会让用户误判并据此调整下一章计划；叙事总览的人物/势力/地点/物品/伏笔/时间线六段同时错位，Markdown 渲染成残缺表格，跨卷总览实际不可用，且全程无报错。
- **修复**：①伏笔统计改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头映射 + `##` 分节判定状态，占位行由解析器丢弃）；②人物卡与实体卡改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF），按各类模板字段取值（人物 `姓名`/`当前状态`、势力 `名称`/`地位/排名`、地点 `名称`/`地理特征`、物品 `名称`/`所属/归属`），并按表头列数输出（人物 3 列、其余 2 列），解析不到 frontmatter 的说明文件跳过；③时间线改走 `engine/ledger/ledger-parse.ts#parseTimelineBoard`（4 列/7 列兼容、按表头映射），只输出真实事件记录；④伏笔段同样改为真源记录行（名称/状态/埋入章/计划揭示章）。
- **回归测试**：新增 `tests/unit/engine/settlement-derived-boards.test.ts` 4 条（CRLF 人物卡与四类实体字段、叙事总览六段列语义、伏笔生命周期真源行、信息债看板统计）；旧实现 4 failed / 0 passed。

### 21（P1）正文改名/卷目录重命名后写作统计虚高——日/周/月产出被整章重复计入

- **位置**：`services/writing-stats-service.ts` 只实现了 `handleFileChange` / `handleFileDelete`，没有 rename 处理；`main.ts` 的 `app.vault.on('rename', ...)` 只处理项目目录（`migrateProjectPath`），没有 `TFile` 分支。
- **复现**：正文 `第1章_正文.md`（3000 字）已扫描入账 → 改名为 `第1章_改名_正文.md` → 下一次 `scan()`：`pruneMissingFiles` 删掉旧快照，新路径按「首次出现」调 `recordFileWords` 记 delta=3000 → 当日/本周/本月产出翻倍。卷目录改名（`第1卷` → `第2卷`）一次把整卷章节全部重计。旧实现源码中不存在 `handleFileRename` / `migrateFilePathPrefix`。
- **完整使用路径**：① 启动期旧格式迁移 `engine/chapter-utils.ts#migrateLegacyFile` 的 `await fs.rename(file.path, newPath);`；② Agent `move_file` 工具（`ui/services/agent-port.ts:1343-1344` 的 `await app.fileManager.renameFile(file, target.path)`，禁止跨项目、项目内移动/改名合法）；③ 用户在文件管理器手动重命名正文章节或卷目录。台账由 `main.ts#_initWritingStats` 注册的 vault 监听写入 `data/writing-stats.json`，UI `ui/writing-stats-modal.ts` 展示日/周/月产出。
- **影响**：写作统计是用户判断「今天写了多少、进度如何」的唯一来源；改名/整理目录是常见操作，统计虚高后用户会误判产出与进度，全程没有任何提示。审计 `docs/audits/auto-cross-audit-2026-11-09-data-consistency.md` 的 C-13 与 followup D-12 早已记录「改名无 rename 处理，prune 后按整本重计」，一直未修。
- **修复**：`services/writing-stats-service.ts` 新增 `handleFileRename(oldPath, file)`（只迁移快照键、不产生 delta；目标不是正文时移除快照）与 `migrateFilePathPrefix(oldPrefix, newPrefix)`（迁移目录下所有正文快照并立即落盘，失败记 `log.warn`）；`main.ts` 的 rename 监听补 `TFile` 分支与「非项目目录」分支，项目目录继续走 `migrateProjectPath`。
- **回归测试**：新增 `tests/unit/services/writing-stats-rename.test.ts` 6 条（正文改名不重计、卷目录前缀迁移、改成非正文后移除快照、未知旧路径不改账、`main.ts` 事件接线断言、服务层不调 `recordFileWords` 的防死方法断言）；旧实现 6 failed / 0 passed。

### 22（P1）开书规划读不到项目已有的伏笔/时间线事件——大纲提示词恒显示「无」

- **位置**：`ui/plan-book-modal.ts#readContextFile`（只解析 frontmatter）与 `engine/ai-outline-generator.ts` 的卷级提示词「已有元素」段。
- **复现**：项目 `02-时间线与伏笔/伏笔库.md` 按标准模板已有 20 条伏笔、`时间线看板.md` 已有若干主线事件（数据都在正文表格里，模板 frontmatter 只有 `tags`）→ 从工作台打开「开书规划」生成大纲，捕获发给 AI 的 prompt：`【已有伏笔】无`、`【已有时间线事件】无`。旧实现 `readContextFile` 的 `content.match(/^---\n([\s\S]*?)\n---/)` 解析不到任何字段，返回空串。
- **完整使用路径**：`ui/plan-book-modal.ts` 收集 `existingWorldElements`（伏笔/时间线两次 `readContextFile`）→ `engine/ai-engine.ts#generateOutline` → `engine/ai-outline-generator.ts` 卷级 prompt 的 `【已有伏笔】${existingElements?.foreshadows || '无'}`（蓝图质量控制 `:1160-1165` 同样注入）→ AI 生成分卷大纲并写入 `分卷大纲/第N卷_分卷大纲.md`。`generateOutline` 的生产调用方只有开书规划。
- **影响**：用户已积累的伏笔与既定时间线对 AI 隐藏，规划阶段会重复埋设同名/同功能伏笔、让已发生事件再次发生；`:1157` 的既有注释正说明拿不到已有势力/伏笔会导致 AI 编造名称，进而触发跨卷 critical 误报与重写风暴。另一面：CRLF/BOM 人物卡/势力卡被 LF-only 正则整张跳过，Windows 用户的大纲规划人物上下文同样为空。
- **修复**：新增 `engine/ledger/ledger-prompt-context.ts#formatUnrevealedForeshadowsForPrompt` / `formatTimelineEventsForPrompt`（只取未揭示伏笔、跳过空名、最多 30 条，格式串收口在 engine 层）；`plan-book-modal` 新增 `readForeshadowsSummary` / `readTimelineSummary`，用 `engine/ledger/ledger-parse.ts` 的权威解析器按表头/分节读正文表格，文件缺失/解析失败返回空串不阻断；`readContextFile` 改用 `shared/frontmatter.ts#parseFrontmatter` 兼容 BOM/CRLF。
- **回归测试**：新增 `tests/unit/ui/plan-book-existing-elements.test.ts` 7 条（CRLF 人物卡与排序、未揭示伏笔摘要与已回收/占位行过滤、双纪元时间线摘要、文件缺失降级、两处接线断言、engine 层格式化模块断言）；旧实现 7 failed / 0 passed。


### 23（P1）伏笔管理器无视分节与表头——信息债看板数字失真、真实未回收伏笔整批不进正文注入

- **位置**：`engine/foreshadow-manager.ts#generateInfoDebtBoard`（伏笔统计按固定下标取最后一格）、`#getUnrevealedForeshadows`、`#getForeshadowWarnings`（都走私有 `parseForeshadowTable*` 固定列下标）、人物卡状态（`/^---\n([\s\S]*?)\n---/` + `includes('当前状态:')`，LF-only）；共享判定 `shared/foreshadow-status.ts#UNREVEALED_PATTERN` 缺「待回收」。
- **复现**：标准项目（伏笔库三节 8/8/4 列、模板占位行 `| | | | | | | | 待回收 |`，未回收表填 `血玉来历 … 待回收`；人物卡为 CRLF）→ 结算后 `04-项目总控/信息债看板.md` 写出「未揭示伏笔：4 / 已揭示伏笔：4 / 已废弃：0」、人物「已填写当前状态：0 / 状态待更新：1」；`getUnrevealedForeshadows` 返回空名、`伏笔名称` 表头、已废弃项与空串（真实的「血玉来历」因待回收被算成已揭示）；`getForeshadowWarnings` 同理无预警；历史无分节平表只返回状态列字面「未揭示」的一条，`待回收` 的断剑来处被排除。
- **完整使用路径**：①`engine/settlement-engine.ts:555` / `:765` 每次结算调 `refreshInfoDebt` → `foreshadowManager.generateInfoDebtBoard` 重写信息债看板；②`engine/knowledge-injector.ts:1742-1747` 卷首/正文注入调 `getUnrevealedForeshadows` 取未揭示伏笔清单；③`ui/full-writer/template-vars-builder.ts:578` 取 `getForeshadowWarnings` 生成章前伏笔预警。三处都是用户可见的「信息债/伏笔节奏」依据。
- **影响**：看板数字与名单错误（已揭示多算、未揭示漏算、空名混入），用户据以判断信息债会误判；正文注入拿到的「未揭示伏笔」为空或含错误状态，AI 收不到真实未回收伏笔，伏笔回收节奏断裂；章前预警失效。全程无报错。
- **修复**：伏笔统计、未揭示列表、预警列表全部改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头名映射列、按 `##` 未回收/已回收/已废弃分节判定状态，空名占位行由解析器丢弃）；人物卡状态改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF）；`shared/foreshadow-status.ts#UNREVEALED_PATTERN` 补「待回收」（与 `engine/ledger/ledger-model.ts#normalizeForeshadowStatus` 的既有枚举一致）；删除已无调用方的私有 `parseForeshadowTable`/`parseForeshadowTableFallback` 与模块级 `parseForeshadowTableContent`/`parseForeshadowTableFallbackLegacy`。
- **回归测试**：新增 `tests/unit/engine/foreshadow-manager-info-debt.test.ts` 4 条（三节模板下看板未揭示/已揭示/已废弃计数、CRLF 人物卡计为已填写、`getUnrevealedForeshadows` 返回 `['血玉来历']`、历史平表待回收计入）；`tests/unit/shared/foreshadow-status.test.ts` 否定语义补「待回收」；旧实现 4 failed / 4 passed。

### 24（P1）角色卡解析不认缩进/CRLF/BOM——灵魂层与审查人物上下文整块丢失

- **位置**：`engine/character-soul.ts#parseCharacterCore`（嵌套块正则 `^\s{2}${field}:` 只认恰好 2 空格缩进；frontmatter 只认 `^---\n`）；`engine/review-agent.ts` 的两处人物卡收集（`c.match(/^---\n([\s\S]*?)\n---/)` + `new RegExp(`${k}:\\s*...`)`，LF-only）。
- **复现**：人物卡 frontmatter 用 4 空格或 tab 缩进 `character_core:` 块（合法 YAML），或文件为 CRLF/BOM → `extractCharacterCoreFromContent(...).hasSoul` 为 false、九个字段全空；审查侧 `reviewChapter`/`reviewVolume` 收集到的 `characters` 字符串里没有该角色。旧实现以 LF+2 空格模板为唯一输入假设。
- **完整使用路径**：①灵魂层：`engine/co-writer-engine.ts#gatherAllCharacterCores`、`engine/context-manager.ts#extractCharacterCoreFromContent` → `buildCharacterSoulSummary` → `ui/full-writer/template-vars-builder.ts` 的 `characterCores`/`protagonistSoulDetail`/`characterSouls`（正文 V2 提示词、`engine/emotion-planner.ts` 情绪规划、`shared/prompts/soul-driven-prompts.ts`）；②审查：`ui/review-chapter-modal.ts` → `ReviewAgent.reviewChapter/reviewVolume` → `aiEngine.reviewChapter/reviewVolume` 的 `characters` 上下文 → 审查报告。
- **影响**：外部编辑器/迁移/手工编辑产生 4 空格缩进或 Windows CRLF（Notepad 另存带 BOM 也常见）的人物卡时，正文生成收不到灵魂层（九字段全空）、审查报告看不到这些角色；全程无报错、无提示，用户只看到「无灵魂层数据」或审查结果漏评。
- **修复**：两处改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF/闭合行尾随空格，把任意缩进的嵌套键拍平成顶层键），删除自写嵌套块与回退正则；审查人物卡输出格式（`- 名字：状态=…，动机=…`）保持不变。
- **回归测试**：`tests/unit/engine/character-soul.test.ts` 追加 4 条（4 空格缩进、tab 缩进、CRLF、BOM+CRLF 均能提取 9 字段）；新增 `tests/unit/engine/review-agent-character-cards.test.ts` 3 条（CRLF/BOM 人物卡不被跳过、LF 输出格式回归）；旧实现 6 failed / 18 passed。

### 25（P1）润色编辑器跨章自动保存竞态——旧章末段编辑丢失、迟到回调污染新章节

- **位置**：`ui/polish-editor.ts` 自动保存（`debounceFixed('polish-save', …, 500)`，防抖 key 固定、实例跨章节复用）、`ui/full-writer-view.ts` 的切章入口（`handleFileChange` / `resetAndGoToSelector` / `onClose`）、`ui/full-writer/tab-controller.ts#renderTabContent`（就地清空共享 `stepResults`）。
- **复现**：A 章润色编辑器输入 → 500ms 内切到 B 章并输入（或页签切换触发 `renderTabContent` 清空/恢复共享 `stepResults`）。旧实现：`AdaptiveDebounceManager` 同 key 的新调度会 `clearTimeout` 掉 A 章的待保存任务 → A 章最后一段编辑不落盘；若 A 的回调在切章后才触发，它会把 A 章正文写进共享 `stepResults[BODY_GENERATION]`——B 章没有正文时，B 章润色编辑器会显示 A 章内容，再输入就用 B 章的章目录把 A 的内容写进 B 章正文文件，保存成功的 `onSaved` 还会把 B 章下游步骤误标失效。旧实现源码中不存在 `flushPendingAutoSave` / `renderSeq` / `flushPendingEdits`。
- **完整使用路径**：工作台 `ui/full-writer-view.ts:669` 只创建一次 `PolishEditor`（跨章节复用）；`:2577 renderPolishEditor` 每次把当前 `this.stepResults` 与章目录传进去；切章由 `workspace.on('file-open')` → `handleFileChange`（:1279）或页签 `TabController#renderTabContent`（:160 先 `tabContent.empty()` 再就地 `delete stepResults[key]`）触发；写盘经 `StepRunner#writeFixToBody` 落到当前 `chapDir`。
- **影响**：①用户正常「快速翻下一章」会静默丢稿；②B 章润色编辑器显示 A 章正文，用户继续编辑即把 A 章内容覆盖写入 B 章正文文件（跨章正文污染）；③B 章下游步骤被误标失效需要重跑。三种后果全程无报错，界面只显示「已保存」。
- **修复**：`PolishEditor` 新增 `flushPendingAutoSave()`（flush 防抖并等待在途写盘）与 `renderSeq` 目标序号；`render()` 换章前先 flush 再自增序号；自动保存回调抽出 `runAutoSave(renderSeq, ctx)`——写盘始终按发起时的章目录执行，内存回写 / 状态栏 / 失败回滚 / `onSaved` 仅在目标仍是当前章时生效。接线：`handleFileChange`、`resetAndGoToSelector`、`onClose`（`destroy()` 改 async 且先 flush），以及 `TabController` 新增的 `flushPendingEdits`（在 `tabContent.empty()` 与清空 `stepResults` 之前调用）。
- **回归测试**：新增 `tests/unit/ui/polish-editor-autosave-switch.test.ts` 9 条（切章前落盘、迟到回调不污染新章、同章重渲染先落盘、destroy 前落盘、写失败回滚、无待保存不写盘 + 3 条接线断言）；旧实现 5 failed / 1 passed；关联 `full-writer-tab-controller-dispose` / `full-writer-view-contracts` / `polish-editor-flow` / `polish-editor-project-d6` / `polish-editor-entity-marked` 5 文件 32 条通过。

### 26（P1）轻结算部分失败被吞——界面与 Agent 报「轻结算完成」，本章实际未标记 settled

- **位置**：`engine/settlement-service.ts#settleLight`（无分析报告走轻结算的私有分支）；消费方 `ui/chapter-settlement-modal.ts`（章节结算弹窗）与 `engine/agent/harness/host-tools.ts`（Agent `settle_chapter` 工具）。
- **复现**：对一章没有分析报告的正文点章节结算（或 Agent 传 `allowLight: true`）。引擎 `engine/settlement-engine.ts#settleLightUnlocked` 在实体卡、伏笔库、正文 frontmatter 任一写入失败时会聚合 `lightFailures` 并置 `lightPartial = true`（且 `hasPreBodyFailure` 为真时不把正文标 `status: settled`）。旧实现 `settleLight` 丢弃引擎返回值、固定返回 `{ ok: true, mode: 'light', wordCount }`，因此弹窗走成功分支显示「轻结算完成（…字）」并刷新关闭，Agent 返回 `ok: true`。
- **完整使用路径**：章节结算弹窗 → `settleChapter` →（`listFolderFiles` 找不到「分析报告」）→ `settleLight` → `SettlementEngine#settleLight`（引擎侧已正确标记部分失败）→ service 吞掉结果 → 弹窗 `showSuccessNotice` / Agent 成功文案。后续批量结算与下一章推进都会把本章当已成功结算。
- **影响**：实体出场状态、伏笔状态或正文 `settled` 标记写入失败时，用户与 Agent 都被告知「轻结算完成」，实际本章可能仍未标记 settled；用户不会重跑，信息债看板/出场状态/下一章上下文全部基于旧数据，且全程无任何提示。同类能力 `engine/mode-unit-settlement.ts` 与 `ui/full-writer/unit-writer-controller.ts` 早已按 `lightPartial` 显式警告，这条「长篇小说章节结算」链漏了同一语义。
- **修复**：`settleLight` 捕获引擎返回值，`detail.lightPartial` 时按 `lightFailures` 组装明细（实体卡名单/伏笔库/正文状态），返回 `{ ok: false, mode: 'light', aborted: 'light-partial', failure, wordCount, lightFailures }` 并 `log.warn`；`SettlementOutcome` 新增 `lightFailures` 字段与 `aborted = 'light-partial'`。弹窗新增警告分支（i18n `chapterSettlement.lightPartial`，不关闭弹窗可直接重试）；Agent 工具返回 `ok: false` + 「本章未标记 settled，轻结算幂等，修正失败项后重跑即可修复」。
- **回归测试**：新增 `tests/unit/engine/settlement-service-partial-states.test.ts` 中覆盖：`lightPartial` → `ok: false / aborted 'light-partial'`、`wordCount` 保留、`lightFailures` 透传、failure 含实体名与「未标记 settled」；无明细的部分失败同样报失败；正常轻结算仍 `{ ok: true }`。

### 27（P1）三种失败状态被压平成「已回滚」——附加步骤已写入部分无法回滚，用户被告知数据干净

- **位置**：`engine/settlement-service.ts` 的回滚/部分失败分支（`aborted` 只产出 `'rolled-back'`）；消费方 `ui/chapter-settlement-modal.ts` 与 `engine/agent/harness/host-tools.ts` 对 `'rolled-back'` 硬编码「已回滚」。
- **复现**：核心结算失败后引擎先按 journal 回滚；如果回滚成功后附加步骤（V2 关系、承诺账本、角色弧线）写入失败，引擎置 `partialFailure`（此时 journal 已清空，附加写入无法回滚）；如果回滚本身有失败项，引擎置 `settlementPartial = true`。旧实现把两者都压成 `aborted: 'rolled-back'`，弹窗提示「本次结算失败并已回滚…未写结算表、未标记正文 settled，请修正报告后重试」，Agent 同样说「结算失败并已回滚」。
- **完整使用路径**：章节结算弹窗 / Agent `settle_chapter` → `settleChapter` → `SettlementEngine#settle` 返回 `partialFailure` / `settlementPartial` → service 压平为 `rolled-back` → 用户按提示只修报告便重试，未核对已半写的关系图/承诺账本/角色弧线，也未用章节版本历史核对回滚不完整的文件。
- **影响**：`partialFailure` 时关系/账本/弧线已部分生效且不回滚，界面却告诉用户「已回滚」——用户以为数据干净，重新结算前不会检查被覆盖的实体；`settlementPartial` 时文件可能处于半改状态，界面也不提示手动核对。引擎自己在回滚不完整时弹「需用章节版本历史手动核对」的 critical Notice，与弹窗/Agent 文案互相矛盾。其它三个同类消费方（`engine/step-settlement.ts`、`engine/step-runner.ts`、`ui/full-writer/batch-pipeline-runner.ts`）早已按 `result.rollback` 条件化措辞，这条「service + 弹窗 + Agent 工具」链漏网。
- **修复**：`aborted` 区分 `'rollback-incomplete'`（`settlementPartial`）、`'partial-failure'`（`partialFailure` 且无 `rollback`）、`'rolled-back'`（真正已回滚）；ledger 失败文案按三态分别写「已回滚 / 回滚不完整 / 附加步骤已写入部分无法回滚」。弹窗新增两个警告分支（i18n `chapterSettlement.rollbackIncomplete` / `partialFailure`），明确「先用章节版本历史手动核对」与「先人工核对关系图/承诺账本/角色弧线，再重试」；Agent 工具同样返回 ok:false 与对应指引。
- **回归测试**：同文件覆盖 `partialFailure` 无 rollback → `'partial-failure'` 且 failure `附加步骤失败：V2 关系、承诺账本`；`settlementPartial + rollback{2,1}` → `'rollback-incomplete'` 且 `恢复 2 项，回滚失败 1 项`；`rollback{2,0}` → `'rolled-back'` 且仍含「恢复 2 项」。

### 28（P2）`allowLight` 绕过已结算重跑守卫——Agent 未声明 `allowRerun` 也能重跑已结算章节

- **位置**：`ui/services/agent-port.ts` 的 `settleChapter` 确认回调（`confirm: async () => options?.allowRerun === true || options?.allowLight === true`）。
- **复现**：对已标记 settled 的章节，Agent 调 `settle_chapter` 只传 `allowLight: true`（无分析报告时轻结算的常规用法）→ `engine/settlement-service.ts#settleChapter` 先调 `confirm({ kind: 'already-settled' })` 询问 → 旧实现在回调里忽略 `request.kind`，`allowLight` 直接放行 → 结算重跑。工具描述与 `SettlementConfirmRequest` 契约都要求「默认拒绝重跑已结算的章，确需重跑必须显式 `allowRerun: true`」。
- **完整使用路径**：Agent 工具 `settle_chapter`（`engine/agent/harness/host-tools.ts`）→ `AgentPort#settleChapter` → service 的已结算守卫 `confirm` → 旧实现放行 → 重跑结算，可能重复写结算表/覆盖实体状态。
- **影响**：Agent 在未声明重跑意图时即可重跑已结算章节，违反工具契约；用户以为 Agent 只能对未结算章节做轻结算，实际可能覆盖已结算数据。
- **修复**：`engine/settlement-service.ts` 导出纯函数 `allowSettlementConfirm(kind, options)`：`already-settled` 只认 `allowRerun === true`，`light-settlement` 只认 `allowLight === true`，未传 options 一律拒绝；`agent-port.ts` 改为 `confirm: async request => allowSettlementConfirm(request.kind, options)`。
- **回归测试**：同文件覆盖 `allowSettlementConfirm` 4 组组合（undefined/{} 全拒绝；只 `allowLight` 仅放行 `light-settlement`；只 `allowRerun` 仅放行 `already-settled`；两者皆 true 全放行）与「已 settled 正文 + confirm 拒绝 → `user-declined`」。

### 29（P1）CRLF/BOM 正文的轻结算变成「成功的空操作」——实体出场状态一个都不更新却报完成

- **位置**：`engine/settlement/report-parser.ts:173` `parseFrontmatterFromText`（旧实现 `/^---\n([\s\S]*?)\n---/`）；唯一调用方 `engine/settlement-engine.ts:372#settleLightUnlocked` 读取正文「涉及人物/涉及地点/涉及势力/涉及物品功法」。
- **复现**：章节正文由外部编辑器（Notepad/VS Code 另存为 CRLF，或带 UTF-8 BOM）保存，或经 Windows 同步工具落盘 → 无分析报告时点章节结算 / Agent `settle_chapter` 传 `allowLight: true` → 轻结算解析正文 frontmatter 时四个列表全空 → 引擎不更新任何实体的出场章（`updatedCharacters/updatedLocations/...` 全为 0），但 `hasPreBodyFailure` 为假，仍把正文 frontmatter 标 `status: settled`，返回结果无 `lightPartial` → 弹窗/Agent 报「轻结算完成」。
- **完整使用路径**：章节结算弹窗 / Agent `settle_chapter` → `engine/settlement-service.ts#settleLight` → `SettlementEngine#settleLight` → `report-parser#parseFrontmatterFromText`（返回 `{}`，不抛错）→ 实体状态更新循环空转 → 正文标 settled → 成功文案。第二十一轮刚补的 `lightPartial` 失败可见性也救不了——解析器根本没检测到失败。
- **影响**：用户完全看不出问题：本章显示已结算，「涉及人物」等索引没进实体卡，信息债看板/出场状态/下一章上下文基于旧数据；Windows 用户用外部编辑器改过的章节越多，受影响面越大。
- **修复**：`shared/frontmatter.ts` 新增 `extractFrontmatterBlock(content)`（兼容 BOM、CRLF、闭合行尾随空格，返回 `{ inner, body }`）并把 `parseFrontmatter` 改为复用同一常量；`parseFrontmatterFromText` 改走它、按 `\r?\n` 切行。
- **回归测试**：新增 `tests/unit/engine/settlement-light-crlf-frontmatter.test.ts` 2 条（CRLF 正文：实体卡出场章与正文 settled 正常写入、无 lightPartial；BOM+CRLF 正文：涉及人物仍解析）；`tests/unit/engine/settlement/report-parser.test.ts` +3（CRLF、BOM+CRLF、闭合行尾随空格）；旧实现上述用例 4 failed。

### 30（P1）仓储层把 CRLF 章节读成空元数据——协同写作/上下文管理/实体状态拿到 0 卷 0 章

- **位置**：`engine/repository/domain/serializers/frontmatter-serializer.ts#parse`（旧实现 `/^---\n([\s\S]*?)\n---/` + `parseYaml` 按 `\n` 切行）；消费方 `engine/repository/domain/serializers/entity-factory.ts:388#chapterFromMarkdown`（`characterFromMarkdown` 经 `shared/entity-models.ts#buildBaseEntity` 的 body strip 也是 LF-only）。
- **复现**：章节序列化文本为 CRLF（外部编辑器保存、跨平台同步、旧数据迁移）→ `chapterFromMarkdown` 得到 `volume: 0`、`chapter: 0`、`title: ''`、`status: undefined`、`characters/locations/factions/items/tags` 全空、`body` 里混入 `---` 与 YAML 行 → 仓储层读者认为这章「没有标题、没有涉及人物、正文含元数据」。
- **完整使用路径（均为活路径）**：`engine/co-writer-engine.ts:451-452`（`characterRepo` / `chapterRepo`）、`engine/context-manager.ts:314/329/344/359/374`、`engine/entity-state-manager.ts:131/142`、`engine/consistency/consistency-audit-wiring.ts:166`、`ui/services/co-write-facade.ts:555-620` 的 getters。用户表现为协同写作上下文里该章「无涉及人物/无卷章归属」、一致性审计把章节当空、实体状态更新取不到本章元数据。
- **影响**：Windows 下常见编码差异直接让整个仓储读取层对受影响章节失真，且无报错（解析成功但字段为空）；与缺陷 29 同一根因的第二个实现，属典型「同类能力多套实现」残留。
- **修复**：`frontmatter-serializer.parse()` 改用 `extractFrontmatterBlock`（无块时 `Frontmatter.empty()` + body 原文；有块时 `parseYaml(block.inner)` + `body = block.body`），`parseYaml` 按 `\r?\n` 切行；顺带删除 `entity-factory.ts#projectFromMarkdown` 里一条结果被丢弃、只认 LF 的 `content.replace(...)` 死表达式（项目解析本就走 shared 真源）。
- **回归测试**：`tests/unit/engine/repository/domain/serializers/frontmatter-serializer.test.ts` +2（CRLF：name/age/tags/body；BOM+CRLF）；`tests/unit/engine/repository/domain/serializers/entity-factory.test.ts` +1（CRLF 章节：卷2/章7/标题/status written/四类实体与 tags 全部还原，body 不含 '卷: 2'）；旧实现 3 failed。

### 31（P2）CRLF/BOM 实体卡经仓储读入后 body 残留整段 frontmatter——状态同步写回后文件出现第二段 frontmatter

- **位置**：`shared/entity-models.ts:251#buildBaseEntity`（旧实现 `rawContent.replace(/^---\n[\s\S]*?\n---\n?/, '').trim()`，只认 LF、不认 BOM）；`characterFromMarkdown` / `factionFromMarkdown` / `locationFromMarkdown` / `itemFromMarkdown` 四类实体入口共用它。
- **复现**：人物/势力/地点/物品卡由外部编辑器（Notepad/VS Code 另存为 CRLF，或带 UTF-8 BOM）保存 → `EntityFactory.characterFromMarkdown`（`engine/repository/domain/serializers/entity-factory.ts:49-52`）→ shared `characterFromMarkdown` → `buildBaseEntity` 的 `body` 保留 `---\r\n姓名: …\r\n---\r\n` 整段 YAML；仓储读入的 model.body 已含 frontmatter。
- **完整使用路径**：`engine/repository/character-repository.ts#deserialize`（:39-41）/ `#serialize`（:43-45）→ `EntityFactory.characterToMarkdown`（:60-66，`return `${fmStr}\n${body}`;`）→ `BaseMarkdownRepository#save`（`engine/repository/base-markdown-repository.ts:188-207`）写盘；消费方 `engine/co-writer-engine.ts:619-627`（A1 再拼 `---\n${fmYaml}---\n${char.body}`，重复 YAML 进角色核心提取）、`engine/consistency/consistency-audit-wiring.ts:166`、`engine/context-manager.ts:310-314`、`ui/services/co-write-facade.ts:555-557`。缺陷 32 修好前写回恒失败只是「只读污染」，修好后每次实体状态同步都会把第二段 frontmatter 落盘。
- **影响**：CRLF/BOM 实体卡的正文在提示词/审查上下文里变成 YAML 元数据，角色核心与一致性审查读不到人设；状态同步落盘后文件出现两段 `---`，后续手工编辑与解析进一步失真。
- **修复**：`buildBaseEntity` 改用 AR22 新增的 `shared/frontmatter.ts#extractFrontmatterBlock(rawContent)?.body ?? rawContent`（兼容 BOM/CRLF/闭合行尾随空格），剥与不剥都 trim；四类实体卡同路径自动修好。
- **回归测试**：新增 `tests/unit/engine/repository/entity-crlf-body.test.ts`——CRLF 人物卡 body、BOM+LF 人物卡 body、势力/地点/物品 CRLF 卡 body 均不含字段名与 `---`，LF 人物卡 body 与旧行为逐字一致（与缺陷 32 的写回用例同文件共 5 条，旧实现 4 failed / 1 passed）。

### 32（P1）实体状态同步的仓储写回恒抛错被静默回退——缓存不失效、性能统计失真

- **位置**：`engine/entity-state-manager.ts#updateCharacterWithStateChange`（旧实现 `const charData = char.toJSON()`，改完普通对象后 `CharacterClass.from(charData as unknown as CharacterProps)`）；序列化端 `engine/repository/domain/serializers/entity-factory.ts:107-115#characterToDomainModel`（`character.frontmatter.toObject()`、`character.entityStatus?.toLegacyType()`）。
- **复现**：任意一次「同步实体状态」（`ui/full-writer/entity-state-controller.ts:80/88`、`main.ts:3480/3490` 命令）→ `applySingleChange` 的 `repo.findAll()` 命中角色 → `updateCharacterWithStateChange` 用 `Character.toJSON()` 重建对象：`BaseEntity.toJSON()`（`engine/repository/domain/aggregates/base-entity.ts:210-225`）把 `frontmatter` 降级成普通对象（`Frontmatter.toJSON()` 只是浅拷贝）、`entityStatus` 降级成字符串（`EntityStatus.toJSON()` 返回 `'active'`）；`Character.from`（`engine/repository/domain/aggregates/character-aggregate.ts:120-122`）只 `new Character(props)`、构造器（:51-53）仅 `{...props}` 不还原值对象 → `repo.save` 序列化时抛 `TypeError: character.frontmatter.toObject is not a function`。
- **完整使用路径**：`applySingleChange`（:325-398）catch 后 `log.warn('[EntityStateManager] Repository 更新失败，回退到文件操作:', e)` + `writeMisses++`，再走 fallback 直写文件（:356-397）。fallback 能改文件，但绕过 `repo.save` 的 L1/L2 缓存更新（`engine/repository/base-markdown-repository.ts:188-207`），且 `writeHits++` 在抛错前已执行（:340，命中缓存/读路径同段统计）→ 后续 `engine/co-writer-engine.ts:619-627`、`engine/consistency/consistency-audit-wiring.ts:166`、`engine/context-manager.ts:310-314` 在 LRU TTL 内可能读到旧 `currentStatus`；每次同步还刷一条 warning。
- **影响**：仓储写回路径实际是死路径（每次同步都静默回退）；`writeHits/writeMisses` 统计不可信，掩盖了「仓储层从未成功保存」这件事；缓存与磁盘短暂不一致。缺陷 31 修好前它反而不让污染落盘，所以两条必须同修。
- **修复**：保留值对象重建——`CharacterClass.from({ ...charData, entityStatus: char.entityStatus, frontmatter: char.frontmatter.merge({ '当前状态': …, entity_last_changed_at: now, entity_last_changed_chapter: …, entity_last_changed_reason: …, entity_status: get('entity_status') || 'active', entity_created_at: get('entity_created_at') || now }) } as unknown as CharacterProps)`；`Frontmatter` 不可变 `merge` 返回新值对象（`toJSON()` 的普通对象只是浅拷贝，不能直接改）；`currentStatus/lastChangedAt/lastChangedReason` 仍写进 charData。
- **回归测试**：`entity-crlf-body.test.ts` describe2——CRLF 人物卡（含自定义键 `自定义字段`）+ 最小 app mock，`applyStateChanges` 后断言 `perf.writeHits===1`、`writeMisses===0`、文件 `---` 分隔线恰好 2 条、`当前状态` 只出现 1 次、新状态/变更原因/自定义字段/正文全部保留；旧实现 save 抛错→fallback 在空 app 上返回、文件未更新（4 failed / 1 passed → 修复后 5 passed）。


### 33（P2）笔记级迁移的逐文件写失败被吞成成功——「迁移完成 / 无需迁移 / 已补齐」可能都是空操作

- **位置**：`engine/note-properties-service.ts#applyTagMigration` / `#applyPropertyCompletion`（每个文件 `catch` 只 `log.warn`）；`engine/entity-link-migrator.ts#applyEntityLinkMigration`（返回值只有写入文件数，失败不计数）；`engine/note-migration-service.ts#applyNoteMigration`（实体链接分支 `applied: plan.changes.length` 恒等于计划改动数，标签/属性分支恒 `ok: true`）。
- **复现**：项目里任一笔记文件被占用/只读、frontmatter YAML 损坏，或在扫描后被移走 → 命令面板「笔记迁移」（标签/属性/实体链接）或项目侧栏「补齐缺失属性」 → 逐文件 `fileManager.processFrontMatter` 抛错被 catch 吞掉 → UI 提示「迁移完成：写入 0 个文件」「已补齐缺失属性」；Agent 工具 `apply_note_migration` 在全部写失败时返回「无需迁移（扫描结果为空），未改动任何文件。」
- **完整使用路径**：`ui/command-ui-executor.ts:141-233` 三个迁移命令 → `engine/note-migration-service.ts#applyNoteMigration` → 各 apply 服务（逐文件写 frontmatter）→ 失败被吞 → service 返回 `ok: true` → 成功 Notice；`ui/project-side-panel-view.ts:309-325` 侧栏「补齐」按钮同样只看 `ok`；`engine/agent/harness/host-tools.ts:2030-2048` 的 `apply_note_migration` → `ui/services/agent-port.ts` → service → Agent 拿到「无需迁移」，模型据此告诉用户「没有需要迁移的内容」。
- **影响**：写失败时用户与 Agent 都以为迁移已完成，不会重试；被跳过的标签/属性/实体链接静默停留在旧状态，且除开发者控制台外没有任何可发现信号。实体链接分支的 `applied` 还恒等于计划改动数，进一步虚报「已写入 N 处」。
- **修复**：`applyTagMigration` / `applyPropertyCompletion` 返回 `{ written, added|filled, failed }`，`applyEntityLinkMigration` 返回 `{ written, failed, applied }`（`applied` 只累加成功文件的改动）；`NoteMigrationApplyResult` 新增 `failed`，`applyNoteMigration` 用 `summarizeApply` 统一收口（全部失败 → `ok: false` + `failed` 计数，部分失败 → `ok: true` 但带 `failed`）。**提示文案不放在引擎层**：`ui/command-ui-executor.ts` 三处入口在 `!ok` 且 `failed > 0` 时用 i18n `noteMigration.allWriteFailed`，部分失败用 `partialWriteFailed`；侧栏补齐按钮用 `writeFailedCount` / `nothingWritten`；Agent 工具写失败时返回 `ok: false` 并区分「全部未写入」与「部分完成，其余改动已生效，可重跑处理剩余项」；`agent-types.ts` port 返回类型补 `failed`。所有新增用户可见文案均为中英双语。
- **回归测试**：新增 `tests/unit/engine/note-migration-partial-failure.test.ts` 4 条（标签部分失败 `written 1 / failed 1 / applied 1`、标签全失败 `ok: false` / `failed 2` / 无 error（文案由调用方组装）、属性部分失败 `applied 1`、实体链接部分失败 `applied` 只计成功文件）；`note-migration-agent.test.ts` +2 条（全失败不再谎报「无需迁移」、部分失败 `ok: false` 并说明其余已生效）；`note-properties-service.test.ts` 断言补 `failed` 字段；旧实现 9 failed / 21 passed，修复后 3 文件 30 passed。 第二十五轮（AR25）`resolve-project-chapters.test.ts` 7 条（含弹窗接线）通过（旧口径 3 条枚举用例失败、旧弹窗接线失败），`agent-port-status.test.ts`/`agent-port-write-chapter.test.ts` 关联 2 文件 16 条通过（定向 3 文件共 23 条）。

### 34（P2）短篇/剧本项目的文面体检恒「未发现问题」——UI 与 Agent 章节枚举口径分裂

- **位置**：`ui/manuscript-precheck-modal.ts:98`（旧实现 `const entries = sortChaptersByNumber(getChaptersForProject(this.app, this.project));`）；`ui/project-utils.ts:297#getChaptersForProject` 只扫 `项目/03-大纲与章节/{正文,步骤结果}`。
- **复现**：创建或打开短篇小说（单元在 `短篇创作/03-正文/第N节.md`）或短剧剧本（`剧本创作/03-剧本/第N集.md`）项目 → 打开导出弹窗点「查看问题」/ 命令面板打开文面体检 → `getChaptersForProject` 返回空数组 → `checkChapterSources` 收到 0 个来源 → 报告 `total = 0` → 弹窗恒显示「✅ 未发现问题」。重复词、中英标点、引号配对、省略号等规则全部空转。
- **完整使用路径**：`ui/export-manuscript-modal.ts:287-289` 的「查看问题」按钮 → `new ManuscriptPrecheckModal(app, project).open()`；命令面板同一弹窗。弹窗注释自己承诺「Agent 工具 precheck_manuscript 与本弹窗共用同一入口（防两份实现）」，但 Agent 端口 `ui/services/agent-port.ts` 的 `resolveStepTarget`（:137-148）、`resolveProjectChapters`（:365-378）、`getProjectStatus`（:606-620）已有三份相同的模式感知枚举，UI 弹窗是唯一过期实现。
- **影响**：短篇/剧本作者在导出前做文面检查时永远拿到「没有问题」，不知道正文里有重复词/标点混用/引号不配对；导出成品带这些缺陷，且「体检通过」给了虚假保证。长篇项目不受影响，因此问题只在短篇/剧本使用路径上出现。
- **修复**：`ui/project-utils.ts` 新增导出 `resolveProjectChapters(app, project)`——读 `.project` 创作模式，长篇走 `getChaptersForProject`，短篇/剧本走 `listModeUnits` 并映射为同一 `ChapterListEntry`（chapter=unitName、volume=''、title/status/file/hasBody/written/size）；`ui/manuscript-precheck-modal.ts#scan` 改调它；`ui/services/agent-port.ts` 删除本地 `resolveProjectChapters`，`resolveStepTarget`/`listChapters`/`readChapter`/`precheckManuscript`/`getProjectStatus` 全部改调共享函数（UI 与 Agent 同一枚举口径）。
- **回归测试**：新增 `tests/unit/ui/resolve-project-chapters.test.ts` 7 条（短篇节单元、剧本集单元、旧版短篇回退、长篇卷章排序、缺 `.project` 回退、空项目、文面体检弹窗接线——短篇单元含「他他他他」触发 repeat 规则后 `report.total > 0` 且摘要不含「未发现问题」）；旧口径下短篇/剧本/旧版短篇 3 条枚举用例失败、旧弹窗接线用例失败（report.total = 0）；`agent-port-status.test.ts` 改按共享枚举 mock 断言。

### 35（P2）Agent 台账/知识库迁移失败被吞——回滚或部分失败仍报「迁移完成」

- **位置**：`ui/services/agent-port.ts:917-927#migrateLedgerAndKnowledge`（旧实现只返回 `{ ok: true, ledgerSummary, knowledgeSummary }`）；`engine/agent/harness/host-tools.ts:2198-2213` 的 `migrate_ledger_and_knowledge` 工具只在 `!result.ok` 时报错。
- **复现**：项目文件被占用/只读、ID 分配失败或写事务抛错 → Agent 调 `migrate_ledger_and_knowledge`（`dryRun: false`）→ `services/ledger-migration-service.ts#migrate` / `services/knowledge-migration-service.ts#migrate` 已把逐项失败收进 `failures`（整批事务失败时 `cards` 为空、`failures` 为 `[{ path: '(事务)', reason }]`）→ 端口丢弃 `failures` 与 `cards`，只要没抛异常就 `ok: true` → 工具输出「迁移完成：台账…/知识库…」并把迁移前算的 `summary`（计划条目数）当结果返回。
- **完整使用路径**：Agent 工作台/对话 → `migrate_ledger_and_knowledge` 工具 → `createAgentPort(...).migrateLedgerAndKnowledge` → `plugin.migrateLedger` / `plugin.migrateKnowledge`（`main.ts:2034-2055`，原样返回 service 结果）→ 端口丢字段 → 工具成功文案。同一能力的命令面板入口 `core/command-registry.ts:814-823` 只做 dryRun 预览（failures 恒空），公开 API `plugin-api.ts:106-114/269-275` 保留 failures，问题只在「端口 + 工具」这条消费链。
- **影响**：迁移可能一张卡都没写（整批回滚）或只写了一部分，用户与模型却收到「迁移完成」+ 计划条目数，不会重试也不会核对；旧台账/设定仍停留在单表，后续条目卡相关功能读不到数据。与第二十四轮（缺陷 33，笔记迁移）同根：失败明细在 service 已有，消费链把它吞了。
- **修复**：`engine/agent/agent-types.ts` 的 `migrateLedgerAndKnowledge` 返回类型新增 `ledgerCards/knowledgeCards` 与 `failures: Array<{ part: 'ledger' | 'knowledge'; path; reason }>`；`ui/services/agent-port.ts` 聚合两侧 `failures`、按来源标 `part`、以 `failures.length === 0` 作为 `ok`，并回报实际写入卡片数；`engine/agent/harness/host-tools.ts` 在 `!result.ok` 之前先处理 `failures`——`ok: false` + 前 5 项明细 + 「迁移未全部完成；请按失败原因修复后重试（失败项不会自动重试）」，成功文案追加「实际写入卡片：台账 N 张 / 知识库 M 张」，dryRun 预览文案不变。
- **回归测试**：`tests/unit/engine/synopsis-maint-agent.test.ts` +2（失败明细不报迁移完成、成功时报实际写入卡片数）；`tests/unit/ui/agent-port-status.test.ts` +2（全成功时 ok=true/failures 空/卡片数正确、任一服务 failures 时 ok=false 且按来源标注）；旧实现 4 failed / 25 passed，修复后 2 文件 29 passed。

### 36（P1）单元 AI 生成被取消后，已流出的部分正文被当成完整结果写回

- **位置**：`engine/mode-unit-writer.ts#generateUnitText` 的流式分支只在收到下一个 chunk 时检查 `options.signal?.aborted`，而 `engine/ai-api-stream.ts#callAIAsyncIterator` 在取消时按契约正常结束返回 `{ content: '', error: 'aborted' }` 而非抛错；`ui/full-writer/unit-writer-controller.ts#runAI` 的 `flushStream` 定时器、成功回写、catch 与 finally 均无轮次/目标守卫。
- **复现**：短篇/剧本单元点「AI 生成」→ 流式输出了几段后点「取消」（或直接点另一个单元）→ 引擎 for-await 循环结束后 `if (accumulated.trim()) return finish(accumulated)` 把半截正文当完整结果返回；若还没收到任何 chunk，则回退一次性 `ai.callAI(...)`，取消错误 `{ content: '', error: 'aborted' }` 被转成 name 为 `Error` 的普通失败，控制器按「失败」恢复 `originalBody` 并 flushSave。控制器侧：`cancelActiveGeneration()` 已把 `running = false / abortController = null`，但旧生成续体仍持有旧的 `ctx` 与 `editorEl`，迟到的 flush 定时器/成功回写会覆盖新一轮生成或已切换的单元编辑器，并 `flushSave()` 落盘。
- **完整使用路径**：`ui/full-writer-view.ts:854-865` 的 `cancelActiveRun`（切页签/切章）与单元工具栏「取消」→ `UnitWriterController#cancelActiveGeneration` → 旧 `runAI` 续体；`switchUnit`（:956-980）先 abort 旧生成再 `this.ctx = null` 并 `render` 新单元，旧续体的迟到回写会写进新单元正文。UI 状态提示「已完成并保存」/「已取消」，与磁盘正文不一致。
- **影响**：用户取消生成后，半截 AI 文本被写进正文并标记保存（或恢复原文时又把部分文本落盘）；切章/重新生成时旧结果覆盖新内容——典型「取消不生效 + 写错目标」。短篇/剧本单元目标字数短，半截文本很容易看起来像正常成稿，作者未必发现。
- **修复**：引擎新增 `abortedError()`（`name = 'AbortError'`），流式循环结束后与一次性调用前各补 abort 判定，`response.error === 'aborted'` 且 signal 已 abort 时抛 `AbortError`；控制器新增 `runSeq` 轮次号与 `AbortController` 身份快照，`flushStream`、成功回写、catch、finally 全部按 `runSeq + ctx + signal` 守卫，旧续体不再恢复正文、落盘或清掉新一轮的 `running` 状态。
- **回归测试**：新增 `tests/unit/engine/mode-unit-writer-abort.test.ts` 4 条（流式半截后取消抛 AbortError、零产出取消不回退一次性调用、非取消流异常仍回退、one-shot 返回 aborted 抛 AbortError）与 `tests/unit/ui/unit-writer-controller-abort.test.ts` 2 条（取消后立刻重新生成时旧续体不恢复原文/不落盘、切单元后迟到结果不写新单元）；旧实现引擎 3 failed / 1 passed、控制器 2 failed，修复后 3 文件 31 passed。

### 37（P2）结算产物写入失败在步骤流与批量入口静默——用户看到「章节结算完成」，结算表/快照/总览却缺失

- **位置**：`engine/step-runner.ts:2471-2473`（结算成功后仅 `log.warn` 产物警告）；`ui/full-writer/batch-pipeline-runner.ts:473-524#settle`（同样只写日志，结果不携带警告）与 `:246-258`（`BatchChapterResult` 没有警告字段）；`ui/batch-novels-modal.ts:187-207#renderSummary`（汇总只展示 failed）。
- **复现**：一键成文/步骤流跑到第 10 步结算成功，但结算表路径被占用或磁盘只读，或章节快照/叙事总览写入抛错——`engine/settlement/settlement-coordinator.ts#writeSettlementArtifacts` 返回 `{ written, warnings: ['结算表写入失败：…'] }`，`settlementArtifactNotice` 已能把警告格式化成「⚠️ …」，但步骤流只把 warning 写进控制台；批量 N 章入口同样只打日志，该章在汇总里仍算成功。
- **完整使用路径**：`ui/full-writer/chapter-orchestrator.ts` 一键成文 / `ui/batch-novels-modal.ts` 批量 N 章 → `StepRunner.executeSettlement` 或 `BatchPipelineRunner#settle` → `writeSettlementArtifacts` → 警告只落在 `log.warn`。对照已正确处理的三个消费方：结算弹窗 `ui/chapter-settlement-modal.ts:219`（showWarningNotice）、Agent `settle_chapter` 工具 `engine/agent/harness/host-tools.ts:1544`（「注意：…」）、`engine/settlement-service.ts` 返回 `artifactWarning`。
- **影响**：结算主数据已写入、本章继续标记完成，但结算表/章节快照/叙事总览可能缺失——作者在步骤提示与批量汇总里看不到任何异常，后续依赖这些产物（续写上下文、跨卷快照、质量面板）拿不到本次结算；与 AR21/AR24/AR26 同根：失败明细已存在，消费链只写日志。
- **修复**：`engine/step-runner.ts` 写盘后调 `settlementArtifactNotice(artifactReport)`，非空时 `callbacks.showNotice(notice, NOTICE_WARNING)`（复用既有中文文案，不新增引擎层界面文案）；`ui/full-writer/batch-pipeline-runner.ts#settle` 改为返回警告数组，`BatchChapterResult` 新增可选 `warnings`，`runChapter` 把它带回；`ui/batch-novels-modal.ts#renderSummary` 逐章列出警告并改用警告提示，汇总文案走新增 i18n `fullwriter.bp.artifactWarningLine` / `artifactIncomplete`（中英双语）。
- **回归测试**：`tests/unit/engine/step-runner-settlement.test.ts` +1（结算表写入失败 → `showNotice` 含「结算表写入失败」与 `EACCES`，旧实现 0 次调用）；`tests/unit/ui/batch-pipeline-runner.test.ts` +2（叙事总览写入失败时 `settle` 返回含失败原因的 warnings；全部成功返回空数组；旧实现返回 undefined 使断言失败）；修复后 2 文件 29 passed。

### 38（P2）「选中段落润色」按首次出现替换——重复段落改错位置，润色结果里的 `$&` 还被展开

- **位置**：`ui/polish-editor.ts#PolishAIPolishModal.applyResult`（旧实现 :1000-1014）用 `this.fullText.replace(this.selectedText, this.resultText)` 把润色结果替换回全文；选区只取 `window.getSelection()?.toString()`（:356）**不携带选区在全文中的位置**。
- **复现**：工作台润色编辑器正文里同一句出现两次（如「他笑了。」在第 3 段与第 17 段各一次）→ 选中第二处 → ✨AI 润色 → 选「选中段落润色」→ 应用 → **第一处**被改成润色版，选中的第二处保持原样；界面仍提示「已应用」并 `triggerAutoSave()` 落盘。若润色结果含 `$&` / `$1`，`String.replace` 会把它们当替换模式展开（`$&` 变成选区原文），写入内容被篡改。
- **完整使用路径**：`ui/full-writer-view.ts` 结算步骤渲染 `PolishEditor.render` → 正文编辑区（contenteditable，实体名用 `buildEntityMarkedFragment` 标记成不可编辑 span）→ 用户选中段落后点 ✨AI 润色（`ui/polish-editor.ts:353-380`）→ `PolishAIPolishModal` → `runPolish()` → `renderResult()` 的「应用」按钮（:989-993 调 `applyResult()` + `noticeApplied`）→ 回调 `editorDiv.empty()` 后重建 fragment → `triggerAutoSave()` → `runAutoSave` 写回 `STEP_KEYS.BODY_GENERATION` 与正文文件。对照同仓正确实现：`ui/rewrite-suggestion-modal.ts:222` 用 `editor.replaceRange(suggestion.rewrittenText, this.from, this.to)` 按位置替换；`ui/expand-text-modal.ts:207-216` 先比对当前选区是否仍是原选中文本再应用。
- **影响**：润色落点错误会被当成正常编辑写进正文——用户真正想改的句子没变、别处的句子被替换（可能是关键句/伏笔回扣），且提示「已应用」不会让人察觉。重复句在对话、口头禅、伏笔呼应的正文里很常见，属静默正文污染。
- **修复**：`shared/text-patch.ts` 新增 `applyTextPatchAt(content, oldText, newText, offset)`（按字符偏移替换已知片段：偏移处文本不一致即拒绝，与 `applyTextPatch` 的「唯一匹配」语义互补，替换一律用 slice 不做模式展开）；`ui/polish-editor.ts` 新增 `getSelectionStartOffset(editorDiv)`（以 Range 从编辑区起点到选区起点统计 `toString().length`，与 `extractPlainTextFromEditor` 的纯文本坐标一致），✨AI 润色按钮计算偏移并作为 `PolishAIPolishModal` 构造参数传入；`applyResult()` 优先按偏移替换，偏移失效（选区被改/坐标对不上）才退回首次出现，且兜底替换改为函数式返回值（`$&` 按字面写入）。
- **回归测试**：新增 `tests/unit/ui/polish-editor-selection-replace.test.ts` 6 条（重复文本按偏移只改选中处、`$&` 字面写入、偏移缺失/不匹配退回首次出现、全文模式、`PolishEditor` 接线断言）与 `tests/unit/shared/text-patch.test.ts` +8 条（偏移替换/越界/不一致/删除/`$&` 字面/无变更/空原文）；旧实现 11 failed（弹窗 3 failed / 3 passed、text-patch 8 failed / 10 passed），修复后 2 文件 24 passed。

### 39（P1）场景展开的质量告警没有消费方——缺对话骨架/名场面/状态变化时不提示，正文照样生成

- **位置**：`engine/scene-expander.ts#validateSceneExpansion`（:366-459）返回 `{ valid, errors, warnings }`；`engine/step-specials.ts#runSceneExpandStep`（:234-237）只用 `errors`，`validation.warnings` 被丢弃；`engine/step-validator.ts#validateSceneExpandWrapper`（:533-544）在 `valid` 时直接返回 `{ valid: true, missing: [], score: 92, level: 'complete' }`，无效时 `makeResult(found, total, result.errors)`——`warnings` 从不进入 `missing`/`level`。全仓再无第三个消费方。
- **复现**：工作台对一章点「🎬 Scene展开」，让生成结果里某个场景缺 `dialogue_beats`（或整章无名场面、某场景 `entry_state === exit_state`）→ 校验只报 `errors`（为空）→ 步骤照常落盘、标记完成并提示「🎬 Scene展开完成」；执行日志与状态区都看不到建议。旧场景卡模板没有 `dialogue_beats` 字段，真实 AI 输出常缺该字段，属常规触发。
- **完整使用路径**：`ui/full-writer-view.ts` → `engine/step-runner.ts#executeCurrentStep` → `engine/step-specials.ts#runSceneExpandStep`（生成 → `validateSceneExpansion` → `saveStepResult` → `host.showSuccess`）→ 正文步骤用 `ui/full-writer/template-vars-builder.ts:1209` 的 `dialogueSkeleton` 拼对话骨架（CHANGELOG v4.25 实测：少于 4 条对话骨架时正文对话占比几乎必然下降，模型只执行清单不执行比例指令）。`ui/full-writer/step-render-controller.ts` 的 `stepMissing` 只在手动保存时提示，AI 运行路径不经过它。
- **影响**：用户看到「场景展开完成」，实际拿到的是缺对话骨架/缺名场面/场景没有状态变化的场景卡；后续正文按缺失的骨架生成，对话密度、名场面标记与转场逻辑一起降级，且用户不知道需要「重新生成或补填」再继续。与用户点名的失败模式「变量赋值了但没有消费方，测试只测纯函数所以全绿」同型。
- **修复**：`engine/step-specials.ts#runSceneExpandStep` 保存成功后读取 `validation.warnings`：非空时 `host.showNotice(t('fullwriter.sr.sceneExpandWarnings', { count, detail }), NOTICE_WARNING)`（只展示前 3 条并注明还有更多，完整列表写 `log.warn`），为空时保持原 `showSuccess`；**不改变完成语义**——warnings 不并入 `missing`/`level`（会把常见旧格式场景判 partial，移动正文完成阈值）。文案走 i18n：引擎层只保留 key（该文件被 `scripts/audit-cjk.mjs` 判为 cross-layer 灰区，新增中文字面量会推高 greyChars），`i18n/messages/zh-CN.ts` / `en-US.ts` 各新增 `fullwriter.sr.sceneExpandWarnings`（占位符一致）。
- **回归测试**：`tests/unit/engine/step-runner-specials.test.ts` +2 条（质量告警时 `showNotice` 收到「4 项建议」及前 3 条内容、`showSuccess` 未被调用、步骤仍完成并落盘；无告警时不额外打扰）；旧实现 1 failed / 10 passed，修复后关联 i18n 目录 22 文件 152 条通过。

### 40（P2）交接脚本把字段值当替换模式——`$&` 会复制整块快照并撑爆 check:automation

- **位置**：`scripts/handoff.mjs:183` 旧实现 `const updated = text.replace(parsed.raw, renderBlock(fields));`——`parsed.raw` 是正则匹配（安全），但第二个参数 `renderBlock(fields)` 是含 `--stage` / `--delivered` / `--doing` 等人工输入字段值的字符串，被 `String.replace` 当成替换模式串。
- **复现**：`node scripts/handoff.mjs --from dsh --delivered '润色结果里的 $& 不再被展开'` → PROJECT-RULES.md 的 HANDOFF 块中 `$&` 展开成整个旧快照块，START/END 标记各出现 2 次、字段行变 14 行 → `npm run check:automation` 报 `HANDOFF 快照超过 10 行（实际 14 行）`，下一轮 `npm run preflight` 因此 EXIT 1。真实事故：AR29 收尾的 `--delivered` 含 `$&`（描述缺陷 38 的修复），损坏在下一次 preflight 才暴露。
- **完整使用路径**：每轮收工 `node scripts/handoff.mjs --from <me> --stage … --delivered …` → 更新 vault 根 `PROJECT-RULES.md` 的 HANDOFF 快照 → 下一轮开工各方只读该快照、`npm run preflight` 里的 `check:automation` 校验行数/版本/信箱。交付摘要里出现代码片段（`$&`、`$1`、`` $` ``）是正常内容，脚本却把它当替换模式。
- **影响**：快照块被复制成两套互相矛盾的记录，下一个接手的 Agent 读到错误阶段/提交；损坏发生在收尾步骤、不经过任何代码测试，只能在下一轮 preflight 暴露（本轮实际发生，且 AR29 当轮 preflight 已通过，说明事故在提交之后）。
- **修复**：`scripts/handoff.mjs:183` 改为函数式替换 `const updated = text.replace(parsed.raw, () => renderBlock(fields));`（字段值恒按字面写入，注释写明原因）；同时用同样的函数式替换把已被撑坏的 `PROJECT-RULES.md` 快照块（首 START 到末 END）整体重写为正确的 10 行 AR29 快照。
- **回归测试**：新增 `tests/unit/scripts/handoff.test.ts` 2 条（起真实子进程 + mkdtemp 临时 PROJECT-RULES.md，afterEach 清理）：字段值含 `$&` / `$1` / `$` 时按字面写入、START/END 各 1 次、字段行 10 行；普通字段更新仍保留其余字段。旧实现 1 failed / 1 passed，修复后 2 passed；`node scripts/handoff.mjs --check` 与 `npm run check:automation` EXIT 0（HANDOFF 10 行）。

### 41（P1）实体管理改名把人物卡「姓名」键写成「名称」——人物变「未知角色」，BOM 文件还写出第二段 frontmatter

- **位置**：`ui/existing-entity-manager.ts#_updateYamlName`（旧实现 :520-536，由 `_applyChanges` :473-502 的改名循环调用）；真源 `shared/entity-persistence.ts:79-84` 的 `KIND_META`（人物 `nameKey: '姓名'`，势力/地点/物品 `nameKey: '名称'`）。
- **复现**：打开人物生成弹窗 →「管理已有实体」→ 重命名某角色（如 林渊 → 林渊·改）→ 保存。旧实现用 `/^(?:名称|姓名)\s*[:：]/m` 匹配 `姓名: 林渊` 后整行替换成 `名称: 林渊·改`；`shared/entity-models.ts:285` 的 `fm.name || fm['姓名'] || '未知角色'` 两个键都取不到 → 该角色名变「未知角色」。用 BOM 开头的人物卡（记事本另存）改名，正则 `^(---\s*\n)` 失配 → 走「无 frontmatter」分支，在原文前再插一段 `---\n名称: …\n---`，文件出现两段 frontmatter。名里带 `$&` / `$1` 时替换串被 JS 展开。
- **完整使用路径**：`ui/generate-character-modal.ts:116`（或 faction/location/item 各自弹窗 :99、`ui/unified-entity-manager-modal.ts:166/599`、`ui/unified-entity-generate-modal.ts:899`）→ `ExistingEntityManagerModal#_applyChanges` 改名 → `_updateYamlName` / `_updateH1` → `app.fileManager.renameFile`。写入后的卡被以下消费方读取：`engine/repository/character-repository.ts:39-45`（EntityFactory 反序列化）→ `engine/context-manager.ts:1022-1038` 人物状态表、`engine/co-writer-engine.ts:619-628` A1 灵魂层（`extractCharacterCoreFromContent(char.name, …)` 直接展示「未知角色」）、`engine/consistency/consistency-audit-wiring.ts:166`、`ui/services/co-write-facade.ts:555-557`；`shared/entity-audit.ts:31-57` 的完整性审计经 `validateEntityContent` 要求人物卡有 `姓名`，改名后该卡进入待补全列表。
- **影响**：用户在「管理已有实体」里改名，人物卡的名字键被改成另一个键名，角色在写作上下文/协同写作/一致性审核里变成「未知角色」或旧名；再经仓储写回时 `name` 旧值优先，改名在数据层不生效。BOM 文件同时产出两段 frontmatter（YAML 无效/解析取第一段），名含 `$&` 时 YAML 值被替换成匹配片段。属静默数据损坏。
- **修复**：`shared/frontmatter.ts` 导出 `FRONTMATTER_BLOCK_PATTERN`（BOM/CRLF/闭合行尾容忍）；`shared/entity-persistence.ts` 新增 `entityNameKeyForDir(dir)`（四目录映射到 `KIND_META` 的 `nameKey`，未知目录回 `名称`，与旧行为一致）与纯函数 `updateEntityNameField(content, newName, nameKey)`：按 frontmatter 块切分 head/inner/tail，逐行匹配顶格键，第一个 `姓名`/`名称` 行替换为目标键，人物还同时更新 `name` 行；缺目标键时追加；无 frontmatter（含 BOM 判定）时前置新块；行尾按原样 CRLF 保持；所有替换用 map/字符串拼接，不做模式展开。`ui/existing-entity-manager.ts#_updateYamlName` 改为委托它；`_updateH1` 的 H1 替换改函数式。
- **回归测试**：新增 `tests/unit/shared/entity-name-field.test.ts` 9 条与 `tests/unit/ui/existing-entity-manager-rename.test.ts` 6 条（旧实现 14 failed / 1 passed，修复后 2 文件 15 passed），覆盖上述复现与双键/CRLF/BOM/`$&`/四目录映射。

### 42（P2）改名冲突时先写内容再跳过——文件内容已改名、文件名保持旧名

- **位置**：`ui/existing-entity-manager.ts#_applyChanges` 改名循环（旧实现 :473-502），冲突检查在 `vault.modify` 之后。
- **复现**：把角色「林渊」改名为已存在的「林冲」（目标 `项目/人物/林冲.md` 已存在）→ 旧实现先 `read` 原文件、`modify` 写回新 `姓名`/H1，再检查目标存在 → 记 failed 并 continue（不 rename）。结果原文件内容已变成「林冲」，文件名仍是 `林渊.md`；列表显示旧文件但正文自报新名。
- **完整使用路径**：同缺陷 41 的「管理已有实体 → 重命名 → 保存」；冲突提示只显示「失败 N 个」，用户通常会重试/跳过，不会注意到原文件已被改写。
- **影响**：失败操作产生部分写入（内容与文件名不一致），后续按文件名读取的列表/审计与按内容读取的上下文互相矛盾；重复改名时 `姓名` 可能被二次替换。
- **修复**：把目标存在性检查移到 `vault.read` / `modify` 之前，冲突直接 `failed++ continue`（不写内容、不 rename）；rename 保持在内容写入之后。
- **回归测试**：`tests/unit/ui/existing-entity-manager-rename.test.ts` 中的冲突用例（mock app 断言 `modify` 与 `renameFile` 均未被调用、failed=1、renamed=0）。

### 43（P1）上下文注入器把项目根取成模式库名——嵌套项目的实体/伏笔全部检索不到，只写进一个空注入块

- **位置**：`ui/context-injector-modal.ts#injectContext`（旧实现 :61-62）`const pathParts = filePath.split('/'); const projectRoot = pathParts[0];`；实体目录由 `shared/entity-reader.ts#entityDir` 按项目根推导，伏笔库旧实现 `:157` 用 `${projectRoot}/${SUBDIR_TIMELINE}`。
- **复现**：在 `长篇小说/测试书` 项目的某章正文上执行「上下文注入」→ projectRoot 取成 `长篇小说` → `entityDir('长篇小说','characters')` = `长篇小说/01-世界架构/人物`（不存在）→ `findFile` 对每个涉及人物/地点/势力/物品返回 null；伏笔目录同样不存在。正文只写入空的 `<!-- nw:auto-context:start -->` 块，Notice 仍显示「已注入上下文（1 人物, …, 0 伏笔）」。
- **完整使用路径**：`ui/command-registry.ts:140/586` 注册 `CONTEXT_INJECTOR`（仅长篇）→ `ui/command-ui-executor.ts:570-572` `new ContextInjectorModal(app, plugin).open()` → 弹窗用 `plugin.getActiveChapterTarget()` 取工作台选中章节/正文 → 按钮 `injectContext(target.bodyPath)`。模式库项目是本插件主流项目形态（`shared/project-catalog.ts#listProjectIds` 在 `长篇小说/短篇创作/剧本创作` 下枚举一层），嵌套项目是常规而非边界。
- **影响**：用户点「注入上下文」得到提示「已注入（N 人物…）」，实际正文没有任何人物状态/地点/势力/物品/伏笔，AI 写下一段时失去这些上下文；用户既不会重试也没有失败提示，属静默空转。
- **修复**：改用 `shared/paths.ts` 的 `projectIdFromPath`（真源 `shared/project-catalog.ts:103-111`，`长篇小说/书名` 与根级 `书名` 都返回正确项目 ID），保留 `|| pathParts[0]` 兜底；实体目录与 `pjForeshadowDB(projectRoot)` 随之正确。
- **回归测试**：`tests/unit/ui/context-injector-foreshadow.test.ts` 全部以嵌套项目路径铺设，旧实现因 projectRoot=`长篇小说` 4 failed / 0 passed，修复后 4 passed。

### 44（P2）待揭示伏笔按旧逐文件格式读取且跳过伏笔库.md、人物卡 frontmatter LF-only——表格数据与 CRLF/BOM 卡整段丢失

- **位置**：`ui/context-injector-modal.ts#injectContext`（旧实现 :90-102 的 `getField` / `getFileFrontmatter`，:157-171 的伏笔目录扫描）。
- **复现**：当前模板的伏笔数据是 `${project}/02-时间线与伏笔/伏笔库.md` 的 Markdown 表格（`shared/paths.ts:554 pjForeshadowDB`），且该文件被旧循环 `if (f.includes('模板') || f.includes('伏笔库')) continue;` 显式跳过——`unrevealed` 恒空；用记事本另存（CRLF）或带 BOM 的人物卡，`/^---\n([\s\S]*?)\n---/` 失配 → `fm=null` → 人物行整行被 `if (fm)` 跳过，人物表只剩表头。
- **完整使用路径**：同缺陷 43 的「上下文注入」入口；注入块由后续正文生成/协同写作读取。
- **影响**：注入块永远没有「待揭示伏笔」提示（伏笔回收节奏靠写手记忆）；外部编辑器保存过的人物卡不贡献任何当前状态/核心动机/金手指，用户看到「已注入 N 人物」但表格为空。与缺陷 29（轻结算正文 frontmatter）、缺陷 31（实体卡 body）同族：各自重写解析器而不走共享真源。
- **修复**：伏笔改走 `shared/foreshadow-table.ts#parseForeshadowRows`（`state === 'unrevealed'`、最多 3 条，占位/已回收行由真源丢弃）；人物卡改走 `shared/frontmatter.ts#parseFrontmatter`（容忍 BOM/CRLF，`fieldValue(fm, '当前状态')` 按名称取值，空值回退 `-`）；读失败仍 catch 降级，不阻断注入。
- **回归测试**：同文件 4 条覆盖（伏笔表格注入未揭示且不注入已回收、CRLF 人物卡取三字段、LF 卡回归、BOM+CRLF 伏笔库）；旧实现 4 failed / 0 passed，修复后 4 passed；关联 `data-consistency-r3b.test.ts` 锁内重读断言与 `entity-access-contract.test.ts` 共 14 条回归通过。

### 45（P1）BOM 开头（记事本另存）的世界观总览打开向导即被整段重写——名称被文件夹名覆盖、自定义 frontmatter 字段全丢

- **位置**：`ui/wizard-checker.ts#checkWorldviewComplete`（旧实现 :150-166 的 `/^---\s*\n([\s\S]*?)\n---/`）与 `#autoFillWorldviewNames`（旧实现 :234-331，同一正则判「有无 frontmatter」）。
- **复现**：把 `项目/01-世界架构/世界观总览.md` 用 Windows 记事本以「UTF-8 带 BOM」保存（文件以 `\uFEFF---` 开头），frontmatter 含 `世界名称: "盘古大陆"`、`项目名称: "书A"`、`题材: 玄幻`。打开完整写作工作台向导：`checkWorldviewComplete` 判 `fmNamesComplete=false`，`autoFillWorldviewNames` 判「无 frontmatter」→ 用 `basicFm` 覆盖（`tags`、`世界名称: ""`、`项目名称: "长篇小说/书A"`），再从正文提炼世界名（提炼不到就用文件夹名）→ 写回。结果「盘古大陆」变「书A」、项目名称变完整路径、`题材` 等自定义键全部消失。
- **完整使用路径**：`ui/full-writer/wizard-controller.ts` 的 openWizard / renderTabContent → `restoreWizardStepStatus` → `checkWorldviewComplete` + `autoFillWorldviewNames`；每次渲染都会执行，不是一次性迁移。旧正则的 `\s*` 能吸收 CRLF 里的 `\r`（故 CRLF 不触发），真实触发面是 BOM 开头——Windows 记事本/部分编辑器以「UTF-8 带 BOM」另存中文文本是常规操作。写入后的世界名称被项目名/文件夹名覆盖，后续世界观与大纲提示词都基于错误数据。
- **影响**：用户既有世界观设定在打开向导时被静默改写（无任何提示），自定义 frontmatter 字段整段丢失；此后所有依赖世界名称的生成步骤拿错值，且没有恢复入口。
- **修复**：`ui/wizard-checker.ts` import `extractFrontmatterBlock` / `parseFrontmatter`（AR22 真源，容忍 BOM/CRLF/闭合行尾随空格）；`checkWorldviewComplete` 改用 `parseFrontmatter(content)` 取字段；`autoFillWorldviewNames` 改用 `extractFrontmatterBlock` 取 `inner/body`（内部 CRLF 归一化后写回，避免混合行尾），只有真正没有 frontmatter 的旧文件才走 `basicFm`，并合并为一次 `vault.modify`（不再先写一次再读回）。「无 frontmatter 时项目名称写完整路径」的既有行为保持不变（`:974` 既有测试锁定）。
- **回归测试**：`tests/unit/ui/pure-helpers-coverage.test.ts` WizardChecker 套件新增 2 条：LF/CRLF/BOM/BOM+CRLF 四种文件均保留 `世界名称: "盘古大陆"` / `项目名称: "书A"` / `题材: 玄幻`；BOM+CRLF 且名称无效时只补名称、保留题材、项目名称写文件夹名而非完整路径。旧实现对应 2 条失败（整体红基线 4 failed / 0 passed）。

### 46（P2）CRLF 文笔风格 / BOM 开头实体卡被向导判未完成——已完成步骤被降级、重新生成入口可能覆盖手写内容

- **位置**：`ui/wizard-checker.ts#checkWritingStyleComplete`（旧实现 :421 的 `/^---\n([\s\S]*?)\n---/`）；`#checkEntitiesComplete`（旧实现 :490-493 同一形态 + body 剥离）。
- **复现**：①`文笔风格.md` 由外部编辑器以 CRLF 保存（`---\r\nsource: manual\r\n---\r\n…`）→ 旧正则 `^---\n` 失配 → `source` 读不到，本应凭「用户已手改」直接放行的文件改走模板结构检查 → false；②实体卡（如 `人物/测试卡.md`）以 BOM 开头 → `^---\s*\n` 匹配不到 BOM → 判「无 frontmatter」→ false。
- **完整使用路径**：每次打开/切换向导页签都执行 `restoreWizardStepStatus`，check 返回 false 时把已完成步骤降级（done→complete_with_warnings、executing→retry）。CRLF 由 `\s*` 吸收，故实体卡的真实断点是 BOM；文笔风格正则没有 `\s*`，CRLF 与 BOM 都断。
- **影响**：用户已完成（甚至手写）的步骤在向导里显示「需重试/有警告」，AI 重新生成按钮重新出现；用户点重新生成就会用模板/AI 覆盖手写文笔风格或实体卡。属静默降级，界面没有说明原因。
- **修复**：`checkWritingStyleComplete` 改用 `parseFrontmatter(wsContent)['source']`；`checkEntitiesComplete` 改用 `extractFrontmatterBlock(content)` 判存在性并取 `block.body`；其余结构检查与占位判定（`（待AI生成）` / `{{`）不变。
- **回归测试**：同文件新增 2 条：CRLF/BOM 四类实体卡均判完整；CRLF `source: manual` 文笔风格判完整。旧实现对应 2 条失败（整体红基线 4 failed / 0 passed），修复后该文件 123 passed。

### 47（P2）元文件备份：子目录读不出来被当成空目录，整棵子树缺失仍报「备份完成」

- **位置**：`engine/meta-backup-service.ts#scanDir`（旧实现 :61-76）与 `#backupMetaFiles`（旧实现 :156-163）；消费方 `ui/backup-yuan-modal.ts#backup()`（旧实现 :46-78）、`engine/agent/harness/host-tools.ts#backup_meta_files`（旧实现 :1947-1978）。
- **复现**：用 fake adapter 让 `元文件/项目A/元文件` 的 `list()` 抛 `EPERM`、其余目录正常 → 旧 `backupMetaFiles()` 返回 `ok: true`、`copied: 1`，返回体没有扫描失败字段；让顶层 `元文件` 抛错时返回 `{ ok: false, error: 'meta-empty' }`，被消费方当作「元文件为空」而不是读取失败。
- **完整使用路径**：设置 → 数据与备份 →「备份元文件」弹窗点备份（Agent 工具 `backup_meta_files` 同一入口）→ `scanDir` 递归列目录时某层读失败只写 `log.warn('[MetaBackupService] scan failed:', dir, error)` → 该子树文件不进备份 → 返回 `ok:true` → 弹窗提示 `✅ 备份完成：元文件_备份_2026…（N 个文件）` 并关闭；Agent 工具同样返回「备份完成」。
- **影响**：备份被用户当作维护/迁移前的完整快照，实际缺整棵子树且界面无任何提示；顶层读失败还会把「权限/同步冲突」误报成「元文件为空」，用户不会重试也不会去检查目录权限，按缺失的备份做覆盖/迁移有数据丢失风险。与 AR24/AR26/AR30 同族：明细在一侧已经存在，但没有传到消费方。
- **修复**：`scanDir` 的 `ScanResult` 增加 `failures: string[]`（catch 时记录目录路径，把「读取失败」与「目录为空」分开）；`backupMetaFiles` 汇总 `scanFailures`（前 20 条），`ok` 改为「复制失败与扫描失败均为空」，顶层扫描失败返回 `error: 'scan-failed'` 而不再冒充 `meta-empty`；`ui/backup-yuan-modal.ts` 在 `scanFailures` 非空时用 i18n 键 `backupYuan.scanIncomplete` 提示「备份不完整：N 个目录读取失败（前 3 条），已复制 X 个文件，请检查目录权限或同步状态后重试」且不关闭弹窗；Agent 工具 `backup_meta_files` 在 `scanFailures` 非空时返回 `ok:false`，列出前 5 个失败目录并明确「不要把本次备份当作完整备份」；`engine/agent/agent-types.ts` 端口返回类型补 `scanFailures`。
- **回归测试**：新增 `tests/unit/engine/meta-backup-service-scan-failure.test.ts` 4 条（子目录 EPERM → `ok:false` + `scanFailures` 含该目录 + 其余文件仍复制；顶层读失败 → `error:'scan-failed'` 且不等于 `meta-empty`；深层目录失败递归记录；全成功基线 `ok:true`、无 `scanFailures`）与 `tests/unit/engine/meta-backup-prune-agent.test.ts` +1 条（Agent 工具列出失败目录、不出现「备份完成」）；旧实现 4 failed / 12 passed，修复后 2 文件 16 passed。

### 48（P2）实体状态自动同步：检测六类变化，只写人物，界面按检测条数报「已更新 N 位角色」

- **位置**：`engine/entity-state-manager.ts#applyStateChanges`（旧实现 :240-249）与 `#applySingleChange`（旧实现 :325-398）；消费方 `ui/full-writer/entity-state-controller.ts#detectAndUpdateEntityStates`（旧实现 :106 的 ``new Notice(`✅ 已自动更新 ${changes.length} 位角色的状态`)``）与 `main.ts` 正文手动编辑重检（旧实现 :3489-3492 只写 `log.info`）。
- **复现**：fake aiEngine 让 `detectStateChanges` 返回 7 条变化（character 林渊、character 未知角色、location 青云峰、prop 断魂剑、relationship 林渊↔苏雪、foreshadow 玉佩之谜、plotNode 秘境之约），人物库只有「林渊」一张卡 → 旧实现 `applyStateChanges` 返回 void：林渊卡被更新、其余 6 条全部静默丢弃；界面提示仍是「已自动更新 7 位角色的状态」。同一人物名下返回 `entityType: 'location'` 时旧实现同样改写人物卡「当前状态」（不按类型分支）。
- **完整使用路径**：全章正文生成完成 / 修订（`bodyGeneration`、`fix`、`finalFix`）→ `ui/full-writer-view.ts#onStepComplete` 调 `EntityStateController.detectAndUpdateEntityStates` → `buildDetectPrompt` 明确要求六类（人物状态/新地点/新道具/关系/新伏笔/已完成节点）→ `detectStateChanges` 返回全部 → `applyStateChanges` 只按人物落盘 → Notice 用 `changes.length` 报「N 位角色」→ 刷新上下文栏。另一入口是正文手动编辑后的 `main.ts` 重检，同样只写人物，日志也用 `changes.length` 报「N 项变更」。
- **影响**：用户看到「已自动更新 N 位角色的状态」，实际可能一张人物卡都没写（新角色未建卡，或变化全是地点/道具/关系类）；新地点/新道具/新伏笔/关系/剧情节点变化全部丢失且无提示；同名地点还会被误当人物卡改写「当前状态」。与协同写作口径不一致：`engine/co-writer-engine.ts#confirmStateChanges` 把六类全部转为待确认事实（关系另入关系变更队列），只有 full-writer/手动编辑这条自动同步链只落人物。属「界面报成功、实际未处理」同族（AR24/AR26/AR30/AR34）。
- **修复**：`engine/entity-state-manager.ts` 新增导出 `EntityStateChangeOutcome { applied, unmatchedCharacters, unsupported }`；`applyStateChanges` 按 `entityType`（缺省 character）分支，非人物进 `unsupported` 并跳过，人物写入结果进 `applied`/`unmatchedCharacters`；`applySingleChange` 改为 `Promise<boolean>`（repo 写成功/文件写成功 true，未找到人物卡 false）。新增 `ui/full-writer/entity-state-notice.ts#buildEntityStateNotice` 按实际写入/跳过数组装提示（`fullwriter.entityState.*` 三个双语键）；控制器替换旧 Notice，`main.ts` 日志改为「写入 X 项，跳过 Y 项」。
- **回归测试**：新增 `tests/unit/engine/entity-state-manager-outcome.test.ts` 3 条（六类变化只写人物并回报 5 条跳过、同名地点类型不改人物卡、缺省 `entityType` 视为 character）与 `tests/unit/ui/entity-state-notice.test.ts` 2 条（有写入时报实际角色数+跳过数、零写入时警告不报「已自动更新」）；旧实现 2 个测试文件失败 / 3 条用例失败，修复后 2 文件 5 passed，关联 `entity-crlf-body.test.ts` / `co-writer-confirm-queue.test.ts` 10 条回归通过。
### 49（P2）短篇/剧本派生大纲重建：单元读取失败被静默当空文件，失败明细被丢弃仍报「重建完成」

- **位置**：`services/unit-derived-service.ts#generate`（单元读取 `readText`）、`ui/services/agent-port.ts#rebuildUnitOutline`、`core/command-registry.ts#runRebuildUnitOutlineCommand`、`engine/agent/harness/host-tools.ts` 工具 `rebuild_unit_outline`
- **复现**：短篇项目 `短篇创作/03-正文/第01节.md`、`第02节.md` 两节；让 `vault.read` 对 `第02节.md` 抛 `EBUSY`（文件被占用/同步冲突），执行「🧾 重建单元派生大纲（短篇/剧本）」或 Agent 调 `rebuild_unit_outline`（dryRun=false）。旧实现 `readText` catch 后返回空串，`parseShortUnitBody('')` 仍产出空卡并渲染 `## 第2节` 空小节；`failures` 为空，命令提示「派生大纲已重建：单元 2 个…」，Agent 工具提示「重建完成：单元 2 个…」。
- **完整使用路径**：命令面板 → 重建单元派生大纲 → 先 `dryRun=true` 预览再 `dryRun=false` 实际执行 → `UnitDerivedService` 扫描 `第NN节.md`/`第NN集.md` → 读文件 → 解析卡片 → 渲染 `分节大纲.md`/`分集大纲.md` 写盘；或 Agent 工具 `rebuild_unit_outline` 走同一服务。派生文件写入失败（只读/占用/建目录失败）同样只进 `failures`，无人展示。
- **影响**：派生大纲是短篇/剧本后续写作的规划视图；某节读不出来（同步未完成、文件占用）时派生大纲缺该节真实内容却报「重建完成」，用户不会排查；派生文件写失败时旧派生大纲原样保留，用户/Agent 以为已刷新，后续按旧规划生成可能缺节或串节。
- **修复**：`services/unit-derived-service.ts` 新增 `readUnitText` 供单元读取（非 TFile 或读异常直接抛，循环 catch 计入 `failures`；备份旧派生文件的容错 `readText` 保留）；`ui/services/agent-port.ts` 返回 `ok: failures.length === 0` 并透传 `failures`，`engine/agent/agent-types.ts` 端口返回类型补 `failures`；`engine/agent/harness/host-tools.ts` 在 failures 非空时列出前 5 项并明确「未完整生成/未全部写入，请修复后重试」；`core/command-registry.ts` 用 `commands.RebuildUnitOutlineIncomplete` 警告 Notice（12000ms，前 3 项 + 其余计数）替代「已重建」，成功路径文案不变。
- **回归测试**：`tests/unit/services/unit-derived-service.test.ts` +1 条（第02节 EBUSY → failures 含路径与原因、派生文件含第1节不含第2节）；`tests/unit/ui/agent-port-status.test.ts` +2 条（failures 原样透传且 ok=false；无失败 ok=true + failures 空）；`tests/unit/engine/synopsis-maint-agent.test.ts` +2 条（工具列失败项且不报完成；无失败仍报完成+摘要）；新增 `tests/unit/core/rebuild-unit-outline-command.test.ts` 3 条（失败 Notice 含失败项、成功 Notice 仍报已重建、非短篇/剧本项目提示仅适用）。旧实现 5 failed / 36 passed，修复后 4 文件 41 passed。

### 50（P2）项目速览对短篇/剧本恒显示 0/0——进度枚举固定走长篇章节扫描

- **位置**：`ui/project-side-panel-view.ts#renderProjectOverview`、`ui/project-utils.ts#scanProjectChapters` / `#resolveProjectChapters`
- **复现**：短篇项目 `短篇小说/测试短篇/短篇创作/03-正文/第01节.md`、`第02节.md` 均已写（体量 > 1500 字节或 `status: written`），在项目内任意笔记打开右侧栏 →「项目概览 → 进度」恒显示 `0/0 章（0%）`；剧本项目同理（集）。项目选择页同一项目显示 `2/2 节`，两处数字打架。
- **完整使用路径**：右侧栏「项目速览」在 `file-open` 与当前笔记 `metadataCache changed`（自动保存）时防抖重渲染 → `renderProjectOverview` 取 `vault.getFiles()` 快照 → 旧实现 `scanProjectChapters(app, [project], files)` 只认 `${project}/03-大纲与章节/` 下的正文/步骤结果 → 短篇/剧本单元目录不匹配，entries 为空 → `total = meta.totalChapters`（分卷大纲解析，短篇/剧本为 0）→ 显示 0/0。
- **影响**：项目速览是用户写作时最常看到的进度条；短篇/剧本已写完多节/多集仍显示 0%，用户无法从侧栏判断进度，也会与工作台选择页的数字互相矛盾，进而怀疑数据是否丢失。
- **修复**：`ui/project-utils.ts#resolveProjectChapters` 增加可选 `files?: TFile[]` 并传给 `listModeUnits`（与文面体检/Agent 共用模式感知入口、复用同一份文件快照）；`renderProjectOverview` 改为并行 `resolveProjectChapters` + `getProjectMeta`，进度单位改用 `meta.unitLabel`；i18n `projectSidePanel.progressValue` 增加 `{unit}` 占位（zh/en 同步，键总数不变）。
- **回归测试**：新增 `tests/unit/ui/project-side-panel-overview.test.ts` 3 条（短篇 `2/2 节`/`100%`、剧本 `1/2 集`/`50%`、长篇 `1/1 章` 不变），`tests/unit/ui/resolve-project-chapters.test.ts` +1 条（传入 files 快照后 `vault.getFiles` 不再被调用）；旧实现 3 failed / 8 passed（侧栏实际输出「进度 0/0 章（0%）」），修复后 2 文件 11 passed。

### 51（P1）全书规划 5 类质量注释只识别 2 类——蓝图降级/跨卷关键问题/章号缺口被报成「全书规划已生成」

- **位置**：`ui/plan-book-modal.ts` 的生成结果提示分支（旧 :367-374）、`engine/ai-outline-generator.ts#generateOutline` 的注释追加段（:468-497）
- **复现**：长篇项目触发「AI 全书规划」，让全局蓝图在 3 轮内无法补全（或让某卷未达标、跨卷验证有 criticalIssues、全书章号仍缺章）→ 生成器把这些情况以 HTML 注释追加到最终大纲末尾；弹窗旧实现只匹配「验证警告」「降级生成提示」两个子串，另外 3 类注释存在时仍走 `showSuccessNotice('全书规划已生成…')`，随后自动打开章节树。
- **完整使用路径**：工作台「AI全书规划」→ `PlanBookModal.generate` → `AIEngine.generateOutline`（Phase 1 蓝图 / Phase 2 分卷 / Phase 3 跨卷验证 / Phase N+2 定向修复 / Phase N+3 全局补章）→ 追加 5 类注释 → `writeVolumeOutlines` 落盘分卷大纲 → 弹窗按 `hasWarnings` 决定提示 → 关闭并 `ChapterOutlineTreeModal.open()`。章节树只展示章节表，不渲染这些注释，普通用户不会去翻分卷大纲文件里的 HTML 注释。
- **影响**：蓝图降级（转折点/伏笔/势力/角色时间线可能缺失）、跨卷关键问题、全书章号缺口存在时，用户看到绿色「全书规划已生成」并直接批量建章/开写：缺章会导致建章文件缺失，跨卷重叠会导致章号重复，蓝图降级会让后续正文缺少约束——全部无提示、无补救入口。
- **修复**：新增 `shared/outline-annotations.ts` 作为标记与识别单一真源（`OUTLINE_ISSUE_MARKERS` / `OutlineIssueKind` / `summarizeOutlineIssues`）；`engine/ai-outline-generator.ts` 的 5 个注释标题改用同一组常量；`ui/plan-book-modal.ts` 改用 `summarizeOutlineIssues` 汇总，命中任一类别即警告提示并按 `planBook.outlineIssue.*` 列出类别清单（中英双语 6 个新键），只有零命中才提示成功；判定不阻断生成、不改变落盘内容。
- **回归测试**：新增 `tests/unit/shared/outline-annotations.test.ts` 10 条（5 类真实注释形态各自命中、组合顺序、干净大纲不误报、带后缀的「跨卷验证待完善问题（修复后仍存在）」仍识别、普通文本不误报）与 `tests/unit/ui/plan-book-modal-outline-issues.test.ts` 3 条（弹窗走共享识别且旧两类启发式已移除、有问号走 `planDoneWithIssues`、生成端 5 类引用同一常量）；旧实现 2 个测试文件失败 / 3 条用例失败（共享模块缺失 + 接线断言失败），修复后 2 文件 13 passed。

### 52（P2）批量蒸馏 writeback 单章回写失败被吞——界面与 Agent 仍报「已按 writeback 模式回写权威数据」

- **位置**：`engine/distill-run-service.ts#runDistill` 的 writeback 分支（旧 :162-174）、`ui/command-ui-executor.ts#runDistillBatch`（旧 :879-954）、`engine/agent/harness/host-tools.ts` 的 `run_distill_batch`（旧 :1601-1634）
- **复现**：设置里把「蒸馏回写模式」设为 `writeback`，对「A 章有 `.蒸馏回流.json` 侧车、但摘要/人物卡写入会失败」的 vault 执行「批量蒸馏」（选中至少 2 章）→ `applyDistillBackflow` 抛错（磁盘只读/文件被占用）或返回 `backflowErrors`（协议回写失败）→ 旧实现循环里 catch 吞掉异常、返回值整个丢弃，`writebackApplied` 恒 true → 批量完成提示「批量蒸馏完成：成功 N 章」、Agent 工具追加「已按 writeback 模式回写权威数据。」
- **完整使用路径**：命令面板/工作台触发 `runDistillBatch` → 扫描候选 → `OperationConfirmModal` 确认 → `runDistill` 逐章生成侧车 → writeback 分支逐章 `applyDistillBackflow`（写摘要记忆/回填正文/分卷大纲/人物卡/承诺账本/时间线/场景出入/关系）→ 失败被 `catch { /* silent-ok */ }` 吞掉 → 返回 `writebackApplied: true` → UI `showSuccessNotice(t('distillBatch.done', …))`；Agent 路径经 `agent-port.runDistillBatch` 原样转发 outcome → `run_distill_batch` 按 `writebackApplied` 追加回写完成说明。
- **影响**：writeback 模式的目的就是让章节蒸馏直接写回权威数据；某章回写失败时权威摘要/人物卡/承诺账本仍是旧状态，用户与模型却被告知已回写，后续依赖这些权威数据的一致性检查、上下文注入与结算会用旧数据，且没有任何入口提示去重跑该章。
- **修复**：新增 `engine/distill-run-service.ts#applyDistillWritebacks()` 收集逐章结果（侧车缺失不算失败；`parseDistillRecord` 为空、回写抛错、`backflowErrors` 非空分别计入 `failed` 与 `errors` 明细，失败只写英文 log）；`DistillRunOutcome` 与 `engine/agent/agent-types.ts` 端口返回类型增加 `writebackAppliedCount / writebackFailed / writebackErrors`；`run_distill_batch` 在 `writebackFailed > 0` 时返回 `ok:false` 并列出前 10 条失败详情；批量入口 `writebackFailed > 0` 改用警告 Notice（新增 `distillBatch.writebackPartial` 中英双语键）。
- **回归测试**：新增 `tests/unit/engine/distill-run-writeback.test.ts` 3 条（逐章收集：全成功 / 抛错+backflowErrors 明细 / 侧车缺失不计失败）与 2 条 `runDistill` 集成（writebackFailed=2 且 errors 含章名原因、全成功 appliedCount=2），`tests/unit/ui/command-ui-executor-distill-writeback.test.ts` 2 条（失败→警告 Notice 12s 且无「批量蒸馏完成」、成功→原成功提示），`tests/unit/engine/quality-distill-agent.test.ts` +1 条（Agent 工具 ok:false + 失败明细、不含「已按 writeback 模式回写权威数据。」）；旧实现分别 5 failed、1 failed+1 passed、1 failed+11 passed，修复后 4 文件 21 passed。

### 53（P2）单章结算回写忽略 backflowErrors——部分权威数据写失败仍只报「已回写权威数据」

- **位置**：`engine/step-runner.ts#applyWritebackFromSidecar`（旧 :842-866）
- **复现**：同上开启 `writeback` 模式，单章完成结算走侧车回写 → `applyDistillBackflow` 返回 `backflowErrors: ['人物卡写入失败']`（不抛错，只是部分失败）→ 旧实现只在 `character/promise/timeline/map/relationship` 计数合计 > 0 时提示「已回写权威数据（人物 N 项…）」，`backflowErrors` 被忽略。
- **完整使用路径**：工作台单章「结算」→ `StepRunner` 结算后 `applyWritebackFromSidecar` 读 `.蒸馏回流.json` → `applyDistillBackflow` 部分写入失败记入 `backflowErrors` 并返回 → `applyWritebackFromSidecar` 成功分支按计数提示回写完成 → 用户看到完成，实际某类权威数据未写入。
- **影响**：与批量路径同类，但发生在单章结算入口；部分失败比整章失败更隐蔽（一些数据写成功、一些没写），用户无感且不会重跑。
- **修复**：`applyWritebackFromSidecar` 先取 `result.backflowErrors ?? []`，非空时提示 `distillApply.backflowPartial`（沿用单章手动应用路径同一键，含失败明细），否则保持原 `distillApply.backflowDone`；不改写入逻辑与计数口径。
- **回归测试**：新增 `tests/unit/engine/step-runner-writeback.test.ts` 2 条（`backflowErrors` → Notice 含「人物卡写入失败」且不含「已回写权威数据」；全成功 → 含「已回写权威数据」）；旧实现 1 failed / 1 passed，修复后 2 passed。

### 54（P1）情节画布跨卷拖拽只改章号、不移动章节表格行——分卷大纲章号错乱且提示保存成功

- **位置**：`ui/plot-canvas-modal.ts#saveAll`（旧 :312-353）与 `#handleDrop`（:263-282）；解析侧 `ui/plot-canvas-parser.ts#parseVolumeOutline`（旧实现只记 `rowLine`/`sourceIdx`，不记卷归属与表格数据区范围）。
- **复现**：长篇项目两卷各一章：第1卷文件行 `| 1 | A |`、第2卷文件行 `| 2 | B |`。打开情节画布把第2卷的 B 拖到第1卷最前面 → 旧 `saveAll` 全局重编号为 B=1、A=2，但只把新章号写回「原卷文件的原行号」：第1卷文件变成 `| 2 | A |`、第2卷文件变成 `| 1 | B |`。重开画布：第1卷从第2章开始、第2卷里出现第1章，跨卷移动完全未生效；界面仍提示「✅ 已重排并保存 2 处章节顺序」。
- **完整使用路径**：命令面板/工作台「情节画布」→ `PlotCanvasModal.loadOutline` 逐文件解析卷与章节行 → 拖拽章节卡片 `handleDrop` 跨卷在内存中 splice → `saveAll` 写回所有分卷大纲文件 → `refresh` 重绘。回写后的分卷大纲是批量建章（`engine/batch-create-service.ts`）、章节树（`ui/chapter-outline-tree-modal.ts`）、续写规划等入口的章节真源，章号错乱会连带建章/定位正文错位；连续两次拖拽还会用旧 `rowLine` 覆盖别的行。
- **影响**：跨卷拖拽是画布头注释明确承诺的能力（「同卷内 + 跨卷」），实际只在视觉上换了位置，数据一行都没移动：目标卷缺章、源卷章号不连续，而提示是绿色成功。用户据此继续批量建章会把新章建到错误卷/错误章号；画布与分卷大纲文件、章节树从此不一致。属「界面报成功、数据未生效」同族（AR24/AR26/AR34/AR36）。
- **修复**：`ui/plot-canvas-parser.ts#VolumeNode` 记录 `sourceIdx / sectionStartLine / sectionEndLine / tableStartLine / tableEndLine`；新增纯函数 `formatChapterRow`、`rebuildVolumeTableRows`（按当前卷节点顺序重写数据区章节行，保留非章节行；无表但有章节时在段末补表）、`rebuildSourceLines`（同文件按卷从后往前重建）；`ui/plot-canvas-modal.ts#saveAll` 改为先全局重编号，再按 `sourceIdx` 分组重建各分卷文件的表格并写盘，写完后 `await this.loadOutline()` 重新解析刷新行号/卷归属，最后按章节总数提示成功；同卷重排/无变更保存行为不变，多列表行的其余列经 `conflict` 原样往返。
- **回归测试**：新增 `tests/unit/ui/plot-canvas-save-cross-volume.test.ts` 4 条（跨卷拖拽后 B 行写入第1卷文件且全局章号连续、第2卷不再留有 B；同卷重排；无变更保存文件内容逐字节不变；多列表行重排后保留其余列），`tests/unit/ui/plot-canvas-parser.test.ts` +2 条（卷归属/段落范围/表格数据区范围、无章节表记 -1）；旧实现 2 文件 3 failed / 11 passed（跨卷后第1卷只有 `| 2 | A |`），修复后 3 文件 19 passed。

### 55（P2）章节树点按 ▲▼ 重排不标记未保存——成功提示后关闭弹窗静默丢弃顺序

- **位置**：`ui/chapter-outline-tree-modal.ts#moveChapter`（旧 :1050-1057）与 `#moveScene`（旧 :1036-1041）；对照拖拽入口 `#handleDrop` :1264、`#handleSceneDrop` :1151（两者都有 `this.dirtyGuard.markDirty()`）与 `ui/components/modal-dirty-guard.ts#attach`（dirty=false 时直接 `originalClose()`）。
- **复现**：打开章节树点章节行 ▲/▼（或场景 ▲/▼）→ 顺序变化并提示「已移动」→ 直接 Esc / 点弹窗外关闭 → 不弹未保存确认、弹窗直接关闭 → 重开章节树顺序复原，分卷大纲文件未改。旧实现 `moveChapter` / `moveScene` 移动后只 `showSuccessNotice` + `render()`，从未 `markDirty()`，所以 `ModalDirtyGuard` 认为无改动。
- **完整使用路径**：章节树（M3-3 触屏排序入口，注释明确「触屏没有 HTML5 drag」）→ 点按 ▲▼ → 内存移动 + `updateAllChapterNumbers` / `reindexScenes` + 成功 Notice → 关闭（X / Esc / 点外部均走被覆写的 `close`；footer「取消」是显式放弃，先 `markClean`）→ 本应弹「有未保存修改」但 dirty 未置位 → 排序丢失；只有手动点「保存」才落盘。
- **影响**：移动端唯一排序入口的数据被静默丢弃，且「已移动」成功提示让用户以为已生效；随后按旧顺序继续批量建章、正文定位会延续错误顺序。
- **修复**：两处移动成功后调用 `this.dirtyGuard.markDirty()`（与拖拽入口语义一致），边界移动（`moveArrayItem` 返回 false）提前 return 不标脏；不改保存时机与撤销栈，`saveAll` 成功仍 `markClean()`。
- **回归测试**：新增 `tests/unit/ui/outline-tree-move-dirty.test.ts` 4 条（章节/场景下移各标脏 1 次、边界移动不标脏），并在 `tests/unit/ui/mobile-reorder-contract.test.ts` 的 helper 补 dirtyGuard 替身；旧实现 2 failed / 2 passed，修复后 2 文件 9 passed。

### 56（P1）语料库索引读坏/读不出被当空库——一次写入静默覆盖整库且不留档

- **位置**：`services/corpus-store.ts` 的 `listAll`（旧 :38-46）、`upsertMany`（旧 :60-79）、`setDisabled`（旧 :86-95）、`remove`（旧 :101-109）；持久化文件 `.obsidian/plugins/novel-writer-ai/data/knowledge-corpus/index.json`（`shared/paths.ts#pluginDataFile`）。
- **复现**：把 `index.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 打开知识库「专属语料库」页签：列表为空、显示「语料库还是空的」（`listAll` catch 成 `[]`）→ 点「从拆解结果构建」或编辑/合并任意条目 → 旧完整库被「空数组 + 新条目」覆盖写回 `index.json`，原有最多 5000 条语料永久丢失，目录里没有任何 `.corrupt` 留档。启停按钮在读不出时同样「点了没反应」（`setDisabled` 的 catch 只吞写入失败）。
- **完整使用路径**：知识库视图 → 语料库页签 `renderCorpusList` → `CorpusStore.listAll()` → 索引损坏则显示空库 → 任一写入口（构建 `buildCorpusFromVectors`、编辑 `saveCorpusEdit`、合并 `mergeSelectedCorpus`、启停 `setDisabled`）→ 内部再读一次（仍为空）→ 合并后 `save()` 直接覆盖 `index.json`。语料库是跨书全局素材库，同样被 `KnowledgeInjector.buildCorpusInjection`（场景展开/正文生成提示词）与协同写作右栏消费：数据丢失后提示词里的「可用梗/桥段」也随之消失，且用户没有任何「库被重置」的感知。
- **影响**：一次非原子写入/同步冲突之后，用户的全部语料在任意一次点击时被静默洗掉，无法从插件内恢复（无留档、无备份）；同时「空库」是合法初始状态，用户无法区分「本来就没有」和「刚被清空」。属「失败被当作空数据继续写」类型，比 AR24/AR26/AR34 的「报成功」更严重：它直接覆盖源数据。
- **修复**：`CorpusStore` 新增 `CorpusReadResult` 与私有 `readEntries()`（区分「不存在 / 读失败 / 解析失败」）、`loadForWrite()`、`archiveCorrupt()`：`listAll()` 展示路径仍降级为空数组并 warn；三个写入口改走 `loadForWrite()`——解析失败先把原始内容留档为 `index.corrupt-<时间戳>.json` 再按空库重建，留档失败或文件存在但读不出时抛错中止写入（原文件与索引都不动）。知识库启停按钮补失败提示（i18n `knowledgebase.corpus.writeFailed`，中英双语，各 6858 条）。
- **回归测试**：新增 `tests/unit/services/corpus-store-corrupt.test.ts` 6 条（解析失败留档重建、留档失败中止且原文保留、读不出中止且不凭空造空索引、`entries` 非数组按损坏处理、索引缺失正常写入、`listAll` 降级）；`tests/unit/services/corpus-store.test.ts` 的 `MemoryAdapter` 补 `exists()`；旧实现 4 failed / 2 passed，修复后 2 文件 10 passed。

### 57（P1）读者互动数据文件读坏被当空集合——一次保存/删除静默覆盖互动点与选择记录

- **位置**：`services/reader-interaction-store.ts` 的 `list()`（旧 :46-56）、`upsert()`（旧 :59-81）、`remove()`（旧 :84-97）、`recordResponse()`（旧 :100-138）、`listResponses()`（旧 :141-151）；数据文件 `<项目>/05-读者互动/interactions.json` 与 `<项目>/05-读者互动/responses/<章节>.json`。
- **复现**：把 `interactions.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 打开场景卡 🎯 弹窗：互动点列表为空（`list()` catch 成 `[]`）→ 新建或编辑任一条并保存 → 写锁内再次 `list()` 仍为空 → 以「空集合 + 1 条」覆盖写 `interactions.json`，原有互动点全部永久丢失且无留档。`responses/<章节>.json` 损坏时同理：读者在预览里提交任一选择，`recordResponse` catch 解析失败后新建空文件写回，该章此前所有读者的选择记录被静默清空。删除路径（`remove()`）也会触发同样的「空集合覆盖写」。
- **完整使用路径**：场景卡工具栏 🎯 → `ReaderInteractionModal` → 保存 `store.upsert()` / 删除 `store.remove()` → 写锁内先 `list()`（损坏则空）→ 合并后 `writeJson` 覆盖；读者预览 `reader-preview-view` 提交选择 / 评论 → `store.recordResponse()` → 读 `responses/<章节>.json`（损坏则 catch）→ 新建空记录再写回。互动点与选择记录正是导出的唯一数据源，数据丢失后「导出互动结果」只剩新提交的内容，作者无法复盘；而空列表是合法初始态，用户无法区分「本来没建」和「刚被清空」。
- **影响**：一次非原子写入/同步冲突之后，作者再保存/删除任意一条互动点，或任一读者提交一次选择，都会把该项目的互动数据静默洗掉，无法从插件内恢复；被清空的是「读者已经做过的选择」这类不可重建数据。
- **修复**：`ReaderInteractionStore` 新增 `JsonReadResult` 与私有 `readJsonFile()`（区分「不存在 / 读失败 / 解析失败」）、`loadPointsForWrite` / `loadResponsesForWrite`、`archiveCorrupt()`：`list()` / `listResponses()` 展示路径仍降级为空列表并 warn；`upsert` / `remove` / `recordResponse` 改走写入前校验——解析失败先把原始内容留档为同目录 `*.corrupt-<时间戳>.json` 再按空集合重建，文件存在但读不出或留档失败时抛错中止写入（原文件不动）。`ui/reader-interaction-modal.ts` 的保存/删除补失败 Notice（i18n `readerInteraction.saveFailed` / `readerInteraction.deleteFailed`，中英双语）。`ui/reader-preview-view.ts` 不改：其提交/导出本就有失败提示，损坏时按无互动展示属刻意降级。
- **回归测试**：新增 `tests/unit/services/reader-interaction-store-corrupt.test.ts` 8 条（互动点解析失败留档重建、读不出中止且原文保留、留档失败中止且零写入、解析失败时删除同样留档、选择记录解析失败留档重建、选择记录读不出中止、展示路径降级不写盘、正常写入不产留档）与 `tests/unit/ui/reader-interaction-modal-write-failure.test.ts` 2 条（保存失败 Notice 且解除 saving、删除失败 Notice 且列表只刷新一次）；旧存储实现 6 failed / 2 passed、旧弹窗 2 failed，修复后 2 文件与关联互动套件共 4 文件 16 passed。

### 58（P1）质量面板两个结果文件读坏被当空历史——一次自动写入静默覆盖整份记录

- **位置**：`services/quality-panel-service.ts` 的 `load()`（旧 :79-89）、`record()`（旧 :91-131）；`services/four-check-store.ts` 的 `load()`（旧 :97-122）、`record()`（旧 :124-165）；数据文件 `<项目>/04-项目总控/质量面板/校验历史.json`（按条追加、最多 200 条）与 `四项校验.json`（按章覆盖、最多 500 章）。
- **复现**：把 `校验历史.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 打开质量闭环面板：历史为空、仪表盘无记录（`load()` catch 成空数组）→ 运行一次「生成后校验」或「定向修订」→ `record()` 再次读空后以「空历史 + 1 条」覆盖写，此前最多 200 条校验记录永久丢失且目录里没有 `.corrupt` 留档。`四项校验.json` 同理：正文保存步骤 7 自动 `record()`（`engine/step-runner.ts:951`）或面板「按磁盘正文重算」（`engine/quality/four-check-refresh.ts:115`）都会以「空快照 + 本章」覆盖写，全部章节的四项校验历史被静默清空。
- **完整使用路径**：质量闭环面板 → `runPostGenerationCheck`（`main.ts:2294` → `:2303` `QualityPanelService.record`）或 `autoReviseChapter`（`main.ts:2222` → `:2244` 同一 `record`）→ 写锁内 `load()`（损坏则空数组）→ 合并新记录后 `adapter` 覆盖写 `校验历史.json`；四项校验 → 正文保存步骤 7（`engine/step-runner.ts:951`）或 `refreshFourChecks`（`main.ts:2282` → `FourCheckService.refresh` → `engine/quality/four-check-refresh.ts:115`）→ `FourCheckStore.record` → 读空 `chapters` 后覆盖写 `四项校验.json`。展示侧 `QualityPanelService.view`（`main.ts:2191`）与 `ui/quality-loop-modal.ts:146` 的四项校验软视图同样把损坏读成空——用户看到的是「还没有记录」，而不是「记录已损坏」。
- **影响**：这两个文件是质量闭环与六维仪表盘/四项校验趋势的唯一数据源，且写入由「运行校验」「正文保存」这类高频自动动作触发——一次非原子写入或同步冲突之后，用户下一次常规操作就会把可复盘的质量历史静默洗掉，无法从插件内恢复；「本来没有记录」与「刚被清空」在界面上不可区分，用户不会意识到需要处理。属「失败被当作空数据继续写」同族（AR42/AR43），但触发更自动、用户更无感。
- **修复**：两个 store 各新增结果类型（`JsonReadResult` / `FourCheckReadResult`）与 `readRecords()` / `readStore()`（区分「不存在 / 读失败 / 解析失败」，并校验 `records` 为数组、`chapters` 为对象）、`loadForWrite()` 与 `archiveCorrupt()`；`record()` 改走 `loadForWrite()`——解析失败先把原文留档为 `校验历史.corrupt-<时间戳>.json` / `四项校验.corrupt-<时间戳>.json` 再按空集合重建；文件存在但读不出或留档失败时抛错中止写入、原文件保留。`view()` / `load()` 展示路径保持降级为空并 warn，不阻断面板与仪表盘打开。
- **回归测试**：新增 `tests/unit/services/quality-panel-corrupt.test.ts`、`tests/unit/services/four-check-store-corrupt.test.ts` 各 6 条（解析失败留档重建、读失败中止且原文不变且不留档、留档失败中止、字段形状不对按损坏、展示降级不写盘不留档、正常写入不产留档）；既有 `quality-panel.test.ts` 损坏用例改为断言留档文件。旧实现 4 文件 9 failed / 16 passed，修复后 25 passed。

### 59（P1）ID 登记表读坏被当空表——台账/知识库迁移一次分配静默清空全部既有 ID

- **位置**：`services/id-registry-service.ts` 旧 `load()`（读失败 / JSON 解析失败 / 结构不可信一律 catch 成 `emptyRegistry()`）与 `#ensureId`；持久化文件 `<项目>/04-项目总控/ID登记表.json`；严格解析 `shared/id-registry-model.ts#parseRegistryDocument`（新增）。
- **复现**：把 `ID登记表.json` 改成截断 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态 → 执行一次台账或知识库迁移（Agent 工具 `migrate_ledger_and_knowledge` 且 `dryRun=false`）→ `ensureId` 读到空表，分配新 ID 后 `save()` 整表覆盖 → 原有全部 entries 丢失、ID 从 0001 重发；旧实现仍返回「迁移完成」。
- **完整使用路径**：Agent 工具 `engine/agent/harness/host-tools.ts:2224-2264#migrate_ledger_and_knowledge` → `ui/services/agent-port.ts:918-941#migrateLedgerAndKnowledge` → `main.ts:2046-2062#migrateLedger` / `main.ts:2034-2044#migrateKnowledge` → `IdRegistryService.ensureId()` → `load()` 读空 → `save()` 覆盖 `04-项目总控/ID登记表.json`。条目卡文件名与卡片 ID 列、派生看板的 ID 都来自这张表；ID 从 0001 重发后，旧卡片文件名与登记路径对不上，`validate()` 误报「文件不存在」，再次迁移又会重复分配。UI 命令 `core/command-registry.ts:820-821` 只做 dryRun 预览（在分配前 return），不受影响但也就无法发现登记表已损坏。
- **影响**：同步冲突或写盘中断造成登记表损坏后，作者执行一次常规迁移（Agent 指令或维护流程）就会把全部既有 ID 映射静默抹掉；这是不可重建数据（ID 是卡片文件名、ID 列、跨卷引用与派生看板的主键），且旧实现不产生任何失败项或留档。
- **修复**：`shared/id-registry-model.ts` 新增 `parseRegistryDocument(raw)` 严格解析（`entries` 必须为数组、每条 `id` 必须能解析、`counters` 若存在必须为对象，失败给出中文原因）；`normalizeRegistry` 保持对旧数据的宽容。`services/id-registry-service.ts` 新增私有 `read()` 区分「文件不存在（空表）/ 读失败 / JSON 解析失败 / 结构不可信」，`load()` 在不可信时抛 `[IdRegistry] ID 登记表损坏，已中止写入以免覆盖原表：<原因>`，`save()` 不会被调用、原文件保留；`validate()` 对损坏返回问题项。`ensureId` / `renamePath` / `retireId` 都经由 `load()`，写入口统一被保护。
- **回归测试**：新增 `tests/unit/services/id-registry-corrupt.test.ts` 8 条（JSON 损坏、读失败、`entries` 非数组、条目 ID 非法、`counters` 形状坏时 `load`/`ensureId` 拒绝且原文件字节不变；`validate` 返回损坏问题；合法空表正常分配并落盘；严格解析器直测）；该文件 8 条在旧实现下全部失败，修复后通过。

### 60（P1）台账迁移 ID 分配不闭环——混合看板 ID 错位、登记表永远存临时路径，分配失败仍用临时 ID 覆盖看板

- **位置**：`services/ledger-migration-service.ts#migrate`（旧分配循环）、`#LedgerIdAllocator`（旧 `(type, path) => Promise<string>`）；`main.ts:2046-2062#migrateLedger` 的 allocator；关联 `shared/ledger-migration-model.ts:67-93#assignLedgerIds`（只消费 `EVT-TMP-*` / `FSH-TMP-*` 卡片的 ids 顺序）。
- **复现**：①混合看板——时间线看板里部分卡已有正式 ID（重迁移/手工补卡），部分行 ID 为空（渲染为 `EVT-TMP-n`）；执行迁移后 `assignLedgerIds` 按临时卡顺序取 ids，而分配器给每张卡（含已有正式 ID 的卡）都分配了新 ID，导致 id 与卡片错位、已有正式 ID 的卡被套上别人的新 ID。②登记路径——旧实现用临时 ID 拼 `path` 交给 `ensureId`；卡片实际文件名与派生看板用正式 ID，`ID登记表.json` 里存的永远是临时路径，`validate()` 报「文件不存在」，重迁移再分配一遍。③ID 分配失败（登记表损坏/写盘失败）——失败只进 `failures`，后续仍用临时 ID 渲染卡片并覆盖原看板，用户看到「迁移完成」但卡片带临时 ID。
- **完整使用路径**：Agent `migrate_ledger_and_knowledge`（`dryRun=false`）或维护脚本 → `main.ts#migrateLedger` → `LedgerMigrationService.migrate` → `plan()` 解析看板 → 分配循环 → `assignLedgerIds` → 渲染卡片 + 派生看板 → `FileTx` 写入。
- **影响**：ID 是卡片文件名、看板 ID 列与跨卷引用的主键；错位/重复分配会让重迁移产生重复卡片与失效引用，而失败路径会把临时 ID 落盘覆盖原看板。混合看板在实际项目里很常见（早期手工建的卡 + 新空 ID 行）。
- **修复**：`LedgerIdAllocator` 改为 `(type, pathFor: (id: string) => string) => Promise<string>`；分配循环只处理临时 ID 卡片（`EVT-TMP-*` / `FSH-TMP-*`），每次通过 `pathFor(nextId)` 把最终卡片路径交给 `ensureId`；任一次分配失败立即 push failure 并 break，`failures` 非空时直接返回空 `cards`/`backups`（不写卡片、不覆盖看板、原文件与登记表保持原样），timeline 失败后不再分配 foreshadow。`main.ts#migrateLedger` 改为与知识库迁移一致：先用 `EVT-0000` / `FSH-0000` 占号，再用 `renamePath` 改成正式路径。
- **回归测试**：新增 `tests/unit/services/ledger-migration-id-registry.test.ts` 3 条（损坏登记表 → 迁移中止、两张看板与登记表全文不变、无卡片落盘；正常迁移 → 登记表路径等于卡片实际路径、重迁移不重复分配；混合看板 → 已有正式 ID 原样保留、临时卡按顺序分配、派生看板含两个 ID）；旧实现 2 failed / 1 passed，修复后通过。与既有 `ledger-migration-service.test.ts` 5 条、`shared/id-registry-model.test.ts` 一起 4 文件 28 passed。

### 61（P1）AI 用量账本读坏被当空账本——下一次 AI 调用用 1 条新记录覆盖全部历史 token/费用数据

- **位置**：`services/usage-ledger.ts` 的旧 `loadFromDisk()`（:375-392）、`record()`（:400-413）、`flushNow()`（:461-473）；数据文件为插件数据目录 `data/usage-ledger.json`（`MAX_RECORDS = 500`，`record()` / `list()` / `summary()` / `clear()` 全部经由该文件）。
- **复现**：把 `data/usage-ledger.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 触发任意一次 AI 调用（正常生成、续写、测试连接都会自动记账）→ `loadFromDisk()` catch 成空账本并把 `loaded` 置 true，`record()` push 这条新记录后 `flushNow()` 以「空账本 + 1 条」整表覆盖原文件：原有最多 500 条跨会话 token/费用记录全部丢失，且目录里没有任何 `.corrupt` 留档。打开「AI 用量」弹窗只看到这一条新记录，看起来与「本来没记过」完全一样。
- **完整使用路径**：`engine/ai-api-client.ts:604` / `:1111` / `:1160` 在每次 AI 请求结束后 `void getUsageLedger(app).record({ ... })`（后台 fire-and-forget，异常不阻断请求）→ `UsageLedger.record()` 的 `await load()` → `void flush()` → `flushNow()` → `vault.adapter.write('data/usage-ledger.json', JSON.stringify({ version: 1, records }))`；`ui/usage-ledger-modal.ts:63-64` onOpen 只读同一文件展示汇总。损坏后用户下一次生成就触发覆盖，通常要到打开用量弹窗才会发现历史变空。
- **影响**：用量账本是跨会话累计 token/费用与成本复盘的唯一数据源；写入由每次 AI 调用自动触发，所以损坏文件在下一次生成时必然被洗掉，且无留档、无界面提示。属「读失败 → 空集合 → 覆盖写」同族（AR42–AR45），但触发点最自动、用户最无感。
- **修复**：`services/usage-ledger.ts` 新增 `LedgerReadResult` 与 `describeError()`、类字段 `writeBlockedReason` / `writeBlockedWarned`；`loadFromDisk()` 改走新增的私有 `readLedgerFile()`，区分「文件不存在 / 读失败 / 解析失败 / 结构非法」：不存在→空账本可写；解析失败或结构非法→先 `archiveCorruptLedger()` 把原文留档为 `usage-ledger.json.corrupt-<时间戳>.json`（优先 `adapter.rename`，失败回退 `adapter.write` 原文）再按空账本重建，留档失败则不重建并禁止写盘；读失败→保留内存记录但禁止写盘。`flushNow()` 在 `writeBlockedReason` 非空时只 warn 一次并跳过写入，绝不整表覆盖。展示路径仍降级为空以不阻断弹窗与后台记账；未新增 UI 文案与公共 API。
- **回归测试**：新增 `tests/unit/services/usage-ledger-corrupt.test.ts` 7 条（截断 JSON 留档重建后继续记账、`records` 非数组按损坏处理、`records` 混入非对象条目留档、读失败记录只进内存且磁盘原文不变、读失败时清空不覆盖、留档 rename/write 双失败时禁止写盘且原文不变、正常账本追加不产留档）；旧实现 6 failed / 1 passed，修复后含既有 `usage-ledger.test.ts` 共 2 文件 24 passed。

### 62（P1）写作配置 frontmatter 只认 LF——外部编辑器另存后文风/节奏/技法/自定义规则整份回落默认值

- **位置**：`engine/writing-profile.ts#parseProfile`（旧 `:438-449`，正则 `/^---\n([\s\S]*?)\n---/`）、`#load`（`:240-266`）、`#save`（`:274-298` 的 `loadFailed` 留档分支）、`#updateField`（`:380-386`）；数据文件为项目根 `写作配置.md`（`CONFIG_FILE_NAME = '写作配置.md'`）。
- **复现**：在 Obsidian 里打开某项目的 `写作配置.md`，用记事本或其它编辑器「另存为」——Windows 默认写 CRLF；旧记事本还会加 UTF-8 BOM。重启插件或切换项目 → `load()` 读到该文件 → `parseProfile` 的 LF-only 正则匹配不到 frontmatter（CRLF 下 `---\r\n` 不匹配 `---\n`；BOM 下 `^---` 不匹配）→ 返回 null → `load()` 置 `loadFailed` 并返回 `getEmptyProfile()`：风格「简洁文风」、视角第三人称全知、节奏 medium、目标 2500 字、技法比例默认、`customRules: []`、`injectionStrength: 0.5`。此后每一次 `save()` 都会先写一个 `.bak-<ts>` 再把默认画像整份覆盖回去。
- **完整使用路径**：用户在 Obsidian 中编辑 `写作配置.md`（或项目创建时由 `project-create-service` / `domain-project-factory` 写出，随后被外部编辑器保存）→ 任一步生成触发 `engine/step-runner.ts#loadBodyKnowledge / injectEmotionPlanKnowledge / injectSceneExpandKnowledge / loadOutlineKnowledge` 或 `engine/co-writer-engine.ts`（协同写作两处）→ 均 `profileManager.load(ctx.project)` → `KnowledgeInjector.injectForBodyGeneration / injectForEmotionPlan / injectForSceneExpand / injectForOutline` 按 `profile.style / rhythm / techniques / customRules / fingerprint.injectionStrength` 组装注入块 —— 全部拿到默认值，提示词里的「风格要求 / 节奏要求 / 技巧参考 / 写作规则」与用户配置不符，界面无任何提示。
- **影响**：`写作配置.md` 是用户可见、可编辑的 Markdown（`shared/project-catalog.ts` 的 `写作配置.md` 条目也把它当项目根文件），外部编辑器另存在 Windows 上是常态；文笔风格、叙事节奏、对话/描写比例、自定义写作规则这四类核心创作指令会静默失效，生成结果偏离用户设定而作者无法从界面察觉。若用户随后在该项目里调用任何会保存画像的入口（`updateField` / `project-create-service` 继承模板），默认值还会覆盖原配置（虽留 `.bak-`，但主文件已变）。
- **修复**：`parseProfile` 改用 `shared/frontmatter#extractFrontmatterBlock`（`FRONTMATTER_BLOCK_PATTERN`，容忍 BOM / CRLF / 闭合行尾随空格）取 `inner` 再 `parseYaml`，与 AR33 向导检查、AR31 实体改名同一真源，不再维护第二套边界正则。
- **回归测试**：新增 `tests/unit/engine/writing-profile-crlf-bom.test.ts` 6 条（LF 基准 / CRLF / BOM / BOM+CRLF 四种编码都解析出用户画像；CRLF 解析成功不得置 `loadFailed`（保存时不产 `.bak-`）；`updateField` 局部更新后其余字段不丢）；旧实现 5 failed / 1 passed，修复后 6 passed。

### 63（P2）实体名提取只认 LF 且把引号当名字——正文 frontmatter `涉及人物` 被写空，下游角色设定与状态同步丢在场集合

- **位置**：`engine/step-result-saver.ts#extractEntityNames`（旧 `:1043-1074`，正则 `/^---\n([\s\S]*?)\n---/` + `/^(?:名称|姓名):\s*(.+)$/m`）；调用点 `#saveStepResult` 正文落盘（`:328`、`:376-381`）与 `#writeFixToBody`（`:654-661`）；`ui/existing-entity-manager.ts#_extractYamlName`（`:115-120`）与 `_extractH1` / `_guessNameFromContent`（`:122-141`）为同族残留；名称写入侧 `shared/entity-persistence.ts#normalizeEntityContent` 用 `JSON.stringify(name)`。
- **复现**：①把任一人物卡用记事本另存（CRLF 或带 BOM）→ 生成或用「定向修订」写回一章正文 → `extractEntityNames` 读该卡匹配不到 frontmatter → 该角色不在 `entityNames.chars`；全部卡都 CRLF 时 `patch['涉及人物'] = []` → `BodyWriter.mergeFrontmatterRaw` 以 `涉及人物: []` 整键替换正文原有清单（旧值只在 `.pending`/版本备份里，主文件已变）。②经由 `saveEntities` 新建的实体卡 `姓名` 写的是 `"林昭"`（带引号），旧提取器把这串连同引号当名字 → `正文.includes('"林昭"')` 恒 false → 即使 LF 卡也永远进不了 `涉及人物`。
- **完整使用路径**：一键成文 / 批量 / 续写 → `engine/step-runner.ts` 第 7 步正文 → `StepResultSaver.saveStepResult('bodyGeneration', …)` → `extractEntityNames(project)`（逐目录 `listFiles` + 逐卡读 frontmatter）→ `patch` → `BodyWriter.write({ frontmatterPatch })` → `mergeFrontmatterRaw`；下游 `ui/full-writer/template-vars-builder.ts:183-190`（compact 上下文按 `涉及人物` 保留在场角色、裁掉其余角色的完整设定）、`engine/chapter-state-snapshot-service.ts#readInvolvedChars`、`engine/entity-state-manager.ts#updateInvolvedEntities`（合并在场集合）都读这个字段。实体管理侧：生成弹窗 →「已生成的人物（管理/改名）」→ `_scanEntities` 用 `_extractYamlName` 显示名称、`_guessNameFromContent` 填改名默认值。
- **影响**：`涉及人物/地点/势力/物品功法` 是上下文压缩与实体状态同步的在场过滤键。被漏掉的角色会在后续章节的 compact 上下文里「消失」（不再注入完整人设），而正文照常生成、界面照常报成功；实体管理的列表与会话默认名退化成文件名，用户在不知情下把文件名当姓名确认。属「读失败/解析失败 → 空集合 → 整键覆盖」同族（AR42–AR46），但覆盖目标是**正文文件**而非插件数据文件，波及范围更大。
- **修复**：新增 `shared/entity-persistence.ts#readEntityName(content, nameKey)` 作名称读取唯一真源——边界复用 `FRONTMATTER_BLOCK_PATTERN`（BOM/CRLF/闭合行尾随空格），值清洗去 YAML 行内注释与包裹引号（双引号按 JSON 反转义、单引号按 YAML `''` 反转义），人物卡优先「姓名」并兼容 `name`/`名称`，其余实体优先「名称」。`extractEntityNames` 与 `_extractYamlName` 收敛到该真源；`_extractH1` / `_guessNameFromContent` 的 frontmatter 剥离改走 `extractFrontmatterBlock`。
- **回归测试**：新增 `tests/unit/engine/step-result-saver-entity-names.test.ts` 12 条（LF 基准、CRLF、BOM、BOM+CRLF 地点卡、带引号姓名去引号、LF+CRLF+BOM 混排不丢卡，以及标量清洗 4 条：引号内 `#` 不当注释、未加引号剥行尾注释、「」包裹去括号、单引号 `''` 反转义、键名前缀不误匹配（`姓名备注:`）、键名后带空格可识别）；`tests/unit/ui/existing-entity-manager-rename.test.ts` 追加 4 条（CRLF/BOM 取名、去引号、猜名不回退文件名）。旧实现：实体名提取 5 failed / 1 passed、实体管理 1 failed / 9 passed；修复后两文件 22 passed。

### 64（P1）规划画布读坏被当空画布——拖一次节点或记一次事件就静默覆盖整张画布

- **位置**：`services/planning-store.ts#load`（旧 `:38-60`，损坏分支返回 `emptyCanvas()`）；写入口 `ui/planning/canvas-link.ts#addChapterEventNode`（`:74-95`）、`ui/views/planning-canvas-view.ts#persist`（`~:1015-1025`，被拖动/改状态/连线/自动布局/撤销重做调用）、`ui/chapter-outline-tree-modal.ts:859`。
- **复现**：把 `04-项目总控/规划/画布.json` 改成截断 JSON（模拟写盘中断/同步冲突），或在旧版本升级后 `version` 对不上 → 打开协同写作，点「记为事件」→ `load()` 返回空画布 → `save({空画布 + 新节点})` 整份覆盖：原有全部节点、连线、备注永久丢失，目录里没有任何 `.corrupt` 留档，界面提示「已登记到规划画布」。另一条：直接打开规划画布视图拖动任一节点，`persist()` 同样把整张画布洗成 1 个节点。
- **完整使用路径**：协同写作右栏「记为事件」（`ui/co-writing-view.ts:1349-1375#addChapterToPlanningCanvas` → 先 `saveBody` 再 `addChapterEventNode`）或规划画布视图交互 → `PlanningStore.load(project)` → `emptyCanvas()` → `PlanningStore.save(project, {…})` → `FileTxService.run` 整份写 `画布.json`。
- **影响**：规划画布是用户手绘的剧情结构（节点/因果连线/便签），一次操作即全部丢失且无留档、无提示；对比同族 AR42–AR47，这里覆盖的目标是用户原创内容而非可重算的统计，损失更直接。
- **修复**：新增 `CanvasReadResult` 与私有 `readCanvas()` 区分「不存在 / 读失败 / 解析失败或结构非法 / 正常」；新增 `ensureWritable()` 写前守卫与 `archiveCorruptCanvas()`（`画布.json.corrupt-<ts>.json`）。`load()` 保持降级为空画布 + warn（视图需能空态打开）；`save()` 先守卫——解析失败/结构非法先留档原文再重建，文件存在但读不出或留档失败抛错中止，原文件不动。
- **回归测试**：新增 `tests/unit/services/planning-store-corrupt.test.ts` 7 条（正常基准、截断 JSON 留档重建、version 不符留档、nodes 非数组留档、读不出中止且原文不变、留档失败中止、视图 persist 同口径）；旧实现 6 failed / 1 passed，修复后 7 passed。

### 65（P2）设定实体图读坏被当空图——保存一次关系就覆盖全部边，历史快照还只留下空图

- **位置**：`services/memory-graph-service.ts#readGraph`（旧 `:218-235`，损坏/version 不符/edges 非数组一律 `emptyGraph()`）；写入口 `#save`（`:112-125`）与 `#appendEdge`（`:232-234`）；消费方 `main.ts:2316-2333#syncRelationGraph`、`ui/views/memory-graph-view.ts`。
- **复现**：把 `04-项目总控/设定图/关系.json` 改成截断 JSON 或 `edges: "不是数组"` → 在设定实体图视图拖一条新关系，或执行关系图同步（`syncRelationGraph(dryRun=false)`）→ `readGraph()` 返回空图 → `save()` 用它生成历史快照（**快照里 0 条边**）再整份覆盖原文件：全部手工关系边丢失，而历史列表里那条「保存设定图」看起来像正常备份，用户不会意识到原数据已不可恢复。
- **完整使用路径**：设定实体图视图 → 加边/删除边 → `MemoryGraphService.save` → `readGraph`（损坏→空图）→ `createHistorySnapshot(空图)` → `writeHistory` → `fileTx.run` 覆盖 `关系.json`；或 `main.ts#syncRelationGraph` → `loadGraph()`（损坏→空图）→ `saveGraph(next)`（只有派生边+手工边，手工边已因空图归零）。
- **影响**：关系图是角色关系的唯一持久化来源，且「有历史快照」会让人误以为可恢复；实际快照保存的是降级后的空图，属「失败被伪装成成功」的加强版。
- **修复**：新增 `GraphReadResult` / `readGraphFile()` / `ensureWritable()` / `archiveCorruptGraph()`；`ensureWritable()` 放在**写历史快照之前**，解析失败先留档 `关系.json.corrupt-<ts>.json` 再重建，读不出或留档失败抛错中止（`syncRelationGraph` 不吞异常，界面/Agent 会看到失败）。
- **回归测试**：新增 `tests/unit/services/memory-graph-corrupt.test.ts` 7 条（正常基准、截断 JSON 留档、edges 非数组留档、version 不符留档、读不出中止、留档失败中止、appendEdge 同口径）；旧实现 6 failed / 1 passed，修复后 7 passed。

### 66（P1）场景覆盖账本读坏被当空账本——逐场生成一次就洗掉全部历史章节记录

- **位置**：`services/scene-retrieval-service.ts#loadLedger`（旧实现损坏返回 `{}`，且 `parsed.chapters ?? {}` 漏判「chapters 非对象」）、写入口 `#recordCoverage`（`:92-105`，`load → merge → 整份覆盖写`）；调用点 `main.ts:2182#generateChapterBySceneLoop`；数据文件 `04-项目总控/注入账本/场景覆盖.json`。
- **复现**：把 `场景覆盖.json` 改成截断 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 在工作台跑一次「逐场生成正文」→ `recordCoverage()` 拿到 `loadLedger()` 返回的 `{}`，再用 `{...{}, [本章]: record}` 覆盖写入：此前所有章节的逐场覆盖记录（每场注入了谁、缺口在哪）全部消失，且目录里没有任何 `.corrupt` 留档，界面照常报生成成功。
- **完整使用路径**：工作台逐场生成（`main.ts#generateChapterBySceneLoop`）→ 每场 `retrieval.retrieve(task)` 收集 `stats` → 服务 `generate()` 完成后 `retrieval.recordCoverage(project, chapterName, stats)` → `loadLedger()`（损坏→`{}`）→ `writeText(path, {version:1, chapters: merged})` 整份覆盖。
- **影响**：该账本是 A3「归因这场为什么写歪」的唯一数据源（跨章节累积），逐场生成每章必写一次，所以损坏文件在下一次生成时必然被洗掉；面板/诊断看到的「只有最近一章」与「本来只写过一章」无法区分。属 AR42–AR48 同族的最后一个**有写入口**的存量存储。
- **修复**：新增 `LedgerReadResult` / `readLedgerFile()`（区分 missing / read-failed / invalid / ok，invalid 覆盖 JSON 语法、顶层非对象、`chapters` 非对象三种）/ `loadLedgerForWrite()` / `archiveCorruptLedger()`。`loadLedger()` 展示路径继续降级；`recordCoverage()` 解析失败先留档 `场景覆盖.json.corrupt-<ts>.json` 再重建，读不出或留档失败抛错中止且原文件不动。`main.ts` 调用点把异常降级为 i18n 警告提示（正文已落盘，不把整章报失败）。
- **回归测试**：新增 `tests/unit/services/scene-coverage-corrupt.test.ts` 9 条（正常基准 9 章累积、截断 JSON 留档重建、`chapters` 非对象留档、顶层数组留档、读不出中止且原文逐字节不变、留档失败中止、`readCoverage` 降级不抛错、首次使用不产留档、调用点降级语义）；旧实现 5 failed / 3 passed，修复后 9 passed，含既有 `scene-retrieval.test.ts` 共 2 文件 14 passed。

### 67（P1）设定实体图恢复快照失败无反馈——Promise 拒绝无人处理，界面像没反应

- **位置**：`ui/views/memory-graph-view.ts#restoreSnapshot`（旧实现直接 `await service.restoreHistory()`，无 try/catch）、`#render` 工具栏「重新扫描」（`void this.reload().then(() => new Notice('✅ 已重新扫描设定卡片'))`）。
- **复现**：①把 `04-项目总控/设定图/关系.json` 改成损坏内容（模拟写盘中断/同步冲突）→ 打开设定实体图 →「历史」→ 点某条快照「恢复」→ `restoreHistory` → `save`：AR48 起写入口在「损坏且留档失败/读不出」时抛错，`restoreSnapshot` 未捕获 → 未处理拒绝，界面无任何提示、列表不动，用户以为点击无效。②磁盘满/文件被占用时点「重新扫描」→ `reload` → `ProjectIndexService.ensure` → `save(index)` 抛错 → `.then` 不执行，既无成功也无失败提示。
- **完整使用路径**：设定实体图视图（`MEMORY_GRAPH_VIEW_TYPE`）→ 历史面板 `renderHistoryPanel` 的「恢复」按钮 → `restoreSnapshot(id)` → `MemoryGraphService.restoreHistory` → `save` → `ensureWritable`（AR48 守卫）；以及工具栏「重新扫描」→ `reload()` → `service.load()` → `indexService.ensure()` → `save(index)`。
- **影响**：AR48 把「损坏时禁止覆盖」做成抛错后，调用点必须接住并告知用户；这里漏接，等于把「拒绝覆盖」变成了「静默失败」——用户既不知道数据没恢复，也不知道为什么。属失败语义族（AR21/AR24/AR26/AR28/AR34–AR36/AR39 同根），本轮补在 AR48 新引入的抛错路径上。
- **修复**：新增 `rescan()` 私有方法（工具栏由内联 `.then` 改为 `void this.rescan()`），失败提示 `memoryGraphView.rescanFailed`、成功 `memoryGraphView.rescanDone`；`restoreSnapshot()` 对 `restoreHistory()` 与随后的 `listHistory()` 分别 try/catch，失败提示 `memoryGraphView.restoreFailed`（带错误原因）并 return，保持图上原状态不被误刷新。三条文案进 i18n（zh/en 各 6864 条）。
- **回归测试**：新增 `tests/unit/ui/memory-graph-view-failure.test.ts` 5 条（恢复失败有错误提示且不泄漏拒绝、恢复成功仍提示且不含「失败」、刷新历史失败有提示、重新扫描失败有提示、重新扫描成功有提示）；旧实现 **4 failed / 1 passed**，修复后 5 passed，含既有 `memory-graph-view.test.ts` 共 2 文件 10 passed。

### 68（P1）场景覆盖账本并发写入丢章——「读 → 合并 → 整份覆盖写」没有串行化

- **位置**：`services/scene-retrieval-service.ts#recordCoverage`（旧实现：`loadLedgerForWrite()` → 内存合并 → `writeText(path, …)` 整份覆盖，全程无锁；同文件 `withWriteLock` 引用数为 0）。
- **复现**：批量逐场生成两章 / 两个窗口同时跑逐场生成 / 用户快速触发两次 → 两次 `recordCoverage()` 并发 → 各自读到同一份旧账本 → 各自 `{...existing, [本章]: record}` → 后写者整份覆盖 → 先写那一章静默消失，而两次调用都正常返回并各写一条 \`场景覆盖记录\` 日志。
- **完整使用路径**：`main.ts#generateChapterBySceneLoop` → `retrieval.recordCoverage(project, chapterName, stats)`（每章一次）→ `loadLedgerForWrite` → `{...existing, [本章]}` → `writeText` 覆盖 `04-项目总控/注入账本/场景覆盖.json`。批量逐场生成会连续调用同一入口。
- **影响**：账本是 A3「归因这场为什么写歪」的唯一数据源，且按章累积；并发丢章后，诊断面板看不到那些章的逐场缺口，与 AR49 的「损坏洗库」同属数据丢失，但触发条件是正常并发而不是文件损坏，更隐蔽（无任何告警）。
- **修复**：把「严格读 → 合并 → 写」整体包进 `withWriteLock(this.ledgerPath(project), async () => { … })`。按数据文件路径串行化，与 `FileTxService`/`IdRegistryService`/语料库等 AR42–AR49 已收口存储同口径；不同项目路径互不阻塞。AR49 的留档与中止语义保持不变（仍在锁内执行，因此并发下也不会重复留档或覆盖可抢救数据）。
- **回归测试**：新增 `tests/unit/services/scene-coverage-concurrency.test.ts` 4 条（并发两章两条都保留、并发五章五条都保留、并发写同一章不损坏、串行写入回归）；旧实现 **2 failed / 2 passed**，修复后 4 passed，含 `scene-coverage-corrupt.test.ts` 9 条与既有 `scene-retrieval.test.ts` 5 条共 3 文件 18 passed。

### 69（P1）Agent 创建向导的自由文本解析端口从未实现——自然语言输入永远解析不了

- **位置**：`engine/agent/agent-types.ts:309`（`GuideAgentPort.aiParse?` 声明）、`engine/agent/conversation-engine.ts#tryAiParse`（`:815-819`，首行 `if (!port?.aiParse) return false`）、`ui/services/agent-port.ts#createAgentPort`（`:280` 起，实现对象里无 `aiParse`）。
- **复现**：工作台 → Agent 对话式创建项目 → 向导逐项提问（项目名 / 题材 / 原创还是同人 / 结构…）。点 chips 可推进；直接打字如「我要写都市修仙，300 万字，冷峻文风」时，`tryAiParse` 因端口缺失立即返回 false，落回 `matchSlotValue` 的子串匹配：`urban fantasy` 类说法匹配不上中文 chips 就原地重问同一句。全程无错误提示，用户只会觉得「Agent 听不懂人话」。
- **完整使用路径**：`ui/agent-workbench-view.ts` → `AgentConversationEngine` 提问槽位 → 用户输入自由文本 → `#handleFreeText` → `tryAiParse()` → `port.aiParse?.(...)` → **undefined，直接 return false** → `matchSlotValue` → 失败则 `askNext()` 重问。类型上声明为可选（`?`），所以 `tsc` 不会报缺失，属于「类型允许但运行时永远缺席」的静默功能缺失。
- **影响**：对话式建项目是 Agent 的核心入口；自由文本是用户最自然的输入方式。此缺陷让「自然语言建项目」这一卖点实际不可用，而界面上没有任何降级提示，也无法从日志看出（`tryAiParse` 的首行早退不打日志）。
- **修复**：`createAgentPort` 实现 `aiParse`：把「本次缺失槽位 + 用户原话」交给 `plugin.aiEngine.callAI`（temperature 0.1、maxTokens 400、`isWritingTask: false`），要求只回一个 JSON 对象；新增 `parseSlotJson()` 容忍 ```` ```json ```` 围栏与前后说明（取首 `{` 到末 `}`）；结果三重过滤——只保留 `missing` 声明的槽、只接受非空字符串、无有效槽返回 null。无 AI 凭据不发请求；任何异常 catch 后返回 null（引擎回退 chips，向导不中断）。
- **回归测试**：新增 `tests/unit/ui/agent-port-ai-parse.test.ts` 7 条（端口存在性、纯 JSON、代码围栏、非 JSON/报错/空内容、只保留声明槽、非字符串丢弃、无凭据不发请求）；旧实现 **7 failed / 0 passed**（`git show HEAD` 换回旧文件实跑验证），修复后 7 passed，关联 agent 套件 4 文件 63 passed。

### 70（P1）Agent `move_file` 不检查目标是否存在——静默覆盖用户已有文件

- **位置**：`ui/services/agent-port.ts#moveFile`（`:1353-1387`，旧实现：`sanitizeVaultPath` 双向净化 → 跨项目校验 → `app.fileManager.renameFile(file, target.path)`，无目标存在性检查）；工具声明 `engine/agent/harness/host-tools.ts:789`（`move_file`，`sideEffect: 'write'`）。
- **复现**：在 Agent 工作台让模型「把草稿整理进正文目录」，模型调用 `move_file({ from: '长篇小说/甲/草稿/第3章.md', to: '长篇小说/甲/03-大纲与章节/正文/第3章_正文.md' })`。若目标已有用户写好的正文（很常见：先写了正文再整理草稿），旧实现直接 rename，Obsidian 覆盖目标 → 用户正文被草稿整篇替换，工具仍返回「已移动」。目标路径是已存在目录时同样被放行（把文件"命名"成目录）。
- **完整使用路径**：Agent 工作台 → 模型调用 `move_file` → `host-tools.ts` 的 `move_file.execute` → `port.moveFile(from, to)` → 路径净化 → 跨项目校验 → `fileManager.renameFile` 覆盖。
- **影响**：这是**不可撤销的用户内容丢失**（除非用户自己开版本库）。`writeFile` 有「审批后重查存在性 + 路径锁」的 S3-6 防护，`moveFile` 是同一写权限面里的缺口；因为 `move_file` 声明为 `sideEffect: 'write'`（非 dangerous），审批提示只说「移动 a → b」，用户不会预期目标被覆盖。
- **修复**：在跨项目守卫之后、rename 之前加目标检查——源与目标同路径直接返回（避免部分适配器把文件删掉）；目标已存在（文件或目录）抛错拒绝，文件与目录给出不同原因，文案对齐 `services/project-rename-service.ts` 的「目标已存在则报错」契约。源目录判定前移到目标检查之前，保证「源是目录」时先报真问题。既有 `agent-port-permissions.test.ts` 的 `adapterExists: true` mock 无法表达「源在、目标不存在」，已改为按路径判定的 `adapterExistsFor`（测试基建对齐新契约，未弱化修复）。
- **回归测试**：新增 `tests/unit/ui/agent-port-move-file.test.ts` 5 条（目标已存在拒绝且目标与源内容都不变、rename 未被调用；目标不存在正常移动；同路径不删文件；目标是已存在目录时拒绝；跨项目仍拒绝）；旧实现 **2 failed / 3 passed**（`git show HEAD` 换回旧文件实跑验证），修复后 5 passed，关联 agent-port 套件 3 文件 27 passed（含 `agent-port-permissions.test.ts` 既有 12 条）。夹具必须用真实 `TFile`/`TFolder`：`agent-port` 用 `instanceof` 区分文件与目录，普通对象会被误判成目录（本轮实测踩到并修正）。

### 71（P1）目标模式的指针写失败被吞——新目标成孤儿，后续进度记到旧目标上

- **位置**：`services/goal-service.ts#save`（`:32-41`，旧实现指针写入 `try/catch` 只 `log.warn` 后正常返回）、`#create`（`:70-76`）；消费方 `engine/agent/harness/goal-tools.ts` 的 `create_goal` / `update_goal` / `complete_goal` / `read_goal`。
- **复现**：用户已有目标 A（`latest.md` 指向 A）。Agent `create_goal` 建目标 B：`fileTx` 写 `B.json` 成功；写 `latest.md` 失败（文件被占用/权限/磁盘满）→ 旧实现只 warn，`save()` 返回 B 的路径，工具回「目标已创建：B」。但 `readLatest()` 读 `latest.md` 仍指向 A：`read_goal` 展示旧目标；`update_goal` 把进度 append 到 A（用户以为在推进 B）；`B.json` 成为读不到的孤儿。
- **完整使用路径**：Agent 工作台 → `create_goal` 工具 → `GoalService.create` → `save` → `fileTx.run(latest.md)` 失败被吞 → 工具 `{ ok: true, content: '目标已创建：…' }`；此后 `update_goal` → `readLatest` → 仍是 A → `appendProgress(A)` → `save(A)`。
- **影响**：目标模式是跨回合长任务的唯一进度载体；「指针没切过去」被报成成功，等于把用户的长期任务静默接到上一个任务上，B 的全部进展记错对象，且没有任何错误线索（日志只有一条 warn）。
- **修复**：`save()` 不再吞指针写失败，直接抛错（`create()` 随之失败上抛），由工具层报失败；顺带移除因此不再使用的 `createLogger` 实例。
- **回归测试**：新增 `tests/unit/services/goal-service-pointer.test.ts` 6 条（指针失败必须抛错、失败后 `readLatest` 仍是旧目标（说明不能静默成功）、指针成功时返回新目标、本体失败不写指针、`create()` 同样抛错、目标 JSON 损坏返回 null 的既有降级回归）；旧实现 **2 failed / 4 passed**，修复后 6 passed。

### 72（P2）章节摘要解析只认 LF——CRLF/BOM 摘要整章从长程记忆与一致性审计消失

- **位置**：`engine/memory/chapter-digest.ts#parseChapterDigest`（`:158-159`，正则 `/^---\n([\s\S]*?)\n---/`）；消费方 `#`（`:303` 批量读取）与 `engine/consistency/consistency-audit-wiring.ts:144`；数据文件 `<项目>/04-项目总控/剧情记忆/<章>_摘要.md`。
- **复现**：用记事本/外部编辑器打开任一章摘要另存（Windows 默认 CRLF；旧记事本还会加 BOM）→ 该章摘要解析返回 null：长程记忆注入里整章消失（只剩标题行或干脆没有），一致性审计拿不到该章在场人物/未回收线索/未兑现承诺，审计结论偏松。全程无提示，用户只会觉得「模型忘了前面写过什么」。
- **完整使用路径**：结算后写摘要（LF）→ 用户外部编辑器另存 → 后续章节组装长程记忆 `parseChapterDigest` 返回 null → 该章被跳过；一致性审计同一入口同一结果。
- **影响**：剧情记忆是跨章连续性的基础输入；单章摘要在 CRLF 后静默丢失会直接削弱后文对前文的承接，且因为「没有报错」而极难定位。属 AR47 同族（用户可编辑 Markdown 的 LF-only 边界），本轮补上最后一处运行时读取点。
- **修复**：边界改用 `shared/frontmatter#FRONTMATTER_BLOCK_PATTERN`（容忍 BOM / CRLF / 闭合行尾随空格），与 AR47 `写作配置.md`、AR33 向导检查同一真源。
- **回归测试**：新增 `tests/unit/engine/chapter-digest-crlf.test.ts` 6 条（LF 基准、CRLF、BOM、BOM+CRLF、正文含三横线不截断 frontmatter、无 frontmatter 仍返回 null）；旧实现 **4 failed / 2 passed**，修复后 6 passed，含既有摘要套件 2 文件 12 passed。

### 73（P1）跨卷状态快照用未消毒的卷名拼文件名——路径逃逸 / Windows 非法字符 / 超长名写盘失败

- **位置**：`engine/cross-volume-snapshot-service.ts#generateCrossVolumeSnapshot`（`:141`，旧 `const snapshotPath = \`${pjControlDir(project)}/${volumeName}_状态快照.md\``）；入口 `engine/agent/harness/host-tools.ts:2334` 的 `generate_cross_volume_snapshot` 工具；同形态另两处 `engine/cross-volume-integration.ts:122`（写）与 `:142`（读）。
- **复现**：Agent 工作台调 `generate_cross_volume_snapshot({ volume: '第1卷/上' })`（或用户把分卷大纲的卷名写成 `**卷名**：《第1卷: 试炼》`）→ `parseVolumeNumberFromText` 解析出 1、校验通过 → 用原始卷名拼路径：
  - 含 `/`：写到 `04-项目总控/第1卷/上_状态快照.md` 这个不存在的子目录（写盘失败或落错位置）；
  - 含 `:`/`?`/`*`：Windows 直接写失败；
  - 超长中文：623 字节的文件名超过 255 字节段限制。
  三种情况都让快照生成失败或落到错误位置，而下游 `getSnapshotContext` 按同一原始卷名读，永远读不到。
- **完整使用路径**：Agent 工具 / 工作台跨卷按钮 → `generateCrossVolumeSnapshot(app, project, volumeName)` → 卷号校验通过 → 拼快照路径 → 写 `_状态快照.md`；`CrossVolumeIntegrator.generateSnapshot` / `getSnapshotContext` 是同一文件的另一对读写入口。
- **影响**：跨卷快照是上卷→下卷的上下文承接载体（人物状态/未揭示伏笔/时间线）；写不出来或写到错位置会让下卷失去承接，用户只看到「生成失败」或「快照为空」。属边界条件（特殊字符/超长）类真实缺陷，与 AR53 的 `move_file` 同属「未消毒名字直接进路径」。
- **修复**：`generateCrossVolumeSnapshot` 改用 `sanitizeName(volumeName)`；`cross-volume-integration` 抽出 `snapshotFileName(volumeName)` 供写（`generateSnapshot`）与读（`getSnapshotContext`）共用，避免读写规则漂移。
- **回归测试**：新增 `tests/unit/engine/cross-volume-snapshot-filename.test.ts` 6 条（普通卷名基准、含 `/` 不产生子目录、含 Windows 非法字符不落非法名、超长名截断后 ≤255 字节、无数字卷名仍返回 `invalid-volume` 的既有校验回归、`CrossVolumeIntegrator` 写后立刻读回成功）；旧实现 **3 failed / 2 passed**，修复后 6 passed，含既有 `cross-volume-integrator.test.ts` 共 2 文件 11 passed。

### 74（P2）同人设定文件名消毒不完整——控制字符 / Windows 保留设备名 / 超长名写盘失败

- **位置**：`ui/full-writer/fanfic-settings-utils.ts#sanitizeFilePart`（旧 `:303`，只去 `\ / : * ? " < > |`）、`#fanficSettingsFileName`（`:79`）；消费方 `ui/add-fanfic-setting-modal.ts:639`（生成草稿与知识库拆解两条入口都落同一个路径）、`#getFanficSettingsPath`、`#extractFanficWorkName`。
- **复现**：同人设定弹窗 → 作品名从网页/文件粘贴（可能带不可见控制字符）或填 `CON`、或填 90 个汉字（270 字节）→ 点「知识库拆解素材→生成草稿」→ `fanficSettingsFileName(workName)` 得到含控制字符 / 保留设备名 / 超 255 字节的文件名 → `saveFanficSettingFile` 写盘失败，界面只报「保存失败」。
- **完整使用路径**：`ui/add-fanfic-setting-modal.ts` 的 `generateFanficSetting` / `generateFromKnowledgeAndVerify` → `${targetDir}/${fanficSettingsFileName(workName)}` → `saveFanficSettingFile`；另一条 `getFanficSettingsPath(project, content)` → `extractFanficWorkName` → `fanficSettingsFileName`。
- **影响**：同人创作的第一步就是填作品名并生成设定；名字里恰好带控制字符（复制粘贴常见）或超长（长书名）会让整个生成流程在最后一步失败且无法自查。属边界条件维度，与 AR53/AR55 同属「名字直接进路径」族的最后一处（其余路径拼接点已复核为数字生成或已消毒）。
- **修复**：改用 `shared/paths#sanitizeName`。空名/纯非法字符保留「同人设定」标签（用原始输入判定是否有可用字符，不依赖 `sanitizeName` 的占位文案），标签从既有 `FANFIC_TEMPLATE_NAME` 派生以避免新增 UI 中文字面量。`sanitizeFilePart` 仍保留给 `extractFanficWorkName`（那里只要可读显示名，不该被截断/加哈希）。
- **回归测试**：新增 `tests/unit/ui/fanfic-settings-filename.test.ts` 7 条（普通名、Windows 非法字符、控制字符、`CON`/`NUL`/`AUX`/`COM1`/`LPT1`/`con` 六个保留名、600 字节超长名 ≤255 字节、超长名稳定、空名回退）；旧实现 **3 failed / 4 passed**，修复后 7 passed，含既有 `fanfic-settings-utils.test.ts` 共 22 passed。

### 75（P1）关闭协同写作视图未冲刷场景大纲待保存编辑——1 秒内关窗口直接丢

- **位置**：`ui/full-writer/scene-outline-controller.ts#markDirty`（`:987-1001`，1 秒防抖 `saveTimer`）、`#loadScenes`（`:893-903`，切章时有冲刷）；`ui/co-writing-view.ts#performClose`（`:530-585`，清理了多项但漏了场景大纲）。
- **复现**：协同写作 → 场景大纲面板 → 修改任一场景卡字段（触发 `markDirty`，磁盘仍是旧内容）→ 1 秒内关闭视图 → `performClose` 走完一堆清理但没有冲刷控制器 → `saveTimer` 被丢弃，编辑从未落盘，界面无任何提示。
- **完整使用路径**：鼠标点场景卡字段 → `oninput` → `markDirty()` 设 `isDirty` + 捕获 `pendingSaveTarget` + 启动 `setTimeout(1s)` → 用户点关闭/Esc → `onClose` → `performClose`（清 dashboard 定时器、预览定时器、metrics/suggest AbortController、emitter、子组件，`await saveBody(false)`）→ **没有 sceneOutlineController 的冲刷** → 定时器随对象丢弃。
- **影响**：场景细纲是「一键成文」的输入之一；静默丢失会让后续生成的正文与该次编辑不一致，而用户以为已保存（面板没有任何未保存指示）。同文件 `loadScenes` 已实现切章冲刷，证明这是遗漏而非设计。
- **修复**：新增 `flushPendingSave(): Promise<boolean>`（清定时器 → `isDirty` 则 `saveScenes()`）；`loadScenes` 复用；`performClose` 在正文保存之后调用，异常静默记录（视图正在关闭，不阻断其余清理）。
- **回归测试**：新增 `tests/unit/ui/scene-outline-flush-on-close.test.ts` 5 条（方法存在、无脏数据不写盘、有定时器 + 脏数据立即写盘、flush 后定时器清空、写盘失败返回 false 但仍清定时器）；旧实现 **5 failed**，修复后 5 passed。

### 76（P1）三个质量引擎的 frontmatter 剥离不认 BOM——字数虚高，短稿被当成完稿评分

- **位置**：`engine/plot-completion-engine.ts#evaluate`（`:163`，`/^---\n[\s\S]*?\n---\n?/`）；`engine/quality/quality-score-engine.ts#cleanText`（`:1769`，`\r?\n` 但不认 BOM）；`engine/quality/deviation-detector.ts#cleanText`（`:1627`，同上）。
- **复现**：把一章正文另存为 UTF-8 带 BOM（记事本默认行为之一），正文只有 18 字、frontmatter 约 40 字：`wordCount` 返回 129（BOM）或 136（BOM+CRLF），越过 `PLOT_COMPLETION_MIN_EVALUABLE_CHARS = 50` 的「不可评估」门槛，进入正常评分。纯 CRLF 文件在 `plot-completion-engine` 上同样触发（该处闭合行只认 LF）。面板 B 的完成度/字数随之失真，质量评分与偏离检测把 frontmatter 里的 `title:`/`status:` 也当成正文特征参与统计。
- **完整使用路径**：协同写作 → 面板 B（`ui/monitor-panel-b.ts#updateCompletion` 收 `currentChapterText`）→ 防抖 → `runCompletionEval` / `runQualityEval` / `runDivergenceEval` → 三个引擎各自的 `cleanText`；面板 B 也用于「按磁盘正文重算」，此时文本直接来自带编码标记的文件内容。
- **影响**：这是「短稿硬门禁」的对偶面——正文完成门禁靠字数拦短稿，而这些统计引擎的字数被 frontmatter 抬高后，**面板会告诉用户「这一章完成度不错」**，与真实的 18 字正文严重不符；偏离检测同理（frontmatter 字段被当正文特征）。属 AR47/AR54/AR56 同族（用户可编辑 Markdown 的 LF-only/BOM 边界）在质量统计侧的最后一处。
- **修复**：三处统一改用 `shared/frontmatter#extractFrontmatterBlock`，与项目里其它 frontmatter 边界判定同一真源。
- **回归测试**：新增 `tests/unit/engine/plot-completion-bom-frontmatter.test.ts` 10 条（LF/CRLF/BOM/BOM+CRLF 的 wordCount、「短稿不得越过门槛」两种编码、无 frontmatter 回归、`QualityScoreEngine` 三条）；旧实现 **5 failed / 2 passed**，修复后 10 passed，含既有质量引擎套件共 3 文件 168 passed。

### 77（P2）旧格式章节文件迁移的 frontmatter 只认 LF——CRLF/BOM 文件丢标题与类型标签

- **位置**：`engine/chapter-utils.ts#migrateLegacyFile`（旧 `:141` 读 `tags` 推断类型、旧 `:177` 读 `标题` 生成文件名）；调用方 `#normalizeChapterFiles`（`:232`）← `#getChapterFileAsync`（`:250`）与 `ui/states/chapter-state-manager.ts#restoreChapterState`（`:136`）。
- **复现**：早期用记事本建的旧章节文件（文件名不含类型词，如 `旧稿.md`，正文带 `---\ntags:\n  - 正文\n标题: 试炼\n---`），另存后是 CRLF（或带 BOM）。打开该项目 / 该章时 `normalizeChapterFiles` 触发迁移：两处 LF-only 正则都匹配不到 → `tags` 读不到，类型退化到内容关键词兜底（正文里出现「字数」就被判成正文、出现「核心冲突」就被判成大纲摘要）；`标题` 读不到 → 新文件名退化为 `第1章_正文.md`，`_试炼_` 段丢失。
- **完整使用路径**：打开旧项目 → `ChapterStateManager.restoreChapterState(chapDir)` → `normalizeChapterFiles` → `detectLegacyFiles` 捞出文件名不含类型词的文件 → `migrateLegacyFile` → 读 frontmatter 推断类型与标题 → `getChapterFileName(chapterName, 标题_类型)` → `fs.rename`。
- **影响**：迁移是**一次性且不可逆**的（原名被 rename 覆盖），标题丢失后用户只能从正文里回想原章节名；类型误判会把大纲摘要当成正文，导致「正文步骤已完成/未完成」判断错位。属 AR47/AR54/AR56/AR58 同族（用户可编辑 Markdown 的 LF-only/BOM 边界）在迁移路径上的最后一处。
- **修复**：两处改用 `shared/frontmatter#extractFrontmatterBlock`，并把 `inner` 归一化为 LF 后做逐行匹配（边界模式保留文件原行尾）。
- **回归测试**：新增 `tests/unit/engine/chapter-utils-migrate-crlf.test.ts` 6 条（LF 基准、CRLF/BOM/BOM+CRLF 新文件名带标题、CRLF 的 tags 优先于关键词兜底、无 frontmatter 回归）；旧实现 **4 failed / 2 passed**，修复后 6 passed，含既有 `chapter-utils.test.ts` 共 28 passed。

### 78（P2）工作台模型选择弹层对键盘/读屏不可用——键盘用户无法切换模型

- **位置**：`ui/model-picker-popover.ts#renderRootPane`（供应商头 `:243`、模型行 `:255`）、`#renderProviderPane`（返回 `:296`、供应商行 `:308`、管理模型 `:313`）；根容器 `:77`、定位回调 `:108-127`。
- **复现**：`Ctrl+P` 打开「Agent 创作工作台」→ Tab 到输入条 `🔌 模型` 按钮（真实 button）→ Enter 打开弹层 → 再按 Tab 无法停在任何模型/供应商选项（它们是 div），Enter/Space 无反应；读屏器读不到弹层名称与选项角色。
- **完整使用路径**：`ui/agent-workbench-view.ts#renderCenter` 创建 `modelBadgeEl` 按钮（`:686`）→ click → `openModelPickerPopover`（`:692`）→ `renderRootPane` / `renderProviderPane` 用 `createDiv` + click 构建选项。
- **影响**：纯键盘用户（无鼠标 / 键盘优先）在工作台无法切换 API 供应商与模型、无法调思考强度；读屏器用户得不到可操作语义。对照 `ui/co-writing/model-picker-modal.ts` 的同类选择器早已用 `role="button"` + `tabindex="0"` + Enter/Space，弹层是遗漏。
- **修复**：模块内新增 `makeActivatable(el, onActivate)`（role=button + tabindex=0 + click + Enter/Space）接到五处可点击项；根容器补 `role="dialog"` + `aria-label`（`agentWorkbench.model.pickerAria`）；定位 rAF 恢复可见后聚焦首项；关闭（Escape/选中）回焦触发器，点外部关闭不回焦；样式补 `:focus-visible` 描边。
- **回归测试**：新增 `tests/unit/ui/model-picker-popover.test.ts` 4 条（dialog 语义 + 选项可聚焦 + 焦点进入首项、模型行 Enter 等价点击、供应商头 Enter 切面板、Escape 关闭回焦）；旧实现 **4 failed / 0 passed**（`git show HEAD` 换回旧文件实跑），修复后 4 passed。

### 79（P2）工作台项目导航对键盘/读屏不可用——无法切换项目/折叠分组

- **位置**：`ui/agent-workbench-view.ts#refreshProjectList`（分组折叠头 `:575-600`、项目卡 `:603-620`、fallback 卡 `:627-634`）、`#renderCenter`（输入条 chip `:693-696`）、`#openProjectChipMenu`（`:990-1034`）。同文件阶段行 `:483-497` 是已有的正确范式（div 上补 role/tabindex/Enter）。
- **复现**：`Ctrl+P` → 「🤖 对话引导（新建/继续项目）」→ Enter 打开 Agent 创作工作台（或点左侧 ribbon `小说工坊 · Agent 创作工作台`）→ 从左栏开始 Tab：头部「新会话」「折叠」是真实 button，能停住；继续 Tab 直接越过分组头与项目卡（它们是 `createDiv` + `click`，无 role/tabindex），Enter/Space 无反应；读屏器只当普通文本读。输入条项目 chip 同样 Tab 不到；即使补上键盘，`openProjectChipMenu` 走 `Menu.showAtMouseEvent(event)`，键盘事件 `clientX/Y=0`，菜单开到窗口左上角 `(0,0)`，远离 chip 且可能被边缘裁切。
- **完整使用路径**：`AgentWorkbenchView.onOpen` → 左栏渲染 `refreshProjectList`（`:546`）构建分组头/卡片；`renderCenter`（`:687`）构建 chip → `openProjectChipMenu`（`:990`）→ `Menu.showAtMouseEvent`（旧 `:1010`）。
- **影响**：纯键盘/读屏用户在工作台无法通过左栏或 chip 切换项目、无法折叠分组；项目导航整块不可用，只能绕道输入框手打「我要操作项目…」。这是 AR60 修完模型弹层后，同一可访问性维度里剩下的最大缺口。
- **修复**：`makeActivatable` 从 `ui/model-picker-popover.ts` 抽到 `ui/components/activatable.ts` 共用（不复制第二套），签名扩为 `onActivate(ev)`；分组头 role=button/tabindex=0/Enter+Space/`aria-expanded`（切换时同步）、chevron `aria-hidden`；项目卡与 fallback 卡 role=button/tabindex=0/Enter+Space、活动项 `aria-current=true`、`aria-label`（`project.cardAria`）；chip role=button/tabindex=0/Enter+Space/`aria-haspopup=menu`/`aria-label`（`project.chipAria`，随当前项目刷新）；菜单定位：真实指针点击（`detail>0`）仍 `showAtMouseEvent`，键盘与读屏合成 click（`detail=0`）改 `showAtPosition` 锚定 chip 下方并传宿主 document（popout 安全）；样式补 `:focus-visible` 描边。
- **回归测试**：新增 `tests/unit/ui/agent-workbench-nav.test.ts` 5 条（分组头/卡片可聚焦 + Enter/Space 等价点击、分组头折叠与 aria-expanded 同步、chip Enter 菜单锚定 chip 非 (0,0)、读屏合成 click 同样锚定、鼠标点击仍跟随指针）；旧实现 **4 failed / 1 passed**（鼠标守卫在旧实现本就通过；`git show HEAD` 换回旧视图实跑），修复后 5 passed，含 AR60 弹层 4 条共 9 passed。

### 80（P2）真实按钮触发的原生菜单在键盘激活时开到 (0,0)

- **位置**：`ui/manage-providers-modal.ts` 供应商「⋯」更多操作（旧 `:249`）、`ui/settings/api-section.ts` 供应商「⋯」（旧 `:510`）、`ui/model-quick-switcher.ts` 快速切换按钮（旧 `:261/:274`，两级菜单）、`ui/full-writer/title-bar-controller.ts`「⚙️ 设置」按钮（旧 `:163` → `ui/full-writer/settings-menu.ts:83`）、`ui/full-writer/project-selector-controller.ts` 项目卡「⋯」（旧 `:583`）。工作台项目 chip 已在 AR61 单独判定过同类逻辑，本轮抽成共享助手。
- **复现**：键盘 Tab 到上述任一真实 `<button>` → Enter/Space：浏览器合成 `click` 的 `detail=0`、`clientX/Y=0`，旧实现直接 `Menu.showAtMouseEvent(evt)` → 菜单在窗口左上角 `(0,0)` 打开，远离触发按钮且可能被边缘裁切；鼠标点击则正常跟随指针。
- **完整使用路径**：按钮 click 回调 → 构建 `Menu` → `showAtMouseEvent(evt)`。全部触发元素都是真实 `<button>`，所以不是「按钮不可达」，而是「可达但菜单跑位」。
- **影响**：纯键盘/读屏用户在每个经菜单展开的操作入口（切换/删除供应商、切换模型、打开设置分区、项目卡更多操作）都会看到菜单出现在左上角；鼠标用户无影响。与 AR60/AR61 同族：原生 Menu 定位假设事件带指针坐标。
- **修复**：新增 `ui/components/menu-anchor.ts#showMenuAtEvent(menu, ev, anchor)`：仅真实指针点击（`ev.type==='click' && ev.detail>0`）走 `showAtMouseEvent`；键盘/读屏合成 click（`detail=0`）与无事件时用 `showAtPosition(anchorRect.left, bottom)` 并传宿主 document（popout 安全）。上述 6 个入口统一接入，工作台 chip 的 inline 判断改为调用共享助手（AR61 行为不变）。
- **回归测试**：新增 `tests/unit/ui/menu-anchor.test.ts` 10 条（助手 3 条：指针跟随 / 键盘锚定 / 无事件 + popout document；接线 7 条）；扩展 `api-section-dom.test.ts`（键盘激活「⋯」锚定按钮）与 `model-quick-switcher.test.ts`（键盘激活切换按钮锚定）各 1 条。旧实现换回实跑 **9 failed**（2 条行为 + 7 条接线；助手 3 条新单测通过），修复后目标 5 文件 44 passed。

### 81（P2）工作台项目卡键盘激活后重建列表丢失焦点

- **位置**：`ui/agent-workbench-view.ts#refreshProjectList`（`:561-569` 重建前记录焦点、`:620`/`:638` 卡片 `data-project`、`:651-656` 重建后回焦）。
- **复现**：AR61 后项目卡可 Tab/Enter。Enter 选中项目 → `setActiveProject` 完成后 `refreshProjectList` 清空重建卡片 → 被聚焦的旧卡片已从 DOM 移除，焦点落到 `document.body`；再按 Tab 从页面顶部重新开始，读屏器失去列表上下文。连续切换两个项目时最明显。
- **完整使用路径**：`Ctrl+P` →「🤖 对话引导」→ 工作台左栏 Tab 到项目卡 → Enter → `setActiveProject`（`:651`）→ `boot` → `refreshProjectList`（`:546`）→ `empty()` + 重建。
- **影响**：纯键盘/读屏用户每次切换项目后丢失导航位置，需要在整页重新 Tab 才能回到项目列表；虽不阻断功能，但属 WCAG 2.4.3 焦点顺序问题。
- **修复**：项目卡补 `data-project`；`refreshProjectList` 重建前读取 `ownerDocument.activeElement`，判断它是否落在某张项目卡上并取出项目路径；重建后按 `data-project` 找到新卡片 `focus()`。焦点不在列表内时不动，避免抢走用户正在编辑的输入框焦点。
- **回归测试**：`tests/unit/ui/agent-workbench-nav.test.ts` +2（重渲染回焦同一项目卡、列表外焦点不被抢）；旧实现重渲染后 0 次回焦（**1 failed**），修复后通过。

### 82（P3）章节选择行 Shift+F10 右键菜单开到 (0,0)

- **位置**：`ui/full-writer/project-selector-controller.ts#showAllChapters` 章节行 `item`（`:1051` 创建真实 `<button>`、`:1075` 绑定 `oncontextmenu`、旧 `:1122` 直接 `showAtMouseEvent(ev)`）；共享定位助手 `ui/components/menu-anchor.ts:34-43`。
- **复现**：项目与章节选择页 → 打开章节列表弹窗 → Tab 到某章节按钮 → 按 Shift+F10（或 Windows 菜单键）：Chromium 在聚焦元素上派发 `contextmenu`，`clientX/Y=0`，旧实现把「场景确认/大纲树/批量创建/后续续写」菜单开到窗口左上角；鼠标右键则正常跟随指针。
- **影响**：键盘用户虽能打开章节更多操作，但菜单出现在左上角、远离当前行，可能被窗口边缘裁切；与 AR62 缺陷 80 同族，只是事件是 `contextmenu` 而非 `click`。
- **修复**：`showMenuAtEvent` 增加 `contextmenu` 分支——鼠标右键（带 `clientX/Y`）仍 `showAtMouseEvent`，键盘右键（坐标 0）锚定触发元素下方；章节行菜单接入助手。
- **回归测试**：`tests/unit/ui/menu-anchor.test.ts` +3（鼠标右键跟随指针、Shift+F10 锚定元素、章节行接线）；旧实现 **2 failed**（鼠标右键跟随 + 接线；键盘锚定在旧实现因「非 click 一律锚定」偶然通过），修复后通过。

### 83（P2）封面选择取消后 60 秒内再点「换封面」无响应

- **位置**：`ui/full-writer/cover-picker-controller.ts#openCoverPicker`（防重入 `_coverPickerActive`、`input.onchange`、60 秒 cleanupTimer）。
- **复现**：全写工作台 → 选中项目 → 点封面区 → 系统文件对话框 → 点取消 → 60 秒内再点封面：不再弹选择器、无任何提示；超过 60 秒兜底定时器后才恢复。
- **完整使用路径**：`ProjectSelectorController` 渲染 `coverArea`（`onclick` → `getCoverPicker().openCoverPicker`）→ 隐藏 `<input type=file>` → `input.click()` → 用户在系统对话框取消。
- **影响**：用户会认为「换封面点不动/坏了」，60 秒内无法重试且无错误提示；鼠标用户即可触发（该封面区本身仍是 div+click，键盘不可达，另有候选）。
- **修复**：`input` 增加 `cancel` 监听（Chromium 取消文件对话框时派发、不触发 change）：清兜底定时器、移除 input、立即解除 `_coverPickerActive`；60 秒兜底保留，兼容无 cancel 事件的旧环境。
- **回归测试**：新增 `tests/unit/ui/cover-picker-cancel.test.ts` 1 条（cancel 后 active=false、input 清零、再次点击创建新 input 且防重入仍生效）；旧实现 **1 failed**（active 仍 true、第二次点击被忽略），修复后通过；`tests/unit/ui/support/fake-dom.ts` 补原生 `click()` 语义。
- **运行时验证**：真实 Obsidian 1.15.1 / 插件 4.98.0 的全写工作台点击封面 → 派发 cancel → `_coverPickerActive=false`、input 0；再点创建新 input；`dev:errors` / `dev:console level=error` 无错误。过程中发现 `obsidian plugin:reload` 不替换已打开视图的旧闭包，改 `disablePlugin` + `enablePluginAndSave` 强重载后复验（已补入 AGENTS 规矩）。限制：系统文件对话框的用户取消未自动化，本次用 Chromium 标准 `cancel` 事件路径验证。

### 84（P2）新建项目「作品信息.md」不填表单内容且继承模板旧开始日期

- **位置**：`ui/services/project-create-service.ts#createLongNovelProject`（表单值只写 `.project`，作品信息靠模板复制）。
- **复现**：新建长篇小说，填书名/题材/项目描述后创建。打开 `项目/作品信息.md`：简介/主角/类型/目标字数全空；开始日期是全局模板 `元文件/作品信息.md` 里的旧值（真实事故：2026-12-06 创建显示 2026-06-27）。
- **影响**：用户可见的身份文件与表单不一致；日期错误会让写作统计/进度判断的起点失真；用户需手工再填一遍。
- **修复**：新增 `fillProjectInfo()`——只填仍为空的字段（不覆盖用户/模板已有内容），开始日期改为本地今天；字段标签与路径下沉到 `shared/paths.ts`（`PROJECT_INFO_FIELDS` / `pjProjectInfoFile` / `PROJECT_INFO_FILE`），避免在 UI 层堆解析键。
- **回归测试**：`tests/unit/ui/project-info-fill.test.ts` 3 条（填空、不覆盖、无文件时创建）。
- **运行时验证**：真实新建 6 个项目，最终项目 `作品信息.md` = 简介/类型/目标字数已填 + 开始日期 2026-12-06。

### 85（P2）空模板世界观被判「已找到」，失败后误报「请检查 API 配置」

- **位置**：`ui/plan-book-modal.ts#loadContextPreview`（旧实现 `abstractFile instanceof TFile` 即算已找到）；`engine/ai-outline-generator.ts` 的兜底错误文案。
- **复现**：全新项目 → AI 全书规划：上下文面板显示「世界观总览 — ✅ 已找到」，实际文件是空模板；点「生成全书规划」，AI 拿到空世界观，重试耗尽后提示「各卷均未生成有效内容，请检查 API 配置后重试」。
- **影响**：用户被引导去反复检查密钥/网络，真正原因（世界观没填 + 输出不满足大纲契约）被掩盖。
- **修复**：新增 `hasFilledFields(content, template)`，与内置模板逐字段比对；空模板显示「⚠️ 存在但未填写」。大纲兜底错误改为如实说明「模型已响应，但输出缺少章节分配表/必填字段，请补世界观或换模型，这不是密钥或网络问题」。
- **回归测试**：`tests/unit/ui/plan-book-context-status.test.ts` 4 条。
- **运行时验证**：真实规划弹窗对空模板显示「⚠️ 存在但未填写」。

### 86（P1）maxOutput 高于服务端上限导致正文写作全链路 HTTP 400

- **位置**：`engine/ai-api-client.ts`（`resolveMaxOutput` 采用用户配置值；错误分支把 400 直接返回）。
- **复现**：自定义供应商配 `maxOutput=131072`，服务端只接受 `[1, 65536]`。点「逐步完成」→ 执行日志反复 `请求失败（HTTP 400）：field MaxTokens invalid, should be in [1, 65536]`，上下文加载之后的步骤全部失败。
- **影响**：整本书写不下去，而提示只有「检查 API 地址、密钥、模型名与输出上限」，普通用户很难定位到「输出上限超了服务端硬限制」。
- **修复**：`!response.ok` 分支新增 `extractServerMaxTokensLimit(errorText)`：识别 `[1, 65536]` / `at most N` 等服务端上限表述，降档并以新上限重试一次（只重试一次，避免死循环；其余 400 维持快速失败）。同时修正 `maxApiRetries=0` 时一次请求都不发的问题（语义是「失败后重试次数」，至少发 1 次）。
- **回归测试**：`tests/unit/engine/ai-max-tokens-server-limit.test.ts` 2 条（超上限第二次 65536 成功；非参数越界不重试）。
- **运行时验证**：修复前后同一条链路对比——修复前 0/8 卡在上下文加载并 400；修复后真实推进到 5/8（上下文加载 → 情节蒸馏 → 大纲摘要 2093 字 → Scene 展开 → 正文生成），无 400、无开发者错误。

### 87（P1）人物批量生成一次请求 5 张卡必被截断，失败后结果页无原因

- **位置**：`ui/generate-character-modal.ts`（一次性调用 `generateCharacters`，无分批）、`parseCharacters` 完整性校验。
- **复现**：向导 → 实体生成 → 人物「生成」，数量默认 5 → 约 10 分钟后结果页显示「📋 生成结果管理 0 待保存 / 💾 保存 0 个人物」。
- **影响**：AI 已消耗大量时间与额度，用户拿不到任何人物，也看不到原因（只有一条已消失的 notice）。每张卡要求 18 个 YAML 字段 + 3 个嵌套组 + 7 个正文分节，5 张卡单次输出必然超上限。
- **修复**：按 `BATCH_SIZE=2` 分批生成并逐批合并，单批失败只提示该批，进度显示「第 N/M 批」；全部被丢弃时结果页给出原因清单、可展开的 AI 原始输出与「降低数量重试」建议。
- **回归测试**：`tests/unit/ui/character-batch-generation.test.ts` 4 条。
- **运行时验证**：真实界面显示「正在生成第 1/3 批（本批 2 个）」，分批生效。

### 88（P2）SenseNova 6.7/6.8 未登记超时，走默认 120 秒必然超时

- **位置**：`shared/thresholds.ts#MODEL_TIMEOUT_MAP`。
- **复现**：用 `sensenova-6.8-flash-lite` 生成 2 张完整人物卡，实测 400 秒以上；120 秒即超时，提示「请求超时（结果未知，已停止自动重试以避免重复计费）」。
- **影响**：长输出任务在这类未登记模型上必然失败，且「结果未知」让用户不敢重试。
- **修复**：为 `sensenova-6.7` / `sensenova-6.8` 登记 300 秒；未知模型仍走默认值。
- **回归测试**：`tests/unit/shared/model-timeout-sensenova.test.ts` 4 条。

### 89（P1，已修）AI 全书规划长时间停在 Phase 1 且无法取消

- **位置**：`ui/plan-book-modal.ts`（调 `generateOutline` 不传取消信号）、`engine/ai-outline-generator.ts`（蓝图/逐卷/单卷的 `callAI` 均无 `signal`）。
- **复现**：真实点击「🚀 生成全书规划」（世界观 11,380 字、3 卷）→ 571 秒后仍显示「Phase 1: 正在规划全局结构」，分卷大纲文件仍是空模板；关闭弹窗后后台请求继续跑、继续计费，用户只能干等。
- **影响**：界面与后台脱节，用户既不知道在跑还是卡死，也无法安全取消；由于全书规划是批量建章前置，向导整体停住。
- **修复**：`generateOutline` / `generateBlueprintWithQualityControl` / `generateGlobalBlueprint` / `generateVolumeWithQualityControl` / `callVolumeOutline` / `generateVolumeOutline` 全部接受并透传 `AbortSignal`，每个阶段开始前检查是否已取消；`PlanBookModal` 每次生成创建新 `AbortController`，`onClose` 立即 `abort()`；进度 Notice 每 10 秒刷新「已等待 N 秒；关闭弹窗可取消」。
- **回归测试**：新增 `tests/unit/engine/outline-cancel-signal.test.ts` 3 条（已中止 signal 不发起 AI 调用；生成中被中止不再继续；弹窗关闭中止与 signal 透传接线）。
- **运行时验证**：真实点击生成 → 出现「已等待 20 秒；关闭弹窗可取消」→ 关闭弹窗 6 秒内出现「已取消生成（用户中止）」，后台停止；顺带修掉文案前缀重复（`⏳ ⏳ Phase 1`）。**剩余**：Phase 1 本身在长上下文下仍可能很慢，后续可考虑把全书规划拆成按卷请求以进一步缩短单次耗时。


### 90（P1，已修）蓝图输出预算沿用全局 maxOutput，单次请求 300 秒不返回

- **位置**：`engine/ai-outline-generator.ts#generateGlobalBlueprint`。
- **复现**：`maxOutput` 配 131072（超过服务端 65536 后由链路上的降档重试兜住），但蓝图 JSON 请求输出预算仍是 131072；实测单次 300 秒超时，全书规划永远停在 Phase 1。对照：简单调用 1.5 秒、2k 提示词 + JSON 输出 51 秒。
- **修复**：新增 `OUTLINE_BLUEPRINT_MAX_OUTPUT_TOKENS = 4096`，蓝图请求取 `Math.min(用户配置, 4096)`。
- **回归测试**：`tests/unit/engine/outline-blueprint-budget.test.ts` 2 条。
- **运行时验证**：修复后蓝图 **20.7 秒**返回，完整规划产出 3 卷分卷大纲（约 85KB，含章节范围与 134 行章节表）。

### 91（P1，已修）正文生成输出预算沿用供应商上限，8 分钟超时写不出正文

- **位置**：`engine/step-runner.ts`（`stepMaxOutput = taskConfig.maxOutput`）。
- **复现**：供应商 `maxOutput=131072` 时，正文步骤申请 131072 token 输出；`prompt-ledger` 记录输入 ~47,600 token（system 5,913 + user 32,679 字），8 分钟后步骤超时中止，正文文件停在 287 字节模板。
- **影响**：慢模型（SenseNova flash 类）在该预算下单次请求无法完成，正文写不出来；131072 的输出预留还把输入预算压到 130K，进一步拖慢。
- **修复**：新增 `BODY_STEP_MAX_OUTPUT_TOKENS = 12_000`，仅对 `bodyGeneration` / `fix` / `finalFix` 取 `Math.min(taskConfig.maxOutput, 12000)`；规划与分析仍走共享预算契约（不破坏既有「均衡档输出用满模型上限」的测试）。
- **回归测试**：`tests/unit/ui/ar70-budget-and-finish-refresh.test.ts` 2 条（常量存在、仅正文类步骤收敛）；既有 `task-budget-engine.test.ts` 无回归（28 条通过）。
- **运行时验证**：修复后同一章正文从 **287 字节 → 5,323 字符（word_count 5,177）**，4 分钟内完成（此前 8 分钟超时），内容为连续可读正文。

### 92（P2，已修）步骤超时/取消后底部状态栏不刷新

- **位置**：`ui/full-writer/chapter-orchestrator.ts#finish`、`ui/full-writer-view.ts` 的编排器依赖。
- **复现**：正文生成 8 分钟超时中止后，执行日志已出现 `run-error` → `step-cancelled` → 「已取消，结果未保存」，但底部仍显示「进度: 5/8 | 当前步骤: ✍️ 正文生成」，用户误以为仍在运行。
- **修复**：编排器新增可选 `onRunFinished` 回调并在 `finish()` 中触发（含 try/catch 防止刷新失败影响结果返回）；宿主接到后隐藏运行条、用 `calcResumeStepIndex(stepCompleted)` 重算当前步骤索引，再 `refreshProductionStage()` + `renderTabContent()`。
- **回归测试**：同一测试文件 2 条（编排器暴露并在 finish 触发、宿主接线三件套）。

### 93（P1，已修）成稿导出提示「已导出」但桌面端文件未落盘

- **位置**：`ui/export-manuscript-modal.ts`（两处导出调用未传 `preferVault`）、`shared/export-file.ts#downloadBlob`。
- **复现**：桌面端导出 EPUB（或 TXT/MD）→ 界面提示「✅ 已导出 400 章 / 4364 字」，但系统下载目录与 vault 内都找不到文件。
- **影响**：用户以为成稿已导出，实际拿不到文件（`downloadBlob` 无条件返回 `ok:true`，不校验下载是否真的发生；Obsidian/Electron 下 `<a download>` 可能被静默丢弃）。
- **修复**：成稿导出两条路径（`exportBinaryFile` / `exportTextFile`）统一传 `preferVault: true`，写入 vault「导出文件」目录，并在 Notice 里给出完整路径。
- **回归测试**：`tests/unit/ui/ar71-export-prefer-vault.test.ts` 3 条。
- **运行时验证**：真实导出 EPUB → **371,878 字节**落盘 `导出文件/长篇小说_归墟执灯录-全稿-2026-12-05.epub`，魔数 `PK\x03\x04`（有效 EPUB）；Markdown 同时落盘 20,980 字节。

### 94（P2，已修）协同写作顶栏同时显示「未绑定章节」和实际章节

- **位置**：`ui/co-writing/layout-assembly.ts`（初始状态栏写死文本节点）、`ui/co-writing/dashboard-status.ts#renderStatusBar`。
- **复现**：从工作台打开协同写作 → 顶栏同一行同时出现「未绑定章节」和「📍 长篇小说/归墟执灯录 · 第1卷 · 第1章 · 字数 5175」。
- **影响**：状态自相矛盾，用户无法判断当前是否已绑定章节，也就不知道该不该先选章再生成。
- **修复**：初始状态栏不再写占位文本；`renderStatusBar` 首次写入前先 `empty()` 清掉残留裸文本节点（旧实现只更新 `firstElementChild`，文本节点不是元素，于是追加而非替换）。
- **回归测试**：`tests/unit/ui/ar72-cowrite-status-conflict.test.ts` 2 条。

### 95（P2，已修）角色识别把短语碎片当人物名

- **位置**：`engine/deconstructors/character-deconstructor.ts#isPlausibleName` / 对话归属正则。
- **复现**：对第 1 章正文（5,323 字）执行「识别当前章节角色」→ 候选里混入「他不知 / 在省着气 / 没有多 / 哑着嗓子 / 张了张 / 里拉出一」等碎片，占 20 个候选中的 16 个。
- **影响**：用户采纳后会创建大量垃圾人物卡；即使不采纳，也要逐条拒绝，噪音淹没真实候选（老仆、沈默）。
- **修复**：①对话归属正则要求动词后紧跟引号/冒号（`名字道：` / `名字说「`）；②`isPlausibleName` 增加两类形态判据——虚词/代词开头（他她它我你您这那在…）与含结构助词/体标记（着了的得地）。
- **回归测试**：`tests/unit/ui/ar72-name-candidate-noise.test.ts` 3 条；用真实第 1 章文本跑 `analyze` 只输出 `["老仆","沈默"]`。
- **运行时验证**：重建重载后干净重跑，界面只出现「老仆」「沈默」。

### 96（P2，已修）重复识别导致建议重复堆积

- **位置**：`engine/suggestion-manager.ts#addSuggestion`。
- **复现**：连续两次点「识别当前章节角色」，待审核从 64 条涨到 96 条，其中大半是同一批角色的副本；界面也没有批量清空入口。
- **影响**：审核列表越用越乱，用户需重复拒绝同一角色。
- **修复**：新增去重键（`type::目标名`，合并建议用 `source→target`）；已有同键 pending 建议时直接返回原 id，不再新增。
- **回归测试**：`tests/unit/engine/ar72-suggestion-dedupe.test.ts` 2 条。

### 97（P1，已修）跨项目切换后短篇/剧本命令被错误拦截

- **位置**：`ui/command-ui-executor.ts#executeCommand` 内的 `resolveProject()`。
- **复现**：先在工作台选中长篇项目（写入 workbench 上下文），再打开短篇项目的任意文件，执行「短篇故事核」→ 提示「仅适用于短篇小说项目；当前项目是长篇小说」，命令不执行。
- **影响**：短篇/剧本的一整套命令（故事核、分节大纲、场景圣经、分卷大纲、分镜）在跨项目切换后全部不可用，且提示信息与事实相反，用户会以为项目类型判定坏了。
- **修复**：`resolveProject()` 改为直接复用 `plugin.getActiveProject()` —— 它本身就是「活动文件优先 → 工作台上下文回退」，并对已删除项目做 `listProjectIds` 校验；旧实现把工作台上下文排在最前，且跳过了活动文件。
- **回归测试**：`tests/unit/ui/ar73-command-project-resolution.test.ts` 3 条。
- **运行时验证**：打开短篇项目文件后执行「短篇故事核」→ 弹窗正常打开并显示真实保存路径。

### 98（P2，已修）模式文档生成沿用全局 maxOutput，5 分钟等到超时

- **位置**：`engine/mode-doc-service.ts`（`maxTokens: plugin.settings.maxOutput || 4096`）。
- **复现**：短篇故事核点「🤖 AI 生成」并确认覆盖 → 按钮显示「生成中…」持续 5 分钟，最终只等到「请求超时（结果未知）」。
- **影响**：短篇/剧本的故事核、分节大纲、场景圣经、剧本大纲、分镜全部无法生成。
- **修复**：新增 `MODE_DOC_MAX_OUTPUT_TOKENS = 8192`（这类文档是结构化短文本，2-4k token 足够），请求取 `Math.min(用户配置, 8192)`。
- **回归测试**：`tests/unit/engine/ar73-mode-doc-budget.test.ts` 2 条。

### 99（P2，已修）AI 引擎未就绪时暴露原始英文异常

- **位置**：`engine/mode-doc-service.ts`（`plugin.aiEngine` 求值处）。
- **复现**：插件刚重载、AI 引擎尚未完成懒加载注册时点「生成」→ 提示「❌ AI 生成失败 [EngineRegistry] 引擎 "aiEngine" 未注册」。
- **影响**：用户看到的是内部引擎名与英文异常，不知道该等几秒重试，也不知道这与自己的操作无关；且 `EngineRegistry.get()` 在懒工厂失败后会把状态标记为 failed，后续调用直接抛同一条误导性错误。
- **修复**：把 `plugin.aiEngine` 取值收口到 `getAiEngine(plugin)`，失败时记录 warn 并返回可操作提示「AI 引擎尚未初始化完成（插件可能刚启用或正在重载），请稍等几秒后重试。」
- **附注**：`EngineRegistry.get()` 用「未注册」表达「懒工厂构造失败」属于错误信息失真，本轮只在调用点兜住；注册表层改进登记为候选。

### 100（P1，已修）模式文档生成不可取消，关窗后请求继续跑满 300 秒且继续计费

- **位置**：`ui/mode-document-modal.ts`（`generateWithAI` / `onClose`）、`engine/mode-doc-service.ts`（`generateModeDoc` 选项）。
- **复现**（真实 Obsidian + 真实 SenseNova API，剧本项目「春山渡」）：打开「🎭 场景圣经」→ 点「🤖 AI 生成」→「继续生成」。按钮显示静态「生成中…」，没有任何已等待时长，也没有取消入口；手动关闭弹窗后，在途请求不中止，继续占用到 300 秒超时并计入用量账本。
- **影响**：
  1. 用户无法判断是「卡死」还是「仍在生成」——实测场景圣经 67 秒、分集大纲 >150 秒，两段都只有一句不变的「生成中…」；
  2. 关窗不等于停止，等于「看不见地继续计费」；
  3. 叠加口令锁定时更糟：请求在 `resolveApiKey` 处弹出「🔑 输入加密口令」模态框（z=50），而生成按钮仍显示「生成中…」——用户看到的是永久卡死，实际是在等一个自己没注意到的口令框。
- **根因**：`generateWithAI` 没有把 `signal` 传进 `generateModeDoc`，`generateModeDoc` 选项里根本没有 `signal` 字段，`onClose` 也不 abort；`modeDocumentWriter` 早已支持 `signal` 且会透传给 `ai.callAI`，断链只在 UI↔service 这一层。
- **修复**：
  - `generateModeDoc` 选项新增 `signal?: AbortSignal` 并透传给 `generateModeDocument`；
  - 弹窗新增 `_genAbort`，每次生成新建 `AbortController`（上一次取消不污染这一次），`options.signal` 传入；
  - `onClose` abort 并清空；
  - 生成期间每 10 秒把按钮文案更新为「生成中…（已等待 N 秒；关闭弹窗可取消）」；
  - 用户中止（`signal.aborted`）不弹「AI 生成失败」错误提示。
- **回归测试**：`tests/unit/ui/ar74-mode-doc-cancel.test.ts` 5 条。
- **附注（未修，登记候选）**：口令锁定态下，长任务里弹出的口令框与生成按钮之间没有任何联动提示。理想行为是生成前先确保密钥可解，或在等口令时把按钮文案改成「等待输入口令…」。当前 `resolveApiKey` 在 API 客户端内部触发，UI 层拿不到该状态，需要新增「密钥就绪」预检通道。

### 101（P1，已修）分集大纲一次请求生成 90 集必超时，编辑区永远空白

- **位置**：`engine/mode-document-writer.ts`（`generateModeDocument` 单次调用）、`buildModeDocumentPrompt` 的【目标】行。
- **复现**（真实 Obsidian + 真实 SenseNova API，剧本项目「春山渡」，目标 90 集 / 单集 90 秒）：打开「📋 分集大纲」→ 填指令 → 「🤖 AI 生成」→「继续生成」。按钮静置显示「生成中…」到 **301 秒**结束，提示「❌ AI 生成失败 请求超时（模型 sensenova-6.8-flash-lite，结果未知；已停止自动重试以避免重复计费）」，编辑区**仍是 117 字符的空骨架**。
- **影响**：剧本项目的核心产物（分集大纲）在常见目标集数（红果短剧 80–120 集，属规格默认 80）下**完全无法生成**。短篇分节大纲（默认 20 节）同样存在，只是体量小、多数能侥幸跑完。
- **根因**：提示词只写一句「生成约 90 个集的可执行大纲」，一次请求要求模型连续产出 90 集结构化条目；输出预算虽有 8192 上限，但模型在这种长度下无法在 300 秒内完成，超时后整份丢弃（无部分结果、无分批、无进度）。
- **修复**：
  - 新增 `planOutlineBatches(total, perBatch = 12)`：把目标单元切成连续、无重叠的批次（90 集 → 8 批，末批 85–90）。
  - `generateModeDocument` 仅对 `kind === 'outline'` 且 `batches.length > 1` 启用分批：每批提示词改为「只生成第 a–b 个第N集的大纲」并剥离原【目标】行；批间检查 `signal.aborted`（配合缺陷 100 的取消）；单批返回空只跳过、不丢弃已生成批次；最终按顺序拼接。
  - 新增 `onBatch` 回调，service 与弹窗透传：按钮文案变为「正在生成第 N/M 批（第 a–b 集）…」，10 秒后追加「已等待 N 秒；关闭弹窗可取消」。
- **回归测试**：`tests/unit/engine/ar74-outline-batching.test.ts` 7 条（切分正确 / 连续无重叠 / 0 与负数 / 单批不拆分 / 接线含取消与 onBatch / 空批不丢 / service+UI 透传）。
- **实测复验**：分批生效，按钮显示「正在生成第 1/8 批（第 1–12 集）…」→ 10 秒后「…已等待 10 秒；关闭弹窗可取消」。

### 102（P1，已修一半，余项登记候选）轻量模型被用于结构化长文档，单批吞吐仅 2.7 字符/秒

- **位置**：`ui/mode-document-modal.ts`（模型取 `settings.proModel`）、`user` 侧模型选择。
- **真实测量**（真实 Obsidian + 真实 SenseNova API，直连 `aiEngine.callAI`，提示词「为《春山渡》生成第 1-6 集的分集大纲，每集一行」）：
  - 返回耗时 **134,383 ms**，输出 **358 字符** → 约 **2.7 字符/秒**；
  - 同期界面内 6 集/批请求跑到 **196 秒**仍未返回（我手动取消）；
  - 12 集/批跑到 **121 秒**未返回；90 集单次请求跑到 **301 秒**超时。
- **结论**：`sensenova-6.8-flash-lite` 是轻量 flash 模型，用它生成结构化长文档时供应商侧吞吐只有个位数 token/秒。因此：
  - 90 集分集大纲即便按 6 集/批也要 **15 × 134 秒 ≈ 33 分钟**，用户不可能一直盯着弹窗；
  - 这不是插件代码能修好的延迟，属**模型能力与任务错配**。
- **本轮已修（插件侧可做的部分）**：缺陷 100 的可取消 + 缺陷 101 的分批与逐批可见/不丢结果，已把行为从「必然 300 秒超时、零产出、无法停止」改善为「可持续推进、随时可停、已完成批次已落进编辑区」。
- **余项（登记候选，需产品决策）**：
  1. **后台任务化**：模式文档批量生成应投递到任务中心（job-center 已有基础设施），弹窗可关闭、任务继续、完成后通知；当前是「弹窗必须开着」。
  2. ~~模型建议/拦截~~ — **本轮已修**：新增 `AiTask = 'document'` 任务档，`resolveTaskModel(settings, 'document')` 默认回落 `proModel`，并支持 `taskBudgets.document.model` 单独覆盖；设置页任务预算卡新增「模式文档」一行。用户可只给这类长文档指定一个吞吐够的模型，不必换掉全局正文模型。采样档位映射到 `body-generation`（要一点创造性但不能是 JSON 抽取档）。
  3. **按目标单元数预估耗时**：提示「预计 30 分钟」比只显示「已等待 N 秒」更有决策价值。
- **补充实测（同轮）**：剧本「分镜表」（非大纲类，**无分批**）在同一模型上跑到 **291 秒**仍未返回、编辑区仍是空表格骨架——说明分批只解决大纲类，其他模式文档仍需靠换模型或后台任务。
- **回归测试**：`tests/unit/engine/ar74-document-task-model.test.ts` 6 条（默认回落 proModel / taskBudgets 覆盖 / 跨供应商模型名 / 无 proModel 回落 default / 采样档归属 / 服务改用 resolveTaskModel）。

### 103（P2，已修）等了 5 分钟才失败，失败通知 8 秒就自动消失

- **位置**：`ui/mode-document-modal.ts`（生成失败 `showErrorNotice` 的 `timeout: 8000`）。
- **复现**（真实 Obsidian + 真实 SenseNova API）：剧本「分镜表」点 AI 生成，跑到 **304 秒**结束；回去查看界面时——按钮已恢复「🤖 AI 生成」、编辑区仍是 171 字符空表格骨架、**没有任何错误提示**，第一眼判断不出来是失败了还是根本没写进去。
- **影响**：这是**长任务专属的可用性缺陷**：任务越慢（越可能是超时/失败），用户越来不及看到 8 秒通知。分镜表、集数多的分集大纲、场景圣经都属于此类。用户会误以为「生成完了但没内容」，进而重复点击、重复计费。
- **根因**：所有错误通知统一走 `NOTICE_MS.long = 8000`，没有区分「瞬时失败」与「长任务失败」。
- **修复**：模式文档生成失败改为**常驻通知**（`timeout: 0`，用户手动关闭），标题带已等待时长「AI 生成失败（已等待 304 秒）」；用户主动关窗取消仍不弹提示。
- **回归测试**：`tests/unit/ui/ar74-mode-doc-failure-notice.test.ts` 3 条。
- **附注（本轮排除）**：最初把「无提示」误判为「超时被静默吞掉」，核查 `ai-api-client.ts:1066` 超时分支确实返回了 `engineMsg.api.timeoutUnknown` 错误、`mode-doc-service` 也确实 `return { ok: false, error }`——链路没有吞错误，只是通知到期消失了。该误判记入排除项。
- **运行时复验（修复后）**：把 `taskBudgets.document.model` 临时设为不存在的模型触发失败，界面出现 **「❌ AI 生成失败（已等待 14 秒）端点或模型不存在（HTTP 404）：model is not found」**，且 **20 秒后通知仍在**（原实现 8 秒消失）。同一实测同时证明缺陷 102 的 `document` 档覆盖真的生效（否则不会去请求那个不存在的模型）。测试注入已清理、配置已还原。

### 104（P1，已修）上下文必做输入缺失时仍继续生成正文（长篇第一章「全是 AI 味道」的根因）

- **位置**：`ui/full-writer/chapter-orchestrator.ts`（`run()` 里加载上下文后不检查就绪度）、`ui/full-writer-view.ts`（手动正文生成入口）。
- **复现**（真实 Obsidian，长篇「归墟执灯录」第 1 章）：该项目**人物目录为空（0 张人物卡）**，上下文加载后状态为 `partial`，缺失必做输入「人物状态」。点「🚀 一键完成本章（剩余 2 步）」——执行流程依次出现「加载上下文...」→「上下文缺少必做输入：人物状态。请补齐后重新加载」→ **但仍继续跑「质量控制（1 次 AI）...」**（实测跑到 4 分钟以上未返回，手动取消）。此前章节正文（5,177 字）也是在同样残缺上下文下生成：正文 frontmatter `涉及人物: []`，写出的内容没有任何人设约束，用户反馈「写出来全是 AI 味道」。
- **影响**：
  1. 用户看到「上下文加载」红色未完成，但流程照样往下跑，顺序形同虚设（用户原话：没有按章节顺序创作）；
  2. 没有人物的正文生成必然是无锚点发挥，AI 味重、与设定/大纲脱节；
  3. 质量审查/结算建立在残缺输入上，跑完也无法真正校验一致性。
- **根因**：编排器只判断 `!state.stepCompleted.has('context')` 就调用 `loadContext()`，加载结束后**没有再检查一次是否已完成**；`loadContext` 在必做输入缺失时只记录 warning（`stepLevels['context']='partial'`），不抛错、不中止。手动「生成正文」路径同样没有门禁。
- **修复**：
  - 编排器：`loadContext()` 后重新检查 `stepCompleted.has('context')`；未就绪立即 `finish('failed', 'context')`，错误文案带缺失项与补齐路径（「生成人物」/「实体管理」→「重新加载」）。
  - UI 门禁：新增 `bodyGenerationBlockMissing()`，在「一键完成」「重试失败步骤」「执行本步/生成/重新生成本章」「Agent 单步执行」四条正文入口统一拦截，并写入执行时间线 + 失败卡（用户能看到为什么没跑）。
  - 上下文加载自身的提示同步改为可操作文案（原来只有「请补齐后重新加载」，没说去哪补）。
- **回归测试**：`tests/unit/ui/chapter-orchestrator.test.ts` 新增 3 条（上下文未就绪即停止且不跑后续、分析无指令提示未结算、含指令正常结算）；全套 15 条通过。
- **运行时复验（修复后）**：重载后在真实工作台点「一键完成本章」→ 立即停止，执行流程为「加载上下文...」→「上下文缺少必做输入：人物状态。已停止执行，避免在残缺上下文上生成正文。请先在「生成人物」或「实体管理」补齐人物卡…再点「重新加载」后重试」→「流程已停止在「上下文加载」，请按错误卡处理后重试」；`质量控制` 保持 `empty`，**没有任何 AI 调用**。
- **补齐路径实测（同一真实项目）**：按错误卡指引打开「生成人物」→ 生成 2 个人物 → 落盘 `01-世界架构/人物/苏夜.md`、`裴无咎.md`（含 `entity_status`/核心动机等完整字段）→ 重新加载上下文 → 状态变为 `complete`（missing 为空）→ **自动角色灵魂提取成功（1096 字，含欲望/恐惧/执念/创伤/弱点）** → 再点「一键完成本章」，流程按序推进「质量控制（1 次 AI）...」。这证明补齐人物后，正文生成的 V2 小说家模板（依赖灵魂层）才具备启用条件，是「AI 味道」的结构性修复路径。

### 105（P1，已修）分析报告无可应用指令时，章节结算被静默跳过

- **位置**：`ui/chapter-orchestrator.ts`（`buildChapterRunPlan` 的 `runSettlement` 条件）与 `engine/step-settlement.ts`（无指令时的分支）。
- **复现/影响**（真实项目状态 + 代码核对）：第 1 章正文已写 5,177 字，分析报告只有模板骨架（无 `UPDATE_*/NEW_*/RELATION` 指令）。`buildChapterRunPlan` 计算 `runSettlement=false`，编排器**既不结算也不提示**；界面「💾 章节结算」永远显示未完成，「一键完成本章（剩余 2 步）」跑完后用户以为完成，实际章节从未 settled。用户原话「章节结算部分没有检查错误并进行修订」。
- **修复**：编排器在「正文已写但未结算、且分析报告无可应用指令」时调用 `showWarning` 明确提示「本章未结算：分析报告没有可应用指令。可点「💾 章节结算」执行轻结算，或重跑「📊 分析报告」后再结算」。同时保留既有 `step-settlement` 空指令保护（不得假标已完成）与章节结算弹窗的轻结算入口。
- **回归测试**：同文件新增断言（无指令 → `settle` 不被调用且出现「未结算」提示；有指令 → 正常结算且无提示）。

### 改进（非缺陷）：模式文档分批生成增加「按实际批速度估算剩余时间」

AR74 的分批大纲只显示「第 N/M 批 + 已等待秒数」。本轮补上数据驱动的 ETA：已至少有 1 批完成后，按「已用时间 / 已完成批数 × 剩余批数」估算并在按钮上显示「预计剩余约 X 分钟」（`modeDoc.generatingBatchEta`）。首批未完成时仍显示已等待秒数，不编造估算。

### 106（P1，已修）质量控制/分析报告沿用全局 maxOutput，单步 8 分钟超时

- **位置**：`engine/step-runner.ts`（`isBodyLikeStep` 只覆盖 body/fix/finalFix，其余步骤沿用 `taskConfig.maxOutput`）。
- **复现**（真实 Obsidian，长篇「归墟执灯录」第 1 章，`deepseek-flash`，端点 `https://api.deepseek.com`）：补齐人物、上下文 complete 后点「一键完成本章」→ 质量控制一直停在「⏳ AI 请求中」→ **8 分钟看门狗中止**：「步骤 qualityControl 超时（8 分钟），已中止请求」；随后分析报告继续跑（同样超大预算），同样超时。同一时刻直连 `aiEngine.callAI` 对 `deepseek-flash` 发 32 token 小请求 **377ms 返回**——供应商正常，问题在请求本身。
- **根因**：用户设置里 `maxOutput` 为 131072（deepseek-flash 也有 131072 的模型覆盖）。质量控制输出只需 6 个观察项、分析报告只需指令清单，却申请了 131072 token 输出预留；大输出预留在生成端表现为极长生成，8 分钟仍不结束。这与缺陷 90/91 同类，只是当时只修了正文/修正步骤。
- **修复**：把「正文类 12000」扩展为**步骤级上限表** `STEP_OUTPUT_CAP`：`bodyGeneration/fix/finalFix → 12000`，`qualityControl/analysisReport → 8192`；未登记步骤仍沿用共享预算契约（规划类不动）。
- **回归测试**：新增 `tests/unit/engine/ar75-review-step-budget.test.ts` 4 条；`ar70-budget-and-finish-refresh.test.ts` 同步改为查表断言（4 条）。
- **运行时复验**：重建 + `app:reload` 后同一章节再次「一键完成本章」，质量控制在前置确认「开始」后进入「⏳ AI 请求中: 🎯 质量控制（模型: deepseek-flash）」，注入溯源显示 80,832 字符 / ~53,904 token（输入侧不变，输出侧已收敛到 8192）。
- **同轮更正（重要）**：首轮复验里质量控制「又一次 8 分钟超时」，一度怀疑预算修复无效。直连通路对照实验后确认**是验证环境被口令框污染**：`app:reload` 清空了会话密钥，界面上的「🔑 输入加密口令」模态框与待确认的「开始」框同时挂着，所有 AI 请求都在排队等解锁。解锁后直接复用同一份提示词（system 1,373 字符 + user 21,232 字符）调 `aiEngine.callAI`：
  - 输出预算 **8192** → **31,985 ms** 返回 1,335 字符（正常）；
  - 输出预算 **1024** → **485 ms** 返回。
  即：8192 预算下该请求 32 秒可完成，修复有效；「8 分钟超时」的真实成因是请求被未解锁的口令框阻塞。**教训：任何「AI 请求长时间不返回」的排查，必须先检查界面上是否挂着口令框/确认框，再怀疑模型或预算。**

### 107（P1，已修）自动定向修订失败被静默吞掉，用户以为正文已被修订

- **位置**：`engine/step-runner.ts`（质量控制完成后 `autoRevisionAfterQC` 的 catch 分支）。
- **复现**（真实 Obsidian，长篇第 1 章，deepseek-flash）：质量控制真实完成（**输出 2,570 字**，`qc=complete`）→ 自动触发定向修订「处理 8 条质控问题（1 次调用）」→ 报「定向修订失败：结构化输出校验失败：无法解析结构化输出」→ 仅一行 warning，正文**一字未改**，流程继续进入分析报告。
- **影响**：这是用户反馈「质量审查没有检查错误并进行修订」的**第二个成因**（第一个是缺陷 104/106 让流程根本跑不到这一步）。审查报告已经列出了 9 条问题，用户看到「质量控制 ✅ 完成」会默认问题已被处理；实际原稿未改，后续分析报告与章节结算全部基于未修订正文，AI 味与偏离都保留了下来。
- **根因**：该 catch 标了 `silent-ok: 自动修订失败不影响质控结果`，只有 `log.warn`。对「不阻断流程」这个目标是合理的，但**对「用户知情」是错的**——修订是质控的兑现动作，失败必须可见。
- **修复**：改为显式 `showNotice` + `reportFailure`（进失败卡）：文案明确「自动定向修订未生效（正文保持原样，未做任何改动）：<原因>」，并给出两条补救路径（在质量控制页手动点「定向修订」重试 / 直接继续分析结算，不影响流程推进）。仍不阻断流程。
- **回归测试**：`tests/unit/engine/ar75-auto-revision-visible.test.ts` 4 条。
- **同轮实测确认**：质量控制在新预算（8192）下真实产出 2,570 字报告并标 complete，证明缺陷 106 的收敛生效；定向修订的「结构化输出解析失败」属模型输出格式问题，已通过上述可见化提示交给用户决策（是否换模型或手动重试）。

### 108（P1，已修）真实成功的结算被判「内容不足」，章节结算永远显示未完成

- **位置**：`engine/step-validator.ts`（`STEP_VALIDATORS` 缺 `settlement` 项）+ `ui/states/chapter-state-manager.ts`（恢复时按文件内容校验）。
- **复现**（真实 Obsidian，长篇第 1 章）：完整跑通质量控制 → 分析报告 → 结算，界面明确显示 **「章节结算完成（新创 17 项，更新 2 项）」**，正文 frontmatter 已写 **`status: settled`**，`04-项目总控` 也落了新产物；但工作台状态是 **`settlement: partial`**、缺失项 **「内容不足」**，且 `stepCompleted` 里**没有 `settlement`**。
- **影响**：结算真实成功却被判未完成，用户会反复重跑结算（重复写入风险）、或误以为结算功能坏了；「章节结算」这项永远打不上 ✅。
- **根因**：结算步骤没有登记专用校验器，落到 `validateStepResult` 的通用文本分支——要求纯内容 **> 500 字**才算 complete。而结算表是**表格型产物**：本章只有 3 个新建人物、0 个人物/伏笔状态更新时全文仅 **486 字符**（含 frontmatter 约 600），于是被篇幅门槛判成「内容不足」。结算的完成判据本应是「结算动作是否完成」，不是篇幅。
- **修复**：新增 `validateSettlement` 并注册到 `STEP_VALIDATORS.settlement`：以 frontmatter **`结算状态: completed`** 为权威判据，`settlement_mode`（full/light）与产物段落（结算摘要/实体变更/新建元素/更新状态）作补充；明确 `pending/failed/aborted` 仍判未完成（不假绿）。同时**直接构造 level**（不经过 `makeResult` 的 score≥85 门槛——三项全中按权重只有 80，会让真实成功永远判不到 complete）。
- **回归测试**：`tests/unit/engine/ar75-settlement-validator.test.ts` 4 条；engine 目录「校验」相关 32 文件 64 条通过。

### 109（P2，已修）「一键完成本章」中途逐步骤弹确认框，与「一键」语义矛盾

- **位置**：`ui/full-writer-view.ts`（`confirmStepGate` 接线）、`shared/step-gate.ts`（`stepGateMode` 默认 `costly`）。
- **复现**（真实 Obsidian，长篇第 1 章）：点「🚀 一键完成本章」后，流程在 `bodyGeneration`、`qualityControl`、`analysisReport` 三个高成本步骤**各弹一次**「即将执行：…确认后开始」，实测需手动点 2–3 次。
- **影响**：
  1. 与「一键完成」的语义直接矛盾；
  2. 更隐蔽的后果——用户中途离开，流程就静默停在确认框上。实测「分析报告」曾卡 319 秒，**实际是在等「开始」确认框**，我一度误判为模型很慢；
  3. 每次确认都要重新聚焦窗口，长流程里反复打断。
- **根因**：`stepGateMode` 的默认值 `costly` 是为「手动单步执行防误触」设计的，但「一键完成」与手动单步共用同一条 `executeCurrentStepInner` 门禁路径，没有区分「用户已表达整体执行意图」这一上下文。
- **修复**：宿主新增 `oneClickRunActive` 标志——`runChapterOneClick` 在 `orchestrator.run()` 前置位（`try/finally` 保证异常与取消也复位），`confirmStepGate` 在标志为真时直接 `Promise.resolve(true)`。手动单步/重试路径不受影响，仍按用户设置弹确认。
- **回归测试**：`tests/unit/ui/ar75-one-click-gate.test.ts` 4 条（标志声明 / 放行条件 / 置位与 finally 复位 / 手动路径仍确认）。
- **运行时验证**：第 2 章点「一键完成（剩余 4 步）」→ 直接进入「⏳ 生成全章规划（合并模式）」，`document.querySelectorAll('.modal-container .modal')` **为 0**（此前会立刻出现「开始」确认框），流程连续推进无人工确认。

### 110（P1，已修）待确认正文被当成「生成失败」，整条链中断且提示误导

- **位置**：`engine/step-runner.ts`（待确认分支只 `reportFailure`）、`ui/full-writer/chapter-orchestrator.ts`（`!stepCompleted` → 必做步骤直接抛 `belowStandard`）、`ui/full-writer/execution-run-store.ts`（`recordFailure` 一律写 error 级）、`ui/full-writer-view.ts`（运行结束一律写「章节生成中断」）。
- **复现**（真实 Obsidian，长篇第 2 章）：点「一键完成」→ 正文 8,517 字生成后进入 `.pending/` 待确认区（正文确认开关的防覆盖保护，**设计正确**）→ 界面显示：「⏳ 正文生成 已进入待确认区：…」+ ❌「章节生成中断：bodyGeneration 未达到完成标准」+ ⚠️「流程已停止在「✍️ 正文生成」」，`bodyGeneration` 停在 `partial`，后续质控/分析/结算全部不执行。
- **影响**：
  1. **文案把「等你确认」说成「质量不达标」**——用户会去重跑生成，结果再次进入待确认区，重复计费；
  2. 同一条消息先以 warning、再以 error 出现两次（`StepRunner.showNotice` + `recordFailure` 的 `step-error`），读起来像出错；
  3. 后续所有步骤被中断，而正确动作只是「去待确认区采用/弃用」。
- **根因**：编排器只判断 `stepCompleted.has(stepKey)`，无法区分「生成失败」与「生成成功但等你确认」；`StepFailure.kind` 里其实已有 `pending` 类型，但下游三处都没利用。
- **修复**：
  - `StepRunCtx` 新增 `pendingConfirmSteps`，StepRunner 在待确认分支登记步骤键（每轮运行由编排器重建集合，避免上一轮残留误判）；
  - 编排器识别到该集合时**先于** `belowStandard` 分支，提示「已生成并进入「待确认正文」区，流程已暂停：请在「待确认正文」里采用或弃用该稿…这不是生成失败，重复生成只会再次进入待确认区」；
  - `recordFailure` 对 `kind: 'pending'` 降为 **warning** 级（不再重复报 error）；
  - 运行结束分支对 `kind === 'pending'` 写「等待你采用或弃用（不是失败）」，不再写「章节生成中断」。
- **回归测试**：`tests/unit/engine/ar75-pending-body-not-failure.test.ts` 6 条（含「待确认分支必须在 belowStandard 之前」「pending 降级为 warning」两条顺序/级别断言）。
- **运行时验证**：
  1. 第 2 章一键完成 → 进入待确认后提示变为「bodyGeneration 已生成并进入「待确认正文」区，流程已暂停…这不是生成失败」，失败卡 `kind: pending`；
  2. 打开「⏳ 待确认正文」→ 列出第 1 章（5,184 字）与第 2 章（8,720 字）→ 选中第 2 章点「采用」→ 正文落盘 `status: written`、`word_count: 8707`，`.pending/` 只剩第 1 章；
  3. 重开第 2 章 → `bodyGeneration: complete`、`stepCompleted` 含该项 —— **用户路径闭环：待确认 → 采用 → 步骤完成 → 可继续质控/分析/结算**。

### 111（P1，已修）章名/标题被写入文件名后缀 `_正文`，第二章显示没有章节名

- **位置**：`engine/body-writer.ts`（`writeLocked` 的 `chapterName` 直接采信 `req.chapterName`；`extractChapterTitle` 不过滤文件名词缀）。
- **复现**（用户真实报告 + 落盘核对）：长篇第 2 章正文 frontmatter 为
  `章: 第2章_正文` / `标题: _正文`，标题行 `# 第2章 _正文`，工作台显示**第二章没有章节名**。
  同项目第 1 章是正确的 `章: 第1章` / `标题: 残灯之夜` / `# 第1章 残灯之夜`。
- **影响**：章节列表与标题行出现 `_正文` 噪声；按章名匹配的逻辑（卷内定位、账本归属、目录显示）都可能拿不到干净章名。
- **根因**（两条来源同时存在）：
  1. 调用方有时把正文**文件名**（`第2章_正文`）当章名传进 `BodyWriter.write`，`fm['章']` 被原样写入；
  2. 模型/续写把 `_正文` 写进标题行时，`extractChapterTitle` 把 `_正文` 当成标题返回，于是 `标题: _正文`。
- **修复**：
  - 新增导出 `normalizeChapterName()`：把 `第N章_正文` / `第N章 正文` / `第N章：标题` 收回 `第N章`；非「第N章」形态（如「序章」「尾声」）原样返回不误伤；
  - `writeLocked` 用 `normalizeChapterName(req.chapterName)` 兜底；
  - `extractChapterTitle` 提取后经 `stripBodyFileNameSuffix()`：整段就是 `_正文`/`正文`/`全文`/`截断草稿` 时视为无标题（交给下游用 frontmatter 或章名兜底）；`试炼_正文` 这类剪掉后缀保留真标题；`正文之外` 这种真标题不被误剪。
- **回归测试**：`tests/unit/engine/ar75-chapter-name-filenoise.test.ts` 10 条（章名规范化 5 + 标题过滤 5）。

### 112（P1，已修）正文确认设为 always 时，一键完成每章都卡在待确认区

- **位置**：`engine/step-result-saver.ts`（`confirmMode = plugin.settings.bodyConfirmMode`）、`engine/step-runner.ts` / `step-runner-callbacks.ts` / `ui/full-writer-view.ts`（缺运行时覆盖通道）。
- **复现**（真实 Obsidian，`bodyConfirmMode: 'always'`）：点「一键完成」→ 正文 8,517 字进 `.pending/` → 流程停在待确认（见缺陷 110）→ 后续质控/分析/结算全不执行。每次一键完成都要人工「采用」。
- **用户决策**：**保持 `always` 开启**，但一键完成期间临时放行（选项 B）。
- **修复**：新增运行时覆盖通道
  - `StepResultSaverDeps.getBodyConfirmModeOverride?: () => 'off'|'overwrite'|'always'|null`，
    `confirmMode = override ?? 用户设置 ?? 'overwrite'`；
  - 宿主回调 `getBodyConfirmModeOverride()` 仅在 `oneClickRunActive` 为真时返回 `'overwrite'`（只保护已有实稿、跳过占位骨架），其余时刻返回 `null` 保留用户设置。
- **运行时验证**：`bodyConfirmMode` 设为 `always` 并持久化 → 第 3 章（空骨架）点一键完成 → `oneClickRunActive: true`、用户设置仍为 `always`、弹窗里**没有「开始」确认框**。
- **回归测试**：同文件 3 条（saver 优先级 / 回调透传 / 宿主仅一键期间降级）。

### 113（P2，已修）规划/可选步骤未达标只报「部分小节缺失」，不说是哪一节

- **位置**：`ui/full-writer/chapter-orchestrator.ts`（`planningIncomplete` 只传模块名；`savedBelowStandard` 完全没传 `{fields}`）。
- **复现**（真实 Obsidian，长篇第 3 章）：一键完成停在规划阶段，界面只有
  「⚠️ outline 已保存但未达完成标准（部分小节缺失），已继续后续步骤」
  「规划不完整（缺少 outline），已停止在本步」。
- **影响**：用户不知道 outline 到底缺哪个小节，只能盲目重跑或逐个试；`ChapterStateManager.stepMissing` 里其实有明细（实测为 `["结尾钩子"]`），只是没带进文案。
- **修复**：
  - `planningIncomplete`：每个缺失模块后附「（缺 A/B）」，明细取自 `state.stepMissing[module]`；
  - `savedBelowStandard`：补上 `{fields}`（具体缺失小节），校验没返回明细时用 `fieldsUnknown` 占位，不出现空括号；
  - 新增 i18n 键 `planningMissingField` / `fieldsUnknown`（中英各一条）；中文不在 UI 层直写（i18n 棘轮会拦）。
- **回归测试**：`tests/unit/engine/ar75-planning-detail.test.ts` 5 条。
- **运行时验证**：第 3 章 `stepMissing.outline` 实测为 `["结尾钩子"]`，点一键完成后流程重跑 outline，门禁提示按新格式带出该明细。

### 114（P1，已修）定向修订要求 JSON 包完整正文，输出预算装不下 → 必然「无法解析结构化输出」

- **位置**：`engine/harness/long-novel-tasks.ts`（`revisionContract` / `deaiContract` / `refineContract` 的 `parse` 与三个任务的 `maxTokens: 8192`）。
- **复现**（真实 Obsidian，长篇第 1 章，正文 5,177 字 / 质控报告 2,570 字）：质量控制完成后自动触发「🎯 定向修订中：处理 8 条质控问题（1 次调用）」，界面报「定向修订失败：结构化输出校验失败：无法解析结构化输出」，**正文一字未改**。
- **影响**：所有正文级修订（定向修订 / 去 AI 味改写 / 自动迭代精修）在正常长度章节上都会失败；用户看到质控 ✅ 完成却拿不到修订，「质量审查没修订」的体验根因之一。
- **根因**（两层）：
  1. 契约要求模型把**完整正文**塞进 JSON 的 `body` 字段（还要加 JSON 转义与 `dimensions`），而 `maxTokens` 固定 8192。5,177 字正文 ≈ 8,000 token，加上包装必然超限；
  2. `finish_reason=length` 时 JSON 断在中途，`parseJsonObject` 只做 `JSON.parse`，抛错即返回 null —— 即使模型已把绝大部分正文写出来，也整次判失败。
- **修复**：
  - **输出预算按正文长度动态给**：新增导出 `revisionOutputBudget(bodyText)` = `clamp(字数 × 1.6 + 2048, 8192, 32768)`，三个正文类任务统一使用（短章不放大、超长章封顶避免拖慢请求）；
  - **截断抢救**：新增导出 `rescueJsonStringField(raw, key)`，JSON 解析失败时从原始输出里逐字符扫描未闭合的 `"body"`/`"rewritten"`/`"polished"` 字符串（含 `\n \t \" \\ \uXXXX` 转义还原），把已产出部分救回来；抢救结果仍走 `validateRevision`/`validateDeai`/`validateRefine` 的长度与内容门槛（**不降低校验标准**）。
- **回归测试**：`tests/unit/engine/ar75-revision-json-rescue.test.ts` 10 条（抢救 5 + 预算 4 + 接线 1）。
- **运行时验证（完整链路）**：第 1 章（正文 5,191 字符 / 质控 2,582 字含 9 条带 ❌⚠️ 的问题行）真实触发 `executeTargetedRevision`：
  1. 解析器识别 **9 条**问题（提示「只处理前 8 条（共 9 条，优先高优先级）」，符合预期）；
  2. 输出预算由 **8,192 提升到 10,354**；
  3. AI 调用**成功返回**——修订稿 15,419 字节，`step_finish_reason: stop`（**不再是 length 截断**），纯正文 4,853 字 vs 原稿 5,061 字（-4.1%，在 0.9–1.1 允许区间内）；
  4. 修订稿按 `bodyConfirmMode: always` 正确进入 `.pending/`（提示「正文已进入待确认区（正文未修改），请在「待确认正文」中采用或弃用」）。
  即：**「无法解析结构化输出」不再出现，修订真正产出了可用稿件**。
- **同轮排除**：验证过程中一度以为「修订 17ms 返回、正文未变」是缺陷，排查后确认是**我的探针传错了参数**（`sm.chapDir` / `sm.chapterName` 在 `ChapterStateManager` 上为 undefined，正确来源是视图实例 `v.chapDir` / `v.chapterName`）。传对参数后修订正常执行。另：`ms: 169` 那次是「修订稿写入待确认区」的耗时，不是 AI 调用耗时——AI 调用在 `ms: 253391`（4.2 分钟）那次完成。

## 第一阶段：P0 结构性缺陷（AR76，2026-12-06）

用户实测反馈：「缓存图谱/规划画布用途不明、设定实体图没完善、实体提取把出场记录当人物卡、设定卡与正文设定没统一、质控报告没用在修订上、结算润色交互难用、节奏分析与正文差距大、风格指南算法待想」。诊断后确认 4 个 P0 缺陷并全部修复。

### 115（P0，已修）`出场记录.md` 被当成人物卡，污染灵魂层与角色名册

- **位置**：`shared/format-constants.ts`（`CHARACTER_FILE_EXCLUDE = '人物模板'`）+ 6 个扫描人物目录的入口。
- **复现**：`01-世界架构/人物/` 下同时存在 `出场记录.md`（结算按章追加的聚合表）与人物卡。旧口径只排除关键词「人物模板」，于是 `gatherCharacterCores` 把「角色出场记录」当成一个人物，尝试提取「欲望/恐惧/执念/创伤」灵魂层；`gatherCharacterState`、跨卷快照、蒸馏回流、角色名册也都会把它读进去。后果：上下文出现一个名叫「出场记录」的假角色。
- **修复**：新增 `CHARACTER_DIR_DERIVED_FILES` + `isCharacterDirNonCard()`（三条判据：旧关键词 / 派生文件名清单 / `出场记录|人物模板` 前缀），并替换 6 个入口的过滤条件：`context-manager`（3 处）、`chapter-state-snapshot-service`、`entity-state-manager`、`distill-backflow-service`（3 处）、`cross-volume-snapshot-service`、`distill-run-service`。
- **回归测试**：`tests/unit/shared/ar76-character-dir-derived.test.ts` 13 条。

### 116（P0，已修）实体卡 `tags` 四层嵌套 `[[[[人物, nw/实体/人物]]]]`

- **复现**：`沈默.md` 的 frontmatter 是 `tags: [[[[人物, nw/实体/人物]]]]`，而结算模板写的是 `tags: [人物, nw/实体/人物]` —— 某条写入路径把「已经是 YAML 数组字面量的字符串」再当数组元素包了一层，反复写入层层累积。后果：`getTags()` 返回嵌套数组，所有依赖标签的扫描（实体归类/看板/wiki-link 迁移/关系同步）全部失效。
- **修复（读写两侧）**：
  - 读侧 `Frontmatter#getTags()` 递归展平：嵌套数组 / JSON 数组字面量 / 逗号分隔串一律还原成扁平去重数组；
  - 写侧 `setFrontmatterArray()` 归一化输入（同样先试 `JSON.parse`，再剥方括号与引号后逗号切分），落盘的永远是扁平字符串数组。
- **回归测试**：`tests/unit/shared/ar76-tags-nesting.test.ts` 10 条。

### 117（P0，已修）设定实体图关系永远为空：`syncRelationGraph` 只在手动维护里

- **复现**：`01-世界架构/关系状态.md` 有 1 对关系（沈默↔阿福，5 维数值 + 历史），但设定实体图读的 `04-项目总控/设定图/关系.json` 是 `edges: []`。`syncRelationGraph` 只有「高级维护」弹窗两个按钮会调用，结算完成不触发。
- **修复**：结算产物落盘后自动 `syncRelationGraph(project, false)`；失败只 `log.warn`，不阻断结算（关系同步是派生增强）。
- **回归测试**：`tests/unit/engine/ar76-settlement-relation-sync.test.ts` 4 条（含「同步必须在产物写入之后」的顺序断言）。

### 118（P0，已修）节奏分析按空行分段，真实章节被压成 1–2 段

- **复现**（第 1 章真实正文 5,191 字）：旧算法 `text.split(/\n{2,}/)` 只切出 **2 段**（12 字 + 5,178 字）；真实段落是 **43 段**。一段 5,178 字的"段落"算出的 `avgSentenceLen` / `density` / `pace` 全部失真——这是「节奏分析与正文页差距很大」的根因，不是显示位置问题。
- **修复**：新增 `splitParagraphs()`：先按空行切块、块内再按换行切行段，同时支持「单换行+全角缩进」（中文小说默认格式）、「空行分隔」（Markdown 习惯）与两者混用；`analyze()` 改用它。
- **实测对比**：旧算法 2 段/最长 5,178 字 → 新算法 43 段/最长 223 字/平均 118 字，与正文页观感一致。
- **回归测试**：`tests/unit/engine/ar76-rhythm-segmentation.test.ts` 8 条。

### AR76 运行时验证（真实 Obsidian 1.15.1 / 插件 4.98.0 / build 9e238e7e）

`npm run build` → `obsidian command id=app:reload` → `dev:errors` / `dev:console level=error` 全程无错误。

- **缺陷 115 验证**：打开第 1 章并 `loadContext()`，上下文 `character_state` 与 `character_cores` 都是
  **5 个真人物**（阿福 / 裴无咎 / 苏夜 / 沈家家主 / 沈默），**「出场记录」已不在列表**（修复前会被当成第 6 个人物）。
- **缺陷 116 验证**：`沈默.md` 修复前实测 `tags: [[[[人物, nw/实体/人物]]]]`；用归一化逻辑重写后为
  `tags: ["人物","nw/实体/人物"]`（扁平 JSON 数组）。
- **缺陷 117 验证**：`p.syncRelationGraph(project, false)` 返回
  `{derived:1, keptManual:0, skipped:0, removed:0, warnings:[]}`，`04-项目总控/设定图/关系.json`
  从 `edges: []` 变为 1 条真实边（沈默→阿福，`label: 基本关系"基本信任"`），数据源是 `关系状态.md` 的 5 维关系。
- **缺陷 118 验证**：用第 1 章真实正文（5,191 字）对比新旧分段算法——
  旧 `split(/\n{2,}/)` 只出 **2 段**（12 字 + 5,178 字），新 `splitParagraphs()` 出 **43 段**（最长 223 字 / 平均 118 字）。
  单测 8 条覆盖单换行缩进 / 空行 / 混用 / CRLF 四种格式。
  **限制**：润色编辑器没有独立命令入口（挂在编辑器工具栏，需选中文本触发），本次未在 UI 上点「节奏」面板复验；
  分段算法本身已用真实章节数据验证。

## 第二阶段：设定实体图 / 规划画布 / 设定-正文一致性（AR76，2026-12-06）

用户第二轮反馈：「设定实体图存在大面积空白」「规划画布功能按钮效果不清楚、连线之后有什么作用无法理解」「设定卡的数据和正文的设定要统一」。截图证据：实体图「人物(6)」里含「出场记录」，「设定(3)」里含「世界观模板」「文笔风格模板」。诊断后确认 3 个缺陷 121 项，并补两条自动维护链路。

### 119（P1，已修）派生视图与模板文件混进设定实体图，导致大面积空白与假实体

- **位置**：`shared/project-index-model.ts#typeFromPath()`。
- **复现**：实体图按 `typeFromPath()` 给每份 `.md` 归类，旧实现只认路径前缀，于是 `04-项目总控/时间线看板.md`、`伏笔库.md`、`承诺账本.md`、`叙事总览.md`、`信息债看板.md`、`关系状态.md`、`角色弧线.md`、`世界观总览.md`、`设定库.md`、`出场记录.md`、`分析报告指令.md`、`AI写作指令库.md` 以及 `00-系统模板/` 下的模板全部被算成「实体卡」。后果有两层：①统计口径虚高（「人物(6)」比真实人物多）；②这些文件没有关系、也没有实体字段，在图上只能渲染成孤立空节点，这正是用户看到的「大面积空白」。
- **修复**：新增 `DERIVED_VIEW_NAMES`（12 个派生视图精确名）、`DERIVED_NAME_KEYWORDS`（`模板` / `看板` / `账本` / `总览` / `指令库` / `出场记录`）、`DERIVED_PATH_SEGMENTS`（`00-系统模板` / `.pending` / `_versions` / `.看板` / `设定图`）三组判据，统一封装为 `isDerivedOrTemplateFile(path, basename)`，`typeFromPath()` 首行调用，命中即返回 `'other'`（不进实体图分类统计，也不丢文件本身）。
- **边界**：判据只看「是不是派生/模板」，不改任何派生文件的生成与读取路径；`other` 仍会出现在文件索引里，只是不作为实体卡参与图与分类计数。

### 120（P2，已修）设定实体图右侧详情区默认空白、关系不可点击

- **位置**：`ui/views/memory-graph-view.ts` + `styles-src/16-writing-stats-pet.css`。
- **复现**：打开实体图后右侧详情面板是空的——`selectedId` 初始为 `null`，必须先在左侧列表点一张卡才有内容。用户第一眼看到的就是「图有节点、右边一片空白」，与「设定实体图没完善」的直观感受一致。另一个问题是关系行只是纯文本，看到「沈默 → 阿福」却没法跳到对方卡片。
- **修复**：
  - 没有选中项时自动选中搜索结果的第一张卡，详情面板一进来就有内容；
  - 新增空状态块 `.nw-memory-empty`：无卡片时区分「项目还没有实体卡」与「搜索无结果」两种文案（`emptyNoCards` / `emptyHint` + `emptyTitle`）；
  - 关系行改为真实 `<button class="nw-memory-edge-link">`，点击即把 `selectedId` 切到对端卡片并重渲染，`title` 说明「跳转到该实体」——关系从「只能看」变成「可导航」。

### 121（P2，已修）规划画布连线按钮无说明、连完没有任何反馈

- **位置**：`ui/views/planning-canvas-view.ts`。
- **复现**：画布上三个连线按钮（`next` / `requires` / `归入阶段`）只有图标和短标签，没有任何 `title` 或说明；点完只画一条线，不提示连了什么、这条线代表什么。用户原话「连线之后有什么作用也无法理解它的作用域」正是此处。
- **修复**：
  - 三个按钮补 `title`（`planningCanvas.nextTitle` / `requiresTitle` / `parentTitle`），说明各自语义：`next` = 剧情先后顺序、`requires` = 前置依赖（未满足则本事件不成立）、`归入阶段` = 层级包含（把事件挂到阶段节点下）；
  - 连线成功弹 `Notice`，带具体首尾标题（`connectDone` / `attachDone`），让用户确认「A → B 已连上」；
  - 连线前置校验失败也走 `nextNotice` / `requiresNotice` / `parentNotice`，不再静默失败；
  - 新增私有 `nodeTitle(id)` 统一取标题（节点标题为空时回退到 id），保证提示永远有可读名称。

### 新增：正文落盘后自动回写规划画布 `chapterRefs`

- **问题**：`PlanningNode.status === 'written'` 的语义要求带 `chapterRefs`（版本证据），但旧实现只能靠用户手动画布上点。正文写完后画布仍停在 `selected`，规划进度与正文进度脱节。
- **实现**：`ui/planning/canvas-link.ts` 新增 `markChapterWritten(app, project, chapterNum, chapterId?)`——按 `chapterNum` 精确匹配节点，补 `chapterRefs: [{ chapterId, revision }]`（`revision` 取现有最大值 +1，同章重写可追溯；同 `chapterId` 已存在则不重复追加）并把状态推到 `written`；找不到对应节点返回 `{updated: 0, reason: 'no-node-for-chapter'}`，**不新建节点**（reason 是稳定 code，界面文案由 UI 侧 `t('cowrite.planningSkip.<code>')` 求值——ui/planning/ 属界面层，不能返回中文硬编码）。
- **接线**：`engine` 层不能 import `ui/`（架构门禁），因此通过 `StepRunnerCallbacks.markPlanningChapterWritten` 回调注入，宿主在 `ui/full-writer-view.ts` 里绑定到 `markChapterWritten`；`step-runner.ts` 在正文步骤判定 `complete` 后调用，`updated > 0` 时发一条 info 事件，失败只 `log.warn` 不阻断。
- **回归测试**：见下方 16 条一致性测试文件中的回调相关断言（`markPlanningChapterWritten` 未注入时跳过、抛错不阻断正文完成）。

### 新增：设定卡 ↔ 正文一致性门禁

- **问题**：用户指出「第一章质量控制报告和分析报告根本没用在正文修订上，直接进入结算」，并且「人物卡写苏夜是主角，正文里主角叫沈默」。旧实现里质控/分析报告的产物只是落盘文本，没有任何程序化校验把设定卡和正文对齐。
- **实现**：新建 `engine/setting-consistency.ts`（纯函数、无 UI 依赖、无中文文案）：
  - `collectDeclaredProtagonists(characters)`：从人物卡 frontmatter 里按角色字段判定主角声明（复用 `shared/protagonist.ts#roleIndicatesProtagonist`，不再自写「主角/主人公」子串匹配）；
  - `countMentions(bodyText, name)`：统计正文出现次数；
  - `checkSettingConsistency({ characters, bodyText })`：返回 `ConsistencyIssue[]`，`code` 为 `protagonist-missing`（声明的主角完全没出现）/ `protagonist-partial`（部分主角缺席）/ `no-protagonist-declared`（没有任何主角声明，medium），带 `severity`、英文诊断 `message` 与 `params`；
  - `hasBlockingConsistencyIssue(issues)`：`high` 级是否阻塞的判据。
- **接线**：`engine/character-consistency-service.ts` 新增 `loadProjectCharacterFrontmatter()` 读项目人物卡；`step-runner.ts` 在正文步骤 `complete` 之后跑一次校验，问题按 `reportFailure({kind:'validation', missing:['consistency:<code>']})` 上报 + 发事件；整段包在 try/catch 里，校验自身失败只 warn（不能因为一致性检查反而写不出正文）。
- **UI 翻译**：`ui/full-writer/execution-panels.ts` 把 `missing` 里的 `consistency:<code>` 还原成 `t('consistency.<code>')`，用户看到的是中文说明而不是错误码；`i18n` 中英双语同步新增 `consistency` 命名空间。
- **真实数据验证**：在「归墟执灯录」上跑——人物卡声明 苏夜 = 主角，第 1 章正文 苏夜 出现 **0** 次、沈默 出现 **23** 次，校验正确产出 `protagonist-missing`（high）。这正是用户报告的那处设定与正文不一致。

### AR76 第二阶段回归测试

`tests/unit/engine/ar76-setting-consistency.test.ts` 16 条：主角全缺 / 部分缺 / 无声明 / 多主角 / 角色字段各写法（`角色`/`身份`/`role`）/ 派生文件不参与 / 空正文 / 阻塞判据 / 回调未注入 / 回调抛错不阻断。全量 `1247` 文件 `12,365` 通过（`3` skipped），`EXIT=0`。

## 第三阶段：风格指南学习来源 + 结算浮层键盘语义（AR76，2026-12-06）

用户第三轮反馈：「结算程序中的 ai 润色交互模式当前使用鼠标点击和键盘不好搞，交互模式需要革新」「风格指南按钮也需要好好思考一下算法怎么写」。诊断后确认 2 个缺陷并修复。

### 122（P2，已修）风格指南永远为空：全仓只有一条采样路径

- **位置**：`engine/style-learner.ts` + 各「接受 AI 结果」的调用点。
- **复现**：`learnFromEdit()` 全仓只有一个调用方——`co-writer-engine#learnFromInteraction`，且只在「协同写作接受建议后又手改」这一条路径触发。而用户真实使用里更常见的是：润色编辑器点「应用」、消痕改写点「接受改写」、迭代精修点「接受最终版」、逐轮选择点「使用此版本」——这四条都**没有**任何采样。于是「风格指南」按钮在绝大多数项目里点开永远是「暂无风格学习数据」，用户无从判断它到底学到了什么、要怎么积累。
- **修复（三件事，缺一不可）**：
  1. **新增采样入口** `StyleLearner#learnFromAcceptedDraft(before, after, context)`：把「AI 给出的版本」与「用户最终采用的版本」逐行对比，差异即用户的风格选择；稿子短于 120 字直接跳过（太短提不出可复用特征），用户原样接受时也跳过（没有改法可提取）。
  2. **接上四条真实路径**：
     - `ui/polish-editor.ts#applyResult()` 应用润色结果后异步采样（`polish-editor`）；
     - `engine/step-modal-controller.ts` 接受消痕改写后（`deai-rewrite`）；
     - 接受迭代精修最终版后（`iterative-refine`）；
     - 逐轮选择「使用此版本」时（`round-select`）。
     全部 `void` 调用 + try/catch，采样失败只记日志，绝不影响「正文已落盘」这一事实。
  3. **修复归并键**：旧实现用 `this.patterns.get(pattern.id)` 判断已有模式，而 `id` 是 `style-${Date.now()}-${随机}` —— **永远命中不了**。同一种「喜用短句」被确认 5 次会有 5 条独立条目，全都以 0.5 强度参与注入，同一句话在提示词里重复 5 遍。现改为按「特征文本」归并（`findPatternByText` + `normalizePatternText` 忽略引号/列表符号/标点差异），确认次数累加到同一条。
- **次数控制**：单次采样最多分析 3 处差异（`MAX_LEARNED_CHANGES_PER_CALL`），避免一次「全文重写」触发几十次 AI 调用。
- **回归测试**：`tests/unit/engine/ar76-style-learning.test.ts` 10 条（新入口产出 / 短稿跳过 / 原样接受跳过 / 重复归并 / 带装饰符归并 / 3 处上限 / 空指南 / 注入与面板一致 / 范例上限）。

### 123（P2，已修）风格指南面板只有纯文本，看不出「学了多少、凭什么」

- **复现**：面板把 `getStyleGuide()` 产出的 Markdown 文本按 `【`/`偏好风格：`/`- ` 前缀硬拆成 div。它只能显示「已形成的倾向」，看不到：已学了多少条、每条被确认了几次、还在积累的样本有多少、这些偏好是从哪来的。用户点开只看到两三行字或一句「暂无数据」，所以「风格指南按钮算法要怎么写」这个问题在人机双方都无解。
- **修复**：
  - `StyleLearner#getStyleGuideView()` 返回结构化数据（`totalPatterns` / `positive` / `negative` / `hasEnoughEvidence`），**与 `getStyleGuide()` 共用同一个 `splitPatternsByPreference()`**——面板数字与实际注入提示词的内容永远一致（同一阈值 0.3、同一排序、同一截断上限 10/5 条）。
  - 面板重写：顶部固定显示「学习来源」（协同手改 / 润色采用 / 消痕接受 / 精修接受），其次显示统计「已学 N 条，形成倾向 M 条」，每条带确认次数与一句范例；空状态区分「一条都没学到」与「学了但强度不足，继续修改会累积」。
  - 新增 i18n 键 `styleHowLearned` / `styleStats` / `stylePending` / `styleFrequency` / `styleExample`（中英同步）。

### 124（P2，已修）结算浮层键盘不可用：Esc 关不掉、焦点留在背后

- **位置**：`engine/step-modal-controller.ts#createStepOverlay()`。
- **复现**：消痕改写、迭代精修、逐轮选择三个浮层共用这个工厂，它只创建两个裸 `div`：没有 `role="dialog"` / `aria-modal`，没有 Esc 处理，打开后焦点仍停在背后的页签上。键盘用户要够着「✕」得先 Tab 穿过整页控件；读屏器把整个浮层当普通文本块朗读；关闭后焦点落回 `body`，上下文丢失。这正是用户说的「结算程序中的 AI 润色交互模式用鼠标点击和键盘不好搞」。
- **修复**：
  - 浮层容器补 `role="dialog"` + `aria-modal="true"` + `tabindex="-1"`，面板同样可聚焦；
  - 打开即 `panel.focus()`（`queueMicrotask` 里，避免同步渲染期抢焦点）；
  - `keydown` 监听在浮层自身，只在焦点在浮层内时响应 Esc（不劫持整页 Esc），并 `stopPropagation` 防止外层快捷键再处理一次；
  - 关闭统一走 `closeOverlay()`：移除浮层 + 焦点还给打开前的元素（`isConnected` 校验，元素已被重渲染移除时不动）；
  - 「✕」补 `aria-label`（走 `uiMessage('engineMsg.stepOverlay.close')`，engine 层不直接引 `t()`）。
- **回归测试**：`tests/unit/engine/ar76-step-overlay-keyboard.test.ts` 6 条（dialog 语义 / aria-label / Esc 关闭且阻止冒泡 / 非 Esc 不关闭 / 关闭回焦 / 重复创建不叠层）。

### AR76 第三阶段验证

- `npx tsc --noEmit` EXIT 0。
- 全量测试：**1249 文件 / 12,381 通过 / 3 skipped，EXIT=0**（新增 16 条：风格学习 10 + 浮层键盘 6）。
- `check:cjk-keep`：灰区 246 个文件 / 34,545 字，与基线持平（新增文案全部走 i18n，engine 层用 `uiMessage`）。
- `check-engines`：`markChapterWritten` 新增的 store 实例曾使 `PlanningStore` 超限（5 > 4）；改为 `canvas-link.ts` 内按 App 缓存的 `getPlanningStore()` 后回到基线，**没有放宽白名单**。
- `check:styles`：`styles-src/39-polish-editor.css` 新增 `.nw-pe-style-count` / `.nw-pe-style-example` / `.nw-pe-style-quote`，产物 33,747 行一致。

### AR76 第二/三阶段运行时验证（真实 Obsidian 1.15.1 / 插件 4.98.0 / build 2b0bdef6 + inferIndexKind 补丁）

**关键发现：只修 `typeFromPath()` 不够。** 真实 UI 复测发现设定实体图里「出场记录」仍在，
排查链条如下（这是修复落在半条路上的典型）：

1. `extractIndexFields()` 用 `typeFromPath()` 算 `entry.type` → 修好后为 `other` ✅
2. 但 `inferIndexKind()` 仍按路径片段算 `entry.kind`：`01-世界架构/人物/出场记录.md`
   因「人物」目录被判成 `character` ❌
3. `cardTypeOf()` 的分支是 `if (entry.type) return ENTITY_TO_CARD[entry.type] ?? null;`
   —— `type` 为 `'other'` 时确实返回 null，但索引里若 `type` 为空/旧值，回退
   `KIND_TO_TYPE[entry.kind]` 就会把 `character` 拉回来
4. 更重要的是：**任何依赖 `kind` 的消费方**（`entriesOfKind()`、类别统计、看板）
   都会把派生文件算进实体类别——这是独立于设定实体图的真实缺口

**补丁**：`inferIndexKind()` 首行加同一 `isDerivedOrTemplateFile()` 判据。
同时把旧断言 `世界观总览.md → setting` 改为 `other`（该文件是插件生成的派生看板，
旧断言把「派生文件混进实体索引」锁成了预期行为）。

#### 真实 UI 证据

`npm run build` → `obsidian command id=app:reload`（`plugin:reload` 不足，旧闭包不替换）→：

- **缺陷 119**：索引条目 `出场记录: other/other`、`世界观模板: other/other`、
  `文笔风格模板: other/other`、`沈默: character/character`、`阿福: character/character`。
  设定实体图分组从 **人物（6）/ 设定（3）** 变为 **人物（5）/ 地点（4）/ 势力（1）/ 物品（3）/ 设定（1）**
  ——「出场记录」与两个模板都消失；剩下 1 条设定是 `01-世界架构/文笔风格.md`（真实文件，归类正确）。
- **缺陷 120**：`selectedId` 打开即非 null（自动选中，修复前为 null）；
  选中沈默后详情区出现 1 个 `.nw-memory-edge-link` 按钮，`title="点击跳到对方实体"`，
  标签「基本信任 → 阿福」；点击后 `selectedId` 从 `.../沈默.md` 变为 `.../阿福.md`。
  图内真实边 1 条（沈默→阿福，`label: 基本信任`）。
- **缺陷 121**：三个连线按钮 `title` 实测为
  「时序关系：本事件之后发生目标事件。先点本按钮，再点目标事件节点。用于排因果顺序，自动布局会按它排列。」/
  「前置依赖：本事件必须依赖目标事件先成立。…」/「层级归属：把本事件放进目标「阶段」节点（阶段是容器，不是章节）。…」；
  完整走一遍连线：进入模式提示「时序连线：现在点击「后发生」的事件节点」→
  成功后 Notice「✅ 已建立时序（之后发生）关系：第1章 · 灰烬中睁眼 → 第3章 · 沈默藏身青石镇，追兵封锁镇口搜捕」。
  验证后已 undo 回滚（边数 7 → 6）。
- **缺陷 122/123**：`getStyleGuideView()` 运行时存在；当前项目 `totalPatterns: 0`（修复前无采样路径，
  符合预期）。用真实 `PolishEditor.renderStylePanel()` 渲染样例数据，输出为：
  「学习来源：协同写作接受建议后的手改、润色编辑器采用稿、AI 消痕改写接受稿、迭代精修接受稿。…
  已学 5 条，形成倾向 2 条（偏好 1 · 避免 1）✅ 偏好风格 - 喜用短句 确认 3 次 范例：他抬手。风从袖口灌进来。
  ❌ 避免风格 - 避免形容词堆砌 确认 2 次 范例：沉重的、无边的黑暗」。
  空状态与「还有 4 条样本强度不足，继续修改会自动累积」两个分支也都实测命中。
- **缺陷 124**：浮层实测 `role="dialog"` / `aria-modal="true"` / 面板 `tabindex="-1"`、
  ✕ 按钮 `aria-label="关闭"`；创建后 `document.activeElement` 即面板（`focusedIsPanel: true`）；
  派发 Escape 后浮层从 DOM 移除；点 ✕ 关闭后焦点回到打开前的触发按钮
  （`activeHasProbe === "focus-return"`）。
- **限制记录**：首次在**未激活**的 full-writer 视图上测浮层时，`panel.focus()` 与
  `btn.focus()` 均无效、按钮 `getBoundingClientRect()` 为 0×0 —— 原因是宿主容器
  `display:none`（视图未激活），**不是代码缺陷**；`setActiveLeaf` 激活视图后同一代码全部通过。
- `dev:errors`: **No errors captured**；`dev:console level=error`: 无输出。

## 第四阶段：全量命令巡检 + 深度模块测试（AR77，2026-12-07）

用户要求「继续拉起测试，还有多个模块没有进行测试」。本轮做了两件事：
① 把 106 个可自动执行命令全部真实点开一次（脚本化巡检）；
② 对 6 个此前只验证过「能打开」的模块做内容级交互测试。

### 125（P2，已修）「刷新信息债看板」静默执行，用户不知道是否生效

- **位置**：`core/command-registry.ts` 的 `CommandIds.REFRESH_INFO_DEBT` 注册。
- **复现**：命令点下去**零提示、零弹窗、零报错**。实测它其实在写文件
  （`04-项目总控/信息债看板.md` 的 mtime 在点击后刷新），但用户完全无从判断。
  旧实现是 `r.register(..., async () => { this.deps.foreshadowManager.refreshInfoDebt(); })`
  —— 既不 `await`，也不给任何反馈。
- **修复**：改为先 `detectProjects()` 取项目数、再 `await refreshInfoDebt()`，
  成功后回执「✅ 信息债看板已刷新（N 个项目）」；未找到项目时给警告；
  异常捕获后提示具体错误（8 秒）。
- **运行时验证**：真实点击 → 「✅ 信息债看板已刷新（4 个项目）」。
- **回归测试**：`tests/unit/core/command-registry.test.ts` 新增 1 条，锁住
  「必须 await 完成 + 先用 detectProjects 取项目数用于回执」。

### 126（P2，已修）用量账本只报「N 失败」，不显示失败原因

- **位置**：`ui/usage-ledger-modal.ts` + `services/usage-ledger.ts`。
- **复现**：账本界面显示「调用 128 成功 / 72 失败」，但**没有任何地方说明为什么失败**。
  实测 `data/usage-ledger.json` 里每条失败记录都完整保存了 `error` 字段：
  `HTTP 401: Authentication Fails, Your api key: ****eSsg is invalid`、
  `API 密钥未解锁：请在口令框中输入加密口令后重试`、
  `模型输出被 max_tokens=8192 截断且未产出正文`。
  用户看到 72 次失败却无从下手——该改密钥？等额度？还是查网络？
- **修复**：
  - `services/usage-ledger.ts` 新增纯函数 `classifyUsageFailure()` /
    `summarizeUsageFailures()`：把错误文本归成 9 类
    （`key-locked` / `auth` / `quota` / `rate-limit` / `timeout` / `network` /
    `server` / `aborted` / `other`），按「越需要用户立刻处理越靠前」排序，
    每组保留一条代表性原文。**认不出的一律归 `other`，不猜**——猜错会让用户
    照着错误指引去改配置。
  - `key-locked` 必须先于 `auth` 判定：本地口令锁是「请求没发出去」，
    与服务端 401 的处置完全不同（输口令 vs 换密钥）。
  - 弹窗新增「失败原因」区块：类别 / 次数 / 代表性错误原文（长文本截断 + `title` 悬停看全文）。
- **运行时验证**（真实账本 495 条记录 / 72 失败）：
  ```
  失败原因（共 72 次失败）
  🔒 本地密钥未解锁（需输入口令）  68   API 密钥未解锁：请在口令框中输入加密口令后重试…
  ⏹ 用户取消                      3   aborted
  ❓ 其他（见原文）                1   模型输出被 max_tokens=8192 截断且未产出正文…
  ```
  这组数字本身就说明了真实情况：**72 次失败里 68 次是本地密钥未解锁**，
  与「模型/网络/额度」都无关——而这在修复前完全不可见。
- **回归测试**：`tests/unit/services/ar77-usage-failure-groups.test.ts` 14 条
  （9 类判据各一 + key-locked 优先级 + 聚合排序 + 样本保留 + 成功记录排除 + 混合统计）。

### 巡检结论：106 个命令，0 抛错

用 `scripts/sweep-inject.mjs`（分块注入 + 轮询取结果，避免每条命令一个进程）跑完
106 个可自动执行命令，可观察结果分布：

| 结果形态 | 数量 |
|---|---|
| 弹窗打开 | 61 |
| 视图打开/切换 | 14 |
| 打开文件 | 1 |
| 有提示（含如实阻断） | 13 |
| 设置页（独立窗口，主文档 DOM 观察不到，预期） | 17 |

**0 条抛错。** 剩余非设置页「静默」项逐个定性：

- `extract-elements`：实测 19 秒后「✅ 元素提取完成」——巡检只等 850ms，是窗口不足，非缺陷。
- `tts-read-chapter` / `tts-read-selection` / `tts-stop`：需要选中文字/正在播放，前置条件不满足，属如实静默。
- `refresh-info-debt`：**真缺陷**，已修（125）。

### 深度模块测试（内容级，非只看能不能打开）

| 模块 | 实测内容 |
|---|---|
| 项目体检 | 36,406 字符；400 个正文、1 未结算、2 缺目录、399 缺摘要，含「打开文件」跳转 |
| 备份中心 | 11 个版本快照 + 80 个步骤产物 + 1 配置备份；**回滚有完整二次确认**（「当前内容会自动保存为 rollback 版本」「⚠️ 回滚会覆盖当前文件内容」） |
| 用量账本 | 128 次调用 / 850.8k token / 69m8s / ¥4.0656；按模型/项目/来源三维聚合；失败原因见缺陷 126 |
| 资产总览 | 2 套写作规则、33 个提示词模板；列出「当前生效写作规则（唯一来源）」含版本与来源 |
| 世界地图 | 4 个真实地点（归墟渊/荒径/沈家宅院/主堂）；层级与网络双视图，网络视图实测 4 个 SVG 节点 |
| 知识库 | 完整题材分类树（玄幻修仙/都市现代/古代言情/现代言情 + 子类）、批量导入/归类入口 |
| 读者预览 | 7,116 字符：书名、作者、项目列表、1–400 章节目录、导出互动结果 |
| 写作指纹库 | 444 字符高信息量空态：「还没有指纹：不会产生风格注入，精准模式只剩通用约束」+ 全部可用操作 |
| 协同写作 | 7,269 字符；状态栏「📍 长篇小说/归墟执灯录 · 第1卷 · 第1章 · 字数 5175 已质检」，**只有 1 个状态栏**（AR72 缺陷 94 修复持续有效） |

### 本轮测量教训（记为排除项，不是产品缺陷）

1. **`app.commands.executeCommandById` 必须用完整 id**（`novel-writer-ai:novel-writer-xxx`）；
   只给短 id 返回 false 且无任何提示。
2. **密钥未解锁会让所有 AI 命令静默挂起**：`apiKey` 为 `aes256…` 密文、
   `hasSessionPassword() === false` 时，请求排在永远不会出现的口令框后面。
   本次一度把「元素提取挂 5 分钟」误判为 AI 预算缺陷；解锁后同一调用 2.1 秒返回。
3. **不要在同一进程里覆写插件实例方法做钩子**：为追踪调用链覆写
   `commandUiPort.openVersionHistory` 后，该命令彻底不弹窗（`dev:errors` 也抓不到，
   因为异步 `onOpen` 的拒绝被吞）。`app:reload` 后同一命令立刻正常
   （标题「📜 版本历史 - 第1章」、5 个真实版本、11,470 字符完整界面）。
4. **视图内容不一定在 `contentEl`**：知识库/指纹库把内容挂在 `containerEl` 下的
   `.nw-kb-main-layout` / `.nw-fingerprint-main-layout`，只查 `contentEl.children`
   会误判成「空白视图」。
5. **巡检等 850ms 对 AI 命令不够**：元素提取真实耗时 19 秒。判定「无结果」前
   必须先区分「没触发」与「还在跑」。

## 第五阶段：端到端链路实测（AR77 第二阶段，2026-12-07）

用户要求「测尚未覆盖的部分」——即含真实 AI 调用的端到端流程。这一轮在真实项目
「归墟执灯录」上从第 2 章（`status: written` 未结算）实跑，暴露出 6 个缺陷。

### 127（P1，已修）空模板分析报告被当成真报告，结算只给一句空指引

- **复现**：第 2 章点「执行结算」→ 提示「分析报告未解析出可应用指令（UPDATE_*/NEW_*/RELATION 等），
  本次未执行结算；**请检查报告，或改用轻结算**」。
- **真问题**：这条路径上**根本没有轻结算入口**——弹窗只有「执行结算」一个按钮，
  `settleChapter` 的 `confirm('light-settlement')` 只在「报告文件缺失」时才问。
  用户读完提示，无从「改用轻结算」，等于什么都没发生。
- **修复**：`engine/settlement-service.ts` 的 `empty-instructions` 分支改成可处置岔口——
  如实说明「报告存在但没有可应用指令」，再问是否降级轻结算；同意就真的执行。
  UI 侧确认框按成因区分标题（「未找到分析报告」/「分析报告没有可应用指令」）。

### 128（P1，已修）项目初始化预建的空产物被当成「已生成报告」

- **根因**：初始化会预建 `第N章_分析报告.md` / `第N章_质量控制.md`，内容是模板副本、
  frontmatter 为 `step_status: pending` + `step_model: ""`。旧实现只判断「文件是否存在」。
- **实测对照**：
  | 文件 | 大小 | 状态 |
  |---|---|---|
  | `第1章_质量控制.md` | 真实 AI 产出，`step_usage` 24,389 token | ✅ |
  | `第2章_质量控制.md` | **347 字节**，正文是未替换的 `${chapNum}` / `${outlineContent}` | ❌ |
  | `第2章_分析报告.md` | **1,001 字节**，全是「（无则写「无新人物」）」占位符 | ❌ |
- **修复**：新增 `isUnrenderedStepArtifact()`——`step_status` 为 `pending/draft/空`，
  或正文残留 `${...}` 模板变量，即视为未生成。结算据此把「未生成的模板」与「没有报告」
  区分开（原因文案不同，都走轻结算）。
- **边界**：没有 `step_status` 字段的旧数据/手写报告**不误伤**（放行）。

### 129（P1，已修）frontmatter 块列表解析不了，轻结算零更新却报成功

- **复现**：轻结算提示「✅ 轻结算完成（8888 字）」、正文 `status` 改为 `settled`，
  但 `出场记录.md` 没追加第 2 章、实体卡也没更新。
- **根因**：`parseFrontmatterFromText` 是逐行正则 `^([^:]+):\s*(.*)# 对抗性代码审查报告（2026-12-05，AR1 第一轮 + AR2 第二轮 + AR3 第三轮 + AR4 第四轮 + AR5 第五轮 + AR6 第六轮 + AR7 第七轮 + AR8 第八轮 + AR9 第九轮 + AR10 第十轮 + AR11 第十一轮 + AR12 第十二轮 + AR13 第十三轮 + AR14 第十四轮 + AR15 第十五轮 + AR16 第十六轮 + AR17 第十七轮 + AR18 第十八轮 + AR19 第十九轮 + AR20 第二十轮 + AR21 第二十一轮 + AR22 第二十二轮 + AR23 第二十三轮 + AR24 第二十四轮 + AR25 第二十五轮 + AR26 第二十六轮 + AR27 第二十七轮 + AR28 第二十八轮 + AR29 第二十九轮 + AR30 第三十轮 + AR31 第三十一轮 + AR32 第三十二轮 + AR33 第三十三轮 + AR34 第三十四轮 + AR35 第三十五轮 + AR36 第三十六轮 + AR37 第三十七轮 + AR38 第三十八轮 + AR39 第三十九轮 + AR40 第四十轮 + AR41 第四十一轮 + AR42 第四十二轮 + AR43 第四十三轮 + AR44 第四十四轮 + AR45 第四十五轮 + AR46 第四十六轮）

> 任务：`DSH-20261205-AR1` / `AR2` / `AR3` / `AR4` / `AR5` / `AR6` / `AR7` / `AR10` / `AR11` / `AR12` / `AR13` / `AR14` / `AR15` / `AR16` / `AR17` / `AR18` / `AR19` / `AR20` / `AR21` / `AR22` / `AR23` / `AR24` / `AR25` / `AR26` / `AR27` / `AR28` / `AR29` / `AR30` / `AR30H` / `AR31` / `AR32` / `AR33` / `AR34` / `AR35` / `AR36` / `AR37` / `AR38` / `AR39` / `AR40` / `AR41` / `AR42` / `AR43` / `AR44` / `AR45` / `AR46`——多视角对抗性审查，只记录**已复现**的真实缺陷；每条缺陷必须给出可复现路径与用户可感影响，修复后补回归测试。
> 用户要求（m01650）：不做大文件拆分（避免开发文档索引失效），转向代码对抗性审查，找真实 bug、验证完整使用路径影响、进一步完善代码。

## 审查方法

| 视角 | 关注点 | 本轮结论 |
| --- | --- | --- |
| 数据一致性 / 并发 | 读-改-写竞态、锁边界、节流写入 | 发现缺陷 1（会话存档清空竞态） |
| 持久化格式 | frontmatter 文本合成、YAML 合法性、重复键 | 发现缺陷 2、3 |
| 写入口安全 | Agent 文件工具、删除/移动/路径穿越、正文强制通道 | 复核通过，未发现新缺陷（前几轮 S3 系列加固仍有效） |
| 定时器 / 异步清理 | setInterval 清理、fire-and-forget Promise | 复核 6 处 setInterval 均有对应 clear；`.then` 无 catch 的 5 处均为队列串行模式，非缺陷 |
| 解析边界 | 卷/章号解析、路径判定、名称清洗、正则拼接 | 第二轮（AR2）发现缺陷 4：4 处把项目路径拼进 `new RegExp`，项目名含元字符时卷列表恒空；第三轮（AR3）全仓普查动态正则（1105 个源码文件）发现缺陷 5：伏笔名未转义 |
| 多实现一致性 / 归属语义 | 同类能力多套实现、数据落盘归属、死字段 | 第四轮（AR4）发现缺陷 6：续写规划两个建章/生成入口忽略大纲卷归属，多卷项目新章节全部落进最后一个已存在卷 |
| 唯一真源自洽性 | 旧值/别名登记是否与判定函数一致、消费方是否绕开真源 | 第五轮（AR5）发现缺陷 7：`chapter-status` 内部已结算别名表与判定列表不一致，旧值 `已完稿` 章节会被降级并重复结算 |
| 持久化格式 × 全路径归属 | 表格列下标是否随表头漂移、frontmatter 格式兼容（LF/CRLF/BOM）、快照消费方是否拿到真数据 | 第六轮（AR6）发现缺陷 8：跨卷状态快照按固定下标取伏笔状态列，未揭示伏笔漏采、已回收行误采、空占位行造假；CRLF 人物卡整张跳过 |
| 全路径归属 × 死占位 | 调用存在是否等于效果存在：清理是否真的删行、注入是否命中现行模板 | 第七轮（AR7）发现缺陷 9、10：重建章节台账清理按裸 split 下标读列，实际是空操作；分卷大纲解析只认旧两列表头，且替换旧占位恒不命中 |
| 表格解析 × 业务消费方 | 裸 split 固定下标是否随表头漂移、解析到的数据是否真有业务消费方 | 第八轮（AR8）发现缺陷 11、12：结构化约束块的高重要度伏笔永不生成；生成后校验的伏笔逾期恒不报。根因同为裸 split 列下标整体偏移 1 |
| 大纲表格 × 提示词变量 | 专题表是否按表头取列、章节单元格是否走唯一真源、变量是否真有提示词消费方 | 第九轮（AR9）发现缺陷 13：分卷大纲「伏笔布局规划」空单元格错列 + 「第N章」写法解析失败，「本章计划伏笔操作」几乎永不进入提示词 |
| 输出契约 × 摘要提取 | 提示词要求的字段形态与实际输出/解析形态是否一致、「只有标题的非空串」是否被当成有效内容 | 第十轮（AR10）发现缺陷 14：卷摘要提取只认 Markdown 标题小节，而 AI 按契约输出 `- **字段**：` 行，前情提要/前序卷摘要恒为空壳 |
| 改名迁移 × 路径重写 | 同一批次内「旧值」是否是新值的前缀（级联替换）、替换串里的 `$` 是否被展开成匹配片段、迁移后旧路径引用是否仍可解析 | 第十一轮（AR11）发现缺陷 15、16：改名时附件目录被二次替换成 `书A22-<hash>`；名称含 `$&` 时头像/元数据替换串被 JS 展开 |
| 多实现 × 全路径消费 | 同一能力是否还有第二套实现未被收口、其解析是否已跟随共享真源、空占位行/异常格式会不会变成业务数据 | 第十二轮（AR12）发现缺陷 17：跨卷快照的第二实现漏采 CRLF/BOM 人物卡、把伏笔库模板占位行当成空名伏笔 |
| 迁移数据保全 × 多实现 | 迁移器是否按当前模板解析、派生视图是否保留 frontmatter/字段、空派生视图是否静默空转 | 第十三轮（AR13）发现缺陷 18：台账迁移当前模板丢主线纪元/对应章节/影响、伏笔库读到 0 条；知识库派生丢 frontmatter |
| 诊断输出 × 表格真源 | 只读诊断/报告类消费方是否也按表头映射读表，固定下标在模板升级后是否失准 | 第十四轮（AR14）发现缺陷 19：流程诊断报告的未揭示伏笔统计把「相关人物」当状态列 |
| 派生看板 × 表格/实体真源 | 结算后重写的派生看板是否按表头取列、实体字段是否与各类模板一致、LF-only 解析在 CRLF 数据上是否整张丢 | 第十五轮（AR15）发现缺陷 20：信息债看板伏笔统计取最后一格当状态、CRLF 人物卡全判缺失；叙事总览三张表贴错源数据且列数错位 |
| 事件接线 × 统计台账 | rename/delete 等 vault 事件是否都接到状态迁移、迁移是否只改键不造 delta | 第十六轮（AR16）发现缺陷 21：正文改名/卷目录重命名后写作统计被整章重复计入 |
| 提示词上下文 × 台账数据源 | 「已有元素」是否从数据真源读取、正文表格数据是否被漏掉、读取失败是否降级、frontmatter 是否兼容 CRLF | 第十七轮（AR17）发现缺陷 22：开书规划只读 frontmatter，伏笔库/时间线看板正文数据恒不进入大纲提示词；CRLF 人物卡整张跳过 |
| 状态判定 × 表格分节 | 共享状态判定是否覆盖台账状态枚举、解析器是否按 `##` 分节与表头映射、同一数据源是否有多个消费方在用不同口径 | 第十八轮（AR18）发现缺陷 23：伏笔管理器固定下标/无视分节，信息债看板与正文注入的未揭示伏笔失真；共享状态判定漏「待回收」 |
| 角色卡解析 × 缩进/行尾 | 灵魂层与审查上下文提取是否依赖固定缩进或 LF 行尾、frontmatter 兼容性是否与共享真源一致 | 第十九轮（AR19）发现缺陷 24：4 空格/tab 缩进与 CRLF/BOM 人物卡的 9 个灵魂字段全部丢失、审查提示词整张跳过该角色 |
| 自动保存 × 切章生命周期 | 防抖 key 是否跨目标复用、切章/重渲染/销毁前是否先落盘、迟到回调会不会写错章节 | 第二十轮（AR20）发现缺陷 25：润色编辑器 500ms 防抖跨章复用同键，旧章末段编辑丢稿、迟到回调污染新章 `stepResults` |
| 失败语义 × 状态压缩 × 确认授权 | 结算失败/部分失败的数据状态是否原样传递给用户、确认回调是否按拒绝原因分别授权 | 第二十一轮（AR21）发现缺陷 26、27、28：轻结算部分失败被报成成功；回滚不完整与附加步骤未回滚被统一说成「已回滚」；`allowLight` 绕过已结算重跑守卫 |
| 文本编码 × frontmatter 边界 | 同一 frontmatter 边界判定是否在多个解析器各自实现、CRLF/BOM 是否被静默漏解析、解析失败是否变成「成功的空操作」 | 第二十二轮（AR22）发现缺陷 29、30：CRLF/BOM 正文的轻结算不更新任何实体却报成功；仓储层把 CRLF 章节读成空元数据 |
| 实体写回 × 值对象降级 / 文本编码 | 仓储 save 拿到的是值对象还是被 `toJSON()` 降级后的普通对象、降级后是否被静默 catch 掉；实体卡 body 剥离是否只认 LF、CRLF/BOM 卡写回会不会出现第二段 frontmatter | 第二十三轮（AR23）发现缺陷 31、32：CRLF/BOM 实体卡 body 残留整段 YAML；实体状态同步的仓储写回恒抛错被静默回退、缓存不失效 |
| 迁移写失败 × 用户可见结果 | 逐文件写入失败是否被计数并上报、聚合结果是否虚报 applied、全失败与部分失败是否仍显示成功 | 第二十四轮（AR24）发现缺陷 33：笔记级迁移写失败被吞，UI 与 Agent 报「迁移完成 / 无需迁移」 |
| 章节枚举口径 × 创作模式 | UI 与 Agent 是否共用同一「章节/单元」枚举口径、短篇/剧本单元是否被长篇扫描遗漏、枚举为空是否被当成「没有问题」 | 第二十五轮（AR25）发现缺陷 34：短篇/剧本文面体检恒「未发现问题」，UI 弹窗与 Agent 端口存在两套枚举实现 |
| 迁移失败 × 用户可见结果 | 迁移服务已收集的 failures/cards 是否被 Agent 端口透传、工具是否用计划摘要冒充执行结果、dry-run 与真实执行是否区分 | 第二十六轮（AR26）发现缺陷 35：Agent 台账/知识库迁移在回滚或部分失败时仍报「迁移完成」 |
| 取消 / 异步续体 × 生命周期 | 取消信号在引擎出口与控制器续体两处是否都生效、旧续体是否会写回新一轮或新目标单元、取消后状态提示与磁盘内容是否一致 | 第二十七轮（AR27）发现缺陷 36：取消后已流出的半截正文被当完整结果写回，迟到续体覆盖新一轮/新单元 |
| 结算产物 × 失败可见性 | 结算成功后结算表/快照/总览的写入失败是否有用户可见通道、批量入口是否把警告带回汇总、只写日志是否等于用户无感 | 第二十八轮（AR28）发现缺陷 37：步骤流与批量入口只写 console 日志，用户看到「章节结算完成」却缺产物 |
| 选区定位 × 文本替换 | 「替换用户选中的内容」是否按位置而不是按文本首次出现、同一段文本重复出现时落点是否正确、替换串里的 `$&` 是否被当成替换模式 | 第二十九轮（AR29）发现缺陷 38：选中段落润色按首次出现替换，重复段落改错位置且 `$&` 被展开 |
| 质量告警 × 消费方 | 引擎产出的 warnings 是否真有界面消费方、校验结果是否只取 errors、提示缺失是否等于「已完成」 | 第三十轮（AR30）发现缺陷 39：场景展开的 warnings 全链路无消费方，缺对话骨架/名场面/状态变化仍提示完成 |
| 替换串安全 × 工具脚本 | 是否把人工输入/用户文本直接当 `String.replace` 的替换参数（`$&` / `$1` / `` $` `` 会被展开）、脚本产物本身是否有回归 | 第三十轮（AR30H）发现缺陷 40：`handoff.mjs` 的 `--delivered` 含 `$&` 时复制整块快照，把 HANDOFF 撑到 14 行并拦下 `check:automation` |
| 实体改名 × 名称键真源 | 改名时是否按实体类型保留名称键（人物 `姓名` vs 势力/地点/物品 `名称`）、BOM 开头是否被当成无 frontmatter、替换串是否按字面写入、冲突时是否先写内容 | 第三十一轮（AR31）发现缺陷 41、42：实体管理改名把人物卡 `姓名` 写成 `名称`（人物变「未知角色」），BOM 文件写出第二段 frontmatter、`$&` 被展开；冲突时先改内容再跳过，内容与文件名不一致 |
| 上下文注入 × 项目身份/数据源 | 项目根是否走项目真源（模式库嵌套目录）、伏笔是否读当前单文件表格、实体卡 frontmatter 是否容忍 CRLF/BOM | 第三十二轮（AR32）发现缺陷 43：嵌套项目只取路径首段当项目根，实体与伏笔全部检索落空；缺陷 44：伏笔仍按逐文件 frontmatter 读取且跳过伏笔库.md、人物卡 LF-only 正则 |
| 完整性校验 × 文本编码 | 向导完整性检查的 frontmatter 解析是否容忍 BOM/CRLF、自动补全是否保留既有字段、误判是否会把已完成步骤降级 | 第三十三轮（AR33）发现缺陷 45、46：BOM 世界观打开向导即被整段重写并丢自定义字段；CRLF 文笔风格 / BOM 实体卡被判未完成并降级步骤 |
| 备份完整性 × 扫描失败语义 | 扫描阶段目录读取失败是否被当作空目录、备份结果是否只统计复制失败、UI/Agent 是否仍报「完成」 | 第三十四轮（AR34）发现缺陷 47：元文件子目录读不出来被当成空目录，整棵子树缺失仍报「备份完成」，顶层失败还误报「元文件为空」 |
| 实体状态同步 × 类型分支/失败可见性 | 检测阶段承诺的类型是否都有落盘分支、提示数字是按检测条数还是实际写入数、非人物变化与未匹配人物是否被静默丢弃 | 第三十五轮（AR35）发现缺陷 48：自动同步检测六类却只写人物，界面按检测条数报「已更新 N 位角色」，其余类型/未匹配项全部静默丢弃 |
| 派生视图重建 × 失败可见性 | 单元读取失败是否被当成空文件、重建结果是否只统计写入失败、UI/Agent 是否用摘要冒充执行结果 | 第三十六轮（AR36）发现缺陷 49：短篇/剧本派生大纲重建读取失败的单元被当作空节，写盘失败与读取失败都不进提示，命令与 Agent 工具仍报「重建完成」 |
| 项目速览 × 创作模式/进度口径 | 侧栏/统计入口是否固定用长篇章节扫描器、短篇/剧本单元是否被漏数、进度单位是否与项目模式一致 | 第三十七轮（AR37）发现缺陷 50：项目速览固定走 scanProjectChapters，短篇/剧本已写多节/多集仍恒显示 0/0 |
| 生成标记 × 成功提示语义 | 引擎为「已保留但不达标」内容追加的质量标记是否都被消费方识别、标记常量是否单一真源、漏识别是否被报成完全成功 | 第三十八轮（AR38）发现缺陷 51：全书规划 5 类质量注释只识别 2 类，蓝图降级/跨卷关键问题/全局章号缺口被报成「全书规划已生成」 |
| 蒸馏回写 × 失败可见性 | writeback 模式的回写结果是否逐章收集、单章失败/部分权威数据失败是否透传、UI 与 Agent 是否仍报「已回写」 | 第三十九轮（AR39）发现缺陷 52、53：批量蒸馏 writeback 单章回写失败被吞仍报已回写；单章结算忽略 backflowErrors 只报回写完成 |
| 章节归属 × 表格回写 | 跨容器拖拽是否只改显示序号而不移动数据行、回写定位（文件/行号）是否随移动更新、保存后是否重新解析、成功提示是否覆盖真实结果 | 第四十轮（AR40）发现缺陷 54：情节画布跨卷拖拽只改章号不回写卷归属，章节行留在原卷文件、目标卷缺失且提示保存成功 |
| 排序交互 × 未保存标记 | 点按/拖拽两种排序入口是否都标记未保存、关闭弹窗是否触发确认、成功提示是否让用户误以为已落盘、边界移动是否误标脏 | 第四十一轮（AR41）发现缺陷 55：章节树 ▲▼ 点按排序只改内存不标 dirty，关闭弹窗静默丢弃顺序且无提示 |
| 持久化损坏 × 读-改-写语义 | 索引/数据文件解析失败或读不出时是否被当成空集合、空集合参与的「合并 + 覆盖写」是否会洗掉真数据、损坏原文是否留档、留档失败是否仍继续覆盖 | 第四十二轮（AR42）发现缺陷 56：语料库索引读坏/读不出被当空库，任意一次写入静默覆盖整库且不留档 |
| 持久化损坏 × 同类数据文件 | 同一防护范式是否覆盖到其它「读失败 → 空集合 → 合并覆盖写」的文件（互动点、读者选择记录等） | 第四十三轮（AR43）发现缺陷 57：读者互动的 `interactions.json` 与 `responses/<章节>.json` 同形态——一次保存/删除静默覆盖全部互动点与选择记录；「展示降级、写入口留档/中止」规则现覆盖语料库与读者互动两个模块 |
| 持久化损坏 × 自动记录链 | 质量面板的自动记录文件是否同样「读失败 → 空集合 → 合并覆盖写」、写入是否由用户主动触发还是后台自动发生、损坏后能否从界面察觉 | 第四十四轮（AR44）发现缺陷 58：`校验历史.json` / `四项校验.json` 读坏被当空历史，一次生成后校验或正文保存自动记录就覆盖整份历史/全部章节快照且不留档 |
| 持久化损坏 × 迁移写路径 | ID 登记表（卡片/跨卷引用的主键登记）损坏后是否被当空表继续「分配 + 覆盖写」、迁移中的 ID 分配是否与实际卡片路径闭环、分配失败是否仍落盘临时 ID | 第四十五轮（AR45）发现缺陷 59、60：登记表读坏被当空表，一次迁移静默清空全部既有 ID 并从 0001 重发；台账迁移给已有正式 ID 的卡重复分配、登记表存临时路径、分配失败仍覆盖看板 |
| 持久化损坏 × 后台记账链 | 每次 AI 调用自动追加的用量账本是否也「读失败 → 空账本 → 整表覆盖写」、损坏是否留档、读不出时是否继续记账并覆盖 | 第四十六轮（AR46）发现缺陷 61：AI 用量账本 `usage-ledger.json` 读坏/读不出被当空账本，下一次 AI 调用用 1 条新记录覆盖全部历史 token/费用数据且不留档 |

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

### 4（P1）项目名拼进正则导致四个弹窗卷列表恒空——含正则元字符的项目名相关功能不可用

- **位置**：`ui/continue-chapters-modal.ts:625`（`getVolumes`）、`ui/rebuild-chapters-modal.ts:112`（`populateVolumes`）、`ui/diagnose-writer-modal.ts:143`（`populateVolumes`）、`ui/cross-volume-state-modal.ts:82`（`populateVolumes`）
- **复现**：项目文件夹名为 `书(修订)`（或含 `[`、`+`、`{1}` 等）——`shared/project-name.ts#isSafeProjectFolderName` 只拦 `\\ / : * ? " < > |`，这些字符合法；Agent 改名、AI 自动改名、手工/同步得到的项目文件夹都可能带它们。旧实现 `f.path.match(new RegExp(\`${project}/(?:正文|步骤结果)/(第\\d+卷)/\`))` 把项目名原样拼进正则：`(` 会形成捕获组导致整段匹配变形、`[` 会抛 `Invalid regular expression`，弹窗只显示「未找到卷目录」。
- **影响**：卷下拉恒空 → 依赖选卷的**续写章节、重建章节、全插件诊断、跨卷状态快照/恢复**对这类项目整体不可用，且无报错提示，用户只能看到「未找到卷目录」。同一路径匹配在 `ui/project-utils.ts:261` 却是先转义再拼——属同类能力多套实现、其中 4 处漏了转义。
- **修复**：`shared/paths.ts` 新增 `volumeDirFromProjectPath(filePath, project)` 与 `collectVolumeDirs(filePaths, project)` 安全真源：先 `startsWith(project + '/')` 划项目边界（防「书A」误吃「书AB」），再对项目内剩余路径用**不含项目名**的固定正则取卷目录名；4 个弹窗改走该函数，卷序统一 `parseVolumeNumberFromText` 数字排序（顺带修掉跨卷弹窗 `sort()` 字典序把第 10 卷排到第 2 卷前的旧问题）。
- **回归测试**：`tests/unit/shared/volume-dir-from-project-path.test.ts`（9 条：正文/步骤结果路径、元字符项目名、前缀碰撞、项目外、空参数、反斜杠归一化、去重顺序）；`tests/unit/ui/modal-volume-listing.test.ts`（6 条：4 个弹窗在 `长篇小说/书(修订)` 下均能列出 `第1卷/第2卷/第10卷`、空态文案、其它项目不混入）。把源码改动 stash 后跑弹窗测试为 **5 failed / 1 passed**；恢复后 15/15 通过。

### 5（P1）伏笔名含正则元字符导致增强分析崩溃 / 误判伏笔已回收

- **位置**：`engine/analysis-report-engine.ts:862` `isForeshadowRecovered()`（7 条回收词 pattern 直接拼接伏笔名）；同文件 `analyzeItemEntities()`（:710）对名字是转义过的，属同类能力两套实现、其中一处漏转义。
- **复现**：伏笔库 `${project}/02-时间线与伏笔/伏笔库.md` 的「伏笔名称」单元格属于用户/AI 可写数据。①填 `血玉(上`（未闭合括号）→ 步骤 9「增强分析」抛 `SyntaxError: Invalid regular expression: /血玉(上.*终于/: Unterminated group`；②填 `血玉(上)` 或 `灵剑[真]`（合法文件名级别的括号/方括号）→ 名字被当成分组/字符类，正文出现不含字面名的句子（如「血玉上终于有人认了出来」）即被判为「已回收」；③名称单元格留空 → `new RegExp('')` 匹配任意文本，凭空造出一条空名的已回收记录。
- **影响**：①整条增强分析中断（步骤 9 报「分析失败」，同批其它维度的结果一并拿不到）；②`applyReportChanges` 会把伏笔库该行状态改成「已回收」——用户明知未回收的伏笔被标成已回收，后续伏笔提醒/结算/大纲预警全部失真，属数据污染；③空名记录混入报告与回写。
- **修复**：`analyzeForeshadows` 循环跳过空名称行；`isForeshadowRecovered` 增加空名守卫并先 `const escaped = this.escapeRegex(name)`，7 条 pattern 全部改用 `${escaped}`（与 `analyzeItemEntities` 同口径）。
- **回归测试**：`tests/unit/engine/analysis-report-foreshadow-regex.test.ts`（5 条：未闭合括号不抛错、括号/方括号不被当分组字符类、回收词在字面名之前的正常用例仍能识别、空名行不产生记录）；旧实现 4 failed / 1 passed，修复后 5 passed。

### 6（P1）续写规划多卷建章落错卷——第2卷起的章节永远建不出来，新章正文写进第1卷

- **位置**：`ui/continue-chapters-modal.ts`——`autoCreateChapters()`（原 :216）、`autoGenerateContents()`（原 :372）都调 `findVolumeForChapter(project, chapter.num)`；`detectContinuePoint()`（原 :163）展示的续写卷也来自同一处。`parseOutlineChapters()` 早已把分卷大纲的 `### 第N卷` 归属写进 `ChapterInfo.volume`，但全文件没有消费方（死字段）。
- **复现**：项目有分卷大纲「第1卷：第1-2章；第2卷：第3-4章」，第1章正文已存在。点「自动创建章节」：`findVolumeForChapter` 只能凭「该卷下是否已有本章正文」反推卷——新建的第2/3/4章在任何卷都没有正文，遍历到的卷里只有第1卷目录，于是全部返回第1卷；第3、4章建在 `正文/第1卷/` 与 `步骤结果/第1卷/`，第2卷目录根本不会出现。跑真实的 `autoCreateChapters` 复现：旧实现 `pjBodyFile(project, 2, 3)` 不存在、`pjBodyFile(project, 1, 3)` 存在。
- **影响**：多卷项目（全书规划默认产出多卷大纲）的「自动创建章节 / 自动生成续写内容 / 检测续写起点」从第2卷开始整体失真——章节文件按错误的卷归档，第2卷及以后永远建不出来；「自动生成续写内容」还会把第2卷章节的正文写进第1卷（后续按卷读取的跨卷状态、卷简介、分卷导出、卷内审核都找不到这些章），用户只能手工搬文件；检测结果展示的卷也与实际落盘卷不一致（旧实现同样显示最后一个已存在卷）。
- **修复**：新增 `resolveChapterVolume(project, chapter)`，明确归属优先级：①已有本章正文的卷（保持历史位置，避免把已有章节复制到另一卷）；②大纲里的 `chapter.volume`（分卷大纲是权威来源）；③旧版单文件大纲没有卷头时才回退 `findVolumeForChapter` 粗判。建章、生成、检测三个入口统一走它；`findVolumeForChapter` 降级为纯兜底并改注释说明。
- **回归测试**：`tests/unit/ui/continue-chapters-volume.test.ts`（4 条：两卷大纲自动建章落第2卷且不在第1卷重复建章、`resolveChapterVolume` 三级优先级、三个入口接线、旧版无卷头大纲回退）。把源码换回旧实现后 3 failed / 1 passed（回退用例旧实现也通过），修复后 4 passed。

### 7（P1）章节状态唯一真源内部不一致——已结算章节被降级为 written 并重复结算

- **位置**：`shared/chapter-status.ts`——`STATUS_ALIASES`（:19-34）把 `settled` / `已结算` / `已完稿` / `已完成` / `done` 都映射为 settled，但 `SETTLED_STATUS_VALUES`（:89）只登记 `settled` / `已结算` / `已完稿`；`isChapterSettledText`（:131）与 `parseChapterStatus`（:145）用的是这个漏登记的列表。附带 `readFrontmatterStatus`（:118）识别不了 YAML 行内注释。
- **复现（全路径）**：①旧版插件真实写入的 `status: 已完稿` 章节（`shared/format-constants.ts:183` 是旧版真实值，`engine/settlement-engine.ts:878` 注释明确「旧值 已完稿 保留兼容」）→ 普通续写或协同自动保存触发 `engine/body-writer.ts:508` 的 `applyInvariants`，旧实现只认 `settled`/`已结算`，把状态降级成 `written`；②`ui/full-writer/batch-targets.ts:67 isBodySettled` 经 `isChapterSettledText` 判定 → `ui/full-writer/chapter-orchestrator.ts:137`、`engine/step-settlement.ts:154`、`engine/settlement-service.ts:127` 都认为未结算，批量续跑/再次结算按追加语义重写伏笔、关系、时间线（`ui/full-writer/batch-pipeline-runner.ts:195` 注释写明「重跑会写出重复行」）；③`status: 已完成` / `done`（`STATUS_ALIASES` 已声明接受，用户可在 Obsidian 属性面板手改）时，同一条正文在「结算徽章/批量目标」与「已结算判断」两个入口结论相反；④`ui/states/chapter-state-manager.ts:333` 的自写字面量漏 `已结算`/`已完成`/`done`，结算后 mtime 变化把质量控制/分析报告/修正记录误标过期；⑤`engine/settlement-engine.ts:1911` 的 `/^(?:settled|已结算|已完稿)$/` 漏别名，附加步骤失败后无法把状态降回 written 供重试（重试被幂等跳过）。
- **影响**：旧项目所有 `已完稿` 章节一旦续写就被判未结算 → 批量续跑重复写入伏笔/关系/时间线（结算按追加语义，重复行污染台账）；「重新结算」不再弹确认；导出/项目体检/结算徽章与真实状态相反；修正步骤的过期标脏失效，结算后新增的修正不会标脏。
- **修复**：`SETTLED_STATUS_VALUES` 补齐 `已完成` / `done` 并注释必须与 `STATUS_ALIASES` 一致；`isChapterSettledText` 委托 `isSettledStatus`、`parseChapterStatus` 委托 `normalizeChapterStatus`（保留 pending/待写 → unknown 的旧展示语义）；新增 `cleanStatusRawValue` 并在 `readFrontmatterStatus` 去行内注释与成对引号；`engine/body-writer.ts`、`engine/settlement-engine.ts`、`ui/states/chapter-state-manager.ts` 三处自写判定改走 `isSettledStatus`。
- **回归测试**：5 个测试文件共 87 条（`tests/unit/shared/chapter-status.test.ts`、`chapter-status-consistency.test.ts`、`tests/unit/ui/batch-pipeline-runner.test.ts`、`tests/unit/engine/body-writer.test.ts`、`tests/unit/ui/chapter-state-recognition.test.ts`）——新增别名判定、行内注释解析、旧值不降级（complete 级写入循环 `已完稿`/`已完成`/`done`）、别名不标脏全路径用例。修复前 7 failed / 80 passed，修复后 87 passed。

### 8（P1）跨卷状态快照按固定列下标取伏笔状态——未揭示伏笔几乎全丢，已回收行被误当未揭示

- **位置**：`engine/cross-volume-snapshot-service.ts` `generateCrossVolumeSnapshot()`（未揭示伏笔段与人物卡段）。同一文件还有卷号自写 `\d+` 正则、人物卡 frontmatter 只认 LF 两处解析缺陷，随本缺陷一并收口。
- **复现**：伏笔库 `${project}/02-时间线与伏笔/伏笔库.md` 是模板生成的 8 列表（`# | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态`）。旧实现跳过表头后执行 `const status = cols.length >= 6 ? cols[5] : cols[1] || ''`——第 6 列实际是「相关人物」，状态在第 8 列。于是：①未回收表里「相关人物」已填的伏笔（最常见情况）→ `cols[5]` 非空且不含「未揭示」→ 整条漏掉；②未回收表里「相关人物」留空的行 → `status === ''` 反而命中，靠巧合算对；③已回收表第 6 列是「关联主线」，旧行该列为空时被当成未揭示伏笔混入；④模板里每张表的全空占位行也会生成一条空名伏笔。人物卡段用 `/^---\n([\s\S]*?)\n---/` 只认 LF，Windows CRLF 或带 BOM 的人物卡整张跳过；`pick()` 的 `new RegExp` 也不剥 CRLF 取值。
- **影响**：跨卷状态快照「未揭示伏笔」段几乎总是「（无活跃伏笔）」，下一卷写作继承不到该卷埋下的伏笔（跨卷一致性风险）；同时混入已回收条目、空名条目，人物聚合为空。Agent 工具 `generate_cross_volume_snapshot` 汇报「聚合 N 个人物、M 条未揭示伏笔」的两个数字也失真。该快照是跨卷续写的主要上下文来源，属用户可感的数据错误（且全程无报错）。
- **修复**：伏笔段改用权威解析器 `parseForeshadowLibrary(content, pjForeshadowDB(project))`（按 `##` 分节、按表头名映射状态列、空名称行丢弃、同 ID 去重），只取 `status === 'unrevealed'`；人物卡段改用 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF，多行值语义一致）；卷号改用 `parseVolumeNumberFromText` 唯一真源。
- **回归测试**：`tests/unit/engine/cross-volume-snapshot-service.test.ts` 4 条（8 列未回收表两条伏笔只收未揭示、模板全空占位行不产生伏笔、LF 人物卡聚合、CRLF 人物卡聚合）；旧实现 3 failed / 1 passed，修复后 4 passed。

### 9（P1）重建章节的台账清理按裸 split 下标读列——实际是空操作，旧伏笔/时间线行永远删不掉

- **位置**：`ui/rebuild-chapters-modal.ts:156` `removeChapterRows()`（:163 `const cols = line.split('|').map(s => s.trim())`；:165 表头判定 `cols[0] === '#' || cols[0].includes('---')`）。
- **复现**：模板伏笔库是 8 列表（`| # | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |`），时间线看板是 4 列表（`| 时间 | 对应章节 | 事件 | 影响 |`）。重建流程备份台账后调用 `removeChapterRows(pjForeshadowDB(project), cols => cols.length >= 4 && chapNames.includes(cols[3].trim()))` 与 `removeChapterRows(pjTimelineBoard(project), cols => cols.length >= 2 && chapNames.includes(cols[1].trim()))`。裸 `split('|')` 不去首尾空列，返回数组首元素是空串，所有列下标比 `shared/chapter-table.ts#splitTableCells` 大 1：伏笔表 `cols[3]` 实际是「重要程度」，永不等于「第N章」→ 一行都不删；时间线表 `cols[1]` 实际是「时间」，仅当某行「时间」列恰好写成「第N章」时才错删。
- **影响**：重建章节会重置目标章的骨架/大纲/信息规划并保留已写正文，本应同时删除伏笔库与时间线看板里这些章对应的行，实际全部残留。重建后上下文注入、信息债看板、跨卷状态快照仍引用已重建章节的旧伏笔/事件，与新骨架错配；用户只看到「已备份台账」却看不到清理效果，反复重建会累积重复行。
- **修复**：改走 `shared/chapter-table.ts#splitTableCells`（与其它表格读者同一真源），表头/分隔行改用 `isTableSeparatorLine()` + `cols[0] === '#'`；两个回调的列下标在去外层空列后正好对应「埋设章节」与「对应章节」。
- **回归测试**：`tests/unit/ui/rebuild-chapters-lock.test.ts` 的 fixture 换成真实 8 列伏笔表 + 4 列时间线表（旧 fixture 是 3 列自定义表 `| 伏笔 | 状态 | 章节 |`，裸 split 的错位下标恰好命中，把缺陷掩盖了），新增行为 5 条 + 接线 3 条；旧实现 10 failed / 5 passed（与缺陷 10 用例合计），修复后 15 passed。

### 10（P2）重建章节的分卷大纲解析只认旧版两列表头——核心冲突读不到，且注入点是死占位

- **位置**：`ui/rebuild-chapters-modal.ts#parseChapRows()`（旧实现只识别表头 `| 章号 | 核心冲突 |`）与重建循环里的 `outlineContent.replace('> 钩子内容：', ...)`。
- **复现**：现行分卷大纲模板（`engine/template-service.ts` 的 `volumeOutline`、`00-系统模板/分卷大纲模板.md`）章节规划表是 5 列 `| # | 章节 | 核心冲突 | 一句话概要 | 字数预估 |`，旧版才是两列。新版项目重建时 `parseChapRows()` 找不到两列表头 → 返回 `null`，核心冲突既不进大纲也不参与后续重置。另一条独立问题：即使解析成功，旧注入查找的是引用式占位 `> 钩子内容：`，而现行章节大纲模板（`engine/template-service.ts:132-160`、`00-系统模板/章节大纲模板.md`）写的是列表式 `- 钩子内容：`，`String.replace` 恒不命中 → 冲突从未写进大纲（死路径）。
- **影响**：重建章节后分卷大纲里的「核心冲突」为空或保留旧值，后续正文步骤按缺失冲突生成，重建本应带来的方向修正不生效；用户可感的字段丢失。
- **修复**：`parseChapRows()` 重写为逐行扫描：`### 第N卷` 标题切换目标卷（兼容 `第N卷：` / `第N卷 ` 后缀），表头行按列名定位（章号列 `/^(?:#|序号|章号|章节|章)$/`、冲突列含「核心冲突」），分隔行跳过，章号走 `parseChapterNumberCell`，冲突单元格内的 `|` 转全角；新增 `injectConflictIntoOutline()`：优先在现行 `- 钩子内容：` 前插入 `> 核心冲突：…`，兼容旧 `> 钩子内容：`，都没有时插到一级标题后。冲突列名与注入行前缀抽到 `shared/chapter-table.ts`（`VOLUME_OUTLINE_CONFLICT_HEADER` / `OUTLINE_CONFLICT_PREFIX`），避免解析与写入各写一份中文字面量、也避免界面语言切换改变库内表格解析。
- **回归测试**：同文件新增 `parseChapRows` 3 条（新版 5 列只取目标卷并忽略卷内爽点数字表、旧版两列兼容、无章节表或卷不存在返回 null）与 `injectConflictIntoOutline` 4 条（现行列表式 / 旧引用式 / 自定义无钩子行 / 冲突含 `$&` 不被替换展开）；旧实现 10 failed / 5 passed，修复后 15 passed。

### 11（P1）结构化约束块的高重要度伏笔永不生成——正文生成必须层缺少「不得改设定」约束

- **位置**：`services/constraint-block-service.ts:92-100` `assemble()` 的伏笔段。
- **复现**：伏笔库模板是 8 列表（`# | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态`）。旧实现逐行裸 `split('|')`（保留首尾空单元格，下标比 `shared/chapter-table.ts#splitTableCells` 大 1）后取 `name = cells[1]`、`importance = cells[4]`：`cells[1]` 实际是 `#` 序号、`cells[4]` 实际是「埋设章节」，`/高/.test(importance)` 永不命中 → 无论用户填多少高重要度未回收伏笔，`kind: 'foreshadow'` 约束块都是 0 条。
- **完整使用路径**：`main.ts:2190 buildConstraintBlocks()`（`createVaultConstraintDeps` 直接读伏笔库）→ `main.ts:2120 generateChapterBySceneLoop()` 把 `constraints.section` 放进 `createSceneBodyGenerator` 的 `injectForSceneBody` / `injectForSceneBodyLayers.system`；引擎/步骤入口 `engine/step-runner.ts:1757-1760`；协同写作 `engine/co-writer-engine.ts:1018-1033`（`settings.coWriteStructuredConstraints === true` 时调用）；UI 入口 `ui/advanced-maintenance-modal.ts:192/209`。
- **影响**：正文生成必须遵守层里少了「高重要度伏笔尚未回收，本章若涉及必须与埋设一致」这条约束——用户明明在伏笔库标了「高」，生成时模型拿不到，容易提前揭破或改设定；协同写作开着结构化约束也同样失效。现有 `tests/unit/services/constraint-block.test.ts` 只测 fact/voice，没有伏笔 fixture，所以一直全绿。
- **修复**：改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头映射列 + `##` 分节判定状态），只取 `state === 'unrevealed'` 且重要程度含「高」的行；已回收/已废弃/低重要度不再混入。
- **回归测试**：`tests/unit/services/constraint-block.test.ts` 新增 2 条（8 列模板下高重要度未回收项进入约束块、已回收高重要度项不进入；修复前第 1 条 `expected length 0`）。

### 12（P1）生成后校验的「伏笔逾期」恒不报——一条已落在取错列死路径上的历史修复

- **位置**：`services/post-generation-check-service.ts:122-147` `checkForeshadowOverdue()`。
- **复现**：旧实现 `const name = cells[1]`、`const planned = chapterNumber(cells[3]) ?? 0`（裸 split 固定下标）。8 列标准模板下 `cells[1]` 是 `#`、`cells[3]` 是「重要程度」→ `chapterNumber('高')` 为 null → `planned <= 0` 恒成立，所有行被 `continue` 跳过，「计划回收逾期」检查项永远为空。**更值得注意的是**：原代码在 `:132-134` 有一段注释与修复历史——「章节引用可能是中文数字（第八章），与 chapterNumOf 同走 shared/chapter-ref，否则中文数字计划回收永远解析失败，逾期伏笔被静默漏报」——这条修复本身正确，但落在 `cells[3]` 这个取错列的死路径上，实际效果为零（与用户警告的「修复落在死路径」同型）。
- **完整使用路径**：`runPostGenerationCheck()`（:80-85）生成后依次执行场景覆盖/伏笔逾期/节奏/矛盾；结果进入质量面板、定向修订与 Agent 工具。
- **影响**：用户按「计划回收：第8章」埋下的伏笔到第12章仍未回收时，生成后校验不会给任何提醒，质量面板、定向修订建议与 Agent 自检都拿不到这条风险。
- **修复**：改走共享解析器，只对 `state === 'unrevealed'` 的行取 `plannedReveal`；章节引用仍走 `shared/chapter-ref#chapterNumber`（中文数字/阿拉伯数字都支持），已回收/已废弃行不再参与逾期统计。
- **回归测试**：`tests/unit/services/post-generation-check.test.ts` 新增 1 条 8 列标准模板全路径用例（逾期给出 1 条 warn 且含名称与计划章；修复前 `expected [] to have length 1`）；原有 4 列旧平表与中文数字用例继续通过（按表头映射后取列正确）。

### 共享修复：`shared/foreshadow-table.ts` 从「名称/状态」扩展为完整表格真源

- **原因**：`services/` 层按 `scripts/check-dependencies.mjs` 只允许依赖 `domains/shared/core`，不能 import `engine/ledger/ledger-parse.ts`；而两个服务需要「名称 + 状态 + 重要程度 + 计划回收」。
- **扩展**：`ForeshadowTableRow` 增加 `state`（复用 `shared/foreshadow-status.ts#parseForeshadowRevealState` 真源）/`importance`/`plannedReveal`/`buryChapter`；解析从「只看第一张表表头」改为逐表识别表头 + `##` 分节判定（未回收/已回收/已废弃三张表的列结构不同）；历史平表与旧无表头格式继续兼容，内联补全消费方行为不变。
- **回归测试**：新增 `tests/unit/shared/foreshadow-table.test.ts` 8 条（标准三节模板列映射、已回收/已废弃分节判定、空占位行、无分节平表状态列、4 列旧平表、无表头退回第二列、空内容）；`tests/unit/ui/inline-suggest.test.ts` 断言改为 `toMatchObject`。
### 13（P1）分卷大纲「伏笔布局规划」几乎不生效——空单元格错列 + 「第N章」写法解析失败

- **位置**：`ui/full-writer/template-vars-builder.ts:596-620`（旧行号）`buildContextVars` 的伏笔布局规划段。
- **复现**：模板 `03-大纲与章节/分卷大纲/第1卷_分卷大纲.md`（`shared/template-scaffold-assets.generated.ts`）与官方示例项目（`core/example-project-service.ts:201-205`）的规划表都写「埋入章：第1章 / 暗示章：第2章 / 揭示章：第3章」。旧实现：① `row.split('|').map(trim).filter(len > 0)` 把**中间空单元格**也过滤掉，任意一格留空（模板占位行本就全空、用户常只填部分）就列整体左移；② `parseInt(cells[2])` 对「第1章」得 `NaN` → 0，`hintNums` 同样全 `NaN`。结果 `[埋入]/[暗示]/[揭示]` 三类计划提示几乎永远不出现。
- **完整使用路径**：`buildContextVars`（:427）→ `vars.forcedRevealHint` → 提示词模板 `${forcedRevealHint}`（`shared/prompts/chapter-pipeline-prompts.ts:51/73/316`、`engine/prompts/body-v3-prompts.ts:84`、`engine/planning-combined.ts:124`、`shared/prompts/body-v2-prompts.ts:131`）→ 正文/规划步骤 system 提示词；`engine/step-settlement.ts:162` 还从同一变量解析「本章必须揭示」的名字（`parseForcedRevealNames`），计划提示缺失会连带影响强制揭示。
- **影响**：用户按模板规划好的伏笔埋入/暗示/揭示节奏不会进入提示词，模型只能看到「未揭示伏笔」列表自由发挥；分卷大纲里的跨章伏笔计划形同虚设。现有 `pure-helpers-coverage.test.ts` 用纯数字 `1` / `2,3` / `5` 造 fixture，恰好绕开两个坑，所以一直全绿。
- **修复**：新增 `shared/foreshadow-plan-table.ts#parseForeshadowPlanTable`——按表头名定位列（伏笔名/名称、埋入章/埋设章、暗示章、揭示章/计划回收），章节单元格走 `shared/chapter-table.ts#parseChapterNumberCell` 唯一真源（支持 `1` / `第1章` / `1（开篇）`），暗示章支持逗号/顿号/斜杠/分号多值并去重；`template-vars-builder` 的标题匹配放宽到 CRLF 与无引用块写法，旧的正则还硬编码 `\n\n`。
- **回归测试**：`tests/unit/shared/foreshadow-plan-table.test.ts` 7 条（表头映射、空单元格不移列、历史表头、空名/分隔行、空文本、多值暗示章）；`tests/unit/ui/pure-helpers-coverage.test.ts` 新增 1 条端到端（「第N章」+ 空「伏笔简述」+ 空名占位行；旧实现 1 failed / 118 passed）。
### 14（P1）卷摘要提取只认 Markdown 标题——「前情提要」与「前序卷摘要」恒为空壳

- **位置**：`engine/volume-outline-summarizer.ts` `extract()`（只调 `extractSection` 找 `## 人物弧光` 等标题小节）；消费方 `engine/long-term-memory.ts:103`、`engine/ai-outline-generator.ts:349/384`。
- **复现**：走真实大纲生成链路——`engine/ai-outline-generator.ts` 的输出契约要求卷内容写成 `- **主要事件**：`、`- **人物弧光**：`、`- **伏笔安排**：`、`- **势力变动**：` 等字段行（`OUTLINE_VOLUME_REQUIRED_KEYS`），`ui/plan-book-modal.ts:357#writeVolumeOutlines` 原样落盘 `分卷大纲/第N卷_分卷大纲.md`。`extract()` 对这些文件返回全空数组；`compress()` 又无条件输出 `## 第N卷摘要` 标题，`loadLongTermMemory` 只判 `compressed.trim()` 非空即注入——于是前情提要是「【前情提要：前 N 卷摘要】+ 只有卷标题」的空壳，`ai-outline-generator` 的 `【前序卷关键信息摘要】` 同样只剩标题。
- **完整使用路径**：①正文生成「长篇记忆」：`ui/full-writer/template-vars-builder.ts:953-961` → `vars.longTermMemory` → 正文提示词；`engine/co-writer-engine.ts:715-719` 同源。②递进式大纲：`generateOutline` Phase 2-N 逐卷生成，第 2 卷起的 `previousSummariesText` 进本卷生成提示词（单卷路径 `:250`、超长卷分段路径 `:775`）。
- **影响**：跨卷事件/伏笔/人物弧线不会进入后续卷的正文与大纲上下文，模型只能凭当前卷自由发挥，长线伏笔与势力演变容易断链；用户看到的「前情提要」有标题无内容，且无任何报错。`engine/outline-contract.ts:38-47` 注释自证这是历史缺口：当年只给提示词补了「伏笔安排」「势力变动」两个字段，没有同步改提取器。现有测试 fixture 全用 `## 人物弧光` 标题格式，所以一直全绿。
- **修复**：`extract()` 改为 `readItems`/`readText`：优先 `outline-contract#extractFieldValue` 读 AI 契约字段行（同行内联 + 换行子列表都支持，`isBlankValue` 判占位符），读不到时回退旧标题小节；`伏笔安排` 支持「埋设：A、B；回收：C」一条多值的拆分（保留前缀，pending/已回收分开）。`isBlankValue` 由私有改为导出复用，`toItems`/`splitForeshadowItems` 均为纯函数。
- **回归测试**：`tests/unit/engine/volume-outline-summarizer.test.ts` +3 条（契约字段行全字段提取、单条多伏笔拆分、压缩结果含真实内容）；`tests/unit/engine/long-term-memory.test.ts` +1 条（bullet 格式卷大纲 → 前情提要含「青云宗覆灭」等真实内容）；`tests/unit/engine/ai-outline-generator.test.ts` +1 条（2 卷生成时第 2 卷提示词含第 1 卷「主角完成初步成长」「事件一」「血脉真相」）。旧实现 **5 failed / 32 passed**，修复后 37/37 通过。

### 15（P1）改名时附件/spill 目录被级联二次替换——恢复会话后图片/spill 定位符全部失效

- **位置**：`shared/session-path-rewrite.ts#swapSessionProjectPaths`（旧版按顺序 `next.split(from).join(to)` 逐条替换 `literalReplacements`）；调用链 `services/project-scoped-state-service.ts:341-349#rewriteAgentSessionRaw`。
- **复现**：Agent 会话里带图片时，`ui/services/agent-attachment-store.ts#buildAttachmentBlock` 会把 `.sessions/agent/attachments/<slug>-<hash>/1.png` 写进消息文本。项目 `长篇小说/书A` 改名为 `长篇小说/书A2`（`validateProjectName` 允许，合法），迁移传入三条字面量：旧附件目录→新附件目录、旧「无哈希附件目录」→新无哈希目录、旧 spill 目录→新 spill 目录。第一条先把旧附件目录替换成 `.../attachments/长篇小说-书A2-<newHash>`；第二条的旧值 `.../attachments/长篇小说-书A` 恰是这个新目录的前缀 → 再次命中，产出 `.../attachments/长篇小说-书A22-<newHash>`。
- **完整使用路径**：`ui/rename-project-modal.ts` → `services/project-rename-service.ts#rename` → `ProjectScopedStateService.migrateAgentSession`（会话 JSONL 逐行 `rewriteSessionLineProjectPaths`）→ 目录也已被 `migrateDir` 搬到新名字。恢复会话后历史消息里的附件/spill 链接指向不存在的目录，用户点开图片、Agent 读取附件、spill 恢复都失败；磁盘上实际文件完好，属于「数据在但引用坏」。
- **影响**：改名是用户可见的常规操作，同前缀改名（书A→书A2、第二部→第二部修订）非常常见；只要用过图片附件就一定触发。
- **修复**：改为单遍替换——把有效替换收集进 `Map`，键按长度降序拼成正则（最长优先），用 `next.replace(new RegExp(...,'g'), m => map.get(m) ?? m)` 一次扫描完成；每条命中只替换一次，新值里的内容不会被其它规则再次命中。注释写明级联机制。
- **回归测试**：`tests/unit/shared/session-path-rewrite.test.ts` 级联用例 + `tests/unit/services/project-scoped-state-service.test.ts` 新增 1 条 `migrate` 全路径用例；旧实现 2 failed。

### 16（P2）项目名称含 `$` 时替换串被展开——世界观/写作配置元数据被写成 `新项目名称: 旧名`

- **位置**：`shared/session-path-rewrite.ts#swapSessionProjectPaths` 的项目路径替换串；`services/project-rename-service.ts#syncWorldview` / `#syncWritingProfile`。
- **复现**：`String.replace(re, \`$1${newProject}\`)` 与 `content.replace(/^项目名称:\s*.*$/m, line)` 都把新名称直接当替换串。名称含 `$1` → `` 见 长篇小说/书 /第1章_正文.md ``；名称含 `$&` → 被展开成整段匹配（`见 长篇小说/书 长篇小说/书A/第1章_正文.md`）；世界观文件则写成 `项目名称: 新项目名称: 旧名`。
- **可达性**：UI 改名弹窗 `ui/rename-project-modal.ts` 的 `validateProjectName` 用 `ALLOWED_RE = /^[\u4e00-\u9fa5a-zA-Z0-9_-]+$/` 拦住了 `$`；但 Agent 工具 `rename_project`（`engine/agent/harness/host-tools.ts` → `ui/services/agent-port.ts`）与 `ui/wizard-checker.ts` 只走 `services/project-rename-service.ts#isSafeProjectFolderName`（只拦 `\\/:*?"<>|`、控制字符、首点、盘符、保留名），`$` 可以进入。另一条路径是旧会话/旧项目里已经存在带 `$` 的名字被再次迁移。
- **影响**：会话文本里的旧路径被重写成错误路径（项目引用失效）；世界观 `项目名称` / 写作配置 `projectName` 字段被写成 `新$&` 或展开后的错误字符串，后续读取项目名称/风格配置的模块拿到脏值。
- **修复**：项目路径替换改函数 `(_m, boundary) => boundary + newProject`；世界观/写作配置两处 `replace` 也改 `() => line`（与已有的 `syncProjectMeta` 注释口径一致）。
- **回归测试**：`tests/unit/shared/session-path-rewrite.test.ts` 的 `$1` / `$&` 两条 + `tests/unit/services/project-rename-service.test.ts` 新增 1 条；旧实现 4 failed。

### 17（P1）跨卷快照第二实现漏采 CRLF/BOM 人物卡、把模板占位行当成伏笔

- **位置**：`engine/cross-volume-integration.ts#CrossVolumeIntegrator` —— `scanCharacters`（:230-253）/`scanFactions`（:258-277）依赖私有 `parseYamlFrontmatter`（:396-417）；`scanForeshadows`（:283-330）。
- **复现**：该文件是跨卷快照的另一套实现（第六轮修的是 `engine/cross-volume-snapshot-service.ts`，两套能力并存）。①人物卡/势力卡用 `/^---\n([\s\S]*?)\n---/` 只认 LF 开头，Windows 下由 Obsidian/编辑器写成 CRLF 或带 BOM 的人物卡整张解析为空；但代码不判空，仍 push 一条全空记录，快照人物表出现 `|  |  |  |  |`。②伏笔扫描逐行 `splitTableCells` 后按裸下标 `cols[1..4]` 取名称/重要程度/埋设章/计划回收，只跳过首列为 `#`、含 `---`、等于 `伏笔` 的行；标准模板占位行 `| | | | | | | | 待回收 |` 首列为空 → 被当成一条空名伏笔。旧版无 `##` 分节平表也因固定下标取不到正确列。
- **完整使用路径**：①`ui/full-writer/context-loader-controller.ts:263-267` 在卷首章调用 `new CrossVolumeIntegrator(...).generateSnapshot(project, volName, `${project}/04-项目总控`)`，快照内容作为 `vars['crossVolumeSnapshot']` 前置拼进正文生成提示词（`ui/full-writer/template-vars-builder.ts:669-670`）；②`engine/co-writer-engine.ts:692-693` `getSnapshotContext()` 把快照拼进协同写作提示词；③`engine/ai-outline-generator.ts:296-298` `getSnapshotData()` 把结构化人物/伏笔喂给大纲蓝图质量控制。
- **影响**：卷首章正文与协同写作拿到的是「人物全空 + 一条空名伏笔」的快照，上一卷人物状态/势力变化完全丢失，跨卷续写容易人物设定漂移；大纲蓝图质量控制也拿不到上一卷真实人物/伏笔。用户端表现为跨卷快照文件里人物表整列空白、多出一条 `|  |  |  |  |`，且无任何报错。
- **修复**：人物卡/势力卡改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF），解析不到任何字段的说明文件直接跳过，`姓名`/`名称` 缺失时回退文件名；伏笔改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头映射列、按 `##` 分节判定状态），只保留 `state === 'unrevealed'` 的行，空名占位行由解析器丢弃；删除已无调用方的私有 `parseYamlFrontmatter`。
- **回归测试**：新增 `tests/unit/engine/cross-volume-integrator.test.ts` 6 条（8 列模板 + 占位行 / 旧无分节平表 / CRLF 人物卡 / BOM+CRLF 势力卡 / 无 frontmatter 说明文件 / `generateSnapshot` 端到端内容与落盘一致）；旧实现 6 failed / 0 passed。
### 18（P1）台账/知识库迁移按旧表格式解析——当前模板下时间线丢主线纪元、伏笔库空转、派生知识库丢 frontmatter

- **位置**：`shared/ledger-card-model.ts#parseTimelineBoard`（只取第一张「时间」表、列名只认 `章节/章/出处`）、`#parseForeshadowLibrary`（名称列只认 `伏笔/名称/伏笔名/内容`）；`shared/knowledge-card-model.ts#renderWorldview` / `#renderSettingLib`（固定输出标题与分节、丢弃 frontmatter/前言）；入口 `services/ledger-migration-service.ts`、`services/knowledge-migration-service.ts`，Agent 工具 `migrate_ledger_and_knowledge`。
- **复现**：①现行 `02-时间线与伏笔/时间线看板.md` 模板是「背景纪元」与「主线纪元」两张 `###` 表（`| 时间 | 对应章节 | 事件 | 影响 |`）。旧解析器找到第一张含「时间」的表后，遇到下一个 `###` 标题即 `break`——主线纪元整表丢失；列名映射不认「对应章节」，章节字段恒空；卡片模型没有 `影响` 字段，迁移写卡与派生看板把它丢掉。②现行 `伏笔库.md` 三节表的名称列写「伏笔名称」，旧候选列表 `伏笔/名称/伏笔名/内容` 匹配不到 → 解析出 0 张卡；迁移服务见派生视图为空就跳过替换，用户执行迁移后伏笔库仍是单表、卡片目录也没有生成（静默空转）；即使解析出来，「关联主线/回收方式/原因/废弃章节」也在渲染时丢失。③旧 `renderWorldview`/`renderSettingLib` 固定写 `# 世界观总览` + 请勿手改 + 各 `##`，把原文 frontmatter（`世界名称` / `项目名称`）与简介丢弃；项目改名服务 `syncWorldview` 依赖 `项目名称:` 行，`wizard-checker` 依赖 `世界名称` 自动填充，两处随之失效。
- **完整使用路径**：①`core/command-registry.ts:814 runLedgerMigrationCommand` 只做 dryRun 预览；实际执行入口是 Agent 工具 `engine/agent/harness/host-tools.ts:2161 migrate_ledger_and_knowledge`（`dryRun=false`）→ `ui/services/agent-port.ts:968` → `main.ts:2028 migrateKnowledge` / `:2040 migrateLedger`。②迁移结果：时间线事件卡/伏笔卡写入 `02-时间线与伏笔/时间线卡片/`、`伏笔卡片/`，并把原单表替换为「派生视图」；知识库把世界观总览/设定库按 `##` 拆成条目卡后重写原文件。
- **影响**：用户点「迁移台账与知识库」后，界面成功、无任何报错，但：主线纪元事件没有进入新卡片与派生看板（跨卷上下文、时间线注入从此只剩背景纪元）；伏笔库卡片目录为空、派生库没有更新（迁移等于没做）；世界观/设定库原文件的 frontmatter 与简介丢失，导致项目改名不再同步世界观、新建项目向导自动填充失效，且原数据只在备份文件里。属「用户可见操作静默丢数据」。
- **修复**：`parseTimelineBoard` 改为逐行扫描并跟踪 `###` 纪元标题（`era`），按表头名定位列（时间/事件名称/对应章节/地点/涉及人物/类型/影响），模型补 `impact`、`era`；`parseForeshadowLibrary` 按 `##`/`###` 分节标题判定状态（未回收/已回收/已废弃），名称列与各字段按表头名候选取，模型补 `mainline`/`method`/`reason`/`abandonedChapter`，跳过表头与空名占位行；`renderTimelineBoard` 按当前「时间/对应章节/事件/影响」列序并保留 `### 纪元` 分组，`renderForeshadowLibrary` 按当前模板三节列序输出，两者都清洗单元格 `|` 与换行，保证 `parse(render(x))` 往返一致；`services/ledger-migration-service.ts` 卡片渲染补「影响/纪元/关联主线/回收方式/原因/废弃章节」；`shared/knowledge-card-model.ts` 新增 `extractKnowledgePreamble()`，迁移时把首个 `##` 前的原文（frontmatter/H1/简介）作为前言写回派生视图，并修正知识库迁移 catch 里误标 kind `worldview` 的日志路径。
- **回归测试**：新增 `tests/unit/shared/ledger-card-model-current-template.test.ts` 4 条（当前双纪元时间线 3 卡含 impact/era/对应章节、渲染往返、当前三节伏笔 3 卡状态与字段、渲染往返）；`tests/unit/services/ledger-migration-service.test.ts` +1 条（当前模板 6 张卡、派生看板含主线事件与章节、派生伏笔库含三节与关联主线、时间线卡含影响/章节）；`tests/unit/services/knowledge-migration-service.test.ts` +1 条（派生世界观保留 tags/世界名称/项目名称 与简介）；旧实现 6 failed / 11 passed，修复后 5 文件 30 条全部通过。

### 19（P2）流程诊断报告的未揭示伏笔统计读错列——已回收伏笔被算成未揭示、模板占位行计入空名

- **位置**：`ui/diagnose-writer-modal.ts#diagnose` 的「## 4. 信息债状态」段（旧实现 `cols.length >= 6 ? cols[5] : cols[1] || ''` 取状态列）。
- **复现**：用标准模板建项目（`伏笔库.md` 为未回收 8 列 + 已回收 8 列 + 模板占位行），未回收表填 `| 1 | 血玉来历 | 高 | 第3章 | 第12章 | 林渊 | 主线-寻亲 | 未回收 |`，已回收表填一行但「关联主线」留空 → 打开命令面板「流程诊断工具」→ 选项目/卷/章号 → 开始诊断。旧实现下：`cols[5]` 是「相关人物」，血玉来历因 `status == '林渊'` 被漏计；已回收行的 `cols[5]` 是「关联主线」，为空时命中 `status === ''` 被算成未揭示；占位行 `| | | | | | | | 待回收 |` 首列为空不被跳过，同样按 `status === ''` 计入且名单里出现空名。历史 6 列平表里「待揭示」「待回收」不含字面「未揭示」，同样漏计。
- **完整使用路径**：命令面板「流程诊断工具」（`ui/command-ui-executor.ts:417`）→ `DiagnoseWriterModal.onOpen` →「开始诊断」→ `diagnose()` → 读取 `${project}/02-时间线与伏笔/伏笔库.md` → 组装报告写入 `${chapDir}/第N章_诊断报告.md` 并在 Obsidian 中打开。报告里的「未揭示伏笔: N 个」以及 N>5 时的「本批将揭示: …」是用户判断信息债与下一章揭示计划的依据。
- **影响**：诊断报告给出错误的信息债数量与名单——已回收伏笔被列为待揭示、真正待揭示的伏笔被漏掉、模板空行让数量偏多；用户按报告调整下一章揭示计划时会基于错数据。
- **修复**：新增导出 `summarizeUnrevealedForeshadows(content)`，内部走 `shared/foreshadow-table.ts#parseForeshadowRows`（与结构化约束块、生成后校验、内联补全同一真源），按表头映射状态列、按 `##` 分节推断、空名占位行由真源丢弃，只统计 `state === 'unrevealed'`；`diagnose()` 改用该函数，报告文案与计数分支不变。
- **回归测试**：新增 `tests/unit/ui/diagnose-foreshadow-count.test.ts` 6 条（8 列模板下相关人物已填的未回收伏笔计入、已回收表关联主线为空不计入、模板空占位行不产生空名、历史 6 列平表的未揭示/待揭示计入而已揭示不计、已废弃 4 列表不计入、空内容为 0）；旧实现 4 failed / 2 passed。

### 20（P1）结算派生看板读错列/错字段——信息债数字失真、叙事总览三张表整段错位

- **位置**：`engine/settlement-engine.ts#refreshInfoDebt`（伏笔统计取 `cols[cols.length-1]` 当状态；人物卡 `/^---\n([\s\S]*?)\n---/` + `includes('当前状态:')` LF-only）、`#generateNarrativeOverview`（`collectEntities` 硬编码 `名称`/`状态` 字段并固定输出 3 列；伏笔段/时间线段直接把台账原始行贴到 4 列/3 列表头下）。
- **复现**：标准项目——人物卡为 CRLF（`姓名: 林渊` / `当前状态: 重伤` / `entity_last_changed_at: 第3章`），势力/地点/物品卡各一张；伏笔库未回收 8 列一行 + 模板占位行 `| | | | | | | | 待回收 |`，已回收 8 列一行（回收方式为「决战中揭示」）；时间线看板主线纪元一行 `| 深夜 | 第1章 | 码头遇袭 | 局势紧张 |` → 触发结算重写 `04-项目总控/信息债看板.md` 与 `叙事总览.md`。旧实现输出：信息债看板「未揭示伏笔：1 / 已揭示伏笔：2」（占位行「待回收」含「回收」被算成已揭示）、「已填写当前状态：0 / 状态待更新：1」（CRLF 人物卡被整张判缺失）；叙事总览人物段只剩占位行 `| - | - | - |`（CRLF 卡整张跳过，LF 卡也只读到 `-` 状态）、势力/地点/物品的 3 列行贴进 2 列表头、伏笔段出现 `| # | 伏笔名称 | 重要程度 | …` 原始 8 列表头行与占位行、时间线段把 `| 深夜 | 第1章 | 码头遇袭 | 局势紧张 |` 贴进「时间点/事件/来源章」3 列表头。
- **完整使用路径**：每次结算 `engine/settlement-engine.ts:555` / `:765` 调 `refreshInfoDebt` 重写信息债看板；`engine/step-runner.ts:2464-2469`、`engine/settlement-service.ts:210-215`、`ui/full-writer/batch-pipeline-runner.ts:514-519` 调 `generateNarrativeOverview` 重写叙事总览。两个文件都落在 `04-项目总控/`，用户在工作台与 Agent 读取，也是跨卷续写前的总览依据。
- **影响**：信息债看板是用户判断「哪些人物状态过期、还有多少伏笔没回收」的依据，数字失真（已揭示多算、人物全判待更新名）会让用户误判并据此调整下一章计划；叙事总览的人物/势力/地点/物品/伏笔/时间线六段同时错位，Markdown 渲染成残缺表格，跨卷总览实际不可用，且全程无报错。
- **修复**：①伏笔统计改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头映射 + `##` 分节判定状态，占位行由解析器丢弃）；②人物卡与实体卡改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF），按各类模板字段取值（人物 `姓名`/`当前状态`、势力 `名称`/`地位/排名`、地点 `名称`/`地理特征`、物品 `名称`/`所属/归属`），并按表头列数输出（人物 3 列、其余 2 列），解析不到 frontmatter 的说明文件跳过；③时间线改走 `engine/ledger/ledger-parse.ts#parseTimelineBoard`（4 列/7 列兼容、按表头映射），只输出真实事件记录；④伏笔段同样改为真源记录行（名称/状态/埋入章/计划揭示章）。
- **回归测试**：新增 `tests/unit/engine/settlement-derived-boards.test.ts` 4 条（CRLF 人物卡与四类实体字段、叙事总览六段列语义、伏笔生命周期真源行、信息债看板统计）；旧实现 4 failed / 0 passed。

### 21（P1）正文改名/卷目录重命名后写作统计虚高——日/周/月产出被整章重复计入

- **位置**：`services/writing-stats-service.ts` 只实现了 `handleFileChange` / `handleFileDelete`，没有 rename 处理；`main.ts` 的 `app.vault.on('rename', ...)` 只处理项目目录（`migrateProjectPath`），没有 `TFile` 分支。
- **复现**：正文 `第1章_正文.md`（3000 字）已扫描入账 → 改名为 `第1章_改名_正文.md` → 下一次 `scan()`：`pruneMissingFiles` 删掉旧快照，新路径按「首次出现」调 `recordFileWords` 记 delta=3000 → 当日/本周/本月产出翻倍。卷目录改名（`第1卷` → `第2卷`）一次把整卷章节全部重计。旧实现源码中不存在 `handleFileRename` / `migrateFilePathPrefix`。
- **完整使用路径**：① 启动期旧格式迁移 `engine/chapter-utils.ts#migrateLegacyFile` 的 `await fs.rename(file.path, newPath);`；② Agent `move_file` 工具（`ui/services/agent-port.ts:1343-1344` 的 `await app.fileManager.renameFile(file, target.path)`，禁止跨项目、项目内移动/改名合法）；③ 用户在文件管理器手动重命名正文章节或卷目录。台账由 `main.ts#_initWritingStats` 注册的 vault 监听写入 `data/writing-stats.json`，UI `ui/writing-stats-modal.ts` 展示日/周/月产出。
- **影响**：写作统计是用户判断「今天写了多少、进度如何」的唯一来源；改名/整理目录是常见操作，统计虚高后用户会误判产出与进度，全程没有任何提示。审计 `docs/audits/auto-cross-audit-2026-11-09-data-consistency.md` 的 C-13 与 followup D-12 早已记录「改名无 rename 处理，prune 后按整本重计」，一直未修。
- **修复**：`services/writing-stats-service.ts` 新增 `handleFileRename(oldPath, file)`（只迁移快照键、不产生 delta；目标不是正文时移除快照）与 `migrateFilePathPrefix(oldPrefix, newPrefix)`（迁移目录下所有正文快照并立即落盘，失败记 `log.warn`）；`main.ts` 的 rename 监听补 `TFile` 分支与「非项目目录」分支，项目目录继续走 `migrateProjectPath`。
- **回归测试**：新增 `tests/unit/services/writing-stats-rename.test.ts` 6 条（正文改名不重计、卷目录前缀迁移、改成非正文后移除快照、未知旧路径不改账、`main.ts` 事件接线断言、服务层不调 `recordFileWords` 的防死方法断言）；旧实现 6 failed / 0 passed。

### 22（P1）开书规划读不到项目已有的伏笔/时间线事件——大纲提示词恒显示「无」

- **位置**：`ui/plan-book-modal.ts#readContextFile`（只解析 frontmatter）与 `engine/ai-outline-generator.ts` 的卷级提示词「已有元素」段。
- **复现**：项目 `02-时间线与伏笔/伏笔库.md` 按标准模板已有 20 条伏笔、`时间线看板.md` 已有若干主线事件（数据都在正文表格里，模板 frontmatter 只有 `tags`）→ 从工作台打开「开书规划」生成大纲，捕获发给 AI 的 prompt：`【已有伏笔】无`、`【已有时间线事件】无`。旧实现 `readContextFile` 的 `content.match(/^---\n([\s\S]*?)\n---/)` 解析不到任何字段，返回空串。
- **完整使用路径**：`ui/plan-book-modal.ts` 收集 `existingWorldElements`（伏笔/时间线两次 `readContextFile`）→ `engine/ai-engine.ts#generateOutline` → `engine/ai-outline-generator.ts` 卷级 prompt 的 `【已有伏笔】${existingElements?.foreshadows || '无'}`（蓝图质量控制 `:1160-1165` 同样注入）→ AI 生成分卷大纲并写入 `分卷大纲/第N卷_分卷大纲.md`。`generateOutline` 的生产调用方只有开书规划。
- **影响**：用户已积累的伏笔与既定时间线对 AI 隐藏，规划阶段会重复埋设同名/同功能伏笔、让已发生事件再次发生；`:1157` 的既有注释正说明拿不到已有势力/伏笔会导致 AI 编造名称，进而触发跨卷 critical 误报与重写风暴。另一面：CRLF/BOM 人物卡/势力卡被 LF-only 正则整张跳过，Windows 用户的大纲规划人物上下文同样为空。
- **修复**：新增 `engine/ledger/ledger-prompt-context.ts#formatUnrevealedForeshadowsForPrompt` / `formatTimelineEventsForPrompt`（只取未揭示伏笔、跳过空名、最多 30 条，格式串收口在 engine 层）；`plan-book-modal` 新增 `readForeshadowsSummary` / `readTimelineSummary`，用 `engine/ledger/ledger-parse.ts` 的权威解析器按表头/分节读正文表格，文件缺失/解析失败返回空串不阻断；`readContextFile` 改用 `shared/frontmatter.ts#parseFrontmatter` 兼容 BOM/CRLF。
- **回归测试**：新增 `tests/unit/ui/plan-book-existing-elements.test.ts` 7 条（CRLF 人物卡与排序、未揭示伏笔摘要与已回收/占位行过滤、双纪元时间线摘要、文件缺失降级、两处接线断言、engine 层格式化模块断言）；旧实现 7 failed / 0 passed。


### 23（P1）伏笔管理器无视分节与表头——信息债看板数字失真、真实未回收伏笔整批不进正文注入

- **位置**：`engine/foreshadow-manager.ts#generateInfoDebtBoard`（伏笔统计按固定下标取最后一格）、`#getUnrevealedForeshadows`、`#getForeshadowWarnings`（都走私有 `parseForeshadowTable*` 固定列下标）、人物卡状态（`/^---\n([\s\S]*?)\n---/` + `includes('当前状态:')`，LF-only）；共享判定 `shared/foreshadow-status.ts#UNREVEALED_PATTERN` 缺「待回收」。
- **复现**：标准项目（伏笔库三节 8/8/4 列、模板占位行 `| | | | | | | | 待回收 |`，未回收表填 `血玉来历 … 待回收`；人物卡为 CRLF）→ 结算后 `04-项目总控/信息债看板.md` 写出「未揭示伏笔：4 / 已揭示伏笔：4 / 已废弃：0」、人物「已填写当前状态：0 / 状态待更新：1」；`getUnrevealedForeshadows` 返回空名、`伏笔名称` 表头、已废弃项与空串（真实的「血玉来历」因待回收被算成已揭示）；`getForeshadowWarnings` 同理无预警；历史无分节平表只返回状态列字面「未揭示」的一条，`待回收` 的断剑来处被排除。
- **完整使用路径**：①`engine/settlement-engine.ts:555` / `:765` 每次结算调 `refreshInfoDebt` → `foreshadowManager.generateInfoDebtBoard` 重写信息债看板；②`engine/knowledge-injector.ts:1742-1747` 卷首/正文注入调 `getUnrevealedForeshadows` 取未揭示伏笔清单；③`ui/full-writer/template-vars-builder.ts:578` 取 `getForeshadowWarnings` 生成章前伏笔预警。三处都是用户可见的「信息债/伏笔节奏」依据。
- **影响**：看板数字与名单错误（已揭示多算、未揭示漏算、空名混入），用户据以判断信息债会误判；正文注入拿到的「未揭示伏笔」为空或含错误状态，AI 收不到真实未回收伏笔，伏笔回收节奏断裂；章前预警失效。全程无报错。
- **修复**：伏笔统计、未揭示列表、预警列表全部改走 `shared/foreshadow-table.ts#parseForeshadowRows`（按表头名映射列、按 `##` 未回收/已回收/已废弃分节判定状态，空名占位行由解析器丢弃）；人物卡状态改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF）；`shared/foreshadow-status.ts#UNREVEALED_PATTERN` 补「待回收」（与 `engine/ledger/ledger-model.ts#normalizeForeshadowStatus` 的既有枚举一致）；删除已无调用方的私有 `parseForeshadowTable`/`parseForeshadowTableFallback` 与模块级 `parseForeshadowTableContent`/`parseForeshadowTableFallbackLegacy`。
- **回归测试**：新增 `tests/unit/engine/foreshadow-manager-info-debt.test.ts` 4 条（三节模板下看板未揭示/已揭示/已废弃计数、CRLF 人物卡计为已填写、`getUnrevealedForeshadows` 返回 `['血玉来历']`、历史平表待回收计入）；`tests/unit/shared/foreshadow-status.test.ts` 否定语义补「待回收」；旧实现 4 failed / 4 passed。

### 24（P1）角色卡解析不认缩进/CRLF/BOM——灵魂层与审查人物上下文整块丢失

- **位置**：`engine/character-soul.ts#parseCharacterCore`（嵌套块正则 `^\s{2}${field}:` 只认恰好 2 空格缩进；frontmatter 只认 `^---\n`）；`engine/review-agent.ts` 的两处人物卡收集（`c.match(/^---\n([\s\S]*?)\n---/)` + `new RegExp(`${k}:\\s*...`)`，LF-only）。
- **复现**：人物卡 frontmatter 用 4 空格或 tab 缩进 `character_core:` 块（合法 YAML），或文件为 CRLF/BOM → `extractCharacterCoreFromContent(...).hasSoul` 为 false、九个字段全空；审查侧 `reviewChapter`/`reviewVolume` 收集到的 `characters` 字符串里没有该角色。旧实现以 LF+2 空格模板为唯一输入假设。
- **完整使用路径**：①灵魂层：`engine/co-writer-engine.ts#gatherAllCharacterCores`、`engine/context-manager.ts#extractCharacterCoreFromContent` → `buildCharacterSoulSummary` → `ui/full-writer/template-vars-builder.ts` 的 `characterCores`/`protagonistSoulDetail`/`characterSouls`（正文 V2 提示词、`engine/emotion-planner.ts` 情绪规划、`shared/prompts/soul-driven-prompts.ts`）；②审查：`ui/review-chapter-modal.ts` → `ReviewAgent.reviewChapter/reviewVolume` → `aiEngine.reviewChapter/reviewVolume` 的 `characters` 上下文 → 审查报告。
- **影响**：外部编辑器/迁移/手工编辑产生 4 空格缩进或 Windows CRLF（Notepad 另存带 BOM 也常见）的人物卡时，正文生成收不到灵魂层（九字段全空）、审查报告看不到这些角色；全程无报错、无提示，用户只看到「无灵魂层数据」或审查结果漏评。
- **修复**：两处改走 `shared/frontmatter.ts#parseFrontmatter`（兼容 BOM/CRLF/闭合行尾随空格，把任意缩进的嵌套键拍平成顶层键），删除自写嵌套块与回退正则；审查人物卡输出格式（`- 名字：状态=…，动机=…`）保持不变。
- **回归测试**：`tests/unit/engine/character-soul.test.ts` 追加 4 条（4 空格缩进、tab 缩进、CRLF、BOM+CRLF 均能提取 9 字段）；新增 `tests/unit/engine/review-agent-character-cards.test.ts` 3 条（CRLF/BOM 人物卡不被跳过、LF 输出格式回归）；旧实现 6 failed / 18 passed。

### 25（P1）润色编辑器跨章自动保存竞态——旧章末段编辑丢失、迟到回调污染新章节

- **位置**：`ui/polish-editor.ts` 自动保存（`debounceFixed('polish-save', …, 500)`，防抖 key 固定、实例跨章节复用）、`ui/full-writer-view.ts` 的切章入口（`handleFileChange` / `resetAndGoToSelector` / `onClose`）、`ui/full-writer/tab-controller.ts#renderTabContent`（就地清空共享 `stepResults`）。
- **复现**：A 章润色编辑器输入 → 500ms 内切到 B 章并输入（或页签切换触发 `renderTabContent` 清空/恢复共享 `stepResults`）。旧实现：`AdaptiveDebounceManager` 同 key 的新调度会 `clearTimeout` 掉 A 章的待保存任务 → A 章最后一段编辑不落盘；若 A 的回调在切章后才触发，它会把 A 章正文写进共享 `stepResults[BODY_GENERATION]`——B 章没有正文时，B 章润色编辑器会显示 A 章内容，再输入就用 B 章的章目录把 A 的内容写进 B 章正文文件，保存成功的 `onSaved` 还会把 B 章下游步骤误标失效。旧实现源码中不存在 `flushPendingAutoSave` / `renderSeq` / `flushPendingEdits`。
- **完整使用路径**：工作台 `ui/full-writer-view.ts:669` 只创建一次 `PolishEditor`（跨章节复用）；`:2577 renderPolishEditor` 每次把当前 `this.stepResults` 与章目录传进去；切章由 `workspace.on('file-open')` → `handleFileChange`（:1279）或页签 `TabController#renderTabContent`（:160 先 `tabContent.empty()` 再就地 `delete stepResults[key]`）触发；写盘经 `StepRunner#writeFixToBody` 落到当前 `chapDir`。
- **影响**：①用户正常「快速翻下一章」会静默丢稿；②B 章润色编辑器显示 A 章正文，用户继续编辑即把 A 章内容覆盖写入 B 章正文文件（跨章正文污染）；③B 章下游步骤被误标失效需要重跑。三种后果全程无报错，界面只显示「已保存」。
- **修复**：`PolishEditor` 新增 `flushPendingAutoSave()`（flush 防抖并等待在途写盘）与 `renderSeq` 目标序号；`render()` 换章前先 flush 再自增序号；自动保存回调抽出 `runAutoSave(renderSeq, ctx)`——写盘始终按发起时的章目录执行，内存回写 / 状态栏 / 失败回滚 / `onSaved` 仅在目标仍是当前章时生效。接线：`handleFileChange`、`resetAndGoToSelector`、`onClose`（`destroy()` 改 async 且先 flush），以及 `TabController` 新增的 `flushPendingEdits`（在 `tabContent.empty()` 与清空 `stepResults` 之前调用）。
- **回归测试**：新增 `tests/unit/ui/polish-editor-autosave-switch.test.ts` 9 条（切章前落盘、迟到回调不污染新章、同章重渲染先落盘、destroy 前落盘、写失败回滚、无待保存不写盘 + 3 条接线断言）；旧实现 5 failed / 1 passed；关联 `full-writer-tab-controller-dispose` / `full-writer-view-contracts` / `polish-editor-flow` / `polish-editor-project-d6` / `polish-editor-entity-marked` 5 文件 32 条通过。

### 26（P1）轻结算部分失败被吞——界面与 Agent 报「轻结算完成」，本章实际未标记 settled

- **位置**：`engine/settlement-service.ts#settleLight`（无分析报告走轻结算的私有分支）；消费方 `ui/chapter-settlement-modal.ts`（章节结算弹窗）与 `engine/agent/harness/host-tools.ts`（Agent `settle_chapter` 工具）。
- **复现**：对一章没有分析报告的正文点章节结算（或 Agent 传 `allowLight: true`）。引擎 `engine/settlement-engine.ts#settleLightUnlocked` 在实体卡、伏笔库、正文 frontmatter 任一写入失败时会聚合 `lightFailures` 并置 `lightPartial = true`（且 `hasPreBodyFailure` 为真时不把正文标 `status: settled`）。旧实现 `settleLight` 丢弃引擎返回值、固定返回 `{ ok: true, mode: 'light', wordCount }`，因此弹窗走成功分支显示「轻结算完成（…字）」并刷新关闭，Agent 返回 `ok: true`。
- **完整使用路径**：章节结算弹窗 → `settleChapter` →（`listFolderFiles` 找不到「分析报告」）→ `settleLight` → `SettlementEngine#settleLight`（引擎侧已正确标记部分失败）→ service 吞掉结果 → 弹窗 `showSuccessNotice` / Agent 成功文案。后续批量结算与下一章推进都会把本章当已成功结算。
- **影响**：实体出场状态、伏笔状态或正文 `settled` 标记写入失败时，用户与 Agent 都被告知「轻结算完成」，实际本章可能仍未标记 settled；用户不会重跑，信息债看板/出场状态/下一章上下文全部基于旧数据，且全程无任何提示。同类能力 `engine/mode-unit-settlement.ts` 与 `ui/full-writer/unit-writer-controller.ts` 早已按 `lightPartial` 显式警告，这条「长篇小说章节结算」链漏了同一语义。
- **修复**：`settleLight` 捕获引擎返回值，`detail.lightPartial` 时按 `lightFailures` 组装明细（实体卡名单/伏笔库/正文状态），返回 `{ ok: false, mode: 'light', aborted: 'light-partial', failure, wordCount, lightFailures }` 并 `log.warn`；`SettlementOutcome` 新增 `lightFailures` 字段与 `aborted = 'light-partial'`。弹窗新增警告分支（i18n `chapterSettlement.lightPartial`，不关闭弹窗可直接重试）；Agent 工具返回 `ok: false` + 「本章未标记 settled，轻结算幂等，修正失败项后重跑即可修复」。
- **回归测试**：新增 `tests/unit/engine/settlement-service-partial-states.test.ts` 中覆盖：`lightPartial` → `ok: false / aborted 'light-partial'`、`wordCount` 保留、`lightFailures` 透传、failure 含实体名与「未标记 settled」；无明细的部分失败同样报失败；正常轻结算仍 `{ ok: true }`。

### 27（P1）三种失败状态被压平成「已回滚」——附加步骤已写入部分无法回滚，用户被告知数据干净

- **位置**：`engine/settlement-service.ts` 的回滚/部分失败分支（`aborted` 只产出 `'rolled-back'`）；消费方 `ui/chapter-settlement-modal.ts` 与 `engine/agent/harness/host-tools.ts` 对 `'rolled-back'` 硬编码「已回滚」。
- **复现**：核心结算失败后引擎先按 journal 回滚；如果回滚成功后附加步骤（V2 关系、承诺账本、角色弧线）写入失败，引擎置 `partialFailure`（此时 journal 已清空，附加写入无法回滚）；如果回滚本身有失败项，引擎置 `settlementPartial = true`。旧实现把两者都压成 `aborted: 'rolled-back'`，弹窗提示「本次结算失败并已回滚…未写结算表、未标记正文 settled，请修正报告后重试」，Agent 同样说「结算失败并已回滚」。
- **完整使用路径**：章节结算弹窗 / Agent `settle_chapter` → `settleChapter` → `SettlementEngine#settle` 返回 `partialFailure` / `settlementPartial` → service 压平为 `rolled-back` → 用户按提示只修报告便重试，未核对已半写的关系图/承诺账本/角色弧线，也未用章节版本历史核对回滚不完整的文件。
- **影响**：`partialFailure` 时关系/账本/弧线已部分生效且不回滚，界面却告诉用户「已回滚」——用户以为数据干净，重新结算前不会检查被覆盖的实体；`settlementPartial` 时文件可能处于半改状态，界面也不提示手动核对。引擎自己在回滚不完整时弹「需用章节版本历史手动核对」的 critical Notice，与弹窗/Agent 文案互相矛盾。其它三个同类消费方（`engine/step-settlement.ts`、`engine/step-runner.ts`、`ui/full-writer/batch-pipeline-runner.ts`）早已按 `result.rollback` 条件化措辞，这条「service + 弹窗 + Agent 工具」链漏网。
- **修复**：`aborted` 区分 `'rollback-incomplete'`（`settlementPartial`）、`'partial-failure'`（`partialFailure` 且无 `rollback`）、`'rolled-back'`（真正已回滚）；ledger 失败文案按三态分别写「已回滚 / 回滚不完整 / 附加步骤已写入部分无法回滚」。弹窗新增两个警告分支（i18n `chapterSettlement.rollbackIncomplete` / `partialFailure`），明确「先用章节版本历史手动核对」与「先人工核对关系图/承诺账本/角色弧线，再重试」；Agent 工具同样返回 ok:false 与对应指引。
- **回归测试**：同文件覆盖 `partialFailure` 无 rollback → `'partial-failure'` 且 failure `附加步骤失败：V2 关系、承诺账本`；`settlementPartial + rollback{2,1}` → `'rollback-incomplete'` 且 `恢复 2 项，回滚失败 1 项`；`rollback{2,0}` → `'rolled-back'` 且仍含「恢复 2 项」。

### 28（P2）`allowLight` 绕过已结算重跑守卫——Agent 未声明 `allowRerun` 也能重跑已结算章节

- **位置**：`ui/services/agent-port.ts` 的 `settleChapter` 确认回调（`confirm: async () => options?.allowRerun === true || options?.allowLight === true`）。
- **复现**：对已标记 settled 的章节，Agent 调 `settle_chapter` 只传 `allowLight: true`（无分析报告时轻结算的常规用法）→ `engine/settlement-service.ts#settleChapter` 先调 `confirm({ kind: 'already-settled' })` 询问 → 旧实现在回调里忽略 `request.kind`，`allowLight` 直接放行 → 结算重跑。工具描述与 `SettlementConfirmRequest` 契约都要求「默认拒绝重跑已结算的章，确需重跑必须显式 `allowRerun: true`」。
- **完整使用路径**：Agent 工具 `settle_chapter`（`engine/agent/harness/host-tools.ts`）→ `AgentPort#settleChapter` → service 的已结算守卫 `confirm` → 旧实现放行 → 重跑结算，可能重复写结算表/覆盖实体状态。
- **影响**：Agent 在未声明重跑意图时即可重跑已结算章节，违反工具契约；用户以为 Agent 只能对未结算章节做轻结算，实际可能覆盖已结算数据。
- **修复**：`engine/settlement-service.ts` 导出纯函数 `allowSettlementConfirm(kind, options)`：`already-settled` 只认 `allowRerun === true`，`light-settlement` 只认 `allowLight === true`，未传 options 一律拒绝；`agent-port.ts` 改为 `confirm: async request => allowSettlementConfirm(request.kind, options)`。
- **回归测试**：同文件覆盖 `allowSettlementConfirm` 4 组组合（undefined/{} 全拒绝；只 `allowLight` 仅放行 `light-settlement`；只 `allowRerun` 仅放行 `already-settled`；两者皆 true 全放行）与「已 settled 正文 + confirm 拒绝 → `user-declined`」。

### 29（P1）CRLF/BOM 正文的轻结算变成「成功的空操作」——实体出场状态一个都不更新却报完成

- **位置**：`engine/settlement/report-parser.ts:173` `parseFrontmatterFromText`（旧实现 `/^---\n([\s\S]*?)\n---/`）；唯一调用方 `engine/settlement-engine.ts:372#settleLightUnlocked` 读取正文「涉及人物/涉及地点/涉及势力/涉及物品功法」。
- **复现**：章节正文由外部编辑器（Notepad/VS Code 另存为 CRLF，或带 UTF-8 BOM）保存，或经 Windows 同步工具落盘 → 无分析报告时点章节结算 / Agent `settle_chapter` 传 `allowLight: true` → 轻结算解析正文 frontmatter 时四个列表全空 → 引擎不更新任何实体的出场章（`updatedCharacters/updatedLocations/...` 全为 0），但 `hasPreBodyFailure` 为假，仍把正文 frontmatter 标 `status: settled`，返回结果无 `lightPartial` → 弹窗/Agent 报「轻结算完成」。
- **完整使用路径**：章节结算弹窗 / Agent `settle_chapter` → `engine/settlement-service.ts#settleLight` → `SettlementEngine#settleLight` → `report-parser#parseFrontmatterFromText`（返回 `{}`，不抛错）→ 实体状态更新循环空转 → 正文标 settled → 成功文案。第二十一轮刚补的 `lightPartial` 失败可见性也救不了——解析器根本没检测到失败。
- **影响**：用户完全看不出问题：本章显示已结算，「涉及人物」等索引没进实体卡，信息债看板/出场状态/下一章上下文基于旧数据；Windows 用户用外部编辑器改过的章节越多，受影响面越大。
- **修复**：`shared/frontmatter.ts` 新增 `extractFrontmatterBlock(content)`（兼容 BOM、CRLF、闭合行尾随空格，返回 `{ inner, body }`）并把 `parseFrontmatter` 改为复用同一常量；`parseFrontmatterFromText` 改走它、按 `\r?\n` 切行。
- **回归测试**：新增 `tests/unit/engine/settlement-light-crlf-frontmatter.test.ts` 2 条（CRLF 正文：实体卡出场章与正文 settled 正常写入、无 lightPartial；BOM+CRLF 正文：涉及人物仍解析）；`tests/unit/engine/settlement/report-parser.test.ts` +3（CRLF、BOM+CRLF、闭合行尾随空格）；旧实现上述用例 4 failed。

### 30（P1）仓储层把 CRLF 章节读成空元数据——协同写作/上下文管理/实体状态拿到 0 卷 0 章

- **位置**：`engine/repository/domain/serializers/frontmatter-serializer.ts#parse`（旧实现 `/^---\n([\s\S]*?)\n---/` + `parseYaml` 按 `\n` 切行）；消费方 `engine/repository/domain/serializers/entity-factory.ts:388#chapterFromMarkdown`（`characterFromMarkdown` 经 `shared/entity-models.ts#buildBaseEntity` 的 body strip 也是 LF-only）。
- **复现**：章节序列化文本为 CRLF（外部编辑器保存、跨平台同步、旧数据迁移）→ `chapterFromMarkdown` 得到 `volume: 0`、`chapter: 0`、`title: ''`、`status: undefined`、`characters/locations/factions/items/tags` 全空、`body` 里混入 `---` 与 YAML 行 → 仓储层读者认为这章「没有标题、没有涉及人物、正文含元数据」。
- **完整使用路径（均为活路径）**：`engine/co-writer-engine.ts:451-452`（`characterRepo` / `chapterRepo`）、`engine/context-manager.ts:314/329/344/359/374`、`engine/entity-state-manager.ts:131/142`、`engine/consistency/consistency-audit-wiring.ts:166`、`ui/services/co-write-facade.ts:555-620` 的 getters。用户表现为协同写作上下文里该章「无涉及人物/无卷章归属」、一致性审计把章节当空、实体状态更新取不到本章元数据。
- **影响**：Windows 下常见编码差异直接让整个仓储读取层对受影响章节失真，且无报错（解析成功但字段为空）；与缺陷 29 同一根因的第二个实现，属典型「同类能力多套实现」残留。
- **修复**：`frontmatter-serializer.parse()` 改用 `extractFrontmatterBlock`（无块时 `Frontmatter.empty()` + body 原文；有块时 `parseYaml(block.inner)` + `body = block.body`），`parseYaml` 按 `\r?\n` 切行；顺带删除 `entity-factory.ts#projectFromMarkdown` 里一条结果被丢弃、只认 LF 的 `content.replace(...)` 死表达式（项目解析本就走 shared 真源）。
- **回归测试**：`tests/unit/engine/repository/domain/serializers/frontmatter-serializer.test.ts` +2（CRLF：name/age/tags/body；BOM+CRLF）；`tests/unit/engine/repository/domain/serializers/entity-factory.test.ts` +1（CRLF 章节：卷2/章7/标题/status written/四类实体与 tags 全部还原，body 不含 '卷: 2'）；旧实现 3 failed。

### 31（P2）CRLF/BOM 实体卡经仓储读入后 body 残留整段 frontmatter——状态同步写回后文件出现第二段 frontmatter

- **位置**：`shared/entity-models.ts:251#buildBaseEntity`（旧实现 `rawContent.replace(/^---\n[\s\S]*?\n---\n?/, '').trim()`，只认 LF、不认 BOM）；`characterFromMarkdown` / `factionFromMarkdown` / `locationFromMarkdown` / `itemFromMarkdown` 四类实体入口共用它。
- **复现**：人物/势力/地点/物品卡由外部编辑器（Notepad/VS Code 另存为 CRLF，或带 UTF-8 BOM）保存 → `EntityFactory.characterFromMarkdown`（`engine/repository/domain/serializers/entity-factory.ts:49-52`）→ shared `characterFromMarkdown` → `buildBaseEntity` 的 `body` 保留 `---\r\n姓名: …\r\n---\r\n` 整段 YAML；仓储读入的 model.body 已含 frontmatter。
- **完整使用路径**：`engine/repository/character-repository.ts#deserialize`（:39-41）/ `#serialize`（:43-45）→ `EntityFactory.characterToMarkdown`（:60-66，`return `${fmStr}\n${body}`;`）→ `BaseMarkdownRepository#save`（`engine/repository/base-markdown-repository.ts:188-207`）写盘；消费方 `engine/co-writer-engine.ts:619-627`（A1 再拼 `---\n${fmYaml}---\n${char.body}`，重复 YAML 进角色核心提取）、`engine/consistency/consistency-audit-wiring.ts:166`、`engine/context-manager.ts:310-314`、`ui/services/co-write-facade.ts:555-557`。缺陷 32 修好前写回恒失败只是「只读污染」，修好后每次实体状态同步都会把第二段 frontmatter 落盘。
- **影响**：CRLF/BOM 实体卡的正文在提示词/审查上下文里变成 YAML 元数据，角色核心与一致性审查读不到人设；状态同步落盘后文件出现两段 `---`，后续手工编辑与解析进一步失真。
- **修复**：`buildBaseEntity` 改用 AR22 新增的 `shared/frontmatter.ts#extractFrontmatterBlock(rawContent)?.body ?? rawContent`（兼容 BOM/CRLF/闭合行尾随空格），剥与不剥都 trim；四类实体卡同路径自动修好。
- **回归测试**：新增 `tests/unit/engine/repository/entity-crlf-body.test.ts`——CRLF 人物卡 body、BOM+LF 人物卡 body、势力/地点/物品 CRLF 卡 body 均不含字段名与 `---`，LF 人物卡 body 与旧行为逐字一致（与缺陷 32 的写回用例同文件共 5 条，旧实现 4 failed / 1 passed）。

### 32（P1）实体状态同步的仓储写回恒抛错被静默回退——缓存不失效、性能统计失真

- **位置**：`engine/entity-state-manager.ts#updateCharacterWithStateChange`（旧实现 `const charData = char.toJSON()`，改完普通对象后 `CharacterClass.from(charData as unknown as CharacterProps)`）；序列化端 `engine/repository/domain/serializers/entity-factory.ts:107-115#characterToDomainModel`（`character.frontmatter.toObject()`、`character.entityStatus?.toLegacyType()`）。
- **复现**：任意一次「同步实体状态」（`ui/full-writer/entity-state-controller.ts:80/88`、`main.ts:3480/3490` 命令）→ `applySingleChange` 的 `repo.findAll()` 命中角色 → `updateCharacterWithStateChange` 用 `Character.toJSON()` 重建对象：`BaseEntity.toJSON()`（`engine/repository/domain/aggregates/base-entity.ts:210-225`）把 `frontmatter` 降级成普通对象（`Frontmatter.toJSON()` 只是浅拷贝）、`entityStatus` 降级成字符串（`EntityStatus.toJSON()` 返回 `'active'`）；`Character.from`（`engine/repository/domain/aggregates/character-aggregate.ts:120-122`）只 `new Character(props)`、构造器（:51-53）仅 `{...props}` 不还原值对象 → `repo.save` 序列化时抛 `TypeError: character.frontmatter.toObject is not a function`。
- **完整使用路径**：`applySingleChange`（:325-398）catch 后 `log.warn('[EntityStateManager] Repository 更新失败，回退到文件操作:', e)` + `writeMisses++`，再走 fallback 直写文件（:356-397）。fallback 能改文件，但绕过 `repo.save` 的 L1/L2 缓存更新（`engine/repository/base-markdown-repository.ts:188-207`），且 `writeHits++` 在抛错前已执行（:340，命中缓存/读路径同段统计）→ 后续 `engine/co-writer-engine.ts:619-627`、`engine/consistency/consistency-audit-wiring.ts:166`、`engine/context-manager.ts:310-314` 在 LRU TTL 内可能读到旧 `currentStatus`；每次同步还刷一条 warning。
- **影响**：仓储写回路径实际是死路径（每次同步都静默回退）；`writeHits/writeMisses` 统计不可信，掩盖了「仓储层从未成功保存」这件事；缓存与磁盘短暂不一致。缺陷 31 修好前它反而不让污染落盘，所以两条必须同修。
- **修复**：保留值对象重建——`CharacterClass.from({ ...charData, entityStatus: char.entityStatus, frontmatter: char.frontmatter.merge({ '当前状态': …, entity_last_changed_at: now, entity_last_changed_chapter: …, entity_last_changed_reason: …, entity_status: get('entity_status') || 'active', entity_created_at: get('entity_created_at') || now }) } as unknown as CharacterProps)`；`Frontmatter` 不可变 `merge` 返回新值对象（`toJSON()` 的普通对象只是浅拷贝，不能直接改）；`currentStatus/lastChangedAt/lastChangedReason` 仍写进 charData。
- **回归测试**：`entity-crlf-body.test.ts` describe2——CRLF 人物卡（含自定义键 `自定义字段`）+ 最小 app mock，`applyStateChanges` 后断言 `perf.writeHits===1`、`writeMisses===0`、文件 `---` 分隔线恰好 2 条、`当前状态` 只出现 1 次、新状态/变更原因/自定义字段/正文全部保留；旧实现 save 抛错→fallback 在空 app 上返回、文件未更新（4 failed / 1 passed → 修复后 5 passed）。


### 33（P2）笔记级迁移的逐文件写失败被吞成成功——「迁移完成 / 无需迁移 / 已补齐」可能都是空操作

- **位置**：`engine/note-properties-service.ts#applyTagMigration` / `#applyPropertyCompletion`（每个文件 `catch` 只 `log.warn`）；`engine/entity-link-migrator.ts#applyEntityLinkMigration`（返回值只有写入文件数，失败不计数）；`engine/note-migration-service.ts#applyNoteMigration`（实体链接分支 `applied: plan.changes.length` 恒等于计划改动数，标签/属性分支恒 `ok: true`）。
- **复现**：项目里任一笔记文件被占用/只读、frontmatter YAML 损坏，或在扫描后被移走 → 命令面板「笔记迁移」（标签/属性/实体链接）或项目侧栏「补齐缺失属性」 → 逐文件 `fileManager.processFrontMatter` 抛错被 catch 吞掉 → UI 提示「迁移完成：写入 0 个文件」「已补齐缺失属性」；Agent 工具 `apply_note_migration` 在全部写失败时返回「无需迁移（扫描结果为空），未改动任何文件。」
- **完整使用路径**：`ui/command-ui-executor.ts:141-233` 三个迁移命令 → `engine/note-migration-service.ts#applyNoteMigration` → 各 apply 服务（逐文件写 frontmatter）→ 失败被吞 → service 返回 `ok: true` → 成功 Notice；`ui/project-side-panel-view.ts:309-325` 侧栏「补齐」按钮同样只看 `ok`；`engine/agent/harness/host-tools.ts:2030-2048` 的 `apply_note_migration` → `ui/services/agent-port.ts` → service → Agent 拿到「无需迁移」，模型据此告诉用户「没有需要迁移的内容」。
- **影响**：写失败时用户与 Agent 都以为迁移已完成，不会重试；被跳过的标签/属性/实体链接静默停留在旧状态，且除开发者控制台外没有任何可发现信号。实体链接分支的 `applied` 还恒等于计划改动数，进一步虚报「已写入 N 处」。
- **修复**：`applyTagMigration` / `applyPropertyCompletion` 返回 `{ written, added|filled, failed }`，`applyEntityLinkMigration` 返回 `{ written, failed, applied }`（`applied` 只累加成功文件的改动）；`NoteMigrationApplyResult` 新增 `failed`，`applyNoteMigration` 用 `summarizeApply` 统一收口（全部失败 → `ok: false` + `failed` 计数，部分失败 → `ok: true` 但带 `failed`）。**提示文案不放在引擎层**：`ui/command-ui-executor.ts` 三处入口在 `!ok` 且 `failed > 0` 时用 i18n `noteMigration.allWriteFailed`，部分失败用 `partialWriteFailed`；侧栏补齐按钮用 `writeFailedCount` / `nothingWritten`；Agent 工具写失败时返回 `ok: false` 并区分「全部未写入」与「部分完成，其余改动已生效，可重跑处理剩余项」；`agent-types.ts` port 返回类型补 `failed`。所有新增用户可见文案均为中英双语。
- **回归测试**：新增 `tests/unit/engine/note-migration-partial-failure.test.ts` 4 条（标签部分失败 `written 1 / failed 1 / applied 1`、标签全失败 `ok: false` / `failed 2` / 无 error（文案由调用方组装）、属性部分失败 `applied 1`、实体链接部分失败 `applied` 只计成功文件）；`note-migration-agent.test.ts` +2 条（全失败不再谎报「无需迁移」、部分失败 `ok: false` 并说明其余已生效）；`note-properties-service.test.ts` 断言补 `failed` 字段；旧实现 9 failed / 21 passed，修复后 3 文件 30 passed。 第二十五轮（AR25）`resolve-project-chapters.test.ts` 7 条（含弹窗接线）通过（旧口径 3 条枚举用例失败、旧弹窗接线失败），`agent-port-status.test.ts`/`agent-port-write-chapter.test.ts` 关联 2 文件 16 条通过（定向 3 文件共 23 条）。

### 34（P2）短篇/剧本项目的文面体检恒「未发现问题」——UI 与 Agent 章节枚举口径分裂

- **位置**：`ui/manuscript-precheck-modal.ts:98`（旧实现 `const entries = sortChaptersByNumber(getChaptersForProject(this.app, this.project));`）；`ui/project-utils.ts:297#getChaptersForProject` 只扫 `项目/03-大纲与章节/{正文,步骤结果}`。
- **复现**：创建或打开短篇小说（单元在 `短篇创作/03-正文/第N节.md`）或短剧剧本（`剧本创作/03-剧本/第N集.md`）项目 → 打开导出弹窗点「查看问题」/ 命令面板打开文面体检 → `getChaptersForProject` 返回空数组 → `checkChapterSources` 收到 0 个来源 → 报告 `total = 0` → 弹窗恒显示「✅ 未发现问题」。重复词、中英标点、引号配对、省略号等规则全部空转。
- **完整使用路径**：`ui/export-manuscript-modal.ts:287-289` 的「查看问题」按钮 → `new ManuscriptPrecheckModal(app, project).open()`；命令面板同一弹窗。弹窗注释自己承诺「Agent 工具 precheck_manuscript 与本弹窗共用同一入口（防两份实现）」，但 Agent 端口 `ui/services/agent-port.ts` 的 `resolveStepTarget`（:137-148）、`resolveProjectChapters`（:365-378）、`getProjectStatus`（:606-620）已有三份相同的模式感知枚举，UI 弹窗是唯一过期实现。
- **影响**：短篇/剧本作者在导出前做文面检查时永远拿到「没有问题」，不知道正文里有重复词/标点混用/引号不配对；导出成品带这些缺陷，且「体检通过」给了虚假保证。长篇项目不受影响，因此问题只在短篇/剧本使用路径上出现。
- **修复**：`ui/project-utils.ts` 新增导出 `resolveProjectChapters(app, project)`——读 `.project` 创作模式，长篇走 `getChaptersForProject`，短篇/剧本走 `listModeUnits` 并映射为同一 `ChapterListEntry`（chapter=unitName、volume=''、title/status/file/hasBody/written/size）；`ui/manuscript-precheck-modal.ts#scan` 改调它；`ui/services/agent-port.ts` 删除本地 `resolveProjectChapters`，`resolveStepTarget`/`listChapters`/`readChapter`/`precheckManuscript`/`getProjectStatus` 全部改调共享函数（UI 与 Agent 同一枚举口径）。
- **回归测试**：新增 `tests/unit/ui/resolve-project-chapters.test.ts` 7 条（短篇节单元、剧本集单元、旧版短篇回退、长篇卷章排序、缺 `.project` 回退、空项目、文面体检弹窗接线——短篇单元含「他他他他」触发 repeat 规则后 `report.total > 0` 且摘要不含「未发现问题」）；旧口径下短篇/剧本/旧版短篇 3 条枚举用例失败、旧弹窗接线用例失败（report.total = 0）；`agent-port-status.test.ts` 改按共享枚举 mock 断言。

### 35（P2）Agent 台账/知识库迁移失败被吞——回滚或部分失败仍报「迁移完成」

- **位置**：`ui/services/agent-port.ts:917-927#migrateLedgerAndKnowledge`（旧实现只返回 `{ ok: true, ledgerSummary, knowledgeSummary }`）；`engine/agent/harness/host-tools.ts:2198-2213` 的 `migrate_ledger_and_knowledge` 工具只在 `!result.ok` 时报错。
- **复现**：项目文件被占用/只读、ID 分配失败或写事务抛错 → Agent 调 `migrate_ledger_and_knowledge`（`dryRun: false`）→ `services/ledger-migration-service.ts#migrate` / `services/knowledge-migration-service.ts#migrate` 已把逐项失败收进 `failures`（整批事务失败时 `cards` 为空、`failures` 为 `[{ path: '(事务)', reason }]`）→ 端口丢弃 `failures` 与 `cards`，只要没抛异常就 `ok: true` → 工具输出「迁移完成：台账…/知识库…」并把迁移前算的 `summary`（计划条目数）当结果返回。
- **完整使用路径**：Agent 工作台/对话 → `migrate_ledger_and_knowledge` 工具 → `createAgentPort(...).migrateLedgerAndKnowledge` → `plugin.migrateLedger` / `plugin.migrateKnowledge`（`main.ts:2034-2055`，原样返回 service 结果）→ 端口丢字段 → 工具成功文案。同一能力的命令面板入口 `core/command-registry.ts:814-823` 只做 dryRun 预览（failures 恒空），公开 API `plugin-api.ts:106-114/269-275` 保留 failures，问题只在「端口 + 工具」这条消费链。
- **影响**：迁移可能一张卡都没写（整批回滚）或只写了一部分，用户与模型却收到「迁移完成」+ 计划条目数，不会重试也不会核对；旧台账/设定仍停留在单表，后续条目卡相关功能读不到数据。与第二十四轮（缺陷 33，笔记迁移）同根：失败明细在 service 已有，消费链把它吞了。
- **修复**：`engine/agent/agent-types.ts` 的 `migrateLedgerAndKnowledge` 返回类型新增 `ledgerCards/knowledgeCards` 与 `failures: Array<{ part: 'ledger' | 'knowledge'; path; reason }>`；`ui/services/agent-port.ts` 聚合两侧 `failures`、按来源标 `part`、以 `failures.length === 0` 作为 `ok`，并回报实际写入卡片数；`engine/agent/harness/host-tools.ts` 在 `!result.ok` 之前先处理 `failures`——`ok: false` + 前 5 项明细 + 「迁移未全部完成；请按失败原因修复后重试（失败项不会自动重试）」，成功文案追加「实际写入卡片：台账 N 张 / 知识库 M 张」，dryRun 预览文案不变。
- **回归测试**：`tests/unit/engine/synopsis-maint-agent.test.ts` +2（失败明细不报迁移完成、成功时报实际写入卡片数）；`tests/unit/ui/agent-port-status.test.ts` +2（全成功时 ok=true/failures 空/卡片数正确、任一服务 failures 时 ok=false 且按来源标注）；旧实现 4 failed / 25 passed，修复后 2 文件 29 passed。

### 36（P1）单元 AI 生成被取消后，已流出的部分正文被当成完整结果写回

- **位置**：`engine/mode-unit-writer.ts#generateUnitText` 的流式分支只在收到下一个 chunk 时检查 `options.signal?.aborted`，而 `engine/ai-api-stream.ts#callAIAsyncIterator` 在取消时按契约正常结束返回 `{ content: '', error: 'aborted' }` 而非抛错；`ui/full-writer/unit-writer-controller.ts#runAI` 的 `flushStream` 定时器、成功回写、catch 与 finally 均无轮次/目标守卫。
- **复现**：短篇/剧本单元点「AI 生成」→ 流式输出了几段后点「取消」（或直接点另一个单元）→ 引擎 for-await 循环结束后 `if (accumulated.trim()) return finish(accumulated)` 把半截正文当完整结果返回；若还没收到任何 chunk，则回退一次性 `ai.callAI(...)`，取消错误 `{ content: '', error: 'aborted' }` 被转成 name 为 `Error` 的普通失败，控制器按「失败」恢复 `originalBody` 并 flushSave。控制器侧：`cancelActiveGeneration()` 已把 `running = false / abortController = null`，但旧生成续体仍持有旧的 `ctx` 与 `editorEl`，迟到的 flush 定时器/成功回写会覆盖新一轮生成或已切换的单元编辑器，并 `flushSave()` 落盘。
- **完整使用路径**：`ui/full-writer-view.ts:854-865` 的 `cancelActiveRun`（切页签/切章）与单元工具栏「取消」→ `UnitWriterController#cancelActiveGeneration` → 旧 `runAI` 续体；`switchUnit`（:956-980）先 abort 旧生成再 `this.ctx = null` 并 `render` 新单元，旧续体的迟到回写会写进新单元正文。UI 状态提示「已完成并保存」/「已取消」，与磁盘正文不一致。
- **影响**：用户取消生成后，半截 AI 文本被写进正文并标记保存（或恢复原文时又把部分文本落盘）；切章/重新生成时旧结果覆盖新内容——典型「取消不生效 + 写错目标」。短篇/剧本单元目标字数短，半截文本很容易看起来像正常成稿，作者未必发现。
- **修复**：引擎新增 `abortedError()`（`name = 'AbortError'`），流式循环结束后与一次性调用前各补 abort 判定，`response.error === 'aborted'` 且 signal 已 abort 时抛 `AbortError`；控制器新增 `runSeq` 轮次号与 `AbortController` 身份快照，`flushStream`、成功回写、catch、finally 全部按 `runSeq + ctx + signal` 守卫，旧续体不再恢复正文、落盘或清掉新一轮的 `running` 状态。
- **回归测试**：新增 `tests/unit/engine/mode-unit-writer-abort.test.ts` 4 条（流式半截后取消抛 AbortError、零产出取消不回退一次性调用、非取消流异常仍回退、one-shot 返回 aborted 抛 AbortError）与 `tests/unit/ui/unit-writer-controller-abort.test.ts` 2 条（取消后立刻重新生成时旧续体不恢复原文/不落盘、切单元后迟到结果不写新单元）；旧实现引擎 3 failed / 1 passed、控制器 2 failed，修复后 3 文件 31 passed。

### 37（P2）结算产物写入失败在步骤流与批量入口静默——用户看到「章节结算完成」，结算表/快照/总览却缺失

- **位置**：`engine/step-runner.ts:2471-2473`（结算成功后仅 `log.warn` 产物警告）；`ui/full-writer/batch-pipeline-runner.ts:473-524#settle`（同样只写日志，结果不携带警告）与 `:246-258`（`BatchChapterResult` 没有警告字段）；`ui/batch-novels-modal.ts:187-207#renderSummary`（汇总只展示 failed）。
- **复现**：一键成文/步骤流跑到第 10 步结算成功，但结算表路径被占用或磁盘只读，或章节快照/叙事总览写入抛错——`engine/settlement/settlement-coordinator.ts#writeSettlementArtifacts` 返回 `{ written, warnings: ['结算表写入失败：…'] }`，`settlementArtifactNotice` 已能把警告格式化成「⚠️ …」，但步骤流只把 warning 写进控制台；批量 N 章入口同样只打日志，该章在汇总里仍算成功。
- **完整使用路径**：`ui/full-writer/chapter-orchestrator.ts` 一键成文 / `ui/batch-novels-modal.ts` 批量 N 章 → `StepRunner.executeSettlement` 或 `BatchPipelineRunner#settle` → `writeSettlementArtifacts` → 警告只落在 `log.warn`。对照已正确处理的三个消费方：结算弹窗 `ui/chapter-settlement-modal.ts:219`（showWarningNotice）、Agent `settle_chapter` 工具 `engine/agent/harness/host-tools.ts:1544`（「注意：…」）、`engine/settlement-service.ts` 返回 `artifactWarning`。
- **影响**：结算主数据已写入、本章继续标记完成，但结算表/章节快照/叙事总览可能缺失——作者在步骤提示与批量汇总里看不到任何异常，后续依赖这些产物（续写上下文、跨卷快照、质量面板）拿不到本次结算；与 AR21/AR24/AR26 同根：失败明细已存在，消费链只写日志。
- **修复**：`engine/step-runner.ts` 写盘后调 `settlementArtifactNotice(artifactReport)`，非空时 `callbacks.showNotice(notice, NOTICE_WARNING)`（复用既有中文文案，不新增引擎层界面文案）；`ui/full-writer/batch-pipeline-runner.ts#settle` 改为返回警告数组，`BatchChapterResult` 新增可选 `warnings`，`runChapter` 把它带回；`ui/batch-novels-modal.ts#renderSummary` 逐章列出警告并改用警告提示，汇总文案走新增 i18n `fullwriter.bp.artifactWarningLine` / `artifactIncomplete`（中英双语）。
- **回归测试**：`tests/unit/engine/step-runner-settlement.test.ts` +1（结算表写入失败 → `showNotice` 含「结算表写入失败」与 `EACCES`，旧实现 0 次调用）；`tests/unit/ui/batch-pipeline-runner.test.ts` +2（叙事总览写入失败时 `settle` 返回含失败原因的 warnings；全部成功返回空数组；旧实现返回 undefined 使断言失败）；修复后 2 文件 29 passed。

### 38（P2）「选中段落润色」按首次出现替换——重复段落改错位置，润色结果里的 `$&` 还被展开

- **位置**：`ui/polish-editor.ts#PolishAIPolishModal.applyResult`（旧实现 :1000-1014）用 `this.fullText.replace(this.selectedText, this.resultText)` 把润色结果替换回全文；选区只取 `window.getSelection()?.toString()`（:356）**不携带选区在全文中的位置**。
- **复现**：工作台润色编辑器正文里同一句出现两次（如「他笑了。」在第 3 段与第 17 段各一次）→ 选中第二处 → ✨AI 润色 → 选「选中段落润色」→ 应用 → **第一处**被改成润色版，选中的第二处保持原样；界面仍提示「已应用」并 `triggerAutoSave()` 落盘。若润色结果含 `$&` / `$1`，`String.replace` 会把它们当替换模式展开（`$&` 变成选区原文），写入内容被篡改。
- **完整使用路径**：`ui/full-writer-view.ts` 结算步骤渲染 `PolishEditor.render` → 正文编辑区（contenteditable，实体名用 `buildEntityMarkedFragment` 标记成不可编辑 span）→ 用户选中段落后点 ✨AI 润色（`ui/polish-editor.ts:353-380`）→ `PolishAIPolishModal` → `runPolish()` → `renderResult()` 的「应用」按钮（:989-993 调 `applyResult()` + `noticeApplied`）→ 回调 `editorDiv.empty()` 后重建 fragment → `triggerAutoSave()` → `runAutoSave` 写回 `STEP_KEYS.BODY_GENERATION` 与正文文件。对照同仓正确实现：`ui/rewrite-suggestion-modal.ts:222` 用 `editor.replaceRange(suggestion.rewrittenText, this.from, this.to)` 按位置替换；`ui/expand-text-modal.ts:207-216` 先比对当前选区是否仍是原选中文本再应用。
- **影响**：润色落点错误会被当成正常编辑写进正文——用户真正想改的句子没变、别处的句子被替换（可能是关键句/伏笔回扣），且提示「已应用」不会让人察觉。重复句在对话、口头禅、伏笔呼应的正文里很常见，属静默正文污染。
- **修复**：`shared/text-patch.ts` 新增 `applyTextPatchAt(content, oldText, newText, offset)`（按字符偏移替换已知片段：偏移处文本不一致即拒绝，与 `applyTextPatch` 的「唯一匹配」语义互补，替换一律用 slice 不做模式展开）；`ui/polish-editor.ts` 新增 `getSelectionStartOffset(editorDiv)`（以 Range 从编辑区起点到选区起点统计 `toString().length`，与 `extractPlainTextFromEditor` 的纯文本坐标一致），✨AI 润色按钮计算偏移并作为 `PolishAIPolishModal` 构造参数传入；`applyResult()` 优先按偏移替换，偏移失效（选区被改/坐标对不上）才退回首次出现，且兜底替换改为函数式返回值（`$&` 按字面写入）。
- **回归测试**：新增 `tests/unit/ui/polish-editor-selection-replace.test.ts` 6 条（重复文本按偏移只改选中处、`$&` 字面写入、偏移缺失/不匹配退回首次出现、全文模式、`PolishEditor` 接线断言）与 `tests/unit/shared/text-patch.test.ts` +8 条（偏移替换/越界/不一致/删除/`$&` 字面/无变更/空原文）；旧实现 11 failed（弹窗 3 failed / 3 passed、text-patch 8 failed / 10 passed），修复后 2 文件 24 passed。

### 39（P1）场景展开的质量告警没有消费方——缺对话骨架/名场面/状态变化时不提示，正文照样生成

- **位置**：`engine/scene-expander.ts#validateSceneExpansion`（:366-459）返回 `{ valid, errors, warnings }`；`engine/step-specials.ts#runSceneExpandStep`（:234-237）只用 `errors`，`validation.warnings` 被丢弃；`engine/step-validator.ts#validateSceneExpandWrapper`（:533-544）在 `valid` 时直接返回 `{ valid: true, missing: [], score: 92, level: 'complete' }`，无效时 `makeResult(found, total, result.errors)`——`warnings` 从不进入 `missing`/`level`。全仓再无第三个消费方。
- **复现**：工作台对一章点「🎬 Scene展开」，让生成结果里某个场景缺 `dialogue_beats`（或整章无名场面、某场景 `entry_state === exit_state`）→ 校验只报 `errors`（为空）→ 步骤照常落盘、标记完成并提示「🎬 Scene展开完成」；执行日志与状态区都看不到建议。旧场景卡模板没有 `dialogue_beats` 字段，真实 AI 输出常缺该字段，属常规触发。
- **完整使用路径**：`ui/full-writer-view.ts` → `engine/step-runner.ts#executeCurrentStep` → `engine/step-specials.ts#runSceneExpandStep`（生成 → `validateSceneExpansion` → `saveStepResult` → `host.showSuccess`）→ 正文步骤用 `ui/full-writer/template-vars-builder.ts:1209` 的 `dialogueSkeleton` 拼对话骨架（CHANGELOG v4.25 实测：少于 4 条对话骨架时正文对话占比几乎必然下降，模型只执行清单不执行比例指令）。`ui/full-writer/step-render-controller.ts` 的 `stepMissing` 只在手动保存时提示，AI 运行路径不经过它。
- **影响**：用户看到「场景展开完成」，实际拿到的是缺对话骨架/缺名场面/场景没有状态变化的场景卡；后续正文按缺失的骨架生成，对话密度、名场面标记与转场逻辑一起降级，且用户不知道需要「重新生成或补填」再继续。与用户点名的失败模式「变量赋值了但没有消费方，测试只测纯函数所以全绿」同型。
- **修复**：`engine/step-specials.ts#runSceneExpandStep` 保存成功后读取 `validation.warnings`：非空时 `host.showNotice(t('fullwriter.sr.sceneExpandWarnings', { count, detail }), NOTICE_WARNING)`（只展示前 3 条并注明还有更多，完整列表写 `log.warn`），为空时保持原 `showSuccess`；**不改变完成语义**——warnings 不并入 `missing`/`level`（会把常见旧格式场景判 partial，移动正文完成阈值）。文案走 i18n：引擎层只保留 key（该文件被 `scripts/audit-cjk.mjs` 判为 cross-layer 灰区，新增中文字面量会推高 greyChars），`i18n/messages/zh-CN.ts` / `en-US.ts` 各新增 `fullwriter.sr.sceneExpandWarnings`（占位符一致）。
- **回归测试**：`tests/unit/engine/step-runner-specials.test.ts` +2 条（质量告警时 `showNotice` 收到「4 项建议」及前 3 条内容、`showSuccess` 未被调用、步骤仍完成并落盘；无告警时不额外打扰）；旧实现 1 failed / 10 passed，修复后关联 i18n 目录 22 文件 152 条通过。

### 40（P2）交接脚本把字段值当替换模式——`$&` 会复制整块快照并撑爆 check:automation

- **位置**：`scripts/handoff.mjs:183` 旧实现 `const updated = text.replace(parsed.raw, renderBlock(fields));`——`parsed.raw` 是正则匹配（安全），但第二个参数 `renderBlock(fields)` 是含 `--stage` / `--delivered` / `--doing` 等人工输入字段值的字符串，被 `String.replace` 当成替换模式串。
- **复现**：`node scripts/handoff.mjs --from dsh --delivered '润色结果里的 $& 不再被展开'` → PROJECT-RULES.md 的 HANDOFF 块中 `$&` 展开成整个旧快照块，START/END 标记各出现 2 次、字段行变 14 行 → `npm run check:automation` 报 `HANDOFF 快照超过 10 行（实际 14 行）`，下一轮 `npm run preflight` 因此 EXIT 1。真实事故：AR29 收尾的 `--delivered` 含 `$&`（描述缺陷 38 的修复），损坏在下一次 preflight 才暴露。
- **完整使用路径**：每轮收工 `node scripts/handoff.mjs --from <me> --stage … --delivered …` → 更新 vault 根 `PROJECT-RULES.md` 的 HANDOFF 快照 → 下一轮开工各方只读该快照、`npm run preflight` 里的 `check:automation` 校验行数/版本/信箱。交付摘要里出现代码片段（`$&`、`$1`、`` $` ``）是正常内容，脚本却把它当替换模式。
- **影响**：快照块被复制成两套互相矛盾的记录，下一个接手的 Agent 读到错误阶段/提交；损坏发生在收尾步骤、不经过任何代码测试，只能在下一轮 preflight 暴露（本轮实际发生，且 AR29 当轮 preflight 已通过，说明事故在提交之后）。
- **修复**：`scripts/handoff.mjs:183` 改为函数式替换 `const updated = text.replace(parsed.raw, () => renderBlock(fields));`（字段值恒按字面写入，注释写明原因）；同时用同样的函数式替换把已被撑坏的 `PROJECT-RULES.md` 快照块（首 START 到末 END）整体重写为正确的 10 行 AR29 快照。
- **回归测试**：新增 `tests/unit/scripts/handoff.test.ts` 2 条（起真实子进程 + mkdtemp 临时 PROJECT-RULES.md，afterEach 清理）：字段值含 `$&` / `$1` / `$` 时按字面写入、START/END 各 1 次、字段行 10 行；普通字段更新仍保留其余字段。旧实现 1 failed / 1 passed，修复后 2 passed；`node scripts/handoff.mjs --check` 与 `npm run check:automation` EXIT 0（HANDOFF 10 行）。

### 41（P1）实体管理改名把人物卡「姓名」键写成「名称」——人物变「未知角色」，BOM 文件还写出第二段 frontmatter

- **位置**：`ui/existing-entity-manager.ts#_updateYamlName`（旧实现 :520-536，由 `_applyChanges` :473-502 的改名循环调用）；真源 `shared/entity-persistence.ts:79-84` 的 `KIND_META`（人物 `nameKey: '姓名'`，势力/地点/物品 `nameKey: '名称'`）。
- **复现**：打开人物生成弹窗 →「管理已有实体」→ 重命名某角色（如 林渊 → 林渊·改）→ 保存。旧实现用 `/^(?:名称|姓名)\s*[:：]/m` 匹配 `姓名: 林渊` 后整行替换成 `名称: 林渊·改`；`shared/entity-models.ts:285` 的 `fm.name || fm['姓名'] || '未知角色'` 两个键都取不到 → 该角色名变「未知角色」。用 BOM 开头的人物卡（记事本另存）改名，正则 `^(---\s*\n)` 失配 → 走「无 frontmatter」分支，在原文前再插一段 `---\n名称: …\n---`，文件出现两段 frontmatter。名里带 `$&` / `$1` 时替换串被 JS 展开。
- **完整使用路径**：`ui/generate-character-modal.ts:116`（或 faction/location/item 各自弹窗 :99、`ui/unified-entity-manager-modal.ts:166/599`、`ui/unified-entity-generate-modal.ts:899`）→ `ExistingEntityManagerModal#_applyChanges` 改名 → `_updateYamlName` / `_updateH1` → `app.fileManager.renameFile`。写入后的卡被以下消费方读取：`engine/repository/character-repository.ts:39-45`（EntityFactory 反序列化）→ `engine/context-manager.ts:1022-1038` 人物状态表、`engine/co-writer-engine.ts:619-628` A1 灵魂层（`extractCharacterCoreFromContent(char.name, …)` 直接展示「未知角色」）、`engine/consistency/consistency-audit-wiring.ts:166`、`ui/services/co-write-facade.ts:555-557`；`shared/entity-audit.ts:31-57` 的完整性审计经 `validateEntityContent` 要求人物卡有 `姓名`，改名后该卡进入待补全列表。
- **影响**：用户在「管理已有实体」里改名，人物卡的名字键被改成另一个键名，角色在写作上下文/协同写作/一致性审核里变成「未知角色」或旧名；再经仓储写回时 `name` 旧值优先，改名在数据层不生效。BOM 文件同时产出两段 frontmatter（YAML 无效/解析取第一段），名含 `$&` 时 YAML 值被替换成匹配片段。属静默数据损坏。
- **修复**：`shared/frontmatter.ts` 导出 `FRONTMATTER_BLOCK_PATTERN`（BOM/CRLF/闭合行尾容忍）；`shared/entity-persistence.ts` 新增 `entityNameKeyForDir(dir)`（四目录映射到 `KIND_META` 的 `nameKey`，未知目录回 `名称`，与旧行为一致）与纯函数 `updateEntityNameField(content, newName, nameKey)`：按 frontmatter 块切分 head/inner/tail，逐行匹配顶格键，第一个 `姓名`/`名称` 行替换为目标键，人物还同时更新 `name` 行；缺目标键时追加；无 frontmatter（含 BOM 判定）时前置新块；行尾按原样 CRLF 保持；所有替换用 map/字符串拼接，不做模式展开。`ui/existing-entity-manager.ts#_updateYamlName` 改为委托它；`_updateH1` 的 H1 替换改函数式。
- **回归测试**：新增 `tests/unit/shared/entity-name-field.test.ts` 9 条与 `tests/unit/ui/existing-entity-manager-rename.test.ts` 6 条（旧实现 14 failed / 1 passed，修复后 2 文件 15 passed），覆盖上述复现与双键/CRLF/BOM/`$&`/四目录映射。

### 42（P2）改名冲突时先写内容再跳过——文件内容已改名、文件名保持旧名

- **位置**：`ui/existing-entity-manager.ts#_applyChanges` 改名循环（旧实现 :473-502），冲突检查在 `vault.modify` 之后。
- **复现**：把角色「林渊」改名为已存在的「林冲」（目标 `项目/人物/林冲.md` 已存在）→ 旧实现先 `read` 原文件、`modify` 写回新 `姓名`/H1，再检查目标存在 → 记 failed 并 continue（不 rename）。结果原文件内容已变成「林冲」，文件名仍是 `林渊.md`；列表显示旧文件但正文自报新名。
- **完整使用路径**：同缺陷 41 的「管理已有实体 → 重命名 → 保存」；冲突提示只显示「失败 N 个」，用户通常会重试/跳过，不会注意到原文件已被改写。
- **影响**：失败操作产生部分写入（内容与文件名不一致），后续按文件名读取的列表/审计与按内容读取的上下文互相矛盾；重复改名时 `姓名` 可能被二次替换。
- **修复**：把目标存在性检查移到 `vault.read` / `modify` 之前，冲突直接 `failed++ continue`（不写内容、不 rename）；rename 保持在内容写入之后。
- **回归测试**：`tests/unit/ui/existing-entity-manager-rename.test.ts` 中的冲突用例（mock app 断言 `modify` 与 `renameFile` 均未被调用、failed=1、renamed=0）。

### 43（P1）上下文注入器把项目根取成模式库名——嵌套项目的实体/伏笔全部检索不到，只写进一个空注入块

- **位置**：`ui/context-injector-modal.ts#injectContext`（旧实现 :61-62）`const pathParts = filePath.split('/'); const projectRoot = pathParts[0];`；实体目录由 `shared/entity-reader.ts#entityDir` 按项目根推导，伏笔库旧实现 `:157` 用 `${projectRoot}/${SUBDIR_TIMELINE}`。
- **复现**：在 `长篇小说/测试书` 项目的某章正文上执行「上下文注入」→ projectRoot 取成 `长篇小说` → `entityDir('长篇小说','characters')` = `长篇小说/01-世界架构/人物`（不存在）→ `findFile` 对每个涉及人物/地点/势力/物品返回 null；伏笔目录同样不存在。正文只写入空的 `<!-- nw:auto-context:start -->` 块，Notice 仍显示「已注入上下文（1 人物, …, 0 伏笔）」。
- **完整使用路径**：`ui/command-registry.ts:140/586` 注册 `CONTEXT_INJECTOR`（仅长篇）→ `ui/command-ui-executor.ts:570-572` `new ContextInjectorModal(app, plugin).open()` → 弹窗用 `plugin.getActiveChapterTarget()` 取工作台选中章节/正文 → 按钮 `injectContext(target.bodyPath)`。模式库项目是本插件主流项目形态（`shared/project-catalog.ts#listProjectIds` 在 `长篇小说/短篇创作/剧本创作` 下枚举一层），嵌套项目是常规而非边界。
- **影响**：用户点「注入上下文」得到提示「已注入（N 人物…）」，实际正文没有任何人物状态/地点/势力/物品/伏笔，AI 写下一段时失去这些上下文；用户既不会重试也没有失败提示，属静默空转。
- **修复**：改用 `shared/paths.ts` 的 `projectIdFromPath`（真源 `shared/project-catalog.ts:103-111`，`长篇小说/书名` 与根级 `书名` 都返回正确项目 ID），保留 `|| pathParts[0]` 兜底；实体目录与 `pjForeshadowDB(projectRoot)` 随之正确。
- **回归测试**：`tests/unit/ui/context-injector-foreshadow.test.ts` 全部以嵌套项目路径铺设，旧实现因 projectRoot=`长篇小说` 4 failed / 0 passed，修复后 4 passed。

### 44（P2）待揭示伏笔按旧逐文件格式读取且跳过伏笔库.md、人物卡 frontmatter LF-only——表格数据与 CRLF/BOM 卡整段丢失

- **位置**：`ui/context-injector-modal.ts#injectContext`（旧实现 :90-102 的 `getField` / `getFileFrontmatter`，:157-171 的伏笔目录扫描）。
- **复现**：当前模板的伏笔数据是 `${project}/02-时间线与伏笔/伏笔库.md` 的 Markdown 表格（`shared/paths.ts:554 pjForeshadowDB`），且该文件被旧循环 `if (f.includes('模板') || f.includes('伏笔库')) continue;` 显式跳过——`unrevealed` 恒空；用记事本另存（CRLF）或带 BOM 的人物卡，`/^---\n([\s\S]*?)\n---/` 失配 → `fm=null` → 人物行整行被 `if (fm)` 跳过，人物表只剩表头。
- **完整使用路径**：同缺陷 43 的「上下文注入」入口；注入块由后续正文生成/协同写作读取。
- **影响**：注入块永远没有「待揭示伏笔」提示（伏笔回收节奏靠写手记忆）；外部编辑器保存过的人物卡不贡献任何当前状态/核心动机/金手指，用户看到「已注入 N 人物」但表格为空。与缺陷 29（轻结算正文 frontmatter）、缺陷 31（实体卡 body）同族：各自重写解析器而不走共享真源。
- **修复**：伏笔改走 `shared/foreshadow-table.ts#parseForeshadowRows`（`state === 'unrevealed'`、最多 3 条，占位/已回收行由真源丢弃）；人物卡改走 `shared/frontmatter.ts#parseFrontmatter`（容忍 BOM/CRLF，`fieldValue(fm, '当前状态')` 按名称取值，空值回退 `-`）；读失败仍 catch 降级，不阻断注入。
- **回归测试**：同文件 4 条覆盖（伏笔表格注入未揭示且不注入已回收、CRLF 人物卡取三字段、LF 卡回归、BOM+CRLF 伏笔库）；旧实现 4 failed / 0 passed，修复后 4 passed；关联 `data-consistency-r3b.test.ts` 锁内重读断言与 `entity-access-contract.test.ts` 共 14 条回归通过。

### 45（P1）BOM 开头（记事本另存）的世界观总览打开向导即被整段重写——名称被文件夹名覆盖、自定义 frontmatter 字段全丢

- **位置**：`ui/wizard-checker.ts#checkWorldviewComplete`（旧实现 :150-166 的 `/^---\s*\n([\s\S]*?)\n---/`）与 `#autoFillWorldviewNames`（旧实现 :234-331，同一正则判「有无 frontmatter」）。
- **复现**：把 `项目/01-世界架构/世界观总览.md` 用 Windows 记事本以「UTF-8 带 BOM」保存（文件以 `\uFEFF---` 开头），frontmatter 含 `世界名称: "盘古大陆"`、`项目名称: "书A"`、`题材: 玄幻`。打开完整写作工作台向导：`checkWorldviewComplete` 判 `fmNamesComplete=false`，`autoFillWorldviewNames` 判「无 frontmatter」→ 用 `basicFm` 覆盖（`tags`、`世界名称: ""`、`项目名称: "长篇小说/书A"`），再从正文提炼世界名（提炼不到就用文件夹名）→ 写回。结果「盘古大陆」变「书A」、项目名称变完整路径、`题材` 等自定义键全部消失。
- **完整使用路径**：`ui/full-writer/wizard-controller.ts` 的 openWizard / renderTabContent → `restoreWizardStepStatus` → `checkWorldviewComplete` + `autoFillWorldviewNames`；每次渲染都会执行，不是一次性迁移。旧正则的 `\s*` 能吸收 CRLF 里的 `\r`（故 CRLF 不触发），真实触发面是 BOM 开头——Windows 记事本/部分编辑器以「UTF-8 带 BOM」另存中文文本是常规操作。写入后的世界名称被项目名/文件夹名覆盖，后续世界观与大纲提示词都基于错误数据。
- **影响**：用户既有世界观设定在打开向导时被静默改写（无任何提示），自定义 frontmatter 字段整段丢失；此后所有依赖世界名称的生成步骤拿错值，且没有恢复入口。
- **修复**：`ui/wizard-checker.ts` import `extractFrontmatterBlock` / `parseFrontmatter`（AR22 真源，容忍 BOM/CRLF/闭合行尾随空格）；`checkWorldviewComplete` 改用 `parseFrontmatter(content)` 取字段；`autoFillWorldviewNames` 改用 `extractFrontmatterBlock` 取 `inner/body`（内部 CRLF 归一化后写回，避免混合行尾），只有真正没有 frontmatter 的旧文件才走 `basicFm`，并合并为一次 `vault.modify`（不再先写一次再读回）。「无 frontmatter 时项目名称写完整路径」的既有行为保持不变（`:974` 既有测试锁定）。
- **回归测试**：`tests/unit/ui/pure-helpers-coverage.test.ts` WizardChecker 套件新增 2 条：LF/CRLF/BOM/BOM+CRLF 四种文件均保留 `世界名称: "盘古大陆"` / `项目名称: "书A"` / `题材: 玄幻`；BOM+CRLF 且名称无效时只补名称、保留题材、项目名称写文件夹名而非完整路径。旧实现对应 2 条失败（整体红基线 4 failed / 0 passed）。

### 46（P2）CRLF 文笔风格 / BOM 开头实体卡被向导判未完成——已完成步骤被降级、重新生成入口可能覆盖手写内容

- **位置**：`ui/wizard-checker.ts#checkWritingStyleComplete`（旧实现 :421 的 `/^---\n([\s\S]*?)\n---/`）；`#checkEntitiesComplete`（旧实现 :490-493 同一形态 + body 剥离）。
- **复现**：①`文笔风格.md` 由外部编辑器以 CRLF 保存（`---\r\nsource: manual\r\n---\r\n…`）→ 旧正则 `^---\n` 失配 → `source` 读不到，本应凭「用户已手改」直接放行的文件改走模板结构检查 → false；②实体卡（如 `人物/测试卡.md`）以 BOM 开头 → `^---\s*\n` 匹配不到 BOM → 判「无 frontmatter」→ false。
- **完整使用路径**：每次打开/切换向导页签都执行 `restoreWizardStepStatus`，check 返回 false 时把已完成步骤降级（done→complete_with_warnings、executing→retry）。CRLF 由 `\s*` 吸收，故实体卡的真实断点是 BOM；文笔风格正则没有 `\s*`，CRLF 与 BOM 都断。
- **影响**：用户已完成（甚至手写）的步骤在向导里显示「需重试/有警告」，AI 重新生成按钮重新出现；用户点重新生成就会用模板/AI 覆盖手写文笔风格或实体卡。属静默降级，界面没有说明原因。
- **修复**：`checkWritingStyleComplete` 改用 `parseFrontmatter(wsContent)['source']`；`checkEntitiesComplete` 改用 `extractFrontmatterBlock(content)` 判存在性并取 `block.body`；其余结构检查与占位判定（`（待AI生成）` / `{{`）不变。
- **回归测试**：同文件新增 2 条：CRLF/BOM 四类实体卡均判完整；CRLF `source: manual` 文笔风格判完整。旧实现对应 2 条失败（整体红基线 4 failed / 0 passed），修复后该文件 123 passed。

### 47（P2）元文件备份：子目录读不出来被当成空目录，整棵子树缺失仍报「备份完成」

- **位置**：`engine/meta-backup-service.ts#scanDir`（旧实现 :61-76）与 `#backupMetaFiles`（旧实现 :156-163）；消费方 `ui/backup-yuan-modal.ts#backup()`（旧实现 :46-78）、`engine/agent/harness/host-tools.ts#backup_meta_files`（旧实现 :1947-1978）。
- **复现**：用 fake adapter 让 `元文件/项目A/元文件` 的 `list()` 抛 `EPERM`、其余目录正常 → 旧 `backupMetaFiles()` 返回 `ok: true`、`copied: 1`，返回体没有扫描失败字段；让顶层 `元文件` 抛错时返回 `{ ok: false, error: 'meta-empty' }`，被消费方当作「元文件为空」而不是读取失败。
- **完整使用路径**：设置 → 数据与备份 →「备份元文件」弹窗点备份（Agent 工具 `backup_meta_files` 同一入口）→ `scanDir` 递归列目录时某层读失败只写 `log.warn('[MetaBackupService] scan failed:', dir, error)` → 该子树文件不进备份 → 返回 `ok:true` → 弹窗提示 `✅ 备份完成：元文件_备份_2026…（N 个文件）` 并关闭；Agent 工具同样返回「备份完成」。
- **影响**：备份被用户当作维护/迁移前的完整快照，实际缺整棵子树且界面无任何提示；顶层读失败还会把「权限/同步冲突」误报成「元文件为空」，用户不会重试也不会去检查目录权限，按缺失的备份做覆盖/迁移有数据丢失风险。与 AR24/AR26/AR30 同族：明细在一侧已经存在，但没有传到消费方。
- **修复**：`scanDir` 的 `ScanResult` 增加 `failures: string[]`（catch 时记录目录路径，把「读取失败」与「目录为空」分开）；`backupMetaFiles` 汇总 `scanFailures`（前 20 条），`ok` 改为「复制失败与扫描失败均为空」，顶层扫描失败返回 `error: 'scan-failed'` 而不再冒充 `meta-empty`；`ui/backup-yuan-modal.ts` 在 `scanFailures` 非空时用 i18n 键 `backupYuan.scanIncomplete` 提示「备份不完整：N 个目录读取失败（前 3 条），已复制 X 个文件，请检查目录权限或同步状态后重试」且不关闭弹窗；Agent 工具 `backup_meta_files` 在 `scanFailures` 非空时返回 `ok:false`，列出前 5 个失败目录并明确「不要把本次备份当作完整备份」；`engine/agent/agent-types.ts` 端口返回类型补 `scanFailures`。
- **回归测试**：新增 `tests/unit/engine/meta-backup-service-scan-failure.test.ts` 4 条（子目录 EPERM → `ok:false` + `scanFailures` 含该目录 + 其余文件仍复制；顶层读失败 → `error:'scan-failed'` 且不等于 `meta-empty`；深层目录失败递归记录；全成功基线 `ok:true`、无 `scanFailures`）与 `tests/unit/engine/meta-backup-prune-agent.test.ts` +1 条（Agent 工具列出失败目录、不出现「备份完成」）；旧实现 4 failed / 12 passed，修复后 2 文件 16 passed。

### 48（P2）实体状态自动同步：检测六类变化，只写人物，界面按检测条数报「已更新 N 位角色」

- **位置**：`engine/entity-state-manager.ts#applyStateChanges`（旧实现 :240-249）与 `#applySingleChange`（旧实现 :325-398）；消费方 `ui/full-writer/entity-state-controller.ts#detectAndUpdateEntityStates`（旧实现 :106 的 ``new Notice(`✅ 已自动更新 ${changes.length} 位角色的状态`)``）与 `main.ts` 正文手动编辑重检（旧实现 :3489-3492 只写 `log.info`）。
- **复现**：fake aiEngine 让 `detectStateChanges` 返回 7 条变化（character 林渊、character 未知角色、location 青云峰、prop 断魂剑、relationship 林渊↔苏雪、foreshadow 玉佩之谜、plotNode 秘境之约），人物库只有「林渊」一张卡 → 旧实现 `applyStateChanges` 返回 void：林渊卡被更新、其余 6 条全部静默丢弃；界面提示仍是「已自动更新 7 位角色的状态」。同一人物名下返回 `entityType: 'location'` 时旧实现同样改写人物卡「当前状态」（不按类型分支）。
- **完整使用路径**：全章正文生成完成 / 修订（`bodyGeneration`、`fix`、`finalFix`）→ `ui/full-writer-view.ts#onStepComplete` 调 `EntityStateController.detectAndUpdateEntityStates` → `buildDetectPrompt` 明确要求六类（人物状态/新地点/新道具/关系/新伏笔/已完成节点）→ `detectStateChanges` 返回全部 → `applyStateChanges` 只按人物落盘 → Notice 用 `changes.length` 报「N 位角色」→ 刷新上下文栏。另一入口是正文手动编辑后的 `main.ts` 重检，同样只写人物，日志也用 `changes.length` 报「N 项变更」。
- **影响**：用户看到「已自动更新 N 位角色的状态」，实际可能一张人物卡都没写（新角色未建卡，或变化全是地点/道具/关系类）；新地点/新道具/新伏笔/关系/剧情节点变化全部丢失且无提示；同名地点还会被误当人物卡改写「当前状态」。与协同写作口径不一致：`engine/co-writer-engine.ts#confirmStateChanges` 把六类全部转为待确认事实（关系另入关系变更队列），只有 full-writer/手动编辑这条自动同步链只落人物。属「界面报成功、实际未处理」同族（AR24/AR26/AR30/AR34）。
- **修复**：`engine/entity-state-manager.ts` 新增导出 `EntityStateChangeOutcome { applied, unmatchedCharacters, unsupported }`；`applyStateChanges` 按 `entityType`（缺省 character）分支，非人物进 `unsupported` 并跳过，人物写入结果进 `applied`/`unmatchedCharacters`；`applySingleChange` 改为 `Promise<boolean>`（repo 写成功/文件写成功 true，未找到人物卡 false）。新增 `ui/full-writer/entity-state-notice.ts#buildEntityStateNotice` 按实际写入/跳过数组装提示（`fullwriter.entityState.*` 三个双语键）；控制器替换旧 Notice，`main.ts` 日志改为「写入 X 项，跳过 Y 项」。
- **回归测试**：新增 `tests/unit/engine/entity-state-manager-outcome.test.ts` 3 条（六类变化只写人物并回报 5 条跳过、同名地点类型不改人物卡、缺省 `entityType` 视为 character）与 `tests/unit/ui/entity-state-notice.test.ts` 2 条（有写入时报实际角色数+跳过数、零写入时警告不报「已自动更新」）；旧实现 2 个测试文件失败 / 3 条用例失败，修复后 2 文件 5 passed，关联 `entity-crlf-body.test.ts` / `co-writer-confirm-queue.test.ts` 10 条回归通过。
### 49（P2）短篇/剧本派生大纲重建：单元读取失败被静默当空文件，失败明细被丢弃仍报「重建完成」

- **位置**：`services/unit-derived-service.ts#generate`（单元读取 `readText`）、`ui/services/agent-port.ts#rebuildUnitOutline`、`core/command-registry.ts#runRebuildUnitOutlineCommand`、`engine/agent/harness/host-tools.ts` 工具 `rebuild_unit_outline`
- **复现**：短篇项目 `短篇创作/03-正文/第01节.md`、`第02节.md` 两节；让 `vault.read` 对 `第02节.md` 抛 `EBUSY`（文件被占用/同步冲突），执行「🧾 重建单元派生大纲（短篇/剧本）」或 Agent 调 `rebuild_unit_outline`（dryRun=false）。旧实现 `readText` catch 后返回空串，`parseShortUnitBody('')` 仍产出空卡并渲染 `## 第2节` 空小节；`failures` 为空，命令提示「派生大纲已重建：单元 2 个…」，Agent 工具提示「重建完成：单元 2 个…」。
- **完整使用路径**：命令面板 → 重建单元派生大纲 → 先 `dryRun=true` 预览再 `dryRun=false` 实际执行 → `UnitDerivedService` 扫描 `第NN节.md`/`第NN集.md` → 读文件 → 解析卡片 → 渲染 `分节大纲.md`/`分集大纲.md` 写盘；或 Agent 工具 `rebuild_unit_outline` 走同一服务。派生文件写入失败（只读/占用/建目录失败）同样只进 `failures`，无人展示。
- **影响**：派生大纲是短篇/剧本后续写作的规划视图；某节读不出来（同步未完成、文件占用）时派生大纲缺该节真实内容却报「重建完成」，用户不会排查；派生文件写失败时旧派生大纲原样保留，用户/Agent 以为已刷新，后续按旧规划生成可能缺节或串节。
- **修复**：`services/unit-derived-service.ts` 新增 `readUnitText` 供单元读取（非 TFile 或读异常直接抛，循环 catch 计入 `failures`；备份旧派生文件的容错 `readText` 保留）；`ui/services/agent-port.ts` 返回 `ok: failures.length === 0` 并透传 `failures`，`engine/agent/agent-types.ts` 端口返回类型补 `failures`；`engine/agent/harness/host-tools.ts` 在 failures 非空时列出前 5 项并明确「未完整生成/未全部写入，请修复后重试」；`core/command-registry.ts` 用 `commands.RebuildUnitOutlineIncomplete` 警告 Notice（12000ms，前 3 项 + 其余计数）替代「已重建」，成功路径文案不变。
- **回归测试**：`tests/unit/services/unit-derived-service.test.ts` +1 条（第02节 EBUSY → failures 含路径与原因、派生文件含第1节不含第2节）；`tests/unit/ui/agent-port-status.test.ts` +2 条（failures 原样透传且 ok=false；无失败 ok=true + failures 空）；`tests/unit/engine/synopsis-maint-agent.test.ts` +2 条（工具列失败项且不报完成；无失败仍报完成+摘要）；新增 `tests/unit/core/rebuild-unit-outline-command.test.ts` 3 条（失败 Notice 含失败项、成功 Notice 仍报已重建、非短篇/剧本项目提示仅适用）。旧实现 5 failed / 36 passed，修复后 4 文件 41 passed。

### 50（P2）项目速览对短篇/剧本恒显示 0/0——进度枚举固定走长篇章节扫描

- **位置**：`ui/project-side-panel-view.ts#renderProjectOverview`、`ui/project-utils.ts#scanProjectChapters` / `#resolveProjectChapters`
- **复现**：短篇项目 `短篇小说/测试短篇/短篇创作/03-正文/第01节.md`、`第02节.md` 均已写（体量 > 1500 字节或 `status: written`），在项目内任意笔记打开右侧栏 →「项目概览 → 进度」恒显示 `0/0 章（0%）`；剧本项目同理（集）。项目选择页同一项目显示 `2/2 节`，两处数字打架。
- **完整使用路径**：右侧栏「项目速览」在 `file-open` 与当前笔记 `metadataCache changed`（自动保存）时防抖重渲染 → `renderProjectOverview` 取 `vault.getFiles()` 快照 → 旧实现 `scanProjectChapters(app, [project], files)` 只认 `${project}/03-大纲与章节/` 下的正文/步骤结果 → 短篇/剧本单元目录不匹配，entries 为空 → `total = meta.totalChapters`（分卷大纲解析，短篇/剧本为 0）→ 显示 0/0。
- **影响**：项目速览是用户写作时最常看到的进度条；短篇/剧本已写完多节/多集仍显示 0%，用户无法从侧栏判断进度，也会与工作台选择页的数字互相矛盾，进而怀疑数据是否丢失。
- **修复**：`ui/project-utils.ts#resolveProjectChapters` 增加可选 `files?: TFile[]` 并传给 `listModeUnits`（与文面体检/Agent 共用模式感知入口、复用同一份文件快照）；`renderProjectOverview` 改为并行 `resolveProjectChapters` + `getProjectMeta`，进度单位改用 `meta.unitLabel`；i18n `projectSidePanel.progressValue` 增加 `{unit}` 占位（zh/en 同步，键总数不变）。
- **回归测试**：新增 `tests/unit/ui/project-side-panel-overview.test.ts` 3 条（短篇 `2/2 节`/`100%`、剧本 `1/2 集`/`50%`、长篇 `1/1 章` 不变），`tests/unit/ui/resolve-project-chapters.test.ts` +1 条（传入 files 快照后 `vault.getFiles` 不再被调用）；旧实现 3 failed / 8 passed（侧栏实际输出「进度 0/0 章（0%）」），修复后 2 文件 11 passed。

### 51（P1）全书规划 5 类质量注释只识别 2 类——蓝图降级/跨卷关键问题/章号缺口被报成「全书规划已生成」

- **位置**：`ui/plan-book-modal.ts` 的生成结果提示分支（旧 :367-374）、`engine/ai-outline-generator.ts#generateOutline` 的注释追加段（:468-497）
- **复现**：长篇项目触发「AI 全书规划」，让全局蓝图在 3 轮内无法补全（或让某卷未达标、跨卷验证有 criticalIssues、全书章号仍缺章）→ 生成器把这些情况以 HTML 注释追加到最终大纲末尾；弹窗旧实现只匹配「验证警告」「降级生成提示」两个子串，另外 3 类注释存在时仍走 `showSuccessNotice('全书规划已生成…')`，随后自动打开章节树。
- **完整使用路径**：工作台「AI全书规划」→ `PlanBookModal.generate` → `AIEngine.generateOutline`（Phase 1 蓝图 / Phase 2 分卷 / Phase 3 跨卷验证 / Phase N+2 定向修复 / Phase N+3 全局补章）→ 追加 5 类注释 → `writeVolumeOutlines` 落盘分卷大纲 → 弹窗按 `hasWarnings` 决定提示 → 关闭并 `ChapterOutlineTreeModal.open()`。章节树只展示章节表，不渲染这些注释，普通用户不会去翻分卷大纲文件里的 HTML 注释。
- **影响**：蓝图降级（转折点/伏笔/势力/角色时间线可能缺失）、跨卷关键问题、全书章号缺口存在时，用户看到绿色「全书规划已生成」并直接批量建章/开写：缺章会导致建章文件缺失，跨卷重叠会导致章号重复，蓝图降级会让后续正文缺少约束——全部无提示、无补救入口。
- **修复**：新增 `shared/outline-annotations.ts` 作为标记与识别单一真源（`OUTLINE_ISSUE_MARKERS` / `OutlineIssueKind` / `summarizeOutlineIssues`）；`engine/ai-outline-generator.ts` 的 5 个注释标题改用同一组常量；`ui/plan-book-modal.ts` 改用 `summarizeOutlineIssues` 汇总，命中任一类别即警告提示并按 `planBook.outlineIssue.*` 列出类别清单（中英双语 6 个新键），只有零命中才提示成功；判定不阻断生成、不改变落盘内容。
- **回归测试**：新增 `tests/unit/shared/outline-annotations.test.ts` 10 条（5 类真实注释形态各自命中、组合顺序、干净大纲不误报、带后缀的「跨卷验证待完善问题（修复后仍存在）」仍识别、普通文本不误报）与 `tests/unit/ui/plan-book-modal-outline-issues.test.ts` 3 条（弹窗走共享识别且旧两类启发式已移除、有问号走 `planDoneWithIssues`、生成端 5 类引用同一常量）；旧实现 2 个测试文件失败 / 3 条用例失败（共享模块缺失 + 接线断言失败），修复后 2 文件 13 passed。

### 52（P2）批量蒸馏 writeback 单章回写失败被吞——界面与 Agent 仍报「已按 writeback 模式回写权威数据」

- **位置**：`engine/distill-run-service.ts#runDistill` 的 writeback 分支（旧 :162-174）、`ui/command-ui-executor.ts#runDistillBatch`（旧 :879-954）、`engine/agent/harness/host-tools.ts` 的 `run_distill_batch`（旧 :1601-1634）
- **复现**：设置里把「蒸馏回写模式」设为 `writeback`，对「A 章有 `.蒸馏回流.json` 侧车、但摘要/人物卡写入会失败」的 vault 执行「批量蒸馏」（选中至少 2 章）→ `applyDistillBackflow` 抛错（磁盘只读/文件被占用）或返回 `backflowErrors`（协议回写失败）→ 旧实现循环里 catch 吞掉异常、返回值整个丢弃，`writebackApplied` 恒 true → 批量完成提示「批量蒸馏完成：成功 N 章」、Agent 工具追加「已按 writeback 模式回写权威数据。」
- **完整使用路径**：命令面板/工作台触发 `runDistillBatch` → 扫描候选 → `OperationConfirmModal` 确认 → `runDistill` 逐章生成侧车 → writeback 分支逐章 `applyDistillBackflow`（写摘要记忆/回填正文/分卷大纲/人物卡/承诺账本/时间线/场景出入/关系）→ 失败被 `catch { /* silent-ok */ }` 吞掉 → 返回 `writebackApplied: true` → UI `showSuccessNotice(t('distillBatch.done', …))`；Agent 路径经 `agent-port.runDistillBatch` 原样转发 outcome → `run_distill_batch` 按 `writebackApplied` 追加回写完成说明。
- **影响**：writeback 模式的目的就是让章节蒸馏直接写回权威数据；某章回写失败时权威摘要/人物卡/承诺账本仍是旧状态，用户与模型却被告知已回写，后续依赖这些权威数据的一致性检查、上下文注入与结算会用旧数据，且没有任何入口提示去重跑该章。
- **修复**：新增 `engine/distill-run-service.ts#applyDistillWritebacks()` 收集逐章结果（侧车缺失不算失败；`parseDistillRecord` 为空、回写抛错、`backflowErrors` 非空分别计入 `failed` 与 `errors` 明细，失败只写英文 log）；`DistillRunOutcome` 与 `engine/agent/agent-types.ts` 端口返回类型增加 `writebackAppliedCount / writebackFailed / writebackErrors`；`run_distill_batch` 在 `writebackFailed > 0` 时返回 `ok:false` 并列出前 10 条失败详情；批量入口 `writebackFailed > 0` 改用警告 Notice（新增 `distillBatch.writebackPartial` 中英双语键）。
- **回归测试**：新增 `tests/unit/engine/distill-run-writeback.test.ts` 3 条（逐章收集：全成功 / 抛错+backflowErrors 明细 / 侧车缺失不计失败）与 2 条 `runDistill` 集成（writebackFailed=2 且 errors 含章名原因、全成功 appliedCount=2），`tests/unit/ui/command-ui-executor-distill-writeback.test.ts` 2 条（失败→警告 Notice 12s 且无「批量蒸馏完成」、成功→原成功提示），`tests/unit/engine/quality-distill-agent.test.ts` +1 条（Agent 工具 ok:false + 失败明细、不含「已按 writeback 模式回写权威数据。」）；旧实现分别 5 failed、1 failed+1 passed、1 failed+11 passed，修复后 4 文件 21 passed。

### 53（P2）单章结算回写忽略 backflowErrors——部分权威数据写失败仍只报「已回写权威数据」

- **位置**：`engine/step-runner.ts#applyWritebackFromSidecar`（旧 :842-866）
- **复现**：同上开启 `writeback` 模式，单章完成结算走侧车回写 → `applyDistillBackflow` 返回 `backflowErrors: ['人物卡写入失败']`（不抛错，只是部分失败）→ 旧实现只在 `character/promise/timeline/map/relationship` 计数合计 > 0 时提示「已回写权威数据（人物 N 项…）」，`backflowErrors` 被忽略。
- **完整使用路径**：工作台单章「结算」→ `StepRunner` 结算后 `applyWritebackFromSidecar` 读 `.蒸馏回流.json` → `applyDistillBackflow` 部分写入失败记入 `backflowErrors` 并返回 → `applyWritebackFromSidecar` 成功分支按计数提示回写完成 → 用户看到完成，实际某类权威数据未写入。
- **影响**：与批量路径同类，但发生在单章结算入口；部分失败比整章失败更隐蔽（一些数据写成功、一些没写），用户无感且不会重跑。
- **修复**：`applyWritebackFromSidecar` 先取 `result.backflowErrors ?? []`，非空时提示 `distillApply.backflowPartial`（沿用单章手动应用路径同一键，含失败明细），否则保持原 `distillApply.backflowDone`；不改写入逻辑与计数口径。
- **回归测试**：新增 `tests/unit/engine/step-runner-writeback.test.ts` 2 条（`backflowErrors` → Notice 含「人物卡写入失败」且不含「已回写权威数据」；全成功 → 含「已回写权威数据」）；旧实现 1 failed / 1 passed，修复后 2 passed。

### 54（P1）情节画布跨卷拖拽只改章号、不移动章节表格行——分卷大纲章号错乱且提示保存成功

- **位置**：`ui/plot-canvas-modal.ts#saveAll`（旧 :312-353）与 `#handleDrop`（:263-282）；解析侧 `ui/plot-canvas-parser.ts#parseVolumeOutline`（旧实现只记 `rowLine`/`sourceIdx`，不记卷归属与表格数据区范围）。
- **复现**：长篇项目两卷各一章：第1卷文件行 `| 1 | A |`、第2卷文件行 `| 2 | B |`。打开情节画布把第2卷的 B 拖到第1卷最前面 → 旧 `saveAll` 全局重编号为 B=1、A=2，但只把新章号写回「原卷文件的原行号」：第1卷文件变成 `| 2 | A |`、第2卷文件变成 `| 1 | B |`。重开画布：第1卷从第2章开始、第2卷里出现第1章，跨卷移动完全未生效；界面仍提示「✅ 已重排并保存 2 处章节顺序」。
- **完整使用路径**：命令面板/工作台「情节画布」→ `PlotCanvasModal.loadOutline` 逐文件解析卷与章节行 → 拖拽章节卡片 `handleDrop` 跨卷在内存中 splice → `saveAll` 写回所有分卷大纲文件 → `refresh` 重绘。回写后的分卷大纲是批量建章（`engine/batch-create-service.ts`）、章节树（`ui/chapter-outline-tree-modal.ts`）、续写规划等入口的章节真源，章号错乱会连带建章/定位正文错位；连续两次拖拽还会用旧 `rowLine` 覆盖别的行。
- **影响**：跨卷拖拽是画布头注释明确承诺的能力（「同卷内 + 跨卷」），实际只在视觉上换了位置，数据一行都没移动：目标卷缺章、源卷章号不连续，而提示是绿色成功。用户据此继续批量建章会把新章建到错误卷/错误章号；画布与分卷大纲文件、章节树从此不一致。属「界面报成功、数据未生效」同族（AR24/AR26/AR34/AR36）。
- **修复**：`ui/plot-canvas-parser.ts#VolumeNode` 记录 `sourceIdx / sectionStartLine / sectionEndLine / tableStartLine / tableEndLine`；新增纯函数 `formatChapterRow`、`rebuildVolumeTableRows`（按当前卷节点顺序重写数据区章节行，保留非章节行；无表但有章节时在段末补表）、`rebuildSourceLines`（同文件按卷从后往前重建）；`ui/plot-canvas-modal.ts#saveAll` 改为先全局重编号，再按 `sourceIdx` 分组重建各分卷文件的表格并写盘，写完后 `await this.loadOutline()` 重新解析刷新行号/卷归属，最后按章节总数提示成功；同卷重排/无变更保存行为不变，多列表行的其余列经 `conflict` 原样往返。
- **回归测试**：新增 `tests/unit/ui/plot-canvas-save-cross-volume.test.ts` 4 条（跨卷拖拽后 B 行写入第1卷文件且全局章号连续、第2卷不再留有 B；同卷重排；无变更保存文件内容逐字节不变；多列表行重排后保留其余列），`tests/unit/ui/plot-canvas-parser.test.ts` +2 条（卷归属/段落范围/表格数据区范围、无章节表记 -1）；旧实现 2 文件 3 failed / 11 passed（跨卷后第1卷只有 `| 2 | A |`），修复后 3 文件 19 passed。

### 55（P2）章节树点按 ▲▼ 重排不标记未保存——成功提示后关闭弹窗静默丢弃顺序

- **位置**：`ui/chapter-outline-tree-modal.ts#moveChapter`（旧 :1050-1057）与 `#moveScene`（旧 :1036-1041）；对照拖拽入口 `#handleDrop` :1264、`#handleSceneDrop` :1151（两者都有 `this.dirtyGuard.markDirty()`）与 `ui/components/modal-dirty-guard.ts#attach`（dirty=false 时直接 `originalClose()`）。
- **复现**：打开章节树点章节行 ▲/▼（或场景 ▲/▼）→ 顺序变化并提示「已移动」→ 直接 Esc / 点弹窗外关闭 → 不弹未保存确认、弹窗直接关闭 → 重开章节树顺序复原，分卷大纲文件未改。旧实现 `moveChapter` / `moveScene` 移动后只 `showSuccessNotice` + `render()`，从未 `markDirty()`，所以 `ModalDirtyGuard` 认为无改动。
- **完整使用路径**：章节树（M3-3 触屏排序入口，注释明确「触屏没有 HTML5 drag」）→ 点按 ▲▼ → 内存移动 + `updateAllChapterNumbers` / `reindexScenes` + 成功 Notice → 关闭（X / Esc / 点外部均走被覆写的 `close`；footer「取消」是显式放弃，先 `markClean`）→ 本应弹「有未保存修改」但 dirty 未置位 → 排序丢失；只有手动点「保存」才落盘。
- **影响**：移动端唯一排序入口的数据被静默丢弃，且「已移动」成功提示让用户以为已生效；随后按旧顺序继续批量建章、正文定位会延续错误顺序。
- **修复**：两处移动成功后调用 `this.dirtyGuard.markDirty()`（与拖拽入口语义一致），边界移动（`moveArrayItem` 返回 false）提前 return 不标脏；不改保存时机与撤销栈，`saveAll` 成功仍 `markClean()`。
- **回归测试**：新增 `tests/unit/ui/outline-tree-move-dirty.test.ts` 4 条（章节/场景下移各标脏 1 次、边界移动不标脏），并在 `tests/unit/ui/mobile-reorder-contract.test.ts` 的 helper 补 dirtyGuard 替身；旧实现 2 failed / 2 passed，修复后 2 文件 9 passed。

### 56（P1）语料库索引读坏/读不出被当空库——一次写入静默覆盖整库且不留档

- **位置**：`services/corpus-store.ts` 的 `listAll`（旧 :38-46）、`upsertMany`（旧 :60-79）、`setDisabled`（旧 :86-95）、`remove`（旧 :101-109）；持久化文件 `.obsidian/plugins/novel-writer-ai/data/knowledge-corpus/index.json`（`shared/paths.ts#pluginDataFile`）。
- **复现**：把 `index.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 打开知识库「专属语料库」页签：列表为空、显示「语料库还是空的」（`listAll` catch 成 `[]`）→ 点「从拆解结果构建」或编辑/合并任意条目 → 旧完整库被「空数组 + 新条目」覆盖写回 `index.json`，原有最多 5000 条语料永久丢失，目录里没有任何 `.corrupt` 留档。启停按钮在读不出时同样「点了没反应」（`setDisabled` 的 catch 只吞写入失败）。
- **完整使用路径**：知识库视图 → 语料库页签 `renderCorpusList` → `CorpusStore.listAll()` → 索引损坏则显示空库 → 任一写入口（构建 `buildCorpusFromVectors`、编辑 `saveCorpusEdit`、合并 `mergeSelectedCorpus`、启停 `setDisabled`）→ 内部再读一次（仍为空）→ 合并后 `save()` 直接覆盖 `index.json`。语料库是跨书全局素材库，同样被 `KnowledgeInjector.buildCorpusInjection`（场景展开/正文生成提示词）与协同写作右栏消费：数据丢失后提示词里的「可用梗/桥段」也随之消失，且用户没有任何「库被重置」的感知。
- **影响**：一次非原子写入/同步冲突之后，用户的全部语料在任意一次点击时被静默洗掉，无法从插件内恢复（无留档、无备份）；同时「空库」是合法初始状态，用户无法区分「本来就没有」和「刚被清空」。属「失败被当作空数据继续写」类型，比 AR24/AR26/AR34 的「报成功」更严重：它直接覆盖源数据。
- **修复**：`CorpusStore` 新增 `CorpusReadResult` 与私有 `readEntries()`（区分「不存在 / 读失败 / 解析失败」）、`loadForWrite()`、`archiveCorrupt()`：`listAll()` 展示路径仍降级为空数组并 warn；三个写入口改走 `loadForWrite()`——解析失败先把原始内容留档为 `index.corrupt-<时间戳>.json` 再按空库重建，留档失败或文件存在但读不出时抛错中止写入（原文件与索引都不动）。知识库启停按钮补失败提示（i18n `knowledgebase.corpus.writeFailed`，中英双语，各 6858 条）。
- **回归测试**：新增 `tests/unit/services/corpus-store-corrupt.test.ts` 6 条（解析失败留档重建、留档失败中止且原文保留、读不出中止且不凭空造空索引、`entries` 非数组按损坏处理、索引缺失正常写入、`listAll` 降级）；`tests/unit/services/corpus-store.test.ts` 的 `MemoryAdapter` 补 `exists()`；旧实现 4 failed / 2 passed，修复后 2 文件 10 passed。

### 57（P1）读者互动数据文件读坏被当空集合——一次保存/删除静默覆盖互动点与选择记录

- **位置**：`services/reader-interaction-store.ts` 的 `list()`（旧 :46-56）、`upsert()`（旧 :59-81）、`remove()`（旧 :84-97）、`recordResponse()`（旧 :100-138）、`listResponses()`（旧 :141-151）；数据文件 `<项目>/05-读者互动/interactions.json` 与 `<项目>/05-读者互动/responses/<章节>.json`。
- **复现**：把 `interactions.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 打开场景卡 🎯 弹窗：互动点列表为空（`list()` catch 成 `[]`）→ 新建或编辑任一条并保存 → 写锁内再次 `list()` 仍为空 → 以「空集合 + 1 条」覆盖写 `interactions.json`，原有互动点全部永久丢失且无留档。`responses/<章节>.json` 损坏时同理：读者在预览里提交任一选择，`recordResponse` catch 解析失败后新建空文件写回，该章此前所有读者的选择记录被静默清空。删除路径（`remove()`）也会触发同样的「空集合覆盖写」。
- **完整使用路径**：场景卡工具栏 🎯 → `ReaderInteractionModal` → 保存 `store.upsert()` / 删除 `store.remove()` → 写锁内先 `list()`（损坏则空）→ 合并后 `writeJson` 覆盖；读者预览 `reader-preview-view` 提交选择 / 评论 → `store.recordResponse()` → 读 `responses/<章节>.json`（损坏则 catch）→ 新建空记录再写回。互动点与选择记录正是导出的唯一数据源，数据丢失后「导出互动结果」只剩新提交的内容，作者无法复盘；而空列表是合法初始态，用户无法区分「本来没建」和「刚被清空」。
- **影响**：一次非原子写入/同步冲突之后，作者再保存/删除任意一条互动点，或任一读者提交一次选择，都会把该项目的互动数据静默洗掉，无法从插件内恢复；被清空的是「读者已经做过的选择」这类不可重建数据。
- **修复**：`ReaderInteractionStore` 新增 `JsonReadResult` 与私有 `readJsonFile()`（区分「不存在 / 读失败 / 解析失败」）、`loadPointsForWrite` / `loadResponsesForWrite`、`archiveCorrupt()`：`list()` / `listResponses()` 展示路径仍降级为空列表并 warn；`upsert` / `remove` / `recordResponse` 改走写入前校验——解析失败先把原始内容留档为同目录 `*.corrupt-<时间戳>.json` 再按空集合重建，文件存在但读不出或留档失败时抛错中止写入（原文件不动）。`ui/reader-interaction-modal.ts` 的保存/删除补失败 Notice（i18n `readerInteraction.saveFailed` / `readerInteraction.deleteFailed`，中英双语）。`ui/reader-preview-view.ts` 不改：其提交/导出本就有失败提示，损坏时按无互动展示属刻意降级。
- **回归测试**：新增 `tests/unit/services/reader-interaction-store-corrupt.test.ts` 8 条（互动点解析失败留档重建、读不出中止且原文保留、留档失败中止且零写入、解析失败时删除同样留档、选择记录解析失败留档重建、选择记录读不出中止、展示路径降级不写盘、正常写入不产留档）与 `tests/unit/ui/reader-interaction-modal-write-failure.test.ts` 2 条（保存失败 Notice 且解除 saving、删除失败 Notice 且列表只刷新一次）；旧存储实现 6 failed / 2 passed、旧弹窗 2 failed，修复后 2 文件与关联互动套件共 4 文件 16 passed。

### 58（P1）质量面板两个结果文件读坏被当空历史——一次自动写入静默覆盖整份记录

- **位置**：`services/quality-panel-service.ts` 的 `load()`（旧 :79-89）、`record()`（旧 :91-131）；`services/four-check-store.ts` 的 `load()`（旧 :97-122）、`record()`（旧 :124-165）；数据文件 `<项目>/04-项目总控/质量面板/校验历史.json`（按条追加、最多 200 条）与 `四项校验.json`（按章覆盖、最多 500 章）。
- **复现**：把 `校验历史.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 打开质量闭环面板：历史为空、仪表盘无记录（`load()` catch 成空数组）→ 运行一次「生成后校验」或「定向修订」→ `record()` 再次读空后以「空历史 + 1 条」覆盖写，此前最多 200 条校验记录永久丢失且目录里没有 `.corrupt` 留档。`四项校验.json` 同理：正文保存步骤 7 自动 `record()`（`engine/step-runner.ts:951`）或面板「按磁盘正文重算」（`engine/quality/four-check-refresh.ts:115`）都会以「空快照 + 本章」覆盖写，全部章节的四项校验历史被静默清空。
- **完整使用路径**：质量闭环面板 → `runPostGenerationCheck`（`main.ts:2294` → `:2303` `QualityPanelService.record`）或 `autoReviseChapter`（`main.ts:2222` → `:2244` 同一 `record`）→ 写锁内 `load()`（损坏则空数组）→ 合并新记录后 `adapter` 覆盖写 `校验历史.json`；四项校验 → 正文保存步骤 7（`engine/step-runner.ts:951`）或 `refreshFourChecks`（`main.ts:2282` → `FourCheckService.refresh` → `engine/quality/four-check-refresh.ts:115`）→ `FourCheckStore.record` → 读空 `chapters` 后覆盖写 `四项校验.json`。展示侧 `QualityPanelService.view`（`main.ts:2191`）与 `ui/quality-loop-modal.ts:146` 的四项校验软视图同样把损坏读成空——用户看到的是「还没有记录」，而不是「记录已损坏」。
- **影响**：这两个文件是质量闭环与六维仪表盘/四项校验趋势的唯一数据源，且写入由「运行校验」「正文保存」这类高频自动动作触发——一次非原子写入或同步冲突之后，用户下一次常规操作就会把可复盘的质量历史静默洗掉，无法从插件内恢复；「本来没有记录」与「刚被清空」在界面上不可区分，用户不会意识到需要处理。属「失败被当作空数据继续写」同族（AR42/AR43），但触发更自动、用户更无感。
- **修复**：两个 store 各新增结果类型（`JsonReadResult` / `FourCheckReadResult`）与 `readRecords()` / `readStore()`（区分「不存在 / 读失败 / 解析失败」，并校验 `records` 为数组、`chapters` 为对象）、`loadForWrite()` 与 `archiveCorrupt()`；`record()` 改走 `loadForWrite()`——解析失败先把原文留档为 `校验历史.corrupt-<时间戳>.json` / `四项校验.corrupt-<时间戳>.json` 再按空集合重建；文件存在但读不出或留档失败时抛错中止写入、原文件保留。`view()` / `load()` 展示路径保持降级为空并 warn，不阻断面板与仪表盘打开。
- **回归测试**：新增 `tests/unit/services/quality-panel-corrupt.test.ts`、`tests/unit/services/four-check-store-corrupt.test.ts` 各 6 条（解析失败留档重建、读失败中止且原文不变且不留档、留档失败中止、字段形状不对按损坏、展示降级不写盘不留档、正常写入不产留档）；既有 `quality-panel.test.ts` 损坏用例改为断言留档文件。旧实现 4 文件 9 failed / 16 passed，修复后 25 passed。

### 59（P1）ID 登记表读坏被当空表——台账/知识库迁移一次分配静默清空全部既有 ID

- **位置**：`services/id-registry-service.ts` 旧 `load()`（读失败 / JSON 解析失败 / 结构不可信一律 catch 成 `emptyRegistry()`）与 `#ensureId`；持久化文件 `<项目>/04-项目总控/ID登记表.json`；严格解析 `shared/id-registry-model.ts#parseRegistryDocument`（新增）。
- **复现**：把 `ID登记表.json` 改成截断 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态 → 执行一次台账或知识库迁移（Agent 工具 `migrate_ledger_and_knowledge` 且 `dryRun=false`）→ `ensureId` 读到空表，分配新 ID 后 `save()` 整表覆盖 → 原有全部 entries 丢失、ID 从 0001 重发；旧实现仍返回「迁移完成」。
- **完整使用路径**：Agent 工具 `engine/agent/harness/host-tools.ts:2224-2264#migrate_ledger_and_knowledge` → `ui/services/agent-port.ts:918-941#migrateLedgerAndKnowledge` → `main.ts:2046-2062#migrateLedger` / `main.ts:2034-2044#migrateKnowledge` → `IdRegistryService.ensureId()` → `load()` 读空 → `save()` 覆盖 `04-项目总控/ID登记表.json`。条目卡文件名与卡片 ID 列、派生看板的 ID 都来自这张表；ID 从 0001 重发后，旧卡片文件名与登记路径对不上，`validate()` 误报「文件不存在」，再次迁移又会重复分配。UI 命令 `core/command-registry.ts:820-821` 只做 dryRun 预览（在分配前 return），不受影响但也就无法发现登记表已损坏。
- **影响**：同步冲突或写盘中断造成登记表损坏后，作者执行一次常规迁移（Agent 指令或维护流程）就会把全部既有 ID 映射静默抹掉；这是不可重建数据（ID 是卡片文件名、ID 列、跨卷引用与派生看板的主键），且旧实现不产生任何失败项或留档。
- **修复**：`shared/id-registry-model.ts` 新增 `parseRegistryDocument(raw)` 严格解析（`entries` 必须为数组、每条 `id` 必须能解析、`counters` 若存在必须为对象，失败给出中文原因）；`normalizeRegistry` 保持对旧数据的宽容。`services/id-registry-service.ts` 新增私有 `read()` 区分「文件不存在（空表）/ 读失败 / JSON 解析失败 / 结构不可信」，`load()` 在不可信时抛 `[IdRegistry] ID 登记表损坏，已中止写入以免覆盖原表：<原因>`，`save()` 不会被调用、原文件保留；`validate()` 对损坏返回问题项。`ensureId` / `renamePath` / `retireId` 都经由 `load()`，写入口统一被保护。
- **回归测试**：新增 `tests/unit/services/id-registry-corrupt.test.ts` 8 条（JSON 损坏、读失败、`entries` 非数组、条目 ID 非法、`counters` 形状坏时 `load`/`ensureId` 拒绝且原文件字节不变；`validate` 返回损坏问题；合法空表正常分配并落盘；严格解析器直测）；该文件 8 条在旧实现下全部失败，修复后通过。

### 60（P1）台账迁移 ID 分配不闭环——混合看板 ID 错位、登记表永远存临时路径，分配失败仍用临时 ID 覆盖看板

- **位置**：`services/ledger-migration-service.ts#migrate`（旧分配循环）、`#LedgerIdAllocator`（旧 `(type, path) => Promise<string>`）；`main.ts:2046-2062#migrateLedger` 的 allocator；关联 `shared/ledger-migration-model.ts:67-93#assignLedgerIds`（只消费 `EVT-TMP-*` / `FSH-TMP-*` 卡片的 ids 顺序）。
- **复现**：①混合看板——时间线看板里部分卡已有正式 ID（重迁移/手工补卡），部分行 ID 为空（渲染为 `EVT-TMP-n`）；执行迁移后 `assignLedgerIds` 按临时卡顺序取 ids，而分配器给每张卡（含已有正式 ID 的卡）都分配了新 ID，导致 id 与卡片错位、已有正式 ID 的卡被套上别人的新 ID。②登记路径——旧实现用临时 ID 拼 `path` 交给 `ensureId`；卡片实际文件名与派生看板用正式 ID，`ID登记表.json` 里存的永远是临时路径，`validate()` 报「文件不存在」，重迁移再分配一遍。③ID 分配失败（登记表损坏/写盘失败）——失败只进 `failures`，后续仍用临时 ID 渲染卡片并覆盖原看板，用户看到「迁移完成」但卡片带临时 ID。
- **完整使用路径**：Agent `migrate_ledger_and_knowledge`（`dryRun=false`）或维护脚本 → `main.ts#migrateLedger` → `LedgerMigrationService.migrate` → `plan()` 解析看板 → 分配循环 → `assignLedgerIds` → 渲染卡片 + 派生看板 → `FileTx` 写入。
- **影响**：ID 是卡片文件名、看板 ID 列与跨卷引用的主键；错位/重复分配会让重迁移产生重复卡片与失效引用，而失败路径会把临时 ID 落盘覆盖原看板。混合看板在实际项目里很常见（早期手工建的卡 + 新空 ID 行）。
- **修复**：`LedgerIdAllocator` 改为 `(type, pathFor: (id: string) => string) => Promise<string>`；分配循环只处理临时 ID 卡片（`EVT-TMP-*` / `FSH-TMP-*`），每次通过 `pathFor(nextId)` 把最终卡片路径交给 `ensureId`；任一次分配失败立即 push failure 并 break，`failures` 非空时直接返回空 `cards`/`backups`（不写卡片、不覆盖看板、原文件与登记表保持原样），timeline 失败后不再分配 foreshadow。`main.ts#migrateLedger` 改为与知识库迁移一致：先用 `EVT-0000` / `FSH-0000` 占号，再用 `renamePath` 改成正式路径。
- **回归测试**：新增 `tests/unit/services/ledger-migration-id-registry.test.ts` 3 条（损坏登记表 → 迁移中止、两张看板与登记表全文不变、无卡片落盘；正常迁移 → 登记表路径等于卡片实际路径、重迁移不重复分配；混合看板 → 已有正式 ID 原样保留、临时卡按顺序分配、派生看板含两个 ID）；旧实现 2 failed / 1 passed，修复后通过。与既有 `ledger-migration-service.test.ts` 5 条、`shared/id-registry-model.test.ts` 一起 4 文件 28 passed。

### 61（P1）AI 用量账本读坏被当空账本——下一次 AI 调用用 1 条新记录覆盖全部历史 token/费用数据

- **位置**：`services/usage-ledger.ts` 的旧 `loadFromDisk()`（:375-392）、`record()`（:400-413）、`flushNow()`（:461-473）；数据文件为插件数据目录 `data/usage-ledger.json`（`MAX_RECORDS = 500`，`record()` / `list()` / `summary()` / `clear()` 全部经由该文件）。
- **复现**：把 `data/usage-ledger.json` 改成截断的 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 触发任意一次 AI 调用（正常生成、续写、测试连接都会自动记账）→ `loadFromDisk()` catch 成空账本并把 `loaded` 置 true，`record()` push 这条新记录后 `flushNow()` 以「空账本 + 1 条」整表覆盖原文件：原有最多 500 条跨会话 token/费用记录全部丢失，且目录里没有任何 `.corrupt` 留档。打开「AI 用量」弹窗只看到这一条新记录，看起来与「本来没记过」完全一样。
- **完整使用路径**：`engine/ai-api-client.ts:604` / `:1111` / `:1160` 在每次 AI 请求结束后 `void getUsageLedger(app).record({ ... })`（后台 fire-and-forget，异常不阻断请求）→ `UsageLedger.record()` 的 `await load()` → `void flush()` → `flushNow()` → `vault.adapter.write('data/usage-ledger.json', JSON.stringify({ version: 1, records }))`；`ui/usage-ledger-modal.ts:63-64` onOpen 只读同一文件展示汇总。损坏后用户下一次生成就触发覆盖，通常要到打开用量弹窗才会发现历史变空。
- **影响**：用量账本是跨会话累计 token/费用与成本复盘的唯一数据源；写入由每次 AI 调用自动触发，所以损坏文件在下一次生成时必然被洗掉，且无留档、无界面提示。属「读失败 → 空集合 → 覆盖写」同族（AR42–AR45），但触发点最自动、用户最无感。
- **修复**：`services/usage-ledger.ts` 新增 `LedgerReadResult` 与 `describeError()`、类字段 `writeBlockedReason` / `writeBlockedWarned`；`loadFromDisk()` 改走新增的私有 `readLedgerFile()`，区分「文件不存在 / 读失败 / 解析失败 / 结构非法」：不存在→空账本可写；解析失败或结构非法→先 `archiveCorruptLedger()` 把原文留档为 `usage-ledger.json.corrupt-<时间戳>.json`（优先 `adapter.rename`，失败回退 `adapter.write` 原文）再按空账本重建，留档失败则不重建并禁止写盘；读失败→保留内存记录但禁止写盘。`flushNow()` 在 `writeBlockedReason` 非空时只 warn 一次并跳过写入，绝不整表覆盖。展示路径仍降级为空以不阻断弹窗与后台记账；未新增 UI 文案与公共 API。
- **回归测试**：新增 `tests/unit/services/usage-ledger-corrupt.test.ts` 7 条（截断 JSON 留档重建后继续记账、`records` 非数组按损坏处理、`records` 混入非对象条目留档、读失败记录只进内存且磁盘原文不变、读失败时清空不覆盖、留档 rename/write 双失败时禁止写盘且原文不变、正常账本追加不产留档）；旧实现 6 failed / 1 passed，修复后含既有 `usage-ledger.test.ts` 共 2 文件 24 passed。

### 62（P1）写作配置 frontmatter 只认 LF——外部编辑器另存后文风/节奏/技法/自定义规则整份回落默认值

- **位置**：`engine/writing-profile.ts#parseProfile`（旧 `:438-449`，正则 `/^---\n([\s\S]*?)\n---/`）、`#load`（`:240-266`）、`#save`（`:274-298` 的 `loadFailed` 留档分支）、`#updateField`（`:380-386`）；数据文件为项目根 `写作配置.md`（`CONFIG_FILE_NAME = '写作配置.md'`）。
- **复现**：在 Obsidian 里打开某项目的 `写作配置.md`，用记事本或其它编辑器「另存为」——Windows 默认写 CRLF；旧记事本还会加 UTF-8 BOM。重启插件或切换项目 → `load()` 读到该文件 → `parseProfile` 的 LF-only 正则匹配不到 frontmatter（CRLF 下 `---\r\n` 不匹配 `---\n`；BOM 下 `^---` 不匹配）→ 返回 null → `load()` 置 `loadFailed` 并返回 `getEmptyProfile()`：风格「简洁文风」、视角第三人称全知、节奏 medium、目标 2500 字、技法比例默认、`customRules: []`、`injectionStrength: 0.5`。此后每一次 `save()` 都会先写一个 `.bak-<ts>` 再把默认画像整份覆盖回去。
- **完整使用路径**：用户在 Obsidian 中编辑 `写作配置.md`（或项目创建时由 `project-create-service` / `domain-project-factory` 写出，随后被外部编辑器保存）→ 任一步生成触发 `engine/step-runner.ts#loadBodyKnowledge / injectEmotionPlanKnowledge / injectSceneExpandKnowledge / loadOutlineKnowledge` 或 `engine/co-writer-engine.ts`（协同写作两处）→ 均 `profileManager.load(ctx.project)` → `KnowledgeInjector.injectForBodyGeneration / injectForEmotionPlan / injectForSceneExpand / injectForOutline` 按 `profile.style / rhythm / techniques / customRules / fingerprint.injectionStrength` 组装注入块 —— 全部拿到默认值，提示词里的「风格要求 / 节奏要求 / 技巧参考 / 写作规则」与用户配置不符，界面无任何提示。
- **影响**：`写作配置.md` 是用户可见、可编辑的 Markdown（`shared/project-catalog.ts` 的 `写作配置.md` 条目也把它当项目根文件），外部编辑器另存在 Windows 上是常态；文笔风格、叙事节奏、对话/描写比例、自定义写作规则这四类核心创作指令会静默失效，生成结果偏离用户设定而作者无法从界面察觉。若用户随后在该项目里调用任何会保存画像的入口（`updateField` / `project-create-service` 继承模板），默认值还会覆盖原配置（虽留 `.bak-`，但主文件已变）。
- **修复**：`parseProfile` 改用 `shared/frontmatter#extractFrontmatterBlock`（`FRONTMATTER_BLOCK_PATTERN`，容忍 BOM / CRLF / 闭合行尾随空格）取 `inner` 再 `parseYaml`，与 AR33 向导检查、AR31 实体改名同一真源，不再维护第二套边界正则。
- **回归测试**：新增 `tests/unit/engine/writing-profile-crlf-bom.test.ts` 6 条（LF 基准 / CRLF / BOM / BOM+CRLF 四种编码都解析出用户画像；CRLF 解析成功不得置 `loadFailed`（保存时不产 `.bak-`）；`updateField` 局部更新后其余字段不丢）；旧实现 5 failed / 1 passed，修复后 6 passed。

### 63（P2）实体名提取只认 LF 且把引号当名字——正文 frontmatter `涉及人物` 被写空，下游角色设定与状态同步丢在场集合

- **位置**：`engine/step-result-saver.ts#extractEntityNames`（旧 `:1043-1074`，正则 `/^---\n([\s\S]*?)\n---/` + `/^(?:名称|姓名):\s*(.+)$/m`）；调用点 `#saveStepResult` 正文落盘（`:328`、`:376-381`）与 `#writeFixToBody`（`:654-661`）；`ui/existing-entity-manager.ts#_extractYamlName`（`:115-120`）与 `_extractH1` / `_guessNameFromContent`（`:122-141`）为同族残留；名称写入侧 `shared/entity-persistence.ts#normalizeEntityContent` 用 `JSON.stringify(name)`。
- **复现**：①把任一人物卡用记事本另存（CRLF 或带 BOM）→ 生成或用「定向修订」写回一章正文 → `extractEntityNames` 读该卡匹配不到 frontmatter → 该角色不在 `entityNames.chars`；全部卡都 CRLF 时 `patch['涉及人物'] = []` → `BodyWriter.mergeFrontmatterRaw` 以 `涉及人物: []` 整键替换正文原有清单（旧值只在 `.pending`/版本备份里，主文件已变）。②经由 `saveEntities` 新建的实体卡 `姓名` 写的是 `"林昭"`（带引号），旧提取器把这串连同引号当名字 → `正文.includes('"林昭"')` 恒 false → 即使 LF 卡也永远进不了 `涉及人物`。
- **完整使用路径**：一键成文 / 批量 / 续写 → `engine/step-runner.ts` 第 7 步正文 → `StepResultSaver.saveStepResult('bodyGeneration', …)` → `extractEntityNames(project)`（逐目录 `listFiles` + 逐卡读 frontmatter）→ `patch` → `BodyWriter.write({ frontmatterPatch })` → `mergeFrontmatterRaw`；下游 `ui/full-writer/template-vars-builder.ts:183-190`（compact 上下文按 `涉及人物` 保留在场角色、裁掉其余角色的完整设定）、`engine/chapter-state-snapshot-service.ts#readInvolvedChars`、`engine/entity-state-manager.ts#updateInvolvedEntities`（合并在场集合）都读这个字段。实体管理侧：生成弹窗 →「已生成的人物（管理/改名）」→ `_scanEntities` 用 `_extractYamlName` 显示名称、`_guessNameFromContent` 填改名默认值。
- **影响**：`涉及人物/地点/势力/物品功法` 是上下文压缩与实体状态同步的在场过滤键。被漏掉的角色会在后续章节的 compact 上下文里「消失」（不再注入完整人设），而正文照常生成、界面照常报成功；实体管理的列表与会话默认名退化成文件名，用户在不知情下把文件名当姓名确认。属「读失败/解析失败 → 空集合 → 整键覆盖」同族（AR42–AR46），但覆盖目标是**正文文件**而非插件数据文件，波及范围更大。
- **修复**：新增 `shared/entity-persistence.ts#readEntityName(content, nameKey)` 作名称读取唯一真源——边界复用 `FRONTMATTER_BLOCK_PATTERN`（BOM/CRLF/闭合行尾随空格），值清洗去 YAML 行内注释与包裹引号（双引号按 JSON 反转义、单引号按 YAML `''` 反转义），人物卡优先「姓名」并兼容 `name`/`名称`，其余实体优先「名称」。`extractEntityNames` 与 `_extractYamlName` 收敛到该真源；`_extractH1` / `_guessNameFromContent` 的 frontmatter 剥离改走 `extractFrontmatterBlock`。
- **回归测试**：新增 `tests/unit/engine/step-result-saver-entity-names.test.ts` 12 条（LF 基准、CRLF、BOM、BOM+CRLF 地点卡、带引号姓名去引号、LF+CRLF+BOM 混排不丢卡，以及标量清洗 4 条：引号内 `#` 不当注释、未加引号剥行尾注释、「」包裹去括号、单引号 `''` 反转义、键名前缀不误匹配（`姓名备注:`）、键名后带空格可识别）；`tests/unit/ui/existing-entity-manager-rename.test.ts` 追加 4 条（CRLF/BOM 取名、去引号、猜名不回退文件名）。旧实现：实体名提取 5 failed / 1 passed、实体管理 1 failed / 9 passed；修复后两文件 22 passed。

### 64（P1）规划画布读坏被当空画布——拖一次节点或记一次事件就静默覆盖整张画布

- **位置**：`services/planning-store.ts#load`（旧 `:38-60`，损坏分支返回 `emptyCanvas()`）；写入口 `ui/planning/canvas-link.ts#addChapterEventNode`（`:74-95`）、`ui/views/planning-canvas-view.ts#persist`（`~:1015-1025`，被拖动/改状态/连线/自动布局/撤销重做调用）、`ui/chapter-outline-tree-modal.ts:859`。
- **复现**：把 `04-项目总控/规划/画布.json` 改成截断 JSON（模拟写盘中断/同步冲突），或在旧版本升级后 `version` 对不上 → 打开协同写作，点「记为事件」→ `load()` 返回空画布 → `save({空画布 + 新节点})` 整份覆盖：原有全部节点、连线、备注永久丢失，目录里没有任何 `.corrupt` 留档，界面提示「已登记到规划画布」。另一条：直接打开规划画布视图拖动任一节点，`persist()` 同样把整张画布洗成 1 个节点。
- **完整使用路径**：协同写作右栏「记为事件」（`ui/co-writing-view.ts:1349-1375#addChapterToPlanningCanvas` → 先 `saveBody` 再 `addChapterEventNode`）或规划画布视图交互 → `PlanningStore.load(project)` → `emptyCanvas()` → `PlanningStore.save(project, {…})` → `FileTxService.run` 整份写 `画布.json`。
- **影响**：规划画布是用户手绘的剧情结构（节点/因果连线/便签），一次操作即全部丢失且无留档、无提示；对比同族 AR42–AR47，这里覆盖的目标是用户原创内容而非可重算的统计，损失更直接。
- **修复**：新增 `CanvasReadResult` 与私有 `readCanvas()` 区分「不存在 / 读失败 / 解析失败或结构非法 / 正常」；新增 `ensureWritable()` 写前守卫与 `archiveCorruptCanvas()`（`画布.json.corrupt-<ts>.json`）。`load()` 保持降级为空画布 + warn（视图需能空态打开）；`save()` 先守卫——解析失败/结构非法先留档原文再重建，文件存在但读不出或留档失败抛错中止，原文件不动。
- **回归测试**：新增 `tests/unit/services/planning-store-corrupt.test.ts` 7 条（正常基准、截断 JSON 留档重建、version 不符留档、nodes 非数组留档、读不出中止且原文不变、留档失败中止、视图 persist 同口径）；旧实现 6 failed / 1 passed，修复后 7 passed。

### 65（P2）设定实体图读坏被当空图——保存一次关系就覆盖全部边，历史快照还只留下空图

- **位置**：`services/memory-graph-service.ts#readGraph`（旧 `:218-235`，损坏/version 不符/edges 非数组一律 `emptyGraph()`）；写入口 `#save`（`:112-125`）与 `#appendEdge`（`:232-234`）；消费方 `main.ts:2316-2333#syncRelationGraph`、`ui/views/memory-graph-view.ts`。
- **复现**：把 `04-项目总控/设定图/关系.json` 改成截断 JSON 或 `edges: "不是数组"` → 在设定实体图视图拖一条新关系，或执行关系图同步（`syncRelationGraph(dryRun=false)`）→ `readGraph()` 返回空图 → `save()` 用它生成历史快照（**快照里 0 条边**）再整份覆盖原文件：全部手工关系边丢失，而历史列表里那条「保存设定图」看起来像正常备份，用户不会意识到原数据已不可恢复。
- **完整使用路径**：设定实体图视图 → 加边/删除边 → `MemoryGraphService.save` → `readGraph`（损坏→空图）→ `createHistorySnapshot(空图)` → `writeHistory` → `fileTx.run` 覆盖 `关系.json`；或 `main.ts#syncRelationGraph` → `loadGraph()`（损坏→空图）→ `saveGraph(next)`（只有派生边+手工边，手工边已因空图归零）。
- **影响**：关系图是角色关系的唯一持久化来源，且「有历史快照」会让人误以为可恢复；实际快照保存的是降级后的空图，属「失败被伪装成成功」的加强版。
- **修复**：新增 `GraphReadResult` / `readGraphFile()` / `ensureWritable()` / `archiveCorruptGraph()`；`ensureWritable()` 放在**写历史快照之前**，解析失败先留档 `关系.json.corrupt-<ts>.json` 再重建，读不出或留档失败抛错中止（`syncRelationGraph` 不吞异常，界面/Agent 会看到失败）。
- **回归测试**：新增 `tests/unit/services/memory-graph-corrupt.test.ts` 7 条（正常基准、截断 JSON 留档、edges 非数组留档、version 不符留档、读不出中止、留档失败中止、appendEdge 同口径）；旧实现 6 failed / 1 passed，修复后 7 passed。

### 66（P1）场景覆盖账本读坏被当空账本——逐场生成一次就洗掉全部历史章节记录

- **位置**：`services/scene-retrieval-service.ts#loadLedger`（旧实现损坏返回 `{}`，且 `parsed.chapters ?? {}` 漏判「chapters 非对象」）、写入口 `#recordCoverage`（`:92-105`，`load → merge → 整份覆盖写`）；调用点 `main.ts:2182#generateChapterBySceneLoop`；数据文件 `04-项目总控/注入账本/场景覆盖.json`。
- **复现**：把 `场景覆盖.json` 改成截断 JSON（模拟写盘中断/同步冲突），或让它处于读不出状态（占用/权限）→ 在工作台跑一次「逐场生成正文」→ `recordCoverage()` 拿到 `loadLedger()` 返回的 `{}`，再用 `{...{}, [本章]: record}` 覆盖写入：此前所有章节的逐场覆盖记录（每场注入了谁、缺口在哪）全部消失，且目录里没有任何 `.corrupt` 留档，界面照常报生成成功。
- **完整使用路径**：工作台逐场生成（`main.ts#generateChapterBySceneLoop`）→ 每场 `retrieval.retrieve(task)` 收集 `stats` → 服务 `generate()` 完成后 `retrieval.recordCoverage(project, chapterName, stats)` → `loadLedger()`（损坏→`{}`）→ `writeText(path, {version:1, chapters: merged})` 整份覆盖。
- **影响**：该账本是 A3「归因这场为什么写歪」的唯一数据源（跨章节累积），逐场生成每章必写一次，所以损坏文件在下一次生成时必然被洗掉；面板/诊断看到的「只有最近一章」与「本来只写过一章」无法区分。属 AR42–AR48 同族的最后一个**有写入口**的存量存储。
- **修复**：新增 `LedgerReadResult` / `readLedgerFile()`（区分 missing / read-failed / invalid / ok，invalid 覆盖 JSON 语法、顶层非对象、`chapters` 非对象三种）/ `loadLedgerForWrite()` / `archiveCorruptLedger()`。`loadLedger()` 展示路径继续降级；`recordCoverage()` 解析失败先留档 `场景覆盖.json.corrupt-<ts>.json` 再重建，读不出或留档失败抛错中止且原文件不动。`main.ts` 调用点把异常降级为 i18n 警告提示（正文已落盘，不把整章报失败）。
- **回归测试**：新增 `tests/unit/services/scene-coverage-corrupt.test.ts` 9 条（正常基准 9 章累积、截断 JSON 留档重建、`chapters` 非对象留档、顶层数组留档、读不出中止且原文逐字节不变、留档失败中止、`readCoverage` 降级不抛错、首次使用不产留档、调用点降级语义）；旧实现 5 failed / 3 passed，修复后 9 passed，含既有 `scene-retrieval.test.ts` 共 2 文件 14 passed。

### 67（P1）设定实体图恢复快照失败无反馈——Promise 拒绝无人处理，界面像没反应

- **位置**：`ui/views/memory-graph-view.ts#restoreSnapshot`（旧实现直接 `await service.restoreHistory()`，无 try/catch）、`#render` 工具栏「重新扫描」（`void this.reload().then(() => new Notice('✅ 已重新扫描设定卡片'))`）。
- **复现**：①把 `04-项目总控/设定图/关系.json` 改成损坏内容（模拟写盘中断/同步冲突）→ 打开设定实体图 →「历史」→ 点某条快照「恢复」→ `restoreHistory` → `save`：AR48 起写入口在「损坏且留档失败/读不出」时抛错，`restoreSnapshot` 未捕获 → 未处理拒绝，界面无任何提示、列表不动，用户以为点击无效。②磁盘满/文件被占用时点「重新扫描」→ `reload` → `ProjectIndexService.ensure` → `save(index)` 抛错 → `.then` 不执行，既无成功也无失败提示。
- **完整使用路径**：设定实体图视图（`MEMORY_GRAPH_VIEW_TYPE`）→ 历史面板 `renderHistoryPanel` 的「恢复」按钮 → `restoreSnapshot(id)` → `MemoryGraphService.restoreHistory` → `save` → `ensureWritable`（AR48 守卫）；以及工具栏「重新扫描」→ `reload()` → `service.load()` → `indexService.ensure()` → `save(index)`。
- **影响**：AR48 把「损坏时禁止覆盖」做成抛错后，调用点必须接住并告知用户；这里漏接，等于把「拒绝覆盖」变成了「静默失败」——用户既不知道数据没恢复，也不知道为什么。属失败语义族（AR21/AR24/AR26/AR28/AR34–AR36/AR39 同根），本轮补在 AR48 新引入的抛错路径上。
- **修复**：新增 `rescan()` 私有方法（工具栏由内联 `.then` 改为 `void this.rescan()`），失败提示 `memoryGraphView.rescanFailed`、成功 `memoryGraphView.rescanDone`；`restoreSnapshot()` 对 `restoreHistory()` 与随后的 `listHistory()` 分别 try/catch，失败提示 `memoryGraphView.restoreFailed`（带错误原因）并 return，保持图上原状态不被误刷新。三条文案进 i18n（zh/en 各 6864 条）。
- **回归测试**：新增 `tests/unit/ui/memory-graph-view-failure.test.ts` 5 条（恢复失败有错误提示且不泄漏拒绝、恢复成功仍提示且不含「失败」、刷新历史失败有提示、重新扫描失败有提示、重新扫描成功有提示）；旧实现 **4 failed / 1 passed**，修复后 5 passed，含既有 `memory-graph-view.test.ts` 共 2 文件 10 passed。

### 68（P1）场景覆盖账本并发写入丢章——「读 → 合并 → 整份覆盖写」没有串行化

- **位置**：`services/scene-retrieval-service.ts#recordCoverage`（旧实现：`loadLedgerForWrite()` → 内存合并 → `writeText(path, …)` 整份覆盖，全程无锁；同文件 `withWriteLock` 引用数为 0）。
- **复现**：批量逐场生成两章 / 两个窗口同时跑逐场生成 / 用户快速触发两次 → 两次 `recordCoverage()` 并发 → 各自读到同一份旧账本 → 各自 `{...existing, [本章]: record}` → 后写者整份覆盖 → 先写那一章静默消失，而两次调用都正常返回并各写一条 \`场景覆盖记录\` 日志。
- **完整使用路径**：`main.ts#generateChapterBySceneLoop` → `retrieval.recordCoverage(project, chapterName, stats)`（每章一次）→ `loadLedgerForWrite` → `{...existing, [本章]}` → `writeText` 覆盖 `04-项目总控/注入账本/场景覆盖.json`。批量逐场生成会连续调用同一入口。
- **影响**：账本是 A3「归因这场为什么写歪」的唯一数据源，且按章累积；并发丢章后，诊断面板看不到那些章的逐场缺口，与 AR49 的「损坏洗库」同属数据丢失，但触发条件是正常并发而不是文件损坏，更隐蔽（无任何告警）。
- **修复**：把「严格读 → 合并 → 写」整体包进 `withWriteLock(this.ledgerPath(project), async () => { … })`。按数据文件路径串行化，与 `FileTxService`/`IdRegistryService`/语料库等 AR42–AR49 已收口存储同口径；不同项目路径互不阻塞。AR49 的留档与中止语义保持不变（仍在锁内执行，因此并发下也不会重复留档或覆盖可抢救数据）。
- **回归测试**：新增 `tests/unit/services/scene-coverage-concurrency.test.ts` 4 条（并发两章两条都保留、并发五章五条都保留、并发写同一章不损坏、串行写入回归）；旧实现 **2 failed / 2 passed**，修复后 4 passed，含 `scene-coverage-corrupt.test.ts` 9 条与既有 `scene-retrieval.test.ts` 5 条共 3 文件 18 passed。

### 69（P1）Agent 创建向导的自由文本解析端口从未实现——自然语言输入永远解析不了

- **位置**：`engine/agent/agent-types.ts:309`（`GuideAgentPort.aiParse?` 声明）、`engine/agent/conversation-engine.ts#tryAiParse`（`:815-819`，首行 `if (!port?.aiParse) return false`）、`ui/services/agent-port.ts#createAgentPort`（`:280` 起，实现对象里无 `aiParse`）。
- **复现**：工作台 → Agent 对话式创建项目 → 向导逐项提问（项目名 / 题材 / 原创还是同人 / 结构…）。点 chips 可推进；直接打字如「我要写都市修仙，300 万字，冷峻文风」时，`tryAiParse` 因端口缺失立即返回 false，落回 `matchSlotValue` 的子串匹配：`urban fantasy` 类说法匹配不上中文 chips 就原地重问同一句。全程无错误提示，用户只会觉得「Agent 听不懂人话」。
- **完整使用路径**：`ui/agent-workbench-view.ts` → `AgentConversationEngine` 提问槽位 → 用户输入自由文本 → `#handleFreeText` → `tryAiParse()` → `port.aiParse?.(...)` → **undefined，直接 return false** → `matchSlotValue` → 失败则 `askNext()` 重问。类型上声明为可选（`?`），所以 `tsc` 不会报缺失，属于「类型允许但运行时永远缺席」的静默功能缺失。
- **影响**：对话式建项目是 Agent 的核心入口；自由文本是用户最自然的输入方式。此缺陷让「自然语言建项目」这一卖点实际不可用，而界面上没有任何降级提示，也无法从日志看出（`tryAiParse` 的首行早退不打日志）。
- **修复**：`createAgentPort` 实现 `aiParse`：把「本次缺失槽位 + 用户原话」交给 `plugin.aiEngine.callAI`（temperature 0.1、maxTokens 400、`isWritingTask: false`），要求只回一个 JSON 对象；新增 `parseSlotJson()` 容忍 ```` ```json ```` 围栏与前后说明（取首 `{` 到末 `}`）；结果三重过滤——只保留 `missing` 声明的槽、只接受非空字符串、无有效槽返回 null。无 AI 凭据不发请求；任何异常 catch 后返回 null（引擎回退 chips，向导不中断）。
- **回归测试**：新增 `tests/unit/ui/agent-port-ai-parse.test.ts` 7 条（端口存在性、纯 JSON、代码围栏、非 JSON/报错/空内容、只保留声明槽、非字符串丢弃、无凭据不发请求）；旧实现 **7 failed / 0 passed**（`git show HEAD` 换回旧文件实跑验证），修复后 7 passed，关联 agent 套件 4 文件 63 passed。

### 70（P1）Agent `move_file` 不检查目标是否存在——静默覆盖用户已有文件

- **位置**：`ui/services/agent-port.ts#moveFile`（`:1353-1387`，旧实现：`sanitizeVaultPath` 双向净化 → 跨项目校验 → `app.fileManager.renameFile(file, target.path)`，无目标存在性检查）；工具声明 `engine/agent/harness/host-tools.ts:789`（`move_file`，`sideEffect: 'write'`）。
- **复现**：在 Agent 工作台让模型「把草稿整理进正文目录」，模型调用 `move_file({ from: '长篇小说/甲/草稿/第3章.md', to: '长篇小说/甲/03-大纲与章节/正文/第3章_正文.md' })`。若目标已有用户写好的正文（很常见：先写了正文再整理草稿），旧实现直接 rename，Obsidian 覆盖目标 → 用户正文被草稿整篇替换，工具仍返回「已移动」。目标路径是已存在目录时同样被放行（把文件"命名"成目录）。
- **完整使用路径**：Agent 工作台 → 模型调用 `move_file` → `host-tools.ts` 的 `move_file.execute` → `port.moveFile(from, to)` → 路径净化 → 跨项目校验 → `fileManager.renameFile` 覆盖。
- **影响**：这是**不可撤销的用户内容丢失**（除非用户自己开版本库）。`writeFile` 有「审批后重查存在性 + 路径锁」的 S3-6 防护，`moveFile` 是同一写权限面里的缺口；因为 `move_file` 声明为 `sideEffect: 'write'`（非 dangerous），审批提示只说「移动 a → b」，用户不会预期目标被覆盖。
- **修复**：在跨项目守卫之后、rename 之前加目标检查——源与目标同路径直接返回（避免部分适配器把文件删掉）；目标已存在（文件或目录）抛错拒绝，文件与目录给出不同原因，文案对齐 `services/project-rename-service.ts` 的「目标已存在则报错」契约。源目录判定前移到目标检查之前，保证「源是目录」时先报真问题。既有 `agent-port-permissions.test.ts` 的 `adapterExists: true` mock 无法表达「源在、目标不存在」，已改为按路径判定的 `adapterExistsFor`（测试基建对齐新契约，未弱化修复）。
- **回归测试**：新增 `tests/unit/ui/agent-port-move-file.test.ts` 5 条（目标已存在拒绝且目标与源内容都不变、rename 未被调用；目标不存在正常移动；同路径不删文件；目标是已存在目录时拒绝；跨项目仍拒绝）；旧实现 **2 failed / 3 passed**（`git show HEAD` 换回旧文件实跑验证），修复后 5 passed，关联 agent-port 套件 3 文件 27 passed（含 `agent-port-permissions.test.ts` 既有 12 条）。夹具必须用真实 `TFile`/`TFolder`：`agent-port` 用 `instanceof` 区分文件与目录，普通对象会被误判成目录（本轮实测踩到并修正）。

### 71（P1）目标模式的指针写失败被吞——新目标成孤儿，后续进度记到旧目标上

- **位置**：`services/goal-service.ts#save`（`:32-41`，旧实现指针写入 `try/catch` 只 `log.warn` 后正常返回）、`#create`（`:70-76`）；消费方 `engine/agent/harness/goal-tools.ts` 的 `create_goal` / `update_goal` / `complete_goal` / `read_goal`。
- **复现**：用户已有目标 A（`latest.md` 指向 A）。Agent `create_goal` 建目标 B：`fileTx` 写 `B.json` 成功；写 `latest.md` 失败（文件被占用/权限/磁盘满）→ 旧实现只 warn，`save()` 返回 B 的路径，工具回「目标已创建：B」。但 `readLatest()` 读 `latest.md` 仍指向 A：`read_goal` 展示旧目标；`update_goal` 把进度 append 到 A（用户以为在推进 B）；`B.json` 成为读不到的孤儿。
- **完整使用路径**：Agent 工作台 → `create_goal` 工具 → `GoalService.create` → `save` → `fileTx.run(latest.md)` 失败被吞 → 工具 `{ ok: true, content: '目标已创建：…' }`；此后 `update_goal` → `readLatest` → 仍是 A → `appendProgress(A)` → `save(A)`。
- **影响**：目标模式是跨回合长任务的唯一进度载体；「指针没切过去」被报成成功，等于把用户的长期任务静默接到上一个任务上，B 的全部进展记错对象，且没有任何错误线索（日志只有一条 warn）。
- **修复**：`save()` 不再吞指针写失败，直接抛错（`create()` 随之失败上抛），由工具层报失败；顺带移除因此不再使用的 `createLogger` 实例。
- **回归测试**：新增 `tests/unit/services/goal-service-pointer.test.ts` 6 条（指针失败必须抛错、失败后 `readLatest` 仍是旧目标（说明不能静默成功）、指针成功时返回新目标、本体失败不写指针、`create()` 同样抛错、目标 JSON 损坏返回 null 的既有降级回归）；旧实现 **2 failed / 4 passed**，修复后 6 passed。

### 72（P2）章节摘要解析只认 LF——CRLF/BOM 摘要整章从长程记忆与一致性审计消失

- **位置**：`engine/memory/chapter-digest.ts#parseChapterDigest`（`:158-159`，正则 `/^---\n([\s\S]*?)\n---/`）；消费方 `#`（`:303` 批量读取）与 `engine/consistency/consistency-audit-wiring.ts:144`；数据文件 `<项目>/04-项目总控/剧情记忆/<章>_摘要.md`。
- **复现**：用记事本/外部编辑器打开任一章摘要另存（Windows 默认 CRLF；旧记事本还会加 BOM）→ 该章摘要解析返回 null：长程记忆注入里整章消失（只剩标题行或干脆没有），一致性审计拿不到该章在场人物/未回收线索/未兑现承诺，审计结论偏松。全程无提示，用户只会觉得「模型忘了前面写过什么」。
- **完整使用路径**：结算后写摘要（LF）→ 用户外部编辑器另存 → 后续章节组装长程记忆 `parseChapterDigest` 返回 null → 该章被跳过；一致性审计同一入口同一结果。
- **影响**：剧情记忆是跨章连续性的基础输入；单章摘要在 CRLF 后静默丢失会直接削弱后文对前文的承接，且因为「没有报错」而极难定位。属 AR47 同族（用户可编辑 Markdown 的 LF-only 边界），本轮补上最后一处运行时读取点。
- **修复**：边界改用 `shared/frontmatter#FRONTMATTER_BLOCK_PATTERN`（容忍 BOM / CRLF / 闭合行尾随空格），与 AR47 `写作配置.md`、AR33 向导检查同一真源。
- **回归测试**：新增 `tests/unit/engine/chapter-digest-crlf.test.ts` 6 条（LF 基准、CRLF、BOM、BOM+CRLF、正文含三横线不截断 frontmatter、无 frontmatter 仍返回 null）；旧实现 **4 failed / 2 passed**，修复后 6 passed，含既有摘要套件 2 文件 12 passed。

### 73（P1）跨卷状态快照用未消毒的卷名拼文件名——路径逃逸 / Windows 非法字符 / 超长名写盘失败

- **位置**：`engine/cross-volume-snapshot-service.ts#generateCrossVolumeSnapshot`（`:141`，旧 `const snapshotPath = \`${pjControlDir(project)}/${volumeName}_状态快照.md\``）；入口 `engine/agent/harness/host-tools.ts:2334` 的 `generate_cross_volume_snapshot` 工具；同形态另两处 `engine/cross-volume-integration.ts:122`（写）与 `:142`（读）。
- **复现**：Agent 工作台调 `generate_cross_volume_snapshot({ volume: '第1卷/上' })`（或用户把分卷大纲的卷名写成 `**卷名**：《第1卷: 试炼》`）→ `parseVolumeNumberFromText` 解析出 1、校验通过 → 用原始卷名拼路径：
  - 含 `/`：写到 `04-项目总控/第1卷/上_状态快照.md` 这个不存在的子目录（写盘失败或落错位置）；
  - 含 `:`/`?`/`*`：Windows 直接写失败；
  - 超长中文：623 字节的文件名超过 255 字节段限制。
  三种情况都让快照生成失败或落到错误位置，而下游 `getSnapshotContext` 按同一原始卷名读，永远读不到。
- **完整使用路径**：Agent 工具 / 工作台跨卷按钮 → `generateCrossVolumeSnapshot(app, project, volumeName)` → 卷号校验通过 → 拼快照路径 → 写 `_状态快照.md`；`CrossVolumeIntegrator.generateSnapshot` / `getSnapshotContext` 是同一文件的另一对读写入口。
- **影响**：跨卷快照是上卷→下卷的上下文承接载体（人物状态/未揭示伏笔/时间线）；写不出来或写到错位置会让下卷失去承接，用户只看到「生成失败」或「快照为空」。属边界条件（特殊字符/超长）类真实缺陷，与 AR53 的 `move_file` 同属「未消毒名字直接进路径」。
- **修复**：`generateCrossVolumeSnapshot` 改用 `sanitizeName(volumeName)`；`cross-volume-integration` 抽出 `snapshotFileName(volumeName)` 供写（`generateSnapshot`）与读（`getSnapshotContext`）共用，避免读写规则漂移。
- **回归测试**：新增 `tests/unit/engine/cross-volume-snapshot-filename.test.ts` 6 条（普通卷名基准、含 `/` 不产生子目录、含 Windows 非法字符不落非法名、超长名截断后 ≤255 字节、无数字卷名仍返回 `invalid-volume` 的既有校验回归、`CrossVolumeIntegrator` 写后立刻读回成功）；旧实现 **3 failed / 2 passed**，修复后 6 passed，含既有 `cross-volume-integrator.test.ts` 共 2 文件 11 passed。

### 74（P2）同人设定文件名消毒不完整——控制字符 / Windows 保留设备名 / 超长名写盘失败

- **位置**：`ui/full-writer/fanfic-settings-utils.ts#sanitizeFilePart`（旧 `:303`，只去 `\ / : * ? " < > |`）、`#fanficSettingsFileName`（`:79`）；消费方 `ui/add-fanfic-setting-modal.ts:639`（生成草稿与知识库拆解两条入口都落同一个路径）、`#getFanficSettingsPath`、`#extractFanficWorkName`。
- **复现**：同人设定弹窗 → 作品名从网页/文件粘贴（可能带不可见控制字符）或填 `CON`、或填 90 个汉字（270 字节）→ 点「知识库拆解素材→生成草稿」→ `fanficSettingsFileName(workName)` 得到含控制字符 / 保留设备名 / 超 255 字节的文件名 → `saveFanficSettingFile` 写盘失败，界面只报「保存失败」。
- **完整使用路径**：`ui/add-fanfic-setting-modal.ts` 的 `generateFanficSetting` / `generateFromKnowledgeAndVerify` → `${targetDir}/${fanficSettingsFileName(workName)}` → `saveFanficSettingFile`；另一条 `getFanficSettingsPath(project, content)` → `extractFanficWorkName` → `fanficSettingsFileName`。
- **影响**：同人创作的第一步就是填作品名并生成设定；名字里恰好带控制字符（复制粘贴常见）或超长（长书名）会让整个生成流程在最后一步失败且无法自查。属边界条件维度，与 AR53/AR55 同属「名字直接进路径」族的最后一处（其余路径拼接点已复核为数字生成或已消毒）。
- **修复**：改用 `shared/paths#sanitizeName`。空名/纯非法字符保留「同人设定」标签（用原始输入判定是否有可用字符，不依赖 `sanitizeName` 的占位文案），标签从既有 `FANFIC_TEMPLATE_NAME` 派生以避免新增 UI 中文字面量。`sanitizeFilePart` 仍保留给 `extractFanficWorkName`（那里只要可读显示名，不该被截断/加哈希）。
- **回归测试**：新增 `tests/unit/ui/fanfic-settings-filename.test.ts` 7 条（普通名、Windows 非法字符、控制字符、`CON`/`NUL`/`AUX`/`COM1`/`LPT1`/`con` 六个保留名、600 字节超长名 ≤255 字节、超长名稳定、空名回退）；旧实现 **3 failed / 4 passed**，修复后 7 passed，含既有 `fanfic-settings-utils.test.ts` 共 22 passed。

### 75（P1）关闭协同写作视图未冲刷场景大纲待保存编辑——1 秒内关窗口直接丢

- **位置**：`ui/full-writer/scene-outline-controller.ts#markDirty`（`:987-1001`，1 秒防抖 `saveTimer`）、`#loadScenes`（`:893-903`，切章时有冲刷）；`ui/co-writing-view.ts#performClose`（`:530-585`，清理了多项但漏了场景大纲）。
- **复现**：协同写作 → 场景大纲面板 → 修改任一场景卡字段（触发 `markDirty`，磁盘仍是旧内容）→ 1 秒内关闭视图 → `performClose` 走完一堆清理但没有冲刷控制器 → `saveTimer` 被丢弃，编辑从未落盘，界面无任何提示。
- **完整使用路径**：鼠标点场景卡字段 → `oninput` → `markDirty()` 设 `isDirty` + 捕获 `pendingSaveTarget` + 启动 `setTimeout(1s)` → 用户点关闭/Esc → `onClose` → `performClose`（清 dashboard 定时器、预览定时器、metrics/suggest AbortController、emitter、子组件，`await saveBody(false)`）→ **没有 sceneOutlineController 的冲刷** → 定时器随对象丢弃。
- **影响**：场景细纲是「一键成文」的输入之一；静默丢失会让后续生成的正文与该次编辑不一致，而用户以为已保存（面板没有任何未保存指示）。同文件 `loadScenes` 已实现切章冲刷，证明这是遗漏而非设计。
- **修复**：新增 `flushPendingSave(): Promise<boolean>`（清定时器 → `isDirty` 则 `saveScenes()`）；`loadScenes` 复用；`performClose` 在正文保存之后调用，异常静默记录（视图正在关闭，不阻断其余清理）。
- **回归测试**：新增 `tests/unit/ui/scene-outline-flush-on-close.test.ts` 5 条（方法存在、无脏数据不写盘、有定时器 + 脏数据立即写盘、flush 后定时器清空、写盘失败返回 false 但仍清定时器）；旧实现 **5 failed**，修复后 5 passed。

### 76（P1）三个质量引擎的 frontmatter 剥离不认 BOM——字数虚高，短稿被当成完稿评分

- **位置**：`engine/plot-completion-engine.ts#evaluate`（`:163`，`/^---\n[\s\S]*?\n---\n?/`）；`engine/quality/quality-score-engine.ts#cleanText`（`:1769`，`\r?\n` 但不认 BOM）；`engine/quality/deviation-detector.ts#cleanText`（`:1627`，同上）。
- **复现**：把一章正文另存为 UTF-8 带 BOM（记事本默认行为之一），正文只有 18 字、frontmatter 约 40 字：`wordCount` 返回 129（BOM）或 136（BOM+CRLF），越过 `PLOT_COMPLETION_MIN_EVALUABLE_CHARS = 50` 的「不可评估」门槛，进入正常评分。纯 CRLF 文件在 `plot-completion-engine` 上同样触发（该处闭合行只认 LF）。面板 B 的完成度/字数随之失真，质量评分与偏离检测把 frontmatter 里的 `title:`/`status:` 也当成正文特征参与统计。
- **完整使用路径**：协同写作 → 面板 B（`ui/monitor-panel-b.ts#updateCompletion` 收 `currentChapterText`）→ 防抖 → `runCompletionEval` / `runQualityEval` / `runDivergenceEval` → 三个引擎各自的 `cleanText`；面板 B 也用于「按磁盘正文重算」，此时文本直接来自带编码标记的文件内容。
- **影响**：这是「短稿硬门禁」的对偶面——正文完成门禁靠字数拦短稿，而这些统计引擎的字数被 frontmatter 抬高后，**面板会告诉用户「这一章完成度不错」**，与真实的 18 字正文严重不符；偏离检测同理（frontmatter 字段被当正文特征）。属 AR47/AR54/AR56 同族（用户可编辑 Markdown 的 LF-only/BOM 边界）在质量统计侧的最后一处。
- **修复**：三处统一改用 `shared/frontmatter#extractFrontmatterBlock`，与项目里其它 frontmatter 边界判定同一真源。
- **回归测试**：新增 `tests/unit/engine/plot-completion-bom-frontmatter.test.ts` 10 条（LF/CRLF/BOM/BOM+CRLF 的 wordCount、「短稿不得越过门槛」两种编码、无 frontmatter 回归、`QualityScoreEngine` 三条）；旧实现 **5 failed / 2 passed**，修复后 10 passed，含既有质量引擎套件共 3 文件 168 passed。

### 77（P2）旧格式章节文件迁移的 frontmatter 只认 LF——CRLF/BOM 文件丢标题与类型标签

- **位置**：`engine/chapter-utils.ts#migrateLegacyFile`（旧 `:141` 读 `tags` 推断类型、旧 `:177` 读 `标题` 生成文件名）；调用方 `#normalizeChapterFiles`（`:232`）← `#getChapterFileAsync`（`:250`）与 `ui/states/chapter-state-manager.ts#restoreChapterState`（`:136`）。
- **复现**：早期用记事本建的旧章节文件（文件名不含类型词，如 `旧稿.md`，正文带 `---\ntags:\n  - 正文\n标题: 试炼\n---`），另存后是 CRLF（或带 BOM）。打开该项目 / 该章时 `normalizeChapterFiles` 触发迁移：两处 LF-only 正则都匹配不到 → `tags` 读不到，类型退化到内容关键词兜底（正文里出现「字数」就被判成正文、出现「核心冲突」就被判成大纲摘要）；`标题` 读不到 → 新文件名退化为 `第1章_正文.md`，`_试炼_` 段丢失。
- **完整使用路径**：打开旧项目 → `ChapterStateManager.restoreChapterState(chapDir)` → `normalizeChapterFiles` → `detectLegacyFiles` 捞出文件名不含类型词的文件 → `migrateLegacyFile` → 读 frontmatter 推断类型与标题 → `getChapterFileName(chapterName, 标题_类型)` → `fs.rename`。
- **影响**：迁移是**一次性且不可逆**的（原名被 rename 覆盖），标题丢失后用户只能从正文里回想原章节名；类型误判会把大纲摘要当成正文，导致「正文步骤已完成/未完成」判断错位。属 AR47/AR54/AR56/AR58 同族（用户可编辑 Markdown 的 LF-only/BOM 边界）在迁移路径上的最后一处。
- **修复**：两处改用 `shared/frontmatter#extractFrontmatterBlock`，并把 `inner` 归一化为 LF 后做逐行匹配（边界模式保留文件原行尾）。
- **回归测试**：新增 `tests/unit/engine/chapter-utils-migrate-crlf.test.ts` 6 条（LF 基准、CRLF/BOM/BOM+CRLF 新文件名带标题、CRLF 的 tags 优先于关键词兜底、无 frontmatter 回归）；旧实现 **4 failed / 2 passed**，修复后 6 passed，含既有 `chapter-utils.test.ts` 共 28 passed。

### 78（P2）工作台模型选择弹层对键盘/读屏不可用——键盘用户无法切换模型

- **位置**：`ui/model-picker-popover.ts#renderRootPane`（供应商头 `:243`、模型行 `:255`）、`#renderProviderPane`（返回 `:296`、供应商行 `:308`、管理模型 `:313`）；根容器 `:77`、定位回调 `:108-127`。
- **复现**：`Ctrl+P` 打开「Agent 创作工作台」→ Tab 到输入条 `🔌 模型` 按钮（真实 button）→ Enter 打开弹层 → 再按 Tab 无法停在任何模型/供应商选项（它们是 div），Enter/Space 无反应；读屏器读不到弹层名称与选项角色。
- **完整使用路径**：`ui/agent-workbench-view.ts#renderCenter` 创建 `modelBadgeEl` 按钮（`:686`）→ click → `openModelPickerPopover`（`:692`）→ `renderRootPane` / `renderProviderPane` 用 `createDiv` + click 构建选项。
- **影响**：纯键盘用户（无鼠标 / 键盘优先）在工作台无法切换 API 供应商与模型、无法调思考强度；读屏器用户得不到可操作语义。对照 `ui/co-writing/model-picker-modal.ts` 的同类选择器早已用 `role="button"` + `tabindex="0"` + Enter/Space，弹层是遗漏。
- **修复**：模块内新增 `makeActivatable(el, onActivate)`（role=button + tabindex=0 + click + Enter/Space）接到五处可点击项；根容器补 `role="dialog"` + `aria-label`（`agentWorkbench.model.pickerAria`）；定位 rAF 恢复可见后聚焦首项；关闭（Escape/选中）回焦触发器，点外部关闭不回焦；样式补 `:focus-visible` 描边。
- **回归测试**：新增 `tests/unit/ui/model-picker-popover.test.ts` 4 条（dialog 语义 + 选项可聚焦 + 焦点进入首项、模型行 Enter 等价点击、供应商头 Enter 切面板、Escape 关闭回焦）；旧实现 **4 failed / 0 passed**（`git show HEAD` 换回旧文件实跑），修复后 4 passed。

### 79（P2）工作台项目导航对键盘/读屏不可用——无法切换项目/折叠分组

- **位置**：`ui/agent-workbench-view.ts#refreshProjectList`（分组折叠头 `:575-600`、项目卡 `:603-620`、fallback 卡 `:627-634`）、`#renderCenter`（输入条 chip `:693-696`）、`#openProjectChipMenu`（`:990-1034`）。同文件阶段行 `:483-497` 是已有的正确范式（div 上补 role/tabindex/Enter）。
- **复现**：`Ctrl+P` → 「🤖 对话引导（新建/继续项目）」→ Enter 打开 Agent 创作工作台（或点左侧 ribbon `小说工坊 · Agent 创作工作台`）→ 从左栏开始 Tab：头部「新会话」「折叠」是真实 button，能停住；继续 Tab 直接越过分组头与项目卡（它们是 `createDiv` + `click`，无 role/tabindex），Enter/Space 无反应；读屏器只当普通文本读。输入条项目 chip 同样 Tab 不到；即使补上键盘，`openProjectChipMenu` 走 `Menu.showAtMouseEvent(event)`，键盘事件 `clientX/Y=0`，菜单开到窗口左上角 `(0,0)`，远离 chip 且可能被边缘裁切。
- **完整使用路径**：`AgentWorkbenchView.onOpen` → 左栏渲染 `refreshProjectList`（`:546`）构建分组头/卡片；`renderCenter`（`:687`）构建 chip → `openProjectChipMenu`（`:990`）→ `Menu.showAtMouseEvent`（旧 `:1010`）。
- **影响**：纯键盘/读屏用户在工作台无法通过左栏或 chip 切换项目、无法折叠分组；项目导航整块不可用，只能绕道输入框手打「我要操作项目…」。这是 AR60 修完模型弹层后，同一可访问性维度里剩下的最大缺口。
- **修复**：`makeActivatable` 从 `ui/model-picker-popover.ts` 抽到 `ui/components/activatable.ts` 共用（不复制第二套），签名扩为 `onActivate(ev)`；分组头 role=button/tabindex=0/Enter+Space/`aria-expanded`（切换时同步）、chevron `aria-hidden`；项目卡与 fallback 卡 role=button/tabindex=0/Enter+Space、活动项 `aria-current=true`、`aria-label`（`project.cardAria`）；chip role=button/tabindex=0/Enter+Space/`aria-haspopup=menu`/`aria-label`（`project.chipAria`，随当前项目刷新）；菜单定位：真实指针点击（`detail>0`）仍 `showAtMouseEvent`，键盘与读屏合成 click（`detail=0`）改 `showAtPosition` 锚定 chip 下方并传宿主 document（popout 安全）；样式补 `:focus-visible` 描边。
- **回归测试**：新增 `tests/unit/ui/agent-workbench-nav.test.ts` 5 条（分组头/卡片可聚焦 + Enter/Space 等价点击、分组头折叠与 aria-expanded 同步、chip Enter 菜单锚定 chip 非 (0,0)、读屏合成 click 同样锚定、鼠标点击仍跟随指针）；旧实现 **4 failed / 1 passed**（鼠标守卫在旧实现本就通过；`git show HEAD` 换回旧视图实跑），修复后 5 passed，含 AR60 弹层 4 条共 9 passed。

### 80（P2）真实按钮触发的原生菜单在键盘激活时开到 (0,0)

- **位置**：`ui/manage-providers-modal.ts` 供应商「⋯」更多操作（旧 `:249`）、`ui/settings/api-section.ts` 供应商「⋯」（旧 `:510`）、`ui/model-quick-switcher.ts` 快速切换按钮（旧 `:261/:274`，两级菜单）、`ui/full-writer/title-bar-controller.ts`「⚙️ 设置」按钮（旧 `:163` → `ui/full-writer/settings-menu.ts:83`）、`ui/full-writer/project-selector-controller.ts` 项目卡「⋯」（旧 `:583`）。工作台项目 chip 已在 AR61 单独判定过同类逻辑，本轮抽成共享助手。
- **复现**：键盘 Tab 到上述任一真实 `<button>` → Enter/Space：浏览器合成 `click` 的 `detail=0`、`clientX/Y=0`，旧实现直接 `Menu.showAtMouseEvent(evt)` → 菜单在窗口左上角 `(0,0)` 打开，远离触发按钮且可能被边缘裁切；鼠标点击则正常跟随指针。
- **完整使用路径**：按钮 click 回调 → 构建 `Menu` → `showAtMouseEvent(evt)`。全部触发元素都是真实 `<button>`，所以不是「按钮不可达」，而是「可达但菜单跑位」。
- **影响**：纯键盘/读屏用户在每个经菜单展开的操作入口（切换/删除供应商、切换模型、打开设置分区、项目卡更多操作）都会看到菜单出现在左上角；鼠标用户无影响。与 AR60/AR61 同族：原生 Menu 定位假设事件带指针坐标。
- **修复**：新增 `ui/components/menu-anchor.ts#showMenuAtEvent(menu, ev, anchor)`：仅真实指针点击（`ev.type==='click' && ev.detail>0`）走 `showAtMouseEvent`；键盘/读屏合成 click（`detail=0`）与无事件时用 `showAtPosition(anchorRect.left, bottom)` 并传宿主 document（popout 安全）。上述 6 个入口统一接入，工作台 chip 的 inline 判断改为调用共享助手（AR61 行为不变）。
- **回归测试**：新增 `tests/unit/ui/menu-anchor.test.ts` 10 条（助手 3 条：指针跟随 / 键盘锚定 / 无事件 + popout document；接线 7 条）；扩展 `api-section-dom.test.ts`（键盘激活「⋯」锚定按钮）与 `model-quick-switcher.test.ts`（键盘激活切换按钮锚定）各 1 条。旧实现换回实跑 **9 failed**（2 条行为 + 7 条接线；助手 3 条新单测通过），修复后目标 5 文件 44 passed。

### 81（P2）工作台项目卡键盘激活后重建列表丢失焦点

- **位置**：`ui/agent-workbench-view.ts#refreshProjectList`（`:561-569` 重建前记录焦点、`:620`/`:638` 卡片 `data-project`、`:651-656` 重建后回焦）。
- **复现**：AR61 后项目卡可 Tab/Enter。Enter 选中项目 → `setActiveProject` 完成后 `refreshProjectList` 清空重建卡片 → 被聚焦的旧卡片已从 DOM 移除，焦点落到 `document.body`；再按 Tab 从页面顶部重新开始，读屏器失去列表上下文。连续切换两个项目时最明显。
- **完整使用路径**：`Ctrl+P` →「🤖 对话引导」→ 工作台左栏 Tab 到项目卡 → Enter → `setActiveProject`（`:651`）→ `boot` → `refreshProjectList`（`:546`）→ `empty()` + 重建。
- **影响**：纯键盘/读屏用户每次切换项目后丢失导航位置，需要在整页重新 Tab 才能回到项目列表；虽不阻断功能，但属 WCAG 2.4.3 焦点顺序问题。
- **修复**：项目卡补 `data-project`；`refreshProjectList` 重建前读取 `ownerDocument.activeElement`，判断它是否落在某张项目卡上并取出项目路径；重建后按 `data-project` 找到新卡片 `focus()`。焦点不在列表内时不动，避免抢走用户正在编辑的输入框焦点。
- **回归测试**：`tests/unit/ui/agent-workbench-nav.test.ts` +2（重渲染回焦同一项目卡、列表外焦点不被抢）；旧实现重渲染后 0 次回焦（**1 failed**），修复后通过。

### 82（P3）章节选择行 Shift+F10 右键菜单开到 (0,0)

- **位置**：`ui/full-writer/project-selector-controller.ts#showAllChapters` 章节行 `item`（`:1051` 创建真实 `<button>`、`:1075` 绑定 `oncontextmenu`、旧 `:1122` 直接 `showAtMouseEvent(ev)`）；共享定位助手 `ui/components/menu-anchor.ts:34-43`。
- **复现**：项目与章节选择页 → 打开章节列表弹窗 → Tab 到某章节按钮 → 按 Shift+F10（或 Windows 菜单键）：Chromium 在聚焦元素上派发 `contextmenu`，`clientX/Y=0`，旧实现把「场景确认/大纲树/批量创建/后续续写」菜单开到窗口左上角；鼠标右键则正常跟随指针。
- **影响**：键盘用户虽能打开章节更多操作，但菜单出现在左上角、远离当前行，可能被窗口边缘裁切；与 AR62 缺陷 80 同族，只是事件是 `contextmenu` 而非 `click`。
- **修复**：`showMenuAtEvent` 增加 `contextmenu` 分支——鼠标右键（带 `clientX/Y`）仍 `showAtMouseEvent`，键盘右键（坐标 0）锚定触发元素下方；章节行菜单接入助手。
- **回归测试**：`tests/unit/ui/menu-anchor.test.ts` +3（鼠标右键跟随指针、Shift+F10 锚定元素、章节行接线）；旧实现 **2 failed**（鼠标右键跟随 + 接线；键盘锚定在旧实现因「非 click 一律锚定」偶然通过），修复后通过。

### 83（P2）封面选择取消后 60 秒内再点「换封面」无响应

- **位置**：`ui/full-writer/cover-picker-controller.ts#openCoverPicker`（防重入 `_coverPickerActive`、`input.onchange`、60 秒 cleanupTimer）。
- **复现**：全写工作台 → 选中项目 → 点封面区 → 系统文件对话框 → 点取消 → 60 秒内再点封面：不再弹选择器、无任何提示；超过 60 秒兜底定时器后才恢复。
- **完整使用路径**：`ProjectSelectorController` 渲染 `coverArea`（`onclick` → `getCoverPicker().openCoverPicker`）→ 隐藏 `<input type=file>` → `input.click()` → 用户在系统对话框取消。
- **影响**：用户会认为「换封面点不动/坏了」，60 秒内无法重试且无错误提示；鼠标用户即可触发（该封面区本身仍是 div+click，键盘不可达，另有候选）。
- **修复**：`input` 增加 `cancel` 监听（Chromium 取消文件对话框时派发、不触发 change）：清兜底定时器、移除 input、立即解除 `_coverPickerActive`；60 秒兜底保留，兼容无 cancel 事件的旧环境。
- **回归测试**：新增 `tests/unit/ui/cover-picker-cancel.test.ts` 1 条（cancel 后 active=false、input 清零、再次点击创建新 input 且防重入仍生效）；旧实现 **1 failed**（active 仍 true、第二次点击被忽略），修复后通过；`tests/unit/ui/support/fake-dom.ts` 补原生 `click()` 语义。
- **运行时验证**：真实 Obsidian 1.15.1 / 插件 4.98.0 的全写工作台点击封面 → 派发 cancel → `_coverPickerActive=false`、input 0；再点创建新 input；`dev:errors` / `dev:console level=error` 无错误。过程中发现 `obsidian plugin:reload` 不替换已打开视图的旧闭包，改 `disablePlugin` + `enablePluginAndSave` 强重载后复验（已补入 AGENTS 规矩）。限制：系统文件对话框的用户取消未自动化，本次用 Chromium 标准 `cancel` 事件路径验证。

### 84（P2）新建项目「作品信息.md」不填表单内容且继承模板旧开始日期

- **位置**：`ui/services/project-create-service.ts#createLongNovelProject`（表单值只写 `.project`，作品信息靠模板复制）。
- **复现**：新建长篇小说，填书名/题材/项目描述后创建。打开 `项目/作品信息.md`：简介/主角/类型/目标字数全空；开始日期是全局模板 `元文件/作品信息.md` 里的旧值（真实事故：2026-12-06 创建显示 2026-06-27）。
- **影响**：用户可见的身份文件与表单不一致；日期错误会让写作统计/进度判断的起点失真；用户需手工再填一遍。
- **修复**：新增 `fillProjectInfo()`——只填仍为空的字段（不覆盖用户/模板已有内容），开始日期改为本地今天；字段标签与路径下沉到 `shared/paths.ts`（`PROJECT_INFO_FIELDS` / `pjProjectInfoFile` / `PROJECT_INFO_FILE`），避免在 UI 层堆解析键。
- **回归测试**：`tests/unit/ui/project-info-fill.test.ts` 3 条（填空、不覆盖、无文件时创建）。
- **运行时验证**：真实新建 6 个项目，最终项目 `作品信息.md` = 简介/类型/目标字数已填 + 开始日期 2026-12-06。

### 85（P2）空模板世界观被判「已找到」，失败后误报「请检查 API 配置」

- **位置**：`ui/plan-book-modal.ts#loadContextPreview`（旧实现 `abstractFile instanceof TFile` 即算已找到）；`engine/ai-outline-generator.ts` 的兜底错误文案。
- **复现**：全新项目 → AI 全书规划：上下文面板显示「世界观总览 — ✅ 已找到」，实际文件是空模板；点「生成全书规划」，AI 拿到空世界观，重试耗尽后提示「各卷均未生成有效内容，请检查 API 配置后重试」。
- **影响**：用户被引导去反复检查密钥/网络，真正原因（世界观没填 + 输出不满足大纲契约）被掩盖。
- **修复**：新增 `hasFilledFields(content, template)`，与内置模板逐字段比对；空模板显示「⚠️ 存在但未填写」。大纲兜底错误改为如实说明「模型已响应，但输出缺少章节分配表/必填字段，请补世界观或换模型，这不是密钥或网络问题」。
- **回归测试**：`tests/unit/ui/plan-book-context-status.test.ts` 4 条。
- **运行时验证**：真实规划弹窗对空模板显示「⚠️ 存在但未填写」。

### 86（P1）maxOutput 高于服务端上限导致正文写作全链路 HTTP 400

- **位置**：`engine/ai-api-client.ts`（`resolveMaxOutput` 采用用户配置值；错误分支把 400 直接返回）。
- **复现**：自定义供应商配 `maxOutput=131072`，服务端只接受 `[1, 65536]`。点「逐步完成」→ 执行日志反复 `请求失败（HTTP 400）：field MaxTokens invalid, should be in [1, 65536]`，上下文加载之后的步骤全部失败。
- **影响**：整本书写不下去，而提示只有「检查 API 地址、密钥、模型名与输出上限」，普通用户很难定位到「输出上限超了服务端硬限制」。
- **修复**：`!response.ok` 分支新增 `extractServerMaxTokensLimit(errorText)`：识别 `[1, 65536]` / `at most N` 等服务端上限表述，降档并以新上限重试一次（只重试一次，避免死循环；其余 400 维持快速失败）。同时修正 `maxApiRetries=0` 时一次请求都不发的问题（语义是「失败后重试次数」，至少发 1 次）。
- **回归测试**：`tests/unit/engine/ai-max-tokens-server-limit.test.ts` 2 条（超上限第二次 65536 成功；非参数越界不重试）。
- **运行时验证**：修复前后同一条链路对比——修复前 0/8 卡在上下文加载并 400；修复后真实推进到 5/8（上下文加载 → 情节蒸馏 → 大纲摘要 2093 字 → Scene 展开 → 正文生成），无 400、无开发者错误。

### 87（P1）人物批量生成一次请求 5 张卡必被截断，失败后结果页无原因

- **位置**：`ui/generate-character-modal.ts`（一次性调用 `generateCharacters`，无分批）、`parseCharacters` 完整性校验。
- **复现**：向导 → 实体生成 → 人物「生成」，数量默认 5 → 约 10 分钟后结果页显示「📋 生成结果管理 0 待保存 / 💾 保存 0 个人物」。
- **影响**：AI 已消耗大量时间与额度，用户拿不到任何人物，也看不到原因（只有一条已消失的 notice）。每张卡要求 18 个 YAML 字段 + 3 个嵌套组 + 7 个正文分节，5 张卡单次输出必然超上限。
- **修复**：按 `BATCH_SIZE=2` 分批生成并逐批合并，单批失败只提示该批，进度显示「第 N/M 批」；全部被丢弃时结果页给出原因清单、可展开的 AI 原始输出与「降低数量重试」建议。
- **回归测试**：`tests/unit/ui/character-batch-generation.test.ts` 4 条。
- **运行时验证**：真实界面显示「正在生成第 1/3 批（本批 2 个）」，分批生效。

### 88（P2）SenseNova 6.7/6.8 未登记超时，走默认 120 秒必然超时

- **位置**：`shared/thresholds.ts#MODEL_TIMEOUT_MAP`。
- **复现**：用 `sensenova-6.8-flash-lite` 生成 2 张完整人物卡，实测 400 秒以上；120 秒即超时，提示「请求超时（结果未知，已停止自动重试以避免重复计费）」。
- **影响**：长输出任务在这类未登记模型上必然失败，且「结果未知」让用户不敢重试。
- **修复**：为 `sensenova-6.7` / `sensenova-6.8` 登记 300 秒；未知模型仍走默认值。
- **回归测试**：`tests/unit/shared/model-timeout-sensenova.test.ts` 4 条。

### 89（P1，已修）AI 全书规划长时间停在 Phase 1 且无法取消

- **位置**：`ui/plan-book-modal.ts`（调 `generateOutline` 不传取消信号）、`engine/ai-outline-generator.ts`（蓝图/逐卷/单卷的 `callAI` 均无 `signal`）。
- **复现**：真实点击「🚀 生成全书规划」（世界观 11,380 字、3 卷）→ 571 秒后仍显示「Phase 1: 正在规划全局结构」，分卷大纲文件仍是空模板；关闭弹窗后后台请求继续跑、继续计费，用户只能干等。
- **影响**：界面与后台脱节，用户既不知道在跑还是卡死，也无法安全取消；由于全书规划是批量建章前置，向导整体停住。
- **修复**：`generateOutline` / `generateBlueprintWithQualityControl` / `generateGlobalBlueprint` / `generateVolumeWithQualityControl` / `callVolumeOutline` / `generateVolumeOutline` 全部接受并透传 `AbortSignal`，每个阶段开始前检查是否已取消；`PlanBookModal` 每次生成创建新 `AbortController`，`onClose` 立即 `abort()`；进度 Notice 每 10 秒刷新「已等待 N 秒；关闭弹窗可取消」。
- **回归测试**：新增 `tests/unit/engine/outline-cancel-signal.test.ts` 3 条（已中止 signal 不发起 AI 调用；生成中被中止不再继续；弹窗关闭中止与 signal 透传接线）。
- **运行时验证**：真实点击生成 → 出现「已等待 20 秒；关闭弹窗可取消」→ 关闭弹窗 6 秒内出现「已取消生成（用户中止）」，后台停止；顺带修掉文案前缀重复（`⏳ ⏳ Phase 1`）。**剩余**：Phase 1 本身在长上下文下仍可能很慢，后续可考虑把全书规划拆成按卷请求以进一步缩短单次耗时。


### 90（P1，已修）蓝图输出预算沿用全局 maxOutput，单次请求 300 秒不返回

- **位置**：`engine/ai-outline-generator.ts#generateGlobalBlueprint`。
- **复现**：`maxOutput` 配 131072（超过服务端 65536 后由链路上的降档重试兜住），但蓝图 JSON 请求输出预算仍是 131072；实测单次 300 秒超时，全书规划永远停在 Phase 1。对照：简单调用 1.5 秒、2k 提示词 + JSON 输出 51 秒。
- **修复**：新增 `OUTLINE_BLUEPRINT_MAX_OUTPUT_TOKENS = 4096`，蓝图请求取 `Math.min(用户配置, 4096)`。
- **回归测试**：`tests/unit/engine/outline-blueprint-budget.test.ts` 2 条。
- **运行时验证**：修复后蓝图 **20.7 秒**返回，完整规划产出 3 卷分卷大纲（约 85KB，含章节范围与 134 行章节表）。

### 91（P1，已修）正文生成输出预算沿用供应商上限，8 分钟超时写不出正文

- **位置**：`engine/step-runner.ts`（`stepMaxOutput = taskConfig.maxOutput`）。
- **复现**：供应商 `maxOutput=131072` 时，正文步骤申请 131072 token 输出；`prompt-ledger` 记录输入 ~47,600 token（system 5,913 + user 32,679 字），8 分钟后步骤超时中止，正文文件停在 287 字节模板。
- **影响**：慢模型（SenseNova flash 类）在该预算下单次请求无法完成，正文写不出来；131072 的输出预留还把输入预算压到 130K，进一步拖慢。
- **修复**：新增 `BODY_STEP_MAX_OUTPUT_TOKENS = 12_000`，仅对 `bodyGeneration` / `fix` / `finalFix` 取 `Math.min(taskConfig.maxOutput, 12000)`；规划与分析仍走共享预算契约（不破坏既有「均衡档输出用满模型上限」的测试）。
- **回归测试**：`tests/unit/ui/ar70-budget-and-finish-refresh.test.ts` 2 条（常量存在、仅正文类步骤收敛）；既有 `task-budget-engine.test.ts` 无回归（28 条通过）。
- **运行时验证**：修复后同一章正文从 **287 字节 → 5,323 字符（word_count 5,177）**，4 分钟内完成（此前 8 分钟超时），内容为连续可读正文。

### 92（P2，已修）步骤超时/取消后底部状态栏不刷新

- **位置**：`ui/full-writer/chapter-orchestrator.ts#finish`、`ui/full-writer-view.ts` 的编排器依赖。
- **复现**：正文生成 8 分钟超时中止后，执行日志已出现 `run-error` → `step-cancelled` → 「已取消，结果未保存」，但底部仍显示「进度: 5/8 | 当前步骤: ✍️ 正文生成」，用户误以为仍在运行。
- **修复**：编排器新增可选 `onRunFinished` 回调并在 `finish()` 中触发（含 try/catch 防止刷新失败影响结果返回）；宿主接到后隐藏运行条、用 `calcResumeStepIndex(stepCompleted)` 重算当前步骤索引，再 `refreshProductionStage()` + `renderTabContent()`。
- **回归测试**：同一测试文件 2 条（编排器暴露并在 finish 触发、宿主接线三件套）。

### 93（P1，已修）成稿导出提示「已导出」但桌面端文件未落盘

- **位置**：`ui/export-manuscript-modal.ts`（两处导出调用未传 `preferVault`）、`shared/export-file.ts#downloadBlob`。
- **复现**：桌面端导出 EPUB（或 TXT/MD）→ 界面提示「✅ 已导出 400 章 / 4364 字」，但系统下载目录与 vault 内都找不到文件。
- **影响**：用户以为成稿已导出，实际拿不到文件（`downloadBlob` 无条件返回 `ok:true`，不校验下载是否真的发生；Obsidian/Electron 下 `<a download>` 可能被静默丢弃）。
- **修复**：成稿导出两条路径（`exportBinaryFile` / `exportTextFile`）统一传 `preferVault: true`，写入 vault「导出文件」目录，并在 Notice 里给出完整路径。
- **回归测试**：`tests/unit/ui/ar71-export-prefer-vault.test.ts` 3 条。
- **运行时验证**：真实导出 EPUB → **371,878 字节**落盘 `导出文件/长篇小说_归墟执灯录-全稿-2026-12-05.epub`，魔数 `PK\x03\x04`（有效 EPUB）；Markdown 同时落盘 20,980 字节。

### 94（P2，已修）协同写作顶栏同时显示「未绑定章节」和实际章节

- **位置**：`ui/co-writing/layout-assembly.ts`（初始状态栏写死文本节点）、`ui/co-writing/dashboard-status.ts#renderStatusBar`。
- **复现**：从工作台打开协同写作 → 顶栏同一行同时出现「未绑定章节」和「📍 长篇小说/归墟执灯录 · 第1卷 · 第1章 · 字数 5175」。
- **影响**：状态自相矛盾，用户无法判断当前是否已绑定章节，也就不知道该不该先选章再生成。
- **修复**：初始状态栏不再写占位文本；`renderStatusBar` 首次写入前先 `empty()` 清掉残留裸文本节点（旧实现只更新 `firstElementChild`，文本节点不是元素，于是追加而非替换）。
- **回归测试**：`tests/unit/ui/ar72-cowrite-status-conflict.test.ts` 2 条。

### 95（P2，已修）角色识别把短语碎片当人物名

- **位置**：`engine/deconstructors/character-deconstructor.ts#isPlausibleName` / 对话归属正则。
- **复现**：对第 1 章正文（5,323 字）执行「识别当前章节角色」→ 候选里混入「他不知 / 在省着气 / 没有多 / 哑着嗓子 / 张了张 / 里拉出一」等碎片，占 20 个候选中的 16 个。
- **影响**：用户采纳后会创建大量垃圾人物卡；即使不采纳，也要逐条拒绝，噪音淹没真实候选（老仆、沈默）。
- **修复**：①对话归属正则要求动词后紧跟引号/冒号（`名字道：` / `名字说「`）；②`isPlausibleName` 增加两类形态判据——虚词/代词开头（他她它我你您这那在…）与含结构助词/体标记（着了的得地）。
- **回归测试**：`tests/unit/ui/ar72-name-candidate-noise.test.ts` 3 条；用真实第 1 章文本跑 `analyze` 只输出 `["老仆","沈默"]`。
- **运行时验证**：重建重载后干净重跑，界面只出现「老仆」「沈默」。

### 96（P2，已修）重复识别导致建议重复堆积

- **位置**：`engine/suggestion-manager.ts#addSuggestion`。
- **复现**：连续两次点「识别当前章节角色」，待审核从 64 条涨到 96 条，其中大半是同一批角色的副本；界面也没有批量清空入口。
- **影响**：审核列表越用越乱，用户需重复拒绝同一角色。
- **修复**：新增去重键（`type::目标名`，合并建议用 `source→target`）；已有同键 pending 建议时直接返回原 id，不再新增。
- **回归测试**：`tests/unit/engine/ar72-suggestion-dedupe.test.ts` 2 条。

### 97（P1，已修）跨项目切换后短篇/剧本命令被错误拦截

- **位置**：`ui/command-ui-executor.ts#executeCommand` 内的 `resolveProject()`。
- **复现**：先在工作台选中长篇项目（写入 workbench 上下文），再打开短篇项目的任意文件，执行「短篇故事核」→ 提示「仅适用于短篇小说项目；当前项目是长篇小说」，命令不执行。
- **影响**：短篇/剧本的一整套命令（故事核、分节大纲、场景圣经、分卷大纲、分镜）在跨项目切换后全部不可用，且提示信息与事实相反，用户会以为项目类型判定坏了。
- **修复**：`resolveProject()` 改为直接复用 `plugin.getActiveProject()` —— 它本身就是「活动文件优先 → 工作台上下文回退」，并对已删除项目做 `listProjectIds` 校验；旧实现把工作台上下文排在最前，且跳过了活动文件。
- **回归测试**：`tests/unit/ui/ar73-command-project-resolution.test.ts` 3 条。
- **运行时验证**：打开短篇项目文件后执行「短篇故事核」→ 弹窗正常打开并显示真实保存路径。

### 98（P2，已修）模式文档生成沿用全局 maxOutput，5 分钟等到超时

- **位置**：`engine/mode-doc-service.ts`（`maxTokens: plugin.settings.maxOutput || 4096`）。
- **复现**：短篇故事核点「🤖 AI 生成」并确认覆盖 → 按钮显示「生成中…」持续 5 分钟，最终只等到「请求超时（结果未知）」。
- **影响**：短篇/剧本的故事核、分节大纲、场景圣经、剧本大纲、分镜全部无法生成。
- **修复**：新增 `MODE_DOC_MAX_OUTPUT_TOKENS = 8192`（这类文档是结构化短文本，2-4k token 足够），请求取 `Math.min(用户配置, 8192)`。
- **回归测试**：`tests/unit/engine/ar73-mode-doc-budget.test.ts` 2 条。

### 99（P2，已修）AI 引擎未就绪时暴露原始英文异常

- **位置**：`engine/mode-doc-service.ts`（`plugin.aiEngine` 求值处）。
- **复现**：插件刚重载、AI 引擎尚未完成懒加载注册时点「生成」→ 提示「❌ AI 生成失败 [EngineRegistry] 引擎 "aiEngine" 未注册」。
- **影响**：用户看到的是内部引擎名与英文异常，不知道该等几秒重试，也不知道这与自己的操作无关；且 `EngineRegistry.get()` 在懒工厂失败后会把状态标记为 failed，后续调用直接抛同一条误导性错误。
- **修复**：把 `plugin.aiEngine` 取值收口到 `getAiEngine(plugin)`，失败时记录 warn 并返回可操作提示「AI 引擎尚未初始化完成（插件可能刚启用或正在重载），请稍等几秒后重试。」
- **附注**：`EngineRegistry.get()` 用「未注册」表达「懒工厂构造失败」属于错误信息失真，本轮只在调用点兜住；注册表层改进登记为候选。

### 100（P1，已修）模式文档生成不可取消，关窗后请求继续跑满 300 秒且继续计费

- **位置**：`ui/mode-document-modal.ts`（`generateWithAI` / `onClose`）、`engine/mode-doc-service.ts`（`generateModeDoc` 选项）。
- **复现**（真实 Obsidian + 真实 SenseNova API，剧本项目「春山渡」）：打开「🎭 场景圣经」→ 点「🤖 AI 生成」→「继续生成」。按钮显示静态「生成中…」，没有任何已等待时长，也没有取消入口；手动关闭弹窗后，在途请求不中止，继续占用到 300 秒超时并计入用量账本。
- **影响**：
  1. 用户无法判断是「卡死」还是「仍在生成」——实测场景圣经 67 秒、分集大纲 >150 秒，两段都只有一句不变的「生成中…」；
  2. 关窗不等于停止，等于「看不见地继续计费」；
  3. 叠加口令锁定时更糟：请求在 `resolveApiKey` 处弹出「🔑 输入加密口令」模态框（z=50），而生成按钮仍显示「生成中…」——用户看到的是永久卡死，实际是在等一个自己没注意到的口令框。
- **根因**：`generateWithAI` 没有把 `signal` 传进 `generateModeDoc`，`generateModeDoc` 选项里根本没有 `signal` 字段，`onClose` 也不 abort；`modeDocumentWriter` 早已支持 `signal` 且会透传给 `ai.callAI`，断链只在 UI↔service 这一层。
- **修复**：
  - `generateModeDoc` 选项新增 `signal?: AbortSignal` 并透传给 `generateModeDocument`；
  - 弹窗新增 `_genAbort`，每次生成新建 `AbortController`（上一次取消不污染这一次），`options.signal` 传入；
  - `onClose` abort 并清空；
  - 生成期间每 10 秒把按钮文案更新为「生成中…（已等待 N 秒；关闭弹窗可取消）」；
  - 用户中止（`signal.aborted`）不弹「AI 生成失败」错误提示。
- **回归测试**：`tests/unit/ui/ar74-mode-doc-cancel.test.ts` 5 条。
- **附注（未修，登记候选）**：口令锁定态下，长任务里弹出的口令框与生成按钮之间没有任何联动提示。理想行为是生成前先确保密钥可解，或在等口令时把按钮文案改成「等待输入口令…」。当前 `resolveApiKey` 在 API 客户端内部触发，UI 层拿不到该状态，需要新增「密钥就绪」预检通道。

### 101（P1，已修）分集大纲一次请求生成 90 集必超时，编辑区永远空白

- **位置**：`engine/mode-document-writer.ts`（`generateModeDocument` 单次调用）、`buildModeDocumentPrompt` 的【目标】行。
- **复现**（真实 Obsidian + 真实 SenseNova API，剧本项目「春山渡」，目标 90 集 / 单集 90 秒）：打开「📋 分集大纲」→ 填指令 → 「🤖 AI 生成」→「继续生成」。按钮静置显示「生成中…」到 **301 秒**结束，提示「❌ AI 生成失败 请求超时（模型 sensenova-6.8-flash-lite，结果未知；已停止自动重试以避免重复计费）」，编辑区**仍是 117 字符的空骨架**。
- **影响**：剧本项目的核心产物（分集大纲）在常见目标集数（红果短剧 80–120 集，属规格默认 80）下**完全无法生成**。短篇分节大纲（默认 20 节）同样存在，只是体量小、多数能侥幸跑完。
- **根因**：提示词只写一句「生成约 90 个集的可执行大纲」，一次请求要求模型连续产出 90 集结构化条目；输出预算虽有 8192 上限，但模型在这种长度下无法在 300 秒内完成，超时后整份丢弃（无部分结果、无分批、无进度）。
- **修复**：
  - 新增 `planOutlineBatches(total, perBatch = 12)`：把目标单元切成连续、无重叠的批次（90 集 → 8 批，末批 85–90）。
  - `generateModeDocument` 仅对 `kind === 'outline'` 且 `batches.length > 1` 启用分批：每批提示词改为「只生成第 a–b 个第N集的大纲」并剥离原【目标】行；批间检查 `signal.aborted`（配合缺陷 100 的取消）；单批返回空只跳过、不丢弃已生成批次；最终按顺序拼接。
  - 新增 `onBatch` 回调，service 与弹窗透传：按钮文案变为「正在生成第 N/M 批（第 a–b 集）…」，10 秒后追加「已等待 N 秒；关闭弹窗可取消」。
- **回归测试**：`tests/unit/engine/ar74-outline-batching.test.ts` 7 条（切分正确 / 连续无重叠 / 0 与负数 / 单批不拆分 / 接线含取消与 onBatch / 空批不丢 / service+UI 透传）。
- **实测复验**：分批生效，按钮显示「正在生成第 1/8 批（第 1–12 集）…」→ 10 秒后「…已等待 10 秒；关闭弹窗可取消」。

### 102（P1，已修一半，余项登记候选）轻量模型被用于结构化长文档，单批吞吐仅 2.7 字符/秒

- **位置**：`ui/mode-document-modal.ts`（模型取 `settings.proModel`）、`user` 侧模型选择。
- **真实测量**（真实 Obsidian + 真实 SenseNova API，直连 `aiEngine.callAI`，提示词「为《春山渡》生成第 1-6 集的分集大纲，每集一行」）：
  - 返回耗时 **134,383 ms**，输出 **358 字符** → 约 **2.7 字符/秒**；
  - 同期界面内 6 集/批请求跑到 **196 秒**仍未返回（我手动取消）；
  - 12 集/批跑到 **121 秒**未返回；90 集单次请求跑到 **301 秒**超时。
- **结论**：`sensenova-6.8-flash-lite` 是轻量 flash 模型，用它生成结构化长文档时供应商侧吞吐只有个位数 token/秒。因此：
  - 90 集分集大纲即便按 6 集/批也要 **15 × 134 秒 ≈ 33 分钟**，用户不可能一直盯着弹窗；
  - 这不是插件代码能修好的延迟，属**模型能力与任务错配**。
- **本轮已修（插件侧可做的部分）**：缺陷 100 的可取消 + 缺陷 101 的分批与逐批可见/不丢结果，已把行为从「必然 300 秒超时、零产出、无法停止」改善为「可持续推进、随时可停、已完成批次已落进编辑区」。
- **余项（登记候选，需产品决策）**：
  1. **后台任务化**：模式文档批量生成应投递到任务中心（job-center 已有基础设施），弹窗可关闭、任务继续、完成后通知；当前是「弹窗必须开着」。
  2. ~~模型建议/拦截~~ — **本轮已修**：新增 `AiTask = 'document'` 任务档，`resolveTaskModel(settings, 'document')` 默认回落 `proModel`，并支持 `taskBudgets.document.model` 单独覆盖；设置页任务预算卡新增「模式文档」一行。用户可只给这类长文档指定一个吞吐够的模型，不必换掉全局正文模型。采样档位映射到 `body-generation`（要一点创造性但不能是 JSON 抽取档）。
  3. **按目标单元数预估耗时**：提示「预计 30 分钟」比只显示「已等待 N 秒」更有决策价值。
- **补充实测（同轮）**：剧本「分镜表」（非大纲类，**无分批**）在同一模型上跑到 **291 秒**仍未返回、编辑区仍是空表格骨架——说明分批只解决大纲类，其他模式文档仍需靠换模型或后台任务。
- **回归测试**：`tests/unit/engine/ar74-document-task-model.test.ts` 6 条（默认回落 proModel / taskBudgets 覆盖 / 跨供应商模型名 / 无 proModel 回落 default / 采样档归属 / 服务改用 resolveTaskModel）。

### 103（P2，已修）等了 5 分钟才失败，失败通知 8 秒就自动消失

- **位置**：`ui/mode-document-modal.ts`（生成失败 `showErrorNotice` 的 `timeout: 8000`）。
- **复现**（真实 Obsidian + 真实 SenseNova API）：剧本「分镜表」点 AI 生成，跑到 **304 秒**结束；回去查看界面时——按钮已恢复「🤖 AI 生成」、编辑区仍是 171 字符空表格骨架、**没有任何错误提示**，第一眼判断不出来是失败了还是根本没写进去。
- **影响**：这是**长任务专属的可用性缺陷**：任务越慢（越可能是超时/失败），用户越来不及看到 8 秒通知。分镜表、集数多的分集大纲、场景圣经都属于此类。用户会误以为「生成完了但没内容」，进而重复点击、重复计费。
- **根因**：所有错误通知统一走 `NOTICE_MS.long = 8000`，没有区分「瞬时失败」与「长任务失败」。
- **修复**：模式文档生成失败改为**常驻通知**（`timeout: 0`，用户手动关闭），标题带已等待时长「AI 生成失败（已等待 304 秒）」；用户主动关窗取消仍不弹提示。
- **回归测试**：`tests/unit/ui/ar74-mode-doc-failure-notice.test.ts` 3 条。
- **附注（本轮排除）**：最初把「无提示」误判为「超时被静默吞掉」，核查 `ai-api-client.ts:1066` 超时分支确实返回了 `engineMsg.api.timeoutUnknown` 错误、`mode-doc-service` 也确实 `return { ok: false, error }`——链路没有吞错误，只是通知到期消失了。该误判记入排除项。
- **运行时复验（修复后）**：把 `taskBudgets.document.model` 临时设为不存在的模型触发失败，界面出现 **「❌ AI 生成失败（已等待 14 秒）端点或模型不存在（HTTP 404）：model is not found」**，且 **20 秒后通知仍在**（原实现 8 秒消失）。同一实测同时证明缺陷 102 的 `document` 档覆盖真的生效（否则不会去请求那个不存在的模型）。测试注入已清理、配置已还原。

### 104（P1，已修）上下文必做输入缺失时仍继续生成正文（长篇第一章「全是 AI 味道」的根因）

- **位置**：`ui/full-writer/chapter-orchestrator.ts`（`run()` 里加载上下文后不检查就绪度）、`ui/full-writer-view.ts`（手动正文生成入口）。
- **复现**（真实 Obsidian，长篇「归墟执灯录」第 1 章）：该项目**人物目录为空（0 张人物卡）**，上下文加载后状态为 `partial`，缺失必做输入「人物状态」。点「🚀 一键完成本章（剩余 2 步）」——执行流程依次出现「加载上下文...」→「上下文缺少必做输入：人物状态。请补齐后重新加载」→ **但仍继续跑「质量控制（1 次 AI）...」**（实测跑到 4 分钟以上未返回，手动取消）。此前章节正文（5,177 字）也是在同样残缺上下文下生成：正文 frontmatter `涉及人物: []`，写出的内容没有任何人设约束，用户反馈「写出来全是 AI 味道」。
- **影响**：
  1. 用户看到「上下文加载」红色未完成，但流程照样往下跑，顺序形同虚设（用户原话：没有按章节顺序创作）；
  2. 没有人物的正文生成必然是无锚点发挥，AI 味重、与设定/大纲脱节；
  3. 质量审查/结算建立在残缺输入上，跑完也无法真正校验一致性。
- **根因**：编排器只判断 `!state.stepCompleted.has('context')` 就调用 `loadContext()`，加载结束后**没有再检查一次是否已完成**；`loadContext` 在必做输入缺失时只记录 warning（`stepLevels['context']='partial'`），不抛错、不中止。手动「生成正文」路径同样没有门禁。
- **修复**：
  - 编排器：`loadContext()` 后重新检查 `stepCompleted.has('context')`；未就绪立即 `finish('failed', 'context')`，错误文案带缺失项与补齐路径（「生成人物」/「实体管理」→「重新加载」）。
  - UI 门禁：新增 `bodyGenerationBlockMissing()`，在「一键完成」「重试失败步骤」「执行本步/生成/重新生成本章」「Agent 单步执行」四条正文入口统一拦截，并写入执行时间线 + 失败卡（用户能看到为什么没跑）。
  - 上下文加载自身的提示同步改为可操作文案（原来只有「请补齐后重新加载」，没说去哪补）。
- **回归测试**：`tests/unit/ui/chapter-orchestrator.test.ts` 新增 3 条（上下文未就绪即停止且不跑后续、分析无指令提示未结算、含指令正常结算）；全套 15 条通过。
- **运行时复验（修复后）**：重载后在真实工作台点「一键完成本章」→ 立即停止，执行流程为「加载上下文...」→「上下文缺少必做输入：人物状态。已停止执行，避免在残缺上下文上生成正文。请先在「生成人物」或「实体管理」补齐人物卡…再点「重新加载」后重试」→「流程已停止在「上下文加载」，请按错误卡处理后重试」；`质量控制` 保持 `empty`，**没有任何 AI 调用**。
- **补齐路径实测（同一真实项目）**：按错误卡指引打开「生成人物」→ 生成 2 个人物 → 落盘 `01-世界架构/人物/苏夜.md`、`裴无咎.md`（含 `entity_status`/核心动机等完整字段）→ 重新加载上下文 → 状态变为 `complete`（missing 为空）→ **自动角色灵魂提取成功（1096 字，含欲望/恐惧/执念/创伤/弱点）** → 再点「一键完成本章」，流程按序推进「质量控制（1 次 AI）...」。这证明补齐人物后，正文生成的 V2 小说家模板（依赖灵魂层）才具备启用条件，是「AI 味道」的结构性修复路径。

### 105（P1，已修）分析报告无可应用指令时，章节结算被静默跳过

- **位置**：`ui/chapter-orchestrator.ts`（`buildChapterRunPlan` 的 `runSettlement` 条件）与 `engine/step-settlement.ts`（无指令时的分支）。
- **复现/影响**（真实项目状态 + 代码核对）：第 1 章正文已写 5,177 字，分析报告只有模板骨架（无 `UPDATE_*/NEW_*/RELATION` 指令）。`buildChapterRunPlan` 计算 `runSettlement=false`，编排器**既不结算也不提示**；界面「💾 章节结算」永远显示未完成，「一键完成本章（剩余 2 步）」跑完后用户以为完成，实际章节从未 settled。用户原话「章节结算部分没有检查错误并进行修订」。
- **修复**：编排器在「正文已写但未结算、且分析报告无可应用指令」时调用 `showWarning` 明确提示「本章未结算：分析报告没有可应用指令。可点「💾 章节结算」执行轻结算，或重跑「📊 分析报告」后再结算」。同时保留既有 `step-settlement` 空指令保护（不得假标已完成）与章节结算弹窗的轻结算入口。
- **回归测试**：同文件新增断言（无指令 → `settle` 不被调用且出现「未结算」提示；有指令 → 正常结算且无提示）。

### 改进（非缺陷）：模式文档分批生成增加「按实际批速度估算剩余时间」

AR74 的分批大纲只显示「第 N/M 批 + 已等待秒数」。本轮补上数据驱动的 ETA：已至少有 1 批完成后，按「已用时间 / 已完成批数 × 剩余批数」估算并在按钮上显示「预计剩余约 X 分钟」（`modeDoc.generatingBatchEta`）。首批未完成时仍显示已等待秒数，不编造估算。

### 106（P1，已修）质量控制/分析报告沿用全局 maxOutput，单步 8 分钟超时

- **位置**：`engine/step-runner.ts`（`isBodyLikeStep` 只覆盖 body/fix/finalFix，其余步骤沿用 `taskConfig.maxOutput`）。
- **复现**（真实 Obsidian，长篇「归墟执灯录」第 1 章，`deepseek-flash`，端点 `https://api.deepseek.com`）：补齐人物、上下文 complete 后点「一键完成本章」→ 质量控制一直停在「⏳ AI 请求中」→ **8 分钟看门狗中止**：「步骤 qualityControl 超时（8 分钟），已中止请求」；随后分析报告继续跑（同样超大预算），同样超时。同一时刻直连 `aiEngine.callAI` 对 `deepseek-flash` 发 32 token 小请求 **377ms 返回**——供应商正常，问题在请求本身。
- **根因**：用户设置里 `maxOutput` 为 131072（deepseek-flash 也有 131072 的模型覆盖）。质量控制输出只需 6 个观察项、分析报告只需指令清单，却申请了 131072 token 输出预留；大输出预留在生成端表现为极长生成，8 分钟仍不结束。这与缺陷 90/91 同类，只是当时只修了正文/修正步骤。
- **修复**：把「正文类 12000」扩展为**步骤级上限表** `STEP_OUTPUT_CAP`：`bodyGeneration/fix/finalFix → 12000`，`qualityControl/analysisReport → 8192`；未登记步骤仍沿用共享预算契约（规划类不动）。
- **回归测试**：新增 `tests/unit/engine/ar75-review-step-budget.test.ts` 4 条；`ar70-budget-and-finish-refresh.test.ts` 同步改为查表断言（4 条）。
- **运行时复验**：重建 + `app:reload` 后同一章节再次「一键完成本章」，质量控制在前置确认「开始」后进入「⏳ AI 请求中: 🎯 质量控制（模型: deepseek-flash）」，注入溯源显示 80,832 字符 / ~53,904 token（输入侧不变，输出侧已收敛到 8192）。
- **同轮更正（重要）**：首轮复验里质量控制「又一次 8 分钟超时」，一度怀疑预算修复无效。直连通路对照实验后确认**是验证环境被口令框污染**：`app:reload` 清空了会话密钥，界面上的「🔑 输入加密口令」模态框与待确认的「开始」框同时挂着，所有 AI 请求都在排队等解锁。解锁后直接复用同一份提示词（system 1,373 字符 + user 21,232 字符）调 `aiEngine.callAI`：
  - 输出预算 **8192** → **31,985 ms** 返回 1,335 字符（正常）；
  - 输出预算 **1024** → **485 ms** 返回。
  即：8192 预算下该请求 32 秒可完成，修复有效；「8 分钟超时」的真实成因是请求被未解锁的口令框阻塞。**教训：任何「AI 请求长时间不返回」的排查，必须先检查界面上是否挂着口令框/确认框，再怀疑模型或预算。**

### 107（P1，已修）自动定向修订失败被静默吞掉，用户以为正文已被修订

- **位置**：`engine/step-runner.ts`（质量控制完成后 `autoRevisionAfterQC` 的 catch 分支）。
- **复现**（真实 Obsidian，长篇第 1 章，deepseek-flash）：质量控制真实完成（**输出 2,570 字**，`qc=complete`）→ 自动触发定向修订「处理 8 条质控问题（1 次调用）」→ 报「定向修订失败：结构化输出校验失败：无法解析结构化输出」→ 仅一行 warning，正文**一字未改**，流程继续进入分析报告。
- **影响**：这是用户反馈「质量审查没有检查错误并进行修订」的**第二个成因**（第一个是缺陷 104/106 让流程根本跑不到这一步）。审查报告已经列出了 9 条问题，用户看到「质量控制 ✅ 完成」会默认问题已被处理；实际原稿未改，后续分析报告与章节结算全部基于未修订正文，AI 味与偏离都保留了下来。
- **根因**：该 catch 标了 `silent-ok: 自动修订失败不影响质控结果`，只有 `log.warn`。对「不阻断流程」这个目标是合理的，但**对「用户知情」是错的**——修订是质控的兑现动作，失败必须可见。
- **修复**：改为显式 `showNotice` + `reportFailure`（进失败卡）：文案明确「自动定向修订未生效（正文保持原样，未做任何改动）：<原因>」，并给出两条补救路径（在质量控制页手动点「定向修订」重试 / 直接继续分析结算，不影响流程推进）。仍不阻断流程。
- **回归测试**：`tests/unit/engine/ar75-auto-revision-visible.test.ts` 4 条。
- **同轮实测确认**：质量控制在新预算（8192）下真实产出 2,570 字报告并标 complete，证明缺陷 106 的收敛生效；定向修订的「结构化输出解析失败」属模型输出格式问题，已通过上述可见化提示交给用户决策（是否换模型或手动重试）。

### 108（P1，已修）真实成功的结算被判「内容不足」，章节结算永远显示未完成

- **位置**：`engine/step-validator.ts`（`STEP_VALIDATORS` 缺 `settlement` 项）+ `ui/states/chapter-state-manager.ts`（恢复时按文件内容校验）。
- **复现**（真实 Obsidian，长篇第 1 章）：完整跑通质量控制 → 分析报告 → 结算，界面明确显示 **「章节结算完成（新创 17 项，更新 2 项）」**，正文 frontmatter 已写 **`status: settled`**，`04-项目总控` 也落了新产物；但工作台状态是 **`settlement: partial`**、缺失项 **「内容不足」**，且 `stepCompleted` 里**没有 `settlement`**。
- **影响**：结算真实成功却被判未完成，用户会反复重跑结算（重复写入风险）、或误以为结算功能坏了；「章节结算」这项永远打不上 ✅。
- **根因**：结算步骤没有登记专用校验器，落到 `validateStepResult` 的通用文本分支——要求纯内容 **> 500 字**才算 complete。而结算表是**表格型产物**：本章只有 3 个新建人物、0 个人物/伏笔状态更新时全文仅 **486 字符**（含 frontmatter 约 600），于是被篇幅门槛判成「内容不足」。结算的完成判据本应是「结算动作是否完成」，不是篇幅。
- **修复**：新增 `validateSettlement` 并注册到 `STEP_VALIDATORS.settlement`：以 frontmatter **`结算状态: completed`** 为权威判据，`settlement_mode`（full/light）与产物段落（结算摘要/实体变更/新建元素/更新状态）作补充；明确 `pending/failed/aborted` 仍判未完成（不假绿）。同时**直接构造 level**（不经过 `makeResult` 的 score≥85 门槛——三项全中按权重只有 80，会让真实成功永远判不到 complete）。
- **回归测试**：`tests/unit/engine/ar75-settlement-validator.test.ts` 4 条；engine 目录「校验」相关 32 文件 64 条通过。

### 109（P2，已修）「一键完成本章」中途逐步骤弹确认框，与「一键」语义矛盾

- **位置**：`ui/full-writer-view.ts`（`confirmStepGate` 接线）、`shared/step-gate.ts`（`stepGateMode` 默认 `costly`）。
- **复现**（真实 Obsidian，长篇第 1 章）：点「🚀 一键完成本章」后，流程在 `bodyGeneration`、`qualityControl`、`analysisReport` 三个高成本步骤**各弹一次**「即将执行：…确认后开始」，实测需手动点 2–3 次。
- **影响**：
  1. 与「一键完成」的语义直接矛盾；
  2. 更隐蔽的后果——用户中途离开，流程就静默停在确认框上。实测「分析报告」曾卡 319 秒，**实际是在等「开始」确认框**，我一度误判为模型很慢；
  3. 每次确认都要重新聚焦窗口，长流程里反复打断。
- **根因**：`stepGateMode` 的默认值 `costly` 是为「手动单步执行防误触」设计的，但「一键完成」与手动单步共用同一条 `executeCurrentStepInner` 门禁路径，没有区分「用户已表达整体执行意图」这一上下文。
- **修复**：宿主新增 `oneClickRunActive` 标志——`runChapterOneClick` 在 `orchestrator.run()` 前置位（`try/finally` 保证异常与取消也复位），`confirmStepGate` 在标志为真时直接 `Promise.resolve(true)`。手动单步/重试路径不受影响，仍按用户设置弹确认。
- **回归测试**：`tests/unit/ui/ar75-one-click-gate.test.ts` 4 条（标志声明 / 放行条件 / 置位与 finally 复位 / 手动路径仍确认）。
- **运行时验证**：第 2 章点「一键完成（剩余 4 步）」→ 直接进入「⏳ 生成全章规划（合并模式）」，`document.querySelectorAll('.modal-container .modal')` **为 0**（此前会立刻出现「开始」确认框），流程连续推进无人工确认。

### 110（P1，已修）待确认正文被当成「生成失败」，整条链中断且提示误导

- **位置**：`engine/step-runner.ts`（待确认分支只 `reportFailure`）、`ui/full-writer/chapter-orchestrator.ts`（`!stepCompleted` → 必做步骤直接抛 `belowStandard`）、`ui/full-writer/execution-run-store.ts`（`recordFailure` 一律写 error 级）、`ui/full-writer-view.ts`（运行结束一律写「章节生成中断」）。
- **复现**（真实 Obsidian，长篇第 2 章）：点「一键完成」→ 正文 8,517 字生成后进入 `.pending/` 待确认区（正文确认开关的防覆盖保护，**设计正确**）→ 界面显示：「⏳ 正文生成 已进入待确认区：…」+ ❌「章节生成中断：bodyGeneration 未达到完成标准」+ ⚠️「流程已停止在「✍️ 正文生成」」，`bodyGeneration` 停在 `partial`，后续质控/分析/结算全部不执行。
- **影响**：
  1. **文案把「等你确认」说成「质量不达标」**——用户会去重跑生成，结果再次进入待确认区，重复计费；
  2. 同一条消息先以 warning、再以 error 出现两次（`StepRunner.showNotice` + `recordFailure` 的 `step-error`），读起来像出错；
  3. 后续所有步骤被中断，而正确动作只是「去待确认区采用/弃用」。
- **根因**：编排器只判断 `stepCompleted.has(stepKey)`，无法区分「生成失败」与「生成成功但等你确认」；`StepFailure.kind` 里其实已有 `pending` 类型，但下游三处都没利用。
- **修复**：
  - `StepRunCtx` 新增 `pendingConfirmSteps`，StepRunner 在待确认分支登记步骤键（每轮运行由编排器重建集合，避免上一轮残留误判）；
  - 编排器识别到该集合时**先于** `belowStandard` 分支，提示「已生成并进入「待确认正文」区，流程已暂停：请在「待确认正文」里采用或弃用该稿…这不是生成失败，重复生成只会再次进入待确认区」；
  - `recordFailure` 对 `kind: 'pending'` 降为 **warning** 级（不再重复报 error）；
  - 运行结束分支对 `kind === 'pending'` 写「等待你采用或弃用（不是失败）」，不再写「章节生成中断」。
- **回归测试**：`tests/unit/engine/ar75-pending-body-not-failure.test.ts` 6 条（含「待确认分支必须在 belowStandard 之前」「pending 降级为 warning」两条顺序/级别断言）。
- **运行时验证**：
  1. 第 2 章一键完成 → 进入待确认后提示变为「bodyGeneration 已生成并进入「待确认正文」区，流程已暂停…这不是生成失败」，失败卡 `kind: pending`；
  2. 打开「⏳ 待确认正文」→ 列出第 1 章（5,184 字）与第 2 章（8,720 字）→ 选中第 2 章点「采用」→ 正文落盘 `status: written`、`word_count: 8707`，`.pending/` 只剩第 1 章；
  3. 重开第 2 章 → `bodyGeneration: complete`、`stepCompleted` 含该项 —— **用户路径闭环：待确认 → 采用 → 步骤完成 → 可继续质控/分析/结算**。

### 111（P1，已修）章名/标题被写入文件名后缀 `_正文`，第二章显示没有章节名

- **位置**：`engine/body-writer.ts`（`writeLocked` 的 `chapterName` 直接采信 `req.chapterName`；`extractChapterTitle` 不过滤文件名词缀）。
- **复现**（用户真实报告 + 落盘核对）：长篇第 2 章正文 frontmatter 为
  `章: 第2章_正文` / `标题: _正文`，标题行 `# 第2章 _正文`，工作台显示**第二章没有章节名**。
  同项目第 1 章是正确的 `章: 第1章` / `标题: 残灯之夜` / `# 第1章 残灯之夜`。
- **影响**：章节列表与标题行出现 `_正文` 噪声；按章名匹配的逻辑（卷内定位、账本归属、目录显示）都可能拿不到干净章名。
- **根因**（两条来源同时存在）：
  1. 调用方有时把正文**文件名**（`第2章_正文`）当章名传进 `BodyWriter.write`，`fm['章']` 被原样写入；
  2. 模型/续写把 `_正文` 写进标题行时，`extractChapterTitle` 把 `_正文` 当成标题返回，于是 `标题: _正文`。
- **修复**：
  - 新增导出 `normalizeChapterName()`：把 `第N章_正文` / `第N章 正文` / `第N章：标题` 收回 `第N章`；非「第N章」形态（如「序章」「尾声」）原样返回不误伤；
  - `writeLocked` 用 `normalizeChapterName(req.chapterName)` 兜底；
  - `extractChapterTitle` 提取后经 `stripBodyFileNameSuffix()`：整段就是 `_正文`/`正文`/`全文`/`截断草稿` 时视为无标题（交给下游用 frontmatter 或章名兜底）；`试炼_正文` 这类剪掉后缀保留真标题；`正文之外` 这种真标题不被误剪。
- **回归测试**：`tests/unit/engine/ar75-chapter-name-filenoise.test.ts` 10 条（章名规范化 5 + 标题过滤 5）。

### 112（P1，已修）正文确认设为 always 时，一键完成每章都卡在待确认区

- **位置**：`engine/step-result-saver.ts`（`confirmMode = plugin.settings.bodyConfirmMode`）、`engine/step-runner.ts` / `step-runner-callbacks.ts` / `ui/full-writer-view.ts`（缺运行时覆盖通道）。
- **复现**（真实 Obsidian，`bodyConfirmMode: 'always'`）：点「一键完成」→ 正文 8,517 字进 `.pending/` → 流程停在待确认（见缺陷 110）→ 后续质控/分析/结算全不执行。每次一键完成都要人工「采用」。
- **用户决策**：**保持 `always` 开启**，但一键完成期间临时放行（选项 B）。
- **修复**：新增运行时覆盖通道
  - `StepResultSaverDeps.getBodyConfirmModeOverride?: () => 'off'|'overwrite'|'always'|null`，
    `confirmMode = override ?? 用户设置 ?? 'overwrite'`；
  - 宿主回调 `getBodyConfirmModeOverride()` 仅在 `oneClickRunActive` 为真时返回 `'overwrite'`（只保护已有实稿、跳过占位骨架），其余时刻返回 `null` 保留用户设置。
- **运行时验证**：`bodyConfirmMode` 设为 `always` 并持久化 → 第 3 章（空骨架）点一键完成 → `oneClickRunActive: true`、用户设置仍为 `always`、弹窗里**没有「开始」确认框**。
- **回归测试**：同文件 3 条（saver 优先级 / 回调透传 / 宿主仅一键期间降级）。

### 113（P2，已修）规划/可选步骤未达标只报「部分小节缺失」，不说是哪一节

- **位置**：`ui/full-writer/chapter-orchestrator.ts`（`planningIncomplete` 只传模块名；`savedBelowStandard` 完全没传 `{fields}`）。
- **复现**（真实 Obsidian，长篇第 3 章）：一键完成停在规划阶段，界面只有
  「⚠️ outline 已保存但未达完成标准（部分小节缺失），已继续后续步骤」
  「规划不完整（缺少 outline），已停止在本步」。
- **影响**：用户不知道 outline 到底缺哪个小节，只能盲目重跑或逐个试；`ChapterStateManager.stepMissing` 里其实有明细（实测为 `["结尾钩子"]`），只是没带进文案。
- **修复**：
  - `planningIncomplete`：每个缺失模块后附「（缺 A/B）」，明细取自 `state.stepMissing[module]`；
  - `savedBelowStandard`：补上 `{fields}`（具体缺失小节），校验没返回明细时用 `fieldsUnknown` 占位，不出现空括号；
  - 新增 i18n 键 `planningMissingField` / `fieldsUnknown`（中英各一条）；中文不在 UI 层直写（i18n 棘轮会拦）。
- **回归测试**：`tests/unit/engine/ar75-planning-detail.test.ts` 5 条。
- **运行时验证**：第 3 章 `stepMissing.outline` 实测为 `["结尾钩子"]`，点一键完成后流程重跑 outline，门禁提示按新格式带出该明细。

### 114（P1，已修）定向修订要求 JSON 包完整正文，输出预算装不下 → 必然「无法解析结构化输出」

- **位置**：`engine/harness/long-novel-tasks.ts`（`revisionContract` / `deaiContract` / `refineContract` 的 `parse` 与三个任务的 `maxTokens: 8192`）。
- **复现**（真实 Obsidian，长篇第 1 章，正文 5,177 字 / 质控报告 2,570 字）：质量控制完成后自动触发「🎯 定向修订中：处理 8 条质控问题（1 次调用）」，界面报「定向修订失败：结构化输出校验失败：无法解析结构化输出」，**正文一字未改**。
- **影响**：所有正文级修订（定向修订 / 去 AI 味改写 / 自动迭代精修）在正常长度章节上都会失败；用户看到质控 ✅ 完成却拿不到修订，「质量审查没修订」的体验根因之一。
- **根因**（两层）：
  1. 契约要求模型把**完整正文**塞进 JSON 的 `body` 字段（还要加 JSON 转义与 `dimensions`），而 `maxTokens` 固定 8192。5,177 字正文 ≈ 8,000 token，加上包装必然超限；
  2. `finish_reason=length` 时 JSON 断在中途，`parseJsonObject` 只做 `JSON.parse`，抛错即返回 null —— 即使模型已把绝大部分正文写出来，也整次判失败。
- **修复**：
  - **输出预算按正文长度动态给**：新增导出 `revisionOutputBudget(bodyText)` = `clamp(字数 × 1.6 + 2048, 8192, 32768)`，三个正文类任务统一使用（短章不放大、超长章封顶避免拖慢请求）；
  - **截断抢救**：新增导出 `rescueJsonStringField(raw, key)`，JSON 解析失败时从原始输出里逐字符扫描未闭合的 `"body"`/`"rewritten"`/`"polished"` 字符串（含 `\n \t \" \\ \uXXXX` 转义还原），把已产出部分救回来；抢救结果仍走 `validateRevision`/`validateDeai`/`validateRefine` 的长度与内容门槛（**不降低校验标准**）。
- **回归测试**：`tests/unit/engine/ar75-revision-json-rescue.test.ts` 10 条（抢救 5 + 预算 4 + 接线 1）。
- **运行时验证（完整链路）**：第 1 章（正文 5,191 字符 / 质控 2,582 字含 9 条带 ❌⚠️ 的问题行）真实触发 `executeTargetedRevision`：
  1. 解析器识别 **9 条**问题（提示「只处理前 8 条（共 9 条，优先高优先级）」，符合预期）；
  2. 输出预算由 **8,192 提升到 10,354**；
  3. AI 调用**成功返回**——修订稿 15,419 字节，`step_finish_reason: stop`（**不再是 length 截断**），纯正文 4,853 字 vs 原稿 5,061 字（-4.1%，在 0.9–1.1 允许区间内）；
  4. 修订稿按 `bodyConfirmMode: always` 正确进入 `.pending/`（提示「正文已进入待确认区（正文未修改），请在「待确认正文」中采用或弃用」）。
  即：**「无法解析结构化输出」不再出现，修订真正产出了可用稿件**。
- **同轮排除**：验证过程中一度以为「修订 17ms 返回、正文未变」是缺陷，排查后确认是**我的探针传错了参数**（`sm.chapDir` / `sm.chapterName` 在 `ChapterStateManager` 上为 undefined，正确来源是视图实例 `v.chapDir` / `v.chapterName`）。传对参数后修订正常执行。另：`ms: 169` 那次是「修订稿写入待确认区」的耗时，不是 AI 调用耗时——AI 调用在 `ms: 253391`（4.2 分钟）那次完成。

## 第一阶段：P0 结构性缺陷（AR76，2026-12-06）

用户实测反馈：「缓存图谱/规划画布用途不明、设定实体图没完善、实体提取把出场记录当人物卡、设定卡与正文设定没统一、质控报告没用在修订上、结算润色交互难用、节奏分析与正文差距大、风格指南算法待想」。诊断后确认 4 个 P0 缺陷并全部修复。

### 115（P0，已修）`出场记录.md` 被当成人物卡，污染灵魂层与角色名册

- **位置**：`shared/format-constants.ts`（`CHARACTER_FILE_EXCLUDE = '人物模板'`）+ 6 个扫描人物目录的入口。
- **复现**：`01-世界架构/人物/` 下同时存在 `出场记录.md`（结算按章追加的聚合表）与人物卡。旧口径只排除关键词「人物模板」，于是 `gatherCharacterCores` 把「角色出场记录」当成一个人物，尝试提取「欲望/恐惧/执念/创伤」灵魂层；`gatherCharacterState`、跨卷快照、蒸馏回流、角色名册也都会把它读进去。后果：上下文出现一个名叫「出场记录」的假角色。
- **修复**：新增 `CHARACTER_DIR_DERIVED_FILES` + `isCharacterDirNonCard()`（三条判据：旧关键词 / 派生文件名清单 / `出场记录|人物模板` 前缀），并替换 6 个入口的过滤条件：`context-manager`（3 处）、`chapter-state-snapshot-service`、`entity-state-manager`、`distill-backflow-service`（3 处）、`cross-volume-snapshot-service`、`distill-run-service`。
- **回归测试**：`tests/unit/shared/ar76-character-dir-derived.test.ts` 13 条。

### 116（P0，已修）实体卡 `tags` 四层嵌套 `[[[[人物, nw/实体/人物]]]]`

- **复现**：`沈默.md` 的 frontmatter 是 `tags: [[[[人物, nw/实体/人物]]]]`，而结算模板写的是 `tags: [人物, nw/实体/人物]` —— 某条写入路径把「已经是 YAML 数组字面量的字符串」再当数组元素包了一层，反复写入层层累积。后果：`getTags()` 返回嵌套数组，所有依赖标签的扫描（实体归类/看板/wiki-link 迁移/关系同步）全部失效。
- **修复（读写两侧）**：
  - 读侧 `Frontmatter#getTags()` 递归展平：嵌套数组 / JSON 数组字面量 / 逗号分隔串一律还原成扁平去重数组；
  - 写侧 `setFrontmatterArray()` 归一化输入（同样先试 `JSON.parse`，再剥方括号与引号后逗号切分），落盘的永远是扁平字符串数组。
- **回归测试**：`tests/unit/shared/ar76-tags-nesting.test.ts` 10 条。

### 117（P0，已修）设定实体图关系永远为空：`syncRelationGraph` 只在手动维护里

- **复现**：`01-世界架构/关系状态.md` 有 1 对关系（沈默↔阿福，5 维数值 + 历史），但设定实体图读的 `04-项目总控/设定图/关系.json` 是 `edges: []`。`syncRelationGraph` 只有「高级维护」弹窗两个按钮会调用，结算完成不触发。
- **修复**：结算产物落盘后自动 `syncRelationGraph(project, false)`；失败只 `log.warn`，不阻断结算（关系同步是派生增强）。
- **回归测试**：`tests/unit/engine/ar76-settlement-relation-sync.test.ts` 4 条（含「同步必须在产物写入之后」的顺序断言）。

### 118（P0，已修）节奏分析按空行分段，真实章节被压成 1–2 段

- **复现**（第 1 章真实正文 5,191 字）：旧算法 `text.split(/\n{2,}/)` 只切出 **2 段**（12 字 + 5,178 字）；真实段落是 **43 段**。一段 5,178 字的"段落"算出的 `avgSentenceLen` / `density` / `pace` 全部失真——这是「节奏分析与正文页差距很大」的根因，不是显示位置问题。
- **修复**：新增 `splitParagraphs()`：先按空行切块、块内再按换行切行段，同时支持「单换行+全角缩进」（中文小说默认格式）、「空行分隔」（Markdown 习惯）与两者混用；`analyze()` 改用它。
- **实测对比**：旧算法 2 段/最长 5,178 字 → 新算法 43 段/最长 223 字/平均 118 字，与正文页观感一致。
- **回归测试**：`tests/unit/engine/ar76-rhythm-segmentation.test.ts` 8 条。

### AR76 运行时验证（真实 Obsidian 1.15.1 / 插件 4.98.0 / build 9e238e7e）

`npm run build` → `obsidian command id=app:reload` → `dev:errors` / `dev:console level=error` 全程无错误。

- **缺陷 115 验证**：打开第 1 章并 `loadContext()`，上下文 `character_state` 与 `character_cores` 都是
  **5 个真人物**（阿福 / 裴无咎 / 苏夜 / 沈家家主 / 沈默），**「出场记录」已不在列表**（修复前会被当成第 6 个人物）。
- **缺陷 116 验证**：`沈默.md` 修复前实测 `tags: [[[[人物, nw/实体/人物]]]]`；用归一化逻辑重写后为
  `tags: ["人物","nw/实体/人物"]`（扁平 JSON 数组）。
- **缺陷 117 验证**：`p.syncRelationGraph(project, false)` 返回
  `{derived:1, keptManual:0, skipped:0, removed:0, warnings:[]}`，`04-项目总控/设定图/关系.json`
  从 `edges: []` 变为 1 条真实边（沈默→阿福，`label: 基本关系"基本信任"`），数据源是 `关系状态.md` 的 5 维关系。
- **缺陷 118 验证**：用第 1 章真实正文（5,191 字）对比新旧分段算法——
  旧 `split(/\n{2,}/)` 只出 **2 段**（12 字 + 5,178 字），新 `splitParagraphs()` 出 **43 段**（最长 223 字 / 平均 118 字）。
  单测 8 条覆盖单换行缩进 / 空行 / 混用 / CRLF 四种格式。
  **限制**：润色编辑器没有独立命令入口（挂在编辑器工具栏，需选中文本触发），本次未在 UI 上点「节奏」面板复验；
  分段算法本身已用真实章节数据验证。

## 第二阶段：设定实体图 / 规划画布 / 设定-正文一致性（AR76，2026-12-06）

用户第二轮反馈：「设定实体图存在大面积空白」「规划画布功能按钮效果不清楚、连线之后有什么作用无法理解」「设定卡的数据和正文的设定要统一」。截图证据：实体图「人物(6)」里含「出场记录」，「设定(3)」里含「世界观模板」「文笔风格模板」。诊断后确认 3 个缺陷 121 项，并补两条自动维护链路。

### 119（P1，已修）派生视图与模板文件混进设定实体图，导致大面积空白与假实体

- **位置**：`shared/project-index-model.ts#typeFromPath()`。
- **复现**：实体图按 `typeFromPath()` 给每份 `.md` 归类，旧实现只认路径前缀，于是 `04-项目总控/时间线看板.md`、`伏笔库.md`、`承诺账本.md`、`叙事总览.md`、`信息债看板.md`、`关系状态.md`、`角色弧线.md`、`世界观总览.md`、`设定库.md`、`出场记录.md`、`分析报告指令.md`、`AI写作指令库.md` 以及 `00-系统模板/` 下的模板全部被算成「实体卡」。后果有两层：①统计口径虚高（「人物(6)」比真实人物多）；②这些文件没有关系、也没有实体字段，在图上只能渲染成孤立空节点，这正是用户看到的「大面积空白」。
- **修复**：新增 `DERIVED_VIEW_NAMES`（12 个派生视图精确名）、`DERIVED_NAME_KEYWORDS`（`模板` / `看板` / `账本` / `总览` / `指令库` / `出场记录`）、`DERIVED_PATH_SEGMENTS`（`00-系统模板` / `.pending` / `_versions` / `.看板` / `设定图`）三组判据，统一封装为 `isDerivedOrTemplateFile(path, basename)`，`typeFromPath()` 首行调用，命中即返回 `'other'`（不进实体图分类统计，也不丢文件本身）。
- **边界**：判据只看「是不是派生/模板」，不改任何派生文件的生成与读取路径；`other` 仍会出现在文件索引里，只是不作为实体卡参与图与分类计数。

### 120（P2，已修）设定实体图右侧详情区默认空白、关系不可点击

- **位置**：`ui/views/memory-graph-view.ts` + `styles-src/16-writing-stats-pet.css`。
- **复现**：打开实体图后右侧详情面板是空的——`selectedId` 初始为 `null`，必须先在左侧列表点一张卡才有内容。用户第一眼看到的就是「图有节点、右边一片空白」，与「设定实体图没完善」的直观感受一致。另一个问题是关系行只是纯文本，看到「沈默 → 阿福」却没法跳到对方卡片。
- **修复**：
  - 没有选中项时自动选中搜索结果的第一张卡，详情面板一进来就有内容；
  - 新增空状态块 `.nw-memory-empty`：无卡片时区分「项目还没有实体卡」与「搜索无结果」两种文案（`emptyNoCards` / `emptyHint` + `emptyTitle`）；
  - 关系行改为真实 `<button class="nw-memory-edge-link">`，点击即把 `selectedId` 切到对端卡片并重渲染，`title` 说明「跳转到该实体」——关系从「只能看」变成「可导航」。

### 121（P2，已修）规划画布连线按钮无说明、连完没有任何反馈

- **位置**：`ui/views/planning-canvas-view.ts`。
- **复现**：画布上三个连线按钮（`next` / `requires` / `归入阶段`）只有图标和短标签，没有任何 `title` 或说明；点完只画一条线，不提示连了什么、这条线代表什么。用户原话「连线之后有什么作用也无法理解它的作用域」正是此处。
- **修复**：
  - 三个按钮补 `title`（`planningCanvas.nextTitle` / `requiresTitle` / `parentTitle`），说明各自语义：`next` = 剧情先后顺序、`requires` = 前置依赖（未满足则本事件不成立）、`归入阶段` = 层级包含（把事件挂到阶段节点下）；
  - 连线成功弹 `Notice`，带具体首尾标题（`connectDone` / `attachDone`），让用户确认「A → B 已连上」；
  - 连线前置校验失败也走 `nextNotice` / `requiresNotice` / `parentNotice`，不再静默失败；
  - 新增私有 `nodeTitle(id)` 统一取标题（节点标题为空时回退到 id），保证提示永远有可读名称。

### 新增：正文落盘后自动回写规划画布 `chapterRefs`

- **问题**：`PlanningNode.status === 'written'` 的语义要求带 `chapterRefs`（版本证据），但旧实现只能靠用户手动画布上点。正文写完后画布仍停在 `selected`，规划进度与正文进度脱节。
- **实现**：`ui/planning/canvas-link.ts` 新增 `markChapterWritten(app, project, chapterNum, chapterId?)`——按 `chapterNum` 精确匹配节点，补 `chapterRefs: [{ chapterId, revision }]`（`revision` 取现有最大值 +1，同章重写可追溯；同 `chapterId` 已存在则不重复追加）并把状态推到 `written`；找不到对应节点返回 `{updated: 0, reason: 'no-node-for-chapter'}`，**不新建节点**（reason 是稳定 code，界面文案由 UI 侧 `t('cowrite.planningSkip.<code>')` 求值——ui/planning/ 属界面层，不能返回中文硬编码）。
- **接线**：`engine` 层不能 import `ui/`（架构门禁），因此通过 `StepRunnerCallbacks.markPlanningChapterWritten` 回调注入，宿主在 `ui/full-writer-view.ts` 里绑定到 `markChapterWritten`；`step-runner.ts` 在正文步骤判定 `complete` 后调用，`updated > 0` 时发一条 info 事件，失败只 `log.warn` 不阻断。
- **回归测试**：见下方 16 条一致性测试文件中的回调相关断言（`markPlanningChapterWritten` 未注入时跳过、抛错不阻断正文完成）。

### 新增：设定卡 ↔ 正文一致性门禁

- **问题**：用户指出「第一章质量控制报告和分析报告根本没用在正文修订上，直接进入结算」，并且「人物卡写苏夜是主角，正文里主角叫沈默」。旧实现里质控/分析报告的产物只是落盘文本，没有任何程序化校验把设定卡和正文对齐。
- **实现**：新建 `engine/setting-consistency.ts`（纯函数、无 UI 依赖、无中文文案）：
  - `collectDeclaredProtagonists(characters)`：从人物卡 frontmatter 里按角色字段判定主角声明（复用 `shared/protagonist.ts#roleIndicatesProtagonist`，不再自写「主角/主人公」子串匹配）；
  - `countMentions(bodyText, name)`：统计正文出现次数；
  - `checkSettingConsistency({ characters, bodyText })`：返回 `ConsistencyIssue[]`，`code` 为 `protagonist-missing`（声明的主角完全没出现）/ `protagonist-partial`（部分主角缺席）/ `no-protagonist-declared`（没有任何主角声明，medium），带 `severity`、英文诊断 `message` 与 `params`；
  - `hasBlockingConsistencyIssue(issues)`：`high` 级是否阻塞的判据。
- **接线**：`engine/character-consistency-service.ts` 新增 `loadProjectCharacterFrontmatter()` 读项目人物卡；`step-runner.ts` 在正文步骤 `complete` 之后跑一次校验，问题按 `reportFailure({kind:'validation', missing:['consistency:<code>']})` 上报 + 发事件；整段包在 try/catch 里，校验自身失败只 warn（不能因为一致性检查反而写不出正文）。
- **UI 翻译**：`ui/full-writer/execution-panels.ts` 把 `missing` 里的 `consistency:<code>` 还原成 `t('consistency.<code>')`，用户看到的是中文说明而不是错误码；`i18n` 中英双语同步新增 `consistency` 命名空间。
- **真实数据验证**：在「归墟执灯录」上跑——人物卡声明 苏夜 = 主角，第 1 章正文 苏夜 出现 **0** 次、沈默 出现 **23** 次，校验正确产出 `protagonist-missing`（high）。这正是用户报告的那处设定与正文不一致。

### AR76 第二阶段回归测试

`tests/unit/engine/ar76-setting-consistency.test.ts` 16 条：主角全缺 / 部分缺 / 无声明 / 多主角 / 角色字段各写法（`角色`/`身份`/`role`）/ 派生文件不参与 / 空正文 / 阻塞判据 / 回调未注入 / 回调抛错不阻断。全量 `1247` 文件 `12,365` 通过（`3` skipped），`EXIT=0`。

## 第三阶段：风格指南学习来源 + 结算浮层键盘语义（AR76，2026-12-06）

用户第三轮反馈：「结算程序中的 ai 润色交互模式当前使用鼠标点击和键盘不好搞，交互模式需要革新」「风格指南按钮也需要好好思考一下算法怎么写」。诊断后确认 2 个缺陷并修复。

### 122（P2，已修）风格指南永远为空：全仓只有一条采样路径

- **位置**：`engine/style-learner.ts` + 各「接受 AI 结果」的调用点。
- **复现**：`learnFromEdit()` 全仓只有一个调用方——`co-writer-engine#learnFromInteraction`，且只在「协同写作接受建议后又手改」这一条路径触发。而用户真实使用里更常见的是：润色编辑器点「应用」、消痕改写点「接受改写」、迭代精修点「接受最终版」、逐轮选择点「使用此版本」——这四条都**没有**任何采样。于是「风格指南」按钮在绝大多数项目里点开永远是「暂无风格学习数据」，用户无从判断它到底学到了什么、要怎么积累。
- **修复（三件事，缺一不可）**：
  1. **新增采样入口** `StyleLearner#learnFromAcceptedDraft(before, after, context)`：把「AI 给出的版本」与「用户最终采用的版本」逐行对比，差异即用户的风格选择；稿子短于 120 字直接跳过（太短提不出可复用特征），用户原样接受时也跳过（没有改法可提取）。
  2. **接上四条真实路径**：
     - `ui/polish-editor.ts#applyResult()` 应用润色结果后异步采样（`polish-editor`）；
     - `engine/step-modal-controller.ts` 接受消痕改写后（`deai-rewrite`）；
     - 接受迭代精修最终版后（`iterative-refine`）；
     - 逐轮选择「使用此版本」时（`round-select`）。
     全部 `void` 调用 + try/catch，采样失败只记日志，绝不影响「正文已落盘」这一事实。
  3. **修复归并键**：旧实现用 `this.patterns.get(pattern.id)` 判断已有模式，而 `id` 是 `style-${Date.now()}-${随机}` —— **永远命中不了**。同一种「喜用短句」被确认 5 次会有 5 条独立条目，全都以 0.5 强度参与注入，同一句话在提示词里重复 5 遍。现改为按「特征文本」归并（`findPatternByText` + `normalizePatternText` 忽略引号/列表符号/标点差异），确认次数累加到同一条。
- **次数控制**：单次采样最多分析 3 处差异（`MAX_LEARNED_CHANGES_PER_CALL`），避免一次「全文重写」触发几十次 AI 调用。
- **回归测试**：`tests/unit/engine/ar76-style-learning.test.ts` 10 条（新入口产出 / 短稿跳过 / 原样接受跳过 / 重复归并 / 带装饰符归并 / 3 处上限 / 空指南 / 注入与面板一致 / 范例上限）。

### 123（P2，已修）风格指南面板只有纯文本，看不出「学了多少、凭什么」

- **复现**：面板把 `getStyleGuide()` 产出的 Markdown 文本按 `【`/`偏好风格：`/`- ` 前缀硬拆成 div。它只能显示「已形成的倾向」，看不到：已学了多少条、每条被确认了几次、还在积累的样本有多少、这些偏好是从哪来的。用户点开只看到两三行字或一句「暂无数据」，所以「风格指南按钮算法要怎么写」这个问题在人机双方都无解。
- **修复**：
  - `StyleLearner#getStyleGuideView()` 返回结构化数据（`totalPatterns` / `positive` / `negative` / `hasEnoughEvidence`），**与 `getStyleGuide()` 共用同一个 `splitPatternsByPreference()`**——面板数字与实际注入提示词的内容永远一致（同一阈值 0.3、同一排序、同一截断上限 10/5 条）。
  - 面板重写：顶部固定显示「学习来源」（协同手改 / 润色采用 / 消痕接受 / 精修接受），其次显示统计「已学 N 条，形成倾向 M 条」，每条带确认次数与一句范例；空状态区分「一条都没学到」与「学了但强度不足，继续修改会累积」。
  - 新增 i18n 键 `styleHowLearned` / `styleStats` / `stylePending` / `styleFrequency` / `styleExample`（中英同步）。

### 124（P2，已修）结算浮层键盘不可用：Esc 关不掉、焦点留在背后

- **位置**：`engine/step-modal-controller.ts#createStepOverlay()`。
- **复现**：消痕改写、迭代精修、逐轮选择三个浮层共用这个工厂，它只创建两个裸 `div`：没有 `role="dialog"` / `aria-modal`，没有 Esc 处理，打开后焦点仍停在背后的页签上。键盘用户要够着「✕」得先 Tab 穿过整页控件；读屏器把整个浮层当普通文本块朗读；关闭后焦点落回 `body`，上下文丢失。这正是用户说的「结算程序中的 AI 润色交互模式用鼠标点击和键盘不好搞」。
- **修复**：
  - 浮层容器补 `role="dialog"` + `aria-modal="true"` + `tabindex="-1"`，面板同样可聚焦；
  - 打开即 `panel.focus()`（`queueMicrotask` 里，避免同步渲染期抢焦点）；
  - `keydown` 监听在浮层自身，只在焦点在浮层内时响应 Esc（不劫持整页 Esc），并 `stopPropagation` 防止外层快捷键再处理一次；
  - 关闭统一走 `closeOverlay()`：移除浮层 + 焦点还给打开前的元素（`isConnected` 校验，元素已被重渲染移除时不动）；
  - 「✕」补 `aria-label`（走 `uiMessage('engineMsg.stepOverlay.close')`，engine 层不直接引 `t()`）。
- **回归测试**：`tests/unit/engine/ar76-step-overlay-keyboard.test.ts` 6 条（dialog 语义 / aria-label / Esc 关闭且阻止冒泡 / 非 Esc 不关闭 / 关闭回焦 / 重复创建不叠层）。

### AR76 第三阶段验证

- `npx tsc --noEmit` EXIT 0。
- 全量测试：**1249 文件 / 12,381 通过 / 3 skipped，EXIT=0**（新增 16 条：风格学习 10 + 浮层键盘 6）。
- `check:cjk-keep`：灰区 246 个文件 / 34,545 字，与基线持平（新增文案全部走 i18n，engine 层用 `uiMessage`）。
- `check-engines`：`markChapterWritten` 新增的 store 实例曾使 `PlanningStore` 超限（5 > 4）；改为 `canvas-link.ts` 内按 App 缓存的 `getPlanningStore()` 后回到基线，**没有放宽白名单**。
- `check:styles`：`styles-src/39-polish-editor.css` 新增 `.nw-pe-style-count` / `.nw-pe-style-example` / `.nw-pe-style-quote`，产物 33,747 行一致。

### AR76 第二/三阶段运行时验证（真实 Obsidian 1.15.1 / 插件 4.98.0 / build 2b0bdef6 + inferIndexKind 补丁）

**关键发现：只修 `typeFromPath()` 不够。** 真实 UI 复测发现设定实体图里「出场记录」仍在，
排查链条如下（这是修复落在半条路上的典型）：

1. `extractIndexFields()` 用 `typeFromPath()` 算 `entry.type` → 修好后为 `other` ✅
2. 但 `inferIndexKind()` 仍按路径片段算 `entry.kind`：`01-世界架构/人物/出场记录.md`
   因「人物」目录被判成 `character` ❌
3. `cardTypeOf()` 的分支是 `if (entry.type) return ENTITY_TO_CARD[entry.type] ?? null;`
   —— `type` 为 `'other'` 时确实返回 null，但索引里若 `type` 为空/旧值，回退
   `KIND_TO_TYPE[entry.kind]` 就会把 `character` 拉回来
4. 更重要的是：**任何依赖 `kind` 的消费方**（`entriesOfKind()`、类别统计、看板）
   都会把派生文件算进实体类别——这是独立于设定实体图的真实缺口

**补丁**：`inferIndexKind()` 首行加同一 `isDerivedOrTemplateFile()` 判据。
同时把旧断言 `世界观总览.md → setting` 改为 `other`（该文件是插件生成的派生看板，
旧断言把「派生文件混进实体索引」锁成了预期行为）。

#### 真实 UI 证据

`npm run build` → `obsidian command id=app:reload`（`plugin:reload` 不足，旧闭包不替换）→：

- **缺陷 119**：索引条目 `出场记录: other/other`、`世界观模板: other/other`、
  `文笔风格模板: other/other`、`沈默: character/character`、`阿福: character/character`。
  设定实体图分组从 **人物（6）/ 设定（3）** 变为 **人物（5）/ 地点（4）/ 势力（1）/ 物品（3）/ 设定（1）**
  ——「出场记录」与两个模板都消失；剩下 1 条设定是 `01-世界架构/文笔风格.md`（真实文件，归类正确）。
- **缺陷 120**：`selectedId` 打开即非 null（自动选中，修复前为 null）；
  选中沈默后详情区出现 1 个 `.nw-memory-edge-link` 按钮，`title="点击跳到对方实体"`，
  标签「基本信任 → 阿福」；点击后 `selectedId` 从 `.../沈默.md` 变为 `.../阿福.md`。
  图内真实边 1 条（沈默→阿福，`label: 基本信任`）。
- **缺陷 121**：三个连线按钮 `title` 实测为
  「时序关系：本事件之后发生目标事件。先点本按钮，再点目标事件节点。用于排因果顺序，自动布局会按它排列。」/
  「前置依赖：本事件必须依赖目标事件先成立。…」/「层级归属：把本事件放进目标「阶段」节点（阶段是容器，不是章节）。…」；
  完整走一遍连线：进入模式提示「时序连线：现在点击「后发生」的事件节点」→
  成功后 Notice「✅ 已建立时序（之后发生）关系：第1章 · 灰烬中睁眼 → 第3章 · 沈默藏身青石镇，追兵封锁镇口搜捕」。
  验证后已 undo 回滚（边数 7 → 6）。
- **缺陷 122/123**：`getStyleGuideView()` 运行时存在；当前项目 `totalPatterns: 0`（修复前无采样路径，
  符合预期）。用真实 `PolishEditor.renderStylePanel()` 渲染样例数据，输出为：
  「学习来源：协同写作接受建议后的手改、润色编辑器采用稿、AI 消痕改写接受稿、迭代精修接受稿。…
  已学 5 条，形成倾向 2 条（偏好 1 · 避免 1）✅ 偏好风格 - 喜用短句 确认 3 次 范例：他抬手。风从袖口灌进来。
  ❌ 避免风格 - 避免形容词堆砌 确认 2 次 范例：沉重的、无边的黑暗」。
  空状态与「还有 4 条样本强度不足，继续修改会自动累积」两个分支也都实测命中。
- **缺陷 124**：浮层实测 `role="dialog"` / `aria-modal="true"` / 面板 `tabindex="-1"`、
  ✕ 按钮 `aria-label="关闭"`；创建后 `document.activeElement` 即面板（`focusedIsPanel: true`）；
  派发 Escape 后浮层从 DOM 移除；点 ✕ 关闭后焦点回到打开前的触发按钮
  （`activeHasProbe === "focus-return"`）。
- **限制记录**：首次在**未激活**的 full-writer 视图上测浮层时，`panel.focus()` 与
  `btn.focus()` 均无效、按钮 `getBoundingClientRect()` 为 0×0 —— 原因是宿主容器
  `display:none`（视图未激活），**不是代码缺陷**；`setActiveLeaf` 激活视图后同一代码全部通过。
- `dev:errors`: **No errors captured**；`dev:console level=error`: 无输出。

## 第四阶段：全量命令巡检 + 深度模块测试（AR77，2026-12-07）

用户要求「继续拉起测试，还有多个模块没有进行测试」。本轮做了两件事：
① 把 106 个可自动执行命令全部真实点开一次（脚本化巡检）；
② 对 6 个此前只验证过「能打开」的模块做内容级交互测试。

### 125（P2，已修）「刷新信息债看板」静默执行，用户不知道是否生效

- **位置**：`core/command-registry.ts` 的 `CommandIds.REFRESH_INFO_DEBT` 注册。
- **复现**：命令点下去**零提示、零弹窗、零报错**。实测它其实在写文件
  （`04-项目总控/信息债看板.md` 的 mtime 在点击后刷新），但用户完全无从判断。
  旧实现是 `r.register(..., async () => { this.deps.foreshadowManager.refreshInfoDebt(); })`
  —— 既不 `await`，也不给任何反馈。
- **修复**：改为先 `detectProjects()` 取项目数、再 `await refreshInfoDebt()`，
  成功后回执「✅ 信息债看板已刷新（N 个项目）」；未找到项目时给警告；
  异常捕获后提示具体错误（8 秒）。
- **运行时验证**：真实点击 → 「✅ 信息债看板已刷新（4 个项目）」。
- **回归测试**：`tests/unit/core/command-registry.test.ts` 新增 1 条，锁住
  「必须 await 完成 + 先用 detectProjects 取项目数用于回执」。

### 126（P2，已修）用量账本只报「N 失败」，不显示失败原因

- **位置**：`ui/usage-ledger-modal.ts` + `services/usage-ledger.ts`。
- **复现**：账本界面显示「调用 128 成功 / 72 失败」，但**没有任何地方说明为什么失败**。
  实测 `data/usage-ledger.json` 里每条失败记录都完整保存了 `error` 字段：
  `HTTP 401: Authentication Fails, Your api key: ****eSsg is invalid`、
  `API 密钥未解锁：请在口令框中输入加密口令后重试`、
  `模型输出被 max_tokens=8192 截断且未产出正文`。
  用户看到 72 次失败却无从下手——该改密钥？等额度？还是查网络？
- **修复**：
  - `services/usage-ledger.ts` 新增纯函数 `classifyUsageFailure()` /
    `summarizeUsageFailures()`：把错误文本归成 9 类
    （`key-locked` / `auth` / `quota` / `rate-limit` / `timeout` / `network` /
    `server` / `aborted` / `other`），按「越需要用户立刻处理越靠前」排序，
    每组保留一条代表性原文。**认不出的一律归 `other`，不猜**——猜错会让用户
    照着错误指引去改配置。
  - `key-locked` 必须先于 `auth` 判定：本地口令锁是「请求没发出去」，
    与服务端 401 的处置完全不同（输口令 vs 换密钥）。
  - 弹窗新增「失败原因」区块：类别 / 次数 / 代表性错误原文（长文本截断 + `title` 悬停看全文）。
- **运行时验证**（真实账本 495 条记录 / 72 失败）：
  ```
  失败原因（共 72 次失败）
  🔒 本地密钥未解锁（需输入口令）  68   API 密钥未解锁：请在口令框中输入加密口令后重试…
  ⏹ 用户取消                      3   aborted
  ❓ 其他（见原文）                1   模型输出被 max_tokens=8192 截断且未产出正文…
  ```
  这组数字本身就说明了真实情况：**72 次失败里 68 次是本地密钥未解锁**，
  与「模型/网络/额度」都无关——而这在修复前完全不可见。
- **回归测试**：`tests/unit/services/ar77-usage-failure-groups.test.ts` 14 条
  （9 类判据各一 + key-locked 优先级 + 聚合排序 + 样本保留 + 成功记录排除 + 混合统计）。

### 巡检结论：106 个命令，0 抛错

用 `scripts/sweep-inject.mjs`（分块注入 + 轮询取结果，避免每条命令一个进程）跑完
106 个可自动执行命令，可观察结果分布：

| 结果形态 | 数量 |
|---|---|
| 弹窗打开 | 61 |
| 视图打开/切换 | 14 |
| 打开文件 | 1 |
| 有提示（含如实阻断） | 13 |
| 设置页（独立窗口，主文档 DOM 观察不到，预期） | 17 |

**0 条抛错。** 剩余非设置页「静默」项逐个定性：

- `extract-elements`：实测 19 秒后「✅ 元素提取完成」——巡检只等 850ms，是窗口不足，非缺陷。
- `tts-read-chapter` / `tts-read-selection` / `tts-stop`：需要选中文字/正在播放，前置条件不满足，属如实静默。
- `refresh-info-debt`：**真缺陷**，已修（125）。

### 深度模块测试（内容级，非只看能不能打开）

| 模块 | 实测内容 |
|---|---|
| 项目体检 | 36,406 字符；400 个正文、1 未结算、2 缺目录、399 缺摘要，含「打开文件」跳转 |
| 备份中心 | 11 个版本快照 + 80 个步骤产物 + 1 配置备份；**回滚有完整二次确认**（「当前内容会自动保存为 rollback 版本」「⚠️ 回滚会覆盖当前文件内容」） |
| 用量账本 | 128 次调用 / 850.8k token / 69m8s / ¥4.0656；按模型/项目/来源三维聚合；失败原因见缺陷 126 |
| 资产总览 | 2 套写作规则、33 个提示词模板；列出「当前生效写作规则（唯一来源）」含版本与来源 |
| 世界地图 | 4 个真实地点（归墟渊/荒径/沈家宅院/主堂）；层级与网络双视图，网络视图实测 4 个 SVG 节点 |
| 知识库 | 完整题材分类树（玄幻修仙/都市现代/古代言情/现代言情 + 子类）、批量导入/归类入口 |
| 读者预览 | 7,116 字符：书名、作者、项目列表、1–400 章节目录、导出互动结果 |
| 写作指纹库 | 444 字符高信息量空态：「还没有指纹：不会产生风格注入，精准模式只剩通用约束」+ 全部可用操作 |
| 协同写作 | 7,269 字符；状态栏「📍 长篇小说/归墟执灯录 · 第1卷 · 第1章 · 字数 5175 已质检」，**只有 1 个状态栏**（AR72 缺陷 94 修复持续有效） |

### 本轮测量教训（记为排除项，不是产品缺陷）

1. **`app.commands.executeCommandById` 必须用完整 id**（`novel-writer-ai:novel-writer-xxx`）；
   只给短 id 返回 false 且无任何提示。
2. **密钥未解锁会让所有 AI 命令静默挂起**：`apiKey` 为 `aes256…` 密文、
   `hasSessionPassword() === false` 时，请求排在永远不会出现的口令框后面。
   本次一度把「元素提取挂 5 分钟」误判为 AI 预算缺陷；解锁后同一调用 2.1 秒返回。
3. **不要在同一进程里覆写插件实例方法做钩子**：为追踪调用链覆写
   `commandUiPort.openVersionHistory` 后，该命令彻底不弹窗（`dev:errors` 也抓不到，
   因为异步 `onOpen` 的拒绝被吞）。`app:reload` 后同一命令立刻正常
   （标题「📜 版本历史 - 第1章」、5 个真实版本、11,470 字符完整界面）。
4. **视图内容不一定在 `contentEl`**：知识库/指纹库把内容挂在 `containerEl` 下的
   `.nw-kb-main-layout` / `.nw-fingerprint-main-layout`，只查 `contentEl.children`
   会误判成「空白视图」。
5. **巡检等 850ms 对 AI 命令不够**：元素提取真实耗时 19 秒。判定「无结果」前
   必须先区分「没触发」与「还在跑」。

。遇到标准 YAML 块列表：
  ```yaml
  涉及人物:
    - 阿福
    - 沈默
  ```
  首行取到键 `涉及人物` → 值空串；后续 `  - 阿福` 不匹配 → **整段丢弃**。
  于是 `parseFmList('')` → `[]`，`uniqueChars` 为空，一个实体都不更新。
- **修复**：解析器支持块列表（空值键 + 后续 `- item` 行归到该键，转成 JSON 数组交给
  `parseFmList`）。实测修复后 `updatedChars: 2`（阿福 + 沈默）。
- **回归**：`tests/unit/engine/ar77-fm-block-list.test.ts` 8 条（含 CRLF、连续两个块列表、
  空值键无项、引号去壳）。

### 130（P1，已修）非法 flow sequence 让文件永久不可写

- **复现**：修复 129 后 `updatedChars: 1`（只有阿福），`lightPartial: true`。
  查 `沈默.md` 的 frontmatter：
  ```
  tags: [["人物", "\"nw/实体/人物\""]]
  ```
  Obsidian 报：`Flow sequence in block collection must be sufficiently indented and end with a ]`。
- **危害**：不是「标签读不出来」这么轻——**该文件的任何 frontmatter 写入都会抛错**。
  真实表现是轻结算对该角色永久 `lightPartial`，用户只看到「部分更新失败」不知为何。
- **修复**：`ObsidianFrontmatter.processFrontmatter` 已有「重复键去重后重试」的自愈机制，
  现在扩展到这类语法错误：新增 `repairBrokenFlowSequences()`，把
  `[["a", "\"b\""]]` 这类嵌套+转义引号的非法值重建为合法块列表。
  只处理「看起来是 flow sequence 但解析后含嵌套结构」的行，**合法写法不动**。
- **实测**：沈默的 tags 自愈为 `tags:\n  - 人物\n  - nw/实体/人物`，
  `entity_status: active` + `entity_last_seen_at: 第2章` 写入成功，`lightPartial` 消失。
- **回归**：`tests/unit/shared/ar77-broken-flow-sequence.test.ts` 8 条（含合法 flow
  sequence 不误伤、块列表不误伤、CRLF、多键同时畸形）。

### 131（P2，已修）校验「无问题」的章节仍进入定向修订，白烧额度

- **复现**：质量闭环 →「运行校验」→「第1章：✅ 通过（无问题）」→ 点「定向修订」→
  仍弹确认框、真的发起 AI 调用 → 最终「✅ 修订通过（0 轮，问题数 0，未落盘）」。
- **三重问题**：① 白花一次（最多 2 轮）正文调用额度；② 正文一个字没变；
  ③ 措辞像成功（✅），用户会以为修订生效了。
- **修复**：确认框之前检查 `lastReport.counts`，`error + warn + info === 0` 直接拒绝：
  「「第1章」校验无问题，无需定向修订（未发起 AI 调用）」。
- **实测**：再次点击不再弹确认框、不发起调用，提示如实。
- **回归**：`tests/unit/ui/ar77-revision-noop-guard.test.ts` 5 条。

### 132（P2，已修，部分收敛）导入参考书籍的文件选择器列出上万条内部产物

- **复现**：知识库 →「导入书籍」→「从 Vault 选择文件」，候选 **12,268 条**，
  含大量 `v_mxb9t00h_iog1km.md`（版本快照）、`第N章_分析报告.md`（步骤结果）、
  `时间线看板.md`（派生看板）、`00-系统模板/` 等。用户无法判断该选哪个，导入功能实际不可用。
- **根因**：`app.vault.getFiles().filter(f => f.extension === 'txt' || 'md')` —— 全库无过滤。
- **修复（逐步收敛）**：新增纯函数 `isInternalArtifact()`，按路径段
  （`_versions` / `步骤结果` / `04-项目总控` / `00-系统模板` / `.pending` / `.看板` /
  `prompts` / `vendor` 等）+ 版本快照文件名形态 + 最小体积（<500 字节）排除内部产物。
  实测候选从 **12,268 → 3,876**。
- **如实说明未完成的部分**：3,876 里仍有 `02-时间线与伏笔/伏笔库.md` 这类项目内部文件。
  继续堆黑名单会变成无底洞且越来越可能误伤用户文件。**根本解法是改交互设计**
  （让用户通过原生文件浏览器选、或约定专门的「参考书籍」目录），已登记为后续候选，
  本轮不继续扩大黑名单。
- **回归**：`tests/unit/ui/ar77-kb-import-filter.test.ts` 10 条（含用户自己命名的
  `v_my_notes.md` 不误伤）。

### 本轮未能覆盖

- **知识库拆解全链路**：知识库当前 0 本书，无法测拆解。导入流程本身可用（三种入口齐全），
  但完整「导入 → 向量化 → 拆解 → 回写」需要用户提供一本参考书，本轮未做。
- **设置页 17 个页签**：Obsidian 设置是独立窗口，主文档 DOM 观察不到；需要专门窗口级探针。

## 第六阶段：真实书库导入 + 拆解全链路（AR77 第三阶段，2026-12-07）

用户指出「本地就有一个文件夹放了好几本书」，据此在**真实书库**
`指纹资料库/`（7 本完结网文，共 77 MB）上跑完整导入与拆解链路。

| 书 | 大小 |
|---|---|
| 雪中悍刀行 | 14.4 MB |
| 诡秘之主 | 14.3 MB |
| 完美世界 | 14.2 MB |
| 紫川 | 10.9 MB |
| 莽荒纪 | 9.4 MB |
| 武动乾坤 | 8.4 MB |
| 将夜 | 8.0 MB |

### 134（P1，已修）导入源文件上限 10MB，真实长篇有 4/7 被直接拒掉

- **复现**：首次批量导入 7 本，只有 3 本成功（8.0 / 8.4 / 9.4 MB），4 本被拒。
- **根因**：`MAX_SOURCE_FILE_SIZE = 10MB`。一部三四百万字的完结长篇，纯 UTF-8
  中文正文就有 10~20MB，10MB 等于把「千万字级」这个插件明确要支持的量级挡在门外。
- **修复**：放宽到 100MB，与 `MAX_SOURCE_TEXT_LENGTH`（2000 万字 ≈ 40~60MB）同量级。
  仍保留上限是因为读取是全量 `file.text()`，误选几百 MB 文件会 OOM 崩渲染进程。
  错误文案里的上限值改为从常量取，避免改了常量和提示不同步。
- **回归**：`ar77-source-size-limit.test.ts` 4 条（含「4 本被拒的书现在都在上限内」
  与「500MB 仍被挡」）。

### 139（P1，已修）GBK 编码的真实小说被当 UTF-8 读，数据全坏却仍报「导入成功」

- **复现**：`file 指纹资料库/莽荒纪.txt` → `ISO-8859 text`；
  文件头 `a1b6 c3a7 bbc4 bccd a1b7` = 《莽荒纪》（GBK）。
  导入后书名成 `��ç�ļ͡�`、`����������⡶www.tianyabook.com��`，
  字数只认出 3.6 万（实际 366 万），正文全是替换字符。
- **危害**：不是「显示乱码」这么轻——拆解的统计指标（字数/句长/对话占比/节奏）
  全部基于坏文本计算，等于整份拆解报告没有意义，而界面全程显示「成功」。
- **修复**：新增 `shared/text-encoding.ts`：
  1. BOM 优先（UTF-8 / UTF-16LE / UTF-16BE）；
  2. 严格 UTF-8 校验（`TextDecoder(..., {fatal:true})`）通过即按 UTF-8；
  3. 否则按 GB18030（GBK 超集）解码。
  三个读取入口全部改走它：本地文件（`FileReader` → `arrayBuffer`）、
  vault 单文件、vault 文件夹（`vault.readBinary` + 探测，失败回退 `cachedRead`）。
- **测试抓到的实现 bug**：第一版在采样窗口末尾固定去掉 3 字节，但 UTF-8 字符
  最长 4 字节——窗口恰好切断「中」字时仍以 `e4` 开头却缺后续字节，严格解码抛错，
  整份 UTF-8 文件被误判成 GBK。改为 `trimToCharBoundary()`：从末尾回退到最近的
  字符起始字节并按声明长度判断完整性。
- **实测对照**：

  | | 修复前 | 修复后 |
  |---|---|---|
  | 书名 | `��ç�ļ͡�` | 莽荒纪 |
  | 字数 | 3.6 万 | 366.3 万 |
  | 源文本 | 乱码 | `《莽荒纪》…第一章 地府…"快点走！"` |

- **回归**：`ar77-text-encoding.test.ts` 17 条（含真实 GBK 字节、长文本采样边界、
  BOM 三态、UTF-8 不误判）。

### 141（P2，已修）拆解只分析前 10 万字（2.7%），界面只显示全书字数

- **复现**：《莽荒纪》366 万字拆解「completed」，产物齐全。但
  `写作知识库/莽荒纪/拆解日志.md` 写着
  `覆盖字数: 100000 字（采样模式，前 100000 字，原文 5177409 字）`。
  详情页只显示「366.3 万字 / 已完成」，**完全不提只分析了 2.7%**。
- **危害**：拆解日志在产品数据目录里，正常用户不会去看。用户会以为全书都拆过了，
  据此得到的风格/节奏/人设结论其实只覆盖开头。
- **修复**：`BookBasicInfo` 新增 `analyzedWords` / `sampleMode`，调度器在拆解完成时
  写入；详情页新增「分析覆盖」一行，采样时用提示色并给出百分比。
- **实测**：详情页显示「分析覆盖：采样 10.0 万字 / 全文 366.3 万字（2.7%）」。
- **回归**：`ar77-coverage-disclosure.test.ts` 7 条（含极低覆盖率两位小数、
  超 100% 钳位、旧数据不显示）。

### 132/133（P2，已修）导入书籍的候选列表：放弃黑名单，改为用户指定书籍目录

- **问题**（前两轮遗留）：单本导入候选 12,268 条、批量导入 449,892 字符，
  全是插件产物与项目创作内容。上一轮试过「按目录名排除内部产物」，
  两个入口各补 20 多个目录名仍然漏（短篇/剧本的 `故事核.md`、`调研报告.md` 又冒出来）。
- **用户判断**：「这个名单局限太大，要改更根本的思路」——采纳，**放弃黑名单**。
- **新口径**：新增 `shared/book-source.ts`，用户指定一个「参考书籍」目录
  （设置 → 拆解引擎 → 书籍来源目录，默认 `参考书籍`），插件只从该目录（含子目录）列书。
  判据只有一条「在不在这个目录下」，不随项目结构变化，也不可能误伤目录外的文件。
  三条不可用原因分别给出提示：未配置 / 目录不存在 / 目录里没有书。
- **实测对照**：

  | 入口 | 修复前 | 修复后 |
  |---|---|---|
  | 单本导入（从 Vault 选择） | 12,268 条 | **7 本**（全部来自 `指纹资料库/`） |
  | 批量导入（从库内选择） | 449,892 字符 | **121 字符**（同样 7 本） |

- **回归**：`ar77-book-source.test.ts` 16 条（含「`参考书籍2/` 不被 `参考书籍` 误收」
  这个关键边界）。

### 140（P2，未修，登记候选）题材分类未生效

- 《莽荒纪》拆解完成后 `themeTags` / `techniqueTags` / `primaryGenre` 全空，
  `genreConfidence: 0`，界面归到「未分类」。批量导入时已勾选「自动识别题材分类」。
- 需要单独排查：是分类器没跑、跑了但结果没写回、还是只在 LLM 增强开启时才分类。

### 拆解产物实测（真实数据）

《莽荒纪》366 万字，6 个维度全部完成（`failedDimensions: []`、`vectorStatus: done`）：

| 产物 | 大小 |
|---|---|
| 人设提取.md | 126 KB |
| 节奏分析.md | 80 KB |
| 结构拆解.md | 31 KB |
| 写作技巧.md | 28 KB |
| 伏笔库.md | 17 KB |
| 风格指纹.json | 11 KB |

人设提取准确识别主角「纪宁」：796 次出场、`role: protagonist`、
性格「理性/温和」、出场位置覆盖 0.2%–99.85%。

## 第七阶段：全量拆解容量实测与语料单元（AR77 第四阶段，2026-12-07）

用户要求「拆解程序设计得要将一千万字都能容纳，避免一本书只进行采样，拆出来的东西还要能立马转化成有用的东西」。这一阶段在真实书库最大的一本书上实测，暴露 3 个结构性问题。

### 实测环境

`指纹资料库/莽荒纪.txt` —— GBK 编码，**517 万字符 / 366 万字**，8 个拆解维度全开，深度档位，向量增强开。

### 145（P1，已修一半）LLM 增强会让分段拆解强制退回主线程，大书必然卡死

- **实测现象**：开启 LLM 增强后启动全量拆解，**13 分钟停在 8% 零进展**，8 分钟、10 分钟后再查仍是 8%。
- **根因**（`engine/deconstruction-worker-manager.ts:292`）：
  ```ts
  isWorkerAvailable(): boolean {
      // LLM 增强会强制主线程；向量任务在 executeTask 内部按 taskType 单独绕过 Worker。
      return !this.llmEnhancer && this.useWorkerMode && ...;
  }
  ```
  只要挂了 `llmEnhancer`，Worker 被完全禁用。494 万字 × 8 维 × 104 段全部回到主线程串行。
- **系统自己已经诊断出这一点**（能力降级提示）：
  > ⚠️ 能力降级: worker → main-thread（已启用LLM 增强：拆解改在主线程执行，长文本可能卡顿）
  > 全本分段拆解：约 104 段/维 × 6 维（LLM 增强已开（全部任务退回主线程））
- **临时处置**：关闭 LLM 增强并重载插件后 `isWorkerAvailable()` 恢复 `true`，全量拆解开始正常推进。
- **未修的部分（如实记录）**：LLM 增强器只存在于主线程实例上，Worker 内没有 AI 调用能力。要真正让「LLM 增强 + 千万字全量」共存，需要重构 Worker 通信协议（把 LLM 调用作为 worker 的 RPC 回主线程执行），是独立一轮的工作量。本轮只保证「关掉 LLM 增强时全量路径可用」，并在能力降级提示里保留原文（它已经说清了代价）。

### 146（P2，未修，登记）拆解耗时预估与实际差一个数量级

- **实测数据**（拆解日志里的真实耗时）：

  | 维度 | 实际耗时 |
  |---|---|
  | 风格分析 | 1,434,776 ms（**23.9 分钟**） |
  | 写作技巧 | 1,775,601 ms（**29.6 分钟**） |
  | 结构拆解 | 2,638,002 ms（**44.0 分钟**） |

- **而确认框显示**：「⏱ 预估时间：**23 分钟 - 31 分钟**」——**把单个维度的时间当成了 8 个维度的总时间**。
- **算法侧**：`estimateDecompositionTime()` 确实遍历了所有维度累加，但 `timeEstimator` 在没有历史数据时走 `fallbackEstimate()`，`DEFAULT_SPEED_VECTOR = 500 字/秒` 的基准对「494 万字 + 深度档 + 8 维」严重失真（实测单维度就要 20~44 分钟）。
- **影响**：用户看到 23-31 分钟的预估，实际要 2-3 小时，期间会以为卡死并中断任务（本项目实测就被中断多次）。
- **建议修法**（登记候选）：预估改用「已完成的真实维度耗时」动态修正（`refineEstimate` 已实现但未被拆解链路调用），并如实标注「预估基于历史数据，首次运行可能偏差较大」。

### 147（P1，已修）全量拆解在 43% 处实质停滞：Worker 可用性假绿

- **实测**：84 分钟跑到 43%（3/8 维度完成：风格 / 技巧 / 结构），随后 **10 分钟以上零进展**。
- **现场证据**：
  - `workerManager` 内层 `workerCount: 0`（Worker 池空）、`taskQueue: 0`；
  - `isWorkerAvailable()` 仍返回 `true`（假绿：它只判断配置与实例存在，不判断池里有没有活 worker）；
  - 已完成的 3 个维度产物正常（结构拆解报告 1.7 MB），剩余 5 个维度（人设/节奏/伏笔/商业/可读性）无产物。
- **判断**：这不是「慢」，是停滞。可能原因（未定位到根因）：Worker 池在长任务中被回收后未重建、或某个维度的分段 Promise 链断了。
- **修复**（`services/worker-manager.ts`）：`isWorkerAvailable()` 旧实现只返回 `workerAvailable && !destroyed`——`workerAvailable` 是**初始化时的一次性探测结果**，池被回收后仍是 true。新判据判的是「**死锁状态**」：池空 + 没有正在创建的 worker + 队列里有任务 → 判不可用，让调用方降级主线程（宁可慢也不能挂死）。
- **为什么不能简单改成「池空=不可用」**：池是**懒创建**的（`processQueue()` 在队列有任务时才 spawn），首次调用时池一定是空的；简单判空会让所有任务误判成「Worker 不可用」而全部降级主线程，反而更糟。
- **回归测试**：`ar77-worker-availability.test.ts` 6 条（含真实故障现场、首次调用正常态、创建中、已销毁）。

### 144（P2，已修）拆解产物只有风格维度被消费，其余 5 个维度白拆

- **实测确认**（`engine/knowledge-to-fingerprint-converter.ts`）：
  ```ts
  const styleFilePath = kbBookStyleFingerprintFile(bookName, baseDir);
  const styleContent = await this.readFileSafely(styleFilePath);
  if (styleContent === null) throw new Error('风格维度拆解缺失…');
  ```
  `convert()` **只读风格指纹一个文件**，人设/节奏/结构/伏笔/技巧 5 份产物没有任何下游消费方。
- **用户原话**：「拆出来的东西还要能立马转化成有用的东西」「这些语料就是一个压缩包，比如韩老魔。叶天帝，荒天帝，炎帝，韩跑跑……在合适的时候引入就能把这个语料后续代表的内核精准体现」。
- **已实现**（4 个新模块 + 全链路接线）：
  1. `shared/corpus-unit.ts` —— 语料单元模型：
     - `CorpusUnit { kind, name, triggers[], kernel, character?, weight }`
     - `triggers` 是触发词（主名 + 别名 + 读者俗称），`kernel` 是可直接拼进提示词的内核说明；
     - `matchCorpusUnits()` 按正文命中触发词，按 weight 取前 N；
     - `renderCorpusPrompt()` 渲染成提示词块（不输出来源与权重，省预算）。
  2. `shared/corpus-builder.ts` —— 从「人设提取.md」生成单元：
     - `parseCharacterEntries()` 解析 frontmatter + JSON 混合格式；
     - **`isFragmentAlias()` 剔除分词碎片**：实测别名里全是「纪宁惊讶」「纪宁恭敬」「尉迟雪则」「纪一川喝」这类「主名 + 相邻词」粘连，当触发词会误命中。判据是「增字是否属于虚词/常用动词」，不是简单比长度（否则会误杀「孟婆汤」这类真别名）；
     - 无内核的条目跳过，不生成空单元。
  3. `shared/corpus-unit-store.ts` —— 持久化到插件数据目录：
     - 同 `kind:name` 覆盖而非累加（同书重拆不膨胀）；
     - **读失败禁止写回**（否则一次同步冲突就把用户积累的语料洗成空）。
  4. 注入链路：拆解完成 → `extractCorpusUnits()` 生成入库 → `PromptBuilder.setCorpusUnits()` → 四个构建函数（suggestion / rewrite / association / iterate）按**各自正文变量**匹配触发词后注入。
- **回归测试**：`ar77-corpus-unit.test.ts` 20 条 + `ar77-corpus-store.test.ts` 9 条。

### 人设提取污染用 LLM 复核（缺陷 143，已修）

- **真实污染**（《莽荒纪》旧产物，22 个「人物」里 9 个是垃圾）：

  | 误提取 | 出场次数 | 真实性质 |
  |---|---|---|
  | 周围 | 28 | 方位词 |
  | 随即 | 22 | 副词 |
  | 武场 | 14 | 地点 |
  | 高空中 | 13 | 方位短语 |
  | 石头 / 文字 / 任何一 / 毛野兽 / 高大魁 | 3-11 | 普通名词或碎片 |

- **根因**：`extractNameCandidates()` 是「姓氏正则 + 词频打分 + 噪声词表」。「周」「任」都是真姓，纯统计无法判断「周围」不是人名。
- **修复**：`analyze()` 在**建完名单、判主角之前**调用已有的 `llmEnhancer.verifyCharactersWithLLM()`（该方法原本只用于协同写作的角色识别），按 confidence ≥ 0.35 过滤。必须在主角判定前做，否则主角/关系分析全建立在错误名单上。
- **降级**：LLM 复核失败时保留统计结果（拆解不能因校验失败而崩）。
- **回归测试**：`ar77-character-llm-verify.test.ts` 5 条（含真实 22 人名单的过滤断言、低频配角不误删、失败降级）。

### 本轮未能验证的

- **语料单元的端到端注入**：需要至少一个维度（人设）先完成拆解出产物。本轮全量拆解卡在 43%，人设维度未完成，因此「拆解 → 单元 → 注入」的最后一跳只有单测覆盖，**没有真实运行时证据**。
- **千万字级**：本轮实测最大 517 万字符。按同比例外推千万字需要 4-6 小时，且先要解决缺陷 147 的停滞。

## 第八阶段：全量拆解跑通 + 语料清洗（AR77 第五阶段，2026-12-08）

用户要求「现在跑」全量拆解验证缺陷 147 的修复。本轮完整跑通 8 维度全量拆解，并暴露 4 个新缺陷。

### 实测总览

《莽荒纪》**517 万字符 / 366 万字 / GBK**，8 维度全开，深度档位，向量增强开，**LLM 增强关**（规避缺陷 145）。

**从 00:52 到 03:05，耗时 133 分钟，8 个维度全部完成。**

| 产物 | 大小 |
|---|---|
| 人设提取.md | **2.2 MB** |
| 节奏分析.md | **3.8 MB** |
| 结构拆解.md | 1.7 MB |
| 写作技巧.md | 103 KB |
| 伏笔库.md | 73 KB |
| 可读性分析.md | 6 KB |
| 商业价值.md | 4 KB |
| 风格指纹.json | 8 KB |

维度质量分（日志实测）：伏笔 94 / 商业 93 / 可读性 87，全部 high。

### 147 修复验证：通过

修复前：84 分钟到 43% 后**完全停滞**（`workers.length === 0` 而 `isWorkerAvailable()` 仍 true）。
修复后：跨过 43%、48%、59%、70%、72%、81%、93%，**一路跑到 completed**。

**结论：缺陷 147 的「死锁判据」修复有效。** 任务虽降级到主线程（Worker 脚本加载失败），但不再永久等待。

### 148（P1，**已修**）Worker 脚本被 Chromium 跨源拒绝（不是中文路径问题）

> **结论更新（第十阶段）**：根因是 `app://<vault-hash>` 与页面 origin `app://obsidian.md` **不同源**，
> Chromium 拒绝用它构造 Worker；去掉 `?cache-bust` 无效，与中文编码无关。
> 已改为「磁盘优先 + 失败回退内联 Blob」，真实运行时验证 `workers.length = 1`。
> 详见文末「第十阶段」。以下为首轮记录，保留以说明当时的排查边界。

- **现场**：整个 133 分钟里 `workers.length` 恒为 0、`creatingWorkers` 恒为 0、`queue` 恒为 0，任务全程在主线程执行。
- **Worker URL**：`app://fa55f60d.../D:/小说工坊/小说工坊/...`（含中文路径的 `app://` 协议）。
- **影响**：不是正确性问题（结果正确），是**性能问题**——主线程执行导致 133 分钟；有 Worker 时同任务预估快数倍。
- **未修原因**：`dev:errors` 抓不到、console debugger 不可用，无法确认是 `app://` 协议不支持中文、还是 `getResourcePath` 返回的 URL 形式 Worker 不接受。需要在真实环境逐个验证 URL 变体。
- **临时缓解**：`fallbackToMain: true` 让任务降级主线程继续跑（当前行为已正确）。

### 149（P1，已修）语料单元落库前没有校验，922 个「人物」直接变成 344 个脏单元

- **复现**：全量拆解的人设产物里有 **922 个「人物」**，`extractCorpusUnits` 直接转成 **344 个语料单元**：
  - `周围`(1670 次) 以 **weight=1.00** 排在触发词首位；
  - `范围`(298)、`高空中`(305)、`万魔之`、`黄毛大`、`金实物`、`龙域界` 全部入选；
  - 纪宁的 triggers 里混着 `石矿脉`、`拜见师祖。`、`想走？`、`是血神教。`、`恭敬应`。
- **危害**：写作时正文一出现「周围」就注入一段莫名其妙的角色内核。
- **为什么在语料层补门而不是只在拆解器**：拆解器的 LLM 复核（缺陷 143）只在 `llmEnabled` 时生效，而全量拆解为避免缺陷 145 往往要关掉 LLM。语料生成是下游消费点，在这里补一道门，无论拆解怎么配都能保证落库数据干净。
- **修复**：
  1. `CORPUS_VERIFY_TOP_N = 120`：只校验出现次数前 120 的候选（真实角色必然靠前，922 条全量校验既贵又无收益）；
  2. 分批调 `buildCharacterVerifyPrompt` + `parseCharacterVerifyResponse`（新增纯函数，含代码块/前后缀三层兜底）；
  3. `CORPUS_VERIFY_MIN_CONFIDENCE = 0.5`，没给结论的按不保留处理；
  4. **同书旧单元整体替换**（见 149 其二）。
- **实测效果**：344 → **21 个单元**，`周围`/`范围`/`高空中`/`万魔之` **全部剔除**，耗时 64.6 秒。

### 149 其二（P1，已修）同一本书的语料单元只合并不替换，脏数据永远清不掉

- **复现**：先跑未校验版落库 119 条脏单元，再用 LLM 校验版生成 21 条干净单元调用 `store.upsert()`——文件里仍是 **119 条**，脏数据一条没少。
- **原因**：`upsert` 是「按 `kind:name` 合并」，同名的覆盖、不同名的保留。旧脏单元（周围/范围/高空中…）与新干净单元名字不同，于是全部留存。
- **修复**：按 `source`（`知识库:<书名>`）前缀剔除旧单元再写——**同一本书重拆 = 重新定义它的语料，旧结论不该保留**。
- **实测**：文件从 119 条变为 **21 条**，脏名字清零。

### 150（P1，已修）拆解引擎的 LLM 模型配置是失效值，开了 LLM 也等于没开

- **复现**：`settings.deconstructionEngine.llmModel` 的值是 **`deepseek-v4.1-flash`**，而服务端实测返回：
  > HTTP 400: The supported API model names are deepseek-flash, deepseek-v4-pro, but you passed deepseek-v4.1-flash
- **后果**：用户在设置里打开「LLM 增强」后，每一批校验请求都 400 失败 → 走降级分支原样返回 → **LLM 增强完全没生效，且没有任何可见提示**。
- **修复**：配置改为 `deepseek-flash`。实测同一校验耗时从 0.6 秒（失败降级）变为 64.6 秒（真跑）。
- **遗留**：模型名是用户可编辑的自由文本，**没有校验是否在当前供应商的支持列表内**。建议加「保存时校验 + 下拉选择」——本轮只修了配置值。

### 151（P2，已修）别名里混着与主名毫无关系的句子碎片

- **复现**（纪宁的 aliases）：`石矿脉`、`拜见师祖。`、`想走？`、`是血神教。`、`恭敬应`、`低沉`、`传音`
- **修复**：`isFragmentAlias` 增加两条下限判据：
  1. 含句读/空白 → 碎片（真别名不含标点）；
  2. 与主名**零共享字**的多字别名 → 碎片（真别名必然共享字：「纪墨」「白衣纪」共享「纪」，「尉迟雪」之于「尉迟惜月」共享「尉迟」）。
- **实测**：116 个触发词中**含标点/空白的 0 个**（此前遍地都是）。

### 152（P3，登记未修）共享字但仍语义无关的碎片

- **残余**：`纪宁急切`、`余本书`、`万余入`、`纪宁暗` —— 都含主名字，通过了下限判据，但不是真别名。
- **为什么本轮不继续收紧**：再严就会误杀「尉迟氏余」「菩提老祖」这类真称呼。这类碎片**不会误伤其他角色**（都含主名），只是让触发面变宽，危害远小于缺陷 151 的跨角色误触发。
- **建议**：由 LLM 在生成语料单元时顺带产出「干净别名列表」，而不是靠规则猜。

### 153（P2，**已修**）耗时预估差一个数量级：线性外推在大维度差异下必然失真

> **结论更新（第十阶段）**：`ProgressEmitter#calculateEta` 的纯线性公式假设「每秒产出等量进度」，
> 而实测单维度耗时跨 5.5–67 分钟。已改为「已完成步骤实测均耗时 × 剩余步骤数」外推，
> 无样本时才退回线性。以下为首轮记录。

- 确认框预估「23-31 分钟」，实际 **133 分钟**（且有 8 个维度）。
- 本轮新增证据：日志里单维度实测耗时——伏笔 **4,017,915ms（67 分钟）**、商业 327,132ms（5.5 分钟）、可读性 358,356ms（6 分钟）。
- 单维度耗时跨度达 12 倍（5.5 ~ 67 分钟），说明**按维度统一预估本身就不可能准**，必须改成「按已完成维度的真实耗时动态外推」。

## 第九阶段：伪角色识别改用 LLM 实体判定 + 模型选择器供应商身份（AR77 第六阶段，2026-12-08）

用户两条反馈：
> 「很多人设，夏王朝。万象真，白学宫这些都不是真角色，是被其他词语裁切成这样的。
>  实际是势力名字或者境界名称的一部分。这些也不能忽略。」
> 「同时拆解模 llm 是使用模型选择器进行选择的。这个也不能忽略。」
> 「不能直接使用名单」「需要用 llm 进行分析解决」

### 155（P1，已修/已否掉错误方案）伪角色识别：后缀名单失败 → 改为 LLM 实体种类判定

- **数据证实**（《莽荒纪》人设产物，出场次数都很高，词频完全无法区分）：

  | 伪角色 | 出场 | 真实身份 |
  |---|---|---|
  | 白学宫 | 767 | 学宫/机构名 |
  | 万象真 | 773 | 境界称谓（「万象真人」被切断） |
  | 夏王朝 | 556 | 王朝/势力名 |
  | 金实物 | 372 | 物品/材质名 |
  | 龙域界 | 346 | 界域名 |
  | 万魔之 | 305 | 「万魔之主」被切断 |
  | 易波界 / 龙世界 / 方世界 | 78~160 | 界域名 |

- **先试错并被否掉的方案（记录过程，避免后人重犯）**：
  第一版加了「势力/地理/境界后缀表」（王朝/学宫/界/世界/之主…）做硬判定。
  用户当场否掉「不能直接使用名单」，而且它确实不成立：
  1. 测试立刻暴露漏判——`金实物`（材质名）、`万象真`（被切断）都不在后缀表里；
  2. 换题材全失效（西幻「王庭」「教廷」、科幻「舰队」「殖民地」、武侠「山庄」）；
  3. 与前面「导入书籍不要用黑名单」是同一个教训：**枚举永远补不全**。

- **最终方案：改 prompt，不改判据**。
  旧 prompt 只问「是否是人物角色名」，模型对「夏王朝」这种看起来像名字的词会判是。
  新 prompt 要求判断「是否为某个**具体的个人角色**」，并逐类列出**不算**的情形：
  势力/组织名、地点/地理单元名、境界/功法/物品名、被切断的词语碎片、普通名词/方位词/副词。
  还明确提示「一个词出现很多次不代表它是角色——势力名、界域名在长篇里出现得更频繁」，
  并要求 `reason` 说明它「是什么」（姓名/势力名/境界/方位词），便于人工复核。

- **真实效果对比**（《莽荒纪》922 个候选，Top 120 送检）：

  | | 旧 prompt（+后缀表） | 新 prompt |
  |---|---|---|
  | 落库单元 | 44 | **44** |
  | 夏王朝 / 万象真 / 白学宫 | ❌ 在 | **✅ 全部剔除** |
  | 周围 / 范围 / 高空中 | ❌ 在 | **✅ 全部剔除** |
  | 龙域界 / 易波界 / 方世界 / 龙世界 | ❌ 在 | **✅ 全部剔除** |

  保留的 44 个都是真角色：纪宁 / 余薇 / 苏尤姬 / 夏皇 / 崔府君 / 赤明道祖 /
  惜月郡主 / 尉迟雪 / 白叔 / 孔撒 / 菩提老祖 / 孔帝君…

- **回归测试**：`ar77-verify-prompt-entity-kind.test.ts` 10 条，其中一条专门锁住
  「prompt 里不得出现 `以此结尾`/`结尾是`/`endsWith` 这类规则表表述」——
  防止后续有人又把判据退化成后缀匹配。

### 154（P1，已修）拆解 LLM 只存模型名不存供应商，选择器的选择被丢掉

- **实测配置**：`deepseek-flash` 同时存在于 **4 个供应商**下
  （`deepseek` 官网 / `custom-2` 日日新 / `sensenova` / `opencode`）。
- **旧实现**：设置里只有 `llmModel: string`；解析时
  `providers.find(p => p.models.includes(model))` 反查 —— **永远命中第一个**。
  用户在下拉里选「日日新 / deepseek-flash」，请求实际打到 DeepSeek 官网。
- **修复**：
  1. `DeconstructionEngineSettings` 新增 `llmProviderId?: string`；
  2. 设置页下拉 `onChange` 同时写入 `s.llmProviderId = cloudModels.find(o => o.model === value)?.providerId`；
  3. `resolveLlmCallOptions()` 优先按 providerId 精确匹配，为空时回退旧的反查逻辑
     （旧 data.json 没有这个字段，不能因此失效）。
- **顺带澄清一个误判**：我在第五阶段曾把 `deepseek-v4.1-flash` 报为「失效模型值」，
  实际它属于 `opencode` 供应商且能正常解析——那次故障是我的探针直接调 `caller.callAI`
  绕过了 `resolveLlmCallOptions`，把模型名发给了默认端点（DeepSeek）。
  真实拆解链路不会犯这个错。这条已从缺陷记录中降级为「探针用法提醒」。

## 排除项（复核后判定非缺陷，避免「修复落在死路径」）
- **第七十五轮（AR75）模块巡检（真实点击，判定正常）**：
  - **记忆图谱（`novel-writer-memory-graph`）**：视图真实渲染——4 个 SVG、6 个人物节点（阿福 / 裴无咎 / 沈默 等），节点带真实剧情描述（「浑身是血护沈默突围，以命断后，临终托灯」），高度 1016px。
  - **规划画布（`novel-writer-planning-canvas`）**：首次 `app:reload` 后打开时是**空白**（`containerEl.children=0`、`contentEl` 不存在、构造器是 Obsidian 的延迟视图 `DeferredView`），一度判为缺陷；detach 该 leaf 后用 `plugin.openPlanningCanvas()` 重开 → 正常渲染，`contentEl.textContent` 达 **36,039 字符**、高度 1016px。**结论：Obsidian 在 `app:reload` 后对部分自定义视图会先返回未实例化的延迟视图，不是插件缺陷**；验证自定义视图必须等实例化（检查 `view.contentEl` 是否存在）或重开一次。
  - **多格式导出**：填作者后导出 DOCX → 成功落盘 `导出文件/长篇小说_归墟执灯录-全稿-2026-12-06.docx`（结合 AR74 已验证的 EPUB 371,945 字节，EPUB/DOCX 两条二进制路径均正常）。验证后已删除测试产物。

- **第七十四轮（AR74）模块巡检（真实点击，判定正常）**：
  - **TTS 朗读**：`novel-writer-tts-read-chapter` → `speechSynthesis.speaking=true`、6 个语音可用、`.nw-tts-bar` 完整渲染（含 head/title/progress/controls/prev 等子节点）；`novel-writer-tts-stop` → `speaking=false`、播放条移除。链路正常。
  - **知识库 / 写作指纹库**：两者都是**侧栏视图**，`app.workspace.iterateAllLeaves()` 只遍历主工作区、**遍历不到侧栏 leaf**，一度误判为「命令返回 true 但视图没打开」。改用 `app.workspace.getLeavesOfType(type)` 后确认：知识库 `novel-writer-knowledge-base`=1、指纹库 `novel-writer-writing-fingerprint`=1，均正常打开且重复调用会复用同一 leaf（不会无限新建）。**教训：验证侧栏视图必须用 `getLeavesOfType`，不能用 `iterateAllLeaves` 的视图类型列表判断。**
  - **句级协同写作**：视图类型实际是 `novel-writer-co-writing`（不是 `novel-writer-co-write`）。打开长篇第 100 章正文后执行命令，视图正常创建并**成功绑定章节**：状态栏显示「📍 长篇小说/归墟执灯录 · 第1卷 · 第100章 · 字数 0」，且全视图只有 1 个 `.nw-cowrite-status`（AR72 缺陷 94 的「双状态栏矛盾」修复持续有效）。视图完整渲染（工具栏/本章简报/预览/编辑器，高度 1016px）。
  - **成稿导出（EPUB）**：先在未填作者时点导出 → 如实阻断并提示「⛔ 出版阻断：EPUB/DOCX 需要填写作者元数据」（正确门禁，不是缺陷）；在弹窗内填「作者」输入框后重试 → 成功落盘 `导出文件/长篇小说_归墟执灯录-全稿-2026-12-06.epub`（371,945 字节），缺陷 93 的 `preferVault` 修复持续有效。验证后已删除该测试产物。
  - **探测方法补充**：`button.click()` 对这类按钮**不触发** `onclick`（实测点了无反应、按钮文案不变），必须派发完整事件序列 `pointerdown → mousedown → pointerup → mouseup → click`（均带 `bubbles/cancelable/view/clientX/clientY`）。这是本会话第二次因探测方式误判功能「没反应」。
- **第七十四轮（AR74）复核**：本轮一度以为「剧本分镜表 / 剧本前期调研命令执行后弹窗打不开」是新缺陷（`commandUiPort.executeCommand` 返回 true 但 `document` 里 0 个 `.modal-container`，`MutationObserver` 也监控不到任何 modal 节点，`dev:errors` 无错误）。排查结论**不是产品缺陷**：根因是我在验证过程中反复 `disablePlugin` + `enablePluginAndSave` 硬重载插件、并直接覆写/删除过插件实例上的 `getActiveProject`，把运行时状态搞脏了。执行一次 `app:reload` 完整重载 Obsidian 后再测，同一命令正常弹出「🎬 分镜表」弹窗（`modals: 1`）。记录教训：**不要在同一次验证里既覆写插件实例方法又反复硬重载**；出现「所有 UI 命令都不弹窗」这种整体性异常时，先怀疑运行时污染，做一次完整 `app:reload` 复验再判断是不是代码缺陷。
- **第六十六轮（AR66）复核**：向导逐步实测确认两点**不是**缺陷——①文笔风格弹窗「选预设」后必须再点「应用预设」才会填表（按钮就在同一行，属正常两段式交互，初次误判为「预设失效」）；②人物生成里那段「⏳ 正在补全 N 个不完整人物」是补全逻辑的正常提示，不是卡死原因（真正卡死是缺陷 87 的批量截断与缺陷 88 的超时）。缺陷 89 只记录未修：需要把全书规划拆成「每卷一次请求 + 阶段级超时 + 可取消」，属结构改造，单独一轮处理。- **第六十五轮（AR65）复核**：本轮真实落地项目验收（真实 Obsidian + 真实 SenseNova API）修掉 4 个缺陷（见缺陷 84-86）。过程中确认两件事**不是**产品缺陷：①「正文生成」写入前的确认弹窗（取消/开始）是设计如此，取消后不写盘属于预期；②新建表单里「一句话故事」（故事设置）与「项目描述」（作品信息简介）是两个不同字段，只填前者时作品信息简介为空属正确行为——最初误判为缺陷，经 `.project` 与表单逐字段核对后纠正。`obsidian plugin:reload` 不替换已打开视图旧闭包仍是开发工具行为（已在 AGENTS 固化强重载流程）。
- **第六十二轮（AR62）复核（AR63 修正）**：`ui/co-writing/quality-popup.ts:117` 的 `showAtMouseEvent` 由 span 上的 `contextmenu` 触发，该 span 不可聚焦，键盘 Shift+F10 无法定位到它（键盘路径不存在），不属「键盘激活菜单跑位」同族，登记为候选（需可见按钮或 tabindex）。`ui/full-writer/project-selector-controller.ts` 的章节行右键菜单当时误判为「键盘打不开」——章节行是真实 `<button>`，Shift+F10 可触发，AR63 已按同族缺陷修复（缺陷 82）。`nw-api-icon-btn` 的其余按钮（恢复默认/添加供应商等）打开的是确认弹窗而非菜单，不受影响。
- **第六十一轮（AR61）复核**：空分组头（`refreshProjectList:585-591`）在 `continue` 前不绑定 click，保持静态、不补 role/tabindex 是正确的——不可操作元素不应进 Tab 序列；fallback「其他位置」的静态分组标题同理只是标签，其项目卡已补键盘语义。输入条 `🔌 模型` 徽章是真实 `<button>`（AR60 已修弹层内部），不在本轮范围。原生 `Menu` 自带方向键/Enter 导航，本轮只修「键盘/读屏激活时菜单坐标」。
- **第五十九轮（AR59）复核**：本轮把 `migrateLegacyFile` 的两处 frontmatter 解析收敛到共享真源后，同文件 `:204` 的 `oldContent.replace(/^---[\s\S]*?---/, '')`（目标已存在时比较两份正文长度）**未改**：`^---` 后紧跟 `[\s\S]`，`[\s\S]` 含 `\r`，所以 CRLF 能剥；BOM 场景下两段文本都不剥（对照双方同等失真），比较结果仍等价，不构成决策错误。`chapter-utils.ts:338` 的 `${chapterName}_正文.md` 精确匹配是文件名比较而非 frontmatter 解析，与编码无关。提示词组装链的 `slice` 截断本轮复核了 8 处主要调用点：`ai-chapter-helpers` / `ai-scene-expander` / `ai-scene-generator` 按固定字符数切上下文（截断点在句子中部但不影响可达性），`context-compressor` 的 `cut.slice(0, newline)` 已优先落在换行处；未发现「切断 Markdown 结构导致解析错位」的可复现路径，判为非缺陷。共享 frontmatter 正则的残余消费方已由 `check:format-contracts` 之外的 AR47/AR54/AR56/AR58/AR59 逐处收敛到 `shared/frontmatter`，剩余 LF-only 命中经抽查均为 AI 输出或纯内存文本。
- **第五十八轮（AR58）复核**：先追 `ui/states/chapter-state-manager.ts:217` 的 `content.replace(/^---[\s\S]*?---/, '')` 在 BOM 文件上残留 frontmatter 的问题——直接验证确认 `pureBody` 会多出整段 frontmatter（BOM 案例多 25 字符），但**无法沿真实路径稳定复现用户可见后果**：该分支要求 `stepCompleted` 已被 `validateStep` 判为 complete，而含 frontmatter 的 pureBody 反而让结构校验更严格（不会误判完成）；`minBodyWords` 门禁只在 `isWrittenOrSettledStatus(bodyStatus)` 成立时才检查，此时短稿已被结构校验拦下。按「能真实复现才修」原则，本轮**不修此处、不写入缺陷列表**，仅记录为「有下限保护、未构成可利用缺陷」。`quality-score-engine` / `deviation-detector` 的 `cleanText` 已用 `\r?\n`（CRLF 本就正确），本轮只补 BOM 容忍。长生命周期视图 `saveSettings` 并发写：`appearance-settings` 已用 `scheduleSave` 防抖 + `apply` 前清定时器，逐项核对后无缺口。
- **第五十七轮（AR57）复核**：本轮先追了「token 截断切断 UTF-16 代理对」这个假设，用纯 emoji、emoji+中文、扩展区汉字、`headTail` 变体共 4 组穷举（长度 1–200 × 预算 1–60）实跑，`truncateTextToTokens` 一次都没产出孤立代理——原因是 `estimateTokens` 以 `for (const ch of text)` 按码点迭代、每个码点计 1 个非 CJK token，估算分辨率恰好粗到不会把二分点推到代理对中间。**该课题判定为不成立并已删除测试**，不写入缺陷列表。UI 弹窗竞态方面：`project-side-panel-view` 的 `refreshTimer` 是局部变量且已 `this.register(clearTimeout)`；`scene-outline-controller` 的 `saveTimer` 只在 `loadScenes` 清理（本轮已补关闭路径）；其余 `appearance-settings` / `knowledge-monitor-modal` / `volume-intro-modal` 的定时器都在各自 `onClose`/`destroy` 中清理，逐项核对后只剩本轮这一处真实缺口。未把 `flushPendingSave` 的失败做成 Notice：关闭视图时弹提示会与后续「已关闭」状态冲突，且 `saveScenes` 内部已有失败 Notice。
- **第五十六轮（AR56）复核**：`sanitizeFilePart` 没有直接删除、而是把调用点改走 `sanitizeName` 后仍保留它，是因为 `extractFanficWorkName` 需要「可读的作品名」用于展示与后续比对——对显示名做 255 字节截断+哈希会让界面出现 `诡秘之…-a1b2c3d4` 这类怪名，反而破坏可读性；路径安全由 `fanficSettingsFileName` 统一兜住，二次消毒幂等。空名回退到 `同人设定` 而不是 `sanitizeName` 的通用占位，是因为该文件落在 `05-同人设定库/_待审核/` 下，`未命名设定.md` 会被用户误认为占位垃圾；判定改为检查原始输入是否还有可用字符，不硬编码 `sanitizeName` 的内部文案（避免两处真源耦合）。标签字符串从 `FANFIC_TEMPLATE_NAME` 派生而非再写一遍，是为满足 UI 中文棘轮「只降不升」。本轮扫描出的其余 226 处 `${var}` 路径拼接已逐类复核：绝大多数是章节号/序号（`pjBodyFile` 等 helper 内部已处理）或插件数据目录内的固定文件名，未再发现同类可复现缺陷。
- **第五十五轮（AR55）复核**：`sanitizeName` 对「未命名」兜底、Windows 保留名追加下划线、超长名截断+8 位哈希的行为保持不变——本轮只是把遗漏的调用点补上，不改消毒策略本身。没有把 `volumeName` 改成「只接受 `第N卷`」的严格格式校验：用户的自定义卷名（如「第一篇·风雨」）是合法输入，只要落盘名安全即可，收紧格式会破坏既有项目。没有给 `getSnapshotContext` 加「找不到就降级为空」的改动：它本来就会在文件不存在时调 `generateSnapshot` 重建，路径一致后这条自愈链路才真正可用。`cross-volume-integration` 的 `snapshotFileName` 保持模块内私有（不导出）——它是这个文件的内部一致性约束，导出会诱导外部再拼一次路径。
- **第五十四轮（AR54）复核**：`goal-service.readLatest()` 在目标 JSON 损坏时返回 null（而不是抛错）是刻意的——`read_goal` / `update_goal` 的语义是「没有当前目标」，抛错会让 Agent 回合失败；本轮只把「指针写失败」从「静默成功」改成「抛错」，因为那是调用方唯一能感知半成品状态的时机。`parseGoal` 的 `silent-ok` 保持不动：损坏等价于无目标，与 `load()` 的展示降级同口径。`chapter-digest` 只改了边界正则，`parseChapterDigest` 的字段取值/JSON 列表解析/`fallbackChapter` 兜底逻辑未动；`formatChapterDigest` 仍写 LF（插件自产数据统一 LF 是有意的，读取端容忍外部编辑器即可）。同轮扫描出的其余 35 处 LF-only 正则（`ai-batch-entity-generator`、`ai-character-generator`、`template-validator`、`generate-character-modal` 等）判定为「输入是 AI 输出或纯内存文本」——AI 输出统一 LF，不涉及外部编辑器改写，按「修有真实用户文件路径的」原则本轮不动，留作后续按需复核。
- **第五十三轮（AR53）复核**：`moveFile` 只在「目标已存在」时拒绝，没有加「目标不存在但父目录跨项目」的额外限制，是刻意的——同项目内的目录创建是正常整理操作，跨项目已由既有的 `projectIdFromPath` 比较拦住；`writeFile` 的「新文件只能落当前项目」规则不适用于移动（移动不产生新内容，源已存在于允许范围）。没有把 `moveFile` 升级为 `sideEffect: 'dangerous'`：拒绝覆盖后它已不具破坏性，升级会让每次整理都要求用户审批，反而诱导用户无脑点确认。`patchFile` 未加目标检查：它用 `oldText` 唯一定位，oldText 不匹配就返回 `changed: false`，不存在「静默整篇替换」的风险面。`deleteFile` 与 `writeFile` 的既有防护（回收站优先、审批后重查）本轮复核无缺口。既有 5 处中文 `throw` 文案未改走 i18n：它们已在棘轮基线内，本轮只把新增文案用英文，避免顺手重构扩大改动面。
- **第五十二轮（AR52）复核**：`aiParse` 在 `GuideAgentPort` 上仍保持可选（`?`）而不改成必需，是刻意的——`conversation-engine` 被纯逻辑单测与其他宿主（无 AI 环境）复用，强制实现会让所有替身都要补齐一个 AI 调用；失败/未提供时回退 chips 是设计意图。本轮只让 Obsidian 宿主这一侧真正提供能力，不回退契约。未把「AI 解析」做成向导默认路径：`tryAiParse` 的调用顺序（先 AI、再 chips）由引擎决定，本轮不动顺序，避免改变既有交互语义。`parseSlotJson` 取「第一个 `{` 到最后一个 `}`」而不是严格 JSON.parse 全文：模型常带「好的，这是结果：」这类前缀，严格解析会白白丢一次调用；解析失败一律返回 null，由引擎回退，不视为错误。未改 `SLOT_SPECS` 的校验规则：解析出的值仍要过各槽 `validate/toValue`，AI 解析不会绕过业务校验。
- **第五十一轮（AR51）复核**：`PlanningStore.save()` 与 `MemoryGraphService.save()` 没有在 `ensureWritable` 外层再加锁，是刻意的——两者接收的是**完整快照**（`save(project, canvas)` / `save(project, graph)`），不存在「读旧值 → 合并 → 写回」的丢更新窗口，并发语义就是「后写者胜」，与整份覆盖契约一致；真正的写阶段由 `FileTxService.run` 的 `withWriteLocks` 串行化。代价是并发损坏时可能各留一份 `.corrupt-<ts>.json`，属无害冗余而非数据缺陷。`recordCoverage` 不同：它内部先读再合并，所以必须自己持锁。未把 `writeText` 改成 `FileTxService`：账本是单文件派生统计，清洗语义已在 AR49 加好，再引入事务会多一层日志目录；本轮只补串行化这一处真实风险。`readCoverage()` 仍不加锁：只读路径并发读同一文件不会破坏数据。
- **第五十轮（AR50）复核**：`reload()` 本身没有加 try/catch 是刻意的——它同时被 `onOpen` / `refreshFromActiveProject` / `rescan` 三条路径调用，前两条是 Obsidian 生命周期入口，Obsidian 会自行记录拒绝；把失败处理放在 `rescan()`（用户主动点击、需要有反馈）而不是 `reload()` 里，避免「打开视图失败」也被弹两次提示。`restoreSnapshot` 在失败时 `return` 而不 `reload()`：此时磁盘上仍是原图，重置视图只会让用户误以为「恢复一半」。`persist()`（加/删关系）原本就有 try/catch，本轮不动。新增的 `memoryGraphView.*` 是独立命名空间而不是复用 `shellView.memoryGraph`（后者是同层既有标签键，同名会导致 `TS1117` 重复属性——本轮实测踩到并改正）。未把三条文案改成英文：它们在 UI 层（`ui/views/`），按规矩界面文案必须走 i18n 而不是英文硬编码，中英双语资源已同步。
- **第四十九轮（AR49）复核**：`loadLedger()` / `readCoverage()` 对损坏继续降级为空是刻意的——诊断面板与 main.ts 的归因展示只读，抛错会让面板打不开；真正的保护点在写入口 `recordCoverage()`，所以同一份损坏数据「只读一次」不产生副作用。`main.ts` 调用点把账本写入失败降级为警告而不是让整章失败，是因为正文已在 `service.generate()` 里落盘，账本只是旁路归因数据；若让它冒泡，用户会误以为整章白写。未把 `场景覆盖.json` 改成临时文件 + rename 的原子写：与 AR42–AR48 同口径，本轮聚焦「损坏后不得洗库」，原子性留候选。`readCoverage(project, chapterName)` 在账本损坏时返回 `{ [chapterName]: undefined }` 而非 `{}`——这是既有返回形状（按章过滤），调用方按真值判断，本轮不改以维持契约。
- **第四十八轮（AR48）复核**：`PlanningStore.load()` 与 `MemoryGraphService.readGraph()` 在损坏时继续降级为空是刻意的——调用方是画布视图/实体图视图的渲染与工具面板，抛错会让视图打不开；真正的保护点放在写入口（`ensureWritable`），所以同一份损坏数据「只读一次」不产生副作用。`FileTxService.run` 具备暂存/提交/回滚语义，但 `before` 快照同样来自 `readBefore()` 的实际读取，不能替调用方区分「文件损坏」与「文件为空」，因此守卫必须放在 store 层而不是事务层。`memory-graph-service.save()` 的历史快照写在守卫之后：若放在之前，损坏时会先写一条「0 条边的正常快照」，反而掩盖问题。两处留档文件名都用 `.corrupt-<ts>.json` 且与数据文件同目录，不参与读取（读路径只认固定文件名），也不进入 vault Markdown 索引。未改 `RelationGraphSyncService` 与 `memory-graph-view`：前者的 `saveGraph` 异常会向上冒泡（不存在吞掉报成功的路径），后者只读展示。`load()` 之后 `pruneEdges` 会把「索引里不存在的卡片的边」当孤儿清理，这是既有语义（卡片删除后关系应失效），本轮不动；因此「空索引 + 有边的图」在展示层看起来像丢边，但磁盘数据未被改动——属可接受降级。
- **第四十七轮（AR47）复核**：`WritingProfileManager.load()` 在解析失败时继续返回默认画像而不是抛错，是刻意的——调用方是四条知识注入链，任何一条抛错都会让正文生成/协同写作整体失败，而「少注入风格」比「生成不了」对作者损失更小；真正的修法是让解析本身容忍 BOM/CRLF，而不是把降级改成阻断。`loadFailed` 的 `.bak-` 留档分支保留：它针对的是真实损坏（YAML 语法错误、结构非对象），CRLF/BOM 修复后不再落入该分支。`extractEntityNames` 没有新增「读不全就跳过 patch」的开关：AR47 只把解析口径收敛到真源，读盘异常仍按既有的逐卡 try/catch 记日志；把「一张卡都没读到」判成读失败需要区分「项目本来没有实体」，属语义扩展，留候选。`saveEntities` 写 `姓名: "林昭"` 的 JSON 引号形式本身合法（YAML 双引号标量），本轮改读取端去引号而不是改写入端，避免已落盘的历史卡片需要迁移；`ui/existing-entity-manager` 的 `_extractH1` 只改 frontmatter 剥离边界，H1 识别逻辑不动。全文另有约 40 处 LF-only frontmatter 正则（多为 AI 生成输入或已在更早轮次复核），本轮只修有真实用户文件路径的两条链路，其余仍按「逐条判断是否真会踩外部同步/CRLF」留候选。
- **第四十六轮（AR46）复核**：`load()` 对损坏继续降级为空是刻意的——用量弹窗只读展示、后台记账 fire-and-forget 都不能因为账本读不出而打断 AI 请求或抛进调用方；真正的保护点放在写入口 `flushNow()`，所以同一份损坏数据「只读一次」不产生副作用。解析失败先留档再重建、留档失败即禁止写盘，宁可本会话不再记录新用量也不覆盖原历史。读失败后置 `loaded = true` 是刻意取舍：避免每次 AI 调用都去读坏盘文件，代价是本会话内只读（重载插件后才重新尝试），这比反复读盘或覆盖写入更安全。`clear()` 是用户主动放弃历史，读失败时同样被 `writeBlockedReason` 阻挡，避免「清空」看起来成功但实际未写；未新增 UI 提示与公共 API，与 AR42–AR45 同口径，原子写（临时文件 + rename）留候选。
- **第四十五轮（AR45）复核**：`load()` 对损坏直接抛错而不是降级，是因为它是写入口 `ensureId` / `renamePath` / `retireId` 的唯一读取路径，这些调用方（迁移）必须失败而不是在空表上继续分配；只读展示不经过它。UI 命令与 dry-run 在分配前 return，不读写登记表，所以预览不会暴露损坏也不产生副作用——这是安全的，但用户只能从 Agent 的失败明细或 `validate()` 报告发现登记表损坏。`normalizeRegistry` 继续容忍 null/空表是刻意的：旧项目没有登记表是合法初始态（文件不存在时直接返回空表，不抛错）；严格性只加在「文件存在但内容不可信」上。知识库迁移侧不改：`KnowledgeMigrationService` 的派生视图替换有 `written.length === 0` 守卫，登记表损坏时所有卡分配失败 → 两张看板都不写，天然安全；台账侧旧实现会「分配失败仍用临时卡渲染」，所以需要显式中止。未把登记表写盘改成临时文件 + rename 的原子写：与 AR42–AR44 同口径，本轮聚焦「损坏后不得洗库 + 迁移不得落错 ID」，原子性留作候选。
- **第四十四轮（AR44）复核**：`view()` / `load()` 对损坏继续降级为空是刻意的——质量闭环面板、仪表盘与四项校验软视图都是只读展示，抛错会打断弹窗打开；真正的保护点只在写入口，`QualityPanelService.record` 与 `FourCheckStore.record` 两个自动写入入口全部改走 `loadForWrite()`，所以同一份损坏数据「只读一次」不产生副作用。留档失败即中止写入，宁可本次校验记录失败也不覆盖不可恢复的历史；`*.corrupt-*.json` 放在 `04-项目总控/质量面板/` 内，不参与读取（只读两个固定文件名），也不进入 vault Markdown 索引。未把写盘改成临时文件 + rename 的原子写：与 AR42/AR43 同口径，本轮聚焦「损坏后不得洗库」，原子性留作候选。

- **第四十三轮（AR43）复核**：`list()` / `listResponses()` 对损坏继续降级为空列表是刻意的——场景卡弹窗与读者预览只读展示，抛错会打断弹窗/正文渲染；真正的保护点只在写入口，`upsert` / `remove` / `recordResponse` 三个入口全部改走 `loadPointsForWrite` / `loadResponsesForWrite`，所以同一份损坏数据「只读一次」不产生副作用。留档文件写失败即中止写入，宁可本次操作失败也不覆盖不可恢复的读者选择；`*.corrupt-*.json` 放在 `05-读者互动/` 内，不参与读取（只读 `interactions.json` 与 `responses/<章节>.json`），也不进入 vault Markdown 索引。未把写盘改成临时文件 + rename 的原子写：与 AR42 同口径，本轮聚焦「损坏后不得洗库」，原子性留作候选。
- **第四十二轮（AR42）复核**：`listAll()` 继续降级为空数组是刻意的——知识库视图、`listEnabled()`、协同写作右栏、`KnowledgeInjector` 都只读不写，读失败时让视图空态并 warn，比抛错打断渲染更安全；真正的保护点放在写入口（`loadForWrite`），所以同一份损坏数据「只读一次」不会产生任何副作用。留档文件写失败即中止写入，宁可本次操作失败也不覆盖不可恢复的数据；`index.corrupt-*.json` 放在插件数据目录 `knowledge-corpus/` 内，不参与语料读取（只读 `index.json`），也不进入 vault Markdown 索引。未把 `index.json` 改成写临时文件再 rename 的原子写：`adapter.write` 已是单次覆盖写，本轮聚焦「损坏后不得洗库」，原子性留作后续候选。
- **第四十一轮（AR41）复核**：`ui/full-writer/scene-outline-controller.ts#moveScene` :657-664 已 `markDirty()` 走防抖自动保存；`ui/plot-canvas-modal.ts` 的 `moveChapter` / 拖拽是立即 `saveAll`（无未保存态）；章节树 footer「取消」是用户显式放弃（先 `markClean` 再 close，按设计不询问）；本轮只补 dirty 标记，不改保存时机/撤销栈。
- **第四十轮（AR40）复核**：`ui/chapter-outline-tree-modal.ts` 有一段同类「卷 → 章」解析与插入行逻辑（私有 `VolumeNode` / `findInsertLineInSource`），本轮未动——它只做章节树的新增插入、不承担跨卷拖拽回写，且不在画布链路；画布与章节树是否应合并解析器留待后续评估；`ui/plot-canvas-modal.ts` 的 `loadKeySceneCounts` 仍按 `vol.volNum + chap.chapNum` 找场景文件，章号重排后关键场景统计跟着新章号走属既有语义，不改；跨卷拖拽后 `handleDrop` 仍立即 `saveAll + refresh`，没有撤销栈（同卷/跨卷都如此），本轮只保证落盘正确，不新增撤销能力。
- **第三十九轮（AR39）复核**：writeback 模式下「侧车缺失」不算回写失败（该章蒸馏本身失败，失败原因由 `result.errors` 承担），避免同一章报两次；`applyDistillWritebacks` 的失败明细用英文日志 + 上游错误原文，不新增中文界面文案（CJK 灰区门禁）；批量入口只在 `writebackFailed > 0` 时报警告，未开启 writeback 模式时字段为 undefined 不改变原成功提示；`run_distill_batch` 的 `ok` 判定仍是「无失败章 + 未取消 + 回写无失败」，不放宽；单章 `applyWritebackFromSidecar` 只在 `backflowErrors` 非空时改文案，`backfillSkipped/outlineSkipped` 等跳过计数属正常语义、不报错。
- **第三十八轮（AR38）复核**：生成端 5 类注释都是「内容已保留、只是不完全达标」的降级标记，不是错误，因此提示级别用 warning 而非 error，也不阻止落盘与打开章节树；`summarizeOutlineIssues` 用子串匹配（标记本身含「蓝图质量提示」等完整短语），宁可多提示也不漏真实注释；旧键 `planBook.planDoneWithWarnings` 保留未删（无 unused 检查，避免多改一处文案面）；`ChapterOutlineTreeModal` 不展示注释属既有设计，本轮只保证规划成功提示如实反映大纲质量；注释块落在分卷大纲最后一卷分段是 `writeVolumeOutlines` 的既有行为，不改拆分逻辑。
- **第三十七轮（AR37）复核**：「项目速览」只展示进度/目标/题材/模式，不写数据，修复只改枚举入口；短篇/剧本进度分母取实际单元数（`entries.length`），仍保留 `getProjectMeta.totalChapters` 作为长篇无正文条目时的兜底；`resolveProjectChapters` 仍只遍历当前项目目录（长篇）或一份文件快照（短篇/剧本），没有新增全库扫描；`projectSidePanel.progressValue` 的 `{unit}` 来自 `meta.unitLabel`（章/节/集），无 `.project` 的旧项目回退长篇口径仍显示「章」。
- **第三十六轮（AR36）复核**：`UnitDerivedResult.failures` 的写入失败项（派生文件/备份）原本就进 failures，本轮只补「单元读取失败」这一来源；`readText` 对备份旧派生文件保留容错是有意的——备份读不到时直接覆盖新文件是既有行为，本轮不改；派生大纲 summary 仍是「发现文件数」，不改成「成功解析数」，避免影响既有文案/测试口径，失败明细由 failures 承担；`dryRun=true` 也会读单元，读取失败同样计 failures 并让预览返回 ok=false（预览不写盘，但不该把读不出的单元当空节展示）。
- **第三十五轮（AR35）复核**：`applyStateChanges`「只写人物」是历史实现边界，本轮不扩成六类落盘（会改结算/协同的写入语义），只把检测计数与提示对齐到真实结果；非人物类型仍由结算/协同写作/人工处理，`unsupported` 只供提示计数、不改变任何类型的写入路径；`applySingleChange` 的返回值只用于统计，仓储抛错仍按原 catch 回退文件直写（AR23 修过的值对象保留逻辑未动）；`main.ts` 正文手动编辑重检保持无弹窗（避免编辑时打扰），只修日志数字；旧提示「已自动更新 N 位角色」在 N 全为未匹配时属于假成功，本轮按「零写入 → 警告」处理，不把常见旧项目判成错误。
- **第三十四轮（AR34）复核**：`engine/meta-backup-service.ts` 的逐文件「读 + writeVaultText」失败本来就进 `failures` 并已由 UI/Agent 展示，本轮只补扫描阶段；`adapter.list` 对不存在目录返回空数组、只有权限/同步异常才抛错，所以「空目录」与「读失败」必须区分，不能把 catch 当空结果；扫描失败时仍返回调用方传入的 `backupName` 供展示，不改备份命名规则；`meta-empty` 分支保留（真正没有元文件时仍提示为空），只有顶层读取失败改走新文案；`copyFailed` 只在 `failed > 0` 时拼接，正常路径不出现「0 个文件复制失败」。
- **第三十三轮（AR33）复核**：`checkWorldviewComplete`/`autoFillWorldviewNames`/`checkEntitiesComplete` 的旧正则带 `\s*`，CRLF 形态本身不触发（`\s*` 吸收 `\r`），真实断点是 BOM 开头，故测试用 4 变体与 bom 循环同时锁死；`checkOutlineComplete` 虽同一 LF-only 形态，但其 `总字数目标` 兜底正则在 body=content 时仍能命中 frontmatter 行，本轮判无影响未改；无 frontmatter 的旧文件仍按 `basicFm` 写入完整项目路径是既有行为（:974 测试锁定），本轮只保证「原有 frontmatter 不被覆盖」，不放宽旧口径；`checkWritingStyleComplete` 的模板结构检查按行匹配，与行尾无关。
- **第三十二轮（AR32）复核**：`ui/context-injector-modal.ts` 的地点/势力/物品段仍用「正文首行含冒号」当描述（模板字段为 `描述`/`外貌` 等，属既有简化展示，本轮不改以控制 diff）；`readEntityFrontmatter` 在卡片读失败时仍返回 null 跳过该行（与旧行为一致）；命令 `CONTEXT_INJECTOR` 按 `LONG_ONLY` 注册，短篇/剧本项目不暴露该入口，故项目根问题在短篇/剧本上不可达；全仓其余项目根推导（`engine/chapter-utils.ts`、`ui/project-utils.ts` 等）已走 `projectIdFromPath` 真源，本轮只修这一处自写 `pathParts[0]`。
- **第三十一轮（AR31）复核**：`shared/entity-models.ts` 的四种 `*ToFrontmatter` 中人物同时写 `name` 与 `姓名`、其余写 `名称`，故 `updateEntityNameField` 对人物双键一起更新；`ui/unified-entity-manager-modal.ts` 列表用 `file.basename` 展示、`ui/generate-character-modal.ts:544` 的姓名/名称双匹配与 `engine/cross-volume-integration.ts:244`、`engine/synopsis-service.ts:107` 都对改名容错，症状集中在仓储/上下文/协同写作/完整性审计；`_updateH1` 的 frontmatter 剥离在 BOM 下取不到 yamlPart 但 H1 替换仍作用于正文，未另立缺陷；`shared/entity-persistence.ts#normalizeEntityContent` 的 `content.trimStart().startsWith('---')` 不认 BOM，仅影响无 frontmatter 补写判断，记录待评估。
- **第三十轮（AR30）复核**：`validateSceneExpansion` 的 `errors` 是结构性问题（无法解析出场景），继续按 critical 提示；`warnings` 是质量建议，因此只做非阻断提示，未并入 `validateSceneExpandWrapper` 的 `missing`/`level`（避免把旧格式场景判 partial 从而移动正文完成阈值）；`engine/step-specials.ts` 在 `scripts/audit-cjk.mjs` 中属 cross-layer 灰区，本轮用 `t()` + i18n 资源（与 `engine/step-runner.ts` 既有用法一致），未使用 `shared/ui-message.ts` 的 `uiMessage('code','中文兜底')` 形态（第二种实参会被记作 keyed，仍不满足 structured 分类的 literals>=5 且 keyed 占比>=0.5）；`engine/step-runner.ts#specialHost()` 逐项委托 callbacks，无 showWarning 缺口的旁路。
- **第三十轮（AR30H）工具链复核**：`scripts/handoff.mjs` 内 `.replace(` 调用点在修复后只剩 1 处（快照块本身），且已改为函数式替换；`tests/unit/scripts/handoff.test.ts` 用真实子进程而不是 mock 文件系统，避免「替换逻辑正确但调用参数错」的纯函数盲区。
- **第二十九轮（AR29）复核**：`ui/rewrite-suggestion-modal.ts:222` 与 `ui/expand-text-modal.ts:207-216` 均按位置/选区身份应用改写，无同类落点问题；`ui/command-ui-executor.ts` 的段落扩写（:1008-1042）也用 `getSelection` 身份比对 + `replaceRange`；`engine/prompts/template-utils.ts#fillTemplate` 与 `shared/frontmatter.ts:237`、`shared/session-path-rewrite.ts:58-59` 早已用函数式替换防 `$&` 展开，本轮只补润色这条文本替换链。同族扫描到的「变量作 String.replace 第二参」位置（`shared/opening-explore.ts:210`、`engine/step-modal-controller.ts:145`、`engine/scene-expander.ts:183-210`、`engine/emotion-planner.ts:184-196`、`engine/template-service.ts:550`、`ui/existing-entity-manager.ts:535`）与选中位置无关，需按各自输入来源单独评估，本轮不扩范围。
- **第二十八轮（AR28）复核**：`engine/settlement/settlement-coordinator.ts#writeSettlementArtifacts` 本身已把每项写入失败收进 `warnings` 并提供 `settlementArtifactNotice` 格式化入口，`engine/settlement-service.ts`、结算弹窗与 Agent `settle_chapter` 均已正确展示，问题只在步骤流与批量两个消费方只写日志；`engine/chapter-state-snapshot-service.ts#writeChapterStateSnapshot` 在 app 缺索引能力时返回 null 属既有 silent-ok 降级（不算失败），不另做提示；批量流水线未写结算表是与单章入口的既有产物差异，不在本轮扩范围。
- **第二十七轮（AR27）复核**：`engine/ai-api-stream.ts` 的取消契约是「正常结束 + `{ content: '', error: 'aborted' }`」，本身一致，缺陷在 `generateUnitText` 只在收到下一块时才检查 signal；`UnitWriterController#cancelActiveGeneration` 与 `switchUnit` 之外，`ui/full-writer-view.ts#cancelActiveRun` 是唯一取消入口，无第二套取消链；`finish()` 只做状态与字数收尾、不落盘，故只需在引擎出口与控制器续体两处补守卫。
- **第二十六轮（AR26）复核**：`services/ledger-migration-service.ts` 与 `services/knowledge-migration-service.ts` 的 `failures` / `cards` 已正确区分「计划摘要」与「实际写入」，`plugin-api.ts` 公开类型也保留明细；`core/command-registry.ts:814-823` 的迁移命令只做 dryRun 预览（不执行写、failures 恒空），`main.ts:2034-2055` 只是原样转发，故只补「端口 + Agent 工具」这条消费链，未给 service 再加一层聚合。
- **第二十五轮（AR25）复核**：`ui/export-manuscript-modal.ts:495-500` 短篇/剧本「仅已写单元」把正文字符数当字节数传给 `isChapterWrittenRecord`（真源 `shared/chapter-status.ts:77-85` 第三参为字节数、`SKELETON_BYTE_THRESHOLD=1500`）——仅影响无 `status` 的 legacy 单元，且改成字节会把无 status 的模板骨架误判为已写，按「两害相权」记录待评估不修；`shared/publication-profile.ts:145/180` 与 `ui/export-manuscript-modal.ts:536` 的 body 剥离正则不认 BOM，仅影响 BOM 文件；`shared/platform-export.ts:144` 的 `storyDoc` 兜底在本仓调用方从未传入，是死兜底；导出引擎（manuscript-compiler / docx-builder / epub-builder / zip-writer）、`shared/export-file.ts` 与 `shared/publication-profile.ts` 主链复核无新缺陷。`;
- **第二十四轮（AR24）复核**：`ui/full-writer/chapter-orchestrator.ts` 一键成文主体已硬化（plan 推导 / 合并规划补缺 / 可选步骤超时汇总 `timedOutSteps` / 可重试失败自动重试一次 / 暂停-取消 / 8 分钟单步看门狗），仅 :110 `new Set<string>(CHAPTER_PLANNING_KEYS);` 为无消费方的死表达式，按规矩不单独修；`ui/full-writer/body-save-controller.ts` 的串行链、入口身份快照、外部覆盖检测与超时此前已核对，本轮复用结论。`ui/export-manuscript-modal.ts:495-500` 短篇/剧本「仅已写单元」把正文字符数当字节数传给 `isChapterWrittenRecord`（无 `status` 的 legacy 单元约 1500 字节正文会被判为骨架过滤），仅影响手建旧单元，记录待评估；`engine/entity-link-migrator.ts` 删除的 `new ObsidianVaultMeta(app)` / `new ObsidianFileSystem(app)` 死代码按规矩不单独修；`applyNoteMigration` 的 `summarizeApply` 已是笔记迁移聚合的唯一收口点，未发现第四套迁移入口。
- **第二十三轮（AR23）复核**：`shared/settings-migrator.ts`（`CURRENT_SCHEMA_VERSION = 5` 全链路防御）与 `core/settings-service.ts:195-306`（迁移未完成不回写、回写前备份、来源版本更高不动）已是硬化路径；`services/project-rename-service.ts` 有路径守卫 / 写队列冲刷 / `safeStep` 同步 / `ProjectScopedStateService.migrate`，`criticalFailures` 也并入 warnings 上报，判非本轮缺陷；`engine/entity-link-migrator.ts:106/137/165` 的未使用 `new ObsidianVaultMeta/ObsidianFileSystem` 是死代码不影响行为（按规矩不单独修）；`shared/frontmatter.ts#parseMarkdownContent` 仍按 `\n` 切行，但 `sections`/`raw` 全仓无消费方，暂不改；`shared/entity-models.ts#buildBaseEntity` 的 LF-only body strip 即缺陷 31，本轮已修。
- **第二十二轮（AR22）复核**：`shared/frontmatter.ts` 本就是全仓唯一兼容 BOM/CRLF/闭合行尾随空格的 frontmatter 真源（缺陷 29、30 都是绕开它自写 LF-only 正则）；`shared/prose-metrics.ts#normalizeText` 先归一化 CRLF 再匹配，无同类问题；`engine/chapter-utils.ts:141/174` 的旧格式迁移解析只处理插件自写文本、`engine/plot-completion-engine.ts:163` 的 LF-only strip 只用于历史迁移的 `---` 行判断，均判非本轮缺陷。
- **第二十一轮（AR21）复核**：`engine/settlement-engine.ts#settleLightUnlocked` 的 `lightFailures/lightPartial` 聚合与「部分失败不标 settled」语义本身正确，问题只在 service 层丢弃返回值；`engine/mode-unit-settlement.ts` 与 `ui/full-writer/unit-writer-controller.ts` 是正确参照（`lightPartial` 显式警告），已核对无需再改；`engine/step-settlement.ts`、`engine/step-runner.ts`、`ui/full-writer/batch-pipeline-runner.ts` 三个消费方早已按 `result.rollback` 条件化措辞，本轮只补「service + 弹窗 + Agent 工具」这条链，未发现第四套结算入口。
- **第二十轮（AR20）复核**：`PolishEditor.destroy()` 旧实现全仓无调用方（`debounceManager.dispose` 是死接线），本轮已接到 `onClose`；`AdaptiveDebounceManager#flush` 同步执行回调但不等待异步结果，因此 `flushPendingAutoSave` 额外 await 在途 `pendingSave`；`TabController#renderTabContent` 会就地清空共享 `stepResults`（不换引用），所以 flush 必须放在它之前；其余带定时器的弹窗（`ui/volume-intro-modal.ts` 等）onClose 已有 flush/清理，未发现同类丢数据路径。
- **Agent 文件工具链**（`engine/agent/harness/host-tools.ts` + `ui/services/agent-port.ts`）：路径清洗、正文强制 BodyWriter、写入锁内重查存在性、删除/移动仅限当前项目等加固仍在位，未发现绕过。
- **6 处 setInterval** 均有对应 clear；两处队列式 `.then(task, task)` 是串行模式，不是吞错。
- **`engine/entity-state-manager.ts` / `engine/analysis-report-engine.ts`** 的标量 `updateFrontmatterField` 已委托 `setFrontmatterValue`，无重复键风险。
- **`engine/foreshadow-manager.ts` 的 revealForeshadows/addForeshadow/saveTracker**：全仓无调用方（死 API），P3 已只标注不修复，本轮不动。
- **第四轮（AR4）补充复核**：写入口（Agent 文件工具 / BodyWriter 强制通道）、字数统计六函数与四个薄包装、`frontmatter.ts` 在 CRLF 文件上的解析/合并、`paths.ts` 尾部路径工具、全仓 90 处 `.sort()` 无比较器（均为字符串/对象键排序，不受字典序影响）——未发现新缺陷。
- **第十七轮（AR17）复核**：`readContextFile` 全仓只有 `ui/plan-book-modal.ts` 一个调用方；`generateOutline` 生产调用方只有开书规划，测试里另有 `tests/unit/engine/ai-outline-generator.test.ts` 直接调生成器。`WorldElements.foreshadows/timelineEvents` 已由大纲生成器真实消费（卷级 prompt + 蓝图质量控制），排除「修复落在死数据」；台账解析统一走 `engine/ledger/ledger-parse.ts`，未新增第二套表格解析器。
- **第十八轮（AR18）复核**：`engine/foreshadow-manager.ts` 删除的四个解析器全仓无外部引用（`analysis-report-engine.ts` 的同名方法是独立私有实现，走表头映射不受影响）；`shared/foreshadow-status.ts` 补「待回收」后与 `engine/ledger/ledger-model.ts#normalizeForeshadowStatus` 的枚举一致，未新增第二套状态判定；其余伏笔读者 `engine/analysis-report-engine.ts#parseForeshadowTable`、`engine/ledger/ledger-parse.ts#parseForeshadowLibrary`、`engine/context-compressor.ts`（输入为序列化串）口径已核对一致。
- **动态 `new RegExp` 全仓普查（AR3）**：1105 个源码文件里 127 处模板插值正则，去掉已有 `escapeRegex` / `esc(` 保护的 95 处逐个核对；`character-deconstructor` 的角色名由 `extractNameCandidates` 生成（纯 CJK 2-4 字）、`settlement-engine` / `chapter-digest` 拼接的是固定字段名常量、`skill-model` / `find-replace` 已有 try/catch——均不构成元字符注入，除缺陷 5 外未再发现未转义的用户可写数据。

## 未完成 / 下一轮候选

- `validateBodyGeneration` 的字数用 `pureText.length`（含标点与空白），与 UI/平台口径（`shared/word-count.ts`）不同——历史行为，改动会移动完成门禁阈值，需单独评估。
- 第二十一轮（AR21）已完成结算失败语义审查（缺陷 26–28）；第二十二轮（AR22）已完成 frontmatter 边界/文本编码审查（缺陷 29、30）；第二十三轮（AR23）已完成实体卡 body/仓储写回审查（缺陷 31、32）；第二十四轮（AR24）已完成笔记级迁移失败语义审查（缺陷 33）；第二十五轮（AR25）已完成导出链与文面体检枚举口径审查（缺陷 34），导出引擎构建器（mimetype 顺序 / ZIP 偏移 / CRC / 元数据）本身复核无问题；第二十六轮（AR26）已完成台账/知识库迁移的 Agent 消费链失败语义审查（缺陷 35）。第二十七轮（AR27）已完成单元写作取消/异步续体生命周期审查（缺陷 36）：取消语义在引擎出口与控制器续体两处都失效，已收口。第二十八轮（AR28）已完成结算产物失败可见性审查（缺陷 37）：结算主数据成功但产物写入失败时步骤流/批量入口只写日志，已补用户可见警告并接入批量汇总。第二十九轮（AR29）已完成「按选中位置替换」审查（缺陷 38）：润色应用按首次出现替换且 `$&` 被展开，已改为按选区偏移替换并保留偏移失效兜底。剩余候选：其他「变量作为 String.replace 替换串」调用点（前端提示词/规则注入等）、旧数据迁移其它入口、UI 弹窗关闭竞态与 LF-only 解析残余。第三十轮（AR30）已完成「引擎质量告警 × 界面消费方」审查（缺陷 39）：场景展开的 warnings 全链路丢弃，已接入 i18n 非阻断提示；剩余候选：其它引擎产出但无消费方的 warnings/建议字段、LLM 输出校验告警（如改写建议/扩写）的丢弃点、LF-only 解析残余。第三十轮（AR30）同时修复工具链缺陷 40（`handoff.mjs` 替换串展开），交接脚本现已按字面写入字段值并补了子进程回归。第三十一轮（AR31）已完成实体管理改名链路审查（缺陷 41、42）：人物卡 `姓名` 被写成 `名称`、BOM 文件写出第二段 frontmatter、`$&` 被展开、改名冲突先写内容后跳过，已统一到 `shared/entity-persistence.ts` 的名称键真源（`entityNameKeyForDir` + `updateEntityNameField`）。第三十二轮（AR32）已完成上下文注入器审查（缺陷 43、44）：嵌套项目注入全部落空、待揭示伏笔与人物卡走过期数据源，已收口到项目身份/伏笔表格/frontmatter 三个共享真源。第三十三轮（AR33）已完成向导完整性检查的文本编码审查（缺陷 45、46）：BOM 世界观打开向导即被整段重写、CRLF/BOM 实体卡与文笔风格步骤被误判降级，已统一到 `shared/frontmatter.ts` 真源；剩余候选：其他 BOM 判定点（如 `shared/entity-persistence.ts#normalizeEntityContent` 的 `trimStart().startsWith('---')`）、LF-only 解析残余、UI 弹窗关闭竞态。第三十四轮（AR34）已完成元文件备份扫描失败语义审查（缺陷 47）：扫描阶段目录读取失败被当作空目录、整棵子树缺失仍报「备份完成」，已改为 `scanFailures` 透传并接入 UI/Agent 提示；剩余候选：其它「扫描/枚举阶段失败只写日志」的消费链、备份中心与版本恢复的失败语义、LF-only 解析残余。第三十五轮（AR35）已完成实体状态同步的类型分支/失败可见性审查（缺陷 48）：检测六类却只写人物、提示按检测数报，已按实际写入/跳过回报；剩余候选：其它「检测结果与落盘类型不一致」的消费链、UI 弹窗关闭竞态与 LF-only 解析残余。第三十六轮（AR36）已完成短篇/剧本派生大纲重建的失败可见性审查（缺陷 49）：单元读取失败被当空文件、写盘失败被丢弃，已改为 failures 透传并接入命令/Agent 提示。第三十七轮（AR37）已完成项目速览的章节枚举口径审查（缺陷 50）：侧栏固定走长篇扫描器导致短篇/剧本恒 0/0，已改为按 .project 模式分流并复用文件快照；第三十八轮（AR38）已完成规划质量标记 × 成功提示语义审查（缺陷 51）：5 类质量注释只识别 2 类，已收敛到共享标记真源并接入类别清单警告。剩余候选：其它 UI 面板/统计入口是否仍有固定长篇扫描、UI 弹窗关闭竞态与 LF-only 解析残余、其它「引擎产生标记/告警但消费方未识别」链路；第三十九轮（AR39）已完成蒸馏 writeback 回写失败可见性审查（缺陷 52、53），已收口。第四十轮（AR40）已完成情节画布跨卷拖拽回写审查（缺陷 54）：跨卷拖拽只改章号不移动表格行，已改为按卷重建表格并重解析；剩余候选：其它「视觉重排 × 数据行未移动」交互、UI 弹窗关闭竞态与 LF-only 解析残余；第四十一轮（AR41）已完成章节树点按排序的未保存标记审查（缺陷 55）：▲▼ 排序不标 dirty、关闭静默丢顺序，已补齐；剩余候选：其它点按/拖拽双入口的未保存语义、UI 弹窗关闭竞态与 LF-only 解析残余。
- 第四十二轮（AR42）已完成语料库索引损坏/读失败的持久化语义审查（缺陷 56）：解析失败先留档再重建、读不出中止写入，已收口；剩余候选：其它「读失败 → 空集合 → 合并覆盖写」形态的数据文件（设置备份/索引类）、`index.json` 原子写（临时文件 + rename）、UI 弹窗关闭竞态与 LF-only 解析残余。
- 第四十三轮（AR43）已完成读者互动持久化文件的损坏/读失败语义审查（缺陷 57）：`interactions.json` 与 `responses/<章节>.json` 解析失败先留档再重建、读不出或留档失败中止写入，弹窗补失败提示，已收口；剩余候选：`services/four-check-store.ts`、`services/id-registry-service.ts`、`services/quality-panel-service.ts` 三个同形态「读失败 → 空集合 → 合并覆盖写」待评估，`interactions.json` 原子写（临时文件 + rename），UI 弹窗关闭竞态与 LF-only 解析残余。
- 第四十四轮（AR44）已完成质量面板两个自动记录文件的持久化损坏语义审查（缺陷 58）：`校验历史.json` / `四项校验.json` 解析失败先留档再重建、读不出或留档失败中止写入，展示路径保持降级；剩余候选：其它「后台自动 record/append」型 JSON 存储（如写作统计、指纹库索引）、上述三份 `.json` 的原子写（临时文件 + rename）、UI 弹窗关闭竞态与 LF-only 解析残余。
- 第四十五轮（AR45）已完成 ID 登记表与台账迁移 ID 分配链的持久化损坏语义审查（缺陷 59、60）：登记表严格解析、损坏中止写入、迁移只给临时卡分配并记录真实路径、分配失败不写卡片不覆盖看板，已收口；剩余候选：其它「后台自动 record/append」型 JSON 存储（如写作统计、指纹库索引）、三份 `.json` 的原子写（临时文件 + rename）、UI 弹窗关闭竞态与 LF-only 解析残余。
- 第四十六轮（AR46）已完成 AI 用量账本的持久化损坏语义审查（缺陷 61）：账本解析失败先留档再重建、读失败或留档失败时禁止写盘，后台自动记账不再洗掉历史 token/费用数据，已收口；剩余候选：三份 `.json` 等非 Markdown 数据文件的原子写（临时文件 + rename）、UI 弹窗关闭竞态与 LF-only 解析残余。
- 第四十七轮（AR47）已完成「用户可编辑 Markdown 的 BOM/CRLF frontmatter 解析」审查（缺陷 62、63）：`写作配置.md` 与实体卡名称提取收敛到 `shared/frontmatter` / `shared/entity-persistence#readEntityName` 真源，外部编辑器另存后用户画像不再回落默认、正文 `涉及人物` 不再被写空，已收口；剩余候选：全文其余 LF-only frontmatter 正则（`ui/wizard-checker.ts#checkOutlineComplete`、`engine/foreshadow-manager.ts#parseTrackerFromMarkdown`、`ui/create-project-modal.ts` 同人设定、`ui/ai-builder-modal.ts`、`shared/template-validator.ts`、`engine/chapter-utils.ts` 等，需逐条判断输入是 AI 生成还是用户文件）、非 Markdown JSON 数据文件的原子写（临时文件 + rename）、UI 弹窗关闭竞态。
- 第四十八轮（AR48）已完成「规划画布 / 设定实体图」的持久化损坏语义审查（缺陷 64、65）：两个 store 的写入口加严格读取守卫，解析失败先留档原文再重建、读不出或留档失败中止写入，已收口；剩余候选：其余 `readGraph` 形态的「读坏→空态→覆盖写」存储（`services/backup-center-service.ts`、`services/goal-service.ts`、`services/context-metrics-service.ts`、`services/performance-monitor.ts` 的索引/统计 JSON，需先确认是否有写入口）、`planning-store` / `memory-graph` 的临时文件+rename 原子写（当前已走 `FileTxService`，仅需评估重命名分支）、UI 弹窗关闭竞态与其余 LF-only frontmatter 正则。
- 第四十九轮（AR49）已完成「场景覆盖账本」的持久化损坏语义审查（缺陷 66）：写入口加严格读取守卫，解析失败先留档原文再重建、读不出或留档失败中止，调用点把账本失败降级为 i18n 警告以免把已落盘的正文报成失败，已收口；剩余候选：`services/goal-service.ts` 的目标指针文件、`services/prompt-manager.ts` 的模板配置（经 data.json，已有逐项过滤）、`ui/services/agent-session-store.ts` 的 JSONL 追加（损坏行处理）、UI 弹窗关闭竞态与其余 LF-only frontmatter 正则。经本轮穷尽扫描，`backup-center-service` / `context-metrics-service` / `performance-monitor` 的 JSON 读取均为纯只读（无「读坏→合并→覆盖写」），不属该族。
- 第五十轮（AR50）已完成「AR48 抛错语义 × UI 调用点是否接住」审查（缺陷 67）：设定实体图恢复快照与重新扫描两处未捕获拒绝，已改为 i18n 可见提示且不泄漏拒绝，已收口；剩余候选：其余新增抛错入口的 UI 消费方（`co-writing-view` 的「记为事件」已确认有 try/catch，`syncRelationGraph` 经 Agent/命令入口，需逐个核对是否报成功）、`services/goal-service.ts` 目标指针、`agent-session-store` JSONL 损坏行、UI 弹窗关闭竞态与其余 LF-only frontmatter 正则。
- 第五十一轮（AR51）已完成「读改写存储的并发串行化」审查（缺陷 68）：场景覆盖账本是「读 → 合并 → 整份覆盖写」形态里唯一漏用 `shared/write-lock` 的存储，并发记录会丢章，已改为 `withWriteLock` 包住整段读改写并补 4 条并发回归，已收口；剩余候选：其余「接收完整快照的 save」是否应在 `ensureWritable` 外层加锁（本轮复核判定不需要）、`services/goal-service.ts` 目标指针、`agent-session-store` JSONL 损坏行、UI 弹窗关闭竞态、其余 LF-only frontmatter 正则。
- 第五十二轮（AR52）已完成「类型声明 × 运行时实现对齐」审查（缺陷 69）：用脚本比对 `GuideAgentPort` 的 63 个成员与 `createAgentPort` 实现对象，发现 `aiParse` 是唯一「声明为可选但从未实现」的成员——Agent 向导的自由文本解析因此永久降级到 chips 子串匹配，已补上实现并加三重结果过滤，已收口；剩余候选：其余宿主端口（`AgentPortOptions`、`KnowledgeInjector` 注入的依赖、`SceneLoopBodyService.fromVault` 的 deps）是否存在同类「可选成员永不应验」、`services/goal-service.ts` 目标指针、UI 弹窗关闭竞态、其余 LF-only frontmatter 正则。
- 第五十三轮（AR53）已完成「Agent 写权限面的覆盖语义」审查（缺陷 70）：`move_file` 在目标已存在时静默覆盖用户文件，已加目标存在性守卫（文件/目录分别报错、同路径视为无操作）；`writeFile` / `deleteFile` / `patchFile` 复核无同类缺口，已收口；剩余候选：其余「rename/移动」入口是否存在目标覆盖（`ui/writing-style-modal.ts:514`、`ui/existing-entity-manager.ts:499`、`engine/project-migration-service.ts` 的 `renameFile` 调用是否都有冲突检查）、`services/goal-service.ts` 目标指针、UI 弹窗关闭竞态、其余 LF-only frontmatter 正则。
- 第五十四轮（AR54）已完成「目标指针一致性 + 章节摘要编码边界」审查（缺陷 71、72）：`goal-service` 的指针写失败不再被吞（改抛错）、`chapter-digest` 解析收敛到共享 frontmatter 边界，已收口；同时复核了本轮候选里的 `AttachmentService`（`safeAttachmentName` 已带时间戳前缀、`read` 已过路径守卫与项目白名单，非缺陷）与 `ProjectScopedStateService` 的迁移写入（`JSON.parse` 失败进 `criticalFailures` 且不覆盖，非缺陷）。剩余候选：UI 弹窗关闭竞态（扫描出 27 个「onClose 无 guard + await 后写 DOM」候选，其中 `refill-modal` 的 onOpen await 后 render 属低危——写入已 detach 的 contentEl 无数据后果，需逐个评估是否值得改）、其余 LF-only 正则（35 处，输入多为 AI 输出或内存文本）、`engine/plot-completion-engine.ts:163` 的 frontmatter 剥离（输入是传入文本，需追调用方确认是否可能为 CRLF 用户正文）。
- 第五十五轮（AR55）已完成「边界条件 × 文件名安全」审查（缺陷 73）：跨卷快照用未消毒卷名拼文件名（路径逃逸/Windows 非法字符/超长 623 字节），三个入口已统一走 `sanitizeName` 且读写共用 `snapshotFileName`，已收口。同轮扫了除零面（142 处 `x / *.length`/`*.Count` 形态逐点抽查：`anti-ai-detector` 有 `totalEndCount === 0` 前置返回、`beat-verifier` 有三元保护，其余多为有 early-return 的解构器内部统计，未发现可直接复现的 NaN 传播），判为非缺陷。剩余候选：`ui/continue-chapters-modal.ts:242/401` 与 `engine/mode-unit-settlement.ts:75` 的 `${chapName}/${unitName}` 拼路径是否同样需要消毒（需确认这两个名字是否已来自 sanitizeName 过的章节/单元身份）、UI 弹窗关闭竞态的「await 后写持久化状态」子集、其余 35 处 LF-only 正则、空串/超长输入在提示词组装链上的截断。
- 第五十六轮（AR56）已完成「未消毒名字 → 路径拼接」审查（缺陷 74）：同人设定文件名的私有消毒器缺控制字符/Windows 保留名/超长截断三项防护，已改走 `shared/paths#sanitizeName` 并补 7 条回归；同轮把 226 处 `${var}` 路径拼接按「变量来源」分类复核，`continue-chapters-modal` 的 `chapName` 与 `mode-unit-settlement` 的 `unitName` 均由数字经 `modeUnitDisplay` 生成（非用户自由文本），判为非缺陷。剩余候选：导出文件名的用户可填部分（`ui/export-manuscript-modal.ts` 的输出名）、空串/超长输入在提示词组装链的截断、UI 弹窗「await 后写持久化状态」子集、剩余 35 处 LF-only 正则（输入多为 AI 输出/内存文本）。
- 第五十七轮（AR57）已完成「UI 关闭路径 × 在途防抖写盘」审查（缺陷 75）：场景大纲的 1 秒防抖保存没有在关闭视图时冲刷，改为 `flushPendingSave()` 并接入 `performClose`、`loadScenes` 复用，已收口；同时证伪了「token 截断切断代理对」的假设（穷举 4 组输入 × 长度 1–200 × 预算 1–60 均未复现，`estimateTokens` 按码点迭代使二分点不会落进代理对中间），该课题已从候选移除。剩余候选：剩余 35 处 LF-only 正则中「输入是用户可见文件」的子集（需逐个追溯调用方，`template-validator` / `chapter-utils` / `chapter-state-manager` 值得优先看）、质量/偏离引擎（`quality-score-engine` / `deviation-detector`）的输入链边界、`appearance-settings` 等长生命周期视图的 `saveSettings` 并发写。
- 第五十八轮（AR58）已完成「质量统计引擎 × 编码边界」审查（缺陷 76）：`plot-completion-engine`（LF-only，BOM 与 CRLF 都剥不掉）、`quality-score-engine`、`deviation-detector`（`\r?\n` 但不认 BOM）三处 frontmatter 剥离统一收敛到 `shared/frontmatter#extractFrontmatterBlock`，短稿不再因 frontmatter 字数虚高越过可评估门槛，已收口；同时如实记录 `chapter-state-manager:217` 的同类残留因「有结构校验兜底、无法沿真实路径复现用户可见后果」而未修、不入缺陷列表。剩余候选：剩余 35 处 LF-only 正则里「输入确实来自用户文件」的少数几处（`shared/template-validator.ts` 校验的是 AI 输出，`engine/chapter-utils.ts#migrateLegacyFile` 读的是旧用户文件——后者值得单独评估）、提示词组装链里 `slice` 截断是否切断 Markdown 结构（而非代理对）、长生命周期视图 `saveSettings` 并发写（已复核 `appearance-settings` 无缺口）。
- 第五十九轮（AR59）已完成「旧格式章节迁移 × 编码边界」审查（缺陷 77）：`chapter-utils#migrateLegacyFile` 的 tags/标题两处 LF-only 正则收敛到 `shared/frontmatter#extractFrontmatterBlock` 并归一化行尾，CRLF/BOM 旧文件不再丢标题、类型推断不再退化为关键词兜底，已收口。同轮盘点并判非缺陷：`chapter-utils:204` 的目标已存在比较（BOM 下双方同等失真、决策仍等价）、提示词组装链 8 处 `slice` 截断（截断点在句中但不影响可达性，`context-compressor` 已优先落在换行）、共享 frontmatter 正则残余消费方（AR47/54/56/58/59 已逐处收敛）。此后审查文档中「剩余候选」项已全部落实或明确排除。
- 第六十轮（AR60）已完成「工作台模型选择弹层 × 键盘/读屏可访问性」审查（缺陷 78）：弹层五处可点击项补齐 role/tabindex/Enter-Space、根 dialog 语义、打开聚焦首项与关闭回焦，已收口。可访问性维度本轮只读扫描另发现（未修，留下一轮）：工作台项目导航（左栏项目卡片 `agent-workbench-view.ts:595-608`、分组折叠头 `:587-594`、输入条项目 chip `:681-685`）同为 div+click 且无键盘语义；原生菜单经 `showAtMouseEvent` 在键盘激活时会开在 (0,0)。
- 第六十一轮（AR61）已完成「工作台项目导航 × 键盘/读屏可访问性」审查（缺陷 79）：分组头/项目卡/fallback 卡/chip 统一接入共享 `makeActivatable`，补 aria-expanded/aria-current/aria-label，键盘与读屏合成 click 的菜单锚定修掉 (0,0)，已收口。剩余候选：项目卡激活后列表重渲染会把焦点落到 body（可考虑回焦活动卡或输入框）；可访问性维度继续扫其余 div+click 导航（`ui/full-writer/project-selector-controller.ts` 的项目选择菜单、`ui/plot-canvas-modal.ts` 画布节点），以及其余 `showAtMouseEvent` 键盘入口（`ui/manage-providers-modal.ts:249`、`ui/settings/api-section.ts:510`、`ui/co-writing/quality-popup.ts:117` 等，需逐个确认触发元素是否真实 button 或已有键盘兜底）。
- 第六十二轮（AR62）已完成「原生 Menu × 键盘激活定位」审查（缺陷 80）：6 个真实按钮菜单入口（管理供应商、API 设置、模型快速切换、工作台设置、项目卡更多操作、工作台项目 chip）统一接入 `showMenuAtEvent`，键盘/读屏合成 click 锚定触发元素下方，鼠标行为不变，已收口。剩余候选：右键上下文菜单键盘不可达（`co-writing-view` 质量问题右键菜单、`project-selector-controller` 章节行右键菜单，需支持 Shift+F10 或提供可见按钮）；项目卡激活后列表重渲染焦点落 body；其余 div+click 导航（`ui/full-writer/project-selector-controller.ts` 项目卡片本体、`ui/plot-canvas-modal.ts` 画布节点）。
- 第六十三轮（AR63）已完成「焦点保持 + 键盘右键菜单定位」审查（缺陷 81、82）：工作台项目卡在列表重建后按 `data-project` 回焦（列表外焦点不动），章节行 Shift+F10 右键菜单改走 `showMenuAtEvent` 锚定触发元素，已收口。剩余候选：全写工作台项目卡片本体与封面区仍是 div+click，未进 Tab 序列（卡片选择/预览、换封面键盘不可达）；`co-writing-view` 质量问题行的 span 右键菜单不可聚焦；`ui/plot-canvas-modal.ts` 画布节点、项目卡选中态缺 aria。
- 第六十四轮（AR64）已完成「运行时找 bug：封面选择 × 取消」审查（缺陷 83）：取消文件对话框后 `cancel` 事件立即解除防重入并清理 input，不再有 60 秒「换封面点不动」窗口，已收口。剩余候选：全写项目卡本体与封面区 div+click（键盘不可达）、`co-writing-view` quality span 右键不可聚焦、`plot-canvas-modal` 画布节点、原生 Menu 几何的真实前台/E2E 复验；`obsidian plugin:reload` 的旧闭包坑已写入 AGENTS 验收规矩。
- 第六十五轮（AR65）已完成「真实落地项目验收」审查（缺陷 84-86）：新建项目作品信息写入表单内容并把开始日期改为当天；空模板世界观改为「⚠️ 存在但未填写」且大纲失败提示不再甩锅 API 配置；服务端 max_tokens 上限越界自动降档重试（P1 阻断）。全流程在真实 Obsidian 1.15.1 + 真实 SenseNova API 上走通：新建→选题→逐步写作推进到 5/8。剩余候选：①「📝 大纲摘要/正文生成」依赖分卷大纲，未先做 AI 全书规划时无清晰阻断引导（本次实测靠手工建目录推进）；②世界观/实体仍为空时仍允许一路往下点，缺前置校验；③人物/势力/地点/物品生成链、伏笔库、章节结算、成稿导出本轮未逐一实测。
- 第六十六轮（AR66）已完成「向导全流程逐步实测」审查（缺陷 87-89）：人物批量生成改为每批 2 个并给出失败诊断；SenseNova 6.7/6.8 超时提到 300s；全书规划长上下文停在 Phase 1 的问题如实登记未修。真实向导走到实体生成/全书规划，前四步（故事结构/世界观/设定库/文笔风格）均通过。
- 第六十七轮（AR67）已完成「全书规划可取消」审查（缺陷 89 修复）：generateOutline 及蓝图/逐卷/单卷全部 AI 调用透传 AbortSignal，阶段间检查取消；PlanBookModal 关闭即 abort，进度每 10 秒显示已等待时长；真实复验关闭后 6 秒内出现「已取消生成」。
- 第六十八轮（AR68）已修复「蓝图输出预算」（缺陷 90）：蓝图 JSON 请求预算压到 4096，实测从 300 秒超时降到 20.7 秒。
- 第六十九轮（AR69）已完成「全书规划→建章→正文」真实续测：真实产出 3 卷 85KB 分卷大纲、真实创建 3 卷 400 章；记录缺陷 91（正文提示词 47,600 token 导致 8 分钟超时）与缺陷 92（超时后底部状态仍显示进度 5/8），均待修。
- 第七十轮（AR70）已修复「正文输出预算 + 运行结束刷新」（缺陷 91、92）：正文/修正步骤输出预算收敛到 12000，真实正文从 287 字节写到 5,323 字符（4 分钟，此前 8 分钟超时）；编排器 finish 新增 onRunFinished，宿主据此重算步骤索引并刷新界面。
- 第七十一轮（AR71）已修复「成稿导出落盘」（缺陷 93）：两条导出路径统一 preferVault，桌面端不再依赖可能被静默丢弃的 a download 下载；真实 EPUB 371,878 字节落盘，Markdown 20,980 字节。真实结算经过：分析报告无可应用指令时如实提示未执行（非假绿），恢复结算确认无残留，文面体检发现 1 处待确认重复词。
- 第七十二轮（AR72）已完成「未测模块巡检」并修复缺陷 94-96：69 个未测命令全部可正常打开、无错误通知；修复协同写作状态栏自相矛盾、角色识别把短语碎片当人名（真实章节 20 个候选里 16 个碎片）、重复识别导致建议堆积。巡检判非缺陷：实体管理/一致性审核/事实库/诊断/世界地图/任务中心/用量账本/备份/恢复结算均有合理空态或如实降级说明；账本 97 条失败全部对应已知上游问题（MaxTokens 400、超时、供应商无实例）。
- 第七十三轮（AR73）完成「短篇流程实测」并修复缺陷 97-99：真实创建短篇项目（22 文件结构正确、作品信息由表单写入）；修复跨项目切换后短篇/剧本命令被错误拦截（resolveProject 优先级颠倒）、模式文档生成沿用全局 maxOutput 导致 5 分钟超时、AI 引擎未就绪时暴露「引擎未注册」原始异常。实测确认正常：短篇创建流程、落盘结构、故事核覆盖确认两段式。
- 第二十二轮（AR22）遗留候选：`parseFmList` 对无引号 `[甲, 乙]` flow array 的 JSON 失败回退会保留方括号（插件自身写带引号 JSON，手工/迁移数据才会触发，需单独评估）。
- 第二轮（AR2）已全仓扫描 `new RegExp(\`...${project}...\`)` 形态，除缺陷 4 的 4 处外未再发现把**项目路径**直接拼进正则的写路径；`engine/deconstructors/character-deconstructor.ts` 把角色名直接拼正则的 2 处已在第三轮（AR3）验证：名字来自 `extractNameCandidates`，只产纯 CJK 2-4 字，不含正则元字符，判定安全。
- 大文件拆分按用户 m01650 决定**不做**（避免开发文档索引失效）。
- **第五轮（AR5）复核**：章节状态的写入口（`engine/settlement-engine.ts:534/:1757`、`engine/settlement-service.ts:321`、`engine/mode-unit-settlement.ts:64`）当前全部写 `settled`；`已结算` / `已完成` / `done` 没有插件写入方，触发面是旧版真值 `已完稿` 与用户手改 frontmatter——`STATUS_ALIASES` 已声明接受这些算已结算，所以内部不自洽仍属真实缺陷（旧项目 `已完稿` 可稳定复现降级）。
- **第六轮（AR6）复核**：其它伏笔库读者——`engine/analysis-report-engine.ts#parseForeshadowTable`（AR3 已修，表头映射 + 状态默认最后一列）、`engine/context-manager.ts#parseForeshadowContent`（`parts[7]` 取状态，符合 8 列表）、`engine/ledger/ledger-parse.ts`（权威解析器，按表头名映射）——口径一致；`context-manager.ts:738-748` 的管道串只是喂给提示词的序列化文本、不回读，不属同类缺陷。全仓 `generateCrossVolumeSnapshot` 消费方（`ui/cross-volume-state-modal.ts`、`ui/services/agent-port.ts`、`engine/agent/harness/host-tools.ts`）已逐一核对。
- **第七轮（AR7）复核**：重建章节功能的其它解析点——`parseChapRows` 已改为表头定位；`ui/rebuild-chapters-modal.ts` 的 `backupLedgersBeforeRebuild` 只负责备份、不依赖列下标；全仓其余裸 `split('|')` 表格解析（关系变更队列/承诺账本备注列等）当前只会截断备注，不构成列错位，留待后续统一表格读写器时一并收口。
- **第八轮（AR8）复核**：全仓非测试源码裸 `split('|')` 共 29 文件 / 43 处逐一核对——`engine/ledger/ledger-model.ts:308`、`shared/chapter-table.ts`、`shared/behavior-log.ts:52`、`shared/ledger-card-model.ts:70`、`shared/unit-card-model.ts:179`、`shared/fanfic-rules.ts:288`、`shared/template-validator.ts:620`、`engine/promise-ledger.ts:82`、`shared/info-plan-fields.ts:98` 等均显式去外层空列或偏移正确；本轮只修有真实业务消费方的缺陷 11、12。第十二轮（AR12）补充复核：跨卷快照存在两套实现——`engine/cross-volume-snapshot-service.ts`（第六轮已改走 ledger 解析，UI 跨卷状态弹窗与 Agent 工具 `generate_cross_volume_snapshot` 走它）与 `engine/cross-volume-integration.ts`（卷首章注入/协同写作/大纲蓝图走它），后者本轮收口；同文件 `isNewVolumeFirstChapter` 的卷头与章节范围正则和 `engine/ai-outline-generator.ts` 生成格式一致，判定非缺陷；其它跨卷读者 `engine/context-manager.ts#gatherForeshadows` 走 `loadStoryLedger` 真源、`engine/long-term-memory.ts` 走卷摘要（第十轮已修提取器），未见第三套人物卡/伏笔解析。仍有待逐一案验证的同类候选（固定下标读列）：`engine/character-arc.ts:47`、`engine/context-manager.ts:1925`、`engine/context-compressor.ts:112/171/193`、`ui/full-writer/template-vars-builder.ts:602` 已确认为缺陷 13（第九轮修复）；其余 `engine/character-arc.ts:47`、`engine/context-manager.ts:1925`、`engine/context-compressor.ts:112/171/193` 仍待逐一验证。第十四轮（AR14）复核：`ui/diagnose-writer-modal.ts` 的伏笔统计已收口（缺陷 19）；`engine/chapter-context-builder.ts#filterForeshadowsByChapter` 按表头定位列、只有找不到表头才回退旧 6 列下标，判定兼容；`engine/settlement-engine.ts:2188` 信息债看板取最后一列状态——第十五轮（AR15）复核实为缺陷 20（8 列已回收表最后一列是「回收方式」、占位行「待回收」还被算成已揭示），已收口；`engine/co-writer/plot-nodes.ts` 关键场景按契约 6 列取 `cells[1..5]`，正确；`engine/context-manager.ts:1847` 属死路径解析器，按规矩不动。

## 验证

- 定向测试：`frontmatter-guard.test.ts` + `data-consistency-r3.test.ts` 28 条通过；`body-writer*`/`step-result-saver*`/`template-service` 相关 12 文件 127 条通过；`analysis-report-foreshadow-regex.test.ts` 5 条通过（旧实现 4 failed / 1 passed）；`continue-chapters-volume.test.ts` 4 条通过（旧实现 3 failed / 1 passed）。；第五轮（AR5）5 个测试文件 87 条通过（旧实现 7 failed / 80 passed），关联 20 个测试文件 119 条回归通过；第六轮（AR6）`cross-volume-snapshot-service.test.ts` 4 条通过（旧实现 3 failed / 1 passed）；第七轮（AR7）`rebuild-chapters-lock.test.ts` 15 条通过（旧实现 10 failed / 5 passed）；第八轮（AR8）`foreshadow-table.test.ts` 8 条 + `constraint-block.test.ts` / `post-generation-check.test.ts` 3 条共 11 条通过（旧实现 2 failed / 16 passed）；第九轮（AR9）`foreshadow-plan-table.test.ts` 7 条 + `pure-helpers-coverage.test.ts` 端到端 1 条共 8 条通过（旧实现 1 failed / 118 passed）；第十轮（AR10）`volume-outline-summarizer.test.ts` +3 / `long-term-memory.test.ts` +1 / `ai-outline-generator.test.ts` +1 共 5 条通过（旧实现 5 failed / 32 passed）。第十一轮（AR11）`session-path-rewrite.test.ts` 8 条 + `project-scoped-state-service.test.ts` +1 条 + `project-rename-service.test.ts` +1 条共 10 条通过（旧实现 6 failed / 14 passed）；第十二轮（AR12）`cross-volume-integrator.test.ts` 6 条通过（旧实现 6 failed / 0 passed）；第十三轮（AR13）`ledger-card-model-current-template.test.ts` 4 条 + `ledger-migration-service.test.ts` / `knowledge-migration-service.test.ts` 各 +1 条共 6 条通过（旧实现 6 failed / 11 passed）。第十四轮（AR14）`diagnose-foreshadow-count.test.ts` 6 条通过（旧实现 4 failed / 2 passed）。第十五轮（AR15）`settlement-derived-boards.test.ts` 4 条通过（旧实现 4 failed / 0 passed），关联 5 个结算测试文件 39 条回归通过。 第十六轮（AR16）`writing-stats-rename.test.ts` 6 条通过（旧实现 6 failed / 0 passed），关联 6 个写作统计测试文件 46 条回归通过。 第十七轮（AR17）`plan-book-existing-elements.test.ts` 7 条通过（旧实现 7 failed / 0 passed），关联 `ai-outline-generator.test.ts` 13 条回归通过。 第十八轮（AR18）`foreshadow-manager-info-debt.test.ts` 4 条通过（旧实现 4 failed / 4 passed），关联看板/结算/injector 套件 18 + 153 + 44 条回归通过。 第十九轮（AR19）`character-soul.test.ts` +4 条与 `review-agent-character-cards.test.ts` 3 条共 7 条通过（旧实现 6 failed / 18 passed），关联灵魂层/审查/情绪规划套件 89 条回归通过。 第二十轮（AR20）`polish-editor-autosave-switch.test.ts` 9 条通过（旧实现 5 failed / 1 passed），关联页签/工作台契约/润色编辑器套件 5 文件 32 条回归通过。 第二十一轮（AR21）`settlement-service-partial-states.test.ts` 11 条通过（旧实现 8 failed / 3 passed），关联结算服务/轻结算套件 3 文件 19 条回归通过。 第二十二轮（AR22）`settlement-light-crlf-frontmatter.test.ts` 2 条 + `report-parser.test.ts` +3 + `frontmatter-serializer.test.ts` +2 + `entity-factory.test.ts` +1 共 8 条通过（旧实现 7 failed / 41 passed），关联结算/仓储/frontmatter 套件 30 文件 353 条回归通过。 第二十三轮（AR23）`entity-crlf-body.test.ts` 5 条通过（旧实现 4 failed / 1 passed），关联仓储/实体状态/frontmatter 套件 16 文件 224 条回归通过。 第二十四轮（AR24）`note-migration-partial-failure.test.ts` 4 条 + `note-migration-agent.test.ts` +2 条共 6 条通过（旧实现 9 failed / 21 passed），关联笔记迁移/属性服务套件 3 文件 30 条通过。
- 第二十六轮（AR26）定向测试：`synopsis-maint-agent.test.ts` +2 与 `agent-port-status.test.ts` +2 共 4 条通过（旧实现 4 failed / 25 passed，修复后 2 文件 29 passed）；关联 Agent 工具/端口套件复核无回归。
- 第二十七轮（AR27）定向测试：新增 `mode-unit-writer-abort.test.ts` 4 条与 `unit-writer-controller-abort.test.ts` 2 条共 6 条通过（旧实现引擎 3 failed / 1 passed、控制器 2 failed，修复后 3 文件 31 passed）；`tsc --noEmit` EXIT 0。
- 第二十八轮（AR28）定向测试：`step-runner-settlement.test.ts` +1 与 `batch-pipeline-runner.test.ts` +2 共 3 条通过（旧实现 3 failed / 26 passed，修复后 2 文件 29 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6844 条）。
- 第二十九轮（AR29）定向测试：新增 `polish-editor-selection-replace.test.ts` 6 条与 `text-patch.test.ts` +8 条共 14 条通过（旧实现 11 failed / 13 passed，修复后 2 文件 24 passed，关联润色套件 5 文件 39 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6844 条，新日志文案用英文避免中文棘轮增长）。
- 第三十轮（AR30）定向测试：`step-runner-specials.test.ts` +2 条通过（旧实现 1 failed / 10 passed），关联 i18n 目录 22 文件 152 条通过；`tsc --noEmit` EXIT 0；`check:cjk-keep` 灰区 34190 字持平、`check:i18n` 通过（zh/en 各 6845 条）。
- 第三十轮（AR30H）定向测试：新增 `tests/unit/scripts/handoff.test.ts` 2 条通过（旧实现 1 failed / 1 passed，修复后 2 passed）；`node scripts/handoff.mjs --check` 与 `npm run check:automation` EXIT 0（HANDOFF 10 行），被撑坏的快照块已重写为 10 行。
- 第三十一轮（AR31）定向测试：新增 `entity-name-field.test.ts` 9 条与 `existing-entity-manager-rename.test.ts` 6 条共 15 条通过（旧实现 14 failed / 1 passed，修复后 2 文件 15 passed，关联实体套件 7 文件 48 条回归通过）；`tsc --noEmit` EXIT 0；`check:view-tests` 基线已收紧、`check:i18n` 通过（zh/en 各 6845 条）、`check:cjk-keep` 灰区 34190 字持平。
- 第三十三轮（AR33）定向测试：`tests/unit/ui/pure-helpers-coverage.test.ts` WizardChecker 套件新增 4 条通过（旧实现 4 failed / 0 passed，修复后该文件 123 passed；关联 `full-writer-view-contracts.test.ts` / `entity-access-contract.test.ts` 29 条回归通过）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0 未走通道。
- 第三十二轮（AR32）定向测试：新增 `tests/unit/ui/context-injector-foreshadow.test.ts` 4 条通过（旧实现 4 failed / 0 passed，修复后 4 passed；关联 `data-consistency-r3b.test.ts` / `entity-access-contract.test.ts` 14 条回归通过）；`tsc --noEmit` EXIT 0；`check:view-tests` 基线已收紧；`check:feature-split` 四族 0 未走通道。
- 第三十四轮（AR34）定向测试：新增 `tests/unit/engine/meta-backup-service-scan-failure.test.ts` 4 条与 `tests/unit/engine/meta-backup-prune-agent.test.ts` +1 条共 5 条通过（旧实现 4 failed / 12 passed，修复后 2 文件 16 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6846 条）、`check:feature-split` 四族 0 未走通道。
- 第三十五轮（AR35）定向测试：新增 `tests/unit/engine/entity-state-manager-outcome.test.ts` 3 条与 `tests/unit/ui/entity-state-notice.test.ts` 2 条共 5 条通过（旧实现 2 个测试文件失败 / 3 条用例失败，修复后 2 文件 5 passed；关联 `entity-crlf-body.test.ts` / `co-writer-confirm-queue.test.ts` 10 条回归通过）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6849 条）、`check:cjk-keep` 灰区 34190 字持平、`check:feature-split` 四族 0 未走通道。
- 第三十六轮（AR36）定向测试：`tests/unit/services/unit-derived-service.test.ts` +1、`tests/unit/ui/agent-port-status.test.ts` +2、`tests/unit/engine/synopsis-maint-agent.test.ts` +2、新增 `tests/unit/core/rebuild-unit-outline-command.test.ts` 3 条，共 8 条通过（旧实现 5 failed / 36 passed，修复后 4 文件 41 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6850 条）、`check:cjk-keep` 灰区 34190 字持平、`check:feature-split` 四族 0 未走通道。
- 第三十七轮（AR37）定向测试：新增 `tests/unit/ui/project-side-panel-overview.test.ts` 3 条与 `tests/unit/ui/resolve-project-chapters.test.ts` +1 条共 4 条通过（旧实现 3 failed / 8 passed，修复后 2 文件 11 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6850 条）、`check:cjk-keep` 灰区 34190 字持平、`check:feature-split` 四族 0 未走通道。
- 第三十八轮（AR38）定向测试：新增 `tests/unit/shared/outline-annotations.test.ts` 10 条与 `tests/unit/ui/plan-book-modal-outline-issues.test.ts` 3 条共 13 条通过（旧实现 2 个测试文件失败 / 3 条用例失败，修复后 2 文件 13 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6856 条）、`check:cjk-keep` 灰区 244 文件 / 34226 字、`check:feature-split` 四族 0 未走通道。
- 第三十九轮（AR39）定向测试：新增 `tests/unit/engine/distill-run-writeback.test.ts` 5 条、`tests/unit/engine/step-runner-writeback.test.ts` 2 条、`tests/unit/ui/command-ui-executor-distill-writeback.test.ts` 2 条，`tests/unit/engine/quality-distill-agent.test.ts` +1 条，共 10 条通过（旧实现 5 failed / 1 failed+1 passed / 1 failed+11 passed / 1 failed+1 passed，修复后 4 文件 21 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6857 条）、`check:cjk-keep` 灰区 245 文件 / 34234 字、`check:feature-split` 四族 0 未走通道。
- 第四十轮（AR40）定向测试：新增 `tests/unit/ui/plot-canvas-save-cross-volume.test.ts` 4 条与 `tests/unit/ui/plot-canvas-parser.test.ts` +2 条共 6 条通过（旧实现 3 failed / 11 passed，修复后 3 文件 19 passed）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0 未走通道。
- 第四十一轮（AR41）定向测试：新增 `tests/unit/ui/outline-tree-move-dirty.test.ts` 4 条，并在 `tests/unit/ui/mobile-reorder-contract.test.ts` 的 helper 补 dirtyGuard 替身；共 4 条通过（旧实现 2 failed / 2 passed，修复后 2 文件 9 passed）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0 未走通道。
- 第四十三轮（AR43）定向测试：新增 `tests/unit/services/reader-interaction-store-corrupt.test.ts` 8 条与 `tests/unit/ui/reader-interaction-modal-write-failure.test.ts` 2 条，并在 `tests/unit/services/reader-interaction-store.test.ts` 的 `MemoryAdapter` 补 `exists()`；共 10 条通过（旧存储实现 6 failed / 2 passed、旧弹窗 2 failed，修复后 2 文件 + 关联互动套件共 4 文件 16 passed）；`tsc --noEmit` EXIT 0。
- 第四十二轮（AR42）定向测试：新增 `tests/unit/services/corpus-store-corrupt.test.ts` 6 条，并在 `tests/unit/services/corpus-store.test.ts` 的 `MemoryAdapter` 补 `exists()`；共 6 条通过（旧实现 4 failed / 2 passed，修复后 2 文件 10 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6858 条）、`check:feature-split` 四族 0 未走通道。
- 第四十四轮（AR44）定向测试：新增 `tests/unit/services/quality-panel-corrupt.test.ts` 6 条与 `tests/unit/services/four-check-store-corrupt.test.ts` 6 条，并更新 `tests/unit/services/quality-panel.test.ts` 的损坏历史用例；共 12 条新用例通过（旧两个 store 3 个测试文件失败 / 9 条用例失败 / 16 passed，修复后 4 文件 25 passed）；`tsc --noEmit` EXIT 0；`check:cjk-keep` 灰区 246 文件 / 34437 字（新增日志改用英文避免中文棘轮增长）；`check:feature-split` 四族 0 未走通道。
- 第四十五轮（AR45）定向测试：新增 `tests/unit/services/id-registry-corrupt.test.ts` 8 条与 `tests/unit/services/ledger-migration-id-registry.test.ts` 3 条共 11 条通过（旧三源实现 2 文件 10 failed / 1 passed，修复后含既有台账迁移/ID 模型测试共 4 文件 28 passed）；`tsc --noEmit` EXIT 0；`check:cjk-keep` 灰区 245 文件 / 34449 字（严格解析的失败原因登记 allowlist）；`check:feature-split` 四族 0 未走通道。
- 第四十六轮（AR46）定向测试：新增 `tests/unit/services/usage-ledger-corrupt.test.ts` 7 条通过（旧实现 6 failed / 1 passed，修复后含既有 `usage-ledger.test.ts` 共 2 文件 24 passed）；`tsc --noEmit` EXIT 0；`check:silent-failures` 0 处（豁免 303）、`check:cjk-keep` 灰区 245 文件 / 34449 字持平；`check:feature-split` 四族 0 未走通道。
- 第四十七轮（AR47）定向测试：新增 `tests/unit/engine/writing-profile-crlf-bom.test.ts` 6 条与 `tests/unit/engine/step-result-saver-entity-names.test.ts` 12 条、`tests/unit/ui/existing-entity-manager-rename.test.ts` +4 条共 22 条通过（旧实现：写作配置 5 failed / 1 passed、实体名提取 5 failed / 1 passed、实体管理 1 failed / 9 passed；修复后 4 文件 28 passed，关联写作配置/步骤落盘/润色/实体持久化 10 文件 59 条回归通过）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0 未走通道；`check-engines` 未超基线；`check:cjk-keep` 灰区 245 文件 / 34445 字（未新增未声明中文）；`check:i18n` 通过（UI 中文棘轮 201 文件 / 4833 条，未新增界面文案）；全量 preflight EXIT 0：1198 测试文件 / 12076 通过 + 3 跳过。
- 第四十八轮（AR48）定向测试：新增 `tests/unit/services/planning-store-corrupt.test.ts` 7 条与 `tests/unit/services/memory-graph-corrupt.test.ts` 7 条共 14 条通过（旧实现 13 failed / 1 passed；修复后两文件 14 passed，关联规划画布/实体图/FileTx 8 文件 59 条回归通过）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0 未走通道；`check:cjk-keep` 灰区 245 文件 / 34433 字（services 层新增文案改英文）；`check:i18n` 通过（未新增界面文案）；全量 preflight EXIT 0：1200 测试文件 / 12090 通过 + 3 跳过。
- 第四十九轮（AR49）定向测试：新增 `tests/unit/services/scene-coverage-corrupt.test.ts` 9 条通过（旧实现 5 failed / 3 passed，修复后含既有 `scene-retrieval.test.ts` 共 2 文件 14 passed）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0 未走通道；`check:cjk-keep` 灰区 245 文件 / 34419 字；`check:i18n` 通过（zh/en 各 6861 条，新增警告文案走 t()）。；全量 preflight EXIT 0：1201 测试文件 / 12099 通过 + 3 跳过。
- 第五十轮（AR50）定向测试：新增 `tests/unit/ui/memory-graph-view-failure.test.ts` 5 条通过（旧实现 4 failed / 1 passed，修复后含既有 `memory-graph-view.test.ts` 共 2 文件 10 passed）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0 未走通道；`check:i18n` 通过（UI 中文棘轮 201 文件 / 4832 条，低于基线；zh/en 各 6864 条）；`check:cjk-keep` 灰区 245 文件 / 34419 字。 全量 preflight EXIT 0：1202 测试文件 / 12104 通过 + 3 跳过。
- 第五十一轮（AR51）定向测试：新增 `tests/unit/services/scene-coverage-concurrency.test.ts` 4 条通过（旧实现 2 failed / 2 passed：并发两章只剩第1章、并发五章只剩第1章；修复后 4 passed，含 AR49 损坏套件与既有 scene-retrieval 共 3 文件 18 passed）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0；`check:i18n` 通过（201 文件 / 4832 条）；`check:cjk-keep` 灰区 245 文件 / 34419 字。 全量 preflight EXIT 0：1203 测试文件 / 12108 通过 + 3 跳过。
- 第五十二轮（AR52）定向测试：新增 `tests/unit/ui/agent-port-ai-parse.test.ts` 7 条通过（旧实现 7 failed / 0 passed，用 `git show HEAD` 换回旧文件实跑验证；修复后 7 passed，关联 agent 套件 4 文件 63 passed）；`tsc --noEmit` EXIT 0；`check:feature-split` 四族 0；`check:i18n` 通过（UI 中文棘轮 201 文件 / 4832 条）；`check:cjk-keep` 灰区 245 文件 / 34419 字。 全量 preflight EXIT 0：1204 测试文件 / 12115 通过 + 3 跳过。
- 第五十三轮（AR53）定向测试：新增 `tests/unit/ui/agent-port-move-file.test.ts` 5 条通过（旧实现 2 failed / 3 passed，用 `git show HEAD` 换回旧文件实跑验证；修复后 5 passed，关联 agent-port 套件 3 文件 27 passed）；`tsc --noEmit` EXIT 0；`check:i18n` 通过（201 文件 / 4832 条）；`check:feature-split` 四族 0；`check:cjk-keep` 灰区 245 文件 / 34419 字。 全量 preflight EXIT 0：1205 测试文件 / 12120 通过 + 3 跳过。
- 第五十四轮（AR54）定向测试：新增 `tests/unit/services/goal-service-pointer.test.ts` 6 条（旧实现 2 failed / 4 passed）与 `tests/unit/engine/chapter-digest-crlf.test.ts` 6 条（旧实现 4 failed / 2 passed），共 12 条修复后全绿，含既有摘要套件 2 文件 12 passed；`tsc --noEmit` EXIT 0；`check:i18n` / `check:silent-failures` / `check:feature-split` / `check:write-entry` / `check:bad-regex` / `check:any` / `check:test-standard` / `check:cjk-keep` 全通过。 全量 preflight EXIT 0：1207 测试文件 / 12132 通过 + 3 跳过。
- 第五十五轮（AR55）定向测试：新增 `tests/unit/engine/cross-volume-snapshot-filename.test.ts` 6 条（旧实现 3 failed / 2 passed，含既有 `cross-volume-integrator.test.ts` 共 2 文件 11 passed）；`tsc --noEmit` EXIT 0；`check:i18n` / `check:silent-failures` / `check:feature-split` / `check:write-entry` / `check:bad-regex` / `check:any` / `check:test-standard` / `check:jsdoc` / `check:cjk-keep`（灰区 245 文件 / 34415 字）全通过。 全量 preflight EXIT 0：1208 测试文件 / 12138 通过 + 3 跳过。
- 第五十六轮（AR56）定向测试：新增 `tests/unit/ui/fanfic-settings-filename.test.ts` 7 条（旧实现 3 failed / 4 passed，含既有 `fanfic-settings-utils.test.ts` 共 22 passed）；`tsc --noEmit` EXIT 0；`check:i18n`（UI 中文棘轮 201 文件 / 4832 条，与基线持平）、`check:silent-failures`、`check:feature-split`、`check:write-entry`、`check:bad-regex`、`check:any`、`check:test-standard`、`check:jsdoc`、`check:cjk-keep` 全通过。 全量 preflight EXIT 0：1209 测试文件 / 12145 通过 + 3 跳过。
- 第五十七轮（AR57）定向测试：新增 `tests/unit/ui/scene-outline-flush-on-close.test.ts` 5 条（旧实现 5 failed / 0 passed，`git show HEAD` 换回旧文件实跑验证），修复后 5 passed；`tsc --noEmit` EXIT 0；`check:i18n`（201 文件 / 4832 条）、`check:silent-failures`、`check:feature-split`、`check:write-entry`、`check:bad-regex`、`check:any`、`check:test-standard`、`check:jsdoc`、`check:cjk-keep` 全通过。 全量 preflight EXIT 0：1210 测试文件 / 12150 通过 + 3 跳过。
- 第五十八轮（AR58）定向测试：新增 `tests/unit/engine/plot-completion-bom-frontmatter.test.ts` 10 条（旧实现 5 failed / 2 passed，`git show HEAD` 换回旧文件实跑验证），修复后 10 passed，含既有 `quality-score-engine` / `deviation-detector` 套件共 3 文件 168 passed；`tsc --noEmit` EXIT 0；`check:i18n`（201 文件 / 4832 条）、`check:silent-failures`、`check:feature-split`、`check:write-entry`、`check:bad-regex`、`check:any`、`check:test-standard`、`check:jsdoc`、`check:cjk-keep` 全通过。 全量 preflight EXIT 0：1211 测试文件 / 12160 通过 + 3 跳过。
- 第五十九轮（AR59）定向测试：新增 `tests/unit/engine/chapter-utils-migrate-crlf.test.ts` 6 条（旧实现 4 failed / 2 passed，`git show HEAD` 换回旧文件实跑验证），修复后 6 passed，含既有 `chapter-utils.test.ts` 共 28 passed；`tsc --noEmit` EXIT 0；`check:i18n`（201 文件 / 4832 条）、`check:silent-failures`、`check:feature-split`、`check:write-entry`、`check:bad-regex`、`check:any`、`check:test-standard`、`check:jsdoc`、`check:cjk-keep` 全通过。 全量 preflight EXIT 0：1212 测试文件 / 12166 通过 + 3 跳过。
- 第六十轮（AR60）定向测试：新增 `tests/unit/ui/model-picker-popover.test.ts` 4 条（旧实现 4 failed / 0 passed，`git show HEAD` 换回旧文件实跑验证），修复后 4 passed，关联 `model-picker.test.ts` / `model-picker-modal.test.ts` / `api-format-wiring.test.ts` 3 文件 41 条回归通过；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6865 条）、`check:cjk-keep`（灰区 245 文件 / 34415 字持平）、`check:styles` 通过、`check:view-tests` 基线收紧至 57 通过。全量 preflight EXIT 0：1213 测试文件 / 12170 通过 + 3 跳过。
- 第六十一轮（AR61）定向测试：新增 `tests/unit/ui/agent-workbench-nav.test.ts` 5 条（旧实现 4 failed / 1 passed，`git show HEAD` 换回旧视图实跑验证），修复后 5 passed，含 AR60 弹层 4 条共 9 passed；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6867 条）、`check:cjk-keep`（灰区 245 文件 / 34415 字持平）、`check:styles` 通过、`check:jsdoc` 通过（新增导出 1）、`check:view-tests` 基线收紧至 56 通过。全量 preflight EXIT 0：1214 测试文件 / 12175 通过 + 3 跳过。
- 第六十二轮（AR62）定向测试：新增 `tests/unit/ui/menu-anchor.test.ts` 10 条（助手 3 条 + 接线 7 条），扩展 `api-section-dom.test.ts` / `model-quick-switcher.test.ts` 各 1 条；旧实现换回实跑 **9 failed**（2 条行为 + 7 条接线；助手 3 条新单测通过），修复后目标 5 文件 44 passed；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6867 条）、`check:cjk-keep`（灰区 245 文件 / 34415 字持平）、`check:styles` 通过、`check:jsdoc` 通过（新增导出 1）、`check:view-tests` 基线 56 个无新增。全量 preflight EXIT 0：1215 测试文件 / 12187 通过 + 3 跳过。
- 第六十三轮（AR63）定向测试：`agent-workbench-nav.test.ts` +2 与 `menu-anchor.test.ts` +3（共 5 条新断言）；旧实现换回实跑 **3 failed**（重渲染回焦、鼠标右键跟随、章节行接线），修复后目标 5 文件 49 passed；`tsc --noEmit` EXIT 0；`check:i18n` 通过（zh/en 各 6867 条）、`check:cjk-keep`（灰区 245 文件 / 34415 字持平）、`check:jsdoc` 通过、`check:view-tests` 基线 56 个无新增。全量 preflight EXIT 0：1215 测试文件 / 12192 通过 + 3 跳过。
- 第六十三轮（AR63）运行时验证（真实 Obsidian 1.15.1 / 插件 4.98.0 / 本地 Ollama qwen2.5:7b）：真实 vault 三类项目库为空，临时建 `长篇小说/AR63临时验证`（验证后删除，会话存档同步清理）。真实 DOM 中项目卡 `role=button/tabindex=0/data-project/aria-label`、非空分组头 `aria-expanded`、chip `aria-haspopup` 均生效；聚焦项目卡后调用真实 `refreshProjectList`，焦点回到同一项目卡，聚焦输入框时不被抢。点击真实发送按钮走 harness 真实调用 Ollama（服务端日志显示 10,702 token 提示词），界面收到 `API_OK`；`aiEngine.callAI` 直连 1,339ms 返回 `API_OK`。限制：本会话中 Obsidian 原生 Menu 对合成事件与 SendKeys 均不渲染（Obsidian 自身右键菜单同样不渲染），缺陷 80/82 的菜单几何仍只有单测覆盖，需真实前台交互或 Playwright E2E 复验；云端供应商密钥均为 `aes256v2` 锁定态，未用真实云端 API（原供应商配置已恢复）。
- 第六十四轮（AR64）定向测试：新增 `tests/unit/ui/cover-picker-cancel.test.ts` 1 条（旧实现 1 failed：cancel 后 active 仍 true、第二次点击被忽略；修复后通过）；`tsc --noEmit` EXIT 0；`check:silent-failures` 0 处（豁免 304 处）；`check:view-tests` 基线 56 个无新增。全量 preflight EXIT 0：1216 测试文件 / 12193 通过 + 3 跳过。
- 第六十四轮（AR64）运行时验证（真实 Obsidian 1.15.1 / 插件 4.98.0）：全写工作台点击封面 → 派发 cancel → `_coverPickerActive=false`、input 0；再点创建新 input；`obsidian dev:errors` / `dev:console level=error` 无错误。真实 user-path 过程中发现 `obsidian plugin:reload` 不会替换已打开视图的旧闭包（运行函数仍 `hasCancel:false`），改用 `disablePlugin`+`enablePluginAndSave` 强重载后复验通过；该工具坑已补入 AGENTS 验收规矩。限制：系统文件对话框的“取消”未自动化，本次用 Chromium 标准 `cancel` 事件路径验证。
- 第六十六轮（AR66）定向测试：新增 `tests/unit/ui/character-batch-generation.test.ts` 4 条与 `tests/unit/shared/model-timeout-sensenova.test.ts` 4 条；`tsc --noEmit` EXIT 0；`check:i18n` 通过、`check:silent-failures` 0 处、`check:review-warn` 120/120 基线持平。全量 preflight EXIT 0：1221 测试文件 / 12210 通过 + 3 跳过。
- 第六十六轮（AR66）运行时验证（真实 Obsidian 1.15.1 / 真实 SenseNova API，从「新建项目」逐步走到全书规划）：故事结构 ✅、世界观 9 模块 11,380 字 ✅、设定库 8 模块 ✅、文笔风格 748 字 ✅、人物生成分批文案「第 1/3 批」生效（受 87/88 影响未产出）、全书规划 571 秒停在 Phase 1（缺陷 89 已记录未修）。全程 `dev:errors` / `dev:console level=error` 无错误。
- `node node_modules/typescript/bin/tsc --noEmit` EXIT 0；改动文件 eslint 0 error。
- 全量 `npm run preflight` EXIT 0：**1196 个测试文件 / 12054 条用例通过 + 3 跳过（12057）**（第一轮 1147/11731，第二轮 +2 文件 / +15 条，第三轮 +1 文件 / +5 条，第四轮 +1 文件 / +4 条，第五轮 +3 条，第六轮 +1 文件 / +4 条，第七轮 +11 条，第八轮 +1 文件 / +11 条，第九轮 +1 文件 / +8 条，第十轮 +5 条（未新增测试文件），第十一轮 +1 文件 / +10 条，第十二轮 +1 文件 / +6 条，第十三轮 +1 文件 / +6 条，第十四轮 +1 文件 / +6 条，第十五轮 +1 文件 / +4 条，第十六轮 +1 文件 / +6 条，第十七轮 +1 文件 / +7 条，第十八轮 +1 文件 / +4 条，第十九轮 +1 文件 / +7 条，第二十轮 +1 文件 / +9 条，第二十一轮 +1 文件 / +11 条，第二十二轮 +1 文件 / +8 条，第二十三轮 +1 文件 / +5 条，第二十四轮 +1 文件 / +6 条，第二十五轮 +1 文件 / +7 条，第二十六轮 +4 条（未新增测试文件），第二十七轮 +2 文件 / +6 条，第二十八轮 +3 条（未新增测试文件），第二十九轮 +1 文件 / +14 条，第三十轮 +1 文件 / +4 条（AR30 场景展开告警 +2、AR30H 交接脚本 +1 文件 / +2），第三十一轮 +2 文件 / +15 条，第三十二轮 +1 文件 / +4 条，第三十三轮 +4 条（未新增测试文件），第三十四轮 +1 文件 / +5 条，第三十五轮 +2 文件 / +5 条，第三十六轮 +1 文件 / +8 条，第三十七轮 +1 文件 / +4 条，第三十八轮 +2 文件 / +13 条，第三十九轮 +3 文件 / +10 条，第四十轮 +1 文件 / +6 条，第四十一轮 +1 文件 / +4 条，第四十二轮 +1 文件 / +6 条，第四十三轮 +2 文件 / +10 条，第四十四轮 +2 文件 / +12 条，第四十五轮 +2 文件 / +11 条，第四十六轮 +1 文件 / +7 条，全部为本次新增回归测试）；`check:silent-failures` 0 处（豁免 303 处）、`check:feature-split` 四族 0 未走通道。

## 第十阶段：磁盘 Worker 跨源失败 → 内联 Blob 回退 + ETA 按步骤外推（AR77 第七阶段，2026-12-08）

### 148（P1，已修）磁盘 Worker 被 Chromium 跨源拒绝，133 分钟全在主线程跑

**根因（真实运行时实证，不再是猜测）**：桌面端 `adapter.getResourcePath()` 返回的是

```
app://fa55f60d1d3bcafc05301cfce0cf5545c84d/D:/%E5%B0%8F%E8%AF%B4%E5%B7%A5%E5%9D%8A/…/workers/deconstruction-worker.js?1796673420617
```

而插件页面的 origin 是 `app://obsidian.md`。`new Worker(url)` 直接抛：

```
Failed to construct 'Worker': Script at 'app://fa55f60d…' cannot be accessed
from origin 'app://obsidian.md'
```

**排除掉的猜想**：

| 猜想 | 验证 | 结论 |
|---|---|---|
| `?cache-bust` 查询串导致 | 手工去掉 `?1796673420617` 再构造 | 同样抛错，**不是查询串** |
| 中文路径编码错误 | URL 里是标准 `%E5%B0%8F…` 百分号编码 | 编码正确，**不是中文** |
| `file:///` 直连磁盘 | Chromium 禁止页面从 `file://` 载入 Worker | 不可用 |
| 内联 Blob 不行 | `adapter.read()` 源码 → `Blob` → `createObjectURL` → `new Worker` | **成功**，`{type:'ping'}` 有回包 |

**结论**：这是 `app://` 两个不同 origin 之间的跨源限制，**与路径内容无关**，任何 vault 路径都会失败（只是中文路径让这个问题一开始被误判为编码问题）。

**顺带发现的第二个缺陷（更隐蔽）**：`warmInlineWorkerUrls()` 在生产代码里**从未被调用**（只有测试调用），所以 `resolveInlineWorkerUrl()` 永远返回 `null`。也就是说项目里原本就写好的「内联 Blob」这条路，**生产环境根本走不通**——社区 3 文件安装本该靠它，实际也一直退主线程。

**修复（三层）**：

1. **`shared/plugin-worker-url.ts`**
   - 新增 `ensureInlineWorkerUrl(workerFile)`：未缓存时**按需解压**该 worker 的 gzip+base64 源码并缓存 Blob URL（不再依赖启动期预热）。
   - 新增 `markDiskWorkerUnavailable()` / `isDiskWorkerMarkedUnavailable()`：把「磁盘跨源不可用」记成模块级状态，后续 worker 不再重复踩同一个错。
2. **`services/worker-manager.ts`**
   - `createWorker()` 拆为 `attemptCreateWorker(url)`，按「磁盘 → 内联」候选顺序尝试。
   - 磁盘构造失败或握手期 `error` → `ensureInlineWorkerUrl()` 拿内联 URL 重试；成功后 `markDiskWorkerUnavailable()`。
   - 新增 `workerUrl` 缺失但 `workerFile` 存在时**直接用内联**——修掉旧实现「退到 `createInlineWorkerCode()` 空壳 Worker」的坑（空壳能握手，但每个任务都 `Unknown task type`，且池显示可用，比降级主线程更糟）。
   - **Blob URL 归属**：只有本实例自己 `createObjectURL` 的才在 `terminateWorker` 里 revoke；外部（内联缓存）URL 不 revoke，否则会毁掉其他 worker 复用的同一个 URL。
3. **`engine/deconstruction-worker-manager.ts` / `engine/heavy-task-worker-manager.ts` / `deconstruction-scheduler.ts` / `engine-registry.ts`**
   - 新增 `workerFile` 选项并透传到 `WorkerManager`；判空条件从 `!workerUrl` 改为 `!workerUrl && !workerFile`，不再因 URL 解析为空就永久关闭 Worker 模式。

**真实运行时证据**（干净 `disablePlugin` + `enablePluginAndSave` 后拦截全局 `Worker` 构造）：

```
attempts[0] = "app://fa55f60d1d3bcafc05301cfce0cf5545c84d/D:/%E…"
attempts[1] = "THROW: Failed to construct 'Worker': Script at 'app://fa55f60d1d3bcafc05301cf…"
attempts[2] = "blob:app://obsidian.md/264146b6-a4e1-4b05-85c2-c…"
→ workers.length = 1，任务完成，dev:errors: No errors captured
```

**性能实测**（同一段 103 万字文本，反复取 `performance.now()` 并 50ms 采样事件循环间隔）：

| 模式 | 任务耗时 | 事件循环最大阻塞 |
|---|---|---|
| 主线程（`useWorkerMode=false`） | 143 ms | **138 ms** |
| Worker（内联 Blob） | 204 ms | **54 ms** |

单次任务本身很快（这是「人设」维度），但**主线程阻塞从 138ms 降到 54ms**——这才是 Worker 的意义：界面不冻。133 分钟那次的真实瓶颈是「每维全本扫描 × 8 维」，Worker 让它不再卡 UI。

### 153（P2，已修）耗时预估差一个数量级：线性外推在大维度差异下必然失真

**证据**：确认框预估 23–31 分钟，实际 133 分钟。日志实测单维度耗时：伏笔 67 分钟、商业 5.5 分钟、可读性 6 分钟——**跨度 12 倍**。

**根因**：`shared/progress-emitter.ts#calculateEta` 是纯线性：

```
eta = elapsed / progress × (100 - progress)
```

它假设「每秒产出等量进度」。先跑快维度时进度被迅速推高，公式算出「还剩 3 分钟」，而后面还压着一个 67 分钟的重维度。

**修复**：emitter 记录每个**已完成步骤的实测耗时**，有样本时改用：

```
eta = mean(已完成步骤耗时) × 剩余步骤数 + 当前步骤按自身进度估算的剩余部分
```

无样本（第一步还没跑完）才退回线性。位置：`shared/progress-emitter.ts`（`stepDurations` / `currentStepStartElapsed` / `calculateEta`）。

**回归测试**：`ar77-eta-step-extrapolation.test.ts` 5 条，覆盖「首步线性兜底 / 均耗时外推 / 快步骤先跑不塌缩 / 边界返回 undefined / 重新注册清空样本」。

**仍未覆盖**：预估仍是「按步骤均值」，如果某一步比其他步慢 10 倍（如 67 分钟的伏笔），在有 1–2 个样本时仍会低估。要彻底准需要**按维度类型的历史耗时**（`TimeEstimator` 已有历史样本机制），后续可把维度名作为 key 传入。本轮先把「快步骤先跑导致塌缩」这个真实故障修掉了。
### 156（P1，已定位，待修）LLM 增强把所有维度抢回主线程 —— 修好的 Worker 在默认配置下 0 利用率

**这是缺陷 148 修完之后立刻暴露的下一个瓶颈，也是「Worker 修好了却没用」的真相。**

**实测证据**（《莽荒纪》517 万字重跑，修复后）：

```
llmOn: true            ← 设置里 llmEnabled: true，任务启动时 ensureLlmEnhancer() 注入
bypassLogged: true     ← enhancementBypassLogged 已置位
workers: 1
stats: { totalWorkers: 1, activeWorkers: 0, idleWorkers: 1, queuedTasks: 0 }
```

Worker 建好了、就绪了、**空闲着**，`activeWorkers` 恒为 0 —— 一个任务都没派给它。
进度 12.6 分钟才到 15%（第 1 维），与修复前 133 分钟的量级一致。

**根因**（`engine/deconstruction-worker-manager.ts:600`）：

```ts
const needsEnhancement = Boolean(this.llmEnhancer)
    || (taskType.endsWith(':vector') && Boolean(this.vectorEnhancer));
```

Worker 是独立 bundle，`LLMEnhancer`（持有 `LLMCaller`、供应商配置、密钥）无法随主线程实例进入 Worker。
所以启用 LLM 增强时，**全部 8 个维度**都被判为 `needsEnhancement`，走 `executeMainThreadTask`。

**为什么这是缺陷而不是设计**：

1. 设置里 `llmEnabled: true` 是用户的默认选择（也是上一次 133 分钟那次的配置），
   所以**绝大多数用户永远不会用上 Worker**——本轮修的 148 对他们是零收益。
2. UI 的降级提示是「长文本可能卡顿」级别，用户不知道这是「永久主线程」。
3. 更关键：LLM 增强是**每维度一次或几次请求**（4096 maxTokens），
   请求本身是异步网络等待，**不需要在主线程做 CPU 计算**。真正重的
   「全本词频扫描 / 章节树构建 / 向量化」在 Worker 里完全可做，
   只有「把统计结果喂给 LLM 做解读」这一步必须回主线程。

**修复方向（下一轮）**：把维度拆成两段——
- **Worker 段**：纯统计（词频、句长、章节结构、对话密度…），大文本扫描全部在 Worker
- **主线程段**：只接 Worker 返回的小体积统计结果，调 LLM 做解读/增强

即 `needsEnhancement` 不应导致「整个任务回主线程」，而应导致「任务分两段执行」。
这样 Worker 修好的价值才能在 LLM 开启时兑现。

**本轮已做的诚实边界**：Worker 链路本身已修好并验证（`workers.length = 1`、
内联 Blob 回退成功、事件循环阻塞 138ms→54ms），但**在 `llmEnabled: true` 下不生效**。
这个限制必须写进交付说明，不能让用户以为「修完就快了」。
### 157（P0，已修）watchdog 把还在正常跑的长维度判成「已中断」——全本拆解必死

**真实故障**（修复 148 后重跑《莽荒纪》517 万字）：

```
15% 时 task.status = failed
task.error   = "任务心跳超时，可能已中断"
book.breakdownStatus = interrupted
dev:errors   = No errors captured（无异常，是主动 abort）
```

上一轮 133 分钟那次的配置也含 `llmEnabled: true`，只是当时没触发；这次稳定复现。

**根因链**：

1. `WATCHDOG_TIMEOUT = 120000`（120 秒），`WATCHDOG_INTERVAL = 30000`。
2. `lastSeenAlive` 只有两个写入点：`emitProgress()` 和 `startHeartbeat()`。
3. **`startHeartbeat()` 全仓只在向量化那一段被调用一次**（`deconstruction-scheduler.ts:1681`）。
4. 因此常规维度执行期间**没有任何周期性心跳**。一个维度只要连续 120 秒没触发
   `emitProgress`（LLM 请求等待几分钟、全本 500 万字同步扫描、章节树构建），
   watchdog 就判定「任务已中断」→ `abort()` → 状态改 failed，用户看到「中断」。

这不是「任务真的挂了」，是**看门狗把活人当死人**。缺陷严重性为 P0：它让
「千万字全本拆解」这个核心需求**在无任何报错的情况下必然失败**。

**修复**：

- 新增 `keepAliveTimers` 与 `startKeepAlive(taskId)` / `stopKeepAlive(taskId)`：
  维度执行区间内每 **20 秒**只写 `lastSeenAlive`，**不推进展示进度**
  （进度仍由真实 `dimProgress` 驱动，避免假进度）。
- 用 `try { try { …原有 try/catch… } finally { stopKeepAlive } }` 包住维度执行块：
  `processDimension` 有多条提前 `return`，只有 `finally` 能保证每条退出路径都清理。
- `destroy()` 里一并清理所有 keepAlive 定时器。

**为什么 20 秒**：watchdog 阈值 120 秒，20 秒间隔即使被主线程占满延迟 5 倍
（100 秒）仍在阈值内，留足容错。

**真实运行时验证**（同一本书、同一配置、修复后重跑）：

| 时刻 | 进度 | `keepAliveTimers` | `aliveAgo` |
|---|---|---|---|
| 91s | 2% | 1 | 0s |
| 212s | 6% | 1 | 5s |
| 393s | 6% | 1 | 5s |
| 574s | 11% | 1 | **0s** |

上次正是 15% 附近被杀的；本次 9.5 分钟时仍在正常跑，`aliveAgo` 稳定在 0–5 秒。

**回归测试**：`ar77-watchdog-keepalive.test.ts` 4 条（周期刷新 / 间隔余量 / 幂等停止 / 重复启动不叠加）。

**仍未解决（缺陷 156）**：`llmEnabled: true` 时全部维度仍在主线程执行
（`activeWorkers: 0`），所以 500 万字仍需约 1–2 小时。本轮只保证了
「不被误杀 + 界面不冻」，**没有变快**。

### 158（P2，已修）分块进度显示「第 101/74 块」——分母是估算值

**真实现象**（517 万字全本拆解，technique 维度）：进度信息 `写作技巧 第 101/74 块处理中...`，分子大于分母。

**根因**：`SegmentAwareBreakdown` 的 `estimatedTotal = estimateSegments(text)` 是**估算值**（字数 / maxSegmentWords），而 `StreamTextReader` 实际切出的段数会多于估算（min/max 段字数 + 段落边界对齐）。于是 `produced` 可以超过 `estimatedTotal`。

**后果**：进度百分比看起来倒退或越界，用户无法判断还剩多少。

**修复**（`deconstruction-scheduler.ts` 两处 `onSegmentProgress`）：用 `Math.min(90, ...)` 夹住映射进度；文案在 `doneBlocks > safeTotal` 时改为「已处理 N 块...」，不再展示假分数。

### 159（P0，已修）保活掩盖真死锁 —— 缺陷 157 的反面

**真实故障**（157 修复后重跑同一本书）：

```
卡在 technique 维度
  msg      = "写作技巧 第 101/74 块处理中..."   （77 分钟不变）
  progress = 33.3%                            （不变）
  elapsed  = 776890ms                          （不变）
  aliveAgo = 11s                               （保活照常刷新）
  → watchdog 永不触发 → 任务无限挂起
```

用户看到「进度条不动、不报错、只能手动取消」，**比误杀更糟**。

**根因**：157 的 keepAlive 每 20 秒无条件写 `lastSeenAlive`，watchdog 只有「心跳是否新鲜」一条判据，于是把「线程活着但零产出」也当成健康。

**修复**：保活同时维护两条时间线——

| 字段 | 刷新者 | 含义 |
|---|---|---|
| `lastSeenAlive` | keepAlive 定时器（20s） | 任务线程是否活着 |
| `lastProgressAt` | `emitProgress` | 任务是否有真实产出 |

watchdog 增加第二条判据：心跳新鲜但 `lastProgressAt` 超过 `STALL_TIMEOUT = 900000`（15 分钟）→ 判 `stalled` 死锁，`task.error` 明确写「任务进度长时间无变化，判定为死锁（心跳仍在，但无实际推进）」，Notice 同步提示。

15 分钟的依据：正常路径分块每块都回调进度，LLM 单次请求有 120–300s 超时；连续 15 分钟无任何进度变化只可能是死锁。

**回归测试**：`ar77-stall-detection.test.ts` 5 条（阈值关系 / 初始化基准 / 保活不刷进度戳 / 停止不清进度戳 / 死锁判定逻辑）。

**ocard 教训**：修「误杀」不能只加保活，必须同时保留「真卡死」的识别能力。两个缺陷是同一枚硬币的两面，157 和 159 必须一起存在才算修对。

**仍未解决（缺陷 156）**：全本拆解在 `llmEnabled: true` 下仍全程主线程，`activeWorkers: 0`；且 combine 之后的 `enhanceWithLLMIfNeeded` 没有任何进度回调，是 77 分钟停滞的直接位置——即使加了 15 分钟死锁判定，用户仍会白等 15 分钟。真正的修法是给该阶段加进度与超时。
## 第十一阶段：分块纯统计 Worker 化 + 向量合并后单次（AR77 第八阶段，2026-12-08）

### 156（P1，已修）LLM 开启时全部维度走主线程 —— 修好的 Worker 零利用率

**上一轮遗留的判断**：`needsEnhancement = Boolean(llmEnhancer) || ...` 让 8 个维度全走主线程。

**本轮实测确认的全部真相**（517 万字《莽荒纪》，`llmEnabled: true` + `vectorEnabled: true`）：

```
stats = { totalWorkers: 0, activeWorkers: 0, idleWorkers: 0, queuedTasks: 0 }
msg   = "technique 向量增强中..."   ← 卡在 27%，11.8 分钟不动
```

Worker 池**根本没建**。两个原因叠加：

1. `llmEnhancer` 非空 → 全部维度判「需增强」；
2. `vectorEnabled: true` → 走 `useVector` 分块分支，而该分支每块都调
   `analyzeWithVector`（统计 + 向量耦合），向量需要主线程 `VectorEnhancer`。

**真正瓶颈是向量，不是 LLM**：

- 向量增强对**每段的每条技法示例**单独做 embedding；
- 517 万字 = 101 块 × 每块数十条示例 → **数千次 HTTP 请求串行等待**；
- 这就是 77 分钟的来源。LLM 只是又叠加了一层主线程依赖。

**修复（三层）**：

1. **拆分向量入口**（6 个 deconstructor）
   - 新增 `enhanceWithVector(baseResult, text)`：只做向量，接收已有统计结果；
   - `analyzeWithVector` 保留为 `analyze() → enhanceWithVector()` 的薄包装
     （非分块路径与其它调用方行为不变）。
2. **分块路径改两段**
   - 块级：只跑**纯统计** → 走 Worker（`beginSegmentStatsPhase` 期间即使有
     `llmEnhancer` 也用 Worker，因为 Worker bundle 本来就没有增强器）；
   - combine 后：`getVectorEnhancer(dimension)` 拿到闭包，**向量增强只做一次**。
   - 向量请求量从「块数 × 每块示例数」降到「合并后示例数」。
3. **缺陷 160：增强阶段不再静默**
   - `onEnhanceProgress` 回调（进入/完成/超时），UI 不再停在分块最后一条；
   - `ENHANCE_TIMEOUT_MS = 600000`（10 分钟）兜底，超时降级纯统计，不无限等。

**真实运行时证据**（同一本书、同一配置、修复后）：

| 指标 | 修复前 | 修复后 |
|---|---|---|
| `workerCalls` | 0 | **202+（持续增长）** |
| `totalWorkers` | 0 | **2** |
| `inPhase`（分块统计阶段） | false | **true** |
| 6.5 分钟进度 | 卡死 27%（「向量增强中」） | **32.2%，持续推进** |

**架构说明（为什么不能更彻底）**：

向量增强仍需主线程 —— `VectorEnhancer` 持有 `EmbeddingProvider`（HTTP 客户端 +
限流器 + 缓存），无法随 Worker bundle 打包。要彻底 Worker 化需要把 provider
配置序列化进 Worker（含密钥），安全与复杂度代价都高。本轮的做法是
**把请求量从 O(块数×示例数) 降到 O(示例数)**，这是收益最大且风险最低的一步。

**仍未解决**：commercial / readability 没有向量逻辑，`getVectorEnhancer` 返回
null，分块路径会跳过向量（正确行为）。LLM 增强仍在主线程（每维一次，量级小）。

### 161（P0，已修）收尾阶段无保活，88% 被 watchdog 杀

**真实现象**（修复 156 后全本拆解）：68 分钟跑到 88%，8 个维度全部完成，然后：

```
task.status = failed
task.error  = "任务心跳超时，可能已中断"
book.breakdownStatus = interrupted
```

死在**收尾阶段**——最接近成功的地方。

**根因**：缺陷 157 的 keepAlive 加在 `processDimension` 内部（维度循环），
维度全部结束就 `finally { stopKeepAlive }`。但维度循环之后还有
`runZhuquePostCheck`（外部 API）、`flushBatchWrites`、报告写入——这些阶段
不调用 `emitProgress`，心跳停止刷新，120 秒后被判中断。

**修复**（两层）：

1. **任务级保活**：`startWatchdog` 里一并 `startTaskKeepAlive(taskId)`，
   `stopWatchdog` 里停止。覆盖从任务开始到终态的全过程。
2. **任务级保活要刷进度戳**：收尾阶段确实在工作、只是没有 progress 事件。
   若只刷 `lastSeenAlive`，15 分钟后会被 `STALL_TIMEOUT` 判死锁（缺陷 159 的判据）。
   所以任务级保活用独立定时器，同时刷新 `lastSeenAlive` 与 `lastProgressAt`。
3. **引用计数**：任务级与维度级保活会重叠，`keepAliveDepth` 确保维度结束
   不会误停任务级定时器。

**真实运行时验证**（同一本书、同一配置）：

| 轮次 | 结果 | 说明 |
|---|---|---|
| 修复 156 后 | **failed @ 88%** | `任务心跳超时`，收尾阶段被杀 |
| 修复 161 后 | **completed 100%，77 分钟** | 跨过 88% 跑完全部 8 维 + 收尾 |

**三轮修复的完整收益链**：

| 阶段 | Worker | 结果 |
|---|---|---|
| AR77 第五阶段（基线） | 0 | 133 分钟，全主线程 |
| + 缺陷 148（Worker 能加载） | 1 | 仍主线程（LLM 全维降级） |
| + 缺陷 156/160（分块 Worker + 向量合并） | 2，707 次调用 | 88% 时被 watchdog 杀 |
| + 缺陷 161（任务级保活） | 2，707 次调用 | **completed 100%，77 分钟** |
## 第十二阶段：修复自引入的向量抽样回归 + 候选名噪声（AR77 第九阶段，2026-12-08）

用户提问：「将架构限制改掉会降低生成质量吗。」复核后**发现上一轮我自己引入了一个质量回归**，
并顺带查出两个存量输出质量问题。本阶段全部以真实输出验证。

### 162（P1，已修）向量增强收到抽样文本，段落索引全部错位

**这是我上一轮（缺陷 156）引入的回归。**

缺陷 156 把分块路径改成「块级纯统计（Worker）+ combine 后向量一次」时，
向量增强收到的是 `sampleTextForLLM(text)`——**≤1.6 万字的抽样**
（首 8000 + 中 4000 + 尾 4000，中间带「……省略……」标记）。

但三个维度内部按**全文坐标系**使用段落：

| 维度 | 用法 | 抽样后的后果 |
|---|---|---|
| `foreshadow` | `paragraphs[f.firstAppearance.paragraphIndex]` | **绝对索引越界**，退化成名字兜底或取到无关段落 |
| `rhythm` | `paragraphs[curve[i].paragraphIndex]` | 同上，情绪曲线与段落失配 |
| `structure` | `splitParagraphs(text)` 切 15 段算起承转合；`chapter.startPosition * text.length` 切章节 | **段落/章节比例全错**，起承转合判定失真 |

**实测证据**（30 万字样本）：`firstAppearance.paragraphIndex` 取到 141/330/1035，
而抽样文本只有约 200 段 —— 索引全部越界。

**修复**：

- 每个 `enhanceWithVector(baseResult, text, fullText?)` 增加第三个参数 `fullText`；
- `foreshadow` / `rhythm` / `style` 内部改用 `splitParagraphs(fullText ?? text)`；
- `structure` 的三线结构与 QCCH 直接用 `fullText` 做比例切分；
- `SchedulerSegmentIntegration` 分块路径把**全文**传进去（不再传抽样）；
- 不传时退回 `text`（`analyzeWithVector` 旧路径里 text 就是全文，行为不变）。

**真实运行时验证**（30 万字样本）：

```
起承转合：起 0–20%（章 0-14）/ 承 20–32%（16-24）/ 转 32–62%（26-49）/ 合 62–100%（51-81）
章节单元 84 个，比例连续无断裂
伏笔 24 条，paragraphIndex 141/330/1035 与 position 0.021/0.051/0.165 成比例
```

### 163（P2，已修）伏笔候选名带量词/结构助词

真实输出里混着这些「实体名」：

```
传说中的      ← 4 字，通过了 name.length > 4 检查；且被判成 character 后
                `filterNoiseForeshadows` 对 character 跳过名词上下文打分 → 完全免检
两柄北冥剑    ← 正则 [一-龥]{1,4}剑 把数量词一起抠进来
入阶的法宝    ← 带结构助词，核心词在后
中的北冥剑    ← 切片残留
入流的法宝
```

**修复原则：语法结构判定，不是名单**（换题材同样成立）：

1. 以数量词开头（两/三/几 + 柄/件/把/本/枚…）→ 数量短语，不是名字；
2. 含 `的/之/得` → 修饰结构；
3. 以 `的/得/之/着/了` 结尾 → 修饰短语；
4. 以「地」结尾需谨慎：`太古禁地` / `北方荒地` 是合法地点名，
   只在**不以地点后缀结尾且长度 ≥ 4** 时判否。

**真实效果**（30 万字样本）：24 条 → 19 条，噪声全清：

| | 修复前 | 修复后 |
|---|---|---|
| 传说中的 | ❌ 在 | ✅ 剔除 |
| 两柄北冥剑 / 入阶的法宝 / 入流的法宝 / 中的北冥剑 | ❌ 在 | ✅ 剔除 |
| 女娲图 / 滴水经 / 赤明九天图 / 万里无踪符 / 纪宁 / 纪巫玉 / 尉迟雪 | ✅ | ✅ 保留 |

**回归测试**：`ar77-foreshadow-paragraph-index` 5 条（含 structure QCCH 章节切分）、
`ar77-foreshadow-candidate-noise` 6 条（含「禁地不被误杀」的保护用例）。
全量 1275 文件通过。

### 关于「结构算法」与「消费路径」的核实（用户明确要求）

- **结构算法**：起承转合四段比例、章节范围、章节单元数在真实 30 万字样本上
  全部合理且连续，未因本次改动发生偏移。
- **消费路径**：`ForeshadowAnalysisResult` / `StructureAnalysisResult` 经
  `saveAnalysisToMarkdown` 落盘到 `伏笔梳理.md` / `结构拆解.md`，
  再由借用/规划/上下文模块读取（`plan-book-modal.ts` 的 `readForeshadowsSummary`、
  `co-writing-view.ts` 的 `ForeshadowSnapshot`、`knowledge-detail-modal.ts` 等）。
  产出物有实际下游，不是只写不读。

### 164（P1，已修）分块结果的局部位置被当成全文位置，报告显示「起：第1-1574章」

**真实现象**（65 分钟那次全本拆解产出的 `结构拆解.md`）：

```
| 起 | 0%  | 20%  | 第1-1574章 |
| 承 | 20% | 39%  | 第5-1577章 |
```

全书 1580 章，「起」段（0–20%）不可能是第 1-1574 章。

**根因**：`structure` 维度会走分块路径（517 万字 → 74 块）。
每块内部的 `qcchSegments` / `rhythmUnits` 的 `startPosition`/`endPosition`
都是**块内局部比例**（0–1，因为 `detectRhythmUnits(text, blockText.length)`）。

`IncrementalResultAggregator` 对 `qcchSegments` 只做 `flatMap` 拼接、不换算位置。
于是聚合结果里 74×4 = 296 条区间，第 1 条的 `endPosition` 是某块的块内值
（可能接近 1）→ 报告把 0.999 换算成「第 1574 章」。

**为什么以前没暴露**：这个缺陷只在 `shouldSegment` 为 true 时触发。
本次修复（缺陷 156）让分块路径真正生效后，structure 也走了分块，问题才显现。

**修复**：`SchedulerSegmentIntegration` 在 combine 之前调用
`normalizeSegmentPositions(results, results.length)`：

```
global = (blockIndex + local) / totalBlocks
```

注意用 **`results.length`（实际块数）而非 `estimateSegments`（估算值）**——
后者与实际切出的块数不一致，会把位置算出 > 1。

**真实运行时验证**（60 万字样本，22 块）：

| 指标 | 修复前 | 修复后 |
|---|---|---|
| `qcchSegments` 最大 endPosition | 越界（≥1 且混乱） | **1.0** |
| 区间单调性 | ❌ 不单调 | **✅ 严格递增不重叠** |
| `rhythmUnits` 最大 endPosition | 2.111（超 1） | **0.864** |

章节名抽查为真实章节（第一章 地府 / 第二章 投胎 / …），174 条 / 166 唯一 —
重复来自原书多卷同名章节，属真实结构。

### 165（P1，已修）世界观设定条目大量重复 + 斜杠拼接

**真实现象**（`伏笔库.md` 的「世界观设定」113 条）：

```
草原      ← 出现 7 次（同一实体）
观        ← 出现 10 次（单字泛词）
覆灭      ← 出现 4 次（动词）
观/草原 / 家族/观 / 河流/草原 / 纪元/历史/崛起   ← 斜杠拼接 6+ 条
```

真实具名设定只有约 20 条。

**两处根因**：

1. `extractWorldbuilding` 按**位置邻近**把关键词聚簇，每个簇直接产出一条。
   同一实体出现在不同段落 → 多个簇 → 多条重复，且**从不做全局合并**。
2. 簇名用 `keywordsArr.slice(0, 3).join('/')` 拼接，于是：
   - 同一组词换个顺序就成「另一个条目」（`观/家族` vs `家族/观`）；
   - 单字泛义词混进名字。

**修复**：

- **簇内每个关键词各自成条**（簇只负责定位「这一段有哪些设定词、各几次」，
  不该把多个实体捏成一个名字）；
- **按 name 全局合并**：首次位置取最早、提及次数累加、章节去重合并；
- 单字条目丢弃（中文单字几乎都是词素，构不成具名设定）；
- **去重后重算类别分布**，避免报告头部写「共 150 条」而类别分布按原始计数累加。

**真实运行时验证**（60 万字样本）：

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 总条目 | 113（含大量重复） | **150，全部唯一** |
| 重复条目 | 草原×7 / 观×10 / 覆灭×4 | **0** |
| 斜杠拼接 | 6+ 条 | **0** |
| 单字条目 | 10 条 | **0** |
| 类别分布之和 | 与总条目不一致 | **= 150** |

样例：都城 / 河流 / 深渊 / 山脉 / 家族 / 城池 / 丛林 / 大海 / 岛屿 / 湖泊 / 城墙 / 山谷。

**回归测试**：`ar77-worldbuilding-dedup` 6 条（去重 / 无斜杠 / 无单字 /
提及次数累加 / 真实设定不误杀 / 短文本不崩）。
## 第十三阶段：把「输出内容正确」做成门禁（2026-12-09）

### 背景：第九阶段暴露的不是 bug，是验证体系缺失

用户追问「这个真实提醒暴露了什么问题」后，用证据复核了当时的测试：

| 证据 | 数据 |
|---|---|
| `foreshadow-deconstructor.test.ts` 断言分布 | `toBeDefined`×12、`toBeGreaterThan(0)`×5、精确断言仅 22 |
| e2e 对报告的断言 | `readText(...).length` —— 只量字节数，100 字节和 100 万字节都算通过 |
| 结构维度 e2e 覆盖 | **一次都没出现**（`结构拆解.md` 未被任何 e2e 读取） |
| 单测文本规模 vs 真实 | 小样本几百字 / 3 章 vs **517 万字 / 1580 章 / 单块 5 万字** |

结论：**测试的观测面停在「有没有」，从没下沉到「值对不对」。**
162/163/164/165 四个缺陷全部满足「任务 completed + 报告写出来了 + 内容是错的」，
而每一个都能绕过 `toBeDefined` / `length > 0`。

更根本的是：**分块路径此前从未在生产环境跑通过**（Worker 加载失败 → 一直退主线程
且主线程也是全文跑，不分块）。缺陷 156 让它真正生效后，**合并代码是第一次被真实数据检验**，
于是积压的 164（位置未归一化）、165（跨块重复）同时暴露。

### 新增门禁 `check:report-content`

**判据**（`scripts/lib/report-content-lib.mjs`，纯函数、无 IO）：

| 报告 | 判据 | 直接防的缺陷 |
|---|---|---|
| 起承转合 | 4 段齐全、依次为起承转合、覆盖 0–100%、段间连续（容差 1%）、**章节号与百分比成比例（容差 8 个百分点）** | 164 |
| 世界观设定 | 无重复、无斜杠拼接、无单字、无以结构助词结尾 | 165 |
| 伏笔列表 | 无重复、无数量词开头、无结构助词 | 163 |

**关键设计：反向自检 + 假绿防线。**

1. `tests/fixtures/reports/_negative/` 下的**已知坏样本必须被判出问题**——
   否则说明门禁本身失效。这是防止「门禁写了个寂寞」的元判据。
2. **解析到 0 条 = 判失败**（伏笔报告两张表都空时）。
   实测踩过一次：解析器因节结束判据错误返回 0 条，整份含「草原×7 / 观×10 / 斜杠×7」
   的坏报告被「通过」。若不允许假绿，这次就不会漏。

**真实数据验证**（不是构造样本）：

| 输入 | 结果 |
|---|---|
| 真实 `结构拆解.md`（164 修复后） | ✅ 0 问题 |
| 真实 `伏笔库.md`（165 修复前的**存量产物**） | ❌ **3 条问题**：草原×7 / 斜杠×7 / 单字×10 |
| 把真实报告改成「起 0–35% → 第1-1574章」 | ❌ 拦下，报错精确到「差 64.6 个百分点」 |
| 把真实报告改成「起 0–95%（后面 35%）」 | ❌ 拦下，报错「不连续」+「差 60.9 个百分点」 |

其中「真实 `伏笔库.md`」被存为 `_negative/foreshadow-broken-165-real.md`——
**它证明判据对存量旧数据同样有效，不只是对新产物。**

### 新增规矩 R-T7（`docs/STANDARD.md`）

> **产出物必须做内容级断言**：凡生成用户可见文件的功能，测试不得只断言
> 「文件存在 / 条目数 > 0」，必须断言内容自洽（区间覆盖连续、条目无重复、字段成比例）。
> 报告样本放 `tests/fixtures/reports/`，已知坏样本放 `_negative/` 并须被门禁拦下。

已登记进 §三 门禁表；`check:standard-map` 双向校验通过。

### 顺带修掉的解析器 bug

`parseWorldbuildingNames` 的节结束判据原先写 `^###\s` 也 break，
导致从 `## 世界观设定` 起读时立刻被 `### 设定列表` 打断、**解析 0 条**。
改为只在**同级或更高级**标题（`^## ` 且非 `###`）退出。
这个 bug 正是「假绿」的成因——现已由「0 条即失败」兜底。
### 166（P1，已修）商业价值报告「各章字数全为 0」——分章正则匹配不到导出前缀

**真实现象**：517 万字书稿的 ：

73 万字的书不可能每章 0 字。

**根因**： 的正则要求  **严格在行首**：
^第[一-龥d]+[章部卷回折]
但真实书稿（导出工具产物）的分章行是  —— 「第」前面有 5 个字符的目录标记。
实测 1580 个章节行**一个都匹配不到**（）， 返回空 →
 早退返回空结果 → 三个  全 0。

**修法（不用白名单）**：允许章节标记前有**短前缀**（≤12 字符），但同时要求整行像**标题行**：
长度 ≤ 40、不含句读/引号。后两条排除正文里偶然出现的「第N章」——
实测该书正文里确实有  这类句子。
另外章节起始位置取「第」的位置而非前缀起点，避免章节正文带上导出标记。

**真实运行时验证**（60 万字样本）：

| 章节 | 修复前 | 修复后 |
|---|---|---|
| 第一章 | 0 | **4163** |
| 第二章 | 0 | **2429** |
| 第三章 | 0 | **3116** |
| 钩子强度 | 0 | **0.45** |

**回归测试**： 6 条（行首严格 / 带前缀 / 正文不含前缀 /
句子里的「第N章」不误判 / 过长行不误判 / 无标记返回空）。

### 167（P1，已修）伪角色 LLM 判了 0，却被统计置信度拉回阈值之上

**真实现象**：修完缺陷 166 后重新跑人设，报告里仍有人 158 个，前 15 名包含：


**两处叠加的根因**：

1. **校验被静默跳过**： 内部的 
   依赖实例上的 ；分块统计跑在 Worker（bundle 不含增强器），
   整段  为 false。**这是缺陷 156 的连带回归。**
2. **加权公式把否定拉回阈值之上**：
   
   「夏王朝」出场 556 次 → 统计置信度 1.0；LLM 判 0 → 
   → **照样落库**。而「周围」出场少些， 才勉强被删。
   **「出现很多次」恰恰是势力名/界域名的特征**，不该成为留存的理由。

**修复**：
-  在 **combine 之后**补一次角色校验（此时名单全局、主线程持有增强器）；
-  改为：LLM 置信度 < (0.3) 视为「明确否定」，
  **直接采用 LLM 值**，不做统计加权。

**真实探测数据**（验证阈值是否合理）：

| 候选 | LLM 置信度 |
|---|---|
| 纪宁 / 余薇 / 崔府君 / 孟婆 | **0.99** |
| 纪一川 | 0.58 |
| 周围 / 万象真 / 夏王朝 / 白学宫 / 高空中 | **0.01（全部）** |

LLM 判得非常干净——0.32 是**旧公式的加权产物**，不是 LLM 判断值。阈值 0.3 合理。

**真实效果**（60 万字样本）：

| | 修复前 | 修复后 |
|---|---|---|
| 角色数 | 158 | **22** |
| 伪角色 | 周围/万象真/夏王朝/高学宫/高空中 **全在** | **全部剔除（bad: []）** |
| 名单示例 | 混杂 | 纪宁 / 纪九火 / 尉迟雪 / 洞子启 / 北山百微 / 崔府君 / 孟婆 |

**回归测试**： 10 条（旧公式失效形态 / 新公式各阈值边界 /
真实探测值 / 真实案例对照）。
### 166（P1，已修）商业价值报告「各章字数全为 0」——分章正则匹配不到导出前缀

**真实现象**：517 万字书稿的 `商业价值.md`：

```
| 第一章 | 0 | 0 | 0 | ✅ 正常 |
| 第二章 | 0 | - | 0 | 目标清晰度: 0 |
```

73 万字的书不可能每章 0 字。

**根因**：`splitChapters` 的正则要求 `^第N章` **严格在行首**：

```ts
const chapterRegex = new RegExp(`^第[一-龥\\d]+[章部卷回折]`, 'gm');
```

但真实书稿（导出工具产物）的分章行是 `章节目录 第一章 地府` —— 「第」前面有 5 个字符的目录标记。
实测 1580 个章节行**一个都匹配不到**（`chapHits: 0`），`splitChapters` 返回空 →
`validateGoldenThreeChapters` 早退返回空结果 → 三个 `wordCount` 全 0。

**修法（不用白名单）**：允许章节标记前有**短前缀**（≤12 字符），但同时要求整行像**标题行**：
长度 ≤ 40、不含句读/引号。后两条排除正文里偶然出现的「第N章」——
实测该书正文里确实有 `    “就这。”黑牙指...第N章...` 这类句子。
另外章节起始位置取「第」的位置而非前缀起点，避免章节正文带上导出标记。

**真实运行时验证**（60 万字样本）：

| 章节 | 修复前 | 修复后 |
|---|---|---|
| 第一章 | 0 | **4163** |
| 第二章 | 0 | **2429** |
| 第三章 | 0 | **3116** |
| 钩子强度 | 0 | **0.45** |

**回归测试**：`ar77-chapter-prefix-split` 6 条（行首严格 / 带前缀 / 正文不含前缀 /
句子里的「第N章」不误判 / 过长行不误判 / 无标记返回空）。

### 167（P1，已修）伪角色 LLM 判了 0，却被统计置信度拉回阈值之上

**真实现象**：修完缺陷 166 后重新跑人设，报告里仍有人 158 个，前 15 名包含：

```
周围（方位词）、白学宫（机构名）、万象真（「万象真人」碎片）、夏王朝（势力名）、高空中（方位）
```

**两处叠加的根因**：

1. **校验被静默跳过**：`character-deconstructor.analyze()` 内部的 `verifyCharactersWithLLM`
   依赖实例上的 `llmEnhancer`；分块统计跑在 Worker（bundle 不含增强器），
   整段 `if (this.llmEnhancer && ...)` 为 false。**这是缺陷 156 的连带回归。**
2. **加权公式把否定拉回阈值之上**：
   ```ts
   blended = 原统计置信度 × 0.4 + LLM 置信度 × 0.6
   ```
   「夏王朝」出场 556 次 → 统计置信度 1.0；LLM 判 0 → `1.0 × 0.4 = 0.40 > 阈值 0.35`
   → **照样落库**。而「周围」出场少些，`0.8 × 0.4 = 0.32` 才勉强被删。
   **「出现很多次」恰恰是势力名/界域名的特征**，不该成为留存的理由。

**修复**：

- `SchedulerSegmentIntegration` 在 **combine 之后**补一次角色校验（此时名单全局、主线程持有增强器）；
- `applyVerifyResults` 改为：LLM 置信度 < `VERIFY_NEGATIVE_THRESHOLD`(0.3) 视为「明确否定」，
  **直接采用 LLM 值**，不做统计加权。

**真实探测数据**（验证阈值是否合理）：

| 候选 | LLM 置信度 |
|---|---|
| 纪宁 / 余薇 / 崔府君 / 孟婆 | **0.99** |
| 纪一川 | 0.58 |
| 周围 / 万象真 / 夏王朝 / 白学宫 / 高空中 | **0.01（全部）** |

LLM 判得非常干净——0.32 是**旧公式的加权产物**，不是 LLM 判断值。阈值 0.3 合理。

**真实效果**（60 万字样本）：

| | 修复前 | 修复后 |
|---|---|---|
| 角色数 | 158 | **22** |
| 伪角色 | 周围/万象真/夏王朝/白学宫/高空中 **全在** | **全部剔除（bad: []）** |
| 名单示例 | 混杂 | 纪宁 / 纪九火 / 尉迟雪 / 洞子启 / 北山百微 / 崔府君 / 孟婆 |

**回归测试**：`ar77-verify-negative-not-blended` 10 条（旧公式失效形态 / 新公式各阈值边界 /
真实探测值 / 真实案例对照）。
### 168（P1，已修）分数饱和：伏笔重要程度 16/20 条全是 100%、角色剧情推动主角与配角都是 100

**真实现象**（真实 517 万字书稿的 `伏笔库.md`）：

```
| 1 | 上升气流 | 功法伏笔 | 1766 | 100% | 未回收 |
| 2 | 打脸     | 爽点伏笔 | 814  | 100% | 未回收 |
| 3 | 废柴逆袭 | 流派伏笔 | 114  | 100% | 未回收 |
...
| 16 | 冷焰鼎华果 | 物品伏笔 | 28 | 100% | 未回收 |
| 17 | 可如果   | 物品伏笔 | 22   | 96%  | 未回收 |
```

前 16 条全是 100%，完全失去区分度。

角色维度同样：`纪宁`（2606 次提及）与 `纪一川`（458 次）的 `plotDrivingScore` **都是 100**。

**两处根因**：

1. **伏笔重要程度：连乘导致饱和**
   ```ts
   adjusted = base × emphasisMultiplier(2.0) × (1 + prefix×0.2) × typeWeight(1.2)
   ```
   一本书里绝大多数高频伏笔都满足 `count ≥ 20`、跨全书、首段含强调词、
   类型权重 1.2，于是 `1.0 × 2.0 × 1.0 × 1.2 = 2.4` 被 `clamp01` 压成 1.0。
   **三个乘数叠加把 base 推到 2.4 倍，全部撞上限。**

2. **角色剧情推动：硬编码饱和**
   ```ts
   return Math.min(hitCount / 50, 1);
   ```
   命中 50 次就满分。纪宁 2606 次提及、纪一川 458 次，都远超阈值 → 都是 100。

**修复**：

- **伏笔**：改「有界加成」——强调/前缀/类型权重以「最多把 base 抬到 1.0」的方式叠加
  （`boost = 1 + emphasis*0.15 + prefix*0.05`），保留 base 内部的 5 项加权差异。
- **角色剧情推动**：改为**相对归因**——以全体角色 `keyEventCount` 的最大值为分母
  （`hitCount / maxHitCount`），而不是硬编码 50。这样第一名 100、其余按真实比例递减。

**真实运行时验证**（60 万字样本，伏笔）：

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 满分条数 | 16 / 20 | **1 / 20** |
| 不同取值数 | 4 | **17** |
| 分布示例 | 100/100/100…96/93 | 100/81/74/73/72/70/70/64/64/62 |

### 新增门禁：分数饱和判据（`report-content-saturation.mjs`）

**为什么必须单独一类判据**：上面两个缺陷的字段值都「在 0–100 范围内」——
只查范围的判据完全抓不到。必须看**分布形态**。

判据（不依赖题材/书目）：

1. **饱和率**：等于上限的条目占比 > 70%（且上限确实等于理论最大值）→ 拦；
2. **零方差**：≥10 条取值完全相同 → 该字段没提供信息；
3. **离散度**：≥10 条但只有 < 2 种取值。

配套 `parseNumericColumn(markdown, { sectionPattern, columnLabel })`：
**按表头文字定位列**，不依赖列序——实测踩过表格加列导致读错列的问题。

已接入：伏笔「重要程度」、角色「综合得分」「剧情推动」、技巧「置信度」「质量分」。

**门禁立刻抓到我自己的正样本也是饱和的**（`foreshadow-ok.md` 取自修复前的真实报告），
说明判据有效；该样本已改为修复后的梯度形态。
### 169（P1，已修）别名把切片当同人：「纪宁连」「纪宁点头」被合并成纪宁的别名

**真实现象**（真实 517 万字书稿的人设报告）：

```
### 纪宁
- **别名**：纪宁恭敬、纪墨、纪墨轻轻、谢纪宁、纪宁急切、纪墨连、纪宁点头、石矿脉、
  纪宁连、石头、纪宁当即、拜见师祖。、低沉、纪宁暗、纪宁低声、传音、是血神教。、
  随即、纪宁怒、尉迟雪、金色雾、万宝金…
```

五十多条「别名」里混着四类完全不同的东西：

| 类别 | 例子 |
|---|---|
| 切片残片 | `纪宁连`、`纪宁一`、`宁连解释` |
| 动作短语 | `纪宁点头`、`纪宁皱眉`、`纪宁当即` |
| **其他角色名** | `尉迟雪`、`白叔` |
| 普通词 | `石头`、`传音`、`随即` |

**三处叠加的根因**：

1. `isSameCharacter` 的包含关系判据：只要 `minLen >= 2` 且长名以短名开头就判同人
   → 「纪宁」与「纪宁连」判成同一角色；
2. 相似度判据：`similarity >= 0.6` 且共现低 → 同人。「纪宁」vs「纪宁连」相似度
   2/3 ≈ 0.67，**又中**；
3. 合并时把被判定重复的角色名整个塞进 `aliases`。

**修复（三层收紧）**：

1. 包含关系要求长名只比短名**多 1 字**（多 2 字以上是切片）；
2. 多出的那个字若是**动词/助词/方位词**（复用已有 `VERB_PREFIX_CHARS` /
   `VERB_SUFFIX_CHARS`）→ 判否；
3. **独立出现校验**（关键）：真别名会在文中独立指代，切片只紧跟主名。
   统计长名出现时前一个字是否为「普通汉字且不属于短名」——切片几乎为 0。
   注意：前一个字是**标点**时也不算独立（实测「纪宁连」的 5 次出现全是
   `「黑伯。」纪宁连喊道` / `母亲。」纪宁连道` 这类句子/引号开头的主语位置）。
4. 相似度阈值 `0.6 → 0.85`（只有差 1 字才够格）。

**真实效果**（60 万字样本）：

| | 修复前 | 修复后 |
|---|---|---|
| 纪宁别名 | 50+ 条切片 | **0 条** |

### 170（P1，已修）亲属关系套错人：30 条关系里 12 条「父亲」、9 条「母亲」

**真实现象**：同一份人设报告的关系网里，30 条关系中 **12 条「父亲」+ 9 条「母亲」**
——书里根本没有这么多亲子对。

**典型误判原文**：

```
「这是你白叔，是你父亲的生死兄弟，对你也有救命之恩。」 → 「纪宁-白叔：父亲」
「母亲，还有你白叔，会在上面看着你。」                → 「纪宁-白叔：母亲」
```

**根因**：`detectRelationType` 的判据是「A 与 B 在 **150 字窗口**内共现 +
窗口里出现过亲属词」。**「窗口里出现父亲」完全不代表「A 是 B 的父亲」**——
亲属词被归属到了错的人。

**修复**：词必须与**两个名字都紧邻**。

1. 上下文收窄到**句子**（不跨 `。！？；`）；
2. 关系词与 nameA、nameB **各自**之间至多 4 个非标点字符（逗号也算边界）；
3. 两条同时成立才判。

**真实效果**：

| 关系 | 修复前 | 修复后 |
|---|---|---|
| 父亲 | 12 条 | **2 条** |
| 母亲 | 9 条 | **1 条** |

**验证样例**（`纪宁的父亲是纪一川，母亲是尉迟雪。`）：

| 关系对 | 判定 |
|---|---|
| 纪宁–纪一川 | **父亲** ✓ |
| 纪一川–尉迟雪 | null ✓（没有亲属词紧邻两人）|
| 纪宁–尉迟雪 | null（并列句第二对未合并——**宁可漏报不误报**）|

**已知限制（如实记录）**：并列句式（`A 的父亲是 B，母亲是 C`）里的第二对
目前识别不出。要正确解析需要句式级配对（把「的X是Y，Z是W」拆开），
这是后续可做的优化；当前取向是「宁可漏一个关系，也不要造一堆错关系」。
### 171（P1，已修）关系类型判定改为 LLM —— 规则版漏并列句、错配代词

**用户要求**：

> 「那就把所有归类都用上 llm。甚至很多使用排列的都使用 llm、因为本质上就是要做一个
> 使用 llm 写小说的工具。其余一切的代码都是为 llm 写小说服务。所有使用什么黑名单，
> 白名单，都不如直接使用 llm 直接进行分析。」

**规则版做不到的两件事**（缺陷 170 修完后立即暴露）：

1. **并列句识别不出**：`纪宁的父亲是纪一川，母亲是尉迟雪。` 里「母亲」与「纪宁」
   隔着逗号 → 纪宁-尉迟雪 判 null（漏）。
2. **代词归属猜不准**：`「这是你白叔，是你父亲的生死兄弟」`——「父亲」属于「你」，
   不属于「白叔」。规则只能靠间距，语义上分不清。

而中文关系表达无穷多（「乃其生父」「正是家母」「结拜兄弟」「师徒名分」），
**任何规则表都补不全**。

**分工设计**（关键：不是把一切都丢给 LLM）：

| 环节 | 谁做 | 理由 |
|---|---|---|
| 角色对筛选 | **规则** | 共现率 > 0.01 或规则命中关系词 → 避免 O(n²) 全量送检 |
| 关系类型判定 | **LLM** | 语义判断，规则补不全 |
| 失败降级 | **规则** | LLM 不可用时不阻塞拆解 |

**实现**：

- `buildRelationTypePrompt(pairs)`：每对给 2 段共现上下文（每段 ≤120 字），
  prompt 明确三条要点——称谓归属、并列句拆开、不要过度推断。
- `LLMEnhancer.classifyRelationsWithLLM(pairs)`：批量判定（每批 16 对）、
  结果缓存、非法 relation 归一化为「互动」、置信度 clamp。
- `CharacterDeconstructor.analyzeRelations` 改为 async：规则筛候选 → LLM 判 →
  合并（LLM 优先，规则兜底，`confidence >= 0.3` 才采纳）。

**真实 LLM 验证**（同一段并列句）：

| 关系对 | 规则版 | **LLM 版** |
|---|---|---|
| 纪宁–纪一川 | 父亲 ✓ | **父亲 (0.95)** ✓ |
| 纪宁–尉迟雪 | **null（漏）** | **母亲 (0.95)** ✓ |
| 纪一川–尉迟雪 | null ✓ | **互动 (0.2)** ✓ |
| 纪宁–白叔 | 父亲 ✗（错配） | **互动 (0.5)** ✓ |

**真实书稿验证**（30 万字样本）：

```
纪宁-纪一川: 父亲      ← 用户举的例子，正确识别
纪宁-崔府君: 互动
纪一川-崔府君: 互动
```

28.7 秒完成，3 条关系全部合理（对比修复前的 30 条噪音）。

**回归测试**：`ar77-relation-llm` 8 条（prompt 含三条要点 / 枚举闭集 / 上下文截断 / 空上下文安全）。
### 172（P1，已修）伏笔类型判定改为 LLM —— 规则版同时误判与漏判

**用户要求**（承接上一条）：

> 「把所有归类都用上 llm……所有使用什么黑名单，白名单，都不如直接使用 llm 直接进行分析。」

**旧实现**：7 层关键词/后缀匹配

| 层 | 依据 |
|---|---|
| 1 | 用户自定义配置 |
| 2 | 角色上下文（对话标签） |
| 3 | 题材伏笔关键词 |
| 4 | `ITEM_SUFFIXES` 剑/刀/丹… / `SKILL_SUFFIXES` 经/法/诀… |
| 5 | `MYSTERY_CHARACTER_KEYWORDS` |
| 6 | `SETTING_KEYWORDS` 秘境/禁地… / `EVENT_KEYWORDS` 预言/诅咒… |
| 7 | 上下文打分兜底 |

**实测后果**（《莽荒纪》）：

| 候选 | 规则判定 | 实际 |
|---|---|---|
| `这令` | 硬塞某个类型 | 碎片（「这」+「令」）|
| `就已经` | 硬塞 | 副词短语 |
| `持着北冥剑` | **item**（撞上「剑」后缀）| 碎片（「持着」+「北冥剑」）|
| `一百黑白丹` | **item**（撞上「丹」）| 数量词短语 |
| `万象真` | **character** | 「万象真人」被切断 |

**双重失效**：撞上后缀就误判；换题材后缀表又全失效（西幻的「魔杖」「卷轴」不在表里）。

**修复**：

- 规则只做**候选筛选**（出现频率 + 段落数），类型判定交给 LLM；
- 关键：LLM 有一个规则**没有的选项** `other` —— 判 `other` 的候选**直接剔除**。
  规则必须给每个候选塞一个类型，所以永远造不出「这不是实体」这个结论。
- 只把高频候选送检（上限 120 个），批量 20 个/次，结果缓存。

**真实 LLM 验证**（6 个候选，2.1 秒）：

| 候选 | LLM 判定 |
|---|---|
| `这令` | **other (0.9)** ✓ 剔除 |
| `就已经` | **other (0.95)** ✓ 剔除 |
| `持着北冥剑` | **other (0.9)** ✓ 剔除 |
| `一百黑白丹` | **other (0.95)** ✓ 剔除 |
| `纪宁` | character (0.95) ✓ |
| `女娲图` | skill (0.9)（判为观想法，可接受）|

**真实书稿验证**（30 万字样本）：

| | 修复前 | 修复后 |
|---|---|---|
| 伏笔条目 | 19（含噪声）| **13** |
| 噪声 | 这令/就已经/持着北冥剑/一百黑白丹 在 | **全部剔除（bad: []）** |
| 耗时 | — | 15.3 秒 |

保留的 13 个：女娲图 / 滴水经 / 赤明九天图 / 纪宁 / 纪巫玉 / 双剑 / 风翼遁法 /
滴水剑 / 万里无踪符 / 水火莲花 / 尉迟雪 / 道符 / 弯刀。

**回归测试**：`ar77-entity-type-llm` 8 条（`other` 枚举必须存在 /
碎片、数量词、方位词三条判据 / 上下文截断）。
### 173（P1，已修）风格维度的 LLM 结论从来没被消费——写进结果但没人读

**真实现象**：`buildStylePrompt` 只让 LLM 输出：

```json
{"styleKeywords":["古风","武侠","简练","冷峻"],"rhetoricFeatures":["比喻","短句急促"]}
```

但这两个字段在 `StyleAnalysisResult` 里**没有任何消费方**——`enhanceResult`
的浅合并把它们塞进结果对象，然后没人读。

而用户真正看到的风格结论 `overallStyle.primaryStyle` 一直由规则版产出：

```
primaryStyle: "苍茫"      ← 题材关键词命中
confidence: 1             ← 规则硬给 1.0（其实没有「把握」这个概念）
```

即：**LLM 每本书都跑了一次风格增强、花了钱，结论却写进一个死字段。**

**修复**：

1. prompt 直接输出 `primaryStyle` / `secondaryStyle` / `confidence`，
   `styleKeywords` / `rhetoricFeatures` 降为补充字段（向后兼容）；
2. 新增 `applyLlmOverallStyle`：把 LLM 结论合并进 `overallStyle`——
   LLM 有结论就用 LLM 的；缺字段或 `confidence < 0.3` 时保留规则结果；
3. `styleScores` 保留规则版分布（LLM 只产主/次判定，不产分布）。

**真实运行时验证**（30 万字样本，3.5 秒）：

| | 修复前 | 修复后 |
|---|---|---|
| primaryStyle | `苍茫`（题材关键词命中）| **`快节奏`**（LLM 判定）|
| secondaryStyle | — | **`白描`** |
| confidence | `1`（规则硬给）| **`0.72`**（LLM 自评）|

**踩到的坑（记录下来）**：第一次验证时 LLM 仍返回旧格式，原因是
`plugin:reload` 不替换已加载模块 —— 需要 `app:reload` 完整重载。
这与仓库既有教训一致（「plugin:reload 不会替换已打开视图里的旧闭包」）。

### 关于 `determineStructureType` 不改的判断（说明取舍）

`determineStructureType` 按卷/章数量阈值判（3 卷 50 章 → 长篇多卷结构）。
这一处的输入是**纯数字**，规则判得比 LLM 更快更准，且不存在语义歧义。
**不值得改**——把机械判断交给 LLM 只会更慢更贵且更不稳。

这与用户「所有归类都用 LLM」的原则不冲突：原则针对的是**语义判断**
（是不是人名/什么关系/什么类型/什么风格），而不是**计数映射**。
### 174（P1，已修）四个维度共用「写作风格」prompt，产出语义错配的垃圾字段

**真实现象**：

```ts
// 旧 mapToLLMDimension
if (dimension === 'technique' || 'structure' || 'commercial' || 'readability') return 'style';
```

四个完全不同的维度都被塞进**写作风格** prompt。实测给 technique 维度
（技法计数数据）喂 style prompt，LLM 返回：

```json
{"primaryStyle":"白描","secondaryStyle":"快节奏","confidence":0.42,
 "styleKeywords":["短句","动作描写","简洁","武侠","数量具象","直白"]}
```

**全是写作风格，与技法毫无关系。** 这些字段被浅合并进技法结果对象，
成为无人读取的垃圾字段（`styleKeywords` 在任何维度都没有消费方）。

**修复**：只有 `style` / `rhythm` / `foreshadow` 走通用增强（它们有对应的
结果字段消费）；其余维度**返回 null 表示跳过**：

| 维度 | 处理 | 理由 |
|---|---|---|
| style | 增强（style prompt）| `overallStyle` 消费 |
| rhythm | 增强（rhythm prompt）| `events`/`pacing` 消费 |
| foreshadow | 增强（foreshadow prompt）| `llmForeshadowHints` 消费 |
| character | **跳过** | 已有专属的人名校验 + 关系判定两个 LLM 调用 |
| technique / structure / commercial / readability | **跳过** | 无专属 prompt，统计结果已充分 |

跳过时**不发「增强中」进度**（避免 UI 误导用户以为在做增强）。

**真实运行时验证**：

| 维度 | 修复前 | 修复后 |
|---|---|---|
| technique | 结果里混入 `primaryStyle`/`styleKeywords` | `techKeys: ["techniques"]`，**无泄漏** |
| style | 正常增强 | 仍正常（`primaryStyle`/`confidence` 都在）|

### 175（P1，已修）character 维度错用「单角色人格」prompt

**同源问题**：`buildPersonalityPrompt` 输出 `{ personality: string[], evidence: string[] }`，
是**针对单个角色**的人格特征；而 character 维度传入的是整个
`CharacterAnalysisResult`（含全部角色）。

浅合并后 `result.personality` 成了**结果级字段**，但 `CharacterAnalysisResult`
根本没有这个字段（`Character` 才有）——又是一次语义错配。

**修复**：character 也从通用增强里移除（见上表）。

### 三个从未被调用的 prompt（登记，未删）

`buildGoalsPrompt` / `buildAbilitiesPrompt` / `buildGenrePrompt` 三个 prompt
在代码里**没有任何调用方**（只有 `case` 分支）：

| prompt | 输出字段 | 消费方 |
|---|---|---|
| goals | `shortTermGoals` / `longTermGoal` | **0 处** |
| abilities | `abilities` / `categories` | 0 处（`abilities` 是 Character 级字段，非结果级）|
| genre | `genreId` / `detectorSignals` / `keywords` | 0 处（`genre-detector.ts` 用关键词表，未接 LLM）|

**判断**：不删（可能是未来要接的），但**登记为「未接入」**。
`genre` 的**功能**有价值（题材自动识别），但当前 `genre-detector` 走关键词表——
若要接，应按 171/172 的模式做「规则初筛 + LLM 判定 + 降级」。
## 第十八阶段：nouns 提取的探索与结论（AR77，2026-12-10）

### 背景

`extractNounsFromParagraph` 是切片噪声的**源头**——它用「后缀正则抠词」
（`[一-龥]{1,4}` + 剑/刀/丹/经/法…），产出 `纪宁已经`、`透过书`、`可是如果` 这类垃圾。

### 两次失败的尝试（记录过程，避免后人重犯）

**尝试一：加「末字不能是动词/副词」判据**

构造了 60 字的动词末字集，实测：候选池 154 → 124，**只砍掉 30 个**。
原因：垃圾的末字五花八门（`透过书` 的「书」、`新书` 的「书」不是动词），
规则永远补不全。

**尝试二：复用缺陷 169 的 `appearsIndependently`（独立出现校验）**

实测对 10 个样本的判定：

| 候选 | 真实 | 判据结果 |
|---|---|---|
| 纪宁已经 / 你已经 / 纪宁抓 / 透过书 / 可是如果 | 垃圾 | false ✓ |
| **一川皱眉** | 垃圾 | **true ✗** |
| **赤甲** | 真实体 | **false ✗** |

两个方向都判错。根因：**「是否独立出现」与「是否完整名词」不是同一个判据**。

### 结论：不该再改 nouns 提取的规则

两次尝试都是死路，根因是**用规则模拟语义判断**——这正是这十几轮反复验证的教训。

**当前的分工已经是对的**：

| 环节 | 谁做 | 说明 |
|---|---|---|
| 候选抽取 | 规则（后缀正则）| 粗筛，允许有噪声 |
| 候选取 Top 120 | 规则（按出现频率）| **成本控制点** |
| 类型判定 + `other` 剔除 | LLM（缺陷 172）| 语义判断，能剔垃圾 |

即：**规则负责「多产出」，LLM 负责「挑对的」**。候选池有噪声不是问题，
因为 172 的 LLM 会剔除（实测 `这令`/`就已经`/`持着北冥剑`/`一百黑白丹` 全判 other）。

成本也已控制：只送 Top 120（6 批 × 20），不是把 154 个全送，更不是逐段送。

### 唯一未解决的：真实体因后缀表缺失而漏检

例如西幻的「魔杖」「卷轴」、科幻的「机甲」「星舰」——不在后缀表里，
**根本不会被抽成候选**，LLM 也无从判定。

这不是「提取得不干净」，是「提取得不到」。修法有两条：

1. **LLM 补漏**：给 LLM 段落文本，问「有哪些实体名是候选池外的」。成本翻倍
   （需按段/按块跑）。
2. **扩后缀表**：又是名单，违背原则，且换题材失效。

**判断**：暂不做。当前规则能覆盖主流网文题材（剑/丹/经/法/图/符/珠 等），
漏检发生在跨题材场景。若要做，应选方案 1（LLM 补漏），并控制为
「每块抽 1 次、只对高频段落」。
### 176（P1，已修）跨题材实体根本抽不到 —— 高频串挖掘 + LLM 挑实体

**用户要求**：「做，不可能只写一个题材。」

**问题**：`extractNounsFromParagraph` 用后缀正则（剑/刀/丹/经/法/图/符…），
换题材**根本抽不到候选**：

| 题材 | 真实体 | 后缀表覆盖 |
|---|---|---|
| 仙侠 | 女娲图 / 滴水经 / 风翼遁法 | ✅ |
| 西幻 | **魔杖 / 圣杯 / 卷轴** | ❌ 抽不到 |
| 科幻 | **机甲 / 星舰 / 跃迁引擎** | ❌ |
| 悬疑 | **录音带 / 档案 / 线索** | ❌ |

这不是「提取得不干净」（脏候选可由 172 的 LLM 剔 `other`），
是**「提取得不到」**——LLM 也无从判定不存在的候选。

**方案：从高频中文串反向捞**（不依赖任何题材词表）

1. 统计全文 **2–4 字中文串**频次（滑动窗口，不是贪婪正则，避免长串吞短实体）；
2. 频次门槛随文本长度自适应（3 万字取 8 次，百万字取更高）——
   「反复出现＝值得关注」是任何题材都成立的结构性事实；
3. `isObviousNonEntity` 规则降噪（纯虚词串、报告用语）；
4. `dropSlicedStrings` 剔滑动窗口切片（含「显著更高频子串」的长串，
   如 `艾琳握紧法` 含高频 `艾琳`）；
5. LLM `mineEntitiesWithLLM` 最终判定，置信度 ≥ **0.6** 才采纳（比类型判定更严）。

**关键设计**：与后缀正则**互补而非替代**——后缀覆盖「低频长尾」，高频串覆盖
「题材外高频」。两条结果合并后才构成完整实体池。

**prompt 强化**：给「滑动窗口产物」单列一条判据，明确要求排除
「跨词边界拼接」（虚词开头结尾 / 名字+动词 / 动词+名词）。

**真实运行时验证**：

| 场景 | 结果 |
|---|---|
| **西幻测试文本**（10.8 万字）| **9 条全部真实体、零垃圾**：约里克 / 圣杯 / 水晶灯 / 传送符 / 废都 / 魔导学院 / 审判庭 / 艾琳 / 瓦伦丁 —— 其中 **8 个是后缀表完全抓不到的** |
| **仙侠回归**（30 万字）| 13 → **17 条**，新增 4 个真实体：紫府修士（境界名）/ 纪烈（人物）/ 北冥（地名）/ 孛子善（人物），噪声仍为 **0** |
| 耗时 | 15.3 秒 → 64.6 秒（多 5 批挖掘调用）|

**回归测试**：`ar77-entity-mining` 10 条（滑动窗口不吞短实体 / 频次自适应 /
虚词剔除 / 切片剔除 / 子串频次相近时保留 / 西幻场景能挖到后缀表外实体）。
## 第十九阶段：多题材八维通用性验证（AR77，2026-12-11）

### 验证方法

造 3 份题材语料（西幻 / 科幻 / 悬疑，各 2.4–3.6 万字），对每份跑全部 **8 个维度**，
逐维记录「是否报错 / 是否产出空 / 关键字段」——判据不能只看「跑通」，还要看**内容是否退化**。

### 结果：八维全部跑通，但抓出两个真实缺陷

| 维度 | 西幻 | 科幻 | 悬疑 |
|---|---|---|---|
| style | ✅ | ✅ | ✅ |
| rhythm | ✅ | ✅ | ✅ |
| technique | ✅ 但内容错 | ✅ 但内容错 | ✅ 但内容错 |
| structure | ✅ | ✅ | ✅ |
| character | ✅ 但内容全错 | ✅ 林昭(protagonist) | ✅ 周砚(protagonist) |
| foreshadow | ✅ 约里克 | ✅ 算法 | ✅ 周卫国 |
| commercial | ✅ | ✅ | ✅ |
| readability | ✅ | ✅ | ✅ |

### 177（P1，已修）人设提取对音译名完全失效

**真实现象**（西幻语料）：17 个「角色」里 **16 个是切片**：

```
丁低声 · 石戒指 · 张卷轴 · 丁皱眉 · 钟楼敲 · 金术士 · 文是第 · 丁抓住 · 文在她
```

而真实角色 `艾琳` / `瓦伦丁` / `约里克` **一个都没识别出来**。

**根因**：`extractNameCandidates` 用**姓氏表**（`SURNAMES` 百家姓）。「艾」「瓦」「约」
都不是常见单姓，音译名完全匹配不上。

**修复**：复用缺陷 176 的高频串挖掘——统计全文 2–4 字串 → LLM 挑
`kind === 'character'` → 并入候选池。与姓氏正则**互补**。

**真实效果**：

| | 修复前 | 修复后 |
|---|---|---|
| 角色数 | 17 | **3** |
| 内容 | 16 个切片 | **艾琳 / 瓦伦丁 / 约里克** |
| 真实角色识别率 | 0/3 | **3/3** |

### 178（P1，已修）技法识别「同词不同义」——三题材 Top 1 全是「系统流」

**真实现象**：西幻 / 科幻 / 悬疑三个题材跑技法维度，**Top 1 全是「系统流」**。

**根因**：`system_flow` 关键词表是 `['系统','叮','【','】','任务','奖励','宿主','面板']`，
但实测**只有「系统」命中**（其余全 0）：
- 科幻 50 次 → 那是「计算机系统」
- 悬疑 25 次 → 那是「公安系统」

**同词不同义**，关键词共现无法区分。同类问题广泛存在：
`笑`（搞笑 vs 冷笑）、`抱`（拥抱 vs 抱有希望）、`战斗`（战斗场景 vs 内心战斗）。

**修复**：规则产出候选 → LLM **只做复核**（给定候选判断是否真的存在），
`exists < 0.4` 剔除。prompt 明确列出「同词不同义」对照表。

**真实 LLM 判定**（悬疑）：

```
系统流 → exists=0，reason=「系统里的人」指公安系统，非金手指
```

**效果**：

| 题材 | 修复前 | 修复后 |
|---|---|---|
| 悬疑 | `系统流` | **空（该书确实没有技法场景）** |
| 西幻 | `系统流` | `悬念`（`系统流` 被剔）|
| 科幻 | `系统流` | `热血` + `系统流` |

**三个踩到的坑（记录）**：

1. **只传开头 1.2 万字** → LLM 把「悬念」也判 0（开头确实只有场景铺垫），
   全书技法被清空。修：采样改为「首 4k + 中 4k + 尾 4k」。
2. **保底策略错**：LLM 判掉超一半时「整体放弃复核」→ `系统流` 反而留下。
   修：改为「按 exists 排序保留前一半」。
3. **单技法的保底荒谬**：只有 1 个技法时 `max(1, ceil(1×0.5)) = 1` 强制保留。
   修：保底仅在技法数 ≥ 3 时生效。

**已知限制（如实记录）**：西幻/科幻的 `系统流` 仍可能保留——因为那是「保留一半」
策略选中的最高分项，而短文本里技法信号本身很弱（全书才 2–4 个候选）。
这不是判据错误，是**样本量不足**导致的取舍。真实长篇（几十上百个技法）不会有这个问题。
