import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * AR77 缺陷 238：「真名 + 2 字修饰」碎片污染角色名单。
 *
 * ## 实测（《莽荒纪》366 万字）
 *
 * `dialoguePattern`（`([\u4e00-\u9fa5]{2,4})(?:说|道|喊|...)`）捕获 1,446 种，
 * 按长度分布：
 *
 * | 长度 | 种类 | 占比 |
 * |---|---|---|
 * | 2 字 | 122 | 8.4% |
 * | 3 字 | 170 | 11.8% |
 * | **4 字** | **1,154** | **79.8%** |
 *
 * 4 字捕获几乎全是「真名 + 修饰」：
 * - 夏皇摇头（← 夏皇摇头道）
 * - 纪宁轻声（← 纪宁轻声感叹）
 * - 纪宁恭敬（← 纪宁恭敬道）
 * - 纪宁则是（← 纪宁则是……）
 *
 * 人设报告 134 个「主要人物」里 36 个是这类碎片（26.9%）。
 *
 * ## 判据（实测验证）
 *
 * 候选 C（≥3 字），若 `C.slice(0, -2)` 本身 ≥2 字、出现次数 ≥ C 的 10 倍、
 * 且绝对值 ≥100 次 → C 是碎片。
 *
 * 前缀必须 ≥2 字：单字前缀是姓氏，天然高频（「纪」47,854 次），
 * 不加这条会把「纪九火」「孔秀连」「白水泽」全误杀。
 */

const ROOT = process.cwd();

/** 从源码里读出的真实词频（《莽荒纪》全本统计） */
const REAL_FREQ: Record<string, number> = {
    // 碎片
    '夏皇摇头': 17, '纪宁轻声': 144, '纪宁恭敬': 87, '纪宁则是': 285,
    '纪宁连问': 82, '纪宁疑惑': 134, '纪宁点头': 1024,
    // 碎片的前缀（真名）
    '夏皇': 1203, '纪宁': 43929,
    // 真名（不应被误杀）
    '纪九火': 529, '黄毛大熊': 446, '孔秀连': 7, '孟俊连': 4, '丹宝连': 5,
    '尉迟雪': 358, '苏尤姬': 1033, '白水泽': 437, '木子朔': 1044,
    '崔府君': 97, '惜月郡主': 201, '夏城邑': 20, '黎星宫': 30,
    // 单字前缀（姓氏）
    '纪': 47854, '孔': 885, '孟': 330, '丹': 1973, '白': 7189, '木': 2975, '崔': 109, '惜': 300, '夏': 5000, '黎': 500,
};

/** 复现修复后的判据 */
function isFragment(name: string, freq: Record<string, number>): boolean {
    if (name.length < 3) return false;
    const parent = name.slice(0, -2);
    if (parent.length < 2) return false;
    const childCount = freq[name] ?? 0;
    const parentCount = freq[parent] ?? 0;
    if (childCount === 0) return false;
    return parentCount >= childCount * 10 && parentCount >= 100;
}

describe('AR77-238 碎片判据', () => {
    it('识别「真名 + 2 字修饰」片段', () => {
        for (const frag of ['夏皇摇头', '纪宁轻声', '纪宁恭敬', '纪宁则是', '纪宁连问', '纪宁疑惑', '纪宁点头']) {
            expect(isFragment(frag, REAL_FREQ)).toBe(true);
        }
    });

    it('不误杀真名（含单字姓氏前缀的高频真名）', () => {
        for (const real of ['纪九火', '黄毛大熊', '孔秀连', '孟俊连', '丹宝连',
            '尉迟雪', '苏尤姬', '白水泽', '木子朔', '崔府君', '惜月郡主', '夏城邑', '黎星宫']) {
            expect(isFragment(real, REAL_FREQ)).toBe(false);
        }
    });

    it('前缀必须 ≥2 字（单字姓氏不算）', () => {
        // 「纪九火」slice(0,-2) = 「纪」，单字，不应判碎片
        expect('纪九火'.slice(0, -2)).toBe('纪');
        expect(isFragment('纪九火', REAL_FREQ)).toBe(false);
    });

    it('2 字候选不参与判据（真名常见 2 字）', () => {
        expect(isFragment('纪宁', REAL_FREQ)).toBe(false);
        expect(isFragment('轻声', { ...REAL_FREQ, '轻声': 477 })).toBe(false);
    });

    it('倍数不足时不判碎片（避免误伤低频真名）', () => {
        // 「黄毛大熊」的前缀「黄毛」449 次 vs 自身 446 次，比例 1.0 < 10
        expect(isFragment('黄毛大熊', REAL_FREQ)).toBe(false);
    });
});

describe('AR77-238 源码已接入碎片归并', () => {
    it('extractNameCandidates 里有 fragmentToParent 归并逻辑', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        expect(src).toContain('fragmentToParent');
        expect(src).toContain('AR77 缺陷 238');
        // 关键约束：前缀必须 ≥2 字
        expect(src).toContain("if (parent.length < 2) continue;");
        // 关键判据：10 倍 + 100 次
        expect(src).toContain('parentCount >= childCount * 10 && parentCount >= 100');
    });

    it('归并发生在排序之前（否则碎片仍会进 Top-N）', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        const fragIdx = src.indexOf('CharacterDeconstructor.mergeCharacterFragments(text, candidates);');
        const sortIdx = src.indexOf('const sortedCandidates = Array.from(candidates.entries())');
        expect(fragIdx).toBeGreaterThan(0);
        // 归并方法本身在类里更靠后，但**调用点**必须在排序之前
        expect(sortIdx).toBeGreaterThan(fragIdx);
    });
});
