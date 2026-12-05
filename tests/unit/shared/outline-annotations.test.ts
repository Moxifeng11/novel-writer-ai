/**
 * outline-annotations.test.ts — 全书规划质量注释块识别（AR38）
 *
 * 背景：生成端在「内容已保留但不完全达标」时向大纲正文追加 5 类 HTML 注释
 * （蓝图降级 / 分卷降级 / 跨卷警告 / 跨卷关键问题 / 全局章号缺口），
 * 旧界面只识别其中 2 类，其余被静默忽略并提示「全书规划已生成」。
 *
 * 这里用生成端真实输出的注释形态钉住单一真源：任何一类漏识别都必须测试变红。
 */
import { describe, expect, it } from 'vitest';
import {
    OUTLINE_ISSUE_MARKERS,
    summarizeOutlineIssues,
} from '../../../shared/outline-annotations';

/** 与 engine/ai-outline-generator.ts 追加的注释块同形（含结束注释行），故意用字面量而非常量构造 */
const GENERATOR_SAMPLES = {
    'blueprint-degraded': '<!-- 蓝图质量提示 -->\n- 全局蓝图经 3 轮定向补全后仍未完全满足契约\n\n<!-- 蓝图质量提示结束 -->',
    'volume-degraded': '<!-- 降级生成提示 -->\n- 第 2 卷在 3 轮内未完全达标，已保留最佳结果\n\n<!-- 降级提示结束 -->',
    'cross-volume-warning': '<!-- 跨卷验证警告 -->\n- [warning] 第1卷与第2卷人物弧光冲突\n\n<!-- 警告结束 -->',
    'cross-volume-critical': '<!-- 跨卷验证待完善问题（修复后仍存在） -->\n- 第3卷缺少高潮\n\n<!-- 待完善问题结束 -->',
    'chapter-number-gaps': '<!-- 全局章号待完善问题 -->\n- 第2卷缺第13章\n\n<!-- 全局章号待完善问题结束 -->',
} as const;

describe('大纲质量注释：标记真源', () => {
    it('标记文本与生成端注释块一致（防止生成/识别两端漂移）', () => {
        expect(OUTLINE_ISSUE_MARKERS).toEqual({
            blueprintDegraded: '蓝图质量提示',
            volumeDegraded: '降级生成提示',
            crossVolumeWarning: '跨卷验证警告',
            crossVolumeCritical: '跨卷验证待完善问题',
            chapterNumberGaps: '全局章号待完善问题',
        });
    });
});

describe('summarizeOutlineIssues', () => {
    it.each(Object.entries(GENERATOR_SAMPLES))('%s 单独命中', (kind, sample) => {
        const summary = summarizeOutlineIssues(`# 分卷大纲\n\n${sample}\n`);
        expect(summary.hasIssues).toBe(true);
        expect(summary.kinds).toEqual([kind]);
    });

    it('五类同时存在时按固定顺序全部上报', () => {
        // 生成端追加顺序：蓝图 → 分卷 → 警告 → 关键问题 → 章号缺口
        const content = [
            GENERATOR_SAMPLES['blueprint-degraded'],
            GENERATOR_SAMPLES['volume-degraded'],
            GENERATOR_SAMPLES['cross-volume-warning'],
            GENERATOR_SAMPLES['cross-volume-critical'],
            GENERATOR_SAMPLES['chapter-number-gaps'],
        ].join('\n\n');
        expect(summarizeOutlineIssues(content).kinds).toEqual([
            'blueprint-degraded',
            'volume-degraded',
            'cross-volume-warning',
            'cross-volume-critical',
            'chapter-number-gaps',
        ]);
    });

    it('干净大纲（无质量注释）不误报', () => {
        const summary = summarizeOutlineIssues('### 第1卷\n\n#### 第1章 开端\n- 钩子：雨夜追杀\n');
        expect(summary.hasIssues).toBe(false);
        expect(summary.kinds).toEqual([]);
    });

    it('带后缀的关键问题标题也能识别（跨卷验证待完善问题（修复后仍存在））', () => {
        const summary = summarizeOutlineIssues(GENERATOR_SAMPLES['cross-volume-critical']);
        expect(summary.kinds).toContain('cross-volume-critical');
    });

    it('普通文本（不含任何注释标记）不误报', () => {
        const summary = summarizeOutlineIssues('## 蓝图规划说明\n本章需要补充转折点与势力冲突。');
        expect(summary.hasIssues).toBe(false);
    });
});
