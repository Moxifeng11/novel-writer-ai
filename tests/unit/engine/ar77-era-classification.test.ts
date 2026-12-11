/**
 * ar77-era-classification.test.ts — 背景纪元判定收紧（AR77 缺陷 204）
 *
 * ## 实测证据（修复前）
 *
 * `settlement-engine` 与 `ledger-parse` 用同一条宽正则判「背景纪元 vs 主线」：
 *
 * ```ts
 * /背景纪元|纪元前|年前|上古|远古|传说|肇始/
 * ```
 *
 * | 输入 | 判定 | 实际 |
 * |---|---|---|
 * | 「传说他早已死去，但今天他出现了」 | background | **主线剧情**（传说只是叙述引子）|
 * | 「三年前的那场大火」 | background | 「年前」被当「纪元前」，但这是主线回忆 |
 * | 「上古时期，天地初开」 | background | 正确 |
 *
 * ## 修法
 *
 * 收紧为明确纪元标记或**纪元级**时间跨度：
 * `背景纪元|纪元前|上古|远古|肇始|万年前|千年前|传说时代|上古传说`
 *
 * 「传说」只在带纪元语境（`传说时代`/`上古传说`）时才算。
 *
 * ## 本测试锁什么
 *
 * 1. 「传说他早已死去」不判背景；
 * 2. 「三年前」不判背景；
 * 3. 「上古时期」「纪元前」仍判背景；
 * 4. 「万年前」「传说时代」判背景。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/** 从源码里读出实际使用的正则（保证测试锁的是真代码，不是复制品） */
function extractEraRegex(): RegExp {
    const src = readFileSync('engine/settlement-engine.ts', 'utf8');
    const m = /const isBackground =\s*\n?\s*(\/.*?\/)\.test/.exec(src)
        ?? /const isBackground = (\/.*?\/)\.test/.exec(src);
    if (!m) throw new Error('未找到 isBackground 正则');
    const body = m[1].slice(1, m[1].lastIndexOf('/'));
    return new RegExp(body);
}

const ERA_RE = extractEraRegex();

function isBackground(text: string): boolean {
    return ERA_RE.test(text);
}

describe('AR77 缺陷 204：背景纪元判定', () => {
    it('「传说他早已死去」不判背景（主线剧情）', () => {
        expect(isBackground('传说他早已死去，但今天他出现了')).toBe(false);
    });

    it('「三年前的那场大火」不判背景（主线回忆）', () => {
        expect(isBackground('三年前的那场大火')).toBe(false);
    });

    it('「十年前」也不判背景', () => {
        expect(isBackground('十年前他离开这里')).toBe(false);
    });

    it('「上古时期」仍判背景', () => {
        expect(isBackground('上古时期，天地初开')).toBe(true);
    });

    it('「纪元前」仍判背景', () => {
        expect(isBackground('纪元前的战争')).toBe(true);
    });

    it('「万年前」判背景（纪元级跨度）', () => {
        expect(isBackground('万年前这里是一片海')).toBe(true);
    });

    it('「传说时代」判背景（带纪元语境）', () => {
        expect(isBackground('传说时代的英雄')).toBe(true);
    });

    it('「远古」仍判背景', () => {
        expect(isBackground('远古的封印')).toBe(true);
    });

    it('普通主线事件不判背景', () => {
        expect(isBackground('主角击败了对手')).toBe(false);
    });
});
