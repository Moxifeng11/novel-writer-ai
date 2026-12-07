/**
 * ar77-book-source.test.ts — 参考书籍目录（正向列书，AR77 缺陷 132/133 的根本解法）
 *
 * ## 背景：为什么放弃黑名单
 *
 * 「导入书籍」原先从整个 vault 列 md/txt。真实库实测：
 *   - 单本导入候选 **12,268 条**
 *   - 批量导入「从库内选择」**449,892 字符**
 *
 * 里面全是插件自己的产物（版本快照 `v_mxb9t00h_iog1km.md`、步骤结果、派生看板、
 * 系统模板）与项目创作内容（正文、大纲、人物卡、故事核、调研报告）。
 *
 * 先试的办法是「黑名单排除内部产物」，两个导入入口各补了 20 多个目录名仍然漏：
 * 修完单本导入，批量导入又冒出短篇/剧本的 `故事核.md`、`调研报告.md`。
 * 黑名单永远补不全——项目结构会变、用户可能有自定义目录、每加一个入口就要再补一次，
 * 而且越补越可能误伤用户自己的文件。
 *
 * ## 现在的口径
 *
 * 反过来：用户指定一个「参考书籍」目录，插件只从那里（含子目录）列书。
 * 判据只有一条「在不在这个目录下」，不随项目结构变化，也不可能误伤目录外的文件。
 */
import { describe, expect, it } from 'vitest';
import type { App } from 'obsidian';
import {
    DEFAULT_BOOK_SOURCE_DIR,
    normalizeBookSourceDir,
    isUnderDir,
    listBookSources,
    bookSourceHintKey,
} from '@/shared/book-source';

/**
 * 造一个支持目录树遍历的假 vault。
 *
 * `listBookSources` 现在走 `listFolderFiles`（只遍历目标目录，不做全库扫描），
 * 所以替身必须提供 `getAbstractFileByPath` 返回带 `children` 的目录节点。
 */
function fakeApp(paths: string[], existingDirs: string[] = ['参考书籍']): App {
    const files = paths.map(p => ({
        path: p,
        basename: (p.split('/').pop() ?? '').replace(/\.\w+$/, ''),
        extension: (p.match(/\.(\w+)$/)?.[1] ?? '').toLowerCase(),
    }));

    /** 把一个目录路径下的直接子项（文件 + 子目录）建出来 */
    const buildFolder = (dir: string): unknown => {
        const prefix = `${dir}/`;
        const children: unknown[] = [];
        const seenDirs = new Set<string>();

        for (const f of files) {
            if (!f.path.startsWith(prefix)) continue;
            const rest = f.path.slice(prefix.length);
            const slash = rest.indexOf('/');
            if (slash < 0) {
                children.push(f);
            } else {
                const sub = rest.slice(0, slash);
                if (!seenDirs.has(sub)) {
                    seenDirs.add(sub);
                    const child = buildFolder(`${prefix}${sub}`);
                    if (child) children.push(child);
                }
            }
        }
        return { path: dir, children };
    };

    return {
        vault: {
            getFiles: () => files,
            getAbstractFileByPath: (p: string) => {
                if (existingDirs.includes(p)) return buildFolder(p);
                return null;
            },
        },
    } as unknown as App;
}

describe('AR77：目录路径规范化', () => {
    it('去首尾斜杠与空白', () => {
        expect(normalizeBookSourceDir('  /参考书籍/  ')).toBe('参考书籍');
        expect(normalizeBookSourceDir('\\书库\\')).toBe('书库');
    });

    it('空值归一为空串', () => {
        expect(normalizeBookSourceDir(undefined)).toBe('');
        expect(normalizeBookSourceDir(null)).toBe('');
        expect(normalizeBookSourceDir('   ')).toBe('');
    });
});

describe('AR77：目录归属判断', () => {
    it('直接子文件算在目录下', () => {
        expect(isUnderDir('参考书籍/将夜.txt', '参考书籍')).toBe(true);
    });

    it('多级子目录算在目录下', () => {
        expect(isUnderDir('参考书籍/男频/将夜.txt', '参考书籍')).toBe(true);
    });

    it('同前缀的不同目录不算（关键边界）', () => {
        // `参考书籍2/` 不能被 `参考书籍` 误收——这正是用
        // 「前缀 + 分隔符」而不是裸 startsWith 的原因。
        expect(isUnderDir('参考书籍2/将夜.txt', '参考书籍')).toBe(false);
    });

    it('反斜杠路径同样识别', () => {
        expect(isUnderDir('参考书籍\\将夜.txt', '参考书籍')).toBe(true);
    });

    it('目录为空时一律不匹配', () => {
        expect(isUnderDir('参考书籍/将夜.txt', '')).toBe(false);
    });
});

describe('AR77：从来源目录列书', () => {
    it('只返回该目录下的书，目录外的一个都不出现', () => {
        const app = fakeApp([
            '参考书籍/将夜.txt',
            '参考书籍/男频/诡秘之主.txt',
            '长篇小说/某书/03-大纲与章节/正文/第1卷/第1章_正文.md',
            '长篇小说/某书/_versions/chapter/v_mxb9t00h_iog1km.md',
            '长篇小说/某书/04-项目总控/时间线看板.md',
        ]);

        const { files, reason } = listBookSources(app, '参考书籍');

        expect(reason).toBeUndefined();
        expect(files.map(f => f.path)).toEqual([
            '参考书籍/将夜.txt',
            '参考书籍/男频/诡秘之主.txt',
        ]);
    });

    it('支持 .txt / .md / .epub', () => {
        const app = fakeApp([
            '参考书籍/a.txt',
            '参考书籍/b.md',
            '参考书籍/c.epub',
            '参考书籍/d.pdf',
        ]);
        const { files } = listBookSources(app, '参考书籍');
        expect(files.map(f => f.path)).toEqual(['参考书籍/a.txt', '参考书籍/b.md', '参考书籍/c.epub']);
    });

    it('未配置目录 → reason=unconfigured（不退回全库列表）', () => {
        const app = fakeApp(['长篇小说/某书/正文/第1章.md']);
        const { files, reason } = listBookSources(app, '');
        expect(files).toHaveLength(0);
        expect(reason).toBe('unconfigured');
    });

    it('配置了但目录不存在 → reason=missing', () => {
        const app = fakeApp([], []);
        const { reason } = listBookSources(app, '不存在的书库');
        expect(reason).toBe('missing');
    });

    it('目录存在但没有书 → reason=empty', () => {
        const app = fakeApp(['别处/a.txt'], ['参考书籍']);
        const { reason } = listBookSources(app, '参考书籍');
        expect(reason).toBe('empty');
    });

    it('未配置时不误用默认值（由调用方决定默认）', () => {
        // 这是刻意的：库函数不偷偷兜底，调用方必须显式传默认值，
        // 否则「用户清空了设置」会被静默当成「用默认目录」。
        const app = fakeApp(['参考书籍/将夜.txt'], ['参考书籍']);
        const { reason } = listBookSources(app, undefined);
        expect(reason).toBe('unconfigured');
    });
});

describe('AR77：提示键', () => {
    it('三种不可用原因各有独立键', () => {
        expect(bookSourceHintKey('unconfigured')).toBe('kbImport.bookSource.unconfigured');
        expect(bookSourceHintKey('missing')).toBe('kbImport.bookSource.missing');
        expect(bookSourceHintKey('empty')).toBe('kbImport.bookSource.empty');
    });

    it('可用时返回空串', () => {
        expect(bookSourceHintKey(undefined)).toBe('');
    });
});

describe('AR77：默认目录常量', () => {
    it('默认值为「参考书籍」', () => {
        expect(DEFAULT_BOOK_SOURCE_DIR).toBe('参考书籍');
    });
});
