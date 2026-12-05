/**
 * settlement-service-partial-states.test.ts — AR21 回归
 *
 * 覆盖章节结算服务对三种「不完整」结果的结构化透传：
 * - 轻结算部分失败（引擎 lightPartial）不得被报成「轻结算完成」；
 * - 回滚不完整（settlementPartial）不得说成「已回滚」；
 * - 附加步骤失败（partialFailure，无 rollback）不得说成「已回滚」；
 * - allowSettlementConfirm 分别授权 already-settled / light-settlement。
 */
import { describe, it, expect } from 'vitest';
import { TFile } from '../../__mocks__/obsidian';
import {
    settleChapter,
    allowSettlementConfirm,
    type SettlementDeps,
    type SettlementTarget,
} from '../../../engine/settlement-service';
import type { SettlementEngine } from '../../../engine/settlement-engine';

const PROJECT = '长篇小说/测试书';
const CHAP_DIR = `${PROJECT}/第1卷/第1章`;
const BODY_PATH = `${CHAP_DIR}/正文.md`;
const BODY_TEXT = '林渊推门而入，看见苏晚站在窗前。';

function makeFile(path: string, name: string): TFile {
    const file = new TFile();
    file.path = path;
    file.name = name;
    file.basename = name.replace(/\.md$/, '');
    file.extension = 'md';
    return file;
}

/** 最小 App 替身：只需 getAbstractFileByPath + read（服务只用到这两处） */
function makeApp(options: { bodyText?: string; reportText?: string } = {}): SettlementDeps['app'] {
    const bodyText = options.bodyText ?? BODY_TEXT;
    const bodyFile = makeFile(BODY_PATH, '正文.md');
    const children: TFile[] = [];
    let reportFile: TFile | undefined;
    if (options.reportText !== undefined) {
        reportFile = makeFile(`${CHAP_DIR}/第1章_分析报告.md`, '第1章_分析报告.md');
        children.push(reportFile);
    }
    const folder = { path: CHAP_DIR, name: '第1章', children };
    const app = {
        vault: {
            getAbstractFileByPath: (p: string) => (p === CHAP_DIR ? folder : p === BODY_PATH ? bodyFile : null),
            read: async (file: TFile) => {
                if (file === bodyFile) return bodyText;
                if (file === reportFile) return options.reportText ?? '';
                throw new Error('unexpected read: ' + file.path);
            },
            process: async () => undefined,
        },
    };
    return app as unknown as SettlementDeps['app'];
}

function makeTarget(): SettlementTarget {
    return {
        project: PROJECT,
        chapDir: CHAP_DIR,
        chapName: '第1章',
        bodyPath: BODY_PATH,
        volumeNumber: 1,
        chapterNumber: 1,
    };
}

const EMPTY_COUNTS = {
    updated: 0,
    created: 0,
    updatedChars: 0,
    updatedForeshadows: 0,
    rejectedFields: [] as unknown[],
    missingEntities: [] as unknown[],
};

function fakeEngine(overrides: Partial<Record<'settle' | 'settleLight', () => Promise<unknown>>> = {}): SettlementEngine {
    return {
        settleLight: overrides.settleLight ?? (async () => ({ ...EMPTY_COUNTS, mode: 'light' })),
        settle: overrides.settle ?? (async () => ({ ...EMPTY_COUNTS, mode: 'full' })),
    } as unknown as SettlementEngine;
}

const alwaysConfirm = async (): Promise<boolean> => true;

describe('settleChapter：轻结算部分失败（AR21 #26）', () => {
    it('lightPartial 时返回 ok:false / light-partial，并透传失败明细与字数', async () => {
        const lightFailures = { entities: ['林渊', '苏晚'], foreshadow: true, bodyFrontmatter: true };
        const outcome = await settleChapter({
            app: makeApp(),
            engine: fakeEngine({
                settleLight: async () => ({ ...EMPTY_COUNTS, mode: 'light', lightPartial: true, lightFailures }),
            }),
            confirm: alwaysConfirm,
        }, makeTarget());

        expect(outcome.ok).toBe(false);
        expect(outcome.mode).toBe('light');
        expect(outcome.aborted).toBe('light-partial');
        expect(outcome.wordCount).toBe(BODY_TEXT.trim().length);
        expect(outcome.lightFailures).toEqual(lightFailures);
        expect(outcome.failure).toContain('实体卡 林渊、苏晚');
        expect(outcome.failure).toContain('伏笔库');
        expect(outcome.failure).toContain('正文状态');
        expect(outcome.failure).toContain('未标记 settled');
    });

    it('lightPartial 但没有明细时也按失败处理（不伪造成功）', async () => {
        const outcome = await settleChapter({
            app: makeApp(),
            engine: fakeEngine({
                settleLight: async () => ({ ...EMPTY_COUNTS, mode: 'light', lightPartial: true }),
            }),
            confirm: alwaysConfirm,
        }, makeTarget());

        expect(outcome.ok).toBe(false);
        expect(outcome.aborted).toBe('light-partial');
        expect(outcome.failure).toContain('部分更新失败');
    });

    it('引擎正常返回时仍是成功轻结算', async () => {
        const outcome = await settleChapter({
            app: makeApp(),
            engine: fakeEngine(),
            confirm: alwaysConfirm,
        }, makeTarget());

        expect(outcome).toEqual({ ok: true, mode: 'light', wordCount: BODY_TEXT.trim().length });
    });
});

describe('settleChapter：完整结算失败状态（AR21 #27）', () => {
    const report = '# 分析报告\n\nUPDATE_CHAR 林渊 状态 清醒\n';

    it('partialFailure（无 rollback）返回 partial-failure，不谎称已回滚', async () => {
        const outcome = await settleChapter({
            app: makeApp({ reportText: report }),
            engine: fakeEngine({
                settle: async () => ({ ...EMPTY_COUNTS, mode: 'full', partialFailure: ['V2 关系', '承诺账本'] }),
            }),
        }, makeTarget());

        expect(outcome.ok).toBe(false);
        expect(outcome.aborted).toBe('partial-failure');
        expect(outcome.failure).toBe('附加步骤失败：V2 关系、承诺账本');
    });

    it('settlementPartial 返回 rollback-incomplete（回滚不完整）', async () => {
        const outcome = await settleChapter({
            app: makeApp({ reportText: report }),
            engine: fakeEngine({
                settle: async () => ({
                    ...EMPTY_COUNTS,
                    mode: 'full',
                    rollback: { reverted: 2, failed: 1 },
                    settlementPartial: true,
                }),
            }),
        }, makeTarget());

        expect(outcome.ok).toBe(false);
        expect(outcome.aborted).toBe('rollback-incomplete');
        expect(outcome.failure).toBe('恢复 2 项，回滚失败 1 项');
    });

    it('完整回滚仍返回 rolled-back，failure 保留回滚统计', async () => {
        const outcome = await settleChapter({
            app: makeApp({ reportText: report }),
            engine: fakeEngine({
                settle: async () => ({ ...EMPTY_COUNTS, mode: 'full', rollback: { reverted: 2, failed: 0 } }),
            }),
        }, makeTarget());

        expect(outcome.ok).toBe(false);
        expect(outcome.aborted).toBe('rolled-back');
        expect(outcome.failure).toBe('恢复 2 项');
    });
});

describe('allowSettlementConfirm：两个确认分支分别授权（AR21 #28）', () => {
    it('缺省 options 一律拒绝', () => {
        expect(allowSettlementConfirm('already-settled', undefined)).toBe(false);
        expect(allowSettlementConfirm('light-settlement', undefined)).toBe(false);
        expect(allowSettlementConfirm('already-settled', {})).toBe(false);
        expect(allowSettlementConfirm('light-settlement', {})).toBe(false);
    });

    it('allowLight 只放行轻结算，不得放行重跑已结算章', () => {
        expect(allowSettlementConfirm('light-settlement', { allowLight: true })).toBe(true);
        expect(allowSettlementConfirm('already-settled', { allowLight: true })).toBe(false);
    });

    it('allowRerun 只放行重跑已结算章，不得单独放行轻结算', () => {
        expect(allowSettlementConfirm('already-settled', { allowRerun: true })).toBe(true);
        expect(allowSettlementConfirm('light-settlement', { allowRerun: true })).toBe(false);
    });

    it('两个开关同时为 true 时两个分支都放行', () => {
        expect(allowSettlementConfirm('already-settled', { allowRerun: true, allowLight: true })).toBe(true);
        expect(allowSettlementConfirm('light-settlement', { allowRerun: true, allowLight: true })).toBe(true);
    });
});

describe('settleChapter：重复结算守卫', () => {
    it('已 settled 且 confirm 拒绝时返回 user-declined', async () => {
        const settledBody = '---\nstatus: settled\n---\n\n正文';
        const outcome = await settleChapter({
            app: makeApp({ bodyText: settledBody }),
            engine: fakeEngine(),
            confirm: async () => false,
        }, makeTarget());

        expect(outcome.ok).toBe(false);
        expect(outcome.aborted).toBe('user-declined');
    });
});
