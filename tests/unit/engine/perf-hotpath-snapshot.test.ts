/**
 * perf-hotpath-snapshot.test.ts — 大项目热路径快照复用（2026-11-30 C 批）
 *
 * 锁三件事：
 * 1. buildEntityRelationsBlock 传入 files 快照后不再自己 getFiles（单次 build 从 ~11 次降到 1 次）；
 * 2. ProjectIndexService.ensure 缓存命中不再 scan（旧实现命中也要 O(项目全部 md) 扫描一次）；
 * 3. main.ts 的 vault 事件不因写「索引.json」标脏，避免索引自失效循环。
 */
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildEntityRelationsBlock } from '../../../engine/entity-graph';
import { ProjectIndexService } from '../../../services/project-index-service';

const read = (rel: string): string => fs.readFileSync(
    path.resolve(__dirname, '../../../', rel),
    'utf8',
);

describe('entity-graph：files 快照复用', () => {
    it('传入 files 时不调用 app.vault.getFiles', async () => {
        const getFiles = vi.fn(() => []);
        const app = {
            vault: {
                getFiles,
                adapter: { exists: async () => false, read: async () => '' },
            },
            metadataCache: { getFileCache: () => ({ frontmatter: {} }) },
        } as never;

        await buildEntityRelationsBlock(app, '长篇小说/书甲', ['林深'], { maxChars: 8, files: [] });
        expect(getFiles).not.toHaveBeenCalled();
    });

    it('不传 files 时保持旧行为（回退 getFiles）', async () => {
        const getFiles = vi.fn(() => []);
        const app = {
            vault: {
                getFiles,
                adapter: { exists: async () => false, read: async () => '' },
            },
            metadataCache: { getFileCache: () => ({ frontmatter: {} }) },
        } as never;

        await buildEntityRelationsBlock(app, '长篇小说/书甲', ['林深'], { maxChars: 8 });
        expect(getFiles).toHaveBeenCalled();
    });
});

describe('ProjectIndexService：缓存命中不再全量扫描', () => {
    it('第二次 ensure 直接返回缓存，scan 只跑一次', async () => {
        const app = {
            vault: {
                // 项目身份标记存在，ensure 才会走真实扫描/缓存路径
                // （非项目目录现在直接返回空索引、不落盘，见 ensure 的空项目守卫）。
                getAbstractFileByPath: (path: string) => path.endsWith('/.project') ? {} : null,
                create: async () => undefined,
                modify: async () => undefined,
            },
            metadataCache: { getFileCache: () => null, resolvedLinks: {} },
        } as never;
        const service = new ProjectIndexService(app);
        const scanSpy = vi.spyOn(service as unknown as { scan(project: string): unknown[] }, 'scan')
            .mockReturnValue([]);

        await service.ensure('长篇小说/书甲');
        await service.ensure('长篇小说/书甲');

        expect(scanSpy).toHaveBeenCalledTimes(1);
    });

    it('非项目目录不扫描、不落盘（避免写到库根 04-项目总控/索引.json）', async () => {
        const create = vi.fn(async () => undefined);
        const app = {
            vault: {
                getAbstractFileByPath: () => null,
                create,
                createFolder: async () => undefined,
                modify: async () => undefined,
            },
            metadataCache: { getFileCache: () => null, resolvedLinks: {} },
        } as never;
        const service = new ProjectIndexService(app);
        const scanSpy = vi.spyOn(service as unknown as { scan(project: string): unknown[] }, 'scan')
            .mockReturnValue([]);

        const index = await service.ensure('');

        expect(index.entries).toEqual([]);
        expect(scanSpy).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    });
});

describe('热路径不变量', () => {
    it('template-vars-builder 的 buildContextVars 复用调用方快照（不再自行全库扫描）', () => {
        // 行为断言在 tests/unit/ui/pure-helpers-coverage.test.ts
        // 「一次 build 只取一份全库文件快照」：这里只锁「同一次 build 内快照被透传」的结构，
        // 防止 buildContextVars 重新自取 getFiles 造成第二次全库扫描。
        const source = read('ui/full-writer/template-vars-builder.ts');
        expect(source).toContain('sharedVaultFiles');
        expect(source).toContain('buildContextVars(deps, vars, d, vaultFiles)');
    });

    it('main.ts 不把索引自身写入当作项目脏事件', () => {
        const source = read('main.ts');
        expect(source).toContain("path.endsWith('/索引.json')");
    });
});
