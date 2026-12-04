import { describe, expect, it, vi } from 'vitest';
import { App, TFolder } from 'obsidian';
import { ProjectRenameService } from '../../../services/project-rename-service';
import { pluginPreferenceFile, pluginStylePatternsFile } from '../../../shared/paths';

describe('ProjectRenameService — 元数据迁移', () => {
    it('重命名后同步 .project / 世界观 / 写作配置 / 偏好文件', async () => {
        const app = new App() as any;
        await app.vault.createFolder('旧名');
        await app.vault.write('旧名/.project', '# 旧名\n\n## 类型\noriginal\n');
        await app.vault.write('旧名/01-世界架构/世界观总览.md', '---\n世界名称: 某界\n项目名称: 旧名\n---\n\n# 世界观\n');
        await app.vault.write('旧名/写作配置.md', '---\nprojectName: 旧名\n---\n');
        await app.vault.adapter.write(pluginPreferenceFile('旧名'), '{"a":1}');
        await app.vault.adapter.write(pluginStylePatternsFile('旧名'), '{"b":2}');

        const renameFile = vi.fn(async (folder: TFolder, newPath: string) => {
            for (const file of app.vault.getFiles()) {
                if (!file.path.startsWith('旧名/')) continue;
                const content = await app.vault.readByPath(file.path);
                await app.vault.write(`${newPath}/${file.path.slice('旧名/'.length)}`, content);
            }
            folder.path = newPath;
        });
        (app as unknown as { fileManager: { renameFile: typeof renameFile } }).fileManager = { renameFile };

        const result = await new ProjectRenameService(app).rename('旧名', '新名');

        expect(result.success).toBe(true);
        expect(renameFile).toHaveBeenCalled();
        expect(await app.vault.adapter.read('新名/.project')).toContain('# 新名');
        expect(await app.vault.adapter.read('新名/01-世界架构/世界观总览.md')).toContain('项目名称: 新名');
        expect(await app.vault.adapter.read('新名/写作配置.md')).toContain('projectName: 新名');
        expect(await app.vault.adapter.exists(pluginPreferenceFile('新名'))).toBe(true);
        expect(await app.vault.adapter.exists(pluginStylePatternsFile('新名'))).toBe(true);
        expect(await app.vault.adapter.exists(pluginPreferenceFile('旧名'))).toBe(false);
    });

    it('不安全名称（路径穿越/分隔符）在服务边界拒绝', async () => {
        const app = new App() as any;
        await app.vault.createFolder('旧名');
        const renameFile = vi.fn();
        app.fileManager = { renameFile };

        await expect(new ProjectRenameService(app).rename('旧名', '../逃逸')).rejects.toThrow('项目名称不合法');
        await expect(new ProjectRenameService(app).rename('旧名', 'a/b')).rejects.toThrow('项目名称不合法');
        expect(renameFile).not.toHaveBeenCalled();
    });

    it('同名不改名，保留项目路径', async () => {
        const app = new App() as any;
        await app.vault.createFolder('旧名');
        const renameFile = vi.fn();
        app.fileManager = { renameFile };

        const result = await new ProjectRenameService(app).rename('旧名', '旧名');
        expect(result.success).toBe(true);
        expect(result.newProject).toBe('旧名');
        expect(renameFile).not.toHaveBeenCalled();
    });

    it('模式库项目：按项目 ID 键迁移偏好与风格文件', async () => {
        const app = new App() as any;
        await app.vault.createFolder('长篇小说/书A');
        await app.vault.write('长篇小说/书A/.project', '# 书A\n');
        await app.vault.adapter.write(pluginPreferenceFile('长篇小说/书A'), '{"id":1}');
        await app.vault.adapter.write(pluginStylePatternsFile('长篇小说/书A'), '{"id":2}');
        const renameFile = vi.fn(async (folder: TFolder, newPath: string) => { folder.path = newPath; });
        app.fileManager = { renameFile };

        const result = await new ProjectRenameService(app).rename('长篇小说/书A', '书B');

        expect(result.newProject).toBe('长篇小说/书B');
        expect(await app.vault.adapter.exists(pluginPreferenceFile('长篇小说/书B'))).toBe(true);
        expect(await app.vault.adapter.exists(pluginStylePatternsFile('长篇小说/书B'))).toBe(true);
        expect(await app.vault.adapter.exists(pluginPreferenceFile('长篇小说/书A'))).toBe(false);
    });

    it('名称含 $ 时世界观/写作配置的替换串不被当成替换模式展开', async () => {
        const app = new App() as any;
        await app.vault.createFolder('旧名');
        await app.vault.write('旧名/.project', '# 旧名\n');
        await app.vault.write('旧名/01-世界架构/世界观总览.md', '---\n世界名称: 某界\n项目名称: 旧名\n---\n');
        await app.vault.write('旧名/写作配置.md', '---\nprojectName: 旧名\n---\n');
        const renameFile = vi.fn(async (folder: TFolder, newPath: string) => {
            for (const file of app.vault.getFiles()) {
                if (!file.path.startsWith('旧名/')) continue;
                const content = await app.vault.readByPath(file.path);
                await app.vault.write(`${newPath}/${file.path.slice('旧名/'.length)}`, content);
            }
            folder.path = newPath;
        });
        (app as unknown as { fileManager: { renameFile: typeof renameFile } }).fileManager = { renameFile };

        const result = await new ProjectRenameService(app).rename('旧名', '新$&');

        expect(result.success).toBe(true);
        expect(await app.vault.adapter.read('新$&/01-世界架构/世界观总览.md')).toContain('项目名称: 新$&');
        expect(await app.vault.adapter.read('新$&/写作配置.md')).toContain('projectName: 新$&');
    });
});

describe('ProjectRenameService — 库根防护', () => {
    it('拒绝把模式库根当项目重命名', async () => {
        const app = new App() as any;
        await app.vault.createFolder('长篇小说');
        const renameFile = vi.fn();
        app.fileManager = { renameFile };

        await expect(new ProjectRenameService(app).rename('长篇小说', '新库名'))
            .rejects.toThrow('拒绝重命名模式库/非项目根目录');
        expect(renameFile).not.toHaveBeenCalled();
    });
});
