/**
 * memory-manager-host.ts — 记忆管理弹窗的项目级宿主
 *
 * 协同写作视图里的「记忆管理」此前只能从会话内菜单进入，且快照取自
 * 当前 CoWriterEngine。这里按项目直接组装 E1 风格学习器与 E3 偏好记忆，
 * 让命令面板/工具目录在不开协同写作视图时也能查看与写入偏好。
 */
import type { App } from 'obsidian';
import type NovelWriterPlugin from '@/main';
import { PreferenceMemory } from '@/engine/preference-memory';
import { MemoryManagerModal } from '@/ui/cowrite/memory-manager-modal';
import { sortPreferencesForChapter } from '@/ui/cowrite/memory-context';
import { showErrorNotice, showSuccessNotice } from '@/ui/components/notice-helpers';
import { t } from '@/i18n';
import { createLogger } from '@/shared/logger';

const log = createLogger('MemoryManagerHost');

/**
 * 打开指定项目的风格/偏好记忆管理弹窗。
 *
 * 快照只读投影自 StyleLearner 与 PreferenceMemory；新增偏好直接写项目偏好文件
 * （`pluginPreferenceFile`，带读失败留档与串行写入保护），不依赖协同写作会话。
 * 传入 chapterName 时偏好按「近期使用优先」排序并在弹窗提示本章上下文。
 *
 * @param app - Obsidian App
 * @param plugin - 插件实例（提供 engineRegistry）
 * @param project - 项目路径
 * @param chapterName - 可选：当前章节名（只影响排序与提示）
 */
export async function openProjectMemoryManager(
    app: App,
    plugin: NovelWriterPlugin,
    project: string,
    chapterName?: string,
): Promise<void> {
    try {
        const styleLearner = await plugin.engineRegistry.getStyleLearner(project);
        const preferenceMemory = new PreferenceMemory({ app, plugin, project });
        await preferenceMemory.loadPreferences();
        const now = Date.now();
        // 「近期」窗口由设置控制：0=不置顶，默认 14 天（上限 365）
        const days = Number(plugin.settings?.memoryRecentWindowDays ?? 14);
        const recentWindowMs = Number.isFinite(days) && days > 0
            ? Math.min(days, 365) * 24 * 60 * 60 * 1000
            : 0;
        new MemoryManagerModal(app, {
            styleGuide: styleLearner.getStyleGuide(),
            stylePatterns: styleLearner.getAllPatterns(),
            preferencePrompt: preferenceMemory.generatePreferencePrompt(),
            preferences: sortPreferencesForChapter(preferenceMemory.getAllPreferences(), now, recentWindowMs),
        }, async (category, key, value) => {
            await preferenceMemory.recordPreference(category, key, value, 'explicit');
            showSuccessNotice(t('cowrite.mem.saved'), { timeout: 2000 });
        }, { chapterName, now, recentWindowMs }).open();
    } catch (e) {
        log.warn('[MemoryManagerHost] failed to open memory manager:', e);
        showErrorNotice(t('cowrite.mem.openFailed', { error: e instanceof Error ? e.message : String(e) }));
    }
}
