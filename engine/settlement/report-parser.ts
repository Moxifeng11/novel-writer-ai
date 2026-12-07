/**
 * engine/settlement/report-parser.ts
 * AI 分析报告解析器 — 纯函数，无副作用，可单测。
 *
 * 从 settlement-engine.ts 提取（2026-06-30 P1-2 拆分阶段一）。
 */
import { extractFrontmatterBlock } from '@/shared/frontmatter';
import type { Instructions } from './settlement-types';

/**
 * 解析 AI 分析报告文本，提取所有 UPDATE/NEW/RELATION/GROWTH/EMOTION/DELETE 指令。
 *
 * 指令格式见 settlement-types.ts 中 Instructions 接口注释。
 * @param report - 报告
  * @returns Instructions 实例
 */
export function parseReport(report: string): Instructions {
    const instr: Instructions = {
        uc: [], uf: [], ufa: [], uloc: [], uitem: [],
        nc: [], nl: [], nf: [], ni: [], nfs: [], nt: [],
        rel: [], growth: [], emotion: [], del: [],
        promise: [], arc: [], behavior: [],
    };
    for (const line of report.split('\n')) {
        const t = line.trim();
        let m: RegExpMatchArray | null;

        // UPDATE_CHARACTER: [[角色]] | 字段名 | 新值
        m = t.match(/UPDATE_CHARACTER:\s*\[\[(.*?)\]\]\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.uc.push({ name: m[1].trim(), field: m[2].trim(), value: m[3].trim() }); continue; }

        // UPDATE_FACTION: [[势力]] | 字段名 | 新值（v1.3.0 新增）
        m = t.match(/UPDATE_FACTION:\s*\[\[(.*?)\]\]\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.ufa.push({ name: m[1].trim(), field: m[2].trim(), value: m[3].trim() }); continue; }

        // UPDATE_LOCATION: [[地点]] | 字段名 | 新值（v1.3.0 新增）
        m = t.match(/UPDATE_LOCATION:\s*\[\[(.*?)\]\]\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.uloc.push({ name: m[1].trim(), field: m[2].trim(), value: m[3].trim() }); continue; }

        // UPDATE_ITEM: [[物品功法]] | 字段名 | 新值（v1.3.0 新增）
        m = t.match(/UPDATE_ITEM:\s*\[\[(.*?)\]\]\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.uitem.push({ name: m[1].trim(), field: m[2].trim(), value: m[3].trim() }); continue; }

        // UPDATE_FORESHADOW: [[伏笔]] | 字段 | 新值
        m = t.match(/UPDATE_FORESHADOW:\s*\[\[(.*?)\]\]\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.uf.push({ name: m[1].trim(), field: m[2].trim(), value: m[3].trim() }); continue; }

        // NEW_CHARACTER: 角色名 | 角色描述
        m = t.match(/NEW_CHARACTER:\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.nc.push({ name: m[1].trim(), description: m[2].trim() }); continue; }

        // NEW_LOCATION: 地名 | 地点描述
        m = t.match(/NEW_LOCATION:\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.nl.push({ name: m[1].trim(), description: m[2].trim() }); continue; }

        // NEW_FACTION: 势力名 | 势力描述
        m = t.match(/NEW_FACTION:\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.nf.push({ name: m[1].trim(), description: m[2].trim() }); continue; }

        // NEW_ITEM: 物品/功法/法宝名 | 简要描述
        m = t.match(/NEW_ITEM:\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.ni.push({ name: m[1].trim(), description: m[2].trim() }); continue; }

        // NEW_FORESHADOW: 内容 | 埋设章节 | 预期揭示 | 相关人物(可选) | 关联主线(可选)（v1.3.0 统一为 5 字段）
        m = t.match(/NEW_FORESHADOW:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.nfs.push({ name: m[1].trim(), chapter: m[2].trim(), reveal: m[3].trim(), relatedChars: m[4]?.trim() || '', relatedPlotline: m[5]?.trim() || '' }); continue; }
        // 兼容旧格式 3 字段（fallback）
        m = t.match(/NEW_FORESHADOW:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m && !instr.nfs.some(n => n.name === m![1].trim())) {
            instr.nfs.push({ name: m[1].trim(), chapter: m[2].trim(), reveal: m[3].trim() });
            continue;
        }

        // NEW_TIMELINE: 时间点 | 事件描述
        m = t.match(/NEW_TIMELINE:\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.nt.push({ desc: m[1].trim(), event: m[2].trim() }); continue; }

        // CHARACTER_BEHAVIOR: 角色名 | 本章行为摘要（v4.20：出场记录）
        m = t.match(/CHARACTER_BEHAVIOR:\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.behavior.push({ name: m[1].trim(), summary: m[2].trim() }); continue; }

        // RELATION: 实体A|实体B|关系类型|关系描述（v1.3.0 新增）
        m = t.match(/RELATION:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.rel.push({ entityA: m[1].trim(), entityB: m[2].trim(), relType: m[3].trim(), desc: m[4].trim() }); continue; }

        // GROWTH: 人物名|成长类型|新值|描述（v1.3.0 新增）
        m = t.match(/GROWTH:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.growth.push({ name: m[1].trim(), type: m[2].trim(), value: m[3].trim(), desc: m[4].trim() }); continue; }

        // EMOTION: [[角色]] | 当前情绪 | 情绪描述（v1.3.0 新增）
        m = t.match(/EMOTION:\s*\[\[(.*?)\]\]\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) { instr.emotion.push({ name: m[1].trim(), emotion: m[2].trim(), desc: m[3].trim() }); continue; }

        // DELETE_ENTITY: 实体类型|实体名称（v1.4.0 新增，对齐 shared_utils.js）
        m = t.match(/DELETE_ENTITY:\s*(.+?)\s*\|\s*(.+)/);
        if (m) { instr.del.push({ entityType: m[1].trim(), entityName: m[2].trim() }); continue; }

        // PROMISE_OPEN: 名称 | 类型 | 预期章 | 备注
        m = t.match(/PROMISE_OPEN:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)(?:\s*\|\s*(.*))?$/);
        if (m) {
            instr.promise.push({
                action: 'open', name: m[1].trim(), type: m[2].trim(),
                expected: m[3].trim(), note: (m[4] || '').trim(),
            });
            continue;
        }
        // PROMISE_ADVANCE: 名称 | 本章 | 备注
        m = t.match(/PROMISE_ADVANCE:\s*(.*?)\s*\|\s*(.*?)(?:\s*\|\s*(.*))?$/);
        if (m) {
            instr.promise.push({
                action: 'advance', name: m[1].trim(), chapter: m[2].trim(), note: (m[3] || '').trim(),
            });
            continue;
        }
        // PROMISE_RESOLVE: 名称 | 本章 | 兑现方式
        m = t.match(/PROMISE_RESOLVE:\s*(.*?)\s*\|\s*(.*?)(?:\s*\|\s*(.*))?$/);
        if (m) {
            instr.promise.push({
                action: 'resolve', name: m[1].trim(), chapter: m[2].trim(), note: (m[3] || '').trim(),
            });
            continue;
        }
        // PROMISE_DROP: 名称 | 原因
        m = t.match(/PROMISE_DROP:\s*(.*?)\s*\|\s*(.*)/);
        if (m) {
            instr.promise.push({ action: 'drop', name: m[1].trim(), note: m[2].trim() });
            continue;
        }

        // ARC: 角色 | 阶段前 | 阶段后 | 触发事件 | 是否可见
        m = t.match(/ARC:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*)/);
        if (m) {
            instr.arc.push({
                name: m[1].trim(), from: m[2].trim(), to: m[3].trim(),
                trigger: m[4].trim(), visible: m[5].trim(),
            });
            continue;
        }
    }
    return instr;
}

/**
 * 从结算指令里挑出「确实要求揭示」的伏笔名。
 *
 * v4.24：旧实现对所有 UPDATE_FORESHADOW 都执行「移入已回收」，
 * 于是 `[[X]] | 计划回收 | 第9章` 这类只改字段的指令也会把伏笔标成已回收（不可回滚）。
 * 只有「新值表示已揭示/揭示」或显式 forceReveal 才移动。
 * @param updates - 更新字段
 * @param forceReveal - 是否强制揭示
 * @returns 集合结果
 */
export function resolveForceRevealNames(
    updates: readonly { name: string; field: string; value: string }[],
    forceReveal?: readonly string[],
): Set<string> {
    const names = new Set<string>();
    for (const update of updates) {
        const value = String(update.value || '').trim();
        if (value.includes('已揭示') || value === '揭示') names.add(update.name);
    }
    for (const name of forceReveal || []) {
        if (name) names.add(name);
    }
    return names;
}

/**
 * 从纯文本中解析 frontmatter 段（不依赖 Obsidian metadataCache）。
 * 用于 settleLight 等需要在文件读取后立即解析的场景。
 * @param content - 内容
 * @returns 映射结果
 */
export function parseFrontmatterFromText(content: string): Record<string, string> {
    // 2026-12-05 AR22：外部编辑器/Windows 保存的正文可能是 CRLF 或带 BOM，
    // 旧实现只认 LF 的 "---\n"，导致轻结算读不到「涉及人物/地点/势力/物品功法」，
    // 实体出场状态全部静默不更新、正文却仍被标记 settled。边界判定统一走 shared/frontmatter。
    const block = extractFrontmatterBlock(content);
    if (!block) return {};
    const result: Record<string, string> = {};
    const lines = block.inner.split(/\r?\n/);

    /**
     * YAML 块列表（AR77 缺陷 129）：
     *
     * ```yaml
     * 涉及人物:
     *   - 阿福
     *   - 沈默
     * ```
     *
     * 旧实现逐行只匹配 `^([^:]+):\s*(.*)$`：首行取到 `涉及人物` → 值为空串，
     * 后续 `  - 阿福` 行不匹配 → **整段丢弃**。于是 `parseFmList('')` 返回 `[]`，
     * 轻结算一个实体都不更新，却仍报「轻结算完成」。
     *
     * 这里把「键值对」与「块列表元素」一起处理：空值键后面紧跟的 `- x` 行
     * 归到该键；写成 JSON 数组字面量，交给 `parseFmList` 统一解析。
     */
    let pendingListKey: string | null = null;
    let pendingListItems: string[] = [];
    const flushList = (): void => {
        if (pendingListKey && pendingListItems.length > 0) {
            result[pendingListKey] = JSON.stringify(pendingListItems);
        }
        pendingListKey = null;
        pendingListItems = [];
    };

    for (const line of lines) {
        // 块列表元素：允许前导空格 + `- `（或 `-` 后直接跟值）
        const itemMatch = line.match(/^\s+-\s*(.*)$/);
        if (itemMatch && pendingListKey) {
            const item = itemMatch[1].trim().replace(/^["']|["']$/g, '');
            if (item) pendingListItems.push(item);
            continue;
        }

        const match = line.match(/^([^:]+):\s*(.*)$/);
        if (match) {
            flushList();
            const key = match[1].trim();
            let value = match[2].trim();
            if (value.startsWith('"') && value.endsWith('"')) {
                value = value.slice(1, -1);
            }
            if (value === '') {
                // 值可能续在后面的 `- item` 行；先记下键
                pendingListKey = key;
                pendingListItems = [];
            } else {
                result[key] = value;
            }
            continue;
        }

        // 既不是列表元素也不是键值行 → 结束当前列表上下文
        flushList();
    }
    flushList();
    return result;
}

/**
 * 将 frontmatter 中数组/逗号分隔字符串规范化为 string[]。
 * 支持：JSON 数组、中英文逗号、顿号、未填空值。
 * @param value - 值
 * @returns 结果数组
 */
export function parseFmList(value: string | undefined): string[] {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
        if (value.startsWith('[') && value.endsWith(']')) {
            try {
                const arr = JSON.parse(value);
                if (Array.isArray(arr)) return arr;
            } catch {
                /* 忽略 JSON 解析失败，回退到分隔符 */
            }
        }
        return value.split(/[,，、]/).map(s => s.trim()).filter(Boolean);
    }
    return [];
}
