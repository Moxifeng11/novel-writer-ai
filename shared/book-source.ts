/**
 * book-source.ts — 参考书籍来源目录（AR77 缺陷 132/133 的根本解法）
 *
 * ## 问题
 *
 * 「导入书籍」原先从**整个 vault** 列候选文件。真实库实测：
 *   - 单本导入列表 12,268 条
 *   - 批量导入「从库内选择」449,892 字符
 *
 * 其中绝大多数是插件自己的产物（版本快照 `v_mxb9t00h_iog1km.md`、步骤结果、
 * 派生看板、系统模板）与项目创作内容（正文、大纲、人物卡、故事核、调研报告）。
 * 用户无法判断该选哪个文件，导入功能实际不可用。
 *
 * ## 试过但否掉的方案：黑名单
 *
 * 按目录名排除内部产物（`_versions` / `步骤结果` / `04-项目总控` / `03-大纲与章节` …）。
 * 逐个入口补了 20 多个目录名仍然漏：短篇/剧本项目又冒出 `故事核.md`、`调研报告.md`。
 * 根本问题是**黑名单永远补不全**——项目结构会变、用户可能有自定义目录、
 * 每加一个导入入口就要再补一次，而且越补越可能误伤用户自己的文件。
 *
 * ## 现在的口径：正向
 *
 * 用户指定一个「参考书籍」目录，插件只从那里（含子目录）列书。
 * 目录外的任何文件都不出现在候选里——不需要判断它「是不是内部产物」。
 *
 * 这条路径的好处：
 *  1. 判据只有一条（在不在指定目录下），不随项目结构变化；
 *  2. 误伤不可能发生（用户没放进去的文件不会出现）；
 *  3. 新增导入入口时复用同一个函数，判据不会分叉。
 */
import type { App, TFile } from 'obsidian';
import { listFolderFiles } from './vault-tree';

/**
 * 默认参考书籍目录名。
 *
 * 单独导出常量：调用方（设置页/导入弹窗/批量导入）都引用它，
 * 避免各处再写一遍中文字面量（中文棘轮会把它们算成待迁文案）。
 */
export const DEFAULT_BOOK_SOURCE_DIR = '参考书籍';

/** 可导入书籍的扩展名 */
const BOOK_EXTENSIONS: readonly string[] = ['txt', 'md', 'epub'];

/** 列书结果 */
export interface BookListResult {
    /** 候选书籍文件 */
    files: TFile[];
    /** 实际使用的来源目录（已去掉首尾斜杠） */
    dir: string;
    /**
     * 不可用的原因：
     * - `unconfigured`：用户还没设置来源目录
     * - `missing`：设置的目录在 vault 里不存在
     * - `empty`：目录存在但没有可导入的书籍文件
     */
    reason?: 'unconfigured' | 'missing' | 'empty';
}

/**
 * 规范化目录路径：去首尾斜杠与多余空白。
 *
 * @param dir - 原始目录
 * @returns 规范化后的目录（可能为空串）
 * @example
 * normalizeBookSourceDir('  /参考书籍/  ') // '参考书籍'
 */
export function normalizeBookSourceDir(dir: string | undefined | null): string {
    return String(dir ?? '').trim().replace(/^[/\\]+/, '').replace(/[/\\]+$/, '');
}

/**
 * 判断文件是否位于指定目录之下（含直接子文件，不含目录本身）。
 *
 * 用「路径前缀 + 分隔符」比较而不是 `startsWith(dir)`：
 * `参考书籍2/x.txt` 不应被 `参考书籍` 误收。
 *
 * @param path - 文件路径
 * @param dir - 规范化后的目录
 * @returns 是否位于该目录下
 * @example
 * isUnderDir('参考书籍/将夜.txt', '参考书籍')     // true
 * isUnderDir('参考书籍/子目录/将夜.txt', '参考书籍') // true
 * isUnderDir('参考书籍2/将夜.txt', '参考书籍')    // false
 */
export function isUnderDir(path: string, dir: string): boolean {
    const normalizedPath = String(path ?? '').split('\\').join('/');
    const normalizedDir = normalizeBookSourceDir(dir);
    if (!normalizedDir) return false;
    return normalizedPath.startsWith(`${normalizedDir}/`);
}

/**
 * 从「参考书籍」来源目录列出可导入的书。
 *
 * 不做任何「是不是内部产物」的猜测——只看在不在目录下。
 *
 * @param app - Obsidian 应用
 * @param configuredDir - 用户在设置里填的来源目录
 * @returns 候选文件 + 诊断信息
 * @example
 * const { files, reason } = listBookSources(app, settings.deconstructionEngine.bookSourceDir);
 * if (reason === 'unconfigured') new Notice('请先在设置里指定参考书籍目录');
 */
export function listBookSources(app: App, configuredDir: string | undefined | null): BookListResult {
    const dir = normalizeBookSourceDir(configuredDir);
    if (!dir) return { files: [], dir, reason: 'unconfigured' };

    // 目录不存在：明确区分「未配置」与「配了但不存在」，提示文案不同
    if (!app.vault.getAbstractFileByPath(dir)) {
        return { files: [], dir, reason: 'missing' };
    }

    // 只遍历目标目录（含子目录），不做全库扫描——这既是 hotpaths 门禁的要求，
    // 也是「用户指定书籍目录」这个设计本身的自然实现：
    // 既然只关心这一个目录，就没有理由去碰整个 vault。
    const files = listFolderFiles<TFile>(app.vault, dir, {
        recursive: true,
        extensions: [...BOOK_EXTENSIONS],
        // 书库量级：100MB 上限下最多几十本，5000 足够
        maxFiles: 5000,
    });
    if (files.length === 0) return { files: [], dir, reason: 'empty' };
    return { files, dir };
}

/**
 * 来源目录不可用时的用户提示（走 i18n 键，调用方自行 t()）。
 *
 * @param reason - 不可用原因
 * @returns i18n 键；可用时返回空串
 * @example
 * const key = bookSourceHintKey('unconfigured'); // 'kbImport.bookSource.unconfigured'
 */
export function bookSourceHintKey(reason: BookListResult['reason']): string {
    if (!reason) return '';
    return `kbImport.bookSource.${reason}`;
}
