/**
 * location-image-service.ts — 地点卡地图图片写入
 *
 * 地图图片是地点卡的展示资产：文件放 `01-世界架构/地点/附件/`，
 * 路径写回 frontmatter `地图图片`。UI 只负责选文件，落盘与字段更新在这里，
 * 避免在弹窗里手拼 vault 写入。
 */
import { App, TFile } from 'obsidian';
import { entityDir } from '@/shared/entity-reader';
import { LOCATION_FIELD_KEYS } from '@/shared/frontmatter-schema';
import { withWriteLock } from '@/shared/write-lock';

/** 图片字段名（地点卡 frontmatter） */
export const LOCATION_IMAGE_FIELD = LOCATION_FIELD_KEYS.地图图片;

/**
 * 保存地图图片并写回地点卡字段。
 *
 * @param app - Obsidian 应用
 * @param project - 项目路径
 * @param cardPath - 地点卡路径
 * @param data - 图片二进制
 * @param ext - 扩展名（png/jpg/webp）
 * @returns 写入的图片 vault 路径
 * @example
 * const path = await saveLocationImage(app, project, card.path, buffer, 'png');
 */
export async function saveLocationImage(
    app: App,
    project: string,
    cardPath: string,
    data: ArrayBuffer,
    ext: string,
): Promise<string> {
    const dir = `${entityDir(project, 'locations')}/附件`;
    if (!(await app.vault.adapter.exists(dir))) {
        try {
            await app.vault.createFolder(dir);
        } catch { // silent-ok: 并发创建/已存在
        }
    }
    const base = (cardPath.split('/').pop() || 'location').replace(/\.md$/i, '');
    const safe = base.replace(/[\\/:*?"<>|#^[\]]/g, '_');
    const path = `${dir}/${safe}_地图.${normalizeExt(ext)}`;
    await withWriteLock(path, async () => {
        await app.vault.adapter.writeBinary(path, data);
    });
    const card = app.vault.getAbstractFileByPath(cardPath);
    if (card instanceof TFile) {
        await app.fileManager.processFrontMatter(card, (fm: Record<string, unknown>) => {
            fm[LOCATION_IMAGE_FIELD] = path;
        });
    }
    return path;
}

/**
 * 移除地点卡的地图图片字段（不删除图片文件，避免误删用户资产）。
 *
 * @param app - Obsidian 应用
 * @param cardPath - 地点卡路径
 * @returns 是否更新了字段
 * @example
 * await clearLocationImage(app, card.path);
 */
export async function clearLocationImage(app: App, cardPath: string): Promise<boolean> {
    const card = app.vault.getAbstractFileByPath(cardPath);
    if (!(card instanceof TFile)) return false;
    await app.fileManager.processFrontMatter(card, (fm: Record<string, unknown>) => {
        delete fm[LOCATION_IMAGE_FIELD];
    });
    return true;
}

/** 允许的图片扩展名 */
function normalizeExt(ext: string): string {
    const value = ext.toLowerCase();
    if (value === 'jpg' || value === 'jpeg') return 'jpg';
    if (value === 'webp') return 'webp';
    return 'png';
}
