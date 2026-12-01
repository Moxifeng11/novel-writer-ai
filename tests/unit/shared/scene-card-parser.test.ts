import { describe, expect, it } from 'vitest';
import { parseSceneCards } from '../../../shared/scene-card-parser';
import { parseSceneHeadings } from '../../../engine/scene-expander';

const SAMPLE = `## 场景1：夜探
pov: 林晚
time: 亥时
location: 书房外
objective: 找到密信
conflict: 父亲在门内
turn: 听见咳血
exit_state: 决定破门
status: 未开始

## 场景2：破门
- **pov**: 林晚
- **objective**: 救人
`;

describe('scene-card-parser — 场景卡文本解析', () => {
    it('空文本返回空数组', () => {
        expect(parseSceneCards('')).toEqual([]);
        expect(parseSceneCards('   \n')).toEqual([]);
    });

    it('解析中文场景标题与序号', () => {
        const scenes = parseSceneCards(SAMPLE);
        expect(scenes).toHaveLength(2);
        expect(scenes[0].index).toBe(1);
        expect(scenes[0].name).toBe('夜探');
        expect(scenes[0].fields.pov).toBe('林晚');
        expect(scenes[0].fields.exit_state).toBe('决定破门');
        expect(scenes[1].name).toBe('破门');
        expect(scenes[1].fields.objective).toBe('救人');
    });

    it('容忍加粗与列表前缀', () => {
        const scenes = parseSceneCards(SAMPLE);
        expect(scenes[1].fields.pov).toBe('林晚');
    });

    it('容忍 CRLF', () => {
        const scenes = parseSceneCards(SAMPLE.replace(/\n/g, '\r\n'));
        expect(scenes).toHaveLength(2);
        expect(scenes[0].fields.location).toBe('书房外');
    });

    it('与 engine 的场景标题解析保持 parity', () => {
        const cards = parseSceneCards(SAMPLE);
        const headings = parseSceneHeadings(SAMPLE);
        expect(cards.map((card) => card.index)).toEqual(headings.map((heading) => heading.index));
        expect(cards.map((card) => card.name)).toEqual(headings.map((heading) => heading.name));
    });
});
