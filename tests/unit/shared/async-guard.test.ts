/**
 * async-guard.test.ts — 异步续体代次守卫（2026-12-04）
 *
 * 背景：`ui/volume-intro-modal.ts` 的生成/保存/采用/删除都是「await 之后写盘」，
 * 期间切项目会让旧项目的续体污染新项目。2026-12-02 `b8ef74ed` 修过一次这样的 P1。
 *
 * 本测试锁住判定的四种情形，作为改造（生成段改调服务）前的安全网。
 */
import { describe, expect, it } from 'vitest';
import { bumpEpoch, isEpochCurrent } from '@/shared/async-guard';

describe('isEpochCurrent — 续体有效性判定', () => {
    it('项目与代次都没变 → 继续（正常路径）', () => {
        expect(isEpochCurrent({ project: 'A', epoch: 1 }, { project: 'A', epoch: 1 })).toBe(true);
    });

    it('切了项目（代次也递增）→ 丢弃', () => {
        expect(isEpochCurrent({ project: 'A', epoch: 1 }, { project: 'B', epoch: 2 })).toBe(false);
    });

    it('项目字符串相同但代次递增（同一项目重开/刷新）→ 丢弃', () => {
        // 关键：不能只比项目名。同一项目内重新发起也会让旧续体失效，
        // 否则两个并发生成的结果会互相覆盖。
        expect(isEpochCurrent({ project: 'A', epoch: 1 }, { project: 'A', epoch: 2 })).toBe(false);
    });

    it('代次相同但项目变了（理论上不该发生，仍须拦截）→ 丢弃', () => {
        expect(isEpochCurrent({ project: 'A', epoch: 1 }, { project: 'B', epoch: 1 })).toBe(false);
    });

    it('连续多次切项目后，最初的快照始终失效', () => {
        const started = { project: 'A', epoch: 1 };
        expect(isEpochCurrent(started, { project: 'B', epoch: 2 })).toBe(false);
        expect(isEpochCurrent(started, { project: 'C', epoch: 3 })).toBe(false);
        expect(isEpochCurrent(started, { project: 'A', epoch: 4 })).toBe(false);
    });
});

describe('bumpEpoch — 代次递增', () => {
    it('返回新代次与对应快照', () => {
        const { epoch, started } = bumpEpoch('A', 3);
        expect(epoch).toBe(4);
        expect(started).toEqual({ project: 'A', epoch: 4 });
    });

    it('新快照对自身有效、对旧代次无效', () => {
        const { started } = bumpEpoch('A', 3);
        expect(isEpochCurrent(started, { project: 'A', epoch: 4 })).toBe(true);
        // 旧代次（3）已失效：这保证「切项目时递增」能让在途操作全部作废
        expect(isEpochCurrent({ project: 'A', epoch: 3 }, { project: 'A', epoch: 4 })).toBe(false);
    });

    it('连续 bump 每次都产生互斥的代次', () => {
        const first = bumpEpoch('A', 0);
        const second = bumpEpoch(first.started.project, first.epoch);
        expect(isEpochCurrent(first.started, { project: 'A', epoch: second.epoch })).toBe(false);
        expect(isEpochCurrent(second.started, { project: 'A', epoch: second.epoch })).toBe(true);
    });
});
