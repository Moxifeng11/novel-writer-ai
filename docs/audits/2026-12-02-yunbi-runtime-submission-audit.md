# 云笔运行时提交体审计（2026-12-02）

> 历史快照。记录真实浏览器会话中抓到的 AI 写作请求结构、上下文拼装与三处状态不一致，
> 用于补上 `2026-11-25-yunbi-writing-flow.md` 第 927 行「运行时最终形态未验证」的空白。
> 抓取过程只读：所有 `GET` 放行；规则提示词 `POST` 放行以取回规则文本；
> `POST /api/ai/chat/session` 在浏览器内 `route.abort()`，请求未出浏览器、未消费 token、未写项目。

## 1. 抓取对象与方法

| 项 | 值 |
| --- | --- |
| 站点 | `https://aixiaoshuojia.cn` |
| 项目 | 6153「超神学院：我的基因是底层操作系统」 |
| 项目规模 | 10 章 / 27,890 字 / 57 角色 / 587 大纲节点 / 210 实体 |
| 操作章节 | 第 4 章「五米的视距跳跃」1,959 字 |
| 入口 | 章节工具条 `button[title="AI写作"]` → 「AI生成章节正文」→「开始生成」 |
| 浏览器 | Playwright 持久化 profile（msedge headful） |
| 拦截 | 仅 `POST /api/ai/chat/session` abort，其余非 GET 一律 abort |
| 产物 | `D:/nw-tmp/yunbi-ai-capture-full.json`、`yunbi-no-rules-capture.json`、`yunbi-modal-dom.json` |

两次抓取：**含 5 条自定义规则** 与 **清空规则**。两次都只到请求发出为止，未接收生成结果。

## 2. 真实请求结构

```
POST https://aixiaoshuojia.cn/api/ai/chat/session
authorization: <已脱敏>
content-type: application/json
origin: https://aixiaoshuojia.cn
referer: https://aixiaoshuojia.cn/editor/6153
```

请求体顶层只有两个字段：

```json
{
  "messages": [/* 6 条 */],
  "options": {
    "provider": "doubao",
    "model": "doubao-seed-2-0-lite-260215",
    "思考模式": false,
    "推理强度": "medium"
  }
}
```

**没有** `temperature`、`max_tokens`、`top_p`、`stream`、`frequency_penalty`、`presence_penalty`。
采样参数完全由服务端或默认配置决定，客户端没有随请求提交。

### 2.1 六条消息（含规则时）

| # | role | 字符数 | 内容 |
| --- | --- | --- | --- |
| 1 | system | 21,787 | 基础系统提示 9,725 + 用户自定义规则 12,060（由 `al()` 追加） |
| 2 | system | 469 | `【待兑现事项清单】`：3 条悬念，带 `[OL#11765]` 等编号、涉及角色、截止章、收束规则 |
| 3 | user | 7,489 | 「以下是本章创作所需的完整世界观与角色设定上下文…」 |
| 4 | assistant | 21 | 「已理解本章所有设定上下文。请给出写作指令。」 |
| 5 | user | 1,039 | `## 补充写作要求…`：字数硬区间 2500–3081、增加对话/动作/场景/转折、禁注水、本轮不输出协议行 |
| 6 | system | 294 | `【L0·BLOCKING 最终强制确认 — 收到此条后开始输出正文】` |

消息 content 合计 **31,099 字符**，body 字符串 **32,854 字符**。
清空规则后同为 6 条消息，content 合计 **19,037 字符**，第一条 system 回到 9,725，其余五条长度不变。

### 2.2 基础系统提示的内部层级

第一条 system 的前 9,725 字符按顺序包含：

1. 角色设定：「你是一名长期签约连载的资深网络小说作者，正在为读者写一部新书的当前章节。」
2. `[L2·STRONG·节奏与场域] 写作硬约束·八条`
3. 优先级体系 / 仲裁规则 / 衔接锚点优先级
4. `L1` 叙事铁律 1–10：空间锚定、动作-心理因果链、对话归属、段落焦点、主角心理、反派逻辑、画面感、场景目标、句式呼吸、文笔技法工具箱
5. 骨架 / 调色 / 构图 / 风格层
6. 章首章末与大纲要求
7. `[L0a·BLOCKING·平台合规] 敏感内容过滤`

这与 `2026-11-25-yunbi-writing-flow.md` 从 bundle 还原的 `xb()` 拼接顺序一致：
基础 → 文风 → 优先级仲裁 → 叙事铁律 → 文笔技法 → 协议行。
运行时确认了「基础在前、仲裁与铁律随后」的真实顺序。

### 2.3 自定义规则的注入位置

规则不是前端常量，而是打开弹窗时单独取回：

```
POST /api/rules/scene/AI%E7%94%9F%E6%88%90%E7%AB%A0%E8%8A%82%E6%AD%A3%E6%96%87/prompt
{"规则ID列表":[1198,1232,1253,1260,1309]}
```

响应 `data.prompt` 共 **12,043 字符**，5 个规则块：

| 规则 | 起始偏移（响应内） |
| --- | --- |
| `【小说参考文献】` | 0 |
| `【小说分段节奏控制规则】` | 8,283 |
| `【章节前角色状态与伏笔追踪规则】` | 8,632 |
| `【ai润色规则。】` | 9,337 |
| `【反朱雀检测规则5.0】` | 9,823 |

前端把整段响应加标题 `【用户自定义规则（优先级最高）】` 后追加到第一条 system 的末尾，
起始索引 **9,727**，长度 **12,060**。也就是说：规则位于 system 的最后，而不是最前。
这与它自称「优先级最高」的语义相反——模型先读完 9,725 字基础规则，最后才看到用户规则。
云笔依靠文本来声明优先级，而不是依靠消息位置。

### 2.4 用户上下文的模块顺序

第 3 条 user 消息 7,489 字符，模块与字符数：

| 模块 | 字符数 |
| --- | --- |
| 世界观设定 | 287 |
| 故事核心 | 228 |
| 当前章节场景 | 42 |
| 【场景约束规则】 | 99 |
| 项目地图名册（白名单） | 181 |
| 当前章节关联势力 | 234 |
| 货币体系 | 250 |
| 力量体系 ×3 | 约 194–201 每项 |
| 【力量体系约束规则】 | 258 |
| 当前章节相关物品 | 44 |
| 当前章节出场角色 | 342 |
| 角色持有物品 | 1,702 |
| 当前章节大纲 | 917 |
| 动笔前提醒 | 278 |
| 后一章方向（`[L0c·BLOCKING·剧情合规·不得泄露后章]`） | 1,169 |
| 主角已历事件线 | 679 |
| 世界历法 | 108 |

顺序与既有审计的 `xb()` 记录基本一致：世界观/核心 → 场景与约束 → 势力/货币/力量/物品/角色 →
大纲 → 动笔提醒 → 后章方向 → 事件线 → 历法。**大纲在角色之后、动笔提醒之前**，
后章方向单独成段并带 L0c 禁令。

## 3. 三处运行时状态不一致

### 3.1 编辑第 4 章，AI 弹窗与请求都指向第 1 章（高风险）

- 点击第 4 章后：`textarea.editor-area` 长度 1,959，左侧第 4 章带 `active` 类，
  正文首句为「那抹带着硫磺味的暗能量痕迹…」。
- 点「AI写作」后：弹窗标题区显示 **第 1 章 暗巷里的数据员**，
  「当前章节 / 后一章」为第 1 / 2 章，`前一章（续写）` 为「无」。
- 请求 messages[2] 与 messages[1] 也写「当前章节：第 1 章」。
- 结论：编辑器的「当前编辑章节」与 AI 写作使用的「当前章节」是两套状态。
  用户在第 4 章点 AI 写作，实际生成目标是第 1 章；若直接采纳结果，会覆盖或错写章节。
- 证据：`D:/nw-tmp/yunbi-ai-capture-full.json` 的 messages[1]/messages[2] 与 `modalText`；
  `D:/nw-tmp/yunbi-modal-dom.json` 的 before/afterClick 记录。

### 3.2 界面显示 Pro，请求实际发 Lite

- 弹窗显示「当前模型: Doubao Seed 2.0 Pro」。
- `localStorage.ai_settings_v2` 的 `厂商设置.doubao.当前模型` = `doubao-seed-2-0-pro-260215`。
- 实际两次请求 `options.model` 都是 `doubao-seed-2-0-lite-260215`。
- `GET /api/ai/status?类型=text`：

  ```json
  {
    "configured": false,
    "defaultProvider": null,
    "defaultModel": "doubao-seed-2-0-lite-260215",
    "defaultModelProvider": "doubao",
    "configVersion": "2026-08-21 19:15:41|5|2026-08-21 19:15:41|14"
  }
  ```

  所有 provider 的 `configured` 均为 false；doubao 的 pro 与 lite 都在 `models` 中，
  pro `是否默认:false`，lite `是否默认:true`。
- 前端 bundle `%E5%89%8D%E5%8F%B0%E5%AE%B9%E5%99%A8-D0Icle9m.js`：
  - 写作参数状态 `d = Rs({provider:"doubao", model:"doubao-seed-2-0-lite-260215"})`；
  - 另一份设置状态 `p = Rs({... doubao:{当前模型:"doubao-seed-2-0-pro-260215"} ...})`；
  - 加载服务状态时 `ht.data.defaultModel && (d.model = ht.data.defaultModel, ...)`，
    **无条件用服务端 defaultModel 覆盖 `d.model`**。
- 结果：弹窗「当前模型」读 `p`（Pro），实际调用参数读 `d`（被覆盖为 Lite）。
  这是显示层与执行层读取了不同 store，不是模型下拉本身写错。
- 影响：模型选择被服务端默认值覆盖，UI 看到的模型与实际计费/质量不一致。
  所有写作入口共用 `获取写作调用参数()`，续写/润色/批量很可能同样受影响（本次只验证正文生成）。

### 3.3 上下文 token 计数不随规则变化

- 含 5 条规则时：弹窗「占用 AI 输入 **23,511** tokens」，实际 content 31,099 字符。
- 清空规则后：弹窗仍 **23,511** tokens，实际 content 19,037 字符。
- 差值 12,062 字符，正好是自定义规则段；计数完全没动。
- 结论：弹窗的 token 计数是打开弹窗时算好的静态值，不响应规则增删；
  含规则时明显低估，用户无法据此判断真实输入量。
- 旁证：`GET /api/ai/status` 的 `configVersion` 停留在 2026-08-21，
  与当前 2026-12 的模型/配置状态不一致。

## 4. 与本仓的对照

| 维度 | 云笔运行时 | 本仓现状 | 判断 |
| --- | --- | --- | --- |
| L0–L3 仲裁 | 基础系统提示内声明，文本顺序固定 | `engine/prompts/priority-system.ts:40` `PRIORITY_ARBITRATION`，已借用同一骨架；`human-voice.ts:114` 放在人味块最前 | 已对齐，且位置更靠前 |
| 采样参数 | 请求不携带 temperature / max_tokens | `shared/api-format.ts:292` 显式携带；`shared/ai-task-profile.ts:64` 七档任务温度 | 本仓更强，不应回退 |
| 任务分档 | 未见按任务分档；请求只有 `思考模式/推理强度` | `AI_TASK_PROFILES` + `resolveTaskTemperature` + 任务预算 | 本仓更强 |
| 自定义规则 | 独立 `POST /api/rules/scene/*/prompt` 取回，追加到 system 末尾 | `RulesService.getWritingRules(project)` 在 `ui/full-writer/template-vars-builder.ts:908-909` 读入 `writingRules` | 机制已有，注入位置不同 |
| 待兑现事项 | 单独第二条 system，469 字，含 OL 编号/角色/截止章 | 主要放在 user prompt 的 `unrevealedForeshadow` / `storyLinkage` | **形式不同**，是否补独立 system 段需 A/B |
| 最终强制确认 | 末尾独立 294 字 system，L0 BLOCKING | `PRIORITY_ARBITRATION` 与 `humanVoice` 都在 system 前部；user 末尾是写作指令 | **缺尾部确认**，可做可选增强 |
| 上下文计量 | 静态 23,511，不随规则变化 | `shared/injection-ledger.ts` + `engine/step-runner.ts` 的 prompt-ledger；体检面板已展示最近账本 | 本仓更强 |
| 模型显示一致性 | UI 读 Pro、请求发 Lite | 设置页与请求共用 `resolveTaskModelConfig` / `resolveTaskBudget` | 本仓未发现同类分裂 |
| 章节状态一致性 | 编辑第 4 章，AI 用第 1 章 | 生成入口以当前项目/章节选择器为准，未发现同类双状态 | 本仓未发现同类缺陷 |
| 输出清洗 | `<think>` / `<writing_plan>` / `<quality_check>` | `shared/api-response-utils.ts#stripThinkingBlock` 只处理 `<think>` | 可选增强，非阻塞 |

## 5. 可借鉴与不应借鉴

### 值得评估（需 A/B，不直接改）

1. **待兑现事项独立 system 段**：把「本章必须收束的伏笔/OL」从 user prompt 提升为独立 system 消息，
   带编号、涉及角色、截止章。风险：与现有 `unrevealedForeshadow` 循环重复，可能造成模型重复收束。
2. **尾部 L0 最终确认**：在消息末尾再放一条短 system，重申平台合规与「不得泄露后章」。
   风险：本仓 API 只有单 system + 单 user 的调用形态，需确认多 system 消息是否被各 provider 支持；
   且当前没有 A/B 证据证明它能提升 adherence。
3. **规则位置语义**：云笔声明「用户规则优先级最高」却把规则放 system 末尾。
   本仓若要让用户规则真正优先，应依赖 `PRIORITY_ARBITRATION` 的 L1.5 层，而不是仅靠文本声明。

### 不应借鉴

- 请求不携带 temperature / max_tokens：本仓显式发送是优势。
- UI 模型与实际请求分裂：服务端 defaultModel 无条件覆盖本地选择，属于状态架构缺陷。
- token 计数静态化：打开弹窗时算一次，规则增删不重算，属于误导性 UI。
- 编辑器当前章节与 AI 目标章节分裂：高风险，任何生成入口都必须以同一个章节状态为准。

## 6. 局限

- 只验证了项目 6153 的第 4 章、正文生成一个入口；续写/润色/批量/蒸馏未逐一抓取。
- AI 请求被主动 abort，没有拿到响应体，也没有验证生成质量。
- 字符数是 `content.length`，不是模型 tokenizer 的精确 token 数；
  文中的 23,511 是云笔 UI 自报值，仅用于对照其是否随规则变化。
- 自定义规则内容属于项目配置，不在本报告复述；只记录块标题与偏移。
- 抓取脚本在 `tmp/`（gitignored），证据 JSON 在 `D:/nw-tmp`，不随仓库提交。

## 7. 复现入口

```powershell
# 含规则抓取
node tmp/yunbi-ai-capture-full.mjs
# 清空规则对照
node tmp/yunbi-no-rules-capture.mjs
# 请求体与规则分析
node tmp/yunbi-analyze-capture.mjs
```

脚本使用持久化 profile `D:/nw-tmp/browser-profile`；
若登录态过期，先在 `/login` 填账号密码并在密码框按 Enter，
确认跳转 `/projects` 后再运行。不要把 token、Authorization、账号密码写入报告或提交。
