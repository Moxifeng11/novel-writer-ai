/**
 * AR59 缺陷 77：旧格式章节文件迁移时 frontmatter 只认 LF，CRLF/BOM 文件丢标题与类型标签。
 *
 * `engine/chapter-utils.ts#migrateLegacyFile` 有两处 LF-only 正则：
 *
 *   :141  const fm = content.match(/^---\n[\s\S]*?\n---/);           // tags → 类型推断
 *   :174  const fm = content.match(/^---\n[\s\S]*?\n---/);           // 标题 → 新文件名
 *
 * 旧格式文件（文件名不含「正文/大纲摘要/…」这类类型词）走这条路：先用 frontmatter 的
 * `tags` 推断类型，再用 `标题` 生成新文件名 `第X章_标题_正文.md`。
 * 用户早期用记事本创建的章节文件通常是 CRLF（甚至带 BOM），两处正则都匹配不到 →
 *  - 类型推断退化到内容关键词兜底（「字数」→ 正文、「核心冲突」→ 大纲摘要…），可能误判；
 *  - `标题` 取不到 → 新文件名丢失标题，只剩 `第X章_正文.md`。
 *
 * 这条路径由 `normalizeChapterFiles` 在每次 `getChapterFileAsync` / `restoreChapterState`
 * 时对旧格式文件触发，属真实使用路径（打开旧项目即触发）。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { App, TFile, TFolder } from 'obsidian';

vi.mock('@/main', () => ({ default: class NovelWriterPlugin {} }));

import { migrateLegacyFile } from '@/engine/chapter-utils';

const CHAP_DIR = '旧项目/03-大纲与章节/步骤结果/第1卷/第1章';
const CHAPTER_NAME = '第1章';

/** 旧格式文件名：不含任何类型词，触发 frontmatter 推断 */
const LEGACY_NAME = '旧稿.md';

interface MockVault {
    files: Map<string, string>;
    created: string[];
}

function makeApp(content: string): { app: App; vault: MockVault } {
    const files = new Map<string, string>([[`${CHAP_DIR}/${LEGACY_NAME}`, content]]);
    const created: string[] = [];
    const app = new App();

    const chapterFolder = new TFolder();
    chapterFolder.path = CHAP_DIR;
    chapterFolder.name = CHAPTER_NAME;
    const legacyFile = new TFile();
    legacyFile.path = `${CHAP_DIR}/${LEGACY_NAME}`;
    legacyFile.name = LEGACY_NAME;
    legacyFile.basename = '旧稿';
    legacyFile.extension = 'md';
    chapterFolder.children = [legacyFile];

    app.vault.getAbstractFileByPath = (path: string) => {
        if (path === CHAP_DIR) return chapterFolder;
        if (path === legacyFile.path) return legacyFile;
        if (path.startsWith(CHAP_DIR + '/')) {
            const name = path.slice(CHAP_DIR.length + 1);
            const found = chapterFolder.children.find(c => c.name === name);
            if (found) return found;
            if (files.has(path)) {
                const f = new TFile();
                f.path = path;
                f.name = name;
                f.basename = name.replace(/\.md$/, '');
                f.extension = 'md';
                return f;
            }
        }
        return null;
    };
    app.vault.getFiles = () => [legacyFile];
    app.vault.read = async (file: { path: string }) => files.get(file.path) ?? '';
    app.vault.create = async (path: string, data: string) => {
        files.set(path, data);
        created.push(path);
        const f = new TFile();
        f.path = path;
        f.name = path.split('/').pop() || '';
        f.basename = f.name.replace(/\.md$/, '');
        f.extension = 'md';
        chapterFolder.children.push(f);
        return f;
    };
    app.vault.modify = async (file: { path: string }, data: string) => { files.set(file.path, data); };
    app.vault.delete = async (file: { path: string }) => { files.delete(file.path); };
    // migrateLegacyFile 用 fs.rename 搬迁，底层是 adapter.rename
    (app.vault as unknown as { adapter: Record<string, unknown> }).adapter = {
        rename: async (oldPath: string, newPath: string) => {
            const data = files.get(oldPath);
            if (data === undefined) throw new Error('missing ' + oldPath);
            files.delete(oldPath);
            files.set(newPath, data);
            created.push(newPath);
            const idx = chapterFolder.children.findIndex(c => c.name === oldPath.split('/').pop());
            if (idx >= 0) chapterFolder.children.splice(idx, 1);
            const f = new TFile();
            f.path = newPath;
            f.name = newPath.split('/').pop() || '';
            f.basename = f.name.replace(/.md$/, '');
            f.extension = 'md';
            chapterFolder.children.push(f);
        },
        exists: async (p: string) => files.has(p),
        read: async (p: string) => files.get(p) ?? '',
        write: async (p: string, d: string) => { files.set(p, d); },
        remove: async (p: string) => { files.delete(p); },
        mkdir: async () => undefined,
        list: async () => ({ files: [], folders: [] }),
        stat: async () => null,
    };
    app.vault.trash = async () => undefined;
    app.fileManager = { trashFile: async () => undefined } as never;
    return { app, vault: { files, created } };
}

/** 旧格式正文（带标题键，LF） */
const LEGACY_BODY = '这是旧稿的正文内容，足够长以通过关键词推断。';

function legacyCard(eol: string, bom = false): string {
    return `${bom ? '\uFEFF' : ''}---${eol}tags:${eol}  - 正文${eol}标题: 试炼${eol}---${eol}${eol}${LEGACY_BODY}`;
}

beforeEach(() => { /* 每个用例独立造 app */ });

describe('AR59 旧格式迁移容忍 CRLF/BOM（缺陷 77）', () => {
    it('LF 文件：新文件名带标题（基准）', async () => {
        const { app, vault } = makeApp(legacyCard('\n'));
        const file = app.vault.getAbstractFileByPath(`${CHAP_DIR}/${LEGACY_NAME}`) as TFile;
        const migrated = await migrateLegacyFile(app, file, CHAPTER_NAME);
        expect(migrated?.name).toContain('试炼');
        expect(vault.created.some(p => p.includes('_试炼_'))).toBe(true);
    });

    it('CRLF 文件：新文件名仍带标题（旧实现丢失）', async () => {
        const { app, vault } = makeApp(legacyCard('\r\n'));
        const file = app.vault.getAbstractFileByPath(`${CHAP_DIR}/${LEGACY_NAME}`) as TFile;
        const migrated = await migrateLegacyFile(app, file, CHAPTER_NAME);
        expect(vault.created.some(p => p.includes('_试炼_'))).toBe(true);
    });

    it('BOM 文件：新文件名仍带标题（旧实现丢失）', async () => {
        const { app, vault } = makeApp(legacyCard('\n', true));
        const file = app.vault.getAbstractFileByPath(`${CHAP_DIR}/${LEGACY_NAME}`) as TFile;
        await migrateLegacyFile(app, file, CHAPTER_NAME);
        expect(vault.created.some(p => p.includes('_试炼_'))).toBe(true);
    });

    it('BOM + CRLF 文件：新文件名仍带标题', async () => {
        const { app, vault } = makeApp(legacyCard('\r\n', true));
        const file = app.vault.getAbstractFileByPath(`${CHAP_DIR}/${LEGACY_NAME}`) as TFile;
        await migrateLegacyFile(app, file, CHAPTER_NAME);
        expect(vault.created.some(p => p.includes('_试炼_'))).toBe(true);
    });

    it('CRLF 文件的 tags 能推断出类型（不靠关键词兜底）', async () => {
        // tags 标「大纲摘要」但正文里刻意写「字数」（关键词兜底会判成正文）
        const content = '---\r\ntags:\r\n  - 大纲摘要\r\n标题: 分卷规划\r\n---\r\n\r\n这里提到字数和章节编号，但类型应由 tags 决定。';
        const { app, vault } = makeApp(content);
        const file = app.vault.getAbstractFileByPath(`${CHAP_DIR}/${LEGACY_NAME}`) as TFile;
        await migrateLegacyFile(app, file, CHAPTER_NAME);
        // tags 优先 ⇒ 大纲摘要；若 tags 读不到就会退化成「正文」
        expect(vault.created.some(p => p.includes('大纲摘要'))).toBe(true);
    });

    it('无 frontmatter 的旧文件仍可迁移（回归）', async () => {
        const { app, vault } = makeApp(`${LEGACY_BODY}\n核心冲突：某事`);
        const file = app.vault.getAbstractFileByPath(`${CHAP_DIR}/${LEGACY_NAME}`) as TFile;
        await migrateLegacyFile(app, file, CHAPTER_NAME);
        expect(vault.created.some(p => p.includes('大纲摘要'))).toBe(true);
    });
});
