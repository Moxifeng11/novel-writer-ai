import { App, Modal, Notice, TFile } from 'obsidian';
import NovelWriterPlugin from '@/main';
import { collectVolumeDirs, SUBDIR_WORLD_ARCH } from '@/shared/paths';
import { parseVolumeNumberFromText } from '@/shared/mode-content';
import { generateCrossVolumeSnapshot } from '@/engine/cross-volume-snapshot-service';


/**
 * CrossVolumeStateModal 类。
 */
export class CrossVolumeStateModal extends Modal {
    private plugin: NovelWriterPlugin;
    /** 运行态：生成中禁用重复触发 */
    private running = false;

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
        contentEl.createEl('h2', { text: '🔄 跨卷状态继承' });

        const projectSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });

        const populateProjects = async () => {
            const projects: string[] = [];
            for (const f of this.app.vault.getFiles()) {
                if (f.path.includes(`/${SUBDIR_WORLD_ARCH}/`) && !f.path.startsWith(this.app.vault.configDir) && !f.path.startsWith('元文件')) {
                    const r = projectIdFromPath(f.path);
                    if (!projects.includes(r)) projects.push(r);
                }
            }

            if (!projects.length) {
                contentEl.createEl('p', { text: '❌ 未找到项目' });
                return;
            }

            projects.forEach(project => {
                projectSelect.createEl('option', { value: project, text: `📁 ${project}` });
            });

            const volSelect = contentEl.createEl('select', { cls: 'nw-select novel-writer-select' });
            projectSelect.onchange = () => this.populateVolumes(projectSelect.value, volSelect);

            const generateButton = contentEl.createEl('button', { text: '生成状态快照', cls: 'nw-btn nw-btn-primary novel-writer-primary-button' });
            generateButton.onclick = async () => {
                const project = projectSelect.value;
                const volName = volSelect.value;
                if (!project || !volName) {
                    new Notice('❌ 请选择项目和卷', 5000);
                    return;
                }
                await this.generateSnapshot(project, volName);
            };

            // 与工作台/项目页保持一致：优先当前项目，避免默认落到列表第一个
            const active = this.plugin.getActiveProject();
            const preferred = active && projects.includes(active) ? active : projects[0];
            await this.populateVolumes(preferred, volSelect);
        };

        void populateProjects();
    }

    private async populateVolumes(project: string, volSelect: HTMLSelectElement): Promise<void> {
        volSelect.empty();
        // v4.0：正文位于 03-大纲与章节/正文/第N卷/，步骤结果位于 步骤结果/第N卷/
        // 项目名可能含正则元字符，走 shared/paths 的安全实现；排序按卷号数字（第10卷在最后）
        const volDirs = collectVolumeDirs(this.app.vault.getFiles().map(f => f.path), project)
            .sort((a, b) => parseVolumeNumberFromText(a) - parseVolumeNumberFromText(b));
        if (!volDirs.length) {
            volSelect.createEl('option', { value: '', text: '❌ 未找到卷目录' });
            return;
        }
        volDirs.forEach(vol => {
            volSelect.createEl('option', { value: vol, text: `📖 ${vol}` });
        });
    }

    private async generateSnapshot(project: string, volName: string): Promise<void> {
        // 2026-12-04 消除双实现：聚合逻辑走 engine/cross-volume-snapshot-service（与 Agent 同源）。
        // 成功后的「打开快照文件」仍留在 UI（界面职责）。
        this.running = true;
        try {
            const result = await generateCrossVolumeSnapshot({ app: this.app }, project, volName);
            if (!result.ok) {
                const err = String(result.error || '');
                if (err === 'invalid-volume') {
                    new Notice(`❌ 卷名「${volName}」无法解析出卷号`, 6000);
                } else {
                    new Notice(`❌ 状态快照生成失败：${err || '未知原因'}`, 8000);
                }
                return;
            }
            new Notice(`✅ ${volName} 状态快照已生成`, 8000);
            if (result.path) {
                const sf = this.app.vault.getAbstractFileByPath(result.path);
                if (sf instanceof TFile) await this.plugin.safeOpenFile(sf);
            }
            this.close();
        } finally {
            this.running = false;
        }
    }

    /**
     * onClose 方法。
     */
    onClose(): void {
        const { contentEl } = this;
        contentEl.empty();
    }
}
import { projectIdFromPath } from '@/shared/paths';
