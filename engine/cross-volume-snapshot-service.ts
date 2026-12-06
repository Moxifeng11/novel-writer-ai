/**
 * cross-volume-snapshot-service.ts — 跨卷状态快照的无头入口（2026-12-03）
 *
 * ## 来源
 *
 * 原实现是 `ui/cross-volume-state-modal.ts::generateSnapshot` 的私有方法：
 * 扫描某卷最后一章的正文 → 聚合人物状态 / 未揭示伏笔 / 时间线 →
 * 写 `04-项目总控/<卷名>_状态快照.md`。全程无 AI 调用，纯读-聚合-写。
 *
 * ## 为什么抽出来
 *
 * 跨卷状态是长篇续写的关键上下文（下一卷开头要靠它继承人物/伏笔/时间），
 * 但此前只能手点弹窗生成。Agent 无法在「本卷写完 → 准备下一卷」时自动补齐。
 */
import type { App } from 'obsidian';
import { TFile } from 'obsidian';
import { listFolderFiles } from '@/shared/vault-tree';
import { entityDir } from '@/shared/entity-reader';
import { isCharacterDirNonCard } from '@/shared/format-constants';
import {
    pjBodyDir,
    pjControlDir,
    pjForeshadowDB,
    pjTimelineBoard,
} from '@/shared/paths';
import { CHAPTER_FILE_TYPES } from '@/engine/chapter-utils';
import { parseChapterNumberFromName, parseVolumeNumberFromText } from '@/shared/mode-content';
import { parseFrontmatter } from '@/shared/frontmatter';
import { parseForeshadowLibrary } from './ledger/ledger-parse';
import { mkdirp } from '@/utils/helpers';
import { withWriteLock } from '@/shared/write-lock';
import { sanitizeName } from '@/shared/paths';
import { createLogger } from '@/shared/logger';

const log = createLogger('CrossVolumeSnapshotService');

/** 生成结果 */
export interface CrossVolumeSnapshotOutcome {
    ok: boolean;
    /** 快照路径 */
    path?: string;
    /** 本卷最大章号 */
    lastChapter?: number;
    /** 聚合到的人物数 */
    characterCount?: number;
    /** 未揭示伏笔数 */
    foreshadowCount?: number;
    error?: string;
}

/** 依赖 */
export interface CrossVolumeSnapshotDeps {
    app: App;
    /** 时间戳（默认 now；测试可注入） */
    now?: Date;
}

/**
 * 生成某卷的状态快照。
 *
 * @param deps - 依赖
 * @param project - 项目路径
 * @param volumeName - 卷名（如「第1卷」；需含数字）
 * @returns 结果
 * @example
 * ```ts
 * const out = await generateCrossVolumeSnapshot({ app }, '长篇小说/某书', '第1卷');
 * out.lastChapter; // 本卷最后一章章号
 * ```
 */
export async function generateCrossVolumeSnapshot(
    deps: CrossVolumeSnapshotDeps,
    project: string,
    volumeName: string,
): Promise<CrossVolumeSnapshotOutcome> {
    const { app } = deps;
    // 卷号解析走唯一真源（R-A5：禁自写卷/章序号正则）
    const volN = parseVolumeNumberFromText(volumeName);
    if (volN <= 0) {
        return { ok: false, error: 'invalid-volume' };
    }

    // 本卷最后一章：只在正文目录内列举（不扫全库）
    const bodyDir = pjBodyDir(project, volN);
    const chapNums = listFolderFiles<TFile>(app.vault, bodyDir, { recursive: false })
        .filter(file => file.name.includes(CHAPTER_FILE_TYPES.body))
        // 章号解析走唯一真源（R-A5：禁自写章/节/集正则）
        .map(file => parseChapterNumberFromName(file.name))
        .filter(num => num > 0)
        .sort((a, b) => b - a);
    const lastChapter = chapNums[0] || 0;

    // 人物状态
    let allChars = '';
    let characterCount = 0;
    for (const file of listFolderFiles<TFile>(app.vault, entityDir(project, 'characters'), { recursive: false })) {
        // 缺陷 115：出场记录/模板是派生产物，不是人物卡
        if (isCharacterDirNonCard(file.name)) continue;
        try {
            const content = await app.vault.read(file);
            // frontmatter 解析走共享真源：兼容 BOM / CRLF（Windows 外部编辑器保存的人物卡）
            const fm = parseFrontmatter(content);
            if (Object.keys(fm).length === 0) continue;
            const pick = (key: string): string => (fm[key] || '').trim() || '—';
            allChars += `\n- ${file.name.replace('.md', '')}：状态=${pick('当前状态')}，动机=${pick('核心动机')}，金手指=${pick('金手指/特殊能力')}，身份=${pick('身份')}`;
            characterCount++;
        } catch (error) { // silent-ok: 单个人物卡读失败不影响快照其余部分
            log.warn('[CrossVolumeSnapshotService] read character failed:', file.path, error);
        }
    }

    // 未揭示伏笔
    let unrevealed = '';
    let foreshadowCount = 0;
    try {
        const file = app.vault.getAbstractFileByPath(pjForeshadowDB(project));
        if (file instanceof TFile) {
            const content = await app.vault.read(file);
            // 解析走故事台账唯一解析器：按表头映射列 + 按分节归属（未回收/已回收/已废弃）。
            // 此前手写固定下标取 cols[5]，实际 8 列未回收表的第 6 列是「相关人物」，
            // 导致未揭示伏笔整段漏掉、已回收表里「关联主线」为空的行反被算成未揭示。
            const parsed = parseForeshadowLibrary(content, pjForeshadowDB(project));
            for (const record of parsed.records) {
                if (record.status !== 'unrevealed') continue;
                unrevealed += `\n- ${record.name}`;
                foreshadowCount++;
            }
        }
    } catch (error) { // silent-ok: 伏笔库缺失时快照仍可生成（只是该段为空）
        log.warn('[CrossVolumeSnapshotService] read foreshadow failed:', error);
    }

    // 时间线
    let timeline = '';
    try {
        const file = app.vault.getAbstractFileByPath(pjTimelineBoard(project));
        if (file instanceof TFile) timeline = (await app.vault.read(file)).slice(0, 1000);
    } catch (error) { // silent-ok: 时间线看板缺失时该段为空
        log.warn('[CrossVolumeSnapshotService] read timeline failed:', error);
    }

    const now = deps.now ?? new Date();
    await mkdirp(app, pjControlDir(project));
    // The volume label comes from the user-editable volume outline and is passed straight through
    // by the Agent tool, so it can contain `/ : ? * " < > |` or be very long. Sanitize before it
    // becomes a file name: an unsanitized `/` escapes into a subdirectory, `:` fails on Windows,
    // and a long CJK label exceeds the 255-byte segment limit (AR55 #73).
    const snapshotPath = `${pjControlDir(project)}/${sanitizeName(volumeName)}_状态快照.md`;
    const content = `---
tags: [状态快照]
卷: ${volumeName}
末章: 第${lastChapter}章
---

# ${volumeName} 状态快照（跨卷继承用）

> 自动生成时间：${now.toLocaleString()}
> 生成于第${lastChapter}章完成后

${lastChapter > 0 ? `> 请将本快照作为下一卷第${lastChapter + 1}章的写作上下文起点` : ''}

## 人物当前状态

${allChars || '（无活跃人物）'}

## 未揭示伏笔

${unrevealed || '（无活跃伏笔）'}

## 当前时间线

${timeline || '（无时间线事件）'}

---

## 本卷最大章节号

第${lastChapter}章
`;

    try {
        // 与 cross-volume-integration 的快照写共用路径锁
        await withWriteLock(snapshotPath, async () => {
            const existing = app.vault.getAbstractFileByPath(snapshotPath);
            if (existing instanceof TFile) {
                await app.vault.modify(existing, content);
            } else {
                await app.vault.create(snapshotPath, content);
            }
        });
    } catch (error) {
        log.warn('[CrossVolumeSnapshotService] write failed:', error);
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }

    return { ok: true, path: snapshotPath, lastChapter, characterCount, foreshadowCount };
}
