# 2026-11-30 非字面量 t() 审计

> 类型：历史快照 · 动态 i18n 调用评估
> 范围：check:i18n 报出的 31 处 `t(变量)` 与新增的模板/三元扫描。

## 结论

31 处非字面量调用全部可解释，未发现新的“运行时会显示键名”路径。处理分四类：

| 类别 | 数量（约） | 代表位置 | 保障 |
|---|---|---|---|
| `hasMessage(key) ? t(key) : fallback` 守卫 | 13 | `ui/co-writing/layout-assembly.ts`、`ui/full-writer/status-bar-controller.ts`、`ui/full-writer/step-render-controller.ts` | 键缺失时回落到常量 label，不会显示键名 |
| 常量映射查表 | 8 | `ui/co-writing/save-state.ts`（SAVE_STATE_KEYS）、`ui/components/ai-detection-report.ts`（HIT_TYPE_KEY）、`ui/prompt-manager-settings.ts`（STATUS_LABEL_KEYS） | `dynamic-usage-audit.test.ts` 用 `hasMessage` 全量校验 |
| 常量数组键 | 8 | `shared/opening-explore.ts`（11 步 title/guide/placeholder/idea）、`ui/settings/deconstruction-section.ts`（维度说明） | 同上；11 步 × 6 键全部存在 |
| 模板/三元字面量 | 30 | `shared/story-structure.ts`（`story.structure.${id}.stage.${index}.name`）、`ui/full-writer/project-selector-controller.ts`、`ui/prompt-manager-settings.ts` | `check-i18n` 新增模板片段匹配与三元双键校验 |

## 门禁扩展

- `scripts/lib/i18n-dynamic-keys.mjs`
  - `extractDynamicI18nKeys`：`labelKey/descKey` 等 18 个白名单属性；
  - `extractTemplateI18nKeys` + `matchesTemplateKey`：多占位符模板按片段顺序匹配资源键；
  - `extractTernaryI18nKeys`：`t(cond ? 'a' : 'b')` 两个键都校验。
- `check:i18n` 当前输出：
  - 动态键常量 346 处，缺失 0；
  - 模板/三元 30 处，缺失 0。

## 未纳入自动校验

- `t(prefix + suffix)` 形式的运行时字符串拼接（当前代码未发现）；
- 完全由运行时数据决定的键（如用户输入），应在调用点自行 `hasMessage` 守卫。

新增同类调用时，优先把键写进常量并放到上述白名单/测试覆盖内。
