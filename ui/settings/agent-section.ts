/**
 * agent-section.ts — Agent 对话设置（内置 Harness 单后端）
 *
 * 已移除外部 dsh 后端：插件只运行内置 Harness，零外部依赖。
 */

import { Setting } from 'obsidian';
import { t } from '@/i18n';
import { SettingsSection } from './section-base';

/**
 * AgentBackendSection 类。
 */
export class AgentBackendSection extends SettingsSection {
    /**
     * 渲染。
     * @param container - 容器元素
     */
    render(container: HTMLElement): void {
        const section = container.createEl('section');
        section.createEl('h3', { text: t('settings.agent.title') });
        section.createEl('p', {
            text: t('settings.agent.intro'),
            cls: 'nw-u-c-text-muted nw-u-fs-13px nw-u-marginbottom-16px',
        });

        // 2026-12-03（参考 ZCode 设置面板）：先给「当前状态」再给开关——
        // 旧版只有一个下拉，用户不知道 Agent 现在用什么模型、能干什么。
        const status = section.createDiv({ cls: 'nw-agent-status-card' });
        status.createDiv({ cls: 'nw-agent-status-title', text: t('settings.agent.statusTitle') });
        const providerId = this.plugin.getCurrentProviderId?.() || '';
        const providerName = this.plugin.getAllProviders?.().find(p => p.id === providerId)?.name
            || providerId
            || '—';
        const rows: Array<[string, string]> = [
            [t('settings.agent.statusProvider'), providerName],
            [t('settings.agent.statusApproval'),
                this.plugin.settings.agentWriteApproval === 'allow'
                    ? t('settings.agent.optionAllow')
                    : t('settings.agent.optionAsk')],
            [t('settings.agent.statusTools'), t('settings.agent.statusToolsValue')],
            [t('settings.agent.statusReadOnly'),
                this.plugin.settings.readOnlyMode === true
                    ? t('settings.agent.statusReadOnlyOn')
                    : t('settings.agent.statusReadOnlyOff')],
        ];
        for (const [label, value] of rows) {
            const row = status.createDiv({ cls: 'nw-agent-status-row' });
            row.createSpan({ cls: 'nw-agent-status-label', text: label });
            row.createSpan({ cls: 'nw-agent-status-value', text: value });
        }

        new Setting(section)
            .setName(t('settings.agent.writeApprovalName'))
            .setDesc(t('settings.agent.writeApprovalDesc'))
            .addDropdown(dropdown => dropdown
                .addOption('ask', t('settings.agent.optionAsk'))
                .addOption('allow', t('settings.agent.optionAllow'))
                .setValue(this.plugin.settings.agentWriteApproval === 'allow' ? 'allow' : 'ask')
                .onChange(async (value) => {
                    this.plugin.settings.agentWriteApproval = value === 'allow' ? 'allow' : 'ask';
                    await this.plugin.saveSettings();
                    this.refresh();
                }));

        // 单轮最大工具调用次数：跑长流程（11 步逐章推进）时需要足够额度，
        // 太小会让 Agent 在走到一半时被迫停下。
        new Setting(section)
            .setName(t('settings.agent.maxStepsName'))
            .setDesc(t('settings.agent.maxStepsDesc'))
            .addSlider(slider => slider
                .setLimits(4, 40, 1)
                .setValue(this.plugin.settings.agentMaxSteps ?? 16)
                .onChange(async (value) => {
                    this.plugin.settings.agentMaxSteps = value;
                    await this.plugin.saveSettings();
                }));

        // 能力说明：把「Agent 现在能操作什么」摆出来，而不是让用户去试。
        const caps = section.createDiv({ cls: 'nw-agent-caps' });
        caps.createDiv({ cls: 'nw-agent-status-title', text: t('settings.agent.capsTitle') });
        for (const key of ['capsProjects', 'capsSteps', 'capsFiles', 'capsCommands'] as const) {
            caps.createDiv({ cls: 'nw-agent-cap-row', text: t(`settings.agent.${key}`) });
        }
    }
}
