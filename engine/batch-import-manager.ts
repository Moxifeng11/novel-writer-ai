/**
 * batch-import-manager.ts — 批量导入管理器
 *
 * 功能：管理批量导入任务队列，支持并发控制、失败重试、导入历史、预设方案
 */

import { App } from 'obsidian';
import { FileSystemPort, ObsidianFileSystem } from '@/shared/file-system-port';
import { kbImportHistoryFile, kbImportPresetsFile, kbBookDir, kbBookSourceFile } from '@/shared/paths';
import { KnowledgeBaseManager } from '@/services/knowledge-base-manager';
import { DeconstructionScheduler, type BreakdownDimension } from './deconstruction-scheduler';
import { ChapterRecognizer, type BookRecognitionResult } from '@/services/chapter-recognizer';
import { SerializedWriter } from '@/shared/serialized-writer';
import { createLogger } from '@/shared/logger';


const log = createLogger('BatchImportManager');
/**
 * 导入任务状态。
 */
export type ImportTaskStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'queued';

/**
 * 导入来源。
 */
export type ImportSource = 'vault-file' | 'vault-folder' | 'local-file' | 'drag-drop';

/**
 * 导入前预览信息。
 */
export interface ImportBookPreview {
    id: string;
    filename: string;
    source: ImportSource;
    sourcePath?: string;
    content: string;
    selected: boolean;
    recognition: BookRecognitionResult;
    overrides: {
        name?: string;
        author?: string;
    };
}

/**
 * 单个导入任务。
 */
export interface ImportTask {
    id: string;
    previewId: string;
    bookName: string;
    status: ImportTaskStatus;
    progress: number;
    error?: string;
    retryCount: number;
    maxRetries: number;
    createdAt: number;
    startedAt?: number;
    completedAt?: number;
    bookId?: string;
    priority: number;
    dimensions: BreakdownDimension[];
    autoStartDeconstruction: boolean;
}

/**
 * 导入历史记录。
 */
export interface ImportHistoryItem {
    id: string;
    importTime: number;
    totalCount: number;
    successCount: number;
    failedCount: number;
    skippedCount: number;
    books: Array<{
        bookId?: string;
        bookName: string;
        filename: string;
        status: 'success' | 'failed' | 'skipped';
        error?: string;
    }>;
    settings: ImportBatchSettings;
}

/**
 * 批量导入设置。
 */
export interface ImportBatchSettings {
    themeTags: string[];
    techniqueTags: string[];
    customTags: string[];
    dimensions: BreakdownDimension[];
    autoStartDeconstruction: boolean;
    autoClassify: boolean;
    priority: number;
    concurrency: number;
    presetName?: string;
}

/**
 * 导入预设。
 */
export interface ImportPreset {
    id: string;
    name: string;
    settings: ImportBatchSettings;
    createdAt: number;
    updatedAt: number;
}

/**
 * 批量导入进度。
 */
export interface BatchImportProgress {
    totalTasks: number;
    completedTasks: number;
    failedTasks: number;
    /** 已结束任务数（成功 + 失败 + 取消），用于进度文案，避免失败/取消后停在半途 */
    finishedTasks: number;
    activeTasks: number;
    overallProgress: number;
    currentTasks: ImportTask[];
}

const DEFAULT_SETTINGS: ImportBatchSettings = {
    themeTags: [],
    techniqueTags: [],
    customTags: [],
    dimensions: ['style', 'rhythm', 'technique', 'structure', 'character', 'foreshadow'],
    autoStartDeconstruction: true,
    autoClassify: true,
    priority: 0,
    concurrency: 2,
};

function generateId(): string {
    return 'import_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

/**
 * 批量导入管理器：队列、并发、进度与历史。
 */
export class BatchImportManager {
    private app: App;
    private baseDir?: string;
    private fs: FileSystemPort | null = null;
    private kbManager: KnowledgeBaseManager;
    private deconstructionScheduler: DeconstructionScheduler;
    private chapterRecognizer: ChapterRecognizer;

    private previews: Map<string, ImportBookPreview> = new Map();
    private tasks: Map<string, ImportTask> = new Map();
    private queue: string[] = [];
    private activeCount = 0;
    private history: ImportHistoryItem[] = [];
    private presets: ImportPreset[] = [];
    private settings: ImportBatchSettings = { ...DEFAULT_SETTINGS };

    private historyWriter = new SerializedWriter({ debug: false });
    private presetsWriter = new SerializedWriter({ debug: false });

    private progressCallbacks = new Set<(progress: BatchImportProgress) => void>();
    private taskCallbacks = new Set<(task: ImportTask) => void>();

    private abortControllers = new Map<string, AbortController>();
    /**
     * 已卸载：拒绝再启动新任务，并让在途任务在每个 await 后退出。
     * L-3（维度①审计）：旧 dispose 只 flush 写队列，processing 中的任务会继续
     * addBook/saveSourceText/addTask；目标调度器已被 destroy，形成「有书无拆解」半成品。
     */
    private disposed = false;

    constructor(
        app: App,
        kbManager: KnowledgeBaseManager,
        deconstructionScheduler: DeconstructionScheduler,
        baseDir?: string
    ) {
        this.app = app;
        this.kbManager = kbManager;
        this.deconstructionScheduler = deconstructionScheduler;
        this.baseDir = baseDir;
        this.chapterRecognizer = new ChapterRecognizer();
    }

    private getFS(): FileSystemPort {
        if (!this.fs) {
            this.fs = new ObsidianFileSystem(this.app);
        }
        return this.fs;
    }

    /**
     * 初始化：加载历史与预设。
     */
    async init(): Promise<void> {
        const fs = this.getFS();
        const configDir = kbImportHistoryFile(this.baseDir).split('/').slice(0, -1).join('/');
        await fs.mkdir(configDir).catch(() => undefined);

        await this.loadHistory();
        await this.loadPresets();
    }

    private async loadHistory(): Promise<void> {
        const fs = this.getFS();
        const historyPath = kbImportHistoryFile(this.baseDir);
        try {
            const content = await fs.read(historyPath);
            const data = JSON.parse(content);
            if (Array.isArray(data)) {
                this.history = data;
            }
        } catch {
            this.history = [];
        }
    }

    private async saveHistory(): Promise<void> {
        await this.historyWriter.enqueueAutoClean(async () => {
            const fs = this.getFS();
            const historyPath = kbImportHistoryFile(this.baseDir);
            try {
                await fs.write(historyPath, JSON.stringify(this.history.slice(0, 100), null, 2));
            // silent-ok: 导入历史为本地辅助记录，写失败只丢本次记录，后续导入会重写
            } catch (e) {
                log.warn('[BatchImportManager] 历史记录保存失败:', e);
            }
        }).catch((e: unknown) => log.warn('[BatchImportManager] 写队列失败:', e));
    }

    private async loadPresets(): Promise<void> {
        const fs = this.getFS();
        const presetsPath = kbImportPresetsFile(this.baseDir);
        try {
            const content = await fs.read(presetsPath);
            const data = JSON.parse(content);
            if (Array.isArray(data)) {
                this.presets = data;
            }
        } catch {
            this.presets = [];
        }
    }

    private async savePresets(): Promise<void> {
        await this.presetsWriter.enqueueAutoClean(async () => {
            const fs = this.getFS();
            const presetsPath = kbImportPresetsFile(this.baseDir);
            try {
                await fs.write(presetsPath, JSON.stringify(this.presets, null, 2));
            // silent-ok: 导入预设为本地辅助数据，写失败不影响导入结果
            } catch (e) {
                log.warn('[BatchImportManager] 预设保存失败:', e);
            }
        }).catch((e: unknown) => log.warn('[BatchImportManager] 写队列失败:', e));
    }

    /**
     * 添加一条导入预览。
     *
     * @param file - 文件
     * @returns 预览对象
     */
    addPreview(file: { filename: string; content: string; source: ImportSource; sourcePath?: string }): ImportBookPreview {
        const recognition = this.chapterRecognizer.recognize(file.content, file.filename);
        const preview: ImportBookPreview = {
            id: generateId(),
            filename: file.filename,
            source: file.source,
            sourcePath: file.sourcePath,
            content: file.content,
            selected: true,
            recognition,
            overrides: {},
        };
        this.previews.set(preview.id, preview);
        return preview;
    }

    /**
     * 移除预览。
     *
     * @param previewId - 预览 ID
     */
    removePreview(previewId: string): void {
        this.previews.delete(previewId);
    }

    /**
     * 清空预览列表。
     */
    clearPreviews(): void {
        this.previews.clear();
    }

    /**
     * 读取全部预览。
     * @returns 预览数组
     */
    getPreviews(): ImportBookPreview[] {
        return Array.from(this.previews.values());
    }

    /**
     * 读取已勾选的预览。
     * @returns 预览数组
     */
    getSelectedPreviews(): ImportBookPreview[] {
        return Array.from(this.previews.values()).filter(p => p.selected);
    }

    /**
     * 更新预览信息（名称/分类等）。
     *
     * @param previewId - 预览 ID
     * @param updates - 更新字段
     */
    updatePreview(previewId: string, updates: Partial<ImportBookPreview>): void {
        const preview = this.previews.get(previewId);
        if (preview) {
            Object.assign(preview, updates);
        }
    }

    /**
     * 更新批量导入设置。
     *
     * @param settings - 设置
     */
    setSettings(settings: Partial<ImportBatchSettings>): void {
        this.settings = { ...this.settings, ...settings };
    }

    /**
     * 读取批量导入设置。
     * @returns 设置对象
     */
    getSettings(): ImportBatchSettings {
        return { ...this.settings };
    }

    /**
     * 开始批量导入，返回批次 id。
     * @returns 批次 id
     */
    startImport(): string {
        const selected = this.getSelectedPreviews();
        const historyId = generateId();

        // 进度与「本次结果」都是按 tasks 全量统计的。不清掉上一批的终态任务，
        // 第二批会显示成 5/8、成功数翻倍，onComplete 也把历史批次算成本次。
        for (const [taskId, task] of Array.from(this.tasks)) {
            if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
                this.tasks.delete(taskId);
            }
        }

        const historyItem: ImportHistoryItem = {
            id: historyId,
            importTime: Date.now(),
            totalCount: selected.length,
            successCount: 0,
            failedCount: 0,
            skippedCount: 0,
            books: [],
            settings: { ...this.settings },
        };

        selected.forEach(preview => {
            const taskId = generateId();
            const bookName = preview.overrides.name || preview.recognition.title;
            const task: ImportTask = {
                id: taskId,
                previewId: preview.id,
                bookName,
                status: 'queued',
                progress: 0,
                retryCount: 0,
                maxRetries: 3,
                createdAt: Date.now(),
                priority: this.settings.priority,
                dimensions: [...this.settings.dimensions],
                autoStartDeconstruction: this.settings.autoStartDeconstruction,
            };
            this.tasks.set(taskId, task);
            this.queue.push(taskId);

            historyItem.books.push({
                bookName,
                filename: preview.filename,
                status: 'skipped',
            });
        });

        this.history.unshift(historyItem);
        void this.saveHistory();

        this.sortQueue();
        this.scheduleNext();

        return historyId;
    }

    private sortQueue(): void {
        this.queue.sort((a, b) => {
            const taskA = this.tasks.get(a);
            const taskB = this.tasks.get(b);
            if (!taskA || !taskB) return 0;
            return taskB.priority - taskA.priority;
        });
    }

    private scheduleNext(): void {
        if (this.disposed) return;
        const concurrency = this.settings.concurrency || 2;
        while (this.activeCount < concurrency && this.queue.length > 0) {
            const taskId = this.queue.shift();
            if (taskId) {
                void this.runTask(taskId);
            }
        }
        this.emitProgress();
    }

    private async runTask(taskId: string): Promise<void> {
        const task = this.tasks.get(taskId);
        if (!task) return;

        this.activeCount++;
        task.status = 'processing';
        task.startedAt = Date.now();

        const controller = new AbortController();
        this.abortControllers.set(taskId, controller);

        this.emitTask(task);
        this.emitProgress();

        try {
            const preview = this.previews.get(task.previewId);
            if (!preview) {
                throw new Error('预览数据不存在');
            }

            task.progress = 10;
            this.emitTask(task);

            const bookName = task.bookName;
            const author = preview.overrides.author || preview.recognition.author;
            const wordCount = preview.recognition.wordCount;

            // 幂等：自动重试与手动「重新导入」都会再次进到这里。
            // 旧实现无条件 addBook，失败发生在建书之后（写源文件/建拆解任务失败）时，
            // 每重试一次就多出一本「书名 (2)」「书名 (3)」，用户完全看不出原因。
            let book = task.bookId ? await this.kbManager.getBook(task.bookId) : undefined;
            this.throwIfCancelled(controller);
            if (!book) {
                book = await this.kbManager.addBook({
                    name: bookName,
                    author,
                    wordCount,
                    themeTags: [...this.settings.themeTags],
                    techniqueTags: [...this.settings.techniqueTags],
                    customTags: [...this.settings.customTags],
                    synopsis: '',
                    sourcePath: preview.sourcePath || preview.filename,
                }, { autoClassify: this.settings.autoClassify });
                task.bookId = book.id;
            }
            task.progress = 50;
            this.emitTask(task);

            // 卸载/取消后不再写源文、不再排拆解任务：addTask 的目标调度器可能已销毁
            this.throwIfCancelled(controller);
            await this.saveSourceText(book.name, preview.content);

            task.progress = 80;
            this.emitTask(task);

            this.throwIfCancelled(controller);
            if (task.autoStartDeconstruction && task.dimensions.length > 0) {
                await this.deconstructionScheduler.addTask(book.id, preview.content, task.dimensions);
            }

            task.status = 'completed';
            task.progress = 100;
            task.completedAt = Date.now();

            this.updateHistoryBook(task, 'success');

        } catch (error) {
            // cancelTask/dispose 都会 abort 当前 controller；catch 不能把它改回
            // failed 或重新排队（否则取消后还会重试写盘）
            if (controller.signal.aborted) {
                task.status = 'cancelled';
                task.error = '导入已取消';
                task.completedAt = Date.now();
            } else if (task.retryCount < task.maxRetries) {
                task.retryCount++;
                task.status = 'queued';
                task.progress = 0;
                task.error = error instanceof Error ? error.message : String(error);
                this.queue.push(taskId);
                this.sortQueue();
            } else {
                task.status = 'failed';
                task.error = error instanceof Error ? error.message : String(error);
                task.completedAt = Date.now();
                this.updateHistoryBook(task, 'failed', task.error);
            }
        } finally {
            this.abortControllers.delete(taskId);
            this.activeCount--;

            this.emitTask(task);
            this.scheduleNext();
        }
    }

    private async saveSourceText(bookName: string, content: string): Promise<void> {
        const fs = this.getFS();
        const bookDir = kbBookDir(bookName, this.baseDir);
        const sourceFile = kbBookSourceFile(bookName, this.baseDir);
        await fs.mkdir(bookDir).catch(() => undefined);
        await fs.write(sourceFile, content);
    }

    private updateHistoryBook(task: ImportTask, status: 'success' | 'failed' | 'skipped', error?: string): void {
        for (const item of this.history) {
            const bookEntry = item.books.find(b => b.bookName === task.bookName);
            if (bookEntry) {
                bookEntry.status = status;
                bookEntry.bookId = task.bookId;
                if (error) {
                    bookEntry.error = error;
                }
                break;
            }
        }
        this.recalculateHistoryCounts();
        void this.saveHistory();
    }

    private recalculateHistoryCounts(): void {
        for (const item of this.history) {
            item.successCount = item.books.filter(b => b.status === 'success').length;
            item.failedCount = item.books.filter(b => b.status === 'failed').length;
            item.skippedCount = item.books.filter(b => b.status === 'skipped').length;
        }
    }

    /**
     * 取消任务。
     *
     * @param taskId - 任务 ID
     */
    cancelTask(taskId: string): void {
        const task = this.tasks.get(taskId);
        if (!task) return;

        if (task.status === 'queued') {
            this.queue = this.queue.filter(id => id !== taskId);
            task.status = 'cancelled';
            task.completedAt = Date.now();
            this.emitTask(task);
            this.emitProgress();
        } else if (task.status === 'processing') {
            const controller = this.abortControllers.get(taskId);
            if (controller) {
                controller.abort();
            }
            task.status = 'cancelled';
            task.completedAt = Date.now();
        }
    }

    /**
     * 暂停任务。
     *
     * @param taskId - 任务 ID
     */
    pauseTask(taskId: string): void {
        const task = this.tasks.get(taskId);
        if (!task) return;
        if (task.status === 'queued') {
            this.queue = this.queue.filter(id => id !== taskId);
            task.status = 'pending';
            this.emitTask(task);
            this.emitProgress();
        }
    }

    /**
     * 恢复任务。
     *
     * @param taskId - 任务 ID
     */
    resumeTask(taskId: string): void {
        const task = this.tasks.get(taskId);
        if (!task) return;
        if (task.status === 'pending') {
            task.status = 'queued';
            this.queue.push(taskId);
            this.sortQueue();
            this.scheduleNext();
        }
    }

    /**
     * 重试失败任务。
     *
     * @param taskId - 任务 ID
     */
    retryTask(taskId: string): void {
        const task = this.tasks.get(taskId);
        if (!task) return;
        if (task.status === 'failed' || task.status === 'cancelled') {
            task.status = 'queued';
            task.progress = 0;
            task.error = undefined;
            task.retryCount = 0;
            task.startedAt = undefined;
            task.completedAt = undefined;
            this.queue.push(taskId);
            this.sortQueue();
            this.scheduleNext();
        }
    }

    /**
     * 调整任务优先级。
     *
     * @param taskId - 任务 ID
     * @param priority - 优先级
     */
    setTaskPriority(taskId: string, priority: number): void {
        const task = this.tasks.get(taskId);
        if (!task) return;
        task.priority = priority;
        if (task.status === 'queued') {
            this.sortQueue();
        }
    }

    /**
     * 读取进行中的任务。
     * @returns 任务数组
     */
    getActiveTasks(): ImportTask[] {
        return Array.from(this.tasks.values()).filter(
            t => t.status === 'processing' || t.status === 'queued' || t.status === 'pending'
        );
    }

    /**
     * 读取全部任务。
     * @returns 任务数组
     */
    getAllTasks(): ImportTask[] {
        return Array.from(this.tasks.values());
    }

    /**
     * 按 id 取任务。
     *
     * @param taskId - 任务 ID
     * @returns 任务或 undefined
     */
    getTask(taskId: string): ImportTask | undefined {
        return this.tasks.get(taskId);
    }

    /**
     * 读取整体进度。
     * @returns 进度对象
     */
    getProgress(): BatchImportProgress {
        const allTasks = Array.from(this.tasks.values());
        const totalTasks = allTasks.length;
        const completedTasks = allTasks.filter(t => t.status === 'completed').length;
        const failedTasks = allTasks.filter(t => t.status === 'failed').length;
        // 失败/取消的任务不会再把 progress 推到 100，必须按终态计满，
        // 否则批次结束后整体进度会停在取消/失败那一刻的中间值。
        const finishedTasks = allTasks.filter(t =>
            t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled').length;
        const activeTasks = allTasks.filter(t => t.status === 'processing');
        const overallProgress = totalTasks > 0
            ? Math.round(allTasks.reduce((sum, t) => {
                const effective = t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled'
                    ? 100
                    : Math.max(0, Math.min(100, t.progress));
                return sum + effective;
            }, 0) / totalTasks)
            : 0;

        return {
            totalTasks,
            completedTasks,
            failedTasks,
            finishedTasks,
            activeTasks: activeTasks.length,
            overallProgress,
            currentTasks: activeTasks,
        };
    }

    /**
     * 订阅整体进度。
     *
     * @param callback - 回调
     * @returns 取消订阅函数
     */
    onProgress(callback: (progress: BatchImportProgress) => void): () => void {
        this.progressCallbacks.add(callback);
        return () => this.progressCallbacks.delete(callback);
    }

    /**
     * 订阅单任务更新。
     *
     * @param callback - 回调
     * @returns 取消订阅函数
     */
    onTaskUpdate(callback: (task: ImportTask) => void): () => void {
        this.taskCallbacks.add(callback);
        return () => this.taskCallbacks.delete(callback);
    }

    private emitProgress(): void {
        const progress = this.getProgress();
        for (const cb of this.progressCallbacks) {
            try {
                cb(progress);
            // silent-ok: 进度回调异常不影响导入与落盘
            } catch (e) {
                log.warn('[BatchImportManager] 进度回调失败:', e);
            }
        }
    }

    private emitTask(task: ImportTask): void {
        for (const cb of this.taskCallbacks) {
            try {
                cb(task);
            } catch (e) {
                log.warn('[BatchImportManager] 任务回调失败:', e);
            }
        }
    }

    /**
     * 读取导入历史。
     * @returns 历史数组
     */
    getHistory(): ImportHistoryItem[] {
        return [...this.history];
    }

    /**
     * 按 id 取历史项。
     *
     * @param historyId - 历史记录 ID
     * @returns 历史项或 undefined
     */
    getHistoryItem(historyId: string): ImportHistoryItem | undefined {
        return this.history.find(h => h.id === historyId);
    }

    /**
     * 清空历史。
     */
    clearHistory(): void {
        this.history = [];
        void this.saveHistory();
    }

    /**
     * 从历史重试失败项（DSH-20261113-25 ③：返回值让 UI 能提示「任务记录已过期」）。
     *
     * tasks 只存本次会话任务，history 可跨会话加载——重启后或开过下一批导入时
     * 对应任务已不存在，不得静默空转。
     *
     * @param historyId - 历史记录 ID
     * @returns retried: 实际重试数；missing: 找不到对应任务的失败书名
     */
    retryFailedFromHistory(historyId: string): { retried: number; missing: string[] } {
        const historyItem = this.history.find(h => h.id === historyId);
        if (!historyItem) return { retried: 0, missing: [] };

        const failedBooks = historyItem.books.filter(b => b.status === 'failed');
        const missing: string[] = [];
        let retried = 0;
        for (const book of failedBooks) {
            const task = Array.from(this.tasks.values()).find(t => t.bookName === book.bookName);
            if (task) {
                this.retryTask(task.id);
                retried++;
            } else {
                missing.push(book.bookName);
            }
        }
        return { retried, missing };
    }

    /**
     * 读取导入预设。
     * @returns 预设数组
     */
    getPresets(): ImportPreset[] {
        return [...this.presets];
    }

    /**
     * 保存导入预设。
     *
     * @param name - 名称
     * @param settings - 设置
     * @returns 预设对象
     */
    savePreset(name: string, settings: ImportBatchSettings): ImportPreset {
        const preset: ImportPreset = {
            id: generateId(),
            name,
            settings: { ...settings },
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
        this.presets.push(preset);
        void this.savePresets();
        return preset;
    }

    /**
     * 删除预设。
     *
     * @param presetId - 预设 ID
     */
    deletePreset(presetId: string): void {
        this.presets = this.presets.filter(p => p.id !== presetId);
        void this.savePresets();
    }

    /**
     * 应用预设。
     *
     * @param presetId - 预设 ID
     * @returns 是否成功
     */
    applyPreset(presetId: string): boolean {
        const preset = this.presets.find(p => p.id === presetId);
        if (!preset) return false;
        this.settings = { ...preset.settings };
        return true;
    }

    /**
     * 更新预设。
     *
     * @param presetId - 预设 ID
     * @param updates - 更新字段
     */
    updatePreset(presetId: string, updates: Partial<ImportPreset>): void {
        const preset = this.presets.find(p => p.id === presetId);
        if (!preset) return;
        Object.assign(preset, updates);
        preset.updatedAt = Date.now();
        if (updates.settings) {
            preset.settings = { ...updates.settings };
        }
        void this.savePresets();
    }

    /**
     * 把待写状态刷盘。
     */
    /** EngineRegistry 卸载契约：取消在途任务 → 标记 queued/processing 为 cancelled → 冲刷写队列 */
    async dispose(): Promise<void> {
        this.disposed = true;
        for (const controller of this.abortControllers.values()) {
            controller.abort();
        }
        this.queue = [];
        for (const task of this.tasks.values()) {
            if (task.status === 'pending' || task.status === 'queued' || task.status === 'processing') {
                task.status = 'cancelled';
                task.error = '插件卸载，导入已取消';
                task.completedAt = Date.now();
            }
        }
        await this.flush();
    }

    /** 卸载/取消后中断当前任务（在每个可写盘 await 之后调用） */
    private throwIfCancelled(controller: AbortController): void {
        if (this.disposed || controller.signal.aborted) throw new Error('导入已取消');
    }

    /**
     * 冲刷串行写队列（卸载/测试隔离用）。
     *
     * @returns 无
     */
    async flush(): Promise<void> {
        await this.historyWriter.flush();
        await this.presetsWriter.flush();
    }

    get hasPendingWrites(): boolean {
        return this.historyWriter.isDirty || this.presetsWriter.isDirty;
    }

    /**
     * 取章节识别器。
     * @returns 识别器
     */
    getChapterRecognizer(): ChapterRecognizer {
        return this.chapterRecognizer;
    }
}
