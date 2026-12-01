/**
 * file-system-port.mock.ts — FileSystemPort 的内存测试替身
 *
 * 从 `file-system-port.ts` 拆出：MockFileSystem 是**测试专用**代码，留在
 * 生产模块里会被 v8 覆盖率当成「没被覆盖的生产代码」，既压低 shared/ 的真实
 * 数字，也让「覆盖率下降」无法区分「生产代码缺测试」还是「替身没被走到」。
 *
 * 兼容性：`shared/file-system-port.ts` 仍 re-export 本文件的 MockFileSystem，
 * 既有 `import { MockFileSystem } from '@/shared/file-system-port'` 无需改动。
 */
import { TFile, TFolder } from 'obsidian';
import type { FileSystemPort, VaultMetaPort } from './file-system-port';

/**
 * Mock 文件系统（用于测试）
 * 同时实现 FileSystemPort 和 VaultMetaPort 接口
 */
export class MockFileSystem implements FileSystemPort, VaultMetaPort {
    private files: Map<string, string> = new Map();
    private folders: Set<string> = new Set();

    private toTFile(path: string): TFile {
        return { path, name: path.split('/').pop() || '' } as unknown as TFile;
    }

    private toTFolder(path: string): TFolder {
        return { path, name: path.split('/').pop() || '' } as unknown as TFolder;
    }

    /**
     * 读取文件内容。（内存实现，供单测使用）
     *
     * @param path - 文件路径
     * @returns 文件内容
     */
    async read(path: string): Promise<string> {
        const content = this.files.get(path);
        if (content === undefined) {
            throw new Error(`File not found: ${path}`);
        }
        return content;
    }

    /**
     * 写入文件；已存在则覆盖（索引内走 vault.modify）。（内存实现，供单测使用）
     *
     * @param path - 文件路径
     * @param content - 新内容
     */
    async write(path: string, content: string): Promise<void> {
        this.files.set(path, content);
    }

    /**
     * 判断文件或目录是否存在。（内存实现，供单测使用）
     *
     * @param path - 文件
     * @returns 是否存在
     */
    async exists(path: string): Promise<boolean> {
        return this.files.has(path) || this.folders.has(path);
    }

    /**
     * 按路径取 TFile；不存在或不是文件时返回 null。（内存实现，供单测使用）
     *
     * @param path - 文件路径
     * @returns TFile 或 null
     */
    async getFile(path: string): Promise<TFile | null> {
        if (this.files.has(path)) {
            return this.toTFile(path);
        }
        return null;
    }

    /**
     * 按路径取 TFolder；不存在或不是目录时返回 null。（内存实现，供单测使用）
     *
     * @param path - 目录路径
     * @returns TFolder 或 null
     */
    async getFolder(path: string): Promise<TFolder | null> {
        if (this.folders.has(path)) {
            return this.toTFolder(path);
        }
        return null;
    }

    /**
     * 列出目录下的文件（递归，仅文件）。（内存实现，供单测使用）
     *
     * @param dirPath - 目录路径
     * @returns TFile 列表
     */
    async listFiles(dirPath: string): Promise<TFile[]> {
        return Array.from(this.files.keys())
            .filter(p => dirPath === '' ? true : p.startsWith(dirPath + '/'))
            .map(p => this.toTFile(p));
    }

    /**
     * 列出目录下的文件夹（递归）。（内存实现，供单测使用）
     *
     * @param dirPath - 目录路径
     * @returns TFolder 列表
     */
    async listFolders(dirPath: string): Promise<TFolder[]> {
        const subFolders = new Set<string>();
        for (const path of this.folders) {
            if (dirPath === '' ? true : (path.startsWith(dirPath + '/') && path !== dirPath)) {
                subFolders.add(path);
            }
        }
        return Array.from(subFolders).map(p => this.toTFolder(p));
    }

    /**
     * 递归创建目录。（内存实现，供单测使用）
     *
     * @param dirPath - 目录路径
     */
    async mkdir(dirPath: string): Promise<void> {
        this.folders.add(dirPath);
    }

    /**
     * 列出目录下的文件与文件夹（递归）。（内存实现，供单测使用）
     *
     * @param dirPath - 目录路径
     * @returns 文件/文件夹列表
     */
    async listAll(dirPath: string): Promise<Array<TFile | TFolder>> {
        return [...(await this.listFiles(dirPath)), ...(await this.listFolders(dirPath))];
    }

    /**
     * 删除文件或目录。（内存实现，供单测使用）
     *
     * @param path - 文件
     */
    async delete(path: string): Promise<void> {
        this.files.delete(path);
        this.folders.delete(path);
        const prefix = path + '/';
        for (const filePath of Array.from(this.files.keys())) {
            if (filePath.startsWith(prefix)) {
                this.files.delete(filePath);
            }
        }
        for (const folderPath of Array.from(this.folders)) {
            if (folderPath.startsWith(prefix)) {
                this.folders.delete(folderPath);
            }
        }
    }

    /**
     * 重命名/移动文件或目录。（内存实现，供单测使用）
     *
     * @param oldPath - 原路径
     * @param newPath - 新路径
     */
    async rename(oldPath: string, newPath: string): Promise<void> {
        // 忠实化 Obsidian 语义：adapter.rename 在**目标已存在**时抛
        // `Destination file already exists!`（实测：一致性审核第二次运行就崩在这）。
        // 旧替身允许静默覆盖，导致「先 tmp 再 rename」的写法在测试里永远绿、
        // 上线必炸——这正是测试标准 1「替身必须忠实」要防的。
        if (this.files.has(newPath) || this.folders.has(newPath)) {
            throw new Error('Destination file already exists!');
        }
        if (this.files.has(oldPath)) {
            const content = this.files.get(oldPath)!;
            this.files.delete(oldPath);
            this.files.set(newPath, content);
        }
        if (this.folders.has(oldPath)) {
            this.folders.delete(oldPath);
            this.folders.add(newPath);
        }
    }

    /**
     * 取全部已索引文件（仅测试替身/元数据端口使用）。（内存实现，供单测使用）
     * @returns TFile 列表
     */
    getFiles(): TFile[] {
        return Array.from(this.files.keys()).map(p => this.toTFile(p));
    }

    /**
     * 取全部已索引文件夹。（内存实现，供单测使用）
     * @returns TFolder 列表
     */
    getFolders(): TFolder[] {
        return Array.from(this.folders).map(p => this.toTFolder(p));
    }

    /**
     * 按路径取文件或文件夹（未索引返回 null）。（内存实现，供单测使用）
     *
     * @param path - 路径
     * @returns 文件/文件夹或 null
     */
    getAbstractFileByPath(path: string): TFile | TFolder | null {
        if (this.files.has(path)) {
            return this.toTFile(path);
        }
        if (this.folders.has(path)) {
            return this.toTFolder(path);
        }
        return null;
    }

    /**
     * 辅助方法：预设文件内容
     *
     * @param path - 路径
     * @param content - 内容
     */
    setFile(path: string, content: string): void {
        this.files.set(path, content);
    }

    /**
     * 辅助方法：预设文件夹
     *
     * @param path - 路径
     */
    setFolder(path: string): void {
        this.folders.add(path);
    }

    /** 辅助方法：清空所有数据 */
    clear(): void {
        this.files.clear();
        this.folders.clear();
    }
}
