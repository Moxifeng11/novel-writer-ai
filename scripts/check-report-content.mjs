#!/usr/bin/env node
/**
 * check-report-content.mjs — 分析报告「内容合理性」门禁
 *
 * ## 为什么需要（2026-12-09，AR77 第九阶段复盘）
 *
 * 连续四个缺陷的共同特征：**任务 completed、报告写出来了，但内容是错的。**
 *
 * | 缺陷 | 报告表现 | 当时的测试为什么没拦住 |
 * |---|---|---|
 * | 162 段落索引错位 | 伏笔语义算在无关段落 | 单测只断言 `toBeDefined` |
 * | 163 候选名噪声 | 「传说中的」「两柄北冥剑」 | 只断言 `length > 0` |
 * | 164 位置未归一化 | 「起 0–20%：第1-1574章」 | 没测分块合并 |
 * | 165 设定重复 | 「草原」×7、`观/草原` | 只断言 `totalEntries > 0` |
 *
 * 根因是**观测面停在「有没有」，没下沉到「值对不对」**。本门禁把
 * 「报告内容自洽」变成提交前必须通过的机械断言。
 *
 * ## 校验对象
 *
 * `tests/fixtures/reports/` 下的报告样本（真实产出的脱敏片段，或人工构造的
 * 等价样本）。每份 fixture 头部用注释声明类型：
 *
 * ```html
 * <!-- report-kind: structure -->
 * ```
 *
 * ## 判定方式
 *
 * 对每份 fixture 跑 `validateReport()`。校验规则见 `scripts/lib/report-content-lib.mjs`
 * 的 `validateQcchTable` / `validateWorldbuildingNames` / `validateForeshadowNames`。
 *
 * **同时做反向自检**：`tests/fixtures/reports/_negative/` 下的「已知坏样本」
 * 必须被判出问题——否则说明门禁本身失效（假绿）。
 *
 * ## 用法
 *
 * ```
 * node scripts/check-report-content.mjs            # 校验（默认）
 * node scripts/check-report-content.mjs --json     # 机器可读
 * node scripts/check-report-content.mjs --verbose  # 打印每份样本的判定过程
 * ```
 *
 * 退出码：0 通过 / 1 失败 / 2 前置缺失（fixture 目录不存在或为空）
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { validateReport } from './lib/report-content-lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_DIR = path.join(ROOT, 'tests', 'fixtures', 'reports');
const NEGATIVE_DIR = path.join(FIXTURE_DIR, '_negative');
const ARGS = process.argv.slice(2);
const AS_JSON = ARGS.includes('--json');
const VERBOSE = ARGS.includes('--verbose');

/**
 * 从 fixture 头部读类型声明。
 *
 * @param {string} text - 文件内容
 * @returns {'structure' | 'foreshadow' | null} 类型；未声明返回 null
 */
function readKind(text) {
    const match = /<!--\s*report-kind:\s*([a-z]+)\s*-->/.exec(text);
    if (!match) return null;
    const kind = match[1];
    const VALID = ['structure', 'foreshadow', 'character', 'technique', 'readability', 'commercial'];
    return VALID.includes(kind) ? kind : null;
}

/**
 * 收集目录下的 .md 文件。
 *
 * @param {string} dir - 目录
 * @returns {string[]} 文件完整路径
 */
function listMarkdown(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
        .filter(name => name.endsWith('.md'))
        .map(name => path.join(dir, name))
        .sort();
}

/**
 * 校验单份 fixture。
 *
 * @param {string} filePath - 文件路径
 * @returns {{file: string, kind: string | null, problems: string[]}}
 */
function checkFixture(filePath) {
    const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
    const text = fs.readFileSync(filePath, 'utf8');
    const kind = readKind(text);
    if (!kind) {
        return { file: rel, kind: null, problems: [`${rel}: 缺少 <!-- report-kind: structure|foreshadow --> 声明`] };
    }
    const problems = validateReport({ name: rel, markdown: text, kind });
    return { file: rel, kind, problems };
}

const positives = listMarkdown(FIXTURE_DIR);
const negatives = listMarkdown(NEGATIVE_DIR);

if (positives.length === 0) {
    console.error('[report-content] ❌ 前置缺失：tests/fixtures/reports/ 下没有 .md 样本');
    console.error('  门禁不能空跑——没有样本就等于没有校验。请添加真实产出片段作为 fixture。');
    process.exit(2);
}

const positiveResults = positives.map(checkFixture);
const positivesFailed = positiveResults.filter(r => r.problems.length > 0);

// 反向自检：已知坏样本必须被判出问题
const negativeResults = negatives.map(filePath => {
    const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
    const text = fs.readFileSync(filePath, 'utf8');
    const kind = readKind(text);
    if (!kind) {
        return { file: rel, detected: false, note: '缺少 report-kind 声明' };
    }
    const problems = validateReport({ name: rel, markdown: text, kind });
    return { file: rel, detected: problems.length > 0, note: problems[0] ?? '' };
});
const negativesMissed = negativeResults.filter(r => !r.detected);

if (AS_JSON) {
    console.log(JSON.stringify({
        positives: positiveResults,
        negatives: negativeResults,
        ok: positivesFailed.length === 0 && negativesMissed.length === 0,
    }, null, 2));
    process.exit(positivesFailed.length === 0 && negativesMissed.length === 0 ? 0 : 1);
}

if (VERBOSE) {
    for (const result of positiveResults) {
        console.log(`[report-content] ${result.problems.length === 0 ? '✅' : '❌'} ${result.file}（${result.kind}）`);
        for (const problem of result.problems) console.log(`    - ${problem}`);
    }
    for (const result of negativeResults) {
        console.log(`[report-content] 反向自检 ${result.detected ? '✅ 已拦下' : '❌ 漏过'} ${result.file}`);
    }
}

if (positivesFailed.length > 0) {
    console.error(`[report-content] ❌ 报告内容不合理（${positivesFailed.length}/${positiveResults.length} 份）：`);
    for (const result of positivesFailed) {
        for (const problem of result.problems) console.error(`  - ${problem}`);
    }
    console.error('  判据见 scripts/lib/report-content-lib.mjs 文件头：');
    console.error('  · 起承转合：4 段齐全、覆盖 0–100%、连续、章节号与百分比成比例');
    console.error('  · 世界观：无重复、无斜杠拼接、无单字、无以结构助词结尾');
    console.error('  · 伏笔：无重复、无数量词开头、无结构助词');
    process.exit(1);
}

if (negativesMissed.length > 0) {
    console.error(`[report-content] ❌ 反向自检失败：${negativesMissed.length} 份已知坏样本未被拦下`);
    for (const result of negativesMissed) {
        console.error(`  - ${result.file}（${result.note}）`);
    }
    console.error('  这说明门禁本身失效（假绿），必须修判据。');
    process.exit(1);
}

console.log(
    `[report-content] ✅ 通过：${positiveResults.length} 份报告内容合理`
    + (negativeResults.length > 0 ? `，${negativeResults.length} 份已知坏样本全部拦下` : ''),
);
process.exit(0);
