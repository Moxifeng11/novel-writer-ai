/**
 * project-rename-service.ts — 项目目录重命名与引用迁移
 *
 * 只改目录不够：`.project`、世界观 frontmatter、写作配置、插件偏好文件
 * 都以项目名为键。这里把这些迁移收口，失败时返回 warnings，不假装全部成功。
 */
import { App, TFolder } from 'obsidian';
import { pjProjectMeta, pjWorldview } from '@/shared/paths';
import { projectDisplayName } from '@/domains/kernel/project-locator';
import { isSafeProjectFolderName } from '@/shared/project-name';
import { MODE_LIBRARY_ROOT_LIST } from '@/shared/creation-mode';
import { NON_PROJECT_ROOTS } from '@/shared/project-catalog';
import { writeVaultText } from '@/shared/file-system-port';
import { withWriteLock } from '@/shared/write-lock';
import { ProjectScopedStateService, type ProjectScopedStateDeps, type ProjectScopedStateReport } from './project-scoped-state-service';

/**
 * ProjectRenameResult 类型定义。
 */
export interface ProjectRenameResult {
    success: boolean;
    oldProject: string;
    newProject: string;
    warnings: string[];
    /** 外部 scoped state 迁移报告（版本/偏好/会话/localStorage/设置） */
    state?: ProjectScopedStateReport;
    /** 版本索引等关键状态是否完整迁移 */
    stateComplete?: boolean;
}

/**
 * ProjectRenameService 类。
 */
export class ProjectRenameService {
    constructor(
        private readonly app: App,
        private readonly scopedDeps: ProjectScopedStateDeps = {},
    ) {}

    /**
     * rename 方法。
     * @param oldProject - 旧项目
     * @param newName - 新名称
      * @returns ProjectRenameResult 实例
     */
    async rename(oldProject: string, newName: string): Promise<ProjectRenameResult> {
        const warnings: string[] = [];
        // 防御：项目名兜底曾可能取到「长篇小说」这类库根；重命名库根会波及全部项目。
        const oldSegments = String(oldProject || '').split('/').filter(Boolean);
        if (oldSegments.length === 1
            && (MODE_LIBRARY_ROOT_LIST.includes(oldSegments[0]) || NON_PROJECT_ROOTS.has(oldSegments[0]))) {
            throw new Error(`拒绝重命名模式库/非项目根目录：${oldProject}`);
        }
        const safeName = String(newName || '').trim();
        if (!isSafeProjectFolderName(safeName)) {
            throw new Error(`项目名称不合法：${JSON.stringify(newName)}`);
        }
        const parent = oldProject.includes('/')
            ? oldProject.slice(0, oldProject.lastIndexOf('/'))
            : '';
        const displayName = projectDisplayName(oldProject);
        if (safeName === displayName) {
            return { success: true, oldProject, newProject: oldProject, warnings };
        }
        const newProject = parent ? `${parent}/${safeName}` : safeName;
        const folder = this.app.vault.getAbstractFileByPath(oldProject);
        if (!(folder instanceof TFolder)) {
            throw new Error('未找到当前项目文件夹，无法重命名');
        }
        if (this.app.vault.getAbstractFileByPath(newProject)) {
            throw new Error(`文件夹「${newName}」已存在，请换一个名称`);
        }

        // 先把该项目的写队列（指纹库等）冲刷掉，否则改名后队列仍按旧路径 mkdir 重建旧目录。
        try {
            await this.scopedDeps.beforeDirectoryChange?.(oldProject, newProject);
        } catch { // silent-ok: 收尾失败不阻断改名，迁移服务仍会清理/告警
        }
        await this.app.fileManager.renameFile(folder, newProject);

        await this.safeStep(warnings, '更新 .project 标题', () => this.syncProjectMeta(newProject, newName));
        await this.safeStep(warnings, '更新世界观项目名称', () => this.syncWorldview(newProject, newName));
        await this.safeStep(warnings, '更新写作配置项目名', () => this.syncWritingProfile(newProject, newName));

        // 版本索引/回滚历史/偏好/风格/localStorage/Agent 会话/最近打开时间统一迁移
        const state = await new ProjectScopedStateService(this.app, this.scopedDeps).migrate(oldProject, newProject);
        warnings.push(...state.warnings, ...state.criticalFailures);
        return {
            success: true,
            oldProject,
            newProject,
            warnings,
            state,
            stateComplete: state.criticalFailures.length === 0,
        };
    }

    private async safeStep(warnings: string[], label: string, step: () => Promise<void>): Promise<void> {
        try {
            await step();
        } catch (error) {
            warnings.push(`${label}失败：${error instanceof Error ? error.message : String(error)}`);
        }
    }

    private async syncProjectMeta(project: string, name: string): Promise<void> {
        const path = pjProjectMeta(project);
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(path))) return;
        // D3-14：读—替换—写与结构切换/世界观生成共用同一路径锁
        await withWriteLock(path, async () => {
            const content = await adapter.read(path);
            // 用函数替换，避免书名里的 $&/$' 被当成替换模式
            const updated = content.replace(/^#\s+.+$/m, () => `# ${name}`);
            // P1-5（v4.27）：项目内 .md 走 vault 索引写入，adapter.write 不触发 modify 事件，
            // metadataCache 仍是旧 frontmatter，后续 processFrontmatter 会用旧值覆盖改名结果。
            if (updated !== content) await writeVaultText(this.app, path, updated);
        });
    }

    private async syncWorldview(project: string, name: string): Promise<void> {
        const path = pjWorldview(project);
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(path))) return;
        await withWriteLock(path, async () => {
            const content = await adapter.read(path);
            const line = `项目名称: ${name}`;
            // 用函数替换：名称可能含 `$&`/`$'` 等字符，直接传替换串会被展开成匹配片段
            const updated = /^项目名称:\s*.*$/m.test(content)
                ? content.replace(/^项目名称:\s*.*$/m, () => line)
                : content.replace(/^---\s*$/m, () => `---\n${line}`);
            if (updated !== content) await writeVaultText(this.app, path, updated);
        });
    }

    private async syncWritingProfile(project: string, name: string): Promise<void> {
        const path = `${project}/写作配置.md`;
        const adapter = this.app.vault.adapter;
        if (!(await adapter.exists(path))) return;
        await withWriteLock(path, async () => {
            const content = await adapter.read(path);
            // 用函数替换：名称可能含 `$&`/`$'` 等字符，直接传替换串会被展开成匹配片段
            const updated = /^projectName:\s*.*$/m.test(content)
                ? content.replace(/^projectName:\s*.*$/m, () => `projectName: ${name}`)
                : content.replace(/^---\s*$/m, () => `---\nprojectName: ${name}`);
            if (updated !== content) await writeVaultText(this.app, path, updated);
        });
    }

}
