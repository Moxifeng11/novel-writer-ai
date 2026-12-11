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
