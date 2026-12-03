/**
 * manuscript-precheck-service.ts — 文面体检的无头入口（2026-12-03）
 *
 * ## 为什么抽出来
 *
 * 原实现把「读章节 → 跑规则」写在 `ui/manuscript-precheck-modal.ts::scan()` 里，
 * UI 与 Agent 无法共用。若直接给 Agent 加工具、在工具里重写一遍读章节逻辑，
 * 就成了「同一功能两份实现」——本仓反复出现的模式。
 *
 * ## 分层约束（2026-12-03 修正）
 *
 * 本服务**不**枚举章节：章节枚举依赖 `ui/project-utils`，而 services 层不允许
 * 依赖 ui 层（`check:dependencies` 会拦）。因此这里只接收调用方已收集好的
 * 「章节清单」，由调用方（Modal / Agent 端口）各自用自己的枚举口径传入。
 * 这样既共用「读文件 + 跑规则」，又不破坏分层。
 */
import type { App, TFile } from 'obsidian';
import { checkManuscript, type PrecheckChapterInput, type PrecheckReport } from '@/shared/manuscript-precheck';
import { createLogger } from '@/shared/logger';

const log = createLogger('ManuscriptPrecheckService');

/** 一个待体检的章节（调用方负责枚举与命名） */
export interface PrecheckSource {
    /** 展示名，如「第 1 章 风起」 */
    name: string;
    /** 正文文件 */
    file: TFile;
}

/**
 * 读取给定章节并跑文面体检。
 *
 * 单章读取失败只记日志并跳过，不中断整份体检——一个坏文件不应让用户
 * 看不到其余章节的问题（与弹窗原行为一致）。
 *
 * @param app - Obsidian 应用实例
 * @param sources - 章节清单（调用方枚举）
 * @returns 体检报告
 * @example
 * ```ts
 * const report = await checkChapterSources(app, [{ name: '第1章', file }]);
 * report.total; // 问题总数
 * ```
 */
export async function checkChapterSources(app: App, sources: readonly PrecheckSource[]): Promise<PrecheckReport> {
    const chapters: PrecheckChapterInput[] = [];
    for (const source of sources) {
        try {
            const text = await app.vault.cachedRead(source.file);
            chapters.push({ name: source.name, path: source.file.path, text });
        } catch (error) {
            log.warn('[ManuscriptPrecheckService] 读取章节失败:', source.file.path, error);
        }
    }
    return checkManuscript(chapters);
}
