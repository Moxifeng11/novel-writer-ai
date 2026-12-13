/**
 * ar77-voice-fingerprint-248.test.ts — 声音指纹不能带着未校验的说话人落库（AR77 缺陷 248）
 *
 * ## 现象（2026-12-14 真实全本重拆，deepseek-flash + 《莽荒纪》）
 *
 * 主角色表已清零碎片（121 → 91，前缀/后缀包含关系 0 个），但报告尾部
 * 「## 角色声音指纹」里仍有：
 *
 * | 残留条目 | 真实身份 | 判定依据 |
 * |---|---|---|
 * | 厄孔担心 | 厄孔 + 担心（名字+动词） | 无出场次数字段 |
 * | 余薇没 | 余薇 + 没 | 无出场次数字段 |
 * | 传音安抚 | 传音 + 安抚 | 无出场次数字段 |
 * | 有些不甘 | 副词短语 | 无出场次数字段 |
 *
 * ## 根因
 *
 * 声音指纹来自 `analyzeVoiceFingerprint(text, characters)`，在**每一段**
 * 里独立跑一次。分段 combine 时 `combineCharacterResults` 用
 * `...results[results.length - 1]` 展开，把最后一段的 voiceFingerprint
 * 原样带出——而那批说话人是块内统计候选，**从没经过 verifyCombinedCharacters**。
 *
 * 报告里这些条目没有「出场次数」字段，正是「走了另一条路径」的证据。
 *
 * ## 修复
 *
 * 两处同步过滤：
 * 1. `IncrementalResultAggregator.combineCharacterResults` — 用合并后的角色名过滤
 * 2. `SchedulerSegmentIntegration.verifyCombinedCharacters` — LLM 校验后同步过滤
 */
import { describe, expect, it } from 'vitest';
import { IncrementalResultAggregator } from '../../../engine/incremental-result-aggregator';

type CharResult = {
    characters: Array<Record<string, unknown>>;
    voiceFingerprint?: {
        characters: Array<Record<string, unknown>>;
        distinctness: number;
        description: string;
    };
};

function fingerprint(name: string): Record<string, unknown> {
    return {
        characterName: name,
        dialogueCount: 2,
        avgDialogueLength: 30,
        vocabularyRichness: 0.9,
        fingerprint: '折中-适中',
    };
}

function makeSegment(charNames: string[], voiceNames: string[]): CharResult {
    return {
        characters: charNames.map(name => ({
            name,
            appearanceCount: 10,
            dialogueCount: 1,
            aliases: [],
        })),
        voiceFingerprint: {
            characters: voiceNames.map(fingerprint),
            distinctness: 50,
            description: '测试',
        },
    };
}

describe('AR77-248 声音指纹跟随角色表过滤', () => {
    function combine(segments: CharResult[]): CharResult {
        const agg = new IncrementalResultAggregator({ debounceMs: 0, progressThreshold: 0 });
        segments.forEach((s, i) => {
            agg.addSegmentResult('character', s as never, i, segments.length);
        });
        return agg.getPartialResult('character')?.combinedResult as unknown as CharResult;
    }

    it('最后一段指纹里的碎片不再落库', () => {
        const combined = combine([
            makeSegment(['纪宁', '余薇'], ['纪宁', '余薇']),
            // 最后一段的指纹含碎片（块内候选，未校验）
            makeSegment(['纪宁'], ['纪宁', '余薇没', '传音安抚']),
        ]);
        const names = (combined.voiceFingerprint?.characters ?? []).map(
            f => String(f.characterName),
        );
        expect(names).not.toContain('余薇没');
        expect(names).not.toContain('传音安抚');
    });

    it('真实角色的指纹保留', () => {
        const combined = combine([
            makeSegment(['纪宁', '余薇'], ['纪宁', '余薇']),
            makeSegment(['纪宁'], ['纪宁']),
        ]);
        const names = (combined.voiceFingerprint?.characters ?? []).map(
            f => String(f.characterName),
        );
        expect(names).toContain('纪宁');
    });

    it('合并后角色表覆盖更多段时，别的段出现的真实角色不会被误删', () => {
        // 纪宁在段 1、余薇只在段 1；段 2 的指纹只有纪宁。
        // 合并后角色表含纪宁 + 余薇，过滤后余薇的指纹来自段 2 就没有——
        // 但不能因此把「纪宁」删掉，也不能凭空造余薇的指纹。
        const combined = combine([
            makeSegment(['纪宁', '余薇'], ['纪宁', '余薇']),
            makeSegment(['纪宁'], ['纪宁']),
        ]);
        const names = (combined.voiceFingerprint?.characters ?? []).map(
            f => String(f.characterName),
        );
        expect(names).toEqual(['纪宁']);
    });

    it('全部指纹都不在合并后角色表时降级为空表（不保留碎片）', () => {
        const combined = combine([
            makeSegment(['纪宁'], []),
            makeSegment(['纪宁'], ['厄孔担心', '有些不甘']),
        ]);
        expect(combined.voiceFingerprint?.characters ?? []).toEqual([]);
    });

    it('没有 voiceFingerprint 时安全', () => {
        const combined = combine([
            { characters: [{ name: '纪宁', appearanceCount: 10 }] },
        ]);
        expect(combined.characters.length).toBeGreaterThan(0);
    });
});
