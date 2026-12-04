/**
 * ledger-card-model.ts — 时间线事件 / 伏笔卡片化（纯函数）
 *
 * M13：把「时间线看板.md」「伏笔库.md」这类单表 md 解析成条目卡片，
 * 并可由卡片反向渲染派生看板（原文件转为派生视图）。
 *
 * AR13：解析改为「按表头名定位列 + 按分节标题判定状态」，兼容当前模板
 * （双纪元 4 列时间线、8 列伏笔库、已废弃 4 列表）与旧版平表；
 * 旧实现按固定下标与旧列名读取，导致当前模板主线纪元整表丢失、
 * 「伏笔名称」列读不到（迁移 0 条卡）、对应章节/影响/关联主线等列丢失。
 */

/** 时间线事件卡 */
export interface TimelineEventCard {
    /** 事件 ID（无则按序号生成 EVT-TMP-n，迁移时再分配正式 ID） */
    id: string;
    /** 时间（故事内） */
    time: string;
    /** 事件 */
    event: string;
    /** 章节（当前模板列名「对应章节」） */
    chapter: string;
    /** 地点 */
    location: string;
    /** 涉及人物 */
    characters: string[];
    /** 类型 */
    kind: string;
    /** 影响（当前模板 4 列表的「影响」列） */
    impact: string;
    /** 纪元（`### 背景纪元` 等分节标题，无分节为空串） */
    era: string;
}

/** 伏笔卡 */
export interface ForeshadowCard {
    /** 伏笔 ID（无则按序号生成） */
    id: string;
    /** 名称 */
    name: string;
    /** 状态（planted/progressing/resolved/abandoned 或原文本） */
    status: string;
    /** 埋设章节 */
    plantedChapter: string;
    /** 计划回收章节 */
    plannedReveal: string;
    /** 实际回收章节 */
    actualReveal: string;
    /** 重要程度 */
    importance: string;
    /** 关联人物 */
    characters: string[];
    /** 关联主线（当前模板列名「关联主线」） */
    mainline: string;
    /** 回收方式（已回收表的「回收方式」列） */
    method: string;
    /** 废弃原因（已废弃表的「原因」列） */
    reason: string;
    /** 废弃章节（已废弃表的「废弃章节」列） */
    abandonedChapter: string;
}

/** 表格行 */
type Row = Record<string, string>;

/**
 * 解析 Markdown 表格。
 *
 * @param text - 文本
 * @param requiredHeader - 必须包含的表头关键字
 * @param allTables - 是否解析全部表格（默认只取第一张）
 * @returns 行
 */
export function parseMarkdownTable(text: string, requiredHeader: string, allTables = false): Row[] {
    const lines = String(text ?? '').split('\n');
    let headers: string[] | null = null;
    const rows: Row[] = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|')) {
            if (headers && rows.length > 0) {
                if (!allTables) break; // 默认只取第一张表
                headers = null; // 多表模式：遇到新表重新识别表头
            }
            continue;
        }
        const cells = trimmed.split('|').slice(1, -1).map(cell => cell.trim());
        if (!headers) {
            if (cells.some(cell => cell.includes(requiredHeader))) headers = cells;
            continue;
        }
        if (cells.every(cell => /^:?-{2,}:?$/.test(cell) || cell === '')) continue;
        const row: Row = {};
        headers.forEach((header, index) => {
            row[header] = cells[index] ?? '';
        });
        rows.push(row);
    }
    return rows;
}

/**
 * 解析时间线看板（支持 `### 背景纪元` / `### 主线纪元` 双表，也支持无分节平表）。
 *
 * @param text - 时间线看板全文
 * @returns 事件卡
 */
export function parseTimelineBoard(text: string): TimelineEventCard[] {
    const cards: TimelineEventCard[] = [];
    let era = '';
    let headers: string[] | null = null;
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|')) {
            headers = null;
            const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
            // 只有 `###` 分节才是纪元标题；`## 纪元 / 时间轴` 只是容器，不覆盖当前纪元
            if (heading && heading[1].length === 3) era = heading[2].trim();
            continue;
        }
        const cells = splitCells(trimmed);
        if (!cells) continue;
        if (!headers) {
            headers = cells;
            continue;
        }
        if (isSeparatorRow(cells)) continue;
        const time = cell(headers, cells, ['时间', '故事时间', '时间点']);
        const event = cell(headers, cells, ['事件名称', '事件', '内容', '描述']);
        if (!time && !event) continue;
        cards.push({
            id: cell(headers, cells, ['ID', '事件ID', '编号']) || `EVT-TMP-${cards.length + 1}`,
            time,
            event,
            chapter: cell(headers, cells, ['对应章节', '章节', '章', '出处']),
            location: cell(headers, cells, ['地点', '位置']),
            characters: splitList(cell(headers, cells, ['涉及人物', '人物', '相关人物'])),
            kind: cell(headers, cells, ['类型', '类别']),
            impact: cell(headers, cells, ['影响']),
            era,
        });
    }
    return cards;
}

/**
 * 解析伏笔库（多张表，按分节标题判断状态）。
 *
 * 兼容当前模板：未回收 8 列（名称/重要程度/埋设章节/计划回收/相关人物/关联主线/当前状态）、
 * 已回收 8 列（…/回收章节/回收方式）、已废弃 4 列（名称/原因/废弃章节）。
 *
 * @param text - 伏笔库全文
 * @returns 伏笔卡
 */
export function parseForeshadowLibrary(text: string): ForeshadowCard[] {
    const cards: ForeshadowCard[] = [];
    let sectionStatus = '';
    let headers: string[] | null = null;
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|')) {
            headers = null;
            const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
            if (heading && heading[1].length <= 3) sectionStatus = statusFromSection(heading[2]);
            continue;
        }
        const cells = splitCells(trimmed);
        if (!cells) continue;
        if (!headers) {
            headers = cells;
            continue;
        }
        if (isSeparatorRow(cells)) continue;
        const name = cell(headers, cells, ['伏笔名称', '名称', '伏笔', '伏笔名', '内容']);
        if (!name || isPlaceholderName(name)) continue;
        const statusText = cell(headers, cells, ['当前状态', '状态']);
        cards.push({
            id: cell(headers, cells, ['ID', '伏笔ID', '编号']) || `FSH-TMP-${cards.length + 1}`,
            name,
            status: normalizeStatusText(statusText) || sectionStatus,
            plantedChapter: cell(headers, cells, ['埋设章节', '埋设', '埋设章']),
            plannedReveal: cell(headers, cells, ['计划回收', '计划回收章节', '预计回收']),
            actualReveal: cell(headers, cells, ['回收章节', '实际回收', '回收']),
            importance: cell(headers, cells, ['重要程度', '重要度', '级别']),
            characters: splitList(cell(headers, cells, ['相关人物', '涉及人物', '人物'])),
            mainline: cell(headers, cells, ['关联主线', '主线']),
            method: cell(headers, cells, ['回收方式', '揭示方式']),
            reason: cell(headers, cells, ['原因', '废弃原因']),
            abandonedChapter: cell(headers, cells, ['废弃章节', '废弃章']),
        });
    }
    return cards;
}

/**
 * 渲染时间线看板（派生视图，按纪元分节）。
 *
 * @param cards - 事件卡
 * @returns Markdown
 */
export function renderTimelineBoard(cards: readonly TimelineEventCard[]): string {
    const lines = ['# 时间线看板', '', '> 本文件由插件根据时间线事件条目生成，请勿手改。', ''];
    const tableHeader = ['| ID | 时间 | 事件 | 章节 | 地点 | 涉及人物 | 类型 | 影响 |', '|---|---|---|---|---|---|---|---|'];
    let currentEra: string | null = null;
    for (const card of cards) {
        const era = (card.era || '').trim();
        if (era !== currentEra) {
            currentEra = era;
            if (era) lines.push(`### ${cellText(era)}`, '');
            lines.push(...tableHeader);
        }
        lines.push(`| ${cellText(card.id)} | ${cellText(card.time)} | ${cellText(card.event)} | ${cellText(card.chapter)} | ${cellText(card.location)} | ${cellText(card.characters.join('、'))} | ${cellText(card.kind)} | ${cellText(card.impact)} |`);
    }
    if (cards.length === 0) lines.push(...tableHeader);
    return lines.join('\n');
}

/**
 * 渲染伏笔库（派生视图，按状态分节；分区列与当前模板一致，便于权威解析器回读）。
 *
 * @param cards - 伏笔卡
 * @returns Markdown
 */
export function renderForeshadowLibrary(cards: readonly ForeshadowCard[]): string {
    const sections: Array<{ title: string; statuses: string[]; header: string[]; row: (card: ForeshadowCard) => string }> = [
        {
            title: '未回收伏笔',
            statuses: ['planted', 'progressing', '未回收', '进行中'],
            header: ['| ID | 伏笔名称 | 重要程度 | 埋设章节 | 计划回收 | 相关人物 | 关联主线 | 当前状态 |', '|---|---|---|---|---|---|---|---|'],
            row: card => `| ${cellText(card.id)} | ${cellText(card.name)} | ${cellText(card.importance)} | ${cellText(card.plantedChapter)} | ${cellText(card.plannedReveal)} | ${cellText(card.characters.join('、'))} | ${cellText(card.mainline)} | ${cellText(card.status === 'planted' ? '待回收' : card.status)} |`,
        },
        {
            title: '已回收伏笔',
            statuses: ['resolved', '已回收', '已兑现'],
            header: ['| ID | 伏笔名称 | 重要程度 | 埋设章节 | 相关人物 | 关联主线 | 回收章节 | 回收方式 |', '|---|---|---|---|---|---|---|---|'],
            row: card => `| ${cellText(card.id)} | ${cellText(card.name)} | ${cellText(card.importance)} | ${cellText(card.plantedChapter)} | ${cellText(card.characters.join('、'))} | ${cellText(card.mainline)} | ${cellText(card.actualReveal)} | ${cellText(card.method)} |`,
        },
        {
            title: '已废弃伏笔',
            statuses: ['abandoned', '已废弃', '放弃'],
            header: ['| ID | 伏笔名称 | 原因 | 废弃章节 |', '|---|---|---|---|'],
            row: card => `| ${cellText(card.id)} | ${cellText(card.name)} | ${cellText(card.reason)} | ${cellText(card.abandonedChapter)} |`,
        },
    ];
    const lines = ['# 伏笔库', '', '> 本文件由插件根据伏笔条目生成，请勿手改。', ''];
    const used = new Set<ForeshadowCard>();
    for (const section of sections) {
        const matched = cards.filter(card => section.statuses.includes(card.status));
        matched.forEach(card => used.add(card));
        lines.push(`## ${section.title}`, '');
        if (matched.length === 0) {
            lines.push('（无）', '');
            continue;
        }
        lines.push(...section.header);
        for (const card of matched) lines.push(section.row(card));
        lines.push('');
    }
    const others = cards.filter(card => !used.has(card));
    if (others.length > 0) {
        lines.push('## 其他', '');
        lines.push('| ID | 伏笔 | 状态 |');
        lines.push('|---|---|---|');
        for (const card of others) lines.push(`| ${cellText(card.id)} | ${cellText(card.name)} | ${cellText(card.status)} |`);
    }
    return lines.join('\n');
}

/** 拆分表格行单元格（去首尾竖线，保留中间空单元格） */
function splitCells(line: string): string[] | null {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
    return trimmed.slice(1, -1).split('|').map(cell => cell.trim());
}

/** 分隔行（每格仅短横线或空） */
function isSeparatorRow(cells: readonly string[]): boolean {
    return cells.every(cell => /^:?-{2,}:?$/.test(cell) || cell === '');
}

/** 按表头候选名定位列并取值（候选按优先级排列，先匹配到的候选优先） */
function cell(headers: readonly string[], cells: readonly string[], candidates: readonly string[]): string {
    for (const candidate of candidates) {
        const index = headers.findIndex(header => header === candidate || header.includes(candidate));
        if (index >= 0) return (cells[index] ?? '').trim();
    }
    return '';
}

/** 拆分列表 */
function splitList(value: string): string[] {
    if (!value) return [];
    return value.split(/[、，,;；/|]+/).map(item => item.trim()).filter(Boolean);
}

/** 分节标题 → 状态（未识别返回空串，由显式状态列兜底） */
function statusFromSection(title: string): string {
    if (/废弃|放弃/.test(title)) return 'abandoned';
    if (/已回收|已揭示|已兑现/.test(title)) return 'resolved';
    if (/未回收|未揭示|待回收|待揭示|铺垫|埋设/.test(title)) return 'planted';
    return '';
}

/** 显式状态文本 → 规范状态（空/未识别原样返回由分节兜底） */
function normalizeStatusText(value: string): string {
    const text = String(value || '').trim();
    if (!text) return '';
    if (/废弃|放弃/.test(text)) return 'abandoned';
    // 「待回收/未揭示」必须先于「回收/揭示」判断，否则会被当成已完成
    if (/未回收|未揭示|待回收|待揭示|铺垫|埋设|进行中|推进/.test(text)) return 'planted';
    if (/已回收|已揭示|已兑现|回收|揭示/.test(text)) return 'resolved';
    return text;
}

/** 表头/占位名称（迁移时不能当成伏笔） */
function isPlaceholderName(name: string): boolean {
    return ['#', '伏笔', '伏笔名称', '名称', '伏笔名', '内容'].includes(name.trim());
}

/** 表格单元格文本（竖线与换行会破坏表格结构，换成全角/空格） */
function cellText(value: string): string {
    return String(value ?? '').replace(/\|/g, '／').replace(/\r?\n/g, ' ').trim();
}
