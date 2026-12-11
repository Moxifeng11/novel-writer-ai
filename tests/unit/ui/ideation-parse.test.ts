import { describe, it, expect } from 'vitest';
import { extractJsonArray, readScoreField } from '../../../shared/llm-task-result';

/**
 * AR77 缺陷 225：ideation 面板的模型产出解析。
 *
 * 这里不实例化 Modal（依赖 Obsidian DOM），只验证**解析口径**：
 * 面板的 `parseIdeasResponse` 就是按这套口径实现的。
 */

/** 真实 deepseek-flash 产出（2026-12-12 实测，截取第一条） */
const REAL_MODEL_OUTPUT = `[
  {
    "coreConcept": "修仙界的一切资源都由天债司以借贷形式发放，飞升的本质是还清因果债。",
    "conflictPoint": "主角每收回一笔债就撬动一次权力结构。",
    "scores": {
      "marketHeat": 88,
      "innovation": 84,
      "writability": 90,
      "satisfactionDensity": 92
    },
    "elevatorPitch": "重生修仙界第一讨债人。",
    "titleCandidates": ["修仙界的讨债人", "我在仙界收债那些年", "因果债主"]
  }
]`;

describe('AR77-225 ideation 真实模型产出', () => {
    it('真实产出能被解析', () => {
        const arr = extractJsonArray(REAL_MODEL_OUTPUT);
        expect(arr).toHaveLength(1);
        const first = arr![0] as Record<string, unknown>;
        expect(first.coreConcept).toContain('天债司');
        expect((first.scores as Record<string, unknown>).marketHeat).toBe(88);
    });

    it('0 分不被吞成兜底 70（旧实现 `|| 70` 的核心缺陷）', () => {
        const raw = { marketHeat: 0, innovation: 0, writability: 0, satisfactionDensity: 0 };
        const scores = ['marketHeat', 'innovation', 'writability', 'satisfactionDensity']
            .map(k => readScoreField((raw as Record<string, unknown>)[k], 70));
        expect(scores.map(s => s.value)).toEqual([0, 0, 0, 0]);
        expect(scores.every(s => s.verdict === 'ok')).toBe(true);
    });

    it('字符串分数不会导致下游字符串拼接', () => {
        const r = readScoreField('88', 70);
        expect(typeof r.value).toBe('number');
        // 旧实现：'88' || 70 → '88'，calcAvgScore 求和变成 '88849092'
        const avg = (r.value + 84 + 90 + 92) / 4;
        expect(avg).toBeCloseTo(88.5, 1);
    });

    it('越界分数夹紧，雷达图不会画出画布外', () => {
        expect(readScoreField(150, 70).value).toBe(100);
        expect(readScoreField(-30, 70).value).toBe(0);
    });

    it('{"ideas":[...]} 形态也能取到数组', () => {
        const wrapped = '{"ideas":[{"coreConcept":"测试"}]}';
        expect(extractJsonArray(wrapped)).toEqual([{ coreConcept: '测试' }]);
    });

    it('模型拒答时返回 null（不伪造空数组当作「0 个创意」）', () => {
        expect(extractJsonArray('抱歉，我无法完成这个请求。')).toBeNull();
    });
});
