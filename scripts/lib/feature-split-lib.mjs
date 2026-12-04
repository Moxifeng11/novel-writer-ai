/**
 * feature-split-lib.mjs — R-A8「同类能力多套实现」逐处检测（纯函数）
 *
 * ## 为什么从「文件级」改成「逐处」
 *
 * 旧门禁对一个文件只做两次正则测试：命中 `does` 即算成员，命中 `channel` 即整文件放行。
 * 于是「文件顶部 import 了真源、文件内部又写了第二套自写正则」永远不红——2026-12-04
 * 的 D2（序号解析收敛）就漏掉了 `ui/continue-chapters-modal.ts` 里的 2 处自写卷号解析。
 *
 * 新模型：`does` 的**每一处命中行**都必须在 `siteWindow` 行内找到 `channel` 命中，否则
 * 算「未走通道」；确属合法的非同类匹配（如从标题里截文案）用 `siteExempt` 逐处登记，
 * snippet 必须与文件真实行（trim 后）完全一致——代码一改就报「过期豁免」，防止豁免
 * 静默腐化成永久放行。
 */

/**
 * 在一段源码里找出正则的每一处命中，附带 1-based 行号与整行文本（trim 后）。
 *
 * @param {string} source 源码全文
 * @param {RegExp} regex 匹配规则（内部强制加 g，不修改传入对象）
 * @returns {Array<{ line: number, text: string }>} 按出现顺序的命中点
 * @example
 * findSites('a\nconst n = x.match(/第(\\d+)卷/);', /\\.match\\(/)
 * // [{ line: 2, text: 'const n = x.match(/第(\\d+)卷/);' }]
 */
export function findSites(source, regex) {
    const text = String(source ?? '');
    const lines = text.split('\n');
    const out = [];
    const global = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
    let match;
    while ((match = global.exec(text)) !== null) {
        const line = text.slice(0, match.index).split('\n').length;
        out.push({ line, text: (lines[line - 1] ?? '').trim() });
        // 零宽匹配防死循环（正常规则不会出现，兜底）
        if (match[0] === '') global.lastIndex += 1;
    }
    return out;
}

/**
 * 某处命中到最近一次 channel 命中的行距；没有 channel 命中返回 Infinity。
 *
 * @param {number} siteLine 检测点行号（1-based）
 * @param {number[]} channelLines 通道命中行号列表
 * @returns {number} 最小行距，或 Infinity
 * @example
 * nearestChannelDistance(20, [18, 40]) // 2
 * nearestChannelDistance(20, []) // Infinity
 */
export function nearestChannelDistance(siteLine, channelLines) {
    let best = Infinity;
    for (const line of channelLines || []) {
        const distance = Math.abs(line - siteLine);
        if (distance < best) best = distance;
    }
    return best;
}

/**
 * 解析 `siteExempt` 登记：文件 → 行号 → 登记下标；同时找出 snippet 在文件里已不存在的过期项。
 *
 * @param {Map<string, string>} sources 文件路径 → 源码全文
 * @param {Array<{ file: string, snippet: string, reason: string }>} entries 逐处豁免登记
 * @returns {{ byFile: Map<string, Map<number, number>>, stale: Array<object>, entries: Array<object> }}
 *  - byFile：可直接用检测点行号查登记下标
 *  - stale：snippet 已不存在的登记（必须清理，否则门禁在放行不存在的东西）
 * @example
 * buildSiteExemptions(new Map([['a.ts', 'const x = 1;']]), [{ file: 'a.ts', snippet: 'const x = 1;' }])
 * // byFile 中 a.ts:1 命中登记 0，stale 为空
 */
export function buildSiteExemptions(sources, entries) {
    const list = entries || [];
    const byFile = new Map();
    const stale = [];
    list.forEach((entry, entryIndex) => {
        const source = sources.get(entry.file);
        if (typeof source !== 'string') {
            stale.push({ ...entry, entryIndex, reason: `文件不存在：${entry.file}` });
            return;
        }
        const hits = [];
        source.split('\n').forEach((line, index) => {
            if (line.trim() === entry.snippet) hits.push(index + 1);
        });
        if (hits.length === 0) {
            stale.push({ ...entry, entryIndex, reason: 'snippet 在该文件中已不存在（代码改过，豁免已过期）' });
            return;
        }
        const lineMap = byFile.get(entry.file) ?? new Map();
        for (const line of hits) lineMap.set(line, entryIndex);
        byFile.set(entry.file, lineMap);
    });
    return { byFile, stale, entries: list };
}

/**
 * 分析一个能力族：成员文件数、未走通道的「处」、被逐处豁免的处数、过期豁免。
 *
 * 覆盖判定：检测点与最近 channel 命中的行距 ≤ `family.siteWindow`（默认 2）即算走通道。
 * 文件级 `family.exempt` 仍保留给「整个文件都不该被这套规则约束」的场景。
 *
 * @param {{ sources: Map<string, string>, family: object }} input
 *  - family.does：检测「做了这件事」的正则
 *  - family.channel：统一通道标记正则
 *  - family.exempt：文件级豁免（路径 → 理由）
 *  - family.siteExempt：逐处豁免数组
 *  - family.siteWindow：行距窗口（默认 2）
 * @returns {{ members: string[], splitSites: Array<object>, exemptedSiteCount: number, exemptFileCount: number, stale: Array<object> }}
 * @example
 * analyzeFamily({ sources: new Map([['a.ts', 'x.match(/第1章/)']]), family: { does: /\\.match\\(/, channel: /parseChapterNumberFromName/, siteWindow: 2 } })
 * // splitSites 长度 1（没走真源）
 */
export function analyzeFamily(input) {
    const sources = input.sources;
    const family = input.family;
    const entries = family.siteExempt ?? [];
    const built = buildSiteExemptions(sources, entries);
    const usedEntries = new Set();
    const members = [];
    const splitSites = [];
    let exemptedSiteCount = 0;
    let exemptFileCount = 0;
    const siteWindow = Number.isFinite(family.siteWindow) ? family.siteWindow : 2;

    for (const [file, source] of sources) {
        const sites = findSites(source, family.does);
        if (sites.length === 0) continue;
        members.push(file);
        if (family.exempt && family.exempt[file]) {
            exemptFileCount += 1;
            continue;
        }
        const channelLines = findSites(source, family.channel).map((site) => site.line);
        const exemptLines = built.byFile.get(file);
        for (const site of sites) {
            const entryIndex = exemptLines ? exemptLines.get(site.line) : undefined;
            if (entryIndex !== undefined) {
                usedEntries.add(entryIndex);
                exemptedSiteCount += 1;
                continue;
            }
            if (nearestChannelDistance(site.line, channelLines) <= siteWindow) continue;
            splitSites.push({ file, line: site.line, snippet: site.text });
        }
    }

    const stale = [...built.stale];
    entries.forEach((entry, entryIndex) => {
        if (usedEntries.has(entryIndex)) return;
        if (stale.some((item) => item.entryIndex === entryIndex)) return;
        stale.push({ ...entry, entryIndex, reason: '该豁免没有命中任何检测点（代码改过，豁免已过期）' });
    });

    return { members, splitSites, exemptedSiteCount, exemptFileCount, stale };
}
