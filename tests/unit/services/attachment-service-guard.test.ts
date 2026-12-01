/**
 * 附件读取路径守卫：只允许当前项目的附件目录，防止 read_attachment 变成任意文件读取器。
 */

import { describe, expect, it } from 'vitest';
import { App, Vault } from 'obsidian';
import { AttachmentService } from '@/services/attachment-service';
import { legacyAgentAttachmentFolderFor } from '@/shared/project-scoped-paths';

const PROJECT = '长篇小说/书A';
const ATTACH_DIR = `${PROJECT}/04-项目总控/附件`;

function make() {
    const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
    const app = new App();
    app.vault = vault;
    vault._seedFile(`${ATTACH_DIR}/说明.md`, '附件正文');
    vault._seedFile('data.json', '{"apiKey":"sk-secret"}');
    vault._seedFile('长篇小说/书B/04-项目总控/附件/别书.md', '别书内容');
    return { app, service: new AttachmentService(app) };
}

describe('AttachmentService.read — 路径作用域', () => {
    it('读取当前项目附件目录内的文本', async () => {
        const { service } = make();
        const result = await service.read(`${ATTACH_DIR}/说明.md`, { project: PROJECT });
        expect(result?.kind).toBe('text');
        expect(result?.text).toBe('附件正文');
    });

    it('拒绝读取项目外文件（data.json / 其他项目附件 / 路径穿越）', async () => {
        const { service } = make();
        expect(await service.read('data.json', { project: PROJECT })).toBeNull();
        expect(await service.read('长篇小说/书B/04-项目总控/附件/别书.md', { project: PROJECT })).toBeNull();
        expect(await service.read(`${ATTACH_DIR}/../../../../data.json`, { project: PROJECT })).toBeNull();
    });

    it('兼容读取旧版无哈希 Agent 附件目录', async () => {
        const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
        const app = new App();
        app.vault = vault;
        vault._seedFile(`${legacyAgentAttachmentFolderFor(PROJECT)}/old.md`, '旧附件');
        const service = new AttachmentService(app);
        const result = await service.read(`${legacyAgentAttachmentFolderFor(PROJECT)}/old.md`, { project: PROJECT });
        expect(result?.text).toBe('旧附件');
    });

    it('超限文本只返回元信息，不把大文件塞进上下文', async () => {
        const vault = new Vault() as Vault & { _seedFile(path: string, content: string): unknown };
        const app = new App();
        app.vault = vault;
        vault._seedFile(`${ATTACH_DIR}/大文件.md`, 'x'.repeat(600 * 1024));
        const service = new AttachmentService(app);
        const result = await service.read(`${ATTACH_DIR}/大文件.md`, { project: PROJECT });
        expect(result?.truncated).toBe(true);
        expect(result?.text).toBeUndefined();
    });
});
