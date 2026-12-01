/**
 * 场景细纲编解码测试（2026-11-16）
 */
import { describe, expect, it } from 'vitest';
import { createDefaultScene, type ExtendedSceneData } from '../../../shared/types';
import {
    appendScenesToContent,
    listCopyTargets,
    parseStepChapterPath,
    renumberScenes,
    serializeScene,
    serializeScenes,
} from '../../../ui/full-writer/scene-outline-format';

function scene(index: number, name: string): ExtendedSceneData {
    const base = createDefaultScene(index);
    return { ...base, name, objective: `目标${index}`, conflict: `冲突${index}` };
}

describe('serializeScene / serializeScenes', () => {
    it('输出场景标题与关键字段', () => {
        const text = serializeScene(scene(1, '开门'), true);
        expect(text).toContain('## 场景1：开门');
        expect(text).toContain('objective: 目标1');
        expect(text).toContain('conflict: 冲突1');
    });

    it('只有最后一个场景写 cliffhanger', () => {
        const scenes = [scene(1, 'a'), scene(2, 'b')];
        const text = serializeScenes(scenes);
        const parts = text.split('## 场景');
        expect(parts[1]).not.toContain('cliffhanger');
        expect(parts[2]).toContain('cliffhanger');
    });

    it('空数组输出空串', () => {
        expect(serializeScenes([])).toBe('');
    });

    it('每个场景段落以空行结尾', () => {
        const text = serializeScenes([scene(1, 'a')]);
        expect(text.endsWith('\n\n')).toBe(true);
    });
});

describe('renumberScenes', () => {
    it('从指定序号往后接排', () => {
        const renamed = renumberScenes([scene(1, 'a'), scene(2, 'b')], 3);
        expect(renamed.map(item => item.index)).toEqual([4, 5]);
    });

    it('不修改入参', () => {
        const input = [scene(1, 'a')];
        renumberScenes(input, 10);
        expect(input[0].index).toBe(1);
    });
});

describe('appendScenesToContent', () => {
    it('目标为空时从 1 开始', () => {
        const text = appendScenesToContent('', 0, [scene(5, 'copied')]);
        expect(text).toContain('## 场景1：copied');
    });

    it('目标已有场景时接着排', () => {
        const text = appendScenesToContent('## 场景1：已有\n\n', 1, [scene(9, 'copied')]);
        expect(text).toContain('## 场景1：已有');
        expect(text).toContain('## 场景2：copied');
    });

    it('追加空数组返回原内容', () => {
        expect(appendScenesToContent('原文', 1, [])).toBe('原文');
    });
});

describe('parseStepChapterPath', () => {
    const STEP_DIR = '书A/03-大纲与章节/步骤结果';

    it('识别真实布局「第N卷/第M章」', () => {
        expect(parseStepChapterPath(`${STEP_DIR}/第1卷/第2章/第2章_Scene展开.md`, STEP_DIR))
            .toEqual({ volNum: 1, chapNum: 2 });
    });

    it('从任意步骤文件识别同一章（不只 Scene 展开）', () => {
        expect(parseStepChapterPath(`${STEP_DIR}/第3卷/第12章/第12章_大纲摘要.md`, STEP_DIR))
            .toEqual({ volNum: 3, chapNum: 12 });
    });

    it('旧正则形态（无目录分隔）不再误判', () => {
        expect(parseStepChapterPath(`${STEP_DIR}/第1卷第2章.md`, STEP_DIR)).toBeNull();
    });

    it('不在步骤结果目录下返回 null', () => {
        expect(parseStepChapterPath('其它项目/第1卷/第2章/第2章_Scene展开.md', STEP_DIR)).toBeNull();
    });
});

describe('listCopyTargets', () => {
    const STEP_DIR = '书A/03-大纲与章节/步骤结果';

    it('同一章的多个步骤文件只保留一条目标', () => {
        const targets = listCopyTargets([
            `${STEP_DIR}/第1卷/第2章/第2章_Scene展开.md`,
            `${STEP_DIR}/第1卷/第2章/第2章_大纲摘要.md`,
        ], STEP_DIR, 9);
        expect(targets).toEqual([{ volNum: 1, chapNum: 2, label: '第1卷 · 第2章' }]);
    });

    it('按卷号→章号升序排列', () => {
        const targets = listCopyTargets([
            `${STEP_DIR}/第2卷/第3章/第3章_Scene展开.md`,
            `${STEP_DIR}/第1卷/第12章/第12章_Scene展开.md`,
            `${STEP_DIR}/第1卷/第2章/第2章_Scene展开.md`,
        ], STEP_DIR, 99);
        expect(targets.map(item => `${item.volNum}-${item.chapNum}`)).toEqual(['1-2', '1-12', '2-3']);
    });

    it('排除当前章', () => {
        const targets = listCopyTargets([
            `${STEP_DIR}/第1卷/第2章/第2章_Scene展开.md`,
            `${STEP_DIR}/第1卷/第3章/第3章_Scene展开.md`,
        ], STEP_DIR, 3);
        expect(targets.map(item => item.chapNum)).toEqual([2]);
    });

    it('忽略步骤目录之外的路径', () => {
        const targets = listCopyTargets([
            '其它项目/03-大纲与章节/步骤结果/第1卷/第2章/第2章_Scene展开.md',
            `${STEP_DIR}/第1卷/第2章/第2章_Scene展开.md`,
        ], STEP_DIR, 99);
        expect(targets).toHaveLength(1);
    });

    it('没有可用路径时返回空数组', () => {
        expect(listCopyTargets([], STEP_DIR, 1)).toEqual([]);
    });
});
