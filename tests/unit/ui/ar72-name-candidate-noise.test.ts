/**
 * ar72-name-candidate-noise.test.ts — 角色候选名不得是短语碎片（AR72 缺陷 95）
 *
 * 真实事故：第 1 章正文识别出 20 个候选，16 个是「他不知 / 在省着气 / 没有多 / 哑着嗓子」
 * 这类碎片，置信度还给到 8-92%。用户若采纳会创建一堆垃圾人物卡。
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { CharacterDeconstructor } from '@/engine/deconstructors/character-deconstructor';

describe('角色候选名提取', () => {
    it('不把「他不知/在省着气/没有多/哑着嗓子」当成人名', () => {
        const d = new CharacterDeconstructor() as unknown as {
            isPlausibleName: (n: string) => boolean;
        };
        for (const junk of ['他不知', '在省着气', '没有多', '哑着嗓子', '也不知', '但他知']) {
            expect(d.isPlausibleName(junk)).toBe(false);
        }
    });

    it('真实人名仍被接受', () => {
        const d = new CharacterDeconstructor() as unknown as {
            isPlausibleName: (n: string) => boolean;
        };
        for (const name of ['沈默', '阿烬', '老仆', '沈渡']) {
            expect(d.isPlausibleName(name)).toBe(true);
        }
    });

    it('对话模式要求动词后跟引号/冒号', () => {
        const src = require('node:fs').readFileSync(
            require('node:path').join(__dirname, '../../..', 'engine/deconstructors/character-deconstructor.ts'),
            'utf8',
        ) as string;
        expect(src).toMatch(/dialoguePattern[\s\S]{0,200}\[：:“"「『\]/);
    });
});
