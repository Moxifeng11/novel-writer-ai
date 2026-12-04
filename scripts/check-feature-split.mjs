#!/usr/bin/env node
/**
 * check-feature-split.mjs — 同类能力「多套实现」检测（R-A8）
 *
 * ## 为什么需要
 *
 * 本仓反复出现同一类缺陷：**同一个功能在 A 入口生效、在 B 入口不生效**。
 * 已实踩的例子：
 * - `writeContextModules` 赋值了但无模板消费（死变量）；
 * - 续写弹窗自写简化 prompt，绕过专注模式/视角/衔接/侧重/节奏；
 * - 20 个正文写入入口、6 个生成入口，只有 2 个接入新机制。
 *
 * 每个单独看都「能跑」，合起来就是「用户改了设置，某些地方没反应」——
 * 这正是用户说的「功能相互掣肘」。
 *
 * ## 检测模型
 *
 * 定义「能力族」（capability family）：一类必须走统一通道的能力。
 * 每个族给出：
 * - `members`：所有实现该能力的文件（由扫描规则匹配）；
 * - `channel`：统一通道的判定标记（如 `buildContextPrompt`、`bodyMinWordsForWrite`）；
 * - `exempt`：合理例外（附理由）。
 *
 * 输出：某族中「做了这件事但没走通道」的文件清单。
 *
 * ## 用法
 *
 * ```bash
 * node scripts/check-feature-split.mjs            # 报告模式（不阻断）
 * node scripts/check-feature-split.mjs --check    # 门禁模式（有分裂则非零）
 * ```
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const checkMode = process.argv.includes('--check');

/** 扫描范围 */
const SCAN_DIRS = ['ui', 'engine', 'services', 'shared', 'core', 'domains', 'utils'];

/** 排除：测试替身、生成物、迁移脚本 */
const EXCLUDE = [/tests\//, /\.generated\.ts$/, /__mocks__/];

/** 递归列出 .ts 文件 */
function* walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(full);
        else if (full.endsWith('.ts')) yield full;
    }
}

const files = SCAN_DIRS
    .flatMap(dir => [...walk(path.join(root, dir))])
    .map(f => ({ abs: f, rel: path.relative(root, f).split(path.sep).join('/') }))
    .filter(f => !EXCLUDE.some(re => re.test(f.rel)));

const sources = new Map(files.map(f => [f.rel, fs.readFileSync(f.abs, 'utf8')]));

/**
 * 能力族定义。
 *
 * 每个族三要素：
 * - `does`：正则 —— 该文件「做了这件事」；
 * - `channel`：正则 —— 该文件「走了统一通道」；
 * - `exempt`：{ 路径: 理由 } —— 合理例外（必须写清为什么）。
 */
const FAMILIES = [
    {
        id: 'body-generation-context',
        title: '正文生成：必须接入上下文模块 + 生成选项',
        why: '同一个「专注模式/视角/侧重/节奏」设置，不应在某些生成入口失效',
        // 「生成正文」的判定必须是「产出正文并落盘」，而不是「调了 AI」——
        // 大纲生成、分析报告、蒸馏也调 AI，但它们不产正文，不受这套设置约束。
        does: /new BodyWriter|BodyWriter\(\{|bodyWriter\.write|writeChapter\(/,
        channel: /buildContextPrompt|writeContextModules|generationOptionsPrompt|applyBodyContextInjection/,
        exempt: {
            'engine/body-writer.ts': '正文写入器本身：它接收已组装好的 prompt，不负责注入上下文',
            'engine/body-writer/': '同上（目录内文件）',
        },
    },
    {
        id: 'word-gate',
        title: '字数门禁：必须走 bodyMinWordsForWrite',
        why: '自由写作模式返回 undefined；各处自算会让「自由写作」在部分入口失效',
        does: /minWords\s*[:=]|bodyMinWordsFromTarget\s*\(/,
        channel: /bodyMinWordsForWrite/,
        exempt: {
            'shared/thresholds.ts': '真源本身',
            'shared/free-write.ts': '只提供常量',
            'ui/states/chapter-state-manager.ts': '状态机只记录字数，不做门禁判定',
            'engine/step-validator.ts': '校验器接收已算好的 minWords 参数，不自己算',
        },
    },
    {
        id: 'chapter-status',
        title: '章节状态判定：必须走 chapter-status',
        why: '状态值有 settled/已结算/已完稿 等多种写法，各处硬比较会漏判',
        does: /status\s*===\s*['"](settled|written|已结算|已完稿|已写)['"]/,
        channel: /isChapterSettledText|isWrittenOrSettledStatus|isSettledStatus|normalizeChapterStatus|parseChapterStatus/,
        exempt: {
            'shared/chapter-status.ts': '真源本身',
            'engine/repository/domain/value-objects/chapter-status.ts': '领域值对象，真源的一部分',
        },
    },
    {
        id: 'unit-path-parse',
        title: '章/节/集序号解析：必须走 mode-content',
        why: '自写正则在「第02节/第2节 开端」等变体上会漏判（R-A5 已登记）',
        // 只认「用正则从路径/文件名里取序号」的写法；单纯出现「第N章」字面量不算
        does: /\.match\(\s*\/[^/]*第\s*[（(]?\\?d/,
        channel: /parseModeUnitPath|parseBodyPathVolume|parseChapterNumberFromName/,
        exempt: {
            'shared/mode-content.ts': '真源本身',
            'shared/paths.ts': '路径构造函数，按序号拼字符串而非解析',
            'shared/format-constants.ts': '正则常量定义处，供他人引用',
        },
    },
];

/** 逐族分析 */
const results = [];
for (const family of FAMILIES) {
    const members = [];
    const split = [];

    for (const [rel, src] of sources) {
        if (family.scope && !family.scope.test(rel) && !family.scope.test(src)) continue;
        if (!family.does.test(src)) continue;
        members.push(rel);
        const exempt = family.exempt[rel];
        if (exempt) continue;
        if (!family.channel.test(src)) split.push(rel);
    }

    results.push({ family, members, split });
}

/** 输出 */
let total = 0;
console.log('=== 能力族分裂检测（R-A8） ===\n');
for (const { family, members, split } of results) {
    total += split.length;
    const status = split.length === 0 ? '✅' : '❌';
    console.log(`${status} ${family.title}`);
    console.log(`   成员 ${members.length} 个 / 未走通道 ${split.length} 个`);
    if (split.length > 0) {
        console.log(`   原因：${family.why}`);
        for (const rel of split) console.log(`     - ${rel}`);
    }
    console.log('');
}

if (checkMode && total > 0) {
    console.error(`❌ 检测到 ${total} 处「同类能力多套实现」`);
    console.error('修复方向：让这些文件改走统一通道；确属合理例外时在 FAMILIES[].exempt 登记理由。');
    process.exit(1);
}
console.log(total === 0 ? '✅ 未检测到能力分裂' : `ℹ️  共 ${total} 处待收敛（报告模式，不阻断）`);
