/**
 * report-content-lib.mjs — 分析报告「内容合理性」校验的纯函数
 *
 * ## 为什么需要（2026-12-09）
 *
 * AR77 第九阶段连续查出四个缺陷，它们的共同特征是：
 * **任务 completed、报告写出来了，但内容是错的。**
 *
 * | 缺陷 | 报告表现 | 当时的测试为什么没拦住 |
 * |---|---|---|
 * | 162 段落索引错位 | 伏笔语义算在无关段落上 | 单测只断言 `toBeDefined` |
 * | 163 候选名噪声 | 出现「传说中的」「两柄北冥剑」 | 只断言 `length > 0` |
 * | 164 位置未归一化 | 「起 0–20%：第1-1574章」（全书 1580 章） | 没测分块合并 |
 * | 165 设定重复 | 「草原」×7、`观/草原` 拼接 | 只断言 `totalEntries > 0` |
 *
 * 结论：测试的观测面停在「有没有」，从没下沉到「值对不对」。
 *
 * ## 本库的判据设计原则
 *
 * 1. **只用结构性/自洽性判据**，不依赖具体书名或题材
 *    （换一本书、换题材同样成立）；
 * 2. **每条判据都能指出「错在哪一行」**，便于定位；
 * 3. **宁可漏报也不误报**：无法机械判定的（如「这个人名是否真实」）不做，
 *    交给人工评审或 LLM 校验路径。
 *
 * 本文件是纯函数（无 IO、无 Obsidian 依赖），供 `check-report-content.mjs`
 * 与单测共用。
 */

/** 允许的起承转合段落名 */
const QCCH_TYPES = new Set(['起', '承', '转', '合']);

/**
 * 解析报告表格行（`| a | b | c |`）。
 *
 * @param {string} line - 一行 markdown
 * @returns {string[] | null} 单元格数组（已 trim）；非表格行返回 null
 */
export function parseTableRow(line) {
    const trimmed = String(line ?? '').trim();
    if (!trimmed.startsWith('|')) return null;
    const cells = trimmed.split('|');
    // 首尾是空串（split 产物），去掉
    const body = cells.slice(1, -1).map(c => c.trim());
    return body.length > 0 ? body : null;
}

/**
 * 是否表格分隔行（`|---|:--:|`）。
 *
 * @param {string} line - 一行 markdown
 * @returns {boolean} 布尔值
 */
export function isTableSeparator(line) {
    const cells = parseTableRow(line);
    if (!cells) return false;
    return cells.every(c => /^:?-{2,}:?$/.test(c));
}

/**
 * 从报告文本里提取「起承转合结构」表。
 *
 * @param {string} markdown - 报告全文
 * @returns {Array<{type: string, startPercent: number, endPercent: number, chapterStart: number, chapterEnd: number}>}
 *   解析出的行；字段缺失的行跳过
 */
export function parseQcchTable(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const startIndex = lines.findIndex(l => l.includes('## 起承转合结构'));
    if (startIndex < 0) return [];

    const rows = [];
    let sawHeader = false;
    for (let i = startIndex + 1; i < lines.length; i += 1) {
        const line = lines[i];
        // 遇到下一个二级标题就停
        if (/^##\s/.test(line.trim())) break;
        if (isTableSeparator(line)) {
            sawHeader = true;
            continue;
        }
        if (!sawHeader) continue;
        const cells = parseTableRow(line);
        if (!cells || cells.length < 4) continue;

        const type = cells[0];
        if (!QCCH_TYPES.has(type)) continue;

        const startPercent = parsePercent(cells[1]);
        const endPercent = parsePercent(cells[2]);
        const range = parseChapterRange(cells[3]);
        if (startPercent === null || endPercent === null || range === null) continue;

        rows.push({
            type,
            startPercent,
            endPercent,
            chapterStart: range[0],
            chapterEnd: range[1],
        });
    }
    return rows;
}

/**
 * 解析百分数字符串（`35%` / `0.35` / `35`）。
 *
 * @param {string} raw - 原始文本
 * @returns {number | null} 0-100 的百分数；无法解析返回 null
 */
export function parsePercent(raw) {
    const match = /(-?\d+(?:\.\d+)?)\s*%?/.exec(String(raw ?? ''));
    if (!match) return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value)) return null;
    return value;
}

/**
 * 解析章节范围（`第1-539章` / `第 5 - 1577 章` / `第541章`）。
 *
 * @param {string} raw - 原始文本
 * @returns {[number, number] | null} 起止章节号；无法解析返回 null
 */
export function parseChapterRange(raw) {
    const text = String(raw ?? '').replace(/\s+/g, '');
    const two = /第(\d+)-(\d+)章/.exec(text);
    if (two) return [Number(two[1]), Number(two[2])];
    const one = /第(\d+)章/.exec(text);
    if (one) return [Number(one[1]), Number(one[1])];
    return null;
}

/**
 * 校验起承转合表的结构合理性。
 *
 * 判据（全部为自洽性，不依赖具体书）：
 * 1. 恰好 4 段，且依次为 起/承/转/合；
 * 2. 覆盖 [0,100]：起点 0、终点 100、相邻段首尾相接（容差 1%）；
 * 3. 每段 end ≥ start；
 * 4. 章节范围单调递增（后段章号 ≥ 前段章号）；
 * 5. **章节号与百分比成比例**：`章号 / 末章号` 与 `百分比 / 100` 的差 ≤ 8%。
 *    这一条是缺陷 164（「起 0–20%：第1-1574章」）的直接防线。
 *
 * @param {ReturnType<typeof parseQcchTable>} rows - 解析出的表行
 * @returns {string[]} 问题列表；空数组表示通过
 */
export function validateQcchTable(rows) {
    const problems = [];
    if (!Array.isArray(rows) || rows.length === 0) {
        return ['起承转合表为空或未找到（报告可能缺段或格式变化）'];
    }
    if (rows.length !== 4) {
        problems.push(`起承转合应有 4 段，实际 ${rows.length} 段`);
    }

    const expected = ['起', '承', '转', '合'];
    for (let i = 0; i < Math.min(rows.length, expected.length); i += 1) {
        if (rows[i].type !== expected[i]) {
            problems.push(`第 ${i + 1} 段应为「${expected[i]}」，实际「${rows[i].type}」`);
        }
    }

    const tolerance = 1;
    if (Math.abs(rows[0].startPercent - 0) > tolerance) {
        problems.push(`首段起始位置应为 0%，实际 ${rows[0].startPercent}%`);
    }
    const last = rows[rows.length - 1];
    if (Math.abs(last.endPercent - 100) > tolerance) {
        problems.push(`末段结束位置应为 100%，实际 ${last.endPercent}%`);
    }

    for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i];
        if (row.endPercent < row.startPercent) {
            problems.push(`第 ${i + 1} 段（${row.type}）结束位置 ${row.endPercent}% < 起始 ${row.startPercent}%`);
        }
        if (i > 0) {
            const prev = rows[i - 1];
            if (Math.abs(row.startPercent - prev.endPercent) > tolerance) {
                problems.push(
                    `第 ${i} 段结束 ${prev.endPercent}% 与第 ${i + 1} 段起始 ${row.startPercent}% 不连续`
                );
            }
            if (row.chapterStart < prev.chapterStart) {
                problems.push(
                    `第 ${i + 1} 段章节起始 ${row.chapterStart} 小于前段 ${prev.chapterStart}（章节范围应单调递增）`
                );
            }
        }
    }

    // 章节号与百分比成比例（缺陷 164 的防线）
    const maxChapter = Math.max(...rows.map(r => r.chapterEnd));
    if (maxChapter > 0) {
        const proportionalTolerance = 8; // 百分点
        for (const row of rows) {
            const percent = (row.chapterEnd / maxChapter) * 100;
            const diff = Math.abs(percent - row.endPercent);
            if (diff > proportionalTolerance) {
                problems.push(
                    `${row.type} 段：章节范围到第 ${row.chapterEnd} 章（占总章数 ${percent.toFixed(1)}%），`
                    + `但位置写的是 ${row.endPercent}% —— 差 ${diff.toFixed(1)} 个百分点，疑似分块位置未换算`
                );
            }
        }
    }

    return problems;
}

/**
 * 从报告里提取「世界观设定 → 设定列表」表的条目名。
 *
 * @param {string} markdown - 报告全文
 * @returns {string[]} 条目名（保持出现顺序）
 */
export function parseWorldbuildingNames(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    // 优先定位「### 设定列表」这个小标题（真正含表格的位置）；
    // 找不到时退回「## 世界观设定」。
    let sectionStart = lines.findIndex(l => l.includes('### 设定列表'));
    if (sectionStart < 0) sectionStart = lines.findIndex(l => l.includes('## 世界观设定'));
    if (sectionStart < 0) return [];

    const names = [];
    let sawHeader = false;
    for (let i = sectionStart + 1; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        // 只在**同级或更高级**标题处退出；`### 设定列表` 自身已跳过，
        // 后续 `## xxx` 才是真正的节结束（缺陷：旧实现把 `###` 也当结束，
        // 导致从 `## 世界观设定` 起读时立刻被 `### 设定列表` 打断，解析 0 条）。
        if (/^##\s/.test(trimmed) && !/^###/.test(trimmed)) break;
        if (isTableSeparator(lines[i])) {
            sawHeader = true;
            continue;
        }
        if (!sawHeader) continue;
        const cells = parseTableRow(lines[i]);
        if (!cells || cells.length < 2) continue;
        // 列序：序号 | 名称 | 类别 | ...
        if (!/^\d+$/.test(cells[0])) continue;
        const name = cells[1];
        if (name) names.push(name);
    }
    return names;
}

/**
 * 校验世界观设定条目名的质量。
 *
 * 判据（缺陷 165 的直接防线）：
 * 1. 无重复（同名只应出现一次）；
 * 2. 无斜杠拼接（`观/草原` 这类是多实体被捏成一个）；
 * 3. 无单字条目（中文单字几乎都是词素）；
 * 4. 无结构助词结尾（`传说中的` 这类是修饰短语）。
 *
 * @param {string[]} names - 条目名数组
 * @returns {string[]} 问题列表；空数组表示通过
 */
export function validateWorldbuildingNames(names) {
    const problems = [];
    if (!Array.isArray(names)) return ['设定列表解析失败'];
    // 解析到 0 条 = 这里的校验什么也没做。若不报错就是假绿
    //（实测踩过：解析器因节结束判据错误返回 0 条，整份含大量重复的坏报告被「通过」）。
    // 但空结果本身可能是合法的（小书没有世界观条目），所以只在
    // `validateReport` 里两个表都解析为空时才判失败——见该函数。
    if (names.length === 0) return [];

    const seen = new Map();
    for (const name of names) {
        seen.set(name, (seen.get(name) ?? 0) + 1);
    }
    const duplicates = [...seen.entries()].filter(([, count]) => count > 1);
    if (duplicates.length > 0) {
        const sample = duplicates.slice(0, 5).map(([name, count]) => `「${name}」×${count}`).join('、');
        problems.push(`设定条目重复 ${duplicates.length} 个：${sample}`);
    }

    const withSlash = names.filter(n => n.includes('/'));
    if (withSlash.length > 0) {
        problems.push(`设定条目含斜杠拼接 ${withSlash.length} 个：${withSlash.slice(0, 5).join('、')}`);
    }

    const singleChar = names.filter(n => n.length < 2);
    if (singleChar.length > 0) {
        problems.push(`设定条目含单字 ${singleChar.length} 个：${singleChar.slice(0, 5).join('、')}`);
    }

    const particleEnd = names.filter(n => /[的得之着了]$/.test(n));
    if (particleEnd.length > 0) {
        problems.push(`设定条目以结构助词结尾 ${particleEnd.length} 个：${particleEnd.slice(0, 5).join('、')}`);
    }

    return problems;
}

/**
 * 从报告里提取「伏笔详情」或「伏笔列表」表的条目名。
 *
 * @param {string} markdown - 报告全文
 * @returns {string[]} 条目名
 */
export function parseForeshadowNames(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const sectionStart = lines.findIndex(l => /^##\s*伏笔(详情|列表)/.test(l.trim()));
    if (sectionStart < 0) return [];

    const names = [];
    let sawHeader = false;
    for (let i = sectionStart + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^##\s/.test(line.trim())) break;
        if (isTableSeparator(line)) {
            sawHeader = true;
            continue;
        }
        if (!sawHeader) continue;
        const cells = parseTableRow(line);
        if (!cells || cells.length < 2) continue;
        // 列序：序号 | 名称 | 类型 | ...
        if (!/^\d+$/.test(cells[0])) continue;
        const name = cells[1];
        if (name) names.push(name);
    }
    return names;
}

/**
 * 校验伏笔条目名的质量。
 *
 * 判据（缺陷 163 的直接防线）：
 * 1. 无重复；
 * 2. 不以数量词开头（`两柄北冥剑`）；
 * 3. 不以结构助词结尾（`传说中的`）；
 * 4. 不含结构助词（`入阶的法宝`）。
 *
 * @param {string[]} names - 条目名数组
 * @returns {string[]} 问题列表；空数组表示通过
 */
export function validateForeshadowNames(names) {
    const problems = [];
    if (!Array.isArray(names)) return ['伏笔列表解析失败'];

    const seen = new Map();
    for (const name of names) {
        seen.set(name, (seen.get(name) ?? 0) + 1);
    }
    const duplicates = [...seen.entries()].filter(([, count]) => count > 1);
    if (duplicates.length > 0) {
        const sample = duplicates.slice(0, 5).map(([name, count]) => `「${name}」×${count}`).join('、');
        problems.push(`伏笔条目重复 ${duplicates.length} 个：${sample}`);
    }

    const quantityPrefix = names.filter(n => /^[两三四五六七八九十几数半][柄件把本枚颗张道口只头条]/.test(n));
    if (quantityPrefix.length > 0) {
        problems.push(`伏笔条目以数量词开头 ${quantityPrefix.length} 个：${quantityPrefix.slice(0, 5).join('、')}`);
    }

    const particleEnd = names.filter(n => /[的得之着了]$/.test(n));
    if (particleEnd.length > 0) {
        problems.push(`伏笔条目以结构助词结尾 ${particleEnd.length} 个：${particleEnd.slice(0, 5).join('、')}`);
    }

    const particleInside = names.filter(n => /[的之得]/.test(n));
    if (particleInside.length > 0) {
        problems.push(`伏笔条目含结构助词 ${particleInside.length} 个：${particleInside.slice(0, 5).join('、')}`);
    }

    return problems;
}

/**
 * 校验一份报告的整体内容合理性。
 *
 * @param {object} input - 输入
 * @param {string} input.name - 报告名（用于错误信息）
 * @param {string} input.markdown - 报告全文
 * @param {'structure' | 'foreshadow'} input.kind - 报告类型
 * @returns {string[]} 问题列表；空数组表示通过
 */
export function validateReport({ name, markdown, kind }) {
    const problems = [];
    const text = String(markdown ?? '');
    if (text.trim().length === 0) {
        return [`${name}: 报告为空`];
    }

    if (kind === 'structure') {
        problems.push(...validateQcchTable(parseQcchTable(text)));
    } else if (kind === 'foreshadow') {
        const worldbuildingNames = parseWorldbuildingNames(text);
        const foreshadowNames = parseForeshadowNames(text);

        // 假绿防线（AR77 第九阶段实踩）：解析器一旦失效就返回空数组，
        // 而「空数组无问题」等于「通过」——整份坏报告被放行。
        // 所以两张表都解析为空时直接判失败，提示可能是格式变化或解析器坏了。
        if (worldbuildingNames.length === 0 && foreshadowNames.length === 0) {
            return [
                `${name}: 伏笔报告里「设定列表」与「伏笔列表」都没解析到条目`
                + '（报告缺表 / 格式变化 / 解析器失效——此时校验无意义，按失败处理）',
            ];
        }

        problems.push(...validateWorldbuildingNames(worldbuildingNames));
        problems.push(...validateForeshadowNames(foreshadowNames));
    } else {
        problems.push(`${name}: 未知报告类型「${kind}」`);
    }

    return problems.map(problem => `${name}: ${problem}`);
}
