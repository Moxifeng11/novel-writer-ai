import { describe, expect, it } from 'vitest';
import {
    parseForeshadowLibrary,
    parseTimelineBoard,
    renderForeshadowLibrary,
    renderTimelineBoard,
} from '@/shared/ledger-card-model';

/**
 * 当前模板格式（assets/template-scaffold）的迁移解析回归。
 *
 * 旧实现按「第一张表 + 旧列名」写死：
 * - 时间线只解析第一张表（背景纪元），主线纪元整表丢失；不认「对应章节」「影响」；
 * - 伏笔库名称列只认「伏笔/名称」，当前模板「伏笔名称」读不到 → 迁移 0 条卡。
 */

const CURRENT_TIMELINE = `---
tags:
  - 时间线
---

# 时间线看板

> 按时间顺序排列的关键事件。

## 纪元 / 时间轴

### 背景纪元（故事开始前）

| 时间  | 对应章节 | 事件  | 影响  |
| --- | ---- | --- | --- |
| 上古 |  | 神魔大战 | 天地破碎 |
|     |      |     |     |

### 主线纪元（故事进行中）

| 时间  | 对应章节 | 事件  | 影响  |
| --- | ---- | --- | --- |
| 开元三年 | 第3章 | 入门大典 | 林渊拜入青云宗 |
| 开元三年 | 第4章 | 断剑异动 | 埋下断剑伏笔 |
`;

const CURRENT_FORESHADOW = `---
tags: [伏笔库]
---

# 伏笔库

> 所有伏笔总览。

## 未回收伏笔

| #   | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |
| --- | ---- | ---- | ---- | ---- | ---- | ---- | ---- |
| 1 | 血玉来历 | 高 | 第1章 | 第20章 | 林渊 | 主线·血玉 | 待回收 |
|     |      |      |      |      |      |      |      |

## 已回收伏笔

| # | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |
|---|---|---|---|---|---|---|---|
| 1 | 断剑秘密 | 高 | 第2章 | 林渊 | 主线·断剑 | 第12章 | 战斗中揭示 |

## 已废弃伏笔

| # | 伏笔名称 | 原因 | 废弃章节 |
|---|---|---|---|
| 1 | 旧城传说 | 设定冲突 | 第8章 |
`;

describe('当前模板：时间线看板', () => {
    it('两张纪元表都要解析，并保留对应章节与影响', () => {
        const cards = parseTimelineBoard(CURRENT_TIMELINE);
        expect(cards.map(card => card.event)).toEqual(['神魔大战', '入门大典', '断剑异动']);
        expect(cards[0].impact).toBe('天地破碎');
        expect(cards[1].chapter).toBe('第3章');
        expect(cards[1].impact).toBe('林渊拜入青云宗');
        // 纪元信息不能丢：背景/主线用于派生看板分节
        expect(cards[0].era).toContain('背景纪元');
        expect(cards[1].era).toContain('主线纪元');
    });

    it('派生看板可被再次解析（迁移幂等）', () => {
        const cards = parseTimelineBoard(CURRENT_TIMELINE);
        const rendered = renderTimelineBoard(cards);
        expect(rendered).toContain('入门大典');
        expect(rendered).toContain('林渊拜入青云宗');
        expect(rendered).toContain('### 主线纪元（故事进行中）');
        const again = parseTimelineBoard(rendered);
        expect(again.map(card => card.event)).toEqual(['神魔大战', '入门大典', '断剑异动']);
        expect(again[1].chapter).toBe('第3章');
        expect(again[1].impact).toBe('林渊拜入青云宗');
    });
});

describe('当前模板：伏笔库', () => {
    it('识别「伏笔名称」列并按分节判定状态', () => {
        const cards = parseForeshadowLibrary(CURRENT_FORESHADOW);
        expect(cards.map(card => card.name)).toEqual(['血玉来历', '断剑秘密', '旧城传说']);
        expect(cards[0].status).toBe('planted');
        expect(cards[1].status).toBe('resolved');
        expect(cards[2].status).toBe('abandoned');
        expect(cards[0].mainline).toBe('主线·血玉');
        expect(cards[1].actualReveal).toBe('第12章');
        expect(cards[1].method).toBe('战斗中揭示');
        expect(cards[2].reason).toBe('设定冲突');
    });

    it('派生伏笔库可被再次解析（迁移幂等）', () => {
        const cards = parseForeshadowLibrary(CURRENT_FORESHADOW);
        const rendered = renderForeshadowLibrary(cards);
        expect(rendered).toContain('血玉来历');
        expect(rendered).toContain('主线·血玉');
        const again = parseForeshadowLibrary(rendered);
        expect(again.map(card => card.name)).toEqual(['血玉来历', '断剑秘密', '旧城传说']);
        expect(again[0].status).toBe('planted');
        expect(again[1].status).toBe('resolved');
        expect(again[1].method).toBe('战斗中揭示');
    });
});
