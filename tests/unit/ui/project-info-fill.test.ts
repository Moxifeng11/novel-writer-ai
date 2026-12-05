/**
 * project-info-fill.test.ts — 新建项目把表单信息写进用户可见的「作品信息.md」（AR65 缺陷 84）
 *
 * 真实事故：新建项目「九幽问道」时填了题材/一句话简介，但 `作品信息.md` 是
 * `元文件/作品信息.md` 的原样复制——简介/类型/目标字数全空，且「开始日期」沿用
 * 全局模板里的旧日期（2026-06-27，而当天是 2026-12-06）。
 *
 * 契约：只填空字段（不覆盖已有内容），开始日期修正为本地今天。
 */
import { describe, expect, it } from 'vitest';
import { TFile } from 'obsidian';
import { fillProjectInfo } from '@/ui/services/project-create-service';

const TEMPLATE = `**状态**：连载中
**简介**：
**主角**：
**类型**：
**目标字数**：
**开始日期**：2026-06-27
**完结日期**：
`;

const mkApp = (initial: string | null) => {
    const store = new Map<string, string>();
    const file = new TFile();
    file.path = '长篇小说/示例/作品信息.md';
    if (initial !== null) store.set(file.path, initial);
    const app = {
        vault: {
            // 必须返回真实 TFile 实例：实现里用 instanceof TFile 区分「已存在/新建」
            getAbstractFileByPath: (p: string) => (store.has(p) ? file : null),
            read: async () => store.get(file.path) ?? '',
            modify: async (_f: unknown, content: string) => { store.set(file.path, content); },
            create: async (p: string, content: string) => { store.set(p, content); },
        },
    };
    return { app, store, file };
};

describe('新建项目填充作品信息', () => {
    it('空字段被表单值填充，开始日期改为今天，已有内容不被覆盖', async () => {
        const { app, store } = mkApp(TEMPLATE);
        await fillProjectInfo(app as never, '长篇小说/示例', {
            name: '示例',
            genre: '仙侠',
            projectType: 'original',
            description: '一个被逐出师门的杂役弟子。',
            targetWords: 1000000,
        }, new Date(2026, 11, 6));

        const out = store.get('长篇小说/示例/作品信息.md')!;
        expect(out).toContain('**简介**：一个被逐出师门的杂役弟子。');
        expect(out).toContain('**类型**：仙侠');
        expect(out).toContain('**目标字数**：1000000');
        expect(out).toContain('**开始日期**：2026-12-06');
        expect(out).not.toContain('2026-06-27');
        // 模板里没有的表单项（主角）保持空
        expect(out).toContain('**主角**：');
    });

    it('用户已填写的内容不被覆盖', async () => {
        const prefilled = TEMPLATE.replace('**简介**：', '**简介**：作者自己写的简介');
        const { app, store } = mkApp(prefilled);
        await fillProjectInfo(app as never, '长篇小说/示例', {
            name: '示例',
            genre: '仙侠',
            projectType: 'original',
            description: '表单里的另一段简介',
            targetWords: 500000,
        }, new Date(2026, 11, 6));

        const out = store.get('长篇小说/示例/作品信息.md')!;
        expect(out).toContain('**简介**：作者自己写的简介');
        expect(out).not.toContain('表单里的另一段简介');
    });

    it('作品信息不存在时创建并填入', async () => {
        const { app, store } = mkApp(null);
        await fillProjectInfo(app as never, '长篇小说/示例', {
            name: '示例',
            genre: '都市',
            projectType: 'original',
            description: '简介',
            targetWords: 300000,
        }, new Date(2026, 11, 6));

        const created = store.get('长篇小说/示例/作品信息.md');
        expect(created).toBeTruthy();
        expect(created).toContain('**类型**：都市');
    });
});
