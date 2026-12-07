/**
 * file-system-port.ts — 文件系统抽象接口
 *
 * 目的：将 engine 层与 Obsidian 平台解耦，实现真正的关注点分离。
 *
 * 背景：
 * - engine/ 目录中 18 个文件直接导入 obsidian 并操作 app.vault
 * - 这违反了分层架构原则，导致难以测试、难以复用、难以迁移
 *
 * 使用方式：
 * 1. engine/ 的类/函数接收 FileSystemPort 参数，而非直接使用 app
 * 2. UI 层创建 ObsidianFileSystem 实例并传给 engine 层
 * 3. 测试时可以使用 MockFileSystem 进行单元测试
 *
 * 示例：
 * ```typescript
 * // 之前（违反分层）
 * constructor(private plugin: NovelWriterPlugin) {
 *     this.app = plugin.app;
 * }
 *
 * // 之后（遵循分层）
 * constructor(private fs: FileSystemPort, private app: App) {
 * }
 * ```
 */

import { TFile, TFolder } from 'obsidian';
import { dedupeFrontmatterKeys } from './frontmatter';
import { trashVaultEntry } from './file-removal';

/**
 * 文件系统操作接口
 * 封装文件系统的基本操作，使 engine 层无需依赖具体平台
 */
export interface FileSystemPort {
    // ── 文件操作 ──────────────────────────────────────────────
    /**
     * 读取文件内容
     *
     * @param path - 路径
     * @returns 文本结果
     */
    read(path: string): Promise<string>;
    /**
     * 写入文件（已存在则覆盖）
     *
     * @param path - 路径
     * @param content - 内容
     */
    write(path: string, content: string): Promise<void>;
    /**
     * 检查文件是否存在
     *
     * @param path - 路径
     * @returns 是否成功
     */
    exists(path: string): Promise<boolean>;
    /**
     * 获取文件元数据（不存在返回 null）
     *
     * @param path - 路径
      * @returns TFile 或 null
     */
    getFile(path: string): Promise<TFile | null>;
    /**
     * 文件的时间戳与大小（不存在返回 null）。
     *
     * 与 getFile 分开是必要的：配置目录（.obsidian/plugins/...）里的文件
     * 不在 vault 索引中，getAbstractFileByPath 恒为 null，但 adapter.stat
     * 能拿到真实的 mtime/size。变更检测只关心这两个数字，不需要 TFile。
     */
    getFileStamp?(path: string): Promise<{ mtime: number; size: number } | null>;
    /**
     * 获取文件夹元数据（不存在返回 null）
     *
     * @param path - 路径
      * @returns TFolder 或 null
     */
    getFolder(path: string): Promise<TFolder | null>;
    /**
     * 列出目录下的所有文件（递归）
     *
     * @param dirPath - 目录路径
     * @returns 结果数组
     */
    listFiles(dirPath: string): Promise<TFile[]>;
    /**
     * 列出目录下的所有文件夹（递归）
     *
     * @param dirPath - 目录路径
     * @returns 结果数组
     */
    listFolders(dirPath: string): Promise<TFolder[]>;
    /**
     * 创建目录（递归）
     *
     * @param dirPath - 目录路径
     */
    mkdir(dirPath: string): Promise<void>;
    /**
     * 获取目录下所有条目
     *
     * @param dirPath - 目录路径
     * @returns 结果数组
     */
    listAll(dirPath: string): Promise<Array<TFile | TFolder>>;
    /**
     * 删除文件或目录
     *
     * @param path - 路径
     */
    delete(path: string): Promise<void>;
    /**
     * 重命名/移动文件
     *
     * @param oldPath - 旧路径
     * @param newPath - 新路径
     */
    rename(oldPath: string, newPath: string): Promise<void>;
}

/**
 * Frontmatter 操作接口
 * 封装 Obsidian 的 frontmatter 处理
 */
export interface FrontmatterPort {
    /**
     * 处理文件的 frontmatter（原子操作）
     *
     * @param file - 文件
     * @param updater - 更新函数
     */
    processFrontmatter(file: TFile, updater: (fm: Record<string, unknown>) => void): Promise<void>;
}

/**
 * Vault 元数据接口
 * 封装 vault 的元数据查询
 */
export interface VaultMetaPort {
    /**
     * 获取所有文件
     *
     * @returns 结果数组
     */
    getFiles(): TFile[];
    /**
     * 获取所有文件夹
     *
     * @returns 结果数组
     */
    getFolders(): TFolder[];
    /**
     * 根据路径获取抽象文件
     *
     * @param path - 路径
      * @returns TFile 或 null
     */
    getAbstractFileByPath(path: string): TFile | TFolder | null;
}

/**
 * Obsidian 平台适配器
 * 实现 FileSystemPort 接口，封装 Obsidian 的文件系统操作
 */
export class ObsidianFileSystem implements FileSystemPort {
    constructor(
        private app: import('obsidian').App,
    ) {}

    /**
     * 路径是否位于 Obsidian 配置目录（如 `.obsidian/plugins/<id>/data`）。
     * vault 索引只覆盖用户 vault：配置目录里的文件 getAbstractFileByPath 恒为 null、
     * getFiles 也列不出来，必须回退到 vault.adapter 才能读写。
     */
    private isUnderConfigDir(path: string): boolean {
        const configDir = this.app.vault.configDir;
        return path === configDir || path.startsWith(`${configDir}/`);
    }

    private async adapterExists(path: string): Promise<boolean> {
        try {
            return await this.app.vault.adapter.exists(path);
        } catch {
            return false;
        }
    }

    /**
     * 读取文件内容。
     *
     * @param path - 文件路径
     * @returns 文件内容
     */
    async read(path: string): Promise<string> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
            return await this.app.vault.read(file);
        }
        if (await this.adapterExists(path)) {
            return await this.app.vault.adapter.read(path);
        }
        throw new Error(`File not found: ${path}`);
    }

    /**
     * 写入文件；已存在则覆盖（索引内走 vault.modify）。
     *
     * @param path - 文件路径
     * @param content - 新内容
     */
    async write(path: string, content: string): Promise<void> {
        const existing = this.app.vault.getAbstractFileByPath(path);
        if (existing instanceof TFile) {
            await this.app.vault.modify(existing, content);
        } else if (existing) {
            throw new Error(`Path is a folder, not a file: ${path}`);
        } else if (this.isUnderConfigDir(path) || await this.adapterExists(path)) {
            // 配置目录（插件数据）不在索引里，vault.create 建不出来；
            // 索引外的已存在文件同样只能走 adapter。
            await this.app.vault.adapter.write(path, content);
        } else {
            await this.app.vault.create(path, content);
        }
    }

    /**
     * 判断文件或目录是否存在。
     *
     * @param path - 文件
     * @returns 是否存在
     */
    async exists(path: string): Promise<boolean> {
        if (this.app.vault.getAbstractFileByPath(path) !== null) return true;
        return this.adapterExists(path);
    }

    /**
     * 按路径取 TFile；不存在或不是文件时返回 null。
     *
     * @param path - 文件路径
     * @returns TFile 或 null
     */
    async getFile(path: string): Promise<TFile | null> {
        const file = this.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? file : null;
    }

    /**
     * 取文件 mtime/size（索引外文件回退 adapter.stat）。
     *
     * @param path - 文件路径
     * @returns 时间戳/大小或 null
     */
    async getFileStamp(path: string): Promise<{ mtime: number; size: number } | null> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
            return { mtime: file.stat?.mtime ?? 0, size: file.stat?.size ?? 0 };
        }
        // 配置目录 / 索引外文件：回退 adapter.stat
        try {
            const stat = await this.app.vault.adapter.stat(path);
            if (!stat) return null;
            return { mtime: stat.mtime ?? 0, size: stat.size ?? 0 };
        } catch {
            return null;
        }
    }

    /**
     * 按路径取 TFolder；不存在或不是目录时返回 null。
     *
     * @param path - 目录路径
     * @returns TFolder 或 null
     */
    async getFolder(path: string): Promise<TFolder | null> {
        const folder = this.app.vault.getAbstractFileByPath(path);
        return folder instanceof TFolder ? folder : null;
    }

    /**
     * 列出目录下的文件（递归，仅文件）。
     *
     * @param dirPath - 目录路径
     * @returns TFile 列表
     */
    async listFiles(dirPath: string): Promise<TFile[]> {
        const folder = await this.getFolder(dirPath);
        if (!folder) {
            // 配置目录不在索引里：用 adapter 递归列文件，构造只含调用方所需字段的 TFile 形状对象。
            const paths = await this.listAdapterFiles(dirPath);
            const files: TFile[] = [];
            for (const path of paths) files.push(await this.toVirtualFile(path));
            return files;
        }
        return this.app.vault.getFiles().filter(f => f.path.startsWith(dirPath + '/'));
    }

    /**
     * 列出目录下的文件夹（递归）。
     *
     * @param dirPath - 目录路径
     * @returns TFolder 列表
     */
    async listFolders(dirPath: string): Promise<TFolder[]> {
        const folder = await this.getFolder(dirPath);
        if (!folder) return this.listAdapterFolders(dirPath);
        // 不用 Vault.getAllFolders()：该 API 晚于 1.5 才加入，会让 minAppVersion=1.5.0 的声明失真。
        // 从当前目录沿 children 递归，语义等价且覆盖全部已索引子目录。
        const result: TFolder[] = [];
        const walk = (current: TFolder): void => {
            for (const child of current.children) {
                if (child instanceof TFolder) {
                    result.push(child);
                    walk(child);
                }
            }
        };
        walk(folder);
        return result;
    }

    private async listAdapterFiles(dirPath: string): Promise<string[]> {
        const entries = await this.app.vault.adapter.list(dirPath).catch(() => null);
        if (!entries) return [];
        const result = [...entries.files];
        for (const sub of entries.folders) {
            result.push(...(await this.listAdapterFiles(sub)));
        }
        return result;
    }

    private async listAdapterFolders(dirPath: string): Promise<TFolder[]> {
        const entries = await this.app.vault.adapter.list(dirPath).catch(() => null);
        if (!entries) return [];
        const result: TFolder[] = [];
        for (const sub of entries.folders) {
            result.push(this.toVirtualFolder(sub));
            result.push(...(await this.listAdapterFolders(sub)));
        }
        return result;
    }

    private async toVirtualFile(path: string): Promise<TFile> {
        const stat = await this.app.vault.adapter.stat(path).catch(() => null);
        const name = path.split('/').pop() ?? path;
        const dot = name.lastIndexOf('.');
        return {
            path,
            name,
            basename: dot > 0 ? name.slice(0, dot) : name,
            extension: dot > 0 ? name.slice(dot + 1) : '',
            stat: {
                ctime: stat?.ctime ?? 0,
                mtime: stat?.mtime ?? 0,
                size: stat?.size ?? 0,
            },
        } as unknown as TFile;
    }

    private toVirtualFolder(path: string): TFolder {
        return {
            path,
            name: path.split('/').pop() ?? path,
            children: [],
        } as unknown as TFolder;
    }

    /**
     * 递归创建目录。
     *
     * @param dirPath - 目录路径
     */
    async mkdir(dirPath: string): Promise<void> {
        const folders = dirPath.split('/').filter(Boolean);
        let currentPath = '';
        for (const folderName of folders) {
            currentPath = currentPath ? `${currentPath}/${folderName}` : folderName;
            if (this.isUnderConfigDir(currentPath)) {
                // 配置目录不在索引里，vault.createFolder 建不出来；adapter.mkdir 对已存在目录会抛错，忽略。
                if (!(await this.adapterExists(currentPath))) {
                    await this.app.vault.adapter.mkdir(currentPath).catch(() => undefined);
                }
                continue;
            }
            const existing = this.app.vault.getAbstractFileByPath(currentPath);
            if (!existing) {
                try {
                    await this.app.vault.createFolder(currentPath);
                } catch (e) {
                    if (e instanceof Error && (e.message.includes('Folder already exists') || e.message.includes('already exists'))) {
                        continue;
                    }
                    throw e;
                }
            }
        }
    }

    /**
     * 列出目录下的文件与文件夹（递归）。
     *
     * @param dirPath - 目录路径
     * @returns 文件/文件夹列表
     */
    async listAll(dirPath: string): Promise<Array<TFile | TFolder>> {
        const files = await this.listFiles(dirPath);
        const folders = await this.listFolders(dirPath);
        return [...files, ...folders];
    }

    /**
     * 删除文件或目录。
     *
     * @param path - 文件
     */
    async delete(path: string): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file) {
            if (file instanceof TFolder) {
                await trashVaultEntry(this.app, file);
            } else {
                await trashVaultEntry(this.app, file);
            }
            return;
        }
        // 索引外路径（插件数据目录）：adapter 直接删，不存在则静默返回。
        const stat = await this.app.vault.adapter.stat(path).catch(() => null);
        if (!stat) return;
        if (stat.type === 'folder') {
            await this.app.vault.adapter.rmdir(path, true);
        } else {
            await this.app.vault.adapter.remove(path);
        }
    }

    /**
     * 重命名/移动文件或目录。
     *
     * @param oldPath - 原路径
     * @param newPath - 新路径
     */
    async rename(oldPath: string, newPath: string): Promise<void> {
        await this.app.vault.adapter.rename(oldPath, newPath);
    }
}

/**
 * 写入 vault 内的文本文件（Markdown 等），保证 Obsidian 索引同步。
 *
 * 分流规则与 ObsidianFileSystem.write 一致：
 * - 索引内已有 TFile → `vault.modify`（触发 metadataCache 重解析）
 * - 配置目录 / 索引外已存在文件 → `adapter.write`（vault.create 建不出来）
 * - 其余 → 先补齐父目录，再 `vault.create`（新建文件立即进入索引）
 *
 * UI 层原本直接调用 `app.vault.adapter.write(项目内 .md)`：该写法不触发索引，
 * 移动端（无外部文件监听）与桌面端新建文件都可能长时间不出现在文件浏览器/双链中。
 * @param app - Obsidian 应用实例
 * @param path - 路径
 * @param content - 内容
 */
export async function writeVaultText(
    app: import('obsidian').App,
    path: string,
    content: string,
): Promise<void> {
    const vault = app?.vault as (import('obsidian').Vault & { getAbstractFileByPath?: unknown; create?: unknown }) | undefined;
    const adapter = vault?.adapter;
    if (!vault || !adapter) {
        throw new Error('writeVaultText 需要带 adapter 的 Obsidian App');
    }
    // 单测/兼容环境可能只提供最小 adapter 端口：没有索引能力时退回 adapter，
    // 生产 App 永远走下面的索引分支（vault.modify / vault.create）。
    if (typeof vault.getAbstractFileByPath !== 'function' || typeof vault.create !== 'function') {
        const fallbackDir = path.substring(0, path.lastIndexOf('/'));
        if (fallbackDir) {
            try { await adapter.mkdir(fallbackDir); } catch { /* 目录已存在 */ }
        }
        await adapter.write(path, content);
        return;
    }
    const fs = new ObsidianFileSystem(app);
    const dir = path.substring(0, path.lastIndexOf('/'));
    if (dir) await fs.mkdir(dir);
    await fs.write(path, content);
}

/**
 * Obsidian Frontmatter 适配器
 */
export class ObsidianFrontmatter implements FrontmatterPort {
    constructor(
        private app: import('obsidian').App,
    ) {}

    /**
     * 原子读写 frontmatter（由 Obsidian 保证一致性）。
     *
     * @param file - 目标文件
     * @param updater - 修改函数
     */
    async processFrontmatter(file: TFile, updater: (fm: Record<string, unknown>) => void): Promise<void> {
        try {
            await this.app.fileManager.processFrontMatter(file, updater);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // 历史数据可能带有重复顶层键（旧版字符串级更新器造成），
            // Obsidian 解析 YAML 时会抛 `Map keys must be unique` 导致结算等写操作整体失败。
            // 这里去重后重试一次：保留首次出现的键，丢弃后续重复。
            const isDuplicateKey = /keys? must be unique|duplicate/i.test(message);
            // AR77 缺陷 130：历史坏数据里出现过 `tags: [["人物", "\"nw/实体/人物\""]]`
            // 这种非法 flow sequence（Obsidian 报 `Flow sequence in block collection must
            // be sufficiently indented`）。只要这一行在，该文件的**任何** frontmatter
            // 写入都会失败——轻结算对它就是永久的 lightPartial，用户只看到「部分失败」。
            // 这类畸形只可能来自旧版写入器，内容语义等价于扁平标签数组，可以安全重建。
            const isBrokenFlowSequence = /flow sequence|must be sufficiently indented|end with a \]/i.test(message);
            if (!isDuplicateKey && !isBrokenFlowSequence) throw error;

            const content = await this.app.vault.read(file);
            const repaired = isBrokenFlowSequence
                ? repairBrokenFlowSequences(dedupeFrontmatterKeys(content))
                : dedupeFrontmatterKeys(content);
            if (repaired !== content) {
                await this.app.vault.modify(file, repaired);
            }
            await this.app.fileManager.processFrontMatter(file, updater);
        }
    }
}

/**
 * 修复 frontmatter 里非法的 flow sequence 行（AR77 缺陷 130）。
 *
 * 目标形态（真实坏数据）：
 * ```
 * tags: [["人物", "\"nw/实体/人物\""]]
 * ```
 * 内层数组 + 转义引号，YAML parser 直接报错。
 *
 * 修法：把该行整体替换成合法 YAML **块列表**，元素用前面已有的展平逻辑求值
 * （复用 `normalizeTagList`），保证语义不变、只修语法。
 *
 * 只处理「值以 `[` 开头、以 `]` 结尾、且解析后含嵌套结构」的行——
 * 正常写的 `tags: ["人物","nw/实体/人物"]` 是合法 YAML，不动它。
 *
 * @param content - 原文
 * @returns 修复后的文本（无需修复时原样返回）
 * @example
 * repairBrokenFlowSequences('tags: [["人物", "\\"nw/实体/人物\\""]]');
 * // 'tags:\n  - 人物\n  - nw/实体/人物'
 */
export function repairBrokenFlowSequences(content: string): string {
    const match = content.match(FM_BLOCK_FOR_REPAIR);
    if (!match) return content;
    const eol = content.includes('\r\n') ? '\r\n' : '\n';
    const lines = match[1].split(/\r?\n/);
    let changed = false;

    const out: string[] = [];
    for (const line of lines) {
        const kv = line.match(/^([^:\r\n]+):[ \t]*(.*)$/);
        if (!kv) {
            out.push(line);
            continue;
        }
        const key = kv[1].trim();
        const value = kv[2].trim();
        // 只处理「看起来是 flow sequence、但不是合法 YAML」的值：
        // 判定依据是「剥掉最外层 [] 后，内部还含 [ 或转义引号」。
        const looksFlow = value.startsWith('[') && value.endsWith(']');
        const inner = looksFlow ? value.slice(1, -1) : '';
        const isBroken = looksFlow && (/\[/.test(inner) || /\\"/.test(inner));
        if (!isBroken) {
            out.push(line);
            continue;
        }
        const tags = normalizeTagList(value);
        if (tags.length === 0) {
            out.push(`${key}: []`);
        } else {
            out.push(`${key}:`);
            for (const tag of tags) out.push(`  - ${tag}`);
        }
        changed = true;
    }

    if (!changed) return content;
    return content.replace(FM_BLOCK_FOR_REPAIR, () => `---${eol}${out.join(eol)}${eol}---${eol}`);
}

/** frontmatter 块（仅用于 repair；与 shared/frontmatter 的 FM_BLOCK 语义一致，此处避免循环依赖） */
const FM_BLOCK_FOR_REPAIR = /^---\r?\n([\s\S]*?)\r?\n---/;

/**
 * 把任意形态的标签值展平成字符串数组。
 *
 * @param value - 原始值（`[["a","b"]]` / `["a","b"]` / 逗号串）
 * @returns 扁平标签数组
 */
function normalizeTagList(value: string): string[] {
    const out: string[] = [];
    const walk = (input: unknown, depth = 0): void => {
        if (input === null || input === undefined || depth > 8) return;
        if (Array.isArray(input)) {
            for (const item of input) walk(item, depth + 1);
            return;
        }
        let text = String(input).trim();
        if (!text) return;

        // 先试严格 JSON（含被双重转义的引号）；`[["a","b"]]` 这类会得到嵌套数组
        if (/^\[[\s\S]*\]$/.test(text)) {
            for (const candidate of [text, text.replace(/\\"/g, '"')]) {
                try {
                    const parsed = JSON.parse(candidate);
                    if (Array.isArray(parsed)) { walk(parsed, depth + 1); return; }
                } catch { /* silent-ok: 非严格 JSON，继续下面的文本修法 */ }
            }
        }

        // JSON 走不通时（如 `[[\"人物\", \"\\\"nw/实体/人物\\\"\"]]`）：
        // 反复剥掉外层方括号与多余引号，直到不再变化。
        let prev = '';
        while (text !== prev) {
            prev = text;
            text = text
                .replace(/^\s*\[+/, '')
                .replace(/\]+\s*$/, '')
                .replace(/^["']+|["']+$/g, '')
                .replace(/\\+"/g, '')
                .trim();
        }
        if (!text) return;
        // 逗号切分后逐个清洗（此时不应再有方括号残留，保留一次兜底剥除）
        for (const part of text.split(',')) {
            let tag = part.trim();
            prev = '';
            while (tag !== prev) {
                prev = tag;
                tag = tag.replace(/^\s*\[+/, '').replace(/\]+\s*$/, '')
                    .replace(/^["']+|["']+$/g, '').replace(/\\+"/g, '').trim();
            }
            if (tag) out.push(tag);
        }
    };
    walk(value);
    return Array.from(new Set(out));
}

/**
 * Obsidian Vault 元数据适配器
 */
export class ObsidianVaultMeta implements VaultMetaPort {
    constructor(
        private app: import('obsidian').App,
    ) {}

    /**
     * 取全部已索引文件（仅测试替身/元数据端口使用）。
     * @returns TFile 列表
     */
    getFiles(): TFile[] {
        return this.app.vault.getFiles();
    }

    /**
     * 取全部已索引文件夹。
     * @returns TFolder 列表
     */
    getFolders(): TFolder[] {
        // 与 listFolders 同理：避免使用晚于 1.5 的 Vault.getAllFolders()。
        const result: TFolder[] = [];
        const walk = (current: TFolder): void => {
            for (const child of current.children) {
                if (child instanceof TFolder) {
                    result.push(child);
                    walk(child);
                }
            }
        };
        walk(this.app.vault.getRoot());
        return result;
    }

    /**
     * 按路径取文件或文件夹（未索引返回 null）。
     *
     * @param path - 路径
     * @returns 文件/文件夹或 null
     */
    getAbstractFileByPath(path: string): TFile | TFolder | null {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile || file instanceof TFolder) {
            return file;
        }
        return null;
    }
}

// 测试替身放在独立文件，避免被计入生产覆盖率；此处保留导出以兼容既有 import。
export { MockFileSystem } from './file-system-port.mock';
