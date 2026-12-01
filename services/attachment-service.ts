/**
 * attachment-service.ts — 附件落盘与读取
 *
 * 存储：<项目>/04-项目总控/附件/<时间戳>-<安全名>
 * 文本类附件可直接读出正文；图片/文档只返回元信息（由上层决定是否走多模态）。
 */

import { App, TFile } from 'obsidian';
import { resolveUiMessage, uiMessage } from '@/shared/ui-message';
import { createLogger } from '@/shared/logger';
import { pjAttachmentDir } from '@/shared/paths';
import { AGENT_ATTACHMENT_ROOT, agentAttachmentFolderFor, legacyAgentAttachmentFolderFor } from '@/shared/project-scoped-paths';
import { sanitizeVaultPath } from '@/shared/file-path-guard';
import {
    attachmentKind,
    isSupportedAttachment,
    safeAttachmentName,
    type AttachmentKind,
} from '@/shared/attachment-model';

const log = createLogger('AttachmentService');

/** 附件读取结果 */
export interface AttachmentReadResult {
    /** 附件路径 */
    path: string;
    /** 分类 */
    kind: AttachmentKind;
    /** 文本内容（仅 text 类） */
    text?: string;
    /** 字节数 */
    size: number;
    /** 文本超过读取上限，未返回正文 */
    truncated?: boolean;
}

/** 单次返回给 Agent 的文本附件上限（避免整本大文件进入对话） */
const MAX_ATTACHMENT_TEXT_BYTES = 512 * 1024;

/**
 * 附件服务。
 */
export class AttachmentService {
    /**
     * @param app - Obsidian 应用
     */
    constructor(private readonly app: App) {}

    /**
     * 保存附件。
     *
     * @param project - 项目路径
     * @param name - 原始文件名
     * @param data - 文件内容
     * @returns 附件 vault 路径
     */
    async save(project: string, name: string, data: ArrayBuffer): Promise<{ path: string; error?: string }> {
        if (!isSupportedAttachment(name)) return { path: '', error: resolveUiMessage(uiMessage('engineMsg.attach.unsupported', '不支持的附件类型')) };
        if (!project) return { path: '', error: resolveUiMessage(uiMessage('engineMsg.attach.noProject', '请先打开一个项目')) };
        const dir = pjAttachmentDir(project);
        try {
            if (!this.app.vault.getAbstractFileByPath(dir)) {
                await this.app.vault.createFolder(dir);
            }
            const path = `${dir}/${safeAttachmentName(name)}`;
            await this.app.vault.createBinary(path, data);
            return { path };
        } catch (error) {
            log.warn('附件保存失败:', error);
            return { path: '', error: error instanceof Error ? error.message : String(error) };
        }
    }

    /**
     * 读取附件（文本类返回正文）。
     *
     * @param path - 附件路径
     * @param options - 读取选项；传入 project 时只允许该项目附件目录
     * @returns 读取结果或 null
     */
    async read(path: string, options: { project?: string } = {}): Promise<AttachmentReadResult | null> {
        // Agent 传入的是模型可控制的任意字符串：必须和 read_file 一样先过路径守卫，
        // 且只允许读取当前项目的附件目录，不能借这项只读工具扫 data.json / 其他项目。
        const guard = sanitizeVaultPath(String(path || '').trim(), { allowHiddenPrefixes: [AGENT_ATTACHMENT_ROOT] });
        if (!guard.ok) return null;
        const project = String(options.project || '').trim();
        if (project) {
            // 项目内附件（04-项目总控/附件）与 Agent 图片附件都允许；Agent 附件同时兼容旧版无哈希目录。
            const allowed = [
                pjAttachmentDir(project),
                agentAttachmentFolderFor(project),
                legacyAgentAttachmentFolderFor(project),
            ].map(dir => dir.replace(/\/+$/, ''));
            if (!allowed.some(dir => guard.path === dir || guard.path.startsWith(`${dir}/`))) return null;
        }
        const file = this.app.vault.getAbstractFileByPath(guard.path);
        if (!(file instanceof TFile)) return null;
        const kind = attachmentKind(file.path);
        const size = file.stat?.size ?? 0;
        if (kind !== 'text') return { path: file.path, kind, size };
        if (size > MAX_ATTACHMENT_TEXT_BYTES) {
            return { path: file.path, kind, size, truncated: true };
        }
        try {
            return { path: file.path, kind, size, text: await this.app.vault.read(file) };
        } catch (error) {
            // silent-ok: 文本附件读失败按「无正文」返回元信息，不阻断会话
            log.warn('附件读取失败:', file.path, error);
            return { path: file.path, kind, size };
        }
    }

    /**
     * 列出项目附件。
     *
     * @param project - 项目路径
     * @returns 附件路径
     */
    list(project: string): string[] {
        const dir = this.app.vault.getAbstractFileByPath(pjAttachmentDir(project));
        if (!dir || !('children' in dir)) return [];
        return (dir as { children: Array<{ path: string }> }).children
            .map(child => child.path)
            .filter(path => isSupportedAttachment(path))
            .sort();
    }
}
