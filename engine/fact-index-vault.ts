/**
 * fact-index-vault.ts — FactIndexManager 的 Obsidian vault 接线
 * 对应 spec: story-quality-closed-loop-optimization Task 11 数据层接线。
 *
 * 提供 FactStoragePort（JSON 落盘）与 FactWriter（写正式库）的 vault 实现，
 * 通过注入 FileSystemPort 保持平台无关可测。
 */

import type { FileSystemPort } from '@/shared/file-system-port';
import { createLogger } from '@/shared/logger';
import { withWriteLock } from '@/shared/write-lock';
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
        // 同一人物的两条待确认事实可能被连续点击确认：exists → read → write 若不加锁，
        // 后写会用旧内容覆盖前写（丢一条）；重复确认同一 id 也会追加两遍。
        // 锁粒度取目标文件（人物卡/世界观/叙事总览），锁内重新读取并去重。
        await withWriteLock(path, async () => {
            // 不存在才允许从空串起步；读取失败必须抛错，不能把人物卡/世界观覆盖成只剩一条事实。
            const existing = (await this.fs.exists(path)) ? await this.fs.read(path) : '';
            if (this.alreadyWritten(existing ?? '', fact)) return;
            const section = [
                '',
                `## 已确认事实：${fact.name}`,
                `- 类别：${CATEGORY_LABELS[fact.category]}`,
                `- 内容：${fact.content}`,
                `- 来源：${fact.source}`,
                '',
            ].join('\n');
            await this.fs.write(path, (existing ?? '') + section);
        });
    }

    /**
     * 撤销一次已写入的事实（confirm 落盘失败时补偿）。
     *
     * confirm 的顺序是「先写正式库、再落索引」：索引写入失败时若不撤销，
     * 用户重试会把同一小节再追加一遍，库里出现重复的「已确认事实」。
     *
     * @param fact - 要撤销的事实
     * @returns 是否真的移除了内容（未找到视为已撤销）
     */
    async removeFact(fact: PendingFact): Promise<boolean> {
        const path = this.targetPath(fact);
        return withWriteLock(path, async (): Promise<boolean> => {
            if (!(await this.fs.exists(path))) return false;
            const existing = await this.fs.read(path);
            const next = this.stripSection(existing ?? '', fact);
            if (next === existing) return false;
            await this.fs.write(path, next);
            return true;
        });
    }

    /**
     * 移除某条事实对应的「已确认事实」小节。
     *
     * @param content - 文件现有内容
     * @param fact - 事实
     * @returns 移除后的内容（未命中返回原文）
     */
    private stripSection(content: string, fact: PendingFact): string {
        const heading = `## 已确认事实：${fact.name}`;
        const valueLine = `- 内容：${fact.content}`;
        let from = content.indexOf(heading);
        while (from >= 0) {
            const next = content.indexOf('## 已确认事实：', from + heading.length);
            const end = next < 0 ? content.length : next;
            const block = content.slice(from, end);
            if (block.includes(valueLine)) {
                // 连同上方的空行一起删掉，避免文件尾部累积空行
                const before = content.slice(0, from).replace(/\n+$/, '\n');
                return `${before}${content.slice(end)}`;
            }
            from = next;
        }
        return content;
    }

    /**
     * 正式库里是否已存在同一条事实（幂等重试用）。
     *
     * @param content - 目标文件现有内容
     * @param fact - 事实
     * @returns 是否已写入
     */
    private alreadyWritten(content: string, fact: PendingFact): boolean {
        const heading = `## 已确认事实：${fact.name}`;
        const valueLine = `- 内容：${fact.content}`;
        let from = content.indexOf(heading);
        while (from >= 0) {
            const next = content.indexOf('## 已确认事实：', from + heading.length);
            const block = content.slice(from, next < 0 ? undefined : next);
            if (block.includes(valueLine)) return true;
            from = next;
        }
        return false;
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
