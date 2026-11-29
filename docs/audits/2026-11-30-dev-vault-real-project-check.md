# 2026-11-30 开发仓真实项目复核（第136轮启下）

> 类型：历史快照 · 真实项目复核记录
> 范围：`D:\nw-dev-vault`（开发 vault，独立运行数据）
> 约束：只写开发 vault；临时项目在 finally 删除；写作仓 `D:\小说工坊\小说工坊` 未写入。

## 方法

1. `node scripts/dev-vault.mjs sync --vault=D:/nw-dev-vault` 同步当前构建产物；
2. Playwright 规格 `tests/e2e/dev-vault-real-project.spec.ts`（`E2E_DEV_VAULT` 显式开启）：
   - 独立 `--user-data-dir` 启动 Obsidian，加载开发 vault；
   - 创建唯一命名的临时项目（`.project` + 世界观总览 + 第1章占位正文）；
   - 通过真实 `openChapterInFullWriter` 打开完整写作工作台；
   - 拖拽左分隔条 +50px，读可见宽度与 `settings.panelSizes.fwStepNav`；
   - 执行 `novel-writer-pending-bodies`，跨窗口查找侧抽屉并截图；
   - finally 删除临时项目目录与关闭会话。

## 结果

| 检查项 | 结果 |
|---|---|
| 插件在开发 vault 加载 | 通过 |
| 真实项目打开完整写作工作台 | 通过 |
| 左栏拖拽可见宽度 | `240 → 290`（+50） |
| `panelSizes.fwStepNav` 持久化 | `290`（与可见宽度一致） |
| 待确认正文侧抽屉 | 打开成功（独立弹窗窗口） |
| 证据截图 | `docs/audits/dev-vault-real-project-check.png` |
| 临时项目清理 | 已删除 |

## 未在本轮真机重复的路径

- **空章一键完成**：会调用真实 AI（开发 vault 配置的是真实渠道），本轮不消耗额度；
  该路径已由临时 vault + mock AI 的 `key-paths-oneshot` / `full-journey` E2E 覆盖，
  且 `bodyConfirmMode` 使用生产默认 `overwrite`（占位空章直接写）。
- **场景确认/操作确认弹窗**：需要先生成 sceneExpand 或触发长任务；本轮以
  `sceneConfirm`/`operationConfirm` 双语资源测试与全量 E2E 覆盖，未在真实项目里制造 AI 调用。

## 结论

开发仓真实项目验证了本轮最关键的 UI 修复（左栏拖拽即时生效且持久化）与侧抽屉真实打开路径；
写作仓保持零写入。剩余两条弹窗/一键路径建议在有额度和真实场景时由人工或 DSH 再走一遍。
