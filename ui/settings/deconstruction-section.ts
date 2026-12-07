/**
 * deconstruction-section.ts — 设置页「拆解引擎」分区
 *
 * 职责：渲染拆解引擎的质量级别、拆解维度、向量增强、LLM 增强与性能配置，
 * 并把改动持久化到 plugin.settings.deconstructionEngine。
 * 来源：`ui/settings-tab.ts` L2348-2653。
 */
import { Setting, Notice, type DropdownComponent } from 'obsidian';
import {
    DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS,
    ALL_BREAKDOWN_DIMENSIONS,
    dimensionLabel,
} from '@/shared/deconstruction-settings';
import { DEFAULT_BOOK_SOURCE_DIR } from '@/shared/book-source';
import type { DeconstructionEngineSettings } from '@/shared/deconstruction-settings';
import { OperationConfirmModal } from '@/ui/components/progress';
import { listCloudLlmModels, filterCloudModels } from '@/shared/model-source';
import { SettingsSection } from './section-base';
import { t } from '@/i18n';

/**
 * DeconstructionSection 类。
 */
export class DeconstructionSection extends SettingsSection {
    /** 异步读盘分区：切回时可能已是旧数据 → 宿主显示统一刷新条 */
    readonly asyncLoad = true;

    private getDeconstructionEngineSettings(): DeconstructionEngineSettings {
        const userDe = this.plugin.settings.deconstructionEngine;
        if (!userDe) {
            this.plugin.settings.deconstructionEngine = { ...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS };
            return this.plugin.settings.deconstructionEngine;
        }
        const merged: DeconstructionEngineSettings = {
            ...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS,
            ...userDe,
            enabledDimensions: Array.isArray(userDe.enabledDimensions) && userDe.enabledDimensions.length > 0
                ? [...userDe.enabledDimensions]
                : [...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS.enabledDimensions],
        };
        this.plugin.settings.deconstructionEngine = merged;
        return merged;
    }

    private async ensureDeconstructionEngineSettingsPersists(update: (s: DeconstructionEngineSettings) => void): Promise<void> {
        const s = this.getDeconstructionEngineSettings();
        update(s);
        this.plugin.settings.deconstructionEngine = s;
        await this.plugin.saveSettings();
    }

    /**
     * 渲染。
     * @param container - 容器元素
     */
    render(container: HTMLElement): void {
        const section = container.createEl('section');
        section.createEl('h3', { text: t('settings.deconstruction.title') });
        section.createEl('p', {
            text: t('settings.deconstruction.intro'),
            cls: 'setting-item-description'
        });

        const cfg = this.getDeconstructionEngineSettings();

        // AR77 缺陷 132/133（根本解法）：参考书籍目录。
        //
        // 「导入书籍」不再从整个 vault 列候选（真实库实测 12,268 条噪声），
        // 只从这个目录（含子目录）列书。用户把要拆解的小说放进该目录即可。
        const sourceCard = section.createDiv({ cls: 'nw-st-dc-card' });
        sourceCard.createEl('h4', {
            text: t('settings.deconstruction.bookSourceTitle'),
            cls: 'nw-st-dc-card-title',
        });
        new Setting(sourceCard)
            .setName(t('settings.deconstruction.bookSourceName'))
            .setDesc(t('settings.deconstruction.bookSourceDesc'))
            .addText(text => {
                text.setPlaceholder(DEFAULT_BOOK_SOURCE_DIR);
                text.setValue(cfg.bookSourceDir ?? DEFAULT_BOOK_SOURCE_DIR);
                text.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.bookSourceDir = value.trim() || DEFAULT_BOOK_SOURCE_DIR;
                    });
                });
            });

        const qualityCard = section.createDiv({
            cls: 'nw-st-dc-card'
        });
        qualityCard.createEl('h4', { text: t('settings.deconstruction.qualityTitle'), cls: 'nw-st-dc-card-title' });

        new Setting(qualityCard)
            .setName(t('settings.deconstruction.qualityLevelName'))
            .setDesc(t('settings.deconstruction.qualityLevelDesc'))
            .addDropdown(dropdown => {
                dropdown.addOption('fast', t('settings.deconstruction.levelFast'));
                dropdown.addOption('standard', t('settings.deconstruction.levelStandard'));
                dropdown.addOption('deep', t('settings.deconstruction.levelDeep'));
                dropdown.setValue(cfg.defaultQualityLevel);
                dropdown.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.defaultQualityLevel = value as DeconstructionEngineSettings['defaultQualityLevel'];
                    });
                });
            });

        new Setting(qualityCard)
            .setName(t('settings.deconstruction.autoUpgradeName'))
            .setDesc(t('settings.deconstruction.autoUpgradeDesc'))
            .addToggle(toggle => {
                toggle.setValue(cfg.enableAutoUpgrade);
                toggle.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.enableAutoUpgrade = value;
                    });
                });
            });

        const dimCard = section.createDiv({
            cls: 'nw-st-dc-card'
        });
        dimCard.createEl('h4', { text: t('settings.deconstruction.dimensionTitle'), cls: 'nw-st-dc-card-title' });
        dimCard.createDiv({
            text: t('settings.deconstruction.dimensionNote'),
            cls: 'nw-st-dc-note'
        });

        const dimList = dimCard.createDiv({ cls: 'nw-st-dc-dim-grid' });
        const dimSet = new Set(cfg.enabledDimensions);
        const DIMENSION_DESC_KEYS: Record<string, string> = {
            style: 'settings.deconstruction.dimensionDescStyle',
            rhythm: 'settings.deconstruction.dimensionDescRhythm',
            technique: 'settings.deconstruction.dimensionDescTechnique',
            structure: 'settings.deconstruction.dimensionDescStructure',
            character: 'settings.deconstruction.dimensionDescCharacter',
            foreshadow: 'settings.deconstruction.dimensionDescForeshadow',
            commercial: 'settings.deconstruction.dimensionDescCommercial',
            readability: 'settings.deconstruction.dimensionDescReadability',
        };
        ALL_BREAKDOWN_DIMENSIONS.forEach(dim => {
            const descKey = DIMENSION_DESC_KEYS[dim];
            const item = new Setting(dimList)
                .setName(dimensionLabel(dim))
                .setDesc(descKey ? t(descKey) : '')
                .addToggle(toggle => {
                    toggle.setValue(dimSet.has(dim));
                    toggle.onChange(async (value) => {
                        await this.ensureDeconstructionEngineSettingsPersists(s => {
                            const set = new Set(s.enabledDimensions);
                            if (value) set.add(dim);
                            else set.delete(dim);
                            s.enabledDimensions = ALL_BREAKDOWN_DIMENSIONS.filter(d => set.has(d));
                            if (dim === 'commercial') s.includeCommercial = value;
                            if (dim === 'readability') s.includeReadability = value;
                        });
                    });
                });
            item.settingEl.addClass('nw-settings-inline-item');
        });

        new Setting(dimCard)
            .setName(t('settings.deconstruction.includeCommercialName'))
            .setDesc(t('settings.deconstruction.includeCommercialDesc'))
            .addToggle(toggle => {
                toggle.setValue(cfg.includeCommercial);
                toggle.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.includeCommercial = value;
                    });
                });
            });

        new Setting(dimCard)
            .setName(t('settings.deconstruction.includeReadabilityName'))
            .setDesc(t('settings.deconstruction.includeReadabilityDesc'))
            .addToggle(toggle => {
                toggle.setValue(cfg.includeReadability);
                toggle.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.includeReadability = value;
                    });
                });
            });

        const vectorCard = section.createDiv({
            cls: 'nw-st-dc-card'
        });
        vectorCard.createEl('h4', { text: t('settings.deconstruction.vectorTitle'), cls: 'nw-st-dc-card-title' });

        new Setting(vectorCard)
            .setName(t('settings.deconstruction.vectorEnabledName'))
            .setDesc(t('settings.deconstruction.vectorEnabledDesc'))
            .addToggle(toggle => {
                toggle.setValue(cfg.vectorEnabled);
                toggle.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.vectorEnabled = value;
                    });
                });
            });

        new Setting(vectorCard)
            .setName(t('settings.deconstruction.vectorModelName'))
            .setDesc(t('settings.deconstruction.vectorModelDesc'))
            .addText(text => {
                text.setValue(cfg.vectorModel);
                text.setPlaceholder('bge-m3');
                text.onChange(async (value) => {
                    const trimmed = value.trim();
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.vectorModel = trimmed;
                    });
                });
            });

        new Setting(vectorCard)
            .setName(t('settings.deconstruction.vectorCacheName'))
            .setDesc(t('settings.deconstruction.vectorCacheDesc', { count: cfg.vectorCacheSize }))
            .addSlider(slider => {
                slider.setLimits(100, 50000, 100);
                slider.setValue(cfg.vectorCacheSize);
                slider.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.vectorCacheSize = value;
                    });
                    const descEl = slider.sliderEl.closest('.setting-item')?.querySelector('.setting-item-description');
                    if (descEl) descEl.textContent = t('settings.deconstruction.vectorCacheDesc', { count: value });
                });
            });

        new Setting(vectorCard)
            .setName(t('settings.deconstruction.vectorBatchName'))
            .setDesc(t('settings.deconstruction.vectorBatchDesc', { count: cfg.vectorBatchSize }))
            .addSlider(slider => {
                slider.setLimits(1, 256, 1);
                slider.setValue(cfg.vectorBatchSize);
                slider.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.vectorBatchSize = value;
                    });
                    const descEl = slider.sliderEl.closest('.setting-item')?.querySelector('.setting-item-description');
                    if (descEl) descEl.textContent = t('settings.deconstruction.vectorBatchDesc', { count: value });
                });
            });

        const llmCard = section.createDiv({
            cls: 'nw-st-dc-card'
        });
        llmCard.createEl('h4', {
            text: t('settings.deconstruction.llmTitle'),
            cls: 'nw-st-dc-card-title'
        });
        llmCard.createDiv({
            text: t('settings.deconstruction.llmWarning'),
            cls: 'nw-st-dc-note nw-st-dc-note--warning'
        });

        new Setting(llmCard)
            .setName(t('settings.deconstruction.llmEnabledName'))
            .setDesc(t('settings.deconstruction.llmEnabledDesc'))
            .addToggle(toggle => {
                toggle.setValue(cfg.llmEnabled);
                toggle.onChange(async (value) => {
                    if (value) {
                        const currentModel = this.getDeconstructionEngineSettings().llmModel;
                        const cloudModels = listCloudLlmModels(this.plugin.settings);
                        if (!currentModel || !cloudModels.some(option => option.model === currentModel)) {
                            new Notice(t('settings.deconstruction.llmNeedCloudModel'), 6000);
                            toggle.setValue(false);
                            return;
                        }
                    }
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.llmEnabled = value;
                    });
                });
            });

        const cloudModels = listCloudLlmModels(this.plugin.settings);
        const currentModelIsCloud = cloudModels.some(option => option.model === cfg.llmModel);
        let modelKeyword = '';
        let modelDropdown: DropdownComponent | null = null;
        const renderModelOptions = (): void => {
            if (!modelDropdown) return;
            const selectEl = modelDropdown.selectEl;
            selectEl.empty();
            selectEl.createEl('option', { value: '', text: t('settings.deconstruction.llmModelNone') });
            const filtered = filterCloudModels(cloudModels, modelKeyword);
            const selected = this.getDeconstructionEngineSettings().llmModel;
            if (selected && !filtered.some(option => option.model === selected)
                && cloudModels.some(option => option.model === selected)) {
                // 搜索把当前选择过滤掉时仍保留它，避免下拉视觉上「丢了选择」
                const currentGroup = selectEl.createEl('optgroup', {
                    attr: { label: t('settings.deconstruction.llmModelCurrentGroup') },
                });
                currentGroup.createEl('option', { value: selected, text: selected });
            }
            const byProvider = new Map<string, typeof filtered>();
            for (const option of filtered) {
                const list = byProvider.get(option.providerName) ?? [];
                list.push(option);
                byProvider.set(option.providerName, list);
            }
            for (const [providerName, options] of byProvider) {
                const group = selectEl.createEl('optgroup', { attr: { label: providerName } });
                for (const option of options) {
                    group.createEl('option', { value: option.model, text: option.model });
                }
            }
            if (filtered.length === 0 && modelKeyword) {
                selectEl.createEl('option', {
                    value: '',
                    text: t('settings.deconstruction.llmModelNoMatch'),
                    attr: { disabled: 'true' },
                });
            }
            modelDropdown.setValue(currentModelIsCloud ? selected : '');
        };

        new Setting(llmCard)
            .setName(t('settings.deconstruction.llmModelSearchName'))
            .setDesc(t('settings.deconstruction.llmModelSearchDesc'))
            .addText(text => text
                .setPlaceholder(t('settings.deconstruction.llmModelSearchPlaceholder'))
                .onChange(value => {
                    modelKeyword = value;
                    renderModelOptions();
                }));

        new Setting(llmCard)
            .setName(t('settings.deconstruction.llmModelName'))
            .setDesc(t('settings.deconstruction.llmModelDesc'))
            .addDropdown(dropdown => {
                modelDropdown = dropdown;
                renderModelOptions();
                dropdown.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.llmModel = value;
                        // AR77 缺陷 154：同时记下供应商 id。
                        // 同一模型名可能在多家供应商下都有（deepseek-flash 实测有 4 家），
                        // 只存模型名会让解析永远命中第一个，用户在下拉里的选择被丢掉。
                        s.llmProviderId = value
                            ? cloudModels.find(option => option.model === value)?.providerId
                            : undefined;
                        // 清空模型 = 停止 LLM 增强，避免「开关开着但永远不跑」
                        if (!value) s.llmEnabled = false;
                    });
                    this.refresh();
                });
            });

        if (cfg.llmModel && !currentModelIsCloud) {
            llmCard.createDiv({
                cls: 'nw-st-dc-note nw-st-dc-note--warning',
                text: t('settings.deconstruction.llmModelInvalid', { model: cfg.llmModel }),
            });
        } else if (cfg.llmEnabled && !cfg.llmModel) {
            llmCard.createDiv({
                cls: 'nw-st-dc-note nw-st-dc-note--warning',
                text: t('settings.deconstruction.llmEnabledNoModel'),
            });
        }
        if (cloudModels.length === 0) {
            llmCard.createDiv({
                cls: 'nw-st-dc-note',
                text: t('settings.deconstruction.llmNoCloudModels'),
            });
        }

        new Setting(llmCard)
            .setName(t('settings.deconstruction.llmTestName'))
            .setDesc(t('settings.deconstruction.llmTestDesc'))
            .addButton(button => button
                .setButtonText(t('settings.deconstruction.llmTestBtn'))
                .onClick(async () => {
                    const selected = this.getDeconstructionEngineSettings().llmModel;
                    const option = listCloudLlmModels(this.plugin.settings)
                        .find(item => item.model === selected);
                    if (!option) {
                        new Notice(t('settings.deconstruction.llmNeedCloudModel'), 6000);
                        return;
                    }
                    button.setDisabled(true);
                    button.setButtonText(t('settings.deconstruction.llmTesting'));
                    try {
                        const response = await this.plugin.aiEngine.callAI(
                            'You are a JSON API. Reply with JSON only; no Markdown, no explanations.',
                            'Return JSON: {"ok":true,"feature":"llm-enhance-test"}',
                            option.model,
                            0.1,
                            128,
                            {
                                endpoint: option.endpoint,
                                apiKey: option.apiKey,
                                disableFallback: true,
                                bypassCache: true,
                            },
                        );
                        if (response.error) throw new Error(response.error);
                        const text = String(response.content || '').trim();
                        const jsonText = text.match(/\{[\s\S]*\}/)?.[0];
                        if (!jsonText) throw new Error(t('settings.deconstruction.llmTestNotJson'));
                        JSON.parse(jsonText);
                        new Notice(t('settings.deconstruction.llmTestSuccess', { model: option.model }), 6000);
                    } catch (error) {
                        new Notice(t('settings.deconstruction.llmTestFailed', {
                            error: error instanceof Error ? error.message : String(error),
                        }), 10000);
                    } finally {
                        button.setDisabled(false);
                        button.setButtonText(t('settings.deconstruction.llmTestBtn'));
                    }
                }));

        // ── 朱雀人味检测（2026-11-25）──
        // 为什么单独一张卡：它是唯一直接测「人味」的判据，
        // 其余 8 个维度都是句长/标点/词表这类代理指标（相关性弱，长句 r=0.150）。
        const zhuqueCard = section.createDiv({ cls: 'nw-st-dc-card' });
        zhuqueCard.createEl('h4', {
            text: t('settings.deconstruction.zhuqueTitle'),
            cls: 'nw-st-dc-card-title',
        });
        zhuqueCard.createDiv({
            text: t('settings.deconstruction.zhuqueNote'),
            cls: 'nw-st-dc-note',
        });

        new Setting(zhuqueCard)
            .setName(t('settings.deconstruction.zhuqueEnabledName'))
            .setDesc(t('settings.deconstruction.zhuqueEnabledDesc'))
            .addToggle(toggle => {
                toggle.setValue(cfg.includeZhuque);
                toggle.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.includeZhuque = value;
                    });
                });
            });

        new Setting(zhuqueCard)
            .setName(t('settings.deconstruction.zhuqueKeyName'))
            .setDesc(t('settings.deconstruction.zhuqueKeyDesc'))
            .addText(text => {
                text.setValue(this.plugin.settings.makersModelsKey || '');
                text.setPlaceholder(t('settings.deconstruction.zhuqueKeyPlaceholder'));
                // 密码型输入：避免肩窥。加密存储由 settings-service 统一处理。
                text.inputEl.type = 'password';
                text.onChange(async (value) => {
                    this.plugin.settings.makersModelsKey = value.trim();
                    await this.plugin.saveSettings();
                });
            });

        new Setting(zhuqueCard)
            .setName(t('settings.deconstruction.zhuqueMaxCharsName'))
            .setDesc(t('settings.deconstruction.zhuqueMaxCharsDesc', { count: cfg.zhuqueMaxChars.toLocaleString() }))
            .addText(text => {
                text.setValue(String(cfg.zhuqueMaxChars));
                text.onChange(async (value) => {
                    const n = Number(value.trim());
                    if (!Number.isFinite(n) || n < 1000) {
                        new Notice(t('settings.deconstruction.zhuqueMaxCharsInvalid'));
                        text.setValue(String(cfg.zhuqueMaxChars));
                        return;
                    }
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.zhuqueMaxChars = Math.min(200_000, Math.round(n));
                    });
                });
            });

        const perfCard = section.createDiv({
            cls: 'nw-st-dc-card'
        });
        perfCard.createEl('h4', { text: t('settings.deconstruction.perfTitle'), cls: 'nw-st-dc-card-title' });

        new Setting(perfCard)
            .setName(t('settings.deconstruction.maxConcurrencyName'))
            .setDesc(t('settings.deconstruction.maxConcurrencyDesc', { count: cfg.maxConcurrency }))
            .addSlider(slider => {
                slider.setLimits(1, 8, 1);
                slider.setValue(cfg.maxConcurrency);
                slider.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.maxConcurrency = value;
                    });
                    const descEl = slider.sliderEl.closest('.setting-item')?.querySelector('.setting-item-description');
                    if (descEl) descEl.textContent = t('settings.deconstruction.maxConcurrencyDesc', { count: value });
                });
            });

        new Setting(perfCard)
            .setName(t('settings.deconstruction.sampleModeName'))
            .setDesc(t('settings.deconstruction.sampleModeDesc'))
            .addToggle(toggle => {
                toggle.setValue(cfg.sampleMode === true);
                toggle.onChange(async (value) => {
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.sampleMode = value;
                    });
                });
            });

        new Setting(perfCard)
            .setName(t('settings.deconstruction.sampleLimitName'))
            .setDesc(t('settings.deconstruction.sampleLimitDesc', { count: cfg.textSampleLimit.toLocaleString() }))
            .addText(text => {
                text.setValue(String(cfg.textSampleLimit));
                text.setPlaceholder('100000');
                text.inputEl.type = 'number';
                text.onChange(async (value) => {
                    const n = parseInt(value, 10);
                    if (!Number.isFinite(n) || n <= 0) {
                        new Notice(t('settings.deconstruction.sampleLimitInvalid'));
                        text.setValue(String(cfg.textSampleLimit));
                        return;
                    }
                    await this.ensureDeconstructionEngineSettingsPersists(s => {
                        s.textSampleLimit = n;
                    });
                });
            });

        const resetRow = section.createDiv({ cls: 'nw-st-dc-reset-row' });
        const resetBtn = resetRow.createEl('button', {
            text: t('settings.deconstruction.resetBtn'),
            cls: 'nw-st-dc-reset-btn',
            attr: { type: 'button', title: t('settings.deconstruction.resetTitleAttr') }
        });
        resetBtn.addEventListener('click', () => { void (async () => {
            const confirmed = await OperationConfirmModal.confirm(this.app, {
                title: t('settings.deconstruction.resetConfirmTitle'),
                description: t('settings.deconstruction.resetConfirmDesc'),
                warning: t('settings.deconstruction.resetConfirmWarning'),
                confirmText: t('settings.deconstruction.resetConfirmOk'),
                cancelText: t('common.cancel'),
            });
            if (!confirmed) return;
            this.plugin.settings.deconstructionEngine = { ...DEFAULT_DECONSTRUCTION_ENGINE_SETTINGS };
            await this.plugin.saveSettings();
            this.refresh();
            new Notice(t('settings.deconstruction.resetNotice'));
        })(); });
    }
}
