/**
 * reader-interaction.ts — 读者互动点模型（本地、只读正文）
 *
 * 互动点独立于章节正文与 Scene 卡片字段，避免污染写作契约；
 * 读者选择只记录在 `05-读者互动/responses/`，不修改 Canonical body。
 */
export type ReaderInteractionType = 'choice' | 'poll' | 'comment';

/** 作者标记在某个场景上的互动点 */
export interface ReaderInteractionPoint {
    id: string;
    /** 章节名（如 第12章） */
    chapter: string;
    /** 场景序号 */
    sceneIndex: number;
    type: ReaderInteractionType;
    prompt: string;
    options: string[];
    /** 读到哪一段后揭示（可选，正文片段） */
    revealAfter?: string;
}

/** 读者的一次选择 */
export interface ReaderResponse {
    interactionId: string;
    choice: string;
    at: number;
}

/** 互动点按段落揭示后的布局 */
export interface ReaderInteractionLayout {
    /** 段落序号 → 该段之后揭示的互动点（保持原顺序） */
    inline: Map<number, ReaderInteractionPoint[]>;
    /** 没有 revealAfter 或锚点未命中的互动点，仍落在正文末尾 */
    trailing: ReaderInteractionPoint[];
}

/**
 * 正文按空行切段（读者预览的「段」口径：连续非空行算一段）。
 *
 * @param text - 正文（已去掉 frontmatter）
 * @returns 段落数组，已 trim 且丢弃空段
 */
export function splitReaderParagraphs(text: string): string[] {
    return String(text || '')
        .split(/\n\s*\n/u)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean);
}

/**
 * 按 revealAfter 把互动点挂到对应段落之后。
 *
 * 规则：锚点取「第一个包含该文本的段落」；锚点为空或正文里找不到时留在末尾，
 * 避免写错锚点后互动点直接消失（宁可退化也不丢数据）。
 *
 * @param paragraphs - 正文段落
 * @param points - 该章互动点
 * @returns 内联布局 + 末尾互动点
 */
export function layoutInteractions(
    paragraphs: readonly string[],
    points: readonly ReaderInteractionPoint[],
): ReaderInteractionLayout {
    const inline = new Map<number, ReaderInteractionPoint[]>();
    const trailing: ReaderInteractionPoint[] = [];
    for (const point of points) {
        const anchor = point.revealAfter?.trim() ?? '';
        const index = anchor ? paragraphs.findIndex((paragraph) => paragraph.includes(anchor)) : -1;
        if (index < 0) {
            trailing.push(point);
            continue;
        }
        const bucket = inline.get(index) ?? [];
        bucket.push(point);
        inline.set(index, bucket);
    }
    return { inline, trailing };
}

/**
 * 生成互动结果报告（Markdown，供作者导出复盘）。
 *
 * @param project - 项目路径
 * @param chapter - 章节名
 * @param points - 该章互动点
 * @param responses - 该章读者回应
 * @param now - 生成时间（便于测试固定）
 * @returns Markdown 文本
 */
export function buildInteractionReport(
    project: string,
    chapter: string,
    points: readonly ReaderInteractionPoint[],
    responses: readonly ReaderResponse[],
    now: number = Date.now(),
): string {
    const lines: string[] = [
        `# 读者互动结果 · ${chapter}`,
        '',
        `- 项目：${project}`,
        `- 生成时间：${new Date(now).toLocaleString('zh-CN', { hour12: false })}`,
        `- 互动点：${points.length} · 读者回应：${responses.length}`,
        '',
    ];
    points.forEach((point, index) => {
        const related = responses.filter((response) => response.interactionId === point.id);
        lines.push(`## ${index + 1}. ${point.prompt}`);
        lines.push('');
        lines.push(`- 类型：${point.type}`);
        lines.push(`- 来源场景：第 ${point.sceneIndex} 个场景`);
        lines.push(`- 揭示位置：${point.revealAfter?.trim() ? `读到「${point.revealAfter.trim()}」后` : '正文末尾'}`);
        if (point.type === 'comment') {
            lines.push(`- 评论数：${related.length}`);
            for (const response of related) lines.push(`  - ${response.choice}`);
        } else {
            const counts = new Map<string, number>();
            for (const response of related) {
                counts.set(response.choice, (counts.get(response.choice) ?? 0) + 1);
            }
            const summary = point.options.map((option) => `${option} ${counts.get(option) ?? 0}`).join(' · ');
            lines.push(`- 票数：${summary || '无选项'}`);
            const total = related.length;
            for (const option of point.options) {
                const count = counts.get(option) ?? 0;
                const ratio = total > 0 ? Math.round((count / total) * 100) : 0;
                lines.push(`  - ${option}：${count}（${ratio}%）`);
            }
        }
        lines.push('');
    });
    if (points.length === 0) lines.push('_本章还没有互动点。_', '');
    return lines.join('\n').trimEnd() + '\n';
}

/** 校验互动点；返回错误信息，合法时返回空串
 * @param point 待校验的互动点
 * @returns 错误码；合法时为空串
 */
export function validateInteractionPoint(point: ReaderInteractionPoint): string {
    if (!point.chapter.trim()) return 'chapter-required';
    if (!Number.isFinite(point.sceneIndex) || point.sceneIndex <= 0) return 'scene-required';
    if (!point.prompt.trim()) return 'prompt-required';
    if (point.type !== 'comment' && point.options.filter((option) => option.trim()).length < 2) {
        return 'options-required';
    }
    return '';
}
