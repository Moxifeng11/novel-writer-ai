# 知识库 / 设定（视觉重构）

> 模块页（Module Page）。状态：**stable（视觉重构 Slice A–G 完成 2026-11-17；主视图 Slice P 同日完成）**
> 规范：[视觉重构规范](../design/2026-11-16-visual-refactor-standard.md)
> 基线：[`docs/quality/visual-baseline/kb-books.json`](../quality/visual-baseline/kb-books.json)

## 0. 作用域（2026-12-02 梳理，与写作指纹库对照）

两个模块**不是同一层的东西**，混用会造成「为什么这个指纹在这里看不到 / 为什么这本书在这个项目里没了」：

| 模块 | 存储位置 | 作用域 | 跨项目共享 | 参与正文注入的方式 |
| --- | --- | --- | --- | --- |
| **写作知识库** | `<vault>/写作知识库/`（`kbKnowledgeBaseDir()`，vault 根下） | **vault 级** | ✅ 所有项目共享 | 拆解产物 → 知识注入（`knowledge-injector` 按维度检索） |
| **写作指纹库** | 项目层：`<项目>/04-项目总控/写作指纹库/`；全局层 / 模板层：`<插件目录>/data/` | **三层**（项目 / 全局 / 模板） | 项目层 ❌；全局层 ✅（需逐项目启用）；模板层 ❌（须复制到项目层） | 只取项目层 + 全局层（详见 [writing-fingerprint.md §1.1](writing-fingerprint.md)） |

**两者的桥**：知识库拆解完成后，可「从知识库书籍导入指纹」——
`KnowledgeToFingerprintConverter.convert()` 把书摘转成 12 维指纹，落到**项目层**
（`library.addFromKnowledge`）。所以「知识库里的书」本身不会自动影响文风，
必须先显式导入成本项目的指纹并启用。

## 1. 代码入口

| 文件 | 职责 | 工具类命中（改造前） |
| --- | --- | --- |
| `ui/views/knowledge-base-view.ts` | 书架外壳：左栏导航、题材面板、书籍列表、详情容器 | 311 |
| `ui/views/book-detail-renderer.ts` | 书籍详情各分区（概览/角色/文风/情感/伏笔/商业…） | **914** |
| `ui/views/book-*-logic.ts` | 详情各分区的数据整形（纯逻辑） | 0 |
| `ui/knowledge-detail-modal.ts` | 拆解详情弹窗 | 294 |
| `ui/knowledge-base-modals.ts` | 配置/导入等弹窗 | 231 |
| `ui/views/writing-fingerprint-view.ts` | 写作指纹库视图（同命令组，独立模块 `fp-`） | 229 |
| `styles-src/27-knowledge-base.css` | 本模块样式主文件（新建） | — |

## 2. 命名约定（本模块）

`nw-kb-<block>[-<element>][--<modifier>]`，区块清单：

| block | 说明 |
| --- | --- |
| `nw-kb-main-layout` / `-left-sidebar` / `-right-panel` / `-right-content` / `-monitor-bar` | 外壳骨架 |
| `nw-kb-sidebar-header` / `-sidebar-title` / `-nav-row` / `-nav-btn` / `nw-kb-sidebar-nav` / `nw-kb-nav-item` / `-nav-icon` | 左栏 |
| `nw-kb-books-tab` / `nw-kb-genre-panel` / `-genre-title` / `nw-kb-channel-tabs` / `nw-kb-channel-tab` / `nw-kb-genre-list` / `nw-kb-books-panel` | 书架页 |
| `nw-kb-genre-item` / `-genre-group-header` / `-genre-item-main` / `-genre-item-icon` / `-genre-item-label` / `-genre-toggle` / `-genre-count` | 题材导航 |
| `nw-kb-book-card`* / `nw-kb-toolbar`* / `nw-kb-class-strip`* / `nw-kb-error`* / `nw-kb-picker-`* | 后续 slice（已存在散落规则，见 §4） |

* 这些 block 已存在历史类名，但样式仍散落在 `11-fingerprint-and-workbench.css` 与 `26-cleanup-utilities.css`，
待对应 slice 迁移进 27 号文件。

## 3. Slice A：书架外壳（2026-11-16 完成）

**改动**

- `renderLayout` / `renderLeftSidebar` / `renderBooksTab` / `createGenreNavItem` / `createGenreGroup`
  的布局类从「语义类 + 6~9 个工具类」改为**单一语义类 + 修饰类**。
- 3 处内联 `style`（导航项、通道页签、题材项）改为修饰类
  （`nw-kb-nav-item--active`、`nw-kb-channel-tab--active`、`nw-kb-genre-item--active`）。
- 样式集中到新建的 `styles-src/27-knowledge-base.css`；
  原散落在 11 号（外壳/响应式）与 26 号（书架窄屏）的 KB 规则同步迁出，避免同一选择器两处定义。
- 移除死类 `nw-text-muted-11`（从未在任何样式表定义，属静默失效；移除后外观不变）。

**工具类变化**：本文件命中 311 → 239（−72），其余 block 待后续 slice。

**防倒退验证（规范 §2 R1~R4）**

| 判据 | 结果 |
| --- | --- |
| R1 DOM 结构 | 1177 节点，结构差异 **0** |
| R2 几何 | 矩形差异 **0**（容差 1px） |
| R3 计算样式 | 差异 **0**（首轮暴露 7 处，见下） |
| R4 文本 | 差异 **0** |
| R5 现有单测 | 见提交记录 |
| R6 门禁 | preflight EXIT=0 |
| R7 工具类不增长 | 本模块下降 −72 |

**首轮被基线抓到的两处真实倒退（已修，说明这套门禁有效）**

1. 我给 `.nw-kb-left-sidebar` 加了 `overflow:hidden`（原实现没有）→ 左栏内容溢出行为变化。
2. 导航按钮类选择器 `.nw-kb-nav-btn` 特异性 (0,1,0) 低于 Obsidian 自带的
   `button:not(.clickable-icon)` (0,1,1)，样式没生效、按钮退回默认外观。
   → 改为 `button.nw-kb-nav-btn`。

## 3.5 Slice B：工具栏与书籍卡片（2026-11-16 完成）

**改动**

- 工具栏：`nw-kb-toolbar` / `-toolbar-row` / `-toolbar-action` / `-toolbar-filters` /
  `-filter-group` / `-filter-label` / `nw-kb-select` 全部落地；
  搜索框去掉内联样式。
- 列表：`nw-kb-book-list-container` / `-list-header` / `-list-count` / `nw-kb-book-grid` 落地。
- 卡片（`kb-book-card.ts`）：根：nw-kb-book-card + --selected（替换 is-selected 裸状态类）；头部/标题/状态徽标/警告/元信息/进度/标签/页脚全部语义化；状态色调从内联 STATUS_TONE_STYLES 改为修饰类 --success/--info/--danger/--warning/--muted；进度条宽度改走 CSS 变量 --nw-progress。
- 该文件工具类 39 → **0**，内联 style 4 → **0**。

**发现并修掉的「死类 / 未定义类」（本次最大价值）**

| 类名 | 状态 | 实际后果 |
| --- | --- | --- |
| `nw-kb-book-card` | 从未定义 | 卡片基础样式全靠内联样式 |
| `nw-kb-book-grid` | 从未定义 | 网格布局其实由工具类 `nw-u-d-grid` 撑着；语义类名是空的 |
| `nw-kb-toolbar` | 从未定义 | 同上（工具类撑着） |
| `nw-kb-select` | 从未定义 | 下拉样式由 6 个工具类拼出 |
| `nw-hover-border` | 从未定义 | 卡片 hover 依赖其它文件里的 `.nw-kb-book-card:hover` 侥幸生效 |
| `nw-text-muted-11` / `nw-flex-shrink-0` | 从未定义 | 日期/进度标签/按钮防压缩全部静默失效 |

**防倒退验证**

| 判据 | 结果 |
| --- | --- |
| R1 结构 | **0 差异**（1218 节点，无增删） |
| R2/R3 | 20 处几何 + 24 处样式差异，**全部为有意改动**（见下） |

有意改动（已在基线 `acceptedDiffs` 中记录）：

1. 列表容器改 `flex` 列：原先只靠工具类，滚动与高度分配不稳。
2. 卡片日期/进度标签接上设计意图（11px 弱化色），卡片高度 −5px。
3. 状态徽标改用项目设计 token（`--nw-success/--nw-info/--nw-danger/--nw-warning`），
   与全站一致（原为局部硬编码色）。

**过程中被门禁抓到的真回归（已修）**

- 搜索框：`.nw-kb-search-input` 特异性 (0,1,0) 低于 Obsidian 的 `input[type=text]` (0,1,1)，
  去掉内联样式后外观退回默认输入框 → 改为 `input.nw-kb-search-input` 并复现原取值。
- 质量分颜色一度被改成 `--nw-warning`（#f59e0b），与原 `--text-warning` 不一致 → 已回退。

## 3.6 Slice C：书籍详情公共构件与概览页（2026-11-16 完成）

**改动**

- 公共构件（**所有页签共用**）：
  `createDetailSection` → `nw-kb-detail-section` / `-section-title`；
  `addInfoItem` → `nw-kb-detail-info-item/_label/_value`；
  `renderDetailEmpty` 走 `createEmptyState`（不变）。
- 概览页：信息网格 `nw-kb-detail-info-grid`、简介 `nw-kb-detail-synopsis`、
  维度网格 `nw-kb-detail-dim-grid`、维度卡片 `nw-kb-detail-dim` + `--done/--active/--pending` 修饰类；
  拆解进度块 `nw-kb-detail-progress*`，进度宽度走 CSS 变量。

**防倒退验证（这次是真正的 before/after）**

第一次采集时详情页没渲染（fixture 假书走不到详情），diff 显示 0 差异但**没有覆盖到详情**。
改用「打开项目内真实文件 → 让管理器识别项目 → addBook 真书 → 点卡片」后，详情页渲染出
3 个分区 / 6 个信息项 / 6 个维度卡，再重做 before/after：

| 判据 | 结果 |
| --- | --- |
| R1 结构 | **0 差异** |
| R2 几何 | 63 处，全部是**信息项 label 字号变化导致的高度收缩**（−5px/项、−10px/分区） |
| R3 样式 | 24 处，全部是同一原因（fs 15→11、lh 19.5→14.3、color normal→muted） |
| 其他 | 维度卡配色、网格列数、简介限高 **均无变化** |

有意改动：label 原来挂死类 `nw-text-muted-11`（从未定义，实际继承 15px 正文色），
按设计意图改为 11px 弱化色。基线 `docs/quality/visual-baseline/kb-detail.json` 已记录原因。

**经验教训（已写进规范使用方式）**

视觉基线只能证明「拍到的页面」没变。如果目标区块没渲染出来，0 差异是假绿。
后续每个 slice 采集前必须先确认「目标元素数量 > 0」（本次用 `sections/infoItems/dims` 三项自检）。

## 3.7 Slice D：详情外壳与页签条（2026-11-16 完成）

**改动**

- 详情容器/返回按钮/标题行/操作区/页签条/页签/页签内容区全部语义化：
  `nw-kb-detail-container`、`-back`、`-title-row`、`-title`、`-actions`、
  `-tabs-wrapper`、`-tabs`、`-tab` + `--active`、`-tab-content`。
- 页签选中态从内联样式改为 `--active` 修饰类（同时消掉裸状态类 `is-active`）。
- 该文件工具类 239 → 175。

**防倒退验证（真正的 before/after）**

| 判据 | 结果 |
| --- | --- |
| R1 结构 | 0 差异 |
| R2 几何 | 0 差异 |
| R3 样式 | 首轮 12 处（页签底色/选中色被 Obsidian 默认按钮样式压住）→ 修复后 **0 差异** |
| R4 文本 | 0 差异 |

首轮那 12 处正是「坑 1」：`button:not(.clickable-icon)` 的 (0,1,1) 压过
`.nw-kb-detail-tab` 的 (0,1,0)，页签退化成默认灰底按钮。改为 `button.nw-kb-detail-tab` 后归零。


## 3.8 Slice E：详情各页签内容区（2026-11-17 完成）

**改动**

- 八个页签（文风 / 节奏 / 结构 / 角色 / 伏笔 / 商业 / 易读性 / 技巧）的内容区全部语义化：
  布局用 `nw-kb-detail-chart` / `-chart-row` / `-split` / `-stack` / `-grid`（含 min/fill/cols 修饰类）、
  卡片 `nw-kb-detail-card`（--inset/--roomy/--lg/--xl/--flat/--outlined）、
  统计 `-stat`（--lg/--compact/--mini）+ `-stat-value` / `-stat-label`、
  徽标 `-chip`（--outline/--tiny/--plain/--accent/--solid/--danger/--tone）、
  进度 `-meter`（--grow/--lg）+ `-meter-fill`（--warm）、
  表格 `-table-wrap` / `-table` / `-th` / `-td` / `-thead` / `-tr--alt`、
  折叠条目 `-char-head` / `-char-body` / `-relation-head` / `-technique-head` / `-fore-item-head`。
- 间距不再拼 `nw-u-margin*`，改用模块内 `nw-kb-detail-mt-*/mb-*/ml-*`（只用到的档位）。
- 动态配色从内联 `style` 改为 CSS 变量：`--nw-detail-tone` / `--nw-detail-tone-bg`（段类型色、三线色、
  伏笔重要度、建议严重度、AI 风险等级）与 `--nw-progress`（弧光进度、节奏合规率）。
- 每页签顶部共用的「维度质量评分卡」一并归位：`nw-kb-detail-quality-card/-head/-score/-level/-metrics`、
  `nw-kb-detail-metric` / `-metric-value` / `-metric-label`。
- 该文件：`nw-u-` 工具类引用 **866 → 126（−740）**；内联样式 **28 → 3**（剩 3 处在概览页与标签页，不属本 slice）。
- 27 号样式新增 Slice E 段（网格/卡片/统计/徽标/进度/表格/列表/评分卡等构件）；CSS 预算基线随提交更新：
  唯一类 +168（`.nw-kb-detail-*`）、体积 +21.5KB、1 个 hex 与 1 个 rgba 从 TS 内联搬进 CSS。

**已知有意差异（5 处，全部是原本挂「死类」的节点）**

| 节点 | 原状 | 现在 |
| --- | --- | --- |
| 角色「级别」、伏笔重要度说明、技巧元信息行等 4 处挂 `nw-text-muted-11` | 该类从未定义 → 实际继承父级字号/正文色 | 11px 弱化色（与 Slice C 同一口径） |
| 关系卡折叠箭头挂 `nw-flex-shrink-0` | 该类从未定义 → 会被压缩 | `flex-shrink: 0` |

**防倒退验证（本轮用「声明级等价审计」替代像素快照）**

148 组「旧工具类串 → 新语义类」逐组比对**计算属性并集**（脚本读 `styles-src/` 解析，跳过伪类规则）：

| 判据 | 结果 |
| --- | --- |
| R1 DOM 结构 | 未改结构：映射脚本只替换 `cls:` 字符串值，节点/标签/文本不变 |
| R3 计算样式 | 143/148 完全一致；余 5 组即上表的有意差异 |
| R5 单测 | `book-detail-renderer-tabs` + `tabs2` 共 19 条全过 |
| R6 门禁 | `npm run preflight` EXIT=0 |
| R7 工具类 | 全仓引用 4763 → 3800（基线已收紧） |

**为什么这轮没有 before/after 像素快照**

当时开发库（已于 2026-12-02 下线的机制）的插件目录是**目录联接（junction）**指回源仓，
`<vault>/.obsidian/plugins/novel-writer-ai/data.json` 就是源仓的 `data.json`——
造样本书会写进真实数据文件；而且该 vault 内没有已拆解的书可供八个页签渲染。

2026-11-17 已完成第 1 步（E-补-A）：插件目录改为**真实目录 + 产物同步**，
开发库机制已于 2026-12-02 下线，界面验证直接在写作 vault 进行，见 [dev-vault.md](../dev-vault.md)（历史说明）。

### 3.8.1 像素快照补测（E-补-B，2026-11-17 完成）

第 2 步也在 2026-11-17 补齐，R4（实现快照）从「声明级审计」升级为真实像素比对。

**样本书（历史记录）**：当时的开发库 `D:/nw-dev-vault/写作知识库/将夜/`，取自 `指纹资料库\将夜.txt`（GB18030 原文 11.9MB → UTF-8），
走插件自身导入 + `deconstructionScheduler.rerunBook()` 本地拆解（`sampleMode=true` / `textSampleLimit=120000` /
`vectorEnabled=false`，约 1.5 分钟），八份分析文件齐全（风格指纹.json、节奏分析.md、写作技巧.md 62KB、
结构拆解.md 103KB、人设提取.md 1.09MB、伏笔库.md、商业价值.md、可读性分析.md），`breakdownStatus=completed`。
拆解不依赖 AI 密钥：`engine/deconstructors/*` 的 LLM 增强是可选的，无密钥走纯统计降级。

**顺带修掉的索引 bug**：`services/knowledge-base-manager.ts` 的 `saveIndex` 原来无条件写临时文件再 `rename`，
而 Obsidian 的 `adapter.rename` 在目标已存在时抛 `Destination file already exists!`——首次建库后每次保存都静默失败，
索引永远停在 `books: []`，新导入的书重启后从列表消失。现改为「索引已存在就直接覆写」，不存在才走 tmp+rename；
`tests/unit/services/knowledge-base-index-atomic.test.ts` 由 1 条扩到 3 条（不存在→rename / 已存在→覆写 /
模拟 Obsidian rename 语义时仍能写入）。

**快照方法**：独立 Obsidian 实例（临时 `--user-data-dir`）+ CDP，1440×2600、DSF=1；逐页签设
`view.activeBookDetailTab` 后 `renderBookDetail()`，从 `.nw-kb-detail-tab-content` 向上找滚动容器，
按视口高度分片滚动截图再在页面 canvas 里拼成整图。
（踩过的坑：先把容器克隆到全屏浮层再截图会导致 canvas 图表像素全丢、祖先 `overflow:hidden` 出黑底——两版都「看起来一样」但无效。）

**结果**（before = `73b2c01a`（Slice E 前），after = 含 `saveIndex` 修复的当前构建；同一本书、同一视口）：

| 页签 | 差异率 | 说明 |
| --- | --- | --- |
| 概览 / 文风 / 节奏 / 结构 / 伏笔 / 商业 / 可读性 / 标签 | **0 px** | 完全一致 |
| 技巧 | 2.611%（65,877 px） | 序号徽标整体上移 4px：前后同色 `152,115,247`、同宽 x=16–45，y 由 1290–1319 → 1286–1315。原因是原类 `nw-flex-center` 从未定义、徽标按行内基线对齐，语义化后 `.nw-kb-detail-rank` 自带 `display:flex` 垂直居中——即上文「已知有意差异」里死类补真的效果 |
| 人设 | 0.273%（119,654 px） | 整页 845×51816 vs 51789（−27px，0.05%）；差异集中在尾段人设卡弧光条与卡片右边缘，逐卡累积的行高/间距微差，无颜色或构件缺失 |

after 构建里八个页签的 `nw-u-` 工具类引用均为 **0**（before：技巧 141、结构 2300、人设 23183、文风 54、节奏 82），
证明快照确实落在语义化后的 DOM 上。结论：Slice E 的类替换跨页签达到像素级等价，两处可见差异均为设计意图内的修正。

## 3.9 Slice F：题材配置页（2026-11-17 完成）

**改动**

- `ui/views/kb-config-panel.ts`（199 → 214 行）整体语义化，类前缀 `nw-kb-config-`：
  布局 `-tab` / `-category-panel` / `-main` / `-content` / `-empty` / `-grid`、
  分类栏 `-category-header` / `-category-title` / `-category-item`（+ `--active`）、
  工具栏 `-toolbar` / `-title` / `-actions`、
  题材卡 `-card`（+ `--selected`，悬停改 CSS `:hover`）/ `-card-header` / `-card-title-wrap` /
  `-card-title-row` / `-card-name` / `-badge` / `-card-actions` / `-delete` / `-desc` /
  `-stats` / `-stat` / `-stat-value` / `-stat-label` /
  `-subgenres` / `-subgenres-title` / `-subgenres-tags` / `-subgenre-tag` / `-subgenre-more`。
- 分类项与题材卡原本用内联 `style` 拼的 padding / border-left / 选中阴影 / 悬停过渡全部移入 27 号样式；
  该文件 `nw-u-` 及 `nw-text-` / `nw-hover-border` / `nw-section-header` 引用 **86 → 0**，内联样式 **2 → 0**。
- 27 号样式新增「配置页：题材配置（Slice F）」段约 226 行；CSS 预算基线随提交更新：
  唯一类 +19、体积 +3689B、rgbHsl +1（选中态 `rgba(var(--interactive-accent-rgb),0.1)` 从内联搬进 CSS）。

**等价审计**：28 组「旧工具类串 → 新语义类」逐组比对声明并集，27 组完全一致（4 组仅因旧类串本身含同名语义类而顺序不同）；
唯一真差异是 `nw-text-muted-11`（从未定义）由 `-subgenre-more` 按设计意图补真为 11px 弱化色。
分类项 active 由「`border-left` 整条重写」改为「base 透明 + `--active` 覆写 `border-left-color`」，计算值相同。

**像素快照**（before = Slice F 前构建，after = 当前构建；1440×2600，DSF=1；截图与 diff 结论存
`D:\nw-dev-vault\_visual-fg\{before,after,diff}`，不在仓内）：

| 目标 | 差异 | 归因 |
| --- | --- | --- |
| 题材配置页 | 6.23%（138,541 px） | 全部来自死类补真：`+N` 溢出计数由继承 15px/正文色变为 11px 弱化色，行高 23.5 → 18.3px、卡片 253.1 → 247.9px，整行变矮 5.2px、后续行整体上移。注入 `.nw-kb-config-subgenre-more{font-size:15px;color:var(--text-normal)}` 后卡片高度精确回到 253.1px，确认差异只此一处 |
| 题材编辑弹窗 / 编辑书籍弹窗 | 0 px | 完全一致 |
| 导入弹窗 / 批量操作弹窗 | 32 px / 10 px（0.016% / 0.006%） | 仅 y=0 标题字形抗锯齿差异，非本 slice 文件 |

## 3.10 Slice G：知识库管理弹窗（2026-11-17 完成）

**改动**

- `ui/views/knowledge-base-modals.ts`（1378 → 1263 行）四个弹窗（导入 / 编辑书籍 / 题材编辑 / 批量操作）
  统一换 `nw-kb-modal-*` 语义类：
  区块 `-section`（+ `--roomy` / `--spaced`）/ `-section-title` / `-form` /
  字段 `-field`（`-label` / `-value` / `-text`）/ `-input`（+ `--md` / `--lg` / `--flex` / `--full`）/
  `-select`（+ `--lg`）/ `-textarea`（+ `--mb` / `--lg`）/ `-inline-row`（+ `--mb` / `--mt`）/
  标签 `-tag-list` / `-tag-field` / `-tag`（+ `--chip`）/ `-tag-close` / `-tag-empty` /
  `-hint-error` / 列表 `-list`（+ `--sm`）/ `-item`（+ `--roomy` / `--compact`）/
  `-item-head`（+ `--readonly`）/ `-item-row`（+ `--between`）/ `-item-name` / `-item-desc` /
  `-item-meta` / `-item-chip` / `-kw-wrap` / `-kw` /
  权重 `-grid` / `-weight-name` / `-weight-value` / `-range` / `-bar` / `-bar-fill` /
  底部 `-actions`（+ `--sticky`）/ `-row`（+ `--between` / `--mb`）/ `-footer` / `-btn-group` /
  `-count` / `-empty` / `-btn`（+ `--block` / `--padded`）；
  导入特有 `-choice`（`-icon` / `-body` / `-label` / `-desc` / `-arrow`）/ `-search` / `-file-list` /
  `-file-item`（+ `--selectable` / `--selected`）；
  批量特有 `-ops` / `-op` / `-check` / `-book-info` / `-book-name` / `-meta`（+ `--shrink`）。
- 该文件工具类引用 **249 处 / 84 个不重复类名 → 0**（`nw-u-*` 240 处 79 个，另 5 个 `nw-flex-center` /
  `nw-hover-*` / `nw-section-*` 死类一并清掉）；内联 `style` 14 → 1，仅剩隐藏 file input 的
  `display:none`（功能性，非视觉）。
- 两处动态值改走 CSS 变量与修饰类：权重条宽度 `barFill.style.setProperty('--nw-kb-pct', pct)`
  + `width: var(--nw-kb-pct, 0%)`；批量列表选中态由内联背景色改为 `-file-item--selected` /
  `-op--selected` 修饰类。
- `styles-src/27-knowledge-base.css` 新增「知识库：管理弹窗语义化（Slice G）」段约 472 行；
  choice 卡片的过渡同样写成显式属性，不引入 `transition: all`。
- EditBookModal 的 h3 原先没有类（裸 `h3`，UA 19.77px、margin 16px 0），补 `nw-modal-title`
  与另外三个弹窗一致（18px / 700 / margin 0）。

**像素快照**（before = Slice G 前构建，after = 当前构建；1440×2600，DSF=1；产物在
`D:\nw-dev-vault\_visual-g\{before,after,diff}`，不在仓内）：

| 目标 | 差异 | 归因 |
| --- | --- | --- |
| 题材编辑（查看态） | 2.012% | 只读子题材项：名称 margin-bottom 2px → 0；描述原为死类串 `nw-text-muted-11 nw-u-fs-12px`（实际 12px、继承正文色），语义化后 `-item-desc` 按设计补真为 11px 弱化色。写作品类的 item 行（旧 `nw-u-p-8px-10px nw-u-bg-background-secondary nw-u-brd-6px`）与新 `-item--compact` 完全一致 |
| 题材编辑（新建态） | 1.264% | 标签输入框旧为 fs12 / padding 6px 10px / 圆角 6，新为 fs13 / 4px 8px / 圆角 5（与同弹窗的名称输入框统一）；区块标题 14px、字段标签 12px 弱化不变 |
| 导入（选择步骤） | 0 px | 完全一致 |
| 导入（表单步骤） | 0 px | 完全一致 |
| 导入（Vault 文件列表） | 8.203%（220 → 218） | 旧代码把 `&:last-child{border-bottom:none;}` 写进内联 style 字符串（SCSS 语法，浏览器丢弃），末行也带下边框；改为 `.nw-kb-modal-file-item:not(:last-child){border-bottom:…}` 后末行少 1px、总高 −2px，其余为整行 1px 位移带来的字形抗锯齿 |
| 批量操作 | 6.728%（276 → 270） | 两处死类 `nw-text-muted-11` 补真：作者行 15px 继承 → 11px 弱化（`-item-meta`），右侧题材同样 15px → 11px（`-item-meta--shrink`）；单行 52.4 → 47.2px，弹窗 −5.2px。padding / 边框前后一致 |
| 编辑书籍信息 | 13.58%（696 → 662） | 标题由裸 h3（19.77px、margin 16px 0、高 25.7px）统一为 `nw-modal-title`（18px、margin 0、高 23.4px），content 650.1 → 615.8px；字段行与输入框盒模型完全一致 |

**门禁**：`check:css` 超基线（唯一类 +79、+8405B、rgbHsl +1——选中态背景由内联搬进 CSS），
`.css-baseline.json` 与 `.bundle-baseline.json`（styles.css 633424 → 641829）均已 `--update-baseline --note` 说明；
`check:inline-styles`、`check:utility` 通过。

**截图环境坑**：开发 vault 的 `data.json` 里 `theme` 曾是 `dark`，而 Obsidian 界面是亮色主题，
于是 `--nw-text-primary` 被主题管理器写成暗色方案的 `#f0ece4`，弹窗标题（跟随 Obsidian 亮色底）
几乎不可见——看起来像「语义化把标题弄没了」，其实是配置不一致。截图前把 `theme` 设为 `auto`（默认值）
后重新采集 before/after，标题恢复正常深色。旧配置备份在 `data.json.bak-themeDark`。

## 3.11 Slice H：批量导入弹窗（2026-11-17 完成）

**为什么单独开命名空间**：作者明确要求不复用 Slice G 的 `nw-kb-modal-*` 骨架——批量导入是独立工作流
（选源 → 匹配 → 扫描 → 生成 → 历史），与知识库管理弹窗的字段/列表密度不同，硬套骨架会把两套语义绑死。
新增 `nw-bi-*` 前缀，只保留共享的 h3 `nw-modal-title`。

**改动**

- `ui/batch-import-modal.ts`（1882 → 1726 行）：工具类引用从 365 处降到 **0**；8 个死类
  （`nw-empty-hint` / `nw-setting-card` / `nw-tag-container` / `nw-chip` / `nw-result-card` /
  `nw-result-number` / `nw-label-md` / `nw-scroll-box`）连同 `nw-text-muted` / `nw-text-sm-muted` /
  `nw-flex-*` / `nw-drop-area` / `nw-is-dragover` / `nw-row-hover` 一并清掉。
- `styles-src/28-batch-import.css`（新增 1051 行）承载 `nw-bi-*`：页签、步骤条、来源卡、匹配列表、
  扫描进度、结果统计卡、标签行、历史记录、Vault 文件/文件夹选择器、空态、按钮组。
  动态值走 CSS 变量（`--nw-bi-pct` 进度条宽度），进度脉冲自带 `@keyframes nw-bi-pulse`
  （原代码内联 `animation:pulse` 指向从未定义的动画，`css-animation-integrity` 用例要求有 `@keyframes`）。
- 新增两个私有方法收敛重复拼装：`getStatusTone(status)`（processing/completed/failed/cancelled/pending
  五档映射到 CSS 修饰类）与 `addStatCard(container, label, value, tone)`（结果区统计卡）。

**关键发现：Obsidian 默认样式比单个语义类更具体**

首轮像素比对出现不可归因差异（页签选中文字变黑、搜索框边框色异常、picker 1px 焦点环）。实测计算样式后定位到
选择器特异性：`.modal button`(0,1,1)、`input[type=text]`(0,1,1) 都高于 `.nw-bi-xxx`(0,1,0)，
于是语义类里同名的 `color` / `border-color` 被 Obsidian 基础样式盖掉，只有 `border-bottom-color` 这类
没被覆盖的属性生效。

修法沿用仓库既有约定（`styles-src/00-header.css:13` 注释：`.nw-scope` 命名空间提供 (0,0,2,0) 特异性）：
把 28 号样式全部 **173 条规则**机械加 `.nw-scope ` 前缀（脚本按大括号深度跟踪，跳过 `@keyframes`；
文件内无 `@media`/`@supports`，无遗漏顶层选择器）。加作用域后 picker 与 step5-history 两组像素差异回到 0。

作用域带来两处副作用，均已按「渲染等价」原则修正：

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 作者字段变成无框纯文本 | `.nw-bi-meta-input` 原声明 `border:none;background:transparent;padding:0;outline:none;font-size:12px`，作用域后压过原生 input | 只留 `width:100%`，保留 Obsidian 原生输入框外观——旧代码挂的是未定义类，实际渲染的就是原生 input |
| picker 950px 差异 | 焦点态：`document.activeElement` 是输入框，带来 `outline: rgb(152,115,247) solid 1.6px` + `box-shadow: 0 0 0 2px`；同名旧式 clone 无焦点故无差异 | 采集脚本在每个 picker 截图前 `document.activeElement?.blur()`；非 CSS 回归 |

**像素快照**（before = Slice H 前构建，after = 当前构建；1440×2600，DSF=1；产物在
`D:\nw-dev-vault\_visual-h\{before,after,diff}`，不在仓内）：

| 目标 | 差异 | 归因 |
| --- | --- | --- |
| 文件选择器 / 文件夹选择器 | 0.000% | `nw-scope` 作用域后与旧内联样式像素级等价 |
| 历史记录（第二步） | 0.000% | 同上 |
| 导入表单（第二步） | 0.541% | 书名/作者输入框 1px 行高差异（原生 input 恢复后仍存的字形高度差） |
| 文件选择（第一步） | 0.28% | 卡片行高 1px 级差异 |
| 扫描结果（第四步） | 7.254% | 结果卡与统计卡按设计补真（此前是内联拼装 + 死类） |
| 空态（第一步） | 11.321% | 空态容器补真，高度 +40px |
| 空态（最近项目） | 14.261% | 同上，卡片间距统一 |
| 生成选项（第三步） | 32.132% | 最大项：卡片/标签/开关/主按钮全部由内联样式转语义类并补真 |

**门禁**：`typecheck` 0 错；`check:inline-styles` 通过；`check:utility` 报出 13 条零引用定义
（本 slice 删掉引用后暴露），已从 `styles-src/10-entity-and-utilities.css` 删除，定义 373 → 360、
使用 3483 → 3118；`check:bundle` styles.css 639017 → 659626（+20609，全部为 `nw-bi-*` 段）；
`check:css` 首轮 hardcoded hex / rgbHsl 各 +8，改走 `var(--nw-info|success|warning|danger)` 与
`color-mix(in srgb, var(--nw-*) 15%, transparent)` 后回到基线，唯一类 +154（全为 `nw-bi-*`）。
四份基线（`.css-baseline.json` / `.bundle-baseline.json` / `.utility-classes-baseline.json`）均已
`--update-baseline --note` 说明。

**教训**：语义类不是「加了就一定生效」——`.modal button`、`input[type=text]` 这类 Obsidian 基础选择器
带元素限定符，单类权重(0,1,0)永远输。弹窗内构件要么挂 `.nw-scope`（(0,0,2,0)），要么用双类，
否则会被静默覆盖，且截图差异看起来像「设计改动」。

**进度口径修复（2026-12-02）**：`engine/batch-import-manager.ts#getProgress()` 原先把 cancelled/failed 任务的
中途 `progress`（常见 10/50/80）计入分子，批次取消或失败后整体进度停在半途；现在按终态计满，
新增 `finishedTasks`（completed + failed + cancelled），`overallProgress` 对每个任务取有效进度
（终态 100，其余 clamp 到 0–100）再求平均。`ui/batch-import-modal.ts` 的总进度文案改用
`finishedTasks/totalTasks`，统计卡里的 `completedTasks` 仍表示成功数。回归用例见
`tests/unit/engine/batch-import-cancel.test.ts` 第 3 条。

### 3.12 Slice I：读书拆解详情弹窗（`nw-kd-*`）

**范围**：`ui/knowledge-detail-modal.ts`（1707 行，7 个页签：概览 / 风格 / 节奏 / 技巧 / 结构 / 人设 / 伏笔）。
改造前含 `nw-u-*` 工具类 294 处、120 组 `cls` 组合、17 处内联 `style:`。

**改动**
- 120 组 `cls` 组合（234 处 `cls:`）→ 122 个 `nw-kd-*` 语义类；`nw-u-*` 与共享原子类
  （`nw-card-lg` / `nw-stat-*` / `nw-section-heading` / `nw-text-*` / `nw-btn-outline` /
  `nw-bar-track-*` / `nw-scroll-card-*` / `nw-flex-*` …）残留均为 0。
- 新增 `styles-src/29-knowledge-detail-modal.css`（约 200 条规则），**全部加 `.nw-scope ` 前缀**：
  `onOpen` 早已给 `modalEl` 挂 `nw-scope`（`ui/knowledge-detail-modal.ts:202`），叠加后特异性
  (0,2,0)，压得过 Obsidian 的 `.modal button`(0,1,1) 与 `input[type=text]`(0,1,1)——H 的教训直接复用。
- 17 处内联样式清零：页签/按钮/徽标/状态图标改 `--active`、`--on`、`--top`、`--resolved` 修饰类；
  进度条宽度改用 CSS 变量 `--nw-kd-pct`（`el.style.setProperty` 不算内联样式，门禁只匹配
  `style:` / `style="` / `setAttribute`）；颜色全部走令牌（`--nw-danger` / `--nw-info` /
  `--nw-success` / `--nw-warning`），三线「感情线」的粉色仓库无令牌，用 `var(--color-pink)`；
  置信度徽标底色 `color-mix(in srgb, currentColor 13%, transparent)` 替代原来的 `${color}22` 拼接。
- 三线行旧代码写的是 `style: 'margin-bottom:12px;&:last-child{margin-bottom:0}'`——内联里的
  `&:last-child` 本来就不生效。新样式**故意不加 `:last-child` 归零**，保持像素一致（记录在注释里）。

**像素与计算样式（`D:\nw-dev-vault\_visual-i\{before,after,diff}`，1440×1000、DSF=1，弹窗 clip 900×860 级）**

| 页签 | 像素差异 | 计算样式 |
| --- | --- | --- |
| 概览 / 风格 / 节奏 / 技巧 / 结构 / 人设 / 伏笔 | **全部 0.000%（diffPx = 0）** | 7 页签 44 个属性、85/66/30/58/255/27/47 个节点**全部 0 差异** |

这是 A–I 九个 slice 里唯一一次**纯等价重构**：没有补真，也没有修死类（该文件 161 个类 token 在
`styles.css` 里全部有定义），所以 before/after 应当逐像素相同，实测也确实相同。

**门禁**：`typecheck` 0 错；`check:inline-styles` 通过；`check:utility` 报出 30 条零引用工具类
（本 slice 删掉引用后暴露），已从 `styles-src/10-entity-and-utilities.css` 删除，定义 360 → 330、
使用 3118 → 2824；`check:bundle` styles.css 659626 → 675920（+16294，全部为 `nw-kd-*` 段，
main.js 因类名缩短下降 6126）；`check:css` 唯一类 3575 → 3692（+117 全为 `nw-kd-*`），
硬编码 hex 165 / rgbHsl 187 保持在基线内。三份基线均已 `--update-baseline --note` 说明。

**教训**
- 采集链路：设置面板在 Obsidian 1.14.5 是**独立 BrowserWindow**（CDP 里 `about:blank` 那个 page），
  插件导航项文字是 `Novel Writer AI`，卡片 `.nw-kb-book-card` 点开才是详情弹窗；
  主窗口里同名卡片属于知识库管理视图，点了不弹窗。截图要 clip 到 `.modal` 里 textContent 含「概览」的那个。
- 该弹窗模块是**懒加载**的，源码钩子挂在它自己文件里永远不会执行；`getAllBooks()` 还是 async。

## 3.13 启动孤儿向量清理口径（2026-12-01）

入口：`main.ts:1467` 启动期 `knowledgeBaseManager.sweepOrphanVectorArtifacts()`，
实现 `services/knowledge-base-manager.ts:628`。

| 场景 | 口径 |
| --- | --- |
| 索引为空 + 书籍目录也为空 | 删掉 `data/knowledge-vectors/*.json`（派生数据，书确实都删了） |
| 索引为空 + 书籍目录还有书 | 一个都不删（索引损坏/待重建，删了会丢全部向量） |
| 索引有条目 + 目录不在 | 删该向量 + 移除失效索引条目 |
| 索引/目录都没有该 id | 只告警，不动（目录可能只是临时移走） |
| **`canon:<项目>` 虚拟书** | **永不清理**：它不在知识库索引里，但「同人考据」「语料库原料」都写在它的向量文件里，删掉就再也没法重建 |

- canon 向量文件名是稳定哈希（`canonVectorStorageId`），bookId 只在文件内容里，
  所以判定要读一遍 JSON（`isCanonVectorFile`）；读不出来的按普通文件处理，保持原清理口径。
- 踩坑记录（P0–P3 实机验收）：验收脚本种了 `canon:验收语料` 向量文件，插件启动后
  内存里能读到 3 条样本，但磁盘文件已被清理（`seedExists:false`）；点「从拆解结果构建」时
  `reloadIfChanged` 按新签名重载 → 读到 0 个文件 → 样本归零 → 只弹「没有可用的拆解结果」，
  语料库永远空。单测 `tests/unit/services/knowledge-base-orphan-vectors.test.ts` 已覆盖两个分支。

## 4. 后续 slice 清单

| # | Slice | 文件 | 目标 |
| --- | --- | --- | --- |
| ~~B~~ | ~~书籍工具栏与卡片~~ | ~~已完成 2026-11-16~~ | ~~工具类 39 → 0~~ |
| ~~C~~ | ~~详情公共构件 + 概览页~~ | ~~已完成 2026-11-16~~ | ~~详情主战场第一刀~~ |
| ~~D~~ | ~~详情外壳与页签条~~ | ~~已完成 2026-11-16~~ | ~~工具类 239 → 175~~ |
| ~~E~~ | ~~详情各页签内容区（文风/节奏/技巧/结构/角色/伏笔/商业/易读性）~~ | ~~已完成 2026-11-17~~ | ~~工具类 866 → 126~~ |
| ~~E-补~~ | ~~开发 vault 运行期数据解耦 + 已拆解样本书（✅ 2026-11-17）~~ | ~~`scripts/dev-vault.mjs`~~ | ~~见 §3.8.1~~ |
| ~~F~~ | ~~题材/配置页~~ | ~~`ui/views/kb-config-panel.ts`，已完成 2026-11-17~~ | ~~工具类 86 → 0~~ |
| ~~G~~ | ~~弹窗（导入 / 编辑书籍 / 题材编辑 / 批量操作）~~ | ~~`ui/views/knowledge-base-modals.ts`，已完成 2026-11-17~~ | ~~工具类 249 处 → 0~~ |
| ~~H~~ | ~~批量导入弹窗（独立命名空间）~~ | ~~`ui/batch-import-modal.ts`，已完成 2026-11-17~~ | ~~工具类 365 处 → 0~~ |
| ~~I~~ | ~~读书拆解详情弹窗（`nw-kd-*`）~~ | ~~`ui/knowledge-detail-modal.ts`，已完成 2026-11-17~~ | ~~工具类 294 处 → 0，像素 0 差异~~ |

每个 slice 都必须走规范 §4 的六步（含 before/after 快照比对）。
