# 仓库基线（Baseline）

> 状态：活跃 · 版本：v4.96.1 · 更新：2026-11-17
> 本文只回答「仓库怎么组织、什么进版本库、用哪些命令核对」。
> 现状总览与文档读法见 [CURRENT.md](CURRENT.md)；门禁命令以 `package.json` 为准。

## 1. 仓库位置

- 工作目录：`.obsidian/plugins/novel-writer-ai`（**独立 git 仓**；vault 根是另一个仓，vault 的 `.gitignore` 忽略整个 `.obsidian/`）
- 远端：`git@github.com:Moxifeng11/novel-writer-ai.git`
- 运行平台：Obsidian 插件（桌面端 + 移动端；系统级文件保护仅桌面端）
- 界面验证 vault：`D:\小说工坊\小说工坊`（**本仓就装在这个写作 vault 内**，`npm run build` 产物直接生效，无需同步；此前的 `D:\nw-dev-vault` 独立开发库机制已于 2026-12-02 下线，见 `docs/dev-vault.md`）

## 2. 源码目录

`core/`、`engine/`、`services/`、`shared/`、`ui/`、`domains/`（`kernel`/`long`/`short`/`script`）、`types/`、`utils/`、`workers/`、`styles-src/`、`tests/`（unit/integration/e2e/benchmark）、`scripts/`。
**没有 `src/`。**

## 3. 纳入版本控制

- 插件源码、类型定义、测试源码、构建配置
- `manifest.json`、`package.json`、`package-lock.json`、`tsconfig.json`、`eslint.config.mjs`、`vitest.config.ts`、`playwright.config.ts`
- `CHANGELOG.md`、`docs/`（README、CURRENT、handbook、modules、adr、glossary、releases、generated、progress、audits、analysis、_archive、design、research、planning）
- 门禁基线：`.arch-baseline.json`、`.any-baseline.json`、`.bundle-baseline.json`、`.coverage-baseline.json`、`.css-baseline.json`、`.inline-style-baseline.json`、`.jsdoc-baseline.json`、`.obsidian-api-baseline.json`、`.view-tests-baseline.json`
- 测试说明：`tests/README.md`、`tests/e2e/README.md`

## 4. 不纳入版本控制

- 构建产物：`main.js`、`main.js.map`、`workers/`、`.hotreload`
- 依赖与覆盖率：`node_modules/`、`coverage/`
- 临时文件：`tc_*`、`tsc_*`、`diff_*`、`build_*`、截图、调试输出
- Playwright 报告与结果：`playwright-report/`、`test-results/`
- `.trae/`（跨工具过程资产；进度以 `docs/progress/program-status.json` 为准）

## 5. 历史文档策略

见 [README.md](README.md) §四。一句话：`audits/`、`analysis/`、`_archive/`、旧版 `releases/` 只追加不改写，**不作为现状依据**。

## 6. 验证命令

```bash
npm ci
npm run preflight          # 本地总门禁（步骤以 package.json 为准）
npm run preflight:release  # 发布前（含覆盖率）
npm run check:release -- --tag vX.Y.Z
```

界面运行态验证（直接在写作 vault，本仓即插件目录）：

```bash
npm run build
obsidian plugin:reload id=novel-writer-ai
obsidian eval code="app.plugins.plugins['novel-writer-ai'].manifest.version"
obsidian dev:errors
```

界面几何/截图实测（只读，自动关闭弹窗）：

```bash
npm run probe:ui -- --list                                    # 列出全部命令
npm run probe:ui -- --command=novel-writer-create-project \
  --expect="w=520" --expect="leftGap=rightGap"                # 宽度与居中断言
```

> 重载后以 `dev:errors` 为空、且新字段/命令存在为准；只看 manifest 版本可能是旧缓存。
> `probe:ui` 输出真实 `getBoundingClientRect()` 几何（宽/高/左右间距/position/padding），
> 比只看 CSS 规则可靠——2026-12-02 的侧抽屉弹窗问题就是 CSS 规则看着对、实际几何错。
