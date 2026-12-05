import { App, Modal, Notice, TFile } from 'obsidian';
import NovelWriterPlugin from '@/main';
import { getInvolvedEntities } from '@/engine/chapter-context-builder';
import { pjForeshadowDB, projectIdFromPath } from '@/shared/paths';
import { parseForeshadowRows } from '@/shared/foreshadow-table';
import { parseFrontmatter } from '@/shared/frontmatter';
import { entityDir } from '@/shared/entity-reader';
import { upsertAutoContext } from '@/shared/auto-context-block';
import { createLogger } from '@/shared/logger';


import { writeVaultText } from '@/shared/file-system-port';
import { withWriteLock } from '@/shared/write-lock';
const log = createLogger('ContextInjectorModal');
/**
 * 上下文注入器弹窗。
 */
export class ContextInjectorModal extends Modal {
    private plugin: NovelWriterPlugin;

    constructor(app: App, plugin: NovelWriterPlugin) {
        super(app);
        this.plugin = plugin;
    }

    /**
     * onOpen 方法。
     */
    onOpen(): void {
    this.modalEl.addClass('nw-scope');
        const { contentEl } = this;
        // ═══ v3.4.8: 两层CSS规则 — 见 docs/CSS变量注入与两层规则_全插件避坑指南.md ═══
        const wrapper = contentEl.parentElement as HTMLElement;
        if (wrapper) {
            wrapper.addClass('nw-modal');
        }
        contentEl.empty();
        contentEl.createEl('h2', { text: '🔗 上下文注入' });

        // 工作台/项目页没有 activeFile：优先用界面当前章节
        const target = this.plugin.getActiveChapterTarget();
        if (!target) {
            contentEl.createEl('p', { text: '❌ 请先在工作台选择章节，或打开章节正文文件' });
            return;
        }

        const injectButton = contentEl.createEl('button', { text: '注入上下文', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
        injectButton.onclick = async () => {
            await this.injectContext(target.bodyPath);
        };
    }

    private async injectContext(filePath: string): Promise<void> {
        const adapter = this.app.vault.adapter;

        // 工作台可能选中一个尚未生成正文的章节：先区分空态，不把「文件不存在」报成读取失败
        const bodyFile = this.app.vault.getAbstractFileByPath(filePath);
        if (!(bodyFile instanceof TFile)) {
            new Notice('⚠️ 当前章节正文尚未创建，请先生成正文后再注入上下文', 5000);
            return;
        }

        const pathParts = filePath.split('/');
        // 项目可能位于模式库下（长篇小说/书名、短篇创作/书名…）：只取首段会把实体目录和
        // 伏笔库都解析到模式库根，检索全部落空。项目身份统一走共享真源。
        const projectRoot = projectIdFromPath(filePath) || pathParts[0];
        const charDir = entityDir(projectRoot, 'characters');
        const locDir = entityDir(projectRoot, 'locations');
        const factionDir = entityDir(projectRoot, 'factions');
        const itemDir = entityDir(projectRoot, 'items');

        new Notice(`🔍 在 ${projectRoot} 下检索关联...`);

        const { chars: charLinks, locs: locLinks, factions: factionLinks, items: itemLinks } =
            getInvolvedEntities(this.app, bodyFile);

        if (charLinks.length === 0 && locLinks.length === 0 && factionLinks.length === 0 && itemLinks.length === 0) {
            new Notice('⚠️ frontmatter 中未声明涉及人物、地点、势力或物品功法');
            return;
        }

        const findFile = async (dir: string, name: string): Promise<string | null> => {
            try {
                const list = await adapter.list(dir);
                return list.files.find(f => {
                    const normalized = f.replace(/\\/g, '/');
                    return normalized.endsWith(`/${name}.md`);
                }) || null;
            } catch {
                return null;
            };
        };

        // 实体卡 frontmatter 统一走共享解析（容忍 BOM/CRLF），字段按名称精确取值；
        // 旧实现用 LF-only 正则，外部编辑器保存的人物卡整行被跳过。
        const readEntityFrontmatter = async (targetPath: string): Promise<Record<string, string> | null> => {
            try {
                const fm = parseFrontmatter(await adapter.read(targetPath));
                return Object.keys(fm).length > 0 ? fm : null;
            } catch { return null; }
        };

        const fieldValue = (fm: Record<string, string>, field: string): string => {
            const value = fm[field];
            const text = value === undefined ? '' : String(value).trim();
            return text || '-';
        };

        let body = '';

        if (charLinks.length > 0) {
            body += '### 关联人物\n\n| 姓名 | 当前状态 | 核心动机 | 金手指 |\n|------|---------|---------|-------|\n';
            for (const name of charLinks) {
                const targetPath = await findFile(charDir, name);
                if (!targetPath) continue;
                const fm = await readEntityFrontmatter(targetPath);
                if (fm) {
                    body += `| [[${name}]] | ${fieldValue(fm, '当前状态')} | ${fieldValue(fm, '核心动机')} | ${fieldValue(fm, '金手指/特殊能力')} |\n`;
                }
            }
        }

        if (locLinks.length > 0) {
            body += '\n### 关联地点\n\n';
            for (const name of locLinks) {
                const targetPath = await findFile(locDir, name);
                if (!targetPath) continue;
                const fc = await adapter.read(targetPath).catch(() => null);
                if (fc) {
                    const desc = fc.split('\n').find(l => l.includes('：') || l.includes(':'));
                    body += `- **[[${name}]]**：${desc || '-'}\n`;
                }
            }
        }

        if (factionLinks.length > 0) {
            body += '\n### 关联势力\n\n';
            for (const name of factionLinks) {
                const targetPath = await findFile(factionDir, name);
                if (!targetPath) continue;
                const fc = await adapter.read(targetPath).catch(() => null);
                if (fc) {
                    const desc = fc.split('\n').find(l => l.includes('：') || l.includes(':'));
                    body += `- **[[${name}]]**：${desc || '-'}\n`;
                }
            }
        }

        if (itemLinks.length > 0) {
            body += '\n### 关联物品功法\n\n';
            for (const name of itemLinks) {
                const targetPath = await findFile(itemDir, name);
                if (!targetPath) continue;
                const fc = await adapter.read(targetPath).catch(() => null);
                if (fc) {
                    const desc = fc.split('\n').find(l => l.includes('：') || l.includes(':'));
                    body += `- **[[${name}]]**：${desc || '-'}\n`;
                }
            }
        }

        // 当前模板的伏笔数据是单文件「伏笔库.md」的 Markdown 表格（不再一伏笔一个文件），
        // 旧实现按文件 frontmatter 解析并跳过该文件，导致「待揭示伏笔」恒为空。
        const unrevealed: string[] = [];
        try {
            const fbContent = await adapter.read(pjForeshadowDB(projectRoot));
            for (const row of parseForeshadowRows(fbContent)) {
                if (row.state !== 'unrevealed') continue;
                unrevealed.push(row.name);
                if (unrevealed.length >= 3) break;
            }
        } catch (e) { log.warn('[小说工坊] 操作失败:', e); }
        if (unrevealed.length > 0) {
            body += '\n### 待揭示伏笔\n\n';
            for (const fb of unrevealed.slice(0, 3)) {
                body += `- ${fb}\n`;
            }
        }

        // 幂等写入：重复注入只替换旧块，不再向正文追加第二段
        const marker = '<!-- 正文从这里开始 -->';

        try {
            // D3-4（维度② r3）：检索可能持续数秒，必须在路径锁内重新读取正文再注入，
            // 否则期间协同自动保存写入的正文会被注入前的旧快照覆盖。
            await withWriteLock(filePath, async () => {
                const fresh = await adapter.read(filePath);
                const newContent = upsertAutoContext(fresh, body, marker);
                // 走 vault 索引写入，让 metadataCache 立即重解析；旧 adapter.write + .touch_
                // 临时文件是在索引外改正文，属性/字数/链接都会短时间陈旧。
                await writeVaultText(this.app, filePath, newContent);
            });
        } catch (e) {
            new Notice(`❌ 写入失败: ${(e as Error).message || e}`);
            return;
        }

        new Notice(`✅ 已注入上下文（${charLinks.length} 人物, ${locLinks.length} 地点, ${factionLinks.length} 势力, ${itemLinks.length} 物品功法, ${unrevealed.length} 伏笔）`);

        this.close();
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        const { contentEl } = this;
        contentEl.empty();
    }
}
