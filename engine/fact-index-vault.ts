/**
 * fact-index-vault.ts — FactIndexManager 的 Obsidian vault 接线
 * 对应 spec: story-quality-closed-loop-optimization Task 11 数据层接线。
 *
 * 提供 FactStoragePort（JSON 落盘）与 FactWriter（写正式库）的 vault 实现，
 * 通过注入 FileSystemPort 保持平台无关可测。
 */

import type { FileSystemPort } from '@/shared/file-system-port';
import { createLogger } from '@/shared/logger';
import {
    pjFactIndexFile,
    pjCharFile,
    pjWorldview,
    pjNarrativeOverview,
} from '@/shared/paths';
import type {
    PersistedFactIndex,
    FactStoragePort,
    FactWriter,
    PendingFact,
    FactCategory,
} from './fact-index-manager';

const log = createLogger('VaultFactStorage');

const CATEGORY_LABELS: Record<FactCategory, string> = {
    character: '人物',
    world: '世界观',
    plot: '剧情',
};

/** FactStoragePort 的 vault 实现：事实索引 JSON 落盘（vault 无关，可注入 MockFileSystem 测试） */
export class VaultFactStorage implements FactStoragePort {
    constructor(
        private readonly fs: FileSystemPort,
        private readonly indexPath: string,
    ) {}

    /**
     * 加载。
      * @returns PersistedFactIndex 或 null
     */
    async load(): Promise<PersistedFactIndex | null> {
        if (!(await this.fs.exists(this.indexPath))) return null;
        // 读取失败不能当「空队列」：上层据此覆盖写会把 confirmed 事实整表丢掉。
        // 只有解析失败（明确损坏）才归档后按空队列重建；IO 失败必须抛给调用方。
        const content = await this.fs.read(this.indexPath);
        try {
            return JSON.parse(content) as PersistedFactIndex;
        } catch (error) { // silent-ok: JSON 解析失败已尝试归档，按空索引重建；IO 读失败在 try 外抛出
            const backup = `${this.indexPath}.corrupt-${Date.now()}`;
            try {
                await this.fs.rename(this.indexPath, backup);
            } catch (renameError) { // silent-ok: 归档失败不改写也不删除原文件，保留现场
                log.warn('[VaultFactStorage] 损坏的事实索引归档失败:', backup, renameError);
            }
            log.warn('[VaultFactStorage] 事实索引损坏，已归档并重建:', backup, error);
            return null;
        }
    }

    /**
     * 保存。
     * @param data - 数据
     */
    async save(data: PersistedFactIndex): Promise<void> {
        await this.fs.write(this.indexPath, JSON.stringify(data, null, 2));
    }
}

/**
 * FactWriter 的 vault 实现：确认事实按类别追加写入对应正式库文件。
 * - character → 人物 .md（不存在则新建，含已确认事实小节）
 * - world → 世界观总览.md
 * - plot → 叙事总览.md
 */
export class VaultFactWriter implements FactWriter {
    constructor(
        private readonly fs: FileSystemPort,
        private readonly project: string,
    ) {}

    /**
     * 写入事实。
     * @param fact - 事实
     */
    async writeFact(fact: PendingFact): Promise<void> {
        const path = this.targetPath(fact);
        // 不存在才允许从空串起步；读取失败必须抛错，不能把人物卡/世界观覆盖成只剩一条事实。
        const existing = (await this.fs.exists(path)) ? await this.fs.read(path) : '';
        const section = [
            '',
            `## 已确认事实：${fact.name}`,
            `- 类别：${CATEGORY_LABELS[fact.category]}`,
            `- 内容：${fact.content}`,
            `- 来源：${fact.source}`,
            '',
        ].join('\n');
        await this.fs.write(path, (existing ?? '') + section);
    }

    private targetPath(fact: PendingFact): string {
        switch (fact.category) {
            case 'character':
                return pjCharFile(this.project, fact.name);
            case 'world':
                return pjWorldview(this.project);
            case 'plot':
                return pjNarrativeOverview(this.project);
        }
    }

}

/**
 * 项目事实索引落盘路径
 *
 * @param project - 项目（路径或对象）
 * @returns 文本结果
 */
export function projectFactIndexPath(project: string): string {
    return pjFactIndexFile(project);
}
