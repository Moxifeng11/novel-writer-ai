/**
 * write-lock — 单路径串行与多路径固定顺序锁
 */
import { describe, expect, it } from 'vitest';
import { withWriteLock, withWriteLocks } from '../../../shared/write-lock';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('write-lock', () => {
    it('同路径写入串行执行', async () => {
        const order: string[] = [];
        await Promise.all([
            withWriteLock('same', async () => { order.push('first-start'); await sleep(10); order.push('first-end'); }),
            withWriteLock('same', async () => { order.push('second'); }),
        ]);
        expect(order).toEqual(['first-start', 'first-end', 'second']);
    });

    it('多路径锁按固定顺序持有，外部单路径写入不会插入临界区', async () => {
        const order: string[] = [];
        await Promise.all([
            withWriteLocks(['b', 'a'], async () => {
                order.push('multi-start');
                await sleep(10);
                order.push('multi-end');
            }),
            withWriteLock('a', async () => { order.push('single-a'); }),
        ]);
        expect(order).toEqual(['multi-start', 'multi-end', 'single-a']);
    });

    it('重复路径去重，不会自锁死', async () => {
        let entered = false;
        await withWriteLocks(['a', 'a', ''], async () => { entered = true; });
        expect(entered).toBe(true);
    });
});
