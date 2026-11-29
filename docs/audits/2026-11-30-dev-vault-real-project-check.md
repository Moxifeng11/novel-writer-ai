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

- **场景确认/操作确认弹窗**：需要先生成 sceneExpand 或触发长任务；本轮以
  `sceneConfirm`/`operationConfirm` 双语资源测试与全量 E2E 覆盖，未在真实项目里制造 AI 调用。

## 追加：空章一键复核（mock AI，2026-11-30）

`tests/e2e/dev-vault-placeholder-check.spec.ts`（`E2E_DEV_VAULT_MOCK` 显式开启）：

1. 备份开发仓 `data.json`，临时把端点指向本地 mock AI，强制 `stepGateMode=off`、`bodyConfirmMode=overwrite`；
2. 在开发仓创建临时项目 + 人物种子 + `status: pending / word_count: 0` 的占位正文；
3. 一键跑完章节（infoPlan → … → settlement 全部完成）；
4. 断言：正文文件 >50 字、原占位文本被替换、`.pending/` 目录不存在；
5. finally 还原 `data.json`、停止 mock server、删除临时项目。

结果：**通过**。说明生产默认 `overwrite` 下，占位空章不会停在待确认区。

## 结论

开发仓真实项目验证了本轮最关键的 UI 修复（左栏拖拽即时生效且持久化）、侧抽屉真实打开路径，
以及占位空章一键完成；写作仓保持零写入。确认弹窗的视觉/交互仍建议有 sceneExpand 数据时人工再看一遍。
