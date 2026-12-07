/**
 * ar77-corpus-unit.test.ts — 语料单元：触发词 → 内核 → 写作注入（AR77 缺陷 144）
 *
 * ## 用户要的形态
 *
 * > 「比如韩老魔。叶天帝，荒天帝，炎帝，韩跑跑。这些都代表着哪些深入人心的网文角色，
 * >  这样写网文的时候在合适的时候，引入就能把这个语料后续代表的内核精准体现，
 * >  这样就是给网文内容里加语料压缩包。」
 *
 * ## 现状缺口
 *
 * 拆解跑完 6 维度，只有「风格指纹」被消费；人设/节奏/结构/伏笔落盘后无人读取。
 * 而人设数据里已经有 `纪宁 · protagonist · 796 次 · 性格[理性,温和]` 这类可用信息。
 *
 * 这里锁住「从拆解产物生成语料单元」与「按触发词激活」的判据。
 */
import { describe, expect, it } from 'vitest';
import {
    isTriggered,
    matchCorpusUnits,
    renderCorpusPrompt,
    corpusUnitKey,
    type CorpusUnit,
} from '@/shared/corpus-unit';
import {
    isFragmentAlias,
    buildKernel,
    buildKernelText,
    buildCharacterCorpusUnits,
    parseCharacterEntries,
} from '@/shared/corpus-builder';

/** 造一个最小语料单元 */
function unit(overrides: Partial<CorpusUnit>): CorpusUnit {
    return {
        id: 'cu_x',
        kind: 'character',
        name: '韩老魔',
        triggers: ['韩老魔'],
        kernel: '谨慎到近乎多疑',
        source: '测试',
        ...overrides,
    };
}

describe('AR77：分词碎片别名识别', () => {
    it('真实坏数据：名字+相邻词被粘连 → 判为碎片', () => {
        expect(isFragmentAlias('纪宁惊讶', '纪宁')).toBe(true);
        expect(isFragmentAlias('纪宁恭敬', '纪宁')).toBe(true);
        expect(isFragmentAlias('尉迟雪则', '尉迟雪')).toBe(true);
        expect(isFragmentAlias('尉迟雪一', '尉迟雪')).toBe(true);
        expect(isFragmentAlias('纪一川喝', '纪一川')).toBe(true);
    });

    it('真别名不被误判', () => {
        expect(isFragmentAlias('白叔', '白发老')).toBe(false);
        expect(isFragmentAlias('韩跑跑', '韩立')).toBe(false);
        expect(isFragmentAlias('孟婆汤', '孟婆')).toBe(false);
    });

    it('AR77 缺陷 151：与主名零共享字的别名一律判碎片', () => {
        // 真实坏数据：《莽荒纪》纪宁的 aliases 里混着这些无关片段
        ['石矿脉', '拜见师祖。', '想走？', '是血神教。', '恭敬应', '低沉', '传音'].forEach(a => {
            expect(isFragmentAlias(a, '纪宁')).toBe(true);
        });
    });

    it('AR77 缺陷 151：含标点的别名判碎片（真别名不含句读）', () => {
        expect(isFragmentAlias('纪宁，你来了。', '纪宁')).toBe(true);
        expect(isFragmentAlias('纪宁 低沉', '纪宁')).toBe(true);
    });

    it('AR77 缺陷 151：共享字的真别名仍保留', () => {
        expect(isFragmentAlias('纪墨', '纪宁')).toBe(false);   // 共享「纪」
        expect(isFragmentAlias('白衣纪', '纪宁')).toBe(false); // 共享「纪」
        expect(isFragmentAlias('尉迟雪', '尉迟惜月')).toBe(false); // 共享「尉迟」
    });

    it('空值不出错', () => {
        expect(isFragmentAlias('', '纪宁')).toBe(false);
        expect(isFragmentAlias('纪宁', '')).toBe(false);
    });
});

describe('AR77：从拆解条目推导内核', () => {
    it('性格标签 → 决策模式与情绪风格', () => {
        const k = buildKernel({ personality: ['理性', '温和'] });
        expect(k?.decisionPattern).toContain('理性');
        expect(k?.emotionStyle).toContain('温和');
    });

    it('没有性格标签 → undefined（宁缺毋滥，不生成空内核）', () => {
        expect(buildKernel({ personality: [] })).toBeUndefined();
        expect(buildKernel({})).toBeUndefined();
    });

    it('内核说明句含角色定位与性格', () => {
        const text = buildKernelText({ name: '纪宁', role: 'protagonist', personality: ['理性'] });
        expect(text).toContain('主角');
        expect(text).toContain('理性');
    });

    it('E2E：真实莽荒纪条目 → 完整语料单元', () => {
        const units = buildCharacterCorpusUnits([
            {
                name: '纪宁',
                aliases: ['纪宁惊讶', '纪宁恭敬'],
                role: 'protagonist',
                personality: ['理性', '温和'],
                appearanceCount: 796,
            },
        ], '知识库:莽荒纪');

        expect(units).toHaveLength(1);
        const u = units[0];
        expect(u.name).toBe('纪宁');
        // 碎片别名被剔除，triggers 只剩主名
        expect(u.triggers).toEqual(['纪宁']);
        expect(u.kernel).toContain('主角');
        expect(u.character?.decisionPattern).toContain('理性');
        // 主角 + 高出场 → 权重高
        expect(u.weight).toBeGreaterThan(0.8);
    });

    it('没有内核的条目被跳过', () => {
        const units = buildCharacterCorpusUnits([
            { name: '路人甲' },
            { name: '纪宁', role: 'protagonist', personality: ['理性'] },
        ], '源');
        expect(units.map(u => u.name)).toEqual(['纪宁']);
    });
});

describe('AR77：按触发词激活', () => {
    it('正文命中触发词即激活', () => {
        expect(isTriggered(unit({ triggers: ['韩老魔', '韩立'] }), '韩老魔冷笑一声')).toBe(true);
        expect(isTriggered(unit({ triggers: ['韩立'] }), '韩立没有说话')).toBe(true);
    });

    it('未命中不激活', () => {
        expect(isTriggered(unit({ triggers: ['韩老魔'] }), '他抬头看天')).toBe(false);
    });

    it('空正文不激活', () => {
        expect(isTriggered(unit({}), '')).toBe(false);
    });

    it('按权重降序、受 limit 限制', () => {
        const units = [
            unit({ id: 'a', name: '甲', triggers: ['甲'], weight: 0.3 }),
            unit({ id: 'b', name: '乙', triggers: ['乙'], weight: 0.9 }),
            unit({ id: 'c', name: '丙', triggers: ['丙'], weight: 0.6 }),
        ];
        const hit = matchCorpusUnits(units, '甲乙丙', 2);
        expect(hit.map(u => u.name)).toEqual(['乙', '丙']);
    });

    it('limit 为 0 返回空（控制提示词体积）', () => {
        expect(matchCorpusUnits([unit({})], '韩老魔', 0)).toEqual([]);
    });
});

describe('AR77：渲染提示词片段', () => {
    it('包含名字、内核与角色细节', () => {
        const text = renderCorpusPrompt([unit({
            name: '韩老魔',
            kernel: '遇事先算退路',
            character: {
                speechStyle: '短句为主',
                decisionPattern: '利益计算优先',
                reusableIn: ['遇险决策', '利益权衡'],
            },
        })]);
        expect(text).toContain('【语料参考：韩老魔】');
        expect(text).toContain('遇事先算退路');
        expect(text).toContain('说话方式：短句为主');
        expect(text).toContain('适用情节：遇险决策、利益权衡');
    });

    it('不输出来源与权重（对模型没意义，只占预算）', () => {
        const text = renderCorpusPrompt([unit({ source: '知识库:某书', weight: 0.8 })]);
        expect(text).not.toContain('知识库:某书');
        expect(text).not.toContain('0.8');
    });

    it('无命中返回空串', () => {
        expect(renderCorpusPrompt([])).toBe('');
    });
});

describe('AR77：拆解文件解析', () => {
    it('从真实形态（frontmatter + JSON + 尾部标题）解析', () => {
        const raw = [
            '---',
            'tags: [人设]',
            '---',
            '{',
            '  "characters": [',
            '    { "name": "纪宁", "role": "protagonist" }',
            '  ]',
            '}',
            '',
            '# 莽荒纪 - 人设',
        ].join('\n');
        const entries = parseCharacterEntries(raw);
        expect(entries).toHaveLength(1);
        expect(entries[0].name).toBe('纪宁');
    });

    it('损坏内容返回空数组（不让调用方崩）', () => {
        expect(parseCharacterEntries('not json at all')).toEqual([]);
        expect(parseCharacterEntries('')).toEqual([]);
        expect(parseCharacterEntries('{"foo":1}')).toEqual([]);
    });
});

describe('AR77：去重键', () => {
    it('同 kind + 同主名视为同一单元', () => {
        expect(corpusUnitKey({ kind: 'character', name: '韩老魔' }))
            .toBe(corpusUnitKey({ kind: 'character', name: ' 韩老魔 ' }));
    });

    it('不同 kind 不冲突', () => {
        expect(corpusUnitKey({ kind: 'character', name: 'X' }))
            .not.toBe(corpusUnitKey({ kind: 'narrative', name: 'X' }));
    });
});
