# 门禁与脚本（生成物）

> 由 `npm run gen:docs` 从 `package.json` 生成，禁止手改。

## 脚本表

| 命令 | 说明 |
|---|---|
| `npm run analyze:bundle` | — |
| `npm run any:baseline` | — |
| `npm run audit:deps` | 生产依赖安全审计 |
| `npm run automation:advise` | — |
| `npm run bench:hotpath` | getFiles 热路径基准 |
| `npm run build` | 版本同步 + 模板生成 + CSS 拼接 + esbuild 打包 |
| `npm run build:release` | 本地发布构建（preflight:release） |
| `npm run build:styles` | 拼接 styles-src → styles.css |
| `npm run check-engines` | EngineRegistry 实例白名单/超限检查 |
| `npm run check:agent-coverage` | — |
| `npm run check:any` | — |
| `npm run check:automation` | — |
| `npm run check:bad-regex` | — |
| `npm run check:bundle` | — |
| `npm run check:changelog` | — |
| `npm run check:cjk-keep` | — |
| `npm run check:class-collision` | — |
| `npm run check:command-handlers` | — |
| `npm run check:coverage` | — |
| `npm run check:css` | CSS 预算与命名棘轮 |
| `npm run check:decon` | — |
| `npm run check:deps` | 分层依赖与循环依赖（棘轮） |
| `npm run check:doc-anchors` | — |
| `npm run check:docs` | 文档索引/链接/版本/编码检查 |
| `npm run check:engine-msg` | — |
| `npm run check:feature-split` | — |
| `npm run check:format-contracts` | — |
| `npm run check:func` | — |
| `npm run check:hotpaths` | 热路径全库扫描检查 |
| `npm run check:i18n` | — |
| `npm run check:inline-styles` | 内联样式基线棘轮 |
| `npm run check:jsdoc` | 注释覆盖率（棘轮） |
| `npm run check:linked-scenarios` | 联动场景文档锚点检查 |
| `npm run check:list-judgment` | — |
| `npm run check:obsidian-api` | — |
| `npm run check:obsidian-review` | — |
| `npm run check:prod` | — |
| `npm run check:program` | 校验进度报告与台账一致 |
| `npm run check:project-standard` | — |
| `npm run check:published` | — |
| `npm run check:relationship-authority` | 关系数据权威源契约检查 |
| `npm run check:release` | 发布资产/版本/tag/worker/模板嵌入一致性校验 |
| `npm run check:release:notes` | — |
| `npm run check:release:remote` | — |
| `npm run check:report-content` | — |
| `npm run check:review-warn` | — |
| `npm run check:secrets` | — |
| `npm run check:silent-failures` | 用户操作型静默失败检查 |
| `npm run check:standard-map` | — |
| `npm run check:styles` | 校验 styles.css 与 styles-src 一致 |
| `npm run check:support-qr` | — |
| `npm run check:template-parity` | — |
| `npm run check:templates` | 校验模板生成物与 assets 一致 |
| `npm run check:test-standard` | — |
| `npm run check:utility` | nw-u- 工具类体系：重名后缀/死引用/死定义/基线只降不升 |
| `npm run check:view-tests` | — |
| `npm run check:workers-inline` | — |
| `npm run check:write-entry` | — |
| `npm run css:baseline` | 更新 CSS 基线 |
| `npm run css:cleanup` | CSS 清理审计 |
| `npm run css:stats` | CSS 统计 |
| `npm run dev` | watch 构建 |
| `npm run eval:cowrite-local` | 本地协同评估 |
| `npm run eval:fingerprint` | 指纹检索评估 |
| `npm run eval:humanness` | 人味基准评估 |
| `npm run eval:quality` | 质量基准评估 |
| `npm run eval:rag` | RAG 检索评估 |
| `npm run gen:docs` | 生成 docs/generated/* |
| `npm run gen:engine-msg` | — |
| `npm run gen:support-qr` | — |
| `npm run gen:templates` | 把 assets/template-scaffold 嵌入 shared/template-scaffold-assets.generated.ts |
| `npm run gen:workers-inline` | — |
| `npm run handoff` | — |
| `npm run inline:baseline` | 更新内联样式基线 |
| `npm run lint` | ESLint（obsidianmd 推荐规则） |
| `npm run preflight` | 本地总门禁 |
| `npm run preflight:release` | 发布前门禁：preflight + 覆盖率 |
| `npm run probe:ui` | 写作 vault 界面实测：打开弹窗量真实几何并断言（只读） |
| `npm run program:render` | 渲染专项进度报告 |
| `npm run release:notes` | — |
| `npm run release:notes:apply` | — |
| `npm run release:rehearsal` | — |
| `npm run sample:human` | 真人样文抽样 |
| `npm run test` | Vitest 全量（单元 + 集成） |
| `npm run test:cov` | Vitest + 覆盖率门禁 |
| `npm run test:e2e` | Playwright（含 Electron 真实链路） |
| `npm run test:e2e:headed` | Playwright 有头模式 |
| `npm run test:e2e:report` | 查看 Playwright 报告 |
| `npm run test:e2e:ui` | Playwright UI 模式 |
| `npm run test:journey` | — |
| `npm run typecheck` | tsc --noEmit |
| `npm run version:sync` | 同步 package.json 版本到 manifest.json 与 versions.json |
| `npm run visual:diff` | — |

## preflight 展开

```text
01. npm run typecheck
02. npm run lint
03. npm run check:obsidian-review
04. npm run check:review-warn
05. npm run test
06. npm run check:templates
07. npm run check:template-parity
08. npm run check:styles
09. npm run check:css
10. npm run check:class-collision
11. npm run check:inline-styles
12. npm run check:utility
13. npm run check:obsidian-api
14. npm run check:secrets
15. npm run check:deps -- --baseline .arch-baseline.json --require-baseline
16. npm run check-engines
17. npm run check:program
18. npm run check:relationship-authority
19. npm run check:silent-failures
20. npm run check:hotpaths
21. npm run check:format-contracts
22. npm run check:bad-regex
23. npm run check:write-entry
24. npm run check:linked-scenarios
25. npm run check:automation
26. npm run check:jsdoc
27. npm run check:any
28. npm run check:command-handlers
29. npm run check:view-tests
30. npm run check:test-standard
31. npm run check:i18n
32. npm run check:engine-msg
33. npm run check:cjk-keep
34. npm run check:report-content
35. npm run check:list-judgment
36. npm run check:changelog
37. npm run check:docs
38. npm run check:doc-anchors
39. npm run check:standard-map
40. npm run check:support-qr
41. npm run check:workers-inline
42. npm run check:agent-coverage
43. npm run build
44. npm run check:bundle
45. npm run check:release
```

## 说明

- `npm test` 是 npm 内置脚本调用，等价于 `npm run test`。
- `preflight` 不含覆盖率；发布前用 `preflight:release`。
