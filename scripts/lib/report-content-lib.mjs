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

import { checkSaturation, parseNumericColumn } from './report-content-saturation.mjs';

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
        // 缺陷 168 防线：重要程度不得饱和（修复前 16/20 条都是 100%）
        problems.push(...checkSaturation(
            parseNumericColumn(text, { sectionPattern: '^##\\s*伏笔列表', columnLabel: '重要程度' }),
            { label: '伏笔「重要程度」', maxValue: 100 },
        ));
    } else if (kind === 'character') {
        problems.push(...validateCharacterReport(text));
        // 缺陷 168 防线：综合得分与关键子项不得饱和
        problems.push(...checkSaturation(
            parseNumericColumn(text, { sectionPattern: '^##\\s*角色重要度排行', columnLabel: '综合得分' }),
            { label: '角色「综合得分」', maxValue: 100 },
        ));
        problems.push(...checkSaturation(
            parseNumericColumn(text, { sectionPattern: '^##\\s*角色重要度排行', columnLabel: '剧情推动' }),
            { label: '角色「剧情推动」', maxValue: 100 },
        ));
    } else if (kind === 'technique') {
        problems.push(...validateTechniqueReport(text));
        // 缺陷 168 防线：置信度不得饱和
        problems.push(...checkSaturation(
            parseNumericColumn(text, { sectionPattern: '^##\\s*Top\\s*\\d*\\s*最常用技巧', columnLabel: '置信度' }),
            { label: '技巧「置信度」', maxValue: 100 },
        ));
        problems.push(...checkSaturation(
            parseNumericColumn(text, { sectionPattern: '^##\\s*Top\\s*\\d*\\s*最常用技巧', columnLabel: '质量分' }),
            { label: '技巧「质量分」', maxValue: 100 },
        ));
    } else if (kind === 'readability') {
        problems.push(...validateReadabilityReport(text));
    } else if (kind === 'commercial') {
        problems.push(...validateCommercialReport(text));
    } else {
        problems.push(`${name}: 未知报告类型「${kind}」`);
    }

    return problems.map(problem => `${name}: ${problem}`);
}
// ============================================================
// 6. 人设提取 / 写作技巧 / 可读性 / 商业价值 的判据（2026-12-09 扩展）
//
// 设计原则同前：只做**能机械判定且换题材成立**的自洽性检查。
// 「这个名词是否真角色」这类语义判定不在此做（交给 LLM 校验路径）；
// 这里抓的是「数字自相矛盾」「表头写了却全是 0」「分布之和 ≠ 总数」。
// ============================================================

/**
 * 从报告某个小节里读一个数值字段（如「总人物数：**922**」）。
 *
 * @param {string} markdown - 报告全文
 * @param {string} sectionTitle - 小节标题（含 ##）
 * @param {string} label - 字段名
 * @returns {number | null} 数值；未找到返回 null
 */
export function parseSectionNumber(markdown, sectionTitle, label) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const start = lines.findIndex(l => l.includes(sectionTitle));
    if (start < 0) return null;
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped + '\\s*[:：]\\s*\\**\\s*(-?\\d+(?:\\.\\d+)?)');
    for (let i = start + 1; i < lines.length; i += 1) {
        if (/^##\s/.test(lines[i].trim())) break;
        const match = re.exec(lines[i]);
        if (match) return Number(match[1]);
    }
    return null;
}

/**
 * 解析「角色重要度排行」表。
 *
 * 列序：排名 | 姓名 | 分级 | 综合得分 | 出场占比 | 对话占比 | 剧情推动 | 关系中心 | 视角占比
 *
 * @param {string} markdown - 报告全文
 * @returns {Array<{rank: number, name: string, grade: string, score: number}>}
 */
export function parseCharacterRanking(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const start = lines.findIndex(l => l.includes('## 角色重要度排行'));
    if (start < 0) return [];

    const rows = [];
    let sawHeader = false;
    for (let i = start + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^##\s/.test(line.trim())) break;
        if (isTableSeparator(line)) { sawHeader = true; continue; }
        if (!sawHeader) continue;
        const cells = parseTableRow(line);
        if (!cells || cells.length < 4) continue;
        if (!/^\d+$/.test(cells[0])) continue;
        rows.push({
            rank: Number(cells[0]),
            name: cells[1],
            grade: cells[2],
            score: Number(cells[3]),
        });
    }
    return rows;
}

/**
 * 校验人设提取报告的自洽性。
 *
 * 判据：
 * 1. 排行表非空（解析 0 条 = 校验无意义，按失败）；
 * 2. 排名从 1 连续递增；
 * 3. 姓名不重复（同人出现两次 = 合并缺陷）；
 * 4. 综合得分在 0–100；
 * 5. 得分随排名单调不增（第 10 名高于第 1 名 = 排序失效）；
 * 6. 「人物统计」的主角数量与排行表 grade=主角 行数一致；
 * 7. 总人物数不小于排行表行数。
 *
 * @param {string} markdown - 报告全文
 * @returns {string[]} 问题列表
 */
export function validateCharacterReport(markdown) {
    const problems = [];
    const rows = parseCharacterRanking(markdown);

    if (rows.length === 0) {
        return ['人设报告「角色重要度排行」未解析到任何行（缺表 / 格式变化 / 校验无意义，按失败处理）'];
    }

    for (let i = 0; i < rows.length; i += 1) {
        if (rows[i].rank !== i + 1) {
            problems.push(`排行表第 ${i + 1} 行排名为 ${rows[i].rank}，应为 ${i + 1}（排名不连续）`);
        }
    }

    const seen = new Map();
    for (const row of rows) seen.set(row.name, (seen.get(row.name) ?? 0) + 1);
    const duplicates = [...seen.entries()].filter(([, c]) => c > 1);
    if (duplicates.length > 0) {
        problems.push(`排行表姓名重复 ${duplicates.length} 个：${duplicates.slice(0, 5).map(([n, c]) => `「${n}」×${c}`).join('、')}`);
    }

    const outOfRange = rows.filter(r => !Number.isFinite(r.score) || r.score < 0 || r.score > 100);
    if (outOfRange.length > 0) {
        problems.push(`综合得分超出 0–100 的 ${outOfRange.length} 行：${outOfRange.slice(0, 3).map(r => `${r.name}=${r.score}`).join('、')}`);
    }

    for (let i = 1; i < rows.length; i += 1) {
        if (rows[i].score > rows[i - 1].score + 1e-6) {
            problems.push(
                `第 ${i + 1} 名 ${rows[i].name}（${rows[i].score}）高于第 ${i} 名 ${rows[i - 1].name}（${rows[i - 1].score}）—— 排序失效`
            );
            break;
        }
    }

    const protagonists = rows.filter(r => r.grade === '主角').length;
    const declaredProtagonists = parseSectionNumber(markdown, '## 人物统计', '主角数量');
    if (declaredProtagonists !== null && protagonists > 0 && declaredProtagonists !== protagonists) {
        problems.push(`「人物统计」写主角 ${declaredProtagonists} 个，但排行表里有 ${protagonists} 个 grade=主角`);
    }

    const totalCharacters = parseSectionNumber(markdown, '## 人物统计', '总人物数');
    if (totalCharacters !== null && totalCharacters < rows.length) {
        problems.push(`「人物统计」写总人物数 ${totalCharacters}，却少于排行表行数 ${rows.length}`);
    }

    return problems;
}

/**
 * 解析「分类分布」表（分类 → 数量）。
 *
 * @param {string} markdown - 报告全文
 * @returns {Array<{category: string, count: number}>}
 */
export function parseCategoryDistribution(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const start = lines.findIndex(l => l.includes('## 分类分布'));
    if (start < 0) return [];

    const rows = [];
    let sawHeader = false;
    for (let i = start + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^##\s/.test(line.trim())) break;
        if (isTableSeparator(line)) { sawHeader = true; continue; }
        if (!sawHeader) continue;
        const cells = parseTableRow(line);
        if (!cells || cells.length < 2) continue;
        const count = Number(cells[1]);
        if (!Number.isFinite(count)) continue;
        rows.push({ category: cells[0], count });
    }
    return rows;
}

/**
 * 解析「Top N 最常用技巧」表。
 *
 * 列序：排名 | 技巧名称 | 分类 | 出现次数 | 置信度 | 质量分 | 题材权重
 *
 * @param {string} markdown - 报告全文
 * @returns {Array<{rank: number, name: string, occurrences: number, confidence: number, quality: number}>}
 */
export function parseTechniqueRanking(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const start = lines.findIndex(l => /^##\s*Top\s*\d*\s*最常用技巧/.test(l.trim()));
    if (start < 0) return [];

    const rows = [];
    let sawHeader = false;
    for (let i = start + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^##\s/.test(line.trim())) break;
        if (isTableSeparator(line)) { sawHeader = true; continue; }
        if (!sawHeader) continue;
        const cells = parseTableRow(line);
        if (!cells || cells.length < 4) continue;
        if (!/^\d+$/.test(cells[0])) continue;
        const confidence = parsePercent(cells[4] ?? '');
        const quality = parsePercent(cells[5] ?? '');
        rows.push({
            rank: Number(cells[0]),
            name: cells[1],
            occurrences: Number(cells[3]),
            confidence: confidence === null ? NaN : confidence,
            quality: quality === null ? NaN : quality,
        });
    }
    return rows;
}

/**
 * 校验写作技巧报告的自洽性。
 *
 * 判据：
 * 1. Top 技巧表非空；
 * 2. 排名从 1 连续；
 * 3. 出现次数为正整数（0/负数 = 统计没跑）；
 * 4. 置信度 / 质量分在 0–100；
 * 5. 分类分布之和 ≥ Top 表条数（分布与列表脱节 = 汇总缺陷）。
 *
 * @param {string} markdown - 报告全文
 * @returns {string[]} 问题列表
 */
export function validateTechniqueReport(markdown) {
    const problems = [];
    const rows = parseTechniqueRanking(markdown);

    if (rows.length === 0) {
        return ['写作技巧报告「Top 最常用技巧」未解析到任何行（缺表 / 格式变化 / 校验无意义，按失败处理）'];
    }

    for (let i = 0; i < rows.length; i += 1) {
        if (rows[i].rank !== i + 1) {
            problems.push(`技巧表第 ${i + 1} 行排名为 ${rows[i].rank}，应为 ${i + 1}`);
        }
    }

    const zeroOccurrences = rows.filter(r => !Number.isFinite(r.occurrences) || r.occurrences <= 0);
    if (zeroOccurrences.length > 0) {
        problems.push(
            `出现次数 ≤ 0 的技巧 ${zeroOccurrences.length} 个：${zeroOccurrences.slice(0, 3).map(r => `${r.name}=${r.occurrences}`).join('、')}`
        );
    }

    const badConfidence = rows.filter(r => !Number.isFinite(r.confidence) || r.confidence < 0 || r.confidence > 100);
    if (badConfidence.length > 0) {
        problems.push(`置信度超出 0–100 的 ${badConfidence.length} 个：${badConfidence.slice(0, 3).map(r => r.name).join('、')}`);
    }

    const badQuality = rows.filter(r => Number.isFinite(r.quality) && (r.quality < 0 || r.quality > 100));
    if (badQuality.length > 0) {
        problems.push(`质量分超出 0–100 的 ${badQuality.length} 个：${badQuality.slice(0, 3).map(r => r.name).join('、')}`);
    }

    const distribution = parseCategoryDistribution(markdown);
    if (distribution.length > 0) {
        const sum = distribution.reduce((acc, r) => acc + r.count, 0);
        if (sum > 0 && sum < rows.length) {
            problems.push(`分类分布之和 ${sum} 小于 Top 表条数 ${rows.length}（分布统计与列表脱节）`);
        }
    }

    return problems;
}

/**
 * 解析「各章详情」表（章节 | 字数 | 冲突密度 | 钩子强度 | 备注）。
 *
 * @param {string} markdown - 报告全文
 * @returns {Array<{chapter: string, wordCount: number}>}
 */
export function parseChapterDetails(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const start = lines.findIndex(l => l.includes('### 各章详情'));
    if (start < 0) return [];

    const rows = [];
    let sawHeader = false;
    for (let i = start + 1; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (/^#{1,3}\s/.test(trimmed)) break;
        if (isTableSeparator(lines[i])) { sawHeader = true; continue; }
        if (!sawHeader) continue;
        const cells = parseTableRow(lines[i]);
        if (!cells || cells.length < 2) continue;
        if (!cells[0].includes('章')) continue;
        rows.push({ chapter: cells[0], wordCount: Number(cells[1]) });
    }
    return rows;
}

/**
 * 校验商业价值报告的自洽性。
 *
 * 判据（真实坏数据直接检验）：
 * 1. 「各章详情」非空；
 * 2. **章节字数不得全为 0** —— 实测真实 73 万字书稿的报告里三章字数全 0，
 *    这是「统计没跑就渲染」的典型形态；
 * 3. 章节字数为负（非法值）。
 *
 * @param {string} markdown - 报告全文
 * @returns {string[]} 问题列表
 */
export function validateCommercialReport(markdown) {
    const problems = [];
    const rows = parseChapterDetails(markdown);

    if (rows.length === 0) {
        return ['商业价值报告「各章详情」未解析到任何行（缺表 / 格式变化 / 校验无意义，按失败处理）'];
    }

    if (rows.every(r => !Number.isFinite(r.wordCount) || r.wordCount === 0)) {
        problems.push(
            `「各章详情」${rows.length} 章的字数全为 0 —— 章节统计没有真正执行（真实书稿不可能每章 0 字）`
        );
    }

    const negative = rows.filter(r => Number.isFinite(r.wordCount) && r.wordCount < 0);
    if (negative.length > 0) {
        problems.push(`章节字数为负的 ${negative.length} 章：${negative.slice(0, 3).map(r => r.chapter).join('、')}`);
    }

    return problems;
}

/**
 * 解析「六维检测」（维度名 → 分数）。
 *
 * @param {string} markdown - 报告全文
 * @returns {Array<{name: string, score: number}>}
 */
export function parseReadabilityDimensions(markdown) {
    const lines = String(markdown ?? '').split(/\r?\n/);
    const start = lines.findIndex(l => l.includes('### 六维检测'));
    if (start < 0) return [];

    const rows = [];
    for (let i = start + 1; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (/^#{2,3}\s/.test(trimmed)) break;
        const match = /^-\s*\*\*([^*]+)\*\*\s*[:：]\s*(-?\d+(?:\.\d+)?)\s*分/.exec(trimmed);
        if (match) rows.push({ name: match[1].trim(), score: Number(match[2]) });
    }
    return rows;
}

/**
 * 校验可读性报告的自洽性。
 *
 * 判据：
 * 1. 六维检测至少解析到 3 个维度（少于此 = 报告残缺）；
 * 2. 每维分数在 0–100；
 * 3. 各维分数不得全为 0（全 0 = 检测没跑）；
 * 4. 「AI 痕迹率」在 0–100。
 *
 * @param {string} markdown - 报告全文
 * @returns {string[]} 问题列表
 */
export function validateReadabilityReport(markdown) {
    const problems = [];
    const dims = parseReadabilityDimensions(markdown);

    if (dims.length < 3) {
        return [`可读性报告「六维检测」只解析到 ${dims.length} 个维度（应 ≥ 3；报告残缺或格式变化）`];
    }

    const outOfRange = dims.filter(d => !Number.isFinite(d.score) || d.score < 0 || d.score > 100);
    if (outOfRange.length > 0) {
        problems.push(`维度分数超出 0–100：${outOfRange.slice(0, 3).map(d => `${d.name}=${d.score}`).join('、')}`);
    }

    if (dims.every(d => d.score === 0)) {
        problems.push('六维检测的分数全为 0 —— 检测没有真正执行');
    }

    const rateMatch = /AI\s*痕迹率\s*[:：]\s*\**\s*(-?\d+(?:\.\d+)?)/.exec(String(markdown ?? ''));
    if (rateMatch) {
        const rate = Number(rateMatch[1]);
        if (rate < 0 || rate > 100) {
            problems.push(`AI 痕迹率 ${rate} 超出 0–100`);
        }
    }

    return problems;
}
