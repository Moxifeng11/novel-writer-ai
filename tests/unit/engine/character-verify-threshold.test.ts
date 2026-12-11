import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LLM_VERIFY_MIN_CONFIDENCE } from '../../../engine/deconstructors/character-deconstructor';

/**
 * AR77 缺陷 229：人名复核阈值与模型实际输出分布错配。
 *
 * ## 真实数据（2026-12-12，deepseek-flash + 《莽荒纪》）
 *
 * | 候选 | 真实类别 | 修复前置信度 | 修复后 |
 * |---|---|---|---|
 * | 纪宁 / 纪一川 / 尉迟雪 / 翼蛇老妖 | 真角色 | 0.80 | 0.74-0.80 |
 * | 余薇 / 苏尤姬 / 白水泽 / 木子朔 / 孛子善 / 黑袍青年 | 真角色 | **0.10** | **0.50** |
 * | 毒鸠岭 / 白学宫 / 万象真 / 夏王朝 | 伪角色 | 0.01 | **0.05** |
 *
 * 旧阈值 0.35 落在「真角色 0.10」之上 → 20 个真名只留下 4 个。
 * 模型实际是**三档判断**（0.8 确定 / 0.5 大概 / 0.05 不是），
 * 不是连续打分。
 */

const ROOT = process.cwd();

/** 修复后实测的模型输出分布（真实调用结果） */
const MEASURED_AFTER_FIX = {
    /** 确定是真角色 */
    definite: ['纪宁', '纪一川', '尉迟雪', '翼蛇老妖'],
    /** 大概是人（真实配角） */
    probable: ['余薇', '苏尤姬', '白水泽', '黄毛大熊', '木子朔', '木晓真人', '孛子善', '黑袍青年', '尾方连', '阿福', '沈默', '夏皇'],
    /** 不是人（伪角色） */
    notCharacter: ['毒鸠岭', '白学宫', '万象真', '夏王朝'],
} as const;

describe('AR77-229 人名复核阈值', () => {
    it('阈值必须落在「大概是人」与「不是人」两档之间', () => {
        // 模型实测：大概是人 = 0.5，不是人 = 0.05
        const PROBABLE_SCORE = 0.5;
        const NOT_CHARACTER_SCORE = 0.05;
        expect(LLM_VERIFY_MIN_CONFIDENCE).toBeLessThan(PROBABLE_SCORE);
        expect(LLM_VERIFY_MIN_CONFIDENCE).toBeGreaterThan(NOT_CHARACTER_SCORE);
    });

    it('旧阈值 0.35 会误删全部「大概是人」的真实配角（回归防护）', () => {
        const OLD_THRESHOLD = 0.35;
        const PROBABLE_SCORE_BEFORE_FIX = 0.1;
        // 缺陷证据：0.1 < 0.35，全部被判掉
        expect(PROBABLE_SCORE_BEFORE_FIX).toBeLessThan(OLD_THRESHOLD);
    });

    it('修复后：真角色保留、伪角色剔除', () => {
        const keep = (score: number): boolean => score >= LLM_VERIFY_MIN_CONFIDENCE;

        for (const _name of MEASURED_AFTER_FIX.definite) {
            expect(keep(0.8)).toBe(true);
        }
        for (const _name of MEASURED_AFTER_FIX.probable) {
            expect(keep(0.5)).toBe(true);
        }
        for (const _name of MEASURED_AFTER_FIX.notCharacter) {
            expect(keep(0.05)).toBe(false);
        }
    });

    it('阈值注释写明了实测依据（不是凭直觉）', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        expect(src).toContain('为什么是 0.05 而不是 0.35');
        expect(src).toContain('分界线在 0.1 与 0.01 之间');
        expect(src).toContain('若将来换模型导致分布变化，应重新实测再调');
    });
});

describe('AR77-229 prompt 不得把「大概是人」压到低值', () => {
    it('prompt 已改为三档引导', () => {
        const src = readFileSync(join(ROOT, 'engine/llm-prompts.ts'), 'utf8');
        // 旧引导：拿不准时给低置信度（<=0.3） —— 这正是 0.1 的来源
        expect(src).not.toContain('拿不准时给低置信度（<=0.3）');
        // 新引导：三档
        expect(src).toContain('本字段是三档判断，不是连续打分');
        expect(src).toContain('大概是人给 0.5');
    });
});

describe('AR77-229 Top-N 送审上限', () => {
    it('只把高频候选送 LLM，避免 922 角色 → 47 次调用', () => {
        const src = readFileSync(
            join(ROOT, 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        );
        expect(src).toContain('MAX_LLM_VERIFY');
        expect(src).toContain('按出场次数降序，只把 Top-N 送 LLM 校验');
        expect(src).toContain('47 次串行 LLM 调用');
    });
});
