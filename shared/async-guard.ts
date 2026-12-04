/**
 * async-guard.ts — 异步续体的「代次守卫」（2026-12-04）
 *
 * ## 为什么单独抽出来
 *
 * `ui/volume-intro-modal.ts` 有多段「await 之后才写盘」的逻辑（保存版本/草稿/
 * 采用/删除）。期间用户切项目，旧项目的续体会污染新项目——这是 2026-12-02
 * `b8ef74ed` 专门修过的 P1 竞态。
 *
 * 原来的判定内联在 Modal 里（`isProjectCurrent`），无法单测：
 * 要验证「切项目后旧续体被丢弃」，得把整个 Modal 跑起来。
 *
 * 抽成纯函数后：
 * - 守卫逻辑可以逐条断言（项目变、代次变、两者都变、都没变）；
 * - Modal 与服务改造共用同一套判定，不会各写一遍。
 */

/** 一次异步操作开始时的上下文快照 */
export interface AsyncEpoch {
    /** 操作发起时的项目标识 */
    project: string;
    /** 操作发起时的代次 */
    epoch: number;
}

/** 当前实时状态（由调用方提供） */
export interface EpochNow {
    project: string;
    epoch: number;
}

/**
 * 判断异步续体是否仍然有效（项目与代次都没变）。
 *
 * @param started - 操作开始时的快照
 * @param now - 当前状态
 * @returns true=可以继续写盘；false=须丢弃续体
 * @example
 * ```ts
 * const started = { project: 'A', epoch: 1 };
 * isEpochCurrent(started, { project: 'B', epoch: 2 }); // false —— 已切项目
 * isEpochCurrent(started, { project: 'A', epoch: 1 }); // true
 * ```
 */
export function isEpochCurrent(started: AsyncEpoch, now: EpochNow): boolean {
    return started.project === now.project && started.epoch === now.epoch;
}

/**
 * 递增代次并返回新的快照（用于「操作开始」或「切项目」）。
 *
 * 两种语义都合法：生成开始时抢占代次（让旧的在途操作失效），
 * 切项目时递增（让所有在途操作失效）。
 *
 * @param project - 当前项目
 * @param epoch - 当前代次
 * @returns 递增后的代次与快照
 */
export function bumpEpoch(project: string, epoch: number): { epoch: number; started: AsyncEpoch } {
    const next = epoch + 1;
    return { epoch: next, started: { project, epoch: next } };
}
