import { App, Modal, Notice } from 'obsidian';
import { KnowledgeBaseManager } from '@/services/knowledge-base-manager';
import { DeconstructionScheduler, BreakdownDimension, BreakdownProgress } from '@/engine/deconstruction-scheduler';
import { StyleFingerprint, StyleFingerprintLibrary } from '@/engine/style-fingerprint-library';
import { FingerprintExtractor } from '@/engine/fingerprint-extractor';
import type { ProviderFactoryConfig } from '@/engine/embedding/provider-factory';
import { createFingerprintEmbedding } from './fingerprint-embedding';
import type { AIEngine } from '@/engine/ai-engine';
import { createLogger } from '@/shared/logger';
import { OperationConfirmModal } from './components/progress';
import { showErrorNotice, showSuccessNotice } from './components/notice-helpers';
import { ALL_BREAKDOWN_DIMENSIONS } from '@/shared/deconstruction-settings';
import { t } from '@/i18n';


const log = createLogger('RefillModal');
type RefillMode = 'missing' | 'all';
type RefillType = 'knowledge' | 'fingerprint';

interface FingerprintRefillOptions {
    refillFeatures: boolean;
    refillSamples: boolean;
    reVectorize: boolean;
}

const DIMENSION_ICONS: Record<BreakdownDimension, string> = {
    style: '🎨',
    rhythm: '🎵',
    technique: '⚡',
    structure: '🏗️',
    character: '👤',
    foreshadow: '🔮',
    commercial: '💼',
    readability: '📖',
};

/**
 * RefillModal 类。
 */
export class RefillModal extends Modal {
    private type: RefillType;
    
    private bookId?: string;
    private bookName?: string;
    private knowledgeBaseManager?: KnowledgeBaseManager;
    private deconstructionScheduler?: DeconstructionScheduler;
    
    private fingerprint?: StyleFingerprint;
    private fingerprintLibrary?: StyleFingerprintLibrary;
    private aiEngine?: AIEngine;
    private embeddingSettings?: Partial<ProviderFactoryConfig>;
    
    private mode: RefillMode = 'missing';
    private activeDimensions: BreakdownDimension[] = [...ALL_BREAKDOWN_DIMENSIONS];
    private selectedDimensions: Set<BreakdownDimension> = new Set();
    private dimensionStatus: Record<BreakdownDimension, 'completed' | 'missing' | 'failed'> = {
        style: 'missing',
        rhythm: 'missing',
        technique: 'missing',
        structure: 'missing',
        character: 'missing',
        foreshadow: 'missing',
        commercial: 'missing',
        readability: 'missing',
    };
    
    private fingerprintRefillOptions: FingerprintRefillOptions = {
        refillFeatures: true,
        refillSamples: true,
        reVectorize: true,
    };
    
    private isRunning = false;
    private currentProgress = 0;
    private progressMessage = '';
    private currentDimension = '';
    
    private progressBar?: HTMLElement;
    private progressUnsubscribe?: (() => void) | null;
    private progressText?: HTMLElement;
    private startBtn?: HTMLElement;
    private cancelBtn?: HTMLElement;
    private modeRadios?: HTMLElement[];
    private dimensionCheckboxes?: Map<BreakdownDimension, HTMLElement>;

    constructor(
        app: App,
        options: {
            type: 'knowledge';
            bookId: string;
            bookName: string;
            knowledgeBaseManager: KnowledgeBaseManager;
            deconstructionScheduler: DeconstructionScheduler;
        } | {
            type: 'fingerprint';
            fingerprint: StyleFingerprint;
            fingerprintLibrary: StyleFingerprintLibrary;
            aiEngine: AIEngine;
            /** 插件设置：用于按「向量提供商」构造 embedding（缺省会明确中止，不回退 Ollama） */
            embeddingSettings?: Partial<ProviderFactoryConfig>;
        }
    ) {
        super(app);
        this.type = options.type;
        
        if (options.type === 'knowledge') {
            this.bookId = options.bookId;
            this.bookName = options.bookName;
            this.knowledgeBaseManager = options.knowledgeBaseManager;
            this.deconstructionScheduler = options.deconstructionScheduler;
        } else {
            this.fingerprint = options.fingerprint;
            this.fingerprintLibrary = options.fingerprintLibrary;
            this.aiEngine = options.aiEngine;
            this.embeddingSettings = options.embeddingSettings;
        }
    }

    /**
     * onOpen 方法。
     */
    async onOpen() {
        this.modalEl.addClass('nw-scope');
        if (this.type === 'knowledge') {
            await this.loadDimensionStatus();
        }
        this.render();
    }

    /** 统一同步进度条宽度（变量写入仅此一处，便于内联样式门禁计数） */
    private syncProgressBar(): void {
        this.progressBar?.style.setProperty('--nw-rf-pct', `${this.currentProgress}%`);
    }

    /**
     * onClose 方法。
     */
    onClose() {
        this.progressUnsubscribe?.();
        this.progressUnsubscribe = null;
        this.contentEl.empty();
    }

    private async loadDimensionStatus(): Promise<void> {
        if (!this.knowledgeBaseManager || !this.bookId) return;
        try {
            this.dimensionStatus = await this.knowledgeBaseManager.getDimensionStatus(this.bookId);
            const effective = this.deconstructionScheduler?.getEffectiveDimensions?.();
            if (Array.isArray(effective) && effective.length > 0) this.activeDimensions = effective;
        } catch (e) {
            log.warn('[RefillModal] 读取维度状态失败:', e);
            this.activeDimensions = [...ALL_BREAKDOWN_DIMENSIONS];
        }
        this.updateSelectedDimensions();
    }

    private updateSelectedDimensions(): void {
        this.selectedDimensions.clear();
        if (this.mode === 'missing') {
            for (const dim of this.activeDimensions) {
                const status = this.dimensionStatus[dim] ?? 'missing';
                if (status === 'missing' || status === 'failed') {
                    this.selectedDimensions.add(dim);
                }
            }
        } else {
            this.activeDimensions.forEach(d => this.selectedDimensions.add(d));
        }
    }

    private getEstimatedTime(): number {
        return this.selectedDimensions.size * 30;
    }

    private formatTime(seconds: number): string {
        if (seconds < 60) {
            return `${seconds}秒`;
        }
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return secs > 0 ? `${mins}分${secs}秒` : `${mins}分钟`;
    }

    private getFingerprintCompleteness(fp: StyleFingerprint): { score: number; level: 'green' | 'yellow' | 'red'; label: string } {
        let score = 0;
        
        const features = fp.features;
        const featureKeys: Array<keyof typeof features> = ['sentenceRhythm', 'wordPreference', 'narrativeStyle', 'rhetoric', 'dialogueStyle', 'paragraphStructure', 'overallTone'];
        const filledFeatures = featureKeys.filter(k => features[k] && features[k].length > 0).length;
        score += Math.round((filledFeatures / 7) * 40);
        
        if (fp.samples.length >= 15) {
            score += 30;
        } else if (fp.samples.length > 0) {
            score += Math.round((fp.samples.length / 15) * 30);
        }
        
        if (fp.sourceText && fp.sourceText.length > 0) {
            score += 30;
        }
        
        if (score >= 85) {
            return { score, level: 'green', label: '完整' };
        } else if (score >= 50) {
            return { score, level: 'yellow', label: '部分完整' };
        } else {
            return { score, level: 'red', label: '不完整' };
        }
    }

    private getCompletenessBadge(completeness: { level: 'green' | 'yellow' | 'red'; label: string; score: number }): HTMLElement {
        const badge = createDiv({ cls: `nw-rf-badge nw-rf-badge--${completeness.level}` });
        const dots: Record<string, string> = { green: '●●●', yellow: '●●○', red: '●○○' };
        badge.createSpan({ text: dots[completeness.level] });
        badge.createSpan({ text: `${completeness.label} (${completeness.score}%)` });
        return badge;
    }

    private render(): void {
        const { contentEl } = this;
        contentEl.empty();

        this.modalEl.addClass('nw-modal-sm');

        if (this.type === 'fingerprint') {
            this.renderFingerprintRefill(contentEl);
        } else {
            this.renderKnowledgeRefill(contentEl);
        }
    }

    private renderFingerprintRefill(contentEl: HTMLElement): void {
        if (!this.fingerprint) return;

        contentEl.createEl('h3', {
            text: `🔄 重新提取指纹 - ${this.fingerprint.name}`,
            cls: 'nw-rf-title'
        });

        const completeness = this.getFingerprintCompleteness(this.fingerprint);
        const completenessRow = contentEl.createDiv({
            cls: 'nw-rf-completeness-row'
        });
        completenessRow.createDiv({
            text: '当前完整度',
            cls: 'nw-rf-field-label'
        });
        completenessRow.appendChild(this.getCompletenessBadge(completeness));

        const optionsSection = contentEl.createDiv({
            cls: 'nw-rf-section'
        });
        optionsSection.createDiv({
            text: '补全选项',
            cls: 'nw-rf-section-title'
        });

        const options = [
            { key: 'refillFeatures', label: '补全 features', desc: '重新从 sourceText 提取特征', icon: '🎨' },
            { key: 'refillSamples', label: '补全 samples', desc: '重新从 sourceText 采样（15-30段）', icon: '📝' },
            { key: 'reVectorize', label: '重新向量化', desc: '调用 vectorStore.add()', icon: '🧠' },
        ];

        options.forEach(opt => {
            const isSelected = this.fingerprintRefillOptions[opt.key as keyof FingerprintRefillOptions];
            const row = optionsSection.createDiv({
                cls: 'nw-rf-option-row'
            });

            const checkbox = row.createEl('input', {
                type: 'checkbox',
                cls: 'nw-rf-check',
                attr: {
                    checked: isSelected,
                    disabled: this.isRunning,
                }
            });

            checkbox.addEventListener('change', () => {
                this.fingerprintRefillOptions[opt.key as keyof FingerprintRefillOptions] = checkbox.checked;
                this.render();
            });

            const info = row.createDiv({ cls: 'nw-rf-flex1' });
            info.createDiv({
                text: `${opt.icon} ${opt.label}`,
                cls: 'nw-rf-option-label'
            });
            info.createDiv({
                text: opt.desc,
                cls: 'nw-rf-option-desc'
            });
        });

        if (this.isRunning) {
            const progressSection = contentEl.createDiv({
                cls: 'nw-rf-progress'
            });

            progressSection.createDiv({
                text: this.progressMessage || '重新提取中...',
                cls: 'nw-rf-progress-message'
            });

            const barContainer = progressSection.createDiv({
                cls: 'nw-rf-progress-track'
            });

            this.progressBar = barContainer.createDiv({ cls: 'nw-rf-progress-fill' });
            this.syncProgressBar();

            this.progressText = progressSection.createDiv({
                text: `${this.currentProgress}%`,
                cls: 'nw-rf-progress-pct'
            });
        }

        const btnRow = contentEl.createDiv({
            cls: 'nw-rf-btn-row'
        });

        this.cancelBtn = btnRow.createEl('button', {
            text: this.isRunning ? '关闭（后台继续）' : '取消',
            cls: 'nw-rf-btn',
            attr: { type: 'button' }
        });
        this.cancelBtn.addEventListener('click', () => {
            this.close();
        });

        if (!this.isRunning) {
            const hasOptions = Object.values(this.fingerprintRefillOptions).some(v => v);
            this.startBtn = btnRow.createEl('button', {
                text: '🚀 开始重新提取',
                cls: hasOptions ? 'nw-rf-btn-primary' : 'nw-rf-btn-primary nw-rf-btn-primary--disabled',
                attr: { type: 'button' }
            });
            this.startBtn.addEventListener('click', () => {
                if (!hasOptions) return;
                void this.startFingerprintRefill();
            });
        }
    }

    private renderKnowledgeRefill(contentEl: HTMLElement): void {
        contentEl.createEl('h3', {
            text: `🔄 补全拆解 - 《${this.bookName}》`,
            cls: 'nw-rf-title'
        });

        const modeSection = contentEl.createDiv({
            cls: 'nw-rf-section'
        });
        modeSection.createDiv({
            text: '拆解模式',
            cls: 'nw-rf-section-title'
        });

        this.modeRadios = [];
        const modes: { value: RefillMode; label: string; desc: string }[] = [
            { value: 'missing', label: '补缺失维度', desc: '仅拆解未完成或失败的维度' },
            { value: 'all', label: '全部重跑', desc: '重新拆解所有维度，覆盖已有结果' },
        ];

        modes.forEach(mode => {
            const row = modeSection.createDiv({
                cls: 'nw-rf-mode-row'
            });

            const radio = row.createEl('input', {
                type: 'radio',
                cls: 'nw-rf-radio',
                attr: {
                    name: 'refill-mode',
                    value: mode.value,
                    checked: this.mode === mode.value,
                }
            });
            this.modeRadios!.push(radio);

            radio.addEventListener('change', () => {
                this.mode = mode.value;
                this.updateSelectedDimensions();
                this.render();
            });

            const label = row.createDiv();
            label.createDiv({
                text: mode.label,
                cls: 'nw-rf-option-label'
            });
            label.createDiv({
                text: mode.desc,
                cls: 'nw-rf-option-desc'
            });
        });

        const dimSection = contentEl.createDiv({
            cls: 'nw-rf-dim-section'
        });
        dimSection.createDiv({
            text: '选择维度',
            cls: 'nw-rf-section-title'
        });

        const grid = dimSection.createDiv({
            cls: 'nw-rf-dim-grid'
        });

        this.dimensionCheckboxes = new Map();

        this.activeDimensions.forEach(dim => {
            const isSelected = this.selectedDimensions.has(dim);
            const status = this.dimensionStatus[dim];

            const checkboxEl = grid.createDiv({
                cls: isSelected ? 'nw-rf-dim-card nw-rf-dim-card--selected' : 'nw-rf-dim-card'
            });

            checkboxEl.addEventListener('click', () => {
                if (this.isRunning) return;
                if (isSelected) {
                    this.selectedDimensions.delete(dim);
                } else {
                    this.selectedDimensions.add(dim);
                }
                this.render();
            });

            const checkbox = checkboxEl.createEl('input', {
                type: 'checkbox',
                cls: 'nw-rf-check nw-rf-check--sm',
                attr: {
                    checked: isSelected,
                    disabled: this.isRunning,
                }
            });
            this.dimensionCheckboxes!.set(dim, checkbox);

            const info = checkboxEl.createDiv({ cls: 'nw-rf-flex1' });
            info.createDiv({
                text: `${DIMENSION_ICONS[dim]} ${t(`knowledgebase.dim.${dim}`)}`,
                cls: 'nw-rf-dim-label'
            });

            const statusText = status === 'completed' ? '✓ 已完成' : status === 'failed' ? '✗ 失败' : '○ 缺失';
            info.createDiv({
                text: statusText,
                cls: `nw-rf-dim-status nw-rf-dim-status--${status}`
            });
        });

        const timeSection = contentEl.createDiv({
            cls: 'nw-rf-section nw-rf-section--alt'
        });
        timeSection.createDiv({
            text: `⏱️ 预估时间：${this.formatTime(this.getEstimatedTime())}（每维度约30秒）`,
            cls: 'nw-rf-time-line'
        });
        timeSection.createDiv({
            text: `📋 已选择 ${this.selectedDimensions.size} / ${this.activeDimensions.length} 个维度`,
            cls: 'nw-rf-time-sub'
        });

        if (this.isRunning) {
            const progressSection = contentEl.createDiv({
                cls: 'nw-rf-progress'
            });

            progressSection.createDiv({
                text: this.progressMessage || '拆解中...',
                cls: 'nw-rf-progress-message'
            });

            if (this.currentDimension) {
                progressSection.createDiv({
                    text: `当前：${this.currentDimension}`,
                    cls: 'nw-rf-progress-dim'
                });
            }

            const barContainer = progressSection.createDiv({
                cls: 'nw-rf-progress-track'
            });

            this.progressBar = barContainer.createDiv({ cls: 'nw-rf-progress-fill' });
            this.syncProgressBar();

            this.progressText = progressSection.createDiv({
                text: `${this.currentProgress}%`,
                cls: 'nw-rf-progress-pct'
            });
        }

        const btnRow = contentEl.createDiv({
            cls: 'nw-rf-btn-row'
        });

        this.cancelBtn = btnRow.createEl('button', {
            text: this.isRunning ? '关闭（后台继续）' : '取消',
            cls: this.isRunning ? 'nw-rf-btn nw-rf-btn--dim' : 'nw-rf-btn',
            attr: { type: 'button' }
        });
        this.cancelBtn.addEventListener('click', () => {
            this.close();
        });

        if (!this.isRunning) {
            this.startBtn = btnRow.createEl('button', {
                text: '🚀 开始拆解',
                cls: this.selectedDimensions.size > 0 ? 'nw-rf-btn-primary' : 'nw-rf-btn-primary nw-rf-btn-primary--disabled',
                attr: { type: 'button' }
            });
            this.startBtn.addEventListener('click', () => {
                if (this.selectedDimensions.size === 0) return;
                void this.startDeconstruction();
            });
        }
    }

    private async startDeconstruction(): Promise<void> {
        if (this.mode === 'all') {
            const confirmed = await OperationConfirmModal.confirm(this.app, {
                title: '重新拆解',
                description: '确定要重新拆解所有维度吗？这将覆盖已有的拆解结果。',
                confirmText: '确认拆解',
                cancelText: '取消',
            });
            if (!confirmed) {
                return;
            }
        }

        this.isRunning = true;
        this.currentProgress = 0;
        this.progressMessage = '准备开始拆解...';
        this.render();

        try {
            if (!this.knowledgeBaseManager || !this.bookId || !this.deconstructionScheduler) {
                throw new Error('缺少必要的服务实例');
            }
            const book = await this.knowledgeBaseManager.getBook(this.bookId);
            if (!book) {
                new Notice('❌ 书籍不存在');
                this.isRunning = false;
                this.render();
                return;
            }

            const sourceText = await this.knowledgeBaseManager.getSourceText(this.bookId);
            // 只提交本次实际启用的维度，防止弹窗打开后设置被外部修改
            const dimensions = this.activeDimensions.filter(d => this.selectedDimensions.has(d));

            const unsubscribe = this.deconstructionScheduler.onProgress((progress: BreakdownProgress) => {
                if (progress.bookId !== this.bookId) return;

                this.currentProgress = progress.totalProgress;
                this.progressMessage = progress.message || '拆解中...';
                
                this.currentDimension = progress.currentDimension
                    ? t(`knowledgebase.dim.${progress.currentDimension}`)
                    : '';

                if (this.progressBar) {
                    this.syncProgressBar();
                }
                if (this.progressText) {
                    this.progressText.textContent = `${this.currentProgress}%`;
                }

                if (progress.status === 'completed') {
                    if (this.progressUnsubscribe === unsubscribe) this.progressUnsubscribe = null;
                    unsubscribe();
                    showSuccessNotice(`《${this.bookName}》拆解完成！`);
                    this.isRunning = false;
                    void this.loadDimensionStatus().then(() => this.render());
                } else if (progress.status === 'failed') {
                    if (this.progressUnsubscribe === unsubscribe) this.progressUnsubscribe = null;
                    unsubscribe();
                    showErrorNotice(progress.error || '未知错误', { title: `《${this.bookName}》拆解失败` });
                    this.isRunning = false;
                    void this.loadDimensionStatus().then(() => this.render());
                } else if (progress.status === 'cancelled') {
                    if (this.progressUnsubscribe === unsubscribe) this.progressUnsubscribe = null;
                    unsubscribe();
                    this.isRunning = false;
                    this.render();
                }
            });
            this.progressUnsubscribe = unsubscribe;

            await this.deconstructionScheduler.addTask(this.bookId, sourceText, dimensions);
        } catch (error) {
            log.error('[RefillModal] 拆解失败:', error);
            showErrorNotice(error instanceof Error ? error.message : String(error), { title: '拆解失败' });
            this.isRunning = false;
            this.render();
        }
    }

    private async startFingerprintRefill(): Promise<void> {
        if (!this.fingerprint || !this.fingerprintLibrary || !this.aiEngine) return;

        if (!this.fingerprint.sourceText || this.fingerprint.sourceText.length === 0) {
            new Notice('❌ 指纹缺少 sourceText，无法重新提取');
            return;
        }

        if (!this.embeddingSettings) {
            new Notice('❌ 缺少向量设置，无法重新提取指纹（请从设置页重新打开）');
            return;
        }

        this.isRunning = true;
        this.currentProgress = 0;
        this.progressMessage = '准备重新提取...';
        this.render();

        try {
            const vectorScope: 'global' | 'project' = this.fingerprint.scope === 'template' ? 'global' : this.fingerprint.scope;
            const { provider, vectorStore } = createFingerprintEmbedding(
                this.app,
                vectorScope,
                this.embeddingSettings,
            );
            const extractor = new FingerprintExtractor(this.aiEngine, provider, vectorStore);

            const onProgress = (progress: { phase: string; percent: number; message: string }) => {
                this.currentProgress = progress.percent;
                this.progressMessage = progress.message;
                
                if (this.progressBar) {
                    this.syncProgressBar();
                }
                if (this.progressText) {
                    this.progressText.textContent = `${this.currentProgress}%`;
                }
            };

            const options = {
                refillFeatures: this.fingerprintRefillOptions.refillFeatures,
                refillSamples: this.fingerprintRefillOptions.refillSamples,
                reVectorize: this.fingerprintRefillOptions.reVectorize,
            };

            await this.fingerprintLibrary.refillFingerprint(
                this.fingerprint.id,
                this.fingerprint.scope,
                options,
                this.fingerprint.sourceText,
                extractor,
                vectorStore,
                onProgress
            );

            showSuccessNotice(`指纹「${this.fingerprint.name}」重新提取完成！`);
            this.isRunning = false;
            this.fingerprint = this.fingerprintLibrary.getFingerprint(this.fingerprint.id, this.fingerprint.scope);
            this.render();
        } catch (error) {
            log.error('[RefillModal] 指纹重新提取失败:', error);
            showErrorNotice(error instanceof Error ? error.message : String(error), { title: '重新提取失败' });
            this.isRunning = false;
            this.render();
        }
    }
}