/**
 * knowledge-card-model.ts — 世界观 / 设定库卡片化（纯函数）
 *
 * M13：这两份此前是「单一 md + 多级 H2」，本次拆成条目卡并由卡片渲染派生视图。
 *
 * AR13：派生视图原先固定输出「# 标题 + 请勿手改」，会把原文件开头的
 * frontmatter（世界名称/项目名称）与简介整段丢掉，导致项目改名不再同步世界观。
 * 渲染函数现支持传入原文开头（preamble）原样保留。
 */

/** 世界观/设定条目 */
export interface KnowledgeEntryCard {
    /** 条目 ID（WLD-/SET-） */
    id: string;
    /** 小标题 */
    title: string;
    /** 正文 */
    content: string;
    /** 上级分类（多级 H2 的父标题，可空） */
    category: string;
}

/**
 * 解析多级 H2 文档为条目。
 *
 * @param text - 文档全文
 * @param fallbackPrefix - 临时 ID 前缀（WLD/SET）
 * @returns 条目
 */
export function parseKnowledgeEntries(text: string, fallbackPrefix: string): KnowledgeEntryCard[] {
    const source = String(text ?? '').replace(/\r\n/g, '\n');
    const lines = source.split('\n');
    const cards: KnowledgeEntryCard[] = [];
    let current: { title: string; buffer: string[] } | null = null;
    const flush = (): void => {
        if (!current) return;
        const content = current.buffer.join('\n').trim();
        if (current.title || content) {
            cards.push({
                id: `TMP-${fallbackPrefix}-${cards.length + 1}`,
                title: current.title,
                content,
                category: '',
            });
        }
        current = null;
    };
    for (const line of lines) {
        const heading = line.match(/^##\s+(.+)$/);
        if (heading) {
            flush();
            current = { title: heading[1].trim(), buffer: [] };
            continue;
        }
        if (current) current.buffer.push(line);
    }
    flush();
    return cards;
}

/**
 * 取文档第一个 `## ` 之前的内容（frontmatter / H1 / 简介 / 说明），
 * 迁移替换派生视图时原样保留。
 *
 * @param text - 文档全文
 * @returns 开头段落（已归一化为 LF；无 H2 时为空串）
 */
export function extractKnowledgePreamble(text: string): string {
    const source = String(text ?? '').replace(/\r\n/g, '\n');
    const index = source.search(/^##\s/m);
    if (index < 0) return '';
    return source.slice(0, index).trimEnd();
}

/**
 * 渲染世界观总览（派生视图）。
 *
 * @param cards - 条目
 * @param preamble - 原文开头（frontmatter/H1/简介），为空时输出默认标题
 * @returns Markdown
 */
export function renderWorldview(cards: readonly KnowledgeEntryCard[], preamble = ''): string {
    return renderKnowledgeDoc('世界观总览', '世界观条目', cards, preamble);
}

/**
 * 渲染设定库（派生视图）。
 *
 * @param cards - 条目
 * @param preamble - 原文开头（frontmatter/H1/简介），为空时输出默认标题
 * @returns Markdown
 */
export function renderSettingLib(cards: readonly KnowledgeEntryCard[], preamble = ''): string {
    return renderKnowledgeDoc('设定库', '设定条目', cards, preamble);
}

/** 渲染知识库派生视图（保留原文开头 + 生成提示 + 各条目） */
function renderKnowledgeDoc(title: string, label: string, cards: readonly KnowledgeEntryCard[], preamble: string): string {
    const parts: string[] = [];
    const head = String(preamble ?? '').trimEnd();
    parts.push(head || `# ${title}`);
    parts.push(`> 本文件由插件根据${label}生成，请勿手改。`);
    for (const card of cards) {
        parts.push(`## ${card.title || card.id}`);
        parts.push(card.content || '（暂无内容）');
    }
    return `${parts.join('\n\n')}\n`;
}

/**
 * 渲染条目卡文件内容。
 *
 * @param card - 条目
 * @param frontmatter - 附加 frontmatter 行（id/type 等）
 * @returns Markdown
 */
export function renderKnowledgeCard(card: KnowledgeEntryCard, frontmatter: Record<string, string>): string {
    const lines: string[] = ['---'];
    for (const [key, value] of Object.entries(frontmatter)) lines.push(`${key}: ${value}`);
    lines.push('---', '', `# ${card.title || card.id}`, '');
    if (card.content) lines.push(card.content);
    return `${lines.join('\n')}\n`;
}
