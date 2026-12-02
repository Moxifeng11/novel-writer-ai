# ~~独立开发 vault~~（已下线 · 2026-12-02）

> **状态：已废弃，不再是开发规矩。** 本文仅作历史留存，说明这套机制曾存在、为什么被废除。
> 当前口径见 `AGENTS.md`：**界面级验证直接在写作 vault（`D:\小说工坊\小说工坊`）做**。

## 为什么废除

2026-11-17 建立 `D:\nw-dev-vault` 的初衷是「开发与写作数据解耦」，避免测试数据污染真实设置。
实际运行近一个月后暴露了三个问题，均由用户 2026-12-02 判定为不可接受：

1. **验证结论与实际使用场景偏离**（决定性原因）。开发库长期没有真实项目数据，
   「新建长篇小说项目」「黄金开篇工坊」这类依赖项目上下文的弹窗在开发库里打开时，
   实际走的是空态分支。据此得出的「布局正常」判断在真实写作 vault 里不成立——
   用户实测发现的侧抽屉弹窗缝合态（`nw-modal` + `nw-side-drawer` 双套 CSS 冲突），
   在开发库里因为没项目、弹窗根本没渲染到同样形态而未被发现。
2. **产物同步多一步且易失真**。插件目录是真实目录（非 junction），`npm run build` 不自动生效，
   必须额外 `dev-vault.mjs sync`。忘记同步就加载旧 bundle，历史上反复造成「代码加了却打不开」、
   「修了但在旧产物上验证」的假绿/假红。默认路径还曾指向 `C:\Users\admin\nw-dev-vault`（空库），
   与真实开发库 `D:\nw-dev-vault` 不一致，进一步制造幻觉。
3. **维护成本高于收益**。同步脚本、4 个专用 E2E spec、globalSetup 自动同步、文档里成百处
   `D:\nw-dev-vault\_visual-*` 截图路径，都是围绕「一份隔离的假库」建立的间接层；
   而本仓本来就装在写作 vault 里，直接用真实库可以少一层、且结论可信。

## 现在的做法（唯一口径）

| 环节 | 做法 |
| --- | --- |
| 代码/门禁 | 仍全在本仓内完成，不需要任何 vault |
| `npm run build` | 产物直接写入本仓，也就是写作 vault 的插件目录，**无需同步** |
| 界面级验证 / 截图 | 直接在写作 vault 用真实项目验证；需要复现特定状态时可临时新建测试项目 |
| 测试数据 | 允许写入写作 vault；截图与探针产物放 `tmp/` 或项目内临时目录，用完清理，不入库 |
| 新的验证脚本 | 直接在本仓 `scripts/` 新建，按真实使用场景写，不要依赖已删除的 `dev-vault.mjs` |
| Obsidian 重载 | `obsidian plugin:reload id=novel-writer-ai`，或命令面板「重载应用」 |

## 一并下线的东西

- `scripts/dev-vault.mjs`（init / sync / status / verify / reset-data 全部命令）
- `scripts/distill-e2e-probe.mjs` 的 `D:/nw-dev-vault` 默认值（改为必须显式指定 vault）
- `tests/e2e/dev-vault-*.spec.ts` 四个专用 spec 与 `playwright.config.ts` 对应 project
- `tests/e2e/global-setup.ts` 的 `E2E_DEV_VAULT` 自动同步逻辑
- `D:\nw-dev-vault` 目录本身（可按需手工删除，仓库不再引用）

## 历史快照说明

`docs/modules/`、`docs/planning/`、`docs/audits/` 里仍能看到 `D:\nw-dev-vault\_visual-*`
这类截图路径，那都是**当时的历史记录**，不代表现在的做法，不作为任何操作依据。
