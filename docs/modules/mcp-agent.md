# MCP / Agent 模块（服务管理 · 运行时桥接）

> 状态：stable（第 160 轮复审完成）｜ 最后更新：2026-12-01 ｜ Owner：trae

## 1. 定位

- 用户视角：把外部 MCP 服务（本地 stdio 子进程 / HTTP 端点）接进 Agent，让 Agent 能调用第三方工具；一个面板完成增删改测与链路自检。
- 代码入口：
  - 管理面：`ui/mcp-manager-modal.ts`、`ui/mcp-server-form-modal.ts`、`ui/mcp-file-picker-modal.ts`、`ui/settings/mcp-section.ts`、`ui/settings/agent-section.ts`
  - 运行时：`engine/agent/harness/mcp-manager.ts`、`mcp-client.ts`、`mcp-stdio-transport.ts`、`mcp-http-transport.ts`、`mcp-tools.ts`、`mcp-runtime-stats.ts`
  - 共享纯函数：`shared/mcp-config.ts`、`shared/mcp-launch.ts`、`shared/mcp-file-browse.ts`、`shared/mcp-example-server.ts`
  - 装配点：`ui/agent-workbench-view.ts`（装配会话时 `connectMcpServers`，关闭/重启时 `closeMcpClients`）
- 数据/配置：`settings.mcpServers`（`McpServerConfig[]`）；示例程序落在 `<vault>/mcp-example/server.mjs`；会话调用统计只在内存（`mcp-runtime-stats`）。
- 样式：`styles-src/15-late-fixes.css` 的 `.nw-mcp-*`。

## 2. 现状（事实）

- 管理中心按 `settings.mcpServers` 渲染卡片：状态徽标、启动命令、会话调用次数/最近错误、工具清单展开、测试/启停/编辑/删除。
- 「生成示例服务」落地 `shared/mcp-example-server.ts` 的脚本并注册为 `nw-example`，随后自动探测。
- 探测走 `probeMcpServer`：连接 → `tools/list` → 关闭，失败原因原样回显（含子进程报错）。
- 会话装配时 `connectMcpServers` 连接全部启用服务（失败重试一次，失败不抛，只发警告 Notice）；工具以 `mcp__<服务ID>__<工具>` 形式并入 Harness；视图关闭/重启时统一 `close` 释放子进程。
- 工具调用统计：`recordMcpCall` 记录调用/失败/最近错误；只读（`kind: 'read'`）失败重试一次，写类不重试。

## 3. 问题清单（第 160 轮）

| 编号 | 级别 | 现象 | 修复 | 状态 |
| --- | --- | --- | --- | --- |
| M-01 | P1 | 参数里的空格路径经表单 `join(' ')` / `parseMcpArgs` 往返后被拆断，stdio 服务起不来 | 新增 `stringifyMcpArgs`（复用 `quoteLaunchArg`），表单初始值与文件选择回调统一使用 | done |
| M-02 | P1 | 编辑服务时把 ID 改成已存在的 ID，写盘后被 `normalizeMcpServers` 去重，静默丢失一条配置 | 新增 `hasMcpServerIdCollision`，新建与编辑都查重（编辑忽略自身） | done |
| M-03 | P1 | 管理中心保存失败无任何提示，内存已改、磁盘未落 | `save()` 返回 boolean，失败回滚内存并 `showErrorNotice`（新增 `settings.mcp.saveFailed` 双语键）；`createExample` 用返回值短路 | done |
| M-04 | P1 | 「全部测试」用 `fill({ id: 'x' })` 造失败项，提示里出现编造的服务名与空原因 | 删除假汇总，改为逐项探测；失败信息由真实 `probeOne` Notice 给出 | done |
| M-05 | P2 | 顶部「本次已连上 N 个」含已删除/已停用服务 | 只统计当前列表内启用且探测成功的服务 | done |
| M-06 | P2 | 删除时先保存重绘、再清理探测状态，残留计数与展开态 | 删除前清理 `probes` / `expandedTools` | done |
| M-07 | P2 | 每次测试连接整面板重绘，滚动位置跳回顶部 | `render()` 保存并恢复 `contentEl.scrollTop` | done |
| M-08 | P2 | 状态徽标只有 emoji，已连接/失败/未测试视觉权重相同 | 徽标加 `is-ok` / `is-failed` / `is-probing`，按语义色着色 | done |
| M-09 | P2 | 探测返回时弹窗已关闭仍向已卸载 DOM 重绘；串行「全部测试」关窗后继续跑 | `probeOne` / `probeAll` 判断 `contentEl.isConnected` 后停止 | done |

## 4. 关键决策

- 2026-12-01：参数序列化复用 `quoteLaunchArg` 而不是新写转义规则——保证预览、表单、解析三处同一口径。
- 2026-12-01：ID 冲突判定放进 `shared/mcp-config.ts` 纯函数，便于单测与后续复用（设置分区/导入导出）。
- 2026-12-01：保存失败提示走 i18n 键（`settings.mcp.saveFailed`），不在 UI 层新增中文字面量，保持棘轮不升。
- 2026-12-01：删除配置不加二次确认——只删配置、不删程序与数据，可重加；确认框留给破坏性操作。
- 2026-12-01：不变更 MCP 协议握手、连接重试策略与 `sideEffect` 语义（连接失败重试一次是有意设计）。

## 5. 验收记录

| 日期 | 操作 | 结果 | 证据 |
| --- | --- | --- | --- |
| 2026-12-01 | 静态 + 功能复审（管理面/表单/文件选择器/运行时桥接） | 4 个 P1 + 5 个 P2 已修 | 本页 §3 |
| 2026-12-01 | 定向单测 6 个文件 | 51 用例通过 | `npx vitest run tests/unit/shared/mcp-{launch,config}.test.ts tests/unit/ui/mcp-*.test.ts tests/unit/engine/mcp-{bridge,runtime-stats}.test.ts` |
| 2026-12-01 | `typecheck` / `lint` / `build` / `check:i18n` / `check:view-tests` / `check:jsdoc` / `check:silent-failures` | 全绿（i18n 棘轮 202 文件 / 4997 条不升） | 见 preflight 记录 |

## 6. 测试清单

- 纯逻辑：`tests/unit/shared/mcp-launch.test.ts`（参数往返/启动推断/预览）、`tests/unit/shared/mcp-config.test.ts`（ID 冲突）、`tests/unit/shared/mcp-file-browse*.test.ts`
- 运行时：`tests/unit/engine/mcp-bridge.test.ts`、`tests/unit/engine/mcp-runtime-stats.test.ts`、`tests/unit/engine/mcp-stdio-integration.test.ts`、`tests/unit/engine/mcp-example-server-e2e.test.ts`
- UI：`tests/unit/ui/mcp-manager-ui.test.ts`（可导入 + ID 推断）、`tests/unit/ui/mcp-section-i18n.test.ts`
- 实机：reload 后检查——空列表、生成示例、测试连接成功/失败徽标配色、编辑改 ID 撞车报错、磁盘只读时保存失败回滚。

## 7. 剩余 backlog（P2/P3）

- [ ] `mcp-manager-modal.ts` / `mcp-server-form-modal.ts` 全量迁 i18n（独立切片，当前只保证不新增中文字面量）。
- [ ] 服务卡片拆分与并行探测（多服务时「全部测试」串行等待）。
- [ ] HTTP 服务自定义请求头/鉴权（当前仅端点 URL）。
- [ ] 工具调用历史（当前统计只到次数/最近错误，无逐次记录）。
- [ ] 删除配置加可选「撤销」而不是确认框。

## 8. 交接备注

- 下一轮若继续 MCP：先看 §7 的 i18n 切片与并行探测；改动管理面注意 `render()` 全量重绘的滚动/展开态保持。
- 已知坑：`settings.mcpServers` 读取必须走 `normalizeMcpServers`，原始数组可能含重复 ID 与非法项；写盘前先查重。
