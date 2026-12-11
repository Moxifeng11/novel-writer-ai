/**
 * ar77-character-name-cleaning.test.ts — 角色名提取必须清洗 markdown 标记（AR77 缺陷 195）
 *
 * ## 真实输出发现
 *
 * 构造用例跑 `validate()`，`**沈默**：死亡。` 触发两条 critical：
 *
 * ```
 * - 角色「沈默」在第1卷呈现死亡/退场状态，第2卷仍活跃出场，存在矛盾
 * - 角色「**沈默**：」在第1卷呈现死亡/退场状态，第2卷仍活跃出场，存在矛盾
 * ```
 *
 * 同一个角色被报两次，且第二个「名字」带着 markdown 星号和冒号。
 *
 * ## 根因
 *
 * `extractCharacterStates` 的 `contextRe` 是：
 * ```ts
 * /([^\s，。！？\n【】（）]{1,8})\s*(?:在[^\n]*?后|仍然|...)?\s*(死亡|...)/g
 * ```
 * `{1,8}` 贪婪匹配，`**沈默**：` 里的 `*` `*` `：` 都不是排除字符，
 * 于是一起被吞进名字。
 *
 * ## 修法
 *
 * 新增 `cleanName()`：剥掉首尾的 markdown 标记与标点；
 * 若残留任何 markdown/标点/空白则判定「不像名字」直接丢弃。
 *
 * ## 顺带核实的一条 R4 报告（不成立）
 *
 * R4 称「『被杀气笼罩』被判死亡」。实测不成立：
 * `contextRe` 要求状态词**紧跟**名字，中间有「被」就断了。
 * 该条未按 R4 建议改动。
 *
 * ## 本测试锁什么
 *
 * 1. 同一角色只报一次（不再出现 `**沈默**：` 这种伪名）；
 * 2. 真「死亡→活跃」仍报 critical（不误伤原有能力）；
 * 3. 「被杀气笼罩」「陨落的星辰」不触发死亡判定；
 * 4. 名字里不含 markdown 标记与标点。
 */
import { describe, expect, it } from 'vitest';
import { CrossVolumeOutlineValidator } from '@/engine/cross-volume-outline-validator';

const BLUEPRINT = { requiredForeshadows: [], factionEvents: [], subplotRequirements: [] };

type Report = {
    criticalIssues: Array<{ type: string; message: string }>;
    warningIssues: Array<{ type: string; message: string }>;
};

function run(volumes: string[]): Report {
    const v = new CrossVolumeOutlineValidator() as unknown as {
        validate(vols: string[], bp: unknown): Report;
    };
    return v.validate(volumes, BLUEPRINT);
}

describe('AR77 缺陷 195：角色名提取的 markdown 污染', () => {
    it('同一角色只报一次 critical（不再有 `**沈默**：` 伪名）', () => {
        const vol1 = ['第1章-第134章', '', '**沈默**：死亡。'].join('\n');
        const vol2 = ['第135章-第268章', '', '**沈默**：出场，活跃。'].join('\n');
        const r = run([vol1, vol2]);

        const conflicts = r.criticalIssues.filter(i => i.type === 'character_state_conflict');
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0].message).toContain('沈默');
        expect(conflicts[0].message).not.toContain('**');
        expect(conflicts[0].message).not.toContain('：」');
    });

    it('「被杀气笼罩」不判为死亡（R4 该条不成立，实测确认）', () => {
        const vol1 = [
            '第1章-第134章',
            '',
            '**沈默**：出场，活跃。',
            '',
            '沈默被杀气笼罩，浑身发抖。',
        ].join('\n');
        const vol2 = ['第135章-第268章', '', '**沈默**：继续行动，现身于五方镇。'].join('\n');
        const r = run([vol1, vol2]);

        const conflicts = r.criticalIssues.filter(i => i.type === 'character_state_conflict');
        expect(conflicts).toEqual([]);
    });

    it('「陨落的星辰」不判为角色死亡', () => {
        const vol1 = [
            '第1章-第134章',
            '',
            '**沈默**：出场，活跃。',
            '',
            '那道陨落的星辰划过天际。',
        ].join('\n');
        const vol2 = ['第135章-第268章', '', '**沈默**：出场。'].join('\n');
        const r = run([vol1, vol2]);
        expect(r.criticalIssues.filter(i => i.type === 'character_state_conflict')).toEqual([]);
    });

    it('真「死亡→活跃」仍报 critical（不误伤）', () => {
        const vol1 = ['第1章-第134章', '', '**林昭**：阵亡。'].join('\n');
        const vol2 = ['第135章-第268章', '', '**林昭**：现身。'].join('\n');
        const r = run([vol1, vol2]);
        expect(r.criticalIssues.some(i => i.type === 'character_state_conflict')).toBe(true);
    });

    it('括号式状态也能正确提取名字（姓名（死亡））', () => {
        const vol1 = ['第1章-第134章', '', '沈默（死亡）'].join('\n');
        const vol2 = ['第135章-第268章', '', '沈默（活跃）'].join('\n');
        const r = run([vol1, vol2]);
        const conflicts = r.criticalIssues.filter(i => i.type === 'character_state_conflict');
        expect(conflicts.length).toBeGreaterThan(0);
        expect(conflicts[0].message).toContain('沈默');
        expect(conflicts[0].message).not.toContain('（');
    });
});
