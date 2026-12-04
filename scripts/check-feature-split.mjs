#!/usr/bin/env node
/**
 * check-feature-split.mjs — 同类能力「多套实现」检测（R-A8）
 *
 * ## 为什么需要
 *
 * 本仓反复出现同一类缺陷：**同一个功能在 A 入口生效、在 B 入口不生效**。
 * 已实踩的例子：
 * - \`writeContextModules\` 赋值了但无模板消费（死变量）；
 * - 续写弹窗自写简化 prompt，绕过专注模式/视角/衔接/侧重/节奏；
 * - 20 个正文写入入口、6 个生成入口，只有 2 个接入新机制。
 *
 * 每个单独看都「能跑」，合起来就是「用户改了设置，某些地方没反应」——
 * 这正是用户说的「功能相互掣肘」。
 *
 * ## 检测模型（2026-12-04 起：按「处」判定）
 *
 * 旧模型是文件级的：文件里命中 \`does\` 就算成员，命中 \`channel\` 就整文件放行。
 * 于是「文件头部 import 了真源、内部又写第二套自写实现」永远不红——D2（序号解析收敛）
 * 就因此漏掉了 continue-chapters-modal.ts 里 2 处自写卷号解析。
 *
 * 新模型：\`does\` 的**每一处命中行**都必须在 \`siteWindow\` 行内命中 \`channel\`，
 * 否则算一处「未走通道」。确属合法的非同类匹配，用 \`siteExempt\` 逐处登记；
 * snippet 必须与源码行（trim 后）完全一致，代码一改就报「过期豁免」——
 * 防止豁免静默腐化成永久放行。
 *
 * 纯函数在 scripts/lib/feature-split-lib.mjs（有单测），本文件只做扫描、定义与输出。
 *
 * ## 用法
 *
 * \`\`\`bash
 * node scripts/check-feature-split.mjs            # 报告模式（不阻断）
 * node scripts/check-feature-split.mjs --check    # 门禁模式（有分裂或过期豁免则非零）
 * \`\`\`
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { analyzeFamily } from './lib/feature-split-lib.mjs';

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
 * 每个族四要素：
 * - \`does\`：正则 —— 该文件「做了这件事」；
 * - \`channel\`：正则 —— 该文件「走了统一通道」；
 * - \`siteWindow\`：行距窗口 —— 检测点前后多少行内出现 channel 才算走通道；
 * - \`exempt\`：{ 路径: 理由 } —— 整个文件都不该被这套规则约束的合理例外；
 * - \`siteExempt\`：[{ file, snippet, reason }] —— 文件里个别匹配确属合法例外，
 *   必须逐处登记并与源码行一致（过期即报错）。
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
        // 生成入口在文件顶部组装上下文、落盘点可能隔上百行：窗口放宽到 120 行；
        // 超出窗口的落盘点/写端口实例化逐处登记（见 siteExempt）。
        siteWindow: 120,
        exempt: {
            // ── 不负责组装上下文（只是调用/搬运）────────────────────────
            'engine/body-writer.ts': '正文写入器本身：接收已组装好的 prompt，不负责注入上下文',
            'engine/step-runner.ts': '步骤执行器：注入由 prompt-resolver 的 applyBodyContextInjection 完成',
            'engine/step-result-saver.ts': '步骤结果落盘：不产正文，只保存已有内容',
            'ui/services/agent-port.ts': 'Agent 端口：最终走 run_write_step，注入在 resolver 完成',
            'engine/agent/harness/p2-tools.ts': 'Agent 工具定义：同上，实际执行经端口',
            'engine/pending-body-service.ts': '待确认正文的落盘/采纳：搬运已有正文，不生成',
            'ui/cowrite/body-save-controller.ts': '协同写作保存：保存用户手写/已生成内容，不产正文',
            'engine/quality/four-check-refresh.ts': '四项校验刷新：只读正文算校验，不写正文',
            // ── 已接入（2026-12-04）────────────────────────────────
            'ui/co-writing-view.ts': '已接入：生成走 CoWriterEngine.buildUserWritingOptionsBlock（视角+侧重+节奏）',
            // ── 非正文生成（经确认无需接入）─────────────────────────
            // ui/scene-confirm-modal.ts 已于 2026-12-04 接入（buildSceneConfirmContextModules），
            // 不再豁免：它现在必须自己命中 channel，删掉豁免就是它的回归测试。
            'ui/outline-expand-modal.ts': '扩写只扩大纲文字，不产正文（经确认无需接入）',
            'engine/ai-scene-expander.ts': '场景展开产的是场景描述而非正文，由后续正文步骤消费',
        },
        siteExempt: [
            {
                file: 'ui/scene-confirm-modal.ts',
                snippet: 'const written = await bodyWriter.write({',
                reason: '落盘已生成正文：该入口的生成点在上方 callAI 包装层注入上下文（buildSceneConfirmContextModules）',
            },
            {
                file: 'engine/mode-unit-writer.ts',
                snippet: 'const writer = options.writer ?? new BodyWriter({ app });',
                reason: '正文写入器实例化（写端口）：上下文由调用方经 ctx.contextModules 消费，不在此拼 prompt',
            },
        ],
    },
    {
        id: 'word-gate',
        title: '字数门禁：必须走 bodyMinWordsForWrite',
        why: '自由写作模式返回 undefined；各处自算会让「自由写作」在部分入口失效',
        does: /minWords\s*[:=]|bodyMinWordsFromTarget\s*\(/,
        channel: /bodyMinWordsForWrite/,
        siteWindow: 8,
        exempt: {
            'shared/thresholds.ts': '真源本身',
            'shared/free-write.ts': '只提供常量',
            'ui/states/chapter-state-manager.ts': '状态机只记录字数，不做门禁判定',
            'engine/step-validator.ts': '校验器接收已算好的 minWords 参数，不自己算',
            'engine/body-writer.ts': '正文写入器接收 minWords 参数并透传，不自己算阈值',
        },
        siteExempt: [
            {
                file: 'engine/step-definitions.ts',
                snippet: "const minWords = Math.floor(baseWords * getBusinessThreshold('wordMinRatio'));",
                reason: '后置字数校验下限（校验已写正文），不是写入门禁；写入门禁走 bodyMinWordsForWrite',
            },
        ],
    },
    {
        id: 'chapter-status',
        title: '章节状态判定：必须走 chapter-status',
        why: '状态值有 settled/已结算/已完稿 等多种写法，各处硬比较会漏判',
        does: /status\s*===\s*['"](settled|written|已结算|已完稿|已写)['"]/,
        channel: /isChapterSettledText|isWrittenOrSettledStatus|isSettledStatus|normalizeChapterStatus|parseChapterStatus/,
        siteWindow: 2,
        exempt: {
            'shared/chapter-status.ts': '真源本身',
            'engine/repository/domain/value-objects/chapter-status.ts': '领域值对象，真源的一部分',
            // 规划画布：node.status 是「事件节点」的状态（written=该节点已被写成章），
            // 与「章节卡状态」（settled/已结算）是两套语义，不应走 chapter-status。
            'ui/views/planning-canvas-view.ts': '规划画布节点状态（node.status），非章节卡状态',
            'domains/planning/model.ts': '同上：事件节点模型的状态判定',
        },
    },
    {
        id: 'unit-path-parse',
        title: '章/节/集序号解析：必须走 mode-content',
        why: '自写正则在「第02节/第2节 开端」等变体上会漏判（R-A5 已登记）',
        // 只认「用正则从路径/文件名里取序号」的写法；单纯出现「第N章」字面量不算
        does: /\.match\(\s*\/[^/]*第\s*[（(]?\\?d/,
        channel: /parseModeUnitPath|parseBodyPathVolume|parseChapterNumberFromName|parseVolumeNumberFromText/,
        // 2026-12-04 D2 收口：卷号 22 处 + 章号 40 余处全部收敛到 mode-content，
        // 未走通道数 33 → 0；剩余 10 处经逐条核对都是「标题截取 / 形态判定 / 计数 /
        // 区间校验」，不是取序号，逐处登记（见 siteExempt）。
        // 基线归零锁死棘轮：任何新写的「第N章/卷」解析都必须走真源，否则 preflight 失败。
        allowBaseline: true,
        baseline: 0,
        siteWindow: 8,
        exempt: {
            'shared/mode-content.ts': '真源本身',
            'shared/paths.ts': '路径构造函数，按序号拼字符串而非解析',
            'shared/format-constants.ts': '正则常量定义处，供他人引用',
        },
        siteExempt: [
            {
                file: 'ui/co-writing/chapter-context.ts',
                snippet: 'const titleMatch2 = firstLine.match(/^#\\s*第\\d+章\\s+(.+?)\\s*(大纲摘要|大纲|章节大纲)?\\s*$/);',
                reason: '标题截取（「第N章」后面的标题文字），不是序号解析',
            },
            {
                file: 'ui/co-writing/quality-report.ts',
                snippet: 'const locationMatch = problemText.match(/第(\\d+)段|第(\\d+)字|「([^」]+)」|【([^】]+)】/);',
                reason: '问题定位子串（第N段/第N字/「实体」），不是章节序号',
            },
            {
                file: 'ui/full-writer/wizard-step-logic.ts',
                snippet: 'const matches = content.match(/###\\s+第\\d+卷/g);',
                reason: '统计大纲里「### 第N卷」标题数量，不取序号',
            },
            {
                file: 'ui/full-writer-view.ts',
                snippet: 'const chapterName = file.basename.match(/^(第\\d+章)/)?.[1] ?? file.basename;',
                reason: '从文件名取「第N章」标签传给 selectChapter，不是序号解析',
            },
            {
                file: 'ui/step-result-viewer-modal.ts',
                snippet: 'const chapPrefixMatch = baseName.match(/^第\\d+章[_-]*(.+)$/);',
                reason: '从「第N章_标题」截取标题标签，不取章号',
            },
            {
                file: 'ui/wizard-checker.ts',
                snippet: 'const volMatches = content.match(/###\\s*第\\d+卷/g);',
                reason: '统计卷标题数量并做切片，不取序号',
            },
            {
                file: 'engine/chapter-utils.ts',
                snippet: 'if (extracted && !extracted.match(/^第\\d+章$/)) {',
                reason: '形态判定（旧文件名整段是否就是章节号），不取序号',
            },
            {
                file: 'engine/chapter-utils.ts',
                snippet: 'const nameMatch = file.name.match(/第\\d+章_+(.+?)_正文\\.md$/);',
                reason: '标题截取（取「第N章」之后的标题），不是序号解析',
            },
            {
                file: 'engine/knowledge-usage.ts',
                snippet: 'const match = fileName.match(/^第\\d+章(?:_[^_/]+)?_([^_/]+)\\.md$/);',
                reason: '从步骤文件名截取展示标签（第1章_大纲摘要.md → 大纲摘要）',
            },
            {
                file: 'engine/outline-contract.ts',
                snippet: 'const rangeMatch = content.match(/第(\\d+)章\\s*-\\s*第(\\d+)章/);',
                reason: '校验「第A章 - 第B章」范围区间，需同取两端比对，非单点解析',
            },
        ],
    },
];

/** 逐族分析（纯函数见 scripts/lib/feature-split-lib.mjs） */
const results = FAMILIES.map(family => ({
    family,
    analysis: analyzeFamily({ sources, family }),
}));

/** 输出 */
let blocking = 0;
let baselineOver = 0;
let staleTotal = 0;
console.log('=== 能力族分裂检测（R-A8·逐处） ===\n');
for (const { family, analysis } of results) {
    const splitCount = analysis.splitSites.length;
    // 有基线的族：存量不阻断，超过基线才阻断（棘轮只降不升）
    const base = family.allowBaseline ? (family.baseline ?? 0) : 0;
    const over = family.allowBaseline ? Math.max(0, splitCount - base) : splitCount;
    const stale = analysis.stale;
    blocking += over;
    if (family.allowBaseline && splitCount > base) baselineOver += splitCount - base;
    staleTotal += stale.length;

    const status = over === 0 && stale.length === 0 ? (family.allowBaseline && splitCount > 0 ? '📉' : '✅') : '❌';
    console.log(status + ' ' + family.title);
    const baseNote = family.allowBaseline ? '（基线 ' + base + '，只降不升）' : '';
    console.log(
        '   成员 ' + analysis.members.length + ' 个 / 未走通道 ' + splitCount + ' 处' + baseNote +
        '（文件级豁免 ' + analysis.exemptFileCount + ' 个、逐处豁免 ' + analysis.exemptedSiteCount + ' 处）',
    );
    if (over > 0) {
        console.log('   原因：' + family.why);
        // 只列超出基线的部分，避免长清单刷屏
        const list = family.allowBaseline ? analysis.splitSites.slice(0, over) : analysis.splitSites;
        for (const site of list) console.log('     - ' + site.file + ':' + site.line + '  ' + site.snippet);
    }
    for (const item of stale) {
        console.log('     ⚠️ 过期豁免：' + item.file + '「' + item.snippet + '」—— ' + item.reason);
    }
    console.log('');
}

if (checkMode && (blocking > 0 || staleTotal > 0)) {
    if (blocking > 0) {
        console.error('❌ 检测到 ' + blocking + ' 处「同类能力多套实现」');
        console.error('修复方向：让检测点改走统一通道（检测点前后 siteWindow 行内出现 channel 标记）；');
        console.error('确属合理例外时在 FAMILIES[].siteExempt 逐处登记，并保证 snippet 与源码行完全一致。');
    }
    if (staleTotal > 0) {
        console.error('❌ 有 ' + staleTotal + ' 条逐处豁免已过期（snippet 与源码行对不上），请清理 FAMILIES[].siteExempt');
    }
    process.exit(1);
}
if (baselineOver > 0) {
    console.log('ℹ️  ' + baselineOver + ' 处超出基线（应已在上方标 ❌）');
}
console.log(blocking === 0 ? '✅ 未检测到新增能力分裂' : '❌ 共 ' + blocking + ' 处待收敛');
