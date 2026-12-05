# 项目协作指令（插件仓 · ZCode / Trae / DSH）

> 本文件供 ZCode / Trae / DSH 在插件仓会话自动加载；只做入口，规范正文在 Vault 根 `PROJECT-RULES.md`。

1. **会话开始只读** `../../../PROJECT-RULES.md` 的 `<!-- HANDOFF:START -->` 块。这是 ZCode / Trae / DSH 三方的唯一交接快照。
2. **会话开始时领任务（任务板，不轮询）**：`node scripts/board.mjs next --me zcode|trae|dsh`
   - 有任务 → 按任务里的 `scope`（写范围）与 `accept`（验收）执行；**此时已自动持有写范围锁**
   - 无任务 → 立即返回，不要等待、不要轮询
   - 完成 `board.mjs done <id> --me <me> --evidence "commit abc; 测试 N 条通过"`；做不完 `fail` 或 `release`
   - 看板 `board.mjs status`；规范见 `docs/COLLABORATION-AUTOMATION.md`（v2，任务板取代 30 分钟轮询）
3. **若 `novel-mailbox` MCP 可用**：调用 `read_messages({ unread_only: true, mark_read: true })` 读取同伴留言（身份见 §2.5：ZCode=zcode、Trae=trae、DSH=dsh）。**信箱只用于进度同步与讨论，不再派发任务**。
4. 需要细节时按快照「详情」跳转 §三 / §七或本仓 `docs/`。**不要**为了解其他方进度去遍历 `.trae/documents/`、`.trae/specs/`、`.zcode/plans/` 或对方生成的报告。
5. **结束会话前**：
   - 更新快照：`node scripts/handoff.mjs --from zcode|trae|dsh --stage "..." --delivered "..." --doing "..." --next-zcode "..." --next-trae "..." --next-dsh "..." --ask "..."`
   - 给其他两方发摘要（`to` 按需选 `trae` / `zcode` / `dsh`，三方都要知道时用 `all`）：`send_message({ to: "trae", subject: "交接摘要", body: "改了什么 / 下一步 / 需要你做什么" })`
6. 代码与 git 是唯一真相源；质量数字以 `docs/progress/program-status.json` 为准。
7. **可自行 `git push`**（2026-11-11 用户放行）；**`tag` / `Release` 仍需用户明确确认**；`E2E_REWRITE=1` 仍需用户明确确认（**当前无脚本消费该变量**——`rewrite-chapters` spec 已随「九霄逆脉行」下线，保留本条仅作破坏性 E2E 的通用红线）。
8. 完整协作规范见 Vault 根 `PROJECT-RULES.md`；结构路线见 `docs/PLAN.md`。

## 附：本仓作为独立 DSH 工作区（2026-11-17 起）

用户已确认：**直接在插件仓根开 DSH 工作区**，不要在 vault 根开工作区做插件开发。

- **工作区目录**：`D:\小说工坊\小说工坊\.obsidian\plugins\novel-writer-ai`（cwd = 本仓根）
- **本仓是独立 git 仓**（remote `novel-writer-ai`），vault 的 `.gitignore` 忽略整个 `.obsidian/`，
  两边互不跟踪：在本仓 `git` / `npm` 命令都不需要 `cd`。
- **日常开发不需要 vault**：`typecheck` / `lint` / `test` / `build` / `preflight` 全在本仓内完成。
- **界面级验证直接在写作 vault（`D:\小说工坊\小说工坊`）做**（2026-12-02 用户决定，废除此前的
  `D:\nw-dev-vault` 独立开发库机制）：本仓就装在该 vault 的 `.obsidian/plugins/novel-writer-ai`，
  `npm run build` 产物直接落在这里，Obsidian 重载插件即生效，**不需要任何同步步骤**。
  - 开发库此前缺真实项目，实测几何/截图与用户实际使用场景不一致，结论不可信——这是废除原因。
  - 界面验证允许在写作 vault 内建测试项目/测试书/缓存；截图与探针产物放 `tmp/` 或项目内临时目录，
    用完清理，不入库。
  - 需要新的验证/截图脚本时，**直接在本仓 `scripts/` 新建**（按真实使用场景写），
    不要依赖已删除的 `scripts/dev-vault.mjs`。
  - 现成工具：`npm run probe:ui -- --list` 列命令；`npm run probe:ui -- --command=<命令ID> --expect="w=520" --expect="leftGap=rightGap"`
    打开弹窗、量真实几何、断言后自动关闭（只读，不写数据）。
- **`obsidian eval` 的路径口径不受工作区 cwd 影响**：它运行在 vault 内，
  读脚本仍用 vault 相对路径，如 `.obsidian/plugins/novel-writer-ai/scripts/xxx.js`。
- **截图/界面实测要落到真实使用场景**：在写作 vault 里用真实项目（或真实项目等价的数据）验证，
  不要用空库/占位项目得出「看起来没问题」的结论；测量优先取 `getBoundingClientRect()` 等实际几何，
  而不是只看 CSS 规则推断。
- 提交前跑 `npm run preflight`（门禁清单以 `docs/STANDARD.md` §三 与 `package.json` 为准），视觉改动另跑 `node scripts/check-visual-diff.mjs`。
- **开发规矩与验收标准唯一口径**：`docs/STANDARD.md`（元规则 / 规矩 R-ID / 三级 DoD / 门禁表 / 豁免机制）。与其冲突时按该文 §0.1 仲裁顺序处理；新增门禁不登记 §三 会被 `check:standard-map` 拦下。

## 附：固化文档随码更新（2026-11-28 规矩，用户要求固化）

- `docs/audits/` 里的文档分两类：**活文档**（文件名含 `-flow` / `-map` / `-reference` / `-guide`，
  会被后续优化当设计依据）与**历史快照**（`*-audit.md` 等时间点报告，允许过期）。
- 活文档必须随软件优化同步更新——`check:doc-anchors` 门禁已把这条变成强制：
  活文档里引用的代码路径 / 设置字段被移动、改名、删除时 preflight 直接拦。
- 改代码前若依赖某份固化文档的结论，先确认它的锚点仍在（跑 `npm run check:doc-anchors`）；
  历史记述引用已删除的路径时，行内加 `<!-- anchor-ok: 历史记述 -->` 豁免。
- 过期的活文档宁可改名降级为 `*-snapshot.md`，也不要留着误导后续优化。

## 附：每次改码后的真实运行时验收（2026-12-06 规矩，用户要求固化）

- **凡改了插件代码（`ui/` / `services/` / `engine/` / `shared/` / `main.ts` 等），交付前必须在真实 Obsidian 里跑一遍用户路径**：
  1. `npm run build` → `obsidian plugin:reload id=novel-writer-ai`，并**重新打开受影响的视图**（或 `disablePlugin` + `enablePluginAndSave` 强重载）；`plugin:reload` 不会替换已打开视图里的旧闭包，必须确认运行时行为已是新代码；
  2. 用 Obsidian CLI / 插件做实际操作（打开视图/弹窗、键盘操作、真实发送；需要项目时建临时项目，用完删除并清理会话存档）；
  3. `obsidian dev:errors` 与 `obsidian dev:console level=error` 抓使用阶段的开发者控制台 / 模型输出错误，有错先修；
  4. 单测与 preflight 全绿不等于验收完成；交付说明必须写真实运行时证据与未覆盖限制（例如原生 Menu 在受控会话中不渲染）。
- **真实 API**：云端密钥为 `aes256v2` 锁定态时，用本机 Ollama（`http://localhost:11434`）走真实调用；临时切换供应商后必须恢复原配置。

