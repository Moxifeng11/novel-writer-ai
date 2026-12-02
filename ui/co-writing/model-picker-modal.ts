/**
 * model-picker-modal.ts — 协同写作「渠道 → 模型」选择弹层（2026-12-02）
 *
 * 用户反馈：控制台原来只能在「本地 / DeepSeek 官网」之间二态切换，
 * 已接入的多渠道多模型用不上。这里改成两级选择：先选渠道，再选该渠道下的模型。
 *
 * 选择结果通过 `onPick` 回调交给调用方写设置——弹层本身不碰 settings，
 * 保持与 `model-picker.ts` 纯逻辑同样的可测边界。
 */
import { App, Modal } from 'obsidian';
import { t } from '@/i18n';
import {
    buildPickerChannels,
    resolvePickerSelection,
    type PickerProvider,
    type PickerSettings,
} from './model-picker';

/** 弹层回调。 */
export interface ModelPickerCallbacks {
    /** 选中某渠道的某模型后回调（channelId 为空表示用户取消） */
    onPick: (channelId: string, model: string, isLocal: boolean) => void;
}

/**
 * 渠道 + 模型选择弹层。
 */
export class ModelPickerModal extends Modal {
    private readonly providers: PickerProvider[];
    private readonly settings: PickerSettings;
    private readonly callbacks: ModelPickerCallbacks;
    private activeChannelId: string;

    /**
     * @param app - Obsidian 应用
     * @param providers - `plugin.getAllProviders()` 结果
     * @param settings - 当前协同写作模型设置
     * @param callbacks - 选中回调
     */
    constructor(
        app: App,
        providers: PickerProvider[],
        settings: PickerSettings,
        callbacks: ModelPickerCallbacks,
    ) {
        super(app);
        this.providers = providers;
        this.settings = settings;
        this.callbacks = callbacks;
        this.activeChannelId = resolvePickerSelection(settings).providerId;
    }

    /** 渲染弹层。 */
    onOpen(): void {
        this.modalEl.addClass('nw-scope', 'nw-modal', 'nw-model-picker-modal');
        this.titleEl.setText(t('cowrite.panel.modelPicker.title'));
        this.render();
    }

    /** 清理。 */
    onClose(): void {
        this.contentEl.empty();
    }

    /** 重绘：渠道列表常驻，右侧显示当前渠道的模型。 */
    private render(): void {
        const { contentEl } = this;
        contentEl.empty();

        const channels = buildPickerChannels(this.providers);
        if (channels.length === 0) {
            contentEl.createDiv({
                cls: 'nw-model-picker-empty',
                text: t('cowrite.panel.modelPicker.noChannels'),
            });
            return;
        }

        // 未指定渠道时默认落在第一个（本地优先、其次云端）
        if (!this.activeChannelId || !channels.some((c) => c.id === this.activeChannelId)) {
            this.activeChannelId = channels[0].id;
        }

        const wrap = contentEl.createDiv({ cls: 'nw-model-picker' });

        const channelCol = wrap.createDiv({ cls: 'nw-model-picker-channels' });
        channelCol.createDiv({
            cls: 'nw-model-picker-heading',
            text: t('cowrite.panel.modelPicker.channelHeading'),
        });
        for (const ch of channels) {
            const row = channelCol.createDiv({
                cls: `nw-model-picker-channel${ch.id === this.activeChannelId ? ' is-active' : ''}`,
                attr: { role: 'button', tabindex: '0' },
            });
            row.createSpan({ cls: 'nw-model-picker-channel-name', text: ch.name });
            if (ch.isLocal) {
                row.createSpan({
                    cls: 'nw-model-picker-badge',
                    text: t('cowrite.panel.modelPicker.localBadge'),
                });
            }
            row.addEventListener('click', () => {
                this.activeChannelId = ch.id;
                this.render();
            });
            row.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    this.activeChannelId = ch.id;
                    this.render();
                }
            });
        }

        const modelCol = wrap.createDiv({ cls: 'nw-model-picker-models' });
        const active = channels.find((c) => c.id === this.activeChannelId) ?? channels[0];
        modelCol.createDiv({
            cls: 'nw-model-picker-heading',
            text: t('cowrite.panel.modelPicker.modelHeading', { channel: active.name }),
        });

        const selection = resolvePickerSelection(this.settings);
        const currentModel = selection.providerId === active.id ? selection.model : '';

        for (const model of active.models) {
            const row = modelCol.createDiv({
                cls: `nw-model-picker-model${model === currentModel ? ' is-active' : ''}`,
                attr: { role: 'button', tabindex: '0' },
            });
            row.createSpan({ text: model });
            row.addEventListener('click', () => this.pick(active.id, model, active.isLocal));
            row.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    this.pick(active.id, model, active.isLocal);
                }
            });
        }

        // 「跟随渠道默认」：清空模型名，让引擎回退到渠道的 defaultModel
        const defaultRow = modelCol.createDiv({
            cls: `nw-model-picker-model${currentModel === '' ? ' is-active' : ''}`,
            attr: { role: 'button', tabindex: '0' },
        });
        defaultRow.createSpan({ text: t('cowrite.panel.modelPicker.useChannelDefault') });
        defaultRow.addEventListener('click', () => this.pick(active.id, '', active.isLocal));
        defaultRow.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                this.pick(active.id, '', active.isLocal);
            }
        });
    }

    /**
     * 提交选择并关闭。
     *
     * @param channelId - 渠道 ID
     * @param model - 模型名（空串表示跟随渠道默认）
     * @param isLocal - 是否本地渠道
     */
    private pick(channelId: string, model: string, isLocal: boolean): void {
        this.callbacks.onPick(channelId, model, isLocal);
        this.close();
    }
}
