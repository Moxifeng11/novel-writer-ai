import { describe, expect, it } from 'vitest';
import { TYPO_PAIRS, findCommonTypos } from '@/shared/typo-rules';

describe('findCommonTypos', () => {
  it('命中真实错词对并给出正确写法', () => {
    const hits = findCommonTypos('他既使来了，也迫不急待。');
    expect(hits).toEqual([
      { wrong: '既使', right: '即使', index: 1 },
      { wrong: '迫不急待', right: '迫不及待', index: 7 },
    ]);
  });

  it('同一错词出现多次各报一条，并按下标排序', () => {
    const hits = findCommonTypos('既使A，既使B');
    expect(hits.map(h => h.index)).toEqual([0, 4]);
  });

  it('不把「的/得/地」「在/再」「那/哪」「已/以」的正常出现判成错', () => {
    expect(findCommonTypos('他的目光落在那里，雨已经停了。')).toEqual([]);
    // 「得」「地」作补语/状语同样合法
    expect(findCommonTypos('他跑得快，慢慢地走。')).toEqual([]);
  });

  it('对照表只收至少两字的成对错词，避免单字规则误伤', () => {
    expect(TYPO_PAIRS.length).toBeGreaterThan(40);
    for (const [wrong, right] of TYPO_PAIRS) {
      expect(wrong.length).toBeGreaterThanOrEqual(2);
      expect(right.length).toBeGreaterThanOrEqual(2);
      expect(wrong).not.toBe(right);
    }
  });
});
