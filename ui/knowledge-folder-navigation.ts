import type { App } from 'obsidian';
import { revealLeafCompat } from '@/shared/workspace-reveal';

/**
 * 文件浏览器视图的最小结构类型。
 *
 * `revealInFolder` 是 Obsidian 内置 file-explorer 的运行时方法（类型定义未暴露），
 * 只做结构判定 + 存在性检查，缺失时退回「仅打开文件浏览器」。
 */
interface FileExplorerWithReveal {
    revealInFolder?: (file: unknown) => void;
}

/**
 * 打开知识文件夹并定位到该目录。
 *
 * 旧实现只 `setViewState('file-explorer')` 把浏览器切到前台：
 * 用户看到的是上一次停留的位置，还要自己层层展开。这里在视图就绪后
 * 调内置的 `revealInFolder` 真正展开并高亮目标目录。
 *
 * @param app - Obsidian 应用实例
 * @param folderPath - 文件夹路径
 * @returns 是否成功
 */
export async function openKnowledgeFolder(app: App, folderPath: string): Promise<boolean> {
    const target = app.vault.getAbstractFileByPath(folderPath);
    if (!target) return false;
    const leaf = app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: 'file-explorer', active: true });
    const view = leaf.view as unknown as FileExplorerWithReveal;
    if (typeof view?.revealInFolder === 'function') {
        try {
            view.revealInFolder(target);
        } catch {
            // silent-ok: 定位失败不应阻断「已打开文件浏览器」这一结果
        }
    }
    // 侧栏可能处于折叠状态：展开后用户才真正看到定位结果
    // （setActiveLeaf 在极简替身/旧宿主上可能缺失，缺了不影响已经完成的前台化）
    if (typeof (app.workspace as { setActiveLeaf?: unknown }).setActiveLeaf === 'function') {
        revealLeafCompat(app.workspace as never, leaf, { side: 'left', focus: false });
    }
    return true;
}
