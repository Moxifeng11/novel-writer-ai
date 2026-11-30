/**
 * body-save-controller.test.ts — 保存失败原因可观测
 *
 * 此前 saveBody 只返回 boolean，E2E 看到 false 无法区分「空正文 / 未绑定 /
 * 外部覆盖 / 项目删除 / 写盘异常」。这里锁五个分支的机器可读 reason，
 * 并确保成功后清空失败状态。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';

const mocks = vi.hoisted(() => ({
    write: vi.fn(async (_req: unknown): Promise<void> => undefined),
}));

vi.mock('@/engine/body-writer', () => ({
    BodyWriter: class {
        write(req: unknown): Promise<void> {
            return mocks.write(req);
        }
    },
}));

import {
    BodySaveController,
    type BodySaveHost,
} from '@/ui/cowrite/body-save-controller';

function makeHost(overrides: Partial<BodySaveHost> = {}): BodySaveHost {
    const adapter = {
        exists: vi.fn(async () => true),
        read: vi.fn(async () => 'disk body'),
    };
    const host: BodySaveHost = {
        app: { vault: { adapter } } as unknown as App,
        getBodyText: () => '正文内容',
        getIdentity: () => ({
            project: '长篇小说/书A',
            volume: '第1卷',
            chapterNum: 1,
            chapterName: '第1章',
            bodyPath: '长篇小说/书A/03-大纲与章节/正文/第1卷/第1章_正文.md',
        }),
        updateControlState: vi.fn(),
        getChapterTitle: vi.fn(async () => ''),
        isSameChapterIdentity: () => true,
        onSaved: vi.fn(),
        takePendingAutoSave: () => false,
        scheduleAutoSave: vi.fn(),
        ...overrides,
    };
    (host as unknown as { adapter: typeof adapter }).adapter = adapter;
    return host;
}

function adapterOf(host: BodySaveHost) {
    return (host.app.vault.adapter as unknown as {
        exists: ReturnType<typeof vi.fn>;
        read: ReturnType<typeof vi.fn>;
    });
}

beforeEach(() => {
    mocks.write.mockReset();
    mocks.write.mockResolvedValue(undefined);
});

describe('BodySaveController 失败原因', () => {
    it('空正文 → empty-body', async () => {
        const host = makeHost({ getBodyText: () => '   ' });
        const controller = new BodySaveController(host);
        expect(await controller.save(false)).toBe(false);
        expect(controller.lastFailure?.reason).toBe('empty-body');
    });

    it('未绑定章节 → unbound-chapter', async () => {
        const host = makeHost({
            getIdentity: () => ({ project: '', volume: '', chapterNum: 0, chapterName: '', bodyPath: '' }),
        });
        const controller = new BodySaveController(host);
        expect(await controller.save(false)).toBe(false);
        expect(controller.lastFailure?.reason).toBe('unbound-chapter');
    });

    it('外部覆盖 → external-overwrite', async () => {
        const host = makeHost();
        const controller = new BodySaveController(host);
        expect(await controller.save(false)).toBe(true);

        // 本视图上次写 A；磁盘被其它入口改成 X；本次要写 B
        mocks.write.mockImplementation(async (req: unknown) => {
            const body = (req as { raw: string }).raw;
            adapterOf(host).read.mockResolvedValue(body);
        });
        (host as unknown as { getBodyText: () => string }).getBodyText = () => '本视图的新正文';
        // 第一次成功已把 lastWritten 记为旧正文；把磁盘改成第三方内容
        adapterOf(host).read.mockResolvedValue('第三方改过的正文');

        expect(await controller.save(false)).toBe(false);
        expect(controller.lastFailure?.reason).toBe('external-overwrite');
    });

    it('载入基线后，外部新正文在首次保存时也会被拒绝覆盖', async () => {
        const host = makeHost();
        const controller = new BodySaveController(host);
        controller.rememberBaseline(host.getIdentity(), '打开时的磁盘旧正文');
        // 编辑器仍是打开时的旧内容；工作台已写入新正文
        (host as unknown as { getBodyText: () => string }).getBodyText = () => '打开时的磁盘旧正文';
        adapterOf(host).read.mockResolvedValue('工作台刚生成的新正文');

        expect(await controller.save(false)).toBe(false);
        expect(controller.lastFailure?.reason).toBe('external-overwrite');
        expect(mocks.write).not.toHaveBeenCalled();
    });

    it('项目删除 → project-missing', async () => {
        mocks.write.mockRejectedValue(new Error('项目已不存在：长篇小说/书A'));
        const controller = new BodySaveController(makeHost());
        expect(await controller.save(false)).toBe(false);
        expect(controller.lastFailure?.reason).toBe('project-missing');
    });

    it('写盘异常 → write-failed，并保留 message', async () => {
        mocks.write.mockRejectedValue(new Error('磁盘写满'));
        const controller = new BodySaveController(makeHost());
        expect(await controller.save(false)).toBe(false);
        expect(controller.lastFailure).toEqual({ reason: 'write-failed', message: '磁盘写满' });
    });

    it('成功保存清空失败状态', async () => {
        const host = makeHost();
        const controller = new BodySaveController(host);
        mocks.write.mockRejectedValueOnce(new Error('临时失败'));
        expect(await controller.save(false)).toBe(false);
        expect(controller.lastFailure?.reason).toBe('write-failed');

        expect(await controller.save(false)).toBe(true);
        expect(controller.lastFailure).toBeNull();
    });
});
