/**
 * ar77-genre-confidence-not-one.test.ts — 题材置信度不能恒为 1（AR77 缺陷 214，R7 P0）
 *
 * ## 实测证据（修复前，用真函数跑）
 *
 * ```ts
 * const primaryGenre = finalGenreResults[0];   // 无绝对分闸门
 * confidence: Math.min(primaryGenreResult.total / maxGenreScore, 1),   // 自除自 = 1
 * ```
 *
 * | 简介 | 判定 | 置信度 | 实际 |
 * |---|---|---|---|
 * | 一个关于成长的故事。 | 职场婚恋 | **1** | 无题材信号 |
 * | 主角获得系统，开始修仙。 | 古代耽美 | **1** | 应为修仙 |
 * | 他在都市里开了家小店 | 灵异鬼怪 | **1** | 应为都市 |
 *
 * 三条全错，且置信度恒为 1 —— 因为最高分自己除以自己。
 * 这个结果会被 `classifyBook` 直接写进 `book.primaryGenre` **落盘**，
 * 而批量导入 `autoClassify` 默认开启，无写盘前确认。
 *
 * ## 修法
 *
 * 1. `confidence` 改为**相对优势**：`(top - second) / top`
 *    - 1.0 = 只有它命中；0.5 = 领先第二名一半；0 = 与第二名并列
 * 2. 加两个闸门：`topTotal >= 0.5`（绝对分）且 `topAdvantage >= 0.15`（相对优势）
 * 3. `classifyBook` 落盘时要求 `confidence >= 0.3`，否则只写推荐不写 primary
 *
 * ## 已知限制（如实记录）
 *
 * 阈值 0.5 下「一个关于成长的故事。」仍被判「职场婚恋」（conf 0.28）——
 * 这是**知识库题材体系与打分模型**的深层问题（18 个细分题材里没有「修仙」，
 * 「成长」「故事」这类泛词在 personalityTags 里权重过高），
 * 不是调阈值能解决的。本测试只锁「置信度不再是假的 1」与「低置信不落盘」。
 */
import { describe, expect, it } from 'vitest';
import { GenreClassifier } from '@/services/genre-classifier';
import { WebnovelKnowledgeBase } from '@/shared/webnovel-knowledge-base';

function makeClassifier(): GenreClassifier {
    return new GenreClassifier(new WebnovelKnowledgeBase());
}

describe('AR77 缺陷 214：题材置信度不能恒为 1', () => {
    it('无题材信号时置信度不是 1', async () => {
        const r = await makeClassifier().classify({ title: '测试', synopsis: '一个关于成长的故事。' });
        expect(r.primaryGenre.confidence).toBeLessThan(1);
    });

    it('三条实测样例的置信度都不再是 1', async () => {
        const samples = [
            '一个关于成长的故事。',
            '主角获得系统，开始修仙。',
            '他在都市里开了家小店，日子平淡。',
        ];
        for (const s of samples) {
            const r = await makeClassifier().classify({ title: '测试', synopsis: s });
            expect(r.primaryGenre.confidence, s).toBeLessThan(1);
        }
    });

    it('置信度是相对优势（分数接近时低）', async () => {
        // 「主角获得系统，开始修仙」的各题材分数接近（1.35 / 1.28 / 1.20）
        // → 相对优势应接近 0
        const r = await makeClassifier().classify({
            title: '测试',
            synopsis: '主角获得系统，开始修仙。',
        });
        expect(r.primaryGenre.confidence).toBeLessThan(0.2);
    });

    it('置信度在 0-1 范围内', async () => {
        const r = await makeClassifier().classify({
            title: '逆天修仙传',
            synopsis: '男主林天生是个废柴，意外获得系统，从此走上人生巅峰，称霸修仙界。',
        });
        expect(r.primaryGenre.confidence).toBeGreaterThanOrEqual(0);
        expect(r.primaryGenre.confidence).toBeLessThanOrEqual(1);
    });

    it('落盘侧有置信度闸门（源码断言）', () => {
        // classifyBook 在写 book.primaryGenre 前必须检查 confidence
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const src = require('node:fs').readFileSync('services/knowledge-base-manager.ts', 'utf8');
        // 锚定实际赋值行（不是注释）
        const idx = src.indexOf('book.primaryGenre = reliableGenre ?');
        expect(idx).toBeGreaterThan(0);
        const before = src.slice(Math.max(0, idx - 800), idx);
        expect(before).toContain('GENRE_PERSIST_MIN_CONFIDENCE');
        expect(before).toMatch(/reliableGenre/);
    });
});
