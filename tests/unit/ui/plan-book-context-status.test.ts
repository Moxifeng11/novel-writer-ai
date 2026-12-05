/**
 * plan-book-context-status.test.ts — 全书规划弹窗的上下文「已填写」判定（AR65 缺陷 85）
 *
 * 真实事故：全新项目的 世界观总览.md 是空模板（字段值全空，只有说明文字），
 * 弹窗仍显示「✅ 已找到」，用户直接点「生成全书规划」，AI 拿到空世界观最终失败，
 * 且错误提示只说「请检查 API 配置」。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { hasFilledFields } from '@/ui/plan-book-modal';

const BLANK_TEMPLATE = `---
tags: [世界观]
世界名称: ""
项目名称: ""
---

# 世界观总览

## 世界层级体系
- **层级数量**：（单层/多层，由题材决定）
- **各层级概要**：列出每个层级的名称、描述、特色
- **跨层级关系**：层级间的关联与限制
`;

describe('hasFilledFields', () => {
    it('空模板（只有说明文字）判为未填写', () => {
        expect(hasFilledFields(BLANK_TEMPLATE, BLANK_TEMPLATE)).toBe(false);
    });

    it('填了真实内容判为已填写', () => {
        const filled = BLANK_TEMPLATE.replace(
            '- **层级数量**：（单层/多层，由题材决定）',
            '- **层级数量**：三层：凡界、灵界、九幽',
        );
        expect(hasFilledFields(filled, BLANK_TEMPLATE)).toBe(true);
    });

    it('frontmatter 里的键不算内容', () => {
        expect(hasFilledFields('---\ntags: [世界观]\n世界名称: "测试"\n---\n\n# 标题\n', BLANK_TEMPLATE)).toBe(false);
    });

    it('空内容判为未填写', () => {
        expect(hasFilledFields('', BLANK_TEMPLATE)).toBe(false);
    });
});
