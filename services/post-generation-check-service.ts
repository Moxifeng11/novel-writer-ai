/**
 * post-generation-check-service.ts — 生成后校验（B1）
 *
 * 只做**规则/base 校验**（不调 AI，成本低、可重复）：
 *  1. 场景实体可解析（覆盖缺口）；
 *  2. 伏笔计划回收逾期；
 *  3. 节奏偏离（情绪规划 vs 相邻步预期）；
 *  4. 本章已记录的一致性矛盾。
 *
 * LLM 复核（人物口吻/行为）留给 B2 的可选增强。
 */

import { isProjectDirectory } from '@/shared/project-catalog';
import { resolveUiMessage, uiMessage, withParams } from '@/shared/ui-message';
import { App, TFile, TFolder } from 'obsidian';
import { createLogger } from '@/shared/logger';
import {
    buildCheckReport,
    type CheckItem,
    type PostGenerationCheckReport,
} from '@/shared/post-generation-check-model';
import { parseEmotionIntensities } from '@/shared/emotion-plan-parse';
import { detectRhythmDeviations } from '@/shared/rhythm-baseline-model';
import { chapterNumber } from '@/shared/chapter-ref';
import { parseForeshadowRows } from '@/shared/foreshadow-table';

const log = createLogger('PostGenCheck');

/** 名称解析器（插件侧注入项目索引 resolve） */

/**
 * 生成后校验的用户可见消息与建议（i18n engine 分层②）。
 *
 * 这些会出现在报告面板里；集中成表后能一次读完「这个校验到底对用户说什么」，
 * 也能被 check-i18n 静态校验（散在模板串里时不行）。
 */
const PGC_MSG = {
    projectMissing: uiMessage('engineMsg.pgc.projectMissing', '项目不存在或不是作品目录：{path}'),
    sceneCharacterMissing: uiMessage('engineMsg.pgc.sceneCharacterMissing', '场景在场人物「{name}」在设定库中找不到对应实体'),
    sceneCharacterFix: uiMessage('engineMsg.pgc.sceneCharacterFix', '先补建人物卡或修正名字，否则生成会拿不到该角色设定'),
    foreshadowOverdue: uiMessage('engineMsg.pgc.foreshadowOverdue', '伏笔「{name}」计划在第{planned}章回收，当前已到第{current}章仍未回收'),
    foreshadowOverdueFix: uiMessage('engineMsg.pgc.foreshadowOverdueFix', '本章或近章安排回收，或更新计划回收章节'),
    rhythmDeviation: uiMessage('engineMsg.pgc.rhythmDeviation', '第{index}场节奏偏离（{kind}）：预期{expected}，实际{actual}——{detail}'),
    rhythmDeviationFix: uiMessage('engineMsg.pgc.rhythmDeviationFix', '检查该场事件密度或情绪落点，必要时补充铺垫/压缩'),
    consistencyIssue: uiMessage('engineMsg.pgc.consistencyIssue', '一致性审核记录了本章问题：{detail}'),
    consistencyIssueFix: uiMessage('engineMsg.pgc.consistencyIssueFix', '核对左右证据后修正，或标记为有意为之'),
} as const;

/**
 * 名称解析器（把场景/伏笔里的名字解析成设定库实体路径）。
 */
export type NameResolver = (name: string) => Promise<string | null>;

/**
 * 生成后校验服务。
 */
export class PostGenerationCheckService {
    /**
     * @param app - Obsidian 应用
     * @param resolveName - 名称 → 实体 ID 解析（找不到返回 null）
     */
    constructor(
        private readonly app: App,
        private readonly resolveName: NameResolver,
    ) {}

    /**
     * 跑一次生成后校验。
     *
     * @param project - 项目路径
     * @param chapterName - 章节名（如「第3章」）
     * @returns 报告
     */
    async check(project: string, chapterName: string): Promise<PostGenerationCheckReport> {
        // 项目不存在时不能返回「通过」：那会让调用方以为校验过、并把假记录写进质量面板
        const normalized = String(project || '').trim();
        if (!normalized || !isProjectDirectory(this.app, normalized)) {
            throw new Error(`项目不存在或不是作品目录：${normalized || '(空)'}`);
        }
        const items: CheckItem[] = [];
        const chapterNum = this.chapterNumOf(chapterName);

        items.push(...await this.checkSceneCoverage(project, chapterName));
        items.push(...await this.checkForeshadowOverdue(project, chapterNum));
        items.push(...await this.checkRhythm(project, chapterName));
        items.push(...await this.checkRecordedContradictions(project, chapterName));

        const report = buildCheckReport(project, chapterName, items);
        log.info(`生成后校验：${chapterName} ${report.passed ? '通过' : '未通过'}（${items.length} 项）`);
        return report;
    }

    /** 场景在场实体是否可解析 */
    private async checkSceneCoverage(project: string, chapterName: string): Promise<CheckItem[]> {
        const path = await this.findBySuffix(project, `${chapterName}_Scene展开`);
        if (!path) return [];
        const text = await this.readText(path);
        const names = new Set<string>();
        for (const line of text.split('\n')) {
            const match = line.replace(/^[-*•]\s*/, '').match(/(?:在场人物|characters)[：:]\s*(.+)/);
            if (!match) continue;
            for (const name of match[1].split(/[、,，\s]+/)) {
                if (name.trim()) names.add(name.trim());
            }
        }
        const items: CheckItem[] = [];
        for (const name of names) {
            const id = await this.resolveName(name).catch(() => null);
            if (!id) {
                items.push({
                    kind: 'coverage',
                    severity: 'error',
                    message: resolveUiMessage(withParams(PGC_MSG.sceneCharacterMissing, { name })),
                    suggestion: resolveUiMessage(PGC_MSG.sceneCharacterFix),
                    refs: [name],
                });
            }
        }
        return items;
    }

    /** 伏笔计划回收逾期 */
    private async checkForeshadowOverdue(project: string, chapterNum: number): Promise<CheckItem[]> {
        if (chapterNum <= 0) return [];
        const text = await this.readText(`${project}/02-时间线与伏笔/伏笔库.md`);
        if (!text.trim()) return [];
        const items: CheckItem[] = [];
        // AR8：表格解析统一走 shared/foreshadow-table（按表头映射列）。旧实现裸 split('|')
        // 后 cells[1]/cells[3] 在 8 列标准模板下整体偏移 1（名称取到 #、计划回收取到重要程度），
        // 逾期伏笔因此永远为空；已回收/已废弃行也不参与逾期统计。
        for (const row of parseForeshadowRows(text)) {
            if (row.state !== 'unrevealed') continue;
            // 章节引用可能是中文数字（第八章），与 chapterNumOf 同走 shared/chapter-ref，
            // 否则中文数字「计划回收」永远解析失败，逾期伏笔被静默漏报。
            const planned = chapterNumber(row.plannedReveal) ?? 0;
            const name = row.name;
            if (!name || planned <= 0) continue;
            if (planned < chapterNum) {
                items.push({
                    kind: 'foreshadow',
                    severity: 'warn',
                    message: resolveUiMessage(withParams(PGC_MSG.foreshadowOverdue, { name, planned, current: chapterNum })),
                    suggestion: resolveUiMessage(PGC_MSG.foreshadowOverdueFix),
                    refs: [name],
                });
            }
        }
        return items;
    }

    /** 节奏偏离 */
    private async checkRhythm(project: string, chapterName: string): Promise<CheckItem[]> {
        const path = await this.findBySuffix(project, `${chapterName}_情绪规划`);
        if (!path) return [];
        const scenes = parseEmotionIntensities(await this.readText(path));
        if (scenes.length < 2) return [];
        const deviations = detectRhythmDeviations(scenes);
        return deviations.map(deviation => ({
            kind: 'rhythm' as const,
            severity: 'warn' as const,
            message: resolveUiMessage(withParams(PGC_MSG.rhythmDeviation, { index: deviation.index, kind: deviation.kind, expected: deviation.expected, actual: deviation.actual, detail: deviation.message })),
            suggestion: resolveUiMessage(PGC_MSG.rhythmDeviationFix),
        }));
    }

    /** 本章已记录的一致性矛盾 */
    private async checkRecordedContradictions(project: string, chapterName: string): Promise<CheckItem[]> {
        const text = await this.readText(`${project}/04-项目总控/一致性审核/矛盾.json`);
        if (!text.trim()) return [];
        const num = this.chapterNumOf(chapterName);
        let parsed: unknown;
        try {
            parsed = JSON.parse(text);
        } catch { // silent-ok: 矛盾.json 损坏时跳过该项校验，不影响其它检查
            return [];
        }
        const items = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown[] }).items ?? [];
        return items
            .filter(item => {
                const raw = JSON.stringify(item);
                // 章名可能是「第十二章」也可能是「第12章」：数字命中或原章名命中都算本章。
                return num > 0 && (raw.includes(`第${num}章`) || raw.includes(chapterName));
            })
            .slice(0, 10)
            .map(item => ({
                kind: 'consistency' as const,
                severity: 'warn' as const,
                message: resolveUiMessage(withParams(PGC_MSG.consistencyIssue, { detail: String((item as { summary?: string; reason?: string }).summary ?? (item as { reason?: string }).reason ?? '见矛盾.json') })),
                suggestion: resolveUiMessage(PGC_MSG.consistencyIssueFix),
            }));
    }

    /**
     * 章节名 → 数字。
     *
     * 与章节列表/四项校验共用 `shared/chapter-ref`（支持「第十二章」这类中文数字）：
     * 只认阿拉伯数字时，手工/导入的中文章号作品 chapterNum=0，伏笔逾期与已记录矛盾
     * 两项检查会被直接跳过，却仍返回「通过」——对用户是假通过。
     */
    private chapterNumOf(chapterName: string): number {
        return chapterNumber(chapterName) ?? 0;
    }

    /** 读文本 */
    private async readText(path: string): Promise<string> {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile)) return '';
        try {
            return await this.app.vault.read(file);
        } catch { // silent-ok: 单文件读失败按空处理
            return '';
        }
    }

    /** 深度优先按文件名后缀找文件 */
    private async findBySuffix(project: string, suffix: string): Promise<string | null> {
        const root = this.app.vault.getAbstractFileByPath(project);
        if (!(root instanceof TFolder)) return null;
        const stack: TFolder[] = [root];
        while (stack.length > 0) {
            const current = stack.pop();
            if (!current) continue;
            for (const child of current.children) {
                if (child instanceof TFolder) stack.push(child);
                else if (child instanceof TFile && child.extension === 'md' && child.basename.endsWith(suffix)) return child.path;
            }
        }
        return null;
    }
}
