/**
 * note-migration-partial-failure.test.ts — AR24：笔记级迁移的写失败不再被吞
 *
 * 旧实现里 apply* 逐文件 catch 只 log.warn：全部写失败时上层仍报「迁移完成」，
 * Agent 甚至谎报「无需迁移」。这里从 service 层锁住三态：
 * 部分失败（ok:true + failed 计数）、全部失败（ok:false + failed 计数，文案由 UI/Agent 组装）。
 */
import { describe, expect, it, vi } from 'vitest';
import { TFile } from '../../__mocks__/obsidian';
import { applyNoteMigration } from '../../../engine/note-migration-service';

const PROJECT = '长篇小说/测试书';
const CHAR_A = `${PROJECT}/01-世界架构/人物/林渊.md`;
const CHAR_B = `${PROJECT}/01-世界架构/人物/苏晚.md`;

function makeFile(path: string): TFile {
    const file = new TFile();
    file.path = path;
    file.basename = path.split('/').pop()!.replace(/\.md$/, '');
    return file;
}

function makeApp(options: {
    frontmatter: Record<string, Record<string, unknown>>;
    failPaths?: string[];
}) {
    const files = Object.keys(options.frontmatter).map(makeFile);
    const failPaths = new Set(options.failPaths ?? []);
    const app = {
        vault: {
            getFiles: () => files,
            getAbstractFileByPath: (path: string) => files.find((f) => f.path === path) ?? null,
        },
        metadataCache: {
            getFileCache: (file: TFile) => ({ frontmatter: options.frontmatter[file.path] }),
        },
        fileManager: {
            processFrontMatter: vi.fn(async (file: TFile, mutate: (fm: Record<string, unknown>) => void) => {
                if (failPaths.has(file.path)) throw new Error('frontmatter boom');
                mutate(options.frontmatter[file.path]);
            }),
        },
    };
    return app;
}

describe('applyNoteMigration — 写失败语义（AR24）', () => {
    it('标签迁移：部分文件写失败 → ok:true 且 failed 如实计数', async () => {
        const app = makeApp({
            frontmatter: {
                [CHAR_A]: { tags: ['人物'] },
                [CHAR_B]: { tags: ['人物'] },
            },
            failPaths: [CHAR_B],
        });

        const result = await applyNoteMigration({ app } as never, PROJECT, 'namespaceTags');

        expect(result.ok).toBe(true);
        expect(result.written).toBe(1);
        expect(result.failed).toBe(1);
        expect(result.applied).toBe(1);
    });

    it('标签迁移：全部文件写失败 → ok:false 且不再报完成', async () => {
        const app = makeApp({
            frontmatter: {
                [CHAR_A]: { tags: ['人物'] },
                [CHAR_B]: { tags: ['人物'] },
            },
            failPaths: [CHAR_A, CHAR_B],
        });

        const result = await applyNoteMigration({ app } as never, PROJECT, 'namespaceTags');

        expect(result.ok).toBe(false);
        expect(result.written).toBe(0);
        expect(result.failed).toBe(2);
        expect(result.error).toBeUndefined();
    });

    it('属性补齐：部分失败仍 ok:true，applied 只计成功文件', async () => {
        const app = makeApp({
            frontmatter: {
                [CHAR_A]: { tags: ['人物'] },
                [CHAR_B]: { tags: ['人物'] },
            },
            failPaths: [CHAR_B],
        });

        const result = await applyNoteMigration({ app } as never, PROJECT, 'completeProperties');

        expect(result.ok).toBe(true);
        expect(result.written).toBe(1);
        expect(result.failed).toBe(1);
        expect(result.applied).toBe(1);
    });

    it('实体链接：applied 只统计成功写入文件的实际改动（旧实现恒等于计划总数）', async () => {
        const app = makeApp({
            frontmatter: {
                [CHAR_A]: { 所属势力: '青云宗' },
                [CHAR_B]: { 所属势力: '青云宗' },
            },
            failPaths: [CHAR_B],
        });

        const result = await applyNoteMigration({ app } as never, PROJECT, 'entityLinks');

        expect(result.ok).toBe(true);
        expect(result.written).toBe(1);
        expect(result.failed).toBe(1);
        expect(result.applied).toBe(1);
    });
});