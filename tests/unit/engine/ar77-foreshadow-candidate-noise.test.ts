/**
 * ar77-foreshadow-candidate-noise.test.ts — 伏笔候选名不能带量词/结构助词（AR77 缺陷 163）
 *
 * ## 真实输出发现（《莽荒纪》30 万字样本）
 *
 * 修完 162 后跑真实分析，产出里混着：
 * ```
 * 传说中的      ← 4 字，长度检查过，还被判成 character → 跳过名词上下文打分
 * 两柄北冥剑    ← 正则 [一-龥]{1,4}剑 把数量词一起抠进来
 * 入阶的法宝    ← 带结构助词，核心词在后
 * 中的北冥剑    ← 切片残留
 * 入流的法宝
 * ```
 *
 * ## 根因（两处）
 *
 * 1. `looksLikeCharacterByName` 只查 `name.length > 4`，`传说中的` 正好 4 字；
 *    而且 `filterNoiseForeshadows` 对 `type === 'character'` **跳过**名词上下文打分
 *    （原意是保护对话标签提取的角色名），于是这条完全免检。
 * 2. `extractNounsFromParagraph` 的正则 `[一-龥]{1,4}${suffix}` 不区分
 *    「数量词 + 名词」和「名词」，把 `两柄北冥剑` 整条当名字。
 *
 * ## 修复原则：语法结构判定，不是名单
 *
 * - 以数量词开头（两/三/几 + 柄/件/把/本/枚…）→ 数量短语，不是名字
 * - 含结构助词（的/之/地/得）→ 修饰结构，核心词在后面
 * - 以结构助词结尾 → 同上
 *
 * 换题材（西幻/科幻/武侠）同样成立，不需要维护词表。
 */
import { describe, expect, it } from 'vitest';
import { ForeshadowDeconstructor } from '@/engine/deconstructors/foreshadow-deconstructor';

type Internals = {
    isPlausibleNoun(word: string): boolean;
    filterNoiseForeshadows(
        foreshadows: Array<Record<string, unknown>>,
        paragraphs?: string[],
    ): Array<Record<string, unknown>>;
};

function makeInternals(): Internals {
    return new ForeshadowDeconstructor() as unknown as Internals;
}

describe('AR77 缺陷 163：伏笔候选名的结构噪声', () => {
    const deconstructor = makeInternals();

    it('以数量词开头的候选不是名字（两柄北冥剑 / 三枚丹药）', () => {
        expect(deconstructor.isPlausibleNoun('两柄北冥剑')).toBe(false);
        expect(deconstructor.isPlausibleNoun('三枚丹药')).toBe(false);
        expect(deconstructor.isPlausibleNoun('几把飞刀')).toBe(false);
    });

    it('含结构助词的候选不是名字（入阶的法宝 / 中的北冥剑）', () => {
        expect(deconstructor.isPlausibleNoun('入阶的法宝')).toBe(false);
        expect(deconstructor.isPlausibleNoun('中的北冥剑')).toBe(false);
        expect(deconstructor.isPlausibleNoun('万魔之主')).toBe(false);
    });

    it('正常实体名仍然通过（不误杀）', () => {
        expect(deconstructor.isPlausibleNoun('女娲图')).toBe(true);
        expect(deconstructor.isPlausibleNoun('滴水经')).toBe(true);
        expect(deconstructor.isPlausibleNoun('赤明九天图')).toBe(true);
        expect(deconstructor.isPlausibleNoun('万里无踪符')).toBe(true);
    });

    it('以结构助词结尾的候选在噪声过滤阶段被剔除', () => {
        const base = {
            id: 'x', name: '传说中的', type: 'character', description: '',
            firstAppearance: { position: 0.02, paragraphIndex: 1, excerpt: '' },
            importantAppearances: [], totalAppearances: 5, importance: 0.5,
        };
        const out = deconstructor.filterNoiseForeshadows([base], []);
        expect(out).toHaveLength(0);
    });

    it('真实角色名不被噪声过滤误杀', () => {
        const base = {
            id: 'y', name: '纪宁', type: 'character', description: '',
            firstAppearance: { position: 0.01, paragraphIndex: 1, excerpt: '' },
            importantAppearances: [], totalAppearances: 50, importance: 0.9,
        };
        const out = deconstructor.filterNoiseForeshadows([base], []);
        expect(out.map(f => f.name)).toEqual(['纪宁']);
    });

    it('物品/功法名不被噪声过滤误杀', () => {
        const item = {
            id: 'z', name: '女娲图', type: 'item', description: '',
            firstAppearance: { position: 0.05, paragraphIndex: 3, excerpt: '' },
            importantAppearances: [], totalAppearances: 12, importance: 0.7,
        };
        const out = deconstructor.filterNoiseForeshadows([item], []);
        expect(out.map(f => f.name)).toEqual(['女娲图']);
    });
});
