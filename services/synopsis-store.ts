/**
 * synopsis-store.ts — 全书简介多版本存储
 *
 * 目录：04-项目总控/全书简介/{index.json, v001_悬念型.md, 草稿.md}
 * 兼容：04-项目总控/全书简介.md 始终保存“当前采用版本”，旧项目首次打开会自动导入。
 */
import { App } from 'obsidian';
import {
    pjControlDir,
    pjSynopsisAdoptedFile,
    pjSynopsisDir,
    pjSynopsisDraftFile,
    pjSynopsisIndexFile,
    pjSynopsisVersionFile,
} from '@/shared/paths';
import { countChars, SynopsisStyle, SynopsisVariant, styleLabel } from '@/shared/synopsis-spec';
import { createLogger } from '@/shared/logger';

const log = createLogger('SynopsisStore');
const MAX_VERSIONS = 20;

/**
 * 简介版本元数据。
 */
export interface SynopsisVersionMeta {
    id: string;
    style: SynopsisStyle;
    title: string;
    fileName: string;
    createdAt: number;
    charCount: number;
    model?: string;
}

/**
 * 简介版本索引。
 */
export interface SynopsisIndex {
    version: 1;
    activeId: string;
    items: SynopsisVersionMeta[];
}

/**
 * 简介版本内容。
 */
export interface SynopsisVersion extends SynopsisVersionMeta {
    text: string;
}

/**
 * 简介快照。
 */
export interface SynopsisSnapshot {
    index: SynopsisIndex;
    versions: SynopsisVersion[];
    draft: string;
}

/**
 * 简介多版本存储。
 */
export class SynopsisStore {
    constructor(private readonly app: App) {}

    /**
     * 加载。
     * @param project - 项目（路径或对象）
      * @returns SynopsisSnapshot 实例
     */
    async load(project: string): Promise<SynopsisSnapshot> {
        await this.importLegacy(project);
        const index = await this.readIndex(project);
        const versions: SynopsisVersion[] = [];
        for (const item of index.items) {
            const text = await this.readVersionText(project, item);
            if (text !== null) versions.push({ ...item, text });
        }
        return {
            index,
            versions,
            draft: await this.readDraft(project),
        };
    }

    /**
     * saveVariant 方法。
     * @param project - 项目（路径或对象）
     * @param variant - 参数值
     * @param options - 配置项
      * @returns SynopsisVersionMeta 实例
     */
    async saveVariant(
        project: string,
        variant: SynopsisVariant,
        options: { model?: string; activate?: boolean } = {},
    ): Promise<SynopsisVersionMeta> {
        const index = await this.readIndex(project);
        if (index.items.length >= MAX_VERSIONS) {
            throw new Error(`全书简介最多保留 ${MAX_VERSIONS} 个版本，请先删除旧版本`);
        }
        const id = this.nextId(index);
        const fileName = `${id}_${styleLabel(variant.style)}.md`;
        const createdAt = Date.now();
        const meta: SynopsisVersionMeta = {
            id,
            style: variant.style,
            title: variant.title || `${styleLabel(variant.style)}版`,
            fileName,
            createdAt,
            charCount: variant.wordCount || countChars(variant.text),
            model: options.model,
        };
        await this.writeVersion(project, meta, variant.text);
        index.items.unshift(meta);
        if (options.activate) index.activeId = id;
        await this.writeIndex(project, index);
        if (options.activate) await this.adopt(project, id);
        return meta;
    }

    /**
     * updateVariantText 方法。
     * @param project - 项目（路径或对象）
     * @param id - 标识
     * @param text - 文本内容
     * @param title - 标题
     */
    async updateVariantText(project: string, id: string, text: string, title?: string): Promise<void> {
        const index = await this.readIndex(project);
        const item = index.items.find(entry => entry.id === id);
        if (!item) throw new Error('简介版本不存在');
        item.charCount = countChars(text);
        if (title !== undefined) item.title = title;
        await this.writeVersion(project, item, text);
        await this.writeIndex(project, index);
        if (index.activeId === id) await this.writeAdopted(project, item, text);
    }

    /**
     * saveDraft 方法。
     * @param project - 项目（路径或对象）
     * @param text - 文本内容
     */
    async saveDraft(project: string, text: string): Promise<void> {
        await this.ensureDir(project);
        const content = `---
tags: [简介, 草稿]
更新时间: ${new Date().toISOString()}
字数: ${countChars(text)}
---

${text.trim()}
`;
        await this.adapter().write(pjSynopsisDraftFile(project), content);
    }

    /**
     * readDraft 方法。
     * @param project - 项目（路径或对象）
     * @returns 文本结果
     */
    async readDraft(project: string): Promise<string> {
        try {
            const adapter = this.adapter();
            const path = pjSynopsisDraftFile(project);
            if (!(await adapter.exists(path))) return '';
            return stripFrontmatter(await adapter.read(path));
        } catch {
            return '';
        }
    }

    /**
     * 设置活动。
     * @param project - 项目（路径或对象）
     * @param id - 标识
     */
    async setActive(project: string, id: string): Promise<void> {
        const index = await this.readIndex(project);
        const item = index.items.find(entry => entry.id === id);
        if (!item) throw new Error('简介版本不存在');
        index.activeId = id;
        await this.writeIndex(project, index);
        await this.adopt(project, id);
    }

    /**
     * 删除版本。
     * @param project - 项目（路径或对象）
     * @param id - 标识
     */
    async deleteVersion(project: string, id: string): Promise<void> {
        const index = await this.readIndex(project);
        const item = index.items.find(entry => entry.id === id);
        if (!item) return;
        const adapter = this.adapter();
        const path = pjSynopsisVersionFile(project, item.id);
        if (await adapter.exists(path)) await adapter.remove(path);
        index.items = index.items.filter(entry => entry.id !== id);
        if (index.activeId === id) {
            index.activeId = index.items[0]?.id || '';
            if (index.activeId) await this.adopt(project, index.activeId);
        }
        await this.writeIndex(project, index);
    }

    /**
     * adopt 方法。
     * @param project - 项目（路径或对象）
     * @param id - 标识
     */
    async adopt(project: string, id: string): Promise<void> {
        const index = await this.readIndex(project);
        const item = index.items.find(entry => entry.id === id);
        if (!item) throw new Error('简介版本不存在');
        const text = await this.readVersionText(project, item);
        if (text === null) throw new Error('简介版本文件不存在');
        await this.writeAdopted(project, item, text);
    }

    private async importLegacy(project: string): Promise<void> {
        const adapter = this.adapter();
        const index = await this.readIndex(project);
        if (index.items.length > 0) return;
        const legacyPath = pjSynopsisAdoptedFile(project);
        if (!(await adapter.exists(legacyPath))) return;
        const text = stripFrontmatter(await adapter.read(legacyPath)).trim();
        if (!text) return;
        const id = 'v001';
        const meta: SynopsisVersionMeta = {
            id,
            style: 'hook',
            title: '旧版全书简介',
            fileName: `${id}_悬念型.md`,
            createdAt: Date.now(),
            charCount: countChars(text),
        };
        await this.writeVersion(project, meta, text);
        index.items = [meta];
        index.activeId = id;
        await this.writeIndex(project, index);
        log.info('[SynopsisStore] 已把旧版全书简介导入多版本目录');
    }

    private async readIndex(project: string): Promise<SynopsisIndex> {
        const adapter = this.adapter();
        const path = pjSynopsisIndexFile(project);
        try {
            if (!(await adapter.exists(path))) return { version: 1, activeId: '', items: [] };
            const raw = await adapter.read(path);
            const parsed = JSON.parse(raw) as SynopsisIndex;
            if (!Array.isArray(parsed.items)) {
                // 结构损坏：先留档再重建，否则后续 writeIndex 会把原文件永久覆盖
                if (!(await this.archiveCorruptIndex(project, path, raw))) {
                    throw new Error('[SynopsisStore] 简介索引结构损坏且留档失败，已中止覆盖写');
                }
                return { version: 1, activeId: '', items: [] };
            }
            return { version: 1, activeId: parsed.activeId || '', items: parsed.items };
        } catch (error) {
            log.warn('[SynopsisStore] 读取索引失败，按空索引处理:', error);
            // 解析失败时留档：所有写入口都是「readIndex → 改 → writeIndex 覆盖」，
            // 不留档就等于把用户的版本元数据（id/风格/字数/采用版本）永久抹掉。
            if (!(await this.archiveCorruptIndex(project, path))) {
                throw new Error('[SynopsisStore] 简介索引损坏且留档失败，已中止覆盖写');
            }
            return { version: 1, activeId: '', items: [] };
        }
    }

    /**
     * 把损坏的简介索引改名留档（`index.corrupt-<ts>.json`）。
     *
     * 与 chapter-version-service / writing-stats-service 的口径一致：
     * 坏数据先留档再重建，用户仍可从留档里人工抢救。
     *
     * @param project - 项目
     * @param path - 索引路径
     * @param raw - 已读到的原文（读失败时省略，此时再尝试读一次）
     * @returns 是否成功留档；返回 false 时调用方**不得**覆盖原索引
     */
    private async archiveCorruptIndex(project: string, path: string, raw?: string): Promise<boolean> {
        try {
            const adapter = this.adapter();
            const content = raw ?? ((await adapter.exists(path)) ? await adapter.read(path) : null);
            if (content === null) return true;
            const backup = path.replace(/index\.json$/i, `index.corrupt-${Date.now()}.json`);
            // write-entry-allow: 备份是 index.corrupt-<ts>.json 索引外文件，只能走 adapter
            await adapter.write(backup, content);
            log.warn('[SynopsisStore] 简介索引损坏，已留档:', backup);
            return true;
        } catch (e) {
            log.error('[SynopsisStore] 简介索引留档失败，已中止重建以免覆盖原文件:', e);
            return false;
        }
    }

    private async writeIndex(project: string, index: SynopsisIndex): Promise<void> {
        await this.ensureDir(project);
        await this.adapter().write(pjSynopsisIndexFile(project), JSON.stringify(index, null, 2));
    }

    private async writeVersion(project: string, meta: SynopsisVersionMeta, text: string): Promise<void> {
        await this.ensureDir(project);
        const content = `---
tags: [简介, 全书]
版本: ${meta.id}
风格: ${styleLabel(meta.style)}
生成时间: ${new Date(meta.createdAt).toISOString()}
字数: ${meta.charCount}
${meta.model ? `模型: ${meta.model}\n` : ''}---

# 全书简介 · ${styleLabel(meta.style)}

${text.trim()}
`;
        await this.adapter().write(pjSynopsisVersionFile(project, meta.id), content);
    }

    private async readVersionText(project: string, meta: SynopsisVersionMeta): Promise<string | null> {
        try {
            const path = pjSynopsisVersionFile(project, meta.id);
            const adapter = this.adapter();
            if (!(await adapter.exists(path))) return null;
            return stripFrontmatter(await adapter.read(path));
        } catch {
            return null;
        }
    }

    private async writeAdopted(project: string, meta: SynopsisVersionMeta, text: string): Promise<void> {
        const content = `---
tags: [简介, 全书]
采用版本: ${meta.id}
风格: ${styleLabel(meta.style)}
更新时间: ${new Date().toISOString()}
字数: ${meta.charCount}
---

# 全书简介

${text.trim()}
`;
        await this.adapter().write(pjSynopsisAdoptedFile(project), content);
    }

    private nextId(index: SynopsisIndex): string {
        const max = index.items.reduce((value, item) => {
            const num = parseInt(item.id.replace(/^v/i, ''), 10);
            return Number.isFinite(num) ? Math.max(value, num) : value;
        }, 0);
        return `v${String(max + 1).padStart(3, '0')}`;
    }

    private async ensureDir(project: string): Promise<void> {
        const adapter = this.adapter();
        const control = pjControlDir(project);
        if (!(await adapter.exists(control))) await adapter.mkdir(control);
        const dir = pjSynopsisDir(project);
        if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
    }

    private adapter() {
        return this.app.vault.adapter;
    }
}

function stripFrontmatter(content: string): string {
    return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}