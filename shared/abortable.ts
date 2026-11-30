/**
 * abortable.ts — 可取消的等待。
 *
 * 重试退避、限流等待如果用裸 `setTimeout`，用户取消后仍会睡满再发下一次请求；
 * 这里把等待与 AbortSignal 绑定，取消时立即返回 false。
 */

/**
 * 等待指定毫秒，取消时提前结束。
 *
 * @param ms - 等待毫秒数
 * @param signal - 取消信号
 * @returns 正常等待结束返回 true；等待期间被取消返回 false
 *
 * @example
 * ```ts
 * if (!(await abortableDelay(1000, signal))) return { error: 'aborted' };
 * ```
 */
export function abortableDelay(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    if (!signal) {
        return new Promise(resolve => {
            window.setTimeout(() => resolve(true), ms);
        });
    }
    return new Promise(resolve => {
        let timer = 0;
        const onAbort = () => {
            window.clearTimeout(timer);
            resolve(false);
        };
        timer = window.setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve(true);
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}
