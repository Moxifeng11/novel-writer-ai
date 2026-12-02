/**
 * inline-suggest-host.ts — 内联补全的宿主实现（2026-12-03）
 *
 * 把「设定卡检索 / 伏笔检索 / AI 续写」三件事接到插件能力上，
 * 供 `ui/inline-suggest.ts::NovelInlineSuggest` 使用。
 *
 * 为什么单独成文件：`inline-suggest.ts` 只做 Obsidian `EditorSuggest` 的交互骨架，
 * 数据从哪来属于宿主职责；分开后补全器可在单测里用假 host 跑。
 */
import { App, TFile } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import type { InlineSuggestion, InlineSuggestHost } from '@/ui/inline-suggest';
import { parseForeshadowRows } from '@/shared/foreshadow-table';
import { pjForeshadowDB } from '@/shared/paths';
import { t } from '@/i18n';
import { isReadOnlyMode } from '@/shared/read-only-guard';
import { createLogger } from '@/shared/logger';

const log = createLogger('InlineSuggestHost');

/** 分页上限：一次最多列这么多，避免弹层过长 */
const MAX_ITEMS = 12;

/** 设定卡类型 → 图标 */
const TYPE_ICON: Record<string, string> = {
    角色: '👤',
    人物: '👤',
    地点: '📍',
    势力: '🏛',
    物品: '🎁',
    设定: '📖',
};

/**
 * 创建内联补全宿主。
 *
 * @param app - Obsidian 应用
 * @param plugin - 插件实例
 * @returns 宿主实现
 */
export function createInlineSuggestHost(app: App, plugin: NovelWriterPlugin): InlineSuggestHost {
    return {
        getActiveProject: () => plugin.getActiveProject?.() || '',

        // 只读模式：与命令路由/项目速览同一判定入口，不自己读 settings.readOnlyMode
        isReadOnly: () => isReadOnlyMode(plugin.settings),

        searchEntities: async (project: string, query: string) => {
            try {
                // 复用 plugin 的项目索引单例（main.ts 里 _projectIndex 懒加载），
                // 不再自己 new 三个服务——check:engines 按实例数计，超限会拦下。
                const index = await plugin.getProjectIndex(project);
                const needle = String(query || '').trim().toLowerCase();
                const entries = index.entries ?? [];
                const matched = needle
                    ? entries.filter(entry => String(entry.name || '').toLowerCase().includes(needle))
                    : entries;
                return matched.slice(0, MAX_ITEMS).map<InlineSuggestion>(entry => {
                    const type = String(entry.type || '');
                    return {
                        label: `${TYPE_ICON[type] || '📄'} ${entry.name}`,
                        // 插入 Obsidian 内部链接：既补全名字又建立双链，后续图谱/反链可直接用
                        insert: `[[${entry.path}|${entry.name}]]`,
                        detail: type || undefined,
                    };
                });
            } catch (error) {
                log.warn('[InlineSuggestHost] entity search failed:', error);
                return [];
            }
        },

        searchForeshadows: async (project: string, query: string) => {
            try {
                const path = pjForeshadowDB(project);
                const file = app.vault.getAbstractFileByPath(path);
                if (!(file instanceof TFile)) return [];
                const rows = parseForeshadowRows(await app.vault.read(file));
                const needle = String(query || '').trim();
                const matched = needle
                    ? rows.filter(row => row.name.includes(needle))
                    : rows;
                return matched.slice(0, MAX_ITEMS).map<InlineSuggestion>(row => ({
                    label: `🪝 ${row.name}`,
                    // 插入纯名称（加 # 前缀便于结算时识别引用）
                    insert: `#${row.name}`,
                    detail: row.status ? `${t('inlineSuggest.foreshadowTag')} · ${row.status}` : t('inlineSuggest.foreshadowTag'),
                }));
            } catch (error) {
                log.warn('[InlineSuggestHost] foreshadow search failed:', error);
                return [];
            }
        },

        requestContinuation: async (project: string, currentLine: string) => {
            try {
                if (!currentLine.trim()) return null;
                // 走协同写作同一引擎：保持提示词/温度/上下文口径与侧栏一致
                const result = await plugin.aiEngine.callAI(
                    'You are a fiction continuation assistant. Continue only the next sentence or short paragraph, keep characters and setting consistent, and do not explain.',
                    currentLine,
                    undefined,
                    0.8,
                    220,
                    { bypassCache: true },
                );
                const text = String(result?.content || '').trim();
                if (!text || result?.error) return null;
                // 生成内容去掉「续写：」这类前缀
                return text.replace(/^(续写|下一句|接着)[:：]\s*/, '');
            } catch (error) {
                log.warn('[InlineSuggestHost] AI continuation failed:', error);
                return null;
            }
        },
    };
}
