/**
 * ar77-unrendered-report.test.ts — 空模板报告不得被当成真报告（AR77 缺陷 128）
 *
 * ## 真实复现
 *
 * 真实项目「归墟执灯录」第 2 章：
 *   - `第2章_分析报告.md`：1001 字节，`step_status: pending`、`step_model: ""`，
 *     正文全是「（无则写「无新人物」）」这类占位符；
 *   - `第2章_质量控制.md`：**347 字节**，正文是未替换的 `${chapNum}` / `${outlineContent}`；
 *   - 对照第 1 章：有 `step_status: generated`、`step_usage` 24389 token、7992 字真实内容。
 *
 * 结论：这两份文件是**项目初始化时预建的模板副本**，从未被 AI 生成过。
 * 旧实现只判断「文件是否存在」，于是：
 *   ① 结算拿空模板去解析 → 解析不出指令 → 报「请检查报告」（用户看着「有报告」不知该做什么）；
 *   ② 质量控制报告带着 `${outlineContent}` 直接显示在界面上。
 *
 * 这里锁住「未生成」的判据。
 */
import { describe, expect, it } from 'vitest';
import type { App, TFile } from 'obsidian';
import { isUnrenderedStepArtifact } from '@/engine/settlement-service';

/** 造一个只支持 read 的假 app */
function appWith(content: string | null): App {
    return {
        vault: {
            read: async () => {
                if (content === null) throw new Error('read failed');
                return content;
            },
        },
    } as unknown as App;
}

const file = { path: 'x/第2章_分析报告.md' } as TFile;

describe('AR77：空模板步骤产物的判定', () => {
    it('step_status: pending → 未生成', async () => {
        const raw = [
            '---',
            'tags: [分析报告]',
            '卷: "第1卷"',
            '章: "第2章"',
            'step_status: pending',
            'step_model: ""',
            '---',
            '',
            '# 第2章 分析报告',
        ].join('\n');
        expect(await isUnrenderedStepArtifact(appWith(raw), file)).toBe(true);
    });

    it('step_status: generated + 真实内容 → 已生成', async () => {
        const raw = [
            '---',
            'step_status: generated',
            'step_model: deepseek-flash',
            'step_finish_reason: stop',
            '---',
            '',
            '# 第1章 分析报告',
            '## 新实体检测',
            '### 新人物',
            '- 沈默 | 沈家少爷',
        ].join('\n');
        expect(await isUnrenderedStepArtifact(appWith(raw), file)).toBe(false);
    });

    it('未替换的 ${...} 模板变量 → 未生成（即便 frontmatter 已写 generated）', async () => {
        const raw = [
            '---',
            'step_status: generated',
            '---',
            '',
            '# 质量控制报告',
            '- 章节：第 ${chapNum} 章 ${chapName}',
            '- 对照大纲摘要：${outlineContent}',
        ].join('\n');
        expect(await isUnrenderedStepArtifact(appWith(raw), file)).toBe(true);
    });

    it('读不出来 → 按未生成处理（不拿半份内容去解析）', async () => {
        expect(await isUnrenderedStepArtifact(appWith(null), file)).toBe(true);
    });

    it('没有 step_status 字段但有真实内容 → 视为已生成（不误伤旧数据）', async () => {
        const raw = [
            '---',
            'tags: [分析报告]',
            '---',
            '',
            '# 分析报告',
            '## 新人物',
            '- 阿福 | 沈家老仆',
        ].join('\n');
        expect(await isUnrenderedStepArtifact(appWith(raw), file)).toBe(false);
    });

    it('step_status 为空字符串 → 未生成', async () => {
        const raw = ['---', 'step_status: ""', '---', '# 空'].join('\n');
        expect(await isUnrenderedStepArtifact(appWith(raw), file)).toBe(true);
    });
});
