import { describe, expect, it } from 'vitest';
import type { TFile } from 'obsidian';
import { mergeFrontmatterRaw } from '../../../engine/body-writer';
import { DEFAULT_BODY_FORMAT } from '../../../shared/body-format';

describe('mergeFrontmatterRaw — patch 写前合成（归因字段丢失回归）', () => {
    it('已有键覆盖、新键追加', () => {
        const merged = mergeFrontmatterRaw('卷: "第1卷"\nstatus: written\n涉及人物: []', {
            status: 'written',
            'step_template_id': 'bodyGeneration.v3',
            'step_template_version': '3.0.0',
        });
        expect(merged).toContain('status: written');
        expect(merged).toContain('step_template_id: bodyGeneration.v3');
        expect(merged).toContain('step_template_version: 3.0.0');
        expect(merged).toContain('卷: "第1卷"');
    });

    it('数组值序列化为 YAML 内联', () => {
        const merged = mergeFrontmatterRaw('', { 涉及人物: ['沈砚', '姜晚'] });
        expect(merged).toContain('涉及人物: ["沈砚","姜晚"]');
    });

    it('布尔与数字原样', () => {
        const merged = mergeFrontmatterRaw('', { step_truncated: false, word_count: 4380 });
        expect(merged).toContain('step_truncated: false');
        expect(merged).toContain('word_count: 4380');
    });

    it('空 patch 返回原文', () => {
        expect(mergeFrontmatterRaw('status: written', {})).toBe('status: written');
    });
});

describe('mergeFrontmatterRaw — 中文键与块状值重复回归（第二次写同一章）', () => {
    it('已有中文键按块状数组存放时，覆盖而不是追加同名键', () => {
        const existing = '卷: "第1卷"\n涉及人物:\n  - 沈砚\n  - 姜晚\nstatus: written';
        const merged = mergeFrontmatterRaw(existing, { 涉及人物: ['顾青'] });
        expect((merged.match(/^涉及人物:/gm) || []).length).toBe(1);
        expect(merged).toContain('涉及人物: ["顾青"]');
        expect(merged).not.toContain('沈砚');
        expect(merged).not.toMatch(/^\s+- 姜晚$/m);
    });

    it('历史遗留的重复中文键收敛为一行，保留本次新值', () => {
        const existing = '涉及人物: ["甲"]\nstatus: x\n涉及人物: ["乙"]';
        const merged = mergeFrontmatterRaw(existing, { 涉及人物: ['丙'] });
        expect((merged.match(/^涉及人物:/gm) || []).length).toBe(1);
        expect(merged).toContain('涉及人物: ["丙"]');
        expect(merged).not.toContain('甲');
        expect(merged).not.toContain('乙');
    });

    it('ASCII 键的块状映射值被整体替换，不残留孤儿缩进行', () => {
        const existing = 'step_usage:\n  prompt_tokens: 10\n  completion_tokens: 5\nstatus: written';
        const merged = mergeFrontmatterRaw(existing, { step_usage: { prompt_tokens: 20, completion_tokens: 8 } });
        expect((merged.match(/^step_usage:/gm) || []).length).toBe(1);
        expect(merged).not.toMatch(/^\s+prompt_tokens: 10$/m);
        expect(merged).toMatch(/^step_usage: \{"prompt_tokens":20,"completion_tokens":8\}$/m);
        expect(merged).toContain('status: written');
    });

    it('含冒号/井号的字符串值不会被写成非法 YAML', () => {
        const merged = mergeFrontmatterRaw('', { step_finish_reason: '停止: 达到上 # 限' });
        expect(merged).toContain('step_finish_reason: "停止: 达到上 # 限"');
    });
});

describe('BodyWriter — 第二次写入同一章的 frontmatter 归因字段（全路径）', () => {
    it('旧正文已有块状中文实体字段时，新 patch 覆盖且文件里只剩一行', async () => {
        const { BodyWriter } = await import('../../../engine/body-writer');
        const { MockFileSystem } = await import('../../../shared/file-system-port');
        const fs = new MockFileSystem();
        fs.setFile('书/作品信息.md', '# 书');
        const path = '书/03-大纲与章节/正文/第1卷/第2章_正文.md';
        await fs.write(path, '---\n涉及人物:\n  - 沈砚\nstatus: written\n---\n\n# 第2章 旧\n\n旧正文内容足够长。');
        const states = new Map<string, Record<string, unknown>>();
        const frontmatter = {
            async processFrontmatter(file: TFile, updater: (fm: Record<string, unknown>) => void): Promise<void> {
                const fm = { ...(states.get(file.path) || {}) };
                updater(fm);
                states.set(file.path, fm);
            },
        };
        const writer = new BodyWriter({ fs, frontmatter });
        await writer.write({
            path,
            raw: '# 第2章 新\n\n新正文内容足够长。',
            chapterNum: 2,
            chapterName: '第2章',
            volume: '第1卷',
            writingMode: 'pipeline',
            contract: DEFAULT_BODY_FORMAT,
            frontmatterPatch: { 涉及人物: ['顾青'] },
        });
        const content = await fs.read(path);
        expect((content.match(/^涉及人物:/gm) || []).length).toBe(1);
        expect(content).not.toMatch(/^\s+- 沈砚$/m);
        expect(states.get(path)!['涉及人物']).toEqual(['顾青']);
    });
});

describe('BodyWriter — 覆盖前备份（P0-3）', () => {
    it('无 app 时不尝试备份（解耦模式不报错）', async () => {
        const { BodyWriter } = await import('../../../engine/body-writer');
        const { MockFileSystem } = await import('../../../shared/file-system-port');
        const fs = new MockFileSystem();
        fs.setFile('书/作品信息.md', '# 书');
        fs.setFile('书/03-大纲与章节/正文/第1卷/第1章_正文.md', '---\nstatus: written\n---\n\n# 第1章 旧稿\n\n旧正文内容足够长。');
        const writer = new BodyWriter({ fs });
        const result = await writer.write({
            path: '书/03-大纲与章节/正文/第1卷/第1章_正文.md',
            raw: '# 第1章 新稿\n\n新正文内容足够长。',
            chapterNum: 1,
            chapterName: '第1章',
            volume: '第1卷',
            project: '书',
            writingMode: 'pipeline',
        });
        expect(result.created).toBe(false);
        expect(await fs.read(result.path)).toContain('新正文内容');
    });

    it('backupBeforeOverwrite=false 时即便有 app 也跳过', async () => {
        const { BodyWriter } = await import('../../../engine/body-writer');
        const { MockFileSystem } = await import('../../../shared/file-system-port');
        const fs = new MockFileSystem();
        fs.setFile('书/作品信息.md', '# 书');
        fs.setFile('书/正文/第1章_正文.md', '旧正文内容足够长。');
        const app = {} as never;
        const writer = new BodyWriter({ app, fs });
        const result = await writer.write({
            path: '书/正文/第1章_正文.md',
            raw: '# 第1章 新稿\n\n新正文内容足够长。',
            chapterNum: 1,
            chapterName: '第1章',
            project: '书',
            writingMode: 'pipeline',
            backupBeforeOverwrite: false,
        });
        expect(result.created).toBe(false);
    });
});