/**
 * volume-outline-summarizer.ts — 卷大纲摘要提取与压缩
 *
 * 从卷级 Markdown 大纲中提取结构化摘要（兼容 AI 输出契约的字段行与旧版标题小节），支持多卷累积摘要的渐进式压缩。
 */

import { extractFieldValue, isBlankValue } from './outline-contract';

/**
 * 单卷摘要：从卷级大纲提取出的结构化字段，供跨卷压缩与前情提要使用。
 */
export interface VolumeSummary {
    volumeNumber: number;
    characterChanges: string[];
    eventOutcomes: string[];
    newForeshadows: string[];
    resolvedForeshadows: string[];
    pendingForeshadows: string[];
    endingTransition: string;
    factionChanges: string[];
}

/**
 * 提取指定 Markdown 标题下的内容块，直到下一个同级或更高级标题
 *
 * @param content - 内容
 * @param headingText - 标题文本
 * @returns 文本结果
 */
function extractSection(content: string, headingText: string): string {
    const lines = content.split('\n');
    let startIdx = -1;
    let headingLevel = 0;

    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        const match = trimmed.match(/^(#{1,6})\s+(.+)$/);
        if (match && match[2].trim() === headingText) {
            headingLevel = match[1].length;
            startIdx = i + 1;
            break;
        }
    }

    if (startIdx < 0) return '';

    const sectionLines: string[] = [];
    for (let i = startIdx; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();
        const match = trimmed.match(/^(#{1,6})\s+/);
        if (match && match[1].length <= headingLevel) break;
        sectionLines.push(line);
    }

    return sectionLines.join('\n').trim();
}

/**
 * 从文本中提取 Markdown 列表项（- 或 * 开头）
 *
 * @param text - 文本内容
 * @returns 结果数组
 */
function extractListItems(text: string): string[] {
    if (!text) return [];
    return text
        .split('\n')
        .map(l => l.trim())
        .filter(l => l.startsWith('- ') || l.startsWith('* '))
        .map(l => l.substring(2).trim());
}

/**
 * 把字段值文本转成条目数组：按行拆分、去掉行首列表符号，过滤空行与占位符。
 *
 * @param value - 字段值（可含换行子列表）
 * @returns 条目数组
 */
function toItems(value: string | null): string[] {
    if (!value) return [];
    return value
        .split('\n')
        .map(line => line.trim().replace(/^[-*+]\s+/, '').trim())
        .filter(line => line.length > 0 && !isBlankValue(line, true));
}

/**
 * 拆开「一条 bullet 里写了多条伏笔」的写法（如「埋设：A、B」），
 * 每条都保留「埋设/回收」前缀，供后续 pending 比对使用。
 *
 * @param items - 原始条目
 * @returns 拆分后的条目
 */
function splitForeshadowItems(items: string[]): string[] {
    const result: string[] = [];
    for (const item of items) {
        let label = '';
        for (const rawPart of item.split(/[、；;]/)) {
            const part = rawPart.trim();
            if (!part) continue;
            const match = part.match(/^(埋设|回收)\s*[:：]\s*(.*)$/);
            if (match) {
                label = match[1];
                if (match[2].trim()) result.push(`${label}：${match[2].trim()}`);
                continue;
            }
            if (label) result.push(`${label}：${part}`);
            else result.push(part);
        }
    }
    return result;
}

/**
 * 读取一个可含多条的字段：优先 AI 输出契约格式（`- **字段**：` 行），
 * 回退到旧版标题小节（`## 字段` + 列表项）。
 *
 * @param content - 卷内容
 * @param key - 字段名
 * @param splitForeshadows - 是否拆分一条中的多条伏笔
 * @returns 条目数组
 */
function readItems(content: string, key: string, splitForeshadows = false): string[] {
    const value = extractFieldValue(content, key);
    if (value !== null && !isBlankValue(value, true)) {
        const items = toItems(value);
        return splitForeshadows ? splitForeshadowItems(items) : items;
    }
    return extractListItems(extractSection(content, key));
}

/**
 * 读取一段文本字段：优先 AI 输出契约格式，回退旧版标题小节。
 *
 * @param content - 卷内容
 * @param key - 字段名
 * @returns 文本结果
 */
function readText(content: string, key: string): string {
    const value = extractFieldValue(content, key);
    if (value !== null && !isBlankValue(value, true)) return value.trim();
    return extractSection(content, key);
}

/**
 * 去除伏笔项中的「埋设/回收」前缀，用于比对
 *
 * @param text - 文本内容
 * @returns 文本结果
 */
function cleanForeshadow(text: string): string {
    return text.replace(/^(埋设|回收)[:：]\s*/, '').trim();
}

/**
 * VolumeOutlineSummarizer 类。
 */
export class VolumeOutlineSummarizer {
    /**
     * 从单卷 Markdown 大纲中提取结构化摘要。
     * @param volumeContent - 卷内容
     * @param volumeNumber - 卷号
      * @returns VolumeSummary 实例
     */
    extract(volumeContent: string, volumeNumber: number): VolumeSummary {
        // 两种来源都支持：AI 输出契约要求的 `- **字段**：` 行（生产格式），
        // 以及历史/手写的 `## 字段` 标题小节。只认标题会让生产卷摘要恒为空，
        // 前情提要退化成「卷标题空壳」。
        const characterChanges = readItems(volumeContent, '人物弧光');
        const eventOutcomes = readItems(volumeContent, '主要事件');
        const foreshadowItems = readItems(volumeContent, '伏笔安排', true);
        const endingTransition = readText(volumeContent, '结尾过渡');
        const factionChanges = readItems(volumeContent, '势力变动');

        const newForeshadows = foreshadowItems.filter(item => item.includes('埋设'));
        const resolvedForeshadows = foreshadowItems.filter(item => item.includes('回收'));

        const resolvedSet = new Set(resolvedForeshadows.map(cleanForeshadow));
        const pendingForeshadows = newForeshadows.filter(
            nf => !resolvedSet.has(cleanForeshadow(nf))
        );

        return {
            volumeNumber,
            characterChanges,
            eventOutcomes,
            newForeshadows,
            resolvedForeshadows,
            pendingForeshadows,
            endingTransition,
            factionChanges,
        };
    }

    /**
     * 将多卷累积摘要格式化为 Markdown 文本。
     * 若总长度超过 maxLength，按「越远越简」原则渐进压缩。
     * @param summaries - 摘要列表
     * @param maxLength - 最大长度
     * @returns 文本结果
     */
    compress(summaries: VolumeSummary[], maxLength: number = 6000): string {
        for (let level = 0; level <= 5; level++) {
            const text = this.formatSummaries(summaries, level);
            if (text.length <= maxLength) {
                return text;
            }
        }
        return this.formatSummaries(summaries, 5).slice(0, maxLength);
    }

    private formatSummaries(summaries: VolumeSummary[], level: number): string {
        return summaries
            .map((s, i) => {
                const distance = summaries.length - 1 - i;
                return this.formatOne(s, distance, level);
            })
            .join('\n\n');
    }

    private formatOne(s: VolumeSummary, distance: number, level: number): string {
        const lines: string[] = [];
        lines.push(`## 第${s.volumeNumber}卷摘要`);

        const full = distance === 0 || level === 0;

        // 人物弧光
        if (s.characterChanges.length > 0 && (full || level <= 3)) {
            const limit = full
                ? s.characterChanges.length
                : distance >= 2
                  ? Math.max(1, 3 - level)
                  : Math.max(1, 4 - level);
            lines.push('### 人物弧光');
            s.characterChanges.slice(0, limit).forEach(item => lines.push(`- ${item}`));
        }

        // 主要事件
        if (s.eventOutcomes.length > 0 && (full || level <= 4)) {
            const limit = full
                ? s.eventOutcomes.length
                : distance >= 2
                  ? Math.max(1, 4 - level)
                  : Math.max(1, 5 - level);
            lines.push('### 主要事件');
            s.eventOutcomes.slice(0, limit).forEach(item => lines.push(`- ${item}`));
        }

        // 待回收伏笔
        if (s.pendingForeshadows.length > 0 && (full || (distance <= 1 && level <= 2))) {
            const limit = full ? s.pendingForeshadows.length : Math.max(1, 3 - level);
            lines.push('### 待回收伏笔');
            s.pendingForeshadows.slice(0, limit).forEach(item => lines.push(`- ${item}`));
        }

        // 结尾过渡
        if (s.endingTransition && full) {
            lines.push('### 结尾过渡');
            lines.push(s.endingTransition);
        }

        // 势力变动
        if (s.factionChanges.length > 0 && full) {
            lines.push('### 势力变动');
            s.factionChanges.forEach(item => lines.push(`- ${item}`));
        }

        return lines.join('\n');
    }
}
