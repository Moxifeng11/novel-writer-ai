# 名单清查总账（AR77 第二十阶段，2026-12-11）

> **文档性质**：历史快照（`-audit`）。这是 2026-12-11 一次全仓清查的时间点结论，
> 后续代码演进后允许过期；活文档是 `docs/STANDARD.md`。

## 0. 背景与判据

用户要求：

> 后续需要坚决杜绝使用名单类型的程序撰写。直接使用 llm 进行。
> 除了拆解程序其他模块也需要进行整体清查。分多轮，分派给多个 agent 最后合并二次清查。

**关键原则（本轮确立，建议升级为规矩）**：

> **不是「删名单」，而是「把名单从判断路径降级为召回路径」。**

| 判定 | 含义 | 动作 |
|---|---|---|
| **判断用** | 名单命中直接产出结论（分类/评分/标签/告警），后续无 LLM 复核 | 必须改造 |
| **召回用** | 名单只筛候选/过滤噪声，结论由其他逻辑或 LLM 定 | 可保留 |
| **语言基础** | 停用词/虚词/单字/后缀，用于分词或基础过滤 | 不该改 |
| **格式/协议常量** | frontmatter 字段名、状态枚举、表头、占位符 | 不该改 |

**为什么不能一刀切删名单**：

- 语言基础资源（`STOPWORDS_LARGE` 2,957 条 / `FUNCTION_WORDS` / `VERB_BLACKLIST`）
  是分词基础设施，换 LLM 成本极高且收益为零。
- 格式常量（表头别名、frontmatter 键）是**约定**，换 LLM 只会引入不稳定。
- 真正该改的是「**名单命中即结论**」——那才是「用名单代替思考」。

## 1. 底账（机器普查）

脚本：`tmp/scan-wordlists.mjs`（扫描 `const NAME = [...]` / `= new Set([...])`，
含 ≥3 个中文字面量）。输出：`tmp/wordlist-inventory.json`。

```
文件 73 个 | 名单 270 张 | 条目 11,881 条
```

前 12 大（按条目数）：

| 条目 | 张数 | 文件 |
|---|---|---|
| 5,503 | 24 | `engine/deconstructors/foreshadow-deconstructor.ts` |
| 1,236 | 20 | `engine/deconstructors/character-deconstructor.ts` |
| 1,136 | 12 | `engine/semantic-analyzer.ts` |
| 883 | 24 | `engine/style/style-features-v2.ts` |
| 328 | 16 | `engine/deconstructors/style-deconstructor.ts` |
| 308 | 10 | `engine/deconstructors/commercial-deconstructor.ts` |
| 278 | 1 | `engine/novel-analyzer.ts` |
| 205 | 2 | `engine/sentence-diversity-engine.ts` |
| 199 | 10 | `engine/deconstructors/structure-deconstructor.ts` |
| 199 | 8 | `engine/plot-completion-engine.ts` |
| 161 | 25 | `shared/format-constants.ts` |
| 126 | 6 | `engine/writing-quality-engine.ts` |

## 2. 六轮清查结果汇总

分派 5 个只读 agent（R1–R5）+ 主代理自查已改造三文件。

### R1：`semantic-analyzer.ts` + `style-features-v2.ts`（2,019 条）

**最重要的发现（改变了整轮优先级）**：

> `semantic-analyzer.ts` 的 1,136 条里，**1,081 条只在单元测试里执行**。
> 生产代码只有 2 个调用点：
> - `character-deconstructor.ts:1069` `filterNoiseWords`（4 张过滤表）
> - `character-deconstructor.ts:1736` `semanticSimilarity`（`CULTIVATION_WORDS` + 昵称表）

**结论：给死代码补 LLM 是净成本。** 正确处置是删除或标注 deprecated。

`style-features-v2.ts` 的 24 张里，15 张是判断用。P0 五项：
`FORESHADOWING_MARKERS`（省略号当伏笔）、`COMMON_WORDS`（50 词估生僻度）、
情绪四表（无否定/反讽）、`PROPER_NOUN_MARKERS` + `SETTING_INJECTION_WORDS`、
张力三表 + `climaxDistribution`。

### R2：`commercial` / `structure` / `rhythm`（631 条）

| 维度 | 是否有 LLM 复核 | 证据 |
|---|---|---|
| commercial | **完全没有** | 不导入 `LLMEnhancer`；`analyzeWithVector`（C:353-373）只 `isAvailable()` 探测后 `return baseResult`，是空壳 |
| structure | **完全没有** | 全文件 grep `llm/LLM` 为空；`enhanceWithVector` 只覆盖 3 块且依赖向量模型 |
| rhythm | **名义上有，实际无效** | `analyze` 末尾调了 `enhanceResult(..., 'rhythm')`，但 `buildRhythmPrompt` 只输出 `{events, pacing}`，这两个字段在 `RhythmAnalysisResult` 里不存在、全仓无消费方（违反 R-T8） |

额外发现：`rhythm-deconstructor.ts:2322` **`const isMain = Math.random() > 0.5;`**
——主线/支线切换类型是随机数，结果写进《节奏分析.md》表格。

### R3：`novel-analyzer` / `sentence-diversity` / `plot-completion` / `writing-quality`（808 条）

**结论**：这四个文件里**没有一条真正的「召回用」名单**——所有词表命中都直接
进入 `score` / `suggestion` / `needsAdjustment`。

P0：`writing-quality-engine.ts` 是唯一会变成**硬门禁并落盘**的名单链
（`quality_passed` 写进 frontmatter，65/70 门槛）。

最严重的一条：`DIALOGUE_MARKERS` 的正则 `marker + '["「『]'` **不认全角双引号 “”**，
且要求引号紧跟动词。`evaluateCharacter` 只认 `"` 和「」。

### R4：长尾 15 文件（约 570 条）

最高危：`conversation-engine.ts` 的 6 张意图词表用 `matchAny`（子串匹配），
`CONFIRM_WORDS` 含「确认」→ 用户回「**不确认**」会命中 → `buildIntent()` → **创建/覆盖项目**。

其它：`genre-classifier.ts` 的 `\b他\b`（中文里恒 0）、
`cross-volume-outline-validator.ts` 的「不设支线」触发 critical 并驱动 AI 重写整卷。

### R5：长尾 46 文件（270 条）

**46 个文件里只有 5 处是判断用**，其余 41 处是格式常量 / 召回用 / 语言基础。
还点出两个普查漏掉的高危项：`shared/character-rules.ts` 的
`APPEARANCE_CONTRADICTIONS`（直接产出 severity=high、confidence=0.9 的外貌矛盾告警）。

### 自查：已改造三文件（伏笔/人设/风格）

发现一个同类缺陷未修：`extractWorldbuilding` 的**召回与判断被同一张
`WORLDBUILDING_KEYWORDS` 绑死**——换题材抽不到，且把「覆灭/历史/纪元」硬塞进历史类。

## 3. 本轮已修（11 条，全部有真实运行时证据）

| 编号 | 优先级 | 问题 | 关键证据 |
|---|---|---|---|
| 179 | P1 | 世界观设定召回与判断绑死 | 莽荒纪 113 条设定里「覆灭/历史/纪元/观」全非设定；西幻 0 条 |
| 180 | P1 | 省略号被当伏笔 | 3,655,346 汉字里 `……` 13,962 次，真伏笔词 5 次（99.96% 是标点） |
| 181 | P1 | 全角引号对白 100% 漏检 | 63,983 处 `“`，旧实现 `dialogueCount = 1` |
| 181 | P1 | 描写密度实为虚词密度 | `DESCRIPTION_WORDS` 前 10 条是「的/了/着/是/在/有/很/都/就/又」 |
| 182 | P1 | 主线/支线靠 `Math.random()` | 同一文本每次拆解结论不同，且写进报告表格 |
| 183 | P1 | 单字「在」把场景地点分拉满 | 地点词命中 3,276 次，其中「在」3,104 = 94.7% |
| 184 | P2 | 修炼类同义硬编码触发角色误合并 | 4 词互判 0.85 ≥ 合并阈值 0.85 |
| 185 | P1 | 情绪强度分布可算出 220% | 高强度表 11 词不在正负表，分子不进分母 |
| 186 | P0 | 「不确认」直接建项目 | `matchAny` 子串匹配，`不确认`/`不确认创建` 均命中 `确认` |
| 187 | P1 | 中文代词信号从未生效 | 裸「他」774 次，`\b他\b` 命中 0 次 |
| 188 | P1 | 「不设支线」触发 critical 烧 AI | 子串命中「支线」→ 驱动 `ai-outline-generator` 重写整卷 |
| 189 | P2 | 张力三表 11 条重复计数 + 单字当专名 | 悬念∩转折 11 条；专名 13.34/千字，阈值 5 → 恒定报密集 |
| 190 | P1 | commercial 零 LLM 复核（60% 总分名单直出）| `analyzeWithVector` 是空壳；前三章 10 子分全由关键词命中数算 |
| 191 | P1 | 叙事顺序看段落任意位置命中 | 前 50 万字 136 段命中 → 段首仅 32 段（收紧 76%）；flashbacks 213→22 |
| 192 | P1 | rhythm 的 LLM 输出是死字段（R-T8）| `buildRhythmPrompt` 只产 events/pacing，接口无此字段、全仓无消费方 |
| 193 | P0 | 商业复核 LLM 结论被 key 不匹配全丢 | 注入后耗时 101ms→12.7s（真调了），但 10 子分一个没变；修复后 0/10→10/10，47.57→42.29 |
| 194 | P0 | 质量六维零 LLM（唯一落盘 quality_passed 的名单链）| 新增 evaluateWithLLM；Ollama 真实调用 key 匹配 6/6 |
| 195 | P1 | 角色名带 markdown 报两次 + 提取/判定词表两套 | 星号冒号被当名字；阵亡/现身提取不到 |
| 196 | P1 | 势力事件不校验主体 | 「万剑门崛起」给「玄天宗」过关；改为同句判据 |
| 197 | P1 | 题材混合被当设定冲突 | 都市修仙 score 36/warning 且 coverage 100% 自相矛盾 |
| 198 | P2 | 外貌「变化」被判 high 矛盾 | 黑发变白发/一夜白头被阻断；改转换语素豁免 |

## 3.5 真实运行时验收（2026-12-11，Ollama + 莽荒纪 12 万字）

> 规矩要求「单测绿 ≠ 可交付」。本轮做了真实 Obsidian + 真实 LLM 验收，
> 抓出一个单测测不到的缺陷（193）。

### 环境

- Obsidian 桌面端 4.98.0，插件已 `npm run build` + `disablePlugin`+`enablePluginAndSave` 硬重载
- LLM 走本机 Ollama `qwen2.5:7b`（云端密钥锁定态的标准做法）
- 文本：《莽荒纪》`写作知识库/莽荒纪/莽荒纪.txt` 前 12–30 万字
- 验收后配置已恢复（`deepseek-flash` + `vectorEnabled: true`）

### 结果

| 维度 | 耗时 | 关键产出 | 结论 |
|---|---|---|---|
| commercial | 244ms（纯规则）/ 11.3s（含 LLM） | 前三章 47.57 → **42.29** | 缺陷 193 修复后 LLM 生效 |
| rhythm | 1,982ms | 钩子 0、爽点若干 | 该文本切片无章末钩子（章末悬念词未命中） |
| structure | 295ms | order=mixed，flashbacks 22 / flashforwards 17 | 缺陷 191 生效（原 213/243） |
| foreshadow | 760ms | 伏笔 19、世界观 106 条 | 走纯规则（该实例未注入 LLM） |

### 缺陷 193（P0，已修）LLM 结论被 key 不匹配全部丢弃

```
注入 LLM 后耗时 101ms → 12,702ms（确实调了 12 秒）
但 10 个子分一个都没变（47.57 → 47.57）
```

根因：prompt 列表里只有中文 label，模型返回 `[{"key":"开篇冲突",...}]`，
而代码用英文 key（`openingConflict`）过滤 → 全部丢弃。

修复后：key 匹配 0/10 → **10/10**，总分 47.57 → **42.29**。
LLM 判定合理（`goldenFinger: absent`「文中没有明显金手指」、
`openingConflict: weak`「主要冲突在于纪宁被带到地府，后续发展不够明显」）。

### 三个真实运行时陷阱（记录）

1. **拆解默认走纯规则**：`deconstructionScheduler.llmEnhancer` 初始为空，
   需 `ensureLlmEnhancer()` 触发；直接调 `analyze` 不会创建增强器。
2. **本地模型被主动拒绝**：`looksLikeLocalModelName('qwen2.5:7b')` → true，
   增强器不创建并弹降级提示。这是设计决策（本地 7B 结构化输出成功率低）。
3. **`callAI` 不传 endpoint 会打到云端**：`callAI('qwen2.5:7b')` 报
   「supported API model names are deepseek-flash…」——模型归属依赖
   `resolveLlmCallOptions`，本地模型被拒后没有 callOptions。

```mermaid
flowchart LR
  A[analyze text] --> B{llmEnhancer 注入?}
  B -->|否| C[纯规则结论]
  B -->|是| D[buildCommercialReviewPrompt]
  D --> E[LLM 返回 key]
  E --> F{key 是英文?}
  F -->|是| G[匹配成功 → 调分]
  F -->|否| H[keyByLabel 回退]
  H -->|命中| G
  H -->|未命中| I[丢弃 → 结论不变]
```

---

## 4. 待办（按优先级，尚未改造）

### P0（未修，建议下一轮先做）

1. **`writing-quality-engine.ts` 的 6 个维度无 LLM 复核**
   —— 唯一会落盘成 `quality_passed` 的名单链。
   已知缺陷 181 已修引号，但 plot/structure/atmosphere/language 仍是词表直出。
2. **`commercial-deconstructor.ts` 完全没有 LLM**
   —— 60% 总分由名单直接决定，`analyzeWithVector` 是空壳。
3. **`rhythm` 的 LLM 输出是死字段（R-T8 违规）**
   —— `buildRhythmPrompt` 只产 `events`/`pacing`，无任何消费方。
4. **`structure-deconstructor.ts` 完全没有 LLM**
   —— 叙事时间性（顺序/时距/频率）与模板匹配零语义复核。

### P1

5. `cross-volume-outline-validator.ts` 的 `DEATH_STATES`/`FACTION_RISE_FALL`/`CAUSAL_CONNECTORS`
   —— 误报驱动 AI 重写循环；且提取词表与判定词表不一致（「退场/隐居/牺牲」只提取不判定）。
6. `plot-divergence-engine.ts` 的 `CHARACTER_TRAIT_KEYWORDS`（70 条单字/双字）与
   `SETTING_CONTRADICTION_PATTERNS` —— 穿越/都市修仙必报「设定冲突」。
7. `shared/character-rules.ts` 的 `APPEARANCE_CONTRADICTIONS` —— 直接产出 severity=high 告警。
8. `plot-completion-engine.ts` 的 goal（0.25 权重）/ scene / emotion
   —— 「目标是/没想到/最终」三模式可让无目标章节得 47 分。

### P2

9. `semantic-analyzer.ts` 的 1,081 条死代码 —— **决策是删还是冻结，不要补 LLM**。
10. `sentence-diversity-engine.ts` 的 `SVO_SUBJECTS` + `COMMON_VERBS`（200 条含虚词）
    —— 误判率 100%，但在生成热路径上，正确做法是重写为无名单统计。
11. `novel-analyzer.ts` 的描写/叙述占比（「的密度」当「描写占比」）。
12. `genre-classifier.ts` 的 `MALE_KEYWORDS`/`FEMALE_KEYWORDS`（代词已修，但关键词仍是判断用）。

### P3（骨架级重复，不改造判定但要收敛）

13. 节奏动作/对话/描写词在 `quality-score-engine` / `plot-divergence-engine` /
    `deviation-detector` 各写一遍且内容不同（20/10/10、20/10/18、16/8）→ 收敛到单一来源。
14. 死数据：`AMBIGUOUS_PAIRS[].keywords`（30 条从未被读取）。
15. 三份 `['长篇小说','短篇小说','剧本']` 重复定义；`GENRE_OPTIONS` 两份逐字重复。

## 6. 第二十一阶段：普查方法升级 + 拆解程序之外的清查（2026-12-11 续）

### 6.1 普查脚本 v2（v1 漏了 406 处）

v1 只扫 `const X = [...]`，**漏掉了写成正则的名单**。v2 覆盖四种形态：

| 形态 | 数量 | 例子 |
|---|---|---|
| `inline-array` | 544 | 函数体内的 `const xs = ['a','b','c']`（v1 只认大写常量名） |
| `regex-alternation` | **406** | `/但是|然而|可是|却/` ← v1 完全没扫到 |
| `english-keywords` | 12 | `['conflict','climax',...]` |

合计 962 处 / 236 文件（v1 是 270 张 / 73 文件）。
脚本：`tmp/scan-wordlists-v2.mjs` → `tmp/wordlist-inventory-v2.json`

### 6.2 本阶段已修（199–205）

| 编号 | 问题 | 关键证据 |
|---|---|---|
| 199 | 情绪曲线三处误判 | 「突然」判 surprise(100)、「平静」判 joy(100)、否定词被忽略 |
| 200 | 情绪判定「有即定」 | 一个「希望」压过整段死亡与绝望 → positive/喜悦 |
| 201 | WQE 三处词表误判 | 人名「林风/云逸/江雨」→ environmentMentions 30；「平静」→ 正向 20；「然后」结尾 → 钩子 65% |
| 203 | 比喻当伏笔、转折当冲突 | 「仿佛/似乎」→ detectedForeshadows 1；「然而/但是」→ conflictIndicators 1 |
| 204 | 背景纪元判定过宽 | 「传说他早已死去」（主线）→ background；「三年前」→ background |
| 205 | 关系增量不累加 | 「背叛了我，但后来我信任了他」→ trust 只有 -5（丢了 +3） |

### 6.3 核实为「不该改」的（避免后续重复劳动）

| 文件 | 条目 | 判定依据 |
|---|---|---|
| `prose-naturalizer` | 63 | 全是结构识别（时间/对话/引号/markdown），改写散文必需 |
| `human-feature-rubric` | 17 | 口语标记实测区分正确（书面 0 / 口语 136/千字） |
| `step-validator` | 39 处 | 上一轮已收紧为「短标签+冒号+行尾」，注释记录了旧 bug |
| `analysis-report-engine` 其余 | — | 结构化解析（从 AI 指令提取实体），非正文判断 |
| `content-classifier` | 8 | 分类的是用户填的**特征描述文本**，不是小说正文 |

### 6.4 新增判据（并入 §5）

11. **`.test()` 只判有无 → 必错**。有「希望」不等于整体是正面的。
    情绪/态度类判定必须**计数比较**，不能「有即定」。
12. **`else if` 链会吞信号**。同一句里可能同时有多个信号，
    互斥分支会让后出现的信号完全丢失。
13. **单字词不能当语义证据**。`风/雨/雪/雷/电/云/雾/烟` 是人名高频字；
    `突然` 是动作起始；`平静` 是低唤醒中性。
14. **`push` 若用「同维度只保留首个」，等于丢掉后续所有增量**。
15. **宽泛时间词会误判**。「年前」会命中「三年前」，
    纪元级判定要用「万年前/千年前」这类精确跨度。

---

## 7. 第二十一阶段：四轮 agent 清查合并（2026-12-11 续二）

### 7.1 分派与覆盖

| 轮次 | 范围 | 结论 |
|---|---|---|
| R6 | AI 生成链路 8 文件（co-writer / prose-naturalizer / emotion-curve / write-context-modules / analysis-report / content-classifier / candidate-judge / typo-rules）| **2 处会写坏用户数据**（P0）+ 1 处硬拦截误判 |
| R7 | 导入/索引 8 文件（frontmatter-schema / KB / foreshadow-config / story-structure / creation-mode / injection-ledger / changelog / prompt-templates）| **8 个文件里 0 处自然语言正则名单**；26 条命中全是 `inline-array`，判定以格式常量为主；**1 处 P0**（题材词表族）|
| R8 | UI 层（48 文件 / 83 处）| **6 处真判断用**（世界观归类 32 条最严重，已实测自我毒化）+ 4 处错误分类；其余 40+ 处是 i18n 文案/落盘枚举/表头 |
| R9 | 步骤流水线（step-validator 39 处 / QSE 24 处 / deviation-detector 13 张 / character-rules 4 张 / candidate-judge 4 张）| **step-validator 的整条结构判定链会阻断 11 步完成态**（P0）；QSE 与 deviation-detector 确认**生产不可达** |

### 7.2 本阶段已修（208–211）

| 编号 | 来源 | 问题 | 关键证据 |
|---|---|---|---|
| 208 | R8 P0 | 题材分类自我毒化 | 科幻稿写「禁忌：修仙体系」→ 判「修仙」→ 禁忌变成「手机电脑」注入 prompt |
| 209 | R8 P0 | 清单体正文被当规划丢弃 | 正文 6 条短列表 → `isPlanningOutput=true` → 整个候选被丢 |
| 210 | R6 P0 | 「尚未回收」被判已回收 | 用户点「应用变更」后未回收伏笔被搬进「已揭示」区，**写坏伏笔库** |
| 211 | R6 P0 | 伏笔名取普通词与切片 | 7 句普通叙述 → 7 条「伏笔」（据说/传闻/传说中的剑客出现在渡）|

### 7.3 合并后的 P0 待办（未修，按严重度）

1. **`analysis-report-engine.ts:1023/1048` 时间线兜底**（R6）
   AI 提取失败时把「黄昏时，他发现桌上有一封信」写成时间线事件，`importance=medium` 会落盘。
2. **`step-validator.ts` 整条结构判定链**（R9，影响最大）
   `STRUCTURAL_LABEL_KEYWORDS` / 各 `required` / `sectionContentValid` / `validateAuditStep` 的四个 `has*` / `validateQualityControlMerged` / `validateSettlement`
   → 直接决定 `stepCompleted`、frontmatter `step_status`、批量续跑跳过、QC 前置警告。
   已定位四处最便宜的误判：
   - `validateAuditStep`：任意 `#` 即「具体细节」恒真；「不合格」命中「合格」→ 无问题确认通过
   - `validateQualityControlMerged`：`## 语言`/`## 节奏` 即算六块模块；legacy 三块各 40 字旁路
   - `infoPlan/outline`：标题前缀 + 20 字模板说明即算模块
   - `validateSettlement`：「新建人物：0」即算完成
3. **`webnovel-knowledge-base.ts` 题材词表族 + `genre-classifier`**（R7 P0）
   5,000+ 关键词加权求和即决定 `primaryGenre` 并**落盘**；批量导入 `autoClassify` 默认开启，
   无最低置信度闸门、无写盘前确认。泛词（系统/重生/现代/生活）互相污染。
4. **`prose-naturalizer.ts:45 SPEECH_VERB_RE`**（R6 P1）
   单字「道/说/回/应」导致叙述段被并入对话段，改变说话人归属的视觉呈现。
   影响全部 AI 正文（`naturalParagraphMode` 默认 true）。

### 7.4 合并后的 P1/P2（择要）

- `typo-rules.ts` 的「不能自己→不能自已」（51 对里最危险，合法表达被扣分并可能 `quality_passed=false`）
- `candidate-judge.ts` 数字比较忽略 `unit`（「三岁」vs「三个月」判同义，候选静默消失）
- `content-classifier.ts` 标签「含词即打标」并永久影响指纹检索加权
- `write-context-modules.ts` 20 个空模块 id（开关看起来有效，实际不改 prompt 字节）
- `co-writer-engine.ts` 场景关键词单字误分类 + 中英枚举不匹配（11 步链路「场景节奏建议」恒失效）

### 7.5 二次清查：口径校正（重要）

四轮 agent 一致指出**普查脚本 v2 本身的三处漏扫**：

| 漏扫类型 | 例子 | 影响 |
|---|---|---|
| object literal 词表 | `const X: GenreConfig = { ... }` | KB 的 18 题材族 **9,731 个中文字面量完全不在册** |
| `includes([...])` 内联 | `['血脉','系统',...].includes(x)` | `validateStorySettings` 的 6 组枚举漏计 |
| 英文枚举 | `BODY_STATUS_OPTIONS` 值为英文 | CJK 过滤器整类排除 |

**另一个更根本的口径问题**：v2 的「条」是**中文字符串字面量数**，不是**名单条目数**。
例如 `frontmatter-schema.ts` 的 259 条实际是 126 个字段的 key+label 双份；
`prompt-templates-default.ts` 的 105 条实际是 12 个模板、126 个变量。

→ 后续若继续普查，应优先补这三类扫描，而不是继续在正则字面量里找。

### 7.6 二次清查：两个上轮结论的复核

| 结论 | 复核结果 |
|---|---|
| `quality-score-engine` 的 fallback 词表不执行 | **仍成立，且更强**：三条生产构造全注入 `v1Engine`，`evaluateDimensionInternal:659` 在 `if (v1)` 直接 return，6 张 fallback 词表的函数体完全不执行 |
| `deviation-detector` 整条链无调用方 | **仍成立**：`detect()` 从未被生产调用；监控面板的「偏离检测」用的是 `PlotDivergenceEngine` |

### 7.7 二次清查：agent 报告的三处修正

1. **R4 称「『被杀气笼罩』被判死亡」** → 实测不成立（`contextRe` 要求状态词紧跟名字），未按它改
2. **R4 称「穿越文必报设定冲突」** → 未设 `settingKeywords` 时 `evaluateSetting` 提前返回，只在手动配置后成立
3. **R8 称「`check:cjk-keep` 会拦 UI 中文名单」** → 实际 `check:cjk-keep` 只拦 `ui-copy-in-engine` + `cross-layer`；盯 `ui/**` 的是 `check:i18n`

### 7.8 新增判据（并入 §5）

16. **「禁止/禁忌」段落会毒化题材判定**。任何「全文 includes 关键词」的分类器
    都必须先剥掉否定段落，否则「禁止修仙」会被读成「是修仙」。
17. **单条件阈值会误杀**。`bullets >= 6` 单独成立就丢弃整个候选，
    导致清单体正文被当规划输出。多信号判定要用**与**而不是**或**。
18. **子串匹配做状态判定必错**。「尚未回收」含「回收」，必须否定优先。
19. **匹配文本不能直接当实体名**。「据说」「传说中的剑客出现在渡」都不是伏笔名。
20. **普查脚本的口径要写清楚**。是「中文字面量数」还是「名单条目数」？
    两者差一个数量级时，基于它做的优先级排序会全错。

---

## 8. 第二十一阶段收尾：P0/P1 待办全部完成（2026-12-11 续三）

### 8.1 本阶段累计修复（199–218，共 20 个缺陷）

| 编号 | 来源 | 问题 | 关键证据 |
|---|---|---|---|
| 199 | R1 | 情绪曲线三处误判 | 「突然」判 surprise(100)、「平静」判 joy(100)、否定词被忽略 |
| 200 | R1 | 情绪判定「有即定」 | 一个「希望」压过整段死亡与绝望 → positive/喜悦 |
| 201 | R1 | WQE 三处词表误判 | 人名「林风/云逸/江雨」→ environmentMentions 30 |
| 203 | R1 | 比喻当伏笔、转折当冲突 | 「仿佛/似乎」→ detectedForeshadows 1 |
| 204 | R1 | 背景纪元判定过宽 | 「传说他早已死去」（主线）→ background |
| 205 | R1 | 关系增量不累加 | 「背叛了我，但后来我信任了他」→ trust 只有 -5 |
| 206 | R1 | 剧透检测误报 | 「多年后他终于死了」→ ⚠ 剧透 |
| 207 | R2 | QSE fallback 词表是 181 同源副本 | `marker + '["「『]'` 不认全角引号 |
| 208 | R8 P0 | 题材分类自我毒化 | 科幻稿写「禁忌：修仙体系」→ 判「修仙」→ 禁忌变「手机电脑」|
| 209 | R8 P0 | 清单体正文被当规划丢弃 | 正文 6 条短列表 → `isPlanningOutput=true` → 整个候选被丢 |
| 210 | R6 P0 | 「尚未回收」被判已回收 | 用户点「应用变更」后未回收伏笔被搬进「已揭示」区，**写坏伏笔库** |
| 211 | R6 P0 | 伏笔名取普通词与切片 | 7 句普通叙述 → 7 条「伏笔」（据说/传说中的剑客出现在渡）|
| 212 | R6 P1 | 时间线兜底把普通句子当事件 | 4 句叙述全变时间线事件（3 条 medium 落盘）|
| 213 | R9 P0 | 审核步骤三处误判 | 裸 `#` 恒真、「不合格」算无问题、「没有发现问题」算问题分析 |
| 214 | R7 P0 | 题材置信度恒为 1 | 「一个关于成长的故事」→ 职场婚恋 conf=1 |
| 215 | R9 P0 | QC 六块标题过宽 | 6 个裸标题 + 套话 → 直接判 complete |
| 216 | R6 P1 | 合法表达被当错别字 | 「不能自己站起来」「做为」「帐号」被扣分 |
| 217 | R6 P1 | 数字比较忽略单位 | 「三岁 vs 三个月」「第3章 vs 第3节」判同义，候选被静默剔除 |
| 218 | R6 P1 | 对话后无条件合并短叙述 | 场景描写被并入对话段，改变说话人归属的视觉呈现 |

### 8.2 新增机制

1. **规矩 R-T9**（`docs/STANDARD.md`）：「名单即判断」必须消除，
   列出四类禁止新增的反模式（单字语义判断表 / `.test()` 产结论 /
   `else if` 互斥链 / `push` 同键去重）。
2. **门禁 `check:list-judgment`**（`scripts/check-list-judgment.mjs`）：
   棘轮式，只允许减少。基线 14 处（全是真实的单字语义判断表）。
3. **普查脚本 v2**（`tmp/scan-wordlists-v2.mjs`）：
   覆盖正则交替 / 内联数组 / Record 字面量 / 英文关键词表，962 处 / 236 文件。

### 8.3 二次清查：三次「被既有测试拦下」的返工

| 缺陷 | 首版做法 | 被谁拦下 | 最终做法 |
|---|---|---|---|
| 196 | 只认「同句完整名」| `cross-volume-outline-validator.test.ts:498`（v2 误报修复）| 两级：同句完整名 OR 同句关键词 |
| 198 | 严重度整体降到 medium | `character-consistency-b6.test.ts`（刻意断言硬矛盾 `passed=false`）| 只豁免转换场景，保留 high |
| 213 | `hasDetail` 去掉「第N节」| `step-result-saver-m1.test.ts:25`（真实审核报告格式）| 加回「第N节」与「问题：」形式 |

**三次都没有为了过测试而改旧测试** —— 读用例后确认判据过严，改的是自己的实现。

### 8.4 二次清查：agent 报告不成立的四处（未按其改动）

| 报告 | 说法 | 实测 |
|---|---|---|
| R4 | 「『被杀气笼罩』被判死亡」| `contextRe` 要求状态词紧跟名字，中间有「被」就断了，**不成立** |
| R4 | 「穿越文必报设定冲突」| 未设 `settingKeywords` 时 `evaluateSetting` 提前返回，只在手动配置后成立 |
| R8 | 「`check:cjk-keep` 会拦 UI 中文名单」| 实际 `check:cjk-keep` 只拦 `ui-copy-in-engine` + `cross-layer`；盯 `ui/**` 的是 `check:i18n` |
| R6 | 「`prose-naturalizer` 会把叙述并入对话段」| 成立（218 已修），但 R6 给的修法（只认 isSpeechTag）会误伤「动作节拍+对话」，实际用「句首指代」判据 |

### 8.5 仍未处理（下一阶段候选）

| 项 | 原因 |
|---|---|
| `analysis-report-engine` 两套 major 词表不一致（L249 缺「濒死/入魔」）| P2，合并为导出常量即可 |
| `content-classifier` 标签「含词即打标」并永久影响指纹检索加权 | P2，需改交互（改为候选+用户确认）|
| `write-context-modules` 20 个空模块 id（开关不改 prompt 字节）| P1，需决策「接通」还是「删掉」|
| `co-writer-engine` 场景关键词单字误分类 + 中英枚举不匹配 | P1，需统一词表 |
| `quality-score-engine` 17 张 fallback 词表 / `deviation-detector` 13 张 | **生产不可达**，应删除或冻结，不要补 LLM |
| `semantic-analyzer` 1,081 条死代码 | 需用户决策：删 or 冻结 |
| 普查脚本 v2 的三处漏扫（object literal / `includes([...])` / 英文枚举）| 若继续普查应优先补这三类 |

### 8.6 新增判据（并入 §5）

21. **多信号判定要用「与」不用「或」**。`bullets >= 6` 单独成立就丢候选，
    导致清单体正文被当规划输出（缺陷 209）。
22. **状态判定的子串匹配必须否定优先**。「尚未回收」含「回收」（缺陷 210）。
23. **匹配文本不能直接当实体名**。「据说」「传说中的剑客出现在渡」都不是伏笔名（缺陷 211）。
24. **兜底产出要标最低严重度**。AI 失败时的规则兜底不该冒充 `medium`（缺陷 212）。
25. **宽泛标题别名等于没有校验**。「## 视角」「## 钩子」就能通过六块 QC（缺陷 215）。
26. **数字比较必须带单位**。「三岁 vs 三个月」区间重叠不代表同一事实（缺陷 217）。
27. **同名特征要靠结构区分，不能靠关键词**。「沈铁山的声音」与「风穿过回廊的声音」
    都含「声音」，靠**句首指代**区分（缺陷 218）。
28. **普查口径必须写明是「字面量数」还是「条目数」**。两者差一个数量级时，
    基于它做的优先级排序会全错（§7.5）。

---

## 9. 第二十二阶段：structure 拆解器接入 LLM（缺陷 219–220）

### 9.1 背景

用户要求：**「词表匹配也会造成误判状态。也要使用llm进行拆解分析。」**

八个拆解器里 `structure` 与 `readability` 是**仅有的两个零 LLM**。
本节处理 `structure`（缺陷 219 修假信号、缺陷 220 接入 LLM 复核）；`readability` 留待下一轮。

### 9.2 缺陷 219（已修，commit 7f22788a）

**现象**：`analyzeThreeLineStructure` 的 `MAIN_LINE_KEYWORDS` 里含「他」「她」，
三线结构把中文代词当主线信号 —— 任何有对话的段落都算主线。

**修复**：删除单字代词，改用 14 个多字动作词（决定/踏上/突破/挑战/战斗/觉醒/
发现真相/得知/领悟/目标/使命/复仇/追寻）；新增 `MIN_LINE_SIGNAL = 0.05` 均值门槛，
全书无主线信号时返回空数组而不是硬凑。

### 9.3 缺陷 220：structure 是纯词表、零 LLM

**现象**（真实《莽荒纪》实测，非构造数据）：

| 真实原文 | 规则判定 | 实际语义 |
|---|---|---|
| 「**后来**你破了大阵。」木晓真人感叹 | 预叙 | 对话内提及，无时间跳转 |
| 「是**当年**留下的病根。」纪一川道 | 倒叙 | 对话内提及 |
| 「宁儿，**将来**你会长居翼蛇湖？」尉迟雪看着儿子 | 预叙 | 对话内提问 |
| **最终**是毒鸠岭出面和纪氏谈判 | 预叙 | 本章已发生的事实 |
| 他想**起来**了，自从毒鸠岭和纪氏五府谈判过后…… | 倒叙 | 回想过去处境，未展开另一时空 |

`order.type` 与 `flashbacks`/`flashforwards` 会直接写进《结构拆解.md》。

**修复**（三层）：

1. **`buildStructureOrderReviewPrompt`**（`engine/llm-prompts.ts`）
   只做判定（confirmed/rejected），不重算统计量。prompt 里显式列出四类常见误判
   （比喻 / 日常念头 / 本章结局 / 对话提及），要求每项必须输出。

2. **`reviewStructureOrderWithLLM`**（`engine/llm-enhancer.ts`）
   `Map<index, {verdict, reason}>`；解析失败/异常返回空 Map（调用方保留规则结果）；
   带 `structureOrderCache` LRU 缓存。

3. **独立导出函数 `reviewStructureOrderWithLLM`**（`engine/deconstructors/structure-deconstructor.ts`）
   **为什么必须是独立函数而不是类内私有方法**：分段拆解时块级统计跑在 Worker 里
   （bundle 不含 LLMEnhancer），`analyze()` 根本不会被调用 —— 复核若只写在
   `analyze()` 内部会被静默跳过，与缺陷 167（角色名校验）完全同型。
   现在两条路径都覆盖：
   - 单块路径：`analyze()` 末尾调用
   - 分段路径：`SchedulerSegmentIntegration` 在 combine 之后调用

   超出 40 项候选时按位置**均匀采样**，未采样者保留规则判定（保守，不清空）。

### 9.4 连带修复：分段位置换算漏了叙事顺序

`normalizeSegmentPositions` 只换算 `qcchSegments`/`rhythmUnits`，
**漏了 `narrativeTemporality.order.flashbacks/flashforwards` 的 `position`/`targetPosition`**。
大书分段后这些值仍是块内局部比例（与缺陷 164 同型），
导致复核按 `position` 取原文摘录时落在错误的段上。

### 9.5 真实运行时验收（2026-12-12）

环境：真实书《莽荒纪》（GB18030，517 万字）、真实云端模型 `deepseek-flash`、
真实 API 密钥（会话解锁后）。

三段独立真实原文，每段都跑「无增强器 → 有增强器」对照：

| 片段 | 规则判定 | LLM 复核后 | 净耗时 | 结论 |
|---|---|---|---|---|
| 6600–8400 行（37,998 字） | mixed（4 闪回 + 2 预叙） | analeptic（1 闪回） | 首次缓存命中 | 剔 5 留 1 |
| 12000–13800 行（43,065 字） | mixed（2 闪回 + 5 预叙） | **chronological**（0/0） | 3,136 ms | 7 项全是对话提及，全剔 |
| 20000–21800 行（38,765 字） | mixed（3 闪回 + 6 预叙） | analeptic（1 闪回） | 3,433 ms | 剔 8 留 1 |

第三段最关键：保留了「**当年**第一代主人留下洞府后便飘然离去。可是黄毛大熊知道……
第一代主人是去迎接一场大浩劫去了」——这确实是展开的过去事件。
**LLM 不是一刀切全剔，而是逐项判**。

`obsidian dev:errors` = `No errors captured`。

### 9.6 新增判据（并入 §5）

29. **「复核」写在 `analyze()` 里等于没写。** 分段路径的块级统计跑在 Worker，
    `analyze()` 不会被调用。任何 LLM 复核都必须能在 combine 之后由调度层触发
    （同缺陷 167）。
30. **位置换算要覆盖所有带坐标的字段。** `normalizeSegmentPositions` 漏了
    `order.flashbacks`，与缺陷 164 同型；新增带 position 的字段时必须同步登记。
31. **「净耗时」要区分缓存命中与真实网络往返。** 46ms 与 3,400ms 差 74 倍；
    验收脚本要打印净耗时，否则无法判断 LLM 是否真的被调用。

### 9.7 仍未处理

- `readability` 拆解器仍是纯词表、零 LLM（下一个同类目标）
- `templateMatch` 的结构模板判定未接 LLM：`StructureTemplateType` 是英文枚举
  （three_act / hero_journey / …），映射 LLM 自由文本回枚举需要额外约束设计

---

## 10. 第二十二阶段续：readability 拆解器量纲修复 + LLM 复核（缺陷 221–223）

### 10.1 缺陷 221：密度量纲错误导致 83% 段落饱和

`calculateSegmentScores` 把「每百字命中数」当 0-1 分数用：

```
tellBase  = hits / charCount * 100;   // 真实值域 2~23
tellScore = clamp01(tellBase * 0.8);  // → 几乎恒为 1
```

实测《莽荒纪》43,065 字 / 580 段：
- `tellScore` 饱和（≥1.0）**481 段，82.9%**
- `showScore` 饱和 354 段，61.0%
- 41 字的段落命中 1 个单字 tell 词（「是」）就满分

于是 `classifySegment` 的 `showScore > 0.6 && tellScore < 0.4` 几乎永不成立，
64% 段落被塞进 `mixed`。

**修复**：新增 `computeDensityBaselines` + `percentile`，用**本文档自身 p95 密度**做基准。
不写死常数（不同题材差一个数量级），「比全书 95% 的段落更密」= 1.0 分。

### 10.2 缺陷 222：高风险段落阈值 200 字永不成立

`highRiskTellSegments` 要求段落 `> 200 字`，但实测 900 段：
**p50=30 / p90=93 / p99=134 / 最长 165 字**。网文段落就是短，
这个阈值永不成立 → `highRiskTellSegments` 恒为 0 → 用户永远看不到高风险提示，
`generateSuggestions` 里那两条文案也永远不出现。

**修复**：改用「本文档段落长度的 p90」做门槛。修复后真实数据 highRisk 从 0 → 4。

### 10.3 缺陷 223：readability 是最后一个零 LLM 的拆解器

修完量纲后误判仍然存在，因为**词表命中本身不是语义证据**：

| 真实原文 | 规则判 | 实际 |
|---|---|---|
| 「剑芒太快，孛子善勉强才碰到剑芒。」 | tell 0.96（命中「太」） | 战斗动作 |
| 「说来缓慢，实则一瞬。」 | show 0.74（命中过渡语） | 元叙述 |
| 「“死！”舟船上的孛子善也正摇动手中的血红布幡。」 | tell 1.0（修复前） | 动作描写 |

**修复**（与缺陷 220 同型三层）：
1. `buildShowTellReviewPrompt`：只判 show/tell/mixed，prompt 列出三类误判
2. `LLMEnhancer.reviewShowTellWithLLM`：Map<index, verdict>，带 LRU 缓存
3. 独立导出 `reviewShowTellWithLLM`：单块路径 `analyze()` + 分段路径 combine 之后双覆盖；
   超 40 段按位置均匀采样，未采样者保留规则判定

### 10.4 真实运行时验收（2026-12-12）

真实书《莽荒纪》第 30000–31800 行（40,101 字）+ 真实云端 `deepseek-flash`：

| 指标 | 规则 | 规则 + LLM |
|---|---|---|
| show / tell / mixed | 97 / 131 / 672 | 116 / 133 / 651 |
| showPercentage | 10.78% | 12.89% |
| highRiskTellSegments | 4 | 4 |
| overallScore | 27 | 28 |
| 判定被改写段数 | — | **28** |
| 净耗时 | 323ms | **11,484ms** |

改写方向抽查（均正确）：
- 「“去。”纪宁心意一动。」mixed → **show**（动作+对话）
- 「“师兄谬赞了。”黑袍青年尾方连恭敬道…」mixed → **show**（对话）
- 「白水泽作为神兽，跟随纪宁父亲时就是钻研阵法…」mixed → **tell**（背景说明）

`obsidian dev:errors` = `No errors captured`。

### 10.5 连带修复：CJK 分类规则漏判

`readability-deconstructor.ts` 被归入灰区 `cross-layer`，而其余 7 个拆解器都是 `corpus`。
原因：分类规则第 7 条要求「字面量 ≥200 条」，本文件只有 117 条。
但它的中文确实只有两类：`log.warn` 日志 + 《可读性分析.md》落盘报告模板，
都不在界面渲染路径上。已在 `MANUAL` 表补结论（category=corpus）。
灰区 35,875 → 35,232 字。

### 10.6 新增判据（并入 §5）

32. **密度类指标必须检查量纲**。`hits/charCount*100` 是「每百字命中数」（值域 2~23），
    直接 `clamp01` 等于永远满分。凡 `clamp01`/`/100` 之前先问「分子分母同量纲吗」。
33. **绝对字数阈值在网文里几乎都失效**。段落 p99 只有 134 字，任何 `>200 字` 的判据
    都是死条件。用本文档分位数，不要用常数。
34. **修完量纲不等于修完误判**。词表命中是「有这个字」，语义是「这句在做什么」。
    前者可以修量纲逼近，后者只能靠 LLM。

### 10.7 仍未处理

- **章节标题行被当正文段落送审**：真实数据里「章节目录 第八卷 应龙卫 第七章 离别前的师徒」
  被 `splitParagraphs` 当普通段落，判成 tell。应在分段阶段识别并跳过标题行。

---

## 11. 第二十二阶段续二：章节标题段混进正文（缺陷 224）

### 11.1 现象

真实《莽荒纪》（GB18030，517 万字）的 txt 里，每章前面有一行目录：

```
章节目录 第一章 地府
章节目录 第二章 投胎
...
```

`splitParagraphs` 按空行切出 **114,001 段**，其中 **1,569 段是纯章节标题**（1.38%），
全部被当正文送去分析。实测影响：

| 维度 | 后果 |
|---|---|
| 可读性 | 标题段被判成 `tell`（真实数据里出现过） |
| 节奏 | 标题算进段落时长分布 |
| 三线结构 | 标题里的人物名被当主线信号 |
| 人设 | 标题里的大写词被当角色候选 |
| LLM 复核 | 标题被送审，浪费 token 且干扰判定 |

### 11.2 为什么没被现有代码拦住

`engine/text-segmenter.ts` **已有**章节识别（`CHAPTER_PATTERNS`），
但它只服务分块，`splitParagraphs` 的 18 个调用方（40+ 处）都没享受到。
另外 8 个拆解器里还有 4 个各自复制了一份**私有** `splitParagraphs`
（character / rhythm / commercial / technique），与共享版字节级相同。

### 11.3 修复

1. **`shared/text-utils.ts` 新增**：
   - `isChapterTitleLine(line)`：识别 4 类形态（`章节目录` 前缀 / `第X章` / `Chapter N` / 无空格章标题）
   - `splitParagraphsWithoutTitles(text)`：按空行切段并跳过**纯标题段**
     （标题+正文的混合段保留，删标题会丢上下文且让索引错位）

   **为什么单独一个函数而不是改 `splitParagraphs`**：会改变 40+ 处调用的段落索引语义
   （`foreshadow.firstAppearance.paragraphIndex` 依赖它）。

2. **8 个拆解器全部改用新函数**：
   - readability / structure / style / foreshadow：直接替换调用
   - character / rhythm / commercial / technique：私有方法体改为委托
   - style / structure / foreshadow 原有的**同名私有方法**删除（否则会遮蔽 import）

### 11.4 判据的两次修正（测试驱动）

**第一次**：`第一章的内容讲的是主角穿越到了异世界，他醒来时发现` 被判成标题（第 4 条规则
`[^\s　]{1,30}` 太宽）。加「含逗号/分号/冒号 → 不是标题」判据后修复。

**第二次**：`章节目录 第一章 杀！杀！杀！` 被漏判（「含句末标点 → 不是标题」把带 `！` 的标题排除了）。
`章节目录` 前缀是 txt 目录行的强特征，改为**该前缀优先于标点判据**。

### 11.5 真实数据验证

| 检查 | 结果 |
|---|---|
| 全文跳过段数 | 1,569 / 114,001（1.38%） |
| 被跳过且含句号（疑似误杀） | 2 段，均为作者公告（「中秋快乐啊。」「停更五天。」） |
| 真实片段（45,483 字 / 13 个目录段） | 段落 987，含「章节目录」的段 **0** |

`obsidian dev:errors` = `No errors captured`。

### 11.6 新增判据（并入 §5）

35. **同一套切分逻辑在多个文件里复制，等于没有统一治理**。8 个拆解器里 4 个各自
    复制了 `splitParagraphs`，所以给共享版加能力时它们全部漏掉。发现复制粘贴式
    私有方法时，先统一委托再谈改行为。
36. **强特征前缀优先于通用标点判据**。「章节目录」这种目录标记比「含 ！ 就是正文」
    更可信；判据要有优先级，不能平铺成 and 链。
37. **过滤规则要双向验证**。只看「跳过了多少」会漏掉误杀；必须同时看
    「跳过的里面有多少本该保留」（本次 2 段作者公告，确认可接受）。

---

## 12. 第二十二阶段续三：面板 → LLM → 校验 → 落盘链路（缺陷 225）

### 12.1 用户要求

> 「思考如何用面板触发程序，到使用llm，然后llm收到llm，验证后落盘。避免硬编码造成错误影响。」

不先造框架（会变死代码），而是把**真实面板**的这条链路修对，再沉淀成可复用件。

### 12.2 选的样板：`ui/ideation-modal.ts`（脑洞构思工坊）

它是最典型的「面板 → LLM → 落盘」面板，且旧实现暴露了四类问题。

### 12.3 缺陷 225：LLM 产出解析的四个错误

| 旧写法 | 真实后果 |
|---|---|
| `item.scores?.marketHeat \|\| 70` | LLM 给 **0 分**被吞成 70 分 |
| 不校验类型 | 返回 `"88"`（字符串）→ `calcAvgScore` 求和变成 `"88849092"` 字符串拼接 |
| 越界不夹紧 | 返回 150 → 雷达图画出画布外 |
| `content.match(/\[[\s\S]*\]/)` | `{"ideas":[...]}` 能截到内层，但无法区分「解析失败」与「真的 0 条」 |

落盘写法也一并改成 `writeVaultText`（统一入口）。

> **2026-12-12 更正（重要）**：本条最初写成「`vault.create/modify` 绕过网关导致
> 不进 metadataCache」，**该结论是错的**。实测对照：
>
> | 写法 | 是否进索引 |
> |---|---|
> | `vault.create(path, content)` | **是**（headings 已解析） |
> | `vault.adapter.write(path, content)` | **也是**（Obsidian 监听文件系统变化） |
>
> 而 `writeVaultText` 的内部实现就是「已有 TFile → `vault.modify`；
> 配置目录/索引外 → `adapter.write`；其余 → `vault.create`」——
> 它**没有**额外的索引触发逻辑。网关的真实价值在别处（见 §12.9）。

### 12.4 修复：新增 `shared/llm-task-result.ts`（校验层）

| 导出 | 职责 |
|---|---|
| `readScoreField(raw, fallback)` | 区分 `ok` / `missing` / `invalid`；0 分保留；字符串数字接受；越界**夹紧到边界**（不是回退兜底，因为 150 说明想给高分） |
| `readTextField` | 空白串按 `missing`；非字符串按 `invalid` |
| `readStringArrayField` | 去空白/去空项/去重/限长 |
| `summarizeValidation(checks, required)` | 汇总 `verified` / `partial` / `rejected` |
| `extractJsonArray(content)` | 裸数组 / `{"ideas":[...]}` / 带说明文字 / ```json 围栏；无法解析返回 **null**（不伪造空数组） |

**为什么 `rejected` 要丢弃整条**：有字段类型错/越界的条目不可信，
保留它等于让假数据进 UI。`partial`（必填缺失）保留但打标，UI 明确告知。

### 12.5 面板侧改动

1. `IdeationIdea` 增加 `validation?: { trust, rejectedFields }`
2. `parseIdeasResponse` 重写：逐字段走校验层，`rejected` 丢弃并记日志
3. 必填缺失时弹 `ideation.notice.generatedPartial`（新增中英双语键），
   不再静默用默认值冒充真实评分
4. 落盘改走 `writeVaultText(this.app, filePath, content)`

### 12.6 真实运行时验收（2026-12-12）

真实云端 `deepseek-flash` + 真实项目「归墟执灯录」：

| 步骤 | 证据 |
|---|---|
| 面板打开 | `novel-writer-ai:novel-writer-ideation` → 面板渲染，收藏夹 36 条 |
| 选类型标签触发 | 点「仙侠」→ 点「🚀 生成10个创意」 |
| LLM 真实调用 | Notice「⏳ 正在生成创意...」→「✅ 完成 已生成 10 个创意」 |
| 解析质量 | 10 条全部通过校验；评分差异化（86/78/85/88、84/82/80/77…），不是「全部 70」 |
| 落盘网关 | 保存到当前项目 → `04-项目总控/脑洞构思.md`（1,141 字节） |
| 索引状态 | `metadataCache.getFileCache(f)` 非空，`frontmatter.tags = [脑洞创意, 项目设定]`（注：这条**不能**证明网关生效，见 §12.9） |

`obsidian dev:errors` = `No errors captured`。

**探针踩坑记录**：`textarea.value = "..."` 不更新 Obsidian `TextAreaComponent`
的内部状态（`onclick` 读的是组件实例的 `r.value`），会一直弹「请输入关键词」。
改用「点类型标签」走另一条分支（`selectedGenres.size > 0`）才触发成功。
这是探针方法问题，不是代码缺陷。

### 12.7 新增判据（并入 §5）

38. **`||` 兜底会吞掉合法的 0/false/''**。数值兜底必须显式判 `undefined`/`null`，
    且要区分「没给」与「给了但不合法」——前者可默认，后者应降级整条结果。
39. **LLM 产出要分三级可信度**（verified/partial/rejected），
    不能只有「解析成功/失败」二元。partial 要告知用户，rejected 要丢弃。
40. **不要假设「直写 = 不进索引」**。实测 `vault.create` 与 `vault.adapter.write`
    写出的文件**都会**被 Obsidian 索引。判断某处写入是否有问题，必须实测
    该写法在目标环境（桌面/移动、新建/覆盖）下的索引行为，不能从 API 名字推断。
    （本条初版写反了，属「基于假设下结论」的反面教材。）

### 12.9 `writeVaultText` 网关的真实价值（更正后重写）

既然 `vault.create` 与 `adapter.write` 都会进索引，网关解决的是什么？

看 `shared/file-system-port.ts:449-462` 的注释与实现，它处理的是**三类路径的分流**：

| 场景 | 直接写会怎样 | 网关行为 |
|---|---|---|
| 索引内已有 TFile | — | `vault.modify`（保留 TFile 身份，不破坏已打开的视图/反链） |
| 配置目录 `.obsidian/plugins/<id>/data` | `vault.create` 建不出来（索引不覆盖配置目录） | 回退 `adapter.write` |
| 索引外但磁盘已存在（如外部同步进来的文件） | `vault.create` 抛「已存在」 | 回退 `adapter.write` |
| 新建的普通 .md | 需自己 `mkdir` 父目录，否则 `vault.create` 失败 | 先补父目录再 `vault.create` |

所以网关的价值是**「一处写完所有路径形态」**，不是「触发索引」。
把它当索引修复是误解；把它当路径兼容层才对。

### 12.8 仍未处理

- `ui/` 里的 71 处 `vault.create/modify` **不是缺陷**（实测进索引），无需迁移；
  真正需要网关的是 4 处 `adapter.write` 写 `.md` 的场景，但它们写的是
  `.project` 隐藏配置 / `.sessions` 点目录 / JSON 指纹库，均已标 `write-entry-allow`，
  属合理用法
- 校验层目前只迁移了 `ideation-modal` 一个面板；其余面板可按同一模式推广

---

## 13. 第二十二阶段续四：上下文模块死开关（缺陷 226）

### 13.1 现象

`shared/write-context-modules.ts` 定义 33 个「上下文模块」，设置面板让用户在三档
预设（精简 / 专注 / 标准）之间切换。实测：**切档位，送给模型的 prompt 一个字节都不变**。

真实运行时（`coWriterEngine.buildUserWritingOptionsBlock()`）：

| 档位 | prompt 字节数 |
|---|---|
| minimal | 1,096 |
| focus | **1,426** |
| normal | **1,426** |

`focus` 与 `normal` 完全相同。

### 13.2 根因

`buildContextPrompt` 只对**有 `fragment` 字段**的模块产出文本：

```ts
for (const module of WRITE_CONTEXT_MODULES) {
    if (!selection.enabled.has(module.id)) continue;
    if (module.id === 'perspective') { ...; continue; }
    if (module.fragment) parts.push(module.fragment);   // ← 无 fragment 就被静默跳过
}
```

实测 33 个模块里只有 **4 个**有 `fragment`（authorIdentity / contentFilter /
preWritingReminder / connectionCheck），加上动态生成的 perspective 共 5 个。
其余 **28 个**（含 8 个 `locked: true` 的核心模块、12 个 roster、8 个 aux）
都是**只有 id + label 的占位定义**。

于是 `normal` 档虽然把 32 个模块都 `enabled` 了，多出来的 20 个全被静默跳过。

### 13.3 更严重的一层：文案在误导用户

设置面板的说明文案原文：

> 「专注模式只保留核心规则与衔接三件套，当前估算约 {tokens} tokens；
> **普通模式全开会显著增加 token 消耗**。」

实测两档 token 估算相同 —— 这句话是错的。

### 13.4 修复（不删模块，如实告知）

33 个模块的清单本身是产品设计（对齐「云笔实测」的完整模块表），
删除会破坏 `tests/unit/shared/write-context-modules.test.ts` 里
「33 项 / 核心 12 项全部 locked」的断言。按既有判据
「生产不可达的应删除或冻结，不要补 LLM」，这里选**冻结 + 如实告知**：

1. **新增两个诊断函数**（`shared/write-context-modules.ts`）：
   - `buildEffectiveModuleIds(preset)`：该档位下**真正会产出文本**的模块 id
   - `findDeadModuleIds(preset)`：启用了但无 `fragment` 的死开关

2. **设置面板文案改为如实显示**（`ui/settings/writing-sections.ts`）：

   ```
   当前档位启用 {enabled} 个模块，其中 {effective} 个真正会产出提示词内容
   （约 {tokens} tokens）。其余 {dead} 个模块目前只有占位定义、尚无提示词片段，
   开关它们不会改变注入内容。
   ```

3. **新增 3 个测试文件**：
   - `write-context-modules-dead.test.ts`（8 条）：锁定「无 fragment 模块单独启用时
     prompt 不变」「focus 与 normal 的生效集合相同」等当前真实状态
   - `write-context-preset-copy.test.ts`（3 条）：断言文案插值完整、不再含旧误导表述

### 13.5 为什么不给这 28 个模块补 fragment

它们对应的内容（`prevChapterText` / `nextChapterConstraint` / `entityData` /
`characterRoster` / `powerSystems` …）在本仓**没有任何内容生产方** ——
搜索这些 id 在其他模块的出现次数均为 0（`worldview`/`factions` 的命中是
别处的同名字段，不是这个模块 id）。

给空壳补提示词片段等于凭空发明内容，属判据 2「死代码不要补 LLM」的同类错误。

### 13.6 真实运行时验收

| 检查 | 结果 |
|---|---|
| 三档 prompt 字节数 | minimal 1,096 / focus 1,426 / normal 1,426（缺陷确证） |
| 文案插值 | `t('settings.writing.contextPresetDesc', {tokens, effective, enabled, dead})` 无残留占位符 |
| 旧误导表述 | 「全开会显著增加」「costs far more」已从两份资源移除 |

### 13.7 新增判据（并入 §5）

41. **「开关不改变输出」要在定义层就能查出来**。凡是 `{ id, label }` 这种
    只有名字没有实现的模块定义，都该有 `effective` / `dead` 两个诊断函数，
    让单测能断言「启用 = 有输出」。
42. **产品文案里的比较级必须有实测支撑**。「普通模式会显著增加消耗」这类
    陈述，写之前要先跑一次两档对比；没有数据就是误导。
43. **冻结优于删除，但必须告知**。占位模块清单可能是产品设计的一部分，
    直接删会破坏既有契约测试；正确做法是保留定义、加诊断、把真相写进 UI 文案。

### 13.8 仍未处理

- 28 个占位模块何时接通（需要先有内容生产方：实体注入 / 前章文本 / 后章约束）
- `co-writer-engine` 场景关键词中英枚举不匹配（下一项）
- `semantic-analyzer` 1,081 条死代码（需决策删 or 冻结）

---

## 14. 第二十二阶段续五：场景类型三套体系互不匹配（缺陷 227）

### 14.1 现象

本仓同时存在三套「场景类型」写法，互不相通：

| 来源 | 写法 | 取值 |
|---|---|---|
| `co-writer-engine.detectSceneType` | 中文 | 战斗 / 情感 / 对话 / 悬疑 |
| `knowledge-injector.SceneCategory` | 英文枚举 | battle / daily / emotion / suspense / transition / climax / unknown |
| `outline-to-text-expander` | 英文 | climax |

而 `knowledge-injector.getSceneRhythmAdvice` 的 map 用中文键，且只有
战斗 / 对话 / 描写 / 过渡 / 高潮 / 铺垫 / 情感 七个。

### 14.2 断裂点（静态分析确认）

```
engine 能产出但 advice 没有: [ '悬疑' ]
advice 有但 engine 永不产出: [ '描写', '过渡', '高潮', '铺垫' ]
英文 SceneCategory ∩ 中文 advice map = ∅
```

后果：
- `detectSceneType` 返回「悬疑」→ `getSceneRhythmAdvice` **静默返回空串**
- `outline-to-text-expander` 传 `'climax'` → 同样查不到
- advice map 里 4 个键永远不会被命中（死条目）

### 14.3 修复

在 `knowledge-injector.ts` 新增 `normalizeSceneTypeKey(sceneType)`：

| 输入 | 输出 |
|---|---|
| `'climax'` | `'高潮'` |
| `'battle'` | `'战斗'` |
| `'悬疑'` | `'悬疑'` |
| `'unknown'` / `''` / 无法识别 | `null` |

`getSceneRhythmAdvice` 改为先归一再查表：

```ts
const key = normalizeSceneTypeKey(sceneType);
return key ? (adviceMap[key] || '') : '';
```

并补上缺失的「悬疑」条目。

### 14.4 真实运行时验收（2026-12-12）

调用 `knowledgeInjector.getSceneRhythmAdvice`：

| 输入 | 修复前 | 修复后 |
|---|---|---|
| `'悬疑'` | **空串** | 「悬疑场景节奏要张弛有度，用信息差制造不安，线索逐个抛出但不要一次交代完」 |
| `'climax'` | **空串** | 「高潮场景节奏要最快，短句密集，冲突激烈，情绪张力拉满」 |
| `'battle'` | 空串 | 「战斗场景节奏要快，多用短句…」 |
| `'情感'` | 有值 | 有值（不变） |
| `'unknown'` / `''` | 空串 | 空串（正确） |

`obsidian dev:errors` = `No errors captured`。

### 14.5 新增判据（并入 §5）

44. **同名概念有多种写法时，必须在边界处归一，不能在各消费方各自 `includes`**。
    本次三套写法各自为政，导致「悬疑」这个实际会产出的值在消费端查不到。
45. **映射表要双向检查覆盖率**。只看「map 有 7 个键」不够，
    还要看「生产方能产出哪些值」「消费方能收到哪些值」——
    三者的差集就是静默失败点。
46. **查不到时不要静默返回空串**。`adviceMap[sceneType] || ''` 让
    「未知类型」与「已知类型但没建议」无法区分；归一函数返回 null 才能表达「不认识」。

### 14.6 仍未处理

- `semantic-analyzer` 1,081 条死代码（需决策删 or 冻结）
- `detectSceneType` 与 `SceneCategory` 仍未合并为单一枚举（本次只加归一层，
  未改数据模型，避免影响既有调用方）

---

## 15. 第二十二阶段收尾：semantic-analyzer 可达性定论（缺陷 228）

### 15.1 争议

总账 §2 记着「`semantic-analyzer` 1,081 条死代码，需决策：删 or 冻结」。
本节把它核实到底并给出可执行结论。

### 15.2 核实方法与结果

用两层扫描交叉验证（2026-12-12）：

**第一层：方法级调用统计（区分生产 / 测试）**

| 方法 | 生产调用 | 测试调用 |
|---|---|---|
| `filterNoiseWords` | **1**（character-deconstructor:1068） | — |
| `semanticSimilarity` | **1**（character-deconstructor:1735） | — |
| `analyzeWord` | 0 | 19 |
| `compare` | 0 | 6 |
| `findAliases` | 0 | 6 |
| `isNoun` / `isVerb` / `isAdjective` / `isAdverb` | 0 | 0（内部互调） |
| `looksLikePersonName` / `calculateNounConfidence` | 0 | 0（内部互调） |
| `extractEntities` / `normalizeEntityName` / `analyzeContext` | 0 | 0 |
| `calculate{Verb,Adjective,Adverb}Confidence` | 0 | 0 |

**第二层：词表级使用统计**

10 张词表（`NOUN_SUFFIXES` / `VERB_WORDS` / `ADJECTIVE_WORDS` / `FUNCTION_WORDS` /
`SURNAMES` …）全部有 3-12 次文件内引用 —— 但它们服务的多数方法本身不可达。

**结论：原始判断正确。** 生产代码只有 2 个调用点，其余 1,081 条只在测试里跑。

### 15.3 为什么不该补 LLM（判据 2 的实证）

那 2 个生产可达的方法都是**召回阶段**：

```ts
// character-deconstructor.ts:1067
// 复用语义分析器的噪声词过滤，剔除动词/形容词/虚词伪人名
return SemanticAnalyzer.filterNoiseWords(sortedCandidates).slice(0, 50);
```

之后 `analyze()` 里还有 `verifyCharactersWithLLM(candidates, sample)`（第 617 行）
做语义复核 —— 符合判据 1「有复核就是召回用，没有就是判断用」。
给前置词表再加 LLM，只是让同一条链调两次模型。

### 15.4 处置：标注 + 门禁，不删不补

**为什么不删**：会破坏 25+ 条既有测试（`analyzeWord` 19 处、`compare` 6 处、
`findAliases` 6 处）；且这些词表是中文词性语料资产。

**处置**：
1. `engine/semantic-analyzer.ts` 文件头加「生产可达性」章节，逐条列出
   哪些方法只测试可达、为什么保留、为什么不补 LLM
2. 新增 `tests/unit/engine/semantic-analyzer-reachability.test.ts`（3 条），
   把「生产只允许调用 filterNoiseWords / semanticSimilarity」锁成白名单：

```ts
const ALLOWED_PROD_CALLS = new Set(['filterNoiseWords', 'semanticSimilarity']);
// 生产代码里出现第三个调用点 → 测试失败
expect(unexpected).toEqual([]);
```

这样后续若有人接了一条未经验证的新路径，CI 会直接拦下并要求
「先确认该方法是否该接 LLM 复核，再更新白名单并记录原因」。

### 15.5 新增判据（并入 §5）

47. **「死代码」要先分清「方法不可达」与「词表未被引用」**。本次 10 张词表都有
    引用，但服务的方法不可达 —— 只看词表引用数会得出「不是死代码」的错误结论。
48. **不可达但保留的代码，要有可执行的门禁而不是只有注释**。注释会被忽略；
    白名单测试会让新增调用点立刻失败，强制下一个人做判断。

### 15.6 三项待办的最终状态

| 项 | 状态 |
|---|---|
| `write-context-modules` 20 个空模块 | **已处置**（缺陷 226：诊断函数 + 如实文案） |
| `co-writer-engine` 场景关键词中英不匹配 | **已修复**（缺陷 227：`normalizeSceneTypeKey`） |
| `semantic-analyzer` 1,081 条死代码 | **已定论**（缺陷 228：标注 + 白名单门禁） |

---

## 16. 面板实测：人名复核阈值与模型分布错配（缺陷 229）

### 16.1 实测方法

用户要求「通过 Obsidian 插件直接操作面板验证，抓错误分析，修 bug」。本轮做了三层：

1. **78 个命令批量执行**（`app.commands.executeCommandById`）→ 零崩溃、零错误
2. **10 个视图逐个挂载并读渲染内容** → 全部正常，零错误
3. **17 个设置分区逐个打开** → 零错误
4. **知识库详情页 9 个维度页签逐个点击** → 全部切换正常

**面板层零错误**，但在「人设」页签的真实数据里发现了严重缺陷。

### 16.2 现象（真实报告数据）

《莽荒纪》（366 万字）人设报告「角色重要度排行」前 10：

| 排名 | 姓名 | 分级 | 出场占比 |
|---|---|---|---|
| 1 | 纪宁 | 主角 | 100% |
| 2 | **周围** | 次要配角 | 11.55% |
| 3 | 余薇 | 次要配角 | 8.87% |
| 4 | 苏尤姬 | 次要配角 | 7.1% |
| 5 | **白学宫** | 次要配角 | 5.3% |
| 6 | **万象真** | 次要配角 | 5.35% |
| 9 | **夏王朝** | 路人角色 | 3.84% |

「周围」（方位词）、「白学宫」（势力名）、「万象真」（境界名）、
「夏王朝」（朝代名）全是伪角色，且排在前 10。

### 16.3 根因（两层）

**第一层：阈值与模型实际输出分布错配**

`LLM_VERIFY_MIN_CONFIDENCE = 0.35`，注释写「校验器会把非人名压到 0.2 以下，
0.35 留出余量」。但这是**假设**，不是实测。真实调用（deepseek-flash）输出：

| 候选 | 真实类别 | 修复前置信度 |
|---|---|---|
| 纪宁 / 纪一川 / 尉迟雪 / 翼蛇老妖 | 真角色 | 0.80 |
| 余薇 / 苏尤姬 / 白水泽 / 木子朔 / 孛子善 / 黑袍青年 | 真角色 | **0.10** |
| 毒鸠岭 / 白学宫 / 万象真 / 夏王朝 | 伪角色 | **0.01** |

模型给的是**三档**（0.8 确定 / 0.1 大概 / 0.01 不是），不是连续打分。
0.35 落在 0.1 之上 → **20 个真名只留下 4 个**。

**第二层：prompt 主动把「大概是人」压到低值**

原 prompt：「拿不准时给低置信度（<=0.3）」—— 这正是 0.1 的来源。

**第三层：校验规模无上限**

922 个角色 × `VERIFY_BATCH_SIZE = 20` = 47 次串行 LLM 调用，
单批实测 7.6 秒 → 全量约 **6 分钟**。

### 16.4 修复

1. **阈值 0.35 → 0.08**：落在「伪角色 0.05」与「真配角 0.5」之间。
   （初版设 0.05 会因 `>=` 边界把伪角色一起放行，单测已锁死。）
2. **prompt 改三档引导**：明确「确定 0.8+ / 大概 0.5 / 不是 0.05 以下」，
   删掉「拿不准给低置信度（<=0.3）」。
3. **Top-N 送审**：按出场次数降序取 Top 120 送 LLM，长尾保留统计结果。

### 16.5 真实运行时验收（2026-12-12）

真实书 113,924 字片段 + 真实 deepseek-flash：

| 指标 | 无 LLM | 修复前 | 修复后 |
|---|---|---|---|
| 角色数 | 45 | 5（误删真角色） | **27** |
| 伪角色 | 周围、夏王朝 | 无 | **无** |
| Top 8 | — | — | 纪宁、翼蛇、一川、尉迟雪、纪烈、任府主、金剑、空青蛇 |

单批校验耗时：7,579ms → **4,598ms**（-39%）。

### 16.6 遗留：关系判定的 O(n²) 性能问题

修复后角色从 5 个恢复到 27 个，关系判定候选对随之增加，
总耗时反而升到 **97 秒**（`analyze()` 全流程）。

根因在 `buildCharacterRelations`：`O(n²)` 双重循环，每对都调
`calculateCoOccurrence` + `detectRelationType` + `collectPairContexts`
（各扫一次全文）。45 个角色 = 990 对 → 纯统计 1,822ms；
但 LLM 判定部分按 `RELATION_BATCH_SIZE = 16` 分批，对数多时线性增长。

**这是下一轮的目标**，不在本轮修复范围（需要改算法而非调参数）。

### 16.7 新增判据（并入 §5）

49. **阈值必须由实测分布决定，不能由「应该是什么样」决定**。
    0.35 的注释写得很有道理，但模型实际输出是 0.8/0.1/0.01 三档，
    合理的设计落在错误的分布上就是错的。
50. **`>=` 边界的阈值要验证边界值本身**。0.05 阈值配 0.05 的伪角色分
    会全部放行；单测必须显式断言「伪角色分 < 阈值」而不是「大概能过」。
51. **prompt 里的数值引导会直接塑造模型输出分布**。
    「拿不准给 <=0.3」把真实配角压到 0.1，与调用方的 0.35 门槛叠加，
    造成「真角色全被删、伪角色反而留下」的反向结果。
52. **面板层零错误 ≠ 数据正确**。78 个命令、10 个视图、17 个设置分区
    全部零异常，但真实报告里的角色名单是错的。UI 验证必须看**渲染内容**，
    不能只看「有没有抛错」。

---

## 17. 架构优化：证据式校验 + 并发批处理（缺陷 230）

### 17.1 问题：采样覆盖不到 99.7% 的书

缺陷 229 修了阈值，但根因更深：`verifyCharactersWithLLM` 给模型的上下文是
调用方传的 `text.slice(0, 12000)`。对 366 万字的《莽荒纪》来说这是 **0.33%**。

真实分布：

| 角色 | 全书出现 | 首次位置 | 在 12000 字样样本中出现 |
|---|---|---|---|
| 纪宁 | 43,929 | 0% | 94 |
| 纪一川 | 755 | 0.2% | 12 |
| 白水泽 | 437 | 1.5% | **0** |
| 孛子善 | 137 | 7.5% | **0** |
| 余薇 | 1,316 | **18.4%** | **0** |
| 白学宫（伪） | 919 | 15.7% | **0** |
| 夏皇 | 1,203 | **25%** | **0** |
| 苏尤姬 | 1,033 | **79.1%** | **0** |

**真角色和伪角色在样本里都不出现**。模型拿到的是一份候选名单 + 一段
与它们无关的文本，只能靠名字形态猜。

实测反证：旧 prompt 下模型给余薇/苏尤姬/白水泽/孛子善都打 0.8，
理由写的是「《莽荒纪》中的具体人物角色」——**它引用了外部知识**，
而 prompt 里明确写了「不要引入外部知识」。

### 17.2 方案一：证据式 prompt

新增 `shared/character-evidence.ts`：

```ts
extractCandidateEvidence(text, names, { maxSnippets: 3, maxSnippetChars: 120 })
// → [{ name, snippets: ['纪宁点头。', ...], totalOccurrences }]
```

要点：
1. **从全文抽取**，不是固定窗口
2. **等距采样**（`k / (n-1) * (len-1)`），保证覆盖到文本末尾
   —— 初版用 `k * len / n` 时永远取不到最后一处，被单测抓到
3. 抽的是**整句**（按 `。！？；\n` 边界），让模型看到「这个词在句子里怎么用」

配套新增 `buildCharacterVerifyPromptWithEvidence`，prompt 改成逐候选证据块：

```
1. 纪宁（全书出现 43929 次）
   原文：纪宁点头。
   原文：纪宁笑道，我不是那个意思。
2. 周围（全书出现 2046 次）
   原文：周围一片寂静。
   原文：众人环顾周围。
```

prompt 里新增关键约束：

> 如果证据显示**全文中未出现**，说明该候选来自统计误差，
> 必须判低分（0.05），不要凭名字形态猜测。

实测对比（同一批 10 个候选）：

| | 采样式（旧） | 证据式（新） |
|---|---|---|
| prompt 长度 | 12,098 字 | **593 字** |
| 耗时 | 10,325ms | **3,099ms** |
| 判定依据 | 名字形态 | 句子里怎么用 |

### 17.3 方案二：并发批处理

**人名校验**（`VERIFY_CONCURRENCY = 4`）：旧实现串行 await 每一批，

**关系判定**（`RELATION_CONCURRENCY = 4`）：这才是真正的瓶颈。
21 个角色 = 210 对 / `RELATION_BATCH_SIZE = 16` = **14 批**串行，
单批约 7 秒 → **98 秒**。这正好对应实测的 92-111 秒。

改为「游标 + 多个 worker」模式，每个 worker 独立取下一批：
- 单批失败只降级该批（不整体 return）
- 缓存命中的批直接跳过，不占并发槽位

实测并发有效性：4 次并行 1,002ms vs 4 次串行 3,569ms，**快 3.56 倍**。

### 17.4 调用方改造：必须传全文

三处调用方原来都传采样文本：

| 文件 | 旧 | 新 |
|---|---|---|
| `character-deconstructor.ts` | `text.slice(0, 12000)` | `text` |
| `character-recognition-pipeline.ts` | `buildTextSample(text)`（2000 字） | `text` |
| `scheduler-segment-integration.ts` | `sampleTextForLLM(text)` | `text` |

**为什么现在可以传全文**：证据抽取发生在 `verifyCharactersWithLLM` 内部，
抽取后 prompt 只含「候选数 × 3 条句子」，与文本总长无关。
传全文不会撑爆 prompt，只会多一次 O(text) 的扫描。

### 17.5 真实运行时验收（2026-12-12）

387,364 字真实片段 + 真实 deepseek-flash：

| 指标 | 无 LLM | 修复后 |
|---|---|---|
| 角色数 | 45 | **16**（-64%） |
| 伪角色 | 周围、万象真 | **无** ✓ |
| Top 8 | — | 纪宁、一川、翼蛇、尉迟、秋叶、纪九火、农子、空青蛇 |
| 纯统计耗时 | 8,127ms | 8,127ms |
| LLM 总耗时 | — | 75,012ms |
| LLM 调用次数 | — | 16 次 |
| 调用累计耗时 | — | 90s（并发压到 75s 墙钟） |
| 单次最长 | — | 23s |

缓存命中后（第二次跑）：**6,985ms**，17 次调用全部命中，各阶段 < 10ms。

### 17.6 结论：剩余耗时是云端 API 延迟，不是代码问题

16 次调用累计 90 秒、单次最长 23 秒 —— 这是 deepseek-flash 的实际响应时间。
代码侧已经：
- 把 17 次调用压到 4-5 波并发（理论墙钟 ≈ 单次最长 × 波数）
- 把 prompt 从 12,098 字降到 593 字
- 把 relations 从 98 秒压到 21 秒

要进一步降低只能：
1. 换更快的模型
2. 进一步减少候选数（Top-N 已从 922 降到 45）
3. 把关系判定改为「只判定高频角色对」（目前 210 对全送）

### 17.7 新增判据（并入 §5）

53. **采样必须覆盖候选的真实分布，不能固定取开头**。「余薇首次出现 18.4%、
    苏尤姬 79.1%」——固定窗口对它们等于零信息。
54. **等距采样要覆盖两端**。`k * len / n` 永远取不到最后一个位置，
    必须用 `k / (n-1) * (len-1)`；单测要用「开头密集 + 结尾孤立」的文本验证。
55. **给模型的证据要能回答「这个词怎么用」，而不是「这个词长什么样」**。
    前者是句子，后者是名字本身。
56. **并发改造要看真实瓶颈在哪**。缺陷 229 以为是 verify（3 批），
    实测发现是 relations（14 批串行）——不看 profile 就会优化错地方。

---

## 18. 真实全量拆解暴露的编码与并发缺陷（缺陷 231–232）

### 18.1 实测方法

用户删除旧拆解数据后，要求「利用新程序再完整拆解一下，暴露现在的程序问题」。
全程通过真实 Obsidian UI 操作：导入《莽荒纪》→ 开始拆解 → 观察。

### 18.2 缺陷 231：单本导入破坏源文件编码，连锁引发主线程冻结

**现象**：拆解启动后日志显示

```
覆盖字数: 7562410 字（全本，原文 7790420 字）
执行模式: ⚠️ 主线程模式
全文分批: 是（预计 1 段）
```

随后 **100% 单核占用 17 分钟以上，UI 完全冻结，日志零更新，取消命令无响应**。
强制终止渲染进程后累计 CPU 达 3,421 秒（57 分钟）。

**完整根因链**：

| 步骤 | 发生了什么 |
|---|---|
| 1 | `knowledge-base-modals.ts:178` 用 `vault.read(file)` 读源文件 —— 该 API 按 **UTF-8** 解码 |
| 2 | 《莽荒纪》是 **GB18030** 编码 → 解码失败，产生大量 U+FFFD + ASCII |
| 3 | 实测：原始 9,428,103 字节 / 366 万汉字 → 导入后 20,246,858 字节 / 7,790,420 字符 / **仅 29,091 个 CJK 汉字** |
| 4 | 乱码被 `fs.write` 原样写回书目录源文件 → **源文件永久破坏** |
| 5 | 拆解时 `countCjkAndWords` 只数到 29,091 < `maxDirectWords` 300,000 → 判「短文本，1 段」 |
| 6 | 不进 Worker 分块阶段 → 全程主线程 |
| 7 | 但 `text.length` = 7,790,420，按字符遍历的算法跑 779 万次 → **冻结** |

**关键对比**：批量导入（`batch-import-modal.ts`）一直用 `readVaultTextAutoDecoded`，
只有单本导入漏了 —— **同一功能两条路径，一条正确一条破坏文件**。
而 `shared/text-encoding.ts` 的注释早已写明「GBK 编码的 .txt 在真实网文里很常见」。

**修复三处**：

1. 单本导入改用 `readVaultTextAutoDecoded(this.app, file)`
2. 字数用 `countCjkWordsAndNumbers(content)` 而非 `content.length`
3. `SegmentAwareBreakdown.run` 加 `text.length` 兜底分段：
   长度 > `maxDirectWords * 4` 时强制分段，保护主线程

**真实验收**（重新导入《莽荒纪》）：

| 指标 | 修复前 | 修复后 |
|---|---|---|
| wordCount | **7,790,420**（乱码字符数） | **3,663,827**（真实 CJK 字数） |
| 书目录源文件 | 20MB 乱码「锟斤拷」 | 13.7MB 正常中文「《莽荒纪》章节目录…」 |
| U+FFFD 替换字符 | 大量 | **0** |
| 拆解日志「覆盖字数」 | 7,562,410（乱码） | **4,949,399**（真实） |
| 执行模式 | ⚠️ **主线程模式** | ✅ **Worker 线程** |
| 全文分批 | 1 段 | **74 段** |
| 17 分钟后进度 | **0%（完全冻结）** | **24%（持续前进）** |

### 18.3 缺陷 232：非流式 callAI 没有并发配额

**现象**：拆解跑到 12% 时，连一个「只回复 ok」的 `callAI` ping 都 **30 秒无响应**。

**根因**：`AIApiClient.activeStreams` 只统计**流式**请求；非流式 `callAI`
完全不受并发限制。缺陷 230 给 verify / relations 各加了并发 4，
叠加维度并发 3 × 任务并发 2，可能同时打十几个请求 → 触发云端限流 →
**所有** AI 请求一起变慢。

**修复**：新增 `activeCalls` 计数器 + 等待队列，`callAI` 进出时申请/归还配额：

```ts
await AIApiClient.acquireCallSlot(model, options?.signal);
try {
    result = await this.callAIInternal(...);
} finally {
    AIApiClient.releaseCallSlot();
}
```

用标准信号量（不在 waiter 里加超时兜底 —— 配额只会因 release 增加，
超时强放会让 `activeCalls` 超过 limit，失去限流意义）。

### 18.4 新增判据（并入 §5）

57. **同一功能的多条入口必须共用同一套 I/O 原语**。批量导入用编码探测、
    单本导入用 `vault.read`，后者破坏了源文件。发现「同一件事有两条路径」时，
    先对齐它们的读写方式。
58. **编码错误会伪装成「性能问题」**。乱码让 CJK 计数极小（判成短文本）
    但字符数极大（遍历爆炸），表现为「主线程卡死」而非「乱码报错」。
    排查冻结时先看 `text.length` 与 CJK 字数的比值。
59. **分段判断要有长度兜底**。只按语义单位（字/词）计数，遇到编码异常
    或大量非目标字符时会失效；用 `text.length` 做第二道闸门。
60. **并发改造必须接入全局配额**。局部并发（4 批）叠加维度并发与任务并发后
    会打满云端限流，连累其他所有 AI 功能。非流式请求此前完全无限制。

---

## 19. 取消后 activeCount 永久泄漏（缺陷 234）

### 19.1 现象（真实观测，366 万字《莽荒纪》）

拆解跑到 24% 时调用 `cancelByBook(bookId)`，随后观测 20+ 分钟：

| 观测项 | 值 |
|---|---|
| `task.status` | `cancelled`（先变 cancelled，后又回到 processing） |
| `controller.signal.aborted` | **`true`** |
| `activeCount` | **1（永久不归零）** |
| `lastSeenAlive` | 8 秒前（心跳仍在刷新） |
| CPU | 244.046875，**连续 30 秒零增长** |
| 60 秒内 LLM 调用 | **0** |
| Worker 队列 / 活跃任务 | **0 / 0** |

### 19.2 判定

排除了三个常见嫌疑：

- **不是死循环**：CPU 完全不动
- **不是等 LLM**：60 秒内零 `callAI`
- **不是等 Worker**：Worker 队列空、活跃任务 0

剩下唯一解释：主线程卡在某个**不响应 abort signal** 的 `await` 上，
该 Promise 永不 resolve → `finally` 里的 `activeCount--` 永不执行
→ 后续所有拆解被 `maxConcurrency` 卡死。

### 19.3 修复：取消竞速

新增 `raceWithAbort(work, signal)`：

```ts
private async raceWithAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) throw new Error('任务已取消');
    let onAbort: (() => void) | null = null;
    const abortPromise = new Promise<never>((_, reject) => {
        onAbort = () => reject(new Error('任务已取消'));
        signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
        return await Promise.race([work, abortPromise]);
    } finally {
        if (onAbort) signal.removeEventListener('abort', onAbort);
    }
}
```

维度执行改为：

```ts
const breakdownOutput = await this.raceWithAbort(
    this.breakdownDimension(task, dimension, onProgress, controller.signal, ...),
    controller.signal,
);
```

**权衡**：底层 Promise 会继续在后台跑完（JS 无法强制终止 Promise），
但**任务生命周期不再被它拖住** —— `finally` 能执行、计数能归还。
底层后续写入前都会检查 `controller.signal.aborted`（1560 / 1607 行），
不会把已取消的结果写进报告。

比「永久占住并发槽、后续所有拆解都启动不了」好得多。

### 19.4 新增判据（并入 §5）

61. **取消必须能中断「任务生命周期」，不能只设状态位**。
    `task.status = 'cancelled'` + `controller.abort()` 都只是发信号；
    若底层 await 不响应，任务仍占着并发槽。必须用竞速把生命周期收回来。
62. **排查卡死先排除三种常见原因**：CPU 是否增长（死循环）、
    是否有 LLM 调用（等 API）、Worker 队列是否为空（等 Worker）。
    三者都排除后，剩下的就是「不可中断的 await」。
63. **`activeCount` 泄漏是级联故障**。一个任务泄漏会让
    `while (activeCount < concurrency)` 永不成立 → 后续所有拆解排队不动，
    表现为「点开始拆解没反应」，与实际原因（上一个任务没释放）完全无关。

---

## 20. 报告体积失控与门禁误报（缺陷 235–236）

### 20.1 缺陷 235：拆解报告把全量数据塞进 frontmatter

**现象**（完整拆解《莽荒纪》后的产出）：

| 报告 | 大小 | 行数 | 主要来源 |
|---|---|---|---|
| 节奏分析.md | **3,764,603 字节** | 97,304 | `emotionPoints` 9 万+ 条 |
| 结构拆解.md | 867,801 字节 | — | `rhythmUnits` 56 万字符 + `narrativeTemporality` 12 万 |
| 人设提取.md | 854,970 字节 | — | `characters` 40 万字符 + `relations` 11 万 |
| 写作技巧.md | 99,530 字节 | — | — |
| 可读性分析.md | 8,708 字节 | — | 数据量小 |
| 商业价值.md | 8,254 字节 | — | 数据量小 |

八个拆解器都是同一模式：

```ts
const content = `---\n${frontmatter}\n---\n\n${body}`;
```

`frontmatter` 是 `JSON.stringify(全量分析数据, null, 2)`。

**三个后果**：
1. **Obsidian 卡顿** —— 每次打开/搜索/解析 frontmatter 都要处理几 MB JSON
2. **报告不可读** —— 用户打开看到的是几万行 JSON，不是分析结论
3. **生成慢** —— 节奏分析耗时 **2,872,051ms（47.9 分钟）**，大部分在序列化 + 写盘

**修复两层**：

1. **节奏分析专项**（最严重）：
   - body 里 `emotionPoints` 全量表格 → 按强度降序取 **Top 60**，并附「共 N 个，上表前 60」
   - frontmatter 里 `emotionPoints` 全量 → `emotionPointsTotal`（计数）+ `emotionPointsTop`（Top 60）

2. **共享体积保护**（`shared/report-size-guard.ts`，8 个拆解器统一接入）：
   - `MAX_FRONTMATTER_BYTES = 128KB`
   - 未超限：原样返回（零改动）
   - 超限：递归裁剪超大数组为「前 50 项 + 计数 + 说明」，加 `__sizeGuard` 标注
   - 裁剪后仍超限：只保留标量字段 + `__oversize` 标记

### 20.2 缺陷 236：门禁基线用行号做 key，行号漂移就误报

**现象**：给 `style-deconstructor.ts` 加一行 import 后，`check:list-judgment` 报
「新增反模式 3 处」，但那 3 处是**既有代码**，只是行号从 264/285/287 变成 265/286/288。

**根因**：基线 key 是 `${file}:${line}:${rule}`。

**危害**：任何无关的插入/删除行都会让既有条目误报为「新增」，
逼人习惯性 `--update-baseline`，**门禁失去意义**。

**修复**：key 改为 `${file}::${name}::${rule}`（名单变量名），
行号只作为 `detail` 里的展示信息。基线从 14 条（行号 key）重建为
14 条（名单名 key），无新增。

### 20.3 新增判据（并入 §5）

64. **frontmatter 是元数据，不是数据仓库**。全量分析数据应留在内存/独立
    JSON，Markdown 的 frontmatter 只放摘要 + Top-N。3.7MB 的 frontmatter
    会让 Obsidian 每次解析都卡。
65. **报告体积要有硬上限**。数据量随书的规模线性增长，没有上限就必然失控。
    128KB 是实测可接受的上界（正常报告 8KB，超限的都在 800KB+）。
66. **门禁基线不能用会漂移的标识符做 key**。行号、列号、字符偏移都会因
    无关改动而变；用稳定的语义标识（变量名、函数名、规则 ID）。
    否则门禁会变成「提醒你更新基线」的噪音源。

---

## 21. 角色名「真名+修饰」碎片（缺陷 238）

### 21.1 现象

完整拆解《莽荒纪》后，人设报告的「主要人物」有 134 个，其中 36 个（26.9%）
是「真名 + 2 字修饰」的拼接：

| 碎片 | 原文 | 真名 |
|---|---|---|
| 夏皇摇头 | 「夏皇摇头道，」 | 夏皇 |
| 纪宁轻声 | 「纪宁轻声感叹。」 | 纪宁 |
| 纪宁恭敬 | 「纪宁恭敬道。」 | 纪宁 |
| 纪宁则是 | 「纪宁则是……」 | 纪宁 |
| 主人解释 | 「桓木主人解释道：」 | 桓木主人 |

### 21.2 根因

两条提取路径都做「最长匹配」：

1. `dialoguePattern = /([\u4e00-\u9fa5]{2,4})(?:说|道|喊|...)/g` —— `{2,4}` 贪婪
2. 姓氏正则 `new RegExp(surname + '[\u4e00-\u9fa5]{1,2}', 'g')` —— 同样贪婪

实测 `dialoguePattern` 捕获 1,446 种，按长度：

| 长度 | 种类 | 占比 |
|---|---|---|
| 2 字 | 122 | 8.4% |
| 3 字 | 170 | 11.8% |
| **4 字** | **1,154** | **79.8%** |

4 字捕获几乎全是「真名 + 修饰」。

`isPlausibleName` 挡不住：它只检查「半数字符是 stop chars」，
「纪宁轻声」= 4 字中 0 个 stop chars → 放行。

### 21.3 修复：碎片归并

新增 `mergeCharacterFragments(text, candidates)`：

```
候选 C（≥3 字），依次尝试剥离 1 字与 2 字后缀：
  parent = C.slice(0, -cut)
  if parent.length < 2: 跳过
  if parent 出现次数 >= C 的 10 倍 且 >= 100 次: C 是碎片，归并到 parent
```

**为什么试两种剥离**：
- 「纪宁连」= 2 字名 + 1 字 → 去 1 字命中「纪宁」
- 「纪宁轻声」= 2 字名 + 2 字 → 去 1 字是「纪宁轻」（53 次，低频），去 2 字才命中「纪宁」

**为什么 `parent.length < 2` 是关键约束**：
单字姓氏（纪 47,854 次 / 孔 885 / 孟 330 / 丹 1,973 / 白 7,189）天然高频，
不加这条会把「纪九火」「孔秀连」「白水泽」全误杀。

### 21.4 真实验证

| 候选 | 判据结果 |
|---|---|
| 纪宁连 / 纪宁轻声 / 纪宁恭敬 / 纪宁则是 / 纪宁疑惑 / 纪宁点头 | ✅ 全部识别为碎片 |
| 纪九火 / 黄毛大熊 / 孔秀连 / 孟俊连 / 丹宝连 / 白水泽 / 尉迟雪 / 苏尤姬 / 木子朔 / 崔府君 / 惜月郡主 / 夏城邑 | ✅ 全部保留 |

**运行时**（56 万字片段，无 LLM）：
- 修复前 `fragsStillPresent` 含「纪宁连」
- 修复后 **`fragsStillPresent: []`**

### 21.5 两条路径都要归并

`extractNameCandidates`（对话+姓氏）与 `appendMinedNameCandidates`（高频串挖掘）
都会产出碎片。归并方法被抽为 `mergeCharacterFragments`，
在 `extractNameCandidates` 排序前调用一次，在 mined 路径末尾对
`nameCandidates` 数组再调用一次（`mergeCharacterFragmentsInList`）。

### 21.6 新增判据（并入 §5）

67. **「最长匹配」是中文实体提取的系统性缺陷源头**。中文没有词边界，
    `{2,4}` 会一路吃到标点/动词；真名与「真名+修饰」在频次上有数量级差异
    （10 倍以上），这个差异可用作归并判据。
68. **归并判据必须能被单字前缀排除**。单字姓氏在中文文本里天然高频
    （「纪」47,854 次），任何「短前缀更常见」的判据都要先要求前缀 ≥2 字。
69. **同一功能的 N 条路径要共享同一后处理**。碎片归并最初只加在
    `extractNameCandidates`，mined 路径漏了 —— 抽成公共方法才能根治。

### 21.7 自我更正：「缓存命中不重写报告」不成立

上一轮 §20 记了一条遗留：「缓存命中时旧报告不重写，导致修复前的超大报告留存」。
**这条判断是错的**，核实过程：

1. `deconstruction-scheduler.ts:1384-1410` 的缓存命中分支，第一件事就是
   调 `saveDimensionResult(task, dimension, cached.result)`——它会走
   各拆解器的 `saveAnalysisToMarkdown`，**用当前代码重新生成报告**。
2. 源码注释（1385 行）明确写着：「缓存命中只代表不必重算，不代表报告已在磁盘上；
   旧实现直接 return，重拆会显示 100% 但报告缺失/陈旧。」——这个问题早就修过。
3. 当前三份报告的 frontmatter 分别是 52 / 25 / 33 行，**全是新格式**。

**真正的原因是构建时机**：那次拆解跑的是 build 之前的旧产物。
记录这条是为了避免后续按错误前提去改 。

新判据：
70. **「缓存导致旧数据留存」这类结论必须查一次缓存分支的实际代码**。
    缓存命中 ≠ 跳过落盘；很多系统在命中后仍会用缓存值重新生成输出。
    不核实就改缓存策略，是在修一个不存在的问题。

---

## 22. 主名选择错误：真名被降级成别名（缺陷 239–240）

### 22.1 现象

第五轮拆解的人设报告里出现 `### 万魔之`，其「别名」一栏写着「万魔之主、万魔之」。

说明 `mergeDuplicateCharacters` **已经正确判定两者是同一角色**，
但**主名选了短的那个**，把真名「万魔之主」降级成了别名。

同类：`百微` vs `北山百微`（姓+名被截成名）。

频次实测：

| 短名 | 次数 | 完整名 | 次数 |
|---|---|---|---|
| 万魔之 | 313 | 万魔之主 | 311 |
| 百微 | 558 | 北山百微 | 501 |

### 22.2 根因一（缺陷 239）：union 按 mentionCount 选主名

```ts
if (charA.mentionCount >= charB.mentionCount) {
    parent.set(rootB, rootA);   // rootA 成为主名
} else {
    parent.set(rootA, rootB);
}
```

短名的次数常常略多（「万魔之」也能独立成句），于是真名被降级。

**修复**：若一个名字是另一个的扩展（**前缀或后缀**相同且更长），
且次数差距不大（≥ 对方 80%），主名选长名：

```ts
const isExtension = (
    longer.name.startsWith(shorter.name) || longer.name.endsWith(shorter.name)
) && longer.mentionCount >= shorter.mentionCount * 0.8;
const keepA = isExtension ? longer === charA : charA.mentionCount >= charB.mentionCount;
```

必须同时看前缀与后缀：「万魔之」→「万魔之主」是前缀扩展，
「百微」→「北山百微」是后缀扩展。

### 22.3 根因二（缺陷 240）：mergedMap 用「先遍历到的成员」当主对象

修完 239 后主名还是错的。加临时 `log.info` 发现**日志根本没打印**——
说明 `union` 里的 `charA && charB` 为 false，走了别的路径。

真正的原因是 `mergedMap` 的构造：

```ts
const rootName = find(char.name);
if (!mergedMap.has(rootName)) {
    mergedMap.set(rootName, { ...char, aliases: [...char.aliases] });  // ← char 是遍历到的
}
```

`rootName` 正确是「万魔之主」，但 `{ ...char }` 里的 `char` 是**遍历顺序上第一个成员**。
「万魔之」排在前面时，主对象是 `name: '万魔之'`，报告标题就写成了它。

**修复**：主对象必须取 `rootName` 对应的角色：

```ts
const preferred = nameToChar.get(rootName) ?? char;
const initialAliases = char.name === rootName
    ? [...preferred.aliases]
    : Array.from(new Set([...preferred.aliases, char.name]));
mergedMap.set(rootName, { ...preferred, aliases: initialAliases });
```

`initialAliases` 那一段是连带的：先遍历到的非主名成员，它的名字必须进别名，
否则合并后别名会丢。

### 22.4 真实运行时验收

用真实《莽荒纪》文本 + `mergeDuplicateCharacters` 直接跑：

| 用例 | 修复前 | 修复后 |
|---|---|---|
| 万魔之(313) vs 万魔之主(311) | 主名「万魔之」，别名丢失 | 主名 **「万魔之主」**，别名 `["万魔之"]` |
| 百微(558) vs 北山百微(501) | 未合并 | 主名「北山百微」 |
| 纪宁(43929) vs 纪宁儿(5) | 未合并（正确） | 未合并（正确）✓ |

### 22.5 新增判据（并入 §5）

71. **合并同一实体时，「主名」不能只按出现次数选**。中文里短名（截断）
    常因独立成句而次数略多，按次数选会把真名降级。必须让「完整名」优先。
72. **union-find 的 root 只决定「归到哪」，不决定「用哪个对象」**。
    `mergedMap.set(rootName, {...char})` 里 char 是遍历到的成员，
    必须显式取 `nameToChar.get(rootName)` 才是主对象。
73. **字符串搜索验证在 minify 产物上无效**。`main.js` 开了 minify，
    局部变量名与注释全被压掉；验证要落在**行为**上（构造数据跑一遍）。
74. **临时加 log 是定位「分支没走到」的最快手段**。239 修完主名还错，
    加一行 `log.info` 发现根本没打印 —— 直接排除了 union 分支，
    把范围缩到 mergedMap 构造。

---

## 23. 分段拆解时碎片归并失效（缺陷 241）

### 23.1 现象

第七轮完整拆解（366 万字，走分段路径）后，报告里仍有 13 个碎片：
`夏皇摇头`、`余薇则`、`卜英皱眉`、`孟岩默`、`金衣纪`、`白叔开口`、
`熊笑眯眯`、`宁咧嘴一`、`孔秀正`、`孔秀忽`、`秋叶连`、`白衣姜君`、`纪留真连`。

但同一个 `analyze()` 在**片段**上跑（不分段）时，碎片归并**有效**
（实测 `fragsPresent: []`）。

### 23.2 根因：判据用的是「段文本」频次，不是全文

分段拆解时每段独立调 `analyze()`，而 `mergeCharacterFragments` 用
**该段文本**统计出现次数。

实测 5 万字段：`夏皇摇头` 0 次、`夏皇` 0 次 —— **两者都不在该段**。
碎片是在另一段提取出来的，那段里「夏皇」的频率不足以满足
`parentCount >= childCount * 10 && parentCount >= 100`。

于是碎片在各段都被保留，`combineResults` 拼接后成了最终名单。

### 23.3 修复：合并后用全文再归并一次

在 `SchedulerSegmentIntegration.verifyCombinedCharacters` 里，
对合并后的角色表用**全文**（`textSample` 实为全文）重跑一次归并：

```ts
const normalizedNames = characters.map(c => c.name).filter(...);
CharacterDeconstructor.mergeCharacterFragmentsInListStatic(textSample, normalizedNames);
const mergedNames = new Set(normalizedNames);
const afterMerge = characters.filter(c => mergedNames.has(String(c.name ?? '')));
const finalCharacters = afterMerge.length > 0 ? afterMerge : characters;
```

后续 `candidates` 与 `filtered` 都改用 `finalCharacters`。

同时把两个归并方法改成 `static`，让调度层可以直接调用。

### 23.4 新增判据（并入 §5）

75. **副作用式后处理在分段架构下必须重跑**。任何依赖「全文统计」的判据
    （频次比、密度、分位数），在分段拆解时用段内数据都会失效；
    combine 之后必须用全量数据再执行一次。
76. **「片段验证通过」不等于「完整流程通过」**。同一个 `analyze()` 直接调用
    与走 `SegmentIntegration` 是两条路径，前者不经过 combine。
    验证必须覆盖真实调用链。

### 23.5 缺陷 242：LLM 全通过时提前 return，丢掉归并结果

补完 241 的全文归并后，用模拟分段路径验证仍然不生效。

根因在 `verifyCombinedCharacters` 的提前返回：

```
if (keep.size === 0 || keep.size === candidates.length) return result;
```

`result` 是 combine 的原始输出，里面的碎片还没被 `finalCharacters` 归并掉。
LLM **全部通过**时（真实场景常见：候选本来就不多）直接返回了它，
归并结果被丢弃 —— 第七轮 13 个碎片正是这样漏出来的。

修复：只在「全部被判掉」时返回原结果：

```
if (keep.size === 0) return result;
```



**验证**（构造 7 个角色含 3 个碎片，走 verifyCombinedCharacters）：

| | 修复前 | 修复后 |
|---|---|---|
| 角色数 | 7 | **4** |
| 残留碎片 | 夏皇摇头、余薇则、白叔开口 | **[]** |

新判据：
77. **提前返回的分支必须核对返回值的「新鲜度」**。
     返回的是入参对象，任何在它之后做的处理都会被丢弃。
    「全通过」「无变更」这类看似安全的早退，恰恰最容易吞掉后处理结果。

---

## 24. 厚度判据卡死低频碎片 + 批次切开对照（缺陷 243–247）

### 24.1 现象：十轮拆解后残余的碎片

| 候选 | 全书次数 | 真实身份 | 原文证据 |
|---|---|---|---|
| 孟俊连 | 4 | 孟俊 + 连（副词「立刻」） | `孟俊连传音道` |
| 孟忻则 | 3 | 孟忻 + 则是 | `孟忻则是脆声道` |
| 孔秀连 | 7 | 孔秀 + 连道 | `孔秀连道` |
| 侯五城 | 140 | 侯五城主（短名截断） | — |
| 百微 | 558 | 北山百微（姓+名 vs 名） | — |

### 24.2 根因一（缺陷 243）：长度差判据只允许 1 字

`isSameCharacter` 的 `longer.length - shorter.length === 1` 挡住「北山百微 vs 百微」
（差 **2 字**）——姓+名 vs 名是中文最常见的同人形态，却被判为不同角色。

修复：后缀匹配时允许差 2 字。

```
const diffAllowed = diffLen === 1 || (isSuffixExtension && diffLen === 2);
```

实测安全性：全文满足「endsWith 且差 2 字」的候选对只有这一组。

### 24.3 根因二（缺陷 244/245）：归并方向只认「长名是碎片」

238 的判据 `parentCount >= childCount * 10` 只处理「长名是碎片」
（纪宁轻声 → 纪宁）。存在相反情形：短名是长名的截断
（侯五城 140 vs 侯五城主 77，短名次数只是长名的 1.8 倍）。

修复：新增反向归并，短名次数 ≥ 长名 × 0.8 且长名 ≥ 3 次时，主名选长名。

缺陷 245 是它的直接续集：反向合并只查 `k.startsWith(name)`，
漏掉 **后缀扩展**（百微 → 北山百微 是姓+名）。改成
`k.startsWith(name) || k.endsWith(name)`。

### 24.4 根因三（缺陷 246）：Top-N 只按出场次数排

`analyze()` 只把出场次数 Top-120 送 LLM 校验。`孟俊连`(4)、`孟忻则`(3)、
`孔秀连`(7) 这类碎片永远排在 120 名之外，**从不被送审**。
统一分块路径本应全量送审，但单块内同样适用。

修复：给「候选表里存在其更短前缀」的名字加可疑度权重，优先送审。

### 24.5 根因四（缺陷 247，**主因**）：批次切分把碎片与真名拆开

这是本轮最关键的发现，用 A/B 对照实测确认（deepseek-flash，同一份全文）：

| 候选 | 单独送审 | 与真名同批送审 |
|---|---|---|
| 孟俊连 | **0.77**（放行） | **0.05**（剔除） |
| 孔秀连 | **0.77** | **0.05** |
| 孟忻则 | **0.77** | **0.05** |
| 子朔 | **0.50** | **0.05** |
| 百微 | **0.50** | **0.05** |

模型单独看 `孟俊连传音道` 只觉得像个名字；同批看到 `孟俊` 才能识别这是
「名字 + 副词连」的拼接碎片。

`VERIFY_BATCH_SIZE = 20` 按出场次数排序切批。把 121 个真实候选按序切批后，
7 组「真名 + 碎片」有 **6 组被切到不同批次**：

| 碎片 | 序号 | 真名 | 序号 | 是否同批 |
|---|---|---|---|---|
| 孟俊连 | 76 | 孟俊 | 86 | 否 |
| 孔秀连 | 95 | 孔秀 | 43 | 否 |
| 孟忻则 | 101 | 孟忻 | 87 | 否 |
| 百微 | 9 | 北山百微 | 20 | 否 |
| 子朔 | 17 | 木子朔 | 36 | 否 |
| 黄毛大 | 16 | 黄毛大熊 | 8 | **是** |

修复不依赖批次归属：`extractCandidateEvidence` 把只差 1–2 字、互为前缀/后缀的
其它候选挂到每个候选的 `related` 上，prompt 渲染成「相近候选」对照行，
并在 system prompt 里给出「名字 + 副词/连词」的拆解规则。这样**无论怎么切批**，
模型都能看到对照。

真实 A/B 复验（修复后）：

| 候选 | 单独送审 | 与真名同批 |
|---|---|---|
| 孔秀连 / 孟俊连 / 孟忻则 / 侯五城 / 子朔 / 百微 | **全部 0.05** | **全部 0.05** |
| 孔秀 / 孟俊 / 孟忻 / 木子朔 / 北山百微 / 侯五城主 | — | **0.71–0.77（全保留）** |

### 24.6 新增判据（并入 §5）

78. **「送审」不等于「被正确判断」。** 模型判单个条目与判一批条目给出的分数可以差
     15 倍（0.05 vs 0.77）。凡是「找碎片/找重复/找异常」这类**需要对照**的任务，
     必须保证对照项与目标项在**同一次请求**里，或显式写进 prompt，
     不能依赖批次切分恰好把它们分到一起。
79. **阈值只能筛「模型能稳定判出的档」，不能筛「模型自己也犹豫的档」。**
     `孟俊连` 在两次真实调用里给出 0.10 与 0.77 —— 这类判定的方差大于阈值间距，
     靠调阈值解决不了，必须改证据（补对照）而不是改分数线。
80. **双向包含匹配要覆盖前缀与后缀两种扩展。** 「姓+名 vs 名」是后缀扩展，
     「名+修饰 vs 名」是前缀扩展。只写 `startsWith` 会漏掉一半同人形态。
81. **绝对下限是隐式白名单的另一种形态。** `parentCount >= 100` 这类常数把
     「次数少」当成了「不是碎片」。它挡住了真实碎片（孟俊 62 次）也保住了
     真实低频角色 —— 两者只能靠 LLM 看上下文区分，不能靠常数。

---

## 25. 声音指纹：第二条漏网路径（缺陷 248）

### 25.1 现象：主角色表清零后，报告尾部仍有碎片

第一轮修复（243–247）后真实全本重拆：角色数 **121 → 91**，
前缀/后缀包含关系 **0 个**。但报告尾部「## 角色声音指纹」仍有：

| 残留条目 | 真实身份 |
|---|---|
| 厄孔担心 | 厄孔 + 担心（名字+动词） |
| 余薇没 | 余薇 + 没 |
| 传音安抚 | 传音 + 安抚 |
| 有些不甘 | 副词短语 |

### 25.2 定位证据：字段缺失暴露了路径

这 4 条**没有「出场次数」字段**，只有对话指纹字段。
主角色表的条目全部有出场次数 —— 说明它们不是同一批数据，
**走了另一条代码路径**。

查代码确认：`analyzeVoiceFingerprint(text, characters)` 在每一段里
独立调用 `extractCharacterDialogues`（正则匹配「名字+说话动词+引号」），
它根本不读 `characters` 的输出名单，只借用名字去全文找台词。

### 25.3 根因：combine 时整对象展开

`IncrementalResultAggregator.combineCharacterResults` 末尾：

```ts
return {
    ...results[results.length - 1],   // ← voiceFingerprint 从这里来
    characters,
    ...
};
```

`characters` 被替换成合并后的 91 个，但 `voiceFingerprint` 原样是
**最后一段**的。最后一段的说话人是块内统计候选，从没经过
`verifyCombinedCharacters` 的 LLM 校验。

### 25.4 修复：两处同步过滤

1. `combineCharacterResults`：用合并后的角色名过滤指纹表；
   全不匹配时降级为空表（宁可没有，也不要带碎片落库）。
2. `verifyCombinedCharacters`：LLM 校验剔除伪角色后，同步过滤指纹表。

### 25.5 真实运行时验收

见 §26（第二轮全本重拆结果）。

### 25.6 新增判据（并入 §5）

82. **一个报告里出现「无来源的平行数据」，先查是不是多条路径各算一份。**
     声音指纹、关系网、弧线都可能是独立提取的——过滤主表不会连带过滤它们。
83. **「组合结果」用对象展开时必须逐字段核对来源。**
     `...lastSegment` 会把未处理的字段一起带出来，而合并逻辑只覆盖了它认识的那几个。
84. **字段缺失是路径指纹。** 同一份报告里两种条目结构不同（一个有出场次数、
     一个没有），基本可以断定它们来自不同代码路径——这是定位最省力的线索。

---

## 26. 候选召回：截断与固定长度（缺陷 249）

### 26.1 现象：碎片 0 之后还剩一个「方向反了」的条目

第二轮全本重拆：角色 81 个、包含关系碎片 **0**、声音指纹碎片 **0**。
但 `### 高冠侍`(6 次) 在，`### 高冠侍者`(6 次) 不在 —— 留下的是**碎片**。

原文全是完整形态：

- 这**高冠侍者**面白无须，气息yīn冷
- **高冠侍者**一拂袖
- **高冠侍者**目光扫过这九十六人

### 26.2 根因一：`slice(0, 50)` 硬截断

`extractNameCandidates` 末尾 `.slice(0, 50)`。数量上限是一种隐式名单：
它假定「第 51 名以后都不重要」。实测该段候选中 `高冠侍者` 排 50 名之外。

### 26.3 根因二：姓氏正则对单字姓最多取 3 字

```ts
new RegExp(surname + '[\\u4e00-\\u9fa5]{1,2}', 'g')
```

单字姓（高/纪/孟…）最多匹配 3 字，`高冠侍者`（4 字）**永远匹配不到**。
而 244/245 的反向归并要求「长名也在候选表里」才能工作 —— 真名从不存在，
归并无从发生。

### 26.4 修复

1. 移除 `slice(0, 50)`，交给统计门槛（count >= 5）+ LLM 校验
2. 新增 `collectTrailingExtensionCandidates`——**纯共现统计，无任何词表**：
   若候选在原文中的紧邻后继字符唯一且占比 ≥ 0.8，产出更长形态。
   - `高冠侍` 6 次后继全是「者」→ 产出 `高冠侍者`
   - `纪宁` 的后继分散（说/点/笑/道）→ 不产出
   - 说话动词排除（避免把 238 的碎片又造回来）

### 26.5 真实运行时验收（分段尺寸 5 万字，含目标名窗口）

| | 修复前 | 修复后 |
|---|---|---|
| 候选数 | 51 | 50 |
| `高冠侍者` | **false** | **true** |
| `高冠侍` | **true** | **false**（已归并） |

### 26.6 新增判据（并入 §5）

85. **数量上限是隐式名单。** `.slice(0, 50)`、`Top-N` 这类写法假定「后面的都不重要」，
     与显式黑名单是同一个错误。门槛应该来自统计（频次/占比），不是来自名次。
86. **固定长度正则必然漏掉更长形态。** `姓 + {1,2}` 对单字姓封顶 3 字。
     补法不是把长度加到 3，而是用「原文后继是否唯一」这类共现判据自动发现长名。
87. **归并/去重的前提是双方都在集合里。** 244/245 的反向归并要求长名存在；
     召回阶段丢掉了长名，后续所有归并逻辑都会静默失效——
     表现为「碎片留下了、真名不见了」，很容易被误读成归并方向错。

---

## 27. 别名对：同一角色占两条（缺陷 250）

### 27.1 现象

缺陷 249 之后重拆：包含关系碎片 0、声音指纹碎片 0，但出现 9 组
**两边都是真角色**的条目：

| 短名 | 长名 | 长/短 | 真实关系 |
|---|---|---|---|
| 黎星 | 黎星宫主 | 0.79 | 同人 |
| 金阳 | 金阳神君 | 0.77 | 同人 |
| 徐符 | 徐符仙人 | 0.74 | 同人 |
| 侯五城 | 侯五城主 | 0.55 | 同人 |
| 陆吾 | 陆吾真神 | 0.46 | 同人 |
| 龙鲸 | 龙鲸妖王 | 0.22 | **不同指代**（族名） |
| 白衣 | 白衣少年 | 0.23 | **不同指代**（泛称） |
| 金钟 | 金钟老祖 | 0.31 | **不同指代** |

报告里 `### 金阳` 与 `### 金阳神君` 各自有出场次数、关系网、弧线，
且都被标成「主角 / 路人角色」——直接污染主角判定与关系网。

### 27.2 根因：人名校验只管「是不是人」，不管「是不是同一个人」

`verifyCharactersWithLLM` 对 `金阳`(0.68) 与 `金阳神君`(0.74) 都判为真角色，
两个都保留。而拆解路径（`character-deconstructor`）**从未调用过别名抽取**——
`extractTitlesAndAliases` 只存在于 `character-recognition-pipeline`（另一条路径）。

### 27.3 为什么不能用次数比

同人组 0.46–0.79 与不同指代组 0.22–0.31 **区间重叠**，
0.8 漏掉前五组、0.2 误并后三组。任何单一常数都分不开——必须看语义。

### 27.4 修复

新增 `LLMEnhancer.verifyAliasPairs(names, text)`：

1. 只为「只差 1–2 字、互为前缀/后缀」的候选对构造请求
   （123 个角色 → 全量 7503 对 → 实际只需 8 对）
2. 每对带原文证据（各 2 条片段），避免只看名字形态引入外部知识
3. `buildAliasPairPrompt` 明确区分「尊称同人」与「类别/泛称」
4. `samePerson === true && confidence >= 0.5` 时短名并入长名：
   累加出场/对话次数、短名写入长名 aliases、声音指纹同步合并

### 27.5 真实运行时验收（deepseek-flash + 《莽荒纪》全文，8 对，6.2 秒）

| 对 | samePerson | confidence | 结果 |
|---|---|---|---|
| 金阳 / 金阳神君 | true | 0.95 | 归并 |
| 徐符 / 徐符仙人 | true | 0.90 | 归并 |
| 黎星 / 黎星宫主 | true | 0.85 | 归并 |
| 陆吾 / 陆吾真神 | true | 0.80 | 归并 |
| 侯五城 / 侯五城主 | true | 0.55 | 归并（阈值 0.5） |
| 龙鲸 / 龙鲸妖王 | false | 0.70 | 保留两条（正确） |
| 白衣 / 白衣少年 | false | 0.85 | 保留两条（正确） |
| 金钟 / 金钟老祖 | false | 0.60 | 保留两条（正确） |

### 27.6 关键观察：真假分界在布尔值上，不在置信度数值上

「不同指代」组也给出 **0.60–0.85 的高置信度**（模型很确定它们不是同一人）。
若阈值设 0.6，真实的同人对 `侯五城/侯五城主`(0.55) 会被漏掉；
而 0.5 不会误并任何 `samePerson: false` 的对——布尔值已经排除。

置信度只用来挡「模型自己也不确定」的模糊判定（prompt 要求证据不足时给 0.3 以下）。

### 27.7 新增判据（并入 §5）

88. **「是不是」与「是不是同一个」是两个问题。** 实体校验通过不等于实体唯一。
     别名/同人去重需要独立的判定环节，不能指望校验顺带完成。
89. **布尔判定与置信度要分开用。** 模型对「不是」也能给高分；
     用单一置信度阈值同时表达两个维度，必然在两个方向上各错一头。
90. **去重前先确认两条都在表里。** 与判据 87 同源：249 的长名召回、
     250 的别名对，都是「集合不全导致后续逻辑静默失效」。

---

## 28. 主角消失与别名污染（缺陷 251–257）

### 28.1 现象（缺陷 250 修复后重拆，117 个角色）

| 问题 | 证据 |
|---|---|
| 别名全是碎片 | 余薇的别名：余薇师、余薇等、余薇转、余薇一、余薇前、余薇已、余薇和、余薇魂、余薇正 |
| 主角不是纪宁 | `mainCharacter_name: 余薇`，而纪宁全书 43,929 次 |
| **主角消失** | 117 条里没有 `纪宁`，但网络中心性写「核心角色：纪宁（PageRank=0.249）」 |
| **85 个「主角」** | 「角色定位：主角」出现 85 次 / 103 条（83%） |

### 28.2 缺陷 251：别名被碎片污染

`mergeDuplicateCharacters` 把每个被 union 的 `char.name` 无条件写进 aliases，
再 `slice(0, 10)` 截断：

```ts
merged.aliases = Array.from(new Set([...merged.aliases, char.name, ...char.aliases]))
    .filter(a => a !== merged.name)
    .slice(0, 10);
```

碎片挤掉真别名。修复：只保留 `findAliases` 的显式句式（又名/又称/外号）
+ LLM 确认的同人短名。

### 28.3 缺陷 254：规则判据不可靠，交给 LLM

5 轮规则修补（169 → 243 → 244 → 245 → 250）仍漏「名字 + 单字虚词」：

```ts
isSameCharacter('余薇', '余薇师')  // true
isSameCharacter('纪宁', '纪宁急')  // true
isSameCharacter('夏皇', '夏皇之')  // true
```

同批真实 LLM 调用却能准确区分：

| 对 | LLM samePerson |
|---|---|
| 余薇 / 余薇师 | **true**（原文是「余薇师姐」的省略） |
| 余薇 / 余薇等 | false |
| 余薇 / 余薇转 | false |
| 夏皇 / 夏皇之 | false |
| 夏皇 / 夏皇等 | false |
| 尉迟雪 / 尉迟雪点 | false |

修复：`mergeDuplicateCharacters` 里「模糊包含关系直接 union」的双层循环移除，
判定交给 `LLMEnhancer.verifyAliasPairs`。

### 28.4 缺陷 253 + 255：主角数量

两处独立成因，都表现为「一堆主角」：

**253**：合并时 `if (char.role === 'protagonist') merged.role = 'protagonist'`。
分段拆解时每段都有 `charIndex === 0` 的主角，combine 后 90 个都成了主角。

**255**：`enhanceCharacterRoles` 用向量相似度给**每个角色**分配 role，
参考向量里有 `'主角 主人公 故事核心 第一主角'`——任何戏份多的角色都和它接近，
于是 85 个被判 protagonist。

修复：
- 253：合并阶段争议主角降级为 `deuteragonist` 占位
- 255：向量判出的 protagonist 一律降级（向量只用于「主要配角/配角/小角色」这类可重数标签），
  再在设置唯一主角前先把其他所有 protagonist 降级

### 28.5 缺陷 256/257：主角被并进自己的形态

真实数据：

| 短名 | 次数 | 长名 | 次数 | LLM 判定 | 旧行为 | 正确 |
|---|---|---|---|---|---|---|
| 纪宁 | 43,929 | 金衣纪宁 | 几十 | samePerson=true（纪宁的形态） | 纪宁并入金衣纪宁 | **纪宁保留** |
| 纪宁 | 43,929 | 魔神纪宁 | 几十 | samePerson=true | 同上 | **纪宁保留** |

LLM 判「同一人」是对的（金衣纪宁/魔神纪宁确实是纪宁的形态），
但**主名选错**：旧实现一律「短名并入长名」，把出现 43,929 次的主角
并进了只出现几十次的形态名 —— 主角从报告里消失。

修复（257）：同人组内按**出现次数**选主名，次数相同时才优先字面更长的
（「金阳/金阳神君」这类尊称在同频时取全称）。

### 28.6 新增判据（并入 §5）

91. **「同一人」与「谁是主名」是两个问题。** 判定同人之后还要选主名，
     而主名的依据是**指代频次**，不是字面长短。别名归并一律「短→长」会在
     「主角 + 其形态/称号」这类对上把主角并掉。
92. **可重数的标签与唯一的标签不能混用同一套机制。** 「主角」全篇唯一，
     不能像「主要配角/配角/小角色」那样按相似度批量分配；向量相似度只适合后者。
93. **合并阶段的 role 冲突必须交给全局重算，不能就地取并集。**
     「任一成员是 X → 结果是 X」会在分段合并时把段内局部判定放大成全局结论。
94. **报告字段互相矛盾时，以「能对上的那个」为准。**
     这份报告里 `mainCharacter_name: 余薇` 与「核心角色：纪宁」同时存在——
     后者来自另一条统计路径，恰好是唯一正确的那条。

### 28.7 缺陷 258：别名混入对白片段

修复 255–257 后重拆，主角已是纪宁、主角数 1，但纪宁的别名是：

```
想走？、什么?、不对。、呼。、白衣纪宁、金衣纪宁、魔神纪宁
```

前四个是对白片段。`isPlausibleName` 只检查最后一个字是不是停用词，
而 `？` `?` `。` 都不在 `NAME_STOP_CHARS` 里 → 全部放行。

修复：人名必须**全部是汉字**（零误杀——复姓/少数民族名/音译名都是汉字）；
渲染层再加一道过滤，防止历史缓存里的残留继续输出。

新判据：
95. **字符集校验要覆盖整个字符串，不能只查首尾。**
     只检查「最后一个字是不是停用词」会放过 `想走？`——标点不在停用词表里。
     最稳的位置无关判据是「每个字符都必须属于允许的字符集」。

### 28.8 缺陷 259：LLM 全批失败静默降级

最后一轮验证时报告角色数反弹到 202，尾部全是碎片
（嘀咕/白勺/常见/万一千/急切/余人/孙女/高速前进/于自己/傅是谁），
别名列表为空。

直接调用 `caller.callAI` 拿到真实原因：

```
余额/额度不足（HTTP 402）：Insufficient Balance
```

**所有 LLM 调用都失败了**，`verifyCharactersWithLLM` 在
`if (allResults.length === 0) return candidates` 处静默返回原候选，
拆解继续跑完并落盘 —— 用户看到一份「202 个角色」的垃圾报告，
不知道一个请求都没成功。

修复：全批失败与 catch 分支都走 `notifyDegraded('character', ...)`，
提示「角色校验全部 N 批失败（保留统计结果，伪角色不会被剔除）」。

新判据：
96. **降级必须让用户看见。** `log.warn` 不是通知——用户不看控制台。
     凡是「跳过/降级/保留原值」的路径，都要走界面可见的通知链。
97. **「全部失败」与「部分失败」是不同的语义。** 部分失败可以静默
     （该批保留原值），全部失败意味着整个增强环节没生效，必须显式告知。

---

## 29. 重跑命中旧缓存（缺陷 260）

### 29.1 现象：连续三次「重跑成功」，但什么都没变

修完缺陷 251–259 后连续三次 `rerunBook(bookId, ['character'])`：

- 任务状态都是 `completed`、进度 100%
- **报告文件时间戳不变**
- **拆解日志里没有任何维度小节**（只有上一轮留下的空模板）
- 三次都返回 `task_xxx` id，UI 上都显示「拆解完成」

### 29.2 根因：缓存键不含算法版本

`dimensionCache` 的键是 `bookId:dimension`，命中条件是内容哈希相同：

```ts
const cacheKey = `${task.bookId}:${dimension}`;
const cached = this.dimensionCache.get(cacheKey);
if (cached && cached.hash === contentHash) {
    await this.saveDimensionResult(task, dimension, cached.result);  // 把旧结果再写一遍
    ...
}
```

缓存的本意是「同一任务内多个维度重复读同一内容时不重算」。
但 `rerunBook` 是**用户主动重跑**，期望的是「按当前代码重算」。
内容没变 → 哈希没变 → 命中缓存 → 把余额耗尽那轮留下的
202 个「角色」垃圾结果又写了一遍。

### 29.3 危害：验证结论全部作废

这次事故的严重性不在缓存本身，而在**它让前三轮验证变成了假的**：

| 轮次 | 我当时的结论 | 实际 |
|---|---|---|
| 1 | 「97 个角色，主角纪宁」 | 真实运行（余额耗尽前） |
| 2 | 「202 个角色」 | 真实运行（余额不足，LLM 全失败） |
| 3-5 | 「重跑验证中」 | **命中缓存，一行代码都没跑** |

如果没有先验证 `callAI` 是否可用、没有核对报告时间戳与日志，
我会把「缓存重写」当成「修复生效」交付。

### 29.4 修复

`rerunBook` 在 `addTask` 之前清掉本书所有维度的缓存：

```ts
for (const key of Array.from(this.dimensionCache.keys())) {
    if (key.startsWith(`${bookId}:`)) this.dimensionCache.delete(key);
}
log.info(`重跑《${bookId}》${dimensions?.join('、') ?? '全部维度'}，已清除维度缓存`);
```

不按 `dimensions` 过滤——不传时要重跑全部，传了也别让没列的维度继续用旧缓存。

### 29.5 新增判据（并入 §5）

98. **「重跑」与「重算」不是一回事。** 任何缓存都必须在「用户主动重跑」时失效；
     内容哈希只能判断「输入变了」，判断不了「代码变了」。
99. **验收必须先证明「这次真的跑了」。** 三个必查项：
     报告文件时间戳、日志里有维度小节、缓存 size 变化。
     任务状态 100% 不能作为证据——它会因各种早退路径被设置。
100. **「任务完成」是状态机结论，不是产出证据。** 状态由 `completedSet` 驱动，
     而 `completedSet` 可以在「缓存命中」「维度返回 undefined」等多条路径上被填充。
     判断有没有产出，要去看文件。

---

## 30. 关系网错乱与反派误判（缺陷 261–262）

### 30.1 现象：报告内部自相矛盾

真实报告（《莽荒纪》175 个角色）的「人物统计」写：

```
关键枢纽：余薇、孔至尊、白衣纪宁
```

但 `孔至尊` 在角色表里**根本不存在**——它只出现在关系网里。

### 30.2 缺陷 261：分段 id 不跨段稳定

实测缓存里的数据：

```
characters: 175
relations: 1162
orphanFrom: 74     ← 指向已删除角色的边
orphanTo:   184
```

**1162 条关系里 258 条是孤儿边。**

根因：分段拆解时每段都从 `char_0` 开始编号，同一个 id 在不同段指向
**不同的人**。而 `mergeCharacterRelations` 只按 id 去重：

```ts
const key = `${rel.fromId}->${rel.toId}::${rel.type}`;
```

于是「A 段的 char_32」和「B 段的 char_32」的边被当成同一对角色合并，
而最终角色表里这些 id 大多已不存在。

连带后果：`calculateNetworkStats` 按 id 查角色名，查不到就回退成 id 字符串，
`hubCharacters` 于是出现「孔至尊」这种已不存在的名字。

修复：
1. 记录 `(段序号, 局部 id) → 合并 key`
2. 合并关系时用 key 查合并后的角色，把 `fromId`/`toId` 换成新 id
3. 合并产生的自环边丢弃
4. 合并后给角色**重新分配全局唯一 id**（`char_0..char_N`）

### 30.3 缺陷 262：名字包含主角名必然是反派

真实数据：

```
| 白衣纪宁 | 反派 | 路人角色 | 89 | 89 | 3.3% | 99.0% |
```

`白衣纪宁` 是纪宁的形态（第 100 次出现），被标成反派。

根因：

```ts
if (context.includes(mainName)) { coOccurrenceCount++; ... }
```

`charName.includes(mainName)`（「白衣纪宁」包含「纪宁」）→ 每次出现都命中
「与主角共现」→ 100% 共现率；150 字窗口里必然能找到一个负面词 →
`negativeRatio > 0.3` → 判反派。

修复：包含关系直接返回 `false`——一个名字包含主角全名的人，
本身就是主角的形态/化身/别称，不可能是主角的对立面。

### 30.4 新增判据（并入 §5）

101. **跨段合并前必须确认「键」是全局稳定的。** 数据库自增 id、段内编号
     这类「局部唯一」的值一旦被当作全局键，会把无关记录粘在一起。
     合并键应该是语义稳定的（这里是角色名）。
102. **子串关系会污染所有「共现」类判据。** `A.includes(B)` 时，
     A 的每次出现都算与 B 共现——共现率恒为 100%，任何基于共现的
     比例阈值都失效。凡是算共现，先排除包含关系。
103. **统计口径与展示口径不一致时，报告会自相矛盾。**
     枢纽名字来自 relations，角色表来自 characters——两套数据不同步，
     读者就会看到「提到了一个不存在的角色」。

---

## 31. 增强阶段无限等待（缺陷 263）

### 31.1 现象：连续三次卡在 95%

修复 261/262 后连续三次全本重拆，都卡在 **95%** 不再前进，
每次超过 20 分钟，报告文件时间戳不变。

### 31.2 根因：95% 之前的调用链没有超时

`onEnhanceProgress` 把进度打到 95%，看似「正在做增强」，但实际执行顺序是：

```
verifyCombinedCharacters   ← 含 verifyCharactersWithLLM + verifyAliasPairs
    ↓
reviewCombinedShowTell / reviewCombinedStructureOrder
    ↓
enhanceWithLLMIfNeeded     ← 这里有 ENHANCE_TIMEOUT_MS（10 分钟）
```

**超时只保护了最后一环。** 前面的 `verifyCombinedCharacters` 有 try/catch
但没有超时——一旦某个 `callAI` 挂住不返回（网络层不超时），
`Promise.all` 就会一直等，整条链路无限阻塞。

### 31.3 修复

两处都加超时竞速：

1. `verifyAliasPairs`：5 分钟固定超时（正常 3–10 秒返回，已极宽松）
2. `verifyCharactersWithLLM` 批次池：按批数缩放
   `min(600_000, max(180_000, batches.length * 60_000))`

超时后返回空结果（不归并 / 保留统计值），不影响主流程落盘。

### 31.4 新增判据（并入 §5）

104. **超时保护要覆盖整条调用链，不能只包最后一环。**
     「有 try/catch」不等于「不会卡住」——catch 只在抛错时生效，
     而挂住的 Promise 永远不抛。
105. **进度百分比不是执行阶段证据。** 95% 看起来像「在做增强」，
     但它同时也覆盖了 95% 之前的所有未完成工作。定位卡点时
     要看代码里的实际调用顺序，不能按百分比推断。
106. **固定超时值要说明依据。** 「5 分钟」的依据是「正常 3–10 秒」——
     差了 30 倍以上才敢叫兜底；否则正常慢请求会被误杀。

### 31.5 缺陷 264：向量增强夹在两个有超时的环节之间，自己没有

补完 263 后再跑，仍卡 95%。这次逐环节实测排除了所有「看起来慢」的地方：

| 环节 | 实测 | 结论 |
|---|---|---|
| 175 个名字的 `verifyCharactersWithLLM` | **205.7 秒** | 正常（9 批并发 4） |
| 19 对别名的 `verifyAliasPairs` | **23.1 秒** | 正常 |
| 20 条 embedding（本地 Ollama bge-m3） | **391 ms** | 正常 |
| 别名候选对数量 | 19 对 | 极少 |

服务都正常。执行顺序是：

```
verifyCombinedCharacters   ← 3.4 分钟（263 已加超时）
    ↓
vectorEnhancer             ← 175 次 embedding，**无超时**
    ↓
enhanceWithLLMIfNeeded     ← ENHANCE_TIMEOUT_MS
```

向量增强正好夹在两个有超时的环节之间，自己没有任何保护。

修复：`Promise.race` + 5 分钟超时，超时降级为统计结果。

### 31.6 新增判据（并入 §5）

107. **「加超时」要按执行顺序逐个环节检查，不能只加"看起来最慢"的那个。**
     263 加完超时后就以为解决了，实际下一环（向量增强）同样没有保护。
     排查方式是列出完整的调用链，逐段核对谁有超时。
108. **先实测再断言。** 「175 个名字校验」看起来最可能慢，实测 205 秒能完成；
     「本地 embedding」看起来稳定，实际要 175 次串行。
     不实测就会在错误的地方加超时，或者漏掉真正的地方。

---

## 32. 保活掩盖死锁（缺陷 265）

### 32.1 现象：卡 18.5 分钟，watchdog 毫无反应

真实观测（2026-12-14）：

| 时间 | 进度 | verifyCache |
|---|---|---|
| 9.3 min | 95% | 0 |
| 13 min | 95% | 0 |
| 18.5 min | 95% | 0 |

`STALL_TIMEOUT = 900000`（15 分钟）本该在 15 分钟时判定死锁并终止，
但它从未触发。

### 32.2 根因：两处保活的语义冲突

代码里有两个保活，目的不同但共用一个 `lastProgressAt`：

| 保活 | 刷新 lastSeenAlive | 刷新 lastProgressAt | 用途 |
|---|---|---|---|
| 维度级 `startKeepAlive` | ✅ | ❌（有意） | 分块统计期间 |
| 任务级 `startTaskKeepAlive` | ✅ | **✅ 无条件** | 收尾阶段防误杀 |

缺陷 159 的注释明确写了「维度级保活不能刷 lastProgressAt——那正是区分
真死锁的关键」。但缺陷 161 为了救「收尾阶段被误杀」的问题，
在任务级保活里加了**无条件**刷新，把这条保护彻底破坏：

```ts
this.lastSeenAlive.set(taskId, now);
this.lastProgressAt.set(taskId, now);   // ← 只要保活在跑就一直在刷
```

于是 `Date.now() - lastProgressAt > STALL_TIMEOUT` 永远为假。

### 32.3 修复：区分「收尾前」与「收尾中」

新增 `finishingTasks: Set<string>` 与 `markFinishing(taskId)`：

```ts
// 保活里
if (this.finishingTasks.has(taskId)) {
    this.lastProgressAt.set(taskId, now);   // 收尾阶段才刷
}
```

`markFinishing` 在 `runWithConcurrencyLimit`（所有维度处理完毕）之后调用：

```ts
await this.runWithConcurrencyLimit(task.dimensions, dimConcurrency, processDimension);
// ... aborted 检查
this.markFinishing(taskId);   // ← 收尾开始
```

效果：
- 收尾之前：只有真实 progress 事件推进进度戳 → 死锁能被发现
- 收尾之后：保活刷进度戳 → 不被误杀（保留缺陷 161 的修复）

### 32.4 新增判据（并入 §5）

109. **同一个指标被两个机制共用时，要检查两者的语义是否冲突。**
     `lastProgressAt` 同时被「死锁检测」和「防误杀保活」使用，
     后者的无条件刷新直接废掉了前者。这类冲突不会报错，只会让保护静默失效。
110. **「防误杀」的修复不能靠牺牲「能发现真问题」。**
     正确做法是细分状态（收尾前/收尾中），不是取消判据。
111. **长任务要有「阶段 + 时间 + 内部计数器」三元组可观测。**
     这次能定位，靠的是 `verifyCache.size` 这个内部计数器——
     单看进度百分比和任务状态完全看不出是在跑还是死了。

---

## 33. 我的修复制造了更多孤儿边（缺陷 266–268）

### 33.1 现象：修复 261 后指标全面恶化

| 指标 | 修复 261 前 | 修复 261 后 |
|---|---|---|
| 角色数 | 175 | **499** |
| 关系数 | 1162 | **2296** |
| 孤儿边 | 258 | **1035** |

「关键枢纽」仍写「余薇、孔至尊、白衣纪宁」——孔至尊不在角色表。
关系表渲染成 `| 金剑 | - | 互动 | 100% |`。

### 33.2 缺陷 266：原地改 id 破坏跨轮次一致性（我引入的）

`combineCharacterResults` 被 `addSegmentResult` **反复调用**（每加一段重算一次）。
261 的初版修复写了：

```ts
characters[i].id = `char_${i}`;   // ← 原地修改了 merged 里的对象
```

于是下一轮 combine 时，那些对象的 id 已变成全局序号，
而新一段的 `segIdToName` 记的是段内局部 id —— 两边对不上，
**所有关系都成孤儿**。

修法：输出时复制对象再赋新 id，`merged` 保持原样：

```ts
const sortedEntries = Array.from(merged.entries())
    .sort(([, a], [, b]) => (b.appearanceCount ?? 0) - (a.appearanceCount ?? 0));
const characters = sortedEntries.map(([, c], i) => ({ ...c, id: `char_${i}` }));
const keyToNewChar = new Map();
sortedEntries.forEach(([key], i) => keyToNewChar.set(key, characters[i]));
```

**一次排序同时驱动 characters 与 key 映射**，避免两次排序错位。

### 33.3 缺陷 267：渲染层不过滤孤儿边

```ts
lines.push(`| ${fromChar?.name || '-'} | ${toChar?.name || '-'} | ...`);
```

孤儿边直接渲染成 `-` 摆给用户。修复：渲染前 `charById` 过滤。

### 33.4 缺陷 268：度统计给不存在的 id 建条目

```ts
degreeMap.set(rel.fromId, (degreeMap.get(rel.fromId) || 0) + 1);
```

无条件写入 → `sortedByDegree` 能捞出已删除角色 → `hubCharacters` 输出「孔至尊」。

修复：两端都必须存在于 `degreeMap`；密度改用有效边数 `edgeCount`。

### 33.5 新增判据（并入 §5）

112. **修复本身也会引入缺陷——修完必须重跑原指标。**
     261 修完孤儿边从 258 涨到 1035，如果我只看「代码改了」就交付，
     会把一个更严重的问题发出去。
113. **被反复调用的函数里不要原地修改共享状态。**
     `combineCharacterResults` 每加一段就跑一次，`merged` 是跨调用的累积容器；
     原地改它的对象等于污染后续全部轮次的基准。
114. **数据层修完后，展示层仍要自己做兜底。**
     孤儿边的成因在聚合层，但报告渲染不该假设「数据一定干净」——
     两套数据（characters / relations）随时可能不同步。

---

## 34. 校验预算与在途取消（缺陷 269–270）

### 34.1 现象：孤儿边清零了，但角色数还是 499

266–268 修复后重跑：

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 关系行 | 2296 | **1261** |
| 孤儿边 | 1035 | **0** ✅ |
| 渲染成 `-` | 1035 | **0** ✅ |
| 角色数 | 499 | **499** ❌ |

关系网彻底干净了，但 499 个「角色」一个没少——LLM 校验完全没生效。

### 34.2 实测吞吐量（sensenova-6.8-flash-lite）

| 候选数 | 批数 | 实测耗时 | 每批 |
|---|---|---|---|
| 10 | 1 | **36.5 秒** | 36.5s |
| 40 | 2 | **68.5 秒** | 34.3s |
| 499 | 25 | 理论 **~856 秒** | — |

校验本身完全正常：40 个候选里正确剔除了 26 个碎片。

### 34.3 缺陷 270：预算上限 600 秒在慢模型下不够

```ts
const verifyBudgetMs = Math.min(600_000, Math.max(180_000, batches.length * 60_000));
```

25 批 → `25 × 60_000 = 1_500_000`，被 `min(600_000, ...)` 截到 **600 秒**。
而实际需要 ~856 秒 → **总超时** → `return candidates` → 499 个全部保留。

修复：按**并发轮次**而非批数计算：

```ts
const rounds = Math.max(1, Math.ceil(batches.length / VERIFY_CONCURRENCY));
const verifyBudgetMs = Math.min(1_800_000, Math.max(180_000, rounds * 90_000));
```

25 批 / 并发 4 = 7 轮 × 90s = 630s；上限提到 30 分钟留足余量。

### 34.4 缺陷 269：超时后没取消在途请求

`Promise.race` 超时只让**调用方**提前返回，`worker()` 里那些仍在跑的
`callAI` 继续占用 `AIApiClient` 的并发槽位（最多 4 个僵尸请求）。
它们要到自己的 per-request 超时才释放，期间新请求只能排队。

修复：内部 `AbortController` 与调用方 signal 组合，超时即 abort：

```ts
const internalAbort = new AbortController();
const combinedCallOptions = { ...(this.options.callOptions ?? {}), signal: internalAbort.signal };
// ...
} catch (e) {
    internalAbort.abort();   // 取消所有在途请求
    throw e;
}
```

### 34.5 新增判据（并入 §5）

115. **超时预算要按「实测吞吐量 × 并发轮次」算，不能按批数直接乘。**
     按批数乘会把并发算成串行，再被一个拍脑袋的上限截断——
     两头都不对：预算可能过大（掩盖真卡死）或过小（正常慢请求被误杀）。
116. **超时只是让调用方返回，不会停止在途工作。**
     凡是有 `Promise.race` 的地方，都要问「输的那一方还在跑吗、它占着什么资源」。
117. **「修完指标没变」要先确认修复路径真的执行了。**
     孤儿边从 1035 降到 0 说明 266–268 生效；角色数没变说明 270 的问题还在——
     两个指标一个变一个不变，恰好定位到「校验环节」而不是「聚合环节」。

---

## 35. 两条路径策略不一致导致卡死（缺陷 271–272）

### 35.1 现象：任务 95% 卡 23 分钟后以 aborted 失败

上一轮（269–270）修复后重跑：任务 12:23 启动，12:46 记录 `拆解失败 / 错误: aborted`，
报告完全没更新。耗时 23 分钟，正好是 263/264/270 三个超时预算之和量级
（540 + 300 + 300 ≈ 19 分钟 + 收尾）。

### 35.2 缺陷 271：单块路径有上限，分块路径没有

| 路径 | 送审上限 | 可疑度加权 | 未送审长尾 |
|---|---|---|---|
| 单块 `analyze()` | **MAX_LLM_VERIFY = 120** | ✅ 缺陷 246 | 保留 |
| 分块 `verifyCombinedCharacters` | **无上限** | ❌ | — |

大书（517 万字）必然走分块 → 499 个候选全量送审 → 25 批 →
实测 ~856 秒 → 撑爆预算 → 要么总超时（全部未校验），要么卡到 watchdog 杀任务。

修复：分块路径引入与单块一致的 Top-N + 可疑度加权；
**未送审的长尾保留**（只剔除「已送审且被判掉」的），与单块语义对齐。

### 35.3 缺陷 272：限流退避把并发锁死

```ts
AIApiClient.rateLimitHits++;                                    // 命中 +1
const backoff = Math.min(2_000 * Math.pow(2, hits), 60_000);    // 指数，封顶 60s
// 成功时
hits = Math.max(0, hits - 0.5);                                 // 只 -0.5
```

实测：2 批请求（并发 4 应为 ~35 秒）跑了 **68.5 秒**——说明并发已被降到 1。
`rateLimitBackoffUntil` 从不清零，命中数只减 0.5，恢复极慢。

修复：
- 指数用 `hits - 1`（首次 2s），上限降到 30 秒
- 成功时按 1 衰减，归零时同时清空 `rateLimitBackoffUntil`

### 35.4 新增判据（并入 §5）

118. **同类逻辑有多条实现路径时，必须逐条对齐策略。**
     单块路径的 120 上限是缺陷 229 引入的；分块路径是后来加的，
     没人回头给它补同样的限制。**新路径要显式继承旧路径的所有保护。**
119. **限流退避必须「上限合理 + 可快速恢复」。**
     指数封顶 60 秒 + 每次成功只减 0.5，等于一次抖动就把并发锁死一分钟，
     且长期恢复不了。退避是临时措施，不是常驻状态。
120. **「任务失败但报告没更新」要优先看耗时分布。**
     23 分钟 ≈ 三个超时预算之和，说明不是某一个环节挂了，
     而是每个环节都在超时边缘 —— 这种形态指向「送审量过大」而非「某个请求挂住」。

---

## 36. 可观测性：缓存 size 不是进度证据（缺陷 273）

### 36.1 现象：无法区分「在跑」与「卡住」

补完 271–272 后重跑，任务卡 95% 达 **13 分钟**。期间我反复查
`verifyCache.size`，始终为 0，于是反复判断「校验没开始」。

但 `verifyCache` 只在**全部批次成功后**才写入
（`if (allResults.length === 0) return candidates;` 之后才 `setInCache`）。
所以 `size === 0` 有两种完全不同的含义：

- 校验正在跑（还没跑完）
- 校验根本没被调用

### 36.2 决定性实验：并发中插一个小请求

```js
caller.callAI("只输出 OK", "测试", "sensenova-6.8-flash-lite", 0.1, 16, {...})
// → 2 秒返回，无排队
```

这排除了「并发槽位被僵尸请求占满」和「LLM 服务不可用」两种可能。

### 36.3 已排除的其他假设（全部实测）

| 假设 | 实测 | 结论 |
|---|---|---|
| `mergeCharacterFragmentsInListStatic` 太慢 | 499 名字 513ms | 排除 |
| 单名字全文扫描慢 | 每名字 1–4ms | 排除 |
| 请求排队 | 小请求 2 秒返回 | 排除 |
| 校验耗时超预算 | 120 候选 6 批 ≈ 200s 理论 | 不应到 13 分钟 |

### 36.4 修复：加分段打点

在 `verifyCombinedCharacters` 的四个关键位置加日志（带累计耗时）：

```
角色校验开始：候选 N 个（全文 M 字）
送审 N 个（准备耗时 Xms）
角色校验返回：N 个结果（累计 Xms）
别名对判定开始 / 返回（累计 Xms）
```

下次卡住时，直接看最后一条日志就知道停在哪一步。

### 36.5 新增判据（并入 §5）

121. **缓存 size 不是进度证据。** 只在成功路径写入的缓存，
     `size === 0` 无法区分「没跑」与「正在跑」。
     要观测进度，必须用「进入/返回」两端都打点的计数器。
122. **排除假设要用能证伪的实验，不是再读一遍代码。**
     「并发中插一个小请求」2 秒返回，一次性排除了三个假设
     （槽位占满 / 服务不可用 / 排队），比继续推演代码有效得多。
123. **长任务的每个阶段都要有「开始」日志。**
     只有「完成」日志时，卡住就等于静默 —— 最后一条日志永远停在上一阶段。

---

## 37. 加了日志却一条都看不到（缺陷 274）

### 37.1 现象

缺陷 273 加了四段打点（`log.info`），然后重跑并挂了 `console.log` hook，
结果 `window.__cap` 长度始终为 **0**。

第一反应是「hook 没装上」或「日志走了别的通道」。实际检查：

```js
window.__cap  // hasCap: true, capLen: 0
```

hook 活着，只是**从来没有日志产生**。

### 37.2 根因：logger 默认级别是 warn

`shared/logger.ts`：

```ts
let globalLogLevel: LogLevel = 'warn';   // ← 默认值

const shouldLog = (msgLevel) => LOG_LEVEL_PRIORITY[msgLevel] >= LOG_LEVEL_PRIORITY[effectiveLevel];
info(...)  { if (shouldLog('info'))  console.log(...) }   // warn > info → 被过滤
```

`info` 优先级低于 `warn`，所以 `log.info(...)` 一行都不会执行。
**我加的四段打点全部是 `log.info`** —— 等于没加。

### 37.3 修复

阶段打点改用 `log.warn`。理由不只是「可见」：

- 这些是**长任务的关键阶段进度**，用户等 10+ 分钟时应该能看到在做什么
- 不是调试噪音，不需要用户主动开 debug

同时把「为什么用 warn」写进代码注释，避免以后有人"顺手"改回 info。

### 37.4 新增判据（并入 §5）

124. **加日志前先确认该级别的日志真的会输出。**
     默认级别是 `warn` 时，所有 `log.info` 都是死代码 —— 不报错、不警告、
     一条都不打印。诊断日志写了却看不到，排查方向会被彻底带偏。
125. **长任务的阶段进度属于用户可见信息，不是调试信息。**
     用 `warn` 级别不是为了"显眼"，是因为它本来就该被看到；
     `debug`/`info` 留给开发者内部状态。

---

## 38. 送审上限方向错误 + 一个被实测否掉的判据（缺陷 277–278）

### 38.1 271 的 Top-120 上限让指标更差

271 给分块路径补了 Top-120 上限（与单块对齐）。实测结果：

| 指标 | 无上限 | Top-120 |
|---|---|---|
| charactersCount | 499 | **1159** |

原因：1159 个候选里 **754 个出场 < 10 次**，正是碎片最密集的区段。
Top-120 只覆盖高频段，低频碎片全部漏网。

### 38.2 试错：上下文多样性不可用（缺陷 277，已撤回）

假设「碎片的前后接字符种类少」，实测**完全重叠**：

| 类型 | 名字 | 次数 | 多样性 | 比值 |
|---|---|---|---|---|
| 碎片 | 嘀咕 | 193 | 57 | 0.30 |
| 碎片 | 白勺 | 27 | 25 | **0.93** |
| 真名 | 崔府君 | 97 | 44 | 0.45 |
| 真名 | 冬峮真仙 | 27 | 23 | **0.85** |
| 真名 | 金枪天神 | 9 | 8 | 0.89 |

`嘀咕`（碎片）的多样性 57 比 `崔府君`（真名）的 44 还高。
低次数名字的多样性上限就是出现次数，单字/双字碎片也能出现在各种搭配里。
**绝对值、比值都不可用**——判据撤回，代码与测试一并删除。

这与用户规矩一致：不用名单、不靠统计拍板，判定交给 LLM。

### 38.3 实测吞吐量决定正确方案

| 批次大小 | 实测 | 结论 |
|---|---|---|
| 20 / 批 | 36.5 秒，正常 | **有依据，不能改** |
| 50 / 批 | **180 秒，全部返回 0.5** | 批太长，模型输出被截断 |
| 8 并发 | 15.4 秒全成功 | 服务端可承受 |

1159 个 = 58 批：
- 并发 4 → 15 轮 × 36s ≈ 9 分钟（撞 15 分钟 watchdog）
- **并发 8 → 8 轮 × 36s ≈ 5 分钟**（留足余量）

### 38.4 修复（278）

1. 移除 `MAX_LLM_VERIFY` 硬上限（改为 `Number.POSITIVE_INFINITY`）
2. `VERIFY_CONCURRENCY` 4 → 8（实测 8 并发全成功）
3. 保持 `VERIFY_BATCH_SIZE = 20`（实测 50 会失败）
4. 时间由 270 的「按并发轮次算预算」兜住

### 38.5 新增判据（并入 §5）

126. **「与另一条路径对齐」不等于「正确」。**
     271 的理由是"单块有 120 上限，分块也该有"。但单块的 120 本身
     是针对单段小候选池的；分块的候选池大一个数量级，对齐反而放大问题。
     对齐前要先问「对方的参数是为多大的输入设计的」。
127. **限制送审量是治标，扩大吞吐量才是治本。**
     用户要求「全部交给 LLM 判」，那就不该靠减少送审来省时间，
     而要测清服务端能吃多少并发、单批多大、预算该多长。
128. **统计判据要拿真实标签验一遍再上。**
     「上下文多样性」看起来很有道理，实测碎片 0.93 / 真名 0.85 完全重叠。
     没有标注数据就上判据，等于用直觉替代证据。

---

## 39. 两层并发限制不一致（缺陷 279）

### 39.1 现象：提高上层并发完全无效

把 `VERIFY_CONCURRENCY` 从 4 提到 8 后重跑，全量 1159 个候选仍花 **18 分钟**
（预算 12 分钟），`verifyCache` 始终为 0。

### 39.2 根因：两个常量管同一件事

| 层 | 常量 | 值 |
|---|---|---|
| 上层（worker 数） | `LLMEnhancer.VERIFY_CONCURRENCY` | 8 |
| 底层（请求配额） | `AIApiClient.MAX_CONCURRENT_LIGHT` | **4** |

`sensenova-6.8-flash-lite` 含 `flash` → 命中 LIGHT 档 → 底层只放 4 个。

上层 8 个 worker 中，后 4 个全卡在 `acquireCallSlot` 排队，
**实际并发仍是 4** —— 提高 `VERIFY_CONCURRENCY` 等于白设。

### 39.3 修复

`MAX_CONCURRENT_LIGHT` 4 → 8。依据是实测：8 个并发请求全部成功、
总耗时 15.4 秒（串行应约 16 秒），服务端不拒绝。

同时更新 `ai-engine.test.ts` 里 6 处把「轻量档 = 4」写死的断言。

### 39.4 新增判据（并入 §5）

129. **同一个资源被两层配额管理时，实际生效的是较小值。**
     提高上层配额不会改变吞吐量，只会让多余的工作线程堆在底层排队。
     调参前必须先确认「这个参数是不是最终生效的那个」。
130. **测试里的具体数值断言要标注它依赖的常量。**
     `expect(getMaxConcurrent('gpt-4o-mini')).toBe(4)` 把常量值硬编码进测试，
     常量一改就要逐个找。更好的写法是引用常量本身，或在注释里写明依据。

---

## 40. 提高并发反而更慢（缺陷 280）

### 40.1 279 的判断被实测推翻

279 把 `MAX_CONCURRENT_LIGHT` 提到 8，理由是「8 个并发请求全部成功、
总耗时 15.4 秒」。但那次测的是**总耗时**，没看**逐请求延迟**。

补测逐请求延迟（8 并发，同一小 prompt）：

| 请求 | 耗时 |
|---|---|
| 1, 3, 4, 5 | 2.5–2.7 秒 |
| 6, 7 | 5.6–5.9 秒 |
| 2 | **64.6 秒** |
| 8 | 9.9 秒后**失败**（所有模型均不可用） |

服务端在 8 并发时严重排队：单请求延迟从 2.5 秒恶化到 **64.6 秒（25 倍）**，
且出现失败。

**总耗时看起来没变，是因为批数减少抵消了单批变慢** —— 但延迟全部堆到了
个别请求上，触发超时与失败。

### 40.2 结论：4 是实测稳定上限

两层都回到 4。要减少总耗时只有两条路：

1. 减少候选数量（但统计判据已被 277 否掉，且用户要求全量交 LLM）
2. 提高单批容量（但 50/批实测 180 秒且全部返回 0.5，模型输出被截断）

两条路都堵死 → **全量校验 1159 个候选必然需要约 20 分钟**，
而任务 watchdog 是 15 分钟。

### 40.3 新增判据（并入 §5）

131. **评估并发要看逐请求延迟，不能只看总耗时。**
     总耗时不变可能意味着「批数变少 + 单批变慢」正好抵消，
     但单请求延迟恶化会触发各自的超时与失败。
132. **并发数不是「越高越快」的旋钮，是服务端承受能力的探测值。**
     超过稳定上限后，延迟超线性增长且失败率上升，净效果为负。
133. **当「减少输入」与「提高吞吐」都被堵死时，要重新审视约束本身。**
     这里两条路都实测不可行，说明「15 分钟 watchdog」与「全量 1159 候选」
     本身就矛盾——真正该改的是分块阶段的候选生成逻辑（为什么会产生 1159 个），
     而不是继续在校验环节找空间。

---

## 41. 四推荐落实：批级观测、频次重校、紧凑格式实测、进度戳修正（缺陷 281–284）

### 41.1 缺陷 281：角色校验没有批级观测（建议 1）

96% 阶段（校验）持续 14 分钟，期间界面完全静止、`verifyCache` 为 0
（只在全部成功后写入，0 的含义是二义的）。

修复：
- `LLMEnhancerOptions.onVerifyProgress(done, total, failed, elapsedMs)` 每批回调
- 每批结束 `log.warn`（logger 默认级别是 warn，`info` 会被静默过滤——缺陷 274）
- 调度器把批级进度映射到 96→98，经 onProgress → emitProgress 推送

### 41.2 缺陷 282：`emitProgress` 无条件刷新进度戳（建议 5）

缺陷 265 修了「保活无条件刷 lastProgressAt」，但 `emitProgress` 自己仍无条件刷新：

```ts
this.lastSeenAlive.set(task.id, Date.now());
this.lastProgressAt.set(task.id, Date.now());   // 任何 emitProgress 都刷
```

而 emitProgress 也被「排队中 / 已暂停 / 已取消 / 降级提示」等**非进度事件**调用。
修复：用 `lastEmittedProgress` 比较 totalProgress 是否真的变化；
批级进度回调里显式 `lastProgressAt.set(...)`（每完成一批 = 真实推进）。

### 41.3 缺陷 283：紧凑输出格式实测不可用（建议 3）

| 格式 | 批大小 | 耗时 | 条数 | 准确率 |
|---|---|---|---|---|
| 原格式（含 reason） | 20 | 36.5s | 20/20 | 碎片全 0.05 |
| 紧凑格式 `{name,isCharacter}` | 50 | 72.6s | 50/50 | **夏皇（1116 次）被误判 false** |

省 token 换来的是准确率下降（高频真名被误判）。**结论：维持 20/批 + 完整字段**。
已写入代码注释，避免以后有人再试。

### 41.4 缺陷 284：全文频次重校候选池（建议 2）

分段路径 combine 后 1159 个候选，754 个全文出现 < 10 次。
根因：每段（5 万字）跑 `extractNameCandidates`，门槛 `weight >= 5`
（姓氏正则每命中 +2，命中 3 次就进候选）。74 段并集 → 虚高。

修复：合并后用 `appearanceCount`（各段求和 ≈ 全文出现次数）重校 ≥ 5：
- 1159 → ~500（实测 499 个里最低 appearanceCount = 8）
- 25 批 / 并发 4 ≈ 4-5 分钟，在 watchdog 15 分钟内
- 过滤后为空回退原集合（不能因阈值清空名单）

### 41.5 建议 4 的结论：批级进度后 watchdog 约束自然缓解

批级进度每完成一批推一次 96→98 并刷新 `lastProgressAt`，
15 分钟 STALL_TIMEOUT 不再会被长校验误触发——无需单独调阈值。

### 41.6 新增判据（并入 §5）

134. **长阶段的观测点要落在阶段内部，不能只有进入/退出两端。**
     「开始」+「返回」之间 14 分钟完全不可见，是这次所有排查困难的根源。
135. **状态广播不等于进度推进。** `emitProgress` 同时承担「状态通知」与
     「进度心跳」两种职责时，STALL 检测会被广播绕开。必须按 totalProgress 是否变化区分。
136. **省 token 的优化要验准确率。** 紧凑输出让 50/批可行，但把「夏皇」判错了——
     吞吐优化的收益必须扣掉准确率损失后再算。

---

## 42. 「名单是新的，派生字段全是旧的」（缺陷 285）

### 42.1 用户提问：「是否使用了旧数据进行判断」

检查缓存中的最终 164 角色结果，确认**名单是新数据，派生字段全是旧数据**：

| 字段 | 缓存中的值 | 应为 |
|---|---|---|
| `characters` | 164 | ✅ 新名单 |
| `relations` | 2296（**2143 条**两端已不在名单） | 仅存活边 153 |
| `character.relationships` | **2712 个**指向已删角色 | 过滤后重建 |
| `relationDetails` | 30 条（**25 条孤儿**，`char_12 ↔ char_17` 局部 id） | 按新名单重建 |
| `networkCentrality` | **26 个角色**（最后一个分块） | 164 个角色 |
| `hubCharacters` | 余薇、**孔至尊**、**白衣纪宁** | 仅现存角色 |
| `stats.avgAppearancePerCharacter` | **34.94** | 258.96（42470/164） |

### 42.2 根因

两层：

1. `combineCharacterResults` 用 `...results[results.length - 1]` 直接继承
   **最后一个分块**的 `networkStats` / `networkCentrality` / `relationDetails` /
   `voiceFingerprint` —— 这些字段从未被聚合过。
2. `verifyCombinedCharacters` 过滤角色（1159 → 164）后**没有重算任何派生字段**。

### 42.3 修复

新增 `CharacterDeconstructor.reconcileDerivedFields(text, result)`，重算全部派生字段：

1. `relations`：只保留两端存活、去自环、去重
2. `character.relationships`：从存活 relations 重建（双向）
3. `relationDetails`：按 weight 取前 30 条重新抽取（history / keyEvents）
4. `networkStats`：hub / density / degree
5. `networkCentrality`：全量重算
6. `voiceFingerprint`：全量重算
7. `importance`：按新 relationships 重算 relationshipCentrality / totalScore / tier
8. `stats`：totalCharacters / mainCharacterCount / avgAppearancePerCharacter

`verifyCombinedCharacters` 在角色名单变化后调用它（实测重算耗时：中心性 7.4s +
指纹 3.3s + 关系明细 <1s）。`DeconstructionWorkerManager` 新增
`getCharacterDeconstructor()` 供分段层取主线程拆解器。

### 42.4 新增判据（并入 §5）

137. **「过滤主表」必须连带重算/过滤所有派生表。**
     `relations`、`relationships`、`relationDetails`、`networkCentrality`、
     `networkStats`、`voiceFingerprint`、`stats`、`importance` 都是（部分）从
     characters 派生的；只过滤 `characters` 会让报告自相矛盾。
138. **`...lastSegment` 继承的字段必须逐个核对来源。** 分段聚合只覆盖了
     `characters` / `relations` / `voiceFingerprint`，其余字段（networkStats /
     networkCentrality / relationDetails）原封不动继承最后一个分块。
     上一轮「孤儿边 0」只是因为渲染层过滤了（缺陷 267），底层数据仍是脏的。
139. **可观测性数据本身也可能过期。** 这次能发现「旧数据混用」，靠的是直接
     读 `dimensionCache` 里的 result 对象对照报告正文；只看渲染后的报告会漏掉
     底层脏数据。

---

## 5. 二次清查要点（本轮确立的判据，供后续复用）

1. **「名单命中即结论」是唯一该改造的形态。** 先问「命中之后还有谁在判断」，
   有复核就是召回用，没有就是判断用。
2. **死代码不要补 LLM。** `semantic-analyzer` 1,081 条是反例：加 LLM 只会让死路径更贵。
   先确认调用方，再决定改不改。
3. **中文代词/词边界不能用 `\b`。** JS `\b` 基于 `[A-Za-z0-9_]`，汉字不在其中。
4. **否定必须先于肯定判断。** 且不能靠词表（「不确认」不在任何否定表里），
   要用「否定语素 + 修饰对象」的结构判据。
5. **标点/虚词不能充当语义证据。** `……` 不是伏笔，「在」不是地点，「的」不是描写。
6. **比例类指标要检查分子分母是否同一集合。** 情绪强度分布 220% 就是分子含 11 个
   分母不含的词。
7. **「后缀 + 单字」无法定义专名。** 宁可降级为参考数值，也不要给假断言。
8. **随机数不能出现在结论路径上。** `Math.random()` 决定主线/支线是确定性错误。
9. **LLM 输出必须有消费方（R-T8）。** `rhythm` 的 `events`/`pacing` 是活教材。
10. **agent 报告要复核再采信。** R1 称「正负情绪表重叠」，实测正∩负 = 0，该条不成立。

---

## 43. 核验逻辑与顺序中的旧数据通道（缺陷 286–289）

### 43.0 用户提问

> 思考当前核验逻辑与顺序是否存在不合理情况，导致使用旧程序产生数据进行新程序结果核验，导致判断出错。

逐条核查「核验链路用到的数据从哪来、是谁写的」，确认四个真问题：

### 43.1 缺陷 286：维度缓存不认代码/模型，且只哈希前 10 万字

- `dimensionCache` 命中只有 `cached.hash === contentHash`；`computeContentHash` 只对
  `text.slice(0, 100000)` 做 SHA-256 —— 494 万字的《莽荒纪》后 480 万字怎么改哈希都不变。
- 缓存条目不记版本/模型/档位/采样/分段配置；`addTask`（开始拆解、重试、补全、批量导入）
  **完全不清理缓存**，只有 `rerunBook` 清 → 上一轮旧结果会被 `saveDimensionResult` 原样再写盘。
- 缓存命中分支把 `{ usedVector, result }` 写进 `dimensionResults`，正常路径写裸结果 →
  `crossValidate` 按字段路径取值全部落空，交叉验证被静默跳过。
- 现场探针：`dimensionCache` 里存着上一轮 139 角色结果（`kb_...:character`），点「开始拆解」
  会原样再落盘。

修复：缓存条目加 `signature`（插件版本 + llmEnabled/model/providerId + 档位 + 向量 + 采样 + 分段）；
`computeContentHash` 与 `simpleHash` 改哈希全文；`addTask` 清本书缓存；命中时写裸结果进 `dimensionResults`。

### 43.2 缺陷 287：LLM 判定缓存键不含模型/文本，清缓存漏项，换模型不重建

- `verifyCache` 键 = 候选名 + `textSample.slice(0,400)`（不含模型/全文/提示词版本）；
- `aliasPairCache` 键 = 仅 `短名|长名`（连文本都不含，跨书复用）；现场挂着上一轮三对判定；
- `clearLLMCache()` 只清 `verifyCache`/`titleCache`，漏 `aliasPairCache` 等 13 个缓存，且全仓无生产调用方；
- `ensureLlmEnhancer()` 已有实例直接 return，改模型/供应商后继续用旧实例。

修复：全部 14 个缓存键经 `scopedCacheKey`（模型|温度|maxTokens 作用域）；别名对键加文本；
`clearLLMCache` 清全部 14 个 Map；`ensureLlmEnhancer` 比较 `llmEnhancerKey`（模型|端点|key|disableFallback）
变化即清缓存并重建；`rerunBook` 清 LLM 判定缓存。

### 43.3 缺陷 288：语料提取仍吃被废弃的旧报告格式

- 缺陷 237 把报告 frontmatter 标量化后，`人设提取.md` 里已无 `{ characters: [...] }` JSON，
  实测 `parseCharacterEntries` 返回 **0 条** → `extractCorpusUnits` 静默 `return 0` →
  `data/corpus-units.json` 里 2026-12-12 的 86 条旧语料（51 条「主角」、触发器含「余薇师/纪宁连/余薇魂」）
  永远不更新，继续被写作提示词消费；
- 语料复核仍走旧 `buildCharacterVerifyPrompt`（只看前 12,000 字）且截断 Top-120。

修复：`extractCorpusUnits(task, characterResult?)` 优先用本轮拆解内存里的角色结果；去掉 Top-120 截断；
语料复核改证据式 `buildCharacterVerifyPromptWithEvidence` + `extractCandidateEvidence(全文)`；
同书旧语料仍整体替换。

### 43.4 缺陷 289：核验顺序（role 不重算 / 纯统计收口被 LLM 门住 / 别名归并断关系 / keep=0 早退）

- `reconcileDerivedFields` 重算 importance/relations/network 等，但没重算 `role`（过滤后 139 份报告 138 个 minor）；
- 分段路径 `verifyCombinedCharacters` 整体被 `options.llmEnabled && options.llmEnhancer` 门住：
  关闭 LLM 时 241 碎片归并、284 全文频次重校、285 派生重算全不执行；
- 别名归并只累加计数，**没把 relations 端点从 loser 改到 winner** → reconcile 把指向 loser 的边当孤儿全删；
- `keep.size === 0` 时 `return result` 丢掉 241/284/285 全部结果。

修复：`reconcileDerivedFields` 内调 `recomputeRolesForReconciledList`；两处 character 调用去掉 LLM 门控
（enhancer 变可选）；`keep.size === 0` / 名单清空时保留归并校准后的名单继续重算；
别名归并后重映射 relations 端点（自环丢弃、同 key 权重合并）并置 `relationsRemapped` 触发重算。

### 43.5 新增判据（并入 §5）

140. **「缓存命中」必须比内容 + 运行配置，不能只比内容哈希的前缀。**
     长书只哈希前 10 万字等于后半本没有哈希；缓存键必须带版本/模型/档位签名。
141. **LLM 判定缓存的键必须含模型作用域与文本。** 只存名字/短片段的键会跨模型、跨书复用旧判定。
142. **报告格式变更必须同步所有解析方。** 缺陷 237 标量化 frontmatter 后，`parseCharacterEntries`
     读新报告恒为 0 条，下游语料提取静默空转，旧语料长期滞留。
143. **纯统计收口（归并/校准/派生重算）不得被 LLM 开关门控。** 增强器只是可选步骤，
     关闭 LLM 时名单仍须归并、校准、重算派生字段。
144. **归并/删除主表时必须同步重映射引用它的边。** 别名归并只累加计数不改 relations 端点，
     下游孤儿边过滤会把整批关系删掉。

---

## 44. 重跑 146 角色报告暴露的 6 个新缺陷（缺陷 290–295）

### 44.0 来源

缺陷 286–289 修复后真实重跑《莽荒纪》人设（task_mxwffeno_yrd07zvf，146 角色，506s），
逐字段核对报告与 `dimensionCache` 结果对象，发现：

| # | 现场数据 | 根因 |
|---|---|---|
| 290 | 129 条关系里 **125 条「互动」**（96.9%） | 分块统计走 Worker（无 llmEnhancer），`analyzeRelations` 的 LLM 关系判定整段跳过；combine 后没补 |
| 291 | 关系强度 **600%**；同一对出现 A→B 与 B→A 两条；同对同时「师兄」+「互动」 | `mergeCharacterRelations` 按有向 `fromId->toId::type` 去重，权重跨段直接相加；reconcile 也只按有向去重 |
| 292 | 146 角色 = 1 主角 + **145「小角色」**；**143「路人角色」** | role/importance 用 `value / top` 线性归一化：主角 26160 vs 第二名 1258 → 除主角外得分全贴近 0 |
| 293 | 关系历史满屏「暧昧→情侣」（孟俊↔孟忻、纪宁↔余薇、夏皇↔吕洞宾…） | `extractRelationHistory` 取关键词 ±120 字窗口，窗口里同时有两名字就命中「喜欢/在一起」 |
| 294 | 纪宁别名数据层仍有「想走？/什么?/不对。/呼。」（渲染层已拦） | `findAliases` 的 `“[^”]+”.*?即NAME` 可跨句，还匹配「纪宁当即」里的「即」；且不过滤标点 |
| 295 | 语料 97 条里 **72 条**能力含「才能」（如此才能/才能真正/才能抵达/纪宁才能…） | generic 预设 `abilityKeywords` 含「能力/才能」元词；「XX才能」判据不区分名词与副词「才+能」 |

另发现：能力/关系类「泛称」（老祖/教主/白发老者/妖王）经 LLM 校验后仍被保留
（实测 confidence 0.68–0.74）——LLM 把它们判成「外号/称谓」，属 prompt 边界，
记入遗留、未在本轮改。

### 44.1 修复

- **290**：`CharacterDeconstructor.refineRelationTypesWithLLM(text, result, enhancer?)`——
  对权重最高 80 条「互动」边用**均匀采样**共现句（`collectPairContextsEvenly`，以出现
  较少的一方为锚点等距取 3 句）调用 `classifyRelationsWithLLM`，高于阈值且非「互动」
  写回 relations / character.relationships / relationDetails；
  `verifyCombinedCharacters` 在归并/重算后调用（有 enhancer 时）。
  实测均匀采样把 纪宁↔余薇 从「互动 0.3」判为「恋人 0.95」、纪宁↔尉迟雪「母亲 0.9」。
- **291**：聚合器 `mergeCharacterRelations` + reconcile + 别名重映射三处统一改**无向对**
  去重（`A|B` 排序 key）、类型优先具体关系（非「互动」），权重取各段最大值并**封顶 1**。
- **292**：新增 `shared/character-scoring.ts`（纯函数）：`logNormalize`（`log10(v+1)/log10(top+1)`）、
  `computeCharacterScoreTops` / `computeCharacterRoleScore` / `computeCharacterImportanceScores` /
  `roleFromScore`；聚合器与拆解器四处重算全部改用它。146 角色实测分布：
  role = 1 主角 / 7 主要配角 / 58 配角 / 80 小角色；tier = 1 / 10 / 59 / 65 / 11。
- **293**：`extractRelationHistory` 改「句子边界 + 关键词与两名字各自 ≤10 字且中间无句读」
  （与 `detectRelationType` 同一紧邻判据）。真邻句保留（纪宁↔余薇「结为道侣」），
  同场景无紧邻的配对不再产出「暧昧→情侣」。
- **294**：`findAliases` 四个正则全部限定同句（不跨 `。！？；\n`），「即」模式要求
  引号后紧跟「即/即是」；别名必须 2–6 个纯汉字（`isAliasName`）。
- **295**：generic 预设 `abilityKeywords` 去掉「能力/才能」（保留 擅长/精通/掌握）；
  `extractAbilityName` 的「XX才能」只在名词性用法（「才能」后接标点/空白/和与及等的）
  才提取，模式 4 不再用模式词（能力/才能/擅长/精通/掌握）拼「关键词+后续字」。

### 44.2 新增判据（并入 §5）

145. **两条代码路径的 LLM 环节必须对齐。** 单块 `analyzeRelations` 有 LLM 关系判定，
     分段走 Worker 没有且 combine 后没补 → 96.9% 关系退化成「互动」。
146. **权重语义要先定义再合并。** 「0–1 强度」跨段相加必然溢出（600%）；合并前先确定
     是取值、取最大还是求和。
147. **归一化分母要抗长尾。** `value/top` 在主角与配角差 20 倍时会把所有人压成同一档；
     对数刻度保留第一名=1 且中间梯队可分。
148. **语义判定不能用宽窗口共现。** ±120 字窗口内两个名字同时出现 ≠ 有关系；
     与关系类型判定一致，用句子边界 + 紧邻。
149. **正则的 `.*?` 没有句界。** `“[^”]+”.*?即NAME` 会跨句、跨引号、命中「当即」——
     必须限定同句 + 词界。
150. **元词不能进关键词表，也不能拼词。** 「能力/才能」是元词，进 abilityKeywords 或
     用于「关键词+后续字」会产出「如此才能」这类噪声；名词/副词用法要靠句法区分。

---

## 45. 重跑 139 角色报告暴露的 6 个新缺陷（缺陷 296–301）

### 45.0 来源

第 44 节修复后真实重跑《莽荒纪》人设（task_mxwjo34v_lkeaux10，139 角色），
逐字段核对报告与 `dimensionCache` 结果对象，发现：

| # | 现场数据 | 根因 |
|---|---|---|
| 296 | 余薇首次出场 **0.6%**（全文实际 13.0%）、菩提 0.4%（21.2%）、陆吾 24.7%（51.5%）、全员 lastAppearance≈100% | 分段聚合后 first/lastAppearance、growthStages、timeline、characterArc 全是**块内局部** 0–1 坐标 |
| 297 | 纪宁 **growthStages 464 条**、全量 1206 条（单段应 ≤10） | combine 直接拼接各段 growthStages，无去重无上限 |
| 298 | 105 条关系里 **95 条权重 100%**（封顶饱和） | 291 改为取各段 max + 封顶 1 后，各段 0.8+ 全部变成 1.0，强度信息丢失 |
| 299 | 139 角色 **0 个 antagonist** | combine 的全局重算把 antagonist 覆盖成 supporting/minor，reconcile 后从不再判 |
| 300 | 146 条 keyEvents 里仅 **20 条**同时含两名字；58 条以 `”` 残片开头 | extractKeyRelationEvents 取 nameA ±150 字窗口、不要求句子含 nameB；extractSentence 可从句中引号起头 |
| 301 | 187 条能力里 **32 条**碎片（一条道/的是什么/的感悟的/一条完整） | 模式 2 `(擅长\|精通\|掌握)(.{2,4})` 无边界，抓到「掌握一条道」→「一条道」 |

另发现（未在本轮修）：性别 116 male / 3 female / 20 unknown；性格标签仅 54/139 有、以「易怒/温和」为主（规则命中行为词）。

### 45.1 修复

- **296**：`reconcileDerivedFields` 开头用**全文** `indexOf/lastIndexOf`（含别名）重算每个角色的
  `firstAppearance`/`lastAppearance`；分段 `verifyCombinedCharacters` 的 reconcile 改为**无条件执行**
  （不再只在名单变化时跑）。
- **297**：`combineCharacterResults` 合并 `growthStages` 时 `dedupGrowthStages`（按 description 去重、
  按 position 排序、封顶 10 条）；reconcile 再用全文重算 `extractGrowthStages`。
- **298**：`reconcileDerivedFields` 对每条无向关系用全文 `calculateRelationStrength` 重算 weight
  （实测 106 对 0.6s，分布 0.009–0.811，不再饱和）。
- **299**：`hasNegativeRelationWithMain` 改**句子级**（同句同时含主角+角色名才算共现）、
  只认同句多字负面词、阈值 `>=2 且 ratio>0.2`；reconcile 里在 `recomputeRolesForReconciledList`
  之后用全文对非主角角色重判 antagonist。
- **300**：`extractKeyRelationEvents` 改句子级、要求 `sentence.includes(nameB)`、
  去掉开头引号/标点残片（`LEADING_JUNK`）。
- **301**：`extractAbilityName` 模式 2 改非贪婪 + 前瞻边界（`…(?=[，。！？；、\s的了着过者所]|$)`），
  新增 `isValidAbilityName`（2–6 汉字、不以虚词/数词/指示词开头、不含「的/了/是」），
  `extractAbilities` 所有返回值再过一遍校验。

### 45.2 新增判据（并入 §5）

151. **分段聚合的每个坐标字段都必须换算成全文坐标。** 只换 `qcchSegments`/`rhythmUnits`
     不够，角色 `first/lastAppearance`、`growthStages`、`timeline`、`characterArc` 同样是块内 0–1。
152. **跨段拼接的列表必须有去重与上限。** `growthStages` 直接展开累加让 139 个角色膨胀到 1206 条。
153. **「取 max + 封顶」会丢信息。** 关系权重各段都接近 1 时 max 后全变 1；应回到全文重算原始强度。
154. **全局重算不能覆盖语义字段。** `recomputeRolesFromGlobalStats` 把 antagonist 抹成 supporting；
     重算后必须恢复/重判语义角色。
155. **「句子」的抽取不能带引号残片。** 从引号中段起头的句子要以引号/句读为左边界裁掉。
156. **正则捕获片段必须做语法校验。** `(擅长|精通|掌握)(.{2,4})` 会把「掌握一条道」的宾语
     「一条道」当能力名；捕获后要过虚词/结构助词校验。

---

## 46. 「过程级」缺陷：分段统计链的计数/性别/遗漏/性格/包含污染（缺陷 302–306）

### 46.0 来源

第 45 节修复后真实重跑《莽荒纪》人设（task_mxwne735_h8xt9ey2，148 角色），
用全文逐项对照报告 / `dimensionCache` 结果对象，发现 5 个过程级缺陷：

| # | 现场数据 | 根因 |
|---|---|---|
| 302 | 纪宁报告 **26160** 次 vs 全文 **43929**；菩提 155 vs 1236；纪一川 120 vs 755；罗睺 42 vs 139；`dialogueCount`/`perspectiveCount`/`keyEventCount` 同样少计 | 每段独立 `extractNameCandidates` + `countCharacterMentions`：名字没进该段候选池则该段不计数；reconcile 只重算 first/lastAppearance |
| 303 | 性别 116 male / 3 female / 25 unknown：尉迟雪 male、苏尤姬/九莲 unknown、吕祖 female | `detectGender` 取 ±50 字窗口数「他/她/称谓」——窗口里的「他」常指别人 |
| 304 | 纪宁/九莲/菩提/少炎农等无姓氏字角色部分段不进候选池；女娲/九尘/三清/后羿/刑天/应龙 完全消失 | `SURNAMES` 116 个静态姓氏不含纪/九/菩/木/少/殿；Worker 无 LLM 时 `appendMinedNameCandidates` 直接 return |
| 305 | 148 角色只有 59 个有性格标签，且几乎全是「易怒/温和」 | 统计版只靠 5 条 `behaviorTraits` 单字命中（怒/微笑…），无 LLM 归纳 |
| 306 | `老祖` 与 `菩提` 各占一条；`老祖↔菩提` 关系历史出现「认识→师徒」「朋友→暧昧」 | 短名是长名子串时仍当独立角色；关系历史/keyEvents 的 `sentence.includes(name)` 把「菩提老祖」当成「老祖」的出现 |

### 46.1 修复

- **302**：新增 `CharacterDeconstructor.recountCharacterCountsFromFullText(text, characters)`：
  以「所有主名 + 别名」最长优先主正则单遍扫描全文，重算 `appearanceCount`/`mentionCount`/
  `firstAppearance`/`lastAppearance`、`dialogueCount`（名字后紧跟对话动词）、
  `perspectiveCount`（名字后紧跟视角提示词）、`keyEventCount`（剧情关键词 ±100 字窗口）；
  `verifyCombinedCharacters` 在**全文频次重校与 LLM 校验之前**先跑一遍（避免用旧口径计数
  决定谁被删 / LLM 置信度），`reconcileDerivedFields` 再兜底一遍。
- **303**：`detectGender` 改句子级：只统计含该角色的句子，排除 `他们/她们/其他/他日/其她` 等组合词；
  句子只提到该角色或该角色是句首主语时代词归他；叠加名字后称谓（姑娘/师姐/公子/老者）
  与名字本身性别词尾（女将/郡主/公子/老者）；证据不足判 unknown。
  新增 `recomputeGendersFromFullText` 按全角色表一次性重判；新增 `LLMEnhancer.verifyGendersWithLLM`
  + `buildGenderVerifyPrompt`，`CharacterDeconstructor.refineGendersWithLLM` 在收口阶段复核。
  （离线对照 32 个已知性别角色：32/32 正确，分布 male 95 / female 15 / unknown 38。）
- **304**：新增 `CharacterDeconstructor.discoverMissingCharactersFromFullText`：
  全文高频串（`mineFrequentStrings`）+ 言语/动作动词邻接 + 句首谓词边界打分，
  过滤已存在名字及子串/超串，产出候选角色；`verifyCombinedCharacters` 把发现结果送
  `verifyCharactersWithLLM`，只有置信度 ≥ `LLM_VERIFY_MIN_CONFIDENCE` 的才加入名单。
- **305**：新增 `buildCharacterPersonalityPrompt` + `LLMEnhancer.verifyPersonalityWithLLM`
  + `CharacterDeconstructor.refinePersonalitiesWithLLM`：按高频角色（Top 100）的证据句子
  让 LLM 归纳 2–4 个性格标签（置信度 ≥0.4 才合并），`verifyCombinedCharacters` 收口阶段调用。
- **306**：`dropSubstringDuplicateCharacters` 在 reconcile 里合并「短名出现 ≥80% 落在更长角色名
  区间内」的重复条目（别名并入、计数累加、返回 id 重映射，relations 端点同步改挂）；
  `containsNameOutsideOther` 在 `extractRelationHistory` / `extractKeyRelationEvents` 里
  先剥掉 `name+otherName` / `otherName+name` 复合称呼，避免「菩提老祖」被拆成「老祖」与「菩提」共现。
  另：人名校验 prompt 增补第 6/7 条边界——临时外貌描述（白发老者/白衣少年/青甲身影）
  与不带名字的泛称（老祖/教主/妖王/长老）不算可唯一指代的个人角色。

### 46.1b 真实重跑补漏（缺陷 307–309）

第一次重跑（task_mxwzza4e_3pbdzhf7，178 角色，全文计数已对齐：纪宁 43929/43929、
九莲 709/709、菩提 1236/1236）暴露 3 个新缺陷：

| # | 现场数据 | 根因 |
|---|---|---|
| 307 | 发现候选里 师姐/教主/母亲/族长/师尊/城主/府主 等泛称被放行 | 补发现只按 `confidence >= 0.08` 判断，未检查 `source === 'llm'`；LLM 漏答/批失败时 `applyVerifyResults` 保留原始统计置信度（最高 1.0）→ 泛称直接通过 |
| 308 | `万月尊主` 0 次出场却有弧光/关系；全文实际是「波万月尊主」103 次 | 主正则交替中更短并列名 `波万月` 先匹配走字符 → `波万月尊主`/`万月尊主` 0 匹配；reconcile 未剔除 0 次角色 |
| 309 | 第二次重跑 158 角色 31 unknown：尉迟雪/菩提/纪一川 统计已判 female/male 又变 unknown | `refineGendersWithLLM` 无条件用 LLM 判定覆盖：LLM 只看 3 句证据常给 unknown(0.5+) |

- **307**：补发现验收条件改为 `v.source === 'llm' && v.confidence >= 0.08`；
  LLM 未给结论的候选记录 warn 并按未通过处理。
- **308**：reconcile 在 `recountCharacterCountsFromFullText` 之后过滤
  `appearanceCount <= 0` 的幽灵角色（记录 warn）。
- **309**：`refineGendersWithLLM` 只允许 LLM 做 `male ↔ female` 改判；
  LLM 判 `unknown` 时保留统计结果（统计本身 unknown 时不变）。
- 同步扩充人名校验 prompt 第 7/8 条：泛称/亲属称谓（师尊/师姐/族长/城主/府主/
  星主/神王/母亲/父亲…）单独出现不算个人角色；`南海` 类复姓/封号仍在。

真实重跑（task_mxx1eb4o_sg2gik19，158 角色 → 修 309 后 task_mxx1wuro_pe0x5qdc，161 角色）核对：
- 分类型缺席角色（师姐/教主/母亲/族长/城主/府主等）**全部消失**；0 次出场幽灵角色 **0 个**；
- 全文计数一致：纪宁 43929/43929、余薇 1316/1316、菩提 1236/1236、纪一川 755/755、
  九莲 709/709、苏尤姬 1033/1033、尉迟雪 358/358、吕祖 68/68；
- 新发现角色入榜：女娲 1355 / 九尘 2185 / 三清 312 / 后羿 394 / 应龙 / 伏羲；
- 性别 117 male / 23 female / 21 unknown（修 309 前 108/19/31；尉迟雪/菩提/纪一川
  恢复为统计判定的 female/male，剩余 unknown 多为低频配角）；
- role 分布 1 主角 / 21 主要配角 / 79 配角 / 57 小角色 / 3 反派；
- 性格有标签 87/161（LLM 归纳出「沉默寡言 / 内敛含蓄 / 深情专注 / 沉稳内敛 / 立场分明」等）；
- `obsidian dev:errors` 无错误；预检 13367 通过 + 全量 preflight EXIT=0。

### 46.2 新增判据（并入 §5）

157. **派生字段的「全文重算」必须在用它做判断之前跑。** 先用分段旧计数做频次重校/LLM 置信度，
     再用全文重算，等于拿旧数据做了新决策（缺陷 302）。
158. **性别归属看句子主语，不看窗口共现。** ±50 字窗口里的「他」常指另一个人；
     代词要按句子作用域 + 句首主语/唯一提名归属，再叠加称谓与名字词形。
159. **姓氏表覆盖不到的名字要靠「言语邻接」发现，不能靠加表。** 加姓氏是补不完的名单；
     高频串 + 「说/道/问/答/传音 + 冒号引号」主语位置是通用结构判据，最后交给 LLM 复核。
160. **统计标签只是候选，性格/性别这类语义属性要 LLM 按证据定稿。** 5 条 behaviorTraits
     单字命中在 148 角色里 89 个为空、59 个有标签里 42 个是「易怒」。
161. **关系共现判定要排除「复合称呼」的包含关系。** `老祖` 与 `菩提` 同句时，句子里的
     「菩提老祖」只指菩提一人，不能当作「老祖」独立出现。
162. **LLM 未给结论 ≠ 通过。** 校验结果被统计置信度兜底时会保留原始值（最高 1.0）；
     新候选入榜必须确认 `source === 'llm'` 且超过阈值（缺陷 307）。
163. **全文重数后 0 次匹配的角色是幽灵，必须剔除。** 正则交替中短名先吃字符会让长名
     全文 0 匹配却仍带弧光/关系（缺陷 308）。
164. **LLM 复核只能改判，不能把统计已确定的分类冲回 unknown。** 看 3 句证据的 LLM
     常给 unknown；unknown 覆盖会抹掉全文统计的明确结论（缺陷 309）。

---

## 47. 二次「过程级」缺陷：句归属、能力校验、全文关系重建、目录行（缺陷 310–315）

### 47.0 来源

第 46 节修复后真实重跑《莽荒纪》人设（task_mxx1wuro_pe0x5qdc，161 角色），
再次逐字段与全文对照，发现 6 个过程级缺陷：

| # | 现场数据 | 根因 |
|---|---|---|
| 310 | growthStages 745/843 条、characterArc 1063/1158 条句子不含角色名；appearance 66 人（纪宁 20/23）、background 101 人摘要混入他人句子 | `extractSentence(context, keyword)` 只按关键词切句；调用方只验 ±80~120 字**窗口**含名字 → 抽出的句子常属别人 |
| 311 | 纪宁能力出现「用剑 / 逃命 / 传说中 / 两条 / 数个方面 / 水府一切」（实为虞祁 / 小青 / 北冥道君等） | 同 310 的窗口误配 + `isValidAbilityName` 放过数词开头、元话语开头与泛指尾（「两条」「传说中」「方面」） |
| 312 | 161 角色仅 99 条关系、**88 人零关系**；纪宁↔纪一川同句 146 次却不在网里；补发现 38 人全孤立 | reconcile 只遍历分段已有边重算权重，从不按全文补建缺失边 |
| 313 | 纪宁↔余薇权重 **0.19**（全文同句 508 次）；双向共现率 0.056 vs 0.948（**17 倍**不对称） | `calculateRelationStrength`/`calculateCoOccurrence` 单向分母 totalA；角色表按 mentionCount 降序 → A 恒为主角，权重被系统性压低 |
| 314 | 纪宁↔余薇 3 条 LLM 上下文之一是「**章节目录** 第七卷 第四十一章 余薇和纪宁（本卷终章）」 | 1548 条 `章节目录` 行未被句级扫描排除（analyze / reconcile / verifyCombinedCharacters 都直接扫全文） |
| 315 | 重建后约 300 条边，但 LLM 关系分类硬上限 80 → 纪宁↔纪一川(rank 99)/夏皇(133)/女娲(132) 永不被分类 | 上限与全量图规模不匹配，且纯按权重排序未优先主角关联边 |

### 47.1 修复

- **310**：新增 `CharacterDeconstructor.extractOwnedSentence(context, keyword, roleName)`：
  在窗口内扫描关键词的**每一处**出现，取完整句并要求**同句**同时含 `keyword` 与 `roleName`；
  逐一替换 `extractAppearance` / `extractAbilities` / `extractBackground` / `extractGrowthStages` /
  `extractGoals` / `extractGrowthNodes` / `extractRelationTimelineEvents` 7 处窗口判据。
- **311**：`isValidAbilityName` 增补：禁止数词/量词/指示词开头（`两/几/数/多/哪/每/各/已/曾/将/刚/正/用`）、
  元话语/推断词开头（传说/听说/据说/已经/似乎/好像/仿佛/可能/大概/非常/十分/特别/比较）、
  泛指/抽象尾（相似/相同/一样/不同/如此/这么/那么/如何/怎样/一切/所有/全部、方面/种类/部分/东西/事情/时候）。
- **312**：新增 `CharacterDeconstructor.rebuildRelationsFromFullText(text, characters, oldRelations)`：
  全文句级共现（同句同时出现、`sentCount >= 2` 且 `sentCount / min(两人句子总数) >= 0.05`）
  建边；旧边满足 `窗口共现率 >= 0.03` 或 `sentCount >= 1` 保留并**保留具体关系类型**
  （父亲/师父/师兄等）；排除名字包含关系（`hasNameContainment`）；`reconcileDerivedFields`
  用重建结果作为 `liveRelations`。
- **313**：`calculateRelationStrength` 与 `calculateCoOccurrence` 均改为**双向对称**：
  两个方向各算共现率/近距离率取较大值，再叠加出现次数均衡度（避免 1 次偶遇被高估）。
  重建边权重公式 = 双向共现率较大值 × 0.40 + 句级共现 log 归一化 × 0.35 +
  近距离率 × 0.15 + 均衡度 × 0.10。离线原型（161 角色，309 边）：
  纪宁↔余薇 0.82（原 0.19）、纪宁↔纪一川 0.69（原缺失）、纪宁↔九莲 0.77、
  纪宁↔菩提 0.76、纪宁↔木子朔 0.80。真实重跑见 47.1.1。
- **314**：`shared/text-utils.ts` 新增 `blankChapterTitleLines(text)`：整行章节标题/`章节目录`
  替换为等长空白（保持所有字符偏移、`indexOf` 位置与行数不变）。
  在 `CharacterDeconstructor.analyze`、`reconcileDerivedFields`、`SchedulerSegmentIntegration.verifyCombinedCharacters`
  入口调用（参数改名 `rawText` → 内部 `textSample = blankChapterTitleLines(rawText)`）。
  实测 1548 行目录行被空白化，`collectPairContextsEvenly` 不再抽到标题；空白化 40ms / 517 万字。
- **315**：`refineRelationTypesWithLLM` 上限 80 → 200，排序改为**主角关联边优先**再按权重；
  `analyzeRelations` 内层上限同步 80 → 200。

#### 47.1.1 真实重跑验收（task_mxx854am_b71kysfy，《莽荒纪》人设，172 角色）

`npm run preflight` EXIT=0（13382 passed / 3 skipped / 1379 files）；硬重载插件
（`disablePlugin` + `enablePluginAndSave`）后 `setSessionPassword` → `rerunBook('kb_mxkcxn4v_e8guo983', ['character'])`
跑完（约 13 分钟），逐项探针结果：

| 缺陷 | 重跑实测（修前 → 修后） |
|---|---|
| 310 | growthStages 不含角色名 745/843 → **0/549**；background 101 人 → **0/78**；appearance 66 人 → **0/44**；growthNodes 643 条中 0 条真实错配（117 条不含名仅因 30 字截断） |
| 311 | 能力噪声（两条/传说中/数个方面/水府一切/哪些）→ **0/40** |
| 312 | 关系边 99 → **363**；零关系角色 88 → **5**（东河白雪/鲁忠/洞泛余连/白帝/张启）；关键对：纪宁↔余薇 0.83、纪宁↔纪一川 父亲 0.70、纪宁↔九莲 0.79、纪宁↔菩提 师父 0.76、纪宁↔木子朔 0.81、纪宁↔苏尤姬 0.80、纪宁↔夏皇 0.67、纪宁↔白叔 亲人 0.78、纪宁↔女娲 0.69、纪宁↔九尘 0.85 |
| 312/315 | 具体关系类型 60 条：互动 303 / 敌人 30 / 亲人 9 / 师父 8 / 朋友 4 / 师兄 3 / 母亲 2 / 徒弟 2 / 恋人 1 / 父亲 1（旧：互动 74/88，几乎无类型） |
| 313 | relationDetails strength 与 relation weight 口径不一致 0/30；纪宁↔余薇 0.19 → **0.83**；无 17 倍方向不对称 |
| 314 | 结果 JSON 中 `章节目录` 0 次；relationDetails 无目录行上下文；全文计数对齐（纪宁 43845/43846、余薇 1314/1314、菩提 1232/1232、纪一川 754/754、九莲 707/707、苏尤姬 1032/1032、尉迟雪 358/358、女娲 1337/1337、九尘 2184/2184、北冥 3058/3058，1 次差为别名） |
| 315 | 363 边中 60 条获得具体类型（旧上限 80 时主角边常被挡在送审外） |

- `obsidian dev:errors`：`No errors captured.`
- `obsidian dev:console level=error`（`dev:debug on` 后）：`No console messages captured.`
- role 分布：1 protagonist / 21 deuteragonist / 84 supporting / 3 antagonist / 63 minor；
  性别 128 male / 21 female / 23 unknown。

#### 47.1.2 本轮真实重跑暴露的残余（下一轮候选 316+）

1. **能力归属仍跨主语**：同句含纪宁 ≠ 能力属于纪宁。纪宁 abilities 仍有
   `部落大权`（江三思：「将来一旦等他掌握部落大权，以他对纪宁的仇恨…」）、
   `治病`（木晓真人：「我并不擅长治病…看纪宁表情」）、
   `莲花法术`（九莲：「我的莲花法术进步颇大…纪宁师弟」）——句子含名判据不足以处理
   多主语/引语。需按「说话人/最近主语/所属定语」归属，或交给 LLM 按句判定（316）。
2. **growthNodes 截断丢名 + 重复**：`extractGrowthNodes` 取 `sentence.substring(0, 30) + '...'`
   把角色名切掉（117/643 条不含名，全文核对全部属于该角色）；同一句多个关键词
   命中会生成多条完全相同的节点（苏尤姬同句 5 条）。应保留含名片段并去重（317）。
3. **补发现子串假名**：`万神`（千万神魔/万神府）、`魔手`（神魔手中/魔手道祖）、
   `叶真人`（红叶真人）、`江仙人`（巫江仙人）、`溯风`（溯风混沌世界）、
   `应龙`（应龙卫/应龙神山）进入 172 人名单；名单 161→172（新增 23、移除 12，含
   木泗连/白毛狐狸/傅三寿/侯五城 等真名被 LLM 复核拒收）。补发现/校验需处理
   「更长词内子串」「地名/组织名」与复核随机性（318）。
4. **子串重复未合并**：龙鲸(182)⊂龙鲸妖王(50)、绯雪(124)⊂绯雪城主(471)、
   金钟(29)⊂金钟老祖(28)/金钟天仙(22)/金钟夭仙(11)，共 5 对；`dropSubstringDuplicateCharacters`
   的 0.8 区间占比门槛对「独立出现也很多」的别名不生效（319）。
5. **描述性泛称仍在**：白发老者(197)/金袍青年/高瘦独眼/金毛秃顶/高大男子/金袍老者/
   金袍人/石傀儡/毛怪物/天狐（第 46 节遗留，LLM 校验仍放行）（320）。

### 47.2 新增判据（并入 §5）

165. **窗口含名 ≠ 句子含名。** 从窗口上下文抽句时必须验证**抽出的句子**本身含角色名，
     否则 growthStages/arc/appearance/background 会混入别人的句子（缺陷 310）。
166. **能力名不仅要查尾，还要查头。** 数词/指示词开头（两条/哪些）、
     元话语开头（传说中/已经）、泛指尾（方面/一切）都不是能力名（缺陷 311）。
167. **关系网必须按全文重建，而不是给旧边重算权重。** 分段只看得到段内子集，
     全局同句共现的关系在每段都不够阈值 → 旧边重算永远补不回缺失边（缺陷 312）。
168. **共现率必须双向取大。** 单向分母 + 角色按出现次数排序 → A 恒为主角，
     权重差 17 倍；对称化后用「任意一方经常提到对方」度量关系强度（缺陷 313）。
169. **全文句级扫描先空白化目录行。** 等长空白替换保留所有偏移；
     「章节目录 第X章」里的角色名不能进关系上下文/性别/关系历史（缺陷 314）。
170. **LLM 关系分类上限要与全量图规模匹配，并优先主角边。** 上限 80 + 纯权重排序
     会把主角的多数伙伴边挡在送审之外（缺陷 315）。


---

## 48. 三次「过程级」缺陷：能力归属、补发现字段/排序、截断去重、性格替换、补发现子串（缺陷 316–321）

### 48.0 来源

第 47 节修复后真实重跑《莽荒纪》人设（task_mxx854am_b71kysfy，172 角色），
再次逐字段与全文对照，发现 6 个过程级缺陷：

| # | 现场数据 | 根因 |
|---|---|---|
| 316 | 纪宁 abilities 含 `部落大权`（江三思：「等他掌握部落大权，以他对纪宁的仇恨」）、`治病`（木晓真人：「我并不擅长治病…看纪宁表情」）、`莲花法术`（九莲：「我的莲花法术进步颇大…纪宁师弟」） | `extractOwnedSentence` 只验「同句含名」；同句里还有别人（多主语/引语）时能力错归纪宁 |
| 317 | 补发现 40 个角色 abilities/appearance/background **全空（40/40）**；非补发现角色 appearance 缺 88/132、background 缺 54/132、abilities 缺 111/132 | `discoverMissingCharactersFromFullText` 只填统计字段；`reconcileDerivedFields` 只重算 growthStages/arc/timeline，不重算这三项 |
| 318 | growthNodes 643 条中 **117 条不含角色名**（全文核对全部属于本人）；growthStages 重复 106/549、growthNodes 重复 162/643 | 截断 `substring(0,30)+'...'` 把名字切掉；同一句命中多个成长关键词（突破/掌握/获得…）生成多条相同节点 |
| 319 | 49 人性格同时带「易怒/温和/开朗/理性」旧统计标签 + LLM 标签；72 人未送审 | `refinePersonalitiesWithLLM` 把 LLM 标签与旧标签**合并**；上限 100 只覆盖高频段 |
| 320 | 补发现角色 push 到末尾（出场 3058 的北冥排 132 位，firstOutOfOrder=7）；性别复核 `slice(0,120)` 只送前 120 | reconcile 未按出场重排；`refineGendersWithLLM` 按数组顺序取前 120 |
| 321 | 172 人混入 `万神`（万神道君 169 次）/`魔手`（魔手道祖 197 次）/`溯风`（溯风道君）/`应龙`（应龙卫/应龙道祖）/`叶真人`（红叶真人）/`江仙人`（巫江仙人） | `dropSlicedStrings` 1.5 倍频次门槛把「短名+称谓」完整名当切片删掉只剩片段；片段单独送审无完整名对照 → LLM 放行；补发现在别名归并之后，新角色不再被别名复核 |

### 48.1 修复

- **316**：`extractAbilities` 新增 `isKeywordOwnedByRole(sentence, keyword, roleName, namesRe)`：
  引语内取引号内关键词前最近角色名，无则取引语前归属分句主语（说话人）；
  叙述句取关键词所在分句内关键词前的最后一个名字，其次关键词后的第一个名字（「擅长攻伐的纪宁」），
  再回退前面最近分句的主语。`buildCharacters` / `extractInitialState` / `extractFinalState` 传入全角色名。
- **317**：`reconcileDerivedFields` 4d 段统一用全文重算
  `abilities`（带 `rosterNames`）/`appearance`/`background`，补发现角色与分段角色同一口径。
- **318**：新增 `clipSentenceKeepingName(sentence, name, maxLen)`：名字落在截断窗口内直接截，
  否则以名字为中心开窗，保证截断结果仍含角色名；`extractGrowthNodes` / `extractGoals` /
  `extractFirstSentenceDescription` 全部改用它；`extractGrowthStages` 与 `extractGrowthNodes`
  按 description/event 去重。
- **319**：`refinePersonalitiesWithLLM` 上限 100→300（全量送审）；LLM 给出有效标签时
  **替换**旧统计标签（不再与「易怒/温和」合并）。
- **320**：`reconcileDerivedFields` 末尾按 `appearanceCount` 降序重排 `characters`；
  `refineGendersWithLLM` 改为按出场次数降序取前 300（全量）。
- **321**：`mineFrequentStrings` 新增 `keepSlices` 选项（默认仍走 `dropSlicedStrings`，不破坏既有调用）；
  `discoverMissingCharactersFromFullText` 改用 `keepSlices: true` + 候选池上限 6000 +
  两轮「主导扩展提升」（短名出现 ≥50% 紧接同一 1–2 字扩展成池内更长词 E → E 继承短名分数，
  万神 → 万神道 → 万神道君）；`verifyCombinedCharacters` 把补发现**移到别名归并之前**、
  送审上限 200→400，让完整名与片段同批进 `verifyCharactersWithLLM`（相近候选对照）。

### 48.2 真实重跑验收（task_mxxheyyk_fytzw5ib，《莽荒纪》人设，199 角色）

`npm run preflight` EXIT=0（13398 passed / 3 skipped / 1380 files）；硬重载插件后
`rerunBook('kb_mxkcxn4v_e8guo983', ['character'])` 跑完（约 13 分钟）：

| 缺陷 | 重跑实测（修前 → 修后） |
|---|---|
| 316 | 纪宁 abilities：`防守/进攻/双剑/近战/大道之域/近身战/莲花法术/劈砍/攻击/防御`——`部落大权`（江三思）与`治病`（木晓真人）**消失**；`莲花法术` 保留因「天宝山情报…纪宁擅长莲花法术」句主语确为纪宁 |
| 317 | 补发现 70 人：appearance 66/70、background 67/70、abilities 26/70（修前补发现 40 人三项 **0/40**）；全名单覆盖 abilities 56/199、appearance 136/199、background 150/199 |
| 318 | growthNodes **0/631** 不含角色名（修前 117/643）；growthStages 重复 **0/612**（修前 106/549）；growthNodes 重复 **0/631**（修前 162/643） |
| 319 | 旧统计标签残留 49→**8** 人（夏皇/苏尤姬/北山百微/鸿然至尊/龙鲸/罗奕/夏芒紫山/石九，LLM 未给出 ≥0.4 标签时保留统计值）；有性格标签 151/199 |
| 320 | 名单按出场降序 **outOfOrder=0**（修前 firstOutOfOrder=7）；性别 157 male / 22 female / 20 unknown |
| 321 | 片段 `万神`/`魔手`/`溯风`/`叶真人` **消失**，完整名 `万神道君`(169)/`魔手道祖`(197)/`天一道君`(440) 进入名单；补发现前移后别名归并生效（27 人有别名）：北冥=[北冥道君]、九尘=[九尘教主]、绯雪=[绯雪城主]、三清=[三清道人]、三寿=[三寿道人]、龙鲸=[龙鲸妖王]、留真=[纪留真]、通合=[通合天仙]、风一=[风一心君]、波林=[波林至尊]、红雪=[红雪天神]、庆桓=[庆桓皇子]、乌霄=[乌霄天仙]、斯加=[斯加道君]、岁梦=[岁梦教主]、长青=[长青剑仙]、青魔=[青魔主宰]、伏羲=[伏羲氏]、墨竹=[墨竹道祖]；`应龙`/`江仙人` 仍为独立条目（LLM 判非同一人） |

- 关系 363→**464** 条：互动 407 / 敌人 33 / 亲人 8 / 师父 8 / 师兄 3 / 朋友 3 / 母亲 1 / 徒弟 1；
  纪宁↔余薇 0.83、纪宁↔纪一川 0.70、纪宁↔九莲 0.79、纪宁↔菩提 师父 0.76、纪宁↔木子朔 0.81、
  纪宁↔苏尤姬 0.80、纪宁↔夏皇 0.67、纪宁↔白叔 0.78、纪宁↔女娲 0.69、纪宁↔九尘 0.85、纪宁↔北冥 0.77；
  主角关联边 184 条，Top-200 送审里 57 条获具体类型。
- role 分布：1 主角 / 19 主要配角 / 114 配角 / 3 反派 / 62 小角色。
- `obsidian dev:errors`：`No errors captured.`；`dev:console level=error`：`No console messages captured.`

### 48.3 本轮真实重跑暴露的残余（下一轮候选 322+）

1. **旧统计性格标签仍有 8 人**（夏皇/苏尤姬/北山百微/鸿然至尊/龙鲸/罗奕/夏芒紫山/石九）：
   LLM 未返回（confidence<0.4 或空标签）时回退统计值「易怒/温和」——应把「LLM 无结论」
   视为「无性格标签」而不是保留旧标签（322）。
2. **子串重复仍有 5 对**：黑莲(177)⊂黑莲神帝(200)、刑天(168)⊂刑天神(448)、
   金钟(29)⊂金钟老祖(28)/金钟天仙(22)/金钟夭仙(11)；`dropSubstringDuplicateCharacters`
   的 0.8 区间占比门槛对「独立出现也多」的别名不生效，且别名归并 `verifyAliasPairs`
   只判差 1–2 字的对（金钟↔金钟老祖 差 2 字会判但 LLM 判 false）——需 LLM 对
   「短名 vs 短名+称谓」按语义合并（323）。
3. **补发现仍混入非人名**：`通合`(261)（通合天仙）、`白袍`(425)（描述性泛称）、
   `大魔神`(258)、`白毛异族`(7)、`石兄`(1)、`谢公子`/`谢师兄`、`江仙人`(39)（巫江仙人）
   ——补发现送审上限 400 后覆盖扩大，LLM 校验对「描述性泛称/复合词」仍放行（324）。
4. **关系类型仍以互动为主**：464 条里 407 条互动；Top-200 送审 57 条获具体类型，
   但 264 条非主角边（权重靠后）未送审（325）。

### 48.4 新增判据（并入 §5）

171. **同句含名 ≠ 能力属于该角色。** 多主语/引语句里必须按分句主语或引语说话人归属；
     「木晓真人看纪宁表情，感叹：我并不擅长治病」里的「治病」属于木晓真人（缺陷 316）。
172. **补发现只填统计字段是不够的。** abilities/appearance/background 必须在 reconcile
     用全文统一重算，否则补发现角色永远三字段全空（缺陷 317）。
173. **截断不能切掉角色名。** 截断句子时若名字落在窗口外，要以名字为中心开窗；
     同句多关键词命中要按内容去重（缺陷 318）。
174. **LLM 复核结果是「替换」而不是「追加」。** 旧统计标签（易怒/温和）与 LLM 标签合并
     会永久污染；复核覆盖全量，不能按数组顺序只取前 N（缺陷 319/320）。
175. **补发现要在别名归并之前跑。** 否则新加入的角色（龙鲸妖王/绯雪城主）永远不被
     verifyAliasPairs 复核；候选池要保留切片候选 + 主导扩展提升，让完整名与片段同批送审对照（缺陷 321）。

## 49. 四次「过程级」缺陷：性格旧标签清除、人名证据子串过滤、频次门槛后置、关系上下文优先、语义别名（缺陷 322–326）

### 49.0 来源

第 48 节修复后真实重跑（task_mxxheyyk_fytzw5ib，199 角色）残余 4 条，加上对 322–326 的专项核对：

| # | 现场数据 | 根因 |
|---|---|---|
| 322 | 8 人仍带旧统计性格标签（易怒/温和/开朗/理性）；55 人弧光 `initialState/finalState.personality` 仍是旧统计标签 | `refinePersonalitiesWithLLM` 在 LLM 空标签/低置信时 `return c` 保留旧标签，且从不回写 `characterArc.personality` |
| 323 | 补发现混入 `江仙人`（巫江仙人）、`大魔神`（刺修大魔神）、`石兄`（青石兄）、`应龙`（应龙卫）、`白袍`（白袍少年） | `verifyCharactersWithLLM` 证据只给「出现次数 + 片段」，短名被更长高频词包住时次数虚高，LLM 放行 |
| 324 | 分段先过滤 `>=5` → 补发现/别名归并/reconcile 之后未再过滤：`石兄`(1)、`谢公子`(10) 等低次条目进入名单 | 频次门槛在补发现之前执行，补发现/合并后计数未复核 |
| 325 | 关系 464 条里 407 条「互动」，非主角边 264 条未送审；高频对采样 3 句都是泛场景句 | `MAX_LLM_RELATION_PAIRS=200` 只覆盖主角边；`collectPairContextsEvenly` 纯均匀采样忽略关系词句；prompt 只给 2 句上下文 |
| 326 | 北冥=纪宁、火仙子=苏尤姬、白叔=白水泽、吕祖=吕洞宾 这类道号/尊称别名无字面重合，`verifyAliasPairs` 只判差 1–2 字对 → 永不合并；语义候选批 16 偶发漏项 | 别名归并仅覆盖字面前后缀差异对；无「标记词句子」通道 |

### 49.1 修复

- **322**：`refinePersonalitiesWithLLM` 只要 `judged.has(c.name)`（LLM 有结论）就覆盖：
  `trusted = confidence >= 0.4 && labels.length > 0`，不可信则 `merged = []` 清空旧统计标签；
  同步 `characterArc.initialState/finalState.personality = merged.slice(0, 5)`，
  即使 `personality` 未变但弧光仍旧标签也写回（`!charChanged && !arcChanged` 才跳过）；日志增加「清除旧统计标签 N 个」。
- **323**：`shared/character-evidence.ts` 统计每个候选的「独立出现次数」（命中位置不被更长候选词覆盖）
  与 `embeddedIn`（覆盖 ≥30% 的更长词 top3）；`buildCharacterVerifyPromptWithEvidence` 增加
  「仅独立出现 N 次（共 M 次），其余嵌在更长词里」提示；systemPrompt 增加「更长的固定称呼被切断」判据
  （江仙人 ⊂ 巫江仙人 → 0.05）。
- **324**：`scheduler-segment-integration.ts` 在 reconcile 之后增加「最终频次复核」：
  `recountCharacterCountsFromFullText` 重数 → 过滤 `< 5` → 清理 `relations` / `character.relationships.targetId`
  / `filterVoiceTo` / `stats.totalCharacters` / `avgAppearancePerCharacter`（过滤后为空则保留原集合）。
- **325**：`collectPairContextsEvenly` 新增 `sentenceRelatesNames`（关系词距两名都 ≤12 字）优先句
  （最多 2 句：首尾各 1），剩余名额再均匀补；`refineRelationTypesWithLLM` 与 `analyzeRelations`
  的 `MAX_LLM_RELATION_PAIRS` 200→500；`buildRelationTypePrompt` 上下文 `.slice(0,2)` → `.slice(0,3)`。
- **326**：`LLMEnhancer.verifySemanticAliasPairs(names, text)` 新增：标记词句子扫描
  （`道号/本名/真名/名叫/名为/叫做/就叫/自称/绰号/外号/别名/尊称/称呼/转世/人称/称为`），
  同句两名且 `nearAliasMarker`（标记词距两名都 ≤12 字）才成候选对；批大小 16→8、
  未覆盖对重试一轮（`MAX_ROUNDS=2`）；`samePerson=true && aliasKind='无'` 视为描述性修饰不采纳；
  `CharacterDeconstructor.analyze` 与 `verifyCombinedCharacters` 把语义别名结果与 `verifyAliasPairs` 合并后按
  `confidence >= ALIAS_MERGE_MIN_CONFIDENCE` 过滤。

### 49.2 真实重跑验收（task_mxxsxkvc_vj0vlx77，《莽荒纪》人设，182 角色）

> 测试期间 DeepSeek 余额耗尽（HTTP 402），临时切换 `opencode / deepseek-v4.1-flash` 完成验收，
> 之后已恢复原配置（`deconstructionEngine.llmModel = "deepseek-flash"`，`llmProviderId` 已删除，已验证）。
> `npm run preflight` EXIT=0（1381 files / 13415 passed / 3 skipped）。

| 缺陷 | 重跑实测（修前 → 修后） |
|---|---|
| 322 | 旧统计性格标签残留 8→**0**：探针 r72 确认「弧光带旧标签但性格已清」= **0**（弧光同步生效）；r60 报的 7 个 `withOld`（易波帝君/北山百微/丹尊者/木晓真人/冬峮真仙/金毛神鹰/枯龙天神）经逐条核对全是 LLM 自己生成的标签里含「温和/易怒/开朗/理性」字样，非统计旧标签 |
| 323 | `江仙人`/`大魔神`/`石兄`/`白袍` 未进入最终名单；残余 `应龙`(507)/`通合`(261)/`刑天`(616)/`谢公子`(10)（LLM 仍放行，下一轮候选） |
| 324 | `low = []`：182 人全部 `appearanceCount >= 5`（修前 `石兄`(1)、`白毛异族`(7) 等）；日志可见「最终频次复核（reconcile 后）：N → M」 |
| 325 | 关系 394 条 = 互动 251 / 敌人 72 / 朋友 21 / 师兄 18 / 师父 15 / 亲人 9 / 恋人 2 / 父亲 2 / 母亲 2 / 徒弟 2；具体类型 **143/394（36.3%）**（修前 57/464=12.3%）；非主角边具体类型 **64/224**（修前 ≈0）；纪宁↔余薇 恋人 0.82、纪宁↔纪一川 父亲 0.70、纪宁↔木子朔 师兄 0.81、纪宁↔九莲 师兄 0.78、纪宁↔九尘 朋友 0.86、纪宁↔苏尤姬 互动 0.80、纪宁↔白水泽 互动 0.80 |
| 326 | 语义别名生效（35 人有别名）：纪宁=[金衣纪宁,魔神纪宁,北冥兄,北冥道君,**北冥**]（北冥并入）、吕洞宾=[**吕祖**]、苏尤姬=[**火仙子**]、白水泽=[**白叔**]、三寿=[三寿道人]、通合=[通合天仙]、金钟老祖=[金钟,金钟天仙,金钟夭仙]、魔手=[魔手道祖]、万神=[万神道君]、三清道人=[三清]、邋遢真人=[张启]、九尘=[九尘教主]、菩提=[菩提老祖]、易波帝君=[易波]、伏羲=[伏羲氏]、波林=[波林至尊]、红雪=[红雪天神]、轩辕=[轩辕黄帝,黄帝]；`三寿道人` 不再误并 `黄毛大熊`（nearAliasMarker 邻接过滤） |

- 性别 141 male / 21 female / 20 unknown；role 分布 1 主角 / 19 主要配角 / 108 配角 / 3 反派 / 51 小角色。
- `obsidian dev:errors`：`No errors captured.`；`dev:console level=error`：`No console messages captured.`

### 49.3 本轮真实重跑暴露的残余（下一轮候选 327+）

1. **仍混入非人名条目**：`应龙`(507)（应龙卫/应龙道祖）、`通合`(261)（通合天仙）、`刑天`(616)（刑天神）、`谢公子`(10)（泛称）。
2. **关系类型采样波动**：纪宁↔菩提 从 师父 退化为 互动(0.76)、纪宁↔夏皇 从 敌人 退化为 互动(0.67)
   ——关键词优先采样改变了上下文，且本次换用不同 provider/模型，需确认关键词句是否命中、上下文条数是否够。
3. **别名漏并**：`白衣纪宁` 未进纪宁 aliases（上一轮有、本轮无）。
4. **旧标签检查脚本假阳性**：LLM 自己会输出含「温和/易怒」字样的标签，报告需标注 personality 来源（LLM / 统计），
   不能只按字面匹配判断「旧统计标签残留」。

### 49.4 新增判据（并入 §5）

176. **LLM 有结论就必须覆盖旧值。** 空标签/低置信 → 清空旧统计标签，而不是保留；弧光里的 personality 必须同步（缺陷 322）。
177. **证据要给「独立出现次数」，不能只给总次数。** 被更长高频串包住的短名（江仙人 ⊂ 巫江仙人）次数虚高，LLM 会放行（缺陷 323）。
178. **频次门槛要后置到补发现/别名归并/reconcile 之后**，用全文重数的最终计数过滤，并同步清理关系/语音/统计（缺陷 324）。
179. **关系复核上下文要优先给「关系词紧邻两名」的句子**，上限要覆盖非主角边（500），prompt 上下文 3 句（缺陷 325）。
180. **别名归并要覆盖「无字面重合」的道号/尊称**：标记词句子筛候选 + 标记词与两名 ≤12 字邻接 + 批 8 + 漏项重试（缺陷 326）。

## 50. 五次「过程级」缺陷：损坏的转义、复合词吞并、引号感知句界、关系上下文第三人归属、感谢语候选与频次门槛位置（缺陷 327–332）

### 50.0 来源

第 49 节修复后真实重跑（task_mxxsxkvc_vj0vlx77，182 角色）残余 + 对 310–326 的回归核对：

| # | 现场数据 | 根因 |
|---|---|---|
| 327 | `rebuildRelationsFromFullText` 的 `escapeRe` 字面量被 310–315 的批量替换脚本改坏：replacement 里混入了下一方法签名（`'\\    private calculateRelationStrength(...'`），全仓扫描仅此 1 处 | 批量文本替换时 `$&` 展开事故；含正则元字符的人名会让 `new RegExp` 抛错/错配 |
| 328 | 应龙 507 次里 418 次是「应龙卫」（组织）、刑天 616 次里 448 次是「刑天神」（另一角色）、翼蛇 610 次里 304 次是「翼蛇湖」（地名）、孟婆 28 次里 13 次是「孟婆汤」 | 全文重数按最长匹配统计角色名，扩展复合词不区分「本人称呼 vs 地名/组织/功法/他人/碎片」 |
| 329 | 语义别名漏 姜君↔姜兄（「直接称呼我姜兄即可。」白衣姜君说道）；证据句被切成半句「“谢前辈。」 | 句界只认 `[。！？；\n]`，引号内句号把对话与归属语/后续叙述拆开 |
| 330 | 纪宁↔菩提 师父→互动、纪宁↔夏皇 敌人→互动 | 关系词布尔首尾采样：把「菩提老祖门下大师兄…纪宁」「夏皇的生死兄弟——应龙道祖」当强证据（第三人归属） |
| 331 | 谢前辈(22)/谢师傅(11)/谢公子(10) 仍被当角色；谢百微(6) 与北山百微 无对照 | 感谢语被姓氏正则切成候选；证据无「引号内/句首/独立成句」分布；related 只挂前后缀包含 |
| 332 | 频次门槛在 reconcile 之后才过滤 <5 角色，networkCentrality / hubCharacters 已按含被删角色的名单算完（探针 r82/r83 实测孤儿） | 缺陷 324 的过滤放在 reconcile 返回之后 |

### 50.1 修复

- **327**：`escapeRe` 恢复为标准 `s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`；新增全仓扫描确认仅此 1 处损坏；单测锁死「replacement 不得混入方法签名」并用含 `(` 的角色名行为验证。
- **328**：`Character` 新增 `compoundExclusions?: string[]`（不写入报告 frontmatter）；`collectCompoundCandidates` 纯统计列候选（角色名前后 1–2 字扩展、覆盖 ≥30% 且 ≥max(5,10%)、排除已知名/子串/含其他角色名、长词吞并短词）；`LLMEnhancer.classifyCompoundWordsWithLLM` + `buildCompoundWordPrompt` 判 `sameReferent`（本人称号 vs 地名/组织/功法/物品/他人/碎片）；`applyCompoundExclusions` 只写入 `sameReferent=false && confidence>=0.6`；`recountCharacterCountsFromFullText` / `recomputeGendersFromFullText` / `rebuildRelationsFromFullText` 遇排除词内部命中时跳过；单块 `analyze()` 与分段 `verifyCombinedCharacters`（reconcile 之前）两条路径都接入。
- **329**：`shared/text-utils.ts` 新增 `splitSentenceSpans(text, lookahead=30)` 与 `sentenceSpanAt`：引号内句末标点有界前瞻找闭合引号，闭合引号后若为「短归属语（≤24 字且无新开引号）」则并入同一句，否则在闭合引号处断开；未闭合引号退回旧行为；`character-evidence.sentenceAt`、`verifySemanticAliasPairs`、`rebuildRelationsFromFullText`、`recomputeGendersFromFullText` 全部接入。
- **330**：`collectPairContextsEvenly` 新增 `relationKeywordBetween`：关系词必须落在两个名字的跨度内（句内位置）且距两名各 ≤12 字；按 `max(dA,dB)` 紧密度升序排名，优先取不同关系词的最多 2 句，剩余名额均匀补；`buildRelationTypePrompt` 增加「第三人归属」规则（A 的兄弟是 C ≠ A 与 B 是兄弟）。
- **331**：`CandidateEvidence` 新增 `distribution`（quoteRatio / sentenceStartRatio / standaloneQuoteRatio），`extractCandidateEvidence` 对引号内 ≥50% 或独立成句 ≥30% 的候选挂载；`buildCharacterVerifyPromptWithEvidence` 渲染出现位置分布并在 systemPrompt 增加「感谢语/称呼语被切成姓+称谓」判据（谢前辈/谢师傅/谢公子 → 0.05）；`related` 增加共享 2 字前缀/后缀的近似名对照（谢百微 ↔ 北山百微）。
- **332**：`reconcileDerivedFields` 新增 `options?: { minAppearances?: number }`：在全文重数之后、性别/关系/中心度之前过滤 `< minAppearances` 的角色；`scheduler-segment-integration` 传 `{ minAppearances: 5 }`，删除 reconcile 之后的二次过滤块（保留其清理逻辑由 reconcile 天然保证）。

### 50.2 真实重跑验收（task_mxy1d5o1_1n0w7q2s，《莽荒纪》人设，174 角色）

> DeepSeek 官方 `deepseek-flash` 余额耗尽（HTTP 402，最小探针确认），临时切换 `opencode / deepseek-v4.1-flash` 完成验收，
> 之后已恢复原配置（`deconstructionEngine.llmModel = "deepseek-flash"`，`llmProviderId` 已删除，已验证）。
> `npm run preflight` EXIT=0（1382 files / 13442 tests，3 skipped）。

| 缺陷 | 重跑实测（修前 → 修后） |
|---|---|
| 327 | 关系重建正常（406 条边，含正则元字符的名字不抛错）；单测行为验证通过 |
| 328 | 复合词归类生效 9 个：女娲[女娲阵营]、翼蛇[翼蛇湖]、万神[万神府]、东歧[东歧派]、罗睺[罗睺阵]、应龙[应龙卫]、孟婆[孟婆汤]、流炎道君[流炎道君说]、阵灵老者[阵灵老者看着]；计数回落：应龙 507→**89**、翼蛇 610→**306**、孟婆 28→**15**、万神 284→**189**、东歧 269→**107**、罗睺 137→**95**；`通合天仙`/`孔撒道君` 等本人尊称未被误排除（通合仍 261 且 通合=[通合天仙]） |
| 329 | `姜君=[姜兄]` 合并生效（引号内称呼句 + 归属语合并后成为候选对）；证据句含归属语（「“谢前辈。”纪宁连感激道。」） |
| 330 | `纪宁↔菩提=师父:0.76`（修前 互动）、`纪宁↔夏皇=敌人:0.67`（修前 互动）恢复；`纪宁↔纪一川=父亲:0.70`、`纪宁↔木子朔=师兄:0.81`、`纪宁↔九尘=朋友:0.86` |
| 331 | 感谢语候选全部剔除：谢前辈/谢师傅/谢公子/谢百微/王爷/木泗连/白毛狐狸 从名单消失（修前 7 个全在）；`related` 部分重合对照生效 |
| 332 | 一致性探针 r90：`orphanNodes=0 / orphanCen=0 / orphanHubs=0 / orphanDet=0 / charRelOrphan=0`（修前 r82/r83 各有 182/182 孤儿）；`low=[]` |

- 合并改善：绯雪城主→绯雪（别名）、三清道人→三清（别名）、姜兄→姜君（别名）。
- 关系 406 条：互动 258 / 敌人 75 / 朋友 25 / 师兄 14 / 师父 10 / 亲人 9 / 徒弟 7 / 父亲 3 / 母亲 3 / 恋人 2；非主角边具体类型 68。
- 性别 140 male / 22 female / 12 unknown；role 分布 1 主角 / 19 主要配角 / 105 配角 / 3 反派 / 46 小角色。
- `obsidian dev:errors`：`No errors captured.`；`dev:console level=error`：无错误输出。

### 50.3 本轮真实重跑暴露的残余（下一轮候选 333+）

1. **真实角色丢失**：`刑天`(616) 从 174 人名单消失（上一轮 discovered_399 在榜）。复现探针 r96/r99/r103：刑天在 discovery 第 380 批中，直接调用 `verifyCharactersWithLLM` 返回 0.94/0.91；但正式运行该批可能漏答（`omittedByLLM` 直接按未通过处理）或末段 402 干扰 → 需要「补发现校验漏答重试/单独补判」，不能因一次漏答永久丢掉 616 次的高频角色。
2. **新增假阳性**：`吃惊`(347，discovered_281)、`小雨`(190，char_91，实为 青崖小雨/祁小雨 片段)、`白极`(63，char_51，白极真仙 前缀)、`金眼傀儡`(27)、`高冠侍者`(6，泛称)。探针 r94/r99 显示同一批内 LLM 对 吃惊=0.05，但正式运行放行（模型波动）；小雨 在 r94 被 LLM 判 0.88（证据句是「小雨下了」+「小雨也得死」）。
3. **关系类型波动**：`纪宁↔余薇` 恋人 0.82→**师兄 0.82**：新的 gap 排序取到了「余薇师姐和纪宁」「纪宁师兄、余薇师姐」两句（同门称谓 gap 最小），把「妻子余薇/道侣余薇」挤到第 3 句（均匀补）；需在关系上下文里同时保留「高区分度关系词」（妻子/道侣/恋人）而不是只看紧密度。
4. **主名选择口径**：`三清道人`→`三清`、`绯雪城主`→`绯雪`（按出现次数选主名，带称谓全称降级为别名）——需确认是否应优先保留「带称谓完整名」。
5. **告警窗口**：运行末段（02:02:05–08）出现 9 条 opencode HTTP 402（余额耗尽）——发生在任务完成时刻附近，可能影响末段复核批次（性格/性别），需在结果里保留降级提示。

### 50.4 新增判据（并入 §5）

181. **转义函数字面量不能被批量替换脚本污染**：`escapeRe` 的 replacement 必须是 `'\\$&'`；修复后要全仓扫描同类模式（缺陷 327）。
182. **角色名计数必须排除被 LLM 判为非本人的复合词**：扩展词（应龙卫/刑天神/翼蛇湖/孟婆汤）由 LLM 判 `sameReferent`，排除表驱动计数/性别/关系重建（缺陷 328）。
183. **句界要引号感知且归属语有界合并**：`“A。”B道。` 是一句；闭合引号后是短归属语才合并，遇到新开引号/超长/换行即断开；未闭合引号退回旧行为（缺陷 329）。
184. **关系词必须落在两名跨度内才算强证据**：第三人归属句（「夏皇的生死兄弟——应龙道祖」）不能当 纪宁↔夏皇 的关系证据；紧密度排序 + 不同类型优先（缺陷 330）。
185. **证据要给出现位置分布**：引号内/句首/独立成句占比是感谢语（谢前辈/谢师傅/谢公子）与真角色的强区分信号；近似名对照要覆盖共享 2 字前后缀（缺陷 331）。
186. **频次门槛放在 reconcile 内部（重数之后、派生字段之前）**：派生字段（中心度/hub/关系明细）天然不含被剔除角色，不再出现孤儿（缺陷 332）。


## 51. 五次「过程级」缺陷：校验漏答重试、谓语用法分布、关系语义组、独立次数主名、语料复核走错供应商（缺陷 333–337）

### 51.0 来源

第 50 节修复后真实重跑（task_mxzcs0s7_i2h9ig4b，174 角色）残余 + 第 50 节遗留候选：

| # | 现场数据 | 根因 |
|---|---|---|
| 333 | 刑天(616) 从 174 人名单消失；复现探针 r121/r133/r136/r139：discovery 第 380 批直接重放时刑天=0.91（三次新增强器一致），但正式运行该批漏答/整批失败 → 无结论候选保持 `source='rule'` → 补发现按「未获 LLM 结论=未通过」永久剔除 | `verifyCharactersWithLLM` 只重试「整体失败」的 failedBatches（日志），**没有重试漏答候选**；补发现路径 `acceptedNames` 只收 `source==='llm'`，一次漏答即永久丢失 616 次高频角色 |
| 334 | 吃惊(347) 仍在名单；探针 r125 同批 LLM 实际判 0.05 | 证据只有引号内/句首/独立成句分布，**没有谓语用法信号**——「很吃惊/有些吃惊/吃惊了」占比 0.44，其余 174 角色 ≤0.06，但模型看不到这个数就只能靠名字形态猜 |
| 335 | 纪宁↔余薇 被 LLM 判「师兄 0.82」而不是「恋人」 | 关系上下文按**关键词字面**去重：「师姐」「师兄」字面不同但同属同门，两句占满 2 个名额，把「道侣/妻子」挤到第 3 句（均匀补） |
| 336 | 易波(521) 主名、易波帝君(178) 被并入；绯雪(595) 主名、绯雪城主(471) 被并入 | 主名按**总出现次数**比较——短名计数被更长名（最长匹配）吞掉后虚高：易波 521 里 477 次是易波帝君/易波界/易波城；绯雪 595 里 556 次是绯雪城主/城 |
| 337 | 切到 opencode 后语料复核仍打到 DeepSeek 官网（HTTP 402），整批「保留该批」→ 吃惊/小雨/高冠侍者进入语料单元 | `verifyCorpusCharacters` 调 `caller.callAI` **只传模型名**，不传 `resolveLlmCallOptions` 的端点/密钥/disableFallback |

### 51.1 修复

- **333**：`verifyCharactersWithLLM` 增加 `missingByBatch`（`Map<number, typeof evidence>`）：
  - `collectMissing(batchIndex, parsed)` 在成功解析批里找出未获结论的候选；
  - `markBatchMissing(batchIndex)` 在 `response.error` / 非 JSON 数组 / 异常三个失败分支整批记入；
  - 批次池跑完后（未 abort）把漏答/失败批候选合并，按 `VERIFY_BATCH_SIZE`（20）小批**单独重试一轮**（最多 2 批），成功的 `allResults.push(...parsed)`，仍缺记 warn `角色校验漏答重试后仍缺`。
- **334**：`shared/character-evidence.ts` `CandidateEvidence.distribution` 新增 `predicativeRatio`：`computeDistribution` 统计「命中前 4 字以程度副词/否定词结尾（非常/十分/有些/…，或单字 很/太/不/都/也/更/最/真/挺）」或「后紧跟 了/得/地」；门限 `predicativeRatio >= 0.2` 时挂载 distribution；`buildCharacterVerifyPromptWithEvidence` 增加「谓语用法 N%」渲染（≥15% 时）与 systemPrompt 判据 10（≥20% → 形容词/动词，判 0.05）。
- **335**：`collectPairContextsEvenly` 的 `kwSentences` 增加 `group: this.relationGroupOf(rel.keyword)`；新增 `relationGroupOf`（师姐/师兄→同门、父亲/母亲→亲子、师父/徒弟→师徒、妻子/丈夫/道侣→恋人、儿子/女儿→亲子、结拜→朋友、救命之恩/恩人→亲人）；去重从 `usedKeywords` 改为 `usedGroups`。
- **336**：单块 `analyze()` 与分段 `verifyCombinedCharacters` 两条路径的主名选择改为**独立出现次数**：用合并组内名字的最长优先主正则一次扫全文，`standaloneCount` 统计每个命中归属最长名字；比较 `shortStandalone` vs `longStandalone`（相等才回落总次数，再相等取字面更长）。
- **337**：`verifyCorpusCharacters` 开头 `const corpusCallOptions = this.resolveLlmCallOptions(settings.llmModel)`；`localModelRejected` 时跳过并返回原 entries；`caller.callAI(..., corpusCallOptions)`。

### 51.2 真实重跑验收（task_mxzgnsvr_9ocbkq8d，《莽荒纪》人设，178 角色）

> **过程事故（验证流程问题，非代码缺陷）**：首轮重跑 task_mxzem7tf_tw5vphza 在 08:38 硬重载插件后未重新解锁会话口令（`hasSessionPassword()=false`，`disablePlugin+enablePluginAndSave` 清空 CryptoService 内存口令）即发起任务；前 90% 分块纯统计正常跑完，96% 角色校验时 API 密钥处于 `aes256v2` 锁定态，全部请求卡在口令流程上（usage-ledger 08:26 后再无记录），15 分钟后 watchdog 以 `aborted` 终止；随后渲染进程主线程死循环（CPU 100%、eval 通道失效），需 `taskkill` + 重启 Obsidian 恢复。教训：**硬重载插件后必须先 `setSessionPassword`/解锁并确认 `modals=0`，再发起任何 AI 任务**。
>
> 恢复后：重启 Obsidian（1.16.2）→ `p.setSessionPassword` 解锁 → `rerunBook('kb_mxkcxn4v_e8guo983',['character'])` → 1247678ms 完成；usage-ledger 09:42:56–09:58:05 共 125 次调用，0 错误，全部 `deepseek-v4.1-flash`（opencode）；结束后已恢复 `llmProviderId` 删除、`llmModel="deepseek-flash"`（data.json 与运行时均已验证）。
> `npm run preflight` EXIT=0（1383 files / 13452 passed / 3 skipped）。

| 缺陷 | 重跑实测（修前 → 修后） |
|---|---|
| 333 | **刑天回归**：`刑天:168` 在 178 人名单（修前 MISSING），复合词排除 `刑天神` 生效；语料单元含 `刑天` |
| 334 | **吃惊剔除**：`吃惊` MISSING（修前在 174 人名单 / 语料单元）；语料单元 168 个不含 `吃惊` |
| 335 | `纪宁↔余薇=恋人:0.82`（修前 师兄:0.82）恢复 |
| 336 | 主名按独立次数：`通合天仙=[通合]`（261）、`三清道人=[三清]`（312）、`易波=[易波帝君]`（261，ex=易波界）、`绯雪城主:471` 主名（`绯雪` 未再单独出现）；`万神` 仍主名（189，ex=万神府，与 `万神道君` 的别名关系未建立——见 51.3 残余） |
| 337 | 语料单元 168 个 = 名单 178 − 10 个无内核条目（禽火神/万神/夏芒/金衣纪宁/金钟老祖/金眼傀儡/白毛狐狸/白毛异族/高冠侍者/白角，均为 personality/abilities 均空 → `buildCharacterCorpusUnits` 按「无内核不生成」过滤，**非** 402 污染）；`吃惊`/`高冠侍者` 不再进语料 |

- 关系 421 条：互动 281 / 敌人 77 / 朋友 16 / 师父 16 / 师兄 11 / 亲人 9 / 恋人 4 / 父亲 3 / 母亲 3 / 徒弟 1；具体类型 140/421；主角边 167，非主角边具体类型 67。
- 其余关键对：`纪宁↔纪一川=父亲:0.70`、`纪宁↔菩提=师父:0.76`、`纪宁↔九尘=朋友:0.86`、`纪宁↔苏尤姬=亲人:0.80`、`纪宁↔白水泽=亲人:0.80`、`纪宁↔木子朔=朋友:0.81`、`纪宁↔夏皇=互动:0.67`、`纪宁↔九莲=互动:0.78`。
- 一致性：`orphanNodes=0 / orphanCen=0 / orphanHubs=[] / orphanDet=0 / charRelOrphan=0`；`low=[]`（无 <5 次角色）。
- 性别 138 male / 22 female / 18 unknown；role：1 protagonist / 19 deuteragonist / 105 supporting / 50 minor / 3 antagonist；avg 490.01。
- 别名 34 人：纪宁=[白衣纪宁,魔神纪宁,北冥兄,北冥道君,北冥]、姜君=[姜兄]、吕洞宾=[吕祖]、苏尤姬=[火仙子]、白水泽=[白叔]、三清道人=[三清]、通合天仙=[通合]、易波=[易波帝君]、三寿道人=[三寿]、魔手道祖=[魔手]、乌霄天仙=[乌霄]、岁梦教主=[岁梦]、长青剑仙=[长青]、斯加道君=[斯加]、墨竹道祖=[墨竹]、金阳神君=[金阳]、轩辕=[轩辕黄帝,黄帝]、伏羲氏=[伏羲]、波林至尊=[波林]、红雪=[红雪天神]、邋遢真人=[张启]、黎星宫主=[黎星]、纪留真=[留真]、白邬=[白邬祖神]、陆吾=[陆吾真神]、徐符仙人=[徐符]、万兽=[万兽天仙]、风一=[风一心君]、赤明…（详见探针 r142）。
- 复合词排除 13 个：女娲<女娲阵营>、翼蛇<翼蛇湖>、易波<易波界>、丹宝<丹宝世界>、万神<万神府>、刑天<刑天神>、东歧<东歧派>、罗睺<罗睺阵>、应龙<应龙卫>、流炎道君<流炎道君说>、阵灵老者<阵灵老者看着>、万兽<万兽门>、孟婆<孟婆汤>。
- `obsidian dev:errors`：`No errors captured.`；`dev:console level=error`：无输出。

### 51.3 本轮重跑暴露的残余（下一轮候选 338+）

1. **万神/万神道君 主名选择倒退**：`万神`(189) 仍为主名、`万神道君` 不在名单；独立次数应让 `万神道君`（约 169）胜出 —— 但 336 的 `standaloneCount` 只统计 `merges` 里出现的名字，若 `万神道君` 未进入合并组（语义别名未判出或补发现未收录）则规则无从生效。需查 `verifyAliasPairs`/`verifySemanticAliasPairs` 是否覆盖 万神↔万神道君。
2. **绯雪 未进 绯雪城主 aliases**（主名正确但别名缺失，34 人别名列表无 绯雪）；同上，合并组未包含 绯雪。
3. **关系类型波动**：`纪宁↔夏皇=互动:0.67`（上一轮 敌人:0.67）、`纪宁↔木子朔=朋友:0.81`（上一轮 师兄:0.81）、`纪宁↔九莲=互动:0.78`（上一轮 师兄:0.78）——上下文采样在换 provider/模型后波动；`纪宁↔苏尤姬/白水泽` 从 互动 变 亲人。
4. **仍混入泛称/碎片**：`小雨`(190)、`金眼傀儡`(27)、`白毛狐狸`(8)、`白毛异族`(7)、`高冠侍者`(6)、`白角`(6)、`金衣纪宁`(51，未并入纪宁 aliases 之外——注：它在名单中且 `纪宁` aliases 已有 `白衣纪宁` 但 `金衣纪宁` 仍是独立条目)。
5. **语义别名 34 人**已覆盖 北冥/火仙子/白叔/吕祖/姜兄 等，但 `万神/绯雪` 两组仍缺（见 1/2）。
6. **语料单元 10 个缺口**是 `buildCharacterCorpusUnits` 的「无内核不生成」设计（personality/abilities 均空），不是 402；但 `白极真仙`(139) 有内核且入语料，`白极` 已不在名单（139 次独立 vs 白极独立 63，选 白极真仙 为是）。

### 51.4 新增判据（并入 §5）

187. **LLM 校验必须覆盖「漏答」与「整批失败」两种无结论形态**：送审但没拿到结论的候选要单独收集并小批重试一轮，不能把一次漏答当「未通过」永久剔除（缺陷 333）。
188. **证据要给谓语用法分布**：程度副词/否定词前缀 + 了/得/地后缀占比是形容词/动词误当人名的最强信号（吃惊 0.44 vs 其余 ≤0.06）；prompt 要给数字并给判据（缺陷 334）。
189. **关系上下文去重按语义组不按字面**：师姐/师兄同组，避免同门两句占满名额把「道侣/妻子」挤出（缺陷 335）。
190. **别名主名按「独立出现次数」而非总次数**：最长匹配主正则一次扫全文，短名被更长名吞掉的部分不计入；相等才回落总次数（缺陷 336）。
191. **语料复核等所有 LLM 调用都必须走 `resolveLlmCallOptions` 的供应商/端点/密钥**（缺陷 337）；本地模型被拒时跳过且保留原名单。
192. **硬重载插件后会话口令被清空**：发起任何真实 AI 任务前必须 `setSessionPassword` 解锁并确认 `document.querySelectorAll('.modal-container .modal').length === 0`；否则请求挂在口令流程、15 分钟 watchdog 杀任务并可能拖死渲染进程（本轮 task_mxzem7tf_tw5vphza 事故）。


## 52. 三次「过程级」缺陷：补发现候选池双向过滤、语料复核阈值口径、minor 无内核（缺陷 338–340）

### 52.0 来源

第 51 节修复后真实重跑（task_mxzgnsvr_9ocbkq8d，178 角色）残余 + 探针 r156（178 人 9 批语料复核重放）核对：

| # | 现场数据 | 根因 |
|---|---|---|
| 338 | `万神`(189) 仍是主名、`万神道君`(169) 进不了名单；`绯雪`(595) 与 `绯雪城主`(471) 无法成组 | `discoverMissingCharactersFromFullText` 的 `existingArr.some(e => e.includes(w) || w.includes(e))` 双向排除：只要短名在名单，包含它的完整名就进不了补发现池（`万神道君`、`易波帝君` 等）；只要长名在名单，被它包含的短名也进不了（`绯雪`、`白极` 等）；别名组永远只剩一方 → 336 主名规则只能在组内单方生效 |
| 339 | 语料 168 个 = 名单 178 − 10；逐条核对只有 4 个（金衣纪宁/金钟老祖/金眼傀儡/白角）是无内核（minor 缺标签），其余 6 个（禽火神 558、万神 189、夏芒 144、白毛狐狸 8、白毛异族 7、高冠侍者 6）有内核却不在语料 | 语料复核 `CORPUS_VERIFY_MIN_CONFIDENCE = 0.5` 与正式名单 `LLM_VERIFY_MIN_CONFIDENCE = 0.08` 是两套口径；探针 r156 重放 178 人 9 批全部成功、无漏答，0.5 却判掉 6 个：禽火神 0.3、小雨 0.1、万神 0.05、白毛狐狸 0.3、白毛异族 0.35、高冠侍者 0.1（其中 5 个在正式校验 ≥0.08 已放行） |
| 340 | 4 个 minor 角色（金衣纪宁/金钟老祖/金眼傀儡/白角）无性格无能力 → 语料无条目 | `buildKernelText` 的 `roleLabel` 没有 `minor` → 内核为空 → `buildCharacterCorpusUnits` 按「无内核不生成」跳过 |

### 52.1 修复

- **338**：`discoverMissingCharactersFromFullText` 候选池拆成「主池 + 别名候选」两路：
  - 主池 `pool` 保持旧规则（不含任何 existing 包含/被包含关系）；
  - 别名候选 `aliasRelated` 单独收集：`w ⊂ e`（w 是更长已有名的子串）要求独立出现（不被任何更长已有名覆盖）≥5 才入；`w ⊃ e`（w 包含已有短名）要求 `count(w) ≥ max(5, ceil(count(e)×0.3))` 才入；
  - `inUniverse(w) = pool.has(w) || aliasRelated.has(w)` 同样用于句首加分与两轮主导扩展提升；
  - 排序：主池按得分取 top `limit`，`aliasRelated` 按得分排序**追加其后且不占 limit 名额**（各自最多 limit）。这样上一轮的真角色（刑天/翼蛇 等）不被挤出送审窗口，同时 `万神道君`/`绯雪`/`白极` 等别名候选能进 LLM 复核。
  - 过程事故（同轮内）：第一版把 aliasRelated **前置**混排 → 一轮重跑（task_my0hmnv7_d11916y3）top-400 被短片段/超串挤满（新增 `师姐` `二步道君` `三步道君` `魔君` `帝皇` `龙鲸大妖` `雪羽`），上一轮正常的 `刑天`(399)→被挤出、`翼蛇`、`高冠侍者`、`白毛狐狸`、`白毛异族`、`金眼傀儡`、`金衣纪宁`、`铁木占`、`青团门主` 等 16 个真角色丢失 → 改为「主池 + 追加不占名额」并重新 build 重跑验证。
- **339**：`CORPUS_VERIFY_MIN_CONFIDENCE` 0.5 → 0.08（与正式名单同口径），注释记录 339。伪人名 0.05 档仍被剔除；0.3 档（禽火神）恢复。
- **340**：`shared/corpus-builder.ts` `buildKernelText` 的 `roleLabel` 增 `minor: '小角色'`。

### 52.2 真实重跑验收（task_my0j46dk_d5xhs6n0，《莽荒纪》人设，177 角色）

> 重跑前 `app:reload` → `setSessionPassword` 解锁 → 确认 `modals=0`。
> 耗时 1595044ms；128 次 LLM 调用 0 错误（临时 opencode/deepseek-v4.1-flash，已恢复 `deepseek-flash`：`data.json` `llmProviderId` 删除、`llmModel="deepseek-flash"` 已验证）。
> `npm run preflight` EXIT=0（1383 files / 13452+ passed，含新 338-340 测试 8 条）。

| 缺陷 | 重跑实测（修前 → 修后） |
|---|---|
| 338 | `绯雪城主:595 al=绯雪`（修前 绯雪 独立条目/595）、`白极真仙:202 al=白极`（修前 白极 63 独立条目）、`通合天仙:261 al=通合`、`三寿道人:252 al=三寿`、`岁梦教主:245 al=岁梦`、`长青剑仙:245 al=长青`、`魔手道祖:220 al=魔手`、`乌霄天仙:257 al=乌霄`、`纪留真:176 al=留真`、`斯加道君:174 al=斯加`、`墨竹道祖:139 al=墨竹`、`孔撒道君:235 al=孔撒`、`姜君:105 al=姜兄`、`易波:261 al=易波帝君`；`万神道君:169` 进入名单（但 `万神` 本轮被 verifyCharactersWithLLM 判 0.05 剔除，aliases 空——LLM 波动，见 52.3） |
| 339 | 语料 170 单元（上轮 168），名单 177 − 7。探针 r159（新 0.08 阈值下重放 7 个缺名）只有 `禽火神` 通过、其余 6 个（夏芒/龙鲸/朱厌/金虫/白毛异族/高冠侍者）LLM 判 0.05 档 → 属合理判定（泛称/临时描述，非固定称呼），不是阈值误杀；`禽火神` 本轮语料里没有是 LLM 波动（r159 0.3 可通过）。`金钟老祖`/`白角`/`小雨`/`万神道君`/`翼蛇`/`应龙`/`孟婆` 均在语料 |
| 340 | `buildKernelText({name:'金衣纪宁', role:'minor'}) === '小角色。'`；`金钟老祖:28`、`白角:6` 进入 170 个语料单元（修前 168 无此二）；`金衣纪宁` 并入 `纪宁` aliases |

- 关系 415 条：朋友 20 / 恋人 5 / 亲人 11 / 互动 267 / 父亲 3 / 师父 12 / 敌人 78 / 徒弟 6 / 师兄 10 / 母亲 3；关键对：`纪宁↔余薇=恋人:0.82`、`纪宁↔纪一川=父亲:0.70`、`纪宁↔菩提=师父:0.76`、`纪宁↔木子朔=朋友:0.81`、`纪宁↔夏皇=互动:0.67`、`纪宁↔九莲=恋人:0.78`、`纪宁↔苏尤姬=亲人:0.81`、`纪宁↔白水泽=亲人:0.80`、`纪宁↔九尘=朋友:0.86`。
- 一致性：`orphanNodes=0 / orphanCen=0 / orphanHubs=[] / orphanDet=0 / charRelOrphan=0`；`low=[]`。
- 性别 135 male / 23 female / 19 unknown；role：1 protagonist / 21 deuteragonist / 102 supporting / 50 minor / 3 antagonist。
- `obsidian dev:errors`：`No errors captured.`；error 级 console 无输出。

### 52.3 本轮暴露的残余（下一轮候选 341+）

1. **`刑天`(168 次) 仍 MISSING**：上一轮（178 人）在、本轮（177/176 两轮）都不在。本轮 discovery 候选（441）里排 399 位；须查是 verifyCharactersWithLLM 判 0.05 还是漏答（r136 重放该批时曾给 0.91）。
2. **`万神`(115 独立) 丢失**：`万神道君:169 al=` 空——`万神` 在本轮 verifyCharactersWithLLM 被判 0.05（可能被当成 万神道君 的片段）；上轮 task_my0hmnv7 里 万神道君 284 al=万神（合并成功）。需查 verify prompt 在「相关候选」给 `万神` 的对照证据。
3. **语料 7 人缺失**：`禽火神(558)` 本轮语料缺（r159 重放 0.3 可通过，属 LLM 波动）；`夏芒(144)/龙鲸(57)/朱厌(21)/金虫(7)/白毛异族(7)/高冠侍者(6)` 经 r159 确认被语料复核判 0.05 档（LLM 视为泛称/临时描述——`白毛异族`/`高冠侍者` 语义上确是临时外貌称谓，属合理判定）。
4. **新假阳性/片段**：`帝皇(95)`、`龙鲸(57)`、`龙鲸大妖(125)`、`朱厌(21)`、`金虫(7)`（`龙鲸妖王(50)` 同时存在）、`雪羽(131)`——LLM 波动放行。
5. **关系波动**：`纪宁↔九莲=恋人:0.78`（上轮 互动 0.78）；`纪宁↔木子朔=朋友:0.81`（上轮 师兄 0.81）。
6. **主名翻转**：`赤明(771) al=赤明道祖`（上轮 赤明道祖 382）；`芒涯(416) al=天火芒涯,芒涯主宰`——按 336 独立次数规则 赤明 独立 518 > 赤明道祖 254，属规则预期，需确认是否符合「带称谓完整名」的产品预期。

### 52.4 新增判据（并入 §5）

193. **补发现的包含过滤要分方向且分层**：w ⊂ e（长名内含短名）要求独立出现 ≥5；w ⊃ e（短名扩展完整名）要求占比 ≥30%；别名候选**单独追加不占 limit 名额**，不能前置混排挤掉主池真角色（缺陷 338）。
194. **语料复核与正式名单必须同一阈值口径**：0.5 → 0.08，否则同一证据二次抽签把已放行的真角色再杀一遍（缺陷 339）。
195. **角色分类标签表要覆盖全部 role 枚举**：`roleLabel` 缺 `minor` → 无性格能力的 minor 角色内核为空被跳过（缺陷 340）。


## 53. 「独立出现次数」只在合并组内做最长匹配：主名错选（缺陷 341）

### 53.0 来源

第 52 节真实验收（task_my0j46dk_d5xhs6n0，177 角色）的主名异常 + 对 336 实现的静态复核：

| 现场 | 336 注释自己写的数 | 实际代码算出的数 | 结果 |
|---|---|---|---|
| `赤明:771 al=赤明道祖` | 赤明 独立 60 < 赤明道祖 344 | 赤明 389 > 赤明道祖 383（组内最长匹配） | 主名错选 `赤明` |
| `易波:261 al=易波帝君` | 易波 独立 44 < 易波帝君 178 | 易波 343 > 易波帝君 178 | 主名错选 `易波` |
| `芒涯:416 al=天火芒涯,芒涯主宰` | 芒涯 独立 24 < 芒涯主宰 296 | 芒涯 624 > 芒涯主宰 296 | 主名错选 `芒涯` |
| `万神道君:169 al=`（万神丢失的对照） | 万神 独立 20 < 万神道君 125 | — | — |
| `白极真仙:202 al=白极`、`绯雪城主:595 al=绯雪`、`通合天仙:261 al=通合` | ✓ 一致 | 一致 | 正确 |

**根因**：`verifyCombinedCharacters`（分段）与 `analyze()`（单块）两条路径的 336 实现只用「**合并组内**的 aliasNames」建最长匹配主正则：`new RegExp(aliasNames.sort(byLenDesc).join('|'), 'g')` 扫全文统计 standaloneCount。组外更长的复合词——`赤明九天图`（110+ 次，功法）、`赤明界域`（30+，地名）、`易波界`（260）、`易波城`（39）、`芒涯国`（地名）、`雪羽道人`——不在正则里，于是这些位置仍被算成短名的「独立出现」，让 赤明 389 > 赤明道祖 383、易波 343 > 易波帝君 178、芒涯 624 > 芒涯主宰 296，主名错选短名。**与 336 注释自己写的「易波 独立 44」矛盾——说明 336 的「最长匹配」本意就要求全量更长词覆盖，实现漏了。**

### 53.1 修复

两条路径（`engine/scheduler-segment-integration.ts` 的 `verifyCombinedCharacters` 与 `engine/deconstructors/character-deconstructor.ts` 的 `analyze()`）：

- 删掉 `aliasMaster = new RegExp(aliasNames.join('|'), 'g')` 的组内最长匹配统计；
- 改用 `extractCandidateEvidence(textSample, aliasNames, { maxSnippets: 1, maxSnippetChars: 40 })` 的 `independentOccurrences` 作为 `standaloneCount`（它按 1–2 字扩展词的覆盖剔除「嵌在更长词里」的命中，天然把 赤明九天图/赤明界域/易波界/芒涯国 都算作覆盖）；
- 统计失败时回退 `appearanceOf` 总次数（降级不阻塞）；
- 其余比较逻辑（`keepShort = shortStandalone !== longStandalone ? shortStandalone > longStandalone : …`、tie-break 用 total → 长度）保持不变。

实测独立次数（探针 340l，真实《莽荒纪》全文）：赤明 60 vs 赤明道祖 344、芒涯 24 vs 芒涯主宰 296、易波 75 vs 易波帝君 178、万神 20 vs 万神道君 125、绯雪 124 vs 471、白极 63 vs 139、通合 73 vs 159 —— 全部指向完整名；`轩辕 99 vs 轩辕黄帝 20`、`青狐 91 vs 青狐门主 57` 仍按独立次数选短名（与 336 规则一致）。

> 过程记录（341 定稿前的弯路，已回退）：
> 1. 试过改 `buildCharacterVerifyPromptWithEvidence` 规则 7 加「真简称例外」（万神 0.05→0.62）。实测副作用过大：`帝皇 0.56 / 魔君 0.62 / 龙鲸大妖 0.74 / 雪羽 0.68 / 金虫 0.10` 也一起被放行（原本都 0.05）→ 已回退（`git checkout engine/llm-prompts.ts`）、未入库。
> 2. 试过把校验温度设为 0 求稳定（同一批 万神：temp0 0.05 / temp0.3 0.62 / 另次 0.68；刑天 0.71/0.74/0.77）——温度不是根因，是 LLM 抽样波动 → 未改。

### 53.2 真实重跑验收（task_my0lb8w7_ht0s2l2j，《莽荒纪》人设，176 角色）

> 重跑前 `app:reload` → `setSessionPassword` 解锁 → 确认 `modals=0`。
> 耗时 1521802ms；121 次 LLM 调用 0 错误（临时 opencode/deepseek-v4.1-flash 已恢复 `deepseek-flash`：data.json `llmProviderId` 删除、`llmModel="deepseek-flash"` 已验证）。
> `npm run preflight` EXIT=0（1385 files / 13463 passed / 3 skipped）。

| 缺陷 | 重跑实测（修前 → 修后） |
|---|---|
| 341 | **`赤明道祖:771 al=赤明`**（修前 `赤明:771 al=赤明道祖`）、**`易波帝君:521 al=易波`**（修前 `易波:261 al=易波帝君`）、**`芒涯主宰:824 al=芒涯`**（修前 `芒涯:416 al=天火芒涯,芒涯主宰`）；`三清道人:312 al=三清`、`通合天仙:261 al=通合`、`三寿道人:252 al=三寿`、`岁梦教主:245 al=岁梦`、`长青剑仙:245 al=长青`、`孔撒道君:235 al=孔撒`、`魔手道祖:220 al=魔手`、`乌霄天仙:257 al=乌霄`、`纪留真:176 al=留真`、`斯加道君:174 al=斯加`、`墨竹道祖:139 al=墨竹`、`姜君:105 al=姜兄`、`纪宁:46903 al=[金衣纪宁,魔神纪宁,北冥兄,北冥道君,北冥]` 保持 |

- 关系 417 条：朋友 20 / 恋人 5 / 亲人 15 / 互动 269 / 父亲 3 / 师父 17 / 敌人 72 / 师兄 13 / 母亲 3；关键对：`纪宁↔余薇=恋人:0.82`、`纪宁↔纪一川=父亲:0.70`、`纪宁↔菩提=师父:0.76`、`纪宁↔木子朔=朋友:0.81`、`纪宁↔夏皇=互动:0.67`、`纪宁↔九莲=恋人:0.78`、`纪宁↔苏尤姬=亲人:0.81`、`纪宁↔九尘=朋友:0.86`。
- 一致性：`low=0`、`char.relationships` 孤儿 0；平均出场 506.04。
- 性别 139 male / 21 female / 16 unknown；role：1 protagonist / 21 deuteragonist / 102 supporting / 49 minor / 3 antagonist。
- 有别名角色 49 人。
- `obsidian dev:errors`：`No errors captured.`；error 级 console 无输出。

### 53.3 本轮暴露的残余（下一轮候选 342+）

1. **LLM 抽样波动仍是验收最大噪声**：同一候选同批重放 万神 0.05↔0.62↔0.68、雪羽 0.05↔0.62↔0.68、刑天 0.71↔0.74↔0.77；第 3 轮（177）`刑天` 与 `万神` 被判否丢失，本轮（176）`白极` 63 / `白极真仙` 139 未合并、`绯雪城主:471` 的 `绯雪` alias 又没了、`白水泽` 变成别名（本轮主名变化）。**「单次 LLM 抽样决定名单」是当前最大不可复现性来源**，下一轮可考虑：对角色的关键别名对/高频角色二次复核，或把校验温度/一致性策略纳入验收口径。
2. **`天火芒涯:96` 仍独立**（芒涯主宰 的另一个称呼？）——本轮 芒涯→芒涯主宰 合并成功但 天火芒涯 未并入（语义/字面都不满足 verifyAliasPairs）。
3. **`万神:284` 仍未恢复**：本轮 `万神道君:169 al=` 依旧无 万神——verifyCharactersWithLLM 仍判 万神 0.05（341 的 prompt 例外试验已回退，该判定仍是 prompt 规则 7 的「独立出现少=碎片」）。
4. **`刑天:616` 仍 MISSING**（第 2/3/4 轮都没回来；第 1 轮 178 在）。discovery 排 393–399 位（在 400 内），同批重放 0.74。
5. **新假阳性**：本轮 `金钟:90 al=金钟老祖,金钟天仙,金钟夭仙` 主名选成 金钟（独立次数比较导致），`天火芒涯:96`、`金钟…` 结构需复核。
6. **`白水泽` 主名本轮变别名**（`pairs` 里「纪宁/白水泽=missing」）——被并入了别的名字（如 白叔？）。需查 336/341 对「白水泽 vs 白叔」这对的选择。

### 53.4 新增判据（并入 §5）

196. **「独立出现次数」必须对全量更长复合词做覆盖**，不是只对合并组内名字做最长匹配：否则 赤明九天图/赤明界域/易波界/芒涯国 这类组外复合词仍算作短名独立，让短名虚高 → 主名错选（缺陷 341，与 336 注释的数字直接冲突）。改用 `extractCandidateEvidence.independentOccurrences`（1–2 字扩展覆盖）或等效全量口径。
197. **不要用改 prompt 的“例外条款”去救个别 alias 误判**：341 试验中「X + 尊称 → 保留」的例外把 帝皇/魔君/龙鲸大妖/雪羽 也一起放行（各 0.56–0.74）→ 立即回退。LLM 判据的改动必须先在带反例的探针上验证副作用。
198. **同一候选的 LLM 判定（temp 0.3）可翻转（0.05↔0.62），验收必须记录「复现探针」**而不是把单次重跑差异全当缺陷信号；本轮 刑天/万神 的第 3 轮丢失即属此类（同批重放 0.74）。


## 54. 别名对证据 2 句都落在非人名用法 + 40 对一次送审被 max_tokens 截断（缺陷 342）

### 54.0 来源（两段实测，源自 run4 / run5 的真实重跑）

**第一段（run4，task_my0lb8w7_ht0s2l2j，176 角色）**：

| 现场 | 数据 |
|---|---|
| `白极`(63) + `白极真仙`(139) 未合并 | `verifyAliasPairs` 重放返回 `白极↔白极真仙 samePerson:false, 0.85，理由「短名证据中白极仅出现在白极城/白极郡这些地名里」` |
| `天一`(850) + `天一道君`(440) 未合并 | 同调用返回 `天一↔天一道君 samePerson:false, 0.9，理由「短名证据中天一仅出现在一天一更里」` |

查 `extractCandidateEvidence(text, ['白极'], {maxSnippets: 2})` 的 2 句证据：
`["...去‘白极城’...", "...整个白极郡..."]` —— 2 句都是地名用法；
`天一`：`["每三天一场……", "选择了一天一更。"]` —— 2 句都是「一天一」切片。
**根因**：`verifyAliasPairs` 调 `extractCandidateEvidence(..., { maxSnippets: 2 })` 均匀采样只取「首、尾」两处（ratio 0 与 1）；白极独立 63 处里首尾恰好都是地名用法。「白极城」12 次/「白极郡」18 次 < `minCover` = ceil(202×0.1)=21 → 未进 covering → 「独立出现」仍含它们。

**第二段（改 3 句后触发的回归，run5，task_my0mqyu6_jif8h65y，216 角色）**：
只把 `maxSnippets` 2→3（未改送审方式）→ 216 人名单产生 **40 对**候选（多出的 40 个未合并别名）→ 一次 prompt 送 40 对 × 6 句 = **prompt 11990 tokens** → 模型输出 40 对 JSON 被 max_tokens 截断（completion 8192 硬顶）→ `parseJSONResponse` 返回 null → `verifyAliasPairs` 返回 `[]` → **全部别名都不合并**（216 人、0 合并；`verifyAliasPairs` 重放确认 count 0）。

### 54.1 修复

`engine/llm-enhancer.ts` `verifyAliasPairs`：

1. 证据句数 `maxSnippets: 2` → `3`（首/中/尾）：实测 白极 中段是「白极师兄，大夏那边…」、天一 中段是「天一也承认，…」→ 人名用法进入证据；
2. **分批 8 对/批 + 最多 2 轮漏项重试**（`ALIAS_PAIR_BATCH = 8`、`ALIAS_PAIR_MAX_ROUNDS = 2`）：
   - 与 `verifySemanticAliasPairs`（326 补）同构；
   - 每批独立 `callAI`、独立超时（共用 5 分钟总预算 deadline，剩余预算不足则直接跳过并在日志列出未答对）；
   - 按 `shortName|longName` 键映射回批内；未覆盖的对进入 nextPending → 第 2 轮重试；
   - `valid.length > 0` 才写 `aliasPairCache`（避免空结果污染缓存）。
3. 旧 `buildAliasPairPrompt(withEvidence)` 单次全量 → 改为每批 `buildAliasPairPrompt(batch)`。

同时修正旧测试断言：`ar77-alias-pair-250.test.ts` 的 `buildAliasPairPrompt(withEvidence)` → `buildAliasPairPrompt(batch)`；新增 `ar77-process-342.test.ts`（5 条：源码 3 句 + 分批常量 + 行为 白极/天一 3 句含人名用法 + 18 对分 3 批）。

### 54.2 真实重跑验收（task_my0o3ri1_0k6qa2vl，《莽荒纪》人设，171 角色）

> `app:reload` → `setSessionPassword` 解锁 → `modals=0`；临时 opencode/deepseek-v4.1-flash，结束后已恢复 `deepseek-flash`。
> 130 次 LLM 调用 0 错误；**无 >6000 token / 8000 completion 的截断调用**（run5 有 1 次 11990→8192）。
> `npm run preflight` EXIT=0（1386 files / 13468 passed / 3 skipped）。

| 对 | run4（2 句 / 整批） | run5（3 句 / 整批） | **run6（3 句 / 8 对每批）** |
|---|---|---|---|
| 天一 ↔ 天一道君 | 未合并（false 0.9） | 未合并 | **`天一道君:850 al=天一`** ✓ |
| 白极 ↔ 白极真仙 | 未合并（false 0.85） | 未合并 | **`白极真仙:202 al=白极`** ✓ |
| 赤明道祖 ↔ 赤明 | 合并 | **未合并（216 人）** | **`赤明道祖:771 al=赤明`** ✓ |
| 易波帝君 ↔ 易波 | 合并 | 未合并 | **`易波帝君:521 al=易波`** ✓ |
| 芒涯主宰 ↔ 芒涯 | 合并 | 未合并 | **`芒涯主宰:824 al=芒涯`** ✓ |
| 纪宁 aliases | 6 个 | — | 纪宁=[白衣纪宁,金衣纪宁,魔神纪宁,北冥兄,北冥道君,北冥] ✓ |

- 171 角色、53 人有别名（run4 176 人 / 49 人）；关系 409 条：互动 257 / 敌人 77 / 朋友 19 / 师父 17 / 师兄 15 / 亲人 12 / 恋人 4 / 父亲 3 / 母亲 3 / 徒弟 2；`low=0`；平均出场 522.45。
- 关键对：`纪宁↔余薇=恋人:0.82`、`纪宁↔纪一川=父亲:0.70`、`纪宁↔木子朔=朋友:0.81`、`纪宁↔菩提=师父:0.76`、`纪宁↔夏皇=互动:0.67`、`纪宁↔九莲=师兄:0.78`、`纪宁↔苏尤姬=亲人:0.81`、`纪宁↔白叔=亲人:0.80`、`纪宁↔九尘=朋友:0.86`。
- 性别 137 male / 21 female / 13 unknown；role 1 protagonist / 22 deuteragonist / 101 supporting / 44 minor / 3 antagonist。
- `obsidian dev:errors`：`No errors captured.`；error 级 console 无输出。

### 54.3 本轮残余（下一轮候选 343+）

1. **`刑天`(616) 仍 MISSING**（run5 曾回来 1 次 168，run6 又缺）；`万神`(284) 仍被 verify 判 0.05（`万神道君:169 al=` 空）——LLM 抽样波动（同批重放 0.74/0.62）。
2. `绯雪城主:471 al=[]` 缺 绯雪（run5 曾 471 al 空、run3 al=绯雪）；`天火芒涯:96` 未并入 芒涯主宰。
3. `金钟:90 al=金钟老祖,金钟天仙,金钟夭仙` 主名选 金钟（独立 90）——三个「金钟X」被同一主名吸收，结构需复核。
4. run6 出现 `将军:???`、`林宗主` 等疑似残余；run6 171 vs run4 176 少 5 人（差异含 LLM 波动：刑天/万神/帝皇/雪羽 等）。

### 54.4 新增判据（并入 §5）

199. **别名对的证据句不能只取 2 句（首尾）**：均匀采样的首尾可能都落在非人名用法（白极城/白极郡、一天一更）→ LLM 判 false；取 3 句（首/中/尾）才能覆盖人名用法（缺陷 342）。
200. **一次性送审全部别名对会被 max_tokens 截断**：40 对 × 6 句 > 输入 11,990 token → 输出 40 对 JSON 被 2048/8192 截断 → parse 失败 → **全部** 别名不合并（216 人）。必须像 verifySemanticAliasPairs 一样 8 对/批 + 漏项重试（缺陷 342 第二段）。
201. **改采样/证据量要同步评估输出规模**：本轮先只改 `maxSnippets` 2→3 直接炸了 run5（216 人 0 合并）；必须同时分批（同上）。
## 55. 低频完整称呼进不了补发现 + verify 后 LLM 阶段不刷停滞计时（缺陷 343–344）

### 55.0 来源

**343（task_my0o3ri1_0k6qa2vl，171 角色，缺陷 342 验收轮）**：名单只留下半截短名——`林宗主`(31)、`金钟`(90)、`白邬`(43)、`陆吾`(41)；全文完整称呼 `东林宗主`(31)、`金钟老祖`(28)、`白邬祖神`(21)、`陆吾真神`(19) 频次都 < `mineFrequentStrings` 自适应 minCount（5.18M 字 → round(len/40000)=129），永远进不了 mined 池 → 338 的 `aliasRelated` 分支也看不到它们（它只遍历 mined）。探针 r169：`东林宗主` 0.77、`金钟老祖` 0.74 是角色；`林宗主` 0.05、`金钟` 0.05 是片段。

**344（task_my0phcvz_wpbpab84，343 验收轮）**：06:30 开始 → 06:41 校验结束 → 06:42–06:57 又完成 69 次 LLM 调用（别名判定/复合词/关系/性格/性别/语料复核），但这些阶段不走 `onVerifyProgress`、也不发 progress → `lastProgressAt` 停在 06:41 → 06:57:27 watchdog 以「进度已停滞 > 900s」判死锁 → `controller.abort()` → 任务 failed（error=aborted，进度 98%）。

### 55.1 修复

1. **343** `engine/deconstructors/character-deconstructor.ts` `discoverMissingCharactersFromFullText`：mined 循环之后加「短名扩展扫描」——对现有中低频短名（5–500 次、≤3 字）做 1–2 字前后扩展，扩展词频次 ≥ `max(5, ceil(短名数×0.3))` 且不在 existing 中 → `aliasRelated`（与 338 同路：不占 limit、追加主池之后；是不是角色仍由 LLM 判）。
2. **344** `engine/llm-enhancer.ts`：`LLMEnhancerOptions` 新增 `onLlmActivity?: () => void`；新增私有统一入口 `callLLM`（先触发 `onLlmActivity` 再转 `caller.callAI`），全部 21 处 `this.caller.callAI` 改走 `callLLM`（helper 内部保留 1 处）；`engine/deconstruction-scheduler.ts` 在分块路径增强器（按 `task.id` 刷新 `lastProgressAt`）与非分块共享增强器（刷新全部活跃任务）构造时传入 `onLlmActivity`。

### 55.2 真实重跑验收（task_my0qrlxb_1wh0d8tt，《莽荒纪》人设，170 角色）

- **344 生效**：07:06:19 开始 → 07:26:21 `completed`（1207091ms，128 次 LLM 调用 0 错误），未再被 STALL_TIMEOUT 误杀。
- **343 产物**：`金钟[金钟老祖,金钟天仙,金钟夭仙]`、`白邬[白邬祖神]`、`陆吾[陆吾真神]`、`白衣姜君[姜君,姜兄]`——完整称呼进入名单并被并入；170 角色、53 人有别名、关系 405 条。
- **回归**：纪宁 aliases 出现「厄孔至尊」（run174 时 厄孔至尊 曾是独立角色 155 次）→ 见 §55.3。
- **其它残余**：空青蛇(174)+空青蛇王(81) 未合并；天火芒涯(96) 未并入 芒涯主宰；绯雪城主/万神道君 al=[]；刑天 missing；林宗主/东林宗主 均不在最终名单。
- `npm run preflight` EXIT=0（1388 files / 13472 passed / 3 skipped）。
- `obsidian dev:errors`：`No errors captured.`；error 级 console 无输出。

### 55.3 本轮新发现：厄孔至尊被并入纪宁别名（根因查明，缺陷 345 待修）

- 已排除：`findAliases`（全文 230 名 0 命中）、`verifyAliasPairs`（候选仅 空青蛇|空青蛇王、红雪|红雪天神）、`mergeDuplicateCharacters`（无显式别名句式）、`aliasPairCache`（空）。
- 命中：`verifySemanticAliasPairs` 在 merge 前名单（170 + 北冥 + 厄孔至尊）上生成 24 对，其中含 **「北冥」vs「厄孔至尊」**，证据句 `“我觉得就叫北冥至尊！”厄孔至尊连道。`（标记词「就叫」距两名 ≤12 字 → `nearAliasMarker` 通过）。
- 合并链：merges = 北冥↔纪宁（正确）+ 北冥↔厄孔至尊（误判）→ aliasToMain: 北冥→纪宁、厄孔至尊→北冥 → `resolve()` 链式归并后 厄孔至尊 成为 纪宁 的 alias（报告纪宁 出场次数 47058，含并入别名计数）。用同一逻辑的模拟脚本复现：aliasToMain 链式 resolve 后 纪宁 aliases 末尾即出现「厄孔至尊」，与报告一致。
- 缺陷 345（下一轮修）：语义别名候选「单句含『就叫/称为』+ 两个名字」过宽（一句里 A 被提议称为 X 不代表 A 与同句另一名字同人）；`北冥` 与 `厄孔至尊` 由「北冥至尊」被切开后与同句名字凑成候选。

### 55.4 新增判据（并入 §5）

202. **短名扩展扫描必须独立于 mined 的 minCount**：低频「短名+称谓」完整名（频次 < len/40000）永远进不了 mined，必须由已有中低频短名做 1–2 字前后扩展兜底（缺陷 343）。
203. **verify 之后的所有 LLM 阶段必须刷新 stall 计时**：统一走 `callLLM` 入口触发 `onLlmActivity`，否则 15 分钟 STALL_TIMEOUT 会把正在工作的 LLM 阶段判死锁并 abort（缺陷 344）。
204. **语义别名候选的「标记词邻接」不等于语义归属**：一句「就叫北冥至尊！」厄孔至尊连道。同时含 北冥、厄孔至尊、就叫 → 生成错配候选；链式归并（北冥→纪宁）会把错配候选的 loser 挂到最终主名上放大误并（缺陷 345 待修）。
## 56. 语义别名误判 + 链式归并放大成主角别名污染（缺陷 345）

### 56.0 来源（task_my0qrlxb_1wh0d8tt，170 角色，缺陷 343–344 验收轮）

- 报告：`### 纪宁` 的 `**别名**` = 白衣纪宁、金衣纪宁、魔神纪宁、北冥兄、北冥道君、北冥、**厄孔至尊**；
- `厄孔至尊` 在 run174 是独立角色（155 次），本轮整条消失；
- 排除：`findAliases`（全文 0 命中）、`verifyAliasPairs`（仅候选 空青蛇|空青蛇王、红雪|红雪天神）、`mergeDuplicateCharacters`（无显式别名句式）、`aliasPairCache`（空）。

### 56.1 根因（三段叠加，均已用真实 LLM 复现）

1. **语义别名候选错配**：`verifySemanticAliasPairs` 在 merge 前名单（170 + 北冥 + 厄孔至尊）生成 24 对，其中含
   **「北冥」vs「厄孔至尊」**，唯一证据句是 `“我觉得就叫北冥至尊！”厄孔至尊连道。`——
   标记词「就叫」距两名 ≤12 字 → `nearAliasMarker` 通过。
2. **LLM 判 samePerson=true 0.8**：真实复现（deepseek-v4.1-flash）返回
   `{shortName:"北冥", longName:"厄孔至尊", samePerson:true, confidence:0.8, reason:"厄孔至尊自称北冥至尊，北冥为简称"}`——
   将「厄孔至尊在给北冥提议称号」误读成「厄孔至尊即北冥至尊」。
3. **链式归并放大**：另一对 北冥↔纪宁（true 0.99）→ aliasToMain 北冥→纪宁；北冥↔厄孔至尊 → 厄孔至尊→北冥；
   `resolve()` 顺着 `厄孔至尊 → 北冥 → 纪宁` 把 156 次的独立角色挂到 47058 次的主角别名上（报告纪宁 47058 = 46902+156）。

### 56.2 修复（两条防线，均落在两条归并路径）

`engine/llm-enhancer.ts`：
1. `SEMANTIC_ALIAS_SYSTEM_PROMPT` 抽出为常量并补两条判据：
   - 6. 句子是某人**提议/称呼**把另一个角色叫作某称号（如「我觉得就叫北冥至尊！」厄孔至尊连道）→ 只是提议，不代表同一个人；
   - 7. 两条证据里两人**各自作为独立人物互动**（如「北冥，这位就是厄孔至尊」「厄孔至尊和北冥都看向四周」）→ 不同人。
2. 候选对证据补「同句共现」句：`verifySemanticAliasPairs` 二次扫描（复用同一次 `splitSentenceSpans(text)`），
   对每个候选对收集同句共现句并 `sampleEvenly(..., 3)`（首/中/尾）追加到标记句之后。
   实测 北冥↔厄孔至尊 的 33 句共现全是两个独立人物的互动。
3. 新增 `verifyChainedAliasPairs(names, pairs, text)`：对链式嫌疑 `name ↔ root` 直接送审（同句共现句证据，
   8 对/批 + 2 轮漏项重试 + 缓存），返回确认集合。

`shared/alias-merge.ts`（新，纯函数）：
- `buildAliasMergePlan(merges, standaloneCount, appearanceOf)`：把两条路径重复的「主名选择 + aliasToMain + resolve」
  抽成共享实现（口径不变，缺陷 336/341 的独立出现次数比较保留）；
- `findChained()`：列出 A→B→C 的链式边（**只剩直接判定不算**）；
- `drop(name)`：否决后移除该边并重建 `mainNameSet`；`keepCharacter(name)` 与旧过滤表达式等价。

`engine/scheduler-segment-integration.ts` / `engine/deconstructors/character-deconstructor.ts`：
- 归并计划改用 `buildAliasMergePlan`；`findChained()` 有嫌疑时调用 `verifyChainedAliasPairs` 直接复核，
  未确认的边 `plan.drop(s.name)` 并 `log.warn`（保留为独立角色）；增强器无该方法时保留链式归并（降级兼容，日志提示）。

### 56.3 真实重跑验收（task_my672fc1_fidjtu98，《莽荒纪》人设，176 角色）

> 流程：`app:reload` → 临时 opencode/deepseek-v4.1-flash（结束后已恢复 deepseek-flash，data.json 持久化校验通过）。
> 任务 1700651ms 完成（28 分钟），**未被 STALL_TIMEOUT 杀**（`lastProgressAt` 余量 1–19s，验证 344 的 onLlmActivity 持续生效）。
> `npm run preflight` EXIT=0（1389 files / 13480 passed / 3 skipped）。

| 项 | 343–344 轮（170 角色） | **345 轮（176 角色）** |
|---|---|---|
| 纪宁 别名 | 白衣纪宁、金衣纪宁、魔神纪宁、北冥兄、北冥道君、北冥、**厄孔至尊** | 白衣纪宁、金衣纪宁、魔神纪宁、北冥兄、北冥道君、北冥 ✓（**无 厄孔至尊**） |
| 厄孔至尊 | 被并入 纪宁 别名（消失） | **独立条目**（`### 厄孔至尊` 存在）✓ |
| 名单 | 170 | 176（回归 +6：厄孔至尊 等，与 run4 176 对齐） |
| 关系 | 405 | 422 |

- 实时 LLM 探针（重载后的增强器实例，真实 opencode/deepseek-v4.1-flash）：
  - `verifySemanticAliasPairs(['北冥','厄孔至尊'], 全文)` → `false 0.95`（旧 prompt + 旧证据下是 `true 0.8`）✓
  - `verifyChainedAliasPairs(..., 厄孔至尊→纪宁 / 北冥道君→纪宁 / 北冥兄→纪宁 / 黄帝→轩辕, 全文)` →
    确认 `北冥道君|纪宁`、`北冥兄|纪宁`、`轩辕|黄帝`，**否决 `厄孔至尊|纪宁`** ✓
- 消融（真实 LLM，41 对 × 同批）：只换证据（补共现句、旧 prompt）→ 错配对 false 0.95；只换 prompt（旧证据、新判据）→ false 0.9；两者都上 → false 0.95。
- `obsidian dev:errors`：`No errors captured.`；dev:console 无 error 记录。

### 56.4 本轮残余（下一轮候选 346+）

1. `厄孔至尊` 回归独立但其它 LLM 抽样波动仍在：本轮 `金钟`(独立) 无别名、`白邬`/`陆吾` 无别名（343 轮曾有 金钟老祖/白邬祖神/陆吾真神），`刑天`、`空青蛇王`、`万神道君` 不在此轮 176 名单中；`白衣姜君` 也有回调；
2. 14 个有别名角色（343 轮 53 个有别名）——`verifyAliasPairs`/`verifySemanticAliasPairs` 本轮合并结果整体偏少（与 LLM 抽样波动相关，非本轮改动的直接结果：消融轮 41 对语义真对 10/11 通过）；
3. 需要下一轮重点：**用金标断言固化验收**（纪宁别名恰好 6 个、厄孔至尊独立、刑天在列…）并量化两轮波动；再评估「同一输入多轮取多数」的复现策略。

### 56.5 新增判据（并入 §5）

205. **语义别名候选的「标记词邻接」不等于语义归属**：一句「就叫北冥至尊！」厄孔至尊连道。同时含 北冥、厄孔至尊、就叫 → 生成错配候选；必须用同句共现句（首/中/尾 ≤3 句）+ prompt 判据「提议称号不是同人」「各自独立互动 = 不同人」共同判断（缺陷 345）。
206. **链式归并（A→B→C）必须对 A↔C 做直接复核**：`resolve()` 的传递性会把一次误判放大到最终主名（厄孔至尊→北冥→纪宁 156 次挂进 47058 次主角别名）；`findChained()` 列嫌疑 → `verifyChainedAliasPairs` 直接判定 → 未确认的 `drop()`，不能只凭传递性合并（缺陷 345）。
207. **重复逻辑抽共享模块时保留原判据**：`buildAliasMergePlan` 抽取后必须保留 336/341 的独立出现次数口径（`standaloneCount` 比较），抽取本身不改行为。

## 57. 角色合并遗漏（语义别名候选通道缺口）+ 泛称/境界词泛化（缺陷 346–348）

### 57.0 来源（task_my672fc1_fidjtu98，176 角色，缺陷 345 验收轮）

**346 角色合并遗漏**：176 角色名单里同一实体的多条并存：

| 对 | 共同点 | 原文证据 |
|---|---|---|
| `少炎农`(569) ↔ `少炎公子`(137) | 共享 2 字前缀「少炎」 | 「少炎公子‘少炎农’随身带的护身宝物」 |
| `祁小雨`(120, al=小雨) ↔ `青崖小雨`(70) | 共享 2 字后缀「小雨」 | 「从今往后我祁小雨……从今往后叫青崖小雨！」 |
| `小青`(356) ↔ `空青蛇`(255, al=空青蛇王) ↔ `青青`(139) | 共享 1 字 + 同句共现 3 句 | 「小青原本也是我燕山的一空青蛇……成为我的灵兽」「空青蛇道：我叫纪青青」 |
| `龙鲸`(182) ↔ `龙鲸妖王`(50) | 包含关系（diff=2） | 48 句共现 |
| `金钟`(79, al=老祖/天仙) ↔ `金钟夭仙`(11) | 包含关系（diff=2） | 11 句共现 |

前 3 对**没有任何候选通道**：`verifyAliasPairs` 只认「差 1–2 字前缀/后缀」（少炎农↔少炎公子 差 1 字但非前缀/后缀；祁小雨↔青崖小雨 非前缀/后缀；小青↔空青蛇 零重叠）；`verifySemanticAliasPairs` 只认「同句有标记词」（道号/本名/称呼…），这几对都无标记词。
后 2 对是候选通道里有但抽样波动（单独重放 `龙鲸|龙鲸妖王` true 0.62、`金钟|金钟夭仙` true 0.9）。

**347 泛称/境界词**：`帝皇`(95) 进 176 名单——独立出现仅 21 次（其余 126 次嵌在 金袍帝皇/黑袍帝皇），多为「一方大世界的帝皇」泛称用法。
实测（真实 LLM）：
- 单独送审 帝皇 → 0.74～0.05 波动；
- 同批混入 金袍帝皇/黑袍帝皇/大夏皇帝 等 → 0.05；
- 同一批 176 名单的「墨竹道祖…帝皇…金钟」批次 → 0.47（≥0.08 被放行）。
验证 prompt 规则 7（泛称）只列了 老祖/教主/神王 等，没有君权泛称（帝皇/皇帝/大帝/陛下/殿下），
境界示例也全是修真题材（万象真人/金丹）。

**348 跨书泛化（《诡秘之主》实测）**：
- ✅ `verifyCharactersWithLLM` 对非莽荒纪名字（克莱恩/奥黛丽/阿尔杰/伦纳德/邓恩）全部 0.77～0.85 通过；境界词（序列/半神/天使/魔药/非凡者/塔罗会）全部 0.05 拒绝；
- ❌ `isPlausibleName` 要求全汉字 → 带分隔符的西式名 `克莱恩.莫雷蒂`（146 次）被拒；
- ❌ `mineFrequentStrings` 滑动窗口遇 `.` 断开 → 全名永不进候选；
- ❌ `discoverMissingCharactersFromFullText` 的评分循环只切 2–4 个纯汉字 → 西式名 score 恒 0 → `v >= 1` 过滤掉；
- ❌ `extractNameCandidates` 的 `SURNAMES` 百家姓对音译名无效（既知，`appendMinedNameCandidates` 单块路径补，分段路径靠 `discoverMissingCharactersFromFullText` 补——该函数是主线程、有 LLM 的）。

### 57.1 修复

1. **346** `engine/llm-enhancer.ts` `verifySemanticAliasPairs`：在标记词通道之外，新增第三候选通道（与既有并集、同一 prompt 与证据格式）：
   - 共享 ≥2 字连续子串（任意位置，不限前缀/后缀）→ 入池；
   - 同句共现 ≥2 次且共享 ≥1 个汉字 → 入池。
   仍由 LLM 判定（与 345 判据 6/7 共用），统计只做候选入池（在 176 名单上：57 对共享子串 + 73 对共现共享字 → LLM 确认 12 对，其中 3 对为目标缺失合并、4 对为既有别名、2 对误判需复核）。
2. **347** `engine/llm-prompts.ts` `buildCharacterVerifyPromptWithEvidence` 规则 7 补：
   - 君权/统治者/身份泛称（帝皇、皇帝、大帝、陛下、殿下、君上、国王、帝王、君主、圣女、神子、圣子、少主、公子、少爷、小姐、姑娘），除非与专名构成固定称呼（金袍帝皇、黑袍帝皇、大夏皇帝）；
   - 境界示例跨题材（炼气期、元婴期、半神、天使、序列、魔药、灵根、斗气、神魂）、角色名/组织名/地点名补跨题材示例。
3. **348** 西式译名（名.姓）：
   - `isPlausibleName`：接受 `^[\u4e00-\u9fa5]{2,4}[.·．•][\u4e00-\u9fa5]{2,4}$`（长度上限 10），其它标点仍拒；
   - `mineFrequentStrings`：新增「2–4 汉字 + 分隔符 + 2–4 汉字」滑窗（左右各滑 2–4 字，全汉字）；
   - `discoverMissingCharactersFromFullText`：放行含分隔符的候选（len≤10）；对含分隔符的池内候选单独按「说话/动作动词邻接」给分（不与中文 2–4 字窗口抢通道）。

### 57.2 真实重跑验收（task_my84wtkn_cs2c8vja，《莽荒纪》人设，170 角色）

> 流程：preflight EXIT=0（1390 files / 13493 passed / 3 skipped）→ `app:reload` → 解锁 → 临时 opencode/deepseek-v4.1-flash（结束后已恢复 deepseek-flash，data.json 持久化通过）。
> 任务约 33 分钟（11:17→11:50），期间 `lastProgressAt` 持续刷新（344 onLlmActivity 生效）；`obsidian dev:errors`：`No errors captured.`。

| 项 | 345 轮（176 角色） | **346–348 轮（170 角色）** |
|---|---|---|
| `少炎农` ↔ `少炎公子` | 两条并存 | **`少炎农(706)[少炎公子]`** ✓ |
| `祁小雨` ↔ `青崖小雨` | 两条并存 | **`祁小雨(190)[小雨,青崖小雨]`** ✓ |
| `小青` ↔ `空青蛇` ↔ `空青蛇王` | 三条并存 | **`小青(611)[空青蛇]`** ✓（空青蛇王已并入） |
| `帝皇`(95) 泛称泄漏 | 在名单 | **不在名单** ✓ |
| `厄孔至尊` 独立 | 独立 155 | 独立 155 ✓ |
| `纪宁` 别名 | 6 个（无厄孔至尊） | 7 个（+宁儿，容我陆续评估） |

**残留（下一轮 349+）**：
1. `青青(139)` 仍独立（未并入 小青）——链式对 `青青↔小青` 有 1 句共现（「木子朔、青青：师弟，小青」），走 LLM 被拒；需评估「1 句共现 ≠ 充分证据 → 不应否决链式归并」的阈值；
2. `金钟老祖(28)` / `金钟天仙(22)` / `金钟夭仙(11)` 三条分裂（上一轮为 金钟+金钟天仙+金钟夭仙；再上轮是 金钟 ma el 金钟老祖/天仙/夭仙）；
3. `龙鲸妖王(50)` 在但 `龙鲸(182)` 消失（未作为别名出现在任何角色下）——需核查是否被 verify 剔除（本轮 LLL 判 龙鲸=0.05 泛称/物种）还是合并丢失；
4. `刑天` 本轮又 missing（LLM 抽样波动，第 4 次反复）；
5. `方叔` 被并进 `相柳方(243)`——语义上成立（方叔=相柳方老仆）✓。

### 57.3 新增判据（并入 §5）

208. **别名候选不能只有「差 1–2 字前缀/后缀」和「标记词同句」两条通道**：共享 ≥2 字连续子串、同句共现 ≥2 次且共享 ≥1 字的同名对（少炎农↔少炎公子、祁小雨↔青崖小雨、小青↔空青蛇）两条都不匹配但确为同人；必须补第三通道（只入池，是否同人仍交 LLM）（缺陷 346）。
209. **泛称词要靠 prompt 判据覆盖全部题材**：规则 7 只列 老祖/教主/神王，漏了君权泛称（帝皇/皇帝/大帝/陛下/殿下）；同批混入具体名时 LLM 会放过泛称（0.47）。补君权泛称 + 跨题材境界示例（炼气期/元婴期/半神/天使/序列/魔药）+ 跨题材角色/势力/地点示例（缺陷 347）。
210. **西式译名（名.姓）要在四个环节都放行**：`isPlausibleName`、`mineFrequentStrings` 滑窗、`discoverMissingCharactersFromFullText` 长度/评分、以及 `extractCandidateEvidence` 的扩展窗口；任一环节拒掉都会让长译者名永远进不了候选（缺陷 348）。

## 58. 别名候选通道缺口 + 零证据候选 + 族名/嵌入误杀 + 高频否决复判（缺陷 349–352）

### 58.0 来源（《莽荒纪》人设，缺陷 346–348 验收轮后）

**349 青青↔小青 同人未并入**：`### 小青`(611) 与 `### 青青`(139) 两条并存。
原文：「我叫你小青吧」「行。从今天起，我就叫纪青青」「小青，你当年…」「青青道：…」同一人。
`verifySemanticAliasPairs` 第三通道只认「长度≥3 共享连续子串」或「同句共现≥2 且共享字」——青青/小青都是 2 字、
同句共现只有 1 句（「木子朔、青青：师弟，小青，这龙鲸…」）→ 从没进候选池（探针：候选里只有 `陈进|青青`）。

**350 金钟三条分裂（老祖 28 / 天仙 22 / 夭仙 11）**：三对**经共享子串通道进了候选，但零证据**（无标记句、无同句共现）→
prompt 里只有名字；空证据时 LLM 靠「无原文佐证」判 false 0.4；同批给各自 3 句原文 → true 0.86/0.85/0.96（探针实测）。

**351 龙鲸(232) 消失**：`verifyCharactersWithLLM` 稳定 0.05（3 次一致），判词「种族/血脉名」——原文「龙鲸大妖 125 次」
「龙鲸大 128 次」把它当物种 + `embeddedIn` 提示让模型把它当碎片。但独立句有「龙鲸的头颅忽然整个炸裂」「是龙鲸。」
「龙鲸，我也给你们两条路」= 个体行动/被称呼。「龙鲸出身」是族类用法，但同词兼作个体。

**352 刑天 第 4 次 missing**：单名探针 0.77×3 稳定；510 补发现候选全批时和大量垃圾词同批时才偶发 0.05。
旧行为一次 isCharacter<0.3 即定案（applyVerifyResults 直接采用），无复判。

**宁儿**：尉迟雪对纪宁的称呼，语义正确；`纪宁` 别名含 宁儿，`宁儿` 不在独立条目 ✓。

**用户问「训练」**：仓内无用户纠错回流机制——`CharacterRecognitionModal` 采纳/拒绝只走 `analysisSessionManager.saveSession` 写 `.sessions/`，
不回流到拆解 prompt/语料。本轮列为下一轮独立候选，不混入本轮。

### 58.1 修复

1. **349** `engine/llm-enhancer.ts` `verifySemanticAliasPairs` 第三通道新增 `shortCo`：
   2 字短名 + 同句共现 ≥1 + 共享 ≥1 字 → 入池（仍只候选，判同人仍交 LLM）。
   170 人名册量测只多 7 对（明月|赤明道祖、白叔|白衣姜君、纪九火|纪墨、纪墨|纪留真、九尘|石九、小青|青青、青石|青青）。
2. **350** 同函数：候选对没有任何证据（无标记句、无同句共现）时补「两人**各自**的示例句」（首/中/尾各 1 句，
   与其它对同一份 prompt 与格式，`ownSentenceFor` 用 spans 二分定位）。
   `SEMANTIC_ALIAS_SYSTEM_PROMPT` 判据 8：同号异称/形近异写 = 同一人（金钟老祖/天仙/夭仙 vs 玄机老祖/通合天仙 反例）。
3. **351** `engine/llm-prompts.ts` `buildCharacterVerifyPromptWithEvidence` 规则 11/12：
   - 11：同词既作族名又作个体行动主体 → 判角色（0.8+）；只有全部证据都只作族名才 0.05；
   - 12：`embeddedIn` 提示不能单独作为碎片判据——独立句是人名列举/称呼/说话主体 → 判角色（0.7+）。
   实测（deepseek-v4.1-flash）：龙鲸 0.05→0.85、刑天 0.05→0.9、空青蛇 0.85 过；反例 元神/妖王/真神/老祖 全部 0.05。
4. **352** `verifyCharactersWithLLM` 末段加「高频否决复判」：出现 ≥150 次 **且有 `embeddedIn`（被更长词吞并）、
   独立出现 ≥20** 的候选，首判 <0.3 后单独复判一轮（20/批，与首判同构），复判更高值覆盖首判。
   只对有 embeddedIn 的候选复判（不按总次数无条件）：510 候选里 451 个 ≥150 但 400+ 是混沌/天神/直接这类泛词，
   全量复判会多发 ~55 批；148 个 embeddedIn 命中里含 刑天(617, indep 159←刑天神 448)、龙鲸(232, indep 49←龙鲸大妖 125)。

### 58.2 真实重跑验收（task_mya78sz5_3czsjayj，《莽荒纪》人设，175 角色）

> 流程：preflight EXIT=0（1391 files / 13505 passed / 3 skipped）→ build → `app:reload` → 解锁 → 临时 opencode/deepseek-v4.1-flash
> （结束后已恢复 deepseek-flash，data.json 持久化校验通过）。任务 21:54→22:34 约 40 分钟 completed；`obsidian dev:errors`：No errors captured.；
> dev:console level=error 无记录。

| 项 | 346–348 轮（170 角色） | **349–352 轮（175 角色）** |
|---|---|---|
| `小青` | 611，al=[空青蛇] | **750，al=[空青蛇, 青青, 空青蛇王]** ✓ |
| `青青` | 139 独立 | **并入 小青** ✓ |
| `金钟` | 老祖28/天仙22/夭仙11 三条独立 | **90，al=[金钟老祖, 金钟天仙, 金钟夭仙]** ✓ |
| `龙鲸` | 消失 | **龙鲸大妖 232，al=[龙鲸, 龙鲸妖王]** ✓ |
| `刑天` | missing | **168 独立** ✓ |
| `纪宁` 别名 | 7 个（含 宁儿） | 7 个（含 宁儿）✓（宁儿=尉迟雪对纪宁的称呼）|
| `厄孔至尊` | 独立 155 | 独立（别名无污染）✓ |

**最终 build 复跑（task_mya8ximf_a3ypmjqm，173 角色，22:43→23:12 约 29 分钟 completed）**：

| 项 | 首轮（175） | **最终 build（173）** |
|---|---|---|
| `小青` | 750 al=[空青蛇,青青,空青蛇王] | **750 al=[空青蛇,青青,空青蛇王]** ✓ |
| `龙鲸大妖` | 232 al=[龙鲸,龙鲸妖王] | **232 al=[龙鲸,龙鲸妖王]** ✓ |
| `金钟` | 90 al=[老祖,天仙,夭仙] | **金钟老祖 61 al=[天仙,夭仙] + 金钟 29 独立（法宝名）** ✓ |
| `刑天` | 168 | **168** ✓ |
| `厄孔至尊` | 独立 | 独立 ✓ |

差异说明：两轮 小青/龙鲸大妖/刑天 一致；金钟组主名两轮不同（175 轮 金钟 90 主名 / 173 轮 金钟老祖 61 主名）——属 LLM 抽样波动（两轮三个别名合并都成功；金钟 29 次独立是法宝名被 LLM 判为非人）。

### 58.3 下一轮候选（353+）

1. **用户纠错回流（用户问「训练」）**：`CharacterRecognitionModal` 采纳/拒绝只写 `.sessions/`，不回流到拆解 prompt/语料。
   可选设计：拆解时读取同书 `.sessions` 的 adopted/rejected 列表，作为「用户已确认/已否决」提示注入 verify prompt（不改变 LLM 判定权），
   或做成设置项「启用我的纠错记录」。待用户确认是否要做、做成什么粒度。
2. **主名选择**：龙鲸大妖(232) 被选为主名、龙鲸妖王(50) 并入其下——独立次数多者为主名的口径正确；
   但 龙鲸妖王 原文是「王」，是否期望主名是 龙鲸妖王 需用户确认（当前规则：独立次数多者为主名）。
3. **金钟 90 主名**：金钟(90) > 金钟老祖(28) → 主名 金钟；`金钟` 同时也是法宝名（镇族之宝金钟）——verify 判它是人。
   主名 金钟 vs 金钟老祖 是否期望，需确认；按当前口径（独立次数多者为主名）是对的。
4. `白叔` 别名多出「白发男子」（`白叔` al=[白水泽, 白发男子]）——描述性修饰被 LLM 判作别名，待下一轮复核。
5. 本轮 175 角色 vs 上一轮 170：新增 龙鲸大妖/金钟/空青蛇王 等回归，少 2（`雪羽` 0.05 拒绝、`白毛狐狸` 0.05、`高冠侍者` 0.05 本轮仍拒）。

### 58.4 新增判据（并入 §5）

211. **2 字短名的同句共现通道不能要求共现 ≥2**：青青↔小青 全文只有 1 句同叫两人；第三通道对 2 字短名放宽为「共现≥1 + 共享字」仍只入池（缺陷 349）。
212. **语义别名候选对不能零证据送审**：空证据时 LLM 靠「无原文佐证」判 false（0.4）；零证据对必须补两人各自原文例句（缺陷 350）。
213. **`embeddedIn` 不能单独判碎片**：独立句是人名列举/说话主体（刑天）、同词兼作族名与个体（龙鲸）都必须判角色（缺陷 351）。
214. **高频候选被否后不能一次定案**：只对「≥150 次 + 有 embeddedIn + 独立≥20」的候选单独复判一轮，避免泛词全量复判拖慢任务（缺陷 352）。

## 59. 题材语料库 + 题材识别接入拆解链路 + worldbuilding 语料召回（缺陷 353–355）

> 用户指出方向问题：前 300+ 轮多在修「拆解数据」，没做「拆解功能准确度」的结构性优化；
> 并要求按题材建语料库（西幻的泰坦/巨龙/地精/哥布林/精灵/食人魔…，巨龙分五色龙/金属龙/宝石龙/元素龙/魔龙；
> 东方玄幻的境界阶梯；等），改造现有代码与资料数据库，让各题材分析有据可依。
> 用户同时确认：`白发男子`（白叔=白水泽的外貌描写）**是对的，不要把维度定死板** → 撤销 352 轮遗留的「待复核」。
>
> 诊断（现状）：
> 1. 拆解链路**从未识别题材**：`initDeconstructors()` / `DeconstructionWorkerManager` / worker 构造 8 个拆解器只传
>    `vectorEnhancer`，`genreId` 默认 `xuanhuan_xianxia`（`CharacterDeconstructor` L623、`ForeshadowDeconstructor` L1309）；
>    `ForeshadowDeconstructor.genreConfig` 恒 undefined、`genreForeshadowKeywords` 恒空；
> 2. `GenreDetector.detect` 实测：莽荒纪→cultivation ✓，**诡秘之主→urban✗、雪中悍刀行→generic✗、完美世界→generic✗**；
>    原因：只取前 5000 字（序章/感言/梦境）+ 10 套 preset 每套仅 ~11 个 signal；
> 3. worldbuilding 召回全靠 `WORLDBUILDING_KEYWORDS`（mountain/river/city/家族…泛地貌词）；
>    实测《莽荒纪》无 LLM 91 条大半是「山脉/河流/池塘/岛屿/家族」，**紫府/万象/元神/返虚**一个都没有；
> 4. 仓内**没有**「西幻种族树 / 修仙境界阶梯 / 诡秘序列途径」这样的结构化题材数据库。
>
> ### 59.1 修复
>
> **353 题材语料库** `engine/genre/genre-corpus/`：
> - `corpus-types.ts`：`GenreCorpus { genreId, displayName, version, races[], powerTiers[], factions[], artifacts[], techniques[], detectorSignals[] }`，
>   `GenreCorpusEntry { name, parent?, order?, aliases?, note? }`（树形：五色龙 parent=巨龙；境界 order 升序）。
> - 4 套语料 JSON：
>   - `cultivation.corpus.json`：修仙境界阶梯（炼气期→筑基期→…→飞升 / 先天→紫府→万象→元神→返虚→地仙→天仙→真仙→道祖→世界神→混沌仙人→永恒帝君，
>     另含斗气体系/武道体系两套）+ 种族/势力/器物/功法。
>   - `fantasy.corpus.json`：西幻种族树（巨龙→五色龙[红/蓝/绿/黑/白] / 金属龙[金/银/铜/青铜] / 宝石龙 / 元素龙 / 魔龙；
>     泰坦/精灵/矮人/地精/哥布林/食人魔/兽人/半兽人/半身人/侏儒/亡灵/恶魔/天使/吸血鬼/狼人/树精/蜥蜴人/鱼人/蛇人…）
>     + 魔法师阶梯 + 骑士阶梯 + 神术阶梯 + 势力/器物/功法。
>   - `mystery_occult.corpus.json`：诡秘/克苏鲁（序列 9→0、魔药、非凡者、半神、天使、真神、邪神、封印物、占卜、塔罗、值夜者…）。
>   - `wuxia.corpus.json`：武侠（三流/二流/一流/先天/宗师/大宗师/武圣/武神、内功/轻功/剑法/暗器、门派/镖局/帮会/魔教…）。
> - `genre-corpus-registry.ts`：`GenreCorpusRegistry`（单例：`getCorpus` / `listTerms` / `listAllNames` / `listSignalWords` /
>   `listGenreIds` / `registerCorpus`），`buildGenreCorpusReference(genreId)`（给 LLM prompt 的「题材语料参照」摘要），
>   `normalizeGenreIdToCorpus`（两套 id 互认：xuanhuan_xianxia↔cultivation、qihuan_xifang↔fantasy、xuanyi_tuili↔mystery_occult）。
> - `engine/genre/genre-presets/mystery_occult.genre.json` 新增 preset 并注册到 `GenreConfigRegistry`。
>
> **354 题材识别接入拆解链路**：
> - `GenreDetector.detect`：① 新增 `sampleForGenreDetection` —— 长文按全文**均匀取 5 段 × 1000 字**
>   （旧：只取前 5000 字，实测被作者感言/开篇梦境误导）；② 识别信号并入题材语料的种族/境界/势力/器物名词
>   （只用本体名词、长度≥2；单字别名如「龙/人」不做信号，避免在任何中文书里高频误命中）；
>   ③ 语料有而 registry 无 config 的题材（如 mystery_occult）也单独计分。
>   实测（整本书，后 3 本用 GBK 解码）：莽荒纪→cultivation 0.84、诡秘之主→mystery_occult 0.57、
>   雪中悍刀行→wuxia 0.56、完美世界→cultivation 0.63。
> - `BreakdownTask.genreId`（新字段）；`runTask` 开头 `new GenreDetector().detect(preprocessedText.cleaned)` 一次，
>   写 `task.genreId`（为 generic 时回退 book.primaryGenre），`applyGenreToDeconstructors(genreId)`：
>   `characterDeconstructor.setGenreId` / `foreshadowDeconstructor.setGenreId` / `techniqueDeconstructor.setGenreId` +
>   `workerManager.setCurrentGenreId`。
> - `CharacterDeconstructor.setGenreId`：检测器 id → 知识库 id 映射（`GENRE_TO_KB_ID`），命中 `knowledgeBase.getGenre`
>   后替换 `genreConfig`（人设标签/能力/背景不再一律按修仙过滤）。
> - `ForeshadowDeconstructor.setGenreId`：覆盖 `genreId`（旧恒 `xuanhuan_xianxia`）。
> - Worker 链路：`DeconstructInput.genreId`（worker 载荷下发）→ `ensureDeconstructors(antiAiWords, genreId)` →
>   `applyGenreIfChanged`（构造实例后注入，避免首次构造时机错位）；`DeconstructionWorkerManager.setCurrentGenreId` +
>   `executeTask` 载荷带 `genreId`。
>
> **355 worldbuilding 召回接题材语料 + prompt 参照**：
> - `ForeshadowDeconstructor.collectCorpusCandidates(paragraphs)`：按 `this.genreId` 取语料 5 张子表名词在文中找命中，
>   映射 worldbuilding 类别（race→race、powerTier/technique→magic_system、faction→organization、artifact→technology），
>   并入 `collectKeywordCandidates`（去重、只召回，去留仍由 LLM 判）。
> - `applyWorldbuildingLLMVerdicts` → `classifyWorldbuildingWithLLM(items, genreReference)`（`buildGenreCorpusReference(this.genreId)`），
>   `buildWorldbuildingClassifyPrompt(items, genreReference?)` 注入「题材语料参照」段；
>   `worldbuildingClassifyCache` 键含 `genre=${genreReference}`（防不同题材缓存串味）。
>
> ### 59.2 真实运行时验收
>
> - `preflight EXIT=0`（1392 files / 13522 passed / 3 skipped）；新单测 `tests/unit/engine/ar77-genre-corpus-353-355.test.ts` 15 条；
>   `genre-detector.test.ts` 抽样断言更新（均匀 5 段）。
> - 真实任务 `task_myaf9zot_6quacjkm`（《莽荒纪》foreshadow 维度，临时 opencode/deepseek-v4.1-flash，结束后已恢复 deepseek-flash，
>   data.json 持久化校验通过；`obsidian dev:errors`：No errors captured.；dev:console level=error 无记录）：
>   - `task.genreId === "cultivation"`（调度器自动识别写入）✓
>   - `伏笔库.md` 世界观设定：**25 条 → 30 条**，覆盖度 **62 → 72**；新增 `道祖`、`永恒帝君`、`遁术`、`洞府`、`学宫`
>     （来自修仙题材语料，旧关键词表没有）✓
>   - 无 LLM 直跑同函数：莽荒纪 116 条、含 `紫府/万象/元神/返虚` ✓；诡秘之主 136 条、含 `非凡者/魔药/占卜/灵视/序列途径/封印物`、
>     种族出现 `邪神/天使/灵体/凡人` ✓（对照：同文本 setGenreId('fantasy') 不含 紫府）。
>   - LLM 归类探针（带/不带语料参照对比）：巨龙 race 0.95、哥布林 race 0.95、序列 magic_system 0.9、魔药 0.85、覆灭 other 0.9 —
>     LLM 本身能分类，语料参照主要价值在**召回**（把紫府/万象/道祖/永恒帝君/遁术/洞府/学宫/序列/魔药/非凡者等送入候选）。
>
> ### 59.3 下一轮候选（356+）
>
> 1. **题材语料扩充**：现有 4 套（cultivation/fantasy/mystery_occult/wuxia）；其余 preset（scifi/urban/history/military/romance/mystery）
>    尚无语料，可照同一 schema 补充；用户可编辑覆盖（vault JSON）可作为后续。
> 2. **worldbuilding 无 LLM 兜底仍直出泛词**（山脉/河流/池塘/当年/那时/覆灭）——有 LLM 时会判 other，无 LLM 时是旧行为，保持兼容；
>    要彻底改善可让无 LLM 时也过滤「地貌泛词」，但会改变旧行为（需用户拍板）。
> 3. **角色 verify prompt 的题材参照**（把语料里的种族名/境界名作为「不是人名」的参照注入）尚未做——本轮只做了 worldbuilding；
>    verify prompt 本身已有「境界/功法/物品名」规则，语料参照可减少跨题材误判（如西幻 巨龙/精灵 被当人名）。
> 4. 用户确认：`白发男子` = 白叔（白水泽）的外貌描写，**正确**，不作缺陷；「不要用名单把维度定死板」。
> 5. `GenreDetector.detectWithLLM` 仍未接入调度器（arm 降级时仅纯统计；完美世界/武动乾坤 的 GBK 文件读成 UTF-8 乱码 → generic，
>    是 data 读取问题不是识别算法问题）。
>
> ### 59.4 新增判据（并入 §5）
>
> 215. **题材是「拆解准确度」的前置维度**：8 个拆解器不得各自默认 `xuanhuan_xianxia`；任务级识别一次 genreId，
>      经 `BreakdownTask.genreId` → `setGenreId` → 工人载荷下发，character 人设标签/foreshadow 召回才不按修仙一条路跑到黑（缺陷 354）。
> 216. **题材识别抽样不能只取前 5000 字**：序章/作者感言/梦境段会把整本西幻认成都市或 generic；改全文均匀 5 段 × 1000 字（缺陷 354）。
> 217. **题材语料是「结构化名词体系」不是「判断表」**：races/powerTiers 只用于**召回**（worldbuilding 候选）与 **prompt 参照**，
>      去留与归类仍由 LLM 判定；语料本身照题材分文件、可扩展（缺陷 353/355）。
> 218. **两套 genreId 必须互认**：检测器（cultivation/fantasy）与知识库（xuanhuan_xianxia/qihuan_xifang）指同一题材，
>      语料访问与 `setGenreId` 都经 `normalizeGenreIdToCorpus` / `GENRE_TO_KB_ID` 归一（缺陷 354）。
> 219. **别用名单把维度定死板**：用户确认「白发男子=白叔的外貌描写」正确、不是误并——描述性修饰在证据充分时可作别名/定性，
>      不要为它加「描述词一律拒绝」的硬规则（用户 2026-12-31 反馈）。

## 60. 题材语料补全 + 语料自我迭代（学习层）+ verify 题材参照 + LLM 兜底（缺陷 356–359）

> 用户方向：**按推荐项继续打磨、不要停留表面**；中文语义分析需要「自我迭代的程序」，
> 网文与时俱进，语料库要往 AGI 靠拢（不是单一死板代码，而是不断迭代）；
> 获取信息的渠道要核验；小说本质是梦想的实现/天马行空的想象力 → 基于此迭代插件功能与创作工具。
>
> 本轮落地：356 语料补全 10 题材；357 语料**自我迭代**（学习层 + 用户层 + LLM 策展 + 溯源）；
> 358 角色 verify prompt 注入题材语料参照；359 `detectWithLLM` 接入调度器（统计 generic 时 LLM 兜底）。
>
> ### 60.1 修复
>
> **356 题材语料补全** `engine/genre/genre-corpus/`：新增 6 套 JSON（`scifi` / `urban` / `history` /
> `military` / `romance` / `mystery`），与既有 4 套（cultivation / fantasy / mystery_occult / wuxia）
> 共 **10 套**，每套含 races / powerTiers / factions / artifacts / techniques + detectorSignals。
> 例：scifi 机甲/星舰/外星人/曲率引擎/虫洞；urban 总裁/商战/豪门/董事长；history 皇帝/宰相/科举/圣旨；
> military 元帅/军团/战术/导弹；romance 告白/甜宠/情书/结婚；mystery 侦探/嫌疑人/凶手/证据。
>
> **357 题材语料自我迭代**（`engine/genre/genre-corpus/genre-corpus-learner.ts`）：
> - **三层合并**：内置种子（builtin）< 学习层（learned，LLM 策展）< 用户层（user，手改）——
>   `mergeCorpusWithOverrides(builtin, learned, user)`；`GenreCorpusRegistry.setOverrides()` +
>   `getCorpus` 自动并入（`getLearnedOverrides`/`getUserOverrides` 可取快照）。
> - **学习链路**：`foreshadow` 维度完成后 → `learnGenreCorpusFromWorldbuilding`（调度器）：
>   取 `result.worldbuilding.entries` → 类别映射 5 类（`mapWorldbuildingCategoryToCorpusKind`：
>   race→race、magic_system→powerTier、organization→faction、technology→artifact）→
>   去内置已有 → `llmEnhancer.curateGenreCorpusWithLLM`（LLM 策展「是否值得进该题材通用语料」）→
>   置信度 ≥ 0.7（`CORPUS_LEARN_MIN_CONFIDENCE`）→ `filterLearnableCandidates`（去重/长度 2–8/内置已有跳过）→
>   `mergeLearnedIntoOverrides` → 写 vault `写作知识库/_config/genre-corpus-overrides.json` →
>   `GenreCorpusRegistry.setOverrides` 立即生效。
> - **溯源**：每条 learned 条目带 `source:'learned'`、`fromBook`（书名）、`count`（原文次数）、`learnedAt`。
> - **持久化**：`loadCorpusOverrides` / `saveCorpusOverrides`（坏 JSON → 空覆盖不抛，读失败不覆盖磁盘）；
>   启动期 `_runStartupMaintenance` 加载覆盖层（不阻塞启动）。
> - **策展 prompt** `buildGenreCorpusCuratePrompt`（`engine/llm-prompts.ts`）：
>   5 类 kind 定义 + 判 other 六条（本书专有名词 / 泛词动词 / **上位泛称**（境界/修炼/法术/兵器/功法/神通/法宝/宗门/家族/丹药/阵法）/
>   人物姓名 / 普通名词 / 不确定）。
> - **收紧过程（真实探针）**：初版策展 prompt 学到「境界/修炼/法术/兵器/巨人/凶兽」等泛词 →
>   补「上位泛称判 other」后重探：`境界 other 0.9`、`法术 other 0.9`、`修炼 other 0.95`、`兵器 other 0.9`；
>   `紫府 powerTier 0.9`、`万象 powerTier 0.72`、`道祖 powerTier 0.85`、`遁术 technique 0.85` 保留。
>
> **358 角色 verify 题材参照**：
> - `LLMEnhancerOptions.genreReference?: string`；`LLMEnhancer.setGenreReference(ref)`；
>   `verifyCharactersWithLLM` 三处 `buildCharacterVerifyPromptWithEvidence(..., this.options.genreReference)`
>   与 verify cache key 含 `genre=`（防不同题材串缓存）。
> - `buildCharacterVerifyPromptWithEvidence(evidence, genreReference?)`：有参照时 systemPrompt 末尾
>   注入「## 题材语料参照（AR77 缺陷 358）… 上面「题材语料」里的种族/境界/势力/器物/功法名词**不是人名**」。
> - 调度器 `applyGenreToDeconstructors` 同步 `enhancer.setGenreReference(buildGenreCorpusReference(genreId))`；
>   分块路径临时 enhancer 构造时也带 `genreReference`。
>
> **359 detectWithLLM 接入调度器**：`runTask` 题材识别——`detect` 返回 generic 时，若 LLM 增强开启
> 且有 caller/model → `detector.detectWithLLM(cleaned, llmCaller, { llmModel })` 兜底（旧实现只在单测里活着）；
> 失败/无 caller 保持 generic，再回退 `book.primaryGenre`。
>
> ### 60.2 真实运行时验收
>
> - `preflight EXIT=0`（1393 files / 13540 passed / 3 skipped）；新单测
>   `tests/unit/engine/ar77-genre-corpus-356-359.test.ts` 18 条 + 更新 `ar77-genre-corpus-353-355.test.ts`。
> - 真实任务 `task_myam94yw_45r4kr5h`（《莽荒纪》foreshadow，临时 opencode/deepseek-v4.1-flash，已恢复 deepseek-flash）：
>   - `task.genreId = cultivation` ✓；`genre-corpus-overrides.json` 首次生成（learned 6 条：巨人/凶兽/境界/兵器/法术/修炼）→
>     **暴露泛词入库问题** → 收紧策展 prompt（上位泛称判 other）；
> - 真实任务 `task_myamkqz5_cyup1vkd`（同书 foreshadow，收紧后）：覆盖层 learned 仅剩
>   `races: 巨人(42), 凶兽(2)`（`境界/法术/修炼/兵器` 已被 LLM 判 other 拒收）✓
> - 探针（重载后的共享 enhancer）：`applyGenreToDeconstructors('fantasy')` → `genreReference` 长度 245 字（含 巨龙/五色龙/魔法学徒…）；
>   `verifyCharactersWithLLM` 捕获 systemPrompt 含「题材语料参照」+「巨龙」；候选 `巨龙` 判 0.05 ✓
> - `obsidian dev:errors`：No errors captured.；dev:console level=error 无记录。
>
> ### 60.3 下一轮候选（360+）
>
> 1. **用户层（user）编辑入口**：目前 `user` 覆盖层只能手改 JSON；可做设置页/命令「编辑题材语料」UI（增删改词条，写 user 层）。
> 2. **学习节流/复评**：目前每次 foreshadow 都调 LLM 策展（top 40）；可加「同一题材每 N 小时/每本书只学一次」或缓存（enhancer 已有 curate 缓存）。
> 3. **其他维度接入题材参照**：worldbuilding 已接（355）、verify 已接（358）；alias/semantic 别名判定、关系类型、性格复核等 prompt 尚未注入题材参照。
> 4. **语料质量看板**：已学条目可展示来源/次数/置信，支持一键撤销（删除 learned 条目）。
> 5. **跨书验证**：用《诡秘之主》文本验证 356–358（mystery_occult 语料 + verify 对 序列/魔药 判非人名）。
>
> ### 60.4 新增判据（并入 §5）
>
> 220. **题材语料不能只靠内置种子**：网文在变（新境界/新种族/新流派），必须能从拆解结果里**自我迭代**——
>      内置 < learned（LLM 策展）< user（手改）三层合并，条目带 source/fromBook/count 可溯源（缺陷 357）。
> 221. **语料学习是「策展」不是「照单全收」**：worldbuilding 条目≠题材语料；必须经 LLM 判「跨书通用」，
>      并明确拒「上位泛称」（境界/修炼/法术/兵器/功法/神通/法宝/宗门/家族/丹药/阵法）与「本书专名」（缺陷 357）。
> 222. **题材参照要进 verify prompt**：只给 worldbuilding 召回不够——角色校验 prompt 也要带「语料里的种族/境界/势力/器物
>      名词不是人名」的提示，防 巨龙/精灵/紫府/万象 被当成人名放行（缺陷 358）。
> 223. **纯统计题材识别 generic 时要 LLM 兜底**：`detectWithLLM` 不能只活在单测里；有 LLM 增强时在调度器 runTask
>      调用（失败保持 generic，不阻断）（缺陷 359）。

> ### 61. 题材语料三层可维护化 + 学习节流 + 四维题材参照（缺陷 360–363）
>
> 承接 §60.3 的 5 项候选，本轮全部落地：
> 360 用户层（user）编辑入口 + 语料质量看板（弹窗 + 命令）；361 学习节流（同题材 12h 内不重复调 LLM 策展）；
> 362 其他维度接入题材参照（alias / relation / gender / personality 四个 prompt + 缓存键）；
> 363 诡秘之主跨书验证（mystery_occult 语料 + 参照注入 + verify 术语 0.05）。
>
> ### 61.1 修复
>
> **360 用户层编辑入口 + 质量看板**：
> - 新弹窗 `ui/genre-corpus-modal.ts`（`GenreCorpusModal`）：
>   题材下拉（10 套）→ 统计行（已学 N 条 / 用户 M 条 / 上次学习时间）→ 「新增用户词条」行
>   （名字输入 + 5 类下拉 + 添加按钮）→ 5 张子表（种族/境界/势力/器物/功法）逐条列出，
>   每条带来源徽章 `[内置]` / `[学习]`（附 `（书名·次数）`）/ `[用户]`；
>   - learned 条目带「撤销」按钮 → `undoLearnedCorpusEntry` 写回 learned 层；
>   - user 条目带「删除」按钮 → `applyUserCorpusEdit(op:'remove')`；
>   - 保存走 `saveCorpusOverrides` 写 vault `写作知识库/_config/genre-corpus-overrides.json`，
>     并同步 `GenreCorpusRegistry.setOverrides`（立即生效）。
> - 新命令 `novel-writer-genre-corpus`（`CommandIds.GENRE_CORPUS`）：`shared/command-ids.ts` →
>   `core/command-registry.ts`（COMMAND_DEFINITIONS + uiCommandIds + addCommand）→
>   `ui/command-ui-executor.ts` case（动态 import 弹窗）；i18n 中英 32 键（`knowledgebase.genreCorpus.*` + `commands.GenreCorpus`）。
> - 学习器新增 `applyUserCorpusEdit`（add/remove，同名覆盖，不修改入参）与 `undoLearnedCorpusEntry`（只删目标词条）。
>
> **361 学习节流**：
> - `GenreCorpusOverridesFile.lastLearnedAt?: Record<string, number>`（旧文件缺字段 → 读成空映射，向后兼容）；
> - `CORPUS_LEARN_THROTTLE_MS = 12h`；`isCorpusLearnThrottled(lastLearnedAt, genreId, now?)`（窗口内 true；
>   非法/缺失/≤0 → false）；`markCorpusLearned(lastLearnedAt, genreId, now?)`（返回新映射）。
> - 调度器 `learnGenreCorpusFromWorldbuilding`：先 `loadCorpusOverrides` → 节流窗口内直接 return（不调 LLM）；
>   学习成功写回时一并写 `lastLearnedAt[genreId] = now`。
>
> **362 四维接入题材参照**：
> - `engine/llm-prompts.ts` 四个 builder 增加可选 `genreReference?`，有值时 systemPrompt 注入
>   「## 题材语料参照（AR77 缺陷 362）… 种族/境界/势力/器物/功法名词是题材设定术语，不是人物名」：
>   `buildAliasPairPrompt` / `buildRelationTypePrompt` / `buildGenderVerifyPrompt` / `buildCharacterPersonalityPrompt`；
> - `engine/llm-enhancer.ts` 四处调用改传 `this.options.genreReference`；gender / persona / relation / aliasPair
>   四个缓存键追加 `::genre=${this.options.genreReference ?? ''}`（防跨题材串缓存）。
>
> **363 诡秘之主跨书验证**：
> - 离线探针（`tmp/t363-crossbook.ts`，读 `指纹资料库/诡秘之主.txt` 前 30 万字）：
>   `GenreDetector.detect` → `mystery_occult` 0.525；worldbuilding 136 条含 魔药/非凡者/封印物/占卜/仪式/通灵/灵视；
>   `buildGenreCorpusReference('mystery_occult')` 含 序列/魔药/非凡者/封印物。
> - 真实 LLM 探针（临时 opencode/deepseek-v4.1-flash，已恢复 deepseek-flash）：
>   带 mystery_occult 参照的 `verifyCharactersWithLLM` → 克莱恩 0.794（人名保留）；
>   序列 / 魔药 / 非凡者 / 封印物 全部 0.05（题材术语被拒）。
> - 语料补强：`mystery_occult.corpus.json` detectorSignals 补 诡秘/序列途径/非凡特性/灵性/魔药材料（去重后仍 < 60 条）。
>
> ### 61.2 真实运行时验收
>
> - `preflight EXIT=0`（1394 files / 13563 passed / 3 skipped）；新单测
>   `tests/unit/engine/ar77-genre-corpus-360-363.test.ts` 23 条（节流 7 + 用户层/弹窗 9 + 四维 prompt 5 + 跨书语料 3）。
> - 命令注册：`app.commands.commands` 含 `novel-writer-ai:novel-writer-genre-corpus` ✓
> - 真实弹窗（`app.commands.executeCommandById` → 真实 DOM）：`.nw-genre-corpus-modal` 渲染 87 行 / 87 徽章；
>   输入「龙裔」+ 点「添加」→ 覆盖层 JSON 出现 `user.cultivation.races:[{name:'龙裔',source:'user'}]`，
>   界面显示「用户 1 条」+ `[用户]` 徽章；点 learned 条目「凶兽」的「撤销」→ 该条消失、统计「已学 1 条」；
>   点「龙裔」的「删除」→ 用户条数归 0、文件恢复。测试后覆盖层已还原为验收前快照（learned: 巨人/凶兽）。
> - 节流探针（`tmp/t361-throttle-probe.js`，真实调度器 + 假 curate 计数）：
>   窗口内（lastLearnedAt=now）→ curate 调用 0 次；清空 lastLearnedAt → curate 调用 1 次；
>   写回后 `lastLearnedAt.cultivation > 0` ✓；探针结束还原原覆盖层 ✓。
> - 362 prompt 探针（`tmp/t362-prompt-probe.js`，重载后 enhancer）：
>   alias/gender/persona/relation 四个调用捕获的 systemPrompt 均含「题材语料参照」+ 参照词「紫府」；
>   `setGenreReference(undefined)` 后不再注入 ✓。
> - `applyGenreToDeconstructors('mystery_occult')` → genreReference 185 字含「序列」；
>   切回 cultivation → 含「紫府」✓。
> - `obsidian dev:errors`：No errors captured.；`dev:console level=error` 无记录；data.json model=deepseek-flash、provider=null ✓。
>
> ### 61.3 残余 / 下一轮候选
>
> 1. **节流粒度**：当前按「题材」12h（跨书共享）；若想「每本书每题材各学一次」，需把 lastLearnedAt 键扩成 `genreId::bookId`。
> 2. **语料质量看板**：已能看来源/次数/撤销；尚无「按置信度排序 / 搜索 / 一键导出」。
> 3. **序列 一词在 worldbuilding 召回未命中**：语料 powerTiers 里是「序列 9…序列 0」（带空格），
>    纯子串召回「序列」不命中；detectorSignals 已含「序列」故题材识别/参照均正常，召回侧可后续补「父名/词根」通道。
> 4. **alias/relation 的语义别名路径**（`verifySemanticAliasPairs` / `verifyChainedAliasPairs`）尚未注入题材参照，
>    目前只覆盖字面 aliasPair 通道。
>
> ### 61.4 新增判据（并入 §5）
>
> 224. **语料三层必须「看得见、改得了、撤得掉」**：内置/学习/用户三层不能只写 JSON 文档——要有 UI 入口
>      （命令 → 弹窗）标来源徽章、支持新增 user 词条与一键撤销 learned 词条（缺陷 360）。
> 225. **语料学习要节流**：同一题材短时间反复拆解不得重复调 LLM 策展；lastLearnedAt 持久化、窗口内直接跳过（缺陷 361）。
> 226. **题材参照要覆盖全部 LLM 判定维度**：不止 verify——alias/relation/gender/personality 的 prompt 也要注入，
>      且缓存键必须带 genre（防跨题材串缓存）（缺陷 362）。
> 227. **新题材语料必须跨书验证**：除《莽荒纪》外，用《诡秘之主》验证 mystery_occult：识别/召回/参照/术语 0.05 全链路（缺陷 363）。

> ### 62. 每本书每题材各学一次 + 多信号准入 + 全仓功能完成度盘点与缺陷摸排（2027-01-01，缺陷 364–372）
>
> 用户指示：① 学习节流必须是「每本书每题材各学一次」，**不能使用单一置信度数据来决定创作**；
> ② 扩大修改范围，梳理整个插件功能完成度，用 obsidian CLI / computer-use / visualize 做实际调用测试；
> ③ 摸排此前完成的多个程序是否存在细微 bug 与大逻辑错误；有更好方案应落实，不靠猜测。
>
> 本轮：学习节流键改 `genreId::bookId`（缺陷 364）；语料学习准入改多信号（缺陷 365）；
> 补齐语义/链式别名两条通道的题材参照（缺陷 366）；修 `mergeCorpusWithOverrides` 原地改内置语料（缺陷 367）；
> 修 foreshadow/technique 题材命名空间混用（缺陷 368）；只读模式 4 条写命令绕过（缺陷 369）；
> 卸载漏摘 3 个视图（缺陷 370）；题材弹窗无 nw-scope/CSS、设置页 legacy tab 分组错、
> POPULATE_SETTING_LIB 用错内部 id（缺陷 371）；全插件功能完成度盘点（缺陷 372）。
>
> ### 62.1 修复
>
> **364 每本书每题材各学一次**（`engine/genre/genre-corpus/genre-corpus-learner.ts` + `engine/deconstruction-scheduler.ts`）：
> - `buildCorpusLearnKey(genreId, bookId?)` → `genreId::bookId`（无 bookId 退回旧键 `genreId` 兼容旧文件）；
> - `isCorpusLearnThrottled(lastLearnedAt, genreId, now?, bookId?)` / `markCorpusLearned(..., bookId?)`；
> - 调度器 `learnGenreCorpusFromWorldbuilding` 用 `task.bookId` 作为 bookKey，日志带书名/id；
> - 看板（`ui/genre-corpus-modal.ts`）统计行「上次学习」改成取该题材所有 `genreId::*` 键的最大值；
> - 旧覆盖层只有 `genreId` 键时不再阻塞新书（不同书互不阻塞）。
>
> **365 多信号准入（弃单一置信度）**（`genre-corpus-learner.ts` + `foreshadow-deconstructor.ts` + 调度器）：
> - `scoreLearnCandidate(c)`：四路信号加权 —— LLM 置信度 ×0.40 + 频次（`log10(1+count)/2`）×0.25
>   + 跨章覆盖（`chapters/min(total,20)`）×0.20 + 来源（keyword 1.0 / mined 0.5）×0.15；
> - `admitLearnCandidate(c)`：`confidence >= CORPUS_LEARN_HARD_FLOOR(0.45)` 且 `score >= CORPUS_LEARN_ADMIT_SCORE(0.62)`；
> - `filterLearnableCandidates` 不再用单一 `confidence >= 0.7` 判决；旧导出 `CORPUS_LEARN_MIN_CONFIDENCE` 保留兼容；
> - `WorldbuildingEntry` 新增 `source?: 'keyword' | 'mined'`（`buildWorldbuildingEntry` 透传召回来源），
>   调度器再取 `chapters.length`（20 等分章节段）作为跨章覆盖信号传入；
> - 效果：高置信但「只出现 1 次+挖掘」的词不再入库；中等置信但「高频+跨章+语料召回」的词可以入库。
>
> **366 语义别名 / 链式别名补齐题材参照**（`engine/llm-enhancer.ts`）：
> - `verifySemanticAliasPairs` 与 `verifyChainedAliasPairs` 的 systemPrompt 追加「## 题材语料参照（AR77 缺陷 362）」
>   段（措辞与四维一致：题材设定术语不是人物名），两个缓存键补 `::genre=`。
>
> **367 `mergeCorpusWithOverrides` 原地改内置语料（真实 bug）**：
> - 旧实现只浅拷贝数组，`Object.assign(prev, e)` 把 learned/user 的 source/fromBook 写进内置条目对象；
>   之后所有 `getCorpus()`（甚至 `resetInstance()` 后）都把内置词当成「学到的」。现在逐条深拷贝条目对象。
>
> **368 题材命名空间混用 / setGenreId 缺失（真实 bug）**：
> - `ForeshadowDeconstructor.setGenreId` 只改 id，不注入 genreConfig/foreshadowTypes → 补从 `GenreConfigRegistry`
>   取框架 preset 并设 `genreForeshadowKeywords`；`genreTypeWeights` 只认 KB id，补全套检测器 id 键；
> - `TechniqueDeconstructor` 没有 `setGenreId`（调度器/worker 的 `typeof t.setGenreId === 'function'` 静默跳过）→
>   新增 `setGenreId/getGenreId`，设置 `frameworkGenreConfig` 并重建技巧库；`resolveGenreFromText` 尊重显式注入。
>
> **369 只读模式被 4 条写命令绕过（真实 bug，审计 P0）**（`shared/action-contract.ts`）：
> - `prune-sessions`（'session' 命中 READ_TOKENS）、`genre-corpus`、`mcp-manager`、`add-fanfic` 实际写盘/改设置但被判 read；
>   显式 `ACTION_KIND_OVERRIDES` 覆盖为 admin（`blockAdmin:true` 下被拦）。
>
> **370 卸载漏摘 3 个主视图**（`main.ts`）：`detachPluginLeaves` 补 `MEMORY_GRAPH_VIEW_TYPE`、
> `PLANNING_CANVAS_VIEW_TYPE`、`VIEW_TYPE_READER_PREVIEW`（注册 10 个只摘了 7 个）。
>
> **371 其他细节 bug**：
> - `ui/genre-corpus-modal.ts`：补 `modalEl.addClass('nw-scope','nw-modal')`（旧实现只在 contentEl 挂私有类 →
>   弹窗 560px 默认宽度、无 nw-modal 样式）；新增 `styles-src/49-genre-corpus.css`（此前 nw-genre-corpus-* 全仓无 CSS）；
> - `ui/settings-tab.ts`：`openTab` 用已解析的 resolvedId 找分组（旧实现拿 legacy id → 高亮落错分组）；
> - `core/command-registry.ts`：`POPULATE_SETTING_LIB` 命令面板的 checkCallback 改用自身 id（旧实现误用
>   `POPULATE_SETTING_LIB_INTERNAL`）。
>
> ### 62.2 全插件功能完成度盘点（缺陷 372，详见 `docs/audits/2027-01-01-feature-completeness.md`）
>
> - 命令：`COMMAND_DEFINITIONS` 108 条 ↔ `CommandIds` 108 个 ↔ `InternalRegistry` 注册 108 个完全一致；
>   命令面板 `addCommand` 105 条（3 条 internalOnly）；executor switch 93 个 case 覆盖 77+9 UI 委托，
>   另有 15 条 core 直连有执行体——**无「有定义无执行体」/「有执行体无定义」**；
> - 视图：`main.ts` 注册 10 个 + FloatWorkspaceManager 2 个浮窗，全部有命令/入口可达；
> - 弹窗：ui/ 下 88 个 `*-modal.ts`，除 1 个（fingerprint-detail 被 views/ 引用）外均被引用；无死弹窗；
> - 设置：6 个分组 17 个页签，引用集合与定义集合差集为空；`open-settings-<id>` 17 条导航命令面板可达；
> - Agent：108 命令 = 40 有等价工具 + 68 设计保留交互 + 0 待补；75 个 Agent 工具；
> - 测试：1381 个单测文件 / 13,585 用例（preflight 实测 13582 passed / 3 skipped）；
> - 探针实测：`func-probe` 15/15、`decon-probe` 6/6、`prod-smoke --no-ai` 4 pass + 1 skip、
>   `ui-probe` 抽查 diagnose/quality-loop/story-structure/genre-corpus 全部正常（genre-corpus 640px、圆角 16px）；
> - 未接入口/死代码清单（非阻断，已在完成度文档列出）：`GenreConfigRegistry` 自定义 loader 零生产调用；
>   `KnowledgeBaseManager` 6 个题材偏好方法无调用方；`hasBlockingConsistencyIssue` 仅单测；
>   `GenreCorpusRegistry.registerCorpus/getLearnedOverrides/getUserOverrides` 无调用方；
>   若干 shared/service 导出仅测试引用——**不删除**（可能有外部/计划用途），但标记为「待评估」。
>
> ### 62.3 真实运行时验收
>
> - `preflight EXIT=0`（1394 files / 13582 passed / 3 skipped）；
> - 单测：`ar77-genre-corpus-360-363.test.ts` 38 条（含新增：per-book 节流 3、多信号 4、mutation 1、
>   命名空间 5、语义/链式别名参照 3）；`action-contract.test.ts` +4（只读绕过修复）；
> - 真实运行（app:reload 后）：
>   - 三拆解器 `setGenreId/getGenreId` 均为 function；`foreshadow.setGenreId('mystery_occult')` →
>     genreConfig.genreId=mystery_occult、genreForeshadowKeywords 6 个含「封印物」；切 cultivation 含「天劫」；
>   - `technique.setGenreId('fantasy')` → frameworkGenreConfig.genreId=fantasy；
>   - `applyGenreToDeconstructors('mystery_occult')` → enhancer genresRef 185 字含「序列」；切 cultivation → 215 字含「紫府」；
>   - per-book 节流探针（tmp 文件，已清）：同书第二次调 curate 0 次；换书（kb_bookB）调 1 次；
>     lastLearnedAt 键为 `cultivation::kb_bookA`；写完还原覆盖层原样；
>   - 只读模式：`readOnlyMode=true` 时 `executeCommandById('novel-writer-genre-corpus')` 不开弹窗（modalOpened=0）；
>     恢复 false 后正常打开（rows=87）；
>   - 题材弹窗几何：w=640、radius=16px（nw-scope+nw-modal 生效）；
>   - `obsidian dev:errors`：No errors captured；dev:console level=error 无记录；data.json model=deepseek-flash、provider=null。
>
> ### 62.4 残余 / 下一轮候选
>
> 1. **其他单点置信度**：alias 合并（ALIAS_MERGE_MIN_CONFIDENCE=0.5）、relation/personality/gender LLM 准入
>    仍以单一 confidence 阈值为主（各自有上下文/证据但判决仍是单值）；下一步可推广多信号（证据句数、共现次数、
>    跨章覆盖、规则与 LLM 一致度）。
> 2. **executorKind 生成器失真**：audit-agent-reachability 按首条语句正则把 9 条 open-modal 记成 open-view、
>    9 条 action 记成 modal；只影响报表口径，不影响门禁。
> 3. **未接入口能力**：见 §62.2 清单（GenreConfig 自定义 loader、KB 题材偏好 6 方法、hasBlockingConsistencyIssue 等）。
> 4. **文档过期**：main.ts 注释「20 条设置导航命令」实为 17；PRUNE_SESSIONS 注释与注册表矛盾。
>
> ### 62.5 新增判据（并入 §5）
>
> 228. **学习节流键必须是「书 × 题材」**：单书单题材各学一次；同题材不同书不得互相阻塞（缺陷 364）。
> 229. **语料准入不得由单一置信度拍板**：至少联合 LLM 置信度、频次、跨章覆盖、召回来源四路信号（缺陷 365）。
> 230. **题材参照覆盖 ALL 别名通道**：字面 aliasPair 之外，语义别名 / 链式别名同样注入（缺陷 366）。
> 231. **内置语料不可被覆盖层原地污染**：合并前深拷贝条目对象（缺陷 367）。
> 232. **拆解器题材 id 必须统一命名空间并覆盖 setGenreId**：两套 id（检测器 vs KB）由映射表归一（缺陷 368）。
> 233. **写盘/改设置的命令不得被 action-contract 判成 read**：只读模式必须拦（缺陷 369）。

> ### 63. 三个只读审计 agent 的残留缺陷修复（2027-01-01 第二轮，缺陷 373–395）
>
> §62 之后，三个只读审计 agent（语料学习链路 / 近期 AR77 逻辑 / 命令与 UI 接线）复核出
> 一批残留缺陷。逐条核实后修复如下（§62 已修项不再重复）：
>
> **P1：学习链路 / 数据正确性**
> - **373** 非分段路径（短书/采样/分段关闭）`breakdownForeshadow` 直接 `saveAnalysisToMarkdown`
>   后从不调 `learnGenreCorpusFromWorldbuilding` → 短书永远学不到题材语料。补统一调用。
> - **374** `combineForeshadowResults` 只保留最后一段的 `worldbuilding` → 分块合并后学习只拿到
>   末段设定。改为按名称聚合各段 entries（合并 mentionCount/chapters、重算 categoryDistribution）。
> - **375** `freshCount === 0`（LLM 策展成功但 0 新词）提前 return 漏写 `lastLearnedAt` →
>   同一本书每次重跑 foreshadow 都重新调 LLM。补 persistLearnedAt()（learnedCandidates=0 与
>   freshCount=0 两条路径都写）。
> - **376** `loadCorpusOverrides` 读失败/坏 JSON 与「文件不存在」不可区分 → 调度器拿空覆盖整文件
>   写回会清空 user 层与旧 learned 层。新增 loadOk 标志：false 时调度器放弃本次学习不写盘。
> - **377** `GENRE_ALIASES` 缺知识库主 genreId（gudai_yanqing/xiandai_yanqing/lishi_junshi/xuanyi_tuili）
>   + `getCorpus` 查 learned/user 只用 ?? 取一个键（检测器 id 写、KB id 读会丢）。补齐别名映射，
>   getCorpus 改为合并两键桶（按名称去重）。
> - **378** `verifyCorpusCharacters` 调 `buildCharacterVerifyPromptWithEvidence(batch)` 漏传 genreReference。
> - **379** 非分段共享 enhancer 首次创建/重建时没带 genreReference（applyGenreToDeconstructors
>   在 enhancer 创建前调用）→ 首任务所有 prompt 无题材参照。加 currentGenreReference 并在
>   ensureLlmEnhancer 创建时传入。
> - **380** ForeshadowDeconstructor/TechniqueDeconstructor 的 setGenreId 只认检测器 id，
>   调度器回退 kbBook.primaryGenre 传 KB id 时查不到 preset → 补 KB_TO_DETECTOR_GENRE 归一；
>   找不到时清空旧题材（foreshadow）或回退通用库（technique）。genreTypeWeights 补 KB id 键。
> - **381** CharacterDeconstructor.setGenreId 不更新 adaptiveGenreConfig（性格/能力通道仍用
>   generic 兜底）且 GENRE_TO_KB_ID 缺 mystery、查不到时保留旧配置。补 adaptive 同步、
>   mystery→xuanyi_tuili、查不到回退默认题材。
> - **382** 并发任务（maxConcurrency=2）共享拆解器/enhancer/workerManager.currentGenreId 题材
>   互相覆盖。加「题材锁」：不同 genre 的任务串行（同 genre 可并发）；等待可被 abort 取消；
>   并在 initDeconstructors / setVectorEnhancer 重建后恢复 currentGenreId。
> - **383** verifyChainedAliasPairs 缓存命中时丢掉「无共现证据、应保留」的 pair（缓存只存了
>   带证据对）→ 第二次调用把它们当未确认 drop。命中后补回无证据保留集合。
>
> **P2：缓存 / 口径 / 其它**
> - **384** verifySemanticAliasPairs 无条件缓存空/部分结果（一次失败永久空缓存）。改为
>   results.length > 0 && pending.length === 0 才缓存。
> - **385** curateGenreCorpusWithLLM 缓存键缺 displayName/existingNames；prompt 写「0.7 以上才入库」
>   与多信号准入冲突；prompt 五类示例与「上位泛称判 other」自相矛盾。补缓存键摘要、改文案为
>   多信号说明、去掉示例里的泛称并加「示例只是类别举例」说明。
> - **386** admitLearnCandidate 用 3 位四舍五入后的值判硬下限（0.4496→0.45 通过）。改为原始值判。
> - **387** scheduler-segment-integration 分块 technique 非向量分支误调 analyzeTechniqueWithVector
>   → 改回 analyzeTechnique。
> - **388** 单块 CharacterDeconstructor.analyze 只做复合词归类，缺关系/性格/性别 LLM 复核
>   （只有分段 verifyCombinedCharacters 做）→ 补同序调用。
> - **389** 语料召回只查 listTerms 主名，别名从未参与召回；technique 召回映射为 magic_system
>   学习又映射回 powerTier（类别漂移）。listTerms 带 aliases，召回补别名命中；
>   WorldbuildingCandidate/Entry 带 sourceKind，学习时优先用它还原桶。
> - **390** buildGenreCorpusReference 直接 slice(0,12) 截掉重要术语（cultivation 万象/元神/返虚、
>   fantasy 精灵/地精/哥布林全丢）→ 改为「顶层条目优先 + parent 分组轮询」。
> - **391** detectWithLLM 不传 callOptions（用户选的供应商端点被忽略）/不跳本地模型 → 传
>   callOptions、scheduler 先 resolveLlmCallOptions 并拒绝 localModelRejected。
> - **392** verify 漏答重试上限 40 截断且无告警 → 提到 200 并在超限时 log.warn。
> - **393** enhancer 缓存键证据数组无分隔符（['ab','c']=['a','bc']）、verifyCharacters 键缺
>   ::len= → JSON.stringify + len。
> - **394** relation/gender/persona 缓存回放无边界/批次过滤（模型返回 0/越界 index 可写入 -1 键、
>   缓存复用可返回非本批 name）→ 补边界与 batchSet 过滤。
> - **395** undoLearned 撤销学到的词后不清节流时间戳 → 12h 内同书重拆学不回来。撤销时清该题材
>   所有 genreId::* 键。
>
> **未修（记录在案）**：entity/worldbuilding/technique 挖掘、称号抽取、复合词/实体类型等 6 条
> prompt 通道仍未注入 genreReference（P2，影响面小，列入下一轮）；「单点 confidence」的其余
> 阈值（relation 0.3 / personality 0.4 / gender 0.5 / alias 0.5 等）仍是单值，列入下一轮多信号。
>
> **验证**：preflight EXIT=0（1394 files / 13602 passed / 3 skipped）；新增测试 17 条
> （ar77-genre-corpus-360-363.test.ts 58 条含本批 15 + ar77-corpus-from-memory-288 断言放宽）；
> 运行期实测：foreshadow.setGenreId('xuanhuan_xianxia') → 关键词含 功法/秘宝/传承；
> technique.setGenreId('qihuan_xifang') → framework=fantasy；character.setGenreId('mystery') →
> kb=xuanyi_tuili、adaptive=mystery；applyGenreToDeconstructors('mystery_occult') →
> currentGenreId=mystery_occult、foreshadow 关键词 封印物/预言；dev:errors 无错。

> ### 64. 未修复内容收尾：6 条 prompt 通道题材参照 + 多信号判决推广 + §3.6 清单落地 + executorKind 修正（2027-01-02，缺陷 396–405）
>
> 承接 §63 的「未修记录在案」四项与 §62.3 的下一轮候选：
>
> **396 · 6 条 prompt 通道补题材参照**（`engine/llm-prompts.ts` + `engine/llm-enhancer.ts`）：
> - `buildTitleAliasPrompt` / `buildForeshadowTypePrompt` / `buildEntityMiningPrompt` /
>   `buildTechniqueVerifyPrompt` / `buildWorldbuildingMinePrompt` / `buildCompoundWordPrompt`
>   新增可选 `genreReference?`，经共享 `buildGenreReferenceHint()` 注入「## 题材语料参照（AR77 缺陷 362 补齐）」；
> - `llm-enhancer.ts` 6 处调用传 `this.options.genreReference`，6 个缓存键补 `::genre=`；
>   有界文本类缓存键补 `len=` 与 `JSON.stringify`（mine/wbmine/tech 的 sampleText、entityType 的 contexts）。
>
> **397 · 单一 confidence 阈值 → 多信号判决**（新模块 `shared/verdict-signals.ts`）：
> - `scoreVerdict` = confidence × 0.60 + 证据强度（频次对数×0.5 + 证据句数/3×0.5）× 0.25 + 一致性 × 0.15；
> - `admitVerdict(scene, signals)`：硬下限 + 综合门槛（alias 0.35/0.5、relation 0.25/0.3、
>   personality 0.25/0.4、gender 0.35/0.5）；`legacyConfidencePass()` 保留旧阈值兼容；
> - 接入：`character-deconstructor.ts` 4 处（别名归并、关系 refine、关系 analyze、性格、性别）、
>   `scheduler-segment-integration.ts` 别名归并、`llm-enhancer.ts` 链式别名阈值改常量引用；
> - 删除 `RELATION_LLM_MIN_CONFIDENCE` / `PERSONALITY_LLM_MIN_CONFIDENCE` / `GENDER_LLM_MIN_CONFIDENCE`
>   三个单点阈值常量（`ALIAS_MERGE_MIN_CONFIDENCE` 保留为 `VERDICT_THRESHOLDS.alias.legacyConfidence` 别名）。
>
> **398 · hasBlockingConsistencyIssue 接入**（`engine/step-runner.ts`）：
> - 正文步骤的设定-正文一致性检查此前只 `reportFailure`（high 也只提示、不阻断）；
>   现 `hasBlockingConsistencyIssue` 为 true（主角声明了但正文 0 次出现）→ 与四项校验 fail 同档：
>   `verdict.level = 'partial'`、`verdict.valid = false`、`missing.push('设定与正文不一致（高严重度）')`；
>   medium（无主角声明）仍只提示。
>
> **399 · 知识库题材偏好 6 方法接 UI**（`ui/views/kb-config-panel.ts` + `knowledge-base-view.ts` + i18n）：
> - 题材偏好（`GenrePreferenceMemory`，人工纠正学到的分类倾向）在题材配置页签工具栏加 3 个按钮：
>   导入题材偏好 / 导出题材偏好 / 重置题材偏好（二次确认）；
> - host 接口新增 3 个**可选**回调（旧测试/旧调用不渲染，向后兼容）；
> - i18n 中英各 +11 键（`knowledgebase.genrePref.*`）。
> - `classifyAllUncategorized` / `getGenreClassifier` 仍为内部/测试能力（未加 UI 入口，已在完成度文档标注）。
>
> **400 · GenreConfig 自定义 loader 接入**（`main.ts`）：
> - `GenreConfigRegistry.setCustomConfigLoader` / `reloadCustomConfigs` 此前仅单测调用；
>   启动维护时注入 loader：读 `写作知识库/_config/knowledge-base-config.json` 的 `customGenres`
>   （知识库题材编辑器保存的）→ 转框架 GenreConfig（genreId/displayName/abilityKeywords/
>   techniqueKeywords/foreshadowTypes/detectorSignals）→ `reloadCustomConfigs()`；失败只 log。
>
> **401 · executorKind 生成器口径修正**（`scripts/audit-agent-reachability.mjs`）：
> - `classifyDelegate` 改为锚定方法定义 + 花括号配平取完整方法体（旧实现截 2500 字符、且
>   `src.search` 无锚点会命中调用点——把 openFingerprintLibrary 误判 open-modal）；
> - 新增 `classifyPluginOpen`（把 `plugin.openXxx()` 解析回 main.ts 方法体：7 个 openX 实际是 Modal：
>   JobCenter/ProjectHealth/AssetRegistry/UsageLedger/BackupCenter/Onboarding/WritingStats）；
> - 新增 `classifyImportedHelper` + `classifyHelperInFile`（解析 `await openSceneConfirmForChapter(...)`
>   → import → 函数体 → 同文件/跨文件再跟进 `openSceneConfirmWizard` → `.open()` 判 open-modal）；
> - 结果：open-modal 56→70、open-view 16→9、action 36→29（`VERSION_HISTORY` / `SCENE_CONFIRM` /
>   `MEMORY_MANAGER` / `EXPAND_TEXT` / `OUTLINE_EXPAND` / `REWRITE_SUGGESTION` / `CONSISTENCY_AUDIT` /
>   7 个 `openX` / `TARGETED_REVISION`（action）全部归位）。
>
> **402 · 文档过期注释修正**：`main.ts`「20 条设置导航命令」→ 实际按 `SETTINGS_GROUPS` 展开 17 条（改为
>   动态描述）；`core/command-registry.ts` `PRUNE_SESSIONS` 的「不进 InternalRegistry」过期注释改述。
>
> **验证**：
> - `preflight EXIT=0`（1394 files / 13614 passed / 3 skipped）；
> - 单测：`ar77-genre-corpus-360-363.test.ts` 70 条（本批 +12：verdict-signals 2、源码断言 5、reachability 断言 1 等）；
>   `kb-config-panel-render.test.ts` 16 条通过（可选回调不破坏旧用例）；
> - 运行期探针（app:reload 后）：6 条 prompt 通道捕获 systemPrompt 全含「题材语料参照」+「紫府」；
>   KB 题材偏好 export→import→reset 往返成功（json 含 corrections、importOk=true）；
>   `hasKb=true`、3 个偏好方法均 function；
> - `obsidian dev:errors` 无错误；`check:i18n` / `check:jsdoc` / `check:review-warn` / `check:docs` 全绿。
> ### 65. 下一轮候选：先确认存在形式 → 评估影响 → 修正（2027-01-02）
>
> 承接 §64 的四条「下一轮候选」。本轮按用户要求分三步：**先确认真实形式，再评估修改影响，最后实施**。
>
> **① 其余单点阈值的复核（4 项中只有 1 项该改多信号）**
> - `VERIFY_NEGATIVE_THRESHOLD=0.3`（`engine/llm-enhancer.ts`）：**形式**是「明确否定 → 不做统计加权/值得复判」的否定判据，不是准入阈值；**影响**：若改多信号，高频伪角色（夏王朝 556 次）会被证据分救回，重演缺陷 167；**结论**：保留单点，补注释写明不是准入阈值。
> - `MINING_MIN_CONFIDENCE=0.6` / `WORLDBUILDING_MIN_CONFIDENCE=0.5`：**形式**是高频词串挖掘的最终采纳门槛（候选是滑动窗口高频串，频次已在召回阶段过滤）；**影响**：把 mentions 当正向证据会把「覆灭/历史/纪元」这类高频泛词抬进准入；**结论**：保留单点，补注释；顺带修正 `buildEntityMiningPrompt` 文案写的 `confidence >= 0.5` 与代码过滤 0.6 不一致 → 改 0.6。
> - `CHAIN_ALIAS_MIN_CONFIDENCE=0.5`（`verifyChainedAliasPairs` 两处 + 缓存命中分支）：**形式**是真正的别名准入入口，且该通道天然拿得到同句共现句数（snippets）与两名全文出现次数（mentions）；**影响**：改成 `admitVerdict('alias', { confidence, mentions, snippets: Math.max(1, coCount) })` 后，0.4 置信 + 大量共现证据可准入（旧单点 0.5 会拒），0.3 低于硬下限 0.35 仍拒；测试 `ar77-process-345/346-348` 的 mock 不受影响；**结论**：改多信号，删 `CHAIN_ALIAS_MIN_CONFIDENCE` 常量（不再被 `VERDICT_THRESHOLDS` 引用，import 也一并收窄）。
> - `ALIAS_MERGE_MIN_CONFIDENCE`（`character-deconstructor.ts` 导出）：**形式**是 `VERDICT_THRESHOLDS.alias.legacyConfidence` 的兼容别名，仅 `ar77-alias-pair-250.test.ts` 断言上下界，生产已走 `admitVerdict`；**结论**：保留导出（测试/文档兼容），补注释标明不参与判决。
>
> **② KB 零入口方法（3 个删除，3 个已接 UI）**
> - `classifyAllUncategorized()` 与 BatchOperationsModal 的「选择未分类 → `classifyBatch`」功能重复；`getGenreClassifier()` / `getPreferenceMemory()` 是纯 getter 无任何调用方（含测试）→ 删除 3 个，`classifyBatch/classifyBook` 及 export/import/reset 保留。
> - 运行期探针：`typeof kb.getGenreClassifier === 'undefined'`、原型链 `in` 为 false；`classifyBatch/exportGenrePreference` 仍为 function。
>
> **③ 零引用导出（2 个删除）**
> - `services/project-health-service.ts::analyzeAllProjectHealth`：注释称「主页/批量入口用」，实际 `ui/project-health-modal.ts` 只调单项目 `analyzeProjectHealth`，agent 工具 `checkProjectHealth` 也走单项目 → 删除并移除未用的 `listProjectIds` import。
> - `services/canon-research-service.ts::canonSourceFingerprint`：只是 `hashText(computeCanonSourceHash(sources))` 的一行包装，`computeCanonSourceHash` 已在同文件 `:383 sourceHash` 使用 → 删除冗余导出（`hashText` 仍被 excerptHash 使用，保留 import）。
> - `check:jsdoc` 棘轮同步：.jsdoc-baseline.json 只改 3 个受影响文件的数字（canon exports 12→11、kb methods 37→34、health exports 5→4），未整份重写。
>
> **④ 6 条 prompt 通道缓存键锁 genre（补行为测试）**
> - 原测试只断言 prompt 传参字符串；新增行为测试：对 title/compound/entityType/mine/tech/wbmine 六条通道打桩 `callAI`，
>   同题材二次调用命中缓存（1→1）、换题材重新调用（→2）、去题材再调用（→3）；
>   并锁链式别名多信号准入行为（0.4 置信 + 40 句共现 + 高提及 → 准入；0.3 → 拒）。
> - 运行期探针（app:reload 后）：六通道 `first=1/second=1/third=2/fourth=3` 全部 pass；`chainAlias admitted040=true, denied030=true`；
>   `obsidian dev:errors` No errors captured、`dev:console level=error` 无记录。
>
> **验证**：
> - `preflight EXIT=0`（1394 files / 13618 passed / 3 skipped，+4 tests）；
> - 新增/修改测试：`ar77-genre-corpus-360-363.test.ts` 74 条（+4：六通道缓存键行为 1、链式多信号 2、零引用清理 1）。
